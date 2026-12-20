"use strict";
/* ---------- Payroll (its own sidebar item) ----------
   books.employees [{id, name, email?, address?, pay "hourly"|"salary", rate (cents an hour, or a year for salary), freq
   "weekly"|"biweekly"|"semimonthly"|"monthly", hours (usual hours a pay period), fed, st (withholding %, as typed from the
   employee's W-4 and state form: the app doesn't work out withholding tables), ded (other deductions a pay, cents), loc, dept,
   inactive?, start?, tin4? (last 4 of the SSN), title? (job title), mgr? (the employee they report to)}].
   The Org chart tab draws active employees as a tree by mgr (orgTree); a manager who is inactive or missing leaves the
   employee at the top, and a choice that would make someone report to themselves, directly or through others, is refused.
   books.paySet {wages, taxes, liab (accounts), bank, suta (%), sutaBase, ssBase {year: cents}}.
   A pay run posts one entry (e.pr {no PR-0001, from, to, emps:[{id, name, hours, ot, rate, gross, ss, med, fed, st, ded, net,
   erSs, erMed, futa, suta}]}): debit wages (gross) and payroll taxes (employer Social Security, Medicare, FUTA and SUTA), credit
   payroll liabilities (everything withheld plus the employer taxes) and the bank (net pay), per employee's location and
   department. Year-to-date figures come from the pay runs (payYtd), so Social Security stops at the wage base, Additional
   Medicare starts over $200,000, and FUTA and SUTA stop at theirs. Paying the liabilities posts e.prpay. Pay stubs are PDFs
   (payStubPdf); the year-end summary gives W-2 style totals (payYear). Nothing here files or pays taxes. */
const PAY_FREQ = {weekly:["Weekly", 52], biweekly:["Every two weeks", 26], semimonthly:["Twice a month", 24], monthly:["Monthly", 12]};
const SS_BASE = {2024:16860000, 2025:17610000, 2026:18450000};
const SS_RATE = 6.2, MED_RATE = 1.45, MED_ADD = 0.9, MED_ADD_AT = 20000000, FUTA_RATE = 0.6, FUTA_BASE = 700000;
const employees = () => books.employees || (books.employees = []);
const empById = id => employees().find(x => x.id === id);
const paySet = () => books.paySet || (books.paySet = {});
function ssBaseFor(year){
  const S = paySet().ssBase || {}; if (S[year]) return S[year];
  if (SS_BASE[year]) return SS_BASE[year];
  const ys = Object.keys(SS_BASE).map(Number).sort(); return SS_BASE[ys[ys.length - 1]];
}
function payState(){ return ui.pay || (ui.pay = {tab:"run", run:null, form:null, liab:null, year:+TODAY.slice(0, 4), msg:""}); }
const payRuns = () => books.entries.filter(e => e.pr);
// Totals so far in a calendar year, from pay runs dated before date (or on it, before entry id).
function payYtd(empId, date, exceptId){
  const y = date.slice(0, 4), t = {gross:0, ss:0, med:0, fed:0, st:0, ded:0, net:0, futa:0, suta:0, erSs:0, erMed:0, hours:0, ot:0};
  for (const e of payRuns()){
    if (e.id === exceptId || e.date.slice(0, 4) !== y || e.date > date) continue;
    for (const r of e.pr.emps) if (r.id === empId) for (const k of Object.keys(t)) t[k] += r[k] || 0;
  }
  return t;
}
// One employee's pay for a run: row {hours, ot, bonus, gross (override)}; amounts in cents.
function payCalc(emp, row, date, exceptId){
  const ytd = payYtd(emp.id, date, exceptId), S = paySet(), year = +date.slice(0, 4);
  const hours = emp.pay === "hourly" ? (parseQty(row.hours) || 0) : 0, ot = emp.pay === "hourly" ? (parseQty(row.ot) || 0) : 0;
  const bonus = parseAmt(row.bonus) || 0, over = String(row.gross || "").trim() ? parseAmt(row.gross) : NaN;
  const base = emp.pay === "hourly" ? Math.round(hours * emp.rate) + Math.round(ot * emp.rate * 1.5) : Math.round(emp.rate / PAY_FREQ[emp.freq || "biweekly"][1]);
  const gross = (isNaN(over) ? base : over) + bonus;
  const ssW = Math.max(0, Math.min(gross, ssBaseFor(year) - ytd.gross));
  const ss = Math.round(ssW * SS_RATE / 100), erSs = ss;
  const addW = Math.max(0, ytd.gross + gross - Math.max(MED_ADD_AT, ytd.gross));
  const med = Math.round(gross * MED_RATE / 100) + Math.round(addW * MED_ADD / 100), erMed = Math.round(gross * MED_RATE / 100);
  const fed = Math.round(gross * (+emp.fed || 0) / 100), st = Math.round(gross * (+emp.st || 0) / 100), ded = gross ? (emp.ded || 0) : 0;
  const futa = Math.round(Math.max(0, Math.min(gross, FUTA_BASE - ytd.gross)) * FUTA_RATE / 100);
  const sutaBase = S.sutaBase || 0, sutaW = sutaBase ? Math.max(0, Math.min(gross, sutaBase - ytd.gross)) : gross;
  const suta = Math.round(sutaW * (+S.suta || 0) / 100);
  const net = gross - ss - med - fed - st - ded;
  return {id:emp.id, name:emp.name, hours, ot, rate:emp.pay === "hourly" ? emp.rate : 0, gross, ss, med, fed, st, ded, net, erSs, erMed, futa, suta, ytd};
}
const payEr = r => r.erSs + r.erMed + r.futa + r.suta;
const payWh = r => r.ss + r.med + r.fed + r.st + r.ded;
function payAcct(k){
  const S = paySet(), a = acctById(S[k]); if (a && !a.header) return a;
  const find = (re, cat) => postable().find(x => re.test(x.name) && baseCat(x.cat) === cat);
  if (k === "wages") return find(/wage|salar/i, "exp-op") || null;
  if (k === "taxes") return find(/payroll tax/i, "exp-op") || null;
  if (k === "liab") return find(/payroll/i, "liab-op") || null;
  if (k === "bank") return postable().find(x => baseCat(x.cat) === "asset-cash" && !x.uf) || null;
  return null;
}
function payAcctMake(k){
  const a = payAcct(k); if (a) return a;
  return k === "wages" ? acctEnsure("Wages and salaries", "exp-op") : k === "taxes" ? acctEnsure("Payroll taxes", "exp-op") : acctEnsure("Payroll liabilities", "liab-op");
}
function payNewRun(){
  const emps = employees().filter(e => !e.inactive), f = emps[0] ? emps[0].freq || "biweekly" : "biweekly";
  const len = {weekly:7, biweekly:14, semimonthly:15, monthly:30}[f];
  const rows = {}; for (const e of emps) rows[e.id] = {on:true, hours:e.pay === "hourly" ? String(e.hours || "") : "", ot:"", bonus:"", gross:""};
  return {date:TODAY, from:addDays(TODAY, -len), to:addDays(TODAY, -1), rows, bank:(payAcct("bank") || {}).id || "", prj:"", msg:""};
}
function payRunRows(R){ return employees().filter(e => R.rows[e.id] && R.rows[e.id].on).map(e => ({emp:e, c:payCalc(e, R.rows[e.id], R.date || TODAY)})); }
function payRunProblem(R, list){
  if (!R.date) return "Pick the pay date.";
  if (isLocked(R.date)) return lockErr(R.date);
  if (!R.from || !R.to || R.to < R.from) return "Enter the pay period: its first and last day.";
  if (!list.length) return "Tick at least one employee.";
  for (const {emp, c} of list){
    if (!emp.loc || !emp.dept) return `Give ${emp.name} a location and department on the Employees tab.`;
    if (!c.gross) return `${emp.name} has no pay this run. Enter hours, an amount, or untick them.`;
    if (c.net < 0) return `${emp.name}’s deductions are more than their pay.`;
  }
  if (!acctById(R.bank)) return "Choose the bank account the pay comes from.";
  return "";
}
function payPost(){
  const P = payState(), R = P.run; if (!R) return;
  const list = payRunRows(R), why = payRunProblem(R, list); if (why){ R.msg = why; render(); return; }
  const W = payAcctMake("wages"), T = payAcctMake("taxes"), L = payAcctMake("liab"), B = acctById(R.bank);
  const sums = new Map(), add = (a, side, v, loc, dept) => { if (!v) return; const k = `${a}|${side}|${loc}|${dept}`; sums.set(k, (sums.get(k) || 0) + v); };
  for (const {emp, c} of list){
    add(W.id, "d", c.gross, emp.loc, emp.dept); add(T.id, "d", payEr(c), emp.loc, emp.dept);
    add(L.id, "c", payWh(c) + payEr(c), emp.loc, emp.dept); add(B.id, "c", c.net, emp.loc, emp.dept);
    if (c.erBen){ add(benExpAcct().id, "d", c.erBen, emp.loc, emp.dept); add(L.id, "c", c.erBen, emp.loc, emp.dept); }
  }
  const lines = [...sums].map(([k, v]) => { const [a, side, loc, dept] = k.split("|"); return {a, d:side === "d" ? v : 0, c:side === "c" ? v : 0, loc, dept}; });
  const n = 1 + payRuns().reduce((m, e) => Math.max(m, +((/^PR-(\d+)$/.exec(e.pr.no) || [])[1] || 0)), 0), no = "PR-" + String(n).padStart(4, "0");
  const emps = list.map(({c}) => { const r = {...c}; delete r.ytd; return r; });
  const e = {id:uid(), no:nextJeNo(), date:R.date, memo:`Payroll ${no}, ${fmtDate(R.from)} to ${fmtDate(R.to)}`, pr:{no, from:R.from, to:R.to, emps}, lines, ...(R.prj ? {prj:R.prj} : {})};
  books.entries.push(e); sortEntries(books.entries);
  const S = paySet(); S.wages = W.id; S.taxes = T.id; S.liab = L.id; S.bank = B.id;
  P.run = null; P.tab = "runs"; P.msg = `Posted pay run ${no} for ${plural(list.length, "employee", "employees")}: gross ${NF.format(emps.reduce((s, r) => s + r.gross, 0) / 100)}, net ${NF.format(emps.reduce((s, r) => s + r.net, 0) / 100)}, as ${e.no}.`;
  persist(); render();
}
function payLiabBal(asOf){ const L = payAcct("liab"); if (!L) return 0; return books.entries.reduce((s, e) => e.date > asOf ? s : s + e.lines.filter(l => l.a === L.id).reduce((t, l) => t + l.c - l.d, 0), 0); }
function payLiabPost(){
  const P = payState(), F = P.liab; if (!F) return;
  const amt = parseAmt(F.amt), L = payAcct("liab"), B = acctById(F.bank);
  const why = !F.date ? "Pick the date paid." : isLocked(F.date) ? lockErr(F.date) : !L ? "There are no payroll liabilities yet." : isNaN(amt) || amt <= 0 ? "Enter the amount paid." : amt > payLiabBal(F.date) ? `That’s more than the ${NF.format(payLiabBal(F.date) / 100)} owed on ${fmtDate(F.date)}.` : !B ? "Choose the bank account it was paid from." : "";
  if (why){ F.msg = why; render(); return; }
  const d = bkDefaultDims(), loc = onlyId(books.locations) || d.loc, dept = onlyId(books.departments) || d.dept;
  const e = {id:uid(), no:nextJeNo(), date:F.date, memo:F.memo.trim() || "Payroll taxes and withholdings paid", prpay:true, lines:[{a:L.id, d:amt, c:0, loc, dept}, {a:B.id, d:0, c:amt, loc, dept}]};
  books.entries.push(e); sortEntries(books.entries);
  P.liab = null; P.msg = `Recorded ${NF.format(amt / 100)} paid towards payroll liabilities, as ${e.no}.`;
  persist(); render();
}
/* Employees */
function empNew(){ const d = bkDefaultDims(); return {id:null, name:"", email:"", address:"", pay:"hourly", rate:"", freq:"biweekly", hours:"80", fed:"10", st:"0", ded:"", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, start:TODAY, tin4:"", inactive:false, title:"", mgr:""}; }
function empToForm(x){ return {id:x.id, name:x.name, email:x.email || "", address:x.address || "", pay:x.pay, rate:centsToInput(x.rate), freq:x.freq || "biweekly", hours:x.hours ? String(x.hours) : "", fed:String(x.fed ?? ""), st:String(x.st ?? ""), ded:x.ded ? centsToInput(x.ded) : "", loc:x.loc || "", dept:x.dept || "", start:x.start || "", tin4:x.tin4 || "", inactive:!!x.inactive, title:x.title || "", mgr:x.mgr || (x.top ? "__top" : "")}; }
// True when making id report to mgr would loop back to id.
function orgLoop(id, mgr){ const seen = new Set(); for (let m = mgr; m; m = (empById(m) || {}).mgr){ if (m === id || seen.has(m)) return true; seen.add(m); } return false; }
function empProblem(F){
  if (!F.name.trim()) return "Enter the employee’s name.";
  const r = parseAmt(F.rate); if (isNaN(r) || r <= 0) return F.pay === "hourly" ? "Enter the hourly rate." : "Enter the yearly salary.";
  for (const [k, n] of [["fed", "Federal"], ["st", "State"]]){ const v = Number(String(F[k]).trim() || 0); if (isNaN(v) || v < 0 || v > 60) return `${n} withholding must be a percentage from 0 to 60.`; }
  if (String(F.ded).trim() && (isNaN(parseAmt(F.ded)) || parseAmt(F.ded) < 0)) return "Other deductions must be an amount, or blank.";
  if (F.pay === "hourly" && String(F.hours).trim() && isNaN(parseQty(F.hours))) return "Usual hours must be a number.";
  if (!F.loc || !F.dept) return "Choose the location and department their pay is charged to.";
  if (F.tin4 && !/^\d{4}$/.test(F.tin4)) return "Enter only the last 4 digits of the SSN, or leave it blank.";
  // Every employee needs a job title and a manager; the person at the top of the chart reports to no one ("__top", saved as top: true).
  if (!String(F.title || "").trim()) return "Enter the employee’s job title.";
  if (!F.mgr) return "Choose who they report to, or No one if they’re at the top of the org chart.";
  if (F.mgr && F.mgr !== "__top" && F.id && orgLoop(F.id, F.mgr)) return `${(empById(F.mgr) || {}).name || "That person"} reports to ${F.name.trim() || "this employee"}, directly or through others. Choose someone else.`;
  return "";
}
function empSave(){
  const P = payState(), F = P.form; if (!F || empProblem(F)) return;
  const row = {id:F.id || "e" + uid(), name:F.name.trim(), pay:F.pay, rate:parseAmt(F.rate), freq:F.freq, fed:Number(F.fed) || 0, st:Number(F.st) || 0, loc:F.loc, dept:F.dept};
  if (F.pay === "hourly" && parseQty(F.hours)) row.hours = parseQty(F.hours);
  if (parseAmt(F.ded)) row.ded = parseAmt(F.ded);
  for (const k of ["email", "address", "start", "tin4", "title", "mgr"]) if (String(F[k] || "").trim()) row[k] = String(F[k]).trim();
  if (row.mgr === "__top"){ delete row.mgr; row.top = true; }
  if (F.inactive) row.inactive = true;
  const list = employees(), i = list.findIndex(x => x.id === row.id);
  if (i >= 0) list[i] = row; else list.push(row);
  books.employees = sortByName(list);
  P.form = null; P.msg = `Saved ${row.name}.`;
  persist(); render();
}
/* Inactive and deleted employees. Anyone paid in a pay run is kept for their stubs and year-end totals: they can be made
   inactive (left out of pay runs and the org chart) but not deleted. Their direct reports move up to their manager. */
const empPaid = id => payRuns().some(e => e.pr.emps.some(r => r.id === id));
function empReportsUp(x){
  const kids = employees().filter(e => e.mgr === x.id);
  for (const k of kids){ if (x.mgr && empById(x.mgr)){ k.mgr = x.mgr; delete k.top; } else { delete k.mgr; k.top = true; } }
  return kids.length;
}
const empUpTo = x => x.mgr && empById(x.mgr) ? empById(x.mgr).name : "no one, at the top of the org chart";
function empSetActive(id, on){
  const x = empById(id); if (!x) return;
  const P = payState(); let moved = 0;
  if (on) delete x.inactive; else { x.inactive = true; moved = empReportsUp(x); }
  if (P.form && P.form.id === id) P.form = null;
  P.msg = on ? `${x.name} is active again.` : `${x.name} is inactive, so they’re left out of pay runs and the org chart.${moved ? ` ${plural(moved, "person who reported", "people who reported")} to them now report${moved === 1 ? "s" : ""} to ${empUpTo(x)}.` : ""}`;
  persist(); render();
}
function empDelete(id){
  const x = empById(id); if (!x || empPaid(id)) return;
  const P = payState(), moved = empReportsUp(x);
  books.employees = employees().filter(e => e.id !== id);
  if (P.form && P.form.id === id) P.form = null;
  P.msg = `Deleted ${x.name}.${moved ? ` ${plural(moved, "person who reported", "people who reported")} to them now report${moved === 1 ? "s" : ""} to ${empUpTo(x)}.` : ""}`;
  persist(); render();
}
/* Pay stubs */
async function payStubPdf(entryId, empId){
  const e = books.entries.find(x => x.id === entryId); if (!e || !e.pr) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  let jsPDF; try { jsPDF = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return; }
  const blob = payStubBlob(jsPDF, e, empId); if (!blob) return;
  const who = empId ? (empById(empId) || {name:"employee"}).name : "all";
  const res = await saveFile(`pay-stub-${e.pr.no}-${who.replace(/[^\w.-]+/g, "_")}.pdf`, blob);
  if (res === "ok") setStatus("Saved the pay stub");
}
function payStubBlob(jsPDF, e, empId){
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, M = 54, ink = [19,46,39], muted = [90,113,106], acc = brandAcc();
  const T = (t, x, y, o = {}) => doc.text(pdfText(String(t)), x, y, o), $f = v => NF.format(v / 100);
  const rows = e.pr.emps.filter(r => !empId || r.id === empId); if (!rows.length) return null;
  rows.forEach((r, i) => {
    if (i) doc.addPage();
    const emp = empById(r.id) || {name:r.name}, y0 = payYtd(r.id, e.date, e.id), ytd = k => y0[k] + (r[k] || 0);
    doc.setTextColor(...ink); pdfBrandHead(doc, M, 66);
    doc.setFontSize(20); doc.setTextColor(...acc); T("PAY STUB", W - M, 68, {align:"right"});
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
    let y = 104;
    for (const [k, v] of [["Pay run", e.pr.no], ["Pay date", fmtDate(e.date)], ["Pay period", `${fmtDate(e.pr.from)} to ${fmtDate(e.pr.to)}`]]){ doc.setTextColor(...muted); T(k, W - M - 190, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
    doc.setTextColor(...muted); T("Employee", M, 104); doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(emp.name, M, 121);
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5); let cy = 137;
    if (emp.address) for (const ln of String(emp.address).split(/\n|, (?=\d{5})/)){ T(ln, M, cy); cy += 13; }
    if (emp.tin4){ T(`SSN ending ${emp.tin4}`, M, cy); cy += 13; }
    y = Math.max(y, cy) + 20;
    const table = (title, list) => {
      doc.setFillColor(...brandTint()); doc.rect(M - 6, y - 13, W - 2*M + 12, 20, "F");
      doc.setFont("helvetica","bold"); doc.setFontSize(9); doc.setTextColor(...ink);
      T(title, M, y); T("This pay", W - M - 110, y, {align:"right"}); T("Year to date", W - M, y, {align:"right"}); y += 20;
      doc.setFont("helvetica","normal");
      for (const [k, cur, yt] of list){ doc.setTextColor(...ink); T(k, M, y); T($f(cur), W - M - 110, y, {align:"right"}); doc.setTextColor(...muted); if (yt != null) T($f(yt), W - M, y, {align:"right"}); y += 16; }
      y += 10;
    };
    const earn = r.rate ? [[`Regular, ${fmtQty(r.hours)} h at ${$f(r.rate)}`, Math.round(r.hours * r.rate), null]] : [["Salary", r.gross, null]];
    if (r.ot) earn.push([`Overtime, ${fmtQty(r.ot)} h at ${$f(Math.round(r.rate * 1.5))}`, Math.round(r.ot * r.rate * 1.5), null]);
    const listed = earn.reduce((s, x) => s + x[1], 0); if (r.gross !== listed) earn.push([r.rate ? "Other pay" : "Bonus and adjustments", r.gross - listed, null]);
    earn.push(["Gross pay", r.gross, ytd("gross")]);
    table("Earnings", earn);
    table("Deductions", [["Social Security", r.ss, ytd("ss")], ["Medicare", r.med, ytd("med")], ["Federal income tax", r.fed, ytd("fed")], ["State income tax", r.st, ytd("st")], ...(r.ded || ytd("ded") ? [["Other deductions", r.ded, ytd("ded")]] : [])]);
    doc.setDrawColor(...ink); doc.line(W - M - 220, y - 12, W - M, y - 12);
    doc.setFont("helvetica","bold"); doc.setFontSize(12); T("Net pay", W - M - 220, y + 4); T(`${pdfCur()}${$f(r.net)}`, W - M - 110, y + 4, {align:"right"}); doc.setFontSize(9.5); doc.setFont("helvetica","normal"); doc.setTextColor(...muted); T($f(ytd("net")), W - M, y + 4, {align:"right"});
    doc.setFontSize(8.5); T(`${books.company}. Generated ${fmtDate(TODAY)}.`, M, 750);
  });
  return doc.output("blob");
}
/* Year-end summary: W-2 style totals per employee for a calendar year */
function payYear(year){
  const m = new Map();
  for (const e of payRuns()){ if (+e.date.slice(0, 4) !== year) continue; for (const r of e.pr.emps){ const t = m.get(r.id) || {id:r.id, name:(empById(r.id) || r).name, gross:0, ss:0, med:0, fed:0, st:0, ded:0, net:0, erSs:0, erMed:0, futa:0, suta:0, runs:0}; for (const k of Object.keys(t)) if (typeof t[k] === "number" && k !== "runs") t[k] += r[k] || 0; t.runs++; m.set(r.id, t); } }
  const ssCap = ssBaseFor(year);
  return [...m.values()].map(t => ({...t, ssW:Math.min(t.gross, ssCap)})).sort((a, b) => nameCmp(a.name, b.name));
}
function payYearCsv(year){
  const rows = payYear(year), d = v => (v / 100).toFixed(2);
  const out = [["Employee", "SSN last 4", "Pay runs", "Gross pay", "Federal income tax withheld (box 2)", "Social Security wages (box 3)", "Social Security withheld (box 4)", "Medicare wages (box 5)", "Medicare withheld (box 6)", "State income tax withheld (box 17)", "Other deductions", "Net pay", "Employer Social Security", "Employer Medicare", "FUTA", "SUTA"]];
  for (const r of rows) out.push([r.name, (empById(r.id) || {}).tin4 || "", r.runs, d(r.gross), d(r.fed), d(r.ssW), d(r.ss), d(r.gross), d(r.med), d(r.st), d(r.ded), d(r.net), d(r.erSs), d(r.erMed), d(r.futa), d(r.suta)]);
  saveFile(`payroll-year-end-${year}.csv`, csvBlob(out));
}
/* Org chart */
function orgTree(){
  const act = employees().filter(e => !e.inactive), ids = new Set(act.map(e => e.id)), kids = new Map();
  for (const e of act){ const m = e.mgr && ids.has(e.mgr) && !orgLoop(e.id, e.mgr) ? e.mgr : ""; (kids.get(m) || kids.set(m, []).get(m)).push(e); }
  for (const l of kids.values()) l.sort((a, b) => nameCmp(a.name, b.name));
  return kids;
}
function orgHtml(){
  const kids = orgTree(), roots = kids.get("") || [];
  if (!roots.length) return `<section class="panel">${emptyState("No one on the chart yet", "Add employees with their job title and who they report to, and the chart draws itself.", `<button class="btn primary" data-act="pay-emp-new">New employee</button>`)}</section>`;
  const node = e => { const ch = kids.get(e.id) || [];
    return `<li><button class="org-card" data-act="pay-emp-edit" data-id="${e.id}" title="Change ${esc(e.name)}"><strong>${esc(e.name)}</strong><span>${esc(e.title || "No job title")}</span>${ch.length ? `<span class="hint">${plural(ch.length, "direct report", "direct reports")}</span>` : ""}</button>${ch.length ? `<ul>${ch.map(node).join("")}</ul>` : ""}</li>`; };
  const n = employees().filter(e => !e.inactive).length;
  return `<section class="panel stack"><div class="ent-head"><h2>Org chart <span class="hint">(${plural(n, "person", "people")})</span></h2></div>
    <div class="org-wrap"><ul class="org">${roots.map(node).join("")}</ul></div>
    <p class="hint" style="margin:0">Active employees, by who they report to. Select someone to change their job title or manager. People who report to no one are at the top.</p></section>`;
}
/* Page */
function payActions(b){
  const P = payState();
  if (P.tab === "emps") return P.form ? "" : b("pay-emp-new", "New employee", true);
  if (P.tab === "run") return P.run ? "" : employees().some(e => !e.inactive) ? b("pay-run-new", "Run payroll", true) : b("pay-emp-new", "New employee", true);
  if (P.tab === "year") return b("pay-year-csv", "Download CSV", false);
  if (P.tab === "org") return b("pay-emp-new", "New employee", false);
  return "";
}
function payTabs(P){
  return `<div class="seg sub-tabs" role="group" aria-label="Payroll">${[["run", "Run payroll"], ["runs", "Pay runs"], ["emps", "Employees"], ["org", "Org chart"], ["year", "Year-end"]].map(([k, l]) => `<button class="btn ${P.tab === k ? "on" : ""}" data-act="pay-tab" data-v="${k}" aria-pressed="${P.tab === k}">${l}</button>`).join("")}</div>`;
}
function payRunHtml(P){
  const R = P.run, emps = employees().filter(e => !e.inactive);
  if (!emps.length) return emptyState("No employees yet", "Add your employees, with their pay rate, withholding and the location and department their pay is charged to. Then run payroll.", `<button class="btn primary" data-act="pay-emp-new">New employee</button>`);
  if (!R) return `<section class="panel stack"><h2>Run payroll</h2><p class="hint" style="margin:0">${plural(emps.length, "active employee", "active employees")}. A pay run works out gross pay, Social Security, Medicare and the withholding percentages you set, then posts one entry and makes pay stubs.</p>
    <div class="row"><button class="btn primary" data-act="pay-run-new">Start a pay run</button></div>${payLiabHtml(P)}</section>`;
  const list = payRunRows(R), why = payRunProblem(R, list), tot = k => list.reduce((s, x) => s + x.c[k], 0);
  const banks = postable().filter(a => baseCat(a.cat) === "asset-cash" && !a.uf);
  const rows = emps.map(e => { const r = R.rows[e.id] || (R.rows[e.id] = {on:false, hours:"", ot:"", bonus:"", gross:""}), c = r.on ? payCalc(e, r, R.date || TODAY) : null, hr = e.pay === "hourly";
    return `<tr><td><input type="checkbox" data-prr="on" data-id="${e.id}" ${r.on ? "checked" : ""} aria-label="Pay ${esc(e.name)}"></td><td class="l">${esc(e.name)}<div class="hint">${hr ? `${money(e.rate)} an hour` : `${money(e.rate)} a year, ${PAY_FREQ[e.freq || "biweekly"][0].toLowerCase()}`}</div></td>
      <td class="amt">${hr ? `<input class="amt" style="width:5em" data-prr="hours" data-id="${e.id}" inputmode="decimal" value="${esc(r.hours)}" aria-label="Hours for ${esc(e.name)}">` : "–"}</td>
      <td class="amt">${hr ? `<input class="amt" style="width:4.5em" data-prr="ot" data-id="${e.id}" inputmode="decimal" value="${esc(r.ot)}" placeholder="0" aria-label="Overtime hours for ${esc(e.name)}">` : "–"}</td>
      <td class="amt"><input class="amt" style="width:6em" data-prr="bonus" data-id="${e.id}" inputmode="decimal" value="${esc(r.bonus)}" placeholder="0.00" aria-label="Bonus for ${esc(e.name)}"></td>
      <td class="amt">${c ? money(c.gross) : ""}</td><td class="amt">${c ? money(c.ss + c.med) : ""}</td><td class="amt">${c ? money(c.fed + c.st) : ""}</td><td class="amt">${c && c.ded ? money(c.ded) : ""}</td>
      <td class="amt"><strong>${c ? money(c.net) : ""}</strong></td><td class="amt">${c ? money(payEr(c)) : ""}</td></tr>`; }).join("");
  return `<section class="panel stack" id="pay-run"><h2>Pay run</h2>
    <div class="fields hdr">
      <label><span class="lbl">Pay date${REQ}</span>${dateBox(`data-prh="date"`, R.date)}</label>
      <label><span class="lbl">Period from${REQ}</span>${dateBox(`data-prh="from"`, R.from)}</label>
      <label><span class="lbl">Period to${REQ}</span>${dateBox(`data-prh="to"`, R.to)}</label>
      <label><span class="lbl">Paid from${REQ}</span><select data-prh="bank"><option value="">Choose account</option>${banks.map(a => `<option value="${a.id}" ${a.id === R.bank ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
      ${prjSelect(R.prj, `data-prh="prj"`)}
    </div>
    <div class="st-wrap"><table class="aging"><thead><tr><th></th><th class="l">Employee</th><th class="amt">Hours</th><th class="amt">Overtime</th><th class="amt">Bonus</th><th class="amt">Gross</th><th class="amt" title="Social Security and Medicare withheld">FICA</th><th class="amt" title="Federal and state income tax withheld">Income tax</th><th class="amt">Other</th><th class="amt">Net pay</th><th class="amt" title="Employer Social Security, Medicare, FUTA and SUTA">Employer taxes</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr class="total"><td></td><td class="l">Total</td><td></td><td></td><td></td><td class="amt">${money(tot("gross"))}</td><td class="amt">${money(tot("ss") + tot("med"))}</td><td class="amt">${money(tot("fed") + tot("st"))}</td><td class="amt">${money(tot("ded"))}</td><td class="amt"><strong>${money(tot("net"))}</strong></td><td class="amt">${money(list.reduce((s, x) => s + payEr(x.c), 0))}</td></tr></tfoot></table></div>
    <p class="hint" style="margin:0">Overtime is paid at 1.5 times the hourly rate. Bonus adds to gross pay. Income tax uses each employee’s withholding percentages; check them against IRS Publication 15-T and your state’s tables. The entry debits wages and payroll taxes, and credits payroll liabilities and the bank.</p>
    <div class="form-foot"><span class="msg ${why ? "bad" : ""}">${esc(R.msg || why || `Ready: net pay ${NF.format(tot("net") / 100)} from ${acctLabel(acctById(R.bank))}.`)}</span><button class="btn" data-act="pay-run-cancel">Cancel</button><button class="btn primary" data-act="pay-run-post" ${why ? "disabled" : ""}>Post pay run</button></div>
  </section>`;
}
function payLiabHtml(P){
  const owed = payLiabBal(TODAY); if (!owed && !P.liab) return "";
  const F = P.liab, banks = postable().filter(a => baseCat(a.cat) === "asset-cash" && !a.uf);
  return `<div class="stack" style="border-top:1px solid var(--line);padding-top:12px"><strong>Payroll liabilities: ${money(owed)} owed</strong>
    <p class="hint" style="margin:0">Withheld taxes and employer taxes waiting to be paid to the IRS and your state. Record each payment here.</p>
    ${F ? `<div class="fields hdr"><label><span class="lbl">Date paid${REQ}</span>${dateBox(`data-pl="date"`, F.date)}</label><label><span class="lbl">Amount${REQ}</span><input class="amt" data-pl="amt" inputmode="decimal" value="${esc(F.amt)}"></label>
      <label><span class="lbl">Paid from${REQ}</span><select data-pl="bank"><option value="">Choose account</option>${banks.map(a => `<option value="${a.id}" ${a.id === F.bank ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
      <label class="wide">Description<input data-pl="memo" value="${esc(F.memo)}" placeholder="For example, federal deposit for March"></label></div>
      <div class="form-foot"><span class="msg bad">${esc(F.msg || "")}</span><button class="btn" data-act="pay-liab-cancel">Cancel</button><button class="btn primary" data-act="pay-liab-post">Record payment</button></div>`
    : `<div class="row"><button class="btn" data-act="pay-liab-open">Record a tax payment</button></div>`}</div>`;
}
function payRunsHtml(P){
  const runs = payRuns().slice().reverse();
  if (!runs.length) return `<section class="panel">${emptyState("No pay runs yet", "Posted pay runs are listed here with their pay stubs.", `<button class="btn primary" data-act="pay-tab" data-v="run">Run payroll</button>`)}</section>`;
  return `<section class="panel stack">
    <div class="st-wrap"><table class="aging"><thead><tr><th>Pay date</th><th class="l">Pay run</th><th class="l">Period</th><th class="amt">Employees</th><th class="amt">Gross</th><th class="amt">Net</th><th class="amt">Employer taxes</th><th></th></tr></thead><tbody>
    ${runs.map(e => { const E = e.pr.emps, s = k => E.reduce((t, r) => t + (r[k] || 0), 0);
      return `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="linkish" data-act="edit" data-id="${e.id}">${esc(e.pr.no)}</button> <span class="hint">${esc(e.no)}</span>${e.prj && prjById(e.prj) ? ` <span class="hint">${esc(prjById(e.prj).code)}</span>` : ""}</td><td class="l">${fmtDate(e.pr.from, true)} to ${fmtDate(e.pr.to, true)}</td>
        <td class="amt">${E.length}</td><td class="amt">${money(s("gross"))}</td><td class="amt">${money(s("net"))}</td><td class="amt">${money(E.reduce((t, r) => t + payEr(r), 0))}</td>
        <td>${rowMenu(`<button class="btn mini-btn" data-act="pay-stub" data-id="${e.id}">Pay stubs</button>`, E.map(r => rmItem("pay-stub", e.id, `Stub for ${r.name}`, `data-v="${r.id}"`)), `More for ${e.pr.no}`)}</td></tr>`; }).join("")}
    </tbody></table></div>
    <p class="hint" style="margin:0">To correct a pay run, delete its entry from the Journal and run it again, so the pay stubs and year-to-date figures stay right.</p>${payLiabHtml(P)}</section>`;
}
function payEmpsHtml(P){
  const F = P.form, list = employees(), S = paySet(), year = +TODAY.slice(0, 4);
  const why = F ? empProblem(F) : "";
  const dimOpt = (sel, xs) => `<option value="">Choose</option>` + xs.map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const form = F ? `<section class="panel stack" id="emp-form"><h2>${F.id ? "Change employee" : "New employee"}</h2>
    <div class="fields hdr">
      <label class="wide"><span class="lbl">Name${REQ}</span><input data-pe="name" value="${esc(F.name)}"></label>
      <label><span class="lbl">Job title${REQ}</span><input data-pe="title" value="${esc(F.title)}" placeholder="For example, Head roaster"></label>
      <label><span class="lbl">Reports to${REQ}</span><select data-pe="mgr"><option value="">Choose</option><option value="__top" ${F.mgr === "__top" ? "selected" : ""}>No one, top of the org chart</option>${sortByName(employees().filter(x => x.id !== F.id && (!x.inactive || x.id === F.mgr))).map(x => `<option value="${x.id}" ${x.id === F.mgr ? "selected" : ""}>${esc(x.name)}${x.title ? `, ${esc(x.title)}` : ""}</option>`).join("")}</select></label>
      <label>Paid<select data-pe="pay"><option value="hourly" ${F.pay === "hourly" ? "selected" : ""}>By the hour</option><option value="salary" ${F.pay === "salary" ? "selected" : ""}>Salary</option></select></label>
      <label><span class="lbl">${F.pay === "hourly" ? "Hourly rate" : "Yearly salary"}${REQ}</span><input class="amt" data-pe="rate" inputmode="decimal" value="${esc(F.rate)}"></label>
      <label><span class="lbl">How often${REQ}</span><select data-pe="freq">${Object.entries(PAY_FREQ).map(([k, v]) => `<option value="${k}" ${F.freq === k ? "selected" : ""}>${v[0]}</option>`).join("")}</select></label>
      ${F.pay === "hourly" ? `<label>Usual hours a pay<input class="amt" data-pe="hours" inputmode="decimal" value="${esc(F.hours)}"></label>` : ""}
      <label><span class="lbl">Federal withholding %</span><input class="amt" data-pe="fed" inputmode="decimal" value="${esc(F.fed)}"></label>
      <label><span class="lbl">State withholding %</span><input class="amt" data-pe="st" inputmode="decimal" value="${esc(F.st)}"></label>
      <label>Other deductions a pay<input class="amt" data-pe="ded" inputmode="decimal" value="${esc(F.ded)}" placeholder="0.00"></label>
      <label><span class="lbl">Location${REQ}</span><select data-pe="loc">${dimOpt(F.loc, books.locations)}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-pe="dept">${dimOpt(F.dept, books.departments)}</select></label>
      <label>Start date${dateBox(`data-pe="start"`, F.start)}</label>
      <label>SSN, last 4 digits<input data-pe="tin4" inputmode="numeric" maxlength="4" value="${esc(F.tin4)}"></label>
      <label>Email<input data-pe="email" value="${esc(F.email)}"></label>
      <label class="wide">Address<input data-pe="address" value="${esc(F.address)}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" data-pe="inactive" ${F.inactive ? "checked" : ""}> No longer paid</label>
    </div>
    <p class="hint" style="margin:0">Withholding is a flat percentage of gross pay. Work it out from the employee’s W-4 with IRS Publication 15-T, and from your state’s form. Other deductions, such as benefits or a retirement plan, are held in payroll liabilities until you pay them over. Only the last 4 digits of the SSN are kept.</p>
    <div class="form-foot"><span class="msg ${why ? "bad" : ""}" id="emp-msg">${esc(why)}</span><button class="btn" data-act="pay-emp-cancel">Cancel</button><button class="btn primary" data-act="pay-emp-save" id="emp-save" ${why ? "disabled" : ""}>Save</button></div>
  </section>` : "";
  const table = list.length ? `<section class="panel"><p class="hint" style="margin:0 0 10px">From an employee’s ⋯ menu, make them inactive when they leave: they’re kept for their pay stubs and year-end totals but left out of pay runs and the org chart. Only employees who’ve never been paid can be deleted. Anyone who reported to them moves up to their manager.</p><div class="st-wrap"><table class="aging"><thead><tr><th class="l">Name</th><th class="l">Job title</th><th class="l">Reports to</th><th class="l">Pay</th><th class="l">How often</th><th class="amt">Federal %</th><th class="amt">State %</th><th class="l">Location</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map(e => `<tr><td class="l">${esc(e.name)}</td><td class="l">${esc(e.title || "")}</td><td class="l">${esc((empById(e.mgr) || {}).name || "")}</td><td class="l">${e.pay === "hourly" ? `${money(e.rate)} an hour` : `${money(e.rate)} a year`}</td><td class="l">${PAY_FREQ[e.freq || "biweekly"][0]}</td><td class="amt">${e.fed}</td><td class="amt">${e.st}</td><td class="l">${esc(dimLabel(locById(e.loc)))}</td>
      <td>${e.inactive ? stPill("Inactive", "muted") : stPill("Active", "ok")}</td><td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="pay-emp-edit" data-id="${e.id}">Change</button>`, [
        e.inactive ? rmItem("pay-emp-on", e.id, "Make active") : rmItem("pay-emp-off", e.id, "Make inactive", `title="Leave them out of pay runs and the org chart"`),
        empPaid(e.id) ? "" : rmItem("pay-emp-del", e.id, "Delete", "", "danger")], `More actions for ${e.name}`)}</td></tr>`).join("")}</tbody></table></div></section>`
    : F ? "" : `<section class="panel">${emptyState("No employees yet", "Add each employee with their pay, withholding and where their pay is charged.", `<button class="btn primary" data-act="pay-emp-new">New employee</button>`)}</section>`;
  const acctSel = (k, label, test) => `<label>${label}<select data-ps="${k}"><option value="">${k === "liab" || k === "wages" || k === "taxes" ? "Made on the first pay run" : "Choose"}</option>${postable().filter(test).map(a => `<option value="${a.id}" ${a.id === (payAcct(k) || {}).id ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>`;
  const settings = `<section class="panel stack"><h2>Payroll settings</h2>
    <div class="fields hdr">
      ${acctSel("wages", "Wages account", a => CATS[a.cat].t === "expense")}
      ${acctSel("taxes", "Payroll tax account", a => CATS[a.cat].t === "expense")}
      ${acctSel("liab", "Payroll liabilities account", a => CATS[a.cat].t === "liability" && !a.sub && !a.ic && !a.pp)}
      <label>State unemployment (SUTA) %<input class="amt" data-ps="suta" inputmode="decimal" value="${esc(S.suta ?? "")}" placeholder="0"></label>
      <label>SUTA wage base<input class="amt" data-ps="sutaBase" inputmode="decimal" value="${S.sutaBase ? centsToInput(S.sutaBase) : ""}" placeholder="No limit"></label>
      <label>Social Security wage base, ${year}<input class="amt" data-ps="ssBase" inputmode="decimal" value="${centsToInput(ssBaseFor(year))}"></label>
    </div>
    <p class="hint" style="margin:0">Social Security is ${SS_RATE}% from the employee and ${SS_RATE}% from you, up to the wage base. Medicare is ${MED_RATE}% each, plus ${MED_ADD}% from the employee on pay over $200,000 in a year. FUTA is ${FUTA_RATE}% of the first $7,000 a year (after the usual state credit). Check your SUTA rate on your state’s notice.</p></section>`;
  return `${form}${table}${settings}`;
}
function payYearHtml(P){
  const rows = payYear(P.year), years = [...new Set(payRuns().map(e => +e.date.slice(0, 4)))]; if (!years.includes(P.year)) years.push(P.year); years.sort((a, b) => b - a);
  const tot = k => rows.reduce((s, r) => s + r[k], 0);
  return `<section class="panel stack"><div class="ent-head"><h2>Year-end summary</h2><select data-pyy aria-label="Year">${years.map(y => `<option value="${y}" ${y === P.year ? "selected" : ""}>${y}</option>`).join("")}</select></div>
    ${rows.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Employee</th><th class="amt">Gross pay</th><th class="amt" title="W-2 box 2">Federal withheld</th><th class="amt" title="W-2 box 3">SS wages</th><th class="amt" title="W-2 box 4">SS withheld</th><th class="amt" title="W-2 box 6">Medicare withheld</th><th class="amt" title="W-2 box 17">State withheld</th><th class="amt">Net pay</th><th class="amt">Employer taxes</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td class="l">${esc(r.name)}</td><td class="amt">${money(r.gross)}</td><td class="amt">${money(r.fed)}</td><td class="amt">${money(r.ssW)}</td><td class="amt">${money(r.ss)}</td><td class="amt">${money(r.med)}</td><td class="amt">${money(r.st)}</td><td class="amt">${money(r.net)}</td><td class="amt">${money(r.erSs + r.erMed + r.futa + r.suta)}</td></tr>`).join("")}
      </tbody><tfoot><tr class="total"><td class="l">Total</td><td class="amt">${money(tot("gross"))}</td><td class="amt">${money(tot("fed"))}</td><td class="amt">${money(tot("ssW"))}</td><td class="amt">${money(tot("ss"))}</td><td class="amt">${money(tot("med"))}</td><td class="amt">${money(tot("st"))}</td><td class="amt">${money(tot("net"))}</td><td class="amt">${money(rows.reduce((s, r) => s + r.erSs + r.erMed + r.futa + r.suta, 0))}</td></tr></tfoot></table></div>
      <p class="hint" style="margin:0">Totals from the pay runs dated in ${P.year}, for filling in W-2s and W-3, and checking Forms 941 and 940. Medicare wages (box 5) equal gross pay. Pre-tax deductions aren’t taken off wages here; adjust boxes 1, 3 and 5 if you have any.</p>`
      : `<p class="hint">No pay runs dated in ${P.year}.</p>`}</section>`;
}
function renderPayroll(){
  const P = payState();
  const body = P.tab === "org" ? orgHtml() : P.tab === "emps" ? payEmpsHtml(P) : P.tab === "runs" ? payRunsHtml(P) : P.tab === "year" ? payYearHtml(P) : payRunHtml(P);
  return `<div class="stack">${payTabs(P)}${P.msg ? `<p class="msg ok" style="margin:0">${esc(P.msg)}</p>` : ""}${body}</div>`;
}
function payInput(t, typing){
  const P = payState();
  if (t.dataset.pe && P.form){
    const F = P.form, k = t.dataset.pe; F[k] = t.type === "checkbox" ? t.checked : t.value;
    if (typing){ const m = $("#emp-msg"), b = $("#emp-save"), why = empProblem(F); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; return; }
    render(); return;
  }
  if (typing) return;
  if (t.dataset.prr && P.run){ const r = P.run.rows[t.dataset.id]; if (!r) return; r[t.dataset.prr] = t.type === "checkbox" ? t.checked : t.value; P.run.msg = ""; render(); return; }
  if (t.dataset.prh && P.run){ P.run[t.dataset.prh] = t.value; P.run.msg = ""; render(); return; }
  if (t.dataset.pl && P.liab){ P.liab[t.dataset.pl] = t.value; P.liab.msg = ""; if (t.dataset.pl !== "memo" && t.dataset.pl !== "amt") render(); return; }
  if (t.hasAttribute("data-pyy")){ P.year = +t.value; render(); return; }
  if (t.dataset.ps){
    const S = paySet(), k = t.dataset.ps, v = t.value.trim();
    if (k === "suta"){ const n = Number(v || 0); if (isNaN(n) || n < 0 || n > 20){ P.msg = ""; setStatus("SUTA must be a percentage from 0 to 20", true); render(); return; } if (n) S.suta = n; else delete S.suta; }
    else if (k === "sutaBase"){ const n = parseAmt(v); if (v && !isNaN(n) && n > 0) S.sutaBase = n; else delete S.sutaBase; }
    else if (k === "ssBase"){ const n = parseAmt(v); if (!isNaN(n) && n > 0){ S.ssBase = {...(S.ssBase || {}), [TODAY.slice(0, 4)]:n}; } }
    else { if (v) S[k] = v; else delete S[k]; }
    persist(); render();
  }
}
