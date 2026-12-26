import {cotar,resumo} from './proposta27.mjs'
import {termo} from './termo27.mjs'
let dialogo
const rascunhos=new Map()
export function limparPropostas(){
 dialogo?.close()
 rascunhos.clear()
}
export function abrirProposta(r,nome){
 dialogo?.remove()
 const individual=r.modalidade==='individual'
 const d=document.createElement('dialog')
 dialogo=d
 d.className='proposta27'
 d.setAttribute('aria-labelledby','titulo-proposta')
 d.innerHTML=`<form>
 <div class="topo"><span class="eyebrow">Proposta mensal</span><button type="button" class="btn outline" id="fechar">Fechar</button></div>
 <h2 id="titulo-proposta"></h2>
 <p>Confira os valores. A reserva só será criada ao gerar o link.</p>
 <div class="campos">
 <label class="camp-field">Início das aulas<input required name="inicio" type="date" min="2027-01-01" max="2027-12-31"></label>
 <label class="camp-field">Encontros por semana<select name="frequencia"><option>1</option><option>2</option><option>3</option><option>4</option><option>5</option></select></label>
 <label class="camp-field camp-field-full">Dias e horários (inclua o formato no individual)<input required maxlength="120" name="horario" placeholder="Ex. segunda às 14h, on-line"></label>
 <label class="camp-field">Valor ajustado em reais<input name="ajuste" inputmode="decimal" maxlength="9" placeholder="Usar preço da tabela"></label>
 <label class="camp-field">Irmãos matriculados<select name="irmaos"><option value="1">Sem desconto</option><option value="2">Dois</option><option value="3">Três ou mais</option></select></label>
 <label class="camp-field">Indicações válidas neste mês<select name="indicacoes"><option>0</option><option>1</option><option>2</option><option>3</option><option>4</option><option value="5">5 ou mais</option></select></label>
 <label class="camp-field" ${individual?'hidden':''}>Indicados em dia na turma<select name="organizados"><option>0</option><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
 </div>
 <p class="camp-help">Confira os benefícios elegíveis. Só o maior será usado. A previsão considera fins de semana e feriados nacionais. Confira também os feriados locais. Para ativar o desconto recorrente após a 1ª mensalidade paga, informe os vínculos reais na seção de matrícula abaixo ou no painel <a href="indicacoes.html">Indicações</a>.</p>
 <output aria-live="polite"></output>
 <details><summary>Conferir minuta para Pix</summary><p></p></details>
 <div class="actions"><button class="btn" id="copiar" type="button">Copiar proposta</button>
 <button type="button" class="btn outline" id="baixar">Baixar minuta</button></div>
 <p role="status"></p></form>`
 document.body.append(d)
 const f=d.querySelector('form'), e=f.elements, out=f.querySelector('output')
 const copiar=f.querySelector('#copiar'),baixar=f.querySelector('#baixar'),aviso=f.querySelector('[role=status]')
 f.querySelector('h2').textContent=nome
 f.querySelector('details p').textContent=termo.texto
 f.querySelector('#fechar').onclick=()=>d.close()
 f.onsubmit=ev=>ev.preventDefault()
 for(const [k,v] of Object.entries(rascunhos.get(r.id)||{}))e.namedItem(k).value=v
 if(!individual){e.frequencia.value='2';e.frequencia.disabled=true}
 let atual
 function atualizar(){
  atual=null
  const dados=Object.fromEntries(new FormData(f))
  rascunhos.set(r.id,dados)
  aviso.textContent=''
  copiar.disabled=baixar.disabled=true
  try{
   const ajuste=dados.ajuste.trim()
   if(ajuste&&!/^\d{1,6}([,.]\d{1,2})?$/.test(ajuste))throw Error('Use um valor como 230,50 ou deixe em branco.')
   const plano={modalidade:r.modalidade,inicio:dados.inicio,frequencia:+e.frequencia.value,
    horario:dados.horario.trim()||'Horário a combinar',valorAjustado:ajuste?Math.round(Number(ajuste.replace(',','.'))*100):null}
   const ids=n=>Array.from({length:Number(n)},(_,i)=>i)
   const calculo=cotar(plano,{irmaos:+dados.irmaos,indicadosPagos:ids(dados.indicacoes),organizadosEmDia:ids(dados.organizados)})
   out.textContent=resumo(plano,calculo)
   copiar.disabled=baixar.disabled=!dados.horario.trim()
   if(!copiar.disabled){
    atual={...calculo,inicio:plano.inicio,resumo:out.textContent}
    if(calculo.valores.foraFaixaPix)atual.foraFaixaPix=true
   }
   if(calculo.valores.foraFaixaPix){
    aviso.textContent=copiar.disabled
     ?'Informe o horário e o formato. Valor final fora da faixa Pix (R$ 5,00 a R$ 10.000,00) — requer conferência docente antes de emitir Pix.'
     :'Valor final fora da faixa Pix (R$ 5,00 a R$ 10.000,00) — requer conferência docente antes de emitir Pix.'
   }else if(copiar.disabled){
    aviso.textContent='Informe o horário e o formato para concluir.'
   }
  }catch(err){out.textContent=err.message}
  d.dispatchEvent(new CustomEvent('proposta27:atualizada',{detail:atual}))
 }
 f.oninput=atualizar
 copiar.onclick=async()=>{
  try{await navigator.clipboard.writeText('Proposta de aulas • 2027\n'+out.textContent);aviso.textContent='Proposta copiada.'}
  catch{aviso.textContent='Selecione e copie o resumo acima.'}
 }
 baixar.onclick=()=>{
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob(['Minuta para conferência • '+termo.versao+'\n\n'+out.textContent+'\n\n'+termo.texto],{type:'text/plain;charset=utf-8'}))
  a.download='proposta-2027.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
 }
 d.onclose=()=>d.remove()
 atualizar()
 d.showModal()
 import('./liberar27.mjs?v=35').then(({liberar27})=>liberar27(d,r,nome,()=>atual)).catch(()=>{aviso.textContent='Atualize para carregar a matrícula.'})
}
