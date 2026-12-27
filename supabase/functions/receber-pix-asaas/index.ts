import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { timingSafeEqual } from 'node:crypto';
import { asaasId, asaasRequest, reconcileReceipt, uuid } from '../_shared/asaas-portal.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const secret = Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '';
const accepted = new Set(['PAYMENT_RECEIVED', 'PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED']);
const reply = (status: number) => Response.json({ ok: status === 200 }, { status });

Deno.serve(async request => {
  if (request.method !== 'POST') return reply(405);
  if (secret.length < 24) return reply(503);
  const token = new TextEncoder().encode(request.headers.get('asaas-access-token') ?? '');
  const expected = new TextEncoder().encode(secret);
  if (token.length !== expected.length || !timingSafeEqual(token, expected)) return reply(403);

  const event = await request.json().catch(() => null);
  if (!event || typeof event.event !== 'string') return reply(400);
  if (!accepted.has(event.event)) return reply(200);
  if (!asaasId(event.payment?.id, 'pay')) return reply(400);

  try {
    const payment = await asaasRequest('/payments/' + event.payment.id);
    if (!uuid(payment.externalReference)) return reply(200);
    const { data: invoice, error } = await db.from('mensalidades')
      .select('id,asaas_payment_id,asaas_cliente_id,valor_centavos')
      .eq('id', payment.externalReference).maybeSingle();
    if (error) throw error;
    if (!invoice) return reply(200);
    if (!invoice.asaas_payment_id) return reply(503);
    await reconcileReceipt(db, payment, invoice);
    return reply(200);
  } catch {
    return reply(503);
  }
});
