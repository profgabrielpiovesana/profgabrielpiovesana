-- Run after applying the portal migrations. All fixtures are rolled back.
begin;

create function pg_temp.assert_mensalidade(value boolean, description text)
returns void language plpgsql as $$
begin
  if value is distinct from true then raise exception 'FAIL: %', description; end if;
end $$;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('12f46d14-7309-412a-9911-25756f3182c5', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mensalidades-teste@portal.test.invalid', '', now(), '{}', '{}', now(), now()),
  ('b2d2eaac-9d10-465c-aa46-dd76b742d997', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'mensalidades-outro-teste@portal.test.invalid', '', now(), '{}', '{}', now(), now());

insert into public.alunos (user_id, nome, email, cobranca_automatica) values
  ('12f46d14-7309-412a-9911-25756f3182c5', 'Mensalidade teste', 'mensalidades-teste@portal.test.invalid', false),
  ('b2d2eaac-9d10-465c-aa46-dd76b742d997', 'Liberação manual teste', 'mensalidades-outro-teste@portal.test.invalid', false);

insert into public.professores(user_id) values ('b2d2eaac-9d10-465c-aa46-dd76b742d997');
select set_config('request.jwt.claim.sub', '12f46d14-7309-412a-9911-25756f3182c5', true);
do $$
declare
  aluno uuid:=auth.uid();
  prof uuid:='b2d2eaac-9d10-465c-aa46-dd76b742d997';
  f uuid;
  nova jsonb;
begin
  begin
    perform public.painel_pix(aluno,'{"acao":"acesso","modo":"livre"}');
    raise exception 'aluno liberou acesso';
  exception when insufficient_privilege then null; end;
  update public.alunos set cobranca_automatica=true where user_id=aluno;
  perform set_config('request.jwt.claim.sub',prof::text,true);
  perform public.painel_pix(aluno,jsonb_build_object('acao','acesso','modo','data','ate',current_date+5));
  perform set_config('request.jwt.claim.sub',aluno::text,true);
  perform pg_temp.assert_mensalidade(private.aluno_ativo(),'liberação temporária');
  update public.alunos set ativo=false where user_id=aluno;
  perform pg_temp.assert_mensalidade(not private.aluno_ativo(),'desativação prevalece');
  update public.alunos set ativo=true where user_id=aluno;
  perform set_config('request.jwt.claim.sub',prof::text,true);
  perform public.painel_pix(aluno,'{"acao":"acesso","modo":"livre"}');
  perform set_config('request.jwt.claim.sub',aluno::text,true);
  perform pg_temp.assert_mensalidade(private.aluno_ativo(),'acesso sem prazo');
  perform set_config('request.jwt.claim.sub',prof::text,true);
  perform public.painel_pix(aluno,'{"acao":"acesso","modo":"automatico"}');
  insert into public.mensalidades(aluno_id,competencia,valor_centavos,vencimento,acesso_ate,asaas_cliente_id,asaas_payment_id,fatura_url)
    values(aluno,date_trunc('month',now())::date,33000,current_date,now()+interval '30 days','cus_test','pay_test','https://www.asaas.com/i/test')
    returning id into f;
  insert into private.fila_pix(fatura) values(f);
  insert into private.links_pix(fatura) values(f);
  update public.mensalidades set cancelada_em=now() where id=f;
  perform pg_temp.assert_mensalidade(public.painel_pix(aluno)#>>'{faturas,0,estado}'='Cancelada','histórico sem plano');
  perform pg_temp.assert_mensalidade(not exists(select from private.fila_pix where fatura=f),'sem reemissão automática');
  perform set_config('request.jwt.claim.sub',aluno::text,true);
  perform pg_temp.assert_mensalidade(not private.aluno_ativo(),'exclusão não libera');
  nova:=public.substituir_pix(f,'pay_test',35000,current_date+1);
  perform pg_temp.assert_mensalidade((nova->>'id')::uuid<>f and nova->>'valor_centavos'='35000','nova referência e valor');
  begin
    perform public.substituir_pix(f,'pay_test',35000,current_date+1);
    raise exception 'duplicou cobrança';
  exception when raise_exception then if sqlerrm<>'reemissao_invalida' then raise; end if; end;
end $$;
rollback;
