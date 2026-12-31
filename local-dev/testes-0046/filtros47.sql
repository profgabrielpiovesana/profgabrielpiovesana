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
rollback;
