"use strict";
/* ---------- Inventory ---------- */
// Stock is kept on journal lines, so the books and the stock records can't drift apart. A line on an inventory account
// can carry an item and a quantity (positive in, negative out); a sales line carries the item and the quantity sold (sq).
// Cost of sales, count adjustments and transfers are valued automatically by FIFO: those lines are marked auto, grouped
// in pairs by ag, and revalued by replaying every stock movement in date order whenever the books change.
//   auto "out"  stock leaving at FIFO cost         auto "in"   stock arriving (transfer in, or count gain)
//   auto "cogs" cost of sales for a sale           auto "adj"  the adjustment side of a count
//   auto "ic"   intercompany lines that keep the locations of a transfer in balance
const items = () => books.items || (books.items = []);
let itemIdx = {src:null, len:-1, map:new Map(), code:new Map()};
function itemIndex(){
  const list = items();
  if (itemIdx.src !== list || itemIdx.len !== list.length){
    itemIdx = {src:list, len:list.length, map:new Map(list.map(x => [x.id, x])), code:new Map()};
    for (const x of list){ itemIdx.code.set(keyOf(x.code), x); if (x.barcode) itemIdx.code.set("sku:" + keyOf(x.barcode), x); }
  }
  return itemIdx;
}
const itemById = id => id ? itemIndex().map.get(id) : undefined;
const itemByCode = code => itemIndex().code.get(keyOf(code));
const itemLabel = x => x ? `${x.code} — ${x.name}` : "";
// What someone typed or picked: "SKU — Name", a SKU, or a barcode. (An item's SKU is kept in x.code.)
function itemFromText(v){
  const t = String(v || "").trim(); if (!t) return null;
  const code = t.split(" — ")[0].trim();
  return itemByCode(code) || itemIndex().code.get("sku:" + keyOf(t)) || items().find(x => keyOf(x.name) === keyOf(t)) || null;
}
const fmtQty = q => { const r = Math.round(q * 10000) / 10000; return r.toLocaleString("en-US", {maximumFractionDigits:4}); };
const parseQty = s => { s = String(s ?? "").replace(/[,\s]/g, ""); if (!s) return 0; const n = Number(s); return isFinite(n) ? Math.round(n * 10000) / 10000 : NaN; };
const unitCost = (v, q) => q ? v / q : 0;

// Default accounts for new items, and the accounts counts and opening stock post to (created when first needed).
function invDefaults(){
  const d = books.invDefaults || (books.invDefaults = {});
  const pick = (k, test) => { if (!acctById(d[k]) || acctById(d[k]).header){ const a = postable().find(test); d[k] = a ? a.id : ""; } return d[k]; };
  pick("inv", a => /inventory/i.test(a.name) && CATS[a.cat].t === "asset");
  pick("sales", a => baseCat(a.cat) === "income-rev");
  pick("cogs", a => baseCat(a.cat) === "exp-cogs" && !/adjust/i.test(a.name));
  return d;
}
function ensureAcct(key, name, cat, test){
  const d = invDefaults();
  if (acctById(d[key]) && !acctById(d[key]).header) return d[key];
  let a = postable().find(test);
  if (!a){ const code = nextCode(cat); a = {id:"a" + code, code, name, cat}; if (books.accounts.some(x => x.id === a.id)) a.id = "a" + uid(); books.accounts.push(a); }
  d[key] = a.id; return a.id;
}
const adjAcct = () => ensureAcct("adj", "Inventory adjustments", "exp-cogs", a => /inventory adjust/i.test(a.name));
const obAcct = () => ensureAcct("ob", "Opening balance equity", "equity", a => /opening balance/i.test(a.name));
// The accounts stock value sits on: items’ inventory accounts and, when stock sold is kept apart, those (inventory-sold.js).
const invAcctIds = () => new Set([invDefaults().inv, ...items().map(x => x.inv), ...soldAcctIds()].filter(Boolean));

// Replays every stock movement in date order, sets the value of each automatic line by FIFO, and rebuilds the
// intercompany lines of transfers. Returns true if anything changed.
function revalueInventory(){
  if (!books || !books.entries.some(e => e.lines.some(l => l.item))) return false;
  const layers = new Map(), last = new Map();
  const key = (i, l) => i + "|" + l;
  const pend = new Map();
  // Price adjustments (bills on received goods, receiving.js): layers keep the PO line they were received on (src), rcvSeen and
  // paBilled count what each PO line has received and billed so far, and padPend holds value for units billed before they arrive.
  const rcvSeen = new Map(), paBilled = new Map(), padPend = new Map();
  // Each cost layer can carry a lot number (lot): stock bought on a bill line with a lot, or opening stock with one.
  // Landed costs (landed-cost.js): layers keep the entry they came in on (lk), and lkRcv counts what each entry brought in.
  const lkRcv = new Map();
  const push = (k, q, v, lot, src, lk) => {
    const L = layers.get(k) || (layers.set(k, []), layers.get(k));
    if (src && padPend.has(src)){ v += padPend.get(src); padPend.delete(src); }
    // Stock that went below zero is made good first. The gap between what the shortfall was costed at and what this
    // stock cost stays in the item's value, so the cost layers always add up to the books.
    while (q > 1e-9 && L.length && L[0].q < 0){
      const take = Math.min(q, -L[0].q), part = v * take / q; L[0].q += take; L[0].v += part; q -= take; v -= part;
      if (Math.abs(L[0].q) < 1e-9){ v += L[0].v; L.shift(); }
    }
    if (pend.has(k)){ v += pend.get(k); pend.delete(k); }
    if (q > 1e-9) L.push({q, v, lot:lot || "", ...(src ? {src} : {}), ...(lk ? {lk} : {})});
    else if (Math.abs(v) > 1e-9){ const pos = L.find(x => x.q > 0); if (pos) pos.v += v; else pend.set(k, v); }
  };
  // took, when given, collects the lots the stock came from: [{n lot number ("" for none), q}].
  const consume = (k, item, q, took) => {
    const L = layers.get(k) || (layers.set(k, []), layers.get(k)); let cost = 0;
    avgOut(k, item);
    if (pend.has(k)){ cost += pend.get(k); pend.delete(k); }
    while (q > 1e-9 && L.length && L[0].q > 0){ const lay = L[0], take = Math.min(q, lay.q), part = take === lay.q ? lay.v : lay.v * take / lay.q; cost += part; lay.q -= take; lay.v -= part; q -= take; if (took) took.push({n:lay.lot || "", q:take}); if (lay.q < 1e-9) L.shift(); }
    if (q > 1e-9){ const c = lastOf(item) * q; cost += c; L.push({q:-q, v:-c}); if (took) took.push({n:"", q}); }
    return cost;
  };
  // Writes the lots a movement used on its line (l.lots [{n, q}]); none when no lot numbers are involved.
  const setLots = (l, took) => {
    const m = new Map(); for (const t of took) m.set(t.n, (m.get(t.n) || 0) + t.q);
    const want = [...m].some(([n]) => n) ? [...m].map(([n, q]) => ({n, q:Math.round(q * 10000) / 10000})).filter(x => x.q > 0) : null;
    if (JSON.stringify(want) !== JSON.stringify(l.lots || null)){ if (want) l.lots = want; else delete l.lots; changed = true; }
  };
  // Stock arriving with the lots it left with (transfers), each part at its share of the value.
  const pushLots = (k, q, v, took) => {
    const tq = took.reduce((t, x) => t + x.q, 0);
    if (!tq || !took.some(x => x.n)){ push(k, q, v); return; }
    for (const t of took) push(k, t.q * q / tq, v * t.q / tq, t.n);
  };
  // The lot a customer return goes back into: the lot its invoice took the item from, when there was just one.
  const srcLot = (id, item) => { const e = byId.get(id); if (!e) return ""; const ns = new Set(); for (const l of e.lines) if (l.item === item && l.lots) for (const x of l.lots) ns.add(x.n); return ns.size === 1 ? [...ns][0] : ""; };
  const order = books.entries.map((e, i) => ({e, i, inbound: e.lines.some(l => l.item && l.qty > 0 && !l.auto) && !e.lines.some(l => l.auto) ? 0 : 1}));
  order.sort((x, y) => x.e.date < y.e.date ? -1 : x.e.date > y.e.date ? 1 : x.inbound - y.inbound || x.i - y.i);
  const byId = new Map(books.entries.map(e => [e.id, e]));
  // Unit cost an invoice's items left at, for a customer return linked to it.
  const srcCost = (id, item) => { const e = byId.get(id); if (!e) return null; let c = 0, q = 0; for (const l of e.lines){ if (l.item !== item) continue; if (l.auto === "cogs") c += l.d - l.c; if (l.sq > 0) q += l.sq; } return q ? c / q : null; };
  let curDate = "";
  // Average-cost items (costing.js) take stock out at the average of every layer, so the layers are set to that average first.
  const avgOut = (k, item) => { if (typeof cmOn !== "function" || cmOn(item, curDate).cm !== "avg") return; const L = layers.get(k); if (!L) return; let q = 0, v = 0; for (const x of L) if (x.q > 0){ q += x.q; v += x.v; } if (q > 1e-9) for (const x of L) if (x.q > 0) x.v = v * x.q / q; };
  const lastOf = item => { const s = typeof cmOn === "function" ? cmOn(item, curDate) : null; return s && s.cm === "std" ? s.std : (last.get(item) || 0); };
  let changed = false;
  const setV = (l, d, c) => { d = Math.round(d); c = Math.round(c); if (l.d !== d || l.c !== c){ l.d = d; l.c = c; changed = true; } };
  // A bill's price difference on received goods (auto "pa" on the inventory account, "pac" on cost of sales; pad = the
  // difference, paq = units billed, pap = the PO line). The bill covers that PO line's units in the order they arrived, after
  // those earlier bills covered, and FIFO sold the earliest first: its units still on hand at the bill's location (or not yet
  // received) take their share onto the stock received on that line; the rest goes to cost of sales.
  const paApply = (pa, pac) => {
    const k = key(pa.item, pa.loc), pol = pa.pap, qG = pa.paq || 0, diff = pa.pad || 0;
    if (!qG){ setV(pa, 0, 0); if (pac) setV(pac, diff > 0 ? diff : 0, diff < 0 ? -diff : 0); return; }
    const L = layers.get(k) || [], tagged = L.filter(x => x.q > 0 && x.src === pol), onH = tagged.reduce((t, x) => t + x.q, 0);
    const R = rcvSeen.get(pol) || 0, B0 = paBilled.get(pol) || 0, sold = Math.max(0, R - onH);
    const soldMine = Math.min(qG, Math.max(0, Math.min(B0 + qG, sold) - B0)), future = Math.min(qG - soldMine, Math.max(0, B0 + qG - R));
    const vInv = Math.round(diff * (qG - soldMine) / qG), vFut = Math.round(diff * future / qG), vNow = vInv - vFut, vCost = diff - vInv;
    setV(pa, vInv > 0 ? vInv : 0, vInv < 0 ? -vInv : 0);
    if (pac) setV(pac, vCost > 0 ? vCost : 0, vCost < 0 ? -vCost : 0);
    if (vFut) padPend.set(pol, (padPend.get(pol) || 0) + vFut);
    if (vNow){
      if (onH > 1e-9) for (const x of tagged) x.v += vNow * x.q / onH;
      else { const pos = L.find(x => x.q > 0); if (pos) pos.v += vNow; else pend.set(k, (pend.get(k) || 0) + vNow); }
    }
  };
  // A landed cost (auto "lc" on the inventory account, "lcc" on cost of sales; lcs = the entry the stock came in on, lcv = the
  // amount): the share for that entry's units still on hand at the location goes onto them, the rest to cost of sales.
  const lcApply = (lc, lcc) => {
    const k = key(lc.item, lc.loc), amt = lc.lcv || 0, R = lkRcv.get(lc.lcs + "|" + k) || 0;
    const L = layers.get(k) || [], tagged = L.filter(x => x.q > 0 && x.lk === lc.lcs), onH = tagged.reduce((t, x) => t + x.q, 0);
    const vInv = R > 1e-9 ? Math.round(amt * Math.min(1, onH / R)) : 0, vCost = amt - vInv;
    setV(lc, vInv > 0 ? vInv : 0, vInv < 0 ? -vInv : 0);
    if (lcc) setV(lcc, vCost > 0 ? vCost : 0, vCost < 0 ? -vCost : 0);
    if (vInv && onH > 1e-9) for (const x of tagged) x.v += vInv * x.q / onH;
  };
  for (const {e} of order){
    curDate = e.date;
    const groups = new Map(); let auto = false;
    const billed = [];
    for (const l of e.lines){
      if (!l.item) continue;
      if (l.pol && l.rq && !l.ag) billed.push(l);
      if (l.ag){ auto = true; if (!groups.has(l.ag)) groups.set(l.ag, []); groups.get(l.ag).push(l); continue; }
      if (l.qty > 0){ const v = l.d - l.c; push(key(l.item, l.loc), l.qty, v, l.lot, l.rpol, e.id); lkRcv.set(e.id + "|" + key(l.item, l.loc), (lkRcv.get(e.id + "|" + key(l.item, l.loc)) || 0) + l.qty); if (l.rpol) rcvSeen.set(l.rpol, (rcvSeen.get(l.rpol) || 0) + l.qty); last.set(l.item, unitCost(v, l.qty)); }
      else if (l.qty < 0){ const took = []; consume(key(l.item, l.loc), l.item, -l.qty, took); setLots(l, took); }
    }
    const addBilled = () => { for (const l of billed) paBilled.set(l.pol, (paBilled.get(l.pol) || 0) + l.rq); };
    if (!auto){ addBilled(); continue; }
    for (const g of groups.values()){
      const pa = g.find(l => l.auto === "pa");
      if (pa){ paApply(pa, g.find(l => l.auto === "pac")); continue; }
      const lc = g.find(l => l.auto === "lc");
      if (lc){ lcApply(lc, g.find(l => l.auto === "lcc")); continue; }
      // A build: every component leaves at FIFO cost and the finished item comes in at their total, plus labour and overhead.
      const bin = g.find(l => l.auto === "bin");
      if (bin){
        let v = 0;
        for (const o of g) if (o.auto === "out"){ const took = [], c = Math.round(consume(key(o.item, o.loc), o.item, -o.qty, took)); setV(o, 0, c); setLots(o, took); v += c; }
        v += bin.bx || 0; setV(bin, v, 0); push(key(bin.item, bin.loc), bin.qty, v, bin.lot); last.set(bin.item, unitCost(v, bin.qty));
        continue;
      }
      const out = g.find(l => l.auto === "out"), inn = g.find(l => l.auto === "in"), cost = g.find(l => l.auto === "cogs" || l.auto === "adj");
      if (out){
        const took = [], v = consume(key(out.item, out.loc), out.item, -out.qty, took);
        setV(out, 0, v); setLots(out, took);
        if (inn){ setV(inn, v, 0); setLots(inn, took); pushLots(key(inn.item, inn.loc), inn.qty, Math.round(v), took); }
        if (cost && cost.fix != null){ const diff = cost.fix - Math.round(v); setV(cost, diff < 0 ? -diff : 0, diff > 0 ? diff : 0); }
        else if (cost) setV(cost, v, 0);
      } else if (inn){
        const sc = inn.src ? srcCost(inn.src, inn.item) : null;
        const v = (sc != null ? sc : lastOf(inn.item)) * inn.qty, lot = inn.src ? srcLot(inn.src, inn.item) : (inn.lot || "");
        setV(inn, v, 0); setLots(inn, lot ? [{n:lot, q:inn.qty}] : []); push(key(inn.item, inn.loc), inn.qty, Math.round(v), lot);
        if (cost) setV(cost, 0, v);
      } else {
        // A damaged customer return: the sale's cost moves from cost of sales to Inventory adjustments; no stock comes back.
        const cg = g.find(l => l.auto === "cogs" && l.rq), ad = g.find(l => l.auto === "adj");
        if (cg){ const sc = cg.src ? srcCost(cg.src, cg.item) : null, v = (sc != null ? sc : lastOf(cg.item)) * cg.rq; setV(cg, 0, v); if (ad) setV(ad, v, 0); }
      }
    }
    addBilled();
    // Transfers: rebuild the intercompany lines from the new values.
    if (e.lines.some(l => l.auto === "out") && e.lines.some(l => l.auto === "in")){
      const before = JSON.stringify(e.lines.filter(l => l.auto === "ic"));
      const base = e.lines.filter(l => l.auto !== "ic"), rec = icAcct("rec"), pay = icAcct("pay");
      const extra = rec && pay ? icLines(icPairs(base), rec.id, pay.id).map(x => ({...x, auto:"ic"})) : [];
      for (const x of extra) for (const k of Object.keys(x)) if (x[k] === undefined) delete x[k];
      if (JSON.stringify(extra) !== before){ e.lines = [...base, ...extra]; changed = true; }
    }
  }
  return changed;
}

// Lines that change stock: a quantity in or out, or a price adjustment (auto "pa", value only).
const stkLine = l => l.item && (l.qty || l.auto === "pa" || l.auto === "lc");
// Quantity and value on hand by item and location, as of a date, straight from the journal lines.
function stockSums(asOf = "9999-12-31", locFilter = "", exceptId = ""){
  const m = new Map();
  for (const e of books.entries){
    if (e.date > asOf) break;
    if (exceptId && e.id === exceptId) continue;
    for (const l of e.lines){
      if (!stkLine(l) || (locFilter && l.loc !== locFilter)) continue;
      const k = l.item + "|" + l.loc, s = m.get(k) || (m.set(k, {item:l.item, loc:l.loc, q:0, v:0}), m.get(k));
      s.q += l.qty || 0; s.v += l.d - l.c;
    }
  }
  return m;
}
// Items an invoice or vendor return would take below zero, as of its date.
function stockShort(d){
  if (!d || !(d.type === "ar" || d.type === "dn" || d.type === "sr") || !d.items || !d.date) return [];
  const need = new Map();
  for (const r of itemRowLines(d).lines){ const k = r.item + "|" + r.loc; need.set(k, (need.get(k) || 0) + r.iq); }
  if (!need.size) return [];
  const have = stockSums(d.date, "", d.id), out = [];
  for (const [k, q] of need){ const h = (have.get(k) || {q:0}).q; if (q > h + 1e-9){ const [it, loc] = k.split("|"); out.push(`${itemById(it).code} at ${(locById(loc) || {}).code || "?"} has ${fmtQty(h)}, this takes ${fmtQty(q)}`); } }
  return out;
}
function stockByItem(asOf, locFilter){
  const by = new Map();
  for (const s of stockSums(asOf, locFilter).values()){ const t = by.get(s.item) || (by.set(s.item, {q:0, v:0, locs:[]}), by.get(s.item)); t.q += s.q; t.v += s.v; t.locs.push(s); }
  return by;
}
const invState = () => ui.inv || (ui.inv = {tab:"items", q:"", shown:200, low:false, loc:"", rows:[], msg:"", done:"", from:fiscalYearOf(TODAY).start, to:TODAY});

/* Inventory screens */
function renderInventory(){
  const S = invState(), tabs = [["items","Items"],["stock","Stock on hand"],["opening","Opening stock"],["count","Stock count"],["transfer","Transfer"],["assemblies","Assemblies"],["sales","Sales by item"],["reorder","Reorder"]];
  const head = `<div class="seg sub-tabs" role="group" aria-label="Inventory">${tabs.map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="inv-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg bad">${esc(S.msg)}</p>` : ""}${S.done ? `<p class="msg ok">${esc(S.done)}</p>` : ""}`;
  const body = S.tab === "link" ? invLinkView() : S.tab === "stock" ? invStockView() : S.tab === "opening" ? invMoveView("opening") : S.tab === "count" ? invCountView() : S.tab === "transfer" ? invMoveView("transfer") : S.tab === "reorder" ? invReorderView() : S.tab === "assemblies" ? asmView() : S.tab === "sales" ? invSalesView() : invItemsView();
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}${body}</div>`;
}
const acctPick = (attr, sel, test) => `<select ${attr}>${postable().filter(test).map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select>`;
const isInvAcct = a => CATS[a.cat].t === "asset" && !a.sub && !a.ic && baseCat(a.cat) !== "asset-cash";
// An item’s inventory account: not one that holds stock sold.
const isStockAcct = a => isInvAcct(a) && !soldAcctIds().has(a.id);
const isSalesAcct = a => CATS[a.cat].t === "income";
const isCogsAcct = a => CATS[a.cat].t === "expense";
function itemMatches(x, q){ return !q || [x.code, x.name, x.barcode, x.cat, x.coll, x.licensor, x.desc].some(v => keyOf(v).includes(q)); }
/* The Items table sorts by any column (S.sort, S.desc): select a heading to sort by it, again to reverse. Text sorts A to Z
   first, numbers largest first; blanks go last either way, and ties fall back to SKU. */
const ITEM_COLS = [
  ["code", "SKU", "t", x => x.code], ["name", "Name", "t", x => x.name], ["cat", "Category", "t", x => x.cat], ["coll", "Collection", "t", x => x.coll],
  ["licensor", "Licensor", "t", x => x.lic === "lic" ? x.licensor : ""], ["unit", "Unit", "t", x => x.unit],
  ["q", "On hand", "n", (x, s) => s.q], ["ord", "On order", "n", (x, s, o) => o || null], ["v", "Value", "n", (x, s) => s.v],
  ["cm", "Cost method", "t", x => CM_NAMES[cmOn(x, TODAY).cm]], ["uc", "Unit cost", "n", (x, s) => itemUnitCost(x, s)], ["wholesale", "Wholesale", "n", x => x.wholesale || null], ["price", "MSRP", "n", x => x.price || null],
  ["mg", "Margin", "n", (x, s) => itemMargin(x, s, x.wholesale)], ["reorder", "Reorder at", "n", x => x.reorder],
];
function itemsSorted(list, stock, onOrd, S){
  const col = ITEM_COLS.find(c => c[0] === S.sort) || ITEM_COLS[0], [, , type, get] = col;
  const val = x => { const v = get(x, stock.get(x.id) || {q:0, v:0}, onOrd.get(x.id)); return v === "" || v == null || (type === "n" && isNaN(v)) ? null : v; };
  const dir = (type === "n" ? -1 : 1) * (S.desc ? -1 : 1);
  return list.map(x => ({x, v:val(x)})).sort((a, b) => {
    if (a.v === null || b.v === null) return a.v === b.v ? byCodeStr(a.x, b.x) : a.v === null ? 1 : -1;
    const c = type === "n" ? a.v - b.v : nameCmp(String(a.v), String(b.v));
    return c ? c * dir : byCodeStr(a.x, b.x);
  }).map(r => r.x);
}
function invItemsView(){
  const S = invState(), D = invDefaults(), stock = stockByItem(), q = keyOf(S.q);
  const onOrd = ordOnOrder();
  const list = itemsSorted(items().filter(x => itemMatches(x, q)), stock, onOrd, S), shown = list.slice(0, S.shown);
  const sortCol = (ITEM_COLS.find(c => c[0] === S.sort) || ITEM_COLS[0])[0];
  const th = ([k, label, type]) => { const on = k === sortCol, up = on && ((type === "n") === !!S.desc);
    return `<th class="${type === "t" ? "l" : ""}" ${on ? `aria-sort="${up ? "ascending" : "descending"}"` : ""}${k === "mg" ? ` title="Gross margin at the wholesale price, over the unit cost (or the last purchase cost when none is on hand)"` : ""}><button class="th-sort${on ? " on" : ""}" data-act="item-sort" data-k="${k}">${label}<span class="th-arrow" aria-hidden="true">${on ? (up ? "↑" : "↓") : "↕"}</span></button></th>`; };
  const rows = shown.map(x => { const s = stock.get(x.id) || {q:0, v:0}, low = x.reorder != null && s.q <= x.reorder;
    return `<tr><td class="l" style="white-space:nowrap"><button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code)}</button></td><td class="l" style="white-space:normal">${esc(x.name)}${licBadge(x)}</td>
      <td class="l">${roNone(x.cat, "–")}</td><td class="l">${roNone(x.coll, "–")}</td><td class="l">${x.lic === "lic" ? roNone(x.licensor, "–") : `<span class="hint">Non-licensed</span>`}</td>
      <td class="l">${esc(x.unit || "")}</td><td class="${low ? "late" : ""}">${fmtQty(s.q)}</td><td>${onOrd.get(x.id) ? fmtQty(onOrd.get(x.id)) : "–"}</td><td>${money(Math.round(s.v))}</td><td class="l"><button class="acct" data-act="cm-edit" data-id="${x.id}" title="Change the cost method or standard cost">${CM_NAMES[cmOn(x, TODAY).cm]}</button></td><td>${(c => c == null ? "–" : NF.format(c / 100))(itemUnitCost(x, s))}</td><td>${x.wholesale ? NF.format(x.wholesale/100) : "–"}</td><td>${x.price ? NF.format(x.price/100) : "–"}</td>${(mg => `<td class="${mg != null && mg < 0 ? "late" : ""}">${mg == null ? "–" : fmtMargin(mg)}</td>`)(itemMargin(x, s, x.wholesale))}<td>${x.reorder != null ? fmtQty(x.reorder) : "–"}</td><td class="act-col"><button class="btn mini-btn" data-act="item-copy" data-id="${x.id}" aria-label="Copy ${esc(x.code)}">Copy</button></td></tr>`; }).join("");
  const cp = itemCopySrc(), pre = v => cp && v != null && v !== "" ? ` value="${esc(v)}"` : "";
  const listHtml = `<section class="panel">
      <div class="ent-head"><h2>Items <span class="hint">(${items().length.toLocaleString()})</span></h2>
        <input type="search" data-inv="q" value="${esc(S.q)}" placeholder="Search SKU, name, barcode, category, collection or licensor" aria-label="Search items">
        <div class="row"><label class="btn">Import items (CSV)<input type="file" hidden accept=".csv,.tsv,.txt" data-inv-file="items"></label>${downloads ? `<button class="btn" data-act="items-csv">Export CSV</button><button class="btn" data-act="items-template">Template</button>` : ""}</div></div>
      <p class="hint" style="margin:0 0 10px">Quantities and values are for all locations, today. Unit cost is what each unit on hand is held at under the item’s cost method; a standard-cost item with none on hand shows its standard cost. Select a SKU to see the item, its stock by location and its history; Edit there changes it. Copy starts a new item with the same details. A quantity in red is at or below the reorder point. Select a column heading to sort by it, and again to reverse. In the import template, a * before a column name marks one every item needs; licensed items also need Licensor and both royalty rates.</p>
      ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:1120px"><thead><tr>${ITEM_COLS.map(th).join("")}<th class="act-col"><span class="sr">Copy</span></th></tr></thead><tbody>${rows}</tbody></table></div>
        ${list.length > shown.length ? `<div class="more"><button class="btn" data-act="inv-more">Show more (${(list.length - shown.length).toLocaleString()})</button></div>` : ""}`
        : q ? `<p class="hint">No items match that search.</p>` : emptyState("No items yet", "Add the products you buy and sell to track stock, costs and margins.", `<button class="btn primary" data-act="item-new">New item</button><label class="btn">Import from CSV<input type="file" hidden accept=".csv,.tsv,.txt" data-inv-file="items"></label>`)}
    </section>`;
  return `${!foOpen("item") ? "" : `<section class="panel" id="item-add">
      <h2>Add an item</h2>
      ${cp ? `<p class="hint" style="margin:0 0 10px">Copying <strong>${esc(cp.code)} ${esc(cp.name)}</strong>. Enter a new SKU, check the rest, then add it. ${cp.barcode || cp.asin ? "The barcode and ASIN are left out, since each belongs to one item. " : ""}Its cost method comes along; stock and bill of materials don’t.</p>` : ""}
      <div class="fields hdr">
        <label><span class="lbl">SKU${REQ}</span><input id="ni-code" autocomplete="off" placeholder="For example, HB-12OZ"></label>
        <label><span class="lbl">Name${REQ}</span><input id="ni-name"${cp ? pre(`${cp.name} (copy)`) : ""} placeholder="For example, House Blend 12 oz bag"></label>
        <label><span class="lbl">Category${REQ}</span><select id="ni-cat" data-catpick="ni-cat-new">${itemCatOptions(cp ? cp.cat : "")}</select><input id="ni-cat-new" ${itemCats().length ? "hidden" : ""} placeholder="New category name, for example Coffee" aria-label="New category name"></label>
        <label class="wide" style="grid-column:1 / -1"><span class="lbl">Description${REQ}</span><input id="ni-desc"${cp ? pre(cp.desc) : ""} placeholder="For example, Medium roast, whole bean, 12 oz resealable bag"></label>
        ${licFieldsAdd(cp)}
        <label>Unit<select id="ni-unit" data-catpick="ni-unit-new">${itemUnitOptions(cp ? cp.unit : "each")}</select><input id="ni-unit-new" hidden placeholder="New unit, for example roll" aria-label="New unit"></label>
        <label>Barcode<input id="ni-barcode" autocomplete="off" placeholder="Optional"></label>
        <label><span class="lbl">Wholesale price${REQ}</span><input id="ni-wholesale"${cp && cp.wholesale ? pre(centsToInput(cp.wholesale)) : ""} inputmode="decimal" placeholder="0.00"></label>
        <label><span class="lbl">MSRP${REQ}</span><input id="ni-price"${cp && cp.price ? pre(centsToInput(cp.price)) : ""} inputmode="decimal" placeholder="0.00"></label>
        <label>Reorder at (quantity)<input id="ni-reorder"${cp && cp.reorder != null ? pre(fmtQty(cp.reorder)) : ""} inputmode="decimal" placeholder="Optional"></label>
        <label>Reorder quantity<input id="ni-reorderqty"${cp && cp.reorderQty > 0 ? pre(fmtQty(cp.reorderQty)) : ""} inputmode="decimal" placeholder="Optional"></label>
        <label>Inventory account${acctPick('id="ni-inv"', (cp && cp.inv) || D.inv, isStockAcct)}</label>
        <label>Sales account${acctPick('id="ni-sales"', (cp && cp.sales) || D.sales, isSalesAcct)}</label>
        <label>Cost of sales account${acctPick('id="ni-cogs"', (cp && cp.cogs) || D.cogs, isCogsAcct)}</label>
      </div>
      <div class="form-foot"><span class="msg bad" id="ni-msg"></span><button class="btn" data-act="item-cancel">Cancel</button><button class="btn primary" data-act="item-add">Add item</button></div>
    </section>`}
    ${listHtml}
    ${itemCatsPanel()}${itemUnitsPanel()}${itemCollsPanel()}`;
}
function invStockView(){
  const S = invState(), asOf = S.asOf || TODAY, by = stockByItem(asOf, S.loc), q = keyOf(S.q);
  let list = items().filter(x => itemMatches(x, q)).map(x => ({x, s: by.get(x.id) || {q:0, v:0, locs:[]}})).filter(r => r.s.q || r.s.v || (S.low && r.x.reorder != null));
  if (S.low) list = list.filter(r => r.x.reorder != null && r.s.q <= r.x.reorder);
  if (S.neg) list = list.filter(r => r.s.q < -1e-9 || r.s.locs.some(l => l.q < -1e-9));
  list.sort((a, b) => byCodeStr(a.x, b.x));
  const totQ = list.reduce((t, r) => t + r.s.v, 0);
  const all = [...stockByItem(asOf).values()].reduce((t, s) => t + s.v, 0);
  const sums0 = sums(d => d <= asOf, true), glInv = [...invAcctIds()].reduce((t, id) => t + (sums0[id] || 0), 0);
  const locs = [...books.locations].sort(byCodeStr), shown = list.slice(0, S.shown);
  const rows = shown.map(r => `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l" style="white-space:normal">${esc(r.x.name)}</td>
    ${S.loc ? "" : `<td class="l" style="white-space:normal">${r.s.locs.filter(s => s.q).map(s => `${esc((locById(s.loc) || {}).code || "?")}: ${fmtQty(s.q)}`).join(", ") || "–"}</td>`}
    <td class="${r.x.reorder != null && r.s.q <= r.x.reorder ? "late" : ""}">${fmtQty(r.s.q)}</td><td>${r.x.reorder != null ? fmtQty(r.x.reorder) : "–"}</td><td>${money(Math.round(r.s.v))}</td></tr>`).join("");
  return `<section class="panel">
    <div class="ent-head"><h2>Stock on hand</h2>${downloads ? `<button class="btn" data-act="stock-csv">Export CSV</button>` : ""}</div>
    <div class="period" style="margin:0 0 6px;max-width:none">
      <label>As of${dateBox(`data-inv="asOf"`, asOf)}</label>
      <label>Location<select data-inv="loc"><option value="">All locations</option>${locs.map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
      <label>Search<input type="search" data-inv="q" value="${esc(S.q)}" placeholder="SKU, name or barcode"></label>
      <label class="inline" style="align-self:end"><input type="checkbox" data-inv="low" ${S.low ? "checked" : ""}> Only items to reorder</label>
      <label class="inline" style="align-self:end"><input type="checkbox" data-inv="neg" ${S.neg ? "checked" : ""}> Only negative stock</label>
    </div>
    ${S.loc || S.q || S.low ? "" : `<div class="recon"><div class="fig"><span>Inventory accounts, general ledger</span><span>${money(glInv, false)}</span></div><div class="fig"><span>Items, valued at cost</span><span>${money(Math.round(all), false)}</span></div>
      <div class="verdict ${Math.round(all) === glInv ? "" : "bad"}"><span class="dot"></span>${Math.round(all) === glInv ? "Item values agree with the general ledger." : `<span>${NF.format(Math.abs(glInv - Math.round(all))/100)} on the inventory accounts isn’t linked to items, for example entries posted to Inventory without an item. <button class="linkish" data-act="inv-tab" data-v="link">Link it to items</button></span>`}</div></div>`}
    ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:760px"><thead><tr><th class="l">SKU</th><th class="l">Name</th>${S.loc ? "" : `<th class="l">By location</th>`}<th>On hand</th><th>Reorder at</th><th>Value</th></tr></thead><tbody>${rows}
      <tr class="tot"><td class="l" colspan="${S.loc ? 4 : 5}">Total</td><td>${money(Math.round(totQ), false)}</td></tr></tbody></table></div>
      ${list.length > shown.length ? `<div class="more"><button class="btn" data-act="inv-more">Show more (${(list.length - shown.length).toLocaleString()})</button></div>` : ""}` : `<p class="hint">${S.neg ? "No items have negative stock." : S.low ? "No items are at or below their reorder point." : "No stock for these filters."}</p>`}
  </section>`;
}
const itemList = () => `<datalist id="item-dl">${sortByName(items()).map(x => `<option value="${esc(itemLabel(x))}">`).join("")}</datalist>`;
// Opening stock and transfers share one form: rows of item and quantity (and unit cost, for opening stock).
function invMoveView(kind){
  const S = invState(), M = S[kind] || (S[kind] = {date:TODAY, loc:onlyId(books.locations) || bkDefaultDims().loc, to:"", dept:bkDefaultDims().dept, rows:[{t:"", q:"", c:""}]});
  const opening = kind === "opening", by = !opening && M.loc ? stockByItem(M.date, M.loc) : null;
  const locOpts = sel => [...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const rows = M.rows.map((r, i) => { const it = itemFromText(r.t), have = by && it ? (by.get(it.id) || {q:0}).q : null;
    return `<tr data-mi="${i}"><td style="min-width:20em"><input list="item-dl" data-mv="t" value="${esc(r.t)}" placeholder="SKU, name or barcode" style="width:100%" aria-label="Item, row ${i+1}">${r.t && !it ? `<div class="prob">No item with that SKU</div>` : ""}</td>
      <td class="amt"><input class="amt" data-mv="q" value="${esc(r.q)}" inputmode="decimal" placeholder="0" aria-label="Quantity, row ${i+1}">${have != null ? `<div class="hint">${fmtQty(have)} on hand</div>` : ""}</td>
      ${opening ? `<td class="amt"><input class="amt" data-mv="c" value="${esc(r.c)}" inputmode="decimal" placeholder="0.00" aria-label="Unit cost, row ${i+1}"></td><td class="amt">${it && parseQty(r.q) && parseAmt(r.c) >= 0 ? NF.format(Math.round(parseQty(r.q) * parseAmt(r.c))/100) : ""}</td>` : ""}
      <td><button class="x" data-act="mv-rm" data-i="${i}" aria-label="Remove row ${i+1}">×</button></td></tr>`; }).join("");
  return `<section class="panel">${itemList()}
    <h2>${opening ? "Opening stock" : "Transfer stock between locations"}</h2>
    <p class="hint">${opening ? "Date it on or before your first purchase or sale of these items. Enter the quantity and unit cost of each item at a location when you start tracking inventory. It posts the value to the item’s inventory account against Opening balance equity, and becomes each item’s first cost." : "Stock moves at its cost at the sending location, by the item’s cost method. Intercompany lines are added so each location stays in balance."}</p>
    <div class="fields hdr">
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-mv="date"`, M.date)}</label>
      <label><span class="lbl">${opening ? "Location" : "From location"}${REQ}</span><select data-mv="loc"><option value="">Choose location</option>${locOpts(M.loc)}</select></label>
      ${opening ? "" : `<label><span class="lbl">To location${REQ}</span><select data-mv="to"><option value="">Choose location</option>${locOpts(M.to)}</select></label>`}
      <label><span class="lbl">Department${REQ}</span><select data-mv="dept">${dimOptions(books.departments, M.dept, "department")}</select></label>
    </div>
    <div class="st-wrap"><table class="lines" style="min-width:${opening ? 720 : 560}px"><thead><tr><th>Item${REQ}</th><th class="amt">Quantity${REQ}</th>${opening ? `<th class="amt">Unit cost${REQ}</th><th class="amt">Value</th>` : ""}<th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${opening ? "" : `<label class="inline" style="margin-top:10px"><input type="checkbox" data-mv="negOk" ${M.negOk ? "checked" : ""}> Allow negative stock</label>`}
    <div class="row" style="margin-top:10px"><button class="btn" data-act="mv-add">Add row</button>${opening ? `<label class="btn">Import CSV<input type="file" hidden accept=".csv,.tsv,.txt" data-inv-file="opening"></label><span class="hint" style="align-self:center">Columns: Item code, Location code, Quantity, Unit cost.</span>` : ""}</div>
    <div class="form-foot"><span class="msg" id="mv-msg"></span><button class="btn primary" data-act="mv-post" data-kind="${kind}">${opening ? "Post opening stock" : "Post transfer"}</button></div>
  </section>`;
}
// Inventory account value that isn't on item lines (posted without an item), by account.
function untrackedByAcct(asOf){
  const ids = invAcctIds(), m = new Map();
  for (const e of books.entries){ if (e.date > asOf) break; for (const l of e.lines){ if (!ids.has(l.a) || l.item || l.ia) continue; m.set(l.a, (m.get(l.a) || 0) + l.d - l.c); } }
  for (const [k, v] of m) if (!v) m.delete(k);
  return m;
}
// Values each row: a unit cost if given, otherwise a share of what's left on its account, by quantity.
function linkPlan(K){
  const un = untrackedByAcct(K.date), probs = [], rows = [];
  K.rows.forEach((r, i) => {
    if (!String(r.t).trim() && !String(r.q).trim()) return;
    const it = itemFromText(r.t), q = parseQty(r.q), c = String(r.c ?? "").trim() === "" ? null : parseAmt(r.c);
    if (!it) return probs.push(`row ${i + 1}: choose an item`);
    if (!(q > 0)) return probs.push(`row ${i + 1}: quantity must be more than zero`);
    if (qtyProb(it, q)) return probs.push(`row ${i + 1}: ${qtyProb(it, q)}`);
    if (c !== null && isNaN(c)) return probs.push(`row ${i + 1}: unit cost must be a number`);
    if (!locById(r.loc)) return probs.push(`row ${i + 1}: choose a location`);
    rows.push({i, it, q, c, loc:r.loc, acct:it.inv || invDefaults().inv, v:0});
  });
  const byA = new Map(); for (const r of rows){ if (!byA.has(r.acct)) byA.set(r.acct, []); byA.get(r.acct).push(r); }
  for (const [a, list] of byA){
    const blank = list.filter(r => r.c === null);
    let left = (un.get(a) || 0) - list.filter(r => r.c !== null).reduce((t, r) => t + (r.v = Math.round(r.q * r.c)), 0);
    if (blank.length){
      if (left <= 0) probs.push(`${acctLabel(acctById(a))} has nothing left to share among rows without a unit cost; enter their costs`);
      else { const tq = blank.reduce((t, r) => t + r.q, 0); let rem = left; blank.forEach((r, j) => { r.v = j === blank.length - 1 ? rem : Math.round(left * r.q / tq); rem -= r.v; }); }
    }
  }
  const accts = new Set([...un.keys(), ...byA.keys()]);
  const rest = [...accts].map(a => ({a, v:(un.get(a) || 0) - rows.filter(r => r.acct === a).reduce((t, r) => t + r.v, 0)})).filter(x => x.v);
  return {un, rows, probs, rest};
}
function invLinkView(){
  const S = invState(), K = S.link || (S.link = {date:TODAY, dept:bkDefaultDims().dept, adjRest:false, rows:[{t:"", q:"", c:"", loc:onlyId(books.locations) || bkDefaultDims().loc}]});
  const P = linkPlan(K), total = [...P.un.values()].reduce((t, v) => t + v, 0), linked = P.rows.reduce((t, r) => t + r.v, 0), left = total - linked;
  const locOpts = sel => [...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const val = new Map(P.rows.map(r => [r.i, r.v]));
  const rows = K.rows.map((r, i) => { const it = itemFromText(r.t);
    return `<tr data-mi="${i}"><td style="min-width:18em"><input list="item-dl" data-mv="t" value="${esc(r.t)}" placeholder="SKU, name or barcode" style="width:100%" aria-label="Item, row ${i+1}">${r.t && !it ? `<div class="prob">No item with that SKU</div>` : ""}</td>
      <td><select data-mv="loc" aria-label="Location, row ${i+1}"><option value="">Choose location</option>${locOpts(r.loc)}</select></td>
      <td class="amt"><input class="amt" data-mv="q" value="${esc(r.q)}" inputmode="decimal" placeholder="0" aria-label="Quantity, row ${i+1}"></td>
      <td class="amt"><input class="amt" data-mv="c" value="${esc(r.c)}" inputmode="decimal" placeholder="Share" title="Leave blank to share what’s left by quantity" aria-label="Unit cost, row ${i+1}"></td>
      <td class="amt">${val.has(i) ? NF.format(val.get(i)/100) : ""}</td>
      <td><button class="x" data-act="mv-rm" data-i="${i}" aria-label="Remove row ${i+1}">×</button></td></tr>`; }).join("");
  return `<section class="panel">${itemList()}
    <h2>Link an existing inventory balance to items</h2>
    <p class="hint">Use this when your inventory accounts already hold value posted without items, for example from before you tracked stock. List the items and quantities that make up the balance. Rows with a unit cost use it; rows left blank share what’s left on their account, in proportion to quantity. The entry moves the value onto the items, so account totals don’t change.</p>
    <div class="fields hdr">
      <label><span class="lbl">As of${REQ}</span>${dateBox(`data-mv="date"`, K.date)}</label>
      <label><span class="lbl">Department${REQ}</span><select data-mv="dept">${dimOptions(books.departments, K.dept, "department")}</select></label>
      <label class="btn" style="align-self:end">Import CSV<input type="file" hidden accept=".csv,.tsv,.txt" data-inv-file="link"></label>
    </div>
    <div class="recon">${[...P.un.entries()].map(([a, v]) => `<div class="fig"><span>${esc(acctLabel(acctById(a)))}, not on items</span><span>${money(v, false)}</span></div>`).join("") || `<div class="fig"><span>Not on items</span><span>0.00</span></div>`}
      <div class="fig"><span>Linked by these rows</span><span>${money(linked, false)}</span></div><div class="fig"><span>Left over</span><span>${money(left, false)}</span></div></div>
    <div class="st-wrap"><table class="lines" style="min-width:820px"><thead><tr><th>Item</th><th>Location</th><th class="amt">Quantity</th><th class="amt">Unit cost</th><th class="amt">Value</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="row" style="margin-top:10px"><button class="btn" data-act="mv-add">Add row</button><span class="hint" style="align-self:center">CSV columns: SKU, Location code, Quantity, Unit cost (optional).</span></div>
    ${P.rest.length ? `<label class="inline" style="margin-top:10px"><input type="checkbox" data-mv="adjRest" ${K.adjRest ? "checked" : ""}> Post what’s left over (${NF.format(left/100)}) to Inventory adjustments, so the inventory accounts are fully on items</label>` : ""}
    ${P.probs.length ? `<p class="prob">${esc(P.probs.slice(0, 4).join("; "))}</p>` : ""}
    <div class="form-foot"><span class="msg"></span><button class="btn primary" data-act="mv-post" data-kind="link" ${P.rows.length && !P.probs.length ? "" : "disabled"}>Post link entry</button></div>
  </section>`;
}
function postLink(){
  const S = invState(), K = S.link, P = linkPlan(K);
  if (!K.date || !deptById(K.dept)){ S.msg = "Choose the date and department."; render(); return; }
  if (isLocked(K.date)){ S.msg = lockErr(K.date); render(); return; }
  if (P.probs.length || !P.rows.length){ S.msg = P.probs[0] || "Add at least one item."; render(); return; }
  if (P.rows.some(r => r.v < 0)){ S.msg = "A row would get a negative value; enter unit costs."; render(); return; }
  const lines = [];
  for (const r of P.rows){ lines.push({a:r.acct, d:r.v, c:0, loc:r.loc, dept:K.dept, item:r.it.id, qty:r.q}, {a:r.acct, d:0, c:r.v, loc:r.loc, dept:K.dept}); }
  if (K.adjRest){ const L = P.rows[0].loc, adj = adjAcct(); for (const x of P.rest){ if (x.v > 0) lines.push({a:x.a, d:0, c:x.v, loc:L, dept:K.dept}, {a:adj, d:x.v, c:0, loc:L, dept:K.dept}); else lines.push({a:x.a, d:-x.v, c:0, loc:L, dept:K.dept}, {a:adj, d:0, c:-x.v, loc:L, dept:K.dept}); } }
  const e = {id:uid(), no:nextJeNo(), date:K.date, memo:"Existing inventory balance linked to items", lines};
  books.entries.push(e); sortEntries(books.entries); persist();
  S.link = null; S.msg = ""; S.done = `Linked ${P.rows.length} ${P.rows.length === 1 ? "item" : "items"} worth ${NF.format(P.rows.reduce((t, r) => t + r.v, 0)/100)} as ${e.no}.`; S.tab = "stock"; render();
}
function invCountView(){
  const S = invState(), C = S.count || (S.count = {date:TODAY, loc:onlyId(books.locations) || bkDefaultDims().loc, dept:bkDefaultDims().dept, counts:{}, q:"", all:false});
  const by = C.loc ? stockByItem(C.date, C.loc) : new Map(), q = keyOf(C.q);
  const list = items().filter(x => itemMatches(x, q) && (C.all || q || (by.get(x.id) || {q:0}).q || C.counts[x.id] !== undefined)).sort(byCodeStr);
  const shown = list.slice(0, S.shown);
  let diffs = 0, diffV = 0;
  for (const [id, v] of Object.entries(C.counts)){ const n = parseQty(v); if (isNaN(n) || String(v).trim() === "") continue; const s = by.get(id) || {q:0, v:0}; if (Math.abs(n - s.q) > 1e-9){ diffs++; diffV += (n - s.q) * (s.q ? s.v / s.q : 0); } }
  const rows = shown.map(x => { const s = by.get(x.id) || {q:0, v:0}, v = C.counts[x.id] ?? "", n = parseQty(v), d = String(v).trim() === "" || isNaN(n) ? null : n - s.q;
    return `<tr data-ci="${x.id}"><td class="l">${esc(x.code)}</td><td class="l" style="white-space:normal">${esc(x.name)}</td><td>${fmtQty(s.q)}</td>
      <td><input class="amt" data-cnt="${x.id}" value="${esc(v)}" inputmode="decimal" placeholder="${fmtQty(s.q)}" style="width:7em" aria-label="Counted quantity of ${esc(x.code)}"></td>
      <td class="${d && d < 0 ? "late" : ""}">${d == null || Math.abs(d) < 1e-9 ? "–" : (d > 0 ? "+" : "") + fmtQty(d)}</td></tr>`; }).join("");
  return `<section class="panel">
    <h2>Stock count</h2>
    <p class="hint">Enter what you counted. Leave an item blank to keep its quantity. Differences post to Inventory adjustments: shortages at cost, extra stock at the item’s latest cost.</p>
    <div class="fields hdr">
      <label><span class="lbl">Count date${REQ}</span>${dateBox(`data-cn="date"`, C.date)}</label>
      <label><span class="lbl">Location${REQ}</span><select data-cn="loc"><option value="">Choose location</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === C.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-cn="dept">${dimOptions(books.departments, C.dept, "department")}</select></label>
      <label>Search<input type="search" data-cn="q" value="${esc(C.q)}" placeholder="SKU, name or barcode"></label>
      <label class="inline" style="align-self:end"><input type="checkbox" data-cn="all" ${C.all ? "checked" : ""}> Show items with no stock</label>
      <label class="btn" style="align-self:end">Import counts (CSV)<input type="file" hidden accept=".csv,.tsv,.txt" data-inv-file="count"></label>
    </div>
    ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:640px"><thead><tr><th class="l">SKU</th><th class="l">Name</th><th>In records</th><th>Counted</th><th>Difference</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${list.length > shown.length ? `<div class="more"><button class="btn" data-act="inv-more">Show more (${(list.length - shown.length).toLocaleString()})</button></div>` : ""}` : `<p class="hint">No items with stock at this location. Search for an item to count it, or tick Show items with no stock.</p>`}
    <div class="form-foot"><span class="msg" id="cn-msg">${diffs ? `${diffs} ${diffs === 1 ? "difference" : "differences"}, about ${NF.format(diffV/100)}.` : "No differences entered."}</span>
      <button class="btn" data-act="cn-clear">Clear counts</button><button class="btn primary" data-act="cn-post" ${diffs ? "" : "disabled"}>Post count</button></div>
  </section>`;
}
function invSalesView(){
  const S = invState(), rows = new Map();
  for (const e of books.entries){
    if (e.date < S.from || e.date > S.to) continue;
    for (const l of e.lines){
      if (!l.item || (S.loc && l.loc !== S.loc)) continue;
      if (l.sq){ const r = rows.get(l.item) || (rows.set(l.item, {q:0, rev:0, cost:0}), rows.get(l.item)); r.q += l.sq; r.rev += l.c - l.d; }
      else if (l.auto === "cogs"){ const r = rows.get(l.item) || (rows.set(l.item, {q:0, rev:0, cost:0}), rows.get(l.item)); r.cost += l.d - l.c; }
    }
  }
  const list = [...rows.entries()].map(([id, r]) => ({x:itemById(id), ...r})).filter(r => r.x).sort((a, b) => b.rev - a.rev);
  const T = list.reduce((t, r) => ({q:t.q + r.q, rev:t.rev + r.rev, cost:t.cost + r.cost}), {q:0, rev:0, cost:0});
  const pct = (m, r) => r ? `${(m / r * 100).toFixed(1)}%` : "–";
  return `<section class="panel">
    <div class="ent-head"><h2>Sales and margin by item</h2>${downloads ? `<button class="btn" data-act="sales-csv">Export CSV</button>` : ""}</div>
    <div class="period" style="margin:0 0 10px;max-width:none">
      <label>From${dateBox(`data-inv="from"`, S.from)}</label><label>To${dateBox(`data-inv="to"`, S.to)}</label>
      <label>Location<select data-inv="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === S.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>
    </div>
    ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:820px"><thead><tr><th class="l">SKU</th><th class="l">Name</th><th>Quantity sold</th><th>Sales</th><th>Cost of sales</th><th>Margin</th><th>Margin %</th></tr></thead><tbody>
      ${list.slice(0, 500).map(r => `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l" style="white-space:normal">${esc(r.x.name)}</td><td>${fmtQty(r.q)}</td><td>${money(r.rev)}</td><td>${money(Math.round(r.cost))}</td><td>${money(Math.round(r.rev - r.cost))}</td><td>${pct(r.rev - r.cost, r.rev)}</td></tr>`).join("")}
      <tr class="tot"><td class="l" colspan="2">Total</td><td>${fmtQty(T.q)}</td><td>${money(T.rev, false)}</td><td>${money(Math.round(T.cost), false)}</td><td>${money(Math.round(T.rev - T.cost), false)}</td><td>${pct(T.rev - T.cost, T.rev)}</td></tr></tbody></table></div>
      ${list.length > 500 ? `<p class="hint">Showing the top 500 items by sales. Export to see them all.</p>` : ""}` : `<p class="hint">No item sales in this period. Item sales come from customer invoices with item lines.</p>`}
  </section>`;
}
// What kind of movement an item line is (item history and the inventory ledger).
const invKind = (e, l) => l.auto === "pa" ? "Price adjustment" : l.auto === "lc" ? "Landed cost" : e.rcv ? "Received" : e.cmr ? "Revalued" : e.bld ? (l.auto === "bin" ? "Assembled" : "Used in assembly") : e.cn ? (e.cn.kind === "ar" ? "Customer return" : "Vendor return") : /linked to items/.test(e.memo) ? "Linked balance" : l.sq ? "Sale" : e.lines.some(k => k.ag === l.ag && k.auto === "cogs") ? "Cost of sale" : e.lines.some(k => k.ag === l.ag && k.auto === "adj") ? "Count" : l.auto === "out" ? "Transfer out" : l.auto === "in" ? "Transfer in" : /opening/i.test(e.memo) ? "Opening stock" : "Purchase";
function openItem(id){
  const x = itemById(id); if (!x) return;
  ui.itemOpen = id;
  const by = stockByItem(), s = by.get(id) || {q:0, v:0, locs:[]};
  const hist = [];
  for (const e of books.entries) for (const l of e.lines) if (l.item === id && (l.qty || l.sq || l.auto === "pa" || l.auto === "lc")) hist.push({e, l});
  const used = hist.length > 0;
  const kindOf = invKind;
  const D = invDefaults();
  const dlg = $("#ledger");
  // The window opens read-only (ui.itemEdit unset); Edit shows the fields, each saved as it changes, and Done goes back.
  const edit = ui.itemEdit === id;
  const missing = ui.itemMsg || (!x.cat ? "Choose a category for this item." : !x.desc ? "Add a description for this item." : licMissing(x) || (!x.wholesale || !x.price ? "Enter the wholesale price and MSRP for this item." : ""));
  const vf = (label, v) => `<div class="iv-f"><dt>${esc(label)}</dt><dd>${v === "" || v == null ? `<span class="hint">None</span>` : esc(v)}</dd></div>`;
  const amt = c => c ? NF.format(c / 100) : "";
  const view = `<dl class="item-view">
      ${vf("SKU", x.code)}${vf("Name", x.name)}${vf("Category", x.cat || "")}
      <div class="iv-f wide"><dt>Description</dt><dd>${x.desc ? esc(x.desc) : `<span class="hint">None</span>`}</dd></div>
      ${vf("Licensed", LIC[x.lic] || "")}${vf("Collection", x.coll || "")}
      ${x.lic === "lic" ? vf("Licensor", x.licensor || "") + vf("Wholesale royalty rate", x.wr != null ? fmtPct(x.wr) + "%" : "") + vf("Retail royalty rate", x.rr != null ? fmtPct(x.rr) + "%" : "") : ""}
      ${vf("Unit", x.unit || "")}${vf("Barcode", x.barcode || "")}
      ${cfList("item").map(f => vf(f.name, cfVal(x, f))).join("")}
      ${vf("Wholesale price", amt(x.wholesale))}${vf("MSRP", amt(x.price))}${vf("Taxable", x.notTaxable ? "No" : "Yes")}${vf("Track lots", x.lots ? "Yes" : "No")}${vf("Track serial numbers", x.serial ? "Yes" : "No")}
      ${vf("Reorder at", x.reorder != null ? fmtQty(x.reorder) : "")}${vf("Reorder quantity", x.reorderQty > 0 ? fmtQty(x.reorderQty) : "")}${vf("Lead time", x.lead > 0 ? plural(x.lead, "day", "days") : "")}${vf("Case packs", pkViewText(x))}
      ${vf("Cost method", cmText(x))}${vf("Inventory account", acctLabel(acctById(x.inv || D.inv)))}${soldOn(TODAY) ? vf("Inventory sold account", acctLabel(acctById(soldAcctFor(x)))) : ""}${vf("Sales account", acctLabel(acctById(x.sales || D.sales)))}${vf("Cost of sales account", acctLabel(acctById(x.cogs || D.cogs)))}
    </dl>
    ${missing ? `<p class="msg bad" style="margin:0">${esc(missing)} Select Edit to fill it in.</p>` : ""}
    ${(x.rh || []).length ? `<h3>Royalty history</h3><table class="ledger"><thead><tr><th class="l">Sales dated</th><th class="l">Terms</th></tr></thead><tbody>${x.rh.map(r => `<tr><td class="l">Before ${esc(fmtDate(r.until))}</td><td class="l">${esc(licTermsText(r))}</td></tr>`).join("")}<tr><td class="l">From ${esc(fmtDate(x.rh[x.rh.length - 1].until))}</td><td class="l">${esc(licTermsText(licTermsOf(x)))} <span class="hint">(now)</span></td></tr></tbody></table>` : ""}`;
  const headBtns = edit
    ? `<button class="btn primary" data-act="item-view" data-id="${x.id}">Done</button>`
    : `<button class="btn primary" data-act="item-edit" data-id="${x.id}">Edit</button><button class="btn" data-act="cm-edit" data-id="${x.id}">Change cost</button><button class="btn" data-act="item-copy" data-id="${x.id}">Copy</button><button class="btn" data-act="close-ledger">Close</button>`;
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(x.code)} — ${esc(x.name)}</h2><div class="dlg-head-btns">${headBtns}</div></div>
    <div class="dlg-body">
      ${edit ? `<p class="hint" style="margin:12px 0 0">Changes are saved as you make them. Select Done when you’re finished.</p>
      <div class="fields hdr" style="margin-top:12px">
        <label><span class="lbl">SKU${REQ}</span><input data-item="code" value="${esc(x.code)}"></label>
        <label><span class="lbl">Name${REQ}</span><input data-item="name" value="${esc(x.name)}"></label>
        <label><span class="lbl">Category${REQ}</span><select data-item="cat">${itemCatOptions(x.cat || "")}</select>${ui.itemCatNew ? `<input data-item="catNew" placeholder="New category name" aria-label="New category name">` : ""}</label>
        <label class="wide" style="grid-column:1 / -1"><span class="lbl">Description${REQ}</span><input data-item="desc" value="${esc(x.desc || "")}"></label>
        ${licFieldsDlg(x)}
        <label>Unit<select data-item="unit">${itemUnitOptions(x.unit || "")}</select>${ui.itemUnitNew ? `<input data-item="unitNew" placeholder="New unit" aria-label="New unit">` : ""}</label>
        <label>Barcode<input data-item="barcode" value="${esc(x.barcode || "")}"></label>
        ${cfItemFields(x)}
        <label><span class="lbl">Wholesale price${REQ}</span><input data-item="wholesale" inputmode="decimal" value="${x.wholesale ? centsToInput(x.wholesale) : ""}"></label>
        <label><span class="lbl">MSRP${REQ}</span><input data-item="price" inputmode="decimal" value="${x.price ? centsToInput(x.price) : ""}"></label>
        <label class="check" style="align-self:end"><input type="checkbox" data-item="taxable" ${x.notTaxable ? "" : "checked"}> Taxable</label>
        <label class="check" style="align-self:end" title="Bills for this item ask for a lot number, and sales record which lots they took"><input type="checkbox" data-item="lots" ${x.lots ? "checked" : ""}> Track lots</label>
        <label class="check" style="align-self:end" title="Bills, invoices and sales receipts for this item ask for a serial number for each unit"><input type="checkbox" data-item="serial" ${x.serial ? "checked" : ""}> Track serial numbers</label>
        <label>Reorder at<input data-item="reorder" inputmode="decimal" value="${x.reorder != null ? x.reorder : ""}"></label>
        <label>Reorder quantity<input data-item="reorderQty" inputmode="decimal" value="${x.reorderQty > 0 ? x.reorderQty : ""}"></label>
        <label>Lead time (days)<input data-item="lead" inputmode="numeric" value="${x.lead > 0 ? x.lead : ""}" placeholder="Default"></label>
        ${pkFieldsHtml(x)}
        <label>Amazon ASIN<input data-item="asin" value="${esc(x.asin || "")}" placeholder="Optional, for Vendor Central" autocomplete="off"></label>
        <label>Inventory account${acctPick('data-item="inv"', x.inv || D.inv, isStockAcct)}</label>${soldOn(TODAY) ? isdPick(x) : ""}
        <label>Sales account${acctPick('data-item="sales"', x.sales || D.sales, isSalesAcct)}</label>
        <label>Cost of sales account${acctPick('data-item="cogs"', x.cogs || D.cogs, isCogsAcct)}</label>
      </div>
      <p class="msg bad" id="item-msg" style="margin:0">${esc(missing)}</p>
      ${licHistHtml(x)}` : view}
      ${itemMarginHtml(x, s)}
      <h3>On hand</h3>
      <p style="margin:4px 0">${fmtQty(s.q)}${x.unit ? " " + esc(x.unit) : ""}, ${NF.format(Math.round(s.v)/100)} at ${cmLabel(x)}${s.q ? ` (${NF.format(unitCost(s.v, s.q)/100)} each)` : ""}.${(c => c ? ` ${fmtQty(c)} committed to open sales orders, so ${fmtQty(s.q - c)} available.` : "")(soCommitted().get(x.id) || 0)}</p>
      ${s.locs.filter(l => l.q || l.v).length ? `<table class="ledger"><thead><tr><th>Location</th><th class="amt">Quantity</th><th class="amt">Value</th></tr></thead><tbody>${s.locs.filter(l => l.q || l.v).map(l => `<tr><td>${esc(dimLabel(locById(l.loc)))}</td><td class="amt">${fmtQty(l.q)}</td><td class="amt">${money(Math.round(l.v), false)}</td></tr>`).join("")}</tbody></table>` : ""}
      ${lotItemHtml(x)}
      <h3>History</h3>
      ${hist.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th>Entry</th><th>Type</th><th>Location</th><th class="amt">In</th><th class="amt">Out</th><th class="amt">Value</th></tr></thead><tbody>
        ${hist.slice(-200).reverse().map(({e, l}) => { const q = l.sq ? -l.sq : l.qty; return `<tr><td>${fmtDate(e.date)}</td><td><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button></td><td>${kindOf(e, l)}</td><td>${esc((locById(l.loc) || {}).code || "")}</td>
          <td class="amt">${q > 0 ? fmtQty(q) : ""}</td><td class="amt">${q < 0 ? fmtQty(-q) : ""}</td><td class="amt">${l.sq ? `<span class="hint">sold for</span> ${money(l.c - l.d)}` : money(l.d - l.c)}</td></tr>`; }).join("")}</tbody></table></div>
        ${hist.length > 200 ? `<p class="hint">Showing the latest 200 of ${hist.length.toLocaleString()} movements.</p>` : ""}` : `<p class="hint">No movements yet.</p>`}
      ${used || !edit ? "" : `<div class="dlg-actions" style="margin-top:14px"><button class="btn danger" data-act="item-del" data-id="${x.id}">Delete item</button></div>`}
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
/* Copy (Items table and item window): opens Add an item filled in from the item ui.itemCopy names. SKU, barcode and ASIN belong
   to one item, so they start blank; what the form doesn't show (ITEM_COPY) comes along when the item is added. */
const ITEM_COPY = ["sold", "notTaxable", "lots", "serial", "lead", "prices", "qb", "cf", "packs", "pkBuy", "pkSell"];
const itemCopySrc = () => (ui.itemCopy && itemById(ui.itemCopy)) || null;
function itemCopyExtra(x){
  const o = {}; if (x) for (const k of ITEM_COPY) if (x[k] !== undefined) o[k] = JSON.parse(JSON.stringify(x[k]));
  const m = x && cmOn(x, TODAY); if (m && m.from) o.cmh = [{...m}];   // the method in force today, from the same date
  return o;
}
function itemCopy(id){
  if (!itemById(id)) return;
  closeDlg("#ledger");
  // A new item being typed in isn't thrown away.
  if (unsavedList().includes("new item")){ $("#ni-msg").textContent = "Add or cancel this item before copying another."; foFocus("#item-add"); return; }
  const S = invState(); S.tab = "items"; S.msg = ""; S.done = "";
  ui.itemCopy = id; ui.itemEdit = null; foSet("item", true); if (ui.view === "inventory") render(); else go("inventory"); foFocus("#item-add");
}
function addItem(){
  const v = id => $(id).value.trim(), msg = $("#ni-msg");
  const code = v("#ni-code"), name = v("#ni-name"), desc = v("#ni-desc"), pick = v("#ni-cat"), catNew = v("#ni-cat-new"), cat = pick && pick !== "__new" ? pick : (pick === "__new" || !itemCats().length ? catNew : ""), barcode = v("#ni-barcode"), price = parseAmt(v("#ni-price")), reorder = v("#ni-reorder") === "" ? null : parseQty(v("#ni-reorder"));
  const miss = [!code && "a SKU", !name && "a name", !cat && (pick === "__new" || !itemCats().length ? "a name for the new category" : "a category"), !desc && "a description"].filter(Boolean);
  if (miss.length){ msg.textContent = `Enter ${miss.length > 1 ? miss.slice(0, -1).join(", ") + " and " + miss[miss.length - 1] : miss[0]}.`; return; }
  if (itemByCode(code)){ msg.textContent = `SKU ${code} is already used. Enter a different SKU.`; return; }
  if (barcode && itemIndex().code.get("sku:" + keyOf(barcode))){ msg.textContent = "That barcode is already used by another item."; return; }
  const L = licFromAdd(); if (L.err){ msg.textContent = L.err; return; }
  const wholesale = parseAmt(v("#ni-wholesale"));
  if (isNaN(price) || isNaN(wholesale) || (reorder !== null && isNaN(reorder))){ msg.textContent = "Prices and reorder quantity must be numbers."; return; }
  if (!wholesale || !price){ msg.textContent = !wholesale && !price ? "Enter the wholesale price and MSRP." : !wholesale ? "Enter the wholesale price." : "Enter the MSRP."; return; }
  if (v("#ni-unit") === "__new" && !v("#ni-unit-new")){ msg.textContent = "Enter the new unit, or choose one from the list."; return; }
  const unit = v("#ni-unit") === "__new" ? itemUnitAdd(v("#ni-unit-new")) : v("#ni-unit");
  const rq = v("#ni-reorderqty") === "" ? 0 : parseQty(v("#ni-reorderqty"));
  if (!unitDec(v("#ni-unit") === "__new" ? v("#ni-unit-new") : v("#ni-unit")) && ((rq > 0 && rq % 1) || (reorder > 0 && reorder % 1))){ msg.textContent = "This unit is counted in whole numbers, so the reorder point and quantity must be whole numbers."; return; }
  if (isNaN(rq) || rq < 0){ msg.textContent = "Reorder quantity must be a number more than zero, or blank."; return; }
  items().push({id:"i" + uid(), ...(rq ? {reorderQty:rq} : {}), code, name, desc, unit, barcode, cat:itemCatAdd(cat), price, ...(wholesale ? {wholesale} : {}), lic:L.lic, ...(L.coll ? {coll:itemCollAdd(L.coll)} : {}),
    ...(L.lic === "lic" ? {licensor:licensorAdd(L.licensor, L.wr, L.rr), wr:L.wr, rr:L.rr} : {}), reorder, inv:$("#ni-inv").value, sales:$("#ni-sales").value, cogs:$("#ni-cogs").value, ...itemCopyExtra(itemCopySrc())});
  invState().done = `Added ${code} ${name}.`; invState().msg = ""; foSet("item", false); ui.itemCopy = "";
  persist(); render();
}
// Items CSV: added or updated by SKU (kept in x.code).
// Item categories: books.itemCats (names), plus any category an item already uses. Items keep the category's name in x.cat.
function itemCats(){
  const m = new Map();
  for (const n of [...(books.itemCats || []), ...items().map(x => x.cat)]) if (n && !m.has(keyOf(n))) m.set(keyOf(n), n);
  return [...m.values()].sort(nameCmp);
}
// Adds a category if it's new and returns the name to use (an existing category's spelling when only the case differs).
function itemCatAdd(name){
  name = String(name || "").trim(); if (!name) return "";
  const ex = itemCats().find(c => keyOf(c) === keyOf(name)); if (ex) return ex;
  (books.itemCats || (books.itemCats = [])).push(name); return name;
}
// Units: the usual ones, any added (books.itemUnits), and any an item already uses.
const ITEM_UNITS = ["each", "box", "case", "pack", "pair", "dozen", "bag", "bottle", "kg", "g", "lb", "oz", "L", "mL", "gal", "m", "ft", "hour"];
function itemUnits(){
  const m = new Map();
  for (const n of [...ITEM_UNITS, ...(books.itemUnits || []), ...items().map(x => x.unit)]) if (n && !m.has(keyOf(n))) m.set(keyOf(n), n);
  return [...m.values()].sort(nameCmp);
}
function itemUnitAdd(name){
  name = String(name || "").trim(); if (!name) return "";
  const ex = itemUnits().find(u => keyOf(u) === keyOf(name)); if (ex) return ex;
  (books.itemUnits || (books.itemUnits = [])).push(name); return name;
}
function itemUnitOptions(sel){
  return `<option value="">No unit</option>${itemUnits().map(u => `<option value="${esc(u)}" ${sel && keyOf(u) === keyOf(sel) ? "selected" : ""}>${esc(u)}</option>`).join("")}<option value="__new">Add a new unit…</option>`;
}
/* Whole-number units. Counted units (each, box, case, …) take whole quantities; weights, volumes, lengths and time allow decimals, and
   so do items with no unit. A unit added by hand counts in whole numbers until changed. books.unitDec: {unit key: true (decimals
   allowed) | false (whole numbers)} overrides the default, set under Items, Units. */
const UNIT_DEC = new Set(["kg", "g", "mg", "lb", "lbs", "oz", "l", "ml", "cl", "gal", "qt", "pt", "fl oz", "m", "cm", "mm", "km", "ft", "in", "yd", "sq ft", "sq m", "m2", "hour", "hours", "hr", "minute", "day", "ton", "tonne", "kilogram", "gram", "pound", "ounce", "liter", "litre", "gallon", "meter", "metre", "foot", "feet", "inch", "yard"]);
function unitDec(u){ const k = keyOf(u); if (!k) return true; const o = (books.unitDec || {})[k]; return o !== undefined ? !!o : UNIT_DEC.has(k); }
const itemWhole = x => !!x && !unitDec(x.unit);
const qtyProb = (x, q) => itemWhole(x) && Math.abs(q - Math.round(q)) > 1e-9 ? `${x.code} uses the unit “${x.unit}”, so its quantity must be a whole number` : "";
function itemUnitsPanel(){
  const used = new Map(); for (const x of items()) if (x.unit) used.set(keyOf(x.unit), (used.get(keyOf(x.unit)) || 0) + 1);
  const list = itemUnits(), m = ui.unitMsg;
  // Folded by default: the list is long and rarely changed. It stays open while someone is working in it.
  return `<details class="panel stack fold" id="item-units" data-fold="units" ${foldOpen("units") || m ? "open" : ""}>
    <summary><h2>Units <span class="hint">(${list.length})</span></h2><span class="hint">Which units allow decimal quantities</span></summary>
    <p class="hint" style="margin:0">Whether an item’s quantities can have decimals depends on its unit. Counted units such as each, box and case take whole numbers; weights, volumes, lengths and time allow decimals, and so do items with no unit. Invoices, bills, orders, stock counts, opening stock, transfers and imports check this.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="st-wrap"><table class="accts"><thead><tr><th>Unit</th><th class="amt">Items</th><th>Quantities</th></tr></thead><tbody>${list.map(u => `<tr><td>${esc(u)}</td><td class="amt">${used.get(keyOf(u)) || 0}</td>
      <td><label class="inline"><input type="checkbox" data-unitdec="${esc(u)}" ${unitDec(u) ? "checked" : ""}> Decimals allowed</label></td></tr>`).join("")}</tbody></table></div>
  </details>`;
}
function unitDecSet(u, on){
  const k = keyOf(u), d = books.unitDec || (books.unitDec = {});
  if (on === UNIT_DEC.has(k)) delete d[k]; else d[k] = on;
  if (!Object.keys(d).length) delete books.unitDec;
  const stock = stockByItem(), part = on ? 0 : items().filter(x => keyOf(x.unit) === k && Math.abs(((stock.get(x.id) || {}).q || 0) % 1) > 1e-9).length;
  ui.unitMsg = {text:`${u}: ${on ? "decimals allowed" : "whole numbers only"}.${part ? ` ${plural(part, "item has", "items have")} a part quantity on hand; a stock count can correct it.` : ""}`};
  persist(); render();
}
function itemCatOptions(sel){
  const cats = itemCats();
  return `<option value="">${cats.length ? "Choose category" : "No categories yet"}</option>${cats.map(c => `<option value="${esc(c)}" ${keyOf(c) === keyOf(sel) && sel ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__new">Add a new category…</option>`;
}
function itemCatsPanel(){
  const cats = itemCats(), used = new Map(); for (const x of items()) if (x.cat) used.set(keyOf(x.cat), (used.get(keyOf(x.cat)) || 0) + 1);
  const m = ui.itemCatMsg;
  return `<section class="panel stack">
    <h2>Item categories <span class="hint">(${cats.length})</span></h2>
    <p class="hint" style="margin:0">Every item belongs to a category. Select Edit to rename a category, which changes it on all its items (Cancel puts the old name back), or to delete it. If items use it, Edit lets you move them to another category and delete it in one step.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="addrow"><label class="grow"><span class="lbl">New category${REQ}</span><input id="icat-new" placeholder="For example, Coffee"></label><button class="btn primary" data-act="icat-add">Add category</button></div>
    ${cats.length ? `<div class="st-wrap"><table class="accts"><thead><tr><th>Name</th><th class="amt">Items</th><th></th></tr></thead><tbody>${cats.map(c => `${rowEdTr("icat", c)}<td>${rowEdOn("icat", c) ? `<input class="nm" data-icat="${esc(c)}" value="${esc(c)}" aria-label="Category name">` : esc(c)}</td><td class="amt">${used.get(keyOf(c)) || 0}</td>
      ${rowEdCell("icat", c, c, [], "Edit", used.get(keyOf(c)) ? rowEdMove("icat", c, used.get(keyOf(c)), cats.filter(o => keyOf(o) !== keyOf(c))) : rowEdDel("icat-del", c, 0))}</tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No categories yet.</p>`}
  </section>`;
}
// Moves every item using a category, collection or licensor (k: icat, icoll, lic) to another, then deletes the old one.
// A licensor change goes through licTrack, so items with sales keep the old licensor in their royalty history.
function itemsMove(k, from, to){
  const f = keyOf(from), field = k === "icat" ? "cat" : k === "icoll" ? "coll" : "licensor";
  const target = k === "icat" ? itemCatAdd(to) : k === "icoll" ? itemCollAdd(to) : licensorAdd(to);
  let n = 0;
  for (const x of items()) if (keyOf(x[field]) === f){ n++; if (k === "lic") licTrack(x, () => { x.licensor = target; }); else x[field] = target; }
  if (k === "icat") books.itemCats = (books.itemCats || []).filter(c => keyOf(c) !== f);
  else if (k === "icoll") books.itemColls = (books.itemColls || []).filter(c => keyOf(c) !== f);
  else books.licensors = (books.licensors || []).filter(L => keyOf(L.name) !== f);
  return n;
}
// Every section on the Inventory pages folds: its heading becomes the summary. Sections start open and stay as folded by
// hand (ui.folds, keyed by tab and heading). The Add an item form, opened on demand, doesn't fold.
function invFolds(main){
  const tab = invState().tab;
  for (const sec of main.querySelectorAll("section.panel")){
    if (sec.id === "item-add") continue;
    const h = [...sec.querySelectorAll("h2")].find(e => e.closest(".panel") === sec); if (!h) continue;
    const name = h.cloneNode(true); name.querySelectorAll(".hint").forEach(s => s.remove());
    const key = `inv:${tab}:${keyOf(name.textContent)}`;
    const d = document.createElement("details");
    d.className = sec.className + " fold"; if (sec.id) d.id = sec.id; d.dataset.fold = key; d.open = foldOpenDef(key, true);
    const sum = document.createElement("summary"); d.appendChild(sum);
    while (sec.firstChild) d.appendChild(sec.firstChild);
    sum.appendChild(h);
    sec.replaceWith(d);
  }
}
function itemCatRename(old, v){
  v = String(v || "").trim();
  if (!v){ ui.itemCatMsg = {bad:true, text:"Enter a name for the category."}; render(); return; }
  const other = itemCats().find(c => keyOf(c) === keyOf(v) && keyOf(c) !== keyOf(old));
  if (other){ ui.itemCatMsg = {bad:true, text:`There’s already a category called ${other}. Use a different name.`}; render(); return; }
  for (const x of items()) if (keyOf(x.cat) === keyOf(old)) x.cat = v;
  rowEdRename("icat", old, v);
  books.itemCats = (books.itemCats || []).filter(c => keyOf(c) !== keyOf(old)); books.itemCats.push(v);
  ui.itemCatMsg = {text:`Renamed ${old} to ${v}.`}; persist(); render();
}
const ITEM_HDR = {code:["sku","code","itemcode","item","skucode","itemsku","itemno","itemnumber","productcode","partnumber","partno"], name:["name","itemname","productname","title"], desc:["description","details","longdescription","itemdescription"],
  unit:["unit","uom","unitofmeasure","units"], barcode:["barcode","upc","ean","gtin","barcodeorsku"], cat:["category","group","itemgroup","type","productcategory"], price:["msrp","price","saleprice","salesprice","unitprice","sellingprice","listprice","retailprice"], wholesale:["wholesaleprice","wholesale","wsp"],
  lic:["licensed","licensing","licensestatus","licensednonlicensed"], licensor:["licensor","licensorname"], wr:["wholesaleroyaltyrate","wholesaleroyalty"], rr:["retailroyaltyrate","retailroyalty"], coll:["collection","collectionname"],
  reorder:["reorder","reorderpoint","reorderat","reorderlevel","minimum","minqty"], reorderQty:["reorderquantity","reorderqty","orderquantity","orderqty"], taxable:["taxable","salestax","istaxable"], inv:["inventoryaccount","inventoryaccountcode","assetaccount"], sales:["salesaccount","salesaccountcode","incomeaccount","revenueaccount"], cogs:["costofsalesaccount","cogsaccount","cogsaccountcode","expenseaccount","costaccount"],
  loc:["locationcode","location","loccode","site"], qty:["quantity","qty","onhand","counted","count","countedquantity","quantityonhand"], cost:["unitcost","cost","costeach","averagecost"]};
function csvMap(rows, need){
  for (let h = 0; h < Math.min(rows.length, 10); h++){
    const map = {}, taken = new Set(), names = rows[h].map(normH);
    for (const [k, list] of Object.entries(ITEM_HDR)){ let best = -1, rank = Infinity; names.forEach((n, i) => { const x = list.map(normH).indexOf(n); if (x >= 0 && x < rank && !taken.has(i)){ rank = x; best = i; } }); if (best >= 0){ map[k] = best; taken.add(best); } }
    if (need.every(k => map[k] !== undefined)) return {h, map};
  }
  return null;
}
function invImport(kind, rows, name){
  const S = invState(); S.msg = ""; S.done = "";
  rows = rows.filter(r => r.some(c => String(c).trim()));
  const need = kind === "items" ? ["code", "name"] : kind === "opening" ? ["code", "qty"] : ["code", "qty"];
  const hm = csvMap(rows, need);
  if (!hm){ S.msg = `Couldn’t find the columns in ${name}. It needs ${kind === "items" ? "SKU, Name, Category, Description and Collection" : kind === "opening" ? "SKU, Quantity and Unit cost (Location code optional)" : "SKU and Counted quantity"}.`; render(); return; }
  const {h, map} = hm, g = (r, k) => map[k] === undefined ? "" : String(r[map[k]] ?? "").trim(), acc = code => code ? (books.accounts.find(a => a.code === code && !a.header) || {}).id : "";
  const body = rows.slice(h + 1), D = invDefaults(); let added = 0, updated = 0; const bad = [];
  if (kind === "items"){
    body.forEach((r, i) => {
      const code = g(r, "code"), nm = g(r, "name"); if (!code){ return; } if (!nm){ bad.push(`row ${h + i + 2}: no name`); return; }
      if (!g(r, "cat") && !(itemByCode(code) || {}).cat){ bad.push(`row ${h + i + 2}: no category`); return; }
      if (!g(r, "desc") && !(itemByCode(code) || {}).desc){ bad.push(`row ${h + i + 2}: no description`); return; }
      if (!g(r, "coll") && !(itemByCode(code) || {}).coll){ bad.push(`row ${h + i + 2}: no collection`); return; }
      const exI = itemByCode(code), lic = licFromText(g(r, "lic")) || (exI || {}).lic || "";
      if (!lic){ bad.push(`row ${h + i + 2}: say Licensed or Non-licensed`); return; }
      const lr = licensorByName(g(r, "licensor")), licensor = g(r, "licensor") ? (lr ? lr.name : g(r, "licensor")) : (exI || {}).licensor || "";
      const wr = g(r, "wr") ? parsePct(g(r, "wr")) : lr && lr.wr != null ? lr.wr : (exI || {}).wr ?? null, rr = g(r, "rr") ? parsePct(g(r, "rr")) : lr && lr.rr != null ? lr.rr : (exI || {}).rr ?? null;
      if (lic === "lic" && !licensor){ bad.push(`row ${h + i + 2}: licensed but no licensor`); return; }
      if (lic === "lic" && (wr == null || rr == null || isNaN(wr) || isNaN(rr))){ bad.push(`row ${h + i + 2}: needs wholesale and retail royalty rates`); return; }
      if (g(r, "cat")) r[map.cat] = itemCatAdd(g(r, "cat"));
      const ws = g(r, "wholesale") ? parseMoney(g(r, "wholesale")) : NaN;
      const licPatch = {lic, ...(g(r, "coll") ? {coll:itemCollAdd(g(r, "coll"))} : {}), ...(!isNaN(ws) ? {wholesale:Math.abs(ws)} : {}), ...(lic === "lic" ? {licensor:licensorAdd(licensor, wr, rr), wr, rr} : {})};

      const price = g(r, "price") ? parseMoney(g(r, "price")) : 0, reorder = g(r, "reorder") === "" ? null : parseQty(g(r, "reorder"));
      const patch = {name:nm, ...(g(r, "unit") ? {unit:g(r, "unit")} : {}), ...(g(r, "barcode") ? {barcode:g(r, "barcode")} : {}), ...(g(r, "cat") ? {cat:g(r, "cat")} : {}), ...(g(r, "desc") ? {desc:g(r, "desc")} : {}),
        ...(g(r, "price") && !isNaN(price) ? {price:Math.abs(price)} : {}), ...(reorder !== null && !isNaN(reorder) ? {reorder} : {}), ...(parseQty(g(r, "reorderQty")) > 0 ? {reorderQty:parseQty(g(r, "reorderQty"))} : {}), ...(g(r, "taxable") ? {notTaxable:/^(n|no|false|0|exempt|non.?taxable)$/i.test(g(r, "taxable"))} : {}),
        ...(acc(g(r, "inv")) ? {inv:acc(g(r, "inv"))} : {}), ...(acc(g(r, "sales")) ? {sales:acc(g(r, "sales"))} : {}), ...(acc(g(r, "cogs")) ? {cogs:acc(g(r, "cogs"))} : {})};
      const ex = itemByCode(code);
      if (!ex && (isNaN(ws) || !ws || !patch.price)){ bad.push(`row ${h + i + 2}: needs a wholesale price and MSRP`); return; }
      Object.assign(patch, licPatch);
      if (ex){ licTrack(ex, () => { if (lic === "non"){ delete ex.licensor; delete ex.wr; delete ex.rr; } Object.assign(ex, patch); }); updated++; }
      else { items().push({id:"i" + uid(), code, unit:"", barcode:"", cat:"", price:0, reorder:null, inv:D.inv, sales:D.sales, cogs:D.cogs, ...patch}); itemIdx.len = -1; added++; }
    });
    S.done = `${name}: added ${added.toLocaleString()} and updated ${updated.toLocaleString()} items${bad.length ? `; skipped ${bad.length} (${bad.slice(0, 3).join(", ")})` : ""}.`;
    persist(); render(); return;
  }
  if (kind === "link"){
    const K = S.link; K.rows = [];
    body.forEach(r => { const it = itemByCode(g(r, "code")) || itemIndex().code.get("sku:" + keyOf(g(r, "code"))); if (!it){ if (g(r, "code")) bad.push(g(r, "code")); return; }
      const lc = g(r, "loc"), lo = lc ? books.locations.find(x => x.code === lc || keyOf(x.name) === keyOf(lc)) : null;
      K.rows.push({t:itemLabel(it), q:g(r, "qty"), c:g(r, "cost") ? String(Math.abs(parseMoney(g(r, "cost"))) / 100) : "", loc:lo ? lo.id : (onlyId(books.locations) || bkDefaultDims().loc)}); });
    if (!K.rows.length) K.rows.push({t:"", q:"", c:"", loc:bkDefaultDims().loc});
    S.done = `${name}: read ${K.rows.length.toLocaleString()} rows${bad.length ? `; ${bad.length} weren’t found (${bad.slice(0, 5).join(", ")})` : ""}. Check the values, then post.`;
    render(); return;
  }
  if (kind === "count"){
    const C = S.count; let n = 0;
    body.forEach((r, i) => { const it = itemByCode(g(r, "code")) || itemIndex().code.get("sku:" + keyOf(g(r, "code"))), q = parseQty(g(r, "qty")); if (!it || isNaN(q)){ if (g(r, "code")) bad.push(g(r, "code")); return; } C.counts[it.id] = String(q); n++; });
    S.done = `${name}: read ${n.toLocaleString()} counts${bad.length ? `; ${bad.length} codes weren’t found (${bad.slice(0, 5).join(", ")})` : ""}. Check the differences, then post.`;
    render(); return;
  }
  // Opening stock: rows go into the form, grouped by location when the file has one.
  const M = S.opening, byLoc = new Map();
  body.forEach(r => {
    const it = itemByCode(g(r, "code")) || itemIndex().code.get("sku:" + keyOf(g(r, "code"))); if (!it){ if (g(r, "code")) bad.push(g(r, "code")); return; }
    const lc = g(r, "loc"), lo = lc ? books.locations.find(x => x.code === lc || keyOf(x.name) === keyOf(lc)) : null;
    if (lc && !lo){ bad.push(`${g(r, "code")} (location ${lc})`); return; }
    const k = lo ? lo.id : M.loc; if (!byLoc.has(k)) byLoc.set(k, []);
    byLoc.get(k).push({t:itemLabel(it), q:g(r, "qty"), c:g(r, "cost") ? String(Math.abs(parseMoney(g(r, "cost"))) / 100) : ""});
  });
  if (byLoc.size > 1){
    // Several locations: post one opening entry per location straight away.
    let posted = 0; for (const [loc, rws] of byLoc){ const res = postMove("opening", {...M, loc, rows:rws}); if (res.err) bad.push(res.err); else posted++; }
    S.done = `${name}: posted opening stock for ${posted} ${posted === 1 ? "location" : "locations"}${bad.length ? `; problems: ${bad.slice(0, 4).join("; ")}` : ""}.`;
    persist(); render(); return;
  }
  const [loc, rws] = [...byLoc.entries()][0] || [M.loc, []];
  M.loc = loc || M.loc; M.rows = rws.length ? rws : M.rows;
  S.done = `${name}: read ${rws.length.toLocaleString()} rows${bad.length ? `; ${bad.length} weren’t found (${bad.slice(0, 5).join(", ")})` : ""}. Check them, then post.`;
  render();
}
// Builds and posts an opening stock or transfer entry. Returns {err} or {entry}.
function postMove(kind, M){
  const opening = kind === "opening";
  if (!M.date) return {err:"Choose a date."};
  if (!locById(M.loc)) return {err:"Choose a location."};
  if (!opening && (!locById(M.to) || M.to === M.loc)) return {err:"Choose a different location to transfer to."};
  if (!deptById(M.dept)) return {err:"Choose a department."};
  const lines = [], probs = [];
  M.rows.forEach((r, i) => {
    if (!String(r.t).trim() && !String(r.q).trim()) return;
    const it = itemFromText(r.t), q = parseQty(r.q), c = opening ? parseAmt(r.c) : 0;
    if (!it) return probs.push(`row ${i + 1}: choose an item`);
    if (!(q > 0)) return probs.push(`row ${i + 1}: quantity must be more than zero`);
    if (qtyProb(it, q)) return probs.push(`row ${i + 1}: ${qtyProb(it, q)}`);
    if (opening && isNaN(c)) return probs.push(`row ${i + 1}: unit cost must be a number`);
    const inv = it.inv || invDefaults().inv;
    if (!acctById(inv)) return probs.push(`${it.code} has no inventory account`);
    if (opening){ const v = Math.round(q * c); lines.push({a:inv, d:v, c:0, loc:M.loc, dept:M.dept, item:it.id, qty:q}); }
    else { const ag = "g" + uid(); lines.push({a:inv, d:0, c:0, loc:M.loc, dept:M.dept, item:it.id, qty:-q, auto:"out", ag}, {a:inv, d:0, c:0, loc:M.to, dept:M.dept, item:it.id, qty:q, auto:"in", ag}); }
  });
  if (probs.length) return {err:probs.slice(0, 3).join("; ")};
  if (!lines.length) return {err:"Add at least one item."};
  if (isLocked(M.date)) return {err:lockErr(M.date)};
  if (opening){ const tot = lines.reduce((t, l) => t + l.d, 0); if (tot) lines.push({a:obAcct(), d:0, c:tot, loc:M.loc, dept:M.dept}); }
  if (!opening && !M.negOk){
    const have = stockSums(M.date, M.loc), need = new Map(), short = [];
    for (const l of lines) if (l.auto === "out") need.set(l.item, (need.get(l.item) || 0) - l.qty);
    for (const [id, q] of need){ const h = (have.get(id + "|" + M.loc) || {q:0}).q; if (q > h + 1e-9) short.push(`${itemById(id).code} has ${fmtQty(h)}, moving ${fmtQty(q)}`); }
    if (short.length) return {err:`Not enough stock at ${dimLabel(locById(M.loc))}: ${short.slice(0, 3).join("; ")}. Tick Allow negative stock to post anyway.`};
  }
  const entry = {id:uid(), no:nextJeNo(), date:M.date, memo: opening ? `Opening stock, ${dimLabel(locById(M.loc))}` : `Stock transfer, ${dimLabel(locById(M.loc))} to ${dimLabel(locById(M.to))}`, lines};
  books.entries.push(entry); sortEntries(books.entries);
  return {entry};
}
function postCount(){
  const S = invState(), C = S.count;
  if (!C.date || !locById(C.loc) || !deptById(C.dept)){ S.msg = "Choose the count date, location and department."; render(); return; }
  if (isLocked(C.date)){ S.msg = lockErr(C.date); render(); return; }
  for (const [id, v] of Object.entries(C.counts)){ const it = itemById(id), n = parseQty(v); if (it && String(v).trim() !== "" && !isNaN(n) && qtyProb(it, n)){ S.msg = `${qtyProb(it, n)}. Fix its count, then post.`; render(); return; } }
  const by = stockByItem(C.date, C.loc), adj = adjAcct(), lines = [];
  for (const [id, v] of Object.entries(C.counts)){
    const n = parseQty(v), it = itemById(id); if (!it || String(v).trim() === "" || isNaN(n) || n < 0) continue;
    const have = (by.get(id) || {q:0}).q, d = Math.round((n - have) * 10000) / 10000; if (!d) continue;
    const ag = "g" + uid(), inv = it.inv || invDefaults().inv;
    if (d < 0) lines.push({a:inv, d:0, c:0, loc:C.loc, dept:C.dept, item:id, qty:d, auto:"out", ag}, {a:adj, d:0, c:0, loc:C.loc, dept:C.dept, item:id, auto:"adj", ag});
    else lines.push({a:inv, d:0, c:0, loc:C.loc, dept:C.dept, item:id, qty:d, auto:"in", ag}, {a:adj, d:0, c:0, loc:C.loc, dept:C.dept, item:id, auto:"adj", ag});
  }
  if (!lines.length){ S.msg = "No differences to post."; render(); return; }
  const n = lines.length / 2;
  books.entries.push({id:uid(), no:nextJeNo(), date:C.date, memo:`Stock count, ${dimLabel(locById(C.loc))}`, lines}); sortEntries(books.entries);
  C.counts = {}; S.msg = ""; persist();
  const e = books.entries.find(x => x.lines === lines), net = e ? e.lines.filter(l => l.auto === "adj").reduce((t, l) => t + l.c - l.d, 0) : 0;
  S.done = `Posted ${n} count ${n === 1 ? "adjustment" : "adjustments"} as ${e ? e.no : "a journal entry"}: net ${net >= 0 ? "gain" : "loss"} of ${NF.format(Math.abs(net)/100)}.`;
  render();
}
function itemsCsv(){
  const by = stockByItem(), acc = id => (acctById(id) || {}).code || "";
  const rows = [["SKU","Name","Description","Unit","Barcode","Category","Collection","Licensed","Licensor","Wholesale royalty rate (%)","Retail royalty rate (%)","Wholesale price","MSRP","Reorder at","Inventory account code","Sales account code","Cost of sales account code","On hand","Value"],
    ...items().slice().sort(byCodeStr).map(x => { const s = by.get(x.id) || {q:0, v:0}; return [x.code, x.name, x.desc || "", x.unit || "", x.barcode || "", x.cat || "", x.coll || "", LIC[x.lic] || "", x.licensor || "", x.wr ?? "", x.rr ?? "", x.wholesale ? dec(x.wholesale) : "", x.price ? dec(x.price) : "", x.reorder ?? "", acc(x.inv), acc(x.sales), acc(x.cogs), s.q, dec(Math.round(s.v))]; })];
  saveFile(`items-${TODAY}.csv`, csvBlob(rows));
}

/* Item lines on customer invoices and vendor bills */
const blankItemRow = prev => ({t:"", q:"", p:"", loc:(prev && prev.loc) || onlyId(books.locations) || "", dept:(prev && prev.dept) || onlyId(books.departments) || ""});
// The lines an invoice's or bill's item rows will post, shaped like the form's own lines (amounts as text).
function itemRowLines(d){
  const out = [], probs = [];
  if (!d || d.type === "je" || !d.items) return {lines:out, probs};
  d.items.forEach((r, i) => {
    if (!String(r.t).trim() && !String(r.q).trim() && !String(r.p).trim()) return;
    const it = itemFromText(r.t), q0 = parseQty(r.q), p = parseAmt(r.p), q = q0 * pkN(r);
    if (!it) return probs.push(`Item row ${i + 1}: choose an item`);
    if (!(q > 0)) return probs.push(`Item row ${i + 1}: quantity must be more than zero`);
    if (qtyProb(it, q)) return probs.push(`Item row ${i + 1}: ${qtyProb(it, q)}`);
    if (isNaN(p)) return probs.push(`Item row ${i + 1}: ${d.type === "ar" ? "price" : "cost"} must be a number`);
    if (!locById(r.loc) || !deptById(r.dept)) return probs.push(`Item row ${i + 1}: choose a location and department`);
    const sales = docSide(d.type) === "ar", amt = Math.round(q0 * p), acct = sales ? (it.sales || invDefaults().sales) : (it.inv || invDefaults().inv);
    if (!acctById(acct)) return probs.push(`${it.code} has no ${sales ? "sales" : "inventory"} account`);
    const debit = d.type === "ap" || d.type === "cn";
    if (d.type === "ap" && it.lots && !rvPol(r.pol) && !String(r.lot || "").trim()) return probs.push(`Item row ${i + 1}: enter the lot number for ${it.code}`);
    out.push({a:acct, d: debit ? centsToInput(amt) : "", c: debit ? "" : centsToInput(amt), loc:r.loc, dept:r.dept, p:"", item:it.id, iq:q, amt, ...(r.txr ? {txr:r.txr} : {}), ...(d.type === "ap" && String(r.lot || "").trim() ? {lot:String(r.lot).trim()} : {}), ...(r.sn && r.sn.length ? {sn:r.sn} : {}), ...(r.sol ? {sol:r.sol} : {}), ...(r.pol && d.type === "ap" ? {pol:r.pol} : {}), ...(pkN(r) > 1 ? {pk:r.pk} : {})});
  });
  return {lines:out, probs};
}
// Keeps the receivables or payables line equal to the rest of the invoice or bill, until someone types over it.
function syncCtrlAmount(){
  const d = ui.draft; if (!d || d.type === "je" || d.type === "sr" || !d.items || !d.items.some(r => String(r.t).trim())) return;
  const ctrl = d.lines.filter(l => subOf(l.a) === docSub(d.type)); if (ctrl.length !== 1 || ctrl[0].manualAmt) return;
  const c = ctrl[0], other = [...d.lines.filter(l => l !== c), ...itemRowLines(d).lines].reduce((t, l) => t + (parseAmt(l.d) || 0) - (parseAmt(l.c) || 0), 0);
  c.d = other < 0 ? centsToInput(-other) : ""; c.c = other > 0 ? centsToInput(other) : "";
  const i = d.lines.indexOf(c), tr = document.querySelector(`#entry-form tr[data-i="${i}"]`);
  if (tr){ tr.querySelector('[data-l="d"]').value = c.d; tr.querySelector('[data-l="c"]').value = c.c; }
}
function itemRowsBlock(d){
  if (d.type === "je") return "";
  const ar = docSide(d.type) === "ar";
  if (!d.items) d.items = [blankItemRow()];
  const rows = d.items.map((r, i) => { const it = itemFromText(r.t), q = parseQty(r.q), p = parseAmt(r.p);
    return `<tr data-ii="${i}"><td><input list="item-dl" data-it="t" value="${esc(r.t)}" placeholder="SKU, name or barcode" style="width:100%" aria-label="Item, item row ${i+1}">${r.t && !it ? `<div class="prob">No item with that SKU</div>` : ""}</td>
      <td><select data-it="loc" aria-label="Location, item row ${i+1}">${dimOptions(books.locations, r.loc, "location")}</select></td>
      <td><select data-it="dept" aria-label="Department, item row ${i+1}">${dimOptions(books.departments, r.dept, "department")}</select></td>
      <td class="amt"><input class="amt" data-it="q" value="${esc(r.q)}" inputmode="decimal" placeholder="0" aria-label="Quantity, item row ${i+1}"></td>
      <td class="amt"><input class="amt" data-it="p" value="${esc(r.p)}" inputmode="decimal" placeholder="0.00" aria-label="${ar ? "Unit price" : d.type === "dn" ? "Credit per unit" : "Unit cost"}, item row ${i+1}"></td>
      <td class="amt" data-amt>${q > 0 && !isNaN(p) ? NF.format(Math.round(q * p)/100) : ""}</td>
      <td><button class="x" data-act="it-rm" data-i="${i}" aria-label="Remove item row ${i+1}">×</button></td></tr>`; }).join("");
  return `${itemList()}<h3 style="font-size:.95rem;margin:14px 0 6px">Items</h3>
    <p class="hint" style="margin:0 0 6px">${{sr:"Each item line credits the item’s sales account and takes the stock out at cost, posting cost of sales automatically.", ar:"Each item line credits the item’s sales account and takes the stock out at cost, posting cost of sales automatically.", ap:"Each item line adds the stock and debits the item’s inventory account at the cost you enter.",
      cn:"Each item line reverses the sale at the price you enter. The items go back into stock at the cost they left at, and cost of sales is reduced.", dn:"Each item line takes the stock out at cost. Enter the credit the vendor gives you per unit; any difference from cost goes to Inventory adjustments."}[d.type]} The ${ar ? "receivables" : "payables"} line below fills in with the total.</p>
    ${d.type === "cn" ? `<label class="inline" style="margin:0 0 8px"><input type="checkbox" data-f-dmg ${d.dmg ? "checked" : ""}> Damaged: don’t put the items back into stock (their cost goes to Inventory adjustments)</label>` : ""}
    <div class="lines-wrap"><table class="lines" style="min-width:820px"><thead><tr><th>Item</th><th>Location</th><th>Department</th><th class="amt">Quantity</th><th class="amt">${ar ? "Unit price" : d.type === "dn" ? "Credit per unit" : "Unit cost"}</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td colspan="7"><button class="btn" data-act="it-add">Add item line</button></td></tr></tfoot></table></div>
    <h3 style="font-size:.95rem;margin:14px 0 6px">Other lines</h3>`;
}

