import { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { C } from '../lib';
import { send as save } from '../outbox';
import { Btn, Card, ErrorText, Field, H, L } from '../ui';
import { takePhoto } from './Check';
import { VoiceRecorder, voiceSupported } from '../components/VoiceNote';

const KINDS = ['Breakdown', 'Accident', 'Delay', 'Load damage', 'Road closure', 'Roadblock'];

export default function Issue({ uid, job, pos, go }) {
  const [kind, setKind] = useState('');
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState(null);
  const [voice, setVoice] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    if (!kind) return setErr('Choose what is happening first.');
    setBusy(true);
    try {
      const files = [photo && { key: 'photo', label: 'issue', asset: photo }, voice && { key: 'voice', label: 'issue-voice', blob: voice }].filter(Boolean);
      const r = await save(uid, 'issue', { load_id: job?.id ?? null, kind, note: note.trim(), lat: pos?.lat ?? null, lng: pos?.lng ?? null }, files, 20000);
      if (r.error) throw new Error(r.error);
      setSent(r.queued ? 'queued' : 'sent');
    } catch (e) {
      setErr(`Could not send. ${e.message} Phone your control room if it is urgent.`);
    } finally { setBusy(false); }
  }

  if (sent) {
    return (
      <>
        <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
          <H style={{ color: C.ok }}>{sent === 'queued' ? 'Report saved on this phone' : 'Report sent'}</H>
          <Text style={{ fontSize: 17, color: C.ok }}>{sent === 'queued'
            ? 'No signal right now. It sends by itself when you have signal. If it is urgent, phone your control room or call 112.'
            : `Your control room has it, with your location${photo ? ', photo' : ''}${voice ? ', voice note' : ''}.`}</Text>
        </Card>
        <Btn title="Back" onPress={() => go(job ? 'job' : 'home')} />
      </>
    );
  }

  return (
    <>
      <H>What's happening?</H>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {KINDS.map((k) => (
          <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: kind === k }} onPress={() => { setKind(k); setErr(''); }}
            style={{ width: '47%', minHeight: 60, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
              borderColor: kind === k ? C.red : C.line, backgroundColor: kind === k ? C.redSoft : C.fill }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: kind === k ? C.redInk : C.ink }}>{k}</Text>
          </Pressable>
        ))}
      </View>
      <Field label="Anything to add (optional)" value={note} onChangeText={setNote} multiline />
      {voiceSupported && <VoiceRecorder value={voice} onChange={setVoice} />}
      <Btn title={photo ? 'Photo added' : 'Add a photo'} kind="secondary" onPress={async () => setPhoto(await takePhoto())} />
      <L>In danger? Call 112 from any phone, or 10111 for the police.</L>
      <ErrorText text={err} />
      <Btn title="Send report" kind="danger" onPress={send} busy={busy} />
      <Btn title="Call 112" kind="secondary" onPress={() => Linking.openURL('tel:112')} />
      <Btn title="Back" kind="ghost" onPress={() => go(job ? 'job' : 'home')} />
    </>
  );
}
