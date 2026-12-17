// Two-step login (authenticator app, TOTP) for the TSN platform admin and company admins.
// Security assessment H1 / ISO 27001 fix F2. Supabase Auth includes this on every plan.
//
// After sign-in, an admin or company admin:
//   * with an authenticator set up must type its 6-digit code before the app opens;
//   * without one is walked through setting it up (scan the QR code, type the first code).
// The admin-users server function refuses login changes from an admin session without the code.
import { createElement, useCallback, useEffect, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { supabase, C, FONT } from '../lib';
import { Btn, Card, ErrorText, Eyebrow, Field, H, L, Notice } from '../ui';

export const TWO_STEP_ROLES = ['admin', 'manager'];

// What the signed-in session still needs: 'ok', 'code' (has an authenticator, must enter it) or 'setup'.
export function useTwoStep(role, uid) {
  const needed = TWO_STEP_ROLES.includes(role);
  // The answer is kept with the login and role it was worked out for, so a new sign-in never reuses an old 'ok'.
  const key = `${uid}:${role}`;
  const [state, setState] = useState({ key: null, value: null });
  const check = useCallback(async () => {
    if (!needed) { setState({ key, value: 'ok' }); return; }
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    let value = 'setup';
    if (!error && data.currentLevel === 'aal2') value = 'ok';
    else if (!error && data.nextLevel === 'aal2') value = 'code';
    setState({ key, value });
  }, [needed, key]);
  useEffect(() => { if (role) check(); }, [check, role]);
  if (!needed) return ['ok', check];
  return [state.key === key ? state.value : null, check];
}

// Supabase gives the QR code as an SVG data address that is not URL-encoded; browsers want it encoded.
function qrUri(qr) {
  if (!qr || !qr.startsWith('data:image/svg+xml')) return qr;
  let svg = qr;
  for (let i = 0; i < 3 && /^data:/i.test(svg); i++) {
    svg = svg.slice(svg.indexOf(',') + 1);
    try { if (/^(%3C|data%3A)/i.test(svg)) svg = decodeURIComponent(svg); } catch { /* keep as is */ }
  }
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function cleanCode(v) { return String(v ?? '').replace(/\D/g, '').slice(0, 6); }

export function TwoStepCode({ onDone }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit() {
    setErr(''); setBusy(true);
    const { data: f } = await supabase.auth.mfa.listFactors();
    const factor = f?.totp?.[0];
    if (!factor) { setBusy(false); setErr('No authenticator found. Sign out and sign in again.'); return; }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    setBusy(false);
    if (error) { setErr('That code did not work. Check the time on your phone is right, then try the newest code.'); setCode(''); return; }
    onDone();
  }
  return (
    <View style={{ gap: 14 }}>
      <Eyebrow text="TWO-STEP LOGIN" />
      <H>Enter your code</H>
      <L>Open your authenticator app (for example Microsoft Authenticator or Google Authenticator) and type the 6-digit code for TSN Fleet.</L>
      <Field label="6-digit code" value={code} onChangeText={(v) => setCode(cleanCode(v))} keyboardType="number-pad" autoComplete="one-time-code"
        textContentType="oneTimeCode" autoFocus onSubmitEditing={() => code.length === 6 && submit()} />
      <ErrorText text={err} />
      <Btn title="Continue" onPress={submit} disabled={code.length !== 6} busy={busy} />
      <Btn title="Sign out" kind="secondary" onPress={() => supabase.auth.signOut()} />
      <L>Lost your phone? Ask another TSN Kunye admin to reset your two-step login, or email support.</L>
    </View>
  );
}

export function TwoStepSetup({ onDone }) {
  const [enrol, setEnrol] = useState(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      // Clear any half-finished set-up from an earlier visit, then start a fresh one.
      const { data: f } = await supabase.auth.mfa.listFactors();
      for (const x of f?.all ?? []) if (x.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: x.id });
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `TSN Fleet ${new Date().toISOString().slice(0, 10)}` });
      if (error) setErr(error.message); else setEnrol(data);
    })();
  }, []);

  async function submit() {
    setErr(''); setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: enrol.id, code });
    setBusy(false);
    if (error) { setErr('That code did not work. Type the newest code your app shows.'); setCode(''); return; }
    supabase.rpc('log_event', { p_action: 'mfa_enrolled', p_details: {} }).then(() => {}, () => {});
    onDone();
  }

  return (
    <View style={{ gap: 14 }}>
      <Eyebrow text="TWO-STEP LOGIN" />
      <H>Protect your admin login</H>
      <L>Admin logins can see and change every company's data, so they need a second step: a code from an authenticator app on your phone. It takes about a minute, once.</L>
      <Card style={{ gap: 10 }}>
        <Text style={{ fontWeight: '700', color: C.ink, fontFamily: FONT }}>1. Install an authenticator app</Text>
        <L>Microsoft Authenticator or Google Authenticator, free from the App Store or Google Play. A password manager with codes works too.</L>
        <Text style={{ fontWeight: '700', color: C.ink, fontFamily: FONT }}>2. Add TSN Fleet</Text>
        <L>In the app, tap + and scan this code. On the same phone, copy the setup key below instead.</L>
        {enrol?.totp?.qr_code && Platform.OS === 'web'
          ? <View style={{ alignSelf: 'center', backgroundColor: '#fff', padding: 8, borderRadius: 8 }}>
              {createElement('img', { src: qrUri(enrol.totp.qr_code), width: 200, height: 200, alt: 'QR code for your authenticator app' })}
            </View>
          : null}
        {enrol?.totp?.secret ? <Text selectable style={{ fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, color: C.ink, textAlign: 'center', letterSpacing: 1 }}>{enrol.totp.secret}</Text> : null}
        <Text style={{ fontWeight: '700', color: C.ink, fontFamily: FONT }}>3. Type the 6-digit code it shows</Text>
        <Field label="6-digit code" value={code} onChangeText={(v) => setCode(cleanCode(v))} keyboardType="number-pad" autoComplete="one-time-code"
          textContentType="oneTimeCode" onSubmitEditing={() => code.length === 6 && submit()} />
      </Card>
      <ErrorText text={err} />
      <Btn title="Turn on two-step login" onPress={submit} disabled={!enrol || code.length !== 6} busy={busy} />
      <Btn title="Sign out" kind="secondary" onPress={() => supabase.auth.signOut()} />
      <Notice tone="warn" text="Keep your phone safe. If you lose it, another TSN Kunye admin must reset your two-step login." />
    </View>
  );
}
