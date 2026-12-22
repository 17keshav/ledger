"use strict";
/* ---------- Journal ---------- */
const keyOf = s => String(s ?? "").trim().toLowerCase();
function bumpNo(s){ const m = String(s).match(/^(.*?)(\d+)$/); return m ? m[1] + String(+m[2] + 1).padStart(m[2].length, "0") : String(s) + "-1"; }
function nextNo(list, fallback){
  let best = null, bn = -1;
  for (const s of list){ const m = String(s || "").match(/^(.*?)(\d+)$/); if (m && +m[2] > bn){ bn = +m[2]; best = String(s); } }
  return best ? bumpNo(best) : fallback;
}
const jeNoTaken = (no, exceptId) => { const k = keyOf(no); return books.entries.some(e => e.id !== exceptId && keyOf(e.no) === k); };
// The customer or vendor an invoice or bill is for.
const docParty = e => (e.lines.find(l => subOf(l.a) === e.inv.kind && l.p) || {}).p || "";
// Invoice numbers are unique across the company; bill numbers are the vendor's own, so only unique per vendor.
const sameDoc = (e, kind, no, pid) => e.inv && e.inv.kind === kind && keyOf(e.inv.no) === keyOf(no) && (kind !== "ap" || pid === undefined || docParty(e) === (pid || ""));
// Bills waiting for approval keep their numbers too.
const invNoTaken = (kind, no, exceptId, pid) => books.entries.some(e => e.id !== exceptId && sameDoc(e, kind, no, pid)) || (kind === "ap" && apprWaiting().some(e => e.id !== exceptId && sameDoc(e, kind, no, pid))) || (kind === "ar" && (books.waiting || []).some(e => e.id !== exceptId && sameDoc(e, kind, no, pid)));
function nextJeNo(){ let n = nextNo(books.entries.map(e => e.no), "JE-00001"); while (jeNoTaken(n)) n = bumpNo(n); return n; }
// Document kinds on the Journal form: ar invoice, ap bill, cn customer credit note, dn vendor return (debit note).
const docSub = t => t === "ar" || t === "cn" ? "ar" : t === "ap" || t === "dn" ? "ap" : "";
const isCredit = t => t === "cn" || t === "dn";
// The side a document sells or buys on: a sales receipt prices and posts its items like an invoice.
const docSide = t => t === "sr" ? "ar" : docSub(t);
const cnNoTaken = (kind, no, exceptId) => books.entries.some(e => e.id !== exceptId && e.cn && e.cn.kind === docSub(kind) && keyOf(e.cn.no) === keyOf(no));
function nextInvNo(kind){
  if (isCredit(kind)){ let n = nextNo(books.entries.filter(e => e.cn && e.cn.kind === docSub(kind)).map(e => e.cn.no), kind === "cn" ? "CN-0001" : "RTN-0001"); while (cnNoTaken(kind, n)) n = bumpNo(n); return n; }
  if (kind === "sr") return nextSrNo();
  if (kind !== "ar") return "";
  let n = nextNo(books.entries.filter(e => e.inv && e.inv.kind === kind).map(e => e.inv.no), "INV-1001");
  while (invNoTaken(kind, n)) n = bumpNo(n);
  return n;
}
const onlyId = list => list && list.length === 1 ? list[0].id : "";
const blankLine = prev => ({a:"", p:"", inv:"", icl:"", loc:(prev && prev.loc) || onlyId(books.locations), dept:(prev && prev.dept) || onlyId(books.departments), d:"", c:""});
const newDraft = () => ({id:null, no:nextJeNo(), date:TODAY, memo:"", type:"je", invNo:"", due:"", lines:[blankLine(), blankLine()]});
function accountOptions(sel){
  const order = acctTreeOrder();
  return `<option value="">Choose account</option>` + TYPES.map(([t,label]) => {
    const list = order.filter(x => CATS[x.a.cat].t === t);
    return list.length ? `<optgroup label="${label}">${list.map(({a, depth}) => a.header
      ? `<option disabled>${esc(a.code)} ${esc(a.name)}</option>`
      : `<option value="${a.id}" ${a.id===sel?"selected":""}>${"\u00a0\u00a0\u00a0".repeat(depth)}${esc(a.code)} ${esc(a.name)}</option>`).join("")}</optgroup>` : "";
  }).join("");
}
function dimOptions(list, sel, word){
  return `<option value="">Choose ${word}</option>` + [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id===sel?"selected":""}>${esc(dimLabel(x))}</option>`).join("");
}
function openInvoices(sub, pid, exceptId){
  const p = partyById(pid); if (!p) return [];
  return ageItems(subTxns(sub, "9999-12-31", exceptId)[pid] || [], p.terms, TODAY).items.filter(o => o.no && o.open > 0);
}
function partyPicker(l, i){
  const a = acctById(l.a);
  if (a && a.ic) return `<select data-l="icl" aria-label="${a.ic === "rec" ? "Due from" : "Due to"} location, line ${i+1}"><option value="">${a.ic === "rec" ? "Due from" : "Due to"} location…</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id===l.icl?"selected":""}>${a.ic === "rec" ? "Due from" : "Due to"} ${esc(dimLabel(x))}</option>`).join("")}</select>`;
  const sub = subOf(l.a);
  if (!sub){
    const og = (label, kind) => { const list = pickParties(kind, l.p); return list.length ? `<optgroup label="${label}">${list.map(p => `<option value="${p.id}" ${p.id===l.p?"selected":""}>${esc(p.name)}</option>`).join("")}</optgroup>` : ""; };
    return `<select data-l="p" aria-label="Name, line ${i+1}"><option value="">No name</option>${og("Customers","customer")}${og("Vendors","vendor")}</select>`;
  }
  const S = SUBS[sub], w = S.party.toLowerCase();
  let html = `<select data-l="p" aria-label="${S.party}, line ${i+1}"><option value="">Choose ${w}</option>${pickParties(S.kind, l.p).map(p => `<option value="${p.id}" ${p.id===l.p?"selected":""}>${esc(p.name)}</option>`).join("")}</select>`;
  if (!pickParties(S.kind).length) html += `<div class="hint bad">${esc(partyMissing(S.kind))}</div>`;
  else if (partyById(l.p) && ui.draft.type !== sub){
    const items = openInvoices(sub, l.p, ui.draft.id), cur = keyOf(l.inv);
    html += `<select class="party" data-l="inv" aria-label="${S.doc} that line ${i+1} pays"><option value="">Apply to oldest ${S.doc}s</option>${items.map(o => `<option value="${esc(o.no)}" ${keyOf(o.no) === cur ? "selected" : ""}>${esc(o.no)}, ${NF.format(o.open/100)} open</option>`).join("")}${l.inv && !items.some(o => keyOf(o.no) === cur) ? `<option value="${esc(l.inv)}" selected>${esc(l.inv)}</option>` : ""}</select>`;
  }
  return html;
}
function renderJournal(){
  if (!ui.draft){ ui.draft = newDraft(); ui.draft.blank = true; }
  const d = ui.draft;
  const lineRows = d.lines.map((l,i) => `<tr data-i="${i}">
      <td><select data-l="a" aria-label="Account, line ${i+1}">${accountOptions(l.a)}</select></td>
      <td>${partyPicker(l,i)}</td>
      <td><select data-l="loc" aria-label="Location, line ${i+1}">${dimOptions(books.locations, l.loc, "location")}</select></td>
      <td><select data-l="dept" aria-label="Department, line ${i+1}">${dimOptions(books.departments, l.dept, "department")}</select></td>
      <td class="amt"><input class="amt" inputmode="decimal" data-l="d" value="${esc(l.d)}" placeholder="0.00" aria-label="Debit, line ${i+1}"></td>
      <td class="amt"><input class="amt" inputmode="decimal" data-l="c" value="${esc(l.c)}" placeholder="0.00" aria-label="Credit, line ${i+1}"></td>
      <td>${d.lines.length > 2 ? `<button class="x" data-act="rmline" data-i="${i}" aria-label="Remove line ${i+1}">×</button>` : ""}</td>
    </tr>`).join("");
  const q = ui.filter.trim().toLowerCase();
  let list = [...books.entries].reverse();
  if (q) list = list.filter(e => e.memo.toLowerCase().includes(q) || keyOf(e.no).includes(q) || (e.inv && keyOf(e.inv.no).includes(q)) || (e.cn && keyOf(e.cn.no).includes(q)) || (e.pay && keyOf(e.pay.no).includes(q)) || e.lines.some(l => lineLabel(l).toLowerCase().includes(q) || keyOf(l.inv).includes(q)) || e.date.includes(q));
  const total = list.length;
  list = list.slice(0, ui.shown);
  const lbl = l => lineLabel(l) + (l.inv ? `, pays ${l.inv}` : "");
  const dims = l => { const x = [locById(l.loc), deptById(l.dept)].filter(Boolean).map(dimLabel); return x.length ? ` <span class="hint">${esc(x.join(", "))}</span>` : ""; };
  const faIds = faPurchaseIds();
  const entries = list.map(e => {
    const dr = e.lines.filter(l => l.d), cr = e.lines.filter(l => l.c);
    return `<div class="entry ${ui.flashId===e.id?"flash":""}">
      <div class="entry-top"><span class="d">${fmtDate(e.date,true)}</span>
        <span class="m"><span class="no">${esc(e.no || "")}</span> ${esc(e.memo || "No description")}${e.inv ? ` <span class="pill">${e.inv.kind === "ar" ? "Invoice" : "Bill"} ${esc(e.inv.no)}</span>` : ""}${e.sr ? ` <span class="pill">Sales receipt ${esc(e.sr.no)}</span>` : ""}${e.bld ? ` <span class="pill">Build ${esc(e.bld.no)}</span>` : ""}${e.rec ? ` <span class="pill" title="Created from a recurring schedule">Recurring</span>` : ""}${revPills(e)}${e.cn ? ` <span class="pill">${e.cn.kind === "ar" ? "Credit note" : "Vendor return"} ${esc(e.cn.no)}</span>` : ""}${e.pay ? ` <span class="pill">${e.pay.kind === "ar" ? "Receipt" : "Payment"} ${esc(e.pay.no)}</span>` : ""}${attCount(e.att)}</span>
        <span class="acts">${rowMenu(docOf(e) ? `<button class="btn mini-btn" data-act="doc-view" data-id="${e.id}">View</button>` : `<button class="btn mini-btn" data-act="edit" data-id="${e.id}">Edit</button>`, [
          docOf(e) ? rmItem("doc-edit", e.id, "Edit") : "", docOf(e) ? rmItem("doc-copy", e.id, "Copy") : "",
          docOf(e) && downloads ? rmItem("pdf", e.id, "Download PDF") : "",
          docOf(e) && docOf(e).kind === "ar" ? rmItem("email", e.id, "Email") : "",
          e.pay || e.cn || e.sr || e.bld || e.revOf ? "" : rmItem("rec-new", e.id, "Repeat", `title="Make this repeat every week, month, quarter or year"`),
          revButton(e, ""),
          faIds.has(e.id) ? rmItem("fa-from", e.id, "Add to fixed assets", `title="Add this purchase to the fixed asset register"`) : "",
          rmItem("del", e.id, "Delete", "", "danger")], `More actions for ${e.no || "this entry"}`)}</span></div>
      <table class="mini"><tbody>
        ${dr.map(l => `<tr><td>${esc(lbl(l))}${dims(l)}</td><td class="amt">${money(l.d)}</td><td class="amt"></td></tr>`).join("")}
        ${cr.map(l => `<tr><td class="cr">${esc(lbl(l))}${dims(l)}</td><td class="amt"></td><td class="amt">${money(l.c)}</td></tr>`).join("")}
      </tbody></table>${attBlock(e.att, "entry", e.id, "")}</div>`;
  }).join("");
  ui.flashId = null;
  const notice = ui.notice; ui.notice = "";
  const isInv = d.type !== "je", w = {ar:"invoice", ap:"bill", cn:"credit note", dn:"vendor return"}[d.type] || "bill";
  const formHtml = `<section class="panel" id="entry-form">
      <h2>${d.id ? "Edit journal entry" : "New journal entry"}</h2>
      <p class="hint">Every entry needs a unique entry number and must balance. Each line needs a location and a department; a name is optional except on receivables and payables lines. Customer invoices and vendor bills also need a unique invoice or bill number.</p>
      <div class="fields hdr">
        <label><span class="lbl">Entry no.${REQ}</span><input data-f="no" value="${esc(d.no)}" autocomplete="off"></label>
        <label><span class="lbl">Date${REQ}</span>${dateBox(`data-f="date"`, d.date)}</label>
        <label>Type<select data-f="type"><option value="je" ${d.type==="je"?"selected":""}>Journal entry</option><option value="ar" ${d.type==="ar"?"selected":""}>Customer invoice</option><option value="ap" ${d.type==="ap"?"selected":""}>Vendor bill</option><option value="cn" ${d.type==="cn"?"selected":""}>Customer credit note</option><option value="dn" ${d.type==="dn"?"selected":""}>Vendor return</option></select></label>
        ${isCredit(d.type) ? `<label><span class="lbl">${d.type === "cn" ? "Credit note no." : "Return no."}${REQ}</span><input data-f="invNo" value="${esc(d.invNo)}" autocomplete="off"></label>
          <p class="hint" style="margin:0;align-self:end;grid-column:span 2">${d.type === "cn" ? "On the receivables line below, choose the invoice this credits, or leave it to settle the oldest invoices. Returned items go back into stock at the cost they left at." : "On the payables line below, choose the bill this reduces. Returned items leave stock at cost; any difference from the credit you get goes to Inventory adjustments."}</p>`
        : isInv ? `<label><span class="lbl">${d.type === "ar" ? "Invoice no." : "Vendor’s bill no."}${REQ}</span><input data-f="invNo" value="${esc(d.invNo)}" autocomplete="off"></label>
          <label>Due date${dateBox(`data-f="due"`, d.due)}</label>
          <p class="hint" style="margin:0;align-self:end">Leave the due date blank to use the ${d.type === "ar" ? "customer" : "vendor"}’s payment terms. With no terms, it’s due on the ${d.type === "ar" ? "invoice" : "bill"} date.</p>` : ""}
        <label class="wide">Description<input data-f="memo" value="${esc(d.memo)}" placeholder="${isInv ? `For example, ${w} for March deliveries` : "For example, paid March rent"}"></label>
        ${prjSelect(d.prj, `data-f="prj"`)}
        ${d.rcpt ? `<p class="hint" style="margin:0;align-self:end">${rcptLink(d.rcpt)}</p>` : ""}
      </div>
      ${revBlock(d)}
      ${itemRowsBlock(d)}
      <div class="lines-wrap"><table class="lines">
        <thead><tr><th>Account${REQ}</th><th>Name</th><th>Location${REQ}</th><th>Department${REQ}</th><th class="amt">Debit</th><th class="amt">Credit</th><th></th></tr></thead>
        <tbody>${lineRows}</tbody>
        <tfoot><tr><td colspan="4"><button class="btn" data-act="addline">Add line</button></td><td class="amt" id="tot-d"></td><td class="amt" id="tot-c"></td><td></td></tr></tfoot>
      </table></div>
      ${attBlock(d.att, "draft", "", "Supporting documents") || `<p class="hint">Supporting documents can be attached once file uploads are available in this view.</p>`}
      <div class="form-foot"><span class="msg" id="balmsg"></span>
        <button class="btn" data-act="icfix" id="icfix" hidden>Add intercompany lines</button>
        <button class="btn" data-act="negok" id="negok" hidden>Post anyway</button>
        <button class="btn" data-act="cancel">Cancel</button>
        <button class="btn primary" data-act="save" id="savebtn">${d.id ? "Save changes" : "Save entry"}</button></div>
    </section>`;
  return `<div class="journal">
    ${d.blank ? "" : formHtml}
    <section class="panel">
      <div class="ent-head"><h2>Entries <span class="hint">(${books.entries.length})</span></h2>
        <input type="search" data-f="filter" value="${esc(ui.filter)}" placeholder="Search by number, description, account or date" aria-label="Search entries">
        <button class="btn" data-act="imp-open" data-type="je">Import entries</button></div>
      ${notice ? `<p class="msg ok" style="font-size:.9rem;margin:0 0 8px">${esc(notice)}</p>` : ""}
      ${entries || (q ? `<p class="hint">No entries match that search.</p>` : emptyState("No journal entries yet", "Record your first entry, or bring entries in from a spreadsheet.", `<button class="btn primary" data-act="j-new">New journal entry</button><button class="btn" data-act="imp-open" data-type="je">Import entries</button>`))}
      ${total > ui.shown ? `<div class="more"><button class="btn" data-act="more">Show more (${total - ui.shown} older)</button></div>` : ""}
    </section>
  </div>`;
}
function draftState(){
  const d = ui.draft; let td = 0, tc = 0, bad = false, used = 0;
  const IR = itemRowLines(d), all = [...d.lines, ...IR.lines];
  for (const l of all){
    const dv = parseAmt(l.d), cv = parseAmt(l.c);
    if (isNaN(dv) || isNaN(cv)) { bad = true; continue; }
    if ((dv || cv) && !acctById(l.a)) bad = "acct";
    else if ((dv || cv) && acctById(l.a) && acctById(l.a).header) bad = "header";
    else if ((dv || cv) && subOf(l.a) && !partyById(l.p)) bad = bad || "party";
    else if ((dv || cv) && !locById(l.loc)) bad = bad || "loc";
    else if ((dv || cv) && !deptById(l.dept)) bad = bad || "dept";
    else if ((dv || cv) && acctById(l.a).ic && (!locById(l.icl) || l.icl === l.loc)) bad = bad || "icl";
    if (dv || cv) used++;
    td += dv; tc += cv;
  }
  let hdr = "";
  const lk = lockErr(d.date, d.id ? (books.entries.find(e => e.id === d.id) || {}).date : "");
  if (lk) hdr = lk;
  else if (autoRevErr(d)) hdr = autoRevErr(d);
  else if (!d.no.trim()) hdr = "Enter an entry number.";
  else if (jeNoTaken(d.no, d.id)) hdr = `Entry number ${d.no.trim()} is already used.`;
  else if (isCredit(d.type)){
    const sub = docSub(d.type), S = SUBS[sub], w = d.type === "cn" ? "credit note" : "return";
    const cl = d.lines.filter(l => subOf(l.a) === sub && (parseAmt(l.d) || parseAmt(l.c)));
    const net = cl.reduce((x,l) => x + S.sign * ((parseAmt(l.d)||0) - (parseAmt(l.c)||0)), 0);
    if (!d.invNo.trim()) hdr = `Enter the ${w} number.`;
    else if (cnNoTaken(d.type, d.invNo, d.id)) hdr = `${d.type === "cn" ? "Credit note" : "Return"} number ${d.invNo.trim()} is already used.`;
    else if (!cl.length) hdr = `A ${w} needs a line on the ${S.word} account.`;
    else if (new Set(cl.map(l => l.p)).size > 1) hdr = `All ${S.word} lines on a ${w} must be for the same ${S.party.toLowerCase()}.`;
    else if (net >= 0) hdr = `A ${w} must ${d.type === "cn" ? "credit" : "debit"} the ${S.word} account.`;
  }
  else if (d.type === "sr"){
    const net = d.lines.filter(l => l.a === d.srA).reduce((x, l) => x + (parseAmt(l.d) || 0) - (parseAmt(l.c) || 0), 0);
    if (!d.invNo.trim()) hdr = "Enter the sales receipt number.";
    else if (srNoTaken(d.invNo, d.id)) hdr = `Sales receipt number ${d.invNo.trim()} is already used.`;
    else if (!acctById(d.srA)) hdr = "Choose the account the money went into.";
    else if (net <= 0) hdr = "A sales receipt must add money to the account it’s deposited to. Check the amounts.";
  }
  else if (d.type !== "je"){
    const S = SUBS[d.type], w = d.type === "ar" ? "invoice" : "bill";
    const cl = d.lines.filter(l => subOf(l.a) === d.type && (parseAmt(l.d) || parseAmt(l.c)));
    const net = cl.reduce((x,l) => x + S.sign * ((parseAmt(l.d)||0) - (parseAmt(l.c)||0)), 0);
    const dp = partyById((cl.find(l => l.p) || {}).p);
    if (!d.invNo.trim()) hdr = `Enter the ${w} number.`;
    else if (invNoTaken(d.type, d.invNo, d.id, d.type === "ap" ? (dp ? dp.id : "") : undefined)) hdr = d.type === "ap" ? `Bill number ${d.invNo.trim()} is already used for ${dp ? dp.name : "this vendor"}.` : `Invoice number ${d.invNo.trim()} is already used.`;
    else if (!cl.length) hdr = `A ${w} needs a line on the ${S.word} account.`;
    else if (new Set(cl.map(l => l.p)).size > 1) hdr = `All ${S.word} lines on a ${w} must be for the same ${S.party.toLowerCase()}.`;
    else if (net <= 0) hdr = `A ${w} must ${d.type === "ar" ? "debit" : "credit"} the ${S.word} account.`;
  }
  if (IR.probs.length && !bad) bad = "item";
  let negfix = false;
  if (!hdr && !bad){ const sh = stockShort(d); if (sh.length && !d.negOk){ hdr = `Not enough stock: ${sh.slice(0, 3).join("; ")}${sh.length > 3 ? `, and ${sh.length - 3} more` : ""}.`; negfix = true; } }
  let icfix = false;
  if (!hdr && !bad && td === tc){
    const pairs = icPairs(all.map(l => ({loc:l.loc, dept:l.dept, d:parseAmt(l.d) || 0, c:parseAmt(l.c) || 0})));
    if (pairs.length){
      const off = pairs.map(p => `${dimLabel(locById(p.payLoc))} has ${NF.format(p.amt/100)} more debits`).join("; ");
      hdr = `Each location must balance on its own: ${off}.`; icfix = true;
    }
  }
  return {td, tc, bad, used, hdr, icfix, negfix, itemProb: IR.probs[0] || ""};
}
function updateTotals(){
  const s = draftState(), msg = $("#balmsg"), btn = $("#savebtn");
  if (!msg) return;
  $("#tot-d").innerHTML = money(s.td,false); $("#tot-c").innerHTML = money(s.tc,false);
  let text = "", ok = false;
  if (s.bad === true) text = "Amounts must be positive numbers.";
  else if (s.bad === "acct") text = "Choose an account for each line with an amount.";
  else if (s.bad === "party") text = "Choose a customer or vendor for each receivables or payables line.";
  else if (s.bad === "header") text = "Header accounts can’t be posted to. Choose one of their sub-accounts.";
  else if (s.bad === "loc") text = "Choose a location for each line with an amount.";
  else if (s.bad === "dept") text = "Choose a department for each line with an amount.";
  else if (s.bad === "icl") text = "Choose the other location on each intercompany line.";
  else if (s.bad === "item") text = s.itemProb + ".";
  else if (!s.td && !s.tc) text = s.hdr && /already used/.test(s.hdr) ? s.hdr : "Enter amounts to begin.";
  else if (s.td !== s.tc) text = `Out of balance by ${NF.format(Math.abs(s.td - s.tc)/100)}`;
  else if (s.used < 2) text = "An entry needs at least two lines.";
  else if (!ui.draft.date) text = "Pick a date.";
  else if (s.hdr) text = s.hdr;
  else { text = "Balanced"; ok = true;
    const ids = (books.items || []).length ? invAcctIds() : new Set();
    if (ui.draft.lines.some(l => ids.has(l.a) && !l.item && (parseAmt(l.d) || parseAmt(l.c)))) text = "Balanced. Note: a line posts to an inventory account without an item, so stock values won’t include it. Use item lines, Opening stock or Link balance instead.";
  }
  msg.textContent = text; msg.className = "msg " + (ok ? "ok" : (s.td || s.tc || /already used/.test(text) ? "bad" : ""));
  btn.disabled = !ok;
  const fix = $("#icfix"); if (fix) fix.hidden = !(s.icfix && text === s.hdr);
  const nok = $("#negok"); if (nok) nok.hidden = !(s.negfix && text === s.hdr);
}
function saveDraft(){
  const s = draftState(); if (s.bad || s.td !== s.tc || !s.td || s.used < 2 || s.hdr || !ui.draft.date) return;
  const d = ui.draft;
  const lines = d.lines.map(l => {
    const sub = subOf(l.a), out = {a:l.a, d:parseAmt(l.d), c:parseAmt(l.c), loc:l.loc, dept:l.dept};
    if (partyById(l.p)) out.p = l.p;
    if (l.m) out.m = l.m;
    if (sub && l.inv && sub !== d.type) out.inv = l.inv;
    if (acctById(l.a) && acctById(l.a).ic && l.icl) out.icl = l.icl;
    for (const k of ["item", "qty", "sq", "auto", "ag", "tx", "txr", "ud", "bc", "bm", "bid", "bfrom", "tl", "bx", "lot", "lots", "sol", "pol", "sn", "bin", "pvg", "ppv", "rpol", "rq", "tq", "rg", "rt", "pap", "paq", "pad", "ia", "lcs", "lcv", "pk"]) if (l[k] !== undefined && l[k] !== "") out[k] = l[k];
    return out;
  }).filter(l => l.d || l.c || l.auto || l.item);
  const srcNo = (d.lines.find(l => subOf(l.a) === "ar" && l.inv) || {}).inv;
  const srcE = d.type === "cn" && srcNo ? books.entries.find(e => e.inv && e.inv.kind === "ar" && keyOf(e.inv.no) === keyOf(srcNo)) : null;
  for (const r of itemRowLines(d).lines){
    const it = itemById(r.item), L = r.loc, D = r.dept, inv = it.inv || invDefaults().inv, cogs = it.cogs || invDefaults().cogs, ag = "g" + uid(), st = lines.length;
    if (d.type === "ap") lines.push(...rvBillLines(d, r, it, {a:r.a, d:r.amt, c:0, loc:L, dept:D, item:r.item, qty:r.iq, m:it.name, ...(r.lot ? {lot:r.lot} : {}), ...(r.pol ? {pol:r.pol} : {}), ...(r.sn ? {sn:r.sn} : {})}));
    else if (d.type === "cn"){
      lines.push({a:r.a, d:r.amt, c:0, loc:L, dept:D, item:r.item, sq:-r.iq, m:it.name, ...(r.txr ? {txr:r.txr} : {}), ...(r.sn ? {sn:r.sn} : {})});
      const src = srcE ? {src:srcE.id} : {};
      if (d.dmg) lines.push({a:cogs, d:0, c:0, loc:L, dept:D, item:r.item, auto:"cogs", ag, rq:r.iq, ...src}, {a:adjAcct(), d:0, c:0, loc:L, dept:D, item:r.item, auto:"adj", ag});
      else lines.push({...saleInv(it, d.date), d:0, c:0, loc:L, dept:D, item:r.item, qty:r.iq, auto:"in", ag, ...src}, {a:cogs, d:0, c:0, loc:L, dept:D, item:r.item, auto:"cogs", ag});
    }
    else if (d.type === "dn") lines.push({a:inv, d:0, c:0, loc:L, dept:D, item:r.item, qty:-r.iq, auto:"out", ag, m:it.name}, {a:adjAcct(), d:0, c:0, loc:L, dept:D, item:r.item, auto:"adj", ag, fix:r.amt, ...(r.sn ? {sn:r.sn} : {})});
    else {
      const ag = "g" + uid();
      lines.push({a:r.a, d:0, c:r.amt, loc:r.loc, dept:r.dept, item:r.item, sq:r.iq, m:it.name, ...(r.txr ? {txr:r.txr} : {}), ...(r.sol ? {sol:r.sol} : {}), ...(r.sn ? {sn:r.sn} : {})},
        {a:it.cogs || invDefaults().cogs, d:0, c:0, loc:r.loc, dept:r.dept, item:r.item, auto:"cogs", ag},
        {...saleInv(it, d.date), d:0, c:0, loc:r.loc, dept:r.dept, item:r.item, qty:-r.iq, auto:"out", ag});
    }
    // Case packs (case-packs.js): the line a document row reads back from keeps the pack it was entered in.
    if (r.pk) for (const l of lines.slice(st)) if (pkRowLine(d.type, l)) l.pk = r.pk;
  }
  const entry = {id: d.id || uid(), no:d.no.trim(), date:d.date, memo:d.memo.trim(), lines, ...(d.pay ? {pay:d.pay} : {}), ...(d.rec ? {rec:d.rec} : {}), ...(d.revOf && d.type === "je" ? {revOf:d.revOf, ...(d.revAuto ? {revAuto:true} : {})} : {}), ...(d.att && d.att.length ? {att:d.att} : {})};
  const was = d.id ? books.entries.find(e => e.id === d.id) : null;
  // Kept when an entry is changed in the Journal: royalty bills, the bank statement line it came from, deposits and write-offs.
  if (was) for (const k of ["roy", "bank", "dpst", "wo", "ppay", "mile", "pr", "prpay", "bld", "subs", "chan", "cmr", "rcv", "isc", "lc"]) if (was[k]) entry[k] = was[k];
  if (d.cf && Object.keys(d.cf).length) entry.cf = d.cf;
  if (d.prj) entry.prj = d.prj;
  if (d.po && ["ar", "ap", "cn", "dn", "sr"].includes(d.type)) entry.po = d.po;
  if (d.rcpt) entry.rcpt = d.rcpt;
  if (d.fx && d.type !== "je") entry.fx = d.fx;
  if (isCredit(d.type)) entry.cn = {kind:docSub(d.type), no:d.invNo.trim(), ...(d.type === "cn" && d.dmg ? {dmg:true} : {})};
  else if (d.type === "sr"){ entry.sr = {no:d.invNo.trim(), a:d.srA, ...(d.srM ? {m:d.srM} : {})}; (books.srSet ||= {}).a = d.srA; }
  else if (d.type !== "je"){
    const p = partyById((lines.find(l => subOf(l.a) === d.type && l.p) || {}).p);
    entry.inv = {kind:d.type, no:d.invNo.trim(), due: d.due || dueFor(d.date, p)};
  }
  shipStamp(entry, d, was);
  if (d.id){ const i = books.entries.findIndex(e => e.id === d.id); if (i >= 0) books.entries[i] = entry; else books.entries.push(entry); }
  else books.entries.push(entry);
  if (!entry.revOf) syncAutoRev(entry, d.type === "je" && d.autoRev ? d.revOn || nextPeriodStart(d.date) : "");
  if (d.removed && assets){ for (const aid of d.removed) if (!(entry.att || []).some(a => a.id === aid)) assets.delete(aid).catch(() => {}); }
  sortEntries(books.entries);
  ui.flashId = entry.id;
  const keepDate = entry.date;
  ui.draft = newDraft(); ui.draft.date = keepDate; ui.draft.blank = true;
  persist(); render();
}
// Opens the Journal with its form showing: an unsaved entry in progress stays; otherwise a new one, dated like the last one saved.
function jOpen(){
  if (!ui.draft || ui.draft.blank){ const keep = ui.draft ? ui.draft.date : ""; ui.draft = newDraft(); if (keep) ui.draft.date = keep; }
  if (ui.view === "journal") render(); else go("journal");
  foFocus("#entry-form");
}
function draftFromEntry(e){
  const d = {id:e.id, no:e.no || "", date:e.date, memo:e.memo, pay:e.pay, rec:e.rec, att:e.att ? [...e.att] : [], type:e.inv ? e.inv.kind : "je", invNo:e.inv ? e.inv.no : "", due:e.inv ? e.inv.due || "" : "",
    lines:e.lines.map(l => ({a:l.a, p:l.p||"", inv:l.inv||"", icl:l.icl||"", loc:l.loc||"", dept:l.dept||"", m:l.m||"", d:centsToInput(l.d), c:centsToInput(l.c), ...["item","qty","sq","auto","ag","tx","txr","ud","bc","bm","bid","bfrom","tl","bx","lot","lots","sol","pol","sn","bin","pvg","ppv","rpol","rq","tq","rg","rt","pap","paq","pad","lcs","lcv","pk"].reduce((o, k) => (l[k] !== undefined ? {...o, [k]:l[k]} : o), {})}))};
  if (e.cf) d.cf = {...e.cf};
  if (e.prj) d.prj = e.prj;
  if (e.po) d.po = e.po;
  if (e.ship) d.ship = {...e.ship};
  if (e.fx && docOf(e)) d.fx = e.fx;
  if (e.rcpt) d.rcpt = e.rcpt;
  const ar = autoRevOf(e.id);
  if (ar){ d.autoRev = true; d.revOn = ar.date; }
  if (e.revOf){ d.revOf = e.revOf; d.revAuto = !!e.revAuto; }
  const dk = e.inv ? e.inv.kind : e.cn ? (e.cn.kind === "ar" ? "cn" : "dn") : e.sr ? "sr" : "";
  if (e.cn){ d.type = dk; d.invNo = e.cn.no; d.dmg = !!e.cn.dmg; d.due = ""; }
  if (e.sr){ d.type = "sr"; d.invNo = e.sr.no; d.srA = e.sr.a; d.srM = e.sr.m || ""; d.due = ""; }
  if (dk){
    const isRow = l => pkRowLine(dk, l);
    const rows = e.lines.filter(isRow).map(l => {
      const q = dk === "dn" ? -((e.lines.find(k => k.ag === l.ag && k.auto === "out") || {}).qty || 0) : Math.abs(l.sq || l.qty || l.rq || l.tq);
      const v = dk === "ar" || dk === "sr" ? l.c - l.d : dk === "dn" ? l.fix : l.d - l.c + (dk === "ap" ? cmPvOf(e, l) : 0), it = itemById(l.item);
      return {t:itemLabel(it), ...pkRowBack(l, q, v), loc:l.loc || "", dept:l.dept || "", ...(l.txr ? {txr:l.txr} : {}), ...(l.lot ? {lot:l.lot} : {}), ...(l.sol ? {sol:l.sol} : {}), ...(l.pol ? {pol:l.pol} : {}), ...(l.sn ? {sn:l.sn} : {})}; });
    if (rows.length){
      // Automatic cost lines are rebuilt when the document is saved again.
      const drop = new Set(e.lines.filter(l => isRow(l) || l.ag || l.ppv).map(l => e.lines.indexOf(l)));
      d.lines = d.lines.filter((_, i) => !drop.has(i)); d.items = rows;
      while (d.lines.length < 2) d.lines.push(blankLine());
    }
  }
  return d;
}
function editEntry(id){
  const e = books.entries.find(x => x.id === id); if (!e) return;
  // Sales receipts are changed on the invoices form, which keeps the deposit line equal to the sale.
  if (e.sr){ ui.doc = docFromEntry(e); ui.docDone = ""; const dl = $("#ledger"); if (dl.open) dl.close(); if (ui.view === "documents") render(); else go("documents"); setTimeout(() => foFocus("#doc-form"), 60); return; }
  if (!ui.draft || ui.draft.id !== e.id) dropDraft();
  ui.draft = draftFromEntry(e);
  const dl = $("#ledger"); if (dl.open) dl.close();
  const scroll = () => { const f = $("#entry-form"); if (f) f.scrollIntoView({behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block:"start"}); };
  if (ui.view !== "journal"){ go("journal"); setTimeout(scroll, 80); } else { render(); scroll(); }
}

