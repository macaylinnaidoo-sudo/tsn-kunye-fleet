import { useEffect, useState } from 'react';
import Portal from './Portal';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { supabase, C, timeOf, FONT, SHADOW, CARD_GLASS, GLASS, GLOW } from '../lib';
import Svg, { Circle, Path } from 'react-native-svg';
import { Pill, Pills, EASE, pressedStyle, useLayout } from '../ui';
import { go, haptic } from '../native';

export const STATUS = {
  requested: ['Waiting for a driver', 'warn'], assigned: ['Driver assigned', 'mut'], at_pickup: ['At pickup', 'warn'],
  in_transit: ['On the road', 'ok'], at_drop: ['At drop-off', 'warn'], delivered: ['Delivered, needs sign-off', 'ok'],
  approved: ['Approved', 'ok'], disputed: ['Disputed', 'bad'], cancelled: ['Cancelled', 'mut']
};

export function StatusPill({ status }) {
  const [t, tone] = STATUS[status] ?? [status, 'mut'];
  return <Pill text={t} tone={tone} />;
}

export function Tabs({ tabs, value, onChange, bottom }) {
  const { desktop } = useLayout();
  // Computers get the tabs across the top of the page; phones and tablets a bar at the bottom, like an app.
  if (bottom && desktop) return <TopTabs tabs={tabs} value={value} onChange={onChange} />;
  if (bottom) return <BottomTabs tabs={tabs} value={value} onChange={onChange} />;
  return <Pills items={tabs} value={value} onChange={onChange} />;
}

// Floating liquid-glass tab bar at the bottom of the screen, like iOS: an icon and a short name per tab.
// On the web it is portalled to <body>: the ScrollView it sits in has a transform, which would pin a fixed bar to the content instead of the screen.
function BottomTabs(props) {
  return <Portal><BottomBar {...props} /></Portal>;
}

const WEB = Platform.OS === 'web';
// Short names so up to six tabs fit on a phone.
const SHORT = { 'Control room': 'Control', Messages: 'Chats', 'New load': 'New', 'Book a truck': 'Book', Operations: 'Ops', Subscribers: 'Billing', Companies: 'Companies', Customers: 'Customers' };

function BottomBar({ tabs, value, onChange }) {
  const pick = (k) => {
    haptic();
    if (k === value) { scrollTop(); return; }
    go(() => onChange(k), 'tab');
  };
  return (
    <View nativeID="tsn-tabbar" accessibilityRole="tablist" pointerEvents="box-none"
      style={{ position: WEB ? 'fixed' : 'absolute', left: 0, right: 0, bottom: WEB ? 'max(10px, calc(env(safe-area-inset-bottom) - 6px))' : 16, zIndex: 15, alignItems: 'center', paddingHorizontal: 10 }}>
      <View style={{ ...GLASS, backgroundColor: 'rgba(255, 255, 255, 0.88)', ...SHADOW, flexDirection: 'row', padding: 4, borderRadius: 32, borderWidth: 1, borderColor: C.rim, maxWidth: 560, width: '100%' }}>
        {tabs.map(([k, label, badge]) => {
          const on = value === k;
          const tint = on ? C.onRed : C.ink;
          return (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={badge ? `${label}, ${badge}` : label}
              onPress={() => pick(k)}
              style={({ pressed }) => [{ flex: 1, minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', gap: 2, paddingTop: 4, paddingHorizontal: 2,
                backgroundColor: on ? C.red : 'transparent' }, on && GLOW, EASE, pressedStyle(pressed, 0.92)]}>
              <View>
                <TabIcon name={k} color={tint} on={on} />
                {badge ? (
                  <Text style={{ position: 'absolute', top: -5, left: 15, minWidth: 18, paddingHorizontal: 5, height: 18, lineHeight: 18, borderRadius: 9, overflow: 'hidden', textAlign: 'center',
                    fontSize: 11, fontWeight: '700', color: on ? C.redInk : C.onRed, backgroundColor: on ? C.white : C.red, fontFamily: FONT, borderWidth: 1.5, borderColor: on ? C.red : C.white }}>{badge}</Text>
                ) : null}
              </View>
              <Text numberOfLines={1} style={{ fontSize: tabs.length > 5 ? 10.5 : 11, fontWeight: on ? '700' : '500', color: tint, fontFamily: FONT, letterSpacing: -0.2 }}>{tabs.length > 4 ? (SHORT[label] ?? label) : label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

// Desktop: a glass strip of icon + name tabs at the top of the page.
function TopTabs({ tabs, value, onChange }) {
  return (
    <View accessibilityRole="tablist" style={{ ...GLASS, ...SHADOW, flexDirection: 'row', flexWrap: 'wrap', gap: 4, padding: 5, borderRadius: 999, borderWidth: 1, borderColor: C.rim, alignSelf: 'flex-start' }}>
      {tabs.map(([k, label, badge]) => {
        const on = value === k;
        return (
          <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={badge ? `${label}, ${badge}` : label}
            onPress={() => { if (k !== value) go(() => onChange(k), 'tab'); }}
            style={({ pressed, hovered }) => [{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 16, borderRadius: 999,
              backgroundColor: on ? C.red : hovered ? C.fill : 'transparent' }, EASE, pressedStyle(pressed, 0.96)]}>
            <TabIcon name={k} color={on ? C.onRed : C.ink} on={on} />
            <Text style={{ fontSize: 15, fontWeight: on ? '700' : '600', color: on ? C.onRed : C.ink, fontFamily: FONT }}>{label}</Text>
            {badge ? <Text style={{ minWidth: 20, paddingHorizontal: 6, height: 20, lineHeight: 20, borderRadius: 10, overflow: 'hidden', textAlign: 'center', fontSize: 12, fontWeight: '700',
              color: on ? C.redInk : C.onRed, backgroundColor: on ? C.white : C.red, fontFamily: FONT }}>{badge}</Text> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function scrollTop() {
  if (!WEB) return;
  const el = document.getElementById('tsn-scroll');
  el?.scrollTo?.({ top: 0, behavior: 'smooth' });
}

// Simple line icons for the tab bar (24 x 24).
const ICONS = {
  loads: ['M2.5 6.5h11v9.5h-11z', 'M13.5 10h4.2l3.3 3.4v2.6h-7.5z', 'C7 17.5 2', 'C17 17.5 2'],
  messages: ['M4 5.5h16v10.5H9.5L5 19.5V16H4z', 'M8 9.5h8M8 12.5h5'],
  map: ['M12 21s-6.5-5.7-6.5-11.2a6.5 6.5 0 0 1 13 0C18.5 15.3 12 21 12 21z', 'C12 9.8 2.4'],
  alerts: ['M6 16.5v-5.2a6 6 0 0 1 12 0v5.2l1.8 1.8H4.2z', 'M10 20.5a2.2 2.2 0 0 0 4 0'],
  new: ['C12 12 9', 'M12 8v8M8 12h8'],
  book: ['C12 12 9', 'M12 8v8M8 12h8'],
  customers: ['C9 8.5 3.2', 'M3 19.5c.8-3.3 3.2-5.2 6-5.2s5.2 1.9 6 5.2', 'C17 9.5 2.4', 'M17 14.4c2 .3 3.4 1.8 4 4.4'],
  fleet: ['M8.5 3.5h7v3h-7z', 'M6 5h12v16H6z', 'M9 11h6M9 15h4'],
  invoices: ['M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z', 'M9 8h6M9 11.5h6M9 15h3'],
  ops: ['M3 12.5h4l2.6-6.5 4.4 13 2.6-6.5H21'],
  figures: ['M4 20.5h16', 'M6.5 17V11', 'M11 17V6.5', 'M15.5 17v-4', 'M20 17V8.5'],
  reports: ['M6 3h8.5L19 7.5V21H6z', 'M14 3v5h5', 'M9 12.5h7M9 16h7'],
  team: ['C9 8.5 3.2', 'M3 19.5c.8-3.3 3.2-5.2 6-5.2s5.2 1.9 6 5.2', 'C17 9.5 2.4', 'M17 14.4c2 .3 3.4 1.8 4 4.4'],
  signups: ['C10 8 3.5', 'M3 20c1-3.6 3.7-5.6 7-5.6s6 2 7 5.6', 'M19.5 7.5v6M16.5 10.5h6'],
  subs: ['M3 6h18v12H3z', 'M3 10h18', 'M6.5 14.5h4'],
  users: ['C12 8 4', 'M4 21c1.2-4 4.3-6 8-6s6.8 2 8 6'],
  companies: ['M4 21V5.5l8-2.5v18', 'M12 21V9l8 2.5V21', 'M2.5 21h19', 'M7 8.5h2M7 12h2M7 15.5h2M15 14h2M15 17.5h2'],
  diesel: ['M4.5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16', 'M3 21h13', 'M7 7.5h5', 'M14.5 9h2l3 3v6a1.5 1.5 0 0 1-3 0v-3h-2'],
  activity: ['C12 12 9', 'M12 7v5l3.2 2']
};
function TabIcon({ name, color, on }) {
  const parts = ICONS[name] ?? ['C12 12 8'];
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={on ? 2.1 : 1.7} strokeLinecap="round" strokeLinejoin="round">
      {parts.map((d, i) => {
        if (d[0] === 'C') { const [cx, cy, r] = d.slice(1).trim().split(/\s+/).map(Number); return <Circle key={i} cx={cx} cy={cy} r={r} />; }
        return <Path key={i} d={d} />;
      })}
    </Svg>
  );
}

export function LoadRow({ load, onPress, extra }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => { haptic(); go(onPress, 'forward'); }}
      style={({ pressed }) => [{ ...CARD_GLASS, flexGrow: 1, borderRadius: 22, padding: 16, gap: 6, borderWidth: 1, borderColor: C.rim, ...SHADOW }, EASE, pressedStyle(pressed, 0.98)]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, flex: 1 }}>{load.pickup_name} to {load.drop_name}</Text>
        <StatusPill status={load.status} />
      </View>
      <Text style={{ fontSize: 15, color: C.mut }}>
        {[load.ref, load.customer?.name ?? load.client?.name, load.goods, load.weight_t ? `${load.weight_t} t` : null, load.pickup_at ? timeOf(load.pickup_at) : null,
          load.driver?.full_name ? `Driver: ${load.driver.full_name}` : null].filter(Boolean).join(' · ')}
      </Text>
      {extra}
    </Pressable>
  );
}

// Shows a private photo through a short-lived signed link.
export function Photo({ path, size = 96 }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let on = true;
    supabase.storage.from('photos').createSignedUrl(path, 3600).then(({ data }) => on && setUrl(data?.signedUrl ?? null));
    return () => { on = false; };
  }, [path]);
  if (!url) return <View style={{ width: size, height: size, borderRadius: 12, backgroundColor: C.fill }} />;
  return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: 12, backgroundColor: C.fill }} accessibilityLabel="Photo" />;
}

export function ago(iso) {
  if (!iso) return 'never';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`;
}
