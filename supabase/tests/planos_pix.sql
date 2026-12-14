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
  '{"acao":"salvar","mes":"2027-02-01","valor":33000,"dia":5,"cliente":"cus_teste","nome":"Responsavel","primeiro_valor":49500}');
select public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5',
  '{"acao":"ajustar","mes":"2027-03-01","valor":16500}');
select public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5',
  '{"acao":"ajustar","mes":"2027-03-01","valor":null}');
reset role;
savepoint prazo_inicial;
update private.planos_pix set dia=1 where aluno_id='12f46d14-7309-412a-9911-25756f3182c5';
select set_config('request.jwt.claim.sub', '12f46d14-7309-412a-9911-25756f3182c5', true);
select pg_temp.assert_mensalidade((select acesso_ate='2027-02-04 03:00:00Z' and
  acesso_valido=(statement_timestamp()<'2027-02-04 03:00:00Z') from private.acesso_aluno_atual()),
  'Prazo inicial antes da emissão');
rollback to prazo_inicial;
select private.reservar_pix('2027-01-30');
select pg_temp.assert_mensalidade(not exists(select from public.mensalidades where asaas_cliente_id='cus_teste' and aluno_id='12f46d14-7309-412a-9911-25756f3182c5'),'cedo demais');
select private.reservar_pix('2027-01-31');
select private.reservar_pix('2027-01-31');
select pg_temp.assert_mensalidade((select count(*)=1 and max(valor_centavos)=49500 and max(acesso_ate)='2027-03-08 03:00:00Z' from public.mensalidades where aluno_id='12f46d14-7309-412a-9911-25756f3182c5'),'ajuste, prazo e idempotencia');
do $$ begin
  perform public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5','{"acao":"ajustar","mes":"2027-02-01","valor":51000}');
  raise exception 'alterou valor emitido';
exception when others then if sqlerrm <> 'mes_emitido' then raise; end if; end $$;
select private.reservar_pix('2027-02-28');
select pg_temp.assert_mensalidade((select valor_centavos=33000 and vencimento='2027-03-05' from public.mensalidades where aluno_id='12f46d14-7309-412a-9911-25756f3182c5' and competencia='2027-03-01'),'restaurou padrao');
select public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5','{"acao":"ajustar","mes":"2027-04-01","valor":27500}');
select private.reservar_pix('2027-03-31');
select private.reservar_pix('2027-04-30');
select pg_temp.assert_mensalidade((select array_agg(valor_centavos order by competencia)=array[49500,33000,27500,33000] from public.mensalidades where aluno_id='12f46d14-7309-412a-9911-25756f3182c5'),'ajuste isolado');
select public.plano_pix('12f46d14-7309-412a-9911-25756f3182c5','{"acao":"pausar"}');
select private.reservar_pix('2027-05-31');
select pg_temp.assert_mensalidade((select count(*)=4 from public.mensalidades where aluno_id='12f46d14-7309-412a-9911-25756f3182c5'),'pausa');
select pg_temp.assert_mensalidade(private.vencimento_pix('2028-02-01',31)='2028-02-29' and private.vencimento_pix('2027-02-01',31)='2027-02-28' and private.vencimento_pix('2027-03-01',31)='2027-03-31','mes curto');
rollback;
