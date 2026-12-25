import {proteger,ler} from './privado.mjs'
import {randomBytes,createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {preparar,aceitar,receber} from './fluxo.mjs'
import {cotar,resumo} from '../../../scripts/campanhas/proposta27.mjs'
const hash=t=>createHash('sha256').update(t).digest('hex')
function exigir(b,msg){if(!b)throw Error(msg)}
export function servico(pool,professor,{contrato,chave}={}){
 exigir(chave?.length===32&&contrato?.versao&&contrato.texto,'CONFIGURACAO_INCOMPLETA')
 async function transacao(fn){
  const c=await pool.connect()
  try{
   await c.query('begin')
   await c.query("select set_config('request.jwt.claim.sub',$1,true)",[professor])
   await c.query('select pg_advisory_xact_lock(26012027)')
   const um=async(sql,...args)=>(await c.query(sql,args)).rows[0]
   const r=await fn(um)
   await c.query('commit')
   return r
  }catch(e){await c.query('rollback');throw e}finally{c.release()}
 }
 const fila=(q,id)=>q('select *,clock_timestamp() as agora from private.fila27 where id=$1 for update',id)
 return {
  liberar:(id,d,beneficios={})=>transacao(async q=>{
   const a=await q('select user_id,nome from public.alunos where user_id=$1 and ativo for share',d.alunoId)
   exigir(a&&d.identidadeConferida===true,'CONFERIR_ALUNO')
   await q("select public.painel27($1,'reserva',$2)",id,d.turno??null)
   const r=await fila(q,id)
   const plano=cotar({...d,modalidade:r.modalidade},beneficios)
   const texto=[contrato.texto,'Aluno • '+a.nome,resumo({...d,modalidade:r.modalidade},plano),
    'Prazo da reserva em Brasília • '+r.prazo.toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo'})].join('\n')
   const p=preparar(r,{alunoId:a.user_id,identidadeConferida:true,horario:d.horario,inicio:d.inicio,
    frequencia:d.frequencia,valorAjustado:d.valorAjustado,...beneficios,menor:d.menor,
    signatarioId:d.signatarioId,responsavelValidado:d.responsavelValidado,pagadorId:d.pagadorId,
    versao:contrato.versao,texto},+r.agora)
   const token=randomBytes(32).toString('hex')
   await q('insert into private.propostas27(oferta,pedido,aluno,token_hash,documento) values($1,$2,$3,$4,$5)',r.oferta_id,id,a.user_id,hash(token),{p,plano})
   return {token,oferta:r.oferta_id,prazo:r.prazo,...plano}
  }),
  consultar:(token,signatario)=>transacao(async q=>{
   const x=await q('select documento,pedido from private.propostas27 where token_hash=$1',hash(token))
   exigir(x&&x.documento.p.signatario===signatario,'LINK_INVALIDO')
   const r=await fila(q,x.pedido),{p,plano}=x.documento
   exigir(r.oferta_id===p.oferta&&r.estado==='reserva'&&r.prazo>r.agora,'RESERVA_INATIVA')
   return {texto:p.texto,versao:p.versao,hash:p.hash,prazo:r.prazo,...plano}
  }),
  assinar:(token,signatario,d)=>transacao(async q=>{
   const x=await q('select documento,pedido from private.propostas27 where token_hash=$1',hash(token))
   exigir(x&&x.documento.p.signatario===signatario,'LINK_INVALIDO')
   const p=x.documento.p,r=await fila(q,x.pedido)
   exigir(r.oferta_id===p.oferta&&r.estado==='reserva'&&r.prazo>r.agora,'RESERVA_INATIVA')
   exigir(d.aceito===true,'ACEITE_OBRIGATORIO')
   const m=aceitar(p,signatario,d.hash,+r.agora)
   const dados={cpf:d.cpf,endereco:d.endereco,nome:d.nome??null}
   const previo=await q('select dados_restritos from private.aceites27 where oferta=$1',p.oferta)
   if(previo)exigir(isDeepStrictEqual(ler(chave,p.oferta,previo.dados_restritos.cofre),dados),'ACEITE_DIVERGENTE')
   const priv={cofre:proteger(chave,p.oferta,dados)}
   await q('insert into private.aceites27 values($1,$2,$3) on conflict do nothing',p.oferta,m,priv)
   return {chave:m.referenciaAceite,centavos:m.valores.total}
  }),
  // Somente adaptador interno de eventos confirmados, nunca uma rota do aluno.
  liquidar:(oferta,ev)=>transacao(async q=>{
   const anterior=await q('select * from private.recebimentos27 where liquidacao=$1',ev.id)
   {
    const pix=await q('select * from private.pix27 where oferta=$1 for update',oferta)
    exigir(pix&&pix.pagamento===ev.id&&!pix.estorno,'PIX_ENCERRADO')
    ev={...ev,pagoEm:anterior?.evento.pagoEm??+(await q('select clock_timestamp() agora')).agora}
   }
   if(anterior){
    exigir(anterior.oferta===oferta&&isDeepStrictEqual(anterior.evento,ev),'EVENTO_DIVERGENTE')
    return anterior.resultado
   }
   const x=await q('select a.documento m,p.documento doc from private.aceites27 a join private.propostas27 p using(oferta) where oferta=$1',oferta)
   exigir(x,'SEM_ACEITE')
   const r=await fila(q,x.m.pedido)
   const m=receber(x.m,r,ev,+r.agora)
   if(m.estado==='ativa'){
    await q("select public.painel27($1,'confirmado',null)",r.id)
    await q('insert into private.vinculos27(oferta,pedido,aluno,inicio,proxima) values($1,$2,$3,$4,$5)',oferta,r.id,m.aluno,m.inicio,x.doc.plano.proxima)
   }
   await q('update private.pix27 set estado=$2 where oferta=$1',oferta,m.estado==='ativa'?'pago':'revisar')
   const resultado={estado:m.estado}
   await q('insert into private.recebimentos27 values($1,$2,$3,$4)',ev.id,oferta,ev,resultado)
   return resultado
  }),
  painel:oferta=>transacao(async q=>{
   exigir((await q('select private.is_professor() ok')).ok,'ACESSO_NEGADO')
   return q(`select p.documento->'plano' plano, a.oferta is not null aceito,
    coalesce(v.ativo,false) and not exists(select from private.pix27 z where z.oferta=p.oferta and z.estorno is not null) and f.estado='confirmado' and f.oferta_id=p.oferta as ativo,
    coalesce(v.ativo,false) and not exists(select from private.pix27 z where z.oferta=p.oferta and z.estorno is not null) and f.estado='confirmado' and f.oferta_id=p.oferta and f.modalidade='individual' biblioteca,
    exists(select from private.pix27 z where z.oferta=p.oferta and z.estorno is not null) or exists(select 1 from private.recebimentos27 e where e.oferta=p.oferta and resultado->>'estado'='conferencia_manual') revisar,
    private.situacao27(f) situacao from private.propostas27 p join private.fila27 f on f.id=p.pedido
    left join private.aceites27 a using(oferta) left join private.vinculos27 v using(oferta)
    where p.oferta=$1`,oferta)
  })
 }
}
