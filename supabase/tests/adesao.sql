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
  '{"acao":"salvar","mes":"2027-02-01","valor":33000,"dia":5,"whatsapp":"31912345678","primeiro_valor":49500}');
reset role;
select private.reservar_pix('2027-01-31');
do $$
declare t uuid; r jsonb;
begin
  select token into strict t from private.links_pix;
  update public.mensalidades set acesso_ate=now()+interval '1 month' where asaas_cliente_id is null;
  perform pg_temp.assert_mensalidade(public.adesao_pix(gen_random_uuid()) is null,'token inválido');
  r:=public.adesao_pix(t,'reservar');
  perform pg_temp.assert_mensalidade(r->>'criar'='true' and r->>'fatura_url' like '%pagar.html#'||t,'primeira abertura');
  perform pg_temp.assert_mensalidade(public.adesao_pix(t,'reservar')->>'criar'='false','evita duplicação');
  r:=public.adesao_pix(t,'vincular','cus_primeiro');
  perform pg_temp.assert_mensalidade(r->>'asaas_cliente_id'='cus_primeiro' and r->>'fatura_url' is null,'vínculo');
  perform pg_temp.assert_mensalidade(public.adesao_pix(t,'vincular','cus_outro')->>'asaas_cliente_id'='cus_primeiro','preserva vínculo');
  perform private.reservar_pix('2027-03-01');
  perform pg_temp.assert_mensalidade((select count(*)=2 from public.mensalidades where asaas_cliente_id='cus_primeiro'),'próximo ciclo');
  update public.mensalidades set pago_em=now() where id=(r->>'id')::uuid;
  perform pg_temp.assert_mensalidade(public.adesao_pix(t)->>'paga'='true','recebido');
end $$;
rollback;
