begin;
set local lock_timeout = '4s';

-- =============================================================================
-- 1. Retenção segura de PDFs, catálogo versionado, cobertura C4-A e teto global
-- =============================================================================
alter table private.fila_listas44
  add column if not exists pdf_expirado_em timestamptz;

create table if not exists private.catalogo_gerador46 (
  edicao text primary key check (length(btrim(edicao)) between 1 and 40),
  hash_pacote text not null check (length(btrim(hash_pacote)) between 1 and 128),
  ativo boolean not null default false,
  retirado_em timestamptz,
  questoes jsonb not null check (jsonb_typeof(questoes) = 'array'),
  atualizado_em timestamptz not null default statement_timestamp(),
  check (not (ativo and retirado_em is not null))
);
create unique index if not exists catalogo_gerador46_ativo_uidx
  on private.catalogo_gerador46 ((true))
  where ativo and retirado_em is null;
alter table private.catalogo_gerador46 enable row level security;
alter table private.catalogo_gerador46 force row level security;
revoke all on private.catalogo_gerador46 from public, anon, authenticated;

-- GP45-1 exportada do pacote conferido. Nunca substituir uma edição já registrada.
insert into private.catalogo_gerador46(edicao,hash_pacote,ativo,questoes)
select 'GP45-1','e553e1dc263dba00b86565c2f6944a35a9ae525f8faf201650d6453221d2b6f7',true,'[{"ativa":true,"disciplina":"matematica","hash_conteudo":"8453615773c6239745c5993f220e7aff6673e1bc9ca4f50334639add48669cfe","id":"Q000016","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"e723fb29fbf27c6121e8e757c1318292cd610a52422fac242f5511efdbd26234","id":"Q000017","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"6abaf71da3442b3b8292ac15e0fda7924bf966bd9ef054b5519b49a4b30868d1","id":"Q000018","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"d520b528377750421bf24cb54cd25c2d8ddeaf48b4b80b84ada19e052955dfa4","id":"Q000019","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"41a2863b4869ffa601d246e5d12b634869e3bbd5c39f0906c031f0de0335fd13","id":"Q000020","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"3c7badf66b2d9f60cefffc63f310dbbb41725cfe65996e53d3e4a2b205677013","id":"Q000021","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"690c0d6730cb702bfc174178c269cb938069dd69e9792412bc2331a171d581c3","id":"Q000022","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"da5d3caf9909b1c5bd1280f8b8f06b93fdeb4d8aee48f873f99c9206c56f6044","id":"Q000023","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"144fe9978e6b337a6cd681b2d44c8f2f2ba81597480a33aa2ffaa1675b0550b7","id":"Q000024","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"391446d123c28ba784e22468d09f2cad9385ba2ba943deeccdf4059ff8c8509b","id":"Q000025","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"02b574ed4196b0901d661fe4ca840945867972eca76c12b2a4af981ba694bdb8","id":"Q000026","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"46d03844adb506a6326571e05de849418261d9b76ac825b52a93f19e1d07478d","id":"Q000027","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"f892c61eba5886cea918e9b334419b214cff7322942ff0e3729f5c1e4062d385","id":"Q000028","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"},{"ativa":true,"disciplina":"matematica","hash_conteudo":"f3bef7333abcb6d02553cc0d49f904ffcd364c9f00545a1ffc3724987714399c","id":"Q000029","revisao":2,"tema":"Propriedades matemáticas","tipo":"discursiva"}]'::jsonb
where not exists (select from private.catalogo_gerador46);

create or replace function private.proteger_catalogo46() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or old.edicao <> new.edicao or old.hash_pacote <> new.hash_pacote
     or (old.retirado_em is not null and new.retirado_em is distinct from old.retirado_em)
     or (not old.ativo and new.ativo)
     or jsonb_array_length(old.questoes) <> jsonb_array_length(new.questoes)
     or exists (
       select from jsonb_array_elements(old.questoes) with ordinality t(q,i)
       where new.questoes->(i::int-1) <> q
         and new.questoes->(i::int-1) <> (q || jsonb_build_object('ativa',false))
     ) then raise exception 'EDICAO_IMUTAVEL'; end if;
  return new;
end $$;
drop trigger if exists proteger_catalogo46 on private.catalogo_gerador46;
create trigger proteger_catalogo46 before update or delete on private.catalogo_gerador46
for each row execute function private.proteger_catalogo46();

create or replace function private.edicao_valida46(f jsonb, historico boolean)
returns boolean language plpgsql set search_path='' as $$
declare c private.catalogo_gerador46;
begin
  select * into c from private.catalogo_gerador46 where edicao=f->>'edicao' for share;
  if not found or c.retirado_em is not null or jsonb_typeof(f->'ids') is distinct from 'array'
    or (c.hash_pacote is distinct from (f->>'hash_pacote')
        and not (historico and not (f ? 'hash_pacote') and c.edicao='GP45-1'))
    then return false; end if;
  return jsonb_array_length(f->'ids') > 0 and not exists (
    select from jsonb_array_elements_text(f->'ids') t(id)
    where not exists (select from jsonb_array_elements(c.questoes) q
      where q->>'id'=t.id and q->'ativa'='true'::jsonb)
  );
end $$;
revoke all on function private.edicao_valida46(jsonb,boolean), private.proteger_catalogo46() from public,anon,authenticated;

create table if not exists private.cobertura_entrega46 (
  material_id uuid not null,
  questao_id text not null check (questao_id ~ '^Q[0-9]{6}$'),
  registrado_em timestamptz not null default statement_timestamp(),
  primary key (material_id, questao_id)
);
alter table private.cobertura_entrega46 enable row level security;
alter table private.cobertura_entrega46 force row level security;
revoke all on private.cobertura_entrega46 from public, anon, authenticated;

create table if not exists private.limites_globais46 (
  id boolean primary key default true check (id),
  ativo boolean not null default true,
  max_hora integer not null default 60 check (max_hora between 1 and 10000),
  max_dia integer not null default 250 check (max_dia between 1 and 50000),
  max_em_andamento integer not null default 8 check (max_em_andamento between 1 and 200)
);
alter table private.limites_globais46 enable row level security;
alter table private.limites_globais46 force row level security;
revoke all on private.limites_globais46 from public, anon, authenticated;

insert into private.limites_globais46 (id) values (true)
on conflict (id) do nothing;

-- =============================================================================
-- 2. Helpers puros de autorização por aluno (sem depender de set_config JWT)
-- =============================================================================
create or replace function private.acesso_individual46(p_aluno uuid, p_recurso text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_aluno is not null
    and p_recurso is not null
    and exists (
      select 1
      from private.acessos_individuais42 g
      join public.alunos a on a.user_id = g.aluno_id
      where g.aluno_id = p_aluno
        and a.ativo
        and g.recurso = p_recurso
        and (g.ate is null or g.ate >= (statement_timestamp() at time zone 'America/Sao_Paulo')::date)
    )
$$;

create or replace function private.cota_gerador46(p_aluno uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case g.modalidade_gerador when 'pago' then 5 when 'cortesia' then 3 else 0 end
    from private.acessos_individuais42 g
    where g.aluno_id = p_aluno
      and g.recurso = 'gerador'
      and private.acesso_individual46(p_aluno, 'gerador')
  ), 0)
$$;

create or replace function private.limite45(p_aluno uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cota integer;
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_manual boolean;
  v_mat record;
  v_limite_regular timestamptz;
  v_pago_ate timestamptz;
  v_plano record;
  v_inicial public.mensalidades;
  v_tem_inicial boolean;
  v_cobertura_pix timestamptz;
begin
  if p_aluno is null then
    return 0;
  end if;

  v_cota := private.cota_gerador46(p_aluno);
  if v_cota = 0 then
    return 0;
  end if;

  v_manual := exists (
    select 1
    from private.liberacoes l
    where l.aluno_id = p_aluno
      and (l.ate is null or l.ate >= v_hoje)
  );

  -- Caso 1: aluno possui matrícula via link aceita (sempre avalia a ÚLTIMA aceita)
  select m.oferta, m.inicio, m.proxima, m.modalidade, m.situacao, f.estado, f.oferta_id
    into v_mat
  from private.matricula_link27 m
  join private.fila27 f on f.id = m.pedido
  where m.aluno = p_aluno
    and m.aceito is not null
  order by m.aceito desc, m.criado desc
  limit 1;

  if found then
    -- Matrícula mais recente estornada, não confirmada, futura ou fora das modalidades elegíveis -> bloqueia (sem fallback)
    if v_mat.situacao <> 'paga'
       or v_mat.estado <> 'confirmado'
       or v_mat.oferta_id is distinct from v_mat.oferta
       or v_mat.inicio > v_hoje
       or v_mat.modalidade not in ('individual', 'turma-serie', 'turma-ifmg', 'turma-enem') then
      return 0;
    end if;

    if v_manual then
      return v_cota;
    end if;

    v_limite_regular := case
      when extract(month from v_mat.inicio) = 6
        then make_timestamptz(extract(year from v_mat.inicio)::int, 7, 1, 0, 0, 0, 'America/Sao_Paulo')
      else (private.util40(v_mat.proxima, p_aluno) + 3)::timestamp at time zone 'America/Sao_Paulo'
    end;

    select max(
      case
        when extract(month from b.competencia) = 6 then b.acesso_ate
        else (private.util40((b.acesso_ate at time zone 'America/Sao_Paulo')::date - 3, p_aluno) + 3)::timestamp
          at time zone 'America/Sao_Paulo'
      end
    )
    into v_pago_ate
    from public.mensalidades b
    where b.aluno_id = p_aluno
      and b.competencia is not null
      and b.competencia > date_trunc('month', v_mat.inicio)::date
      and b.descricao_avulsa is null
      and b.pago_em is not null
      and b.estornado_em is null
      and b.cancelada_em is null;

    -- Cobertura regular estrita: EXCLUI reserva_ate (private.reservas_julho36)
    if coalesce(private.prazo_retro41(p_aluno, greatest(v_limite_regular, v_pago_ate)) > statement_timestamp(), false) then
      return v_cota;
    end if;

    return 0;
  end if;

  -- Caso 2a: sem matricula_link27 aceita -> plano Pix recorrente ativo com cobrança automática ligada
  select p.aluno_id, p.inicio, p.dia
    into v_plano
  from private.planos_pix p
  join public.alunos a on a.user_id = p.aluno_id
  where p.aluno_id = p_aluno
    and p.ativo
    and a.ativo
    and a.cobranca_automatica;

  if found then
    if v_manual then
      return v_cota;
    end if;

    select inicial.*
      into v_inicial
    from public.mensalidades inicial
    where inicial.aluno_id = v_plano.aluno_id
      and inicial.competencia = v_plano.inicio
      and inicial.descricao_avulsa is null
    limit 1;
    v_tem_inicial := found;

    v_cobertura_pix := private.prazo_retro41(
      p_aluno,
      greatest(
        (
          select max(
            (private.util40((f.acesso_ate at time zone 'America/Sao_Paulo')::date - 3, p_aluno) + 3)::timestamp
              at time zone 'America/Sao_Paulo'
          )
          from public.mensalidades f
          where f.aluno_id = p_aluno
            and f.competencia is not null
            and f.competencia >= v_plano.inicio
            and f.descricao_avulsa is null
            and f.pago_em is not null
            and f.estornado_em is null
            and f.cancelada_em is null
        ),
        case
          when (not v_tem_inicial) or (v_inicial.estornado_em is null and v_inicial.cancelada_em is null) then
            (private.util40(
              coalesce(v_inicial.vencimento_anterior41, v_inicial.vencimento, private.vencimento_pix(v_plano.inicio, v_plano.dia)),
              p_aluno
            ) + 3)::timestamp at time zone 'America/Sao_Paulo'
        end
      )
    );

    if coalesce(v_cobertura_pix > statement_timestamp(), false) then
      return v_cota;
    end if;
  end if;

  -- Caso 2b: integrante ativo de turma não encerrada SOMENTE com respaldo de liberação manual ou fatura regular paga vigente
  if exists (
    select 1
    from private.integrantes37 i
    join private.turmas37 t on t.id = i.turma
    where i.aluno = p_aluno
      and i.saida is null
      and t.encerrada_em is null
  ) then
    if v_manual then
      return v_cota;
    end if;

    if exists (
      select 1
      from public.mensalidades f
      where f.aluno_id = p_aluno
        and f.competencia is not null
        and f.descricao_avulsa is null
        and f.pago_em is not null
        and f.estornado_em is null
        and f.cancelada_em is null
        and greatest(
          f.acesso_ate,
          (private.util40((f.acesso_ate at time zone 'America/Sao_Paulo')::date - 3, p_aluno) + 3)::timestamp
            at time zone 'America/Sao_Paulo'
        ) > statement_timestamp()
    ) then
      return v_cota;
    end if;
  end if;

  return 0;
end $$;

create or replace function private.limite45()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select private.limite45(auth.uid())
$$;

-- =============================================================================
-- 3. Expiração alinhada aos TTLs reais, retenção de PDFs e cobertura C4-A
-- =============================================================================
create or replace function private.expirar_fila46(p_aluno uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_aluno is null then
    return 0;
  end if;
  update private.fila_listas44
     set estado = 'falhou',
         ticket = null
   where aluno = p_aluno
     and (
       (estado = 'pendente' and criado_em <= statement_timestamp() - interval '120 seconds')
       or (estado = 'executando' and coalesce(vence_em, criado_em + interval '180 seconds') <= statement_timestamp())
     );
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function private.expirar_fila_global46()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update private.fila_listas44
     set estado = 'falhou',
         ticket = null
   where (estado = 'pendente' and criado_em <= statement_timestamp() - interval '120 seconds')
      or (estado = 'executando' and coalesce(vence_em, criado_em + interval '180 seconds') <= statement_timestamp());
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function private.limpar_pdfs_expirados46(p_dias integer default 30)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update private.fila_listas44
     set pdf = null,
         pdf_expirado_em = statement_timestamp()
   where estado = 'concluido'
     and concluido_em is not null
     and concluido_em < statement_timestamp() - make_interval(days => greatest(coalesce(p_dias, 30), 1))
     and pdf is not null;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Uma entrega 0037 tem material próprio. Guardar o mapa mesmo após despublicação.
alter table private.cobertura_entrega46 drop constraint if exists cobertura_entrega46_material_id_fkey;
create table if not exists private.exposicoes46(
 aluno uuid references public.alunos(user_id) on delete cascade,
 material uuid not null, questao text not null, primary key(aluno,material,questao)
);
alter table private.exposicoes46 enable row level security;
alter table private.exposicoes46 force row level security;
revoke all on private.exposicoes46 from public,anon,authenticated;
create or replace function private.registrar_cobertura_entrega46(p_material uuid, p_questoes text[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limpas text[];
  v_total integer;
begin
  if p_material is null then
    raise exception 'MATERIAL_INVALIDO' using errcode = '22023';
  end if;
  perform 1 from public.materiais_privados where id = p_material for update;
  if not found then
    raise exception 'MATERIAL_INEXISTENTE' using errcode = '22023';
  end if;
  if p_questoes is null or cardinality(p_questoes) = 0 then
    raise exception 'QUESTOES_INVALIDAS' using errcode = '22023';
  end if;
  if exists (
    select 1 from unnest(p_questoes) as q
    where q is null or q !~ '^Q[0-9]{6}$'
  ) then
    raise exception 'QUESTOES_INVALIDAS' using errcode = '22023';
  end if;

  select array_agg(distinct q order by q) into v_limpas
  from unnest(p_questoes) as q;

  perform 1 from private.entregas37 e where e.material=p_material for update;
  if exists (select from private.entregas37 e join public.materiais_privados m on m.id=e.material
             where e.material=p_material and e.caminho is distinct from m.object_path)
     or exists (select from private.cobertura_entrega46 where material_id=p_material
                group by material_id having array_agg(questao_id order by questao_id) <> v_limpas)
  then raise exception 'MAPA_DIVERGENTE_NOVA_EDICAO'; end if;

  insert into private.exposicoes46
    select a.aluno_id,p_material,q from public.acessos_materiais a cross join unnest(v_limpas) q
    where a.material_id=p_material
    on conflict do nothing;

  insert into private.cobertura_entrega46 (material_id, questao_id)
  select p_material, q
  from unnest(v_limpas) as q
  on conflict (material_id, questao_id) do nothing;

  update private.destinos37
     set cobertura_pendente = false
   where material = p_material;

  select count(*) into v_total
  from private.cobertura_entrega46
  where material_id = p_material;

  return v_total;
end $$;

-- =============================================================================
-- 4. Serialização de alteração de acesso individual em trânsito
-- =============================================================================
create or replace function public.acessos_individuais43(
  p_aluno uuid, p_recurso text default null, p_conceder boolean default null,
  p_ate date default null, p_modalidade text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  acessos jsonb;
begin
  if auth.uid() is null or not coalesce(private.is_professor(), false) then
    raise exception 'Acesso reservado ao professor' using errcode = '42501';
  end if;
  if (p_recurso = 'gerador' and p_conceder is true and
        (p_modalidade is null or p_modalidade not in ('pago', 'cortesia')))
     or (p_modalidade is not null and (p_recurso is distinct from 'gerador' or p_conceder is distinct from true)) then
    raise exception 'Escolha Pago ou Cortesia para liberar o gerador' using errcode = '22023';
  end if;

  if p_recurso = 'gerador' and p_aluno is not null then
    perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || p_aluno::text, 0));
  end if;

  acessos := public.acessos_individuais42(p_aluno, p_recurso, p_conceder, p_ate);
  if p_recurso = 'gerador' and p_conceder is true then
    update private.acessos_individuais42
       set modalidade_gerador = p_modalidade
     where aluno_id = p_aluno and recurso = 'gerador';
  end if;

  return coalesce((
    select jsonb_agg(x.item || jsonb_build_object('modalidade', g.modalidade_gerador) order by x.item->>'recurso')
    from jsonb_array_elements(acessos) x(item)
    join private.acessos_individuais42 g
      on g.aluno_id = p_aluno and g.recurso = x.item->>'recurso'
  ), '[]'::jsonb);
end $$;

-- =============================================================================
-- 5. RPCs do aluno e do worker com ordem fixa de locks e invariantes completos
-- =============================================================================
create or replace function public.minhas_listas45(p_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid := auth.uid();
  c integer;
  d date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_res jsonb;
  v_modalidade text;
  v_usadas integer;
  v_cat private.catalogo_gerador46;
  v_tem_cat boolean;
  v_total_estoque integer := 0;
  v_disponiveis integer := 0;
  v_itens jsonb;
begin
  if a is null then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || a::text, 0));

  c := private.limite45(a);
  if c = 0 then
    return null;
  end if;

  perform private.expirar_fila46(a);

  if p_id is not null then
    update private.fila_listas44
       set primeira_autorizacao_download_em = coalesce(primeira_autorizacao_download_em, statement_timestamp())
     where aluno = a
       and id = p_id
       and estado = 'concluido'
       and concluido_em is not null
       and pdf is not null
       and pdf_expirado_em is null and private.edicao_valida46(filtros,true)
     returning jsonb_build_object('pdf', encode(pdf, 'base64'), 'sha', sha256)
       into v_res;
    return v_res;
  end if;

  select modalidade_gerador into v_modalidade
  from private.acessos_individuais42
  where aluno_id = a and recurso = 'gerador';

  select count(*) into v_usadas
  from private.fila_listas44
  where aluno = a
    and estado <> 'falhou'
    and criado_em >= d::timestamp at time zone 'America/Sao_Paulo'
    and criado_em < (d + 1)::timestamp at time zone 'America/Sao_Paulo';

  select * into v_cat
  from private.catalogo_gerador46
  where ativo and retirado_em is null
  limit 1;
  v_tem_cat := found;

  if v_tem_cat then
    select
      count(*) filter (where coalesce((q->>'ativa')::boolean, false)),
      count(*) filter (
        where coalesce((q->>'ativa')::boolean, false)
          and not exists (select from private.destinos37 d where d.aluno=a and d.cobertura_pendente)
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
    into v_total_estoque, v_disponiveis
    from jsonb_array_elements(v_cat.questoes) as q;
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', s.id,
        'data', s.criado_em,
        'estado', s.estado,
        'quantidade', jsonb_array_length(s.filtros->'ids'),
        'edicao', s.filtros->>'edicao',
        'baixavel', (s.estado = 'concluido' and s.concluido_em is not null and s.pdf is not null and s.pdf_expirado_em is null and private.edicao_valida46(s.filtros,true)),
        'pdf_expirado', (s.estado = 'concluido' and (s.pdf_expirado_em is not null or s.pdf is null)),
        'baixado', (s.primeira_autorizacao_download_em is not null)
      )
      order by s.criado_em desc
    ),
    '[]'::jsonb
  )
  into v_itens
  from (
    select *
    from private.fila_listas44
    where aluno = a
      and filtros ? 'ids'
      and filtros ? 'edicao'
    order by criado_em desc
    limit 100
  ) as s;

  return jsonb_build_object(
    'limite', c,
    'modalidade', v_modalidade,
    'usadas', v_usadas,
    'edicao', case when v_tem_cat then v_cat.edicao else null end,
    'disponiveis_ineditas', v_disponiveis,
    'total_estoque', v_total_estoque,
    'itens', v_itens
  );
end $$;

create or replace function public.gerar_lista45(
  p_chave uuid,
  p_quantidade integer,
  p_repetir boolean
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
  if a is null or p_chave is null or p_quantidade is null or p_quantidade not between 1 and 5 or p_repetir is null then
    raise exception 'PEDIDO_INVALIDO' using errcode = '22023';
  end if;

  -- Ordem fixa de locks: lock global -> lock do aluno (elimina deadlocks)
  perform pg_advisory_xact_lock(46004501);
  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || a::text, 0));

  v_limite := private.limite45(a);
  if v_limite = 0 then
    raise exception 'SEM_ACESSO' using errcode = '42501';
  end if;

  perform private.expirar_fila_global46();

  -- Replay idempotente antes de qualquer consumo de cota/teto global
  select * into r
  from private.fila_listas44
  where aluno = a and chave = p_chave;

  if found then
    if r.filtros->'repetir' is distinct from to_jsonb(p_repetir)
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

  select array(
    select q->>'id'
    from jsonb_array_elements(v_cat.questoes) as q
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
    order by random()
    limit p_quantidade
  ) into sel;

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
    jsonb_build_object('ids', sel, 'repetir', p_repetir, 'edicao', v_cat.edicao, 'hash_pacote',v_cat.hash_pacote),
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

create or replace function public.retirar_pdf44(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aluno uuid;
  r private.fila_listas44;
  t uuid := gen_random_uuid();
  v_limite integer;
  v_dia date;
  v_usadas integer;
begin
  if p_ticket is null or length(p_ticket) = 0 then
    return null;
  end if;

  -- Localiza o aluno sem lock de linha para manter ordem fixa: lock_aluno -> row lock
  select aluno into v_aluno
  from private.fila_listas44
  where ticket = p_ticket
    and estado = 'pendente';

  if not found then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || v_aluno::text, 0));
  perform private.expirar_fila46(v_aluno);

  select * into r
  from private.fila_listas44
  where aluno = v_aluno
    and ticket = p_ticket
    and estado = 'pendente'
    and criado_em > statement_timestamp() - interval '120 seconds'
  for update;

  if not found then
    return null;
  end if;

  v_limite := private.limite45(r.aluno);
  v_dia := (r.criado_em at time zone 'America/Sao_Paulo')::date;

  select count(*) into v_usadas
  from private.fila_listas44
  where aluno = r.aluno
    and estado <> 'falhou'
    and criado_em >= v_dia::timestamp at time zone 'America/Sao_Paulo'
    and criado_em < (v_dia + 1)::timestamp at time zone 'America/Sao_Paulo';

  if v_limite = 0 or v_usadas > v_limite or not private.edicao_valida46(r.filtros,false) then
    update private.fila_listas44
       set estado = 'falhou',
           ticket = null,
           pdf = null
     where id = r.id;
    return null;
  end if;

  update private.fila_listas44
     set ticket = null,
         estado = 'executando',
         tentativa = t,
         tentativas = tentativas + 1,
         vence_em = statement_timestamp() + interval '100 seconds'
   where id = r.id;

  return jsonb_build_object(
    'token', t,
    'ids', r.filtros->'ids',
    'edicao', r.filtros->>'edicao', 'hash_pacote',r.filtros->>'hash_pacote'
  );
end $$;

create or replace function public.entregar_pdf44(p_token uuid, p_pdf text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aluno uuid;
  r private.fila_listas44;
  v_limite integer;
  v_dia date;
  v_usadas integer;
  dados bytea;
begin
  if p_token is null then
    return false;
  end if;

  -- Localiza o aluno sem lock de linha para manter ordem fixa: lock_aluno -> row lock
  select aluno into v_aluno
  from private.fila_listas44
  where tentativa = p_token
    and estado = 'executando';

  if not found then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || v_aluno::text, 0));

  select * into r
  from private.fila_listas44
  where aluno = v_aluno
    and tentativa = p_token
    and estado = 'executando'
    and vence_em > statement_timestamp()
  for update;

  if not found then
    return false;
  end if;

  v_limite := private.limite45(r.aluno);
  v_dia := (r.criado_em at time zone 'America/Sao_Paulo')::date;

  select count(*) into v_usadas
  from private.fila_listas44
  where aluno = r.aluno
    and estado <> 'falhou'
    and criado_em >= v_dia::timestamp at time zone 'America/Sao_Paulo'
    and criado_em < (v_dia + 1)::timestamp at time zone 'America/Sao_Paulo';

  if v_limite = 0 or v_usadas > v_limite or not private.edicao_valida46(r.filtros,false) then
    update private.fila_listas44
       set estado = 'falhou',
           ticket = null,
           pdf = null
     where id = r.id;
    return false;
  end if;

  dados := null;
  if p_pdf is not null and length(p_pdf) between 100 and 2800000 then
    begin
      dados := decode(p_pdf, 'base64');
    exception when invalid_parameter_value then
      dados := null;
    end;

    if dados is not null then
      if octet_length(dados) > 2097152
         or octet_length(dados) < 10
         or substring(dados from 1 for 5) <> decode('255044462d', 'hex')
         or position(
              convert_to('%%EOF', 'UTF8')
              in substring(dados from greatest(1, octet_length(dados) - 1023))
            ) = 0 then
        dados := null;
      end if;
    end if;
  end if;

  if not private.finalizar_lista44(r.id, p_token, dados) then
    return false;
  end if;

  update private.fila_listas44
     set concluido_em = statement_timestamp()
   where id = r.id
     and estado = 'concluido';

  return found;
end $$;

-- =============================================================================
-- 6. Revisão estrita de privilégios
-- =============================================================================
revoke all on function
  private.acesso_individual46(uuid, text),
  private.cota_gerador46(uuid),
  private.limite45(uuid),
  private.limite45(),
  private.expirar_fila46(uuid),
  private.expirar_fila_global46(),
  private.limpar_pdfs_expirados46(integer),
  private.registrar_cobertura_entrega46(uuid, text[])
from public, anon, authenticated;

revoke all on function
  public.acessos_individuais43(uuid, text, boolean, date, text),
  public.minhas_listas45(uuid),
  public.gerar_lista45(uuid, integer, boolean),
  public.retirar_pdf44(text),
  public.entregar_pdf44(uuid, text)
from public, anon, authenticated;

grant execute on function
  public.acessos_individuais43(uuid, text, boolean, date, text),
  public.minhas_listas45(uuid),
  public.gerar_lista45(uuid, integer, boolean)
to authenticated;

grant execute on function
  public.retirar_pdf44(text),
  public.entregar_pdf44(uuid, text)
to anon;

notify pgrst, 'reload schema';
commit;
