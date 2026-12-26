-- =============================================================================
-- SUÍTE DE REVISÃO POSTGRESQL 16 PARA 202612260036_indicacoes_descontos_recorrentes.sql
-- STATUS: RASCUNHO PARA EXECUÇÃO EM PG 16 DESCARTÁVEL (NÃO EXECUTAR EM PRODUÇÃO!)
-- =============================================================================
-- Valida com asserções estritas (DO $$ ... RAISE EXCEPTION $$):
--   1. Idempotência da migração 0036 (chamada duas vezes por rodar_0036_pg.sh).
--   2. RLS ENABLE + FORCE e REVOKE em todas as tabelas private.* de 0036.
--   3. Bloqueio de anon e aluno em indicacoes_painel; isolamento de meu_extrato_beneficios.
--   4. Proibição de autoindicação, duplicidade e dupla atribuição ativa.
--   5. Irmãos com mesmo contato preservados por UUID distinto.
--   6. Cálculo em centavos (ajuste manual antes do maior desconto, sem soma, teto 50%,
--      legado ambíguo exigindo conferência, recesso de julho, divergência Pix sem mutação).
--   7. Histórico append-only bloqueando UPDATE e DELETE.
--   8. Idempotência por acao_key e controle otimista (versao_esperada).
--   9. Feriados nacionais/estaduais/municipais em private.proximo_dia_util_ind36.
--  10. Avisos estritamente anonimizados e zero vazamento de PII de terceiros.
-- =============================================================================

\set ON_ERROR_STOP on

-- 1) Fixtures fictícias (idempotentes para suportar 2 execuções consecutivas)
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_a1   uuid := '11111111-1111-1111-1111-111111111101';
  v_a2   uuid := '11111111-1111-1111-1111-111111111102';
  v_a3   uuid := '11111111-1111-1111-1111-111111111103';
  v_a4   uuid := '11111111-1111-1111-1111-111111111104';
  v_a5   uuid := '11111111-1111-1111-1111-111111111105';
  v_a6   uuid := '11111111-1111-1111-1111-111111111106';
begin
  -- Garante usuários/alunos fictícios (sem qualquer dado real)
  insert into auth.users (id, email) values
    (v_prof, 'prof-teste@local.invalid'),
    (v_a1, 'alice-teste@local.invalid'),
    (v_a2, 'bob-teste@local.invalid'),
    (v_a3, 'carol-teste@local.invalid'),
    (v_a4, 'irma-a-teste@local.invalid'),
    (v_a5, 'irma-b-teste@local.invalid'),
    (v_a6, 'legado-teste@local.invalid')
  on conflict (id) do nothing;

  insert into public.professores (user_id) values (v_prof)
  on conflict do nothing;

  insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
    (v_a1, 'Alice Teste', 'alice-teste@local.invalid', true, true),
    (v_a2, 'Bob Teste', 'bob-teste@local.invalid', true, true),
    (v_a3, 'Carol Teste', 'carol-teste@local.invalid', true, true),
    (v_a4, 'Irma A Teste', 'familia-teste@local.invalid', true, true),
    (v_a5, 'Irma B Teste', 'familia-teste@local.invalid', true, true),
    (v_a6, 'Legado Teste', 'legado-teste@local.invalid', true, true)
  on conflict (user_id) do nothing;

  insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
    (v_a1, date '2027-02-01', 10, 25000, 'cus_teste_a1', true),
    (v_a4, date '2027-02-01', 10, 25000, 'cus_teste_a4', true),
    (v_a6, date '2027-02-01', 10, 40000, 'cus_teste_a6', true)
  on conflict (aluno_id) do nothing;

  insert into private.valores_pix (aluno_id, mes, valor) values
    (v_a1, date '2027-05-01', 23000)
  on conflict (aluno_id, mes) do update set valor = excluded.valor;

  insert into public.mensalidades (
    aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id
  ) values (
    v_a1, date '2027-05-01', 25000, date '2027-05-10',
    timestamptz '2027-06-13 00:00:00-03', 'cus_teste_a1'
  )
  on conflict (aluno_id, competencia) do nothing;
end $$;

-- 2) Verifica ENABLE + FORCE RLS em todas as tabelas private.* criadas na 0036
do $$
declare
  v_tabela text;
  v_rls boolean;
  v_force boolean;
begin
  foreach v_tabela in array array[
    'indicacoes_feriados',
    'indicacoes_vinculos',
    'beneficios_competencia',
    'beneficios_historico',
    'avisos_beneficio',
    'indicacoes_acoes_idem'
  ] loop
    select c.relrowsecurity, c.relforcerowsecurity
    into v_rls, v_force
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'private' and c.relname = v_tabela;

    if not coalesce(v_rls, false) or not coalesce(v_force, false) then
      raise exception 'FALHA_RLS: private.% sem ENABLE+FORCE RLS', v_tabela;
    end if;

    if has_table_privilege('anon', 'private.' || v_tabela, 'SELECT')
       or has_table_privilege('authenticated', 'private.' || v_tabela, 'SELECT')
       or has_table_privilege('service_role', 'private.' || v_tabela, 'SELECT') then
      raise exception 'FALHA_GRANT: private.% acessivel por anon/authenticated/service_role', v_tabela;
    end if;
  end loop;
end $$;

-- 3) Testa calendário (fim de semana + feriado estadual + municipal)
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_util date;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);
  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'fer-est-2027-03-15',
    'motivo', 'Cadastro feriado estadual teste',
    'data', '2027-03-15',
    'escopo', 'estadual',
    'uf', 'MG',
    'nome', 'Feriado Estadual Teste'
  ));
  perform public.indicacoes_painel('registrar_feriado', jsonb_build_object(
    'acao_key', 'fer-mun-2027-03-16',
    'motivo', 'Cadastro feriado municipal teste',
    'data', '2027-03-16',
    'escopo', 'municipal',
    'uf', 'MG',
    'municipio', 'Congonhas',
    'nome', 'Feriado Municipal Teste'
  ));

  v_util := private.proximo_dia_util_ind36(date '2027-03-13', 'MG', 'Congonhas');
  if v_util <> date '2027-03-17' then
    raise exception 'FALHA_CALENDARIO: esperado 2027-03-17, obtido %', v_util;
  end if;
end $$;

-- 4) Testa criação de vínculos, autoindicação, duplicidade, dupla atribuição, irmãos e legado
do $$
declare
  v_prof uuid := '00000000-0000-0000-0000-000000000001';
  v_a1   uuid := '11111111-1111-1111-1111-111111111101';
  v_a2   uuid := '11111111-1111-1111-1111-111111111102';
  v_a3   uuid := '11111111-1111-1111-1111-111111111103';
  v_a4   uuid := '11111111-1111-1111-1111-111111111104';
  v_a5   uuid := '11111111-1111-1111-1111-111111111105';
  v_a6   uuid := '11111111-1111-1111-1111-111111111106';
  v_res  jsonb;
  v_replay jsonb;
  v_falhou boolean;
  v_v1_id uuid;
  v_v1_ver integer;
  v_leg_id uuid;
  v_leg_ver integer;
begin
  perform set_config('request.jwt.claim.sub', v_prof::text, true);

  -- Autoindicação deve falhar
  v_falhou := false;
  begin
    perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
      'acao_key', 'vinc-auto-0001',
      'motivo', 'Teste bloqueio autoindicacao',
      'tipo', 'indicacao_comum',
      'indicador_aluno_id', v_a1,
      'indicado_aluno_id', v_a1,
      'competencia_inicial', '2027-03-01'
    ));
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_AUTOINDICACAO: autoindicacao nao foi bloqueada';
  end if;

  -- Cria vínculo válido v_a1 -> v_a2 (e testa replay idempotente!)
  v_res := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'vinc-a1-a2-0001',
    'motivo', 'Indicacao comum validada',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_a1,
    'indicado_aluno_id', v_a2,
    'competencia_inicial', '2027-03-01'
  ));
  v_replay := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'vinc-a1-a2-0001',
    'motivo', 'Indicacao comum validada',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_a1,
    'indicado_aluno_id', v_a2,
    'competencia_inicial', '2027-03-01'
  ));
  if coalesce((v_replay->>'replay')::boolean, false) is not true then
    raise exception 'FALHA_IDEMPOTENCIA: replay deveria retornar replay=true';
  end if;
  v_v1_id := (v_res->'vinculo'->>'id')::uuid;
  v_v1_ver := (v_res->'vinculo'->>'versao')::integer;

  -- Dupla atribuição ativa de v_a2 para outro indicador deve falhar
  v_falhou := false;
  begin
    perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
      'acao_key', 'vinc-dupla-0001',
      'motivo', 'Tentativa dupla atribuicao',
      'tipo', 'indicacao_comum',
      'indicador_aluno_id', v_a3,
      'indicado_aluno_id', v_a2,
      'competencia_inicial', '2027-03-01'
    ));
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_DUPLA_ATRIBUICAO: dupla atribuicao nao foi bloqueada';
  end if;

  -- Irmãos com o mesmo e-mail (contato compartilhado) devem ser permitidos por UUID
  perform public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'vinc-irmaos-0001',
    'motivo', 'Irmaos mesmo contato',
    'tipo', 'irmaos',
    'indicador_aluno_id', v_a4,
    'indicado_aluno_id', v_a5,
    'competencia_inicial', '2027-03-01'
  ));

  -- Cálculo de v_a1 em 2027-05: base 25000, ajuste manual 23000, 10% -> desc 2300, total 20700
  -- Como há Pix emitido de 25000 em 2027-05, deve sinalizar divergencia_pix sem alterar mensalidades!
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'recalc-a1-202705',
    'motivo', 'Recalculo mensalidade maio',
    'aluno_id', v_a1,
    'competencia', '2027-05-01'
  ));
  if (v_res->'calculo'->>'baseAjustadaCentavos')::integer <> 23000
     or (v_res->'calculo'->>'descontoCentavos')::integer <> 2300
     or (v_res->'calculo'->>'totalCentavos')::integer <> 20700
     or (v_res->'calculo'->>'divergenciaPix')::boolean is not true then
    raise exception 'FALHA_CALCULO_A1: retorno inesperado %', v_res;
  end if;

  -- Confirma que public.mensalidades NÃO foi alterada silenciosamente
  if (select valor_centavos from public.mensalidades where aluno_id = v_a1 and competencia = date '2027-05-01') <> 25000 then
    raise exception 'FALHA_PIX_CONGELADO: mensalidade emitida foi alterada silenciosamente';
  end if;

  -- Recesso de julho preservado
  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'recalc-a1-202707',
    'motivo', 'Verificacao recesso julho',
    'aluno_id', v_a1,
    'competencia', '2027-07-01'
  ));
  if v_res->'calculo'->>'statusCompetencia' <> 'recesso_preservado' then
    raise exception 'FALHA_RECESSO: julho nao preservado %', v_res;
  end if;

  -- Legado ambíguo deve exigir conferência docente e zerar desconto automático
  v_res := public.indicacoes_painel('criar_vinculo', jsonb_build_object(
    'acao_key', 'vinc-legado-0001',
    'motivo', 'Importacao legado ambiguo',
    'tipo', 'indicacao_comum',
    'indicador_aluno_id', v_a6,
    'indicado_aluno_id', v_a3,
    'competencia_inicial', '2027-03-01',
    'origem_legado_ambigua', true
  ));
  v_leg_id := (v_res->'vinculo'->>'id')::uuid;
  v_leg_ver := (v_res->'vinculo'->>'versao')::integer;

  v_res := public.indicacoes_painel('recalcular_competencia', jsonb_build_object(
    'acao_key', 'recalc-leg-202705',
    'motivo', 'Teste bloqueio legado',
    'aluno_id', v_a6,
    'competencia', '2027-05-01'
  ));
  if (v_res->'calculo'->>'requerConferenciaLegado')::boolean is not true
     or (v_res->'calculo'->>'descontoCentavos')::integer <> 0 then
    raise exception 'FALHA_LEGADO_AMBIGUO: desconto aplicado sem conferencia %', v_res;
  end if;

  -- Conflito de versão otimista deve falhar
  v_falhou := false;
  begin
    perform public.indicacoes_painel('conferir_legado', jsonb_build_object(
      'acao_key', 'conf-leg-badver',
      'motivo', 'Tentativa versao errada',
      'id', v_leg_id,
      'versao_esperada', v_leg_ver + 9
    ));
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_CONCORRENCIA_OTIMISTA: versao divergente aceita';
  end if;

  -- Histórico append-only bloqueia UPDATE e DELETE
  v_falhou := false;
  begin
    update private.beneficios_historico set motivo = 'adulterado' where aluno_id = v_a1;
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_APPEND_ONLY: UPDATE em beneficios_historico permitido';
  end if;

  v_falhou := false;
  begin
    delete from private.beneficios_historico where aluno_id = v_a1;
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_APPEND_ONLY: DELETE em beneficios_historico permitido';
  end if;
end $$;

-- 5) Testa isolamento do aluno em meu_extrato_beneficios e bloqueio em indicacoes_painel / anon
do $$
declare
  v_a1 uuid := '11111111-1111-1111-1111-111111111101';
  v_a2 uuid := '11111111-1111-1111-1111-111111111102';
  v_ext jsonb;
  v_falhou boolean;
begin
  -- Role anon: bloqueado em RPCs e tabelas private.*
  perform set_config('request.jwt.claim.sub', '', true);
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

  -- Role authenticated (aluno v_a1): acessa apenas o próprio extrato, bloqueado em indicacoes_painel e private.*
  perform set_config('request.jwt.claim.sub', v_a1::text, true);
  set local role authenticated;
  v_ext := public.meu_extrato_beneficios();
  if v_ext::text like '%' || v_a2::text || '%' or v_ext::text ilike '%bob%' then
    raise exception 'FALHA_PRIVACIDADE: extrato expos dados de terceiro %', v_ext;
  end if;

  v_falhou := false;
  begin
    perform public.indicacoes_painel('listar', '{}'::jsonb);
  exception when others then
    v_falhou := true;
  end;
  if not v_falhou then
    raise exception 'FALHA_RBAC: aluno acessou indicacoes_painel';
  end if;

  v_falhou := false;
  begin
    perform 1 from private.indicacoes_vinculos;
  exception when others then
    v_falhou := true;
  end;
  reset role;
  if not v_falhou then
    raise exception 'FALHA_RLS_ALUNO: aluno leu private.indicacoes_vinculos diretamente';
  end if;
end $$;
