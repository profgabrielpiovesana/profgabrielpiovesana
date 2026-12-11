import { createClient } from 'npm:@supabase/supabase-js@2.75.0';
import { createHandler } from './handler.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const publicKey = Deno.env.get('SUPABASE_ANON_KEY')!;

Deno.serve(createHandler({
  apiKey: Deno.env.get('ASAAS_SANDBOX_API_KEY'),
  async isProfessor(request: Request) {
    const authorization = request.headers.get('Authorization');
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return false;

    const client = createClient(url, publicKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: authorization! } },
    });
    const { data: { user }, error } = await client.auth.getUser(token);
    if (error || !user) return false;

    const { data, error: queryError } = await client.from('professores')
      .select('user_id').eq('user_id', user.id).maybeSingle();
    return !queryError && Boolean(data);
  },
}));
