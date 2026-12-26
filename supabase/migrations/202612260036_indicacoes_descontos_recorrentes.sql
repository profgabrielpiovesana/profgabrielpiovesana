-- =============================================================================
-- MIGRAÇÃO ADITIVA 0036 — INDICAÇÕES E DESCONTOS RECORRENTES
-- STATUS: RASCUNHO ADITIVO PARA REVISÃO TÉCNICA INDEPENDENTE (CODEX)
-- AVISO: NÃO APLICAR EM PRODUÇÃO SEM REVISÃO E AUTORIZAÇÃO EXPLÍCITA!
-- BASE: compatível e aditiva após 202612250035_formatos.sql (não altera 0001–0035).
-- =============================================================================
-- Garantias principais:
--   1. Todas as tabelas em private.* com ENABLE + FORCE ROW LEVEL SECURITY e
--      REVOKE ALL FROM public, anon, authenticated, service_role.
--      Nota: o papel owner das funções SECURITY DEFINER deve possuir BYPASSRLS
--      (padrão do papel postgres no Supabase).
--   2. Todas as funções SECURITY DEFINER com SET search_path = '' e GRANT mínimo.
--   3. Identidade estável por aluno_id (UUID) — nunca por contato/e-mail/telefone —
--      permitindo irmãos com o mesmo contato sem colisão ou duplicidade.
--   4. Proibição estrutural de autoindicação (CHECK indicador <> indicado),
--      duplicidade e dupla atribuição ativa (índices únicos parciais).
--   5. Cálculo determinístico em centavos, alinhado com proposta27.mjs e motor v6:
--      - ajuste manual em branco mantém base contratada (nunca zera);
--      - ajuste manual aplicado ANTES do desconto;
--      - apenas o MAIOR benefício elegível sobre base_ajustada_centavos
--        (nunca soma programas nem reaplica sobre total líquido);
--      - desempate: indicacao_comum > organizador_turma > irmaos;
--      - arredondamento padrão 'nearest' (round(numeric), meio para longe de zero;
--        para valores >= 0 coincide com Math.round do JS);
--      - origem_legado_ambigua = true bloqueia desconto automático até conferência.
--   6. Preservação integral de cobranças avulsas, recesso de julho, planos antigos,
--      contratos aceitos e Pix já emitido (divergência é registrada, nunca alterada
--      silenciosamente).
--   7. Histórico append-only via trigger anti-UPDATE/DELETE.
--   8. Avisos idempotentes estritamente anonimizados (aviso_ben_<sha256_16>).
--   9. RPC docente exclusiva (public.indicacoes_painel) com controle otimista e
--      idempotência por acao_key; RPC do aluno (public.meu_extrato_beneficios)
--      sem qualquer PII de terceiros ou dados do pagador.
-- =============================================================================

begin;
set local lock_timeout = '4s';

-- ---------------------------------------------------------------------------
-- 1. Tabelas privadas (ENABLE + FORCE RLS, REVOKE ALL)
-- ---------------------------------------------------------------------------

create table if not exists private.indicacoes_feriados (
  data date not null,
  escopo text not null check (escopo in ('nacional', 'estadual', 'municipal')),
  uf text not null default '',
  municipio text not null default '',
  nome text not null check (char_length(btrim(nome)) between 2 and 120),
  ativo boolean not null default true,
  criado_em timestamptz not null default clock_timestamp(),
  criado_por uuid,
  primary key (data, escopo, uf, municipio),
  check (escopo <> 'nacional' or (uf = '' and municipio = '')),
  check (escopo <> 'estadual' or (uf ~ '^[A-Z]{2}$' and municipio = '')),
  check (escopo <> 'municipal' or (uf ~ '^[A-Z]{2}$' and char_length(btrim(municipio)) >= 2))
);

create table if not exists private.indicacoes_vinculos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('indicacao_comum', 'organizador_turma', 'irmaos')),
  indicador_aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  indicado_aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  turma_id text,
  matricula_oferta_id uuid references private.matricula_link27(oferta) on delete set null,
  status text not null default 'ativa' check (
    status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia', 'encerrada', 'cancelada')
  ),
  motivo text not null check (char_length(btrim(motivo)) between 3 and 500),
  competencia_inicial date not null check (extract(day from competencia_inicial) = 1),
  competencia_final date check (
    competencia_final is null
    or (extract(day from competencia_final) = 1 and competencia_final >= competencia_inicial)
  ),
  perda_confirmada_ciclo date check (
    perda_confirmada_ciclo is null or extract(day from perda_confirmada_ciclo) = 1
  ),
  reativar_subsequente boolean not null default true,
  origem_legado_ambigua boolean not null default false,
  conferido_por uuid,
  conferido_em timestamptz,
  versao integer not null default 1 check (versao >= 1),
  criado_por uuid,
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  check (indicador_aluno_id <> indicado_aluno_id),
  check (tipo <> 'organizador_turma' or nullif(btrim(turma_id), '') is not null)
);

-- Índices únicos parciais: impedem duplicação e dupla atribuição ativa
create unique index if not exists indicacoes_vinculos_par_ativo_uidx
  on private.indicacoes_vinculos (tipo, indicador_aluno_id, indicado_aluno_id, coalesce(turma_id, ''))
  where status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

create unique index if not exists indicacoes_vinculos_dupla_atrib_comum_uidx
  on private.indicacoes_vinculos (indicado_aluno_id)
  where tipo = 'indicacao_comum'
    and status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

create unique index if not exists indicacoes_vinculos_dupla_atrib_org_uidx
  on private.indicacoes_vinculos (indicado_aluno_id, turma_id)
  where tipo = 'organizador_turma'
    and status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

create index if not exists indicacoes_vinculos_indicador_idx
  on private.indicacoes_vinculos (indicador_aluno_id, status);

create index if not exists indicacoes_vinculos_indicado_idx
  on private.indicacoes_vinculos (indicado_aluno_id, status);

create table if not exists private.beneficios_competencia (
  aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  competencia date not null check (extract(day from competencia) = 1),
  base_centavos integer not null check (base_centavos > 0),
  ajuste_manual_centavos integer check (ajuste_manual_centavos is null or ajuste_manual_centavos > 0),
  base_ajustada_centavos integer not null check (base_ajustada_centavos > 0),
  programa_aplicado text not null check (
    programa_aplicado in ('nenhum', 'indicacao_comum', 'organizador_turma', 'irmaos')
  ),
  percentual_aplicado integer not null check (percentual_aplicado between 0 and 50),
  desconto_centavos integer not null check (desconto_centavos >= 0 and desconto_centavos < base_ajustada_centavos),
  total_centavos integer not null check (
    total_centavos > 0 and total_centavos = base_ajustada_centavos - desconto_centavos
  ),
  arredondamento text not null default 'nearest' check (arredondamento in ('nearest', 'floor', 'ceil')),
  requer_conferencia_legado boolean not null default false,
  pix_emitido_centavos integer check (pix_emitido_centavos is null or pix_emitido_centavos > 0),
  divergencia_pix boolean not null default false,
  status_competencia text not null default 'calculada' check (
    status_competencia in (
      'calculada',
      'congelada_pix',
      'divergencia_pix',
      'aguardando_conferencia_legado',
      'recesso_preservado'
    )
  ),
  elegiveis_json jsonb not null default '{}'::jsonb,
  calculado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  primary key (aluno_id, competencia)
);

create index if not exists beneficios_competencia_divergencia_idx
  on private.beneficios_competencia (competencia, aluno_id)
  where divergencia_pix = true or requer_conferencia_legado = true;

create table if not exists private.beneficios_historico (
  id bigint generated always as identity primary key,
  aluno_id uuid,
  vinculo_id uuid,
  competencia date check (competencia is null or extract(day from competencia) = 1),
  acao text not null check (char_length(btrim(acao)) between 2 and 80),
  origem text not null check (char_length(btrim(origem)) between 2 and 80),
  motivo text not null check (char_length(btrim(motivo)) between 3 and 500),
  antes_json jsonb,
  depois_json jsonb,
  autor_id uuid,
  acao_key text,
  criado_em timestamptz not null default clock_timestamp()
);

create index if not exists beneficios_historico_aluno_idx
  on private.beneficios_historico (aluno_id, criado_em desc);

create table if not exists private.avisos_beneficio (
  aviso_id text primary key check (aviso_id ~ '^aviso_ben_[0-9a-f]{16}$'),
  aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  competencia date not null check (extract(day from competencia) = 1),
  tipo text not null check (
    tipo in (
      'beneficio_indisponivel_ciclo',
      'beneficio_reativado_ciclo',
      'beneficio_encerrado',
      'alteracao_elegibilidade',
      'conferencia_docente',
      'atualizacao_mensalidade'
    )
  ),
  percentual_anterior integer not null check (percentual_anterior between 0 and 50),
  percentual_novo integer not null check (percentual_novo between 0 and 50),
  motivo_categoria text not null check (
    motivo_categoria in (
      'ciclo_beneficio_indisponivel',
      'ciclo_beneficio_reativado',
      'beneficio_encerrado',
      'alteracao_elegibilidade',
      'conferencia_docente',
      'atualizacao_mensalidade'
    )
  ),
  mensagem_aluno text not null check (char_length(btrim(mensagem_aluno)) between 10 and 400),
  canal_externo_simulado text not null default 'portal_interno' check (
    canal_externo_simulado in ('portal_interno', 'whatsapp_simulado', 'email_simulado')
  ),
  status_simulacao text not null default 'pendente_envio_simulado' check (
    status_simulacao in ('pendente_envio_simulado', 'simulado_entregue', 'invalidado')
  ),
  anonimizado boolean not null default true check (anonimizado = true),
  criado_em timestamptz not null default clock_timestamp()
);

create index if not exists avisos_beneficio_aluno_idx
  on private.avisos_beneficio (aluno_id, criado_em desc);

create table if not exists private.indicacoes_acoes_idem (
  acao_key text primary key check (
    char_length(acao_key) between 8 and 128 and acao_key ~ '^[A-Za-z0-9._:-]+$'
  ),
  acao text not null,
  payload_hash text not null,
  resultado_json jsonb not null,
  autor_id uuid,
  criado_em timestamptz not null default clock_timestamp()
);

-- RLS obrigatória (ENABLE + FORCE) e revogação total em todas as tabelas privadas
alter table private.indicacoes_feriados enable row level security;
alter table private.indicacoes_feriados force row level security;
alter table private.indicacoes_vinculos enable row level security;
alter table private.indicacoes_vinculos force row level security;
alter table private.beneficios_competencia enable row level security;
alter table private.beneficios_competencia force row level security;
alter table private.beneficios_historico enable row level security;
alter table private.beneficios_historico force row level security;
alter table private.avisos_beneficio enable row level security;
alter table private.avisos_beneficio force row level security;
alter table private.indicacoes_acoes_idem enable row level security;
alter table private.indicacoes_acoes_idem force row level security;

revoke all on table
  private.indicacoes_feriados,
  private.indicacoes_vinculos,
  private.beneficios_competencia,
  private.beneficios_historico,
  private.avisos_beneficio,
  private.indicacoes_acoes_idem
from public, anon, authenticated, service_role;

-- Trigger append-only para private.beneficios_historico
create or replace function private.bloquear_mutacao_beneficios_historico()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'HISTORICO_APPEND_ONLY';
end
$$;

revoke all on function private.bloquear_mutacao_beneficios_historico()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_beneficios_historico_append_only on private.beneficios_historico;
create trigger trg_beneficios_historico_append_only
  before update or delete on private.beneficios_historico
  for each row execute function private.bloquear_mutacao_beneficios_historico();

-- Seed inicial idempotente de feriados nacionais oficiais 2027 e 2028
-- (feriados estaduais e municipais devem ser registrados via indicacoes_painel)
insert into private.indicacoes_feriados (data, escopo, uf, municipio, nome) values
  (date '2027-01-01', 'nacional', '', '', 'Confraternização Universal'),
  (date '2027-03-26', 'nacional', '', '', 'Paixão de Cristo'),
  (date '2027-04-21', 'nacional', '', '', 'Tiradentes'),
  (date '2027-05-01', 'nacional', '', '', 'Dia do Trabalho'),
  (date '2027-09-07', 'nacional', '', '', 'Independência do Brasil'),
  (date '2027-10-12', 'nacional', '', '', 'Nossa Senhora Aparecida'),
  (date '2027-11-02', 'nacional', '', '', 'Finados'),
  (date '2027-11-15', 'nacional', '', '', 'Proclamação da República'),
  (date '2027-11-20', 'nacional', '', '', 'Dia Nacional de Zumbi e da Consciência Negra'),
  (date '2027-12-25', 'nacional', '', '', 'Natal'),
  (date '2028-01-01', 'nacional', '', '', 'Confraternização Universal'),
  (date '2028-04-14', 'nacional', '', '', 'Paixão de Cristo'),
  (date '2028-04-21', 'nacional', '', '', 'Tiradentes'),
  (date '2028-05-01', 'nacional', '', '', 'Dia do Trabalho'),
  (date '2028-09-07', 'nacional', '', '', 'Independência do Brasil'),
  (date '2028-10-12', 'nacional', '', '', 'Nossa Senhora Aparecida'),
  (date '2028-11-02', 'nacional', '', '', 'Finados'),
  (date '2028-11-15', 'nacional', '', '', 'Proclamação da República'),
  (date '2028-11-20', 'nacional', '', '', 'Dia Nacional de Zumbi e da Consciência Negra'),
  (date '2028-12-25', 'nacional', '', '', 'Natal')
on conflict (data, escopo, uf, municipio) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Helpers puros e internos (SECURITY DEFINER, search_path vazio)
-- ---------------------------------------------------------------------------

create or replace function private.hash_ind36(p_texto text)
returns text
language sql
immutable
security definer
set search_path = ''
as $$
  select pg_catalog.encode(
    pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_texto, ''), 'UTF8')),
    'hex'
  )
$$;

create or replace function private.arredondar_centavos_ind36(
  p_valor numeric,
  p_modo text default 'nearest'
)
returns integer
language plpgsql
immutable
security definer
set search_path = ''
as $$
begin
  if p_valor is null then
    raise exception 'ARREDONDAMENTO_INVALIDO';
  end if;
  if p_modo = 'nearest' then
    -- round(numeric) arredonda meio para longe de zero; para valores >= 0 coincide com Math.round.
    return round(p_valor)::integer;
  elsif p_modo = 'floor' then
    return floor(p_valor)::integer;
  elsif p_modo = 'ceil' then
    return ceil(p_valor)::integer;
  else
    raise exception 'ARREDONDAMENTO_INVALIDO';
  end if;
end
$$;

create or replace function private.proximo_dia_util_ind36(
  p_data date,
  p_uf text default null,
  p_municipio text default null
)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_data date := p_data;
  v_uf text := upper(btrim(coalesce(p_uf, '')));
  v_mun text := lower(btrim(coalesce(p_municipio, '')));
  v_iter integer := 0;
begin
  if p_data is null or not isfinite(p_data) then
    raise exception 'DATA_INVALIDA';
  end if;
  loop
    v_iter := v_iter + 1;
    if v_iter > 366 then
      raise exception 'CALENDARIO_BLOQUEADO';
    end if;
    if extract(isodow from v_data) not in (6, 7)
       and not exists (
         select 1
         from private.indicacoes_feriados f
         where f.data = v_data
           and f.ativo = true
           and (
             f.escopo = 'nacional'
             or (f.escopo = 'estadual' and (v_uf = '' or f.uf = v_uf))
             or (
               f.escopo = 'municipal'
               and (v_uf = '' or f.uf = v_uf)
               and (v_mun = '' or f.municipio = v_mun)
             )
           )
       ) then
      return v_data;
    end if;
    v_data := v_data + 1;
  end loop;
end
$$;

create or replace function private.gerar_aviso_anonimizado_ind36(
  p_aluno_id uuid,
  p_competencia date,
  p_tipo text,
  p_pct_anterior integer,
  p_pct_novo integer,
  p_motivo_categoria text,
  p_acao_key text default ''
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_comp_txt text := to_char(v_comp, 'YYYY-MM');
  v_cat text := coalesce(nullif(btrim(p_motivo_categoria), ''), 'atualizacao_mensalidade');
  v_canon text;
  v_aviso_id text;
  v_msg text;
begin
  if v_cat not in (
    'ciclo_beneficio_indisponivel',
    'ciclo_beneficio_reativado',
    'beneficio_encerrado',
    'alteracao_elegibilidade',
    'conferencia_docente',
    'atualizacao_mensalidade'
  ) then
    v_cat := 'atualizacao_mensalidade';
  end if;

  v_canon := jsonb_build_array(
    p_aluno_id::text,
    v_comp_txt,
    btrim(coalesce(p_tipo, 'alteracao_elegibilidade')),
    p_pct_anterior,
    p_pct_novo,
    v_cat,
    btrim(coalesce(p_acao_key, ''))
  )::text;

  v_aviso_id := 'aviso_ben_' || substr(private.hash_ind36(v_canon), 1, 16);

  if v_cat = 'ciclo_beneficio_indisponivel' then
    v_msg := format(
      'Seu desconto previsto para a mensalidade %s foi atualizado de %s%% para %s%%. Consulte o extrato no portal.',
      v_comp_txt, p_pct_anterior, p_pct_novo
    );
  elsif v_cat = 'ciclo_beneficio_reativado' then
    v_msg := format(
      'Seu desconto previsto para a mensalidade %s voltou a ser considerado (%s%%). Consulte o extrato no portal.',
      v_comp_txt, p_pct_novo
    );
  elsif v_cat = 'beneficio_encerrado' then
    v_msg := format(
      'Houve atualização nos benefícios aplicados à mensalidade %s (%s%% para %s%%). Consulte o extrato no portal.',
      v_comp_txt, p_pct_anterior, p_pct_novo
    );
  elsif v_cat = 'conferencia_docente' then
    v_msg := format(
      'A composição da mensalidade %s aguarda conferência docente antes da aplicação automática de benefícios.',
      v_comp_txt
    );
  else
    v_msg := format(
      'A composição prevista da mensalidade %s foi atualizada (%s%% para %s%%). Consulte o extrato no portal.',
      v_comp_txt, p_pct_anterior, p_pct_novo
    );
  end if;

  insert into private.avisos_beneficio (
    aviso_id, aluno_id, competencia, tipo, percentual_anterior, percentual_novo,
    motivo_categoria, mensagem_aluno, canal_externo_simulado, status_simulacao, anonimizado
  ) values (
    v_aviso_id, p_aluno_id, v_comp, p_tipo, p_pct_anterior, p_pct_novo,
    v_cat, v_msg, 'portal_interno', 'pendente_envio_simulado', true
  )
  on conflict (aviso_id) do nothing;

  return v_aviso_id;
end
$$;

-- Motor transacional de cálculo por competência (em centavos)
create or replace function private.calcular_beneficio_competencia36(
  p_aluno_id uuid,
  p_competencia date,
  p_base_centavos integer default null,
  p_ajuste_manual_centavos integer default null,
  p_arredondamento text default 'nearest',
  p_persistir boolean default false,
  p_origem text default 'motor_0036',
  p_motivo text default 'calculo_competencia',
  p_acao_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_base integer := p_base_centavos;
  v_ajuste integer := p_ajuste_manual_centavos;
  v_base_ajustada integer;
  v_arred text := coalesce(nullif(btrim(p_arredondamento), ''), 'nearest');
  v_legado_ambiguo boolean := false;
  v_qtd_comum integer := 0;
  v_qtd_org integer := 0;
  v_qtd_irmaos_vinculados integer := 0;
  v_pct_comum integer := 0;
  v_pct_org integer := 0;
  v_pct_irmaos integer := 0;
  v_programa text := 'nenhum';
  v_pct integer := 0;
  v_desconto integer := 0;
  v_total integer := 0;
  v_pix_emitido integer := null;
  v_divergencia_pix boolean := false;
  v_status text := 'calculada';
  v_antes private.beneficios_competencia;
  v_teve_antes boolean := false;
  v_aviso_id text := null;
  v_elegiveis jsonb;
  v_resultado jsonb;
begin
  if p_aluno_id is null or p_competencia is null or not isfinite(p_competencia) then
    raise exception 'PARAMETROS_INVALIDOS';
  end if;
  if v_arred not in ('nearest', 'floor', 'ceil') then
    raise exception 'ARREDONDAMENTO_INVALIDO';
  end if;

  if p_persistir then
    perform pg_advisory_xact_lock(36012027);
  end if;

  perform 1 from public.alunos where user_id = p_aluno_id for share;
  if not found then
    raise exception 'ALUNO_INEXISTENTE';
  end if;

  -- Preserva recesso de julho (sem mensalidade regular nem desconto automático)
  if extract(month from v_comp) = 7 then
    return jsonb_build_object(
      'alunoId', p_aluno_id,
      'competencia', to_char(v_comp, 'YYYY-MM'),
      'statusCompetencia', 'recesso_preservado',
      'requerConferenciaLegado', false,
      'programaAplicado', 'nenhum',
      'percentualAplicado', 0,
      'descontoCentavos', 0,
      'divergenciaPix', false
    );
  end if;

  -- Resolve base contratada (param -> planos_pix -> matricula_link27)
  if v_base is null then
    select p.valor into v_base from private.planos_pix p where p.aluno_id = p_aluno_id;
  end if;
  if v_base is null then
    select coalesce(m.renovacao, m.total) into v_base
    from private.matricula_link27 m
    where m.aluno = p_aluno_id and m.aceito is not null and m.situacao in ('paga', 'aguardando')
    order by m.aceito desc
    limit 1;
  end if;
  if v_base is null or v_base <= 0 then
    raise exception 'BASE_NAO_ENCONTRADA';
  end if;

  -- Resolve ajuste manual absoluto (nunca zera quando em branco/nulo)
  if v_ajuste is null then
    select x.valor into v_ajuste
    from private.valores_pix x
    where x.aluno_id = p_aluno_id and x.mes = v_comp;
  end if;
  if v_ajuste is not null and v_ajuste <= 0 then
    raise exception 'AJUSTE_MANUAL_INVALIDO';
  end if;

  -- Etapa 1 obrigatória: ajuste manual ANTES do desconto
  v_base_ajustada := coalesce(v_ajuste, v_base);

  -- Verifica se existe legado ambíguo pendente de conferência docente
  select exists (
    select 1
    from private.indicacoes_vinculos v
    where v.indicador_aluno_id = p_aluno_id
      and v.origem_legado_ambigua = true
      and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
      and v.competencia_inicial <= v_comp
      and (v.competencia_final is null or v.competencia_final > v_comp)
  ) into v_legado_ambiguo;

  if v_legado_ambiguo then
    v_programa := 'nenhum';
    v_pct := 0;
    v_desconto := 0;
    v_total := v_base_ajustada;
    v_status := 'aguardando_conferencia_legado';
  else
    -- Indicação comum: 10% por indicado distinto elegível, teto 50%
    select count(distinct v.indicado_aluno_id)::integer
    into v_qtd_comum
    from private.indicacoes_vinculos v
    where v.indicador_aluno_id = p_aluno_id
      and v.tipo = 'indicacao_comum'
      and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada')
      and v.competencia_inicial <= v_comp
      and (v.competencia_final is null or v.competencia_final > v_comp)
      and (v.perda_confirmada_ciclo is null or v.perda_confirmada_ciclo <> v_comp)
      and not (
        v.perda_confirmada_ciclo is not null
        and v_comp > v.perda_confirmada_ciclo
        and not v.reativar_subsequente
      );

    -- Organizador de turma: melhor contagem em uma mesma turma (2->5%, 3->10%, 4+->15%)
    select coalesce(max(t.qtd), 0)::integer
    into v_qtd_org
    from (
      select v.turma_id, count(distinct v.indicado_aluno_id) as qtd
      from private.indicacoes_vinculos v
      where v.indicador_aluno_id = p_aluno_id
        and v.tipo = 'organizador_turma'
        and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada')
        and v.competencia_inicial <= v_comp
        and (v.competencia_final is null or v.competencia_final > v_comp)
        and (v.perda_confirmada_ciclo is null or v.perda_confirmada_ciclo <> v_comp)
        and not (
          v.perda_confirmada_ciclo is not null
          and v_comp > v.perda_confirmada_ciclo
          and not v.reativar_subsequente
        )
      group by v.turma_id
    ) t;

    -- Irmãos: 1 irmão vinculado (= 2 no total) -> 5%; 2+ vinculados (= 3+ no total) -> 10%
    select count(distinct v.indicado_aluno_id)::integer
    into v_qtd_irmaos_vinculados
    from private.indicacoes_vinculos v
    where v.indicador_aluno_id = p_aluno_id
      and v.tipo = 'irmaos'
      and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada')
      and v.competencia_inicial <= v_comp
      and (v.competencia_final is null or v.competencia_final > v_comp)
      and (v.perda_confirmada_ciclo is null or v.perda_confirmada_ciclo <> v_comp)
      and not (
        v.perda_confirmada_ciclo is not null
        and v_comp > v.perda_confirmada_ciclo
        and not v.reativar_subsequente
      );

    v_pct_comum := least(50, v_qtd_comum * 10);
    v_pct_org := case
      when v_qtd_org >= 4 then 15
      when v_qtd_org = 3 then 10
      when v_qtd_org = 2 then 5
      else 0
    end;
    v_pct_irmaos := case
      when v_qtd_irmaos_vinculados >= 2 then 10
      when v_qtd_irmaos_vinculados = 1 then 5
      else 0
    end;

    -- Desempate determinístico: indicacao_comum > organizador_turma > irmaos
    if v_pct_comum >= v_pct_org and v_pct_comum >= v_pct_irmaos and v_pct_comum > 0 then
      v_programa := 'indicacao_comum';
      v_pct := v_pct_comum;
    elsif v_pct_org >= v_pct_irmaos and v_pct_org > 0 then
      v_programa := 'organizador_turma';
      v_pct := v_pct_org;
    elsif v_pct_irmaos > 0 then
      v_programa := 'irmaos';
      v_pct := v_pct_irmaos;
    else
      v_programa := 'nenhum';
      v_pct := 0;
    end if;

    -- Etapa 2 obrigatória: desconto exclusivamente sobre base_ajustada_centavos
    if v_pct > 0 then
      v_desconto := private.arredondar_centavos_ind36(
        (v_base_ajustada::numeric * v_pct::numeric) / 100.0,
        v_arred
      );
    else
      v_desconto := 0;
    end if;
    v_total := v_base_ajustada - v_desconto;
    if v_total <= 0 then
      raise exception 'TOTAL_DEVE_SER_POSITIVO';
    end if;
  end if;

  -- Verifica se já existe Pix mensal emitido (nunca toca cobranças avulsas nem altera valor emitido!)
  select m.valor_centavos
  into v_pix_emitido
  from public.mensalidades m
  where m.aluno_id = p_aluno_id
    and m.competencia = v_comp
    and m.descricao_avulsa is null
    and m.cancelada_em is null
    and m.estornado_em is null
  limit 1;

  if v_pix_emitido is not null then
    if v_pix_emitido <> v_total then
      v_divergencia_pix := true;
      v_status := 'divergencia_pix';
    elsif not v_legado_ambiguo then
      v_status := 'congelada_pix';
    end if;
  end if;

  v_elegiveis := jsonb_build_object(
    'indicacao_comum', v_qtd_comum,
    'organizador_turma_max', v_qtd_org,
    'irmaos_vinculados', v_qtd_irmaos_vinculados,
    'percentuais', jsonb_build_object(
      'indicacao_comum', v_pct_comum,
      'organizador_turma', v_pct_org,
      'irmaos', v_pct_irmaos
    )
  );

  v_resultado := jsonb_build_object(
    'alunoId', p_aluno_id,
    'competencia', to_char(v_comp, 'YYYY-MM'),
    'baseCentavos', v_base,
    'ajusteManualCentavos', v_ajuste,
    'baseAjustadaCentavos', v_base_ajustada,
    'programaAplicado', v_programa,
    'percentualAplicado', v_pct,
    'descontoCentavos', v_desconto,
    'totalCentavos', v_total,
    'arredondamento', v_arred,
    'requerConferenciaLegado', v_legado_ambiguo,
    'pixEmitidoCentavos', v_pix_emitido,
    'divergenciaPix', v_divergencia_pix,
    'statusCompetencia', v_status
  );

  if p_persistir then
    select * into v_antes
    from private.beneficios_competencia
    where aluno_id = p_aluno_id and competencia = v_comp;
    v_teve_antes := found;

    insert into private.beneficios_competencia (
      aluno_id, competencia, base_centavos, ajuste_manual_centavos, base_ajustada_centavos,
      programa_aplicado, percentual_aplicado, desconto_centavos, total_centavos, arredondamento,
      requer_conferencia_legado, pix_emitido_centavos, divergencia_pix, status_competencia,
      elegiveis_json, calculado_em, atualizado_em
    ) values (
      p_aluno_id, v_comp, v_base, v_ajuste, v_base_ajustada,
      v_programa, v_pct, v_desconto, v_total, v_arred,
      v_legado_ambiguo, v_pix_emitido, v_divergencia_pix, v_status,
      v_elegiveis, clock_timestamp(), clock_timestamp()
    )
    on conflict (aluno_id, competencia) do update set
      base_centavos = excluded.base_centavos,
      ajuste_manual_centavos = excluded.ajuste_manual_centavos,
      base_ajustada_centavos = excluded.base_ajustada_centavos,
      programa_aplicado = excluded.programa_aplicado,
      percentual_aplicado = excluded.percentual_aplicado,
      desconto_centavos = excluded.desconto_centavos,
      total_centavos = excluded.total_centavos,
      arredondamento = excluded.arredondamento,
      requer_conferencia_legado = excluded.requer_conferencia_legado,
      pix_emitido_centavos = excluded.pix_emitido_centavos,
      divergencia_pix = excluded.divergencia_pix,
      status_competencia = excluded.status_competencia,
      elegiveis_json = excluded.elegiveis_json,
      atualizado_em = clock_timestamp();

    insert into private.beneficios_historico (
      aluno_id, competencia, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
    ) values (
      p_aluno_id,
      v_comp,
      'calcular_competencia',
      coalesce(nullif(btrim(p_origem), ''), 'motor_0036'),
      coalesce(nullif(btrim(p_motivo), ''), 'calculo_competencia'),
      case when v_teve_antes then to_jsonb(v_antes) else null end,
      v_resultado,
      auth.uid(),
      nullif(btrim(coalesce(p_acao_key, '')), '')
    );

    if v_legado_ambiguo then
      v_aviso_id := private.gerar_aviso_anonimizado_ind36(
        p_aluno_id, v_comp, 'conferencia_docente',
        case when v_teve_antes then v_antes.percentual_aplicado else 0 end,
        0, 'conferencia_docente', coalesce(p_acao_key, '')
      );
    elsif v_teve_antes and v_antes.percentual_aplicado <> v_pct then
      v_aviso_id := private.gerar_aviso_anonimizado_ind36(
        p_aluno_id,
        v_comp,
        case when v_pct > v_antes.percentual_aplicado then 'beneficio_reativado_ciclo' else 'alteracao_elegibilidade' end,
        v_antes.percentual_aplicado,
        v_pct,
        case
          when v_pct > v_antes.percentual_aplicado then 'ciclo_beneficio_reativado'
          when v_pct = 0 then 'beneficio_encerrado'
          else 'ciclo_beneficio_indisponivel'
        end,
        coalesce(p_acao_key, '')
      );
    end if;

    v_resultado := v_resultado || jsonb_build_object('avisoId', v_aviso_id);
  end if;

  return v_resultado;
end
$$;

revoke all on function
  private.hash_ind36(text),
  private.arredondar_centavos_ind36(numeric, text),
  private.proximo_dia_util_ind36(date, text, text),
  private.gerar_aviso_anonimizado_ind36(uuid, date, text, integer, integer, text, text),
  private.calcular_beneficio_competencia36(uuid, date, integer, integer, text, boolean, text, text, text)
from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. RPC exclusiva do professor: public.indicacoes_painel(p_acao, p_dados)
-- ---------------------------------------------------------------------------

create or replace function public.indicacoes_painel(
  p_acao text,
  p_dados jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acao text := lower(btrim(coalesce(p_acao, '')));
  v_dados jsonb := coalesce(p_dados, '{}'::jsonb);
  v_acao_key text := btrim(coalesce(v_dados->>'acao_key', ''));
  v_motivo text := btrim(coalesce(v_dados->>'motivo', ''));
  v_payload_hash text;
  v_prev private.indicacoes_acoes_idem;
  v_vinculo private.indicacoes_vinculos;
  v_antes_json jsonb;
  v_res jsonb;
  v_versao_esp integer;
  v_comp date;
  v_uf text;
  v_mun text;
  v_data date;
  v_escopo text;
  v_nome_feriado text;
  v_calc jsonb;
  v_aviso_id text;
begin
  if not coalesce(private.is_professor(), false) then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  -- Ações somente leitura
  if v_acao = 'listar' then
    return jsonb_build_object(
      'vinculos', coalesce((
        select jsonb_agg(to_jsonb(v) order by v.criado_em desc, v.id)
        from private.indicacoes_vinculos v
        where (v_dados->>'indicador_aluno_id' is null or v.indicador_aluno_id = (v_dados->>'indicador_aluno_id')::uuid)
          and (v_dados->>'status' is null or v.status = v_dados->>'status')
      ), '[]'::jsonb),
      'competencias', coalesce((
        select jsonb_agg(to_jsonb(b) order by b.competencia desc, b.aluno_id)
        from private.beneficios_competencia b
        where (v_dados->>'aluno_id' is null or b.aluno_id = (v_dados->>'aluno_id')::uuid)
          and (v_dados->>'competencia' is null or b.competencia = date_trunc('month', (v_dados->>'competencia')::date)::date)
      ), '[]'::jsonb)
    );
  elsif v_acao = 'listar_avisos' then
    return coalesce((
      select jsonb_agg(to_jsonb(a) order by a.criado_em desc, a.aviso_id)
      from private.avisos_beneficio a
      where (v_dados->>'aluno_id' is null or a.aluno_id = (v_dados->>'aluno_id')::uuid)
    ), '[]'::jsonb);
  elsif v_acao = 'listar_divergencias_pix' then
    return coalesce((
      select jsonb_agg(to_jsonb(b) order by b.competencia desc, b.aluno_id)
      from private.beneficios_competencia b
      where b.divergencia_pix = true or b.requer_conferencia_legado = true
    ), '[]'::jsonb);
  elsif v_acao = 'listar_feriados' then
    return coalesce((
      select jsonb_agg(to_jsonb(f) order by f.data, f.escopo, f.uf, f.municipio)
      from private.indicacoes_feriados f
      where f.ativo = true
    ), '[]'::jsonb);
  elsif v_acao = 'listar_historico' then
    return coalesce((
      select jsonb_agg(to_jsonb(h) order by h.id desc)
      from (
        select *
        from private.beneficios_historico
        where (v_dados->>'aluno_id' is null or aluno_id = (v_dados->>'aluno_id')::uuid)
        order by id desc
        limit least(greatest(coalesce((v_dados->>'limite')::integer, 100), 1), 500)
      ) h
    ), '[]'::jsonb);
  elsif v_acao = 'previa_competencia' then
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    return private.calcular_beneficio_competencia36(
      (v_dados->>'aluno_id')::uuid,
      v_comp,
      (v_dados->>'base_centavos')::integer,
      (v_dados->>'ajuste_manual_centavos')::integer,
      coalesce(v_dados->>'arredondamento', 'nearest'),
      false,
      'previa_painel',
      'previa_docente',
      null
    );
  end if;

  -- Ações de mutação exigem acao_key e motivo obrigatórios + idempotência + lock
  if v_acao not in (
    'criar_vinculo',
    'corrigir_vinculo',
    'encerrar_vinculo',
    'conferir_legado',
    'recalcular_competencia',
    'registrar_feriado',
    'simular_aviso'
  ) then
    raise exception 'ACAO_INVALIDA';
  end if;

  if char_length(v_acao_key) not between 8 and 128 or v_acao_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'ACAO_KEY_OBRIGATORIA';
  end if;
  if char_length(v_motivo) not between 3 and 500 then
    raise exception 'MOTIVO_OBRIGATORIO';
  end if;

  v_payload_hash := private.hash_ind36(jsonb_build_object('acao', v_acao, 'dados', v_dados)::text);

  perform pg_advisory_xact_lock(36012027);

  select * into v_prev from private.indicacoes_acoes_idem where acao_key = v_acao_key;
  if found then
    if v_prev.acao = v_acao and v_prev.payload_hash = v_payload_hash then
      return v_prev.resultado_json || jsonb_build_object('replay', true);
    end if;
    raise exception 'ACAO_KEY_DIVERGENTE';
  end if;

  if v_acao = 'criar_vinculo' then
    if (v_dados->>'indicador_aluno_id')::uuid = (v_dados->>'indicado_aluno_id')::uuid then
      raise exception 'AUTOINDICACAO_PROIBIDA';
    end if;
    v_comp := date_trunc('month', (v_dados->>'competencia_inicial')::date)::date;
    insert into private.indicacoes_vinculos (
      tipo, indicador_aluno_id, indicado_aluno_id, turma_id, matricula_oferta_id,
      status, motivo, competencia_inicial, competencia_final,
      reativar_subsequente, origem_legado_ambigua, criado_por
    ) values (
      v_dados->>'tipo',
      (v_dados->>'indicador_aluno_id')::uuid,
      (v_dados->>'indicado_aluno_id')::uuid,
      nullif(btrim(coalesce(v_dados->>'turma_id', '')), ''),
      nullif(btrim(coalesce(v_dados->>'matricula_oferta_id', '')), '')::uuid,
      coalesce(nullif(btrim(v_dados->>'status'), ''), 'ativa'),
      v_motivo,
      v_comp,
      case when nullif(btrim(coalesce(v_dados->>'competencia_final', '')), '') is not null
           then date_trunc('month', (v_dados->>'competencia_final')::date)::date else null end,
      coalesce((v_dados->>'reativar_subsequente')::boolean, true),
      coalesce((v_dados->>'origem_legado_ambigua')::boolean, false),
      auth.uid()
    ) returning * into v_vinculo;

    insert into private.beneficios_historico (
      aluno_id, vinculo_id, competencia, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
    ) values (
      v_vinculo.indicador_aluno_id, v_vinculo.id, v_comp, 'criar_vinculo',
      'painel_docente', v_motivo, null, to_jsonb(v_vinculo), auth.uid(), v_acao_key
    );

    v_res := jsonb_build_object('ok', true, 'replay', false, 'vinculo', to_jsonb(v_vinculo));

  elsif v_acao in ('corrigir_vinculo', 'encerrar_vinculo', 'conferir_legado') then
    v_versao_esp := (v_dados->>'versao_esperada')::integer;
    if v_versao_esp is null or v_versao_esp < 1 then
      raise exception 'VERSAO_OBRIGATORIA';
    end if;

    select * into strict v_vinculo
    from private.indicacoes_vinculos
    where id = (v_dados->>'id')::uuid
    for update;

    if v_vinculo.versao <> v_versao_esp then
      raise exception 'CONFLITO_VERSAO';
    end if;

    v_antes_json := to_jsonb(v_vinculo);

    if v_acao = 'corrigir_vinculo' then
      update private.indicacoes_vinculos set
        status = coalesce(nullif(btrim(v_dados->>'status'), ''), status),
        turma_id = case when v_dados ? 'turma_id' then nullif(btrim(coalesce(v_dados->>'turma_id', '')), '') else turma_id end,
        competencia_final = case
          when v_dados ? 'competencia_final' and nullif(btrim(coalesce(v_dados->>'competencia_final', '')), '') is not null
            then date_trunc('month', (v_dados->>'competencia_final')::date)::date
          when v_dados ? 'competencia_final' then null
          else competencia_final
        end,
        perda_confirmada_ciclo = case
          when v_dados ? 'perda_confirmada_ciclo' and nullif(btrim(coalesce(v_dados->>'perda_confirmada_ciclo', '')), '') is not null
            then date_trunc('month', (v_dados->>'perda_confirmada_ciclo')::date)::date
          when v_dados ? 'perda_confirmada_ciclo' then null
          else perda_confirmada_ciclo
        end,
        reativar_subsequente = coalesce((v_dados->>'reativar_subsequente')::boolean, reativar_subsequente),
        motivo = v_motivo,
        versao = versao + 1,
        atualizado_em = clock_timestamp()
      where id = v_vinculo.id
      returning * into v_vinculo;

    elsif v_acao = 'encerrar_vinculo' then
      update private.indicacoes_vinculos set
        status = coalesce(nullif(btrim(v_dados->>'status_final'), ''), 'encerrada'),
        competencia_final = coalesce(
          case when nullif(btrim(coalesce(v_dados->>'competencia_final', '')), '') is not null
               then date_trunc('month', (v_dados->>'competencia_final')::date)::date end,
          competencia_final,
          date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date)::date
        ),
        motivo = v_motivo,
        versao = versao + 1,
        atualizado_em = clock_timestamp()
      where id = v_vinculo.id
      returning * into v_vinculo;

    else
      -- conferir_legado: libera cálculo automático somente após confirmação docente explícita
      update private.indicacoes_vinculos set
        origem_legado_ambigua = false,
        status = case when status = 'suspensa_conferencia' then coalesce(nullif(btrim(v_dados->>'status'), ''), 'ativa') else status end,
        conferido_por = auth.uid(),
        conferido_em = clock_timestamp(),
        motivo = v_motivo,
        versao = versao + 1,
        atualizado_em = clock_timestamp()
      where id = v_vinculo.id
      returning * into v_vinculo;
    end if;

    insert into private.beneficios_historico (
      aluno_id, vinculo_id, competencia, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
    ) values (
      v_vinculo.indicador_aluno_id, v_vinculo.id, v_vinculo.competencia_inicial, v_acao,
      'painel_docente', v_motivo, v_antes_json, to_jsonb(v_vinculo), auth.uid(), v_acao_key
    );

    v_res := jsonb_build_object('ok', true, 'replay', false, 'vinculo', to_jsonb(v_vinculo));

  elsif v_acao = 'recalcular_competencia' then
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    v_calc := private.calcular_beneficio_competencia36(
      (v_dados->>'aluno_id')::uuid,
      v_comp,
      (v_dados->>'base_centavos')::integer,
      (v_dados->>'ajuste_manual_centavos')::integer,
      coalesce(v_dados->>'arredondamento', 'nearest'),
      true,
      'painel_docente',
      v_motivo,
      v_acao_key
    );
    v_res := jsonb_build_object('ok', true, 'replay', false, 'calculo', v_calc);

  elsif v_acao = 'registrar_feriado' then
    v_data := (v_dados->>'data')::date;
    v_escopo := lower(btrim(coalesce(v_dados->>'escopo', '')));
    v_uf := case when v_escopo = 'nacional' then '' else upper(btrim(coalesce(v_dados->>'uf', ''))) end;
    v_mun := case when v_escopo = 'municipal' then lower(btrim(coalesce(v_dados->>'municipio', ''))) else '' end;
    v_nome_feriado := btrim(coalesce(v_dados->>'nome', ''));

    insert into private.indicacoes_feriados (data, escopo, uf, municipio, nome, ativo, criado_por)
    values (v_data, v_escopo, v_uf, v_mun, v_nome_feriado, coalesce((v_dados->>'ativo')::boolean, true), auth.uid())
    on conflict (data, escopo, uf, municipio) do update set
      nome = excluded.nome,
      ativo = excluded.ativo,
      criado_por = auth.uid();

    insert into private.beneficios_historico (
      aluno_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
    ) values (
      null, date_trunc('month', v_data)::date, 'registrar_feriado', 'painel_docente', v_motivo,
      jsonb_build_object('data', v_data, 'escopo', v_escopo, 'uf', v_uf, 'municipio', v_mun, 'nome', v_nome_feriado),
      auth.uid(), v_acao_key
    );

    v_res := jsonb_build_object('ok', true, 'replay', false, 'data', v_data, 'escopo', v_escopo);

  elsif v_acao = 'simular_aviso' then
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    v_aviso_id := private.gerar_aviso_anonimizado_ind36(
      (v_dados->>'aluno_id')::uuid,
      v_comp,
      coalesce(nullif(btrim(v_dados->>'tipo'), ''), 'alteracao_elegibilidade'),
      coalesce((v_dados->>'percentual_anterior')::integer, 0),
      coalesce((v_dados->>'percentual_novo')::integer, 0),
      coalesce(nullif(btrim(v_dados->>'motivo_categoria'), ''), 'atualizacao_mensalidade'),
      v_acao_key
    );
    v_res := jsonb_build_object('ok', true, 'replay', false, 'avisoId', v_aviso_id, 'simulado', true);
  end if;

  insert into private.indicacoes_acoes_idem (acao_key, acao, payload_hash, resultado_json, autor_id)
  values (v_acao_key, v_acao, v_payload_hash, v_res, auth.uid());

  return v_res;
exception
  when unique_violation then
    if exists (select 1 from private.indicacoes_acoes_idem where acao_key = v_acao_key) then
      raise exception 'ACAO_KEY_DIVERGENTE';
    end if;
    if v_acao = 'criar_vinculo' then
      raise exception 'VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO';
    end if;
    raise;
end
$$;

revoke all on function public.indicacoes_painel(text, jsonb) from public, anon, service_role;
grant execute on function public.indicacoes_painel(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC exclusiva do próprio aluno: public.meu_extrato_beneficios()
--    Retorna SOMENTE composição própria, histórico sanitizado e avisos anonimizados.
--    ZERO PII de terceiros, ZERO IDs de outros alunos, ZERO dados do pagador.
-- ---------------------------------------------------------------------------

create or replace function public.meu_extrato_beneficios()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'competencias', coalesce((
      select jsonb_agg(jsonb_build_object(
        'competencia', to_char(b.competencia, 'YYYY-MM'),
        'baseCentavos', b.base_centavos,
        'ajusteManualCentavos', b.ajuste_manual_centavos,
        'baseAjustadaCentavos', b.base_ajustada_centavos,
        'programaAplicado', b.programa_aplicado,
        'percentualAplicado', b.percentual_aplicado,
        'descontoCentavos', b.desconto_centavos,
        'totalCentavos', b.total_centavos,
        'requerConferenciaLegado', b.requer_conferencia_legado,
        'divergenciaPix', b.divergencia_pix,
        'statusCompetencia', b.status_competencia
      ) order by b.competencia desc)
      from private.beneficios_competencia b
      where b.aluno_id = v_uid
    ), '[]'::jsonb),
    'historico', coalesce((
      select jsonb_agg(jsonb_build_object(
        'competencia', case when h.competencia is not null then to_char(h.competencia, 'YYYY-MM') end,
        'acao', h.acao,
        'criadoEm', h.criado_em
      ) order by h.criado_em desc, h.id desc)
      from private.beneficios_historico h
      where h.aluno_id = v_uid
    ), '[]'::jsonb),
    'avisos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'avisoId', a.aviso_id,
        'competencia', to_char(a.competencia, 'YYYY-MM'),
        'tipo', a.tipo,
        'percentualAnterior', a.percentual_anterior,
        'percentualNovo', a.percentual_novo,
        'motivoCategoria', a.motivo_categoria,
        'mensagem', a.mensagem_aluno,
        'criadoEm', a.criado_em
      ) order by a.criado_em desc, a.aviso_id)
      from private.avisos_beneficio a
      where a.aluno_id = v_uid
        and a.status_simulacao <> 'invalidado'
    ), '[]'::jsonb)
  );
end
$$;

revoke all on function public.meu_extrato_beneficios() from public, anon, service_role;
grant execute on function public.meu_extrato_beneficios() to authenticated;

notify pgrst, 'reload schema';

commit;
