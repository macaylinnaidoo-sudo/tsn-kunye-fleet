// User management.
//  * TSN Kunye platform admin (role 'admin'): any login in any company.
//  * Company admin (role 'manager'): the people of its own company (control room, company admins, drivers).
//  * Control room (role 'dispatcher'): adds its own drivers and resets their passwords.
import { createClient } from 'npm:@supabase/supabase-js@2';

// Browsers may only call this from the TSNK Fleet website. The ALLOWED_ORIGIN function secret overrides it (e.g. for local testing).
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? 'https://fleet.tsnkunye.co.za';
const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['admin', 'manager', 'dispatcher', 'driver', 'client'];
const COMPANY_ROLES = ['manager', 'dispatcher', 'driver'];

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

// The assurance level of the caller's session, read from the access token (already checked by getUser above).
function sessionAal(req: Request): string | null {
  try {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))).aal ?? null;
  } catch { return null; }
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

    // Two-step login: platform admins and company admins who have set up an authenticator app must have
    // entered its code in this session (aal2) before they can manage logins. REQUIRE_ADMIN_MFA=1 makes it
    // compulsory for them even before they set one up.
    if (me?.role === 'admin' || me?.role === 'manager') {
      const hasFactor = (user.factors ?? []).some((f: { status?: string }) => f.status === 'verified');
      if ((hasFactor || Deno.env.get('REQUIRE_ADMIN_MFA') === '1') && sessionAal(req) !== 'aal2') {
        return json({ error: 'Enter the code from your authenticator app first (sign out and in again if you are not asked).' }, 403);
      }
    }

    // Audit log: who did what to which login. Never blocks the action if the log write fails.
    const audit = async (action: string, targetId: string | null, details: Record<string, unknown> = {}) => {
      try {
        const { data: t } = targetId ? await db.from('profiles').select('full_name, company_id').eq('id', targetId).maybeSingle() : { data: null };
        const { data: actor } = await db.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
        await db.from('audit_log').insert({
          actor: user.id, actor_name: actor?.full_name ?? null, actor_role: me?.role ?? null,
          company_id: t?.company_id ?? (details.company_id as string | undefined) ?? me?.company_id ?? null,
          action, target_type: 'login', target_id: targetId, target_name: t?.full_name ?? null, details
        });
      } catch (_) { /* logged in function logs only */ }
    };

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
    } else if (me?.role === 'manager' && me.company_id) {
      // A company admin manages the people of its own transporter company, never anyone else.
      const { data: co } = await db.from('companies').select('status, kind').eq('id', me.company_id).single();
      if (co?.kind !== 'transporter') return json({ error: 'Only a transporter company has a company admin' }, 403);
      if (co?.status !== 'active') return json({ error: 'Your account is waiting for approval by TSN Kunye. You can add people once it is approved.' }, 403);
      if (body.action === 'create') {
        if (!COMPANY_ROLES.includes(String(body.role))) return json({ error: 'You can add control room, company admin and driver logins' }, 403);
        body.company_id = me.company_id;
        if (body.role === 'driver') body.email = '';
      } else if (['reset', 'disable', 'update', 'set_role', 'reset_mfa'].includes(body.action)) {
        const { data: target } = await db.from('profiles').select('role, company_id').eq('id', body.id).maybeSingle();
        if (!target || target.company_id !== me.company_id || !COMPANY_ROLES.includes(target.role)) {
          return json({ error: 'You can only manage people in your own company' }, 403);
        }
        if (body.id === user.id && ['disable', 'set_role', 'reset_mfa'].includes(body.action)) return json({ error: 'You cannot change your own access. Ask another company admin.' }, 403);
        if (body.action === 'set_role') {
          if (!['manager', 'dispatcher'].includes(String(body.role)) || target.role === 'driver') {
            return json({ error: 'Office logins can be control room or company admin. Drivers stay drivers.' }, 400);
          }
        }
      } else if (body.action === 'login_states') {
        body.company_id = me.company_id;
      } else return json({ error: 'Only TSN Kunye can do that' }, 403);
    } else if (me?.role !== 'admin') return json({ error: 'Only an admin can manage users' }, 403);

    if (body.action === 'create') {
      const email = String(body.email ?? '').trim().toLowerCase();
      const phone = toE164(body.phone);
      const full_name = String(body.full_name ?? '').trim();
      const role = String(body.role ?? '');
      if (!ROLES.includes(role)) return json({ error: 'Unknown role' }, 400);
      if (!full_name) return json({ error: 'Enter their name' }, 400);
      if (role !== 'admin' && !body.company_id) return json({ error: 'Choose a company' }, 400);
      if (role === 'manager' && body.company_id) {
        const { data: c } = await db.from('companies').select('kind').eq('id', body.company_id).single();
        if (c?.kind !== 'transporter') return json({ error: 'A company admin belongs to a transporter company' }, 400);
      }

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
        await audit('login_created', data.user.id, { role, sign_in: 'cell number' });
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
      await audit('login_created', data.user.id, { role, email });
      return json({ id: data.user.id, email, password });
    }

    if (body.action === 'reset') {
      const { data: target } = await db.auth.admin.getUserById(body.id);
      if (target?.user && !target.user.email) return json({ error: 'This driver signs in with an SMS code, so there is no password to reset' }, 400);
      const password = tempPassword();
      const { error } = await db.auth.admin.updateUserById(body.id, { password });
      if (error) return json({ error: error.message }, 400);
      await audit('password_reset', body.id);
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

    // Change a person's name (and, for office logins, cell number). A driver's cell number is their login, so it stays.
    if (body.action === 'update') {
      const full_name = String(body.full_name ?? '').trim();
      if (full_name.length < 2) return json({ error: 'Enter their full name' }, 400);
      const { data: target } = await db.from('profiles').select('role').eq('id', body.id).maybeSingle();
      if (!target) return json({ error: 'Person not found' }, 404);
      const rec: Record<string, unknown> = { full_name };
      if (target.role !== 'driver' && body.phone !== undefined) {
        const phone = toE164(body.phone);
        if (phone && !isValidPhone(phone)) return json({ error: 'Enter a valid cell number' }, 400);
        rec.phone = phone || null;
      }
      const { error } = await db.from('profiles').update(rec).eq('id', body.id);
      if (error) return json({ error: error.message }, 400);
      await audit('login_details_changed', body.id, { fields: Object.keys(rec) });
      return json({ ok: true });
    }

    // Office logins switch between control room and company admin.
    if (body.action === 'set_role') {
      const role = String(body.role ?? '');
      if (!ROLES.includes(role) || role === 'pending') return json({ error: 'Unknown role' }, 400);
      const { data: before } = await db.from('profiles').select('role').eq('id', body.id).maybeSingle();
      const { error } = await db.from('profiles').update({ role }).eq('id', body.id);
      if (error) return json({ error: error.message }, 400);
      await audit('role_changed', body.id, { from: before?.role ?? null, to: role });
      return json({ ok: true });
    }

    // Which logins of a company are blocked (a company admin sees only its own company).
    if (body.action === 'login_states') {
      let q = db.from('profiles').select('id');
      if (body.company_id) q = q.eq('company_id', body.company_id);
      const { data: people } = await q.limit(500);
      const blocked: string[] = [];
      for (const p of people ?? []) {
        const { data } = await db.auth.admin.getUserById(p.id);
        const until = (data?.user as { banned_until?: string } | undefined)?.banned_until;
        if (until && new Date(until) > new Date()) blocked.push(p.id);
      }
      return json({ blocked });
    }

    // Lost phone: remove a person's authenticator so they set up a new one at their next sign-in.
    if (body.action === 'reset_mfa') {
      if (body.id === user.id) return json({ error: 'Ask another admin to reset your own two-step login.' }, 403);
      const { data: f, error: le } = await db.auth.admin.mfa.listFactors({ userId: body.id });
      if (le) return json({ error: le.message }, 400);
      for (const factor of f?.factors ?? []) {
        const { error } = await db.auth.admin.mfa.deleteFactor({ id: factor.id, userId: body.id });
        if (error) return json({ error: error.message }, 400);
      }
      await audit('mfa_reset', body.id, { removed: (f?.factors ?? []).length });
      return json({ ok: true, removed: (f?.factors ?? []).length });
    }

    if (body.action === 'disable') {
      const { error } = await db.auth.admin.updateUserById(body.id, { ban_duration: body.enable ? 'none' : '876000h' });
      if (error) return json({ error: error.message }, 400);
      await audit(body.enable ? 'login_unblocked' : 'login_blocked', body.id);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
