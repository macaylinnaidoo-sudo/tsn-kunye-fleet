// In-app voice and video calls on the website and home-screen app (WebRTC, peer to peer).
// The database rings the other side and carries the connection details; sound and video go directly
// between the two phones (or through a relay when the TURN secrets are set on the call-ice function).
// Nothing is recorded.
import { createElement, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { supabase, C, FONT, notify } from './lib';
import { Icon } from './icons';
import { alertUser } from './permissions';
import { haptic } from './native';
import Portal from './components/Portal';
import { SIDE_NAME } from './chat';

export const callsSupported = typeof window !== 'undefined' && !!(window.RTCPeerConnection && navigator.mediaDevices?.getUserMedia);

const RING_SECONDS = 45;
const FALLBACK_ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

// ---------- State shared with the screens ----------
// phase: idle | outgoing (ringing them) | incoming (ringing me) | connecting | active
let S = { phase: 'idle' };
const subs = new Set();
const set = (patch) => { S = { ...S, ...patch }; subs.forEach((f) => f()); };
const subscribe = (f) => { subs.add(f); return () => subs.delete(f); };
export function useCall() { return useSyncExternalStore(subscribe, () => S, () => S); }

let me = null;        // signed-in profile
let pc = null;        // RTCPeerConnection
let local = null;     // my camera/mic MediaStream
let ringTimer = null;
let tick = null;

async function iceServers() {
  try {
    const r = await Promise.race([
      supabase.functions.invoke('call-ice', { body: {} }),
      new Promise((done) => setTimeout(() => done(null), 4000))
    ]);
    const list = r?.data?.iceServers;
    return Array.isArray(list) && list.length ? list : FALLBACK_ICE;
  } catch { return FALLBACK_ICE; }
}

// Waits until the phone has found its network routes (max 3 s), so one offer/answer carries everything.
function gathered(peer) {
  if (peer.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((done) => {
    const t = setTimeout(done, 3000);
    peer.addEventListener('icegatheringstatechange', () => { if (peer.iceGatheringState === 'complete') { clearTimeout(t); done(); } });
  });
}

async function getMedia(video) {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } } : false });
  } catch (e) {
    if (video) {
      // No camera or camera blocked: fall back to a voice call rather than failing.
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); set({ note: 'Camera not available, so this is a voice call.' }); return s; } catch { /* fall through */ }
    }
    throw e;
  }
}

function mediaError(e) {
  return e?.name === 'NotAllowedError'
    ? 'The microphone or camera is blocked. Allow it under Account, Permissions, or in your phone settings, then try again.'
    : 'Could not start the microphone or camera on this device.';
}

async function makePeer() {
  const peer = new RTCPeerConnection({ iceServers: await iceServers() });
  const remote = new MediaStream();
  peer.ontrack = (e) => { e.streams[0]?.getTracks().forEach((t) => remote.addTrack(t)); if (!e.streams[0]) remote.addTrack(e.track); set({ remote, remoteVideo: remote.getVideoTracks().length > 0 }); };
  peer.onconnectionstatechange = () => {
    const st = peer.connectionState;
    if (st === 'connected') { if (S.phase !== 'active') startTimer(); set({ phase: 'active', weak: false }); }
    if (st === 'disconnected') set({ weak: true });
    if (st === 'failed') finish(S.connectedAt ? 'ended' : 'failed', S.connectedAt ? 'The call dropped. Check your signal and call again.' : 'The call could not connect. One of you may be on a network that blocks calls. Try again, or use a normal phone call.');
  };
  return peer;
}

function startTimer() {
  set({ connectedAt: Date.now() });
  clearInterval(tick);
  tick = setInterval(() => set({ now: Date.now() }), 1000);
}

function cleanup() {
  clearTimeout(ringTimer); clearInterval(tick); stopRing();
  try { pc?.close(); } catch { /* already closed */ }
  local?.getTracks().forEach((t) => t.stop());
  pc = null; local = null;
}

// Ends the call on this phone, and in the database (unless the other side already ended it).
async function finish(reason = 'ended', message = '', remoteEnded = false) {
  const id = S.call?.id;
  cleanup();
  set({ phase: 'idle', call: null, remote: null, remoteVideo: false, connectedAt: null, note: '', weak: false, ended: message || '' });
  if (id && !remoteEnded) await supabase.rpc('end_call', { p_call: id, p_reason: reason });
  if (message) setTimeout(() => { if (S.ended === message) set({ ended: '' }); }, 6000);
}

// ---------- Start, answer, decline, hang up ----------
export async function startCall({ chatId, title, side, video }) {
  if (!callsSupported) { notify('Calls not available', 'This browser cannot make calls. Use Chrome or Safari on your phone, or a normal phone call.'); return; }
  if (S.phase !== 'idle') return;
  set({ phase: 'outgoing', call: { chat_id: chatId, video }, title, side, video, muted: false, camOff: false, ended: '', note: '' });
  try {
    local = await getMedia(video);
    set({ local, video: local.getVideoTracks().length > 0 });
    pc = await makePeer();
    local.getTracks().forEach((t) => pc.addTrack(t, local));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    const { data, error } = await supabase.from('calls')
      .insert({ chat_id: chatId, video: S.video, offer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } })
      .select('id, chat_id, video, status').single();
    if (error) throw error;
    if (S.phase !== 'outgoing') { await supabase.rpc('end_call', { p_call: data.id, p_reason: 'missed' }); return; } // hung up while setting up
    set({ call: data });
    ring('out');
    ringTimer = setTimeout(() => { if (S.phase === 'outgoing') finish('missed', 'No answer. They will see a missed call.'); }, RING_SECONDS * 1000);
  } catch (e) {
    if (S.phase === 'idle') return; // hung up while it was still setting up
    cleanup();
    set({ phase: 'idle', call: null, ended: e?.name ? mediaError(e) : (e?.message || 'Could not start the call. Check your signal and try again.') });
  }
}

async function onUpdate(row) {
  if (!S.call || row.id !== S.call.id) return;
  if (['ended', 'declined', 'missed', 'failed'].includes(row.status)) {
    const msg = { declined: 'They declined the call.', missed: S.phase === 'incoming' ? '' : 'No answer.', failed: 'The call could not connect.' }[row.status] ?? 'Call ended.';
    finish(row.status, msg, true);
    return;
  }
  if (row.status === 'active') {
    if (S.phase === 'outgoing' && row.answer && pc) {
      stopRing(); clearTimeout(ringTimer);
      set({ phase: 'connecting', call: { ...S.call, status: 'active' } });
      try { await pc.setRemoteDescription(row.answer); } catch { finish('failed', 'The call could not connect.'); }
    } else if (S.phase === 'incoming' && row.answered_by !== me?.id) {
      // A colleague picked it up.
      cleanup();
      set({ phase: 'idle', call: null, ended: '' });
    }
  }
}

function onInsert(row) {
  if (!me || row.caller_id === me.id || row.status !== 'ringing') return;
  if (Date.now() - new Date(row.created_at).getTime() > RING_SECONDS * 1000) return;
  if (S.phase !== 'idle') return; // already on a call: they get "no answer"
  const who = `${row.caller_name}${row.caller_side ? ` (${SIDE_NAME[row.caller_side] ?? ''})` : ''}`;
  set({ phase: 'incoming', call: row, title: row.caller_name, side: row.caller_side, video: row.video, muted: false, camOff: false, ended: '', note: '' });
  alertUser(`call-${row.id}`, row.video ? 'Incoming video call' : 'Incoming call', who);
  ring('in');
  ringTimer = setTimeout(() => { if (S.phase === 'incoming' && S.call?.id === row.id) { cleanup(); set({ phase: 'idle', call: null }); } }, RING_SECONDS * 1000);
}

export async function answer(withVideo = true) {
  const row = S.call;
  if (S.phase !== 'incoming' || !row) return;
  stopRing(); clearTimeout(ringTimer);
  set({ phase: 'connecting' });
  try {
    local = await getMedia(row.video && withVideo);
    set({ local, video: local.getVideoTracks().length > 0 });
    pc = await makePeer();
    local.getTracks().forEach((t) => pc.addTrack(t, local));
    await pc.setRemoteDescription(row.offer);
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    const { data: ok, error } = await supabase.rpc('answer_call', { p_call: row.id, p_answer: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
    if (error) throw error;
    if (!ok) { cleanup(); set({ phase: 'idle', call: null, ended: 'Someone else answered, or the call ended.' }); }
  } catch (e) {
    finish('failed', e?.name ? mediaError(e) : 'The call could not connect.');
  }
}

// A driver is the only person on their side, so declining tells the caller. A control room or client
// has colleagues who may still answer, so declining only stops it ringing on this phone.
export function decline() {
  if (S.phase !== 'incoming') return;
  if (me?.role === 'driver') { finish('declined'); return; }
  cleanup();
  set({ phase: 'idle', call: null });
}

export function hangUp() { finish(S.phase === 'outgoing' ? 'missed' : 'ended'); }

export function toggleMute() {
  const on = !S.muted;
  local?.getAudioTracks().forEach((t) => { t.enabled = !on; });
  set({ muted: on });
}

export function toggleCamera() {
  const off = !S.camOff;
  local?.getVideoTracks().forEach((t) => { t.enabled = !off; });
  set({ camOff: off });
}

export async function switchCamera() {
  const track = local?.getVideoTracks()[0];
  if (!track || !pc) return;
  const facing = track.getSettings?.().facingMode === 'environment' ? 'user' : 'environment';
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
    const nt = s.getVideoTracks()[0];
    const sender = pc.getSenders().find((x) => x.track?.kind === 'video');
    await sender?.replaceTrack(nt);
    local.removeTrack(track); track.stop(); local.addTrack(nt);
    set({ local: new MediaStream(local.getTracks()) });
  } catch { /* only one camera */ }
}

// ---------- Ring tones (made in the browser, no sound files) ----------
let audio = null; let ringLoop = null;
function ring(kind) {
  stopRing();
  const beep = () => {
    try {
      audio = audio ?? new (window.AudioContext || window.webkitAudioContext)();
      const t = audio.currentTime;
      const tones = kind === 'in' ? [[880, 0], [660, 0.25], [880, 0.5], [660, 0.75]] : [[425, 0], [425, 0.45]];
      for (const [f, at] of tones) {
        const o = audio.createOscillator(); const g = audio.createGain();
        o.frequency.value = f; o.connect(g); g.connect(audio.destination);
        g.gain.setValueAtTime(0.0001, t + at); g.gain.exponentialRampToValueAtTime(kind === 'in' ? 0.25 : 0.08, t + at + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + at + 0.22);
        o.start(t + at); o.stop(t + at + 0.24);
      }
      if (kind === 'in') navigator.vibrate?.([300, 200, 300]);
    } catch { /* sound blocked until the person taps the page */ }
  };
  beep();
  ringLoop = setInterval(beep, kind === 'in' ? 2000 : 3000);
}
function stopRing() { clearInterval(ringLoop); ringLoop = null; navigator.vibrate?.(0); }

// ---------- Listener and call screen (mounted once for the signed-in person) ----------
export function CallLayer({ profile }) {
  const s = useCall();
  useEffect(() => {
    if (!profile?.id || !['driver', 'dispatcher', 'manager', 'client'].includes(profile.role)) return undefined;
    me = profile;
    const ch = supabase.channel('calls-' + profile.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'calls' }, (e) => onInsert(e.new))
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'calls' }, (e) => onUpdate(e.new))
      .subscribe();
    // Closing the page mid-call: try to tell the other side (best effort; otherwise their call drops on its own).
    const bye = () => { if (S.call?.id && S.phase !== 'idle' && S.phase !== 'incoming') finish(S.phase === 'outgoing' ? 'missed' : 'ended'); };
    window.addEventListener('pagehide', bye);
    return () => { window.removeEventListener('pagehide', bye); supabase.removeChannel(ch); if (S.phase !== 'idle') finish(); me = null; };
  }, [profile?.id, profile?.role]);

  if (s.phase === 'idle') {
    return s.ended ? <Portal><View style={styles.toast} accessibilityLiveRegion="polite"><Text style={styles.toastText}>{s.ended}</Text></View></Portal> : null;
  }
  return <Portal><CallScreen s={s} /></Portal>;
}

function Media({ stream, muted, mirror, style }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream ?? null; }, [stream]);
  return createElement('video', { ref, autoPlay: true, playsInline: true, muted, style: { objectFit: 'cover', transform: mirror ? 'scaleX(-1)' : undefined, background: '#000', ...style } });
}

function RemoteAudio({ stream }) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.srcObject = stream ?? null; }, [stream]);
  return createElement('audio', { ref, autoPlay: true, playsInline: true });
}

function clock(ms) { const t = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; }

function CallScreen({ s }) {
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => force((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const status = {
    outgoing: 'Ringing…', incoming: s.video ? 'Incoming video call' : 'Incoming call', connecting: 'Connecting…',
    active: s.weak ? 'Weak signal, reconnecting…' : clock(Date.now() - (s.connectedAt ?? Date.now()))
  }[s.phase];
  const showRemoteVideo = s.phase === 'active' && s.remoteVideo;
  return (
    <View style={styles.screen} accessibilityViewIsModal accessibilityLabel="Call">
      {showRemoteVideo ? <Media stream={s.remote} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} /> : null}
      {s.remote ? <RemoteAudio stream={s.remote} /> : null}
      <View style={[styles.top, showRemoteVideo && styles.topOverVideo]}>
        {!showRemoteVideo ? <View style={styles.avatar}><Text style={styles.avatarText}>{(s.title || '?').slice(0, 1).toUpperCase()}</Text></View> : null}
        <Text style={styles.name} numberOfLines={1}>{s.title}</Text>
        <Text style={styles.sub}>{s.side ? `${SIDE_NAME[s.side] ?? ''} · ` : ''}{status}</Text>
        {s.note ? <Text style={styles.note}>{s.note}</Text> : null}
      </View>
      {s.video && s.local && !s.camOff && s.phase !== 'incoming' ? <Media stream={s.local} muted mirror style={styles.pip} /> : null}
      <View style={styles.bar}>
        {s.phase === 'incoming' ? (
          <>
            <Round label="Decline" color="#ff3b30" icon="hangUp" onPress={decline} />
            {s.video ? <Round label="Voice only" color="#34c759" icon="mic" onPress={() => answer(false)} /> : null}
            <Round label={s.video ? 'Answer video' : 'Answer'} color="#34c759" icon={s.video ? 'video' : 'phone'} onPress={() => answer(true)} />
          </>
        ) : (
          <>
            <Round label={s.muted ? 'Unmute' : 'Mute'} on={s.muted} icon={s.muted ? 'micOff' : 'mic'} onPress={toggleMute} />
            {s.video ? <Round label={s.camOff ? 'Camera on' : 'Camera off'} on={s.camOff} icon={s.camOff ? 'videoOff' : 'video'} onPress={toggleCamera} /> : null}
            {s.video ? <Round label="Flip" icon="flip" onPress={switchCamera} /> : null}
            <Round label="End" color="#ff3b30" icon="hangUp" onPress={hangUp} />
          </>
        )}
      </View>
    </View>
  );
}

function Round({ label, icon, onPress, color, on }) {
  return (
    <View style={{ alignItems: 'center', gap: 6, width: 76 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptic('medium'); onPress(); }}
        style={({ pressed }) => [styles.round, { backgroundColor: color ?? (on ? '#ffffff' : 'rgba(255,255,255,0.18)') }, pressed && { transform: [{ scale: 0.92 }] }]}>
        <Icon name={icon} size={30} color={on && !color ? '#000' : '#fff'} weight={1.9} />
      </Pressable>
      <Text style={styles.roundLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { position: 'fixed', inset: 0, zIndex: 100, backgroundColor: '#1c1c1e', justifyContent: 'space-between', paddingTop: 'calc(env(safe-area-inset-top) + 48px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)' },
  top: { alignItems: 'center', gap: 8, paddingHorizontal: 24 },
  topOverVideo: { backgroundColor: 'rgba(0,0,0,0.35)', alignSelf: 'center', borderRadius: 18, paddingVertical: 10 },
  avatar: { width: 108, height: 108, borderRadius: 54, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  avatarText: { color: '#fff', fontSize: 46, fontWeight: '700', fontFamily: FONT },
  name: { color: '#fff', fontSize: 28, fontWeight: '700', fontFamily: FONT, maxWidth: '100%' },
  sub: { color: 'rgba(255,255,255,0.8)', fontSize: 17, fontFamily: FONT },
  note: { color: '#ffd60a', fontSize: 15, fontFamily: FONT, textAlign: 'center' },
  pip: { position: 'absolute', right: 16, top: 'calc(env(safe-area-inset-top) + 16px)', width: 110, height: 150, borderRadius: 14, zIndex: 2 },
  bar: { flexDirection: 'row', justifyContent: 'center', gap: 14, flexWrap: 'wrap', paddingHorizontal: 12, zIndex: 2 },
  round: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  roundLabel: { color: '#fff', fontSize: 13, fontFamily: FONT, textAlign: 'center' },
  toast: { position: 'fixed', left: 16, right: 16, top: 'calc(env(safe-area-inset-top) + 64px)', zIndex: 100, alignItems: 'center' },
  toastText: { backgroundColor: 'rgba(28,28,30,0.92)', color: '#fff', fontSize: 15, fontFamily: FONT, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 14, overflow: 'hidden', maxWidth: 480, textAlign: 'center' }
});
