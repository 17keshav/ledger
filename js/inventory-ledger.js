"use strict";
/* ---------- Inventory ledger (Reports) ----------
   For each item: the quantity and FIFO value on hand before the start date, every stock movement in the dates (purchases, sales at
   cost, returns, transfers, counts, opening stock), and a running quantity and value, ending at what's on hand on the end date.
   Movements are the lines with an item and a quantity, plus price adjustments (value only), so the closing value equals stockSums() and the inventory accounts.
   ui.invl: {from, to, loc ("" = all), cat ("" = all), q (search), shown (rows on screen)}. */
const invlState = () => ui.invl || (ui.invl = {from:fiscalYearOf(TODAY).start, to:TODAY, loc:"", cat:"", q:"", shown:1000});
const INVL_KIND = {"Cost of sale":"Sale"};
function invlData(){
  const S = invlState(), from = S.from || "0000-01-01", to = S.to || TODAY, q = keyOf(S.q);
  const list = items().filter(x => (!S.cat || (x.cat || "") === S.cat) && itemMatches(x, q));
  const want = new Set(list.map(x => x.id)), rows = new Map(list.map(x => [x.id, {x, oq:0, ov:0, moves:[]}]));
  for (const s of stockSums(addDays(from, -1), S.loc).values()){ const r = rows.get(s.item); if (r){ r.oq += s.q; r.ov += s.v; } }
  for (const e of books.entries){
    if (e.date < from) continue;
    if (e.date > to) break;
    for (const l of e.lines){
      if (!stkLine(l) || !want.has(l.item) || (S.loc && l.loc !== S.loc)) continue;
      const p = l.p || (e.lines.find(k => k.p) || {}).p, party = p ? (partyById(p) || {}).name : "";
      rows.get(l.item).moves.push({e, l, kind:INVL_KIND[invKind(e, l)] || invKind(e, l), details:(t => [party && !t.includes(party) ? party : "", t].filter(Boolean).join(" · "))(l.m || e.memo || ""), q:l.qty || 0, v:l.d - l.c});
    }
  }
  const out = [...rows.values()].filter(r => r.moves.length || Math.abs(r.oq) > 1e-9 || Math.abs(r.ov) >= 0.5).sort((a, b) => byCodeStr(a.x, b.x));
  const T = {ov:0, inV:0, outV:0, cv:0};
  for (const r of out){
    let q = r.oq, v = r.ov; r.inQ = 0; r.outQ = 0; r.inV = 0; r.outV = 0;
    for (const m of r.moves){ q += m.q; v += m.v; m.bq = q; m.bv = v; if (m.q > 0 || (!m.q && m.v > 0)){ r.inQ += m.q; r.inV += m.v; } else { r.outQ -= m.q; r.outV -= m.v; } }
    r.cq = q; r.cv = v; T.ov += r.ov; T.inV += r.inV; T.outV += r.outV; T.cv += r.cv;
  }
  return {from, to, rows:out, T};
}
function renderInvLedger(){
  const S = invlState(), D = invlData(), cats = [...new Set(items().map(x => x.cat).filter(Boolean))].sort();
  const m = v => money(Math.round(v), false), qty = v => Math.abs(v) < 1e-9 ? "0" : fmtQty(v), each = (v, q) => q ? NF.format(Math.abs(v / q) / 100) : "";
  let n = 0, cut = false; const body = [];
  for (const r of D.rows){
    if (n >= S.shown){ cut = true; break; }
    const sku = `<td class="l" style="white-space:nowrap">${esc(r.x.code)}</td>`;
    body.push(`<tr class="invl-item"><td class="l" colspan="11"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button> ${esc(r.x.name)}${r.x.cat ? ` <span class="hint">${esc(r.x.cat)}</span>` : ""}</td></tr>`,
      `<tr class="invl-open">${sku}<td>${fmtDate(D.from)}</td><td class="l" colspan="4">Opening balance</td><td></td><td></td><td class="amt">${each(r.ov, r.oq)}</td><td class="amt">${qty(r.oq)}</td><td class="amt">${m(r.ov)}</td></tr>`);
    for (const mv of r.moves){
      if (n++ >= S.shown){ cut = true; break; }
      body.push(`<tr>${sku}<td>${fmtDate(mv.e.date)}</td><td><button class="acct" data-act="edit" data-id="${mv.e.id}">${esc(mv.e.no)}</button></td><td class="l">${mv.kind}</td><td class="l">${esc((locById(mv.l.loc) || {}).code || "")}</td>
        <td class="l invl-det">${esc(mv.details)}</td><td class="amt">${mv.q > 0 ? fmtQty(mv.q) : ""}</td><td class="amt">${mv.q < 0 ? fmtQty(-mv.q) : ""}</td><td class="amt">${each(mv.v, mv.q)}</td><td class="amt">${qty(mv.bq)}</td><td class="amt">${m(mv.bv)}</td></tr>`);
    }
    if (cut) break;
    body.push(`<tr class="tot">${sku}<td>${fmtDate(D.to)}</td><td class="l" colspan="4">Closing balance</td><td class="amt">${fmtQty(r.inQ)}</td><td class="amt">${fmtQty(r.outQ)}</td><td class="amt">${each(r.cv, r.cq)}</td><td class="amt">${qty(r.cq)}</td><td class="amt">${m(r.cv)}</td></tr>`);
  }
  const moves = D.rows.reduce((t, r) => t + r.moves.length, 0);
  return `<div class="stack" style="max-width:1280px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Inventory ledger</h2><span class="hint">${esc(fmtDate(D.from))} to ${esc(fmtDate(D.to))}</span>
        <div class="row"><button class="btn" data-act="invl-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="invl-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Each item’s stock movements at cost, with the quantity and value on hand after each one. Sales show the cost of the stock that went out, not the sale price.</p>
      <div class="fc-opts">
        <label>From${dateBox(`data-invl="from"`, S.from)}</label><label>To${dateBox(`data-invl="to"`, S.to)}</label>
        <label>Location<select data-invl="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
        <label>Category<select data-invl="cat"><option value="">All categories</option>${cats.map(c => `<option ${c === S.cat ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
        <label>Item<input type="search" data-invl="q" value="${esc(S.q)}" placeholder="SKU, name or barcode"></label>
      </div>
      ${repPresets("invl", S)}
      ${D.rows.length ? `<div class="fc-sum">
          <div><span class="hint">Opening value</span><b>${m(D.T.ov)}</b></div>
          <div><span class="hint">In</span><b>${m(D.T.inV)}</b></div>
          <div><span class="hint">Out</span><b>${m(D.T.outV)}</b></div>
          <div><span class="hint">Closing value</span><b>${m(D.T.cv)}</b></div>
        </div>
        <div class="st-wrap"><table class="ledger invl"><thead><tr><th class="l">SKU</th><th>Date</th><th>Entry</th><th class="l">Type</th><th class="l">Location</th><th class="l">Details</th><th class="amt">In</th><th class="amt">Out</th><th class="amt">Unit cost</th><th class="amt">On hand</th><th class="amt">Value</th></tr></thead><tbody>${body.join("")}</tbody></table></div>
        ${cut ? `<div class="more"><button class="btn" data-act="invl-more">Show more</button> <span class="hint">Showing ${S.shown.toLocaleString()} of ${moves.toLocaleString()} movements. The downloads have them all.</span></div>` : ""}`
        : `<p class="hint">${items().length ? "No stock on hand or movements for these items in these dates." : "No items yet. Add items on the Inventory page."}</p>`}
    </section></div>`;
}
function invlTable(){
  const D = invlData(), c = v => Math.round(v) / 100, loc = id => (locById(id) || {}).code || "";
  const rows = [["SKU", "Name", "Category", "Date", "Entry", "Type", "Location", "Details", "Quantity in", "Quantity out", "Value", "On hand", "Balance"]];
  for (const r of D.rows){
    const id = [r.x.code, r.x.name, r.x.cat || ""];
    rows.push([...id, D.from, "", "Opening balance", "", "", "", "", "", r.oq, c(r.ov)]);
    for (const mv of r.moves) rows.push([...id, mv.e.date, mv.e.no, mv.kind, loc(mv.l.loc), mv.details, mv.q > 0 ? mv.q : "", mv.q < 0 ? -mv.q : "", c(mv.v), mv.bq, c(mv.bv)]);
    rows.push([...id, D.to, "", "Closing balance", "", "", r.inQ, r.outQ, c(r.cv - r.ov), r.cq, c(r.cv)]);
  }
  rows.push([], ["Total", "", "", "", "", "", "", "Opening value", "", "", c(D.T.ov)], ["", "", "", "", "", "", "", "In", "", "", c(D.T.inV)], ["", "", "", "", "", "", "", "Out", "", "", c(-D.T.outV)], ["", "", "", "", "", "", "", "Closing value", "", "", c(D.T.cv)]);
  return {D, rows};
}
function invlDownload(kind){
  const {D, rows} = invlTable(), name = `inventory-ledger-${D.from}-to-${D.to}`;
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Inventory ledger", rows, widths:[14, 30, 16, 11, 10, 15, 9, 40, 11, 11, 12, 11, 12]}]);
}
