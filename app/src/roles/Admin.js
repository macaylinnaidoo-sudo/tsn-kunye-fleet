import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, toE164, isValidPhone } from '../lib';
import { Btn, Card, ErrorText, Field, H, L, Notice, Pill, Eyebrow, Pills } from '../ui';
import { Tabs } from '../components/common';
import { ControlBody } from './Control';
import RateCards from '../components/RateCards';
import BrandEditor from '../components/BrandEditor';
import Fleet from '../components/Fleet';
import FuelPrices from '../components/FuelPrices';
import Subscribers from './Subscribers';
import Signups, { usePendingSignups } from './Signups';
import CompanyAnalytics from '../components/Analytics';
import Activity from '../components/Activity';

// 'manager' is a transporter's own company admin. 'admin' is TSN Kunye staff, with every company.
const ROLES = [['driver', 'Driver'], ['dispatcher', 'Control room'], ['manager', 'Company admin'], ['client', 'Client'], ['admin', 'TSN Kunye platform admin']];

export default function Admin({ profile, Shell }) {
  const [tab, setTab] = useState('ops');
  const waiting = usePendingSignups();
  const [detail, setDetail] = useState(false);
  return (
    <Shell wide>
      {detail && tab === 'ops' ? null : <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <View style={{ gap: 8 }}><Eyebrow text="TSN KUNYE · PLATFORM" /><H>Platform admin</H><L>All subscriber companies · signed in as {profile.full_name || 'admin'}</L></View>
      </View>}
      <Tabs bottom value={tab} onChange={setTab} tabs={[['ops', 'Operations'], ['signups', 'Sign-ups', waiting || ''], ['subs', 'Subscribers'], ['users', 'Users'], ['companies', 'Companies'], ['diesel', 'Diesel'], ['activity', 'Activity']]} />
      {tab === 'ops' && <ControlBody profile={profile} bottomTabs={false} onDetail={setDetail} />}
      {tab === 'signups' && <Signups />}
      {tab === 'subs' && <Subscribers />}
      {tab === 'users' && <Users profile={profile} />}
      {tab === 'companies' && <Companies profile={profile} />}
      {tab === 'diesel' && <FuelPrices />}
      {tab === 'activity' && <Activity />}
    </Shell>
  );
}

function Choice({ items, value, onChange }) {
  return <Pills items={items} value={value} onChange={onChange} />;
}

function Users({ profile }) {
  const [people, setPeople] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ full_name: '', email: '', phone: '', role: 'driver', company_id: null });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [issued, setIssued] = useState(null);
  const [smsIds, setSmsIds] = useState(new Set());
  const [note, setNote] = useState('');

  const refresh = useCallback(async () => {
    const [{ data: p }, { data: c }] = await Promise.all([
      supabase.from('profiles').select('*, companies!profiles_company_id_fkey(name)').order('role').order('full_name'),
      supabase.from('companies').select('*').order('name')
    ]);
    setPeople(p ?? []); setCompanies(c ?? []);
    try { const r = await call({ action: 'login_types' }); setSmsIds(new Set(r.sms ?? [])); } catch {}
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function call(body) {
    const { data, error } = await supabase.functions.invoke('admin-users', { body });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error ?? msg; } catch {}
      throw new Error(msg);
    }
    return data;
  }

  async function create() {
    setErr('');
    if (!f.full_name.trim()) return setErr('Enter their name.');
    if (f.role === 'driver' && !f.email.trim()) {
      if (!isValidPhone(toE164(f.phone))) return setErr('Enter the driver\'s cell number. It is their login.');
    } else if (!f.email.includes('@')) return setErr('Enter a valid email.');
    if (f.role !== 'admin' && !f.company_id) return setErr('Choose the company this person belongs to.');
    setBusy(true);
    try {
      const r = await call({ action: 'create', ...f });
      setIssued({ email: r.email, password: r.password, phone: r.phone, name: f.full_name });
      setF({ full_name: '', email: '', phone: '', role: 'driver', company_id: null });
      setAdding(false); refresh();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  async function reset(p) {
    try { const r = await call({ action: 'reset', id: p.id }); setIssued({ email: null, password: r.password, name: p.full_name }); }
    catch (e) { setErr(e.message); }
  }

  async function resetMfa(p) {
    setErr(''); setNote('');
    try { const r = await call({ action: 'reset_mfa', id: p.id }); setNote(r.removed ? `${p.full_name || 'They'} will set up two-step login again at the next sign-in.` : `${p.full_name || 'They'} had no two-step login set up.`); }
    catch (e) { setErr(e.message); }
  }

  const companyKinds = f.role === 'client' ? 'client' : 'transporter';
  async function setRole(p, role) {
    setErr('');
    try { await call({ action: 'set_role', id: p.id, role }); refresh(); } catch (e) { setErr(e.message); }
  }
  return (
    <View style={{ gap: 12 }}>
      {issued && (
        <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>Login ready for {issued.name}</Text>
          {issued.email && !issued.phone ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Email: {issued.email}</Text> : null}
          {issued.phone && issued.password ? (<>
            <Text style={{ fontSize: 16, color: C.ok }} selectable>Cell number: {issued.phone}</Text>
            <Text style={{ fontSize: 16, color: C.ok }} selectable>Temporary password: {issued.password}</Text>
            <Text style={{ fontSize: 14, color: C.ok }}>Shown once. Send it to the driver yourself, privately. They tap Driver on the sign-in page.</Text>
          </>) : issued.password ? (<>
            <Text style={{ fontSize: 16, color: C.ok }} selectable>Temporary password: {issued.password}</Text>
            <Text style={{ fontSize: 14, color: C.ok }}>Shown once. Send it to them yourself, privately.</Text>
          </>) : (
            <Text style={{ fontSize: 16, color: C.ok }}>Cell number: {issued.phone}. They tap Driver on the sign-in page and sign in with the SMS code.</Text>
          )}
          <Btn title="Done" kind="secondary" onPress={() => setIssued(null)} />
        </Card>
      )}
      {!adding && <Btn title="Add a user" onPress={() => setAdding(true)} />}
      {adding && (
        <Card style={{ gap: 12 }}>
          <L>Type of user</L>
          <Choice items={ROLES} value={f.role} onChange={(role) => setF((x) => ({ ...x, role, company_id: null, email: role === 'driver' ? '' : x.email }))} />
          <Field label="Full name" value={f.full_name} onChangeText={(v) => setF((x) => ({ ...x, full_name: v }))} />
          {f.role === 'driver' ? (<>
            <Field label="Cell number (their login)" value={f.phone} onChangeText={(v) => setF((x) => ({ ...x, phone: v }))} keyboardType="phone-pad" placeholder="082 123 4567" />
          </>) : (<>
          <Field label="Email (their login)" value={f.email} onChangeText={(v) => setF((x) => ({ ...x, email: v }))} autoCapitalize="none" keyboardType="email-address" />
          <Field label="Cell number (optional)" value={f.phone} onChangeText={(v) => setF((x) => ({ ...x, phone: v }))} keyboardType="phone-pad" />
          </>)}
          {f.role !== 'admin' && (<>
            <L>{f.role === 'client' ? 'Client company' : 'Transporter company'}</L>
            <Choice items={companies.filter((c) => c.kind === companyKinds).map((c) => [c.id, c.name])} value={f.company_id} onChange={(company_id) => setF((x) => ({ ...x, company_id }))} />
            {!companies.some((c) => c.kind === companyKinds) && <L>Add a {companyKinds} company first, under Companies.</L>}
          </>)}
          <ErrorText text={err} />
          <Btn title="Create login" onPress={create} busy={busy} />
          <Btn title="Cancel" kind="ghost" onPress={() => { setAdding(false); setErr(''); }} />
        </Card>
      )}
      {!adding && <ErrorText text={err} />}
      {!adding && note ? <Notice text={note} /> : null}
      {people.map((p) => (
        <Card key={p.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <View style={{ flex: 1, minWidth: 180 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>{p.full_name || 'No name'}</Text>
            <L>{ROLES.find((r) => r[0] === p.role)?.[1]} · {p.companies?.name ?? 'TSN Kunye'}{p.phone ? ` · ${p.phone}` : ''}</L>
          </View>
          {!p.popia_consent_at && <Pill text="Not signed in yet" tone="mut" />}
          {p.role === 'dispatcher' ? <Btn title="Make company admin" kind="ghost" onPress={() => setRole(p, 'manager')} /> : null}
          {p.role === 'manager' ? <Btn title="Make control room" kind="ghost" onPress={() => setRole(p, 'dispatcher')} /> : null}
          {['admin', 'manager'].includes(p.role) && p.id !== profile?.id ? <Btn title="Reset two-step" kind="ghost" onPress={() => resetMfa(p)} /> : null}
          {smsIds.has(p.id)
            ? <Pill text="Signs in by SMS code" tone="mut" />
            : <Btn title="Reset password" kind="secondary" onPress={() => reset(p)} />}
        </Card>
      ))}
    </View>
  );
}

function Companies({ profile }) {
  const [companies, setCompanies] = useState([]);
  const [branding, setBranding] = useState(null);
  const [rates, setRates] = useState(null);
  const [fleet, setFleet] = useState(null);
  const [figures, setFigures] = useState(null);
  const [trucks, setTrucks] = useState([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('transporter');
  const [reg, setReg] = useState('');
  const [truckCo, setTruckCo] = useState(null);
  const [err, setErr] = useState('');

  const refresh = useCallback(async () => {
    const [{ data: c }, { data: t }] = await Promise.all([
      supabase.from('companies').select('*').order('name'),
      supabase.from('trucks').select('*').order('reg')
    ]);
    setCompanies(c ?? []); setTrucks(t ?? []);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function addCompany() {
    setErr('');
    if (!name.trim()) return setErr('Enter the company name.');
    const { error } = await supabase.from('companies').insert({ name: name.trim(), kind });
    if (error) return setErr(error.message);
    setName(''); refresh();
  }
  async function addTruck() {
    setErr('');
    if (!reg.trim() || !truckCo) return setErr('Enter the registration and choose the transporter.');
    const { error } = await supabase.from('trucks').insert({ reg: reg.trim().toUpperCase(), company_id: truckCo });
    if (error) return setErr(error.message);
    setReg(''); refresh();
  }

  const transporters = companies.filter((c) => c.kind === 'transporter');
  return (
    <View style={{ gap: 12 }}>
      <Card style={{ gap: 10 }}>
        <L>Add a company</L>
        <Choice items={[['transporter', 'Transporter'], ['client', 'Client']]} value={kind} onChange={setKind} />
        <Field label="Company name" value={name} onChangeText={setName} />
        <Btn title="Add company" onPress={addCompany} />
      </Card>
      <Card style={{ gap: 10 }}>
        <L>Add a truck</L>
        <Choice items={transporters.map((c) => [c.id, c.name])} value={truckCo} onChange={setTruckCo} />
        <Field label="Registration" value={reg} onChangeText={setReg} autoCapitalize="characters" placeholder="GP 42 KL" />
        <Btn title="Add truck" onPress={addTruck} />
      </Card>
      <ErrorText text={err} />
      {companies.map((c) => (
        <Card key={c.id}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            {c.brand_color ? <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: c.brand_color }} /> : null}
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '700', color: C.ink }}>{c.name}</Text>
            <Pressable accessibilityRole="button" onPress={() => setBranding(branding === c.id ? null : c.id)} hitSlop={8}>
              <Text style={{ color: C.redInk, fontWeight: '600' }}>{branding === c.id ? 'Close' : 'Branding'}</Text>
            </Pressable>
            {c.kind === 'transporter' && (
              <Pressable accessibilityRole="button" onPress={() => setRates(rates === c.id ? null : c.id)} hitSlop={8}>
                <Text style={{ color: C.redInk, fontWeight: '600' }}>{rates === c.id ? 'Close' : 'Rates'}</Text>
              </Pressable>
            )}
            {c.kind === 'transporter' && (
              <Pressable accessibilityRole="button" onPress={() => setFigures(figures === c.id ? null : c.id)} hitSlop={8}>
                <Text style={{ color: C.redInk, fontWeight: '600' }}>{figures === c.id ? 'Close' : 'Figures'}</Text>
              </Pressable>
            )}
            {c.kind === 'transporter' && (
              <Pressable accessibilityRole="button" onPress={() => setFleet(fleet === c.id ? null : c.id)} hitSlop={8}>
                <Text style={{ color: C.redInk, fontWeight: '600' }}>{fleet === c.id ? 'Close' : 'Fleet'}</Text>
              </Pressable>
            )}
          </View>
          <L>{c.kind === 'transporter' ? 'Transporter' : 'Client'}{c.kind === 'transporter' ? ` · trucks: ${trucks.filter((t) => t.company_id === c.id).map((t) => t.reg).join(', ') || 'none yet'}` : ''}</L>
          {rates === c.id ? <RateCards company={c} /> : null}
          {fleet === c.id ? <Fleet company={c} profile={profile} /> : null}
          {figures === c.id ? <CompanyAnalytics company={c} /> : null}
          {branding === c.id ? <BrandEditor company={c} onSaved={(d) => setCompanies((all) => all.map((x) => (x.id === d.id ? { ...x, ...d } : x)))} /> : null}
        </Card>
      ))}
    </View>
  );
}
