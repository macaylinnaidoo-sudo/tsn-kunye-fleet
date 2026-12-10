import { createElement, useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, Card, ErrorText, Field, L } from '../ui';

// Address search with OpenStreetMap (free, fine for pilot volumes).
function Place({ label, value, onChange }) {
  const [q, setQ] = useState(value?.name ?? '');
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  async function search() {
    if (q.trim().length < 3) return;
    setBusy(true);
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&countrycodes=za,bw,na,zw,mz,sz,ls,zm&limit=5&q=${encodeURIComponent(q.trim())}`);
      const j = await r.json();
      setHits(j.map((x) => ({ name: x.display_name.split(',').slice(0, 3).join(','), lat: +x.lat, lng: +x.lon })));
    } catch { setHits([]); } finally { setBusy(false); }
  }
  return (
    <View style={{ gap: 8 }}>
      <Field label={label} value={q} onChangeText={(t) => { setQ(t); onChange(null); }} onSubmitEditing={search} placeholder="Suburb, street or business" />
      {!value && <Btn title={busy ? 'Searching…' : 'Find address'} kind="secondary" onPress={search} />}
      {value && <Text style={{ color: C.ok, fontSize: 15 }}>Set: {value.name}</Text>}
      {!value && hits.map((h, i) => (
        <Pressable key={i} accessibilityRole="button" onPress={() => { onChange(h); setQ(h.name); setHits([]); }}
          style={{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line }}>
          <Text style={{ fontSize: 15, color: C.ink }}>{h.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function LoadForm({ mode, profile, onDone }) {
  const [companies, setCompanies] = useState([]);
  const [other, setOther] = useState(null);
  const [pickup, setPickup] = useState(null);
  const [drop, setDrop] = useState(null);
  const [goods, setGoods] = useState('');
  const [weight, setWeight] = useState('');
  const [po, setPo] = useState('');
  const [when, setWhen] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // A client books with a transporter; the control room or admin books for a client.
  const otherKind = mode === 'client' ? 'transporter' : 'client';
  useEffect(() => {
    supabase.from('companies').select('id, name, kind').eq('kind', otherKind).order('name').then(({ data }) => {
      setCompanies(data ?? []);
      if (data?.length === 1) setOther(data[0].id);
    });
  }, [otherKind]);

  async function save() {
    if (!pickup || !drop) return setErr('Set both the pickup and the drop-off address.');
    if (!other) return setErr(`Choose the ${otherKind}.`);
    let pickup_at = null;
    if (when.trim()) {
      const d = new Date(when.trim().replace(' ', 'T'));
      if (isNaN(d)) return setErr('Pick a valid pickup date and time.');
      pickup_at = d.toISOString();
    }
    setBusy(true);
    const row = {
      transporter_id: mode === 'client' ? other : (profile.role === 'admin' ? null : profile.company_id),
      client_id: mode === 'client' ? profile.company_id : other,
      goods: goods.trim(), weight_t: weight ? Number(weight) : null, po_number: po.trim() || null, notes: notes.trim() || null,
      pickup_name: pickup.name, pickup_lat: pickup.lat, pickup_lng: pickup.lng,
      drop_name: drop.name, drop_lat: drop.lat, drop_lng: drop.lng, pickup_at, status: 'requested'
    };
    if (!row.transporter_id) {
      const { data } = await supabase.from('companies').select('id').eq('kind', 'transporter').limit(1);
      row.transporter_id = data?.[0]?.id;
    }
    const { error } = await supabase.from('loads').insert(row);
    setBusy(false);
    if (error) return setErr('Could not save the load. ' + error.message);
    onDone();
  }

  return (
    <View style={{ gap: 14 }}>
      <Card>
        <L>{mode === 'client' ? 'Transporter' : 'Client'}</L>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {companies.map((c) => (
            <Pressable key={c.id} accessibilityRole="button" accessibilityState={{ selected: other === c.id }} onPress={() => setOther(c.id)}
              style={{ minHeight: 44, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: other === c.id ? C.red : C.line, backgroundColor: other === c.id ? C.redSoft : C.fill }}>
              <Text style={{ fontWeight: '700', color: other === c.id ? C.redInk : C.ink }}>{c.name}</Text>
            </Pressable>
          ))}
          {!companies.length && <L>No {otherKind} companies yet. An admin adds them.</L>}
        </View>
      </Card>
      <Place label="Pickup" value={pickup} onChange={setPickup} />
      <Place label="Drop-off" value={drop} onChange={setDrop} />
      <Field label="Goods" value={goods} onChangeText={setGoods} placeholder="Steel coils" />
      <Field label="Weight (tonnes)" value={weight} onChangeText={setWeight} keyboardType="decimal-pad" placeholder="28" />
      <Field label="PO number (optional)" value={po} onChangeText={setPo} />
      {Platform.OS === 'web' ? (
        <View style={{ gap: 6 }}>
          <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>Pickup time (optional)</Text>
          {createElement('input', { type: 'datetime-local', value: when.replace(' ', 'T'), onChange: (e) => setWhen(e.target.value), 'aria-label': 'Pickup time',
            style: { minHeight: 52, borderRadius: 16, border: `1px solid ${C.line}`, background: 'rgba(255,255,255,0.72)', padding: '0 16px', fontSize: 17, color: C.ink, fontFamily: FONT, outline: 'none', boxSizing: 'border-box', width: '100%' } })}
        </View>
      ) : (
        <Field label="Pickup time (optional)" value={when} onChangeText={setWhen} placeholder="2026-12-11 08:00" />
      )}
      <Field label="Notes for the driver (optional)" value={notes} onChangeText={setNotes} placeholder="Gate code, loading bay, PPE" />
      <ErrorText text={err} />
      <Btn title={mode === 'client' ? 'Book truck' : 'Create load'} onPress={save} busy={busy} />
    </View>
  );
}
