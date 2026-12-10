import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { supabase, C } from '../lib';
import { Btn, Card, ErrorText, Field, L, Pill, Stat } from '../ui';
import { InvoiceList, PLAN_TEXT, QuoteLines, STATUS_TEXT, rand, useBilling } from '../components/Billing';

// TSN admin CRM for transporters on the platform: plans, invoices, payments, blocking, notes.
async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
async function fn(body) {
  const { data, error } = await supabase.functions.invoke('billing', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch {}
    throw new Error(msg);
  }
  return data;
}
const when = (iso) => (iso ? new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');
const FILTERS = [['all', 'All'], ['overdue', 'Overdue'], ['trial', 'Trial'], ['paid', 'Paid'], ['free', 'Free'], ['follow', 'Follow up']];

function Chips({ items, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map(([k, label]) => (
        <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: value === k }} onPress={() => onChange(k)}
          style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: value === k ? C.red : C.line, backgroundColor: value === k ? C.redSoft : C.fill }}>
          <Text style={{ fontWeight: '700', color: value === k ? C.redInk : C.ink }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function Subscribers() {
  const [rows, setRows] = useState([]);
  const [open, setOpen] = useState(null);
  const [filter, setFilter] = useState('all');
  const [err, setErr] = useState('');
  const refresh = useCallback(async () => {
    try { setRows(await rpc('admin_subscribers')); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  if (open) return <Account companyId={open} onBack={() => { setOpen(null); refresh(); }} />;

  const today = new Date().toISOString().slice(0, 10);
  const mrr = rows.filter((r) => r.plan === 'paid').reduce((a, r) => a + Number(r.monthly), 0);
  const overdue = rows.reduce((a, r) => a + Number(r.amount_overdue ?? 0), 0);
  const blocked = rows.filter((r) => ['restricted', 'suspended'].includes(r.status)).length;
  const shown = rows.filter((r) => filter === 'all' ? true
    : filter === 'overdue' ? r.days_overdue > 0
    : filter === 'follow' ? r.next_follow_up && r.next_follow_up <= today
    : r.plan === filter);

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Stat value={rand(mrr).replace(/\.\d\d$/, '')} label="Monthly recurring, excl. VAT" tone="ok" />
        <Stat value={rows.filter((r) => r.plan === 'trial').length} label="On free trial" tone="mut" onPress={() => setFilter('trial')} />
        <Stat value={rand(overdue).replace(/\.\d\d$/, '')} label="Overdue" tone={overdue ? 'warn' : 'mut'} onPress={() => setFilter('overdue')} />
        <Stat value={blocked} label="Restricted or suspended" tone={blocked ? 'bad' : 'mut'} onPress={() => setFilter('overdue')} />
      </View>
      <XeroCard onRan={refresh} />
      <Chips items={FILTERS} value={filter} onChange={setFilter} />
      <ErrorText text={err} />
      {shown.map((r) => {
        const [st, tone] = STATUS_TEXT[r.status] ?? [r.status, 'mut'];
        return (
          <Pressable key={r.company_id} accessibilityRole="button" onPress={() => setOpen(r.company_id)}>
            <Card style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text style={{ flex: 1, minWidth: 160, fontSize: 17, fontWeight: '700', color: C.ink }}>{r.name}</Text>
                <Pill text={PLAN_TEXT[r.plan] ?? r.plan} tone="mut" />
                <Pill text={st} tone={tone} />
              </View>
              <L>{r.account_ref} · {r.trucks} trucks · {rand(r.monthly)} a month{r.plan === 'trial' ? ` after trial (ends ${r.trial_ends})` : ''}</L>
              {r.amount_due > 0 ? <L style={{ color: r.days_overdue > 0 ? C.bad : C.mut }}>{rand(r.amount_due)} due{r.days_overdue > 0 ? `, ${rand(r.amount_overdue)} overdue (${r.days_overdue} days)` : ''}</L> : null}
              {r.next_follow_up ? <L>Follow up {r.next_follow_up}</L> : null}
            </Card>
          </Pressable>
        );
      })}
      {!shown.length && <L>No accounts here.</L>}
      <Settings />
    </View>
  );
}

function XeroCard({ onRan }) {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => { try { setS(await fn({ action: 'status' })); } catch (e) { setErr(e.message); } }, []);
  useEffect(() => { load(); }, [load]);

  async function connect() {
    setErr('');
    try { const r = await fn({ action: 'xero_connect' }); Linking.openURL(r.url); } catch (e) { setErr(e.message); }
  }
  async function run() {
    setErr(''); setMsg(''); setBusy(true);
    try {
      const r = await fn({ action: 'run' });
      setMsg(`Done. ${r.daily?.invoices_created ?? 0} new invoices, ${(r.daily?.status_changes ?? 0) + (r.status_changes_after_sync ?? 0)} status changes.${r.log?.length ? ' ' + r.log.join(' · ') : ''}`);
      load(); onRan();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Card style={{ gap: 8 }}>
      <L>Xero</L>
      {!s ? <L>Checking…</L> : s.connected ? (
        <Text style={{ fontSize: 15, color: C.ink }}>Connected to {s.tenant_name}. Last sync {when(s.last_sync_at)}. Invoices are sent to Xero and payments read back every hour.</Text>
      ) : (
        <Text style={{ fontSize: 15, color: C.ink }}>
          {s.configured ? 'Not connected yet. Invoices stay in the app and you record EFTs by hand until you connect.'
            : 'Xero is not set up yet (the Xero app keys are missing). Invoices stay in the app and you record EFTs by hand.'}
        </Text>
      )}
      {s?.last_error ? <L style={{ color: C.bad }}>Last Xero error: {s.last_error}</L> : null}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Btn title={busy ? 'Running…' : 'Run billing and sync now'} onPress={run} busy={busy} />
        {s?.configured && !s.connected ? <Btn title="Connect Xero" kind="secondary" onPress={connect} /> : null}
      </View>
      {msg ? <L style={{ color: C.ok }}>{msg}</L> : null}
      <ErrorText text={err} />
    </Card>
  );
}

function Account({ companyId, onBack }) {
  const [b, refresh, setB] = useBilling(companyId);
  const [sub, setSub] = useState(null);
  const [name, setName] = useState('');
  const [modules, setModules] = useState([]);
  const [on, setOn] = useState(new Set());
  const [events, setEvents] = useState([]);
  const [note, setNote] = useState('');
  const [follow, setFollow] = useState('');
  const [pauseTo, setPauseTo] = useState('');
  const [trialTo, setTrialTo] = useState('');
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState('');
  const [invKey, setInvKey] = useState(0);

  const load = useCallback(async () => {
    const [{ data: s }, { data: co }, { data: m }, { data: cm }, { data: ev }] = await Promise.all([
      supabase.from('company_subscriptions').select('*').eq('company_id', companyId).single(),
      supabase.from('companies').select('name').eq('id', companyId).single(),
      supabase.from('billing_modules').select('*').eq('active', true).order('sort'),
      supabase.from('company_modules').select('module_code').eq('company_id', companyId),
      supabase.from('billing_events').select('*').eq('company_id', companyId).order('at', { ascending: false }).limit(100)
    ]);
    setSub(s); setName(co?.name ?? ''); setModules(m ?? []); setOn(new Set((cm ?? []).map((x) => x.module_code))); setEvents(ev ?? []);
    setFollow(s?.next_follow_up ?? '');
  }, [companyId]);
  useEffect(() => { load(); }, [load]);

  async function act(action, val) {
    setErr(''); setSaved('');
    try { setB(await rpc('admin_account', { c: companyId, action, val: val ?? null })); load(); setInvKey((k) => k + 1); }
    catch (e) { setErr(e.message); }
  }
  async function saveDetails() {
    setErr(''); setSaved('');
    const custom = String(sub.custom_monthly ?? '').trim();
    const { error } = await supabase.from('company_subscriptions').update({
      billing_contact: sub.billing_contact || null, billing_email: sub.billing_email || null,
      vat_number: sub.vat_number || null, billing_address: sub.billing_address || null,
      custom_monthly: custom === '' ? null : Number(custom.replace(/[^\d.]/g, ''))
    }).eq('company_id', companyId);
    if (error) return setErr(error.message);
    setSaved('Saved.'); refresh();
  }

  if (!b || !sub) return <L>Loading…</L>;
  const [st, tone] = STATUS_TEXT[b.status] ?? [b.status, 'mut'];
  const set = (k) => (v) => setSub((x) => ({ ...x, [k]: v }));
  const tier = b.quote?.tier;

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ flex: 1, fontSize: 24, fontWeight: '800', color: C.ink }}>{name}</Text>
        <Btn title="Back" kind="ghost" onPress={onBack} />
      </View>
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text selectable style={{ flex: 1, fontSize: 20, fontWeight: '800', color: C.redInk }}>{b.account_ref}</Text>
          <Pill text={PLAN_TEXT[b.plan] ?? b.plan} tone="mut" />
          <Pill text={st} tone={tone} />
        </View>
        {b.plan === 'trial' && <L>Trial ends {b.trial_ends} ({b.trial_days_left} days). {b.wants_paid ? 'Chose Paid.' : 'Has not chosen Paid yet: moves to Free.'}</L>}
        {b.amount_due > 0 && <L style={{ color: b.days_overdue > 0 ? C.bad : C.ink }}>{rand(b.amount_due)} due{b.days_overdue > 0 ? `, of which ${rand(b.amount_overdue)} is ${b.days_overdue} days overdue. Restricted from ${b.restrict_on}, suspended from ${b.suspend_on}.` : ''}</L>}
        {b.promise_until ? <L>Promise to pay until {when(b.promise_until)}</L> : null}
        {b.blocking_paused_until ? <L>Blocking paused to the end of {new Date(new Date(b.blocking_paused_until).getTime() - 1000).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })}</L> : null}
        <L>Monthly charge now ({b.quote?.trucks} trucks, {b.quote?.tier_name} tier):</L>
        <QuoteLines quote={b.quote} />
      </Card>

      <Card style={{ gap: 10 }}>
        <L>Actions</L>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          {b.days_overdue > 0 && <Btn title="Promise to pay" kind="secondary" onPress={() => act('promise', 'proof of payment received')} />}
          {(b.promise_until || b.blocking_paused_until) && <Btn title="Clear pause and promise" kind="secondary" onPress={() => act('resume')} />}
          {sub.manual_suspended ? <Btn title="Lift suspension" kind="secondary" onPress={() => act('unsuspend')} />
            : <Btn title="Suspend now" kind="danger" onPress={() => act('suspend')} />}
        </View>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <View style={{ flex: 1, minWidth: 180 }}><Field label="Pause blocking until (YYYY-MM-DD)" value={pauseTo} onChangeText={setPauseTo} placeholder="2027-01-31" /></View>
          <Btn title="Pause" kind="secondary" onPress={() => act('pause', pauseTo)} />
        </View>
        <L>Plan</L>
        <Chips items={[['trial', 'Trial'], ['paid', 'Paid'], ['free', 'Free'], ['cancelled', 'Cancelled']]} value={b.plan} onChange={(p) => act('plan', p)} />
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <View style={{ flex: 1, minWidth: 180 }}><Field label="Trial ends on (YYYY-MM-DD)" value={trialTo} onChangeText={setTrialTo} placeholder={b.trial_ends} /></View>
          <Btn title="Set trial end" kind="secondary" onPress={() => act('trial_ends', trialTo)} />
        </View>
      </Card>

      <Card style={{ gap: 8 }}>
        <L>Add-ons {b.plan === 'trial' ? '(everything is on during the trial; these are what they keep on Paid)' : ''}</L>
        {modules.map((m) => {
          const price = m.truck_price != null ? `${rand(m.truck_price)} per truck` : (() => {
            const p = m.tier_prices?.[tier === 'free' ? 'starter' : tier];
            return p != null ? `${rand(p)} on ${b.quote?.tier_name}` : `not on ${b.quote?.tier_name}`;
          })();
          const isOn = on.has(m.code);
          return (
            <View key={m.code} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ flex: 1, minWidth: 160, fontSize: 15, color: C.ink }}>{m.name} · {price}</Text>
              <Btn title={isOn ? 'Switch off' : 'Switch on'} kind={isOn ? 'secondary' : 'ghost'} onPress={() => act(isOn ? 'module_off' : 'module_on', m.code)} />
            </View>
          );
        })}
      </Card>

      <Card style={{ gap: 10 }}>
        <L>Billing details</L>
        <Field label="Billing contact" value={sub.billing_contact ?? ''} onChangeText={set('billing_contact')} />
        <Field label="Email for invoices" value={sub.billing_email ?? ''} onChangeText={set('billing_email')} autoCapitalize="none" keyboardType="email-address" />
        <Field label="VAT number" value={sub.vat_number ?? ''} onChangeText={set('vat_number')} />
        <Field label="Address" value={sub.billing_address ?? ''} onChangeText={set('billing_address')} />
        <Field label="Agreed monthly price, excl. VAT (Enterprise only, blank = tier price)" value={sub.custom_monthly == null ? '' : String(sub.custom_monthly)} onChangeText={set('custom_monthly')} keyboardType="decimal-pad" />
        <L>{sub.xero_contact_id ? 'Linked to a Xero contact.' : 'Not in Xero yet: the contact is created with the first invoice.'}</L>
        <Btn title="Save details" onPress={saveDetails} />
        {saved ? <L style={{ color: C.ok }}>{saved}</L> : null}
      </Card>

      <Card style={{ gap: 6 }}>
        <L>Invoices</L>
        <InvoiceList key={invKey} companyId={companyId} admin onChanged={() => { refresh(); load(); }} />
      </Card>

      <Card style={{ gap: 10 }}>
        <L>Notes and history</L>
        <Field label="Add a note (call, promise, query)" value={note} onChangeText={setNote} multiline />
        <Btn title="Save note" kind="secondary" onPress={async () => { await act('note', note); setNote(''); }} />
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <View style={{ flex: 1, minWidth: 180 }}><Field label="Follow up on (YYYY-MM-DD)" value={follow} onChangeText={setFollow} /></View>
          <Btn title="Set" kind="secondary" onPress={() => act('follow_up', follow)} />
        </View>
        {events.map((e) => (
          <Text key={e.id} style={{ fontSize: 14, color: e.kind === 'note' ? C.ink : C.mut }}>{when(e.at)} · {e.detail}</Text>
        ))}
      </Card>
      <ErrorText text={err} />
    </View>
  );
}

function Settings() {
  const [open, setOpen] = useState(false);
  const [s, setS] = useState(null);
  const [tiers, setTiers] = useState([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return;
    (async () => {
      const [{ data: cfg }, { data: t }] = await Promise.all([
        supabase.from('billing_settings').select('*').eq('id', 1).single(),
        supabase.from('billing_tiers').select('*').order('sort')
      ]);
      setS(cfg); setTiers(t ?? []);
    })();
  }, [open]);

  async function save() {
    setErr(''); setMsg('');
    const num = (v) => Number(String(v).replace(/[^\d.]/g, ''));
    const { error } = await supabase.from('billing_settings').update({
      bank_details: s.bank_details, xero_account_code: s.xero_account_code,
      warn_after: num(s.warn_after), restrict_after: num(s.restrict_after), suspend_after: num(s.suspend_after),
      promise_days: num(s.promise_days), free_max_trucks: num(s.free_max_trucks), updated_at: new Date().toISOString()
    }).eq('id', 1);
    if (error) return setErr(error.message);
    for (const t of tiers) {
      const { error: e2 } = await supabase.from('billing_tiers').update({ base_price: num(t.base_price), max_trucks: t.max_trucks === null || t.max_trucks === '' ? null : num(t.max_trucks), extra_truck_price: num(t.extra_truck_price) }).eq('code', t.code);
      if (e2) return setErr(e2.message);
    }
    setMsg('Saved. New prices apply from the next invoice.');
  }

  if (!open) return <Btn title="Billing settings and prices" kind="ghost" onPress={() => setOpen(true)} />;
  if (!s) return <L>Loading settings…</L>;
  const set = (k) => (v) => setS((x) => ({ ...x, [k]: v }));
  const setTier = (code, k) => (v) => setTiers((all) => all.map((t) => (t.code === code ? { ...t, [k]: v } : t)));
  return (
    <Card style={{ gap: 10 }}>
      <L>Billing settings</L>
      <Field label="Bank details shown to subscribers" value={s.bank_details} onChangeText={set('bank_details')} multiline />
      <Field label="Xero income account code" value={s.xero_account_code} onChangeText={set('xero_account_code')} />
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[['warn_after', 'Warning after (days)'], ['restrict_after', 'Restricted after'], ['suspend_after', 'Suspended after'], ['promise_days', 'Promise to pay (days)'], ['free_max_trucks', 'Free version trucks']].map(([k, label]) => (
          <View key={k} style={{ flex: 1, minWidth: 140 }}><Field label={label} value={String(s[k])} onChangeText={set(k)} keyboardType="number-pad" /></View>
        ))}
      </View>
      <L>Tiers (excl. VAT per month). Add-on prices are in the billing_modules table.</L>
      {tiers.map((t) => (
        <View key={t.code} style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <Text style={{ width: 90, fontSize: 15, fontWeight: '600', color: C.ink, paddingBottom: 14 }}>{t.name}</Text>
          <View style={{ flex: 1, minWidth: 100 }}><Field label="Up to trucks" value={t.max_trucks == null ? '' : String(t.max_trucks)} onChangeText={setTier(t.code, 'max_trucks')} keyboardType="number-pad" /></View>
          <View style={{ flex: 1, minWidth: 100 }}><Field label="Price (R)" value={String(t.base_price)} onChangeText={setTier(t.code, 'base_price')} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1, minWidth: 100 }}><Field label="Per extra truck" value={String(t.extra_truck_price)} onChangeText={setTier(t.code, 'extra_truck_price')} keyboardType="decimal-pad" /></View>
        </View>
      ))}
      <ErrorText text={err} />
      {msg ? <L style={{ color: C.ok }}>{msg}</L> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Btn title="Save settings" onPress={save} />
        <Btn title="Close" kind="ghost" onPress={() => setOpen(false)} />
      </View>
    </Card>
  );
}
