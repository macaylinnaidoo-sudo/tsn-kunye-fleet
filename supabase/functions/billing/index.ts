// Subscriber billing: raises invoices, pushes them to TSN Kunye's Xero, and reads back what has been paid.
//
// Called by:
//  * the hourly schedule (header x-cron-secret = BILLING_CRON_SECRET) with { action: 'run' }
//  * a signed-in TSN admin from the Subscribers screen: run, status, xero_connect, xero_disconnect
//  * Xero itself, redirecting back here after TSN connects its Xero organisation (GET ?code=&state=)
//
// Secrets: XERO_CLIENT_ID, XERO_CLIENT_SECRET, BILLING_CRON_SECRET, optional SITE_URL and XERO_SCOPES.
// Without the Xero secrets everything still works, with invoices kept in the app and payments recorded by hand.
import { createClient } from 'npm:@supabase/supabase-js@2';

// Browsers may only call this from the TSNK Fleet website. The ALLOWED_ORIGIN function secret overrides it (e.g. for local testing).
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? 'https://fleet.tsnkunye.co.za';
const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const CLIENT_ID = Deno.env.get('XERO_CLIENT_ID') ?? '';
const CLIENT_SECRET = Deno.env.get('XERO_CLIENT_SECRET') ?? '';
const SITE_URL = Deno.env.get('SITE_URL') ?? 'https://fleet.tsnkunye.co.za';
// Apps created after March 2026 get Xero's granular scopes.
const SCOPES = Deno.env.get('XERO_SCOPES') ?? 'offline_access accounting.invoices accounting.contacts';
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/billing`;
const API = 'https://api.xero.com/api.xro/2.0';

const db = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

type Conn = { tenant_id: string | null; tenant_name: string | null; access_token: string | null; refresh_token: string | null; expires_at: string | null };

async function getConn(): Promise<Conn> {
  const { data, error } = await db.from('xero_connection').select('*').eq('id', 1).single();
  if (error) throw new Error(error.message);
  return data;
}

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

// Access tokens last 30 minutes. Xero issues a new refresh token on every refresh, so it is saved each time.
async function accessToken(): Promise<{ token: string; tenant: string } | null> {
  const c = await getConn();
  if (!c.refresh_token || !c.tenant_id) return null;
  if (c.access_token && c.expires_at && new Date(c.expires_at).getTime() > Date.now() + 60_000) {
    return { token: c.access_token, tenant: c.tenant_id };
  }
  const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh_token });
  await db.from('xero_connection').update({
    access_token: t.access_token, refresh_token: t.refresh_token,
    expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString()
  }).eq('id', 1);
  return { token: t.access_token, tenant: c.tenant_id };
}

async function xero(auth: { token: string; tenant: string }, path: string, init: RequestInit = {}) {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${auth.token}`, 'xero-tenant-id': auth.tenant, Accept: 'application/json', 'Content-Type': 'application/json', ...((init.headers ?? {}) as Record<string, string>) }
  });
  const text = await r.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!r.ok) {
    const detail = body?.Elements?.[0]?.ValidationErrors?.map((e: any) => e.Message).join('; ') ?? body?.Detail ?? body?.Message ?? text.slice(0, 200);
    throw new Error(`Xero ${r.status} on ${path.split('?')[0]}: ${detail}`);
  }
  return body;
}

const esc = (s: string) => s.replace(/"/g, '\\"');

// Finds the company's Xero contact by account reference (AccountNumber), then by name, or creates it.
async function ensureContact(auth: { token: string; tenant: string }, sub: any, company: any): Promise<string> {
  if (sub.xero_contact_id) return sub.xero_contact_id;
  let found = await xero(auth, `/Contacts?where=${encodeURIComponent(`AccountNumber=="${esc(sub.account_ref)}"`)}`);
  let contact = found?.Contacts?.[0];
  if (!contact) {
    found = await xero(auth, `/Contacts?where=${encodeURIComponent(`Name=="${esc(company.name)}"`)}`);
    contact = found?.Contacts?.[0];
  }
  const fields: any = { Name: company.name, AccountNumber: sub.account_ref };
  if (sub.billing_email) fields.EmailAddress = sub.billing_email;
  if (sub.vat_number) fields.TaxNumber = sub.vat_number;
  if (sub.billing_contact) fields.FirstName = sub.billing_contact;
  if (contact) {
    await xero(auth, `/Contacts/${contact.ContactID}`, { method: 'POST', body: JSON.stringify({ Contacts: [{ ContactID: contact.ContactID, ...fields }] }) });
  } else {
    const made = await xero(auth, '/Contacts', { method: 'POST', body: JSON.stringify({ Contacts: [fields] }) });
    contact = made.Contacts[0];
  }
  await db.from('company_subscriptions').update({ xero_contact_id: contact.ContactID }).eq('company_id', sub.company_id);
  await db.from('billing_events').insert({ company_id: sub.company_id, kind: 'xero', detail: `Linked to Xero contact ${company.name}` });
  return contact.ContactID;
}

// Sends invoices raised in the app to Xero (approved, with the account reference) and emails them.
async function pushInvoices(auth: { token: string; tenant: string }, log: string[]) {
  const { data: cfg } = await db.from('billing_settings').select('*').eq('id', 1).single();
  const { data: invs } = await db.from('billing_invoices').select('*').is('xero_invoice_id', null).eq('status', 'open').order('issue_date');
  for (const inv of invs ?? []) {
    try {
      const { data: sub } = await db.from('company_subscriptions').select('*').eq('company_id', inv.company_id).single();
      const { data: company } = await db.from('companies').select('id, name').eq('id', inv.company_id).single();
      const contactId = await ensureContact(auth, sub, company);
      const body = {
        Invoices: [{
          Type: 'ACCREC',
          Contact: { ContactID: contactId },
          Date: inv.issue_date,
          DueDate: inv.due_date,
          Reference: sub.account_ref,
          LineAmountTypes: 'Exclusive',
          Status: 'AUTHORISED',
          LineItems: (inv.lines as any[]).map((l) => ({
            Description: l.description, Quantity: l.quantity, UnitAmount: l.unit_amount,
            AccountCode: cfg.xero_account_code, TaxType: cfg.xero_tax_type
          }))
        }]
      };
      const made = await xero(auth, '/Invoices', { method: 'POST', body: JSON.stringify(body) });
      const x = made.Invoices[0];
      let online: string | null = null;
      try { online = (await xero(auth, `/Invoices/${x.InvoiceID}/OnlineInvoice`))?.OnlineInvoices?.[0]?.OnlineInvoiceUrl ?? null; } catch { /* optional */ }
      await db.from('billing_invoices').update({
        xero_invoice_id: x.InvoiceID, number: x.InvoiceNumber, total: x.Total, vat: x.TotalTax, subtotal: x.SubTotal,
        amount_due: x.AmountDue, online_url: online, synced_at: new Date().toISOString()
      }).eq('id', inv.id);
      let emailed = false;
      if (sub.billing_email) {
        try { await xero(auth, `/Invoices/${x.InvoiceID}/Email`, { method: 'POST', body: '{}' }); emailed = true; } catch (e) { log.push(`Email ${x.InvoiceNumber}: ${(e as Error).message}`); }
      }
      await db.from('billing_events').insert({ company_id: inv.company_id, kind: 'xero',
        detail: `Invoice ${x.InvoiceNumber} created in Xero${emailed ? ' and emailed' : sub.billing_email ? ', email failed' : ', not emailed (no billing email)'}` });
      log.push(`Pushed ${x.InvoiceNumber} for ${company.name}`);
    } catch (e) {
      log.push(`Invoice ${inv.id}: ${(e as Error).message}`);
    }
  }
}

// Reads open invoices back from Xero: amount due, paid, voided. This is what unblocks accounts.
async function syncInvoices(auth: { token: string; tenant: string }, log: string[]) {
  const { data: invs } = await db.from('billing_invoices').select('id, company_id, xero_invoice_id, number, amount_due, status')
    .not('xero_invoice_id', 'is', null).eq('status', 'open');
  const list = invs ?? [];
  for (let i = 0; i < list.length; i += 40) {
    const batch = list.slice(i, i + 40);
    const got = await xero(auth, `/Invoices?IDs=${batch.map((b) => b.xero_invoice_id).join(',')}`);
    for (const x of got?.Invoices ?? []) {
      const mine = batch.find((b) => b.xero_invoice_id === x.InvoiceID);
      if (!mine) continue;
      const status = x.Status === 'PAID' ? 'paid' : ['VOIDED', 'DELETED'].includes(x.Status) ? 'voided' : 'open';
      const due = status === 'voided' ? 0 : Number(x.AmountDue ?? 0);
      if (status !== mine.status || due !== Number(mine.amount_due)) {
        await db.from('billing_invoices').update({
          status, amount_due: due, synced_at: new Date().toISOString(),
          paid_at: status === 'paid' ? (x.FullyPaidOnDate ? xeroDate(x.FullyPaidOnDate) : new Date().toISOString()) : null
        }).eq('id', mine.id);
        const detail = status === 'paid' ? `Invoice ${mine.number} paid (reconciled in Xero)`
          : status === 'voided' ? `Invoice ${mine.number} voided in Xero`
          : `Payment on ${mine.number} seen in Xero, R${due.toFixed(2)} still due`;
        await db.from('billing_events').insert({ company_id: mine.company_id, kind: 'payment', detail });
        log.push(detail);
      } else {
        await db.from('billing_invoices').update({ synced_at: new Date().toISOString() }).eq('id', mine.id);
      }
    }
  }
}

// Xero dates come as "/Date(1733788800000+0000)/".
function xeroDate(v: string): string {
  const m = /\/Date\((\d+)/.exec(v);
  return m ? new Date(Number(m[1])).toISOString() : new Date(v).toISOString();
}

async function run() {
  const log: string[] = [];
  const { data: daily, error } = await db.rpc('billing_daily');
  if (error) throw new Error(error.message);
  let xeroOk = false;
  if (CLIENT_ID && CLIENT_SECRET) {
    try {
      const auth = await accessToken();
      if (auth) {
        await pushInvoices(auth, log);
        await syncInvoices(auth, log);
        xeroOk = true;
        await db.from('xero_connection').update({ last_sync_at: new Date().toISOString(), last_error: null }).eq('id', 1);
      }
    } catch (e) {
      log.push((e as Error).message);
      await db.from('xero_connection').update({ last_error: (e as Error).message }).eq('id', 1);
    }
  }
  const { data: changes } = await db.rpc('billing_refresh_statuses');
  return { daily, xero: xeroOk, status_changes_after_sync: changes, log };
}

async function isAdmin(req: Request): Promise<boolean> {
  const userDb = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
  });
  const { data: { user } } = await userDb.auth.getUser();
  if (!user) return false;
  const { data: me } = await userDb.from('profiles').select('role').eq('id', user.id).single();
  return me?.role === 'admin';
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
    // Xero sends TSN's admin back here after they approve the connection.
    if (req.method === 'GET') {
      const url = new URL(req.url);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || !state) return page('Nothing to do', 'This address is used by Xero when connecting TSN Fleet.');
      const { data: conn } = await db.from('xero_connection').select('oauth_state').eq('id', 1).single();
      if (!conn?.oauth_state || conn.oauth_state !== state) return page('Xero not connected', 'The link has expired. Start again from Subscribers in the admin app.');
      const t = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT_URI });
      const cr = await fetch('https://api.xero.com/connections', { headers: { Authorization: `Bearer ${t.access_token}` } });
      const tenants = (await cr.json()) as any[];
      const org = tenants.find((x) => x.tenantType === 'ORGANISATION') ?? tenants[0];
      if (!org) return page('Xero not connected', 'No Xero organisation was chosen. Try again and pick TSN Kunye (Pty) Ltd.');
      await db.from('xero_connection').update({
        tenant_id: org.tenantId, tenant_name: org.tenantName, access_token: t.access_token, refresh_token: t.refresh_token,
        expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(), oauth_state: null,
        connected_at: new Date().toISOString(), last_error: null
      }).eq('id', 1);
      return page('Xero connected', `TSN Fleet is now connected to ${org.tenantName}. Invoices will be sent to Xero and payments read back every hour.`);
    }

    const body = await req.json().catch(() => ({}));
    const cronSecret = Deno.env.get('BILLING_CRON_SECRET');
    const fromCron = !!cronSecret && req.headers.get('x-cron-secret') === cronSecret;
    if (!fromCron && !(await isAdmin(req))) return json({ error: 'Only a TSN admin can run billing' }, 403);

    if (body.action === 'run') return json(await run());

    if (body.action === 'status') {
      const c = await getConn();
      const { data: x } = await db.from('xero_connection').select('connected_at, last_sync_at, last_error').eq('id', 1).single();
      return json({ configured: !!(CLIENT_ID && CLIENT_SECRET), connected: !!c.refresh_token, tenant_name: c.tenant_name, ...x });
    }

    if (body.action === 'xero_connect' && !fromCron) {
      if (!CLIENT_ID || !CLIENT_SECRET) return json({ error: 'Add XERO_CLIENT_ID and XERO_CLIENT_SECRET to the Supabase function secrets first' }, 400);
      const state = crypto.randomUUID();
      await db.from('xero_connection').update({ oauth_state: state }).eq('id', 1);
      const url = 'https://login.xero.com/identity/connect/authorize?' + new URLSearchParams({
        response_type: 'code', client_id: CLIENT_ID, redirect_uri: REDIRECT_URI, scope: SCOPES, state
      });
      return json({ url });
    }

    if (body.action === 'xero_disconnect' && !fromCron) {
      await db.from('xero_connection').update({ tenant_id: null, tenant_name: null, access_token: null, refresh_token: null, expires_at: null, connected_at: null }).eq('id', 1);
      return json({ ok: true });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message }, 500);
  }
});
