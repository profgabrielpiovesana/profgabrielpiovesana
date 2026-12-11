const sandboxBaseUrl = 'https://api-sandbox.asaas.com/v3';

export function createHandler({ apiKey, isProfessor, fetchAsaas = fetch }) {
  async function callAsaas(path, body) {
    const response = await fetchAsaas(sandboxBaseUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        access_token: apiKey,
        'Content-Type': 'application/json',
        'User-Agent': 'PortalGabriel/PixSandbox',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error('Falha na API de testes do Asaas.');
    return response.json();
  }

  return async request => {
    const reply = (data, status = 200) => Response.json(data, {
      status,
      headers: { 'Cache-Control': 'no-store' },
    });
    const fail = (error, status) => reply({ error }, status);

    if (request.method !== 'POST') return fail('Use POST.', 405);
    if (!await isProfessor(request)) return fail('Acesso restrito ao professor.', 403);
    if (!apiKey?.startsWith('$aact_hmlg_')) {
      return fail('Configure ASAAS_SANDBOX_API_KEY com uma chave do Sandbox.', 503);
    }

    const input = await request.json().catch(() => null);
    try {
      if (input?.action === 'criar' &&
          typeof input.customerId === 'string' && /^cus_[a-z0-9_]+$/i.test(input.customerId)) {
        const dueDate = new Intl.DateTimeFormat('sv-SE', {
          timeZone: 'America/Sao_Paulo',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format();
        const payment = await callAsaas('/payments', {
          customer: input.customerId,
          billingType: 'PIX',
          value: 175,
          dueDate,
          description: 'Teste do portal: mensalidade de dezembro',
          externalReference: 'portal-pix-sandbox',
        });
        return reply({ id: payment.id, invoiceUrl: payment.invoiceUrl, status: payment.status }, 201);
      }

      if (input?.action === 'consultar' &&
          typeof input.paymentId === 'string' && /^pay_[a-z0-9_]+$/i.test(input.paymentId)) {
        const payment = await callAsaas('/payments/' + input.paymentId);
        if (payment.externalReference !== 'portal-pix-sandbox') {
          return fail('Cobrança de teste não encontrada.', 404);
        }
        return reply({
          id: payment.id,
          status: payment.status,
          recebido: payment.billingType === 'PIX' && payment.status === 'RECEIVED' && payment.value === 175,
        });
      }

      return fail('Informe uma ação e um identificador válido.', 400);
    } catch {
      return fail('Falha ao acessar o Sandbox do Asaas. Confira o painel antes de repetir a criação.', 502);
    }
  };
}
