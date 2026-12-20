"use strict";
/* ---------- Lot tracking ----------
   An item with lots: true ("Track lots", in the item window) needs a lot number on every bill line that buys it (line `lot`);
   opening stock can carry one too. revalueInventory() keeps lots in its FIFO cost layers, so every movement out (sales,
   vendor returns, counts, builds, transfers) records the lots it took on its line (`lots` [{n, q}], n "" for stock with no
   lot), and a customer return goes back into the lot its invoice took the item from. Nothing is picked by hand: the oldest
   lot goes first, the same as the cost.
   lotData() gathers every lot's receipts and movements for the Lot tracking report (Reports, view "lot-tracking";
   ui.lots {item, q, open}), which lists who got each lot, for a recall. */
const lotItems = () => items().filter(x => x.lots || books.entries.some(e => e.lines.some(l => l.item === x.id && (l.lot || l.lots))));
// The customer or vendor of an entry, for a movement's line.
function lotParty(e){
  if (e.sr) return srParty(e);
  const D = docOf(e); if (!D) return null;
  const sub = D.kind === "ar" || D.kind === "ap" ? D.kind : docSub(D.kind);
  return partyById((e.lines.find(l => subOf(l.a) === sub && l.p) || {}).p) || null;
}
// {key "item|lot": {item, lot, first, rec, out, onHand, locs Map, moves:[{e, l, q (+in/-out), kind, party, loc}]}}, oldest first.
function lotData(){
  const m = new Map();
  const get = (item, lot) => { const k = item + "|" + lot; if (!m.has(k)) m.set(k, {key:k, item, lot, first:"", rec:0, out:0, onHand:0, locs:new Map(), moves:[]}); return m.get(k); };
  const add = (e, l, lot, q) => {
    const L = get(l.item, lot); if (!L.first || e.date < L.first) L.first = e.date;
    const kind = l.lots && !l.qty ? "" : invKind(e, l);
    const transfer = l.auto === "in" && e.lines.some(k => k.ag === l.ag && k.auto === "out") || l.auto === "out" && e.lines.some(k => k.ag === l.ag && k.auto === "in");
    if (!transfer){ if (q > 0) L.rec += q; else L.out -= q; }
    L.onHand += q; L.locs.set(l.loc, (L.locs.get(l.loc) || 0) + q);
    L.moves.push({e, l, q, kind:kind === "Cost of sale" ? "Sale" : kind, party:lotParty(e), loc:l.loc});
  };
  for (const e of books.entries) for (const l of e.lines){
    if (!l.item) continue;
    if (l.lot && l.qty > 0 && !l.lots) add(e, l, l.lot, l.qty);
    else if (l.lots) for (const x of l.lots) add(e, l, x.n, (l.qty < 0 ? -1 : 1) * x.q);
  }
  for (const L of m.values()) for (const k of ["rec", "out", "onHand"]) L[k] = Math.round(L[k] * 10000) / 10000;
  return [...m.values()];
}
// Lots of an item on hand, by location: [{lot, q, first}].
function lotsOnHand(itemId){
  return lotData().filter(L => L.item === itemId && Math.abs(L.onHand) > 1e-9).sort((a, b) => a.first.localeCompare(b.first) || nameCmp(a.lot, b.lot));
}
const lotName = n => n || "No lot";
// "Lot A1 × 2, B7 × 1" for the lots an entry's item lines took (invoices, credit notes, sales receipts) or brought in (bills).
function lotText(e, itemId){
  const m = new Map();
  for (const l of e.lines){ if (l.item !== itemId) continue; if (l.lot && l.qty > 0) m.set(l.lot, (m.get(l.lot) || 0) + l.qty); for (const x of l.lots || []) m.set(x.n, (m.get(x.n) || 0) + x.q); }
  if (![...m.keys()].some(Boolean)) return "";
  return (m.size === 1 ? "Lot " : "Lots ") + [...m].map(([n, q]) => m.size === 1 ? lotName(n) : `${lotName(n)} × ${fmtQty(q)}`).join(", ");
}
// The item window's "Lots on hand" table.
function lotItemHtml(x){
  if (!x.lots && !lotItems().includes(x)) return "";
  const list = lotsOnHand(x.id);
  return `<h3>Lots on hand</h3>${list.length ? `<table class="ledger"><thead><tr><th class="l">Lot</th><th>First received</th><th class="l">Locations</th><th class="amt">Quantity</th></tr></thead><tbody>${list.map(L => `<tr><td class="l"><button class="acct" data-act="lot-open" data-k="${esc(L.key)}">${esc(lotName(L.lot))}</button></td><td>${fmtDate(L.first)}</td><td class="l">${esc([...L.locs].filter(([, q]) => Math.abs(q) > 1e-9).map(([loc, q]) => `${(locById(loc) || {}).code || ""} ${fmtQty(q)}`).join(", "))}</td><td class="amt">${fmtQty(L.onHand)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="hint" style="margin:4px 0">None on hand.${x.lots ? " Bills for this item ask for a lot number." : ""}</p>`}`;
}
const lotState = () => ui.lots || (ui.lots = {item:"", q:"", open:""});
function renderLots(){
  const S = lotState(), all = lotData(), its = lotItems().sort(byCodeStr), q = keyOf(S.q);
  const list = all.filter(L => (!S.item || L.item === S.item) && (!q || keyOf(L.lot).includes(q) || keyOf((itemById(L.item) || {}).code).includes(q)))
    .sort((a, b) => byCodeStr(itemById(a.item) || {}, itemById(b.item) || {}) || a.first.localeCompare(b.first) || nameCmp(a.lot, b.lot));
  const open = S.open ? all.find(L => L.key === S.open) : null;
  const rows = list.map(L => { const x = itemById(L.item) || {};
    return `<tr class="${open === L ? "on" : ""}"><td class="l"><button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code || "")}</button></td><td class="l">${esc(x.name || "")}</td>
      <td class="l"><button class="acct" data-act="lot-open" data-k="${esc(L.key)}" aria-pressed="${open === L}">${esc(lotName(L.lot))}</button></td><td>${fmtDate(L.first)}</td>
      <td class="amt">${fmtQty(L.rec)}</td><td class="amt">${fmtQty(L.out)}</td><td class="amt">${fmtQty(L.onHand)}</td></tr>`; }).join("");
  let detail = "";
  if (open){
    const x = itemById(open.item) || {}, custs = new Map();
    for (const mv of open.moves) if (mv.q < 0 && mv.party && mv.party.kind === "customer") custs.set(mv.party.id, (custs.get(mv.party.id) || 0) - mv.q);
    detail = `<section class="panel stack" id="lot-detail">
      <div class="ent-head"><h2>${esc(x.code || "")} lot ${esc(lotName(open.lot))}</h2><button class="btn" data-act="lot-open" data-k="">Close</button></div>
      <p style="margin:0">${custs.size ? `Sold to ${plural(custs.size, "customer", "customers")}: ${esc([...custs].map(([id, n]) => `${partyById(id).name} (${fmtQty(n)})`).sort(nameCmp).join(", "))}.` : "Not sold to any customer yet."} ${fmtQty(open.onHand)} on hand.</p>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th class="l">Document</th><th class="l">Type</th><th class="l">Customer or vendor</th><th>Location</th><th class="amt">In</th><th class="amt">Out</th></tr></thead><tbody>
      ${open.moves.map(mv => { const D = docOf(mv.e);
        return `<tr><td>${fmtDate(mv.e.date)}</td><td class="l">${D ? `<button class="acct" data-act="doc-view" data-id="${mv.e.id}">${esc(D.no)}</button>` : `<button class="acct" data-act="edit" data-id="${mv.e.id}">${esc(mv.e.no)}</button>`}</td><td class="l">${esc(mv.kind)}</td><td class="l">${esc(mv.party ? mv.party.name : "")}</td><td>${esc((locById(mv.loc) || {}).code || "")}</td>
          <td class="amt">${mv.q > 0 ? fmtQty(mv.q) : ""}</td><td class="amt">${mv.q < 0 ? fmtQty(-mv.q) : ""}</td></tr>`; }).join("")}</tbody></table></div></section>`;
  }
  const head = `<div class="fields hdr" style="margin:0">
      <label>Item<select data-lots="item"><option value="">All items</option>${its.map(x => `<option value="${x.id}" ${x.id === S.item ? "selected" : ""}>${esc(itemLabel(x))}</option>`).join("")}</select></label>
      <label>Find a lot<input type="search" data-lots="q" value="${esc(S.q)}" placeholder="Lot number or SKU"></label></div>`;
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    <section class="panel stack">${head}
      <p class="hint" style="margin:0">Turn on Track lots in an item’s window, then enter the lot number on each bill that buys it. Sales, returns, counts and transfers take the oldest lot first, the same as FIFO cost. Select a lot to see every movement and who bought it.</p>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Lot</th><th>First received</th><th class="amt">Received</th><th class="amt">Out</th><th class="amt">On hand</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState(all.length ? "No lots match" : "No lots yet", all.length ? "Try another lot number or item." : "Turn on Track lots for an item in its window. Bills for it then ask for a lot number.", "")}
    </section>${detail}</div>`;
}
