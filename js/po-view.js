"use strict";
/* ---------- Purchase orders under Inventory, and the purchase order preview ----------
   Purchase orders have a page of their own (Inventory, Purchase orders, view "purchase-orders"); quotes and sales orders stay on
   "orders" under Create. Both draw with renderOrders and keep their state in ui.ord, whose tab is always "po" here.
   Selecting a purchase order anywhere (act "po-view") opens poView(id) in the dialog: the order as it prints, how much of
   each line has been received and billed, the receipts and bills made from it, and an Actions menu. */
const ordPage = kind => kind === "po" ? "purchase-orders" : "orders";
VIEWS["purchase-orders"] = "Purchase orders";
REPORT_DESC["purchase-orders"] = "Orders to vendors, which post nothing until the goods are received or the bill comes.";
X.view["purchase-orders"] = () => { ordState().tab = "po"; return renderOrders(); };
X.pageActs["purchase-orders"] = b => { const f = ordState().form; return f && f.kind === "po" ? "" : b("ord-new", "New purchase order", true); };

function poPaperHtml(o){
  const p = partyById(o.party), loc = locById(o.loc), B = brand();
  const so = o.ds ? ordById(o.ds) : null, c = so ? partyById(so.party) : null;
  const to = c ? [c.name, ...(partyShipLines(c).length ? partyShipLines(c) : addrLines(c.bill))] : loc ? [`${books.company}, ${loc.name}`] : [];
  const meta = [["PO number", o.no], ["Date", fmtDate(o.date)], ...(o.due ? [[ORD.po.due, fmtDate(o.due)]] : []), ...(p ? [["Terms", termsText(p)]] : [])];
  return `<div class="doc-paper" style="--dp-acc:rgb(${brandAcc().join(",")})">
    <div class="dp-top"><div class="dp-co">${B.logo ? `<img src="${esc(B.logo)}" alt="" style="max-width:${Math.round((B.lw || 200) / 2)}px">` : ""}<b>${esc(books.company)}</b></div><div class="dp-title">PURCHASE ORDER</div></div>
    <div class="dp-grid">
      <div class="dp-party"><div class="dp-k">Vendor</div><b>${esc(p ? p.name : "Not assigned")}</b>${partyContact(p).map(l => `<div>${esc(l)}</div>`).join("")}
        ${to.length ? `<div class="dp-k" style="margin-top:8px">${c ? "Drop ship to" : "Deliver to"}</div>${to.map(l => `<div>${esc(l)}</div>`).join("")}` : ""}
        ${o.memo ? `<div class="dp-memo">${esc(o.memo)}</div>` : ""}</div>
      <table class="dp-meta"><tbody>${meta.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="amt">${esc(v)}</td></tr>`).join("")}</tbody></table>
    </div>
    <table class="dp-lines"><thead><tr><th>SKU</th><th>Description</th><th class="amt">Qty</th><th class="amt">Unit cost</th><th class="amt">Amount</th></tr></thead>
      <tbody>${o.lines.map(l => { const it = l.item ? itemById(l.item) : null;
        return `<tr><td class="dp-m">${esc(it ? it.code : "")}</td><td>${esc(l.desc || (it ? it.name : ""))}</td><td class="amt">${esc(pkQtyText(l.pk, l.q, it && it.unit))}</td><td class="amt">${NF.format((l.pk ? (l.pp != null ? l.pp : l.p * pkN(l)) : l.p) / 100)}</td><td class="amt">${NF.format(Math.round(l.q * l.p) / 100)}</td></tr>`; }).join("")}</tbody></table>
    <table class="dp-tot"><tbody><tr class="b"><td>Total</td><td class="amt">${curFmt(ordTotal(o))}</td></tr></tbody></table>
  </div>`;
}
// How far each line has got: ordered, received, billed and what's still to come. Goods come in on the bill unless the order
// is received separately (o.rcv); a drop-ship order's goods never reach the stock. "" while nothing has happened.
function poProgressHtml(o){
  const bills = ordByLine(o) ? soInvoices(o) : books.entries.filter(e => e.id === o.conv), recs = books.entries.filter(e => e.rcv && e.rcv.po === o.id);
  let h = "";
  if (ordByLine(o) && (bills.length || recs.length)){
    const rec = new Map(o.rcv ? rvRows(o).map(r => [r.l.id, r.rec]) : []);
    const q = n => n > 0 ? fmtQty(n) : "–";
    h += `<section class="dv-pays"><h3>${o.rcv ? "Received and billed so far" : "Billed so far"}</h3><div class="st-wrap"><table class="aging"><thead><tr><th class="l">Line</th><th>Ordered</th>${o.rcv ? "<th>Received</th><th>To receive</th>" : ""}<th>Billed</th><th>To bill</th></tr></thead><tbody>
      ${soProgress(o).rows.map(({l, done, left}) => { const it = l.item ? itemById(l.item) : null, r = rec.get(l.id) || 0;
        return `<tr><td class="l">${esc(it ? it.code : l.desc)}</td><td>${fmtQty(l.q)}</td>${o.rcv ? it ? `<td>${q(r)}</td><td>${q(rv4(l.q - r))}</td>` : "<td>–</td><td>–</td>" : ""}<td>${q(done)}</td><td>${q(left)}</td></tr>`; }).join("")}</tbody></table></div></section>`;
  }
  const made = [...recs.map(e => ({e, what:"Goods received", no:e.rcv.no, act:"edit", amt:null})), ...bills.map(e => ({e, what:"Bill", no:(docOf(e) || {}).no || e.no, act:"doc-view", amt:(docViewData(e.id) || {}).total}))].sort((a, b) => a.e.date.localeCompare(b.e.date));
  if (made.length) h += `<section class="dv-pays"><h3>Made from this order</h3><table class="aging"><thead><tr><th>Date</th><th class="l">What</th><th class="l">Number</th><th>Amount</th></tr></thead><tbody>
      ${made.map(r => `<tr><td>${fmtDate(r.e.date, true)}</td><td class="l">${r.what}</td><td class="l"><button class="acct" data-act="${r.act}" data-id="${r.e.id}" ${r.act === "edit" ? 'data-je="1"' : ""}>${esc(r.no)}</button></td><td>${r.amt == null ? "" : money(r.amt, false)}</td></tr>`).join("")}</tbody></table></section>`;
  return h;
}
function poActions(o){
  const s = ordStatus(o), id = o.id, begun = ordByLine(o) && soProgress(o).shipped;
  const items = [
    s === "open" && !o.wait && !(ordByLine(o) && soProgress(o).full) ? rmItem("ord-convert", id, "Make bill") : "",
    ...X.ordMenu.map(f => f(o, s)),
    s === "open" ? rmItem("ord-edit", id, "Edit") : "",
    o.wait ? "" : rmItem("ord-email", id, "Email"),
    rmItem("po-print", id, "Print"),
    downloads ? rmItem("ord-pdf", id, "Download PDF") : "",
    s === "open" ? rmItem("ord-close", id, "Close the order") : s === "closed" ? rmItem("ord-reopen", id, "Reopen the order") : "",
    s !== "done" && !begun ? rmItem("ord-del", id, "Delete", "", "danger") : ""].filter(Boolean);
  return `<button class="btn primary" popovertarget="po-acts" aria-haspopup="menu">Actions<span class="caret" aria-hidden="true"> ▾</span></button><div id="po-acts" class="tab-pop row-pop" popover role="menu">${items.join("")}</div>`;
}
function poView(id){
  const o = ordById(id); if (!o || o.kind !== "po") return;
  const keep = FX_CUR, dlg = $("#ledger"); FX_CUR = fxCurOf(o.party);
  try {
    dlg.innerHTML = `<div class="dlg-head"><h2>Purchase order ${esc(o.no)} ${ordStatHtml(o)}</h2><div class="row">${poActions(o)}<button class="btn" data-act="close-ledger">Close</button></div></div>
      <div class="dlg-body stack doc-view">${poPaperHtml(o)}${poProgressHtml(o)}</div>`;
  } finally { FX_CUR = keep; }
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
// A purchase order's number, opening its preview.
const poLink = o => o ? `<button class="acct" data-act="po-view" data-id="${o.id}">${esc(o.no)}</button>` : "";
X.act["po-view"] = b => poView(b.dataset.id);
X.act["po-print"] = () => docViewPrint();
