"use strict";
/* ---------- Writing off bad debts ----------
   An invoice that won't be collected is written off: an entry (e.wo = {no: the invoice no.}) debits a bad debt expense account
   and credits receivables for that invoice, split over the invoice's own receivables lines so each location keeps balancing.
   It opens as a form at the top of Receivables (ui.wo), from the invoice list, the books health check or Collections.
   Sales tax isn't taken back: a credit note does that. */
const woAcct = () => postable().find(a => CATS[a.cat].t === "expense" && /bad debt/i.test(a.name)) || null;
function woEnsure(){
  let a = woAcct(); if (a) return a;
  const cat = "exp-op", code = nextCode(cat);
  const parent = books.accounts.find(h => h.header && secOf(h.cat) === secOf(cat) && baseCat(h.cat) === cat);
  let id = "a" + code; if (books.accounts.some(x => x.id === id)) id = "a" + uid();
  a = {id, code, name:"Bad debts", cat, ...(parent ? {parent:parent.id} : {})};
  books.accounts.push(a);
  return a;
}
const woOpenAmt = W => (openInvoices("ar", W.pid).find(o => keyOf(o.no) === keyOf(W.no)) || {open:0}).open;
function woOpen(entryId){
  const e = books.entries.find(x => x.id === entryId); if (!e || !e.inv || e.inv.kind !== "ar") return;
  const pid = docParty(e), open = woOpenAmt({pid, no:e.inv.no});
  if (!open){ setStatus(`${e.inv.no} has nothing left to write off`, true); return; }
  const a = woAcct();
  ui.wo = {id:e.id, no:e.inv.no, pid, date:TODAY, amt:centsToInput(open), acct:a ? a.id : "__new", memo:`Bad debt written off: ${e.inv.no}`, msg:""};
  ui.subView = {...(ui.subView || {}), ar:"overview"};
  if (ui.view === "receivables") render(); else go("receivables");
  foFocus("#wo-form");
}
function woProblem(W){
  const open = woOpenAmt(W), amt = parseAmt(W.amt);
  if (!W.date) return "Pick the date to write it off.";
  if (isLocked(W.date)) return lockErr(W.date);
  const inv = books.entries.find(e => e.id === W.id);
  if (inv && W.date < inv.date) return `The write-off can’t be dated before ${W.no} (${fmtDate(inv.date)}).`;
  if (isNaN(amt) || amt <= 0) return "Enter the amount to write off.";
  if (amt > open) return `${W.no} has only ${NF.format(open / 100)} open.`;
  if (W.acct !== "__new" && !(acctById(W.acct) && !acctById(W.acct).header)) return "Choose the expense account.";
  return "";
}
function renderWriteOff(){
  const W = ui.wo; if (!W) return "";
  const p = partyById(W.pid), open = woOpenAmt(W), why = woProblem(W);
  const exp = postable().filter(a => CATS[a.cat].t === "expense");
  return `<section class="panel stack" id="wo-form">
    <h2>Write off ${esc(W.no)}${p ? `, ${esc(p.name)}` : ""}</h2>
    <p class="hint" style="margin:0">${NF.format(open / 100)} is open. Writing it off posts the amount to a bad debt expense and takes it off what the customer owes, so receivables show only what you expect to collect. Sales tax charged on the invoice isn’t taken back: to do that, issue a credit note instead. If the customer pays later, reverse the write-off.</p>
    <div class="fields hdr">
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-wo="date"`, W.date)}</label>
      <label><span class="lbl">Amount${REQ}</span><input data-wo="amt" inputmode="decimal" value="${esc(W.amt)}"></label>
      <label><span class="lbl">Expense account${REQ}</span><select data-wo="acct">${exp.map(a => `<option value="${a.id}" ${a.id === W.acct ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}${woAcct() ? "" : `<option value="__new" ${W.acct === "__new" ? "selected" : ""}>New account: Bad debts</option>`}</select></label>
      <label>Description<input data-wo="memo" value="${esc(W.memo)}"></label>
    </div>
    <div class="form-foot"><span class="msg ${why ? "bad" : ""}" id="wo-msg">${esc(why || W.msg)}</span>
      <button class="btn" data-act="wo-cancel">Cancel</button><button class="btn primary" data-act="wo-save" id="wo-save" ${why ? "disabled" : ""}>Write off</button></div>
  </section>`;
}
function woSave(){
  const W = ui.wo; if (!W || woProblem(W)) return;
  const amt = parseAmt(W.amt), exp = W.acct === "__new" ? woEnsure() : acctById(W.acct), ctrl = sortedAccounts().find(a => a.sub === "ar" && !a.header);
  const cl = docCtrlLines("ar", W.no, W.pid).filter(l => l.d - l.c > 0), base = cl.reduce((t, l) => t + l.d - l.c, 0);
  const parts = cl.length && base ? (() => { let left = amt; return cl.map((l, i) => { const v = i === cl.length - 1 ? left : Math.round(amt * (l.d - l.c) / base); left -= v; return {a:l.a, loc:l.loc, dept:l.dept, v}; }); })()
    : [{a:ctrl.id, loc:onlyId(books.locations) || bkDefaultDims().loc, dept:onlyId(books.departments) || bkDefaultDims().dept, v:amt}];
  const lines = [];
  for (const x of parts.filter(x => x.v)) lines.push({a:exp.id, d:x.v, c:0, loc:x.loc, dept:x.dept, p:W.pid}, {a:x.a, d:0, c:x.v, loc:x.loc, dept:x.dept, p:W.pid, inv:W.no});
  for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
  const e = {id:uid(), no:nextJeNo(), date:W.date, memo:W.memo.trim() || `Bad debt written off: ${W.no}`, lines, wo:{no:W.no}};
  books.entries.push(e); sortEntries(books.entries);
  ui.wo = null;
  ui.partyMsg = {sub:"ar", text:`Wrote off ${NF.format(amt / 100)} of ${W.no} to ${acctLabel(exp)} as ${e.no}.`};
  persist(); render();
}
function woInput(t){
  const W = ui.wo, k = t.dataset.wo; if (!W || !k) return false;
  W[k] = t.value; W.msg = "";
  if (k === "amt" || k === "memo"){ const m = $("#wo-msg"), b = $("#wo-save"), why = woProblem(W); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; return true; }
  render(); return true;
}
