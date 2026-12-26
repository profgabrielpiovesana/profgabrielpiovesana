import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {CalendarioFeriados} from '../../scripts/campanhas/calendario27.mjs'
import {cotar} from '../../scripts/campanhas/proposta27.mjs'
import {
  LIMITES_PIX_CENTAVOS,
  sha256Hex,
  calcularComposicaoMensalidade,
  calcularReservaJulho,
  avaliarElegibilidadeIndicacao,
  reconciliarEventosIndicacoes,
  gerarAvisoAnonimizado,
} from '../../scripts/portal/indicacoes-motor.mjs'

test('sha256Hex puro coincide exatamente com node:crypto', () => {
  for (const entrada of ['', 'abc', 'aviso_ben_teste_2027-05', 'áéíóú ç ã õ']) {
    const esperado = crypto.createHash('sha256').update(entrada, 'utf8').digest('hex')
    assert.equal(sha256Hex(entrada), esperado)
  }
})

test('ajuste em branco mantém tabela/base contratada e nunca zera', () => {
  for (const vazio of [null, undefined, '', '   ']) {
    const r = calcularComposicaoMensalidade({
      baseCentavos: 25000,
      ajusteManualCentavos: vazio,
      beneficiosElegiveis: {indicadosPagos: ['a1']},
    })
    assert.equal(r.baseCentavos, 25000)
    assert.equal(r.baseAjustadaCentavos, 25000)
    assert.equal(r.ajusteManualCentavos, null)
    assert.equal(r.percentualAplicado, 10)
    assert.equal(r.descontoCentavos, 2500)
    assert.equal(r.totalCentavos, 22500)
    assert.equal(r.statusCompetencia, 'calculada')
    assert.equal(r.foraFaixaPix, false)
    assert.equal(r.bloquearPix, false)
  }
  assert.throws(() => calcularComposicaoMensalidade({baseCentavos: 25000, ajusteManualCentavos: 0}))
})

test('ajuste manual é aplicado ANTES do maior benefício elegível e nunca soma nem reaplica sobre líquido', () => {
  // Override absoluto (compatível com proposta27.mjs)
  const r = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    ajusteManualCentavos: 23000,
    beneficiosElegiveis: {
      indicadosPagos: ['i1', 'i1'], // duplicata conta só 1 -> 10%
      organizadosEmDia: ['o1', 'o2', 'o3', 'o4'], // 4 -> 15%
      totalIrmaos: 3, // 10%
    },
  })
  assert.equal(r.baseAjustadaCentavos, 23000)
  assert.equal(r.programaAplicado, 'organizador_turma')
  assert.equal(r.percentualAplicado, 15)
  assert.equal(r.descontoCentavos, 3450) // 15% de 23000 = 3450 (não soma 10%+15%+10%)
  assert.equal(r.totalCentavos, 19550)
  assert.equal(r.ordemAplicacao, 'ajuste_manual_antes_desconto')

  // Compatibilidade direta com proposta27.mjs
  const p27 = cotar(
    {modalidade: 'turma-enem', frequencia: 2, inicio: '2027-02-01', horario: 'Seg 14h', valorAjustado: 23000},
    {irmaos: 3, indicadosPagos: [1, 1], organizadosEmDia: [1, 2, 3, 4]},
  )
  assert.equal(r.totalCentavos, p27.valores.total)
  assert.equal(r.descontoCentavos, p27.valores.desconto)

  // Compatibilidade com deltaManualCentavos (motor v6)
  const rDelta = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    deltaManualCentavos: -2000,
    beneficiosElegiveis: {organizadosEmDia: ['o1', 'o2', 'o3', 'o4']},
  })
  assert.equal(rDelta.baseAjustadaCentavos, 23000)
  assert.equal(rDelta.totalCentavos, 19550)

  // Recalcular não pode reaplicar desconto sobre o total líquido
  const segundo = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    ajusteManualCentavos: 23000,
    beneficiosElegiveis: {organizadosEmDia: ['o1', 'o2', 'o3', 'o4']},
  })
  assert.equal(segundo.totalCentavos, r.totalCentavos)
})

test('origemLegadoAmbigua, baseConfiavel=false e renovacaoLiquida=true exigem conferência e bloqueiam Pix/desconto (Fix #1)', () => {
  const legado = calcularComposicaoMensalidade({
    baseCentavos: 40000,
    ajusteManualCentavos: 35000,
    beneficiosElegiveis: {indicadosPagos: ['i1', 'i2', 'i3']},
    origemLegadoAmbigua: true,
  })
  assert.equal(legado.requerConferenciaDocente, true)
  assert.equal(legado.bloquearPix, true)
  assert.equal(legado.origemLegadoAmbigua, true)
  assert.equal(legado.statusCompetencia, 'aguardando_conferencia_legado')
  assert.equal(legado.programaAplicado, 'nenhum')
  assert.equal(legado.percentualAplicado, 0)
  assert.equal(legado.descontoAplicadoCentavos, 0)
  assert.equal(legado.descontoCentavos, 0)
  assert.equal(legado.baseAjustadaCentavos, 35000)
  assert.equal(legado.totalCentavos, 35000)

  // Renovação líquida: nunca reaplicar desconto sobre valor já líquido
  const renovLiq = calcularComposicaoMensalidade({
    baseCentavos: 22500,
    beneficiosElegiveis: {indicadosPagos: ['i1']},
    renovacaoLiquida: true,
  })
  assert.equal(renovLiq.requerConferenciaDocente, true)
  assert.equal(renovLiq.bloquearPix, true)
  assert.equal(renovLiq.statusCompetencia, 'aguardando_conferencia_base')
  assert.equal(renovLiq.percentualAplicado, 0)
  assert.equal(renovLiq.descontoCentavos, 0)
  assert.equal(renovLiq.totalCentavos, 22500)
  assert.equal(renovLiq.renovacaoLiquida, true)

  // Base ausente / não confiável
  const semBase = calcularComposicaoMensalidade({
    baseCentavos: null,
    beneficiosElegiveis: {indicadosPagos: ['i1']},
    baseConfiavel: false,
  })
  assert.equal(semBase.requerConferenciaDocente, true)
  assert.equal(semBase.bloquearPix, true)
  assert.equal(semBase.statusCompetencia, 'aguardando_conferencia_base')
  assert.equal(semBase.totalCentavos, null)

  // Reconciliador encaminha renovação líquida e base não confiável para conferência sem Pix
  const rec = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b1', vencimentoNominal: '2027-03-05', pago: true},
      {vinculoId: 'v2', tipo: 'indicacao_comum', indicadorAlunoId: 'carla', indicadoAlunoId: 'b2', vencimentoNominal: '2027-03-05', pago: true},
    ],
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-03-10',
    basesPorAluno: {alice: 22500, carla: 25000},
    renovacaoLiquidaPorAluno: {alice: true},
    baseConfiavelPorAluno: {carla: false},
  })
  assert.equal(rec.resultadosPorAluno.alice.composicao.statusCompetencia, 'aguardando_conferencia_base')
  assert.equal(rec.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
  assert.equal(rec.resultadosPorAluno.alice.bloquearPix, true)
  assert.equal(rec.resultadosPorAluno.alice.requerConferenciaDocente, true)
  assert.equal(rec.resultadosPorAluno.carla.composicao.statusCompetencia, 'aguardando_conferencia_base')
  assert.equal(rec.resultadosPorAluno.carla.bloquearPix, true)
})

test('limites Pix (500..1000000 centavos): R$ 5 com 10% vira R$ 4,50 em conferência sem Pix e sem arredondar piso (Fix #4)', () => {
  assert.deepEqual(LIMITES_PIX_CENTAVOS, {minimo: 500, maximo: 1000000})

  // Regressão direta do parecer Codex #4: R$ 5,00 com 10% -> R$ 4,50 (450 centavos)
  const abaixoPiso = calcularComposicaoMensalidade({
    baseCentavos: 500,
    beneficiosElegiveis: {indicadosPagos: ['i1']},
    competencia: '2027-04',
  })
  assert.equal(abaixoPiso.descontoCentavos, 50)
  assert.equal(abaixoPiso.totalCentavos, 450) // NUNCA arredonda para 500!
  assert.equal(abaixoPiso.foraFaixaPix, true)
  assert.equal(abaixoPiso.bloquearPix, true)
  assert.equal(abaixoPiso.requerConferenciaDocente, true)
  assert.equal(abaixoPiso.statusCompetencia, 'aguardando_conferencia_valor')
  assert.equal(abaixoPiso.motivo, 'valor_fora_faixa_pix')

  // Acima do teto de R$ 10.000,00 (1000000 centavos)
  const acimaTeto = calcularComposicaoMensalidade({
    baseCentavos: 1200000,
    beneficiosElegiveis: {indicadosPagos: ['i1']},
  })
  assert.equal(acimaTeto.totalCentavos, 1080000)
  assert.equal(acimaTeto.foraFaixaPix, true)
  assert.equal(acimaTeto.bloquearPix, true)
  assert.equal(acimaTeto.requerConferenciaDocente, true)
  assert.equal(acimaTeto.statusCompetencia, 'aguardando_conferencia_valor')
  assert.equal(acimaTeto.motivo, 'valor_fora_faixa_pix')

  // Fronteiras exatas aceitas (500 e 1000000)
  const pisoExato = calcularComposicaoMensalidade({baseCentavos: 500})
  assert.equal(pisoExato.totalCentavos, 500)
  assert.equal(pisoExato.foraFaixaPix, false)
  assert.equal(pisoExato.bloquearPix, false)
  assert.equal(pisoExato.statusCompetencia, 'calculada')

  const tetoExato = calcularComposicaoMensalidade({baseCentavos: 1000000})
  assert.equal(tetoExato.totalCentavos, 1000000)
  assert.equal(tetoExato.foraFaixaPix, false)
  assert.equal(tetoExato.bloquearPix, false)
  assert.equal(tetoExato.statusCompetencia, 'calculada')

  // No reconciliador também bloqueia Pix e gera aviso de conferência
  const rec = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'bob', vencimentoNominal: '2027-03-05', pago: true},
    ],
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-03-10',
    basesPorAluno: {alice: 500},
  })
  assert.equal(rec.resultadosPorAluno.alice.composicao.totalCentavos, 450)
  assert.equal(rec.resultadosPorAluno.alice.composicao.statusCompetencia, 'aguardando_conferencia_valor')
  assert.equal(rec.resultadosPorAluno.alice.bloquearPix, true)
  assert.equal(rec.resultadosPorAluno.alice.requerConferenciaDocente, true)
  assert.equal(rec.avisos.length, 1)
  assert.equal(rec.avisos[0].motivoCategoria, 'conferencia_docente')
})

test('indicação comum 10% por distinto quitado até teto 50%, organizador 5/10/15% e irmãos 5/10%', () => {
  // Teto 50% com 7 indicados (6 distintos)
  const ind = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    beneficiosElegiveis: {indicadosPagos: ['a', 'b', 'c', 'd', 'e', 'f', 'a']},
  })
  assert.equal(ind.programaAplicado, 'indicacao_comum')
  assert.equal(ind.percentualAplicado, 50)
  assert.equal(ind.descontoCentavos, 12500)
  assert.equal(ind.totalCentavos, 12500)

  // Organizador de turma: 1->0%, 2->5%, 3->10%, 4->15%, 5->15%
  const espOrg = [[1, 0], [2, 5], [3, 10], [4, 15], [5, 15]]
  for (const [qtd, pct] of espOrg) {
    const r = calcularComposicaoMensalidade({
      baseCentavos: 25000,
      beneficiosElegiveis: {organizadosEmDia: Array.from({length: qtd}, (_, i) => `o${i}`)},
    })
    assert.equal(r.percentualAplicado, pct)
  }

  // Organizador considera a melhor turma (não soma turmas diferentes!)
  const orgTurmas = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    beneficiosElegiveis: {
      organizadosPorTurma: [
        {turmaId: 'turma-enem-manha', alunosEmDia: ['a', 'b']},
        {turmaId: 'turma-ifmg-tarde', alunosEmDia: ['c', 'd', 'e']},
      ],
    },
  })
  assert.equal(orgTurmas.programaAplicado, 'organizador_turma')
  assert.equal(orgTurmas.percentualAplicado, 10) // 3 na melhor turma (não 5!)

  // Irmãos: 0 vinculados (1 aluno)->0%, 1 vinculado (2 irmãos)->5%, 2 vinculados (3 irmãos)->10%
  assert.equal(
    calcularComposicaoMensalidade({baseCentavos: 25000, beneficiosElegiveis: {irmaosVinculados: []}}).percentualAplicado,
    0,
  )
  assert.equal(
    calcularComposicaoMensalidade({baseCentavos: 25000, beneficiosElegiveis: {irmaosVinculados: ['irmao-1']}}).percentualAplicado,
    5,
  )
  assert.equal(
    calcularComposicaoMensalidade({baseCentavos: 25000, beneficiosElegiveis: {irmaosVinculados: ['irmao-1', 'irmao-2']}}).percentualAplicado,
    10,
  )
})

test('desempate determinístico e modos de arredondamento alinhados com proposta27.mjs', () => {
  // Empate 10%: indicacao_comum > organizador_turma > irmaos
  const e1 = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    beneficiosElegiveis: {indicadosPagos: ['i1'], organizadosEmDia: ['o1', 'o2', 'o3'], totalIrmaos: 3},
  })
  assert.equal(e1.programaAplicado, 'indicacao_comum')

  // Empate 10% entre organizador e irmãos: organizador_turma > irmaos
  const e2 = calcularComposicaoMensalidade({
    baseCentavos: 25000,
    beneficiosElegiveis: {organizadosEmDia: ['o1', 'o2', 'o3'], totalIrmaos: 3},
  })
  assert.equal(e2.programaAplicado, 'organizador_turma')

  // Arredondamento: 5% de 10010 = 500.5 -> nearest=501 (Math.round), floor=500, ceil=501
  const near = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'nearest'})
  const flr = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'floor'})
  const ceil = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'ceil'})
  assert.equal(near.descontoCentavos, 501)
  assert.equal(flr.descontoCentavos, 500)
  assert.equal(ceil.descontoCentavos, 501)

  const p27 = cotar({modalidade: 'turma-enem', frequencia: 2, inicio: '2027-02-01', horario: 'Seg 14h', valorAjustado: 10010}, {irmaos: 2})
  assert.equal(near.descontoCentavos, p27.valores.desconto)
})

test('indicação comum exige 1ª mensalidade quitada e vale somente a partir da próxima competência (Fix #2)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})

  // Caso 1: zero mensalidades pagas (mesmo antes do vencimento!) -> 0%
  const zeroPagas = reconciliarEventosIndicacoes({
    vinculos: [
      {
        vinculoId: 'v-zero',
        tipo: 'indicacao_comum',
        indicadorAlunoId: 'alice',
        indicadoAlunoId: 'bob',
        vencimentoNominal: '2027-03-10',
        pago: false,
        mensalidadesPagas: 0,
      },
    ],
    eventos: [],
    competencia: '2027-03',
    agoraIso: '2027-03-05', // antes do vencimento!
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(zeroPagas.avaliacoes[0].elegivel, false)
  assert.equal(zeroPagas.avaliacoes[0].motivo, 'aguardando_primeira_mensalidade')
  assert.equal(zeroPagas.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
  assert.equal(zeroPagas.resultadosPorAluno.alice.composicao.totalCentavos, 25000)

  // Caso 2: 1ª mensalidade quitada em 2027-03 via PAGAMENTO_CONFIRMADO
  const vinculoBase = [
    {
      vinculoId: 'v-prim',
      tipo: 'indicacao_comum',
      indicadorAlunoId: 'alice',
      indicadoAlunoId: 'bob',
      competenciaInicial: '2027-03',
      vencimentoNominal: '2027-03-10',
    },
  ]
  const evPagMarco = [
    {eventoId: 'ev-pag-mar', vinculoId: 'v-prim', tipo: 'PAGAMENTO_CONFIRMADO', competencia: '2027-03', dataEfetiva: '2027-03-08'},
  ]

  // Na MESMA competência (2027-03): ainda 0%, pois só aplica na próxima competência!
  const mesmaComp = reconciliarEventosIndicacoes({
    vinculos: vinculoBase,
    eventos: evPagMarco,
    competencia: '2027-03',
    agoraIso: '2027-03-09',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(mesmaComp.avaliacoes[0].elegivel, false)
  assert.equal(mesmaComp.avaliacoes[0].motivo, 'beneficio_valido_proxima_competencia')
  assert.equal(mesmaComp.resultadosPorAluno.alice.composicao.percentualAplicado, 0)

  // Na PRÓXIMA competência (2027-04): concede 10%!
  const proxComp = reconciliarEventosIndicacoes({
    vinculos: vinculoBase,
    eventos: evPagMarco,
    competencia: '2027-04',
    agoraIso: '2027-03-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(proxComp.avaliacoes[0].elegivel, true)
  assert.equal(proxComp.resultadosPorAluno.alice.composicao.percentualAplicado, 10)
  assert.equal(proxComp.resultadosPorAluno.alice.composicao.totalCentavos, 22500)

  // Se a 1ª (única) mensalidade for estornada -> volta a 0%
  const estornada = reconciliarEventosIndicacoes({
    vinculos: vinculoBase,
    eventos: [
      ...evPagMarco,
      {eventoId: 'ev-est-mar', vinculoId: 'v-prim', tipo: 'ESTORNO_CONFIRMADO', competencia: '2027-03', dataEfetiva: '2027-03-15'},
    ],
    competencia: '2027-04',
    agoraIso: '2027-03-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(estornada.avaliacoes[0].elegivel, false)
  assert.equal(estornada.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
})

test('organizador_turma exige turmaId, matrícula ativa/paga e adimplência do organizador e indicados na mesma turma (Fix #2)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const vinculos = [
    {vinculoId: 'o1', tipo: 'organizador_turma', indicadorAlunoId: 'org', indicadoAlunoId: 'i1', turmaId: 'turma-enem', pago: true},
    {vinculoId: 'o2', tipo: 'organizador_turma', indicadorAlunoId: 'org', indicadoAlunoId: 'i2', turmaId: 'turma-enem', pago: true},
    {vinculoId: 'o3', tipo: 'organizador_turma', indicadorAlunoId: 'org', indicadoAlunoId: 'i3', turmaId: 'turma-enem', pago: true},
    {vinculoId: 'o-sem-turma', tipo: 'organizador_turma', indicadorAlunoId: 'org', indicadoAlunoId: 'i4', pago: true},
  ]

  // Caso A: organizador + 2 indicados válidos na turma-enem; i3 está em outra turma -> 5% (2 válidos)
  const ok = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-04-01',
    calendario: cal,
    basesPorAluno: {org: 25000},
    matriculasPorAluno: {
      org: {turmaId: 'turma-enem', ativa: true, paga: true},
      i1: {turmaId: 'turma-enem', ativa: true, paga: true},
      i2: {turmaId: 'turma-enem', ativa: true, paga: true},
      i3: {turmaId: 'turma-ifmg', ativa: true, paga: true}, // outra turma!
    },
    statusFinanceiroPorAluno: {
      org: {adimplente: true},
      i1: {adimplente: true},
      i2: {adimplente: true},
      i3: {adimplente: true},
    },
  })
  assert.equal(ok.vinculosRejeitados.some(r => r.vinculoId === 'o-sem-turma' && r.motivo === 'turma_obrigatoria'), true)
  assert.equal(ok.resultadosPorAluno.org.organizadorTurmaCounts['turma-enem'], 2)
  assert.equal(ok.resultadosPorAluno.org.composicao.programaAplicado, 'organizador_turma')
  assert.equal(ok.resultadosPorAluno.org.composicao.percentualAplicado, 5)
  assert.equal(ok.avaliacoes.find(a => a.vinculoId === 'o3').motivo, 'indicado_fora_da_turma')

  // Caso B: organizador inadimplente -> 0%!
  const orgInad = reconciliarEventosIndicacoes({
    vinculos: vinculos.slice(0, 3),
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-04-01',
    calendario: cal,
    basesPorAluno: {org: 25000},
    matriculasPorAluno: {
      org: {turmaId: 'turma-enem', ativa: true, paga: true},
      i1: {turmaId: 'turma-enem', ativa: true, paga: true},
      i2: {turmaId: 'turma-enem', ativa: true, paga: true},
      i3: {turmaId: 'turma-enem', ativa: true, paga: true},
    },
    statusFinanceiroPorAluno: {
      org: {adimplente: false},
      i1: {adimplente: true},
      i2: {adimplente: true},
      i3: {adimplente: true},
    },
  })
  assert.equal(orgInad.resultadosPorAluno.org.composicao.percentualAplicado, 0)
  assert.equal(orgInad.avaliacoes.every(a => a.elegivel === false), true)

  // Caso C: organizador fora da turma -> 0%!
  const orgFora = reconciliarEventosIndicacoes({
    vinculos: vinculos.slice(0, 2),
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-04-01',
    calendario: cal,
    basesPorAluno: {org: 25000},
    matriculasPorAluno: {
      org: {turmaId: 'outra-turma', ativa: true, paga: true},
      i1: {turmaId: 'turma-enem', ativa: true, paga: true},
      i2: {turmaId: 'turma-enem', ativa: true, paga: true},
    },
  })
  assert.equal(orgFora.resultadosPorAluno.org.composicao.percentualAplicado, 0)
  assert.equal(orgFora.avaliacoes.every(a => a.motivo === 'organizador_fora_da_turma'), true)
})

test('vencimento efetivo com fins de semana, feriados nacionais/estaduais/municipais e virada de mês/ano', () => {
  const cal = new CalendarioFeriados({
    autoCarregarNacionais: true,
    uf: 'MG',
    municipio: 'Congonhas',
    estaduais: [{data: '2027-03-15', nome: 'Feriado Estadual Teste', uf: 'MG'}],
    municipais: [{data: '2027-03-16', nome: 'Feriado Municipal Congonhas', uf: 'MG', municipio: 'Congonhas'}],
  })

  // 2027-03-13 é sábado -> 14 domingo -> 15 estadual -> 16 municipal -> efetivo 2027-03-17
  const av = avaliarElegibilidadeIndicacao({
    indicado: {pago: false},
    vencimentoNominal: '2027-03-13',
    calendario: cal,
    referenciaData: '2027-03-19', // D+2 após 17/03 -> ainda em tolerância!
  })
  assert.equal(av.vencimentoEfetivo, '2027-03-17')
  assert.equal(av.prorrogado, true)
  assert.equal(av.diasProrrogacao, 4)
  assert.equal(av.diasAtraso, 2)
  assert.equal(av.elegivel, true)
  assert.equal(av.status, 'em_tolerancia')
  assert.equal(av.dataEmissaoPrevista, '2027-03-12') // emissão antecipada 5 dias antes do efetivo

  // D+3 exato na fronteira (2027-03-20): atinge o corte!
  const corte = avaliarElegibilidadeIndicacao({
    indicado: {pago: false},
    vencimentoNominal: '2027-03-13',
    calendario: cal,
    referenciaData: '2027-03-20',
  })
  assert.equal(corte.diasAtraso, 3)
  assert.equal(corte.elegivel, false)
  assert.equal(corte.perdaConfirmada, true)

  // Virada de ano: 2027-12-31 (sexta) -> 2028-01-01 (sáb + Ano Novo) -> 02 (dom) -> efetivo 2028-01-03
  const virada = avaliarElegibilidadeIndicacao({
    indicado: {pago: false},
    vencimentoNominal: '2028-01-01',
    calendario: cal,
    referenciaData: '2028-01-05', // D+2 após 03/01
  })
  assert.equal(virada.vencimentoEfetivo, '2028-01-03')
  assert.equal(virada.elegivel, true)
  assert.equal(virada.dataEmissaoPrevista, '2027-12-29')
})

test('perda em abril -> maio 0% sem quitação -> maio 10% após quitação provada preservando abril 0% (Fix #3)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})

  // Avaliação direta: perda em abril (2027-04), avaliando maio (2027-05) SEM quitação -> permanece bloqueado!
  const maioSemQuitacao = avaliarElegibilidadeIndicacao({
    indicado: {pago: false},
    vencimentoNominal: '2027-03-10',
    calendario: cal,
    referenciaData: '2027-04-20',
    perdaConfirmadaCiclo: '2027-04',
    cicloAvaliado: '2027-05',
    reativarMensalidadeSubsequente: true,
  })
  assert.equal(maioSemQuitacao.elegivel, false)
  assert.equal(maioSemQuitacao.status, 'perda_confirmada')
  assert.equal(maioSemQuitacao.motivo, 'aguardando_regularizacao_provada')

  // Mesmo com pago=true mas pendenciaAberta=true -> NÃO recupera!
  const maioComPendencia = avaliarElegibilidadeIndicacao({
    indicado: {pago: true, dataPagamento: '2027-04-02', pendenciaAberta: true},
    vencimentoNominal: '2027-03-10',
    calendario: cal,
    referenciaData: '2027-04-20',
    perdaConfirmadaCiclo: '2027-04',
    cicloAvaliado: '2027-05',
    reativarMensalidadeSubsequente: true,
  })
  assert.equal(maioComPendencia.elegivel, false)
  assert.equal(maioComPendencia.motivo, 'aguardando_regularizacao_provada')

  // Fluxo completo via reconciliarEventosIndicacoes com relógio simulado:
  // Bob já pagou fevereiro (1ª mensalidade), atrasa março (venc 2027-03-10 -> D+3 em 2027-03-13 -> perde abril 2027-04)
  const vinculos = [
    {
      vinculoId: 'v1',
      tipo: 'indicacao_comum',
      indicadorAlunoId: 'alice',
      indicadoAlunoId: 'bob',
      competenciaInicial: '2027-03',
      primeiraMensalidadePaga: true,
      primeiraCompetenciaPaga: '2027-02',
      vencimentoNominal: '2027-03-10',
      pago: false,
    },
  ]
  const evAtraso = [
    {eventoId: 'ev-atr', vinculoId: 'v1', tipo: 'VERIFICACAO_ATRASO', dataEfetiva: '2027-03-13'},
  ]

  // Relógio em D+2 (2027-03-12) antes do evento de corte: ainda em tolerância -> 10%
  const d2 = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [],
    competencia: '2027-04',
    agoraIso: '2027-03-12',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(d2.resultadosPorAluno.alice.composicao.percentualAplicado, 10)

  // Abril com atraso D+3 -> 0%
  const abrilPerdido = reconciliarEventosIndicacoes({
    vinculos,
    eventos: evAtraso,
    competencia: '2027-04',
    agoraIso: '2027-03-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(abrilPerdido.resultadosPorAluno.alice.composicao.percentualAplicado, 0)

  // Maio SEM quitação -> CONTINUA 0% (não volta a 10% sem regularização provada!)
  const maioAindaZero = reconciliarEventosIndicacoes({
    vinculos,
    eventos: evAtraso,
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(maioAindaZero.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
  assert.equal(maioAindaZero.avaliacoes[0].motivo, 'aguardando_regularizacao_provada')

  // Agora chega quitação provada em 2027-04-02 (mesmo fora de ordem!)
  const evComQuitacao = [
    {eventoId: 'ev-quit', vinculoId: 'v1', tipo: 'REGULARIZADO', dataEfetiva: '2027-04-02'},
    ...evAtraso,
  ]

  // Abril (ciclo perdido) PERMANECE 0% após quitação!
  const abrilPreservado = reconciliarEventosIndicacoes({
    vinculos,
    eventos: evComQuitacao,
    competencia: '2027-04',
    agoraIso: '2027-04-05',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(abrilPreservado.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
  assert.equal(abrilPreservado.avaliacoes[0].motivo, 'perda_confirmada_preservada_apos_regularizacao')

  // Maio (ciclo subsequente) RECUPERA 10% após quitação provada!
  const maioRecuperado = reconciliarEventosIndicacoes({
    vinculos,
    eventos: evComQuitacao,
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(maioRecuperado.resultadosPorAluno.alice.composicao.percentualAplicado, 10)
  assert.equal(maioRecuperado.resultadosPorAluno.alice.composicao.totalCentavos, 22500)
  assert.equal(maioRecuperado.avaliacoes[0].motivo, 'reativada_ciclo_subsequente')

  // Com flag reativarMensalidadeSubsequente=false -> continua bloqueado em maio
  const maioFlagOff = reconciliarEventosIndicacoes({
    vinculos,
    eventos: evComQuitacao,
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
    reativarMensalidadeSubsequente: false,
  })
  assert.equal(maioFlagOff.resultadosPorAluno.alice.composicao.percentualAplicado, 0)
  assert.equal(maioFlagOff.avaliacoes[0].motivo, 'reativacao_subsequente_desabilitada')
})

test('perda proporcional (3->2), irmãos com mesmo contato, autoindicação, duplicidade e dupla atribuição', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const vinculos = [
    // Indicador alice tem 3 indicados distintos (b1, b2, b3); b3 está em atraso >= 3d
    {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b1', vencimentoNominal: '2027-04-05', pago: true, dataPagamento: '2027-04-05'},
    {vinculoId: 'v2', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b2', vencimentoNominal: '2027-04-05', pago: true, dataPagamento: '2027-04-06'},
    {vinculoId: 'v3', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b3', vencimentoNominal: '2027-04-05', pago: false},
    // Tentativas inválidas:
    {vinculoId: 'v-auto', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'alice'},
    {vinculoId: 'v-dup', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b1'},
    {vinculoId: 'v-dupla', tipo: 'indicacao_comum', indicadorAlunoId: 'outro', indicadoAlunoId: 'b2'},
    // Irmãos com mesmo contato/responsável (identidade puramente por alunoId UUID!)
    {vinculoId: 'v-irm1', tipo: 'irmaos', indicadorAlunoId: 'irmao-a', indicadoAlunoId: 'irmao-b', pago: true, contatoCompartilhado: 'familia@exemplo.test'},
    {vinculoId: 'v-irm2', tipo: 'irmaos', indicadorAlunoId: 'irmao-a', indicadoAlunoId: 'irmao-c', pago: true, contatoCompartilhado: 'familia@exemplo.test'},
  ]

  const res = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-04-10', // D+5 após 05/04 -> apenas b3 perde!
    calendario: cal,
    basesPorAluno: {'alice': 25000, 'irmao-a': 25000, 'irmao-b': 25000, 'irmao-c': 25000},
    percentuaisAnteriores: {'alice': 30, 'irmao-a': 0},
  })

  // 3 -> 2 (perda proporcional sem afetar b1 e b2!)
  assert.equal(res.resultadosPorAluno.alice.indicadosElegiveisCount, 2)
  assert.equal(res.resultadosPorAluno.alice.composicao.percentualAplicado, 20)
  assert.equal(res.resultadosPorAluno.alice.composicao.totalCentavos, 20000)

  // Irmãos distintos com mesmo contato preservados simetricamente (3 irmãos -> 10% para TODOS os 3!)
  for (const id of ['irmao-a', 'irmao-b', 'irmao-c']) {
    assert.equal(res.resultadosPorAluno[id].irmaosElegiveisCount, 2)
    assert.equal(res.resultadosPorAluno[id].composicao.percentualAplicado, 10)
    assert.equal(res.resultadosPorAluno[id].composicao.totalCentavos, 22500)
  }

  // Vínculos inválidos rejeitados explicitamente
  const motivosRej = new Map(res.vinculosRejeitados.map(x => [x.vinculoId, x.motivo]))
  assert.equal(motivosRej.get('v-auto'), 'autoindicacao_proibida')
  assert.equal(motivosRej.get('v-dup'), 'vinculo_duplicado')
  assert.equal(motivosRej.get('v-dupla'), 'dupla_atribuicao_ativa')
})

test('irmãos simétricos: A->B (5%/5%), 3 irmãos (10%/10%/10%), par invertido rejeitado, entrada/encerramento/remoção (Fix #5)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const bases = {A: 25000, B: 25000, C: 25000}

  // 1) Único vínculo A -> B concede 5% a A E 5% a B; par invertido B -> A é rejeitado como duplicado
  const dois = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-ab', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'B', pago: true},
      {vinculoId: 'v-ba-dup', tipo: 'irmaos', indicadorAlunoId: 'B', indicadoAlunoId: 'A', pago: true},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-05-01',
    calendario: cal,
    basesPorAluno: bases,
  })
  assert.equal(dois.vinculosRejeitados.length, 1)
  assert.equal(dois.vinculosRejeitados[0].vinculoId, 'v-ba-dup')
  assert.equal(dois.vinculosRejeitados[0].motivo, 'vinculo_duplicado')
  assert.equal(dois.resultadosPorAluno.A.composicao.percentualAplicado, 5)
  assert.equal(dois.resultadosPorAluno.B.composicao.percentualAplicado, 5)
  assert.equal(dois.resultadosPorAluno.C.composicao.percentualAplicado, 0)

  // 2) Entrada de C (A->B + A->C + B->C sem duplicar!) -> 10% para A, B e C
  const tres = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-ab', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'B', pago: true},
      {vinculoId: 'v-ac', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'C', pago: true},
      {vinculoId: 'v-bc', tipo: 'irmaos', indicadorAlunoId: 'B', indicadoAlunoId: 'C', pago: true},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-05-01',
    calendario: cal,
    basesPorAluno: bases,
  })
  for (const id of ['A', 'B', 'C']) {
    assert.equal(tres.resultadosPorAluno[id].irmaosElegiveisCount, 2)
    assert.equal(tres.resultadosPorAluno[id].composicao.percentualAplicado, 10)
  }

  // 3) Encerramento de A -> C (em topologia A->B + A->C) -> reduz A e B para 5% e C para 0%
  const encAC = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-ab', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'B', pago: true},
      {vinculoId: 'v-ac', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'C', pago: true, status: 'encerrada'},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-05-01',
    calendario: cal,
    basesPorAluno: bases,
  })
  assert.equal(encAC.resultadosPorAluno.A.composicao.percentualAplicado, 5)
  assert.equal(encAC.resultadosPorAluno.B.composicao.percentualAplicado, 5)
  assert.equal(encAC.resultadosPorAluno.C.composicao.percentualAplicado, 0)

  // 4) Cancelamento/inatividade de A (pivô em A->B + A->C) preserva 5% para B e C e 0% para A!
  const inatA = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-ab', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'B', pago: true},
      {vinculoId: 'v-ac', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'C', pago: true},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-05-01',
    calendario: cal,
    basesPorAluno: bases,
    matriculasPorAluno: {
      A: {ativa: false, paga: false},
      B: {ativa: true, paga: true},
      C: {ativa: true, paga: true},
    },
  })
  assert.equal(inatA.resultadosPorAluno.A.composicao.percentualAplicado, 0)
  assert.equal(inatA.resultadosPorAluno.B.composicao.percentualAplicado, 5)
  assert.equal(inatA.resultadosPorAluno.C.composicao.percentualAplicado, 5)

  // Também via evento CANCELADO no nível do aluno A
  const cancelEventoA = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-ab', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'B', pago: true},
      {vinculoId: 'v-ac', tipo: 'irmaos', indicadorAlunoId: 'A', indicadoAlunoId: 'C', pago: true},
    ],
    eventos: [
      {eventoId: 'ev-cancel-a', alunoId: 'A', tipo: 'CANCELADO', dataEfetiva: '2027-04-15'},
    ],
    competencia: '2027-05',
    agoraIso: '2027-05-01',
    calendario: cal,
    basesPorAluno: bases,
  })
  assert.equal(cancelEventoA.resultadosPorAluno.A.composicao.percentualAplicado, 0)
  assert.equal(cancelEventoA.resultadosPorAluno.B.composicao.percentualAplicado, 5)
  assert.equal(cancelEventoA.resultadosPorAluno.C.composicao.percentualAplicado, 5)
})

test('reconciliação idempotente e determinística com eventos fora de ordem, replay, estorno, cancelamento e reativação', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const vinculos = [
    {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'bob', vencimentoNominal: '2027-04-05'},
    {vinculoId: 'v2', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'carol', vencimentoNominal: '2027-04-05'},
  ]

  const e1 = {eventoId: 'ev-1', vinculoId: 'v1', tipo: 'COBRANCA_EMITIDA', dataEfetiva: '2027-03-31'}
  const e2 = {eventoId: 'ev-2', vinculoId: 'v1', tipo: 'PAGAMENTO_CONFIRMADO', dataEfetiva: '2027-04-05'}
  const e3 = {eventoId: 'ev-3', vinculoId: 'v1', tipo: 'ESTORNO_CONFIRMADO', dataEfetiva: '2027-04-09'}
  const e4 = {eventoId: 'ev-4', vinculoId: 'v2', tipo: 'PAGAMENTO_CONFIRMADO', dataEfetiva: '2027-04-06'}
  const e5 = {eventoId: 'ev-5', vinculoId: 'v2', tipo: 'CANCELADO', dataEfetiva: '2027-04-12'}
  const e6 = {eventoId: 'ev-6', vinculoId: 'v2', tipo: 'REATIVADO', dataEfetiva: '2027-04-15'}

  const ordemA = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [e1, e2, e3, e4, e5, e6, e2], // inclui replay de webhook e2
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })

  const ordemB = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [e6, e3, e5, e2, e4, e1, e4], // completamente fora de ordem + replay e4
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })

  assert.deepEqual(ordemA.resultadosPorAluno, ordemB.resultadosPorAluno)
  assert.deepEqual(ordemA.avisos, ordemB.avisos)
  assert.equal(ordemA.eventosDuplicadosIgnorados.includes('ev-2'), true)
  assert.equal(ordemB.eventosDuplicadosIgnorados.includes('ev-4'), true)
  // bob sofreu estorno após tolerância (D+4) -> perde em 2027-05; carol cancelou e foi reativada antes de 2027-05
  assert.equal(ordemA.resultadosPorAluno.alice.indicadosElegiveisCount, 1)
  assert.equal(ordemA.resultadosPorAluno.alice.composicao.percentualAplicado, 10)
  // Emissão antecipada de 5 dias preservada
  assert.equal(ordemA.avaliacoes.find(a => a.vinculoId === 'v1').emissaoPrevista, '2027-03-31')

  // Conflito de idempotência (mesmo eventoId com payload divergente) é sinalizado sem sobrescrever
  const conflito = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [e2, {...e2, dataEfetiva: '2027-04-20'}],
    competencia: '2027-05',
    agoraIso: '2027-04-20',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(conflito.conflitosIdempotencia.length, 1)
  assert.equal(conflito.conflitosIdempotencia[0].eventoId, 'ev-2')
})

test('Pix já emitido com valor diferente registra divergenciaPix sem mutação silenciosa e ignora avulsas', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const res = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'bob', vencimentoNominal: '2027-04-05', pago: true},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-04-10',
    calendario: cal,
    basesPorAluno: {alice: 25000},
    cobrancasEmitidas: [
      {cobrancaId: 'pix-1', alunoId: 'alice', competencia: '2027-05', valorCentavos: 25000, avulsa: false},
      {cobrancaId: 'avulsa-1', alunoId: 'alice', competencia: '2027-05', valorCentavos: 9999, avulsa: true},
    ],
  })

  assert.equal(res.divergenciasPix.length, 1)
  assert.equal(res.divergenciasPix[0].cobrancaId, 'pix-1')
  assert.equal(res.divergenciasPix[0].pixEmitidoCentavos, 25000)
  assert.equal(res.divergenciasPix[0].totalCalculadoCentavos, 22500)
  assert.equal(res.divergenciasPix[0].diferencaCentavos, -2500)
  assert.equal(res.divergenciasPix[0].pixAlterado, false)
  assert.equal(res.resultadosPorAluno.alice.divergenciaPix, true)
})

test('recesso de julho explícito: legado calcula julho regular vs contrato com recesso + reserva 20% + agosto integral (Fix #6)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const vinculos = [
    {vinculoId: 'v-leg', tipo: 'indicacao_comum', indicadorAlunoId: 'legado', indicadoAlunoId: 'ind1', vencimentoNominal: '2027-06-05', pago: true},
    {vinculoId: 'v-rec', tipo: 'indicacao_comum', indicadorAlunoId: 'novo27', indicadoAlunoId: 'ind2', vencimentoNominal: '2027-06-05', pago: true},
  ]

  // Em julho: 'legado' NÃO está em contratosComRecessoJulho -> mensalidade regular normal!
  // 'novo27' ESTÁ em contratosComRecessoJulho -> recesso_preservado + bloquearPix + reserva 20%
  const julho = reconciliarEventosIndicacoes({
    vinculos,
    eventos: [],
    competencia: '2027-07',
    agoraIso: '2027-06-15',
    calendario: cal,
    basesPorAluno: {legado: 25000, novo27: 25000},
    contratosComRecessoJulho: new Set(['novo27']),
    cobrancasEmitidas: [
      // Se um Pix regular foi emitido indevidamente em julho para contrato com recesso -> divergenciaPix
      {cobrancaId: 'pix-indevido', alunoId: 'novo27', competencia: '2027-07', valorCentavos: 25000, avulsa: false},
    ],
  })

  // Legado segue normal em julho (não impõe recesso universal!)
  assert.equal(julho.resultadosPorAluno.legado.composicao.statusCompetencia, 'calculada')
  assert.equal(julho.resultadosPorAluno.legado.composicao.percentualAplicado, 10)
  assert.equal(julho.resultadosPorAluno.legado.composicao.totalCentavos, 22500)
  assert.equal(julho.resultadosPorAluno.legado.bloquearPix, false)

  // Contrato com recesso bloqueia mensalidade regular e separa reserva opcional de 20%
  assert.equal(julho.resultadosPorAluno.novo27.composicao.statusCompetencia, 'recesso_preservado')
  assert.equal(julho.resultadosPorAluno.novo27.composicao.totalCentavos, null)
  assert.equal(julho.resultadosPorAluno.novo27.composicao.bloquearPix, true)
  assert.equal(julho.resultadosPorAluno.novo27.composicao.reservaJulhoOpcionalCentavos, 5000)
  assert.equal(julho.divergenciasPix.length, 1)
  assert.equal(julho.divergenciasPix[0].motivo, 'pix_regular_emitido_em_recesso')

  // Em agosto (2027-08), contrato com recesso retoma cobrança normal sobre a base bruta (SEM abater a reserva de 20%)
  const agosto = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v-rec', tipo: 'indicacao_comum', indicadorAlunoId: 'novo27', indicadoAlunoId: 'ind2', vencimentoNominal: '2027-06-05', pago: true},
    ],
    eventos: [],
    competencia: '2027-08',
    agoraIso: '2027-07-20',
    calendario: cal,
    basesPorAluno: {novo27: 25000},
    contratosComRecessoJulho: {novo27: true},
  })
  assert.equal(agosto.resultadosPorAluno.novo27.composicao.statusCompetencia, 'calculada')
  assert.equal(agosto.resultadosPorAluno.novo27.composicao.baseCentavos, 25000)
  assert.equal(agosto.resultadosPorAluno.novo27.composicao.percentualAplicado, 10)
  assert.equal(agosto.resultadosPorAluno.novo27.composicao.totalCentavos, 22500) // não abate os 5000 da reserva!
  assert.equal(agosto.resultadosPorAluno.novo27.bloquearPix, false)

  // Helper puro calcularReservaJulho (dentro e fora da faixa Pix 500..1000000 + legado)
  const resOk = calcularReservaJulho({baseCentavos: 25000, percentual: 20, contratoComRecesso: true, competencia: '2027-07'})
  assert.equal(resOk.reservaCentavos, 5000)
  assert.equal(resOk.foraFaixaPix, false)
  assert.equal(resOk.bloquearPix, false)
  assert.equal(resOk.requerConferenciaDocente, false)
  assert.equal(resOk.abateAgosto, false)

  // 20% de 2000 = 400 (< 500): sinaliza conferência sem arredondar para 500!
  const resBaixa = calcularReservaJulho({baseCentavos: 2000, percentual: 20, contratoComRecesso: true})
  assert.equal(resBaixa.reservaCentavos, 400)
  assert.equal(resBaixa.foraFaixaPix, true)
  assert.equal(resBaixa.bloquearPix, true)
  assert.equal(resBaixa.requerConferenciaDocente, true)
  assert.equal(resBaixa.statusReserva, 'aguardando_conferencia_valor')

  // Contrato legado: reserva de julho não aplicável
  const resLegado = calcularReservaJulho({baseCentavos: 25000, contratoComRecesso: false})
  assert.equal(resLegado.reservaCentavos, 0)
  assert.equal(resLegado.bloquearPix, true)
  assert.equal(resLegado.statusReserva, 'nao_aplicavel_contrato_legado')
})

test('avisos são únicos, idempotentes independentemente de acaoKey e neutros sem PII ou deltas entre meses (Fix #3)', () => {
  const a1 = gerarAvisoAnonimizado({
    alunoId: 'uuid-alice',
    competencia: '2027-05',
    tipo: 'alteracao_elegibilidade',
    percentualAnterior: 30,
    percentualNovo: 20,
    motivoCategoria: 'ciclo_beneficio_indisponivel',
    acaoKey: 'reconc-run-1',
  })
  const a2 = gerarAvisoAnonimizado({
    alunoId: 'uuid-alice',
    competencia: '2027-05',
    tipo: 'alteracao_elegibilidade',
    percentualAnterior: 30,
    percentualNovo: 20,
    motivoCategoria: 'ciclo_beneficio_indisponivel',
    acaoKey: 'reconc-run-2-diferente',
  })

  // Deduplicação estável sem depender de acaoKey variável
  assert.equal(a1.avisoId, a2.avisoId)
  assert.match(a1.avisoId, /^aviso_ben_[0-9a-f]{16}$/)
  assert.equal(a1.anonimizado, true)
  assert.equal(a1.mensagem.includes('2027-05'), true)

  // Estritamente neutro: ZERO PII, ZERO menção a inadimplência, ZERO percentuais/deltas que exponham terceiros
  const semCompA1 = a1.mensagem.replace('2027-05', '')
  assert.doesNotMatch(semCompA1, /bob|carol|d[ií]vida|inadimpl|cpf|@|%|\d|caiu|perdeu|voltou/i)

  // Mensagem de conferência docente também neutra e sem PII/percentuais
  const aConf = gerarAvisoAnonimizado({
    alunoId: 'uuid-alice',
    competencia: '2027-05',
    tipo: 'conferencia_docente',
    percentualAnterior: 10,
    percentualNovo: 0,
    motivoCategoria: 'conferencia_docente',
  })
  assert.equal(aConf.mensagem.includes('2027-05'), true)
  assert.doesNotMatch(aConf.mensagem.replace('2027-05', ''), /bob|carol|d[ií]vida|inadimpl|cpf|@|%|\d/i)

  // Reconciliador gera UM ÚNICO aviso interno por aluno + competência
  const rec = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b1', vencimentoNominal: '2027-04-05', pago: true},
      {vinculoId: 'v2', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'b2', vencimentoNominal: '2027-04-05', pago: false},
    ],
    eventos: [],
    competencia: '2027-05',
    agoraIso: '2027-04-10',
    basesPorAluno: {alice: 25000},
    percentuaisAnteriores: {alice: 20},
  })
  assert.equal(rec.avisos.length, 1)
  assert.equal(rec.avisos[0].alunoId, 'alice')
  assert.doesNotMatch(rec.avisos[0].mensagem.replace('2027-05', ''), /b1|b2|d[ií]vida|inadimpl|%|\d/i)
})
