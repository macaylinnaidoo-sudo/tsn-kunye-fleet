// Help chat: answers "how do I..." questions about the TSN Kunye Fleet app for the signed-in user.
// Secrets needed: ANTHROPIC_API_KEY (and optionally ASSISTANT_MODEL).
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
- Jobs: "Open job" shows pickup, drop-off and goods. "Navigate in Waze" or "Navigate in Google Maps" opens directions. Arriving at pickup and drop-off is recorded automatically from GPS when location is on; otherwise tap "I've arrived at pickup" and "I've arrived at drop-off". Waiting time is counted, and past the free time extra waiting is recorded for billing. Tap "Loaded, start trip" when loading is done.
- "Report an issue": pick Breakdown, Accident, Delay, Load damage, Road closure or Roadblock, add a note and photos, then "Send report". The control room sees it at once. In danger, use "Call 112" first.
- Proof of delivery: at the drop-off tap "Delivered: take proof of delivery". Take the photo of the signed delivery note first (required), then load and seal photos if you can, type who received it ("Received by") and the seal number if there is one, then "Send proof of delivery". An automatic check reads the delivery note and flags missing signatures, stamps, wrong quantities or seal numbers; the client decides. Keep the paper copy for the office.
- "Message or call control room" on Home opens a chat with your control room: type a message, the camera button sends a photo, the microphone button records a voice note, the phone button starts a voice call and the video button a video call. When the control room calls, the phone rings while the app is open: tap Answer or Decline.
- Bad signal: if sending fails, wait for signal and try again, or phone the control room.

## Control room (dispatcher at a transporter)
- Top tiles: loads booked today, trucks on the road, deliveries waiting for client sign-off, alerts.
- Tabs on the bottom bar: Loads (open loads; tap one to see details, timeline, trip cost and proof of delivery; pick a driver and truck and tap "Assign driver", or "Save changes" to swap them; "Cancel load" before pickup), Messages (short name Chats on phones), Map (live driver positions), Alerts (driver issue reports with photos and voice notes, vehicle check faults, documents about to expire, and customers who finished their onboarding form; "Open location", "Mark resolved", "Got it"), New load, Customers and Fleet.
- Messages tab: chats with each of your drivers and each client you work with (a load together, or an onboarded customer). Everyone in your control room shares these chats. Send text, photos (camera button) and voice notes (microphone button); phone button voice call and video button video call. Incoming calls ring on every control room login that has the app open; the first to tap Answer takes it. Calls go phone to phone and are not recorded.
- New load: pick the customer (or "+ Add own customer"), find the pickup and drop-off addresses with "Find address" and drag the pin to the exact gate, then goods, weight, PO number, pickup time and notes for the driver. The price comes from your rate card, or type an "Agreed price". Tap "Create load".
- Customers: "Add a customer" and either fill in their details yourself, or choose "Send them a form to fill in": they get an email, fill in their company details, and get a free client account linked to you. You get an alert when they finish. "Send onboarding form" works for existing customers too.
- Fleet: Drivers ("Add a driver": full name and cell number, then "Create driver login" shows a temporary password once; send it to the driver privately), Trucks ("Add truck" with the registration), and Running costs. Open a driver or truck to upload their documents (licence, PrDP, ID; licence disc, registration certificate, operator card) with "Take photo" or "Choose a photo"; each one is checked automatically.
- Rates: under Account, Rates set your standard rate per km, minimum charge and per tonne, and special rates per client. Clients see one estimated price when they book you.

## Client
- Tabs: "My loads", "Messages" and "Book a truck".
- Booking: pick the transporter, type the pickup and drop-off (street and number, business or suburb) and tap "Find address" for each, pick the right result, and drag the pin to the exact gate if needed. Then goods, weight in tonnes, optional PO number, optional pickup time, and notes for the driver (gate code, loading bay, PPE). You see the estimated price before you tap "Book truck".
- Each load shows its status (Waiting for a driver, Driver assigned, At pickup, On the road, At drop-off, Delivered needs sign-off, Approved, Disputed, Cancelled), a timeline, waiting time, and after delivery the proof of delivery photos and the automatic check.
- Messages tab: chat with the control room of each transporter you work with, send photos and voice notes, and make voice (phone button) or video (video button) calls. You cannot message drivers directly; the control room passes things on.
- A transporter can also invite you by email with an onboarding form: open the link, check your company details, choose a password and tap "Finish and open my account".
- After delivery: "Approve delivery", or write what is wrong and tap "Dispute delivery" if something is wrong (for example damage or shortage). "Cancel load" works while the load is still waiting for a driver; after that, ask the control room, who can cancel until the driver is on the way.

## Company admin (a transporter's management, the "Admin" profile on the sign-in page)
- Sees everything in their own company only. Tabs: Figures, Control room, Reports and Team. "Billing" (top right) shows the plan and invoices.
- Figures: pick the period (This month, Last month, Last 3 months, This year). Tiles show profit, income, running costs, margin, loads, on time at pickup, waiting over free time and average POD sign-off. "Per truck", "Per client" and "Per driver" show loads, km, income, cost, profit, margin, cost per km and on-time % for each. "Month by month" and "Loads that lost money" are below.
- Costs per load come from diesel (official monthly price), each truck's fuel use and maintenance per km, driver pay, tolls and other costs. If a truck's fuel use or a driver's pay is not set, the company default is used and a note says so: set them under Control room, Fleet. Loads with no price count as cost only.
- Reports: spreadsheets (every load with its costs and profit, profit per truck, per client, per driver) open in Excel. "Open management report" and "Open client scorecard" open a page; tap "Save as PDF or print" and choose Save as PDF. The client scorecard is for sending to a client and never shows costs or profit.
- Control room: everything the control room has (loads, messages, map, alerts, new load, customers, fleet with driver and truck files).
- Team: "Add a person" for a Control room, Admin or Driver login (email for office staff, cell number for drivers); the temporary password shows once. "Manage" on a person: change their name, "Reset password", "Make admin" or "Make control room", and "Block login" when someone leaves (undo with "Unblock login").
- On-time means the truck reached pickup no later than 30 minutes after the booked time.

## TSN Kunye platform admin (TSN Kunye staff only, "TSN Kunye staff sign-in" on the sign-in page)
- Tabs: Ops (everything the control room sees, across all companies), Sign-ups (approve or turn down new companies), Billing, Users, Companies and Diesel.
- Companies and trucks: add a transporter or client company, then add trucks (registration) to a transporter.
- Companies: "Figures" on a transporter shows its profit and reports, like its company admin sees them.
- Users: "Make company admin" or "Make control room" switches an office login. "Add a user": pick the profile, full name, and the login (cell number for drivers, email for others), and the company. "Create login" shows a temporary password once: pass it on privately. "Reset password" makes a new temporary password.

## Privacy
Personal information is handled under POPIA. Each company only sees its own loads, drivers and photos.`;

function systemPrompt(p: { name: string; role: string; company: string }) {
  const roleName = { driver: 'Driver', dispatcher: 'Control room', manager: 'Company admin', client: 'Client', admin: 'TSN Kunye platform admin' }[p.role] ?? p.role;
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
