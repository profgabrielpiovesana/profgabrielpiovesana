#!/usr/bin/env bash
set -euo pipefail

PGSOCK="${1:?Uso: concorrencia_0046.sh <PGSOCK>}"
PSQL=(psql -X -h "$PGSOCK" -U postgres -d postgres -v ON_ERROR_STOP=1)
TMPDIR_C="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_C"' EXIT

# Seed persistente para os 4 cenários de concorrência real (limpo ao final)
"${PSQL[@]}" -q <<'SQL'
insert into auth.users (id, email) values
  ('46200000-0000-0000-0000-000000000001', 'prof_conc46@local.invalid'),
  ('46200000-0000-0000-0000-000000000011', 'cota_conc46@local.invalid'),
  ('46200000-0000-0000-0000-000000000012', 'idemp_conc46@local.invalid'),
  ('46200000-0000-0000-0000-000000000013', 'glob1_conc46@local.invalid'),
  ('46200000-0000-0000-0000-000000000014', 'glob2_conc46@local.invalid'),
  ('46200000-0000-0000-0000-000000000015', 'race_conc46@local.invalid')
on conflict (id) do nothing;

insert into public.professores (user_id) values ('46200000-0000-0000-0000-000000000001')
on conflict (user_id) do nothing;

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
  ('46200000-0000-0000-0000-000000000011', 'Conc Cota', 'cota_conc46@local.invalid', true, true),
  ('46200000-0000-0000-0000-000000000012', 'Conc Idemp', 'idemp_conc46@local.invalid', true, true),
  ('46200000-0000-0000-0000-000000000013', 'Conc Glob 1', 'glob1_conc46@local.invalid', true, true),
  ('46200000-0000-0000-0000-000000000014', 'Conc Glob 2', 'glob2_conc46@local.invalid', true, true),
  ('46200000-0000-0000-0000-000000000015', 'Conc Race', 'race_conc46@local.invalid', true, true)
on conflict (user_id) do nothing;

insert into vault.decrypted_secrets (id, name, decrypted_secret)
values ('46200000-0000-0000-0000-000000000099', 'gp46_conc_secret', 'segredo-ficticio-conc-0046')
on conflict (id) do update set decrypted_secret = excluded.decrypted_secret;

insert into private.destino45 (url, segredo)
values ('https://gp44-conc.a.run.app/pdf', '46200000-0000-0000-0000-000000000099')
on conflict (url) do update set segredo = excluded.segredo;

do $$
declare
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_id uuid;
begin
  for v_id in select user_id from public.alunos where user_id::text like '46200000-0000-0000-0000-00000000001%' loop
    insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
    values (v_id, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_' || left(replace(v_id::text, '-', ''), 12), true)
    on conflict (aluno_id) do nothing;

    insert into public.mensalidades (aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em)
    values (v_id, date_trunc('month', v_hoje)::date, 25000, v_hoje, statement_timestamp() + interval '20 days', 'cus_' || left(replace(v_id::text, '-', ''), 12), statement_timestamp())
    on conflict (aluno_id, competencia) do nothing;

    insert into private.acessos_individuais42 (aluno_id, recurso, modalidade_gerador)
    values (v_id, 'gerador', 'cortesia')
    on conflict (aluno_id, recurso) do update set modalidade_gerador = 'cortesia';
  end loop;

  -- Conc 1: 2 listas concluídas de 3 (cortesia), restando 1 última vaga
  for i in 1..2 loop
    insert into private.fila_listas44 (aluno, chave, filtros, estado, concluido_em)
    values ('46200000-0000-0000-0000-000000000011', gen_random_uuid(),
            jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
            'concluido', statement_timestamp());
  end loop;
end $$;
SQL

# -----------------------------------------------------------------------------
# Concorrência 1: 2 sessões disputando a ÚLTIMA vaga da cota diária (3ª de 3)
# -----------------------------------------------------------------------------
"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000011'; select public.gerar_lista45(gen_random_uuid(), 1, true);" >"$TMPDIR_C/c1_a.out" 2>"$TMPDIR_C/c1_a.err" &
P1=$!
"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000011'; select public.gerar_lista45(gen_random_uuid(), 1, true);" >"$TMPDIR_C/c1_b.out" 2>"$TMPDIR_C/c1_b.err" &
P2=$!
wait "$P1" "$P2"

C1_ALL="$(cat "$TMPDIR_C/c1_a.out" "$TMPDIR_C/c1_b.out")"
C1_OK="$(printf '%s\n' "$C1_ALL" | grep -c '"estado"' || true)"
C1_ERR="$(printf '%s\n' "$C1_ALL" | grep -c '"COTA_DIARIA"' || true)"
C1_ROWS="$("${PSQL[@]}" -tAq -c "select count(*) from private.fila_listas44 where aluno='46200000-0000-0000-0000-000000000011' and estado<>'falhou'")"

if [[ "$C1_OK" -ne 1 || "$C1_ERR" -ne 1 || "$C1_ROWS" -ne 3 ]]; then
  echo "FALHA CONC-1: esperado 1 sucesso, 1 COTA_DIARIA e total=3; obtido ok=$C1_OK err=$C1_ERR rows=$C1_ROWS" >&2
  echo "$C1_ALL" >&2
  exit 1
fi
echo "CONC-1 OK: disputa última vaga -> 1 sucesso, 1 COTA_DIARIA, total=$C1_ROWS"

# -----------------------------------------------------------------------------
# Concorrência 2: 2 sessões simultâneas com a MESMA p_chave (idempotência sem 23505)
# -----------------------------------------------------------------------------
SAME_KEY="46200000-aaaa-4aaa-8aaa-000000000012"
"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000012'; select public.gerar_lista45('$SAME_KEY', 2, true);" >"$TMPDIR_C/c2_a.out" 2>"$TMPDIR_C/c2_a.err" &
P1=$!
"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000012'; select public.gerar_lista45('$SAME_KEY', 2, true);" >"$TMPDIR_C/c2_b.out" 2>"$TMPDIR_C/c2_b.err" &
P2=$!
wait "$P1" "$P2"

if [[ -s "$TMPDIR_C/c2_a.err" || -s "$TMPDIR_C/c2_b.err" ]]; then
  echo "FALHA CONC-2: erro SQL em corrida idempotente:" >&2
  cat "$TMPDIR_C/c2_a.err" "$TMPDIR_C/c2_b.err" >&2
  exit 1
fi
C2_A="$(cat "$TMPDIR_C/c2_a.out")"
C2_B="$(cat "$TMPDIR_C/c2_b.out")"
C2_ROWS="$("${PSQL[@]}" -tAq -c "select count(*) from private.fila_listas44 where aluno='46200000-0000-0000-0000-000000000012'")"
if [[ "$C2_A" != "$C2_B" || "$C2_ROWS" -ne 1 ]]; then
  echo "FALHA CONC-2: respostas divergentes ou duplicação ($C2_A vs $C2_B, rows=$C2_ROWS)" >&2
  exit 1
fi
echo "CONC-2 OK: idempotência concorrente mesma chave -> 1 linha, mesma resposta $C2_A"

# -----------------------------------------------------------------------------
# Concorrência 3: 2 alunos disputando o último slot global (max_em_andamento = 1)
# -----------------------------------------------------------------------------
"${PSQL[@]}" -q -c "update private.fila_listas44 set estado='concluido', ticket=null, concluido_em=statement_timestamp() where estado in ('pendente','executando'); update private.limites_globais46 set max_em_andamento=1 where id=true;"

"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000013'; select public.gerar_lista45(gen_random_uuid(), 1, true);" >"$TMPDIR_C/c3_a.out" 2>"$TMPDIR_C/c3_a.err" &
P1=$!
"${PSQL[@]}" -tAq -c "set local role authenticated; set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000014'; select public.gerar_lista45(gen_random_uuid(), 1, true);" >"$TMPDIR_C/c3_b.out" 2>"$TMPDIR_C/c3_b.err" &
P2=$!
wait "$P1" "$P2"

C3_ALL="$(cat "$TMPDIR_C/c3_a.out" "$TMPDIR_C/c3_b.out")"
C3_OK="$(printf '%s\n' "$C3_ALL" | grep -c '"estado"' || true)"
C3_FULL="$(printf '%s\n' "$C3_ALL" | grep -c '"FILA_CHEIA"' || true)"
C3_INFLIGHT="$("${PSQL[@]}" -tAq -c "select count(*) from private.fila_listas44 where estado in ('pendente','executando')")"
if [[ "$C3_OK" -ne 1 || "$C3_FULL" -ne 1 || "$C3_INFLIGHT" -ne 1 ]]; then
  echo "FALHA CONC-3: esperado 1 aceito, 1 FILA_CHEIA, inflight=1; obtido ok=$C3_OK full=$C3_FULL inflight=$C3_INFLIGHT" >&2
  echo "$C3_ALL" >&2
  exit 1
fi
"${PSQL[@]}" -q -c "update private.limites_globais46 set max_em_andamento=8 where id=true;"
echo "CONC-3 OK: disputa último slot global -> 1 aceito, 1 FILA_CHEIA, inflight=1"

# -----------------------------------------------------------------------------
# Concorrência 4: corrida real entre entregar_pdf44 e acessos_individuais43 (downgrade/revogação)
# Garante 0 deadlock e invariante pós-corrida: se revogado/rebaixado antes da entrega, estado='falhou';
# se entregue antes, não há erro nem corrupção. Também testa cenário determinístico com hold de lock!
# -----------------------------------------------------------------------------
TOKEN_RACE="$("${PSQL[@]}" -tAq <<'SQL'
update private.acessos_individuais42 set modalidade_gerador='pago'
 where aluno_id='46200000-0000-0000-0000-000000000015' and recurso='gerador';
insert into private.fila_listas44 (aluno, chave, filtros, estado, concluido_em)
select '46200000-0000-0000-0000-000000000015', gen_random_uuid(),
       jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
       'concluido', statement_timestamp()
from generate_series(1, 3);
with novo as (
  insert into private.fila_listas44 (aluno, chave, filtros, estado, tentativa, tentativas, vence_em)
  values (
    '46200000-0000-0000-0000-000000000015', gen_random_uuid(),
    jsonb_build_object('ids', array['Q000017'], 'repetir', true, 'hash_pacote',(select hash_pacote from private.catalogo_gerador46 where edicao='GP45-1'), 'edicao', 'GP45-1'),
    'executando', gen_random_uuid(), 1, statement_timestamp() + interval '100 seconds'
  ) returning tentativa
)
select tentativa from novo;
SQL
)"

PDF_B64="$(python3 -c 'import base64; print(base64.b64encode((b"%PDF-1.4 race " + b"R"*120 + b"\n%%EOF\n")).decode())')"

# Sessão A segura o lock via acessos_individuais43 (downgrade para cortesia) em transação e dá commit após 0.3s;
# Sessão B dispara entregar_pdf44 enquanto A segura o lock -> B bloqueia no advisory lock, lê cortesia(3) e RECUSA!
"${PSQL[@]}" -q >"$TMPDIR_C/c4_prof.out" 2>"$TMPDIR_C/c4_prof.err" <<'SQL' &
begin;
set local role authenticated;
set local request.jwt.claim.sub='46200000-0000-0000-0000-000000000001';
select public.acessos_individuais43('46200000-0000-0000-0000-000000000015', 'gerador', true, null, 'cortesia');
select pg_sleep(0.35);
commit;
SQL
P1=$!

sleep 0.1
"${PSQL[@]}" -tAq -c "set local role anon; select public.entregar_pdf44('$TOKEN_RACE'::uuid, '$PDF_B64');" >"$TMPDIR_C/c4_worker.out" 2>"$TMPDIR_C/c4_worker.err" &
P2=$!
wait "$P1" "$P2"

if [[ -s "$TMPDIR_C/c4_prof.err" || -s "$TMPDIR_C/c4_worker.err" ]]; then
  echo "FALHA CONC-4: erro ou deadlock em corrida downgrade vs entregar_pdf44:" >&2
  cat "$TMPDIR_C/c4_prof.err" "$TMPDIR_C/c4_worker.err" >&2
  exit 1
fi
C4_RES="$(cat "$TMPDIR_C/c4_worker.out")"
C4_CONCL="$( "${PSQL[@]}" -tAq -c "select count(*) from private.fila_listas44 where aluno='46200000-0000-0000-0000-000000000015' and estado='concluido'" )"
if [[ "$C4_RES" != "f" || "$C4_CONCL" -ne 3 ]]; then
  echo "FALHA CONC-4: esperado entregar_pdf44=f e concluidas=3, obtido res=$C4_RES concl=$C4_CONCL" >&2
  exit 1
fi
echo "CONC-4 OK: corrida downgrade vs entregar_pdf44 serializada sem deadlock (entregue=$C4_RES, concluidas=$C4_CONCL)"

# Duas ordens reais. O primeiro escritor só solta a trava após observar o segundo em espera.
for ordem in entrega retirada; do
  token=$("${PSQL[@]}" -tAq <<SQL
update private.acessos_individuais42 set modalidade_gerador='pago'
 where aluno_id='46200000-0000-0000-0000-000000000015' and recurso='gerador';
insert into private.catalogo_gerador46(edicao,hash_pacote,questoes)
 select 'teste-$ordem',hash_pacote,questoes from private.catalogo_gerador46 where edicao='GP45-1';
insert into private.fila_listas44(aluno,chave,filtros,estado,tentativa,tentativas,vence_em)
 select '46200000-0000-0000-0000-000000000015',gen_random_uuid(),
 jsonb_build_object('ids',array['Q000016'],'edicao',edicao,'hash_pacote',hash_pacote),
 'executando',gen_random_uuid(),1,now()+interval '100 seconds'
 from private.catalogo_gerador46 where edicao='teste-$ordem' returning tentativa;
SQL
)
  entrega="select public.entregar_pdf44('$token','$PDF_B64');"
  retirada="update private.catalogo_gerador46 set retirado_em=now() where edicao='teste-$ordem';"
  primeiro=$entrega segundo=$retirada esperado=t
  if [[ $ordem == retirada ]]; then primeiro=$retirada segundo=$entrega esperado=f; fi
  "${PSQL[@]}" -tAq >"$TMPDIR_C/primeiro" <<SQL &
begin;
$primeiro
\! touch "$TMPDIR_C/$ordem"
do \$\$
begin
  for i in 1..250 loop
    perform pg_stat_clear_snapshot();
    if exists(select from pg_stat_activity where pg_backend_pid()=any(pg_blocking_pids(pid))) then return; end if;
    perform pg_sleep(0.02);
  end loop;
  raise exception 'sem bloqueio real';
end \$\$;
commit;
SQL
  pid=$!
  for i in {1..250}; do [[ -f "$TMPDIR_C/$ordem" ]] && break; sleep .02; done
  "${PSQL[@]}" -tAq -c "$segundo" >"$TMPDIR_C/segundo"
  wait "$pid"
  [[ $(cat "$TMPDIR_C/primeiro" "$TMPDIR_C/segundo") == "$esperado" ]]
  echo "CONC OK: $ordem primeiro, entrega=$esperado"
done

# Limpeza dos dados fictícios de concorrência
"${PSQL[@]}" -q -c "delete from auth.users where id::text like '46200000-0000-0000-0000-0000000000%'; delete from private.destino45 where url='https://gp44-conc.a.run.app/pdf'; delete from vault.decrypted_secrets where id='46200000-0000-0000-0000-000000000099';"
