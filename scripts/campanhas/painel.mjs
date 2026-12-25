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

export function textoSeguro(v){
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
function mostrar(){
  const resumo = calcularResumoTurnos(registros)
  const resumoPorTurno = new Map(resumo.map(info => [info.id, info]))
  renderizarResumo(resumo)
  $('lista').replaceChildren()
  const filtro=$('filtro').value
  const busca=normalizarBusca($('busca').value)
  const buscaDigitos=busca.replace(/\D+/g,'')
  const buscaEhTelefone=buscaDigitos.length >= 4 && !/[a-z]/.test(busca)
  const buscaTel=buscaEhTelefone
    ? (buscaDigitos.startsWith('55') && buscaDigitos.length >= 12 ? buscaDigitos.slice(2) : buscaDigitos)
    : ''
  let expiradosTotal=0, reservasTotal=0, abertosTotal=0
  for (const r of registros) {
    if (r.estado === 'expirada') expiradosTotal += 1
    if (r.estado === 'reserva') reservasTotal += 1
    if (['novo','atendimento','reserva'].includes(r.estado)) abertosTotal += 1
  }
  for(const r of registros){
    const c=r.contato && typeof r.contato === 'object' ? r.contato : {}
    const titulo=tituloPedido(r)
    if(filtro==='ativos' ? !['novo','atendimento','reserva'].includes(r.estado) : filtro!=='todos' && filtro!==r.estado) continue
    const textoBusca = normalizarBusca([
      titulo, rotulos[r.estado] || r.estado, c.nome, c.serie, c.email, c.whatsapp,
      c.responsavel, c.telefoneResponsavel, c.disponibilidade, c.observacoes,
    ].map(textoSeguro).join(' '))
    const telDigitos = [c.whatsapp, c.telefoneResponsavel].map(normalizarTelefone).join(' ')
    const casaBusca = !busca || textoBusca.includes(busca) || (buscaTel && telDigitos.includes(buscaTel))
    if(!casaBusca) continue
    const el=incluir($('lista'),'article','','camp-turma-card')
    incluir(el,'p',(rotulos[r.estado] || r.estado)+' · '+datas.format(new Date(r.criado)),'eyebrow')
    incluir(el,'h3',textoSeguro(c.nome) || 'Sem nome')
    incluir(el,'strong',titulo)
    incluir(el,'p',[c.serie,c.disciplina,c.formato,c.origem].map(textoSeguro).filter(Boolean).join(' · '))
    const obsTexto = [c.disponibilidade,c.observacoes].map(textoSeguro).filter(Boolean).join(' — ')
    if(obsTexto) incluir(el,'p',obsTexto)
    incluir(el,'p',[c.email,c.whatsapp].map(textoSeguro).filter(Boolean).join(' · '))
    if(textoSeguro(c.responsavel)) incluir(el,'p','Responsável · '+textoSeguro(c.responsavel)+' '+textoSeguro(c.telefoneResponsavel))
    if(['novo','atendimento'].includes(r.estado) && Array.isArray(r.turnos) && r.turnos.length){
      const filas = r.turnos.map(t => {
        const info = resumoPorTurno.get(t)
        const pos = info?.posicoes.get(r.id)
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
    if(r.estado==='reserva' && r.prazo) incluir(el,'strong','Até '+datas.format(new Date(r.prazo))+' (Brasília)')
    if(r.estado==='expirada'){
      if(r.prazo) incluir(el,'p','Prazo encerrou em '+datas.format(new Date(r.prazo))+' (Brasília).','alerta-inline')
      incluir(el,'p','Atenção: a versão atual (0032) bloqueia ações após expirar. Se houve pagamento dentro das 48h com confirmação atrasada, confira se a vaga ainda está livre antes de reconciliar manualmente.')
    }
    const a=incluir(el,'div','','actions')
    const tel=normalizarTelefone(c.telefoneResponsavel) || normalizarTelefone(c.whatsapp)
    const waHref=montarLinkWhatsApp(tel,'')
    if(waHref){
      const wa=incluir(a,'a','WhatsApp','btn whatsapp')
      wa.href=waHref
      wa.target='_blank'
      wa.rel='noopener noreferrer'
    }
    function botao(label,acao,turno=null){
      incluir(a,'button',label,'btn outline').onclick=()=>{
        if(confirm(label+' — '+(textoSeguro(c.nome) || 'pedido')+'?')) carregar({p_id:r.id,acao,turno})
      }
    }
    if(r.estado==='novo') botao('Iniciar atendimento','atendimento')
    if(['novo','atendimento'].includes(r.estado)){
      for(const t of Array.isArray(r.turnos) && r.turnos.length ? r.turnos : [null]){
        const sufixo = t ? periodo(t) : (r.modalidade === 'avulsa' ? 'Avulsa' : 'Individual')
        botao('Reservar 48h · '+sufixo,'reserva',t)
      }
    }
    if(r.estado==='reserva'){
      botao('Prorrogar 48h','prorrogar')
      botao('Confirmar vaga após pagamento','confirmado')
    }
    if(!['desistiu','expirada'].includes(r.estado)) botao('Cancelar pedido','desistiu')
  }
  const extraExpirados = expiradosTotal > 0 ? ` · Expirados: ${expiradosTotal}` : ''
  $('aviso').textContent = `Exibidos: ${$('lista').childElementCount} · Em aberto: ${abertosTotal} · Reservas 48h: ${reservasTotal}${extraExpirados}`
}
async function carregar(args={}){
  if(ocupado)return
  ocupado=true
  try{
    const db=await getSessionClient()
    const {data,error}=await db.rpc('painel27',args)
    if(error) throw error
    registros=Array.isArray(data) ? data : []
    mostrar()
  }catch(e){
    const negado = e?.code === '42501' || e?.message === 'ACESSO_NEGADO'
    if (negado) {
      registros=[]
      $('lista').replaceChildren()
      $('resumo-turnos')?.replaceChildren()
      $('aviso').textContent='Acesso restrito. Entre como professor nesta aba e tente novamente.'
      return
    }
    const mensagens = {
      FILA:'Atenda primeiro o pedido mais antigo desse turno.',
      LOTADA:'Turma completa.',
      ESTADO_INVALIDO:'O pedido mudou ou expirou.',
      TURNO_INVALIDO:'Turno inválido para este pedido.',
    }
    $('aviso').textContent=(mensagens[e?.message]||'Verifique a conexão e entre como professor nesta aba.')+' Atualize para conferir.'
  }finally{ocupado=false}
}
if (typeof document !== 'undefined') {
  $('filtro').onchange=$('busca').oninput=mostrar
  $('atualizar').onclick=()=>carregar()
  window.addEventListener('pagehide',()=>{registros=[];$('lista').replaceChildren();$('resumo-turnos')?.replaceChildren()})
  window.addEventListener('pageshow',e=>{if(e.persisted)carregar()})
  carregar()
}
