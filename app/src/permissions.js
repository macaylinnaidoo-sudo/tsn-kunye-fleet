// Device permissions (location, camera, notifications) in one place, for the website and the phone app.
// Status is one of: granted, prompt (not asked yet), denied, unsupported.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';

const WEB = Platform.OS === 'web';

// Some browsers (in-app browsers, Chrome's "quiet" notification prompt, Samsung Internet) never answer a
// permission request or query. Nothing on screen may wait on them forever: give up and carry on.
export const TIMED_OUT = 'timeout';
export function withTimeout(promise, ms, fallback = TIMED_OUT) {
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((done) => setTimeout(() => done(fallback), ms))
  ]);
}

async function query(name) {
  try { return (await withTimeout(navigator.permissions.query({ name }), 3000, { state: 'prompt' })).state; } catch { return 'prompt'; }
}

export function isHomeScreenApp() {
  if (!WEB) return true;
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;
}
export function isIOS() {
  return WEB && /iPhone|iPad|iPod/.test(navigator.userAgent);
}

export const PERMS = {
  location: {
    async status() {
      if (WEB) return 'geolocation' in navigator ? query('geolocation') : 'unsupported';
      const r = await Location.getForegroundPermissionsAsync();
      return r.granted ? 'granted' : r.canAskAgain ? 'prompt' : 'denied';
    },
    async request() {
      if (WEB) {
        return new Promise((done) => navigator.geolocation.getCurrentPosition(() => done('granted'),
          (e) => done(e.code === 1 ? 'denied' : 'prompt'), { timeout: 15000 }));
      }
      const r = await Location.requestForegroundPermissionsAsync();
      return r.granted ? 'granted' : 'denied';
    }
  },
  camera: {
    async status() {
      if (WEB) return navigator.mediaDevices?.getUserMedia ? query('camera') : 'unsupported';
      const r = await ImagePicker.getCameraPermissionsAsync();
      return r.granted ? 'granted' : r.canAskAgain ? 'prompt' : 'denied';
    },
    async request() {
      if (WEB) {
        try {
          const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
          s.getTracks().forEach((t) => t.stop());
          return 'granted';
        } catch (e) { return e?.name === 'NotAllowedError' ? 'denied' : 'unsupported'; }
      }
      const r = await ImagePicker.requestCameraPermissionsAsync();
      return r.granted ? 'granted' : 'denied';
    }
  },
  microphone: {
    async status() {
      if (WEB) return navigator.mediaDevices?.getUserMedia && window.MediaRecorder ? query('microphone') : 'unsupported';
      return 'unsupported';
    },
    async request() {
      if (!WEB) return 'unsupported';
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
        return 'granted';
      } catch (e) { return e?.name === 'NotAllowedError' ? 'denied' : 'unsupported'; }
    }
  },
  notifications: {
    async status() {
      if (!WEB || !('Notification' in window)) return 'unsupported';
      return Notification.permission === 'default' ? 'prompt' : Notification.permission;
    },
    async request() {
      if (!WEB || !('Notification' in window) || typeof Notification.requestPermission !== 'function') return 'unsupported';
      registerWorker(); // in the background: a slow service worker must not hold up the question
      // Older Safari only supports the callback form; newer browsers return a promise.
      const asked = new Promise((done) => {
        try { const p = Notification.requestPermission(done); if (p?.then) p.then(done, () => done('default')); } catch { done('default'); }
      });
      const r = await withTimeout(asked, 12000);
      if (r === TIMED_OUT) return TIMED_OUT;
      if (r === 'granted') { try { window.dispatchEvent(new Event('tsn-notify-granted')); } catch { /* old browsers */ } }
      return r === 'default' ? 'prompt' : r;
    }
  }
};

export async function registerWorker() {
  if (!WEB || !('serviceWorker' in navigator)) return null;
  try { return await withTimeout(navigator.serviceWorker.register('/sw.js'), 8000, null); } catch { return null; }
}

// Shows a phone notification if allowed. iPhone home-screen apps only support it through the service worker.
const shown = new Set();
export async function alertUser(key, title, body) {
  if (shown.has(key)) return;
  shown.add(key);
  if (!WEB || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const reg = await registerWorker();
    if (reg?.showNotification) await reg.showNotification(title, { body, tag: key, icon: '/icon-192.png', badge: '/icon-192.png' });
    else new Notification(title, { body, tag: key, icon: '/icon-192.png' });
  } catch { /* a blocked notification must never break the app */ }
}

// Which permissions each profile needs, and why (shown on the permissions screen).
export function permsFor(role) {
  const notes = {
    driver: 'New jobs and changes from your control room, even when the app is closed.',
    dispatcher: 'New bookings, driver alerts and breakdowns.',
    manager: 'New bookings, driver alerts and breakdowns.',
    admin: 'New bookings, driver alerts and breakdowns.',
    client: 'When your truck is on the way, when a delivery note is ready to approve, and new invoices.'
  };
  const list = [{ key: 'notifications', title: 'Notifications', why: `${notes[role] ?? notes.client} Also new messages and incoming calls.`, required: false }];
  const talk = role === 'driver' ? 'your control room' : role === 'client' ? 'the control room' : 'drivers and clients';
  if (role === 'driver') {
    list.unshift(
      { key: 'location', title: 'Location', why: 'Shared with your control room only while you are clocked in and the app is open, so jobs update without phone calls. Without it you tap the arrival buttons yourself.', required: false },
      { key: 'camera', title: 'Camera', why: 'Photos of the truck check and the signed delivery note, and video calls with your control room. Without it you can pick photos you already took.', required: false },
      { key: 'microphone', title: 'Microphone', why: 'Voice notes and calls with your control room, so you don\'t have to type while on the road. Only used while you record or are on a call.', required: false }
    );
  } else if (role !== 'admin') {
    list.unshift(
      { key: 'microphone', title: 'Microphone', why: `Voice notes and calls with ${talk} in Messages. Only used while you record or are on a call.`, required: false },
      { key: 'camera', title: 'Camera', why: `Video calls with ${talk}, and photos in Messages. Only used while you take a photo or are on a video call.`, required: false }
    );
  }
  return list;
}
