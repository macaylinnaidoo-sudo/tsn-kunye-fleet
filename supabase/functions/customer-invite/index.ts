// Customer onboarding by invite.
//  send:    a control room sends one of its own customers the onboarding form (Supabase "Invite user" email).
//  details: the invited customer reads what the transporter already filled in.
//  accept:  the invited customer submits the form; they become a client linked to that transporter.
// Database work happens in security-definer SQL functions that only the service key may call
// (supabase/migrations/20261215000000_customer_invites.sql). Verify JWT can stay ON: every action needs a signed-in user.
import { createClient } from 'npm:@supabase/supabase-js@2';

const SITE = 'https://fleet.tsnkunye.co.za';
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
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v: unknown, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function toE164(raw: unknown): string {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) s = s.startsWith('27') ? `+${s}` : `+27${s.replace(/^0/, '')}`;
  if (s.startsWith('+270')) s = `+27${s.slice(4)}`;
  return s;
}

// Optional email to the control room when a customer finishes the form. Needs the noreply mailbox
// password as the SMTP_PASS secret; without it the control room still gets the in-app alert.
async function mailControlRoom(db: any, transporterId: string, customerName: string) {
  const pass = Deno.env.get('SMTP_PASS');
  if (!pass) return 'skipped (no SMTP_PASS secret)';
  try {
    const { data: staff } = await db.from('profiles').select('id').eq('company_id', transporterId).in('role', ['dispatcher', 'manager']);
    const emails: string[] = [];
    for (const s of staff ?? []) {
      const { data } = await db.auth.admin.getUserById(s.id);
      if (data?.user?.email && !data.user.email.endsWith('@drivers.tsnkunye.co.za')) emails.push(data.user.email);
    }
    if (!emails.length) return 'no control room email';
    const nodemailer = (await import('npm:nodemailer@6')).default;
    const t = nodemailer.createTransport({
      host: Deno.env.get('SMTP_HOST') ?? 'mail.tsnkunye.co.za', port: Number(Deno.env.get('SMTP_PORT') ?? 465), secure: true,
      auth: { user: Deno.env.get('SMTP_USER') ?? 'noreply@tsnkunye.co.za', pass }
    });
    const safe = customerName.replace(/[<>&"]/g, '');
    await t.sendMail({
      from: '"TSN Kunye Fleet" <noreply@tsnkunye.co.za>', to: emails.join(','),
      subject: `${safe} is now on TSN Kunye Fleet`,
      text: `${safe} has filled in their onboarding form and now has a client account linked to you.\n\nTheir loads with you now show in their account, and they approve proof of delivery themselves.\n\nOpen the control room: ${SITE}\n\nThis is an automatic message from TSN Kunye Fleet. Please do not reply.`,
      html: `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:560px;margin:auto;border-radius:18px;overflow:hidden;border:1px solid #eee">
<div style="background:#141414;padding:22px 28px;border-bottom:4px solid #fe0000"><img src="${SITE}/email-logo.png" width="200" alt="TSN Kunye" style="display:block;max-width:60%"></div>
<div style="padding:28px;color:#1c1c1e;font-size:16px;line-height:24px"><h1 style="font-size:22px;margin:0 0 14px">${safe} is on the app</h1>
<p>${safe} has filled in their onboarding form and now has a free client account linked to you.</p>
<p>Their loads with you now show in their account, and from now on they approve proof of delivery themselves.</p>
<p style="margin:24px 0"><a href="${SITE}" style="background:#d40000;color:#fff;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px;display:inline-block">Open the control room</a></p>
<p style="color:#6e6e73;font-size:13px">TSN Kunye (Pty) Ltd · South Africa · This is an automatic message, please do not reply.</p></div></div>`
    });
    return 'sent';
  } catch (e) {
    return 'failed: ' + String((e as Error)?.message ?? e).slice(0, 200);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return json({ error: 'Sign in first' }, 401);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json().catch(() => ({}));

    if (body.action === 'send') {
      const { data: me } = await db.from('profiles').select('role, company_id, companies!profiles_company_id_fkey(name, status)').eq('id', user.id).single();
      if (!['dispatcher', 'manager'].includes(me?.role ?? '') || !me?.company_id) return json({ error: 'Only a control room can invite its customers' }, 403);
      if ((me as any).companies?.status !== 'active') return json({ error: 'Your account is waiting for approval by TSN Kunye.' }, 403);
      // Read through the caller's own access, so only this control room's customers are found.
      const { data: cu } = await userDb.from('customers').select('id, name, contact_name, transporter_id, client_company_id').eq('id', body.customer_id).maybeSingle();
      if (!cu || cu.transporter_id !== me.company_id) return json({ error: 'Customer not found' }, 404);
      if (cu.client_company_id) return json({ error: 'This customer is already on the app' }, 409);
      const email = clean(body.email, 254).toLowerCase();
      if (!EMAIL.test(email)) return json({ error: 'Enter a valid email address for the customer' }, 400);
      if (email.endsWith('@drivers.tsnkunye.co.za')) return json({ error: 'That is a driver login, not an email address' }, 400);

      const { data: t } = await db.rpc('invite_target', { p_email: email });
      const target = t?.[0];
      const transporterName = (me as any).companies?.name ?? 'Your transporter';
      const invite = { customer_id: cu.id, transporter_id: me.company_id, transporter_name: transporterName, customer_name: cu.name };

      if (target) {
        // Already a client on the app: link straight away, no form needed.
        if (target.role === 'client' && target.company_id && target.company_kind === 'client') {
          if (target.company_status !== 'active') return json({ error: 'That client account is not active yet. Try again once TSN Kunye has approved it.' }, 409);
          const { error } = await db.rpc('invite_link', { p_customer: cu.id, p_company: target.company_id });
          if (error) return json({ error: error.message }, 400);
          await db.from('customers').update({ invite_email: email, email }).eq('id', cu.id);
          return json({ ok: true, linked: true, message: `${cu.name} already uses the app, so they are now linked to you. Their loads with you show in their account.` });
        }
        if (target.role !== 'pending' || target.company_id) {
          return json({ error: 'That email belongs to a login that is not a client (for example a control room or driver). Use another email address.' }, 409);
        }
        // A login that never finished registering: attach the invite and send a sign-in link instead.
        const { error: m } = await db.rpc('invite_mark_sent', { p_customer: cu.id, p_email: email });
        if (m) return json({ error: m.message }, 400);
        await db.auth.admin.updateUserById(target.user_id, { user_metadata: { invite } });
        const anon = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!);
        const { error } = await anon.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: SITE } });
        if (error) return json({ error: 'Could not send the email. ' + error.message }, 502);
        return json({ ok: true, message: `Sent. ${email} already had an unfinished login, so they got a sign-in link that opens the form.` });
      }

      const { error: m } = await db.rpc('invite_mark_sent', { p_customer: cu.id, p_email: email });
      if (m) return json({ error: m.message }, 400);
      const { error } = await db.auth.admin.inviteUserByEmail(email, {
        data: { invite, full_name: clean(cu.contact_name, 120) || undefined }, redirectTo: SITE
      });
      if (error) return json({ error: 'Could not send the email. ' + error.message }, 502);
      return json({ ok: true, message: `Onboarding form sent to ${email}. You will get an alert when they finish it.` });
    }

    // The invited customer: their own login, and only the customer named in their invite.
    const inv = user.user_metadata?.invite;
    if (!inv?.customer_id) return json({ error: 'There is no onboarding form for this login' }, 404);
    const { data: cu } = await db.from('customers').select('id, name, contact_name, phone, vat_no, address, invite_email, client_company_id, transporter_id').eq('id', inv.customer_id).maybeSingle();
    if (!cu || (cu.invite_email ?? '').toLowerCase() !== (user.email ?? '').toLowerCase()) return json({ error: 'This onboarding form is not for this email address' }, 403);

    if (body.action === 'details') {
      const { data: tr } = await db.from('companies').select('name').eq('id', cu.transporter_id).single();
      return json({ customer: { name: cu.name, contact_name: cu.contact_name, phone: cu.phone, vat_no: cu.vat_no, address: cu.address }, transporter: tr?.name ?? '', done: !!cu.client_company_id });
    }

    if (body.action === 'accept') {
      const phone = toE164(body.phone);
      const { data: c, error } = await db.rpc('invite_accept', {
        p_user: user.id, p_customer: cu.id, p_company: clean(body.company, 120), p_full_name: clean(body.full_name, 120), p_phone: phone,
        p_terms_version: clean(body.terms_version, 20), p_reg_no: clean(body.reg_no, 40) || null, p_vat_no: clean(body.vat_no, 40) || null,
        p_address: clean(body.address, 300) || null
      });
      if (error) return json({ error: error.message }, 400);
      await db.auth.admin.updateUserById(user.id, { user_metadata: { invite: null, invite_done: { customer_id: cu.id, company_id: c } } });
      const mail = await mailControlRoom(db, cu.transporter_id, clean(body.company, 120));
      return json({ ok: true, company_id: c, mail });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
