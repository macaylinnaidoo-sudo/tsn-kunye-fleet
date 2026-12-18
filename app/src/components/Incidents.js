// Office: traffic fines (who was driving, discount and due dates, paid, nominated, disputed) and incidents
// (accidents, damage, theft, hijacking, with police case, insurance claim, costs and photos).
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, timeOf, uploadPhoto, confirmAction } from '../lib';
import { Btn, Card, ErrorText, Field, L, Pill, Pills } from '../ui';
import { Photo } from './common';
import { rand } from './RateCards';
import { takePhoto } from '../screens/Check';

const num = (s) => (String(s ?? '').trim() === '' ? null : Number(String(s).replace(/\s/g, '').replace(',', '.')));
const today = () => new Date().toISOString().slice(0, 10);
const days = (d) => Math.round((new Date(`${d}T00:00:00`) - new Date(`${today()}T00:00:00`)) / 864e5);
const okDate = (s) => !s.trim() || /^\d{4}-\d{2}-\d{2}$/.test(s.trim());
// "2026-12-18 14:30" or "2026-12-18" (noon) as SAST.
function when(s) {
  const t = s.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return `${t}T12:00:00+02:00`;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}$/.test(t)) { const [d, h] = t.split(/[ T]/); return `${d}T${h.padStart(5, '0')}:00+02:00`; }
  return null;
}

const FINE_STATUS = { open: ['Open', 'warn'], nominated: ['Driver nominated', 'mut'], paid: ['Paid', 'ok'], disputed: ['Disputed', 'mut'], cancelled: ['Cancelled', 'mut'] };
const MATCH = { shift: 'on shift in this truck', load: 'on a load with this truck', manual: 'set by the office' };
const KINDS = [['accident', 'Accident'], ['damage', 'Damage'], ['theft', 'Theft'], ['hijacking', 'Hijacking'], ['injury', 'Injury'], ['near_miss', 'Near miss'], ['other', 'Other']];
const KIND = Object.fromEntries(KINDS);
const INC_STATUS = { open: ['Open', 'warn'], with_insurer: ['With the insurer', 'mut'], closed: ['Closed', 'ok'] };
// A driver's issue report becomes this kind of incident.
export const ISSUE_TO_INCIDENT = { Accident: 'accident', 'Load damage': 'damage' };

function AddFine({ companyId, trucks, onAdded }) {
  const [f, setF] = useState({ truck: trucks.length === 1 ? trucks[0].id : null, at: '', place: '', offence: '', notice: '', authority: '', amount: '', discount: '', due: '' });
  const [photo, setPhoto] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  async function add() {
    setErr('');
    const at = when(f.at), amount = num(f.amount);
    if (!f.truck) return setErr('Choose the truck on the notice.');
    if (!at) return setErr('Type the date and time on the notice, like 2026-12-18 14:30.');
    if (!f.offence.trim()) return setErr('Say what the fine is for, like "Speeding 98 in 80".');
    if (amount == null || isNaN(amount) || amount < 0) return setErr('Type the amount in rand, like 750.');
    if (!okDate(f.discount) || !okDate(f.due)) return setErr('Use the date format 2026-12-18.');
    setBusy(true);
    try {
      const doc_path = photo ? await uploadPhoto((await supabase.auth.getUser()).data.user.id, photo, 'fine') : null;
      const { error } = await supabase.from('fines').insert({ company_id: companyId, truck_id: f.truck, offence_at: at, place: f.place.trim() || null,
        offence: f.offence.trim(), notice_no: f.notice.trim() || null, authority: f.authority.trim() || null, amount,
        discount_until: f.discount.trim() || null, due_date: f.due.trim() || null, doc_path });
      if (error) throw error;
      setF((x) => ({ ...x, at: '', place: '', offence: '', notice: '', authority: '', amount: '', discount: '', due: '' })); setPhoto(null); onAdded();
    } catch (e) { setErr(`Could not save. ${e.message}`); } finally { setBusy(false); }
  }
  return (
    <Card style={{ gap: 10 }}>
      <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>Add a fine</Text>
      <L>The app finds who was driving the truck at that time.</L>
      <Pills items={trucks.map((t) => [t.id, t.reg])} value={f.truck} onChange={set('truck')} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {[['Date and time on the notice', 'at', '2026-12-18 14:30'], ['What for', 'offence', 'Speeding 98 in 80'], ['Amount (R)', 'amount', '750', 'decimal-pad'],
          ['Where (optional)', 'place', 'N1 Midrand'], ['Notice number (optional)', 'notice', '02-4021-123456789'], ['Issued by (optional)', 'authority', 'JMPD'],
          ['Discount until (optional)', 'discount', '2027-01-10'], ['Pay by (optional)', 'due', '2027-02-10']].map(([label, k, ph, kb]) => (
          <View key={k} style={{ flexGrow: 1, flexBasis: 160 }}><Field label={label} value={f[k]} onChangeText={set(k)} placeholder={ph} keyboardType={kb ?? 'default'} /></View>
        ))}
      </View>
      <Btn title={photo ? 'Photo of the notice added' : 'Add a photo of the notice'} kind="secondary" onPress={async () => setPhoto(await takePhoto())} />
      <ErrorText text={err} />
      <Btn title="Add fine" kind="secondary" busy={busy} onPress={add} />
    </Card>
  );
}

function FineCard({ x, drivers, onChanged }) {
  const [paid, setPaid] = useState('');
  const [err, setErr] = useState('');
  const [st, tone] = FINE_STATUS[x.status];
  const open = ['open', 'nominated'].includes(x.status);
  const disc = x.discount_until && x.status === 'open' ? days(x.discount_until) : null;
  const due = x.due_date && open ? days(x.due_date) : null;
  async function save(patch) {
    setErr('');
    const { error } = await supabase.from('fines').update(patch).eq('id', x.id);
    if (error) return setErr(error.message);
    onChanged();
  }
  return (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, flex: 1 }}>{x.offence}</Text>
        <Pill text={st} tone={tone} />
      </View>
      <L>{[rand(x.amount), x.trucks?.reg, timeOf(x.offence_at), x.place, x.authority, x.notice_no].filter(Boolean).join(' · ')}</L>
      <L>{x.driver ? `Driver: ${x.driver.full_name}${x.driver_match ? ` (${MATCH[x.driver_match]})` : ''}` : 'Driver not known. Choose who was driving.'}</L>
      {disc != null && disc >= 0 && <Pill text={disc === 0 ? 'Discount ends today' : `Discount ends in ${disc} day${disc === 1 ? '' : 's'}`} tone="warn" />}
      {due != null && <Pill text={due < 0 ? `Overdue by ${-due} day${due === -1 ? '' : 's'}` : `Pay within ${due} day${due === 1 ? '' : 's'}`} tone={due < 0 ? 'bad' : 'mut'} />}
      {x.status === 'paid' && <L>{`Paid ${rand(x.paid_amount)} on ${x.paid_on}${x.recover_from_driver ? `, recover from driver${x.recovered_amount != null ? ` (${rand(x.recovered_amount)} recovered)` : ''}` : ''}`}</L>}
      {x.doc_path && <Photo path={x.doc_path} />}
      {open && (
        <>
          <Pills items={[[null, 'Not known'], ...drivers.map((d) => [d.id, d.full_name || 'Driver'])]} value={x.driver_id} onChange={(v) => save({ driver_id: v })} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'flex-end' }}>
            <View style={{ flexBasis: 160, flexGrow: 1 }}><Field label="Amount paid (R)" value={paid} onChangeText={setPaid} placeholder={String(x.amount)} keyboardType="decimal-pad" /></View>
            <Btn title="Mark paid" kind="secondary" onPress={() => { const p = num(paid); if (paid.trim() && (p == null || isNaN(p))) return setErr('Type the amount paid.'); save({ status: 'paid', paid_amount: p }); }} />
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {x.status === 'open' && <Btn title="Driver nominated" kind="ghost" onPress={() => save({ status: 'nominated' })} />}
            <Btn title="Disputed" kind="ghost" onPress={() => save({ status: 'disputed' })} />
            <Btn title={x.recover_from_driver ? 'Do not recover from driver' : 'Recover from driver'} kind="ghost" onPress={() => save({ recover_from_driver: !x.recover_from_driver })} />
            <Btn title="Cancelled" kind="ghost" onPress={() => confirmAction('Cancel this fine?', 'Only if it was withdrawn or sent in error.', 'Cancel fine', () => save({ status: 'cancelled' }))} />
          </View>
        </>
      )}
      {x.status === 'paid' && x.recover_from_driver && x.recovered_amount == null && <Btn title="Recovered in full" kind="ghost" onPress={() => save({ recovered_amount: x.paid_amount })} />}
      <ErrorText text={err} />
    </Card>
  );
}

export function AddIncident({ companyId, trucks, drivers, from, onAdded }) {
  const [f, setF] = useState({ kind: from?.kind ?? 'accident', at: '', truck: from?.truck_id ?? null, driver: from?.driver_id ?? null, place: '', description: from?.description ?? '', police: '', injuries: false, third: false });
  const [photos, setPhotos] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));
  async function add() {
    setErr('');
    const at = f.at.trim() ? when(f.at) : new Date().toISOString();
    if (!at) return setErr('Type the date and time, like 2026-12-18 14:30, or leave it empty for now.');
    if (!f.description.trim()) return setErr('Say what happened.');
    setBusy(true);
    try {
      const uid = (await supabase.auth.getUser()).data.user.id;
      const paths = [];
      for (const p of photos) paths.push(await uploadPhoto(uid, p, 'incident'));
      const { error } = await supabase.from('incidents').insert({ company_id: companyId, kind: f.kind, happened_at: at, truck_id: f.truck, driver_id: f.driver,
        place: f.place.trim() || null, description: f.description.trim(), injuries: f.injuries, third_party: f.third, police_case: f.police.trim() || null, photos: paths });
      if (error) throw error;
      setF((x) => ({ ...x, at: '', place: '', description: '', police: '', injuries: false, third: false })); setPhotos([]); onAdded();
    } catch (e) { setErr(`Could not save. ${e.message}`); } finally { setBusy(false); }
  }
  return (
    <Card style={{ gap: 10 }}>
      <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink }}>Record an incident</Text>
      <Pills items={KINDS} value={f.kind} onChange={set('kind')} />
      <L>Truck</L>
      <Pills items={[[null, 'None'], ...trucks.map((t) => [t.id, t.reg])]} value={f.truck} onChange={set('truck')} />
      <L>Driver</L>
      <Pills items={[[null, 'None'], ...drivers.map((d) => [d.id, d.full_name || 'Driver'])]} value={f.driver} onChange={set('driver')} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        <View style={{ flexGrow: 1, flexBasis: 160 }}><Field label="When (empty for now)" value={f.at} onChangeText={set('at')} placeholder="2026-12-18 14:30" /></View>
        <View style={{ flexGrow: 1, flexBasis: 160 }}><Field label="Where (optional)" value={f.place} onChangeText={set('place')} placeholder="R59 near Meyerton" /></View>
        <View style={{ flexGrow: 1, flexBasis: 160 }}><Field label="Police case number (optional)" value={f.police} onChangeText={set('police')} placeholder="CAS 123/12/2026" /></View>
      </View>
      <Field label="What happened" value={f.description} onChangeText={set('description')} multiline />
      <Pills items={[[false, 'Nobody hurt'], [true, 'Someone hurt']]} value={f.injuries} onChange={set('injuries')} />
      <Pills items={[[false, 'Only our vehicle'], [true, 'Another party involved']]} value={f.third} onChange={set('third')} />
      <Btn title={photos.length ? `${photos.length} photo${photos.length > 1 ? 's' : ''} added, add another` : 'Add a photo'} kind="secondary" onPress={async () => { const p = await takePhoto(); if (p) setPhotos((l) => [...l, p]); }} />
      <ErrorText text={err} />
      <Btn title="Save incident" kind="secondary" busy={busy} onPress={add} />
    </Card>
  );
}

function IncidentCard({ x, onChanged }) {
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ police: x.police_case ?? '', insurer: x.insurer ?? '', claim: x.claim_no ?? '', est: x.cost_estimate != null ? String(x.cost_estimate) : '', fin: x.cost_final != null ? String(x.cost_final) : '' });
  const [err, setErr] = useState('');
  const [st, tone] = INC_STATUS[x.status];
  async function save(patch) {
    setErr('');
    const { error } = await supabase.from('incidents').update(patch).eq('id', x.id);
    if (error) return setErr(error.message);
    setEdit(false); onChanged();
  }
  function saveDetails(extra = {}) {
    const est = num(v.est), fin = num(v.fin);
    if ((v.est.trim() && (est == null || isNaN(est))) || (v.fin.trim() && (fin == null || isNaN(fin)))) return setErr('Type the costs in rand, like 18500.');
    save({ police_case: v.police.trim() || null, insurer: v.insurer.trim() || null, claim_no: v.claim.trim() || null, cost_estimate: est, cost_final: fin, ...extra });
  }
  return (
    <Card style={{ gap: 6 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, flex: 1 }}>{KIND[x.kind]}{x.trucks?.reg ? ` · ${x.trucks.reg}` : ''}</Text>
        <Pill text={st} tone={tone} />
      </View>
      <L>{[timeOf(x.happened_at), x.driver?.full_name, x.place].filter(Boolean).join(' · ')}</L>
      <Text style={{ fontSize: 15, color: C.ink }}>{x.description}</Text>
      {(x.injuries || x.third_party) && <L>{[x.injuries ? 'Someone hurt' : null, x.third_party ? 'Another party involved' : null].filter(Boolean).join(' · ')}</L>}
      <L>{[x.police_case ? `Police ${x.police_case}` : 'No police case yet', x.claim_no ? `Claim ${x.claim_no}${x.insurer ? ` (${x.insurer})` : ''}` : null,
        x.cost_final != null ? `Cost ${rand(x.cost_final)}` : x.cost_estimate != null ? `Estimate ${rand(x.cost_estimate)}` : null].filter(Boolean).join(' · ')}</L>
      {!!x.photos?.length && <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>{x.photos.map((p) => <Photo key={p} path={p} size={72} />)}</View>}
      {edit ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {[['Police case number', 'police'], ['Insurer', 'insurer'], ['Claim number', 'claim'], ['Cost estimate (R)', 'est', 'decimal-pad'], ['Final cost (R)', 'fin', 'decimal-pad']].map(([label, k, kb]) => (
              <View key={k} style={{ flexGrow: 1, flexBasis: 160 }}><Field label={label} value={v[k]} onChangeText={(t) => setV((o) => ({ ...o, [k]: t }))} keyboardType={kb ?? 'default'} /></View>
            ))}
          </View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Btn title="Save" kind="secondary" onPress={() => saveDetails()} />
            {x.status === 'open' && <Btn title="Save, claim lodged" kind="ghost" onPress={() => saveDetails({ status: 'with_insurer' })} />}
            <Btn title="Save and close" kind="ghost" onPress={() => saveDetails({ status: 'closed' })} />
          </View>
        </>
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Btn title="Update" kind="ghost" onPress={() => setEdit(true)} />
          {x.status === 'closed' && <Btn title="Reopen" kind="ghost" onPress={() => save({ status: 'open' })} />}
        </View>
      )}
      <ErrorText text={err} />
    </Card>
  );
}

export default function Incidents({ company, trucks, drivers }) {
  const [part, setPart] = useState('fines');
  const [fines, setFines] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [show, setShow] = useState('open');
  const refresh = useCallback(async () => {
    const [{ data: f }, { data: i }] = await Promise.all([
      supabase.from('fines').select('*, trucks(reg), driver:profiles!fines_driver_id_fkey(full_name)').eq('company_id', company.id).order('offence_at', { ascending: false }).limit(200),
      supabase.from('incidents').select('*, trucks(reg), driver:profiles!incidents_driver_id_fkey(full_name)').eq('company_id', company.id).order('happened_at', { ascending: false }).limit(200)
    ]);
    setFines(f ?? []); setIncidents(i ?? []);
  }, [company.id]);
  useEffect(() => { refresh(); }, [refresh]);

  const openFines = fines.filter((x) => ['open', 'nominated'].includes(x.status));
  const owed = openFines.reduce((s, x) => s + Number(x.amount || 0), 0);
  const openInc = incidents.filter((x) => x.status !== 'closed');
  const year = new Date().getFullYear();
  const costYear = incidents.filter((x) => new Date(x.happened_at).getFullYear() === year).reduce((s, x) => s + Number(x.cost_final ?? x.cost_estimate ?? 0), 0);
  const listF = show === 'open' ? openFines : fines;
  const listI = show === 'open' ? openInc : incidents;
  return (
    <View style={{ gap: 10 }}>
      <Pills items={[['fines', `Fines (${openFines.length} open)`], ['incidents', `Incidents (${openInc.length} open)`]]} value={part} onChange={setPart} />
      <Pills items={[['open', 'Open'], ['all', 'All']]} value={show} onChange={setShow} />
      {part === 'fines' && (
        <>
          {openFines.length > 0 && <L>{`${openFines.length} open fine${openFines.length > 1 ? 's' : ''}, ${rand(owed)} in total.`}</L>}
          <AddFine companyId={company.id} trucks={trucks} onAdded={refresh} />
          {listF.map((x) => <FineCard key={x.id} x={x} drivers={drivers} onChanged={refresh} />)}
          {!listF.length && <L>{show === 'open' ? 'No open fines.' : 'No fines recorded yet.'}</L>}
        </>
      )}
      {part === 'incidents' && (
        <>
          {costYear > 0 && <L>{`Incident costs this year: ${rand(costYear)}.`}</L>}
          <AddIncident companyId={company.id} trucks={trucks} drivers={drivers} onAdded={refresh} />
          {listI.map((x) => <IncidentCard key={x.id} x={x} onChanged={refresh} />)}
          {!listI.length && <L>{show === 'open' ? 'No open incidents.' : 'No incidents recorded yet.'}</L>}
        </>
      )}
    </View>
  );
}
