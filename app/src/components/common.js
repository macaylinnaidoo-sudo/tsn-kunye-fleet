import { useEffect, useState } from 'react';
import Portal from './Portal';
import { Image, Platform, Pressable, Text, View } from 'react-native';
import { supabase, C, timeOf, FONT, SHADOW, CARD_GLASS, GLASS } from '../lib';
import { Pill } from '../ui';

export const STATUS = {
  requested: ['Waiting for a driver', 'warn'], assigned: ['Driver assigned', 'mut'], at_pickup: ['At pickup', 'warn'],
  in_transit: ['On the road', 'ok'], at_drop: ['At drop-off', 'warn'], delivered: ['Delivered, POD in', 'ok'],
  approved: ['Approved', 'ok'], disputed: ['Disputed', 'bad'], cancelled: ['Cancelled', 'mut']
};

export function StatusPill({ status }) {
  const [t, tone] = STATUS[status] ?? [status, 'mut'];
  return <Pill text={t} tone={tone} />;
}

export function Tabs({ tabs, value, onChange, bottom }) {
  if (bottom) return <BottomTabs tabs={tabs} value={value} onChange={onChange} />;
  // iOS segmented control: grey capsule track, white selected segment.
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 3, borderRadius: 999, backgroundColor: C.fill, alignSelf: 'flex-start' }}>
      {tabs.map(([k, label, badge]) => (
        <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: value === k }} onPress={() => onChange(k)}
          style={[{ minHeight: 38, paddingHorizontal: 13, borderRadius: 999, justifyContent: 'center',
            backgroundColor: value === k ? C.seg : 'transparent' }]}>
          <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: value === k ? '600' : '500', color: C.ink, fontFamily: FONT }}>{label}{badge ? `  ${badge}` : ''}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// Floating liquid-glass tab bar at the bottom of the screen, like iOS. One per screen.
// On the web it is portalled to <body>: the ScrollView it sits in has a transform, which would pin a fixed bar to the content instead of the screen.
function BottomTabs(props) {
  return <Portal><BottomBar {...props} /></Portal>;
}

function BottomBar({ tabs, value, onChange }) {
  return (
    <View accessibilityRole="tablist" style={{ position: Platform.OS === 'web' ? 'fixed' : 'absolute', left: 0, right: 0, bottom: 16, zIndex: 15, alignItems: 'center', paddingHorizontal: 12 }}
      pointerEvents="box-none">
      <View style={{ ...GLASS, ...SHADOW, flexDirection: 'row', gap: 2, padding: 5, borderRadius: 999, borderWidth: 1, borderColor: C.rim, maxWidth: 560, width: '100%' }}>
        {tabs.map(([k, label, badge]) => {
          const on = value === k;
          return (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={badge ? `${label}, ${badge}` : label}
              onPress={() => onChange(k)}
              style={({ pressed }) => [{ flex: 1, minHeight: 48, borderRadius: 999, alignItems: 'center', justifyContent: 'center', paddingHorizontal: tabs.length > 5 ? 2 : 6,
                backgroundColor: on ? C.redSoft : 'transparent' }, pressed && { opacity: 0.7 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text numberOfLines={1} style={{ fontSize: tabs.length > 5 ? 12 : 14, fontWeight: on ? '700' : '500', color: on ? C.redInk : C.ink, fontFamily: FONT }}>{label}</Text>
                {badge ? (
                  <Text style={{ minWidth: 20, paddingHorizontal: 6, height: 20, lineHeight: 20, borderRadius: 10, overflow: 'hidden', textAlign: 'center',
                    fontSize: 12, fontWeight: '700', color: C.onRed, backgroundColor: C.red, fontFamily: FONT }}>{badge}</Text>
                ) : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function LoadRow({ load, onPress, extra }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress}
      style={{ ...CARD_GLASS, borderRadius: 22, padding: 16, gap: 6, borderWidth: 1, borderColor: C.rim, ...SHADOW }}>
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
