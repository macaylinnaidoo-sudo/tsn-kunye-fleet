// Help chat: answers "how do I..." questions about the TSN Kunye Fleet app for the signed-in user.
// Secrets needed: ANTHROPIC_API_KEY (and optionally ASSISTANT_MODEL).
import { createClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk';

const anthropic = new Anthropic(); // reads ANTHROPIC_API_KEY

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const MAX_TURNS = 12;
const MAX_CHARS = 1500;

const GUIDE = `# TSN Kunye Fleet app: how it works
The app runs on the website fleet.tsnkunye.co.za and on iPhone as a home-screen web app (open the site in Safari, Share, Add to Home Screen).
There are four profiles. On the sign-in page you first pick your profile: Driver, Control room, Client or Admin.

## Signing in and your account
- New companies register with "New here? Register your company" on the sign-in page (transporter or client), confirm their email from the link we send, then press Register company. TSN Kunye checks every new company, usually within one working day; until then they cannot add trucks or book loads. Transporters get 3 months free from approval. Drivers do not register: their control room adds them under Fleet.
- Loads for your own customers (not on the app): after delivery, open the load, check the POD and press "Mark delivery complete".
- Control room, client and admin sign in with email and password. Drivers sign in with their cell number and password.
- "Show" next to a password box reveals what you typed. A Caps Lock warning shows if it is on.
- Forgot password (email logins): tap "Forgot password?" on the sign-in page, enter your email, and open the reset link in the email. The link works once and expires; ask for a new one if it says expired.
- Drivers who forget their password ask their control room or TSN Kunye admin to reset it. The admin gets a new temporary password to pass on.
- The Account button (top right) shows your login, profile and company, lets you change your password (at least 8 characters, a letter and a number, no spaces at the start or end), sign out, or sign out on all devices.

## Driver
- Home: "Clock in" to start a shift. Location sharing runs while clocked in and stops on "Clock out". Allow location for the app, or the control room cannot see you.
- Daily vehicle check ("Start check"): 8 items (tyres and wheel nuts, brakes and air pressure, lights and indicators, mirrors and windscreen, no oil fuel or air leaks, load straps and chains, fire extinguisher and triangles, licence disc operator card PrDP), each OK or Fault, plus 5 photos of the truck. Then "Submit check". A brakes fault is a stop item: do not drive until the workshop signs it off. Other faults go to the control room as an alert.
- Jobs: "Open job" shows pickup, drop-off and goods. "Navigate in Waze" opens directions. Arriving and leaving pickup and drop-off are recorded automatically from GPS, and waiting time is counted. Past the free time, extra waiting is recorded for billing. "Loaded, start trip" when loading is done.
- "Report an issue": pick Breakdown, Accident, Delay, Load damage, Road closure or Roadblock, add a note and photos, then "Send report". The control room sees it at once. In danger, use "Call 112" first.
- Proof of delivery ("Capture POD"): photo of the signed delivery note first, then load and seal photos, the name of the person who received it, and the seal number if there is one. "Submit POD". An AI check reads the delivery note and flags missing signatures, stamps, wrong quantities or seal numbers; the client decides.
- "Message or call control room" on Home opens a chat with your control room: type a message, 📷 sends a photo, 🎤 records a voice note, 📞 voice call, 🎥 video call. When the control room calls, the phone rings while the app is open: tap Answer or Decline.
- Bad signal: if sending fails, wait for signal and try again, or phone the control room.

## Control room (dispatcher at a transporter)
- Top tiles: loads booked today, trucks on the road, PODs awaiting the client, alerts.
- Tabs: Loads (open loads; tap one to see details, timeline and POD, and to assign a driver and truck, then "Update assignment"; "Cancel load" before pickup), Map (live driver positions; "Open map" for one driver), Alerts (driver issue reports and vehicle check faults with photos; "Open location", "Mark resolved"; plus the daily vehicle checks list), Customers (your own customers who are not on the app: add, edit, archive), New load (book a load for a platform client you already work with, or for one of your own customers, or add a new customer there: pick the customer, find pickup and drop-off addresses, goods, weight, PO number, pickup time, notes for the driver).
- Messages tab: chats with each of your drivers and each client you work with (a load together, or an onboarded customer). Everyone in your control room shares these chats. Send text, photos (📷) and voice notes (🎤); 📞 voice call and 🎥 video call. Incoming calls ring on every control room login that has the app open; the first to tap Answer takes it. Calls go phone to phone and are not recorded.
- New trucks, drivers and logins are added by the TSN Kunye admin for now.

## Client
- Tabs: "My loads" and "Book a truck".
- Booking: type the pickup and drop-off (suburb, street or business) and tap "Find address" for each, then goods, weight in tonnes, optional PO number, optional pickup time written like 2026-12-11 08:00, and notes for the driver (gate code, loading bay, PPE).
- Each load shows its status (Waiting for a driver, Driver assigned, At pickup, On the road, At drop-off, Delivered POD in, Approved, Disputed, Cancelled), a timeline, GPS waiting time, and after delivery the POD photos and the AI check.
- Messages tab: chat with the control room of each transporter you work with, send photos and voice notes, and make voice (📞) or video (🎥) calls. You cannot message drivers directly; the control room passes things on.
- After delivery: "Approve delivery", or write a note and tap "Dispute" if something is wrong (for example damage or shortage). "Cancel load" works while the load is still waiting for a driver; after that, ask the control room, who can cancel until the driver is on the way.

## Admin (TSN Kunye)
- Tabs: Operations (everything the control room sees, across all companies), Users, Companies and trucks.
- Companies and trucks: add a transporter or client company, then add trucks (registration) to a transporter.
- Users: "Add a user": pick the profile, full name, and the login (cell number for drivers, email for others), and the company. "Create login" shows a temporary password once: pass it on privately. "Reset password" makes a new temporary password.

## Privacy
Personal information is handled under POPIA. Each company only sees its own loads, drivers and photos.`;

function systemPrompt(p: { name: string; role: string; company: string }) {
  const roleName = { driver: 'Driver', dispatcher: 'Control room', client: 'Client', admin: 'Admin' }[p.role] ?? p.role;
  return `You are the help assistant inside the TSN Kunye Fleet app, a South African trucking app for booking loads, tracking trucks and proof of delivery.
You are talking to ${p.name || 'a user'}, signed in with the ${roleName} profile${p.company ? ` at ${p.company}` : ''}. Answer for that profile first.

How to answer:
- Short, plain English, friendly. Many readers are drivers on a phone: use two to five short sentences or a short numbered list of the exact buttons to tap, using the button names from the guide.
- Only describe features in the guide below. If the app cannot do something, say so plainly and suggest who can help: drivers ask their control room, control rooms and clients ask their TSN Kunye contact.
- You cannot see or change their loads, accounts or data. For a question about a specific load, tell them where to look in the app.
- Never ask for or repeat passwords. For a lost password, explain the reset steps.
- For emergencies, accidents or hijacking, tell them to call 112 (or 10111 for the police) first.
- Plain text only: the chat shows no formatting, so no markdown (no ** or #). Numbered lines like "1." are fine.
- No em dashes. Use the user's language if they write in Afrikaans, isiZulu or another language.

<guide>
${GUIDE}
</guide>`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }
    });
    const { data: { user } } = await userDb.auth.getUser();
    if (!user) return json({ error: 'Sign in first' }, 401);

    const { data: profile } = await userDb.from('profiles').select('full_name, role, companies!profiles_company_id_fkey(name)').eq('id', user.id).maybeSingle();
    if (!profile) return json({ error: 'No profile' }, 403);
    const { data: allowed } = await userDb.rpc('ai_take', { p_kind: 'chat' });
    if (!allowed) return json({ error: 'You have reached today\'s limit for the help chat. Try again tomorrow, or ask your TSN Kunye contact.' }, 429);

    const body = await req.json().catch(() => ({}));
    const raw: unknown[] = Array.isArray(body?.messages) ? body.messages.slice(-MAX_TURNS) : [];
    const messages: Anthropic.MessageParam[] = [];
    for (const m of raw) {
      const role = (m as { role?: string })?.role === 'assistant' ? 'assistant' : 'user';
      const content = String((m as { content?: unknown })?.content ?? '').slice(0, MAX_CHARS).trim();
      if (!content) continue;
      if (messages.length && messages[messages.length - 1].role === role) continue; // keep turns alternating
      if (!messages.length && role !== 'user') continue;
      messages.push({ role, content });
    }
    if (!messages.length || messages[messages.length - 1].role !== 'user') return json({ error: 'Ask a question' }, 400);

    const company = (profile.companies as { name?: string } | null)?.name ?? '';
    let out;
    try {
      out = await anthropic.messages.create({
        model: Deno.env.get('ASSISTANT_MODEL') ?? 'claude-haiku-5-5',
        max_tokens: 16000,
        output_config: { effort: 'low' },
        system: [{ type: 'text', text: systemPrompt({ name: profile.full_name ?? '', role: profile.role, company }) }],
        messages
      } as Anthropic.MessageCreateParamsNonStreaming);
    } catch (e) {
      const status = e instanceof Anthropic.RateLimitError ? 429 : 502;
      return json({ error: status === 429 ? 'The help chat is busy. Try again in a minute.' : 'The help chat is not available right now.' }, status);
    }

    if (out.stop_reason === 'refusal') return json({ reply: "Sorry, I can't help with that one. Ask your control room or TSN Kunye contact." });
    const reply = out.content.filter((c) => c.type === 'text').map((c) => (c as Anthropic.TextBlock).text).join('').trim();
    return json({ reply: reply || "Sorry, I didn't get that. Try asking another way." });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
