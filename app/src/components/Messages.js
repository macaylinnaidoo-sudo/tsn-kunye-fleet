// Messages, like WhatsApp inside the app: a list of people you can talk to, and a conversation screen
// with text, photos, voice notes, and voice or video call buttons.
// Control room <-> client company, and control room <-> its own drivers. Clients never message drivers.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase, uploadPhoto, C, FONT, GLASS, SHADOW } from '../lib';
import { Icon } from '../icons';
import { BackLink, Btn, Card, ErrorText, Field, H, L, SkeletonList, EASE, pressedStyle } from '../ui';
import { go, haptic, useBack, usePullRefresh } from '../native';
import { Photo } from './common';
import Portal from './Portal';
import { VoicePlayer, VoiceRecorder, uploadVoice, voiceSupported } from './VoiceNote';
import { takePhoto } from '../screens/Check';
import { useChats, refreshChats, openChat, markRead, setActiveChat, initials, SIDE_NAME } from '../chat';
import { startCall, callsSupported } from '../calls';

const WEB = Platform.OS === 'web';
const SIDE_LABEL = { driver: 'Your driver', client: 'Client', control: 'Control room' };

// Inbox. With `single` (drivers) it goes straight into the one conversation they have.
export default function Messages({ profile, onDetail, single, onExit, openWith }) {
  const list = useChats();
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState('');
  usePullRefresh(refreshChats);
  useEffect(() => { refreshChats(); }, []);
  useEffect(() => { onDetail?.(!!open); }, [open, onDetail]);
  // Opened from somewhere else (for example a load): jump into that conversation.
  useEffect(() => {
    if (!openWith || !list) return;
    const row = list.find((c) => c.other_id === openWith);
    if (row) setOpen(row);
  }, [openWith, list]);

  const rows = list ?? [];
  if (single) {
    if (list === null) return <SkeletonList rows={3} />;
    if (!rows[0]) return <><L>Messages are not set up for your login yet. Ask your control room.</L><Btn title="Back" kind="ghost" onPress={onExit} /></>;
    return <Conversation row={rows[0]} profile={profile} onBack={onExit} backTitle="Home" ownBack={false} />;
  }
  if (open) return <Conversation row={open} profile={profile} onBack={() => go(() => { setOpen(null); refreshChats(); }, 'back')} />;

  const shown = q.trim() ? rows.filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase())) : rows;
  return (
    <View style={{ gap: 10 }}>
      {rows.length > 8 ? <Field label="Find a person or company" value={q} onChangeText={setQ} placeholder="Type a name" /> : null}
      {list === null ? <SkeletonList /> : null}
      {list !== null && !rows.length ? (
        <L>{profile.role === 'client'
          ? 'Once you have a load with a transporter, you can message and call their control room here.'
          : 'Your drivers and the clients you work with show here once they are on the app.'}</L>
      ) : null}
      <Card style={{ padding: 0, gap: 0, overflow: 'hidden' }}>
        {shown.map((r, i) => (
          <Pressable key={`${r.side}-${r.other_id}`} accessibilityRole="button" accessibilityLabel={`${r.name}, ${SIDE_LABEL[r.side]}${r.unread ? `, ${r.unread} unread` : ''}`}
            onPress={() => { haptic(); go(() => setOpen(r), 'forward'); }}
            style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && { backgroundColor: C.fill }]}>
            <Avatar name={r.name} side={r.side} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={styles.rowName} numberOfLines={1}>{r.name}</Text>
                {r.last_at ? <Text style={[styles.rowTime, r.unread && { color: C.redInk, fontWeight: '700' }]}>{shortTime(r.last_at)}</Text> : null}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <LastText text={r.last_text ?? SIDE_LABEL[r.side]} />
                {r.unread ? <Text style={styles.badge}>{r.unread}</Text> : null}
              </View>
            </View>
          </Pressable>
        ))}
      </Card>
      {rows.length ? <L style={{ fontSize: 14 }}>Messages stay inside your company and the people you work with. Calls go straight between the two phones and are not recorded.</L> : null}
    </View>
  );
}

function Avatar({ name, side, size = 46 }) {
  const bg = side === 'driver' ? C.okb : side === 'client' ? C.warnb : C.redSoft;
  const fg = side === 'driver' ? C.ok : side === 'client' ? C.warn : C.redInk;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: fg, fontWeight: '700', fontSize: size * 0.38, fontFamily: FONT }}>{initials(name)}</Text>
    </View>
  );
}

// ---------- One conversation ----------
export function Conversation({ row, profile, onBack, backTitle = 'Messages', ownBack = true }) {
  const [chatId, setChatId] = useState(row.chat_id);
  const [msgs, setMsgs] = useState(null);
  const [text, setText] = useState('');
  const [voice, setVoice] = useState(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useBack(ownBack, onBack); // drivers: their screen already handles Back

  const load = useCallback(async () => {
    try {
      const id = chatId ?? await openChat(row.other_id);
      if (!chatId) setChatId(id);
      const { data } = await supabase.from('chat_messages').select('*').eq('chat_id', id).order('created_at', { ascending: false }).limit(200);
      setMsgs((data ?? []).reverse());
      markRead(id);
    } catch (e) {
      setMsgs([]); setErr(e?.message || 'Could not open this conversation.');
    }
  }, [chatId, row.other_id]);
  usePullRefresh(load);
  useEffect(() => { load(); }, [load]);

  // Live: new messages appear at once, and count as read while this screen is open.
  useEffect(() => {
    if (!chatId) return undefined;
    setActiveChat(chatId);
    const ch = supabase.channel('chat-' + chatId + '-' + profile.id)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `chat_id=eq.${chatId}` }, (e) => {
        setMsgs((m) => (m && !m.some((x) => x.id === e.new.id) ? [...m, e.new] : m));
        markRead(chatId);
      })
      .subscribe();
    return () => { setActiveChat(null); supabase.removeChannel(ch); };
  }, [chatId, profile.id]);

  // Hide the floating help button while typing, so it does not cover Send.
  useEffect(() => {
    if (!WEB) return undefined;
    document.body.dataset.chat = '1';
    if (!document.getElementById('tsn-chat-css')) {
      const st = document.createElement('style'); st.id = 'tsn-chat-css';
      st.textContent = 'body[data-chat="1"] #tsn-help { display: none !important; }';
      document.head.appendChild(st);
    }
    return () => { delete document.body.dataset.chat; };
  }, []);

  // Keep the newest message in view.
  const count = msgs?.length ?? 0;
  useEffect(() => {
    if (!WEB || !count) return;
    const el = document.getElementById('tsn-scroll');
    requestAnimationFrame(() => el?.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' }));
  }, [count]);

  const add = (m) => setMsgs((list) => (list && !list.some((x) => x.id === m.id) ? [...list, m] : list));
  async function insert(fields) {
    const id = chatId ?? await openChat(row.other_id);
    if (!chatId) setChatId(id);
    const { data, error } = await supabase.from('chat_messages').insert({ chat_id: id, sender_id: profile.id, ...fields }).select('*').single();
    if (error) throw error;
    add(data);
  }
  async function sendText() {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setErr('');
    try { await insert({ kind: 'text', body }); setText(''); haptic(); }
    catch (e) { setErr(e?.message?.includes('too fast') ? e.message : 'Not sent. Check your signal and try again.'); }
    finally { setBusy(false); }
  }
  async function sendPhoto() {
    setErr('');
    const a = await takePhoto();
    if (!a) return;
    setBusy(true);
    try { const path = await uploadPhoto(profile.id, a, 'chat-photo'); await insert({ kind: 'photo', media_path: path, body: text.trim() || null }); setText(''); }
    catch { setErr('Photo not sent. Check your signal and try again.'); }
    finally { setBusy(false); }
  }
  async function sendVoice() {
    if (!voice) return;
    setBusy(true); setErr('');
    try { const path = await uploadVoice(profile.id, voice, 'chat-voice'); await insert({ kind: 'voice', media_path: path }); setVoice(null); setRecording(false); }
    catch { setErr('Voice note not sent. Check your signal and try again.'); }
    finally { setBusy(false); }
  }
  const call = (video) => {
    if (!chatId) return;
    startCall({ chatId, title: row.name, side: row.side, video });
  };

  const composer = (
    <View style={[styles.composer, WEB && styles.composerWeb]}>
      <View style={[styles.composerInner, GLASS, SHADOW]}>
        {err ? <ErrorText text={err} /> : null}
        {recording ? (
          <View style={{ gap: 8 }}>
            <VoiceRecorder value={voice} onChange={setVoice} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Btn title="Cancel" kind="ghost" onPress={() => { setVoice(null); setRecording(false); }} /></View>
              {voice ? <View style={{ flex: 1 }}><Btn title="Send voice note" onPress={sendVoice} busy={busy} /></View> : null}
            </View>
          </View>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
            <IconBtn label="Send a photo" icon="camera" onPress={sendPhoto} disabled={busy} />
            {voiceSupported ? <IconBtn label="Record a voice note" icon="mic" onPress={() => setRecording(true)} disabled={busy} /> : null}
            <TextInput value={text} onChangeText={setText} placeholder="Message" placeholderTextColor={C.ph} accessibilityLabel="Message"
              style={styles.input} maxLength={4000} multiline
              onKeyPress={(e) => { if (WEB && e.nativeEvent.key === 'Enter' && !e.nativeEvent.shiftKey) { e.preventDefault?.(); sendText(); } }} />
            <Pressable accessibilityRole="button" accessibilityLabel="Send message" onPress={sendText} disabled={busy || !text.trim()}
              style={({ pressed }) => [styles.send, (busy || !text.trim()) && { opacity: 0.45 }, EASE, pressedStyle(pressed, 0.92)]}>
              <Text style={styles.sendText}>Send</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );

  return (
    <View style={{ gap: 10 }}>
      <BackLink title={backTitle} onPress={onBack} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={row.name} side={row.side} size={44} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <H style={{ fontSize: 21 }} >{row.name}</H>
          <Text style={{ color: C.mut, fontSize: 14, fontFamily: FONT }}>{SIDE_LABEL[row.side]}{row.side !== 'driver' ? ' · everyone there can see this chat' : ''}</Text>
        </View>
        {callsSupported ? (
          <>
            <IconBtn label={`Voice call ${row.name}`} icon="phone" onPress={() => call(false)} disabled={!chatId} />
            <IconBtn label={`Video call ${row.name}`} icon="video" onPress={() => call(true)} disabled={!chatId} />
          </>
        ) : <IconBtn label={`Call ${row.name}`} icon="phone" onPress={() => startCall({})} />}
      </View>

      {msgs === null ? <SkeletonList rows={4} /> : null}
      {msgs !== null && !msgs.length ? <L>No messages yet. Say hello, send a photo, or tap the phone button to call.</L> : null}
      <View style={{ gap: 6 }}>
        {(msgs ?? []).map((m, i) => {
          const prev = msgs[i - 1];
          const day = dayLabel(m.created_at);
          const showDay = !prev || dayLabel(prev.created_at) !== day;
          const mine = m.sender_id === profile.id;
          // On a shared side (control room, client), show who wrote it when it is not you.
          const showName = !mine && m.kind !== 'call' && (!prev || prev.sender_id !== m.sender_id || showDay);
          return (
            <View key={m.id} style={{ gap: 6 }}>
              {showDay ? <Text style={styles.day}>{day}</Text> : null}
              {m.kind === 'call' ? (
                <View style={styles.callRow}>
                  <Icon name={m.sender_id === profile.id ? 'callOut' : 'callIn'} size={15} color={C.mut} weight={2} />
                  <Text style={styles.callLine}>{m.body} · {hhmm(m.created_at)}</Text>
                </View>
              ) : (
                <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                  {showName ? <Text style={styles.sender}>{m.sender_name}</Text> : null}
                  {m.kind === 'photo' && m.media_path ? <Photo path={m.media_path} size={200} /> : null}
                  {m.kind === 'voice' && m.media_path ? <View style={{ minWidth: 220 }}><VoicePlayer path={m.media_path} /></View> : null}
                  {m.body && m.kind !== 'voice' ? <Text style={[styles.msg, mine && { color: C.onRed }]} selectable>{m.body}</Text> : null}
                  <Text style={[styles.time, mine && { color: 'rgba(255,255,255,0.8)' }]}>{hhmm(m.created_at)}</Text>
                </View>
              )}
            </View>
          );
        })}
      </View>
      {WEB ? <View style={{ height: recording ? 230 : 110 }} /> : null}
      {WEB ? <Portal>{composer}</Portal> : composer}
    </View>
  );
}

function IconBtn({ label, icon, onPress, disabled }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { haptic(); onPress(); }} disabled={disabled} hitSlop={4}
      style={({ pressed }) => [styles.icon, disabled && { opacity: 0.4 }, EASE, pressedStyle(pressed, 0.9)]}>
      <Icon name={icon} size={22} color={C.redInk} weight={1.9} />
    </Pressable>
  );
}

// Chat list preview. The database writes photo and voice previews with a leading emoji (messages_and_calls migration);
// show our own icon in its place so the list matches the rest of the app.
const PREVIEW_ICON = [['\u{1F4F7}', 'photo'], ['\u{1F3A4}', 'mic']];
function LastText({ text }) {
  const hit = PREVIEW_ICON.find(([e]) => String(text).startsWith(e));
  const body = hit ? String(text).slice(hit[0].length).replace(/^\uFE0F?\s*/, '') : text;
  return (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 5, minWidth: 0 }}>
      {hit ? <Icon name={hit[1]} size={16} color={C.mut} weight={2} /> : null}
      <Text style={styles.rowLast} numberOfLines={1}>{body}</Text>
    </View>
  );
}

function hhmm(iso) { return new Date(iso).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', hour12: false }); }
function dayLabel(iso) {
  const d = new Date(iso); const t = new Date();
  const days = Math.round((new Date(t.toDateString()) - new Date(d.toDateString())) / 864e5);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString('en-ZA', { weekday: days < 7 ? 'long' : undefined, day: 'numeric', month: 'short' });
}
function shortTime(iso) {
  const d = dayLabel(iso);
  return d === 'Today' ? hhmm(iso) : d;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 68 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  rowName: { flex: 1, fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT },
  rowTime: { fontSize: 13, color: C.mut, fontFamily: FONT },
  rowLast: { flex: 1, fontSize: 15, color: C.mut, fontFamily: FONT },
  badge: { minWidth: 22, height: 22, lineHeight: 22, borderRadius: 11, paddingHorizontal: 6, overflow: 'hidden', textAlign: 'center', fontSize: 12, fontWeight: '700', color: C.onRed, backgroundColor: C.red, fontFamily: FONT },
  day: { alignSelf: 'center', fontSize: 13, color: C.mut, fontFamily: FONT, backgroundColor: C.fill, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 10, overflow: 'hidden', marginTop: 6 },
  callRow: { alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
  callLine: { fontSize: 14, color: C.mut, fontFamily: FONT },
  bubble: { maxWidth: '84%', borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8, gap: 4 },
  mine: { alignSelf: 'flex-end', backgroundColor: C.red, borderBottomRightRadius: 5 },
  theirs: { alignSelf: 'flex-start', backgroundColor: C.white, borderBottomLeftRadius: 5, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  sender: { fontSize: 13, fontWeight: '700', color: C.redInk, fontFamily: FONT },
  msg: { fontSize: 16, lineHeight: 22, color: C.ink, fontFamily: FONT },
  time: { alignSelf: 'flex-end', fontSize: 11, color: C.mut, fontFamily: FONT },
  composer: { paddingTop: 6 },
  composerWeb: { position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 16, alignItems: 'center', paddingHorizontal: 10, paddingBottom: 'max(10px, env(safe-area-inset-bottom))' },
  composerInner: { width: '100%', maxWidth: 640, gap: 8, padding: 8, borderRadius: 26, borderWidth: 1, borderColor: C.rim, backgroundColor: 'rgba(255,255,255,0.92)' },
  input: { flex: 1, minHeight: 44, maxHeight: 120, fontSize: 16, color: C.ink, backgroundColor: C.white, borderRadius: 20, paddingHorizontal: 14, paddingTop: 11, paddingBottom: 11, borderWidth: 1, borderColor: C.line, fontFamily: FONT },
  send: { height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: C.red, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: C.onRed, fontWeight: '700', fontSize: 16, fontFamily: FONT },
  icon: { width: 44, height: 44, borderRadius: 22, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' }
});
