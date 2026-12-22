"use strict";
/* ---------- Case packs ----------
   An item can be bought and sold in packs: x.packs [{u name, n units}], typed in the item window as "Case:24, Inner:6", with
   optional defaults by name: x.pkBuy (purchase orders, bills, vendor credits, the reorder list and demand planning) and x.pkSell
   (invoices, sales receipts, credit notes, quotes and sales orders).
   A line entered in a pack keeps pk {u, n}: on the forms its quantity counts packs and its price is per pack. What's saved counts
   single units (entry lines' qty and sq, order lines' q), so stock, matching, receiving, backorders and costing never see packs.
   Order lines also keep pp, the price per pack, since their unit price (p) can be a fraction of a cent. */
const pkN = r => r && r.pk && r.pk.n > 1 ? r.pk.n : 1;
const pkList = x => (x && x.packs) || [];
const pkFind = (x, u) => u ? pkList(x).find(p => keyOf(p.u) === keyOf(u)) || null : null;
const pkLabel = pk => `${pk.u} of ${fmtQty(pk.n)}`;
const pkText = packs => (packs || []).map(p => `${p.u}:${fmtQty(p.n)}`).join(", ");
const pk4 = v => Math.round(v * 10000) / 10000;
// "Case:24, Inner:6" to [{u, n}]; returns {packs} or {err}.
function pkParse(s, x){
  const out = [];
  for (const part of String(s || "").split(",").map(t => t.trim()).filter(Boolean)){
    const m = /^(.+?)\s*:\s*([\d.\s]+)$/.exec(part);
    if (!m) return {err:`Write each pack as a name and how many ${x.unit || "units"} it holds, such as Case:24, separated by commas.`};
    const u = m[1].trim(), n = parseQty(m[2]);
    if (!(n > 1)) return {err:`A ${u} must hold more than one ${x.unit || "unit"}.`};
    if (!unitDec(x.unit) && !Number.isInteger(n)) return {err:`A ${u} must hold a whole number of ${x.unit || "units"}.`};
    if (out.some(p => keyOf(p.u) === keyOf(u)) || keyOf(u) === keyOf(x.unit || "each")) return {err:`Each pack needs its own name: ${u} is used twice.`};
    out.push({u, n});
  }
  return {packs:out};
}
// The entry line a document row is read back from (and keeps the pack on).
const pkRowLine = (dk, l) => dk === "ar" || dk === "sr" ? l.sq > 0 : dk === "ap" ? !!(l.item && !l.auto && (l.qty > 0 || l.rq > 0 || l.tq > 0)) : dk === "cn" ? l.sq < 0 : dk === "dn" ? (l.auto === "adj" && l.fix != null) : false;
// A saved line back into a form row: quantity and price in its pack when it has one.
function pkRowBack(l, q, v){
  const n = pkN(l), qp = pk4(q / n);
  if (n > 1 && qp > 0) return {q:String(qp), p:(Math.round(v / qp) / 100).toFixed(2), pk:{u:l.pk.u, n}};
  return {q:String(q), p:q ? (Math.round(v / q) / 100).toFixed(2) : ""};
}
// An order line, q single units of it, as a document row: in its pack when q is a whole number of packs.
function pkOrdRow(l, q){
  const n = pkN(l), qp = pk4(q / n);
  if (n > 1 && qp > 0 && Math.abs(qp - Math.round(qp)) < 1e-9) return {q:String(qp), p:String((l.pp != null ? l.pp : Math.round(l.p * n)) / 100), pk:{u:l.pk.u, n}};
  return {q:String(q), p:String(Math.round(l.p) / 100)};
}
// An order line back into the order form.
function pkOrdForm(l){
  const n = pkN(l);
  return n > 1 ? {q:String(pk4(l.q / n)), p:centsToInput(l.pp != null ? l.pp : Math.round(l.p * n)) || "0", pk:{u:l.pk.u, n}} : {q:String(l.q), p:centsToInput(l.p) || "0"};
}
// A purchase order line for q units at unit cost p, in the item's buying pack when q is a whole number of them.
function pkBuyLine(x, q, p){
  const pk = pkFind(x, x.pkBuy); if (!pk || !p) return {q, p};
  const qp = pk4(q / pk.n); if (!(qp > 0) || Math.abs(qp - Math.round(qp)) > 1e-9) return {q, p};
  return {q, p, pk:{u:pk.u, n:pk.n}, pp:Math.round(p * pk.n)};
}
// A suggested quantity rounded up to whole buying packs.
function pkRoundUp(x, q){ const pk = pkFind(x, x.pkBuy); return pk && q > 0 ? Math.ceil(q / pk.n - 1e-9) * pk.n : q; }
// Quantity as shown on documents: "2 × Case of 24", or the units.
const pkQtyText = (pk, q, unit) => pk && pk.n > 1 ? `${fmtQty(pk4(q / pk.n))} × ${pkLabel(pk)}` : `${fmtQty(q)}${unit ? " " + unit : ""}`;
const pkPer = (pk, q) => pk && pk.n > 1 ? pk4(q / pk.n) : q;
// A selling price for a row in its pack: the quantity break looks at the units.
const pkSellPrice = (it, party, r, date) => { const n = pkN(r), u = itemSellPrice(it, party, (parseQty(r.q) || 1) * n, date); return u ? u * n : u; };
// The pack choice under a line's quantity, for items that have packs.
function pkSelect(it, r, where, i){
  const packs = pkList(it).map(p => r.pk && keyOf(r.pk.u) === keyOf(p.u) ? r.pk : p);
  if (r.pk && !packs.some(p => keyOf(p.u) === keyOf(r.pk.u))) packs.push(r.pk);
  if (!it || !packs.length) return "";
  return `<select data-pk="${where}" class="pk-sel" aria-label="Quantity in, line ${i + 1}" title="Count this line in single ${esc(it.unit || "units")} or in packs">
    <option value="">${esc(it.unit || "Each")}</option>${packs.map(p => `<option value="${esc(p.u)}" ${r.pk && keyOf(r.pk.u) === keyOf(p.u) ? "selected" : ""}>${esc(pkLabel(p))}</option>`).join("")}</select>`;
}
// Picking an item: its default pack for this side, with the price filled in for the pack.
function pkPick(r, it, side, party, date){
  const auto = r.pAuto && r.p === r.pAuto, def = pkFind(it, side === "buy" ? it.pkBuy : it.pkSell);
  delete r.pk; if (!def) return;
  r.pk = {u:def.u, n:def.n};
  if (!auto) return;
  const np = side === "sell" ? pkSellPrice(it, party, r, date) : Math.round(parseAmt(r.p) * def.n);
  if (np > 0) r.p = r.pAuto = centsToInput(np);
}
// Changing a line's pack: the price follows (per pack), and a filled-in selling price is worked out again.
function pkChange(r, it, u, side, party, date){
  const old = pkN(r), keep = r.pk && keyOf(r.pk.u) === keyOf(u) ? r.pk : null, pk = u ? keep || pkFind(it, u) : null;
  const auto = r.pAuto && r.p === r.pAuto;
  if (pk) r.pk = {u:pk.u, n:pk.n}; else delete r.pk;
  const n = pkN(r);
  if (!String(r.p).trim() || old === n) return;
  let np = side === "sell" && auto ? pkSellPrice(it, party, r, date) : Math.round(parseAmt(r.p) / old * n);
  if (isNaN(np)) return;
  r.p = centsToInput(np); if (auto) r.pAuto = r.p;
}
/* Item window */
function pkFieldsHtml(x){
  const packs = pkList(x), opt = sel => `<option value="">Single ${esc(x.unit || "units")}</option>${packs.map(p => `<option value="${esc(p.u)}" ${keyOf(sel || "") === keyOf(p.u) ? "selected" : ""}>${esc(pkLabel(p))}</option>`).join("")}`;
  return `<label title="Packs this item is bought or sold in, each with how many ${esc(x.unit || "units")} it holds">Case packs<input data-item="packs" value="${esc(pkText(packs))}" placeholder="Case:24, Inner:6" autocomplete="off"></label>
    ${packs.length ? `<label>Buy in<select data-item="pkBuy">${opt(x.pkBuy)}</select></label><label>Sell in<select data-item="pkSell">${opt(x.pkSell)}</select></label>` : ""}`;
}
const pkViewText = x => pkList(x).length ? `${pkList(x).map(pkLabel).join(", ")}${pkFind(x, x.pkBuy) ? `; bought by the ${pkFind(x, x.pkBuy).u.toLowerCase()}` : ""}${pkFind(x, x.pkSell) ? `; sold by the ${pkFind(x, x.pkSell).u.toLowerCase()}` : ""}` : "";
X.change.push(t => {
  const k = t.dataset.item;
  if (k === "packs" || k === "pkBuy" || k === "pkSell"){
    const x = itemById(ui.itemOpen); if (!x) return true; ui.itemMsg = "";
    if (k === "packs"){
      const r = pkParse(t.value, x);
      if (r.err) ui.itemMsg = r.err + " The item keeps its old packs until you do.";
      else { if (r.packs.length) x.packs = r.packs; else delete x.packs; for (const d of ["pkBuy", "pkSell"]) if (x[d] && !pkFind(x, x[d])) delete x[d]; }
    } else if (t.value && pkFind(x, t.value)) x[k] = pkFind(x, t.value).u; else delete x[k];
    persist(); render(); openItem(x.id); return true;
  }
  if (t.dataset.pk === "doc" && ui.doc){
    const D = ui.doc, tr = t.closest("tr[data-di]"), r = tr && D.lines[+tr.dataset.di], it = r && itemFromText(r.t); if (!it) return true;
    pkChange(r, it, t.value, docSub(D.kind) === "ap" || D.kind === "dn" ? "buy" : "sell", D.party, D.date); render(); return true;
  }
  if (t.dataset.pk === "ord"){
    const f = ordState().form, tr = t.closest("tr[data-oi]"), r = f && tr && f.lines[+tr.dataset.oi], it = r && itemFromText(r.t); if (!it) return true;
    pkChange(r, it, t.value, f.kind === "po" ? "buy" : "sell", f.party, f.date); render(); return true;
  }
  return false;
});
