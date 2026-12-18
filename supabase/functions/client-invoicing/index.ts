// Client invoicing for transporters: their own Xero, and emailing invoices to their clients.
//
// Called by a signed-in control room user or company admin (Verify JWT ON) with { action }:
//   status            is Xero set up and connected for my company
//   xero_connect      returns the Xero sign-in link for my company's own Xero organisation
//   xero_disconnect   forgets my company's Xero link
//   push              sends my open invoices that are not in Xero yet to Xero (with POD photos) and emails them from Xero
//   sync              reads payments and voids back from Xero
//   void              { invoice_id, reason } voids an invoice (in Xero first when it is there); its loads become ready again
//   email             { invoice_id, to? } emails the invoice from noreply@ (for companies without Xero)
// and by Xero itself, redirecting back here after the company approves the connection (GET ?code=&state=).
//
// Secrets: XERO_CLIENT_ID / XERO_CLIENT_SECRET (the same TSN Fleet Xero app as subscriber billing; add this
// function's URL as a second redirect URI in that app), SMTP_PASS for email, optional SITE_URL, XERO_SCOPES.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const CLIENT_ID = Deno.env.get('XERO_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('XERO_CLIENT_SECRET') ?? '';
const SITE_URL = Deno.env.get('SITE_URL') ?? 'https://fleet.tsnkunye.co.za';
const SCOPES = Deno.env.get('XERO_SCOPES') ?? 'offline_access accounting.invoices accounting.contacts accounting.attachments';
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/client-invoicing`;
const API = 'https://api.xero.com/api.xro/2.0';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const db = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
type Auth = { token: string; tenant: string };

async function tokenRequest(params: Record<string, string>) {
  const r = await fetch('https://identity.xero.com/connect/token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + btoa(`${CLIENT_ID}:${CLIENT_SECRET}`), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params)
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Xero sign-in failed: ${body.error ?? r.status}`);
  return body as { access_token: string; refresh_token: string; expires_in: number };
}

// Access tokens last 30 minutes; Xero issues a new refresh token on every refresh, so it is saved each time.
async function accessToken(company: string): Promise<Auth | null> {
  const { data: c } = await db.from('company_xero').select('*').eq('company_id', company).maybeSingle();
  if (!c?.refresh_token || !c.tenant_id) return null;
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() > Date.now() + 60_000) return { token: c.access_token, tenant: c.tenant_id };
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh_token });
  await db.from('company_xero').update({
    access_token: t.access_token, refresh_token: t.refresh_token, expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString()
  }).eq('company_id', company);
  return { token: t.access_token, tenant: c.tenant_id };
}

async function xero(auth: Auth, path: string, init: RequestInit = {}) {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${auth.token}`, 'xero-tenant-id': auth.tenant, Accept: 'application/json', 'Content-Type': 'application/json', ...((init.headers ?? {}) as Record<string, string>) }
  });
  const text = await r.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!r.ok) {
    const detail = body?.Elements?.[0]?.ValidationErrors?.map((e: any) => e.Message).join('; ') ?? body?.Detail ?? body?.Message ?? text.slice(0, 200);
    throw new Error(`Xero ${r.status}: ${detail}`);
  }
  return body;
}
const esc = (s: string) => s.replace(/"/g, '\\"');

async function ensureContact(auth: Auth, inv: any): Promise<string> {
  const found = await xero(auth, `/Contacts?where=${encodeURIComponent(`Name=="${esc(inv.bill_to_name)}"`)}`);
  const contact = found?.Contacts?.[0];
  if (contact) return contact.ContactID;
  const fields: any = { Name: inv.bill_to_name };
  if (inv.bill_to_email) fields.EmailAddress = inv.bill_to_email;
  if (inv.bill_to_vat) fields.TaxNumber = inv.bill_to_vat;
  const made = await xero(auth, '/Contacts', { method: 'POST', body: JSON.stringify({ Contacts: [fields] }) });
  return made.Contacts[0].ContactID;
}

// Up to 10 POD photos of the invoice's loads go on the Xero invoice, shown on the online invoice too.
async function attachPods(auth: Auth, inv: any, xeroId: string, log: string[]) {
  const ids = [...new Set((inv.lines as any[]).map((l) => l.load_id).filter(Boolean))];
  if (!ids.length) return;
  const { data: pods } = await db.from('pods').select('photos, loads(ref)').in('load_id', ids);
  let n = 0;
  for (const p of pods ?? []) {
    for (const [i, ph] of ((p.photos ?? []) as any[]).slice(0, 3).entries()) {
      if (n >= 10 || !ph?.path) continue;
      const { data: blob } = await db.storage.from('photos').download(ph.path);
      if (!blob) continue;
      const name = `POD-${(p as any).loads?.ref ?? 'load'}-${i + 1}.jpg`.replace(/[^\w.-]/g, '_');
      try {
        await xero(auth, `/Invoices/${xeroId}/Attachments/${name}?IncludeOnline=true`, {
          method: 'PUT', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: new Uint8Array(await blob.arrayBuffer())
        });
        n++;
      } catch (e) { log.push(`${inv.number} photo: ${(e as Error).message}`); }
    }
  }
}

async function push(company: string, auth: Auth, only?: string) {
  const log: string[] = [];
  const { data: cfg } = await db.from('invoice_settings').select('*').eq('company_id', company).maybeSingle();
  let q = db.from('client_invoices').select('*').eq('transporter_id', company).eq('status', 'open').is('xero_invoice_id', null).order('created_at');
  if (only) q = q.eq('id', only);
  const { data: invs } = await q;
  for (const inv of invs ?? []) {
    try {
      const contactId = await ensureContact(auth, inv);
      const made = await xero(auth, '/Invoices', { method: 'POST', body: JSON.stringify({ Invoices: [{
        Type: 'ACCREC', Contact: { ContactID: contactId }, InvoiceNumber: inv.number, Reference: inv.note ?? undefined,
        Date: inv.issue_date, DueDate: inv.due_date, LineAmountTypes: 'Exclusive', Status: 'AUTHORISED',
        LineItems: (inv.lines as any[]).map((l) => ({
          Description: l.description, Quantity: l.quantity, UnitAmount: l.unit_amount,
          AccountCode: cfg?.xero_account_code ?? '200', TaxType: cfg?.vat_registered === false ? 'NONE' : (cfg?.xero_tax_type ?? 'OUTPUT')
        }))
      }] }) });
      const x = made.Invoices[0];
      await attachPods(auth, inv, x.InvoiceID, log);
      let online: string | null = null;
      try { online = (await xero(auth, `/Invoices/${x.InvoiceID}/OnlineInvoice`))?.OnlineInvoices?.[0]?.OnlineInvoiceUrl ?? null; } catch { /* optional */ }
      let emailed: string | null = null;
      if (inv.bill_to_email) {
        try { await xero(auth, `/Invoices/${x.InvoiceID}/Email`, { method: 'POST', body: '{}' }); emailed = new Date().toISOString(); }
        catch (e) { log.push(`${inv.number} email: ${(e as Error).message}`); }
      }
      await db.from('client_invoices').update({
        xero_invoice_id: x.InvoiceID, online_url: online, subtotal: x.SubTotal, vat: x.TotalTax, total: x.Total,
        emailed_at: emailed, synced_at: new Date().toISOString(), sync_error: null
      }).eq('id', inv.id);
      log.push(`${inv.number} sent to Xero${emailed ? ' and emailed' : ''}`);
    } catch (e) {
      await db.from('client_invoices').update({ sync_error: (e as Error).message.slice(0, 300) }).eq('id', inv.id);
      log.push(`${inv.number}: ${(e as Error).message}`);
    }
  }
  return log;
}

function xeroDate(v?: string): string {
  const m = /\/Date\((\d+)/.exec(v ?? '');
  return (m ? new Date(Number(m[1])) : new Date()).toISOString().slice(0, 10);
}

async function freeLoads(invoiceId: string) {
  await db.from('loads').update({ invoice_id: null }).eq('invoice_id', invoiceId);
}

async function sync(company: string, auth: Auth) {
  const log: string[] = [];
  const { data: invs } = await db.from('client_invoices').select('id, number, xero_invoice_id, amount_paid, total, status')
    .eq('transporter_id', company).eq('status', 'open').not('xero_invoice_id', 'is', null);
  const list = invs ?? [];
  for (let i = 0; i < list.length; i += 40) {
    const batch = list.slice(i, i + 40);
    const got = await xero(auth, `/Invoices?IDs=${batch.map((b) => b.xero_invoice_id).join(',')}`);
    for (const x of got?.Invoices ?? []) {
      const mine = batch.find((b) => b.xero_invoice_id === x.InvoiceID);
      if (!mine) continue;
      const paid = Number(x.AmountPaid ?? 0) + Number(x.AmountCredited ?? 0);
      const delta = Math.round((paid - Number(mine.amount_paid)) * 100) / 100;
      const upd: any = { synced_at: new Date().toISOString(), sync_error: null };
      if (delta > 0) {
        await db.from('client_payments').insert({ invoice_id: mine.id, amount: delta, paid_on: x.FullyPaidOnDate ? xeroDate(x.FullyPaidOnDate) : new Date().toISOString().slice(0, 10), source: 'xero', created_by: null });
        upd.amount_paid = paid;
        log.push(`${mine.number}: R${delta.toFixed(2)} paid`);
      }
      if (x.Status === 'PAID') { upd.status = 'paid'; upd.paid_at = x.FullyPaidOnDate ? xeroDate(x.FullyPaidOnDate) : new Date().toISOString(); }
      if (['VOIDED', 'DELETED'].includes(x.Status)) { upd.status = 'voided'; upd.voided_reason = 'Voided in Xero'; log.push(`${mine.number} voided in Xero`); }
      await db.from('client_invoices').update(upd).eq('id', mine.id);
      if (upd.status === 'voided') await freeLoads(mine.id);
    }
  }
  await db.from('company_xero').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('company_id', company);
  return log;
}

const money = (n: number) => 'R ' + Number(n ?? 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const h = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function emailInvoice(company: string, inv: any, to: string, replyTo?: string) {
  const pass = Deno.env.get('SMTP_PASS');
  if (!pass) throw new Error('Email is not set up yet (no SMTP_PASS secret). Download the invoice and send it yourself.');
  const [{ data: co }, { data: cfg }] = await Promise.all([
    db.from('companies').select('name').eq('id', company).single(),
    db.from('invoice_settings').select('*').eq('company_id', company).maybeSingle()
  ]);
  const ids = [...new Set((inv.lines as any[]).map((l) => l.load_id).filter(Boolean))];
  const { data: pods } = ids.length ? await db.from('pods').select('receiver_name, photos, loads(ref)').in('load_id', ids) : { data: [] };
  const photoLinks: string[] = [];
  for (const p of pods ?? []) {
    for (const ph of ((p.photos ?? []) as any[]).slice(0, 3)) {
      const { data } = await db.storage.from('photos').createSignedUrl(ph.path, 60 * 60 * 24 * 30);
      if (data?.signedUrl) photoLinks.push(`<li><a href="${h(data.signedUrl)}">POD photo, load ${h((p as any).loads?.ref)}</a></li>`);
    }
  }
  const rows = (inv.lines as any[]).map((l) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">${h(l.description)}</td><td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;white-space:nowrap">${money(l.amount)}</td></tr>`).join('');
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#1c1c1e;max-width:640px">
<h2 style="margin:0 0 4px">Tax invoice ${h(inv.number)}</h2>
<p style="margin:0 0 16px;color:#555">From ${h(co?.name)}${cfg?.vat_number ? `, VAT ${h(cfg.vat_number)}` : ''}<br>To ${h(inv.bill_to_name)}${inv.bill_to_vat ? `, VAT ${h(inv.bill_to_vat)}` : ''}<br>Date ${h(inv.issue_date)} · Due ${h(inv.due_date)}</p>
<table style="width:100%;border-collapse:collapse;font-size:14px">${rows}
<tr><td style="padding:6px 8px;text-align:right">Subtotal</td><td style="padding:6px 8px;text-align:right">${money(inv.subtotal)}</td></tr>
<tr><td style="padding:6px 8px;text-align:right">VAT</td><td style="padding:6px 8px;text-align:right">${money(inv.vat)}</td></tr>
<tr><td style="padding:6px 8px;text-align:right;font-weight:700">Total due</td><td style="padding:6px 8px;text-align:right;font-weight:700">${money(Number(inv.total) - Number(inv.amount_paid))}</td></tr></table>
${cfg?.bank_details ? `<p style="margin-top:16px"><b>Pay by EFT</b><br>${h(cfg.bank_details).replace(/\n/g, '<br>')}<br>Reference: ${h(inv.number)}</p>` : ''}
${photoLinks.length ? `<p><b>Proof of delivery</b> (links work for 30 days)</p><ul>${photoLinks.join('')}</ul>` : ''}
${cfg?.footer ? `<p style="color:#555">${h(cfg.footer)}</p>` : ''}
<p style="color:#888;font-size:12px">Sent with TSNK Fleet Management Solutions on behalf of ${h(co?.name)}. Reply to this email to reach them.</p></div>`;
  const nodemailer = (await import('npm:nodemailer@6')).default;
  const t = nodemailer.createTransport({
    host: Deno.env.get('SMTP_HOST') ?? 'mail.tsnkunye.co.za', port: Number(Deno.env.get('SMTP_PORT') ?? 465), secure: true,
    auth: { user: Deno.env.get('SMTP_USER') ?? 'noreply@tsnkunye.co.za', pass }
  });
  await t.sendMail({
    from: `"${String(co?.name ?? 'TSN Fleet').replace(/"/g, '')} via TSN Fleet" <${Deno.env.get('SMTP_USER') ?? 'noreply@tsnkunye.co.za'}>`,
    to, replyTo: replyTo || undefined, subject: `Invoice ${inv.number} from ${co?.name ?? ''}`.trim(), html
  });
}

function page(title: string, text: string) {
  const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font-family:-apple-system,system-ui,sans-serif;max-width:520px;margin:15vh auto;padding:0 20px;color:#1c1c1e">
<h2>${title}</h2><p>${text}</p><p><a href="${SITE_URL}" style="color:#c00000">Back to TSN Fleet</a></p></body>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    if (req.method === 'GET') {
      const url = new URL(req.url);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || !state) return page('Nothing to do', 'This address is used by Xero when connecting TSN Fleet.');
      const { data: row } = await db.from('company_xero').select('company_id').eq('oauth_state', state).maybeSingle();
      if (!row) return page('Xero not connected', 'The link has expired. Start again from Invoices in the control room.');
      const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI });
      const cr = await fetch('https://api.xero.com/connections', { headers: { Authorization: `Bearer ${t.access_token}` } });
      const tenants = (await cr.json()) as any[];
      const org = tenants.filter((x) => x.tenantType === 'ORGANISATION').sort((a, b) => String(b.updatedDateUtc).localeCompare(String(a.updatedDateUtc)))[0];
      if (!org) return page('Xero not connected', 'No Xero organisation was chosen. Try again and pick your company.');
      await db.from('company_xero').update({
        tenant_id: org.tenantId, tenant_name: org.tenantName, access_token: t.access_token, refresh_token: t.refresh_token,
        expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(), oauth_state: null,
        connected_at: new Date().toISOString(), last_error: null
      }).eq('company_id', row.company_id);
      return page('Xero connected', `TSN Fleet is now connected to ${org.tenantName}. New invoices go to Xero, and payments come back when you tap Refresh from Xero.`);
    }

    // Who is calling: an office user of a transporter with the invoicing add-on.
    const userDb = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return json({ error: 'Sign in first' }, 401);
    const { data: me } = await db.from('profiles').select('role, company_id').eq('id', user.id).single();
    if (!me || !['dispatcher', 'manager'].includes(me.role) || !me.company_id) return json({ error: 'Only the control room or company admin can do this' }, 403);
    const company = me.company_id as string;
    const { data: allowed } = await db.rpc('has_module', { c: company, code: 'billing_xero' });
    if (!allowed) return json({ error: 'Invoicing clients is part of the Billing and Rates add-on. Switch it on under Billing.' }, 403);

    const body = await req.json().catch(() => ({}));
    const configured = !!(CLIENT_ID && CLIENT_SECRET);

    if (body.action === 'status') {
      const { data: x } = await db.from('company_xero').select('tenant_name, refresh_token, connected_at, last_sync_at, last_error').eq('company_id', company).maybeSingle();
      return json({ configured, email: !!Deno.env.get('SMTP_PASS'), connected: !!x?.refresh_token, tenant_name: x?.tenant_name ?? null,
        connected_at: x?.connected_at ?? null, last_sync_at: x?.last_sync_at ?? null, last_error: x?.last_error ?? null });
    }
    if (body.action === 'xero_connect') {
      if (!configured) return json({ error: 'Xero is not set up on TSN Fleet yet. Ask TSN Kunye to switch it on.' }, 400);
      const state = crypto.randomUUID();
      await db.from('company_xero').upsert({ company_id: company, oauth_state: state, oauth_user: user.id });
      return json({ url: 'https://login.xero.com/identity/connect/authorize?' + new URLSearchParams({ response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, scope: SCOPES, state }) });
    }
    if (body.action === 'xero_disconnect') {
      await db.from('company_xero').update({ tenant_id: null, tenant_name: null, access_token: null, refresh_token: null, expires_at: null, connected_at: null }).eq('company_id', company);
      return json({ ok: true });
    }

    const load = async () => {
      if (!body.invoice_id) throw new Error('Choose an invoice');
      const { data } = await db.from('client_invoices').select('*').eq('id', body.invoice_id).eq('transporter_id', company).maybeSingle();
      if (!data) throw new Error('Invoice not found');
      return data;
    };

    if (body.action === 'email') {
      const inv = await load();
      if (inv.status === 'voided') return json({ error: 'This invoice is voided' }, 400);
      const to = String(body.to ?? inv.bill_to_email ?? '').trim();
      if (!EMAIL.test(to)) return json({ error: 'Add an email address for this client first' }, 400);
      await emailInvoice(company, inv, to, user.email);
      await db.from('client_invoices').update({ emailed_at: new Date().toISOString() }).eq('id', inv.id);
      return json({ ok: true, to });
    }

    const auth = configured ? await accessToken(company).catch(async (e) => {
      await db.from('company_xero').update({ last_error: (e as Error).message }).eq('company_id', company);
      throw e;
    }) : null;

    if (body.action === 'void') {
      const inv = await load();
      if (inv.status !== 'open') return json({ error: `This invoice is ${inv.status}` }, 400);
      if (Number(inv.amount_paid) > 0) return json({ error: 'This invoice has payments on it, so it cannot be voided' }, 400);
      const reason = String(body.reason ?? '').trim().slice(0, 200);
      if (!reason) return json({ error: 'Say why the invoice is voided' }, 400);
      if (inv.xero_invoice_id) {
        if (!auth) return json({ error: 'Connect Xero again to void this invoice, or void it in Xero and tap Refresh from Xero.' }, 400);
        await xero(auth, `/Invoices/${inv.xero_invoice_id}`, { method: 'POST', body: JSON.stringify({ Invoices: [{ InvoiceID: inv.xero_invoice_id, Status: 'VOIDED' }] }) });
      }
      await db.from('client_invoices').update({ status: 'voided', voided_reason: reason }).eq('id', inv.id);
      await freeLoads(inv.id);
      return json({ ok: true });
    }

    if (body.action === 'push' || body.action === 'sync') {
      if (!auth) return json({ error: 'Connect your Xero first' }, 400);
      const log = body.action === 'push' ? await push(company, auth, body.invoice_id) : [...await push(company, auth), ...await sync(company, auth)];
      return json({ ok: true, log });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
