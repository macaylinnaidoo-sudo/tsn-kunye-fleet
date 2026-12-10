import { Platform } from 'react-native';
import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { decode } from 'base64-arraybuffer';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';

// Read the password-reset link details before the Supabase client clears the URL.
const hash = new URLSearchParams(WEB ? window.location.hash.replace(/^#/, '') : '');
export const RESET_LINK = {
  opened: hash.get('type') === 'recovery',
  error: hash.get('error_code') || hash.get('error') ? (hash.get('error_code') === 'otp_expired'
    ? 'That reset link has expired or was already used. Ask for a new one below.'
    : 'That reset link did not work. Ask for a new one below.') : ''
};
if (WEB && hash.get('error')) window.history.replaceState(null, '', window.location.pathname);

// Where reset-password emails send people back to.
export const SITE_URL = WEB ? window.location.origin : 'https://fleet.tsnkunye.co.za';

export const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  // On the website the client reads the reset link from the URL; the phone app has no URL.
  { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: WEB } }
);

// Plain-English sign-in errors. Never says whether an account exists.
export function authMessage(error, fallback) {
  if (!error) return '';
  const m = String(error.message ?? '').toLowerCase();
  if (error.status === 429 || /rate limit|too many|security purposes/.test(m)) return 'Too many tries. Wait a few minutes, then try again.';
  if (error.name === 'AuthRetryableFetchError' || /failed to fetch|network|load failed/.test(m)) return "Can't reach the server. Check your internet connection and try again.";
  return fallback;
}

// Rules for a new password. Returns the list with pass/fail for each.
export function passwordRules(pw) {
  return [
    ['At least 8 characters', pw.length >= 8],
    ['A letter and a number', /[a-z]/i.test(pw) && /\d/.test(pw)],
    ['No spaces at the start or end', pw.length > 0 && pw.trim() === pw]
  ];
}

// Dark iOS 27 style (Liquid Glass) matching tsnkunye.co.za: charcoal night background,
// red glow, frosted glass cards and TSN Red capsule buttons.
export const C = {
  red: '#fe0000',          // TSN Red
  redDark: '#e8223b',
  redSoft: 'rgba(254, 0, 0, 0.16)',
  ink: '#f5f5f7',          // primary text
  mut: 'rgba(235, 235, 245, 0.6)', // secondary text
  bg: '#0f1014',           // page background
  bg2: '#1b1d24',
  card: 'rgba(255, 255, 255, 0.06)', // glass card
  fill: 'rgba(255, 255, 255, 0.08)', // inputs, chips, segmented track
  seg: 'rgba(255, 255, 255, 0.16)',  // selected segment
  line: 'rgba(255, 255, 255, 0.12)', // hairline
  glass: 'rgba(22, 23, 29, 0.72)',
  white: '#ffffff',
  ok: '#30d158', okb: 'rgba(48, 209, 88, 0.16)',
  warn: '#ff9f0a', warnb: 'rgba(255, 159, 10, 0.16)',
  bad: '#ff453a', badb: 'rgba(255, 69, 58, 0.16)'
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
  ? { boxShadow: '0 1px 0 rgba(255,255,255,0.06) inset, 0 12px 32px rgba(0,0,0,0.35)' }
  : { shadowColor: '#000', shadowOpacity: 0.35, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 4 };
export const GLOW = Platform.OS === 'web'
  ? { boxShadow: '0 8px 28px rgba(254, 0, 0, 0.45)' }
  : { shadowColor: '#fe0000', shadowOpacity: 0.45, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 };
export const CARD_GLASS = Platform.OS === 'web'
  ? { backgroundColor: C.card, backdropFilter: 'blur(24px) saturate(160%)', WebkitBackdropFilter: 'blur(24px) saturate(160%)' }
  : { backgroundColor: '#1a1c22' };
