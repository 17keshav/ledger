"use strict";
/* ---------- My dashboard (Home) ----------
   A row of tiles under Home's cards that each person picks for themselves: kept in this browser per company and per person
   (localStorage "ledger-dash:<lsKey>:<u:user id | r:role>"), so a read-only user can set theirs too and nothing is written to the
   books. DASH_TILES lists the figures: each {label, view (opened when selected), calc() -> {v (text), s (line under it)}}.
   Whole company, as of today; "this period" is the fiscal period holding today. */
const dashKey = () => `ledger-dash:${lsKey}:${curUser() ? "u:" + curUser().id : "r:" + roleNow()}`;
function dashGet(){ try { const v = JSON.parse(localStorage.getItem(dashKey()) || "null"); return Array.isArray(v) ? v.filter(k => DASH_TILES[k]) : null; } catch(e){ return null; } }
function dashPut(list){ try { localStorage.setItem(dashKey(), JSON.stringify(list)); } catch(e){} }
const dashState = () => (ui.x ||= {}).dash || (ui.x.dash = {edit:false});
// P&L totals by section for a date range.
function dashPl(from, to){
  const t = {rev:0, cogs:0, opex:0, oinc:0, oexp:0};
  for (const e of books.entries){ if (e.date < from || e.date > to) continue; for (const l of e.lines){ const a = acctById(l.a), c = a && CATS[a.cat]; if (!c || !c.pl) continue; t[c.pl] += c.t === "income" ? l.c - l.d : l.d - l.c; } }
  return {...t, ni:t.rev - t.cogs - t.opex + t.oinc - t.oexp};
}
const dashPct = (n, d) => d ? `${(n / d * 100).toFixed(1)}%` : "–";
const DASH_TILES = {
  gm:{label:"Gross margin, this period", view:"profit-and-loss", calc(){ const m = monthAt(TODAY).m, p = dashPl(m.start, TODAY); return {v:dashPct(p.rev - p.cogs, p.rev), s:`${cur(p.rev - p.cogs)} on ${cur(p.rev)} revenue`}; }},
  nm:{label:"Net margin, this period", view:"profit-and-loss", calc(){ const m = monthAt(TODAY).m, p = dashPl(m.start, TODAY); return {v:dashPct(p.ni, p.rev + p.oinc), s:`${cur(p.ni)} net income`}; }},
  ytdRev:{label:"Revenue, year to date", view:"profit-and-loss", calc(){ const fy = fiscalYearOf(TODAY), p = dashPl(fy.start, TODAY), q = dashPl(fiscalYearOf(addDays(fy.start, -1)).start, addDays(TODAY, -365)); return {v:cur(p.rev), s:q.rev ? `${p.rev >= q.rev ? "▲" : "▼"} ${dashPct(Math.abs(p.rev - q.rev), q.rev)} on this time last year` : fy.label}; }},
  ytdNi:{label:"Net income, year to date", view:"profit-and-loss", calc(){ const fy = fiscalYearOf(TODAY), p = dashPl(fy.start, TODAY); return {v:cur(p.ni), s:fy.label}; }},
  runway:{label:"Cash runway", view:"cash-forecast", calc(){ const b = balancesAt(TODAY), cash = books.accounts.filter(a => !a.header && baseCat(a.cat) === "asset-cash").reduce((t, a) => t + (b[a.id] || 0), 0); const p = dashPl(addDays(TODAY, -90), TODAY), burn = (p.cogs + p.opex + p.oexp - p.rev - p.oinc) / 3; return burn > 0 ? {v:`${(cash / burn).toFixed(1)} months`, s:`${cur(Math.round(burn))} a month spent beyond income`} : {v:"Cash positive", s:"Income covered costs in the last 90 days"}; }},
  dso:{label:"Days sales outstanding", view:"receivables", calc(){ const ar = homeAging("ar").balance, p = dashPl(addDays(TODAY, -89), TODAY); return {v:p.rev > 0 ? `${Math.round(ar / p.rev * 90)} days` : "–", s:`${cur(ar)} owed on ${cur(p.rev)} sales in 90 days`}; }},
  overdue:{label:"Overdue from customers", view:"receivables", calc(){ const a = homeAging("ar"); return {v:cur(a.overdue), s:plural(a.nOver, "invoice", "invoices")}; }},
  apSoon:{label:"Bills due this week", view:"payables", calc(){ const a = homeAging("ap"); return {v:cur(a.soon + a.overdue), s:`${plural(a.nSoon, "bill", "bills")} due${a.nOver ? `, ${a.nOver} overdue` : ""}`}; }},
  inv:{label:"Inventory value", view:"inventory", calc(){ let v = 0, q = 0; for (const s of stockSums().values()){ v += s.v; q += s.q; } return {v:cur(Math.round(v)), s:`${fmtQty(q)} units on hand`}; }},
  so:{label:"Open sales orders", view:"orders:so", calc(){ const os = orders().filter(o => o.kind === "so" && ordStatus(o) === "open"); const v = os.reduce((t, o) => t + soProgress(o).rows.reduce((x, r) => x + Math.round(r.left * r.l.p), 0), 0); return {v:cur(v), s:`${plural(os.length, "order", "orders")} left to invoice`}; }},
  po:{label:"Open purchase orders", view:"purchase-orders", calc(){ const os = orders().filter(o => o.kind === "po" && ordStatus(o) === "open"); return {v:cur(os.reduce((t, o) => t + ordTotal(o), 0)), s:plural(os.length, "order", "orders")}; }},
  mrr:{label:"Monthly recurring revenue", view:"subscriptions", calc(){ const m = typeof subMrr === "function" ? subMrr() : 0; return {v:cur(m), s:`${cur(m * 12)} a year`}; }},
  pipe:{label:"Weighted pipeline", view:"crm", calc(){ const o = opps().filter(x => CRM_OPEN.includes(x.stage)); return {v:cur(o.reduce((t, x) => t + oppW(x), 0)), s:`${plural(o.length, "open opportunity", "open opportunities")}, ${cur(o.reduce((t, x) => t + x.amt, 0))} in all`}; }},
  payroll:{label:"Payroll cost, this period", view:"payroll", calc(){ const m = monthAt(TODAY).m, es = books.entries.filter(e => e.pr && e.date >= m.start && e.date <= TODAY); const v = es.reduce((t, e) => t + e.lines.filter(l => CATS[(acctById(l.a) || {}).cat] && CATS[acctById(l.a).cat].t === "expense").reduce((x, l) => x + l.d - l.c, 0), 0); return {v:cur(v), s:plural(es.length, "pay run", "pay runs")}; }},
};
function dashHtml(){
  const S = dashState(), list = dashGet() || [];
  if (S.edit) return `<section class="panel stack dash-edit"><div class="ent-head"><h2>My dashboard</h2><button class="btn primary" data-act="dash-done">Done</button></div>
    <p class="hint" style="margin:0">Tick the figures you want on your Home page. Your choice is kept in this browser, for you only.</p>
    <div class="dash-pick">${Object.entries(DASH_TILES).map(([k, t]) => `<label class="check"><input type="checkbox" data-dash="${k}" ${list.includes(k) ? "checked" : ""}> ${esc(t.label)}</label>`).join("")}</div></section>`;
  if (!list.length) return `<div class="dash-none"><button class="btn" data-act="dash-edit">Add figures to my dashboard</button></div>`;
  const tiles = list.map(k => { const t = DASH_TILES[k]; let r; try { r = t.calc(); } catch(e){ console.error(e); r = {v:"–", s:"Couldn’t work this out"}; }
    return `<button class="kpi" data-act="go" data-view="${t.view}"><span class="kpi-l">${esc(t.label)}</span><span class="kpi-v">${r.v}</span><span class="kpi-s">${r.s}</span></button>`; }).join("");
  return `<div class="dash-head"><h2>My dashboard</h2><button class="btn" data-act="dash-edit">Change</button></div><div class="home-kpis dash-tiles">${tiles}</div>`;
}
X.home.push(() => dashHtml());
X.act["dash-edit"] = () => { dashState().edit = true; render(); };
X.act["dash-done"] = () => { dashState().edit = false; render(); };
X.change.push(t => { if (t.dataset.dash){ const l = dashGet() || [], k = t.dataset.dash; dashPut(t.checked ? [...l.filter(x => x !== k), k] : l.filter(x => x !== k)); return true; } return false; });
