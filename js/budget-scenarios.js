"use strict";
/* ---------- Budget scenarios and reforecasts (Reports, Analysis, view "budget-scenarios") ----------
   Every budget of a fiscal year is a scenario (books.budgets already holds several per year). This page sets them side by side
   for the whole company: actual results for the periods of the year that have ended, and for each budget its full-year amount and
   a reforecast = actual for the ended periods + that budget for the periods still to come, with the change from the budget.
   Amounts follow the budget convention: income and expenses both positive; net income = revenue - cost of sales - operating
   expenses + other income - other expenses (budSign). Copy as scenario makes a new budget from one, with income and costs
   changed by a percentage (bsCopy). */
const bsState = () => (ui.x ||= {}).bs || (ui.x.bs = {fy:"", form:null, msg:"", bad:false});
function bsYears(){ const ys = [...new Set(budgets().map(b => b.fy))].sort().reverse(); return ys; }
// Periods of the fiscal year that have ended by today.
function bsEnded(fy){ return fy.months.filter(m => m.end < TODAY).length; }
// Actual P&L amounts by account (natural side) for periods [0, k) of the year.
function bsActual(fy, k){
  const out = {}; if (!k) return out;
  const from = fy.months[0].start, to = fy.months[k - 1].end;
  for (const e of books.entries){ if (e.date < from || e.date > to) continue;
    for (const l of e.lines){ const a = acctById(l.a); if (!a || !CATS[a.cat] || !CATS[a.cat].pl) continue; const t = CATS[a.cat].t; out[a.id] = (out[a.id] || 0) + (t === "income" ? l.c - l.d : l.d - l.c); } }
  return out;
}
// A budget's amounts by account for periods [from, to).
function bsBudget(bud, from = 0, to = 12){
  const out = {};
  for (const l of bud.lines){ const a = acctById(l.a); if (!a || !CATS[a.cat] || !CATS[a.cat].pl) continue; let v = 0; for (let i = from; i < to; i++) v += l.m[i] || 0; if (v) out[a.id] = (out[a.id] || 0) + v; }
  return out;
}
function bsData(fyStart){
  rfSyncAll();
  const fy = fiscalYearOf(fyStart), n = fy.months.length, k = bsEnded(fy), act = bsActual(fy, k), buds = budgets().filter(b => b.fy === fyStart).sort(byName);
  const cols = buds.map(b => { const full = bsBudget(b, 0, n), rest = bsBudget(b, k, n), ref = {}; for (const id of new Set([...Object.keys(act), ...Object.keys(rest)])) ref[id] = (act[id] || 0) + (rest[id] || 0); return {b, full, ref}; });
  const ids = new Set([...Object.keys(act), ...cols.flatMap(c => [...Object.keys(c.full), ...Object.keys(c.ref)])]);
  const secs = BUD_SECS.map(([key, label]) => ({key, label, accts:[...ids].map(acctById).filter(a => a && CATS[a.cat].pl === key).sort(byCodeStr)}));
  const sum = (o, list) => list.reduce((t, a) => t + (o[a.id] || 0), 0);
  const ni = o => secs.reduce((t, s) => t + budSign(s.key) * sum(o, s.accts), 0);
  return {fy, k, n, act, cols, secs, sum, ni};
}
function bsCopy(){
  const S = bsState(), f = S.form, src = budById(f.src);
  if (!src){ S.msg = "Choose the budget to copy."; S.bad = true; render(); return; }
  const name = String(f.name).trim(); if (!name){ S.msg = "Name the new scenario, such as Best case."; S.bad = true; render(); return; }
  if (budgets().some(b => b.fy === src.fy && keyOf(b.name) === keyOf(name))){ S.msg = `There’s already a budget called ${name} for that year.`; S.bad = true; render(); return; }
  const inc = +String(f.inc || "0").replace("%", ""), cost = +String(f.cost || "0").replace("%", "");
  if (isNaN(inc) || isNaN(cost) || inc <= -100 || cost <= -100){ S.msg = "Type the changes as percentages, such as 10 or -5."; S.bad = true; render(); return; }
  const b = {id:uid(), name, fy:src.fy, lines:src.lines.map(l => { const a = acctById(l.a), t = a && CATS[a.cat] ? CATS[a.cat].t : "", pct = t === "income" ? inc : cost; return {...l, m:l.m.map(v => Math.round((v || 0) * (1 + pct / 100)))}; })};
  budgets().push(b); S.form = null; S.msg = `Made ${name} from ${src.name}: income ${inc >= 0 ? "+" : ""}${inc}%, costs ${cost >= 0 ? "+" : ""}${cost}%. Change it under Budgets.`; S.bad = false; persist(); render();
}
function renderBudgetScenarios(){
  const S = bsState(), ys = bsYears();
  if (!ys.length) return `<section class="panel">${emptyState("No budgets yet", "Make a budget for the year under Budgets first; each budget for a year is a scenario here.", `<button class="btn primary" data-act="go" data-view="budgets">Budgets</button>`)}</section>`;
  if (!ys.includes(S.fy)) S.fy = ys.find(y => fiscalYearOf(TODAY).start === y) || ys[0];
  const D = bsData(S.fy), f = S.form, m = v => v ? money(v, false) : "–";
  const head = `<tr><th class="l">Account</th><th>Actual, ${D.k ? `${D.k} of ${D.n} periods` : "none ended"}</th>${D.cols.map(c => `<th>${esc(c.b.name)}${c.b.fc ? " (forecast)" : ""}</th><th>Reforecast</th><th>Change</th>`).join("")}</tr>`;
  const row = (label, get, cls = "") => `<tr class="${cls}"><td class="l">${label}</td><td class="amt">${m(get(D.act))}</td>${D.cols.map(c => { const fv = get(c.full), rv = get(c.ref); return `<td class="amt">${m(fv)}</td><td class="amt">${m(rv)}</td><td class="amt">${rv - fv ? money(rv - fv, false) : "–"}</td>`; }).join("")}</tr>`;
  const body = D.secs.filter(s => s.accts.length).map(s => `<tr><td class="l" colspan="${2 + D.cols.length * 3}"><strong>${esc(s.label)}</strong></td></tr>${s.accts.map(a => row(`${esc(a.code)} ${esc(a.name)}`, o => o[a.id] || 0)).join("")}${row(`Total ${esc(s.label.toLowerCase())}`, o => D.sum(o, s.accts), "tot")}`).join("");
  const form = f ? `<section class="panel stack"><h2>Copy as scenario</h2><div class="fields hdr">
      <label><span class="lbl">From${REQ}</span><select data-bs-f="src">${budgets().filter(b => b.fy === S.fy).sort(byName).map(b => `<option value="${b.id}" ${b.id === f.src ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Name${REQ}</span><input data-bs-f="name" value="${esc(f.name)}" placeholder="Best case"></label>
      <label><span class="lbl">Income change %</span><input inputmode="decimal" data-bs-f="inc" value="${esc(f.inc)}" placeholder="10"></label>
      <label><span class="lbl">Costs change %</span><input inputmode="decimal" data-bs-f="cost" value="${esc(f.cost)}" placeholder="-5"></label></div>
      <div class="form-foot"><button class="btn" data-act="bs-cancel">Cancel</button><button class="btn primary" data-act="bs-save">Make scenario</button></div></section>` : "";
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}${form}
    <section class="panel stack"><div class="ent-head"><h2>${esc(D.fy.label)}</h2>
      <select data-bs-fy aria-label="Fiscal year">${ys.map(y => `<option value="${y}" ${y === S.fy ? "selected" : ""}>${esc(fiscalYearOf(y).label)}</option>`).join("")}</select></div>
      <p class="hint" style="margin:0">Each budget for the year is a scenario. Reforecast is the actual results for the periods that have ended plus that budget for the rest of the year; Change is the reforecast less the budget. Whole company, all locations and departments.</p>
      <div class="st-wrap"><table class="ledger"><thead>${head}</thead><tbody>${body}${row("<strong>Net income</strong>", D.ni, "tot")}</tbody></table></div></section></div>`;
}
VIEWS["budget-scenarios"] = "Budget scenarios";
REPORT_DESC["budget-scenarios"] = "Every budget for a year side by side with actual results and a reforecast: actual so far plus each budget for the rest of the year.";
X.view["budget-scenarios"] = renderBudgetScenarios;
X.pageActs["budget-scenarios"] = b => bsState().form || !budgets().length ? "" : b("bs-new", "Copy as scenario", true);
X.forms.push(() => { const S = ui.x && ui.x.bs; return S && S.form ? [["scenario", S.form]] : []; });
X.act["bs-new"] = () => { const S = bsState(), src = budgets().filter(b => b.fy === S.fy).sort(byName)[0]; S.form = {src:src ? src.id : "", name:"", inc:"", cost:""}; S.msg = ""; render(); };
X.act["bs-cancel"] = () => { const S = bsState(); S.form = null; S.msg = ""; render(); };
X.act["bs-save"] = () => bsCopy();
X.input.push(t => { const S = bsState(); if (t.dataset.bsF && S.form){ S.form[t.dataset.bsF] = t.value; return true; } return false; });
X.change.push(t => { const S = bsState(); if (t.hasAttribute("data-bs-fy")){ S.fy = t.value; render(); return true; } if (t.dataset.bsF && S.form){ S.form[t.dataset.bsF] = t.value; return true; } return false; });
