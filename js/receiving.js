"use strict";
/* ---------- Receiving and goods in transit (Inventory, view "receiving") ----------
   A purchase order with rcv: true ("Receive the goods separately" on the PO form; not drop-ship ones) is received and billed
   on their own, in either order. Each PO line's key is "<order id>:<line id>".
   - Receiving (rvSave) posts an entry e.rcv {no RCV-0001, po}: the item comes into stock at the PO's location on the day it
     arrived (a plain stock line with rpol = the key, plus lot, serial numbers and bin captured at the dock). Units already
     billed come out of "Inventory in transit" at what the bill charged (credit line with rt = qty); the rest are owed to
     "Goods received not billed" at the PO's cost (credit line with rg = qty). Standard-cost items come in at standard and
     the difference goes to Purchase price variance.
   - Billing a line made from such a PO (rvBillLines, from saveDraft) posts no stock: units received and not billed clear
     Goods received not billed at what they were received at (line with item, rq = qty, pol), the difference from the bill's
     price going to Purchase price variance (ppv line sharing pvg, added back by cmPvOf); units not yet received go to
     Inventory in transit at the bill's price (line with item, tq = qty, pol). soShipped counts rq and tq as billed.
   rvStats() adds these up per key: received R, to GRNI RG/RGV, from transit RT/RTV, billed against GRNI BG/BGV, billed into
   transit BT/TV. ordStatus is wrapped (done only when every item is billed and received), and so are ordOnOrder (on order
   = not yet received), ordConvert and soStatusHtml. Bills don't ask for lots or serial numbers on these lines; receiving does. */
const rvZ = () => ({R:0, RG:0, RGV:0, RT:0, RTV:0, BG:0, BGV:0, BT:0, TV:0});
const rv4 = n => Math.round(n * 10000) / 10000;
const rvPol = pol => { if (!pol) return null; const o = ordById(String(pol).split(":")[0]); return o && o.kind === "po" && o.rcv ? o : null; };
const rvGrni = () => acctEnsure("Goods received not billed", "liab-op");
const rvTransit = () => acctEnsure("Inventory in transit", "asset-op");
let rvMemo = null;
function rvStats(exceptId = ""){
  const ck = `${books.savedAt}|${books.entries.length}`;
  if (!exceptId && rvMemo && rvMemo.k === ck && rvMemo.b === books) return rvMemo.m;
  const m = new Map(), get = k => m.get(k) || (m.set(k, rvZ()), m.get(k));
  for (const e of books.entries){
    if (e.id === exceptId) continue;
    for (const l of e.lines){
      if (l.rpol){ const s = get(l.rpol); if (l.qty > 0) s.R += l.qty; if (l.rg){ s.RG += l.rg; s.RGV += l.c - l.d; } if (l.rt){ s.RT += l.rt; s.RTV += l.c - l.d; } }
      else if (l.pol && (l.rq || l.tq)){ const s = get(l.pol); if (l.rq){ s.BG += l.rq; s.BGV += l.d - l.c; } if (l.tq){ s.BT += l.tq; s.TV += l.d - l.c; } }
    }
  }
  if (!exceptId) rvMemo = {k:ck, b:books, m};
  return m;
}
// Each item line of a PO with what has been received: [{l, key, s, rec, left}].
function rvRows(o, st = rvStats()){
  return o.lines.filter(l => l.item && l.id).map(l => { const key = soKey(o, l), s = st.get(key) || rvZ(); return {l, key, s, rec:rv4(s.R), left:rv4(l.q - s.R)}; });
}
// Tolerance for price differences on received goods (books.paTol {amt cents, pct}): a difference is spread onto stock only when it
// is over both the amount and that percentage of the received value. Both zero spreads every difference.
const paTol = () => ({amt:500, pct:1, ...(books.paTol || {})});
const paOver = (diff, base) => { const T = paTol(); return Math.abs(diff) > T.amt && Math.abs(diff) > Math.abs(base) * T.pct / 100; };
// The lines a bill's item row posts when it comes from a PO that is received separately.
function rvBillLines(d, r, it, line){
  const o = rvPol(r.pol); if (!o) return cmBillLines(r, it, d.date, line);
  const s = rvStats(d.id || "").get(r.pol) || rvZ(), openG = rv4(s.RG - s.BG), qG = Math.min(r.iq, Math.max(0, openG)), qT = rv4(r.iq - qG);
  const base = {loc:line.loc, dept:line.dept, item:r.item, pol:r.pol, m:line.m}, out = [];
  const aG = qT > 0 ? Math.round(r.amt * qG / r.iq) : r.amt, aT = r.amt - aG;
  if (qG > 0){
    const openV = s.RGV - s.BGV, vG = Math.abs(qG - openG) < 1e-9 ? openV : Math.round(qG * openV / openG), g = "p" + uid();
    out.push({a:rvGrni().id, d:vG, c:0, ...base, rq:qG, pvg:g});
    const diff = aG - vG;
    // FIFO and average-cost items: a difference over the tolerance goes onto the stock still on hand and cost of sales for the
    // rest (revalueInventory splits it); smaller ones, and standard-cost items, go to Purchase price variance.
    if (diff && cmOn(it, d.date).cm !== "std" && paOver(diff, vG)){
      out.push({a:it.inv || invDefaults().inv, d:diff > 0 ? diff : 0, c:diff < 0 ? -diff : 0, loc:line.loc, dept:line.dept, item:r.item, auto:"pa", ag:g, pvg:g, ppv:true, pap:r.pol, paq:qG, pad:diff, m:`Price adjustment, ${it.code}`});
      out.push({a:it.cogs || invDefaults().cogs, d:0, c:0, loc:line.loc, dept:line.dept, item:r.item, auto:"pac", ag:g, pvg:g, ppv:true, m:`Price adjustment on stock sold, ${it.code}`});
    } else if (diff) out.push({a:cmVarAcct().id, d:diff > 0 ? diff : 0, c:diff < 0 ? -diff : 0, loc:line.loc, dept:line.dept, pvg:g, ppv:true, m:`Price variance, ${it.code}`});
  }
  if (qT > 0) out.push({a:rvTransit().id, d:aT, c:0, ...base, tq:qT});
  return out;
}
const rvReceipts = () => books.entries.filter(e => e.rcv);
function rvNextNo(){ const n = rvReceipts().reduce((m, e) => { const x = /^RCV-(\d+)$/.exec(e.rcv.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "RCV-" + String(n + 1).padStart(4, "0"); }
const rvSt = () => (ui.x ||= {}).rv || (ui.x.rv = {tab:"to", form:null, msg:"", bad:false});
function rvFail(m){ const S = rvSt(); S.msg = m; S.bad = true; render(); }
function rvOpen(id){
  const o = ordById(id); if (!o) return;
  const S = rvSt(), rows = {};
  for (const r of rvRows(o)) if (r.left > 0) rows[r.l.id] = {q:String(r.left), lot:"", sn:"", bin:binDef(r.l.item, o.loc) || ""};
  S.tab = "to"; S.form = {po:o.id, date:TODAY, rows}; S.msg = ""; S.bad = false;
}
function rvSave(){
  const S = rvSt(), f = S.form, o = f && ordById(f.po); if (!o) return;
  if (!f.date) return rvFail("Choose the date the goods arrived.");
  if (isLocked(f.date)) return rvFail(lockErr(f.date));
  const st = rvStats(), lines = [], seen = new Set(), dims = {loc:o.loc, dept:o.dept}; let n = 0;
  for (const r of rvRows(o, st)){
    const F = f.rows[r.l.id] || {}, it = itemById(r.l.item); if (!it || !String(F.q || "").trim()) continue;
    const q = parseQty(F.q); if (isNaN(q) || q < 0) return rvFail(`${it.code}: enter the quantity received as a number.`);
    if (!q) continue;
    if (q > r.left + 1e-9) return rvFail(`${it.code}: ${fmtQty(r.left)} ${r.left === 1 ? "is" : "are"} still to come on ${o.no}. Receive no more than that, or change the purchase order first.`);
    if (qtyProb(it, q)) return rvFail(`${qtyProb(it, q)}.`);
    const lot = String(F.lot || "").trim(); if (it.lots && !lot) return rvFail(`${it.code}: enter the lot number.`);
    let sns = []; if (it.serial){ sns = snParse(F.sn); const p = snLineProb({kind:"ap", date:f.date, id:""}, it, q, o.loc, sns, seen); if (p) return rvFail(p.charAt(0).toUpperCase() + p.slice(1) + "."); }
    const s = r.s, openT = rv4(s.BT - s.RT), qa = Math.min(q, Math.max(0, openT)), qb = rv4(q - qa);
    const va = qa > 0 ? (Math.abs(qa - openT) < 1e-9 ? s.TV - s.RTV : Math.round(qa * (s.TV - s.RTV) / openT)) : 0, vb = Math.round(qb * r.l.p), val = va + vb;
    const cm = cmOn(it, f.date), invV = cm.cm === "std" && cm.std > 0 ? Math.round(q * cm.std) : val;
    lines.push({a:it.inv || invDefaults().inv, d:invV, c:0, ...dims, rpol:r.key, item:it.id, qty:q, m:it.name, ...(lot ? {lot} : {}), ...(sns.length ? {sn:sns} : {}), ...(F.bin && binById(F.bin) ? {bin:F.bin} : {})});
    if (qa > 0) lines.push({a:rvTransit().id, d:0, c:va, ...dims, rpol:r.key, rt:qa, m:`From in transit, ${it.code}`});
    if (qb > 0) lines.push({a:rvGrni().id, d:0, c:vb, ...dims, rpol:r.key, rg:qb, m:`Received, not billed, ${it.code}`});
    if (invV !== val) lines.push({a:cmVarAcct().id, d:val > invV ? val - invV : 0, c:val < invV ? invV - val : 0, ...dims, m:`Price variance, ${it.code}`});
    n++;
  }
  if (!n) return rvFail("Enter what arrived on at least one line.");
  const v = partyById(o.party), no = rvNextNo();
  books.entries.push({id:uid(), no:nextJeNo(), date:f.date, memo:`Received on ${o.no}${v ? ", " + v.name : ""}`, lines, rcv:{no, po:o.id}}); sortEntries(books.entries);
  S.form = null; S.msg = `Received ${plural(n, "line", "lines")} on ${o.no} as ${no}.${rvRows(o).some(r => r.left > 0) ? " The rest stays to come." : ""}`; S.bad = false;
  persist(); render();
}
function rvDelete(b){
  const e = books.entries.find(x => x.id === b.dataset.id && x.rcv); if (!e) return;
  if (isLocked(e.date)) return rvFail(lockErr(e.date));
  const st = rvStats(e.id);
  for (const l of e.lines) if (l.rg){ const s = st.get(l.rpol) || rvZ(); if (s.RG < s.BG - 1e-9) return rvFail(`${e.rcv.no} has been billed, so it can’t be deleted. Delete or change the bill first.`); }
  if (!armed(b)) return;
  books.entries = books.entries.filter(x => x !== e); const S = rvSt(); S.msg = `Deleted ${e.rcv.no}.`; S.bad = false; persist(); render();
}
// Open amounts per PO line: what's received and not billed, and what's billed and not received.
function rvOpenLines(){
  const st = rvStats(), out = [];
  for (const o of orders()) if (o.kind === "po" && o.rcv) for (const r of rvRows(o, st)){
    const g = rv4(r.s.RG - r.s.BG), t = rv4(r.s.BT - r.s.RT);
    const first = rvReceipts().filter(e => e.lines.some(l => l.rpol === r.key && l.rg)).map(e => e.date).sort()[0] || "";
    const bills = books.entries.filter(e => e.inv && e.lines.some(l => l.pol === r.key && l.tq)).map(e => e.inv.no);
    if (g > 0) out.push({k:"grni", o, r, q:g, v:r.s.RGV - r.s.BGV, first});
    if (t > 0) out.push({k:"transit", o, r, q:t, v:r.s.TV - r.s.RTV, bills});
  }
  return out;
}
const rvAcctBal = name => { const a = postable().find(x => keyOf(x.name) === keyOf(name)); if (!a) return 0; let t = 0; for (const e of books.entries) for (const l of e.lines) if (l.a === a.id) t += l.d - l.c; return t; };
function rvFormField(f){
  return `<label class="check" style="grid-column:span 2" title="Record the goods when they arrive, and bill them before or after"><input type="checkbox" data-of-rcv ${f.rcv ? "checked" : ""}> Receive the goods separately from the bill</label>`;
}
// Receiving can be turned on before anything is billed, and off while nothing has gone through it.
function rvFormProb(f, o){
  if (!o || !!o.rcv === !!f.rcv) return "";
  if (f.rcv && o.ds) return "Drop-ship purchase orders go straight to the customer, so they aren’t received.";
  if (f.rcv && soInvoices(o).length) return `Bills made from ${o.no} already brought the goods into stock. Receiving can only be turned on before the first bill.`;
  const used = books.entries.some(e => e.lines.some(l => (l.rpol || l.pol || "").startsWith(o.id + ":") && (l.rpol || l.rq || l.tq)));
  if (!f.rcv && used) return `Goods on ${o.no} have been received or billed through receiving, so it stays on.`;
  return "";
}
function renderReceiving(){
  const S = rvSt(), tabs = [["to", "To receive"], ["grni", "Received, not billed"], ["transit", "In transit"], ["hist", "Receipts"]], m = v => NF.format(Math.round(v) / 100);
  const vname = o => (partyById(o.party) || {}).name || "";
  const head = `<div class="seg sub-tabs" role="group" aria-label="Receiving">${tabs.map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="rv-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}">${esc(S.msg)}</p>` : ""}`;
  let body = "";
  if (S.tab === "to"){
    const f = S.form, o = f && ordById(f.po);
    const form = o ? `<section class="panel stack" id="rv-form"><h2>Receive ${esc(o.no)}, ${esc(vname(o))}</h2>
      <div class="fields hdr" style="margin:0"><label><span class="lbl">Date received${REQ}</span><input type="date" data-rv-date value="${esc(f.date)}"></label><label>Location<input value="${esc(dimLabel(locById(o.loc)))}" disabled></label></div>
      <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="amt">Ordered</th><th class="amt">Received</th><th class="amt">Receiving now</th><th class="l">Lot, serial numbers, bin</th></tr></thead><tbody>
      ${rvRows(o).filter(r => r.left > 0).map(r => { const it = itemById(r.l.item), F = f.rows[r.l.id] || {};
        return `<tr><td class="l">${esc(it.code)}</td><td class="l">${esc(it.name)}</td><td class="amt">${fmtQty(r.l.q)}</td><td class="amt">${fmtQty(r.rec)}</td>
          <td class="amt"><input class="amt" style="width:7em" inputmode="decimal" data-rv-row="${r.l.id}" data-k="q" value="${esc(F.q || "")}" aria-label="Receiving now, ${esc(it.code)}"></td>
          <td class="l">${it.lots ? `<input data-rv-row="${r.l.id}" data-k="lot" value="${esc(F.lot || "")}" placeholder="Lot number (required)" aria-label="Lot number, ${esc(it.code)}">` : ""}
            ${it.serial ? `<input data-rv-row="${r.l.id}" data-k="sn" value="${esc(F.sn || "")}" placeholder="Serial numbers, separated by commas" aria-label="Serial numbers, ${esc(it.code)}" style="min-width:16em">` : ""}
            ${binsAt(o.loc).length ? `<select data-rv-row="${r.l.id}" data-k="bin" aria-label="Bin, ${esc(it.code)}">${binOpts(o.loc, F.bin || "", "Default bin")}</select>` : ""}</td></tr>`; }).join("")}</tbody></table></div>
      <p class="hint" style="margin:0">Stock comes in today at the purchase order’s cost, owed to Goods received not billed until the bill arrives, or out of Inventory in transit for units already billed. Leave a line blank if it hasn’t arrived.</p>
      <div class="row"><button class="btn primary" data-act="rv-save">Receive</button><button class="btn" data-act="rv-cancel">Cancel</button></div></section>` : "";
    const open = orders().filter(x => x.kind === "po" && x.rcv && ordStatus(x) === "open" && !x.wait && rvRows(x).some(r => r.left > 0)).sort((a, b) => (a.due || a.date).localeCompare(b.due || b.date));
    body = `${form}<section class="panel stack"><h2>Purchase orders to receive</h2>
      <p class="hint" style="margin:0">Purchase orders with Receive the goods separately ticked. Receive what arrives; bill before or after, from Inventory, Purchase orders.</p>
      ${open.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">PO</th><th class="l">Vendor</th><th>Date</th><th>Expected</th><th class="amt">Still to come</th><th></th></tr></thead><tbody>
        ${open.map(x => { const rows = rvRows(x), left = rows.reduce((t, r) => t + Math.max(0, r.left), 0);
          return `<tr><td class="l">${poLink(x)}</td><td class="l">${esc(vname(x))}</td><td>${fmtDate(x.date)}</td><td>${x.due ? fmtDate(x.due) : ""}</td><td class="amt">${fmtQty(left)}</td><td><button class="btn" data-act="rv-open" data-id="${x.id}">Receive</button></td></tr>`; }).join("")}</tbody></table></div>`
        : emptyState("Nothing to receive", "Tick Receive the goods separately on a purchase order to receive it here.", "")}</section>`;
  } else if (S.tab === "grni" || S.tab === "transit"){
    const g = S.tab === "grni", list = rvOpenLines().filter(x => x.k === S.tab), tot = list.reduce((t, x) => t + x.v, 0);
    const name = g ? "Goods received not billed" : "Inventory in transit", bal = rvAcctBal(name) * (g ? -1 : 1);
    body = `<section class="panel stack"><h2>${g ? "Received, not billed" : "In transit"}</h2>
      <p class="hint" style="margin:0">${g ? "Goods that arrived and haven’t been billed yet, at the purchase order’s cost. The total should match the Goods received not billed account." : "Goods billed and not yet received, at the bill’s price. The total should match the Inventory in transit account."}</p>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">PO</th><th class="l">Vendor</th><th class="l">SKU</th><th>${g ? "First received" : "Bills"}</th><th class="amt">Quantity</th><th class="amt">Value</th>${g ? "<th></th>" : ""}</tr></thead><tbody>
        ${list.map(x => `<tr><td class="l">${poLink(x.o)}</td><td class="l">${esc(vname(x.o))}</td><td class="l">${esc((itemById(x.r.l.item) || {}).code || "")}</td><td>${g ? `${fmtDate(x.first)}${x.first && x.first < addDays(TODAY, -30) ? ` ${stPill("Over 30 days", "warn")}` : ""}` : esc(x.bills.join(", "))}</td>
          <td class="amt">${fmtQty(x.q)}</td><td class="amt">${m(x.v)}</td>${g ? `<td>${ordStatus(x.o) === "open" && !soProgress(x.o).full ? `<button class="btn" data-act="ord-convert" data-id="${x.o.id}">Make bill</button>` : ""}</td>` : ""}</tr>`).join("")}</tbody>
        <tfoot><tr><td class="l" colspan="5"><b>Total</b></td><td class="amt"><b>${m(tot)}</b></td>${g ? "<td></td>" : ""}</tr></tfoot></table></div>` : emptyState(g ? "Nothing waiting for a bill" : "Nothing in transit", g ? "Goods received on purchase orders show here until they’re billed." : "Goods billed before they arrive show here until they’re received.", "")}
      <p class="hint" style="margin:0">${esc(name)} account balance: ${m(bal)}${Math.round(bal) !== Math.round(tot) ? ` ${stPill("Doesn’t match", "bad")} Something was posted to the account by hand.` : ""}</p></section>`;
  } else {
    const list = rvReceipts().slice().sort((a, b) => b.date.localeCompare(a.date));
    body = `<section class="panel stack"><h2>Receipts</h2>${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Receipt</th><th>Date</th><th class="l">PO</th><th class="l">Vendor</th><th class="l">Items</th><th></th></tr></thead><tbody>
      ${list.map(e => { const o = ordById(e.rcv.po);
        return `<tr><td class="l"><button class="acct" data-act="edit" data-id="${e.id}" data-je="1">${esc(e.rcv.no)}</button></td><td>${fmtDate(e.date)}</td><td class="l">${poLink(o)}</td><td class="l">${esc(o ? vname(o) : "")}</td>
          <td class="l">${esc(e.lines.filter(l => l.qty > 0).map(l => `${(itemById(l.item) || {}).code || ""} × ${fmtQty(l.qty)}`).join(", "))}</td><td>${rowMenu("", [rmItem("rv-del", e.id, "Delete", "", "danger")])}</td></tr>`; }).join("")}</tbody></table></div>`
      : emptyState("No receipts yet", "Receipts show here once goods on a purchase order are received.", "")}</section>`;
  }
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}${body}</div>`;
}
/* ---------- Purchase orders: status, on order, making bills ---------- */
const rvOrdStatusBase = ordStatus;
ordStatus = function(o){ const s = rvOrdStatusBase(o); return o && o.rcv && s === "done" && rvRows(o).some(r => r.left > 1e-9) ? "open" : s; };
const rvOnOrderBase = ordOnOrder;
ordOnOrder = function(loc = ""){
  const m = rvOnOrderBase(loc), add = (id, q) => { const n = (m.get(id) || 0) + q; if (n > 1e-9) m.set(id, n); else m.delete(id); };
  for (const o of orders()) if (o.kind === "po" && o.rcv && !o.ds && ordStatus(o) === "open" && (!loc || o.loc === loc)){
    for (const r of soProgress(o).rows) if (r.l.item && r.left > 0) add(r.l.item, -r.left);
    for (const r of rvRows(o)) if (r.left > 0) add(r.l.item, r.left);
  }
  return m;
};
const rvConvertBase = ordConvert;
ordConvert = function(id){
  const o = ordById(id);
  if (o && o.rcv && ordStatus(o) === "open" && soProgress(o).full){ const S = ordState(); S.done = ""; S.msg = `Everything on ${o.no} is billed. Receive the rest under Inventory, Receiving.`; render(); return; }
  return rvConvertBase(id);
};
const rvStatusHtmlBase = soStatusHtml;
soStatusHtml = function(o){
  let h = rvStatusHtmlBase(o);
  if (o.kind === "po" && o.rcv){ const rows = rvRows(o), q = rows.reduce((t, r) => t + r.l.q, 0), rec = rows.reduce((t, r) => t + Math.min(r.l.q, r.rec), 0);
    h += ` ${stPill(rec >= q - 1e-9 ? "Received" : rec > 0 ? `Received ${fmtQty(rec)} of ${fmtQty(q)}` : "Not received", rec >= q - 1e-9 ? "ok" : rec > 0 ? "warn" : "muted")}`; }
  return h;
};
VIEWS["receiving"] = "Receiving";
REPORT_DESC["receiving"] = "Receive goods on purchase orders when they arrive, and see what’s received and not billed, or billed and still in transit.";
X.view["receiving"] = renderReceiving;
X.forms.push(() => { const S = ui.x && ui.x.rv; return S && S.form ? [["receipt", S.form]] : []; });
X.ordMenu.push((o, s) => o.kind === "po" && o.rcv && s === "open" && !o.wait && rvRows(o).some(r => r.left > 0) ? rmItem("rv-open", o.id, "Receive") : "");
X.attention.push(att => {
  const old = rvOpenLines().filter(x => x.k === "grni" && x.first && x.first < addDays(TODAY, -30)), pos = new Set(old.map(x => x.o.id));
  if (pos.size) att.push(["go:receiving", `${plural(pos.size, "purchase order was", "purchase orders were")} received over 30 days ago and not billed`, old.reduce((t, x) => t + x.v, 0)]);
});
X.act["rv-tab"] = b => { const S = rvSt(); S.tab = b.dataset.v; S.msg = ""; S.form = null; render(); };
X.act["rv-open"] = b => { rvOpen(b.dataset.id); closeDlg("#ledger"); if (ui.view !== "receiving") go("receiving"); else render(); };
X.act["rv-cancel"] = () => { const S = rvSt(); S.form = null; S.msg = ""; render(); };
X.act["rv-save"] = () => rvSave();
X.act["rv-del"] = b => rvDelete(b);
X.input.push(t => {
  const S = rvSt();
  if (t.dataset.rvRow && S.form && t.tagName === "INPUT"){ (S.form.rows[t.dataset.rvRow] ||= {})[t.dataset.k] = t.value; return true; }
  return false;
});
X.change.push(t => {
  if (t.hasAttribute("data-of-rcv")){ const f = ordState().form; if (f) f.rcv = t.checked; return true; }
  const S = rvSt();
  if (t.hasAttribute("data-rv-date") && S.form){ S.form.date = t.value; return true; }
  if (t.dataset.rvRow && S.form){ (S.form.rows[t.dataset.rvRow] ||= {})[t.dataset.k] = t.value; return true; }
  return false;
});
/* ---------- Price differences on received goods: the tolerance (Inventory, Cost methods) ---------- */
function paTolPanel(){
  const T = paTol(), S = (ui.x ||= {}).paTol || {};
  return `<section class="panel stack" id="pa-tol"><h2>Price differences on received goods</h2>
    <p class="hint" style="margin:0">When a bill charges a different price from the purchase order for goods already received, the difference on FIFO and average-cost items goes onto the stock still on hand from that receipt, and to cost of sales for the units already sold. Differences no bigger than the amount or the percentage below go to Purchase price variance instead. Set both to 0 to spread every difference. Standard-cost items always use Purchase price variance.</p>
    <div class="fields hdr" style="margin:0">
      <label>Tolerance amount<input data-pa-tol="amt" inputmode="decimal" value="${esc(S.amt != null ? S.amt : centsToInput(T.amt))}"></label>
      <label>Tolerance, % of the received value<input data-pa-tol="pct" inputmode="decimal" value="${esc(S.pct != null ? S.pct : String(T.pct))}"></label></div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <p class="hint" style="margin:0">Bills saved from now on use these. Bills already saved keep how they were posted until they’re changed.</p></section>`;
}
X.change.push(t => {
  const k = t.dataset.paTol; if (!k) return false;
  const S = (ui.x ||= {}).paTol = {}, v = k === "amt" ? parseAmt(t.value) : parseFloat(String(t.value).replace(/,/g, ""));
  if (isNaN(v) || v < 0){ S[k] = t.value; S.msg = k === "amt" ? "Enter the amount as a number, 0 or more." : "Enter the percentage as a number, 0 or more."; S.bad = true; render(); return true; }
  books.paTol = {...paTol(), [k]:k === "amt" ? Math.round(v) : Math.round(v * 100) / 100};
  S.msg = "Saved."; S.bad = false; persist(); render(); return true;
});
