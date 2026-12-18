import { Alert, Platform } from 'react-native';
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
    ? 'That email link has expired or was already used. New account? Go back and sign in to get a fresh confirmation email. Resetting your password? Ask for a new link below.'
    : 'That email link did not work. New account? Go back and sign in to get a fresh confirmation email. Resetting your password? Ask for a new link below.') : ''
};
if (WEB && hash.get('error')) window.history.replaceState(null, '', window.location.pathname);

// Where reset-password emails send people back to.
export const SITE_URL = WEB ? window.location.origin : 'https://fleet.tsnkunye.co.za';

// App Store and Google Play: public pages the stores and the app link to (files in app/public).
export const PUBLIC_SITE = 'https://fleet.tsnkunye.co.za';
export const PRIVACY_URL = `${PUBLIC_SITE}/privacy.html`;
export const SUPPORT_URL = `${PUBLIC_SITE}/support.html`;
export const DELETE_URL = `${PUBLIC_SITE}/delete-account.html`;
export const SUPPORT_EMAIL = 'privacy@tsnkunye.co.za';
// When the privacy notice changes in a way people must agree to again (for example a new AI use),
// move this date forward: everyone who agreed before it sees the consent screen once more.
export const CONSENT_UPDATED = '2026-12-11T00:00:00Z';
// Phone app from the App Store or Google Play. The stores only allow their own in-app payments for
// digital subscriptions, so the phone app never sells plans or shows how to pay: that stays on the website.
export const STORE_APP = Platform.OS !== 'web';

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
// ---------- Company branding (white label) ----------
// The signed-in user's company colour and logo are cached on the device, so the
// styles below are built with them from the first frame. Without a brand: TSN red.
export const TSN_RED = '#fe0000';
const BRAND_KEY = 'tsn-brand';
const isHex = (h) => /^#[0-9a-f]{6}$/i.test(h || '');
function readBrand() {
  try { return (WEB && JSON.parse(window.localStorage.getItem(BRAND_KEY) || 'null')) || {}; } catch { return {}; }
}
export const BRAND = readBrand();

export function rgbOf(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
export function hexOf([r, g, b]) { return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
export function alpha(hex, a) { const [r, g, b] = rgbOf(hex); return `rgba(${r}, ${g}, ${b}, ${a})`; }
function luminance(hex) {
  const [r, g, b] = rgbOf(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a, b) { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }
export function darken(hex, f) { return hexOf(rgbOf(hex).map((v) => v * (1 - f))); }
// A version of the colour dark enough to read as text on white (WCAG AA, 4.5:1).
export function inkFor(hex) { let c = hex, i = 0; while (contrast(c, '#ffffff') < 4.5 && i++ < 20) c = darken(c, 0.08); return c; }
// White or near-black text, whichever reads better on the colour.
export function onColor(hex) { return contrast('#ffffff', hex) >= 3 ? '#ffffff' : '#1c1c1e'; }
export function logoUrl(path) {
  return path ? `${process.env.EXPO_PUBLIC_SUPABASE_URL}/storage/v1/object/public/brand/${path}` : null;
}
// Called with the signed-in user's company (or null when signed out).
// Returns true when the look changed and the page should reload to restyle.
export function applyBrand(company) {
  const next = company?.brand_color || company?.brand_logo
    ? { color: isHex(company.brand_color) ? company.brand_color : null, logo: company.brand_logo || null, name: company.name || null }
    : {};
  if (JSON.stringify(next) === JSON.stringify(BRAND)) return false;
  if (WEB) { try { if (next.color || next.logo) window.localStorage.setItem(BRAND_KEY, JSON.stringify(next)); else window.localStorage.removeItem(BRAND_KEY); } catch { /* private mode */ } }
  return WEB;
}
const BRAND_COLOR = isHex(BRAND.color) ? BRAND.color : TSN_RED;

export const C = {
  red: BRAND_COLOR,             // TSN Red, or the company's own colour (fills, buttons)
  redInk: inkFor(BRAND_COLOR),  // the same colour, dark enough for text and links
  onRed: onColor(BRAND_COLOR),  // text on top of the colour
  redDark: darken(BRAND_COLOR, 0.12),
  redSoft: alpha(BRAND_COLOR, 0.10),
  ink: '#1c1c1e',          // primary text (TSN charcoal family)
  mut: 'rgba(60, 60, 67, 0.64)', // secondary text
  ph: 'rgba(60, 60, 67, 0.32)',  // placeholder text
  bg: '#f2f2f7',           // page background (iOS light grouped)
  bg2: '#ffffff',
  card: 'rgba(255, 255, 255, 0.55)', // liquid glass card
  fill: 'rgba(118, 118, 128, 0.10)', // inputs, chips, segmented track
  seg: '#ffffff',                    // selected segment
  line: 'rgba(60, 60, 67, 0.12)',    // hairline
  rim: 'rgba(255, 255, 255, 0.9)',   // bright edge of glass
  glass: 'rgba(255, 255, 255, 0.72)',
  white: '#ffffff',
  ok: '#1f9d45', okb: 'rgba(52, 199, 89, 0.14)',
  warn: '#c46a00', warnb: 'rgba(255, 149, 0, 0.14)',
  bad: '#d70015', badb: 'rgba(255, 59, 48, 0.12)'
};

// Distance in metres between two points.
export function metres(aLat, aLng, bLat, bLng) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLng = (bLng - aLng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Straight line x 1.3, the same estimate the database uses when no road route is known.
export function estimateKm(a, b) { return Math.round((metres(a.lat, a.lng, b.lat, b.lng) / 1000) * 1.3 * 10) / 10; }

// "312 km by road for trucks, about 4 h 10 min" and similar, from a load's distance_source.
export function distanceText(km, source, minutes) {
  const k = `${Number(km).toLocaleString('en-ZA')} km`;
  const time = minutes ? `, about ${minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`} driving` : '';
  if (source === 'truck' || source === 'ors') return `${k} by road on a truck route${time}`;
  if (source === 'car') return `${k} by road${time}`;
  if (source === 'manual') return `${k} (set by the control room)`;
  if (source === 'estimate') return `About ${k} (estimate: road route not found)`;
  return `About ${k} by road`;
}

export function hms(secs) {
  const s = Math.max(0, Math.floor(secs));
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
}

export function timeOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const t = d.toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit' });
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(new Date())) / 86400000);
  if (diff === 0) return t;
  if (diff === 1) return `tomorrow ${t}`;
  if (diff === -1) return `yesterday ${t}`;
  return `${d.toLocaleDateString('en-ZA', { day: 'numeric', month: 'short' })} ${t}`;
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
  ? { backgroundColor: C.glass, backdropFilter: 'saturate(180%) blur(24px)', WebkitBackdropFilter: 'saturate(180%) blur(24px)' }
  : { backgroundColor: C.glass };
export const SHADOW = Platform.OS === 'web'
  ? { boxShadow: '0 1px 1px rgba(255,255,255,0.9) inset, 0 -1px 1px rgba(255,255,255,0.4) inset, 0 10px 30px rgba(28,28,30,0.08), 0 2px 6px rgba(28,28,30,0.04)' }
  : { shadowColor: '#1c1c1e', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 8 }, elevation: 3 };
export const GLOW = Platform.OS === 'web'
  ? { boxShadow: `0 8px 24px ${alpha(BRAND_COLOR, 0.30)}, 0 1px 0 rgba(255,255,255,0.35) inset` }
  : { shadowColor: BRAND_COLOR, shadowOpacity: 0.45, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 6 };
export const CARD_GLASS = Platform.OS === 'web'
  ? { backgroundColor: C.card, backgroundImage: 'linear-gradient(145deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.35) 55%, rgba(255,255,255,0.55) 100%)',
      backdropFilter: 'blur(28px) saturate(180%)', WebkitBackdropFilter: 'blur(28px) saturate(180%)' }
  : { backgroundColor: 'rgba(255, 255, 255, 0.85)' };

// Alert.alert does nothing in react-native-web, so use the browser's own dialogs there.
export function notify(title, message) {
  if (Platform.OS === 'web') window.alert(message ? `${title}\n\n${message}` : title);
  else Alert.alert(title, message);
}
export function confirmAction(title, message, okText, onOk) {
  if (Platform.OS === 'web') { if (window.confirm(`${title}\n\n${message}`)) onOk(); return; }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: okText, style: 'destructive', onPress: onOk }]);
}

// Signs out, first stopping push notifications to this phone for this person.
export async function signOut(opts) {
  try { const { dropPush } = await import('./push'); await dropPush(); } catch { /* still sign out */ }
  return supabase.auth.signOut(opts);
}

// Calls an edge function and turns its { error } reply into a readable Error.
export async function callFn(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch {}
    throw new Error(msg);
  }
  return data;
}

// Sends one of the control room's own customers the onboarding form.
export const inviteCustomer = (customer_id, email) => callFn('customer-invite', { action: 'send', customer_id, email });
