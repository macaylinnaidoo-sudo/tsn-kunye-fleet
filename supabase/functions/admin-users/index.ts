// Admin user management: only a signed-in admin can create users or reset passwords.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['admin', 'dispatcher', 'driver', 'client'];

// South African numbers to +27 format (082 123 4567 becomes +27821234567).
function toE164(raw: unknown): string {
  const s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('+')) return s;
  if (s.startsWith('27')) return `+${s}`;
  if (s.startsWith('0')) return `+27${s.slice(1)}`;
  return `+27${s}`;
}

function tempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return json({ error: 'Sign in first' }, 401);
    const { data: me } = await userDb.from('profiles').select('role').eq('id', user.id).single();
    if (me?.role !== 'admin') return json({ error: 'Only an admin can manage users' }, 403);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json();

    if (body.action === 'create') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const phone = toE164(body.phone);
      const full_name = String(body.full_name ?? '').trim();
      const role = String(body.role ?? '');
      if (!ROLES.includes(role)) return json({ error: 'Unknown role' }, 400);
      if (!full_name) return json({ error: 'Enter their name' }, 400);
      if (role !== 'admin' && !body.company_id) return json({ error: 'Choose a company' }, 400);

      // Drivers sign in with their cell number and an SMS code, so they need no email or password.
      if (role === 'driver' && !email) {
        if (phone.length < 11) return json({ error: 'Enter a valid cell number for the driver' }, 400);
        const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true, user_metadata: { full_name } });
        if (error) return json({ error: error.message }, 400);
        await db.from('profiles').update({ full_name, role, company_id: body.company_id ?? null, phone }).eq('id', data.user.id);
        return json({ id: data.user.id, phone });
      }

      if (!email.includes('@')) return json({ error: 'Enter a valid email' }, 400);
      const password = tempPassword();
      const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
      if (error) return json({ error: error.message }, 400);
      await db.from('profiles').update({ full_name, role, company_id: body.company_id ?? null, phone: phone || null }).eq('id', data.user.id);
      return json({ id: data.user.id, email, password });
    }

    if (body.action === 'reset') {
      const { data: target } = await db.auth.admin.getUserById(body.id);
      if (target?.user && !target.user.email) return json({ error: 'This driver signs in with an SMS code, so there is no password to reset' }, 400);
      const password = tempPassword();
      const { error } = await db.auth.admin.updateUserById(body.id, { password });
      if (error) return json({ error: error.message }, 400);
      return json({ password });
    }

    if (body.action === 'disable') {
      const { error } = await db.auth.admin.updateUserById(body.id, { ban_duration: body.enable ? 'none' : '876000h' });
      if (error) return json({ error: error.message }, 400);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
