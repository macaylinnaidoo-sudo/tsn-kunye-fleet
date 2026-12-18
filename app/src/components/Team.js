// A company admin's people: control room logins, other company admins and drivers, all in the admin's own company.
// Everything goes through the admin-users server function, which refuses anyone outside the company.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT, toE164, isValidPhone } from '../lib';
import { Btn, Card, ErrorText, Field, L, Notice, Pill, Pills, Grid, SkeletonList } from '../ui';
import { usePullRefresh } from '../native';

const ROLE_LABEL = { manager: 'Admin', dispatcher: 'Control room', driver: 'Driver' };
const ADD_ROLES = [['dispatcher', 'Control room'], ['manager', 'Admin'], ['driver', 'Driver']];

async function call(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* keep the plain message */ }
    throw new Error(msg);
  }
  return data;
}

function Issued({ issued, onDone }) {
  return (
    <Card style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
      <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>Login ready for {issued.name}</Text>
      {issued.email ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Email: {issued.email}</Text> : null}
      {issued.phone ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Cell number: {issued.phone}</Text> : null}
      {issued.password ? <Text style={{ fontSize: 16, color: C.ok }} selectable>Temporary password: {issued.password}</Text> : null}
      <Text style={{ fontSize: 14, color: C.ok }}>Shown once. Send it to them yourself, privately. They can change it under Account.{issued.phone && !issued.email ? ' Drivers tap Driver on the sign-in page.' : ''}</Text>
      <Btn title="Done" kind="secondary" onPress={onDone} />
    </Card>
  );
}

function AddPerson({ onAdded, onIssued }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ role: 'dispatcher', full_name: '', email: '', phone: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  async function create() {
    setErr('');
    if (f.full_name.trim().length < 2) return setErr('Enter their full name.');
    if (f.role === 'driver') { if (!isValidPhone(toE164(f.phone))) return setErr("Enter the driver's cell number. It is their login."); }
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return setErr('Enter a valid work email. It is their login.');
    setBusy(true);
    try {
      const r = await call({ action: 'create', role: f.role, full_name: f.full_name.trim(), email: f.role === 'driver' ? '' : f.email.trim(), phone: f.phone });
      onIssued({ name: f.full_name.trim(), email: r.email, phone: r.phone, password: r.password });
      setF({ role: 'dispatcher', full_name: '', email: '', phone: '' }); setOpen(false); onAdded();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  if (!open) return <Btn title="Add a person" onPress={() => setOpen(true)} />;
  return (
    <Card style={{ gap: 12 }}>
      <L>What will they do?</L>
      <Pills items={ADD_ROLES} value={f.role} onChange={set('role')} />
      <L>{{ dispatcher: 'Control room: loads, drivers, trucks, customers and messages.', manager: 'Admin: everything the control room does, plus profit, reports and your staff.', driver: 'Driver: their own jobs on their phone.' }[f.role]}</L>
      <Field label="Full name" value={f.full_name} onChangeText={set('full_name')} />
      {f.role === 'driver'
        ? <Field label="Cell number (their login)" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="082 123 4567" />
        : (<>
          <Field label="Work email (their login)" value={f.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" placeholder="name@company.co.za" />
          <Field label="Cell number (optional)" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" />
        </>)}
      <ErrorText text={err} />
      <Btn title="Create login" onPress={create} busy={busy} />
      <Btn title="Cancel" kind="ghost" onPress={() => { setOpen(false); setErr(''); }} />
    </Card>
  );
}

function PersonCard({ p, me, blocked, onChanged, onIssued }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(p.full_name ?? '');
  const [phone, setPhone] = useState(p.phone ?? '');
  const [ask, setAsk] = useState(null); // 'reset' | 'block' | 'role'
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const self = p.id === me;
  const office = p.role !== 'driver';

  async function run(body, done) {
    setErr(''); setOk(''); setBusy(true);
    try { const r = await call({ ...body, id: p.id }); done?.(r); setAsk(null); onChanged(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const save = () => {
    if (name.trim().length < 2) return setErr('Enter their full name.');
    if (office && phone.trim() && !isValidPhone(toE164(phone))) return setErr('Enter a valid cell number, or leave it empty.');
    run({ action: 'update', full_name: name.trim(), ...(office ? { phone } : {}) }, () => setOk('Saved.'));
  };

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 150 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{p.full_name || 'No name yet'}{self ? ' (you)' : ''}</Text>
          <L>{ROLE_LABEL[p.role] ?? p.role}{p.phone ? ` · ${p.phone}` : ''}</L>
        </View>
        {blocked ? <Pill text="Blocked" tone="bad" /> : !p.popia_consent_at ? <Pill text="Not signed in yet" tone="mut" /> : null}
        <Btn title={open ? 'Close' : 'Manage'} kind="ghost" onPress={() => { setOpen(!open); setAsk(null); setErr(''); setOk(''); }} />
      </View>
      {open ? (
        <View style={{ gap: 10 }}>
          <Field label="Full name" value={name} onChangeText={setName} />
          {office ? <Field label="Cell number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" /> : <L>A driver's cell number is their login, so it stays as it is. To change it, add them again with the new number.</L>}
          <Btn title="Save" kind="secondary" onPress={save} busy={busy && !ask} />
          {p.role === 'driver' ? <L>Pay, licence and documents are under Control room, Fleet.</L> : null}
          {ask === 'reset' ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>Give {p.full_name || 'them'} a new password?</Text>
              <L>The old password stops working straight away. You get a temporary password to pass on.</L>
              <Btn title="Yes, reset password" busy={busy} onPress={() => run({ action: 'reset' }, (r) => onIssued({ name: p.full_name, password: r.password, phone: office ? null : p.phone }))} />
              <Btn title="Cancel" kind="ghost" onPress={() => setAsk(null)} />
            </Card>
          ) : ask === 'block' ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{blocked ? `Let ${p.full_name || 'them'} sign in again?` : `Block ${p.full_name || 'them'} from signing in?`}</Text>
              <L>{blocked ? 'They can sign in with their password again.' : 'Use this when someone leaves. Their work stays in the app. You can undo it.'}</L>
              <Btn title={blocked ? 'Yes, unblock' : 'Yes, block'} busy={busy} onPress={() => run({ action: 'disable', enable: blocked })} />
              <Btn title="Cancel" kind="ghost" onPress={() => setAsk(null)} />
            </Card>
          ) : ask === 'mfa' ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>Reset {p.full_name || 'their'} two-step login?</Text>
              <L>Use this when an admin lost their phone. At their next sign-in they set up their authenticator app again.</L>
              <Btn title="Yes, reset two-step login" busy={busy} onPress={() => run({ action: 'reset_mfa' }, () => setOk('Done. They set it up again at their next sign-in.'))} />
              <Btn title="Cancel" kind="ghost" onPress={() => setAsk(null)} />
            </Card>
          ) : ask === 'role' ? (
            <Card style={{ gap: 8 }}>
              <Text style={{ fontWeight: '700', color: C.ink }}>{p.role === 'manager' ? 'Make them control room only?' : 'Make them an admin?'}</Text>
              <L>{p.role === 'manager' ? 'They keep the control room, but no longer see profit, reports or staff.' : 'They will see profit, reports and staff, and can add or block people.'}</L>
              <Btn title="Yes, change" busy={busy} onPress={() => run({ action: 'set_role', role: p.role === 'manager' ? 'dispatcher' : 'manager' })} />
              <Btn title="Cancel" kind="ghost" onPress={() => setAsk(null)} />
            </Card>
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Btn title="Reset password" kind="secondary" onPress={() => setAsk('reset')} />
              {!self && office ? <Btn title={p.role === 'manager' ? 'Make control room' : 'Make admin'} kind="secondary" onPress={() => setAsk('role')} /> : null}
              {!self ? <Btn title={blocked ? 'Unblock login' : 'Block login'} kind="ghost" onPress={() => setAsk('block')} /> : null}
              {!self && p.role === 'manager' ? <Btn title="Reset two-step login" kind="ghost" onPress={() => setAsk('mfa')} /> : null}
            </View>
          )}
          <ErrorText text={err} />
          <Notice text={ok} />
        </View>
      ) : null}
    </Card>
  );
}

export default function Team({ profile }) {
  const [people, setPeople] = useState(null);
  const [blocked, setBlocked] = useState(new Set());
  const [issued, setIssued] = useState(null);
  const [filter, setFilter] = useState('office');
  const refresh = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('id, full_name, phone, role, popia_consent_at')
      .eq('company_id', profile.company_id).in('role', ['manager', 'dispatcher', 'driver']).order('full_name');
    setPeople(data ?? []);
    try { const r = await call({ action: 'login_states' }); setBlocked(new Set(r.blocked ?? [])); } catch { /* blocked badges are a nice-to-have */ }
  }, [profile.company_id]);
  useEffect(() => { refresh(); }, [refresh]);
  usePullRefresh(refresh);

  const list = (people ?? []).filter((p) => (filter === 'office' ? p.role !== 'driver' : p.role === 'driver'))
    .sort((a, b) => (a.role === b.role ? 0 : a.role === 'manager' ? -1 : 1));
  const counts = { office: (people ?? []).filter((p) => p.role !== 'driver').length, drivers: (people ?? []).filter((p) => p.role === 'driver').length };
  return (
    <View style={{ gap: 12 }}>
      {issued ? <Issued issued={issued} onDone={() => setIssued(null)} /> : null}
      <AddPerson onAdded={refresh} onIssued={setIssued} />
      <Pills items={[['office', `Office (${counts.office})`], ['drivers', `Drivers (${counts.drivers})`]]} value={filter} onChange={setFilter} />
      {people === null ? <SkeletonList /> : null}
      <Grid>{list.map((p) => <PersonCard key={p.id} p={p} me={profile.id} blocked={blocked.has(p.id)} onChanged={refresh} onIssued={setIssued} />)}</Grid>
      {people && !list.length ? <L>{filter === 'office' ? 'Only you so far.' : 'No drivers yet. Tap Add a person and choose Driver.'}</L> : null}
    </View>
  );
}
