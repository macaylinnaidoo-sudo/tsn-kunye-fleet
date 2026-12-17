// AI POD check: reads the proof-of-delivery photo with Claude and records what it finds.
// Secrets needed: ANTHROPIC_API_KEY (and optionally CLAUDE_MODEL).
import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';

const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY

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

    // Daily cap per company (platform_settings), so a misused account cannot run up AI costs.
    const { data: allowed } = await userDb.rpc('ai_take', { p_kind: 'pod' });
    if (!allowed) {
      await db.from('pods').update({ ai_status: 'error', ai_check: { summary: 'Automatic check skipped: daily limit reached. Check the delivery note by eye.' } }).eq('id', pod_id).eq('ai_status', 'pending');
      return json({ error: 'Daily AI check limit reached' }, 429);
    }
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
Read the photo(s) of the signed delivery note and fill in the result.
List as exceptions: missing signature, missing stamp, quantity different from the booking, seal number different from the driver's, any damage or shortage notes, or an unreadable document. Keep the summary to one sentence.`;

    const str = { type: ['string', 'null'] };
    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['signature_present', 'receiver_name_on_document', 'stamp_present', 'date_on_document', 'quantity_on_document',
        'seal_number_on_document', 'handwritten_notes', 'exceptions', 'verdict', 'summary'],
      properties: {
        signature_present: { type: 'boolean' },
        receiver_name_on_document: str,
        stamp_present: { type: 'boolean' },
        date_on_document: str,
        quantity_on_document: str,
        seal_number_on_document: str,
        handwritten_notes: str,
        exceptions: { type: 'array', items: { type: 'string' } },
        verdict: { type: 'string', enum: ['clean', 'exceptions'] },
        summary: { type: 'string' }
      }
    };

    let out;
    try {
      // max_tokens leaves room for thinking (on by default on current models); 800 was used up before any text came back.
      out = await anthropic.messages.create({
        model: Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5',
        max_tokens: 16000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: [...images, { type: 'text', text: prompt }] }]
      } as Anthropic.MessageCreateParamsNonStreaming);
    } catch (e) {
      const msg = e instanceof Anthropic.APIError ? `${e.status ?? ''} ${e.message}`.trim() : String(e);
      await db.from('pods').update({ ai_status: 'error', ai_check: { error: msg } }).eq('id', pod_id);
      return json({ error: 'AI check failed' }, 502);
    }

    const text = out.content.filter((c) => c.type === 'text').map((c) => (c as Anthropic.TextBlock).text).join('');
    let check;
    if (out.stop_reason !== 'end_turn') {
      const why = out.stop_reason === 'refusal' ? 'AI declined to read this document' : `AI reply was cut off (${out.stop_reason})`;
      check = { verdict: 'exceptions', exceptions: [why], summary: '', stop_reason: out.stop_reason };
    } else {
      try { check = JSON.parse(text); } catch { check = { verdict: 'exceptions', exceptions: ['AI reply could not be read'], summary: text.slice(0, 300) }; }
    }
    const status = check.verdict === 'clean' ? 'clean' : 'exceptions';

    await db.from('pods').update({ ai_status: status, ai_check: check }).eq('id', pod_id);
    return json({ status, check });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
