"use strict";
/* ---------- Fulfillment and drop shipping (Quotes & sales orders, Sales orders) ----------
   Shipments: a sales order's ⋯ menu has Ship, which records what goes out (books.ships [{id, no SHP-0001, so, date,
   lines [{l: order line id, q}], carrier, track, memo}]), as much as is in stock at the order's location less what other
   shipments have sent and not yet invoiced. Each shipment prints a packing slip (fulSlipHtml). Once an order has shipments,
   Make invoice (soConvert, wrapped here) fills in what's been shipped and not invoiced, instead of what's in stock. Shipments
   post nothing: stock and cost of sales leave the books on the invoice, as before.
   Drop ship: the ⋯ menu's Drop ship makes a purchase order to a vendor for chosen lines (o.ds = the sales order id; its lines
   carry dsl = the sales order line key; the sales order line gets l.ds = the PO id), printed with the customer's address as
   "Drop ship to". The bill for it brings the items into stock at the order's location and the invoice takes them out, so
   Make invoice fills a drop-ship line with what's been billed on its purchase order and not yet invoiced. Drop-ship lines aren't
   committed stock or on order for the reorder list, and aren't shipped from your stock. */
const ships = () => books.ships || (books.ships = []);
const fulState = () => (ui.x ||= {}).ful || (ui.x.ful = {form:null, ds:null, msg:"", bad:false});
const fulShipsOf = o => ships().filter(s => s.so === o.id);
// The drop-ship purchase order and its line for a sales order line, if they still exist.
function fulDs(o, l){
  const po = l.ds && ordById(l.ds); if (!po) return null;
  const pl = po.lines.find(x => x.dsl === soKey(o, l)); return pl ? {po, pl} : null;
}
// Quantity shipped of each line of an order, by line id.
function fulShipped(o){
  const m = new Map();
  for (const s of fulShipsOf(o)) for (const r of s.lines) m.set(r.l, (m.get(r.l) || 0) + r.q);
  return m;
}
// Shipped and not yet invoiced, by item, at one location (across every sales order).
function fulOut(loc, exceptShip){
  const m = new Map();
  for (const o of orders()) if (o.kind === "so" && o.loc === loc){
    const sh = fulShipped(o), P = soProgress(o);
    if (exceptShip){ const s = ships().find(x => x.id === exceptShip); if (s && s.so === o.id) for (const r of s.lines) sh.set(r.l, (sh.get(r.l) || 0) - r.q); }
    for (const r of P.rows) if (r.l.item){ const n = (sh.get(r.l.id) || 0) - r.done; if (n > 0) m.set(r.l.item, (m.get(r.l.item) || 0) + n); }
  }
  return m;
}
// What each line could ship now: [{l, left (to ship), have (in stock, not already out)}], item lines not drop-shipped.
function fulRows(o){
  const sh = fulShipped(o), stock = stockSums(TODAY, o.loc), out = fulOut(o.loc), used = new Map();
  return o.lines.filter(l => l.item && !fulDs(o, l)).map(l => {
    const left = Math.max(0, Math.round((l.q - (sh.get(l.id) || 0)) * 10000) / 10000);
    const have = Math.max(0, ((stock.get(l.item + "|" + o.loc) || {q:0}).q) - (out.get(l.item) || 0) - (used.get(l.item) || 0));
    const q = Math.min(left, have); used.set(l.item, (used.get(l.item) || 0) + q);
    return {l, left, have, q};
  });
}
const fulCanShip = o => o.kind === "so" && ordStatus(o) === "open" && !o.wait && fulRows(o).some(r => r.left > 0);
const fulCanDs = o => o.kind === "so" && ordStatus(o) === "open" && !o.wait && fulDsRows(o).length > 0;
// Lines that can still be drop-shipped: items not invoiced, shipped or already on a drop-ship order.
function fulDsRows(o){
  const sh = fulShipped(o), P = soProgress(o);
  return P.rows.filter(r => r.l.item && !fulDs(o, r.l) && !r.done && !(sh.get(r.l.id) > 0) && r.left > 0);
}
const fulNextNo = () => { let n = nextNo(ships().map(s => s.no), "SHP-0001"); while (ships().some(s => s.no === n)) n = bumpNo(n); return n; };
function fulOpen(id){
  const o = ordById(id); if (!o) return; const F = fulState();
  F.ds = null; F.msg = "";
  F.form = {so:o.id, date:TODAY, carrier:"", track:"", memo:"", rows:fulRows(o).filter(r => r.left > 0).map(r => ({l:r.l.id, q:r.q ? fmtQty(r.q) : ""}))};
  render(); scrollTo(0, 0);
}
function fulSave(){
  const F = fulState(), f = F.form, o = f && ordById(f.so); if (!o) return;
  const avail = new Map(fulRows(o).map(r => [r.l.id, r])), lines = [];
  for (const r of f.rows){
    const a = avail.get(r.l), it = a && itemById(a.l.item), q = String(r.q).trim() === "" ? 0 : parseQty(r.q);
    if (!a || !it) continue;
    if (isNaN(q) || q < 0){ F.msg = `${it.code}: type a quantity of 0 or more.`; F.bad = true; render(); return; }
    if (!q) continue;
    const qp = qtyProb(it, q); if (qp){ F.msg = `${it.code}: ${qp}`; F.bad = true; render(); return; }
    if (q > a.left + 1e-9){ F.msg = `${it.code}: only ${fmtQty(a.left)} is left to ship on ${o.no}.`; F.bad = true; render(); return; }
    if (q > a.have + 1e-9){ F.msg = `${it.code}: only ${fmtQty(a.have)} is in stock at ${dimLabel(locById(o.loc))} and not already shipped. Ship less, or receive more first.`; F.bad = true; render(); return; }
    lines.push({l:r.l, q});
  }
  if (!lines.length){ F.msg = "Type the quantity going out on at least one line."; F.bad = true; render(); return; }
  if (!f.date){ F.msg = "Choose the date it ships."; F.bad = true; render(); return; }
  const s = {id:uid(), no:fulNextNo(), so:o.id, date:f.date, lines, carrier:String(f.carrier).trim(), track:String(f.track).trim(), memo:String(f.memo).trim()};
  ships().push(s); F.form = null; F.msg = `Recorded shipment ${s.no} for ${o.no}. Print its packing slip from Shipments below; Make invoice now fills in what’s shipped.`; F.bad = false;
  persist(); render();
}
// Packing slip: a page with no scripts, printed through a hidden frame.
function fulSlipHtml(s){
  const o = ordById(s.so), p = o && partyById(o.party), B = books.brand || {}; if (!o) return "";
  const sh = fulShipped(o), lineOf = id => o.lines.find(l => l.id === id);
  const to = p ? [p.name, ...(partyShipLines(p).length ? partyShipLines(p) : addrLines(p.bill))] : [];
  const rows = s.lines.map(r => { const l = lineOf(r.l) || {}, it = itemById(l.item) || {}; return `<tr><td>${esc(it.code || "")}</td><td>${esc(l.desc || it.name || "")}</td><td class="n">${fmtQty(l.q || 0)}</td><td class="n"><b>${fmtQty(r.q)}</b></td><td class="n">${fmtQty(Math.max(0, (l.q || 0) - (sh.get(r.l) || 0)))}</td></tr>`; }).join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Packing slip ${esc(s.no)}</title><style>
    body{font:13px/1.45 Helvetica,Arial,sans-serif;color:#1c2321;margin:36px}h1{font-size:22px;margin:0 0 4px;color:${esc(B.color || "#1f6f54")}}
    .top{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:22px}.muted{color:#6b7570}
    table{width:100%;border-collapse:collapse;margin-top:18px}th,td{padding:7px 6px;border-bottom:1px solid #dfe5e2;text-align:left}th{font-size:11px;color:#6b7570;text-transform:uppercase}.n{text-align:right}
    .cols{display:flex;gap:60px}</style></head><body>
    <div class="top"><div>${B.logo ? `<img src="${esc(B.logo)}" alt="" style="max-height:60px;max-width:200px;display:block;margin-bottom:8px">` : ""}<strong>${esc(books.company || "")}</strong></div>
      <div style="text-align:right"><h1>Packing slip</h1><div>${esc(s.no)}</div><div class="muted">${fmtDate(s.date)}</div></div></div>
    <div class="cols"><div><div class="muted">Ship to</div>${to.map(t => `<div>${esc(t)}</div>`).join("")}</div>
      <div><div class="muted">Order</div><div>${esc(o.no)}${o.vc ? ` (PO ${esc(o.vc)})` : ""}</div>${s.carrier ? `<div class="muted" style="margin-top:6px">Carrier</div><div>${esc(s.carrier)}${s.track ? `, ${esc(s.track)}` : ""}</div>` : ""}</div></div>
    <table><thead><tr><th>SKU</th><th>Description</th><th class="n">Ordered</th><th class="n">This shipment</th><th class="n">Still to come</th></tr></thead><tbody>${rows}</tbody></table>
    ${s.memo ? `<p>${esc(s.memo)}</p>` : ""}</body></html>`;
}
function fulPrint(id){
  const s = ships().find(x => x.id === id); if (!s) return;
  const f = document.createElement("iframe"); f.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0"; f.setAttribute("aria-hidden", "true");
  document.body.appendChild(f); const d = f.contentDocument; d.open(); d.write(fulSlipHtml(s)); d.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } finally { setTimeout(() => f.remove(), 1000); } }, 250);
}
/* ---------- Drop ship ---------- */
function fulDsOpen(id){
  const o = ordById(id); if (!o) return; const F = fulState(), last = ordLastBuys();
  F.form = null; F.msg = "";
  F.ds = {so:o.id, v:"", rows:fulDsRows(o).map(r => { const c = buyCost(itemById(r.l.item), TODAY, (last.get(r.l.item) || {}).cost); return {l:r.l.id, on:true, p:c ? centsToInput(c) : ""}; })};
  const vs = new Set(F.ds.rows.map(r => (last.get(o.lines.find(l => l.id === r.l).item) || {}).vendor).filter(Boolean)); if (vs.size === 1) F.ds.v = [...vs][0];
  render(); scrollTo(0, 0);
}
function fulDsSave(){
  const F = fulState(), f = F.ds, o = f && ordById(f.so); if (!o) return;
  const v = partyById(f.v); if (!v || v.kind !== "vendor"){ F.msg = "Choose the vendor who ships to the customer."; F.bad = true; render(); return; }
  const okRows = new Set(fulDsRows(o).map(r => r.l.id)), lines = [];
  for (const r of f.rows.filter(r => r.on)){
    const l = o.lines.find(x => x.id === r.l), it = l && itemById(l.item); if (!l || !it || !okRows.has(l.id)) continue;
    const p = parseAmt(r.p); if (isNaN(p) || p < 0){ F.msg = `${it.code}: type the cost per unit.`; F.bad = true; render(); return; }
    lines.push({l, it, p});
  }
  if (!lines.length){ F.msg = "Tick at least one line to drop ship."; F.bad = true; render(); return; }
  const c = partyById(o.party), po = {id:uid(), kind:"po", no:ordNextNo("po"), party:v.id, date:TODAY, due:o.due || "", memo:`Drop ship to ${c ? c.name : "the customer"} for ${o.no}`, loc:o.loc, dept:o.dept, status:"open", ds:o.id,
    lines:lines.map(x => ({id:"l" + uid(), item:x.it.id, desc:x.l.desc || x.it.name, q:x.l.q, p:x.p, dsl:soKey(o, x.l)}))};
  orders().push(po); for (const x of lines) x.l.ds = po.id;
  F.ds = null; F.msg = `Made purchase order ${po.no} to ${v.name}, shipping straight to ${c ? c.name : "the customer"}. Email it from Inventory, Purchase orders. When the bill comes, Make bill on it; then invoice the customer from ${o.no}.`; F.bad = false;
  persist(); render();
}
/* ---------- Invoicing from a sales order with shipments or drop-ship lines ---------- */
const soConvertBase = soConvert;
soConvert = function(o){
  const dsAny = o.lines.some(l => fulDs(o, l)), shipped = fulShipsOf(o).length > 0;
  if (!dsAny && !shipped) return soConvertBase(o);
  const P = soProgress(o), sh = fulShipped(o), billed = soShipped("", "pol"), stock = stockSums(TODAY, o.loc), used = new Map(), lines = [], wait = [];
  for (const r of P.rows){
    if (r.left <= 0) continue;
    const it = r.l.item ? itemById(r.l.item) : null; if (r.l.item && !it) continue;
    let q = r.left;
    if (it){
      const ds = fulDs(o, r.l);
      if (ds) q = Math.min(r.left, Math.max(0, (billed.get(soKey(ds.po, ds.pl)) || 0) - r.done));
      else if (shipped) q = Math.min(r.left, Math.max(0, (sh.get(r.l.id) || 0) - r.done));
      else { const have = Math.max(0, ((stock.get(it.id + "|" + o.loc) || {q:0}).q) - (used.get(it.id) || 0)); q = Math.min(r.left, have); used.set(it.id, (used.get(it.id) || 0) + q); }
      if (!unitDec(it.unit)) q = Math.floor(q + 1e-9);
      if (q < r.left) wait.push(`${it.code} ${fmtQty(r.left - q)}${ds ? ` (drop ship, ${ds.po.no} not billed yet)` : shipped ? " (not shipped yet)" : ""}`);
      if (q <= 0) continue;
    }
    lines.push({t:it ? itemLabel(it) : "", a:it ? "" : (r.l.a || ""), desc:it ? "" : r.l.desc, q:String(q), p:String(r.l.p / 100), loc:o.loc, dept:o.dept, sol:soKey(o, r.l)});
  }
  const S = ordState();
  if (!lines.length){ S.msg = ""; S.done = `Nothing on sales order ${o.no} is ready to invoice: ${wait.join(", ")}.`; render(); return; }
  const D = newDoc("ar", o.party);
  D.memo = o.memo || ""; D.loc = o.loc; D.dept = o.dept; D.fromOrd = o.id; if (o.vc) D.po = o.vc;
  D.lines = [...lines, blankDocLine({loc:o.loc, dept:o.dept})];
  ui.doc = D; ui.docDone = `Filled in from sales order ${o.no} with what’s ${shipped ? "shipped" : "ready"}${wait.length ? `. Still to come: ${wait.join(", ")}` : ""}. Check it and save.`;
  go("documents"); scrollTo(0, 0);
};
// Drop-ship lines aren't held in your stock: not committed, and their purchase orders aren't stock on order.
const soCommittedBase = soCommitted;
soCommitted = function(loc = ""){
  const m = soCommittedBase(loc);
  for (const o of orders()) if (o.kind === "so" && ordStatus(o) === "open" && (!loc || o.loc === loc))
    for (const r of soProgress(o).rows) if (r.l.item && r.left > 0 && fulDs(o, r.l)){ const n = (m.get(r.l.item) || 0) - r.left; if (n > 1e-9) m.set(r.l.item, n); else m.delete(r.l.item); }
  return m;
};
const ordOnOrderBase = ordOnOrder;
ordOnOrder = function(loc = ""){
  const m = ordOnOrderBase(loc);
  for (const o of orders()) if (o.kind === "po" && o.ds && ordStatus(o) === "open" && (!loc || o.loc === loc))
    for (const r of soProgress(o).rows) if (r.l.item && r.left > 0){ const n = (m.get(r.l.item) || 0) - r.left; if (n > 1e-9) m.set(r.l.item, n); else m.delete(r.l.item); }
  return m;
};
const soStatusHtmlBase = soStatusHtml;
soStatusHtml = function(o){
  let h = soStatusHtmlBase(o);
  if (o.kind === "so"){
    const sh = fulShipped(o), items = o.lines.filter(l => l.item && !fulDs(o, l)), q = items.reduce((t, l) => t + l.q, 0), s = items.reduce((t, l) => t + Math.min(l.q, sh.get(l.id) || 0), 0);
    if (fulShipsOf(o).length) h += ` ${stPill(s >= q - 1e-9 ? "Shipped" : `Shipped ${fmtQty(s)} of ${fmtQty(q)}`, s >= q - 1e-9 ? "ok" : "warn")}`;
    const dss = [...new Set(o.lines.map(l => fulDs(o, l)).filter(Boolean).map(d => d.po))];
    if (dss.length) h += ` ${dss.map(po => stPill(`Drop ship ${po.no}`, "muted")).join(" ")}`;
  } else if (o.ds && ordById(o.ds)) h += ` ${stPill(`Drop ship for ${ordById(o.ds).no}`, "muted")}`;
  return h;
};
// Sales orders shipped and not yet invoiced.
function fulToInvoice(){
  return orders().filter(o => o.kind === "so" && ordStatus(o) === "open" && fulShipsOf(o).length && (() => { const sh = fulShipped(o); return soProgress(o).rows.some(r => r.l.item && (sh.get(r.l.id) || 0) > r.done + 1e-9); })());
}
/* ---------- Page pieces ---------- */
function fulFormHtml(){
  const F = fulState(), f = F.form, o = f && ordById(f.so); if (!o) return "";
  const rows = new Map(fulRows(o).map(r => [r.l.id, r])), c = partyById(o.party);
  return `<section class="panel stack"><h2>Ship ${esc(o.no)} <span class="hint">${esc(c ? c.name : "")}</span></h2>
    <div class="fields hdr"><label><span class="lbl">Ship date${REQ}</span><input type="date" data-ful="date" value="${esc(f.date)}"></label>
      <label><span class="lbl">Carrier</span><input data-ful="carrier" value="${esc(f.carrier)}" placeholder="UPS, FedEx, freight"></label>
      <label><span class="lbl">Tracking number</span><input data-ful="track" value="${esc(f.track)}"></label>
      <label style="flex:2"><span class="lbl">Note on the packing slip</span><input data-ful="memo" value="${esc(f.memo)}"></label></div>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Description</th><th>Left to ship</th><th>In stock</th><th>Ship now</th></tr></thead><tbody>
      ${f.rows.map((r, i) => { const a = rows.get(r.l); if (!a) return ""; const it = itemById(a.l.item); return `<tr><td class="l">${esc(it.code)}</td><td class="l">${esc(a.l.desc || it.name)}</td><td class="amt">${fmtQty(a.left)}</td><td class="amt">${fmtQty(a.have)}</td><td><input inputmode="decimal" data-ful-q="${i}" value="${esc(r.q)}" style="width:7em;text-align:right" aria-label="Quantity of ${esc(it.code)} to ship"></td></tr>`; }).join("")}
    </tbody></table></div>
    <p class="hint" style="margin:0">A shipment posts nothing: stock and cost of sales leave the books when you invoice it. In stock is what’s at ${esc(dimLabel(locById(o.loc)))} less what other shipments have sent and not yet invoiced.</p>
    <div class="form-foot"><button class="btn" data-act="ful-cancel">Cancel</button><button class="btn primary" data-act="ful-save">Save shipment</button></div></section>`;
}
function fulDsHtml(){
  const F = fulState(), f = F.ds, o = f && ordById(f.so); if (!o) return "";
  const c = partyById(o.party), dest = c ? [c.name, ...(partyShipLines(c).length ? partyShipLines(c) : addrLines(c.bill))].join(", ") : "";
  return `<section class="panel stack"><h2>Drop ship from ${esc(o.no)}</h2>
    <div class="fields hdr"><label><span class="lbl">Vendor${REQ}</span><select data-ful-ds="v"><option value="">Choose vendor</option>${pickParties("vendor", f.v).map(p => `<option value="${p.id}" ${p.id === f.v ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label></div>
    <p class="hint" style="margin:0">Ships to: ${esc(dest) || "the customer has no address yet"}</p>
    <div class="st-wrap"><table class="ledger"><thead><tr><th></th><th class="l">SKU</th><th class="l">Description</th><th>Quantity</th><th>Cost per unit</th></tr></thead><tbody>
      ${f.rows.map((r, i) => { const l = o.lines.find(x => x.id === r.l), it = l && itemById(l.item); if (!it) return ""; return `<tr><td><input type="checkbox" data-ful-on="${i}" ${r.on ? "checked" : ""} aria-label="Drop ship ${esc(it.code)}"></td><td class="l">${esc(it.code)}</td><td class="l">${esc(l.desc || it.name)}</td><td class="amt">${fmtQty(l.q)}</td><td><input inputmode="decimal" data-ful-p="${i}" value="${esc(r.p)}" style="width:8em;text-align:right" aria-label="Cost of ${esc(it.code)}"></td></tr>`; }).join("")}
    </tbody></table></div>
    <div class="form-foot"><button class="btn" data-act="ful-cancel">Cancel</button><button class="btn primary" data-act="ful-ds-save">Make purchase order</button></div></section>`;
}
function fulShipsHtml(){
  const list = ships().filter(s => ordById(s.so)).slice(-15).reverse(); if (!list.length) return "";
  return `<details class="fold" data-fold="ful-ships" ${foldOpen("ful-ships") ? "open" : ""}><summary><h2 style="display:inline">Shipments</h2> <span class="hint">(${ships().length})</span></summary>
    <div class="st-wrap" style="margin-top:10px"><table class="ledger"><thead><tr><th class="l">No.</th><th>Date</th><th class="l">Order</th><th class="l">Items</th><th class="l">Carrier</th><th></th></tr></thead><tbody>
    ${list.map(s => { const o = ordById(s.so), c = partyById(o.party); return `<tr><td class="l"><strong>${esc(s.no)}</strong></td><td>${fmtDate(s.date, true)}</td><td class="l">${esc(o.no)} <span class="hint">${esc(c ? c.name : "")}</span></td><td class="l">${s.lines.map(r => { const l = o.lines.find(x => x.id === r.l); return `${esc((itemById(l && l.item) || {}).code || "")} × ${fmtQty(r.q)}`; }).join(", ")}</td><td class="l">${esc(s.carrier)}${s.track ? ` <span class="hint">${esc(s.track)}</span>` : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="ful-print" data-id="${s.id}">Packing slip</button>`, [rmItem("ful-del", s.id, "Delete", "", "danger")], `More actions for ${s.no}`)}</td></tr>`; }).join("")}
    </tbody></table></div></details>`;
}
X.ordMenu.push((o, s) => s !== "open" || o.kind !== "so" ? "" : (fulCanShip(o) ? rmItem("ful-open", o.id, "Ship") : "") + (fulCanDs(o) ? rmItem("ful-ds", o.id, "Drop ship") : ""));
X.ordPanel.push(S => {
  if (S.tab !== "so" && !(S.tab === "po" && fulState().msg)) return "";
  const F = fulState();
  return `${F.msg ? `<p class="msg ${F.bad ? "bad" : "ok"}" style="margin:0">${esc(F.msg)}</p>` : ""}${S.tab === "so" ? `${F.form ? fulFormHtml() : ""}${F.ds ? fulDsHtml() : ""}${ships().length ? `<section class="panel stack">${fulShipsHtml()}</section>` : ""}` : ""}`;
});
X.forms.push(() => { const F = ui.x && ui.x.ful; return F ? [F.form && ["shipment", F.form], F.ds && ["drop-ship order", F.ds]].filter(Boolean) : []; });
X.attention.push(att => { const n = fulToInvoice().length; if (n) att.push(["go:orders:so", `${plural(n, "sales order has", "sales orders have")} shipments not yet invoiced`, null]); });
X.persist.push(() => { if (books && books.ships && books.ships.some(s => !ordById(s.so))) books.ships = books.ships.filter(s => ordById(s.so)); });
X.act["ful-open"] = b => fulOpen(b.dataset.id);
X.act["ful-ds"] = b => fulDsOpen(b.dataset.id);
X.act["ful-cancel"] = () => { const F = fulState(); F.form = null; F.ds = null; F.msg = ""; render(); };
X.act["ful-save"] = () => fulSave();
X.act["ful-ds-save"] = () => fulDsSave();
X.act["ful-print"] = b => fulPrint(b.dataset.id);
X.act["ful-del"] = b => { if (!armed(b)) return; const s = ships().find(x => x.id === b.dataset.id); if (!s) return; books.ships = ships().filter(x => x !== s); const F = fulState(); F.msg = `Deleted shipment ${s.no}.`; F.bad = false; persist(); render(); };
X.input.push(t => {
  const F = fulState();
  if (t.dataset.ful && F.form){ F.form[t.dataset.ful] = t.value; return true; }
  if (t.dataset.fulQ !== undefined && F.form){ F.form.rows[+t.dataset.fulQ].q = t.value; return true; }
  if (t.dataset.fulP !== undefined && F.ds){ F.ds.rows[+t.dataset.fulP].p = t.value; return true; }
  return false;
});
X.change.push(t => {
  const F = fulState();
  if (t.dataset.fulOn !== undefined && F.ds){ F.ds.rows[+t.dataset.fulOn].on = t.checked; return true; }
  if (t.dataset.fulDs && F.ds){ F.ds[t.dataset.fulDs] = t.value; render(); return true; }
  return false;
});
