/**
 * Calendário comercial v6 (zero dependências, puro, determinístico em UTC para datas civis).
 *
 * Regras comerciais ratificadas:
 * - Feriados configuráveis em três escopos: nacional, estadual e municipal.
 * - Vencimentos em sábados, domingos ou feriados são prorrogados para o próximo dia útil (vencimentoEfetivo).
 * - O atraso começa no dia seguinte ao vencimentoEfetivo, contado em dias corridos.
 * - A prorrogação NÃO altera o dia de referência original das mensalidades seguintes.
 * - Ciclo mensal individual sem cobrança proporcional por início no meio do mês (ex.: 14/03 → 14/04).
 * - Meses curtos usam o último dia do mês e retomam o dia original no mês seguinte (ex.: 31/01 → 28/02 → 31/03).
 * - Emissão antecipada de 5 dias preservada.
 * - Suspensão de acesso no 3º dia de atraso a partir do vencimentoEfetivo.
 * - Mesma regra de prorrogação aplicada às cobranças de reserva de vaga.
 */

const REGEX_DATA_ISO = /^(\d{4})-(\d{2})-(\d{2})$/
const ESCOPOS_VALIDOS = new Set(['nacional', 'estadual', 'municipal'])
const MS_POR_DIA = 86_400_000

function parsearDataIso(dataIso) {
  if (typeof dataIso !== 'string') {
    throw new Error(`DATA_INVALIDA: esperado string YYYY-MM-DD, recebido ${typeof dataIso}`)
  }
  const m = REGEX_DATA_ISO.exec(dataIso)
  if (!m) {
    throw new Error(`DATA_INVALIDA: formato esperado YYYY-MM-DD, recebido '${dataIso}'`)
  }
  const ano = Number(m[1])
  const mes = Number(m[2])
  const dia = Number(m[3])
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) {
    throw new Error(`DATA_INVALIDA: data fora do intervalo civil '${dataIso}'`)
  }
  const utc = Date.UTC(ano, mes - 1, dia)
  const d = new Date(utc)
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() + 1 !== mes || d.getUTCDate() !== dia) {
    throw new Error(`DATA_INVALIDA: data inexistente no calendário '${dataIso}'`)
  }
  return {ano, mes, dia, utc}
}

function formatarUtcParaIso(utcMs) {
  const d = new Date(utcMs)
  const ano = String(d.getUTCFullYear()).padStart(4, '0')
  const mes = String(d.getUTCMonth() + 1).padStart(2, '0')
  const dia = String(d.getUTCDate()).padStart(2, '0')
  return `${ano}-${mes}-${dia}`
}

export function normalizarDataIso(dataIso) {
  parsearDataIso(dataIso)
  return dataIso
}

export function ultimoDiaDoMes(ano, mes) {
  if (!Number.isInteger(ano) || ano < 1 || ano > 9999) {
    throw new Error(`ANO_INVALIDO: '${ano}'`)
  }
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) {
    throw new Error(`MES_INVALIDO: '${mes}'`)
  }
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate()
}

export function adicionarDiasCorridos(dataIso, dias) {
  if (!Number.isInteger(dias)) {
    throw new Error(`DIAS_INVALIDO: esperado inteiro, recebido '${dias}'`)
  }
  const {utc} = parsearDataIso(dataIso)
  return formatarUtcParaIso(utc + dias * MS_POR_DIA)
}

export function diferencaDiasCorridos(dataInicioIso, dataFimIso) {
  const ini = parsearDataIso(dataInicioIso)
  const fim = parsearDataIso(dataFimIso)
  return Math.round((fim.utc - ini.utc) / MS_POR_DIA)
}

/** 0 = domingo, 1 = segunda, ..., 6 = sábado */
export function diaDaSemana(dataIso) {
  const {utc} = parsearDataIso(dataIso)
  return new Date(utc).getUTCDay()
}

export function ehFimDeSemana(dataIso) {
  const ds = diaDaSemana(dataIso)
  return ds === 0 || ds === 6
}

/** Cálculo da Páscoa (algoritmo gregoriano anônimo) para feriados nacionais móveis. */
function calcularPascoa(ano) {
  const a = ano % 19
  const b = Math.floor(ano / 100)
  const c = ano % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return formatarUtcParaIso(Date.UTC(ano, mes - 1, dia))
}

/**
 * Preset opcional de feriados nacionais brasileiros oficiais para uso em testes/configuração inicial.
 * Feriados estaduais, municipais e pontos facultativos devem ser configurados explicitamente.
 */
export function gerarFeriadosNacionaisBR(ano) {
  if (!Number.isInteger(ano) || ano < 1900 || ano > 2999) {
    throw new Error(`ANO_INVALIDO: '${ano}'`)
  }
  const pascoa = calcularPascoa(ano)
  const sextaSanta = adicionarDiasCorridos(pascoa, -2)
  const mmdd = (m, d) => `${ano}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return [
    {data: mmdd(1, 1), nome: 'Confraternização Universal', escopo: 'nacional'},
    {data: sextaSanta, nome: 'Paixão de Cristo', escopo: 'nacional'},
    {data: mmdd(4, 21), nome: 'Tiradentes', escopo: 'nacional'},
    {data: mmdd(5, 1), nome: 'Dia do Trabalho', escopo: 'nacional'},
    {data: mmdd(9, 7), nome: 'Independência do Brasil', escopo: 'nacional'},
    {data: mmdd(10, 12), nome: 'Nossa Senhora Aparecida', escopo: 'nacional'},
    {data: mmdd(11, 2), nome: 'Finados', escopo: 'nacional'},
    {data: mmdd(11, 15), nome: 'Proclamação da República', escopo: 'nacional'},
    {data: mmdd(11, 20), nome: 'Dia Nacional de Zumbi e da Consciência Negra', escopo: 'nacional'},
    {data: mmdd(12, 25), nome: 'Natal', escopo: 'nacional'},
  ]
}

function normalizarFeriado(item, escopoPadrao = 'nacional') {
  if (!item || typeof item !== 'object') {
    throw new Error('FERIADO_INVALIDO: registro deve ser um objeto')
  }
  const data = normalizarDataIso(item.data)
  const escopo = item.escopo ?? escopoPadrao
  if (!ESCOPOS_VALIDOS.has(escopo)) {
    throw new Error(`ESCOPO_FERIADO_INVALIDO: '${escopo}'. Use nacional, estadual ou municipal.`)
  }
  const nome = typeof item.nome === 'string' && item.nome.trim() ? item.nome.trim() : `Feriado (${escopo})`
  const uf = typeof item.uf === 'string' && item.uf.trim() ? item.uf.trim().toUpperCase() : null
  const municipio = typeof item.municipio === 'string' && item.municipio.trim() ? item.municipio.trim() : null
  return {data, nome, escopo, uf, municipio}
}

/**
 * Calendário configurável de feriados nacionais, estaduais e municipais.
 */
export class CalendarioFeriados {
  constructor({
    nacionais = [],
    estaduais = [],
    municipais = [],
    feriados = [],
    uf = null,
    municipio = null,
    anosPresetNacionais = undefined,
    autoCarregarNacionais = undefined,
    anosCarregadosNacionais = [],
  } = {}) {
    this.uf = typeof uf === 'string' && uf.trim() ? uf.trim().toUpperCase() : null
    this.municipio = typeof municipio === 'string' && municipio.trim() ? municipio.trim() : null
    /** @type {Map<string, Array<{data:string,nome:string,escopo:string,uf:string|null,municipio:string|null}>>} */
    this._porData = new Map()
    /** @type {Set<number>} */
    this._anosPresetNacionais = new Set()
    /** @type {Set<number>} */
    this._anosNacionaisCarregados = new Set()

    const listaPreset = Array.isArray(anosPresetNacionais) ? anosPresetNacionais : []
    if (autoCarregarNacionais !== undefined) {
      this.autoCarregarNacionais = Boolean(autoCarregarNacionais)
    } else if (Array.isArray(anosPresetNacionais)) {
      // Se o chamador passou explicitamente anosPresetNacionais: [] sem autoCarregarNacionais: true,
      // respeitamos a intenção de manter zero feriados nacionais automáticos.
      this.autoCarregarNacionais = anosPresetNacionais.length > 0
    } else {
      this.autoCarregarNacionais = true
    }

    for (const ano of listaPreset) {
      this._anosPresetNacionais.add(ano)
      this._anosNacionaisCarregados.add(ano)
      this.adicionarFeriados(gerarFeriadosNacionaisBR(ano), 'nacional')
    }
    if (Array.isArray(anosCarregadosNacionais)) {
      for (const ano of anosCarregadosNacionais) {
        if (Number.isInteger(ano) && ano >= 1900 && ano <= 2999) {
          this._anosNacionaisCarregados.add(ano)
        }
      }
    }
    this.adicionarFeriados(nacionais, 'nacional')
    this.adicionarFeriados(estaduais, 'estadual')
    this.adicionarFeriados(municipais, 'municipal')
    this.adicionarFeriados(feriados)
  }

  /**
   * Carrega sob demanda os feriados nacionais oficiais de um ano quando `autoCarregarNacionais`
   * está ativo, sem jamais remover ou sobrescrever feriados estaduais, municipais ou overrides.
   */
  garantirAnoNacional(ano) {
    if (!this.autoCarregarNacionais) return false
    if (!Number.isInteger(ano) || ano < 1900 || ano > 2999) return false
    if (this._anosNacionaisCarregados.has(ano)) return false
    this._anosNacionaisCarregados.add(ano)
    const nacionaisAno = gerarFeriadosNacionaisBR(ano)
    for (const feriado of nacionaisAno) {
      const existentes = this._porData.get(feriado.data) || []
      const jaTemNacionalGeral = existentes.some(
        f => f.escopo === 'nacional' && f.uf === null && f.municipio === null,
      )
      if (!jaTemNacionalGeral) {
        this.adicionarFeriado(feriado, 'nacional')
      }
    }
    return true
  }

  adicionarFeriado(item, escopoPadrao = 'nacional') {
    const norm = normalizarFeriado(item, escopoPadrao)
    const lista = this._porData.get(norm.data) || []
    const idx = lista.findIndex(
      f =>
        f.escopo === norm.escopo &&
        (f.uf ?? null) === norm.uf &&
        (f.municipio ?? null) === norm.municipio,
    )
    if (idx >= 0) {
      lista[idx] = norm
    } else {
      lista.push(norm)
    }
    this._porData.set(norm.data, lista)
    return {...norm}
  }

  adicionarFeriados(lista = [], escopoPadrao = 'nacional') {
    if (!Array.isArray(lista)) {
      throw new Error('FERIADOS_INVALIDO: esperado array')
    }
    return lista.map(item => this.adicionarFeriado(item, escopoPadrao))
  }

  substituirFeriadosPorEscopo(escopo, lista = []) {
    if (!ESCOPOS_VALIDOS.has(escopo)) {
      throw new Error(`ESCOPO_FERIADO_INVALIDO: '${escopo}'`)
    }
    if (!Array.isArray(lista)) {
      throw new Error('FERIADOS_INVALIDO: esperado array')
    }
    for (const [data, itens] of this._porData.entries()) {
      const filtrados = itens.filter(f => f.escopo !== escopo)
      if (filtrados.length === 0) this._porData.delete(data)
      else this._porData.set(data, filtrados)
    }
    if (escopo === 'nacional') {
      this.autoCarregarNacionais = false
    }
    return this.adicionarFeriados(lista, escopo)
  }

  substituirFeriados({nacionais, estaduais, municipais, feriados} = {}) {
    if (nacionais !== undefined) this.substituirFeriadosPorEscopo('nacional', nacionais)
    if (estaduais !== undefined) this.substituirFeriadosPorEscopo('estadual', estaduais)
    if (municipais !== undefined) this.substituirFeriadosPorEscopo('municipal', municipais)
    if (feriados !== undefined) {
      this._porData.clear()
      this._anosNacionaisCarregados.clear()
      this.adicionarFeriados(feriados)
    }
    return this.listarFeriados()
  }

  removerFeriado(dataIso, escopo = null) {
    normalizarDataIso(dataIso)
    if (escopo !== null && !ESCOPOS_VALIDOS.has(escopo)) {
      throw new Error(`ESCOPO_FERIADO_INVALIDO: '${escopo}'`)
    }
    const itens = this._porData.get(dataIso)
    if (!itens) return false
    if (escopo === null) {
      this._porData.delete(dataIso)
      return true
    }
    const restantes = itens.filter(f => f.escopo !== escopo)
    const removeu = restantes.length !== itens.length
    if (restantes.length === 0) this._porData.delete(dataIso)
    else this._porData.set(dataIso, restantes)
    return removeu
  }

  obterFeriadosNaData(dataIso, contexto = {}) {
    const {ano} = parsearDataIso(dataIso)
    this.garantirAnoNacional(ano)
    const itens = this._porData.get(dataIso)
    if (!itens || itens.length === 0) return []
    const ufCtx = (contexto.uf ?? this.uf ?? null)?.toUpperCase?.() ?? null
    const munCtx = contexto.municipio ?? this.municipio ?? null

    return itens
      .filter(f => {
        if (f.escopo === 'nacional') return true
        if (f.escopo === 'estadual') {
          if (!f.uf || !ufCtx) return true
          return f.uf === ufCtx
        }
        if (f.escopo === 'municipal') {
          const ufOk = !f.uf || !ufCtx || f.uf === ufCtx
          const munOk = !f.municipio || !munCtx || f.municipio.toLowerCase() === String(munCtx).toLowerCase()
          return ufOk && munOk
        }
        return true
      })
      .map(f => ({...f}))
  }

  ehFeriado(dataIso, contexto = {}) {
    return this.obterFeriadosNaData(dataIso, contexto).length > 0
  }

  ehDiaUtil(dataIso, contexto = {}) {
    normalizarDataIso(dataIso)
    if (ehFimDeSemana(dataIso)) return false
    if (this.ehFeriado(dataIso, contexto)) return false
    return true
  }

  proximoDiaUtil(dataIso, contexto = {}) {
    let atual = normalizarDataIso(dataIso)
    for (let i = 0; i < 366; i++) {
      if (this.ehDiaUtil(atual, contexto)) return atual
      atual = adicionarDiasCorridos(atual, 1)
    }
    throw new Error(`CALENDARIO_BLOQUEADO: nenhum dia útil encontrado em 366 dias a partir de ${dataIso}`)
  }

  listarFeriados({escopo = null, ano = null} = {}) {
    if (escopo !== null && !ESCOPOS_VALIDOS.has(escopo)) {
      throw new Error(`ESCOPO_FERIADO_INVALIDO: '${escopo}'`)
    }
    if (ano !== null && (escopo === null || escopo === 'nacional')) {
      this.garantirAnoNacional(Number(ano))
    }
    const out = []
    for (const itens of this._porData.values()) {
      for (const f of itens) {
        if (escopo !== null && f.escopo !== escopo) continue
        if (ano !== null && !f.data.startsWith(`${ano}-`)) continue
        out.push({...f})
      }
    }
    out.sort((a, b) => a.data.localeCompare(b.data) || a.escopo.localeCompare(b.escopo) || a.nome.localeCompare(b.nome))
    return out
  }

  exportarConfiguracao() {
    return {
      uf: this.uf,
      municipio: this.municipio,
      autoCarregarNacionais: this.autoCarregarNacionais,
      anosPresetNacionais: [...this._anosPresetNacionais].sort((a, b) => a - b),
      anosCarregadosNacionais: [...this._anosNacionaisCarregados].sort((a, b) => a - b),
      feriados: this.listarFeriados(),
    }
  }

  static fromConfig(config = {}) {
    return new CalendarioFeriados(config)
  }
}

const CALENDARIO_SOMENTE_FDS = new CalendarioFeriados({autoCarregarNacionais: false})

/**
 * Calcula vencimento nominal preservando o dia de referência original.
 * Em meses curtos (ex.: 31 em fevereiro), usa o último dia do mês e retoma 31 no mês seguinte.
 */
export function calcularDataNominalCompetencia(ano, mes, diaReferencia) {
  if (!Number.isInteger(ano) || ano < 1 || ano > 9999) throw new Error(`ANO_INVALIDO: '${ano}'`)
  if (!Number.isInteger(mes) || mes < 1 || mes > 12) throw new Error(`MES_INVALIDO: '${mes}'`)
  if (!Number.isInteger(diaReferencia) || diaReferencia < 1 || diaReferencia > 31) {
    throw new Error(`DIA_REFERENCIA_INVALIDO: '${diaReferencia}'`)
  }
  const ultimo = ultimoDiaDoMes(ano, mes)
  const dia = Math.min(diaReferencia, ultimo)
  return `${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`
}

export function somarMesesCompetencia(competenciaIso, meses) {
  if (!Number.isInteger(meses)) throw new Error(`MESES_INVALIDO: '${meses}'`)
  const m = /^(\d{4})-(\d{2})$/.exec(String(competenciaIso || ''))
  if (!m) throw new Error(`COMPETENCIA_INVALIDA: esperado YYYY-MM, recebido '${competenciaIso}'`)
  const ano = Number(m[1])
  const mes = Number(m[2])
  if (mes < 1 || mes > 12) throw new Error(`COMPETENCIA_INVALIDA: mês inválido '${competenciaIso}'`)
  const totalMeses = ano * 12 + (mes - 1) + meses
  const novoAno = Math.floor(totalMeses / 12)
  const novoMes = (totalMeses % 12) + 1
  return `${String(novoAno).padStart(4, '0')}-${String(novoMes).padStart(2, '0')}`
}

export function extrairCompetencia(dataIso) {
  parsearDataIso(dataIso)
  return dataIso.slice(0, 7)
}

/**
 * Próximo vencimento nominal a partir da data de início individual (sem cobrança proporcional).
 * Ex.: início 2027-03-14 → próximo vencimento nominal 2027-04-14.
 * Ex.: início 2027-01-31 → próximo vencimento nominal 2027-02-28 (retoma dia 31 em março).
 */
export function calcularProximoVencimentoNominal(dataInicioIso, diaReferencia = null) {
  const {ano, mes, dia} = parsearDataIso(dataInicioIso)
  const ref = diaReferencia ?? dia
  const proxComp = somarMesesCompetencia(`${String(ano).padStart(4, '0')}-${String(mes).padStart(2, '0')}`, 1)
  const [pAno, pMes] = proxComp.split('-').map(Number)
  const vencimentoNominal = calcularDataNominalCompetencia(pAno, pMes, ref)
  return {
    dataReferenciaInicio: dataInicioIso,
    diaReferencia: ref,
    competencia: proxComp,
    ano: pAno,
    mes: pMes,
    vencimentoNominal,
    cobrancaProporcional: false,
  }
}

/**
 * Ponto ÚNICO e centralizado de cálculo de vencimentoEfetivo.
 * Usado por mensalidades, multa, juros, suspensão de acesso, indicações e reserva de vaga.
 */
export function calcularVencimentoEfetivo(vencimentoNominalIso, calendario = null, contexto = {}) {
  const nominal = normalizarDataIso(vencimentoNominalIso)
  const cal = calendario || CALENDARIO_SOMENTE_FDS
  let atual = nominal
  const motivosProrrogacao = []

  for (let i = 0; i < 366; i++) {
    const fds = ehFimDeSemana(atual)
    const feriadosNaData = cal.obterFeriadosNaData(atual, contexto)
    if (!fds && feriadosNaData.length === 0) break

    const motivos = []
    if (fds) motivos.push(diaDaSemana(atual) === 6 ? 'sabado' : 'domingo')
    for (const f of feriadosNaData) motivos.push(`feriado_${f.escopo}:${f.nome}`)
    motivosProrrogacao.push({data: atual, motivos})
    atual = adicionarDiasCorridos(atual, 1)
  }

  const diasProrrogacao = diferencaDiasCorridos(nominal, atual)
  return {
    vencimentoNominal: nominal,
    vencimentoEfetivo: atual,
    prorrogado: diasProrrogacao > 0,
    diasProrrogacao,
    motivosProrrogacao,
    dataInicioAtraso: adicionarDiasCorridos(atual, 1),
  }
}
