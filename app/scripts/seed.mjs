// Creates demo companies, users, trucks and one load for the POC.
// Run once after the database migration:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... ADMIN_EMAIL=you@company node scripts/seed.mjs
// Creates your master admin login plus one test login per profile type:
//   control room and client sign in with email + DEMO_PASSWORD,
//   drivers sign in with their cell number + DEMO_PASSWORD (or an SMS code once SMS is switched on).
// DRIVER_PHONES (optional, comma separated) sets the two test drivers' numbers. The defaults
// (+27999000001 and +27999000002) are not real numbers: add them in Supabase under
// Authentication, Sign In / Providers, Phone, "Test phone numbers and OTPs" so they sign in with a fixed code.
// Add real users later from the Admin screen in the app.
import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.DEMO_PASSWORD;
if (!url || !key || !password) {
  console.error('Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and DEMO_PASSWORD first.');
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false } });

async function must(p) {
  const { data, error } = await p;
  if (error) throw error;
  return data;
}

const [transporter] = await must(db.from('companies').insert({ name: 'Pilot Transporter', kind: 'transporter' }).select());
const [client] = await must(db.from('companies').insert({ name: 'Pilot Client', kind: 'client' }).select());

const adminEmail = process.env.ADMIN_EMAIL;
if (!adminEmail) { console.error('Set ADMIN_EMAIL to the admin login first.'); process.exit(1); }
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
const people = [
  { key: 'admin', email: adminEmail, full_name: 'Tristan', role: 'admin', company_id: null },
  { key: 'dispatch', email: 'dispatch@tsnfleet.demo', full_name: 'Control Room', role: 'dispatcher', company_id: transporter.id },
  { key: 'sipho', phone: phone1, full_name: 'Sipho M. (test driver)', role: 'driver', company_id: transporter.id },
  { key: 'thabo', phone: phone2, full_name: 'Thabo N. (test driver)', role: 'driver', company_id: transporter.id },
  { key: 'client', email: 'client@tsnfleet.demo', full_name: 'Client Desk', role: 'client', company_id: client.id }
];

const ids = {};
for (const p of people) {
  // Drivers: cell number + DEMO_PASSWORD (the app's default, free driver login), with the phone also on the
  // account so SMS codes work later without changes.
  const login = p.email
    ? { email: p.email, password, email_confirm: true }
    : { phone: p.phone, phone_confirm: true, email: `${p.phone.slice(1)}@drivers.tsnkunye.co.za`, email_confirm: true, password };
  const { data, error } = await db.auth.admin.createUser({ ...login, user_metadata: { full_name: p.full_name } });
  if (error) throw error;
  ids[p.key] = data.user.id;
  await must(db.from('profiles').update({ full_name: p.full_name, role: p.role, company_id: p.company_id, phone: p.phone ?? null }).eq('id', data.user.id));
  console.log('User', p.email ?? p.phone, p.role);
}

const trucks = await must(db.from('trucks').insert([
  { company_id: transporter.id, reg: 'GP 42 KL', kind: 'Tri-axle flatbed' },
  { company_id: transporter.id, reg: 'GP 55 HS', kind: 'Tri-axle flatbed' }
]).select());

await must(db.from('loads').insert({
  transporter_id: transporter.id,
  client_id: client.id,
  driver_id: ids.sipho,
  truck_id: trucks[0].id,
  status: 'assigned',
  goods: 'Steel coils',
  weight_t: 28,
  po_number: 'PO-55120',
  pickup_name: 'Kya Sand, Johannesburg',
  pickup_lat: -26.0306, pickup_lng: 27.9608,
  drop_name: 'Pinetown, Durban',
  drop_lat: -29.8167, drop_lng: 30.8667,
  pickup_at: new Date(Date.now() + 2 * 3600e3).toISOString()
}));

console.log('Done. Email logins use the DEMO_PASSWORD you chose; test drivers sign in with their number and the test OTP.');
