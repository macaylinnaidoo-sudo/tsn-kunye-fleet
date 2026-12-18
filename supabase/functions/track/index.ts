// Public tracking page data for receivers: POST { token } -> what track_load() allows a receiver to see.
// Verify JWT OFF: the page is opened by people without a login. The 64-character random token in the link is the key;
// the database function decides what is shown and when the link has expired (see 20261231000000_tracking_link.sql).
// A small per-address limit keeps anyone from hammering it.
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ORIGINS = (Deno.env.get('TRACK_ORIGINS') ?? 'https://fleet.tsnkunye.co.za').split(',').map((s) => s.trim());

const hits = new Map<string, { n: number; t: number }>();
function tooMany(ip: string) {
  const now = Date.now();
  const h = hits.get(ip);
  if (!h || now - h.t > 60_000) { hits.set(ip, { n: 1, t: now }); return false; }
  h.n += 1;
  if (hits.size > 5000) hits.clear();
  return h.n > 30;   // the page refreshes once a minute; 30 a minute is plenty for a few open tabs
}

function cors(origin: string | null) {
  const allow = origin && ORIGINS.includes(origin) ? origin : ORIGINS[0];
  return { 'Access-Control-Allow-Origin': allow, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' };
}

export async function lookup(token: unknown, fetcher: typeof fetch = fetch) {
  if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) return null;
  const r = await fetcher(`${URL_}/rest/v1/rpc/track_load`, {
    method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_token: token })
  });
  if (!r.ok) throw new Error(`lookup failed ${r.status}`);
  return await r.json();
}

if (import.meta.main) {
  Deno.serve(async (req) => {
    const h = cors(req.headers.get('origin'));
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...h, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    if (req.method === 'OPTIONS') return new Response(null, { headers: h });
    if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
    const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
    if (tooMany(ip)) return json({ error: 'Too many requests. Try again in a minute.' }, 429);
    const body = await req.json().catch(() => ({}));
    try {
      const data = await lookup(body.token);
      return data ? json(data) : json({ error: 'This tracking link is not valid any more. Ask the sender for a new one.' }, 404);
    } catch {
      return json({ error: 'Tracking is not available right now. Try again soon.' }, 502);
    }
  });
}
