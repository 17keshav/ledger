"use strict";
/* ---------- Batch actions ----------
   1. The Invoices & bills list has a tick box on each posted document (ui.docSel, ids). With any ticked, a bar above the list
      prints them together (docBatchPrint: every document's paper in the preview dialog, one per page), downloads them as one
      PDF (docBatchPdf, invoicePdfBlob drawing into one jsPDF), or deletes them (docBatchDel: two clicks; documents in a closed
      period, with payments, credits or write-offs applied, or with an automatic reversal in a closed period are left alone).
   2. Batch entry (Create, view "batch-entry"; ui.be {kind "bill"|"exp", from (paid-from account), rows, msg, done}): a grid of
      bills or paid expenses, one row each (date, vendor, number, account, description, amount, location, department), saved
      all or nothing: every row is checked first (beCheck), then each is saved as a bill (the invoices form's checks) or, for
      expenses, a journal entry debiting the account and crediting the account it was paid from, naming the vendor. */
const docSel = () => ui.docSel || (ui.docSel = []);
// Ticked documents that are still posted.
const docSelEntries = () => docSel().map(id => books.entries.find(e => e.id === id)).filter(e => e && docOf(e));
function docBatchBar(){
  const list = docSelEntries(); if (!list.length) return "";
  return `<div class="batch-bar" role="region" aria-label="Selected documents"><strong>${plural(list.length, "document", "documents")} selected</strong>
    <button class="btn" data-act="batch-print">Print</button>
    ${downloads ? `<button class="btn" data-act="batch-pdf">Download as one PDF</button>` : ""}
    <button class="btn danger" data-act="batch-del">Delete</button>
    <button class="btn" data-act="batch-clear">Clear</button></div>`;
}
// The printable paper of one document (the preview's), for printing several at once.
function docBatchPrint(){
  const list = docSelEntries(); if (!list.length) return;
  const papers = list.map(e => docPaperHtml(docViewData(e.id)));
  ui.docView = null;
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>Print ${plural(list.length, "document", "documents")}</h2><div class="row"><button class="btn primary" data-act="dv-print">Print</button><button class="btn" data-act="close-ledger">Close</button></div></div>
    <div class="dlg-body stack doc-view batch-print">${papers.join("")}</div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
async function docBatchPdf(){
  const list = docSelEntries(); if (!list.length || !downloads) return;
  let jsPDF;
  try { jsPDF = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return; }
  const doc = new jsPDF({unit:"pt", format:"letter"});
  for (const e of list) await invoicePdfBlob(e.id, doc);
  const name = `documents-${TODAY}.pdf`, res = await saveFile(name, doc.output("blob"));
  if (res === "ok") setStatus(`Saved ${name} with ${plural(list.length, "document", "documents")}`); else if (res === "declined") setStatus("Download cancelled");
}
// Why one document can't be deleted with the others, or "".
function docBatchDelProblem(e){
  if (isLocked(e.date)) return "in a closed period";
  const r = autoRevOf(e.id); if (r && isLocked(r.date)) return "its reversal is in a closed period";
  const D = docOf(e);
  if (e.inv && docPayments(docViewData(e.id)).length) return "has payments or credits applied";
  if (D && reversalsOf(e.id).length) return "has been reversed";
  return "";
}
function docBatchDel(){
  const list = docSelEntries(), skip = [], gone = new Set();
  for (const e of list){ const p = docBatchDelProblem(e); if (p) skip.push(`${docOf(e).no} (${p})`); else { gone.add(e.id); const r = autoRevOf(e.id); if (r) gone.add(r.id); } }
  if (gone.size){
    for (const e of books.entries) if (gone.has(e.id) && e.att && assets) for (const a of e.att) assets.delete(a.id).catch(() => {});
    books.entries = books.entries.filter(e => !gone.has(e.id));
    if (ui.doc && gone.has(ui.doc.id)) ui.doc = null;
  }
  const n = list.filter(e => gone.has(e.id)).length;
  ui.docSel = [];
  ui.docDone = `${n ? `Deleted ${plural(n, "document", "documents")}.` : "Nothing was deleted."}${skip.length ? ` Left alone: ${skip.slice(0, 5).join(", ")}${skip.length > 5 ? `, and ${skip.length - 5} more` : ""}.` : ""}`;
  if (n) persist();
  render();
}

/* ---------- Batch entry ---------- */
const beRow = (prev) => ({date:(prev && prev.date) || TODAY, p:"", no:"", a:"", desc:"", amt:"", loc:(prev && prev.loc) || onlyId(books.locations) || bkDefaultDims().loc, dept:(prev && prev.dept) || onlyId(books.departments) || bkDefaultDims().dept});
function beState(){
  if (!ui.be){ const r = beRow(); ui.be = {kind:"bill", from:"", rows:Array.from({length:5}, () => ({...r})), msg:"", probs:[], done:""}; }
  return ui.be;
}
const beFilled = r => !!(r.p || String(r.no).trim() || r.a || String(r.desc).trim() || String(r.amt).trim());
// Accounts an expense can be paid from: bank, cash and credit card accounts.
const beFromAccts = () => postable().filter(a => /^asset-cash/.test(baseCat(a.cat)) || /card/i.test(a.name) || bankAccounts().some(b => b.id === a.id)).filter((a, i, l) => l.indexOf(a) === i && !a.uf);
// Checks every filled row: [{i, msg}] (empty when all can be saved).
function beCheck(B){
  const probs = [], nos = new Map();
  if (B.kind === "exp" && !acctById(B.from)) probs.push({i:-1, msg:"Choose the account the expenses were paid from."});
  B.rows.forEach((r, i) => {
    if (!beFilled(r)) return;
    const bad = m => probs.push({i, msg:`Row ${i + 1}: ${m}`});
    const v = partyById(r.p), amt = parseAmt(r.amt);
    if (!r.date) return bad("pick a date.");
    if (isLocked(r.date)) return bad(lockErr(r.date));
    if (!v) return bad("choose a vendor.");
    if (!acctById(r.a) || acctById(r.a).header) return bad("choose an account.");
    if (!String(r.amt).trim() || isNaN(amt) || amt <= 0) return bad("enter an amount more than zero.");
    if (!locById(r.loc) || !deptById(r.dept)) return bad("choose a location and department.");
    if (B.kind === "bill"){
      const no = String(r.no).trim(); if (!no) return bad("enter the vendor’s bill number.");
      const k = v.id + "|" + keyOf(no); if (nos.has(k)) return bad(`bill number ${no} is also on row ${nos.get(k) + 1} for ${v.name}.`); nos.set(k, i);
      const D = beDoc(r), c = docCheck(D); if (c.msg) return bad(c.msg.replace(/\.$/, "") + ".");
    }
  });
  if (!probs.length && !B.rows.some(beFilled)) probs.push({i:-1, msg:"Fill in at least one row."});
  return probs;
}
function beDoc(r){
  const D = newDoc("ap", r.p); D.no = String(r.no).trim(); D.date = r.date; D.loc = r.loc; D.dept = r.dept;
  D.lines = [{...blankDocLine({loc:r.loc, dept:r.dept}), a:r.a, desc:String(r.desc).trim(), q:"1", p:centsToInput(parseAmt(r.amt))}];
  return D;
}
function beSave(){
  const B = beState(); B.probs = beCheck(B); B.done = "";
  if (B.probs.length){ B.msg = B.probs.length === 1 ? B.probs[0].msg : `${plural(B.probs.length, "row needs", "rows need")} fixing before anything is saved. ${B.probs[0].msg}`; render(); return; }
  const rows = B.rows.filter(beFilled), keepDoc = ui.doc, keepDone = ui.docDone, keepDraft = ui.draft;
  let total = 0;
  for (const r of rows){
    const amt = parseAmt(r.amt), v = partyById(r.p); total += amt;
    if (B.kind === "bill"){ ui.doc = beDoc(r); docSave(); }
    else {
      const d = newDraft(); d.date = r.date; d.memo = String(r.desc).trim() || `Expense, ${v.name}`;
      d.lines = [{...blankLine(), a:r.a, p:v.id, loc:r.loc, dept:r.dept, m:String(r.desc).trim(), d:centsToInput(amt), c:""},
        {...blankLine(), a:B.from, p:subOf(B.from) ? "" : v.id, loc:r.loc, dept:r.dept, m:String(r.no).trim() ? `Ref ${String(r.no).trim()}` : "", d:"", c:centsToInput(amt)}];
      ui.draft = d; saveDraft();
    }
  }
  ui.doc = keepDoc; ui.docDone = keepDone; ui.draft = keepDraft;
  B.rows = Array.from({length:5}, () => beRow(rows[rows.length - 1])); B.msg = ""; B.probs = [];
  B.done = `Saved ${plural(rows.length, B.kind === "bill" ? "bill" : "expense", B.kind === "bill" ? "bills" : "expenses")}, ${NF.format(total / 100)} in all.`;
  render();
}
function renderBatchEntry(){
  const B = beState(), vens = pickParties("vendor"), bad = new Set(B.probs.map(p => p.i));
  const dims = (list, sel, k, i, word) => `<select data-be="${k}" data-i="${i}" aria-label="${word}, row ${i + 1}">${[...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.code)}</option>`).join("")}</select>`;
  const total = B.rows.reduce((t, r) => t + (parseAmt(r.amt) > 0 ? parseAmt(r.amt) : 0), 0);
  const rows = B.rows.map((r, i) => `<tr class="${bad.has(i) ? "row-bad" : ""}">
    <td>${dateBox(`data-be="date" data-i="${i}" aria-label="Date, row ${i + 1}"`, r.date)}</td>
    <td><select data-be="p" data-i="${i}" aria-label="Vendor, row ${i + 1}"><option value="">Choose vendor</option>${vens.map(p => `<option value="${p.id}" ${p.id === r.p ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></td>
    <td><input data-be="no" data-i="${i}" value="${esc(r.no)}" style="width:8em" placeholder="${B.kind === "bill" ? "Bill no." : "Optional"}" aria-label="${B.kind === "bill" ? "Bill number" : "Reference"}, row ${i + 1}"></td>
    <td><select data-be="a" data-i="${i}" style="max-width:16em" aria-label="Account, row ${i + 1}">${docAcctOptions(r.a, "ap")}</select></td>
    <td><input data-be="desc" data-i="${i}" value="${esc(r.desc)}" placeholder="Description" aria-label="Description, row ${i + 1}"></td>
    <td class="amt"><input class="amt" data-be="amt" data-i="${i}" value="${esc(r.amt)}" inputmode="decimal" placeholder="0.00" style="width:7em" aria-label="Amount, row ${i + 1}"></td>
    <td>${dims(books.locations, r.loc, "loc", i, "Location")}</td><td>${dims(books.departments, r.dept, "dept", i, "Department")}</td>
    <td><button class="x" data-act="be-rm" data-i="${i}" aria-label="Remove row ${i + 1}">×</button></td></tr>`).join("");
  return `<div class="stack" style="max-width:1280px;margin:0 auto">
    ${B.done ? `<p class="msg ok" style="margin:0">${esc(B.done)}</p>` : ""}
    <section class="panel stack">
      <div class="seg-ctl" role="group" aria-label="What to enter">${[["bill", "Bills to pay later"], ["exp", "Expenses already paid"]].map(([k, l]) => `<button class="btn ${B.kind === k ? "on" : ""}" data-act="be-kind" data-v="${k}" aria-pressed="${B.kind === k}">${l}</button>`).join("")}</div>
      ${B.kind === "exp" ? `<label style="max-width:24em"><span class="lbl">Paid from${REQ}</span><select data-be="from"><option value="">Choose account</option>${beFromAccts().map(a => `<option value="${a.id}" ${a.id === B.from ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>` : ""}
      <p class="hint" style="margin:0">${B.kind === "bill" ? "One bill per row, each with one account line. They’re saved together, or not at all if a row has a problem. For bills with items or several lines, use the bill form." : "One expense per row, paid from the account above. Each is saved as a journal entry debiting the row’s account and naming the vendor, all together or not at all."}</p>
      <div class="lines-wrap"><table class="lines" style="min-width:1180px"><thead><tr><th>Date${REQ}</th><th>Vendor${REQ}</th><th>${B.kind === "bill" ? `Bill no.${REQ}` : "Ref"}</th><th>Account${REQ}</th><th>Description</th><th class="amt">Amount${REQ}</th><th>Location</th><th>Dept</th><th></th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr><td colspan="5"><button class="btn" data-act="be-add">Add row</button> <button class="btn" data-act="be-add" data-n="5">Add 5 rows</button></td><td class="amt"><strong>${money(total, false)}</strong></td><td colspan="3"></td></tr></tfoot></table></div>
      ${B.probs.length > 1 ? `<ul class="msg bad" style="margin:0">${B.probs.slice(0, 8).map(p => `<li>${esc(p.msg)}</li>`).join("")}</ul>` : ""}
      <div class="form-foot" style="margin:0"><span class="msg ${B.msg ? "bad" : ""}">${esc(B.msg)}</span><button class="btn" data-act="be-clear">Clear</button><button class="btn primary" data-act="be-save">Save ${B.kind === "bill" ? "bills" : "expenses"}</button></div>
    </section></div>`;
}
