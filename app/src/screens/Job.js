import { useEffect, useState } from 'react';
import { Linking, Text } from 'react-native';
import { supabase, hms, timeOf, C } from '../lib';
import { Btn, Card, ErrorText, H, L, Pill } from '../ui';
import { send, pending } from '../outbox';
import { nextStop } from '../stops';

const STAGE = {
  assigned: ['On the way to pickup', 'mut'], at_pickup: ['Waiting at pickup', 'warn'],
  in_transit: ['On the road', 'ok'], at_drop: ['Waiting at drop-off', 'warn']
};

function waze(lat, lng) {
  Linking.openURL(`https://waze.com/ul?ll=${lat},${lng}&navigate=yes`);
}
function gmaps(lat, lng) {
  Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`);
}

export default function Job({ uid, job, pos, refresh, go }) {
  const [arrivedAt, setArrivedAt] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!job) return;
    const type = job.status === 'at_pickup' ? 'arrived_pickup' : job.status === 'at_drop' ? 'arrived_drop' : null;
    if (!type) { setArrivedAt(null); return; }
    // Arrived without signal: the time is on this phone.
    const mine = pending(uid).find((x) => x.kind === 'step' && x.data.load_id === job.id && x.data.type === type);
    if (mine) { setArrivedAt(mine.at); return; }
    supabase.from('load_events').select('at').eq('load_id', job.id).eq('type', type).order('at', { ascending: false }).limit(1)
      .then(({ data }) => setArrivedAt(data?.[0]?.at ?? null));
  }, [job?.id, job?.status]);

  if (!job) {
    return (<><H>No active job</H><L>Your control room will add your next job here.</L><Btn title="Back" kind="ghost" onPress={() => go('home')} /></>);
  }

  async function move(status, type) {
    setBusy(true); setErr('');
    // Saved on the phone first, so it also works without signal; the time is the moment of the tap.
    const r = await send(uid, 'step', { load_id: job.id, status, type, lat: pos?.lat ?? null, lng: pos?.lng ?? null }, [], 8000);
    if (r.error) setErr(`Could not send. ${r.error}`);
    else if (r.sent && r.result === 'stale') setErr('This job had already moved on. Showing the latest.');
    await refresh();
    setBusy(false);
  }

  async function atStop(stop, type) {
    setBusy(true); setErr('');
    const r = await send(uid, 'stop', { load_id: job.id, stop_no: stop.no, type, lat: pos?.lat ?? null, lng: pos?.lng ?? null }, [], 8000);
    if (r.error) setErr(`Could not send. ${r.error}`);
    await refresh();
    setBusy(false);
  }

  const stop = job.status === 'in_transit' ? nextStop(job) : null;
  const toPickup = job.status === 'assigned';
  const waiting = arrivedAt ? (now - new Date(arrivedAt).getTime()) / 1000 : 0;
  const free = (job.free_wait_min ?? 120) * 60;
  const [label, tone] = STAGE[job.status] ?? ['', 'mut'];

  return (
    <>
      <Pill text={label} tone={tone} />
      <H>{toPickup || job.status === 'at_pickup' ? job.pickup_name : job.drop_name}</H>
      {Array.isArray(job.via) && job.via.length > 0 && <L>{`${job.via.length} stop${job.via.length > 1 ? 's' : ''} on the way to ${job.drop_name}`}</L>}
      <L>{job.ref}{job.po_number ? ` · ${job.po_number}` : ''} · {[job.goods, job.weight_t ? `${job.weight_t} t` : null].filter(Boolean).join(', ')}</L>

      {(job.status === 'at_pickup' || job.status === 'at_drop') && arrivedAt && (
        <Card style={{ alignItems: 'center' }}>
          <L>Waiting since {timeOf(arrivedAt)}</L>
          <Text style={{ fontSize: 48, fontWeight: '800', color: C.warn, fontVariant: ['tabular-nums'] }}>{hms(waiting)}</Text>
          <L style={{ textAlign: 'center' }}>{waiting > free ? 'Past the free time. The extra waiting is recorded for billing.' : `Free time is ${Math.round(free / 60)} min. Your control room and the client can see this timer.`}</L>
        </Card>
      )}

      {job.status === 'assigned' && (<>
        <Btn title="Navigate in Waze" onPress={() => waze(job.pickup_lat, job.pickup_lng)} />
        <Btn title="Navigate in Google Maps" kind="secondary" onPress={() => gmaps(job.pickup_lat, job.pickup_lng)} />
        <Btn title="I've arrived at pickup" kind="secondary" busy={busy} onPress={() => move('at_pickup', 'arrived_pickup')} />
        <L>The app also marks you as arrived when you reach the site.</L>
      </>)}
      {job.status === 'at_pickup' && (<>
        <Btn title="Loaded, start trip" busy={busy} onPress={() => move('in_transit', 'departed_pickup')} />
      </>)}
      {stop && (<>
        <Card>
          <L>{`Stop ${stop.no} of ${stop.total} · ${stop.kind === 'pickup' ? 'Collect here' : 'Drop off here'}`}</L>
          <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink }}>{stop.name}</Text>
          {stop.note ? <L>{stop.note}</L> : null}
          {stop.arrived && <Text style={{ fontSize: 32, fontWeight: '800', color: C.warn, fontVariant: ['tabular-nums'] }}>{hms((now - new Date(stop.arrived).getTime()) / 1000)}</Text>}
          {stop.arrived && <L>Waiting since {timeOf(stop.arrived)}</L>}
        </Card>
        {!stop.arrived && <Btn title="Navigate in Waze" onPress={() => waze(stop.lat, stop.lng)} />}
        {!stop.arrived && <Btn title="Navigate in Google Maps" kind="secondary" onPress={() => gmaps(stop.lat, stop.lng)} />}
        {!stop.arrived && <Btn title={`I've arrived at stop ${stop.no}`} kind="secondary" busy={busy} onPress={() => atStop(stop, 'stop_arrived')} />}
        {stop.arrived && <Btn title={stop.no < stop.total ? `Done here, on to stop ${stop.no + 1}` : 'Done here, on to the drop-off'} busy={busy} onPress={() => atStop(stop, 'stop_done')} />}
      </>)}
      {job.status === 'in_transit' && !stop && (<>
        <Btn title="Navigate in Waze" onPress={() => waze(job.drop_lat, job.drop_lng)} />
        <Btn title="Navigate in Google Maps" kind="secondary" onPress={() => gmaps(job.drop_lat, job.drop_lng)} />
        <Btn title="I've arrived at drop-off" kind="secondary" busy={busy} onPress={() => move('at_drop', 'arrived_drop')} />
      </>)}
      {job.status === 'at_drop' && <Btn title="Delivered: take proof of delivery" onPress={() => go('pod')} />}

      <Card>
        <L>Pickup</L><Text style={{ fontSize: 17, color: C.ink }}>{job.pickup_name}{job.pickup_at ? `, ${timeOf(job.pickup_at)}` : ''}</Text>
        <L>Drop-off</L><Text style={{ fontSize: 17, color: C.ink }}>{job.drop_name}</Text>
        {job.notes ? (<><L>Notes</L><Text style={{ fontSize: 17, color: C.ink }}>{job.notes}</Text></>) : null}
      </Card>
      <ErrorText text={err} />
      <Btn title="Report an issue" kind="secondary" onPress={() => go('issue')} />
      <Btn title="Back" kind="ghost" onPress={() => go('home')} />
    </>
  );
}
