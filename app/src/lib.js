import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { decode } from 'base64-arraybuffer';

export const supabase = createClient(
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  { auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false } }
);

export const C = {
  red: '#fe0000',
  ink: '#2a2e3a',
  mut: '#5B6472',
  card: '#F6F7F9',
  line: '#E5E8EC',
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

// Turns a South African cell number (082 123 4567, 27821234567, +27 82 123 4567) into +27821234567.
// Numbers that already start with + and another country code are kept as typed, without spaces.
export function toE164(raw) {
  const s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('+')) return s;
  if (s.startsWith('27')) return `+${s}`;
  if (s.startsWith('0')) return `+27${s.slice(1)}`;
  return `+27${s}`;
}
