// Printable tax invoice for a client (Save as PDF from the print window), with the POD photos at the end.
// SA tax invoice basics: the words "Tax invoice", seller and buyer names, addresses and VAT numbers, a serial number,
// the date, a description of the service, and the amounts with VAT shown.
import { page } from './report';
import { supabase, logoUrl } from './lib';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const randc = (n) => `R ${Number(n ?? 0).toLocaleString('en-ZA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

// POD photos of the loads on an invoice, as short-lived links for the printable page.
export async function podPhotos(inv) {
  const ids = [...new Set((inv.lines ?? []).map((l) => l.load_id).filter(Boolean))];
  if (!ids.length) return [];
  const { data } = await supabase.from('pods').select('load_id, receiver_name, photos, created_at, loads(ref)').in('load_id', ids);
  const out = [];
  for (const p of data ?? []) {
    for (const ph of (p.photos ?? []).slice(0, 3)) {
      const { data: s } = await supabase.storage.from('photos').createSignedUrl(ph.path, 60 * 60);
      if (s?.signedUrl) out.push({ url: s.signedUrl, ref: p.loads?.ref, receiver: p.receiver_name, at: p.created_at });
    }
  }
  return out;
}

export function invoiceHtml(inv, { brand, photos = [] } = {}) {
  const logo = brand?.logo ? logoUrl(brand.logo) : null;
  const owed = Number(inv.total) - Number(inv.amount_paid);
  const status = inv.status === 'voided' ? 'VOIDED' : inv.status === 'paid' ? 'PAID' : '';
  const body = `<style>td.n, th.n { white-space: nowrap; }</style>
  <header>
    <div>${logo ? `<img src="${esc(logo)}" alt="" style="max-height:48px;max-width:180px;display:block;margin-bottom:6px">` : ''}
      <h1>${esc(inv.from_name)}</h1>
      <div class="muted">${esc(inv.from_address ?? '').replace(/\n/g, '<br>')}${inv.from_vat ? `<br>VAT no. ${esc(inv.from_vat)}` : ''}</div></div>
    <div style="text-align:right"><h1>${inv.from_vat ? 'Tax invoice' : 'Invoice'}</h1>
      <div><b>${esc(inv.number)}</b>${status ? ` · <b class="bad">${status}</b>` : ''}</div>
      <div class="muted">Date ${esc(day(inv.issue_date))}<br>Due ${esc(day(inv.due_date))}</div></div>
  </header>
  <h2>Bill to</h2>
  <div><b>${esc(inv.bill_to_name)}</b>${inv.bill_to_address ? `<br>${esc(inv.bill_to_address).replace(/\n/g, '<br>')}` : ''}${inv.bill_to_vat ? `<br>VAT no. ${esc(inv.bill_to_vat)}` : ''}</div>
  <h2>Details</h2>
  <table><thead><tr><th>Description</th><th class="n">Qty</th><th class="n">Rate</th><th class="n">Amount</th></tr></thead><tbody>
  ${(inv.lines ?? []).map((l) => `<tr><td>${esc(l.description)}</td><td class="n">${esc(l.quantity)}</td><td class="n">${randc(l.unit_amount)}</td><td class="n">${randc(l.amount)}</td></tr>`).join('')}
  <tr><td colspan="3" class="n">Subtotal (excl. VAT)</td><td class="n">${randc(inv.subtotal)}</td></tr>
  <tr><td colspan="3" class="n">VAT</td><td class="n">${randc(inv.vat)}</td></tr>
  <tr><td colspan="3" class="n"><b>Total</b></td><td class="n"><b>${randc(inv.total)}</b></td></tr>
  ${Number(inv.amount_paid) > 0 ? `<tr><td colspan="3" class="n">Paid</td><td class="n">${randc(inv.amount_paid)}</td></tr>
  <tr><td colspan="3" class="n"><b>Still owed</b></td><td class="n"><b>${randc(owed)}</b></td></tr>` : ''}
  </tbody></table>
  ${inv.note ? `<p>${esc(inv.note)}</p>` : ''}
  ${inv.bank_details && inv.status === 'open' ? `<h2>How to pay</h2><div>${esc(inv.bank_details).replace(/\n/g, '<br>')}<br>Use <b>${esc(inv.number)}</b> as the payment reference.</div>` : ''}
  ${inv.footer ? `<p class="muted">${esc(inv.footer)}</p>` : ''}
  ${photos.length ? `<h2 style="page-break-before:always">Proof of delivery</h2>
  <div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px">${photos.map((p) => `<figure style="margin:0"><img src="${esc(p.url)}" style="width:100%;border-radius:8px;border:1px solid #e5e5ea"><figcaption class="muted">Load ${esc(p.ref)}${p.receiver ? `, signed by ${esc(p.receiver)}` : ''}</figcaption></figure>`).join('')}</div>` : ''}`;
  return page(`Invoice ${inv.number}`, body, brand ? { color: brand.color } : null);
}
