// Driver: log a diesel fill with the slip photo. The odometer also feeds the maintenance schedule.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C } from '../lib';
import { send, remember, recall } from '../outbox';
import { Btn, Card, ErrorText, Field, H, L } from '../ui';
import { takePhoto } from './Check';
import { Icon } from '../icons';

const num = (s) => (String(s ?? '').trim() === '' ? null : Number(String(s).replace(/\s/g, '').replace(',', '.')));

export default function Fuel({ uid, profile, job, shift, go }) {
  const [trucks, setTrucks] = useState([]);
  const [truck, setTruck] = useState(job?.truck_id ?? shift?.truck_id ?? null);
  const [litres, setLitres] = useState('');
  const [amount, setAmount] = useState('');
  const [odo, setOdo] = useState('');
  const [station, setStation] = useState('');
  const [full, setFull] = useState(true);
  const [slip, setSlip] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    // Without signal, the truck list this phone saw last.
    supabase.from('trucks').select('id, reg').eq('company_id', profile.company_id).order('reg').then(async ({ data, error }) => {
      const list = error ? ((await recall(`trucks-${profile.company_id}`)) ?? []) : (data ?? []);
      if (!error) remember(`trucks-${profile.company_id}`, list);
      setTrucks(list);
      if (!truck && list.length === 1) setTruck(list[0].id);
    });
  }, [profile.company_id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    const l = num(litres), a = num(amount), k = num(odo);
    if (!truck) return setErr('Choose the truck.');
    if (l == null || isNaN(l) || l <= 0 || l > 2000) return setErr('Type the litres from the slip, like 412.5.');
    if (a != null && (isNaN(a) || a < 0)) return setErr('Type the amount in rand, like 9270.');
    if (k != null && (!Number.isInteger(k) || k < 0)) return setErr('Type the odometer as whole kilometres, like 121500.');
    setBusy(true); setErr('');
    try {
      const r = await send(uid, 'fuel', { company_id: profile.company_id, truck_id: truck, litres: l, amount: a, odometer_km: k, station: station.trim(), full_tank: full },
        slip ? [{ key: 'slip', label: 'fuel-slip', asset: slip }] : [], 20000);
      if (r.error) throw new Error(r.error);
      setDone(r.queued ? 'queued' : 'sent');
    } catch (e) {
      setErr(`Could not save. ${e.message}`);
    } finally { setBusy(false); }
  }

  if (done) {
    return (
      <>
        <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
          <H style={{ color: C.ok }}>{done === 'queued' ? 'Fill saved on this phone' : 'Fill saved'}</H>
          <Text style={{ fontSize: 17, color: C.ok }}>{done === 'queued' ? 'No signal right now. It sends by itself when you have signal.' : `Your control room has it${slip ? ', with the slip' : ''}.`}</Text>
        </Card>
        <Btn title="Back" onPress={() => go(job ? 'job' : 'home')} />
      </>
    );
  }

  return (
    <>
      <H>Log diesel</H>
      <L>Copy the numbers from the slip and take a photo of it.</L>
      {trucks.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {trucks.map((t) => (
            <Pressable key={t.id} accessibilityRole="button" accessibilityState={{ selected: truck === t.id }} onPress={() => setTruck(t.id)}
              style={{ minHeight: 44, paddingHorizontal: 16, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: truck === t.id ? C.red : C.line, backgroundColor: truck === t.id ? C.redSoft : C.fill }}>
              <Text style={{ fontWeight: '700', color: truck === t.id ? C.redInk : C.ink }}>{t.reg}</Text>
            </Pressable>
          ))}
        </View>
      )}
      <Field label="Litres" value={litres} onChangeText={setLitres} keyboardType="decimal-pad" placeholder="412.5" />
      <Field label="Amount (R)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="9270" />
      <Field label="Odometer (km)" value={odo} onChangeText={setOdo} keyboardType="number-pad" placeholder="121500" />
      <Field label="Garage (optional)" value={station} onChangeText={setStation} placeholder="Engen Alrode" />
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: full }} onPress={() => setFull(!full)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
        <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: full ? C.red : C.line, backgroundColor: full ? C.red : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
          {full && <Icon name="check" size={18} color={C.onRed} weight={2.4} />}
        </View>
        <Text style={{ fontSize: 16, color: C.ink, flex: 1 }}>Filled the tank to the top</Text>
      </Pressable>
      <Btn title={slip ? 'Slip photo added' : 'Photo of the slip'} kind="secondary" onPress={async () => { const p = await takePhoto(); if (p) setSlip(p); }} />
      <ErrorText text={err} />
      <Btn title="Save fill" onPress={save} busy={busy} />
      <Btn title="Back" kind="ghost" onPress={() => go(job ? 'job' : 'home')} />
    </>
  );
}
