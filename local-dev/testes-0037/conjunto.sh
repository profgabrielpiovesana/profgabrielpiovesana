#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
# Reaproveita o ambiente descartável e o esquema até 0036, antes das fixtures.
runner=local-dev/testes-0036/rodar_0036_pg.sh
grep -q '^# 4) Executa' "$runner"
tmp=$(mktemp local-dev/testes-0037/base.XXXXXXXX)
trap 'rm -f "$tmp"' EXIT
sed '/^# 4) Executa/,$d' "$runner" >"$tmp"
cat >>"$tmp" <<'END'
"${PSQL[@]}" -q <<'SQL'
alter table public.materiais_privados alter column id set default gen_random_uuid(),
 drop column publico, add titulo text,add tipo text,add disciplina text,add descricao text,add data_referencia date,add nome_original text;
alter table public.acessos_materiais add primary key(material_id,aluno_id);
SQL
# Carrega a implementação real de save_material e mantém a política de leitura 0034.
sed -n '/^create or replace function public.save_material/,/^end;$/p' supabase/migrations/*0009* >"$PGWORK/save.sql"
echo '$$;' >>"$PGWORK/save.sql"
"${PSQL[@]}" -q -c 'alter table public.materiais_privados add publico text,add tema text' -f "$PGWORK/save.sql" -f supabase/migrations/*0037* -f supabase/migrations/*0038* -f supabase/migrations/*0039* -f supabase/migrations/*0037* -f supabase/migrations/*0038* -f supabase/migrations/*0039* -f local-dev/testes-0037/teste.sql -f local-dev/testes-0039/teste.sql
END
bash "$tmp"
