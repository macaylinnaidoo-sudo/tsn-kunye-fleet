// Company admin: a transporter's management. Sees everything in its own company only:
// the money (profit per load, truck, client and driver), reports to download, the full control room
// (loads, drivers, trucks, customers, messages) and its own staff. TSN Kunye's platform admin is a separate profile (Admin.js).
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { STORE_APP } from '../lib';
import { Btn, Eyebrow, H, L } from '../ui';
import { Tabs } from '../components/common';
import { ControlBody } from './Control';
import { Overview, Reports, PeriodPicker, useCompanyReport } from '../components/Analytics';
import Team from '../components/Team';
import Invoices from '../components/Invoices';
import Activity from '../components/Activity';
import Billing, { BillingBanner, useBilling } from '../components/Billing';

const TITLES = { figures: 'Figures', ops: 'Control room', invoices: 'Invoices', reports: 'Reports', team: 'Team', activity: 'Activity' };

export default function Manager({ profile, Shell }) {
  const [tab, setTab] = useState('figures');
  const [period, setPeriod] = useState('month');
  const [detail, setDetail] = useState(false);
  const [billing, setBilling] = useState(false);
  const [b, refreshBilling, setB] = useBilling();
  useEffect(() => { const t = setInterval(refreshBilling, 10 * 60 * 1000); return () => clearInterval(t); }, [refreshBilling]);
  const locked = b && ['suspended', 'cancelled'].includes(b.status);
  const data = useCompanyReport(profile.company_id, period);
  // Fresh figures each time the admin comes back to them (loads may have moved in the control room).
  useEffect(() => { if (tab === 'figures' || tab === 'reports') data.reload(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  if (locked || billing) {
    return <Shell wide><Billing b={b} setB={setB} onBack={() => { setBilling(false); refreshBilling(); }} /></Shell>;
  }
  const hideHead = detail && (tab === 'ops' || tab === 'invoices');
  return (
    <Shell wide>
      {hideHead ? null : (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ gap: 8 }}><Eyebrow text="COMPANY ADMIN" /><H>{TITLES[tab]}</H><L>{profile.companies?.name}</L></View>
          {b ? <Btn title={STORE_APP ? 'Plan' : 'Billing'} kind="secondary" onPress={() => setBilling(true)} /> : null}
        </View>
      )}
      {hideHead ? null : <BillingBanner b={b} onOpen={() => setBilling(true)} />}
      <Tabs bottom value={tab} onChange={setTab} tabs={[['figures', 'Figures'], ['ops', 'Control room'], ['invoices', 'Invoices'], ['reports', 'Reports'], ['team', 'Team'], ['activity', 'Activity']]} />
      {tab === 'figures' || tab === 'reports' ? <PeriodPicker value={period} onChange={setPeriod} /> : null}
      {tab === 'figures' && <Overview data={data} onOpenReports={() => setTab('reports')} />}
      {tab === 'reports' && <Reports data={data} />}
      {tab === 'ops' && <ControlBody profile={profile} bottomTabs={false} onDetail={setDetail} />}
      {tab === 'invoices' && <Invoices company={profile.companies} onDetail={setDetail} />}
      {tab === 'team' && <Team profile={profile} />}
      {tab === 'activity' && <Activity />}
    </Shell>
  );
}
