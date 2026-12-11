// Map with a draggable pin, so the booker can put the pin on the exact gate or loading bay.
import { useEffect, useRef } from 'react';
import { Text, View } from 'react-native';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { C, FONT } from '../lib';

const pinIcon = (color) => L.divIcon({
  className: '',
  html: `<div style="width:26px;height:26px;border-radius:13px 13px 13px 0;transform:rotate(-45deg);background:${color};border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35)"></div>`,
  iconSize: [26, 26], iconAnchor: [13, 26]
});

export default function MapPicker({ value, onMove, height = 220 }) {
  const box = useRef(null);
  const map = useRef(null);
  const pin = useRef(null);
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  useEffect(() => {
    if (!box.current || map.current) return undefined;
    map.current = L.map(box.current, { zoomControl: true, attributionControl: true, scrollWheelZoom: false })
      .setView([value.lat, value.lng], 17);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map.current);
    pin.current = L.marker([value.lat, value.lng], { draggable: true, icon: pinIcon(C.red), keyboard: true, title: 'Drag to the exact spot' }).addTo(map.current);
    pin.current.on('dragend', () => { const p = pin.current.getLatLng(); moveRef.current?.(p.lat, p.lng); });
    map.current.on('click', (e) => { pin.current.setLatLng(e.latlng); moveRef.current?.(e.latlng.lat, e.latlng.lng); });
    setTimeout(() => map.current?.invalidateSize(), 200);
    return () => { map.current?.remove(); map.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current || !pin.current) return;
    const cur = pin.current.getLatLng();
    if (Math.abs(cur.lat - value.lat) > 1e-7 || Math.abs(cur.lng - value.lng) > 1e-7) {
      pin.current.setLatLng([value.lat, value.lng]);
      map.current.setView([value.lat, value.lng], Math.max(map.current.getZoom(), 16));
    }
  }, [value.lat, value.lng]);

  return (
    <View style={{ gap: 6 }}>
      <View style={{ height, borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: C.line }}>
        <div ref={box} style={{ width: '100%', height: '100%' }} />
      </View>
      <Text style={{ fontSize: 14, color: C.mut, fontFamily: FONT }}>Drag the pin, or tap the map, to mark the exact gate or loading bay.</Text>
    </View>
  );
}
