import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { C, FONT, CARD_GLASS, SHADOW } from '../lib';
import { Btn, H, L, Pill } from '../ui';
import { PERMS, permsFor, isIOS, isHomeScreenApp, withTimeout, TIMED_OUT } from '../permissions';

const DONE_KEY = 'tsn-perms-v1';
export async function permsAsked() { try { return !!(await withTimeout(AsyncStorage.getItem(DONE_KEY), 2000, null)); } catch { return false; } }
// Storage can be blocked (private mode, some in-app browsers): skipping must still work.
async function markAsked() { try { await withTimeout(AsyncStorage.setItem(DONE_KEY, new Date().toISOString()), 2000, null); } catch { /* carry on */ } }

const LABEL = { granted: ['Allowed', 'ok'], prompt: ['Not set', 'warn'], denied: ['Blocked', 'bad'], unsupported: ['Not available here', 'mut'] };

// How to switch a blocked permission back on. The app can't re-ask once someone taps Don't Allow.
function fixText(key) {
  if (isIOS()) {
    if (key === 'notifications') return 'On your iPhone: Settings, Notifications, TSN Fleet, turn on Allow Notifications.';
    if (key === 'location') return 'On your iPhone: Settings, Privacy & Security, Location Services, Safari Websites, choose While Using the App. Then reopen TSN Fleet.';
    if (key === 'microphone') return 'On your iPhone: Settings, Apps, Safari, Microphone, choose Allow. Then reopen TSN Fleet.';
    return 'On your iPhone: Settings, Apps, Safari, Camera, choose Allow. Then reopen TSN Fleet.';
  }
  return 'Tap the lock or settings icon next to the web address, set this permission to Allow, then reload the page.';
}
function unsupportedText(key) {
  if (key === 'notifications' && isIOS() && !isHomeScreenApp()) {
    return 'On iPhone, notifications only work from the home-screen app. In Safari tap Share, then Add to Home Screen, open TSN Fleet from there and allow them.';
  }
  if (key === 'notifications' || key === 'microphone') return `${key === 'notifications' ? 'Notifications' : 'Voice notes'} come with the App Store version of the app.`;
  return 'This device or browser does not offer it.';
}

// The browser didn't show its question, or it was hidden (for example a small bell in the address bar).
function stalledText(key) {
  if (key === 'notifications' && !isHomeScreenApp()) {
    return isIOS()
      ? 'Your phone did not show the question. Add TSN Fleet to your home screen (Share, Add to Home Screen) and allow notifications from there, or skip this for now.'
      : 'Your browser did not show the question. Look for a bell or lock icon next to the web address and allow notifications there, or skip this for now.';
  }
  return 'Your phone did not show the question. Check for a pop-up or an icon next to the web address, or skip this for now.';
}

// Standard permission step: explains each permission before the phone's own prompt appears.
// onboarding: shown once after sign-in. Otherwise it's the Permissions section of Account.
export default function Permissions({ role, onboarding, onDone, noTitle }) {
  const items = permsFor(role);
  const [state, setState] = useState({});
  const [busy, setBusy] = useState('');
  const [stalled, setStalled] = useState({}); // the browser never showed or answered the question

  const load = useCallback(async () => {
    const next = {};
    for (const p of items) {
      try { next[p.key] = await withTimeout(PERMS[p.key].status(), 3000, 'prompt'); } catch { next[p.key] = 'prompt'; }
    }
    setState(next);
  }, [role]);
  useEffect(() => { load(); }, [load]);

  async function allow(key) {
    setBusy(key);
    try {
      const r = await withTimeout(PERMS[key].request(), 30000);
      setStalled((s) => ({ ...s, [key]: r === TIMED_OUT }));
    } catch { setStalled((s) => ({ ...s, [key]: true })); }
    finally { setBusy(''); load(); }
  }
  async function allowAll() {
    for (const p of items) if (state[p.key] === 'prompt' && !stalled[p.key]) await allow(p.key);
  }
  async function finish() { await markAsked(); onDone?.(); }

  const missingRequired = items.some((p) => p.required && state[p.key] !== 'granted' && state[p.key] !== 'unsupported');
  const anyToAsk = items.some((p) => state[p.key] === 'prompt' && !stalled[p.key]);

  return (
    <View style={{ gap: 14 }}>
      {onboarding ? <H>Allow access</H> : noTitle ? null : <Text style={{ fontSize: 20, fontWeight: '700', color: C.ink, fontFamily: FONT }}>Permissions</Text>}
      {onboarding && <L>Your phone will ask you about each of these. Here is what each one is for.</L>}
      {items.map((p) => {
        const st = state[p.key] ?? 'prompt';
        const [txt, tone] = LABEL[st];
        return (
          <View key={p.key} style={{ ...CARD_GLASS, ...SHADOW, borderRadius: 20, padding: 16, gap: 8, borderWidth: 1, borderColor: C.rim }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{p.title}{p.required ? '' : ' (optional)'}</Text>
              <Pill text={txt} tone={tone} />
            </View>
            <Text style={{ fontSize: 15, color: C.mut, fontFamily: FONT }}>{p.why}</Text>
            {st === 'prompt' && stalled[p.key] && <Text style={{ fontSize: 15, color: C.ink, fontFamily: FONT }}>{stalledText(p.key)}</Text>}
            {st === 'prompt' && <Btn title={stalled[p.key] ? 'Try again' : `Allow ${p.title.toLowerCase()}`} kind="secondary" busy={busy === p.key} disabled={!!busy && busy !== p.key} onPress={() => allow(p.key)} />}
            {st === 'denied' && <Text style={{ fontSize: 15, color: C.ink, fontFamily: FONT }}>{fixText(p.key)}</Text>}
            {st === 'unsupported' && <Text style={{ fontSize: 15, color: C.ink, fontFamily: FONT }}>{unsupportedText(p.key)}</Text>}
          </View>
        );
      })}
      {onboarding && (
        <>
          {anyToAsk && <Btn title="Allow all" onPress={allowAll} busy={!!busy} />}
          {busy ? <L>Waiting for your phone's question. If nothing pops up, tap Not now: you can allow this later under Account.</L> : null}
          {missingRequired && !anyToAsk && <L>You can carry on, but you'll need these before you start a trip.</L>}
          <Btn title={anyToAsk ? 'Not now' : 'Continue'} kind={anyToAsk ? 'ghost' : 'primary'} onPress={finish} />
        </>
      )}
    </View>
  );
}
