import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { supabase, C, FONT, SITE_URL, toE164, isValidPhone, passwordRules, authMessage, callFn } from '../lib';
import { Icon } from '../icons';
import { Btn, Card, Checklist, ErrorText, Eyebrow, Field, H, L, Notice, PasswordField, Pills } from '../ui';
import { LegalLink, TERMS_VERSION, LEGAL_CONTACT } from './Legal';

const KINDS = [
  ['transporter', 'Transporter', 'I run trucks and drivers'],
  ['client', 'Client (shipper)', 'I need loads moved and want to book trucks'],
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function Tick({ on, onPress, children }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={onPress} hitSlop={6}
      style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={{ width: 26, height: 26, borderRadius: 8, borderWidth: 2, borderColor: on ? C.red : C.line, backgroundColor: on ? C.red : 'transparent', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        {on ? <Icon name="check" size={18} color="#fff" weight={2.8} /> : null}
      </View>
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>{children}</View>
    </Pressable>
  );
}
const T = ({ children }) => <Text style={{ fontSize: 15, color: C.ink, fontFamily: FONT }}>{children}</Text>;

// Step 1, on the sign-in page: create the login. Company details travel with it and are used
// once the email address is confirmed (see FinishRegistration).
export function Register({ onBack }) {
  const [kind, setKind] = useState(null);
  const [f, setF] = useState({ company: '', reg_no: '', full_name: '', phone: '', email: '', note: '' });
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState('');
  const [open, setOpen] = useState(true);
  const confirm = useRef(null);
  const rules = passwordRules(pw1);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    supabase.from('platform_settings').select('signup_open').maybeSingle().then(({ data }) => setOpen(data?.signup_open !== false));
  }, []);

  async function go() {
    setErr('');
    const phone = toE164(f.phone);
    const email = f.email.trim().toLowerCase();
    if (f.company.trim().length < 2) return setErr('Enter your company name.');
    if (f.full_name.trim().length < 2) return setErr('Enter your full name.');
    if (!isValidPhone(phone)) return setErr('Enter your cell number, like 082 123 4567.');
    if (!EMAIL.test(email)) return setErr('Enter a valid work email address.');
    if (email.endsWith('@drivers.tsnkunye.co.za')) return setErr('Use your own email address.');
    if (!rules.every(([, ok]) => ok)) return setErr('Your password needs to meet all the rules.');
    if (pw1 !== pw2) return setErr("The two passwords don't match.");
    if (!agree) return setErr('Please accept the terms of use and privacy policy.');
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email, password: pw1,
      options: {
        emailRedirectTo: SITE_URL,
        data: { full_name: f.full_name.trim(), signup: { kind, company: f.company.trim(), reg_no: f.reg_no.trim(), phone, note: f.note.trim(), terms: TERMS_VERSION } }
      }
    });
    setBusy(false);
    if (error && /not allowed|disabled/i.test(error.message ?? '')) return setErr(`Online sign-ups are not switched on yet. Email ${LEGAL_CONTACT} and we will set you up.`);
    if (error) return setErr(authMessage(error, error.message || 'We could not create your login. Try again in a minute.'));
    // With email confirmation on there is no session yet. If there is one, the app moves on by itself.
    if (!data.session) { setSent(email); setPw1(''); setPw2(''); }
  }

  if (sent) return (
    <>
      <Eyebrow text="CHECK YOUR EMAIL" />
      <H>Confirm your email</H>
      <Notice text={`We sent a link to ${sent}. Open it on this device to confirm your email and finish registering. Check your spam folder too. The link expires in an hour.`} />
      <L>Already have an account with this email? Then no new email is sent: just sign in.</L>
      <Btn title="Send the email again" kind="secondary" onPress={async () => {
        const { error } = await supabase.auth.resend({ type: 'signup', email: sent, options: { emailRedirectTo: SITE_URL } });
        setErr(error ? authMessage(error, 'Wait a minute, then try again.') : ''); }} />
      <ErrorText text={err} />
      <Btn title="Back to sign in" kind="ghost" onPress={onBack} />
    </>
  );

  if (!open) return (
    <>
      <Eyebrow text="REGISTER" />
      <H>Sign-ups are paused</H>
      <L>{`We are not taking new registrations right now. Email ${LEGAL_CONTACT} and we will set you up.`}</L>
      <Btn title="Back to sign in" kind="ghost" onPress={onBack} />
    </>
  );

  if (!kind) return (
    <>
      <Eyebrow text="REGISTER YOUR COMPANY" />
      <H>What best describes you?</H>
      <Pills items={KINDS.map(([k, name]) => [k, name])} value={kind} onChange={setKind} />
      <View style={{ gap: 6 }}>
        {KINDS.map(([k, name, sub]) => <L key={k}><Text style={{ fontWeight: '700', color: C.ink }}>{name}: </Text>{sub}</L>)}
      </View>
      <L>Drivers don't register here: your control room adds you.</L>
      <Btn title="Back to sign in" kind="ghost" onPress={onBack} />
    </>
  );

  return (
    <>
      <Eyebrow text={kind === 'transporter' ? 'REGISTER · TRANSPORTER' : 'REGISTER · CLIENT'} />
      <H>Create your account</H>
      <Pills items={KINDS.map(([k, name]) => [k, name])} value={kind} onChange={setKind} />
      <L>{kind === 'transporter'
        ? '3 months free with everything on. No card needed. We check every new company.'
        : 'Free for clients. We check every new company.'}</L>
      <Field label="Company name" value={f.company} onChangeText={set('company')} autoComplete="organization" placeholder="Mzansi Haulage (Pty) Ltd" />
      <Field label="Company registration number (optional)" value={f.reg_no} onChangeText={set('reg_no')} placeholder="2019/123456/07" hint="Helps us approve you faster." />
      <Field label="Your full name" value={f.full_name} onChangeText={set('full_name')} autoComplete="name" />
      <Field label="Your cell number" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" inputMode="tel" autoComplete="tel" placeholder="082 123 4567" />
      <Field label="Work email" value={f.email} onChangeText={set('email')} autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" inputMode="email" autoComplete="username" textContentType="username" placeholder="name@company.co.za" />
      <PasswordField label="Choose a password" value={pw1} onChangeText={setPw1} autoComplete="new-password" textContentType="newPassword"
        returnKeyType="next" onSubmitEditing={() => confirm.current?.focus()} blurOnSubmit={false} />
      <Checklist items={rules} />
      <PasswordField ref={confirm} label="Type it again" value={pw2} onChangeText={setPw2} autoComplete="new-password" textContentType="newPassword" />
      {pw2 ? <Checklist items={[['Both passwords match', pw1 === pw2]]} /> : null}
      <Field label={kind === 'transporter' ? 'How many trucks do you run? (optional)' : 'What do you ship, and how often? (optional)'} value={f.note} onChangeText={set('note')} />
      <Tick on={agree} onPress={() => setAgree((a) => !a)}>
        <T>I agree to the </T><LegalLink which="terms">terms of use</LegalLink><T> and </T><LegalLink which="privacy">privacy policy</LegalLink>
        <T>, and I may register this company.</T>
      </Tick>
      <ErrorText text={err} />
      <Btn title="Create account" onPress={go} busy={busy} />
      <Btn title="Back to sign in" kind="ghost" onPress={onBack} />
    </>
  );
}

// Step 2, after the email link: create the company. Prefilled from step 1.
export function FinishRegistration({ user, onDone }) {
  const s = user?.user_metadata?.signup ?? {};
  const [kind, setKind] = useState(s.kind ?? null);
  const [f, setF] = useState({ company: s.company ?? '', reg_no: s.reg_no ?? '', full_name: user?.user_metadata?.full_name ?? '', phone: s.phone ?? '', note: s.note ?? '' });
  const [agree, setAgree] = useState(s.terms === TERMS_VERSION);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  async function go() {
    setErr('');
    if (!kind) return setErr('Choose transporter or client.');
    const phone = toE164(f.phone);
    if (!isValidPhone(phone)) return setErr('Enter your cell number, like 082 123 4567.');
    if (!agree) return setErr('Please accept the terms of use and privacy policy.');
    setBusy(true);
    const { error } = await supabase.rpc('register_company', {
      p_kind: kind, p_company: f.company, p_full_name: f.full_name, p_phone: phone, p_terms_version: TERMS_VERSION,
      p_reg_no: f.reg_no || null, p_note: f.note || null
    });
    setBusy(false);
    if (error) return setErr(error.message);
    onDone();
  }

  return (
    <>
      <Eyebrow text="EMAIL CONFIRMED" />
      <H>Finish registering</H>
      <L>Check your company details, then press Register company.</L>
      <Pills items={KINDS.map(([k, name]) => [k, name])} value={kind} onChange={setKind} />
      <Field label="Company name" value={f.company} onChangeText={set('company')} />
      <Field label="Company registration number (optional)" value={f.reg_no} onChangeText={set('reg_no')} />
      <Field label="Your full name" value={f.full_name} onChangeText={set('full_name')} />
      <Field label="Your cell number" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" inputMode="tel" />
      <Tick on={agree} onPress={() => setAgree((a) => !a)}>
        <T>I agree to the </T><LegalLink which="terms">terms of use</LegalLink><T> and </T><LegalLink which="privacy">privacy policy</LegalLink><T>.</T>
      </Tick>
      <ErrorText text={err} />
      <Btn title="Register company" onPress={go} busy={busy} />
      <Btn title="Sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />
    </>
  );
}

// A registered company that TSN Kunye has not approved yet (or turned down).
export function AwaitingApproval({ profile, onRefresh }) {
  const co = profile.companies ?? {};
  const rejected = co.status === 'rejected';
  return (
    <>
      <Eyebrow text={rejected ? 'NOT APPROVED' : 'THANK YOU'} />
      <H>{rejected ? 'We could not approve this account' : `${co.name} is registered`}</H>
      {rejected
        ? <L>{`${co.review_note ? co.review_note + ' ' : ''}If you think this is a mistake, email ${LEGAL_CONTACT}.`}</L>
        : <>
          <Notice tone="info" text="We check every new company before it goes live. We may phone you to confirm your details." />
          <L>{co.kind === 'transporter'
            ? 'Once approved you can add trucks, drivers and customers and start booking loads. Your 3 month free trial starts on the day you are approved.'
            : 'Once approved you can book loads with transporters on TSN Kunye Fleet.'}</L>
        </>}
      <Btn title="Check again" kind="secondary" onPress={onRefresh} />
      <Btn title="Sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />
    </>
  );
}

// A customer who got the onboarding form from their transporter. The invite link signed them in;
// they check the details, choose a password and get a free client account linked to that transporter.
export function CustomerOnboarding({ user, onDone }) {
  const [info, setInfo] = useState(null);
  const [f, setF] = useState({ company: '', reg_no: '', vat_no: '', address: '', full_name: user?.user_metadata?.full_name ?? '', phone: '' });
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const rules = passwordRules(pw1);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v }));

  useEffect(() => {
    callFn('customer-invite', { action: 'details' }).then((d) => {
      setInfo(d);
      const c = d.customer ?? {};
      setF((x) => ({ ...x, company: c.name ?? '', vat_no: c.vat_no ?? '', address: c.address ?? '', full_name: x.full_name || c.contact_name || '', phone: c.phone ?? '' }));
    }).catch((e) => setInfo({ error: e.message }));
  }, []);

  async function go() {
    setErr('');
    const phone = toE164(f.phone);
    if (f.company.trim().length < 2) return setErr('Enter your company name.');
    if (f.full_name.trim().length < 2) return setErr('Enter your full name.');
    if (!isValidPhone(phone)) return setErr('Enter your cell number, like 082 123 4567.');
    if (rules.some(([, ok]) => !ok)) return setErr('Choose a password that meets the rules below it.');
    if (pw1 !== pw2) return setErr('The two passwords do not match.');
    if (!agree) return setErr('Please accept the terms of use and privacy policy.');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw1 });
    if (error) { setBusy(false); return setErr(authMessage ? authMessage(error) : error.message); }
    try {
      await callFn('customer-invite', { action: 'accept', ...f, phone, terms_version: TERMS_VERSION });
      await supabase.auth.refreshSession();
    } catch (e) { setBusy(false); return setErr(e.message); }
    setBusy(false);
    onDone();
  }

  if (!info) return <L>Loading your form…</L>;
  if (info.error) return (
    <>
      <H>This form is not available</H>
      <ErrorText text={info.error} />
      <L>{`Ask the transporter who invited you to send the form again, or email ${LEGAL_CONTACT}.`}</L>
      <Btn title="Sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />
    </>
  );
  return (
    <>
      <Eyebrow text="CUSTOMER ONBOARDING" />
      <H>Welcome to TSN Kunye Fleet</H>
      <L>{`${info.transporter} moves loads for you and invited you to a free client account. Check your details, choose a password, and your loads with them appear straight away. You can follow them live and approve proof of delivery.`}</L>
      <Field label="Company name" value={f.company} onChangeText={set('company')} autoComplete="organization" />
      <Field label="Company registration number (optional)" value={f.reg_no} onChangeText={set('reg_no')} placeholder="2019/123456/07" />
      <Field label="VAT number (optional)" value={f.vat_no} onChangeText={set('vat_no')} />
      <Field label="Billing address (optional)" value={f.address} onChangeText={set('address')} />
      <Field label="Your full name" value={f.full_name} onChangeText={set('full_name')} autoComplete="name" />
      <Field label="Your cell number" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" inputMode="tel" autoComplete="tel" placeholder="082 123 4567" />
      <L>{`You sign in with ${user?.email ?? 'this email address'}.`}</L>
      <PasswordField label="Choose a password" value={pw1} onChangeText={setPw1} autoComplete="new-password" textContentType="newPassword" />
      <Checklist items={rules} />
      <PasswordField label="Type it again" value={pw2} onChangeText={setPw2} autoComplete="new-password" textContentType="newPassword" />
      {pw2 ? <Checklist items={[['Both passwords match', pw1 === pw2]]} /> : null}
      <Tick on={agree} onPress={() => setAgree((a) => !a)}>
        <T>I agree to the </T><LegalLink which="terms">terms of use</LegalLink><T> and </T><LegalLink which="privacy">privacy policy</LegalLink>
        <T>, and I may act for this company.</T>
      </Tick>
      <ErrorText text={err} />
      <Btn title="Finish and open my account" onPress={go} busy={busy} />
      <Btn title="Not now, sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />
    </>
  );
}
