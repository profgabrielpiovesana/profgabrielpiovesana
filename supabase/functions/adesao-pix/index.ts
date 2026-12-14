import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { asaasId, asaasRequest, uuid } from '../_shared/asaas-portal.mjs';
import { issue } from '../_shared/emitir.ts';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const headers = {
  'Access-Control-Allow-Origin': Deno.env.get('PORTAL_ALLOWED_ORIGIN') || 'null',
  'Access-Control-Allow-Headers': 'content-type,apikey',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control':'no-store',
};
const reply = (body:object,status=200)=>Response.json(body,{headers,status});

function validCPF(cpf:string) {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1+$/.test(cpf)) return false;
  return [9,10].every(n=>{
    let sum=0;
    for(let i=0;i<n;i++) sum+=Number(cpf[i])*(n+1-i);
    return (sum*10%11)%10===Number(cpf[n]);
  });
}

Deno.serve(async req=>{
  if(req.method==='OPTIONS') return new Response(null,{headers,status:204});
  if(req.method!=='POST') return reply({},405);
  const input=await req.json().catch(()=>null);
  if(!uuid(input?.token)) return reply({},404);
  async function read(p_acao:string,p_cliente:string|null=null){
    const {data,error}=await db.rpc('adesao_pix',{p_token:input.token,p_acao,p_cliente});
    if(error) throw error;
    return data;
  }
  try {
    let f=await read('ler');
    if(!f) return reply({},404);
    if(f.paga) return reply({paga:true});
    if(f.asaas_payment_id) return reply({link:f.fatura_url});
    if(!input.continuar) return reply({descricao:f.descricao_avulsa,valor:f.valor_centavos,vencimento:f.vencimento,cadastro:!f.asaas_cliente_id});
    if((Deno.env.get('ASAAS_WEBHOOK_TOKEN')||'').length<24) return reply({},503);
    if(!f.asaas_cliente_id){
      const name=typeof input.nome==='string'?input.nome.trim():'';
      const cpf=typeof input.cpf==='string'?input.cpf:'';
      if(!validCPF(cpf)||name.length<3||name.length>120) return reply({},400);
      f=await read('reservar');
      if(!f||f.paga) return reply({},409);
      if(!f.asaas_cliente_id){
        const ref = f.descricao_avulsa ? 'avulso_' + f.id : 'portal_' + f.aluno_id;
        const list=await asaasRequest('/customers?externalReference='+ref);
        if(!Array.isArray(list.data)||list.hasMore||list.data.length>1) return reply({},409);
        let customer=list.data[0];
        if(!customer && f.criar){
          customer=await asaasRequest('/customers',{name,cpfCnpj:cpf,externalReference:ref,notificationDisabled:true});
        }
        if(!asaasId(customer?.id,'cus')||customer.deleted||customer.externalReference!==ref) return reply({},409);
        f=await read('vincular',customer.id);
      }
    }
    if(!f?.asaas_cliente_id || f.paga) return reply({},409);
    const link=f.asaas_payment_id?f.fatura_url:await issue(db,f);
    return link?reply({link}):reply({},409);
  } catch { return reply({},503); }
});
