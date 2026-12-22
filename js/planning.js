"use strict";
/* ---------- Planning (its own sidebar section, landing view "planning-home"; names prefixed pn) ----------
   Built on Demand planning's history and forecast (dpPeriods, dpHistory, dpForecast). books.plan:
   {ov {item: {periodEnd: units}} forecast typed over, it {item: {like, likePct, eol}} new items forecast from a similar one and
   items ending, keys [customer ids] planned on their own, cover (periods of stock to hold at each period end, open-to-buy),
   weeks (13 or 26, the projection)}.
   - pnFc(x): the forecast used everywhere here, the next 12 fiscal periods: typed over, else the statistical one (from a
     similar item's history times a percentage while the item has fewer than 3 periods of its own), nothing after its end date.
   - Stock projection, week by week: on hand + purchase orders by their expected date (else ordered + lead time) - demand,
     each week's demand being the larger of the forecast and sales orders due that week (pnProj).
   - Forecast accuracy: each of the last 6 ended periods forecast from the history before it, compared with what sold (pnAcc).
   - Open-to-buy by item category and period, at cost: planned sales + stock to hold at the end - stock at the start - on order.
   - Key customers: each one's history and forecast by item, against their open sales orders.
   - Licensing: royalties earned this royalty year plus the forecast for the rest, against the yearly minimum, and stock
     on hand and on order that the forecast won't sell before a license's sell-off ends.
   - Plan to budget: revenue, cost of sales, purchases and stock by period, made into a forecast (books.budgets, fc) whose item
     sales and cost of sales accounts come from the plan. */
const pnSet = () => { const p = books.plan || (books.plan = {}); p.ov ||= {}; p.it ||= {}; p.keys ||= []; if (!(p.cover >= 0)) p.cover = 1; if (p.weeks !== 26) p.weeks = 13; return p; };
const pnSt = () => (ui.x ||= {}).pn || (ui.x.pn = {loc:"", q:"", probs:false, open:"", cust:"", msg:"", bad:false});
const PN_N = 12;
let pnCache = {k:"", v:null};
// History and periods, computed once per save and location.
function pnCtx(loc = ""){
  const k = `${coId}|${books.savedAt}|${books.entries.length}|${TODAY}|${loc}|${JSON.stringify(books.plan || {})}|${JSON.stringify((books.promos || []).filter(p => p.lift))}`;
  if (pnCache.k === k) return pnCache.v;
  const P = dpPeriods(24, PN_N), hist = dpHistory(P.past, loc);
  pnCache = {k, v:{P, hist, histCh:pnHistCh(P.past, loc), loc, fc:new Map(), mix:pnMixAll(P.past.slice(-13, -1), loc)}};
  return pnCache.v;
}
// Units sold per item per past period, by channel: Map item -> {ws:[], rt:[]}.
function pnHistCh(past, loc){
  const m = new Map(), from = past[0].start, to = past[past.length - 1].end;
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    let ch;
    for (const l of e.lines){
      if (!l.item || !l.sq || (loc && l.loc !== loc)) continue;
      const i = past.findIndex(p => e.date >= p.start && e.date <= p.end); if (i < 0) continue;
      if (ch === undefined){ const pid = pnCustOf(e); ch = saleCh(e, pid ? partyById(pid) : null); }
      const o = m.get(l.item) || (m.set(l.item, {ws:new Array(past.length).fill(0), rt:new Array(past.length).fill(0)}), m.get(l.item));
      o[ch][i] += l.sq;
    }
  }
  return m;
}
// Units sold over the last 12 ended periods by channel (saleCh: wholesale, or retail and online), per item and in total.
function pnMixAll(past, loc){
  const m = new Map(), all = {ws:0, rt:0}, dim = {m:new Map(), cat:new Map(), all:new Map()}; if (!past.length) return {m, all, dim};
  const addDim = (map, k, dk, q) => { const g = map.get(k) || (map.set(k, new Map()), map.get(k)); g.set(dk, (g.get(dk) || 0) + q); };
  const from = past[0].start, to = past[past.length - 1].end;
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    let ch;
    for (const l of e.lines){
      if (!l.item || !l.sq || (loc && l.loc !== loc)) continue;
      if (ch === undefined){ const pid = pnCustOf(e); ch = saleCh(e, pid ? partyById(pid) : null); }
      const o = m.get(l.item) || (m.set(l.item, {ws:0, rt:0}), m.get(l.item)); o[ch] += l.sq; all[ch] += l.sq;
      if (l.loc && l.dept && locById(l.loc) && deptById(l.dept)){ const dk = l.loc + "|" + l.dept, x = itemById(l.item);
        addDim(dim.m, l.item, dk, l.sq); addDim(dim.cat, (x && x.cat) || "", dk, l.sq); addDim(dim.all, "", dk, l.sq); }
    }
  }
  return {m, all, dim};
}
// The share of an item's units expected to sell retail or online: its own last 12 periods, else the similar item's it is
// forecast from, else every item's, else none.
function pnRtShare(x, C){
  const sh = o => o && o.ws + o.rt > 0 ? Math.max(0, Math.min(1, o.rt / (o.ws + o.rt))) : null, it = pnSet().it[x.id] || {};
  return sh(C.mix.m.get(x.id)) ?? (it.like ? sh(C.mix.m.get(it.like)) : null) ?? sh(C.mix.all) ?? 0;
}
// Where an item's sales go: shares by location and department of its units over the last 12 periods, else its category's,
// else every item's, else all on the default location and department. [{loc, dept, s}], shares adding up to 1.
function pnDimShares(x, C){
  const D = C.mix.dim, pick = g => { if (!g) return null; const L = [...g].filter(([, q]) => q > 0), t = L.reduce((a, [, q]) => a + q, 0); return t > 0 ? L.map(([k, q]) => { const [loc, dept] = k.split("|"); return {loc, dept, s:q / t}; }).sort((a, b) => b.s - a.s) : null; };
  const own = pick(D.m.get(x.id)) || pick(D.cat.get(x.cat || "")) || pick(D.all.get(""));
  if (own) return own;
  const d = bkDefaultDims(); return [{loc:C.loc || onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, s:1}];
}
// Splits cents by shares in whole cents; the cents left over go to the largest shares first.
function pnSplit(v, shares){
  const raw = shares.map(sh => v * sh.s), out = raw.map(r => Math.trunc(r)); let left = v - out.reduce((t, n) => t + n, 0);
  const order = raw.map((r, i) => [Math.abs(r - out[i]), i]).sort((a, b) => b[0] - a[0]), step = left < 0 ? -1 : 1;
  for (let j = 0; left !== 0 && j < order.length * 2; j++){ out[order[j % order.length][1]] += step; left -= step; }
  return out;
}
// Prices a unit: the wholesale price for wholesale sales, the MSRP for retail and online sales.
const pnPrices = x => ({ws:x.wholesale || x.price || 0, rt:x.price || x.wholesale || 0});
// Royalty rates: wholesale, and retail (the wholesale one when no retail rate is set).
const pnRates = T => { const wr = +T.wr || 0; return {ws:wr, rt:T.rr == null || T.rr === "" ? wr : +T.rr || 0}; };
// Promotions with an expected sales lift that cover an item, and the lift each gives a period for one channel: the lift times
// the share of the period's days it runs.
function pnPromoLift(x, p, ch){
  let f = 0; const names = [];
  for (const pm of promos()){
    if (!(+pm.lift > 0) || (pm.ch && pm.ch !== ch) || (pm.cat && keyOf(pm.cat) !== keyOf(x.cat)) || ((pm.items || []).length && !pm.items.includes(x.id))) continue;
    const a = pm.from && pm.from > p.start ? pm.from : p.start, b = pm.to && pm.to < p.end ? pm.to : p.end; if (a > b) continue;
    f += (+pm.lift / 100) * (daysBetween(a, b) + 1) / pnDays(p); names.push(`${pm.name} (+${+pm.lift}%)`);
  }
  return {f:1 + f, names};
}
const pnDays = p => daysBetween(p.start, p.end) + 1;
const pnDone = h => h.slice(0, -1);
// The forecast for the next PN_N periods: {f total, ws wholesale, rt retail and online, base (before typing over), method,
// like, typed, promo [names per period]}. Each channel is forecast from its own history (books.plan.byCh, on unless turned
// off; off, the total is forecast and split by pnRtShare), then raised by promotions' expected lift for that channel; a total
// typed over is split between the channels as the worked-out forecast was.
function pnFc(x, C = pnCtx(pnSt().loc)){
  if (C.fc.has(x.id)) return C.fc.get(x.id);
  const S = pnSet(), it = S.it[x.id] || {}, zero = new Array(C.P.past.length).fill(0), byCh = S.byCh !== false;
  let src = x.id, scale = 1, like = null;
  if (it.like && itemById(it.like) && pnDone(C.hist.get(x.id) || zero).filter(v => v).length < 3){
    const pct = it.likePct === "" || it.likePct == null ? 100 : +it.likePct;
    like = itemById(it.like); src = like.id; scale = (isFinite(pct) ? pct : 100) / 100;
  }
  const sc = a => a.map(v => v * scale), methods = [];
  let ws, rt;
  if (byCh){
    const hc = C.histCh.get(src) || {ws:zero, rt:zero}, a = dpForecast(sc(hc.ws), PN_N), b = dpForecast(sc(hc.rt), PN_N);
    ws = a.f; rt = b.f; for (const r of [a, b]) if (r.method !== "No sales yet" && !methods.includes(r.method)) methods.push(r.method);
  } else {
    const r = dpForecast(sc(C.hist.get(src) || zero), PN_N), s = pnRtShare(x, C);
    ws = r.f.map(v => v * (1 - s)); rt = r.f.map(v => v * s); methods.push(r.method);
  }
  const promo = C.P.next.map(() => []);
  C.P.next.forEach((p, i) => {
    if (it.eol && p.start > it.eol){ ws[i] = 0; rt[i] = 0; return; }
    const lw = pnPromoLift(x, p, "ws"), lr = pnPromoLift(x, p, "rt");
    ws[i] *= lw.f; rt[i] *= lr.f; for (const n of [...lw.names, ...lr.names]) if (!promo[i].includes(n)) promo[i].push(n);
  });
  const base = ws.map((v, i) => v + rt[i]), ov = S.ov[x.id] || {}, share = pnRtShare(x, C);
  const f = base.map((v, i) => ov[C.P.next[i].end] != null ? +ov[C.P.next[i].end] : v);
  f.forEach((v, i) => { if (v === base[i]) return; const s = base[i] > 0 ? rt[i] / base[i] : share; rt[i] = v * s; ws[i] = v - rt[i]; });
  const method = like ? `From ${like.code}` : methods.length ? methods.join(" and ") : "No sales yet";
  const out = {f, ws, rt, base, method, like, typed:C.P.next.map(p => ov[p.end] != null), promo};
  C.fc.set(x.id, out); return out;
}
// Units a day on a date (k: "f" total, "ws" or "rt"): the period it falls in (the current one uses the first forecast period's rate).
function pnRate(fc, P, date, k = "f"){
  for (let i = 0; i < P.next.length; i++) if (date <= P.next[i].end) return fc[k][i] / pnDays(P.next[i]);
  const l = P.next.length - 1; return fc[k][l] / pnDays(P.next[l]);
}
// Units forecast from one date to another (both included).
function pnUnits(fc, P, from, to, k = "f"){ let t = 0; for (let d = from; d <= to; d = addDays(d, 1)) t += pnRate(fc, P, d, k); return t; }
const pnItems = () => items().filter(x => !x.inactive);
// Open purchase orders by item: [{date, q, no, id, late}] by the date expected (else ordered + lead time; past ones today).
function pnIncoming(loc){
  const m = new Map(), lead = +dpSet().lead || 0, st = typeof rvStats === "function" ? rvStats() : null;
  for (const o of orders()){
    if (o.kind !== "po" || o.ds || o.wait || ordStatus(o) !== "open" || (loc && o.loc !== loc)) continue;
    const rows = o.rcv && st ? rvRows(o, st).map(r => ({l:r.l, left:r.left})) : ordByLine(o) ? soProgress(o).rows : o.lines.map(l => ({l, left:l.q}));
    for (const r of rows){
      if (!r.l.item || !(r.left > 0)) continue;
      const x = itemById(r.l.item), exp = o.due || addDays(o.date, x && x.lead > 0 ? x.lead : lead);
      (m.get(r.l.item) || (m.set(r.l.item, []), m.get(r.l.item))).push({date:exp < TODAY ? TODAY : exp, late:exp < TODAY, q:r.left, no:o.no, id:o.id, p:r.l.p || 0});
    }
  }
  return m;
}
// Open sales orders by item: [{date, q, no, p}] by their expected date (else the order date; past ones today).
function pnDue(loc){
  const m = new Map();
  for (const o of orders()){
    if (o.kind !== "so" || ordStatus(o) !== "open" || (loc && o.loc !== loc)) continue;
    for (const r of soProgress(o).rows){
      if (!r.l.item || !(r.left > 0) || (typeof fulDs === "function" && fulDs(o, r.l))) continue;
      const d = o.due || o.date;
      (m.get(r.l.item) || (m.set(r.l.item, []), m.get(r.l.item))).push({date:d < TODAY ? TODAY : d, q:r.left, no:o.no, p:o.party});
    }
  }
  return m;
}
// The week-by-week projection for one item.
function pnProj(x, C, inc, due, have, weeks){
  const fc = pnFc(x, C), safetyDays = +dpSet().safety || 0, W = [];
  let s = have, out = -1, low = -1;
  for (let k = 0; k < weeks; k++){
    const from = addDays(TODAY, 7 * k), to = addDays(from, 6), inW = r => r.date >= from && r.date <= to;
    const fcq = pnUnits(fc, C.P, from, to), so = (due || []).filter(inW).reduce((t, r) => t + r.q, 0), dem = Math.max(fcq, so);
    const ins = (inc || []).filter(inW), sup = ins.reduce((t, r) => t + r.q, 0);
    const start = s; s = s + sup - dem;
    const safety = pnRate(fc, C.P, from) * safetyDays;
    if (out < 0 && s < -1e-9) out = k;
    if (low < 0 && s < safety - 1e-9) low = k;
    W.push({from, to, start, fcq, so, dem, sup, ins, end:s, safety});
  }
  const avg = W.slice(0, 13).reduce((t, w) => t + w.dem, 0) / Math.min(13, weeks);
  const late = out >= 0 ? (inc || []).filter(r => r.date > W[out].to) : [];
  return {x, fc, W, have, out, low, wos:avg > 0 ? have / avg : null, late, any:have > 0 || avg > 0 || (inc || []).length > 0};
}
function pnProjRows(){
  const S = pnSt(), C = pnCtx(S.loc), inc = pnIncoming(S.loc), due = pnDue(S.loc), stock = stockByItem(TODAY, S.loc), q = keyOf(S.q), weeks = pnSet().weeks;
  return pnItems().filter(x => !q || keyOf(`${x.code} ${x.name} ${x.cat || ""}`).includes(q))
    .map(x => pnProj(x, C, inc.get(x.id), due.get(x.id), (stock.get(x.id) || {q:0}).q, weeks))
    .filter(r => r.any && (!S.probs || r.low >= 0))
    .sort((a, b) => (a.out < 0 ? 1e9 : a.out) - (b.out < 0 ? 1e9 : b.out) || (a.low < 0 ? 1e9 : a.low) - (b.low < 0 ? 1e9 : b.low) || byCodeStr(a.x, b.x));
}
const pnQ = v => fmtQty(Math.round(v * 10) / 10);
function pnFilters(withProbs){
  const S = pnSt();
  return `<div class="row">
    <label>Location<select data-pn="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
    <label>Search<input data-pn="q" value="${esc(S.q)}" placeholder="SKU, name or category" style="max-width:14em"></label>
    ${withProbs ? `<label>Weeks<select data-pn="weeks">${[13, 26].map(n => `<option value="${n}" ${pnSet().weeks === n ? "selected" : ""}>${n}</option>`).join("")}</select></label>
    <label class="check" style="align-self:end"><input type="checkbox" data-pn="probs" ${S.probs ? "checked" : ""}> Only items running short</label>` : ""}</div>`;
}
const pnMsg = () => { const S = pnSt(); return S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""; };
const pnNoItems = () => emptyState("No items yet", "Planning works from your items’ sales, stock and orders. Add items under Inventory first.", `<button class="btn primary" data-act="go" data-view="inventory">Inventory</button>`);
function renderStockProjection(){
  if (!pnItems().length) return `<section class="panel">${pnNoItems()}</section>`;
  const S = pnSt(), rows = pnProjRows(), weeks = pnSet().weeks, w0 = rows[0] ? rows[0].W : [];
  const cell = (w, r) => `<td class="amt pn-c ${w.end < -1e-9 ? "pn-out" : w.end < w.safety - 1e-9 ? "pn-low" : ""}" title="Week of ${esc(fmtDate(w.from))}: starts ${pnQ(w.start)}, in ${pnQ(w.sup)}, out ${pnQ(w.dem)}">${pnQ(w.end)}</td>`;
  const body = rows.map(r => { const open = S.open === "p:" + r.x.id;
    const st = r.out >= 0 ? stPill(`Runs out week of ${fmtDate(r.W[r.out].from)}`, "bad") : r.low >= 0 ? stPill(`Below safety week of ${fmtDate(r.W[r.low].from)}`, "warn") : stPill("Covered", "ok");
    return `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td>
      <td class="l"><button class="linkish" data-act="pn-open" data-id="p:${r.x.id}" aria-expanded="${open}">${esc(r.x.name)}</button></td>
      <td>${st}${r.late.length ? ` ${stPill(`${r.late.length === 1 ? "A PO arrives" : `${r.late.length} POs arrive`} too late`, "warn")}` : ""}</td>
      <td class="amt">${pnQ(r.have)}</td><td class="amt">${r.wos == null ? "–" : (Math.round(r.wos * 10) / 10).toFixed(1)}</td>${r.W.map(w => cell(w, r)).join("")}</tr>
      ${open ? `<tr><td></td><td colspan="${4 + weeks}">${pnProjDetail(r)}</td></tr>` : ""}`; }).join("");
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">Each item’s stock week by week: what’s on hand now, plus purchase orders on the week they’re expected (their Expected date, else the order date plus the lead time; overdue ones this week), less demand. A week’s demand is the larger of the forecast and the sales orders due that week, so orders already in aren’t counted twice. Amber is below safety stock (${esc(String(dpSet().safety))} days of sales, set on Demand planning), red is out of stock. Weeks of supply is on hand over the average weekly demand.</p>
      ${pnFilters(true)}
      ${rows.length ? `<div class="st-wrap"><table class="aging pn-grid"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Status</th><th class="amt">On hand</th><th class="amt">Weeks of supply</th>${w0.map(w => `<th class="amt">${esc(fmtDate(w.from, true))}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`
        : `<p class="hint" style="margin:0">${S.probs ? "Nothing runs short in these weeks." : "No items with stock, sales or orders match."}</p>`}
    </section></div>`;
}
function pnProjDetail(r){
  return `<div class="st-wrap"><table class="aging" style="margin:6px 0"><thead><tr><th class="l">Week of</th><th class="amt">Start</th><th class="amt">Forecast</th><th class="amt">Sales orders due</th><th class="amt">Demand</th><th class="amt">Arriving</th><th class="l">Purchase orders</th><th class="amt">End</th><th class="amt">Safety</th></tr></thead><tbody>
    ${r.W.map(w => `<tr><td class="l">${esc(fmtDate(w.from))}</td><td class="amt">${pnQ(w.start)}</td><td class="amt">${pnQ(w.fcq)}</td><td class="amt">${w.so ? pnQ(w.so) : "–"}</td><td class="amt">${pnQ(w.dem)}</td><td class="amt">${w.sup ? pnQ(w.sup) : "–"}</td>
      <td class="l">${w.ins.map(i => `<button class="linkish" data-act="po-view" data-id="${i.id}">${esc(i.no)}</button>${i.late ? " (overdue)" : ""}`).join(", ")}</td><td class="amt">${pnQ(w.end)}</td><td class="amt">${pnQ(w.safety)}</td></tr>`).join("")}</tbody></table></div>
    <p class="hint" style="margin:0">${esc(r.fc.method)} forecast${r.fc.typed.some(Boolean) ? ", with periods typed over" : ""}. Change it under Forecasts and accuracy.</p>`;
}
/* ----- Forecasts and accuracy ----- */
// Each of the last n ended periods forecast from the history before it: [{a actual, f forecast}].
function pnAcc(h, n = 6){
  const done = pnDone(h), out = [];
  for (let j = n; j >= 1; j--){ const t = done.length - j; if (t < 1) continue; out.push({a:done[t], f:dpForecast([...done.slice(0, t), 0], 1).f[0]}); }
  return out;
}
function pnAccSum(list){
  const a = list.reduce((t, r) => t + r.a, 0), e = list.reduce((t, r) => t + Math.abs(r.f - r.a), 0), b = list.reduce((t, r) => t + r.f - r.a, 0);
  return a > 0 ? {err:e / a, bias:b / a, a} : null;
}
const pnPct = v => v == null ? "–" : `${Math.round(v * 100)}%`;
function renderPlanForecasts(){
  if (!pnItems().length) return `<section class="panel">${pnNoItems()}</section>`;
  const S = pnSt(), C = pnCtx(S.loc), q = keyOf(S.q), N = 6, set = pnSet();
  const list = pnItems().filter(x => !q || keyOf(`${x.code} ${x.name} ${x.cat || ""}`).includes(q)).sort(byCodeStr);
  const all = [];
  const body = list.map(x => {
    const fc = pnFc(x, C), h = C.hist.get(x.id) || [], acc = pnAcc(h), A = pnAccSum(acc); all.push(...acc);
    const it = set.it[x.id] || {}, open = S.open === "f:" + x.id;
    const cells = C.P.next.slice(0, N).map((p, i) => `<td class="amt${fc.promo[i].length ? " pn-promo" : ""}"${fc.promo[i].length ? ` title="${esc(`Promotions: ${fc.promo[i].join(", ")}`)}"` : ""}><input class="amt${fc.typed[i] ? " pn-typed" : ""}" data-pnov="${x.id}" data-end="${p.end}" value="${fc.typed[i] ? esc(fmtQty(fc.f[i])) : ""}" placeholder="${esc(pnQ(fc.base[i]))}" inputmode="decimal" style="width:5.5em" aria-label="Forecast for ${esc(x.code)}, ${esc(p.label)}"></td>`).join("");
    return `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code)}</button></td>
      <td class="l"><button class="linkish" data-act="pn-open" data-id="f:${x.id}" aria-expanded="${open}">${esc(x.name)}</button>${it.eol ? ` ${stPill(`Ends ${fmtDate(it.eol)}`, "muted")}` : ""}</td>
      <td class="l">${esc(fc.method)}</td><td class="amt">${dpSpark(pnDone(h))}</td>${cells}
      <td class="amt" title="${A ? `Forecast against actual over ${acc.length} periods` : ""}">${A ? pnPct(A.err) : "–"}</td><td class="amt">${A ? (A.bias > 0 ? "+" : "") + pnPct(A.bias) : "–"}</td></tr>
      ${open ? `<tr><td></td><td colspan="${5 + N + 1}">${pnItemSettings(x, it, acc, C, fc)}</td></tr>` : ""}`; }).join("");
  const T = pnAccSum(all);
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">The forecast for each item, by period. The grey number is the forecast worked out from sales, wholesale and retail and online each from their own sales, raised by any promotion with an expected sales lift (marked, with its name on the box); type over it for a promotion or a big order you expect, and clear the box to go back. Select an item to forecast it from a similar item while it has little history, or to set the date it ends. Error is how far each of the last 6 periods’ forecast, worked out from the sales before it, was from what sold (total difference over units sold); bias is whether it ran high (+) or low (−).</p>
      ${pnFilters(false)}
      <label class="check"><input type="checkbox" data-pn="bych" ${set.byCh !== false ? "checked" : ""}> Forecast wholesale and retail and online separately</label>
      ${T ? `<p style="margin:0"><strong>All items, last 6 periods:</strong> error ${pnPct(T.err)}, bias ${T.bias > 0 ? "+" : ""}${pnPct(T.bias)}, on ${pnQ(T.a)} units sold.</p>` : ""}
      ${list.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Method</th><th class="amt">Last 2 years</th>${C.P.next.slice(0, N).map(p => `<th class="amt">${esc(fmtDate(p.end, true))}</th>`).join("")}<th class="amt">Error</th><th class="amt">Bias</th></tr></thead><tbody>${body}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No items match.</p>`}
    </section></div>`;
}
function pnItemSettings(x, it, acc, C, fc){
  const N = 6, nx = C.P.next.slice(0, N), others = pnItems().filter(y => y.id !== x.id).sort(byCodeStr);
  return `<div class="row" style="margin:6px 0">
      <label>Forecast from a similar item<select data-pnit="like" data-id="${x.id}"><option value="">No, its own sales</option>${others.map(y => `<option value="${y.id}" ${it.like === y.id ? "selected" : ""}>${esc(y.code)} ${esc(y.name)}</option>`).join("")}</select></label>
      <label>At this percentage of its sales<input data-pnit="likePct" data-id="${x.id}" value="${esc(it.likePct ?? "")}" placeholder="100" inputmode="decimal" style="max-width:7em"></label>
      <label>Ends on (no forecast after)${dateBox(`data-pnit="eol" data-id="${x.id}"`, it.eol || "")}</label></div>
    <table class="aging pn-ch"><thead><tr><th class="l">By channel</th>${nx.map(p => `<th class="amt">${esc(fmtDate(p.end, true))}</th>`).join("")}</tr></thead><tbody>
      <tr><td class="l">Wholesale</td>${nx.map((p, i) => `<td class="amt">${pnQ(fc.ws[i])}</td>`).join("")}</tr>
      <tr><td class="l">Retail and online</td>${nx.map((p, i) => `<td class="amt">${pnQ(fc.rt[i])}</td>`).join("")}</tr>
      <tr><td class="l">Promotions</td>${nx.map((p, i) => `<td class="amt">${fc.promo[i].length ? esc(fc.promo[i].join(", ")) : "–"}</td>`).join("")}</tr></tbody></table>
    <p class="hint" style="margin:0">A similar item’s sales are used while this one has sold in fewer than 3 periods. ${acc.length ? `Last ${acc.length} periods, forecast against sold: ${acc.map(r => `${pnQ(r.f)} / ${pnQ(r.a)}`).join(", ")}.` : "No ended periods to check the forecast against yet."}</p>`;
}
/* ----- Open-to-buy ----- */
function pnCost(x, stock, last){ const c = itemUnitCost(x, stock.get(x.id)); return c != null ? c : buyCost(x, TODAY, (last.get(x.id) || {}).cost) || 0; }
// By category and the next n periods, at cost: {cats:[{name, per:[{sales, end, begin, ord, otb}]}], tot}.
function pnOtb(n = 6){
  const S = pnSt(), C = pnCtx(S.loc), stock = stockByItem(TODAY, S.loc), last = ordLastBuys(), inc = pnIncoming(S.loc), cover = +pnSet().cover || 0;
  const P = C.P.next.slice(0, n), firstStart = P[0].start, by = new Map();
  for (const x of pnItems()){
    const fc = pnFc(x, C), cost = pnCost(x, stock, last), cat = x.cat || "No category";
    const g = by.get(cat) || (by.set(cat, {name:cat, sales:new Array(n + 1).fill(0), ord:new Array(n).fill(0), stock:0, pre:0, rest:0}), by.get(cat));
    for (let i = 0; i <= n && i < C.P.next.length; i++) g.sales[i] += fc.f[i] * cost;
    g.stock += (stock.get(x.id) || {v:0}).v;
    g.rest += pnUnits(fc, C.P, TODAY, addDays(firstStart, -1)) * cost;
    for (const r of inc.get(x.id) || []){ const v = r.q * (r.p || cost); if (r.date < firstStart) g.pre += v; else { const i = P.findIndex(p => r.date <= p.end); if (i >= 0) g.ord[i] += v; } }
  }
  const cats = [...by.values()].sort((a, b) => nameCmp(a.name, b.name)).map(g => {
    let begin = Math.max(0, g.stock + g.pre - g.rest); const per = [];
    for (let i = 0; i < n; i++){ const end = cover * g.sales[i + 1], otb = g.sales[i] + end - begin - g.ord[i]; per.push({sales:g.sales[i], end, begin, ord:g.ord[i], otb}); begin = end; }
    return {name:g.name, per};
  }).filter(g => g.per.some(p => Math.round(p.sales) || Math.round(p.begin) || Math.round(p.ord)));
  const tot = P.map((_, i) => ["sales", "end", "begin", "ord", "otb"].reduce((o, k) => (o[k] = cats.reduce((t, g) => t + g.per[i][k], 0), o), {}));
  return {P, cats, tot, cover};
}
function renderOpenToBuy(){
  if (!pnItems().length) return `<section class="panel">${pnNoItems()}</section>`;
  const S = pnSt(), D = pnOtb(), m = v => money(Math.round(v), false);
  const block = (name, per, cls = "") => `<tr class="${cls}"><td class="l"><strong>${esc(name)}</strong></td>${per.map(p => `<td class="amt ${Math.round(p.otb) < 0 ? "pn-neg" : ""}">${m(p.otb)}</td>`).join("")}</tr>
    ${S.open === "o:" + name || cls ? ["sales", "Planned sales at cost", "end", "Stock to hold at the end", "begin", "Stock at the start", "ord", "On order"].reduce((h, k, i, a) => i % 2 ? h : h + `<tr class="pn-sub"><td class="l">${a[i + 1]}</td>${per.map(p => `<td class="amt">${m(p[k])}</td>`).join("")}</tr>`, "") : ""}`;
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">How much more you can buy in each period, at cost, by item category: planned sales plus the stock to hold at the end, less the stock at the start and what’s already on order for that period. A negative amount (red) is bought ahead of plan. Planned sales are the forecast at each item’s cost; the first period starts from stock on hand plus orders due before it, less the forecast for the rest of this period, and each later period from the stock planned at the end of the one before.</p>
      <div class="row"><label>Location<select data-pn="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
        <label>Stock to hold at each period end, in periods of sales<input data-pnc="cover" value="${esc(String(D.cover))}" inputmode="decimal" style="max-width:7em"></label></div>
      ${D.cats.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Open to buy</th>${D.P.map(p => `<th class="amt">${esc(p.label)}</th>`).join("")}</tr></thead><tbody>
        ${D.cats.map(g => block(g.name, g.per).replace(`<strong>${esc(g.name)}</strong>`, `<button class="linkish" data-act="pn-open" data-id="o:${esc(g.name)}">${esc(g.name)}</button>`)).join("")}
        ${block("All categories", D.tot, "tot")}</tbody></table></div>` : `<p class="hint" style="margin:0">No forecast sales, stock or orders to plan from.</p>`}
    </section></div>`;
}
/* ----- Key customers ----- */
const pnCustOf = e => { const c = e.lines.find(k => k.p && subOf(k.a) === "ar") || e.lines.find(k => k.p); return c ? c.p : ""; };
// Units sold per customer and item per past period: Map pid -> Map item -> array.
function pnCustHist(past, loc){
  const m = new Map(), from = past[0].start, to = past[past.length - 1].end;
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    let pid;
    for (const l of e.lines){
      if (!l.item || !l.sq || (loc && l.loc !== loc)) continue;
      if (pid === undefined) pid = pnCustOf(e);
      if (!pid) continue;
      const i = past.findIndex(p => e.date >= p.start && e.date <= p.end); if (i < 0) continue;
      const pm = m.get(pid) || (m.set(pid, new Map()), m.get(pid)), a = pm.get(l.item) || (pm.set(l.item, new Array(past.length).fill(0)), pm.get(l.item));
      a[i] += l.sq;
    }
  }
  return m;
}
function pnCustData(){
  const S = pnSt(), C = pnCtx(S.loc), H = pnCustHist(C.P.past, S.loc), due = pnDue(S.loc), keys = pnSet().keys.filter(id => partyById(id));
  const total12 = [...C.hist.values()].reduce((t, h) => t + pnDone(h).slice(-12).reduce((a, v) => a + v, 0), 0);
  return keys.map(pid => {
    const p = partyById(pid), pm = H.get(pid) || new Map(), ids = new Set(pm.keys());
    for (const [item, rs] of due) if (rs.some(r => r.p === pid)) ids.add(item);
    const rows = [...ids].map(itemById).filter(Boolean).sort(byCodeStr).map(x => {
      const h = pm.get(x.id) || new Array(C.P.past.length).fill(0), f = dpForecast(h, 3).f, ord = (due.get(x.id) || []).filter(r => r.p === pid).reduce((t, r) => t + r.q, 0);
      return {x, h, sold12:pnDone(h).slice(-12).reduce((t, v) => t + v, 0), f, ord, over:ord > f.reduce((t, v) => t + v, 0) + 1e-9};
    });
    const sold12 = rows.reduce((t, r) => t + r.sold12, 0);
    return {p, rows, sold12, f3:rows.reduce((t, r) => t + r.f.reduce((a, v) => a + v, 0), 0), ord:rows.reduce((t, r) => t + r.ord, 0), share:total12 > 0 ? sold12 / total12 : null};
  });
}
function renderPlanCustomers(){
  const S = pnSt(), set = pnSet(), D = pnCustData(), C = pnCtx(S.loc), nx = C.P.next.slice(0, 3);
  const avail = pickParties("customer").filter(p => !set.keys.includes(p.id));
  const sum = D.map(c => `<tr><td class="l"><button class="linkish" data-act="pn-open" data-id="c:${c.p.id}">${esc(c.p.name)}</button></td><td class="amt">${pnQ(c.sold12)}</td><td class="amt">${pnPct(c.share)}</td><td class="amt">${pnQ(c.f3)}</td><td class="amt">${c.ord ? pnQ(c.ord) : "–"}</td>
    <td>${c.rows.some(r => r.over) ? stPill("Orders over forecast", "warn") : ""}</td><td class="l"><button class="btn mini-btn" data-act="pn-key-del" data-id="${c.p.id}">Remove</button></td></tr>`).join("");
  const sel = D.find(c => S.open === "c:" + c.p.id);
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">Plan your biggest customers on their own: each one’s sales of every item over the last 12 periods, a forecast from their own history, and what’s on their open sales orders. An item whose open orders are more than the customer’s forecast for the next 3 periods is flagged: demand is running ahead, so check stock under Stock projection.</p>
      <div class="row"><label>Add a key customer<select data-pn="addkey"><option value="">Choose a customer</option>${avail.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></label></div>
      ${D.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Customer</th><th class="amt">Units, 12 periods</th><th class="amt">Share of units</th><th class="amt">Forecast, next 3 periods</th><th class="amt">On open orders</th><th></th><th></th></tr></thead><tbody>${sum}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No key customers yet. Add the ones you plan separately, such as Amazon or your largest wholesale accounts.</p>`}
    </section>
    ${sel ? `<section class="panel stack"><h2>${esc(sel.p.name)}</h2>${sel.rows.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="amt">Last 2 years</th><th class="amt">Units, 12 periods</th>${nx.map(p => `<th class="amt">Forecast ${esc(fmtDate(p.end, true))}</th>`).join("")}<th class="amt">On open orders</th><th></th></tr></thead><tbody>
      ${sel.rows.map(r => `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}</td><td class="amt">${dpSpark(pnDone(r.h))}</td><td class="amt">${pnQ(r.sold12)}</td>${r.f.map(v => `<td class="amt">${pnQ(v)}</td>`).join("")}<td class="amt">${r.ord ? pnQ(r.ord) : "–"}</td><td>${r.over ? stPill("Over forecast", "warn") : ""}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="hint" style="margin:0">${esc(sel.p.name)} hasn’t bought any items in the last two years and has no open orders.</p>`}</section>` : ""}
  </div>`;
}
/* ----- Licensing ----- */
// Per licensor: the royalty year, earned so far, forecast for the rest of it, the minimum, and stock the forecast won't sell
// before the sell-off ends.
function pnLicData(){
  const C = pnCtx(""), stock = stockByItem(TODAY), on = ordOnOrder(), out = [];
  for (const L0 of licensors()){
    const L = royLicRec(L0.name), its = pnItems().filter(x => { const T = licTermsOn(x, TODAY); return T.lic === "lic" && keyOf(T.licensor || "") === keyOf(L.name); });
    const y = royYear(L, TODAY), earned = royEarned(L.name, y.start, TODAY), se = licSellEnd(L);
    let rest = 0; const left = [];
    for (const x of its){
      const fc = pnFc(x, C), T = licTermsOn(x, TODAY), pr = pnPrices(x), rt = pnRates(T);
      const end = L.end && licSellEnd(L) < y.end ? licSellEnd(L) : y.end;
      if (end > TODAY) rest += (pnUnits(fc, C.P, addDays(TODAY, 1), end, "ws") * pr.ws * rt.ws + pnUnits(fc, C.P, addDays(TODAY, 1), end, "rt") * pr.rt * rt.rt) / 100;
      if (se && se >= TODAY){
        const have = (stock.get(x.id) || {q:0}).q + (on.get(x.id) || 0), sell = pnUnits(fc, C.P, TODAY, se);
        if (have - sell > 0.5) left.push({x, have, sell, left:have - sell});
      } else if (se && se < TODAY){ const have = (stock.get(x.id) || {q:0}).q + (on.get(x.id) || 0); if (have > 0) left.push({x, have, sell:0, left:have}); }
    }
    const proj = earned + Math.round(rest), mg = +L.mg || 0;
    if (!its.length && !mg && !earned) continue;
    out.push({L, y, earned, rest:Math.round(rest), proj, mg, short:mg > 0 ? Math.max(0, mg - proj) : 0, se, left, n:its.length});
  }
  return out.sort((a, b) => nameCmp(a.L.name, b.L.name));
}
function renderPlanLicensing(){
  const D = pnLicData(), m = v => money(v, false);
  const lefts = D.flatMap(d => d.left.map(r => ({...r, d}))).sort((a, b) => b.left - a.left);
  return `<div class="stack">${pnMsg()}
    <section class="panel stack"><h2>Royalties against minimums</h2>
      <p class="hint" style="margin:0">Royalties earned so far in each licensor’s royalty year, plus the forecast for the rest of it (forecast units at the wholesale price and rate for wholesale sales, and at the MSRP and retail rate for retail and online sales, split by each item’s sales over the last 12 periods, up to the end of the year or of selling under the license), against the yearly minimum. A shortfall is what you’d pay on top at the year end if sales follow the forecast.</p>
      ${D.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Licensor</th><th class="l">Royalty year</th><th class="amt">Earned so far</th><th class="amt">Forecast, rest of year</th><th class="amt">Projected year</th><th class="amt">Yearly minimum</th><th class="amt">Shortfall</th><th></th></tr></thead><tbody>
        ${D.map(d => `<tr><td class="l">${esc(d.L.name)}</td><td class="l">${esc(fmtDate(d.y.start))} to ${esc(fmtDate(d.y.end))}</td><td class="amt">${m(d.earned)}</td><td class="amt">${m(d.rest)}</td><td class="amt">${m(d.proj)}</td><td class="amt">${d.mg ? m(d.mg) : "–"}</td><td class="amt">${d.short ? m(d.short) : "–"}</td>
          <td>${d.mg ? (d.short ? stPill("Short of the minimum", "warn") : stPill("Meets the minimum", "ok")) : ""}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No licensors with licensed items, a minimum or royalties this year.</p>`}
    </section>
    <section class="panel stack"><h2>Stock left when licenses end</h2>
      <p class="hint" style="margin:0">Items whose stock on hand and on order is more than the forecast sells before selling under the license ends (its end date plus the sell-off days). Buy less, or plan to clear the rest.</p>
      ${lefts.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Licensor</th><th class="l">Selling ends</th><th class="amt">On hand and on order</th><th class="amt">Forecast to sell</th><th class="amt">Left over</th></tr></thead><tbody>
        ${lefts.map(r => `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}</td><td class="l">${esc(r.d.L.name)}</td><td class="l">${esc(fmtDate(r.d.se))}${r.d.se < TODAY ? " (ended)" : ""}</td><td class="amt">${pnQ(r.have)}</td><td class="amt">${pnQ(r.sell)}</td><td class="amt pn-neg">${pnQ(r.left)}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No licensed stock is forecast to be left when its license ends.</p>`}
    </section></div>`;
}
/* ----- Plan to budget ----- */
// By the next n periods: revenue (wholesale units at the wholesale price, the rest at the MSRP), cost of sales, purchases (on order plus open to
// buy above zero) and the stock planned at each period end; plus revenue and cost by account for making a forecast.
function pnMoney(n = 6){
  const S = pnSt(), C = pnCtx(S.loc), stock = stockByItem(TODAY, S.loc), last = ordLastBuys(), O = pnOtb(n), P = C.P.next.slice(0, n);
  const per = P.map(p => ({p, rev:0, cogs:0})), acct = new Map();
  for (const x of pnItems()){
    const fc = pnFc(x, C), pr = pnPrices(x), cost = pnCost(x, stock, last), sh = pnDimShares(x, C);
    P.forEach((p, i) => {
      const rv = Math.round(fc.ws[i] * pr.ws + fc.rt[i] * pr.rt), cg = Math.round(fc.f[i] * cost); per[i].rev += rv; per[i].cogs += cg;
      for (const [a, v] of [[x.sales, rv], [x.cogs, cg]]) if (a && v) pnSplit(v, sh).forEach((part, j) => { if (!part) return; const k = `${a}|${sh[j].loc}|${sh[j].dept}|${p.end}`; acct.set(k, (acct.get(k) || 0) + part); });
    });
  }
  per.forEach((r, i) => { r.gm = r.rev - r.cogs; r.buy = Math.round(O.tot[i].ord + Math.max(0, O.tot[i].otb)); r.end = Math.round(O.tot[i].end); });
  return {per, acct, P};
}
function pnMakeForecast(){
  const S = pnSt(), fy = fiscalYearOf(TODAY), M = pnMoney(PN_N);
  if ([...M.acct.keys()].some(k => { const [, loc, dept] = k.split("|"); return !locById(loc) || !deptById(dept); })){ S.msg = "Add a location and a department first: every forecast amount belongs to one of each."; S.bad = true; render(); return; }
  let name = `Demand plan ${fmtDate(TODAY)}`;
  for (let i = 2; rfList().some(b => b.fy === fy.start && keyOf(b.name) === keyOf(name)); i++) name = `Demand plan ${fmtDate(TODAY)} (${i})`;
  const b = {id:"b" + uid(), name, fy:fy.start, fc:true, at:TODAY, lines:[], plan:true};
  rfSync(b); rfFill(b, {how:"run", n:"3", pct:""});
  const k = rfEnded(fy), accts = new Set([...M.acct.keys()].map(s => s.split("|")[0]));
  // The plan's item accounts replace the run rate in the periods it covers; other accounts keep the run rate.
  const idx = fy.months.map(m => M.P.findIndex(p => p.end === m.end));
  for (const l of b.lines) if (accts.has(l.a)) for (let i = k; i < 12; i++) if (idx[i] >= 0) l.m[i] = 0;
  const map = rfLineMap(b);
  for (const [key, v] of M.acct){ const [a, loc, dept, end] = key.split("|"), i = fy.months.findIndex(m => m.end === end); if (i < k || i < 0 || !acctById(a)) continue; rfLine(b, map, `${a}|${loc}|${dept}`).m[i] += v; }
  b.lines = b.lines.filter(l => l.m.some(v => v));
  budgets().push(b); rfKey = "";
  S.msg = `Made the forecast ${name} for ${fy.label}: actual results so far, your item sales and cost of sales from the plan by location and department, and other accounts at the average of the last 3 periods. Open it under Budgets, Forecasts.`; S.bad = false;
  persist(); render();
}
function renderPlanMoney(){
  if (!pnItems().length) return `<section class="panel">${pnNoItems()}</section>`;
  const M = pnMoney(), m = v => money(v, false), row = (label, k, cls = "") => `<tr class="${cls}"><td class="l">${label}</td>${M.per.map(r => `<td class="amt">${m(r[k])}</td>`).join("")}<td class="amt">${k === "end" ? m(M.per[M.per.length - 1].end) : m(M.per.reduce((t, r) => t + r[k], 0))}</td></tr>`;
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">What the plan means in money, by period: revenue at the wholesale price for wholesale sales and the MSRP for retail and online sales (Retail customers, Shopify, Amazon Seller Central and sales receipts with no customer), split by each item’s sales over the last 12 periods, cost of sales at its cost, purchases (what’s on order plus the open-to-buy) and the stock planned at each period end. Make a forecast from it to compare with your budget: it takes actual results for the ended periods, these item sales and costs for the periods the plan covers, and the average of the last 3 periods for every other account.</p>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l"></th>${M.P.map(p => `<th class="amt">${esc(p.label)}</th>`).join("")}<th class="amt">Total</th></tr></thead><tbody>
        ${row("Revenue", "rev")}${row("Cost of sales", "cogs")}${row("<strong>Gross margin</strong>", "gm", "tot")}${row("Purchases", "buy")}${row("Stock at the end", "end")}</tbody></table></div>
      <div class="form-foot" style="margin:0"><span class="hint">Each item’s amounts are split by location and department the way its sales were over the last 12 periods (an item with none follows its category, then all items).</span><button class="btn primary" data-act="pn-forecast">Make a forecast from the plan</button></div>
    </section></div>`;
}
/* ----- Plan versions: books.planVers [{id, name, at, ends, f {item: [units by period]}, money [{end, rev, cogs, buy, stock}],
   otb [{end, sales, otb}], ov, it}], the whole company's plan as it stood, newest first, at most PN_VER_MAX. ----- */
const PN_VER_MAX = 24;
const pnVers = () => books.planVers || (books.planVers = []);
function pnVerCapture(){
  const S = pnSt(), loc = S.loc; S.loc = "";
  try {
    const C = pnCtx(""), M = pnMoney(6), O = pnOtb(6), set = pnSet(), f = {};
    for (const x of pnItems()){ const fc = pnFc(x, C); if (fc.f.some(v => v)) f[x.id] = fc.f.map(v => Math.round(v * 100) / 100); }
    return {ends:C.P.next.map(p => p.end), f,
      money:M.per.map(r => ({end:r.p.end, rev:r.rev, cogs:r.cogs, buy:r.buy, stock:r.end})),
      otb:O.P.map((p, i) => ({end:p.end, sales:Math.round(O.tot[i].sales), otb:Math.round(O.tot[i].otb)})),
      ov:JSON.parse(JSON.stringify(set.ov || {})), it:JSON.parse(JSON.stringify(set.it || {}))};
  } finally { S.loc = loc; }
}
function pnVerKeep(name){
  const v = {id:uid(), name:String(name || "").trim() || `Plan of ${fmtDate(TODAY)}`, at:TODAY, ...pnVerCapture()};
  const L = pnVers(); L.unshift(v); if (L.length > PN_VER_MAX) L.length = PN_VER_MAX;
  return v;
}
const pnVerGet = id => id === "now" ? {id:"now", name:"The plan now", at:TODAY, ...pnVerCapture()} : pnVers().find(v => v.id === id) || null;
// Compares two plans over the period ends both cover: money and open-to-buy by period, and each item's units with the change.
function pnVerCompare(A, B){
  const ends = A.ends.filter(e => B.ends.includes(e)), mA = new Map(A.money.map(r => [r.end, r])), mB = new Map(B.money.map(r => [r.end, r]));
  const oA = new Map(A.otb.map(r => [r.end, r])), oB = new Map(B.otb.map(r => [r.end, r]));
  const money = ends.filter(e => mA.has(e) && mB.has(e)).map(e => ({end:e, a:mA.get(e), b:mB.get(e), oa:oA.get(e), ob:oB.get(e)}));
  const ix = (P, e) => P.ends.indexOf(e), items = [];
  for (const id of new Set([...Object.keys(A.f), ...Object.keys(B.f)])){
    const sum = P => ends.reduce((t, e) => t + ((P.f[id] || [])[ix(P, e)] || 0), 0), a = sum(A), b = sum(B);
    if (Math.round(a * 100) || Math.round(b * 100)) items.push({id, x:itemById(id), a, b, d:b - a});
  }
  items.sort((p, q) => Math.abs(q.d) - Math.abs(p.d) || (p.x ? p.x.code : "").localeCompare(q.x ? q.x.code : ""));
  return {ends, money, items};
}
function renderPlanVersions(){
  if (!pnItems().length) return `<section class="panel">${pnNoItems()}</section>`;
  const S = pnSt(), L = pnVers(), V = S.ver || (S.ver = {a:"", b:"now", name:""});
  if (V.a && !L.some(v => v.id === V.a)) V.a = "";
  if (V.b !== "now" && !L.some(v => v.id === V.b)) V.b = "now";
  const tot = (v, k) => v.money.reduce((t, r) => t + r[k], 0), units = v => Object.values(v.f).reduce((t, a) => t + a.reduce((s, n) => s + n, 0), 0);
  const list = L.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Version</th><th class="l">Kept</th><th class="l">Periods</th><th class="amt">Revenue, 6 periods</th><th class="amt">Units, 12 periods</th><th class="amt">Typed over</th><th></th></tr></thead><tbody>
      ${L.map(v => `<tr><td class="l">${esc(v.name)}</td><td class="l">${esc(fmtDate(v.at))}</td><td class="l">${esc(fmtDate(v.ends[0], true))} to ${esc(fmtDate(v.ends[v.ends.length - 1], true))}</td>
        <td class="amt">${money(tot(v, "rev"), false)}</td><td class="amt">${pnQ(units(v))}</td><td class="amt">${Object.keys(v.ov || {}).length}</td>
        <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="pn-ver-cmp" data-id="${v.id}">Compare</button>`, [rmItem("pn-ver-use", v.id, "Use its typed forecasts and item settings"), rmItem("pn-ver-del", v.id, "Delete", "", "danger")], `More actions for ${esc(v.name)}`)}</td></tr>`).join("")}</tbody></table></div>`
    : emptyState("No versions kept yet", "Keep a version before you change the plan, then compare the plan with it later.", "");
  let cmp = "";
  const A = V.a && pnVerGet(V.a), B = A && pnVerGet(V.b);
  if (A && B){
    const C = pnVerCompare(A, B), m = v => money(v, false), dl = (a, b) => { const d = b - a; return `<td class="amt${d < 0 ? " pn-neg" : ""}">${d > 0 ? "+" : ""}${m(d)}</td>`; };
    const dq = d => `<td class="amt${d < -0.005 ? " pn-neg" : ""}">${d > 0.005 ? "+" : ""}${pnQ(d)}</td>`;
    const opts = sel => `<option value="now" ${sel === "now" ? "selected" : ""}>The plan now</option>${L.filter(v => v.id !== V.a).map(v => `<option value="${v.id}" ${sel === v.id ? "selected" : ""}>${esc(v.name)} (${esc(fmtDate(v.at))})</option>`).join("")}`;
    const T = k => C.money.reduce((t, r) => [t[0] + r.a[k], t[1] + r.b[k]], [0, 0]), shown = C.items.slice(0, 50);
    const mrow = (label, k) => { const t = T(k); return `<tr><td class="l">${label}</td><td class="amt">${m(t[0])}</td><td class="amt">${m(t[1])}</td>${dl(t[0], t[1])}</tr>`; };
    cmp = `<section class="panel stack">
      <h2>${esc(A.name)} compared with ${esc(B.name)}</h2>
      <div class="row"><label>Compare with<select data-pn="vercmp">${opts(V.b)}</select></label></div>
      ${C.ends.length ? `<p class="hint" style="margin:0">Over the periods both cover: ${esc(fmtDate(C.ends[0], true))} to ${esc(fmtDate(C.ends[C.ends.length - 1], true))}. Periods that have ended since the version was kept aren’t compared.</p>
      ${C.money.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l"></th><th class="amt">${esc(A.name)}</th><th class="amt">${esc(B.name)}</th><th class="amt">Change</th></tr></thead><tbody>
        ${mrow("Revenue", "rev")}${mrow("Cost of sales", "cogs")}${mrow("Purchases", "buy")}</tbody></table></div>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Period</th><th class="amt">Revenue</th><th class="amt">Now</th><th class="amt">Change</th><th class="amt">Gross margin</th><th class="amt">Now</th><th class="amt">Change</th><th class="amt">Open-to-buy</th><th class="amt">Now</th><th class="amt">Change</th></tr></thead><tbody>
        ${C.money.map(r => { const ga = r.a.rev - r.a.cogs, gb = r.b.rev - r.b.cogs, oa = r.oa ? r.oa.otb : 0, ob = r.ob ? r.ob.otb : 0;
          return `<tr><td class="l">${esc(fmtDate(r.end, true))}</td><td class="amt">${m(r.a.rev)}</td><td class="amt">${m(r.b.rev)}</td>${dl(r.a.rev, r.b.rev)}<td class="amt">${m(ga)}</td><td class="amt">${m(gb)}</td>${dl(ga, gb)}<td class="amt">${m(oa)}</td><td class="amt">${m(ob)}</td>${dl(oa, ob)}</tr>`; }).join("")}</tbody></table></div>` : ""}
      <h3>Units by item, biggest changes first</h3>
      ${shown.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="amt">${esc(A.name)}</th><th class="amt">${esc(B.name)}</th><th class="amt">Change</th></tr></thead><tbody>
        ${shown.map(r => `<tr><td class="l">${r.x ? `<button class="acct" data-act="item-open" data-id="${r.id}">${esc(r.x.code)}</button>` : "–"}</td><td class="l">${r.x ? esc(r.x.name) : "An item since deleted"}</td><td class="amt">${pnQ(r.a)}</td><td class="amt">${pnQ(r.b)}</td>${dq(r.d)}</tr>`).join("")}</tbody></table></div>
        ${C.items.length > shown.length ? `<p class="hint" style="margin:0">The 50 biggest changes of ${C.items.length} items.</p>` : ""}` : `<p class="hint" style="margin:0">Neither plan forecasts any units in these periods.</p>`}`
      : `<p class="hint" style="margin:0">These plans have no periods in common.</p>`}
      <div class="form-foot" style="margin:0"><span></span><button class="btn" data-act="pn-ver-close">Close</button></div></section>`;
  }
  return `<div class="stack">${pnMsg()}
    <section class="panel stack">
      <p class="hint" style="margin:0">Keep a copy of the whole company’s plan (every item’s forecast for 12 periods, the money and open-to-buy for 6, and what you typed over) before you change it, then compare the plan now, or another version, with it. Using a version puts back its typed forecasts and item settings; the forecasts worked out from sales follow the books as they are now.</p>
      <div class="row"><label>Name<input data-pnvname value="${esc(V.name)}" placeholder="Plan of ${esc(fmtDate(TODAY))}" style="max-width:18em"></label><button class="btn primary" data-act="pn-ver-keep" style="align-self:end">Keep a version</button></div>
      ${list}</section>${cmp}</div>`;
}
/* ----- Wiring ----- */
const PN_VIEWS = {"stock-projection":["Stock projection", "Each item’s stock week by week from purchase orders, sales orders and the forecast: when it runs out, and orders that arrive too late.", renderStockProjection],
  "plan-forecasts":["Forecasts and accuracy", "Type over each item’s forecast, forecast new items from similar ones, set end dates, and see how close past forecasts came.", renderPlanForecasts],
  "open-to-buy":["Open-to-buy", "How much you can still buy by item category and period, at cost, from planned sales, stock to hold and what’s on order.", renderOpenToBuy],
  "plan-customers":["Key customers", "Your biggest customers planned on their own: their history, forecast and open orders by item.", renderPlanCustomers],
  "plan-licensing":["Licensing outlook", "Royalties projected against each licensor’s yearly minimum, and licensed stock the forecast won’t sell before a license ends.", renderPlanLicensing],
  "plan-money":["Plan to budget", "Revenue, cost of sales, purchases and stock from the plan by period, made into a forecast to compare with your budget.", renderPlanMoney],
  "plan-versions":["Plan versions", "Keep copies of the plan and compare the plan now, or another copy, with one: money, open-to-buy and units by item.", renderPlanVersions]};
for (const [v, [name, desc, fn]] of Object.entries(PN_VIEWS)){ VIEWS[v] = name; REPORT_DESC[v] = desc; X.view[v] = fn; }
VIEWS["planning-home"] = "Planning";
X.act["pn-open"] = b => { const S = pnSt(); S.open = S.open === b.dataset.id ? "" : b.dataset.id; render(); };
X.act["pn-key-del"] = b => { const s = pnSet(); s.keys = s.keys.filter(id => id !== b.dataset.id); persist(); render(); };
X.act["pn-forecast"] = () => pnMakeForecast();
X.act["pn-ver-keep"] = () => { const S = pnSt(), V = S.ver || (S.ver = {a:"", b:"now", name:""}), v = pnVerKeep(V.name); V.name = ""; S.msg = `Kept the version “${v.name}”.`; S.bad = false; persist(); render(); };
X.act["pn-ver-cmp"] = b => { const S = pnSt(), V = S.ver || (S.ver = {a:"", b:"now", name:""}); V.a = b.dataset.id; if (V.b === V.a) V.b = "now"; render(); };
X.act["pn-ver-close"] = () => { const V = pnSt().ver; if (V) V.a = ""; render(); };
X.act["pn-ver-use"] = b => { if (!armed(b)) return; const v = pnVers().find(x => x.id === b.dataset.id); if (!v) return; const s = pnSet();
  s.ov = JSON.parse(JSON.stringify(v.ov || {})); s.it = JSON.parse(JSON.stringify(v.it || {})); const S = pnSt(); S.msg = `Put back the typed forecasts and item settings of “${v.name}”.`; S.bad = false; persist(); render(); };
X.act["pn-ver-del"] = b => { if (!armed(b)) return; books.planVers = pnVers().filter(v => v.id !== b.dataset.id); persist(); render(); };
let pnTimer = null;
X.input.push(t => {
  if (t.dataset.pn === "q"){ pnSt().q = t.value; clearTimeout(pnTimer); pnTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-pn="q"]', pos); }, 250); return true; }
  if (t.hasAttribute("data-pnvname")){ (pnSt().ver ||= {a:"", b:"now", name:""}).name = t.value; return true; }
  return !!(t.dataset.pnov || t.dataset.pnc || (t.dataset.pnit && t.dataset.pnit === "likePct"));
});
X.change.push(t => {
  const S = pnSt(), set = () => pnSet();
  if (t.dataset.pn){
    const k = t.dataset.pn;
    if (k === "loc"){ S.loc = t.value; render(); return true; }
    if (k === "probs"){ S.probs = t.checked; render(); return true; }
    if (k === "vercmp"){ const V = S.ver; if (V) V.b = t.value; render(); return true; }
    if (k === "bych"){ if (t.checked) delete set().byCh; else set().byCh = false; persist(); render(); return true; }
    if (k === "weeks"){ set().weeks = +t.value === 26 ? 26 : 13; persist(); render(); return true; }
    if (k === "addkey"){ if (t.value && !set().keys.includes(t.value)){ set().keys.push(t.value); persist(); } render(); return true; }
    if (k === "q") return true;
  }
  // Typing over a forecast saves it and updates the box in place, without redrawing (so the next press isn't lost).
  if (t.dataset.pnov){
    const ov = set().ov, id = t.dataset.pnov, end = t.dataset.end, s = String(t.value).trim(), x = itemById(id);
    if (!s){ if (ov[id]){ delete ov[id][end]; if (!Object.keys(ov[id]).length) delete ov[id]; } t.classList.remove("pn-typed", "bad"); persist(); return true; }
    const q = parseQty(s);
    if (!(q >= 0) || (x && qtyProb(x, q))){ t.classList.add("bad"); setStatus(x && q >= 0 ? qtyProb(x, q) : "Type a number of units, or clear the box to use the forecast worked out from sales", true); return true; }
    (ov[id] ||= {})[end] = q; t.classList.remove("bad"); t.classList.add("pn-typed"); t.value = fmtQty(q); persist(); return true;
  }
  if (t.dataset.pnc === "cover"){ const v = Number(String(t.value).replace(/,/g, "")); if (isFinite(v) && v >= 0 && v <= 24){ set().cover = v; persist(); render(); } else { t.classList.add("bad"); setStatus("Type a number of periods from 0 to 24, such as 1 or 1.5", true); } return true; }
  if (t.dataset.pnit){
    const it = set().it, id = t.dataset.id, o = it[id] || (it[id] = {}), k = t.dataset.pnit;
    if (k === "likePct"){ const s = String(t.value).replace(/[%,\s]/g, ""); if (s && !(+s >= 0)){ t.classList.add("bad"); setStatus("Type a percentage such as 80, or leave it blank for 100", true); return true; } o.likePct = s; }
    else o[k] = t.value;
    for (const f of ["like", "likePct", "eol"]) if (o[f] === "" || o[f] == null) delete o[f];
    if (!Object.keys(o).length) delete it[id];
    persist(); if (k !== "likePct") render(); return true;
  }
  return false;
});
