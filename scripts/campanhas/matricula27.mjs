import {loadPortalConfig} from '../portal/client.mjs'
const $=id=>document.getElementById(id)
const chave=location.hash.slice(1)
const data=s=>new Date(s).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})
let email='',doc,ocupado=false
async function consultar(aceitar=false){
 if(ocupado)return
 ocupado=true
 $('mensagem').textContent='Consultando…'
 const botoes=document.querySelectorAll('main button')
 botoes.forEach(b=>b.disabled=true)
 $('pix').hidden=true
 try{
  if(!/^[0-9a-f-]{36}$/i.test(chave))throw Error()
  const c=await loadPortalConfig()
  const body={p_chave:chave,p_email:email}
  if(aceitar){body.p_nome=$('nome').value.trim();body.p_aceite=doc.hash}
  const resposta=await fetch(c.supabaseUrl+'/rest/v1/rpc/matricula27',{method:'POST',redirect:'error',cache:'no-store',
   headers:{apikey:c.supabasePublishableKey,'Content-Type':'application/json'},body:JSON.stringify(body)})
  if(!resposta.ok)throw Error()
  const x=await resposta.json()
  if(!x)throw Error()
  doc=x
  $('identificar').hidden=true
  $('proposta').hidden=false
  $('aluno').textContent=x.nome
  $('prazo').textContent='Prazo da reserva até '+data(x.prazo)+' (Brasília)'
  $('texto').textContent=x.texto
  $('aceitar').hidden=!!x.aceito
  $('baixar').hidden=!x.aceito
  $('recibo').textContent=x.aceito?'Aceite de '+x.assinante+' em '+data(x.aceito)+' (Brasília).':''
  if(x.pix&&/^[0-9a-f-]{36}$/i.test(x.pix)){
   $('pix').href='pagar.html#'+x.pix
   $('pix').hidden=false
  }
  $('mensagem').textContent=({paga:'Pagamento confirmado. Acesse o portal com a conta do aluno.',aguardando:'Aceite registrado. A vaga depende da confirmação do Pix.',revisar:'Pagamento em conferência. Fale com o professor antes de pagar novamente.',estornada:'Cobrança cancelada ou estornada. Fale com o professor.'})[x.estado]||''
  if(aceitar)$('mensagem').scrollIntoView({block:'center'})
 }catch{
  $('mensagem').textContent=aceitar?'Não foi possível confirmar o aceite. Atualize a situação e confira seu nome completo antes de tentar novamente.':'Confira o link, o e-mail e a validade da reserva. Se precisar, fale com o professor.'
 }finally{ocupado=false;botoes.forEach(b=>b.disabled=false)}
}
$('identificar').onsubmit=e=>{e.preventDefault();email=$('email').value.trim();consultar()}
$('aceitar').onsubmit=e=>{e.preventDefault();consultar(true)}
$('atualizar').onclick=()=>consultar()
$('baixar').onclick=()=>{
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([doc.nome+'\n'+doc.texto+'\n'+$('recibo').textContent+'\n'+doc.hash],{type:'text/plain;charset=utf-8'}))
 a.download='matricula-2027.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
}
