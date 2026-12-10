// Web map: an OpenStreetMap embed centred on the trucks, plus a list with links.
import { Linking, Pressable, Text, View } from 'react-native';
import { C } from '../lib';

export default function FleetMap({ points, height = 360 }) {
  const valid = points.filter((p) => p.lat != null && p.lng != null);
  const lats = valid.map((p) => p.lat), lngs = valid.map((p) => p.lng);
  const pad = 0.6;
  const bbox = valid.length
    ? [Math.min(...lngs) - pad, Math.min(...lats) - pad, Math.max(...lngs) + pad, Math.max(...lats) + pad]
    : [16, -35, 33, -22];
  const marker = valid.length === 1 ? `&marker=${valid[0].lat},${valid[0].lng}` : '';
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox.join(',')}&layer=mapnik${marker}`;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ height, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: C.line }}>
        <iframe title="Map" src={src} style={{ border: 0, width: '100%', height: '100%' }} />
      </View>
      {valid.map((p) => (
        <Pressable key={p.key} accessibilityRole="link" onPress={() => Linking.openURL(`https://www.google.com/maps?q=${p.lat},${p.lng}`)}
          style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line }}>
          <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: p.color ?? C.red }} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{p.title}</Text>
            <Text style={{ fontSize: 14, color: C.mut }}>{p.subtitle}</Text>
          </View>
          <Text style={{ fontSize: 14, color: C.red, fontWeight: '700' }}>Open map</Text>
        </Pressable>
      ))}
      {!valid.length && <Text style={{ color: C.mut, fontSize: 15 }}>No trucks are sharing their location right now. Drivers share it while clocked in.</Text>}
    </View>
  );
}
