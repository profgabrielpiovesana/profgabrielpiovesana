#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
base=local-dev/testes-0036/rodar_0036_pg.sh
tmp=$(mktemp local-dev/testes-0039/pg.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
# Aproveita o cluster descartável e os contratos fictícios gerados pela 0036.
grep -Fq '"${PSQL[@]}" -q -f "$TEST_SQL"' "$base"
sed '/^".* -q -f "\$TEST_SQL"$/q' "$base" >"$tmp"
cat >>"$tmp" <<'END'
"${PSQL[@]}" -q -f supabase/migrations/*0039* -f supabase/migrations/*0039* -f local-dev/testes-0039/teste.sql
END
bash "$tmp"
