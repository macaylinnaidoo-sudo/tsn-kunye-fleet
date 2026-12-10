// TSN Kunye Fleet test simulation. Run in the fleet website tab while signed in as admin.
// Creates 3 transporters, 3 clients, 6 trucks, 12 users (names start with "SIM") and 8 loads in different states,
// then checks each company only sees its own data. Temporary passwords stay in memory and are never shown.
window.__sim = { log: [], done: false };
(async () => {
const L = (s) => window.__sim.log.push(s);
let passed = 0, failed = 0; const gaps = [];
const ok = (c, label, extra = '') => { c ? passed++ : failed++; L(`${c ? 'PASS' : 'FAIL'}  ${label}${!c && extra ? ': ' + extra : ''}`); return c; };
const gap = (open, label) => { if (open) gaps.push(label); L(`${open ? 'GAP ' : 'SAFE'}  ${label}`); };
try {
  const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
  const url = 'https://epbrpeztlhavsqtdelbh.supabase.co', anon = 'sb_publishable_AlyrDs2Ac7uuPdfVlLNaSA_fY2li3Vb';
  const tok = JSON.parse(localStorage.getItem('sb-epbrpeztlhavsqtdelbh-auth-token') || '{}');
  if (!tok.access_token) throw new Error('Not signed in as admin in this tab');
  const opts = { auth: { persistSession: false, autoRefreshToken: false } };
  const admin = createClient(url, anon, { ...opts, global: { headers: { Authorization: 'Bearer ' + tok.access_token } } });
  const must = async (p, label) => { const { data, error } = await p; if (error) { ok(false, label, error.message); throw new Error('Stopped at: ' + label); } ok(true, label); return data; };
  const one = async (q, label) => { const rows = await must(q.select('id'), label); if (rows.length !== 1) { ok(false, label + ' (row changed)', rows.length + ' rows'); throw new Error('Stopped at: ' + label); } };
  const blocked = async (q) => { const { data, error } = await q.select('id'); return !!error || (data ?? []).length === 0; };

  const exists = await must(admin.from('companies').select('id').like('name', 'SIM %'), 'Admin can read companies');
  if (exists.length) throw new Error('Simulation data already exists. Remove the SIM companies first.');

  L('\n1. Companies and trucks');
  const T = await must(admin.from('companies').insert([
    { name: 'SIM Mzansi Haulage', kind: 'transporter' }, { name: 'SIM Highveld Freight', kind: 'transporter' }, { name: 'SIM Coastal Logistics', kind: 'transporter' }
  ]).select(), 'Admin creates 3 transporters');
  const Cc = await must(admin.from('companies').insert([
    { name: 'SIM Kya Sand Steel', kind: 'client' }, { name: 'SIM Durban Packaging', kind: 'client' }, { name: 'SIM Cape Agri Exports', kind: 'client' }
  ]).select(), 'Admin creates 3 clients');
  const trucks = await must(admin.from('trucks').insert(T.flatMap((t, i) => [
    { company_id: t.id, reg: `SIM ${i + 1}01 GP`, kind: 'Tri-axle flatbed' }, { company_id: t.id, reg: `SIM ${i + 1}02 GP`, kind: 'Superlink' }
  ])).select(), 'Admin adds 2 trucks per transporter');
  const truckOf = (ti, n) => trucks.filter((x) => x.company_id === T[ti].id)[n];

  L('\n2. Users for every company');
  const mk = async (body, label) => {
    const { data, error } = await admin.functions.invoke('admin-users', { body: { action: 'create', ...body } });
    if (error || !data?.id) { ok(false, label, error?.message ?? JSON.stringify(data)); throw new Error('Stopped at: ' + label); }
    ok(true, label); return { id: data.id, login: data.email ?? `${data.phone.slice(1)}@drivers.tsnkunye.co.za`, pw: data.password };
  };
  const tn = ['mzansi', 'highveld', 'coastal'], cn = ['kyasand', 'durbanpack', 'capeagri'];
  const D = [], R = [[], [], []], CU = [];
  for (let i = 0; i < 3; i++) {
    D.push(await mk({ role: 'dispatcher', full_name: `SIM Dispatch ${tn[i]}`, email: `sim.dispatch.${tn[i]}@tsnfleet.demo`, company_id: T[i].id }, `Control room login for ${T[i].name}`));
    for (let j = 0; j < 2; j++) R[i].push(await mk({ role: 'driver', full_name: `SIM Driver ${tn[i]} ${j + 1}`, phone: `+2799910${i}${j}${i}${j}`.slice(0, 12), company_id: T[i].id }, `Driver ${j + 1} for ${T[i].name} (cell number login)`));
    CU.push(await mk({ role: 'client', full_name: `SIM Client ${cn[i]}`, email: `sim.client.${cn[i]}@tsnfleet.demo`, company_id: Cc[i].id }, `Client login for ${Cc[i].name}`));
  }
  const login = async (u, label) => { const c = createClient(url, anon, opts); await must(c.auth.signInWithPassword({ email: u.login, password: u.pw }), label); u.pw = null; await c.from('profiles').update({ popia_consent_at: new Date().toISOString() }).eq('id', u.id); return c; };
  const dc = [], rc = [[], [], []], cc = [];
  for (let i = 0; i < 3; i++) {
    dc.push(await login(D[i], `${T[i].name} control room signs in`));
    for (let j = 0; j < 2; j++) rc[i].push(await login(R[i][j], `${T[i].name} driver ${j + 1} signs in`));
    cc.push(await login(CU[i], `${Cc[i].name} client signs in`));
  }

  L('\n3. Jobs');
  const P = {
    jhb: ['Kya Sand, Johannesburg', -26.0306, 27.9608], dbn: ['Pinetown, Durban', -29.8167, 30.8667], cpt: ['Epping, Cape Town', -33.9303, 18.5406],
    pe: ['Coega, Gqeberha', -33.7979, 25.6731], blm: ['Hamilton, Bloemfontein', -29.1022, 26.2266], pta: ['Rosslyn, Pretoria', -25.6122, 28.0836]
  };
  const book = async (c, ci, ti, from, to, goods, t, label) => (await must(c.from('loads').insert({
    transporter_id: T[ti].id, client_id: Cc[ci].id, goods, weight_t: t, po_number: `SIM-PO-${Math.floor(Math.random() * 9e4 + 1e4)}`,
    pickup_name: P[from][0], pickup_lat: P[from][1], pickup_lng: P[from][2], drop_name: P[to][0], drop_lat: P[to][1], drop_lng: P[to][2],
    pickup_at: new Date(Date.now() + 2 * 3600e3).toISOString(), notes: 'Test simulation'
  }).select(), label))[0];
  const assign = async (ti, load, j, n) => { await one(dc[ti].from('loads').update({ driver_id: R[ti][j].id, truck_id: truckOf(ti, n).id, status: 'assigned' }).eq('id', load.id), `${T[ti].name} assigns ${load.ref}`); await dc[ti].from('load_events').insert({ load_id: load.id, type: 'assigned' }); };
  const shift = async (ti, j, n, at) => {
    const s = (await must(rc[ti][j].from('shifts').insert({ driver_id: R[ti][j].id, truck_id: truckOf(ti, n).id, start_lat: at[1], start_lng: at[2] }).select(), `${T[ti].name} driver ${j + 1} clocks in`))[0];
    await must(rc[ti][j].from('driver_locations').upsert({ driver_id: R[ti][j].id, lat: at[1], lng: at[2], updated_at: new Date().toISOString() }), `${T[ti].name} driver ${j + 1} location shows on the map`);
    return s;
  };
  const step = async (ti, j, load, type, status, at) => { await must(rc[ti][j].from('load_events').insert({ load_id: load.id, type, lat: at[1], lng: at[2] }), `${load.ref}: ${type}`); await one(rc[ti][j].from('loads').update({ status }).eq('id', load.id), `${load.ref} moves to ${status}`); await rc[ti][j].from('driver_locations').upsert({ driver_id: R[ti][j].id, lat: at[1], lng: at[2], updated_at: new Date().toISOString() }); };
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  const deliver = async (ti, j, load, receiver) => {
    const path = `${R[ti][j].id}/sim-pod-${Date.now()}.png`;
    await must(rc[ti][j].storage.from('photos').upload(path, png, { contentType: 'image/png' }), `${load.ref}: POD photo uploaded`);
    const pod = (await must(rc[ti][j].from('pods').insert({ load_id: load.id, driver_id: R[ti][j].id, receiver_name: receiver, seal_no: 'S-' + Math.floor(Math.random() * 9999), photos: [path] }).select(), `${load.ref}: POD saved`))[0];
    await rc[ti][j].from('load_events').insert({ load_id: load.id, type: 'delivered' });
    await one(rc[ti][j].from('loads').update({ status: 'delivered' }).eq('id', load.id), `${load.ref} moves to delivered`);
    return pod;
  };
  const run = async (ti, j, load, from, to) => { await step(ti, j, load, 'arrived_pickup', 'at_pickup', P[from]); await step(ti, j, load, 'departed_pickup', 'in_transit', P[from]); await step(ti, j, load, 'arrived_drop', 'at_drop', P[to]); };

  // L1: full happy path with AI POD check, Kya Sand Steel with Mzansi
  const l1 = await book(cc[0], 0, 0, 'jhb', 'dbn', 'Steel coils', 28, 'Kya Sand Steel books steel coils JHB to Durban (Mzansi)');
  await assign(0, l1, 0, 0); const s1 = await shift(0, 0, 0, P.jhb);
  await must(rc[0][0].from('vehicle_checks').insert({ driver_id: R[0][0].id, truck_id: truckOf(0, 0).id, shift_id: s1.id, items: { tyres: 'ok', lights: 'ok', brakes: 'ok' }, photos: [], faults: 0 }), 'Mzansi driver 1 vehicle check, no faults');
  await run(0, 0, l1, 'jhb', 'dbn'); const pod1 = await deliver(0, 0, l1, 'Sipho Dlamini');
  const { error: aiErr } = await rc[0][0].functions.invoke('pod-check', { body: { pod_id: pod1.id } });
  const { data: ai1 } = await admin.from('pods').select('ai_status').eq('id', pod1.id).single();
  ok(!aiErr && ai1?.ai_status !== 'pending', `${l1.ref}: AI POD check ran`, aiErr?.message ?? ai1?.ai_status);
  await one(cc[0].from('pods').update({ client_decision: 'approved', decided_at: new Date().toISOString() }).eq('id', pod1.id), `${l1.ref}: client approves POD`);
  await one(cc[0].from('loads').update({ status: 'approved' }).eq('id', l1.id), `${l1.ref} approved`);
  await rc[0][0].from('shifts').update({ ended_at: new Date().toISOString() }).eq('id', s1.id);

  // L2: disputed POD, Durban Packaging with Mzansi
  const l2 = await book(cc[1], 1, 0, 'dbn', 'jhb', 'Corrugated boxes', 12, 'Durban Packaging books boxes Durban to JHB (Mzansi)');
  await assign(0, l2, 1, 1); await shift(0, 1, 1, P.dbn); await run(0, 1, l2, 'dbn', 'jhb');
  const pod2 = await deliver(0, 1, l2, 'Gate clerk');
  await one(cc[1].from('pods').update({ client_decision: 'disputed', decided_at: new Date().toISOString() }).eq('id', pod2.id), `${l2.ref}: client disputes POD (short delivery)`);
  await one(cc[1].from('loads').update({ status: 'disputed' }).eq('id', l2.id), `${l2.ref} disputed`);

  // L3: in transit, Cape Agri with Highveld
  const l3 = await book(cc[2], 2, 1, 'cpt', 'pe', 'Citrus, 22 pallets', 24, 'Cape Agri books citrus Cape Town to Gqeberha (Highveld)');
  await assign(1, l3, 0, 0); await shift(1, 0, 0, P.cpt);
  await step(1, 0, l3, 'arrived_pickup', 'at_pickup', P.cpt); await step(1, 0, l3, 'departed_pickup', 'in_transit', [0, -33.9, 22.2]);

  // L4: at pickup with a delay, Kya Sand Steel with Highveld
  const l4 = await book(cc[0], 0, 1, 'pta', 'blm', 'Steel beams', 30, 'Kya Sand Steel books beams Pretoria to Bloemfontein (Highveld)');
  await assign(1, l4, 1, 1); await shift(1, 1, 1, P.pta); await step(1, 1, l4, 'arrived_pickup', 'at_pickup', P.pta);
  await must(rc[1][1].from('issues').insert({ driver_id: R[1][1].id, load_id: l4.id, kind: 'Delay', note: 'Queue at loading bay, 2 hours' }), `${l4.ref}: driver reports a delay`);

  // L5: requested, waiting for Coastal to assign
  const l5 = await book(cc[1], 1, 2, 'dbn', 'pe', 'Packaging film', 8, 'Durban Packaging books film Durban to Gqeberha (Coastal)');
  // L6: client cancels
  const l6 = await book(cc[2], 2, 2, 'cpt', 'jhb', 'Wine, 18 pallets', 20, 'Cape Agri books wine Cape Town to JHB (Coastal)');
  await one(cc[2].from('loads').update({ status: 'cancelled' }).eq('id', l6.id), `${l6.ref}: client cancels before pickup`);

  // L7: control room books on behalf of a client, then completes it
  const l7 = (await must(dc[2].from('loads').insert({ transporter_id: T[2].id, client_id: Cc[1].id, goods: 'Paper reels', weight_t: 16, po_number: 'SIM-PHONE-ORDER',
    pickup_name: P.pe[0], pickup_lat: P.pe[1], pickup_lng: P.pe[2], drop_name: P.dbn[0], drop_lat: P.dbn[1], drop_lng: P.dbn[2], notes: 'Booked by phone, test simulation' }).select(), 'Coastal control room books a load for Durban Packaging'))[0];
  await assign(2, l7, 0, 0); await shift(2, 0, 0, P.pe); await run(2, 0, l7, 'pe', 'dbn');
  const pod7 = await deliver(2, 0, l7, 'Thandi Mokoena');
  await one(cc[1].from('pods').update({ client_decision: 'approved', decided_at: new Date().toISOString() }).eq('id', pod7.id), `${l7.ref}: client approves POD`);
  await one(cc[1].from('loads').update({ status: 'approved' }).eq('id', l7.id), `${l7.ref} approved`);

  // L8: breakdown at drop with a vehicle fault
  const l8 = await book(cc[2], 2, 2, 'blm', 'cpt', 'Maize, bulk', 34, 'Cape Agri books maize Bloemfontein to Cape Town (Coastal)');
  await assign(2, l8, 1, 1); const s8 = await shift(2, 1, 1, P.blm);
  await must(rc[2][1].from('vehicle_checks').insert({ driver_id: R[2][1].id, truck_id: truckOf(2, 1).id, shift_id: s8.id, items: { tyres: 'fault', lights: 'ok' }, photos: [], faults: 1 }), 'Coastal driver 2 logs a tyre fault');
  await run(2, 1, l8, 'blm', 'cpt');
  await must(rc[2][1].from('issues').insert({ driver_id: R[2][1].id, load_id: l8.id, kind: 'Breakdown', note: 'Flat tyre at drop, waiting for roadside help' }), `${l8.ref}: driver reports a breakdown`);
  await one(dc[2].from('issues').update({ status: 'resolved' }).eq('load_id', l8.id), `${l8.ref}: Coastal control room resolves the issue`);

  L('\n4. Each company only sees its own work');
  const ids = (rows) => new Set(rows.map((r) => r.id));
  const all = [l1, l2, l3, l4, l5, l6, l7, l8];
  for (let i = 0; i < 3; i++) {
    const mine = all.filter((l) => l.transporter_id === T[i].id).map((l) => l.id);
    const seen = ids(await must(dc[i].from('loads').select('id').like('po_number', 'SIM-%'), `${T[i].name} lists its loads`));
    ok(mine.every((x) => seen.has(x)) && seen.size === mine.length, `${T[i].name} sees exactly its ${mine.length} loads`, `${seen.size} seen`);
    const tr = await must(dc[i].from('trucks').select('company_id').like('reg', 'SIM %'), `${T[i].name} lists trucks`);
    ok(tr.length === 2 && tr.every((x) => x.company_id === T[i].id), `${T[i].name} sees only its 2 trucks`, `${tr.length} seen`);
    const cl = all.filter((l) => l.client_id === Cc[i].id).map((l) => l.id);
    const cs = ids(await must(cc[i].from('loads').select('id').like('po_number', 'SIM-%'), `${Cc[i].name} lists its loads`));
    ok(cl.every((x) => cs.has(x)) && cs.size === cl.length, `${Cc[i].name} sees exactly its ${cl.length} loads`, `${cs.size} seen`);
  }
  ok(await blocked(dc[0].from('loads').update({ notes: 'hack' }).eq('id', l3.id)), 'Mzansi control room cannot change a Highveld load');
  ok(await blocked(cc[0].from('loads').update({ notes: 'hack' }).eq('id', l2.id)), 'Kya Sand Steel cannot change a Durban Packaging load');
  ok(await blocked(rc[1][0].from('loads').update({ status: 'delivered' }).eq('id', l1.id)), 'Highveld driver cannot change a Mzansi load');
  ok(await blocked(cc[0].from('pods').update({ client_decision: 'approved' }).eq('id', pod2.id)), 'Kya Sand Steel cannot approve a Durban Packaging POD');
  { const { error } = await rc[1][0].from('load_events').insert({ load_id: l1.id, type: 'note' }); ok(!!error, 'Highveld driver cannot add events to a Mzansi load'); }
  { const { error } = await cc[0].from('loads').insert({ transporter_id: T[0].id, client_id: Cc[1].id, pickup_name: 'x', pickup_lat: 0, pickup_lng: 0, drop_name: 'y', drop_lat: 0, drop_lng: 0 }); ok(!!error, 'A client cannot book in another client\'s name'); }
  { const loc = await must(cc[0].from('driver_locations').select('driver_id'), 'Kya Sand Steel reads driver locations');
    const allowed = new Set([R[1][1].id]); ok(loc.every((x) => allowed.has(x.driver_id)), 'Client only sees drivers on its own active loads', `${loc.length} visible`); }
  { const iss = await must(dc[0].from('issues').select('id, load_id'), 'Mzansi control room reads issues'); ok(!iss.some((x) => x.load_id === l8.id || x.load_id === l4.id), 'Mzansi cannot see other transporters\' issues'); }
  { const pr = await must(cc[2].from('profiles').select('id'), 'Cape Agri reads people'); ok(!pr.some((p) => p.id === R[0][0].id), 'Cape Agri cannot see Mzansi drivers it has no load with'); }

  L('\n5. Loopholes a dishonest user could try (fixed afterwards if open)');
  { const r = await dc[0].from('loads').update({ driver_id: R[1][0].id }).eq('id', l2.id).select('id'); gap(!r.error && r.data?.length === 1, 'Mzansi control room assigns a Highveld driver to its load');
    await admin.from('loads').update({ driver_id: R[0][1].id }).eq('id', l2.id); }
  { const r = await rc[1][0].from('loads').update({ status: 'approved' }).eq('id', l3.id).select('id'); gap(!r.error && r.data?.length === 1, 'Driver marks his own load as approved (only the client should)');
    await admin.from('loads').update({ status: 'in_transit' }).eq('id', l3.id); }
  { const r = await rc[0][1].from('pods').update({ client_decision: 'approved' }).eq('id', pod2.id).select('id'); gap(!r.error && r.data?.length === 1, 'Driver approves his own POD');
    await admin.from('pods').update({ client_decision: 'disputed' }).eq('id', pod2.id); }
  { const r = await cc[0].from('loads').update({ status: 'delivered' }).eq('id', l4.id).select('id'); gap(!r.error && r.data?.length === 1, 'Client marks a load delivered before it arrives');
    await admin.from('loads').update({ status: 'at_pickup' }).eq('id', l4.id); }
  { const r = await cc[1].from('loads').update({ transporter_id: T[1].id }).eq('id', l5.id).select('id'); gap(!r.error && r.data?.length === 1, 'Client moves a booked load to a different transporter');
    await admin.from('loads').update({ transporter_id: T[2].id }).eq('id', l5.id); }
  { const p = (await admin.from('pods').select('photos').eq('id', pod7.id).single()).data.photos[0]; const r = await cc[0].storage.from('photos').download(p); gap(!r.error, 'Client downloads another company\'s POD photo'); }

  const fin = await must(admin.from('loads').select('ref, status').like('po_number', 'SIM-%').order('created_at'), 'Admin reads all simulation loads');
  L('\nLoads now in the system:'); fin.forEach((x) => L(`  ${x.ref}  ${x.status}`));
  for (const c of [...dc, ...rc.flat(), ...cc]) await c.auth.signOut();
} catch (e) { failed++; L('FAIL  ' + e.message); }
L(`\n${passed} passed, ${failed} failed, ${gaps.length} loopholes open.`);
window.__sim.gaps = gaps; window.__sim.done = true;
})();
'started';
