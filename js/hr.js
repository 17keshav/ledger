"use strict";
/* ---------- Time off, benefits and payroll tax summaries (Payroll, view "hr") ----------
   Time off: books.ptoPol [{id, name, per (hours earned each pay run the employee is paid in), max (most hours that can be held,
   0 for no limit), emps [employee ids]}], opening balances books.ptoOpen {"<emp>|<policy>": hours}, and requests books.ptoReq
   [{id, emp, pol, from, to, hours, note, st "sub"|"apd"|"rej", by, at, apBy?, why?}] approved by someone who can approve.
   Balance = opening + earned (pay runs dated on or after the policy was made, ptoPol.since) - approved requests, capped at max.
   Benefits: books.benefits [{id, name, emp (employee's share, cents a pay), er (employer's share, cents a pay), pre (taken before
   income tax), emps [ids]}]. payCalc (wrapped) adds the employee's share to deductions (c.benEmp; pre-tax ones lower the wages
   federal and state withholding is worked out on) and the employer's share as c.erBen, which payPost debits to "Employee benefits"
   and credits to payroll liabilities. Social Security and Medicare are still on full pay.
   Tax summaries: the figures for Form 941 each quarter and Form 940 for the year, worked out from the pay runs (hrQuarter,
   hrYear), with deposits from payroll tax payments (e.prpay). Nothing is filed. */
const ptoPol = () => books.ptoPol || (books.ptoPol = []);
const ptoReq = () => books.ptoReq || (books.ptoReq = []);
const benefits = () => books.benefits || (books.benefits = []);
const benExpAcct = () => acctEnsure("Employee benefits", "exp-op");
const hrState = () => (ui.x ||= {}).hr || (ui.x.hr = {tab:"pto", pol:null, req:null, ben:null, rej:null, year:+TODAY.slice(0, 4), q:Math.floor((+TODAY.slice(5, 7) - 1) / 3) + 1, msg:"", bad:false});
const hrWho = () => userName() || ({owner:"Owner", bk:"Bookkeeper", ro:"Read only"}[roleNow()] || "Owner");
/* ---------- Benefits in pay runs ---------- */
const payCalcBase = payCalc;
payCalc = function(emp, row, date, exceptId){
  const c = payCalcBase(emp, row, date, exceptId); if (!c.gross) return c;
  const bs = benefits().filter(b => (b.emps || []).includes(emp.id)); if (!bs.length) return c;
  const de = bs.reduce((t, b) => t + (b.emp || 0), 0), er = bs.reduce((t, b) => t + (b.er || 0), 0), pre = bs.filter(b => b.pre).reduce((t, b) => t + (b.emp || 0), 0);
  const taxable = Math.max(0, c.gross - pre);
  c.fed = Math.round(taxable * (+emp.fed || 0) / 100); c.st = Math.round(taxable * (+emp.st || 0) / 100);
  c.ded += de; c.benEmp = de; c.erBen = er; c.pre = pre;
  c.net = c.gross - c.ss - c.med - c.fed - c.st - c.ded;
  return c;
};
/* ---------- Time off ---------- */
function ptoBal(empId, pol){
  const runs = payRuns().filter(e => e.date >= (pol.since || "0000") && e.pr.emps.some(r => r.id === empId && r.gross > 0)).length;
  const taken = ptoReq().filter(r => r.emp === empId && r.pol === pol.id && r.st === "apd").reduce((t, r) => t + r.hours, 0);
  const open = (books.ptoOpen || {})[`${empId}|${pol.id}`] || 0, bal = open + runs * (pol.per || 0) - taken;
  return {earned:runs * (pol.per || 0), taken, open, bal:pol.max > 0 ? Math.min(bal, pol.max) : bal};
}
function hrPolSave(){
  const S = hrState(), f = S.pol, name = String(f.name).trim(), per = parseQty(f.per), max = String(f.max).trim() === "" ? 0 : parseQty(f.max);
  if (!name) return hrFail("Name the policy, such as Vacation or Sick leave.");
  if (!(per >= 0) || isNaN(per)) return hrFail("Type the hours earned each pay run, such as 3.08 for 80 hours a year paid every two weeks.");
  if (isNaN(max) || max < 0) return hrFail("Type the most hours that can be held, or leave it blank for no limit.");
  const p = f.id ? ptoPol().find(x => x.id === f.id) : (ptoPol().push({id:"pto" + uid(), since:TODAY}), ptoPol()[ptoPol().length - 1]);
  Object.assign(p, {name, per, max, emps:[...f.emps]}); S.pol = null; hrOk(`Saved ${name}.`);
}
function hrReqSave(){
  const S = hrState(), f = S.req, emp = empById(f.emp), pol = ptoPol().find(p => p.id === f.pol), hours = parseQty(f.hours);
  if (!emp) return hrFail("Choose the employee.");
  if (!pol || !(pol.emps || []).includes(emp.id)) return hrFail(`Choose a time off policy ${emp.name} is on.`);
  if (!f.from || !f.to || f.to < f.from) return hrFail("Choose the dates, with the last day on or after the first.");
  if (!(hours > 0)) return hrFail("Type the hours of time off.");
  const b = ptoBal(emp.id, pol); if (hours > b.bal + 1e-9) return hrFail(`${emp.name} has ${fmtQty(b.bal)} hours of ${pol.name}. Ask for less, or change their opening balance.`);
  ptoReq().push({id:uid(), emp:emp.id, pol:pol.id, from:f.from, to:f.to, hours, note:String(f.note).trim(), st:rolePerm("approve") ? "apd" : "sub", by:hrWho(), at:TODAY, ...(rolePerm("approve") ? {apBy:hrWho()} : {})});
  S.req = null; hrOk(rolePerm("approve") ? `Booked ${fmtQty(hours)} hours of ${pol.name} for ${emp.name}.` : `Sent ${emp.name}’s request for approval.`);
}
function hrBenSave(){
  const S = hrState(), f = S.ben, name = String(f.name).trim(), em = String(f.emp).trim() === "" ? 0 : parseAmt(f.emp), er = String(f.er).trim() === "" ? 0 : parseAmt(f.er);
  if (!name) return hrFail("Name the benefit, such as Health insurance or 401(k).");
  if (isNaN(em) || isNaN(er) || em < 0 || er < 0 || !(em + er > 0)) return hrFail("Type the employee’s share, the employer’s share, or both, per pay.");
  const b = f.id ? benefits().find(x => x.id === f.id) : (benefits().push({id:"ben" + uid()}), benefits()[benefits().length - 1]);
  Object.assign(b, {name, emp:em, er, pre:!!f.pre, emps:[...f.emps]}); S.ben = null; hrOk(`Saved ${name}. It’s taken from the next pay run.`);
}
function hrFail(m){ const S = hrState(); S.msg = m; S.bad = true; render(); }
function hrOk(m){ const S = hrState(); S.msg = m; S.bad = false; persist(); render(); }
/* ---------- Form 941 and 940 figures ---------- */
function hrRunsIn(from, to){
  const out = [];
  for (const e of payRuns()) if (e.date >= from && e.date <= to) for (const r of e.pr.emps){
    const ytd = payYtd(r.id, e.date, e.id).gross, year = +e.date.slice(0, 4);
    out.push({e, r, ssW:Math.max(0, Math.min(r.gross, ssBaseFor(year) - ytd)), addW:Math.max(0, ytd + r.gross - Math.max(MED_ADD_AT, ytd)), futaW:Math.max(0, Math.min(r.gross, FUTA_BASE - ytd)), sutaW:paySet().sutaBase ? Math.max(0, Math.min(r.gross, paySet().sutaBase - ytd)) : r.gross});
  }
  return out;
}
const hrDeposits = (from, to) => { const L = payAcct("liab"); return !L ? 0 : books.entries.filter(e => e.prpay && e.date >= from && e.date <= to).reduce((t, e) => t + e.lines.filter(l => l.a === L.id).reduce((s, l) => s + l.d - l.c, 0), 0); };
function hrQuarter(year, q){
  const from = `${year}-${String(q * 3 - 2).padStart(2, "0")}-01`, to = addDays(q === 4 ? `${year + 1}-01-01` : `${year}-${String(q * 3 + 1).padStart(2, "0")}-01`, -1);
  const R = hrRunsIn(from, to), s = k => R.reduce((t, x) => t + (typeof k === "function" ? k(x) : x.r[k] || 0), 0);
  const wages = s("gross"), fed = s("fed"), ssW = s(x => x.ssW), medW = wages, addW = s(x => x.addW);
  const ssT = Math.round(ssW * 0.124), medT = Math.round(medW * 0.029), addT = Math.round(addW * 0.009), l5e = ssT + medT + addT;
  const actual = s(x => x.r.ss + x.r.erSs + x.r.med + x.r.erMed), l7 = actual - l5e, l10 = fed + l5e + l7, dep = hrDeposits(from, to);
  return {from, to, emps:new Set(R.map(x => x.r.id)).size, wages, fed, ssW, ssT, medW, medT, addW, addT, l5e, l7, l10, dep, due:l10 - dep, sutaW:s(x => x.sutaW), suta:s("suta")};
}
function hrYear(year){
  const R = hrRunsIn(`${year}-01-01`, `${year}-12-31`), pay = R.reduce((t, x) => t + x.r.gross, 0), futaW = R.reduce((t, x) => t + x.futaW, 0), futa = R.reduce((t, x) => t + (x.r.futa || 0), 0);
  return {pay, over:pay - futaW, futaW, tax:Math.round(futaW * 0.006), booked:futa, emps:new Set(R.map(x => x.r.id)).size};
}
/* ---------- Page ---------- */
const hrEmpChecks = (sel, attr) => employees().filter(e => !e.inactive).sort(byName).map(e => `<label class="check"><input type="checkbox" ${attr}="${e.id}" ${sel.includes(e.id) ? "checked" : ""}> ${esc(e.name)}</label>`).join("") || `<span class="hint">Add employees under Payroll first.</span>`;
function hrPtoHtml(){
  const S = hrState(), emps = employees().filter(e => !e.inactive).sort(byName), can = rolePerm("approve");
  const polForm = S.pol ? `<section class="panel stack"><h2>${S.pol.id ? "Change" : "New"} time off policy</h2><div class="fields hdr">
      <label><span class="lbl">Name${REQ}</span><input data-hr-pol="name" value="${esc(S.pol.name)}" placeholder="Vacation"></label>
      <label><span class="lbl">Hours earned each pay run${REQ}</span><input inputmode="decimal" data-hr-pol="per" value="${esc(S.pol.per)}" placeholder="3.08"></label>
      <label><span class="lbl">Most hours held</span><input inputmode="decimal" data-hr-pol="max" value="${esc(S.pol.max)}" placeholder="No limit"></label></div>
      <div class="dash-pick">${hrEmpChecks(S.pol.emps, "data-hr-pol-emp")}</div>
      <div class="form-foot"><button class="btn" data-act="hr-cancel">Cancel</button><button class="btn primary" data-act="hr-pol-save">Save policy</button></div></section>` : "";
  const reqForm = S.req ? `<section class="panel stack"><h2>Book time off</h2><div class="fields hdr">
      <label><span class="lbl">Employee${REQ}</span><select data-hr-req="emp"><option value="">Choose employee</option>${emps.map(e => `<option value="${e.id}" ${e.id === S.req.emp ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Policy${REQ}</span><select data-hr-req="pol"><option value="">Choose policy</option>${ptoPol().filter(p => !S.req.emp || (p.emps || []).includes(S.req.emp)).map(p => `<option value="${p.id}" ${p.id === S.req.pol ? "selected" : ""}>${esc(p.name)}${S.req.emp ? ` (${fmtQty(ptoBal(S.req.emp, p).bal)} hours left)` : ""}</option>`).join("")}</select></label>
      <label><span class="lbl">From${REQ}</span><input type="date" data-hr-req="from" value="${esc(S.req.from)}"></label><label><span class="lbl">To${REQ}</span><input type="date" data-hr-req="to" value="${esc(S.req.to)}"></label>
      <label><span class="lbl">Hours${REQ}</span><input inputmode="decimal" data-hr-req="hours" value="${esc(S.req.hours)}" placeholder="8"></label></div>
      <label><span class="lbl">Note</span><input data-hr-req="note" value="${esc(S.req.note)}"></label>
      <div class="form-foot"><button class="btn" data-act="hr-cancel">Cancel</button><button class="btn primary" data-act="hr-req-save">${can ? "Book it" : "Send for approval"}</button></div></section>` : "";
  const P = ptoPol(), bal = P.length && emps.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Employee</th>${P.map(p => `<th>${esc(p.name)}</th>`).join("")}</tr></thead><tbody>${emps.map(e => `<tr><td class="l">${esc(e.name)}</td>${P.map(p => (p.emps || []).includes(e.id) ? `<td class="amt" title="${esc(`Opening ${fmtQty(ptoBal(e.id, p).open)}, earned ${fmtQty(ptoBal(e.id, p).earned)}, taken ${fmtQty(ptoBal(e.id, p).taken)}`)}">${fmtQty(ptoBal(e.id, p).bal)} h <input inputmode="decimal" data-hr-open="${e.id}|${p.id}" value="${fmtQty((books.ptoOpen || {})[`${e.id}|${p.id}`] || 0)}" style="width:4.5em;text-align:right" aria-label="Opening hours of ${esc(p.name)} for ${esc(e.name)}" title="Opening balance"></td>` : `<td class="amt hint">–</td>`).join("")}</tr>`).join("")}</tbody></table></div><p class="hint" style="margin:0">Each box is the opening balance, for hours held before these books; the figure before it is what’s left now.</p>` : "";
  const reqs = ptoReq().slice().sort((a, b) => b.from.localeCompare(a.from)).slice(0, 40);
  const pill = r => r.st === "sub" ? stPill("Waiting for approval", "warn") : r.st === "apd" ? stPill("Approved", "ok") : stPill("Rejected", "bad", r.why || "");
  return `${polForm}${reqForm}${S.rej ? `<section class="panel stack"><h2>Reject the request</h2><label><span class="lbl">Why${REQ}</span><input data-hr-why value="${esc(S.rej.why)}"></label><div class="form-foot"><button class="btn" data-act="hr-cancel">Cancel</button><button class="btn primary" data-act="hr-rej-save">Reject</button></div></section>` : ""}
    <section class="panel stack"><div class="ent-head"><h2>Policies and balances</h2><button class="btn" data-act="hr-pol-new">New policy</button></div>
      ${P.length ? `<ul class="plain">${P.map(p => `<li><button class="acct" data-act="hr-pol-edit" data-id="${p.id}">${esc(p.name)}</button> <span class="hint">${fmtQty(p.per)} hours a pay run${p.max ? `, up to ${fmtQty(p.max)}` : ""}, ${plural((p.emps || []).length, "employee", "employees")}</span></li>`).join("")}</ul>${bal}` : emptyState("No time off policies yet", "Add one for each kind of paid time off, such as vacation and sick leave, with the hours earned each pay run.", "")}</section>
    <section class="panel stack"><div class="ent-head"><h2>Time off</h2>${P.length ? `<button class="btn primary" data-act="hr-req-new">Book time off</button>` : ""}</div>
      ${reqs.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Employee</th><th class="l">Policy</th><th>Dates</th><th>Hours</th><th>Status</th><th></th></tr></thead><tbody>${reqs.map(r => { const e = empById(r.emp), p = ptoPol().find(x => x.id === r.pol); return `<tr><td class="l">${esc(e ? e.name : "")}</td><td class="l">${esc(p ? p.name : "")}${r.note ? ` <span class="hint">${esc(r.note)}</span>` : ""}</td><td>${fmtDate(r.from, true)}${r.to !== r.from ? ` to ${fmtDate(r.to, true)}` : ""}</td><td class="amt">${fmtQty(r.hours)}</td><td>${pill(r)}</td>
        <td class="amt" style="white-space:nowrap">${rowMenu(r.st === "sub" && can ? `<button class="btn mini-btn primary" data-act="hr-req-apd" data-id="${r.id}">Approve</button>` : "", [r.st === "sub" && can ? rmItem("hr-req-rej", r.id, "Reject") : "", rmItem("hr-req-del", r.id, "Delete", "", "danger")], "More actions")}</td></tr>`; }).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No time off booked yet.</p>`}</section>`;
}
function hrBenHtml(){
  const S = hrState(), f = S.ben;
  const form = f ? `<section class="panel stack"><h2>${f.id ? "Change" : "New"} benefit</h2><div class="fields hdr">
      <label><span class="lbl">Name${REQ}</span><input data-hr-ben="name" value="${esc(f.name)}" placeholder="Health insurance"></label>
      <label><span class="lbl">Employee pays, per pay</span><input inputmode="decimal" data-hr-ben="emp" value="${esc(f.emp)}"></label>
      <label><span class="lbl">Employer pays, per pay</span><input inputmode="decimal" data-hr-ben="er" value="${esc(f.er)}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" data-hr-ben-pre ${f.pre ? "checked" : ""}> Before income tax</label></div>
      <div class="dash-pick">${hrEmpChecks(f.emps, "data-hr-ben-emp")}</div>
      <div class="form-foot"><button class="btn" data-act="hr-cancel">Cancel</button><button class="btn primary" data-act="hr-ben-save">Save benefit</button></div></section>` : "";
  const list = benefits();
  return `${form}<section class="panel stack"><div class="ent-head"><h2>Benefits</h2><button class="btn" data-act="hr-ben-new">New benefit</button></div>
    <p class="hint" style="margin:0">The employee’s share comes off each pay as a deduction; before income tax lowers the wages federal and state withholding is worked out on (Social Security and Medicare still apply to full pay). The employer’s share is posted to Employee benefits and owed with the other payroll liabilities.</p>
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Benefit</th><th>Employee, per pay</th><th>Employer, per pay</th><th class="l">Tax</th><th class="l">Employees</th><th></th></tr></thead><tbody>${list.map(b => `<tr><td class="l"><strong>${esc(b.name)}</strong></td><td class="amt">${money(b.emp || 0, false)}</td><td class="amt">${money(b.er || 0, false)}</td><td class="l">${b.pre ? "Before income tax" : "After tax"}</td><td class="l" style="white-space:normal">${(b.emps || []).map(id => esc((empById(id) || {}).name || "")).join(", ") || "–"}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="hr-ben-edit" data-id="${b.id}">Edit</button>`, [rmItem("hr-ben-del", b.id, "Delete", "", "danger")], `More actions for ${b.name}`)}</td></tr>`).join("")}</tbody></table></div>` : emptyState("No benefits yet", "Add health insurance, retirement plans and other benefits taken from pay.", "")}</section>`;
}
function hrTaxHtml(){
  const S = hrState(), Q = hrQuarter(S.year, S.q), Y = hrYear(S.year), m = c => money(c, false);
  const yrs = [...new Set(payRuns().map(e => +e.date.slice(0, 4)).concat(+TODAY.slice(0, 4)))].sort().reverse();
  const r = (n, label, v, b) => `<tr><td class="l">${n}</td><td class="l">${label}</td><td class="amt">${b ? `<strong>${v}</strong>` : v}</td></tr>`;
  return `<section class="panel stack"><div class="ent-head"><h2>Form 941, quarter ${S.q} of ${S.year}</h2>
      <select data-hr-year aria-label="Year">${yrs.map(y => `<option ${y === S.year ? "selected" : ""}>${y}</option>`).join("")}</select>
      <div class="seg-ctl" role="group" aria-label="Quarter">${[1, 2, 3, 4].map(q => `<button class="btn ${q === S.q ? "on" : ""}" data-act="hr-q" data-v="${q}" aria-pressed="${q === S.q}">Q${q}</button>`).join("")}</div></div>
    <p class="hint" style="margin:0">Figures for the employer’s quarterly federal tax return, from the pay runs paid ${fmtDate(Q.from)} to ${fmtDate(Q.to)}. Check them against your records before you file; nothing is filed from here.</p>
    <div class="st-wrap"><table class="ledger"><tbody>
      ${r("1", "Employees paid", String(Q.emps))}${r("2", "Wages, tips and other pay", m(Q.wages))}${r("3", "Federal income tax withheld", m(Q.fed))}
      ${r("5a", `Taxable Social Security wages ${m(Q.ssW)} × 12.4%`, m(Q.ssT))}${r("5c", `Taxable Medicare wages ${m(Q.medW)} × 2.9%`, m(Q.medT))}${r("5d", `Wages subject to Additional Medicare ${m(Q.addW)} × 0.9%`, m(Q.addT))}
      ${r("5e", "Total Social Security and Medicare taxes", m(Q.l5e))}${r("7", "Adjustment for fractions of cents", m(Q.l7))}${r("10", "Total taxes", m(Q.l10), true)}
      ${r("13", "Deposits made for the quarter", m(Q.dep))}${r(Q.due >= 0 ? "14" : "15", Q.due >= 0 ? "Balance due" : "Overpayment", m(Math.abs(Q.due)), true)}
    </tbody></table></div>
    <p class="hint" style="margin:0">State unemployment for the quarter: taxable wages ${m(Q.sutaW)}, tax ${m(Q.suta)}.</p></section>
    <section class="panel stack"><h2>Form 940, ${S.year}</h2><div class="st-wrap"><table class="ledger"><tbody>
      ${r("3", "Total payments to employees", m(Y.pay))}${r("5", "Payments over the $7,000 FUTA wage base", m(Y.over))}${r("7", "Taxable FUTA wages", m(Y.futaW))}${r("8", "FUTA tax before adjustments (0.6%)", m(Y.tax), true)}
    </tbody></table></div><p class="hint" style="margin:0">${plural(Y.emps, "employee", "employees")} paid. FUTA booked in pay runs: ${m(Y.booked)}. States with a credit reduction owe more; check the year’s list before filing.</p></section>`;
}
function renderHr(){
  const S = hrState(), T = {pto:"Time off", ben:"Benefits", tax:"Tax summaries"};
  return `<div class="stack"><div class="seg sub-tabs" role="group" aria-label="HR">${Object.entries(T).map(([k, v]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="hr-tab" data-v="${k}" aria-pressed="${S.tab === k}">${v}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.tab === "ben" ? hrBenHtml() : S.tab === "tax" ? hrTaxHtml() : hrPtoHtml()}</div>`;
}
VIEWS["hr"] = "Time off, benefits and tax forms";
REPORT_DESC["hr"] = "Time off policies, balances and requests; benefits taken in pay runs; and the figures for Forms 941 and 940.";
X.view["hr"] = renderHr;
X.forms.push(() => { const S = ui.x && ui.x.hr; return S ? [S.pol && ["time off policy", S.pol], S.req && ["time off", S.req], S.ben && ["benefit", S.ben]].filter(Boolean) : []; });
X.attention.push(att => { if (!rolePerm("approve")) return; const n = ptoReq().filter(r => r.st === "sub").length; if (n) att.push(["go:hr", `${plural(n, "time off request is", "time off requests are")} waiting for approval`, null]); });
X.act["hr-tab"] = b => { const S = hrState(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["hr-q"] = b => { hrState().q = +b.dataset.v; render(); };
X.act["hr-cancel"] = () => { const S = hrState(); S.pol = S.req = S.ben = S.rej = null; S.msg = ""; render(); };
X.act["hr-pol-new"] = () => { const S = hrState(); S.pol = {id:"", name:"", per:"", max:"", emps:employees().filter(e => !e.inactive).map(e => e.id)}; S.msg = ""; render(); };
X.act["hr-pol-edit"] = b => { const S = hrState(), p = ptoPol().find(x => x.id === b.dataset.id); if (!p) return; S.pol = {id:p.id, name:p.name, per:fmtQty(p.per), max:p.max ? fmtQty(p.max) : "", emps:[...(p.emps || [])]}; S.msg = ""; render(); };
X.act["hr-pol-save"] = () => hrPolSave();
X.act["hr-req-new"] = () => { const S = hrState(); S.req = {emp:"", pol:"", from:TODAY, to:TODAY, hours:"8", note:""}; S.msg = ""; render(); };
X.act["hr-req-save"] = () => hrReqSave();
X.act["hr-req-apd"] = b => { const r = ptoReq().find(x => x.id === b.dataset.id); if (!r || r.st !== "sub" || !rolePerm("approve")) return; const p = ptoPol().find(x => x.id === r.pol); if (p && r.hours > ptoBal(r.emp, p).bal + 1e-9) return hrFail("There aren’t enough hours left for this request."); r.st = "apd"; r.apBy = hrWho(); hrOk("Approved."); };
X.act["hr-req-rej"] = b => { const S = hrState(); S.rej = {id:b.dataset.id, why:""}; render(); };
X.act["hr-rej-save"] = () => { const S = hrState(), r = S.rej && ptoReq().find(x => x.id === S.rej.id); if (!r || !rolePerm("approve")) return; if (!String(S.rej.why).trim()) return hrFail("Say why."); r.st = "rej"; r.why = String(S.rej.why).trim(); r.apBy = hrWho(); S.rej = null; hrOk("Rejected."); };
X.act["hr-req-del"] = b => { if (!armed(b)) return; books.ptoReq = ptoReq().filter(x => x.id !== b.dataset.id); hrOk("Deleted the time off."); };
X.act["hr-ben-new"] = () => { const S = hrState(); S.ben = {id:"", name:"", emp:"", er:"", pre:true, emps:[]}; S.msg = ""; render(); };
X.act["hr-ben-edit"] = b => { const S = hrState(), x = benefits().find(y => y.id === b.dataset.id); if (!x) return; S.ben = {id:x.id, name:x.name, emp:x.emp ? centsToInput(x.emp) : "", er:x.er ? centsToInput(x.er) : "", pre:!!x.pre, emps:[...(x.emps || [])]}; S.msg = ""; render(); };
X.act["hr-ben-save"] = () => hrBenSave();
X.act["hr-ben-del"] = b => { if (!armed(b)) return; books.benefits = benefits().filter(x => x.id !== b.dataset.id); hrOk("Deleted the benefit. Past pay runs keep what they took."); };
X.input.push(t => {
  const S = hrState();
  if (t.dataset.hrPol && S.pol){ S.pol[t.dataset.hrPol] = t.value; return true; }
  if (t.dataset.hrReq && S.req && t.tagName === "INPUT"){ S.req[t.dataset.hrReq] = t.value; return true; }
  if (t.dataset.hrBen && S.ben){ S.ben[t.dataset.hrBen] = t.value; return true; }
  if (t.hasAttribute("data-hr-why") && S.rej){ S.rej.why = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = hrState(), tog = (list, id, on) => on ? [...new Set([...list, id])] : list.filter(x => x !== id);
  if (t.dataset.hrPolEmp && S.pol){ S.pol.emps = tog(S.pol.emps, t.dataset.hrPolEmp, t.checked); return true; }
  if (t.dataset.hrBenEmp && S.ben){ S.ben.emps = tog(S.ben.emps, t.dataset.hrBenEmp, t.checked); return true; }
  if (t.hasAttribute("data-hr-ben-pre") && S.ben){ S.ben.pre = t.checked; return true; }
  if (t.dataset.hrReq && S.req){ S.req[t.dataset.hrReq] = t.value; if (t.tagName === "SELECT") render(); return true; }
  if (t.dataset.hrOpen){ const v = parseQty(t.value); if (isNaN(v) || v < 0) return hrFail("Type the opening hours as a number."), true; (books.ptoOpen ||= {})[t.dataset.hrOpen] = v; hrOk(""); S.msg = ""; return true; }
  if (t.hasAttribute("data-hr-year")){ S.year = +t.value; render(); return true; }
  return false;
});
