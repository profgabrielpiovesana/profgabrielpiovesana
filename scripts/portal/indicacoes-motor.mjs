/**
 * Motor puro de indicações e descontos recorrentes (em centavos, zero I/O, zero dependências Node).
 *
 * Compatibilidade explícita:
 * - Alinhado com `scripts/campanhas/proposta27.mjs` e `scripts/campanhas/termo27.mjs`:
 *   - Ajuste manual em branco (`null`, `undefined`, `''`) mantém `baseCentavos` (nunca zera).
 *   - Ajuste manual informado (`ajusteManualCentavos`, valor absoluto em centavos) substitui
 *     `baseCentavos` ANTES do desconto — exatamente como `valorAjustado` em `proposta27.mjs` e
 *     `private.valores_pix` na migração `0024`.
 *   - Também aceita `deltaManualCentavos` (inteiro com sinal, compatível com `financeiro_v6.mjs`),
 *     aplicado sobre a base antes do desconto.
 *   - Benefícios NUNCA se somam entre programas e NUNCA se reaplicam sobre total líquido.
 *   - Desempate determinístico (mesma ordem estável de `proposta27.mjs` e `financeiro_v6.mjs`):
 *     `indicacao_comum` > `organizador_turma` > `irmaos` > `nenhum`.
 *   - Arredondamento padrão `'nearest'` (`Math.round`), idêntico a `proposta27.mjs` e `financeiro_v6.mjs`.
 *     (Em PostgreSQL, `round(numeric)` arredonda meio para longe de zero; para valores >= 0 coincide
 *     exatamente com `Math.round`.) Suporta também `'floor'` e `'ceil'`.
 * - Calendário reutiliza `scripts/campanhas/calendario27.mjs` (fins de semana + feriados nacionais,
 *   estaduais e municipais configuráveis).
 * - Identidade estável por `alunoId` (nunca por e-mail/telefone/responsável), preservando irmãos
 *   que compartilham contato.
 * - Avisos anonimizados gerados com SHA-256 puro em JS (compatível com navegador e Node, idêntico a
 *   `pg_catalog.sha256` em PostgreSQL).
 */
import {
  CalendarioFeriados,
  calcularVencimentoEfetivo,
  adicionarDiasCorridos,
  diferencaDiasCorridos,
  somarMesesCompetencia,
  extrairCompetencia,
  normalizarDataIso,
} from '../campanhas/calendario27.mjs'

export const CONFIG_INDICACOES_PADRAO = Object.freeze({
  arredondamento: 'nearest',
  pctPorIndicacao: 10,
  tetoIndicacaoPct: 50,
  toleranciaDias: 3,
  diasEmissaoAntecipada: 5,
  reativarMensalidadeSubsequente: true,
})

const ORDEM_DESEMPATE_PROGRAMA = Object.freeze({
  indicacao_comum: 1,
  organizador_turma: 2,
  irmaos: 3,
  nenhum: 4,
})

const ARREDONDAMENTOS_VALIDOS = new Set(['nearest', 'floor', 'ceil'])

const MOTIVOS_AVISO_PERMITIDOS = new Set([
  'ciclo_beneficio_indisponivel',
  'ciclo_beneficio_reativado',
  'beneficio_encerrado',
  'alteracao_elegibilidade',
  'conferencia_docente',
  'atualizacao_mensalidade',
])

const PRIORIDADE_EVENTO = Object.freeze({
  COBRANCA_EMITIDA: 10,
  PAGAMENTO_CONFIRMADO: 20,
  ESTORNO_CONFIRMADO: 30,
  VERIFICACAO_ATRASO: 40,
  REGULARIZADO: 50,
  REATIVADO: 55,
  CANCELADO: 60,
})

const MAPA_TIPO_EVENTO = Object.freeze({
  COBRANCA_EMITIDA: 'COBRANCA_EMITIDA',
  INDICADO_COBRANCA_EMITIDA: 'COBRANCA_EMITIDA',
  PAGAMENTO_CONFIRMADO: 'PAGAMENTO_CONFIRMADO',
  INDICADO_PAGAMENTO_CONFIRMADO: 'PAGAMENTO_CONFIRMADO',
  ESTORNO_CONFIRMADO: 'ESTORNO_CONFIRMADO',
  INDICADO_ESTORNO_CONFIRMADO: 'ESTORNO_CONFIRMADO',
  VERIFICACAO_ATRASO: 'VERIFICACAO_ATRASO',
  INDICADO_VERIFICACAO_ATRASO: 'VERIFICACAO_ATRASO',
  REGULARIZADO: 'REGULARIZADO',
  INDICADO_REGULARIZADO: 'REGULARIZADO',
  REATIVADO: 'REATIVADO',
  INDICADO_REATIVADO: 'REATIVADO',
  CANCELADO: 'CANCELADO',
  INDICADO_CANCELADO: 'CANCELADO',
})

const STATUS_VINCULO_ATIVO = new Set([
  'ativa',
  'em_tolerancia',
  'perda_confirmada',
])

const REGEX_COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/

// ---------------------------------------------------------------------------
// SHA-256 puro em JS (FIPS 180-4) — zero dependência de node:crypto
// ---------------------------------------------------------------------------
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function rotr(x, n) {
  return (x >>> n) | (x << (32 - n))
}

export function sha256Hex(texto) {
  const bytes = new TextEncoder().encode(String(texto))
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  const highBits = Math.floor(bitLen / 0x100000000)
  const lowBits = bitLen >>> 0
  view.setUint32(paddedLen - 8, highBits, false)
  view.setUint32(paddedLen - 4, lowBits, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g; g = f; f = e
      e = (d + temp1) >>> 0
      d = c; c = b; b = a
      a = (temp1 + temp2) >>> 0
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(n => n.toString(16).padStart(8, '0'))
    .join('')
}

function exigir(ok, msg) {
  if (!ok) throw new Error(msg)
}

function normalizarCompetencia(valor, fallback = null) {
  if (valor === null || valor === undefined || valor === '') {
    if (fallback !== null) return fallback
    throw new Error(`COMPETENCIA_INVALIDA: '${valor}'`)
  }
  const s = String(valor).trim()
  if (/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(s)) return s.slice(0, 7)
  exigir(REGEX_COMPETENCIA.test(s), `COMPETENCIA_INVALIDA: '${valor}'`)
  return s
}

export function arredondarCentavos(valor, modo = CONFIG_INDICACOES_PADRAO.arredondamento) {
  exigir(Number.isFinite(valor), `ARREDONDAMENTO_INVALIDO: valor '${valor}' não é finito`)
  exigir(ARREDONDAMENTOS_VALIDOS.has(modo), `ARREDONDAMENTO_INVALIDO: modo '${modo}'`)
  if (modo === 'nearest') return Math.round(valor)
  if (modo === 'floor') return Math.floor(valor)
  return Math.ceil(valor)
}

function percentualOrganizador(qtdEmDia) {
  if (qtdEmDia >= 4) return 15
  if (qtdEmDia === 3) return 10
  if (qtdEmDia === 2) return 5
  return 0
}

function percentualIrmaos(totalIrmaos) {
  if (totalIrmaos >= 3) return 10
  if (totalIrmaos === 2) return 5
  return 0
}

function normalizarContagemDistinta(valor, alunoIdAuto = null) {
  if (Array.isArray(valor)) {
    const ids = new Set()
    for (const item of valor) {
      const id = typeof item === 'object' && item !== null ? item.alunoId ?? item.id : item
      if (id === null || id === undefined || String(id).trim() === '') continue
      const norm = String(id).trim()
      if (alunoIdAuto !== null && norm === String(alunoIdAuto).trim()) continue
      ids.add(norm)
    }
    return ids.size
  }
  if (Number.isInteger(valor) && valor >= 0) return valor
  if (valor === null || valor === undefined || valor === '') return 0
  throw new Error(`CONTAGEM_INVALIDA: esperado array ou inteiro >= 0, recebido '${valor}'`)
}

function obterCalendarioSeguro(calendario) {
  if (!calendario) return new CalendarioFeriados({autoCarregarNacionais: true})
  if (calendario instanceof CalendarioFeriados) return calendario
  if (typeof calendario.obterFeriadosNaData === 'function') return calendario
  return CalendarioFeriados.fromConfig(calendario)
}

/**
 * Calcula a composição da mensalidade em centavos.
 *
 * Ordem obrigatória:
 * 1) Se `ajusteManualCentavos` estiver em branco (`null`/`undefined`/`''`), mantém `baseCentavos`.
 *    Caso informado, substitui `baseCentavos` (semântica `proposta27.mjs` / `private.valores_pix`).
 *    Se `deltaManualCentavos` for informado, soma-se à base antes do desconto (compatível com v6).
 * 2) Se `origemLegadoAmbigua === true`, bloqueia desconto automático e exige conferência docente.
 * 3) Caso contrário, apura apenas o MAIOR benefício elegível (nunca soma programas nem reaplica
 *    sobre total líquido), com desempate `indicacao_comum > organizador_turma > irmaos`.
 * 4) Calcula `descontoCentavos` exclusivamente sobre `baseAjustadaCentavos`.
 */
export function calcularComposicaoMensalidade({
  alunoId = null,
  baseCentavos,
  ajusteManualCentavos = null,
  deltaManualCentavos = 0,
  beneficiosElegiveis = {},
  arredondamento = CONFIG_INDICACOES_PADRAO.arredondamento,
  origemLegadoAmbigua = false,
  pctPorIndicacao = CONFIG_INDICACOES_PADRAO.pctPorIndicacao,
  tetoIndicacaoPct = CONFIG_INDICACOES_PADRAO.tetoIndicacaoPct,
  competencia = null,
} = {}) {
  exigir(Number.isSafeInteger(baseCentavos) && baseCentavos > 0 && baseCentavos <= 99999999, 'BASE_INVALIDA')
  exigir(ARREDONDAMENTOS_VALIDOS.has(arredondamento), `ARREDONDAMENTO_INVALIDO: '${arredondamento}'`)
  exigir(Number.isSafeInteger(deltaManualCentavos), 'DELTA_AJUSTE_INVALIDO')

  const ajusteEmBranco =
    ajusteManualCentavos === null ||
    ajusteManualCentavos === undefined ||
    (typeof ajusteManualCentavos === 'string' && !ajusteManualCentavos.trim())

  let basePosOverride = baseCentavos
  let ajusteAplicadoCentavos = null
  if (!ajusteEmBranco) {
    exigir(
      Number.isSafeInteger(ajusteManualCentavos) && ajusteManualCentavos > 0 && ajusteManualCentavos <= 99999999,
      'AJUSTE_MANUAL_INVALIDO',
    )
    basePosOverride = ajusteManualCentavos
    ajusteAplicadoCentavos = ajusteManualCentavos
  }

  const baseAjustadaCentavos = basePosOverride + deltaManualCentavos
  exigir(Number.isSafeInteger(baseAjustadaCentavos) && baseAjustadaCentavos > 0, 'BASE_AJUSTADA_INVALIDA')

  if (origemLegadoAmbigua === true) {
    return Object.freeze({
      competencia: competencia ? normalizarCompetencia(competencia) : null,
      baseCentavos,
      ajusteManualCentavos: ajusteAplicadoCentavos,
      deltaManualCentavos,
      baseAjustadaCentavos,
      programaAplicado: 'nenhum',
      percentualAplicado: 0,
      descontoAplicadoCentavos: 0,
      descontoCentavos: 0,
      totalCentavos: baseAjustadaCentavos,
      arredondamento,
      ordemAplicacao: 'ajuste_manual_antes_desconto',
      requerConferenciaDocente: true,
      origemLegadoAmbigua: true,
      motivo: 'legado_ambiguo_aguardando_conferencia',
      candidatos: Object.freeze([]),
    })
  }

  const ben = beneficiosElegiveis && typeof beneficiosElegiveis === 'object' ? beneficiosElegiveis : {}
  const qtdIndicados = normalizarContagemDistinta(ben.indicadosPagos ?? ben.indicacao_comum ?? 0, alunoId)

  let qtdOrganizados = 0
  if (Array.isArray(ben.organizadosPorTurma)) {
    for (const turma of ben.organizadosPorTurma) {
      qtdOrganizados = Math.max(qtdOrganizados, normalizarContagemDistinta(turma?.alunosEmDia ?? turma, alunoId))
    }
  } else {
    qtdOrganizados = normalizarContagemDistinta(
      ben.organizadosEmDia ?? ben.indicadosTurmaEmDia ?? ben.organizador_turma ?? 0,
      alunoId,
    )
  }

  let totalIrmaos = 1
  if (Array.isArray(ben.irmaosVinculados)) {
    totalIrmaos = 1 + normalizarContagemDistinta(ben.irmaosVinculados, alunoId)
  } else if (ben.totalIrmaos !== undefined && ben.totalIrmaos !== null) {
    exigir(Number.isInteger(ben.totalIrmaos) && ben.totalIrmaos >= 0, 'IRMAOS_INVALIDO')
    totalIrmaos = Math.max(1, ben.totalIrmaos)
  } else if (ben.irmaos !== undefined && ben.irmaos !== null) {
    totalIrmaos = Array.isArray(ben.irmaos)
      ? 1 + normalizarContagemDistinta(ben.irmaos, alunoId)
      : Math.max(1, normalizarContagemDistinta(ben.irmaos, alunoId))
  }

  const pctIndicacao = Math.min(tetoIndicacaoPct, qtdIndicados * pctPorIndicacao)
  const pctOrg = percentualOrganizador(qtdOrganizados)
  const pctIrm = percentualIrmaos(totalIrmaos)

  const candidatos = []
  if (pctIndicacao > 0) {
    candidatos.push(Object.freeze({programa: 'indicacao_comum', percentual: pctIndicacao, elegiveis: qtdIndicados}))
  }
  if (pctOrg > 0) {
    candidatos.push(Object.freeze({programa: 'organizador_turma', percentual: pctOrg, elegiveis: qtdOrganizados}))
  }
  if (pctIrm > 0) {
    candidatos.push(Object.freeze({programa: 'irmaos', percentual: pctIrm, elegiveis: totalIrmaos}))
  }

  candidatos.sort((a, b) => {
    if (b.percentual !== a.percentual) return b.percentual - a.percentual
    return ORDEM_DESEMPATE_PROGRAMA[a.programa] - ORDEM_DESEMPATE_PROGRAMA[b.programa]
  })

  const vencedor = candidatos[0] || {programa: 'nenhum', percentual: 0, elegiveis: 0}
  const descontoCentavos =
    vencedor.percentual > 0
      ? arredondarCentavos((baseAjustadaCentavos * vencedor.percentual) / 100, arredondamento)
      : 0
  const totalCentavos = baseAjustadaCentavos - descontoCentavos
  exigir(totalCentavos > 0, 'TOTAL_DEVE_SER_POSITIVO')

  return Object.freeze({
    competencia: competencia ? normalizarCompetencia(competencia) : null,
    baseCentavos,
    ajusteManualCentavos: ajusteAplicadoCentavos,
    deltaManualCentavos,
    baseAjustadaCentavos,
    programaAplicado: vencedor.programa,
    percentualAplicado: vencedor.percentual,
    descontoAplicadoCentavos: descontoCentavos,
    descontoCentavos,
    totalCentavos,
    arredondamento,
    ordemAplicacao: 'ajuste_manual_antes_desconto',
    requerConferenciaDocente: false,
    origemLegadoAmbigua: false,
    motivo: vencedor.programa === 'nenhum' ? 'sem_beneficio_elegivel' : `maior_beneficio:${vencedor.programa}`,
    candidatos: Object.freeze(candidatos),
  })
}

/**
 * Avalia elegibilidade de uma indicação individual segundo:
 * - vencimento efetivo (pós fins de semana e feriados nacionais/estaduais/municipais),
 * - tolerância de 3 dias corridos a partir do dia seguinte ao vencimento efetivo
 *   (D+1 e D+2 em tolerância/elegível; D+3 atinge o corte e perde o benefício),
 * - perda confirmada no ciclo seguinte preserva perda mesmo se regularizar depois do corte,
 * - retomada no ciclo subsequente controlada por `reativarMensalidadeSubsequente` (default true).
 */
export function avaliarElegibilidadeIndicacao({
  indicado = {},
  vencimentoNominal,
  calendario = null,
  referenciaData,
  toleranciaDias = CONFIG_INDICACOES_PADRAO.toleranciaDias,
  perdaConfirmadaCiclo = null,
  cicloAvaliado = null,
  reativarMensalidadeSubsequente = CONFIG_INDICACOES_PADRAO.reativarMensalidadeSubsequente,
  contextoCalendario = {},
} = {}) {
  exigir(Number.isInteger(toleranciaDias) && toleranciaDias >= 1, 'TOLERANCIA_INVALIDA')
  const cal = obterCalendarioSeguro(calendario)
  const venc = calcularVencimentoEfetivo(normalizarDataIso(vencimentoNominal), cal, contextoCalendario)
  const ref = normalizarDataIso(referenciaData)
  const diffDiasEfetivo = diferencaDiasCorridos(venc.vencimentoEfetivo, ref)
  const diasAtraso = Math.max(0, diffDiasEfetivo)
  const dataEmissaoPrevista = adicionarDiasCorridos(
    venc.vencimentoEfetivo,
    -CONFIG_INDICACOES_PADRAO.diasEmissaoAntecipada,
  )

  const compAvaliada = cicloAvaliado
    ? normalizarCompetencia(cicloAvaliado)
    : somarMesesCompetencia(extrairCompetencia(venc.vencimentoNominal), 1)
  const compPerda = perdaConfirmadaCiclo
    ? normalizarCompetencia(perdaConfirmadaCiclo)
    : indicado.perdaConfirmadaCiclo
      ? normalizarCompetencia(indicado.perdaConfirmadaCiclo)
      : null

  const pago = Boolean(indicado.pago)
  const estornado = Boolean(indicado.estornado)
  const cancelado = Boolean(indicado.cancelado)
  const ativo = indicado.ativo !== false
  const dataPagamento = indicado.dataPagamento ? normalizarDataIso(indicado.dataPagamento) : null

  const base = {
    vencimentoNominal: venc.vencimentoNominal,
    vencimentoEfetivo: venc.vencimentoEfetivo,
    prorrogado: venc.prorrogado,
    diasProrrogacao: venc.diasProrrogacao,
    dataEmissaoPrevista,
    referenciaData: ref,
    diasAtraso,
    toleranciaDias,
    cicloAvaliado: compAvaliada,
    perdaConfirmadaCiclo: compPerda,
  }

  if (cancelado || !ativo) {
    return Object.freeze({...base, elegivel: false, status: 'cancelada', perdaConfirmada: false, motivo: 'indicado_cancelado'})
  }

  // Perda já confirmada para o ciclo seguinte: regularização posterior NÃO restaura esse ciclo!
  if (compPerda && compAvaliada === compPerda) {
    return Object.freeze({
      ...base,
      elegivel: false,
      status: 'perda_confirmada',
      perdaConfirmada: true,
      motivo: pago && !estornado
        ? 'perda_confirmada_preservada_apos_regularizacao'
        : 'perda_confirmada_ciclo_seguinte',
    })
  }

  // Ciclo subsequente após perda confirmada
  if (compPerda && compAvaliada > compPerda) {
    if (!reativarMensalidadeSubsequente) {
      return Object.freeze({
        ...base,
        elegivel: false,
        status: 'perda_confirmada',
        perdaConfirmada: true,
        motivo: 'reativacao_subsequente_desabilitada',
      })
    }
    if (pago && !estornado) {
      return Object.freeze({
        ...base,
        elegivel: true,
        status: 'reativada_subsequente',
        perdaConfirmada: false,
        motivo: 'reativada_ciclo_subsequente',
      })
    }
    return Object.freeze({
      ...base,
      elegivel: false,
      status: 'aguardando_regularizacao',
      perdaConfirmada: true,
      motivo: 'aguardando_regularizacao_indicado',
    })
  }

  // Pagamento confirmado (e não estornado)
  if (pago && !estornado) {
    const atrasoPagamento = dataPagamento
      ? Math.max(0, diferencaDiasCorridos(venc.vencimentoEfetivo, dataPagamento))
      : 0
    if (dataPagamento && atrasoPagamento >= toleranciaDias) {
      return Object.freeze({
        ...base,
        diasAtraso: atrasoPagamento,
        elegivel: false,
        status: 'perda_confirmada',
        perdaConfirmada: true,
        motivo: 'regularizacao_apos_corte_tolerancia',
      })
    }
    return Object.freeze({
      ...base,
      elegivel: true,
      status: 'ativa',
      perdaConfirmada: false,
      motivo: atrasoPagamento > 0 ? 'pago_dentro_tolerancia' : 'pago_em_dia',
    })
  }

  // Estorno ou não pago
  if (diasAtraso >= toleranciaDias) {
    return Object.freeze({
      ...base,
      elegivel: false,
      status: 'perda_confirmada',
      perdaConfirmada: true,
      motivo: estornado ? 'estorno_apos_tolerancia' : 'atraso_atingiu_corte_tolerancia',
    })
  }

  if (diasAtraso > 0) {
    return Object.freeze({
      ...base,
      elegivel: true,
      status: 'em_tolerancia',
      perdaConfirmada: false,
      motivo: estornado ? 'estorno_em_tolerancia' : 'em_tolerancia',
    })
  }

  return Object.freeze({
    ...base,
    elegivel: true,
    status: 'ativa',
    perdaConfirmada: false,
    motivo: 'dentro_do_prazo',
  })
}

/**
 * Gera aviso estritamente anonimizado ao aluno.
 * Não recebe nem inclui nome, e-mail, CPF, telefone ou ID de terceiros, nem menção a dívida alheia.
 */
export function gerarAvisoAnonimizado({
  alunoId,
  competencia,
  tipo = 'alteracao_elegibilidade',
  percentualAnterior = 0,
  percentualNovo = 0,
  motivoCategoria = 'atualizacao_mensalidade',
  acaoKey = '',
  canalSimulado = 'portal_interno',
} = {}) {
  exigir(typeof alunoId === 'string' && alunoId.trim().length > 0, 'ALUNO_ID_OBRIGATORIO')
  const comp = normalizarCompetencia(competencia)
  exigir(Number.isInteger(percentualAnterior) && percentualAnterior >= 0 && percentualAnterior <= 50, 'PCT_ANTERIOR_INVALIDO')
  exigir(Number.isInteger(percentualNovo) && percentualNovo >= 0 && percentualNovo <= 50, 'PCT_NOVO_INVALIDO')
  const cat = MOTIVOS_AVISO_PERMITIDOS.has(motivoCategoria) ? motivoCategoria : 'atualizacao_mensalidade'
  const tipoNorm = String(tipo || 'alteracao_elegibilidade').trim()
  const keyNorm = String(acaoKey || '').trim()

  const canon = JSON.stringify([alunoId.trim(), comp, tipoNorm, percentualAnterior, percentualNovo, cat, keyNorm])
  const avisoId = `aviso_ben_${sha256Hex(canon).slice(0, 16)}`

  let mensagem
  if (cat === 'ciclo_beneficio_indisponivel') {
    mensagem = `Seu desconto previsto para a mensalidade ${comp} foi atualizado de ${percentualAnterior}% para ${percentualNovo}%. Consulte o extrato no portal.`
  } else if (cat === 'ciclo_beneficio_reativado') {
    mensagem = `Seu desconto previsto para a mensalidade ${comp} voltou a ser considerado (${percentualNovo}%). Consulte o extrato no portal.`
  } else if (cat === 'beneficio_encerrado') {
    mensagem = `Houve atualização nos benefícios aplicados à mensalidade ${comp} (${percentualAnterior}% para ${percentualNovo}%). Consulte o extrato no portal.`
  } else if (cat === 'conferencia_docente') {
    mensagem = `A composição da mensalidade ${comp} aguarda conferência docente antes da aplicação automática de benefícios.`
  } else {
    mensagem = `A composição prevista da mensalidade ${comp} foi atualizada (${percentualAnterior}% para ${percentualNovo}%). Consulte o extrato no portal.`
  }

  return Object.freeze({
    avisoId,
    alunoId: alunoId.trim(),
    competencia: comp,
    tipo: tipoNorm,
    percentualAnterior,
    percentualNovo,
    motivoCategoria: cat,
    mensagem,
    anonimizado: true,
    canalSimulado,
    statusSimulacao: 'pendente_envio_simulado',
  })
}

function normalizarTipoEvento(tipo) {
  const norm = MAPA_TIPO_EVENTO[String(tipo || '').trim()]
  exigir(Boolean(norm), `TIPO_EVENTO_INVALIDO: '${tipo}'`)
  return norm
}

function assinaturaPayloadEvento(evt) {
  return sha256Hex(JSON.stringify([
    normalizarTipoEvento(evt.tipo),
    evt.vinculoId ?? null,
    evt.indicadoAlunoId ?? null,
    evt.dataEfetiva ?? evt.data ?? null,
    evt.competencia ?? null,
    evt.vencimentoNominal ?? null,
  ]))
}

/**
 * Reconcilia vínculos e eventos financeiros de forma pura, idempotente e determinística.
 * - Suporta eventos fora de ordem, reenvio de webhook, estorno, cancelamento, reativação,
 *   pagamento na fronteira, virada de mês/ano e emissão antecipada (5 dias).
 * - Nunca altera silenciosamente Pix já emitido com valor divergente: registra `divergenciasPix`.
 * - Gera avisos estritamente anonimizados quando há mudança de percentual ou conferência pendente.
 */
export function reconciliarEventosIndicacoes({
  vinculos = [],
  eventos = [],
  competencia,
  agoraIso,
  calendario = null,
  toleranciaDias = CONFIG_INDICACOES_PADRAO.toleranciaDias,
  reativarMensalidadeSubsequente = CONFIG_INDICACOES_PADRAO.reativarMensalidadeSubsequente,
  arredondamento = CONFIG_INDICACOES_PADRAO.arredondamento,
  basesPorAluno = {},
  ajustesPorAluno = {},
  cobrancasEmitidas = [],
  percentuaisAnteriores = {},
  origemLegadoAmbiguaPorAluno = {},
  contextoCalendario = {},
} = {}) {
  const comp = normalizarCompetencia(competencia)
  const refData = normalizarDataIso(String(agoraIso).slice(0, 10))
  const cal = obterCalendarioSeguro(calendario)

  // 1) Deduplicação idempotente de eventos (por eventoId / idempotenciaKey)
  const eventosPorChave = new Map()
  const eventosDuplicadosIgnorados = []
  const conflitosIdempotencia = []

  for (const raw of eventos) {
    exigir(raw && typeof raw === 'object', 'EVENTO_INVALIDO')
    const chave = String(raw.eventoId ?? raw.idempotenciaKey ?? '').trim()
    exigir(chave.length > 0, 'EVENTO_ID_OBRIGATORIO')
    const tipoNorm = normalizarTipoEvento(raw.tipo)
    const dataEfetiva = normalizarDataIso(String(raw.dataEfetiva ?? raw.data ?? refData).slice(0, 10))
    const hash = assinaturaPayloadEvento({...raw, tipo: tipoNorm, dataEfetiva})

    const existente = eventosPorChave.get(chave)
    if (existente) {
      if (existente._hash === hash) {
        eventosDuplicadosIgnorados.push(chave)
      } else {
        conflitosIdempotencia.push(Object.freeze({eventoId: chave, motivo: 'payload_divergente'}))
      }
      continue
    }

    eventosPorChave.set(chave, {
      ...raw,
      eventoId: chave,
      tipo: tipoNorm,
      dataEfetiva,
      _hash: hash,
    })
  }

  const eventosOrdenados = [...eventosPorChave.values()].sort((a, b) => {
    const cmpData = a.dataEfetiva.localeCompare(b.dataEfetiva)
    if (cmpData !== 0) return cmpData
    const cmpPrio = PRIORIDADE_EVENTO[a.tipo] - PRIORIDADE_EVENTO[b.tipo]
    if (cmpPrio !== 0) return cmpPrio
    return a.eventoId.localeCompare(b.eventoId)
  })

  // 2) Rejeição preventiva de vínculos inválidos (autoindicação, duplicidade, dupla atribuição)
  const estadoVinculos = new Map()
  const vinculosRejeitados = []
  const ativosComumPorIndicado = new Set()
  const ativosOrgPorIndicadoTurma = new Set()
  const paresAtivos = new Set()

  for (const v of vinculos) {
    if (!v || !v.vinculoId || !v.indicadorAlunoId || !v.indicadoAlunoId) {
      vinculosRejeitados.push(Object.freeze({vinculoId: v?.vinculoId ?? null, motivo: 'dados_incompletos'}))
      continue
    }
    if (v.indicadorAlunoId === v.indicadoAlunoId) {
      vinculosRejeitados.push(Object.freeze({vinculoId: v.vinculoId, motivo: 'autoindicacao_proibida'}))
      continue
    }
    const statusIni = v.status ?? 'ativa'
    const ativoNaLista = STATUS_VINCULO_ATIVO.has(statusIni)
    const turmaKey = v.turmaId ?? ''
    const parKey = `${v.tipo}|${v.indicadorAlunoId}|${v.indicadoAlunoId}|${turmaKey}`

    if (ativoNaLista) {
      if (paresAtivos.has(parKey)) {
        vinculosRejeitados.push(Object.freeze({vinculoId: v.vinculoId, motivo: 'vinculo_duplicado'}))
        continue
      }
      if (v.tipo === 'indicacao_comum' && ativosComumPorIndicado.has(v.indicadoAlunoId)) {
        vinculosRejeitados.push(Object.freeze({vinculoId: v.vinculoId, motivo: 'dupla_atribuicao_ativa'}))
        continue
      }
      if (v.tipo === 'organizador_turma') {
        const orgKey = `${v.indicadoAlunoId}|${turmaKey}`
        if (!turmaKey || ativosOrgPorIndicadoTurma.has(orgKey)) {
          vinculosRejeitados.push(Object.freeze({vinculoId: v.vinculoId, motivo: !turmaKey ? 'turma_obrigatoria' : 'dupla_atribuicao_ativa'}))
          continue
        }
        ativosOrgPorIndicadoTurma.add(orgKey)
      }
      paresAtivos.add(parKey)
      if (v.tipo === 'indicacao_comum') ativosComumPorIndicado.add(v.indicadoAlunoId)
    }

    estadoVinculos.set(v.vinculoId, {
      vinculoId: v.vinculoId,
      tipo: v.tipo,
      indicadorAlunoId: v.indicadorAlunoId,
      indicadoAlunoId: v.indicadoAlunoId,
      turmaId: v.turmaId ?? null,
      status: statusIni,
      competenciaInicial: v.competenciaInicial ? normalizarCompetencia(v.competenciaInicial) : comp,
      competenciaFinal: v.competenciaFinal ? normalizarCompetencia(v.competenciaFinal) : null,
      vencimentoNominal: v.vencimentoNominal ? normalizarDataIso(v.vencimentoNominal) : null,
      perdaConfirmadaCiclo: v.perdaConfirmadaCiclo ? normalizarCompetencia(v.perdaConfirmadaCiclo) : null,
      origemLegadoAmbigua: Boolean(v.origemLegadoAmbigua),
      pago: Boolean(v.pago),
      estornado: Boolean(v.estornado),
      cancelado: statusIni === 'cancelada' || statusIni === 'encerrada',
      dataPagamento: v.dataPagamento ? normalizarDataIso(v.dataPagamento) : null,
      motivo: v.motivo ?? 'vinculo_ativo',
      emissaoPrevista: null,
    })
  }

  // Indexa por indicadoAlunoId para eventos que chegam por indicado em vez de vinculoId
  const porIndicado = new Map()
  for (const est of estadoVinculos.values()) {
    const arr = porIndicado.get(est.indicadoAlunoId) || []
    arr.push(est)
    porIndicado.set(est.indicadoAlunoId, arr)
  }

  // 3) Aplicação determinística dos eventos em ordem canônica
  const historicoEventos = []
  for (const evt of eventosOrdenados) {
    const alvos = evt.vinculoId
      ? (estadoVinculos.has(evt.vinculoId) ? [estadoVinculos.get(evt.vinculoId)] : [])
      : (porIndicado.get(evt.indicadoAlunoId) || [])

    for (const est of alvos) {
      if (evt.vencimentoNominal) est.vencimentoNominal = normalizarDataIso(evt.vencimentoNominal)
      const compEvento = evt.competenciaIndicadorAfetada
        ? normalizarCompetencia(evt.competenciaIndicadorAfetada)
        : somarMesesCompetencia(extrairCompetencia(evt.dataEfetiva), 1)

      if (evt.tipo === 'CANCELADO') {
        est.cancelado = true
        est.status = 'cancelada'
        est.competenciaFinal = est.competenciaFinal && est.competenciaFinal < compEvento ? est.competenciaFinal : compEvento
        est.motivo = 'cancelado'
      } else if (evt.tipo === 'REATIVADO') {
        est.cancelado = false
        est.estornado = false
        est.status = 'ativa'
        est.competenciaFinal = null
        est.motivo = 'reativado'
        // Se estava em perda confirmada, reativação respeita o ciclo subsequente
        if (est.perdaConfirmadaCiclo && compEvento > est.perdaConfirmadaCiclo) {
          est.pago = true
        }
      } else if (evt.tipo === 'COBRANCA_EMITIDA') {
        if (est.vencimentoNominal) {
          const vEf = calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario)
          est.emissaoPrevista = adicionarDiasCorridos(vEf.vencimentoEfetivo, -CONFIG_INDICACOES_PADRAO.diasEmissaoAntecipada)
        }
      } else if (evt.tipo === 'PAGAMENTO_CONFIRMADO' || evt.tipo === 'REGULARIZADO') {
        if (est.cancelado) continue
        est.pago = true
        est.estornado = false
        est.dataPagamento = evt.dataEfetiva
        if (est.vencimentoNominal) {
          const atr = diferencaDiasCorridos(
            calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario).vencimentoEfetivo,
            evt.dataEfetiva,
          )
          if (atr >= toleranciaDias) {
            est.perdaConfirmadaCiclo = est.perdaConfirmadaCiclo || compEvento
            est.status = 'perda_confirmada'
            est.motivo = 'regularizado_apos_corte'
          } else if (est.perdaConfirmadaCiclo && compEvento <= est.perdaConfirmadaCiclo) {
            est.status = 'perda_confirmada'
            est.motivo = 'perda_confirmada_preservada'
          } else {
            est.status = 'ativa'
            est.motivo = 'regularizado'
          }
        } else if (!est.perdaConfirmadaCiclo || compEvento > est.perdaConfirmadaCiclo) {
          est.status = 'ativa'
          est.motivo = 'regularizado'
        }
      } else if (evt.tipo === 'ESTORNO_CONFIRMADO') {
        if (est.cancelado) continue
        est.pago = false
        est.estornado = true
        if (est.vencimentoNominal) {
          const atr = diferencaDiasCorridos(
            calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario).vencimentoEfetivo,
            evt.dataEfetiva,
          )
          if (atr >= toleranciaDias) {
            est.perdaConfirmadaCiclo = compEvento
            est.status = 'perda_confirmada'
            est.motivo = 'estorno_apos_tolerancia'
          } else if (atr > 0) {
            est.status = 'em_tolerancia'
            est.motivo = 'estorno_em_tolerancia'
          } else {
            est.status = 'ativa'
            est.motivo = 'estorno_no_prazo'
          }
        } else {
          est.perdaConfirmadaCiclo = compEvento
          est.status = 'perda_confirmada'
          est.motivo = 'estorno_confirmado'
        }
      } else if (evt.tipo === 'VERIFICACAO_ATRASO') {
        if (est.cancelado || (est.pago && !est.estornado)) continue
        if (est.vencimentoNominal) {
          const atr = diferencaDiasCorridos(
            calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario).vencimentoEfetivo,
            evt.dataEfetiva,
          )
          if (atr >= toleranciaDias) {
            est.perdaConfirmadaCiclo = compEvento
            est.status = 'perda_confirmada'
            est.motivo = 'atraso_atingiu_corte_tolerancia'
          } else if (atr > 0) {
            est.status = 'em_tolerancia'
            est.motivo = 'em_tolerancia'
          }
        }
      }

      historicoEventos.push(Object.freeze({
        eventoId: evt.eventoId,
        vinculoId: est.vinculoId,
        tipo: evt.tipo,
        dataEfetiva: evt.dataEfetiva,
        statusResultante: est.status,
      }))
    }
  }

  // 4) Avaliação de elegibilidade por vínculo na competência alvo
  const avaliacoes = []
  const porIndicador = new Map()
  const legadoAmbiguo = new Set(
    Object.entries(origemLegadoAmbiguaPorAluno)
      .filter(([, flag]) => flag === true)
      .map(([alunoId]) => alunoId),
  )

  for (const est of estadoVinculos.values()) {
    if (est.origemLegadoAmbigua) legadoAmbiguo.add(est.indicadorAlunoId)
    if (comp < est.competenciaInicial) continue
    if (est.competenciaFinal && comp >= est.competenciaFinal) continue

    let elegivel = false
    let motivo = est.motivo
    let emissaoPrevista = est.emissaoPrevista
    let vencimentoEfetivo = null

    if (est.cancelado) {
      elegivel = false
      motivo = 'indicado_cancelado'
    } else if (est.vencimentoNominal) {
      const av = avaliarElegibilidadeIndicacao({
        indicado: {
          pago: est.pago,
          estornado: est.estornado,
          cancelado: est.cancelado,
          ativo: true,
          dataPagamento: est.dataPagamento,
          perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
        },
        vencimentoNominal: est.vencimentoNominal,
        calendario: cal,
        referenciaData: refData,
        toleranciaDias,
        perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
        cicloAvaliado: comp,
        reativarMensalidadeSubsequente,
        contextoCalendario,
      })
      elegivel = av.elegivel
      motivo = av.motivo
      emissaoPrevista = av.dataEmissaoPrevista
      vencimentoEfetivo = av.vencimentoEfetivo
    } else if (est.perdaConfirmadaCiclo && comp === est.perdaConfirmadaCiclo) {
      elegivel = false
      motivo = 'perda_confirmada_ciclo_seguinte'
    } else if (est.perdaConfirmadaCiclo && comp > est.perdaConfirmadaCiclo) {
      elegivel = reativarMensalidadeSubsequente && est.pago && !est.estornado
      motivo = elegivel ? 'reativada_ciclo_subsequente' : 'aguardando_regularizacao_indicado'
    } else {
      elegivel = est.pago && !est.estornado
      motivo = elegivel ? 'pago_em_dia' : 'aguardando_pagamento'
    }

    avaliacoes.push(Object.freeze({
      vinculoId: est.vinculoId,
      tipo: est.tipo,
      indicadorAlunoId: est.indicadorAlunoId,
      indicadoAlunoId: est.indicadoAlunoId,
      turmaId: est.turmaId,
      elegivel,
      status: est.status,
      motivo,
      vencimentoEfetivo,
      emissaoPrevista,
      perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
    }))

    let bucket = porIndicador.get(est.indicadorAlunoId)
    if (!bucket) {
      bucket = {
        indicadosPagos: new Set(),
        organizadosPorTurma: new Map(),
        irmaosVinculados: new Set(),
      }
      porIndicador.set(est.indicadorAlunoId, bucket)
    }

    if (elegivel) {
      if (est.tipo === 'indicacao_comum') {
        bucket.indicadosPagos.add(est.indicadoAlunoId)
      } else if (est.tipo === 'organizador_turma' && est.turmaId) {
        const setTurma = bucket.organizadosPorTurma.get(est.turmaId) || new Set()
        setTurma.add(est.indicadoAlunoId)
        bucket.organizadosPorTurma.set(est.turmaId, setTurma)
      } else if (est.tipo === 'irmaos') {
        bucket.irmaosVinculados.add(est.indicadoAlunoId)
      }
    }
  }

  // 5) Indexa Pix já emitidos para detectar divergências sem mutação silenciosa
  const pixPorAluno = new Map()
  for (const cob of cobrancasEmitidas) {
    if (!cob || !cob.alunoId) continue
    if (cob.competencia && normalizarCompetencia(cob.competencia) !== comp) continue
    if (cob.avulsa === true) continue // nunca interfere em cobranças avulsas
    pixPorAluno.set(cob.alunoId, cob)
  }

  // 6) Consolida composição por aluno, divergências Pix e avisos anonimizados
  const alunosSet = new Set([
    ...porIndicador.keys(),
    ...Object.keys(basesPorAluno),
    ...pixPorAluno.keys(),
    ...legadoAmbiguo,
  ])

  const resultadosPorAluno = {}
  const divergenciasPix = []
  const avisos = []
  const isJulhoRecesso = comp.endsWith('-07')

  for (const alunoId of [...alunosSet].sort()) {
    const bucket = porIndicador.get(alunoId) || {
      indicadosPagos: new Set(),
      organizadosPorTurma: new Map(),
      irmaosVinculados: new Set(),
    }
    const baseCentavos = basesPorAluno[alunoId]
    const pix = pixPorAluno.get(alunoId) || null
    const pctAnterior = percentuaisAnteriores[alunoId] ?? 0
    const ehLegadoAmbiguo = legadoAmbiguo.has(alunoId)

    let composicao = null
    if (isJulhoRecesso) {
      composicao = Object.freeze({
        competencia: comp,
        statusCompetencia: 'recesso_preservado',
        requerConferenciaDocente: false,
        programaAplicado: 'nenhum',
        percentualAplicado: 0,
        descontoAplicadoCentavos: 0,
        descontoCentavos: 0,
        totalCentavos: null,
      })
    } else if (Number.isSafeInteger(baseCentavos) && baseCentavos > 0) {
      composicao = calcularComposicaoMensalidade({
        alunoId,
        baseCentavos,
        ajusteManualCentavos: ajustesPorAluno[alunoId] ?? null,
        beneficiosElegiveis: {
          indicadosPagos: [...bucket.indicadosPagos],
          organizadosPorTurma: [...bucket.organizadosPorTurma.values()].map(s => [...s]),
          irmaosVinculados: [...bucket.irmaosVinculados],
        },
        arredondamento,
        origemLegadoAmbigua: ehLegadoAmbiguo,
        competencia: comp,
      })
    }

    let divergenciaPix = false
    if (pix && composicao && composicao.totalCentavos !== null && pix.valorCentavos !== composicao.totalCentavos) {
      divergenciaPix = true
      divergenciasPix.push(Object.freeze({
        alunoId,
        competencia: comp,
        cobrancaId: pix.cobrancaId ?? null,
        pixEmitidoCentavos: pix.valorCentavos,
        totalCalculadoCentavos: composicao.totalCentavos,
        diferencaCentavos: composicao.totalCentavos - pix.valorCentavos,
        status: 'requer_conferencia_docente',
        pixAlterado: false,
      }))
    }

    const pctNovo = composicao ? composicao.percentualAplicado : 0
    if (ehLegadoAmbiguo) {
      avisos.push(gerarAvisoAnonimizado({
        alunoId,
        competencia: comp,
        tipo: 'conferencia_docente',
        percentualAnterior: pctAnterior,
        percentualNovo: 0,
        motivoCategoria: 'conferencia_docente',
        acaoKey: `reconc:${comp}:legado`,
      }))
    } else if (!isJulhoRecesso && pctNovo !== pctAnterior) {
      const cat = pctNovo < pctAnterior
        ? (pctNovo === 0 ? 'beneficio_encerrado' : 'ciclo_beneficio_indisponivel')
        : 'ciclo_beneficio_reativado'
      avisos.push(gerarAvisoAnonimizado({
        alunoId,
        competencia: comp,
        tipo: cat === 'ciclo_beneficio_reativado' ? 'beneficio_reativado_ciclo' : 'alteracao_elegibilidade',
        percentualAnterior: pctAnterior,
        percentualNovo: pctNovo,
        motivoCategoria: cat,
        acaoKey: `reconc:${comp}:${pctAnterior}->${pctNovo}`,
      }))
    }

    resultadosPorAluno[alunoId] = Object.freeze({
      alunoId,
      competencia: comp,
      indicadosElegiveisCount: bucket.indicadosPagos.size,
      organizadorTurmaCounts: Object.fromEntries([...bucket.organizadosPorTurma.entries()].map(([t, s]) => [t, s.size])),
      irmaosElegiveisCount: bucket.irmaosVinculados.size,
      composicao,
      pixEmitidoCentavos: pix ? pix.valorCentavos : null,
      divergenciaPix,
      requerConferenciaDocente: ehLegadoAmbiguo || divergenciaPix,
    })
  }

  return Object.freeze({
    competencia: comp,
    referenciaData: refData,
    avaliacoes: Object.freeze(avaliacoes),
    resultadosPorAluno: Object.freeze(resultadosPorAluno),
    divergenciasPix: Object.freeze(divergenciasPix),
    avisos: Object.freeze(avisos),
    vinculosRejeitados: Object.freeze(vinculosRejeitados),
    eventosDuplicadosIgnorados: Object.freeze(eventosDuplicadosIgnorados),
    conflitosIdempotencia: Object.freeze(conflitosIdempotencia),
    historicoEventos: Object.freeze(historicoEventos),
  })
}
