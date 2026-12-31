-- Proposta local. Aplicar após 0046 e registrar nova edição com metadados.
-- No máximo cinco vagas. Cinco candidatos por vaga bastam, pois as outras
-- quatro vagas podem ocupar no máximo quatro deles. Retrocede em colisões.
create or replace function private.combinar47(opcoes jsonb, usados text[])
returns text[] language plpgsql immutable set search_path='' as $$
declare candidato text; resultado text[];
begin
  if cardinality(usados)=jsonb_array_length(opcoes) then return usados; end if;
  for candidato in select jsonb_array_elements_text(opcoes->cardinality(usados)) loop
    if not candidato=any(usados) then
      resultado:=private.combinar47(opcoes,array_append(usados,candidato));
      if resultado is not null then return resultado; end if;
    end if;
  end loop;
  return null;
end $$;
revoke all on function private.combinar47(jsonb,text[]) from public, anon, authenticated;

-- Interpolação linear arredondada nos intervalos da tabela editorial.
create or replace function private.tamanho47(n integer,t text) returns integer
language plpgsql immutable set search_path='' as $$
declare
  x int[]:=array[1,2,3,4,5,6,8,10,15,20,25];
  y int[]:=case t when 'pequena' then array[4,6,8,10,10,12,12,15,18,20,25]
    when 'media' then array[8,12,15,18,20,24,24,30,36,40,50]
    when 'grande' then array[15,20,24,28,30,36,40,50,60,80,100] end;
begin
  if y is null or n is null or n<1 then raise exception 'TAMANHO_INVALIDO'; end if;
  for i in 2..11 loop
    if n<=x[i] then return y[i-1]+round((n-x[i-1])::numeric*(y[i]-y[i-1])/(x[i]-x[i-1])); end if;
  end loop;
  return least(100,n*(y[11]/25));
end $$;
revoke all on function private.tamanho47(integer,text) from public,anon,authenticated;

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
  -- Uma cota por tema. Distribuir apenas o resto da divisão, sem
  -- transferir a cota dos temas com pouco estoque para outros temas.
  with disponiveis as (
    select jsonb_build_object('disciplina',q->>'disciplina','tema',q->>'tema') c,q
    from jsonb_array_elements(pool) q
    where (not b ? 'tipo' or q->>'tipo'=b->>'tipo')
      and (not b ? 'dificuldade' or q->>'dificuldade'=b->>'dificuldade')
      and (not b ? 'objetivo' or (q->'preparacao'->>(b->>'objetivo'))::int>0)
  ), grupos as (
    select c,count(q) estoque,min((q->>'tempo_min')::int) minimo,max((q->>'tempo_min')::int) maximo
    from jsonb_array_elements(temas) t(c) left join disponiveis using(c) group by c
  ), cotas as (
    select *,alvo/n + (row_number() over(order by (estoque>alvo/n) desc,c)<=alvo%n)::int meta from grupos
  ), escolha as (
    select c,q,row_number() over(partition by c order by case when sortear then random() end,q->>'id') pos
    from disponiveis join cotas using(c)
  )
  select jsonb_build_object('alvo',alvo,'metas',jsonb_build_object('pequena',private.tamanho47(n,'pequena'),
    'media',private.tamanho47(n,'media'),'grande',private.tamanho47(n,'grande')),'estoques',jsonb_build_array(sum(estoque)),
    'temas_disponiveis',count(*) filter(where least(meta,estoque)>0),
    'quantidade',sum(least(meta,estoque)),'viavel',sum(least(meta,estoque))>0,
    'minutos_min',sum(least(meta,estoque)*minimo),'minutos_max',sum(least(meta,estoque)*maximo),
    'distribuicao',jsonb_agg(c||jsonb_build_object('meta',meta,'quantidade',least(meta,estoque)) order by c),
    'ids',(select jsonb_agg(q->>'id' order by pos,c) from escolha join cotas using(c) where pos<=meta))
    into resultado from cotas;
  return resultado;
end $$;
revoke all on function private.distribuir47(jsonb,jsonb,boolean) from public,anon,authenticated;

create or replace function private.filtrar47(a uuid, catalogo jsonb, blocos jsonb, p_repetir boolean, sortear boolean)
returns jsonb language plpgsql set search_path='' as $$
declare
  pool jsonb; b jsonb; opcoes jsonb:='[]'; contagens jsonb:='[]';
  candidatos jsonb; n int; total int:=0; qtd int; cobertura int:='0';
  minimo int:=0; maximo int:=0; t1 int; t2 int; ids text[];
begin
  if jsonb_typeof(blocos) is distinct from 'array' or jsonb_array_length(blocos) not between 1 and 5
     or p_repetir is null or length(blocos::text)>65536 then raise exception 'BLOCOS_INVALIDOS'; end if;
  select coalesce(jsonb_agg(q),'[]') into pool from jsonb_array_elements(catalogo) q
    where coalesce((q->>'ativa')::boolean, false)
      and (
        p_repetir
        or (
          not exists (select from private.destinos37 d where d.aluno=a and d.cobertura_pendente)
          and not exists (select from private.exposicoes46 x where x.aluno=a and x.questao=q->>'id')
          and not exists (
            select 1
            from private.fila_listas44 f
            where f.aluno = a
              and f.estado <> 'falhou'
              and (f.filtros->'ids') ? (q->>'id')
          )
          and not exists (
            select 1
            from private.cobertura_entrega46 ce
            where ce.questao_id = (q->>'id')
              and (
                exists (
                  select 1
                  from public.acessos_materiais am
                  join public.materiais_privados mp on mp.id = am.material_id
                  where am.material_id = ce.material_id
                    and am.aluno_id = a
                    and mp.publicado
                )
                or exists (
                  select 1
                  from private.destinos37 d37
                  where d37.material = ce.material_id
                    and d37.aluno = a
                )
              )
          )
        )
      )
;
  if jsonb_array_length(blocos)=1 and (blocos->0) ? 'tamanho' then
    return private.distribuir47(pool,blocos->0,sortear);
  end if;
  for b in select jsonb_array_elements(blocos) loop
    if jsonb_typeof(b)<>'object' or b-array['quantidade','disciplina','tema','tipo','dificuldade','objetivo','conteudos'] <> '{}'
       or jsonb_typeof(b->'quantidade') is distinct from 'number' or b->>'quantidade' !~ '^[1-5]$'
       or exists(select from jsonb_each(b-'quantidade'-'conteudos') f where jsonb_typeof(f.value)<>'string' or f.value='""'::jsonb)
       or (b ? 'dificuldade' and b->>'dificuldade' !~ '^[1-5]$') then raise exception 'BLOCO_INVALIDO'; end if;
    if b ? 'conteudos' and (
      jsonb_typeof(b->'conteudos') <> 'array' or jsonb_array_length(b->'conteudos') not between 1 and 500
      or exists (select from jsonb_array_elements(b->'conteudos') c
        where jsonb_typeof(c)<>'object' or c-'disciplina'-'tema'<>'{}'
          or jsonb_typeof(c->'disciplina') is distinct from 'string'
          or jsonb_typeof(c->'tema') is distinct from 'string')
    ) then raise exception 'CONTEUDOS_INVALIDOS'; end if;
    n:=(b->>'quantidade')::int;
    total:=total+n;
    if total>5 then raise exception 'MAXIMO_CINCO'; end if;
    select count(*),min((q->>'tempo_min')::int),max((q->>'tempo_min')::int),
      coalesce(to_jsonb((array_agg(q->>'id' order by rodada, case when sortear then random() end,q->>'id'))[1:5]), '[]'), count(distinct (q->>'disciplina',q->>'tema'))
      into qtd,t1,t2,candidatos,cobertura
    from (
      -- Uma questão de cada tema elegível antes da segunda do mesmo tema.
      select q, row_number() over(partition by q->>'disciplina',q->>'tema'
        order by case when sortear then random() end,q->>'id') rodada
      from jsonb_array_elements(pool) q
      where q @> (b-array['quantidade','objetivo','dificuldade','conteudos'])
      and (not b ? 'conteudos' or b->'conteudos' @> jsonb_build_array(
        jsonb_build_object('disciplina',q->>'disciplina','tema',q->>'tema')))
      and (not b ? 'dificuldade' or q->>'dificuldade'=b->>'dificuldade')
      and (not b ? 'objetivo' or (q->'preparacao'->>(b->>'objetivo'))::int>0)
    ) elegiveis;
    contagens:=contagens||to_jsonb(qtd);
    minimo:=minimo+t1*n;
    maximo:=maximo+t2*n;
    for i in 1..n loop opcoes:=opcoes||jsonb_build_array(candidatos); end loop;
  end loop;
  ids:=private.combinar47(opcoes,'{}');
  return jsonb_build_object('ids',ids,'viavel',ids is not null,'temas_disponiveis',cobertura,'estoques',contagens,'minutos_min',minimo,'minutos_max',maximo);
end $$;
revoke all on function private.filtrar47(uuid,jsonb,jsonb,boolean,boolean) from public,anon,authenticated;

create or replace function public.previa_lista47(p_blocos jsonb,p_repetir boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); cat jsonb; menu jsonb;
begin
  if a is null or coalesce(private.limite45(a),0)<=0 then raise exception 'SEM_ACESSO' using errcode='42501'; end if;
  select questoes into cat from private.catalogo_gerador46 where ativo and retirado_em is null;
  if cat is null then raise exception 'MANUTENCAO'; end if;
  select jsonb_agg(distinct jsonb_build_object('disciplina',q->>'disciplina','tema',q->>'tema','tipo',q->>'tipo',
    'nivel',q->>'dificuldade','objetivos',array(select key from jsonb_each_text(q->'preparacao') where value::int>0 order by key)))
    into menu from jsonb_array_elements(cat) q where q->>'ativa'='true';
  if jsonb_array_length(p_blocos)=1 and (p_blocos->0) ? 'tamanho' and not (p_blocos->0) ? 'conteudos' then
    p_blocos:=jsonb_set(p_blocos,'{0,conteudos}',coalesce((select jsonb_agg(distinct jsonb_build_object('disciplina',q->>'disciplina','tema',q->>'tema')) from jsonb_array_elements(cat) q where q->>'ativa'='true'),'[]'));
  end if;
  return (private.filtrar47(a,cat,p_blocos,p_repetir,false)-'ids')||jsonb_build_object('menu',coalesce(menu,'[]'));
end $$;
revoke all on function public.previa_lista47(jsonb,boolean) from public,anon;
grant execute on function public.previa_lista47(jsonb,boolean) to authenticated;

create or replace function private.pedido47(
  p_chave uuid,
  p_quantidade integer,
  p_repetir boolean, p_blocos jsonb, p_progressiva boolean
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid := auth.uid();
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_limite integer;
  v_glob private.limites_globais46;
  v_cat private.catalogo_gerador46;
  r private.fila_listas44;
  sel text[];
  destino text;
  senha text;
  v uuid := gen_random_uuid();
begin
  if p_progressiva is null or a is null or p_chave is null or p_quantidade is null or p_quantidade not between 1 and 100 or (p_blocos is null and p_quantidade>5) or p_repetir is null then
    raise exception 'PEDIDO_INVALIDO' using errcode = '22023';
  end if;

  -- Ordem fixa de locks: lock global -> lock do aluno (elimina deadlocks)
  perform pg_advisory_xact_lock(46004501);
  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || a::text, 0));

  v_limite := private.limite45(a);
  if coalesce(v_limite,0) <= 0 then
    raise exception 'SEM_ACESSO' using errcode = '42501';
  end if;

  perform private.expirar_fila_global46();

  -- Replay idempotente antes de qualquer consumo de cota/teto global
  select * into r
  from private.fila_listas44
  where aluno = a and chave = p_chave;

  if found then
    if r.filtros->'blocos' is distinct from p_blocos
       or coalesce((r.filtros->>'progressiva')::boolean,false)<>p_progressiva
       or r.filtros->'repetir' is distinct from to_jsonb(p_repetir)
       or jsonb_array_length(r.filtros->'ids') <> p_quantidade then
      return jsonb_build_object('erro', 'CHAVE_DIVERGENTE');
    end if;
    return jsonb_build_object('id', r.id, 'estado', r.estado);
  end if;

  select * into v_glob from private.limites_globais46 where id = true;
  if not found or not v_glob.ativo then
    return jsonb_build_object('erro', 'MANUTENCAO');
  end if;

  select * into v_cat
  from private.catalogo_gerador46
  where ativo and retirado_em is null
  limit 1 for share;
  if not found then
    return jsonb_build_object('erro', 'MANUTENCAO');
  end if;

  if (
    select count(*)
    from private.fila_listas44
    where aluno = a
      and criado_em > statement_timestamp() - interval '24 hours'
  ) >= 10 then
    return jsonb_build_object('erro', 'TENTATIVAS');
  end if;

  if (
    select count(*)
    from private.fila_listas44
    where aluno = a
      and estado <> 'falhou'
      and criado_em >= v_hoje::timestamp at time zone 'America/Sao_Paulo'
      and criado_em < (v_hoje + 1)::timestamp at time zone 'America/Sao_Paulo'
  ) >= v_limite then
    return jsonb_build_object('erro', 'COTA_DIARIA');
  end if;

  if exists (
    select 1
    from private.fila_listas44
    where aluno = a
      and estado in ('pendente', 'executando')
  ) then
    return jsonb_build_object('erro', 'AGUARDE');
  end if;

  if (
    select count(*)
    from private.fila_listas44
    where estado in ('pendente', 'executando')
  ) >= v_glob.max_em_andamento then
    return jsonb_build_object('erro', 'FILA_CHEIA');
  end if;

  if (
    select count(*)
    from private.fila_listas44
    where estado <> 'falhou'
      and criado_em > statement_timestamp() - interval '1 hour'
  ) >= v_glob.max_hora
  or (
    select count(*)
    from private.fila_listas44
    where estado <> 'falhou'
      and criado_em >= v_hoje::timestamp at time zone 'America/Sao_Paulo'
      and criado_em < (v_hoje + 1)::timestamp at time zone 'America/Sao_Paulo'
  ) >= v_glob.max_dia then
    return jsonb_build_object('erro', 'LIMITE_GLOBAL');
  end if;

  if p_blocos is null then
    select array(select q->>'id' from jsonb_array_elements(v_cat.questoes) q
    where coalesce((q->>'ativa')::boolean, false)
      and (
        p_repetir
        or (
          not exists (select from private.destinos37 d where d.aluno=a and d.cobertura_pendente)
          and not exists (select from private.exposicoes46 x where x.aluno=a and x.questao=q->>'id')
          and not exists (
            select 1
            from private.fila_listas44 f
            where f.aluno = a
              and f.estado <> 'falhou'
              and (f.filtros->'ids') ? (q->>'id')
          )
          and not exists (
            select 1
            from private.cobertura_entrega46 ce
            where ce.questao_id = (q->>'id')
              and (
                exists (
                  select 1
                  from public.acessos_materiais am
                  join public.materiais_privados mp on mp.id = am.material_id
                  where am.material_id = ce.material_id
                    and am.aluno_id = a
                    and mp.publicado
                )
                or exists (
                  select 1
                  from private.destinos37 d37
                  where d37.material = ce.material_id
                    and d37.aluno = a
                )
              )
          )
        )
      )
    order by random() limit p_quantidade) into sel;
  else
    select array_agg(item order by case when p_progressiva then (q->>'dificuldade')::int end, pos)
      into sel from jsonb_array_elements_text(nullif(private.filtrar47(a,v_cat.questoes,p_blocos,p_repetir,true)->'ids','null')) with ordinality t(item,pos)
      join jsonb_array_elements(v_cat.questoes) q on q->>'id'=item;
    if sel is null or cardinality(sel)<>p_quantidade then return jsonb_build_object('erro','ESTOQUE_BLOCOS'); end if;
  end if;

  if coalesce(cardinality(sel), 0) <> p_quantidade then
    return jsonb_build_object('erro', 'ESTOQUE', 'restam', coalesce(cardinality(sel), 0));
  end if;

  select url, decrypted_secret into strict destino, senha
  from private.destino45
  join vault.decrypted_secrets on segredo = id;

  insert into private.fila_listas44 (aluno, chave, filtros, ticket)
  values (
    a,
    p_chave,
    jsonb_build_object('ids', sel, 'repetir', p_repetir, 'edicao', v_cat.edicao, 'hash_pacote',v_cat.hash_pacote)
      || case when p_blocos is null then '{}'::jsonb else jsonb_build_object('blocos',p_blocos,'progressiva',p_progressiva) end,
    encode(extensions.hmac('claim:' || v::text, senha, 'sha256'), 'hex')
  )
  returning * into r;

  perform net.http_post(
    url := destino,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-GP', encode(extensions.hmac('dispatch:' || v::text, senha, 'sha256'), 'hex')
    ),
    body := jsonb_build_object('ticket', v),
    timeout_milliseconds := 80000
  );

  return jsonb_build_object('id', r.id, 'estado', r.estado);
end $$;

revoke all on function private.pedido47(uuid,integer,boolean,jsonb,boolean) from public,anon,authenticated;
create or replace function public.gerar_lista45(p_chave uuid,p_quantidade integer,p_repetir boolean)
returns jsonb language sql security definer set search_path='' as $$
  select private.pedido47(p_chave,p_quantidade,p_repetir,null,false)
$$;
create or replace function public.gerar_lista47(p_chave uuid,p_blocos jsonb,p_repetir boolean,p_progressiva boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare n int;
begin
  if p_blocos is null or jsonb_array_length(p_blocos)>5 or length(p_blocos::text)>65536 then raise exception 'BLOCOS_INVALIDOS'; end if;
  select sum((b->>'quantidade')::int) into n from jsonb_array_elements(p_blocos) b;
  return private.pedido47(p_chave,n,p_repetir,p_blocos,p_progressiva);
end $$;
revoke all on function public.gerar_lista47(uuid,jsonb,boolean,boolean) from public,anon;
grant execute on function public.gerar_lista47(uuid,jsonb,boolean,boolean) to authenticated;
