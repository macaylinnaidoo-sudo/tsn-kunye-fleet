import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C } from '../lib';
import { send } from '../outbox';
import { Btn, Card, ErrorText, Field, H, L } from '../ui';
import { takePhoto } from './Check';
import { withTimeout } from '../permissions';

const SHOTS = ['Delivery note', 'Load', 'Seal'];

export default function Pod({ uid, job, pos, refresh, go }) {
  const [photos, setPhotos] = useState({});
  const [receiver, setReceiver] = useState('');
  const [seal, setSeal] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState(null);

  async function submit() {
    if (!photos['Delivery note']) return setErr('Take a photo of the signed delivery note first.');
    if (!receiver.trim()) return setErr("Enter the receiver's name first.");
    setBusy(true);
    try {
      // Saved on the phone first (photos too), then sent; without signal it goes by itself later.
      const files = SHOTS.filter((s) => photos[s]).map((s) => ({ key: s, label: `pod-${s.toLowerCase().replace(' ', '-')}`, asset: photos[s] }));
      const sent = await send(uid, 'pod', { load_id: job.id, receiver: receiver.trim(), seal: seal.trim(), shots: SHOTS, lat: pos?.lat ?? null, lng: pos?.lng ?? null }, files, 45000);
      if (sent.error) { setErr(`Could not send. ${sent.error}`); return; }
      if (sent.queued) { setCheck({ status: 'queued' }); return; }
      setCheck({ status: 'checking' });
      // The delivery is already saved. A slow check on weak signal must not leave the driver stuck on this screen.
      const r = await withTimeout(supabase.functions.invoke('pod-check', { body: { pod_id: sent.result.pod_id } }), 45000, { error: 'timeout' });
      setCheck(r.error || !r.data?.status ? { status: 'error' } : r.data);
    } catch (e) {
      setErr('Could not send. Check your signal and try again.');
    } finally { setBusy(false); }
  }

  if (check) {
    const c = check.check;
    return (
      <>
        <H>{check.status === 'checking' ? 'Checking the delivery note' : check.status === 'queued' ? 'Delivery saved on this phone' : 'Delivery sent'}</H>
        {check.status === 'queued' && <L>No signal right now. The delivery and its photos send by themselves when you have signal. You can carry on.</L>}
        {check.status === 'checking' && <L>Reading the delivery note…</L>}
        {check.status === 'clean' && (
          <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: C.ok }}>Delivery note looks good</Text>
            <Text style={{ fontSize: 16, color: C.ok }}>{c?.summary}</Text>
          </Card>
        )}
        {check.status === 'exceptions' && (
          <Card style={{ backgroundColor: C.warnb, borderColor: 'transparent' }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: C.warn }}>Your control room will check this</Text>
            {(c?.exceptions ?? []).map((x, i) => <Text key={i} style={{ fontSize: 16, color: C.warn }}>• {x}</Text>)}
          </Card>
        )}
        {check.status === 'error' && <L>Your delivery is saved. The automatic check did not run, so your control room will look at it.</L>}
        <Card><Text style={{ fontSize: 17, color: C.ink }}>Keep the paper copy. Hand it to your office so it can go to the client.</Text></Card>
        {check.status !== 'checking' && <Btn title="Done" onPress={async () => { await refresh(); go('home'); }} />}
      </>
    );
  }

  return (
    <>
      <H>Proof of delivery</H>
      <L>Photo of the signed delivery note is required. Load and seal photos help if there is a dispute.</L>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {SHOTS.map((s) => (
          <Pressable key={s} accessibilityRole="button" onPress={async () => { const a = await takePhoto(); if (a) { setPhotos((p) => ({ ...p, [s]: a })); setErr(''); } }}
            style={{ flex: 1, minHeight: 84, borderRadius: 14, borderWidth: 1, borderColor: photos[s] ? C.ok : C.line, backgroundColor: photos[s] ? C.okb : C.card, alignItems: 'center', justifyContent: 'center', padding: 6 }}>
            <Text style={{ fontWeight: '700', color: photos[s] ? C.ok : C.ink }}>{photos[s] ? 'Done' : 'Photo'}</Text>
            <Text style={{ fontSize: 13, color: C.mut, textAlign: 'center' }}>{s}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Received by" value={receiver} onChangeText={(t) => { setReceiver(t); setErr(''); }} placeholder="Name and surname" />
      <Field label="Seal number (if any)" value={seal} onChangeText={setSeal} placeholder="0048213" />
      <ErrorText text={err} />
      <Btn title="Send proof of delivery" onPress={submit} busy={busy} />
      <Btn title="Back to job" kind="ghost" onPress={() => go('job')} />
    </>
  );
}
