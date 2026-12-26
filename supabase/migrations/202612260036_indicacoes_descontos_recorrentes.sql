-- =============================================================================
-- MIGRAÇÃO ADITIVA 0036 — INDICAÇÕES E DESCONTOS RECORRENTES (REVISÃO IND-02)
-- BASE: compatível e aditiva após 202612250035_formatos.sql (não altera 0001–0035).
-- =============================================================================
-- Garantias principais:
--   1. Todas as tabelas em private.* com ENABLE + FORCE ROW LEVEL SECURITY e
--      REVOKE ALL FROM public, anon, authenticated, service_role.
--      Nota: o papel owner das funções SECURITY DEFINER deve possuir BYPASSRLS
--      (padrão do papel postgres no Supabase).
--   2. Todas as funções SECURITY DEFINER com SET search_path = '' e GRANT mínimo.
--   3. Ordem consistente de locks em private.reservar_pix, public.indicacoes_painel
--      e private.calcular_beneficio_competencia36:
--      (1) pg_advisory_xact_lock(36012027) -> (2) public.alunos -> (3) private.planos_pix.
--   4. Integração real e atômica com private.reservar_pix(hoje date):
--      cálculo, conferência de base bruta confiável, verificação de faixa Pix
--      (500–1000000 centavos sem arredondar para o piso), preservação de recesso
--      contratual e emissão na mesma transação.
--   5. Elegibilidade real:
--      - indicacao_comum exige 1a mensalidade quitada e aplica somente a partir da
--        próxima competência;
--      - organizador_turma exige matrícula efetiva na mesma turma e adimplência do
--        organizador e de cada indicado com 1a mensalidade quitada;
--      - irmaos é simétrico (componente conexa não-direcionada): 2 elegíveis -> 5%
--        cada, 3+ elegíveis -> 10% cada, com identidade por UUID (mesmo responsável
--        financeiro permitido sem colisão).
--   6. Regularização provada, vencimento efetivo com feriados, tolerância D+1/D+2,
--      perda em D+3 (preservando ciclo perdido; recuperação só no subsequente com
--      quitação provada), eventos financeiros idempotentes e fora de ordem, relógio
--      simulado e avisos internos únicos estritamente anonimizados (zero PII de
--      terceiros inclusive na comparação entre meses).
--   7. Recesso de julho explícito (legados vs. contratos com recesso), reserva
--      opcional de 20% em cobrança avulsa separada, preservação de acesso em julho
--      sem escalar privilégio de turma, e retomada integral em agosto.
--   8. 100% aditiva e idempotente (re-executável sem erro).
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

create table if not exists private.planos_base_beneficios36 (
  aluno_id uuid primary key references public.alunos(user_id) on delete cascade,
  valor_bruto_centavos integer check (
    valor_bruto_centavos is null or valor_bruto_centavos between 500 and 1000000
  ),
  base_confiavel boolean not null default false,
  origem_base text not null check (
    origem_base in ('matricula27_tabela', 'matricula27_renovacao', 'docente_confirmada', 'legado_ambiguo', 'renovacao_liquida')
  ),
  recesso_julho boolean not null default false,
  reserva_julho_pct integer not null default 20 check (reserva_julho_pct between 0 and 100),
  retorno_agosto_confirmado boolean not null default false,
  uf text not null default 'MG' check (uf ~ '^[A-Z]{2}$'),
  municipio text not null default 'congonhas',
  modalidade text,
  turma_id text,
  matricula_oferta_id uuid references private.matricula_link27(oferta) on delete set null,
  conferido_por uuid,
  conferido_em timestamptz,
  atualizado_em timestamptz not null default clock_timestamp()
);

alter table private.planos_base_beneficios36
  add column if not exists uf text not null default 'MG' check (uf ~ '^[A-Z]{2}$'),
  add column if not exists municipio text not null default 'congonhas';

alter table private.planos_base_beneficios36
  drop constraint if exists planos_base_beneficios36_origem_base_check;
alter table private.planos_base_beneficios36
  add constraint planos_base_beneficios36_origem_base_check check (
    origem_base in ('matricula27_tabela', 'matricula27_renovacao', 'docente_confirmada', 'legado_ambiguo', 'renovacao_liquida')
  );

create table if not exists private.beneficios_competencia_params36 (
  aluno_id uuid not null references public.alunos(user_id) on delete cascade,
  competencia date not null check (extract(day from competencia) = 1),
  base_centavos_override integer check (base_centavos_override is null or base_centavos_override between 500 and 1000000),
  ajuste_manual_centavos integer check (ajuste_manual_centavos is null or ajuste_manual_centavos > 0),
  arredondamento text check (arredondamento is null or arredondamento in ('nearest', 'floor', 'ceil')),
  atualizado_por uuid,
  atualizado_em timestamptz not null default clock_timestamp(),
  primary key (aluno_id, competencia)
);

-- Edições posteriores pela aba Pagamentos também valem para a emissão.
create or replace function private.sincronizar_ajuste_pix36()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  r private.valores_pix;
  valor_novo integer;
begin
  if tg_op = 'DELETE' then
    r := old;
  else
    r := new;
    valor_novo := new.valor;
  end if;
  update private.beneficios_competencia_params36
  set ajuste_manual_centavos = valor_novo, atualizado_por = auth.uid(), atualizado_em = clock_timestamp()
  where aluno_id = r.aluno_id and competencia = r.mes
    and ajuste_manual_centavos is distinct from valor_novo;
  return null;
end
$$;
revoke all on function private.sincronizar_ajuste_pix36() from public, anon, authenticated, service_role;
drop trigger if exists trg_ajuste_pix36 on private.valores_pix;
create trigger trg_ajuste_pix36 after insert or update of valor or delete on private.valores_pix
for each row execute function private.sincronizar_ajuste_pix36();

create table if not exists private.matricula_beneficios36 (
  oferta uuid primary key references private.matricula_link27(oferta) on delete cascade,
  pedido uuid,
  aluno_id uuid references public.alunos(user_id) on delete restrict,
  modalidade text,
  turma_id text,
  valor_bruto_centavos integer check (
    valor_bruto_centavos is null or valor_bruto_centavos between 500 and 1000000
  ),
  ajuste_manual_centavos integer check (
    ajuste_manual_centavos is null or ajuste_manual_centavos between 500 and 1000000
  ),
  valor_primeiro_mes_centavos integer check (
    valor_primeiro_mes_centavos is null or valor_primeiro_mes_centavos between 500 and 1000000
  ),
  valor_renovacao_bruto_centavos integer check (
    valor_renovacao_bruto_centavos is null or valor_renovacao_bruto_centavos between 500 and 1000000
  ),
  recesso_julho boolean not null default true,
  beneficios_declarados jsonb not null default '{}'::jsonb,
  vinculos_ativados_em timestamptz,
  criado_em timestamptz not null default clock_timestamp()
);

create table if not exists private.indicacoes_vinculos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('indicacao_comum', 'organizador_turma', 'irmaos')),
  indicador_aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  indicado_aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  turma_id text,
  matricula_oferta_id uuid references private.matricula_link27(oferta) on delete set null,
  status text not null default 'ativa' check (
    status in (
      'aguardando_primeiro_pagamento',
      'ativa',
      'em_tolerancia',
      'perda_confirmada',
      'suspensa_conferencia',
      'encerrada',
      'cancelada'
    )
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
  perda_origem_competencia date check (
    perda_origem_competencia is null or extract(day from perda_origem_competencia) = 1
  ),
  regularizado_em timestamptz,
  regularizado_competencia date check (
    regularizado_competencia is null or extract(day from regularizado_competencia) = 1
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

-- Índices únicos parciais: impedem duplicação, par invertido de irmãos e dupla atribuição ativa
drop index if exists private.indicacoes_vinculos_par_ativo_uidx;
create unique index indicacoes_vinculos_par_ativo_uidx
  on private.indicacoes_vinculos (tipo, indicador_aluno_id, indicado_aluno_id, coalesce(turma_id, ''))
  where status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

drop index if exists private.indicacoes_vinculos_dupla_atrib_comum_uidx;
create unique index indicacoes_vinculos_dupla_atrib_comum_uidx
  on private.indicacoes_vinculos (indicado_aluno_id)
  where tipo = 'indicacao_comum'
    and status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

drop index if exists private.indicacoes_vinculos_dupla_atrib_org_uidx;
create unique index indicacoes_vinculos_dupla_atrib_org_uidx
  on private.indicacoes_vinculos (indicado_aluno_id, turma_id)
  where tipo = 'organizador_turma'
    and status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

create unique index if not exists indicacoes_vinculos_irmaos_par_ativo_uidx
  on private.indicacoes_vinculos (
    least(indicador_aluno_id, indicado_aluno_id),
    greatest(indicador_aluno_id, indicado_aluno_id)
  )
  where tipo = 'irmaos'
    and status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia');

create index if not exists indicacoes_vinculos_indicador_idx
  on private.indicacoes_vinculos (indicador_aluno_id, status);

create index if not exists indicacoes_vinculos_indicado_idx
  on private.indicacoes_vinculos (indicado_aluno_id, status);

create table if not exists private.indicacoes_eventos_financeiros (
  evento_id text primary key check (
    char_length(evento_id) between 6 and 128 and evento_id ~ '^[A-Za-z0-9._:-]+$'
  ),
  payload_hash text not null,
  tipo text not null check (
    tipo in (
      'PAGAMENTO_CONFIRMADO',
      'ESTORNO_CONFIRMADO',
      'REGULARIZADO',
      'VERIFICACAO_ATRASO',
      'CANCELADO',
      'REATIVADO'
    )
  ),
  aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  vinculo_id uuid references private.indicacoes_vinculos(id) on delete set null,
  competencia date check (competencia is null or extract(day from competencia) = 1),
  vencimento_nominal date,
  data_efetiva date not null,
  comprovante_ref text,
  criado_em timestamptz not null default clock_timestamp()
);

create index if not exists indicacoes_eventos_aluno_comp_idx
  on private.indicacoes_eventos_financeiros (aluno_id, competencia, data_efetiva);

create table if not exists private.beneficios_competencia (
  aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  competencia date not null check (extract(day from competencia) = 1),
  base_centavos integer check (base_centavos is null or base_centavos > 0),
  ajuste_manual_centavos integer check (ajuste_manual_centavos is null or ajuste_manual_centavos > 0),
  base_ajustada_centavos integer check (base_ajustada_centavos is null or base_ajustada_centavos > 0),
  programa_aplicado text not null default 'nenhum' check (
    programa_aplicado in ('nenhum', 'indicacao_comum', 'organizador_turma', 'irmaos')
  ),
  percentual_aplicado integer not null default 0 check (percentual_aplicado between 0 and 50),
  desconto_centavos integer not null default 0 check (
    desconto_centavos >= 0
    and (base_ajustada_centavos is null or desconto_centavos < base_ajustada_centavos)
  ),
  total_centavos integer check (
    (status_competencia in ('recesso_preservado', 'aguardando_conferencia_base') and total_centavos is null)
    or (total_centavos > 0 and base_ajustada_centavos is not null and total_centavos = base_ajustada_centavos - desconto_centavos)
  ),
  arredondamento text not null default 'nearest' check (arredondamento in ('nearest', 'floor', 'ceil')),
  requer_conferencia_legado boolean not null default false,
  fora_faixa_pix boolean not null default false,
  requer_conferencia_docente boolean not null default false,
  bloquear_pix boolean not null default false,
  recesso_julho boolean not null default false,
  reserva_julho_opcional_centavos integer check (
    reserva_julho_opcional_centavos is null or reserva_julho_opcional_centavos > 0
  ),
  pix_emitido_centavos integer check (pix_emitido_centavos is null or pix_emitido_centavos > 0),
  divergencia_pix boolean not null default false,
  status_competencia text not null default 'calculada' check (
    status_competencia in (
      'calculada',
      'congelada_pix',
      'divergencia_pix',
      'aguardando_conferencia_legado',
      'aguardando_conferencia_valor',
      'aguardando_conferencia_base',
      'aguardando_retorno_agosto',
      'recesso_preservado'
    )
  ),
  elegiveis_json jsonb not null default '{}'::jsonb,
  calculado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  primary key (aluno_id, competencia)
);

alter table private.beneficios_competencia
  drop constraint if exists beneficios_competencia_status_competencia_check;
alter table private.beneficios_competencia
  add constraint beneficios_competencia_status_competencia_check check (
    status_competencia in (
      'calculada',
      'congelada_pix',
      'divergencia_pix',
      'aguardando_conferencia_legado',
      'aguardando_conferencia_valor',
      'aguardando_conferencia_base',
      'aguardando_retorno_agosto',
      'recesso_preservado'
    )
  );

drop index if exists private.beneficios_competencia_divergencia_idx;
create index beneficios_competencia_divergencia_idx
  on private.beneficios_competencia (competencia, aluno_id)
  where divergencia_pix = true
     or requer_conferencia_legado = true
     or requer_conferencia_docente = true
     or fora_faixa_pix = true;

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
      'recesso_julho',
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
      'recesso_julho',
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

create table if not exists private.reservas_julho36 (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(user_id) on delete restrict,
  ano integer not null check (ano between 2026 and 2100),
  base_bruta_centavos integer not null check (base_bruta_centavos between 500 and 1000000),
  percentual integer not null default 20 check (percentual between 1 and 100),
  valor_centavos integer not null check (valor_centavos between 500 and 1000000),
  modalidade text not null check (char_length(btrim(modalidade)) between 2 and 60),
  fatura_id uuid unique references public.mensalidades(id) on delete restrict,
  preserva_acesso_ate timestamptz not null,
  status text not null default 'emitida' check (status in ('emitida', 'paga', 'cancelada', 'estornada')),
  criado_por uuid,
  criado_em timestamptz not null default clock_timestamp(),
  unique (aluno_id, ano)
);

-- RLS obrigatória (ENABLE + FORCE) e revogação total em todas as tabelas privadas
alter table private.indicacoes_feriados enable row level security;
alter table private.indicacoes_feriados force row level security;
alter table private.planos_base_beneficios36 enable row level security;
alter table private.planos_base_beneficios36 force row level security;
alter table private.beneficios_competencia_params36 enable row level security;
alter table private.beneficios_competencia_params36 force row level security;
alter table private.matricula_beneficios36 enable row level security;
alter table private.matricula_beneficios36 force row level security;
alter table private.indicacoes_vinculos enable row level security;
alter table private.indicacoes_vinculos force row level security;
alter table private.indicacoes_eventos_financeiros enable row level security;
alter table private.indicacoes_eventos_financeiros force row level security;
alter table private.beneficios_competencia enable row level security;
alter table private.beneficios_competencia force row level security;
alter table private.beneficios_historico enable row level security;
alter table private.beneficios_historico force row level security;
alter table private.avisos_beneficio enable row level security;
alter table private.avisos_beneficio force row level security;
alter table private.indicacoes_acoes_idem enable row level security;
alter table private.indicacoes_acoes_idem force row level security;
alter table private.reservas_julho36 enable row level security;
alter table private.reservas_julho36 force row level security;

revoke all on table
  private.indicacoes_feriados,
  private.planos_base_beneficios36,
  private.beneficios_competencia_params36,
  private.matricula_beneficios36,
  private.indicacoes_vinculos,
  private.indicacoes_eventos_financeiros,
  private.beneficios_competencia,
  private.beneficios_historico,
  private.avisos_beneficio,
  private.indicacoes_acoes_idem,
  private.reservas_julho36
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
             or (f.escopo = 'estadual' and v_uf <> '' and f.uf = v_uf)
             or (f.escopo = 'municipal' and v_uf <> '' and v_mun <> '' and f.uf = v_uf and f.municipio = v_mun)
           )
       ) then
      return v_data;
    end if;
    v_data := v_data + 1;
  end loop;
end
$$;

-- Aviso interno único e estritamente neutro (sem PII de terceiros nem deltas inferíveis)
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
  v_comp_br text := to_char(v_comp, 'MM/YYYY');
  v_tipo text := coalesce(nullif(btrim(p_tipo), ''), 'alteracao_elegibilidade');
  v_cat text := coalesce(nullif(btrim(p_motivo_categoria), ''), 'atualizacao_mensalidade');
  v_canon text;
  v_aviso_id text;
  v_msg text;
begin
  if v_tipo not in (
    'beneficio_indisponivel_ciclo',
    'beneficio_reativado_ciclo',
    'beneficio_encerrado',
    'alteracao_elegibilidade',
    'conferencia_docente',
    'recesso_julho',
    'atualizacao_mensalidade'
  ) then
    v_tipo := 'atualizacao_mensalidade';
  end if;

  if v_cat not in (
    'ciclo_beneficio_indisponivel',
    'ciclo_beneficio_reativado',
    'beneficio_encerrado',
    'alteracao_elegibilidade',
    'conferencia_docente',
    'recesso_julho',
    'atualizacao_mensalidade'
  ) then
    v_cat := 'atualizacao_mensalidade';
  end if;

  -- ID determinístico SEM p_acao_key: múltiplas execuções para a mesma transição geram 1 único aviso
  v_canon := jsonb_build_array(
    p_aluno_id::text,
    v_comp_txt,
    v_tipo,
    p_pct_anterior,
    p_pct_novo,
    v_cat
  )::text;

  v_aviso_id := 'aviso_ben_' || substr(private.hash_ind36(v_canon), 1, 16);

  if v_cat = 'conferencia_docente' then
    v_msg := 'A composição da mensalidade ' || v_comp_br || ' aguarda conferência docente antes da emissão automática.';
  elsif v_cat = 'recesso_julho' then
    v_msg := 'Em ' || v_comp_br || ' há recesso contratual sem mensalidade regular. Consulte o professor caso deseje reservar a vaga.';
  else
    v_msg := 'A composição prevista da sua mensalidade de ' || v_comp_br || ' foi atualizada. Consulte o extrato no portal.';
  end if;

  insert into private.avisos_beneficio (
    aviso_id, aluno_id, competencia, tipo, percentual_anterior, percentual_novo,
    motivo_categoria, mensagem_aluno, canal_externo_simulado, status_simulacao, anonimizado
  ) values (
    v_aviso_id, p_aluno_id, v_comp, v_tipo, p_pct_anterior, p_pct_novo,
    v_cat, v_msg, 'portal_interno', 'pendente_envio_simulado', true
  )
  on conflict (aviso_id) do nothing;

  return v_aviso_id;
end
$$;

-- Primeira competência efetivamente paga (mensalidade regular OU 1a mensalidade da matricula27)
create or replace function private.primeira_competencia_paga_ind36(
  p_aluno_id uuid,
  p_ref_data date default null
)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  with pagas as (
    select m.competencia as comp
    from public.mensalidades m
    where m.aluno_id = p_aluno_id
      and m.competencia is not null
      and m.descricao_avulsa is null
      and m.pago_em is not null
      and m.estornado_em is null
      and m.cancelada_em is null
      and (p_ref_data is null or (m.pago_em at time zone 'America/Sao_Paulo')::date <= p_ref_data)
    union all
    select date_trunc('month', ml.inicio)::date as comp
    from private.matricula_link27 ml
    join private.fila27 f on f.id = ml.pedido and f.oferta_id = ml.oferta
    join public.mensalidades b on b.id = ml.fatura
    where ml.aluno = p_aluno_id
      and ml.situacao = 'paga'
      and f.estado = 'confirmado'
      and b.pago_em is not null
      and b.estornado_em is null
      and b.cancelada_em is null
      and (p_ref_data is null or (b.pago_em at time zone 'America/Sao_Paulo')::date <= p_ref_data)
  )
  select min(comp) from pagas
$$;

-- Verifica matrícula efetiva e ativa na mesma turma
create or replace function private.aluno_matriculado_turma_ind36(
  p_aluno_id uuid,
  p_turma_id text,
  p_ref_data date default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    p_aluno_id is not null
    and nullif(btrim(p_turma_id), '') is not null
    and exists (
      select 1 from public.alunos a
      where a.user_id = p_aluno_id and a.ativo = true
    )
    and (
      exists (
        select 1
        from private.matricula_link27 ml
        join private.fila27 f on f.id = ml.pedido and f.oferta_id = ml.oferta
        join public.mensalidades b on b.id = ml.fatura
        where ml.aluno = p_aluno_id
          and ml.situacao = 'paga'
          and f.estado = 'confirmado'
          and f.escolhido = btrim(p_turma_id)
          and b.pago_em is not null
          and b.estornado_em is null
          and b.cancelada_em is null
          and (p_ref_data is null or (b.pago_em at time zone 'America/Sao_Paulo')::date <= p_ref_data)
      )
      or (
        exists (
          select 1
          from private.planos_base_beneficios36 pb
          where pb.aluno_id = p_aluno_id
            and pb.turma_id = btrim(p_turma_id)
        )
        and private.primeira_competencia_paga_ind36(p_aluno_id, p_ref_data) is not null
      )
    )
$$;

-- Avaliação real de adimplência (vencimento efetivo com feriados, D+1/D+2 tolerância, D+3 perda,
-- eventos fora de ordem e pagamento tardio que não restaura ciclo perdido)
create or replace function private.avaliar_adimplencia_ind36(
  p_aluno_id uuid,
  p_comp date,
  p_ref_data date default null,
  p_uf text default null,
  p_municipio text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_comp)::date;
  v_comp_ant date := (v_comp - interval '1 month')::date;
  v_ref date := coalesce(
    p_ref_data,
    greatest((now() at time zone 'America/Sao_Paulo')::date, (v_comp - interval '1 day')::date)
  );
  v_ativo boolean := false;
  v_rec record;
  v_venc_ef date;
  v_pago_data date;
  v_estornado boolean;
  v_cancelado boolean;
  v_tem_tolerancia boolean := false;
  v_max_cancelado date;
  v_max_reativado date;
  v_ev_comp record;
  v_ev_estorno date;
  v_ev_pago date;
  v_ev_reg date;
  v_ev_atraso date;
  v_ev_venc date;
  v_uf text;
  v_mun text;
begin
  select
    coalesce(nullif(upper(btrim(p_uf)), ''), pb.uf, 'MG'),
    coalesce(nullif(lower(btrim(p_municipio)), ''), pb.municipio, 'congonhas')
  into v_uf, v_mun
  from (select 1) _
  left join private.planos_base_beneficios36 pb on pb.aluno_id = p_aluno_id;

  select a.ativo into v_ativo
  from public.alunos a
  where a.user_id = p_aluno_id;

  if not coalesce(v_ativo, false) then
    return jsonb_build_object(
      'elegivel', false,
      'status', 'inativo',
      'origemCompetencia', null,
      'referenciaData', v_ref
    );
  end if;

  -- Verifica cancelamento global sem reativação posterior até v_ref
  select max(e.data_efetiva) into v_max_cancelado
  from private.indicacoes_eventos_financeiros e
  where e.aluno_id = p_aluno_id
    and e.tipo = 'CANCELADO'
    and e.data_efetiva <= v_ref
    and (e.competencia is null or e.competencia <= v_comp);

  select max(e.data_efetiva) into v_max_reativado
  from private.indicacoes_eventos_financeiros e
  where e.aluno_id = p_aluno_id
    and e.tipo = 'REATIVADO'
    and e.data_efetiva <= v_ref
    and (e.competencia is null or e.competencia <= v_comp);

  if v_max_cancelado is not null
     and (v_max_reativado is null or v_max_cancelado > v_max_reativado) then
    return jsonb_build_object(
      'elegivel', false,
      'status', 'cancelada',
      'origemCompetencia', v_comp_ant,
      'referenciaData', v_ref
    );
  end if;

  -- Avalia mensalidades regulares reais com competência <= v_comp_ant
  for v_rec in
    select m.competencia, m.vencimento, m.pago_em, m.estornado_em, m.cancelada_em
    from public.mensalidades m
    where m.aluno_id = p_aluno_id
      and m.competencia is not null
      and m.descricao_avulsa is null
      and m.competencia <= v_comp_ant
    order by m.competencia desc
  loop
    v_venc_ef := private.proximo_dia_util_ind36(v_rec.vencimento, v_uf, v_mun);
    v_pago_data := case
      when v_rec.pago_em is not null
           and (p_ref_data is null or (v_rec.pago_em at time zone 'America/Sao_Paulo')::date <= v_ref)
        then (v_rec.pago_em at time zone 'America/Sao_Paulo')::date
      else null
    end;
    v_estornado := v_rec.estornado_em is not null
      and (p_ref_data is null or (v_rec.estornado_em at time zone 'America/Sao_Paulo')::date <= v_ref);
    v_cancelado := v_rec.cancelada_em is not null
      and (p_ref_data is null or (v_rec.cancelada_em at time zone 'America/Sao_Paulo')::date <= v_ref);

    -- Reconcilia eventos financeiros (inclusive fora de ordem) para esta competência
    select
      max(e.data_efetiva) filter (where e.tipo = 'ESTORNO_CONFIRMADO'),
      max(e.data_efetiva) filter (where e.tipo = 'REGULARIZADO')
    into v_ev_estorno, v_ev_reg
    from private.indicacoes_eventos_financeiros e
    where e.aluno_id = p_aluno_id
      and e.competencia = v_rec.competencia
      and e.data_efetiva <= v_ref;

    if v_ev_estorno is not null
       and (v_ev_reg is null or v_ev_reg <= v_ev_estorno)
       and (v_pago_data is null or v_pago_data <= v_ev_estorno) then
      v_estornado := true;
    end if;

    if v_estornado or v_cancelado then
      if v_ev_reg is not null and (v_ev_estorno is null or v_ev_reg > v_ev_estorno) then
        if v_rec.competencia = v_comp_ant and (v_ev_reg - v_venc_ef) >= 3 then
          return jsonb_build_object(
            'elegivel', false,
            'status', 'perda_confirmada',
            'origemCompetencia', v_rec.competencia,
            'regularizadoSubsequente', true,
            'vencimentoEfetivo', v_venc_ef,
            'referenciaData', v_ref
          );
        end if;
      elsif (v_ref - v_venc_ef) >= 3 then
        return jsonb_build_object(
          'elegivel', false,
          'status', 'perda_confirmada',
          'origemCompetencia', v_rec.competencia,
          'regularizadoSubsequente', false,
          'vencimentoEfetivo', v_venc_ef,
          'referenciaData', v_ref
        );
      elsif v_ref > v_venc_ef then
        v_tem_tolerancia := true;
      end if;
    elsif v_pago_data is null then
      if (v_ref - v_venc_ef) >= 3 then
        return jsonb_build_object(
          'elegivel', false,
          'status', 'perda_confirmada',
          'origemCompetencia', v_rec.competencia,
          'regularizadoSubsequente', false,
          'vencimentoEfetivo', v_venc_ef,
          'referenciaData', v_ref
        );
      elsif v_ref > v_venc_ef then
        v_tem_tolerancia := true;
      end if;
    else
      -- Pago: se quitou em D+3 ou posterior, perde SOMENTE o ciclo imediatamente seguinte (v_comp),
      -- contando como regularizado para ciclos subsequentes.
      if v_rec.competencia = v_comp_ant and (v_pago_data - v_venc_ef) >= 3 then
        return jsonb_build_object(
          'elegivel', false,
          'status', 'perda_confirmada',
          'origemCompetencia', v_rec.competencia,
          'regularizadoSubsequente', true,
          'vencimentoEfetivo', v_venc_ef,
          'referenciaData', v_ref
        );
      end if;
    end if;
  end loop;

  -- Avalia competências com eventos financeiros registrados (mesmo sem linha em mensalidades)
  for v_ev_comp in
    select
      e.competencia,
      min(e.vencimento_nominal) as venc_nom,
      max(e.data_efetiva) filter (where e.tipo = 'ESTORNO_CONFIRMADO') as max_estorno,
      max(e.data_efetiva) filter (where e.tipo = 'PAGAMENTO_CONFIRMADO') as max_pago,
      max(e.data_efetiva) filter (where e.tipo = 'REGULARIZADO') as max_reg,
      max(e.data_efetiva) filter (where e.tipo = 'VERIFICACAO_ATRASO') as max_atraso
    from private.indicacoes_eventos_financeiros e
    where e.aluno_id = p_aluno_id
      and e.competencia is not null
      and e.competencia <= v_comp_ant
      and e.data_efetiva <= v_ref
    group by e.competencia
    order by e.competencia desc
  loop
    v_ev_venc := private.proximo_dia_util_ind36(
      coalesce(v_ev_comp.venc_nom, (v_ev_comp.competencia + 9)::date),
      v_uf,
      v_mun
    );
    v_ev_estorno := v_ev_comp.max_estorno;
    v_ev_pago := v_ev_comp.max_pago;
    v_ev_reg := v_ev_comp.max_reg;
    v_ev_atraso := v_ev_comp.max_atraso;

    -- Estorno sem regularização/pagamento ESTRITAMENTE posterior em data_efetiva
    -- (pagamento antigo que chega fora de ordem NÃO desfaz estorno posterior!)
    if v_ev_estorno is not null
       and (v_ev_reg is null or v_ev_reg <= v_ev_estorno)
       and (v_ev_pago is null or v_ev_pago <= v_ev_estorno) then
      if (v_ref - v_ev_venc) >= 3 or (v_ev_estorno - v_ev_venc) >= 3 then
        return jsonb_build_object(
          'elegivel', false,
          'status', 'perda_confirmada',
          'origemCompetencia', v_ev_comp.competencia,
          'regularizadoSubsequente', false,
          'vencimentoEfetivo', v_ev_venc,
          'referenciaData', v_ref
        );
      elsif v_ref > v_ev_venc then
        v_tem_tolerancia := true;
      end if;
    elsif v_ev_atraso is not null and (v_ev_atraso - v_ev_venc) >= 3 then
      if v_ev_reg is null and (v_ev_pago is null or (v_ev_pago - v_ev_venc) >= 3) then
        if v_ev_comp.competencia = v_comp_ant or (v_ev_reg is null and v_ev_pago is null) then
          return jsonb_build_object(
            'elegivel', false,
            'status', 'perda_confirmada',
            'origemCompetencia', v_ev_comp.competencia,
            'regularizadoSubsequente', (v_ev_reg is not null or v_ev_pago is not null),
            'vencimentoEfetivo', v_ev_venc,
            'referenciaData', v_ref
          );
        end if;
      end if;
    elsif v_ev_reg is not null and v_ev_comp.competencia = v_comp_ant and (v_ev_reg - v_ev_venc) >= 3 then
      return jsonb_build_object(
        'elegivel', false,
        'status', 'perda_confirmada',
        'origemCompetencia', v_ev_comp.competencia,
        'regularizadoSubsequente', true,
        'vencimentoEfetivo', v_ev_venc,
        'referenciaData', v_ref
      );
    end if;
  end loop;

  if v_tem_tolerancia then
    return jsonb_build_object(
      'elegivel', true,
      'status', 'em_tolerancia',
      'origemCompetencia', null,
      'referenciaData', v_ref
    );
  end if;

  return jsonb_build_object(
    'elegivel', true,
    'status', 'adimplente',
    'origemCompetencia', null,
    'referenciaData', v_ref
  );
end
$$;

-- Verifica se um vínculo individual é elegível em uma competência (incluindo 1a paga,
-- matrícula na turma, ciclo perdido preservado e regularização provada)
create or replace function private.vinculo_elegivel_ciclo_ind36(
  p_vinculo private.indicacoes_vinculos,
  p_comp date,
  p_ref_data date default null,
  p_uf text default null,
  p_municipio text default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_comp)::date;
  v_origem_perda date;
  v_regularizado_provado boolean := false;
  v_adimp jsonb;
  v_adimp_org jsonb;
  v_primeira_paga date;
begin
  if p_vinculo.status not in ('ativa', 'em_tolerancia', 'perda_confirmada') then
    return false;
  end if;

  if p_vinculo.competencia_inicial > v_comp then
    return false;
  end if;

  if p_vinculo.competencia_final is not null and p_vinculo.competencia_final <= v_comp then
    return false;
  end if;

  -- Preservação estrita do ciclo perdido + exigência de regularização PROVADA nos subsequentes
  if p_vinculo.perda_confirmada_ciclo is not null then
    if v_comp = p_vinculo.perda_confirmada_ciclo then
      return false;
    end if;

    if v_comp > p_vinculo.perda_confirmada_ciclo then
      if not p_vinculo.reativar_subsequente then
        return false;
      end if;

      v_origem_perda := coalesce(
        p_vinculo.perda_origem_competencia,
        (p_vinculo.perda_confirmada_ciclo - interval '1 month')::date
      );

      v_regularizado_provado :=
        (
          p_vinculo.regularizado_em is not null
          and (p_ref_data is null or (p_vinculo.regularizado_em at time zone 'America/Sao_Paulo')::date <= p_ref_data)
          and (p_vinculo.regularizado_competencia is null or v_comp >= p_vinculo.regularizado_competencia)
        )
        or exists (
          select 1
          from public.mensalidades m
          where m.aluno_id = p_vinculo.indicado_aluno_id
            and m.competencia is not null
            and m.descricao_avulsa is null
            and m.competencia >= v_origem_perda
            and m.competencia < v_comp
            and m.pago_em is not null
            and m.estornado_em is null
            and m.cancelada_em is null
            and (p_ref_data is null or (m.pago_em at time zone 'America/Sao_Paulo')::date <= p_ref_data)
        )
        or exists (
          select 1
          from private.indicacoes_eventos_financeiros e
          where e.aluno_id = p_vinculo.indicado_aluno_id
            and e.tipo = 'REGULARIZADO'
            and (e.vinculo_id is null or e.vinculo_id = p_vinculo.id)
            and (e.competencia is null or e.competencia >= v_origem_perda)
            and (p_ref_data is null or e.data_efetiva <= p_ref_data)
            and not exists (
              select 1
              from private.indicacoes_eventos_financeiros e2
              where e2.aluno_id = p_vinculo.indicado_aluno_id
                and e2.tipo in ('ESTORNO_CONFIRMADO', 'CANCELADO')
                and (e2.competencia is null or e.competencia is null or e2.competencia = e.competencia)
                and e2.data_efetiva >= e.data_efetiva
                and (p_ref_data is null or e2.data_efetiva <= p_ref_data)
            )
        );

      if not v_regularizado_provado then
        return false;
      end if;
    end if;
  elsif p_vinculo.status = 'perda_confirmada' then
    if p_vinculo.regularizado_em is null
       or (p_ref_data is not null and (p_vinculo.regularizado_em at time zone 'America/Sao_Paulo')::date > p_ref_data)
       or (p_vinculo.regularizado_competencia is not null and v_comp < p_vinculo.regularizado_competencia) then
      return false;
    end if;
  end if;

  -- Adimplência real do indicado
  v_adimp := private.avaliar_adimplencia_ind36(
    p_vinculo.indicado_aluno_id, v_comp, p_ref_data, p_uf, p_municipio
  );
  if not coalesce((v_adimp->>'elegivel')::boolean, false) then
    return false;
  end if;

  -- Regras específicas por programa
  v_primeira_paga := private.primeira_competencia_paga_ind36(p_vinculo.indicado_aluno_id, p_ref_data);

  if p_vinculo.tipo = 'indicacao_comum' then
    if v_primeira_paga is null then
      return false;
    end if;
    if v_comp < (v_primeira_paga + interval '1 month')::date then
      return false;
    end if;
  elsif p_vinculo.tipo = 'organizador_turma' then
    if v_primeira_paga is null or v_comp < v_primeira_paga then
      return false;
    end if;
    if not private.aluno_matriculado_turma_ind36(p_vinculo.indicado_aluno_id, p_vinculo.turma_id, p_ref_data) then
      return false;
    end if;
    if not private.aluno_matriculado_turma_ind36(p_vinculo.indicador_aluno_id, p_vinculo.turma_id, p_ref_data) then
      return false;
    end if;
    v_adimp_org := private.avaliar_adimplencia_ind36(
      p_vinculo.indicador_aluno_id, v_comp, p_ref_data, p_uf, p_municipio
    );
    if not coalesce((v_adimp_org->>'elegivel')::boolean, false) then
      return false;
    end if;
  end if;

  return true;
end
$$;

-- Remove assinatura antiga (9 args) para evitar sobrecarga ambígua
drop function if exists private.calcular_beneficio_competencia36(uuid, date, integer, integer, text, boolean, text, text, text);

-- Motor transacional de cálculo por competência (em centavos)
create or replace function private.calcular_beneficio_competencia36(
  p_aluno_id uuid,
  p_competencia date,
  p_base_centavos integer default null,
  p_ajuste_manual_centavos integer default null,
  p_arredondamento text default null,
  p_persistir boolean default false,
  p_origem text default 'motor_0036',
  p_motivo text default 'calculo_competencia',
  p_acao_key text default null,
  p_referencia_data date default null,
  p_uf text default null,
  p_municipio text default null,
  p_limpar_ajuste boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_plano_base private.planos_base_beneficios36;
  v_tem_plano_base boolean := false;
  v_params private.beneficios_competencia_params36;
  v_tem_params boolean := false;
  v_plano_pix private.planos_pix;
  v_tem_plano_pix boolean := false;
  v_mat private.matricula_link27;
  v_tem_mat boolean := false;
  v_mat_ben private.matricula_beneficios36;
  v_tem_mat_ben boolean := false;
  v_base integer := p_base_centavos;
  v_base_confiavel boolean := true;
  v_ajuste integer := p_ajuste_manual_centavos;
  v_base_ajustada integer;
  v_arred text;
  v_uf text;
  v_mun text;
  v_tem_recesso_julho boolean := false;
  v_reserva_pct integer := 20;
  v_reserva_opcional integer := null;
  v_legado_ambiguo boolean := false;
  v_fora_faixa_pix boolean := false;
  v_requer_conferencia_docente boolean := false;
  v_bloquear_pix boolean := false;
  v_recesso_julho boolean := false;
  v_qtd_comum integer := 0;
  v_qtd_org integer := 0;
  v_qtd_irmaos_elegiveis integer := 0;
  v_self_irmao_elegivel boolean := false;
  v_pct_comum integer := 0;
  v_pct_org integer := 0;
  v_pct_irmaos integer := 0;
  v_programa text := 'nenhum';
  v_pct integer := 0;
  v_desconto integer := 0;
  v_total integer := null;
  v_pix_emitido integer := null;
  v_divergencia_pix boolean := false;
  v_status text := 'calculada';
  v_antes private.beneficios_competencia;
  v_teve_antes boolean := false;
  v_aviso_id text := null;
  v_elegiveis jsonb;
  v_resultado jsonb;
  v_tem_vinculo_ativo boolean := false;
  v_bruto_json text;
begin
  if p_aluno_id is null or p_competencia is null or not isfinite(p_competencia) then
    raise exception 'PARAMETROS_INVALIDOS';
  end if;
  if p_base_centavos is not null and p_base_centavos <= 0 then
    raise exception 'BASE_INVALIDA';
  end if;

  -- Ordem consistente de locks: (1) advisory 36012027 -> (2) public.alunos
  if p_persistir then
    perform pg_advisory_xact_lock(36012027);
  end if;

  perform 1 from public.alunos where user_id = p_aluno_id for share;
  if not found then
    raise exception 'ALUNO_INEXISTENTE';
  end if;

  -- Carrega metadados de base contratada, parâmetros aprovados da competência, plano Pix e matrícula
  select * into v_plano_base from private.planos_base_beneficios36 where aluno_id = p_aluno_id;
  v_tem_plano_base := found;

  select * into v_params
  from private.beneficios_competencia_params36
  where aluno_id = p_aluno_id and competencia = v_comp;
  v_tem_params := found;

  v_uf := coalesce(
    nullif(upper(btrim(p_uf)), ''),
    case when v_tem_plano_base then v_plano_base.uf else null end,
    'MG'
  );
  v_mun := coalesce(
    nullif(lower(btrim(p_municipio)), ''),
    case when v_tem_plano_base then v_plano_base.municipio else null end,
    'congonhas'
  );

  v_arred := coalesce(
    nullif(btrim(p_arredondamento), ''),
    case when v_tem_params then v_params.arredondamento else null end,
    'nearest'
  );
  if v_arred not in ('nearest', 'floor', 'ceil') then
    raise exception 'ARREDONDAMENTO_INVALIDO';
  end if;

  select * into v_plano_pix from private.planos_pix where aluno_id = p_aluno_id;
  v_tem_plano_pix := found;

  select * into v_mat
  from private.matricula_link27 m
  where m.aluno = p_aluno_id
    and m.aceito is not null
    and m.situacao in ('paga', 'aguardando')
  order by m.aceito desc
  limit 1;
  v_tem_mat := found;

  if v_tem_mat then
    select * into v_mat_ben from private.matricula_beneficios36 where oferta = v_mat.oferta;
    v_tem_mat_ben := found;
  end if;

  -- Verifica se existe algum vínculo potencial para detectar risco de renovação líquida
  select exists (
    select 1
    from private.indicacoes_vinculos v
    where (v.indicador_aluno_id = p_aluno_id or (v.tipo = 'irmaos' and v.indicado_aluno_id = p_aluno_id))
      and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
      and v.competencia_inicial <= v_comp
      and (v.competencia_final is null or v.competencia_final > v_comp)
  ) into v_tem_vinculo_ativo;

  -- Resolve base bruta confiável (evita reaplicar desconto sobre renovação líquida)
  if p_base_centavos is not null then
    v_base := p_base_centavos;
    v_base_confiavel := true;
  elsif v_tem_params and v_params.base_centavos_override is not null then
    v_base := v_params.base_centavos_override;
    v_base_confiavel := true;
  elsif v_tem_plano_base then
    if v_plano_base.origem_base in ('legado_ambiguo', 'renovacao_liquida')
       or v_plano_base.base_confiavel = false
       or v_plano_base.valor_bruto_centavos is null then
      v_base := coalesce(
        v_plano_base.valor_bruto_centavos,
        case when v_tem_plano_pix then v_plano_pix.valor else null end,
        case when v_tem_mat then coalesce(v_mat.renovacao, v_mat.total) else null end
      );
      v_base_confiavel := false;
    else
      v_base := v_plano_base.valor_bruto_centavos;
      v_base_confiavel := true;
    end if;
  elsif v_tem_mat then
    v_bruto_json := case
      when jsonb_typeof(v_mat.calendario->'_beneficios36') = 'object'
        then v_mat.calendario->'_beneficios36'->>'valor_bruto_centavos'
      else null
    end;
    if v_tem_mat_ben and v_mat_ben.valor_bruto_centavos is not null then
      v_base := v_mat_ben.valor_bruto_centavos;
      v_base_confiavel := true;
    elsif v_bruto_json ~ '^[0-9]+$' and v_bruto_json::integer between 500 and 1000000 then
      v_base := v_bruto_json::integer;
      v_base_confiavel := true;
    elsif v_mat.modalidade like 'turma-%'
          and coalesce(v_mat.renovacao, v_mat.total) < 25000
          and v_tem_vinculo_ativo then
      v_base := coalesce(v_mat.renovacao, v_mat.total);
      v_base_confiavel := false;
    else
      v_base := coalesce(
        case when v_tem_plano_pix then v_plano_pix.valor else null end,
        v_mat.renovacao,
        v_mat.total
      );
      v_base_confiavel := (v_base is not null);
    end if;
  elsif v_tem_plano_pix then
    v_base := v_plano_pix.valor;
    v_base_confiavel := true;
  else
    v_base := null;
    v_base_confiavel := false;
  end if;

  if v_base is null or v_base <= 0 then
    v_base := null;
    v_base_confiavel := false;
  end if;

  -- Distingue explicitamente contratos com recesso de julho vs. legados sem recesso
  v_tem_recesso_julho := coalesce(
    case when v_tem_plano_base then v_plano_base.recesso_julho else null end,
    v_tem_mat
  );
  v_reserva_pct := coalesce(
    case when v_tem_plano_base then v_plano_base.reserva_julho_pct else null end,
    20
  );

  -- Verifica se já existe Pix mensal regular emitido (nunca toca avulsas nem altera valor emitido!)
  select m.valor_centavos
  into v_pix_emitido
  from public.mensalidades m
  where m.aluno_id = p_aluno_id
    and m.competencia = v_comp
    and m.descricao_avulsa is null
    and m.cancelada_em is null
    and m.estornado_em is null
  limit 1;

  -- Caso especial: Recesso contratual de julho (somente para contratos com recesso!)
  if extract(month from v_comp) = 7 and v_tem_recesso_julho then
    v_recesso_julho := true;
    v_bloquear_pix := true;
    v_status := 'recesso_preservado';
    v_programa := 'nenhum';
    v_pct := 0;
    v_desconto := 0;
    v_total := null;
    if v_base is not null and v_reserva_pct > 0 then
      v_reserva_opcional := private.arredondar_centavos_ind36(
        (v_base::numeric * v_reserva_pct::numeric) / 100.0,
        v_arred
      );
    end if;
    if v_pix_emitido is not null then
      v_divergencia_pix := true;
    end if;

    v_elegiveis := jsonb_build_object(
      'recesso_julho', true,
      'reserva_julho_pct', v_reserva_pct,
      'reserva_julho_opcional_centavos', v_reserva_opcional
    );

    v_resultado := jsonb_build_object(
      'alunoId', p_aluno_id,
      'competencia', to_char(v_comp, 'YYYY-MM'),
      'baseCentavos', v_base,
      'ajusteManualCentavos', null,
      'baseAjustadaCentavos', null,
      'programaAplicado', 'nenhum',
      'percentualAplicado', 0,
      'descontoCentavos', 0,
      'totalCentavos', null,
      'arredondamento', v_arred,
      'requerConferenciaLegado', false,
      'foraFaixaPix', false,
      'requerConferenciaDocente', false,
      'bloquearPix', true,
      'recessoJulho', true,
      'reservaJulhoOpcionalCentavos', v_reserva_opcional,
      'pixEmitidoCentavos', v_pix_emitido,
      'divergenciaPix', v_divergencia_pix,
      'statusCompetencia', 'recesso_preservado'
    );

    if p_persistir then
      select * into v_antes
      from private.beneficios_competencia
      where aluno_id = p_aluno_id and competencia = v_comp;
      v_teve_antes := found;

      insert into private.beneficios_competencia (
        aluno_id, competencia, base_centavos, ajuste_manual_centavos, base_ajustada_centavos,
        programa_aplicado, percentual_aplicado, desconto_centavos, total_centavos, arredondamento,
        requer_conferencia_legado, fora_faixa_pix, requer_conferencia_docente, bloquear_pix,
        recesso_julho, reserva_julho_opcional_centavos, pix_emitido_centavos, divergencia_pix,
        status_competencia, elegiveis_json, calculado_em, atualizado_em
      ) values (
        p_aluno_id, v_comp, v_base, null, null,
        'nenhum', 0, 0, null, v_arred,
        false, false, false, true,
        true, v_reserva_opcional, v_pix_emitido, v_divergencia_pix,
        'recesso_preservado', v_elegiveis, clock_timestamp(), clock_timestamp()
      )
      on conflict (aluno_id, competencia) do update set
        base_centavos = excluded.base_centavos,
        ajuste_manual_centavos = null,
        base_ajustada_centavos = null,
        programa_aplicado = 'nenhum',
        percentual_aplicado = 0,
        desconto_centavos = 0,
        total_centavos = null,
        arredondamento = excluded.arredondamento,
        requer_conferencia_legado = false,
        fora_faixa_pix = false,
        requer_conferencia_docente = false,
        bloquear_pix = true,
        recesso_julho = true,
        reserva_julho_opcional_centavos = excluded.reserva_julho_opcional_centavos,
        pix_emitido_centavos = excluded.pix_emitido_centavos,
        divergencia_pix = excluded.divergencia_pix,
        status_competencia = 'recesso_preservado',
        elegiveis_json = excluded.elegiveis_json,
        atualizado_em = clock_timestamp();

      insert into private.beneficios_historico (
        aluno_id, competencia, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
      ) values (
        p_aluno_id, v_comp, 'calcular_competencia',
        coalesce(nullif(btrim(p_origem), ''), 'motor_0036'),
        coalesce(nullif(btrim(p_motivo), ''), 'recesso_julho'),
        case when v_teve_antes then to_jsonb(v_antes) else null end,
        v_resultado, auth.uid(), nullif(btrim(coalesce(p_acao_key, '')), '')
      );

      v_aviso_id := private.gerar_aviso_anonimizado_ind36(
        p_aluno_id, v_comp, 'recesso_julho', 0, 0, 'recesso_julho'
      );
      v_resultado := v_resultado || jsonb_build_object('avisoId', v_aviso_id);
    end if;

    return v_resultado;
  end if;

  -- Resolve ajuste manual absoluto (lê parâmetros aprovados da competência + valores_pix; nunca zera quando nulo)
  if p_limpar_ajuste then
    v_ajuste := null;
  elsif v_ajuste is null then
    select coalesce(
      case when v_tem_params then v_params.ajuste_manual_centavos else null end,
      (select x.valor from private.valores_pix x where x.aluno_id = p_aluno_id and x.mes = v_comp)
    ) into v_ajuste;
  end if;
  if v_ajuste is not null and v_ajuste <= 0 then
    raise exception 'AJUSTE_MANUAL_INVALIDO';
  end if;

  -- Etapa 1 obrigatória: ajuste manual ANTES do desconto
  v_base_ajustada := case when v_base is not null then coalesce(v_ajuste, v_base) else null end;

  -- Verifica se existe legado ambíguo (direto ou simétrico na componente de irmãos)
  with recursive comp_ir(aluno_id) as (
    select p_aluno_id
    union
    select case when v.indicador_aluno_id = c.aluno_id then v.indicado_aluno_id else v.indicador_aluno_id end
    from comp_ir c
    join private.indicacoes_vinculos v
      on v.tipo = 'irmaos'
     and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
     and v.competencia_inicial <= v_comp
     and (v.competencia_final is null or v.competencia_final > v_comp)
     and (v.indicador_aluno_id = c.aluno_id or v.indicado_aluno_id = c.aluno_id)
  )
  select (
    exists (
      select 1
      from private.indicacoes_vinculos v
      where v.indicador_aluno_id = p_aluno_id
        and v.origem_legado_ambigua = true
        and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
        and v.competencia_inicial <= v_comp
        and (v.competencia_final is null or v.competencia_final > v_comp)
    )
    or exists (
      select 1
      from private.indicacoes_vinculos v
      where v.tipo = 'irmaos'
        and v.origem_legado_ambigua = true
        and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
        and v.competencia_inicial <= v_comp
        and (v.competencia_final is null or v.competencia_final > v_comp)
        and (v.indicador_aluno_id in (select aluno_id from comp_ir)
             or v.indicado_aluno_id in (select aluno_id from comp_ir))
    )
  ) into v_legado_ambiguo;

  -- Caso de base bruta não confiável / ausente -> conferência obrigatória, sem Pix!
  if not v_base_confiavel or v_base is null then
    v_programa := 'nenhum';
    v_pct := 0;
    v_desconto := 0;
    v_total := v_base_ajustada;
    v_requer_conferencia_docente := true;
    v_bloquear_pix := true;
    v_status := 'aguardando_conferencia_base';

  -- Caso de legado ambíguo -> conferência docente obrigatória, sem desconto automático e sem Pix!
  elsif v_legado_ambiguo then
    v_programa := 'nenhum';
    v_pct := 0;
    v_desconto := 0;
    v_total := v_base_ajustada;
    v_requer_conferencia_docente := true;
    v_bloquear_pix := true;
    v_status := 'aguardando_conferencia_legado';

  else
    -- 1) Indicação comum: 10% por indicado distinto elegível (1a quitada + próx. competência + adimplente), teto 50%
    select count(distinct v.indicado_aluno_id)::integer
    into v_qtd_comum
    from private.indicacoes_vinculos v
    where v.indicador_aluno_id = p_aluno_id
      and v.tipo = 'indicacao_comum'
      and private.vinculo_elegivel_ciclo_ind36(v, v_comp, p_referencia_data, v_uf, v_mun);

    -- 2) Organizador de turma: melhor contagem em uma mesma turma (organizador + indicados matriculados e adimplentes)
    select coalesce(max(t.qtd), 0)::integer
    into v_qtd_org
    from (
      select v.turma_id, count(distinct v.indicado_aluno_id) as qtd
      from private.indicacoes_vinculos v
      where v.indicador_aluno_id = p_aluno_id
        and v.tipo = 'organizador_turma'
        and private.vinculo_elegivel_ciclo_ind36(v, v_comp, p_referencia_data, v_uf, v_mun)
      group by v.turma_id
    ) t;

    -- 3) Irmãos simétrico (CTE recursiva em grafo não-direcionado)
    with recursive comp_irmaos(aluno_id) as (
      select p_aluno_id
      union
      select case when v.indicador_aluno_id = c.aluno_id then v.indicado_aluno_id else v.indicador_aluno_id end
      from comp_irmaos c
      join private.indicacoes_vinculos v
        on v.tipo = 'irmaos'
       and v.status in ('ativa', 'em_tolerancia', 'perda_confirmada')
       and v.competencia_inicial <= v_comp
       and (v.competencia_final is null or v.competencia_final > v_comp)
       and (v.indicador_aluno_id = c.aluno_id or v.indicado_aluno_id = c.aluno_id)
       and (
         v.perda_confirmada_ciclo is null
         or v.perda_confirmada_ciclo <> v_comp
       )
       and not (
         v.perda_confirmada_ciclo is not null
         and v_comp > v.perda_confirmada_ciclo
         and not v.reativar_subsequente
       )
    ), elegiveis_irmaos as (
      select c.aluno_id
      from comp_irmaos c
      join public.alunos a on a.user_id = c.aluno_id and a.ativo = true
      where coalesce(
        (private.avaliar_adimplencia_ind36(c.aluno_id, v_comp, p_referencia_data, v_uf, v_mun)->>'elegivel')::boolean,
        false
      )
      and (
        private.primeira_competencia_paga_ind36(c.aluno_id, p_referencia_data) is not null
        or exists (
          select 1 from private.planos_pix px
          where px.aluno_id = c.aluno_id and px.ativo = true and px.inicio <= v_comp
        )
        or exists (
          select 1 from private.matricula_link27 ml
          where ml.aluno = c.aluno_id and ml.situacao = 'paga'
            and date_trunc('month', ml.inicio)::date <= v_comp
        )
      )
      -- Se algum vínculo de irmãos com perda confirmada sem regularização recair diretamente sobre c.aluno_id
      and not exists (
        select 1
        from private.indicacoes_vinculos vp
        where vp.tipo = 'irmaos'
          and vp.indicado_aluno_id = c.aluno_id
          and vp.status = 'perda_confirmada'
          and vp.competencia_inicial <= v_comp
          and (vp.competencia_final is null or vp.competencia_final > v_comp)
          and (
            vp.perda_confirmada_ciclo = v_comp
            or (
              vp.regularizado_em is null
              and not exists (
                select 1 from public.mensalidades mp
                where mp.aluno_id = c.aluno_id
                  and mp.competencia >= coalesce(vp.perda_origem_competencia, (coalesce(vp.perda_confirmada_ciclo, v_comp) - interval '1 month')::date)
                  and mp.competencia < v_comp
                  and mp.descricao_avulsa is null
                  and mp.pago_em is not null and mp.estornado_em is null and mp.cancelada_em is null
                  and (p_referencia_data is null or (mp.pago_em at time zone 'America/Sao_Paulo')::date <= p_referencia_data)
              )
            )
          )
      )
    )
    select
      count(*)::integer,
      coalesce(bool_or(aluno_id = p_aluno_id), false)
    into v_qtd_irmaos_elegiveis, v_self_irmao_elegivel
    from elegiveis_irmaos;

    if not v_self_irmao_elegivel or v_qtd_irmaos_elegiveis < 2 then
      v_qtd_irmaos_elegiveis := 0;
    end if;

    v_pct_comum := least(50, v_qtd_comum * 10);
    v_pct_org := case
      when v_qtd_org >= 4 then 15
      when v_qtd_org = 3 then 10
      when v_qtd_org = 2 then 5
      else 0
    end;
    v_pct_irmaos := case
      when v_qtd_irmaos_elegiveis >= 3 then 10
      when v_qtd_irmaos_elegiveis = 2 then 5
      else 0
    end;

    -- Somente o MAIOR benefício elegível; desempate: indicacao_comum > organizador_turma > irmaos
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

    -- Faixa Pix (500–1000000 centavos): NUNCA arredondar para o piso! Exigir conferência sem Pix.
    if v_total < 500 or v_total > 1000000 then
      v_fora_faixa_pix := true;
      v_requer_conferencia_docente := true;
      v_bloquear_pix := true;
      v_status := 'aguardando_conferencia_valor';
    end if;
  end if;

  -- Preserva Pix mensal já emitido (sinaliza divergência sem alterar mensalidades)
  if v_pix_emitido is not null then
    if v_total is null or v_pix_emitido <> v_total then
      v_divergencia_pix := true;
      v_status := 'divergencia_pix';
    elsif not v_bloquear_pix then
      v_status := 'congelada_pix';
    end if;
  end if;

  v_elegiveis := jsonb_build_object(
    'indicacao_comum', v_qtd_comum,
    'organizador_turma_max', v_qtd_org,
    'irmaos_elegiveis', v_qtd_irmaos_elegiveis,
    'irmaos_vinculados', greatest(0, v_qtd_irmaos_elegiveis - 1),
    'base_confiavel', v_base_confiavel,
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
    'foraFaixaPix', v_fora_faixa_pix,
    'requerConferenciaDocente', v_requer_conferencia_docente,
    'bloquearPix', v_bloquear_pix,
    'recessoJulho', false,
    'reservaJulhoOpcionalCentavos', null,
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
      requer_conferencia_legado, fora_faixa_pix, requer_conferencia_docente, bloquear_pix,
      recesso_julho, reserva_julho_opcional_centavos, pix_emitido_centavos, divergencia_pix,
      status_competencia, elegiveis_json, calculado_em, atualizado_em
    ) values (
      p_aluno_id, v_comp, v_base, v_ajuste, v_base_ajustada,
      v_programa, v_pct, v_desconto, v_total, v_arred,
      v_legado_ambiguo, v_fora_faixa_pix, v_requer_conferencia_docente, v_bloquear_pix,
      false, null, v_pix_emitido, v_divergencia_pix,
      v_status, v_elegiveis, clock_timestamp(), clock_timestamp()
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
      fora_faixa_pix = excluded.fora_faixa_pix,
      requer_conferencia_docente = excluded.requer_conferencia_docente,
      bloquear_pix = excluded.bloquear_pix,
      recesso_julho = excluded.recesso_julho,
      reserva_julho_opcional_centavos = excluded.reserva_julho_opcional_centavos,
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

    if v_requer_conferencia_docente then
      v_aviso_id := private.gerar_aviso_anonimizado_ind36(
        p_aluno_id, v_comp, 'conferencia_docente',
        case when v_teve_antes then v_antes.percentual_aplicado else 0 end,
        v_pct, 'conferencia_docente'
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
        end
      );
    end if;

    v_resultado := v_resultado || jsonb_build_object('avisoId', v_aviso_id);
  end if;

  return v_resultado;
end
$$;

-- Reconciliação de vínculos após evento financeiro ou varredura de competência
create or replace function private.reconciliar_vinculos_aluno_ind36(
  p_aluno_id uuid,
  p_comp date,
  p_ref_data date,
  p_uf text default null,
  p_municipio text default null,
  p_motivo text default 'reconciliacao_financeira',
  p_acao_key text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp date := date_trunc('month', p_comp)::date;
  v_v private.indicacoes_vinculos;
  v_adimp jsonb;
  v_adimp_status text;
  v_origem_comp date;
  v_reg_sub boolean;
  v_primeira_paga date;
  v_novo_status text;
  v_nova_perda_ciclo date;
  v_nova_perda_orig date;
  v_novo_reg_em timestamptz;
  v_novo_reg_comp date;
  v_nova_comp_final date;
  v_alterados integer := 0;
  v_antes jsonb;
  v_uf text;
  v_mun text;
begin
  select
    coalesce(nullif(upper(btrim(p_uf)), ''), pb.uf, 'MG'),
    coalesce(nullif(lower(btrim(p_municipio)), ''), pb.municipio, 'congonhas')
  into v_uf, v_mun
  from (select 1) _
  left join private.planos_base_beneficios36 pb on pb.aluno_id = p_aluno_id;

  v_primeira_paga := private.primeira_competencia_paga_ind36(p_aluno_id, p_ref_data);
  v_adimp := private.avaliar_adimplencia_ind36(p_aluno_id, v_comp, p_ref_data, v_uf, v_mun);
  v_adimp_status := v_adimp->>'status';
  v_origem_comp := (v_adimp->>'origemCompetencia')::date;
  v_reg_sub := coalesce((v_adimp->>'regularizadoSubsequente')::boolean, false);

  for v_v in
    select *
    from private.indicacoes_vinculos
    where indicado_aluno_id = p_aluno_id
      and status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada')
    order by id
    for update
  loop
    v_antes := to_jsonb(v_v);
    v_novo_status := v_v.status;
    v_nova_perda_ciclo := v_v.perda_confirmada_ciclo;
    v_nova_perda_orig := v_v.perda_origem_competencia;
    v_novo_reg_em := v_v.regularizado_em;
    v_novo_reg_comp := v_v.regularizado_competencia;
    v_nova_comp_final := v_v.competencia_final;

    if v_v.status = 'aguardando_primeiro_pagamento' then
      if v_primeira_paga is not null then
        v_novo_status := 'ativa';
      else
        continue;
      end if;
    end if;

    if v_adimp_status in ('inativo', 'cancelada') then
      v_novo_status := 'cancelada';
      v_nova_comp_final := coalesce(v_nova_comp_final, greatest(v_v.competencia_inicial, v_comp));
    elsif v_adimp_status = 'perda_confirmada' then
      v_novo_status := 'perda_confirmada';
      if v_origem_comp is not null then
        if v_nova_perda_ciclo is null or v_nova_perda_ciclo < v_comp then
          v_nova_perda_ciclo := least(v_comp, (v_origem_comp + interval '1 month')::date);
          v_nova_perda_orig := v_origem_comp;
        end if;
      elsif v_nova_perda_ciclo is null then
        v_nova_perda_ciclo := v_comp;
        v_nova_perda_orig := (v_comp - interval '1 month')::date;
      end if;

      if v_reg_sub then
        v_novo_reg_em := coalesce(v_novo_reg_em, p_ref_data::timestamptz);
        v_novo_reg_comp := coalesce(v_novo_reg_comp, (v_nova_perda_ciclo + interval '1 month')::date);
      end if;
    elsif v_adimp_status = 'em_tolerancia' then
      if v_v.status <> 'perda_confirmada' then
        v_novo_status := 'em_tolerancia';
      end if;
    elsif v_adimp_status = 'adimplente' then
      if v_v.status = 'em_tolerancia' then
        v_novo_status := 'ativa';
      elsif v_v.status = 'perda_confirmada' and v_v.perda_confirmada_ciclo is not null and v_comp > v_v.perda_confirmada_ciclo then
        -- Só reativa se houver prova real de quitação/regularização
        if v_v.regularizado_em is not null
           or exists (
             select 1 from public.mensalidades m
             where m.aluno_id = p_aluno_id
               and m.competencia >= coalesce(v_v.perda_origem_competencia, (v_v.perda_confirmada_ciclo - interval '1 month')::date)
               and m.competencia < v_comp
               and m.descricao_avulsa is null
               and m.pago_em is not null and m.estornado_em is null and m.cancelada_em is null
               and (m.pago_em at time zone 'America/Sao_Paulo')::date <= p_ref_data
           )
           or exists (
             select 1 from private.indicacoes_eventos_financeiros e
             where e.aluno_id = p_aluno_id
               and e.tipo = 'REGULARIZADO'
               and (e.vinculo_id is null or e.vinculo_id = v_v.id)
               and (e.competencia is null or e.competencia >= coalesce(v_v.perda_origem_competencia, (v_v.perda_confirmada_ciclo - interval '1 month')::date))
               and e.data_efetiva <= p_ref_data
               and not exists (
                 select 1 from private.indicacoes_eventos_financeiros e2
                 where e2.aluno_id = p_aluno_id
                   and e2.tipo in ('ESTORNO_CONFIRMADO', 'CANCELADO')
                   and (e2.competencia is null or e.competencia is null or e2.competencia = e.competencia)
                   and e2.data_efetiva >= e.data_efetiva
                   and e2.data_efetiva <= p_ref_data
               )
           ) then
          v_novo_status := 'ativa';
          v_novo_reg_em := coalesce(v_novo_reg_em, p_ref_data::timestamptz);
          v_novo_reg_comp := coalesce(v_novo_reg_comp, (v_v.perda_confirmada_ciclo + interval '1 month')::date);
        end if;
      end if;
    end if;

    if v_novo_status is distinct from v_v.status
       or v_nova_perda_ciclo is distinct from v_v.perda_confirmada_ciclo
       or v_nova_perda_orig is distinct from v_v.perda_origem_competencia
       or v_novo_reg_em is distinct from v_v.regularizado_em
       or v_novo_reg_comp is distinct from v_v.regularizado_competencia
       or v_nova_comp_final is distinct from v_v.competencia_final then
      update private.indicacoes_vinculos
      set status = v_novo_status,
          perda_confirmada_ciclo = v_nova_perda_ciclo,
          perda_origem_competencia = v_nova_perda_orig,
          regularizado_em = v_novo_reg_em,
          regularizado_competencia = v_novo_reg_comp,
          competencia_final = v_nova_comp_final,
          versao = versao + 1,
          atualizado_em = clock_timestamp()
      where id = v_v.id
      returning * into v_v;

      insert into private.beneficios_historico (
        aluno_id, vinculo_id, competencia, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
      ) values (
        v_v.indicador_aluno_id, v_v.id, v_comp, 'reconciliar_vinculo',
        'motor_adimplencia_0036', coalesce(nullif(btrim(p_motivo), ''), 'reconciliacao_financeira'),
        v_antes, to_jsonb(v_v), auth.uid(), nullif(btrim(coalesce(p_acao_key, '')), '')
      );

      v_alterados := v_alterados + 1;
    end if;
  end loop;

  return v_alterados;
end
$$;

revoke all on function
  private.hash_ind36(text),
  private.arredondar_centavos_ind36(numeric, text),
  private.proximo_dia_util_ind36(date, text, text),
  private.gerar_aviso_anonimizado_ind36(uuid, date, text, integer, integer, text, text),
  private.primeira_competencia_paga_ind36(uuid, date),
  private.aluno_matriculado_turma_ind36(uuid, text, date),
  private.avaliar_adimplencia_ind36(uuid, date, date, text, text),
  private.vinculo_elegivel_ciclo_ind36(private.indicacoes_vinculos, date, date, text, text),
  private.calcular_beneficio_competencia36(uuid, date, integer, integer, text, boolean, text, text, text, date, text, text, boolean),
  private.reconciliar_vinculos_aluno_ind36(uuid, date, date, text, text, text, text)
from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Integração atômica com private.reservar_pix, matricula_link27,
--    reservas_julho36, direito_link27 e agenda_link27
-- ---------------------------------------------------------------------------

-- 3.1 Emissão mensal atômica com cálculo, conferência e bloqueio de recesso/faixa Pix
create or replace function private.reservar_pix(hoje date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  p private.planos_pix;
  m date;
  d date;
  f uuid;
  v_calc jsonb;
  v_valor integer;
  v_status text;
  v_bloquear boolean;
  v_acesso_ate timestamptz;
  v_uf text;
  v_mun text;
begin
  -- Ordem consistente de locks: (1) advisory 36012027 -> (2) alunos -> (3) planos_pix
  perform pg_advisory_xact_lock(36012027);

  for p in
    select t.*
    from private.planos_pix t
    join public.alunos a on a.user_id = t.aluno_id
    where t.ativo and a.ativo and a.cobranca_automatica
    order by a.user_id
    for update of a, t
  loop
    select
      coalesce(pb.uf, 'MG'),
      coalesce(pb.municipio, 'congonhas')
    into v_uf, v_mun
    from (select 1) _
    left join private.planos_base_beneficios36 pb on pb.aluno_id = p.aluno_id;

    foreach m in array array[
      date_trunc('month', hoje)::date,
      (date_trunc('month', hoje) + interval '1 month')::date
    ]
    loop
      d := private.vencimento_pix(m, p.dia);
      if m < p.inicio or hoje < d - 5 then
        continue;
      end if;

      -- Preserva cobrança mensal regular já emitida (replay idempotente; nunca altera valor nem toca avulsas)
      if exists (
        select 1
        from public.mensalidades x
        where x.aluno_id = p.aluno_id
          and x.competencia = m
          and x.descricao_avulsa is null
          and x.cancelada_em is null
          and x.estornado_em is null
      ) then
        continue;
      end if;

      v_calc := private.calcular_beneficio_competencia36(
        p.aluno_id, m, null, null, null, true,
        'reservar_pix', 'emissao_automatica_pix', null, hoje, v_uf, v_mun
      );

      v_status := coalesce(v_calc->>'statusCompetencia', '');
      v_bloquear := coalesce((v_calc->>'bloquearPix')::boolean, false);
      v_valor := (v_calc->>'totalCentavos')::integer;

      if v_bloquear
         or v_status in (
           'recesso_preservado',
           'aguardando_conferencia_legado',
           'aguardando_conferencia_valor',
           'aguardando_conferencia_base'
         )
         or v_valor is null
         or v_valor not between 500 and 1000000 then
        continue;
      end if;

      v_acesso_ate := (private.vencimento_pix((m + interval '1 month')::date, p.dia) + 3)::timestamp
        at time zone 'America/Sao_Paulo';

      f := null;
      insert into public.mensalidades (
        aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id
      ) values (
        p.aluno_id, m, v_valor, d, v_acesso_ate, p.cliente
      )
      on conflict (aluno_id, competencia) do nothing
      returning id into f;

      if f is not null then
        insert into private.fila_pix (fatura) values (f);
        if p.cliente is null then
          insert into private.links_pix (fatura) values (f);
          update public.mensalidades
          set fatura_url = 'https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#' || l.token
          from private.links_pix l
          where l.fatura = f and id = f;
        end if;

        update private.beneficios_competencia
        set pix_emitido_centavos = v_valor,
            divergencia_pix = false,
            status_competencia = 'congelada_pix',
            atualizado_em = clock_timestamp()
        where aluno_id = p.aluno_id and competencia = m;
      else
        -- Ex.: agenda_link27 descartou agosto por retorno_agosto_confirmado = false
        update private.beneficios_competencia
        set status_competencia = 'aguardando_retorno_agosto',
            bloquear_pix = true,
            atualizado_em = clock_timestamp()
        where aluno_id = p.aluno_id and competencia = m;
      end if;
    end loop;
  end loop;
end
$$;

revoke all on function private.reservar_pix(date) from public, anon, authenticated;

-- 3.2 Trigger real de integração com private.matricula_link27 (0034/0035)
create or replace function private.sincronizar_matricula27_beneficios36()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fila private.fila27;
  v_b36 jsonb;
  v_mb private.matricula_beneficios36;
  v_valor_tabela integer;
  v_valor_bruto integer;
  v_ajuste_manual integer;
  v_base_confiavel boolean;
  v_origem_base text;
  v_comp_inicio date;
  v_comp_prox date;
  v_ind_id uuid;
  v_org_id uuid;
  v_irmao_txt text;
  v_irmao_id uuid;
  v_turma text;
  v_benef jsonb;
  v_vinculo_id uuid;
begin
  select * into v_fila from private.fila27 where id = new.pedido;
  v_b36 := case
    when jsonb_typeof(new.calendario->'_beneficios36') = 'object' then new.calendario->'_beneficios36'
    else '{}'::jsonb
  end;

  -- Contrato 2027 (termo27.mjs + agenda_link27) exige recesso obrigatório em julho
  if v_b36 ? 'recesso_julho' and (v_b36->>'recesso_julho')::boolean = false then
    raise exception 'RECESSO_OBRIGATORIO_CONTRATO27';
  end if;

  v_turma := coalesce(nullif(btrim(v_b36->>'turma_id'), ''), v_fila.escolhido);

  v_valor_tabela := case
    when (v_b36->>'valor_bruto_centavos') ~ '^[0-9]+$'
         and (v_b36->>'valor_bruto_centavos')::integer between 500 and 1000000
      then (v_b36->>'valor_bruto_centavos')::integer
    when new.modalidade like 'turma-%' and coalesce(new.renovacao, new.total) = 25000
      then 25000
    else null
  end;

  v_ajuste_manual := case
    when (v_b36->>'ajuste_manual_centavos') ~ '^[0-9]+$'
         and (v_b36->>'ajuste_manual_centavos')::integer between 500 and 1000000
      then (v_b36->>'ajuste_manual_centavos')::integer
    else null
  end;

  if tg_op = 'INSERT' then
    insert into private.matricula_beneficios36 (
      oferta, pedido, aluno_id, modalidade, turma_id,
      valor_bruto_centavos, ajuste_manual_centavos,
      valor_primeiro_mes_centavos, valor_renovacao_bruto_centavos,
      recesso_julho, beneficios_declarados
    ) values (
      new.oferta, new.pedido, new.aluno, new.modalidade, v_turma,
      v_valor_tabela, v_ajuste_manual,
      new.total, coalesce(new.renovacao, v_valor_tabela),
      true,
      v_b36
    )
    on conflict (oferta) do update set
      turma_id = coalesce(excluded.turma_id, private.matricula_beneficios36.turma_id),
      valor_bruto_centavos = coalesce(excluded.valor_bruto_centavos, private.matricula_beneficios36.valor_bruto_centavos),
      ajuste_manual_centavos = coalesce(excluded.ajuste_manual_centavos, private.matricula_beneficios36.ajuste_manual_centavos),
      recesso_julho = true,
      beneficios_declarados = case
        when private.matricula_beneficios36.beneficios_declarados = '{}'::jsonb
          then excluded.beneficios_declarados
        else private.matricula_beneficios36.beneficios_declarados
      end;
  end if;

  if new.situacao = 'paga' and (tg_op = 'INSERT' or old.situacao is distinct from 'paga') then
    select * into v_mb from private.matricula_beneficios36 where oferta = new.oferta;
    v_turma := coalesce(v_mb.turma_id, v_turma);
    v_benef := coalesce(v_mb.beneficios_declarados, v_b36, '{}'::jsonb);
    v_valor_tabela := coalesce(
      v_mb.valor_bruto_centavos,
      v_valor_tabela,
      case when new.modalidade like 'turma-%' then 25000 else null end
    );

    if new.renovacao is null then
      -- Sem renovação explícita: não há recorrência automática
      v_valor_bruto := coalesce(v_valor_tabela, new.total);
      v_base_confiavel := (v_valor_bruto is not null and coalesce((v_benef->>'percentual_aplicado')::integer, 0) = 0);
      v_origem_base := case when v_base_confiavel then 'matricula27_tabela' else 'renovacao_liquida' end;
    else
      -- Renovação explícita: diferenciar valor recorrente negociado de renovação já descontada/ambígua
      if coalesce((v_benef->>'desconto_liquido_em_renovacao')::boolean, false) = true
         or (
           coalesce((v_benef->>'percentual_aplicado')::integer, 0) > 0
           and new.renovacao < coalesce(v_valor_tabela, new.renovacao + 1)
           and coalesce((v_benef->>'renovacao_bruta_confirmada')::boolean, false) = false
         )
         or (
           v_benef = '{}'::jsonb
           and new.modalidade like 'turma-%'
           and new.renovacao < 25000
         ) then
        v_valor_bruto := null;
        v_base_confiavel := false;
        v_origem_base := 'renovacao_liquida';
      else
        v_valor_bruto := new.renovacao;
        v_base_confiavel := true;
        v_origem_base := 'matricula27_renovacao';
      end if;
    end if;

    insert into private.planos_base_beneficios36 (
      aluno_id, valor_bruto_centavos, base_confiavel, origem_base,
      recesso_julho, reserva_julho_pct, retorno_agosto_confirmado,
      modalidade, turma_id, matricula_oferta_id, atualizado_em
    ) values (
      new.aluno, v_valor_bruto, v_base_confiavel, v_origem_base,
      true, 20,
      (new.inicio >= date '2027-08-01'),
      new.modalidade, v_turma, new.oferta, clock_timestamp()
    )
    on conflict (aluno_id) do update set
      valor_bruto_centavos = case
        when private.planos_base_beneficios36.origem_base = 'docente_confirmada'
             and private.planos_base_beneficios36.base_confiavel = true
          then private.planos_base_beneficios36.valor_bruto_centavos
        else excluded.valor_bruto_centavos
      end,
      base_confiavel = case
        when private.planos_base_beneficios36.origem_base = 'docente_confirmada'
             and private.planos_base_beneficios36.base_confiavel = true
          then true
        else excluded.base_confiavel
      end,
      origem_base = case
        when private.planos_base_beneficios36.origem_base = 'docente_confirmada'
             and private.planos_base_beneficios36.base_confiavel = true
          then private.planos_base_beneficios36.origem_base
        else excluded.origem_base
      end,
      recesso_julho = excluded.recesso_julho,
      retorno_agosto_confirmado = private.planos_base_beneficios36.retorno_agosto_confirmado or excluded.retorno_agosto_confirmado,
      modalidade = excluded.modalidade,
      turma_id = coalesce(excluded.turma_id, private.planos_base_beneficios36.turma_id),
      matricula_oferta_id = excluded.matricula_oferta_id,
      atualizado_em = clock_timestamp();

    v_comp_inicio := date_trunc('month', new.inicio)::date;
    v_comp_prox := (v_comp_inicio + interval '1 month')::date;

    -- Indicação comum: ativa somente a partir da PRÓXIMA competência
    if (v_benef->>'indicador_aluno_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_ind_id := (v_benef->>'indicador_aluno_id')::uuid;
      if v_ind_id <> new.aluno and exists (select 1 from public.alunos where user_id = v_ind_id and ativo) then
        begin
          insert into private.indicacoes_vinculos (
            tipo, indicador_aluno_id, indicado_aluno_id, turma_id, matricula_oferta_id,
            status, motivo, competencia_inicial, criado_por
          ) values (
            'indicacao_comum', v_ind_id, new.aluno, v_turma, new.oferta,
            'ativa', 'Ativado automaticamente pela 1a mensalidade paga da matricula27',
            v_comp_prox, new.professor
          )
          returning id into v_vinculo_id;

          insert into private.beneficios_historico (
            aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id
          ) values (
            v_ind_id, v_vinculo_id, v_comp_prox, 'ativar_vinculo_matricula27',
            'trigger_matricula27', 'Indicacao comum ativada apos pagamento da 1a mensalidade',
            jsonb_build_object('oferta', new.oferta, 'tipo', 'indicacao_comum', 'competencia_inicial', v_comp_prox),
            new.professor
          );
        exception when unique_violation then
          null;
        end;
      end if;
    end if;

    -- Organizador de turma: ativa na mesma turma
    if (v_benef->>'organizador_aluno_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       and v_turma is not null then
      v_org_id := (v_benef->>'organizador_aluno_id')::uuid;
      if v_org_id <> new.aluno and exists (select 1 from public.alunos where user_id = v_org_id and ativo) then
        begin
          insert into private.indicacoes_vinculos (
            tipo, indicador_aluno_id, indicado_aluno_id, turma_id, matricula_oferta_id,
            status, motivo, competencia_inicial, criado_por
          ) values (
            'organizador_turma', v_org_id, new.aluno, v_turma, new.oferta,
            'ativa', 'Ativado automaticamente por matricula27 confirmada na turma ' || v_turma,
            v_comp_inicio, new.professor
          )
          returning id into v_vinculo_id;

          insert into private.beneficios_historico (
            aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id
          ) values (
            v_org_id, v_vinculo_id, v_comp_inicio, 'ativar_vinculo_matricula27',
            'trigger_matricula27', 'Organizador de turma ativado apos pagamento da 1a mensalidade',
            jsonb_build_object('oferta', new.oferta, 'tipo', 'organizador_turma', 'turma_id', v_turma),
            new.professor
          );
        exception when unique_violation then
          null;
        end;
      end if;
    end if;

    -- Irmãos: ativa pares simétricos por UUID
    if jsonb_typeof(v_benef->'irmaos_ids') = 'array' then
      for v_irmao_txt in select jsonb_array_elements_text(v_benef->'irmaos_ids')
      loop
        if v_irmao_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          v_irmao_id := v_irmao_txt::uuid;
          if v_irmao_id <> new.aluno and exists (select 1 from public.alunos where user_id = v_irmao_id and ativo) then
            begin
              insert into private.indicacoes_vinculos (
                tipo, indicador_aluno_id, indicado_aluno_id, matricula_oferta_id,
                status, motivo, competencia_inicial, criado_por
              ) values (
                'irmaos', v_irmao_id, new.aluno, new.oferta,
                'ativa', 'Vinculo de irmaos ativado pela matricula27 confirmada',
                v_comp_inicio, new.professor
              )
              returning id into v_vinculo_id;

              insert into private.beneficios_historico (
                aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id
              ) values (
                v_irmao_id, v_vinculo_id, v_comp_inicio, 'ativar_vinculo_matricula27',
                'trigger_matricula27', 'Vinculo de irmaos ativado apos pagamento da 1a mensalidade',
                jsonb_build_object('oferta', new.oferta, 'tipo', 'irmaos'),
                new.professor
              );
            exception when unique_violation then
              null;
            end;
          end if;
        end if;
      end loop;
    end if;

    update private.matricula_beneficios36
    set vinculos_ativados_em = clock_timestamp()
    where oferta = new.oferta;

  elsif new.situacao = 'estornada' and old.situacao is distinct from 'estornada' then
    with cancelados as (
      update private.indicacoes_vinculos
      set status = 'cancelada',
          competencia_final = coalesce(competencia_final, greatest(competencia_inicial, date_trunc('month', new.inicio)::date)),
          motivo = 'Cancelado automaticamente por estorno da matricula27',
          versao = versao + 1,
          atualizado_em = clock_timestamp()
      where matricula_oferta_id = new.oferta
        and status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia')
      returning id, indicador_aluno_id, competencia_inicial
    )
    insert into private.beneficios_historico (
      aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id
    )
    select c.indicador_aluno_id, c.id, c.competencia_inicial,
           'cancelar_vinculo_estorno_matricula27', 'trigger_matricula27',
           'Vinculo cancelado por estorno da 1a mensalidade da matricula27',
           jsonb_build_object('oferta', new.oferta, 'status', 'cancelada'),
           new.professor
    from cancelados c;
  end if;

  return new;
end
$$;

revoke all on function private.sincronizar_matricula27_beneficios36()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_matricula27_beneficios36 on private.matricula_link27;
create trigger trg_matricula27_beneficios36
  after insert or update of situacao on private.matricula_link27
  for each row execute function private.sincronizar_matricula27_beneficios36();

-- 3.3 Trigger de sincronização de pagamento/estorno/cancelamento da reserva opcional de julho
create or replace function private.atualizar_reserva_julho36()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_novo_status text;
begin
  if new.estornado_em is not null then
    v_novo_status := 'estornada';
  elsif new.cancelada_em is not null then
    v_novo_status := 'cancelada';
  elsif new.pago_em is not null then
    v_novo_status := 'paga';
  else
    return new;
  end if;

  update private.reservas_julho36
  set status = v_novo_status
  where fatura_id = new.id
    and status is distinct from v_novo_status;

  return new;
end
$$;

revoke all on function private.atualizar_reserva_julho36()
  from public, anon, authenticated, service_role;

drop trigger if exists trg_reserva_julho36_pagamento on public.mensalidades;
create trigger trg_reserva_julho36_pagamento
  after update of pago_em, estornado_em, cancelada_em on public.mensalidades
  for each row
  when (new.descricao_avulsa is not null)
  execute function private.atualizar_reserva_julho36();

-- 3.4 Atualização aditiva de private.direito_link27() para preservar acesso durante julho
--     quando houver reserva opcional paga, mantendo somente_enviados = (modalidade <> 'individual')
create or replace function private.direito_link27()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ultima as (
    select m.*, a.ativo, a.cobranca_automatica, f.estado, f.oferta_id
    from private.matricula_link27 m
    join public.alunos a on a.user_id = m.aluno
    join private.fila27 f on f.id = m.pedido
    where m.aluno = auth.uid() and m.aceito is not null
    order by m.aceito desc
    limit 1
  ), direito as (
    select u.*,
      case when extract(month from u.inicio) = 6
           then timestamptz '2027-07-01 00:00:00-03'
           else (u.proxima + 3)::timestamp at time zone 'America/Sao_Paulo'
      end as limite,
      exists (
        select 1 from private.liberacoes l
        where l.aluno_id = u.aluno
          and (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date)
      ) as manual,
      (
        select max(b.acesso_ate)
        from public.mensalidades b
        where b.aluno_id = u.aluno
          and b.competencia > date_trunc('month', u.inicio)::date
          and b.pago_em is not null
          and b.estornado_em is null
          and b.cancelada_em is null
      ) as pago_ate,
      (
        select max(r.preserva_acesso_ate)
        from private.reservas_julho36 r
        join public.mensalidades rf on rf.id = r.fatura_id
        where r.aluno_id = u.aluno
          and r.status = 'paga'
          and rf.pago_em is not null
          and rf.estornado_em is null
          and rf.cancelada_em is null
          and r.preserva_acesso_ate > statement_timestamp()
      ) as reserva_ate
    from ultima u
  )
  select jsonb_build_object(
    'habilitada', true,
    'tem_faturas', true,
    'somente_enviados', modalidade <> 'individual',
    'acesso_ate', case when manual then null else greatest(limite, pago_ate, reserva_ate) end,
    'acesso_valido', coalesce(
      ativo and (
        manual or (
          situacao = 'paga'
          and estado = 'confirmado'
          and oferta_id = oferta
          and greatest(limite, pago_ate, reserva_ate) > statement_timestamp()
        )
      ),
      false
    )
  )
  from direito
$$;

revoke all on function private.direito_link27() from public, anon, authenticated;

-- 3.5 Atualização aditiva de private.agenda_link27():
--     preserva bloqueio de julho e só permite retomada a partir de agosto para contratos
--     do 1o semestre quando retorno_agosto_confirmado = true
create or replace function private.agenda_link27()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  m private.matricula_link27;
  data_util date;
  seguinte date;
  v_retorno_agosto boolean := false;
begin
  select x.* into m
  from private.matricula_link27 x
  join public.mensalidades b on b.id = x.fatura
  join private.planos_pix p on p.aluno_id = x.aluno and p.cliente = b.asaas_cliente_id
   and p.inicio = date_trunc('month', x.proxima)::date
  where x.aluno = new.aluno_id and x.renovacao is not null and x.aceito is not null
  order by x.aceito desc
  limit 1;
  if not found then return new; end if;

  if m.situacao <> 'paga'
     or not exists (select from private.fila27 where oferta_id = m.oferta and estado = 'confirmado')
     or extract(month from new.competencia) = 7
     or new.competencia > date '2027-12-01' then
    return null;
  end if;

  if m.inicio < date '2027-07-01' and new.competencia >= date '2027-07-01' then
    select coalesce(pb.retorno_agosto_confirmado, false)
    into v_retorno_agosto
    from private.planos_base_beneficios36 pb
    where pb.aluno_id = new.aluno_id;

    if not coalesce(v_retorno_agosto, false) or new.competencia < date '2027-08-01' then
      return null;
    end if;
  end if;

  data_util := (m.calendario->>to_char(new.competencia, 'YYYY-MM'))::date;
  seguinte := (m.calendario->>to_char(new.competencia + interval '1 month', 'YYYY-MM'))::date;
  if data_util between new.vencimento and new.vencimento + 7 then new.vencimento := data_util; end if;
  if seguinte between new.competencia + 28 and new.competencia + 69 then
    new.acesso_ate := (seguinte + 3)::timestamp at time zone 'America/Sao_Paulo';
  end if;
  if extract(month from new.competencia) = 6 then new.acesso_ate := timestamptz '2027-07-01 00:00:00-03'; end if;
  return new;
end
$$;

revoke all on function private.agenda_link27() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. RPC exclusiva do professor: public.indicacoes_painel(p_acao, p_dados)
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
  v_ref_data date;
  v_uf text;
  v_mun text;
  v_data date;
  v_escopo text;
  v_nome_feriado text;
  v_calc jsonb;
  v_aviso_id text;
  v_aluno_id uuid;
  v_plano_base private.planos_base_beneficios36;
  v_mat private.matricula_link27;
  v_fila private.fila27;
  v_mat_ben private.matricula_beneficios36;
  v_evento_id text;
  v_ev_prev private.indicacoes_eventos_financeiros;
  v_ev_hash text;
  v_ev_tipo text;
  v_ev_comp date;
  v_ev_data date;
  v_ev_venc date;
  v_ev_vinculo_id uuid;
  v_alterados integer := 0;
  v_calculos jsonb := '[]'::jsonb;
  v_alvo uuid;
  v_ano integer;
  v_pct_reserva integer;
  v_base_reserva integer;
  v_valor_reserva integer;
  v_modalidade_res text;
  v_tem_recesso boolean;
  v_token uuid;
  v_fatura_id uuid;
  v_fatura_url text;
  v_reserva private.reservas_julho36;
  v_benef jsonb;
  v_comp_inicio date;
  v_comp_prox date;
  v_ind_id uuid;
  v_org_id uuid;
  v_irmao_txt text;
  v_irmao_id uuid;
  v_turma text;
  v_v_id uuid;
  v_params private.beneficios_competencia_params36;
  v_tem_params boolean := false;
  v_tem_pix_emitido boolean := false;
  v_nova_base integer;
  v_novo_ajuste integer;
  v_novo_arred text;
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
      ), '[]'::jsonb),
      'planosBase', coalesce((
        select jsonb_agg(to_jsonb(pb) order by pb.atualizado_em desc, pb.aluno_id)
        from private.planos_base_beneficios36 pb
        where (v_dados->>'aluno_id' is null or pb.aluno_id = (v_dados->>'aluno_id')::uuid)
      ), '[]'::jsonb),
      'reservasJulho', coalesce((
        select jsonb_agg(to_jsonb(rj) order by rj.ano desc, rj.aluno_id)
        from private.reservas_julho36 rj
        where (v_dados->>'aluno_id' is null or rj.aluno_id = (v_dados->>'aluno_id')::uuid)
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
      where b.divergencia_pix = true
         or b.requer_conferencia_legado = true
         or b.requer_conferencia_docente = true
         or b.fora_faixa_pix = true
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
  elsif v_acao = 'listar_eventos_financeiros' then
    return coalesce((
      select jsonb_agg(to_jsonb(e) order by e.data_efetiva desc, e.criado_em desc)
      from private.indicacoes_eventos_financeiros e
      where (v_dados->>'aluno_id' is null or e.aluno_id = (v_dados->>'aluno_id')::uuid)
    ), '[]'::jsonb);
  elsif v_acao = 'previa_competencia' then
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    return private.calcular_beneficio_competencia36(
      (v_dados->>'aluno_id')::uuid,
      v_comp,
      (v_dados->>'base_centavos')::integer,
      (v_dados->>'ajuste_manual_centavos')::integer,
      nullif(btrim(coalesce(v_dados->>'arredondamento', '')), ''),
      false,
      'previa_painel',
      'previa_docente',
      null,
      case when nullif(btrim(coalesce(v_dados->>'referencia_data', '')), '') is not null
           then (v_dados->>'referencia_data')::date else null end,
      nullif(btrim(coalesce(v_dados->>'uf', '')), ''),
      nullif(btrim(coalesce(v_dados->>'municipio', '')), ''),
      coalesce((v_dados->>'limpar_ajuste')::boolean, false)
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
    'simular_aviso',
    'configurar_plano_beneficio',
    'vincular_matricula_beneficios',
    'registrar_evento_financeiro',
    'sincronizar_competencia',
    'emitir_reserva_julho'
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

  -- Ordem consistente de locks: (1) advisory 36012027 PRIMEIRO!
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
      perda_origem_competencia, reativar_subsequente, origem_legado_ambigua, criado_por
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
      case when nullif(btrim(coalesce(v_dados->>'perda_origem_competencia', '')), '') is not null
           then date_trunc('month', (v_dados->>'perda_origem_competencia')::date)::date else null end,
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
        perda_origem_competencia = case
          when v_dados ? 'perda_origem_competencia' and nullif(btrim(coalesce(v_dados->>'perda_origem_competencia', '')), '') is not null
            then date_trunc('month', (v_dados->>'perda_origem_competencia')::date)::date
          when v_dados ? 'perda_origem_competencia' then null
          else perda_origem_competencia
        end,
        regularizado_em = case
          when v_dados ? 'regularizado_em' and nullif(btrim(coalesce(v_dados->>'regularizado_em', '')), '') is not null
            then (v_dados->>'regularizado_em')::timestamptz
          when v_dados ? 'regularizado_em' then null
          else regularizado_em
        end,
        regularizado_competencia = case
          when v_dados ? 'regularizado_competencia' and nullif(btrim(coalesce(v_dados->>'regularizado_competencia', '')), '') is not null
            then date_trunc('month', (v_dados->>'regularizado_competencia')::date)::date
          when v_dados ? 'regularizado_competencia' then null
          else regularizado_competencia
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
        competencia_final = greatest(
          competencia_inicial,
          coalesce(
            case when nullif(btrim(coalesce(v_dados->>'competencia_final', '')), '') is not null
                 then date_trunc('month', (v_dados->>'competencia_final')::date)::date end,
            competencia_final,
            date_trunc('month', (now() at time zone 'America/Sao_Paulo')::date)::date
          )
        ),
        motivo = v_motivo,
        versao = versao + 1,
        atualizado_em = clock_timestamp()
      where id = v_vinculo.id
      returning * into v_vinculo;

    else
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
    v_aluno_id := (v_dados->>'aluno_id')::uuid;
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    v_ref_data := case
      when nullif(btrim(coalesce(v_dados->>'referencia_data', '')), '') is not null
        then (v_dados->>'referencia_data')::date
      else null
    end;

    select exists (
      select 1 from public.mensalidades m
      where m.aluno_id = v_aluno_id
        and m.competencia = v_comp
        and m.descricao_avulsa is null
        and m.cancelada_em is null
        and m.estornado_em is null
    ) into v_tem_pix_emitido;

    select * into v_params
    from private.beneficios_competencia_params36
    where aluno_id = v_aluno_id and competencia = v_comp;
    v_tem_params := found;

    -- 1) ajuste_manual_centavos: apagar / substituir / manter
    if coalesce((v_dados->>'limpar_ajuste')::boolean, false) = true
       or (v_dados ? 'ajuste_manual_centavos' and nullif(btrim(coalesce(v_dados->>'ajuste_manual_centavos', '')), '') is null) then
      v_novo_ajuste := null;
      if not v_tem_pix_emitido then
        delete from private.valores_pix where aluno_id = v_aluno_id and mes = v_comp;
      end if;
    elsif v_dados ? 'ajuste_manual_centavos' then
      v_novo_ajuste := (v_dados->>'ajuste_manual_centavos')::integer;
      if v_novo_ajuste <= 0 then
        raise exception 'AJUSTE_MANUAL_INVALIDO';
      end if;
      if not v_tem_pix_emitido
         and v_novo_ajuste between 500 and 1000000
         and exists (select 1 from private.planos_pix px where px.aluno_id = v_aluno_id) then
        insert into private.valores_pix (aluno_id, mes, valor)
        values (v_aluno_id, v_comp, v_novo_ajuste)
        on conflict (aluno_id, mes) do update set valor = excluded.valor;
      end if;
    else
      v_novo_ajuste := coalesce(
        case when v_tem_params then v_params.ajuste_manual_centavos else null end,
        (select x.valor from private.valores_pix x where x.aluno_id = v_aluno_id and x.mes = v_comp)
      );
    end if;

    -- 2) base_centavos: apagar / substituir / manter
    if coalesce((v_dados->>'limpar_base')::boolean, false) = true
       or (v_dados ? 'base_centavos' and nullif(btrim(coalesce(v_dados->>'base_centavos', '')), '') is null) then
      v_nova_base := null;
    elsif v_dados ? 'base_centavos' then
      v_nova_base := (v_dados->>'base_centavos')::integer;
      if v_nova_base not between 500 and 1000000 then
        raise exception 'BASE_INVALIDA';
      end if;
    else
      v_nova_base := case when v_tem_params then v_params.base_centavos_override else null end;
    end if;

    -- 3) arredondamento: apagar / substituir / manter
    if coalesce((v_dados->>'limpar_arredondamento')::boolean, false) = true
       or (v_dados ? 'arredondamento' and nullif(btrim(coalesce(v_dados->>'arredondamento', '')), '') is null) then
      v_novo_arred := null;
    elsif v_dados ? 'arredondamento' then
      v_novo_arred := btrim(v_dados->>'arredondamento');
      if v_novo_arred not in ('nearest', 'floor', 'ceil') then
        raise exception 'ARREDONDAMENTO_INVALIDO';
      end if;
    else
      v_novo_arred := case when v_tem_params then v_params.arredondamento else null end;
    end if;

    if v_nova_base is null and v_novo_ajuste is null and v_novo_arred is null then
      delete from private.beneficios_competencia_params36
      where aluno_id = v_aluno_id and competencia = v_comp;
    else
      insert into private.beneficios_competencia_params36 (
        aluno_id, competencia, base_centavos_override, ajuste_manual_centavos,
        arredondamento, atualizado_por, atualizado_em
      ) values (
        v_aluno_id, v_comp, v_nova_base, v_novo_ajuste,
        v_novo_arred, auth.uid(), clock_timestamp()
      )
      on conflict (aluno_id, competencia) do update set
        base_centavos_override = excluded.base_centavos_override,
        ajuste_manual_centavos = excluded.ajuste_manual_centavos,
        arredondamento = excluded.arredondamento,
        atualizado_por = auth.uid(),
        atualizado_em = clock_timestamp();
    end if;

    v_calc := private.calcular_beneficio_competencia36(
      v_aluno_id,
      v_comp,
      null,
      null,
      null,
      true,
      'painel_docente',
      v_motivo,
      v_acao_key,
      v_ref_data,
      nullif(btrim(coalesce(v_dados->>'uf', '')), ''),
      nullif(btrim(coalesce(v_dados->>'municipio', '')), '')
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

  elsif v_acao = 'configurar_plano_beneficio' then
    v_aluno_id := (v_dados->>'aluno_id')::uuid;
    perform 1 from public.alunos where user_id = v_aluno_id for share;
    if not found then
      raise exception 'ALUNO_INEXISTENTE';
    end if;

    -- Contrato 2027 ativo/aceito exige recesso obrigatório em julho
    if v_dados ? 'recesso_julho'
       and (v_dados->>'recesso_julho')::boolean = false
       and exists (
         select 1 from private.matricula_link27 m
         where m.aluno = v_aluno_id
           and m.aceito is not null
           and m.situacao in ('aberta', 'aguardando', 'paga')
       ) then
      raise exception 'RECESSO_OBRIGATORIO_CONTRATO27';
    end if;

    select to_jsonb(pb) into v_antes_json
    from private.planos_base_beneficios36 pb
    where pb.aluno_id = v_aluno_id;

    insert into private.planos_base_beneficios36 (
      aluno_id, valor_bruto_centavos, base_confiavel, origem_base,
      recesso_julho, reserva_julho_pct, retorno_agosto_confirmado,
      uf, municipio,
      modalidade, turma_id, matricula_oferta_id,
      conferido_por, conferido_em, atualizado_em
    ) values (
      v_aluno_id,
      case when nullif(btrim(coalesce(v_dados->>'valor_bruto_centavos', '')), '') is not null
           then (v_dados->>'valor_bruto_centavos')::integer else null end,
      coalesce((v_dados->>'base_confiavel')::boolean, false),
      coalesce(
        nullif(btrim(v_dados->>'origem_base'), ''),
        case when coalesce((v_dados->>'base_confiavel')::boolean, false) then 'docente_confirmada' else 'legado_ambiguo' end
      ),
      coalesce((v_dados->>'recesso_julho')::boolean, false),
      coalesce((v_dados->>'reserva_julho_pct')::integer, 20),
      coalesce((v_dados->>'retorno_agosto_confirmado')::boolean, false),
      coalesce(nullif(upper(btrim(coalesce(v_dados->>'uf', ''))), ''), 'MG'),
      coalesce(nullif(lower(btrim(coalesce(v_dados->>'municipio', ''))), ''), 'congonhas'),
      nullif(btrim(coalesce(v_dados->>'modalidade', '')), ''),
      nullif(btrim(coalesce(v_dados->>'turma_id', '')), ''),
      nullif(btrim(coalesce(v_dados->>'matricula_oferta_id', '')), '')::uuid,
      auth.uid(), clock_timestamp(), clock_timestamp()
    )
    on conflict (aluno_id) do update set
      valor_bruto_centavos = case
        when v_dados ? 'valor_bruto_centavos' then excluded.valor_bruto_centavos
        else private.planos_base_beneficios36.valor_bruto_centavos
      end,
      base_confiavel = case
        when v_dados ? 'base_confiavel' then excluded.base_confiavel
        else private.planos_base_beneficios36.base_confiavel
      end,
      origem_base = case
        when v_dados ? 'origem_base' then excluded.origem_base
        when v_dados ? 'base_confiavel' and excluded.base_confiavel then 'docente_confirmada'
        else private.planos_base_beneficios36.origem_base
      end,
      recesso_julho = case
        when v_dados ? 'recesso_julho' then excluded.recesso_julho
        else private.planos_base_beneficios36.recesso_julho
      end,
      reserva_julho_pct = case
        when v_dados ? 'reserva_julho_pct' then excluded.reserva_julho_pct
        else private.planos_base_beneficios36.reserva_julho_pct
      end,
      retorno_agosto_confirmado = case
        when v_dados ? 'retorno_agosto_confirmado' then excluded.retorno_agosto_confirmado
        else private.planos_base_beneficios36.retorno_agosto_confirmado
      end,
      uf = case
        when v_dados ? 'uf' and nullif(upper(btrim(coalesce(v_dados->>'uf', ''))), '') is not null
          then excluded.uf
        else private.planos_base_beneficios36.uf
      end,
      municipio = case
        when v_dados ? 'municipio' and nullif(lower(btrim(coalesce(v_dados->>'municipio', ''))), '') is not null
          then excluded.municipio
        else private.planos_base_beneficios36.municipio
      end,
      modalidade = case
        when v_dados ? 'modalidade' then excluded.modalidade
        else private.planos_base_beneficios36.modalidade
      end,
      turma_id = case
        when v_dados ? 'turma_id' then excluded.turma_id
        else private.planos_base_beneficios36.turma_id
      end,
      matricula_oferta_id = case
        when v_dados ? 'matricula_oferta_id' then excluded.matricula_oferta_id
        else private.planos_base_beneficios36.matricula_oferta_id
      end,
      conferido_por = auth.uid(),
      conferido_em = clock_timestamp(),
      atualizado_em = clock_timestamp()
    returning * into v_plano_base;

    insert into private.beneficios_historico (
      aluno_id, acao, origem, motivo, antes_json, depois_json, autor_id, acao_key
    ) values (
      v_aluno_id, 'configurar_plano_beneficio', 'painel_docente', v_motivo,
      v_antes_json, to_jsonb(v_plano_base), auth.uid(), v_acao_key
    );

    v_res := jsonb_build_object('ok', true, 'replay', false, 'planoBase', to_jsonb(v_plano_base));

  elsif v_acao = 'vincular_matricula_beneficios' then
    if v_dados ? 'recesso_julho' and (v_dados->>'recesso_julho')::boolean = false then
      raise exception 'RECESSO_OBRIGATORIO_CONTRATO27';
    end if;

    select * into strict v_mat
    from private.matricula_link27
    where oferta = (v_dados->>'oferta')::uuid;

    select * into v_fila from private.fila27 where id = v_mat.pedido;
    v_turma := coalesce(nullif(btrim(coalesce(v_dados->>'turma_id', '')), ''), v_fila.escolhido);
    v_benef := jsonb_strip_nulls(jsonb_build_object(
      'indicador_aluno_id', nullif(btrim(coalesce(v_dados->>'indicador_aluno_id', '')), ''),
      'organizador_aluno_id', nullif(btrim(coalesce(v_dados->>'organizador_aluno_id', '')), ''),
      'irmaos_ids', case when jsonb_typeof(v_dados->'irmaos_ids') = 'array' then v_dados->'irmaos_ids' else null end,
      'valor_bruto_centavos', case when nullif(btrim(coalesce(v_dados->>'valor_bruto_centavos', '')), '') is not null
                                   then (v_dados->>'valor_bruto_centavos')::integer else null end,
      'recesso_julho', true
    ));

    insert into private.matricula_beneficios36 (
      oferta, pedido, aluno_id, modalidade, turma_id,
      valor_bruto_centavos, ajuste_manual_centavos,
      valor_primeiro_mes_centavos, valor_renovacao_bruto_centavos,
      recesso_julho, beneficios_declarados
    ) values (
      v_mat.oferta, v_mat.pedido, v_mat.aluno, v_mat.modalidade, v_turma,
      case when nullif(btrim(coalesce(v_dados->>'valor_bruto_centavos', '')), '') is not null
           then (v_dados->>'valor_bruto_centavos')::integer else null end,
      case when nullif(btrim(coalesce(v_dados->>'ajuste_manual_centavos', '')), '') is not null
           then (v_dados->>'ajuste_manual_centavos')::integer else null end,
      v_mat.total,
      coalesce(
        case when nullif(btrim(coalesce(v_dados->>'valor_bruto_centavos', '')), '') is not null
             then (v_dados->>'valor_bruto_centavos')::integer else null end,
        v_mat.renovacao
      ),
      true,
      v_benef
    )
    on conflict (oferta) do update set
      turma_id = coalesce(excluded.turma_id, private.matricula_beneficios36.turma_id),
      valor_bruto_centavos = coalesce(excluded.valor_bruto_centavos, private.matricula_beneficios36.valor_bruto_centavos),
      ajuste_manual_centavos = coalesce(excluded.ajuste_manual_centavos, private.matricula_beneficios36.ajuste_manual_centavos),
      valor_renovacao_bruto_centavos = coalesce(excluded.valor_renovacao_bruto_centavos, private.matricula_beneficios36.valor_renovacao_bruto_centavos),
      recesso_julho = excluded.recesso_julho,
      beneficios_declarados = private.matricula_beneficios36.beneficios_declarados || excluded.beneficios_declarados
    returning * into v_mat_ben;

    -- Se a matrícula já estiver paga, sincroniza base e ativa vínculos imediatamente
    if v_mat.situacao = 'paga' then
      if v_mat_ben.valor_bruto_centavos is not null then
        insert into private.planos_base_beneficios36 (
          aluno_id, valor_bruto_centavos, base_confiavel, origem_base,
          recesso_julho, reserva_julho_pct, retorno_agosto_confirmado,
          modalidade, turma_id, matricula_oferta_id, conferido_por, conferido_em, atualizado_em
        ) values (
          v_mat.aluno, v_mat_ben.valor_bruto_centavos, true, 'docente_confirmada',
          v_mat_ben.recesso_julho, 20, (v_mat.inicio >= date '2027-08-01'),
          v_mat.modalidade, v_mat_ben.turma_id, v_mat.oferta, auth.uid(), clock_timestamp(), clock_timestamp()
        )
        on conflict (aluno_id) do update set
          valor_bruto_centavos = excluded.valor_bruto_centavos,
          base_confiavel = true,
          origem_base = 'docente_confirmada',
          recesso_julho = excluded.recesso_julho,
          modalidade = excluded.modalidade,
          turma_id = coalesce(excluded.turma_id, private.planos_base_beneficios36.turma_id),
          matricula_oferta_id = excluded.matricula_oferta_id,
          conferido_por = auth.uid(),
          conferido_em = clock_timestamp(),
          atualizado_em = clock_timestamp();
      end if;

      v_comp_inicio := date_trunc('month', v_mat.inicio)::date;
      v_comp_prox := (v_comp_inicio + interval '1 month')::date;

      if (v_benef->>'indicador_aluno_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
        v_ind_id := (v_benef->>'indicador_aluno_id')::uuid;
        if v_ind_id = v_mat.aluno then
          raise exception 'AUTOINDICACAO_PROIBIDA';
        end if;
        begin
          insert into private.indicacoes_vinculos (
            tipo, indicador_aluno_id, indicado_aluno_id, turma_id, matricula_oferta_id,
            status, motivo, competencia_inicial, criado_por
          ) values (
            'indicacao_comum', v_ind_id, v_mat.aluno, v_mat_ben.turma_id, v_mat.oferta,
            'ativa', v_motivo, v_comp_prox, auth.uid()
          ) returning id into v_v_id;

          insert into private.beneficios_historico (
            aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
          ) values (
            v_ind_id, v_v_id, v_comp_prox, 'vincular_matricula_beneficios',
            'painel_docente', v_motivo, to_jsonb(v_mat_ben), auth.uid(), v_acao_key
          );
        exception when unique_violation then
          null;
        end;
      end if;

      if (v_benef->>'organizador_aluno_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and v_mat_ben.turma_id is not null then
        v_org_id := (v_benef->>'organizador_aluno_id')::uuid;
        if v_org_id = v_mat.aluno then
          raise exception 'AUTOINDICACAO_PROIBIDA';
        end if;
        begin
          insert into private.indicacoes_vinculos (
            tipo, indicador_aluno_id, indicado_aluno_id, turma_id, matricula_oferta_id,
            status, motivo, competencia_inicial, criado_por
          ) values (
            'organizador_turma', v_org_id, v_mat.aluno, v_mat_ben.turma_id, v_mat.oferta,
            'ativa', v_motivo, v_comp_inicio, auth.uid()
          ) returning id into v_v_id;

          insert into private.beneficios_historico (
            aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
          ) values (
            v_org_id, v_v_id, v_comp_inicio, 'vincular_matricula_beneficios',
            'painel_docente', v_motivo, to_jsonb(v_mat_ben), auth.uid(), v_acao_key
          );
        exception when unique_violation then
          null;
        end;
      end if;

      if jsonb_typeof(v_benef->'irmaos_ids') = 'array' then
        for v_irmao_txt in select jsonb_array_elements_text(v_benef->'irmaos_ids')
        loop
          if v_irmao_txt ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
            v_irmao_id := v_irmao_txt::uuid;
            if v_irmao_id <> v_mat.aluno then
              begin
                insert into private.indicacoes_vinculos (
                  tipo, indicador_aluno_id, indicado_aluno_id, matricula_oferta_id,
                  status, motivo, competencia_inicial, criado_por
                ) values (
                  'irmaos', v_irmao_id, v_mat.aluno, v_mat.oferta,
                  'ativa', v_motivo, v_comp_inicio, auth.uid()
                ) returning id into v_v_id;

                insert into private.beneficios_historico (
                  aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
                ) values (
                  v_irmao_id, v_v_id, v_comp_inicio, 'vincular_matricula_beneficios',
                  'painel_docente', v_motivo, to_jsonb(v_mat_ben), auth.uid(), v_acao_key
                );
              exception when unique_violation then
                null;
              end;
            end if;
          end if;
        end loop;
      end if;

      update private.matricula_beneficios36
      set vinculos_ativados_em = clock_timestamp()
      where oferta = v_mat.oferta
      returning * into v_mat_ben;
    end if;

    v_res := jsonb_build_object('ok', true, 'replay', false, 'matriculaBeneficios', to_jsonb(v_mat_ben));

  elsif v_acao = 'registrar_evento_financeiro' then
    v_evento_id := coalesce(nullif(btrim(v_dados->>'evento_id'), ''), v_acao_key);
    v_ev_tipo := upper(btrim(coalesce(v_dados->>'tipo', '')));
    v_aluno_id := (v_dados->>'aluno_id')::uuid;
    v_ev_vinculo_id := nullif(btrim(coalesce(v_dados->>'vinculo_id', '')), '')::uuid;
    v_ev_comp := case
      when nullif(btrim(coalesce(v_dados->>'competencia', '')), '') is not null
        then date_trunc('month', (v_dados->>'competencia')::date)::date
      else null
    end;
    v_ev_venc := case
      when nullif(btrim(coalesce(v_dados->>'vencimento_nominal', '')), '') is not null
        then (v_dados->>'vencimento_nominal')::date
      else null
    end;
    v_ev_data := (v_dados->>'data_efetiva')::date;
    v_uf := nullif(btrim(coalesce(v_dados->>'uf', '')), '');
    v_mun := nullif(btrim(coalesce(v_dados->>'municipio', '')), '');

    if v_ev_data is null or not isfinite(v_ev_data) then
      raise exception 'DATA_EFETIVA_OBRIGATORIA';
    end if;

    v_ev_hash := private.hash_ind36(jsonb_build_object(
      'tipo', v_ev_tipo,
      'aluno_id', v_aluno_id,
      'vinculo_id', v_ev_vinculo_id,
      'competencia', v_ev_comp,
      'vencimento_nominal', v_ev_venc,
      'data_efetiva', v_ev_data,
      'comprovante_ref', nullif(btrim(coalesce(v_dados->>'comprovante_ref', '')), '')
    )::text);

    select * into v_ev_prev
    from private.indicacoes_eventos_financeiros
    where evento_id = v_evento_id;

    if found then
      if v_ev_prev.payload_hash = v_ev_hash then
        v_res := jsonb_build_object('ok', true, 'replay', true, 'evento', to_jsonb(v_ev_prev));
      else
        raise exception 'EVENTO_ID_DIVERGENTE';
      end if;
    else
      insert into private.indicacoes_eventos_financeiros (
        evento_id, payload_hash, tipo, aluno_id, vinculo_id,
        competencia, vencimento_nominal, data_efetiva, comprovante_ref
      ) values (
        v_evento_id, v_ev_hash, v_ev_tipo, v_aluno_id, v_ev_vinculo_id,
        v_ev_comp, v_ev_venc, v_ev_data,
        nullif(btrim(coalesce(v_dados->>'comprovante_ref', '')), '')
      )
      returning * into v_ev_prev;

      -- Reconcilia vínculos afetados considerando ordem efetiva das datas (eventos fora de ordem!)
      v_comp := case
        when v_ev_comp is not null then (v_ev_comp + interval '1 month')::date
        else date_trunc('month', v_ev_data)::date
      end;

      v_alterados := private.reconciliar_vinculos_aluno_ind36(
        v_aluno_id, v_comp, greatest(v_ev_data, (select coalesce(max(data_efetiva), v_ev_data) from private.indicacoes_eventos_financeiros where aluno_id = v_aluno_id)),
        v_uf, v_mun, v_motivo, v_acao_key
      );

      insert into private.beneficios_historico (
        aluno_id, vinculo_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
      ) values (
        v_aluno_id, v_ev_vinculo_id, v_ev_comp, 'registrar_evento_financeiro',
        'painel_docente', v_motivo, to_jsonb(v_ev_prev), auth.uid(), v_acao_key
      );

      v_res := jsonb_build_object(
        'ok', true, 'replay', false,
        'evento', to_jsonb(v_ev_prev),
        'vinculosAtualizados', v_alterados
      );
    end if;

  elsif v_acao = 'sincronizar_competencia' then
    v_comp := date_trunc('month', (v_dados->>'competencia')::date)::date;
    v_ref_data := coalesce(
      case when nullif(btrim(coalesce(v_dados->>'referencia_data', '')), '') is not null
           then (v_dados->>'referencia_data')::date else null end,
      (now() at time zone 'America/Sao_Paulo')::date
    );
    v_uf := nullif(btrim(coalesce(v_dados->>'uf', '')), '');
    v_mun := nullif(btrim(coalesce(v_dados->>'municipio', '')), '');
    v_aluno_id := nullif(btrim(coalesce(v_dados->>'aluno_id', '')), '')::uuid;

    -- 1) Reconcilia estado dos vínculos para cada indicado relevante
    for v_alvo in
      select distinct v.indicado_aluno_id
      from private.indicacoes_vinculos v
      where v.status in ('aguardando_primeiro_pagamento', 'ativa', 'em_tolerancia', 'perda_confirmada')
        and (
          v_aluno_id is null
          or v.indicador_aluno_id = v_aluno_id
          or v.indicado_aluno_id = v_aluno_id
        )
      order by v.indicado_aluno_id
    loop
      v_alterados := v_alterados + private.reconciliar_vinculos_aluno_ind36(
        v_alvo, v_comp, v_ref_data, v_uf, v_mun, v_motivo, v_acao_key
      );
    end loop;

    -- 2) Recalcula competências dos alunos afetados
    for v_alvo in
      select distinct u.aluno_id
      from (
        select v.indicador_aluno_id as aluno_id
        from private.indicacoes_vinculos v
        where v.status in ('ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia', 'cancelada', 'encerrada')
          and (v_aluno_id is null or v.indicador_aluno_id = v_aluno_id or v.indicado_aluno_id = v_aluno_id)
        union
        select v.indicado_aluno_id as aluno_id
        from private.indicacoes_vinculos v
        where v.tipo = 'irmaos'
          and (v_aluno_id is null or v.indicador_aluno_id = v_aluno_id or v.indicado_aluno_id = v_aluno_id)
        union
        select v_aluno_id where v_aluno_id is not null
      ) u
      where u.aluno_id is not null
      order by u.aluno_id
    loop
      v_calc := private.calcular_beneficio_competencia36(
        v_alvo, v_comp, null, null, null, true,
        'sincronizar_competencia', v_motivo, v_acao_key, v_ref_data, v_uf, v_mun
      );
      v_calculos := v_calculos || jsonb_build_array(v_calc);
    end loop;

    v_res := jsonb_build_object(
      'ok', true,
      'replay', false,
      'competencia', to_char(v_comp, 'YYYY-MM'),
      'referenciaData', v_ref_data,
      'vinculosAtualizados', v_alterados,
      'calculos', v_calculos
    );

  elsif v_acao = 'emitir_reserva_julho' then
    v_aluno_id := (v_dados->>'aluno_id')::uuid;
    v_ano := coalesce(
      (v_dados->>'ano')::integer,
      case when nullif(btrim(coalesce(v_dados->>'competencia', '')), '') is not null
           then extract(year from (v_dados->>'competencia')::date)::integer else 2027 end
    );

    perform 1 from public.alunos where user_id = v_aluno_id and ativo for share;
    if not found then
      raise exception 'ALUNO_INEXISTENTE';
    end if;

    select * into v_plano_base from private.planos_base_beneficios36 where aluno_id = v_aluno_id;
    select * into v_mat
    from private.matricula_link27 m
    where m.aluno = v_aluno_id and m.aceito is not null and m.situacao in ('paga', 'aguardando')
    order by m.aceito desc
    limit 1;

    v_tem_recesso := coalesce(v_plano_base.recesso_julho, v_mat.oferta is not null);
    if not v_tem_recesso then
      raise exception 'ALUNO_SEM_RECESSO_JULHO';
    end if;

    if exists (
      select 1 from private.reservas_julho36
      where aluno_id = v_aluno_id and ano = v_ano and status in ('emitida', 'paga')
    ) then
      raise exception 'RESERVA_JULHO_JA_EXISTE';
    end if;

    v_pct_reserva := coalesce(
      (v_dados->>'percentual')::integer,
      v_plano_base.reserva_julho_pct,
      20
    );
    if v_pct_reserva not between 1 and 100 then
      raise exception 'PERCENTUAL_RESERVA_INVALIDO';
    end if;

    if v_plano_base.aluno_id is not null and v_plano_base.base_confiavel and v_plano_base.valor_bruto_centavos is not null then
      v_base_reserva := v_plano_base.valor_bruto_centavos;
    elsif v_mat.oferta is not null then
      select * into v_mat_ben from private.matricula_beneficios36 where oferta = v_mat.oferta;
      v_base_reserva := coalesce(
        v_mat_ben.valor_bruto_centavos,
        case when v_mat.modalidade like 'turma-%' and coalesce(v_mat.renovacao, v_mat.total) = 25000 then 25000 else null end
      );
    end if;

    if v_base_reserva is null or v_base_reserva not between 500 and 1000000 then
      raise exception 'BASE_BRUTA_NAO_CONFIRMADA';
    end if;

    v_valor_reserva := private.arredondar_centavos_ind36(
      (v_base_reserva::numeric * v_pct_reserva::numeric) / 100.0,
      'nearest'
    );
    if v_valor_reserva not between 500 and 1000000 then
      raise exception 'FORA_FAIXA_PIX';
    end if;

    v_modalidade_res := coalesce(v_plano_base.modalidade, v_mat.modalidade, 'individual');
    v_data := coalesce(
      case when nullif(btrim(coalesce(v_dados->>'vencimento', '')), '') is not null
           then (v_dados->>'vencimento')::date else null end,
      make_date(v_ano, 7, 10)
    );
    v_token := gen_random_uuid();
    v_fatura_url := 'https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#' || v_token::text;

    -- Cobrança AVULSA separada (competencia = null, acesso_ate = null)
    insert into public.mensalidades (
      aluno_id, pedido_avulso, descricao_avulsa, valor_centavos, vencimento, competencia, acesso_ate, fatura_url
    ) values (
      v_aluno_id, gen_random_uuid(),
      'Reserva opcional de vaga — Recesso 07/' || v_ano::text,
      v_valor_reserva, v_data, null, null, v_fatura_url
    )
    returning id into v_fatura_id;

    insert into private.links_pix (fatura, token) values (v_fatura_id, v_token);

    insert into private.reservas_julho36 (
      aluno_id, ano, base_bruta_centavos, percentual, valor_centavos,
      modalidade, fatura_id, preserva_acesso_ate, status, criado_por
    ) values (
      v_aluno_id, v_ano, v_base_reserva, v_pct_reserva, v_valor_reserva,
      v_modalidade_res, v_fatura_id,
      make_timestamptz(v_ano, 8, 1, 0, 0, 0, 'America/Sao_Paulo'),
      'emitida', auth.uid()
    )
    returning * into v_reserva;

    insert into private.beneficios_historico (
      aluno_id, competencia, acao, origem, motivo, depois_json, autor_id, acao_key
    ) values (
      v_aluno_id, make_date(v_ano, 7, 1), 'emitir_reserva_julho', 'painel_docente', v_motivo,
      to_jsonb(v_reserva), auth.uid(), v_acao_key
    );

    v_res := jsonb_build_object(
      'ok', true,
      'replay', false,
      'reserva', to_jsonb(v_reserva),
      'faturaId', v_fatura_id,
      'faturaUrl', v_fatura_url
    );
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
    if v_acao = 'emitir_reserva_julho' then
      raise exception 'RESERVA_JULHO_JA_EXISTE';
    end if;
    raise;
end
$$;

revoke all on function public.indicacoes_painel(text, jsonb) from public, anon, service_role;
grant execute on function public.indicacoes_painel(text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC exclusiva do próprio aluno: public.meu_extrato_beneficios()
--    Retorna SOMENTE composição própria, histórico sanitizado e avisos neutros.
--    ZERO PII de terceiros, ZERO IDs de outros alunos, ZERO deltas em avisos,
--    ZERO dados do pagador.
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
        'foraFaixaPix', b.fora_faixa_pix,
        'requerConferenciaLegado', b.requer_conferencia_legado,
        'requerConferenciaDocente', b.requer_conferencia_docente,
        'recessoJulho', b.recesso_julho,
        'reservaJulhoOpcionalCentavos', b.reserva_julho_opcional_centavos,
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
