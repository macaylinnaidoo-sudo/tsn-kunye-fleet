// Office: diesel fills per truck, the slips, real consumption against the plan, and adding or correcting fills.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, confirmAction, timeOf } from '../lib';
import { Btn, Card, ErrorText, Field, L, Pill, Pills } from '../ui';
import { Photo } from './common';
import { rand } from './RateCards';

const num = (s) => (String(s ?? '').trim() === '' ? null : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const ymd = (d) => d.toISOString().slice(0, 10);
function period(key) {
  const now = new Date();
  const first = (y, m) => new Date(Date.UTC(y, m, 1));
  if (key === 'last') return [first(now.getFullYear(), now.getMonth() - 1), new Date(Date.UTC(now.getFullYear(), now.getMonth(), 0))];
  if (key === '90') return [new Date(now.getTime() - 89 * 864e5), now];
  return [first(now.getFullYear(), now.getMonth()), now];
}

function AddFill({ companyId, trucks, onAdded }) {
  const [truck, setTruck] = useState(trucks.length === 1 ? trucks[0].id : null);
  const [when, setWhen] = useState(ymd(new Date()));
  const [litres, setLitres] = useState('');
  const [amount, setAmount] = useState('');
  const [odo, setOdo] = useState('');
  const [station, setStation] = useState('');
  const [err, setErr] = useState('');
  async function add() {
    setErr('');
    const l = num(litres), a = num(amount), k = num(odo);
    if (!truck) return setErr('Choose the truck.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(when)) return setErr('Use the date format 2026-12-18.');
    if (l == null || isNaN(l) || l <= 0) return setErr('Type the litres, like 412.5.');
    if (a != null && (isNaN(a) || a < 0)) return setErr('Type the amount in rand.');
    if (k != null && (!Number.isInteger(k) || k < 0)) return setErr('Type the odometer as whole kilometres.');
    const at = when === ymd(new Date()) ? new Date().toISOString() : `${when}T12:00:00+02:00`;
    const { error } = await supabase.from('fuel_fills').insert({ company_id: companyId, truck_id: truck, filled_at: at, litres: l, amount: a, odometer_km: k, station: station.trim() || null, source: 'office' });
    if (error) return setErr('Could not save. ' + error.message);
    setLitres(''); setAmount(''); setOdo(''); setStation(''); onAdded();
  }
  return (
    <Card style={{ gap: 10 }}>
      <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>Add a fill</Text>
      <Pills items={trucks.map((t) => [t.id, t.reg])} value={truck} onChange={setTruck} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {[['Date', when, setWhen, '2026-12-18', 'default'], ['Litres', litres, setLitres, '412.5', 'decimal-pad'], ['Amount (R)', amount, setAmount, '9270', 'decimal-pad'],
          ['Odometer (km)', odo, setOdo, '121500', 'number-pad'], ['Garage (optional)', station, setStation, 'Engen Alrode', 'default']].map(([label, v, set, ph, kb]) => (
          <View key={label} style={{ flexGrow: 1, flexBasis: 140 }}><Field label={label} value={v} onChangeText={set} placeholder={ph} keyboardType={kb} /></View>
        ))}
      </View>
      <ErrorText text={err} />
      <Btn title="Add fill" kind="secondary" onPress={add} />
    </Card>
  );
}

export default function FuelLog({ company, trucks }) {
  const [when, setWhen] = useState('month');
  const [sum, setSum] = useState([]);
  const [fills, setFills] = useState([]);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(async () => {
    const [from, to] = period(when);
    const [{ data: s }, { data: f }] = await Promise.all([
      supabase.rpc('fuel_summary', { p_company: company.id, p_from: ymd(from), p_to: ymd(to) }),
      supabase.from('fuel_fills').select('*, trucks(reg), driver:profiles!fuel_fills_driver_id_fkey(full_name)').eq('company_id', company.id)
        .gte('filled_at', ymd(from)).lte('filled_at', `${ymd(to)}T23:59:59`).order('filled_at', { ascending: false }).limit(200)
    ]);
    setSum(Array.isArray(s) ? s : []); setFills(f ?? []);
  }, [company.id, when]);
  useEffect(() => { load(); }, [load]);
  const total = sum.reduce((a, r) => ({ litres: a.litres + Number(r.litres ?? 0), spend: a.spend + Number(r.spend ?? 0) }), { litres: 0, spend: 0 });

  function remove(f) {
    confirmAction('Delete this fill?', `${f.litres} litres on ${f.trucks?.reg ?? 'the truck'}, ${timeOf(f.filled_at)}.`, 'Delete', async () => {
      await supabase.from('fuel_fills').delete().eq('id', f.id); load();
    });
  }

  return (
    <View style={{ gap: 12 }}>
      <Pills items={[['month', 'This month'], ['last', 'Last month'], ['90', 'Last 90 days']]} value={when} onChange={setWhen} />
      <Card style={{ gap: 8 }}>
        <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>
          {total.litres.toLocaleString('en-ZA', { maximumFractionDigits: 0 })} litres · {rand(total.spend)}
        </Text>
        {sum.map((r) => (
          <View key={r.truck_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
            <View style={{ flex: 1, minWidth: 200 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{r.reg}</Text>
              <L>{[`${r.fills} fill${r.fills === 1 ? '' : 's'}`, `${Number(r.litres).toLocaleString('en-ZA')} L`, r.spend != null ? rand(r.spend) : null,
                r.avg_price != null ? `R ${Number(r.avg_price).toFixed(2)} per litre` : null].filter(Boolean).join(' · ')}</L>
              <L>{r.actual != null ? `Used ${r.actual} L per 100 km over ${Number(r.km).toLocaleString('en-ZA')} km${r.planned != null ? ` (plan ${r.planned})` : ''}`
                : 'Needs two full-tank fills with the odometer to work out consumption'}</L>
            </View>
            {r.over_plan && <Pill text="Using more than planned" tone="bad" />}
            {r.odd_fills > 0 && <Pill text={`${r.odd_fills} fill${r.odd_fills > 1 ? 's' : ''} to check`} tone="warn" />}
          </View>
        ))}
        {!sum.length && <L>No fills in this period. Drivers log them with "Log diesel" in the app, or add them here.</L>}
      </Card>
      {adding ? <AddFill companyId={company.id} trucks={trucks} onAdded={() => { setAdding(false); load(); }} />
        : <Btn title="Add a fill" kind="secondary" onPress={() => setAdding(true)} />}
      {fills.map((f) => (
        <Card key={f.id} style={{ gap: 8 }}>
          <Pressable accessibilityRole="button" onPress={() => setOpen(open === f.id ? null : f.id)} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <View style={{ flex: 1, minWidth: 200 }}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{f.trucks?.reg} · {Number(f.litres).toLocaleString('en-ZA')} L{f.amount != null ? ` · ${rand(f.amount)}` : ''}</Text>
              <L>{[timeOf(f.filled_at), f.driver?.full_name ?? (f.source === 'office' ? 'Added by the office' : null), f.station,
                f.odometer_km != null ? `${Number(f.odometer_km).toLocaleString('en-ZA')} km` : null, f.full_tank ? null : 'not a full tank'].filter(Boolean).join(' · ')}</L>
            </View>
            {f.slip_path && <Pill text="Slip" tone="ok" />}
          </Pressable>
          {open === f.id && (
            <View style={{ gap: 8 }}>
              {f.slip_path ? <Photo path={f.slip_path} size={220} /> : <L>No slip photo.</L>}
              <Pressable accessibilityRole="button" onPress={() => remove(f)}><Text style={{ color: C.bad, fontWeight: '600' }}>Delete this fill</Text></Pressable>
            </View>
          )}
        </Card>
      ))}
    </View>
  );
}
