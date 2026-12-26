import {getSessionClient} from '../portal/client.mjs'
import {termo} from './termo27.mjs'
import {CalendarioFeriados,calcularVencimentoEfetivo,calcularDataNominalCompetencia} from './calendario27.mjs'
const moeda=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const data=s=>new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})
const erros={ATUALIZE_FORMATO:'O formato mudou. Atualize o painel.',DEFINA_FORMATO:'Defina o formato no resumo dos turnos.',FORMATO_INCOMPATIVEL:'Preferência incompatível com a turma.',ALUNO_COM_PLANO:'A conta já tem plano ou cobrança vigente. Confira a área financeira.',FILA:'Há um pedido anterior na fila.',SERIE_INCOMPATIVEL:'A série não corresponde à turma.',LOTADA:'Turma lotada.',JA_EXISTE:'Já existe um link. Feche e abra a proposta novamente.',REVISAR_PROPOSTA:'Confira a data, o valor e o e-mail. Se o pedido mudou, atualize a página.'}
function agenda(inicio){
 const cal=new CalendarioFeriados({autoCarregarNacionais:true}),datas={}
 for(let i=1;i<=13;i++){
  const d=calcularDataNominalCompetencia(i===13?2028:2027,i===13?1:i,+inicio.slice(-2))
  datas[d.slice(0,7)]=calcularVencimentoEfetivo(d,cal).vencimentoEfetivo
 }
 return datas
}
export async function liberar27(d,r,nome,ler){
 const bloco=document.createElement('section')
 bloco.innerHTML=`<hr><h3>Matrícula por link</h3><p role="status">Conferindo a reserva…</p>
 <div hidden class="entrada"><label class="camp-field">Conta do aluno<select id="conta27"><option value="">Escolha a conta correta</option></select></label>
 <details><summary>Convidar aluno novo</summary>
 <label class="camp-field">Nome do aluno<input id="novoNome" maxlength="150"></label>
 <label class="camp-field">E-mail de acesso do aluno<input id="novoEmail" type="email"></label>
 <button class="btn outline" type="button" id="convidar27">Enviar convite de acesso</button></details>
 <label class="camp-field">E-mail do contratante adulto<input id="contratante27" type="email" maxlength="254" autocomplete="off"></label>
 <label class="camp-field" id="turnoCampo">Turno<select id="turno27"></select></label>
 <label class="camp-field">Próximas mensalidades em reais (opcional)<input id="renovar27" inputmode="decimal" placeholder="Sem Pix automático nos próximos meses"></label>
 <p class="camp-help">Preencher esse valor ativa a emissão mensal de Pix após o primeiro pagamento, até o fim do semestre. O retorno em agosto exige nova combinação. Confira os descontos de cada mês no painel financeiro. Não há débito automático.</p>
 <p>O link inicia uma reserva de 48 horas. Se já houver reserva, vale o prazo original. Confira aluno, modalidade e responsável antes de continuar.</p>
 <button type="button" class="btn" id="liberar27">Reservar e gerar link</button></div>
 <div hidden id="pronto27"><label class="camp-field">Link privado do contratante<input readonly id="url27"></label><button class="btn" type="button" id="copiar27">Copiar link</button></div>`
 d.append(bloco)
 const el=s=>bloco.querySelector(s),msg=el('[role=status]'),conta=el('#conta27')
 el('#novoNome').value=nome
 el('#turnoCampo').hidden=r.modalidade==='individual'
 for(const t of r.escolhido?[r.escolhido]:r.turnos||[]){
  const tipo=r.formatos[t]
  if(['presencial','online'].includes(tipo)&&['qualquer',tipo].includes(r.contato.formato))
    el('#turno27').add(new Option((t.endsWith('manha')?'Manhã':'Tarde')+' · '+(tipo==='online'?'On-line':'Presencial'),t))
 }
 if(r.modalidade!=='individual'&&!el('#turno27').options.length){
  el('#liberar27').disabled=true
  el('#turnoCampo').append('Defina um formato compatível no resumo dos turnos e reabra a proposta.')
 }
 function mostrar(x){
  el('.entrada').hidden=true
  d.querySelector('form').hidden=true
  const fechar=document.createElement('button')
  fechar.type='button';fechar.className='btn outline';fechar.textContent='Fechar e atualizar'
  fechar.onclick=()=>{d.close();document.querySelector('#atualizar').click()}
  bloco.prepend(fechar)
  msg.textContent=nome+' · '+moeda(x.total)+' · '+({aberta:'Aguardando aceite',aguardando:'Aguardando Pix',paga:'Pagamento confirmado',revisar:'Conferir pagamento manualmente',estornada:'Cobrança estornada ou cancelada'}[x.estado]||'Consultar situação')
  if(!x.chave)return
  msg.textContent+=' · Até '+data(x.prazo)+' (Brasília)'
  el('#pronto27').hidden=false
  const u=new URL('matricula.html',location.href);u.hash=x.chave
  el('#url27').value=u.href
  el('#copiar27').onclick=async()=>{try{await navigator.clipboard.writeText(u.href);el('#copiar27').textContent='Link copiado'}catch{el('#url27').select()}}
 }
 try{
  const db=await getSessionClient()
  const consulta=await db.rpc('propor_matricula27',{p_id:r.id})
  if(consulta.error)throw consulta.error
  if(consulta.data)return mostrar(consulta.data)
  if(!['novo','atendimento','reserva'].includes(r.estado)){bloco.remove();return}
  const alunos=await db.from('alunos').select('user_id,nome,email').eq('ativo',true).order('nome')
  if(alunos.error)throw alunos.error
  for(const a of alunos.data)conta.add(new Option(a.nome+' · '+a.email,a.user_id))
  msg.textContent='';el('.entrada').hidden=false
  el('#convidar27').onclick=async ev=>{
   const email=el('#novoEmail').value.trim(),nome=el('#novoNome').value.trim()
   if(!email||!el('#novoEmail').checkValidity()||nome.length<3)return alert('Confira nome e e-mail.')
   if(!confirm('Enviar convite a '+nome+' em '+email+'? A conta ficará sem aulas até o pagamento.'))return
   const botao=ev.currentTarget;botao.disabled=true
   try{
    const x=await db.functions.invoke('convite-matricula27',{body:{nome,email,confirmar:true}})
    if(x.error||!x.data?.id)throw Error()
    conta.add(new Option(nome+' · '+email,x.data.id,true,true))
    el('details').open=false;msg.textContent='Convite enviado. Confira o e-mail do contratante.'
   }catch{alert('Confira se a conta já existe no painel de alunos antes de tentar novamente.');botao.disabled=false}
  }
  el('#liberar27').onclick=async ev=>{
   const p=ler(),email=el('#contratante27').value.trim(),v=el('#renovar27').value.trim()
   if(!p||!conta.value||!email||!el('#contratante27').checkValidity())return alert('Preencha a proposta, a conta e o e-mail do contratante.')
   const valor=v?Math.round(Number(v.replace(',','.'))*100):null
   if(v&&(!/^\d+([,.]\d{1,2})?$/.test(v)||valor<500||valor>1000000))return alert('Confira o valor das renovações.')
   if(valor && [6,12].includes(Number(p.inicio.slice(5,7))))return alert("Último mês do semestre. Deixe a renovação em branco.")
   const renovacao=valor?'Renovação mensal via Pix de '+moeda(valor)+' até '+(p.inicio.slice(5,7)<'07'?'junho':'dezembro')+' de 2027, sujeita aos ajustes e descontos combinados.':'As próximas cobranças serão combinadas com o professor.'
   const formato=r.formatos[el('#turno27').value]
   if(r.modalidade!=='individual'&&!formato)return alert('Defina um formato compatível no painel.')
   const turma=formato?'Turma · '+el('#turno27').selectedOptions[0].text:''
   const texto=[termo.versao,p.resumo,turma,renovacao,termo.texto].join('\n\n')
   const dados={aluno:conta.value,email,modalidade:r.modalidade,turno:el('#turno27').value||null,versao:r.versao,
    formato,inicio:p.inicio,proxima:p.proxima,total:p.valores.total,termo:texto,renovacao:valor,calendario:agenda(p.inicio)}
   if(!confirm(['Gerar link para '+conta.selectedOptions[0].text+'?',email,p.resumo,turma,renovacao,'O aceite vincula o acesso ao pagamento.'].join('\n')))return
   const botao=ev.currentTarget;botao.disabled=true
   try{
    const x=await db.rpc('propor_matricula27',{p_id:r.id,p_dados:dados})
    if(x.error)throw x.error
    mostrar(x.data)
   }catch(e){alert(erros[e.message]||'Atualize a fila e confira a reserva antes de tentar novamente.');botao.disabled=false}
  }
 }catch{msg.textContent='Não foi possível consultar a matrícula. Atualize o painel.'}
}
