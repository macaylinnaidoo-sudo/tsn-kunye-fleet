import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, Card, ErrorText, Field, L } from '../ui';

const EMPTY = { name: '', contact_name: '', phone: '', email: '', vat_no: '', address: '', notes: '' };
const FIELDS = [['name', 'Customer name'], ['contact_name', 'Contact person'], ['phone', 'Phone'], ['email', 'Email for invoices and PODs'],
  ['vat_no', 'VAT number'], ['address', 'Billing address'], ['notes', 'Notes (only your team sees these)']];

// The control room's own customers: businesses it moves loads for that are not on the app.
// Only this company's control room (and TSN admins) can see them.
export default function Customers({ company }) {
  const [rows, setRows] = useState([]);
  const [edit, setEdit] = useState(null);   // a row being edited, or EMPTY for a new one
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [showOld, setShowOld] = useState(false);

  const refresh = useCallback(async () => {
    const { data } = await supabase.from('customers').select('*').eq('transporter_id', company.id).order('name');
    setRows(data ?? []);
  }, [company.id]);
  useEffect(() => { refresh(); }, [refresh]);

  async function save() {
    setErr('');
    if ((edit.name ?? '').trim().length < 2) return setErr('Enter the customer name.');
    setBusy(true);
    const row = Object.fromEntries(FIELDS.map(([k]) => [k, (edit[k] ?? '').trim() || null]));
    const q = edit.id ? supabase.from('customers').update(row).eq('id', edit.id) : supabase.from('customers').insert({ ...row, transporter_id: company.id });
    const { error } = await q;
    setBusy(false);
    if (error) return setErr(error.message);
    setEdit(null); refresh();
  }

  async function archive(r, archived) {
    await supabase.from('customers').update({ archived }).eq('id', r.id);
    refresh();
  }

  if (edit) {
    return (
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{edit.id ? 'Edit customer' : 'New customer'}</Text>
        {FIELDS.map(([k, label]) => (
          <Field key={k} label={label} value={edit[k] ?? ''} onChangeText={(v) => setEdit((x) => ({ ...x, [k]: v }))}
            autoCapitalize={k === 'email' ? 'none' : undefined} keyboardType={k === 'email' ? 'email-address' : k === 'phone' ? 'phone-pad' : undefined} />
        ))}
        <ErrorText text={err} />
        <Btn title="Save customer" onPress={save} busy={busy} />
        <Btn title="Cancel" kind="ghost" onPress={() => { setEdit(null); setErr(''); }} />
      </Card>
    );
  }

  const live = rows.filter((r) => !r.archived);
  const old = rows.filter((r) => r.archived);
  return (
    <View style={{ gap: 10 }}>
      <L>Your own customers are businesses you move loads for that don't use the app. Book their loads under New load. Only your team sees them, and you close each load yourself after checking the POD.</L>
      <Btn title="Add a customer" onPress={() => setEdit({ ...EMPTY })} />
      {live.map((r) => (
        <Card key={r.id} style={{ gap: 4 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{r.name}</Text>
          {[r.contact_name, r.phone, r.email].some(Boolean) ? <L>{[r.contact_name, r.phone, r.email].filter(Boolean).join(' · ')}</L> : null}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Btn title="Edit" kind="secondary" onPress={() => setEdit(r)} />
            <Btn title="Archive" kind="ghost" onPress={() => archive(r, true)} />
          </View>
        </Card>
      ))}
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
