import {getSessionClient} from '../portal/client.mjs'
import {MODALIDADE_POR_ID} from './dados-oficiais.mjs'

const $ = id => document.getElementById(id)
const datas = new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'})
const rotulos = {novo:'Novo', atendimento:'Em atendimento', reserva:'Reservado', confirmado:'Confirmado',expirada:'Expirou',desistiu:'Cancelado'}
const periodo = t => t?.endsWith('-manha') ? 'Manhã' : t ? 'Tarde' : 'Individual'
let registros=[], ocupado=false
function incluir(parent,tag,texto,classe=''){
  const el=document.createElement(tag)
  el.textContent=texto
  el.className=classe
  parent.append(el)
  return el
}
function mostrar(){
  $('lista').replaceChildren()
  const filtro=$('filtro').value
  const busca=$('busca').value.trim().toLowerCase()
  for(const r of registros){
    const c=r.contato
    const titulo=MODALIDADE_POR_ID[r.modalidade].nomeCurto+' · '+(r.escolhido?periodo(r.escolhido):r.turnos.map(periodo).join(' ou '))
    if(filtro==='ativos' ? !['novo','atendimento','reserva'].includes(r.estado) : filtro!=='todos' && filtro!==r.estado) continue
    if(![titulo,c.nome,c.serie,c.whatsapp,c.responsavel].join(' ').toLowerCase().includes(busca)) continue
    const el=incluir($('lista'),'article','','camp-turma-card')
    incluir(el,'p',rotulos[r.estado]+' · '+datas.format(new Date(r.criado)),'eyebrow')
    incluir(el,'h3',c.nome)
    incluir(el,'strong',titulo)
    incluir(el,'p',[c.serie,c.disciplina,c.formato,c.origem].join(' · '))
    incluir(el,'p',[c.disponibilidade,c.observacoes].filter(Boolean).join(' — '))
    incluir(el,'p',[c.email,c.whatsapp].filter(Boolean).join(' · '))
    if(c.responsavel) incluir(el,'p','Responsável · '+c.responsavel+' '+c.telefoneResponsavel)
    if(r.estado==='reserva') incluir(el,'strong','Até '+datas.format(new Date(r.prazo))+' (Brasília)')
    const a=incluir(el,'div','','actions')
    const wa=incluir(a,'a','WhatsApp','btn whatsapp')
    const tel=c.telefoneResponsavel||c.whatsapp
    wa.href='https://wa.me/'+(tel.length>11?'':'55')+tel
    wa.target='_blank'
    wa.rel='noopener noreferrer'
    function botao(label,acao,turno=null){
      incluir(a,'button',label,'btn outline').onclick=()=>{
        if(confirm(label+' — '+c.nome+'?')) carregar({p_id:r.id,acao,turno})
      }
    }
    if(r.estado==='novo') botao('Iniciar atendimento','atendimento')
    if(['novo','atendimento'].includes(r.estado)){
      for(const t of r.turnos.length?r.turnos:[null]) botao('Reservar 48h · '+periodo(t),'reserva',t)
    }
    if(r.estado==='reserva'){
      botao('Prorrogar 48h','prorrogar')
      botao('Confirmar vaga após pagamento','confirmado')
    }
    if(!['desistiu','expirada'].includes(r.estado)) botao('Cancelar pedido','desistiu')
  }
  $('aviso').textContent='Pedidos exibidos · '+$('lista').childElementCount
}
async function carregar(args={}){
  if(ocupado)return
  ocupado=true
  registros=[]
  $('lista').replaceChildren()
  try{
    const db=await getSessionClient()
    const {data,error}=await db.rpc('painel27',args)
    if(error) throw error
    registros=data
    mostrar()
  }catch(e){
    $('aviso').textContent=({FILA:'Atenda primeiro o pedido mais antigo desse turno.',LOTADA:'Turma completa.',ESTADO_INVALIDO:'O pedido mudou ou expirou.'}[e.message]||'Verifique a conexão e entre como professor nesta aba.')+' Atualize para conferir.'
  }finally{ocupado=false}
}
$('filtro').onchange=$('busca').oninput=mostrar
$('atualizar').onclick=()=>carregar()
window.addEventListener('pagehide',()=>{registros=[];$('lista').replaceChildren()})
window.addEventListener('pageshow',e=>{if(e.persisted)carregar()})
carregar()
