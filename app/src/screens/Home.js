import { useState } from 'react';
import { View } from 'react-native';
import * as Location from 'expo-location';
import { timeOf, notify, confirmAction, signOut } from '../lib';
import { withTimeout } from '../permissions';
import { send, newId } from '../outbox';
import { Btn, Card, H, L, Pill, Eyebrow } from '../ui';
import { useUnread } from '../chat';

const STAGE = { assigned: 'Next job', at_pickup: 'At pickup', in_transit: 'On the road', at_drop: 'At drop-off' };

export default function Home({ uid, profile, shift, job, loads, refresh, go, checkedToday }) {
  const [busy, setBusy] = useState(false);
  const unread = useUnread();
  const first = (profile?.full_name || 'driver').split(' ')[0];
  const hour = new Date().getHours();
  const hello = hour < 4 ? 'Evening' : hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';

  async function clockIn() {
    setBusy(true);
    try {
      // Location is asked for, never forced (App Store 5.1.1(iv)): without it the driver taps the arrival buttons
      // on the job instead, and the control room does not see the truck on the map.
      // Some phone browsers never answer the location question, and a phone indoors can take minutes to get a fix.
      // Neither may keep the driver from clocking in: give up after a few seconds and clock in without a position.
      const { status } = await withTimeout(Location.requestForegroundPermissionsAsync(), 12000, { status: 'denied' });
      let p = null;
      if (status === 'granted') p = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced, timeout: 10000 }), 12000, null);
      else notify('Location is off', "You're clocked in. Your control room won't see you on the map, so tap the arrival buttons on each job yourself. You can turn location on under Account, Permissions.");
      // Works without signal too: the clock-in is saved on the phone and sent when there is signal.
      const r = await send(uid, 'shift_start', { shift_id: newId(), truck_id: job?.truck_id ?? null, lat: p?.coords.latitude ?? null, lng: p?.coords.longitude ?? null }, [], 8000);
      if (r.error) { notify('Could not clock in', r.error); return; }
      await refresh();
      if (!checkedToday) go('check');
    } finally { setBusy(false); }
  }

  async function clockOut() {
    confirmAction('Clock out?', 'Location sharing stops when you clock out.', 'Clock out', async () => {
      const r = await send(uid, 'shift_end', { shift_id: shift.id }, [], 8000);
      if (r.error) notify('Could not clock out', r.error);
      refresh();
    });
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
          <L>to {job.drop_name}{Array.isArray(job.via) && job.via.length ? `, ${job.via.length} stop${job.via.length > 1 ? 's' : ''} on the way` : ''}</L>
          <L>{[job.goods, job.weight_t ? `${job.weight_t} t` : null, job.trucks?.reg, job.trailer?.reg ? `trailer ${[job.trailer.reg, job.trailer2?.reg].filter(Boolean).join(' + ')}` : null].filter(Boolean).join(' · ')}</L>
          <Btn title={shift && !checkedToday ? 'Check the truck, then open job' : 'Open job'} kind={shift ? 'primary' : 'secondary'} onPress={() => (shift && checkedToday ? go('job') : !shift ? notify('Clock in first', 'Clock in and do your vehicle check, then open the job.') : go('check'))} />
        </Card>
      )}

      <Btn title={unread ? `Messages and calls (${unread} new)` : 'Message or call control room'} kind={unread ? 'primary' : 'secondary'} onPress={() => go('chat')} />
      <Btn title="Log diesel" kind="secondary" onPress={() => go('fuel')} />
      <Btn title="Report an issue" kind="secondary" onPress={() => go('issue')} />
      {shift && <Btn title="Clock out" kind="ghost" onPress={clockOut} />}
      {!shift && <Btn title="Sign out" kind="ghost" onPress={() => signOut()} />}
    </>
  );
}
