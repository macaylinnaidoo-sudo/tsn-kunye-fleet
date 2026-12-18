// Invoicing clients ("POD to paid"): loads whose POD is approved become invoices in one tap, sent to the
// transporter's own Xero (with the POD photos) or emailed and recorded here. Also: who owes what, and settings.
// The database does the sums and numbering (supabase/migrations/20261219000000_client_invoicing.sql);
// Xero and email go through the client-invoicing edge function.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, STORE_APP, callFn, confirmAction, notify } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice, Pill, Pills, SkeletonList, Stat, BackLink, Section } from '../ui';
import { openPrintable, money } from '../report';
import { invoiceHtml, podPhotos, randc } from '../invoice';
import { Icon } from '../icons';

const num = (s) => (String(s ?? '').trim() === '' ? NaN : Number(String(s).replace(/[\sR]/g, '').replace(',', '.')));
const today = () => new Date().toISOString().slice(0, 10);
const daysLate = (inv) => Math.floor((Date.now() - new Date(inv.due_date + 'T23:59:59').getTime()) / 864e5);
const owed = (inv) => Number(inv.total) - Number(inv.amount_paid);

export function invoiceState(inv) {
  if (inv.status === 'voided') return ['Voided', 'mut'];
  if (inv.status === 'paid') return ['Paid', 'ok'];
  const late = daysLate(inv);
  if (late > 0) return [`${late} day${late === 1 ? '' : 's'} overdue`, 'bad'];
  if (Number(inv.amount_paid) > 0) return ['Part paid', 'warn'];
  return ['Waiting for payment', 'warn'];
}

async function printInvoice(inv, brand) {
  const photos = await podPhotos(inv).catch(() => []);
  if (!openPrintable(invoiceHtml(inv, { brand, photos }))) notify('Download on a computer', 'Open the website on a computer or phone browser to download the PDF.');
}

function Check({ on, onPress, label, sub, right }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} accessibilityLabel={label} onPress={onPress}
      style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 8 }}>
      <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: on ? C.red : C.line, backgroundColor: on ? C.red : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {on ? <Icon name="check" size={16} color={C.onRed} weight={2.6} /> : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: C.ink, fontFamily: FONT }}>{label}</Text>
        {sub ? <Text style={{ fontSize: 14, color: C.mut, fontFamily: FONT }}>{sub}</Text> : null}
      </View>
      {right ? <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{right}</Text> : null}
    </Pressable>
  );
}

// ---------- Ready to invoice: one card per client ----------
function ClientBatch({ name, loads, settings, xero, onMade }) {
  const [picked, setPicked] = useState(() => new Set(loads.map((l) => l.id)));
  const [wait, setWait] = useState(true);
  const [extras, setExtras] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const chosen = loads.filter((l) => picked.has(l.id));
  const waitTotal = wait ? chosen.reduce((s, l) => s + Number(l.wait_amount ?? 0), 0) : 0;
  const extraTotal = extras.reduce((s, x) => s + (isNaN(num(x.amount)) ? 0 : num(x.amount)), 0);
  const sub = chosen.reduce((s, l) => s + Number(l.price ?? 0), 0) + waitTotal + extraTotal;
  const vat = settings?.vat_registered === false ? 0 : Math.round(sub * Number(settings?.vat_rate ?? 15)) / 100;
  const anyWait = loads.some((l) => Number(l.wait_amount ?? 0) > 0);
  const unpriced = chosen.filter((l) => !(Number(l.price) > 0));

  function toggle(id) { setPicked((p) => { const n = new Set(p); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  async function make() {
    setErr('');
    if (!chosen.length) return setErr('Tick at least one load.');
    if (unpriced.length) return setErr(`Set a price on ${unpriced.map((l) => l.ref).join(', ')} first (open the load, Trip cost).`);
    const bad = extras.find((x) => !x.description.trim() || isNaN(num(x.amount)) || num(x.amount) === 0);
    if (bad) return setErr('Each extra line needs a description and an amount.');
    setBusy(true);
    const { data: id, error } = await supabase.rpc('invoice_create', {
      p_loads: chosen.map((l) => l.id), p_extra: extras.map((x) => ({ description: x.description.trim(), amount: num(x.amount) })),
      p_note: note.trim() || null, p_wait: wait
    });
    if (error) { setBusy(false); return setErr(error.message); }
    let msg = 'Invoice made.';
    if (xero?.connected) {
      try { const r = await callFn('client-invoicing', { action: 'push', invoice_id: id }); msg = r.log?.[0] ?? 'Invoice sent to Xero.'; }
      catch (e) { msg = `Invoice made, but Xero said: ${e.message}. Try Send to Xero on the invoice.`; }
    }
    setBusy(false);
    onMade(id, msg);
  }

  return (
    <Card>
      <Text style={{ fontSize: 19, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{name ?? 'Client'}</Text>
      {loads.map((l) => (
        <Check key={l.id} on={picked.has(l.id)} onPress={() => toggle(l.id)} label={`${l.ref}: ${l.pickup} to ${l.drop}`}
          sub={[l.po_number ? (/^p\.?\s*o\b/i.test(l.po_number) ? l.po_number : `PO ${l.po_number}`) : null, l.receiver ? `POD signed by ${l.receiver}` : null,
            Number(l.wait_amount) > 0 ? `waiting ${l.wait_h} h, ${randc(l.wait_amount)}` : null].filter(Boolean).join(' · ') || null}
          right={Number(l.price) > 0 ? randc(l.price) : 'No price'} />
      ))}
      {anyWait ? <Check on={wait} onPress={() => setWait((w) => !w)} label="Charge waiting time" sub={`At ${randc(settings?.detention_rate)} an hour over the free waiting time`} /> : null}
      {extras.map((x, i) => (
        <View key={i} style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <View style={{ flexGrow: 3, flexBasis: 200 }}><Field label="Extra line" value={x.description} placeholder="Tarps, extra drop, tolls" onChangeText={(v) => setExtras((a) => a.map((y, j) => (j === i ? { ...y, description: v } : y)))} /></View>
          <View style={{ flexGrow: 1, flexBasis: 110 }}><Field label="Amount (R)" value={x.amount} keyboardType="decimal-pad" onChangeText={(v) => setExtras((a) => a.map((y, j) => (j === i ? { ...y, amount: v } : y)))} /></View>
          <Btn title="Remove" kind="ghost" onPress={() => setExtras((a) => a.filter((_, j) => j !== i))} />
        </View>
      ))}
      {extras.length < 10 ? <Btn title="Add an extra line" kind="secondary" onPress={() => setExtras((a) => [...a, { description: '', amount: '' }])} /> : null}
      <Field label="Note on the invoice (optional)" value={note} onChangeText={setNote} placeholder="Order number, thank you note" />
      <View style={{ gap: 2 }}>
        <L>{chosen.length} load{chosen.length === 1 ? '' : 's'} · {randc(sub)} excl. VAT{vat ? ` · VAT ${randc(vat)}` : ''}</L>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink, fontFamily: FONT }}>Total {randc(sub + vat)}</Text>
      </View>
      <ErrorText text={err} />
      <Btn title={xero?.connected ? 'Create invoice and send to Xero' : 'Create invoice'} onPress={make} busy={busy} />
    </Card>
  );
}

function Ready({ settings, xero, onMade }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('invoice_ready');
    if (error) { setErr(error.message); setRows([]); } else setRows(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of rows ?? []) { if (!m.has(r.bill_key)) m.set(r.bill_key, { name: r.bill_name, loads: [] }); m.get(r.bill_key).loads.push(r); }
    return [...m.entries()];
  }, [rows]);
  if (rows === null) return <SkeletonList />;
  return (
    <View style={{ gap: 12 }}>
      <ErrorText text={err} />
      {!err && <L>Loads show here once the client approves the POD (or you mark an own customer's delivery complete). Tick the ones to put on one invoice.</L>}
      {groups.map(([k, g]) => <ClientBatch key={k + g.loads.length} name={g.name} loads={g.loads} settings={settings} xero={xero} onMade={(id, msg) => { load(); onMade(id, msg); }} />)}
      {!err && !groups.length && <Notice text="Nothing to invoice. Every signed-off load is on an invoice." />}
    </View>
  );
}

// ---------- One invoice ----------
function Payment({ inv, onDone }) {
  const [amount, setAmount] = useState(String(owed(inv).toFixed(2)));
  const [date, setDate] = useState(today());
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function save() {
    setErr('');
    const a = num(amount);
    if (isNaN(a) || a <= 0) return setErr('Enter the amount received.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setErr('Use the date as YYYY-MM-DD.');
    setBusy(true);
    const { error } = await supabase.rpc('invoice_record_payment', { p_invoice: inv.id, p_amount: a, p_paid_on: date, p_reference: ref.trim() || null });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone();
  }
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <View style={{ flexGrow: 1, flexBasis: 130 }}><Field label="Amount (R)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" /></View>
        <View style={{ flexGrow: 1, flexBasis: 130 }}><Field label="Date received" value={date} onChangeText={setDate} placeholder="YYYY-MM-DD" /></View>
        <View style={{ flexGrow: 2, flexBasis: 180 }}><Field label="Bank reference (optional)" value={ref} onChangeText={setRef} /></View>
      </View>
      <ErrorText text={err} />
      <Btn title="Save payment" onPress={save} busy={busy} />
    </View>
  );
}

export function InvoiceView({ id, brand, office, xero, onBack }) {
  const [inv, setInv] = useState(null);
  const [pays, setPays] = useState([]);
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const [{ data }, { data: p }] = await Promise.all([
      supabase.from('client_invoices').select('*').eq('id', id).single(),
      supabase.from('client_payments').select('*').eq('invoice_id', id).order('paid_on')
    ]);
    setInv(data); setPays(p ?? []);
  }, [id]);
  useEffect(() => { load(); }, [load]);
  if (!inv) return <SkeletonList />;

  const [label, tone] = invoiceState(inv);
  const run = async (key, fn) => { setErr(''); setMsg(''); setBusy(key); try { await fn(); } catch (e) { setErr(e.message); } setBusy(''); load(); };
  const email = () => run('email', async () => {
    const r = await callFn('client-invoicing', { action: 'email', invoice_id: inv.id });
    setMsg(`Emailed to ${r.to}.`);
  });
  const toXero = () => run('xero', async () => { const r = await callFn('client-invoicing', { action: 'push', invoice_id: inv.id }); setMsg(r.log?.join(' ') || 'Sent.'); });
  const doVoid = () => run('void', async () => {
    if (!reason.trim()) throw new Error('Say why the invoice is voided.');
    if (inv.xero_invoice_id) await callFn('client-invoicing', { action: 'void', invoice_id: inv.id, reason });
    else { const { error } = await supabase.rpc('invoice_void', { p_invoice: inv.id, p_reason: reason }); if (error) throw error; }
    setVoiding(false); setMsg('Invoice voided. Its loads are back under Ready to invoice.');
  });

  return (
    <View style={{ gap: 12 }}>
      <BackLink title="Invoices" onPress={onBack} />
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink, fontFamily: FONT }}>{inv.number}</Text>
          <Pill text={label} tone={tone} />
        </View>
        <L>{office ? inv.bill_to_name : inv.from_name} · issued {inv.issue_date} · due {inv.due_date}</L>
        {inv.xero_invoice_id ? <Pill text="In Xero" tone="ok" /> : null}
        {inv.sync_error && !inv.xero_invoice_id ? <ErrorText text={`Xero: ${inv.sync_error}`} /> : null}
        {(inv.lines ?? []).map((l, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 10, justifyContent: 'space-between' }}>
            <Text style={{ flex: 1, fontSize: 15, color: C.ink, fontFamily: FONT }}>{l.description}</Text>
            <Text style={{ fontSize: 15, fontWeight: '600', color: C.ink, fontFamily: FONT }}>{randc(l.amount)}</Text>
          </View>
        ))}
        <L>Subtotal {randc(inv.subtotal)} · VAT {randc(inv.vat)}</L>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink, fontFamily: FONT }}>Total {randc(inv.total)}</Text>
        {Number(inv.amount_paid) > 0 ? <L>Paid {randc(inv.amount_paid)}{inv.status === 'open' ? ` · still owed ${randc(owed(inv))}` : ''}</L> : null}
        {pays.map((p) => <L key={p.id}>{p.paid_on} · {randc(p.amount)}{p.reference ? ` · ${p.reference}` : ''}{p.source === 'xero' ? ' · from Xero' : ''}</L>)}
        {inv.status === 'voided' && inv.voided_reason ? <L>Voided: {inv.voided_reason}</L> : null}
        {inv.emailed_at ? <L>Emailed {new Date(inv.emailed_at).toLocaleString('en-ZA')}</L> : null}
      </Card>
      <Notice text={msg} />
      <ErrorText text={err} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {!STORE_APP ? <Btn title="Download PDF" kind="secondary" onPress={() => printInvoice(inv, brand)} /> : null}
        {inv.online_url && !STORE_APP ? <Btn title="Open in Xero" kind="secondary" onPress={() => Linking.openURL(inv.online_url)} /> : null}
        {office && inv.status !== 'voided' && !inv.xero_invoice_id ? <Btn title={inv.emailed_at ? 'Email again' : 'Email to client'} kind="secondary" busy={busy === 'email'} onPress={email} /> : null}
        {office && inv.status === 'open' && !inv.xero_invoice_id && xero?.connected ? <Btn title="Send to Xero" kind="secondary" busy={busy === 'xero'} onPress={toXero} /> : null}
        {office && inv.status === 'open' && !inv.xero_invoice_id && !paying ? <Btn title="Record EFT received" kind="secondary" onPress={() => setPaying(true)} /> : null}
        {office && inv.status === 'open' && Number(inv.amount_paid) === 0 && !voiding ? <Btn title="Void" kind="ghost" onPress={() => setVoiding(true)} /> : null}
      </View>
      {office && inv.status === 'open' && inv.xero_invoice_id ? <L>Reconcile payments in Xero, then tap Refresh from Xero under Who owes what.</L> : null}
      {paying ? <Card><Payment inv={inv} onDone={() => { setPaying(false); setMsg('Payment saved.'); load(); }} /></Card> : null}
      {voiding ? (
        <Card>
          <L>Voiding cancels this invoice{inv.xero_invoice_id ? ' here and in Xero' : ''}. Its loads go back under Ready to invoice so you can invoice them again.</L>
          <Field label="Why is it voided?" value={reason} onChangeText={setReason} placeholder="Wrong PO number" />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Btn title="Void invoice" busy={busy === 'void'} onPress={() => confirmAction('Void this invoice?', `${inv.number} for ${randc(inv.total)}`, 'Void', doVoid)} />
            <Btn title="Keep it" kind="ghost" onPress={() => setVoiding(false)} />
          </View>
        </Card>
      ) : null}
    </View>
  );
}

// ---------- Invoice list (office and client) ----------
export function InvoiceList({ office, onOpen }) {
  const [rows, setRows] = useState(null);
  const [filter, setFilter] = useState('open');
  useEffect(() => {
    supabase.from('client_invoices').select('id, number, bill_to_name, from_name, issue_date, due_date, total, amount_paid, status, xero_invoice_id')
      .order('created_at', { ascending: false }).limit(300).then(({ data }) => setRows(data ?? []));
  }, []);
  if (rows === null) return <SkeletonList />;
  const shown = rows.filter((r) => filter === 'all' || (filter === 'overdue' ? r.status === 'open' && daysLate(r) > 0 : r.status === filter));
  const n = (f) => rows.filter((r) => (f === 'overdue' ? r.status === 'open' && daysLate(r) > 0 : r.status === f)).length || '';
  return (
    <View style={{ gap: 10 }}>
      <Pills items={[['open', 'Unpaid', n('open')], ['overdue', 'Overdue', n('overdue')], ['paid', 'Paid'], ['all', 'All']]} value={filter} onChange={setFilter} />
      {shown.map((r) => {
        const [label, tone] = invoiceState(r);
        return (
          <Pressable key={r.id} accessibilityRole="button" onPress={() => onOpen(r.id)}>
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <Text style={{ flex: 1, fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{r.number} · {office ? r.bill_to_name : r.from_name}</Text>
                <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{randc(r.status === 'open' ? owed(r) : r.total)}</Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <Pill text={label} tone={tone} />
                <L>Due {r.due_date}{office && r.xero_invoice_id ? ' · in Xero' : ''}</L>
              </View>
            </Card>
          </Pressable>
        );
      })}
      {!shown.length && <L>{rows.length ? 'No invoices here.' : office ? 'No invoices yet. Start under Ready to invoice.' : 'No invoices from your transporters yet.'}</L>}
    </View>
  );
}

// ---------- Who owes what ----------
function Owed({ xero }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => { const { data, error } = await supabase.rpc('client_balances'); if (error) setErr(error.message); setRows(data ?? []); }, []);
  useEffect(() => { load(); }, [load]);
  async function refreshXero() {
    setBusy(true); setErr(''); setMsg('');
    try { const r = await callFn('client-invoicing', { action: 'sync' }); setMsg(r.log?.length ? r.log.join(' · ') : 'Up to date with Xero.'); }
    catch (e) { setErr(e.message); }
    setBusy(false); load();
  }
  if (rows === null) return <SkeletonList />;
  const sum = (k) => rows.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  const late = sum('owed') - sum('not_due');
  return (
    <View style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Stat value={money(sum('owed'))} label="Owed to you" tone="red" />
        <Stat value={money(late)} label="Overdue" tone={late > 0 ? 'bad' : 'mut'} />
        <Stat value={money(sum('d61_90') + sum('d90'))} label="Over 60 days late" tone={sum('d61_90') + sum('d90') > 0 ? 'bad' : 'mut'} />
      </View>
      {xero?.connected ? <Btn title="Refresh from Xero" kind="secondary" busy={busy} onPress={refreshXero} /> : null}
      <Notice text={msg} />
      <ErrorText text={err} />
      {rows.map((r) => (
        <Card key={r.bill_key}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{r.name}</Text>
            <Text style={{ fontSize: 17, fontWeight: '800', color: C.ink, fontFamily: FONT }}>{randc(r.owed)}</Text>
          </View>
          <L>{r.invoices} unpaid invoice{r.invoices === 1 ? '' : 's'}{r.oldest_overdue ? ` · oldest due ${r.oldest_overdue}` : ''}</L>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {[['not_due', 'Not due yet', 'ok'], ['d1_30', '1 to 30 days late', 'warn'], ['d31_60', '31 to 60 days', 'bad'], ['d61_90', '61 to 90 days', 'bad'], ['d90', 'Over 90 days', 'bad']]
              .filter(([k]) => Number(r[k]) > 0).map(([k, t, tone]) => <Pill key={k} text={`${t}: ${randc(r[k])}`} tone={tone} />)}
          </View>
        </Card>
      ))}
      {!rows.length && <Notice text="Nobody owes you anything right now." />}
    </View>
  );
}

// ---------- Settings and Xero ----------
function Settings({ company, settings, xero, onSaved, reloadXero }) {
  const s = settings ?? {};
  const [f, setF] = useState({
    prefix: s.prefix ?? 'INV-', next_number: String(s.next_number ?? 1), terms_days: String(s.terms_days ?? 30),
    vat_registered: s.vat_registered ?? true, vat_number: s.vat_number ?? '', address: s.address ?? '', bank_details: s.bank_details ?? '',
    footer: s.footer ?? '', detention_rate: String(s.detention_rate ?? 0), xero_account_code: s.xero_account_code ?? '200'
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  async function save() {
    setErr(''); setMsg('');
    const next = parseInt(f.next_number, 10), terms = parseInt(f.terms_days, 10), rate = num(f.detention_rate || '0');
    if (!(next >= 1)) return setErr('The next invoice number must be 1 or more.');
    if (!(terms >= 0 && terms <= 120)) return setErr('Payment terms must be 0 to 120 days.');
    if (isNaN(rate) || rate < 0) return setErr('Waiting time rate must be a number, like 450.');
    if (f.vat_registered && !f.vat_number.trim()) return setErr('Add your VAT number, or untick VAT registered.');
    setBusy(true);
    const { error } = await supabase.from('invoice_settings').upsert({
      company_id: company.id, prefix: f.prefix.trim(), next_number: next, terms_days: terms, vat_registered: f.vat_registered,
      vat_number: f.vat_number.trim() || null, address: f.address.trim() || null, bank_details: f.bank_details.trim() || null,
      footer: f.footer.trim() || null, detention_rate: rate, xero_account_code: f.xero_account_code.trim() || '200', updated_at: new Date().toISOString()
    });
    setBusy(false);
    if (error) return setErr('Could not save. ' + error.message);
    setMsg('Saved.'); onSaved();
  }
  async function connect() {
    setErr('');
    try { const { url } = await callFn('client-invoicing', { action: 'xero_connect' }); Linking.openURL(url); }
    catch (e) { setErr(e.message); }
  }
  async function disconnect() {
    try { await callFn('client-invoicing', { action: 'xero_disconnect' }); reloadXero(); } catch (e) { setErr(e.message); }
  }
  return (
    <View style={{ gap: 12 }}>
      <Section icon="invoices" title="Xero" summary={xero?.connected ? `Connected to ${xero.tenant_name}` : 'Not connected'} open>
        {xero?.connected
          ? <><Notice text={`Connected to ${xero.tenant_name}. New invoices go to Xero with the POD photos, and Xero emails them to the client.`} />
            {xero.last_error ? <ErrorText text={`Last problem: ${xero.last_error}`} /> : null}
            <Btn title="Disconnect Xero" kind="ghost" onPress={() => confirmAction('Disconnect Xero?', 'Invoices already in Xero stay there. New ones stay in the app until you connect again.', 'Disconnect', disconnect)} /></>
          : <><L>Connect your own Xero and every invoice you make here is created there, with the POD photos attached, and payments you reconcile in Xero show here. Without Xero you email invoices from here and record EFTs yourself.</L>
            {xero && !xero.configured ? <L>Xero is not switched on for TSN Fleet yet. TSN Kunye is setting it up.</L> : <Btn title="Connect Xero" onPress={connect} />}
            <Btn title="I have connected, check again" kind="ghost" onPress={reloadXero} /></>}
      </Section>
      <Section icon="invoices" title="Invoice details" summary={`${f.prefix}${String(f.next_number).padStart(4, '0')} next · ${f.terms_days} days to pay`} open={!settings}>
        <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
          <View style={{ flexGrow: 1, flexBasis: 110 }}><Field label="Number starts with" value={f.prefix} onChangeText={set('prefix')} /></View>
          <View style={{ flexGrow: 1, flexBasis: 110 }}><Field label="Next number" value={f.next_number} onChangeText={set('next_number')} keyboardType="number-pad" /></View>
          <View style={{ flexGrow: 1, flexBasis: 110 }}><Field label="Days to pay" value={f.terms_days} onChangeText={set('terms_days')} keyboardType="number-pad" /></View>
        </View>
        <Check on={f.vat_registered} onPress={() => set('vat_registered')(!f.vat_registered)} label="VAT registered" sub="Adds 15% VAT and prints Tax invoice" />
        {f.vat_registered ? <Field label="Your VAT number" value={f.vat_number} onChangeText={set('vat_number')} keyboardType="number-pad" /> : null}
        <Field label="Your address on invoices" value={f.address} onChangeText={set('address')} multiline />
        <Field label="Bank details for EFT" value={f.bank_details} onChangeText={set('bank_details')} multiline placeholder="Bank, account name, account number, branch code" />
        <Field label="Waiting time rate (R per hour, 0 = don't charge)" value={f.detention_rate} onChangeText={set('detention_rate')} keyboardType="decimal-pad" />
        <Field label="Footer (optional)" value={f.footer} onChangeText={set('footer')} placeholder="Company registration number, terms" />
        {xero?.connected ? <Field label="Xero sales account code" value={f.xero_account_code} onChangeText={set('xero_account_code')} /> : null}
        <Notice text={msg} />
        <ErrorText text={err} />
        <Btn title="Save" onPress={save} busy={busy} />
      </Section>
    </View>
  );
}

// ---------- The Invoices screen of the control room / company admin ----------
export default function Invoices({ company, onDetail }) {
  const [tab, setTab] = useState('ready');
  const [open, setOpen] = useState(null);
  const [settings, setSettings] = useState(undefined);
  const [xero, setXero] = useState(null);
  const [msg, setMsg] = useState('');
  const [key, setKey] = useState(0);
  const brand = { color: company.brand_color, logo: company.brand_logo };
  const loadSettings = useCallback(async () => {
    const { data } = await supabase.from('invoice_settings').select('*').eq('company_id', company.id).maybeSingle();
    setSettings(data ?? null);
  }, [company.id]);
  const loadXero = useCallback(async () => { try { setXero(await callFn('client-invoicing', { action: 'status' })); } catch { setXero({ connected: false, configured: false }); } }, []);
  useEffect(() => { loadSettings(); loadXero(); }, [loadSettings, loadXero]);
  useEffect(() => { onDetail?.(!!open); }, [open, onDetail]);

  if (open) return <InvoiceView id={open} brand={brand} office xero={xero} onBack={() => { setOpen(null); setKey((k) => k + 1); }} />;
  return (
    <View style={{ gap: 12 }}>
      <Pills items={[['ready', 'Ready to invoice'], ['list', 'Invoices'], ['owed', 'Who owes what'], ['settings', 'Settings']]} value={tab} onChange={(t) => { setMsg(''); setTab(t); }} />
      <Notice text={msg} />
      {tab !== 'settings' && settings === null ? <Notice tone="warn" text="Add your bank details and VAT number under Settings before you send your first invoice." /> : null}
      {tab === 'ready' && <Ready key={key} settings={settings} xero={xero} onMade={(id, m) => { setMsg(m); setOpen(id); }} />}
      {tab === 'list' && <InvoiceList key={key} office onOpen={setOpen} />}
      {tab === 'owed' && <Owed key={key} xero={xero} />}
      {tab === 'settings' && settings !== undefined && <Settings company={company} settings={settings} xero={xero} onSaved={loadSettings} reloadXero={loadXero} />}
    </View>
  );
}
