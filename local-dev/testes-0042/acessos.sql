begin;
insert into auth.users(id,email) values
 ('42000000-0000-0000-0000-000000000001','docente42@example.invalid'),
 ('42000000-0000-0000-0000-000000000002','turma42@example.invalid'),
 ('42000000-0000-0000-0000-000000000003','colega42@example.invalid');
insert into public.professores values ('42000000-0000-0000-0000-000000000001');
insert into public.alunos(user_id,nome,email)
select id,'Aluno fictício',email from auth.users where id in
 ('42000000-0000-0000-0000-000000000002','42000000-0000-0000-0000-000000000003');

-- Exercita a decisão de turma mantendo as tabelas, RPCs e políticas reais.
create or replace function private.direito_link27() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('habilitada',true,'somente_enviados',true,'acesso_valido',true)
$$;
insert into public.temas_portal(id,disciplina,nome,unidade) values
 ('42000000-0000-0000-0000-000000000010','fisica','Teste de Física','Teste'),
 ('42000000-0000-0000-0000-000000000011','matematica','Teste de Matemática','Teste');
insert into public.aulas_portal(tema_id,titulo,youtube_id,publicado) values
 ('42000000-0000-0000-0000-000000000010','Física habilitada','abcde000001',true),
 ('42000000-0000-0000-0000-000000000010','Aula não publicada','abcde000002',false),
 ('42000000-0000-0000-0000-000000000011','Matemática bloqueada','abcde000003',true);

set local role authenticated;
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000001';
select public.acessos_individuais42('42000000-0000-0000-0000-000000000002','fisica',true,null);
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000002';
do $$ begin
 assert (select array_agg(titulo) from public.aulas_portal) is not distinct from array['Física habilitada'];
 assert (public.meu_status_mensalidade()->'disciplinas_individuais') = '["fisica"]';
 begin
   perform public.acessos_individuais42(auth.uid(),'matematica',true,null);
   raise exception 'Aluno conseguiu conceder acesso';
 exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000003';
do $$ begin assert not exists(select from public.aulas_portal); end $$;
reset role;
update private.acessos_individuais42 set ate=current_date-2;
set local role authenticated;
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000002';
do $$ begin assert not exists(select from public.aulas_portal); end $$;
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000001';
select public.acessos_individuais42('42000000-0000-0000-0000-000000000002','fisica',true,(statement_timestamp() at time zone 'America/Sao_Paulo')::date);
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000002';
do $$ begin assert (select count(*) from public.aulas_portal)=1; end $$;
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000001';
select public.acessos_individuais42('42000000-0000-0000-0000-000000000002','fisica',false,null);
set local request.jwt.claim.sub='42000000-0000-0000-0000-000000000002';
do $$ begin assert not exists(select from public.aulas_portal); end $$;
rollback;
