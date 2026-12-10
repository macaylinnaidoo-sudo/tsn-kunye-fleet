import { useCallback, useEffect, useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { supabase, C } from './src/lib';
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

  const props = { uid, profile, Shell };
  if (profile.role === 'driver') return <Driver {...props} />;
  if (profile.role === 'dispatcher') return <Control {...props} />;
  if (profile.role === 'client') return <Client {...props} />;
  return <Admin {...props} />;
}

export function Shell({ children, wide }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.white }}>
      <StatusBar style="dark" />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.wrap, { maxWidth: wide ? 1100 : 640 }]} keyboardShouldPersistTaps="handled">
          <Image source={require('./assets/logo.png')} style={styles.logo} resizeMode="contain" accessibilityLabel="TSN Kunye, Bridging the gap" />
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Login() {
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
      <H>Welcome</H>
      <L>Sign in with the details your admin gave you.</L>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={go} />
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={go} busy={busy} />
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
  logo: { width: 210, height: 36, marginBottom: 4 },
  li: { fontSize: 17, color: C.ink }
});
