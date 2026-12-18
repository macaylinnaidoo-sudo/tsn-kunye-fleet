import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { supabase, metres } from '../lib';
import { alertUser, withTimeout } from '../permissions';
import { go as nav, useBack, usePullRefresh } from '../native';
import { Text, View } from 'react-native';
import { SkeletonList, Btn, Card, L } from '../ui';
import { C, confirmAction, timeOf } from '../lib';
import { offlineNow, startOutbox, ready, pending, send, flush, remove, isNetwork, remember, recall, useOutbox } from '../outbox';
import Home from '../screens/Home';
import Check from '../screens/Check';
import Job from '../screens/Job';
import Issue from '../screens/Issue';
import Pod from '../screens/Pod';
import Fuel from '../screens/Fuel';
import Messages from '../components/Messages';
import { nextStop } from '../stops';

const ACTIVE = ['assigned', 'at_pickup', 'in_transit', 'at_drop'];
export const STAGE_N = { assigned: 1, at_pickup: 2, in_transit: 3, at_drop: 4, delivered: 5 };

// What the driver did on this phone that has not reached the server yet, laid over the last known jobs and shift,
// so the screens move on straight away, with or without signal.
function overlay(base, list, midnight) {
  let { shift, loads, checkedToday } = base;
  loads = (loads ?? []).map((l) => ({ ...l }));
  for (const it of list) {
    if (it.failed) continue;
    const d = it.data;
    if (it.kind === 'shift_start' && !shift) shift = { id: d.shift_id, truck_id: d.truck_id ?? null, started_at: it.at, pending: true };
    if (it.kind === 'shift_end' && shift?.id === d.shift_id) shift = null;
    if (it.kind === 'step') { const l = loads.find((x) => x.id === d.load_id); if (l && STAGE_N[d.status] > (STAGE_N[l.status] ?? 9)) l.status = d.status; }
    if (it.kind === 'pod') loads = loads.filter((x) => x.id !== d.load_id);
    if (it.kind === 'stop') { const l = loads.find((x) => x.id === d.load_id); if (l) l.ev = [...(l.ev ?? []), { type: d.type, stop_no: d.stop_no, at: it.at }]; }
    if (it.kind === 'check' && new Date(it.at) >= midnight && d.items?.brakes !== 'fault') checkedToday = true;
  }
  return { shift, loads, checkedToday };
}

export default function Driver({ uid, profile, Shell }) {
  const [shift, setShift] = useState(null);
  const [checkedToday, setCheckedToday] = useState(false);
  const [loads, setLoads] = useState([]);
  const [screen, setScreen] = useState('home');
  const [pos, setPos] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [stale, setStale] = useState(null);   // time of the last data from the server, while there is no signal
  useEffect(() => { startOutbox(uid); }, [uid]);

  const refresh = useCallback(async () => {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    let res;
    try {
      if (offlineNow()) throw new Error('offline');
      res = await Promise.all([
      supabase.from('shifts').select('*').eq('driver_id', uid).is('ended_at', null).order('started_at', { ascending: false }).limit(1),
      supabase.from('loads').select('*, ev:load_events(type, stop_no, at), trucks(reg), trailer:trailers!loads_trailer_id_fkey(reg), trailer2:trailers!loads_trailer2_id_fkey(reg)').eq('driver_id', uid).in('status', ACTIVE).order('queue_pos').order('pickup_at'),
      supabase.from('vehicle_checks').select('id, items').eq('driver_id', uid).gte('created_at', midnight.toISOString()).order('created_at', { ascending: false }).limit(1)
      ]);
    } catch (e) { res = [{ error: e }]; }
    const err = res.find((r) => r.error)?.error;
    let base;
    if (err && isNetwork(err)) {
      // No signal: carry on with what this phone last had.
      const c = await recall(`driver-${uid}`);
      base = { shift: c?.shift ?? null, loads: c?.loads ?? [], checkedToday: !!c?.checkedToday && c?.day === midnight.toISOString() };
      setStale(c?.at ?? new Date(0).toISOString());
    } else {
      const [{ data: sh }, { data: ld }, { data: ck }] = res;
      base = { shift: sh?.[0] ?? null, loads: ld ?? [], checkedToday: !!ck?.length && ck[0].items?.brakes !== 'fault' };
      remember(`driver-${uid}`, { ...base, day: midnight.toISOString(), at: new Date().toISOString() });
      setStale(null);
    }
    await ready();
    const now = overlay(base, pending(uid), midnight);
    setShift(now.shift);
    setLoads(now.loads);
    setCheckedToday(now.checkedToday);
    setLoaded(true);
  }, [uid]);
  // Once saved items reach the server (or it refuses one), show the server's view again; also when signal is back.
  const queue = useOutbox(uid);
  const queueKey = queue.items.map((x) => x.id + (x.failed ? '!' : '')).join();
  const before = useRef(queueKey);
  useEffect(() => { if (queueKey !== before.current) refresh(); before.current = queueKey; }, [queueKey, refresh]);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.addEventListener) return undefined;
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, [refresh]);
  usePullRefresh(refresh);
  // Screens slide in and out like an app; the phone's back button returns to the start screen.
  const goTo = useCallback((s) => nav(() => setScreen(s), s === 'home' ? 'back' : 'forward'), []);
  useBack(screen !== 'home', () => setScreen('home'));

  useEffect(() => {
    refresh();
    const ch = supabase.channel('driver-' + uid)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loads', filter: `driver_id=eq.${uid}` }, (e) => {
        const l = e.new;
        if (l?.status === 'assigned') alertUser(`job-${l.id}`, 'New job', `${l.pickup_name} to ${l.drop_name}`);
        if (l?.status === 'cancelled') alertUser(`cancel-${l.id}`, 'Job cancelled', `${l.pickup_name} to ${l.drop_name}`);
        refresh();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [uid, refresh]);

  // Live location while on shift (app open): shares position and moves the job along by geofence.
  const loadsRef = useRef(loads);
  loadsRef.current = loads;
  useEffect(() => {
    if (!shift) return;
    let watcher;
    (async () => {
      const { status } = await withTimeout(Location.requestForegroundPermissionsAsync(), 15000, { status: 'denied' });
      if (status !== 'granted') return;
      watcher = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 50 },
        async (p) => {
          const { latitude: lat, longitude: lng, speed, heading } = p.coords;
          setPos({ lat, lng });
          // No signal: the position is simply not shared; the geofence still works and its steps are saved on the phone.
          supabase.from('driver_locations').upsert({ driver_id: uid, lat, lng, speed, heading, updated_at: new Date().toISOString() }).then(() => {}, () => {});
          const job = loadsRef.current[0];
          if (job) await geofence(uid, job, lat, lng, refresh);
        }
      );
    })();
    return () => watcher?.remove();
  }, [shift, uid, refresh]);

  const props = { uid, profile, shift, job: loads[0], loads, pos, refresh, go: goTo, checkedToday };
  return (
    <Shell>
      <OfflineBar uid={uid} stale={stale} />
      {screen === 'home' && (loaded ? <Home {...props} /> : <SkeletonList rows={2} />)}
      {screen === 'check' && <Check {...props} />}
      {screen === 'job' && <Job {...props} />}
      {screen === 'issue' && <Issue {...props} />}
      {screen === 'pod' && <Pod {...props} />}
      {screen === 'fuel' && <Fuel {...props} />}
      {screen === 'chat' && <Messages profile={profile} single onExit={() => goTo('home')} />}
    </Shell>
  );
}

// Loads where the phone has been seen inside the pickup area since arriving. Only those may be moved on
// automatically when the truck drives away: a driver who taps "I've arrived" while the phone's position is
// off (weak GPS, or the pin is at the wrong gate) must not be marked as departed straight away.
const seenAtPickup = new Set();
async function geofence(uid, job, lat, lng, refresh) {
  const toPickup = metres(lat, lng, job.pickup_lat, job.pickup_lng);
  const toDrop = metres(lat, lng, job.drop_lat, job.drop_lng);
  const g = job.geofence_m ?? 300;
  if (job.status === 'at_pickup' && toPickup < g) seenAtPickup.add(job.id);
  let next = null, type = null;
  const stop = nextStop(job);
  if (job.status === 'in_transit' && stop && !stop.arrived && metres(lat, lng, stop.lat, stop.lng) < g) {
    await send(uid, 'stop', { load_id: job.id, stop_no: stop.no, type: 'stop_arrived', lat, lng }, [], 5000);
    refresh();
    return;
  }
  if (job.status === 'assigned' && toPickup < g) { next = 'at_pickup'; type = 'arrived_pickup'; seenAtPickup.add(job.id); }
  else if (job.status === 'at_pickup' && toPickup > g * 1.5 && seenAtPickup.has(job.id)) { next = 'in_transit'; type = 'departed_pickup'; }
  else if (job.status === 'in_transit' && !stop && toDrop < g) { next = 'at_drop'; type = 'arrived_drop'; }
  if (!next) return;
  await send(uid, 'step', { load_id: job.id, status: next, type, lat, lng }, [], 5000);
  refresh();
}

const KIND = { stop: 'Stop step', step: 'Job step', pod: 'Proof of delivery', issue: 'Issue report', check: 'Vehicle check', fuel: 'Diesel fill', shift_start: 'Clock in', shift_end: 'Clock out' };

// Shows when there is no signal, what is still waiting on the phone, and anything the server refused.
function OfflineBar({ uid, stale }) {
  const { items, online, sending } = useOutbox(uid);
  const waiting = items.filter((x) => !x.failed);
  const failed = items.filter((x) => x.failed);
  const n = waiting.length;
  const things = `${n} thing${n === 1 ? '' : 's'}`;
  if (online && !stale && !n && !failed.length) return null;
  return (
    <>
      {(!online || stale || n > 0) && (
        <Card style={{ backgroundColor: online && !stale ? C.fill : C.warnb, borderColor: 'transparent', gap: 4 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: online && !stale ? C.ink : C.warn }}>
            {!online || stale ? 'No signal' : sending ? `Sending ${things}` : `${things} waiting to send`}
          </Text>
          <Text style={{ fontSize: 15, color: online && !stale ? C.mut : C.warn }}>
            {!online || stale
              ? `You can keep working. ${n ? `${things} saved on this phone ${n === 1 ? 'sends by itself' : 'send by themselves'}` : 'What you do is saved on this phone and sent'} when you have signal.${stale && new Date(stale).getTime() > 0 ? ` Jobs as at ${timeOf(stale)}.` : ''}`
              : 'Saved on this phone. They send by themselves.'}
          </Text>
          {online && !sending && n > 0 && <Btn title="Send now" kind="secondary" onPress={() => flush()} />}
        </Card>
      )}
      {failed.map((it) => (
        <Card key={it.id} style={{ backgroundColor: C.badb, borderColor: 'transparent', gap: 4 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: C.bad }}>{KIND[it.kind] ?? 'Item'} from {timeOf(it.at)} could not be sent</Text>
          <Text style={{ fontSize: 15, color: C.bad }}>{it.failed}</Text>
          <L>Tell your control room what it was, then remove it from this phone.</L>
          <View style={{ flexDirection: 'row' }}>
            <Btn title="Remove" kind="ghost" onPress={() => confirmAction('Remove from this phone?', 'It was not sent. Your control room will not see it.', 'Remove', () => remove(it.id))} />
          </View>
        </Card>
      ))}
    </>
  );
}
