// Self-service account deletion, required by the App Store (5.1.1(v)) and Google Play.
// The signed-in person deletes their own login and personal details. Business records they took part in
// (loads, delivery notes, vehicle checks, shifts, issues) belong to their company and stay, but no longer
// carry their name, phone or login. Deploy with "Verify JWT" ON: only a signed-in user can call it.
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

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return json({ error: 'Sign in first' }, 401);
    const body = await req.json().catch(() => ({}));
    if (body?.confirm !== 'DELETE') return json({ error: 'Type DELETE to confirm.' }, 400);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const id = user.id;
    const { data: me } = await db.from('profiles').select('role, company_id, companies!profiles_company_id_fkey(status)').eq('id', id).maybeSingle();

    // Never lock TSN out of its own system.
    if (me?.role === 'admin') {
      const { count } = await db.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'admin');
      if ((count ?? 0) <= 1) return json({ error: 'You are the only admin. Make someone else an admin first, then delete your account.' }, 409);
    }

    // 1. Personal data that is only about this person: location, driver file, ID/licence/PrDP copies.
    const { data: docs } = await db.from('documents').select('path').eq('driver_id', id);
    const paths = (docs ?? []).map((d) => d.path).filter(Boolean);
    if (paths.length) await db.storage.from('documents').remove(paths);
    await db.from('documents').delete().eq('driver_id', id);
    await db.from('driver_details').delete().eq('driver_id', id);
    await db.from('driver_locations').delete().eq('driver_id', id);
    // Messages they sent (with their photos and voice notes), their call log, and a driver's own chat
    // with the control room. Their name is copied onto each message, so the rows go, not just the profile name.
    const { data: media } = await db.from('chat_messages').select('media_path').eq('sender_id', id).not('media_path', 'is', null);
    const files = (media ?? []).map((m) => m.media_path).filter(Boolean);
    if (files.length) await db.storage.from('photos').remove(files);
    await db.from('chat_messages').delete().eq('sender_id', id);
    await db.from('calls').delete().eq('caller_id', id);
    await db.from('chats').delete().eq('driver_id', id);

    // 2. Take the name and contact details off the profile that business records still point to.
    await db.from('profiles').update({ full_name: 'Deleted user', phone: null }).eq('id', id);

    // A company registered through public sign-up that was never approved, with nobody else in it,
    // goes too: its details are only this person's registration.
    const coStatus = (me as any)?.companies?.status;
    if (me?.company_id && ['pending', 'rejected'].includes(coStatus)) {
      const { count } = await db.from('profiles').select('id', { count: 'exact', head: true }).eq('company_id', me.company_id).neq('id', id);
      if (!count) {
        await db.from('profiles').update({ company_id: null }).eq('id', id);
        await db.from('companies').delete().eq('id', me.company_id);
      }
    }

    // 3. Delete the login. A hard delete works when no business records point at the person.
    //    Otherwise a soft delete removes the email, phone, password and sign-in identities for good
    //    and keeps only the anonymous id those records need.
    const hard = await db.auth.admin.deleteUser(id);
    if (hard.error) {
      const soft = await db.auth.admin.deleteUser(id, true);
      if (soft.error) return json({ error: 'We could not delete your login. Email us and we will do it for you.' }, 500);
    }
    // Audit log: record that the person deleted their own account (no personal details kept).
    await db.from('audit_log').insert({
      actor: id, actor_role: me?.role ?? null, company_id: me?.company_id ?? null,
      action: 'account_deleted', target_type: 'login', target_id: id, details: { by: 'self' }
    }).then(() => {}, () => {});
    return json({ ok: true });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
