import { createElement, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn } from '../ui';

const MAX_SECONDS = 120;
export const voiceSupported = typeof window !== 'undefined' && !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// iPhone Safari records audio/mp4, Chrome and Android record audio/webm.
function pickType() {
  for (const t of ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm']) if (MediaRecorder.isTypeSupported?.(t)) return t;
  return '';
}

// Tap to record, tap to stop, listen back, delete or keep. Gives the parent a Blob.
export function VoiceRecorder({ value, onChange }) {
  const [rec, setRec] = useState(null);
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState('');
  const [url, setUrl] = useState('');
  const timer = useRef(null);

  useEffect(() => {
    if (!value) { setUrl(''); return undefined; }
    const u = URL.createObjectURL(value);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [value]);
  useEffect(() => () => { clearInterval(timer.current); rec?.stream.getTracks().forEach((t) => t.stop()); }, [rec]);

  async function start() {
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = pickType();
      const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks = [];
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(timer.current);
        onChange(new Blob(chunks, { type: r.mimeType || type || 'audio/webm' }));
        setRec(null);
      };
      r.start();
      setRec(r); setSecs(0);
      timer.current = setInterval(() => setSecs((s) => {
        if (s + 1 >= MAX_SECONDS) r.state === 'recording' && r.stop();
        return s + 1;
      }), 1000);
    } catch (e) {
      setErr(e?.name === 'NotAllowedError'
        ? 'The microphone is blocked. Allow it under Account, Permissions, or in your phone settings.'
        : 'Could not start the microphone on this device.');
    }
  }
  const stop = () => rec?.state === 'recording' && rec.stop();
  const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  if (rec) {
    return (
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.bad }} />
          <Text accessibilityLiveRegion="polite" style={{ fontSize: 17, fontWeight: '700', color: C.bad, fontFamily: FONT }}>Recording {mmss(secs)} (max 2 minutes)</Text>
        </View>
        <Btn title="Stop recording" kind="danger" onPress={stop} />
      </View>
    );
  }
  if (value && url) {
    return (
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>Voice note</Text>
        {createElement('audio', { src: url, controls: true, style: { width: '100%' } })}
        <Btn title="Delete voice note" kind="ghost" onPress={() => onChange(null)} />
      </View>
    );
  }
  return (
    <View style={{ gap: 6 }}>
      <Btn title="Record a voice note" kind="secondary" onPress={start} />
      {err ? <Text style={{ fontSize: 15, color: C.bad, fontFamily: FONT }}>{err}</Text> : null}
    </View>
  );
}

export async function uploadVoice(userId, blob, label) {
  const ext = blob.type.includes('mp4') ? 'm4a' : 'webm';
  const path = `${userId}/${label}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('photos').upload(path, blob, { contentType: blob.type.split(';')[0], upsert: false });
  if (error) throw error;
  return path;
}

// Plays a voice note from the private bucket through a short-lived signed link.
export function VoicePlayer({ path }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true;
    supabase.storage.from('photos').createSignedUrl(path, 3600).then(({ data }) => live && setUrl(data?.signedUrl ?? ''));
    return () => { live = false; };
  }, [path]);
  if (!url) return <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>Loading voice note…</Text>;
  return createElement('audio', { src: url, controls: true, preload: 'none', style: { width: '100%', maxWidth: 420 } });
}
