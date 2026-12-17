import { forwardRef, useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { C, FONT, GLASS, SHADOW, GLOW, CARD_GLASS, alpha } from './lib';
import { Icon, IconTile, isIcon } from './icons';
import { haptic } from './native';

const WEB = Platform.OS === 'web';
// Phone or computer: 'phone' (narrow, under 700 px), 'tablet', or 'desktop' (1024 px and wider).
// Screens use it to pick a layout: bottom tab bar and one column on phones, tabs across the top and
// two columns on computers.
export function useLayout() {
  const { width } = useWindowDimensions();
  const kind = width < 700 ? 'phone' : width < 1024 ? 'tablet' : 'desktop';
  return { kind, phone: kind === 'phone', desktop: kind === 'desktop', width };
}

// List that is one column on phones and two columns on wider screens.
export function Grid({ children, gap = 10 }) {
  const { phone } = useLayout();
  if (phone) return <View style={{ gap }}>{children}</View>;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
      {[].concat(children).flat().filter(Boolean).map((c, i) => <View key={c?.key ?? i} style={{ flexBasis: '48%', flexGrow: 1, minWidth: 300 }}>{c}</View>)}
    </View>
  );
}

// Pressed look shared by every tappable thing: a quick shrink, like a phone app, instead of a flash.
export const EASE = WEB ? { transitionProperty: 'transform, opacity, background-color', transitionDuration: '160ms', transitionTimingFunction: 'cubic-bezier(.2, .8, .2, 1)' } : {};
export const pressedStyle = (pressed, scale = 0.97) => (pressed ? { transform: [{ scale }], opacity: 0.88 } : null);

export function Btn({ title, onPress, kind = 'primary', disabled, busy }) {
  const s = kind === 'primary' ? styles.pri : kind === 'danger' ? styles.danger : kind === 'ghost' ? styles.ghost : styles.sec;
  const t = kind === 'primary' || kind === 'danger' ? styles.priText : kind === 'ghost' ? styles.ghostText : styles.secText;
  return (
    <Pressable accessibilityRole="button" onPress={(e) => { haptic(kind === 'danger' ? 'heavy' : 'light'); onPress?.(e); }} disabled={disabled || busy}
      style={({ pressed }) => [styles.btn, s, EASE, pressedStyle(pressed), disabled && { opacity: 0.55 }]}>
      {busy ? <ActivityIndicator color={kind === 'primary' || kind === 'danger' ? C.onRed : C.ink} /> : <Text style={t}>{title}</Text>}
    </Pressable>
  );
}

// iOS-style "‹ Back" link at the top left of a screen.
export function BackLink({ title = 'Back', onPress }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={() => { haptic(); onPress?.(); }} hitSlop={10}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', minHeight: 44, paddingRight: 12, gap: 2 }, EASE, pressed && { opacity: 0.5 }]}>
      <Text style={{ fontSize: 30, lineHeight: 32, color: C.redInk, fontWeight: '400', marginTop: -3, fontFamily: FONT }}>‹</Text>
      <Text style={{ fontSize: 17, color: C.redInk, fontWeight: '600', fontFamily: FONT }}>{title}</Text>
    </Pressable>
  );
}

// Drop-down section: a card with a title row that opens and closes, closed by default.
// summary is a short line shown under the title, so people know what is inside without opening it.
export function Section({ title, summary, icon, open: start = false, tone, children }) {
  const [open, setOpen] = useState(start);
  return (
    <View style={[styles.card, { padding: 0, gap: 0, overflow: 'hidden' }]}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={title} accessibilityHint={open ? 'Closes this section' : 'Opens this section'}
        onPress={() => { haptic(); setOpen((o) => !o); }}
        style={({ pressed }) => [styles.secHead, EASE, pressed && { backgroundColor: C.fill }]}>
        {isIcon(icon) ? <IconTile name={icon} tone={tone === 'bad' ? 'bad' : 'brand'} /> : icon ? <Text style={styles.secIcon}>{icon}</Text> : null}
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.secTitle, tone === 'bad' && { color: C.bad }]}>{title}</Text>
          {summary && !open ? <Text numberOfLines={1} style={styles.hint}>{summary}</Text> : null}
        </View>
        <Text style={[styles.secChev, EASE, open && { transform: [{ rotate: '90deg' }] }]}>›</Text>
      </Pressable>
      {open ? <View style={[styles.secBody, WEB && styles.secAnim]}>{children}</View> : null}
    </View>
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
        <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name={ok ? 'check' : 'circle'} size={16} color={ok ? C.ok : C.mut} weight={ok ? 2.4 : 1.8} />
          <Text style={[styles.hint, { color: ok ? C.ok : C.mut }]}>{text}</Text>
        </View>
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
      style={({ pressed }) => [styles.stat, EASE, pressedStyle(pressed, 0.96)]}>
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
      onPress={(e) => { haptic(); onPress?.(e); }} disabled={disabled}
      style={({ pressed }) => [styles.pb, on ? styles.pbOn : styles.pbOff, EASE, pressedStyle(pressed, 0.95), disabled && { opacity: 0.55 }]}>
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

// Grey shimmering placeholder shown while data loads, shaped like what is coming.
export function Skeleton({ width = '100%', height = 16, radius = 8, style }) {
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ width, height, borderRadius: radius, backgroundColor: 'rgba(118, 118, 128, 0.12)' },
        WEB && styles.shimmer, style]} />
  );
}

// Placeholder cards for a list that is still loading.
export function SkeletonList({ rows = 3 }) {
  return (
    <View style={{ gap: 10 }} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} style={[styles.card, { gap: 10 }]}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
            <Skeleton width="58%" height={18} />
            <Skeleton width={86} height={24} radius={12} />
          </View>
          <Skeleton width="82%" height={13} />
          <Skeleton width="46%" height={13} />
        </View>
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
  secHead: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64, paddingHorizontal: 18, paddingVertical: 12 },
  secIcon: { fontSize: 22, width: 30, textAlign: 'center' },
  secTitle: { fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT },
  secChev: { fontSize: 28, lineHeight: 30, color: C.redInk, fontWeight: '400', fontFamily: FONT },
  secBody: { paddingHorizontal: 18, paddingBottom: 18, paddingTop: 4, gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  secAnim: WEB ? { animationKeyframes: 'tsn-rise', animationDuration: '260ms', animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)' } : {},
  shimmer: WEB ? { backgroundImage: 'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.75) 50%, rgba(255,255,255,0) 100%)',
    backgroundSize: '320px 100%', backgroundRepeat: 'no-repeat', animationKeyframes: 'tsn-shimmer', animationDuration: '1.3s', animationIterationCount: 'infinite', animationTimingFunction: 'linear' } : {},
  eyebrowText: { color: C.redInk, fontSize: 12, fontWeight: '700', letterSpacing: 1.4, fontFamily: FONT }
});
