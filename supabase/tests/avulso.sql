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
  pedido uuid:=gen_random_uuid();
  dia date:=(now() at time zone 'America/Sao_Paulo')::date;
  mes date:=date_trunc('month',dia)::date;
  extra jsonb;
  token_extra uuid;
  plano jsonb;
  limite timestamptz;
begin
  begin
    perform public.criar_pix_avulso(aluno,pedido,'Aula extra',5500,dia);
    raise exception 'aluno emitiu';
  exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',prof::text,true);
  extra:=public.criar_pix_avulso(aluno,pedido,'Aula extra',5500,dia);
  perform pg_temp.assert_mensalidade(extra=public.criar_pix_avulso(aluno,pedido,'Aula extra',5500,dia),'pedido repetido');
  perform pg_temp.assert_mensalidade(not (select cobranca_automatica from public.alunos where user_id=aluno),'sem plano');
  perform public.plano_pix(aluno,jsonb_build_object('acao','salvar','mes',mes,'dia',extract(day from dia),'valor',33000,'whatsapp','31912345678'));
  perform private.reservar_pix(dia);
  plano:=public.painel_pix(aluno)->'plano';
  perform public.criar_pix_avulso(aluno,gen_random_uuid(),'Revisão',6000,dia);
  perform pg_temp.assert_mensalidade(jsonb_array_length(public.painel_pix(aluno)->'faturas')=3,'duas extras e mensalidade');
  begin
    perform public.criar_pix_avulso(aluno,gen_random_uuid(),'Extra',6000,dia,true);
    raise exception 'vinculou ao plano';
  exception when raise_exception then if sqlerrm<>'aluno_com_plano' then raise; end if; end;
  select token into token_extra from private.links_pix where fatura=(extra->>'id')::uuid;
  perform pg_temp.assert_mensalidade((public.adesao_pix(token_extra,'reservar')->>'criar')::boolean,'link individual');
  perform public.adesao_pix(token_extra,'vincular','cus_extra');
  perform pg_temp.assert_mensalidade(plano=public.painel_pix(aluno)->'plano','cliente e plano preservados');
  perform pg_temp.assert_mensalidade((select count(*)=1 from private.avisos_elegiveis where aluno_id=aluno),'somente aviso mensal');
  perform set_config('request.jwt.claim.sub',aluno::text,true);
  select acesso_ate into limite from private.acesso_aluno_atual();
  update public.mensalidades set pago_em=now() where pedido_avulso=pedido;
  perform pg_temp.assert_mensalidade((select acesso_ate=limite from private.acesso_aluno_atual()),'extra não renova');
  update public.mensalidades set cancelada_em=now() where descricao_avulsa='Revisão';
  perform pg_temp.assert_mensalidade((select count(*)=1 from public.mensalidades where aluno_id=aluno and competencia=mes and valor_centavos=33000 and pago_em is null and cancelada_em is null),'mensalidade intacta');
end $$;
rollback;
