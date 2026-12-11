import { forwardRef, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { C, FONT, GLASS, SHADOW, GLOW, CARD_GLASS, alpha } from './lib';

export function Btn({ title, onPress, kind = 'primary', disabled, busy }) {
  const s = kind === 'primary' ? styles.pri : kind === 'danger' ? styles.danger : kind === 'ghost' ? styles.ghost : styles.sec;
  const t = kind === 'primary' || kind === 'danger' ? styles.priText : kind === 'ghost' ? styles.ghostText : styles.secText;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy}
      style={({ pressed }) => [styles.btn, s, (pressed || disabled) && { opacity: 0.7 }]}>
      {busy ? <ActivityIndicator color={kind === 'primary' || kind === 'danger' ? C.onRed : C.ink} /> : <Text style={t}>{title}</Text>}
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

export const Field = forwardRef(function Field({ label, hint, style, ...props }, ref) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.l}>{label}</Text>
      <TextInput ref={ref} accessibilityLabel={label} placeholderTextColor={C.ph}
        {...props}
        onFocus={(e) => { setFocus(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocus(false); props.onBlur?.(e); }}
        style={[styles.input, focus && styles.inputFocus, style]} />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
});

// Password box with a Show / Hide button and a Caps Lock warning on computers.
export const PasswordField = forwardRef(function PasswordField({ label = 'Password', ...props }, ref) {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState(false);
  const [caps, setCaps] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'web' || !focus || typeof window === 'undefined') return;
    const check = (e) => { if (e.getModifierState) setCaps(e.getModifierState('CapsLock')); };
    window.addEventListener('keydown', check);
    window.addEventListener('keyup', check);
    return () => { window.removeEventListener('keydown', check); window.removeEventListener('keyup', check); };
  }, [focus]);
  return (
    <View>
      <View>
      <Field ref={ref} label={label} secureTextEntry={!show} autoCapitalize="none" autoCorrect={false} spellCheck={false}
        {...props} style={{ paddingRight: 84 }}
        onFocus={(e) => { setFocus(true); props.onFocus?.(e); }}
        onBlur={(e) => { setFocus(false); setCaps(false); props.onBlur?.(e); }} />
      <Pressable accessibilityRole="button" accessibilityLabel={show ? 'Hide password' : 'Show password'}
        onPress={() => setShow((v) => !v)} hitSlop={8} style={styles.eye}>
        <Text style={styles.eyeText}>{show ? 'Hide' : 'Show'}</Text>
      </Pressable>
      </View>
      {caps ? <Text style={[styles.hint, { color: C.warn, marginTop: 6 }]}>Caps Lock is on</Text> : null}
    </View>
  );
});

// Green tick or grey dot list, used for new-password rules.
export function Checklist({ items }) {
  return (
    <View style={{ gap: 4 }} accessibilityRole="list">
      {items.map(([text, ok]) => (
        <Text key={text} style={[styles.hint, { color: ok ? C.ok : C.mut }]}>{ok ? '✓' : '○'}  {text}</Text>
      ))}
    </View>
  );
}

// Green success box or neutral info box.
export function Notice({ text, tone = 'ok' }) {
  if (!text) return null;
  const fg = tone === 'ok' ? C.ok : tone === 'warn' ? C.warn : C.ink;
  const bg = tone === 'ok' ? C.okb : tone === 'warn' ? C.warnb : C.fill;
  return <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: fg, backgroundColor: bg }]}>{text}</Text>;
}

export function Pill({ text, tone = 'ok' }) {
  const bg = { ok: C.okb, warn: C.warnb, bad: C.badb, mut: C.card }[tone];
  const fg = { ok: C.ok, warn: C.warn, bad: C.bad, mut: C.mut }[tone];
  return <Text style={[styles.pill, { backgroundColor: bg, color: fg }]}>{text}</Text>;
}

export function ErrorText({ text }) {
  if (!text) return null;
  return <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" style={[styles.notice, { color: C.bad, backgroundColor: C.badb }]}>{text}</Text>;
}

// Big-number tile for dashboards. tone: 'red' | 'ok' | 'warn' | 'bad' | 'mut'.
export function Stat({ value, label, tone = 'mut', onPress }) {
  const fg = { red: C.red, ok: C.ok, warn: C.warn, bad: C.bad, mut: C.ink }[tone];
  const body = (
    <>
      <View pointerEvents="none" style={[styles.statBlob, { backgroundColor: tone === 'mut' ? '#8e8e93' : fg }, Platform.OS === 'web' && { filter: 'blur(26px)' }]} />
      <Text style={[styles.statNum, { color: fg }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </>
  );
  return (
    <Pressable accessibilityRole={onPress ? 'button' : undefined} onPress={onPress} disabled={!onPress}
      style={({ pressed }) => [styles.stat, pressed && { opacity: 0.8 }]}>
      {body}
    </Pressable>
  );
}

// Small red pill label above a heading, like the website's "SOLAR EPC · BESS" tag.
export function Eyebrow({ text }) {
  return (
    <View style={styles.eyebrow}>
      <View style={styles.dot} />
      <Text style={styles.eyebrowText}>{text}</Text>
    </View>
  );
}


// Tappable pill used for every choice in the app (who you are, which client, filters, plan).
// Selected: solid TSN red. Not selected: frosted glass capsule.
export function PillButton({ text, on, onPress, badge, sub, disabled }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: !!on, disabled: !!disabled }} accessibilityHint={sub}
      onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.pb, on ? styles.pbOn : styles.pbOff, (pressed || disabled) && { opacity: 0.75 }]}>
      <Text numberOfLines={1} style={[styles.pbText, { color: on ? C.onRed : C.ink }]}>{text}{badge ? `  ${badge}` : ''}</Text>
    </Pressable>
  );
}

// A row of pills; items are [key, label] or [key, label, badge].
export function Pills({ items, value, onChange, style }) {
  return (
    <View accessibilityRole="radiogroup" style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>
      {items.map(([k, label, badge]) => (
        <PillButton key={k} text={label} badge={badge} on={value === k} onPress={() => onChange(k)} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 22 },
  pri: { backgroundColor: C.red, ...GLOW },
  danger: { backgroundColor: C.redDark },
  sec: { ...CARD_GLASS, borderWidth: 1, borderColor: C.rim, ...SHADOW },
  ghost: { backgroundColor: 'transparent', minHeight: 44 },
  priText: { color: C.onRed, fontSize: 17, fontWeight: '700', fontFamily: FONT },
  secText: { color: C.ink, fontSize: 17, fontWeight: '600', fontFamily: FONT },
  ghostText: { color: C.redInk, fontSize: 17, fontWeight: '600', fontFamily: FONT },
  card: { ...CARD_GLASS, borderRadius: 24, padding: 18, gap: 8, borderWidth: 1, borderColor: C.rim, ...SHADOW },
  h: { fontSize: 34, fontWeight: '800', color: C.ink, letterSpacing: -0.6, fontFamily: FONT },
  l: { fontSize: 15, color: C.mut, fontFamily: FONT },
  input: { outlineStyle: 'none', minHeight: 52, borderRadius: 16, paddingHorizontal: 16, fontSize: 17, color: C.ink, backgroundColor: 'rgba(255, 255, 255, 0.72)', borderWidth: 1, borderColor: C.line, fontFamily: FONT },
  inputFocus: { borderColor: alpha(C.red, 0.6), backgroundColor: C.white },
  hint: { fontSize: 13, color: C.mut, fontFamily: FONT },
  eye: { position: 'absolute', right: 6, bottom: 6, height: 40, paddingHorizontal: 14, borderRadius: 12, justifyContent: 'center' },
  eyeText: { color: C.redInk, fontSize: 15, fontWeight: '700', fontFamily: FONT },
  notice: { fontSize: 15, lineHeight: 21, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, overflow: 'hidden', fontFamily: FONT },
  pill: { fontSize: 13, fontWeight: '700', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 999, overflow: 'hidden', alignSelf: 'flex-start', fontFamily: FONT },
  stat: { ...CARD_GLASS, flexGrow: 1, flexBasis: 150, minHeight: 112, borderRadius: 24, padding: 16, gap: 4, borderWidth: 1, borderColor: C.rim, overflow: 'hidden', ...SHADOW },
  statBlob: { position: 'absolute', top: -40, right: -30, width: 120, height: 120, borderRadius: 60, opacity: 0.22 },
  statNum: { fontSize: 38, fontWeight: '800', letterSpacing: -1, fontFamily: FONT, fontVariant: ['tabular-nums'] },
  statLabel: { fontSize: 14, fontWeight: '600', color: C.mut, fontFamily: FONT },
  pb: { minHeight: 46, paddingHorizontal: 18, borderRadius: 999, justifyContent: 'center', borderWidth: 1 },
  pbOn: { backgroundColor: C.red, borderColor: C.red, ...GLOW },
  pbOff: { ...CARD_GLASS, borderColor: C.rim, ...SHADOW },
  pbText: { fontSize: 16, fontWeight: '700', fontFamily: FONT },
  eyebrow: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: C.redSoft, borderWidth: 1, borderColor: alpha(C.red, 0.25) },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.red },
  eyebrowText: { color: C.redInk, fontSize: 12, fontWeight: '700', letterSpacing: 1.4, fontFamily: FONT }
});
