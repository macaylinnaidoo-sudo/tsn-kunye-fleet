// Repeating loads of the signed-in company: what repeats when, any problem, and a way to stop it.
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, confirmAction } from '../lib';
import { Btn, L, Section } from '../ui';

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ORDER = [1, 2, 3, 4, 5, 6, 0];
const dateText = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });

export function repeatText(r) {
  const days = ORDER.filter((d) => r.weekdays.includes(d)).map((d) => DAY[d]).join(', ');
  return `Every ${r.weekdays.length === 7 ? 'day' : days} at ${String(r.pickup_time).slice(0, 5)}${r.ends_on ? `, until ${dateText(r.ends_on)}` : ''}`;
}

export default function Repeats({ refreshKey, onChange }) {
  const [list, setList] = useState([]);
  const load = useCallback(async () => {
    const { data } = await supabase.from('load_repeats').select('*').eq('active', true).order('created_at');
    setList(data ?? []);
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);
  if (!list.length) return null;

  const stop = (r) => confirmAction('Stop repeating?', 'Loads already booked stay booked. Cancel any you no longer need.', 'Stop repeating', async () => {
    await supabase.from('load_repeats').update({ active: false }).eq('id', r.id);
    load(); onChange?.();
  });
  return (
    <Section icon="clock" title="Repeating loads" summary={`${list.length} active`}>
      {list.map((r) => {
        const t = r.template ?? {};
        const stops = Array.isArray(t.via) ? t.via.length : 0;
        return (
          <View key={r.id} style={{ gap: 4, paddingVertical: 8, borderBottomWidth: 1, borderColor: C.line }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: C.ink }}>{t.pickup_name} to {t.drop_name}{stops ? `, ${stops} stop${stops > 1 ? 's' : ''} on the way` : ''}</Text>
            <L>{repeatText(r)}{t.goods ? ` · ${t.goods}` : ''}</L>
            {r.last_error ? <Text style={{ fontSize: 15, color: C.bad }}>Could not book the last one: {r.last_error}</Text> : null}
            <View style={{ flexDirection: 'row' }}><Btn title="Stop repeating" kind="ghost" onPress={() => stop(r)} /></View>
          </View>
        );
      })}
    </Section>
  );
}
