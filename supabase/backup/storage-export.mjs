// Downloads every file in every storage bucket into <folder>/<bucket>/<path>, plus a manifest.
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Uses only fetch (no packages), Node 18+.
import fs from 'node:fs';
import path from 'node:path';

const url = process.env.SUPABASE_URL?.replace(/\/$/, '');
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const out = process.argv[2];
if (!url || !key || !out) { console.error('Need SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and an output folder'); process.exit(1); }
const headers = { Authorization: `Bearer ${key}`, apikey: key };

async function api(p, init = {}) {
  const r = await fetch(`${url}/storage/v1/${p}`, { ...init, headers: { ...headers, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`${p}: ${r.status} ${await r.text()}`);
  return r;
}

// Lists a folder page by page; entries without an id are sub-folders.
async function walk(bucket, prefix, files) {
  for (let offset = 0; ; offset += 1000) {
    const r = await api(`object/list/${bucket}`, { method: 'POST', body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) });
    const items = await r.json();
    for (const it of items) {
      const full = prefix ? `${prefix}/${it.name}` : it.name;
      if (it.id) files.push({ path: full, size: it.metadata?.size ?? null });
      else await walk(bucket, full, files);
    }
    if (items.length < 1000) break;
  }
}

const buckets = await (await api('bucket')).json();
const manifest = [];
for (const b of buckets) {
  const files = [];
  await walk(b.id, '', files);
  for (const f of files) {
    const r = await api(`object/${b.id}/${f.path.split('/').map(encodeURIComponent).join('/')}`, { method: 'GET' });
    const dest = path.join(out, b.id, f.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
  }
  manifest.push({ bucket: b.id, public: b.public, files: files.length });
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Storage: ${manifest.map((m) => `${m.bucket} ${m.files}`).join(', ')}`);
