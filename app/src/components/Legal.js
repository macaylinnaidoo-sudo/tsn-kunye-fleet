import { Linking, Pressable, Text, View } from 'react-native';
import { C, FONT } from '../lib';
import { Btn, Card, Eyebrow, H, L } from '../ui';

// Bump TERMS_VERSION (and platform_settings.terms_version in the database) whenever these texts change
// in a way people must accept again. register_company() refuses an older version.
export const TERMS_VERSION = '2026-12-11';
export const LEGAL_CONTACT = 'privacy@tsnkunye.co.za';
const COMPANY = 'TSN Kunye (Pty) Ltd';

const TERMS = [
  ['Who we are', `TSN Kunye Fleet ("the app") is run by ${COMPANY} ("TSN Kunye", "we"). These terms are an agreement between us and the business that registers an account ("you"). The person who registers confirms that they may act for that business.`],
  ['What the app does', 'The app helps transporters run loads (bookings, drivers, trucks, live tracking, proof of delivery, documents, costs and billing) and lets clients book loads and approve deliveries. TSN Kunye provides the software only. We are not a carrier, broker or party to any transport agreement between a transporter and its client, and we are not responsible for goods, vehicles, drivers, payment for loads or disputes between them.'],
  ['Who may register', 'Businesses that move or ship goods in South Africa and neighbouring countries. We check every new account and may ask for proof of registration (CIPC number) before approving it. We may refuse or close an account that gives false details or breaks these terms.'],
  ['Your logins', 'Keep passwords private and use one login per person. You are responsible for what is done with your company\'s logins, including the drivers you add. Tell us at once if you think a login has been misused.'],
  ['Trial, fees and payment', 'Transporters get a free trial of 3 months from approval with all modules on. After the trial you choose a paid plan or the Free version (up to 5 trucks, no add-ons). Prices are in rand, excluding VAT, as shown under Billing. Invoices are issued on the 1st and due on the 7th, paid by EFT with your account reference. If an invoice is unpaid we warn you, then restrict new loads from day 8 and suspend the account from day 15 until it is paid. Clients that only book loads with transporters do not pay.'],
  ['Your data', 'The data you put in (loads, customers, drivers, trucks, photos, documents) belongs to your business. You give us the right to store and process it only to run the app for you, as described in the Privacy policy. You can export your loads at any time. You confirm you may share the personal information you enter, such as drivers\' and customers\' details, and that you have told those people how it is used.'],
  ['AI checks', 'Some features use artificial intelligence (Anthropic\'s Claude) to read delivery notes and documents and to answer help questions. AI can make mistakes. Results are a guide only: you remain responsible for checking PODs, licences, roadworthy and other documents, and for your own decisions.'],
  ['Fair use', 'Do not use the app for anything unlawful, to move illegal goods, to create false loads or PODs, to harass anyone, to test or break its security, to copy or resell it, or to access other companies\' data. We set daily limits on AI checks and sign-ups to keep the service fair, and may suspend an account that misuses it.'],
  ['Availability and changes', 'We work to keep the app available and your data safe, but it is provided as it is, without a promise that it will always be available or free of errors. We may improve or change features. We will give at least 30 days\' notice of price increases or material changes to these terms.'],
  ['Liability', 'To the extent the law allows, TSN Kunye is not liable for indirect or consequential loss, lost profit, or loss caused by drivers, transporters, clients, networks, or third-party services. Our total liability to you is limited to the fees you paid us in the 3 months before the claim.'],
  ['Ending the agreement', 'You may close your account at any time by asking us. We may close it on 30 days\' notice, or at once for non-payment after suspension or serious breach. After closing we keep records only as the Privacy policy says, and can give you an export first.'],
  ['Law', 'South African law applies, and the courts of South Africa have jurisdiction.'],
];

const PRIVACY = [
  ['Who is responsible', `${COMPANY} is the responsible party under the Protection of Personal Information Act, 2013 (POPIA) for the details of people who register and use the app. For the information a transporter or client enters about its own drivers, staff and customers, that business is the responsible party and TSN Kunye processes it on its behalf as an operator.`],
  ['What we collect', '• Account details: name, email, cell number, company name and registration details, password (stored encrypted).\n• Driver details entered by the transporter: name, cell number, licence and PrDP details and photos, ID number if supplied.\n• Location of drivers, only while they are clocked in or on a job, and the GPS points of job events (arrived, left, delivered).\n• Photos of vehicle checks, delivery notes, seals and goods, and voice notes drivers record.\n• Loads, customers, rates, costs, invoices and payments.\n• Technical data needed to keep you signed in and secure.'],
  ['Why we use it', 'To run the app: book and track loads, prove delivery, check documents, calculate costs, bill subscribers and give support. To keep it secure and stop misuse. We do not sell personal information, and we do not use it for advertising.'],
  ['Who can see it', 'Each company sees its own data. The client on a load sees that load\'s progress, driver name, truck, live position while the load is under way, and the POD. Transporters never see other transporters\' data, and clients never see transporters\' rate cards. TSN Kunye staff see data only to support and run the service.'],
  ['Service providers and other countries', 'Supabase (database, logins and file storage, servers in Ireland, EU). Anthropic (AI reading of PODs and documents, and the help chat, USA). OpenStreetMap services (address search and road distance: only the address text and map points are sent). Xero (subscriber invoices). Our website host in South Africa. Information sent outside South Africa goes only to providers bound by data protection laws or agreements that give protection similar to POPIA (section 72).'],
  ['How long we keep it', 'Load, POD and billing records: while the account is open and for 5 years after, as tax law requires. Driver location: the latest position, plus the points recorded on each job. Documents: until replaced or the account closes.'],
  ['Security', 'Data is encrypted in transit and at rest, each company is kept apart by database rules, private photos and documents open only through short-lived links, and access is limited by role. If personal information is accessed without permission, we tell you and the Information Regulator as POPIA section 22 requires.'],
  ['Your rights', `You may ask what information we hold about you, ask us to correct or delete it, or object to its use, by emailing ${LEGAL_CONTACT}. Drivers can also ask their transporter. If you are not happy with our answer you may complain to the Information Regulator: POPIAComplaints@inforegulator.org.za, inforegulator.org.za.`],
  ['Changes', 'We will tell you in the app before material changes to this policy take effect.'],
];

export function LegalPage({ which, onBack }) {
  const terms = which === 'terms';
  const parts = terms ? TERMS : PRIVACY;
  return (
    <>
      <Eyebrow text={terms ? 'TERMS OF USE' : 'PRIVACY POLICY · POPIA'} />
      <H>{terms ? 'Terms of use' : 'Privacy policy'}</H>
      <L>{`Version ${TERMS_VERSION}. Questions: ${LEGAL_CONTACT}`}</L>
      <Card style={{ gap: 14 }}>
        {parts.map(([h, body]) => (
          <View key={h} style={{ gap: 4 }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: C.ink, fontFamily: FONT }}>{h}</Text>
            <Text style={{ fontSize: 15, lineHeight: 22, color: C.ink, fontFamily: FONT }}>{body}</Text>
          </View>
        ))}
      </Card>
      {onBack ? <Btn title="Back" kind="secondary" onPress={onBack} /> : null}
    </>
  );
}

// Inline links that open the full text in a new tab on the website.
export function LegalLink({ which, children }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`https://fleet.tsnkunye.co.za/${which === 'privacy' ? 'privacy.html' : which}`)} hitSlop={6}>
      <Text style={{ color: C.redInk, fontWeight: '600', textDecorationLine: 'underline', fontFamily: FONT }}>{children}</Text>
    </Pressable>
  );
}

// '/terms' and '/privacy' open the texts without signing in (the server sends every path to the app).
export function legalPath() {
  if (typeof window === 'undefined' || !window.location) return null;
  const p = window.location.pathname.replace(/\/+$/, '');
  // The store-facing static public/privacy.html wins when it is on the server; until then the app shows its own copy.
  return p === '/terms' ? 'terms' : (p === '/privacy' || p === '/privacy.html') ? 'privacy' : null;
}
