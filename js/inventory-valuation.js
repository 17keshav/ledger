"use strict";
/* ---------- Inventory valuation (Reports) ----------
   Stock on hand at FIFO cost as of a date, by item, category, collection or licensor, with its age and the items that haven't sold.
   Age follows FIFO: what's left of an item at a location is its most recent receipts (purchases, opening stock, transfers in,
   returns and count gains), so each receipt's date ages the part of the stock it still covers. The value of each part is its share
   of the location's quantity, so the totals equal stockSums() and the inventory accounts. Slow-moving: stock on hand and no sale
   (an invoice line with sq > 0) in the last `slow` days. ui.ival: {asOf, loc, by, slow, only (slow-moving only)}. */
const ivalState = () => ui.ival || (ui.ival = {asOf:TODAY, loc:"", by:"item", slow:"180", only:false});
const IVAL_BY = {item:"Item", cat:"Category", coll:"Collection", licensor:"Licensor"};
const IVAL_AGES = [[90, "0–90 days"], [180, "91–180"], [365, "181–365"], [Infinity, "Over a year"]];
function ivalData(){
  const S = ivalState(), asOf = S.asOf || TODAY, slowDays = Math.max(1, parseInt(S.slow, 10) || 180), cut = addDays(asOf, -slowDays);
  const recs = new Map(), lastSale = new Map();
  for (const e of books.entries){
    if (e.date > asOf) break;
    for (const l of e.lines){
      if (!l.item || (S.loc && l.loc !== S.loc)) continue;
      if (l.qty > 0){ const k = l.item + "|" + l.loc; (recs.get(k) || (recs.set(k, []), recs.get(k))).push({date:e.date, q:l.qty, v:l.d - l.c}); }
      if (l.sq > 0 && !e.revOf) lastSale.set(l.item, e.date);
    }
  }
  const per = new Map();
  for (const s of stockSums(asOf, S.loc).values()){
    if (Math.abs(s.q) < 1e-9 && Math.abs(s.v) < 0.5) continue;
    const x = itemById(s.item); if (!x) continue;
    const r = per.get(x.id) || (per.set(x.id, {x, q:0, v:0, ages:IVAL_AGES.map(() => 0)}), per.get(x.id));
    r.q += s.q; r.v += s.v;
    // The newest receipts cover what's left; anything not covered (or negative stock) counts as newest.
    let left = s.q; const list = recs.get(s.item + "|" + s.loc) || [];
    const bucket = d => { const age = daysBetween(d, asOf); return IVAL_AGES.findIndex(([n]) => age <= n); };
    const parts = IVAL_AGES.map(() => 0);
    for (let i = list.length - 1; i >= 0 && left > 1e-9; i--){ const take = Math.min(left, list[i].q); parts[bucket(list[i].date)] += list[i].v * take / list[i].q; left -= take; }
    // At each receipt's own cost, then scaled so the parts add up to the location's FIFO value.
    const covered = s.q > 0 ? s.q - Math.max(0, left) : 0, sum = parts.reduce((a, b) => a + b, 0), share = s.q > 0 ? s.v * covered / s.q : 0;
    if (sum) parts.forEach((p, i) => { r.ages[i] += p * share / sum; }); else r.ages[0] += share;
    if (Math.abs(left) > 1e-9 || s.q <= 0) r.ages[0] += s.q > 0 ? s.v * left / s.q : s.v;
  }
  const items_ = [...per.values()].map(r => ({...r, last:lastSale.get(r.x.id) || "", slow:r.q > 1e-9 && (lastSale.get(r.x.id) || "") < cut}));
  const pick = S.only ? items_.filter(r => r.slow) : items_;
  const groups = new Map(), T = {v:0, q:0, ages:IVAL_AGES.map(() => 0), slowV:0, slowN:0};
  for (const r of pick){
    let key, label;
    if (S.by === "item"){ key = r.x.id; label = r.x.name; }
    else if (S.by === "cat"){ label = r.x.cat || "No category"; key = keyOf(label); }
    else if (S.by === "coll"){ label = r.x.coll || "No collection"; key = keyOf(label); }
    else { label = r.x.lic === "lic" ? r.x.licensor || "No licensor" : "Not licensed"; key = keyOf(label); }
    const g = groups.get(key) || (groups.set(key, {key, label, x:S.by === "item" ? r.x : null, q:0, v:0, ages:IVAL_AGES.map(() => 0), n:0, slowN:0, slowV:0, last:"", slow:false}), groups.get(key));
    g.q += r.q; g.v += r.v; g.n++; r.ages.forEach((a, i) => { g.ages[i] += a; T.ages[i] += a; });
    if (r.last > g.last) g.last = r.last;
    if (r.slow){ g.slowN++; g.slowV += r.v; T.slowN++; T.slowV += r.v; }
    if (S.by === "item") g.slow = r.slow;
    T.v += r.v; T.q += r.q;
  }
  return {asOf, slowDays, rows:[...groups.values()].sort((a, b) => b.v - a.v || a.label.localeCompare(b.label)), T};
}
function renderInvValuation(){
  const S = ivalState(), D = ivalData(), m = v => money(Math.round(v), false), pct = v => D.T.v ? (Math.round(v / D.T.v * 1000) / 10).toFixed(1) + "%" : "–";
  const isItem = S.by === "item";
  const lic = g => { if (S.by !== "licensor" || g.label === "Not licensed" || g.label === "No licensor") return ""; const st = licStatus(royLicRec(g.label)); return st.k === "on" && !royLicRec(g.label).end ? "" : ` <span class="${st.k === "ended" ? "bad" : "hint"}">${esc(st.text)}</span>`; };
  const body = D.rows.map(g => `<tr>${isItem ? `<td class="l" style="white-space:nowrap">${g.x ? `<button class="acct" data-act="item-open" data-id="${g.x.id}">${esc(g.x.code)}</button>` : ""}</td>` : ""}<td class="l">${g.x ? esc(g.label) : esc(g.label) + ` <span class="hint">${plural(g.n, "item", "items")}</span>`}${lic(g)}</td>
    ${isItem ? `<td class="amt">${fmtQty(g.q)}</td>` : ""}<td class="amt">${m(g.v)}</td><td class="amt">${pct(g.v)}</td>
    ${g.ages.map((a, i) => `<td class="amt ${i === 3 && Math.round(a) ? "bad" : ""}">${Math.round(a) ? m(a) : "–"}</td>`).join("")}
    <td class="amt">${g.last ? fmtDate(g.last) : "Never"}${isItem ? (g.slow ? ` <span class="bad">Slow</span>` : "") : g.slowN ? ` <span class="bad">${g.slowN} slow</span>` : ""}</td></tr>`).join("");
  return `<div class="stack" style="max-width:1280px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Inventory valuation</h2><span class="hint">As of ${esc(fmtDate(D.asOf))}</span>
        <div class="row"><button class="btn" data-act="ival-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="ival-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Stock on hand at cost, how long it has been in stock, and what hasn’t sold. Age assumes the oldest stock leaves first: the stock left is the most recent receipts, so each part is aged from the date it came in (a transfer counts as coming in on the transfer date). Slow-moving items have stock and no sale in the number of days you choose.</p>
      <div class="fc-opts">
        <label>As of${dateBox(`data-ival="asOf"`, S.asOf)}</label>
        <label>Group by<select data-ival="by">${Object.entries(IVAL_BY).map(([k, v]) => `<option value="${k}" ${k === S.by ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Location<select data-ival="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
        <label>Slow-moving after (days)<input data-ival="slow" inputmode="numeric" value="${esc(S.slow)}" style="width:8em"></label>
        <label class="check" style="flex-direction:row;align-items:center;align-self:center"><input type="checkbox" data-ival="only" ${S.only ? "checked" : ""}> Slow-moving only</label>
      </div>
      ${repPresets("ival", S, "asOf")}
      ${D.rows.length ? `<div class="fc-sum">
          <div><span class="hint">Stock value</span><b>${m(D.T.v)}</b></div>
          <div><span class="hint">Over a year old</span><b>${m(D.T.ages[3])}</b></div>
          <div class="${D.T.slowN ? "bad" : ""}"><span class="hint">Slow-moving (${plural(D.T.slowN, "item", "items")})</span><b>${m(D.T.slowV)}</b></div>
        </div>
        <div class="st-wrap"><table class="ledger"><thead><tr>${isItem ? `<th class="l">SKU</th>` : ""}<th class="l">${IVAL_BY[S.by]}</th>${isItem ? `<th class="amt">On hand</th>` : ""}<th class="amt">Value</th><th class="amt">Share</th>${IVAL_AGES.map(([, l]) => `<th class="amt">${l}</th>`).join("")}<th class="amt">Last sale</th></tr></thead>
          <tbody>${body}</tbody><tfoot><tr class="tot"><td class="l">Total</td>${isItem ? `<td></td><td class="amt">${fmtQty(D.T.q)}</td>` : ""}<td class="amt">${m(D.T.v)}</td><td class="amt">${D.T.v ? "100.0%" : "–"}</td>${D.T.ages.map(a => `<td class="amt">${m(a)}</td>`).join("")}<td></td></tr></tfoot></table></div>`
        : `<p class="hint">${S.only ? "No slow-moving stock." : "No stock on hand on this date."}</p>`}
    </section></div>`;
}
function ivalDownload(kind){
  const S = ivalState(), D = ivalData(), c = v => Math.round(v) / 100, isItem = S.by === "item", name = `inventory-valuation-${D.asOf}`;
  const rows = [[...(isItem ? ["SKU"] : []), IVAL_BY[S.by], ...(isItem ? ["On hand"] : ["Items"]), "Value", ...IVAL_AGES.map(([, l]) => l), "Last sale", isItem ? "Slow-moving" : "Slow-moving items"]];
  for (const g of D.rows) rows.push([...(isItem ? [g.x.code] : []), g.label, isItem ? g.q : g.n, c(g.v), ...g.ages.map(c), g.last, isItem ? (g.slow ? "Yes" : "") : g.slowN]);
  rows.push([...(isItem ? [""] : []), "Total", isItem ? D.T.q : "", c(D.T.v), ...D.T.ages.map(c), "", D.T.slowN]);
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Inventory valuation", rows, widths:isItem ? [14, 30, 10, 13, 12, 12, 12, 12, 11, 12] : [30, 8, 13, 12, 12, 12, 12, 11, 16]}]);
}
