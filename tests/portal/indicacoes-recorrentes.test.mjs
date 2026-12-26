import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import {CalendarioFeriados} from '../../scripts/campanhas/calendario27.mjs'
import {cotar} from '../../scripts/campanhas/proposta27.mjs'
import {
  sha256Hex,
  calcularComposicaoMensalidade,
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

test('origemLegadoAmbigua exige conferência docente e bloqueia desconto automático', () => {
  const r = calcularComposicaoMensalidade({
    baseCentavos: 40000,
    ajusteManualCentavos: 35000,
    beneficiosElegiveis: {indicadosPagos: ['i1', 'i2', 'i3']},
    origemLegadoAmbigua: true,
  })
  assert.equal(r.requerConferenciaDocente, true)
  assert.equal(r.origemLegadoAmbigua, true)
  assert.equal(r.programaAplicado, 'nenhum')
  assert.equal(r.percentualAplicado, 0)
  assert.equal(r.descontoAplicadoCentavos, 0)
  assert.equal(r.descontoCentavos, 0)
  assert.equal(r.baseAjustadaCentavos, 35000)
  assert.equal(r.totalCentavos, 35000)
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

  // Arredondamento: 15% de 23333 = 3499.95 -> nearest=3500, floor=3499, ceil=3500
  // 5% de 23333 = 1166.65 -> nearest=1167, floor=1166, ceil=1167
  // 5% de 10010 = 500.5 -> nearest=501 (Math.round), floor=500, ceil=501
  const near = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'nearest'})
  const flr = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'floor'})
  const ceil = calcularComposicaoMensalidade({baseCentavos: 10010, beneficiosElegiveis: {totalIrmaos: 2}, arredondamento: 'ceil'})
  assert.equal(near.descontoCentavos, 501)
  assert.equal(flr.descontoCentavos, 500)
  assert.equal(ceil.descontoCentavos, 501)

  const p27 = cotar({modalidade: 'turma-enem', frequencia: 2, inicio: '2027-02-01', horario: 'Seg 14h', valorAjustado: 10010}, {irmaos: 2})
  assert.equal(near.descontoCentavos, p27.valores.desconto)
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

test('regularização pós-corte preserva perda no ciclo seguinte e permite retomada no subsequente (flag configurável)', () => {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})

  // Ciclo seguinte (2027-05) com perda já confirmada: mesmo pago após corte, NÃO recebe desconto
  const maio = avaliarElegibilidadeIndicacao({
    indicado: {pago: true, dataPagamento: '2027-04-20'},
    vencimentoNominal: '2027-04-12',
    calendario: cal,
    referenciaData: '2027-04-25',
    perdaConfirmadaCiclo: '2027-05',
    cicloAvaliado: '2027-05',
    reativarMensalidadeSubsequente: true,
  })
  assert.equal(maio.elegivel, false)
  assert.equal(maio.motivo, 'perda_confirmada_preservada_apos_regularizacao')

  // Ciclo subsequente (2027-06) com flag ligada: retoma elegibilidade!
  const junhoOn = avaliarElegibilidadeIndicacao({
    indicado: {pago: true, dataPagamento: '2027-04-20'},
    vencimentoNominal: '2027-04-12',
    calendario: cal,
    referenciaData: '2027-05-20',
    perdaConfirmadaCiclo: '2027-05',
    cicloAvaliado: '2027-06',
    reativarMensalidadeSubsequente: true,
  })
  assert.equal(junhoOn.elegivel, true)
  assert.equal(junhoOn.motivo, 'reativada_ciclo_subsequente')

  // Ciclo subsequente (2027-06) com flag desligada: permanece bloqueado!
  const junhoOff = avaliarElegibilidadeIndicacao({
    indicado: {pago: true, dataPagamento: '2027-04-20'},
    vencimentoNominal: '2027-04-12',
    calendario: cal,
    referenciaData: '2027-05-20',
    perdaConfirmadaCiclo: '2027-05',
    cicloAvaliado: '2027-06',
    reativarMensalidadeSubsequente: false,
  })
  assert.equal(junhoOff.elegivel, false)
  assert.equal(junhoOff.motivo, 'reativacao_subsequente_desabilitada')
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
    basesPorAluno: {'alice': 25000, 'irmao-a': 25000},
    percentuaisAnteriores: {'alice': 30, 'irmao-a': 0},
  })

  // 3 -> 2 (perda proporcional sem afetar b1 e b2!)
  assert.equal(res.resultadosPorAluno.alice.indicadosElegiveisCount, 2)
  assert.equal(res.resultadosPorAluno.alice.composicao.percentualAplicado, 20)
  assert.equal(res.resultadosPorAluno.alice.composicao.totalCentavos, 20000)

  // Irmãos distintos com mesmo contato preservados (3 irmãos -> 10%)
  assert.equal(res.resultadosPorAluno['irmao-a'].irmaosElegiveisCount, 2)
  assert.equal(res.resultadosPorAluno['irmao-a'].composicao.percentualAplicado, 10)

  // Vínculos inválidos rejeitados explicitamente
  const motivosRej = new Map(res.vinculosRejeitados.map(x => [x.vinculoId, x.motivo]))
  assert.equal(motivosRej.get('v-auto'), 'autoindicacao_proibida')
  assert.equal(motivosRej.get('v-dup'), 'vinculo_duplicado')
  assert.equal(motivosRej.get('v-dupla'), 'dupla_atribuicao_ativa')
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

test('Pix já emitido com valor diferente registra divergenciaPix sem mutação silenciosa e ignora avulsas/recesso', () => {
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

  // Julho preserva recesso sem gerar desconto automático
  const julho = reconciliarEventosIndicacoes({
    vinculos: [
      {vinculoId: 'v1', tipo: 'indicacao_comum', indicadorAlunoId: 'alice', indicadoAlunoId: 'bob', vencimentoNominal: '2027-06-05', pago: true},
    ],
    eventos: [],
    competencia: '2027-07',
    agoraIso: '2027-06-10',
    calendario: cal,
    basesPorAluno: {alice: 25000},
  })
  assert.equal(julho.resultadosPorAluno.alice.composicao.statusCompetencia, 'recesso_preservado')
  assert.equal(julho.avisos.length, 0)
})

test('avisos são idempotentes por SHA-256 e estritamente anonimizados sem PII ou dívida de terceiros', () => {
  const a1 = gerarAvisoAnonimizado({
    alunoId: 'uuid-alice',
    competencia: '2027-05',
    tipo: 'alteracao_elegibilidade',
    percentualAnterior: 30,
    percentualNovo: 20,
    motivoCategoria: 'ciclo_beneficio_indisponivel',
    acaoKey: 'reconc-2027-05-01',
  })
  const a2 = gerarAvisoAnonimizado({
    alunoId: 'uuid-alice',
    competencia: '2027-05',
    tipo: 'alteracao_elegibilidade',
    percentualAnterior: 30,
    percentualNovo: 20,
    motivoCategoria: 'ciclo_beneficio_indisponivel',
    acaoKey: 'reconc-2027-05-01',
  })

  assert.equal(a1.avisoId, a2.avisoId)
  assert.match(a1.avisoId, /^aviso_ben_[0-9a-f]{16}$/)
  assert.equal(a1.anonimizado, true)
  assert.equal(a1.mensagem.includes('2027-05'), true)
  assert.equal(a1.mensagem.includes('30%'), true)
  assert.equal(a1.mensagem.includes('20%'), true)
  // Garante zero termos que exponham inadimplência ou identidade de terceiros
  assert.doesNotMatch(a1.mensagem, /bob|carol|d[ií]vida|inadimpl|cpf|@/i)
})
