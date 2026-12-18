import { useCallback, useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { supabase, metres } from '../lib';
import { alertUser, withTimeout } from '../permissions';
import { go as nav, useBack, usePullRefresh } from '../native';
import { SkeletonList } from '../ui';
import Home from '../screens/Home';
import Check from '../screens/Check';
import Job from '../screens/Job';
import Issue from '../screens/Issue';
import Pod from '../screens/Pod';
import Fuel from '../screens/Fuel';
import Messages from '../components/Messages';

const ACTIVE = ['assigned', 'at_pickup', 'in_transit', 'at_drop'];

export default function Driver({ uid, profile, Shell }) {
  const [shift, setShift] = useState(null);
  const [checkedToday, setCheckedToday] = useState(false);
  const [loads, setLoads] = useState([]);
  const [screen, setScreen] = useState('home');
  const [pos, setPos] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
    const [{ data: sh }, { data: ld }, { data: ck }] = await Promise.all([
      supabase.from('shifts').select('*').eq('driver_id', uid).is('ended_at', null).order('started_at', { ascending: false }).limit(1),
      supabase.from('loads').select('*, trucks(reg), trailer:trailers!loads_trailer_id_fkey(reg), trailer2:trailers!loads_trailer2_id_fkey(reg)').eq('driver_id', uid).in('status', ACTIVE).order('queue_pos').order('pickup_at'),
      supabase.from('vehicle_checks').select('id, items').eq('driver_id', uid).gte('created_at', midnight.toISOString()).order('created_at', { ascending: false }).limit(1)
    ]);
    setShift(sh?.[0] ?? null);
    setLoads(ld ?? []);
    setCheckedToday(!!ck?.length && ck[0].items?.brakes !== 'fault');
    setLoaded(true);
  }, [uid]);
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
          await supabase.from('driver_locations').upsert({ driver_id: uid, lat, lng, speed, heading, updated_at: new Date().toISOString() });
          const job = loadsRef.current[0];
          if (job) await geofence(job, lat, lng, refresh);
        }
      );
    })();
    return () => watcher?.remove();
  }, [shift, uid, refresh]);

  const props = { uid, profile, shift, job: loads[0], loads, pos, refresh, go: goTo, checkedToday };
  return (
    <Shell>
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
async function geofence(job, lat, lng, refresh) {
  const toPickup = metres(lat, lng, job.pickup_lat, job.pickup_lng);
  const toDrop = metres(lat, lng, job.drop_lat, job.drop_lng);
  const g = job.geofence_m ?? 300;
  if (job.status === 'at_pickup' && toPickup < g) seenAtPickup.add(job.id);
  let next = null, type = null;
  if (job.status === 'assigned' && toPickup < g) { next = 'at_pickup'; type = 'arrived_pickup'; seenAtPickup.add(job.id); }
  else if (job.status === 'at_pickup' && toPickup > g * 1.5 && seenAtPickup.has(job.id)) { next = 'in_transit'; type = 'departed_pickup'; }
  else if (job.status === 'in_transit' && toDrop < g) { next = 'at_drop'; type = 'arrived_drop'; }
  if (!next) return;
  await supabase.from('load_events').insert({ load_id: job.id, type, lat, lng });
  await supabase.from('loads').update({ status: next }).eq('id', job.id);
  refresh();
}
