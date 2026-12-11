import assert from 'node:assert/strict';
import test from 'node:test';
import { invoiceInput, receiptAction } from '../../supabase/functions/_shared/asaas-portal.mjs';

const provision = {
  aluno_id: '11e41d10-81fd-4bf0-955d-ebf54c07211c',
  competencia: '2026-12-01',
  vencimento: '2026-12-11',
  valor_centavos: 17500,
  asaas_cliente_id: 'cus_123',
  responsavel: { nome: 'Teste' },
};

test('billing validates dates and authorization and keeps full December access at half price', () => {
  const { invoice, contact } = invoiceInput(provision);
  assert.equal(invoice.acesso_ate, '2027-01-14T03:00:00.000Z');
  assert.equal(invoiceInput({ ...provision, competencia: '2027-01-01', vencimento: '2027-01-31' }).invoice.acesso_ate, '2027-03-03T03:00:00.000Z');
  assert.equal(invoice.valor_centavos, 17500);
  assert.deepEqual(contact, { aluno_id: provision.aluno_id, nome: 'Teste', email: null });
  assert.equal(invoiceInput({ ...provision, vencimento: '2026-12-32' }), null);
  assert.equal(invoiceInput({ ...provision, vencimento: '2027-01-01' }), null);
  assert.equal(invoiceInput({ ...provision, responsavel: { nome: 'Teste', whatsapp_autorizado: true } }), null);
});

test('only the matching received Pix activates access, and a refund invalidates it', () => {
  const invoice = { ...invoiceInput(provision).invoice, id: provision.aluno_id, asaas_payment_id: 'pay_123' };
  const pix = { id: 'pay_123', externalReference: invoice.id, value: 175, customer: 'cus_123', billingType: 'PIX' };
  assert.equal(receiptAction({ ...pix, status: 'PENDING' }, invoice), null);
  assert.equal(receiptAction({ ...pix, status: 'CONFIRMED' }, invoice), null);
  assert.equal(receiptAction({ ...pix, status: 'RECEIVED' }, invoice), 'received');
  assert.equal(receiptAction({ ...pix, status: 'REFUNDED' }, invoice), 'refunded');
  assert.equal(receiptAction({ ...pix, originalValue: 175, value: 180, status: 'RECEIVED' }, invoice), 'received');
  assert.equal(receiptAction({ ...pix, originalValue: 160, value: 175, status: 'RECEIVED' }, invoice), null);
  assert.equal(receiptAction({ ...pix, value: 350, status: 'RECEIVED' }, invoice), null);
});

import { billingDates } from '../../scripts/portal/planos.mjs';
test('emissão cinco dias corridos antes, sem deriva após fevereiro', () => {
  assert.deepEqual(billingDates('2027-02', 5), { due:'2027-02-05', issue:'2027-01-31' });
  assert.deepEqual(billingDates('2027-01', 1), { due:'2027-01-01', issue:'2026-12-27' });
  for (const day of [29,30,31]) assert.equal(billingDates('2027-02', day).due,'2027-02-28');
  assert.equal(billingDates('2028-02', 31).issue,'2028-02-24');
  assert.equal(billingDates('2028-03', 31).due,'2028-03-31');
  assert.equal(billingDates('2027-02', 0), null);
  assert.equal(billingDates('2027-02', 32), null);
});
