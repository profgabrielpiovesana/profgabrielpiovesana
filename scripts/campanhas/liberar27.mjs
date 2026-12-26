import {getSessionClient} from '../portal/client.mjs'
import {termo} from './termo27.mjs'
import {CalendarioFeriados,calcularVencimentoEfetivo,calcularDataNominalCompetencia} from './calendario27.mjs'
const moeda=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})
const data=s=>new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})
const erros={ATUALIZE_FORMATO:'O formato mudou. Atualize o painel.',DEFINA_FORMATO:'Defina o formato no resumo dos turnos.',FORMATO_INCOMPATIVEL:'Preferência incompatível com a turma.',ALUNO_COM_PLANO:'A conta já tem plano ou cobrança vigente. Confira a área financeira.',FILA:'Há um pedido anterior na fila.',SERIE_INCOMPATIVEL:'A série não corresponde à turma.',LOTADA:'Turma lotada.',JA_EXISTE:'Já existe um link. Feche e abra a proposta novamente.',REVISAR_PROPOSTA:'Confira a data, o valor e o e-mail. Se o pedido mudou, atualize a página.',RECESSO_OBRIGATORIO_CONTRATO27:'Contratos de 2027 possuem recesso obrigatório em julho.'}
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
 <p class="camp-help">Preencher esse valor ativa a emissão mensal de Pix após o primeiro pagamento, até o fim do semestre. Informe sempre a <strong>base bruta contratada</strong> (sem abater descontos de indicação), pois os descontos elegíveis são aplicados automaticamente sobre a base bruta. O retorno em agosto exige nova combinação. Não há débito automático.</p>
 <p hidden id="avisoRenovacao36" class="camp-help" role="alert"></p>
 <fieldset id="beneficios36" style="border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin:14px 0">
 <legend style="font-weight:700;padding:0 6px">Vínculos reais de benefícios e base bruta (0036)</legend>
 <p class="camp-help" style="margin-top:4px">Os vínculos declarados aqui ficam salvos na matrícula e são ativados automaticamente após a confirmação do pagamento da 1ª mensalidade.</p>
 <label class="camp-field">Aluno indicador (indicação comum, opcional)<select id="indicador36"><option value="">Nenhum</option></select></label>
 <label class="camp-field" id="organizador36Campo">Organizador da turma (opcional)<select id="organizador36"><option value="">Nenhum</option></select></label>
 <div class="camp-field"><span>Irmãos matriculados (opcional, benefício simétrico)</span>
 <div id="irmaos36" style="display:grid;gap:6px;max-height:150px;overflow:auto;padding:8px 10px;border:1px solid var(--line);border-radius:8px"></div></div>
 <p class="camp-help" style="margin-top:10px">Contrato 2027 com recesso obrigatório em julho (sem mensalidade regular em julho; reserva opcional de 20% tratada separadamente).</p>
 </fieldset>
 <p hidden id="avisoFaixaPix27" class="camp-help" role="alert"></p>
 <p>O link inicia uma reserva de 48 horas. Se já houver reserva, vale o prazo original. Confira aluno, modalidade e responsável antes de continuar.</p>
 <button type="button" class="btn" id="liberar27">Reservar e gerar link</button></div>
 <div hidden id="pronto27"><label class="camp-field">Link privado do contratante<input readonly id="url27"></label><button class="btn" type="button" id="copiar27">Copiar link</button><p hidden id="avisoVinculos36" class="camp-help"></p></div>`
 d.append(bloco)
 const el=s=>bloco.querySelector(s),msg=el('[role=status]'),conta=el('#conta27')
 const indicadorEl=el('#indicador36'),organizadorEl=el('#organizador36'),irmaosWrap=el('#irmaos36')
 const avisoRenovacao=el('#avisoRenovacao36'),avisoFaixaPix=el('#avisoFaixaPix27'),btnLiberar=el('#liberar27')
 el('#novoNome').value=nome
 el('#turnoCampo').hidden=r.modalidade==='individual'
 el('#organizador36Campo').hidden=r.modalidade==='individual'
 for(const t of r.escolhido?[r.escolhido]:r.turnos||[]){
  const tipo=r.formatos[t]
  if(['presencial','online'].includes(tipo)&&['qualquer',tipo].includes(r.contato.formato))
    el('#turno27').add(new Option((t.endsWith('manha')?'Manhã':'Tarde')+' · '+(tipo==='online'?'On-line':'Presencial'),t))
 }
 const semTurnoCompativel=r.modalidade!=='individual'&&!el('#turno27').options.length
 if(semTurnoCompativel){
  btnLiberar.disabled=true
  el('#turnoCampo').append('Defina um formato compatível no resumo dos turnos e reabra a proposta.')
 }
 function atualizarValidacoesProposta(){
  const p=ler()
  const foraFaixa=Boolean(p?.valores?.foraFaixaPix||p?.foraFaixaPix)
  avisoFaixaPix.hidden=!foraFaixa
  avisoFaixaPix.textContent=foraFaixa?'Bloqueado: o valor final está fora da faixa Pix (R$ 5,00 a R$ 10.000,00). Requer conferência docente — não é permitido emitir Pix nem arredondar para o piso.':''
  btnLiberar.disabled=semTurnoCompativel||foraFaixa
  const v=el('#renovar27').value.trim()
  const valor=v&&/^\d+([,.]\d{1,2})?$/.test(v)?Math.round(Number(v.replace(',','.'))*100):null
  const riscoLiquido=Boolean(p&&valor&&valor<p.valores.tabela&&p.valores.percentual>0)
  avisoRenovacao.hidden=!riscoLiquido
  avisoRenovacao.textContent=riscoLiquido
   ?'Atenção: o valor de renovação ('+moeda(valor)+') está abaixo da tabela bruta ('+moeda(p.valores.tabela)+') com desconto ativo ('+p.valores.percentual+'%). Use a base bruta contratada para evitar reaplicar desconto sobre valor líquido; mantendo este valor, a 0036 encaminhará a competência para conferência docente.'
   :''
 }
 function sincronizarAutoIndicacao(){
  const selfId=conta.value
  for(const sel of [indicadorEl,organizadorEl]){
   for(const opt of sel.options)opt.disabled=Boolean(selfId&&opt.value===selfId)
   if(selfId&&sel.value===selfId)sel.value=''
  }
  for(const chk of irmaosWrap.querySelectorAll('input[name="irmaos36"]')){
   const mesmo=Boolean(selfId&&chk.value===selfId)
   chk.disabled=mesmo
   if(mesmo)chk.checked=false
  }
 }
 d.addEventListener('proposta27:atualizada',atualizarValidacoesProposta)
 el('#renovar27').addEventListener('input',atualizarValidacoesProposta)
 conta.addEventListener('change',sincronizarAutoIndicacao)
 function mostrar(x,{teveVinculos=false}={}){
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
  if(teveVinculos){
   const av=el('#avisoVinculos36')
   av.hidden=false
   av.textContent='Vínculos reais de benefícios registrados na matrícula. Eles serão ativados automaticamente após a confirmação do pagamento da 1ª mensalidade.'
  }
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
  for(const a of alunos.data){
   const rotulo=a.nome+' · '+a.email
   conta.add(new Option(rotulo,a.user_id))
   indicadorEl.add(new Option(rotulo,a.user_id))
   organizadorEl.add(new Option(rotulo,a.user_id))
   const item=document.createElement('label')
   item.style.cssText='display:flex;align-items:center;gap:8px;font-weight:400;font-size:.9rem'
   const chk=document.createElement('input')
   chk.type='checkbox';chk.name='irmaos36';chk.value=a.user_id
   item.append(chk,document.createTextNode(rotulo))
   irmaosWrap.append(item)
  }
  if(!alunos.data.length){
   const vazio=document.createElement('span')
   vazio.textContent='Nenhum aluno ativo cadastrado ainda.'
   irmaosWrap.append(vazio)
  }
  msg.textContent='';el('.entrada').hidden=false
  sincronizarAutoIndicacao()
  atualizarValidacoesProposta()
  el('#convidar27').onclick=async ev=>{
   const email=el('#novoEmail').value.trim(),nome=el('#novoNome').value.trim()
   if(!email||!el('#novoEmail').checkValidity()||nome.length<3)return alert('Confira nome e e-mail.')
   if(!confirm('Enviar convite a '+nome+' em '+email+'? A conta ficará sem aulas até o pagamento.'))return
   const botao=ev.currentTarget;botao.disabled=true
   try{
    const x=await db.functions.invoke('convite-matricula27',{body:{nome,email,confirmar:true}})
    if(x.error||!x.data?.id)throw Error()
    conta.add(new Option(nome+' · '+email,x.data.id,true,true))
    sincronizarAutoIndicacao()
    el('details').open=false;msg.textContent='Convite enviado. Confira o e-mail do contratante.'
   }catch{alert('Confira se a conta já existe no painel de alunos antes de tentar novamente.');botao.disabled=false}
  }
  btnLiberar.onclick=async ev=>{
   const p=ler(),email=el('#contratante27').value.trim(),v=el('#renovar27').value.trim()
   if(!p||!conta.value||!email||!el('#contratante27').checkValidity())return alert('Preencha a proposta, a conta e o e-mail do contratante.')
   if(p.valores?.foraFaixaPix||p.foraFaixaPix){
    return alert('Valor final fora da faixa Pix (R$ 5,00 a R$ 10.000,00). Requer conferência docente — não é permitido emitir link Pix nem arredondar para o piso.')
   }
   const indicadorSel=indicadorEl.value||null
   const organizadorSel=r.modalidade!=='individual'?(organizadorEl.value||null):null
   const irmaosSel=[...irmaosWrap.querySelectorAll('input[name="irmaos36"]:checked')].map(c=>c.value).filter(Boolean)
   if(indicadorSel===conta.value||organizadorSel===conta.value||irmaosSel.includes(conta.value)){
    return alert('Autoindicação proibida: o aluno matriculado não pode ser indicador, organizador ou irmão de si mesmo.')
   }
   const valor=v?Math.round(Number(v.replace(',','.'))*100):null
   if(v&&(!/^\d+([,.]\d{1,2})?$/.test(v)||valor<500||valor>1000000))return alert('Confira o valor das renovações.')
   if(valor && [6,12].includes(Number(p.inicio.slice(5,7))))return alert("Último mês do semestre. Deixe a renovação em branco.")
   const descontoLiquidoEmRenovacao=Boolean(valor&&valor<p.valores.tabela&&p.valores.percentual>0)
   const renovacao=valor?'Renovação mensal via Pix de '+moeda(valor)+' até '+(p.inicio.slice(5,7)<'07'?'junho':'dezembro')+' de 2027, sujeita aos ajustes e descontos combinados.':'As próximas cobranças serão combinadas com o professor.'
   const formato=r.formatos[el('#turno27').value]
   if(r.modalidade!=='individual'&&!formato)return alert('Defina um formato compatível no painel.')
   const turma=formato?'Turma · '+el('#turno27').selectedOptions[0].text:''
   const texto=[termo.versao,p.resumo,turma,renovacao,termo.texto].join('\n\n')
   const calendario={
    ...agenda(p.inicio),
    _beneficios36:{
     valor_tabela_centavos:p.valores.tabela,
     valor_renovacao_centavos:valor,
     valor_bruto_centavos:valor??p.valores.base,
     ajuste_manual_centavos:p.valores.base!==p.valores.tabela?p.valores.base:null,
     percentual_aplicado:p.valores.percentual,
     desconto_liquido_em_renovacao:descontoLiquidoEmRenovacao,
     renovacao_bruta_confirmada:Boolean(valor&&p.valores.percentual===0),
     recesso_julho:true,
     turma_id:el('#turno27').value||null,
     indicador_aluno_id:indicadorSel||null,
     organizador_aluno_id:organizadorSel||null,
     irmaos_ids:irmaosSel,
    },
   }
   const teveVinculos=Boolean(indicadorSel||organizadorSel||irmaosSel.length)
   const avisosConfirm=[
    'Gerar link para '+conta.selectedOptions[0].text+'?',
    email,p.resumo,turma,renovacao,
    descontoLiquidoEmRenovacao?'ATENÇÃO: renovação abaixo da tabela bruta com desconto ativo — a 0036 exigirá conferência docente antes de aplicar descontos.':'',
    teveVinculos?'Vínculos reais de benefícios serão ativados automaticamente após o pagamento da 1ª mensalidade.':'',
    'O aceite vincula o acesso ao pagamento.',
   ].filter(Boolean)
   const dados={aluno:conta.value,email,modalidade:r.modalidade,turno:el('#turno27').value||null,versao:r.versao,
    formato,inicio:p.inicio,proxima:p.proxima,total:p.valores.total,termo:texto,renovacao:valor,calendario}
   if(!confirm(avisosConfirm.join('\n')))return
   const botao=ev.currentTarget;botao.disabled=true
   try{
    const x=await db.rpc('propor_matricula27',{p_id:r.id,p_dados:dados})
    if(x.error)throw x.error
    mostrar(x.data,{teveVinculos})
   }catch(e){alert(erros[e.message]||'Atualize a fila e confira a reserva antes de tentar novamente.');botao.disabled=false}
  }
 }catch{msg.textContent='Não foi possível consultar a matrícula. Atualize o painel.'}
}
