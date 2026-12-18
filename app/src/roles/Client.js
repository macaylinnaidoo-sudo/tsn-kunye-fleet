import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { supabase } from '../lib';
import { alertUser } from '../permissions';
import { usePullRefresh } from '../native';
import { Btn, H, L, Pill, Eyebrow, SkeletonList, Grid } from '../ui';
import { LoadRow, Tabs } from '../components/common';
import LoadForm from '../components/LoadForm';
import LoadDetail from '../components/LoadDetail';
import Messages from '../components/Messages';
import { useUnread } from '../chat';
import { InvoiceList, InvoiceView } from '../components/Invoices';
import Repeats from '../components/Repeats';

export default function Client({ profile, Shell }) {
  const [tab, setTab] = useState('loads');
  const [open, setOpen] = useState(null);
  const [loads, setLoads] = useState(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [invoice, setInvoice] = useState(null);
  const [copy, setCopy] = useState(null);   // a load to book again
  const unread = useUnread();

  const refresh = useCallback(async () => {
    const { data } = await supabase.from('loads').select('*, driver:profiles!loads_driver_id_fkey(full_name), trucks(reg)')
      .eq('client_id', profile.company_id).order('created_at', { ascending: false }).limit(50);
    const closed = (l) => ['cancelled', 'approved', 'closed'].includes(l.status);
    setLoads((data ?? []).sort((a, b) => closed(a) - closed(b)));
  }, [profile.company_id]);
  usePullRefresh(refresh);

  // Repeating bookings: book the coming week (each day only once), then show them.
  useEffect(() => { supabase.rpc('repeat_loads_run').then(({ data }) => { if (data) refresh(); }, () => {}); }, [refresh]);

  useEffect(() => {
    refresh();
    const ch = supabase.channel('client-' + profile.id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'loads', filter: `client_id=eq.${profile.company_id}` }, (e) => {
        const l = e.new;
        const msg = { assigned: 'Truck assigned', in_transit: 'Truck on the way', delivered: 'Delivery note ready to approve' }[l?.status];
        if (msg) alertUser(`${l.status}-${l.id}`, msg, `${l.pickup_name} to ${l.drop_name}`);
        refresh();
      })
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [refresh, profile.id, profile.company_id]);

  const list = loads ?? [];
  const toApprove = list.filter((l) => l.status === 'delivered').length;
  return (
    <Shell wide>
      {open || chatOpen || invoice ? null : <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <View style={{ gap: 8 }}><Eyebrow text="CLIENT" /><H>{profile.companies?.name}</H><L>Book, track and approve your loads</L></View>
      </View>}
      {invoice ? (
        <InvoiceView id={invoice} onBack={() => setInvoice(null)} />
      ) : open ? (
        <LoadDetail id={open} profile={profile} onBack={() => { setOpen(null); refresh(); }} onBookAgain={(l) => { setOpen(null); setCopy(l); setTab('book'); }} />
      ) : (
        <>
          {chatOpen ? null : <Tabs bottom value={tab} onChange={setTab} tabs={[['loads', 'My loads', list.length || ''], ['messages', 'Messages', unread || ''], ['invoices', 'Invoices'], ['book', 'Book a truck']]} />}
          {tab === 'messages' && <Messages profile={profile} onDetail={setChatOpen} />}
          {tab === 'loads' && (
            <View style={{ gap: 10 }}>
              {toApprove > 0 && <Pill text={`${toApprove} delivery note${toApprove > 1 ? 's' : ''} to approve`} tone="warn" />}
              {loads === null ? <SkeletonList /> : <Grid>{list.map((l) => <LoadRow key={l.id} load={l} onPress={() => setOpen(l.id)} />)}</Grid>}
              {loads !== null && !list.length && <><L>No loads yet. Book your first truck and you can follow it here.</L><Btn title="Book a truck" onPress={() => setTab('book')} /></>}
              <Repeats refreshKey={list.length} onChange={refresh} />
            </View>
          )}
          {tab === 'invoices' && <InvoiceList onOpen={setInvoice} />}
          {tab === 'book' && <LoadForm key={copy?.id ?? 'new'} mode="client" profile={profile} copy={copy} onDone={() => { setCopy(null); setTab('loads'); refresh(); }} />}
        </>
      )}
    </Shell>
  );
}
