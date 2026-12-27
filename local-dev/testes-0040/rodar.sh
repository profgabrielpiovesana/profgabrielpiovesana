#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp=$(mktemp local-dev/testes-0036/ciclo.XXXXXXXX)
trap 'rm -f "$tmp" "$tmp.sql"' EXIT
sed '/^".* -q -f "\$TEST_SQL"$/q' local-dev/testes-0036/rodar_0036_pg.sh |sed '$d' > "$tmp"
cat >>"$tmp" <<'END'
awk '/-- Estorno da 1a mensalidade da matricula27/ {armed=1}
     {print}
     armed && /where id = v_fatura;/ {
       while ((getline line < "local-dev/testes-0040/vaga.sql") > 0) print line
       armed=0
     }' "$TEST_SQL" > "$0.sql"
grep -q 'exatamente uma vez' "$0.sql"
"${PSQL[@]}" -q -f supabase/migrations/*0039* -f supabase/migrations/*0040* -f supabase/migrations/*0041* -f supabase/migrations/*0040* -f supabase/migrations/*0041* -f "$0.sql" -f local-dev/testes-0040/agendamento.sql -f local-dev/testes-0040/limites.sql
END
bash "$tmp"
