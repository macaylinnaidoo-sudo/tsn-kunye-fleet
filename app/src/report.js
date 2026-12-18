// Company figures: periods, totals per truck / client / driver, and downloadable reports (CSV and printable PDF).
// The numbers come from the company_report() database function, which only answers a company's own admin
// and TSN Kunye platform admins.
import { Platform, Share } from 'react-native';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const MONTH = (d) => d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });

// Period choices: [key, label]. periodRange(key) gives { from, to, label } as YYYY-MM-DD.
export const PERIODS = [['month', 'This month'], ['last', 'Last month'], ['3m', 'Last 3 months'], ['year', 'This year']];
export function periodRange(key, now = new Date()) {
  const y = now.getFullYear(); const m = now.getMonth();
  if (key === 'last') { const a = new Date(y, m - 1, 1); const b = new Date(y, m, 0); return { from: iso(a), to: iso(b), label: MONTH(a) }; }
  if (key === '3m') { const a = new Date(y, m - 2, 1); return { from: iso(a), to: iso(now), label: `${MONTH(a)} to ${MONTH(now)}` }; }
  if (key === 'year') { const a = new Date(y, 0, 1); return { from: iso(a), to: iso(now), label: `${y} so far` }; }
  const a = new Date(y, m, 1); return { from: iso(a), to: iso(now), label: `${MONTH(a)} so far` };
}

export const money = (n) => (n == null || isNaN(n) ? '–' : `${n < 0 ? '-' : ''}R ${Math.abs(Math.round(n)).toLocaleString('en-ZA')}`);
// Short money for big tiles on a phone: R63k, R1.2m.
export function moneyShort(n) {
  if (n == null || isNaN(n)) return '–';
  const a = Math.abs(n); const sign = n < 0 ? '-' : '';
  if (a >= 1e6) return `${sign}R${(a / 1e6).toFixed(a >= 1e7 ? 0 : 1)}m`;
  if (a >= 1e4) return `${sign}R${Math.round(a / 1e3)}k`;
  return `${sign}R${Math.round(a).toLocaleString('en-ZA').replace(/\s/g, '\u00a0')}`;
}
export const pct = (n) => (n == null || isNaN(n) ? '–' : `${Math.round(n)}%`);
export const hrs = (n) => (n == null || isNaN(n) ? '–' : `${Math.round(n * 10) / 10} h`);
const num = (v) => (v == null ? null : Number(v));

// Totals for a list of report rows.
export function totals(rows) {
  const t = { loads: rows.length, km: 0, revenue: 0, cost: 0, profit: 0, priced: 0, unpriced: 0, estimated: 0,
    onTimeYes: 0, onTimeKnown: 0, detention: 0, detentionLoads: 0, podSum: 0, podN: 0, delivered: 0 };
  for (const r of rows) {
    t.km += num(r.km) ?? 0;
    t.cost += num(r.cost) ?? 0;
    if (r.revenue != null) { t.priced += 1; t.revenue += num(r.revenue); t.profit += num(r.profit) ?? 0; } else t.unpriced += 1;
    if (r.estimated) t.estimated += 1;
    if (r.on_time != null) { t.onTimeKnown += 1; if (r.on_time) t.onTimeYes += 1; }
    if (num(r.detention_h) > 0) { t.detention += num(r.detention_h); t.detentionLoads += 1; }
    if (r.pod_turnaround_h != null) { t.podSum += num(r.pod_turnaround_h); t.podN += 1; }
    if (r.delivered_at) t.delivered += 1;
  }
  // Margin only over loads that have a price, so unpriced loads don't make it look worse than it is.
  const pricedCost = rows.filter((r) => r.revenue != null).reduce((s, r) => s + (num(r.cost) ?? 0), 0);
  t.margin = t.revenue > 0 ? ((t.revenue - pricedCost) / t.revenue) * 100 : null;
  t.onTime = t.onTimeKnown ? (t.onTimeYes / t.onTimeKnown) * 100 : null;
  t.podAvg = t.podN ? t.podSum / t.podN : null;
  t.costPerKm = t.km > 0 ? t.cost / t.km : null;
  return t;
}

// Group rows: by 'truck', 'client' or 'driver'. Trucks and drivers with no loads are listed too, so idle ones show.
export function groupBy(report, by) {
  const rows = report?.loads ?? [];
  const key = { truck: (r) => r.truck_id ?? 'none', client: (r) => r.client_key, driver: (r) => r.driver_id ?? 'none' }[by];
  const name = { truck: (r) => r.truck ?? 'No truck yet', client: (r) => r.client, driver: (r) => r.driver ?? 'No driver yet' }[by];
  const map = new Map();
  if (by === 'truck') for (const t of report?.trucks ?? []) map.set(t.id, { key: t.id, name: t.reg, rows: [] });
  if (by === 'driver') for (const d of report?.drivers ?? []) map.set(d.id, { key: d.id, name: d.name || 'Driver', rows: [] });
  for (const r of rows) {
    const k = key(r);
    if (!map.has(k)) map.set(k, { key: k, name: name(r), rows: [] });
    map.get(k).rows.push(r);
  }
  return [...map.values()].map((g) => ({ ...g, t: totals(g.rows) }))
    .sort((a, b) => (b.t.profit - a.t.profit) || (b.t.loads - a.t.loads) || a.name.localeCompare(b.name));
}

// Monthly totals, oldest first.
export function byMonth(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = String(r.day).slice(0, 7);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, rs]) => ({ key: k, label: MONTH(new Date(`${k}-01T12:00:00`)), t: totals(rs) }));
}

// ---------- CSV ----------
const cell = (v) => {
  const s = v == null ? '' : String(v);
  // Quote everything with separators, and stop spreadsheet formulas sneaking in from typed text.
  const safe = /^[=+\-@]/.test(s) && isNaN(Number(s)) ? `'${s}` : s;
  return /[",\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export function toCsv(header, rows) {
  return [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
}
const yesNo = (b) => (b == null ? '' : b ? 'Yes' : 'No');
const r2 = (n) => (n == null ? '' : Math.round(Number(n) * 100) / 100);

export function loadsCsv(report) {
  return toCsv(
    ['Load', 'Date', 'Status', 'Client', 'PO number', 'From', 'To', 'Truck', 'Driver', 'Km', 'Price (R)', 'Diesel (R)', 'Maintenance (R)',
      'Driver pay (R)', 'Tolls (R)', 'Other (R)', 'Total cost (R)', 'Profit (R)', 'Margin %', 'Cost uses defaults', 'On time at pickup',
      'Minutes late', 'Waiting over free time (h)', 'Delivered', 'Client signed off', 'POD sign-off (h)'],
    (report?.loads ?? []).map((r) => [r.ref, String(r.day).slice(0, 10), r.status, r.client, r.po_number, r.pickup, r.drop, r.truck, r.driver,
      r2(r.km), r2(r.revenue), r2(r.fuel), r2(r.maintenance), r2(r.driver_cost), r2(r.tolls), r2(r.other), r2(r.cost), r2(r.profit), r2(r.margin_pct),
      yesNo(r.estimated), yesNo(r.on_time), r.late_min ?? '', r2(r.detention_h), r.delivered_at ? String(r.delivered_at).slice(0, 16).replace('T', ' ') : '',
      r.signed_off_at ? String(r.signed_off_at).slice(0, 16).replace('T', ' ') : '', r2(r.pod_turnaround_h)])
  );
}
export function groupCsv(groups, by) {
  const first = { truck: 'Truck', client: 'Client', driver: 'Driver' }[by];
  return toCsv(
    [first, 'Loads', 'Km', 'Income (R)', 'Cost (R)', 'Profit (R)', 'Margin %', 'Cost per km (R)', 'On time %', 'Waiting over free time (h)', 'Average POD sign-off (h)', 'Loads without a price'],
    groups.map((g) => [g.name, g.t.loads, r2(g.t.km), r2(g.t.revenue), r2(g.t.cost), r2(g.t.profit), r2(g.t.margin), r2(g.t.costPerKm),
      r2(g.t.onTime), r2(g.t.detention), r2(g.t.podAvg), g.t.unpriced])
  );
}

// Save a file: a download on the website, the share sheet on the phone app.
export async function saveFile(name, text, type = 'text/csv') {
  if (WEB) {
    const blob = new Blob([type === 'text/csv' ? '﻿' + text : text], { type: `${type};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return true;
  }
  await Share.share({ title: name, message: text });
  return true;
}
export const fileStamp = (range) => `${range.from}_to_${range.to}`;

// ---------- Printable reports (Save as PDF from the print window) ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function page(title, body, brand) {
  const red = /^#[0-9a-f]{6}$/i.test(brand?.color ?? '') ? brand.color : '#d81f26';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  @page { size: A4; margin: 14mm; }
  body { font: 12px/1.45 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1c1c1e; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid ${red}; padding-bottom: 10px; margin-bottom: 16px; }
  h1 { font-size: 22px; margin: 0; } h2 { font-size: 15px; margin: 22px 0 8px; }
  .muted { color: #6b6b70; } .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .tile { border: 1px solid #e5e5ea; border-radius: 10px; padding: 10px; } .tile b { display: block; font-size: 18px; color: ${red}; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid #ececf0; vertical-align: top; }
  th { font-size: 11px; color: #6b6b70; font-weight: 600; } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  .bad { color: #c62828; } footer { margin-top: 24px; font-size: 10px; color: #8e8e93; }
  .noprint { margin: 16px 0; } @media print { .noprint { display: none; } }
  </style></head><body>
  <div class="noprint"><button onclick="window.print()" style="font-size:15px;padding:10px 18px;border-radius:999px;border:0;background:${red};color:#fff">Save as PDF or print</button></div>
  ${body}
  <footer>Made with TSNK Fleet Management Solutions on ${esc(new Date().toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' }))}.</footer>
  </body></html>`;
}
export function openPrintable(html) {
  if (!WEB) return false;
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* the button on the page still works */ } }, 400);
  return true;
}

// Scorecard for one client. It goes to the client, so it shows service only: never the transporter's costs or profit.
export function clientScorecardHtml(report, clientKey, range, brand) {
  const rows = (report?.loads ?? []).filter((r) => r.client_key === clientKey);
  const t = totals(rows);
  const name = rows[0]?.client ?? 'Client';
  const body = `<header><div><div class="muted">${esc(report?.company ?? '')}</div><h1>Service report for ${esc(name)}</h1></div>
    <div class="muted">${esc(range.label)}<br>${esc(range.from)} to ${esc(range.to)}</div></header>
    <div class="tiles">
      <div class="tile"><b>${t.loads}</b>Loads</div>
      <div class="tile"><b>${pct(t.onTime)}</b>On time at pickup</div>
      <div class="tile"><b>${hrs(t.detention)}</b>Waiting over free time</div>
      <div class="tile"><b>${hrs(t.podAvg)}</b>Average time to sign off the POD</div>
    </div>
    <h2>Loads</h2>
    <table><tr><th>Load</th><th>Date</th><th>Route</th><th>PO</th><th>Status</th><th>On time</th><th class="n">Waiting over free time</th><th class="n">POD sign-off</th></tr>
    ${rows.map((r) => `<tr><td>${esc(r.ref)}</td><td>${esc(String(r.day).slice(0, 10))}</td><td>${esc(r.pickup)} to ${esc(r.drop)}</td><td>${esc(r.po_number ?? '')}</td>
      <td>${esc(STATUS_WORD[r.status] ?? r.status)}</td><td>${r.on_time == null ? '–' : r.on_time ? 'Yes' : `<span class="bad">${r.late_min} min late</span>`}</td>
      <td class="n">${num(r.detention_h) > 0 ? hrs(r.detention_h) : '–'}</td><td class="n">${hrs(r.pod_turnaround_h)}</td></tr>`).join('')}
    </table>
    <p class="muted">On time: the truck arrived at pickup no later than 30 minutes after the booked time. Waiting over free time: hours at pickup and drop-off beyond the free waiting time on the booking. POD sign-off: hours from delivery until the delivery note was approved in the app.</p>`;
  return page(`Service report ${name} ${range.from} to ${range.to}`, body, brand);
}

// Management summary: the company's money and service for the period, per truck, client and driver.
export function companySummaryHtml(report, range, brand) {
  const rows = report?.loads ?? [];
  const t = totals(rows);
  const table = (by, first) => {
    const gs = groupBy(report, by);
    return `<table><tr><th>${first}</th><th class="n">Loads</th><th class="n">Km</th><th class="n">Income</th><th class="n">Cost</th><th class="n">Profit</th><th class="n">Margin</th><th class="n">On time</th><th class="n">Waiting</th></tr>
      ${gs.map((g) => `<tr><td>${esc(g.name)}</td><td class="n">${g.t.loads}</td><td class="n">${Math.round(g.t.km).toLocaleString('en-ZA')}</td><td class="n">${money(g.t.revenue)}</td><td class="n">${money(g.t.cost)}</td>
        <td class="n ${g.t.profit < 0 ? 'bad' : ''}">${money(g.t.profit)}</td><td class="n">${pct(g.t.margin)}</td><td class="n">${pct(g.t.onTime)}</td><td class="n">${hrs(g.t.detention)}</td></tr>`).join('')}</table>`;
  };
  const body = `<header><div><div class="muted">Management report</div><h1>${esc(report?.company ?? '')}</h1></div>
    <div class="muted">${esc(range.label)}<br>${esc(range.from)} to ${esc(range.to)}</div></header>
    <div class="tiles">
      <div class="tile"><b>${money(t.profit)}</b>Profit</div><div class="tile"><b>${money(t.revenue)}</b>Income</div>
      <div class="tile"><b>${money(t.cost)}</b>Running costs</div><div class="tile"><b>${pct(t.margin)}</b>Margin</div>
      <div class="tile"><b>${t.loads}</b>Loads</div><div class="tile"><b>${pct(t.onTime)}</b>On time at pickup</div>
      <div class="tile"><b>${hrs(t.detention)}</b>Waiting over free time</div><div class="tile"><b>${hrs(t.podAvg)}</b>Average POD sign-off</div>
    </div>
    ${t.unpriced ? `<p class="muted">${t.unpriced} load${t.unpriced > 1 ? 's have' : ' has'} no price yet, so ${t.unpriced > 1 ? 'they count' : 'it counts'} as cost only.</p>` : ''}
    ${t.estimated ? `<p class="muted">${t.estimated} load${t.estimated > 1 ? 's use' : ' uses'} company default costs because a truck's fuel use or a driver's pay is not set yet.</p>` : ''}
    <h2>Per truck</h2>${table('truck', 'Truck')}
    <h2>Per client</h2>${table('client', 'Client')}
    <h2>Per driver</h2>${table('driver', 'Driver')}`;
  return page(`Management report ${report?.company ?? ''} ${range.from} to ${range.to}`, body, brand);
}

const STATUS_WORD = { requested: 'Waiting for a driver', assigned: 'Driver assigned', at_pickup: 'At pickup', in_transit: 'On the road',
  at_drop: 'At drop-off', delivered: 'Delivered', approved: 'Approved', disputed: 'Disputed', cancelled: 'Cancelled' };
