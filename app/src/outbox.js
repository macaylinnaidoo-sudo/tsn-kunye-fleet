// Driver offline mode: things the driver does without signal are kept on the phone and sent, in order, as soon as
// there is signal again, even if the app was closed in between.
//
// Each item gets its id on the phone, and the server ignores an item it already has, so sending twice is harmless
// (a weak signal often delivers a request but loses the answer). Photos and voice notes are uploaded first, to a
// path made from the item's id, then the row is written.
//
// An item the server refuses (not a signal problem) stays on the phone as "could not send", with the reason, so the
// driver can tell the control room and remove it. Nothing is ever dropped silently.
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { decode } from 'base64-arraybuffer';
import { supabase } from './lib';

const WEB = Platform.OS === 'web' && typeof window !== 'undefined';
const IDB = WEB && typeof indexedDB !== 'undefined';

export function newId() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------- Storage: IndexedDB on the website (room for photos), AsyncStorage in the phone app ----------
let dbp = null;
function idb() {
  if (!dbp) {
    dbp = new Promise((ok, fail) => {
      const r = indexedDB.open('tsn-outbox', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' });
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  }
  return dbp;
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((ok, fail) => {
    const t = db.transaction('items', mode);
    const req = fn(t.objectStore('items'));
    t.oncomplete = () => ok(req?.result);
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  });
}
const KEY = 'tsn-outbox';
const store = {
  async all() {
    if (IDB) return ((await idbDo('readonly', (s) => s.getAll())) ?? []).sort((a, b) => a.seq - b.seq);
    try { return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]'); } catch { return []; }
  },
  async put(item) {
    if (IDB) return idbDo('readwrite', (s) => s.put(item));
    const list = (await store.all()).filter((x) => x.id !== item.id);
    list.push(item); list.sort((a, b) => a.seq - b.seq);
    return AsyncStorage.setItem(KEY, JSON.stringify(list));
  },
  async del(id) {
    if (IDB) return idbDo('readwrite', (s) => s.delete(id));
    return AsyncStorage.setItem(KEY, JSON.stringify((await store.all()).filter((x) => x.id !== id)));
  }
};

// ---------- State shared with the screens ----------
let items = [];
let loaded = null;
let online = WEB && typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
let sending = false;
const subs = new Set();
const emit = () => subs.forEach((f) => f());
export const snapshot = () => ({ items, online, sending });
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function pending(uid) { return items.filter((x) => x.uid === uid); }
// Re-renders a screen whenever the queue changes.
export function useOutbox(uid) {
  const [, tick] = useState(0);
  useEffect(() => { load(); return subscribe(() => tick((n) => n + 1)); }, []);
  return { items: pending(uid), online, sending };
}

export function ready() { return load(); }
function load() {
  if (!loaded) loaded = store.all().then((l) => { items = l; emit(); }).catch(() => { items = []; });
  return loaded;
}

export const offlineNow = () => WEB && typeof navigator !== 'undefined' && navigator.onLine === false;

// True when the failure is about signal (try again later), not the server saying no.
export function isNetwork(e) {
  if (!e) return false;
  if (WEB && typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = `${e.name ?? ''} ${e.message ?? e}`;
  if (/fetch|network|load failed|timed? ?out|aborted|offline|ECONN|socket/i.test(msg)) return true;
  const st = Number(e.status ?? e.statusCode ?? e.context?.status ?? NaN);
  if (st === 0 || st === 408 || st === 429 || st >= 500) return true;
  return /^PGRST30/.test(e.code ?? '') || /JWT expired/i.test(msg);   // login token renews once there is signal
}
const duplicate = (e) => e?.code === '23505' || String(e?.statusCode) === '409' || /already exists|duplicate/i.test(e?.message ?? '');

function timeout(p, ms) {
  return Promise.race([p, new Promise((_, fail) => setTimeout(() => fail(new Error('timed out')), ms))]);
}

// ---------- Sending one item ----------
async function uploadFiles(item) {
  for (let i = 0; i < (item.files ?? []).length; i++) {
    const f = item.files[i];
    if (f.path) continue;
    const type = f.blob ? f.blob.type.split(';')[0] : (f.asset?.mimeType ?? 'image/jpeg');
    const ext = type.includes('png') ? 'png' : type.includes('mp4') ? 'm4a' : type.includes('webm') ? 'webm' : 'jpg';
    const path = `${item.uid}/${f.label}-${item.id.slice(0, 8)}-${i}.${ext}`;
    const body = f.blob ?? decode(f.asset.base64);
    const { error } = await supabase.storage.from('photos').upload(path, body, { contentType: type, upsert: false });
    if (error && !duplicate(error)) throw error;
    item.files[i] = { key: f.key, label: f.label, path };   // the photo itself is no longer kept on the phone
    await store.put(item);
  }
  return Object.fromEntries((item.files ?? []).map((f) => [f.key, f.path]));
}

async function insert(table, row) {
  const { error } = await supabase.from(table).insert(row);
  if (error && !duplicate(error)) throw error;
}

async function step(d, ref) {
  const { data, error } = await supabase.rpc('driver_step', {
    p_load: d.load_id, p_status: d.status, p_type: d.type, p_at: d.at, p_lat: d.lat ?? null, p_lng: d.lng ?? null, p_ref: ref
  });
  if (error) throw error;
  return data;
}

const SEND = {
  step: (it) => step({ ...it.data, at: it.at }, it.id),
  async stop(it) {
    const d = it.data;
    const { data, error } = await supabase.rpc('driver_stop', {
      p_load: d.load_id, p_stop: d.stop_no, p_type: d.type, p_at: it.at, p_lat: d.lat ?? null, p_lng: d.lng ?? null, p_ref: it.id
    });
    if (error) throw error;
    return data;
  },
  async pod(it, fg) {
    const p = await uploadFiles(it);
    const d = it.data;
    await insert('pods', { id: it.id, load_id: d.load_id, driver_id: it.uid, receiver_name: d.receiver, seal_no: d.seal || null,
      photos: (d.shots ?? []).map((s) => p[s]).filter(Boolean), created_at: it.at });
    await step({ load_id: d.load_id, status: 'delivered', type: 'delivered', at: it.at, lat: d.lat, lng: d.lng }, it.id);
    // Sent later from the queue: start the automatic delivery note check in the background.
    if (!fg) supabase.functions.invoke('pod-check', { body: { pod_id: it.id } }).catch(() => {});
    return { pod_id: it.id };
  },
  async issue(it) {
    const p = await uploadFiles(it);
    const d = it.data;
    const row = { id: it.id, driver_id: it.uid, load_id: d.load_id ?? null, kind: d.kind, note: d.note || null, photo_path: p.photo ?? null,
      lat: d.lat ?? null, lng: d.lng ?? null, created_at: it.at };
    if (p.voice) row.voice_path = p.voice;
    await insert('issues', row);
  },
  async check(it) {
    const p = await uploadFiles(it);
    const d = it.data;
    await insert('vehicle_checks', { id: it.id, driver_id: it.uid, truck_id: d.truck_id ?? null, shift_id: d.shift_id ?? null, items: d.items,
      photos: (d.sides ?? []).map((s) => ({ side: s, path: p[s] })), faults: d.faults, odometer_km: d.odometer_km ?? null, created_at: it.at });
  },
  async fuel(it) {
    const p = await uploadFiles(it);
    const d = it.data;
    await insert('fuel_fills', { id: it.id, company_id: d.company_id, truck_id: d.truck_id, driver_id: it.uid, litres: d.litres, amount: d.amount,
      odometer_km: d.odometer_km, station: d.station || null, full_tank: d.full_tank, slip_path: p.slip ?? null, source: 'driver', filled_at: it.at });
  },
  shift_start: (it) => insert('shifts', { id: it.data.shift_id, driver_id: it.uid, truck_id: it.data.truck_id ?? null,
    start_lat: it.data.lat ?? null, start_lng: it.data.lng ?? null, started_at: it.at }),
  async shift_end(it) {
    const { error } = await supabase.from('shifts').update({ ended_at: it.at }).eq('id', it.data.shift_id).is('ended_at', null);
    if (error) throw error;
  }
};

// ---------- The queue ----------
let running = null;
const results = new Map();   // item id -> { ok, result } or { error }, for the screen that is waiting on it
let foreground = null;

// Sends waiting items in order. Stops at the first signal problem (keeps the order); a refusal is marked and skipped.
export function flush() {
  if (running) return running;
  running = (async () => {
    await load();
    sending = true; emit();
    try {
      for (const it of [...items]) {
        if (it.failed || it.uid !== me) continue;
        try {
          const result = await timeout(SEND[it.kind](it, foreground === it.id), 90000);
          await store.del(it.id);
          items = items.filter((x) => x.id !== it.id);
          results.set(it.id, { ok: true, result });
          online = true;
        } catch (e) {
          if (isNetwork(e)) { online = false; break; }
          it.failed = String(e?.message ?? e).slice(0, 300);
          await store.put(it);
          results.set(it.id, { error: it.failed });
        }
        emit();
      }
    } finally { sending = false; running = null; emit(); }
  })();
  return running;
}

// Saves something the driver did and tries to send it straight away.
// Returns { sent: true, result } once the server has it, { queued: true } when it waits for signal, or
// { error } when the server refused it (the item is then removed again, so the screen can show the reason as before).
export async function send(uid, kind, data, files = [], wait = 30000) {
  await load();
  const slim = files.filter((f) => f && (f.asset || f.blob)).map((f) => (f.blob ? { key: f.key, label: f.label, blob: f.blob }
    : { key: f.key, label: f.label, asset: { base64: f.asset.base64, mimeType: f.asset.mimeType } }));
  const it = { id: newId(), seq: Date.now() + Math.random(), uid, kind, at: data.at ?? new Date().toISOString(), data, files: slim };
  await store.put(it);
  items = [...items, it];
  emit();
  persistOnce();
  // The phone knows it has no signal: save and carry on, without waiting for the network to fail.
  if (offlineNow()) return { queued: true, id: it.id };
  foreground = it.id;
  const waiting = () => !results.has(it.id) && items.some((x) => x.id === it.id && !x.failed);
  // A send already under way may have started before this item was added: go round once more for it.
  try { await timeout((async () => { await flush(); if (waiting() && online) await flush(); })(), wait).catch(() => {}); }
  finally { if (foreground === it.id) foreground = null; }
  const r = results.get(it.id);
  results.delete(it.id);
  if (r?.ok) return { sent: true, result: r.result };
  if (r?.error) { await remove(it.id); return { error: r.error }; }
  return { queued: true, id: it.id };
}

export async function remove(id) {
  await store.del(id);
  items = items.filter((x) => x.id !== id);
  emit();
}

// Asks the browser not to clear the saved items when the phone is short of space.
let persisted = false;
function persistOnce() {
  if (persisted || !WEB) return;
  persisted = true;
  try { navigator.storage?.persist?.(); } catch { /* not supported */ }
}

// Starts sending whenever signal comes back, the app comes to the front, and every 30 seconds while items wait.
let started = false;
let me = null;   // only the signed-in driver's items are sent
export function startOutbox(uid) {
  me = uid;
  if (started) return;
  started = true;
  load().then(() => { if (items.length) flush(); });
  if (WEB) {
    window.addEventListener('online', () => { online = true; emit(); flush(); });
    window.addEventListener('offline', () => { online = false; emit(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && items.some((x) => !x.failed && x.uid === me)) flush(); });
  }
  setInterval(() => { if (items.some((x) => !x.failed && x.uid === me)) flush(); }, 30000);
}

// Signed out: forget the saved jobs and profile (items not yet sent stay, for when this driver signs in again).
export async function forgetCache() {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith('tsn-cache-'));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch { /* nothing saved */ }
}

// The login saved on this phone, for opening the app with no signal once the hour-long login token has run out
// (it cannot be renewed without signal). Only for drivers, whose screens work offline; it renews once there is signal.
export async function offlineSession() {
  try {
    const raw = await AsyncStorage.getItem(supabase.auth.storageKey);
    const s = raw ? JSON.parse(raw) : null;
    if (!s?.refresh_token) return null;
    let id = s.user?.id;
    if (!id && s.access_token) id = JSON.parse(atob(s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
    const prof = id ? await recall(`profile-${id}`) : null;
    if (prof?.role !== 'driver') return null;
    return { ...s, user: s.user ?? { id } };
  } catch { return null; }
}

// ---------- Last known data, for opening the app without signal ----------
export async function remember(key, value) {
  try { await AsyncStorage.setItem(`tsn-cache-${key}`, JSON.stringify(value)); } catch { /* full: not important */ }
}
export async function recall(key) {
  try { return JSON.parse((await AsyncStorage.getItem(`tsn-cache-${key}`)) ?? 'null'); } catch { return null; }
}
