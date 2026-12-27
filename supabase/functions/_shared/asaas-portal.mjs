export const uuid = value => typeof value === 'string' &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);

export const asaasId = (value, prefix) => typeof value === 'string' &&
  value.startsWith(prefix + '_') && /^[a-z0-9_]+$/i.test(value);

export async function asaasRequest(path, body) {
  const environment = Deno.env.get('ASAAS_ENVIRONMENT');
  const sandbox = environment === 'sandbox';
  const key = Deno.env.get(sandbox ? 'ASAAS_SANDBOX_API_KEY' : 'ASAAS_API_KEY');
  if (!(sandbox || environment === 'production') ||
      !key?.startsWith(sandbox ? '$aact_hmlg_' : '$aact_prod_')) {
    throw new Error('ambiente_asaas_invalido');
  }
  const host = sandbox ? 'api-sandbox.asaas.com' : 'api.asaas.com';
  const response = await fetch('https://' + host + '/v3' + path, {
    method: body ? 'POST' : 'GET',
    headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'PortalGabriel' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('falha_asaas');
  return response.json();
}

export function pixPayload(saved) {
  return {
    fine: { type: 'PERCENTAGE', value: 2 },
    interest: { value: 1 },
    customer: saved.asaas_cliente_id, billingType: 'PIX', value: saved.valor_centavos / 100,
    dueDate: saved.vencimento, externalReference: saved.id, description: saved.descricao_avulsa || 'Mensalidade ' + saved.competencia.slice(0, 7),
  };
}

export function matchesInvoice(payment, invoice) {
  return payment?.id === invoice.asaas_payment_id &&
    payment.externalReference === invoice.id &&
    payment.customer === invoice.asaas_cliente_id &&
    payment.billingType === 'PIX' &&
    Math.round((payment.originalValue ?? payment.value) * 100) === invoice.valor_centavos &&
    Math.round(payment.value * 100) >= invoice.valor_centavos;
}

// Só muda o prazo do Pix novo. A competência e o vencimento contratual ficam no portal.
export function payloadEmissao(saved, now = new Date()) {
  const hoje = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo'}).format(now);
  const payload = pixPayload(saved);
  if (payload.dueDate < hoje) payload.dueDate = hoje;
  return payload;
}

export function devolvido(payment) {
  const total = (payment.refunds ?? []).reduce((sum, refund) => {
    if (refund.status !== 'DONE') return sum;
    const cents = Math.round(Number(refund.value) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('estorno_invalido');
    return sum + cents;
  }, 0);
  if (total > Math.round(payment.value * 100)) throw new Error('estorno_divergente');
  return total;
}

export function receiptAction(payment, invoice) {
  if (!matchesInvoice(payment, invoice)) return null;
  if (payment.status === 'REFUNDED') return 'refunded';
  if (['RECEIVED','PARTIALLY_REFUNDED'].includes(payment.status)) {
    const total = devolvido(payment);
    if (total === Math.round(payment.value * 100)) return 'refunded';
    if (total > 0) return 'partial';
    if (payment.status === 'RECEIVED') return 'received';
  }
  return null;
}

export function invoiceInput(input) {
  const { aluno_id, competencia, vencimento, valor_centavos, asaas_cliente_id, responsavel } = input ?? {};
  const validDate = value => typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  const nome = typeof responsavel?.nome === 'string' && responsavel.nome.trim();
  const email = typeof responsavel?.email === 'string' && responsavel.email.trim();
  if (!uuid(aluno_id) || !validDate(competencia) || !competencia.endsWith('-01') || !validDate(vencimento) ||
      vencimento.slice(0, 7) !== competencia.slice(0, 7) ||
      !Number.isSafeInteger(valor_centavos) || valor_centavos < 500 || valor_centavos > 1_000_000 ||
      !asaasId(asaas_cliente_id, 'cus') || !nome || nome.length > 120 ||
      (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) ||
      'whatsapp' in responsavel || 'whatsapp_autorizado' in responsavel) return null;
  const [year, month, day] = vencimento.split('-').map(Number);
  const lastDayOfNextMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const renewalDay = Math.min(day, lastDayOfNextMonth);
  // The student keeps access through the due day and the next two days in São Paulo.
  const acesso_ate = new Date(Date.UTC(year, month, renewalDay + 3, 3)).toISOString();
  return {
    invoice: { aluno_id, competencia, vencimento, valor_centavos, asaas_cliente_id, acesso_ate },
    contact: { aluno_id, nome, email: email || null },
  };
}

// Caminho único para webhook, consulta agendada e sincronização docente.
export async function reconcileReceipt(db, payment, invoice) {
  const action = receiptAction(payment, invoice);
  if (payment.status === 'PARTIALLY_REFUNDED' && !action) throw new Error('estorno_incompleto');
  if (action === 'partial') {
    // O acumulado nunca diminui por reenvio fora de ordem.
    const total = devolvido(payment);
    const { error } = await db.from('mensalidades').update({ devolvido_centavos: total })
      .eq('id', invoice.id).eq('asaas_payment_id', payment.id).is('estornado_em', null).lt('devolvido_centavos', total);
    if (error) throw error;
  }
  if (action === 'received' || action === 'partial') {
    const { error } = await db.from('mensalidades').update({ pago_em: new Date().toISOString(), cancelada_em: null })
      .eq('id', invoice.id).eq('asaas_payment_id', payment.id).is('pago_em', null).is('estornado_em', null);
    if (error) throw error;
  } else if (action === 'refunded') {
    const { error } = await db.from('mensalidades').update({ estornado_em: new Date().toISOString(), devolvido_centavos: Math.round(payment.value * 100) })
      .eq('id', invoice.id).eq('asaas_payment_id', payment.id).is('estornado_em', null);
    if (error) throw error;
  }
  return action;
}
