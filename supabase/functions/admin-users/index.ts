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

// South African numbers to +27 format (082 123 4567 becomes +27821234567). Same rules as app/src/lib.js.
function toE164(raw: unknown): string {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) s = s.startsWith('27') ? `+${s}` : `+27${s.replace(/^0/, '')}`;
  if (s.startsWith('+270')) s = `+27${s.slice(4)}`;
  return s;
}
function isValidPhone(e164: string): boolean {
  if (e164.startsWith('+27')) return /^\+27\d{9}$/.test(e164);
  return /^\+[1-9]\d{7,14}$/.test(e164);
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
    const { data: me } = await userDb.from('profiles').select('role, company_id').eq('id', user.id).single();
    const body = await req.json();
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

    // A transporter's control room may add drivers to its own company and reset its own drivers' passwords.
    if (me?.role === 'dispatcher' && me.company_id) {
      const { data: co } = await db.from('companies').select('status').eq('id', me.company_id).single();
      if (co?.status !== 'active') return json({ error: 'Your account is waiting for approval by TSN Kunye. You can add drivers once it is approved.' }, 403);
      if (body.action === 'create') {
        body.role = 'driver';
        body.company_id = me.company_id;
        body.email = '';
      } else if (body.action === 'reset') {
        const { data: target } = await db.from('profiles').select('role, company_id').eq('id', body.id).maybeSingle();
        if (target?.role !== 'driver' || target.company_id !== me.company_id) return json({ error: 'You can only reset your own drivers' }, 403);
      } else return json({ error: 'Only an admin can do that' }, 403);
    } else if (me?.role !== 'admin') return json({ error: 'Only an admin can manage users' }, 403);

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
        if (!isValidPhone(phone)) return json({ error: 'Enter a valid cell number for the driver' }, 400);
        // DRIVER_LOGIN=sms: SMS codes only. Otherwise (POC default, no SMS costs): cell number + password,
        // using a made-up address from the number that is never emailed. The phone is stored on the account
        // either way, so switching to SMS later needs no change to existing drivers.
        const smsOnly = Deno.env.get('DRIVER_LOGIN') === 'sms';
        const password = smsOnly ? undefined : tempPassword();
        const login = smsOnly
          ? { phone, phone_confirm: true }
          : { phone, phone_confirm: true, email: `${phone.replace(/^\+/, '')}@drivers.tsnkunye.co.za`, email_confirm: true, password };
        const { data, error } = await db.auth.admin.createUser({ ...login, user_metadata: { full_name } });
        if (error) return json({ error: error.message }, 400);
        const { error: profileErr } = await db.from('profiles').update({ full_name, role, company_id: body.company_id ?? null, phone }).eq('id', data.user.id);
        if (profileErr) {
          await db.auth.admin.deleteUser(data.user.id);
          return json({ error: profileErr.message }, 400);
        }
        return json({ id: data.user.id, phone, password });
      }

      if (!email.includes('@')) return json({ error: 'Enter a valid email' }, 400);
      const password = tempPassword();
      const { data, error } = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name } });
      if (error) return json({ error: error.message }, 400);
      const { error: profileErr } = await db.from('profiles').update({ full_name, role, company_id: body.company_id ?? null, phone: phone || null }).eq('id', data.user.id);
      if (profileErr) {
        await db.auth.admin.deleteUser(data.user.id);
        return json({ error: profileErr.message }, 400);
      }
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

    if (body.action === 'login_types') {
      // Which accounts sign in by SMS code (no email on the sign-in account), so the Users list shows the right button.
      const sms: string[] = [];
      for (let page = 1; page < 50; page++) {
        const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) return json({ error: error.message }, 400);
        for (const u of data.users) if (!u.email && u.phone) sms.push(u.id);
        if (data.users.length < 1000) break;
      }
      return json({ sms });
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
