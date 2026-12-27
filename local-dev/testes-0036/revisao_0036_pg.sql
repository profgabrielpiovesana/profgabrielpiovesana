-- =============================================================================
-- SUÍTE REAL POSTGRESQL 16.16 PARA 202612260036_indicacoes_descontos_recorrentes.sql
-- EXECUTAR SOMENTE EM BANCO DESCARTÁVEL COM MIGRAÇÕES REAIS (0022, 0024-0030, 0032-0036)
-- =============================================================================
-- Cobertura com asserções estritas (DO $$ ... RAISE EXCEPTION $$):
--   0. RLS (ENABLE + FORCE) e REVOKE ALL nas 10 tabelas private.* da 0036;
--      RBAC real sob SET LOCAL ROLE anon e authenticated (aluno vs professor);
--      append-only em private.beneficios_historico.
--   1. Caso 1: Emissão atômica em private.reservar_pix, base bruta vs renovação líquida,
--      replay sem duplicação, preservação de avulso e de Pix emitido (divergencia_pix),
--      legado ambíguo, autoindicação, idempotência por acao_key e versão otimista.
--   2. Caso 2: 1a mensalidade quitada + próxima competência; fluxo real inscrever27 ->
--      definir_formato27 -> propor_matricula27 -> matricula27 -> pagamento/estorno
--      disparando recebimento_matricula27 + trg_matricula27_beneficios36; organizador_turma.
--   3. Caso 3: Feriados (estadual + municipal), vencimento efetivo, D+2 tolerância, D+3 perda,
--      regularização provada (maio 0% sem quitação; pagamento tardio D+8 mantém abril 0% e
--      recupera maio 10%), perda proporcional 3->2 (30%->20%), eventos fora de ordem + replay
--      + payload divergente, aviso único sem PII nem percentuais/deltas.
--   4. Caso 4: Faixa Pix 500-1000000 sem arredondar para o piso (500 com 10% -> 450,
--      aguardando_conferencia_valor, bloquearPix=true, ZERO Pix emitido).
--   5. Caso 5: Irmãos simétricos com logins distintos (respeitando alunos_email_key) e
--      mesmo responsável financeiro; par invertido bloqueado; A->B (5%/5%), A->C (10%/10%/10%),
--      inativar A (0%/5%/5%), reativar A + encerrar A->C (5%/5%/0%).
--   6. Caso 6: Recesso de julho vs legado; reserva opcional 20% em cobrança avulsa separada;
--      preservação de acesso em julho sem escalar privilégio de turma; agosto bloqueado sem
--      retorno_agosto_confirmado e liberado integral (com descontos elegíveis e sem abater 20%).
-- =============================================================================

\set ON_ERROR_STOP on

-- =============================================================================
-- 0) PROFESSOR BASE + RLS/GRANTS NAS 10 TABELAS PRIVATE.* + RBAC REAL (ANON/ALUNO/PROF)
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_rbac_aluno uuid := '10000000-0000-0000-0000-000000000001';
  v_tabela text;
  v_role text;
  v_priv text;
  v_rls boolean;
  v_force boolean;
  v_falhou boolean;
  v_res jsonb;
  v_tabelas text[] := array[
    'indicacoes_feriados',
    'planos_base_beneficios36',
    'matricula_beneficios36',
    'indicacoes_vinculos',
    'indicacoes_eventos_financeiros',
    'beneficios_competencia',
    'beneficios_historico',
    'avisos_beneficio',
    'indicacoes_acoes_idem',
    'reservas_julho36',
    'beneficios_competencia_params36'
  ];
begin
  insert into auth.users (id, email) values
    (v_prof, 'prof-teste@local.invalid'),
    (v_rbac_aluno, 'rbac-aluno@local.invalid')
  on conflict (id) do nothing;

  insert into public.professores (user_id) values (v_prof)
  on conflict do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_rbac_aluno, 'Aluno RBAC', 'rbac-aluno@local.invalid', true, false)
  on conflict (user_id) do nothing;

  -- 0.1 Verifica ENABLE + FORCE RLS e REVOKE ALL nas 10 tabelas private.*
  foreach v_tabela in array v_tabelas loop
    select c.relrowsecurity, c.relforcerowsecurity
    into v_rls, v_force
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relname = v_tabela;

    if not coalesce(v_rls, false) or not coalesce(v_force, false) then
      raise exception 'FALHA_RLS: private.% sem ENABLE+FORCE RLS', v_tabela;
    end if;

    foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
      foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE'] loop
        if has_table_privilege(v_role, 'private.' || v_tabela, v_priv) then
          raise exception 'FALHA_GRANT: role % possui % em private.%', v_role, v_priv, v_tabela;
        end if;
      end loop;
    end loop;
  end loop;

  -- 0.2 RBAC sob SET LOCAL ROLE anon
  perform set_config('request.jwt.claim.sub', '', true);
  v_falhou := false;
  begin
    set local role anon;
    perform public.indicacoes_painel('listar', '{}'::jsonb);
  exception when others then
    v_falhou := true;
  end;
  reset role;
  if not v_falhou then
    raise exception 'FALHA_RBAC_ANON: anon acessou indicacoes_painel';
  end if;

  v_falhou := false;
  begin
    set local role anon;
    perform public.meu_extrato_beneficios();
  exception when others then
    v_falhou := true;
  end;
  reset role;
  if not v_falhou then
    raise exception 'FALHA_RBAC_ANON: anon acessou meu_extrato_beneficios';
  end if;

  foreach v_tabela in array v_tabelas loop
    v_falhou := false;
    begin
      set local role anon;
      execute 'select 1 from private.' || quote_ident(v_tabela) || ' limit 1';
    exception when others then
      v_falhou := true;
    end;
    reset role;
    if not v_falhou then
      raise exception 'FALHA_RBAC_ANON: anon leu private.%', v_tabela;
    end if;
  end loop;

  -- 0.3 RBAC sob SET LOCAL ROLE authenticated (aluno)
  perform set_config('request.jwt.claim.sub', v_rbac_aluno::text, true);
  v_falhou := false;
  begin
    set local role authenticated;
    perform public.indicacoes_painel('listar', '{}'::jsonb);
  exception when others then
    v_falhou := true;
  end;
  reset role;
  if not v_falhou then
    raise exception 'FALHA_RBAC_ALUNO: aluno acessou indicacoes_painel';
  end if;

  foreach v_tabela in array v_tabelas loop
    v_falhou := false;
    begin
      set local role authenticated;
      execute 'select 1 from private.' || quote_ident(v_tabela) || ' limit 1';
    exception when others then
      v_falhou := true;
    end;
    reset role;
    if not v_falhou then
      raise exception 'FALHA_RBAC_ALUNO: aluno leu private.%', v_tabela;
    end if;
  end loop;

  set local role authenticated;
  v_res := public.meu_extrato_beneficios();
  reset role;
  if v_res is null or not (v_res ? 'competencias' and v_res ? 'historico' and v_res ? 'avisos') then
    raise exception 'FALHA_EXTRATO_ALUNO: estrutura invalida %', v_res;
  end if;

  -- 0.4 RBAC sob SET LOCAL ROLE authenticated (professor)
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  set local role authenticated;
  v_res := public.indicacoes_painel('listar', '{}'::jsonb);
  reset role;
  if v_res is null or not (v_res ? 'vinculos' and v_res ? 'competencias') then
    raise exception 'FALHA_RBAC_PROF: professor nao acessou indicacoes_painel %', v_res;
  end if;

  v_falhou := false;
  begin
    set local role authenticated;
    perform 1 from private.indicacoes_vinculos limit 1;
  exception when others then
    v_falhou := true;
  end;
  reset role;
  if not v_falhou then
    raise exception 'FALHA_RBAC_PROF: professor leu private.indicacoes_vinculos diretamente';
  end if;
end $$;

-- =============================================================================
-- 1) CASO 1: EMISSÃO ATÔMICA EM private.reservar_pix + BASE BRUTA + RENOVAÇÃO
--    LÍQUIDA + PIX EMITIDO & AVULSO PRESERVADOS + APPEND-ONLY + LEGADO AMBÍGUO
-- =============================================================================
do $$
declare
  v_prof   uuid := '00000000-0000-0000-0000-000000000001';
  v_ind    uuid := '11111111-1111-1111-1111-111111110101';
  v_rec    uuid := '11111111-1111-1111-1111-111111110102';
  v_liq    uuid := '11111111-1111-1111-1111-111111110103';
  v_leg    uuid := '11111111-1111-1111-1111-111111110104';
  v_leg_r  uuid := '11111111-1111-1111-1111-111111110105';
  v_res    jsonb;
  v_replay jsonb;
  v_avulso jsonb;
  v_avulso_id uuid;
  v_mar_id uuid;
  v_mar_val integer;
  v_mar_cnt integer;
  v_fila_cnt integer;
  v_bc     private.beneficios_competencia;
  v_leg_id uuid;
  v_leg_ver integer;
  v_falhou boolean;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_ind,   'c1-ind@local.invalid'),
    (v_rec,   'c1-rec@local.invalid'),
    (v_liq,   'c1-liq@local.invalid'),
    (v_leg,   'c1-leg@local.invalid'),
    (v_leg_r, 'c1-legr@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_ind,   'Caso1 Indicador', 'c1-ind@local.invalid', true, true),
    (v_rec,   'Caso1 Indicado',  'c1-rec@local.invalid', true, true),
    (v_liq,   'Caso1 Liquida',   'c1-liq@local.invalid', true, true),
    (v_leg,   'Caso1 Legado',    'c1-leg@local.invalid', true, true),
    (v_leg_r, 'Caso1 LegadoInd', 'c1-legr@local.invalid', true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_ind, date '2027-02-01', 10, 25000, 'cus_c1_ind', true),
    (v_liq, date '2027-03-01', 10, 22500, 'cus_c1_liq', true),
    (v_leg, date '2027-02-01', 10, 40000, 'cus_c1_leg', true)
  on conflict (aluno_id) do nothing;

  -- Configura bases explícitas: v_ind confiável, v_liq renovacao_liquida (não confiável)
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c1-cfg-ind-0001',
    'motivo', 'Base bruta confirmada caso 1',
    'aluno_id', v_ind,
    'valor_bruto_centavos', 25000,
    'base_confiavel', true,
    'origem_base', 'docente_confirmada',
    'recesso_julho', false
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c1-cfg-liq-0001',
    'motivo', 'Renovacao liquida sem base bruta',
    'aluno_id', v_liq,
    'valor_bruto_centavos', null,
    'base_confiavel', false,
    'origem_base', 'renovacao_liquida',
    'recesso_julho', false
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c1-cfg-leg-0001',
    'motivo', 'Base bruta legado caso 1',
    'aluno_id', v_leg,
    'valor_bruto_centavos', 40000,
    'base_confiavel', true,
    'origem_base', 'docente_confirmada',
    'recesso_julho', false
  ));

  -- 1a mensalidade paga em fevereiro para v_ind, v_rec, v_leg, v_leg_r
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_ind,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c1_ind',  timestamptz '2027-02-08 10:00:00-03'),
    (v_rec,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c1_rec',  timestamptz '2027-02-08 10:00:00-03'),
    (v_leg,   date '2027-02-01', 40000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c1_leg',  timestamptz '2027-02-08 10:00:00-03'),
    (v_leg_r, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c1_legr', timestamptz '2027-02-08 10:00:00-03')
  on conflict (aluno_id, competencia) do nothing;

  -- Cobrança avulsa em v_ind (deve permanecer intacta após reservar_pix)
  v_avulso := public.criar_pix_avulso(
    v_ind,
    '11111111-aaaa-1111-1111-111111110101'::uuid,
    'Material extra caso 1',
    9900,
    date '2027-03-20',
    false
  );
  v_avulso_id := (v_avulso->>'id')::uuid;

  -- Ajuste manual em maio (23000) + Pix mensal já emitido de 25000 em maio
  insert into private.valores_pix (aluno_id, mes, valor) values
    (v_ind, date '2027-05-01', 23000)
  on conflict (aluno_id, mes) do update set valor = excluded.valor;

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id
  ) values (
    v_ind, date '2027-05-01', 25000, date '2027-05-10', timestamptz '2027-06-13 00:00:00-03', 'cus_c1_ind'
  ) on conflict (aluno_id, competencia) do nothing;

  -- Autoindicação deve falhar
  v_falhou := false;
  begin
    perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
      'acao_key', 'c1-auto-0001',
      'motivo', 'Teste bloqueio autoindicacao',
      'tipo', 'indicacao_comum',
      'indicador_aluno_id', v_ind,
      'indicado_aluno_id', v_ind,
      'competencia_inicial', '2027-03-01'
    ));
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO1_AUTOINDICACAO: autoindicacao nao bloqueada';
  end if;

  -- Cria vínculo v_ind -> v_rec e testa replay idempotente + payload divergente
  v_res := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c1-vinc-ind-rec-0001',
    'motivo', 'Indicacao comum caso 1',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind,
    'indicado_aluno_id', v_rec,
    'competencia_inicial', '2027-03-01'
  ));
  v_replay := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c1-vinc-ind-rec-0001',
    'motivo', 'Indicacao comum caso 1',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind,
    'indicado_aluno_id', v_rec,
    'competencia_inicial', '2027-03-01'
  ));
  if coalesce((v_replay->>'replay')::boolean, false) is not true then
    raise exception 'FALHA_CASO1_IDEM: replay esperado true, obtido %', v_replay;
  end if;

  v_falhou := false;
  begin
    perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
      'acao_key', 'c1-vinc-ind-rec-0001',
      'motivo', 'Payload diferente na mesma acao_key',
      'tipo', 'indicacao_comum',
      'indicador_aluno_id', v_ind,
      'indicado_aluno_id', v_rec,
      'competencia_inicial', '2027-04-01'
    ));
  exception when others then
    if sqlerrm like '%ACAO_KEY_DIVERGENTE%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO1_IDEM_DIV: acao_key divergente nao rejeitada';
  end if;

  -- Recalcula março -> persiste 22500
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c1-recalc-mar-0001',
    'motivo', 'Recalculo marco caso 1',
    'aluno_id', v_ind,
    'competencia', '2027-03-01',
    'referencia_data', '2027-03-06'
  ));
  if (v_res->'calculo'->>'totalCentavos')::integer <> 22500
     or (v_res->'calculo'->>'descontoCentavos')::integer <> 2500
     or (v_res->'calculo'->>'percentualAplicado')::integer <> 10 then
    raise exception 'FALHA_CASO1_CALC_MAR: esperado 22500, obtido %', v_res;
  end if;

  -- Emissão atômica via private.reservar_pix('2027-03-06')
  perform private.reservar_pix(date '2027-03-06');

  select count(*), min(id::text)::uuid, min(valor_centavos)
  into v_mar_cnt, v_mar_id, v_mar_val
  from public.mensalidades
  where aluno_id = v_ind and competencia = date '2027-03-01' and descricao_avulsa is null;

  if v_mar_cnt <> 1 or v_mar_val <> 22500 then
    raise exception 'FALHA_CASO1_EMISSAO_MAR: esperado 1 mensalidade de 22500, obtido cnt=% val=%', v_mar_cnt, v_mar_val;
  end if;

  select * into strict v_bc
  from private.beneficios_competencia
  where aluno_id = v_ind and competencia = date '2027-03-01';

  if v_bc.status_competencia <> 'congelada_pix'
     or v_bc.pix_emitido_centavos <> 22500
     or v_bc.divergencia_pix is not false then
    raise exception 'FALHA_CASO1_CONGELADA: esperado congelada_pix/22500, obtido %', to_jsonb(v_bc);
  end if;

  -- Re-executa reservar_pix('2027-03-06'): não duplica nem altera mensalidades/fila_pix
  perform private.reservar_pix(date '2027-03-06');

  select count(*), min(valor_centavos)
  into v_mar_cnt, v_mar_val
  from public.mensalidades
  where aluno_id = v_ind and competencia = date '2027-03-01' and descricao_avulsa is null;

  select count(*) into v_fila_cnt
  from private.fila_pix where fatura = v_mar_id;

  if v_mar_cnt <> 1 or v_mar_val <> 22500 or v_fila_cnt <> 1 then
    raise exception 'FALHA_CASO1_REPLAY_PIX: duplicacao ou alteracao (cnt=% val=% fila=%)', v_mar_cnt, v_mar_val, v_fila_cnt;
  end if;

  -- Verifica cobrança avulsa intacta
  if not exists (
    select 1 from public.mensalidades
    where id = v_avulso_id
      and competencia is null
      and descricao_avulsa = 'Material extra caso 1'
      and valor_centavos = 9900
      and cancelada_em is null
      and estornado_em is null
  ) then
    raise exception 'FALHA_CASO1_AVULSO: cobranca avulsa foi alterada';
  end if;

  -- Maio com ajuste 23000 e 10% -> 20700 vs Pix emitido 25000 -> divergencia_pix=true sem mutar mensalidades
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c1-recalc-mai-0001',
    'motivo', 'Recalculo maio divergencia pix',
    'aluno_id', v_ind,
    'competencia', '2027-05-01',
    'referencia_data', '2027-05-05'
  ));
  if (v_res->'calculo'->>'baseAjustadaCentavos')::integer <> 23000
     or (v_res->'calculo'->>'descontoCentavos')::integer <> 2300
     or (v_res->'calculo'->>'totalCentavos')::integer <> 20700
     or (v_res->'calculo'->>'divergenciaPix')::boolean is not true
     or (v_res->'calculo'->>'statusCompetencia') <> 'divergencia_pix' then
    raise exception 'FALHA_CASO1_DIVERGENCIA_MAI: retorno inesperado %', v_res;
  end if;

  if (select valor_centavos from public.mensalidades where aluno_id = v_ind and competencia = date '2027-05-01') <> 25000 then
    raise exception 'FALHA_CASO1_MUTACAO_PIX: mensalidade emitida de maio foi alterada silenciosamente';
  end if;

  -- Renovação líquida (v_liq): aguardando_conferencia_base, bloquearPix=true, ZERO Pix emitido
  select * into strict v_bc
  from private.beneficios_competencia
  where aluno_id = v_liq and competencia = date '2027-03-01';

  if v_bc.status_competencia <> 'aguardando_conferencia_base'
     or v_bc.bloquear_pix is not true
     or v_bc.requer_conferencia_docente is not true then
    raise exception 'FALHA_CASO1_RENOVACAO_LIQUIDA: status inesperado %', to_jsonb(v_bc);
  end if;

  if exists (select 1 from public.mensalidades where aluno_id = v_liq)
     or exists (select 1 from private.fila_pix fp join public.mensalidades m on m.id = fp.fatura where m.aluno_id = v_liq) then
    raise exception 'FALHA_CASO1_RENOVACAO_LIQUIDA_PIX: Pix foi emitido para base nao confiavel';
  end if;

  -- Legado ambíguo + conflito de versão otimista + conferência
  v_res := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c1-vinc-legado-0001',
    'motivo', 'Importacao legado ambiguo',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_leg,
    'indicado_aluno_id', v_leg_r,
    'competencia_inicial', '2027-03-01',
    'origem_legado_ambigua', true
  ));
  v_leg_id := (v_res->'vinculo'->>'id')::uuid;
  v_leg_ver := (v_res->'vinculo'->>'versao')::integer;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c1-recalc-leg-0001',
    'motivo', 'Recalculo legado ambiguo',
    'aluno_id', v_leg,
    'competencia', '2027-03-01',
    'referencia_data', '2027-03-06'
  ));
  if (v_res->'calculo'->>'requerConferenciaLegado')::boolean is not true
     or (v_res->'calculo'->>'bloquearPix')::boolean is not true
     or (v_res->'calculo'->>'descontoCentavos')::integer <> 0 then
    raise exception 'FALHA_CASO1_LEGADO: desconto aplicado sem conferencia %', v_res;
  end if;

  v_falhou := false;
  begin
    perform public.indicacoes_painel('conferir_legado', jsonb_build_object(
      'acao_key', 'c1-conf-leg-badver',
      'motivo', 'Versao divergente esperada',
      'id', v_leg_id,
      'versao_esperada', v_leg_ver + 7
    ));
  exception when others then
    if sqlerrm like '%CONFLITO_VERSAO%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO1_VERSAO: conflito de versao nao bloqueado';
  end if;

  -- Append-only em private.beneficios_historico (UPDATE e DELETE bloqueados)
  v_falhou := false;
  begin
    update private.beneficios_historico set motivo = 'adulterado' where aluno_id = v_ind;
  exception when others then
    if sqlerrm like '%HISTORICO_APPEND_ONLY%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_APPEND_ONLY_UPD: UPDATE permitido em beneficios_historico';
  end if;

  v_falhou := false;
  begin
    delete from private.beneficios_historico where aluno_id = v_ind;
  exception when others then
    if sqlerrm like '%HISTORICO_APPEND_ONLY%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_APPEND_ONLY_DEL: DELETE permitido em beneficios_historico';
  end if;
end $$;

-- =============================================================================
-- 2) CASO 2: 1a MENSALIDADE QUITADA + PRÓXIMA COMPETÊNCIA + FLUXO REAL
--    inscrever27 -> definir_formato27 -> propor_matricula27 -> matricula27 ->
--    pagamento/estorno + organizador_turma + renovacao_liquida via matricula27
-- =============================================================================
do $$
declare
  v_prof     uuid := '00000000-0000-0000-0000-000000000001';
  v_ind      uuid := '11111111-1111-1111-1111-111111110201';
  v_sem_pago uuid := '11111111-1111-1111-1111-111111110202';
  v_mat_ind  uuid := '11111111-1111-1111-1111-111111110203';
  v_mat_alu  uuid := '11111111-1111-1111-1111-111111110204';
  v_mat_liq  uuid := '11111111-1111-1111-1111-111111110205';
  v_org      uuid := '11111111-1111-1111-1111-111111110210';
  v_om1      uuid := '11111111-1111-1111-1111-111111110211';
  v_om2      uuid := '11111111-1111-1111-1111-111111110212';
  v_om3      uuid := '11111111-1111-1111-1111-111111110213';
  v_om4      uuid := '11111111-1111-1111-1111-111111110214';
  v_o_out    uuid := '11111111-1111-1111-1111-111111110215';
  v_res      jsonb;
  v_fila_id  uuid;
  v_fila_ver integer;
  v_prop     jsonb;
  v_chave    uuid;
  v_mat_read jsonb;
  v_hash     text;
  v_fatura   uuid;
  v_aceito   timestamptz;
  v_termo    text := repeat('Termo oficial de matricula 2027 com regras de mensalidade e recesso. ', 12);
  v_pb       private.planos_base_beneficios36;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_ind,      'c2-ind@local.invalid'),
    (v_sem_pago, 'c2-sempago@local.invalid'),
    (v_mat_ind,  'c2-matind@local.invalid'),
    (v_mat_alu,  'c2-matalu@local.invalid'),
    (v_mat_liq,  'c2-matliq@local.invalid'),
    (v_org,      'c2-org@local.invalid'),
    (v_om1,      'c2-om1@local.invalid'),
    (v_om2,      'c2-om2@local.invalid'),
    (v_om3,      'c2-om3@local.invalid'),
    (v_om4,      'c2-om4@local.invalid'),
    (v_o_out,    'c2-oout@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_ind,      'Caso2 Indicador',     'c2-ind@local.invalid',     true, true),
    (v_sem_pago, 'Caso2 Sem Pago',      'c2-sempago@local.invalid', true, true),
    (v_mat_ind,  'Caso2 Mat Indicador', 'c2-matind@local.invalid',  true, true),
    (v_mat_alu,  'Caso2 Mat Aluno',     'c2-matalu@local.invalid',  true, false),
    (v_mat_liq,  'Caso2 Mat Liquida',   'c2-matliq@local.invalid',  true, false),
    (v_org,      'Caso2 Organizador',   'c2-org@local.invalid',     true, true),
    (v_om1,      'Caso2 Org M1',        'c2-om1@local.invalid',     true, true),
    (v_om2,      'Caso2 Org M2',        'c2-om2@local.invalid',     true, true),
    (v_om3,      'Caso2 Org M3',        'c2-om3@local.invalid',     true, true),
    (v_om4,      'Caso2 Org M4',        'c2-om4@local.invalid',     true, true),
    (v_o_out,    'Caso2 Org Outra',     'c2-oout@local.invalid',    true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_ind,     date '2027-02-01', 10, 25000, 'cus_c2_ind',    true),
    (v_mat_ind, date '2027-02-01', 10, 25000, 'cus_c2_matind', true),
    (v_org,     date '2027-02-01', 10, 25000, 'cus_c2_org',    true)
  on conflict (aluno_id) do nothing;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-ind-0001', 'motivo', 'Base caso 2',
    'aluno_id', v_ind, 'valor_bruto_centavos', 25000, 'base_confiavel', true, 'recesso_julho', false
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-matind-0001', 'motivo', 'Base mat indicador caso 2',
    'aluno_id', v_mat_ind, 'valor_bruto_centavos', 25000, 'base_confiavel', true, 'recesso_julho', false
  ));

  -- 2.1 Zero mensalidades pagas -> 0% (mesmo com vínculo criado!)
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-vinc-sempago-0001',
    'motivo', 'Vinculo sem pagamento inicial',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind,
    'indicado_aluno_id', v_sem_pago,
    'competencia_inicial', '2027-02-01'
  ));

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-zero-mar',
    'motivo', 'Verifica 0% sem primeira mensalidade paga',
    'aluno_id', v_ind,
    'competencia', '2027-03-01',
    'referencia_data', '2027-03-06'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_ZERO_PAGO: esperado 0%% sem pagamento, obtido %', v_res;
  end if;

  -- 2.2 Após 1a mensalidade quitada em 2027-02: em 2027-02 = 0%, em 2027-03 = 10%!
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_sem_pago, date '2027-02-01', 25000, date '2027-02-10',
    timestamptz '2027-03-13 00:00:00-03', 'cus_c2_sempago', timestamptz '2027-02-08 10:00:00-03'
  );

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-fev-mesmo',
    'motivo', 'Mesma competencia da 1a paga deve dar 0%',
    'aluno_id', v_ind,
    'competencia', '2027-02-01',
    'referencia_data', '2027-02-15'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_MESMA_COMP: esperado 0%% em fev, obtido %', v_res;
  end if;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-mar-prox',
    'motivo', 'Proxima competencia apos 1a paga deve dar 10%',
    'aluno_id', v_ind,
    'competencia', '2027-03-01',
    'referencia_data', '2027-03-06'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 10
     or (v_res->'calculo'->>'totalCentavos')::integer <> 22500 then
    raise exception 'FALHA_CASO2_PROX_COMP: esperado 10%%/22500 em mar, obtido %', v_res;
  end if;

  -- 2.3 Fluxo real: inscrever27 -> definir_formato27 -> propor_matricula27 -> matricula27 -> pagamento -> estorno
  perform public.definir_formato27('turma-enem-manha', 'online', 'definir');

  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'turma-enem',
    'nome', 'Caso2 Mat Aluno',
    'whatsapp', '31999990204',
    'serie', '3o EM',
    'disciplina', 'matematica',
    'formatoPreferido', 'online',
    'ehMenor', false,
    'turmasInteresseIds', jsonb_build_array('turma-enem-manha')
  ));

  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990204'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'turma-enem',
    'versao', v_fila_ver,
    'inicio', '2027-02-10',
    'proxima', '2027-03-10',
    'email', 'c2-matalu@local.invalid',
    'total', 25000,
    'renovacao', 25000,
    'termo', v_termo,
    'aluno', v_mat_alu,
    'turno', 'turma-enem-manha',
    'formato', 'online',
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10',
      '2027-04', '2027-04-12',
      '_beneficios36', jsonb_build_object(
        'indicador_aluno_id', v_mat_ind,
        'valor_bruto_centavos', 25000,
        'recesso_julho', true
      )
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;

  v_mat_read := public.matricula27(v_chave, 'c2-matalu@local.invalid');
  v_hash := v_mat_read->>'hash';
  perform public.matricula27(v_chave, 'c2-matalu@local.invalid', 'Caso2 Mat Aluno', v_hash);

  -- Aceite SEM pagamento NÃO pode ativar vínculo nem conceder desconto
  if exists (select 1 from private.indicacoes_vinculos where indicado_aluno_id = v_mat_alu) then
    raise exception 'FALHA_CASO2_ACEITE_SEM_PAGO: vinculo criado antes do pagamento da matricula27';
  end if;

  select fatura, aceito into strict v_fatura, v_aceito
  from private.matricula_link27 where chave = v_chave;

  -- Pagamento da 1a mensalidade dispara recebimento_matricula27 + trg_matricula27_beneficios36
  update public.mensalidades
  set asaas_cliente_id = 'cus_c2_matalu',
      asaas_payment_id = 'pay_c2_matalu_01',
      pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  if not exists (
    select 1 from private.indicacoes_vinculos
    where indicador_aluno_id = v_mat_ind
      and indicado_aluno_id = v_mat_alu
      and tipo = 'indicacao_comum'
      and status = 'ativa'
      and competencia_inicial = date '2027-03-01'
  ) then
    raise exception 'FALHA_CASO2_TRIGGER_MAT: vinculo nao foi criado/ativado para proxima competencia';
  end if;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-mat-fev', 'motivo', 'Fev mesmo mes matricula27',
    'aluno_id', v_mat_ind, 'competencia', '2027-02-01'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_MAT_FEV: esperado 0%% em fev, obtido %', v_res;
  end if;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-mat-mar', 'motivo', 'Marco apos matricula27 paga',
    'aluno_id', v_mat_ind, 'competencia', '2027-03-01'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 10
     or (v_res->'calculo'->>'totalCentavos')::integer <> 22500 then
    raise exception 'FALHA_CASO2_MAT_MAR: esperado 10%%/22500 em mar, obtido %', v_res;
  end if;

  -- Estorno da 1a mensalidade da matricula27 cancela o vínculo automaticamente
  update public.mensalidades
  set estornado_em = clock_timestamp()
  where id = v_fatura;

  if not exists (
    select 1 from private.indicacoes_vinculos
    where indicador_aluno_id = v_mat_ind
      and indicado_aluno_id = v_mat_alu
      and status = 'cancelada'
  ) then
    raise exception 'FALHA_CASO2_ESTORNO_MAT: vinculo nao foi cancelado apos estorno da matricula27';
  end if;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c2-recalc-mat-mar-pos-est', 'motivo', 'Marco apos estorno matricula27',
    'aluno_id', v_mat_ind, 'competencia', '2027-03-01'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_MAT_POS_EST: esperado 0%% apos estorno, obtido %', v_res;
  end if;

  -- 2.3b Também valida detecção automática de renovacao_liquida em turma via matricula27 (< 25000 sem valor_bruto_centavos)
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'turma-enem',
    'nome', 'Caso2 Mat Liquida',
    'whatsapp', '31999990205',
    'serie', '3o EM',
    'disciplina', 'matematica',
    'formatoPreferido', 'online',
    'ehMenor', false,
    'turmasInteresseIds', jsonb_build_array('turma-enem-manha')
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990205'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'turma-enem', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c2-matliq@local.invalid', 'total', 22500, 'renovacao', 22500,
    'termo', v_termo, 'aluno', v_mat_liq, 'turno', 'turma-enem-manha', 'formato', 'online'
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c2-matliq@local.invalid');
  perform public.matricula27(v_chave, 'c2-matliq@local.invalid', 'Caso2 Mat Liquida', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c2_matliq', asaas_payment_id = 'pay_c2_matliq_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  select * into strict v_pb from private.planos_base_beneficios36 where aluno_id = v_mat_liq;
  if v_pb.origem_base <> 'renovacao_liquida' or v_pb.base_confiavel is not false then
    raise exception 'FALHA_CASO2_MAT_LIQ: turma com renovacao < 25000 nao marcou renovacao_liquida %', to_jsonb(v_pb);
  end if;

  -- 2.4 organizador_turma: turma real + adimplência do organizador e dos indicados (2->5%, 3->10%, 4->15%)
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-org-0001', 'motivo', 'Organizador turma-ifmg-manha',
    'aluno_id', v_org, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-manha'
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-om1-0001', 'motivo', 'Membro 1 turma-ifmg-manha',
    'aluno_id', v_om1, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-manha'
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-om2-0001', 'motivo', 'Membro 2 turma-ifmg-manha',
    'aluno_id', v_om2, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-manha'
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-om3-0001', 'motivo', 'Membro 3 turma-ifmg-manha',
    'aluno_id', v_om3, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-manha'
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-om4-0001', 'motivo', 'Membro 4 turma-ifmg-manha',
    'aluno_id', v_om4, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-manha'
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-oout-0001', 'motivo', 'Aluno de outra turma',
    'aluno_id', v_o_out, 'valor_bruto_centavos', 25000, 'base_confiavel', true,
    'recesso_julho', false, 'turma_id', 'turma-ifmg-tarde'
  ));

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_org,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_org',  timestamptz '2027-02-08 10:00:00-03'),
    (v_om1,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_om1',  timestamptz '2027-02-08 10:00:00-03'),
    (v_om2,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_om2',  timestamptz '2027-02-08 10:00:00-03'),
    (v_om3,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_om3',  timestamptz '2027-02-08 10:00:00-03'),
    (v_om4,   date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_om4',  timestamptz '2027-02-08 10:00:00-03'),
    (v_o_out, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c2_oout', timestamptz '2027-02-08 10:00:00-03');

  -- 2 indicados + 1 de outra turma -> deve contar apenas 2 (5%)
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-org-v1', 'motivo', 'Org m1', 'tipo', 'organizador_turma',
    'indicador_aluno_id', v_org, 'indicado_aluno_id', v_om1, 'turma_id', 'turma-ifmg-manha', 'competencia_inicial', '2027-03-01'
  ));
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-org-v2', 'motivo', 'Org m2', 'tipo', 'organizador_turma',
    'indicador_aluno_id', v_org, 'indicado_aluno_id', v_om2, 'turma_id', 'turma-ifmg-manha', 'competencia_inicial', '2027-03-01'
  ));
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-org-vout', 'motivo', 'Org outra turma nao elegivel', 'tipo', 'organizador_turma',
    'indicador_aluno_id', v_org, 'indicado_aluno_id', v_o_out, 'turma_id', 'turma-ifmg-manha', 'competencia_inicial', '2027-03-01'
  ));

  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-03-01', 'referencia_data', '2027-03-06'
  ));
  if (v_res->>'programaAplicado') <> 'organizador_turma' or (v_res->>'percentualAplicado')::integer <> 5 then
    raise exception 'FALHA_CASO2_ORG_2: esperado 5%%, obtido %', v_res;
  end if;

  -- 3 indicados -> 10%
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-org-v3', 'motivo', 'Org m3', 'tipo', 'organizador_turma',
    'indicador_aluno_id', v_org, 'indicado_aluno_id', v_om3, 'turma_id', 'turma-ifmg-manha', 'competencia_inicial', '2027-03-01'
  ));
  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-03-01', 'referencia_data', '2027-03-06'
  ));
  if (v_res->>'percentualAplicado')::integer <> 10 then
    raise exception 'FALHA_CASO2_ORG_3: esperado 10%%, obtido %', v_res;
  end if;

  -- 4 indicados -> 15%
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c2-org-v4', 'motivo', 'Org m4', 'tipo', 'organizador_turma',
    'indicador_aluno_id', v_org, 'indicado_aluno_id', v_om4, 'turma_id', 'turma-ifmg-manha', 'competencia_inicial', '2027-03-01'
  ));
  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-03-01', 'referencia_data', '2027-03-06'
  ));
  if (v_res->>'percentualAplicado')::integer <> 15 then
    raise exception 'FALHA_CASO2_ORG_4: esperado 15%%, obtido %', v_res;
  end if;

  -- Organizador inadimplente (mensalidade de março vencida e em D+5) -> 0%!
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id
  ) values (
    v_org, date '2027-03-01', 21250, date '2027-03-10', timestamptz '2027-04-13 00:00:00-03', 'cus_c2_org'
  );
  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-04-01', 'referencia_data', '2027-03-15'
  ));
  if (v_res->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_ORG_INADIMP: organizador inadimplente recebeu %', v_res;
  end if;

  -- Regulariza organizador em dia e remove da turma -> 0%
  update public.mensalidades
  set pago_em = timestamptz '2027-03-10 09:00:00-03'
  where aluno_id = v_org and competencia = date '2027-03-01';

  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-04-01', 'referencia_data', '2027-03-15'
  ));
  if (v_res->>'percentualAplicado')::integer <> 15 then
    raise exception 'FALHA_CASO2_ORG_ADIMP: esperado 15%% apos quitacao em dia, obtido %', v_res;
  end if;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c2-cfg-org-fora', 'motivo', 'Move organizador para outra turma',
    'aluno_id', v_org, 'turma_id', 'turma-serie-tarde'
  ));
  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_org, 'competencia', '2027-04-01', 'referencia_data', '2027-03-15'
  ));
  if (v_res->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO2_ORG_FORA: organizador fora da turma recebeu %', v_res;
  end if;
end $$;

-- =============================================================================
-- 3) CASO 3: REGULARIZAÇÃO PROVADA + D+3 + FERIADOS + 3->2 + EVENTOS FORA DE
--    ORDEM + RELÓGIO SIMULADO + AVISO ÚNICO SEM PII NEM PERCENTUAIS/DELTAS
-- =============================================================================
do $$
declare
  v_prof   uuid := '00000000-0000-0000-0000-000000000001';
  v_ind    uuid := '11111111-1111-1111-1111-111111110301';
  v_r1     uuid := '11111111-1111-1111-1111-111111110302';
  v_r2     uuid := '11111111-1111-1111-1111-111111110303';
  v_r3     uuid := '11111111-1111-1111-1111-111111110304';
  v_util   date;
  v_res    jsonb;
  v_ext    jsonb;
  v_av     jsonb;
  v_cnt1   integer;
  v_cnt2   integer;
  v_falhou boolean;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_ind, 'c3-ind@local.invalid'),
    (v_r1,  'c3-r1@local.invalid'),
    (v_r2,  'c3-r2@local.invalid'),
    (v_r3,  'c3-r3@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_ind, 'Caso3 Indicador', 'c3-ind@local.invalid', true, true),
    (v_r1,  'Fulano Sigilo1',  'c3-r1@local.invalid',  true, true),
    (v_r2,  'Ciclano Sigilo2', 'c3-r2@local.invalid',  true, true),
    (v_r3,  'Beltrano Sigilo3','c3-r3@local.invalid',  true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_ind, date '2027-02-01', 10, 25000, 'cus_c3_ind', true)
  on conflict (aluno_id) do nothing;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c3-cfg-ind-0001', 'motivo', 'Base caso 3',
    'aluno_id', v_ind, 'valor_bruto_centavos', 25000, 'base_confiavel', true, 'recesso_julho', false
  ));

  -- Feriado estadual + municipal prorrogando vencimento efetivo de sábado 2027-03-13 -> quarta 2027-03-17
  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'c3-fer-est-0001', 'motivo', 'Feriado estadual MG',
    'data', '2027-03-15', 'escopo', 'estadual', 'uf', 'MG', 'nome', 'Feriado Estadual Teste'
  ));
  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'c3-fer-mun-0001', 'motivo', 'Feriado municipal Congonhas',
    'data', '2027-03-16', 'escopo', 'municipal', 'uf', 'MG', 'municipio', 'Congonhas', 'nome', 'Feriado Municipal Teste'
  ));

  v_util := private.proximo_dia_util_ind36(date '2027-03-13', 'MG', 'Congonhas');
  if v_util <> date '2027-03-17' then
    raise exception 'FALHA_CASO3_FERIADO: esperado 2027-03-17, obtido %', v_util;
  end if;

  -- v_r1 paga 1a mensalidade (fev) e tem mensalidade de março com vencimento sábado 2027-03-13 (efetivo 2027-03-17)
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_r1, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c3_r1', timestamptz '2027-02-08 10:00:00-03'),
    (v_r1, date '2027-03-01', 25000, date '2027-03-13', timestamptz '2027-04-16 00:00:00-03', 'cus_c3_r1', null);

  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c3-vinc-r1-0001', 'motivo', 'Vinculo caso 3 r1', 'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind, 'indicado_aluno_id', v_r1, 'competencia_inicial', '2027-03-01'
  ));

  -- D+2 (2027-03-19) em tolerância -> 10%
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-d2', 'motivo', 'Relogio simulado D+2 tolerancia',
    'aluno_id', v_ind, 'competencia', '2027-04-01',
    'referencia_data', '2027-03-19', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 10 then
    raise exception 'FALHA_CASO3_D2: esperado 10%% em D+2, obtido %', v_res;
  end if;

  -- D+3 (2027-03-20) perda confirmada -> abril 0% (gera aviso único)
  perform public.indicacoes_painel('sincronizar_competencia', jsonb_build_object(
    'acao_key', 'c3-sync-d3', 'motivo', 'Relogio simulado D+3 perda confirmada',
    'aluno_id', v_ind, 'competencia', '2027-04-01',
    'referencia_data', '2027-03-20', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  if (select percentual_aplicado from private.beneficios_competencia where aluno_id = v_ind and competencia = date '2027-04-01') <> 0 then
    raise exception 'FALHA_CASO3_D3: esperado 0%% em abril no D+3';
  end if;

  -- Verifica unicidade do aviso ao recalcular 2x a mesma transição
  select count(*) into v_cnt1 from private.avisos_beneficio where aluno_id = v_ind and competencia = date '2027-04-01';
  if v_cnt1 <> 1 then
    raise exception 'FALHA_CASO3_AVISO_UNICO_1: esperado 1 aviso, obtido %', v_cnt1;
  end if;

  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-d3-rep', 'motivo', 'Recalculo repetido abril D+3',
    'aluno_id', v_ind, 'competencia', '2027-04-01',
    'referencia_data', '2027-03-20', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  perform public.indicacoes_painel('simular_aviso', jsonb_build_object(
    'acao_key', 'c3-sim-aviso-dup', 'motivo', 'Tentativa de duplicar aviso da mesma transicao',
    'aluno_id', v_ind, 'competencia', '2027-04-01',
    'tipo', 'alteracao_elegibilidade', 'percentual_anterior', 10, 'percentual_novo', 0,
    'motivo_categoria', 'beneficio_encerrado'
  ));
  select count(*) into v_cnt2 from private.avisos_beneficio where aluno_id = v_ind and competencia = date '2027-04-01';
  if v_cnt2 <> 1 then
    raise exception 'FALHA_CASO3_AVISO_UNICO_2: aviso duplicado (antes=%, depois=%)', v_cnt1, v_cnt2;
  end if;

  -- Maio SEM quitação provada CONTINUA 0%!
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-mai-sem-quit', 'motivo', 'Maio sem regularizacao provada',
    'aluno_id', v_ind, 'competencia', '2027-05-01',
    'referencia_data', '2027-04-25', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO3_MAIO_SEM_QUIT: maio voltou a dar desconto sem quitacao %', v_res;
  end if;

  -- Pagamento tardio comprovado em D+8 (2027-03-25) + abril pago em dia:
  -- abril CONTINUA 0% (ciclo perdido preservado) e maio recupera para 10%!
  update public.mensalidades
  set pago_em = timestamptz '2027-03-25 14:00:00-03'
  where aluno_id = v_r1 and competencia = date '2027-03-01';

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_r1, date '2027-04-01', 25000, date '2027-04-10',
    timestamptz '2027-05-13 00:00:00-03', 'cus_c3_r1', timestamptz '2027-04-09 10:00:00-03'
  );

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-abr-pos-d8', 'motivo', 'Abril deve permanecer 0% apos pagamento D+8',
    'aluno_id', v_ind, 'competencia', '2027-04-01',
    'referencia_data', '2027-03-26', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 0 then
    raise exception 'FALHA_CASO3_ABR_PRESERVADO: ciclo perdido em abril foi revertido %', v_res;
  end if;

  perform public.indicacoes_painel('sincronizar_competencia', jsonb_build_object(
    'acao_key', 'c3-sync-mai-recup', 'motivo', 'Maio recupera para 10% apos regularizacao provada',
    'aluno_id', v_ind, 'competencia', '2027-05-01',
    'referencia_data', '2027-04-25', 'uf', 'MG', 'municipio', 'Congonhas'
  ));
  if (select percentual_aplicado from private.beneficios_competencia where aluno_id = v_ind and competencia = date '2027-05-01') <> 10 then
    raise exception 'FALHA_CASO3_MAIO_RECUP: maio nao recuperou para 10%% apos regularizacao provada';
  end if;

  -- Perda proporcional 3 -> 2 (30% -> 20%) em junho
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_r1, date '2027-05-01', 25000, date '2027-05-10', timestamptz '2027-06-13 00:00:00-03', 'cus_c3_r1', timestamptz '2027-05-08 10:00:00-03'),
    (v_r2, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c3_r2', timestamptz '2027-02-08 10:00:00-03'),
    (v_r3, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c3_r3', timestamptz '2027-02-08 10:00:00-03');

  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c3-vinc-r2-0001', 'motivo', 'Vinculo caso 3 r2', 'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind, 'indicado_aluno_id', v_r2, 'competencia_inicial', '2027-05-01'
  ));
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c3-vinc-r3-0001', 'motivo', 'Vinculo caso 3 r3', 'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind, 'indicado_aluno_id', v_r3, 'competencia_inicial', '2027-05-01'
  ));

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-jun-30', 'motivo', '3 indicados adimplentes -> 30%',
    'aluno_id', v_ind, 'competencia', '2027-06-01', 'referencia_data', '2027-05-15'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 30
     or (v_res->'calculo'->>'totalCentavos')::integer <> 17500 then
    raise exception 'FALHA_CASO3_30PCT: esperado 30%%/17500, obtido %', v_res;
  end if;

  -- v_r3 atrasa maio (D+5) -> perda proporcional 3 -> 2 (20%)
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id
  ) values (
    v_r3, date '2027-05-01', 25000, date '2027-05-10', timestamptz '2027-06-13 00:00:00-03', 'cus_c3_r3'
  );

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-jun-20', 'motivo', 'Perda proporcional 3->2 -> 20%',
    'aluno_id', v_ind, 'competencia', '2027-06-01', 'referencia_data', '2027-05-15'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 20
     or (v_res->'calculo'->>'totalCentavos')::integer <> 20000 then
    raise exception 'FALHA_CASO3_3_PARA_2: esperado 20%%/20000, obtido %', v_res;
  end if;

  -- Eventos fora de ordem: ESTORNO_CONFIRMADO em 2027-05-15 chega ANTES de PAGAMENTO_CONFIRMADO de 2027-05-09
  v_res := public.indicacoes_painel('registrar_evento_financeiro', jsonb_build_object(
    'acao_key', 'c3-ev-estorno-01', 'evento_id', 'ev-c3-estorno-0001',
    'motivo', 'Estorno maio r2', 'tipo', 'ESTORNO_CONFIRMADO',
    'aluno_id', v_r2, 'competencia', '2027-05-01',
    'vencimento_nominal', '2027-05-10', 'data_efetiva', '2027-05-15'
  ));
  -- Replay idempotente por evento_id (com nova acao_key)
  v_res := public.indicacoes_painel('registrar_evento_financeiro', jsonb_build_object(
    'acao_key', 'c3-ev-estorno-02', 'evento_id', 'ev-c3-estorno-0001',
    'motivo', 'Replay mesmo evento_id', 'tipo', 'ESTORNO_CONFIRMADO',
    'aluno_id', v_r2, 'competencia', '2027-05-01',
    'vencimento_nominal', '2027-05-10', 'data_efetiva', '2027-05-15'
  ));
  if coalesce((v_res->>'replay')::boolean, false) is not true then
    raise exception 'FALHA_CASO3_EV_REPLAY: esperado replay=true por evento_id, obtido %', v_res;
  end if;

  -- Rejeição de payload divergente para mesmo evento_id
  v_falhou := false;
  begin
    perform public.indicacoes_painel('registrar_evento_financeiro', jsonb_build_object(
      'acao_key', 'c3-ev-estorno-div', 'evento_id', 'ev-c3-estorno-0001',
      'motivo', 'Payload divergente no evento_id', 'tipo', 'ESTORNO_CONFIRMADO',
      'aluno_id', v_r2, 'competencia', '2027-05-01',
      'vencimento_nominal', '2027-05-10', 'data_efetiva', '2027-05-16'
    ));
  exception when others then
    if sqlerrm like '%EVENTO_ID_DIVERGENTE%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO3_EV_DIV: payload divergente no evento_id nao rejeitado';
  end if;

  -- Chega PAGAMENTO_CONFIRMADO anterior (2027-05-09) fora de ordem -> NÃO desfaz o estorno de 2027-05-15!
  perform public.indicacoes_painel('registrar_evento_financeiro', jsonb_build_object(
    'acao_key', 'c3-ev-pago-ant-01', 'evento_id', 'ev-c3-pago-ant-0001',
    'motivo', 'Pagamento anterior fora de ordem', 'tipo', 'PAGAMENTO_CONFIRMADO',
    'aluno_id', v_r2, 'competencia', '2027-05-01',
    'vencimento_nominal', '2027-05-10', 'data_efetiva', '2027-05-09'
  ));

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c3-recalc-jun-10', 'motivo', 'Apos estorno r2 + atraso r3 -> 10%',
    'aluno_id', v_ind, 'competencia', '2027-06-01', 'referencia_data', '2027-05-18'
  ));
  if (v_res->'calculo'->>'percentualAplicado')::integer <> 10 then
    raise exception 'FALHA_CASO3_FORA_ORDEM: pagamento anterior desfez estorno %', v_res;
  end if;

  -- Privacidade do extrato sob SET LOCAL ROLE authenticated: ZERO PII de terceiros e ZERO percentuais/deltas nos avisos
  perform set_config('request.jwt.claim.sub', v_ind::text, true);
  set local role authenticated;
  v_ext := public.meu_extrato_beneficios();
  reset role;

  if v_ext::text like '%' || v_r1::text || '%'
     or v_ext::text like '%' || v_r2::text || '%'
     or v_ext::text like '%' || v_r3::text || '%'
     or v_ext::text ilike '%sigilo%'
     or v_ext::text ilike '%fulano%'
     or v_ext::text ilike '%ciclano%'
     or v_ext::text ilike '%beltrano%' then
    raise exception 'FALHA_CASO3_PII: extrato vazou dados de terceiros %', v_ext;
  end if;

  if jsonb_array_length(v_ext->'avisos') < 1 then
    raise exception 'FALHA_CASO3_SEM_AVISOS: extrato nao retornou avisos internos';
  end if;

  for v_av in select jsonb_array_elements(v_ext->'avisos') loop
    if (v_av ? 'percentual_anterior') or (v_av ? 'percentualAnterior')
       or (v_av ? 'percentual_novo') or (v_av ? 'percentualNovo')
       or (v_av ? 'delta')
       or (v_av->>'mensagem') ~ '%'
       or (v_av->>'mensagem') ~* '(anterior|delta|caiu|reduziu|terceir|indicad)' then
      raise exception 'FALHA_CASO3_AVISO_DELTA: aviso expos percentual/delta ou referencia indevida %', v_av;
    end if;
  end loop;
end $$;

-- =============================================================================
-- 4) CASO 4: FAIXA PIX 500–1000000 SEM ARREDONDAR PARA O PISO
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_ind  uuid := '11111111-1111-1111-1111-111111110401';
  v_rec  uuid := '11111111-1111-1111-1111-111111110402';
  v_res  jsonb;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_ind, 'c4-ind@local.invalid'),
    (v_rec, 'c4-rec@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_ind, 'Caso4 Piso',     'c4-ind@local.invalid', true, true),
    (v_rec, 'Caso4 Indicado', 'c4-rec@local.invalid', true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_ind, date '2027-02-01', 10, 500, 'cus_c4_ind', true)
  on conflict (aluno_id) do nothing;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c4-cfg-ind-0001', 'motivo', 'Base 500 centavos caso 4',
    'aluno_id', v_ind, 'valor_bruto_centavos', 500, 'base_confiavel', true, 'recesso_julho', false
  ));

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_ind, date '2027-02-01', 500,   date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c4_ind', timestamptz '2027-02-08 10:00:00-03'),
    (v_rec, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_c4_rec', timestamptz '2027-02-08 10:00:00-03');

  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c4-vinc-0001', 'motivo', 'Indicacao caso 4', 'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_ind, 'indicado_aluno_id', v_rec, 'competencia_inicial', '2027-03-01'
  ));

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c4-recalc-mar', 'motivo', 'Base 500 com 10% deve dar 450 bloqueado',
    'aluno_id', v_ind, 'competencia', '2027-03-01', 'referencia_data', '2027-03-06'
  ));
  if (v_res->'calculo'->>'descontoCentavos')::integer <> 50
     or (v_res->'calculo'->>'totalCentavos')::integer <> 450
     or (v_res->'calculo'->>'statusCompetencia') <> 'aguardando_conferencia_valor'
     or (v_res->'calculo'->>'foraFaixaPix')::boolean is not true
     or (v_res->'calculo'->>'bloquearPix')::boolean is not true then
    raise exception 'FALHA_CASO4_CALC: esperado 450/aguardando_conferencia_valor/foraFaixaPix, obtido %', v_res;
  end if;

  perform private.reservar_pix(date '2027-03-06');

  if exists (
    select 1 from public.mensalidades
    where aluno_id = v_ind and competencia = date '2027-03-01'
  ) or exists (
    select 1 from private.fila_pix fp
    join public.mensalidades m on m.id = fp.fatura
    where m.aluno_id = v_ind and m.competencia = date '2027-03-01'
  ) then
    raise exception 'FALHA_CASO4_EMISSAO: Pix emitido para valor fora da faixa (450 centavos)';
  end if;
end $$;

-- =============================================================================
-- 5) CASO 5: IRMÃOS SIMÉTRICOS + alunos_email_key CORRIGIDO (LOGINS DISTINTOS
--    E MESMO RESPONSÁVEL FINANCEIRO) + PAR INVERTIDO + INATIVAÇÃO/ENCERRAMENTO
-- =============================================================================
do $$
declare
  v_prof   uuid := '00000000-0000-0000-0000-000000000001';
  v_a      uuid := '11111111-1111-1111-1111-111111110501';
  v_b      uuid := '11111111-1111-1111-1111-111111110502';
  v_c      uuid := '11111111-1111-1111-1111-111111110503';
  v_res    jsonb;
  v_ac_id  uuid;
  v_ac_ver integer;
  v_falhou boolean;
  v_pa     integer;
  v_pb     integer;
  v_pc     integer;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  -- 3 irmãs com logins DISTINTOS (respeita alunos_email_key da 0001)
  insert into auth.users (id, email) values
    (v_a, 'irma-a@local.invalid'),
    (v_b, 'irma-b@local.invalid'),
    (v_c, 'irma-c@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_a, 'Irma A', 'irma-a@local.invalid', true, true),
    (v_b, 'Irma B', 'irma-b@local.invalid', true, true),
    (v_c, 'Irma C', 'irma-c@local.invalid', true, true)
  on conflict (user_id) do nothing;

  -- MESMO responsável financeiro compartilhado em public.responsaveis_financeiros
  insert into public.responsaveis_financeiros (aluno_id, nome, email) values
    (v_a, 'Responsavel Familia Teste', 'responsavel-familia@local.invalid'),
    (v_b, 'Responsavel Familia Teste', 'responsavel-familia@local.invalid'),
    (v_c, 'Responsavel Familia Teste', 'responsavel-familia@local.invalid')
  on conflict (aluno_id) do update set nome = excluded.nome, email = excluded.email;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_a, date '2027-02-01', 10, 25000, 'cus_irma_a', true),
    (v_b, date '2027-02-01', 10, 25000, 'cus_irma_b', true),
    (v_c, date '2027-02-01', 10, 25000, 'cus_irma_c', true)
  on conflict (aluno_id) do nothing;

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_a, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_irma_a', timestamptz '2027-02-08 10:00:00-03'),
    (v_b, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_irma_b', timestamptz '2027-02-08 10:00:00-03'),
    (v_c, date '2027-02-01', 25000, date '2027-02-10', timestamptz '2027-03-13 00:00:00-03', 'cus_irma_c', timestamptz '2027-02-08 10:00:00-03');

  -- Único vínculo A -> B
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c5-ir-ab-0001', 'motivo', 'Irmas A e B', 'tipo', 'irmaos',
    'indicador_aluno_id', v_a, 'indicado_aluno_id', v_b, 'competencia_inicial', '2027-03-01'
  ));

  -- Par invertido B -> A deve ser bloqueado
  v_falhou := false;
  begin
    perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
      'acao_key', 'c5-ir-ba-dup', 'motivo', 'Par invertido bloqueado', 'tipo', 'irmaos',
      'indicador_aluno_id', v_b, 'indicado_aluno_id', v_a, 'competencia_inicial', '2027-03-01'
    ));
  exception when others then
    if sqlerrm like '%VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO5_PAR_INVERTIDO: par invertido B->A nao foi bloqueado';
  end if;

  -- A = 5% E B = 5% (simétrico!)
  v_pa := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_a, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pb := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_b, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  if v_pa <> 5 or v_pb <> 5 then
    raise exception 'FALHA_CASO5_AB_5: esperado A=5%% B=5%%, obtido A=% B=%', v_pa, v_pb;
  end if;

  -- Adicionar A -> C -> A=10%, B=10%, C=10%
  v_res := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c5-ir-ac-0001', 'motivo', 'Irmas A e C', 'tipo', 'irmaos',
    'indicador_aluno_id', v_a, 'indicado_aluno_id', v_c, 'competencia_inicial', '2027-03-01'
  ));
  v_ac_id := (v_res->'vinculo'->>'id')::uuid;
  v_ac_ver := (v_res->'vinculo'->>'versao')::integer;

  v_pa := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_a, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pb := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_b, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pc := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_c, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  if v_pa <> 10 or v_pb <> 10 or v_pc <> 10 then
    raise exception 'FALHA_CASO5_ABC_10: esperado 10/10/10, obtido %/%/%', v_pa, v_pb, v_pc;
  end if;

  -- Inativar A -> A=0%, B=5%, C=5%
  update public.alunos set ativo = false where user_id = v_a;
  v_pa := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_a, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pb := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_b, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pc := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_c, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  if v_pa <> 0 or v_pb <> 5 or v_pc <> 5 then
    raise exception 'FALHA_CASO5_INATIVAR_A: esperado 0/5/5, obtido %/%/%', v_pa, v_pb, v_pc;
  end if;

  -- Reativar A e encerrar A -> C -> A=5%, B=5%, C=0%
  update public.alunos set ativo = true where user_id = v_a;
  perform public.indicacoes_painel('encerrar_vinculo', jsonb_build_object(
    'acao_key', 'c5-enc-ac-0001', 'motivo', 'Encerramento irma C',
    'id', v_ac_id, 'versao_esperada', v_ac_ver, 'competencia_final', '2027-03-01'
  ));
  v_pa := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_a, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pb := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_b, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  v_pc := (public.indicacoes_painel('previa_competencia', jsonb_build_object('aluno_id', v_c, 'competencia', '2027-03-01'))->>'percentualAplicado')::integer;
  if v_pa <> 5 or v_pb <> 5 or v_pc <> 0 then
    raise exception 'FALHA_CASO5_ENCERRAR_AC: esperado 5/5/0, obtido %/%/%', v_pa, v_pb, v_pc;
  end if;
end $$;

-- =============================================================================
-- 6) CASO 6: RECESSO DE JULHO VS LEGADO + RESERVA OPCIONAL 20% + PRESERVAÇÃO
--    DE ACESSO (INDIVIDUAL VS TURMA) + RETOMADA INTEGRAL EM AGOSTO
-- =============================================================================
do $$
declare
  v_prof      uuid := '00000000-0000-0000-0000-000000000001';
  v_leg       uuid := '11111111-1111-1111-1111-111111110601';
  v_indiv     uuid := '11111111-1111-1111-1111-111111110602';
  v_turma     uuid := '11111111-1111-1111-1111-111111110603';
  v_rec_ind   uuid := '11111111-1111-1111-1111-111111110604';
  v_mat_geral uuid := '33333333-3333-3333-3333-333333330001';
  v_mat_indiv uuid := '33333333-3333-3333-3333-333333330002';
  v_termo     text := repeat('Termo de matricula 2027 com recesso contratual em julho. ', 14);
  v_fila_id   uuid;
  v_fila_ver  integer;
  v_prop      jsonb;
  v_chave     uuid;
  v_mat_read  jsonb;
  v_fatura    uuid;
  v_aceito    timestamptz;
  v_res_i     jsonb;
  v_res_t     jsonb;
  v_status    jsonb;
  v_falhou    boolean;
  v_val_jul   integer;
  v_val_ago_i integer;
  v_val_ago_t integer;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_leg,     'c6-leg@local.invalid'),
    (v_indiv,   'c6-indiv@local.invalid'),
    (v_turma,   'c6-turma@local.invalid'),
    (v_rec_ind, 'c6-recind@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_leg,     'Caso6 Legado',     'c6-leg@local.invalid',    true, true),
    (v_indiv,   'Caso6 Individual', 'c6-indiv@local.invalid',  true, false),
    (v_turma,   'Caso6 Turma',      'c6-turma@local.invalid',  true, false),
    (v_rec_ind, 'Caso6 Indicado',   'c6-recind@local.invalid', true, true)
  on conflict (user_id) do nothing;

  -- Contrato legado SEM recesso de julho (sem matricula_link27)
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_leg, date '2027-02-01', 10, 40000, 'cus_c6_leg', true)
  on conflict (aluno_id) do nothing;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c6-cfg-leg-0001', 'motivo', 'Legado sem recesso julho',
    'aluno_id', v_leg, 'valor_bruto_centavos', 40000, 'base_confiavel', true,
    'origem_base', 'docente_confirmada', 'recesso_julho', false
  ));

  -- 1a mensalidade paga para v_rec_ind (indicado do aluno individual)
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values (
    v_rec_ind, date '2027-02-01', 25000, date '2027-02-10',
    timestamptz '2027-03-13 00:00:00-03', 'cus_c6_recind', timestamptz '2027-02-08 10:00:00-03'
  );

  -- Matrícula real INDIVIDUAL com recesso de julho (valor bruto 30000)
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso6 Individual', 'whatsapp', '31999990602',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990602'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c6-indiv@local.invalid', 'total', 30000, 'renovacao', 30000,
    'termo', v_termo, 'aluno', v_indiv, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-06', '2027-06-10',
      '2027-08', '2027-08-10', '2027-09', '2027-09-10',
      '_beneficios36', jsonb_build_object('valor_bruto_centavos', 30000, 'recesso_julho', true)
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c6-indiv@local.invalid');
  perform public.matricula27(v_chave, 'c6-indiv@local.invalid', 'Caso6 Individual', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c6_indiv', asaas_payment_id = 'pay_c6_indiv_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  -- Indicação comum elegível (10%) para v_indiv (testar em agosto sem abater os 20% de julho)
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c6-vinc-indiv-0001', 'motivo', 'Indicacao 10% aluno individual',
    'tipo', 'indicacao_comum', 'indicador_aluno_id', v_indiv,
    'indicado_aluno_id', v_rec_ind, 'competencia_inicial', '2027-03-01'
  ));

  -- Matrícula real TURMA (turma-enem-tarde) com recesso de julho (valor bruto 25000)
  perform public.definir_formato27('turma-enem-tarde', 'online', 'definir');
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'turma-enem', 'nome', 'Caso6 Turma', 'whatsapp', '31999990603',
    'serie', '3o EM', 'disciplina', 'fisica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', jsonb_build_array('turma-enem-tarde')
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990603'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'turma-enem', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c6-turma@local.invalid', 'total', 25000, 'renovacao', 25000,
    'termo', v_termo, 'aluno', v_turma, 'turno', 'turma-enem-tarde', 'formato', 'online',
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-06', '2027-06-10',
      '2027-08', '2027-08-10', '2027-09', '2027-09-10',
      '_beneficios36', jsonb_build_object('valor_bruto_centavos', 25000, 'recesso_julho', true)
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c6-turma@local.invalid');
  perform public.matricula27(v_chave, 'c6-turma@local.invalid', 'Caso6 Turma', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c6_turma', asaas_payment_id = 'pay_c6_turma_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  -- 6.1 Executa reservar_pix em julho (2027-07-06):
  --     legado EMITE mensalidade regular; contratos com recesso emitem ZERO e persistem recesso_preservado
  perform private.reservar_pix(date '2027-07-06');

  select valor_centavos into v_val_jul
  from public.mensalidades
  where aluno_id = v_leg and competencia = date '2027-07-01' and descricao_avulsa is null;
  if v_val_jul is distinct from 40000 then
    raise exception 'FALHA_CASO6_LEGADO_JUL: esperado mensalidade regular 40000 em julho, obtido %', v_val_jul;
  end if;

  if exists (select 1 from public.mensalidades where aluno_id in (v_indiv, v_turma) and competencia = date '2027-07-01') then
    raise exception 'FALHA_CASO6_RECESSO_JUL: mensalidade regular emitida em julho para contrato com recesso';
  end if;

  if (select status_competencia from private.beneficios_competencia where aluno_id = v_indiv and competencia = date '2027-07-01') <> 'recesso_preservado'
     or (select status_competencia from private.beneficios_competencia where aluno_id = v_turma and competencia = date '2027-07-01') <> 'recesso_preservado' then
    raise exception 'FALHA_CASO6_STATUS_RECESSO: status recesso_preservado nao persistido';
  end if;

  -- Legado sem recesso não pode emitir reserva de julho
  v_falhou := false;
  begin
    perform public.indicacoes_painel('emitir_reserva_julho', jsonb_build_object(
      'acao_key', 'c6-res-leg-erro', 'motivo', 'Legado sem recesso nao emite reserva',
      'aluno_id', v_leg, 'ano', 2027
    ));
  exception when others then
    if sqlerrm like '%ALUNO_SEM_RECESSO_JULHO%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO6_LEGADO_RES: legado sem recesso emitiu reserva de julho';
  end if;

  -- 6.2 Emite reserva opcional 20% em cobrança avulsa separada (competencia is null) para indiv (6000) e turma (5000)
  v_res_i := public.indicacoes_painel('emitir_reserva_julho', jsonb_build_object(
    'acao_key', 'c6-res-indiv-2027', 'motivo', 'Reserva opcional 20% individual',
    'aluno_id', v_indiv, 'ano', 2027
  ));
  v_res_t := public.indicacoes_painel('emitir_reserva_julho', jsonb_build_object(
    'acao_key', 'c6-res-turma-2027', 'motivo', 'Reserva opcional 20% turma',
    'aluno_id', v_turma, 'ano', 2027
  ));

  if not exists (
    select 1 from public.mensalidades
    where id = (v_res_i->>'faturaId')::uuid
      and competencia is null
      and descricao_avulsa is not null
      and valor_centavos = 6000
  ) then
    raise exception 'FALHA_CASO6_RES_INDIV: cobranca avulsa de 20%% (6000) invalida %', v_res_i;
  end if;

  if not exists (
    select 1 from public.mensalidades
    where id = (v_res_t->>'faturaId')::uuid
      and competencia is null
      and descricao_avulsa is not null
      and valor_centavos = 5000
  ) then
    raise exception 'FALHA_CASO6_RES_TURMA: cobranca avulsa de 20%% (5000) invalida %', v_res_t;
  end if;

  -- A emissão sem pagamento não pode estender o contrato até agosto.
  perform set_config('request.jwt.claim.sub', v_indiv::text, true);
  v_status := private.direito_link27();
  if (v_status->>'acesso_ate') is null or
     (v_status->>'acesso_ate')::timestamptz > timestamptz '2027-07-01 00:00:00-03' then
    raise exception 'Reserva não paga prorrogou acesso ou limite ausente';
  end if;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

  -- Quita ambas as reservas -> dispara trg_reserva_julho36_pagamento
  update public.mensalidades
  set pago_em = clock_timestamp()
  where id in ((v_res_i->>'faturaId')::uuid, (v_res_t->>'faturaId')::uuid);

  if (select count(*) from private.reservas_julho36 where aluno_id in (v_indiv, v_turma) and ano = 2027 and status = 'paga') <> 2 then
    raise exception 'FALHA_CASO6_RES_PAGA: status da reserva nao mudou para paga';
  end if;

  -- 6.3 Preservação de acesso durante julho conforme contrato (sem escalar privilégio de turma!)
  insert into public.materiais_privados (id, publicado, publico, object_path) values
    (v_mat_geral, true, 'geral', 'materiais/geral.pdf'),
    (v_mat_indiv, true, 'individual', 'materiais/enviado.pdf')
  on conflict (id) do nothing;

  insert into public.acessos_materiais (material_id, aluno_id) values
    (v_mat_indiv, v_indiv),
    (v_mat_indiv, v_turma);

  -- Aluno INDIVIDUAL: acesso_ate=2027-08-01, aluno_ativo()=true, can_read_material(geral)=true
  perform set_config('request.jwt.claim.sub', v_indiv::text, true);
  set local role authenticated;
  v_status := public.meu_status_mensalidade();
  if coalesce((v_status->>'acesso_valido')::boolean, false) is not true
     or coalesce((v_status->>'somente_enviados')::boolean, true) is not false
     or (v_status->>'acesso_ate')::timestamptz <> timestamptz '2027-08-01 00:00:00-03'
     or private.aluno_ativo() is not true
     or private.can_read_material(v_mat_geral) is not true
     or private.can_read_material(v_mat_indiv) is not true then
    reset role;
    raise exception 'FALHA_CASO6_ACESSO_INDIV: acesso individual incorreto %', v_status;
  end if;
  reset role;

  -- Aluno TURMA: acesso_ate=2027-08-01, somente_enviados=true, aluno_ativo()=false,
  --              can_read_material(geral)=false, can_read_material(individual)=true
  perform set_config('request.jwt.claim.sub', v_turma::text, true);
  set local role authenticated;
  v_status := public.meu_status_mensalidade();
  if coalesce((v_status->>'acesso_valido')::boolean, false) is not true
     or coalesce((v_status->>'somente_enviados')::boolean, false) is not true
     or (v_status->>'acesso_ate')::timestamptz <> timestamptz '2027-08-01 00:00:00-03'
     or private.aluno_ativo() is not false
     or private.can_read_material(v_mat_geral) is not false
     or private.can_read_material(v_mat_indiv) is not true then
    reset role;
    raise exception 'FALHA_CASO6_ACESSO_TURMA: acesso turma incorreto ou escalado %', v_status;
  end if;
  reset role;

  -- 6.4 Agosto (2027-08-06): bloqueado sem retorno_agosto_confirmado; liberado integral após confirmação
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform private.reservar_pix(date '2027-08-06');

  if exists (
    select 1 from public.mensalidades
    where aluno_id in (v_indiv, v_turma) and competencia = date '2027-08-01'
  ) then
    raise exception 'FALHA_CASO6_AGO_SEM_CONF: mensalidade de agosto emitida sem retorno_agosto_confirmado';
  end if;

  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c6-ret-ago-indiv', 'motivo', 'Confirma retorno agosto individual',
    'aluno_id', v_indiv, 'retorno_agosto_confirmado', true
  ));
  perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
    'acao_key', 'c6-ret-ago-turma', 'motivo', 'Confirma retorno agosto turma',
    'aluno_id', v_turma, 'retorno_agosto_confirmado', true
  ));

  perform private.reservar_pix(date '2027-08-06');

  select valor_centavos into v_val_ago_i
  from public.mensalidades
  where aluno_id = v_indiv and competencia = date '2027-08-01' and descricao_avulsa is null;

  select valor_centavos into v_val_ago_t
  from public.mensalidades
  where aluno_id = v_turma and competencia = date '2027-08-01' and descricao_avulsa is null;

  -- Individual: 30000 - 10% (indicacao elegivel) = 27000 (SEM abater os 6000 de julho!)
  if v_val_ago_i is distinct from 27000 then
    raise exception 'FALHA_CASO6_AGO_INDIV: esperado 27000 em agosto (sem abater 20%% de julho), obtido %', v_val_ago_i;
  end if;

  -- Turma: 25000 integral (SEM abater os 5000 de julho!)
  if v_val_ago_t is distinct from 25000 then
    raise exception 'FALHA_CASO6_AGO_TURMA: esperado 25000 em agosto (sem abater 20%% de julho), obtido %', v_val_ago_t;
  end if;
end $$;

-- =============================================================================
-- 7) CASO 7: RENOVAÇÃO CONTRATADA (ABAIXO, ACIMA, LÍQUIDA/AMBÍGUA E EM BRANCO)
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_abaixo uuid := '70000000-0000-0000-0000-000000000001';
  v_acima  uuid := '70000000-0000-0000-0000-000000000002';
  v_liq    uuid := '70000000-0000-0000-0000-000000000003';
  v_branco uuid := '70000000-0000-0000-0000-000000000004';
  v_fila_id uuid;
  v_fila_ver integer;
  v_prop jsonb;
  v_chave uuid;
  v_mat_read jsonb;
  v_fatura uuid;
  v_aceito timestamptz;
  v_termo text := repeat('Termo oficial de matricula 2027 com recesso em julho e regras de renovacao. ', 10);
  v_px_val integer;
  v_pb private.planos_base_beneficios36;
  v_m_id uuid;
  v_m_val integer;
  v_fila_cnt integer;
  v_bc private.beneficios_competencia;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_abaixo, 'c7-abaixo@local.invalid'),
    (v_acima,  'c7-acima@local.invalid'),
    (v_liq,    'c7-liq@local.invalid'),
    (v_branco, 'c7-branco@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_abaixo, 'Caso7 Abaixo', 'c7-abaixo@local.invalid', true, false),
    (v_acima,  'Caso7 Acima',  'c7-acima@local.invalid',  true, false),
    (v_liq,    'Caso7 Liquida','c7-liq@local.invalid',    true, false),
    (v_branco, 'Caso7 Branco', 'c7-branco@local.invalid', true, false)
  on conflict (user_id) do nothing;

  -- 7.1 Renovação negociada ABAIXO da tabela (tabela 30000, renovação 24000, sem desconto)
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso7 Abaixo', 'whatsapp', '31999990701',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990701'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c7-abaixo@local.invalid', 'total', 30000, 'renovacao', 24000,
    'termo', v_termo, 'aluno', v_abaixo, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-04', '2027-04-12',
      '_beneficios36', jsonb_build_object(
        'valor_tabela_centavos', 30000,
        'valor_renovacao_centavos', 24000,
        'valor_bruto_centavos', 24000,
        'percentual_aplicado', 0,
        'desconto_liquido_em_renovacao', false,
        'renovacao_bruta_confirmada', true,
        'recesso_julho', true
      )
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c7-abaixo@local.invalid');
  perform public.matricula27(v_chave, 'c7-abaixo@local.invalid', 'Caso7 Abaixo', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c7_abaixo', asaas_payment_id = 'pay_c7_abaixo_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  select valor into strict v_px_val from private.planos_pix where aluno_id = v_abaixo;
  select * into strict v_pb from private.planos_base_beneficios36 where aluno_id = v_abaixo;
  if v_px_val <> 24000 or v_pb.valor_bruto_centavos <> 24000 or v_pb.origem_base <> 'matricula27_renovacao' or v_pb.base_confiavel is not true then
    raise exception 'FALHA_CASO7_ABAIXO_PLANO: px=% pb=%', v_px_val, to_jsonb(v_pb);
  end if;

  -- 7.2 Renovação ACIMA da tabela (tabela 30000, renovação 35000, sem desconto)
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso7 Acima', 'whatsapp', '31999990702',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990702'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c7-acima@local.invalid', 'total', 30000, 'renovacao', 35000,
    'termo', v_termo, 'aluno', v_acima, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-04', '2027-04-12',
      '_beneficios36', jsonb_build_object(
        'valor_tabela_centavos', 30000,
        'valor_renovacao_centavos', 35000,
        'valor_bruto_centavos', 35000,
        'percentual_aplicado', 0,
        'desconto_liquido_em_renovacao', false,
        'renovacao_bruta_confirmada', true,
        'recesso_julho', true
      )
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c7-acima@local.invalid');
  perform public.matricula27(v_chave, 'c7-acima@local.invalid', 'Caso7 Acima', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c7_acima', asaas_payment_id = 'pay_c7_acima_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  select valor into strict v_px_val from private.planos_pix where aluno_id = v_acima;
  if v_px_val <> 35000 then
    raise exception 'FALHA_CASO7_ACIMA_PLANO: esperado 35000, obtido %', v_px_val;
  end if;

  -- 7.3 Renovação LÍQUIDA / AMBÍGUA (percentual 10%, renovação 27000 < tabela 30000)
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso7 Liquida', 'whatsapp', '31999990703',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990703'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c7-liq@local.invalid', 'total', 27000, 'renovacao', 27000,
    'termo', v_termo, 'aluno', v_liq, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-04', '2027-04-12',
      '_beneficios36', jsonb_build_object(
        'valor_tabela_centavos', 30000,
        'valor_renovacao_centavos', 27000,
        'valor_bruto_centavos', 27000,
        'percentual_aplicado', 10,
        'desconto_liquido_em_renovacao', true,
        'renovacao_bruta_confirmada', false,
        'recesso_julho', true
      )
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c7-liq@local.invalid');
  perform public.matricula27(v_chave, 'c7-liq@local.invalid', 'Caso7 Liquida', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c7_liq', asaas_payment_id = 'pay_c7_liq_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  select * into strict v_pb from private.planos_base_beneficios36 where aluno_id = v_liq;
  if v_pb.base_confiavel is not false or v_pb.origem_base <> 'renovacao_liquida' then
    raise exception 'FALHA_CASO7_LIQ_PLANO: esperado base_confiavel=false/renovacao_liquida, obtido %', to_jsonb(v_pb);
  end if;

  -- 7.4 Renovação EM BRANCO (renovacao = null) -> NÃO cria private.planos_pix
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso7 Branco', 'whatsapp', '31999990704',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990704'
  order by criado desc limit 1;

  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c7-branco@local.invalid', 'total', 30000, 'renovacao', null,
    'termo', v_termo, 'aluno', v_branco, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-04', '2027-04-12',
      '_beneficios36', jsonb_build_object(
        'valor_tabela_centavos', 30000,
        'valor_renovacao_centavos', null,
        'valor_bruto_centavos', 30000,
        'percentual_aplicado', 0,
        'desconto_liquido_em_renovacao', false,
        'renovacao_bruta_confirmada', false,
        'recesso_julho', true
      )
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c7-branco@local.invalid');
  perform public.matricula27(v_chave, 'c7-branco@local.invalid', 'Caso7 Branco', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c7_branco', asaas_payment_id = 'pay_c7_branco_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  if exists (select 1 from private.planos_pix where aluno_id = v_branco) then
    raise exception 'FALHA_CASO7_BRANCO_PLANO: renovacao em branco nao deve criar planos_pix';
  end if;

  -- Executa reservar_pix para março (2027-03-06)
  perform private.reservar_pix(date '2027-03-06');

  -- Abaixo: emite 24000 + fila_pix
  select id, valor_centavos into strict v_m_id, v_m_val
  from public.mensalidades
  where aluno_id = v_abaixo and competencia = date '2027-03-01' and descricao_avulsa is null;
  select count(*) into v_fila_cnt from private.fila_pix where fatura = v_m_id;
  if v_m_val <> 24000 or v_fila_cnt <> 1 then
    raise exception 'FALHA_CASO7_ABAIXO_EMISSAO: esperado 24000 e 1 fila_pix, obtido val=% fila=%', v_m_val, v_fila_cnt;
  end if;

  -- Acima: emite 35000
  select valor_centavos into strict v_m_val
  from public.mensalidades
  where aluno_id = v_acima and competencia = date '2027-03-01' and descricao_avulsa is null;
  if v_m_val <> 35000 then
    raise exception 'FALHA_CASO7_ACIMA_EMISSAO: esperado 35000, obtido %', v_m_val;
  end if;

  -- Líquida/ambígua: NÃO emite Pix e grava aguardando_conferencia_base
  if exists (select 1 from public.mensalidades where aluno_id = v_liq and competencia = date '2027-03-01' and descricao_avulsa is null) then
    raise exception 'FALHA_CASO7_LIQ_EMISSAO: renovacao liquida/ambigua nao deve emitir Pix';
  end if;
  select * into strict v_bc from private.beneficios_competencia where aluno_id = v_liq and competencia = date '2027-03-01';
  if v_bc.status_competencia <> 'aguardando_conferencia_base' then
    raise exception 'FALHA_CASO7_LIQ_STATUS: esperado aguardando_conferencia_base, obtido %', v_bc.status_competencia;
  end if;

  -- Em branco: NÃO emite Pix
  if exists (select 1 from public.mensalidades where aluno_id = v_branco and competencia = date '2027-03-01' and descricao_avulsa is null) then
    raise exception 'FALHA_CASO7_BRANCO_EMISSAO: renovacao em branco nao deve emitir Pix';
  end if;
end $$;

-- =============================================================================
-- 8) CASO 8: AJUSTE MENSAL, BASE E ARREDONDAMENTO (SIMULAÇÃO VS EFETIVO + PIX EMITIDO)
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_aluno uuid := '80000000-0000-0000-0000-000000000001';
  v_rec   uuid := '80000000-0000-0000-0000-000000000002';
  v_res jsonb;
  v_m_val integer;
  v_bc private.beneficios_competencia;
  v_params private.beneficios_competencia_params36;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_aluno, 'c8-aluno@local.invalid'),
    (v_rec,   'c8-rec@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_aluno, 'Caso8 Aluno', 'c8-aluno@local.invalid', true, true),
    (v_rec,   'Caso8 Rec',   'c8-rec@local.invalid',   true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_aluno, date '2027-02-01', 10, 30000, 'cus_c8_aluno', true)
  on conflict (aluno_id) do nothing;

  insert into private.planos_base_beneficios36 (
    aluno_id, valor_bruto_centavos, base_confiavel, origem_base, recesso_julho
  ) values (
    v_aluno, 30000, true, 'docente_confirmada', false
  ) on conflict (aluno_id) do nothing;

  -- Mensalidade de fevereiro paga para ambos (usada para elegibilidade de indicação em maio)
  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em
  ) values
    (v_aluno, date '2027-02-01', 30000, date '2027-02-10',
     timestamptz '2027-03-13 00:00:00-03', 'cus_c8_aluno', timestamptz '2027-02-08 10:00:00-03'),
    (v_rec,   date '2027-02-01', 30000, date '2027-02-10',
     timestamptz '2027-03-13 00:00:00-03', 'cus_c8_rec',   timestamptz '2027-02-08 10:00:00-03')
  on conflict (aluno_id, competencia) do nothing;

  -- 8.1 previa_competencia com ajuste 21000 é apenas simulação (NÃO grava em params36 nem valores_pix)
  v_res := public.indicacoes_painel('previa_competencia', jsonb_build_object(
    'aluno_id', v_aluno, 'competencia', '2027-04-01',
    'ajuste_manual_centavos', 21000, 'referencia_data', '2027-04-06'
  ));
  if exists (select 1 from private.beneficios_competencia_params36 where aluno_id = v_aluno and competencia = date '2027-04-01')
     or exists (select 1 from private.valores_pix where aluno_id = v_aluno and mes = date '2027-04-01') then
    raise exception 'FALHA_CASO8_PREVIA_GRAVOU: previa_competencia nao pode gravar params36 nem valores_pix';
  end if;

  -- 8.2 recalcular_competencia com ajuste 21000 grava em params36 e valores_pix
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-aj-21000', 'motivo', 'Define ajuste 21000 em abril',
    'aluno_id', v_aluno, 'competencia', '2027-04-01',
    'ajuste_manual_centavos', 21000, 'referencia_data', '2027-04-06'
  ));
  select * into strict v_params from private.beneficios_competencia_params36 where aluno_id = v_aluno and competencia = date '2027-04-01';
  if v_params.ajuste_manual_centavos <> 21000
     or (select valor from private.valores_pix where aluno_id = v_aluno and mes = date '2027-04-01') <> 21000 then
    raise exception 'FALHA_CASO8_AJUSTE_GRAVACAO: params36/valores_pix nao gravaram 21000';
  end if;

  -- 8.3 Reavaliar elegibilidade SEM passar ajuste_manual_centavos MANTÉM 21000
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-reav-manter', 'motivo', 'Reavaliacao sem passar ajuste deve manter 21000',
    'aluno_id', v_aluno, 'competencia', '2027-04-01',
    'referencia_data', '2027-04-06'
  ));
  select * into strict v_params from private.beneficios_competencia_params36 where aluno_id = v_aluno and competencia = date '2027-04-01';
  if v_params.ajuste_manual_centavos <> 21000 then
    raise exception 'FALHA_CASO8_MANTER: reavaliacao descartou ajuste 21000 (%)', v_params.ajuste_manual_centavos;
  end if;

  -- 8.4 Substituir ajuste (21000 -> 22000) e emitir via reservar_pix -> emite 22000!
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-aj-22000', 'motivo', 'Substitui ajuste para 22000',
    'aluno_id', v_aluno, 'competencia', '2027-04-01',
    'ajuste_manual_centavos', 22000, 'referencia_data', '2027-04-06'
  ));
  perform private.reservar_pix(date '2027-04-06');

  select valor_centavos into strict v_m_val
  from public.mensalidades
  where aluno_id = v_aluno and competencia = date '2027-04-01' and descricao_avulsa is null;
  if v_m_val <> 22000 then
    raise exception 'FALHA_CASO8_EMISSAO_AJUSTE: esperado 22000 na mensalidade, obtido %', v_m_val;
  end if;

  -- 8.5 Ajuste após Pix já emitido: mensalidades.valor_centavos permanece 22000 e divergencia_pix = true
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-aj-pos-pix', 'motivo', 'Ajuste apos Pix ja emitido',
    'aluno_id', v_aluno, 'competencia', '2027-04-01',
    'ajuste_manual_centavos', 19000, 'referencia_data', '2027-04-06'
  ));
  select valor_centavos into strict v_m_val
  from public.mensalidades
  where aluno_id = v_aluno and competencia = date '2027-04-01' and descricao_avulsa is null;
  select * into strict v_bc from private.beneficios_competencia where aluno_id = v_aluno and competencia = date '2027-04-01';
  if v_m_val <> 22000 or v_bc.divergencia_pix is not true then
    raise exception 'FALHA_CASO8_POS_PIX: mensalidade=% divergencia=%', v_m_val, v_bc.divergencia_pix;
  end if;

  -- 8.6 Apagar ajuste (limpar_ajuste = true) em maio -> volta à base do plano (30000 - 10% = 27000)
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-mai-aj', 'motivo', 'Define ajuste temporario em maio',
    'aluno_id', v_aluno, 'competencia', '2027-05-01',
    'ajuste_manual_centavos', 21000, 'referencia_data', '2027-05-06'
  ));
  if (public.indicacoes_painel('previa_competencia',jsonb_build_object(
    'aluno_id',v_aluno,'competencia','2027-05-01','limpar_ajuste',true
  ))->>'totalCentavos')::int is distinct from 30000 then
    raise exception 'Previa de remocao conservou ajuste';
  end if;
  if (select valor from private.valores_pix where aluno_id=v_aluno and mes='2027-05-01') is distinct from 21000 then
    raise exception 'Previa alterou valor';
  end if;
  update private.valores_pix set valor=23500 where aluno_id=v_aluno and mes='2027-05-01';
  if (public.indicacoes_painel('previa_competencia',jsonb_build_object(
    'aluno_id',v_aluno,'competencia','2027-05-01'
  ))->>'totalCentavos')::int is distinct from 23500 then
    raise exception 'Edicao posterior em Pagamentos ignorada';
  end if;
  delete from private.valores_pix where aluno_id=v_aluno and mes='2027-05-01';
  if (public.indicacoes_painel('previa_competencia',jsonb_build_object(
    'aluno_id',v_aluno,'competencia','2027-05-01'
  ))->>'totalCentavos')::int is distinct from 30000 then
    raise exception 'Exclusao em Pagamentos ignorada';
  end if;
  insert into private.valores_pix(aluno_id,mes,valor) values(v_aluno,'2027-05-01',21000);
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-mai-limpar', 'motivo', 'Limpa ajuste em maio',
    'aluno_id', v_aluno, 'competencia', '2027-05-01',
    'limpar_ajuste', true, 'referencia_data', '2027-05-06'
  ));
  if exists (select 1 from private.beneficios_competencia_params36 where aluno_id = v_aluno and competencia = date '2027-05-01')
     or exists (select 1 from private.valores_pix where aluno_id = v_aluno and mes = date '2027-05-01') then
    raise exception 'FALHA_CASO8_LIMPAR: limpar_ajuste nao removeu params36/valores_pix';
  end if;

  -- 8.7 base_centavos override (25005) + arredondamento floor vs ceil persistidos e respeitados na emissão
  -- Cria indicação 10% a partir de maio: 10% de 25005 = 2500.5 -> floor: desconto 2500 (total 22505); ceil: desconto 2501 (total 22504)
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'c8-vinc-0001', 'motivo', 'Indicacao 10% para teste de arredondamento floor/ceil',
    'tipo', 'indicacao_comum', 'indicador_aluno_id', v_aluno,
    'indicado_aluno_id', v_rec, 'competencia_inicial', '2027-05-01'
  ));
  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-mai-floor', 'motivo', 'Base override 25005 com floor',
    'aluno_id', v_aluno, 'competencia', '2027-05-01',
    'base_centavos', 25005, 'arredondamento', 'floor', 'referencia_data', '2027-05-06'
  ));
  select * into strict v_bc from private.beneficios_competencia where aluno_id = v_aluno and competencia = date '2027-05-01';
  if v_bc.total_centavos <> 22505 then
    raise exception 'FALHA_CASO8_FLOOR: esperado 22505, obtido %', v_bc.total_centavos;
  end if;

  perform public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'c8-mai-ceil', 'motivo', 'Altera arredondamento para ceil mantendo base 25005',
    'aluno_id', v_aluno, 'competencia', '2027-05-01',
    'arredondamento', 'ceil', 'referencia_data', '2027-05-06'
  ));
  perform private.reservar_pix(date '2027-05-06');
  select valor_centavos into strict v_m_val
  from public.mensalidades
  where aluno_id = v_aluno and competencia = date '2027-05-01' and descricao_avulsa is null;
  if v_m_val <> 22504 then
    raise exception 'FALHA_CASO8_CEIL_EMISSAO: esperado 22504 (ceil com base 25005), obtido %', v_m_val;
  end if;
end $$;

-- =============================================================================
-- 9) CASO 9: JULHO OBRIGATÓRIO EM CONTRATOS 2027 VS LEGADOS + AGUARDANDO_RETORNO_AGOSTO
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_c27  uuid := '90000000-0000-0000-0000-000000000001';
  v_leg  uuid := '90000000-0000-0000-0000-000000000002';
  v_fila_id uuid;
  v_fila_ver integer;
  v_prop jsonb;
  v_chave uuid;
  v_mat_read jsonb;
  v_fatura uuid;
  v_aceito timestamptz;
  v_termo text := repeat('Termo oficial de matricula 2027 com recesso obrigatorio em julho. ', 10);
  v_falhou boolean;
  v_bc private.beneficios_competencia;
  v_val_jul integer;
  v_val_ago integer;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  insert into auth.users (id, email) values
    (v_c27, 'c9-c27@local.invalid'),
    (v_leg, 'c9-leg@local.invalid')
  on conflict (id) do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_c27, 'Caso9 Contrato27', 'c9-c27@local.invalid', true, false),
    (v_leg, 'Caso9 Legado',     'c9-leg@local.invalid', true, true)
  on conflict (user_id) do nothing;

  -- 9.1 propor_matricula27 com recesso_julho = false deve ser REJEITADO com RECESSO_OBRIGATORIO_CONTRATO27
  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual', 'nome', 'Caso9 Contrato27', 'whatsapp', '31999990901',
    'serie', '3o EM', 'disciplina', 'matematica', 'formatoPreferido', 'online',
    'ehMenor', false, 'turmasInteresseIds', '[]'::jsonb
  ));
  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27 where contato->>'whatsapp' = '31999990901'
  order by criado desc limit 1;

  v_falhou := false;
  begin
    perform public.propor_matricula27(v_fila_id, jsonb_build_object(
      'modalidade', 'individual', 'versao', v_fila_ver,
      'inicio', '2027-02-10', 'proxima', '2027-03-10',
      'email', 'c9-c27@local.invalid', 'total', 30000, 'renovacao', 30000,
      'termo', v_termo, 'aluno', v_c27, 'turno', null,
      'calendario', jsonb_build_object(
        '2027-03', '2027-03-10', '2027-08', '2027-08-10',
        '_beneficios36', jsonb_build_object('valor_bruto_centavos', 30000, 'recesso_julho', false)
      )
    ));
  exception when others then
    if sqlerrm like '%RECESSO_OBRIGATORIO_CONTRATO27%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO9_PROPOR_RECESSO: propor_matricula27 aceitou recesso_julho=false';
  end if;

  -- Cria contrato 2027 válido (recesso_julho = true) e quita 1ª mensalidade
  v_prop := public.propor_matricula27(v_fila_id, jsonb_build_object(
    'modalidade', 'individual', 'versao', v_fila_ver,
    'inicio', '2027-02-10', 'proxima', '2027-03-10',
    'email', 'c9-c27@local.invalid', 'total', 30000, 'renovacao', 30000,
    'termo', v_termo, 'aluno', v_c27, 'turno', null,
    'calendario', jsonb_build_object(
      '2027-03', '2027-03-10', '2027-08', '2027-08-10',
      '_beneficios36', jsonb_build_object('valor_bruto_centavos', 30000, 'recesso_julho', true)
    )
  ));
  v_chave := (v_prop->>'chave')::uuid;
  v_mat_read := public.matricula27(v_chave, 'c9-c27@local.invalid');
  perform public.matricula27(v_chave, 'c9-c27@local.invalid', 'Caso9 Contrato27', v_mat_read->>'hash');
  select fatura, aceito into strict v_fatura, v_aceito from private.matricula_link27 where chave = v_chave;
  update public.mensalidades
  set asaas_cliente_id = 'cus_c9_c27', asaas_payment_id = 'pay_c9_c27_01', pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  -- 9.2 configurar_plano_beneficio com recesso_julho = false em contrato 2027 ativo -> REJEITADO
  v_falhou := false;
  begin
    perform public.indicacoes_painel('configurar_plano_beneficio', jsonb_build_object(
      'acao_key', 'c9-cfg-recesso-false', 'motivo', 'Tentativa de desligar recesso em contrato 2027',
      'aluno_id', v_c27, 'recesso_julho', false
    ));
  exception when others then
    if sqlerrm like '%RECESSO_OBRIGATORIO_CONTRATO27%' then
      v_falhou := true;
    end if;
  end;
  if not v_falhou then
    raise exception 'FALHA_CASO9_CFG_RECESSO: configurar_plano_beneficio aceitou recesso_julho=false em contrato 2027';
  end if;

  -- 9.3 Contrato legado (sem matricula_link27) com recesso_julho = false
  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_leg, date '2027-02-01', 10, 42000, 'cus_c9_leg', true)
  on conflict (aluno_id) do nothing;
  insert into private.planos_base_beneficios36 (
    aluno_id, valor_bruto_centavos, base_confiavel, origem_base, recesso_julho
  ) values (
    v_leg, 42000, true, 'docente_confirmada', false
  ) on conflict (aluno_id) do nothing;

  -- Emite julho e agosto
  perform private.reservar_pix(date '2027-07-06');
  perform private.reservar_pix(date '2027-08-06');

  -- Contrato 2027 em agosto sem retorno_agosto_confirmado: NÃO emite e grava aguardando_retorno_agosto
  if exists (select 1 from public.mensalidades where aluno_id = v_c27 and competencia = date '2027-08-01' and descricao_avulsa is null) then
    raise exception 'FALHA_CASO9_AGO_EMITIDO: contrato 2027 emitiu agosto sem retorno_agosto_confirmado';
  end if;
  select * into strict v_bc from private.beneficios_competencia where aluno_id = v_c27 and competencia = date '2027-08-01';
  if v_bc.status_competencia <> 'aguardando_retorno_agosto' then
    raise exception 'FALHA_CASO9_AGO_STATUS: esperado aguardando_retorno_agosto, obtido %', v_bc.status_competencia;
  end if;

  -- Legado emite julho e agosto normalmente
  select valor_centavos into strict v_val_jul from public.mensalidades where aluno_id = v_leg and competencia = date '2027-07-01' and descricao_avulsa is null;
  select valor_centavos into strict v_val_ago from public.mensalidades where aluno_id = v_leg and competencia = date '2027-08-01' and descricao_avulsa is null;
  if v_val_jul <> 42000 or v_val_ago <> 42000 then
    raise exception 'FALHA_CASO9_LEGADO: esperado 42000 em julho e agosto, obtido jul=% ago=%', v_val_jul, v_val_ago;
  end if;
end $$;

-- =============================================================================
-- 10) CASO 10: CALENDÁRIO COM DOIS MUNICÍPIOS + NULL SEGURO + VIRADA DE MÊS
-- =============================================================================
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_d1 date;
  v_d2 date;
  v_d3 date;
  v_d4 date;
  v_d5 date;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'c10-fer-sp-0413', 'motivo', 'Feriado municipal sintetico SP',
    'data', '2027-04-13', 'escopo', 'municipal', 'uf', 'SP', 'municipio', 'cidade ficticia',
    'nome', 'Aniversario Cidade Ficticia SP'
  ));
  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'c10-fer-mg-0430', 'motivo', 'Feriado municipal sintetico MG virada de mes',
    'data', '2027-04-30', 'escopo', 'municipal', 'uf', 'MG', 'municipio', 'congonhas',
    'nome', 'Feriado Municipal Congonhas'
  ));

  v_d1 := private.proximo_dia_util_ind36(date '2027-04-13', 'MG', 'congonhas');
  v_d2 := private.proximo_dia_util_ind36(date '2027-04-13', null, null);
  v_d3 := private.proximo_dia_util_ind36(date '2027-04-13', 'SP', 'cidade ficticia');
  v_d4 := private.proximo_dia_util_ind36(date '2027-04-30', 'MG', 'congonhas');
  v_d5 := private.proximo_dia_util_ind36(date '2027-04-30', 'SP', 'cidade ficticia');

  if v_d1 <> date '2027-04-13' then
    raise exception 'FALHA_CASO10_D1: esperado 2027-04-13 (MG/congonhas), obtido %', v_d1;
  end if;
  if v_d2 <> date '2027-04-13' then
    raise exception 'FALHA_CASO10_D2: esperado 2027-04-13 (null/null nao pode puxar feriado de SP), obtido %', v_d2;
  end if;
  if v_d3 <> date '2027-04-14' then
    raise exception 'FALHA_CASO10_D3: esperado 2027-04-14 (SP/cidade ficticia), obtido %', v_d3;
  end if;
  if v_d4 <> date '2027-05-03' then
    raise exception 'FALHA_CASO10_D4: esperado 2027-05-03 (MG/congonhas virada de mes + 01/05 + fim de semana), obtido %', v_d4;
  end if;
  if v_d5 <> date '2027-04-30' then
    raise exception 'FALHA_CASO10_D5: esperado 2027-04-30 (SP/cidade ficticia), obtido %', v_d5;
  end if;
end $$;
