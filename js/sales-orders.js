"use strict";
/* ---------- Sales orders and backorders ----------
   A sales order is an order of kind "so" (Create, Quotes & sales orders; prefix SO-). Each of its lines keeps an id (l.id), and an
   invoice or sales receipt line made from it names the line: `sol` = "<order id>:<line id>". What's been invoiced of each line is
   counted from those lines (soShipped), so a sales order can be invoiced in parts: Make invoice (soConvert) fills in the rest of
   each line, as much as is in stock at the order's location, and what isn't stays on backorder. An order is done when every
   line is invoiced in full; deleting an invoice puts its quantities back on the order.
   Item quantities not yet invoiced on open orders are committed (soCommitted): set aside for the customer, so the reorder list
   and the item window count them against stock on hand. A quote can be made into a sales order (soFromQuote; q.soId). */
// Purchase orders are received in parts the same way: bill lines made from one carry `pol` (see po-match.js).
let soShipMemo = {};
const ordLinkF = o => o.kind === "po" ? "pol" : "sol";
// Quantity invoiced (sol) or billed (pol) of each order line, by key (a non-item line counts as 1 once it's on a document).
function soShipped(exceptId, f = "sol"){
  const k = exceptId ? "" : `${books.savedAt}|${books.entries.length}`, c = soShipMemo[f];
  if (k && c && c.k === k && c.src === books) return c.m;
  const m = new Map();
  for (const e of books.entries){ if (e.id === exceptId) continue; for (const l of e.lines) if (l[f]) m.set(l[f], (m.get(l[f]) || 0) + (!l.item ? 1 : f === "sol" ? (l.sq || 0) : (l.qty || l.rq || l.tq || 0))); }
  if (k) soShipMemo[f] = {k, m, src:books};
  return m;
}
const soKey = (o, l) => o.id + ":" + l.id;
function soProgress(o, ship = soShipped("", ordLinkF(o))){
  const rows = (o.lines || []).map(l => { const s = ship.get(soKey(o, l)) || 0, done = l.item ? Math.min(l.q, s) : (s ? l.q : 0); return {l, done, left:Math.round((l.q - done) * 10000) / 10000}; });
  return {rows, left:rows.filter(r => r.left > 0).length, shipped:rows.some(r => r.done > 0), full:rows.length > 0 && rows.every(r => r.left <= 0)};
}
// Invoices and sales receipts made from a sales order, or bills made from a purchase order.
const soInvoices = o => { const f = ordLinkF(o); return books.entries.filter(e => e.lines.some(l => l[f] && l[f].startsWith(o.id + ":"))); };
// Item quantities not yet invoiced on open sales orders, by item (one location, or all).
function soCommitted(loc = ""){
  const m = new Map();
  for (const o of orders()) if (o.kind === "so" && ordStatus(o) === "open" && (!loc || o.loc === loc))
    for (const r of soProgress(o).rows) if (r.l.item && r.left > 0) m.set(r.l.item, (m.get(r.l.item) || 0) + r.left);
  return m;
}
function soLineLabel(key){
  const o = ordById(String(key).split(":")[0]), w = o && o.kind === "po" ? "purchase order" : "sales order";
  return o ? `From ${w} ${o.no}` : "From an order that’s been deleted";
}
// Refuses edits that would leave a line below what's already been invoiced (or billed, on a purchase order).
function soEditProblem(o, lines){
  if (!o) return "";
  const ship = soShipped("", ordLinkF(o)), w = o.kind === "po" ? "billed" : "invoiced", rest = o.kind === "po" ? "arrive" : "be sent";
  for (const l of o.lines){
    const s = ship.get(soKey(o, l)) || 0; if (!s) continue;
    const n = lines.find(x => x.id === l.id), name = l.item ? (itemById(l.item) || {}).code : l.desc;
    if (!n) return `${name} has already been ${w}, so its line can’t be removed. Close the order instead if the rest won’t ${rest}.`;
    if (l.item && n.q < s - 1e-9) return `${name} has ${fmtQty(s)} ${w} already, so its quantity can’t be less than that.`;
    if (l.item && n.item !== l.item) return `${name} has already been ${w}, so its item can’t be changed.`;
  }
  return "";
}
// Fills the invoice form with what's left on the order, as far as the stock at its location goes.
function soConvert(o){
  const P = soProgress(o), stock = stockSums(TODAY, o.loc), used = new Map(), lines = [], back = [];
  for (const r of P.rows){
    if (r.left <= 0) continue;
    const it = r.l.item ? itemById(r.l.item) : null;
    if (r.l.item && !it) continue;
    let q = r.left;
    if (it){
      const have = Math.max(0, ((stock.get(it.id + "|" + o.loc) || {q:0}).q) - (used.get(it.id) || 0));
      q = Math.min(r.left, have); if (!unitDec(it.unit)) q = Math.floor(q + 1e-9);
      if (q < r.left) back.push(`${it.code} ${fmtQty(r.left - q)}`);
      if (q <= 0) continue;
      used.set(it.id, (used.get(it.id) || 0) + q);
    }
    lines.push({t:it ? itemLabel(it) : "", a:it ? "" : (r.l.a || ""), desc:it ? "" : r.l.desc, ...pkOrdRow(r.l, q), loc:o.loc, dept:o.dept, sol:soKey(o, r.l)});
  }
  const S = ordState();
  if (!lines.length){ S.msg = ""; S.done = `Nothing on sales order ${o.no} can be invoiced yet: none of what’s left is in stock at ${dimLabel(locById(o.loc))}. It stays on backorder (${back.join(", ")}).`; render(); return; }
  const D = newDoc("ar", o.party);
  D.memo = o.memo || ""; D.loc = o.loc; D.dept = o.dept; D.fromOrd = o.id; if (o.vc) D.po = o.vc; if (o.ship) D.ship = {...o.ship};
  D.lines = [...lines, blankDocLine({loc:o.loc, dept:o.dept})];
  ui.doc = D; ui.docDone = `Filled in from sales order ${o.no}${back.length ? `. Not enough in stock, so these stay on backorder: ${back.join(", ")}` : ""}. Check it and save.`;
  go("documents"); scrollTo(0, 0);
}
// After saving an invoice made from a sales order.
function soDoneText(o){
  const P = soProgress(o);
  if (o.kind === "po") return P.full ? `Purchase order ${o.no} is fully billed.` : `Purchase order ${o.no} has ${plural(P.left, "line", "lines")} still on order.`;
  return P.full ? `Sales order ${o.no} is fully invoiced.` : `Sales order ${o.no} has ${plural(P.left, "line", "lines")} left on backorder.`;
}
// An invoice line can't take more than what's left on its sales order line.
function soDocMsg(D){
  const want = new Map();
  D.lines.forEach((r, i) => { if (r.sol && String(r.t).trim()) { const q = parseQty(r.q) * pkN(r); if (q > 0) want.set(r.sol, {q:(want.get(r.sol) || {q:0}).q + q, i}); } });
  if (!want.size) return "";
  const ship = soShipped(D.id);
  for (const [sol, w] of want){
    const [oid, lid] = sol.split(":"), o = ordById(oid), l = o && o.lines.find(x => x.id === lid); if (!l || !l.item) continue;
    const left = Math.round((l.q - (ship.get(sol) || 0)) * 10000) / 10000;
    if (w.q > left + 1e-9) return `Line ${w.i + 1}: sales order ${o.no} has ${fmtQty(Math.max(0, left))} of ${(itemById(l.item) || {}).code} left to invoice. Lower the quantity, or change the sales order first.`;
  }
  return "";
}
function soStatusHtml(o){
  const s = ordStatus(o), P = soProgress(o), invs = soInvoices(o);
  const links = invs.length ? ` in ${invs.map(e => `<button class="acct" data-act="doc-view" data-id="${e.id}">${esc(docOf(e).no)}</button>`).join(", ")}` : "";
  if (o.kind === "po"){
    if (s === "done") return `${stPill("Billed", "ok")}${links}`;
    if (s === "closed") return stPill("Closed", "muted") + links;
    const late = o.due && o.due < TODAY ? " " + stPill(`Expected ${fmtDate(o.due, true)}`, "bad") : "";
    return (P.shipped ? stPill(`Part received, ${plural(P.left, "line", "lines")} still on order`, "warn") + links : stPill("Open")) + late;
  }
  if (s === "done") return `${stPill("Invoiced", "ok")}${links}`;
  if (s === "closed") return stPill("Closed", "muted") + links;
  const stock = stockSums(TODAY, o.loc), short = P.rows.some(r => r.l.item && r.left > 0 && ((stock.get(r.l.item + "|" + o.loc) || {q:0}).q) < r.left - 1e-9);
  const late = o.due && o.due < TODAY ? " " + stPill(`Ship by ${fmtDate(o.due, true)} passed`, "bad") : "";
  return (P.shipped ? stPill(`Part invoiced, ${plural(P.left, "line", "lines")} ${short ? "on backorder" : "left, in stock"}`, short ? "warn" : "ok") + links : stPill(short ? "Backordered" : "Ready to invoice", short ? "warn" : "ok", short ? "Some items aren’t in stock at the order’s location" : "Everything left is in stock")) + late;
}
// On the form of a sales or purchase order: what's been invoiced (or billed) of each line.
function soFormNote(o){
  if (!o) return "";
  const P = soProgress(o); if (!P.shipped) return "";
  return `<p class="hint" style="margin:0">${o.kind === "po" ? "Billed" : "Invoiced"} so far: ${esc(P.rows.filter(r => r.done > 0).map(r => `${r.l.item ? (itemById(r.l.item) || {}).code : r.l.desc} ${fmtQty(r.done)} of ${fmtQty(r.l.q)}`).join("; "))}. Lines can’t go below what’s been ${o.kind === "po" ? "billed" : "invoiced"}.</p>`;
}
// Items on open sales orders that stock on hand and open purchase orders don't cover.
function soBackordersHtml(){
  const com = soCommitted(); if (!com.size) return "";
  const by = stockByItem(TODAY), on = ordOnOrder();
  const rows = [...com].map(([id, c]) => { const x = itemById(id), have = (by.get(id) || {q:0}).q, po = on.get(id) || 0; return x ? {x, c, have, po, short:Math.max(0, c - have)} : null; }).filter(Boolean).sort((a, b) => byCodeStr(a.x, b.x));
  return `<section class="panel stack"><h2>Committed stock</h2>
    <p class="hint" style="margin:0">Items set aside for open sales orders. Short is what stock on hand doesn’t cover; open purchase orders show what’s coming.</p>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="amt">Committed</th><th class="amt">On hand</th><th class="amt">Short</th><th class="amt">On purchase orders</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}</td><td class="amt">${fmtQty(r.c)}</td><td class="amt">${fmtQty(r.have)}</td><td class="amt ${r.short ? "late" : ""}">${r.short ? fmtQty(r.short) : "–"}</td><td class="amt">${r.po ? fmtQty(r.po) : "–"}</td></tr>`).join("")}</tbody></table></div></section>`;
}
function soFromQuote(qid){
  const q = ordById(qid), S = ordState(); if (!q || q.kind !== "qt" || ordStatus(q) !== "open") return;
  const so = {id:uid(), kind:"so", no:ordNextNo("so"), party:q.party, date:TODAY, due:"", memo:q.memo || "", loc:q.loc, dept:q.dept, lines:q.lines.map(l => ({...l, id:"l" + uid()})), status:"open", from:q.id, ...(q.ship ? {ship:{...q.ship}} : {})};
  orders().push(so); q.soId = so.id;
  S.tab = "so"; S.form = null; S.msg = ""; S.done = `Made sales order ${so.no} from quote ${q.no}.`;
  persist(); render();
}
