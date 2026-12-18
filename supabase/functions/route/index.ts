// Road distance between a pickup and a drop-off, worked out on the server and kept in route_cache.
// The price trigger on loads uses this cached distance, so the app cannot choose its own distance.
// Order tried (all free, no key needed except the optional one):
//   1. Valhalla truck route (FOSSGIS public server, valhalla1.openstreetmap.de): follows roads trucks may use.
//   2. OpenRouteService heavy goods vehicle route, only if the ORS_API_KEY secret is set (free account, 2,000 a day).
//   3. OSRM car route (project-osrm.org public demo server).
// If all fail the app shows the straight line x 1.3 and marks it as an estimate.
// Deploy with "Verify JWT" ON: only signed-in people can ask.
import { createClient } from 'npm:@supabase/supabase-js@2';

const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? 'https://fleet.tsnkunye.co.za';
const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const db = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const UA = { 'User-Agent': 'TSNK-Fleet/1.0 (route lookup)' };

type Pt = { lat: number; lng: number };
type Route = { km: number; minutes: number | null; source: string };

// Same rounding as public.route_key() in the database: Postgres turns the float into its shortest decimal
// (like JavaScript's String(x)) and rounds half away from zero, so do exactly that on the decimal text.
export function round3(x: number): string {
  const neg = x < 0;
  const [int, frac = ''] = String(Math.abs(x)).split('.');
  let n = BigInt(int + (frac + '000').slice(0, 3));
  if ((frac[3] ?? '0') >= '5') n += 1n;
  const d = n.toString().padStart(4, '0');
  const out = `${d.slice(0, -3)}.${d.slice(-3)}`;
  return neg && n !== 0n ? '-' + out : out;
}
export const key = (p: Pt) => `${round3(p.lat)},${round3(p.lng)}`;

export function straightKm(a: Pt, b: Pt) {
  const rad = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

// The database only accepts a road distance between 0.95x and 3x the straight line (or +30 km for short trips).
export const plausible = (km: number, straight: number) => km >= straight * 0.95 && km <= Math.max(straight * 3, straight + 30);

// Southern Africa only, so the public routers are not used for anything else.
const inArea = (p: Pt) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.lat > -36 && p.lat < -8 && p.lng > 10 && p.lng < 42;

const t = () => AbortSignal.timeout(8000);

export async function valhalla(a: Pt, b: Pt, f = fetch): Promise<Route | null> {
  const r = await f('https://valhalla1.openstreetmap.de/route', {
    method: 'POST', signal: t(), headers: { ...UA, 'Content-Type': 'application/json' },
    body: JSON.stringify({ locations: [{ lat: a.lat, lon: a.lng }, { lat: b.lat, lon: b.lng }], costing: 'truck', units: 'kilometers', directions_type: 'none' })
  });
  if (!r.ok) return null;
  const s = (await r.json())?.trip?.summary;
  return s?.length > 0 ? { km: Math.round(s.length * 10) / 10, minutes: Math.round(s.time / 60), source: 'truck' } : null;
}

export async function ors(a: Pt, b: Pt, keyStr: string, f = fetch): Promise<Route | null> {
  const r = await f('https://api.openrouteservice.org/v2/directions/driving-hgv', {
    method: 'POST', signal: t(), headers: { ...UA, Authorization: keyStr, 'Content-Type': 'application/json' },
    body: JSON.stringify({ coordinates: [[a.lng, a.lat], [b.lng, b.lat]] })
  });
  if (!r.ok) return null;
  const s = (await r.json())?.routes?.[0]?.summary;
  return s?.distance > 0 ? { km: Math.round(s.distance / 100) / 10, minutes: Math.round(s.duration / 60), source: 'ors' } : null;
}

export async function osrm(a: Pt, b: Pt, f = fetch): Promise<Route | null> {
  const r = await f(`https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=false`, { signal: t(), headers: UA });
  if (!r.ok) return null;
  const s = (await r.json())?.routes?.[0];
  return s?.distance > 0 ? { km: Math.round(s.distance / 100) / 10, minutes: Math.round(s.duration / 60), source: 'car' } : null;
}

export async function lookup(a: Pt, b: Pt, orsKey: string | undefined, f = fetch): Promise<Route | null> {
  const straight = straightKm(a, b);
  const tries: (() => Promise<Route | null>)[] = [() => valhalla(a, b, f)];
  if (orsKey) tries.push(() => ors(a, b, orsKey, f));
  tries.push(() => osrm(a, b, f));
  for (const go of tries) {
    try {
      const r = await go();
      if (r && plausible(r.km, straight)) return r;
    } catch { /* next router */ }
  }
  return null;
}

if (import.meta.main) Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const userDb = createClient(SUPABASE_URL, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
  const { data: { user } } = await userDb.auth.getUser();
  if (!user) return json({ error: 'Sign in first.' }, 401);

  let body: { pickup?: Pt; drop?: Pt };
  try { body = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const a = { lat: Number(body.pickup?.lat), lng: Number(body.pickup?.lng) };
  const b = { lat: Number(body.drop?.lat), lng: Number(body.drop?.lng) };
  if (!inArea(a) || !inArea(b)) return json({ error: 'Both addresses must be in southern Africa.' }, 400);

  const straight = straightKm(a, b);
  const estimate = { km: Math.round(straight * 1.3 * 10) / 10, minutes: null, source: 'estimate' };
  if (straight < 0.2) return json(estimate);

  const { data: hit } = await db.from('route_cache').select('km, minutes, source').eq('pickup_key', key(a)).eq('drop_key', key(b)).maybeSingle();
  if (hit) return json({ km: Number(hit.km), minutes: hit.minutes, source: hit.source });

  const r = await lookup(a, b, Deno.env.get('ORS_API_KEY'));
  if (!r) return json(estimate);
  await db.from('route_cache').upsert({ pickup_key: key(a), drop_key: key(b), km: r.km, minutes: r.minutes, source: r.source });
  return json(r);
});
