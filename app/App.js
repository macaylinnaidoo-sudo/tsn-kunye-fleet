import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Linking, Platform, Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { supabase, alpha, BRAND, logoUrl, applyBrand, C, GLASS, FONT, SHADOW, CARD_GLASS, toE164, isValidPhone, DRIVER_LOGIN, driverEmail, RESET_LINK, SITE_URL, authMessage, passwordRules, PRIVACY_URL, SUPPORT_URL, PUBLIC_SITE, SUPPORT_EMAIL, CONSENT_UPDATED, signOut } from './src/lib';
import { Icon } from './src/icons';
import { Btn, Card, Checklist, ErrorText, Eyebrow, Field, H, L, Notice, PasswordField, Pill, Pills, EASE, pressedStyle, useLayout, Section } from './src/ui';
import { go, haptic, useBack, setScroller, pullRefresh, installState, promptInstall } from './src/native';
import Driver from './src/roles/Driver';
import Control from './src/roles/Control';
import Client from './src/roles/Client';
import Admin from './src/roles/Admin';
import Manager from './src/roles/Manager';
import HelpChat from './src/components/HelpChat';
import { CallLayer } from './src/calls';
import { useChatFeed } from './src/chat';
import BrandEditor from './src/components/BrandEditor';
import RateCards from './src/components/RateCards';
import Permissions, { permsAsked } from './src/components/Permissions';
import { registerWorker } from './src/permissions';
import { ensurePush } from './src/push';
import { isNetwork, remember, recall, forgetCache, offlineSession } from './src/outbox';
import { Register, FinishRegistration, AwaitingApproval, CustomerOnboarding } from './src/components/Signup';
import { LegalPage, legalPath } from './src/components/Legal';
import TrackPage from './src/components/Track';
import { useTwoStep, TwoStepCode, TwoStepSetup } from './src/components/TwoStep';

const LEGAL = legalPath();
// Public tracking page for receivers: /track/<64 hex characters>, no login.
const TRACK = Platform.OS === 'web' && typeof window !== 'undefined' ? (window.location.pathname.match(/^\/track\/([0-9a-f]{64})\/?$/)?.[1] ?? null) : null;
const WEB = Platform.OS === 'web';

export default function App() {
  const [session, setSession] = useState(null);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState(null);
  const [resetting, setResetting] = useState(RESET_LINK.opened);
  const [account, setAccount] = useState(false);
  const [permsDone, setPermsDone] = useState(null);
  useEffect(() => { permsAsked().then(setPermsDone); registerWorker(); }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data, error: sessionError }) => {
      // No signal and the login token has run out: a driver carries on offline with the login saved on the phone.
      if (!data.session && sessionError && isNetwork(sessionError)) {
        const off = await offlineSession();
        if (off) data = { session: off };
      }
      // A session ended elsewhere (signed out on another device, password reset) still has a valid-looking
      // token here for up to an hour; server functions then refuse it. Check with the server and sign out locally.
      if (data.session) {
        const { error } = await supabase.auth.getUser();
        if (error && !isNetwork(error) && [401, 403].includes(error.status)) { await supabase.auth.signOut({ scope: 'local' }); data = { session: null }; }
      }
      setSession(data.session); setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setResetting(true);
      if (event === 'INITIAL_SESSION' && !s) return;   // the check above decides, also when there is no signal
      if (event === 'SIGNED_OUT') { forgetCache(); setResetting(false); setAccount(false); if (applyBrand(null)) window.location.reload(); }
      setSession(s);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const uid = session?.user?.id;
  const loadProfile = useCallback(async () => {
    if (!uid) { setProfile(null); return; }
    const { data, error } = await supabase.from('profiles').select('*, companies!profiles_company_id_fkey(id, name, kind, status, review_note, brand_color, brand_logo)').eq('id', uid).single();
    if (!data && error && isNetwork(error)) {
      // No signal: the profile this phone saw last, so a driver can keep working.
      const saved = await recall(`profile-${uid}`);
      if (saved) { applyBrand(saved.companies); setProfile(saved); }
      return;
    }
    if (data) remember(`profile-${uid}`, data);
    if (data && applyBrand(data.companies)) { window.location.reload(); return; }
    setProfile(data ?? null);
  }, [uid]);
  useEffect(() => { loadProfile(); }, [loadProfile]);
  // Opened without signal: fetch the profile again once signal is back.
  useEffect(() => {
    if (!WEB || typeof window === 'undefined') return undefined;
    window.addEventListener('online', loadProfile);
    return () => window.removeEventListener('online', loadProfile);
  }, [loadProfile]);
  // Two-step login for the platform admin and company admins (security assessment H1).
  const [twoStep, recheckTwoStep] = useTwoStep(profile?.role, uid);
  // Push notifications: (re)subscribe this phone for whoever is signed in, once they have allowed notifications.
  useEffect(() => {
    if (!profile?.id || profile.role === 'pending') return undefined;
    ensurePush(profile.id);
    const again = () => ensurePush(profile.id);
    if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('tsn-notify-granted', again);
    return () => { if (typeof window !== 'undefined' && window.removeEventListener) window.removeEventListener('tsn-notify-granted', again); };
  }, [profile?.id, profile?.role]);
  // The phone's back button closes the Account page.
  useBack(account, () => setAccount(false));

  if (TRACK) return <Shell><TrackPage token={TRACK} /></Shell>;
  if (LEGAL) return <Shell><LegalPage which={LEGAL} onBack={() => { window.location.href = '/'; }} /></Shell>;
  if (!ready) return <Boot text="Loading" />;
  if (!session) return <Shell><Login /></Shell>;
  if (resetting) return <Shell><NewPassword onDone={() => setResetting(false)} /></Shell>;
  if (!profile) return <Boot text="Loading your account" />;
  // A new login from the register form: create the company once the email is confirmed.
  if (profile.role === 'pending' && session.user.user_metadata?.invite?.customer_id) return <Shell><CustomerOnboarding user={session.user} onDone={loadProfile} /><DeleteAccount profile={profile} email={session.user.email} /></Shell>;
  if (profile.role === 'pending') return <Shell><FinishRegistration user={session.user} onDone={loadProfile} /><DeleteAccount profile={profile} email={session.user.email} /></Shell>;
  if (twoStep === null) return <Boot text="Checking your login" />;
  if (twoStep === 'code') return <Shell><TwoStepCode onDone={recheckTwoStep} /></Shell>;
  if (twoStep === 'setup') return <Shell><TwoStepSetup onDone={recheckTwoStep} /></Shell>;
  if (account) return <Shell><Account profile={profile} email={session.user.email} onClose={() => go(() => setAccount(false), 'back')} /></Shell>;
  if (!profile.popia_consent_at || new Date(profile.popia_consent_at) < new Date(CONSENT_UPDATED)) {
    return <Shell><Consent uid={uid} role={profile.role} again={!!profile.popia_consent_at} onDone={loadProfile} /></Shell>;
  }
  if (permsDone === false) return <Shell><Permissions role={profile.role} onboarding onDone={() => setPermsDone(true)} /></Shell>;
  if (['dispatcher', 'manager', 'client'].includes(profile.role) && profile.companies && profile.companies.status !== 'active') {
    return <Shell><AwaitingApproval profile={profile} onRefresh={loadProfile} /><DeleteAccount profile={profile} email={session.user.email} /></Shell>;
  }
  if (profile.role !== 'admin' && !profile.company_id) {
    return <Shell><H>Almost there</H><L>Your login works, but an admin still needs to link it to a company. Ask your TSN Kunye contact.</L><Btn title="Sign out" kind="secondary" onPress={() => signOut()} /></Shell>;
  }

  if (chosenRole && chosenRole !== profile.role) {
    return <Shell><H>Different profile</H><L>{`You picked ${ROLE_NAME[chosenRole]}, but this login is set up as ${ROLE_NAME[profile.role] ?? profile.role}.`}</L>
      <Btn title={`Continue as ${ROLE_NAME[profile.role] ?? profile.role}`} onPress={() => { chosenRole = null; loadProfile(); }} />
      <Btn title="Sign out" kind="secondary" onPress={() => { chosenRole = null; signOut(); }} /></Shell>;
  }
  const props = { uid, profile, Shell };
  const Role = { driver: Driver, dispatcher: Control, manager: Manager, client: Client }[profile.role] ?? Admin;
  return <AccountButton.Provider value={() => go(() => setAccount(true), 'forward')}><HelpRole.Provider value={profile.role}><Role {...props} /><Talk profile={profile} /></HelpRole.Provider></AccountButton.Provider>;
}

// Message badges and alerts, and incoming calls, while signed in (any screen).
function Talk({ profile }) {
  useChatFeed(profile);
  return <CallLayer profile={profile} />;
}

// Lets the top bar show an "Account" button once someone is signed in.
const AccountButton = createContext(null);
// The signed-in profile, so the shell can show the help chat.
const HelpRole = createContext(null);

export function Shell({ children, wide }) {
  const openAccount = useContext(AccountButton);
  const helpRole = useContext(HelpRole);
  const scroll = useRef(null);
  const [scrolled, setScrolled] = useState(false);
  const { desktop } = useLayout();
  usePull(scroll);
  const header = (
    <View nativeID="tsn-header" style={[styles.header, WEB && styles.headerWeb, desktop && { paddingHorizontal: 32 }, scrolled && styles.headerScrolled]}>
      <View style={[styles.top, { maxWidth: wide ? 1100 : 640 }]}>
        <BrandLogo />
        {openAccount ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Your account" onPress={() => { haptic(); openAccount(); }} hitSlop={8}
            style={({ pressed }) => [styles.acct, GLASS, EASE, pressedStyle(pressed, 0.94)]}>
            <Text style={styles.acctText}>Account</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
  const body = (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} nativeID="tsn-scroll" style={WEB && styles.scrollWeb} contentContainerStyle={[styles.wrap, WEB && styles.wrapWeb, desktop && styles.wrapDesktop, { maxWidth: wide ? 1100 : 640 }]}
        keyboardShouldPersistTaps="handled" scrollEventThrottle={32}
        onScroll={(e) => { const y = e.nativeEvent.contentOffset.y > 6; if (y !== scrolled) setScrolled(y); }}>
        {!WEB ? null : <InstallBanner />}
        {children}
        {openAccount ? (
          <View style={{ gap: 6, marginTop: 12 }}>
            <SecureNote>Your data is private and protected under POPIA.</SecureNote>
            <LegalLinks />
          </View>
        ) : null}
        {BRAND.logo ? <Text style={styles.powered}>Powered by TSN Kunye Fleet</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
  if (WEB) {
    // Website: the header floats over the page as frosted glass, like an iPhone app's top bar.
    return (
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        <Glow />
        {body}
        <PullIndicator />
        {header}
        <StatusStrip />
        {helpRole ? <HelpChat role={helpRole} desktop={desktop} /> : null}
      </View>
    );
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <StatusBar style="dark" />
      <Glow />
      {header}
      {body}
      {helpRole ? <HelpChat role={helpRole} /> : null}
    </SafeAreaView>
  );
}

// Home-screen app on iPhone: the clock and battery are drawn in white over the top of the page,
// so a strip in the company colour sits behind them (zero high everywhere else).
function StatusStrip() {
  return <View pointerEvents="none" style={styles.statusStrip} />;
}

// Pull down at the top of a page to reload it (website only; the phone app has its own).
// Moves the page and the spinner directly, so the drag stays smooth on slower phones.
const PULL_AT = 72;
function usePull(scroll) {
  useEffect(() => {
    if (!WEB) return undefined;
    const el = scroll.current?.getScrollableNode?.() ?? document.getElementById('tsn-scroll');
    if (!el) return undefined;
    setScroller(el);
    const content = () => el.firstElementChild;
    const spot = () => document.getElementById('tsn-pull');
    let startY = null, dist = 0, armed = false, busy = false;
    const paint = (d, spin) => {
      const c = content(), s = spot();
      if (c) { c.style.transition = d ? 'none' : 'transform 280ms cubic-bezier(.2,.8,.2,1)'; c.style.transform = d ? `translateY(${d}px)` : ''; }
      if (s) {
        s.style.transition = d ? 'none' : 'opacity 200ms, transform 280ms cubic-bezier(.2,.8,.2,1)';
        s.style.opacity = d ? String(Math.min(1, d / PULL_AT)) : '0';
        s.style.transform = `translateY(${Math.max(0, d - 44)}px) rotate(${spin ? 0 : d * 4}deg)`;
        s.dataset.spin = spin ? '1' : '';
      }
    };
    const start = (e) => {
      startY = null;
      if (busy || el.scrollTop > 0 || e.touches.length !== 1 || !pullRefresh()) return;
      if (e.target.closest?.('.leaflet-container, textarea, [data-nopull]')) return;
      startY = e.touches[0].clientY; dist = 0; armed = false;
    };
    const move = (e) => {
      if (startY == null) return;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0 || el.scrollTop > 0) { if (dist) { dist = 0; paint(0); } return; }
      if (e.cancelable) e.preventDefault();
      dist = Math.min(130, dy * 0.45);
      paint(dist);
      if (dist >= PULL_AT && !armed) { armed = true; haptic(); } else if (dist < PULL_AT) armed = false;
    };
    const end = async () => {
      if (startY == null) return;
      startY = null;
      if (dist >= PULL_AT) {
        const fn = pullRefresh();
        busy = true; paint(PULL_AT - 8, true);
        try { await Promise.race([Promise.resolve(fn?.()), new Promise((r) => setTimeout(r, 10000))]); } catch { /* the screen shows its own errors */ }
        busy = false;
      }
      dist = 0; paint(0);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end);
    };
  }, [scroll]);
}

function PullIndicator() {
  return (
    <View pointerEvents="none" style={styles.pullWrap}>
      <View nativeID="tsn-pull" style={[styles.pull, GLASS, SHADOW, { opacity: 0 }]}>
        <View style={styles.pullRing} />
      </View>
    </View>
  );
}

// "Add to Home Screen" tip for phones using the website in the browser. Hidden for 7 days when closed.
const INSTALL_KEY = 'tsn-install-hidden';
const INSTALL_STEPS = {
  ios: ['Tap the Share button ', 'share', ' in Safari, then Add to Home Screen. Open TSN Fleet from your home screen.'],
  samsung: ['Tap the menu ', 'menu', ' at the bottom right, then Add page to, then Home screen. Open TSN Fleet from your home screen.'],
  'android-menu': ['Tap the browser menu ', 'more', ' at the top right, then Install app or Add to Home screen. Open TSN Fleet from your home screen.']
};
// Steps text with the browser's own button drawn inline, so people know what to look for.
function StepText({ parts }) {
  const [before, icon, after] = parts;
  return <Text style={styles.installText}>{before}<Icon name={icon} size={17} color={C.ink} weight={2} style={{ verticalAlign: 'text-bottom' }} />{after}</Text>;
}
// Small lock and a privacy line, under sign-in forms and screens.
function SecureNote({ children }) {
  return <Text style={styles.foot}><Icon name="lock" size={13} color={C.mut} weight={2.2} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />{children}</Text>;
}
function InstallBanner() {
  const [how, setHow] = useState(null);
  const [steps, setSteps] = useState(false);
  useEffect(() => {
    const check = () => {
      let hidden = 0;
      try { hidden = Number(window.localStorage.getItem(INSTALL_KEY) || 0); } catch { /* private mode */ }
      if (Date.now() - hidden > 7 * 864e5) setHow(installState());
    };
    const t = setTimeout(check, 1500);
    window.addEventListener('beforeinstallprompt', check);
    return () => { clearTimeout(t); window.removeEventListener('beforeinstallprompt', check); };
  }, []);
  if (!how) return null;
  const close = () => { try { window.localStorage.setItem(INSTALL_KEY, String(Date.now())); } catch { /* private mode */ } setHow(null); };
  return (
    <View style={[styles.install, CARD_GLASS, SHADOW]} accessibilityRole="summary">
      <Image source={{ uri: '/icon-192.png' }} style={styles.installIcon} accessibilityIgnoresInvertColors />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.installTitle}>Get the TSN Fleet app</Text>
        {how === 'inapp'
          ? <Text style={styles.installText}>You opened this inside another app. Tap the <Icon name="more" size={17} color={C.ink} weight={2} style={{ verticalAlign: 'text-bottom' }} /> menu and choose <Text style={{ fontWeight: '700' }}>Open in Chrome</Text> (or your browser) to install the app and get job alerts.</Text>
          : steps && INSTALL_STEPS[how]
            ? <StepText parts={INSTALL_STEPS[how]} />
            : <Text style={styles.installText}>Full screen, opens faster and gets job alerts. Free, no app store needed.</Text>}
        <View style={{ flexDirection: 'row', gap: 16, marginTop: 6 }}>
          {how === 'android'
            ? <Pressable accessibilityRole="button" hitSlop={8} onPress={async () => { haptic(); if (await promptInstall()) setHow(null); }}><Text style={styles.link}>Install</Text></Pressable>
            : !steps && how !== 'inapp' ? <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { haptic(); setSteps(true); }}><Text style={styles.link}>Show me how</Text></Pressable> : null}
          <Pressable accessibilityRole="button" hitSlop={8} onPress={close}><Text style={[styles.link, { color: C.mut }]}>Not now</Text></Pressable>
        </View>
      </View>
    </View>
  );
}

// Full-screen start-up screen while the app checks who is signed in. Matches the splash in index.html.
function Boot({ text }) {
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', gap: 22 }} accessibilityLabel={text} accessibilityRole="progressbar">
      <Glow />
      {WEB ? <StatusStrip /> : null}
      <BrandLogo big />
      <ActivityIndicator color={C.mut} />
    </View>
  );
}

// The company's own logo when it has set one, otherwise the TSN Kunye logo.
function BrandLogo({ big }) {
  const [failed, setFailed] = useState(false);
  const url = !failed && logoUrl(BRAND.logo);
  if (url) {
    return <Image source={{ uri: url }} onError={() => setFailed(true)} style={big ? styles.brandLogoBig : styles.brandLogo} resizeMode="contain"
      accessibilityLabel={BRAND.name ? `${BRAND.name} logo` : 'Company logo'} />;
  }
  return <Image source={require('./assets/logo.png')} style={big ? styles.logoBig : styles.logo} resizeMode="contain" accessibilityLabel="TSN Kunye, Bridging the gap" />;
}

// Soft red light behind the content, like the hero on tsnkunye.co.za.
function Glow() {
  const blur = Platform.OS === 'web' ? { filter: 'blur(90px)' } : { opacity: 0.5 };
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
      <View style={[styles.orb, { top: -120, right: -140, width: 420, height: 420, backgroundColor: alpha(C.red, 0.22) }, blur]} />
      <View style={[styles.orb, { top: '38%', left: '30%', width: 360, height: 360, backgroundColor: alpha(C.red, 0.08) }, blur]} />
      <View style={[styles.orb, { bottom: -160, left: -160, width: 380, height: 380, backgroundColor: alpha(C.redDark, 0.14) }, blur]} />
    </View>
  );
}

const ROLES = [
  ['driver', 'Driver', 'Cell number and password'],
  ['dispatcher', 'Control room', 'Dispatch and live map'],
  ['client', 'Client', 'Book trucks and approve deliveries'],
  ['manager', 'Admin', 'Your company: profit, reports and staff'],
];
// TSN Kunye's own platform login (all subscriber companies). Not on the main picker: a small link under it.
const ROLE_NAME = { ...Object.fromEntries(ROLES.map(([k, n]) => [k, n])), admin: 'TSN Kunye platform' };
let chosenRole = null;

function Login() {
  const [role, setRole] = useState(null);
  const [forgot, setForgot] = useState(null); // email to prefill, or null
  const [registering, setRegistering] = useState(false);
  function pick(r) { chosenRole = r; setRole(r); }
  if (registering) return <><Register onBack={() => setRegistering(false)} /><Footer /></>;
  if (role !== null && role !== 'driver' && (forgot !== null || RESET_LINK.error)) {
    return <><ForgotEmail start={forgot ?? ''} onBack={() => { RESET_LINK.error = ''; setForgot(null); }} /><Footer /></>;
  }
  return (
    <>
      <Eyebrow text="TSNK FLEET MANAGEMENT" />
      <View>
        <Text style={styles.hero}>Bridging the gap</Text>
        <Text style={[styles.hero, { color: C.redInk }]}>on every load.</Text>
      </View>
      <L>Who are you signing in as?</L>
      <Notice text={RESET_LINK.error} tone="warn" />
      <Pills items={ROLES.map(([k, name]) => [k, name])} value={role} onChange={pick} />
      {role ? (
        <Card style={{ gap: 14 }}>
          <Text style={styles.cardTitle}>Sign in as {ROLE_NAME[role].toLowerCase()}</Text>
          {role === 'driver' ? (DRIVER_LOGIN === 'sms' ? <PhoneLogin /> : <PhonePasswordLogin />) : <EmailLogin onForgot={setForgot} />}
        </Card>
      ) : null}
      {role !== 'admin' ? (
        <Pressable accessibilityRole="link" onPress={() => pick('admin')} hitSlop={8} style={{ alignSelf: 'center' }}>
          <Text style={styles.link}>TSN Kunye staff sign-in</Text>
        </Pressable>
      ) : null}
      <View style={{ gap: 8, marginTop: 4 }}>
        <L>New here? Transporters get 3 months free. Clients are always free.</L>
        <Btn title="Register your company" kind="secondary" onPress={() => setRegistering(true)} />
      </View>
      <Footer />
    </>
  );
}

function Footer() {
  return (
    <View style={{ gap: 4, marginTop: 8 }}>
      <SecureNote>Secure, encrypted sign-in. Your data is handled under POPIA.</SecureNote>
      <Text style={styles.foot}>Trouble signing in? Ask your control room or your TSN Kunye contact.</Text>
      <LegalLinks />
    </View>
  );
}

// Terms, privacy policy and support, reachable before and after sign-in (App Store 1.5 and 5.1.1, Google Play User Data).
function LegalLinks() {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 18, flexWrap: 'wrap' }}>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`${PUBLIC_SITE}/terms`)} hitSlop={10}><Text style={styles.link}>Terms of use</Text></Pressable>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(PRIVACY_URL)} hitSlop={10}><Text style={styles.link}>Privacy policy</Text></Pressable>
      <Pressable accessibilityRole="link" onPress={() => Linking.openURL(SUPPORT_URL)} hitSlop={10}><Text style={styles.link}>Help and contact</Text></Pressable>
    </View>
  );
}

function EmailLogin({ onForgot }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState('');
  const pw = useRef(null);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function go() {
    setErr('');
    if (!validEmail) return setErr('Enter a valid email address, like name@company.co.za.');
    if (!password) return setErr('Enter your password.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    setBusy(false);
    if (error?.code === 'email_not_confirmed' || /not confirmed/i.test(error?.message ?? '')) {
      setUnconfirmed(email.trim().toLowerCase());
      return setErr('Confirm your email first: open the link we emailed you when you registered.');
    }
    if (error) { setPassword(''); setErr(authMessage(error, 'That email and password did not match. Try again, or reset your password.')); }
  }
  async function resend() {
    const { error } = await supabase.auth.resend({ type: 'signup', email: unconfirmed, options: { emailRedirectTo: SITE_URL } });
    setErr(error ? authMessage(error, 'Wait a minute, then try again.') : `We sent a new confirmation link to ${unconfirmed}.`);
  }

  return (
    <>
      <L>Sign in with your work email and password.</L>
      <Field label="Email" value={email} onChangeText={setEmail} autoFocus autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" inputMode="email" autoComplete="username" textContentType="username"
        returnKeyType="next" onSubmitEditing={() => pw.current?.focus()} blurOnSubmit={false} placeholder="name@company.co.za" />
      <PasswordField ref={pw} value={password} onChangeText={setPassword} autoComplete="current-password"
        textContentType="password" returnKeyType="go" onSubmitEditing={go} />
      <Pressable accessibilityRole="link" onPress={() => onForgot(email.trim())} hitSlop={8} style={{ alignSelf: 'flex-end' }}>
        <Text style={styles.link}>Forgot password?</Text>
      </Pressable>
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={go} busy={busy} />
      {unconfirmed ? <Btn title="Send the confirmation email again" kind="secondary" onPress={resend} /> : null}
    </>
  );
}

// Sends a reset link. Always shows the same message, so nobody can use it to check who has an account.
function ForgotEmail({ start, onBack }) {
  const [email, setEmail] = useState(start);
  const [err, setErr] = useState(RESET_LINK.error);
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (!wait) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    setErr('');
    const e = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return setErr('Enter a valid email address.');
    if (e.endsWith('@drivers.tsnkunye.co.za')) return setErr('Drivers: ask your control room to reset your password.');
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(e, { redirectTo: SITE_URL });
    setBusy(false);
    const msg = authMessage(error, '');
    if (msg) return setErr(msg);
    setSent(e); setWait(60);
  }

  return (
    <>
      <Eyebrow text="FORGOT PASSWORD" />
      <H>Reset your password</H>
      {sent ? (
        <Notice text={`If ${sent} has an account, we've emailed it a link to set a new password. The link works once and expires in an hour. Check your spam folder too.`} />
      ) : (
        <L>Enter your email and we'll send you a link to set a new password.</L>
      )}
      <Field label="Email" value={email} onChangeText={setEmail} autoFocus autoCapitalize="none" autoCorrect={false}
        keyboardType="email-address" inputMode="email" autoComplete="username" textContentType="username"
        returnKeyType="send" onSubmitEditing={send} placeholder="name@company.co.za" />
      <ErrorText text={err} />
      <Btn title={sent ? (wait ? `Send again in ${wait}s` : 'Send the link again') : 'Send reset link'} onPress={send} busy={busy} disabled={wait > 0} />
      <Btn title="Back to sign in" kind="ghost" onPress={onBack} />
    </>
  );
}

function PhonePasswordLogin() {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);
  const pw = useRef(null);
  async function go() {
    setErr('');
    const e164 = toE164(phone);
    if (!isValidPhone(e164)) return setErr('Enter your full cell number, like 082 123 4567.');
    if (!password) return setErr('Enter the password your control room gave you.');
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: driverEmail(e164), password });
    setBusy(false);
    if (error) { setPassword(''); setErr(authMessage(error, 'That cell number and password did not match. Try again, or ask your control room.')); }
  }
  return (
    <>
      <L>Drivers: sign in with your cell number and the password your control room gave you.</L>
      <Field label="Cell number" value={phone} onChangeText={setPhone} autoFocus keyboardType="phone-pad" inputMode="tel"
        autoComplete="username" textContentType="username" placeholder="082 123 4567"
        returnKeyType="next" onSubmitEditing={() => pw.current?.focus()} blurOnSubmit={false} />
      <PasswordField ref={pw} value={password} onChangeText={setPassword} autoComplete="current-password"
        textContentType="password" returnKeyType="go" onSubmitEditing={go} />
      <Pressable accessibilityRole="button" onPress={() => setHelp((h) => !h)} hitSlop={8} style={{ alignSelf: 'flex-end' }}>
        <Text style={styles.link}>Forgot password?</Text>
      </Pressable>
      {help ? <Notice tone="info" text="Call or WhatsApp your control room. They can reset your password in the app and give you a new one. You can change it under Account once you're signed in." /> : null}
      <ErrorText text={err} />
      <Btn title="Sign in" onPress={go} busy={busy} />
    </>
  );
}

// Shown after someone opens the reset link from their email.
function NewPassword({ onDone }) {
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const confirm = useRef(null);
  const rules = passwordRules(pw1);
  async function save() {
    setErr('');
    if (!rules.every(([, ok]) => ok)) return setErr('Your new password needs to meet all the rules below.');
    if (pw1 !== pw2) return setErr("The two passwords don't match.");
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw1 });
    setBusy(false);
    if (error) return setErr(/different|same/i.test(error.message ?? '') ? 'Pick a password you have not used here before.' : authMessage(error, 'We could not save that password. Ask for a new reset link and try again.'));
    setDone(true);
  }
  if (done) return (
    <>
      <Eyebrow text="PASSWORD CHANGED" />
      <H>You're all set</H>
      <Notice text="Your new password is saved. Use it next time you sign in." />
      <Btn title="Continue" onPress={onDone} />
    </>
  );
  return (
    <>
      <Eyebrow text="RESET PASSWORD" />
      <H>Set a new password</H>
      <NewPasswordFields pw1={pw1} setPw1={setPw1} pw2={pw2} setPw2={setPw2} confirm={confirm} onSubmit={save} rules={rules} autoFocus />
      <ErrorText text={err} />
      <Btn title="Save new password" onPress={save} busy={busy} />
      <Btn title="Cancel and sign out" kind="ghost" onPress={() => signOut()} />
    </>
  );
}

function NewPasswordFields({ pw1, setPw1, pw2, setPw2, confirm, onSubmit, rules, autoFocus, first }) {
  return (
    <>
      <PasswordField ref={first} label="New password" value={pw1} onChangeText={setPw1} autoFocus={autoFocus}
        autoComplete="new-password" textContentType="newPassword" passwordRules="minlength: 8; required: lower; required: digit;"
        returnKeyType="next" onSubmitEditing={() => confirm.current?.focus()} blurOnSubmit={false} />
      <Checklist items={rules} />
      <PasswordField ref={confirm} label="Type it again" value={pw2} onChangeText={setPw2}
        autoComplete="new-password" textContentType="newPassword" returnKeyType="done" onSubmitEditing={onSubmit} />
      {pw2 ? <Checklist items={[['Both passwords match', pw1 === pw2]]} /> : null}
    </>
  );
}

// Signed-in account page: who you are, change password, sign out.
function Account({ profile, email, onClose }) {
  const [current, setCurrent] = useState('');
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const newRef = useRef(null);
  const confirm = useRef(null);
  const rules = passwordRules(pw1);
  const isDriver = email?.endsWith('@drivers.tsnkunye.co.za');
  const signIn = isDriver ? '+' + email.split('@')[0] : email;

  async function change() {
    setErr(''); setOk('');
    if (!current) return setErr('Enter your current password.');
    if (!rules.every(([, v]) => v)) return setErr('Your new password needs to meet all the rules.');
    if (pw1 !== pw2) return setErr("The two new passwords don't match.");
    if (pw1 === current) return setErr('Your new password must be different from the current one.');
    setBusy(true);
    // Check the current password first, so a phone left unlocked can't be used to take over the account.
    const check = await supabase.auth.signInWithPassword({ email, password: current });
    if (check.error) { setBusy(false); return setErr(authMessage(check.error, 'Your current password is not right.')); }
    const { error } = await supabase.auth.updateUser({ password: pw1 });
    setBusy(false);
    if (error) return setErr(authMessage(error, 'We could not save that password. Try again.'));
    setCurrent(''); setPw1(''); setPw2('');
    setOk('Password changed. Use the new one next time you sign in.');
  }

  return (
    <>
      <Eyebrow text="ACCOUNT" />
      <H>{profile.full_name || 'Your account'}</H>
      <Card>
        <Text style={styles.k}>Signed in with</Text><Text style={styles.v}>{signIn}</Text>
        <Text style={styles.k}>Profile</Text><Text style={styles.v}>{ROLE_NAME[profile.role] ?? profile.role}</Text>
        {profile.companies?.name ? <><Text style={styles.k}>Company</Text><Text style={styles.v}>{profile.companies.name}</Text></> : null}
      </Card>
      <Section icon="key" title="Change password" summary="Pick a new password for this login">
        <PasswordField label="Current password" value={current} onChangeText={setCurrent} autoComplete="current-password"
          textContentType="password" returnKeyType="next" onSubmitEditing={() => newRef.current?.focus()} blurOnSubmit={false} />
        <NewPasswordFields first={newRef} pw1={pw1} setPw1={setPw1} pw2={pw2} setPw2={setPw2} confirm={confirm} onSubmit={change} rules={rules} />
        <ErrorText text={err} />
        <Notice text={ok} />
        <Btn title="Change password" onPress={change} busy={busy} />
      </Section>
      <Section icon="bell" title="Permissions" summary="Location, camera and notifications on this device">
        <Permissions role={profile.role} noTitle />
      </Section>
      {['dispatcher', 'manager'].includes(profile.role) && profile.companies?.id ? (
        <Section icon="rates" title="Rates" summary="Your standard rate and per-client rates">
          <RateCards company={profile.companies} noTitle />
        </Section>
      ) : null}
      {['dispatcher', 'manager', 'client'].includes(profile.role) && profile.companies?.id ? (
        <Section icon="palette" title="Company branding" summary="Your logo and colour in the app">
          <BrandEditor company={profile.companies} own bare />
        </Section>
      ) : null}
      <Section icon="shield" title="Privacy and your data" summary="Your consent, a copy of your data, delete your account">
        <L>{`You agreed to how we use your information on ${new Date(profile.popia_consent_at).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' })}. To get a copy of your data, or to withdraw consent, email ${SUPPORT_EMAIL}.`}</L>
        <LegalLinks />
        <DeleteAccount profile={profile} email={email} />
      </Section>
      <Btn title="Back" kind="secondary" onPress={onClose} />
      <Btn title="Sign out" kind="ghost" onPress={() => signOut()} />
      <Btn title="Sign out on all devices" kind="ghost" onPress={() => signOut({ scope: 'global' })} />
    </>
  );
}

// In-app account deletion (App Store 5.1.1(v), Google Play account deletion policy).
// Deletes the login and personal details for good. Business records (loads, delivery notes, vehicle checks)
// stay with the company without the person's name, as the privacy policy explains.
function DeleteAccount({ profile, email }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const hasPassword = !!email; // SMS-code drivers have no email or password on their login
  const keeps = {
    driver: 'Trips, vehicle checks and delivery notes you completed stay with your transporter as business records, without your name. Your ID, licence and PrDP copies are deleted.',
    dispatcher: "Your company's loads, trucks, drivers and invoices stay with your company. To close the whole company account, contact us.",
    manager: "Your company's loads, trucks, drivers, figures and invoices stay with your company. To close the whole company account, contact us.",
    client: "Your company's bookings and approved delivery notes stay with your company. To close the whole company account, contact us.",
    admin: 'Records you created stay in the system without your name.'
  }[profile.role] ?? '';

  async function go() {
    setErr('');
    if (typed.trim().toUpperCase() !== 'DELETE') return setErr('Type DELETE to confirm.');
    if (hasPassword && !password) return setErr('Enter your password.');
    setBusy(true);
    try {
      if (hasPassword) {
        const check = await supabase.auth.signInWithPassword({ email, password });
        if (check.error) return setErr(authMessage(check.error, 'Your password is not right.'));
      }
      const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirm: 'DELETE' } });
      if (error || data?.error) {
        let msg = data?.error;
        try { msg = msg ?? (await error?.context?.json())?.error; } catch { /* keep default */ }
        return setErr(msg || 'We could not delete your account just now. Try again, or email us and we will do it for you.');
      }
      await supabase.auth.signOut({ scope: 'local' });
    } finally { setBusy(false); }
  }

  if (!open) return <Btn title="Delete my account" kind="ghost" onPress={() => setOpen(true)} />;
  return (
    <View style={{ gap: 12 }}>
      <Text style={[styles.cardTitle, { color: C.bad }]}>Delete my account</Text>
      <L>This deletes your login, your name, contact details and location history for good. You can't undo it.</L>
      {keeps ? <L>{keeps}</L> : null}
      {hasPassword ? <PasswordField label="Your password" value={password} onChangeText={setPassword} autoComplete="current-password" textContentType="password" /> : null}
      <Field label="Type DELETE to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
      <ErrorText text={err} />
      <Btn title="Delete my account for good" kind="danger" onPress={go} busy={busy} />
      <Btn title="Keep my account" kind="ghost" onPress={() => { setOpen(false); setErr(''); setTyped(''); setPassword(''); }} />
    </View>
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

// POPIA consent, and explicit permission before anything goes to a third-party AI (App Store 5.1.2(i)).
function Consent({ uid, role, again, onDone }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function agree() {
    setBusy(true); setErr('');
    const { error } = await supabase.from('profiles').update({ popia_consent_at: new Date().toISOString() }).eq('id', uid);
    setBusy(false);
    if (error) return setErr('We could not save that. Check your connection and try again.');
    onDone();
  }
  return (
    <>
      <H>Before you start</H>
      {again ? <Notice tone="info" text="We have updated this page. Please read it and agree again." /> : null}
      <View style={{ gap: 10 }}>
        <L>To run your loads, the app records:</L>
        <Text style={styles.li}>• {role === 'driver' ? 'Your location, only while you are clocked in and the app is open' : "Drivers' location, only while they are clocked in"}</Text>
        <Text style={styles.li}>• Photos of trucks, delivery notes and driver and truck documents</Text>
        <Text style={styles.li}>• Shift times, job events, issues and approvals</Text>
        <L>Only your transporter and the client on each load see it. It is stored on secure servers in Ireland (EU).</L>
        <Text style={styles.cardTitle}>Automatic checks</Text>
        <L>Delivery note photos, driver and truck documents, and questions you type into Help are read by Claude, an AI from Anthropic (servers in the USA), to check them. Anthropic does not train on your data. A person always has the final say.</L>
        <L>We never sell your data or use it for adverts. You can ask for a copy, withdraw consent or delete your account any time under Account.</L>
      </View>
      <LegalLinks />
      <ErrorText text={err} />
      <Btn title="I agree" onPress={agree} busy={busy} />
      <Btn title="Not now, sign out" kind="ghost" onPress={() => signOut()} />
    </>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 20, gap: 16, paddingBottom: 96, width: '100%', alignSelf: 'center' },
  wrapDesktop: { paddingHorizontal: 32, gap: 20, paddingBottom: 64 },
  wrapWeb: { paddingTop: 'calc(env(safe-area-inset-top) + 76px)', paddingBottom: 'calc(env(safe-area-inset-bottom) + 176px)' },
  scrollWeb: { overscrollBehavior: 'contain' },
  header: { paddingHorizontal: 20, paddingVertical: 8, zIndex: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: 'transparent' },
  headerWeb: { position: 'fixed', top: 0, left: 0, right: 0, paddingTop: 'calc(env(safe-area-inset-top) + 8px)',
    transitionProperty: 'background-color, border-color, backdrop-filter', transitionDuration: '200ms' },
  headerScrolled: { ...GLASS, borderColor: C.line },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, width: '100%', alignSelf: 'center' },
  logo: { width: 150, height: 27 },
  logoBig: { width: 200, height: 36 },
  brandLogo: { width: 160, height: 40 },
  brandLogoBig: { width: 220, height: 64 },
  statusStrip: { position: 'fixed', top: 0, left: 0, right: 0, height: 'env(safe-area-inset-top)', backgroundColor: C.redDark, zIndex: 40 },
  pullWrap: { position: 'fixed', top: 'calc(env(safe-area-inset-top) + 64px)', left: 0, right: 0, alignItems: 'center', zIndex: 11 },
  pull: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.rim },
  pullRing: { width: 20, height: 20, borderRadius: 10, borderWidth: 2.5, borderColor: alpha(C.red, 0.25), borderTopColor: C.red },
  install: { flexDirection: 'row', gap: 12, padding: 14, borderRadius: 22, borderWidth: 1, borderColor: C.rim, alignItems: 'flex-start',
    ...(Platform.OS === 'web' ? { animationKeyframes: 'tsn-rise', animationDuration: '420ms', animationTimingFunction: 'cubic-bezier(.2,.8,.2,1)' } : {}) },
  installIcon: { width: 48, height: 48, borderRadius: 12 },
  installTitle: { color: C.ink, fontSize: 16, fontWeight: '700', fontFamily: FONT },
  installText: { color: C.mut, fontSize: 14, lineHeight: 19, fontFamily: FONT },
  powered: { color: C.mut, fontSize: 12, textAlign: 'center', marginTop: 8, fontFamily: FONT },
  li: { fontSize: 17, color: C.ink, fontFamily: FONT },
  list: { ...CARD_GLASS, borderRadius: 24, overflow: 'hidden', borderWidth: 1, borderColor: C.rim, ...SHADOW },
  hero: { fontSize: 40, lineHeight: 44, fontWeight: '800', color: C.ink, letterSpacing: -1, fontFamily: FONT },
  orb: { position: 'absolute', borderRadius: 999 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingHorizontal: 18, paddingVertical: 10, gap: 12 },
  rowLine: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: C.line },
  rowTitle: { fontSize: 17, fontWeight: '600', color: C.ink, fontFamily: FONT },
  rowSub: { fontSize: 14, color: C.mut, marginTop: 2, fontFamily: FONT },
  chev: { fontSize: 26, color: C.redInk, fontWeight: '400' },
  link: { color: C.redInk, fontSize: 15, fontWeight: '600', fontFamily: FONT },
  foot: { color: C.mut, fontSize: 13, textAlign: 'center', fontFamily: FONT },
  acct: { borderRadius: 999, borderWidth: 1, borderColor: C.rim, paddingHorizontal: 14, paddingVertical: 8, ...SHADOW },
  acctText: { color: C.ink, fontSize: 14, fontWeight: '600', fontFamily: FONT },
  k: { color: C.mut, fontSize: 13, fontFamily: FONT },
  v: { color: C.ink, fontSize: 17, fontWeight: '600', marginBottom: 6, fontFamily: FONT },
  cardTitle: { color: C.ink, fontSize: 20, fontWeight: '700', fontFamily: FONT }
});
