// Núcleo de servidor, sem rota pública ou transporte padrão. Injetar clientes apenas no servidor.
// A reconciliação é interna. Nunca aceitar eventos, identidade ou benefícios do navegador.
import {aviso,termo as padrao} from '../../../scripts/campanhas/termo27.mjs'
import {createHash} from 'node:crypto'
import {ler,proteger,validCPF} from './privado.mjs'
import {servico} from './servico.mjs'
import {asaasId,matchesInvoice} from '../../functions/_shared/asaas-portal.mjs'
const exigir=(b,msg)=>{if(!b)throw Error(msg)}
const texto=(v,n=160)=>typeof v==='string'&&v.trim().length>=3&&v.length<=n
const digest=v=>createHash('sha256').update(v).digest('hex')
const dia=d=>new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo'}).format(d)

// Chamado apenas no servidor. O token do Supabase é validado a cada operação.
export function ponte({pool,auth,chave,termo=padrao,api}){
 exigir(typeof api==='function'&&chave?.length===32&&texto(termo?.texto,100000)&&texto(termo.versao),'CONFIGURACAO_INCOMPLETA')
 const contrato=Object.freeze({...termo})
 const um=async(sql,...args)=>(await pool.query(sql,args)).rows[0]
 async function usuario(token,prof=false){
  const {data,error}=await auth.getUser(token)
  const id=data?.user?.id
  exigir(!error&&id&&data.user.email_confirmed_at,'SESSAO_INVALIDA')
  if(prof)exigir(await um('select 1 from public.professores where user_id=$1',id),'ACESSO_NEGADO')
  return id
 }
 async function vincular(jwt,{pedido,aluno,email,nome,novo=false}){
  const prof=await usuario(jwt,true)
  const conta=await auth.admin.getUserById(aluno)
  exigir(!conta.error&&conta.data.user.id===aluno&&conta.data.user.email_confirmed_at&&texto(email)&&
   conta.data.user.email.toLowerCase()===email.trim().toLowerCase(),'IDENTIDADE_NAO_CONFERIDA')
  const c=await pool.connect()
  try{
   await c.query('begin')
   await c.query('select pg_advisory_xact_lock(26012027)')
   const q=async(sql,...args)=>(await c.query(sql,args)).rows[0]
   exigir(await q("select 1 from private.fila27 where id=$1 and estado in ('novo','atendimento') for update",pedido),'PEDIDO_INVALIDO')
   exigir(!await q('select 1 from public.professores where user_id=$1',aluno),'PERFIL_INVALIDO')
   const e=email.trim().toLowerCase()
   const anterior=await q('select aluno from private.identidades27 where pedido=$1',pedido)
   exigir(!anterior||anterior.aluno===aluno,'VINCULO_DIVERGENTE')
   if(novo&&!anterior){
    exigir(texto(nome)&&!await q('select 1 from public.alunos where lower(email)=$1 or user_id=$2',e,aluno),'CONFERIR_CADASTRO')
    await q('insert into public.alunos(user_id,email,nome,cobranca_automatica) values($1,$2,$3,true)',aluno,e,nome.trim())
   }
   exigir(await q('select 1 from public.alunos where user_id=$1 and lower(email)=$2 and ativo for share',aluno,e),'CONFERIR_ALUNO')
   await q('insert into private.identidades27(pedido,aluno,professor) values($1,$2,$3) on conflict do nothing',pedido,aluno,prof)
   await c.query('commit')
   return {aluno}
  }catch(e){await c.query('rollback');throw e}finally{c.release()}
 }
 async function liberar(jwt,pedido,d,beneficios){
  const prof=await usuario(jwt,true)
  exigir(texto(d.horario,120)&&typeof d.menor==='boolean'&&(!d.menor||d.responsavelValidado===true),'CONFERIR_CONDICOES')
  const x=await um('select aluno from private.identidades27 where pedido=$1 and professor=$2',pedido,prof)
  exigir(x&&d.identidadeConferida===true,'CONFERIR_ALUNO')
  for(const id of new Set([d.signatarioId,d.pagadorId])){
   const r=await auth.admin.getUserById(id)
   exigir(!r.error&&r.data.user.email_confirmed_at,'CONTA_NAO_CONFIRMADA')
  }
  return servico(pool,prof,{contrato,chave}).liberar(pedido,{...d,alunoId:x.aluno},beneficios)
 }
 async function assinar(jwt,link,d){
  const id=await usuario(jwt)
  exigir(texto(d.nome)&&texto(d.endereco,300)&&typeof d.cpf==='string'&&validCPF(d.cpf),'REVISAR_DADOS')
  await servico(pool,id,{contrato,chave}).assinar(link,id,d)
  return {aceito:true}
 }
 async function emitir(jwt,link,pagador){
  const id=await usuario(jwt)
  const x=await um(`select p.oferta,p.documento,a.dados_restritos,f.prazo
   from private.propostas27 p join private.aceites27 a using(oferta)
   join private.fila27 f on f.id=p.pedido and f.oferta_id=p.oferta
   where p.token_hash=$1 and f.estado='reserva' and f.prazo>clock_timestamp()`,digest(link))
  exigir(x&&x.documento.p.pagador===id,'PAGADOR_INVALIDO')
  const oferta=x.oferta
  const dados=id===x.documento.p.signatario?ler(chave,oferta,x.dados_restritos.cofre):pagador
  exigir(texto(dados?.nome)&&typeof dados.cpf==='string'&&validCPF(dados.cpf),'REVISAR_PAGADOR')
  const emitirUmaVez=await um('insert into private.pix27(oferta) values($1) on conflict do nothing returning oferta',oferta)
  // Em falha de transporte, só consultar. Não repetir um POST de resultado desconhecido.
  const buscar=async tipo=>{
   const lista=await api('/'+tipo+'?externalReference='+oferta)
   exigir(lista.data?.length===1&&!lista.hasMore&&lista.data[0].externalReference===oferta,'RECONCILIAR_PIX')
   return lista.data[0]
  }
  const cliente=emitirUmaVez?await api('/customers',{name:dados.nome,cpfCnpj:dados.cpf,notificationDisabled:true,externalReference:oferta}):await buscar('customers')
  exigir(asaasId(cliente.id,'cus')&&!cliente.deleted,'CLIENTE_INVALIDO')
  const valor=x.documento.plano.valores.total
  const pagamento=emitirUmaVez?await api('/payments',{externalReference:oferta,customer:cliente.id,billingType:'PIX',dueDate:dia(x.prazo),value:valor/100,description:'Matrícula '+x.documento.plano.competencia}):await buscar('payments')
  exigir(!pagamento.deleted&&asaasId(pagamento.id,'pay')&&matchesInvoice(pagamento,{id:oferta,asaas_cliente_id:cliente.id,asaas_payment_id:pagamento.id,valor_centavos:valor}),'PIX_DIVERGENTE')
  exigir(await um(`update private.pix27 set cliente=$2,pagamento=$3 where oferta=$1 and (pagamento is null or pagamento=$3) and estado='pendente' returning oferta`,oferta,cliente.id,pagamento.id),'PIX_ENCERRADO')
  const qr=await api('/payments/'+pagamento.id+'/pixQrCode')
  exigir(texto(qr.payload,2000),'PIX_INDISPONIVEL')
  return {pix:qr.payload,centavos:valor}
 }
 // Consumidor interno. Nunca confia em status ou valor do corpo do webhook.
 async function reconciliar(paymentId){
  exigir(asaasId(paymentId,'pay'),'PIX_INVALIDO')
  const x=await um(`select b.*,p.documento,a.documento aceito,i.professor
   from private.pix27 b join private.propostas27 p using(oferta)
   join private.aceites27 a using(oferta) join private.identidades27 i on i.pedido=p.pedido
   where b.pagamento=$1`,paymentId)
  exigir(x,'PIX_DESCONHECIDO')
  const pay=await api('/payments/'+paymentId)
  const centavos=x.documento.plano.valores.total
  exigir(matchesInvoice(pay,{id:x.oferta,asaas_cliente_id:x.cliente,asaas_payment_id:paymentId,valor_centavos:centavos}),'PIX_DIVERGENTE')
  if(['REFUNDED','PARTIALLY_REFUNDED'].includes(pay.status)||pay.deleted){
   await um(`update private.pix27 set estorno=coalesce(estorno,now()),estado='revisar' where oferta=$1 returning oferta`,x.oferta)
   return {estado:'revisar'}
  }
  exigir(pay.status==='RECEIVED'&&!x.estorno&&Math.round(pay.value*100)===centavos,'PAGAMENTO_NAO_CONFIRMADO')
  const ev={id:paymentId,confirmado:true,chave:x.aceito.referenciaAceite,centavos}
  return servico(pool,x.professor,{contrato,chave}).liquidar(x.oferta,ev)
 }
 async function copia(jwt,link){
  const id=await usuario(jwt)
  const x=await um(`select a.documento from private.aceites27 a join private.propostas27 p using(oferta)
    where p.token_hash=$1 and a.documento->>'signatario'=$2`,digest(link),id)
  exigir(x,'ACEITE_INEXISTENTE')
  const {texto,versao,hash,aceitoEm,valores}=x.documento
  return {texto,versao,hash,aceitoEm,valores}
 }
 async function divulgar(jwt,link,opcoes){
  const id=await usuario(jwt)
  const x=await um(`select a.oferta,a.documento from private.aceites27 a join private.propostas27 p using(oferta)
    where p.token_hash=$1 and a.documento->>'signatario'=$2`,digest(link),id)
  exigir(x&&Array.isArray(opcoes)&&opcoes.every(v=>['imagem','voz','depoimento','nome','anuncios'].includes(v)),'OPCOES_INVALIDAS')
  exigir(!opcoes.length||opcoes.some(v=>['imagem','voz','depoimento'].includes(v)),'SELECIONE_MATERIAL')
  exigir(!opcoes.length||x.documento.menor||x.documento.aluno===id,'AUTORIZACAO_DO_ALUNO')
  const registrado=await um('insert into private.divulgacao27(oferta,autor,opcoes,texto,revogado) select $1,$2,$3,$4,$5 where not exists(select from private.divulgacao27 where oferta=$1 and revogado) on conflict do nothing returning oferta',x.oferta,id,opcoes,aviso,!opcoes.length)
  if(opcoes.length){
   const salvo=await um('select opcoes,revogado from private.divulgacao27 where oferta=$1 order by revogado desc limit 1',x.oferta)
   exigir(!salvo.revogado,'AUTORIZACAO_REVOGADA')
   exigir(registrado||JSON.stringify(salvo.opcoes)===JSON.stringify(opcoes),'OPCOES_DIVERGENTES')
  }
 }
 return {vincular,liberar,assinar,emitir,reconciliar,copia,divulgar,
  consultar:async(jwt,link)=>{const id=await usuario(jwt);return {...await servico(pool,id,{contrato,chave}).consultar(link,id),aviso}},
  painel:async(jwt,oferta)=>servico(pool,await usuario(jwt,true),{contrato,chave}).painel(oferta)}
}
