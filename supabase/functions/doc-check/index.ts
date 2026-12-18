// AI document check: reads an uploaded driver or truck document with Claude, decides whether to accept it,
// and fills in the driver's or truck's file from what it reads.
//
// A document is accepted only when all of these hold:
//   - it is the document type that was asked for, and readable
//   - it shows no signs of editing or being a copy of a screen
//   - it is in date (when it has an expiry date, and the date must be readable for licences, PrDPs, discs and operator cards)
//   - it belongs to this driver (name and ID number match the file) or this truck (registration matches)
//   - an SA ID number on it passes the checksum
// The accept or reject decision is made here in code from what the AI read, not by the AI itself.
//
// Secrets: ANTHROPIC_API_KEY (already set for the POD check). Optional DOC_CHECK_MODEL or CLAUDE_MODEL.
import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';

const anthropic = new Anthropic();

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

const TYPES: Record<string, { name: string; needsExpiry: boolean }> = {
  id_document: { name: 'South African ID (green ID book or smart ID card)', needsExpiry: false },
  passport: { name: 'passport', needsExpiry: true },
  drivers_licence: { name: 'South African driving licence card', needsExpiry: true },
  prdp: { name: 'Professional Driving Permit (PrDP), shown on the back of the SA driving licence card or as a separate PrDP card or temporary permit', needsExpiry: true },
  licence_disc: { name: 'South African motor vehicle licence disc', needsExpiry: true },
  registration_certificate: { name: 'South African vehicle registration certificate (NaTIS RC1 / RC2)', needsExpiry: false },
  roadworthy: { name: 'South African certificate of roadworthiness (RWC)', needsExpiry: false },
  operator_card: { name: 'South African operator card (goods vehicle, shown on the windscreen)', needsExpiry: true },
  insurance: { name: 'vehicle insurance certificate or schedule', needsExpiry: true }
};

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// South African ID numbers: 13 digits, YYMMDD at the start, Luhn check digit at the end.
export function validSaId(id: string): boolean {
  if (!/^\d{13}$/.test(id)) return false;
  const mm = Number(id.slice(2, 4)), dd = Number(id.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    let d = Number(id[12 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}
function dobFromId(id: string): string | null {
  if (!validSaId(id)) return null;
  const yy = Number(id.slice(0, 2));
  const century = yy > (new Date().getFullYear() % 100) ? 1900 : 2000;
  return `${century + yy}-${id.slice(2, 4)}-${id.slice(4, 6)}`;
}

const norm = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s: unknown) => String(s ?? '').toUpperCase().replace(/[^A-Z ]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
const isoDate = (s: unknown) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) ? s : null);

// Names match when they share at least one word of 2+ letters (SA documents often show surname plus initials).
function namesMatch(a: unknown, b: unknown): boolean {
  const x = words(a), y = new Set(words(b));
  return x.some((w) => y.has(w));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const { document_id } = await req.json();
    if (!document_id) return json({ error: 'document_id is required' }, 400);

    // The caller must be able to see the document (row level security applies to their token).
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: visible } = await userDb.from('documents').select('id').eq('id', document_id).maybeSingle();
    if (!visible) return json({ error: 'Document not found' }, 404);
    // Daily cap per company (platform_settings), so a misused account cannot run up AI costs.
    const { data: allowed } = await userDb.rpc('ai_take', { p_kind: 'doc' });
    if (!allowed) return json({ error: 'Daily document check limit reached. Try again tomorrow, or ask TSN Kunye.' }, 429);

    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data: doc } = await db.from('documents').select('*').eq('id', document_id).single();
    if (!doc) return json({ error: 'Document not found' }, 404);
    const spec = TYPES[doc.doc_type];

    // Who or what the document must belong to.
    let subject = '';
    let driver: { full_name: string } | null = null, driverFile: Record<string, unknown> | null = null;
    let truck: { reg: string } | null = null;
    if (doc.driver_id) {
      ({ data: driver } = await db.from('profiles').select('full_name').eq('id', doc.driver_id).single());
      ({ data: driverFile } = await db.from('driver_details').select('*').eq('driver_id', doc.driver_id).maybeSingle());
      subject = `It should belong to the driver "${driver?.full_name ?? ''}".`;
    } else {
      ({ data: truck } = await db.from('trucks').select('reg').eq('id', doc.truck_id).single());
      subject = `It should be for the vehicle with registration "${truck?.reg ?? ''}".`;
    }

    const { data: file } = await db.storage.from('documents').download(doc.path);
    if (!file) {
      await db.from('documents').update({ status: 'error', reasons: ['The file could not be opened'], checked_at: new Date().toISOString() }).eq('id', document_id);
      return json({ error: 'File missing' }, 404);
    }
    const data = toBase64(await file.arrayBuffer());
    const isPdf = (file.type || '').includes('pdf') || doc.path.toLowerCase().endsWith('.pdf');
    const media = isPdf
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: file.type?.startsWith('image/') ? file.type : 'image/jpeg', data } };

    const today = new Date().toISOString().slice(0, 10);
    const prompt = `You check compliance documents for a South African trucking company. Today is ${today}.
The user uploaded this as a ${spec.name}. ${subject}
Say what the document actually is, whether it is readable, and whether it looks altered, fake, a photo of a screen or a photocopy of a photocopy.
Copy the details exactly as printed. Use YYYY-MM-DD for dates (SA licences print dates as DD/MM/YYYY). Use null for anything not on the document or not readable.
For a driving licence card, the PrDP details are on the same card (PrDP category and its own expiry). Licence codes are like C1, EC, EC1.
Put anything that makes the document unacceptable in "problems", in short plain English.`;

    const str = { type: ['string', 'null'] };
    const int = { type: ['integer', 'null'] };
    const fields = {
      holder_name: str, id_number: str, date_of_birth: str, document_number: str,
      licence_codes: str, prdp_categories: str, prdp_expiry: str, issue_date: str, expiry_date: str,
      vehicle_registration: str, vin: str, engine_number: str, make: str, model: str, year: int,
      gvm_kg: int, tare_kg: int, insurer: str
    };
    const schema = {
      type: 'object', additionalProperties: false,
      required: ['detected_type', 'readable', 'looks_altered_or_copy', ...Object.keys(fields), 'problems', 'summary'],
      properties: {
        detected_type: { type: 'string', enum: [...Object.keys(TYPES), 'other'] },
        readable: { type: 'boolean' },
        looks_altered_or_copy: { type: 'boolean' },
        ...fields,
        problems: { type: 'array', items: { type: 'string' } },
        summary: { type: 'string' }
      }
    };

    let out;
    try {
      out = await anthropic.messages.create({
        model: Deno.env.get('DOC_CHECK_MODEL') ?? Deno.env.get('CLAUDE_MODEL') ?? 'claude-haiku-5-5',
        max_tokens: 16000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        messages: [{ role: 'user', content: [media, { type: 'text', text: prompt }] }]
      } as Anthropic.MessageCreateParamsNonStreaming);
    } catch (e) {
      const msg = e instanceof Anthropic.APIError ? `${e.status ?? ''} ${e.message}`.trim() : String(e);
      await db.from('documents').update({ status: 'error', reasons: ['The automatic check did not run. Tap Check again.'], ai_check: { error: msg }, checked_at: new Date().toISOString() }).eq('id', document_id);
      return json({ error: 'AI check failed' }, 502);
    }

    const text = out.content.filter((c) => c.type === 'text').map((c) => (c as Anthropic.TextBlock).text).join('');
    let r: Record<string, any>;
    if (out.stop_reason !== 'end_turn') {
      await db.from('documents').update({ status: 'error', reasons: ['The AI could not read this document. Try a clearer photo.'], ai_check: { stop_reason: out.stop_reason }, checked_at: new Date().toISOString() }).eq('id', document_id);
      return json({ status: 'error' });
    }
    try { r = JSON.parse(text); } catch {
      await db.from('documents').update({ status: 'error', reasons: ['The AI reply could not be read. Try again.'], checked_at: new Date().toISOString() }).eq('id', document_id);
      return json({ status: 'error' });
    }

    // ---------- Decide ----------
    const reasons: string[] = [];
    const expected = doc.doc_type;
    // A licence card carries the PrDP, so a licence card uploaded as a PrDP is the right card if it shows a PrDP.
    const typeOk = r.detected_type === expected || (expected === 'prdp' && r.detected_type === 'drivers_licence' && (r.prdp_categories || r.prdp_expiry));
    if (!typeOk) reasons.push(`This looks like ${r.detected_type === 'other' ? 'a different document' : `a ${TYPES[r.detected_type]?.name ?? r.detected_type}`}, not a ${spec.name}.`);
    if (!r.readable) reasons.push('The document is not readable. Take a sharper photo in good light, flat and filling the frame.');
    if (r.looks_altered_or_copy) reasons.push('The document looks edited, or like a photo of a screen or a copy. Upload a photo of the original.');

    const expiry = expected === 'prdp' ? (isoDate(r.prdp_expiry) ?? isoDate(r.expiry_date)) : isoDate(r.expiry_date);
    if (spec.needsExpiry && !expiry && typeOk) reasons.push('The expiry date could not be read, so we cannot confirm it is valid.');
    if (expiry && expiry < today) reasons.push(`It expired on ${expiry}.`);

    const id = r.id_number ? String(r.id_number).replace(/\D/g, '') : null;
    if (id && id.length === 13 && !validSaId(id)) reasons.push('The ID number on it is not a valid South African ID number.');
    if (expected === 'id_document' && typeOk && !id) reasons.push('The ID number could not be read.');

    if (driver) {
      if (r.holder_name && driver.full_name && !namesMatch(r.holder_name, driver.full_name)) {
        reasons.push(`The name on it (${r.holder_name}) does not match this driver (${driver.full_name}).`);
      }
      const known = driverFile?.id_number ? String(driverFile.id_number) : null;
      if (id && known && id !== known) reasons.push('The ID number on it does not match the ID number already on this driver\'s file.');
    }
    if (truck) {
      const reg = norm(r.vehicle_registration);
      if (reg && norm(truck.reg) && reg !== norm(truck.reg)) {
        reasons.push(`The registration on it (${r.vehicle_registration}) does not match this truck (${truck.reg}).`);
      }
      if (!reg && typeOk && ['licence_disc', 'registration_certificate', 'roadworthy'].includes(expected)) {
        reasons.push('The registration number could not be read, so we cannot confirm it is for this truck.');
      }
    }
    for (const p of (r.problems ?? []) as string[]) if (reasons.length < 6 && !reasons.includes(p)) reasons.push(p);

    const status = reasons.length ? 'rejected' : 'verified';
    await db.from('documents').update({
      status, reasons, ai_check: r, doc_number: r.document_number ?? null, expires_on: expiry, checked_at: new Date().toISOString()
    }).eq('id', document_id);

    // ---------- Fill in the driver's or truck's file from an accepted document ----------
    const filled: Record<string, unknown> = {};
    if (status === 'verified') {
      const set = (k: string, v: unknown) => { if (v !== null && v !== undefined && v !== '') filled[k] = v; };
      if (doc.driver_id) {
        if (id) { set('id_number', id); set('date_of_birth', dobFromId(id)); }
        if (!id) set('date_of_birth', isoDate(r.date_of_birth));
        if (expected === 'drivers_licence') {
          set('licence_number', r.document_number); set('licence_codes', r.licence_codes); set('licence_expiry', expiry);
          if (r.prdp_categories) { set('prdp_categories', r.prdp_categories); set('prdp_expiry', isoDate(r.prdp_expiry)); }
        }
        if (expected === 'prdp') { set('prdp_number', r.document_number); set('prdp_categories', r.prdp_categories); set('prdp_expiry', expiry); }
        if (expected === 'passport') { set('passport_number', r.document_number); set('passport_expiry', expiry); }
        if (Object.keys(filled).length) {
          const from = { ...((driverFile?.filled_from_docs as Record<string, string>) ?? {}) };
          for (const k of Object.keys(filled)) from[k] = expected;
          await db.from('driver_details').upsert({ driver_id: doc.driver_id, company_id: doc.company_id, ...filled, filled_from_docs: from, updated_at: new Date().toISOString() });
        }
      } else {
        const { data: tf } = await db.from('truck_details').select('filled_from_docs').eq('truck_id', doc.truck_id).maybeSingle();
        set('make', r.make); set('model', r.model); set('year', r.year); set('vin', r.vin ? norm(r.vin) : null);
        set('engine_number', r.engine_number); set('gvm_kg', r.gvm_kg); set('tare_kg', r.tare_kg);
        if (expected === 'licence_disc') set('licence_disc_expiry', expiry);
        if (expected === 'roadworthy') set('roadworthy_date', isoDate(r.issue_date));
        if (expected === 'operator_card') set('operator_card_expiry', expiry);
        if (expected === 'insurance') { set('insurer', r.insurer); set('insurance_expiry', expiry); }
        if (Object.keys(filled).length) {
          const from = { ...((tf?.filled_from_docs as Record<string, string>) ?? {}) };
          for (const k of Object.keys(filled)) from[k] = expected;
          await db.from('truck_details').upsert({ truck_id: doc.truck_id, company_id: doc.company_id, ...filled, filled_from_docs: from, updated_at: new Date().toISOString() });
        }
      }
    }

    return json({ status, reasons, filled, summary: r.summary });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
