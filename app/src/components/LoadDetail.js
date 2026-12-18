import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, timeOf, hms, confirmAction, distanceText } from '../lib';
import { rand } from './RateCards';
import { BackLink, Btn, Card, ErrorText, Field, H, L, Pill, PillButton, Skeleton, SkeletonList, Section } from '../ui';
import { go, useBack, usePullRefresh } from '../native';
import { StatusPill, Photo, ago } from './common';
import FleetMap from './FleetMap';
import TripCost from './TripCost';
import { TrackShare } from './Track';

const EVENT = {
  assigned: 'Driver assigned', arrived_pickup: 'Arrived at pickup', departed_pickup: 'Left pickup',
  arrived_drop: 'Arrived at drop-off', departed_drop: 'Left drop-off', delivered: 'Delivered', note: 'Note',
  stop_arrived: 'Arrived at stop', stop_done: 'Left stop'
};
const eventText = (e, via) => (e.stop_no ? `${EVENT[e.type]} ${e.stop_no}${via?.[e.stop_no - 1]?.name ? ` (${via[e.stop_no - 1].name})` : ''}` : EVENT[e.type] ?? e.type);

// Trailer registrations after the truck, like " + GP 11 TR + GP 12 TR".
export const rigText = (l) => [l.trailer?.reg, l.trailer2?.reg].filter(Boolean).map((r) => ` + ${r}`).join('');

export default function LoadDetail({ id, profile, onBack, onBookAgain }) {
  const [load, setLoad] = useState(null);
  const [events, setEvents] = useState([]);
  const [pod, setPod] = useState(null);
  const [loc, setLoc] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [trucks, setTrucks] = useState([]);
  const [pick, setPick] = useState({ driver: null, truck: null, trailer: null, trailer2: null });
  const [trailers, setTrailers] = useState([]);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const role = profile.role;
  const ops = role === 'dispatcher' || role === 'manager' || role === 'admin';
  // The phone's back button closes this screen, like the Back link.
  useBack(true, onBack);
  const back = () => go(onBack, 'back');

  const load_ = useCallback(async () => {
    const { data: l } = await supabase.from('loads').select('*, driver:profiles!loads_driver_id_fkey(full_name), trucks(reg), trailer:trailers!loads_trailer_id_fkey(reg), trailer2:trailers!loads_trailer2_id_fkey(reg), client:companies!loads_client_id_fkey(name), transporter:companies!loads_transporter_id_fkey(name), customer:customers(name, contact_name, phone, email)').eq('id', id).single();
    setLoad(l);
    const [{ data: ev }, { data: p }] = await Promise.all([
      supabase.from('load_events').select('*').eq('load_id', id).order('at'),
      supabase.from('pods').select('*').eq('load_id', id).maybeSingle()
    ]);
    setEvents(ev ?? []);
    setPod(p ?? null);
    if (l?.driver_id) {
      const { data: d } = await supabase.from('driver_locations').select('*').eq('driver_id', l.driver_id).maybeSingle();
      setLoc(d ?? null);
    }
    if (ops && l) {
      const [{ data: dr }, { data: tr }, { data: tl }] = await Promise.all([
        supabase.from('profiles').select('id, full_name').eq('role', 'driver').eq('company_id', l.transporter_id).order('full_name'),
        supabase.from('trucks').select('id, reg, default_trailer_id').eq('company_id', l.transporter_id).order('reg'),
        supabase.from('trailers').select('id, reg, kind').eq('company_id', l.transporter_id).eq('archived', false).order('reg')
      ]);
      setDrivers(dr ?? []); setTrucks(tr ?? []); setTrailers(tl ?? []);
      setPick({ driver: l.driver_id, truck: l.truck_id, trailer: l.trailer_id, trailer2: l.trailer2_id });
    }
  }, [id, ops]);
  usePullRefresh(load_);

  useEffect(() => {
    load_();
    const ch = supabase.channel('load-' + id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loads', filter: `id=eq.${id}` }, load_)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'load_events', filter: `load_id=eq.${id}` }, load_)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pods', filter: `load_id=eq.${id}` }, load_)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [id, load_]);

  if (!load) return (
    <View style={{ gap: 14 }}>
      <BackLink onPress={back} />
      <Skeleton width="80%" height={28} />
      <SkeletonList rows={2} />
    </View>
  );

  async function assign() {
    if (!pick.driver) return setErr('Choose a driver.');
    setBusy(true); setErr('');
    const { error } = await supabase.from('loads').update({ driver_id: pick.driver, truck_id: pick.truck, trailer_id: pick.trailer, trailer2_id: pick.trailer2, status: load.status === 'requested' ? 'assigned' : load.status }).eq('id', id);
    if (!error) await supabase.from('load_events').insert({ load_id: id, type: 'assigned', driver_id: pick.driver });
    setBusy(false);
    if (error) setErr(error.message); else load_();
  }

  async function decide(decision) {
    if (decision === 'disputed' && !note.trim()) return setErr('Say what is wrong so the transporter can respond.');
    setBusy(true); setErr('');
    const a = await supabase.from('pods').update({ client_decision: decision, client_note: note.trim() || null, decided_at: new Date().toISOString() }).eq('id', pod.id);
    const b = a.error ? a : await supabase.from('loads').update({ status: decision === 'approved' ? 'approved' : 'disputed' }).eq('id', id);
    setBusy(false);
    if (a.error || b.error) setErr('That did not save. Check your connection and try again.');
    load_();
  }

  // Loads for the control room's own customers have no client on the app to approve the POD.
  async function close() {
    setBusy(true); setErr('');
    const { error } = await supabase.from('loads').update({ status: 'approved' }).eq('id', id);
    setBusy(false);
    if (error) setErr(error.message); else load_();
  }

  async function cancel() {
    setBusy(true); setErr('');
    const { error } = await supabase.from('loads').update({ status: 'cancelled' }).eq('id', id);
    setBusy(false);
    if (error) setErr('Could not cancel the load. Check your connection and try again.');
    load_();
  }

  // Waiting time at pickup and drop from the arrival and departure events.
  function waited(arrive, leave) {
    const a = events.find((e) => e.type === arrive), b = events.find((e) => e.type === leave);
    if (!a) return null;
    const end = b ? new Date(b.at) : (load.status === (arrive === 'arrived_pickup' ? 'at_pickup' : 'at_drop') ? new Date() : null);
    return end ? (end - new Date(a.at)) / 1000 : null;
  }
  const wPick = waited('arrived_pickup', 'departed_pickup');
  const wDrop = waited('arrived_drop', 'delivered');
  const c = pod?.ai_check;

  return (
    <View style={{ gap: 14 }}>
      <BackLink onPress={back} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <H style={{ fontSize: 22, flex: 1 }}>{load.pickup_name} to {load.drop_name}</H>
        <StatusPill status={load.status} />
      </View>
      <L>{[load.ref, load.po_number, load.goods, load.weight_t ? `${load.weight_t} t` : null, load.pickup_at ? `pickup ${timeOf(load.pickup_at)}` : null].filter(Boolean).join(' · ')}</L>
      <L>{load.customer ? `Customer: ${load.customer.name} (your own customer)` : `Client: ${load.client?.name ?? 'None'}`} · Transporter: {load.transporter?.name}</L>
      {ops && load.customer && (load.customer.contact_name || load.customer.phone || load.customer.email)
        ? <L>{[load.customer.contact_name, load.customer.phone, load.customer.email].filter(Boolean).join(' · ')}</L> : null}
      {profile?.role !== 'driver' && (load.quoted_price != null || load.distance_km != null) && (
        <L>{[load.distance_km != null ? distanceText(load.distance_km, load.distance_source, load.duration_min) : null,
          load.quoted_price != null ? `${rand(load.quoted_price)} excl. VAT (${load.price_note === 'Agreed price' ? 'agreed price' : load.price_note === 'Your agreed rate' ? 'client rate' : 'standard rate'})` : 'Price to be confirmed'].filter(Boolean).join(' · ')}</L>
      )}

      {Array.isArray(load.via) && load.via.length > 0 && (
        <Card>
          <L>{`${load.via.length} stop${load.via.length > 1 ? 's' : ''} on the way`}</L>
          {load.via.map((s, i) => {
            const done = events.find((e) => e.type === 'stop_done' && e.stop_no === i + 1);
            const here = events.find((e) => e.type === 'stop_arrived' && e.stop_no === i + 1);
            return (
              <View key={i} style={{ gap: 2 }}>
                <Text style={{ fontSize: 16, color: C.ink }}>{`${i + 1}. ${s.kind === 'pickup' ? 'Collect' : 'Drop off'}: ${s.name}`}</Text>
                <L>{done ? `Done, left ${timeOf(done.at)}` : here ? `Driver there since ${timeOf(here.at)}` : 'Not reached yet'}{s.note ? ` · ${s.note}` : ''}</L>
              </View>
            );
          })}
        </Card>
      )}
      {load.repeat_id ? <L>Part of a repeating booking.</L> : null}
      {(ops || role === 'client') && !['cancelled', 'closed'].includes(load.status) && <TrackShare loadId={id} />}

      {ops && <TripCost loadId={id} refreshKey={load.updated_at} />}

      {loc && ['assigned', 'at_pickup', 'in_transit', 'at_drop'].includes(load.status) && (
        <FleetMap height={260} points={[{ key: 'd', lat: loc.lat, lng: loc.lng, title: `${load.driver?.full_name ?? 'Driver'}${load.trucks?.reg ? `, ${load.trucks.reg}` : ''}`, subtitle: `Updated ${ago(loc.updated_at)}` }]} />
      )}

      {(wPick != null || wDrop != null) && (
        <Card>
          <L>Waiting time</L>
          {wPick != null && <Text style={{ fontSize: 17, color: C.ink }}>At pickup: {hms(wPick)}{wPick > load.free_wait_min * 60 ? `, ${Math.round(wPick / 60 - load.free_wait_min)} min billable` : ''}</Text>}
          {wDrop != null && <Text style={{ fontSize: 17, color: C.ink }}>At drop-off: {hms(wDrop)}{wDrop > load.free_wait_min * 60 ? `, ${Math.round(wDrop / 60 - load.free_wait_min)} min billable` : ''}</Text>}
        </Card>
      )}

      {ops && ['requested', 'assigned'].includes(load.status) && (
        <Card>
          <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink }}>Assign a driver, truck and trailer</Text>
          <L>Driver</L>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {drivers.map((d) => <Chip key={d.id} on={pick.driver === d.id} text={d.full_name || 'Driver'} onPress={() => setPick((p) => ({ ...p, driver: d.id }))} />)}
            {!drivers.length && <L>No drivers yet. Add them under Fleet.</L>}
          </View>
          <L>Truck</L>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {!trucks.length && <L>No trucks yet. Add them under Fleet.</L>}
            {trucks.map((t) => <Chip key={t.id} on={pick.truck === t.id} text={t.reg}
              onPress={() => setPick((p) => ({ ...p, truck: t.id, trailer: p.trailer ?? t.default_trailer_id ?? null }))} />)}
          </View>
          {!!trailers.length && (
            <>
              <L>Trailer</L>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <Chip on={!pick.trailer} text="None" onPress={() => setPick((p) => ({ ...p, trailer: null, trailer2: null }))} />
                {trailers.map((t) => <Chip key={t.id} on={pick.trailer === t.id} text={t.reg}
                  onPress={() => setPick((p) => ({ ...p, trailer: t.id, trailer2: p.trailer2 === t.id ? null : p.trailer2 }))} />)}
              </View>
              {pick.trailer && trailers.length > 1 && (
                <>
                  <L>Second trailer (interlink, optional)</L>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    <Chip on={!pick.trailer2} text="None" onPress={() => setPick((p) => ({ ...p, trailer2: null }))} />
                    {trailers.filter((t) => t.id !== pick.trailer).map((t) => <Chip key={t.id} on={pick.trailer2 === t.id} text={t.reg} onPress={() => setPick((p) => ({ ...p, trailer2: t.id }))} />)}
                  </View>
                </>
              )}
            </>
          )}
          <Btn title={load.driver_id ? 'Save changes' : 'Assign driver'} onPress={assign} busy={busy} />
        </Card>
      )}

      <Section icon="clock" title="Timeline" summary={events.length ? `${eventText(events[events.length - 1], load.via)}, ${timeOf(events[events.length - 1].at)}` : `Booked ${timeOf(load.created_at)}`}>
        <Text style={{ fontSize: 16, color: C.ink }}>{timeOf(load.created_at)}  Booked</Text>
        {events.map((e) => (
          <Text key={e.id} style={{ fontSize: 16, color: C.ink }}>{timeOf(e.at)}  {eventText(e, load.via)}
            {/* Done without signal: the time is when the driver did it, and it reached the office later. */}
            {e.received_at && new Date(e.received_at) - new Date(e.at) > 5 * 60000 ? <Text style={{ color: C.mut }}>{`  (no signal, sent ${timeOf(e.received_at)})`}</Text> : null}
          </Text>
        ))}
        {load.driver?.full_name && <L>Driver: {load.driver.full_name}{load.trucks?.reg ? ` · ${load.trucks.reg}` : ''}{rigText(load)}</L>}
      </Section>

      {pod && (
        <Card>
          <L>Proof of delivery</L>
          <Text style={{ fontSize: 16, color: C.ink }}>Received by {pod.receiver_name}{pod.seal_no ? ` · seal ${pod.seal_no}` : ''}</Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{(pod.photos ?? []).map((p) => <Photo key={p} path={p} />)}</View>
          {pod.ai_status === 'pending' && <Pill text="Checking the delivery note…" tone="mut" />}
          {pod.ai_status === 'clean' && <Pill text="Delivery note looks fine" tone="ok" />}
          {pod.ai_status === 'exceptions' && <Pill text="Delivery note: please check" tone="warn" />}
          {pod.ai_status === 'error' && <Pill text="Not checked automatically: check by eye" tone="mut" />}
          {c?.summary ? <Text style={{ fontSize: 15, color: C.ink }}>{c.summary}</Text> : null}
          {(c?.exceptions ?? []).map((x, i) => <Text key={i} style={{ fontSize: 15, color: C.warn }}>• {x}</Text>)}
          {pod.client_decision && <Pill text={pod.client_decision === 'approved' ? 'Approved by client' : 'Disputed by client'} tone={pod.client_decision === 'approved' ? 'ok' : 'bad'} />}
          {pod.client_note ? <L>Client note: {pod.client_note}</L> : null}
          {(role === 'client' || role === 'admin') && !pod.client_decision && (
            <View style={{ gap: 10 }}>
              <L>Check the photos, then approve the delivery or report a problem.</L>
              <Btn title="Approve delivery" onPress={() => decide('approved')} busy={busy} />
              <Field label="Something wrong? Say what (needed to dispute)" value={note} onChangeText={setNote} placeholder="Two coils damaged" />
              <Btn title="Dispute delivery" kind="secondary" onPress={() => decide('disputed')} busy={busy} />
            </View>
          )}
        </Card>
      )}

      {ops && !load.client_id && load.status === 'delivered' && (
        <Card>
          <L>This customer is not on the app. Check the delivery note photos, then mark the load complete.</L>
          <Btn title="Mark delivery complete" onPress={close} busy={busy} />
        </Card>
      )}

      <ErrorText text={err} />
      {onBookAgain && <Btn title="Book again" kind="secondary" onPress={() => onBookAgain(load)} />}
      {((role === 'client' && load.status === 'requested') || (ops && ['requested', 'assigned'].includes(load.status))) && (
        <Btn title="Cancel load" kind="ghost" onPress={() => confirmAction('Cancel this load?', 'The driver and the other company are told it is cancelled.', 'Cancel load', cancel)} />
      )}
    </View>
  );
}

function Chip({ on, text, onPress }) {
  return <PillButton on={on} text={text} onPress={onPress} />;
}
