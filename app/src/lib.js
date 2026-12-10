import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { decode } from 'base64-arraybuffer';

export const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } }
);

// iOS 27 style (Liquid Glass, grouped backgrounds, capsule controls) in TSN Kunye brand colours.
export const C = {
  red: '#fe0000',          // TSN Red: tint for buttons, links, selection
  redDark: '#e8223b',
  redSoft: 'rgba(254, 0, 0, 0.08)',
  ink: '#2a2e3a',          // TSN Charcoal: primary text
  mut: '#6b7280',          // secondary text
  bg: '#f2f2f7',           // iOS grouped background
  card: '#ffffff',         // grouped cell / card
  fill: 'rgba(118, 118, 128, 0.12)', // iOS tertiary fill: inputs, segmented control track
  line: 'rgba(60, 60, 67, 0.14)',    // hairline separator
  glass: 'rgba(255, 255, 255, 0.72)',
  white: '#ffffff',
  ok: '#166534', okb: '#E3F5EA',
  warn: '#92400E', warnb: '#FFF1DB',
  bad: '#B42318', badb: '#FDECEC'
};

// Distance in metres between two points.
export function metres(aLat, aLng, bLat, bLng) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export function hms(secs) {
  const s = Math.max(0, Math.floor(secs));
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}

export function timeOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });
}

// Uploads a picked photo (base64) to the private photos bucket under the user's folder.
export async function uploadPhoto(userId, asset, label) {
  const ext = (asset.mimeType ?? 'image/jpeg').includes('png') ? 'png' : 'jpg';
  const path = `${userId}/${label}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from('photos').upload(path, decode(asset.base64), {
    contentType: asset.mimeType ?? 'image/jpeg', upsert: false
  });
  if (error) throw error;
  return path;
}

// Turns a South African cell number (082 123 4567, 27821234567, +27 (0)82 123 4567, 0027 82 123 4567)
// into +27821234567. Numbers that start with + or 00 and another country code are kept, without spaces.
export function toE164(raw) {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) s = s.startsWith('27') ? `+${s}` : `+27${s.replace(/^0/, '')}`;
  if (s.startsWith('+270')) s = `+27${s.slice(4)}`;
  return s;
}

// True for a complete number: +27 plus 9 digits, or any other international number of 8 to 15 digits.
export function isValidPhone(e164) {
  if (e164.startsWith('+27')) return /^\+27\d{9}$/.test(e164);
  return /^\+[1-9]\d{7,14}$/.test(e164);
}

// POC driver login without SMS: each driver's sign-in account uses a made-up address built from their
// cell number (never emailed), and they type their cell number and password in the app.
// Set EXPO_PUBLIC_DRIVER_LOGIN=sms (and DRIVER_LOGIN=sms on the server) to switch to SMS codes later.
export const DRIVER_LOGIN = process.env.EXPO_PUBLIC_DRIVER_LOGIN === 'sms' ? 'sms' : 'password';
export function driverEmail(e164) {
  return `${e164.replace(/^\+/, '')}@drivers.tsnkunye.co.za`;
}

// System font on every platform (San Francisco on Apple devices).
export const FONT = Platform.OS === 'web' ? '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Helvetica Neue", Arial, sans-serif' : undefined;
// Frosted glass on the web build; native iOS gets the translucent colour.
export const GLASS = Platform.OS === 'web'
  ? { backgroundColor: C.glass, backdropFilter: 'saturate(180%) blur(20px)', WebkitBackdropFilter: 'saturate(180%) blur(20px)' }
  : { backgroundColor: C.glass };
export const SHADOW = Platform.OS === 'web'
  ? { boxShadow: '0 1px 2px rgba(0,0,0,0.04), 0 8px 24px rgba(0,0,0,0.06)' }
  : { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 };
