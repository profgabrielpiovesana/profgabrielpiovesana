begin;
do $$
declare
 cat jsonb:='[{"id":"A","ativa":true,"disciplina":"fisica","dificuldade":3,"tempo_min":4,"preparacao":{"enem":2}},{"id":"B","ativa":true,"disciplina":"matematica","tempo_min":5}]';
 r jsonb;
begin
 assert not has_function_privilege('anon','public.previa_lista47(jsonb,boolean)','execute');
 assert not has_function_privilege('authenticated','private.pedido47(uuid,integer,boolean,jsonb,boolean)','execute');
 r:=private.filtrar47(gen_random_uuid(),cat,'[{"quantidade":1},{"quantidade":1,"objetivo":"enem","dificuldade":"3"}]',true,false);
 assert r->'ids'='["B","A"]' and r->>'minutos_max'='9';
 r:=private.filtrar47(gen_random_uuid(),cat,'[{"quantidade":1,"objetivo":"enem"},{"quantidade":1,"disciplina":"fisica"}]',true,false);
 assert r->>'viavel'='false' and r->'estoques'='[1,1]';
 begin
 perform private.filtrar47(gen_random_uuid(),cat,'[{"quantidade":4},{"quantidade":2}]',true,true);
 raise exception 'aceitou excesso';
 exception when others then assert sqlerrm='MAXIMO_CINCO'; end;
 begin
 perform private.filtrar47(gen_random_uuid(),cat,'[{"quantidade":1,"id":"A"}]',true,true);
 raise exception 'aceitou id';
 exception when others then assert sqlerrm='BLOCO_INVALIDO'; end;
end $$;
do $$
declare cat jsonb; r jsonb; lista jsonb;
begin
 select jsonb_agg(jsonb_build_object('id',i::text,'ativa',true,'disciplina','fisica','tema','T'||i)) into cat from generate_series(1,7) i;
 select jsonb_agg(q-'ativa'-'id') into lista from jsonb_array_elements(cat) q where q->>'id'<>'7';
 r:=private.filtrar47(gen_random_uuid(),cat,jsonb_build_array(jsonb_build_object('quantidade',3,'conteudos',lista)),true,true);
 assert r->>'temas_disponiveis'='6' and jsonb_array_length(r->'ids')=3 and not (r->'ids' ? '7');
end $$;
rollback;
begin;
do $$
declare cat jsonb; temas jsonb; r jsonb; b jsonb;
begin
 select jsonb_agg(jsonb_build_object('id',i::text,'ativa',true,'disciplina','fisica','tema','T'||(i%25)))
 into cat from generate_series(1,500) i;
 foreach b in array array['[1,4,8,15]','[2,6,12,20]','[3,8,15,24]','[4,10,18,28]','[5,10,20,30]','[6,12,24,36]','[8,12,24,40]','[10,15,30,50]','[15,18,36,60]','[20,20,40,80]','[25,25,50,100]']::jsonb[] loop
   select jsonb_agg(jsonb_build_object('disciplina','fisica','tema','T'||i)) into temas from generate_series(0,(b->>0)::int-1) i;
   r:=private.distribuir47(cat,jsonb_build_object('conteudos',temas,'tamanho','grande'),true);
   assert r->'metas'->'pequena'=b->1 and r->'metas'->'media'=b->2 and r->'quantidade'=b->3;
   assert (select count(distinct x) from jsonb_array_elements(r->'ids') x)=(b->>3)::int;
 end loop;
 assert private.tamanho47(101,'pequena')=100 and private.tamanho47(60,'media')=100;
end $$;
rollback;
