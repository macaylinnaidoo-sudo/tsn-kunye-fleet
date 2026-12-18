import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { C } from '../lib';
import { send } from '../outbox';
import { Btn, Card, ErrorText, Field, H, L } from '../ui';
import { shrinkPhoto } from '../photo';

export const ITEMS = [
  ['tyres', 'Tyres and wheel nuts'], ['lights', 'Lights and indicators'], ['brakes', 'Brakes and air pressure'],
  ['mirrors', 'Mirrors and windscreen'], ['leaks', 'No oil, fuel or air leaks'], ['straps', 'Load straps and chains'],
  ['ext', 'Fire extinguisher and triangles'], ['docs', 'Licence disc, operator card, PrDP']
];
const SIDES = ['Front', 'Rear', 'Left', 'Right', 'Odometer'];

export async function takePhoto() {
  const cam = await ImagePicker.requestCameraPermissionsAsync();
  const opts = { quality: 0.5, base64: true, allowsEditing: false };
  const r = cam.granted ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return null;
  return shrinkPhoto(r.assets[0]);
}

export default function Check({ uid, shift, job, refresh, go }) {
  const [ans, setAns] = useState({});
  const [photos, setPhotos] = useState({});
  const [odo, setOdo] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function shoot(side) {
    const a = await takePhoto();
    if (a) { setPhotos((p) => ({ ...p, [side]: a })); setErr(''); }
  }

  async function submit() {
    const missing = ITEMS.filter(([k]) => !ans[k]).length, pm = SIDES.filter((s) => !photos[s]).length;
    const km = odo.trim() ? Number(odo.replace(/\s/g, '')) : null;
    if (km != null && (!Number.isInteger(km) || km < 0 || km > 5000000)) return setErr('Type the odometer as whole kilometres, like 121500.');
    if (missing || pm) return setErr(`${missing ? `${missing} item${missing > 1 ? 's' : ''} not answered. ` : ''}${pm ? `${pm} photo${pm > 1 ? 's' : ''} missing.` : ''}`);
    setBusy(true);
    try {
      const faults = Object.values(ans).filter((v) => v === 'fault').length;
      const files = SIDES.map((s) => ({ key: s, label: `check-${s.toLowerCase()}`, asset: photos[s] }));
      const r = await send(uid, 'check', { truck_id: job?.truck_id ?? shift?.truck_id ?? null, shift_id: shift?.id ?? null, items: ans, sides: SIDES, faults, odometer_km: km }, files, 30000);
      if (r.error) throw new Error(r.error);
      setResult({ faults, stop: ans.brakes === 'fault', queued: !!r.queued });
      refresh();
    } catch (e) {
      setErr(`Could not save the check. ${e.message}`);
    } finally { setBusy(false); }
  }

  if (result) {
    return (
      <>
        <Card style={{ backgroundColor: result.faults ? (result.stop ? C.badb : C.warnb) : C.okb, borderColor: 'transparent' }}>
          <H style={{ color: result.faults ? (result.stop ? C.bad : C.warn) : C.ok }}>{result.stop ? 'Truck stopped' : result.faults ? 'Fault logged' : 'Check passed'}</H>
          <Text style={{ fontSize: 17, color: result.faults ? (result.stop ? C.bad : C.warn) : C.ok }}>
            {result.stop ? 'Brakes are a stop item. Do not drive until the workshop signs it off. Your control room has your photos.'
              : result.faults ? 'Your control room has the photos and will follow up. You can start.'
              : 'All 8 items OK and 5 photos saved. Drive safe.'}
            {result.queued ? ' No signal right now: the check is saved on this phone and sends by itself when you have signal.' : ''}
          </Text>
        </Card>
        <Btn title={result.stop ? 'Back to home' : 'Go to my job'} onPress={() => go(result.stop || !job ? 'home' : 'job')} />
      </>
    );
  }

  return (
    <>
      <H>Daily vehicle check</H>
      <L>Answer each item, then take the 5 photos.</L>
      <Card style={{ gap: 0, paddingVertical: 6 }}>
        {ITEMS.map(([k, label]) => (
          <View key={k} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, borderBottomWidth: k === 'docs' ? 0 : 1, borderColor: C.line, gap: 8 }}>
            <Text style={{ fontSize: 16, color: C.ink, flex: 1 }}>{label}</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {['ok', 'fault'].map((v) => (
                <Pressable key={v} accessibilityRole="button" accessibilityState={{ selected: ans[k] === v }} onPress={() => { setAns((a) => ({ ...a, [k]: v })); setErr(''); }}
                  style={{ minHeight: 44, minWidth: 64, borderRadius: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
                    borderColor: ans[k] === v ? (v === 'ok' ? C.ok : C.bad) : C.line, backgroundColor: ans[k] === v ? (v === 'ok' ? C.okb : C.badb) : C.fill }}>
                  <Text style={{ fontWeight: '700', fontSize: 15, color: ans[k] === v ? (v === 'ok' ? C.ok : C.bad) : C.ink }}>{v === 'ok' ? 'OK' : 'Fault'}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
      </Card>
      <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink }}>Photos of the truck</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {SIDES.map((s) => (
          <Pressable key={s} accessibilityRole="button" onPress={() => shoot(s)}
            style={{ width: '30%', minHeight: 72, borderRadius: 14, borderWidth: 1, borderColor: photos[s] ? C.ok : C.line, backgroundColor: photos[s] ? C.okb : C.card, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontWeight: '700', color: photos[s] ? C.ok : C.ink }}>{photos[s] ? 'Done' : 'Photo'}</Text>
            <Text style={{ fontSize: 13, color: C.mut }}>{s}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Odometer reading (km)" value={odo} onChangeText={(t) => { setOdo(t); setErr(''); }} keyboardType="number-pad" placeholder="121500"
        hint="The number on the dashboard, used to plan services" />
      <ErrorText text={err} />
      <Btn title="Submit check" onPress={submit} busy={busy} />
      <Btn title="Back" kind="ghost" onPress={() => go('home')} />
    </>
  );
}
