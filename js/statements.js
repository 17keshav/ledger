"use strict";
/* ---------- Statements ---------- */
const EARLY = "0000-01-01";
// Report columns: one column normally, or one per location or department plus a total when comparing.
let RC = {cols:[{label:"USD", single:true}], n:1, base:0};
// Fiscal month arithmetic used to line up comparison periods.
function monthAt(iso){ const fy = fiscalYearOf(iso), i = Math.max(0, fy.months.findIndex(m => iso >= m.start && iso <= m.end)); return {fy, i, m:fy.months[i]}; }
function monthMove(at, k){
  let fy = at.fy, i = at.i + k;
  while (i < 0){ fy = fiscalYearOf(addDays(fy.start, -1)); i += 12; }
  while (i > 11){ fy = fiscalYearOf(fy.nextStart); i -= 12; }
  return fy.months[i];
}
function shiftDate(iso, k){
  const a = monthAt(iso), t = monthMove(a, k);
  if (iso === a.m.start) return t.start;
  if (iso === a.m.end) return t.end;
  const d = addDays(t.start, daysBetween(a.m.start, iso));
  return d > t.end ? t.end : d;
}
function monthSpan(r){ const a = monthAt(r.from); let n = 1; while (n < 240 && monthMove(a, n - 1).end < r.to) n++; return n; }
function rangeLabel(r, asOf){
  if (asOf) return `As of ${fmtDate(r.to, true)}`;
  const fy = fiscalYearOf(r.from), a = monthAt(r.from), b = monthAt(r.to), retail = cal().type === "retail";
  if (r.from === fy.start && r.to === fy.end) return fy.label;
  if (r.from === a.m.start && r.to === b.m.end){
    if (a.m === b.m) return retail ? `${a.m.label}, ${a.fy.label}` : a.m.label;
    if (a.fy === b.fy && retail) return `Periods ${a.m.n} to ${b.m.n}, ${a.fy.label}`;
  }
  if (r.from === a.m.start && a.m === b.m) return `${retail ? `${a.m.label}, ${a.fy.label}` : a.m.label} to ${fmtDate(r.to)}`;
  if (r.from === fy.start && r.to <= fy.end) return `${fy.label} to ${fmtDate(r.to, true)}`;
  return `${fmtDate(r.from, true)} to ${fmtDate(r.to, true)}`;
}
const PCMP = {prev:"Previous period", ly:"Same period last year", ytd:"Year to date vs last year", fy:"Full fiscal year vs last year", trend:"Trend"};
const PCMP_TEXT = {prev:"the previous period", ly:"the same period last year", ytd:"last year to date", fy:"the previous fiscal year", trend:"earlier periods"};
function periodCols(asOf){
  let base = asOf ? {from:monthAt(ui.to).m.start, to:ui.to} : {from:ui.from, to:ui.to};
  // Year to date and full year use the fiscal year that contains the To date, whatever range is selected.
  const fyTo = fiscalYearOf(ui.to);
  if ((ui.pcmp || "ly") === "ytd") base = {from:fyTo.start, to:ui.to};
  if ((ui.pcmp || "ly") === "fy") base = {from:fyTo.start, to:fyTo.end};
  const span = monthSpan(base), mode = ui.pcmp || "ly";
  const mk = k => { const r = k ? {from:shiftDate(base.from, k), to:shiftDate(base.to, k)} : base; return {...r, label:rangeLabel(r, asOf), period:true}; };
  if (mode === "trend"){
    const n = Math.min(12, Math.max(2, +ui.pn || 3)), cols = [];
    for (let i = n - 1; i >= 0; i--) cols.push(mk(-span * i));
    return {cols, base:cols.length - 1};
  }
  const cols = [mk(0), mk(mode === "prev" ? -span : -12)];
  if (ui.pvar !== false) cols.push({label:"Change", vary:true, a:0, b:1}, {label:"Change %", pct:true, a:0, b:1});
  return {cols, base:0};
}
function reportCols(noElim){
  const total = {label:"Total", total:true};
  if (ui.cmp === "loc") return [...[...books.locations].sort(byCodeStr).map(x => ({label:dimLabel(x), loc:x.id})),
    ...(!noElim && books.accounts.some(a => a.ic) ? [{label:"Intercompany eliminations", elim:true}] : []), {label:"Consolidated", total:true}];
  if (ui.cmp === "dept") return [...[...books.departments].sort(byCodeStr).map(x => ({label:dimLabel(x), dept:x.id})), total];
  return [{label:"USD", single:true}];
}
// The dimension laid out in columns, if any: comparing by location or department, or a budget comparison split by one.
const colsBy = () => ui.cmp === "loc" || ui.cmp === "dept" ? ui.cmp : ui.cmp === "bud" && (ui.budBy === "loc" || ui.budBy === "dept") && books && budgets().length ? ui.budBy : "";
const colFilter = c => l => (c.loc ? l.loc === c.loc : (colsBy() === "loc" || !ui.loc || l.loc === ui.loc))
                          && (c.dept ? l.dept === c.dept : (colsBy() === "dept" || !ui.dept || l.dept === ui.dept));
// Budget comparison columns. Total: Actual, Budget, Variance, Variance %, Full-year budget, Remaining.
// Split by department or location: an Actual, Budget and Variance group for each one, then the same for the total.
function budCols(){
  const bd = cols0Bud(budForReport()), by = colsBy();
  if (!by) return {cols:[{label:"Actual"}, {label:"Budget", bud:bd}, {label:"Variance", vary:true, fav:true, a:0, b:1}, {label:"Variance %", pct:true, fav:true, a:0, b:1},
    {label:"Full-year budget", bud:bd, full:true}, {label:"Remaining", vary:true, rem:true, a:4, b:0}], base:0};
  const list = [...(by === "loc" ? books.locations : books.departments)].sort(byCodeStr), cols = [];
  const group = (g, dim, total) => { const i = cols.length;
    cols.push({label:"Actual", group:g, total, ...dim}, {label:"Budget", group:g, total, bud:bd, ...dim}, {label:"Variance", group:g, total, vary:true, fav:true, a:i, b:i + 1}); };
  for (const x of list) group(dimLabel(x), {[by]:x.id}, false);
  group("Total", {}, true);
  return {cols, base:cols.length - 3};
}
// The budget compared, or an empty one when there are none yet.
const cols0Bud = bd => bd || {lines:[], fy:fiscalYearOf(ui.to).start};
function startReport(noElim, asOf){
  ui.drills = [];
  let cols, base;
  if (ui.cmp === "per"){ ({cols, base} = periodCols(asOf)); }
  else if (ui.cmp === "bud"){ ({cols, base} = budCols()); }
  else { cols = reportCols(noElim); base = cols.length - 1; }
  // Columns the reader added (report-columns.js) go after the others.
  const more = rcolStCols(asOf); if (more.length){ if (cols.length === 1 && cols[0].single) cols[0].label = asOf ? `As of ${fmtDate(ui.to, true)}` : "Selected period"; cols = [...cols, ...more]; }
  for (const c of cols) if (!c.period && !c.vary && !c.pct){ c.from = ui.from; c.to = ui.to; }
  RC = {cols, n:cols.length, base, summary:false};
  return RC;
}
// A column covering every location is consolidated: intercompany balances cancel out, so they're eliminated.
const consolidated = c => !c.loc && !c.elim && (colsBy() === "loc" || !ui.loc);
// predFor(c) gives the date test for column c. Change columns are the difference of two columns, which works
// because every statement line is a sum of account balances; percentage columns are worked out when shown.
function colSums(predFor){
  const ic = books.accounts.filter(a => a.ic).map(a => a.id);
  const out = RC.cols.map(c => {
    if (c.vary || c.pct) return {};
    if (c.bud){ const fy = fiscalYearOf(c.bud.fy); return budSums(c.bud, c.full ? fy.start : c.from, c.full ? fy.end : c.to, c).sums; }
    const pred = predFor(c);
    if (c.elim){ const g = sums(pred, false, colFilter({})), m = {}; for (const id of ic) if (g[id]) m[id] = -g[id]; return m; }
    const m = sums(pred, false, colFilter(c));
    if (consolidated(c)) for (const id of ic) delete m[id];
    return m;
  });
  RC.cols.forEach((c, i) => { if (c.vary){ const A = out[c.a], B = out[c.b], m = {}; for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) m[k] = (A[k] || 0) - (B[k] || 0); out[i] = m; } });
  return out;
}
const zero = () => Array(RC.n).fill(0);
const vadd = (a, b) => a.map((x, i) => x + b[i]);
const vsub = (a, b) => a.map((x, i) => x - b[i]);
const vmul = (a, f) => a.map(x => x * f);
// Reports show every account, even with nothing in it, unless "Non-zero lines only" is ticked (ui.nzOnly).
const nz = v => v.some(x => x);
function drill(ids, from, to, label, c){ ui.drills.push({ids:[...new Set(ids)], from, to, label, col: c && !c.single ? {loc:c.loc || "", dept:c.dept || ""} : null}); return ui.drills.length - 1; }
function icNote(T){
  const ic = books.accounts.filter(a => a.ic); if (!ic.length) return "";
  const g = sums(d => d <= T, false, colFilter({}));
  const rec = ic.filter(a => a.ic === "rec").reduce((x, a) => x + nat(a, g[a.id] || 0), 0), pay = ic.filter(a => a.ic === "pay").reduce((x, a) => x + nat(a, g[a.id] || 0), 0);
  if (rec !== pay) return `<div class="st-foot bad"><span class="dot"></span>Intercompany receivables (${NF.format(rec/100)}) and payables (${NF.format(pay/100)}) don’t match, so they can’t be fully eliminated. Check the intercompany lines in the General ledger.</div>`;
  if (!rec || !RC.cols.some(consolidated)) return "";
  return `<div class="st-foot"><span class="dot"></span>Intercompany balances of ${NF.format(rec/100)} are eliminated in the ${RC.n > 1 ? "consolidated column" : "consolidated view"}. ${ui.cmp === "loc" ? "" : "Filter to a location, or compare by location, to see them."}</div>`;
}
const at = (v, c) => typeof v === "function" ? v(c) : v;
const dk = (idl, from, to, label) => CASH_BASIS ? RC.cols.map(() => null) : RC.cols.map(c => c.vary || c.pct || c.bud ? null : drill(idl, at(from, c), at(to, c), c.single ? label : `${label}, ${c.label}`, c));
const num = (v, k, dash=true) => v && k != null ? `<button class="num" data-act="drill" data-k="${k}" title="Show the ledger activity behind this amount">${money(v, dash)}</button>` : money(v, dash);
function pctCell(vals, c, f = 1){
  const a = vals[c.a], b = vals[c.b];
  if (!b) return a ? "n/a" : "–";
  const p = f * (a - b) / Math.abs(b) * 100, t = `${Math.abs(p) >= 1000 ? Math.round(p).toLocaleString() : p.toFixed(1)}%`;
  return p < 0 ? `<span class="neg">${t}</span>` : t;
}
// Budget variance is shown as favorable or unfavorable: on cost rows (RC.flip) a positive difference means overspending, so it flips.
// Remaining below zero on income and profit rows means results already beat the full-year budget, so it isn't shown in red there.
const cells = (vals, ks, dash=true) => vals.map((v, i) => { const c = RC.cols[i], f = c.fav && RC.flip ? -1 : 1; return `<td class="amt${c.vary || c.pct ? " var" : ""}">${c.pct ? pctCell(vals, c, f) : c.rem && !RC.flip ? num(f * v, null, dash).replace(` class="neg"`, "") : num(f * v, ks ? ks[i] : null, dash)}</td>`; }).join("");
const span = () => RC.n + 1;
const R = {
  sec: t => `<tr class="sec"><td colspan="${span()}">${esc(t)}</td></tr>`,
  grp: t => `<tr class="grp"><td colspan="${span()}">${esc(t)}</td></tr>`,
  hdr: (t, d = 0) => `<tr class="hdr"><td colspan="${span()}"${d ? ` style="padding-left:${1.4 + 1.2 * d}em !important"` : ""}>${esc(t)}</td></tr>`,
  line: (t, vals, ks, child, d = 0) => { const k = ks ? (ks[RC.base] ?? ks.find(x => x != null)) : null;
    return `<tr class="line${child ? " child" : ""}"><td${child && d > 1 ? ` style="padding-left:${2.6 + 1.2 * (d - 1)}em"` : ""}>${k != null ? `<button class="acct" data-act="drill" data-k="${k}">${esc(t)}</button>` : esc(t)}</td>${cells(vals, ks)}</tr>`; },
  empty: t => `<tr class="line empty"><td colspan="${span()}">${esc(t || "No activity")}</td></tr>`,
  sub: (t, vals, ks, inner, d = 0) => `<tr class="sub${inner ? " inner" : ""}"><td${inner && d ? ` style="padding-left:${1.4 + 1.2 * d}em"` : ""}>${esc(t)}</td>${cells(vals, ks, false)}</tr>`,
  key: (t, vals, note, ks) => `<tr class="key"><td>${esc(t)}${note && RC.n === 1 ? `<span class="note">${esc(note)}</span>` : ""}</td>${cells(vals, ks, false)}</tr>`,
  total: (t, vals, ks) => `<tr class="total"><td>${esc(t)}</td>${cells(vals, ks, false)}</tr>`,
};
const byCode = (x, y) => x.code.localeCompare(y.code, undefined, {numeric:true});
// Intercompany accounts always show on the balance sheet; in a single consolidated view they're labeled as eliminated.
const rowLabel = a => acctLabel(a) + (a.ic && RC.n === 1 && consolidated(RC.cols[0]) ? " (eliminated on consolidation)" : "");
// Accounts grouped under their header accounts, with a subtotal for each header. Headers nest: each level gets its own heading
// and subtotal, indented one step further. The summary view shows each top-level header as one line.
function tree(items, from, to, flip=1){
  const nodes = new Map(), top = [];
  const nodeOf = h => nodes.get(h.id) || (nodes.set(h.id, {h, kids:[]}), nodes.get(h.id));
  for (const it of items){
    const chain = []; for (const h of acctAncestors(it.a)){ if (secOf(h.cat) !== secOf(it.a.cat)) break; chain.push(h); }
    if (!chain.length){ top.push(it); continue; }
    nodeOf(chain[0]).kids.push(it);
    for (let i = 0; i < chain.length; i++){ const n = nodeOf(chain[i]); if (n.placed) break; n.placed = true; if (i + 1 < chain.length) nodeOf(chain[i + 1]).kids.push(n); else top.push(n); }
  }
  const key = x => x.h || x.a, leaves = n => n.h ? n.kids.flatMap(leaves) : [n];
  const sumOf = n => n.h ? n.kids.reduce((x, k) => vadd(x, sumOf(k)), zero()) : n.v;
  const draw = (n, d) => {
    if (!n.h) return R.line(rowLabel(n.a), vmul(n.v, flip), dk([n.a.id], from, to, acctLabel(n.a)), d > 0, d);
    n.kids.sort((x, y) => byCode(key(x), key(y)));
    const sum = sumOf(n), ids = leaves(n).map(k => k.a.id);
    if (RC.summary) return R.line(acctLabel(n.h), vmul(sum, flip), dk(ids, from, to, acctLabel(n.h)));
    return R.hdr(acctLabel(n.h), d) + n.kids.map(k => draw(k, d + 1)).join("") + R.sub(`Total ${n.h.name}`, vmul(sum, flip), dk(ids, from, to, n.h.name), true, d);
  };
  top.sort((x, y) => byCode(key(x), key(y)));
  return top.map(t => draw(t, 0)).join("");
}
// When a section holds custom categories, each category gets its own group and subtotal.
function catTree(items, from, to, flip=1){
  if (!items.some(x => CATS[x.a.cat].custom)) return tree(items, from, to, flip);
  const by = new Map();
  for (const x of items){ if (!by.has(x.a.cat)) by.set(x.a.cat, []); by.get(x.a.cat).push(x); }
  return Object.keys(CATS).filter(k => by.has(k)).map(k => {
    const list = by.get(k), sum = list.reduce((t, x) => vadd(t, x.v), zero());
    return R.grp(CATS[k].label) + tree(list, from, to, flip) + R.sub(`Total ${CATS[k].label.toLowerCase()}`, vmul(sum, flip), dk(list.map(x => x.a.id), from, to, CATS[k].label), true);
  }).join("");
}
function filterNote(){
  const parts = [colsBy() !== "loc" && ui.loc && locById(ui.loc) ? dimLabel(locById(ui.loc)) : "", colsBy() !== "dept" && ui.dept && deptById(ui.dept) ? dimLabel(deptById(ui.dept)) : ""].filter(Boolean);
  return parts.length ? `${parts.join(", ")} only` : "";
}
function sheet(title, per, body, foot=""){
  const none = books.entries.length ? "" :
    `<p class="hint" style="text-align:center;margin:-10px 0 18px">No entries yet. <button class="linkish" data-act="j-open">Add your first journal entry</button> to fill this statement.</p>`;
  const fn = filterNote(), cmp = ui.cmp === "loc" ? "Compared by location" : ui.cmp === "dept" ? "Compared by department" : ui.cmp === "per" ? `Compared with ${PCMP_TEXT[ui.pcmp || "ly"]}` : ui.cmp === "bud" && budForReport() ? `Compared with the ${budForReport().fc ? "forecast" : "budget"} ${esc(budForReport().name)}${colsBy() === "dept" ? ", by department" : colsBy() === "loc" ? ", by location" : ""}` : "";
  const head = RC.cols.map(c => `<td class="amt${c.total ? " tcol" : ""}">${esc(c.label)}</td>`).join("");
  // Grouped columns (a budget comparison split by department or location) get a heading row naming each group.
  const groups = []; for (const c of RC.cols){ const g = groups[groups.length - 1]; if (g && g.name === c.group) g.n++; else groups.push({name:c.group, n:1, total:c.total}); }
  const groupRow = RC.cols.some(c => c.group) ? `<tr class="colgroup"><td></td>${groups.map(g => `<td class="amt${g.total ? " tcol" : ""}" colspan="${g.n}">${esc(g.name || "")}</td>`).join("")}</tr>` : "";
  if (CASH_BASIS){ per += "<br>Cash basis"; foot = foot.replace(drillHint, "") + cbNote(); }
  return `<article class="sheet${RC.n > 1 ? " wide" : ""}"><header class="st-head"><div class="co">${esc(books.company)}</div><h2>${title}</h2><div class="per">${per}${cmp ? `<br>${cmp}${RC.n > 1 ? ", in USD" : ""}` : ""}${fn ? `<br>${esc(fn)}` : ""}</div></header>${none}
    <div class="st-wrap"><table class="st${RC.n > 1 ? " multi" : ""}" style="--cols:${RC.n}"><tbody>${groupRow}<tr class="colhead"><td></td>${head}</tr>${body}</tbody></table></div>${foot}</article>`;
}
const pct = (n, d) => d[RC.base] ? `${(n[RC.base]/d[RC.base]*100).toFixed(1)}% of revenue` : "";
const periodText = () => `For the period ${fmtDate(ui.from)} to ${fmtDate(ui.to)}`;
const ids = l => l.map(x => x.a.id);
const plIds = () => postable().filter(a => CATS[a.cat].pl).map(a => a.id);
const drillHint = `<div class="st-foot"><span class="dot"></span>Select any account or amount to see the ledger activity behind it.</div>`;

function renderPL(){
  startReport(true);
  RC.summary = ui.plView === "summary";
  if (ui.from > ui.to) return sheet("Profit and loss statement", periodText(), R.empty("The start date is after the end date. Pick an earlier start date."));
  const F = c => c.from, T = c => c.to, S = colSums(c => d => d >= c.from && d <= c.to);
  const grp = k => postable().filter(a => CATS[a.cat].pl === k).map(a => ({a, v:S.map(s => nat(a, s[a.id] || 0))})).filter(x => !ui.nzOnly || nz(x.v));
  const Tt = l => l.reduce((x, y) => vadd(x, y.v), zero());
  const rev = grp("rev"), cogs = grp("cogs"), opex = grp("opex"), oinc = grp("oinc"), oexp = grp("oexp");
  const Rv = Tt(rev), C = Tt(cogs), O = Tt(opex), OI = Tt(oinc), OE = Tt(oexp);
  const gp = vsub(Rv, C), op = vsub(gp, O), ni = vsub(vadd(op, OI), OE);
  const body = l => l.length ? catTree(l, F, T) : R.empty();
  // Cost sections are drawn with RC.flip on, so a budget variance there reads as favorable or unfavorable.
  const cost = fn => { RC.flip = true; try { return fn(); } finally { RC.flip = false; } };
  let b = R.sec("Revenue") + body(rev) + R.sub("Total revenue", Rv, dk(ids(rev), F, T, "Revenue"));
  b += cost(() => R.sec("Cost of sales") + body(cogs) + R.sub("Total cost of sales", C, dk(ids(cogs), F, T, "Cost of sales")));
  b += R.key("Gross profit", gp, pct(gp, Rv), dk(ids(rev).concat(ids(cogs)), F, T, "Gross profit"));
  b += cost(() => R.sec("Operating expenses") + body(opex) + R.sub("Total operating expenses", O, dk(ids(opex), F, T, "Operating expenses")));
  b += R.key("Operating income", op, pct(op, Rv), dk(ids(rev).concat(ids(cogs), ids(opex)), F, T, "Operating income"));
  if (oinc.length || oexp.length){
    b += R.sec("Other income and expenses") + (oinc.length ? catTree(oinc, F, T) : "") + (oexp.length ? catTree(oexp, F, T, -1) : "")
       + R.sub("Net other income", vsub(OI, OE), dk(ids(oinc).concat(ids(oexp)), F, T, "Other income and expenses"));
  }
  const last = ni[RC.base];
  b += R.total(last >= 0 ? "Net income" : "Net loss", ni, dk(plIds(), F, T, "Net income"));
  // EBITDA: net income with interest, taxes, depreciation and amortization added back
  const role = r => postable().filter(a => CATS[a.cat].pl && a.ebitda === r), back = l => S.map(s => l.reduce((x, a) => x + (s[a.id] || 0), 0));
  const iA = role("int"), tA = role("tax"), dA = role("da"), I = back(iA), Tx = back(tA), DA = back(dA), EB = vadd(vadd(vadd(ni, I), Tx), DA);
  const addIds = new Set(ids(iA.concat(tA, dA).map(a => ({a})))), ebIds = plIds().filter(id => !addIds.has(id));
  b += R.sec("EBITDA") + R.line(last >= 0 ? "Net income" : "Net loss", ni, dk(plIds(), F, T, "Net income"))
     + R.line("Add back interest, net", I, iA.length ? dk(ids(iA.map(a => ({a}))), F, T, "Interest") : null, true)
     + R.line("Add back taxes", Tx, tA.length ? dk(ids(tA.map(a => ({a}))), F, T, "Taxes") : null, true)
     + R.line("Add back depreciation and amortization", DA, dA.length ? dk(ids(dA.map(a => ({a}))), F, T, "Depreciation and amortization") : null, true)
     + R.key("EBITDA", EB, pct(EB, Rv), dk(ebIds, F, T, "EBITDA"));
  if (!iA.length && !tA.length && !dA.length) b += `<tr class="line empty"><td colspan="${span()}">No accounts are marked as interest, taxes or depreciation yet. Mark them in the Tracking column on the Accounts tab.</td></tr>`;
  const budFoot = ui.cmp === "bud" ? (budForReport() ? budNote(budForReport()) : `<div class="st-foot"><span class="dot"></span>There are no budgets yet. Create one under Budgets.</div>`) : "";
  return sheet("Profit and loss statement", periodText() + (RC.summary ? "<br>Summary: accounts are rolled up into their header accounts" : ""), b, RC.summary ? `<div class="st-foot"><span class="dot"></span>Select a line to see the accounts and activity behind it, or switch to Detail to list every account.</div>` : drillHint) + budFoot;
}
function renderBS(){
  startReport(false, true);
  const T = c => c.to, fy = fiscalYearOf(ui.to), ys = c => fiscalYearOf(c.to).start;
  const S = colSums(c => d => d <= c.to);
  const prior = colSums(c => { const y = ys(c); return d => d < y; }).map(netIncome), cur = colSums(c => { const y = ys(c); return d => d >= y && d <= c.to; }).map(netIncome);
  const grp = k => postable().filter(a => CATS[a.cat].bs === k).map(a => ({a, v:S.map(s => nat(a, s[a.id] || 0))})).filter(x => !ui.nzOnly || nz(x.v) || x.a.ic);
  const Tt = l => l.reduce((x, y) => vadd(x, y.v), zero());
  const body = l => l.length ? catTree(l, EARLY, T) : R.empty("None");
  const ca = grp("ca"), nca = grp("nca"), cl = grp("cl"), ncl = grp("ncl"), eq = grp("eq"), pl = plIds();
  const CA = Tt(ca), NCA = Tt(nca), CL = Tt(cl), NCL = Tt(ncl), EQ = vadd(vadd(Tt(eq), prior), cur), TA = vadd(CA, NCA), TL = vadd(CL, NCL), TLE = vadd(TL, EQ);
  const D = (l, label) => dk(l, EARLY, T, label);
  let b = R.sec("Assets")
    + R.grp("Current assets") + body(ca) + R.sub("Total current assets", CA, D(ids(ca), "Current assets"))
    + R.grp("Non-current assets") + body(nca) + R.sub("Total non-current assets", NCA, D(ids(nca), "Non-current assets"))
    + R.key("Total assets", TA, "", D(ids(ca).concat(ids(nca)), "Total assets"))
    + R.sec("Liabilities")
    + R.grp("Current liabilities") + body(cl) + R.sub("Total current liabilities", CL, D(ids(cl), "Current liabilities"))
    + R.grp("Long-term liabilities") + body(ncl) + R.sub("Total long-term liabilities", NCL, D(ids(ncl), "Long-term liabilities"))
    + R.key("Total liabilities", TL, "", D(ids(cl).concat(ids(ncl)), "Total liabilities"))
    + R.sec("Equity") + (eq.length ? catTree(eq, EARLY, T) : "")
    + R.line("Retained earnings, prior years", prior, dk(pl, EARLY, c => addDays(ys(c), -1), "Retained earnings, prior years"))
    + R.line(ui.cmp === "per" ? "Net income, fiscal year to date" : `Net income, ${fy.label} to date`, cur, dk(pl, ys, T, "Net income, fiscal year to date"))
    + R.key("Total equity", EQ, "", D(ids(eq).concat(pl), "Total equity"))
    + R.total("Total liabilities and equity", TLE, D(ids(cl).concat(ids(ncl), ids(eq), pl), "Total liabilities and equity"));
  const L = RC.base, ok = TA[L] === TLE[L], allOk = TA.every((v, i) => v === TLE[i]);
  const foot = !ok
    ? `<div class="st-foot bad"><span class="dot"></span>Out of balance by ${NF.format(Math.abs(TA[L] - TLE[L])/100)}.${filterNote() ? " Entries that move amounts between locations or departments without intercompany lines can unbalance a filtered view." : " Check for an entry that doesn’t balance."}</div>`
    : allOk ? `<div class="st-foot"><span class="dot"></span>Balanced: total assets equal total liabilities and equity${RC.n > 1 ? " in every column" : ""}. Select any amount to see the activity behind it.</div>`
    : `<div class="st-foot"><span class="dot"></span>The total balances. Some ${ui.cmp === "loc" ? "locations" : "departments"} don’t balance on their own because some entries move amounts between them without intercompany lines.</div>`;
  return sheet("Balance sheet", `As of ${fmtDate(ui.to)}, in ${fy.label}`, b, foot + icNote(ui.to));
}
// Trial balance: every account's balance as of a date, in a debit and a credit column. Balance sheet accounts show their
// balance to date and income and expense accounts the fiscal year to date; earlier years' results show as one retained
// earnings line, as on the balance sheet. Total debits equal total credits.
function renderTB(){
  const to = ui.to, fy = fiscalYearOf(to), pl = plIds();
  RC = {cols:[{label:"Debit", single:true}, {label:"Credit", single:true}], n:2, base:0, summary:false};
  ui.drills = [];
  const all = sums(d => d <= to), yr = sums(d => d >= fy.start && d <= to), prior = sums(d => d < fy.start);
  let body = "", D = 0, C = 0, reDone = false;
  const row = (label, raw, k) => { const d = raw > 0 ? raw : 0, c = raw < 0 ? -raw : 0; D += d; C += c; return R.line(label, [d, c], [k, k]); };
  const pr = pl.reduce((t, id) => t + (prior[id] || 0), 0);
  const reRow = () => { reDone = true; return pr ? row("Retained earnings, prior years", pr, drill(pl, EARLY, addDays(fy.start, -1), "Retained earnings, prior years", null)) : ""; };
  for (const a of postable()){
    // With every location shown, intercompany balances cancel out, as on the consolidated balance sheet.
    if (a.ic && !ui.loc) continue;
    const isPl = !!CATS[a.cat].pl;
    if (isPl && !reDone) body += reRow();
    const raw = isPl ? (yr[a.id] || 0) : (all[a.id] || 0);
    if (raw || !ui.nzOnly) body += row(acctLabel(a), raw, drill([a.id], isPl ? fy.start : EARLY, to, acctLabel(a), null));
  }
  if (!reDone) body += reRow();
  if (!body) body = R.empty("No balances as of this date");
  body += R.total("Total", [D, C], null);
  const foot = D === C
    ? `<div class="st-foot"><span class="dot"></span>Balanced: total debits equal total credits. Income and expense accounts show ${fy.label} to date. Select any account or amount to see the activity behind it.</div>`
    : `<div class="st-foot bad"><span class="dot"></span>Out of balance by ${NF.format(Math.abs(D - C)/100)}.${filterNote() ? " Entries that move amounts between locations or departments without intercompany lines can unbalance a filtered view." : " Check for an entry that doesn’t balance."}</div>`;
  return sheet("Trial balance", `As of ${fmtDate(to)}, in ${fy.label}`, body, foot + (ui.loc ? "" : icNote(to)));
}
function cfLabel(a, eff){
  const c = CATS[a.cat], n = lcFirst(a.name);
  if (baseCat(a.cat) === "asset-dep") return `Depreciation, non-cash (${n})`;
  if (c.cf === "op") return c.t === "asset" ? `${eff < 0 ? "Increase" : "Decrease"} in ${n}` : `${eff > 0 ? "Increase" : "Decrease"} in ${n}`;
  if (c.cf === "inv") return `${eff < 0 ? "Purchase of" : "Proceeds from sale of"} ${n}`;
  if (c.t === "liability") return `${eff > 0 ? "Proceeds from" : "Repayment of"} ${n}`;
  return a.name;
}
function renderCF(){
  startReport();
  if (ui.from > ui.to) return sheet("Cash flow statement", periodText(), R.empty("The start date is after the end date. Pick an earlier start date."));
  const F = c => c.from, T = c => c.to, before = colSums(c => d => d < c.from), end = colSums(c => d => d <= c.to), L = RC.base;
  const ni = colSums(c => d => d >= c.from && d <= c.to).map(netIncome), pl = plIds();
  const sect = {op:[], inv:[], fin:[]}, cash = [];
  let open = zero(), close = zero();
  for (const a of postable()){
    const c = CATS[a.cat];
    if (!c.cf) continue;
    if (c.cf === "cash"){ open = vadd(open, before.map(s => s[a.id] || 0)); close = vadd(close, end.map(s => s[a.id] || 0)); cash.push(a.id); continue; }
    const eff = RC.cols.map((_, i) => -((end[i][a.id] || 0) - (before[i][a.id] || 0)));
    if (!ui.nzOnly || nz(eff)) sect[c.cf].push({a, v:eff, label:cfLabel(a, eff[L] || eff.find(x => x) || 0)});
  }
  sect.op.sort((x, y) => (baseCat(y.a.cat) === "asset-dep") - (baseCat(x.a.cat) === "asset-dep"));
  const Tt = l => l.reduce((x, y) => vadd(x, y.v), zero());
  const OP = vadd(ni, Tt(sect.op)), INV = Tt(sect.inv), FIN = Tt(sect.fin), NET = vadd(vadd(OP, INV), FIN), END = vadd(open, NET);
  const lines = l => l.map(x => R.line(`${x.a.code} ${x.label}`, x.v, dk([x.a.id], F, T, `${x.a.code} ${x.label}`))).join("");
  let b = R.sec("Operating activities") + R.line(ni[L] >= 0 ? "Net income" : "Net loss", ni, dk(pl, F, T, "Net income"))
    + (sect.op.length ? R.grp("Adjustments and working capital changes") + lines(sect.op) : "")
    + R.sub("Net cash from operating activities", OP, dk(pl.concat(ids(sect.op)), F, T, "Operating activities"))
    + R.sec("Investing activities") + (sect.inv.length ? lines(sect.inv) : R.empty())
    + R.sub("Net cash from investing activities", INV, dk(ids(sect.inv), F, T, "Investing activities"))
    + R.sec("Financing activities") + (sect.fin.length ? lines(sect.fin) : R.empty())
    + R.sub("Net cash from financing activities", FIN, dk(ids(sect.fin), F, T, "Financing activities"))
    + R.key("Net change in cash", NET, "", dk(cash, F, T, "Net change in cash"))
    + R.line("Cash at beginning of period", open, dk(cash, EARLY, c => addDays(c.from, -1), "Cash at beginning of period"))
    + R.total("Cash at end of period", END, dk(cash, EARLY, T, "Cash at end of period"));
  const ok = END[L] === close[L], allOk = END.every((v, i) => v === close[i]);
  const foot = !ok
    ? `<div class="st-foot bad"><span class="dot"></span>Doesn’t tie to cash accounts (difference ${NF.format(Math.abs(END[L] - close[L])/100)}).</div>`
    : allOk ? `<div class="st-foot"><span class="dot"></span>Ties to the closing balance of your cash and bank accounts${RC.n > 1 ? " in every column" : ""}. Select any amount to see the activity behind it.</div>`
    : `<div class="st-foot"><span class="dot"></span>The total ties to your cash accounts. Some ${ui.cmp === "loc" ? "locations" : "departments"} don’t tie on their own because entries move amounts between them.</div>`;
  return sheet("Cash flow statement", periodText(), b, foot);
}

