"use strict";
/* ---------- Invoice and bill preview ----------
   Selecting an invoice, bill, credit note, vendor credit or sales receipt anywhere opens docView(id): the document as it
   prints (docViewData, shared with invoicePdfBlob), its status and the payments applied to it (docPayments), with an
   Actions menu: edit, receive or pay, email, print, download PDF, write off, repeat, reverse, open the journal entry, delete. */
function docViewData(id){
  const e = books.entries.find(x => x.id === id && !(apprWaiting().some(w => w.id === id) && ui.dvWait)) || apprWaiting().find(x => x.id === id), DD = docOf(e); if (!DD) return null;
  const kind = DD.kind, S = SUBS[kind], ar = kind === "ar", credit = !!e.cn, sr = !!e.sr;
  // A sales receipt's "control" lines are the ones on the account the money went into.
  const ctl = sr ? e.lines.filter(l => l.a === e.sr.a && !l.item) : e.lines.filter(l => subOf(l.a) === kind), body = e.lines.filter(l => !ctl.includes(l) && subOf(l.a) !== kind && !l.tx && !l.ppv && (!l.auto || l.fix != null));
  const amtOf = l => l.fix != null ? l.fix : (ar ? l.c - l.d : l.d - l.c) * (credit ? -1 : 1);
  const p = partyById((ctl.find(l => l.p) || {}).p);
  const total = sr ? srTotal(e) : Math.abs(ctl.reduce((x, l) => x + S.sign*(l.d - l.c), 0));
  // The balance counts every payment, even one dated later; the status (overdue, due soon) is as of today, or the document's date when that's later.
  const rowAll = credit || sr || billWaits(e) ? null : invoiceList(kind, "9999-12-31").find(r => r.e.id === e.id), open = rowAll ? rowAll.open : total;
  const rowNow = rowAll ? invoiceList(kind, e.date > TODAY ? e.date : TODAY).find(r => r.e.id === e.id) : null;
  const row = rowAll ? {...(rowNow || rowAll), open} : null;
  const title = sr ? "Sales receipt" : credit ? (ar ? "Credit note" : "Vendor credit") : ar ? "Invoice" : "Vendor bill";
  // The journal entry number stays off invoices and bills; a PO number shows when there is one.
  const meta = sr ? [["Receipt no.", DD.no], ["Date", fmtDate(e.date)], ["Paid by", e.sr.m || "Paid in full"]] : credit ? [[ar ? "Credit note no." : "Vendor credit no.", DD.no], ["Date", fmtDate(e.date)], ["Applies to", (ctl.find(l => l.inv) || {}).inv || "Account balance"]] : [[ar ? "Invoice no." : "Bill no.", e.inv.no], [ar ? "Invoice date" : "Bill date", fmtDate(e.date)], ["Due date", e.inv.due ? fmtDate(e.inv.due) : "On receipt"], ["Terms", termsText(p)]];
  if (e.po) meta.push(["PO number", e.po]);
  meta.push(...cfPdfRows(e, "doc"));
  const partyLbl = sr ? "Sold to" : ar ? (credit ? "Credit to" : "Bill to") : "Vendor";
  const lines = body.map(l => {
    const a = acctById(l.a), amt = amtOf(l) + (kind === "ap" && !credit && l.pvg ? cmPvOf(e, l) : 0);
    const it = l.item ? itemById(l.item) : null, iq = Math.abs(l.sq || l.qty || l.rq || l.tq || (e.lines.find(k => k.ag === l.ag && k.auto === "out") || {}).qty || 1);
    // Invoices and bills show the item's SKU, quantity and unit price; accounts, locations and departments stay off them.
    const lt = it ? lotText(e, it.id) : "";
    return it ? {desc:it.name + (lt ? ` (${lt})` : ""), sku:it.code, qty:`${fmtQty(iq)}${it.unit ? " " + it.unit : ""}`, price:NF.format(amt / iq / 100), amt}
      : {desc:l.m || e.memo || (a ? a.name : ""), sku:"", qty:"", price:"", amt};
  });
  const items = lines.some(l => l.sku);
  const byRate = new Map(); for (const l of e.lines.filter(l => l.tx)){ const r = rateById(l.tx.r), k = r ? r.name : "Sales tax"; byRate.set(k, (byRate.get(k) || 0) + Math.abs(l.c - l.d)); }
  const taxes = [...byRate], tt = taxes.reduce((x, t) => x + t[1], 0);
  return {e, DD, kind, S, ar, credit, sr, p, total, row, open, title, meta, partyLbl, lines, items, taxes, tt};
}
// Payments, credits, write-offs and reversals applied to an invoice or bill: lines on its control account naming it.
function docPayments(V){
  if (V.credit || V.sr) return [];
  const pid = V.p ? V.p.id : "", out = [];
  for (const x of books.entries){
    if (x.id === V.e.id) continue;
    let amt = 0; for (const l of x.lines) if (l.inv === V.DD.no && subOf(l.a) === V.kind && (V.ar || !pid || l.p === pid)) amt += V.S.sign * (l.c - l.d);
    if (amt) out.push({x, amt, what:x.pay ? (V.ar ? "Payment received" : "Payment made") : x.cn ? (V.ar ? `Credit note ${x.cn.no}` : `Vendor credit ${x.cn.no}`) : x.wo ? "Written off" : x.revOf ? "Reversal" : x.ppay ? (V.ar ? "Deposit applied" : "Prepayment applied") : x.dpst ? "Deposit" : "Journal entry"});
  }
  return out;
}
const curFmt = c => `${c < 0 ? "−" : ""}${typeof FX_CUR === "string" && FX_CUR ? FX_CUR + " " : curSymbol()}${NF.format(Math.abs(c) / 100)}`;
function docViewStatus(V){
  if (V.row) return invStatus(V.row);
  if (billWaits(V.e)) return apprPill(V.e);
  if (reversalsOf(V.e.id).length) return stPill("Reversed", "muted");
  if (V.sr) return stPill("Paid", "ok");
  return "";
}
function docViewActions(V){
  const {e, kind, ar, p} = V, id = e.id, locked = isLocked(e.date);
  const late = V.row && V.row.open > 0 && V.row.late > 0;
  const items = billWaits(e) ? apprActions(e) : [
    locked ? "" : rmItem("doc-edit", id, "Edit"), rmItem("doc-copy", id, "Copy"),
    !V.credit && !V.sr && V.open > 0 && p ? `<button data-act="prefill" data-kind="pay" data-sub="${kind}" data-id="${p.id}">${ar ? "Receive payment" : "Pay bill"}</button>` : "",
    ar ? rmItem("email", id, "Email") : "",
    rmItem("dv-print", id, "Print"),
    downloads ? rmItem("pdf", id, "Download PDF") : "",
    ar && late && !V.sr ? rmItem("wo-open", id, "Write off as a bad debt") : "",
    e.inv ? rmItem("rec-new", id, "Repeat", `title="Make this repeat every week, month, quarter or year"`) : "",
    revButton(e, ""),
    rmItem("edit", id, "Open the journal entry", `data-je="1"`),
    locked ? "" : rmItem("del", id, "Delete", "", "danger")].filter(Boolean);
  return `<button class="btn primary" popovertarget="dv-acts" aria-haspopup="menu">Actions<span class="caret" aria-hidden="true"> ▾</span></button><div id="dv-acts" class="tab-pop row-pop" popover role="menu">${items.join("")}</div>`;
}
// The document as it prints (the preview, and printing several at once).
function docPaperHtml(V){
  const {e, p} = V, B = brand(), acc = brandAcc();
  // SKU (first), Qty and Unit price always show; lines without an item leave them blank.
  const extra = [["qty", "Qty", "amt"], ["price", "Unit price", "amt"]];
  const ship = V.ar && !V.credit ? docShipLines(e, p) : [];
  const sum = (k, v, cls = "") => `<tr class="${cls}"><td>${esc(k)}</td><td class="amt">${curFmt(v)}</td></tr>`;
  const totals = [
    ...(V.taxes.length ? [sum("Subtotal", V.total - V.tt), ...V.taxes.map(([k, v]) => sum(`Sales tax, ${k}`, v))] : []),
    ...(V.sr ? [sum("Total paid", V.total, "b")] : V.credit ? [sum("Credit total", V.total, "b")] : [sum("Total", V.total, "b"), sum("Paid to date", V.total - V.open), sum(V.ar ? "Balance due" : "Amount owed", V.open, "b due")])].join("");
  const paper = `<div class="doc-paper" style="--dp-acc:rgb(${acc.join(",")})">
    <div class="dp-top"><div class="dp-co">${B.logo ? `<img src="${esc(B.logo)}" alt="" style="max-width:${Math.round((B.lw || 200) / 2)}px">` : ""}<b>${esc(books.company)}</b></div><div class="dp-title">${esc(V.title.toUpperCase())}</div></div>
    <div class="dp-grid">
      <div class="dp-party"><div class="dp-k">${esc(V.partyLbl)}</div><b>${esc(p ? p.name : V.sr ? "Cash sale" : "Not assigned")}</b>${partyContact(p).map(l => `<div>${esc(l)}</div>`).join("")}
        ${ship.length ? `<div class="dp-k" style="margin-top:8px">Ship to</div>${ship.map(l => `<div>${esc(l)}</div>`).join("")}` : ""}
        ${p ? cfPdfRows(p, p.kind).map(([k, v]) => `<div>${esc(k)}: ${esc(v)}</div>`).join("") : ""}
        ${e.memo ? `<div class="dp-memo">${esc(e.memo)}</div>` : ""}</div>
      <table class="dp-meta"><tbody>${V.meta.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="amt">${esc(v)}</td></tr>`).join("")}</tbody></table>
    </div>
    <table class="dp-lines"><thead><tr><th>SKU</th><th>Description</th>${extra.map(c => `<th class="${c[2]}">${c[1]}</th>`).join("")}<th class="amt">Amount</th></tr></thead>
      <tbody>${V.lines.map(l => `<tr><td class="dp-m">${esc(l.sku)}</td><td>${esc(l.desc)}</td>${extra.map(c => `<td class="${c[2]}">${esc(l[c[0]])}</td>`).join("")}<td class="amt">${NF.format(l.amt / 100)}</td></tr>`).join("") || `<tr><td colspan="${extra.length + 3}" class="dp-m">No lines</td></tr>`}</tbody></table>
    <table class="dp-tot"><tbody>${totals}</tbody></table>
    ${String(B.note || "").trim() ? `<p class="dp-note">${esc(B.note)}</p>` : ""}
  </div>`;
  return paper;
}
function docView(id){
  const V = docViewData(id); if (!V) return;
  ui.docView = id;
  const {e, DD} = V, pays = docPayments(V), paper = docPaperHtml(V);
  const payHtml = pays.length ? `<section class="dv-pays"><h3>Applied to this ${V.ar ? "invoice" : "bill"}</h3><table class="aging"><thead><tr><th>Date</th><th class="l">What</th><th class="l">Entry</th><th>Amount</th></tr></thead><tbody>
      ${pays.map(r => `<tr><td>${fmtDate(r.x.date, true)}</td><td class="l">${esc(r.what)}</td><td class="l"><button class="acct" data-act="edit" data-id="${r.x.id}" data-je="1">${esc(r.x.pay && r.x.pay.no ? r.x.pay.no : r.x.no)}</button></td><td>${money(r.amt, false)}</td></tr>`).join("")}</tbody></table></section>` : "";
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(V.title)} ${esc(DD.no)} ${docViewStatus(V)}</h2><div class="row">${docViewActions(V)}<button class="btn" data-act="close-ledger">Close</button></div></div>
    <div class="dlg-body stack doc-view">${isLocked(e.date) ? `<p class="hint" style="margin:0">Dated in a closed period, so it can’t be changed or deleted.</p>` : ""}${paper}${payHtml}</div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
// Prints just the document: the rest of the page is hidden while the print dialog is open.
function docViewPrint(){
  document.body.classList.add("print-doc");
  const done = () => { document.body.classList.remove("print-doc"); window.removeEventListener("afterprint", done); };
  window.addEventListener("afterprint", done);
  window.print();

}
