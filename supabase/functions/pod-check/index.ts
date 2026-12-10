// AI POD check: reads the proof-of-delivery photo with Claude and records what it finds.
// Secrets needed: ANTHROPIC_API_KEY (and optionally CLAUDE_MODEL).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { pod_id } = await req.json();
    if (!pod_id) return json({ error: 'pod_id is required' }, 400);

    // Check the caller can see this POD (row level security applies to their token).
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: visible } = await userDb.from('pods').select('id').eq('id', pod_id).maybeSingle();
    if (!visible) return json({ error: 'POD not found' }, 404);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: pod, error } = await db.from('pods').select('*, loads(*)').eq('id', pod_id).single();
    if (error || !pod) return json({ error: 'POD not found' }, 404);

    const paths: string[] = (pod.photos ?? []).slice(0, 3);
    if (!paths.length) return json({ error: 'No photos on this POD' }, 400);

    const images = [];
    for (const p of paths) {
      const { data: file } = await db.storage.from('photos').download(p);
      if (!file) continue;
      const type = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
      images.push({ type: 'image', source: { type: 'base64', media_type: type, data: toBase64(await file.arrayBuffer()) } });
    }

    const load = pod.loads;
    const prompt = `You check proof-of-delivery (POD) documents for a South African trucking company.
Booking: ${load.goods || 'goods'}, ${load.weight_t ?? 'unknown'} t, PO ${load.po_number || 'none'}, from ${load.pickup_name} to ${load.drop_name}.
Driver entered: receiver "${pod.receiver_name}", seal number "${pod.seal_no || 'none'}".
Read the photo(s) of the signed delivery note and reply with JSON only, no other text:
{"signature_present": true|false, "receiver_name_on_document": string|null, "stamp_present": true|false, "date_on_document": string|null,
 "quantity_on_document": string|null, "seal_number_on_document": string|null, "handwritten_notes": string|null,
 "exceptions": [string], "verdict": "clean"|"exceptions", "summary": string}
List as exceptions: missing signature, missing stamp, quantity different from the booking, seal number different from the driver's, any damage or shortage notes, or an unreadable document. Keep the summary to one sentence.`;

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': Deno.env.get('ANTHROPIC_API_KEY')!,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5',
        max_tokens: 800,
        messages: [{ role: 'user', content: [...images, { type: 'text', text: prompt }] }]
      })
    });
    const out = await res.json();
    if (!res.ok) {
      await db.from('pods').update({ ai_status: 'error', ai_check: { error: out?.error?.message ?? 'AI request failed' } }).eq('id', pod_id);
      return json({ error: 'AI check failed' }, 502);
    }
    const text: string = (out.content ?? []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('');
    const match = text.match(/\{[\s\S]*\}/);
    let check;
    try { check = JSON.parse(match ? match[0] : text); } catch { check = { verdict: 'exceptions', exceptions: ['AI reply could not be read'], summary: text.slice(0, 300) }; }
    const status = check.verdict === 'clean' ? 'clean' : 'exceptions';

    await db.from('pods').update({ ai_status: status, ai_check: check }).eq('id', pod_id);
    return json({ status, check });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
