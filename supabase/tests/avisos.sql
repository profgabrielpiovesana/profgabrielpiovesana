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
set local role authenticated;
do $$ begin
  perform public.plano_pix(auth.uid());
  raise exception 'aluno leu plano';
exception when insufficient_privilege then null; end $$;
select set_config('request.jwt.claim.sub', 'b2d2eaac-9d10-465c-aa46-dd76b742d997', true);
select public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5',
  '{"acao":"salvar","mes":"2027-02-01","valor":33000,"dia":5,"cliente":"cus_teste","nome":"Responsavel","whatsapp":"31912345678","primeiro_valor":49500}');
reset role;
do $$
declare
  hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  f uuid;
  t uuid;
  d integer;
begin
  insert into public.mensalidades(aluno_id,competencia,valor_centavos,vencimento,acesso_ate,asaas_cliente_id,asaas_payment_id,fatura_url)
  values('12f46d14-7309-412a-9911-25756f3182c5','2027-02-01',49500,hoje,now()+interval '1 month','cus_teste','pay_teste','https://www.asaas.com/i/abc') returning id into f;
  foreach d in array array[-5,0,3] loop
    update public.mensalidades set vencimento=hoje-d where id=f;
    insert into private.avisos(fatura,dia) values(f,d) returning chave into t;
    perform pg_temp.assert_mensalidade(public.reservar_aviso(t)->>'whatsapp'='31912345678','contato');
    perform pg_temp.assert_mensalidade(public.reservar_aviso(t) is null,'repetido');
  end loop;
  update public.mensalidades set pago_em=now() where id=f;
  perform pg_temp.assert_mensalidade(not exists(select from private.avisos_elegiveis where id=f),'pago');
end $$;
rollback;
