import { createHmac, timingSafeEqual } from 'node:crypto';

const encoder = new TextEncoder();
function equal(a, b) {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function whatsappWebhook({ verifyToken, appSecret, report }) {
  return async request => {
    if (request.method === 'GET') {
      if (!verifyToken) return new Response(null, { status: 503 });
      const params = new URL(request.url).searchParams;
      const challenge = params.get('hub.challenge');
      if (params.get('hub.mode') !== 'subscribe' || !challenge ||
          !equal(params.get('hub.verify_token') ?? '', verifyToken)) {
        return new Response(null, { status: 403 });
      }
      return new Response(challenge);
    }

    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (!appSecret) return new Response(null, { status: 503 });
    const body = new Uint8Array(await request.arrayBuffer());
    const signature = 'sha256=' + createHmac('sha256', appSecret).update(body).digest('hex');
    if (!equal(request.headers.get('x-hub-signature-256') ?? '', signature)) {
      return new Response(null, { status: 403 });
    }

    let event;
    try {
      event = JSON.parse(new TextDecoder().decode(body));
    } catch {
      return new Response(null, { status: 400 });
    }
    if (event?.object === 'whatsapp_business_account') {
      for (const entry of event.entry ?? []) {
        for (const change of entry.changes ?? []) {
          if (change.field !== 'messages') continue;
          const value = change.value;
          report({
            source: 'meta_whatsapp',
            incoming: value?.messages?.length ?? 0,
            delivery: (value?.statuses ?? []).map(({ status, errors }) => ({
              status,
              codes: (errors ?? []).map(error => error.code),
            })),
          });
        }
      }
    }
    return new Response(null, { status: 200 });
  };
}
