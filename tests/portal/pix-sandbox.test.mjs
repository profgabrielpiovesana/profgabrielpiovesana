import assert from 'node:assert/strict';
import test from 'node:test';
import { createHandler } from '../../supabase/functions/testar-pix-asaas/handler.mjs';

const request = body => new Request('https://example.test', {
  method: 'POST',
  body: JSON.stringify(body),
});

test('Pix de teste exige professor e rejeita chave de produção', async () => {
  const fetchAsaas = () => assert.fail('Não deve consultar o Asaas');
  const input = { action: 'criar', customerId: 'cus_123' };
  const denied = createHandler({ isProfessor: () => false, fetchAsaas });
  assert.equal((await denied(request(input))).status, 403);
  const production = createHandler({ apiKey: '$aact_prod_teste', isProfessor: () => true, fetchAsaas });
  assert.equal((await production(request(input))).status, 503);
});

test('cria Pix de R$ 175 e só confirma após recebimento', async () => {
  let status = 'PENDING';
  const handler = createHandler({
    apiKey: '$aact_hmlg_teste',
    isProfessor: () => true,
    fetchAsaas(url, options) {
      assert.equal(new URL(url).hostname, 'api-sandbox.asaas.com');
      if (options.method === 'POST') {
        const body = JSON.parse(options.body);
        assert.equal(body.value, 175);
        assert.equal(body.billingType, 'PIX');
      }
      return Response.json({
        id: 'pay_0_123', status, value: 175, billingType: 'PIX', externalReference: 'portal-pix-sandbox',
      });
    },
  });
  assert.equal((await handler(request({ action: 'criar', customerId: 'cus_123' }))).status, 201);
  const lookup = () => handler(request({ action: 'consultar', paymentId: 'pay_0_123' }));
  assert.equal((await (await lookup()).json()).recebido, false);
  status = 'RECEIVED';
  assert.equal((await (await lookup()).json()).recebido, true);
});
