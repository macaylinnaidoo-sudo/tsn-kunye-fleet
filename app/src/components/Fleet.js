// Fleet: a transporter's drivers, trucks and trailers, what each costs to run, and their documents.
// Used in the control room (Fleet tab) and by admins under Companies.
import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, toE164, isValidPhone } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice, Pill } from '../ui';
import Documents, { DRIVER_DOCS, TRUCK_DOCS, docState } from './Documents';
import { rand } from './RateCards';
import Maintenance, { stateLabel, stateTone } from './Maintenance';
import FuelLog from './FuelLog';
import Incidents from './Incidents';

const num = (s) => (s == null || String(s).trim() === '' ? null : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const str = (v) => (v == null ? '' : String(v));
const REQUIRED_DRIVER = ['drivers_licence', 'prdp', 'id_document'];
const REQUIRED_TRUCK = ['licence_disc', 'registration_certificate', 'operator_card'];

function Choice({ items, value, onChange }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {items.map(([k, label]) => (
        <Pressable key={k} accessibilityRole="button" accessibilityState={{ selected: value === k }} onPress={() => onChange(k)}
          style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: value === k ? C.red : C.line, backgroundColor: value === k ? C.redSoft : C.fill }}>
          <Text style={{ fontWeight: '600', color: value === k ? C.redInk : C.ink }}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const Row = ({ children }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{children}</View>;
const Cell = ({ children }) => <View style={{ flexGrow: 1, flexBasis: 150 }}>{children}</View>;
const Title = ({ children }) => <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{children}</Text>;

// Editable file (driver_details or truck_details). fields: [column, label, kind ('num' | 'int' | 'date' | 'text'), placeholder]
function FileEditor({ table, keyCol, keyVal, companyId, row, fields, onSaved, keepIfEmpty = [] }) {
  const [v, setV] = useState({});
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setV(Object.fromEntries(fields.map(([k]) => [k, str(row?.[k])]))); }, [row]); // eslint-disable-line react-hooks/exhaustive-deps
  const from = row?.filled_from_docs ?? {};

  async function save() {
    setErr(''); setOk('');
    const rec = { [keyCol]: keyVal, company_id: companyId, updated_at: new Date().toISOString() };
    for (const [k, label, kind] of fields) {
      const raw = (v[k] ?? '').trim();
      if (kind === 'num' || kind === 'int') {
        const n = num(raw);
        if (n != null && (isNaN(n) || n < 0)) return setErr(`${label}: use a number, like 28.50.`);
        if (n == null && keepIfEmpty.includes(k)) continue;
        rec[k] = n == null ? null : kind === 'int' ? Math.round(n) : n;
      } else if (kind === 'date') {
        if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return setErr(`${label}: use the format 2027-03-31.`);
        rec[k] = raw || null;
      } else rec[k] = raw || null;
    }
    setBusy(true);
    const { data, error } = await supabase.from(table).upsert(rec).select().single();
    setBusy(false);
    if (error) return setErr('Could not save. ' + error.message);
    setOk('Saved.'); onSaved?.(data);
  }

  return (
    <View style={{ gap: 10 }}>
      <Row>
        {fields.map(([k, label, kind, ph]) => (
          <Cell key={k}>
            <Field label={label} value={v[k] ?? ''} onChangeText={(t) => setV((x) => ({ ...x, [k]: t }))} placeholder={ph}
              keyboardType={kind === 'num' || kind === 'int' ? 'decimal-pad' : 'default'} autoCapitalize={kind === 'text' ? 'characters' : 'none'}
              hint={from[k] ? 'Filled from document' : undefined} />
          </Cell>
        ))}
      </Row>
      <ErrorText text={err} />
      <Notice text={ok} />
      <Btn title="Save" onPress={save} busy={busy} />
    </View>
  );
}

// ---------- Costing defaults ----------
function CostSettings({ companyId }) {
  const [row, setRow] = useState(null);
  const [zone, setZone] = useState('inland');
  const [diesel, setDiesel] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(async () => {
    const [{ data: s }, { data: p }] = await Promise.all([
      supabase.from('cost_settings').select('*').eq('company_id', companyId).maybeSingle(),
      supabase.rpc('diesel_price', { p_company: companyId })
    ]);
    setRow(s); setZone(s?.fuel_zone ?? 'inland'); setDiesel(p?.[0] ?? null); setLoaded(true);
  }, [companyId]);
  useEffect(() => { load(); }, [load]);
  if (!loaded) return <L>Loading costs…</L>;

  async function saveZone(z) {
    setZone(z);
    await supabase.from('cost_settings').upsert({ company_id: companyId, fuel_zone: z, updated_at: new Date().toISOString() });
    load();
  }
  return (
    <Card style={{ gap: 12 }}>
      <Title>Running costs</Title>
      <L>Used to work out what each load costs you and your margin. Drivers and trucks can have their own figures below; these are the defaults.</L>
      <L>Diesel price area</L>
      <Choice items={[['inland', 'Inland (Gauteng)'], ['coastal', 'Coast']]} value={zone} onChange={saveZone} />
      {diesel ? <Pill text={`${diesel.label}: ${rand(diesel.price)} per litre`} tone="mut" /> : <Pill text="No diesel price on file yet" tone="warn" />}
      <FileEditor table="cost_settings" keyCol="company_id" keyVal={companyId} companyId={companyId} row={row} onSaved={load}
        keepIfEmpty={['default_l_per_100km', 'default_maint_per_km', 'default_driver_per_day', 'km_per_driver_day', 'empty_return_pct']}
        fields={[
          ['diesel_price_override', 'Your own diesel price (R/litre, optional)', 'num', 'e.g. fuel card price'],
          ['default_l_per_100km', 'Fuel use (litres per 100 km)', 'num', '38'],
          ['default_maint_per_km', 'Maintenance and tyres (R per km)', 'num', '2.50'],
          ['default_driver_per_day', 'Driver cost per day (R)', 'num', '900'],
          ['km_per_driver_day', 'Km a driver covers in a day', 'int', '600'],
          ['empty_return_pct', 'Trips that come back empty (%)', 'int', '0 to 100']
        ]} />
    </Card>
  );
}

// ---------- Drivers ----------
function DriverCard({ d, companyId, isAdmin, docs }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const loadFile = useCallback(async () => {
    const { data } = await supabase.from('driver_details').select('*').eq('driver_id', d.id).maybeSingle();
    setFile(data);
  }, [d.id]);
  useEffect(() => { if (open) loadFile(); }, [open, loadFile]);
  const ok = (t) => docState(docs.find((x) => x.driver_id === d.id && x.doc_type === t)).tone === 'ok';
  // A foreign driver's passport stands in for the SA ID.
  const attention = REQUIRED_DRIVER.filter((t) => !ok(t) && !(t === 'id_document' && ok('passport'))).length;

  return (
    <Card style={{ gap: 10 }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 160 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{d.full_name || 'Driver'}</Text>
          {d.phone ? <L>{d.phone}</L> : null}
        </View>
        <Pill text={attention ? `${attention} document${attention > 1 ? 's' : ''} to sort out` : 'Documents in order'} tone={attention ? 'warn' : 'ok'} />
        <Text style={{ color: C.redInk, fontWeight: '600' }}>{open ? 'Close' : 'Open'}</Text>
      </Pressable>
      {open && (
        <View style={{ gap: 14 }}>
          <L>Pay (used for trip costing)</L>
          <FileEditor table="driver_details" keyCol="driver_id" keyVal={d.id} companyId={companyId} row={file} onSaved={setFile}
            fields={[['pay_per_day', 'Pay per day on the road (R)', 'num', '900'], ['pay_per_km', 'Pay per km (R, optional)', 'num', '0']]} />
          <L>Documents. Each photo is checked automatically: right document, readable, in date and this driver's.</L>
          <Documents companyId={companyId} owner={{ driver_id: d.id }} types={DRIVER_DOCS} isAdmin={isAdmin} onFilled={loadFile} />
          <DriverLogin d={d} />
          <L>Driver details (filled in from accepted documents, you can correct them)</L>
          <FileEditor table="driver_details" keyCol="driver_id" keyVal={d.id} companyId={companyId} row={file} onSaved={setFile}
            fields={[
              ['id_number', 'ID number', 'text'], ['date_of_birth', 'Date of birth', 'date', 'YYYY-MM-DD'],
              ['licence_number', 'Licence number', 'text'], ['licence_codes', 'Licence codes', 'text', 'EC'],
              ['licence_expiry', 'Licence expiry', 'date', 'YYYY-MM-DD'], ['prdp_categories', 'PrDP categories', 'text', 'G'],
              ['prdp_expiry', 'PrDP expiry', 'date', 'YYYY-MM-DD'], ['passport_number', 'Passport number', 'text'],
              ['passport_expiry', 'Passport expiry', 'date', 'YYYY-MM-DD']
            ]} />
        </View>
      )}
    </Card>
  );
}

// Reset a driver's password from the control room. The admin-users function only lets a control room
// reset drivers in its own company; admins can reset any driver. The new password is shown once.
function DriverLogin({ d }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [issued, setIssued] = useState(null);

  async function reset() {
    setErr(''); setBusy(true);
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'reset', id: d.id } });
    setBusy(false); setAsking(false);
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error ?? msg; } catch {}
      return setErr(msg);
    }
    setIssued(data.password);
  }

  return (
    <View style={{ gap: 10 }}>
      <L>Login</L>
      {issued ? (
        <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>New password for {d.full_name || 'this driver'}</Text>
          {d.phone ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Cell number: {d.phone}</Text> : null}
          <Text style={{ fontSize: 16, color: C.ok }} selectable>Temporary password: {issued}</Text>
          <Text style={{ fontSize: 14, color: C.ok }}>Shown once. Send it to the driver yourself, privately. They can change it under Account once they are signed in.</Text>
          <Btn title="Done" kind="secondary" onPress={() => setIssued(null)} />
        </Card>
      ) : asking ? (
        <Card style={{ gap: 10 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>Give {d.full_name || 'this driver'} a new password?</Text>
          <L>Their old password stops working straight away. You get a new temporary password to pass on.</L>
          <Btn title="Yes, reset password" onPress={reset} busy={busy} />
          <Btn title="Cancel" kind="ghost" onPress={() => setAsking(false)} />
        </Card>
      ) : (
        <>
          <L>Driver forgot their password? Give them a new one here.</L>
          <Btn title="Reset password" kind="secondary" onPress={() => { setErr(''); setAsking(true); }} />
        </>
      )}
      <ErrorText text={err} />
    </View>
  );
}

function AddDriver({ companyId, onAdded }) {
  const [f, setF] = useState({ full_name: '', phone: '', pay_per_day: '', pay_per_km: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);
  const [adding, setAdding] = useState(false);

  async function create() {
    setErr('');
    if (!f.full_name.trim()) return setErr('Enter the driver\'s full name, as on their licence.');
    if (!isValidPhone(toE164(f.phone))) return setErr('Enter the driver\'s cell number.');
    const perDay = num(f.pay_per_day), perKm = num(f.pay_per_km);
    if ([perDay, perKm].some((n) => n != null && (isNaN(n) || n < 0))) return setErr('Pay: use numbers only, like 900.');
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'create', role: 'driver', full_name: f.full_name.trim(), phone: f.phone, company_id: companyId } });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error ?? msg; } catch {}
      setBusy(false); return setErr(msg);
    }
    if (perDay != null || perKm != null) {
      await supabase.from('driver_details').upsert({ driver_id: data.id, company_id: companyId, pay_per_day: perDay, pay_per_km: perKm });
    }
    setBusy(false);
    setIssued({ name: f.full_name.trim(), phone: data.phone, password: data.password });
    setF({ full_name: '', phone: '', pay_per_day: '', pay_per_km: '' }); setAdding(false);
    onAdded();
  }

  return (
    <View style={{ gap: 10 }}>
      {issued && (
        <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>Login ready for {issued.name}</Text>
          <Text style={{ fontSize: 16, color: C.ok }} selectable>Cell number: {issued.phone}</Text>
          {issued.password ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Temporary password: {issued.password}</Text> : null}
          <Text style={{ fontSize: 14, color: C.ok }}>Shown once. Send it to the driver yourself, privately. Next, open the driver below and add their licence, PrDP and ID.</Text>
          <Btn title="Done" kind="secondary" onPress={() => setIssued(null)} />
        </Card>
      )}
      {!adding ? <Btn title="Add a driver" onPress={() => setAdding(true)} /> : (
        <Card style={{ gap: 10 }}>
          <Row>
            <Cell><Field label="Full name (as on licence)" value={f.full_name} onChangeText={(t) => setF((x) => ({ ...x, full_name: t }))} /></Cell>
            <Cell><Field label="Cell number (their login)" value={f.phone} onChangeText={(t) => setF((x) => ({ ...x, phone: t }))} keyboardType="phone-pad" placeholder="082 123 4567" /></Cell>
            <Cell><Field label="Pay per day on the road (R)" value={f.pay_per_day} onChangeText={(t) => setF((x) => ({ ...x, pay_per_day: t }))} keyboardType="decimal-pad" placeholder="900" /></Cell>
            <Cell><Field label="Pay per km (R, optional)" value={f.pay_per_km} onChangeText={(t) => setF((x) => ({ ...x, pay_per_km: t }))} keyboardType="decimal-pad" placeholder="0" /></Cell>
          </Row>
          <ErrorText text={err} />
          <Btn title="Create driver login" onPress={create} busy={busy} />
          <Btn title="Cancel" kind="ghost" onPress={() => { setAdding(false); setErr(''); }} />
        </Card>
      )}
    </View>
  );
}

// ---------- Trucks ----------
function TruckCard({ t, companyId, isAdmin, docs, due, onChanged, trailers, onTruck }) {
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState(null);
  const loadFile = useCallback(async () => {
    const { data } = await supabase.from('truck_details').select('*').eq('truck_id', t.id).maybeSingle();
    setFile(data);
  }, [t.id]);
  useEffect(() => { if (open) loadFile(); }, [open, loadFile]);
  const attention = REQUIRED_TRUCK.filter((k) => docState(docs.find((x) => x.truck_id === t.id && x.doc_type === k)).tone !== 'ok').length;
  const worst = due.filter((p) => p.truck_id === t.id).sort((a, b) => a.rank - b.rank)[0];

  return (
    <Card style={{ gap: 10 }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 160 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{t.reg}</Text>
          <L>{t.kind}</L>
        </View>
        <Pill text={attention ? `${attention} document${attention > 1 ? 's' : ''} to sort out` : 'Documents in order'} tone={attention ? 'warn' : 'ok'} />
        {worst && ['overdue', 'soon'].includes(worst.state) && <Pill text={`${worst.name}: ${stateLabel(worst.state).toLowerCase()}`} tone={stateTone(worst.state)} />}
        <Text style={{ color: C.redInk, fontWeight: '600' }}>{open ? 'Close' : 'Open'}</Text>
      </Pressable>
      {open && (
        <View style={{ gap: 14 }}>
          {!!trailers.length && (
            <View style={{ gap: 6 }}>
              <L>Usual trailer (chosen for this truck when you assign a load)</L>
              <Choice items={[['', 'None'], ...trailers.map((x) => [x.id, x.reg])]} value={t.default_trailer_id ?? ''}
                onChange={async (v) => { const { error } = await supabase.from('trucks').update({ default_trailer_id: v || null }).eq('id', t.id); if (!error) onTruck(); }} />
            </View>
          )}
          <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink }}>Maintenance</Text>
          <Maintenance truck={t} companyId={companyId} due={due} onChanged={onChanged} />
          <L>Running costs (leave empty to use your defaults)</L>
          <FileEditor table="truck_details" keyCol="truck_id" keyVal={t.id} companyId={companyId} row={file} onSaved={setFile}
            fields={[['l_per_100km', 'Fuel use (litres per 100 km)', 'num', '38'], ['maint_per_km', 'Maintenance and tyres (R per km)', 'num', '2.50']]} />
          <L>Documents. Each photo is checked automatically: right document, readable, in date and for {t.reg}.</L>
          <Documents companyId={companyId} owner={{ truck_id: t.id }} types={TRUCK_DOCS} isAdmin={isAdmin} onFilled={loadFile} />
          <L>Truck details (filled in from accepted documents, you can correct them)</L>
          <FileEditor table="truck_details" keyCol="truck_id" keyVal={t.id} companyId={companyId} row={file} onSaved={setFile}
            fields={[
              ['make', 'Make', 'text'], ['model', 'Model', 'text'], ['year', 'Year', 'int'], ['vin', 'VIN', 'text'],
              ['engine_number', 'Engine number', 'text'], ['gvm_kg', 'GVM (kg)', 'int'], ['tare_kg', 'Tare (kg)', 'int'],
              ['licence_disc_expiry', 'Licence disc expiry', 'date', 'YYYY-MM-DD'], ['roadworthy_date', 'Roadworthy date', 'date', 'YYYY-MM-DD'],
              ['operator_card_expiry', 'Operator card expiry', 'date', 'YYYY-MM-DD'], ['insurer', 'Insurer', 'text'],
              ['insurance_expiry', 'Insurance expiry', 'date', 'YYYY-MM-DD']
            ]} />
        </View>
      )}
    </Card>
  );
}

// ---------- Trailers ----------
const TRAILER_KINDS = ['Flatbed', 'Tautliner', 'Side tipper', 'Tanker', 'Refrigerated', 'Lowbed', 'Drop-side', 'Container skeletal'];

function TrailerCard({ x, companyId, trucks, due, onChanged }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState(x.kind);
  const [cap, setCap] = useState(x.capacity_t == null ? '' : String(x.capacity_t));
  const [vin, setVin] = useState(x.vin ?? '');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const pulledBy = trucks.filter((t) => t.default_trailer_id === x.id).map((t) => t.reg);
  const worst = due.filter((p) => p.trailer_id === x.id).sort((a, b) => a.rank - b.rank)[0];
  async function save() {
    setErr(''); setOk('');
    const c = num(cap);
    if (c != null && (isNaN(c) || c < 0)) return setErr('Capacity: use a number of tonnes, like 34.');
    const { error } = await supabase.from('trailers').update({ kind, capacity_t: c, vin: vin.trim() || null }).eq('id', x.id);
    if (error) return setErr('Could not save. ' + error.message);
    setOk('Saved.'); onChanged();
  }
  async function archive() {
    const { error } = await supabase.from('trailers').update({ archived: !x.archived }).eq('id', x.id);
    if (!error) onChanged();
  }
  return (
    <Card style={{ gap: 10, opacity: x.archived ? 0.6 : 1 }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen(!open)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 160 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{x.reg}</Text>
          <L>{[x.kind, x.capacity_t ? `${x.capacity_t} t` : null, pulledBy.length ? `usually behind ${pulledBy.join(', ')}` : null, x.archived ? 'not in use' : null].filter(Boolean).join(' · ')}</L>
        </View>
        {worst && ['overdue', 'soon'].includes(worst.state) && <Pill text={`${worst.name}: ${stateLabel(worst.state).toLowerCase()}`} tone={stateTone(worst.state)} />}
        <Text style={{ color: C.redInk, fontWeight: '600' }}>{open ? 'Close' : 'Open'}</Text>
      </Pressable>
      {open && (
        <View style={{ gap: 12 }}>
          <Choice items={TRAILER_KINDS.map((k) => [k, k])} value={kind} onChange={setKind} />
          <Row>
            <Cell><Field label="Capacity (tonnes)" value={cap} onChangeText={setCap} keyboardType="decimal-pad" placeholder="34" /></Cell>
            <Cell><Field label="VIN (optional)" value={vin} onChangeText={setVin} autoCapitalize="characters" /></Cell>
          </Row>
          <ErrorText text={err} />
          <Notice text={ok} />
          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
            <Btn title="Save" onPress={save} />
            <Btn title={x.archived ? 'Back in use' : 'Not in use any more'} kind="ghost" onPress={archive} />
          </View>
          <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink }}>Licence disc, roadworthy and services</Text>
          <Maintenance truck={{ id: x.id, reg: x.reg, type: 'trailer' }} companyId={companyId} due={due} onChanged={onChanged} />
        </View>
      )}
    </Card>
  );
}

function AddTrailer({ companyId, onAdded }) {
  const [reg, setReg] = useState('');
  const [kind, setKind] = useState('Flatbed');
  const [err, setErr] = useState('');
  async function add() {
    setErr('');
    if (!reg.trim()) return setErr('Enter the registration.');
    const { error } = await supabase.from('trailers').insert({ company_id: companyId, reg: reg.trim().toUpperCase(), kind });
    if (error) return setErr(error.code === '23505' ? 'You already have a trailer with that registration.' : 'Could not add. ' + error.message);
    setReg(''); onAdded();
  }
  return (
    <Card style={{ gap: 10 }}>
      <Field label="Trailer registration" value={reg} onChangeText={setReg} autoCapitalize="characters" placeholder="GP 11 TR" />
      <Choice items={TRAILER_KINDS.map((k) => [k, k])} value={kind} onChange={setKind} />
      <ErrorText text={err} />
      <Btn title="Add trailer" kind="secondary" onPress={add} />
    </Card>
  );
}

function AddTruck({ companyId, onAdded }) {
  const [reg, setReg] = useState('');
  const [kind, setKind] = useState('');
  const [err, setErr] = useState('');
  async function add() {
    setErr('');
    if (!reg.trim()) return setErr('Enter the registration.');
    const { error } = await supabase.from('trucks').insert({ company_id: companyId, reg: reg.trim().toUpperCase(), ...(kind.trim() ? { kind: kind.trim() } : {}) });
    if (error) return setErr('Could not add. ' + error.message);
    setReg(''); setKind(''); onAdded();
  }
  return (
    <Card style={{ gap: 10 }}>
      <Row>
        <Cell><Field label="Registration" value={reg} onChangeText={setReg} autoCapitalize="characters" placeholder="GP 42 KL" /></Cell>
        <Cell><Field label="Type (optional)" value={kind} onChangeText={setKind} placeholder="Tri-axle flatbed" /></Cell>
      </Row>
      <ErrorText text={err} />
      <Btn title="Add truck" kind="secondary" onPress={add} />
    </Card>
  );
}

export default function Fleet({ company, profile }) {
  const [part, setPart] = useState('drivers');
  const [drivers, setDrivers] = useState([]);
  const [trucks, setTrucks] = useState([]);
  const [docs, setDocs] = useState([]);
  const [due, setDue] = useState([]);
  const [trailers, setTrailers] = useState([]);
  const isAdmin = profile?.role === 'admin';
  const refresh = useCallback(async () => {
    const [{ data: d }, { data: t }, { data: x }, { data: tl }] = await Promise.all([
      supabase.from('profiles').select('id, full_name, phone').eq('role', 'driver').eq('company_id', company.id).order('full_name'),
      supabase.from('trucks').select('*').eq('company_id', company.id).order('reg'),
      supabase.from('documents').select('id, driver_id, truck_id, doc_type, status, expires_on, override_note, created_at').eq('company_id', company.id).order('created_at', { ascending: false }),
      supabase.from('trailers').select('*').eq('company_id', company.id).order('archived').order('reg')
    ]);
    setDrivers(d ?? []); setTrucks(t ?? []); setDocs(x ?? []); setTrailers(tl ?? []);
    loadDue();
  }, [company.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadDue = useCallback(async () => {
    const { data } = await supabase.rpc('maintenance_due', { p_company: company.id });
    setDue(Array.isArray(data) ? data : []);
  }, [company.id]);
  const late = due.filter((p) => p.state === 'overdue' && p.truck_id);
  const lateTrailers = due.filter((p) => p.state === 'overdue' && p.trailer_id);
  useEffect(() => {
    refresh();
    const ch = supabase.channel(`fleet-docs-${company.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documents', filter: `company_id=eq.${company.id}` }, refresh)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [refresh, company.id]);

  return (
    <View style={{ gap: 12 }}>
      <Choice items={[['drivers', `Drivers (${drivers.length})`], ['trucks', `Trucks (${trucks.length})`], ['trailers', `Trailers (${trailers.filter((x) => !x.archived).length})`], ['fuel', 'Fuel'], ['safety', 'Incidents and fines'], ['costs', 'Running costs']]} value={part} onChange={setPart} />
      {part === 'drivers' && (
        <View style={{ gap: 10 }}>
          <AddDriver companyId={company.id} onAdded={refresh} />
          {drivers.map((d) => <DriverCard key={d.id} d={d} companyId={company.id} isAdmin={isAdmin} docs={docs} />)}
          {!drivers.length && <L>No drivers yet.</L>}
        </View>
      )}
      {part === 'trucks' && (
        <View style={{ gap: 10 }}>
          {!!late.length && <Notice tone="warn" text={`Overdue: ${late.map((p) => `${p.reg} ${p.name.toLowerCase()}`).join(', ')}. Open the truck to mark it done.`} />}
          <AddTruck companyId={company.id} onAdded={refresh} />
          {trucks.map((t) => <TruckCard key={t.id} t={t} companyId={company.id} isAdmin={isAdmin} docs={docs} due={due} onChanged={loadDue}
            trailers={trailers.filter((x) => !x.archived)} onTruck={refresh} />)}
          {!trucks.length && <L>No trucks yet.</L>}
        </View>
      )}
      {part === 'trailers' && (
        <View style={{ gap: 10 }}>
          {!!lateTrailers.length && <Notice tone="warn" text={`Overdue: ${lateTrailers.map((p) => `${p.reg} ${p.name.toLowerCase()}`).join(', ')}. Open the trailer to mark it done.`} />}
          <AddTrailer companyId={company.id} onAdded={refresh} />
          {trailers.map((x) => <TrailerCard key={x.id} x={x} companyId={company.id} trucks={trucks} due={due} onChanged={refresh} />)}
          {!trailers.length && <L>No trailers yet. Add them to choose the trailer for each load and track their licence discs and services.</L>}
        </View>
      )}
      {part === 'fuel' && <FuelLog company={company} trucks={trucks} />}
      {part === 'safety' && <Incidents company={company} trucks={trucks} drivers={drivers} />}
      {part === 'costs' && <CostSettings companyId={company.id} />}
    </View>
  );
}
