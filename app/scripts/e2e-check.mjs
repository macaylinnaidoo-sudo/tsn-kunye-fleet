// End-to-end check that the live database captures a full load correctly, signing in as each
// profile type exactly like the app does (anon key + real logins, so the security rules are tested too).
//
// Run after seed.mjs:
//   SUPABASE_URL=... SUPABASE_ANON_KEY=... DEMO_PASSWORD=... TEST_OTP=123456 node scripts/e2e-check.mjs
// Optional: ADMIN_EMAIL, ADMIN_PASSWORD (defaults to DEMO_PASSWORD), DRIVER_PHONES (same as seed.mjs).
// TEST_OTP: only once SMS codes are on, the fixed code set for the test driver numbers in Supabase.
// Without it, drivers sign in with their cell number and DEMO_PASSWORD.
//
// It creates one load marked "Automated go-live check" and walks it from booking to approval.
// It cancels nothing and deletes nothing, so you can open the load in the app afterwards.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY;
const password = process.env.DEMO_PASSWORD;
const otp = process.env.TEST_OTP;
if (!url || !anon || !password) {
  console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY and DEMO_PASSWORD first (TEST_OTP only once SMS codes are on).');
  process.exit(1);
}
const adminEmail = process.env.ADMIN_EMAIL;
if (!adminEmail) { console.error('Set ADMIN_EMAIL to the admin login first.'); process.exit(1); }
const adminPassword = process.env.ADMIN_PASSWORD || password;
function toE164(raw) {
  let s = String(raw ?? '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (!s.startsWith('+')) s = s.startsWith('27') ? `+${s}` : `+27${s.replace(/^0/, '')}`;
  if (s.startsWith('+270')) s = `+27${s.slice(4)}`;
  return s;
}
const [phone1, phone2] = (process.env.DRIVER_PHONES || '+27999000001,+27999000002').split(',').map(toE164);
if (!phone1 || !phone2) {
  console.error('DRIVER_PHONES needs two numbers, separated by a comma.');
  process.exit(1);
}

let passed = 0, failed = 0;
function ok(cond, label, extra = '') {
  if (cond) { passed++; console.log(`  PASS  ${label}`); }
  else { failed++; console.log(`  FAIL  ${label}${extra ? `: ${extra}` : ''}`); }
  return cond;
}
async function must(p, label) {
  const { data, error } = await p;
  if (error) { ok(false, label, error.message); throw new Error(`Stopped at: ${label}`); }
  ok(true, label);
  return data;
}

// An update blocked by the security rules changes 0 rows without an error, so check the row count.
async function mustUpdate(q, label) {
  const rows = await must(q.select('id'), label);
  if (rows.length !== 1) { ok(false, `${label} (row actually changed)`, `${rows.length} rows`); throw new Error(`Stopped at: ${label}`); }
  return rows;
}

function client() { return createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } }); }
async function emailLogin(email, pw, label) {
  const c = client();
  await must(c.auth.signInWithPassword({ email, password: pw }), `${label} signs in with email`);
  return c;
}
async function phoneLogin(phone, label) {
  const c = client();
  if (!otp) {
    await must(c.auth.signInWithPassword({ email: `${phone.slice(1)}@drivers.tsnkunye.co.za`, password }), `${label} signs in with cell number and password`);
    return c;
  }
  await must(c.auth.signInWithOtp({ phone, options: { shouldCreateUser: false } }), `${label} requests an SMS code`);
  await must(c.auth.verifyOtp({ phone, token: otp, type: 'sms' }), `${label} signs in with the code`);
  return c;
}
async function me(c) {
  const { data: { user } } = await c.auth.getUser();
  const { data } = await c.from('profiles').select('*').eq('id', user.id).single();
  return data;
}

try {
  console.log('\n1. Logins for every profile type');
  const admin = await emailLogin(adminEmail, adminPassword, 'Admin');
  const dispatch = await emailLogin('dispatch@tsnfleet.demo', password, 'Control room');
  const cust = await emailLogin('client@tsnfleet.demo', password, 'Client');
  const driver = await phoneLogin(phone1, 'Driver 1');
  const driver2 = await phoneLogin(phone2, 'Driver 2');
  const [pa, pd, pc, pr, pr2] = await Promise.all([admin, dispatch, cust, driver, driver2].map(me));
  ok(pa?.role === 'admin', 'Admin profile has role admin');
  ok(pd?.role === 'dispatcher' && pd.company_id, 'Control room profile is linked to a transporter');
  ok(pc?.role === 'client' && pc.company_id, 'Client profile is linked to a client company');
  ok(pr?.role === 'driver' && pr.company_id === pd.company_id, 'Driver 1 belongs to the same transporter');
  ok(pr2?.role === 'driver', 'Driver 2 has role driver');

  // Consent screen, as the app does on first sign-in.
  for (const [c, p] of [[admin, pa], [dispatch, pd], [cust, pc], [driver, pr], [driver2, pr2]]) {
    if (!p.popia_consent_at) await c.from('profiles').update({ popia_consent_at: new Date().toISOString() }).eq('id', p.id);
  }
  ok(!!(await me(driver)).popia_consent_at, 'Privacy consent is saved on the driver profile');

  console.log('\n2. Client books a load');
  const [load] = await must(cust.from('loads').insert({
    transporter_id: pd.company_id, client_id: pc.company_id, status: 'requested',
    goods: 'Automated go-live check', weight_t: 1, po_number: `CHECK-${Date.now()}`,
    pickup_name: 'Kya Sand, Johannesburg', pickup_lat: -26.0306, pickup_lng: 27.9608,
    drop_name: 'Pinetown, Durban', drop_lat: -29.8167, drop_lng: 30.8667,
    pickup_at: new Date(Date.now() + 3600e3).toISOString(),
    notes: 'Automated go-live check, safe to ignore'
  }).select(), 'Client creates a booking');
  ok(load.ref?.startsWith('TK-'), 'Load gets a reference number', load.ref);
  const { error: otherClientErr } = await cust.from('loads').insert({
    transporter_id: pd.company_id, client_id: pd.company_id, pickup_name: 'x', pickup_lat: 0, pickup_lng: 0, drop_name: 'y', drop_lat: 0, drop_lng: 0
  });
  ok(!!otherClientErr, 'Client cannot book a load in another company\'s name');

  console.log('\n3. Control room assigns it');
  const seen = await must(dispatch.from('loads').select('id').eq('id', load.id), 'Control room can see the booking');
  ok(seen.length === 1, 'Booking shows in the control room list');
  const trucks = await must(dispatch.from('trucks').select('id, reg').limit(1), 'Control room can list its trucks');
  await mustUpdate(dispatch.from('loads').update({ driver_id: pr.id, truck_id: trucks[0]?.id ?? null, status: 'assigned' }).eq('id', load.id), 'Control room assigns driver and truck');
  await must(dispatch.from('load_events').insert({ load_id: load.id, type: 'assigned' }), 'Assignment event recorded');

  console.log('\n4. Driver runs the job');
  const [shift] = await must(driver.from('shifts').insert({ driver_id: pr.id, truck_id: trucks[0]?.id ?? null, start_lat: -26.03, start_lng: 27.96 }).select(), 'Driver clocks in');
  await must(driver.from('vehicle_checks').insert({ driver_id: pr.id, truck_id: trucks[0]?.id ?? null, shift_id: shift.id, items: { tyres: 'ok', lights: 'ok' }, photos: [], faults: 0 }), 'Vehicle check saved');
  await must(driver.from('driver_locations').upsert({ driver_id: pr.id, lat: -26.03, lng: 27.96, updated_at: new Date().toISOString() }), 'Live location saved');
  const mine = await must(driver.from('loads').select('id, status').eq('id', load.id), 'Driver sees the assigned job');
  ok(mine[0]?.status === 'assigned', 'Job shows as assigned to the driver');
  for (const [type, status] of [['arrived_pickup', 'at_pickup'], ['departed_pickup', 'in_transit'], ['arrived_drop', 'at_drop']]) {
    await must(driver.from('load_events').insert({ load_id: load.id, type, lat: -29.81, lng: 30.86 }), `Event ${type} recorded`);
    await mustUpdate(driver.from('loads').update({ status }).eq('id', load.id), `Status moves to ${status}`);
  }
  await must(driver.from('issues').insert({ driver_id: pr.id, load_id: load.id, kind: 'Delay', note: 'Automated check: queue at gate' }), 'Driver reports an issue');

  // 1x1 PNG as the POD photo, uploaded to the driver's own folder like the app does.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const path = `${pr.id}/pod-check-${Date.now()}.png`;
  await must(driver.storage.from('photos').upload(path, png, { contentType: 'image/png' }), 'POD photo uploads to storage');
  const { error: wrongFolder } = await driver.storage.from('photos').upload(`${pd.id}/sneaky-${Date.now()}.png`, png, { contentType: 'image/png' });
  ok(!!wrongFolder, 'Driver cannot upload into someone else\'s photo folder');
  const [pod] = await must(driver.from('pods').insert({ load_id: load.id, driver_id: pr.id, receiver_name: 'Gate Clerk', seal_no: 'S-1', photos: [path] }).select(), 'POD saved');
  await must(driver.from('load_events').insert({ load_id: load.id, type: 'delivered' }), 'Delivered event recorded');
  await mustUpdate(driver.from('loads').update({ status: 'delivered' }).eq('id', load.id), 'Status moves to delivered');

  console.log('\n5. AI POD check');
  const { data: ai, error: aiErr } = await driver.functions.invoke('pod-check', { body: { pod_id: pod.id } });
  ok(!aiErr, 'pod-check function answers', aiErr?.message);
  const { data: podAfter } = await driver.from('pods').select('ai_status').eq('id', pod.id).single();
  ok(podAfter && podAfter.ai_status !== 'pending', 'AI result written to the POD', podAfter?.ai_status);
  if (ai) console.log('        AI said:', JSON.stringify(ai).slice(0, 200));

  console.log('\n6. Client approves');
  const podSeen = await must(cust.from('pods').select('id').eq('load_id', load.id), 'Client can see the POD');
  ok(podSeen.length === 1, 'POD visible to the client');
  await mustUpdate(cust.from('pods').update({ client_decision: 'approved', decided_at: new Date().toISOString() }).eq('id', pod.id), 'Client approves the POD');
  await mustUpdate(cust.from('loads').update({ status: 'approved' }).eq('id', load.id), 'Load status moves to approved');

  console.log('\n7. Everything landed in the database');
  const final = await must(admin.from('loads').select('status, driver_id, truck_id').eq('id', load.id).single(), 'Admin reads the load');
  ok(final.status === 'approved' && final.driver_id === pr.id, 'Final status approved, driver recorded');
  const events = await must(admin.from('load_events').select('type').eq('load_id', load.id), 'Admin reads the timeline');
  ok(events.length === 5, 'All 5 timeline events captured', `${events.length} found`);
  const podFinal = await must(admin.from('pods').select('client_decision, photos').eq('id', pod.id).single(), 'Admin reads the POD');
  ok(podFinal.client_decision === 'approved' && podFinal.photos.length === 1, 'POD decision and photo captured');
  const issues = await must(dispatch.from('issues').select('id').eq('load_id', load.id), 'Control room reads driver issues');
  ok(issues.length === 1, 'Driver issue visible to the control room');
  await driver.from('shifts').update({ ended_at: new Date().toISOString() }).eq('id', shift.id);
  ok(true, 'Driver clocks out');
  console.log(`\nLoad ${load.ref} walked from booking to approval.`);
} catch (e) {
  failed++;
  console.log(`\n  FAIL  ${e.message}`);
}
console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
