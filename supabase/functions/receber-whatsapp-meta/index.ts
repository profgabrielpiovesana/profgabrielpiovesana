import { whatsappWebhook } from './webhook.mjs';

Deno.serve(whatsappWebhook({
  verifyToken: Deno.env.get('META_WHATSAPP_VERIFY_TOKEN'),
  appSecret: Deno.env.get('META_WHATSAPP_APP_SECRET'),
  report: event => console.info(JSON.stringify(event)),
}));
