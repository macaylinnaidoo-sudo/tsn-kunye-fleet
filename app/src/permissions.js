// Device permissions (location, camera, notifications) in one place, for the website and the phone app.
// Status is one of: granted, prompt (not asked yet), denied, unsupported.
import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';

const WEB = Platform.OS === 'web';

async function query(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch { return 'prompt'; }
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
      if (!WEB || !('Notification' in window)) return 'unsupported';
      await registerWorker();
      const r = await Notification.requestPermission();
      return r === 'default' ? 'prompt' : r;
    }
  }
};

export async function registerWorker() {
  if (!WEB || !('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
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
    driver: 'New jobs and changes from your control room.',
    dispatcher: 'New bookings, driver alerts and breakdowns.',
    admin: 'New bookings, driver alerts and breakdowns.',
    client: 'When your truck is on the way and when a delivery note is ready to approve.'
  };
  const list = [{ key: 'notifications', title: 'Notifications', why: notes[role] ?? notes.client, required: false }];
  if (role === 'driver') {
    list.unshift(
      { key: 'location', title: 'Location', why: 'Shared with your control room only while you are clocked in and the app is open, so jobs update without phone calls. Without it you tap the arrival buttons yourself.', required: false },
      { key: 'camera', title: 'Camera', why: 'Photos of the truck check and the signed delivery note. Without it you can pick photos you already took.', required: false },
      { key: 'microphone', title: 'Microphone', why: 'Voice notes to your control room when you report a problem, so you don\'t have to type while on the road.', required: false }
    );
  }
  return list;
}
