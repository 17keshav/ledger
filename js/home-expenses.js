"use strict";
/* ---------- Home: expense breakdown ----------
   Two donut charts of expenses for a period: by account and by department. Each shows at most six slices (the five
   largest and "Other" when there are more), in fixed colour order (the validated categorical palette, then grey for
   Other), with a legend that names every slice with its amount and share, so no slice is told apart by colour alone.
   Hovering or focusing a slice or legend row shows it in the middle of the donut; a legend row opens the general ledger
   for that account, or the profit and loss for that department. */
const EXB_PERIODS = [["this", "This period"], ["last", "Last period"], ["ytd", "Year to date"]];
function exbRange(k){
  const m = monthAt(TODAY).m;
  if (k === "last"){ const p = monthAt(addDays(m.start, -1)).m; return {from:p.start, to:p.end, label:p.label}; }
  if (k === "ytd"){ const fy = fiscalYearOf(TODAY); return {from:fy.start, to:TODAY, label:`${fy.label} to date`}; }
  return {from:m.start, to:TODAY, label:`${m.label} to date`};
}
// Net expense (debits less credits) by account and by department between two dates.
function exbData(from, to){
  const isExp = {}; for (const a of books.accounts) isExp[a.id] = CATS[a.cat] && CATS[a.cat].t === "expense";
  const byA = new Map(), byD = new Map(); let total = 0;
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    for (const l of e.lines){ if (!isExp[l.a]) continue; const v = (l.d || 0) - (l.c || 0); if (!v) continue;
      byA.set(l.a, (byA.get(l.a) || 0) + v); byD.set(l.dept || "", (byD.get(l.dept || "") || 0) + v); total += v; }
  }
  return {total, byA, byD};
}
// Slices from a map of amounts: positive ones, largest first; past six, the five largest and Other.
function exbSlices(map, name){
  const all = [...map].filter(([, v]) => v > 0).map(([k, v]) => ({k, v, name:name(k)})).sort((a, b) => b.v - a.v || nameCmp(a.name, b.name));
  const credits = [...map].filter(([, v]) => v < 0).reduce((t, [, v]) => t - v, 0);
  if (all.length <= 6) return {s:all, credits};
  const top = all.slice(0, 5), rest = all.slice(5);
  return {s:[...top, {k:"", v:rest.reduce((t, x) => t + x.v, 0), name:`Other (${rest.length})`, other:true}], credits};
}
function exbDonut(id, title, slices, credits, kind, R){
  const sum = slices.reduce((t, x) => t + x.v, 0), pct = v => sum ? v / sum * 100 : 0, pctT = v => { const p = pct(v); return p >= 10 || p === 0 ? `${Math.round(p)}%` : `${p.toFixed(1)}%`; };
  const priv = homePrivate(), r = 54, C = 2 * Math.PI * r, gap = slices.length > 1 ? 2 : 0;
  let off = 0;
  const arcs = slices.map((x, i) => {
    const len = x.v / sum * C, seg = Math.max(len - gap, 0.5);
    const a = `<circle class="exb-arc ${x.other ? "oth" : "s" + (i + 1)}" r="${r}" cx="70" cy="70" stroke-dasharray="${seg} ${C - seg}" stroke-dashoffset="${-off}" data-exs="${id}:${i}">${priv ? "" : `<title>${esc(x.name)}: ${esc(money(x.v, false))}, ${pctT(x.v)}</title>`}</circle>`;
    off += len; return a;
  }).join("");
  // Other, and spending with no department (or one since deleted), have nothing to open: the P&L can't filter to them.
  const noLink = x => x.other || (kind === "dept" && !deptById(x.k));
  const rowAct = x => noLink(x) ? "" : kind === "acct" ? `data-act="exb-gl" data-id="${esc(x.k)}"` : `data-act="exb-dept" data-id="${esc(x.k)}"`;
  const legend = slices.map((x, i) => {
    const inner = `<i class="exb-sw ${x.other ? "oth" : "s" + (i + 1)}" aria-hidden="true"></i><span class="exb-n">${esc(x.name)}</span><b class="exb-v">${money(x.v, false)}</b><span class="exb-p">${pctT(x.v)}</span>`;
    const lbl = `${x.name}: ${money(x.v, false)}, ${pctT(x.v)} of expenses${noLink(x) ? "" : kind === "acct" ? ". Open its general ledger" : ". Open the profit and loss for this department"}`;
    return `<li>${noLink(x) ? `<span class="exb-row" data-exs="${id}:${i}" tabindex="0" aria-label="${esc(lbl)}">${inner}</span>` : `<button class="exb-row" ${rowAct(x)} data-from="${R.from}" data-to="${R.to}" data-exs="${id}:${i}" aria-label="${esc(lbl)}">${inner}</button>`}</li>`;
  }).join("");
  const data = esc(JSON.stringify(slices.map(x => [x.name, money(x.v, false), pctT(x.v)])));
  return `<div class="exb-chart" id="${id}" data-exb="${data}" data-total="${esc(money(sum, false))}">
    <h3>${esc(title)}</h3>
    ${slices.length ? `<div class="exb-body">
      <div class="exb-donut"><svg viewBox="0 0 140 140" role="img" aria-label="${esc(title)}: ${esc(slices.map(x => `${x.name} ${pctT(x.v)}`).join(", "))}">${arcs}</svg>
        <div class="exb-mid" aria-hidden="true"><span class="exb-mid-n">Total</span><b class="exb-mid-v">${money(sum, false)}</b><span class="exb-mid-p"></span></div></div>
      <ul class="exb-legend">${legend}</ul></div>
      ${credits ? `<p class="hint exb-cr" style="margin:6px 0 0">${kind === "acct" ? "Accounts" : "Departments"} with more credits than debits (${money(credits, false)} in all) aren’t shown.</p>` : ""}`
    : `<p class="hint">No expenses in this period.</p>`}
  </div>`;
}
function homeExpenses(){
  const k = EXB_PERIODS.some(p => p[0] === ui.exbPer) ? ui.exbPer : "this", R = exbRange(k), D = exbData(R.from, R.to);
  const acct = exbSlices(D.byA, id => { const a = acctById(id); return a ? a.name : "Unknown account"; });
  const dept = exbSlices(D.byD, id => { const d = deptById(id); return d ? d.name : id ? "Unknown department" : "No department"; });
  return `<section class="panel exb">
    <div class="exb-head"><div><h2>Expense breakdown</h2><p class="hint" style="margin:2px 0 0">${esc(R.label)}: ${money(D.total, false)} of expenses. Select a name to see what’s behind it.</p></div>
      <div class="seg-ctl" role="group" aria-label="Period">${EXB_PERIODS.map(([v, l]) => `<button class="btn ${v === k ? "on" : ""}" data-act="exb-per" data-v="${v}" aria-pressed="${v === k}">${l}</button>`).join("")}</div></div>
    <div class="exb-grid">${exbDonut("exb-a", "By account", acct.s, acct.credits, "acct", R)}${exbDonut("exb-d", "By department", dept.s, dept.credits, "dept", R)}</div>
  </section>`;
}
// Shows one slice in the middle of its donut and marks it and its legend row; with no slice, the total again.
function exbShow(key){
  document.querySelectorAll(".exb-chart").forEach(c => {
    const [cid, i] = key ? key.split(":") : ["", ""], on = c.id === cid, S = JSON.parse(c.dataset.exb || "[]"), x = on ? S[+i] : null;
    c.classList.toggle("exb-hl", !!x);
    c.querySelectorAll("[data-exs]").forEach(el => el.classList.toggle("on", !!x && el.dataset.exs === key));
    const n = c.querySelector(".exb-mid-n"), v = c.querySelector(".exb-mid-v"), p = c.querySelector(".exb-mid-p");
    if (n){ n.textContent = x ? x[0] : "Total"; v.textContent = x ? x[1] : c.dataset.total; p.textContent = x ? x[2] : ""; }
  });
}
for (const [ev, on] of [["mouseover", true], ["focusin", true], ["mouseout", false], ["focusout", false]])
  document.addEventListener(ev, e => { const t = e.target.closest && e.target.closest("[data-exs]"); if (!t) return; exbShow(on ? t.dataset.exs : ""); });
