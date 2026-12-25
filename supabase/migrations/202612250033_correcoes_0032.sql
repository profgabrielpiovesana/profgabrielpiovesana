-- =============================================================================
-- PROPOSTA ADITIVA DE CORREÇÃO PARA 202612250032_interesse_2027.sql
-- STATUS: RASCUNHO PARA REVISÃO TÉCNICA INDEPENDENTE (REV. 2 — PÓS-REVISÃO CODEX)
-- AVISO: NÃO APLICAR EM PRODUÇÃO SEM REVISÃO E AUTORIZAÇÃO EXPLÍCITA!
-- =============================================================================
-- Objetivos (estritamente aditivos — NÃO altera nem remove 0032, private.fila27 ou private.log27):
--   1. Corrigir avaliação de expiração em private.situacao27 usando statement_timestamp()
--      em vez de now() (evita leitura obsoleta após espera no pg_advisory_xact_lock).
--   2. Adicionar normalização determinística de telefone, nome, série e comprovante
--      (sem exigir extensão unaccent ou pgcrypto; usa apenas pg_catalog core).
--   3. Adicionar colunas aditivas em private.fila27 (serie_chave, client_request_id,
--      client_request_hash, oferta_id, reservado_em, expira_em, pago_em_comprovado,
--      comprovante_ref, motivo_acao, versao) e detalhes jsonb em private.log27,
--      com backfill seguro e índices para evitar seq scan no rate-limit/fila.
--   4. Criar tabelas aditivas privadas com ENABLE + FORCE ROW LEVEL SECURITY e
--      REVOKE ALL para public/anon/authenticated:
--      - private.comprovantes_reserva27 (comprovante_ref PK UNIQUE — impede reuso)
--      - private.acoes_painel27 (acao_key PK — idempotência e hash de payload)
--      Nota: o papel owner das funções SECURITY DEFINER deve possuir BYPASSRLS
--      (padrão do papel postgres no Supabase).
--   5. Endurecer validação de tipos JSON, formatos, normalização e idempotência por
--      client_request_id (replay idêntico -> true; payload divergente ->
--      CLIENT_REQUEST_ID_DIVERGENTE) em public.inscrever27(jsonb), preservando
--      assinatura e retorno boolean compatíveis com o frontend publicado.
--      Nota: rate-limit por IP + Turnstile exigem Edge Function antes do Postgres RPC.
--   6. Corrigir public.painel27(uuid,text,text):
--      - Compatibilidade de série em turma-serie (FILA por serie_chave + SERIE_INCOMPATIVEL).
--      - Permitir 'desistiu' a partir de 'expirada'.
--      - Gravar oferta_id, reservado_em e expira_em (sincronizado com prazo) em cada reserva.
--      - Recusar acao = 'prorrogar' com EXIGE_RECONCILIAR_IDEMPOTENTE (exige painel27_reconciliar).
--   7. Endurecer public.painel27_reconciliar(...):
--      - Exigir p_acao_key e p_versao_esperada (>= 1) em TODAS as ações.
--      - Idempotência via private.acoes_painel27 (mesmo payload -> replay: true;
--        payload divergente -> ACAO_KEY_DIVERGENTE).
--      - confirmar_tardio: exige oferta válida (oferta_id, reservado_em, expira_em),
--        p_pago_em BETWEEN reservado_em AND expira_em (PAGAMENTO_FORA_DA_JANELA),
--        p_comprovante_ref único (COMPROVANTE_JA_UTILIZADO), vínculo explícito à oferta
--        (EVIDENCIA_INSUFICIENTE) e, se a vaga já tiver sido realocada, registra
--        necessidade de conferência humana em private.log27 e RETORNA jsonb com
--        ok=false, erro='LOTADA_PAGAMENTO_TARDIO' (commitando o log sem exception!).
--      - renovar_expirada: revalida fila compatível sob lock antes de ocupar a vaga;
--        havendo qualquer interessado elegível aguardando na fila compatível, bloqueia
--        com FILA (expiração != pagamento tempestivo comprovado).
--      - prorrogar: idempotente via p_acao_key + p_versao_esperada (replay nunca soma +96h).
--      - remover_turno: retira turno mantendo prioridade no outro.
-- =============================================================================

begin;
set local lock_timeout = '3s';

-- 1. Helpers puros (sem dependências externas, search_path vazio)
create or replace function private.normalizar_tel27(p_valor text) returns text
language sql immutable set search_path = '' as $$
  select case
    when length(d) > 11 and left(d, 2) = '55' then substr(d, 3)
    else d
  end
  from (select regexp_replace(coalesce(p_valor, ''), '[^0-9]', '', 'g') as d) s
$$;

create or replace function private.normalizar_nome27(p_valor text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
    translate(
      lower(coalesce(p_valor, '')),
      'áàâãäéèêëíìîïóòôõöúùûüçñ',
      'aaaaaeeeeiiiiooooouuuucn'
    ),
    '\s+', ' ', 'g'
  ))
$$;

create or replace function private.normalizar_serie27(p_valor text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(
              translate(
                lower(coalesce(p_valor, '')),
                'áàâãäéèêëíìîïóòôõöúùûüçñº°ª',
                'aaaaaeeeeiiiiooooouuuucn   '
              ),
              '\m(\d+)o\M', '\1', 'g'
            ),
            '\mano\s+do\s+ensino\s+medio\M', 'em', 'g'
          ),
          '\mensino\s+medio\M', 'em', 'g'
        ),
        '\mano\s+em\M', 'em', 'g'
      ),
      '\mano\M', '', 'g'
    ),
    '\s+', ' ', 'g'
  ))
$$;

create or replace function private.normalizar_comprovante27(p_valor text) returns text
language sql immutable set search_path = '' as $$
  select nullif(upper(btrim(regexp_replace(coalesce(p_valor, ''), '\s+', '', 'g'))), '')
$$;

create or replace function private.hash_payload27(p_payload jsonb) returns text
language sql immutable set search_path = '' as $$
  select pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_payload, '{}'::jsonb)::text, 'UTF8')),
    'hex'
  )
$$;

revoke all on function
  private.normalizar_tel27(text),
  private.normalizar_nome27(text),
  private.normalizar_serie27(text),
  private.normalizar_comprovante27(text),
  private.hash_payload27(jsonb)
from public, anon, authenticated;

-- 2. Colunas aditivas e backfill seguro em private.fila27 e private.log27
alter table private.fila27
  add column if not exists serie_chave text,
  add column if not exists client_request_id uuid,
  add column if not exists client_request_hash text,
  add column if not exists oferta_id uuid,
  add column if not exists reservado_em timestamptz,
  add column if not exists expira_em timestamptz,
  add column if not exists pago_em_comprovado timestamptz,
  add column if not exists comprovante_ref text,
  add column if not exists motivo_acao text,
  add column if not exists versao integer not null default 1;

alter table private.log27
  add column if not exists detalhes jsonb;

-- Endurece RLS nas tabelas privadas (ENABLE + FORCE)
alter table private.fila27 enable row level security;
alter table private.fila27 force row level security;
alter table private.log27 enable row level security;
alter table private.log27 force row level security;
revoke all on table private.fila27, private.log27 from public, anon, authenticated;

-- Tabela aditiva de comprovantes únicos (impede reuso entre interessados ou ofertas)
create table if not exists private.comprovantes_reserva27 (
  comprovante_ref text primary key,
  fila_id uuid not null references private.fila27(id),
  oferta_id uuid not null,
  pago_em timestamptz not null,
  registrado_em timestamptz not null default clock_timestamp(),
  autor_id uuid,
  motivo text not null
);
alter table private.comprovantes_reserva27 enable row level security;
alter table private.comprovantes_reserva27 force row level security;
revoke all on table private.comprovantes_reserva27 from public, anon, authenticated;

-- Tabela aditiva de idempotência para ações do painel (evita dupla prorrogação +96h)
create table if not exists private.acoes_painel27 (
  acao_key text primary key,
  fila_id uuid not null references private.fila27(id),
  acao text not null,
  payload_hash text not null,
  versao_esperada integer not null check (versao_esperada >= 1),
  versao_final integer not null check (versao_final >= 1),
  resultado_json jsonb not null,
  criado_em timestamptz not null default clock_timestamp(),
  autor_id uuid
);
alter table private.acoes_painel27 enable row level security;
alter table private.acoes_painel27 force row level security;
revoke all on table private.acoes_painel27 from public, anon, authenticated;

-- Backfill seguro de serie_chave e expira_em (sem inventar oferta_id ou reservado_em falsos)
update private.fila27
set serie_chave = nullif(private.normalizar_serie27(contato->>'serie'), '')
where serie_chave is null;

update private.fila27
set expira_em = prazo
where expira_em is null and prazo is not null;

-- Backfill factual de reservado_em apenas quando houver log inequívoco da mesma reserva
update private.fila27 f
set reservado_em = l.instante
from (
  select distinct on (id, prazo) id, prazo, instante
  from private.log27
  where evento = 'reserva' and prazo is not null and instante is not null
  order by id, prazo, instante desc
) l
where f.reservado_em is null
  and f.id = l.id
  and f.prazo = l.prazo
  and l.instante < f.prazo;

create unique index if not exists fila27_client_request_uidx
  on private.fila27 (client_request_id)
  where client_request_id is not null;

create unique index if not exists fila27_oferta_id_uidx
  on private.fila27 (oferta_id)
  where oferta_id is not null;

create unique index if not exists fila27_comprovante_ref_uidx
  on private.fila27 (comprovante_ref)
  where comprovante_ref is not null;

create index if not exists fila27_tel_criado_idx
  on private.fila27 ((contato->>'whatsapp'), criado);

create index if not exists fila27_turnos_gin_idx
  on private.fila27 using gin (turnos);

create index if not exists fila27_serie_idx
  on private.fila27 (modalidade, serie_chave)
  where modalidade = 'turma-serie';

create index if not exists acoes_painel27_fila_idx
  on private.acoes_painel27 (fila_id, criado_em desc);

-- 3. Corrige now() -> statement_timestamp() para evitar expiração obsoleta após lock wait
create or replace function private.situacao27(f private.fila27) returns text
language sql stable set search_path = '' as $$
  select case
    when f.estado = 'reserva' and coalesce(f.expira_em, f.prazo) <= statement_timestamp() then 'expirada'
    else f.estado
  end
$$;
revoke all on function private.situacao27(private.fila27) from public, anon, authenticated;

-- 4. Defesa defensiva em ofertas27 (mesmo contrato JSON — zero quebra no site publicado)
create or replace function public.ofertas27() returns jsonb
language sql stable security definer set search_path = '' as $$
  with opcoes as (
    select m, m || '-' || t as id, t
    from unnest(array['turma-serie', 'turma-ifmg', 'turma-enem']) m
    cross join unnest(array['manha', 'tarde']) t
  ), ativos as (
    select f.*, private.situacao27(f) as s from private.fila27 f
  ), resumo as (
    select o.id, o.m, o.t,
      count(*) filter (where a.s in ('reserva', 'confirmado') and a.escolhido = o.id) as ocupadas,
      count(*) filter (where a.s in ('novo', 'atendimento')) as interessados
    from opcoes o
    left join ativos a on o.id = any(a.turnos)
    group by o.id, o.m, o.t
  )
  select jsonb_build_object(
    'turmas', jsonb_agg(jsonb_build_object(
      'id', id,
      'modalidade', m,
      'turno', case t when 'manha' then 'Manhã' else 'Tarde' end,
      'vagasDisponiveis', greatest(0, 5 - ocupadas),
      'lotada', ocupadas >= 5,
      'interessadosDistintosAtivos', interessados,
      'emEspera', interessados
    ) order by t, m desc),
    'totais', (
      select coalesce(jsonb_object_agg(modalidade, n), '{}'::jsonb)
      from (
        select modalidade, count(*) as n
        from ativos
        where s in ('novo', 'atendimento')
        group by modalidade
      ) a
    )
  )
  from resumo
$$;

-- 5. Hardening e idempotência em public.inscrever27(jsonb) (mesma assinatura e retorno boolean neutro)
--    Nota: preserva returns boolean (true no replay idêntico) para compatibilidade com o frontend
--    publicado (data !== true); payload divergente com mesmo clientRequestId levanta CLIENT_REQUEST_ID_DIVERGENTE.
create or replace function public.inscrever27(p jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  m text;
  nome text;
  serie text;
  serie_norm text;
  tel text;
  resp text;
  resp_nome text;
  email_txt text;
  origem_txt text;
  disp_txt text;
  obs_txt text;
  eh_menor boolean;
  req_id uuid;
  req_hash text;
  req_hash_prev text;
  turnos text[];
  chave uuid;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 4800 then
    raise exception 'DADOS_INVALIDOS';
  end if;

  if coalesce(p->>'website', '') <> '' then
    raise exception 'DADOS_INVALIDOS';
  end if;

  -- Validação explícita de tipos JSON antes de qualquer cast (evita 22P02/22023 e objetos aninhados)
  if jsonb_typeof(p->'modalidade') is distinct from 'string'
     or jsonb_typeof(p->'nome') is distinct from 'string'
     or jsonb_typeof(p->'whatsapp') is distinct from 'string'
     or jsonb_typeof(p->'serie') is distinct from 'string'
     or jsonb_typeof(p->'disciplina') is distinct from 'string'
     or jsonb_typeof(p->'formatoPreferido') is distinct from 'string'
     or jsonb_typeof(p->'ehMenor') is distinct from 'boolean' then
    raise exception 'DADOS_INVALIDOS';
  end if;

  if (p ? 'email') and jsonb_typeof(p->'email') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;
  if (p ? 'origem') and jsonb_typeof(p->'origem') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;
  if (p ? 'disponibilidade') and jsonb_typeof(p->'disponibilidade') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;
  if (p ? 'observacoes') and jsonb_typeof(p->'observacoes') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;
  if (p ? 'responsavelNome') and jsonb_typeof(p->'responsavelNome') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;
  if (p ? 'responsavelWhatsapp') and jsonb_typeof(p->'responsavelWhatsapp') not in ('string', 'null') then raise exception 'DADOS_INVALIDOS'; end if;

  m := p->>'modalidade';
  nome := btrim(regexp_replace(p->>'nome', '\s+', ' ', 'g'));
  serie := btrim(regexp_replace(p->>'serie', '\s+', ' ', 'g'));
  serie_norm := nullif(private.normalizar_serie27(serie), '');
  tel := private.normalizar_tel27(p->>'whatsapp');
  eh_menor := (p->>'ehMenor')::boolean;
  email_txt := nullif(btrim(coalesce(p->>'email', '')), '');
  origem_txt := coalesce(nullif(lower(btrim(coalesce(p->>'origem', ''))), ''), 'site');
  disp_txt := nullif(btrim(coalesce(p->>'disponibilidade', '')), '');
  obs_txt := nullif(btrim(coalesce(p->>'observacoes', '')), '');
  resp_nome := nullif(btrim(regexp_replace(coalesce(p->>'responsavelNome', ''), '\s+', ' ', 'g')), '');
  resp := nullif(private.normalizar_tel27(p->>'responsavelWhatsapp'), '');

  if m not in ('avulsa', 'individual', 'turma-serie', 'turma-ifmg', 'turma-enem')
     or length(nome) not between 2 and 160
     or length(serie) not between 1 and 80
     or serie_norm is null
     or (p->>'disciplina') not in ('ambas', 'matematica', 'fisica')
     or (p->>'formatoPreferido') not in ('online', 'presencial', 'qualquer')
     or origem_txt not in ('site', 'whatsapp', 'instagram', 'indicacao', 'outro')
     or tel !~ '^[1-9][0-9]{9,10}$'
     or (email_txt is not null and (length(email_txt) > 254 or email_txt !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'))
     or (disp_txt is not null and length(disp_txt) > 200)
     or (obs_txt is not null and length(obs_txt) > 1000) then
    raise exception 'DADOS_INVALIDOS';
  end if;

  if eh_menor then
    if resp_nome is null or length(resp_nome) < 3 or length(resp_nome) > 160
       or resp is null or resp !~ '^[1-9][0-9]{9,10}$' then
      raise exception 'DADOS_INVALIDOS';
    end if;
  else
    resp_nome := null;
    resp := null;
  end if;

  -- Chave de idempotência opcional (enviada pelo frontend aulas.mjs)
  if (p ? 'clientRequestId') and jsonb_typeof(p->'clientRequestId') not in ('string', 'null') then
    raise exception 'DADOS_INVALIDOS';
  end if;
  if (p ? 'clientRequestId') and jsonb_typeof(p->'clientRequestId') = 'string'
     and btrim(p->>'clientRequestId') <> '' then
    if (p->>'clientRequestId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'DADOS_INVALIDOS';
    end if;
    req_id := (p->>'clientRequestId')::uuid;
  end if;

  -- Validação estrita de turmasInteresseIds
  if not (p ? 'turmasInteresseIds') or jsonb_typeof(p->'turmasInteresseIds') = 'null' then
    turnos := array[]::text[];
  elsif jsonb_typeof(p->'turmasInteresseIds') = 'array' then
    if exists (
      select 1
      from jsonb_array_elements(p->'turmasInteresseIds') elem
      where jsonb_typeof(elem) <> 'string'
    ) then
      raise exception 'TURNO_INVALIDO';
    end if;
    select array(
      select distinct x
      from jsonb_array_elements_text(p->'turmasInteresseIds') x
      order by x
    ) into turnos;
  else
    raise exception 'TURNO_INVALIDO';
  end if;

  if (m like 'turma-%' and (cardinality(turnos) = 0 or not turnos <@ array[m || '-manha', m || '-tarde']))
     or (m not like 'turma-%' and cardinality(turnos) > 0) then
    raise exception 'TURNO_INVALIDO';
  end if;

  -- Hash determinístico do payload normalizado (para validar replay de client_request_id)
  req_hash := private.hash_payload27(jsonb_build_object(
    'modalidade', m,
    'nome', private.normalizar_nome27(nome),
    'whatsapp', tel,
    'serie_chave', serie_norm,
    'disciplina', p->>'disciplina',
    'formato', p->>'formatoPreferido',
    'origem', origem_txt,
    'email', lower(coalesce(email_txt, '')),
    'disponibilidade', coalesce(disp_txt, ''),
    'observacoes', coalesce(obs_txt, ''),
    'ehMenor', eh_menor,
    'responsavel', private.normalizar_nome27(coalesce(resp_nome, '')),
    'telefoneResponsavel', coalesce(resp, ''),
    'turnos', turnos
  ));

  perform pg_advisory_xact_lock(26012027);

  -- Idempotência 1: mesma clientRequestId (exige mesmo payload; divergente -> erro explícito)
  if req_id is not null then
    select f.client_request_hash
    into req_hash_prev
    from private.fila27 f
    where f.client_request_id = req_id;
    if found then
      if req_hash_prev is not distinct from req_hash then
        return true;
      end if;
      raise exception 'CLIENT_REQUEST_ID_DIVERGENTE';
    end if;
  end if;

  -- Idempotência 2: mesmo contato ativo na mesma modalidade (nome sem acento/espaço extra + tel normalizado)
  if exists (
    select 1 from private.fila27 f
    where f.modalidade = m
      and f.contato->>'whatsapp' = tel
      and private.normalizar_nome27(f.contato->>'nome') = private.normalizar_nome27(nome)
      and private.situacao27(f) in ('novo', 'atendimento', 'reserva', 'confirmado')
  ) then
    return true;
  end if;

  -- Limite por telefone (usa índice fila27_tel_criado_idx) e teto global defensivo.
  -- ATENÇÃO: mitigação completa contra DoS/spoofing exige Edge Function com Turnstile + limite por IP.
  if (select count(*) from private.fila27
      where criado > statement_timestamp() - interval '10 minutes'
        and contato->>'whatsapp' = tel) >= 8
     or (select count(*) from private.fila27
         where criado > statement_timestamp() - interval '1 minute') >= 120 then
    raise exception 'LIMITE';
  end if;

  insert into private.fila27 (contato, modalidade, turnos, serie_chave, client_request_id, client_request_hash)
  values (
    jsonb_build_object(
      'nome', nome,
      'whatsapp', tel,
      'serie', serie,
      'disciplina', p->>'disciplina',
      'formato', p->>'formatoPreferido',
      'origem', origem_txt,
      'email', email_txt,
      'disponibilidade', disp_txt,
      'observacoes', obs_txt,
      'responsavel', resp_nome,
      'telefoneResponsavel', resp
    ),
    m,
    turnos,
    serie_norm,
    req_id,
    req_hash
  )
  returning id into chave;

  insert into private.log27 (id, evento, detalhes)
  values (chave, 'novo', jsonb_build_object('modalidade', m, 'turnos', turnos, 'serie_chave', serie_norm));

  return true;
end
$$;

-- 6. Correção compatível em public.painel27(uuid,text,text):
--    - Respeita série compatível em turma-serie (FILA por serie_chave + bloqueio SERIE_INCOMPATIVEL)
--    - Permite 'desistiu' a partir de 'expirada'
--    - Registra oferta_id, reservado_em e expira_em (sincronizado com prazo) em cada reserva
--    - Endurece acao='prorrogar': exige painel27_reconciliar com acao_key + versao_esperada
--    - Incrementa versao em toda mutação
create or replace function public.painel27(p_id uuid default null, acao text default null, turno text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.fila27;
  s text;
  r_serie text;
  agora timestamptz;
begin
  if not coalesce(private.is_professor(), false) then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  if p_id is not null then
    perform pg_advisory_xact_lock(26012027);
    select * into strict r from private.fila27 where id = p_id for update;
    s := private.situacao27(r);
    r_serie := coalesce(r.serie_chave, nullif(private.normalizar_serie27(r.contato->>'serie'), ''));

    if acao = 'prorrogar' then
      -- Caminho legado desprotegido bloqueado: prorrogação exige acao_key + versao_esperada via painel27_reconciliar.
      raise exception 'EXIGE_RECONCILIAR_IDEMPOTENTE';
    elsif acao = 'reserva' and s in ('novo', 'atendimento') then
      if cardinality(r.turnos) > 0 then
        if turno is null or not turno = any(r.turnos) then
          raise exception 'TURNO_INVALIDO';
        end if;
        if r.modalidade = 'turma-serie' then
          if r_serie is null then
            raise exception 'SERIE_INCOMPATIVEL';
          end if;
          if exists (
            select 1 from private.fila27 f
            where f.escolhido = turno
              and private.situacao27(f) in ('confirmado', 'reserva')
              and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
          ) then
            raise exception 'SERIE_INCOMPATIVEL';
          end if;
          if exists (
            select 1 from private.fila27 f
            where turno = any(f.turnos)
              and private.situacao27(f) in ('novo', 'atendimento')
              and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) = r_serie
              and (f.criado, f.id) < (r.criado, r.id)
          ) then
            raise exception 'FILA';
          end if;
        else
          if exists (
            select 1 from private.fila27 f
            where turno = any(f.turnos)
              and private.situacao27(f) in ('novo', 'atendimento')
              and (f.criado, f.id) < (r.criado, r.id)
          ) then
            raise exception 'FILA';
          end if;
        end if;
        if (select count(*) from private.fila27 f
            where f.escolhido = turno
              and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
          raise exception 'LOTADA';
        end if;
      elsif turno is not null then
        raise exception 'TURNO_INVALIDO';
      end if;
      agora := clock_timestamp();
      r.escolhido := turno;
      r.oferta_id := gen_random_uuid();
      r.reservado_em := agora;
      r.prazo := agora + interval '48 hours';
      r.expira_em := r.prazo;
    elsif not coalesce(
      (acao = 'atendimento' and s = 'novo')
      or (acao = 'confirmado' and s = 'reserva')
      or (acao = 'desistiu' and s in ('novo', 'atendimento', 'reserva', 'confirmado', 'expirada')),
      false
    ) then
      raise exception 'ESTADO_INVALIDO';
    end if;

    update private.fila27
    set estado = acao,
        escolhido = r.escolhido,
        oferta_id = r.oferta_id,
        reservado_em = r.reservado_em,
        prazo = r.prazo,
        expira_em = r.expira_em,
        serie_chave = r_serie,
        versao = versao + 1
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), acao, r.escolhido, r.prazo,
      case when acao = 'reserva' then
        jsonb_build_object('oferta_id', r.oferta_id, 'reservado_em', r.reservado_em, 'expira_em', r.expira_em)
      else null end
    );
  end if;

  return (
    select coalesce(
      jsonb_agg(to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f)) order by criado, id),
      '[]'::jsonb
    )
    from private.fila27 f
  );
end
$$;

-- 7. RPC complementar idempotente e auditada para reconciliação (sem overload ambíguo)
drop function if exists public.painel27_reconciliar(uuid, text, text, timestamptz, text, timestamptz, text);

create or replace function public.painel27_reconciliar(
  p_id uuid,
  p_acao text,
  p_motivo text,
  p_acao_key text,
  p_versao_esperada integer,
  p_pago_em timestamptz default null,
  p_comprovante_ref text default null,
  p_oferta_id uuid default null,
  p_esperado_estado text default null,
  p_esperado_prazo timestamptz default null,
  p_turno text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.fila27;
  s text;
  r_serie text;
  v_expira_em timestamptz;
  v_novo_prazo timestamptz;
  agora timestamptz;
  motivo_limpo text := btrim(coalesce(p_motivo, ''));
  v_acao_key text := btrim(coalesce(p_acao_key, ''));
  v_comp_norm text := private.normalizar_comprovante27(p_comprovante_ref);
  v_payload_hash text;
  v_prev_acao private.acoes_painel27;
  v_versao_final integer;
  v_registro_json jsonb;
  v_resultado jsonb;
  novos_turnos text[];
begin
  if not coalesce(private.is_professor(), false) then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  if length(v_acao_key) < 8 or length(v_acao_key) > 128 or v_acao_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'ACAO_KEY_OBRIGATORIA';
  end if;

  if p_versao_esperada is null or p_versao_esperada < 1 then
    raise exception 'VERSAO_OBRIGATORIA';
  end if;

  if p_id is null or length(motivo_limpo) < 5 or length(motivo_limpo) > 500 then
    raise exception 'MOTIVO_OBRIGATORIO';
  end if;

  if p_acao not in ('prorrogar', 'confirmar_tardio', 'renovar_expirada', 'remover_turno') then
    raise exception 'ACAO_INVALIDA';
  end if;

  v_payload_hash := private.hash_payload27(jsonb_build_object(
    'fila_id', p_id,
    'acao', p_acao,
    'motivo', motivo_limpo,
    'versao_esperada', p_versao_esperada,
    'pago_em', p_pago_em,
    'comprovante_ref', v_comp_norm,
    'oferta_id', p_oferta_id,
    'esperado_estado', p_esperado_estado,
    'esperado_prazo', p_esperado_prazo,
    'turno', p_turno
  ));

  perform pg_advisory_xact_lock(26012027);

  -- Checa idempotência antes de ler/mutar o estado da reserva
  select * into v_prev_acao from private.acoes_painel27 where acao_key = v_acao_key;
  if found then
    if v_prev_acao.fila_id = p_id
       and v_prev_acao.acao = p_acao
       and v_prev_acao.payload_hash = v_payload_hash then
      return v_prev_acao.resultado_json || jsonb_build_object('replay', true);
    end if;
    raise exception 'ACAO_KEY_DIVERGENTE';
  end if;

  select * into strict r from private.fila27 where id = p_id for update;
  s := private.situacao27(r);
  r_serie := coalesce(r.serie_chave, nullif(private.normalizar_serie27(r.contato->>'serie'), ''));
  v_expira_em := coalesce(r.expira_em, r.prazo);

  -- Concorrência otimista obrigatória por versão (+ estado/prazo quando informados)
  if r.versao <> p_versao_esperada then
    raise exception 'CONFLITO_VERSAO';
  end if;
  if p_esperado_estado is not null and s is distinct from p_esperado_estado then
    raise exception 'CONFLITO_VERSAO';
  end if;
  if p_esperado_prazo is not null and v_expira_em is distinct from p_esperado_prazo then
    raise exception 'CONFLITO_VERSAO';
  end if;

  if p_acao = 'prorrogar' then
    if s <> 'reserva' or v_expira_em is null then
      raise exception 'ESTADO_INVALIDO';
    end if;
    v_novo_prazo := v_expira_em + interval '48 hours';
    v_versao_final := r.versao + 1;

    update private.fila27
    set estado = 'reserva',
        prazo = v_novo_prazo,
        expira_em = v_novo_prazo,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'prorrogar', r.escolhido, v_novo_prazo,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'prazo_anterior', v_expira_em,
        'versao_anterior', r.versao,
        'versao_final', v_versao_final,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'confirmar_tardio' then
    if s <> 'expirada' then
      raise exception 'ESTADO_INVALIDO';
    end if;

    -- Exige evidência completa da oferta original (oferta_id, reservado_em, expira_em),
    -- vínculo explícito à oferta/prazo, comprovante não vazio e data do pagamento.
    if r.oferta_id is null
       or r.reservado_em is null
       or v_expira_em is null
       or r.reservado_em >= v_expira_em then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if p_pago_em is null then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if v_comp_norm is null or length(v_comp_norm) < 6 or length(v_comp_norm) > 120
       or v_comp_norm !~ '^[A-Z0-9._:/-]+$' then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if p_oferta_id is null and p_esperado_prazo is null then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;
    if p_oferta_id is not null and r.oferta_id is distinct from p_oferta_id then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    -- Pagamento deve ter ocorrido estritamente dentro da janela [reservado_em, expira_em] da oferta
    if p_pago_em < r.reservado_em or p_pago_em > v_expira_em then
      raise exception 'PAGAMENTO_FORA_DA_JANELA';
    end if;

    -- Impede reuso de comprovante entre interessados ou ofertas diferentes
    if exists (select 1 from private.comprovantes_reserva27 where comprovante_ref = v_comp_norm)
       or exists (select 1 from private.fila27 where comprovante_ref = v_comp_norm) then
      raise exception 'COMPROVANTE_JA_UTILIZADO';
    end if;

    if r.escolhido is not null then
      if r.modalidade = 'turma-serie' and exists (
        select 1 from private.fila27 f
        where f.escolhido = r.escolhido
          and f.id <> r.id
          and private.situacao27(f) in ('confirmado', 'reserva')
          and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
      ) then
        raise exception 'SERIE_INCOMPATIVEL';
      end if;

      -- Nunca faz overbooking (> 5 alunos). Em vez de lançar exceção (que desfazeria o log),
      -- registra conferência humana em private.log27 e retorna ok=false / LOTADA_PAGAMENTO_TARDIO.
      if (select count(*) from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
        v_versao_final := r.versao;
        insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
        values (
          p_id, auth.uid(), 'confirmar_tardio_lotada', r.escolhido, v_expira_em,
          jsonb_build_object(
            'acao_key', v_acao_key,
            'oferta_id', r.oferta_id,
            'reservado_em', r.reservado_em,
            'expira_em', v_expira_em,
            'pago_em', p_pago_em,
            'comprovante_ref', v_comp_norm,
            'motivo', motivo_limpo,
            'necessita_conferencia_humana', true,
            'resultado', 'LOTADA_PAGAMENTO_TARDIO'
          )
        );

        select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
        into v_registro_json
        from private.fila27 f
        where f.id = p_id;

        v_resultado := jsonb_build_object(
          'ok', false,
          'erro', 'LOTADA_PAGAMENTO_TARDIO',
          'codigo', 'LOTADA_PAGAMENTO_TARDIO',
          'requerConferenciaHumana', true,
          'replay', false,
          'acaoKey', v_acao_key,
          'versaoFinal', v_versao_final,
          'registro', v_registro_json
        );

        insert into private.acoes_painel27 (
          acao_key, fila_id, acao, payload_hash, versao_esperada, versao_final, resultado_json, autor_id
        ) values (
          v_acao_key, p_id, p_acao, v_payload_hash, p_versao_esperada, v_versao_final, v_resultado, auth.uid()
        );
        return v_resultado;
      end if;
    end if;

    -- Registra comprovante com unicidade estrita antes de confirmar
    insert into private.comprovantes_reserva27 (
      comprovante_ref, fila_id, oferta_id, pago_em, autor_id, motivo
    ) values (
      v_comp_norm, p_id, r.oferta_id, p_pago_em, auth.uid(), motivo_limpo
    );

    v_versao_final := r.versao + 1;
    update private.fila27
    set estado = 'confirmado',
        pago_em_comprovado = p_pago_em,
        comprovante_ref = v_comp_norm,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'confirmar_tardio', r.escolhido, v_expira_em,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'reservado_em', r.reservado_em,
        'expira_em', v_expira_em,
        'pago_em', p_pago_em,
        'comprovante_ref', v_comp_norm,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'renovar_expirada' then
    if s <> 'expirada' then
      raise exception 'ESTADO_INVALIDO';
    end if;
    if r.escolhido is not null then
      if r.modalidade = 'turma-serie' then
        if r_serie is null then
          raise exception 'SERIE_INCOMPATIVEL';
        end if;
        if exists (
          select 1 from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')
            and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
        ) then
          raise exception 'SERIE_INCOMPATIVEL';
        end if;
        -- Expiração é diferente de pagamento tempestivo comprovado: qualquer interessado elegível
        -- aguardando na fila compatível impede renovação automática da reserva expirada.
        if exists (
          select 1 from private.fila27 f
          where r.escolhido = any(f.turnos)
            and f.id <> r.id
            and private.situacao27(f) in ('novo', 'atendimento')
            and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) = r_serie
        ) then
          raise exception 'FILA';
        end if;
      else
        if exists (
          select 1 from private.fila27 f
          where r.escolhido = any(f.turnos)
            and f.id <> r.id
            and private.situacao27(f) in ('novo', 'atendimento')
        ) then
          raise exception 'FILA';
        end if;
      end if;
      if (select count(*) from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
        raise exception 'LOTADA';
      end if;
    end if;

    agora := clock_timestamp();
    r.oferta_id := gen_random_uuid();
    r.reservado_em := agora;
    r.prazo := agora + interval '48 hours';
    r.expira_em := r.prazo;
    v_versao_final := r.versao + 1;

    update private.fila27
    set estado = 'reserva',
        oferta_id = r.oferta_id,
        reservado_em = r.reservado_em,
        prazo = r.prazo,
        expira_em = r.expira_em,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'renovar_expirada', r.escolhido, r.prazo,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'reservado_em', r.reservado_em,
        'expira_em', r.expira_em,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'remover_turno' then
    if s not in ('novo', 'atendimento') or p_turno is null or not p_turno = any(r.turnos) then
      raise exception 'TURNO_INVALIDO';
    end if;
    novos_turnos := array_remove(r.turnos, p_turno);
    if cardinality(novos_turnos) = 0 then
      raise exception 'TURNO_INVALIDO';
    end if;

    v_versao_final := r.versao + 1;
    update private.fila27
    set turnos = novos_turnos,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, detalhes)
    values (
      p_id, auth.uid(), 'remover_turno', p_turno,
      jsonb_build_object('acao_key', v_acao_key, 'motivo', motivo_limpo, 'turnos_restantes', novos_turnos)
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );
  end if;

  insert into private.acoes_painel27 (
    acao_key, fila_id, acao, payload_hash, versao_esperada, versao_final, resultado_json, autor_id
  ) values (
    v_acao_key, p_id, p_acao, v_payload_hash, p_versao_esperada, v_versao_final, v_resultado, auth.uid()
  );

  return v_resultado;
exception
  when unique_violation then
    -- Proteção final contra corrida improvável em chaves únicas
    if exists (select 1 from private.comprovantes_reserva27 where comprovante_ref = v_comp_norm) then
      raise exception 'COMPROVANTE_JA_UTILIZADO';
    end if;
    if exists (select 1 from private.acoes_painel27 where acao_key = v_acao_key) then
      raise exception 'ACAO_KEY_DIVERGENTE';
    end if;
    raise;
end
$$;

revoke all on function
  public.ofertas27(),
  public.inscrever27(jsonb),
  public.painel27(uuid, text, text),
  public.painel27_reconciliar(uuid, text, text, text, integer, timestamptz, text, uuid, text, timestamptz, text)
from public, anon, authenticated;

grant execute on function public.ofertas27(), public.inscrever27(jsonb) to anon, authenticated;
grant execute on function
  public.painel27(uuid, text, text),
  public.painel27_reconciliar(uuid, text, text, text, integer, timestamptz, text, uuid, text, timestamptz, text)
to authenticated;

commit;
