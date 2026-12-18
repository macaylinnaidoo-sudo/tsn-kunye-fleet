// Maintenance schedule for one truck or trailer: plans by km and/or date, mark done, odometer readings, past work.
// Used inside a truck's or trailer's card under Fleet. Trailers have no odometer, so their plans go by date. The schedule for all trucks comes from maintenance_due().
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, confirmAction } from '../lib';
import { Btn, ErrorText, Field, L, Notice, Pill, Pills } from '../ui';
import { rand } from './RateCards';

const num = (s) => (s == null || String(s).trim() === '' ? null : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const km = (n) => `${Number(n).toLocaleString('en-ZA')} km`;
const today = () => new Date().toISOString().slice(0, 10);

// Common plans for South African trucks. Every fleet can change the numbers.
export const PRESETS = [
  { name: 'Full service', every_km: 25000, every_days: 180 },
  { name: 'Grease and lube', every_km: 5000, every_days: null },
  { name: 'Brake inspection', every_km: null, every_days: 90 },
  { name: 'Tyre inspection', every_km: null, every_days: 30 },
  { name: 'Gearbox and diff oil', every_km: 100000, every_days: 730 },
  { name: 'Tachograph and tracker check', every_km: null, every_days: 365 }
];
export const TRAILER_PRESETS = [
  { name: 'Licence disc renewal', every_km: null, every_days: 365 },
  { name: 'Roadworthy (COF)', every_km: null, every_days: 365 },
  { name: 'Brake and axle service', every_km: null, every_days: 90 },
  { name: 'Wheel bearings', every_km: null, every_days: 180 },
  { name: 'Tyre inspection', every_km: null, every_days: 30 }
];
const keyOf = (truck) => (truck.type === 'trailer' ? 'trailer_id' : 'truck_id');

export function dueText(p) {
  const parts = [];
  if (p.km_left != null) parts.push(p.km_left < 0 ? `${km(-p.km_left)} over` : `${km(p.km_left)} to go`);
  if (p.days_left != null) parts.push(p.days_left < 0 ? `${-p.days_left} days late` : p.days_left === 0 ? 'due today' : `due in ${p.days_left} days`);
  if (!parts.length) return p.every_km ? 'Add the km at the last service to see when it is due' : '';
  return parts.join(', ');
}
export const stateTone = (s) => (s === 'overdue' ? 'bad' : s === 'soon' ? 'warn' : s === 'ok' ? 'ok' : 'mut');
export const stateLabel = (s) => (s === 'overdue' ? 'Overdue' : s === 'soon' ? 'Due soon' : s === 'ok' ? 'OK' : 'Needs km');

function intervalText(p) {
  return [p.every_km ? `every ${km(p.every_km)}` : null, p.every_days ? `every ${p.every_days} days` : null].filter(Boolean).join(' or ');
}

function DoneForm({ plan, truck, onDone, onCancel }) {
  const [on, setOn] = useState(today());
  const [odo, setOdo] = useState(plan?.truck_km ? String(plan.truck_km) : '');
  const [cost, setCost] = useState('');
  const [note, setNote] = useState('');
  const [what, setWhat] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setErr('');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) return setErr('Use the date format 2026-12-18.');
    const k = num(odo), c = num(cost);
    if (k != null && (isNaN(k) || k < 0)) return setErr('Type the odometer in km, like 121500.');
    if (c != null && (isNaN(c) || c < 0)) return setErr('Type the cost in rand, like 8450.');
    if (!plan && !what.trim()) return setErr('Say what was done.');
    setBusy(true);
    const { error } = await supabase.rpc('maintenance_done', {
      p_plan: plan?.id ?? null, p_on: on, p_km: k == null ? null : Math.round(k), p_cost: c, p_note: note.trim() || null,
      p_truck: plan || truck.type === 'trailer' ? null : truck.id, p_name: plan ? null : what.trim(),
      p_trailer: plan || truck.type !== 'trailer' ? null : truck.id
    });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone();
  }
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: 14, backgroundColor: C.fill }}>
      {!plan && <Field label="What was done" value={what} onChangeText={setWhat} placeholder="Replaced a tail light" />}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Date done" value={on} onChangeText={setOn} placeholder="2026-12-18" /></View>
        {truck.type !== 'trailer' && <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Odometer (km)" value={odo} onChangeText={setOdo} keyboardType="number-pad" placeholder="121500" /></View>}
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Cost (R, optional)" value={cost} onChangeText={setCost} keyboardType="decimal-pad" placeholder="8450" /></View>
      </View>
      <Field label="Note (optional)" value={note} onChangeText={setNote} placeholder="Workshop, parts, invoice number" />
      <ErrorText text={err} />
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <Btn title={plan ? `Mark ${plan.name.toLowerCase()} done` : 'Save work'} onPress={save} busy={busy} />
        <Btn title="Cancel" kind="ghost" onPress={onCancel} />
      </View>
    </View>
  );
}

function AddPlan({ truck, companyId, onAdded }) {
  const [name, setName] = useState('');
  const [everyKm, setEveryKm] = useState('');
  const [everyDays, setEveryDays] = useState('');
  const [lastKm, setLastKm] = useState('');
  const [lastOn, setLastOn] = useState('');
  const [err, setErr] = useState('');
  const trailer = truck.type === 'trailer';
  function preset(p) { setName(p.name); setEveryKm(p.every_km ? String(p.every_km) : ''); setEveryDays(p.every_days ? String(p.every_days) : ''); setErr(''); }
  async function add() {
    setErr('');
    const ek = num(everyKm), ed = num(everyDays), lk = num(lastKm);
    if (!name.trim()) return setErr('Name the plan, or pick one above.');
    if (ek == null && ed == null) return setErr('Set every how many km, every how many days, or both.');
    if ([ek, ed, lk].some((n) => n != null && (isNaN(n) || n < 0))) return setErr('Use whole numbers.');
    if (lastOn && !/^\d{4}-\d{2}-\d{2}$/.test(lastOn)) return setErr('Use the date format 2026-06-30.');
    if (trailer && ek != null) return setErr('Trailers have no odometer. Use days.');
    const { error } = await supabase.from('maintenance_plans').insert({
      [keyOf(truck)]: truck.id, company_id: companyId, name: name.trim(), every_km: ek == null ? null : Math.round(ek),
      every_days: ed == null ? null : Math.round(ed), last_km: lk == null ? null : Math.round(lk), last_on: lastOn || null
    });
    if (error) return setErr('Could not add the plan. ' + error.message);
    setName(''); setEveryKm(''); setEveryDays(''); setLastKm(''); setLastOn(''); onAdded();
  }
  return (
    <View style={{ gap: 10, padding: 12, borderRadius: 14, backgroundColor: C.fill }}>
      <L>Start from a common plan, then change the numbers if your workshop says otherwise.</L>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {(trailer ? TRAILER_PRESETS : PRESETS).map((p) => (
          <Pressable key={p.name} accessibilityRole="button" onPress={() => preset(p)}
            style={{ minHeight: 36, paddingHorizontal: 12, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: name === p.name ? C.red : C.line, backgroundColor: name === p.name ? C.redSoft : C.card }}>
            <Text style={{ fontWeight: '600', color: name === p.name ? C.redInk : C.ink }}>{p.name}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Plan" value={name} onChangeText={setName} placeholder="Full service" />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {!trailer && <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Every (km)" value={everyKm} onChangeText={setEveryKm} keyboardType="number-pad" placeholder="25000" /></View>}
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Every (days)" value={everyDays} onChangeText={setEveryDays} keyboardType="number-pad" placeholder="180" /></View>
        {!trailer && <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Last done at (km)" value={lastKm} onChangeText={setLastKm} keyboardType="number-pad" placeholder="96000" /></View>}
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Last done on" value={lastOn} onChangeText={setLastOn} placeholder="2026-09-10" /></View>
      </View>
      <L>{trailer ? 'Leave "last done" empty if you don\'t know: the count starts today.' : 'Whichever comes first counts. Leave "last done" empty if you don\'t know: the date count starts today.'}</L>
      <ErrorText text={err} />
      <Btn title="Add plan" kind="secondary" onPress={add} />
    </View>
  );
}

function Reading({ truck, companyId, current, onSaved }) {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  async function save() {
    setErr(''); setOk('');
    const k = num(v);
    if (k == null || isNaN(k) || k < 0) return setErr('Type the odometer in km, like 121500.');
    if (current != null && k < current - 5000) return setErr(`That is far below the ${km(current)} on record. Check the number.`);
    const { error } = await supabase.from('odometer_readings').insert({ truck_id: truck.id, company_id: companyId, km: Math.round(k) });
    if (error) return setErr('Could not save. ' + error.message);
    setV(''); setOk('Reading saved.'); onSaved();
  }
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
      <View style={{ flexGrow: 1, flexBasis: 180 }}><Field label="New odometer reading (km)" value={v} onChangeText={setV} keyboardType="number-pad" placeholder="121500" /></View>
      <Btn title="Save reading" kind="secondary" onPress={save} />
      <View style={{ flexBasis: '100%' }}><ErrorText text={err} /><Notice text={ok} /></View>
    </View>
  );
}

export default function Maintenance({ truck, companyId, due, onChanged }) {
  const plans = due.filter((p) => p[keyOf(truck)] === truck.id);
  const trailer = truck.type === 'trailer';
  const [log, setLog] = useState([]);
  const [doing, setDoing] = useState(null);     // plan id, or 'other'
  const [adding, setAdding] = useState(false);
  const loadLog = useCallback(async () => {
    const { data } = await supabase.from('maintenance_log').select('*').eq(keyOf(truck), truck.id).order('done_on', { ascending: false }).limit(20);
    setLog(data ?? []);
  }, [truck.id, truck.type]);
  useEffect(() => { loadLog(); }, [loadLog]);
  const changed = () => { setDoing(null); setAdding(false); loadLog(); onChanged(); };
  const current = plans.find((p) => p.truck_km != null)?.truck_km ?? null;
  const yearSpend = log.filter((g) => g.done_on >= `${new Date().getFullYear()}-01-01`).reduce((s, g) => s + Number(g.cost ?? 0), 0);

  function remove(p) {
    confirmAction(`Remove ${p.name}?`, 'The plan and its reminders stop. Work already logged stays.', 'Remove', async () => {
      await supabase.from('maintenance_plans').delete().eq('id', p.id);
      onChanged();
    });
  }

  return (
    <View style={{ gap: 10 }}>
      {!trailer && <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>
        {current != null ? `About ${km(current)} on the clock (from the last odometer reading plus delivered loads).` : 'No odometer reading yet. Drivers type it in the daily check, or add one here.'}
      </Text>}
      {plans.map((p) => (
        <View key={p.id} style={{ gap: 8, paddingVertical: 8, borderBottomWidth: 1, borderColor: C.line }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 180 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{p.name}</Text>
              <L>{[intervalText(p), dueText(p)].filter(Boolean).join(' · ')}</L>
            </View>
            <Pill text={stateLabel(p.state)} tone={stateTone(p.state)} />
          </View>
          {doing === p.id ? <DoneForm plan={p} truck={truck} onDone={changed} onCancel={() => setDoing(null)} /> : (
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <Pressable accessibilityRole="button" onPress={() => setDoing(p.id)}><Text style={{ color: C.redInk, fontWeight: '600' }}>Mark done</Text></Pressable>
              <Pressable accessibilityRole="button" onPress={() => remove(p)}><Text style={{ color: C.mut, fontWeight: '600' }}>Remove plan</Text></Pressable>
            </View>
          )}
        </View>
      ))}
      {!plans.length && <L>{trailer ? 'No plans yet. Add the licence disc, roadworthy and services, and you will be reminded before each one.' : 'No maintenance plans yet. Add the services this truck needs and you will be reminded before each one.'}</L>}
      <Pills items={[['plan', 'Add a plan'], ['other', 'Log other work'], ...(trailer ? [] : [['odo', 'Add odometer reading']])]} value={adding || (doing === 'other' ? 'other' : null)}
        onChange={(k) => { if (k === 'other') { setAdding(false); setDoing('other'); } else { setDoing(null); setAdding(adding === k ? false : k); } }} />
      {adding === 'plan' && <AddPlan truck={truck} companyId={companyId} onAdded={changed} />}
      {adding === 'odo' && <Reading truck={truck} companyId={companyId} current={current} onSaved={changed} />}
      {doing === 'other' && <DoneForm plan={null} truck={truck} onDone={changed} onCancel={() => setDoing(null)} />}
      {!!log.length && (
        <View style={{ gap: 4 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>Work done{yearSpend ? ` (${rand(yearSpend)} this year)` : ''}</Text>
          {log.map((g) => (
            <L key={g.id}>{[g.done_on, g.name, g.km != null ? km(g.km) : null, g.cost != null ? rand(g.cost) : null, g.note].filter(Boolean).join(' · ')}</L>
          ))}
        </View>
      )}
    </View>
  );
}
