// Push notifications on the website and home-screen app (Web Push). The phone is told about new jobs, bookings,
// deliveries, messages and calls even when the app is closed. The database decides who gets what
// (supabase/migrations/20261220000000_push_notifications.sql); the 'push' edge function sends them.
import { Platform } from 'react-native';
import { supabase } from './lib';
import { registerWorker } from './permissions';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export const pushSupported = () => WEB && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// The server's public Web Push key (made by the push function the first time it runs).
let key = null;
async function publicKey() {
  if (key) return key;
  const { data } = await supabase.rpc('push_public_key');
  key = data || null;
  return key;
}

// Makes sure this browser is subscribed for the signed-in person. Safe to call often: it only asks the
// database when something changed. Never asks for permission itself (the permissions screen does that).
export async function ensurePush(userId) {
  if (!pushSupported() || !userId || Notification.permission !== 'granted') return false;
  try {
    const reg = await registerWorker();
    if (!reg?.pushManager) return false;
    await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const k = await publicKey();
      if (!k) return false;   // push not switched on yet on the server
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k) });
    }
    const j = sub.toJSON();
    const mark = `${userId}|${j.endpoint}`;
    if (localStorage.getItem('tsn-push') === mark) return true;
    const { error } = await supabase.rpc('push_register', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_kind: 'web', p_agent: navigator.userAgent });
    if (!error) localStorage.setItem('tsn-push', mark);
    return !error;
  } catch { return false; }
}

// Before signing out: stop pushes for this person on this phone.
export async function dropPush() {
  if (!WEB) return;
  try {
    localStorage.removeItem('tsn-push');
    const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) await supabase.rpc('push_unregister', { p_endpoint: sub.endpoint });
  } catch { /* signing out must always work */ }
}
