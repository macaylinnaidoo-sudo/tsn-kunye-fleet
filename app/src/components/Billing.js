import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { supabase, C, STORE_APP } from '../lib';
import { Btn, Card, ErrorText, Field, H, L, Pill } from '../ui';

export const rand = (n) => 'R' + Number(n ?? 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (d) => (d ? new Date(d + (String(d).length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

export const STATUS_TEXT = {
  active: ['Active', 'ok'], warning: ['Payment overdue', 'warn'], restricted: ['Restricted', 'bad'],
  suspended: ['Suspended', 'bad'], cancelled: ['Cancelled', 'bad']
};
export const PLAN_TEXT = { trial: 'Free trial', paid: 'Paid', free: 'Free version', cancelled: 'Cancelled' };

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

// Account billing for a transporter's control room (and for TSN admins looking at one account).
export function useBilling(companyId) {
  const [b, setB] = useState(null);
  const refresh = useCallback(async () => {
    try { setB(await rpc('my_billing', companyId ? { c: companyId } : {})); } catch { setB(null); }
  }, [companyId]);
  useEffect(() => { refresh(); }, [refresh]);
  return [b, refresh, setB];
}

// One-line notice at the top of the control room: trial ending, invoice overdue, account on hold.
export function BillingBanner({ b, onOpen }) {
  if (!b) return null;
  let text = null, tone = 'warn';
  if (STORE_APP) {
    // Store rules: no prices, upgrade prompts or payment instructions in the phone app.
    if (b.status === 'warning') text = "There is a billing matter on your company's account. Your account owner can sort it out with TSN Kunye.";
    else if (b.status === 'restricted') { tone = 'bad'; text = "New loads are paused on your company's account. Your account owner can sort it out with TSN Kunye."; }
    if (!text) return null;
    return <Text accessibilityRole="alert" style={{ padding: 14, borderRadius: 16, overflow: 'hidden', backgroundColor: tone === 'bad' ? C.badb : C.warnb, color: tone === 'bad' ? C.bad : C.warn, fontSize: 15, fontWeight: '600' }}>{text}</Text>;
  }
  if (b.status === 'warning') text = `Invoice overdue: ${rand(b.amount_overdue)}. Pay by EFT with reference ${b.account_ref}. New loads pause on ${date(b.restrict_on)}.`;
  else if (b.status === 'restricted') { tone = 'bad'; text = `New loads are paused: ${rand(b.amount_overdue)} is overdue. Pay with reference ${b.account_ref}. Account suspends on ${date(b.suspend_on)}.`; }
  else if (b.plan === 'trial' && b.trial_day >= (b.trial_notice_days?.[0] ?? 60)) {
    text = b.wants_paid
      ? `Your free trial ends in ${b.trial_days_left} days. You are set to carry on with Paid, ${rand(b.quote?.total)} a month incl. VAT.`
      : `Your free trial ends in ${b.trial_days_left} days. Choose Paid to keep everything, or you move to the Free version (up to ${b.free_max_trucks} trucks).`;
  } else if (b.plan === 'free' && b.quote?.trucks > b.free_max_trucks) text = `You have ${b.quote.trucks} trucks on the Free version, which allows ${b.free_max_trucks}. Move to Paid to add more.`;
  if (!text) return null;
  const fg = tone === 'bad' ? C.bad : C.warn;
  return (
    <Pressable accessibilityRole="button" onPress={onOpen}
      style={{ padding: 14, borderRadius: 16, backgroundColor: tone === 'bad' ? C.badb : C.warnb, gap: 4 }}>
      <Text style={{ color: fg, fontSize: 15, fontWeight: '600' }}>{text}</Text>
      <Text style={{ color: fg, fontSize: 14, textDecorationLine: 'underline' }}>Open Billing</Text>
    </Pressable>
  );
}

export function QuoteLines({ quote }) {
  if (!quote) return null;
  return (
    <View style={{ gap: 4 }}>
      {quote.lines.map((l, i) => (
        <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}>
          <Text style={{ flex: 1, color: C.ink, fontSize: 15 }}>{l.quantity > 1 ? `${l.quantity} x ` : ''}{l.description}</Text>
          <Text style={{ color: C.ink, fontSize: 15 }}>{rand(l.amount)}</Text>
        </View>
      ))}
      {!quote.lines.length && <L>Nothing to pay on the {quote.tier_name} tier with no add-ons.</L>}
      <Text style={{ color: C.mut, fontSize: 14 }}>Excl. VAT {rand(quote.subtotal)} · VAT {rand(quote.vat)} · Total {rand(quote.total)} a month</Text>
    </View>
  );
}

export function InvoiceList({ companyId, admin, onChanged }) {
  const [invs, setInvs] = useState([]);
  const [paying, setPaying] = useState(null);
  const [amount, setAmount] = useState('');
  const [err, setErr] = useState('');
  const refresh = useCallback(async () => {
    const { data } = await supabase.from('billing_invoices').select('*').eq('company_id', companyId).order('period_start', { ascending: false });
    setInvs(data ?? []);
  }, [companyId]);
  useEffect(() => { refresh(); }, [refresh]);

  async function record(inv) {
    setErr('');
    try {
      await rpc('admin_record_payment', { inv_id: inv.id, amount: Number(String(amount).replace(/[^\d.]/g, '')), note: 'EFT' });
      setPaying(null); setAmount(''); refresh(); onChanged?.();
    } catch (e) { setErr(e.message); }
  }

  if (!invs.length) return <L>No invoices yet.</L>;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <View style={{ gap: 8 }}>
      {invs.map((i) => {
        const late = i.status === 'open' && i.amount_due > 0 && i.due_date < today;
        return (
          <View key={i.id} style={{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ flex: 1, minWidth: 160, fontSize: 16, fontWeight: '600', color: C.ink }}>{i.number ?? 'Invoice (not in Xero yet)'} · {date(i.period_start)} to {date(i.period_end)}</Text>
              <Pill text={i.status === 'paid' ? 'Paid' : i.status === 'voided' ? 'Voided' : late ? 'Overdue' : 'Due ' + date(i.due_date)} tone={i.status === 'paid' ? 'ok' : late ? 'bad' : i.status === 'voided' ? 'mut' : 'warn'} />
            </View>
            <L>{rand(i.total)} incl. VAT{i.status === 'open' && i.amount_due !== i.total ? ` · ${rand(i.amount_due)} still due` : ''} · {i.truck_count} trucks · due {date(i.due_date)}</L>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {i.online_url && !STORE_APP ? <Btn title="View invoice" kind="secondary" onPress={() => Linking.openURL(i.online_url)} /> : null}
              {admin && i.status === 'open' && !i.xero_invoice_id && paying !== i.id && <Btn title="Record EFT received" kind="secondary" onPress={() => { setPaying(i.id); setAmount(String(i.amount_due)); }} />}
              {admin && i.status === 'open' && i.xero_invoice_id ? <L>Reconcile the EFT in Xero; it shows here within the hour.</L> : null}
            </View>
            {paying === i.id && (
              <View style={{ gap: 8 }}>
                <Field label="Amount received (R)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn title="Save payment" onPress={() => record(i)} />
                  <Btn title="Cancel" kind="ghost" onPress={() => setPaying(null)} />
                </View>
              </View>
            )}
          </View>
        );
      })}
      <ErrorText text={err} />
    </View>
  );
}

function HowToPay({ b }) {
  return (
    <Card style={{ gap: 8 }}>
      <L>How to pay</L>
      <Text style={{ fontSize: 15, color: C.ink }}>Pay by EFT and use only this reference, so we can match your payment:</Text>
      <Text selectable style={{ fontSize: 28, fontWeight: '800', color: C.redInk, letterSpacing: 1 }}>{b.account_ref}</Text>
      <Text selectable style={{ fontSize: 15, color: C.ink }}>{b.bank_details}</Text>
      <L>Payments usually show within one working day of reaching our bank. Your account opens again automatically once it does.</L>
    </Card>
  );
}

function ChoosePaid({ b, onDone }) {
  const [f, setF] = useState({ contact: b.billing_contact ?? '', email: b.billing_email ?? '', vat: b.vat_number ?? '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setErr(''); setBusy(true);
    try { onDone(await rpc('choose_plan', { choice: 'paid', contact: f.contact, email: f.email, vat: f.vat })); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <View style={{ gap: 10 }}>
      <Field label="Who should invoices go to?" value={f.contact} onChangeText={(v) => setF((x) => ({ ...x, contact: v }))} />
      <Field label="Email for invoices" value={f.email} onChangeText={(v) => setF((x) => ({ ...x, email: v }))} autoCapitalize="none" keyboardType="email-address" />
      <Field label="VAT number (optional)" value={f.vat} onChangeText={(v) => setF((x) => ({ ...x, vat: v }))} />
      <ErrorText text={err} />
      <Btn title={b.plan === 'trial' ? 'Carry on with Paid after the trial' : 'Move to Paid'} onPress={save} busy={busy} />
    </View>
  );
}

// The Billing page in the control room.
export default function Billing({ b, setB, onBack }) {
  const [choosing, setChoosing] = useState(false);
  const [err, setErr] = useState('');
  if (!b) return <L>Loading billing…</L>;
  if (STORE_APP) return <StoreBilling b={b} onBack={onBack} />;
  const [st, tone] = STATUS_TEXT[b.status] ?? [b.status, 'mut'];
  const done = (nb) => { setB(nb); setChoosing(false); };

  async function toFree() {
    setErr('');
    try { done(await rpc('choose_plan', { choice: 'free' })); } catch (e) { setErr(e.message); }
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <H style={{ flex: 1 }}>Billing</H>
        {onBack && b.status !== 'suspended' && b.status !== 'cancelled' ? <Btn title="Back" kind="ghost" onPress={onBack} /> : null}
      </View>

      {(b.status === 'suspended' || b.status === 'cancelled') && (
        <Card style={{ backgroundColor: C.badb, borderColor: 'transparent', gap: 6 }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: C.bad }}>Your account is {b.status === 'cancelled' ? 'cancelled' : 'suspended'}</Text>
          <Text style={{ fontSize: 15, color: C.bad }}>
            {b.amount_overdue > 0 ? `${rand(b.amount_overdue)} is overdue. ` : ''}The control room is locked until it is paid. Drivers can finish trips already under way. Your data is safe.
          </Text>
        </Card>
      )}

      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ flex: 1, fontSize: 18, fontWeight: '700', color: C.ink }}>{PLAN_TEXT[b.plan] ?? b.plan}{b.quote?.tier_name && b.plan !== 'trial' ? ` · ${b.quote.tier_name} tier` : ''}</Text>
          <Pill text={st} tone={tone} />
        </View>
        {b.plan === 'trial' && <L>Everything is switched on until {date(b.trial_ends)} ({b.trial_days_left} days left). {b.wants_paid ? 'You have chosen to carry on with Paid.' : `After that you move to the Free version (up to ${b.free_max_trucks} trucks, standard features) unless you choose Paid.`}</L>}
        {b.plan === 'free' && <L>Up to {b.free_max_trucks} trucks with the standard features, at no cost. Move to Paid for more trucks and add-ons.</L>}
        <L>{b.plan === 'paid' ? 'Your monthly charge' : b.plan === 'trial' ? 'What you would pay a month after the trial' : 'What Paid would cost'} ({b.quote?.trucks ?? 0} trucks, {b.quote?.tier_name} tier):</L>
        <QuoteLines quote={b.quote} />
        <L>Tiers go by your number of trucks, so adding trucks can move you up a tier. Invoices go out on the 1st and are due on the 7th.</L>
        {!choosing && (b.plan === 'free' || (b.plan === 'trial' && !b.wants_paid)) && <Btn title={b.plan === 'trial' ? 'Choose Paid' : 'Move to Paid'} onPress={() => setChoosing(true)} />}
        {choosing && <ChoosePaid b={b} onDone={done} />}
        {b.plan === 'trial' && b.wants_paid && <Btn title="Change to the Free version after the trial" kind="ghost" onPress={toFree} />}
        <ErrorText text={err} />
      </Card>

      {(b.plan === 'paid' || b.amount_due > 0) && <HowToPay b={b} />}

      <Card style={{ gap: 6 }}>
        <L>Invoices</L>
        <InvoiceList companyId={b.company_id} />
      </Card>
    </View>
  );
}

// Phone app version of Billing (App Store 3.1.1/3.1.3, Google Play Payments): shows the plan and status only.
// Choosing a plan, prices, invoices and how to pay stay on the website, which the app does not link to.
function StoreBilling({ b, onBack }) {
  const [st, tone] = STATUS_TEXT[b.status] ?? [b.status, 'mut'];
  const locked = b.status === 'suspended' || b.status === 'cancelled';
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <H style={{ flex: 1 }}>Account</H>
        {onBack && !locked ? <Btn title="Back" kind="ghost" onPress={onBack} /> : null}
      </View>
      <Card style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ flex: 1, fontSize: 18, fontWeight: '700', color: C.ink }}>{PLAN_TEXT[b.plan] ?? b.plan}</Text>
          <Pill text={st} tone={tone} />
        </View>
        {locked
          ? <L>{`Your company's account is ${b.status}. Drivers can finish trips already under way, and your data is safe. Your account owner can sort it out with TSN Kunye.`}</L>
          : <L>Your company's plan is set up between your account owner and TSN Kunye.</L>}
      </Card>
    </View>
  );
}
