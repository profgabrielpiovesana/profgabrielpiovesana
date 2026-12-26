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
 *   - Limites Pix (`500..1000000` centavos): valores fora da faixa exigem conferência docente
 *     (`statusCompetencia: 'aguardando_conferencia_valor'`, `bloquearPix: true`), sem arredondar
 *     para o piso.
 *   - Desempate determinístico (mesma ordem estável de `proposta27.mjs` e `financeiro_v6.mjs`):
 *     `indicacao_comum` > `organizador_turma` > `irmaos` > `nenhum`.
 *   - Arredondamento padrão `'nearest'` (`Math.round`), idêntico a `proposta27.mjs` e `financeiro_v6.mjs`.
 *     (Em PostgreSQL, `round(numeric)` arredonda meio para longe de zero; para valores >= 0 coincide
 *     exatamente com `Math.round`.) Suporta também `'floor'` e `'ceil'`.
 * - Calendário reutiliza `scripts/campanhas/calendario27.mjs` (fins de semana + feriados nacionais,
 *   estaduais e municipais configuráveis).
 * - Identidade estável por `alunoId` (nunca por e-mail/telefone/responsável), preservando irmãos
 *   que compartilham contato.
 * - Irmãos tratados como grafo não-direcionado simétrico (2 elegíveis = 5% cada; 3+ = 10% cada).
 * - Recesso de julho explícito por contrato (`contratosComRecessoJulho`); contratos legados seguem
 *   cobrança regular em julho.
 * - Avisos anonimizados gerados com SHA-256 puro em JS (compatível com navegador e Node, idêntico a
 *   `pg_catalog.sha256` em PostgreSQL), estritamente neutros sem PII ou deltas que exponham terceiros.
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

export const LIMITES_PIX_CENTAVOS = Object.freeze({
  minimo: 500,
  maximo: 1000000,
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
  'recesso_julho',
  'recesso_preservado',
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

function valorForaFaixaPix(centavos) {
  return centavos < LIMITES_PIX_CENTAVOS.minimo || centavos > LIMITES_PIX_CENTAVOS.maximo
}

function temRecessoJulhoNoContrato(contratosComRecessoJulho, alunoId) {
  if (!contratosComRecessoJulho) return false
  if (contratosComRecessoJulho instanceof Set) return contratosComRecessoJulho.has(alunoId)
  if (Array.isArray(contratosComRecessoJulho)) return contratosComRecessoJulho.includes(alunoId)
  if (typeof contratosComRecessoJulho === 'object') return contratosComRecessoJulho[alunoId] === true
  return false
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

function extrairMatriculasAluno(matriculasPorAluno, alunoId) {
  if (!matriculasPorAluno || typeof matriculasPorAluno !== 'object') return null
  if (!Object.prototype.hasOwnProperty.call(matriculasPorAluno, alunoId)) return null
  const raw = matriculasPorAluno[alunoId]
  if (!raw) return []
  return Array.isArray(raw) ? raw : [raw]
}

function matriculaIncluiTurma(mat, turmaId) {
  if (!mat || typeof mat !== 'object') return false
  if (mat.turmaId && String(mat.turmaId).trim() === turmaId) return true
  if (Array.isArray(mat.turmas) && mat.turmas.map(t => String(t).trim()).includes(turmaId)) return true
  return false
}

function matriculaEstaAtiva(mat) {
  if (!mat || typeof mat !== 'object') return false
  if (mat.ativa === false || mat.ativo === false || mat.cancelada === true || mat.cancelado === true) return false
  if (typeof mat.status === 'string' && ['inativa', 'cancelada', 'encerrada', 'suspensa'].includes(mat.status.toLowerCase())) {
    return false
  }
  return true
}

function matriculaEstaPaga(mat) {
  if (!mat || typeof mat !== 'object') return false
  if (mat.paga === false || mat.primeiraMensalidadePaga === false) return false
  if (Number.isInteger(mat.mensalidadesPagas) && mat.mensalidadesPagas <= 0) return false
  return true
}

function verificarMatriculaNaTurma(matriculasPorAluno, alunoId, turmaId, prefixo) {
  const temMapa = matriculasPorAluno && typeof matriculasPorAluno === 'object' && Object.keys(matriculasPorAluno).length > 0
  if (!temMapa) return {ok: true, motivo: null, encontrada: false}

  const mats = extrairMatriculasAluno(matriculasPorAluno, alunoId)
  if (!mats || mats.length === 0) {
    return {ok: false, motivo: `${prefixo}_fora_da_turma`, encontrada: false}
  }
  const naTurma = mats.filter(m => matriculaIncluiTurma(m, turmaId))
  if (naTurma.length === 0) {
    return {ok: false, motivo: `${prefixo}_fora_da_turma`, encontrada: false}
  }
  const ativa = naTurma.find(m => matriculaEstaAtiva(m))
  if (!ativa) {
    return {ok: false, motivo: `${prefixo}_matricula_inativa`, encontrada: true}
  }
  const ativaPaga = naTurma.find(m => matriculaEstaAtiva(m) && matriculaEstaPaga(m))
  if (!ativaPaga) {
    return {ok: false, motivo: `${prefixo}_matricula_nao_paga`, encontrada: true}
  }
  if (ativaPaga.adimplente === false || ativaPaga.inadimplente === true) {
    return {ok: false, motivo: `${prefixo}_inadimplente`, encontrada: true}
  }
  return {ok: true, motivo: null, encontrada: true, matricula: ativaPaga}
}

function verificarMatriculaGeralAtiva(matriculasPorAluno, alunoId) {
  const mats = extrairMatriculasAluno(matriculasPorAluno, alunoId)
  if (mats === null) return {ok: true, informada: false, paga: null}
  if (mats.length === 0) return {ok: false, informada: true, paga: false, motivo: 'matricula_inativa'}
  const ativa = mats.find(m => matriculaEstaAtiva(m))
  if (!ativa) return {ok: false, informada: true, paga: false, motivo: 'matricula_inativa'}
  const paga = mats.some(m => matriculaEstaAtiva(m) && matriculaEstaPaga(m))
  if (!paga) return {ok: false, informada: true, paga: false, motivo: 'matricula_nao_paga'}
  if (ativa.adimplente === false || ativa.inadimplente === true) {
    return {ok: false, informada: true, paga: true, motivo: 'aluno_inadimplente'}
  }
  return {ok: true, informada: true, paga: true, motivo: null}
}

function verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, alunoId) {
  if (!statusFinanceiroPorAluno || typeof statusFinanceiroPorAluno !== 'object') return null
  if (!Object.prototype.hasOwnProperty.call(statusFinanceiroPorAluno, alunoId)) return null
  const st = statusFinanceiroPorAluno[alunoId]
  return st && typeof st === 'object' ? st : null
}

/**
 * Helper puro para cálculo da reserva opcional de julho (padrão 20%) em contratos com recesso.
 * - Valida limites Pix (`500..1000000` centavos) SEM arredondar para o piso de 500.
 * - Quando fora da faixa Pix, sinaliza `foraFaixaPix: true`, `bloquearPix: true` e
 *   `requerConferenciaDocente: true`.
 * - A reserva opcional NUNCA é abatida da mensalidade integral de agosto.
 */
export function calcularReservaJulho({
  baseCentavos,
  percentual = 20,
  arredondamento = CONFIG_INDICACOES_PADRAO.arredondamento,
  contratoComRecesso = true,
  competencia = null,
} = {}) {
  exigir(Number.isSafeInteger(baseCentavos) && baseCentavos > 0 && baseCentavos <= 99999999, 'BASE_INVALIDA')
  exigir(Number.isFinite(percentual) && percentual > 0 && percentual <= 100, 'PERCENTUAL_RESERVA_INVALIDO')
  exigir(ARREDONDAMENTOS_VALIDOS.has(arredondamento), `ARREDONDAMENTO_INVALIDO: '${arredondamento}'`)

  const compNorm = competencia ? normalizarCompetencia(competencia) : null

  if (contratoComRecesso !== true) {
    return Object.freeze({
      competencia: compNorm,
      contratoComRecesso: false,
      baseCentavos,
      percentual: 0,
      arredondamento,
      reservaCentavos: 0,
      valorCentavos: 0,
      foraFaixaPix: false,
      bloquearPix: true,
      requerConferenciaDocente: false,
      abateAgosto: false,
      statusReserva: 'nao_aplicavel_contrato_legado',
      motivo: 'contrato_legado_sem_recesso',
    })
  }

  const reservaCentavos = arredondarCentavos((baseCentavos * percentual) / 100, arredondamento)
  const foraFaixaPix = valorForaFaixaPix(reservaCentavos)

  return Object.freeze({
    competencia: compNorm,
    contratoComRecesso: true,
    baseCentavos,
    percentual,
    arredondamento,
    reservaCentavos,
    valorCentavos: reservaCentavos,
    foraFaixaPix,
    bloquearPix: foraFaixaPix,
    requerConferenciaDocente: foraFaixaPix,
    abateAgosto: false,
    statusReserva: foraFaixaPix ? 'aguardando_conferencia_valor' : 'disponivel_opcional',
    motivo: foraFaixaPix ? 'valor_fora_faixa_pix' : 'reserva_julho_opcional',
  })
}

/**
 * Calcula a composição da mensalidade em centavos.
 *
 * Ordem obrigatória:
 * 1) Se `competencia` for julho (`-07`) e `contratoComRecessoJulho === true`, preserva recesso
 *    sem mensalidade regular, bloqueia Pix regular e calcula reserva opcional de julho.
 *    Contratos legados (`contratoComRecessoJulho === false`) calculam julho normalmente.
 * 2) Se `ajusteManualCentavos` estiver em branco (`null`/`undefined`/`''`), mantém `baseCentavos`.
 *    Caso informado, substitui `baseCentavos` (semântica `proposta27.mjs` / `private.valores_pix`).
 *    Se `deltaManualCentavos` for informado, soma-se à base antes do desconto (compatível com v6).
 * 3) Se `origemLegadoAmbigua === true`, `baseConfiavel === false` ou `renovacaoLiquida === true`,
 *    bloqueia desconto automático e Pix, exigindo conferência docente.
 * 4) Caso contrário, apura apenas o MAIOR benefício elegível (nunca soma programas nem reaplica
 *    sobre total líquido), com desempate `indicacao_comum > organizador_turma > irmaos`.
 * 5) Calcula `descontoCentavos` exclusivamente sobre `baseAjustadaCentavos` e `totalCentavos`
 *    SEM arredondar para o piso de 500 centavos.
 * 6) Se `totalCentavos` ficar fora de `500..1000000` centavos (`LIMITES_PIX_CENTAVOS`), bloqueia
 *    Pix e marca `statusCompetencia: 'aguardando_conferencia_valor'`.
 */
export function calcularComposicaoMensalidade({
  alunoId = null,
  baseCentavos,
  ajusteManualCentavos = null,
  deltaManualCentavos = 0,
  beneficiosElegiveis = {},
  arredondamento = CONFIG_INDICACOES_PADRAO.arredondamento,
  origemLegadoAmbigua = false,
  baseConfiavel = true,
  renovacaoLiquida = false,
  contratoComRecessoJulho = false,
  reservaJulhoPct = 20,
  pctPorIndicacao = CONFIG_INDICACOES_PADRAO.pctPorIndicacao,
  tetoIndicacaoPct = CONFIG_INDICACOES_PADRAO.tetoIndicacaoPct,
  competencia = null,
} = {}) {
  exigir(ARREDONDAMENTOS_VALIDOS.has(arredondamento), `ARREDONDAMENTO_INVALIDO: '${arredondamento}'`)
  exigir(Number.isSafeInteger(deltaManualCentavos), 'DELTA_AJUSTE_INVALIDO')

  const compNorm = competencia ? normalizarCompetencia(competencia) : null
  const baseValida = Number.isSafeInteger(baseCentavos) && baseCentavos > 0 && baseCentavos <= 99999999

  // Recesso de julho explícito para contratos com recesso
  if (compNorm && compNorm.endsWith('-07') && contratoComRecessoJulho === true) {
    const reserva = baseValida
      ? calcularReservaJulho({
        baseCentavos,
        percentual: reservaJulhoPct,
        arredondamento,
        contratoComRecesso: true,
        competencia: compNorm,
      })
      : null
    return Object.freeze({
      competencia: compNorm,
      baseCentavos: baseValida ? baseCentavos : null,
      ajusteManualCentavos: null,
      deltaManualCentavos,
      baseAjustadaCentavos: baseValida ? baseCentavos : null,
      programaAplicado: 'nenhum',
      percentualAplicado: 0,
      descontoAplicadoCentavos: 0,
      descontoCentavos: 0,
      totalCentavos: null,
      arredondamento,
      ordemAplicacao: 'ajuste_manual_antes_desconto',
      contratoComRecessoJulho: true,
      reservaJulhoPct,
      reservaJulhoOpcionalCentavos: reserva ? reserva.reservaCentavos : null,
      reservaJulhoForaFaixaPix: reserva ? reserva.foraFaixaPix : false,
      foraFaixaPix: false,
      bloquearPix: true,
      requerConferenciaDocente: false,
      origemLegadoAmbigua: Boolean(origemLegadoAmbigua),
      baseConfiavel: Boolean(baseConfiavel) && !renovacaoLiquida,
      renovacaoLiquida: Boolean(renovacaoLiquida),
      statusCompetencia: 'recesso_preservado',
      motivo: 'recesso_julho_contratual',
      candidatos: Object.freeze([]),
    })
  }

  // Base ausente com sinalização explícita de base não confiável encaminha para conferência
  if (!baseValida && (baseConfiavel === false || renovacaoLiquida === true)) {
    return Object.freeze({
      competencia: compNorm,
      baseCentavos: null,
      ajusteManualCentavos: null,
      deltaManualCentavos,
      baseAjustadaCentavos: null,
      programaAplicado: 'nenhum',
      percentualAplicado: 0,
      descontoAplicadoCentavos: 0,
      descontoCentavos: 0,
      totalCentavos: null,
      arredondamento,
      ordemAplicacao: 'ajuste_manual_antes_desconto',
      foraFaixaPix: false,
      bloquearPix: true,
      requerConferenciaDocente: true,
      origemLegadoAmbigua: Boolean(origemLegadoAmbigua),
      baseConfiavel: false,
      renovacaoLiquida: Boolean(renovacaoLiquida),
      statusCompetencia: origemLegadoAmbigua ? 'aguardando_conferencia_legado' : 'aguardando_conferencia_base',
      motivo: origemLegadoAmbigua
        ? 'legado_ambiguo_aguardando_conferencia'
        : renovacaoLiquida
          ? 'renovacao_liquida_aguardando_conferencia'
          : 'base_nao_confiavel_aguardando_conferencia',
      candidatos: Object.freeze([]),
    })
  }

  exigir(baseValida, 'BASE_INVALIDA')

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

  if (origemLegadoAmbigua === true || baseConfiavel === false || renovacaoLiquida === true) {
    const foraFaixa = valorForaFaixaPix(baseAjustadaCentavos)
    return Object.freeze({
      competencia: compNorm,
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
      foraFaixaPix: foraFaixa,
      bloquearPix: true,
      requerConferenciaDocente: true,
      origemLegadoAmbigua: Boolean(origemLegadoAmbigua),
      baseConfiavel: Boolean(baseConfiavel) && !renovacaoLiquida,
      renovacaoLiquida: Boolean(renovacaoLiquida),
      statusCompetencia: origemLegadoAmbigua ? 'aguardando_conferencia_legado' : 'aguardando_conferencia_base',
      motivo: origemLegadoAmbigua
        ? 'legado_ambiguo_aguardando_conferencia'
        : renovacaoLiquida
          ? 'renovacao_liquida_aguardando_conferencia'
          : 'base_nao_confiavel_aguardando_conferencia',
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

  const foraFaixaPix = valorForaFaixaPix(totalCentavos)

  return Object.freeze({
    competencia: compNorm,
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
    foraFaixaPix,
    bloquearPix: foraFaixaPix,
    requerConferenciaDocente: foraFaixaPix,
    origemLegadoAmbigua: false,
    baseConfiavel: true,
    renovacaoLiquida: false,
    statusCompetencia: foraFaixaPix ? 'aguardando_conferencia_valor' : 'calculada',
    motivo: foraFaixaPix
      ? 'valor_fora_faixa_pix'
      : vencedor.programa === 'nenhum'
        ? 'sem_beneficio_elegivel'
        : `maior_beneficio:${vencedor.programa}`,
    candidatos: Object.freeze(candidatos),
  })
}

/**
 * Avalia elegibilidade de uma indicação individual segundo:
 * - vencimento efetivo (pós fins de semana e feriados nacionais/estaduais/municipais),
 * - tolerância de 3 dias corridos a partir do dia seguinte ao vencimento efetivo
 *   (D+1 e D+2 em tolerância/elegível; D+3 atinge o corte e perde o benefício),
 * - perda confirmada no ciclo seguinte preserva perda mesmo se regularizar depois do corte,
 * - retomada no ciclo subsequente controlada por `reativarMensalidadeSubsequente` (default true)
 *   E exige **regularização provada** (sem estorno e sem pendência aberta).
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
  const pendenciaAberta = Boolean(indicado.pendenciaAberta)
  const dataPagamento = indicado.dataPagamento ? normalizarDataIso(indicado.dataPagamento) : null
  const dataRegularizacao = indicado.dataRegularizacao ? normalizarDataIso(indicado.dataRegularizacao) : null
  const dataPerda = indicado.dataPerda ? normalizarDataIso(indicado.dataPerda) : null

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
      motivo: (pago && !estornado) || indicado.regularizado === true || Boolean(dataRegularizacao)
        ? 'perda_confirmada_preservada_apos_regularizacao'
        : 'perda_confirmada_ciclo_seguinte',
    })
  }

  // Ciclo subsequente após perda confirmada: exige REGULARIZAÇÃO PROVADA (sem estorno e sem pendência aberta)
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
    const regularizacaoExplicita =
      indicado.regularizado === true ||
      indicado.regularizacaoProvada === true ||
      Boolean(dataRegularizacao)
    const pagamentoPosteriorValido =
      pago &&
      Boolean(dataPagamento) &&
      (!dataPerda || dataPagamento >= dataPerda)
    const regularizacaoProvada =
      !estornado &&
      !pendenciaAberta &&
      indicado.regularizado !== false &&
      (regularizacaoExplicita || pagamentoPosteriorValido)

    if (regularizacaoProvada) {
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
      status: 'perda_confirmada',
      perdaConfirmada: true,
      motivo: 'aguardando_regularizacao_provada',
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
 * Gera aviso estritamente anonimizado e neutro ao aluno.
 * - Deduplicação idempotente por chave canônica estável `(alunoId, comp, tipo, pctAnterior, pctNovo, cat)`
 *   SEM depender de `acaoKey` variável.
 * - Mensagem estritamente neutra: sem nomes, e-mails, IDs, contagens de terceiros, menção a
 *   inadimplência alheia nem deltas percentuais que exponham terceiros na comparação entre meses.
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
  void acaoKey // chave de dedupe intencionalmente independente de acaoKey variável

  const canon = JSON.stringify([alunoId.trim(), comp, tipoNorm, percentualAnterior, percentualNovo, cat])
  const avisoId = `aviso_ben_${sha256Hex(canon).slice(0, 16)}`

  let mensagem
  if (cat === 'conferencia_docente') {
    mensagem = `A composição da sua mensalidade de ${comp} está em conferência pelo professor. Consulte o extrato no portal.`
  } else if (cat === 'recesso_julho' || cat === 'recesso_preservado') {
    mensagem = `A competência ${comp} está registrada como recesso conforme contrato. Consulte o extrato no portal.`
  } else {
    mensagem = `A composição prevista da sua mensalidade de ${comp} foi atualizada. Consulte o extrato no portal.`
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
    evt.indicadoAlunoId ?? evt.alunoId ?? null,
    evt.dataEfetiva ?? evt.data ?? null,
    evt.competencia ?? null,
    evt.vencimentoNominal ?? null,
  ]))
}

function resolverBaseAluno(basesPorAluno, alunoId, baseConfiavelPorAluno, renovacaoLiquidaPorAluno) {
  const raw = basesPorAluno && typeof basesPorAluno === 'object' ? basesPorAluno[alunoId] : undefined
  let baseCentavos = undefined
  let baseConfiavel = baseConfiavelPorAluno?.[alunoId] !== false
  let renovacaoLiquida = renovacaoLiquidaPorAluno?.[alunoId] === true

  if (raw && typeof raw === 'object') {
    baseCentavos = raw.baseCentavos
    if (raw.baseConfiavel === false) baseConfiavel = false
    if (raw.renovacaoLiquida === true) renovacaoLiquida = true
  } else {
    baseCentavos = raw
  }
  return {baseCentavos, baseConfiavel, renovacaoLiquida}
}

/**
 * Reconcilia vínculos e eventos financeiros de forma pura, idempotente e determinística.
 * - Suporta eventos fora de ordem, reenvio de webhook, estorno, cancelamento, reativação,
 *   pagamento na fronteira, virada de mês/ano e emissão antecipada (5 dias).
 * - Exige 1ª mensalidade quitada + próxima competência para `indicacao_comum`.
 * - Verifica `turmaId`, matrícula ativa/paga e adimplência do organizador e indicados para `organizador_turma`.
 * - Exige regularização provada após perda confirmada, preservando o ciclo perdido.
 * - Trata `irmaos` como grafo não-direcionado simétrico (5% para 2; 10% para 3+).
 * - Aplica recesso de julho apenas a contratos em `contratosComRecessoJulho` (legados calculam normalmente).
 * - Respeita limites Pix (`500..1000000`), base confiável e bloqueio de renovação líquida.
 * - Nunca altera silenciosamente Pix já emitido com valor divergente: registra `divergenciasPix`.
 * - Gera aviso interno único e estritamente neutro por aluno + competência.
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
  baseConfiavelPorAluno = {},
  renovacaoLiquidaPorAluno = {},
  ajustesPorAluno = {},
  cobrancasEmitidas = [],
  percentuaisAnteriores = {},
  origemLegadoAmbiguaPorAluno = {},
  contratosComRecessoJulho = null,
  reservaJulhoPct = 20,
  matriculasPorAluno = {},
  statusFinanceiroPorAluno = {},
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

  // 2) Rejeição preventiva de vínculos inválidos (autoindicação, duplicidade inclusive A->B vs B->A em irmãos, dupla atribuição)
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
    const turmaKey = typeof v.turmaId === 'string' ? v.turmaId.trim() : ''

    let parKey
    if (v.tipo === 'irmaos') {
      const [aNorm, bNorm] = v.indicadorAlunoId < v.indicadoAlunoId
        ? [v.indicadorAlunoId, v.indicadoAlunoId]
        : [v.indicadoAlunoId, v.indicadorAlunoId]
      parKey = `irmaos|${aNorm}|${bNorm}|`
    } else {
      parKey = `${v.tipo}|${v.indicadorAlunoId}|${v.indicadoAlunoId}|${turmaKey}`
    }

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

    const stFinInd = verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, v.indicadoAlunoId)
    const vencNom = v.vencimentoNominal ? normalizarDataIso(v.vencimentoNominal) : null
    const dataPag = v.dataPagamento ? normalizarDataIso(v.dataPagamento) : null
    const pagoIni = Boolean(v.pago)
    const estornadoIni = Boolean(v.estornado)

    const primeiraCompExplicita = v.primeiraCompetenciaPaga
      ? normalizarCompetencia(v.primeiraCompetenciaPaga)
      : stFinInd?.primeiraCompetenciaPaga
        ? normalizarCompetencia(stFinInd.primeiraCompetenciaPaga)
        : null

    let primeiraPagaIni
    if (typeof v.primeiraMensalidadePaga === 'boolean') {
      primeiraPagaIni = v.primeiraMensalidadePaga
    } else if (Number.isInteger(v.mensalidadesPagas)) {
      primeiraPagaIni = v.mensalidadesPagas > 0
    } else if (typeof stFinInd?.primeiraMensalidadePaga === 'boolean') {
      primeiraPagaIni = stFinInd.primeiraMensalidadePaga
    } else if (Number.isInteger(stFinInd?.mensalidadesPagas)) {
      primeiraPagaIni = stFinInd.mensalidadesPagas > 0
    } else if (primeiraCompExplicita) {
      primeiraPagaIni = true
    } else {
      primeiraPagaIni = pagoIni && !estornadoIni
    }

    const primeiraCompIni = primeiraCompExplicita || (
      primeiraPagaIni
        ? (vencNom ? extrairCompetencia(vencNom) : (dataPag ? extrairCompetencia(dataPag) : null))
        : null
    )

    const regularizadoIni =
      v.regularizado === true ||
      v.regularizacaoProvada === true ||
      Boolean(v.dataRegularizacao) ||
      stFinInd?.regularizado === true ||
      stFinInd?.regularizacaoProvada === true ||
      Boolean(stFinInd?.dataRegularizacao)

    estadoVinculos.set(v.vinculoId, {
      vinculoId: v.vinculoId,
      tipo: v.tipo,
      indicadorAlunoId: v.indicadorAlunoId,
      indicadoAlunoId: v.indicadoAlunoId,
      turmaId: turmaKey || null,
      status: statusIni,
      competenciaInicial: v.competenciaInicial ? normalizarCompetencia(v.competenciaInicial) : comp,
      competenciaFinal: v.competenciaFinal ? normalizarCompetencia(v.competenciaFinal) : null,
      vencimentoNominal: vencNom,
      perdaConfirmadaCiclo: v.perdaConfirmadaCiclo ? normalizarCompetencia(v.perdaConfirmadaCiclo) : null,
      origemLegadoAmbigua: Boolean(v.origemLegadoAmbigua),
      pago: pagoIni,
      pagoExplicito: typeof v.pago === 'boolean',
      estornado: estornadoIni,
      cancelado: statusIni === 'cancelada' || statusIni === 'encerrada',
      encerrado: statusIni === 'encerrada',
      dataPagamento: dataPag,
      dataRegularizacao: v.dataRegularizacao
        ? normalizarDataIso(v.dataRegularizacao)
        : stFinInd?.dataRegularizacao
          ? normalizarDataIso(stFinInd.dataRegularizacao)
          : null,
      dataPerda: v.dataPerda ? normalizarDataIso(v.dataPerda) : null,
      regularizado: regularizadoIni,
      regularizadoExplicitoFalse: v.regularizado === false || stFinInd?.regularizado === false,
      pendenciaAberta: Boolean(v.pendenciaAberta || stFinInd?.pendenciaAberta),
      primeiraMensalidadePaga: primeiraPagaIni,
      primeiraMensalidadePagaHistorica: primeiraPagaIni && !(!v.primeiraMensalidadePaga && !v.mensalidadesPagas && !primeiraCompExplicita),
      primeiraCompetenciaPaga: primeiraCompIni,
      _pagamentosConfirmadosPorComp: new Set(primeiraCompIni ? [primeiraCompIni] : []),
      organizadorAtivo: v.organizadorAtivo,
      organizadorAdimplente: v.organizadorAdimplente,
      organizadorInadimplente: v.organizadorInadimplente,
      organizadorMatriculaPaga: v.organizadorMatriculaPaga,
      organizadorTurmaId: typeof v.organizadorTurmaId === 'string' ? v.organizadorTurmaId.trim() : null,
      organizadorNaTurma: v.organizadorNaTurma,
      indicadoTurmaId: typeof v.indicadoTurmaId === 'string' ? v.indicadoTurmaId.trim() : null,
      indicadoMatriculaAtiva: v.indicadoMatriculaAtiva,
      indicadoMatriculaPaga: v.indicadoMatriculaPaga,
      indicadoAdimplente: v.indicadoAdimplente,
      indicadorAtivo: v.indicadorAtivo,
      indicadorAdimplente: v.indicadorAdimplente,
      indicadorPago: v.indicadorPago,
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
  const alunosCancelados = new Set()
  const alunosInadimplentesEvento = new Set()

  for (const evt of eventosOrdenados) {
    const alvoAlunoId = evt.alunoId ?? evt.indicadoAlunoId ?? null

    // Eventos no nível do aluno (sem vinculoId) afetam também a elegibilidade do aluno em grafos de irmãos
    if (!evt.vinculoId && alvoAlunoId) {
      if (evt.tipo === 'CANCELADO') {
        alunosCancelados.add(alvoAlunoId)
      } else if (evt.tipo === 'REATIVADO') {
        alunosCancelados.delete(alvoAlunoId)
      } else if (evt.tipo === 'ESTORNO_CONFIRMADO') {
        alunosInadimplentesEvento.add(alvoAlunoId)
      } else if (evt.tipo === 'PAGAMENTO_CONFIRMADO' || evt.tipo === 'REGULARIZADO') {
        alunosInadimplentesEvento.delete(alvoAlunoId)
      }
    }

    const alvos = evt.vinculoId
      ? (estadoVinculos.has(evt.vinculoId) ? [estadoVinculos.get(evt.vinculoId)] : [])
      : (porIndicado.get(alvoAlunoId) || [])

    for (const est of alvos) {
      if (evt.vencimentoNominal) est.vencimentoNominal = normalizarDataIso(evt.vencimentoNominal)

      const compPagamento = evt.competencia
        ? normalizarCompetencia(evt.competencia)
        : est.vencimentoNominal
          ? extrairCompetencia(est.vencimentoNominal)
          : extrairCompetencia(evt.dataEfetiva)

      const compEvento = evt.competenciaIndicadorAfetada
        ? normalizarCompetencia(evt.competenciaIndicadorAfetada)
        : evt.competencia
          ? somarMesesCompetencia(normalizarCompetencia(evt.competencia), 1)
          : est.vencimentoNominal
            ? somarMesesCompetencia(extrairCompetencia(est.vencimentoNominal), 1)
            : somarMesesCompetencia(extrairCompetencia(evt.dataEfetiva), 1)

      if (evt.tipo === 'CANCELADO') {
        // Para eventos em nível de aluno sem vinculoId em irmãos, preserva arestas da família e marca aluno cancelado
        if (!evt.vinculoId && est.tipo === 'irmaos') {
          alunosCancelados.add(est.indicadoAlunoId)
        } else {
          est.cancelado = true
          est.status = 'cancelada'
          const compCancel = evt.competenciaIndicadorAfetada
            ? normalizarCompetencia(evt.competenciaIndicadorAfetada)
            : somarMesesCompetencia(extrairCompetencia(evt.dataEfetiva), 1)
          est.competenciaFinal = est.competenciaFinal && est.competenciaFinal < compCancel ? est.competenciaFinal : compCancel
          est.motivo = 'cancelado'
        }
      } else if (evt.tipo === 'REATIVADO') {
        est.cancelado = false
        est.encerrado = false
        est.estornado = false
        est.competenciaFinal = null
        est.status = est.perdaConfirmadaCiclo ? 'perda_confirmada' : 'ativa'
        est.motivo = 'reativado'
        if (evt.regularizado === true) {
          est.regularizado = true
          est.pendenciaAberta = false
          est.dataRegularizacao = evt.dataEfetiva
        }
      } else if (evt.tipo === 'COBRANCA_EMITIDA') {
        if (est.vencimentoNominal) {
          const vEf = calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario)
          est.emissaoPrevista = adicionarDiasCorridos(vEf.vencimentoEfetivo, -CONFIG_INDICACOES_PADRAO.diasEmissaoAntecipada)
        }
      } else if (evt.tipo === 'PAGAMENTO_CONFIRMADO' || evt.tipo === 'REGULARIZADO') {
        if (est.cancelado) continue
        est.pago = true
        est.pagoExplicito = true
        est.estornado = false
        est.pendenciaAberta = false
        est.regularizadoExplicitoFalse = false
        est.dataPagamento = evt.dataEfetiva
        est._pagamentosConfirmadosPorComp.add(compPagamento)
        est.primeiraMensalidadePaga = true
        if (!est.primeiraCompetenciaPaga || compPagamento < est.primeiraCompetenciaPaga) {
          est.primeiraCompetenciaPaga = compPagamento
        }

        if (evt.tipo === 'REGULARIZADO' || est.perdaConfirmadaCiclo) {
          est.regularizado = true
          est.dataRegularizacao = evt.dataEfetiva
        }

        if (est.vencimentoNominal) {
          const atr = diferencaDiasCorridos(
            calcularVencimentoEfetivo(est.vencimentoNominal, cal, contextoCalendario).vencimentoEfetivo,
            evt.dataEfetiva,
          )
          if (atr >= toleranciaDias) {
            est.perdaConfirmadaCiclo = est.perdaConfirmadaCiclo || compEvento
            est.regularizado = true
            est.dataRegularizacao = evt.dataEfetiva
            est.status = 'perda_confirmada'
            est.motivo = 'regularizado_apos_corte'
          } else if (est.perdaConfirmadaCiclo && compEvento <= est.perdaConfirmadaCiclo) {
            est.regularizado = true
            est.dataRegularizacao = evt.dataEfetiva
            est.status = 'perda_confirmada'
            est.motivo = 'perda_confirmada_preservada'
          } else {
            est.status = 'ativa'
            est.motivo = 'regularizado'
          }
        } else if (est.perdaConfirmadaCiclo && comp <= est.perdaConfirmadaCiclo) {
          est.status = 'perda_confirmada'
          est.motivo = 'perda_confirmada_preservada'
        } else {
          est.status = 'ativa'
          est.motivo = 'regularizado'
        }
      } else if (evt.tipo === 'ESTORNO_CONFIRMADO') {
        if (est.cancelado) continue
        est.pago = false
        est.estornado = true
        est.regularizado = false
        est.pendenciaAberta = true
        est.dataPerda = evt.dataEfetiva
        est._pagamentosConfirmadosPorComp.delete(compPagamento)
        if (!est.primeiraMensalidadePagaHistorica) {
          if (est._pagamentosConfirmadosPorComp.size === 0) {
            est.primeiraMensalidadePaga = false
            est.primeiraCompetenciaPaga = null
          } else {
            est.primeiraCompetenciaPaga = [...est._pagamentosConfirmadosPorComp].sort()[0]
          }
        }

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
            est.perdaConfirmadaCiclo = est.perdaConfirmadaCiclo || compEvento
            est.regularizado = false
            est.pendenciaAberta = true
            est.dataPerda = evt.dataEfetiva
            est.status = 'perda_confirmada'
            est.motivo = 'atraso_atingiu_corte_tolerancia'
          } else if (atr > 0) {
            est.status = 'em_tolerancia'
            est.motivo = 'em_tolerancia'
          }
        } else {
          est.perdaConfirmadaCiclo = est.perdaConfirmadaCiclo || compEvento
          est.regularizado = false
          est.pendenciaAberta = true
          est.dataPerda = evt.dataEfetiva
          est.status = 'perda_confirmada'
          est.motivo = 'atraso_atingiu_corte_tolerancia'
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

  const garantirBucket = alunoId => {
    let bucket = porIndicador.get(alunoId)
    if (!bucket) {
      bucket = {
        indicadosPagos: new Set(),
        organizadosPorTurma: new Map(),
        irmaosVinculados: new Set(),
      }
      porIndicador.set(alunoId, bucket)
    }
    return bucket
  }

  // Coleta arestas ativas de irmãos para avaliação simétrica por componente conexa
  const arestasIrmaosAtivas = []
  const statusPorIrmaoIndicado = new Map()

  const avaliarPagamentoVinculo = est => {
    let elegivel = false
    let motivo = est.motivo
    let statusFinal = est.status
    let emissaoPrevista = est.emissaoPrevista
    let vencimentoEfetivo = null

    if (est.cancelado) {
      return {elegivel: false, motivo: 'indicado_cancelado', status: 'cancelada', emissaoPrevista, vencimentoEfetivo}
    }

    if (est.vencimentoNominal) {
      const av = avaliarElegibilidadeIndicacao({
        indicado: {
          pago: est.pago,
          estornado: est.estornado,
          cancelado: est.cancelado,
          ativo: true,
          dataPagamento: est.dataPagamento,
          dataRegularizacao: est.dataRegularizacao,
          dataPerda: est.dataPerda,
          regularizado: est.regularizadoExplicitoFalse ? false : est.regularizado,
          pendenciaAberta: est.pendenciaAberta,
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
      statusFinal = av.status
      emissaoPrevista = av.dataEmissaoPrevista
      vencimentoEfetivo = av.vencimentoEfetivo
    } else if (est.perdaConfirmadaCiclo && comp === est.perdaConfirmadaCiclo) {
      elegivel = false
      statusFinal = 'perda_confirmada'
      motivo = (est.pago && !est.estornado) || est.regularizado
        ? 'perda_confirmada_preservada_apos_regularizacao'
        : 'perda_confirmada_ciclo_seguinte'
    } else if (est.perdaConfirmadaCiclo && comp > est.perdaConfirmadaCiclo) {
      if (!reativarMensalidadeSubsequente) {
        elegivel = false
        statusFinal = 'perda_confirmada'
        motivo = 'reativacao_subsequente_desabilitada'
      } else {
        const regExplicita = est.regularizado || Boolean(est.dataRegularizacao)
        const pagPosterior = est.pago && Boolean(est.dataPagamento) && (!est.dataPerda || est.dataPagamento >= est.dataPerda)
        const regProvada = !est.estornado && !est.pendenciaAberta && !est.regularizadoExplicitoFalse && (regExplicita || pagPosterior)
        elegivel = regProvada
        statusFinal = elegivel ? 'reativada_subsequente' : 'perda_confirmada'
        motivo = elegivel ? 'reativada_ciclo_subsequente' : 'aguardando_regularizacao_provada'
      }
    } else {
      elegivel = est.pago && !est.estornado && !est.pendenciaAberta
      statusFinal = elegivel ? 'ativa' : est.status
      motivo = elegivel ? 'pago_em_dia' : 'aguardando_pagamento'
    }

    return {elegivel, motivo, status: statusFinal, emissaoPrevista, vencimentoEfetivo}
  }

  for (const est of estadoVinculos.values()) {
    if (est.origemLegadoAmbigua) {
      legadoAmbiguo.add(est.indicadorAlunoId)
      if (est.tipo === 'irmaos') legadoAmbiguo.add(est.indicadoAlunoId)
    }
    if (comp < est.competenciaInicial) continue
    if (est.competenciaFinal && comp >= est.competenciaFinal) continue

    if (est.tipo === 'irmaos') {
      if (!est.cancelado && !est.encerrado) {
        arestasIrmaosAtivas.push(est)
        const avIrmao = avaliarPagamentoVinculo(est)
        const atual = statusPorIrmaoIndicado.get(est.indicadoAlunoId)
        if (!atual || !avIrmao.elegivel) {
          statusPorIrmaoIndicado.set(est.indicadoAlunoId, {est, av: avIrmao})
        }
      } else {
        avaliacoes.push(Object.freeze({
          vinculoId: est.vinculoId,
          tipo: est.tipo,
          indicadorAlunoId: est.indicadorAlunoId,
          indicadoAlunoId: est.indicadoAlunoId,
          turmaId: est.turmaId,
          elegivel: false,
          status: est.status,
          motivo: 'indicado_cancelado',
          vencimentoEfetivo: null,
          emissaoPrevista: est.emissaoPrevista,
          perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
        }))
      }
      continue
    }

    let elegivel = false
    let motivo = est.motivo
    let statusAvaliado = est.status
    let emissaoPrevista = est.emissaoPrevista
    let vencimentoEfetivo = null

    if (est.tipo === 'indicacao_comum') {
      const matInd = verificarMatriculaGeralAtiva(matriculasPorAluno, est.indicadoAlunoId)
      const stFinInd = verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, est.indicadoAlunoId)

      if (est.cancelado || stFinInd?.cancelado === true || stFinInd?.ativo === false || alunosCancelados.has(est.indicadoAlunoId)) {
        elegivel = false
        statusAvaliado = 'cancelada'
        motivo = 'indicado_cancelado'
      } else if (!matInd.ok) {
        elegivel = false
        motivo = matInd.motivo
      } else if (!est.primeiraMensalidadePaga) {
        // Fix #2: zero mensalidades pagas -> nunca concede 10%
        elegivel = false
        motivo = 'aguardando_primeira_mensalidade'
        if (est.vencimentoNominal) {
          const avTemp = avaliarPagamentoVinculo(est)
          emissaoPrevista = avTemp.emissaoPrevista
          vencimentoEfetivo = avTemp.vencimentoEfetivo
          statusAvaliado = avTemp.status
        }
      } else if (est.primeiraCompetenciaPaga && comp <= est.primeiraCompetenciaPaga) {
        // Fix #2: aplica somente a partir da próxima competência após a 1ª mensalidade quitada
        elegivel = false
        motivo = 'beneficio_valido_proxima_competencia'
      } else {
        const av = avaliarPagamentoVinculo(est)
        elegivel = av.elegivel
        motivo = av.motivo
        statusAvaliado = av.status
        emissaoPrevista = av.emissaoPrevista
        vencimentoEfetivo = av.vencimentoEfetivo
      }
    } else if (est.tipo === 'organizador_turma') {
      // Fix #2: verificar turma, matrícula ativa/paga e adimplência do organizador E dos indicados
      const stFinOrg = verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, est.indicadorAlunoId)
      const stFinInd = verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, est.indicadoAlunoId)
      const matOrg = verificarMatriculaNaTurma(matriculasPorAluno, est.indicadorAlunoId, est.turmaId, 'organizador')
      const matInd = verificarMatriculaNaTurma(matriculasPorAluno, est.indicadoAlunoId, est.turmaId, 'indicado')

      const orgForaTurma =
        est.organizadorNaTurma === false ||
        (est.organizadorTurmaId && est.organizadorTurmaId !== est.turmaId) ||
        (!matOrg.ok && matOrg.motivo === 'organizador_fora_da_turma')

      const orgInativoOuInadimplente =
        est.organizadorAtivo === false ||
        est.organizadorAdimplente === false ||
        est.organizadorInadimplente === true ||
        est.organizadorMatriculaPaga === false ||
        alunosCancelados.has(est.indicadorAlunoId) ||
        alunosInadimplentesEvento.has(est.indicadorAlunoId) ||
        stFinOrg?.ativo === false ||
        stFinOrg?.cancelado === true ||
        stFinOrg?.adimplente === false ||
        stFinOrg?.inadimplente === true ||
        stFinOrg?.pendenciaAberta === true ||
        stFinOrg?.estornado === true ||
        stFinOrg?.pago === false ||
        (!matOrg.ok && matOrg.motivo !== 'organizador_fora_da_turma')

      const indForaTurma =
        (est.indicadoTurmaId && est.indicadoTurmaId !== est.turmaId) ||
        (!matInd.ok && matInd.motivo === 'indicado_fora_da_turma')

      const indInativoOuInadimplente =
        est.indicadoMatriculaAtiva === false ||
        est.indicadoMatriculaPaga === false ||
        est.indicadoAdimplente === false ||
        alunosCancelados.has(est.indicadoAlunoId) ||
        stFinInd?.ativo === false ||
        stFinInd?.cancelado === true ||
        stFinInd?.adimplente === false ||
        stFinInd?.inadimplente === true ||
        stFinInd?.pendenciaAberta === true ||
        (!matInd.ok && matInd.motivo !== 'indicado_fora_da_turma')

      if (!est.turmaId) {
        elegivel = false
        motivo = 'turma_obrigatoria'
      } else if (orgForaTurma) {
        elegivel = false
        motivo = 'organizador_fora_da_turma'
      } else if (orgInativoOuInadimplente) {
        elegivel = false
        motivo = matOrg.motivo || 'organizador_inadimplente_ou_inativo'
      } else if (est.cancelado) {
        elegivel = false
        statusAvaliado = 'cancelada'
        motivo = 'indicado_cancelado'
      } else if (indForaTurma) {
        elegivel = false
        motivo = 'indicado_fora_da_turma'
      } else if (indInativoOuInadimplente) {
        elegivel = false
        motivo = matInd.motivo || 'indicado_inadimplente_ou_inativo'
      } else if (!est.primeiraMensalidadePaga && !matInd.encontrada && stFinInd?.adimplente !== true && stFinInd?.pago !== true) {
        elegivel = false
        motivo = 'aguardando_primeira_mensalidade'
      } else if (est.vencimentoNominal || est.perdaConfirmadaCiclo || est.pagoExplicito) {
        const av = avaliarPagamentoVinculo(est)
        elegivel = av.elegivel
        motivo = av.motivo
        statusAvaliado = av.status
        emissaoPrevista = av.emissaoPrevista
        vencimentoEfetivo = av.vencimentoEfetivo
      } else {
        elegivel = true
        statusAvaliado = 'ativa'
        motivo = 'organizador_e_indicado_em_dia_na_turma'
      }
    }

    avaliacoes.push(Object.freeze({
      vinculoId: est.vinculoId,
      tipo: est.tipo,
      indicadorAlunoId: est.indicadorAlunoId,
      indicadoAlunoId: est.indicadoAlunoId,
      turmaId: est.turmaId,
      elegivel,
      status: statusAvaliado,
      motivo,
      vencimentoEfetivo,
      emissaoPrevista,
      perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
    }))

    const bucket = garantirBucket(est.indicadorAlunoId)
    if (elegivel) {
      if (est.tipo === 'indicacao_comum') {
        bucket.indicadosPagos.add(est.indicadoAlunoId)
      } else if (est.tipo === 'organizador_turma' && est.turmaId) {
        const setTurma = bucket.organizadosPorTurma.get(est.turmaId) || new Set()
        setTurma.add(est.indicadoAlunoId)
        bucket.organizadosPorTurma.set(est.turmaId, setTurma)
      }
    }
  }

  // 4b) Resolução simétrica de irmãos via componentes conexas (grafo não-direcionado)
  if (arestasIrmaosAtivas.length > 0) {
    const adjIrmaos = new Map()
    const indicadorFlagsPorAluno = new Map()

    for (const est of arestasIrmaosAtivas) {
      if (!adjIrmaos.has(est.indicadorAlunoId)) adjIrmaos.set(est.indicadorAlunoId, new Set())
      if (!adjIrmaos.has(est.indicadoAlunoId)) adjIrmaos.set(est.indicadoAlunoId, new Set())
      adjIrmaos.get(est.indicadorAlunoId).add(est.indicadoAlunoId)
      adjIrmaos.get(est.indicadoAlunoId).add(est.indicadorAlunoId)

      if (est.indicadorAtivo === false || est.indicadorAdimplente === false || est.indicadorPago === false) {
        indicadorFlagsPorAluno.set(est.indicadorAlunoId, false)
      }
    }

    const isIrmaoElegivel = alunoId => {
      if (alunosCancelados.has(alunoId) || alunosInadimplentesEvento.has(alunoId)) return false
      if (indicadorFlagsPorAluno.get(alunoId) === false) return false

      const mat = verificarMatriculaGeralAtiva(matriculasPorAluno, alunoId)
      if (!mat.ok) return false

      const stFin = verificarStatusFinanceiroAluno(statusFinanceiroPorAluno, alunoId)
      if (stFin) {
        if (
          stFin.ativo === false ||
          stFin.cancelado === true ||
          stFin.adimplente === false ||
          stFin.inadimplente === true ||
          stFin.estornado === true ||
          stFin.pendenciaAberta === true ||
          stFin.pago === false
        ) {
          return false
        }
      }

      const regIndicado = statusPorIrmaoIndicado.get(alunoId)
      if (regIndicado) {
        const {est, av} = regIndicado
        // Se statusFinanceiro ou matrícula provam adimplência e o vínculo não tinha pago=false explícito nem perda, permite
        const provadoExterno =
          (stFin && (stFin.adimplente === true || stFin.pago === true)) ||
          (mat.informada && mat.ok && mat.paga)
        if (!av.elegivel && !(provadoExterno && !est.pagoExplicito && !est.perdaConfirmadaCiclo && !est.estornado)) {
          return false
        }
      }

      return true
    }

    const visitados = new Set()
    const irmaoElegivelMap = new Map()
    for (const node of adjIrmaos.keys()) {
      if (visitados.has(node)) continue
      const componente = []
      const fila = [node]
      visitados.add(node)
      while (fila.length > 0) {
        const atual = fila.shift()
        componente.push(atual)
        for (const viz of adjIrmaos.get(atual)) {
          if (!visitados.has(viz)) {
            visitados.add(viz)
            fila.push(viz)
          }
        }
      }

      const elegiveis = componente.filter(id => {
        const ok = isIrmaoElegivel(id)
        irmaoElegivelMap.set(id, ok)
        return ok
      })

      for (const membro of componente) {
        const bucket = garantirBucket(membro)
        if (irmaoElegivelMap.get(membro)) {
          for (const outro of elegiveis) {
            if (outro !== membro) bucket.irmaosVinculados.add(outro)
          }
        }
      }
    }

    for (const est of arestasIrmaosAtivas) {
      const okA = Boolean(irmaoElegivelMap.get(est.indicadorAlunoId))
      const okB = Boolean(irmaoElegivelMap.get(est.indicadoAlunoId))
      const regInd = statusPorIrmaoIndicado.get(est.indicadoAlunoId)
      avaliacoes.push(Object.freeze({
        vinculoId: est.vinculoId,
        tipo: est.tipo,
        indicadorAlunoId: est.indicadorAlunoId,
        indicadoAlunoId: est.indicadoAlunoId,
        turmaId: est.turmaId,
        elegivel: okA && okB,
        status: okA && okB ? 'ativa' : 'inativa_parcial',
        motivo: okA && okB
          ? 'irmaos_simetrico_ativo'
          : !okA && !okB
            ? 'irmaos_inelegiveis'
            : !okA
              ? 'irmao_indicador_inelegivel'
              : regInd?.av?.motivo || 'irmao_indicado_inelegivel',
        vencimentoEfetivo: regInd?.av?.vencimentoEfetivo ?? null,
        emissaoPrevista: regInd?.av?.emissaoPrevista ?? est.emissaoPrevista,
        perdaConfirmadaCiclo: est.perdaConfirmadaCiclo,
      }))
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

  // 6) Consolida composição por aluno, divergências Pix e avisos anonimizados únicos
  const alunosSet = new Set([
    ...porIndicador.keys(),
    ...Object.keys(basesPorAluno),
    ...Object.keys(baseConfiavelPorAluno),
    ...Object.keys(renovacaoLiquidaPorAluno),
    ...pixPorAluno.keys(),
    ...legadoAmbiguo,
  ])

  const resultadosPorAluno = {}
  const divergenciasPix = []
  const avisosMap = new Map()
  const isJulho = comp.endsWith('-07')

  for (const alunoId of [...alunosSet].sort()) {
    const bucket = porIndicador.get(alunoId) || {
      indicadosPagos: new Set(),
      organizadosPorTurma: new Map(),
      irmaosVinculados: new Set(),
    }
    const {baseCentavos, baseConfiavel, renovacaoLiquida} = resolverBaseAluno(
      basesPorAluno,
      alunoId,
      baseConfiavelPorAluno,
      renovacaoLiquidaPorAluno,
    )
    const pix = pixPorAluno.get(alunoId) || null
    const pctAnterior = percentuaisAnteriores[alunoId] ?? 0
    const ehLegadoAmbiguo = legadoAmbiguo.has(alunoId)
    const alunoTemRecessoJulho = isJulho && temRecessoJulhoNoContrato(contratosComRecessoJulho, alunoId)

    let composicao = null
    if (alunoTemRecessoJulho) {
      const temBaseValida = Number.isSafeInteger(baseCentavos) && baseCentavos > 0
      const reserva = temBaseValida
        ? calcularReservaJulho({
          baseCentavos,
          percentual: reservaJulhoPct,
          arredondamento,
          contratoComRecesso: true,
          competencia: comp,
        })
        : null
      composicao = Object.freeze({
        competencia: comp,
        baseCentavos: temBaseValida ? baseCentavos : null,
        statusCompetencia: 'recesso_preservado',
        contratoComRecessoJulho: true,
        bloquearPix: true,
        foraFaixaPix: false,
        requerConferenciaDocente: false,
        programaAplicado: 'nenhum',
        percentualAplicado: 0,
        descontoAplicadoCentavos: 0,
        descontoCentavos: 0,
        totalCentavos: null,
        reservaJulhoPct,
        reservaJulhoOpcionalCentavos: reserva ? reserva.reservaCentavos : null,
        reservaJulhoForaFaixaPix: reserva ? reserva.foraFaixaPix : false,
        reservaJulhoBloquearPix: reserva ? reserva.bloquearPix : true,
        motivo: 'recesso_julho_contratual',
      })
    } else if (
      (Number.isSafeInteger(baseCentavos) && baseCentavos > 0) ||
      baseConfiavel === false ||
      renovacaoLiquida === true
    ) {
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
        baseConfiavel,
        renovacaoLiquida,
        contratoComRecessoJulho: false,
        reservaJulhoPct,
        competencia: comp,
      })
    }

    let divergenciaPix = false
    if (pix && composicao) {
      const pixRegularEmRecesso = composicao.statusCompetencia === 'recesso_preservado' && pix.tipo !== 'reserva_julho'
      const valorDivergente = composicao.totalCentavos !== null && pix.valorCentavos !== composicao.totalCentavos
      if (pixRegularEmRecesso || valorDivergente) {
        divergenciaPix = true
        divergenciasPix.push(Object.freeze({
          alunoId,
          competencia: comp,
          cobrancaId: pix.cobrancaId ?? null,
          pixEmitidoCentavos: pix.valorCentavos,
          totalCalculadoCentavos: composicao.totalCentavos,
          diferencaCentavos: composicao.totalCentavos !== null ? composicao.totalCentavos - pix.valorCentavos : -pix.valorCentavos,
          status: 'requer_conferencia_docente',
          pixAlterado: false,
          motivo: pixRegularEmRecesso ? 'pix_regular_emitido_em_recesso' : 'valor_divergente',
        }))
      }
    }

    const pctNovo = composicao ? composicao.percentualAplicado : 0
    const requerConfBaseOuValor = Boolean(
      ehLegadoAmbiguo ||
      !baseConfiavel ||
      renovacaoLiquida ||
      composicao?.foraFaixaPix,
    )

    // Deduplicado: no máximo UM aviso interno neutro por aluno + competência
    const chaveAvisoUnico = `${alunoId}|${comp}`
    if (!avisosMap.has(chaveAvisoUnico)) {
      if (requerConfBaseOuValor) {
        avisosMap.set(chaveAvisoUnico, gerarAvisoAnonimizado({
          alunoId,
          competencia: comp,
          tipo: 'conferencia_docente',
          percentualAnterior: pctAnterior,
          percentualNovo: pctNovo,
          motivoCategoria: 'conferencia_docente',
        }))
      } else if (!alunoTemRecessoJulho && pctNovo !== pctAnterior) {
        const cat = pctNovo < pctAnterior
          ? (pctNovo === 0 ? 'beneficio_encerrado' : 'ciclo_beneficio_indisponivel')
          : 'ciclo_beneficio_reativado'
        avisosMap.set(chaveAvisoUnico, gerarAvisoAnonimizado({
          alunoId,
          competencia: comp,
          tipo: cat === 'ciclo_beneficio_reativado' ? 'beneficio_reativado_ciclo' : 'alteracao_elegibilidade',
          percentualAnterior: pctAnterior,
          percentualNovo: pctNovo,
          motivoCategoria: cat,
        }))
      }
    }

    const bloquearPix = Boolean(
      composicao?.bloquearPix ||
      ehLegadoAmbiguo ||
      !baseConfiavel ||
      renovacaoLiquida ||
      divergenciaPix,
    )
    const requerConferenciaDocente = Boolean(
      ehLegadoAmbiguo ||
      !baseConfiavel ||
      renovacaoLiquida ||
      divergenciaPix ||
      composicao?.requerConferenciaDocente,
    )

    resultadosPorAluno[alunoId] = Object.freeze({
      alunoId,
      competencia: comp,
      indicadosElegiveisCount: bucket.indicadosPagos.size,
      organizadorTurmaCounts: Object.fromEntries([...bucket.organizadosPorTurma.entries()].map(([t, s]) => [t, s.size])),
      irmaosElegiveisCount: bucket.irmaosVinculados.size,
      composicao,
      pixEmitidoCentavos: pix ? pix.valorCentavos : null,
      divergenciaPix,
      bloquearPix,
      requerConferenciaDocente,
    })
  }

  return Object.freeze({
    competencia: comp,
    referenciaData: refData,
    avaliacoes: Object.freeze(avaliacoes),
    resultadosPorAluno: Object.freeze(resultadosPorAluno),
    divergenciasPix: Object.freeze(divergenciasPix),
    avisos: Object.freeze([...avisosMap.values()]),
    vinculosRejeitados: Object.freeze(vinculosRejeitados),
    eventosDuplicadosIgnorados: Object.freeze(eventosDuplicadosIgnorados),
    conflitosIdempotencia: Object.freeze(conflitosIdempotencia),
    historicoEventos: Object.freeze(historicoEventos),
  })
}
