import { lerSemana } from './semana.mjs?v=37'
import {abrirProposta,limparPropostas} from './editar-proposta27.mjs?v=35'
import {getSessionClient} from '../portal/client.mjs'
import {MODALIDADE_POR_ID, montarLinkWhatsApp, normalizarTelefone} from './dados-oficiais.mjs'

const TURNOS_OFICIAIS = [
  'turma-serie-manha', 'turma-serie-tarde',
  'turma-ifmg-manha', 'turma-ifmg-tarde',
  'turma-enem-manha', 'turma-enem-tarde',
]
const $ = id => document.getElementById(id)
const datas = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'})
const rotulos = {novo:'Novo', atendimento:'Em atendimento', reserva:'Reservado', confirmado:'Confirmado',expirada:'Expirou',desistiu:'Cancelado'}
const periodo = t => t?.endsWith('-manha') ? 'Manhã' : t?.endsWith('-tarde') ? 'Tarde' : 'Individual'
let registros=[], ocupado=false
let reconciliarIndisponivel=false
const acoesPendentes = new Map()
const formulariosAbertos = new Set()

let formatos={}
const labelFormato={online:'On-line',presencial:'Presencial',qualquer:'Qualquer um',definir:'A definir'}
const combina=(r,t)=>['online','presencial'].includes(formatos[t]) && ['qualquer',formatos[t]].includes(r.contato?.formato)
const MENSAGENS_ERRO = {
  DEFINA_FORMATO:'Defina o formato da turma antes de reservar.',
  FORMATO_INCOMPATIVEL:'A preferência não corresponde à turma.',
  ATUALIZE_FORMATO:'Outra alteração foi salva.',
  FORMATO_OCUPADO:'Há reservas ou matrículas que impedem a mudança.',
  FILA:'Atenda primeiro o pedido mais antigo elegível nesse turno.',
  LOTADA:'Turma completa.',
  LOTADA_PAGAMENTO_TARDIO:'A vaga já foi realocada (turma lotada). Ocorrência registrada para conferência humana — nenhum Pix foi estornado ou confirmado automaticamente.',
  ESTADO_INVALIDO:'O pedido mudou ou expirou.',
  TURNO_INVALIDO:'Turno inválido para este pedido.',
  SERIE_INCOMPATIVEL:'Série incompatível com o acompanhamento já reservado/confirmado nesse turno.',
  PAGAMENTO_FORA_DA_JANELA:'A data do pagamento está fora da janela válida (entre reservado_em e expira_em) desta oferta.',
  COMPROVANTE_JA_UTILIZADO:'Este comprovante já foi utilizado em outra confirmação.',
  EVIDENCIA_INSUFICIENTE:'Faltam dados da oferta original, data do pagamento ou comprovante válido para confirmar.',
  CONFLITO_VERSAO:'Este pedido foi alterado em outra aba ou sessão. Atualize a lista antes de tentar novamente.',
  ACAO_KEY_DIVERGENTE:'Chave de idempotência já usada com dados diferentes. Atualize a lista e refaça a ação.',
  ACAO_KEY_OBRIGATORIA:'Chave de idempotência inválida ou ausente.',
  VERSAO_OBRIGATORIA:'Versão esperada obrigatória para executar esta ação.',
  EXIGE_RECONCILIAR_IDEMPOTENTE:'A prorrogação exige o fluxo idempotente (painel27_reconciliar). Recarregue a página.',
  MOTIVO_OBRIGATORIO:'Informe um motivo entre 5 e 500 caracteres.',
}

export function gerarAcaoKey(prefixo = 'painel27'){
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefixo}-${globalThis.crypto.randomUUID()}`
  }
  const bytes = new Uint8Array(16)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
  return `${prefixo}-${hex}`
}

export function funcaoReconciliarAusente(error){
  const code = String(error?.code || '')
  const msg = String(error?.message || '')
  if (code === '42883' || code === 'PGRST202') return true
  return /painel27_reconciliar/i.test(msg) && /(does not exist|could not find|not found)/i.test(msg)
}

export function converterInputBrasiliaParaIso(valor){
  const raw = textoSeguro(valor)
  if (!raw) return null
  if (/Z$|[+-]\d{2}:\d{2}$/i.test(raw)) {
    const d = new Date(raw)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(raw)) {
    const comSeg = raw.length === 16 ? `${raw}:00` : raw
    const d = new Date(`${comSeg}-03:00`)
    return Number.isNaN(d.getTime()) ? null : d.toISOString()
  }
  return null
}

function erroDeRede(error){
  const msg = String(error?.message || '')
  return /fetch|network|offline|timeout|abort/i.test(msg) && !error?.code
}

function obterOuCriarAcaoKey(chaveIntencao, prefixo){
  if (acoesPendentes.has(chaveIntencao)) return acoesPendentes.get(chaveIntencao)
  const key = gerarAcaoKey(prefixo)
  acoesPendentes.set(chaveIntencao, key)
  return key
}

function textoSeguro(v){
  return typeof v === 'string' ? v.trim() : ''
}
function normalizarBusca(v){
  return textoSeguro(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
}
export function normalizarSerieChave(v){
  return normalizarBusca(v)
    .replace(/[º°ª]/g,' ')
    .replace(/\b(\d+)o\b/g,'$1')
    .replace(/\bano\s+do\s+ensino\s+medio\b/g,'em')
    .replace(/\bensino\s+medio\b/g,'em')
    .replace(/\bano\s+em\b/g,'em')
    .replace(/\bano\b/g,'')
    .replace(/\s+/g,' ')
    .trim()
}
export function tituloPedido(r){
  const mod = MODALIDADE_POR_ID[r.modalidade]?.nomeCurto || r.modalidade
  if (r.escolhido) return `${mod} · ${periodo(r.escolhido)}`
  if (Array.isArray(r.turnos) && r.turnos.length) return `${mod} · ${r.turnos.map(periodo).join(' ou ')}`
  return `${mod} · ${r.modalidade === 'avulsa' ? 'Avulsa' : 'Individual'}`
}
export function calcularResumoTurnos(lista){
  const mapa = new Map(TURNOS_OFICIAIS.map(id => {
    const mod = id.replace(/-(manha|tarde)$/,'')
    return [id, {
      id,
      modalidade: mod,
      nome: `${MODALIDADE_POR_ID[mod]?.nomeCurto || mod} · ${periodo(id)}`,
      reservadas: 0,
      confirmadas: 0,
      fila: [],
      seriesAtivas: new Map(),
    }]
  }))
  for (const r of Array.isArray(lista) ? lista : []) {
    const serie = textoSeguro(r?.contato?.serie)
    const serieKey = normalizarSerieChave(serie)
    if ((r.estado === 'reserva' || r.estado === 'confirmado') && r.escolhido && mapa.has(r.escolhido)) {
      const info = mapa.get(r.escolhido)
      if (r.estado === 'reserva') info.reservadas += 1
      else info.confirmadas += 1
      if (info.modalidade === 'turma-serie' && serieKey) {
        info.seriesAtivas.set(serieKey, serie)
      }
    }
    if ((r.estado === 'novo' || r.estado === 'atendimento') && Array.isArray(r.turnos)) {
      for (const t of r.turnos) {
        if (!mapa.has(t)) continue
        mapa.get(t).fila.push(r)
      }
    }
  }
  return [...mapa.values()].map(info => {
    const ocupadas = info.reservadas + info.confirmadas
    const semReserva = Math.max(0, 5 - ocupadas)
    const filaQtd = info.fila.length
    const posicoes = new Map(info.fila.map((item, idx) => [item.id, idx + 1]))
    const conflitoSerie = info.modalidade === 'turma-serie' && info.seriesAtivas.size > 1
    const seriesFila = new Set(info.fila.map(item => normalizarSerieChave(item?.contato?.serie)).filter(Boolean))
    const filaComSeriesDistintas = info.modalidade === 'turma-serie' && (
      seriesFila.size > 1 || (info.seriesAtivas.size > 0 && [...seriesFila].some(s => !info.seriesAtivas.has(s)))
    )
    return {
      ...info,
      ocupadas,
      semReserva,
      filaQtd,
      posicoes,
      disputada: semReserva > 0 && filaQtd >= semReserva,
      lotada: semReserva <= 0,
      conflitoSerie,
      filaComSeriesDistintas,
      seriesLista: [...info.seriesAtivas.values()],
    }
  })
}

function incluir(parent,tag,texto,classe=''){
  const el=document.createElement(tag)
  el.textContent=texto
  el.className=classe
  parent.append(el)
  return el
}
function renderizarResumo(resumo){
  const box = $('resumo-turnos')
  if (!box) return
  box.replaceChildren()
  for (const info of resumo) {
    const card = incluir(box, 'div', '', 'turno-resumo')
    incluir(card, 'strong', info.nome)
    const atual=formatos[info.id]||'definir'
    const n=k=>info.fila.filter(r=>r.contato?.formato===k).length
    incluir(card,'p',`Na fila · Presencial ${n('presencial')} · On-line ${n('online')} · Qualquer um ${n('qualquer')}`)
    const campo=incluir(card,'label','Formato da turma','camp-field')
    const sel=incluir(campo,'select','')
    sel.setAttribute('aria-label','Formato · '+info.nome)
    for(const k of ['definir','presencial','online']) sel.add(new Option(labelFormato[k],k,false,k===atual))
    sel.disabled=info.ocupadas>0&&atual!=='definir'
    sel.onchange=async()=>{
      const novo=sel.value
      if(ocupado||!confirm(info.nome+' · '+labelFormato[novo]+'? A alteração ficará visível na página de aulas.')){sel.value=atual;return}
      sel.disabled=true
      ocupado=true
      try{
        const db=await getSessionClient()
        const {error}=await db.rpc('definir_formato27',{p_turno:info.id,p_formato:novo,p_anterior:atual})
        if(error)throw error
      }catch(e){sel.value=atual;alert(MENSAGENS_ERRO[e.message]||'Confira a conexão e atualize o painel.')}
      finally{ocupado=false;sel.disabled=false;await carregar()}
    }
    const status = info.lotada
      ? `Lotada · ${info.filaQtd} em espera`
      : info.disputada
        ? `${info.semReserva} sem reserva (disputada pela fila: ${info.filaQtd})`
        : info.filaQtd > 0
          ? `${info.semReserva} sem reserva · ${info.filaQtd} na fila`
          : `${info.semReserva} sem reserva · sem fila`
    incluir(card, 'p', status, info.lotada || info.disputada ? 'alerta-inline' : '')
    incluir(card, 'p', `Reservadas (48h): ${info.reservadas} · Confirmadas: ${info.confirmadas}`)
    if (info.conflitoSerie) {
      incluir(card, 'p', `Atenção: séries misturadas (${info.seriesLista.join(', ')}).`, 'alerta-inline')
    } else if (info.filaComSeriesDistintas) {
      incluir(card, 'p', 'Atenção: séries distintas na fila deste acompanhamento.', 'alerta-inline')
    }
  }
}

function montarFormConfirmarTardio(container, r, nomeAluno){
  const form = document.createElement('form')
  form.className = 'camp-reconciliar-form'
  form.dataset.reconciliarForm = r.id
  form.style.marginTop = '.75rem'
  form.style.padding = '.75rem'
  form.style.border = '1px solid var(--line)'
  form.style.borderRadius = '10px'
  form.style.display = 'grid'
  form.style.gap = '.5rem'

  const expiraRef = r.expira_em || r.prazo || ''
  if (r.oferta_id || r.reservado_em || expiraRef) {
    const resumoOferta = [
      r.oferta_id ? `Oferta: ${String(r.oferta_id).slice(0, 8)}…` : '',
      r.reservado_em ? `Início: ${datas.format(new Date(r.reservado_em))}` : '',
      expiraRef ? `Fim: ${datas.format(new Date(expiraRef))}` : '',
    ].filter(Boolean).join(' · ')
    incluir(form, 'p', resumoOferta, 'camp-help')
  }

  const labelPago = incluir(form, 'label', 'Data/hora do pagamento (Brasília)', 'camp-field')
  const inputPago = document.createElement('input')
  inputPago.type = 'datetime-local'
  inputPago.name = 'pagoEm'
  inputPago.required = true
  labelPago.append(inputPago)

  const labelComp = incluir(form, 'label', 'Referência única do comprovante', 'camp-field')
  const inputComp = document.createElement('input')
  inputComp.type = 'text'
  inputComp.name = 'comprovanteRef'
  inputComp.placeholder = 'Ex.: PIX-E2E-123456'
  inputComp.minLength = 6
  inputComp.maxLength = 120
  inputComp.required = true
  labelComp.append(inputComp)

  const labelMotivo = incluir(form, 'label', 'Motivo da confirmação tardia', 'camp-field')
  const inputMotivo = document.createElement('input')
  inputMotivo.type = 'text'
  inputMotivo.name = 'motivo'
  inputMotivo.value = 'Pix pago dentro das 48h, conciliado com atraso.'
  inputMotivo.minLength = 5
  inputMotivo.maxLength = 500
  inputMotivo.required = true
  labelMotivo.append(inputMotivo)

  const botoes = incluir(form, 'div', '', 'actions')
  const btnOk = incluir(botoes, 'button', 'Registrar confirmação tardia', 'btn dark')
  btnOk.type = 'submit'
  const btnCanc = incluir(botoes, 'button', 'Fechar', 'btn outline')
  btnCanc.type = 'button'
  btnCanc.onclick = () => {
    formulariosAbertos.delete(r.id)
    form.remove()
  }

  form.onsubmit = (ev) => {
    ev.preventDefault()
    const pagoIso = converterInputBrasiliaParaIso(inputPago.value)
    const compRef = textoSeguro(inputComp.value)
    const motivo = textoSeguro(inputMotivo.value)
    if (!pagoIso) {
      $('aviso').textContent = 'Informe uma data e hora válida para o pagamento (horário de Brasília).'
      return
    }
    if (compRef.length < 6 || motivo.length < 5) {
      $('aviso').textContent = 'Informe comprovante (mín. 6 caracteres) e motivo (mín. 5 caracteres).'
      return
    }
    if (!confirm(`Confirmar pagamento tardio — ${nomeAluno}? Comprovante: ${compRef}`)) return
    reconciliar({
      registro: r,
      acao: 'confirmar_tardio',
      motivo,
      pagoEm: pagoIso,
      comprovanteRef: compRef,
      ofertaId: r.oferta_id || null,
    })
  }

  container.append(form)
}

function mostrar(mensagemFixa = null){
  const resumo = calcularResumoTurnos(registros)
  const resumoPorTurno = new Map(resumo.map(info => [info.id, info]))
  renderizarResumo(resumo)
  $('lista').replaceChildren()
  const filtro=$('filtro').value
  const busca=normalizarBusca($('busca').value)
  const buscaDigitos=busca.replace(/\D+/g,'')
  let expiradosTotal=0, reservasTotal=0, abertosTotal=0
  for (const r of registros) {
    if (r.estado === 'expirada') expiradosTotal += 1
    if (r.estado === 'reserva') reservasTotal += 1
    if (['novo','atendimento','reserva'].includes(r.estado)) abertosTotal += 1
  }
  for(const r of registros){
    const c=r.contato && typeof r.contato === 'object' ? r.contato : {}
    if($('preferencia')?.value && c.formato!==$('preferencia').value)continue
    const nomeAluno = textoSeguro(c.nome) || 'Sem nome'
    const semana=lerSemana(textoSeguro(c.disponibilidade))
    const titulo=tituloPedido(r)
    const expiraRef = r.expira_em || r.prazo || null
    if(filtro==='matriculas' ? !['reserva','confirmado'].includes(r.estado) : filtro==='ativos' ? !['novo','atendimento','reserva'].includes(r.estado) : filtro!=='todos' && filtro!==r.estado) continue
    const textoBusca = normalizarBusca([
      titulo, rotulos[r.estado] || r.estado, c.nome, c.serie, c.email, c.whatsapp,
      c.responsavel, c.telefoneResponsavel, ...semana.linhas, semana.nota, c.observacoes,
    ].map(textoSeguro).join(' '))
    const telDigitos = [c.whatsapp, c.telefoneResponsavel].map(normalizarTelefone).join(' ')
    const casaBusca = !busca || textoBusca.includes(busca) || (buscaDigitos && telDigitos.includes(buscaDigitos))
    if(!casaBusca) continue
    const el=incluir($('lista'),'article','','camp-turma-card')
    el.dataset.filaId = r.id
    incluir(el,'p',(rotulos[r.estado] || r.estado)+' · '+datas.format(new Date(r.criado)),'eyebrow')
    incluir(el,'h3',nomeAluno)
    incluir(el,'strong',titulo)
    incluir(el,'p',[c.serie,c.disciplina,labelFormato[c.formato],c.origem].map(textoSeguro).filter(Boolean).join(' · '))
    if(semana.linhas.length){
      const horarios=incluir(el,'div','')
      incluir(horarios,'strong','Disponibilidade · Brasília')
      for(const linha of semana.linhas)incluir(horarios,'div',linha)
    }
    const obsTexto = [semana.nota,c.observacoes].map(textoSeguro).filter(Boolean).join(' — ')
    if(obsTexto) incluir(el,'p',obsTexto)
    incluir(el,'p',[c.email,c.whatsapp].map(textoSeguro).filter(Boolean).join(' · '))
    if(textoSeguro(c.responsavel)) incluir(el,'p','Responsável · '+textoSeguro(c.responsavel)+' '+textoSeguro(c.telefoneResponsavel))
    if(['novo','atendimento'].includes(r.estado) && Array.isArray(r.turnos) && r.turnos.length){
      const filas = r.turnos.map(t => {
        const info = resumoPorTurno.get(t)
        if(formatos[t]!=='definir'&&!combina(r,t))return periodo(t)+' · aguardando formato compatível'
        const pos = info?.fila.filter(x=>(formatos[t]==='definir'||combina(x,t))&&(r.modalidade!=='turma-serie'||x.serie_chave===r.serie_chave)).findIndex(x=>x.id===r.id)+1
        if (!pos) return ''
        const detalhe = info.lotada ? 'lotada' : info.disputada ? `${info.semReserva} sem reserva, disputada` : `${info.semReserva} sem reserva`
        return `${periodo(t)}: #${pos} na fila (${detalhe})`
      }).filter(Boolean)
      if (filas.length) incluir(el,'p',filas.join(' · '), 'alerta-inline')
      if (r.modalidade === 'turma-serie') {
        const serieKey = normalizarSerieChave(c.serie)
        const conflitos = r.turnos.filter(t => {
          const info = resumoPorTurno.get(t)
          return info && info.seriesAtivas.size > 0 && !info.seriesAtivas.has(serieKey)
        })
        if (conflitos.length) {
          incluir(el,'p','Conflito de série no acompanhamento (' + conflitos.map(periodo).join(', ') + '): confira antes de reservar.', 'alerta-inline')
        }
      }
    }
    if(r.estado==='reserva' && expiraRef){
      incluir(el,'strong','Até '+datas.format(new Date(expiraRef))+' (Brasília)')
    }
    if(r.estado==='expirada'){
      if(expiraRef) incluir(el,'p','Prazo encerrou em '+datas.format(new Date(expiraRef))+' (Brasília).','alerta-inline')
      incluir(el,'p', reconciliarIndisponivel
        ? 'Atenção: a versão atual (0032) bloqueia ações após expirar. A reconciliação da migração 0033 ainda não está instalada neste ambiente.'
        : 'Use Confirmar pagamento tardio (se pago na janela de 48h com comprovante único) ou Renovar 48h (somente sem fila compatível e com vaga). Se a migração 0033 não estiver aplicada, o painel avisará sem alterar o registro.')
    }
    const a=incluir(el,'div','','actions')
    const tel=normalizarTelefone(c.telefoneResponsavel || c.whatsapp)
    const waHref=montarLinkWhatsApp(tel,'')
    if(waHref){
      const wa=incluir(a,'a','WhatsApp','btn whatsapp')
      wa.href=waHref
      wa.target='_blank'
      wa.rel='noopener noreferrer'
    }
    if(['novo','atendimento','reserva','confirmado','expirada'].includes(r.estado) && ['individual','turma-enem','turma-ifmg','turma-serie'].includes(r.modalidade)) incluir(a,'button',['confirmado','expirada'].includes(r.estado)?'Consultar matrícula':'Preparar proposta','btn outline').onclick=()=>abrirProposta({...r,formatos},nomeAluno)
    function botao(label,acao,turno=null){
      incluir(a,'button',label,'btn outline').onclick=()=>{
        if(confirm(label+' — '+nomeAluno+'?')) carregar({p_id:r.id,acao,turno})
      }
    }
    if(r.estado==='novo') botao('Iniciar atendimento','atendimento')
    if(['novo','atendimento'].includes(r.estado)){
      for(const t of Array.isArray(r.turnos) && r.turnos.length ? r.turnos : [null]){
        const sufixo = t ? periodo(t) : (r.modalidade === 'avulsa' ? 'Avulsa' : 'Individual')
        if(t&&!combina(r,t))continue
        botao('Reservar 48h · '+sufixo,'reserva',t)
      }
      if (Array.isArray(r.turnos) && r.turnos.length > 1) {
        for (const t of r.turnos) {
          incluir(a, 'button', `Remover turno · ${periodo(t)}`, 'btn outline').onclick = () => {
            if (confirm(`Remover turno ${periodo(t)} de ${nomeAluno} preservando prioridade no outro turno?`)) {
              reconciliar({
                registro: r,
                acao: 'remover_turno',
                motivo: `Remoção manual do turno ${periodo(t)} solicitada no painel.`,
                turno: t,
              })
            }
          }
        }
      }
    }
    if(r.estado==='reserva'){
      incluir(a, 'button', 'Prorrogar 48h', 'btn outline').onclick = () => {
        if (confirm(`Prorrogar 48h — ${nomeAluno}?`)) {
          reconciliar({
            registro: r,
            acao: 'prorrogar',
            motivo: 'Prorrogação manual de 48h pelo professor.',
          })
        }
      }
      botao('Confirmar pagamento manual (sem link de matrícula)','confirmado')
    }
    if(r.estado==='expirada'){
      incluir(a, 'button', 'Confirmar pagamento tardio', 'btn outline').onclick = () => {
        if (formulariosAbertos.has(r.id)) {
          formulariosAbertos.delete(r.id)
          el.querySelector('[data-reconciliar-form]')?.remove()
        } else {
          formulariosAbertos.add(r.id)
          montarFormConfirmarTardio(el, r, nomeAluno)
        }
      }
      incluir(a, 'button', 'Renovar 48h', 'btn outline').onclick = () => {
        if (confirm(`Renovar reserva de 48h para ${nomeAluno}? Permitido apenas se não houver fila compatível e houver vaga livre.`)) {
          reconciliar({
            registro: r,
            acao: 'renovar_expirada',
            motivo: 'Renovação manual de reserva expirada sem fila compatível.',
          })
        }
      }
    }
    if(!['desistiu','expirada'].includes(r.estado)) botao('Cancelar pedido','desistiu')
    if (r.estado === 'expirada' && formulariosAbertos.has(r.id)) {
      montarFormConfirmarTardio(el, r, nomeAluno)
    }
  }
  const extraExpirados = expiradosTotal > 0 ? ` · Expirados: ${expiradosTotal}` : ''
  const resumoStatus = `Exibidos: ${$('lista').childElementCount} · Em aberto: ${abertosTotal} · Reservas 48h: ${reservasTotal}${extraExpirados}`
  $('aviso').textContent = mensagemFixa ? `${mensagemFixa} (${resumoStatus})` : resumoStatus
}

function limparPorAcessoNegado(){
  limparPropostas()
  registros=[]
  acoesPendentes.clear()
  formulariosAbertos.clear()
  $('lista').replaceChildren()
  $('resumo-turnos')?.replaceChildren()
  $('aviso').textContent='Acesso restrito. Entre como professor nesta aba e tente novamente.'
}

function atualizarRegistroLocal(novoRegistro){
  if (!novoRegistro?.id) return
  const idx = registros.findIndex(item => item.id === novoRegistro.id)
  if (idx >= 0) registros[idx] = novoRegistro
  else registros.push(novoRegistro)
}

async function reconciliar({ registro, acao, motivo, pagoEm = null, comprovanteRef = null, ofertaId = null, turno = null }){
  if (ocupado || !registro?.id) return
  ocupado = true
  const versaoEsperada = Number(registro.versao ?? 1)
  const expiraEsperado = registro.expira_em || registro.prazo || null
  const assinatura = JSON.stringify([registro.id, acao, versaoEsperada, expiraEsperado, motivo, pagoEm, comprovanteRef, ofertaId, turno])
  const acaoKey = obterOuCriarAcaoKey(assinatura, acao)
  const params = {
    p_id: registro.id,
    p_acao: acao,
    p_motivo: motivo,
    p_acao_key: acaoKey,
    p_versao_esperada: versaoEsperada,
    p_pago_em: pagoEm,
    p_comprovante_ref: comprovanteRef,
    p_oferta_id: ofertaId,
    p_esperado_estado: registro.estado,
    p_esperado_prazo: expiraEsperado,
    p_turno: turno,
  }
  try {
    const db = await getSessionClient()
    const { data, error } = await db.rpc('painel27_reconciliar', params)
    if (error) throw error
    reconciliarIndisponivel = false
    acoesPendentes.delete(assinatura)
    if (data?.registro) atualizarRegistroLocal(data.registro)
    if (data?.ok === false) {
      const msg = MENSAGENS_ERRO[data?.erro] || 'Não foi possível concluir a reconciliação.'
      mostrar(msg)
      return
    }
    if (acao === 'confirmar_tardio') formulariosAbertos.delete(registro.id)
    const avisoAcao = data?.replay
      ? 'Ação já registrada anteriormente (nenhuma duplicação aplicada).'
      : acao === 'prorrogar'
        ? 'Reserva prorrogada em 48h.'
        : acao === 'confirmar_tardio'
          ? 'Pagamento tardio confirmado com comprovante auditado.'
          : acao === 'renovar_expirada'
            ? 'Nova reserva de 48h emitida.'
            : 'Turno removido preservando prioridade.'
    mostrar(avisoAcao)
  } catch (e) {
    const negado = e?.code === '42501' || e?.message === 'ACESSO_NEGADO'
    if (negado) {
      limparPorAcessoNegado()
      return
    }
    if (funcaoReconciliarAusente(e)) {
      reconciliarIndisponivel = true
      acoesPendentes.delete(assinatura)
      mostrar('A reconciliação (migração 0033) ainda não está instalada neste ambiente. Nenhuma alteração foi feita.')
      return
    }
    if (erroDeRede(e)) {
      $('aviso').textContent = 'Erro de conexão ao registrar a ação. Ao tentar novamente, a mesma chave de idempotência será reutilizada para evitar duplicação.'
      return
    }
    // Em erro definitivo do servidor (ex.: CONFLITO_VERSAO, PAGAMENTO_FORA_DA_JANELA), limpa chave pendente
    acoesPendentes.delete(assinatura)
    $('aviso').textContent = (MENSAGENS_ERRO[e?.message] || 'Não foi possível concluir a ação.') + ' Atualize para conferir.'
  } finally {
    ocupado = false
  }
}

async function carregar(args={}){
  if(ocupado)return
  ocupado=true
  try{
    const db=await getSessionClient()
    const {data,error}=await db.rpc('painel27',args)
    if(error) throw error
    const ofertas=await db.rpc('ofertas27')
    if(ofertas.error)throw ofertas.error
    formatos=Object.fromEntries(ofertas.data.turmas.map(t=>[t.id,t.formato]))
    registros=Array.isArray(data) ? data : []
    mostrar()
  }catch(e){
    const negado = e?.code === '42501' || e?.message === 'ACESSO_NEGADO'
    if (negado) {
      limparPorAcessoNegado()
      return
    }
    $('aviso').textContent=(MENSAGENS_ERRO[e?.message]||'Verifique a conexão e entre como professor nesta aba.')+' Atualize para conferir.'
  }finally{ocupado=false}
}
if (typeof document !== 'undefined') {
  const destino = window.location.hash.slice(1)
  if (['matriculas','reserva','confirmado','expirada'].includes(destino)) $('filtro').value=destino
  $('preferencia').onchange=$('filtro').onchange=$('busca').oninput=()=>mostrar()
  $('atualizar').onclick=()=>carregar()
  window.addEventListener('pagehide',()=>{limparPropostas();registros=[];acoesPendentes.clear();formulariosAbertos.clear();$('lista').replaceChildren();$('resumo-turnos')?.replaceChildren()})
  window.addEventListener('pageshow',e=>{if(e.persisted)carregar()})
  carregar().then(()=>{
    if(destino==='resumo-turnos') $('resumo-turnos').scrollIntoView()
    if(['matriculas','reserva','confirmado','expirada'].includes(destino)){
      const scope=$('gp-scope')
      scope.hidden=false
      scope.style.scrollMarginTop='95px'
      scope.scrollIntoView()
    }
  })
}
