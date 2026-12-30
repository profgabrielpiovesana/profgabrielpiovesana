begin;
insert into auth.users(id,email) values ('44000000-0000-0000-0000-000000000001','fila44@example.invalid');
insert into public.alunos(user_id,nome,email) values ('44000000-0000-0000-0000-000000000001','Aluno fictício','fila44@example.invalid');
insert into private.acessos_individuais42(aluno_id,recurso,modalidade_gerador)
values ('44000000-0000-0000-0000-000000000001','gerador','cortesia');
set local request.jwt.claim.sub='44000000-0000-0000-0000-000000000001';
do $$
declare chave_inicial uuid:=gen_random_uuid(); resposta jsonb; job record; retomado record; prazo timestamptz;
begin
 resposta:=public.pedir_lista44(chave_inicial,'{}');
 assert resposta->>'estado'='pendente';
 assert public.pedir_lista44(chave_inicial,'{}')=resposta;
 assert public.pedir_lista44(chave_inicial,'{"tema":"MRUV"}')->>'erro'='CHAVE_DIVERGENTE';
 for i in 1..2 loop assert public.pedir_lista44(gen_random_uuid(),'{}')->>'estado'='pendente'; end loop;
 assert public.pedir_lista44(gen_random_uuid(),'{}')->>'erro'='COTA_DIARIA';
 update private.fila_listas44 set estado='falhou' where fila_listas44.chave=chave_inicial;
 assert public.pedir_lista44(gen_random_uuid(),'{}')->>'estado'='pendente';
 select * into strict job from private.reivindicar_lista44();
 update private.fila_listas44 set vence_em=now()-interval '1 second',criado_em=now()-interval '1 minute' where id=job.id;
 select * into strict retomado from private.reivindicar_lista44();
 assert retomado.id=job.id and retomado.tentativa<>job.tentativa;
 assert not private.finalizar_lista44(job.id,job.tentativa,null);
 assert not private.finalizar_lista44(job.id,retomado.tentativa,convert_to('inválido','UTF8'));
 assert private.finalizar_lista44(job.id,retomado.tentativa,convert_to('%PDF-teste','UTF8'));
 assert private.baixar_lista44(job.id)=convert_to('%PDF-teste','UTF8');
 select primeira_autorizacao_download_em into strict prazo from private.fila_listas44 where id=job.id;
 assert private.baixar_lista44(job.id) is not null;
 assert (select primeira_autorizacao_download_em from private.fila_listas44 where id=job.id)=prazo;
 delete from private.acessos_individuais42 where recurso='gerador';
 assert private.baixar_lista44(job.id) is null;
 assert public.estado_lista44(job.id) is null;
end $$;
rollback;
