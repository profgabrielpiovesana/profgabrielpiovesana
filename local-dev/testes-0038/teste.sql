begin;
do $$begin
 if has_function_privilege('anon','public.minha_matricula38()','execute') then raise exception 'acesso anonimo'; end if;
end$$;
set local role authenticated;
do $$
declare
 m jsonb;
begin
 perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111110603',true);
 m:=public.minha_matricula38();
 if m->>'modalidade' is distinct from 'turma-enem' or (m->>'primeira')::int is distinct from 25000 or m->>'termo' is null
   or m - array['modalidade','inicio','primeira','renovacao','aceite','termo','estado'] <> '{}'::jsonb
 then raise exception 'matricula de turma ou campos fora do contrato'; end if;
 perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111110602',true);
 m:=public.minha_matricula38();
 if m->>'modalidade' is distinct from 'individual' or (m->>'primeira')::int is distinct from 30000 then raise exception 'troca de titular'; end if;
 perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111110601',true);
 if public.minha_matricula38() is distinct from '{"estado":"sem_aceite"}'::jsonb then raise exception 'legado'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 begin
   perform public.minha_matricula38(); raise exception 'docente permitido';
 exception when insufficient_privilege then null; end;
end$$;
reset role;
update private.fila27 set estado='desistiu' where id in (select pedido from private.matricula_link27 where aluno='11111111-1111-1111-1111-111111110603');
set local role authenticated;
do $$begin
 perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111110603',true);
 if public.minha_matricula38()->>'estado' is distinct from 'encerrada' or private.aluno_ativo() then raise exception 'encerramento'; end if;
end$$;
reset role;
update public.alunos set ativo=false where user_id='11111111-1111-1111-1111-111111110603';
set local role authenticated;
do $$begin
 perform public.minha_matricula38(); raise exception 'inativo permitido';
exception when insufficient_privilege then null; end$$;
rollback;
select 'MAT-02 OK';
