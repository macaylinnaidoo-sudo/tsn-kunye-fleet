// Company figures for a transporter's admin (and for TSN Kunye platform admins, per company):
// profit, cost and service per truck, client and driver, and downloadable reports.
import { useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { supabase, C, FONT, BRAND } from '../lib';
import { Btn, Card, ErrorText, L, Notice, Pill, Pills, Section, SkeletonList, Stat, Grid, useLayout } from '../ui';
import { usePullRefresh } from '../native';
import { PERIODS, periodRange, totals, groupBy, byMonth, money, moneyShort, pct, hrs, loadsCsv, groupCsv, saveFile, fileStamp,
  openPrintable, clientScorecardHtml, companySummaryHtml } from '../report';

const WEB = Platform.OS === 'web';

export function useCompanyReport(companyId, period) {
  const [report, setReport] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);
  const range = periodRange(period);
  const load = useCallback(async () => {
    if (!companyId) return;
    setBusy(true); setErr('');
    const { data, error } = await supabase.rpc('company_report', { p_company: companyId, p_from: range.from, p_to: range.to });
    setBusy(false);
    if (error) { setErr(`Could not load the figures. ${error.message}`); return; }
    setReport(data);
  }, [companyId, range.from, range.to]);
  useEffect(() => { load(); }, [load]);
  return { report, err, busy, range, reload: load };
}

export function PeriodPicker({ value, onChange }) {
  return <Pills items={PERIODS} value={value} onChange={onChange} />;
}

const tone = (n) => (n == null ? 'mut' : n < 0 ? 'bad' : 'ok');

// One line of facts in a card: label over value, wrapping to the next line on a phone.
function Facts({ items }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 18, rowGap: 8 }}>
      {items.filter(Boolean).map(([label, value, color]) => (
        <View key={label} style={{ minWidth: 92 }}>
          <Text style={{ fontSize: 12, color: C.mut, fontFamily: FONT }}>{label}</Text>
          <Text style={{ fontSize: 16, fontWeight: '600', color: color ?? C.ink, fontFamily: FONT, fontVariant: ['tabular-nums'] }}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

// A thin bar for profit, scaled to the biggest profit or loss in the list. Text carries the number; the bar is a guide.
function Bar({ value, max }) {
  if (!max || value == null) return null;
  const w = Math.max(2, Math.round((Math.abs(value) / max) * 100));
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: C.fill, overflow: 'hidden' }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ width: `${w}%`, height: 6, borderRadius: 3, backgroundColor: value < 0 ? C.bad : C.ok }} />
    </View>
  );
}

function GroupCard({ g, by, max }) {
  const t = g.t;
  const idle = t.loads === 0;
  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ flex: 1, minWidth: 120, fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{g.name}</Text>
        {idle ? <Pill text="No loads in this period" tone="mut" /> : <Pill text={`${t.profit < 0 ? 'Loss' : 'Profit'} ${money(t.profit)}`} tone={tone(t.profit)} />}
      </View>
      {idle ? null : <Bar value={t.profit} max={max} />}
      {idle ? null : (
        <Facts items={[
          ['Loads', String(t.loads)],
          by !== 'client' && ['Km', Math.round(t.km).toLocaleString('en-ZA')],
          ['Income', money(t.revenue)],
          ['Cost', money(t.cost)],
          ['Margin', pct(t.margin), t.margin != null && t.margin < 10 ? (t.margin < 0 ? C.bad : C.warn) : undefined],
          by === 'truck' && ['Cost per km', t.costPerKm == null ? '–' : `R ${t.costPerKm.toFixed(2)}`],
          ['On time', pct(t.onTime)],
          ['Waiting over free time', hrs(t.detention)],
          by === 'client' && ['POD sign-off', hrs(t.podAvg)]
        ]} />
      )}
      {t.unpriced ? <L>{t.unpriced} load{t.unpriced > 1 ? 's' : ''} without a price, counted as cost only.</L> : null}
    </Card>
  );
}

// Overview: headline numbers and the money per truck, client and driver.
export function Overview({ data, onOpenReports }) {
  const { report, err, busy, range } = data;
  const [by, setBy] = useState('truck');
  const { desktop } = useLayout();
  usePullRefresh(data.reload);
  if (err) return <ErrorText text={err} />;
  if (!report) return <SkeletonList rows={4} />;
  const rows = report.loads ?? [];
  const t = totals(rows);
  const groups = groupBy(report, by);
  const max = Math.max(0, ...groups.map((g) => Math.abs(g.t.profit)));
  const losing = rows.filter((r) => r.profit != null && r.profit < 0).sort((a, b) => a.profit - b.profit).slice(0, 10);
  const months = byMonth(rows);
  const locked = report.analytics_module === false;

  return (
    <View style={{ gap: 14, opacity: busy ? 0.6 : 1 }}>
      <L>{range.label}. {rows.length ? `${rows.length} load${rows.length > 1 ? 's' : ''}, not counting cancelled ones.` : 'No loads in this period yet.'}</L>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Stat value={moneyShort(t.profit)} label="Profit" tone={t.profit < 0 ? 'bad' : 'ok'} />
        <Stat value={moneyShort(t.revenue)} label="Income" tone="red" />
        <Stat value={moneyShort(t.cost)} label="Running costs" />
        <Stat value={pct(t.margin)} label="Margin" tone={t.margin == null ? 'mut' : t.margin < 0 ? 'bad' : t.margin < 10 ? 'warn' : 'ok'} />
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Stat value={String(t.loads)} label="Loads" />
        <Stat value={pct(t.onTime)} label="On time at pickup" tone={t.onTime == null ? 'mut' : t.onTime < 80 ? 'warn' : 'ok'} />
        <Stat value={hrs(t.detention)} label="Waiting over free time" tone={t.detention > 0 ? 'warn' : 'mut'} />
        <Stat value={hrs(t.podAvg)} label="Average POD sign-off" />
      </View>
      {t.unpriced ? <Notice tone="warn" text={`${t.unpriced} load${t.unpriced > 1 ? 's have' : ' has'} no price yet. Add the price on the load, or set your rates under Account, Rates. Until then ${t.unpriced > 1 ? 'they count' : 'it counts'} as cost only.`} /> : null}
      {t.estimated ? <Notice tone="warn" text={`${t.estimated} load${t.estimated > 1 ? 's use' : ' uses'} your default costs because a truck's fuel use or a driver's pay is not set. Set them under Control room, Fleet, for exact figures.`} /> : null}
      {locked ? <Notice tone="warn" text="Profit per truck, client and driver is part of the Analytics add-on. Switch it on under Billing to see the breakdown and client scorecards." /> : (
        <>
          <Pills items={[['truck', 'Per truck'], ['client', 'Per client'], ['driver', 'Per driver']]} value={by} onChange={setBy} />
          <Grid>{groups.map((g) => <GroupCard key={g.key} g={g} by={by} max={max} />)}</Grid>
          {!groups.length ? <L>Nothing to show yet.</L> : null}
          {months.length > 1 ? (
            <Section title="Month by month" summary={`${months.length} months`} open={desktop}>
              {months.map((m) => (
                <View key={m.key} style={{ gap: 4, paddingVertical: 4 }}>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: C.ink, fontFamily: FONT }}>{m.label}</Text>
                  <Facts items={[['Loads', String(m.t.loads)], ['Income', money(m.t.revenue)], ['Cost', money(m.t.cost)], ['Profit', money(m.t.profit), m.t.profit < 0 ? C.bad : C.ok], ['Margin', pct(m.t.margin)]]} />
                </View>
              ))}
            </Section>
          ) : null}
          <Section title="Loads that lost money" summary={losing.length ? `${losing.length} in this period` : 'None, well done'} tone={losing.length ? 'bad' : undefined}>
            {losing.map((r) => (
              <View key={r.id} style={{ gap: 2, paddingVertical: 4 }}>
                <Text style={{ fontSize: 15, fontWeight: '600', color: C.ink, fontFamily: FONT }}>{r.ref} · {r.client}</Text>
                <L>{r.pickup} to {r.drop} · {r.truck ?? 'no truck'} · price {money(r.revenue)}, cost {money(r.cost)}, loss {money(r.profit)}</L>
              </View>
            ))}
            {!losing.length ? <L>No load cost more than its price.</L> : null}
          </Section>
        </>
      )}
      {onOpenReports ? <Btn title="Download reports" kind="secondary" onPress={onOpenReports} /> : null}
    </View>
  );
}

// Reports: spreadsheets (CSV, opens in Excel) and printable PDFs.
export function Reports({ data }) {
  const { report, err, range } = data;
  const [client, setClient] = useState(null);
  const [msg, setMsg] = useState('');
  if (err) return <ErrorText text={err} />;
  if (!report) return <SkeletonList rows={3} />;
  const locked = report.analytics_module === false;
  const clients = groupBy(report, 'client').filter((g) => g.key !== 'none' && g.t.loads);
  const co = (report.company ?? 'company').replace(/[^\w]+/g, '-');
  const stamp = fileStamp(range);

  // Audit log: record each report download (who, which report, which period). Never blocks the download.
  const logged = (name) => { supabase.rpc('log_event', { p_action: 'report_exported', p_details: { report: name, period: stamp } }).then(() => {}, () => {}); };
  async function csv(name, text) { setMsg(''); logged(name); await saveFile(`${co}-${name}-${stamp}.csv`, text); setMsg(WEB ? 'Downloaded. Open it in Excel or Google Sheets.' : ''); }
  function pdf(html, name) {
    setMsg(''); logged(name);
    if (!openPrintable(html)) setMsg(WEB ? 'Your browser blocked the report window. Allow pop-ups for this site and try again.' : 'Open the website on a computer to save PDF reports.');
  }

  return (
    <View style={{ gap: 14 }}>
      <L>{range.label}. Change the period at the top.</L>
      <Card style={{ gap: 10 }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Spreadsheets</Text>
        <L>For Excel or Google Sheets, or your accountant.</L>
        <Btn title="Every load with its costs and profit" kind="secondary" onPress={() => csv('loads', loadsCsv(report))} />
        {locked ? null : (<>
          <Btn title="Profit per truck" kind="secondary" onPress={() => csv('per-truck', groupCsv(groupBy(report, 'truck'), 'truck'))} />
          <Btn title="Profit per client" kind="secondary" onPress={() => csv('per-client', groupCsv(groupBy(report, 'client'), 'client'))} />
          <Btn title="Per driver" kind="secondary" onPress={() => csv('per-driver', groupCsv(groupBy(report, 'driver'), 'driver'))} />
        </>)}
      </Card>
      {locked ? <Notice tone="warn" text="PDF reports and client scorecards are part of the Analytics add-on. Switch it on under Billing." /> : (<>
        <Card style={{ gap: 10 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Management report (PDF)</Text>
          <L>Profit, income and costs, with tables per truck, client and driver. For your own management, not for clients.</L>
          <Btn title="Open management report" onPress={() => pdf(companySummaryHtml(report, range, BRAND), 'management-report')} />
        </Card>
        <Card style={{ gap: 10 }}>
          <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Client scorecard (PDF)</Text>
          <L>A service report to send a client: their loads, on-time %, waiting time and how fast they signed off deliveries. It never shows your costs or profit.</L>
          {clients.length ? <Pills items={clients.map((g) => [g.key, g.name])} value={client} onChange={setClient} /> : <L>No client loads in this period.</L>}
          {client ? <Btn title="Open client scorecard" onPress={() => pdf(clientScorecardHtml(report, client, range, BRAND), 'client-scorecard')} /> : null}
        </Card>
      </>)}
      <Notice text={msg} tone={/blocked|computer/.test(msg) ? 'warn' : 'ok'} />
      {WEB ? <L>In the report window tap "Save as PDF or print", then choose Save as PDF.</L> : null}
    </View>
  );
}

// Platform admin: pick any transporter and see its figures (used under Companies).
export default function CompanyAnalytics({ company }) {
  const [period, setPeriod] = useState('month');
  const [part, setPart] = useState('overview');
  const data = useCompanyReport(company.id, period);
  return (
    <View style={{ gap: 12, marginTop: 8 }}>
      <PeriodPicker value={period} onChange={setPeriod} />
      <Pills items={[['overview', 'Figures'], ['reports', 'Reports']]} value={part} onChange={setPart} />
      {part === 'overview' ? <Overview data={data} /> : <Reports data={data} />}
    </View>
  );
}

