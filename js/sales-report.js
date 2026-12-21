"use strict";
/* ---------- Sales by item (Reports), item margins, customer credit limits ----------
   Sales lines (an item and l.sq) give units and net sales (l.c - l.d); the automatic cost-of-sales lines for the same item in the same
   entry (auto "cogs") give the cost, so returns on credit notes come off both. Grouped by item, category, collection, licensor (the
   licensor on the sale's date) or customer. ui.sr: {from, to, loc ("" = all), by}. */
const srState = () => ui.sr || (ui.sr = {from:fiscalYearOf(TODAY).start, to:TODAY, loc:"", by:"item"});
const SR_BY = {item:"Item", cat:"Category", coll:"Collection", licensor:"Licensor", customer:"Customer"};
function srData(){
  const S = srState(), from = S.from || "0000-01-01", to = S.to || TODAY, groups = new Map(), T = {q:0, rev:0, cost:0};
  for (const e of books.entries){
    if (e.date < from) continue;
    if (e.date > to) break;
    if (!e.lines.some(l => l.sq)) continue;
    const per = new Map();
    for (const l of e.lines){
      if (!l.item || (S.loc && l.loc !== S.loc)) continue;
      if (l.sq){ const r = per.get(l.item) || (per.set(l.item, {q:0, rev:0, cost:0}), per.get(l.item)); r.q += e.revOf ? -l.sq : l.sq; r.rev += l.c - l.d; }
      else if (l.auto === "cogs"){ const r = per.get(l.item) || (per.set(l.item, {q:0, rev:0, cost:0}), per.get(l.item)); r.cost += (l.d || 0) - (l.c || 0); }
    }
    if (!per.size) continue;
    const ctl = e.lines.find(l => l.p && subOf(l.a) === "ar") || e.lines.find(l => l.p), cust = ctl ? partyById(ctl.p) : null;
    for (const [id, v] of per){
      const x = itemById(id); if (!x) continue;
      let key, label, sub = "";
      if (S.by === "item"){ key = id; label = x.name; sub = x.code; }
      else if (S.by === "cat"){ label = x.cat || "No category"; key = keyOf(label); }
      else if (S.by === "coll"){ label = x.coll || "No collection"; key = keyOf(label); }
      else if (S.by === "licensor"){ const t = licTermsOn(x, e.date); label = t.lic === "lic" ? t.licensor || "No licensor" : "Not licensed"; key = keyOf(label); }
      else { label = cust ? cust.name : "No customer"; key = cust ? cust.id : ""; }
      const g = groups.get(key) || (groups.set(key, {key, label, sub, x:S.by === "item" ? x : null, q:0, rev:0, cost:0}), groups.get(key));
      g.q += v.q; g.rev += v.rev; g.cost += v.cost; T.q += v.q; T.rev += v.rev; T.cost += v.cost;
    }
  }
  const rows = [...groups.values()].sort((a, b) => b.rev - a.rev || a.label.localeCompare(b.label));
  return {from, to, rows, T};
}
const fmtMargin = f => (Math.round(f * 1000) / 10).toFixed(1) + "%";
const srPct = (gm, rev) => rev ? fmtMargin(gm / rev) : "–";
function renderSalesReport(){
  const S = srState(), D = srData(), m = v => money(Math.round(v), false);
  const gm = D.T.rev - D.T.cost, isItem = S.by === "item";
  const body = D.rows.map(r => { const g = r.rev - r.cost; return `<tr>${isItem ? `<td class="l" style="white-space:nowrap">${r.x ? `<button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button>` : ""}</td>` : ""}<td class="l">${esc(r.label)}</td>
    <td class="amt">${fmtQty(r.q)}</td><td class="amt">${m(r.rev)}</td><td class="amt">${m(r.cost)}</td><td class="amt">${m(g)}</td><td class="amt ${g < 0 ? "bad" : ""}">${srPct(g, r.rev)}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1100px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Sales by ${SR_BY[S.by].toLowerCase()}</h2><span class="hint">${esc(fmtDate(D.from))} to ${esc(fmtDate(D.to))}</span>
        <div class="row"><button class="btn" data-act="sr-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="sr-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Units, net sales (invoices less credit notes) and the cost of the stock sold, for items on invoices and credit notes. Account lines without an item, sales tax and freight aren’t included.</p>
      <div class="fc-opts">
        <label>From${dateBox(`data-sr="from"`, S.from)}</label><label>To${dateBox(`data-sr="to"`, S.to)}</label>
        <label>Group by<select data-sr="by">${Object.entries(SR_BY).map(([k, v]) => `<option value="${k}" ${k === S.by ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Location<select data-sr="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
      </div>
      ${repPresets("sr", S)}
      ${D.rows.length ? `<div class="fc-sum">
          <div><span class="hint">Units sold</span><b>${fmtQty(D.T.q)}</b></div>
          <div><span class="hint">Net sales</span><b>${m(D.T.rev)}</b></div>
          <div><span class="hint">Cost of sales</span><b>${m(D.T.cost)}</b></div>
          <div><span class="hint">Gross margin</span><b>${m(gm)} <span class="hint" style="font-size:.9rem">${srPct(gm, D.T.rev)}</span></b></div>
        </div>
        <div class="st-wrap"><table class="ledger"><thead><tr>${isItem ? `<th class="l">SKU</th>` : ""}<th class="l">${SR_BY[S.by]}</th><th class="amt">Units</th><th class="amt">Net sales</th><th class="amt">Cost of sales</th><th class="amt">Gross margin</th><th class="amt">Margin %</th></tr></thead>
          <tbody>${body}</tbody><tfoot><tr class="tot"><td class="l">Total</td>${isItem ? "<td></td>" : ""}<td class="amt">${fmtQty(D.T.q)}</td><td class="amt">${m(D.T.rev)}</td><td class="amt">${m(D.T.cost)}</td><td class="amt">${m(gm)}</td><td class="amt">${srPct(gm, D.T.rev)}</td></tr></tfoot></table></div>`
        : `<p class="hint">No item sales in these dates.</p>`}
    </section></div>`;
}
function srDownload(kind){
  const S = srState(), D = srData(), c = v => Math.round(v) / 100, name = `sales-by-${S.by}-${D.from}-to-${D.to}`;
  const rows = [[...(S.by === "item" ? ["SKU"] : []), SR_BY[S.by], "Units", "Net sales", "Cost of sales", "Gross margin", "Margin %"]];
  for (const r of D.rows) rows.push([...(S.by === "item" ? [r.sub] : []), r.label, r.q, c(r.rev), c(r.cost), c(r.rev - r.cost), r.rev ? Math.round((r.rev - r.cost) / r.rev * 1000) / 10 : ""]);
  rows.push([...(S.by === "item" ? [""] : []), "Total", D.T.q, c(D.T.rev), c(D.T.cost), c(D.T.rev - D.T.cost), D.T.rev ? Math.round((D.T.rev - D.T.cost) / D.T.rev * 1000) / 10 : ""]);
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Sales by " + SR_BY[S.by].toLowerCase(), rows, widths:S.by === "item" ? [14, 32, 10, 13, 13, 13, 10] : [32, 10, 13, 13, 13, 10]}]);
}

// Item margins: over the unit cost on hand; with none on hand, the standard cost or the last purchase cost.
function itemLastCost(id){
  for (let i = books.entries.length - 1; i >= 0; i--) for (const l of books.entries[i].lines) if (l.item === id && l.qty > 0 && !l.auto && l.d > 0) return l.d / l.qty;
  return null;
}
function itemCostEach(x, s){ if (s && s.q > 0) return s.v / s.q; const m = cmOn(x, TODAY); return m.cm === "std" && m.std > 0 ? m.std : itemLastCost(x.id); }
function itemMargin(x, s, price){ const c = itemCostEach(x, s); return c == null || !price ? null : (price - c) / price; }
function itemMarginHtml(x, s){
  const c = itemCostEach(x, s); if (c == null) return "";
  const one = (label, p) => { if (!p) return ""; const f = (p - c) / p; return `${label} ${NF.format(p / 100)}: <span class="${f < 0 ? "bad" : ""}">${NF.format((p - c) / 100)} (${fmtMargin(f)})</span>`; };
  return `<h3>Margin</h3><p style="margin:4px 0">${s && s.q > 0 ? "Unit cost on hand" : cmOn(x, TODAY).cm === "std" ? "Standard cost" : "Last purchase cost"} ${NF.format(Math.round(c) / 100)}. ${[one("At the wholesale price", x.wholesale), one("at the MSRP", x.price)].filter(Boolean).join("; ")}.</p>`;
}

// Credit limits: a warning on a customer's invoice when their balance would go over party.limit, or when they have overdue invoices.
function creditHtml(D, chk){
  if (D.kind !== "ar") return "";
  const p = partyById(D.party); if (!p) return "";
  const items = ageItems(subTxns("ar", "9999-12-31", D.id)[p.id] || [], p.terms, TODAY).items;
  const bal = items.reduce((t, o) => t + o.open, 0), late = items.filter(o => o.open > 0 && o.due < TODAY);
  const after = bal + (chk && chk.total > 0 ? chk.total : 0), over = p.limit > 0 && after > p.limit;
  if (!over && !late.length) return "";
  const lateAmt = late.reduce((t, o) => t + o.open, 0);
  return `<p class="msg bad" style="margin:6px 0 0">${over ? `This invoice takes ${esc(p.name)}’s balance to ${NF.format(after / 100)}, over their credit limit of ${NF.format(p.limit / 100)}. ` : ""}${late.length ? `${esc(p.name)} has ${plural(late.length, "overdue invoice", "overdue invoices")}, ${NF.format(lateAmt / 100)} in all. ` : ""}You can still save it.</p>`;
}
