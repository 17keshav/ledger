"use strict";
/* ---------- Financial ratios (Reports) ----------
   For the whole company, at the end of each of the last 12 fiscal periods (the current one up to today): liquidity (current
   and quick ratio, working capital), margins for the period, days to collect and to pay, inventory turnover and debt to equity.
   Balances are summed in one pass over the entries (ratData); stock is the inventory accounts the items use. */
const RATIOS = [
  {k:"cur", name:"Current ratio", fmt:"x", good:1, what:"Current assets ÷ current liabilities at the period end. Above 1 means what you own short term covers what you owe short term."},
  {k:"quick", name:"Quick ratio", fmt:"x", good:1, what:"Cash and receivables ÷ current liabilities: the current ratio without stock and other current assets."},
  {k:"wc", name:"Working capital", fmt:"$", good:1, what:"Current assets less current liabilities at the period end."},
  {k:"gm", name:"Gross margin", fmt:"%", good:1, what:"Revenue less cost of sales, as a share of revenue, for the period."},
  {k:"nm", name:"Net margin", fmt:"%", good:1, what:"Net income as a share of revenue, for the period."},
  {k:"dso", name:"Days to collect", fmt:"d", good:-1, what:"Receivables at the period end ÷ the period’s revenue × its days. Receivables include sales tax, so this reads a little high where tax is charged."},
  {k:"dpo", name:"Days to pay", fmt:"d", good:0, what:"Payables at the period end ÷ the period’s cost of sales and operating expenses × its days."},
  {k:"turn", name:"Inventory turnover", fmt:"t", good:1, what:"The period’s cost of sales, scaled to a year, ÷ average stock at cost over the period: how many times a year stock sells through."},
  {k:"de", name:"Debt to equity", fmt:"x", good:-1, what:"Total liabilities ÷ equity (assets less liabilities). Blank when equity is zero or below."},
];
function ratData(){
  // Stock: the inventory accounts items use, and any current asset account named for inventory or stock.
  const per = homePeriods(), invA = new Set(items().map(x => x.inv).filter(Boolean)), info = {};
  for (const a of books.accounts) if (!a.header && baseCat(a.cat) === "asset-op" && /inventor|stock/i.test(a.name)) invA.add(a.id);
  for (const a of books.accounts){ const c = CATS[a.cat] || CATS[baseCat(a.cat)] || {}; info[a.id] = {t:c.t, bs:c.bs, pl:c.pl, cash:baseCat(a.cat) === "asset-cash", sub:a.sub, inv:invA.has(a.id)}; }
  const bal = {ca:0, cl:0, cash:0, ar:0, ap:0, inv:0, as:0, li:0}, flows = per.map(() => ({rev:0, cogs:0, opex:0, ni:0})), snaps = [];
  const first = per[0].m.start, last = per[per.length - 1].m.end;
  let i = 0, open = null;
  for (const e of books.entries){
    if (e.date > last) break;
    if (e.date >= first){
      if (!open) open = {...bal};
      while (e.date > per[i].m.end){ snaps[i] = {...bal}; i++; }
    }
    for (const l of e.lines){
      const f = info[l.a]; if (!f) continue;
      const v = l.d - l.c;
      if (f.t === "asset"){ bal.as += v; if (f.bs === "ca") bal.ca += v; if (f.cash) bal.cash += v; if (f.sub === "ar") bal.ar += v; if (f.inv) bal.inv += v; }
      else if (f.t === "liability"){ bal.li -= v; if (f.bs === "cl") bal.cl -= v; if (f.sub === "ap") bal.ap -= v; }
      if (e.date < first) continue;
      const F = flows[i];
      if (f.t === "income"){ F.ni -= v; if (f.pl === "rev") F.rev -= v; }
      else if (f.t === "expense"){ F.ni -= v; if (f.pl === "cogs") F.cogs += v; else if (f.pl === "opex") F.opex += v; }
    }
  }
  if (!open) open = {...bal};
  while (i < per.length){ snaps[i] = {...bal}; i++; }
  return per.map((x, j) => {
    const s = snaps[j], f = flows[j], prev = j ? snaps[j - 1] : open, end = x.m.end < TODAY ? x.m.end : TODAY;
    const days = daysBetween(x.m.start, end) + 1, eq = s.as - s.li, avgInv = (prev.inv + s.inv) / 2, spend = f.cogs + f.opex;
    const div = (a, b) => b > 0 ? a / b : null;
    return {m:x.m, fy:x.fy, end, days, s, f, eq, v:{
      cur:div(s.ca, s.cl), quick:div(s.cash + s.ar, s.cl), wc:s.ca - s.cl,
      gm:f.rev > 0 ? (f.rev - f.cogs) / f.rev * 100 : null, nm:f.rev > 0 ? f.ni / f.rev * 100 : null,
      dso:f.rev > 0 ? Math.max(0, s.ar) / f.rev * days : null, dpo:spend > 0 ? Math.max(0, s.ap) / spend * days : null,
      turn:avgInv > 0 ? f.cogs * 365 / days / avgInv : null, de:eq > 0 ? s.li / eq : null}};
  });
}
function ratFmt(r, v){
  if (v == null || !isFinite(v)) return "–";
  if (r.fmt === "$") return cur(Math.round(v));
  if (r.fmt === "%") return `${v.toFixed(1)}%`;
  if (r.fmt === "d") return String(Math.round(v));
  if (r.fmt === "t") return `${v.toFixed(1)}×`;
  return v.toFixed(2);
}
// A trend line over the periods; gaps where a ratio can't be worked out.
function ratSpark(vals){
  const ok = vals.filter(v => v != null && isFinite(v)); if (ok.length < 2) return "";
  const lo = Math.min(...ok), hi = Math.max(...ok), span = hi - lo || 1, n = vals.length - 1;
  let d = "", pen = false;
  vals.forEach((v, i) => { if (v == null || !isFinite(v)){ pen = false; return; } d += `${pen ? "L" : "M"}${(i / n * 100).toFixed(1)},${(22 - (v - lo) / span * 20).toFixed(1)}`; pen = true; });
  return `<svg class="kpi-spark rat-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
function ratRows(D){
  const head = ["Ratio", ...D.map(p => `${p.m.label} ${p.fy.label}`)];
  const rows = RATIOS.map(r => [r.name, ...D.map(p => { const v = p.v[r.k]; return v == null || !isFinite(v) ? "" : r.fmt === "$" ? (v / 100).toFixed(2) : +v.toFixed(r.fmt === "x" ? 2 : 1); })]);
  const fig = [["Current assets", "ca"], ["Current liabilities", "cl"], ["Cash", "cash"], ["Receivables", "ar"], ["Stock", "inv"], ["Payables", "ap"], ["Total liabilities", "li"]].map(([n, k]) => [n, ...D.map(p => (p.s[k] / 100).toFixed(2))]);
  const flo = [["Revenue", "rev"], ["Cost of sales", "cogs"], ["Operating expenses", "opex"], ["Net income", "ni"]].map(([n, k]) => [n, ...D.map(p => (p.f[k] / 100).toFixed(2))]);
  return [head, ...rows, [], ["Period end", ...D.map(p => p.end)], ...fig, ["Equity", ...D.map(p => (p.eq / 100).toFixed(2))], ...flo];
}
function ratCsv(){ saveFile(`financial-ratios-${TODAY}.csv`, csvBlob(ratRows(ratData()))); }
function renderRatios(){
  const D = ratData(), now = D[D.length - 1], was = D.length > 1 ? D[D.length - 2] : null;
  const tile = k => {
    const r = RATIOS.find(x => x.k === k), v = now.v[k], p = was ? was.v[k] : null;
    let ch = "";
    if (v != null && p != null && isFinite(v) && isFinite(p)){
      const d = v - p, cls = !d || !r.good ? "" : (d > 0) === (r.good > 0) ? " up" : " down";
      ch = !d || Math.abs(d) < 1e-9 ? `No change vs ${esc(was.m.label)}` : `<span class="kpi-d${cls}">${d > 0 ? "▲" : "▼"} ${r.fmt === "$" ? cur(Math.abs(Math.round(d))) : r.fmt === "%" ? `${Math.abs(d).toFixed(1)} pts` : ratFmt(r, Math.abs(d))} vs ${esc(was.m.label)}</span>`;
    }
    return `<div><span>${esc(r.name)}</span><b>${ratFmt(r, v)}</b><small>${ch || "&nbsp;"}</small></div>`;
  };
  const th = D.map(p => `<th class="amt" title="${esc(`${p.m.label}, ${p.fy.label}: to ${fmtDate(p.end)}`)}">${esc(homeShortLabel(p.m))}</th>`).join("");
  const body = RATIOS.map(r => `<tr><th class="l" scope="row" title="${esc(r.what)}"><span class="rat-name">${esc(r.name)}</span></th>
    ${D.map(p => `<td class="amt" title="${esc(`${r.name}, ${p.m.label} ${p.fy.label}: ${ratFmt(r, p.v[r.k])}`)}">${ratFmt(r, p.v[r.k])}</td>`).join("")}
    <td class="rat-trend">${ratSpark(D.map(p => p.v[r.k]))}</td></tr>`).join("");
  const figRow = (n, f) => `<tr><td class="l">${n}</td>${D.map(p => `<td class="amt">${money(f(p))}</td>`).join("")}</tr>`;
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">The whole company, all locations and departments, at the end of each of the last 12 fiscal periods; the current period counts up to ${fmtDate(TODAY)}. Balance sheet ratios use balances at the period end and the others use the period’s own income and expenses. A dash means the ratio can’t be worked out, such as a margin in a period with no revenue.</p>
      <div class="rec-figs">${tile("cur")}${tile("quick")}${tile("gm")}${tile("dso")}</div>
    </section>
    <section class="panel">
      <h2>By period</h2>
      <div class="st-wrap"><table class="aging rat-table"><thead><tr><th class="l">Ratio</th>${th}<th>Trend</th></tr></thead><tbody>${body}</tbody></table></div>
      <details class="hc-table"><summary>What each ratio means</summary>
        <dl class="rat-defs">${RATIOS.map(r => `<dt>${esc(r.name)}</dt><dd>${esc(r.what)}</dd>`).join("")}</dl>
      </details>
      <details class="hc-table"><summary>Show the figures behind them</summary>
        <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Amount</th>${th}</tr></thead><tbody>
          ${figRow("Current assets", p => p.s.ca)}${figRow("Current liabilities", p => p.s.cl)}${figRow("Cash", p => p.s.cash)}${figRow("Receivables", p => p.s.ar)}${figRow("Stock", p => p.s.inv)}${figRow("Payables", p => p.s.ap)}${figRow("Total liabilities", p => p.s.li)}${figRow("Equity", p => p.eq)}
          ${figRow("Revenue", p => p.f.rev)}${figRow("Cost of sales", p => p.f.cogs)}${figRow("Operating expenses", p => p.f.opex)}${figRow("Net income", p => p.f.ni)}
        </tbody></table></div>
      </details>
    </section>
  </div>`;
}
