"use strict";
/* ---------- Employee expense reports (Create, Expense reports) ----------
   books.expReports [{id, no ER-0001, emp (employee id), date, memo, lines:[{date, a (expense account), desc, amt (cents), loc, dept}],
   att, status "draft"|"sub"|"apd"|"rej"|"paid", by, sub? (date submitted), apd? (date approved), rejNote?, je? (the entry it posted),
   pje? (the entry that paid it)}].
   Submitting a report posts it when no approval is needed (books.wf.er, js/workflows.js; people whose role can approve never need
   it): the entry (e.er = report id) debits each expense line and credits "Employee reimbursements" (a current liability made on
   first use, erAcct), naming the employee in the line memo. Otherwise it waits (status "sub") on Settings, Approvals until it's
   approved (posted) or rejected (back to the employee with a note). Paying it posts e.erp: debit the liability, credit the bank. */
const expReports = () => books.expReports || (books.expReports = []);
const erById = id => expReports().find(r => r.id === id);
const erTotal = r => r.lines.reduce((t, l) => t + (l.amt || 0), 0);
const erEmp = r => employees().find(e => e.id === r.emp);
const erWaiting = () => expReports().filter(r => r.status === "sub");
const erAcct = () => books.accounts.find(a => a.erl && !a.header) || Object.assign(acctEnsure("Employee reimbursements", "liab-op"), {erl:true});
function erNextNo(){ const n = expReports().reduce((m, r) => { const x = /^ER-(\d+)$/.exec(r.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "ER-" + String(n + 1).padStart(4, "0"); }
const ER_STATUS = {draft:["Draft", "muted"], sub:["Awaiting approval", "warn"], apd:["Approved, to pay", "warn"], rej:["Sent back", "bad"], paid:["Paid", "ok"]};
const erState = () => (ui.x ||= {}).er || (ui.x.er = {form:null, msg:"", done:"", pay:null, show:"open"});
const erBlankLine = f => ({date:f ? f.date : TODAY, a:"", desc:"", amt:"", loc:f ? f.loc : "", dept:f ? f.dept : ""});
function erNew(){
  const d = bkDefaultDims(), emp = employees().filter(e => !e.inactive);
  const f = {id:"", no:erNextNo(), emp:emp.length === 1 ? emp[0].id : "", date:TODAY, memo:"", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, att:[], lines:[]};
  f.lines = [erBlankLine(f), erBlankLine(f)];
  return f;
}
const erToForm = r => ({id:r.id, no:r.no, emp:r.emp, date:r.date, memo:r.memo || "", loc:(r.lines[0] || {}).loc || "", dept:(r.lines[0] || {}).dept || "", att:[...(r.att || [])],
  lines:[...r.lines.map(l => ({date:l.date, a:l.a, desc:l.desc, amt:centsToInput(l.amt), loc:l.loc, dept:l.dept})), erBlankLine(r)]});
// Checks the form: {err} or {lines}.
function erCheck(f){
  if (!employees().some(e => e.id === f.emp)) return {err:"Choose the employee."};
  if (!String(f.no || "").trim()) return {err:"Enter a report number."};
  if (expReports().some(r => r.id !== f.id && keyOf(r.no) === keyOf(f.no))) return {err:`Report ${f.no} already exists. Use ${erNextNo()}.`};
  if (!f.date) return {err:"Pick the report date."};
  const lines = [];
  for (const [i, l] of f.lines.entries()){
    if (!l.a && !String(l.desc).trim() && !String(l.amt).trim()) continue;
    const amt = parseAmt(l.amt);
    if (!l.date) return {err:`Line ${i + 1}: pick the date of the expense.`};
    if (!acctById(l.a) || acctById(l.a).header) return {err:`Line ${i + 1}: choose an expense account.`};
    if (!String(l.desc).trim()) return {err:`Line ${i + 1}: say what it was for.`};
    if (isNaN(amt) || amt <= 0) return {err:`Line ${i + 1}: enter an amount more than zero.`};
    if (!locById(l.loc || f.loc) || !deptById(l.dept || f.dept)) return {err:`Line ${i + 1}: choose a location and department.`};
    lines.push({date:l.date, a:l.a, desc:String(l.desc).trim(), amt, loc:l.loc || f.loc, dept:l.dept || f.dept});
  }
  if (!lines.length) return {err:"Add at least one expense."};
  return {lines};
}
// The entry an approved report posts, dated on the report date.
function erEntry(r, keepId){
  const emp = erEmp(r), liab = erAcct(), name = emp ? emp.name : "employee";
  const lines = r.lines.map(l => ({a:l.a, d:l.amt, c:0, loc:l.loc, dept:l.dept, m:`${l.desc} (${fmtDate(l.date, true)})`}));
  const byLoc = new Map(); for (const l of r.lines){ const k = l.loc + "|" + l.dept; byLoc.set(k, (byLoc.get(k) || 0) + l.amt); }
  for (const [k, v] of byLoc){ const [loc, dept] = k.split("|"); lines.push({a:liab.id, d:0, c:v, loc, dept, m:`Owed to ${name}`}); }
  return {id:keepId || uid(), no:nextJeNo(), date:r.date, memo:`Expense report ${r.no}, ${name}${r.memo ? `: ${r.memo}` : ""}`, er:r.id, lines, ...(r.att && r.att.length ? {att:[...r.att]} : {})};
}
function erPost(r){
  if (isLocked(r.date)) return lockErr(r.date);
  const e = erEntry(r); books.entries.push(e); sortEntries(books.entries);
  r.je = e.id; r.status = "apd"; r.apd = TODAY; return "";
}
function erSave(submit){
  const S = erState(), f = S.form; if (!f) return;
  const c = erCheck(f); if (c.err){ S.msg = c.err; render(); return; }
  const old = f.id ? erById(f.id) : null;
  if (old && ["apd", "paid", "sub"].includes(old.status) && !(old.status === "sub" && rolePerm("approve"))){ S.msg = "This report is already submitted. Approve or send it back first."; render(); return; }
  const r = old || {id:uid(), by:userName() || ""};
  Object.assign(r, {no:String(f.no).trim(), emp:f.emp, date:f.date, memo:String(f.memo || "").trim(), lines:c.lines, att:f.att || []});
  if (!old) expReports().push(r);
  r.status = old && old.status === "rej" && !submit ? "rej" : "draft";
  let done = `Saved expense report ${r.no}.`;
  if (submit){
    r.sub = TODAY; delete r.rejNote;
    if (wfNeeds("er", erTotal(r))){ r.status = "sub"; done = `Submitted expense report ${r.no} for approval. It posts once it’s approved.`; }
    else { const err = erPost(r); if (err){ r.status = "draft"; S.msg = err; persist(); render(); return; } done = `Posted expense report ${r.no}: ${NF.format(erTotal(r) / 100)} owed to ${erEmp(r).name}.`; }
  }
  S.form = null; S.msg = ""; S.done = done; persist(); render();
}
function erApprove(id){
  const r = erById(id); ui.x ||= {};
  if (!r || r.status !== "sub") return;
  if (!rolePerm("approve")){ ui.x.wfErr = "Your role can’t approve."; return; }
  const err = erPost(r); if (err){ ui.x.wfErr = err; return; }
  ui.x.wfMsg = `Approved and posted expense report ${r.no}.`; persist();
}
function erReject(id, note){
  const r = erById(id); if (!r || r.status !== "sub") return;
  r.status = "rej"; r.rejNote = note || (ui.x && ui.x.erNote) || "Sent back by the approver."; persist();
  ui.x ||= {}; ui.x.wfMsg = `Sent expense report ${r.no} back to ${(erEmp(r) || {}).name || "the employee"}.`;
}
function erPay(){
  const S = erState(), P = S.pay; if (!P) return;
  const r = erById(P.id), bank = acctById(P.bank);
  if (!r || r.status !== "apd") return;
  if (!bank){ P.msg = "Choose the account it’s paid from."; render(); return; }
  if (!P.date){ P.msg = "Pick the payment date."; render(); return; }
  if (isLocked(P.date)){ P.msg = lockErr(P.date); render(); return; }
  const posted = books.entries.find(e => e.id === r.je), liab = erAcct(), name = (erEmp(r) || {}).name || "employee";
  const lines = [];
  for (const l of posted ? posted.lines.filter(x => x.a === liab.id) : []) lines.push({a:liab.id, d:l.c, c:0, loc:l.loc, dept:l.dept, m:`Paid ${name}`});
  const dept = lines.length ? lines[0].dept : r.lines[0].dept;
  const byLoc = new Map(); for (const l of lines) byLoc.set(l.loc, (byLoc.get(l.loc) || 0) + l.d);
  for (const [lc, v] of byLoc) lines.push({a:bank.id, d:0, c:v, loc:lc, dept, m:`Paid ${name}`});
  const e = {id:uid(), no:nextJeNo(), date:P.date, memo:`Paid expense report ${r.no}, ${name}`, erp:r.id, lines};
  books.entries.push(e); sortEntries(books.entries);
  r.pje = e.id; r.status = "paid"; S.pay = null; S.done = `Paid expense report ${r.no}: ${NF.format(erTotal(r) / 100)} to ${name} from ${acctLabel(bank)}.`;
  persist(); render();
}
// Keeps reports in step with their entries: a deleted posting entry puts the report back to draft, a deleted payment back to approved.
X.persist.push(() => {
  if (!books || !books.expReports) return;
  const ids = new Set(books.entries.map(e => e.id));
  for (const r of books.expReports){
    if (r.status === "paid" && r.pje && !ids.has(r.pje)){ r.status = "apd"; delete r.pje; }
    if ((r.status === "apd" || r.status === "paid") && r.je && !ids.has(r.je)){ r.status = "draft"; delete r.je; delete r.pje; }
  }
});
function erFormHtml(){
  const S = erState(), f = S.form, emps = employees().filter(e => !e.inactive || e.id === f.emp).sort(byName);
  const expAccts = postable().filter(a => ["exp-op", "exp-cogs", "exp-oth", "asset-op", "asset-inv"].includes(baseCat(a.cat)) && !a.sub && !a.uf && !a.pp);
  const aOpts = sel => `<option value="">Choose account</option>` + expAccts.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("");
  const tot = f.lines.reduce((t, l) => t + (parseAmt(l.amt) || 0), 0);
  const rows = f.lines.map((l, i) => `<tr data-eri="${i}">
    <td>${dateBox(`data-erl="date" data-i="${i}"`, l.date)}</td>
    <td><select data-erl="a" data-i="${i}" aria-label="Account, line ${i + 1}">${aOpts(l.a)}</select></td>
    <td><input data-erl="desc" data-i="${i}" value="${esc(l.desc)}" placeholder="Taxi to client, hotel…" aria-label="What it was for, line ${i + 1}" style="width:100%"></td>
    <td><select data-erl="loc" data-i="${i}" aria-label="Location, line ${i + 1}">${dimOptions(books.locations, l.loc || f.loc, "location")}</select></td>
    <td><select data-erl="dept" data-i="${i}" aria-label="Department, line ${i + 1}">${dimOptions(books.departments, l.dept || f.dept, "department")}</select></td>
    <td class="amt"><input class="amt" data-erl="amt" data-i="${i}" value="${esc(l.amt)}" inputmode="decimal" placeholder="0.00" aria-label="Amount, line ${i + 1}" style="width:7em"></td>
    <td><button class="x" data-act="er-line-del" data-i="${i}" aria-label="Remove line ${i + 1}">×</button></td></tr>`).join("");
  const old = f.id ? erById(f.id) : null;
  return `<section class="panel stack" id="er-form">
    <h2>${f.id ? `Expense report ${esc(f.no)}` : "New expense report"}</h2>
    ${old && old.status === "rej" ? `<p class="msg bad" style="margin:0">Sent back: ${esc(old.rejNote || "")}</p>` : ""}
    <div class="fields hdr">
      <label><span class="lbl">Employee${REQ}</span><select data-erf="emp"><option value="">Choose employee</option>${emps.map(e => `<option value="${e.id}" ${e.id === f.emp ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select>${emps.length ? "" : `<span class="hint">Add employees under Payroll first.</span>`}</label>
      <label><span class="lbl">Report no.${REQ}</span><input data-erf="no" value="${esc(f.no)}"></label>
      <label><span class="lbl">Report date${REQ}</span>${dateBox(`data-erf="date"`, f.date)}</label>
      <label class="wide" style="grid-column:span 2">Purpose<input data-erf="memo" value="${esc(f.memo)}" placeholder="Trip to Chicago, client visit…"></label>
    </div>
    <div class="st-wrap"><table class="lines"><thead><tr><th>Date</th><th>Account</th><th>What it was for</th><th>Location</th><th>Department</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td colspan="5" class="l"><button class="btn mini-btn" data-act="er-line-add">Add a line</button></td><td class="amt"><strong id="er-tot">${money(tot, false)}</strong></td><td></td></tr></tfoot></table></div>
    ${attBlock(f.att, "er", "", "Receipts")}
    <div class="form-foot"><span class="msg bad">${esc(S.msg || "")}</span>
      <button class="btn" data-act="er-cancel">Cancel</button><button class="btn" data-act="er-save">Save draft</button><button class="btn primary" data-act="er-submit">${wfSet().er.on && !rolePerm("approve") ? "Submit for approval" : "Submit and post"}</button></div>
  </section>`;
}
function renderExpenseReports(){
  const S = erState(), list = expReports().filter(r => S.show === "all" || r.status !== "paid").sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const owed = expReports().filter(r => r.status === "apd").reduce((t, r) => t + erTotal(r), 0);
  const rows = list.map(r => { const [st, tone] = ER_STATUS[r.status] || ["", "muted"], e = erEmp(r);
    const main = r.status === "apd" ? `<button class="btn mini-btn primary" data-act="er-pay" data-id="${r.id}">Pay</button>` : ["draft", "rej"].includes(r.status) ? `<button class="btn mini-btn" data-act="er-edit" data-id="${r.id}">Edit</button>` : r.status === "sub" && rolePerm("approve") ? `<button class="btn mini-btn primary" data-act="wf-ok" data-k="er" data-id="${r.id}">Approve</button>` : "";
    const menu = [r.je ? rmItem("edit", r.je, "Open the journal entry") : "", ["draft", "rej"].includes(r.status) ? rmItem("er-del", r.id, "Delete", "", "danger") : "", r.status === "sub" ? rmItem("er-edit", r.id, "View") : ""].filter(Boolean);
    return `<tr><td class="l">${esc(r.no)}</td><td>${fmtDate(r.date, true)}</td><td class="l">${esc(e ? e.name : "")}</td><td class="l">${esc(r.memo || "")}</td><td class="amt">${money(erTotal(r), false)}</td><td>${stPill(st, tone, r.rejNote || "")}</td><td class="amt" style="white-space:nowrap">${menu.length ? rowMenu(main, menu) : main}</td></tr>`; }).join("");
  const P = S.pay, pr = P && erById(P.id);
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.done ? `<p class="msg ok" style="margin:0">${esc(S.done)}</p>` : ""}
    ${S.form ? erFormHtml() : ""}
    ${pr ? `<section class="panel stack"><h2>Pay expense report ${esc(pr.no)}</h2><p class="hint" style="margin:0">Pays ${esc((erEmp(pr) || {}).name || "")} ${NF.format(erTotal(pr) / 100)}: debits Employee reimbursements and credits the account it’s paid from.</p>
      <div class="fields hdr"><label><span class="lbl">Paid from${REQ}</span><select data-erp="bank"><option value="">Choose account</option>${bankAccounts().map(a => `<option value="${a.id}" ${a.id === P.bank ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label><label><span class="lbl">Date${REQ}</span>${dateBox(`data-erp="date"`, P.date)}</label></div>
      <div class="form-foot"><span class="msg bad">${esc(P.msg || "")}</span><button class="btn" data-act="er-pay-cancel">Cancel</button><button class="btn primary" data-act="er-pay-save">Record payment</button></div></section>` : ""}
    <section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Expense reports</h2>
      <div class="seg-ctl">${[["open", "Open"], ["all", "All"]].map(([k, l]) => `<button class="btn ${S.show === k ? "on" : ""}" data-act="er-show" data-v="${k}" aria-pressed="${S.show === k}">${l}</button>`).join("")}</div></div>
      ${owed ? `<p class="hint" style="margin:0">${cur(owed)} approved and waiting to be paid to employees.</p>` : ""}
      ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Report</th><th>Date</th><th class="l">Employee</th><th class="l">Purpose</th><th class="amt">Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No expense reports", "Employees’ out-of-pocket expenses, with receipts, go here. Submitting posts them as owed to the employee, after approval if your rules need it.", `<button class="btn primary" data-act="er-new">New expense report</button>`)}
    </section>
  </div>`;
}
// The section on Settings, Approvals.
function erApprovalsHtml(){
  const list = erWaiting(), can = rolePerm("approve");
  return `<section class="panel stack"><h2>Expense reports</h2>
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Report</th><th>Date</th><th class="l">Employee</th><th class="l">Expenses</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${list.map(r => `<tr><td class="l">${esc(r.no)}${r.memo ? `<div class="hint">${esc(r.memo)}</div>` : ""}</td><td>${fmtDate(r.date, true)}</td><td class="l">${esc((erEmp(r) || {}).name || "")}</td>
      <td class="l">${r.lines.map(l => `<div>${esc(l.desc)} <span class="hint">${esc(acctLabel(acctById(l.a)))}, ${NF.format(l.amt / 100)}</span></div>`).join("")}${(r.att || []).length ? `<div class="hint">${plural(r.att.length, "receipt", "receipts")} attached</div>` : ""}</td><td class="amt">${money(erTotal(r), false)}</td>
      <td class="amt" style="white-space:nowrap">${can ? `<button class="btn mini-btn primary" data-act="wf-ok" data-k="er" data-id="${r.id}">Approve</button> <button class="btn mini-btn danger" data-act="wf-del" data-k="er" data-id="${r.id}">Send back</button>` : `<span class="hint">Waiting for approval</span>`}</td></tr>`).join("")}</tbody></table></div>
      ${can ? `<label style="max-width:30em">Note when sending back<input data-ern="note" value="${esc((ui.x && ui.x.erNote) || "")}" placeholder="Missing the hotel receipt"></label>` : ""}` : `<p class="hint" style="margin:0">Nothing waiting.</p>`}
  </section>`;
}
X.view["expense-reports"] = renderExpenseReports;
X.pageActs["expense-reports"] = b => erState().form ? "" : b("er-new", "New expense report", true);
X.forms.push(() => { const S = ui.x && ui.x.er; return S && S.form ? [["expense report", S.form]] : []; });
const erRefresh = () => { const S = erState(), el = $("#er-tot"); if (el && S.form) el.innerHTML = money(S.form.lines.reduce((t, l) => t + (parseAmt(l.amt) || 0), 0), false); };
X.input.push(t => {
  const S = ui.x && ui.x.er;
  if (t.dataset.erf && S && S.form){ S.form[t.dataset.erf] = t.value; return true; }
  if (t.dataset.erl && S && S.form){ const l = S.form.lines[+t.dataset.i]; if (l){ l[t.dataset.erl] = t.value; if (t.dataset.erl === "amt") erRefresh(); } return true; }
  if (t.dataset.erp && S && S.pay){ S.pay[t.dataset.erp] = t.value; return true; }
  if (t.dataset.ern){ (ui.x ||= {}).erNote = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = ui.x && ui.x.er;
  if (t.dataset.erf && S && S.form){ S.form[t.dataset.erf] = t.value; if (t.dataset.erf === "emp"){ const e = employees().find(x => x.id === t.value); if (e){ S.form.loc = e.loc || S.form.loc; S.form.dept = e.dept || S.form.dept; for (const l of S.form.lines) if (!l.a){ l.loc = S.form.loc; l.dept = S.form.dept; } render(); } } return true; }
  if (t.dataset.erl && S && S.form){ const i = +t.dataset.i, l = S.form.lines[i]; if (l) l[t.dataset.erl] = t.value; if (i === S.form.lines.length - 1 && (l.a || l.amt)){ S.form.lines.push(erBlankLine({...S.form, date:l.date, loc:l.loc || S.form.loc, dept:l.dept || S.form.dept})); render(); } else erRefresh(); return true; }
  if (t.dataset.erp && S && S.pay){ S.pay[t.dataset.erp] = t.value; return true; }
  return false;
});
X.act["er-new"] = () => { const S = erState(); S.form = erNew(); S.msg = ""; S.done = ""; render(); foFocus("#er-form"); };
X.act["er-edit"] = b => { const S = erState(), r = erById(b.dataset.id); if (!r) return; S.form = erToForm(r); S.msg = ""; S.done = ""; render(); foFocus("#er-form"); };
X.act["er-cancel"] = () => { const S = erState(); S.form = null; S.msg = ""; render(); };
X.act["er-save"] = () => erSave(false);
X.act["er-submit"] = () => erSave(true);
X.act["er-line-add"] = () => { const f = erState().form; if (f){ f.lines.push(erBlankLine(f)); render(); } };
X.act["er-line-del"] = b => { const f = erState().form; if (!f) return; f.lines.splice(+b.dataset.i, 1); if (!f.lines.length) f.lines.push(erBlankLine(f)); render(); };
X.act["er-del"] = b => { if (!armed(b)) return; const r = erById(b.dataset.id); if (!r || !["draft", "rej"].includes(r.status)) return; books.expReports = expReports().filter(x => x !== r); erState().done = `Deleted expense report ${r.no}.`; persist(); render(); };
X.act["er-show"] = b => { erState().show = b.dataset.v; render(); };
X.act["er-pay"] = b => { const S = erState(), bank = bankAccounts()[0]; S.pay = {id:b.dataset.id, bank:bank ? bank.id : "", date:TODAY, msg:""}; S.done = ""; render(); };
X.act["er-pay-cancel"] = () => { erState().pay = null; render(); };
X.act["er-pay-save"] = erPay;
