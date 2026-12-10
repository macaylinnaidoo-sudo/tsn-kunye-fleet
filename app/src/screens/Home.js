import { useState } from 'react';
import { Alert, View } from 'react-native';
import * as Location from 'expo-location';
import { supabase, timeOf } from '../lib';
import { Btn, Card, H, L, Pill, Eyebrow } from '../ui';

const STAGE = { assigned: 'Next job', at_pickup: 'At pickup', in_transit: 'On the road', at_drop: 'At drop-off' };

export default function Home({ uid, profile, shift, job, loads, refresh, go, checkedToday }) {
  const [busy, setBusy] = useState(false);
  const first = (profile?.full_name || 'driver').split(' ')[0];
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';

  async function clockIn() {
    setBusy(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location needed', 'Turn on location for this app so your control room can see your jobs without phoning you.');
        return;
      }
      const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      await supabase.from('shifts').insert({ driver_id: uid, truck_id: job?.truck_id ?? null, start_lat: p.coords.latitude, start_lng: p.coords.longitude });
      await refresh();
      if (!checkedToday) go('check');
    } finally { setBusy(false); }
  }

  async function clockOut() {
    Alert.alert('Clock out?', 'Location sharing stops when you clock out.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clock out', style: 'destructive', onPress: async () => {
        await supabase.from('shifts').update({ ended_at: new Date().toISOString() }).eq('id', shift.id);
        refresh();
      } }
    ]);
  }

  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Eyebrow text="DRIVER" />
          <H>{hello}, {first}</H>
          <L>{job ? `${loads.length} job${loads.length > 1 ? 's' : ''} today. ${shift ? 'You\'re on shift.' : 'Clock in when you\'re ready.'}` : 'No jobs yet. Your control room will add them.'}</L>
        </View>
        <Pill text={shift ? 'On shift' : 'Off shift'} tone={shift ? 'ok' : 'mut'} />
      </View>

      {!shift && <Btn title="Clock in" onPress={clockIn} busy={busy} />}
      {shift && !checkedToday && (
        <Card>
          <L>Before your first trip</L>
          <H style={{ fontSize: 20 }}>Daily vehicle check</H>
          <Btn title="Start check" onPress={() => go('check')} />
        </Card>
      )}

      {job && (
        <Card>
          <L>{STAGE[job.status]}{job.pickup_at ? ` · ${timeOf(job.pickup_at)}` : ''}</L>
          <H style={{ fontSize: 20 }}>{job.pickup_name}</H>
          <L>to {job.drop_name}</L>
          <L>{[job.goods, job.weight_t ? `${job.weight_t} t` : null, job.trucks?.reg].filter(Boolean).join(' · ')}</L>
          <Btn title="Open job" kind={shift ? 'primary' : 'secondary'} onPress={() => (shift && checkedToday ? go('job') : !shift ? Alert.alert('Clock in first', 'Clock in and do your vehicle check, then open the job.') : go('check'))} />
        </Card>
      )}

      <Btn title="Report an issue" kind="secondary" onPress={() => go('issue')} />
      {shift && <Btn title="Clock out" kind="ghost" onPress={clockOut} />}
      {!shift && <Btn title="Sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />}
    </>
  );
}
