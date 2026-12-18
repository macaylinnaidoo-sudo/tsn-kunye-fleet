import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { supabase, notify, C, timeOf, STORE_APP } from '../lib';
import { alertUser } from '../permissions';
import { usePullRefresh } from '../native';
import { VoicePlayer } from '../components/VoiceNote';
import { Btn, Card, H, L, Pill, Eyebrow, Stat, SkeletonList, Grid, Section } from '../ui';
import { LoadRow, Tabs, Photo, ago } from '../components/common';
import LoadForm from '../components/LoadForm';
import LoadDetail from '../components/LoadDetail';
import FleetMap from '../components/FleetMap';
import Fleet from '../components/Fleet';
import Customers from '../components/Customers';
import Messages from '../components/Messages';
import { useUnread } from '../chat';
import { DOC_TYPES, daysUntil } from '../components/Documents';
import { rand } from '../components/RateCards';
import { ITEMS as CHECK_ITEMS } from '../screens/Check';

const CHECK_LABEL = Object.fromEntries(CHECK_ITEMS);
import Billing, { BillingBanner, useBilling } from '../components/Billing';
import Invoices from '../components/Invoices';
import Repeats from '../components/Repeats';
import { ISSUE_TO_INCIDENT } from '../components/Incidents';

const OPEN = ['requested', 'assigned', 'at_pickup', 'in_transit', 'at_drop', 'delivered', 'disputed'];

// Control room: used by dispatchers, inside the company admin's view (own company), and inside the platform admin view (all companies).
export function ControlBody({ profile, bottomTabs = true, onDetail }) {
  const [tab, setTab] = useState('loads');
  const [open, setOpen] = useState(null);
  const [copy, setCopy] = useState(null);   // a load to book again
  const [loads, setLoads] = useState([]);
  const [locs, setLocs] = useState([]);
  const [issues, setIssues] = useState([]);
  const [checks, setChecks] = useState([]);
  const [today, setToday] = useState(0);
  const [margins, setMargins] = useState({});
  const [expiring, setExpiring] = useState([]);
  const [joined, setJoined] = useState([]);   // own customers who just finished the onboarding form
  const [loaded, setLoaded] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const unread = useUnread();
  const myCompany = ['dispatcher', 'manager'].includes(profile.role) ? profile.companies : null;

  const refresh = useCallback(async () => {
    const since = new Date(Date.now() - 2 * 864e5).toISOString();
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const [{ data: l }, { data: d }, { data: i }, { data: c }, { count: t }] = await Promise.all([
      supabase.from('loads').select('*, driver:profiles!loads_driver_id_fkey(full_name), trucks(reg), customer:customers(name), client:companies!loads_client_id_fkey(name)').in('status', OPEN).order('pickup_at', { nullsFirst: false }).order('created_at', { ascending: false }),
      supabase.from('driver_locations').select('*, profiles(full_name)').order('updated_at', { ascending: false }),
      supabase.from('issues').select('*, profiles(full_name)').eq('status', 'open').order('created_at', { ascending: false }),
      supabase.from('vehicle_checks').select('*, profiles(full_name), trucks(reg)').gte('created_at', since).order('created_at', { ascending: false }),
      supabase.from('loads').select('id', { count: 'exact', head: true }).gte('created_at', midnight.toISOString())
    ]);
    if (myCompany) {
      supabase.from('customers').select('id, name, onboarded_at').eq('onboarded_seen', false).not('onboarded_at', 'is', null).then(({ data }) => setJoined(data ?? []));
    }
    setLoads(l ?? []); setLocs(d ?? []); setIssues(i ?? []); setChecks(c ?? []); setToday(t ?? 0); setLoaded(true);
    // Margin per load, and documents that have expired or expire within 30 days (latest upload of each).
    const soon = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);
    const [{ data: m }, { data: x }] = await Promise.all([
      (l ?? []).length ? supabase.rpc('trip_margins', { p_loads: l.map((r) => r.id) }) : Promise.resolve({ data: [] }),
      supabase.from('documents').select('id, doc_type, expires_on, driver_id, truck_id, created_at, driver:profiles!documents_driver_id_fkey(full_name), trucks(reg)')
        .eq('status', 'verified').lte('expires_on', soon).order('expires_on')
    ]);
    setMargins(Object.fromEntries((m ?? []).map((r) => [r.load_id, r])));
    const newest = new Map();
    const { data: all } = (x ?? []).length
      ? await supabase.from('documents').select('id, doc_type, driver_id, truck_id').in('status', ['verified', 'checking']).order('created_at', { ascending: false })
      : { data: [] };
    for (const d of all ?? []) { const k = `${d.driver_id ?? d.truck_id}-${d.doc_type}`; if (!newest.has(k)) newest.set(k, d.id); }
    setExpiring((x ?? []).filter((d) => newest.get(`${d.driver_id ?? d.truck_id}-${d.doc_type}`) === d.id));
  }, []);

  // Document expiry and maintenance reminders: the server sends any that are due (each one only once).
  useEffect(() => {
    if (!myCompany) return;
    supabase.rpc('document_reminders_run').then(() => {}, () => {});
    supabase.rpc('maintenance_reminders_run').then(() => {}, () => {});
    supabase.rpc('fines_reminders_run').then(() => {}, () => {});
    // Repeating loads: book the coming week (each day only once).
    supabase.rpc('repeat_loads_run').then(({ data }) => { if (data) refresh(); }, () => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    refresh();
    const ch = supabase.channel('control-' + profile.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loads' }, (e) => {
        const l = e.new;
        if (l?.status === 'requested' && e.eventType === 'INSERT') alertUser(`book-${l.id}`, 'New booking', `${l.pickup_name} to ${l.drop_name}`);
        if (l?.status === 'disputed') alertUser(`dispute-${l.id}`, 'Delivery disputed', `${l.ref ?? ''} ${l.pickup_name} to ${l.drop_name}`.trim());
        refresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'driver_locations' }, refresh)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'issues' }, (e) => {
        const i = e.new;
        alertUser(`issue-${i.id}`, 'Driver alert', `${i.kind ?? 'Issue'}${i.note ? `: ${i.note}` : ''}`);
        refresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vehicle_checks' }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'customers' }, (e) => {
        const c = e.new;
        if (c?.onboarded_at && c.onboarded_seen === false) alertUser(`joined-${c.id}`, 'Customer onboarded', `${c.name} filled in the form and is now on the app`);
        refresh();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [refresh, profile.id]);

  usePullRefresh(refresh);
  // A driver's report becomes an incident to follow up (police case, insurance claim, costs), under Fleet.
  async function openIncident(i) {
    const truck = loads.find((l) => l.id === i.load_id)?.truck_id ?? null;
    const { error } = await supabase.from('incidents').insert({ company_id: myCompany.id, kind: ISSUE_TO_INCIDENT[i.kind] ?? 'other', happened_at: i.created_at,
      driver_id: i.driver_id, load_id: i.load_id ?? null, truck_id: truck, issue_id: i.id, lat: i.lat, lng: i.lng,
      description: `${i.kind}${i.note ? `: ${i.note}` : ''}`, photos: i.photo_path ? [i.photo_path] : [] });
    if (error) return notify(error.code === '23505' ? 'Already opened' : 'Could not open the incident', error.code === '23505' ? 'This report already has an incident under Fleet, Incidents and fines.' : error.message);
    notify('Incident opened', 'Add the police case, insurance claim and costs under Fleet, Incidents and fines.');
  }
  // Lets the page hide its title while a load is open, so the load reads as its own screen.
  useEffect(() => { onDetail?.(!!open || chatOpen); }, [open, chatOpen, onDetail]);

  if (open) return <LoadDetail id={open} profile={profile} onBack={() => { setOpen(null); refresh(); }}
    onBookAgain={myCompany ? (l) => { setOpen(null); setCopy(l); setTab('new'); } : undefined} />;

  const waiting = loads.filter((l) => l.status === 'requested').length;
  const faults = checks.filter((c) => c.faults > 0);
  const moving = loads.filter((l) => ['at_pickup', 'in_transit', 'at_drop'].includes(l.status)).length;
  const pods = loads.filter((l) => l.status === 'delivered').length;
  const alerts = issues.length + faults.length + expiring.length + joined.length;
  return (
    <View style={{ gap: 14 }}>
      {chatOpen ? null : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Stat value={loaded ? today : '–'} label="Loads booked today" tone="red" onPress={() => setTab('loads')} />
        <Stat value={loaded ? moving : '–'} label="Trucks on the road" tone="ok" onPress={() => setTab('map')} />
        <Stat value={loaded ? pods : '–'} label="Waiting for client sign-off" tone="warn" onPress={() => setTab('loads')} />
        <Stat value={loaded ? alerts : '–'} label="Alerts" tone={alerts ? 'bad' : 'mut'} onPress={() => setTab('alerts')} />
      </View>}
      {chatOpen ? null : <Tabs bottom={bottomTabs} value={tab} onChange={setTab} tabs={[
        ['loads', 'Loads', loads.length || ''],
        // Messages are per control room; the admin's all-companies view has none.
        ...(myCompany ? [['messages', 'Messages', unread || '']] : []),
        ['map', 'Map', locs.length || ''], ['alerts', 'Alerts', alerts || ''], ['new', 'New load'],
        ...(myCompany ? [['customers', 'Customers'], ['fleet', 'Fleet']] : [])
      ]} />}
      {tab === 'messages' && myCompany && <Messages profile={profile} onDetail={setChatOpen} />}

      {tab === 'loads' && (
        <View style={{ gap: 10 }}>
          {waiting > 0 && <Pill text={`${waiting} waiting for a driver`} tone="warn" />}
          {!loaded && <SkeletonList />}
          <Grid>{loads.map((l) => {
            const m = margins[l.id];
            const extra = m?.margin != null
              ? <Text style={{ fontSize: 14, fontWeight: '600', color: m.margin < 0 ? C.bad : (m.margin_pct ?? 0) < 10 ? C.warn : C.ok }}>Margin {rand(m.margin)}{m.margin_pct != null ? ` (${m.margin_pct}%)` : ''} · cost {rand(m.total)}</Text>
              : null;
            return <LoadRow key={l.id} load={l} onPress={() => setOpen(l.id)} extra={extra} />;
          })}</Grid>
          {loaded && !loads.length && <L>No open loads. Tap New load to add one, or wait for a client to book.</L>}
          {myCompany && <Repeats refreshKey={loads.length} onChange={refresh} />}
        </View>
      )}

      {tab === 'map' && (
        <FleetMap points={locs.map((d) => ({ key: d.driver_id, lat: d.lat, lng: d.lng, title: d.profiles?.full_name ?? 'Driver', subtitle: `Updated ${ago(d.updated_at)}` }))} />
      )}

      {tab === 'alerts' && (
        <View style={{ gap: 10 }}>
          {joined.map((c) => (
            <Card key={c.id} style={{ backgroundColor: C.okb, borderColor: 'transparent' }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: C.ok }}>Customer onboarded · {c.name}</Text>
              <Text style={{ fontSize: 15, color: C.ok }}>{timeOf(c.onboarded_at)} · They filled in the form and now have a client account. Their loads with you show in their account, and they approve proof of delivery.</Text>
              <Btn title="Got it" kind="secondary" onPress={async () => { await supabase.rpc('customer_onboarded_seen', { p_customer: c.id }); refresh(); }} />
            </Card>
          ))}
          {issues.map((i) => (
            <Card key={i.id} style={{ backgroundColor: C.badb, borderColor: 'transparent' }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: C.bad }}>{i.kind} · {i.profiles?.full_name}</Text>
              <Text style={{ fontSize: 15, color: C.bad }}>{timeOf(i.created_at)}{i.note ? ` · ${i.note}` : ''}</Text>
              {i.photo_path && <Photo path={i.photo_path} />}
              {i.voice_path && <VoicePlayer path={i.voice_path} />}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {i.lat != null && <Btn title="Open location" kind="secondary" onPress={() => Linking.openURL(`https://www.google.com/maps?q=${i.lat},${i.lng}`)} />}
                <Btn title="Mark resolved" kind="secondary" onPress={async () => { await supabase.from('issues').update({ status: 'resolved' }).eq('id', i.id); refresh(); }} />
                {myCompany && <Btn title="Open an incident" kind="secondary" onPress={() => openIncident(i)} />}
              </View>
            </Card>
          ))}
          {faults.map((c) => (
            <Card key={c.id} style={{ backgroundColor: C.warnb, borderColor: 'transparent' }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: C.warn }}>Vehicle check fault · {c.trucks?.reg ?? 'truck'} · {c.profiles?.full_name}</Text>
              <Text style={{ fontSize: 15, color: C.warn }}>{Object.entries(c.items).filter(([, v]) => v === 'fault').map(([k]) => CHECK_LABEL[k] ?? k).join(', ')} · {timeOf(c.created_at)}</Text>
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{(c.photos ?? []).map((p) => <Photo key={p.path} path={p.path} size={72} />)}</View>
            </Card>
          ))}
          <Section icon="truck" title="Vehicle checks, last 2 days" summary={checks.length ? `${checks.length} check${checks.length > 1 ? 's' : ''}, ${faults.length} with faults` : 'None yet'}>
            {checks.map((c) => <Text key={c.id} style={{ fontSize: 15, color: C.ink }}>{timeOf(c.created_at)} · {c.profiles?.full_name} · {c.trucks?.reg ?? 'truck'} · {c.faults ? `${c.faults} fault${c.faults > 1 ? 's' : ''}` : 'passed'}</Text>)}
            {!checks.length && <L>None yet.</L>}
          </Section>
          {expiring.map((d) => {
            const n = daysUntil(d.expires_on);
            return (
              <Card key={d.id} style={{ backgroundColor: n < 0 ? C.badb : C.warnb, borderColor: 'transparent' }}>
                <Text style={{ fontSize: 17, fontWeight: '700', color: n < 0 ? C.bad : C.warn }}>{DOC_TYPES[d.doc_type]} · {d.driver?.full_name ?? d.trucks?.reg ?? ''}</Text>
                <Text style={{ fontSize: 15, color: n < 0 ? C.bad : C.warn }}>{n < 0 ? `Expired on ${d.expires_on}` : `Expires on ${d.expires_on}, in ${n} day${n === 1 ? '' : 's'}`}. Upload the new one under Fleet.</Text>
              </Card>
            );
          })}
          {!issues.length && !faults.length && !expiring.length && !joined.length && <L>No open alerts. All good.</L>}
        </View>
      )}

      {tab === 'fleet' && myCompany && <Fleet company={myCompany} profile={profile} />}
      {tab === 'customers' && myCompany && <Customers company={myCompany} />}

      {tab === 'new' && <LoadForm key={copy?.id ?? 'new'} mode="control" profile={profile} copy={copy} onDone={() => { setCopy(null); setTab('loads'); refresh(); }} />}
    </View>
  );
}

export default function Control({ profile, Shell }) {
  const [b, refreshBilling, setB] = useBilling();
  const [billing, setBilling] = useState(false);
  useEffect(() => { const t = setInterval(refreshBilling, 10 * 60 * 1000); return () => clearInterval(t); }, [refreshBilling]);
  const locked = b && ['suspended', 'cancelled'].includes(b.status);
  const [detail, setDetail] = useState(false);
  const [invoices, setInvoices] = useState(false);
  return (
    <Shell wide>
      {detail ? null : <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <View style={{ gap: 8 }}><Eyebrow text="LIVE OPERATIONS" /><H>{invoices ? 'Invoices' : 'Control room'}</H><L>{profile.companies?.name}</L></View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {!locked && !billing ? <Btn title={invoices ? 'Control room' : 'Invoices'} kind="secondary" onPress={() => { setInvoices((v) => !v); setDetail(false); }} /> : null}
          {b && !locked && !billing ? <Btn title={STORE_APP ? 'Plan' : 'Billing'} kind="secondary" onPress={() => setBilling(true)} /> : null}
        </View>
      </View>}
      {locked || billing
        ? <Billing b={b} setB={setB} onBack={() => { setBilling(false); refreshBilling(); }} />
        : (<>
          {detail ? null : <BillingBanner b={b} onOpen={() => setBilling(true)} />}
          {invoices ? <Invoices company={profile.companies} onDetail={setDetail} /> : <ControlBody profile={profile} onDetail={setDetail} />}
        </>)}
    </Shell>
  );
}
