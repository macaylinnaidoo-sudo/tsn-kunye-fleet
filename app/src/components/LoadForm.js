import { createElement, useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, notify, inviteCustomer } from '../lib';
import { Btn, Card, ErrorText, Field, L, PillButton, Pills } from '../ui';
import { ADD_WAYS } from './Customers';
import MapPicker from './MapPicker';
import { rand } from './RateCards';

// Address search with OpenStreetMap (free, fine for pilot volumes). The booker must pick a real result,
// then can drag the pin to the exact gate, so drivers navigate to the right spot in Google Maps or Waze.
const GEO = 'https://nominatim.openstreetmap.org';
function fullAddress(a, fallback) {
  if (!a) return fallback;
  const street = [a.house_number, a.road].filter(Boolean).join(' ');
  const place = a.amenity || a.building || a.shop || a.office || a.industrial || a.commercial || '';
  const area = a.suburb || a.neighbourhood || a.industrial_area || a.quarter || '';
  const town = a.city || a.town || a.village || a.municipality || '';
  const parts = [place, street, area, town, a.postcode].filter(Boolean);
  return parts.length >= 2 ? [...new Set(parts)].join(', ') : fallback;
}

function Place({ label, value, onChange }) {
  const [q, setQ] = useState(value?.name ?? '');
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function search() {
    if (q.trim().length < 3) return setMsg('Type at least 3 letters: street and number, business name or suburb.');
    setBusy(true); setMsg('');
    try {
      const r = await fetch(`${GEO}/search?format=jsonv2&addressdetails=1&countrycodes=za,bw,na,zw,mz,sz,ls,zm&limit=6&q=${encodeURIComponent(q.trim())}`);
      const j = await r.json();
      const list = j.map((x) => ({ name: fullAddress(x.address, x.display_name.split(',').slice(0, 4).join(',')), lat: +x.lat, lng: +x.lon }));
      setHits(list);
      if (!list.length) setMsg('No match. Try the street and number with the suburb, for example "12 Engineering Close, Kya Sand".');
    } catch { setHits([]); setMsg('Address search is not reachable. Check your signal and try again.'); } finally { setBusy(false); }
  }
  async function moved(lat, lng) {
    onChange({ ...value, lat, lng, pinned: true });
    try {
      const r = await fetch(`${GEO}/reverse?format=jsonv2&addressdetails=1&zoom=18&lat=${lat}&lon=${lng}`);
      const j = await r.json();
      const name = fullAddress(j.address, value.name);
      onChange({ name, lat, lng, pinned: true });
      setQ(name);
    } catch { /* keep the old name, the pin is what counts */ }
  }
  return (
    <View style={{ gap: 8 }}>
      <Field label={label} value={q} onChangeText={(t) => { setQ(t); if (value) onChange(null); }} onSubmitEditing={search}
        placeholder="Street and number, business or suburb" returnKeyType="search" />
      {!value && <Btn title={busy ? 'Searching…' : 'Find address'} kind="secondary" onPress={search} />}
      {!value && msg ? <Text style={{ color: C.mut, fontSize: 15 }}>{msg}</Text> : null}
      {!value && hits.map((h, i) => (
        <Pressable key={i} accessibilityRole="button" onPress={() => { onChange(h); setQ(h.name); setHits([]); }}
          style={{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: C.line, backgroundColor: 'rgba(255,255,255,0.6)' }}>
          <Text style={{ fontSize: 15, color: C.ink }}>{h.name}</Text>
        </Pressable>
      ))}
      {value && (
        <>
          <Text style={{ color: C.ok, fontSize: 15, fontWeight: '600' }}>{value.pinned ? 'Pin moved: ' : 'Address set: '}{value.name}</Text>
          <MapPicker value={value} onMove={moved} />
        </>
      )}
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
  const [km, setKm] = useState(null);
  const [quote, setQuote] = useState(null);   // { price, rate_note } or {} when no rate is set
  const [agreed, setAgreed] = useState('');
  // Control room only: its own customers, who are not on the platform.
  const own = mode !== 'client' && ['dispatcher', 'manager'].includes(profile.role);
  const [customers, setCustomers] = useState([]);
  const [customer, setCustomer] = useState(null);       // id of an own customer
  const [newCust, setNewCust] = useState(null);         // { name, contact_name, phone, email } while adding one
  const billTo = other || customer || (newCust?.name?.trim() ? 'new' : null);

  // Road distance (free OSRM router; falls back to 1.3x the straight line), then the transporter's price.
  useEffect(() => {
    setKm(null); setQuote(null);
    if (!pickup || !drop) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      let d = null;
      try {
        const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${pickup.lng},${pickup.lat};${drop.lng},${drop.lat}?overview=false`);
        const j = await r.json();
        d = j.routes?.[0]?.distance ? Math.round(j.routes[0].distance / 100) / 10 : null;
      } catch { d = null; }
      if (d == null) {
        const R = 6371, rad = (x) => (x * Math.PI) / 180;
        const a = Math.sin(rad(drop.lat - pickup.lat) / 2) ** 2 + Math.cos(rad(pickup.lat)) * Math.cos(rad(drop.lat)) * Math.sin(rad(drop.lng - pickup.lng) / 2) ** 2;
        d = Math.round(R * 2 * Math.asin(Math.sqrt(a)) * 1.3 * 10) / 10;
      }
      if (live) setKm(d);
    }, 400);
    return () => { live = false; clearTimeout(t); };
  }, [pickup?.lat, pickup?.lng, drop?.lat, drop?.lng]);

  useEffect(() => {
    setQuote(null);
    if (km == null || !billTo) return undefined;
    let live = true;
    const transporter = mode === 'client' ? other : profile.company_id;
    const client = mode === 'client' ? profile.company_id : (other || customers.find((c) => c.id === customer)?.client_company_id || null);
    if (!transporter) { setQuote({}); return undefined; }
    supabase.rpc('quote_price', { p_transporter: transporter, p_client: client, p_km: km, p_tonnes: weight ? Number(weight) || 0 : 0 })
      .then(({ data }) => live && setQuote(data?.[0] ?? {}));
    return () => { live = false; };
  }, [km, other, customer, billTo, weight, mode]);

  // A client books with a transporter; the control room or admin books for a client.
  const otherKind = mode === 'client' ? 'transporter' : 'client';
  useEffect(() => {
    supabase.from('companies').select('id, name, kind').eq('kind', otherKind).order('name').then(({ data }) => {
      setCompanies(data ?? []);
      if (data?.length === 1 && !own) setOther(data[0].id);
    });
    if (own) {
      supabase.from('customers').select('id, name, client_company_id').eq('transporter_id', profile.company_id).eq('archived', false).order('name')
        .then(({ data }) => { setCustomers(data ?? []); if (!data?.length) setNewCust({ ...NEW_CUST }); });
    }
  }, [otherKind, own, profile.company_id]);

  function choose(kind, id) {
    setNewCust(null);
    if (kind === 'client') { setOther(id); setCustomer(null); } else { setCustomer(id); setOther(null); }
  }

  async function save() {
    if (!pickup || !drop) return setErr('Set both the pickup and the drop-off address.');
    if (!billTo) return setErr(own ? 'Choose the customer, or add a new one.' : `Choose the ${otherKind}.`);
    let pickup_at = null;
    if (when.trim()) {
      const d = new Date(when.trim().replace(' ', 'T'));
      if (isNaN(d)) return setErr('Pick a valid pickup date and time.');
      pickup_at = d.toISOString();
    }
    setBusy(true);
    let customer_id = customer;
    let invited = '';
    if (own && !other && !customer && newCust) {
      if (newCust.way === 'form' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((newCust.email ?? '').trim())) { setBusy(false); return setErr('Enter the customer\'s email so we can send them the form.'); }
      const { way, ...fields } = newCust;
      const c = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, (v ?? '').trim() || null]));
      const { data, error } = await supabase.from('customers').insert({ transporter_id: profile.company_id, ...c }).select('id, name').single();
      if (error) { setBusy(false); return setErr('Could not save the customer. ' + error.message); }
      customer_id = data.id;
      setCustomers((l) => [...l, data].sort((a, b) => a.name.localeCompare(b.name)));
      setCustomer(data.id); setNewCust(null);
      if (way === 'form') {
        try { await inviteCustomer(data.id, c.email); invited = c.email; } catch (e) { invited = `not sent (${e.message}). Send it again under Customers.`; }
      }
    }
    const row = {
      transporter_id: mode === 'client' ? other : (profile.role === 'admin' ? null : profile.company_id),
      client_id: mode === 'client' ? profile.company_id : (other || null),
      customer_id: own ? customer_id : null,
      goods: goods.trim(), weight_t: weight ? Number(weight) : null, po_number: po.trim() || null, notes: notes.trim() || null,
      pickup_name: pickup.name, pickup_lat: pickup.lat, pickup_lng: pickup.lng,
      drop_name: drop.name, drop_lat: drop.lat, drop_lng: drop.lng, pickup_at, status: 'requested', distance_km: km
    };
    if (mode !== 'client' && agreed.trim()) {
      const p = Number(agreed.replace(/\s/g, '').replace(',', '.'));
      if (isNaN(p) || p <= 0) { setBusy(false); return setErr('Type the agreed price as a number, like 12500.'); }
      row.quoted_price = p; row.price_note = 'Agreed price';
    }
    if (!row.transporter_id) {
      const { data } = await supabase.from('companies').select('id').eq('kind', 'transporter').limit(1);
      row.transporter_id = data?.[0]?.id;
    }
    const { error } = await supabase.from('loads').insert(row);
    setBusy(false);
    if (error) return setErr('Could not save the load. ' + error.message);
    if (invited) notify('Load saved', invited.includes('@') ? `Onboarding form sent to ${invited}. You get an alert when they finish it.` : `Onboarding form ${invited}`);
    onDone();
  }

  return (
    <View style={{ gap: 14 }}>
      <Card>
        <L>{mode === 'client' ? 'Transporter' : own ? 'Customer' : 'Client'}</L>
        {own && (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {customers.map((c) => <Chip key={c.id} on={customer === c.id} text={c.name} onPress={() => choose('customer', c.id)} />)}
              <Chip on={!!newCust} text="+ Add own customer" onPress={() => { setOther(null); setCustomer(null); setNewCust({ ...NEW_CUST }); }} />
            </View>
            {newCust && (
              <View style={{ gap: 10 }}>
                <Pills items={ADD_WAYS} value={newCust.way} onChange={(w) => setNewCust((x) => ({ ...x, way: w }))} />
                {newCust.way === 'form' && <Text style={{ fontSize: 14, color: C.mut, fontFamily: FONT }}>We save the load now and email them a short form. Once they fill it in they get a free client account, see this load live and approve the delivery. You get an alert when they finish.</Text>}
                <Field label="Customer name" value={newCust.name} onChangeText={(v) => setNewCust((x) => ({ ...x, name: v }))} placeholder="Highveld Grain Co-op" />
                <Field label="Contact person (optional)" value={newCust.contact_name} onChangeText={(v) => setNewCust((x) => ({ ...x, contact_name: v }))} />
                {newCust.way === 'self' && <Field label="Phone (optional)" value={newCust.phone} onChangeText={(v) => setNewCust((x) => ({ ...x, phone: v }))} keyboardType="phone-pad" />}
                <Field label={newCust.way === 'form' ? 'Their email (the form goes here)' : 'Email (optional)'} value={newCust.email} onChangeText={(v) => setNewCust((x) => ({ ...x, email: v }))} autoCapitalize="none" keyboardType="email-address" />
              </View>
            )}
          </>
        )}
        {own && companies.some((c) => !CUSTOMER_LINKED(customers, c.id)) && <Text style={{ fontSize: 14, color: C.mut, fontFamily: FONT }}>Other clients on the app you have worked with</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {companies.filter((c) => !own || !CUSTOMER_LINKED(customers, c.id)).map((c) => <Chip key={c.id} on={other === c.id} text={c.name} onPress={() => choose('client', c.id)} />)}
          {!companies.length && !own && <L>{mode === 'client' ? 'No transporters are taking bookings yet.' : 'No client companies yet. An admin adds them.'}</L>}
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
      {km != null && (
        <View style={{ gap: 4, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: C.rim, backgroundColor: 'rgba(255,255,255,0.6)' }}>
          <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>About {km.toLocaleString('en-ZA')} km by road</Text>
          {quote == null ? <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>Working out the price…</Text>
            : quote.price != null ? (
              <>
                <Text style={{ fontSize: 24, fontWeight: '800', color: C.ink, fontFamily: FONT }}>{rand(quote.price)} <Text style={{ fontSize: 15, fontWeight: '500', color: C.mut }}>excl. VAT</Text></Text>
                <Text style={{ fontSize: 14, color: C.mut, fontFamily: FONT }}>Estimate from the {quote.rate_note === 'Your agreed rate' ? 'agreed rate for this client' : "transporter's standard rate"}. Waiting time and extras are charged separately.</Text>
              </>
            ) : <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>{mode === 'client' ? 'This transporter has not loaded rates yet. They will confirm the price.' : 'No rate card yet. Add one under Account, Rates, or type an agreed price below.'}</Text>}
        </View>
      )}
      {mode !== 'client' && <Field label="Agreed price, excl. VAT (optional)" value={agreed} onChangeText={setAgreed} keyboardType="decimal-pad" placeholder="Leave empty to use the rate card" />}
      <ErrorText text={err} />
      <Btn title={mode === 'client' ? 'Book truck' : 'Create load'} onPress={save} busy={busy} />
    </View>
  );
}

const NEW_CUST = { name: '', contact_name: '', phone: '', email: '', way: 'self' };
const CUSTOMER_LINKED = (customers, companyId) => customers.some((c) => c.client_company_id === companyId);

function Chip({ on, text, onPress }) {
  return <PillButton on={on} text={text} onPress={onPress} />;
}
