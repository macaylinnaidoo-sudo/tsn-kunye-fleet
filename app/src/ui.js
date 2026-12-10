import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { C, FONT, GLASS, SHADOW } from './lib';

export function Btn({ title, onPress, kind = 'primary', disabled, busy }) {
  const s = kind === 'primary' ? styles.pri : kind === 'danger' ? styles.danger : kind === 'ghost' ? styles.ghost : styles.sec;
  const t = kind === 'primary' || kind === 'danger' ? styles.priText : kind === 'ghost' ? styles.ghostText : styles.secText;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy}
      style={({ pressed }) => [styles.btn, s, (pressed || disabled) && { opacity: 0.7 }]}>
      {busy ? <ActivityIndicator color={kind === 'primary' || kind === 'danger' ? C.white : C.ink} /> : <Text style={t}>{title}</Text>}
    </Pressable>
  );
}

export function Card({ children, style }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function H({ children, style }) {
  return <Text style={[styles.h, style]}>{children}</Text>;
}

export function L({ children, style }) {
  return <Text style={[styles.l, style]}>{children}</Text>;
}

export function Field({ label, ...props }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.l}>{label}</Text>
      <TextInput placeholderTextColor="rgba(60, 60, 67, 0.3)" style={styles.input} {...props} />
    </View>
  );
}

export function Pill({ text, tone = 'ok' }) {
  const bg = { ok: C.okb, warn: C.warnb, bad: C.badb, mut: C.card }[tone];
  const fg = { ok: C.ok, warn: C.warn, bad: C.bad, mut: C.mut }[tone];
  return <Text style={[styles.pill, { backgroundColor: bg, color: fg }]}>{text}</Text>;
}

export function ErrorText({ text }) {
  if (!text) return null;
  return <Text style={{ color: C.bad, fontSize: 15 }}>{text}</Text>;
}

const styles = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  pri: { backgroundColor: C.red, ...SHADOW },
  danger: { backgroundColor: C.redDark },
  sec: { ...GLASS, borderWidth: StyleSheet.hairlineWidth, borderColor: C.line, ...SHADOW },
  ghost: { backgroundColor: 'transparent', minHeight: 44 },
  priText: { color: C.white, fontSize: 17, fontWeight: '600', fontFamily: FONT },
  secText: { color: C.ink, fontSize: 17, fontWeight: '600', fontFamily: FONT },
  ghostText: { color: C.red, fontSize: 17, fontWeight: '500', fontFamily: FONT },
  card: { backgroundColor: C.card, borderRadius: 24, padding: 18, gap: 8, ...SHADOW },
  h: { fontSize: 32, fontWeight: '700', color: C.ink, letterSpacing: -0.4, fontFamily: FONT },
  l: { fontSize: 15, color: C.mut, fontFamily: FONT },
  input: { minHeight: 50, borderRadius: 14, paddingHorizontal: 14, fontSize: 17, color: C.ink, backgroundColor: C.fill, fontFamily: FONT },
  pill: { fontSize: 13, fontWeight: '600', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', alignSelf: 'flex-start', fontFamily: FONT }
});
