// A transporter's rate card: a standard rate plus special rates for named clients.
// Price = the larger of the minimum charge, or (per km x road km) + (per tonne x tonnes). Excl. VAT.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, ErrorText, Field, L, Notice } from '../ui';

export const rand = (n) => (n == null ? '' : `R ${Number(n).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const num = (s) => (String(s).trim() === '' ? 0 : Number(String(s).replace(/\s/g, '').replace(',', '.')));

function RateRow({ transporterId, row, clients, onSaved, onRemoved }) {
  const [perKm, setPerKm] = useState(String(row?.per_km ?? ''));
  const [min, setMin] = useState(String(row?.minimum ?? ''));
  const [perT, setPerT] = useState(String(row?.per_tonne ?? ''));
  const [client, setClient] = useState(row?.client_id ?? null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const isNew = !row?.id;
  const standard = row ? row.client_id == null : false;

  async function save() {
    setErr(''); setOk('');
    const vals = [num(perKm), num(min), num(perT)];
    if (vals.some((v) => isNaN(v) || v < 0)) return setErr('Use numbers only, like 28.50.');
    if (!vals[0] && !vals[1]) return setErr('Set at least a price per km or a minimum charge.');
    if (isNew && !standard && !client) return setErr('Choose the client this rate is for.');
    setBusy(true);
    const rec = { transporter_id: transporterId, client_id: standard ? null : client, per_km: vals[0], minimum: vals[1], per_tonne: vals[2], updated_at: new Date().toISOString() };
    const q = row?.id ? supabase.from('rate_cards').update(rec).eq('id', row.id).select().single() : supabase.from('rate_cards').insert(rec).select().single();
    const { data, error } = await q;
    setBusy(false);
    if (error) return setErr(error.code === '23505' ? 'This client already has a special rate. Edit that one.' : 'Could not save. ' + error.message);
    setOk('Saved.');
    onSaved(data);
  }
  async function remove() {
    const { error } = await supabase.from('rate_cards').delete().eq('id', row.id);
    if (error) return setErr('Could not remove. ' + error.message);
    onRemoved(row.id);
  }

  const who = standard ? 'Standard rate (every other client)' : clients.find((c) => c.id === (row?.client_id ?? client))?.name ?? 'Special rate for a client';
  return (
    <View style={{ gap: 10, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(255,255,255,0.55)' }}>
      <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{who}</Text>
      {isNew && !standard && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {clients.map((c) => (
            <Pressable key={c.id} accessibilityRole="button" accessibilityState={{ selected: client === c.id }} onPress={() => setClient(c.id)}
              style={{ minHeight: 40, paddingHorizontal: 12, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: client === c.id ? C.red : C.line, backgroundColor: client === c.id ? C.redSoft : C.fill }}>
              <Text style={{ fontWeight: '600', color: client === c.id ? C.redInk : C.ink }}>{c.name}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Per km (R)" value={perKm} onChangeText={setPerKm} keyboardType="decimal-pad" placeholder="28.50" /></View>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Minimum charge (R)" value={min} onChangeText={setMin} keyboardType="decimal-pad" placeholder="3500" /></View>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Per tonne (R, optional)" value={perT} onChangeText={setPerT} keyboardType="decimal-pad" placeholder="0" /></View>
      </View>
      <ErrorText text={err} />
      <Notice text={ok} />
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <View style={{ flexGrow: 1 }}><Btn title={isNew ? 'Add rate' : 'Save rate'} onPress={save} busy={busy} /></View>
        {!isNew && !standard && <View style={{ flexGrow: 1 }}><Btn title="Remove" kind="ghost" onPress={remove} /></View>}
      </View>
    </View>
  );
}

export default function RateCards({ company, noTitle }) {
  const [rows, setRows] = useState([]);
  const [clients, setClients] = useState([]);
  const [adding, setAdding] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const [{ data: r }, { data: c }] = await Promise.all([
      supabase.from('rate_cards').select('*').eq('transporter_id', company.id),
      supabase.from('companies').select('id, name').eq('kind', 'client').order('name')
    ]);
    setRows(r ?? []); setClients(c ?? []); setLoaded(true);
  }, [company.id]);
  useEffect(() => { load(); }, [load]);

  const std = rows.find((r) => r.client_id == null);
  const specials = rows.filter((r) => r.client_id != null);
  const upsert = (d) => setRows((all) => (all.some((x) => x.id === d.id) ? all.map((x) => (x.id === d.id ? d : x)) : [...all, d]));
  if (!loaded) return <L>Loading rates…</L>;
  return (
    <View style={{ gap: 12 }}>
      {noTitle ? null : <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Rates</Text>}
      <L>Clients see one estimated price, from your rate, when they book you. Prices are excl. VAT. You can type an agreed price on any load.</L>
      <RateRow key={std?.id ?? 'std'} transporterId={company.id} row={std ?? { client_id: null }} clients={clients} onSaved={upsert} onRemoved={() => {}} />
      {specials.map((r) => (
        <RateRow key={r.id} transporterId={company.id} row={r} clients={clients} onSaved={upsert} onRemoved={(id) => setRows((all) => all.filter((x) => x.id !== id))} />
      ))}
      {adding
        ? <RateRow transporterId={company.id} row={null} clients={clients.filter((c) => !specials.some((s) => s.client_id === c.id))} onSaved={(d) => { upsert(d); setAdding(false); }} onRemoved={() => {}} />
        : <Btn title="Add a special rate for a client" kind="secondary" onPress={() => setAdding(true)} />}
    </View>
  );
}
