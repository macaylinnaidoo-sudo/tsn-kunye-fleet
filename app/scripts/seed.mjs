// Creates demo companies, users, trucks and one load for the POC.
// Run once after the database migration:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... DEMO_PASSWORD=... ADMIN_EMAIL=you@company node scripts/seed.mjs
// Creates your admin login plus demo users. Add real users later from the Admin screen in the app.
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

const adminEmail = process.env.ADMIN_EMAIL || 'tristan@tsnkunye.co.za';
const people = [
  { email: adminEmail, full_name: 'Tristan', role: 'admin', company_id: null },
  { email: 'dispatch@tsnfleet.demo', full_name: 'Control Room', role: 'dispatcher', company_id: transporter.id },
  { email: 'sipho@tsnfleet.demo', full_name: 'Sipho M.', role: 'driver', company_id: transporter.id },
  { email: 'thabo@tsnfleet.demo', full_name: 'Thabo N.', role: 'driver', company_id: transporter.id },
  { email: 'client@tsnfleet.demo', full_name: 'Client Desk', role: 'client', company_id: client.id }
];

const ids = {};
for (const p of people) {
  const { data, error } = await db.auth.admin.createUser({
    email: p.email, password, email_confirm: true, user_metadata: { full_name: p.full_name }
  });
  if (error) throw error;
  ids[p.email] = data.user.id;
  await must(db.from('profiles').update({ full_name: p.full_name, role: p.role, company_id: p.company_id }).eq('id', data.user.id));
  console.log('User', p.email, p.role);
}

const trucks = await must(db.from('trucks').insert([
  { company_id: transporter.id, reg: 'GP 42 KL', kind: 'Tri-axle flatbed' },
  { company_id: transporter.id, reg: 'GP 55 HS', kind: 'Tri-axle flatbed' }
]).select());

await must(db.from('loads').insert({
  transporter_id: transporter.id,
  client_id: client.id,
  driver_id: ids['sipho@tsnfleet.demo'],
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

console.log('Done. Log in with any demo email and the DEMO_PASSWORD you chose.');
