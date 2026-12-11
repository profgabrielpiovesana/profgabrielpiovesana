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
  ('12f46d14-7309-412a-9911-25756f3182c5', 'Mensalidade teste', 'mensalidades-teste@portal.test.invalid', true),
  ('b2d2eaac-9d10-465c-aa46-dd76b742d997', 'Liberação manual teste', 'mensalidades-outro-teste@portal.test.invalid', false);

insert into public.temas_portal (id, disciplina, unidade, nome)
values ('b92d0a53-cd4b-463c-90b0-f4f75806e1d0', 'matematica', 'Mensalidade teste', 'Mensalidade teste');

insert into public.aulas_portal (id, tema_id, titulo, youtube_id, publicado)
values ('882c1ae0-45e6-4745-a400-7776a07dd778', 'b92d0a53-cd4b-463c-90b0-f4f75806e1d0', 'Aula teste', 'AaAaAaAaAa1', true);

insert into public.materiais_privados (id, titulo, tipo, disciplina, data_referencia, object_path, nome_original, publicado, publico, tema)
values ('b07634fc-f323-4cac-8dd6-f9715c26c799', 'Mensalidade PDF teste', 'aula', 'matematica', current_date, 'b07634fc-f323-4cac-8dd6-f9715c26c799.pdf', 'teste.pdf', true, 'geral', 'Mensalidade teste');

insert into public.mensalidades
  (id, aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, fatura_url, pago_em)
values
  ('64189501-028a-4bd5-9d92-64ae885651ce', '12f46d14-7309-412a-9911-25756f3182c5', '2099-01-01', 35000, current_date - 5, now() - interval '2 days', 'cus_teste', null, now() - interval '5 days'),
  ('9e5d7113-69c3-4cc8-b555-cbde878d2ad3', '12f46d14-7309-412a-9911-25756f3182c5', '2099-02-01', 17500, current_date, now() + interval '1 day', 'cus_teste', 'https://sandbox.asaas.com/i/fixture', null),
  ('7872d674-9d7f-48a0-aee8-59645acf7628', 'b2d2eaac-9d10-465c-aa46-dd76b742d997', '2099-02-01', 35000, current_date, now() + interval '1 day', 'cus_outro', null, null);

set local role authenticated;
select set_config('request.jwt.claim.sub', '12f46d14-7309-412a-9911-25756f3182c5', true);
select pg_temp.assert_mensalidade((public.meu_status_mensalidade() ->> 'acesso_valido')::boolean = false, 'Fatura pendente não renova acesso expirado');
select pg_temp.assert_mensalidade((select count(*) = 0 from public.aulas_portal where id = '882c1ae0-45e6-4745-a400-7776a07dd778'), 'Aluno vencido não vê aulas');
select pg_temp.assert_mensalidade((select count(*) = 0 from public.materiais_privados where id = 'b07634fc-f323-4cac-8dd6-f9715c26c799'), 'Aluno vencido não baixa PDF');
select pg_temp.assert_mensalidade((select count(id) = 2 from public.mensalidades), 'Aluno vencido vê apenas as próprias faturas');
select pg_temp.assert_mensalidade((select length(fatura_url) > 0 from public.mensalidades where id = '9e5d7113-69c3-4cc8-b555-cbde878d2ad3'), 'Fatura em aberto continua pagável');
select pg_temp.assert_mensalidade(not has_column_privilege('public.mensalidades', 'asaas_cliente_id', 'SELECT'), 'Identificadores do provedor são privados');
select pg_temp.assert_mensalidade(not has_column_privilege('public.mensalidades', 'pago_em', 'UPDATE'), 'Aluno não pode dar baixa na fatura');
select pg_temp.assert_mensalidade(not has_table_privilege('public.responsaveis_financeiros', 'SELECT'), 'Contato financeiro não é exposto');

reset role;
set local role service_role;
update public.mensalidades set pago_em = now() where id = '9e5d7113-69c3-4cc8-b555-cbde878d2ad3';

reset role;
set local role authenticated;
select pg_temp.assert_mensalidade((public.meu_status_mensalidade() ->> 'acesso_valido')::boolean, 'Baixa libera acesso na mesma sessão');
select pg_temp.assert_mensalidade((select count(*) = 1 from public.aulas_portal where id = '882c1ae0-45e6-4745-a400-7776a07dd778'), 'Aluno voltou a ver aulas');
select pg_temp.assert_mensalidade((select count(*) = 1 from public.materiais_privados where id = 'b07634fc-f323-4cac-8dd6-f9715c26c799'), 'Aluno voltou a acessar PDF');

reset role;
update public.alunos set ativo = false where user_id = '12f46d14-7309-412a-9911-25756f3182c5';
set local role authenticated;
select pg_temp.assert_mensalidade((public.meu_status_mensalidade() ->> 'acesso_valido')::boolean = false, 'Pagamento respeita desativação manual');
reset role;
update public.alunos set ativo = true where user_id = '12f46d14-7309-412a-9911-25756f3182c5';
update public.mensalidades set estornado_em = now() where id = '9e5d7113-69c3-4cc8-b555-cbde878d2ad3';

set local role authenticated;
select pg_temp.assert_mensalidade((public.meu_status_mensalidade() ->> 'acesso_valido')::boolean = false, 'Estorno integral retira renovação');
select set_config('request.jwt.claim.sub', 'b2d2eaac-9d10-465c-aa46-dd76b742d997', true);
select pg_temp.assert_mensalidade((public.meu_status_mensalidade() ->> 'acesso_valido')::boolean, 'Liberação manual não depende de fatura');

rollback;
