"use strict";
/* ---------- Amazon Vendor Central (Integrations, Online stores, Amazon Vendor Central tab) ----------
   Amazon buying from you wholesale: Amazon is one customer (books.chan.vendor.p). Two downloads come in through the same page as
   Shopify and Amazon Seller Central (chanPlan / chanPost in channel-sync.js call vcPlan / vcPost):
   - Purchase order items (Orders, Purchase orders, Export PO items to CSV): each Amazon PO becomes a sales order (kind "so",
     o.vc = the Amazon PO number, lines with ids), its items matched by ASIN (item x.asin, or a barcode), then by model number or
     SKU; the accepted quantity when the file has one, else the quantity requested, at Amazon's unit cost. Invoicing it uses the
     sales order (soConvert), which puts the Amazon PO number on the invoice. A PO already made into a sales order is left out.
   - Remittance (Payments, Remittance, export): each payment becomes a journal entry: the deposit into the bank; each of your
     invoices it pays is settled by the amount paid plus any terms discount taken (credited to its receivables line with inv, so
     aging settles it; the discount to its own account); rows that aren't your invoices are Amazon's deductions: co-op, allowances,
     rebates and marketing to one account, shortages, price claims, chargebacks and damages to another. e.chan.k = "vc-pay|<payment>".
   Amazon's column names vary, so headers are matched loosely (VC_COLS). Any problem (an unknown item, an invoice not in the books
   or already paid, a closed period) posts nothing. */
CHAN.vendor = {label:"Amazon Vendor Central", accts:{coop:["Co-op, allowances and rebates", "Amazon co-op and allowances", "exp-op"], short:["Shortages, price claims and chargebacks", "Amazon deductions", "exp-op"], disc:["Early payment discounts taken", "Sales discounts", "income-rev"]}};
const VC_COLS = {
  po:["po", "ponumber", "purchaseorder", "purchaseordernumber", "poid"],
  date:["orderedon", "orderdate", "podate", "ordered", "orderedondate", "createddate"],
  due:["windowend", "shipwindowend", "deliverywindowend", "expecteddate", "shipwindowenddate", "deliverywindowenddate"],
  asin:["asin"],
  model:["modelnumber", "model", "externalid", "vendorsku", "sku", "merchantsku", "upc", "ean"],
  title:["title", "description", "productname", "itemname"],
  qa:["acceptedquantity", "quantityaccepted", "confirmedquantity", "acceptedqty"],
  qr:["quantityrequested", "requestedquantity", "orderedquantity", "quantity", "submittedquantity", "requestedqty"],
  cost:["unitcost", "cost", "netcost", "costprice", "unitprice", "netunitcost"],
  pay:["paymentnumber", "paymentid", "paymentno", "remittanceid", "paymentreference", "remittancenumber"],
  pdate:["paymentdate", "remittancedate", "date", "paiddate"],
  inv:["invoicenumber", "invoiceno", "invoiceid", "invoice"],
  iamt:["invoiceamount", "invoicetotal", "originalamount"],
  paid:["amountpaid", "paidamount", "netamountpaid", "paymentamount", "netamount", "amount"],
  disc:["termsdiscounttaken", "discounttaken", "termsdiscount", "discount", "discountamount"],
  desc:["transactiontype", "invoicedescription", "description", "type", "invoicetype"],
};
const vcKey = s => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function vcItem(asin, model){
  const a = vcKey(asin), m = String(model || "").trim();
  return (a && (books.items.find(x => vcKey(x.asin) === a) || itemIndex().code.get("sku:" + keyOf(asin)))) || (m && itemFromText(m)) || null;
}
const vcDeductKind = d => /co-?op|allowance|marketing|promo|rebate|incentive|advertis|vir|mdf|freight allowance/i.test(d) ? "coop" : "short";
function vcPlan(rows){
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return {kind:"", items:[], probs:["The file is empty."]};
  const H = rows[hi].map(normH), at = k => VC_COLS[k].map(n => H.indexOf(n)).find(i => i >= 0) ?? -1;
  const C = {}; for (const k of Object.keys(VC_COLS)) C[k] = at(k);
  const body = rows.slice(hi + 1).map((r, i) => [r, hi + i + 2]).filter(([r]) => r.some(c => String(c).trim()));
  const get = (r, k) => C[k] < 0 ? "" : String(r[C[k]] ?? "").trim();
  const probs = [], items = [], S = chanSet("vendor");
  const money = (r, k, ln) => { const v = get(r, k); if (v === "") return 0; const c = parseMoney(v); if (isNaN(c)){ probs.push(`Row ${ln}: “${v}” isn’t an amount.`); return 0; } return c; };
  if (C.po >= 0 && (C.asin >= 0 || C.model >= 0) && (C.qa >= 0 || C.qr >= 0)){
    const groups = new Map();
    for (const [r, ln] of body){ const po = get(r, "po"); if (!po) continue; if (!groups.has(po)) groups.set(po, []); groups.get(po).push([r, ln]); }
    for (const [po, list] of groups){
      const k = `vc-po|${po}`, done = orders().some(o => o.vc === po), [r0] = list[0];
      const date = chanDate(get(r0, "date")) || TODAY, due = chanDate(get(r0, "due")) || "";
      const lines = [];
      for (const [r, ln] of list){
        const qa = get(r, "qa"), q = parseQty(qa !== "" ? qa : get(r, "qr")), asin = get(r, "asin"), model = get(r, "model");
        if (isNaN(q)){ probs.push(`PO ${po}, row ${ln}: the quantity isn’t a number.`); continue; }
        if (!q) continue;
        const it = vcItem(asin, model);
        if (!it){ probs.push(`PO ${po}: no item with ${[asin && `ASIN ${asin}`, model && `model number or SKU ${model}`].filter(Boolean).join(" or ") || "an ASIN"}. Add the ASIN to the item (Inventory, Items, open it, Edit).`); continue; }
        if (qtyProb(it, q)){ probs.push(`PO ${po}: ${qtyProb(it, q)}.`); continue; }
        const p = money(r, "cost", ln);
        lines.push({it, q, p, desc:get(r, "title")});
      }
      if (!lines.length && !done){ items.push({kind:"vpo", k, po, date, skip:"Nothing accepted"}); continue; }
      items.push({kind:"vpo", k, po, date, due, lines, total:lines.reduce((t, l) => t + Math.round(l.q * l.p), 0), done});
    }
    return {kind:"vendor-po", items, probs};
  }
  if (C.inv >= 0 && (C.paid >= 0 || C.iamt >= 0)){
    if (!partyById(S.p)){ return {kind:"vendor-pay", items:[], probs:["Choose the customer that is Amazon in Settings above first, so its invoices can be matched."]}; }
    const open = new Map(openInvoices("ar", S.p).map(o => [vcKey(o.no), o])), all = new Set(books.entries.filter(e => e.inv && e.inv.kind === "ar").map(e => vcKey(e.inv.no)));
    const done = chanKeys(), groups = new Map();
    for (const [r, ln] of body){
      const pay = get(r, "pay") || `${get(r, "pdate")}`; if (!groups.has(pay)) groups.set(pay, []); groups.get(pay).push([r, ln]);
    }
    for (const [pay, list] of groups){
      const date = chanDate(get(list[0][0], "pdate")) || TODAY, k = `vc-pay|${pay}`;
      const x = {kind:"vpay", k, pay, date, invs:[], coop:0, short:0, disc:0, ded:[], total:0, done:done.has(k)};
      const used = new Map();
      for (const [r, ln] of list){
        const no = get(r, "inv"), paid = C.paid >= 0 ? money(r, "paid", ln) : money(r, "iamt", ln), disc = Math.abs(money(r, "disc", ln)), desc = get(r, "desc"), o = open.get(vcKey(no));
        if (!no && !paid) continue;
        x.total += paid;
        if (o && paid >= 0){
          const settle = paid + disc, left = o.open - (used.get(o.no) || 0);
          if (settle > left && !x.done) probs.push(`Payment ${pay}: pays ${NF.format(settle / 100)} of ${o.no}, but only ${NF.format(left / 100)} is open.`);
          used.set(o.no, (used.get(o.no) || 0) + settle);
          x.invs.push({no:o.no, settle, disc}); x.disc += disc;
        } else if (paid > 0 && !/co-?op|allowance|rebate|claim|chargeback|shortage|damage|deduct|return/i.test(desc)){
          if (!x.done) probs.push(all.has(vcKey(no)) ? `Payment ${pay}: ${no} is already paid in the books.` : `Payment ${pay}: there’s no invoice ${no || "(no number)"} for Amazon in the books.`);
        } else {
          const kind = vcDeductKind(`${desc} ${no}`); x[kind] -= paid; x.ded.push({no, desc, amt:-paid, kind});
        }
      }
      if (!x.done && isLocked(date)) probs.push(`Payment ${pay} is dated ${fmtDate(date)}, in the closed period.`);
      items.push(x);
    }
    return {kind:"vendor-pay", items, probs};
  }
  return {kind:"", items:[], probs:["This doesn’t look like a Vendor Central purchase order items export or a remittance export. In Vendor Central, use Orders, Purchase orders, Export PO items to CSV; or Payments, Remittance, and export the payment details."]};
}
// Posts one item from a Vendor Central file; returns its amount for the summary.
function vcPost(x){
  const C = chanSet("vendor");
  if (x.kind === "vpo"){
    const o = {id:uid(), kind:"so", no:ordNextNo("so"), party:C.p, date:x.date, due:x.due || "", memo:`Amazon PO ${x.po}`, loc:C.loc, dept:C.dept, status:"open", vc:x.po,
      lines:x.lines.map(l => ({id:"l" + uid(), item:l.it.id, desc:l.desc || l.it.name, q:l.q, p:l.p}))};
    orders().push(o); return x.total;
  }
  const lines = [];
  if (x.total) lines.push({a:C.bank, d:x.total > 0 ? x.total : 0, c:x.total < 0 ? -x.total : 0, m:`Amazon payment ${x.pay}`});
  if (x.disc) lines.push({a:chanAcct("vendor", "disc"), d:x.disc, m:"Early payment discount"});
  for (const k of ["coop", "short"]) if (x[k]) lines.push({a:chanAcct("vendor", k), d:x[k] > 0 ? x[k] : 0, c:x[k] < 0 ? -x[k] : 0, m:x.ded.filter(d => d.kind === k).map(d => d.desc || d.no).filter(Boolean).slice(0, 4).join(", ").slice(0, 120) || CHAN.vendor.accts[k][0]});
  const ar = sortedAccounts().find(a => a.sub === "ar" && !a.header);
  for (const i of x.invs) lines.push({a:ar.id, c:i.settle, inv:i.no, m:`Paid by Amazon ${x.pay}`});
  chanJournal("vendor", x.date, `Amazon Vendor Central payment ${x.pay}`, lines.filter(l => l.d || l.c), x.k);
  return x.total;
}
const vcWhat = x => x.kind === "vpo" ? `Amazon PO ${esc(x.po)}${x.lines ? ` <span class="hint">${x.lines.map(l => `${esc(l.it.code)} × ${l.q}`).join(", ")}</span>` : ""}`
  : `Payment ${esc(x.pay)} <span class="hint">${x.invs.map(i => esc(i.no)).join(", ")}${x.coop ? `; co-op ${money(x.coop, false)}` : ""}${x.short ? `; deductions ${money(x.short, false)}` : ""}${x.disc ? `; discount ${money(x.disc, false)}` : ""}</span>`;
