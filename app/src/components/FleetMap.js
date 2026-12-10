// Native map (Apple Maps on iPhone). The web version is in FleetMap.web.js.
import MapView, { Marker } from 'react-native-maps';
import { View } from 'react-native';
import { C } from '../lib';

export default function FleetMap({ points, height = 360 }) {
  const valid = points.filter((p) => p.lat != null && p.lng != null);
  const lat = valid.length ? valid.reduce((a, p) => a + p.lat, 0) / valid.length : -26.2;
  const lng = valid.length ? valid.reduce((a, p) => a + p.lng, 0) / valid.length : 28.04;
  const spread = valid.length > 1
    ? Math.max(0.5, Math.max(...valid.map((p) => p.lat)) - Math.min(...valid.map((p) => p.lat)), Math.max(...valid.map((p) => p.lng)) - Math.min(...valid.map((p) => p.lng))) * 1.4
    : 4;
  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: C.line }}>
      <MapView style={{ flex: 1 }} initialRegion={{ latitude: lat, longitude: lng, latitudeDelta: spread, longitudeDelta: spread }}>
        {valid.map((p) => (
          <Marker key={p.key} coordinate={{ latitude: p.lat, longitude: p.lng }} title={p.title} description={p.subtitle} pinColor={p.color ?? C.red} />
        ))}
      </MapView>
    </View>
  );
}
