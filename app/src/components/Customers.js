import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT, timeOf, inviteCustomer } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice, Pill, Pills } from '../ui';

const EMPTY = { name: '', contact_name: '', phone: '', email: '', vat_no: '', address: '', notes: '' };
const FIELDS = [['name', 'Customer name'], ['contact_name', 'Contact person'], ['phone', 'Phone'], ['email', 'Email'],
  ['vat_no', 'VAT number'], ['address', 'Billing address'], ['notes', 'Notes (only your team sees these)']];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const ADD_WAYS = [['self', 'I fill in their details'], ['form', 'Send them a form to fill in']];

export function customerState(r) {
  if (r.client_company_id) return { text: 'On the app', tone: 'ok' };
  if (r.invited_at) return { text: `Form sent ${timeOf(r.invited_at)}`, tone: 'warn' };
  return { text: 'Not on the app', tone: 'mut' };
}

// The control room's own customers. Each one can stay off the app (the control room closes their loads),
// or be sent a digital onboarding form that gives them a free client account linked to this transporter.
export default function Customers({ company }) {
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState(null);   // a row being edited, or EMPTY for a new one
  const [way, setWay] = useState('self');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const [inviting, setInviting] = useState(null);   // { id, email } while asking for the email to send the form to

  const refresh = useCallback(async () => {
    const { data } = await supabase.from('customers').select('*').eq('transporter_id', company.id).order('name');
    setRows(data ?? []);
  }, [company.id]);
  useEffect(() => { refresh(); }, [refresh]);

  async function save() {
    setErr(''); setMsg('');
    if ((edit.name ?? '').trim().length < 2) return setErr('Enter the customer name.');
    const sendForm = !edit.id && way === 'form';
    if (sendForm && !EMAIL.test((edit.email ?? '').trim())) return setErr('Enter the customer\'s email address so we can send them the form.');
    setBusy(true);
    const fields = sendForm ? FIELDS.filter(([k]) => ['name', 'contact_name', 'phone', 'email', 'notes'].includes(k)) : FIELDS;
    const row = Object.fromEntries(fields.map(([k]) => [k, (edit[k] ?? '').trim() || null]));
    const q = edit.id ? supabase.from('customers').update(row).eq('id', edit.id).select('id').single()
      : supabase.from('customers').insert({ ...row, transporter_id: company.id }).select('id').single();
    const { data, error } = await q;
    if (error) { setBusy(false); return setErr(error.message); }
    if (sendForm) {
      try { setMsg((await inviteCustomer(data.id, row.email)).message); } catch (e) { setErr(`Customer saved, but the form was not sent: ${e.message}`); }
    }
    setBusy(false);
    setEdit(null); setWay('self'); refresh();
  }

  async function send() {
    setErr(''); setMsg('');
    if (!EMAIL.test(inviting.email.trim())) return setErr('Enter a valid email address.');
    setBusy(true);
    try { setMsg((await inviteCustomer(inviting.id, inviting.email.trim())).message); setInviting(null); } catch (e) { setErr(e.message); }
    setBusy(false); refresh();
  }

  async function archive(r, archived) {
    await supabase.from('customers').update({ archived }).eq('id', r.id);
    refresh();
  }

  if (edit) {
    const sendForm = !edit.id && way === 'form';
    return (
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{edit.id ? 'Edit customer' : 'New customer'}</Text>
        {!edit.id && <Pills items={ADD_WAYS} value={way} onChange={setWay} />}
        {sendForm && <L>We email them a short form from TSN Kunye Fleet. They check their company details, add their VAT number and address, and get a free client account linked to you. You get an alert when they finish.</L>}
        {(sendForm ? FIELDS.filter(([k]) => ['name', 'contact_name', 'email'].includes(k)) : FIELDS).map(([k, label]) => (
          <Field key={k} label={sendForm && k === 'email' ? 'Their email (the form goes here)' : label} value={edit[k] ?? ''} onChangeText={(v) => setEdit((x) => ({ ...x, [k]: v }))}
            autoCapitalize={k === 'email' ? 'none' : undefined} keyboardType={k === 'email' ? 'email-address' : k === 'phone' ? 'phone-pad' : undefined} />
        ))}
        <ErrorText text={err} />
        <Btn title={sendForm ? 'Save and send the form' : 'Save customer'} onPress={save} busy={busy} />
        <Btn title="Cancel" kind="ghost" onPress={() => { setEdit(null); setErr(''); setWay('self'); }} />
      </Card>
    );
  }

  const live = rows.filter((r) => !r.archived);
  const old = rows.filter((r) => r.archived);
  return (
    <View style={{ gap: 10 }}>
      <L>Businesses you deliver for. Fill in their details yourself, or send them a form: once they fill it in they get a free client account, follow their loads live and approve proof of delivery.</L>
      <Notice text={msg} />
      {!inviting && <ErrorText text={err} />}
      <Btn title="Add a customer" onPress={() => { setMsg(''); setErr(''); setEdit({ ...EMPTY }); }} />
      {live.map((r) => {
        const st = customerState(r);
        return (
          <Card key={r.id} style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT, flexShrink: 1 }}>{r.name}</Text>
              <Pill text={st.text} tone={st.tone} />
            </View>
            {[r.contact_name, r.phone, r.email].some(Boolean) ? <L>{[r.contact_name, r.phone, r.email].filter(Boolean).join(' · ')}</L> : null}
            {inviting?.id === r.id ? (
              <View style={{ gap: 8 }}>
                <Field label="Send the form to" value={inviting.email} onChangeText={(v) => setInviting((x) => ({ ...x, email: v }))} autoCapitalize="none" keyboardType="email-address" />
                <ErrorText text={err} />
                <Btn title="Send the form" onPress={send} busy={busy} />
                <Btn title="Cancel" kind="ghost" onPress={() => { setInviting(null); setErr(''); }} />
              </View>
            ) : (
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {!r.client_company_id && <Btn title={r.invited_at ? 'Send the form again' : 'Send onboarding form'} kind="secondary"
                  onPress={() => { setMsg(''); setErr(''); setInviting({ id: r.id, email: r.invite_email ?? r.email ?? '' }); }} />}
                <Btn title="Edit" kind="secondary" onPress={() => setEdit(r)} />
                <Btn title="Archive" kind="ghost" onPress={() => archive(r, true)} />
              </View>
            )}
          </Card>
        );
      })}
      {!live.length && <L>No customers yet.</L>}
      {old.length > 0 && <Btn title={showOld ? 'Hide archived' : `Show archived (${old.length})`} kind="ghost" onPress={() => setShowOld((v) => !v)} />}
      {showOld && old.map((r) => (
        <Card key={r.id} style={{ gap: 4, opacity: 0.7 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{r.name}</Text>
          <Btn title="Bring back" kind="secondary" onPress={() => archive(r, false)} />
        </Card>
      ))}
    </View>
  );
}
