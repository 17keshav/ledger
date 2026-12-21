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
// What each account counts as. Stock: the inventory accounts items use, and any current asset account named for inventory or stock.
function ratInfo(){
  const invA = new Set([...items().map(x => x.inv).filter(Boolean), ...soldAcctIds()]), info = {};
  for (const a of books.accounts) if (!a.header && baseCat(a.cat) === "asset-op" && /inventor|stock/i.test(a.name)) invA.add(a.id);
  for (const a of books.accounts){ const c = CATS[a.cat] || CATS[baseCat(a.cat)] || {}; info[a.id] = {t:c.t, bs:c.bs, pl:c.pl, cash:baseCat(a.cat) === "asset-cash", sub:a.sub, inv:invA.has(a.id)}; }
  return info;
}
function ratData(){
  const per = homePeriods(), info = ratInfo();
  const bal = {ca:0, cl:0, cash:0, ar:0, ap:0, inv:0, as:0, li:0}, flows = per.map(() => ({rev:0, cogs:0, opex:0, ni:0})), snaps = [];
  // The current period counts up to today.
  const first = per[0].m.start, pe = per[per.length - 1].m.end, last = pe < TODAY ? pe : TODAY;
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
/* How a ratio is worked out for one period: the formula in words and in amounts, and each amount's accounts
   (balances at the period end, or the period's activity), each opening the general ledger. ui.rat = {k, i}. */
function ratDetail(D, k, i){
  const p = D[i], info = ratInfo(), start = p.m.start, end = p.end;
  const bal = sums(d => d <= end, true), flo = sums(d => d >= start && d <= end, true), opn = sums(d => d < start, true);
  const nat = f => f.t === "asset" || f.t === "expense" ? 1 : -1, first = firstDate() < start ? firstDate() : start;
  const comp = (label, pred, mode = "bal", sign = nat) => {
    const src = mode === "flow" ? flo : mode === "open" ? opn : bal;
    const rows = postable().filter(a => info[a.id] && pred(info[a.id])).map(a => ({a, v:sign(info[a.id]) * (src[a.id] || 0)})).filter(x => x.v);
    return {label, mode, rows, total:rows.reduce((t, x) => t + x.v, 0), from:mode === "flow" ? start : first, to:mode === "open" ? addDays(start, -1) : end};
  };
  const CA = () => comp("Current assets", f => f.t === "asset" && f.bs === "ca"), CL = () => comp("Current liabilities", f => f.t === "liability" && f.bs === "cl");
  const REV = () => comp("Revenue", f => f.pl === "rev", "flow"), COGS = () => comp("Cost of sales", f => f.pl === "cogs", "flow");
  const n = c => NF.format(c.total / 100), days = `${p.days} ${p.days === 1 ? "day" : "days"}`;
  const noRev = "There’s no revenue in the period.";
  if (k === "cur"){ const a = CA(), b = CL(); return {words:"Current assets ÷ Current liabilities", nums:`${n(a)} ÷ ${n(b)}`, parts:[a, b], why:"There are no current liabilities at the period end."}; }
  if (k === "quick"){ const a = comp("Cash", f => f.t === "asset" && f.cash), r = comp("Receivables", f => f.t === "asset" && f.sub === "ar"), b = CL(); return {words:"(Cash + Receivables) ÷ Current liabilities", nums:`(${n(a)} + ${n(r)}) ÷ ${n(b)}`, parts:[a, r, b], why:"There are no current liabilities at the period end."}; }
  if (k === "wc"){ const a = CA(), b = CL(); return {words:"Current assets − Current liabilities", nums:`${n(a)} − ${n(b)}`, parts:[a, b]}; }
  if (k === "gm"){ const a = REV(), b = COGS(); return {words:"(Revenue − Cost of sales) ÷ Revenue × 100", nums:`(${n(a)} − ${n(b)}) ÷ ${n(a)} × 100`, parts:[a, b], why:noRev}; }
  if (k === "nm"){ const a = comp("Net income", f => f.t === "income" || f.t === "expense", "flow", () => -1), b = REV(); return {words:"Net income ÷ Revenue × 100", nums:`${n(a)} ÷ ${n(b)} × 100`, parts:[a, b], why:noRev, note:"Net income is income less expenses: expenses show as negative amounts."}; }
  if (k === "dso"){ const a = comp("Receivables", f => f.t === "asset" && f.sub === "ar"), b = REV(); return {words:"Receivables ÷ Revenue × days in the period", nums:`${n(a)} ÷ ${n(b)} × ${days}`, parts:[a, b], why:noRev}; }
  if (k === "dpo"){ const a = comp("Payables", f => f.t === "liability" && f.sub === "ap"), b = COGS(), c = comp("Operating expenses", f => f.pl === "opex", "flow"); return {words:"Payables ÷ (Cost of sales + Operating expenses) × days in the period", nums:`${n(a)} ÷ (${n(b)} + ${n(c)}) × ${days}`, parts:[a, b, c], why:"There are no costs in the period."}; }
  if (k === "turn"){ const a = COGS(), s0 = comp("Stock at the start", f => f.inv, "open"), s1 = comp("Stock at the end", f => f.inv); return {words:"Cost of sales × 365 ÷ days in the period ÷ average stock, where average stock = (Stock at the start + Stock at the end) ÷ 2", nums:`${n(a)} × 365 ÷ ${days} ÷ ((${n(s0)} + ${n(s1)}) ÷ 2)`, parts:[a, s0, s1], why:"There’s no stock at cost."}; }
  if (k === "de"){ const l = comp("Total liabilities", f => f.t === "liability"), a = comp("Total assets", f => f.t === "asset"); return {words:"Total liabilities ÷ Equity, where Equity = Total assets − Total liabilities", nums:`${n(l)} ÷ (${n(a)} − ${n(l)})`, parts:[l, a], why:"Equity (assets less liabilities) is zero or below."}; }
  return {words:"", nums:"", parts:[]};
}
function ratCalcHtml(D){
  const S = ui.rat, r = S && RATIOS.find(x => x.k === S.k); if (!r) return "";
  const i = Math.min(Math.max(0, S.i), D.length - 1), p = D[i], X = ratDetail(D, r.k, i), v = p.v[r.k], na = v == null || !isFinite(v);
  const part = c => `<details class="rat-part" ${c.rows.length <= 12 ? "open" : ""}><summary><span class="rat-pl">${esc(c.label)}</span><span class="hint">${c.mode === "flow" ? `${fmtDate(c.from)} to ${fmtDate(c.to)}` : `Balance at ${fmtDate(c.to)}`}</span><b>${money(c.total)}</b></summary>
    ${c.rows.length ? `<table class="rat-acct"><tbody>${c.rows.map(x => `<tr><td class="l"><button class="acct" data-act="rat-gl" data-id="${x.a.id}" data-from="${c.from}" data-to="${c.to}" title="Open the general ledger for this account">${esc(acctLabel(x.a))}</button></td><td class="amt">${money(x.v)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td class="l">Total</td><td class="amt">${money(c.total)}</td></tr></tfoot></table>` : `<p class="hint" style="margin:4px 0 0">No account has an amount here.</p>`}</details>`;
  return `<section class="panel stack" id="rat-calc">
    <div class="ent-head"><h2>${esc(r.name)}: ${esc(p.m.label)}, ${esc(p.fy.label)}</h2>
      <div class="row">
        <select data-rat="k" aria-label="Ratio">${RATIOS.map(x => `<option value="${x.k}" ${x.k === r.k ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <button class="btn" data-act="rat-step" data-v="-1" ${i ? "" : "disabled"} aria-label="Previous period">‹ Previous</button>
        <button class="btn" data-act="rat-step" data-v="1" ${i < D.length - 1 ? "" : "disabled"} aria-label="Next period">Next ›</button>
        <button class="btn" data-act="rat-close">Close</button></div></div>
    <p class="hint" style="margin:0">${esc(r.what)} The period runs ${fmtDate(p.m.start)} to ${fmtDate(p.end)} (${plural(p.days, "day", "days")}). Select an account to see its activity in the general ledger.</p>
    <div class="rat-formula"><div class="rat-f-words">${esc(r.name)} = ${esc(X.words)}</div>
      <div class="rat-f-nums">${esc(X.nums)} = <b>${ratFmt(r, v)}</b></div>
      ${na && X.why ? `<div class="msg bad">Can’t be worked out: ${esc(X.why)}</div>` : ""}
      ${X.note ? `<div class="hint">${esc(X.note)}</div>` : ""}</div>
    <div class="rat-parts">${X.parts.map(part).join("")}</div>
  </section>`;
}
function ratPick(k, i){
  const S = ui.rat;
  ui.rat = S && S.k === k && S.i === i ? null : {k, i};
  render();
  if (ui.rat) setTimeout(() => { const el = $("#rat-calc"); if (el) el.scrollIntoView({block:"start", behavior:"smooth"}); }, 30);
}
function ratGl(id, from, to){
  const a = acctById(id); if (!a) return;
  ui.gl = {ids:[id], label:acctLabel(a), from, to, q:"", back:"ratios", restore:{loc:ui.loc, dept:ui.dept, cmp:ui.cmp}};
  ui.loc = ""; ui.dept = ""; ui.cmp = "";
  go("general-ledger");
}
function renderRatios(){
  const D = ratData(), now = D[D.length - 1], was = D.length > 1 ? D[D.length - 2] : null;
  const S = ui.rat, last = D.length - 1;
  const tile = k => {
    const r = RATIOS.find(x => x.k === k), v = now.v[k], p = was ? was.v[k] : null;
    let ch = "";
    if (v != null && p != null && isFinite(v) && isFinite(p)){
      const d = v - p, cls = !d || !r.good ? "" : (d > 0) === (r.good > 0) ? " up" : " down";
      ch = !d || Math.abs(d) < 1e-9 ? `No change vs ${esc(was.m.label)}` : `<span class="kpi-d${cls}">${d > 0 ? "▲" : "▼"} ${r.fmt === "$" ? cur(Math.abs(Math.round(d))) : r.fmt === "%" ? `${Math.abs(d).toFixed(1)} pts` : ratFmt(r, Math.abs(d))} vs ${esc(was.m.label)}</span>`;
    }
    return `<button class="rat-tile ${S && S.k === k && S.i === last ? "on" : ""}" data-act="rat-pick" data-k="${k}" data-i="${last}" aria-label="${esc(`${r.name}: ${ratFmt(r, v)}. Show how it’s worked out`)}"><span>${esc(r.name)}</span><b>${ratFmt(r, v)}</b><small>${ch || "&nbsp;"}</small></button>`;
  };
  const th = D.map(p => `<th class="amt" title="${esc(`${p.m.label}, ${p.fy.label}: to ${fmtDate(p.end)}`)}">${esc(homeShortLabel(p.m))}</th>`).join("");
  const body = RATIOS.map(r => `<tr><th class="l" scope="row" title="${esc(r.what)}"><span class="rat-name">${esc(r.name)}</span></th>
    ${D.map((p, j) => `<td class="amt${S && S.k === r.k && S.i === j ? " rat-sel" : ""}"><button class="rat-cell" data-act="rat-pick" data-k="${r.k}" data-i="${j}" title="Show how it’s worked out" aria-label="${esc(`${r.name}, ${p.m.label} ${p.fy.label}: ${ratFmt(r, p.v[r.k])}. Show how it’s worked out`)}">${ratFmt(r, p.v[r.k])}</button></td>`).join("")}
    <td class="rat-trend">${ratSpark(D.map(p => p.v[r.k]))}</td></tr>`).join("");
  const figRow = (n, f) => `<tr><td class="l">${n}</td>${D.map(p => `<td class="amt">${money(f(p))}</td>`).join("")}</tr>`;
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">The whole company, all locations and departments, at the end of each of the last 12 fiscal periods; the current period counts up to ${fmtDate(TODAY)}. Select any figure to see how it’s worked out, with the accounts behind it. Balance sheet ratios use balances at the period end and the others use the period’s own income and expenses. A dash means the ratio can’t be worked out, such as a margin in a period with no revenue.</p>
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
    ${ratCalcHtml(D)}
  </div>`;
}
