import { payloadEmissao } from './asaas-portal.mjs';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.75.0';
import { asaasId, asaasRequest, matchesInvoice } from './asaas-portal.mjs';
type Invoice = { id: string; asaas_cliente_id: string; valor_centavos: number; vencimento: string; competencia: string | null; descricao_avulsa?: string | null };

export async function issue(db: SupabaseClient, saved: Invoice) {
  const payload = payloadEmissao(saved);
  if (saved.competencia && !saved.descricao_avulsa && payload.dueDate > saved.vencimento) {
    const { data, error } = await db.rpc('vencimento_emissao40', { fatura: saved.id });
    if (error || !data || data < payload.dueDate) throw new Error('calendario_indisponivel');
    payload.dueDate = data;
  }
  const { data: claim, error: claimError } = await db.from('mensalidades')
    .update({ emissao_iniciada_em: new Date().toISOString() })
    .eq('id', saved.id).is('emissao_iniciada_em', null).select('id').maybeSingle();
  if (claimError) throw claimError;
  let payment;
  if (claim) {
    payment = await asaasRequest('/payments', payload);
  } else {
    const results = await asaasRequest('/payments?externalReference=' + saved.id);
    const found = results.data?.filter((item: { externalReference: string }) => item.externalReference === saved.id);
    if (found?.length !== 1) return null;
    payment = found[0];
  }
  if (payment?.deleted || !asaasId(payment?.id, 'pay') || !matchesInvoice(payment, { ...saved, asaas_payment_id: payment.id })) {
    throw new Error('cobranca_divergente');
  }
  const link = new URL(payment.invoiceUrl);
  if (link.protocol !== 'https:' || link.username || link.password ||
      !['www.asaas.com', 'asaas.com', 'sandbox.asaas.com'].includes(link.hostname)) {
    throw new Error('link_asaas_invalido');
  }
  // Na recuperação, vale o prazo confirmado pelo provedor, nunca o dia do replay.
  const retro = saved.competencia && !saved.descricao_avulsa && payment.dueDate > saved.vencimento
    ? { vencimento_anterior41: saved.vencimento, vencimento: payment.dueDate }
    : {};
  const { error: updateError } = await db.from('mensalidades')
    .update({ asaas_payment_id: payment.id, fatura_url: link.href, ...retro }).eq('id', saved.id).is('cancelada_em', null);
  if (updateError) throw updateError;
  return link.href;
}

