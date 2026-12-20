"use strict";
/* ---------- Stripe card payments (Integrations, Online stores, Stripe tab) ----------
   Customers pay invoices by card through Stripe (a Payment Link or invoice link in the customer portal, books.portal.pay).
   A browser-only app can't receive Stripe's webhooks, so payments come in from Stripe's exports, through the same page as the
   store files (CHAN.stripe.plan / post, called by chanPlan / chanPost):
   - Payments export (Payments, Export; unified_payments.csv): each succeeded payment is a journal entry: the amount less Stripe's
     fee to the Stripe balance account, the fee to Stripe fees, credited to receivables naming the invoice it pays (line inv, so
     aging settles it). The invoice is found by its number anywhere in the description, statement descriptor or an invoice or
     metadata column, or else as the only open invoice of that amount for the customer with that email. A payment matching no
     invoice is credited to "Stripe sales" under the store's customer. Amount Refunded posts a refund entry (re-opening the invoice).
   - Payouts export (Balance, Payouts, Export): each paid payout moves money from the Stripe balance to the bank.
   Keys: "stripe|<payment id>", "stripe|<id>|refund|<cents>", "stripe-payout|<payout id>". A payment for more than its invoice has
   open, or any other problem, rejects the file. */
CHAN.stripe = {label:"Stripe", accts:{clr:["Stripe balance", "Stripe balance", "asset-op"], fee:["Fees", "Stripe fees", "exp-op"], oth:["Payments not matched to an invoice", "Stripe sales", "income-rev"]},
  up:"payments or payouts"};
const ST_COLS = {
  id:["id", "paymentid", "chargeid"],
  desc:["description"],
  sd:["statementdescriptor", "sellermessage"],
  date:["createddateutc", "createdutc", "created", "createddate", "date"],
  arr:["arrivaldateutc", "arrivaldate", "arrivedate"],
  amt:["amount"], ref:["amountrefunded"], cur:["currency"],
  camt:["convertedamount"], cref:["convertedamountrefunded"], ccur:["convertedcurrency"],
  fee:["fee", "fees"],
  status:["status"], cap:["captured"],
  email:["customeremail", "email"], cust:["customerdescription", "customername", "name"],
};
// A Stripe amount: exports use decimal currency units, such as 12.50.
function stPlan(rows){
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return {kind:"", items:[], probs:["The file is empty."]};
  const H = rows[hi].map(normH), C = {}; for (const k of Object.keys(ST_COLS)) C[k] = ST_COLS[k].map(n => H.indexOf(n)).find(i => i >= 0) ?? -1;
  const invCols = H.map((h, i) => /invoice|metadata|reference/.test(h) ? i : -1).filter(i => i >= 0);
  const get = (r, k) => C[k] < 0 ? "" : String(r[C[k]] ?? "").trim(), have = chanKeys(), probs = [], items = [];
  const body = rows.slice(hi + 1).map((r, i) => [r, hi + i + 2]).filter(([r]) => r.some(c => String(c).trim()));
  const home = keyOf(curCode());
  const cents = (r, k, ck, ln) => { const useC = C[ck] >= 0 && keyOf(get(r, "ccur")) === home && get(r, ck) !== ""; const v = useC ? get(r, ck) : get(r, k); if (v === "") return 0; const c = parseMoney(v); if (isNaN(c)){ probs.push(`Row ${ln}: “${v}” isn’t an amount.`); return 0; } return c; };
  if (C.id < 0 || C.amt < 0) return {kind:"", items:[], probs:["This doesn’t look like a Stripe export. In Stripe, go to Payments (or Balance, Payouts) and choose Export, with the default columns."]};
  if (C.arr >= 0 && C.fee < 0){
    for (const [r, ln] of body){
      const id = get(r, "id"), st = get(r, "status").toLowerCase(), date = chanDate(get(r, "arr")) || chanDate(get(r, "date")), total = cents(r, "amt", "camt", ln);
      const x = {kind:"sout", id, date, total, k:`stripe-payout|${id}`};
      if (st && st !== "paid"){ x.skip = get(r, "status"); items.push(x); continue; }
      if (!date){ probs.push(`Row ${ln}: there’s no arrival date.`); continue; }
      if (have.has(x.k)) x.done = true; else if (isLocked(date)) probs.push(`Row ${ln}: ${fmtDate(date)} is in a closed period.`);
      items.push(x);
    }
    return {kind:"payouts", items, probs};
  }
  const invs = books.entries.filter(e => e.inv && e.inv.kind === "ar");
  const byNo = new Map(invs.map(e => [keyOf(e.inv.no), e]));
  const openOf = new Map(), opened = (pid) => { if (!openOf.has(pid)) openOf.set(pid, openInvoices("ar", pid)); return openOf.get(pid); };
  const used = new Map();
  for (const [r, ln] of body){
    const id = get(r, "id"), st = get(r, "status").toLowerCase(), cap = get(r, "cap").toLowerCase(), date = chanDate(get(r, "date"));
    const amt = cents(r, "amt", "camt", ln), fee = Math.abs(cents(r, "fee", "fee", ln)), ref = cents(r, "ref", "cref", ln), email = get(r, "email");
    const x = {kind:"spay", id, date, total:amt, fee, k:`stripe|${id}`, who:get(r, "cust") || email};
    if (/fail|cancel|block|incomplete|requires/.test(st) || cap === "false"){ x.skip = get(r, "status") || "Not captured"; items.push(x); continue; }
    if (!date){ probs.push(`Row ${ln}: “${get(r, "date")}” isn’t a date.`); continue; }
    // Which invoice: its number in the text, else the customer's only open invoice of that amount.
    const text = [get(r, "desc"), get(r, "sd"), ...invCols.map(i => String(r[i] ?? ""))].join(" ");
    let e = null;
    for (const tok of text.split(/[\s,;:#()]+/).filter(Boolean)){ const f = byNo.get(keyOf(tok)); if (f){ e = f; break; } }
    if (!e && email){ const p = books.parties.find(q => q.kind === "customer" && keyOf(q.email) === keyOf(email)); if (p){ const m = opened(p.id).filter(o => o.open - (used.get(p.id + "|" + o.no) || 0) === amt); if (m.length === 1) e = invs.find(i => sameDoc(i, "ar", m[0].no) && docParty(i) === p.id); } }
    if (e){ x.inv = e.inv.no; x.p = docParty(e); }
    if (have.has(x.k)) x.done = true;
    else {
      if (isLocked(date)) probs.push(`Row ${ln}: ${fmtDate(date)} is in a closed period.`);
      if (x.inv){ const o = opened(x.p).find(o => o.no === x.inv), k = x.p + "|" + x.inv, left = (o ? o.open : 0) - (used.get(k) || 0);
        if (amt > left) probs.push(`Row ${ln}: ${money(amt, false)} is more than invoice ${x.inv} has open (${money(Math.max(0, left), false)}). Record it by hand under Receive payments.`);
        used.set(k, (used.get(k) || 0) + amt); }
    }
    items.push(x);
    if (ref > 0){ const y = {kind:"sref", id, date, total:-ref, inv:x.inv, p:x.p, k:`stripe|${id}|refund|${ref}`, who:x.who}; if (have.has(y.k)) y.done = true; items.push(y); }
  }
  return {kind:"payments", items, probs};
}
CHAN.stripe.plan = stPlan;
CHAN.stripe.post = x => {
  const C = chanSet("stripe"), ar = sortedAccounts().find(a => a.sub === "ar" && !a.header), clr = chanAcct("stripe", "clr");
  if (x.kind === "sout"){
    const v = Math.abs(x.total), pos = x.total > 0;
    chanJournal("stripe", x.date, `Stripe payout ${x.id}`, [{a:C.bank, d:pos ? v : 0, c:pos ? 0 : v, m:"Stripe payout"}, {a:clr, d:pos ? 0 : v, c:pos ? v : 0, m:"Stripe payout"}], x.k);
    return x.total;
  }
  const to = x.inv ? {a:ar.id, p:x.p, inv:x.inv} : {a:chanAcct("stripe", "oth")};
  if (x.kind === "sref"){
    chanJournal("stripe", x.date, `Stripe refund ${x.id}${x.inv ? `, invoice ${x.inv}` : ""}`, [{...to, d:-x.total, m:"Refunded through Stripe"}, {a:clr, c:-x.total, m:"Refunded through Stripe"}], x.k);
    return x.total;
  }
  const lines = [{a:clr, d:x.total - x.fee, m:`Stripe ${x.id}`}];
  if (x.fee) lines.push({a:chanAcct("stripe", "fee"), d:x.fee, m:"Stripe fee"});
  lines.push({...to, c:x.total, m:x.inv ? `Paid by card, Stripe ${x.id}` : `Stripe ${x.id}${x.who ? `, ${x.who}` : ""}`});
  chanJournal("stripe", x.date, x.inv ? `Stripe payment, invoice ${x.inv}` : `Stripe payment ${x.id}`, lines.filter(l => l.d || l.c), x.k);
  return x.total;
};
CHAN.stripe.what = x => x.kind === "sout" ? `Payout ${esc(x.id)}` : x.kind === "sref" ? `Refund ${esc(x.id)}${x.inv ? ` <span class="hint">invoice ${esc(x.inv)}</span>` : ""}`
  : `Payment ${esc(x.id)} <span class="hint">${x.inv ? `invoice ${esc(x.inv)}, ${esc((partyById(x.p) || {}).name || "")}` : `no invoice found${x.who ? `, ${esc(x.who)}` : ""}`}${x.fee ? `; fee ${money(x.fee, false)}` : ""}</span>`;
CHAN.stripe.how = `<p class="hint" style="margin:0">For customers paying your invoices by card through Stripe. Upload Stripe’s <strong>Payments</strong> export (Payments, Export) to record each payment against the invoice it pays, less Stripe’s fee, into the Stripe balance account; the invoice is found by its number in the payment’s description or metadata, or by the customer’s email and the amount. Upload the <strong>Payouts</strong> export (Balance, Payouts, Export) to move each payout to your bank.</p><p class="hint" style="margin:0">Put the invoice number in each payment: in a Payment Link, add <code>?client_reference_id={invoice}</code> to the pay link under Receivables, Customer portal, and include that column when you export.</p>`;
