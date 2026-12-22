"use strict";
/* ---------- Purchase orders and sales quotes ----------
   Documents that post nothing until they're turned into a bill or an invoice. books.orders:
   [{id, kind "po"|"qt", no, party, date, due (expected on a PO, valid until on a quote), memo, loc, dept, lines:[{item?, a?, desc, q, p (cents)}],
     status "open"|"closed", conv? (the bill or invoice made from it)}].
   An order is done while the entry in conv exists; deleting that bill or invoice opens the order again.
   Open purchase orders count as "on order" for the reorder report.
   ui.ord: {tab "po"|"qt", show "open"|"all", q, form, msg, done}. */
const ORD = {
  po:{label:"Purchase order", short:"PO", plural:"Purchase orders", prefix:"PO-", party:"vendor", doc:"ap", make:"Make bill", done:"Billed", due:"Expected by", price:"Unit cost"},
  qt:{label:"Quote", short:"Quote", plural:"Quotes", prefix:"Q-", party:"customer", doc:"ar", make:"Make invoice", done:"Invoiced", due:"Valid until", price:"Unit price"},
  so:{label:"Sales order", short:"SO", plural:"Sales orders", prefix:"SO-", party:"customer", doc:"ar", make:"Make invoice", done:"Invoiced", due:"Ship by", price:"Unit price"}
};
const orders = () => books.orders || (books.orders = []);
const ordById = id => orders().find(o => o.id === id);
const ordState = () => ui.ord || (ui.ord = {tab:"qt", show:"open", q:"", form:null, msg:"", done:""});
const ordTotal = o => o.lines.reduce((t, l) => t + Math.round(l.q * l.p), 0);
// Purchase and sales orders with line ids are done when every line is billed or invoiced; an older purchase order (no line ids)
// is done while the one bill made from it (o.conv) exists.
const ordByLine = o => o.kind === "so" || (o.kind === "po" && !o.conv && o.lines.length > 0 && o.lines.every(l => l.id));
function ordStatus(o){
  if (ordByLine(o)) return o.status === "closed" ? "closed" : soProgress(o).full ? "done" : "open";
  if (o.kind === "qt" && o.soId && ordById(o.soId)) return "done";
  if (o.conv && books.entries.some(e => e.id === o.conv)) return "done";
  return o.status === "closed" ? "closed" : "open";
}
function ordNextNo(kind){
  const re = new RegExp(`^${ORD[kind].prefix}(\\d+)$`, "i");
  const n = orders().reduce((m, o) => { const x = o.kind === kind && re.exec(o.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0);
  return ORD[kind].prefix + String(n + 1).padStart(4, "0");
}
// Quantity on open purchase orders, by item (one location, or all).
function ordOnOrder(loc = ""){
  const m = new Map();
  for (const o of orders()) if (o.kind === "po" && ordStatus(o) === "open" && (!loc || o.loc === loc))
    for (const r of ordByLine(o) ? soProgress(o).rows : o.lines.map(l => ({l, left:l.q}))) if (r.l.item && r.left > 0) m.set(r.l.item, (m.get(r.l.item) || 0) + r.left);
  return m;
}
// Each item's latest purchase on a bill: {vendor, cost (cents per unit), date}.
function ordLastBuys(){
  const m = new Map();
  for (const e of books.entries){
    if (!e.inv || e.inv.kind !== "ap") continue;
    const ven = (e.lines.find(k => k.p) || {}).p || "";
    for (const l of e.lines) if (l.item && l.qty > 0 && l.d) m.set(l.item, {vendor:ven, cost:Math.round(l.d / l.qty), date:e.date});
  }
  return m;
}
const blankOrdLine = () => ({t:"", a:"", desc:"", q:"", p:""});
function ordNew(kind, pid){
  const d = bkDefaultDims();
  return {id:"", kind, no:ordNextNo(kind), party:pid || "", date:TODAY, due:"", memo:"", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, lines:[blankOrdLine(), blankOrdLine()]};
}
function ordToForm(o){
  return {id:o.id, kind:o.kind, no:o.no, party:o.party, date:o.date, due:o.due || "", memo:o.memo || "", loc:o.loc, dept:o.dept, ...(o.rcv ? {rcv:true} : {}), ...(o.ship ? {ship:{...o.ship}} : {}),
    lines:[...o.lines.map(l => ({t:l.item && itemById(l.item) ? itemLabel(itemById(l.item)) : "", a:l.a || "", desc:l.desc || "", ...pkOrdForm(l), ...(l.id ? {id:l.id} : {})})), blankOrdLine()]};
}
// Checks the form; returns {err} or {lines} (the saved form of the lines).
function ordCheck(f){
  const K = ORD[f.kind];
  if (!partyById(f.party)) return {err:`Choose the ${K.party}.`};
  const no = String(f.no || "").trim(); if (!no) return {err:`Enter a ${K.label.toLowerCase()} number.`};
  if (orders().some(o => o.id !== f.id && o.kind === f.kind && keyOf(o.no) === keyOf(no))) return {err:`${K.label} ${no} already exists. Use a different number (the next free one is ${ordNextNo(f.kind)}).`};
  if (!f.date) return {err:"Pick the date."};
  if (f.due && f.due < f.date) return {err:`${K.due} can’t be before the date.`};
  if (!locById(f.loc)) return {err:"Choose a location."}; if (!deptById(f.dept)) return {err:"Choose a department."};
  const lines = [];
  for (const [i, r] of f.lines.entries()){
    if (!String(r.t).trim() && !r.a && !String(r.desc).trim() && !String(r.q).trim() && !String(r.p).trim()) continue;
    const it = String(r.t).trim() ? itemFromText(r.t) : null;
    if (String(r.t).trim() && !it) return {err:`Line ${i + 1}: no item with SKU “${r.t}”. Choose an item from the list, or clear it and pick an account.`};
    if (!it && !r.a) return {err:`Line ${i + 1}: choose an item or an account.`};
    if (!it && !String(r.desc).trim()) return {err:`Line ${i + 1}: enter a description.`};
    const qp = parseQty(String(r.q).trim() === "" && !it ? "1" : r.q), pp = parseAmt(r.p), n = it ? pkN(r) : 1, q = pk4(qp * n), p = n > 1 ? pp / n : pp;
    if (isNaN(q) || q <= 0) return {err:`Line ${i + 1}: enter a quantity more than zero.`};
    if (it && qtyProb(it, q)) return {err:`Line ${i + 1}: ${qtyProb(it, q)}.`};
    if (isNaN(p) || p < 0 || !String(r.p).trim()) return {err:`Line ${i + 1}: enter the ${K.price.toLowerCase()}.`};
    const sid = f.kind === "so" || f.kind === "po" ? {id:r.id || "l" + uid()} : {};
    lines.push(it ? {item:it.id, desc:String(r.desc).trim() || it.name, q, p, ...(n > 1 ? {pk:r.pk, pp} : {}), ...sid} : {a:r.a, desc:String(r.desc).trim(), q, p, ...sid});
  }
  if (!lines.length) return {err:"Add at least one line."};
  if (ordShipMsg(f)) return {err:ordShipMsg(f)};
  if ((f.kind === "so" || f.kind === "po") && f.id){ const e = soEditProblem(ordById(f.id), lines); if (e) return {err:e}; }
  return {lines, no};
}
function ordSave(){
  const S = ordState(), f = S.form; if (!f) return;
  if (f.id && ordById(f.id) && ordStatus(ordById(f.id)) === "done") return;
  const c = ordCheck(f); if (c.err){ S.msg = c.err; render(); return; }
  const o = f.id ? ordById(f.id) : null;
  if (f.kind === "po"){ const rp = rvFormProb(f, o); if (rp){ S.msg = rp; render(); return; } }
  const rec = {id:o ? o.id : uid(), kind:f.kind, no:c.no, party:f.party, date:f.date, due:f.due || "", memo:String(f.memo || "").trim(), loc:f.loc, dept:f.dept, lines:c.lines, status:o ? o.status : "open"};
  if (o && o.conv) rec.conv = o.conv;
  if (f.kind === "po" && f.rcv) rec.rcv = true; else if (o) delete o.rcv;
  if (o && o.wait) rec.wait = true;
  if (f.opp || (o && o.opp)) rec.opp = f.opp || o.opp;
  ordShipStamp(rec, f, o); if (o && !rec.ship) delete o.ship;
  wfOrderMark(rec); if (o && !rec.wait) delete o.wait;
  if (o) Object.assign(o, rec); else orders().push(rec);
  S.form = null; S.msg = ""; S.done = `${o ? "Saved" : "Added"} ${ORD[f.kind].label.toLowerCase()} ${rec.no} for ${partyById(rec.party).name}, total ${NF.format(ordTotal(rec)/100)}.${rec.wait ? " It needs approval before a bill can be made from it or it’s emailed." : ""}`;
  persist(); render();
}
// Opens the bill or invoice form filled in from the order; saving it marks the order done.
function ordConvert(id){
  const o = ordById(id); if (!o || ordStatus(o) !== "open") return;
  if (o.wait){ const S = ordState(); S.done = ""; S.msg = `Purchase order ${o.no} is waiting for approval. A bill can be made from it once it’s approved, under Settings, Approvals.`; render(); return; }
  if (o.kind === "so"){ soConvert(o); return; }
  // A purchase order is billed line by line, so it can be received in parts; an older one gets line ids first.
  if (o.kind === "po" && !o.conv && o.lines.some(l => !l.id)){ for (const l of o.lines) if (!l.id) l.id = "l" + uid(); persist(); }
  const K = ORD[o.kind], D = newDoc(K.doc, o.party), byLine = ordByLine(o);
  D.memo = o.memo || ""; D.loc = o.loc; D.dept = o.dept; D.fromOrd = o.id; if (o.kind === "po") D.po = o.no;
  const rows = byLine ? soProgress(o).rows.filter(r => r.left > 0) : o.lines.map(l => ({l, left:l.q}));
  D.lines = [...rows.map(({l, left}) => ({t:l.item && itemById(l.item) ? itemLabel(itemById(l.item)) : "", a:l.item ? "" : (l.a || ""), desc:l.item ? "" : l.desc, ...pkOrdRow(l, left), loc:o.loc, dept:o.dept, ...(byLine ? {pol:soKey(o, l)} : {})})), blankDocLine({loc:o.loc, dept:o.dept})];
  const part = byLine && soProgress(o).shipped;
  ui.doc = D; ui.docDone = `Filled in from ${K.label.toLowerCase()} ${o.no}${part ? " with what’s still on order" : ""}. ${o.kind === "po" ? "Change the quantities to what arrived (the rest stays on order), enter the vendor’s bill number" : "Check it"} and save.`;
  go("documents"); scrollTo(0, 0);
}
function ordMarkDone(id, e){
  const o = ordById(id); if (!o) return null;
  if (ordByLine(o)) return o;
  o.conv = e.id; o.status = "open"; persist(); return o;
}
function ordFormHtml(){
  const S = ordState(), f = S.form, K = ORD[f.kind], parties = pickParties(K.party, f.party), done = !!(f.id && ordById(f.id) && ordStatus(ordById(f.id)) === "done");
  const opts = (list, sel) => [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const rows = f.lines.map((r, i) => { const it = itemFromText(r.t), amt = Math.round((parseQty(r.q) || 0) * (parseAmt(r.p) || 0));
    return `<tr data-oi="${i}">
      <td style="min-width:13em"><input list="item-dl" data-ol="t" value="${esc(r.t)}" placeholder="Optional item" style="width:100%" aria-label="Item, line ${i + 1}">${r.t && !it ? `<div class="prob">No such item</div>` : ""}</td>
      <td style="min-width:13em">${it ? `<span class="hint">Set on the item</span>` : `<select data-ol="a" style="width:100%" aria-label="Account, line ${i + 1}">${docAcctOptions(r.a, K.doc)}</select>`}</td>
      <td style="min-width:13em"><input data-ol="desc" value="${esc(r.desc || (it ? it.name : ""))}" placeholder="Description" style="width:100%" aria-label="Description, line ${i + 1}"></td>
      <td class="amt"><input class="amt" data-ol="q" value="${esc(r.q)}" inputmode="decimal" placeholder="${it ? "0" : "1"}" style="width:5.5em" aria-label="Quantity, line ${i + 1}">${pkSelect(it, r, "ord", i)}</td>
      <td class="amt"><input class="amt" data-ol="p" value="${esc(r.p)}" inputmode="decimal" placeholder="0.00" style="width:7em" aria-label="${K.price}, line ${i + 1}">${f.kind === "po" ? stdCostHint(it, f.party, f.date) : ""}</td>
      <td class="amt" data-oamt="${i}">${amt ? money(amt, false) : ""}</td>
      <td><button class="x" data-act="ord-line-del" data-i="${i}" aria-label="Remove line ${i + 1}">×</button></td></tr>`; }).join("");
  const tot = f.lines.reduce((t, r) => t + Math.round((parseQty(r.q) || 0) * (parseAmt(r.p) || 0)), 0);
  return `<section class="panel stack" id="ord-form">
    <h2>${f.id ? `Change ${K.label.toLowerCase()} ${esc(f.no)}` : `New ${K.label.toLowerCase()}`}</h2>
    <p class="hint" style="margin:0">${f.kind === "po" ? "A purchase order posts nothing. Its items count as on order until you make the bill from it." : f.kind === "so" ? "A sales order posts nothing. Its items are set aside for the customer until they’re invoiced, and you can invoice them in parts as stock arrives." : "A quote posts nothing. Make the invoice from it when the customer accepts."}</p>
    ${(f.kind === "so" || f.kind === "po") && f.id ? soFormNote(ordById(f.id)) : ""}
    <div class="fields hdr">
      <label><span class="lbl">${K.party === "vendor" ? "Vendor" : "Customer"}${REQ}</span><select data-of="party"><option value="">Choose ${K.party}</option>${parties.map(p => `<option value="${p.id}" ${p.id === f.party ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>${parties.length ? "" : `<span class="hint">Add ${K.party}s under ${K.party === "vendor" ? "Payables" : "Receivables"} first.</span>`}</label>
      <label><span class="lbl">${K.label} no.${REQ}</span><input data-of="no" value="${esc(f.no)}"></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-of="date"`, f.date)}</label>
      <label>${K.due}${dateBox(`data-of="due"`, f.due)}</label>
      <label><span class="lbl">Location${REQ}</span><select data-of="loc">${dimOptions(books.locations, f.loc, "location")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-of="dept">${dimOptions(books.departments, f.dept, "department")}</select></label>
      <label class="wide" style="grid-column:span 2">Memo<input data-of="memo" value="${esc(f.memo)}" placeholder="Optional"></label>${f.kind === "po" ? rvFormField(f) : ordShipHtml(f)}
    </div>
    <div class="st-wrap"><table class="ledger doc-lines"><thead><tr><th>Item</th><th>Account</th><th>Description</th><th class="amt">Quantity</th><th class="amt">${K.price}</th><th class="amt">Amount</th><th></th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td colspan="5" class="l"><button class="btn" data-act="ord-line-add">Add line</button></td><td class="amt"><strong data-ord-total>${money(tot, false)}</strong></td><td></td></tr></tfoot></table></div>
    ${itemList()}
    <div id="ord-lic">${licOrdHtml(f)}</div>
    ${S.msg ? `<p class="msg bad" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${done ? `<p class="hint" style="margin:0">This ${K.label.toLowerCase()} is ${K.done.toLowerCase()}, so it can’t be changed. Change the ${f.kind === "po" ? "bill" : "invoice"} instead.</p>` : ""}
    <div class="form-foot" style="margin:0"><button class="btn" data-act="ord-cancel">${done ? "Close" : "Cancel"}</button>${done ? "" : `<button class="btn primary" data-act="ord-save">${f.id ? "Save changes" : `Save ${K.label.toLowerCase()}`}</button>`}</div>
  </section>`;
}
// Updates line amounts and the total in place, so typing doesn't lose focus.
function ordRefreshTotals(){
  const f = ordState().form; if (!f) return; let tot = 0;
  f.lines.forEach((r, i) => { const a = Math.round((parseQty(r.q) || 0) * (parseAmt(r.p) || 0)); tot += a; const c = document.querySelector(`[data-oamt="${i}"]`); if (c) c.textContent = a ? money(a, false) : ""; });
  const t = document.querySelector("[data-ord-total]"); if (t) t.textContent = money(tot, false);
  const w = document.querySelector("#ord-lic"); if (w) w.innerHTML = licOrdHtml(f);
}
// An item picked on a line: description and price from the item (a PO uses the standard cost, or the latest cost on a bill).
function ordPickItem(i){
  const f = ordState().form, r = f && f.lines[i]; if (!r) return;
  const it = itemFromText(r.t);
  if (it){ r.t = itemLabel(it); r.a = ""; if (!String(r.desc).trim()) r.desc = it.name;
    // A purchase starts at the item's standard cost or latest cost; picking another item replaces a cost nobody has typed over.
    if (f.kind === "po"){ if (!String(r.p).trim() || (r.pAuto && r.p === r.pAuto)){ const c = buyCostFor(buyCost(it, f.date, (ordLastBuys().get(it.id) || {}).cost), f.party, f.date); r.p = c ? centsToInput(c) : ""; r.pAuto = r.p; } }
    else if (!String(r.p).trim()){ const p = itemSellPrice(it, f.party, parseQty(r.q) || 1, f.date); if (p) r.p = r.pAuto = centsToInput(p); }
    pkPick(r, it, f.kind === "po" ? "buy" : "sell", f.party, f.date);
    if (i === f.lines.length - 1) f.lines.push(blankOrdLine()); }
}
function ordStatHtml(o){
  const K = ORD[o.kind], s = ordStatus(o), e = s === "done" ? books.entries.find(x => x.id === o.conv) : null;
  if (o.wait && s === "open") return stPill("Awaiting approval", "warn", o.by ? `Entered by ${o.by}` : "");
  if (ordByLine(o)) return soStatusHtml(o);
  if (s === "done" && o.soId && ordById(o.soId)) return `${stPill("Ordered", "ok")} in <button class="acct" data-act="ord-edit" data-id="${o.soId}">sales order ${esc(ordById(o.soId).no)}</button>`;
  return s === "done" ? `${stPill(K.done, "ok")} in <button class="acct" data-act="doc-edit" data-id="${e.id}">${esc((e.inv || {}).no ? `${o.kind === "po" ? "bill" : "invoice"} ${e.inv.no}` : e.no)}</button>${o.match && o.match.length ? ` <span class="late" title="${esc(o.match.join("\n"))}">· ${plural(o.match.length, "difference", "differences")}</span>` : ""}`
    : s === "closed" ? stPill("Closed", "muted") : o.kind === "qt" && o.due && o.due < TODAY ? stPill(`Expired ${fmtDate(o.due, true)}`, "bad") : stPill("Open");
}
function renderOrders(){
  const S = ordState(), page = ui.view === "purchase-orders";
  if (!page && S.tab === "po") S.tab = "qt";
  const K = ORD[S.tab], q = keyOf(S.q), form = S.form && (S.form.kind === "po") === page;
  const tabs = page ? "" : `<div class="seg sub-tabs" role="group" aria-label="Orders">${Object.entries(ORD).filter(([k]) => k !== "po").map(([k, v]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="ord-tab" data-v="${k}" aria-pressed="${S.tab === k}">${v.plural} <span class="hint">${orders().filter(o => o.kind === k && ordStatus(o) === "open").length || ""}</span></button>`).join("")}</div>`;
  const list = orders().filter(o => o.kind === S.tab && (S.show === "all" || ordStatus(o) === "open"))
    .filter(o => !q || keyOf(o.no).includes(q) || keyOf((partyById(o.party) || {}).name).includes(q) || keyOf(o.memo).includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const rows = list.map(o => { const s = ordStatus(o), p = partyById(o.party);
    return `<tr><td class="l">${o.kind === "po" ? poLink(o) : `<strong>${esc(o.no)}</strong>`}</td><td>${fmtDate(o.date, true)}</td><td class="l" style="white-space:normal">${esc(p ? p.name : "")}${o.memo ? `<br><span class="hint">${esc(o.memo)}</span>` : ""}</td>
      <td>${o.due ? fmtDate(o.due, true) : "–"}</td><td class="amt">${money(ordTotal(o), false)}</td><td>${ordStatHtml(o)}${o.emailed ? " " + stPill(`Emailed ${fmtDate(o.emailed, true)}`, "muted", `Last emailed ${fmtDate(o.emailed)}`) : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(s === "open" ? `<button class="btn mini-btn primary" data-act="ord-convert" data-id="${o.id}">${K.make}</button>`
          : s === "closed" ? `<button class="btn mini-btn" data-act="ord-reopen" data-id="${o.id}">Reopen</button>` : `<button class="btn mini-btn" data-act="${o.kind === "po" ? "po-view" : "ord-edit"}" data-id="${o.id}">View</button>`, [
        s === "open" ? rmItem("ord-edit", o.id, "Change") : "",
        s === "open" && o.kind === "qt" ? rmItem("ord-to-so", o.id, "Make sales order") : "",
        s === "open" ? rmItem("ord-close", o.id, "Close") : "",
        downloads ? rmItem("ord-pdf", o.id, "Download PDF") : "",
        rmItem("ord-email", o.id, "Email"),
        ...X.ordMenu.map(f => f(o, s)),
        s !== "done" && !(ordByLine(o) && soProgress(o).shipped) ? rmItem("ord-del", o.id, "Delete", "", "danger") : ""], `More actions for ${o.no}`)}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${tabs}
    ${S.done ? `<p class="msg ok" style="margin:0">${esc(S.done)}</p>` : ""}
    ${S.msg && !form ? `<p class="msg bad" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${form ? ordFormHtml() : ""}
    ${X.ordPanel.map(f => f(S)).join("")}
    <section class="panel stack">
      <div class="ent-head"><h2>${K.plural} <span class="hint">(${list.length})</span></h2>
        <input type="search" data-ordq value="${esc(S.q)}" placeholder="Search number, ${K.party} or memo" aria-label="Search ${K.plural.toLowerCase()}">
        <select data-ordshow aria-label="Show"><option value="open" ${S.show === "open" ? "selected" : ""}>Open</option><option value="all" ${S.show === "all" ? "selected" : ""}>All</option></select>
        </div>
      <p class="hint" style="margin:0">${S.tab === "so" ? "Sales orders post nothing. Their items are set aside for the customer: Make invoice fills in what’s in stock, and the rest stays on backorder until you invoice it later. A quote can be made into a sales order from its ⋯ menu." : S.tab === "po" ? `Purchase orders post nothing. Make the bill from one when the goods arrive: the bill form opens filled in, and the order is marked billed when you save it. Open orders show as on order in Inventory.${books.items && books.items.length ? " The Reorder tab in Inventory can create them for items that are running low." : ""}` : "Quotes post nothing. Make the invoice from one when the customer accepts: the invoice form opens filled in, and the quote is marked invoiced when you save it."}</p>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">No.</th><th>Date</th><th class="l">${K.party === "vendor" ? "Vendor" : "Customer"}</th><th>${K.due}</th><th class="amt">Total</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : !q && !orders().some(o => o.kind === S.tab) ? emptyState(`No ${K.plural.toLowerCase()} yet`, S.tab === "po" ? "Purchase orders post nothing until you make the bill from one." : S.tab === "so" ? "Sales orders post nothing until you invoice them, in one go or in parts." : "Quotes post nothing until you make the invoice from one.", form ? "" : `<button class="btn primary" data-act="ord-new">New ${K.label.toLowerCase()}</button>`)
        : `<p class="hint" style="margin:0">${q ? "Nothing matches that search." : `No open ${K.plural.toLowerCase()}.`}</p>`}
    </section>${S.tab === "so" ? soBackordersHtml() : ""}</div>`;
}

/* ---------- Reorder (an Inventory tab) ----------
   Items whose stock on hand plus open purchase orders is at or below their reorder point. The suggested quantity is the item's reorder
   quantity, or enough to reach twice the reorder point. The vendor and cost default to the item's latest bill.
   invState().ro: {qty:{id: text}, ven:{id: party id}, off:{id: true when unticked}}. */
function roRows(){
  const S = invState(), by = stockByItem(TODAY, S.loc), on = ordOnOrder(S.loc), com = soCommitted(S.loc), last = ordLastBuys(), R = S.ro || (S.ro = {qty:{}, ven:{}, off:{}});
  return items().filter(x => x.reorder != null).map(x => {
    const have = (by.get(x.id) || {q:0}).q, ord = on.get(x.id) || 0, cm = com.get(x.id) || 0, lb = last.get(x.id) || {};
    // Stock set aside for open sales orders isn't available, so it counts against what's on hand.
    if (have + ord - cm > x.reorder) return null;
    const sug = pkRoundUp(x, x.reorderQty > 0 ? Math.max(x.reorderQty, Math.ceil(cm - have - ord)) : Math.max(1, Math.ceil(x.reorder * 2 - have - ord + cm)));
    return {x, have, ord, cm, sug, qty:R.qty[x.id] ?? String(sug), ven:R.ven[x.id] ?? (lb.vendor || ""), cost:buyCost(x, TODAY, lb.cost), on:!R.off[x.id]};
  }).filter(Boolean).sort((a, b) => byCodeStr(a.x, b.x));
}
function invReorderView(){
  const S = invState(), rows = roRows(), vens = partiesOf("vendor"), withPt = items().filter(x => x.reorder != null).length;
  const body = rows.map(r => `<tr><td><input type="checkbox" data-ro="on" data-id="${r.x.id}" ${r.on ? "checked" : ""} aria-label="Order ${esc(r.x.code)}"></td>
    <td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l" style="white-space:normal">${esc(r.x.name)}${(w => w ? `<div class="bad" style="font-size:.85em;max-width:34em">${esc(w)}</div>` : "")(licBuyWarning(r.x, parseQty(r.qty) > 0 ? parseQty(r.qty) : 0, r.have, r.ord))}</td>
    <td class="late">${fmtQty(r.have)}</td><td>${r.cm ? fmtQty(r.cm) : "–"}</td><td>${r.ord ? fmtQty(r.ord) : "–"}</td><td>${fmtQty(r.x.reorder)}</td>
    <td><input class="amt" data-ro="qty" data-id="${r.x.id}" value="${esc(r.qty)}" inputmode="decimal" style="width:6em" aria-label="Quantity to order of ${esc(r.x.code)}"></td>
    <td><select data-ro="ven" data-id="${r.x.id}" aria-label="Vendor for ${esc(r.x.code)}"><option value="">Choose vendor</option>${vens.map(p => `<option value="${p.id}" ${p.id === r.ven ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></td>
    <td>${r.cost ? NF.format(r.cost / 100) : "–"}</td></tr>`).join("");
  return `<section class="panel stack">
    <div class="ent-head"><h2>Reorder <span class="hint">(${rows.length})</span></h2>
      <label class="inline">Location <select data-inv="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label></div>
    <p class="hint" style="margin:0">Items whose stock on hand plus what’s on open purchase orders, less what’s set aside for open sales orders, is at or below their reorder point. Tick the ones to order, check the quantity and vendor, and create the purchase orders: one for each vendor. The suggested quantity is the item’s reorder quantity, or enough to reach twice its reorder point. The vendor comes from the item’s latest bill, and so does the unit cost, except that items at standard cost use their standard. You can change it on the purchase order.</p>
    ${rows.length ? `<div class="st-wrap"><table class="aging" style="min-width:900px"><thead><tr><th></th><th class="l">SKU</th><th class="l">Name</th><th>On hand</th><th title="Set aside for open sales orders">Committed</th><th>On order</th><th>Reorder at</th><th>Order</th><th>Vendor</th><th>Unit cost</th></tr></thead><tbody>${body}</tbody></table></div>
      <div class="form-foot" style="margin:0"><button class="btn primary" data-act="ro-create">Create purchase orders</button></div>`
      : `<p class="hint" style="margin:0">${withPt ? "Nothing needs reordering: every item with a reorder point has more than that on hand and on order." : "No items have a reorder point yet. Set Reorder at on an item to have it appear here when it runs low."}</p>`}
  </section>`;
}
function roCreate(){
  const S = invState(), rows = roRows().filter(r => r.on), by = new Map();
  if (!rows.length){ S.msg = "Tick at least one item to order."; S.done = ""; render(); return; }
  for (const r of rows){
    const q = parseQty(r.qty);
    if (isNaN(q) || q <= 0){ S.msg = `Enter a quantity more than zero for ${r.x.code}.`; S.done = ""; render(); return; }
    if (qtyProb(r.x, q)){ S.msg = `${qtyProb(r.x, q)}.`; S.done = ""; render(); return; }
    if (!partyById(r.ven)){ S.msg = `Choose a vendor for ${r.x.code}.`; S.done = ""; render(); return; }
    if (!by.has(r.ven)) by.set(r.ven, []);
    by.get(r.ven).push({item:r.x.id, desc:r.x.name, ...pkBuyLine(r.x, q, buyCostFor(r.cost, r.ven, TODAY))});
  }
  const d = bkDefaultDims(), made = [];
  for (const [ven, lines] of by){
    const o = {id:uid(), kind:"po", no:ordNextNo("po"), party:ven, date:TODAY, due:"", memo:"Reorder", loc:S.loc || onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, lines:lines.map(l => ({...l, id:"l" + uid()})), status:"open"};
    wfOrderMark(o); orders().push(o); made.push(`${o.no} for ${partyById(ven).name}`);
  }
  S.ro = {qty:{}, ven:{}, off:{}}; S.msg = "";
  S.done = `Created ${made.join(", ")}. Check them under Purchase orders: items without a cost need one entered before you make the bill.`;
  persist(); render();
}
