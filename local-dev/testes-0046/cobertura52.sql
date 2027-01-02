begin;
insert into auth.users(id,email) values ('52000000-0000-0000-0000-000000000001','prof52@example.invalid');
insert into public.professores values ('52000000-0000-0000-0000-000000000001');
set local role authenticated;
do $$ begin
 perform public.cobertura_resolucoes52();
 raise exception 'Acesso indevido';
exception when insufficient_privilege then null;
end $$;
reset role;
set local request.jwt.claim.sub='52000000-0000-0000-0000-000000000001';
insert into public.temas_portal(id,disciplina,nome,unidade) values
 ('52000000-0000-0000-0000-000000000010','matematica','Teste de Matemática','Teste');
insert into public.aulas_portal(tema_id,titulo,youtube_id,publicado) values
 ('52000000-0000-0000-0000-000000000010','Resolução','Simulado_01',true);
do $gp$
declare aula uuid;
begin
 select a.id into strict aula from public.aulas_portal a
 join public.temas_portal t on t.id=a.tema_id
 where a.publicado and a.youtube_id='Simulado_01' and t.disciplina='matematica'
 for share of a,t;
 update private.gabaritos49 g set aula_id=aula,video_esperado='Simulado_01'
 where g.edicao='TESTE131' and g.hash_pacote='f1a5d4b3ec822b66abdaffcc7b62e38f5783c78bda0c1a345173eaa78d22e1e7' and g.questao='Q000016'
 and exists (select from private.catalogo_gerador46 c where c.edicao=g.edicao
 and c.hash_pacote=g.hash_pacote and c.retirado_em is null
 and c.questoes @> jsonb_build_array(jsonb_build_object('id',g.questao,'ativa',true)));
 if not found then raise exception 'EDICAO_INCOMPATIVEL Q000016'; end if;
end $gp$;
set local role authenticated;
do $$ declare dados jsonb:=public.cobertura_resolucoes52(); begin
 if jsonb_array_length(dados)<>131 or not dados @> '[{"id":"Q000016","video":true}]' then raise exception 'Cobertura incorreta'; end if;
end $$;
reset role;
update public.aulas_portal set youtube_id='Simulado_02' where youtube_id='Simulado_01';
do $$ begin
 if public.cobertura_resolucoes52() @> '[{"video":true}]' then raise exception 'Vídeo trocado'; end if;
end $$;
rollback;
\echo COBERTURA_131_OK
