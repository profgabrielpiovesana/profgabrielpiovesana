import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { asaasRequest, invoiceInput, uuid, matchesInvoice, receiptAction } from '../_shared/asaas-portal.mjs';

import { issue } from '../_shared/emitir.ts';
const url = Deno.env.get('SUPABASE_URL')!;
const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const origin = Deno.env.get('PORTAL_ALLOWED_ORIGIN');

type PendingInvoice = {
  id: string;
  asaas_payment_id: string;
  asaas_cliente_id: string;
  valor_centavos: number;
  cancelada_em: string | null;
};

async function synchronize(invoice: PendingInvoice) {
  const payment = await asaasRequest('/payments/' + invoice.asaas_payment_id);
  if (!matchesInvoice(payment, invoice)) throw new Error('cobranca_divergente');
  const action = receiptAction(payment, invoice);
  const received = action === 'received' || action === 'partial';
  const deleted = payment.deleted === true && !received;
  if (!received && !deleted && !invoice.cancelada_em) return false;
  if (!deleted && !received && !['PENDING','OVERDUE'].includes(payment.status)) return false;
  if (!deleted && !received && !/^https:\/\/(www\.|sandbox\.)?asaas\.com\/i\/[a-zA-Z0-9_-]+$/.test(payment.invoiceUrl)) {
    throw new Error('link_invalido');
  }
  const changes = received ? { pago_em: new Date().toISOString(), cancelada_em: null }
    : deleted ? { cancelada_em: invoice.cancelada_em ?? new Date().toISOString() }
    : { cancelada_em: null, fatura_url: payment.invoiceUrl };
  const { error } = await db.from('mensalidades').update(changes).eq('id', invoice.id)
    .eq('asaas_payment_id', payment.id).is('pago_em', null).is('estornado_em', null);
  if (error) throw error;
  return deleted;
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

  const consultation = request.headers.get('x-consulta-pix');
  if (consultation !== null) {
    if (!uuid(consultation)) return reply({},403);
    const {data,error} = await db.rpc('consumir_consulta_pix',{ticket:consultation});
    if (error || !data) return reply({},403);
    try {
      await synchronize(data);
      return reply({ok:true});
    } catch { return reply({},503); }
  }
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
      const link = await issue(db, data);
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
  if (body?.acao === 'sincronizar' || body?.acao === 'reemitir') {
    if (!uuid(body.aluno_id)) return reply({},400);
    try {
      const {data, error} = await db.from('mensalidades').select('*').eq('aluno_id',body.aluno_id)
        .is('pago_em',null).is('estornado_em',null).not('asaas_payment_id','is',null);
      if (error) throw error;
      if (body.acao === 'sincronizar') {
        for (const f of data) await synchronize(f);
        return reply({ok:true});
      }
      const f = data.find(item => item.id === body.id);
      if (!f?.cancelada_em || !Number.isSafeInteger(body.valor) || !body.vencimento ||
          !await synchronize(f)) return reply({},409);
      const replacement = await db.rpc('substituir_pix', {
        p_id:f.id, p_pagamento:f.asaas_payment_id, p_valor:body.valor, p_vencimento:body.vencimento,
      });
      if (replacement.error) return reply({},409);
      const link = await issue(db,replacement.data);
      return reply({ok:Boolean(link)},link ? 200 : 409);
    } catch { return reply({},503); }
  }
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
    if (saved.cancelada_em || saved.valor_centavos !== invoice.valor_centavos || saved.vencimento !== invoice.vencimento ||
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

    const link = await issue(db, saved);
    if (!link) return reply({ error: 'emissao_pendente_de_conciliacao' }, 409);
    return await issued(link);
  } catch {
    return reply({ error: 'falha_ao_emitir_mensalidade' }, 503);
  }
});
