#!/usr/bin/env bash
set -euo pipefail

# Suíte real PostgreSQL 16 (migrações reais 0022, 0024-0030, 0032-0036 + re-aplicação 0036 + RLS + 6 casos + concorrência)
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIG_DIR="$ROOT_DIR/supabase/migrations"
TEST_SQL="$ROOT_DIR/local-dev/testes-0036/revisao_0036_pg.sql"

# Detecta initdb/pg_ctl/psql no PATH com fallback amigável para /tmp/gp36/pg
if ! command -v psql >/dev/null 2>&1 || ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  if [[ -x "/tmp/gp36/pg/usr/lib/postgresql/16/bin/initdb" ]]; then
    export PATH="/tmp/gp36/pg/usr/lib/postgresql/16/bin:$PATH"
    export LD_LIBRARY_PATH="/tmp/gp36/pg/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  fi
fi

if ! command -v psql >/dev/null 2>&1 || ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  echo "NO_PG: PostgreSQL 16 (psql/initdb/pg_ctl) não encontrado no PATH nem em /tmp/gp36/pg. Abortando sem simulação." >&2
  exit 2
fi

PG_VER="$(initdb --version | grep -oE '[0-9]+' | head -n1 || echo 0)"
if [[ "$PG_VER" -lt 16 ]]; then
  echo "NO_PG: PostgreSQL >= 16 é necessário (encontrado: $PG_VER). Abortando sem simulação." >&2
  exit 2
fi

PGWORK="$(mktemp -d)"
PGDATA="$PGWORK/data"
PGSOCK="$PGWORK/sock"
mkdir -p "$PGSOCK"

cleanup() {
  if [[ -d "$PGDATA" ]]; then
    pg_ctl -D "$PGDATA" -m fast stop >/dev/null 2>&1 || pg_ctl -D "$PGDATA" -m immediate stop >/dev/null 2>&1 || true
  fi
  rm -rf "$PGWORK"
}
trap cleanup EXIT

initdb -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --no-locale >/dev/null
pg_ctl -D "$PGDATA" -l "$PGWORK/postgres.log" -o "-h '' -k $PGSOCK" start >/dev/null

PSQL=(psql -X -h "$PGSOCK" -U postgres -d postgres -v ON_ERROR_STOP=1)

# 1) Bootstrap mínimo fiel ao seed.sql (roles, auth, private, professores, alunos com email unique, tabelas mínimas de portal)
"${PSQL[@]}" -q <<'SQL'
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(
    coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    ),
    ''
  )::uuid;
$$;

grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated, service_role;

create table if not exists public.professores (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table if not exists public.alunos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text not null check (length(btrim(nome)) between 1 and 160),
  email text not null unique check (length(btrim(email)) between 3 and 320),
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create or replace function private.is_professor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists(select 1 from public.professores p where p.user_id = auth.uid());
$$;
revoke all on function private.is_professor() from public, anon, authenticated;
grant execute on function private.is_professor() to authenticated, service_role;

create table if not exists public.aulas_portal (
  youtube_id text
);

create table if not exists public.materiais_privados (
  id uuid primary key,
  publicado boolean,
  publico text,
  object_path text
);

create table if not exists public.acessos_materiais (
  material_id uuid,
  aluno_id uuid
);
SQL

# 2) Aplica TODAS as migrações reais na ordem exata: 0022, 0024-0030, 0032-0036 (SEM 0031)
MIGRATIONS=(
  "202612110022_mensalidades.sql"
  "202612110024_planos_pix.sql"
  "202612120025_avisos.sql"
  "202612120026_adesao.sql"
  "202612130027_primeiro_vencimento.sql"
  "202612140028_gestao_pix.sql"
  "202612140029_pix_avulso.sql"
  "202612150030_link_aula.sql"
  "202612250032_interesse_2027.sql"
  "202612250033_correcoes_0032.sql"
  "202612250034_matricula_link.sql"
  "202612250035_formatos.sql"
  "202612260036_indicacoes_descontos_recorrentes.sql"
)

for mig in "${MIGRATIONS[@]}"; do
  if [[ ! -f "$MIG_DIR/$mig" ]]; then
    echo "FALHA_MIGRACAO: arquivo ausente $MIG_DIR/$mig" >&2
    exit 1
  fi
  "${PSQL[@]}" -q -f "$MIG_DIR/$mig"
done

# 3) Re-aplica 0036 uma SEGUNDA vez para provar idempotência real da migração
"${PSQL[@]}" -q -f "$MIG_DIR/202612260036_indicacoes_descontos_recorrentes.sql"

# 4) Executa a suíte funcional, segurança/RLS e todos os 6 casos de revisão
"${PSQL[@]}" -q -f "$TEST_SQL"

# 5) Concorrência A: 2 sessões reais tentando atribuir o mesmo indicado a 2 indicadores distintos
"${PSQL[@]}" -q <<'SQL'
insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222201', 'conc1@local.invalid'),
  ('22222222-2222-2222-2222-222222222202', 'conc2@local.invalid'),
  ('22222222-2222-2222-2222-222222222203', 'conc3@local.invalid')
on conflict (id) do nothing;

insert into public.alunos (user_id, nome, email) values
  ('22222222-2222-2222-2222-222222222201', 'Conc 1', 'conc1@local.invalid'),
  ('22222222-2222-2222-2222-222222222202', 'Conc 2', 'conc2@local.invalid'),
  ('22222222-2222-2222-2222-222222222203', 'Conc 3', 'conc3@local.invalid')
on conflict (user_id) do nothing;
SQL

OK_FILE_A="$PGWORK/conc_a_ok"
: > "$OK_FILE_A"
run_conc_a() {
  local key="$1"
  local ind="$2"
  local out="$PGWORK/$key.log"
  if "${PSQL[@]}" -c "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true); select public.indicacoes_painel('criar_vinculo', jsonb_build_object('acao_key','$key','motivo','Teste concorrencia A','tipo','indicacao_comum','indicador_aluno_id','$ind','indicado_aluno_id','22222222-2222-2222-2222-222222222203','competencia_inicial','2027-04-01'));" >"$out" 2>&1; then
    echo "$key" >> "$OK_FILE_A"
  fi
}
run_conc_a "conc-a-sessao-0001" "22222222-2222-2222-2222-222222222201" &
PA1=$!
run_conc_a "conc-a-sessao-0002" "22222222-2222-2222-2222-222222222202" &
PA2=$!
wait "$PA1" "$PA2"

SUCESSOS_A="$(wc -l < "$OK_FILE_A" | tr -d ' ')"
if [[ "$SUCESSOS_A" -ne 1 ]]; then
  echo "FALHA_CONCORRENCIA_A: esperado exatamente 1 sucesso, obtido $SUCESSOS_A" >&2
  cat "$PGWORK"/conc-a-sessao-*.log >&2
  exit 1
fi

if ! grep -q "VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO" "$PGWORK"/conc-a-sessao-*.log; then
  echo "FALHA_CONCORRENCIA_A: erro esperado VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO nao encontrado" >&2
  cat "$PGWORK"/conc-a-sessao-*.log >&2
  exit 1
fi

COUNT_A="$("${PSQL[@]}" -tAq -c "select count(*) from private.indicacoes_vinculos where indicado_aluno_id = '22222222-2222-2222-2222-222222222203'")"
if [[ "$COUNT_A" -ne 1 ]]; then
  echo "FALHA_CONCORRENCIA_A: esperado 1 vinculo no banco, obtido $COUNT_A" >&2
  exit 1
fi

# 6) Concorrência B: disputa real entre private.reservar_pix e atualização via public.indicacoes_painel na mesma competência
"${PSQL[@]}" -q <<'SQL'
insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222211', 'concb-ind@local.invalid'),
  ('22222222-2222-2222-2222-222222222212', 'concb-rec@local.invalid')
on conflict (id) do nothing;

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
  ('22222222-2222-2222-2222-222222222211', 'Conc B Ind', 'concb-ind@local.invalid', true, true),
  ('22222222-2222-2222-2222-222222222212', 'Conc B Rec', 'concb-rec@local.invalid', true, true)
on conflict (user_id) do nothing;

insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
  ('22222222-2222-2222-2222-222222222211', date '2027-02-01', 10, 25000, 'cus_concb_ind', true)
on conflict (aluno_id) do nothing;

insert into private.planos_base_beneficios36 (
  aluno_id, valor_bruto_centavos, base_confiavel, origem_base, recesso_julho
) values (
  '22222222-2222-2222-2222-222222222211', 25000, true, 'docente_confirmada', false
) on conflict (aluno_id) do nothing;

-- 1a mensalidade paga em fevereiro para indicador e indicado (elegível em março)
insert into public.mensalidades (
  aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
) values
  ('22222222-2222-2222-2222-222222222211', date '2027-02-01', 25000, date '2027-02-10',
   timestamptz '2027-03-13 00:00:00-03', 'cus_concb_ind', timestamptz '2027-02-08 10:00:00-03'),
  ('22222222-2222-2222-2222-222222222212', date '2027-02-01', 25000, date '2027-02-10',
   timestamptz '2027-03-13 00:00:00-03', 'cus_concb_rec', timestamptz '2027-02-08 10:00:00-03')
on conflict (aluno_id, competencia) do nothing;
SQL

CONCB_RES1=0
CONCB_RES2=0

"${PSQL[@]}" -c "select private.reservar_pix(date '2027-03-06');" >"$PGWORK/concb_s1.log" 2>&1 &
PB1=$!

"${PSQL[@]}" >"$PGWORK/concb_s2.log" 2>&1 <<'SQL' &
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select public.indicacoes_painel('criar_vinculo', jsonb_build_object(
  'acao_key', 'concb-vinc-0001',
  'motivo', 'Disputa emissao x criacao de vinculo',
  'tipo', 'indicacao_comum',
  'indicador_aluno_id', '22222222-2222-2222-2222-222222222211',
  'indicado_aluno_id', '22222222-2222-2222-2222-222222222212',
  'competencia_inicial', '2027-03-01'
));
select public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
  'acao_key', 'concb-recalc-0001',
  'motivo', 'Disputa emissao x recalculo competencia',
  'aluno_id', '22222222-2222-2222-2222-222222222211',
  'competencia', '2027-03-01',
  'referencia_data', '2027-03-06'
));
commit;
SQL
PB2=$!

wait "$PB1" || CONCB_RES1=$?
wait "$PB2" || CONCB_RES2=$?

if [[ "$CONCB_RES1" -ne 0 || "$CONCB_RES2" -ne 0 ]]; then
  echo "FALHA_CONCORRENCIA_B: deadlock ou erro (s1=$CONCB_RES1, s2=$CONCB_RES2)" >&2
  echo "--- s1 ---" >&2; cat "$PGWORK/concb_s1.log" >&2
  echo "--- s2 ---" >&2; cat "$PGWORK/concb_s2.log" >&2
  exit 1
fi

# Verifica invariante estrito pós-disputa em public.mensalidades + private.beneficios_competencia
"${PSQL[@]}" -q <<'SQL'
do $$
declare
  v_ind uuid := '22222222-2222-2222-2222-222222222211';
  v_cnt integer;
  v_m_val integer;
  v_bc private.beneficios_competencia;
begin
  select count(*), min(valor_centavos)
  into v_cnt, v_m_val
  from public.mensalidades
  where aluno_id = v_ind
    and competencia = date '2027-03-01'
    and descricao_avulsa is null;

  if v_cnt <> 1 then
    raise exception 'FALHA_CONCORRENCIA_B: esperado 1 mensalidade em marco, obtido %', v_cnt;
  end if;

  select * into strict v_bc
  from private.beneficios_competencia
  where aluno_id = v_ind and competencia = date '2027-03-01';

  if not (
    (
      v_m_val = 22500
      and v_bc.status_competencia = 'congelada_pix'
      and v_bc.divergencia_pix = false
      and v_bc.pix_emitido_centavos = 22500
      and v_bc.total_centavos = 22500
    )
    or
    (
      v_m_val = 25000
      and v_bc.status_competencia = 'divergencia_pix'
      and v_bc.divergencia_pix = true
      and v_bc.pix_emitido_centavos = 25000
      and v_bc.total_centavos = 22500
    )
  ) then
    raise exception 'FALHA_CONCORRENCIA_B: invariante violado (mensalidade=%, bc=%)', v_m_val, to_jsonb(v_bc);
  end if;
end $$;
SQL

# 7) Concorrência C: disputa real entre ajuste_manual_centavos = 21000 e private.reservar_pix na mesma competência
"${PSQL[@]}" -q <<'SQL'
insert into auth.users (id, email) values
  ('22222222-2222-2222-2222-222222222221', 'concc-aluno@local.invalid')
on conflict (id) do nothing;

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
  ('22222222-2222-2222-2222-222222222221', 'Conc C Aluno', 'concc-aluno@local.invalid', true, true)
on conflict (user_id) do nothing;

insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
  ('22222222-2222-2222-2222-222222222221', date '2027-02-01', 10, 25000, 'cus_concc_aluno', true)
on conflict (aluno_id) do nothing;

insert into private.planos_base_beneficios36 (
  aluno_id, valor_bruto_centavos, base_confiavel, origem_base, recesso_julho
) values (
  '22222222-2222-2222-2222-222222222221', 25000, true, 'docente_confirmada', false
) on conflict (aluno_id) do nothing;
SQL

CONCC_RES1=0
CONCC_RES2=0

"${PSQL[@]}" -c "select private.reservar_pix(date '2027-04-06');" >"$PGWORK/concc_s1.log" 2>&1 &
PC1=$!

"${PSQL[@]}" >"$PGWORK/concc_s2.log" 2>&1 <<'SQL' &
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
  'acao_key', 'concc-aj-21000',
  'motivo', 'Disputa ajuste 21000 x emissao Pix',
  'aluno_id', '22222222-2222-2222-2222-222222222221',
  'competencia', '2027-04-01',
  'ajuste_manual_centavos', 21000,
  'referencia_data', '2027-04-06'
));
commit;
SQL
PC2=$!

wait "$PC1" || CONCC_RES1=$?
wait "$PC2" || CONCC_RES2=$?

if [[ "$CONCC_RES1" -ne 0 || "$CONCC_RES2" -ne 0 ]]; then
  echo "FALHA_CONCORRENCIA_C: deadlock ou erro (s1=$CONCC_RES1, s2=$CONCC_RES2)" >&2
  echo "--- s1 ---" >&2; cat "$PGWORK/concc_s1.log" >&2
  echo "--- s2 ---" >&2; cat "$PGWORK/concc_s2.log" >&2
  exit 1
fi

"${PSQL[@]}" -q <<'SQL'
do $$
declare
  v_aluno uuid := '22222222-2222-2222-2222-222222222221';
  v_cnt integer;
  v_m_val integer;
  v_bc private.beneficios_competencia;
begin
  select count(*), min(valor_centavos)
  into v_cnt, v_m_val
  from public.mensalidades
  where aluno_id = v_aluno
    and competencia = date '2027-04-01'
    and descricao_avulsa is null;

  if v_cnt <> 1 then
    raise exception 'FALHA_CONCORRENCIA_C: esperado 1 mensalidade em abril, obtido %', v_cnt;
  end if;

  select * into strict v_bc
  from private.beneficios_competencia
  where aluno_id = v_aluno and competencia = date '2027-04-01';

  if not (
    (
      v_m_val = 21000
      and v_bc.status_competencia = 'congelada_pix'
      and v_bc.divergencia_pix = false
      and v_bc.pix_emitido_centavos = 21000
      and v_bc.total_centavos = 21000
    )
    or
    (
      v_m_val = 25000
      and v_bc.status_competencia = 'divergencia_pix'
      and v_bc.divergencia_pix = true
      and v_bc.pix_emitido_centavos = 25000
      and v_bc.total_centavos = 21000
    )
  ) then
    raise exception 'FALHA_CONCORRENCIA_C: invariante violado (mensalidade=%, bc=%)', v_m_val, to_jsonb(v_bc);
  end if;
end $$;
SQL

# 8) Integração real Formulário (proposta27 + termo27 + calendario27 + payload exato de liberar27) -> PG 16.16
NODE_OPTIONS=--jitless node "$ROOT_DIR/local-dev/testes-0036/integracao_formulario_pg.mjs" "$PGSOCK"

echo "OK: suíte real PostgreSQL 16 (migrações 0022, 0024-0030, 0032-0036 + idempotência 0036 + RLS/RBAC + Casos 1-10 + Concorrência A/B/C + Integração Formulário->PG) concluída."
