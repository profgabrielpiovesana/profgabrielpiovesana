#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MIG_DIR="$ROOT_DIR/supabase/migrations"
TEST_DIR="$ROOT_DIR/local-dev/testes-0046"

if ! command -v psql >/dev/null 2>&1 || ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  if [[ -x "/home/gabriel/Projetos/GP-Homologacao/pg16/usr/lib/postgresql/16/bin/initdb" ]]; then
    export PATH="/home/gabriel/Projetos/GP-Homologacao/pg16/usr/lib/postgresql/16/bin:$PATH"
    export LD_LIBRARY_PATH="/home/gabriel/Projetos/GP-Homologacao/pg16/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  elif [[ -x "/tmp/gp36/pg/usr/lib/postgresql/16/bin/initdb" ]]; then
    export PATH="/tmp/gp36/pg/usr/lib/postgresql/16/bin:$PATH"
    export LD_LIBRARY_PATH="/tmp/gp36/pg/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
  fi
fi

if ! command -v psql >/dev/null 2>&1 || ! command -v initdb >/dev/null 2>&1 || ! command -v pg_ctl >/dev/null 2>&1; then
  echo "NO_PG: PostgreSQL 16 (psql/initdb/pg_ctl) não encontrado." >&2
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

# 1) Bootstrap mínimo Supabase (roles, auth, storage, extensions.pgcrypto, vault, net)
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

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to anon, authenticated, service_role;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb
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

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key,
  name text not null,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text not null references storage.buckets(id),
  name text not null
);
alter table storage.objects enable row level security;
create or replace function storage.allow_any_operation(ops text[])
returns boolean
language sql
immutable
as $$ select true $$;
grant usage on schema storage to anon, authenticated, service_role;
grant execute on function storage.allow_any_operation(text[]) to anon, authenticated, service_role;

create schema if not exists vault;
create table if not exists vault.decrypted_secrets (
  id uuid primary key,
  name text,
  decrypted_secret text not null
);
revoke all on schema vault from public, anon, authenticated;

create schema if not exists net;
create table if not exists net._dispatches (
  id bigserial primary key,
  url text not null,
  headers jsonb,
  body jsonb,
  timeout_milliseconds integer,
  created_at timestamptz not null default clock_timestamp()
);
create or replace function net.http_post(
  url text,
  body jsonb default '{}'::jsonb,
  params jsonb default '{}'::jsonb,
  headers jsonb default '{}'::jsonb,
  timeout_milliseconds integer default 5000
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  insert into net._dispatches (url, headers, body, timeout_milliseconds)
  values (url, headers, body, timeout_milliseconds)
  returning id into v_id;
  return v_id;
end $$;
revoke all on schema net from public, anon, authenticated;
SQL

# 2) Aplica TODAS as migrações cumulativas reais 0001..0045 em ordem cronológica
echo "==> Aplicando migrações cumulativas 0001..0045..."
for mig in "$MIG_DIR"/*.sql; do
  base="$(basename "$mig")"
  if [[ "$base" == *0046* || "$base" == *0047* || "$base" == *0048* || "$base" == *0049* || "$base" == *0051* || "$base" == *0052* ]]; then
    continue
  fi
  if [[ "$base" == *0045_gerador.sql ]]; then
    # pg_net não existe como extensão C local; usamos o stub net.http_post acima sem alterar o arquivo da 0045
    sed '/^create extension if not exists pg_net;/d' "$mig" | "${PSQL[@]}" -q
  else
    "${PSQL[@]}" -q -f "$mig"
  fi
done

echo "==> Fase A: Reproduzindo contraexemplos na 0045 (antes da 0046)..."
"${PSQL[@]}" -f "$TEST_DIR/repro_0045.sql"

if [[ -f "$MIG_DIR/202612300046_hardening_gerador.sql" ]]; then
  echo "==> Fase B: Aplicando migração 0046 (2x para validar idempotência)..."
  "${PSQL[@]}" -q -f "$MIG_DIR/202612300046_hardening_gerador.sql"
  "${PSQL[@]}" -q -f "$MIG_DIR/202612300046_hardening_gerador.sql"

  if [[ -n "${GP_PACOTE_A:-}" ]]; then
    "${PSQL[@]}" -q -f "$GP_PACOTE_A"
    "${PSQL[@]}" -q -f "$GP_PACOTE_A"
    if "${PSQL[@]}" -q -f "${GP_PACOTE_B:?}" 2>"$PGWORK/divergencia"; then exit 1; fi
    grep -q EDICAO_RETIRADA_OU_DIVERGENTE "$PGWORK/divergencia"
    echo "PACOTES OK: replay A e rejeição B"
  fi
  for vez in 1 2; do "${PSQL[@]}" -q -f "$MIG_DIR/202612310047_filtros.sql"; done
  for vez in 1 2; do "${PSQL[@]}" -q -f "$MIG_DIR/202701010048_qr_lista.sql"; done
  for vez in 1 2; do "${PSQL[@]}" -q -f "$MIG_DIR/202701010049_gabarito_lista.sql"; done
  for vez in 1 2; do "${PSQL[@]}" -q -f "$MIG_DIR/202701020051_redistribuicao.sql"; done
  for vez in 1 2; do "${PSQL[@]}" -q -f "$MIG_DIR/202701020052_resolucoes.sql"; done
  if [[ -n "${GP_PREVIA52:-}" ]]; then "${PSQL[@]}" -q -f "$GP_PREVIA52/privado/publicar.sql"; "${PSQL[@]}" -q -f "$TEST_DIR/cobertura52.sql"; exit 0; fi
  "${PSQL[@]}" -f "$TEST_DIR/filtros47.sql"
  echo "==> Rodando regressão 0042/0043..."
  "${PSQL[@]}" -q -f "$ROOT_DIR/local-dev/testes-0042/acessos.sql"
  "${PSQL[@]}" -q -f "$ROOT_DIR/local-dev/testes-0043/modalidades.sql"
  "${PSQL[@]}" -q -f "$ROOT_DIR/local-dev/testes-0043/fila.sql"

  if [[ -f "$TEST_DIR/hardening_0046.sql" ]]; then
    echo "==> Rodando suíte funcional e segurança 0046..."
    "${PSQL[@]}" -f "$TEST_DIR/hardening_0046.sql"
  fi

  if [[ -f "$TEST_DIR/concorrencia_0046.sh" ]]; then
    echo "==> Rodando suíte de concorrência real 0046..."
    bash "$TEST_DIR/concorrencia_0046.sh" "$PGSOCK"
  fi
fi

echo "==> OK: testes-0046 concluídos com sucesso."
