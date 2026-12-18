// Sends push notifications from the notifications outbox to people's phones and browsers.
//
// Called by the database (notify_users() through pg_net) with header x-push-secret = push_config.secret and { ids: [...] }.
// Also callable the same way with {} to send anything still unsent from the last hour (catch-up).
// Verify JWT OFF: the shared secret protects it.
//
// No secrets to set by hand: the shared secret lives in push_config, and the Web Push (VAPID) keys are made here the
// first time the function runs and kept in push_config. Optional VAPID_SUBJECT (default mailto:noreply@tsnkunye.co.za).
// Web Push and Expo push are both free.
// Notifications marked email (document expiry reminders) also go by email from noreply@ when SMTP_PASS is set.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

let cfg: { secret: string; vapid_public: string; vapid_private: string } | null = null;
async function config() {
  if (cfg) return cfg;
  const { data, error } = await db.from('push_config').select('secret, vapid_public, vapid_private').eq('id', 1).single();
  if (error) throw new Error(error.message);
  if (!data.vapid_public || !data.vapid_private) {
    const k = webpush.generateVAPIDKeys();
    // Only fills empty keys, so two cold starts at once cannot end up with different keys.
    await db.from('push_config').update({ vapid_public: k.publicKey, vapid_private: k.privateKey }).eq('id', 1).is('vapid_public', null);
    const again = await db.from('push_config').select('secret, vapid_public, vapid_private').eq('id', 1).single();
    Object.assign(data, again.data);
  }
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') ?? 'mailto:noreply@tsnkunye.co.za', data.vapid_public, data.vapid_private);
  cfg = data;
  return cfg;
}

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const c = await config();
  if (req.headers.get('x-push-secret') !== c.secret) return json({ error: 'Not allowed' }, 403);
  const body = await req.json().catch(() => ({}));
  let q = db.from('notifications').select('*').is('sent_at', null).limit(500);
  q = Array.isArray(body.ids) && body.ids.length ? q.in('id', body.ids.slice(0, 500)) : q.gte('created_at', new Date(Date.now() - 3600e3).toISOString());
  const { data: notes, error } = await q;
  if (error) return json({ error: error.message }, 500);
  if (!notes?.length) return json({ sent: 0 });

  const users = [...new Set(notes.map((n) => n.user_id))];
  const { data: subs } = await db.from('push_subscriptions').select('*').in('user_id', users);
  let sent = 0, failed = 0;
  const expo: any[] = [];
  const expoSub: any[] = [];

  for (const n of notes) {
    const payload = { title: n.title, body: n.body, tag: n.tag ?? `n-${n.id}`, url: n.url ?? '/' };
    for (const s of (subs ?? []).filter((x) => x.user_id === n.user_id)) {
      if (s.kind === 'expo') { expo.push({ to: s.endpoint, title: n.title, body: n.body, sound: 'default', data: { url: payload.url } }); expoSub.push(s); continue; }
      try {
        // Urgent so phones wake for jobs and calls; 1 hour life, a stale call alert is useless.
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
        sent++;
        await db.from('push_subscriptions').update({ last_ok_at: new Date().toISOString(), fail_count: 0 }).eq('id', s.id);
      } catch (e: any) {
        failed++;
        // 404/410: the browser dropped the subscription (app removed or permission turned off).
        if ([404, 410].includes(e?.statusCode) || s.fail_count >= 9) await db.from('push_subscriptions').delete().eq('id', s.id);
        else await db.from('push_subscriptions').update({ fail_count: s.fail_count + 1 }).eq('id', s.id);
      }
    }
  }

  for (let i = 0; i < expo.length; i += 100) {
    try {
      const r = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(expo.slice(i, i + 100)) });
      const out = await r.json().catch(() => ({}));
      const tickets: any[] = out?.data ?? [];
      for (let j = 0; j < tickets.length; j++) {
        const t = tickets[j], s = expoSub[i + j];
        if (t?.status === 'ok') sent++;
        else { failed++; if (t?.details?.error === 'DeviceNotRegistered' && s) await db.from('push_subscriptions').delete().eq('id', s.id); }
      }
    } catch { failed += Math.min(100, expo.length - i); }
  }

  // Email copies, from the noreply mailbox. Drivers' sign-in addresses are not real mailboxes, so they are skipped.
  const pass = Deno.env.get('SMTP_PASS');
  const mails = notes.filter((n) => n.email);
  if (pass && mails.length) {
    try {
      const nodemailer = (await import('npm:nodemailer@6')).default;
      const smtpUser = Deno.env.get('SMTP_USER') ?? 'noreply@tsnkunye.co.za';
      const t = nodemailer.createTransport({ host: Deno.env.get('SMTP_HOST') ?? 'mail.tsnkunye.co.za', port: Number(Deno.env.get('SMTP_PORT') ?? 465), secure: true, auth: { user: smtpUser, pass } });
      const esc = (x: string) => x.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
      for (const n of mails) {
        const { data } = await db.auth.admin.getUserById(n.user_id);
        const to = data?.user?.email;
        if (!to || to.endsWith('@drivers.tsnkunye.co.za')) continue;
        try {
          await t.sendMail({ from: `"TSN Fleet" <${smtpUser}>`, to, subject: n.title,
            html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#1c1c1e"><h3 style="margin:0 0 8px">${esc(n.title)}</h3><p>${esc(n.body)}</p><p><a href="https://fleet.tsnkunye.co.za" style="color:#c00000">Open TSN Fleet</a></p></div>` });
          sent++;
        } catch { failed++; }
      }
    } catch { failed += mails.length; }
  }

  await db.from('notifications').update({ sent_at: new Date().toISOString() }).in('id', notes.map((n) => n.id));
  return json({ sent, failed });
});
