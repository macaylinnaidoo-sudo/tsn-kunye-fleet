import { useCallback, useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { supabase, C, GLASS, FONT, SHADOW, toE164, isValidPhone, DRIVER_LOGIN, driverEmail } from './src/lib';
import { Btn, ErrorText, Field, H, L, Pill } from './src/ui';
import Driver from './src/roles/Driver';
import Control from './src/roles/Control';
import Client from './src/roles/Client';
import Admin from './src/roles/Admin';

export default function App() {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setReady(true); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const uid = session?.user?.id;
  const loadProfile = useCallback(async () => {
    if (!uid) { setProfile(null); return; }
    const { data } = await supabase.from('profiles').select('*, companies(name, kind)').eq('id', uid).single();
    setProfile(data ?? null);
  }, [uid]);
  useEffect(() => { loadProfile(); }, [loadProfile]);

  if (!ready) return null;
  if (!session) return <Shell><Login /></Shell>;
  if (!profile) return <Shell><L>Loading your account…</L></Shell>;
  if (!profile.popia_consent_at) return <Shell><Consent uid={uid} onDone={loadProfile} /></Shell>;
  if (profile.role !== 'admin' && !profile.company_id) {
    return <Shell><H>Almost there</H><L>Your login works, but an admin still needs to link it to a company. Ask your TSN Kunye contact.</L><Btn title="Sign out" kind="secondary" onPress={() => supabase.auth.signOut()} /></Shell>;
  }

  if (chosenRole && chosenRole !== profile.role) {
    return <Shell><H>Different profile</H><L>{`You picked ${ROLE_NAME[chosenRole]}, but this login is set up as ${ROLE_NAME[profile.role] ?? profile.role}.`}</L>
      <Btn title={`Continue as ${ROLE_NAME[profile.role] ?? profile.role}`} onPress={() => { chosenRole = null; loadProfile(); }} />
      <Btn title="Sign out" kind="secondary" onPress={() => { chosenRole = null; supabase.auth.signOut(); }} /></Shell>;
  }
  const props = { uid, profile, Shell };
  if (profile.role === 'driver') return <Driver {...props} />;
  if (profile.role === 'dispatcher') return <Control {...props} />;
  if (profile.role === 'client') return <Client {...props} />;
  return <Admin {...props} />;
}

export function Shell({ children, wide }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <View style={[styles.bar, GLASS]}>
        <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="TSN Kunye, Bridging the gap" />
      </View>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.wrap, { maxWidth: wide ? 1100 : 640 }]} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const ROLES = [
  ['driver', 'Driver', 'Cell number and password'],
  ['dispatcher', 'Control room', 'Dispatch and live map'],
  ['client', 'Client', 'Book loads and approve PODs'],
  ['admin', 'Admin', 'Users, companies and trucks'],
];
const ROLE_NAME = Object.fromEntries(ROLES.map(([k, n]) => [k, n]));
let chosenRole = null;

function Login() {
  const [role, setRole] = useState(null);
  function pick(r) { chosenRole = r; setRole(r); }
  if (!role) {
    return (
      <>
        <H>Welcome</H>
        <L>Who are you signing in as?</L>
        <View style={styles.list}>
          {ROLES.map(([k, name, sub], i) => (
            <Pressable key={k} accessibilityRole="button" onPress={() => pick(k)}
              style={({ pressed }) => [styles.row, i > 0 && styles.rowLine, pressed && { backgroundColor: C.fill }]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.rowTitle}>{name}</Text>
                <Text style={styles.rowSub}>{sub}</Text>
              </View>
              <Text style={styles.chev}>›</Text>
            </Pressable>
          ))}
        </View>
      </>
    );
  }
  return (
    <>
      <H>Sign in: {ROLE_NAME[role]}</H>
      {role === 'driver' ? (DRIVER_LOGIN === 'sms' ? <PhoneLogin /> : <PhonePasswordLogin />) : <EmailLogin />}
      <Btn title="Back: pick a different profile" kind="ghost" onPress={() => pick(null)} />
    </>
  );
}

function EmailLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setErr('');
    if (!email.trim() || !password) return setErr('Enter your email and password.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) setErr('That email and password did not match. Try again.');
  }
  return (
    <>
      <L>Sign in with the email and password your admin gave you.</L>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={go} />
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={go} busy={busy} />
    </>
  );
}

function PhonePasswordLogin() {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setErr('');
    const e164 = toE164(phone);
    if (!isValidPhone(e164)) return setErr('Enter your full cell number, like 082 123 4567.');
    if (!password) return setErr('Enter the password your control room gave you.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: driverEmail(e164), password });
    setBusy(false);
    if (error) setErr('That cell number and password did not match. Try again, or ask your control room.');
  }
  return (
    <>
      <L>Drivers: sign in with your cell number and the password your control room gave you.</L>
      <Field label="Cell number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="082 123 4567" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={go} />
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={go} busy={busy} />
    </>
  );
}

function PhoneLogin() {
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function send() {
    setErr('');
    const e164 = toE164(phone);
    if (!isValidPhone(e164)) return setErr('Enter your full cell number, like 082 123 4567.');
    setBusy(true);
    // shouldCreateUser: false, so only numbers an admin has added can sign in.
    const { error } = await supabase.auth.signInWithOtp({ phone: e164, options: { shouldCreateUser: false } });
    setBusy(false);
    if (error) {
      const wait = error.status === 429 || /second|rate|limit/i.test(error.message ?? '');
      return setErr(wait ? 'Wait a minute before asking for a new code.' : 'We could not send a code to that number. Check it, or ask your control room to add you.');
    }
    setSentTo(e164); setCode('');
  }

  async function verify() {
    setErr('');
    if (code.trim().length < 6) return setErr('Enter the 6-digit code from the SMS.');
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone: sentTo, token: code.trim(), type: 'sms' });
    setBusy(false);
    if (error) setErr('That code did not work. Check it, or send a new one.');
  }

  if (!sentTo) {
    return (
      <>
        <L>Drivers: enter your cell number and we will SMS you a code.</L>
        <Field label="Cell number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" autoComplete="tel" placeholder="082 123 4567" onSubmitEditing={send} />
        <ErrorText text={err} />
        <Btn title="Send me a code" onPress={send} busy={busy} />
      </>
    );
  }
  return (
    <>
      <L>We sent a code to {sentTo}.</L>
      <Field label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} onSubmitEditing={verify} />
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={verify} busy={busy} />
      <Btn title="Send a new code" kind="ghost" onPress={send} disabled={busy} />
      <Btn title="Use a different number" kind="ghost" onPress={() => { setSentTo(''); setErr(''); }} />
    </>
  );
}

function Consent({ uid, onDone }) {
  const [busy, setBusy] = useState(false);
  async function agree() {
    setBusy(true);
    await supabase.from('profiles').update({ popia_consent_at: new Date().toISOString() }).eq('id', uid);
    setBusy(false);
    onDone();
  }
  return (
    <>
      <H>Your information</H>
      <View style={{ gap: 10 }}>
        <L>To run loads, this app records:</L>
        <Text style={styles.li}>• Drivers' location, only while clocked in</Text>
        <Text style={styles.li}>• Photos of trucks and delivery notes</Text>
        <Text style={styles.li}>• Shift times, job events and approvals</Text>
        <L>Your transporter and the client on each load can see what relates to that load. During this pilot the data is stored on servers in Europe. You can ask for your data, or ask us to delete it, at any time.</L>
      </View>
      <Pill text="Pilot version" tone="mut" />
      <Btn title="I agree" onPress={agree} busy={busy} />
      <Btn title="Sign out" kind="ghost" onPress={() => supabase.auth.signOut()} />
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 16, paddingBottom: 48, width: '100%', alignSelf: 'center' },
  bar: { paddingHorizontal: 20, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: C.line, alignItems: 'center', zIndex: 2 },
  logo: { width: 180, height: 32 },
  li: { fontSize: 17, color: C.ink, fontFamily: FONT },
  list: { backgroundColor: C.card, borderRadius: 24, overflow: 'hidden', ...SHADOW },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingHorizontal: 18, paddingVertical: 10, gap: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  rowTitle: { fontSize: 17, fontWeight: '600', color: C.ink, fontFamily: FONT },
  rowSub: { fontSize: 14, color: C.mut, marginTop: 2, fontFamily: FONT },
  chev: { fontSize: 26, color: 'rgba(60, 60, 67, 0.3)', fontWeight: '300' }
});
