// TSN admin: the official diesel price each month. Every transporter's trip costing uses it,
// unless the transporter set its own price. Update after the first-Wednesday fuel price announcement.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice } from '../ui';
import { rand } from './RateCards';

const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;

export default function FuelPrices() {
  const [rows, setRows] = useState([]);
  const [month, setMonth] = useState(monthStart());
  const [inland, setInland] = useState('');
  const [coastal, setCoastal] = useState('');
  const [source, setSource] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const load = useCallback(async () => {
    const { data } = await supabase.from('fuel_prices').select('*').order('month', { ascending: false }).limit(24);
    setRows(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function save() {
    setErr(''); setOk('');
    if (!/^\d{4}-\d{2}-01$/.test(month)) return setErr('Month: use the first day, like 2027-01-01.');
    const i = Number(inland.replace(',', '.')), c = Number(coastal.replace(',', '.'));
    if (!(i > 0) || !(c > 0)) return setErr('Enter both prices in rand per litre, like 30.66.');
    if (!source.trim()) return setErr('Say which official DMPR document the prices come from.');
    const src = source.trim();
    const { error } = await supabase.from('fuel_prices').upsert([
      { month, zone: 'inland', diesel_50ppm: i, source: src, updated_at: new Date().toISOString() },
      { month, zone: 'coastal', diesel_50ppm: c, source: src, updated_at: new Date().toISOString() }
    ]);
    if (error) return setErr('Could not save. ' + error.message);
    setOk('Saved. Trip costs for loads picked up this month now use these prices.');
    setInland(''); setCoastal(''); setSource(''); load();
  }

  const months = [...new Set(rows.map((r) => r.month))];
  return (
    <View style={{ gap: 12 }}>
      <Card style={{ gap: 10 }}>
        <L>Official DMPR prices only: the Fuel Price Schedule in the month's ZIP on dmpr.gov.za (Fuel Prices page), diesel 0.005% wholesale. Inland is Gauteng zone 9C, coast is zone 1A. Prices change on the first Wednesday of each month.</L>
        <Field label="Month (first day)" value={month} onChangeText={setMonth} placeholder="2027-01-01" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Inland (Gauteng 9C)" value={inland} onChangeText={setInland} keyboardType="decimal-pad" placeholder="30.66" /></View>
          <View style={{ flexGrow: 1, flexBasis: 140 }}><Field label="Coast (zone 1A)" value={coastal} onChangeText={setCoastal} keyboardType="decimal-pad" placeholder="29.79" /></View>
        </View>
        <Field label="Official source" value={source} onChangeText={setSource} placeholder="DMPR Fuel Price Schedule, 6 Jan 2027" />
        <ErrorText text={err} />
        <Notice text={ok} />
        <Btn title="Save prices" onPress={save} />
      </Card>
      {months.map((m) => {
        const i = rows.find((r) => r.month === m && r.zone === 'inland'), c = rows.find((r) => r.month === m && r.zone === 'coastal');
        return (
          <Card key={m}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{new Date(m + 'T00:00:00').toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}</Text>
            <L>Inland {i ? rand(i.diesel_50ppm) : 'not set'} · Coast {c ? rand(c.diesel_50ppm) : 'not set'}</L>
            {(i ?? c)?.source ? <L>{(i ?? c).source}</L> : null}
          </Card>
        );
      })}
    </View>
  );
}
