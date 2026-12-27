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

import { aviso } from '../../supabase/functions/avisar-mensalidade/modelo.mjs';
test('avisos com link do Asaas e validação de Pix', () => {
  const f = {...invoiceInput(provision).invoice, id: provision.aluno_id, asaas_payment_id:'pay_1',
    fatura_url:'https://www.asaas.com/i/abc123', whatsapp:'31912345678'};
  const p = {id:'pay_1',externalReference:f.id, customer:f.asaas_cliente_id, billingType:'PIX',
    status:'PENDING',value:175,invoiceUrl:f.fatura_url,dueDate:f.vencimento};
  for (const [dia,nome] of [[-5,'cinco_dias'],[0,'hoje'],[3,'bloqueada']]) {
    const body = aviso({...f,dia},p);
    assert.equal(body.template.name,'mensalidade_'+nome+'_v2');
    assert.deepEqual(body.template.components[0].parameters.map(param => param.text),
      ['dezembro de 2026', '11/12/2026', f.fatura_url]);
    assert.equal(body.to,'5531912345678');
  }
  assert.equal(aviso({...f,dia:1},p),null);
  for (const status of ['CONFIRMED','RECEIVED','REFUNDED','CHARGEBACK_REQUESTED']) {
    assert.equal(aviso({...f,dia:0},{...p,status}),null);
  }
  assert.equal(receiptAction({...p,status:'CONFIRMED'},f),null);
  assert.equal(receiptAction({...p,status:'RECEIVED'},f),'received');
  assert.equal(receiptAction({...p,billingType:'CREDIT_CARD',status:'RECEIVED'},f),null);
});

test('primeiro aviso usa somente o link de adesão do portal antes do cadastro', () => {
  const f = {...invoiceInput(provision).invoice, asaas_cliente_id:null, dia:-5,
    fatura_url:'https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#'+provision.aluno_id,
    whatsapp:'31912345678'};
  assert.equal(aviso(f,null).template.components[0].parameters[2].text,f.fatura_url);
  assert.equal(aviso({...f,fatura_url:f.fatura_url.replace('github.io','example.com')},null),null);
  assert.equal(aviso({...f,asaas_cliente_id:'cus_123'},null),null);
});

import { pixPayload } from '../../supabase/functions/_shared/asaas-portal.mjs';
test('Pix aplica encargos sobre o valor de cada mês sem antecipar o acréscimo', () => {
  for (const valor_centavos of [33000, 16500]) {
    const p = pixPayload({...invoiceInput(provision).invoice, valor_centavos, id: provision.aluno_id});
    assert.deepEqual(p.fine, { type: 'PERCENTAGE', value: 2 });
    assert.deepEqual(p.interest, { value: 1 });
    assert.equal(p.value, valor_centavos / 100);
    assert.equal(p.dueDate, provision.vencimento);
    assert.equal(p.billingType, 'PIX');
  }
});

import { payloadEmissao, devolvido } from '../../supabase/functions/_shared/asaas-portal.mjs';

test('Pix retroativo preserva o contrato e usa a data de São Paulo sem modificar a cobrança futura', () => {
  const saved = invoiceInput(provision).invoice;
  const p = payloadEmissao(saved,new Date('2026-12-28T02:59Z'));
  assert.equal(p.dueDate,'2026-12-27');
  assert.equal(saved.vencimento,'2026-12-11');
  assert.equal(p.fine.value,2);
  assert.equal(p.interest.value,1);
  assert.equal(payloadEmissao(saved,new Date('2026-12-01T12:00Z')).dueDate,saved.vencimento);
});

test('estorno parcial DONE continua RECEIVED no Sandbox e não revoga a matrícula', () => {
  const invoice = {...invoiceInput(provision).invoice, id:'ref', asaas_payment_id:'pay_test'};
  const pix = {...pixPayload(invoice),externalReference:'ref',id:'pay_test',status:'RECEIVED',
    refunds:[{status:'DONE',value:10},{status:'PENDING',value:5}]};
  assert.equal(receiptAction(pix,invoice),'partial');
  assert.equal(devolvido(pix),1000);
  assert.equal(receiptAction({...pix,status:'PARTIALLY_REFUNDED'},invoice),'partial');
  assert.equal(receiptAction({...pix,customer:'outro'},invoice),null);
  pix.refunds.push({status:'DONE',value:165});
  assert.equal(receiptAction(pix,invoice),'refunded');
});

import { reconcileReceipt } from '../../supabase/functions/_shared/asaas-portal.mjs';

test('conciliação recupera estornos sem webhook, sem regredir total nem sobrescrever a baixa', async () => {
  const invoice = {...invoiceInput(provision).invoice, id:'ref', asaas_payment_id:'pay_test'};
  const pix = {...pixPayload(invoice), externalReference:'ref',id:'pay_test',status:'RECEIVED'};
  const row = {...invoice, pago_em:'original', estornado_em:null,devolvido_centavos:0};
  const db = {from: () => ({update: updates => {
    let match = true;
    return {
      eq(k,v){ match &&= row[k]===v; return this; },
      is(k,v){ return this.eq(k,v); },
      lt(k,v){ match &&= row[k]<v; return this; },
      then(resolve){ if(match) Object.assign(row,updates); resolve({error:null}); },
    };
  }})};
  const partial = value => reconcileReceipt(db,{...pix,refunds:[{status:'DONE',value}]},invoice);
  for(const value of [10,20,20,10]) await partial(value);
  assert.equal(row.devolvido_centavos,2000);
  assert.equal(row.pago_em,'original');
  assert.equal(row.estornado_em,null);
  await reconcileReceipt(db,{...pix,status:'REFUNDED'},invoice);
  assert.ok(row.estornado_em);
  await partial(50);
  assert.equal(row.devolvido_centavos,17500);
  row.devolvido_centavos=0;
  row.estornado_em=row.pago_em=null;
  await partial(10);
  assert.ok(row.pago_em);
  assert.equal(row.devolvido_centavos,1000);
});
