import { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { supabase, C, FONT, timeOf } from '../lib';
import { Btn, Card, ErrorText, Field, L, Pill } from '../ui';

// Admin: companies that registered themselves, waiting for a check; and the sign-up settings.
export function usePendingSignups() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const get = () => supabase.from('companies').select('id', { count: 'exact', head: true }).eq('status', 'pending').then(({ count }) => setN(count ?? 0));
    get();
    const t = setInterval(get, 60 * 1000);
    return () => clearInterval(t);
  }, []);
  return n;
}

export default function Signups() {
  const [rows, setRows] = useState([]);
  const [cfg, setCfg] = useState(null);
  const [notes, setNotes] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(null);

  const refresh = useCallback(async () => {
    const [{ data: c }, { data: s }] = await Promise.all([
      supabase.from('companies').select('*').eq('self_registered', true).order('created_at', { ascending: false }).limit(100),
      supabase.from('platform_settings').select('*').maybeSingle()
    ]);
    // Names of the people who registered (no database link, so the API never sees two ways to join).
    const ids = [...new Set((c ?? []).map((x) => x.registered_by).filter(Boolean))];
    const { data: people } = ids.length ? await supabase.from('profiles').select('id, full_name').in('id', ids) : { data: [] };
    const name = Object.fromEntries((people ?? []).map((p) => [p.id, p.full_name]));
    setRows((c ?? []).map((x) => ({ ...x, registrant: { full_name: name[x.registered_by] } }))); setCfg(s ?? null);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  async function decide(c, decision) {
    setErr('');
    const note = (notes[c.id] ?? '').trim();
    if (decision === 'rejected' && !note) return setErr('Write a short reason before turning a company down. They see it.');
    setBusy(c.id);
    const { error } = await supabase.rpc('admin_review_company', { c: c.id, decision, note: note || null });
    setBusy(null);
    if (error) return setErr(error.message);
    refresh();
  }

  async function setting(patch) {
    setErr('');
    const { error } = await supabase.from('platform_settings').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) return setErr(error.message);
    refresh();
  }

  const pending = rows.filter((r) => r.status === 'pending');
  const done = rows.filter((r) => r.status !== 'pending');
  return (
    <View style={{ gap: 12 }}>
      {cfg && (
        <Card style={{ gap: 10 }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Sign-up settings</Text>
          <L>{cfg.signup_open ? 'The Register button on the sign-in page is open.' : 'Sign-ups are paused: the Register form tells people to email you.'}</L>
          <Btn title={cfg.signup_open ? 'Pause sign-ups' : 'Open sign-ups'} kind="secondary" onPress={() => setting({ signup_open: !cfg.signup_open })} />
          <L>{cfg.signup_needs_approval ? 'New companies wait for your approval before they can add trucks or book loads.' : 'New companies go live at once, without a check.'}</L>
          <Btn title={cfg.signup_needs_approval ? 'Let new companies in without a check' : 'Check every new company first'} kind="secondary"
            onPress={() => setting({ signup_needs_approval: !cfg.signup_needs_approval })} />
          <L>{`Limits: ${cfg.max_signups_per_day} sign-ups a day · AI POD checks ${cfg.ai_pod_checks_per_day} and document checks ${cfg.ai_doc_checks_per_day} per company a day · help chat ${cfg.ai_chat_per_day} questions per person a day.`}</L>
        </Card>
      )}
      <ErrorText text={err} />
      <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Waiting for a check ({pending.length})</Text>
      {!pending.length && <L>Nobody is waiting.</L>}
      {pending.map((c) => (
        <Card key={c.id} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 18, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{c.name}</Text>
            <Pill text={c.kind === 'transporter' ? 'Transporter' : 'Client'} tone="mut" />
          </View>
          <L>{[c.registrant?.full_name, c.contact_phone, c.contact_email].filter(Boolean).join(' · ')}</L>
          <L>{`Registered ${timeOf(c.created_at)}${c.reg_no ? ` · CIPC ${c.reg_no}` : ' · no registration number given'}`}</L>
          {c.signup_note ? <L>{`They said: ${c.signup_note}`}</L> : null}
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {c.reg_no ? <Btn title="Look up on BizPortal" kind="ghost" onPress={() => Linking.openURL('https://www.bizportal.gov.za/')} /> : null}
            {c.contact_phone ? <Btn title="Call" kind="ghost" onPress={() => Linking.openURL(`tel:${c.contact_phone}`)} /> : null}
          </View>
          <Field label="Note (needed to turn down, shown to them)" value={notes[c.id] ?? ''} onChangeText={(v) => setNotes((x) => ({ ...x, [c.id]: v }))} />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Btn title="Approve" onPress={() => decide(c, 'active')} busy={busy === c.id} />
            <Btn title="Turn down" kind="secondary" onPress={() => decide(c, 'rejected')} busy={busy === c.id} />
          </View>
        </Card>
      ))}
      {done.length > 0 && <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Checked</Text>}
      {done.map((c) => (
        <Card key={c.id} style={{ gap: 4 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{c.name}</Text>
            <Pill text={c.status === 'active' ? 'Approved' : 'Turned down'} tone={c.status === 'active' ? 'ok' : 'bad'} />
          </View>
          <L>{[c.kind === 'transporter' ? 'Transporter' : 'Client', c.contact_email, c.reviewed_at ? `checked ${timeOf(c.reviewed_at)}` : null, c.review_note].filter(Boolean).join(' · ')}</L>
          {c.status === 'rejected' && <Btn title="Approve after all" kind="secondary" onPress={() => decide(c, 'active')} />}
        </Card>
      ))}
    </View>
  );
}
