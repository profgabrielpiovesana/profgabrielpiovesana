-- Reprodução dos contraexemplos reais na migração 0045 (commit 20030d7)
-- Executado ANTES de aplicar a migração 0046.
-- Cada bloco prova (via ASSERT) que o defeito existe de fato na 0045.
begin;

-- Infraestrutura mínima de teste (fictícia)
insert into auth.users (id, email) values
  ('46000000-0000-0000-0000-000000000001', 'prof46@local.invalid'),
  ('46000000-0000-0000-0000-000000000011', 'julho46@local.invalid'),
  ('46000000-0000-0000-0000-000000000012', 'turma_sem_vinculo46@local.invalid'),
  ('46000000-0000-0000-0000-000000000013', 'estorno_recente46@local.invalid'),
  ('46000000-0000-0000-0000-000000000014', 'plano_legado_off46@local.invalid'),
  ('46000000-0000-0000-0000-000000000015', 'downgrade46@local.invalid'),
  ('46000000-0000-0000-0000-000000000016', 'zumbi46@local.invalid'),
  ('46000000-0000-0000-0000-000000000017', 'download46@local.invalid'),
  ('46000000-0000-0000-0000-000000000018', 'edicao46@local.invalid');

insert into public.professores (user_id) values ('46000000-0000-0000-0000-000000000001');

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
  ('46000000-0000-0000-0000-000000000011', 'Aluno Julho', 'julho46@local.invalid', true, true),
  ('46000000-0000-0000-0000-000000000012', 'Aluno Turma Sem Vinculo', 'turma_sem_vinculo46@local.invalid', true, false),
  ('46000000-0000-0000-0000-000000000013', 'Aluno Estorno Recente', 'estorno_recente46@local.invalid', true, true),
  ('46000000-0000-0000-0000-000000000014', 'Aluno Plano Legado Off', 'plano_legado_off46@local.invalid', true, false),
  ('46000000-0000-0000-0000-000000000015', 'Aluno Downgrade', 'downgrade46@local.invalid', true, true),
  ('46000000-0000-0000-0000-000000000016', 'Aluno Zumbi', 'zumbi46@local.invalid', true, true),
  ('46000000-0000-0000-0000-000000000017', 'Aluno Download', 'download46@local.invalid', true, true),
  ('46000000-0000-0000-0000-000000000018', 'Aluno Edicao', 'edicao46@local.invalid', true, true);

insert into vault.decrypted_secrets (id, name, decrypted_secret)
values ('46000000-0000-0000-0000-000000000099', 'gp45_test_secret', 'segredo-ficticio-teste-0046')
on conflict (id) do update set decrypted_secret = excluded.decrypted_secret;

insert into private.destino45 (url, segredo)
values ('https://gp44-teste.a.run.app/pdf', '46000000-0000-0000-0000-000000000099')
on conflict (url) do update set segredo = excluded.segredo;

-- Concede acesso ao gerador (pago = 5) a todos os alunos de contraexemplo
insert into private.acessos_individuais42 (aluno_id, recurso, modalidade_gerador)
select user_id, 'gerador', 'pago'
from public.alunos
where user_id in (
  '46000000-0000-0000-0000-000000000011',
  '46000000-0000-0000-0000-000000000012',
  '46000000-0000-0000-0000-000000000013',
  '46000000-0000-0000-0000-000000000014',
  '46000000-0000-0000-0000-000000000015',
  '46000000-0000-0000-0000-000000000016',
  '46000000-0000-0000-0000-000000000017',
  '46000000-0000-0000-0000-000000000018'
);

do $$
declare
  v_prof uuid := '46000000-0000-0000-0000-000000000001';
  v_julho uuid := '46000000-0000-0000-0000-000000000011';
  v_turma_aluno uuid := '46000000-0000-0000-0000-000000000012';
  v_estorno uuid := '46000000-0000-0000-0000-000000000013';
  v_legado_off uuid := '46000000-0000-0000-0000-000000000014';
  v_down uuid := '46000000-0000-0000-0000-000000000015';
  v_zumbi uuid := '46000000-0000-0000-0000-000000000016';
  v_dl uuid := '46000000-0000-0000-0000-000000000017';
  v_ed uuid := '46000000-0000-0000-0000-000000000018';
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_fila uuid;
  v_oferta uuid;
  v_fila2 uuid;
  v_oferta2 uuid;
  v_fatura uuid;
  v_turma uuid;
  v_lim integer;
  v_resp jsonb;
  v_ticket_raw text;
  v_ticket_hash text;
  v_claim jsonb;
  v_pdf_b64 text := encode(convert_to(rpad('%PDF-1.4 teste ', 120, 'A') || E'\n%%EOF\n', 'UTF8'), 'base64');
  v_delivered boolean;
  v_count integer;
  v_id uuid;
begin
  -- =========================================================================
  -- CE-1: Reserva de julho (reservas_julho36) permite gerar lista na 0045
  -- =========================================================================
  v_oferta := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Julho"}'::jsonb, 'individual', array['individual'], 'confirmado', 'individual', v_oferta)
  returning id into v_fila;

  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta, v_fila, v_prof, v_julho, 'julho46@local.invalid',
    v_hoje - 60, v_hoje - 30, 30000,
    'Termo teste', 'individual', statement_timestamp() - interval '60 days', 'paga'
  );

  insert into public.mensalidades (
    aluno_id, pedido_avulso, descricao_avulsa, valor_centavos, vencimento,
    competencia, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_julho, gen_random_uuid(), 'Reserva opcional de vaga — Recesso 07', 6000, v_hoje - 1,
    null, null, 'cus_julho46', statement_timestamp() - interval '1 day'
  ) returning id into v_fatura;

  insert into private.reservas_julho36 (
    aluno_id, ano, base_bruta_centavos, percentual, valor_centavos,
    modalidade, fatura_id, preserva_acesso_ate, status
  ) values (
    v_julho, extract(year from v_hoje)::int, 30000, 20, 6000,
    'individual', v_fatura, statement_timestamp() + interval '15 days', 'paga'
  );

  perform set_config('request.jwt.claim.sub', v_julho::text, true);
  v_lim := private.limite45();
  assert v_lim = 5, format('CE-1 esperado limite45=5 na 0045 (bug reserva julho), obtido %s', v_lim);
  raise notice 'REPRO-0045 CE-1 CONFIRMADO: reserva de julho pura retornou limite45() = %', v_lim;

  -- =========================================================================
  -- CE-2: Integrante de turmas37 sem vínculo financeiro válido / conta legada
  -- =========================================================================
  insert into private.turmas37 (nome, modalidade, turno, formato, capacidade)
  values ('Turma CE2', 'turma-enem', 'manha', 'online', 5)
  returning id into v_turma;

  insert into private.integrantes37 (turma, aluno, autor)
  values (v_turma, v_turma_aluno, v_prof);

  perform set_config('request.jwt.claim.sub', v_turma_aluno::text, true);
  v_lim := private.limite45();
  assert v_lim = 5, format('CE-2 esperado limite45=5 na 0045 (bug integrante sem vinculo), obtido %s', v_lim);
  raise notice 'REPRO-0045 CE-2 CONFIRMADO: integrante turmas37 sem vínculo financeiro retornou limite45() = %', v_lim;

  -- =========================================================================
  -- CE-3: Matrícula antiga paga + matrícula mais recente estornada/não confirmada
  -- (com liberação manual ou turma ativa, cláusula 1 da 0045 lê a matrícula antiga!)
  -- =========================================================================
  v_oferta := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Estorno 1"}'::jsonb, 'individual', array['individual'], 'confirmado', 'individual', v_oferta)
  returning id into v_fila;

  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta, v_fila, v_prof, v_estorno, 'estorno_recente46@local.invalid',
    v_hoje - 60, v_hoje - 30, 30000,
    'Termo 1', 'individual', statement_timestamp() - interval '60 days', 'paga'
  );

  v_oferta2 := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Estorno 2"}'::jsonb, 'individual', array['individual'], 'desistiu', 'individual', v_oferta2)
  returning id into v_fila2;

  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta2, v_fila2, v_prof, v_estorno, 'estorno_recente46@local.invalid',
    v_hoje - 10, v_hoje + 20, 30000,
    'Termo 2', 'individual', statement_timestamp() - interval '5 days', 'estornada'
  );

  -- Liberação manual antiga ainda ativa faz direito_link27() retornar acesso_valido=true
  -- e cláusula 1 de 0045 aceita m1 (antiga paga) ignorando que m2 (mais recente) foi estornada!
  insert into private.liberacoes (aluno_id, ate) values (v_estorno, v_hoje + 10);

  perform set_config('request.jwt.claim.sub', v_estorno::text, true);
  v_lim := private.limite45();
  assert v_lim = 5, format('CE-3 esperado limite45=5 na 0045 (bug matricula antiga + recente estornada), obtido %s', v_lim);
  raise notice 'REPRO-0045 CE-3 CONFIRMADO: matrícula antiga paga + mais recente estornada/desistiu retornou limite45() = %', v_lim;

  -- =========================================================================
  -- CE-4: Plano Pix legado com cobranca_automatica=false e fatura avulsa vinculada
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_legado_off, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_legado46', true);

  insert into public.mensalidades (
    aluno_id, competencia, descricao_avulsa, pedido_avulso, valor_centavos, vencimento,
    acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_legado_off, date_trunc('month', v_hoje)::date, 'Aula extra avulsa', gen_random_uuid(),
    10000, v_hoje, statement_timestamp() + interval '15 days', 'cus_legado46', statement_timestamp()
  );

  perform set_config('request.jwt.claim.sub', v_legado_off::text, true);
  v_lim := private.limite45();
  assert v_lim = 5, format('CE-4 esperado limite45=5 na 0045 (bug cobranca_automatica=false + avulsa), obtido %s', v_lim);
  raise notice 'REPRO-0045 CE-4 CONFIRMADO: plano Pix com cobranca_automatica=false e fatura avulsa retornou limite45() = %', v_lim;

  -- =========================================================================
  -- CE-5: Downgrade em trânsito (pago 5 -> cortesia 3) conclui 4ª lista acima da cota 3
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_down, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_down46', true);

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_down, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_down46', statement_timestamp()
  );

  -- 3 listas já concluídas hoje
  for i in 1..3 loop
    insert into private.fila_listas44 (aluno, chave, filtros, estado, concluido_em)
    values (
      v_down, gen_random_uuid(),
      jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
      'concluido', statement_timestamp()
    );
  end loop;

  -- Aluno inicia 4ª lista ainda como Pago (limite 5)
  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  assert not (v_resp ? 'erro'), format('CE-5 gerar_lista45 #4 falhou inesperadamente: %s', v_resp);

  -- Extrai ticket gravado na fila
  select ticket into strict v_ticket_hash
  from private.fila_listas44
  where id = (v_resp->>'id')::uuid;

  -- Professor rebaixa aluno para Cortesia (limite 3) enquanto a 4ª lista está em trânsito
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'cortesia');

  -- Worker retira e entrega a 4ª lista na 0045 (bug: só checa limite45() > 0!)
  perform set_config('request.jwt.claim.sub', '', true);
  v_claim := public.retirar_pdf44(v_ticket_hash);
  assert v_claim is not null, 'CE-5 esperado retirar_pdf44 aceitar 4a lista na 0045';
  v_delivered := public.entregar_pdf44((v_claim->>'token')::uuid, v_pdf_b64);
  assert v_delivered is true, 'CE-5 esperado entregar_pdf44 concluir 4a lista na 0045';

  select count(*) into v_count
  from private.fila_listas44
  where aluno = v_down and estado = 'concluido';
  assert v_count = 4, format('CE-5 esperado 4 listas concluidas sob cota cortesia 3 na 0045, obtido %s', v_count);
  raise notice 'REPRO-0045 CE-5 CONFIRMADO: downgrade pago(5)->cortesia(3) em trânsito concluiu % listas no mesmo dia', v_count;

  -- =========================================================================
  -- CE-6: Janela zumbi 120s-240s (e executando com vence_em vencido < 4 min)
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_zumbi, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_zumbi46', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_zumbi, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_zumbi46', statement_timestamp()
  );

  insert into private.fila_listas44 (aluno, chave, filtros, estado, criado_em, ticket)
  values (
    v_zumbi, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
    'pendente', statement_timestamp() - interval '130 seconds', 'ticket-zumbi-130s'
  ) returning id into v_id;

  -- Worker já NÃO consegue retirar (>120s)
  perform set_config('request.jwt.claim.sub', '', true);
  assert public.retirar_pdf44('ticket-zumbi-130s') is null, 'CE-6 worker nao deveria retirar >120s';

  -- Mas minhas_listas45() NÃO expira (<240s) e gerar_lista45 trava em AGUARDE!
  perform set_config('request.jwt.claim.sub', v_zumbi::text, true);
  v_resp := public.minhas_listas45();
  assert (v_resp->>'usadas')::int = 1, format('CE-6 esperado usadas=1 na janela zumbi, obtido %s', v_resp);
  assert public.gerar_lista45(gen_random_uuid(), 1, true)->>'erro' = 'AGUARDE', 'CE-6 esperado AGUARDE na janela zumbi';
  -- Idem para 'executando' com vence_em vencido antes de 4 minutos:
  update private.fila_listas44
     set estado = 'executando', ticket = null, tentativa = gen_random_uuid(),
         criado_em = statement_timestamp() - interval '110 seconds',
         vence_em = statement_timestamp() - interval '10 seconds'
   where id = v_id;
  v_resp := public.minhas_listas45();
  assert (v_resp->>'usadas')::int = 1 and (v_resp->'itens'->0->>'estado') = 'executando',
    format('CE-6b esperado executando com vence_em vencido permanecer preso na 0045, obtido %s', v_resp);
  raise notice 'REPRO-0045 CE-6 CONFIRMADO: pendente>120s e executando com vence_em vencido (<4min) ficam presos na janela zumbi (AGUARDE + cota presa)';

  -- =========================================================================
  -- CE-7: primeira_autorizacao_download_em nunca gravado por minhas_listas45(p_id)
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_dl, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_dl46', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_dl, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_dl46', statement_timestamp()
  );

  insert into private.fila_listas44 (aluno, chave, filtros, estado, pdf, sha256, concluido_em)
  values (
    v_dl, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
    'concluido', decode(v_pdf_b64, 'base64'), encode(sha256(decode(v_pdf_b64, 'base64')), 'hex'), statement_timestamp()
  ) returning id into v_id;

  perform set_config('request.jwt.claim.sub', v_dl::text, true);
  v_resp := public.minhas_listas45(v_id);
  assert v_resp->>'pdf' is not null, 'CE-7 esperado PDF retornado por minhas_listas45(p_id)';
  assert (select primeira_autorizacao_download_em from private.fila_listas44 where id = v_id) is null,
    'CE-7 esperado primeira_autorizacao_download_em permanecer NULL na 0045';
  raise notice 'REPRO-0045 CE-7 CONFIRMADO: minhas_listas45(p_id) entregou PDF mantendo primeira_autorizacao_download_em = NULL';

  -- =========================================================================
  -- CE-8: Edição hardcoded 'GP45-1' — lista de outra edição conta em usadas mas some de itens
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_ed, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_ed46', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_ed, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_ed46', statement_timestamp()
  );

  insert into private.fila_listas44 (aluno, chave, filtros, estado, concluido_em)
  values (
    v_ed, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000016'], 'repetir', false, 'edicao', 'GP46-2'),
    'concluido', statement_timestamp()
  );

  perform set_config('request.jwt.claim.sub', v_ed::text, true);
  v_resp := public.minhas_listas45();
  assert (v_resp->>'usadas')::int = 1 and jsonb_array_length(v_resp->'itens') = 0,
    format('CE-8 esperado usadas=1 e itens=0 na 0045, obtido %s', v_resp);
  raise notice 'REPRO-0045 CE-8 CONFIRMADO: lista de edição GP46-2 contou em usadas=1 mas sumiu de itens=[]';

  -- =========================================================================
  -- CE-9: Ausência de limite global, catálogo versionado e retenção/limpeza de PDFs
  -- =========================================================================
  assert to_regclass('private.limites_globais46') is null, 'CE-9 esperado ausencia de limites_globais46 na 0045';
  assert to_regclass('private.catalogo_gerador46') is null, 'CE-9 esperado ausencia de catalogo_gerador46 na 0045';
  assert to_regclass('private.cobertura_entrega46') is null, 'CE-9 esperado ausencia de cobertura_entrega46 na 0045';
  assert not exists (
    select 1 from information_schema.columns
    where table_schema = 'private' and table_name = 'fila_listas44' and column_name = 'pdf_expirado_em'
  ), 'CE-9 esperado ausencia de pdf_expirado_em na 0045';
  raise notice 'REPRO-0045 CE-9 CONFIRMADO: ausência de limites globais, catálogo versionado, cobertura_entrega e retenção de PDFs';
end $$;

rollback;
