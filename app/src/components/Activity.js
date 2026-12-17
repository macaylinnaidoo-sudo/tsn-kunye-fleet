// Activity: the audit log of sensitive changes (security assessment M3, ISO 27001 fix F6).
// The TSN platform admin sees every company; a company admin sees its own company only (enforced by the database).
import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, Card, ErrorText, L, Pills, SkeletonList } from '../ui';

const LABEL = {
  login_created: 'Login created',
  login_details_changed: 'Login details changed',
  password_reset: 'Password reset',
  login_blocked: 'Login blocked',
  login_unblocked: 'Login unblocked',
  role_changed: 'Profile changed',
  company_changed: 'Moved to another company',
  account_deleted: 'Account deleted',
  mfa_enrolled: 'Two-step login turned on',
  mfa_reset: 'Two-step login reset',
  mfa_removed: 'Two-step login removed',
  company_created: 'Company created',
  company_active: 'Company approved',
  company_rejected: 'Company rejected',
  company_pending: 'Company set to waiting',
  company_deleted: 'Company deleted',
  company_renamed: 'Company renamed',
  branding_changed: 'Branding changed',
  billing_changed: 'Billing changed',
  module_on: 'Add-on switched on',
  module_off: 'Add-on switched off',
  platform_settings_changed: 'Platform settings changed',
  report_exported: 'Report downloaded'
};
const ROLE = { admin: 'TSN admin', manager: 'Company admin', dispatcher: 'Control room', driver: 'Driver', client: 'Client' };
const FILTERS = [['all', 'Everything'], ['logins', 'Logins'], ['company', 'Company'], ['billing', 'Billing'], ['reports', 'Reports']];
const GROUP = {
  logins: ['login_created', 'login_details_changed', 'password_reset', 'login_blocked', 'login_unblocked', 'role_changed', 'company_changed', 'account_deleted', 'mfa_enrolled', 'mfa_reset', 'mfa_removed'],
  company: ['company_created', 'company_active', 'company_rejected', 'company_pending', 'company_deleted', 'company_renamed', 'branding_changed', 'platform_settings_changed'],
  billing: ['billing_changed', 'module_on', 'module_off'],
  reports: ['report_exported']
};
const PAGE = 50;

function when(iso) {
  return new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function detailText(r) {
  const d = r.details ?? {};
  if (r.action === 'role_changed' && d.to) return `${ROLE[d.from] ?? d.from ?? 'none'} to ${ROLE[d.to] ?? d.to}`;
  if (r.action === 'login_created' && d.role) return ROLE[d.role] ?? d.role;
  if (r.action === 'report_exported' && d.report) return `${String(d.report).replace(/-/g, ' ')}${d.period ? `, ${String(d.period).replace(/_/g, ' ')}` : ''}`;
  if (r.action.startsWith('invoice_')) return `Invoice ${r.target_name ?? ''}`;
  if (r.action === 'billing_changed') return Object.keys(d).map((k) => k.replace(/_/g, ' ')).join(', ');
  if (d.note) return String(d.note);
  return '';
}

export default function Activity() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [filter, setFilter] = useState('all');
  const [more, setMore] = useState(false);
  const [names, setNames] = useState({});
  useEffect(() => { supabase.from('companies').select('id, name').then(({ data }) => setNames(Object.fromEntries((data ?? []).map((c) => [c.id, c.name])))); }, []);

  const load = useCallback(async (before) => {
    setErr('');
    let q = supabase.from('audit_log').select('*').order('at', { ascending: false }).limit(PAGE);
    if (filter !== 'all') q = q.in('action', GROUP[filter]);
    if (before) q = q.lt('at', before);
    const { data, error } = await q;
    if (error) { setErr(error.message); setRows((r) => r ?? []); return; }
    setMore((data ?? []).length === PAGE);
    setRows((r) => (before ? [...(r ?? []), ...(data ?? [])] : data ?? []));
  }, [filter]);
  useEffect(() => { setRows(null); load(); }, [load]);

  return (
    <View style={{ gap: 12 }}>
      <L>Who changed what: logins, passwords, profiles, approvals, branding, billing and report downloads. Nobody can edit or delete these lines.</L>
      <Pills items={FILTERS} value={filter} onChange={setFilter} />
      <ErrorText text={err} />
      {rows === null ? <SkeletonList rows={4} /> : rows.length === 0 ? <L>Nothing yet.</L> : rows.map((r) => {
        const title = LABEL[r.action] ?? (r.action.startsWith('invoice_') ? 'Invoice updated' : r.action.replace(/_/g, ' '));
        const who = r.actor ? `${r.actor_name || 'Someone'}${r.actor_role ? ` (${ROLE[r.actor_role] ?? r.actor_role})` : ''}` : 'System';
        const extra = detailText(r);
        return (
          <Card key={r.id} style={{ gap: 4 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <Text style={{ fontWeight: '700', color: C.ink, fontFamily: FONT }}>{title}</Text>
              <Text style={{ color: C.mut, fontFamily: FONT }}>{when(r.at)}</Text>
            </View>
            <Text style={{ color: C.ink, fontFamily: FONT }}>
              {[r.target_type !== 'company' ? r.target_name : null, extra].filter(Boolean).join(' · ') || ' '}
            </Text>
            <Text style={{ color: C.mut, fontFamily: FONT, fontSize: 13 }}>
              By {who}{r.company_id && names[r.company_id] ? ` · ${names[r.company_id]}` : ''}
            </Text>
          </Card>
        );
      })}
      {more ? <Btn title="Show older" kind="secondary" onPress={() => load(rows[rows.length - 1].at)} /> : null}
    </View>
  );
}
