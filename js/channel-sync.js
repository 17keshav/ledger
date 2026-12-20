"use strict";
/* ---------- Online store orders: Shopify and Amazon (Create, Online sales; view "sales-channels") ----------
   Neither platform lets a browser-only app call its API, so orders come in from the files each one exports; a hosted
   version can feed the same chanPlan from the APIs later.
   Shopify: the Orders export (one row per line item, grouped by Name) posts one sales receipt per paid order into a
   "Shopify clearing" account: items by SKU (stock and cost of sales through the usual FIFO), shipping, the discount and the tax
   collected, any other difference against the order Total. A Refunded Amount posts a journal entry (debit sales returns,
   credit clearing). The Payouts export moves each payout from clearing to the bank, with Shopify's fees as an expense.
   Amazon: a settlement report (the flat file, tab separated) posts one sales receipt per settlement, dated its deposit date and
   paid into the bank account: items by SKU with their quantities, shipping, promotions, refunds (to sales returns; stock isn't
   brought back), fees, reserves and tax (marketplace facilitator tax collected and withheld nets to nothing), adding up to the
   deposit. Entries carry e.chan {ch, k}; k ("shopify|#1001", "shopify|#1001|refund|amt", "shopify-payout|date|total",
   "amazon|settlement id") stops the same thing being posted twice, and deleting the entry lets it be posted again.
   A file with any problem (an unknown SKU, a closed period, an unreadable amount) posts nothing. books.chan {shopify, amazon}
   holds the customer, payout account, location, department and accounts (blank ones are made on first use, chanAcct). */
const CHAN = {
  shopify:{label:"Shopify", accts:{clr:["Clearing account", "Shopify clearing", "asset-op"], ship:["Shipping charged", "Shipping income", "income-rev"], disc:["Discounts", "Sales discounts", "income-rev"], ret:["Refunds", "Sales returns", "income-rev"], fee:["Fees", "Shopify fees", "exp-op"], tax:["Sales tax collected", "Sales tax payable", "liab-op"], oth:["Lines without a SKU, other charges", "Online store sales", "income-rev"]}},
  amazon:{label:"Amazon Seller Central", accts:{ship:["Shipping charged", "Shipping income", "income-rev"], disc:["Promotions", "Sales discounts", "income-rev"], ret:["Refunds", "Sales returns", "income-rev"], fee:["Fees and other charges", "Amazon fees", "exp-op"], res:["Reserve held by Amazon", "Amazon reserve", "asset-op"], tax:["Tax not withheld by Amazon", "Sales tax payable", "liab-op"]}},
};
const chanSet = ch => { const c = (books.chan ||= {}); return c[ch] || (c[ch] = {p:"", bank:"", loc:"", dept:""}); };
const chanState = () => (ui.x ||= {}).chan || (ui.x.chan = {tab:"shopify", file:null, msg:"", bad:false});
function chanAcct(ch, k){
  const S = chanSet(ch), a = S[k] && acctById(S[k]); if (a && !a.header) return a.id;
  const [, name, cat] = CHAN[ch].accts[k], n = acctEnsure(name, cat); S[k] = n.id; return n.id;
}
const chanKeys = () => new Set([...books.entries, ...(books.waiting || [])].filter(e => e.chan).map(e => e.chan.k));
const chanDate = v => { const t = String(v ?? "").trim().split(/[ T]/)[0]; return t ? parseDateStr(t, /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(t) ? "dmy" : "mdy") : null; };
// Reads a file's rows into {kind, items, probs}: kind "orders" | "payouts" | "settlement" | "".
function chanPlan(ch, rows){
  if (CHAN[ch].plan) return CHAN[ch].plan(rows);
  if (ch === "vendor") return vcPlan(rows);
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return {kind:"", items:[], probs:["The file is empty."]};
  const H = rows[hi].map(normH), col = n => H.indexOf(n), body = rows.slice(hi + 1).filter(r => r.some(c => String(c).trim()));
  const get = (r, n) => { const i = col(n); return i < 0 ? "" : String(r[i] ?? "").trim(); };
  const done = chanKeys(), probs = [], items = [];
  const money = (r, n, line) => { const v = get(r, n); if (v === "") return 0; const c = parseMoney(v); if (isNaN(c)){ probs.push(`Row ${line}: “${v}” isn’t an amount.`); return 0; } return c; };
  const lock = (d, what) => { if (d && isLocked(d)) probs.push(`${what} is dated ${fmtDate(d)}, in the closed period.`); };
  if (ch === "shopify" && col("lineitemsku") >= 0 && col("name") >= 0){
    const groups = new Map();
    body.forEach((r, i) => { const n = get(r, "name"); if (!n) return; if (!groups.has(n)) groups.set(n, []); groups.get(n).push([r, hi + i + 2]); });
    for (const [no, list] of groups){
      const [r0, l0] = list[0], st = get(r0, "financialstatus").toLowerCase(), date = chanDate(get(r0, "paidat")) || chanDate(get(r0, "createdat"));
      const k = `shopify|${no}`;
      if (!["paid", "partiallyrefunded", "refunded", "partiallypaid"].includes(st.replace(/[^a-z]/g, ""))){ items.push({kind:"order", k, no, date, skip:`Not paid (${st || "no status"})`}); continue; }
      if (!date){ probs.push(`Order ${no}: no paid or created date.`); continue; }
      const lines = [];
      for (const [r, ln] of list){
        const q = parseQty(get(r, "lineitemquantity")), p = money(r, "lineitemprice", ln), sku = get(r, "lineitemsku"), name = get(r, "lineitemname");
        if (!(q > 0)){ probs.push(`Order ${no}, row ${ln}: no quantity.`); continue; }
        const it = sku ? itemFromText(sku) : null;
        if (sku && !it){ probs.push(`Order ${no}: no item with SKU ${sku}. Add it under Inventory, Items, or fix the SKU in Shopify.`); continue; }
        if (it && qtyProb(it, q)){ probs.push(`Order ${no}: ${qtyProb(it, q)}.`); continue; }
        lines.push({it, sku, name, q, p});
      }
      const o = {kind:"order", k, no, date, lines, disc:Math.abs(money(r0, "discountamount", l0)), ship:money(r0, "shipping", l0), tax:money(r0, "taxes", l0), total:money(r0, "total", l0), refund:Math.abs(money(r0, "refundedamount", l0)), done:done.has(k)};
      o.oth = o.total - (lines.reduce((t, l) => t + Math.round(l.q * l.p), 0) - o.disc + o.ship + o.tax);
      if (!o.done) lock(date, `Order ${no}`);
      items.push(o);
      if (o.refund){ const rk = `${k}|refund|${o.refund}`, rd = chanDate(get(r0, "cancelledat")) || TODAY; items.push({kind:"refund", k:rk, no, date:rd, amt:o.refund, done:done.has(rk)}); if (!done.has(rk)) lock(rd, `The refund on ${no}`); }
    }
    return {kind:"orders", items, probs};
  }
  if (ch === "shopify" && col("payoutdate") >= 0 && col("total") >= 0){
    body.forEach((r, i) => {
      const ln = hi + i + 2, st = get(r, "status").toLowerCase(), date = chanDate(get(r, "payoutdate")), total = money(r, "total", ln), fees = Math.abs(money(r, "fees", ln));
      if (!date){ probs.push(`Row ${ln}: no payout date.`); return; }
      const k = `shopify-payout|${date}|${total}`;
      if (st && st !== "paid"){ items.push({kind:"payout", k, date, total, fees, skip:`Not paid yet (${st})`}); return; }
      const p = {kind:"payout", k, date, total, fees, done:done.has(k)}; if (!p.done) lock(date, `The payout of ${NF.format(total / 100)}`); items.push(p);
    });
    return {kind:"payouts", items, probs};
  }
  if (ch === "amazon" && col("settlementid") >= 0 && col("amounttype") >= 0){
    const sets = new Map();
    body.forEach((r, i) => {
      const id = get(r, "settlementid"); if (!id) return;
      if (!sets.has(id)) sets.set(id, {id, rows:[], total:null, date:null, from:null, to:null});
      const s = sets.get(id), ln = hi + i + 2;
      if (!get(r, "transactiontype") && get(r, "totalamount")){ s.total = money(r, "totalamount", ln); s.date = chanDate(get(r, "depositdate")) || chanDate(get(r, "settlementenddate")); s.from = chanDate(get(r, "settlementstartdate")); s.to = chanDate(get(r, "settlementenddate")); return; }
      if (get(r, "amount") === "") return;
      s.rows.push({tt:get(r, "transactiontype").toLowerCase(), at:get(r, "amounttype").toLowerCase(), ad:get(r, "amountdescription").toLowerCase(), amt:money(r, "amount", ln), sku:get(r, "sku"), q:parseQty(get(r, "quantitypurchased")) || 0, ln});
    });
    for (const s of sets.values()){
      const k = `amazon|${s.id}`;
      if (s.total == null || !s.date){ probs.push(`Settlement ${s.id}: the summary row with the total and deposit date is missing. Download the whole settlement report.`); continue; }
      const sum = {skus:new Map(), ship:0, disc:0, ret:0, fee:0, res:0, tax:0};
      for (const x of s.rows){
        const refund = /refund|chargeback/.test(x.tt), d = x.ad, a = x.at;
        if (/reserve/.test(d) || /reserve/.test(x.tt)) sum.res += x.amt;
        else if (a === "itemprice" && d === "principal" && !refund){
          const it = x.sku ? itemFromText(x.sku) : null;
          if (!it){ probs.push(`Settlement ${s.id}, row ${x.ln}: ${x.sku ? `no item with SKU ${x.sku}. Add it under Inventory, Items, or fix the SKU in Seller Central.` : "a sale with no SKU."}`); continue; }
          const g = sum.skus.get(it.id) || {it, q:0, amt:0}; g.q += x.q || 0; g.amt += x.amt; sum.skus.set(it.id, g);
        }
        else if (a === "itemprice" && /tax/.test(d) || /withheldtax|facilitator/.test(a + d)) sum.tax += x.amt;
        else if (a === "itemprice" && /shipping|giftwrap/.test(d)) sum[refund ? "ret" : "ship"] += x.amt;
        else if (a === "itemprice" && refund) sum.ret += x.amt;
        else if (a === "promotion") sum.disc += x.amt;
        else sum.fee += x.amt;
      }
      for (const g of sum.skus.values()){ if (!(g.q > 0)) probs.push(`Settlement ${s.id}: no quantity for SKU ${g.it.code}.`); else if (qtyProb(g.it, g.q)) probs.push(`Settlement ${s.id}: ${qtyProb(g.it, g.q)}.`); }
      const added = [...sum.skus.values()].reduce((t, g) => t + g.amt, 0) + sum.ship + sum.disc + sum.ret + sum.fee + sum.res + sum.tax;
      if (added !== s.total) probs.push(`Settlement ${s.id}: its lines add up to ${NF.format(added / 100)} but the total is ${NF.format(s.total / 100)}. Download the report again.`);
      const it = {kind:"settle", k, id:s.id, date:s.date, from:s.from, to:s.to, ...sum, total:s.total, done:done.has(k)};
      if (!it.done) lock(s.date, `Settlement ${s.id}`);
      items.push(it);
    }
    return {kind:"settlement", items, probs};
  }
  return {kind:"", items:[], probs:[ch === "shopify" ? "This doesn’t look like a Shopify Orders or Payouts export. In Shopify, go to Orders, Export, and choose CSV for Excel or plain CSV; or Finance, Payouts, Export." : "This doesn’t look like an Amazon settlement report. In Seller Central, go to Reports, Payments, All statements, and download the flat file (V2) for a settlement."]};
}
function chanLoad(ch, rows, name){ const S = chanState(); S.file = {ch, name, ...chanPlan(ch, rows)}; S.msg = ""; render(); }
// Checks the settings before posting; returns "" or what to fix.
function chanSetProblem(ch){
  const S = chanSet(ch);
  if (!partyById(S.p) || partyById(S.p).kind !== "customer") return `Choose the customer ${CHAN[ch].label} sales are recorded under, such as “${CHAN[ch].label} customers”. Add one with New customer under Receivables first if you need to.`;
  if (!acctById(S.bank)) return `Choose the bank account ${CHAN[ch].label} pays out to.`;
  if (!locById(S.loc) || !deptById(S.dept)) return "Choose a location and department.";
  return "";
}
// Builds and saves one sales receipt; returns the entry or throws the problem.
function chanReceipt(ch, date, memo, srA, rows, k){
  const C = chanSet(ch), D = newDoc("sr", C.p);
  Object.assign(D, {date, memo, srA, loc:C.loc, dept:C.dept, negOk:true});
  D.lines = rows.filter(r => r.amt || r.it).map(r => ({...blankDocLine({loc:C.loc, dept:C.dept}), t:r.it ? r.it.code : "", a:r.it ? "" : r.a, desc:r.desc || "", q:r.it ? String(r.q) : "1", p:centsToInput(r.it ? r.p : r.amt), tax:"none"}));
  const lic = licDocCheck(D); if (lic.bad.length) D.licOk = lic.sig;
  const chk = docCheck(D); if (chk.msg) throw new Error(`${memo}: ${chk.msg}`);
  ui.doc = D; ui.flashId = null; docSave();
  const e = books.entries.find(x => x.id === ui.flashId); if (!e) throw new Error(`${memo}: it wasn’t saved.`);
  e.chan = {ch, k}; return {e, lic:lic.bad.length};
}
function chanJournal(ch, date, memo, lines, k){
  const C = chanSet(ch), d = newDraft(); d.date = date; d.memo = memo;
  d.lines = lines.map(l => ({...blankLine(), a:l.a, p:l.p || (subOf(l.a) ? C.p : ""), loc:C.loc, dept:C.dept, m:l.m || "", inv:l.inv || "", d:l.d ? centsToInput(l.d) : "", c:l.c ? centsToInput(l.c) : ""}));
  ui.draft = d; ui.flashId = null; saveDraft();
  const e = books.entries.find(x => x.id === ui.flashId); if (!e) throw new Error(`${memo}: it wasn’t saved.`);
  e.chan = {ch, k}; return e;
}
// An item line at a whole-cent unit price, plus a rounding line when the total doesn't divide evenly.
function chanItemRows(it, q, amt, desc){
  const p = Math.round(amt / q), diff = amt - Math.round(q * p), out = [{it, q, p, desc}];
  if (diff) out.push({a:it.sales || chanAcct("shopify", "oth"), amt:diff, desc:`Rounding, ${it.code}`});
  return out;
}
function chanPost(){
  const S = chanState(), F = S.file; if (!F) return;
  const ch = F.ch, err = chanSetProblem(ch); if (err){ S.msg = err; S.bad = true; render(); return; }
  if (F.probs.length){ S.msg = "Fix the problems in the file first; nothing has been posted."; S.bad = true; render(); return; }
  const todo = F.items.filter(x => !x.skip && !x.done); if (!todo.length){ S.msg = "Everything in this file is already in the books."; S.bad = false; render(); return; }
  const C = chanSet(ch), keep = {doc:ui.doc, done:ui.docDone, draft:ui.draft, flash:ui.flashId, persist, render, where:auditWhere};
  const snap = JSON.stringify({entries:books.entries, accounts:books.accounts, chan:books.chan, orders:books.orders || []});
  let n = 0, lic = 0, total = 0, fail = "";
  auditSync(); auditWhere = `Online sales, ${CHAN[ch].label}`;
  // Saving each one would replay the stock and redraw the page every time: save once at the end instead.
  persist = () => true; render = () => {};
  try {
    for (const x of todo){
      if (CHAN[ch].post){ total += CHAN[ch].post(x); n++; continue; }
      if (x.kind === "order"){
        const rows = x.lines.flatMap(l => l.it ? chanItemRows(l.it, l.q, Math.round(l.q * l.p), l.name) : [{a:chanAcct(ch, "oth"), amt:Math.round(l.q * l.p), desc:l.name}]);
        if (x.disc) rows.push({a:chanAcct(ch, "disc"), amt:-x.disc, desc:"Discount"});
        if (x.ship) rows.push({a:chanAcct(ch, "ship"), amt:x.ship, desc:"Shipping"});
        if (x.tax) rows.push({a:chanAcct(ch, "tax"), amt:x.tax, desc:"Sales tax collected"});
        if (x.oth) rows.push({a:chanAcct(ch, "oth"), amt:x.oth, desc:"Other charges"});
        const r = chanReceipt(ch, x.date, `Shopify order ${x.no}`, chanAcct(ch, "clr"), rows, x.k); lic += r.lic; total += x.total;
      } else if (x.kind === "refund"){
        chanJournal(ch, x.date, `Shopify refund, order ${x.no}`, [{a:chanAcct(ch, "ret"), d:x.amt, m:`Refund ${x.no}`}, {a:chanAcct(ch, "clr"), c:x.amt, m:`Refund ${x.no}`}], x.k); total -= x.amt;
      } else if (x.kind === "payout"){
        const lines = [{a:C.bank, d:x.total > 0 ? x.total : 0, c:x.total < 0 ? -x.total : 0, m:"Shopify payout"}, ...(x.fees ? [{a:chanAcct(ch, "fee"), d:x.fees, m:"Shopify fees"}] : []), {a:chanAcct(ch, "clr"), c:x.total + x.fees > 0 ? x.total + x.fees : 0, d:x.total + x.fees < 0 ? -(x.total + x.fees) : 0, m:"Shopify payout"}];
        chanJournal(ch, x.date, `Shopify payout, ${fmtDate(x.date)}`, lines.filter(l => l.d || l.c), x.k); total += x.total;
      } else if (x.kind === "vpo" || x.kind === "vpay"){ total += vcPost(x);
      } else if (x.kind === "settle"){
        const rows = [...x.skus.values()].flatMap(g => chanItemRows(g.it, g.q, g.amt, `Amazon sales, ${g.it.code}`));
        for (const [k, label] of [["ship", "Shipping"], ["disc", "Promotions"], ["ret", "Refunds"], ["fee", "Amazon fees and charges"], ["res", "Reserve"], ["tax", "Tax not withheld"]]) if (x[k]) rows.push({a:chanAcct(ch, k), amt:x[k], desc:label});
        const r = chanReceipt(ch, x.date, `Amazon settlement ${x.id}${x.from && x.to ? `, ${fmtDate(x.from)} to ${fmtDate(x.to)}` : ""}`, C.bank, rows, x.k); lic += r.lic; total += x.total;
      }
      n++;
    }
  } catch(ex){ fail = ex.message || String(ex); }
  finally { persist = keep.persist; render = keep.render; ui.doc = keep.doc; ui.docDone = keep.done; ui.draft = keep.draft; ui.flashId = keep.flash; }
  if (fail){ const o = JSON.parse(snap); books.entries = o.entries; books.accounts = o.accounts; books.chan = o.chan; books.orders = o.orders; auditWhere = keep.where; S.msg = `Nothing was posted. ${fail}`; S.bad = true; render(); return; }
  try { persist(); } finally { auditWhere = keep.where; }
  S.file = null;
  S.msg = `Posted ${plural(n, "entry", "entries")} from ${F.name}, ${NF.format(total / 100)} in all.${lic ? ` ${plural(lic, "sale breaks", "sales break")} a license’s terms; check them in the license terms report.` : ""}`; S.bad = false;
  render();
}
/* ---------- Page ---------- */
function chanSettingsHtml(ch){
  const C = chanSet(ch), A = CHAN[ch].accts, accts = sortedAccounts().filter(a => !a.header);
  const sel = (k, label, list, blank, req) => `<label><span class="lbl">${label}${req ? REQ : ""}</span><select data-chan-set="${k}"><option value="">${esc(blank)}</option>${list.map(a => `<option value="${a.id}" ${a.id === C[k] ? "selected" : ""}>${esc(a.code)} ${esc(a.name)}</option>`).join("")}</select></label>`;
  return `<details class="fold" data-fold="chan-set-${ch}" ${foldOpen("chan-set-" + ch) || chanSetProblem(ch) ? "open" : ""}><summary><h2 style="display:inline">Settings</h2> ${chanSetProblem(ch) ? stPill("Needs setting up", "warn") : stPill("Ready", "ok")}</summary><div class="stack" style="margin-top:10px">
    <div class="fields hdr">
      <label><span class="lbl">Record sales under${REQ}</span><select data-chan-set="p"><option value="">Choose customer</option>${pickParties("customer", C.p).map(p => `<option value="${p.id}" ${p.id === C.p ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      ${sel("bank", "Pays out to", bankAccounts(), "Choose account", true)}
      ${sel("loc", "Location", [...books.locations].sort(byCodeStr), "Choose location", true)}${sel("dept", "Department", [...books.departments].sort(byCodeStr), "Choose department", true)}
    </div>
    <div class="fields hdr">${Object.entries(A).map(([k, [label, name]]) => sel(k, label, accts, `New account: ${name}`, false)).join("")}</div>
    <p class="hint" style="margin:0">Accounts left as “New account” are added to your chart of accounts the first time they’re needed. Sales of items go to each item’s own sales account, with its stock and cost of sales.</p>
  </div></details>`;
}
function chanFileHtml(){
  const S = chanState(), F = S.file; if (!F) return "";
  const todo = F.items.filter(x => !x.skip && !x.done), done = F.items.filter(x => x.done), skip = F.items.filter(x => x.skip);
  const amt = x => x.kind === "order" ? x.total : x.kind === "refund" ? -x.amt : x.total;
  const what = x => CHAN[F.ch].what ? CHAN[F.ch].what(x) : x.kind === "vpo" || x.kind === "vpay" ? vcWhat(x) : x.kind === "order" ? `Order ${esc(x.no)}${x.lines ? ` <span class="hint">${x.lines.map(l => `${l.it ? esc(l.it.code) : esc(l.name || "No SKU")} × ${l.q}`).join(", ")}</span>` : ""}` : x.kind === "refund" ? `Refund on ${esc(x.no)}` : x.kind === "payout" ? `Payout${x.fees ? ` <span class="hint">fees ${money(x.fees, false)}</span>` : ""}` : `Settlement ${esc(x.id)} <span class="hint">${[...x.skus.values()].map(g => `${esc(g.it.code)} × ${g.q}`).join(", ")}${x.fee ? `; fees ${money(x.fee, false)}` : ""}</span>`;
  const st = x => x.skip ? stPill(x.skip, "muted") : x.done ? stPill("Already posted", "muted") : stPill("New", "ok");
  return `<section class="panel stack"><h2>${esc(F.name)}</h2>
    ${F.probs.length ? `<div class="imp-reject"><strong>Nothing can be posted until ${F.probs.length === 1 ? "this is" : `these ${F.probs.length} problems are`} fixed:</strong><ul>${F.probs.slice(0, 20).map(p => `<li>${esc(p)}</li>`).join("")}</ul>${F.probs.length > 20 ? `<p class="hint">And ${F.probs.length - 20} more.</p>` : ""}</div>` : ""}
    <p style="margin:0">${plural(todo.length, "new entry", "new entries")} to post${done.length ? `, ${done.length} already in the books` : ""}${skip.length ? `, ${skip.length} left out` : ""}.</p>
    ${F.items.length ? `<div class="st-wrap" style="max-height:420px;overflow:auto"><table class="ledger"><thead><tr><th>Date</th><th class="l">What</th><th>Amount</th><th>Status</th></tr></thead><tbody>${F.items.slice(0, 300).map(x => `<tr><td>${x.date ? fmtDate(x.date, true) : "–"}</td><td class="l">${what(x)}</td><td class="amt">${x.skip ? "" : money(amt(x))}</td><td>${st(x)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="form-foot"><button class="btn" data-act="chan-clear">Choose another file</button><button class="btn primary" data-act="chan-post" ${F.probs.length || !todo.length ? "disabled" : ""}>Post ${plural(todo.length, "entry", "entries")}</button></div></section>`;
}
function renderChannels(){
  const S = chanState(), ch = S.tab;
  const tabs = `<div class="seg sub-tabs" role="group" aria-label="Online stores">${Object.entries(CHAN).map(([k, c]) => `<button class="btn ${ch === k ? "on" : ""}" data-act="chan-tab" data-v="${k}" aria-pressed="${ch === k}">${c.label}</button>`).join("")}</div>`;
  const recent = books.entries.filter(e => e.chan && e.chan.ch === ch).slice(-10).reverse(), vcOrd = ch === "vendor" ? orders().filter(o => o.vc).slice(-10).reverse() : [];
  const ctrl = e => e.sr ? e.lines.filter(l => l.a === e.sr.a).reduce((t, l) => t + l.d - l.c, 0) : e.lines.reduce((t, l) => t + l.d, 0);
  const how = CHAN[ch].how ? CHAN[ch].how : ch === "vendor" ? `<p class="hint" style="margin:0">For selling wholesale to Amazon. Upload the <strong>PO items</strong> export (Orders, Purchase orders, Export PO items to CSV) to turn each Amazon purchase order into a sales order, items matched by ASIN or model number, at the accepted quantity and Amazon’s cost; then invoice it from Quotes &amp; orders, Sales orders, which puts Amazon’s PO number on the invoice. Upload the <strong>remittance</strong> export (Payments, Remittance) to record each payment: your invoices it pays are settled, and Amazon’s deductions (co-op, allowances, shortages, price claims, chargebacks) are booked as expenses, so it matches the deposit.</p>` : ch === "shopify" ? `<p class="hint" style="margin:0">Upload Shopify’s <strong>Orders</strong> export (Orders, Export, all orders or a date range) to post each paid order as a sales receipt into the clearing account, and its <strong>Payouts</strong> export (Finance, Payouts, Export) to move the money from clearing to the bank less Shopify’s fees. Upload the same file again any time: orders already posted are left out.</p>`
    : `<p class="hint" style="margin:0">Upload a <strong>settlement report</strong> from Seller Central (Reports, Payments, All statements, Download flat file V2). Each settlement posts as one sales receipt paid into your bank on its deposit date: items sold by SKU with their stock and cost, less Amazon’s fees, promotions, refunds and reserves, so it matches the deposit. Refunded items aren’t brought back into stock: count them if they come back.</p><p class="hint" style="margin:0">This is for selling on Amazon yourself (Seller Central, including FBA). If you sell wholesale to Amazon through Vendor Central, Amazon is a customer like any other: invoice it from its purchase orders, and record its payments less any deductions.</p>`;
  return `<div class="stack">${tabs}${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack">${chanSettingsHtml(ch)}</section>
    ${S.file && S.file.ch === ch ? chanFileHtml() : `<section class="panel stack"><h2>Upload ${CHAN[ch].up ? CHAN[ch].up : ch === "shopify" ? "orders or payouts" : ch === "vendor" ? "purchase orders or a remittance" : "a settlement report"}</h2>${how}
      <label style="max-width:28em"><span class="lbl">File</span><input type="file" data-chan-file accept=".csv,.tsv,.txt" aria-label="Choose a ${CHAN[ch].label} file"></label>
      <p class="hint" style="margin:0">Live sync straight from ${CHAN[ch].label} needs a server, which this version doesn’t have; it’s planned for the hosted version.</p></section>`}
    <section class="panel stack"><h2>Recently posted</h2>${vcOrd.length ? `<div class="st-wrap"><table class="ledger"><tbody>${vcOrd.map(o => `<tr><td>${fmtDate(o.date, true)}</td><td class="l">${esc(o.no)} ${esc(o.memo)} ${stPill(ordStatus(o) === "done" ? "Invoiced" : "Open", ordStatus(o) === "done" ? "muted" : "ok")}</td><td class="amt">${money(o.lines.reduce((t, l) => t + Math.round(l.q * l.p), 0))}</td></tr>`).join("")}</tbody></table></div>` : ""}${recent.length ? `<div class="st-wrap"><table class="ledger"><tbody>${recent.map(e => `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.sr ? e.sr.no : e.no)}</button> ${esc(e.memo)}</td><td class="amt">${money(ctrl(e))}</td></tr>`).join("")}</tbody></table></div>` : vcOrd.length ? "" : `<p class="hint" style="margin:0">Nothing from ${CHAN[ch].label} yet.</p>`}</section></div>`;
}
X.view["sales-channels"] = renderChannels;
X.act["chan-tab"] = b => { const S = chanState(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["chan-clear"] = () => { const S = chanState(); S.file = null; S.msg = ""; render(); };
X.act["chan-post"] = () => chanPost();
X.change.push(t => {
  if (t.hasAttribute("data-chan-file")){ const S = chanState(), file = t.files && t.files[0]; if (file) file.text().then(x => { const rows = parseDelimited(x); chanLoad(S.tab, rows, file.name); }).catch(() => { S.msg = "Couldn’t read that file. Save it as a CSV and try again."; S.bad = true; render(); }); return true; }
  if (t.dataset.chanSet){ const S = chanState(), C = chanSet(S.tab); C[t.dataset.chanSet] = t.value; persist(); render(); return true; }
  return false;
});
