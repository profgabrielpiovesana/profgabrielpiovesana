import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { asaasId, asaasRequest, invoiceInput, matchesInvoice, uuid } from '../_shared/asaas-portal.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const origin = Deno.env.get('PORTAL_ALLOWED_ORIGIN');

type Invoice = { id: string; asaas_cliente_id: string; valor_centavos: number; vencimento: string; competencia: string };

async function issue(saved: Invoice) {
  const { data: claim, error: claimError } = await db.from('mensalidades')
    .update({ emissao_iniciada_em: new Date().toISOString() })
    .eq('id', saved.id).is('emissao_iniciada_em', null).select('id').maybeSingle();
  if (claimError) throw claimError;
  let payment;
  if (claim) {
    payment = await asaasRequest('/payments', {
      customer: saved.asaas_cliente_id, billingType: 'PIX', value: saved.valor_centavos / 100,
      dueDate: saved.vencimento, externalReference: saved.id, description: 'Mensalidade ' + saved.competencia.slice(0, 7),
    });
  } else {
    const results = await asaasRequest('/payments?externalReference=' + saved.id);
    const found = results.data?.filter((item: { externalReference: string }) => item.externalReference === saved.id);
    if (found?.length !== 1) return null;
    payment = found[0];
  }
  if (!asaasId(payment?.id, 'pay') || !matchesInvoice(payment, { ...saved, asaas_payment_id: payment.id })) {
    throw new Error('cobranca_divergente');
  }
  const link = new URL(payment.invoiceUrl);
  if (link.protocol !== 'https:' || link.username || link.password ||
      !['www.asaas.com', 'asaas.com', 'sandbox.asaas.com'].includes(link.hostname)) {
    throw new Error('link_asaas_invalido');
  }
  const { error: updateError } = await db.from('mensalidades')
    .update({ asaas_payment_id: payment.id, fatura_url: link.href }).eq('id', saved.id);
  if (updateError) throw updateError;
  return link.href;
}

Deno.serve(async request => {
  const headers = {
    'Access-Control-Allow-Origin': origin ?? 'null',
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  const reply = (body: object, status = 200) => Response.json(body, { status, headers });
  const requestOrigin = request.headers.get('Origin');
  if (requestOrigin && (!origin || requestOrigin !== origin)) return reply({ error: 'origem_invalida' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'metodo_invalido' }, 405);

  // A scheduled request can only redeem a short-lived, single-use invoice ticket.
  const ticket = request.headers.get('x-pix-ticket');
  if (ticket !== null) {
    const id = (await request.json().catch(() => null))?.id;
    if (!uuid(id) || !uuid(ticket)) return reply({ error: 'acesso_restrito' }, 403);
    try {
      const { data, error } = await db.rpc('obter_emissao_pix', { p_id: id, p_chave: ticket });
      if (error || !data) return reply({ error: 'acesso_restrito' }, 403);
      if ((Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '').length < 24) return reply({ ok: false }, 503);
      const customer = await asaasRequest('/customers/' + data.asaas_cliente_id);
      if (customer?.id !== data.asaas_cliente_id || customer.deleted) return reply({ ok: false }, 400);
      const link = await issue(data);
      return reply({ ok: Boolean(link) }, link ? 200 : 409);
    } catch { return reply({ ok: false }, 503); }
  }

  const authorization = request.headers.get('Authorization');
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return reply({ error: 'acesso_restrito' }, 403);
  const session = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization! } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: { user }, error: authError } = await session.auth.getUser(token);
  if (authError || !user) return reply({ error: 'acesso_restrito' }, 403);
  const { data: professor, error: professorError } = await session.from('professores')
    .select('user_id').eq('user_id', user.id).maybeSingle();
  if (professorError || !professor) return reply({ error: 'acesso_restrito' }, 403);

  const body = await request.json().catch(() => null);
  const input = invoiceInput(body);
  if (!input) return reply({ error: 'dados_invalidos' }, 400);
  const { invoice, contact } = input;
  try {
    const plan = await session.rpc('plano_pix', { p_aluno: invoice.aluno_id });
    if (plan.error) throw plan.error;
    if (plan.data) return reply({ error: 'aluno_com_plano' }, 409);
    // Do not reserve the month if the customer lookup or configuration fails.
    if ((Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? '').length < 24) {
      return reply({ error: 'configuracao_incompleta' }, 503);
    }
    const customer = await asaasRequest('/customers/' + invoice.asaas_cliente_id);
    if (customer?.id !== invoice.asaas_cliente_id || customer.deleted) return reply({ error: 'dados_invalidos' }, 400);
    const { error } = await db.from('mensalidades').upsert(invoice, {
      onConflict: 'aluno_id,competencia', ignoreDuplicates: true,
    });
    if (error) throw error;
    const { data: saved, error: lookupError } = await db.from('mensalidades').select('*')
      .eq('aluno_id', invoice.aluno_id).eq('competencia', invoice.competencia).single();
    if (lookupError) throw lookupError;
    if (saved.valor_centavos !== invoice.valor_centavos || saved.vencimento !== invoice.vencimento ||
        saved.asaas_cliente_id !== invoice.asaas_cliente_id) return reply({ error: 'mensalidade_existente' }, 409);
    const { error: contactError } = await db.from('responsaveis_financeiros').upsert(contact);
    if (contactError) throw contactError;
    const issued = async (fatura_url: string) => {
      if (body.ativar_cobranca === true) {
        const { error } = await db.from('alunos').update({ cobranca_automatica: true }).eq('user_id', saved.aluno_id);
        if (error) throw error;
      }
      return reply({ id: saved.id, fatura_url });
    };
    if (saved.fatura_url) return await issued(saved.fatura_url);

    const link = await issue(saved);
    if (!link) return reply({ error: 'emissao_pendente_de_conciliacao' }, 409);
    return await issued(link);
  } catch {
    return reply({ error: 'falha_ao_emitir_mensalidade' }, 503);
  }
});
