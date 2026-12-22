"use strict";
/* ---------- Demand planning (Reports, Demand planning) ----------
   For each stocked item: units sold in each of the last 24 fiscal periods (sales lines' sq, returns netted), a forecast for the
   next periods, and a suggested purchase. With 13 or more periods of history the forecast is seasonal: the last 12 periods'
   average times the season's factor (the same period a year earlier over that year's average), damped halfway towards 1;
   with less it's the average of the last 3 periods. Suggested = forecast demand over the lead time plus the review period, plus
   safety stock, less what's on hand and on order, plus what's committed to open sales orders, rounded up to the reorder quantity.
   Lead time is the item's (x.lead, days) or the default; books.dpSet {lead (days), safety (days), review (periods)}.
   Ticked rows become purchase orders, one per vendor (vendor and cost from the item's latest bill). */
const dpSet = () => books.dpSet || (books.dpSet = {lead:14, safety:14, review:1});
const dpState = () => (ui.x ||= {}).dp || (ui.x.dp = {loc:"", q:"", only:true, qty:{}, ven:{}, off:{}, open:""});
// The last n fiscal periods up to the current one (oldest first), and the next k.
function dpPeriods(n, k){
  const a = monthAt(TODAY), past = [], next = [];
  for (let i = -(n - 1); i <= 0; i++) past.push(i ? monthMove(a, i) : a.m);
  for (let i = 1; i <= k; i++) next.push(monthMove(a, i));
  return {past, next};
}
// Units sold per item per past period: Map item -> array.
function dpHistory(past, loc){
  const m = new Map(), from = past[0].start, to = past[past.length - 1].end;
  for (const e of books.entries){
    if (e.date < from || e.date > to) continue;
    for (const l of e.lines){
      if (!l.item || !l.sq || (loc && l.loc !== loc)) continue;
      const i = past.findIndex(p => e.date >= p.start && e.date <= p.end); if (i < 0) continue;
      if (!m.has(l.item)) m.set(l.item, new Array(past.length).fill(0));
      m.get(l.item)[i] += l.sq;
    }
  }
  return m;
}
const dpAvg = a => a.length ? a.reduce((t, v) => t + v, 0) / a.length : 0;
// Forecast for each of the next periods from a 24-period history (the current, part-done period is left out).
function dpForecast(h, nNext){
  const done = h.slice(0, -1), hist = done.findIndex(v => v !== 0), len = hist < 0 ? 0 : done.length - hist;
  if (!len) return {f:new Array(nNext).fill(0), method:"No sales yet"};
  if (len >= 13){
    const last12 = done.slice(-12), lvl = dpAvg(last12), prev12 = done.slice(-24, -12), prevAvg = dpAvg(prev12);
    const f = [];
    for (let k = 1; k <= nNext; k++){
      // The same period a year before the one forecast: k periods after the current one, so 12 - k before it.
      const ly = done[done.length - 12 + k] ?? 0, base = prevAvg || lvl;
      const factor = base ? ly / base : 1;
      f.push(Math.max(0, lvl * (1 + (factor - 1) / 2)));
    }
    return {f, method:"Seasonal"};
  }
  const avg = dpAvg(done.slice(-3));
  return {f:new Array(nNext).fill(Math.max(0, avg)), method:"3-period average"};
}
function dpRows(){
  const S = dpState(), set = dpSet(), review = Math.max(1, +set.review || 1), {past, next} = dpPeriods(24, Math.max(3, review + 2));
  const hist = dpHistory(past, S.loc), stock = stockByItem(TODAY, S.loc), on = ordOnOrder(S.loc), com = soCommitted(S.loc), last = ordLastBuys();
  const q = String(S.q || "").toLowerCase();
  return items().filter(x => !q || `${x.code} ${x.name} ${x.cat || ""}`.toLowerCase().includes(q)).map(x => {
    const h = hist.get(x.id) || new Array(past.length).fill(0), {f, method} = dpForecast(h, next.length);
    const days = n => n.end && n.start ? daysBetween(n.start, n.end) + 1 : 30, perDay = f[0] / days(next[0] || {});
    const lead = x.lead > 0 ? x.lead : +set.lead || 0, cover = lead + next.slice(0, review).reduce((t, p) => t + days(p), 0);
    // Demand over lead time plus review: whole forecast periods first, the rest by the daily rate of the first.
    let need = 0, left = cover; for (let i = 0; i < next.length && left > 0; i++){ const d = days(next[i]), part = Math.min(1, left / d); need += f[i] * part; left -= d; }
    if (left > 0) need += left * (f[next.length - 1] / days(next[next.length - 1]));
    const safety = perDay * (+set.safety || 0), have = (stock.get(x.id) || {q:0}).q, ord = on.get(x.id) || 0, cm = com.get(x.id) || 0, lb = last.get(x.id) || {};
    let sug = Math.ceil(Math.max(0, need + safety - have - ord + cm) - 1e-9);
    if (sug > 0 && x.reorderQty > 0) sug = Math.ceil(sug / x.reorderQty) * x.reorderQty;
    if (sug > 0 && !unitDec(x.unit)) sug = Math.ceil(sug);
    if (sug > 0) sug = pkRoundUp(x, sug);
    const sold12 = h.slice(-13, -1).reduce((t, v) => t + v, 0);
    return {x, h, f, method, lead, need, safety, have, ord, cm, sug, sold12, next, past, ven:S.ven[x.id] ?? (lb.vendor || ""), cost:buyCost(x, TODAY, lb.cost), qty:S.qty[x.id] ?? (sug ? String(sug) : ""), on:!S.off[x.id] && (sug > 0 || !!(S.pick || {})[x.id] || parseQty(S.qty[x.id]) > 0)};
  }).filter(r => !S.only || r.sug > 0).sort((a, b) => b.sug * (b.cost || 1) - a.sug * (a.cost || 1) || byCodeStr(a.x, b.x));
}
const dpSpark = h => { const max = Math.max(1, ...h), w = 96, ht = 22; return `<svg viewBox="0 0 ${w} ${ht}" width="${w}" height="${ht}" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="${h.map((v, i) => `${(i * w / Math.max(1, h.length - 1)).toFixed(1)},${(ht - 2 - v / max * (ht - 4)).toFixed(1)}`).join(" ")}"/></svg>`; };
function dpCreate(){
  const S = dpState(), rows = dpRows().filter(r => r.on && parseQty(r.qty) > 0), by = new Map();
  if (!rows.length){ S.msg = "Tick at least one item with a quantity to order."; S.bad = true; render(); return; }
  for (const r of rows){
    const q = parseQty(r.qty);
    if (qtyProb(r.x, q)){ S.msg = `${r.x.code}: ${qtyProb(r.x, q)}.`; S.bad = true; render(); return; }
    if (!partyById(r.ven)){ S.msg = `Choose a vendor for ${r.x.code}.`; S.bad = true; render(); return; }
    if (!by.has(r.ven)) by.set(r.ven, []);
    by.get(r.ven).push({item:r.x.id, desc:r.x.name, ...pkBuyLine(r.x, q, buyCostFor(r.cost, r.ven, TODAY)), id:"l" + uid()});
  }
  const d = bkDefaultDims(), made = [];
  for (const [ven, lines] of by){
    const o = {id:uid(), kind:"po", no:ordNextNo("po"), party:ven, date:TODAY, due:"", memo:"Demand plan", loc:S.loc || onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, lines, status:"open"};
    wfOrderMark(o); orders().push(o); made.push(`${o.no} for ${partyById(ven).name}`);
  }
  S.qty = {}; S.ven = {}; S.off = {}; S.pick = {}; S.msg = `Created ${plural(made.length, "purchase order", "purchase orders")}: ${made.join(", ")}.`; S.bad = false;
  persist(); render();
}
function renderDemandPlan(){
  const S = dpState(), set = dpSet(), rows = dpRows(), vens = partiesOf("vendor"), tot = rows.filter(r => r.on).reduce((t, r) => t + Math.round((parseQty(r.qty) || 0) * r.cost), 0);
  const nx = rows[0] ? rows[0].next : dpPeriods(24, 3).next;
  const body = rows.map(r => { const open = S.open === r.x.id;
    return `<tr><td><input type="checkbox" data-dp="on" data-id="${r.x.id}" ${r.on ? "checked" : ""} aria-label="Order ${esc(r.x.code)}"></td>
    <td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}</td>
    <td class="l"><button class="linkish" data-act="dp-open" data-id="${r.x.id}" title="Sales by period" aria-expanded="${open}">${dpSpark(r.h.slice(0, -1))}</button></td>
    <td class="amt">${fmtQty(Math.round(r.sold12))}</td>${r.f.slice(0, 3).map(v => `<td class="amt">${fmtQty(Math.round(v * 10) / 10)}</td>`).join("")}
    <td class="amt">${fmtQty(r.have)}</td><td class="amt">${r.ord ? fmtQty(r.ord) : "–"}</td><td class="amt">${r.cm ? fmtQty(r.cm) : "–"}</td><td class="amt">${r.lead}</td>
    <td class="amt"><input class="amt" data-dp="qty" data-id="${r.x.id}" value="${esc(r.qty)}" inputmode="decimal" style="width:5.5em" aria-label="Quantity to order of ${esc(r.x.code)}"></td>
    <td><select data-dp="ven" data-id="${r.x.id}" aria-label="Vendor for ${esc(r.x.code)}"><option value="">Choose vendor</option>${vens.map(p => `<option value="${p.id}" ${p.id === r.ven ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></td></tr>
    ${open ? `<tr><td></td><td colspan="13"><div class="hint" style="margin:4px 0">${esc(r.method)} forecast. Units sold by period, oldest first:</div><div class="dp-hist">${r.past.slice(0, -1).map((p, i) => `<span><b>${fmtQty(r.h[i])}</b>${fmtDate(p.end, true)}</span>`).join("")}</div>
      <div class="hint" style="margin:6px 0 8px">Needed over ${r.lead} days’ lead time and ${plural(Math.max(1, +set.review || 1), "period", "periods")} until the next order: ${fmtQty(Math.round(r.need * 10) / 10)}, plus ${fmtQty(Math.round(r.safety * 10) / 10)} safety stock, less ${fmtQty(r.have)} on hand and ${fmtQty(r.ord)} on order, plus ${fmtQty(r.cm)} committed.</div></td></tr>` : ""}`; }).join("");
  return `<div class="stack">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Settings</h2>
      <p class="hint" style="margin:0">The forecast comes from what each item sold over the last two years, following last year’s seasons once there’s more than a year of sales. What to order covers the lead time and the time until you next order, plus safety stock. Set a lead time on an item (in its window, Lead time) when it differs.</p>
      <div class="row">
        <label>Default lead time (days)<input data-dps="lead" inputmode="numeric" value="${esc(set.lead)}" style="max-width:7em"></label>
        <label>Safety stock (days of sales)<input data-dps="safety" inputmode="numeric" value="${esc(set.safety)}" style="max-width:7em"></label>
        <label>Order every (periods)<input data-dps="review" inputmode="numeric" value="${esc(set.review)}" style="max-width:7em"></label>
        <label>Location<select data-dp="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
        <label>Search<input data-dp="q" value="${esc(S.q)}" placeholder="SKU, name or category" style="max-width:14em"></label>
        <label class="check" style="align-self:end"><input type="checkbox" data-dp="only" ${S.only ? "checked" : ""}> Only items to order</label>
      </div>
    </section>
    <section class="panel stack"><h2>Plan <span class="hint">(${rows.length})</span></h2>
      ${rows.length ? `<div class="st-wrap"><table class="aging" style="min-width:1180px"><thead><tr><th></th><th class="l">SKU</th><th class="l">Item</th><th class="l">Last 2 years</th><th class="amt">Sold, 12 periods</th>${nx.slice(0, 3).map(p => `<th class="amt">Forecast ${fmtDate(p.end, true)}</th>`).join("")}<th class="amt">On hand</th><th class="amt">On order</th><th class="amt">Committed</th><th class="amt">Lead days</th><th class="amt">Order</th><th class="l">Vendor</th></tr></thead><tbody>${body}</tbody></table></div>
        <div class="form-foot" style="margin:0"><span class="hint">${tot ? `About ${cur(tot)} at standard or last cost.` : ""}</span><button class="btn primary" data-act="dp-create">Create purchase orders</button></div>`
        : `<p class="hint" style="margin:0">${S.only ? "Nothing needs ordering on the forecast. Untick “Only items to order” to see every item." : "No items match."}</p>`}
    </section>
  </div>`;
}
X.view["demand-plan"] = renderDemandPlan;
let dpTimer = null;
X.input.push(t => {
  if (t.dataset.dp === "q"){ dpState().q = t.value; clearTimeout(dpTimer); dpTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-dp="q"]', pos); }, 250); return true; }
  if (t.dataset.dp === "qty"){ dpState().qty[t.dataset.id] = t.value; return true; }
  return false;
});
X.change.push(t => {
  if (t.dataset.dps){ const n = parseInt(t.value, 10); if (n >= 0 && n <= 999){ dpSet()[t.dataset.dps] = t.dataset.dps === "review" ? Math.max(1, n) : n; persist(); } render(); return true; }
  if (!t.dataset.dp) return false;
  const S = dpState(), k = t.dataset.dp;
  if (k === "on"){ if (t.checked){ delete S.off[t.dataset.id]; (S.pick ||= {})[t.dataset.id] = true; } else S.off[t.dataset.id] = true; return true; }
  if (k === "ven"){ S.ven[t.dataset.id] = t.value; return true; }
  if (k === "qty"){ S.qty[t.dataset.id] = t.value; render(); return true; }
  if (k === "loc"){ S.loc = t.value; render(); return true; }
  if (k === "only"){ S.only = t.checked; render(); return true; }
  return false;
});
X.act["dp-create"] = dpCreate;
X.act["dp-open"] = b => { const S = dpState(); S.open = S.open === b.dataset.id ? "" : b.dataset.id; render(); };
