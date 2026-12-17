// What a load costs the transporter to run, and the margin against the price.
// Only the transporter's control room and TSN admins can see this (the database returns nothing to others).
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, Card, ErrorText, Field, L, Pill, Section } from '../ui';
import { rand } from './RateCards';

const num = (s) => (String(s ?? '').trim() === '' ? 0 : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const km = (n) => `${Number(n).toLocaleString('en-ZA')} km`;

function Line({ label, value, strong, tone }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ flex: 1, fontSize: 15, color: strong ? C.ink : C.mut, fontWeight: strong ? '700' : '400', fontFamily: FONT }}>{label}</Text>
      <Text style={{ fontSize: 15, color: tone ?? C.ink, fontWeight: strong ? '700' : '600', fontFamily: FONT }}>{value}</Text>
    </View>
  );
}

export default function TripCost({ loadId, refreshKey }) {
  const [c, setC] = useState(null);
  const [tolls, setTolls] = useState('');
  const [other, setOther] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('trip_cost', { p_load: loadId });
    if (error) return setErr('Could not work out the cost. ' + error.message);
    setC(data);
    if (data) { setTolls(data.tolls ? String(data.tolls) : ''); setOther(data.other ? String(data.other) : ''); setNote(data.note ?? ''); }
  }, [loadId]);
  useEffect(() => { load(); }, [load, refreshKey]);

  async function save() {
    const t = num(tolls), o = num(other);
    if ([t, o].some((n) => isNaN(n) || n < 0)) return setErr('Use numbers only, like 1450.');
    setBusy(true); setErr('');
    const { error } = await supabase.from('load_costs').upsert({ load_id: loadId, tolls: t, other: o, note: note.trim() || null, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return setErr('Could not save. ' + error.message);
    setEditing(false); load();
  }

  if (!c) return err ? <ErrorText text={err} /> : null;
  const tone = c.margin == null ? C.mut : c.margin < 0 ? C.bad : (c.margin_pct ?? 0) < 10 ? C.warn : C.ok;
  return (
    <Section icon="calculator" title="Trip cost and margin" summary={c.margin != null ? `Margin ${rand(c.margin)}${c.margin_pct != null ? ` (${c.margin_pct}%)` : ''} · cost ${rand(c.total)}` : `Cost ${rand(c.total)}`}>
      <L>Only your team sees this.</L>
      <Line label={`Diesel: ${c.litres} L at ${rand(c.diesel_price)}/L${c.diesel_label ? ` (${c.diesel_label})` : ''}`} value={rand(c.fuel)} />
      <Line label={`Maintenance and tyres: ${km(c.driven_km)} at ${rand(c.maint_per_km)}/km`} value={rand(c.maintenance)} />
      <Line label={`Driver: ${c.driver_days} day${c.driver_days > 1 ? 's' : ''}`} value={rand(c.driver)} />
      <Line label="Tolls" value={rand(c.tolls)} />
      {c.other ? <Line label={`Other${c.note ? `: ${c.note}` : ''}`} value={rand(c.other)} /> : null}
      <Line label={`Total cost${c.cost_per_km ? ` (${rand(c.cost_per_km)} per loaded km)` : ''}`} value={rand(c.total)} strong />
      <Line label="Price (excl. VAT)" value={c.revenue == null ? 'Not set' : rand(c.revenue)} strong />
      <Line label="Margin" value={c.margin == null ? 'Set a price to see the margin' : `${rand(c.margin)}${c.margin_pct != null ? ` (${c.margin_pct}%)` : ''}`} strong tone={tone} />
      {c.empty_return_pct ? <L>Includes the empty return for {c.empty_return_pct}% of the distance ({km(c.km)} loaded, {km(c.driven_km)} driven).</L> : null}
      {(c.guesses ?? []).map((g, i) => <Pill key={i} text={g} tone="mut" />)}
      <ErrorText text={err} />
      {editing ? (
        <View style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Tolls (R)" value={tolls} onChangeText={setTolls} keyboardType="decimal-pad" placeholder="0" /></View>
            <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Other costs (R)" value={other} onChangeText={setOther} keyboardType="decimal-pad" placeholder="0" /></View>
          </View>
          <Field label="What the other costs are (optional)" value={note} onChangeText={setNote} placeholder="Escort vehicle, permits" />
          <Btn title="Save costs" onPress={save} busy={busy} />
        </View>
      ) : <Btn title="Add tolls or other costs" kind="secondary" onPress={() => setEditing(true)} />}
    </Section>
  );
}
