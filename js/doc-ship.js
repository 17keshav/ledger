"use strict";
/* ---------- Where an invoice shipped ----------
   Invoices, sales receipts and customer credit notes keep the ship to address they were saved with: e.ship {street, line2, city,
   state, zip, country, own?}. It is the customer's address on that day (ship to, else bill to), or one typed for that invoice
   (own). Changing the customer's address later leaves it alone. Documents from before this was kept have no e.ship and use the
   customer's address now. The form's D.ship is null for "the customer's address"; D.shipEd while another one is being typed. */
const shipDocSide = e => !!(e.sr || (e.inv && e.inv.kind === "ar") || (e.cn && e.cn.kind === "ar"));
const shipParty = e => { const l = e.lines.find(k => k.p && subOf(k.a) === "ar") || e.lines.find(k => k.p); return l ? partyById(l.p) || null : null; };
const shipOfParty = p => { const a = p && (p.ship || p.bill); return addrEmpty(a) ? null : Object.fromEntries(ADDR_F.map(([k]) => [k, String(a[k] || "").trim()]).filter(([, v]) => v)); };
const shipText = a => addrLines(a).join(", ");
// The address a document shipped to, on one line. A credit note or reversal follows the invoice it undoes (src).
const shipOfDoc = (e, cust, src) => shipText((src && src.ship) || e.ship || shipOfParty(cust === undefined ? shipParty(e) : cust));
// The lines printed under Ship to: only when it isn't the bill to address.
function docShipLines(e, p){
  if (!e.ship) return partyShipLines(p);
  return p && shipText(e.ship) === shipText(p.bill) ? [] : addrLines(e.ship);
}
// On saving: the address from the form, the one already kept, or the customer's today. An older document without one, still for
// the same customer, stays as it is, since today's address may not be where it went.
function shipStamp(entry, d, was){
  if (!shipDocSide(entry)) return;
  const p = shipParty(entry), same = !!was && shipParty(was) === p;
  if (d.ship && !addrEmpty(d.ship) && (d.ship.own || !was || same)){ entry.ship = {...d.ship}; return; }
  if (same && !was.ship) return;
  const a = shipOfParty(p); if (a) entry.ship = a;
}
// Documents made any other way (imports, recurring invoices, subscriptions): stamped the first time they are saved.
X.persist.push(() => {
  if (!books || books !== auditOf) return;
  for (const e of books.entries) if (!e.ship && !e.revOf && !auditKey.has(e.id) && shipDocSide(e)){ const a = shipOfParty(shipParty(e)); if (a) e.ship = a; }
});

/* The invoice form */
const docHasShip = D => D.kind === "ar" || D.kind === "sr";
// Other addresses this customer's documents shipped to, latest first.
function shipUsed(D){
  const now = shipText(shipOfParty(partyById(D.party))), out = new Map();
  for (const e of [...books.entries].reverse()){
    if (!e.ship || !e.ship.own || !shipDocSide(e) || (shipParty(e) || {}).id !== D.party) continue;
    const t = shipText(e.ship); if (t && t !== now && !out.has(t)) out.set(t, e.ship); if (out.size >= 20) break;
  }
  return out;
}
function docShipHtml(D){
  const p = partyById(D.party); if (!docHasShip(D) || !p) return "";
  const own = shipOfParty(p), now = D.ship || own, moved = D.ship && shipText(D.ship) !== shipText(own);
  if (!D.shipEd) return `<div class="wide doc-ship"><span class="lbl">Ship to</span><span>${now ? esc(shipText(now)) : `<span class="hint">No address on this customer yet</span>`}</span>
    <button class="btn mini-btn" data-act="doc-ship-edit">Use another address</button>${moved && own ? `<button class="btn mini-btn" data-act="doc-ship-cust">Use the customer’s address</button>` : ""}</div>`;
  const used = [...shipUsed(D).keys()];
  return `<div class="wide doc-ship"><span class="lbl">Ship to</span><span class="hint">For this ${D.kind === "sr" ? "sales receipt" : "invoice"} only. The customer’s own address stays as it is.</span>
      <button class="btn mini-btn" data-act="doc-ship-cust">Use the customer’s address</button></div>
    ${used.length ? `<label class="wide">Used before<select data-dship-used><option value="">Choose an address</option>${used.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select></label>` : ""}
    ${addrFields(k => `data-dship="${k}"`, D.ship || {}, true)}`;
}
const docShipMsg = D => { const m = docHasShip(D) && D.shipEd && addrMissing(D.ship || {}); return m ? `Fill in the ship to address: the ${m} ${m.includes(" and ") ? "are" : "is"} missing. Or choose Use the customer’s address.` : ""; };
X.act["doc-ship-edit"] = () => { const D = ui.doc; if (!D) return; D.shipEd = true; D.ship = {own:true}; render(); const i = document.querySelector('[data-dship="street"]'); if (i) i.focus(); };
X.act["doc-ship-cust"] = () => { const D = ui.doc; if (!D) return; D.shipEd = false; D.ship = null; render(); };
X.input.push(t => { if (!t.dataset.dship || !ui.doc) return false; (ui.doc.ship ||= {own:true})[t.dataset.dship] = t.value; docRefresh(); return true; });
X.change.push(t => {
  const D = ui.doc; if (!D) return false;
  // Redrawn only when picking a whole address; leaving a box updates the tax in place, so the next press isn't lost.
  if (t.hasAttribute("data-dship-used")){ const a = shipUsed(D).get(t.value); if (a){ D.ship = {...a}; render(); } return true; }
  if (!t.dataset.dship) return false;
  (D.ship ||= {own:true})[t.dataset.dship] = t.value.trim();
  document.querySelectorAll("#doc-form tr[data-di]").forEach(tr => { const r = D.lines[+tr.dataset.di], s = tr.querySelector('[data-dl="tax"]'); if (r && s) s.innerHTML = taxOptions(lineTaxId(D, r)); });
  docRefresh(); return true;
});

/* ---------- Ship to on quotes and sales orders ----------
   Orders of kind "qt" and "so" keep o.ship like documents do: the customer's address when saved, or one typed for that order (own).
   The invoice made from a sales order starts with it (soConvert), and packing slips, drop-ship purchase orders (their PDF, preview and
   the vendor portal) and the quote or order PDF use it. Older orders without one use the customer's address now. The order form's
   f.ship is null for "the customer's address"; f.shipEd while another one is being typed. */
const ordHasShip = o => !!o && (o.kind === "qt" || o.kind === "so");
const ordShipTo = o => (o && o.ship) || shipOfParty(o && partyById(o.party));
// The name and address goods for an order go to, for packing slips and drop-ship purchase orders.
function ordShipLines(o){
  const c = o && partyById(o.party); if (!c) return [];
  const a = o.ship || null;
  return [c.name, ...(a ? addrLines(a) : partyShipLines(c).length ? partyShipLines(c) : addrLines(c.bill))];
}
// The lines printed under Ship to on a quote or sales order: only when it isn't the bill to address.
function ordShipPrint(o, p){
  if (!o.ship) return partyShipLines(p);
  return p && shipText(o.ship) === shipText(p.bill) ? [] : addrLines(o.ship);
}
function ordShipStamp(rec, f, was){
  if (!ordHasShip(rec)) return;
  const same = !!was && was.party === rec.party;
  if (f.ship && !addrEmpty(f.ship) && (f.ship.own || same)){ rec.ship = {...f.ship}; return; }
  const a = shipOfParty(partyById(rec.party)); if (a) rec.ship = a; else delete rec.ship;
}
// Other addresses this customer's orders and documents shipped to, latest first.
function ordShipUsed(f){
  const now = shipText(shipOfParty(partyById(f.party))), out = new Map();
  for (const o of [...orders()].reverse()){ if (o.party !== f.party || !o.ship || !o.ship.own) continue; const t = shipText(o.ship); if (t && t !== now && !out.has(t)) out.set(t, o.ship); }
  for (const [t, a] of shipUsed({party:f.party})) if (!out.has(t)) out.set(t, a);
  return new Map([...out].slice(0, 20));
}
function ordShipHtml(f){
  const p = partyById(f.party); if (!ordHasShip(f) || !p) return "";
  const own = shipOfParty(p), now = f.ship || own, moved = f.ship && shipText(f.ship) !== shipText(own), what = f.kind === "qt" ? "quote" : "sales order";
  if (!f.shipEd) return `<div class="wide doc-ship" style="grid-column:1 / -1"><span class="lbl">Ship to</span><span>${now ? esc(shipText(now)) : `<span class="hint">No address on this customer yet</span>`}</span>
    <button class="btn mini-btn" data-act="ord-ship-edit">Use another address</button>${moved && own ? `<button class="btn mini-btn" data-act="ord-ship-cust">Use the customer’s address</button>` : ""}</div>`;
  const used = [...ordShipUsed(f).keys()];
  return `<div class="wide doc-ship" style="grid-column:1 / -1"><span class="lbl">Ship to</span><span class="hint">For this ${what} and the invoices made from it. The customer’s own address stays as it is.</span>
      <button class="btn mini-btn" data-act="ord-ship-cust">Use the customer’s address</button></div>
    ${used.length ? `<label class="wide">Used before<select data-oship-used><option value="">Choose an address</option>${used.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("")}</select></label>` : ""}
    ${addrFields(k => `data-oship="${k}"`, f.ship || {}, true)}`;
}
const ordShipMsg = f => { const m = ordHasShip(f) && f.shipEd && addrMissing(f.ship || {}); return m ? `Fill in the ship to address: the ${m} ${m.includes(" and ") ? "are" : "is"} missing. Or choose Use the customer’s address.` : ""; };
X.act["ord-ship-edit"] = () => { const f = ordState().form; if (!f) return; f.shipEd = true; f.ship = {own:true}; render(); const i = document.querySelector('[data-oship="street"]'); if (i) i.focus(); };
X.act["ord-ship-cust"] = () => { const f = ordState().form; if (!f) return; f.shipEd = false; f.ship = null; render(); };
X.input.push(t => { const f = ordState().form; if (!t.dataset.oship || !f) return false; (f.ship ||= {own:true})[t.dataset.oship] = t.value; return true; });
X.change.push(t => {
  const f = ordState().form; if (!f) return false;
  if (t.dataset.of === "party"){ f.ship = null; f.shipEd = false; return false; }
  if (t.hasAttribute("data-oship-used")){ const a = ordShipUsed(f).get(t.value); if (a){ f.ship = {...a, own:true}; render(); } return true; }
  if (!t.dataset.oship) return false;
  (f.ship ||= {own:true})[t.dataset.oship] = t.value.trim(); return true;
});
