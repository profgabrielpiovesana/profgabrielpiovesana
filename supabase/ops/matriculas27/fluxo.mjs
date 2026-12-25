import {calcular} from '../../../scripts/campanhas/proposta27.mjs'
import {createHash} from 'node:crypto'
function exigir(ok,codigo){if(!ok)throw Error(codigo)}
const centavos = n=>Number.isSafeInteger(n)&&n>0
const turma = new Set(['turma-enem','turma-ifmg','turma-serie'])
const ativa = (r,agora)=>r.estado==='reserva' && new Date(r.prazo).getTime()>agora
const digest = valor=>createHash('sha256').update(JSON.stringify(valor,(_,v)=>v&&typeof v==="object"&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0)):v)).digest('hex')

export function preparar(r,dados,agora){
 exigir(ativa(r,agora),'RESERVA_INATIVA')
 exigir(r.id&&r.oferta_id,'OFERTA_NAO_IDENTIFICADA')
 exigir(dados.alunoId&&dados.identidadeConferida,'CONFERIR_ALUNO')
 exigir(dados.signatarioId&&dados.pagadorId,'IDENTIFICACAO_INCOMPLETA')
 exigir(dados.menor===false||(dados.menor===true&&dados.responsavelValidado&&dados.signatarioId!==dados.alunoId),'RESPONSAVEL_NECESSARIO')
 exigir(dados.versao&&dados.texto&&dados.horario&&dados.inicio,'REVISAR_CONDICOES')
 if(turma.has(r.modalidade))exigir(r.escolhido&&r.turnos.includes(r.escolhido),'TURMA_INVALIDA')
 const valores=calcular({...dados,modalidade:r.modalidade})
 const proposta={pedido:r.id,oferta:r.oferta_id,modalidade:r.modalidade,turma:r.escolhido??null,
  menor:dados.menor,aluno:dados.alunoId,signatario:dados.signatarioId,pagador:dados.pagadorId,
  frequencia:turma.has(r.modalidade)?2:dados.frequencia,prazo:r.prazo,horario:dados.horario,inicio:dados.inicio,versao:dados.versao,texto:dados.texto,valores}
 return {...proposta,hash:digest(proposta),estado:'aguardando_aceite'}
}
export function aceitar(p,signatario,hash,agora){
 const {hash:original,estado,...dados}=p
 exigir(agora<new Date(p.prazo).getTime(),'PRAZO_ENCERRADO')
 exigir(estado==='aguardando_aceite'&&signatario===p.signatario&&hash===original&&digest(dados)===original,'ACEITE_INVALIDO')
 return {...p,estado:'aguardando_pagamento',aceitoEm:agora,referenciaAceite:digest([p.oferta,hash])}
}
export function receber(p,r,evento,agora){
 if(p.estado==='ativa'&&p.liquidacao===evento.id){exigir(evento.confirmado===true&&evento.chave===p.referenciaAceite&&evento.centavos===p.valores.total&&evento.pagoEm===p.pagoEm,'EVENTO_DIVERGENTE');return p}
 exigir(p.estado==='aguardando_pagamento'&&evento.id&&evento.confirmado===true&&evento.chave===p.referenciaAceite,'PAGAMENTO_INVALIDO')
 exigir(evento.centavos===p.valores.total,'VALOR_DIVERGENTE')
 if(r.id!==p.pedido||r.oferta_id!==p.oferta||!ativa(r,agora)||!(evento.pagoEm>=p.aceitoEm&&evento.pagoEm<=agora))
  return {...p,estado:'conferencia_manual',liquidacao:evento.id}
 return {...p,estado:'ativa',pagoEm:evento.pagoEm,liquidacao:evento.id}
}
