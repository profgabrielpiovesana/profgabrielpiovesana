insert into auth.users(id,email) select ('10000000-0000-0000-0000-00000000000'||i)::uuid,i||'@test.invalid' from generate_series(0,6)i;
insert into public.professores select id from auth.users where email='0@test.invalid';
insert into public.alunos(user_id,nome,email) select id,'Teste '||email,email from auth.users where email<>'0@test.invalid';
set role authenticated;
do $$
declare
 a uuid:='10000000-0000-0000-0000-000000000001';
 b uuid:='10000000-0000-0000-0000-000000000002';
 c uuid:='10000000-0000-0000-0000-000000000003';
 d uuid:='10000000-0000-0000-0000-000000000004';
 g jsonb:='{"nome":"ENEM","capacidade":3,"turno":"manha","formato":"indefinido","modalidade":"turma-enem"}';
 t jsonb; u jsonb; m uuid; envio jsonb; x uuid;
begin
 perform set_config('request.jwt.claim.sub',a::text,true);
 begin
   perform public.turmas37('listar'); raise exception 'aluno teve acesso';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000000',true);
 t:=jsonb_build_object('id',public.turmas37('criar',g),'versao',1);
 u:=jsonb_build_object('id',public.turmas37('criar',g||'{"nome":"Tarde"}'),'versao',1);
 perform public.turmas37('adicionar',t||jsonb_build_object('aluno',a));
 t:=t||'{"versao":2}';
 envio:=t||jsonb_build_object('alunos',array[a],'metadata','{"publico":"geral","tipo":"lista","titulo":"Teste","disciplina":"fisica","data_referencia":"2027-02-01","object_path":"11111111-0000-0000-0000-000000000000.pdf","nome_original":"Teste.pdf"}'::jsonb);
 perform public.turmas37('adicionar',t||jsonb_build_object('aluno',b));
 begin
   perform public.turmas37('publicar',envio); raise exception 'versao antiga aceita';
 exception when raise_exception then if sqlerrm not like 'Turma alterada%' then raise; end if; end;
 begin
   perform public.turmas37('publicar',envio||'{"versao":3}'); raise exception 'lista parcial aceita';
 exception when raise_exception then if sqlerrm not like 'Destinatários%' then raise; end if; end;
 m:=(public.turmas37('publicar',envio||jsonb_build_object('versao',3,'alunos',array[a,b]))#>>'{}')::uuid;
 perform public.turmas37('transferir',t||jsonb_build_object('versao',3,'aluno',b,'destino',u->'id','destinoVersao',1));
 perform public.turmas37('adicionar',t||jsonb_build_object('versao',4,'aluno',c));
 perform public.turmas37('adicionar',t||jsonb_build_object('versao',5,'aluno',d));
 begin
   perform public.turmas37('transferir',u||jsonb_build_object('versao',2,'aluno',b,'destino',t->'id','destinoVersao',6)); raise exception 'lotacao excedida';
 exception when raise_exception then if sqlerrm<>'Turma lotada.' then raise; end if; end;
 if public.turmas37('listar')->1->'alunos' is distinct from to_jsonb(array[b]) then raise exception 'perdeu aluno'; end if;
 perform public.turmas37('encerrar',t||'{"versao":6}');
 if public.turmas37('listar')->1->'envios'->0->'alunos' is distinct from to_jsonb(array[a,b]) then raise exception 'historico incorreto'; end if;
 foreach x in array array[a,b,c,d] loop
   perform set_config('request.jwt.claim.sub',x::text,true);
   if private.can_read_material(m) is distinct from (x in (a,b)) then raise exception 'leitura incorreta %',x; end if;
 end loop;
end $$;
reset role;
do $$begin
 if (select count(*) from private.destinos37 where cobertura_pendente)<>2 or (select count(*) from public.materiais_privados where publico='individual')<>1 then raise exception 'destinos'; end if;
end$$;
select 'TUR-01 OK' as resultado;
-- Usa o aluno de turma com contrato pago da suíte 0036.
\ir ../testes-0036/revisao_0036_pg.sql
set role authenticated;
do $$
declare
 a uuid:='11111111-1111-1111-1111-111111110603';
 grupo jsonb;
 pdf uuid;
begin
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000000',true);
 grupo:=jsonb_build_object('id',public.turmas37('criar','{"nome":"Preparatório","modalidade":"turma-enem","capacidade":5,"turno":"tarde","formato":"online"}'),'versao',1);
 perform public.turmas37('adicionar',grupo||jsonb_build_object('aluno',a));
 pdf:=(public.turmas37('publicar',grupo||jsonb_build_object('versao',2,'alunos',array[a],
 'metadata','{"tipo":"aula","titulo":"Revisão","disciplina":"matematica","data_referencia":"2027-02-01","object_path":"11111111-1111-1111-1111-111111111111.pdf","nome_original":"revisao.pdf"}'::jsonb))#>>'{}')::uuid;
 perform set_config('request.jwt.claim.sub',a::text,true);
 if not private.can_read_material(pdf) or private.aluno_ativo() or private.can_read_material('33333333-3333-3333-3333-333333330001') then
   raise exception 'Aluno de turma sem PDF ou com acesso ao acervo geral';
 end if;
 perform set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000003',true);
 if private.can_read_material(pdf) then raise exception 'Vazamento para outra turma'; end if;
end $$;
reset role;
select 'TUR-01 contrato restrito OK';
