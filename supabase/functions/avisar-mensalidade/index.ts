import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { asaasRequest, uuid } from '../_shared/asaas-portal.mjs';
import { aviso } from './modelo.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const token = Deno.env.get('WHATSAPP_PORTAL_TOKEN');
const brasileiro = '1535282592992427';

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response(null,{status:405});
  if (!token || Deno.env.get('ASAAS_ENVIRONMENT') !== 'production') return new Response(null,{status:503});
  const ticket = (await request.json().catch(() => null))?.ticket;
  if (!uuid(ticket)) return new Response(null,{status:403});
  const {data:fatura,error} = await db.rpc('reservar_aviso',{ticket});
  if (error || !fatura) return new Response(null,{status:403});
  let resultado = 'consulta_falhou';
  try {
    const payment = !fatura.asaas_payment_id ? null : await asaasRequest('/payments/' + fatura.asaas_payment_id);
    const body = aviso(fatura,payment);
    resultado = 'suprimido';
    if (body) {
      // Uma resposta perdida pode representar envio aceito. Evitar duplicação.
      resultado = 'incerto';
      const response = await fetch('https://graph.facebook.com/v27.0/' + brasileiro + '/messages',{
        method:'POST', headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
        body:JSON.stringify(body),signal:AbortSignal.timeout(10000),
      });
      const meta = await response.json();
      if (response.ok && meta.messages?.[0]?.id) resultado = 'aceito';
      else if (!response.ok) resultado = 'erro_meta_' + (Number(meta.error?.code) || response.status);
    }
  } catch {
    console.error('Falha no aviso',resultado);
  }
  const saved = await db.rpc('finalizar_aviso',{ticket,resultado});
  return Response.json({resultado},{status:saved.error ? 503 : 200});
});
