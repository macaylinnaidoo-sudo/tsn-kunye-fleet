// Floating help chat: answers "how do I..." questions about the app, through the assistant server function.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { supabase, C, FONT, GLASS, SHADOW } from '../lib';
import { EASE, pressedStyle } from '../ui';
import { haptic } from '../native';

const STARTERS = {
  driver: ['How do I start my shift?', 'How do I send proof of delivery?', 'My truck broke down, what do I do?'],
  dispatcher: ['How do I assign a driver?', 'Where do I see driver alerts?', 'How do I book a load for a client?'],
  manager: ['Where do I see profit per truck?', 'How do I download a report?', 'How do I add a control room login?'],
  client: ['How do I book a truck?', 'How do I dispute a delivery?', 'What does the delivery note check mean?'],
  admin: ['How do I add a driver login?', 'How do I add a truck?', 'A driver forgot their password']
};

// Kept outside the component so the conversation survives moving between screens.
let saved = [];

export default function HelpChat({ role, desktop }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState(saved);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef(null);

  useEffect(() => { saved = msgs; }, [msgs]);
  useEffect(() => { if (open) setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50); }, [msgs, open, busy]);

  async function send(q) {
    const question = (q ?? text).trim();
    if (!question || busy) return;
    const next = [...msgs, { role: 'user', content: question }];
    setMsgs(next); setText(''); setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('assistant', { body: { messages: next.filter((m) => !m.error) } });
      if (error || !data?.reply) {
        let msg = 'The help chat is not available right now. Ask your control room or TSN Kunye contact.';
        try { const b = await error?.context?.json?.(); if (b?.error) msg = b.error; } catch { /* keep default */ }
        setMsgs([...next, { role: 'assistant', content: msg, error: true }]);
      } else {
        setMsgs([...next, { role: 'assistant', content: data.reply }]);
      }
    } catch {
      setMsgs([...next, { role: 'assistant', content: "Can't reach the server. Check your signal and try again.", error: true }]);
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Pressable nativeID="tsn-help" accessibilityRole="button" accessibilityLabel="Open help chat" onPress={() => { haptic(); setOpen(true); }}
        style={({ pressed }) => [styles.fab, GLASS, SHADOW, role !== 'driver' && !desktop && styles.fabAboveTabs, EASE, pressedStyle(pressed, 0.92)]}>
        <Text style={styles.fabIcon}>?</Text>
      </Pressable>
    );
  }

  return (
    <View style={[styles.panel, GLASS, SHADOW]} accessibilityViewIsModal>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>Help</Text>
          <Text style={styles.sub}>Ask how to do anything in the app</Text>
        </View>
        {msgs.length ? (
          <Pressable accessibilityRole="button" onPress={() => setMsgs([])} hitSlop={8}><Text style={styles.link}>Clear</Text></Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Close help chat" onPress={() => setOpen(false)} hitSlop={8} style={styles.close}>
          <Text style={styles.closeText}>×</Text>
        </Pressable>
      </View>

      <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 10 }} keyboardShouldPersistTaps="handled">
        {!msgs.length ? (
          <View style={{ gap: 8 }}>
            <Text style={styles.sub}>Try one of these:</Text>
            {(STARTERS[role] ?? STARTERS.client).map((s) => (
              <Pressable key={s} accessibilityRole="button" onPress={() => send(s)} style={({ pressed }) => [styles.chip, pressed && { opacity: 0.7 }]}>
                <Text style={styles.chipText}>{s}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {msgs.map((m, i) => (
          <View key={i} style={[styles.bubble, m.role === 'user' ? styles.me : styles.bot, m.error && styles.err]}>
            <Text style={[styles.msg, m.role === 'user' && { color: C.onRed }]} selectable>{m.content}</Text>
          </View>
        ))}
        {busy ? <View style={[styles.bubble, styles.bot]}><ActivityIndicator color={C.mut} /></View> : null}
      </ScrollView>

      <View style={styles.inputRow}>
        <TextInput value={text} onChangeText={setText} placeholder="Type your question" placeholderTextColor={C.ph}
          accessibilityLabel="Your question" style={styles.input} maxLength={1500} multiline
          onKeyPress={(e) => { if (Platform.OS === 'web' && e.nativeEvent.key === 'Enter' && !e.nativeEvent.shiftKey) { e.preventDefault?.(); send(); } }} />
        <Pressable accessibilityRole="button" accessibilityLabel="Send question" onPress={() => send()} disabled={busy || !text.trim()}
          style={({ pressed }) => [styles.send, (pressed || busy || !text.trim()) && { opacity: 0.5 }]}>
          <Text style={styles.sendText}>Send</Text>
        </Pressable>
      </View>
      <Text style={styles.foot}>Answers come from an AI helper (Anthropic's Claude) and can be wrong. Don't type ID numbers or personal details. Urgent? Phone your control room. Emergencies: 112.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Small round glass button, so it does not cover the page; sits above the tab bar when there is one.
  fab: { position: Platform.OS === 'web' ? 'fixed' : 'absolute', right: 14, bottom: Platform.OS === 'web' ? 'calc(env(safe-area-inset-bottom) + 16px)' : 20, zIndex: 20,
    width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.rim },
  fabAboveTabs: { bottom: Platform.OS === 'web' ? 'calc(max(10px, calc(env(safe-area-inset-bottom) - 6px)) + 76px)' : 92 },
  fabIcon: { color: C.redInk, fontWeight: '800', fontSize: 22, lineHeight: 26, fontFamily: FONT },
  panel: { position: Platform.OS === 'web' ? 'fixed' : 'absolute', right: 12, bottom: Platform.OS === 'web' ? 'calc(env(safe-area-inset-bottom) + 12px)' : 12, left: Platform.OS === 'web' ? undefined : 12, width: Platform.OS === 'web' ? 400 : undefined,
    maxWidth: Platform.OS === 'web' ? 'calc(100% - 24px)' : '94%', height: '78%', maxHeight: 640, zIndex: 30, borderRadius: 22, borderWidth: 1, borderColor: C.line, backgroundColor: C.glass, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  title: { color: C.ink, fontSize: 18, fontWeight: '700', fontFamily: FONT },
  sub: { color: C.mut, fontSize: 13, fontFamily: FONT },
  link: { color: C.redInk, fontSize: 14, fontWeight: '600', fontFamily: FONT },
  close: { width: 30, height: 30, borderRadius: 15, backgroundColor: C.fill, alignItems: 'center', justifyContent: 'center' },
  closeText: { color: C.ink, fontSize: 20, lineHeight: 22, fontFamily: FONT },
  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: C.fill, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  chipText: { color: C.ink, fontSize: 15, fontFamily: FONT },
  bubble: { maxWidth: '88%', borderRadius: 16, paddingHorizontal: 12, paddingVertical: 9 },
  me: { alignSelf: 'flex-end', backgroundColor: C.red, borderBottomRightRadius: 4 },
  bot: { alignSelf: 'flex-start', backgroundColor: C.white, borderBottomLeftRadius: 4 },
  err: { backgroundColor: C.warnb },
  msg: { color: C.ink, fontSize: 15, lineHeight: 21, fontFamily: FONT },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  input: { flex: 1, minHeight: 42, maxHeight: 110, color: C.ink, backgroundColor: C.white, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, fontFamily: FONT, outlineStyle: 'none' },
  send: { backgroundColor: C.red, borderRadius: 14, paddingHorizontal: 14, height: 42, justifyContent: 'center' },
  sendText: { color: C.onRed, fontWeight: '700', fontSize: 15, fontFamily: FONT },
  foot: { color: C.mut, fontSize: 11, textAlign: 'center', paddingHorizontal: 12, paddingVertical: 8, fontFamily: FONT }
});
