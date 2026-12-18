// Connection helpers for in-app voice and video calls (WebRTC).
// Always returns free STUN servers. If the Cloudflare TURN secrets are set, it also returns short-lived
// TURN relay logins, which let calls connect when both phones are behind strict mobile-network NAT.
//   CLOUDFLARE_TURN_KEY_ID     the TURN key id from the Cloudflare dashboard (Realtime, TURN)
//   CLOUDFLARE_TURN_API_TOKEN  that key's API token
// Deploy with "Verify JWT" ON: only signed-in people get relay logins.
// Browsers may only call this from the TSNK Fleet website. The ALLOWED_ORIGIN function secret overrides it (e.g. for local testing).
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? 'https://fleet.tsnkunye.co.za';
const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const keyId = Deno.env.get('CLOUDFLARE_TURN_KEY_ID');
  const token = Deno.env.get('CLOUDFLARE_TURN_API_TOKEN');
  if (!keyId || !token) return json({ iceServers: STUN, relay: false });
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 4 * 3600 })
    });
    if (!r.ok) return json({ iceServers: STUN, relay: false });
    const data = await r.json();
    const turn = Array.isArray(data.iceServers) ? data.iceServers : data.iceServers ? [data.iceServers] : [];
    return json({ iceServers: [...STUN, ...turn], relay: turn.length > 0 });
  } catch {
    return json({ iceServers: STUN, relay: false });
  }
});
