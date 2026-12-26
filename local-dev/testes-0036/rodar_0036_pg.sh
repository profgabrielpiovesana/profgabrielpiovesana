#!/usr/bin/env bash
set -euo pipefail

# Preflight honesto para PostgreSQL 16 descartável (não simula execução quando ausente).
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIG_0036="$ROOT_DIR/supabase/migrations/202612260036_indicacoes_descontos_recorrentes.sql"
TEST_SQL="$ROOT_DIR/local-dev/testes-0036/revisao_0036_pg.sql"
EVID_DIR="$ROOT_DIR/local-dev/evidencias-0036"

if ! command -v psql >/dev/null 2>&1 || ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  echo "NO_PG: PostgreSQL 16 (psql/initdb/pg_ctl) não está instalado neste ambiente. Nenhuma execução simulada foi realizada." >&2
  exit 2
fi

PG_VER="$(initdb --version | grep -oE '[0-9]+' | head -n1 || echo 0)"
if [[ "$PG_VER" -lt 16 ]]; then
  echo "NO_PG: PostgreSQL >= 16 é necessário (encontrado: $PG_VER). Abortando sem simulação." >&2
  exit 2
fi

mkdir -p "$EVID_DIR"
PGDATA="$(mktemp -d "$EVID_DIR/pgdata.XXXXXX")"
PGSOCK="$(mktemp -d "$EVID_DIR/pgsock.XXXXXX")"
PGPORT="${PGPORT_0036:-55436}"

cleanup() {
  pg_ctl -D "$PGDATA" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$PGDATA" "$PGSOCK"
}
trap cleanup EXIT

initdb -D "$PGDATA" -U postgres --auth=trust >/dev/null
pg_ctl -D "$PGDATA" -l "$EVID_DIR/postgres.log" -o "-p $PGPORT -k $PGSOCK -h ''" start >/dev/null

PSQL=(psql -h "$PGSOCK" -p "$PGPORT" -U postgres -d postgres -v ON_ERROR_STOP=1)

# Bootstrap mínimo compatível com Supabase auth/roles em banco descartável
"${PSQL[@]}" <<'SQL'
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema if not exists auth;
create schema if not exists private;
create table if not exists auth.users (id uuid primary key, email text unique);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
create table if not exists public.professores (user_id uuid primary key references auth.users(id));
create table if not exists public.alunos (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome text not null,
  email text not null,
  ativo boolean not null default true,
  cobranca_automatica boolean not null default false
);
create or replace function private.is_professor() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.professores where user_id = auth.uid())
$$;
create table if not exists public.mensalidades (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(user_id) on delete cascade,
  competencia date,
  valor_centavos integer not null,
  vencimento date not null,
  acesso_ate timestamptz,
  asaas_cliente_id text,
  asaas_payment_id text unique,
  fatura_url text,
  pago_em timestamptz,
  estornado_em timestamptz,
  cancelada_em timestamptz,
  descricao_avulsa text,
  unique (aluno_id, competencia)
);
create table if not exists private.planos_pix (
  aluno_id uuid primary key references public.alunos(user_id) on delete cascade,
  inicio date not null,
  dia integer not null,
  valor integer not null,
  cliente text not null,
  ativo boolean not null default true
);
create table if not exists private.valores_pix (
  aluno_id uuid references private.planos_pix on delete cascade,
  mes date not null,
  valor integer not null,
  primary key (aluno_id, mes)
);
create table if not exists private.matricula_link27 (
  oferta uuid primary key,
  aluno uuid not null references public.alunos(user_id),
  total integer not null,
  renovacao integer,
  aceito timestamptz,
  situacao text not null default 'aberta'
);
SQL

# 1) Testa aplicação dupla da migração 0036 (idempotência)
"${PSQL[@]}" -f "$MIG_0036"
"${PSQL[@]}" -f "$MIG_0036"

# 2) Executa suíte funcional e de segurança
"${PSQL[@]}" -f "$TEST_SQL"

# 3) Teste de concorrência com 2 sessões tentando criar o mesmo vínculo simultaneamente
"${PSQL[@]}" -c "insert into auth.users(id,email) values ('22222222-2222-2222-2222-222222222201','conc1@local.invalid'),('22222222-2222-2222-2222-222222222202','conc2@local.invalid'),('22222222-2222-2222-2222-222222222203','conc3@local.invalid') on conflict do nothing;"
"${PSQL[@]}" -c "insert into public.alunos(user_id,nome,email) values ('22222222-2222-2222-2222-222222222201','Conc 1','conc1@local.invalid'),('22222222-2222-2222-2222-222222222202','Conc 2','conc2@local.invalid'),('22222222-2222-2222-2222-222222222203','Conc 3','conc3@local.invalid') on conflict do nothing;"

OK_FILE="$EVID_DIR/conc_ok"
: > "$OK_FILE"
run_conc() {
  local key="$1"
  local ind="$2"
  if "${PSQL[@]}" -c "select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true); select public.indicacoes_painel('criar_vinculo', jsonb_build_object('acao_key','$key','motivo','Teste concorrencia','tipo','indicacao_comum','indicador_aluno_id','$ind','indicado_aluno_id','22222222-2222-2222-2222-222222222203','competencia_inicial','2027-04-01'));" >/dev/null 2>&1; then
    echo "ok" >> "$OK_FILE"
  fi
}
run_conc "conc-sessao-0001" "22222222-2222-2222-2222-222222222201" &
P1=$!
run_conc "conc-sessao-0002" "22222222-2222-2222-2222-222222222202" &
P2=$!
wait "$P1" "$P2"
SUCESSOS="$(wc -l < "$OK_FILE" | tr -d ' ')"
if [[ "$SUCESSOS" -ne 1 ]]; then
  echo "FALHA_CONCORRENCIA: esperado exatamente 1 sucesso, obtido $SUCESSOS" >&2
  exit 1
fi

echo "OK: suíte PostgreSQL 16 (0036 + idempotência + RLS + concorrência) concluída."
