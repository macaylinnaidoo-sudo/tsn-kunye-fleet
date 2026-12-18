// Public tracking page for whoever receives the goods (fleet.tsnkunye.co.za/track/<token>). No login.
// Shows only what the 'track' function returns: progress, rough arrival time and the truck on a map while it is
// on the way. Updates every minute. Also: the share card the control room and client use to make the link.
import { useCallback, useEffect, useState } from 'react';
import { Image, Platform, Text, View } from 'react-native';
import { supabase, C, timeOf, logoUrl, SITE_URL, notify, confirmAction } from '../lib';
import { Btn, Card, H, L, Pill, Section, SkeletonList } from '../ui';
import FleetMap from './FleetMap';

const STEPS = [['departed_pickup', 'Collected'], ['arrived_drop', 'Truck arrived'], ['delivered', 'Delivered']];

function duration(min) {
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

export default function TrackPage({ token }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    const { data: d, error } = await supabase.functions.invoke('track', { body: { token } });
    if (error) {
      let msg = 'Tracking is not available right now. Try again soon.';
      try { msg = (await error.context.json()).error || msg; } catch { /* keep the general message */ }
      setErr(msg); return;
    }
    setErr(''); setData(d);
  }, [token]);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);

  if (err && !data) return <Card><H style={{ fontSize: 22 }}>Tracking link</H><L>{err}</L></Card>;
  if (!data) return <SkeletonList rows={3} />;
  if (data.status === 'cancelled') return <Card><H style={{ fontSize: 22 }}>Delivery {data.ref}</H><L>This delivery was cancelled. Contact the sender if you expected it.</L></Card>;

  const at = (type) => data.events?.filter((e) => e.type === type).slice(-1)[0]?.at;
  const done = ['delivered', 'approved', 'disputed', 'closed'].includes(data.status);
  const head = done ? `Delivered${data.delivered_at ? ` at ${timeOf(data.delivered_at)}` : ''}`
    : data.status === 'at_drop' ? 'The truck has arrived'
    : data.status === 'in_transit' ? 'On the way to you'
    : data.status === 'at_pickup' ? 'Being loaded at collection'
    : 'Being prepared';
  const eta = data.eta_min != null ? new Date(Date.now() + data.eta_min * 60000) : null;
  const logo = logoUrl(data.transporter?.brand_logo);
  return (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {logo ? <Image source={{ uri: logo }} style={{ width: 56, height: 56, borderRadius: 12 }} resizeMode="contain" accessibilityLabel={data.transporter?.name} /> : null}
        <View style={{ flex: 1 }}>
          <L>{`Delivery ${data.ref}${data.po_number ? ` · ${data.po_number}` : ''}`}</L>
          <H>{head}</H>
        </View>
      </View>
      <Card>
        {data.status === 'in_transit' && eta && <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink }}>{`Arrives in about ${duration(data.eta_min)} (around ${timeOf(eta.toISOString())})`}</Text>}
        {data.status === 'in_transit' && data.stops_before > 0 && <L>{`${data.stops_before} other stop${data.stops_before > 1 ? 's' : ''} first, so the time can change.`}</L>}
        {!done && data.status !== 'in_transit' && data.pickup_at && <L>{`Collection planned for ${timeOf(data.pickup_at)}`}</L>}
        <L>{`To: ${data.drop_name}`}</L>
        {data.goods ? <L>{`Goods: ${data.goods}`}</L> : null}
        <L>{`Transporter: ${data.transporter?.name ?? ''}`}</L>
      </Card>
      {data.position && (
        <FleetMap height={280} points={[
          { key: 'truck', lat: data.position.lat, lng: data.position.lng, title: 'The truck', subtitle: `Seen ${timeOf(data.position.at)}` },
          { key: 'drop', lat: data.drop_lat, lng: data.drop_lng, title: 'Delivery address' }
        ]} />
      )}
      <Card>
        {STEPS.map(([type, label]) => {
          const t = at(type);
          return (
            <View key={type} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
              <Text style={{ fontSize: 16, color: t ? C.ink : C.mut, fontWeight: t ? '700' : '400' }}>{label}</Text>
              <Text style={{ fontSize: 16, color: C.mut }}>{t ? timeOf(t) : 'Not yet'}</Text>
            </View>
          );
        })}
      </Card>
      <L style={{ textAlign: 'center' }}>Updates every minute. Live tracking by TSNK Fleet Management Solutions.</L>
    </View>
  );
}

// For the control room and the client, on a load: make, copy, share or turn off the receiver's link.
export function TrackShare({ loadId }) {
  const [token, setToken] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    supabase.from('load_tracking').select('token, revoked_at').eq('load_id', loadId).maybeSingle()
      .then(({ data }) => setToken(data && !data.revoked_at ? data.token : null));
  }, [loadId]);
  const url = token ? `${SITE_URL}/track/${token}` : '';
  async function make() {
    setBusy(true);
    const { data, error } = await supabase.rpc('tracking_link', { p_load: loadId });
    setBusy(false);
    if (error) return notify('Could not make the link', error.message);
    setToken(data);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); notify('Link copied', 'Paste it in an email, SMS or WhatsApp to the receiver.'); }
    catch { notify('Copy the link', url); }
  }
  async function share() {
    try { await navigator.share({ title: 'Track your delivery', text: 'Follow your delivery live:', url }); } catch { /* closed */ }
  }
  const off = () => confirmAction('Turn the link off?', 'Anyone with the link sees nothing any more. You can make a new link later.', 'Turn off', async () => {
    await supabase.rpc('tracking_off', { p_load: loadId });
    setToken(null);
  });
  const canShare = Platform.OS === 'web' && typeof navigator !== 'undefined' && !!navigator.share;
  return (
    <Section icon="share" title="Tracking link for the receiver" summary={token ? 'On' : 'Off'}>
      <L>A page without login that shows where this load is and roughly when it arrives. It does not show the driver, the truck registration or the price, and stops working 3 days after delivery.</L>
      {token ? (
        <>
          <Text selectable style={{ fontSize: 14, color: C.ink }}>{url}</Text>
          <Pill text="Link is on" tone="ok" />
          <Btn title="Copy link" onPress={copy} />
          {canShare && <Btn title="Share" kind="secondary" onPress={share} />}
          <Btn title="Turn link off" kind="ghost" onPress={off} />
        </>
      ) : <Btn title="Make a tracking link" kind="secondary" busy={busy} onPress={make} />}
    </Section>
  );
}
