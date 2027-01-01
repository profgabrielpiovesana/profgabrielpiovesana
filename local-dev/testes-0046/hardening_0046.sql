-- Suíte funcional e de segurança da migração 0046 (hardening do gerador)
-- Valida que 100% dos contraexemplos da 0045 foram eliminados e todos os novos contratos funcionam.
begin;

insert into auth.users (id, email) values
  ('46100000-0000-0000-0000-000000000001', 'prof46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000011', 'julho46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000012', 'conta_pura46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000013', 'turma_sem46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000014', 'turma_manual46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000015', 'estorno46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000016', 'plano_ativo46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000017', 'plano_off46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000018', 'down46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000019', 'zumbi46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000020', 'retencao46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000021', 'catalogo46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000022', 'global46h@local.invalid'),
  ('46100000-0000-0000-0000-000000000023', 'mat_ok46h@local.invalid');

insert into public.professores (user_id) values ('46100000-0000-0000-0000-000000000001');

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
  ('46100000-0000-0000-0000-000000000011', 'Aluno Julho', 'julho46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000012', 'Conta Pura', 'conta_pura46h@local.invalid', true, false),
  ('46100000-0000-0000-0000-000000000013', 'Turma Sem Vinculo', 'turma_sem46h@local.invalid', true, false),
  ('46100000-0000-0000-0000-000000000014', 'Turma Com Liberacao', 'turma_manual46h@local.invalid', true, false),
  ('46100000-0000-0000-0000-000000000015', 'Estorno Recente', 'estorno46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000016', 'Plano Ativo', 'plano_ativo46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000017', 'Plano Off', 'plano_off46h@local.invalid', true, false),
  ('46100000-0000-0000-0000-000000000018', 'Downgrade', 'down46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000019', 'Zumbi', 'zumbi46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000020', 'Retencao', 'retencao46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000021', 'Catalogo', 'catalogo46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000022', 'Global', 'global46h@local.invalid', true, true),
  ('46100000-0000-0000-0000-000000000023', 'Matricula Regular Ok', 'mat_ok46h@local.invalid', true, true);

insert into vault.decrypted_secrets (id, name, decrypted_secret)
values ('46100000-0000-0000-0000-000000000099', 'gp46_test_secret', 'segredo-ficticio-hardening-0046')
on conflict (id) do update set decrypted_secret = excluded.decrypted_secret;

insert into private.destino45 (url, segredo)
values ('https://gp44-hardening.a.run.app/pdf', '46100000-0000-0000-0000-000000000099')
on conflict (url) do update set segredo = excluded.segredo;

insert into private.acessos_individuais42 (aluno_id, recurso, modalidade_gerador)
select user_id, 'gerador', 'pago'
from public.alunos
where user_id::text like '46100000-0000-0000-0000-0000000000%';

do $$
declare
  v_prof uuid := '46100000-0000-0000-0000-000000000001';
  v_julho uuid := '46100000-0000-0000-0000-000000000011';
  v_conta_pura uuid := '46100000-0000-0000-0000-000000000012';
  v_turma_sem uuid := '46100000-0000-0000-0000-000000000013';
  v_turma_man uuid := '46100000-0000-0000-0000-000000000014';
  v_estorno uuid := '46100000-0000-0000-0000-000000000015';
  v_plano_ok uuid := '46100000-0000-0000-0000-000000000016';
  v_plano_off uuid := '46100000-0000-0000-0000-000000000017';
  v_down uuid := '46100000-0000-0000-0000-000000000018';
  v_zumbi uuid := '46100000-0000-0000-0000-000000000019';
  v_ret uuid := '46100000-0000-0000-0000-000000000020';
  v_cat_al uuid := '46100000-0000-0000-0000-000000000021';
  v_glob_al uuid := '46100000-0000-0000-0000-000000000022';
  v_mat_ok uuid := '46100000-0000-0000-0000-000000000023';
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
  v_oferta uuid;
  v_fila uuid;
  v_oferta2 uuid;
  v_fila2 uuid;
  v_fatura uuid;
  v_turma uuid;
  v_resp jsonb;
  v_ticket_hash text;
  v_claim jsonb;
  v_id uuid;
  v_mat_id uuid;
  v_prazo timestamptz;
  v_pdf_ok text := encode(convert_to(rpad('%PDF-1.4 valido ', 140, 'B') || E'\n%%EOF\n', 'UTF8'), 'base64');
  v_pdf_eof_longe text := encode(convert_to('%PDF-1.4 %%EOF ' || repeat('X', 1500), 'UTF8'), 'base64');
  v_limpos integer;
begin
  -- =========================================================================
  -- 1) Reserva de julho pura: BLOQUEADA na 0046 (mas matrícula regular paga LIBERA)
  -- =========================================================================
  v_oferta := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Julho"}'::jsonb, 'individual', array['individual'], 'confirmado', 'individual', v_oferta)
  returning id into v_fila;

  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta, v_fila, v_prof, v_julho, 'julho46h@local.invalid',
    v_hoje - 60, v_hoje - 30, 30000,
    'Termo', 'individual', statement_timestamp() - interval '60 days', 'paga'
  );

  insert into public.mensalidades (
    aluno_id, pedido_avulso, descricao_avulsa, valor_centavos, vencimento,
    competencia, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_julho, gen_random_uuid(), 'Reserva julho', 6000, v_hoje - 1,
    null, null, 'cus_julho46h', statement_timestamp() - interval '1 day'
  ) returning id into v_fatura;

  insert into private.reservas_julho36 (
    aluno_id, ano, base_bruta_centavos, percentual, valor_centavos,
    modalidade, fatura_id, preserva_acesso_ate, status
  ) values (
    v_julho, extract(year from v_hoje)::int, 30000, 20, 6000,
    'individual', v_fatura, statement_timestamp() + interval '15 days', 'paga'
  );

  assert private.limite45(v_julho) = 0, 'T1: reserva de julho pura deve retornar 0';
  perform set_config('request.jwt.claim.sub', v_julho::text, true);
  assert public.minhas_listas45() is null, 'T1: minhas_listas45 deve retornar null na reserva de julho';

  -- Matrícula regular vigente (paga e dentro da cobertura) -> LIBERA
  v_oferta := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Mat Ok"}'::jsonb, 'individual', array['individual'], 'confirmado', 'individual', v_oferta)
  returning id into v_fila;

  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta, v_fila, v_prof, v_mat_ok, 'mat_ok46h@local.invalid',
    v_hoje - 5, v_hoje + 25, 30000,
    'Termo Ok', 'individual', statement_timestamp() - interval '5 days', 'paga'
  );
  assert private.limite45(v_mat_ok) = 5, 'T1b: matricula_link27 regular vigente deve retornar 5';

  -- =========================================================================
  -- 2) Conta sem vínculo financeiro e integrante de turmas37 sem respaldo
  -- =========================================================================
  assert private.limite45(v_conta_pura) = 0, 'T2a: conta pura sem vínculo deve retornar 0';

  insert into private.turmas37 (nome, modalidade, turno, formato, capacidade)
  values ('Turma Hardening', 'turma-enem', 'manha', 'online', 5)
  returning id into v_turma;

  insert into private.integrantes37 (turma, aluno, autor) values
    (v_turma, v_turma_sem, v_prof),
    (v_turma, v_turma_man, v_prof);

  assert private.limite45(v_turma_sem) = 0, 'T2b: integrante de turmas37 sem vínculo nem liberação deve retornar 0';

  -- Integrante de turmas37 COM liberação manual vigente -> PERMITIDO
  insert into private.liberacoes (aluno_id, ate) values (v_turma_man, v_hoje + 15);
  assert private.limite45(v_turma_man) = 5, 'T2c: integrante de turmas37 com liberação manual vigente deve retornar 5';

  -- Integrante de turmas37 COM fatura regular paga vigente (sem liberação manual) -> PERMITIDO
  delete from private.liberacoes where aluno_id = v_turma_man;
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_turma_man, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '15 days', 'cus_turma_man46', statement_timestamp()
  );
  assert private.limite45(v_turma_man) = 5, 'T2d: integrante de turmas37 com fatura regular paga vigente deve retornar 5';
  -- Se a fatura for estornada -> BLOQUEADO
  update public.mensalidades set estornado_em = statement_timestamp() where aluno_id = v_turma_man;
  assert private.limite45(v_turma_man) = 0, 'T2e: integrante de turmas37 com fatura estornada deve retornar 0';
  insert into private.liberacoes (aluno_id, ate) values (v_turma_man, v_hoje + 15);

  -- =========================================================================
  -- 3) Matrícula antiga paga + matrícula mais recente estornada/desistiu -> BLOQUEADA
  -- =========================================================================
  v_oferta := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Est 1"}'::jsonb, 'individual', array['individual'], 'confirmado', 'individual', v_oferta)
  returning id into v_fila;
  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta, v_fila, v_prof, v_estorno, 'estorno46h@local.invalid',
    v_hoje - 60, v_hoje - 30, 30000,
    'Termo 1', 'individual', statement_timestamp() - interval '60 days', 'paga'
  );

  v_oferta2 := gen_random_uuid();
  insert into private.fila27 (contato, modalidade, turnos, estado, escolhido, oferta_id)
  values ('{"nome":"Est 2"}'::jsonb, 'individual', array['individual'], 'desistiu', 'individual', v_oferta2)
  returning id into v_fila2;
  insert into private.matricula_link27 (
    oferta, pedido, professor, aluno, destinatario, inicio, proxima, total,
    termo, modalidade, aceito, situacao
  ) values (
    v_oferta2, v_fila2, v_prof, v_estorno, 'estorno46h@local.invalid',
    v_hoje - 10, v_hoje + 20, 30000,
    'Termo 2', 'individual', statement_timestamp() - interval '5 days', 'estornada'
  );

  -- Mesmo estando em turma e com liberação antiga, última matrícula estornada NÃO cai em fallback!
  insert into private.integrantes37 (turma, aluno, autor) values (v_turma, v_estorno, v_prof);
  insert into private.liberacoes (aluno_id, ate) values (v_estorno, v_hoje + 10);
  assert private.limite45(v_estorno) = 0, 'T3: matrícula mais recente estornada deve bloquear sem fallback';

  -- =========================================================================
  -- 4) Plano Pix ativo vs desativado / avulsa
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_plano_ok, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_pl_ok46', true),
    (v_plano_off, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_pl_off46', true);

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_plano_ok, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_pl_ok46', statement_timestamp()
  );

  -- Avulsa paga + cobranca_automatica=false NÃO concede acesso
  insert into public.mensalidades (
    aluno_id, competencia, descricao_avulsa, pedido_avulso, valor_centavos, vencimento,
    acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_plano_off, date_trunc('month', v_hoje)::date, 'Avulsa extra', gen_random_uuid(),
    10000, v_hoje, statement_timestamp() + interval '20 days', 'cus_pl_off46', statement_timestamp()
  );

  assert private.limite45(v_plano_ok) = 5, 'T4a: plano Pix ativo regular deve retornar 5';
  assert private.limite45(v_plano_off) = 0, 'T4b: cobranca_automatica=false + avulsa deve retornar 0';

  update private.planos_pix set ativo = false where aluno_id = v_plano_ok;
  assert private.limite45(v_plano_ok) = 0, 'T4c: plano Pix pausado (ativo=false) deve retornar 0';
  update private.planos_pix set ativo = true where aluno_id = v_plano_ok;

  -- Carência inicial de plano Pix ativo (sem fatura emitida ainda, dentro do prazo inicial) -> PERMITIDO
  delete from public.mensalidades where aluno_id = v_plano_ok;
  update private.planos_pix
     set inicio = date_trunc('month', v_hoje + 10)::date,
         dia = least(28, extract(day from v_hoje + 10)::int)
   where aluno_id = v_plano_ok;
  assert private.limite45(v_plano_ok) = 5, 'T4d: plano Pix ativo na carência inicial deve retornar 5';
  -- Restaura plano pago
  update private.planos_pix set inicio = date_trunc('month', v_hoje)::date, dia = 10 where aluno_id = v_plano_ok;
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_plano_ok, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_pl_ok46', statement_timestamp()
  );

  -- =========================================================================
  -- 5) Downgrade em trânsito (pago 5 -> cortesia 3) e revogação em trânsito
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_down, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_down46h', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_down, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_down46h', statement_timestamp()
  );

  for i in 1..3 loop
    insert into private.fila_listas44 (aluno, chave, filtros, estado, concluido_em)
    values (
      v_down, gen_random_uuid(),
      jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
      'concluido', statement_timestamp()
    );
  end loop;

  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  assert not (v_resp ? 'erro'), format('T5a gerar #4 falhou: %s', v_resp);
  v_id := (v_resp->>'id')::uuid;
  select ticket into strict v_ticket_hash from private.fila_listas44 where id = v_id;

  -- Professor rebaixa para cortesia (cota 3) ANTES de retirar_pdf44
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'cortesia');

  perform set_config('request.jwt.claim.sub', '', true);
  assert public.retirar_pdf44(v_ticket_hash) is null, 'T5b: retirar_pdf44 deve rejeitar 4a lista apos downgrade para cortesia';
  assert (select estado from private.fila_listas44 where id = v_id) = 'falhou', 'T5b: pedido 4 deve ficar falhou';

  -- Agora testa downgrade DEPOIS de retirar_pdf44 (durante executando, antes de entregar_pdf44)
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'pago');

  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  v_id := (v_resp->>'id')::uuid;
  select ticket into strict v_ticket_hash from private.fila_listas44 where id = v_id;

  perform set_config('request.jwt.claim.sub', '', true);
  v_claim := public.retirar_pdf44(v_ticket_hash);
  assert v_claim is not null and v_claim->>'edicao' = 'GP45-1', 'T5c: retirar_pdf44 deve retornar edicao';
  assert (v_claim->>'lista_id')::uuid = v_id, 'QR deve identificar o pedido, não a tentativa';

  -- Professor rebaixa para cortesia enquanto está em 'executando'
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'cortesia');

  perform set_config('request.jwt.claim.sub', '', true);
  assert public.entregar_pdf44((v_claim->>'token')::uuid, v_pdf_ok) is false,
    'T5d: entregar_pdf44 deve recusar 4a lista apos downgrade em transito';
  assert (select estado from private.fila_listas44 where id = v_id) = 'falhou', 'T5d: estado deve virar falhou';

  -- Revogação total em trânsito durante 'executando' também recusa entrega
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'pago');
  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  v_id := (v_resp->>'id')::uuid;
  select ticket into strict v_ticket_hash from private.fila_listas44 where id = v_id;
  perform set_config('request.jwt.claim.sub', '', true);
  v_claim := public.retirar_pdf44(v_ticket_hash);
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', false);
  perform set_config('request.jwt.claim.sub', '', true);
  assert public.entregar_pdf44((v_claim->>'token')::uuid, v_pdf_ok) is false,
    'T5d2: revogacao total em transito deve recusar entregar_pdf44';
  assert (select estado from private.fila_listas44 where id = v_id) = 'falhou', 'T5d2: estado deve virar falhou';

  -- Base64 inválido e %%EOF fora dos últimos 1024 bytes devem ser rejeitados sem exceção
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.acessos_individuais43(v_down, 'gerador', true, null, 'pago');
  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  select ticket into strict v_ticket_hash from private.fila_listas44 where id = (v_resp->>'id')::uuid;
  perform set_config('request.jwt.claim.sub', '', true);
  v_claim := public.retirar_pdf44(v_ticket_hash);
  assert public.entregar_pdf44((v_claim->>'token')::uuid, repeat('!@#', 60)) is false,
    'T5e: base64 invalido deve retornar false sem crash';

  perform set_config('request.jwt.claim.sub', v_down::text, true);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  select ticket into strict v_ticket_hash from private.fila_listas44 where id = (v_resp->>'id')::uuid;
  perform set_config('request.jwt.claim.sub', '', true);
  v_claim := public.retirar_pdf44(v_ticket_hash);
  assert public.entregar_pdf44((v_claim->>'token')::uuid, v_pdf_eof_longe) is false,
    'T5f: %%EOF fora dos ultimos 1024 bytes deve ser rejeitado';

  -- =========================================================================
  -- 6) Expiração alinhada (sem janela zumbi 120s-240s e executando vencido)
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_zumbi, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_zumbi46h', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_zumbi, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_zumbi46h', statement_timestamp()
  );

  insert into private.fila_listas44 (aluno, chave, filtros, estado, criado_em, ticket)
  values (
    v_zumbi, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000016'], 'repetir', true, 'edicao', 'GP45-1'),
    'pendente', statement_timestamp() - interval '125 seconds', 'ticket-zumbi-46'
  );
  insert into private.fila_listas44 (aluno, chave, filtros, estado, criado_em, vence_em, tentativa)
  values (
    v_zumbi, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000017'], 'repetir', true, 'edicao', 'GP45-1'),
    'executando', statement_timestamp() - interval '110 seconds', statement_timestamp() - interval '5 seconds', gen_random_uuid()
  );

  perform set_config('request.jwt.claim.sub', v_zumbi::text, true);
  v_resp := public.minhas_listas45();
  assert (v_resp->>'usadas')::int = 0, format('T6: pendente>120s e executando vencido devem expirar imediatamente: %s', v_resp);
  v_resp := public.gerar_lista45(gen_random_uuid(), 1, true);
  assert not (v_resp ? 'erro'), format('T6: aluno deve poder gerar nova lista imediatamente apos expiracao: %s', v_resp);

  -- =========================================================================
  insert into private.catalogo_gerador46(edicao,hash_pacote,questoes)
    select 'GP46-EXTRA','extra',questoes from private.catalogo_gerador46 where edicao='GP45-1';
  -- 7) primeira_autorizacao_download_em + retenção segura (limpar_pdfs_expirados46) + multi-edição
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_ret, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_ret46h', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_ret, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_ret46h', statement_timestamp()
  );

  insert into private.fila_listas44 (aluno, chave, filtros, estado, pdf, sha256, criado_em, concluido_em)
  values (
    v_ret, gen_random_uuid(),
    jsonb_build_object('ids', array['Q000016', 'Q000017'], 'repetir', false, 'edicao', 'GP46-EXTRA','hash_pacote','extra'),
    'concluido', decode(v_pdf_ok, 'base64'), encode(sha256(decode(v_pdf_ok, 'base64')), 'hex'),
    statement_timestamp() - interval '35 days', statement_timestamp() - interval '35 days'
  ) returning id into v_id;

  perform set_config('request.jwt.claim.sub', v_ret::text, true);
  v_resp := public.minhas_listas45();
  assert jsonb_array_length(v_resp->'itens') = 1
    and v_resp->'itens'->0->>'edicao' = 'GP46-EXTRA'
    and (v_resp->'itens'->0->>'baixavel')::boolean is true
    and (v_resp->'itens'->0->>'pdf_expirado')::boolean is false
    and (v_resp->'itens'->0->>'baixado')::boolean is false,
    format('T7a: item de outra edicao deve aparecer completo: %s', v_resp);

  -- Download grava primeira_autorizacao_download_em
  v_resp := public.minhas_listas45(v_id);
  assert v_resp->>'pdf' is not null, 'T7b: download deve retornar PDF';
  select primeira_autorizacao_download_em into v_prazo from private.fila_listas44 where id = v_id;
  assert v_prazo is not null, 'T7b: primeira_autorizacao_download_em deve ser gravado';

  -- Limpeza de retenção (>30 dias) zera pdf, marca pdf_expirado_em e preserva histórico + ineditismo
  v_limpos := private.limpar_pdfs_expirados46(30);
  assert v_limpos >= 1, format('T7c: esperado >=1 pdf limpo, obtido %s', v_limpos);
  assert (select pdf is null and pdf_expirado_em is not null and sha256 is not null and primeira_autorizacao_download_em = v_prazo
          from private.fila_listas44 where id = v_id),
    'T7c: limpeza deve zerar apenas pdf e preservar metadados';
  assert public.minhas_listas45(v_id) is null, 'T7d: PDF expirado nao deve mais ser baixavel';

  v_resp := public.minhas_listas45();
  assert (v_resp->'itens'->0->>'pdf_expirado')::boolean is true
    and (v_resp->'itens'->0->>'baixavel')::boolean is false
    and (v_resp->'itens'->0->>'baixado')::boolean is true
    and (v_resp->>'disponiveis_ineditas')::int = 12,
    format('T7e: PDF expirado preserva historico e ineditismo (14-2=12): %s', v_resp);

  -- =========================================================================
  -- 8) Catálogo versionado (desativar questão + edição retirada) + cobertura_entrega46 (C4-A)
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_cat_al, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_cat46h', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_cat_al, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_cat46h', statement_timestamp()
  );

  -- Publica material e vincula ao aluno + entrega de turma (destinos37)
  insert into public.materiais_privados (id, titulo, disciplina, tipo, publico, publicado, object_path, nome_original, data_referencia)
  values (gen_random_uuid(), 'Lista Enviada C4A', 'matematica', 'lista', 'individual', true, '00000000-0000-0000-0000-000000000046.pdf', 'lista-c4a.pdf', v_hoje)
  returning id into v_mat_id;
  insert into public.acessos_materiais (material_id, aluno_id) values (v_mat_id, v_cat_al);
  insert into private.entregas37 (material, turma, versao, titulo, caminho, autor)
  values (v_mat_id, v_turma, 1, 'Lista Enviada C4A', '00000000-0000-0000-0000-000000000046.pdf', v_prof);
  insert into private.destinos37 (material, aluno, cobertura_pendente) values (v_mat_id, v_cat_al, true);

  perform set_config('request.jwt.claim.sub', v_cat_al::text, true);
  assert (public.minhas_listas45()->>'disponiveis_ineditas')::int=0;
  assert private.registrar_cobertura_entrega46(v_mat_id, array['Q000016', 'Q000017', 'Q000018']) = 3,
    'T8a: registrar_cobertura_entrega46 deve retornar 3';
  assert (select cobertura_pendente from private.destinos37 where material = v_mat_id and aluno = v_cat_al) is false,
    'T8a: cobertura_pendente deve virar false';

  -- Desativa Q000019 no catálogo ativo (restam 13 ativas no estoque, e 10 inéditas para v_cat_al)
  update private.catalogo_gerador46
     set questoes = (
       select jsonb_agg(
         case when q->>'id' = 'Q000019' then jsonb_set(q, '{ativa}', 'false'::jsonb) else q end
       )
       from jsonb_array_elements(questoes) as q
     )
   where edicao = 'GP45-1';

  perform set_config('request.jwt.claim.sub', v_cat_al::text, true);
  v_resp := public.minhas_listas45();
  assert (v_resp->>'total_estoque')::int = 13 and (v_resp->>'disponiveis_ineditas')::int = 10,
    format('T8b: esperado total_estoque=13 e disponiveis_ineditas=10, obtido %s', v_resp);

  begin
    perform private.registrar_cobertura_entrega46(v_mat_id,array['Q000018']);
    raise exception 'aceitou mapa truncado';
  exception when raise_exception then assert sqlerrm='MAPA_DIVERGENTE_NOVA_EDICAO'; end;
  assert private.registrar_cobertura_entrega46(v_mat_id,array['Q000018','Q000016','Q000017'])=3;
  -- Outra entrega, outro destinatário. O histórico antigo sobrevive à despublicação.
  begin
    update public.materiais_privados set publicado=false where id=v_mat_id;
    delete from public.acessos_materiais where material_id=v_mat_id;
    insert into public.materiais_privados(id,titulo,disciplina,tipo,publico,publicado,object_path,nome_original,data_referencia)
    values(gen_random_uuid(),'Nova edição','matematica','lista','individual',true,'00000000-0000-0000-0000-000000000047.pdf','nova.pdf',v_hoje)
    returning id into v_mat_id;
    insert into private.entregas37(material,turma,versao,titulo,caminho,autor)
    values(v_mat_id,v_turma,2,'Nova edição','00000000-0000-0000-0000-000000000047.pdf',v_prof);
    insert into private.destinos37 values(v_mat_id,v_ret,true);
    assert private.registrar_cobertura_entrega46(v_mat_id,array['Q000020'])=1;
    assert (public.minhas_listas45()->>'disponiveis_ineditas')::int=10;
    perform set_config('request.jwt.claim.sub',v_ret::text,true);
    assert (public.minhas_listas45()->>'disponiveis_ineditas')::int=10; -- 16,17 e 20
    raise sqlstate 'Z0046';
  exception when sqlstate 'Z0046' then null; end;
  -- Desativação individual antes de retirar o pedido.
  begin
    v_resp:=public.gerar_lista45(gen_random_uuid(),1,false);
    v_id:=(v_resp->>'id')::uuid;
    select ticket into strict v_ticket_hash from private.fila_listas44 where id=v_id;
    update private.catalogo_gerador46 c set questoes=(
      select jsonb_agg(case when q->>'id'=(select filtros->'ids'->>0 from private.fila_listas44 where id=v_id)
                            then q || '{"ativa":false}'::jsonb else q end order by i)
      from jsonb_array_elements(c.questoes) with ordinality t(q,i))
    where edicao='GP45-1';
    assert public.retirar_pdf44(v_ticket_hash) is null;
    assert (select estado='falhou' from private.fila_listas44 where id=v_id);
    raise sqlstate 'Z0046';
  exception when sqlstate 'Z0046' then null; end;
  assert (public.minhas_listas45()->>'disponiveis_ineditas')::int=10;
  begin
  v_resp:=public.gerar_lista45(gen_random_uuid(),1,false);
  v_id:=(v_resp->>'id')::uuid;
  select ticket into strict v_ticket_hash from private.fila_listas44 where id=v_id;
  v_claim:=public.retirar_pdf44(v_ticket_hash);
  assert length(v_claim->>'hash_pacote')=64;
  begin
    update private.catalogo_gerador46 set ativo=false,retirado_em=statement_timestamp() where edicao='GP45-1';
    assert public.entregar_pdf44((v_claim->>'token')::uuid,v_pdf_ok) is false;
    assert (select estado='falhou' from private.fila_listas44 where id=v_id);
    raise sqlstate 'Z0046';
  exception when sqlstate 'Z0046' then null; end;
  assert public.entregar_pdf44((v_claim->>'token')::uuid,v_pdf_ok);
  update private.catalogo_gerador46 set ativo=false where edicao='GP45-1';
  assert public.minhas_listas45(v_id) ? 'pdf';
  -- Retirar edição ativa -> MANUTENCAO
  update private.catalogo_gerador46 set ativo = false, retirado_em = statement_timestamp() where edicao = 'GP45-1';
  assert public.gerar_lista45(gen_random_uuid(), 1, false)->>'erro' = 'MANUTENCAO',
    'T8c: sem edicao ativa deve retornar MANUTENCAO';
  assert public.minhas_listas45(v_id) is null;
  raise sqlstate 'Z0046';
  exception when sqlstate 'Z0046' then null; end;

  -- =========================================================================
  -- 9) Limite global: ativo=false, max_em_andamento, max_hora, max_dia
  -- =========================================================================
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo)
  values (v_glob_al, date_trunc('month', v_hoje)::date, 10, 25000, 'cus_glob46h', true);
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_glob_al, date_trunc('month', v_hoje)::date, 25000, v_hoje,
    statement_timestamp() + interval '20 days', 'cus_glob46h', statement_timestamp()
  );

  perform set_config('request.jwt.claim.sub', v_glob_al::text, true);

  update private.limites_globais46 set ativo = false where id = true;
  assert public.gerar_lista45(gen_random_uuid(), 1, true)->>'erro' = 'MANUTENCAO', 'T9a: global ativo=false -> MANUTENCAO';
  update private.limites_globais46 set ativo = true where id = true;

  -- Já existe pelo menos 1 pedido em andamento (v_zumbi), então max_em_andamento=1 -> FILA_CHEIA
  update private.limites_globais46 set max_em_andamento = 1 where id = true;
  assert public.gerar_lista45(gen_random_uuid(), 1, true)->>'erro' = 'FILA_CHEIA', 'T9b: max_em_andamento=1 -> FILA_CHEIA';
  update private.limites_globais46 set max_em_andamento = 8 where id = true;

  -- Já existem pedidos na última hora -> max_hora=1 -> LIMITE_GLOBAL
  update private.limites_globais46 set max_hora = 1 where id = true;
  assert public.gerar_lista45(gen_random_uuid(), 1, true)->>'erro' = 'LIMITE_GLOBAL', 'T9c: max_hora -> LIMITE_GLOBAL';
  update private.limites_globais46 set max_hora = 60, max_dia = 1 where id = true;
  assert public.gerar_lista45(gen_random_uuid(), 1, true)->>'erro' = 'LIMITE_GLOBAL', 'T9d: max_dia -> LIMITE_GLOBAL';
  update private.limites_globais46 set max_dia = 250 where id = true;

  raise notice 'HARDENING-0046 FUNCIONAL OK (T1..T9)';
end $$;

-- =============================================================================
-- 10) Auditoria de privilégios e RLS para anon e authenticated
-- =============================================================================
do $$
begin
  assert not has_schema_privilege('anon', 'private', 'USAGE');
  assert not has_function_privilege('authenticated', 'private.limite45(uuid)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.limite45()', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.cota_gerador46(uuid)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.acesso_individual46(uuid,text)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.expirar_fila46(uuid)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.expirar_fila_global46()', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.limpar_pdfs_expirados46(integer)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'private.registrar_cobertura_entrega46(uuid,text[])', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.retirar_pdf44(text)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.entregar_pdf44(uuid,text)', 'EXECUTE');
  assert not has_table_privilege('authenticated', 'private.catalogo_gerador46', 'SELECT');
  assert not has_table_privilege('authenticated', 'private.cobertura_entrega46', 'SELECT');
  assert not has_table_privilege('authenticated', 'private.limites_globais46', 'SELECT');
  assert not has_table_privilege('authenticated', 'private.fila_listas44', 'SELECT');

  assert not has_function_privilege('anon', 'private.limite45(uuid)', 'EXECUTE');
  assert not has_function_privilege('anon', 'private.cota_gerador46(uuid)', 'EXECUTE');
  assert not has_function_privilege('anon', 'private.limpar_pdfs_expirados46(integer)', 'EXECUTE');
  assert not has_function_privilege('anon', 'private.registrar_cobertura_entrega46(uuid,text[])', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.minhas_listas45(uuid)', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.gerar_lista45(uuid,integer,boolean)', 'EXECUTE');
  assert not has_function_privilege('anon', 'public.acessos_individuais43(uuid,text,boolean,date,text)', 'EXECUTE');
  assert has_function_privilege('anon', 'public.retirar_pdf44(text)', 'EXECUTE');
  assert has_function_privilege('anon', 'public.entregar_pdf44(uuid,text)', 'EXECUTE');
  assert not has_table_privilege('anon', 'private.catalogo_gerador46', 'SELECT');
  assert not has_table_privilege('anon', 'private.cobertura_entrega46', 'SELECT');
  assert not has_table_privilege('anon', 'private.limites_globais46', 'SELECT');
  raise notice 'HARDENING-0046 PRIVILEGIOS E RLS OK (T10)';
end $$;

set local role authenticated;
do $$
begin
  begin
    perform 1 from private.catalogo_gerador46;
    raise exception 'authenticated leu private.catalogo_gerador46';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from private.limites_globais46;
    raise exception 'authenticated leu private.limites_globais46';
  exception when insufficient_privilege then null;
  end;
  begin
    perform private.limpar_pdfs_expirados46(1);
    raise exception 'authenticated executou limpar_pdfs_expirados46';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

rollback;
