// Retest after the role rules: loopholes must be closed and the normal job flow must still work.
// Run in the fleet website tab while signed in as admin. Resets passwords of a few SIM users (kept in memory only).
window.__re = { log: [], done: false };
(async () => {
const L = (s) => window.__re.log.push(s);
let passed = 0, failed = 0;
const ok = (c, label, extra = '') => { c ? passed++ : failed++; L(`${c ? 'PASS' : 'FAIL'}  ${label}${!c && extra ? ': ' + extra : ''}`); return c; };
try {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const url = 'https://epbrpeztlhavsqtdelbh.supabase.co', anon = 'sb_publishable_AlyrDs2Ac7uuPdfVlLNaSA_fY2li3Vb';
  const tok = JSON.parse(localStorage.getItem('sb-epbrpeztlhavsqtdelbh-auth-token') || '{}');
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, anon, { ...opts, global: { headers: { Authorization: 'Bearer ' + tok.access_token } } });
  const must = async (p, label) => { const { data, error } = await p; if (error) { ok(false, label, error.message); throw new Error('Stopped at: ' + label); } ok(true, label); return data; };
  const one = async (q, label) => { const { data, error } = await q.select('id'); return ok(!error && data?.length === 1, label, error?.message ?? `${data?.length} rows`); };
  const blocked = async (q, label) => { const { data, error } = await q.select('id'); return ok(!!error || (data ?? []).length === 0, label, 'change went through'); };

  const people = await must(admin.from('profiles').select('id, full_name, company_id').like('full_name', 'SIM %'), 'Admin finds SIM users');
  const P = (n) => people.find((p) => p.full_name === n);
  const comp = await must(admin.from('companies').select('id, name').like('name', 'SIM %'), 'Admin finds SIM companies');
  const Cn = (n) => comp.find((c) => c.name === n).id;
  const signIn = async (name) => {
    const p = P(name);
    const { data, error } = await admin.functions.invoke('admin-users', { body: { action: 'reset', id: p.id } });
    if (error) throw new Error('reset failed for ' + name);
    const { data: u } = await admin.auth.admin?.getUserById?.(p.id) ?? { data: null };
    const c = createClient(url, anon, opts);
    const email = p.full_name.startsWith('SIM Driver') ? null : null;
    const login = (await admin.from('profiles').select('phone').eq('id', p.id).single()).data.phone;
    const em = name.startsWith('SIM Driver') ? `${login.slice(1)}@drivers.tsnkunye.co.za`
      : name.startsWith('SIM Dispatch') ? `sim.dispatch.${name.split(' ')[2]}@tsnfleet.demo` : `sim.client.${name.split(' ')[2]}@tsnfleet.demo`;
    await must(c.auth.signInWithPassword({ email: em, password: data.password }), `${name} signs in`);
    p.c = c; return c;
  };
  const dM = await signIn('SIM Dispatch mzansi'), rM1 = await signIn('SIM Driver mzansi 1'), rH1 = await signIn('SIM Driver highveld 1');
  const cK = await signIn('SIM Client kyasand'), cD = await signIn('SIM Client durbanpack');
  const loads = await must(admin.from('loads').select('*').like('po_number', 'SIM-%'), 'Admin reads SIM loads');
  const byGoods = (g) => loads.find((l) => l.goods === g);
  const l2 = byGoods('Corrugated boxes'), l3 = byGoods('Citrus, 22 pallets'), l4 = byGoods('Steel beams'), l5 = byGoods('Packaging film'), l7 = byGoods('Paper reels');
  const pod2 = (await admin.from('pods').select('id').eq('load_id', l2.id).single()).data;
  const pod7 = (await admin.from('pods').select('photos').eq('load_id', l7.id).single()).data;

  L('\n1. The 6 loopholes are closed');
  await blocked(dM.from('loads').update({ driver_id: P('SIM Driver highveld 1').id }).eq('id', l2.id), 'Control room cannot assign another transporter\'s driver');
  await blocked(rH1.from('loads').update({ status: 'approved' }).eq('id', l3.id), 'Driver cannot mark his load approved');
  await blocked(P('SIM Driver mzansi 2') ? rM1.from('pods').update({ client_decision: 'approved' }).eq('id', pod2.id) : null, 'Driver cannot approve a POD');
  await blocked(cK.from('loads').update({ status: 'delivered' }).eq('id', l4.id), 'Client cannot mark a load delivered');
  await blocked(cD.from('loads').update({ transporter_id: Cn('SIM Highveld Freight') }).eq('id', l5.id), 'Client cannot move a load to another transporter');
  { const r = await cK.storage.from('photos').download(pod7.photos[0]); ok(!!r.error, 'Client cannot open another company\'s POD photo'); }
  { const r = await dM.from('loads').update({ driver_id: null, truck_id: null }).eq('id', l3.id).select('id'); ok(!!r.error || !r.data?.length, 'Control room cannot touch another transporter\'s load'); }

  L('\n2. Normal work still works');
  const truck = (await must(dM.from('trucks').select('id').like('reg', 'SIM %').limit(1), 'Mzansi lists its trucks'))[0];
  const [nl] = await must(cK.from('loads').insert({ transporter_id: Cn('SIM Mzansi Haulage'), client_id: Cn('SIM Kya Sand Steel'), goods: 'Steel plate (retest)', weight_t: 22, po_number: 'SIM-RETEST',
    pickup_name: 'Kya Sand, Johannesburg', pickup_lat: -26.03, pickup_lng: 27.96, drop_name: 'Rosslyn, Pretoria', drop_lat: -25.61, drop_lng: 28.08, notes: 'Retest after role rules' }).select(), 'Client books a load');
  await one(cK.from('loads').update({ notes: 'Gate 3, ask for Johan' }).eq('id', nl.id), 'Client edits booking details before assignment');
  await one(dM.from('loads').update({ driver_id: P('SIM Driver mzansi 1').id, truck_id: truck.id, status: 'assigned' }).eq('id', nl.id), 'Control room assigns its own driver and truck');
  await blocked(cK.from('loads').update({ notes: 'late change' }).eq('id', nl.id), 'Client cannot edit details after assignment');
  for (const s of ['at_pickup', 'in_transit', 'at_drop']) await one(rM1.from('loads').update({ status: s }).eq('id', nl.id), `Driver moves load to ${s}`);
  await blocked(rM1.from('loads').update({ notes: 'driver edit' }).eq('id', nl.id), 'Driver cannot edit booking details');
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  const path = `${P('SIM Driver mzansi 1').id}/retest-pod-${Date.now()}.png`;
  await must(rM1.storage.from('photos').upload(path, png, { contentType: 'image/png' }), 'Driver uploads POD photo');
  const [pod] = await must(rM1.from('pods').insert({ load_id: nl.id, driver_id: P('SIM Driver mzansi 1').id, receiver_name: 'Johan', photos: [path] }).select(), 'Driver saves POD');
  await one(rM1.from('loads').update({ status: 'delivered' }).eq('id', nl.id), 'Driver marks delivered');
  { const r = await rM1.storage.from('photos').download(path); ok(!r.error, 'Driver opens his own photo'); }
  { const r = await dM.storage.from('photos').download(path); ok(!r.error, 'His control room opens the photo'); }
  { const r = await cK.storage.from('photos').download(path); ok(!r.error, 'The load\'s client opens the POD photo'); }
  { const r = await cD.storage.from('photos').download(path); ok(!!r.error, 'A different client cannot open it'); }
  const { error: aiErr } = await rM1.functions.invoke('pod-check', { body: { pod_id: pod.id } });
  const { data: aiRow } = await admin.from('pods').select('ai_status').eq('id', pod.id).single();
  ok(!aiErr && aiRow.ai_status !== 'pending', 'AI POD check still writes its result', aiErr?.message ?? aiRow.ai_status);
  await one(cK.from('pods').update({ client_decision: 'approved', decided_at: new Date().toISOString() }).eq('id', pod.id), 'Client approves the POD');
  await one(cK.from('loads').update({ status: 'approved' }).eq('id', nl.id), 'Client approves the load');
  const [cl] = await must(dM.from('loads').insert({ transporter_id: Cn('SIM Mzansi Haulage'), client_id: Cn('SIM Kya Sand Steel'), goods: 'Retest cancel', po_number: 'SIM-RETEST-CANCEL',
    pickup_name: 'A', pickup_lat: -26, pickup_lng: 28, drop_name: 'B', drop_lat: -26.1, drop_lng: 28.1 }).select(), 'Control room books a load for a client');
  await one(dM.from('loads').update({ status: 'cancelled' }).eq('id', cl.id), 'Control room cancels it');
  await one(admin.from('loads').update({ notes: 'admin note' }).eq('id', l3.id), 'Admin can still change any load');
  for (const p of people) if (p.c) await p.c.auth.signOut();
} catch (e) { failed++; L('FAIL  ' + e.message); }
L(`\n${passed} passed, ${failed} failed.`);
window.__re.done = true;
})();
'started';
