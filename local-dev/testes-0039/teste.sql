begin;
set local role authenticated;
do $$
declare
 r jsonb:='{"avulsa":6000,"i1":22000,"i2":40000,"i3":57000,"i4":72000,"i5":88000,"serie":25000,"enem":25000,"ifmg":25000,"indicacao":10,"teto":50,"irmaos2":5,"irmaos3":10,"org2":5,"org3":10,"org4":15,"minimo":3,"maximo":5,"prazo":48,"julho":20,"tolerancia":3,"antecedencia":5}';
 h jsonb;
 pedido uuid:=gen_random_uuid();
begin
 if has_function_privilege('anon','public.tabela_comercial39(integer,integer,jsonb,uuid)','execute') or
 has_table_privilege('authenticated','private.tabelas39','select') then raise exception 'privilegios indevidos'; end if;
 perform set_config('request.jwt.claim.sub','11111111-1111-1111-1111-111111110603',true);
 begin
   perform public.tabela_comercial39(2028,0,r);
   raise exception 'aluno gravou';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
 perform public.tabela_comercial39(2028,0,r,pedido);
 if jsonb_array_length(public.tabela_comercial39(2028,0,r,pedido))<>1 then raise exception 'replay'; end if;
 begin
   perform public.tabela_comercial39(2028,0,r||'{"enem":32000}',pedido);
   raise exception 'pedido alterado';
 exception when others then if sqlerrm <> 'PEDIDO_DIVERGENTE' then raise; end if; end;
 begin
   perform public.tabela_comercial39(2028,1,r||'{"i3":10000}');
   raise exception 'preco decrescente';
 exception when others then if sqlerrm <> 'REGRAS_INCONSISTENTES' then raise; end if; end;
 begin
   perform public.tabela_comercial39(2028,0,r);
   raise exception 'conflito ignorado';
 exception when others then if sqlerrm <> 'VERSAO_DESATUALIZADA' then raise; end if; end;
 begin
   perform public.tabela_comercial39(2027,0,r);
   raise exception '2027 alterado';
 exception when others then if sqlerrm <> 'ANO_INVALIDO' then raise; end if; end;
 begin
   perform public.tabela_comercial39(2028,1,r||'{"maximo":2}');
   raise exception 'limites';
 exception when others then if sqlerrm <> 'REGRAS_INCONSISTENTES' then raise; end if; end;
 begin
   perform public.tabela_comercial39(2028,1,r-'prazo');
   raise exception 'incompleto';
 exception when others then if sqlerrm <> 'REGRA_INVALIDA prazo' then raise; end if; end;
 perform public.tabela_comercial39(2028,1,r||'{"enem":31000}');
 h:=public.tabela_comercial39(2028);
 if jsonb_array_length(h)<>2 or h->1->'regras' is distinct from r or h->0->'regras'->>'enem' is distinct from '31000'
 or public.tabela_comercial39(2029)<>'[]' then raise exception 'historico'; end if;
end$$;
rollback;
