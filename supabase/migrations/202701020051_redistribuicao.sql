create or replace function private.distribuir47(pool jsonb,b jsonb,sortear boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  temas jsonb:=b->'conteudos'; n int; alvo int; resultado jsonb;
begin
  if b-array['conteudos','tamanho','quantidade','objetivo','dificuldade','tipo']<>'{}'
    or exists(select from jsonb_each(b-'quantidade'-'conteudos') f where jsonb_typeof(f.value)<>'string')
    or jsonb_typeof(temas) is distinct from 'array' or jsonb_array_length(temas) not between 1 and 500
    or exists(select from jsonb_array_elements(temas) c where jsonb_typeof(c)<>'object'
       or c-'disciplina'-'tema'<>'{}' or jsonb_typeof(c->'disciplina') is distinct from 'string'
       or jsonb_typeof(c->'tema') is distinct from 'string')
    then raise exception 'CONTEUDOS_INVALIDOS'; end if;
  select count(distinct c) into n from jsonb_array_elements(temas) c;
  if n<>jsonb_array_length(temas) then raise exception 'TEMA_DUPLICADO'; end if;
  alvo:=private.tamanho47(n,b->>'tamanho');
  -- Rodadas entre temas com disponibilidade. O mesmo recorte alimenta a prévia e o sorteio.
  with disponiveis as (
    select jsonb_build_object('disciplina',q->>'disciplina','tema',q->>'tema') c,q
    from jsonb_array_elements(pool) q
    where (not b ? 'tipo' or q->>'tipo'=b->>'tipo')
      and (not b ? 'dificuldade' or q->>'dificuldade'=b->>'dificuldade')
      and (not b ? 'objetivo' or (q->'preparacao'->>(b->>'objetivo'))::int>0)
  ), grupos as (
    select c,count(q) estoque,min((q->>'tempo_min')::int) minimo,max((q->>'tempo_min')::int) maximo
    from jsonb_array_elements(temas) t(c) left join disponiveis using(c) group by c
  ), ranking as (
    select c,q,row_number() over(partition by c order by case when sortear then random() end,q->>'id') pos
    from disponiveis join grupos using(c)
  ), escolha as materialized (
    select * from ranking order by pos,c limit alvo
  ), cotas as (
    select grupos.*,coalesce(t.total,0) meta from grupos
    left join (select c,count(*) total from escolha group by c) t using(c)
  )
  select jsonb_build_object('alvo',alvo,'metas',jsonb_build_object('pequena',private.tamanho47(n,'pequena'),
    'media',private.tamanho47(n,'media'),'grande',private.tamanho47(n,'grande')),'estoques',jsonb_build_array(sum(estoque)),
    'temas_disponiveis',count(*) filter(where meta>0),
    'quantidade',sum(meta),'viavel',sum(meta)>0,
    'minutos_min',sum(meta*minimo),'minutos_max',sum(meta*maximo),
    'distribuicao',jsonb_agg(c||jsonb_build_object('meta',meta,'quantidade',meta) order by c),
    'ids',(select jsonb_agg(q->>'id' order by pos,c) from escolha))
    into resultado from cotas;
  return resultado;
end $$;
revoke all on function private.distribuir47(jsonb,jsonb,boolean) from public,anon,authenticated;
