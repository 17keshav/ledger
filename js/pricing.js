"use strict";
/* ---------- Price levels, quantity breaks and promotions (Create, Sales, view "pricing") ----------
   itemSellPrice(item, customer id, quantity, date) is the price invoices, sales receipts, credit notes, quotes and sales orders fill
   in when an item is picked (and again when the quantity changes, while the price is still the one filled in: line pAuto):
   1. The customer's price level (p.pl, a books.priceLevels id {id, name, base "wholesale"|"msrp", pct off}) or, with none,
      the wholesale price (the MSRP when there's no wholesale price). An item can set its own price for a level (x.prices {level id: cents}).
   2. Less the best quantity break the quantity reaches (x.qb [{min, pct}]).
   3. Less the best promotion running on the date (books.promos [{id, name, pct, from, to, cat?, items? [ids], ch? "ws"|"rt", lift? (% more sales expected, for planning only: pnFc)}])
      that covers the item and the customer's channel.
   Prices are rounded to the cent after each step. Typing a price by hand always wins. */
const priceLevels = () => books.priceLevels || (books.priceLevels = []);
const promos = () => books.promos || (books.promos = []);
const prState = () => (ui.x ||= {}).pr || (ui.x.pr = {tab:"levels", lvl:null, promo:null, msg:"", bad:false});
const prLevel = id => priceLevels().find(l => l.id === id);
// The level price of an item, before quantity breaks and promotions.
function prLevelPrice(it, lvl){
  const base = it.wholesale || it.price || 0; if (!lvl) return base;
  const own = (it.prices || {})[lvl.id]; if (own > 0) return own;
  const from = lvl.base === "msrp" ? (it.price || base) : base;
  return Math.round(from * (1 - (+lvl.pct || 0) / 100));
}
// The promotions running on a date that cover an item for a customer.
function prPromosFor(it, p, date){
  const ch = p && p.channel === "retail" ? "rt" : "ws";
  return promos().filter(x => (!x.from || date >= x.from) && (!x.to || date <= x.to) && (!x.ch || x.ch === ch)
    && (!x.cat || keyOf(x.cat) === keyOf(it.cat)) && (!(x.items || []).length || x.items.includes(it.id)));
}
function itemSellPrice(it, pid, q = 1, date = TODAY){
  if (!it) return 0;
  const p = partyById(pid), lvl = p && prLevel(p.pl);
  let v = prLevelPrice(it, lvl);
  const br = (it.qb || []).filter(b => q >= b.min).sort((a, b) => b.pct - a.pct)[0]; if (br) v = Math.round(v * (1 - br.pct / 100));
  const pm = prPromosFor(it, p, date).sort((a, b) => b.pct - a.pct)[0]; if (pm) v = Math.round(v * (1 - pm.pct / 100));
  return v;
}
// Reprices an order line when its quantity changes, while the price is still the one filled in. Returns whether it changed.
function ordRepriced(i){
  const f = ordState().form, r = f && f.lines[i]; if (!r || f.kind === "po" || !r.pAuto || r.p !== r.pAuto) return false;
  const it = itemFromText(r.t), np = it && pkSellPrice(it, f.party, r, f.date); if (!np || centsToInput(np) === r.p) return false;
  r.p = r.pAuto = centsToInput(np); return true;
}
// "10:5, 50:10" (at least 10, 5% off; at least 50, 10% off) to and from x.qb.
const prQbText = qb => (qb || []).map(b => `${fmtQty(b.min)}:${+b.pct}`).join(", ");
function prQbParse(s){
  const out = [];
  for (const part of String(s || "").split(/[,;]/).map(x => x.trim()).filter(Boolean)){
    const m = part.match(/^([\d.,]+)\s*[:=]\s*(-?[\d.]+)\s*%?$/); if (!m) return null;
    const min = parseQty(m[1]), pct = +m[2]; if (!(min > 0) || !(pct > 0 && pct < 100)) return null;
    out.push({min, pct});
  }
  return out.sort((a, b) => a.min - b.min);
}
/* ---------- Page ---------- */
function prLevelsHtml(){
  const S = prState(), f = S.lvl, custs = books.parties.filter(p => p.kind === "customer" && !p.inactive).sort(byName);
  const form = f ? `<section class="panel stack"><h2>${f.id ? "Change price level" : "New price level"}</h2>
    <div class="fields hdr"><label><span class="lbl">Name${REQ}</span><input data-pr-l="name" value="${esc(f.name)}" placeholder="Distributor, Key accounts"></label>
      <label><span class="lbl">Based on</span><select data-pr-l="base"><option value="wholesale" ${f.base !== "msrp" ? "selected" : ""}>Wholesale price</option><option value="msrp" ${f.base === "msrp" ? "selected" : ""}>MSRP</option></select></label>
      <label><span class="lbl">Discount %${REQ}</span><input inputmode="decimal" data-pr-l="pct" value="${esc(f.pct)}" placeholder="10, or -5 for a markup"></label></div>
    <div class="form-foot"><button class="btn" data-act="pr-cancel">Cancel</button><button class="btn primary" data-act="pr-l-save">Save price level</button></div></section>` : "";
  const rows = priceLevels().map(l => { const who = custs.filter(p => p.pl === l.id); return `<tr><td class="l"><strong>${esc(l.name)}</strong></td><td class="l">${+l.pct >= 0 ? `${+l.pct}% off` : `${-l.pct}% over`} ${l.base === "msrp" ? "MSRP" : "wholesale"}</td>
    <td class="l" style="white-space:normal">${who.map(p => `<span class="chip">${esc(p.name)} <button class="link" data-act="pr-unassign" data-id="${p.id}" aria-label="Take ${esc(p.name)} off ${esc(l.name)}">×</button></span>`).join(" ") || `<span class="hint">No customers yet</span>`}
      <select data-pr-assign="${l.id}" aria-label="Add a customer to ${esc(l.name)}"><option value="">Add customer…</option>${custs.filter(p => p.pl !== l.id).map(p => `<option value="${p.id}">${esc(p.name)}${p.pl && prLevel(p.pl) ? ` (now ${esc(prLevel(p.pl).name)})` : ""}</option>`).join("")}</select></td>
    <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="pr-l-edit" data-id="${l.id}">Edit</button>`, [rmItem("pr-l-del", l.id, "Delete", "", "danger")], `More actions for ${l.name}`)}</td></tr>`; }).join("");
  return `${form}<section class="panel stack"><h2>Price levels</h2>
    <p class="hint" style="margin:0">Customers on a level get its price when an item is added to their invoices, quotes and sales orders. Customers on no level get the wholesale price. Set an item’s own price for a level on the Price list tab.</p>
    ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Level</th><th class="l">Price</th><th class="l">Customers</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("No price levels yet", "Add one for each group of customers who pay a different price, such as distributors or key accounts.", `<button class="btn primary" data-act="pr-l-new">New price level</button>`)}</section>`;
}
function prListHtml(){
  const L = priceLevels(), its = items().filter(x => !x.inactive).sort(byCodeStr);
  if (!its.length) return `<section class="panel">${emptyState("No items yet", "Add items under Inventory first.", "")}</section>`;
  return `<section class="panel stack"><div class="ent-head"><h2>Price list</h2><button class="btn" data-act="pr-csv">Download CSV</button></div>
    <p class="hint" style="margin:0">Each level’s price is worked out from the item’s wholesale price or MSRP; type a price to set the item’s own price for that level, or clear it to go back. Quantity breaks take a further percentage off at a quantity, written as quantity:percent, such as 12:5, 48:10.</p>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th>Wholesale</th><th>MSRP</th>${L.map(l => `<th>${esc(l.name)}</th>`).join("")}<th class="l">Quantity breaks</th></tr></thead><tbody>
    ${its.map(x => `<tr><td class="l">${esc(x.code)}</td><td class="l">${esc(x.name)}</td><td class="amt">${x.wholesale ? money(x.wholesale, false) : "–"}</td><td class="amt">${x.price ? money(x.price, false) : "–"}</td>
      ${L.map(l => { const own = (x.prices || {})[l.id]; return `<td><input inputmode="decimal" data-pr-own="${l.id}" data-id="${x.id}" value="${own ? centsToInput(own) : ""}" placeholder="${esc(centsToInput(prLevelPrice({...x, prices:{}}, l)))}" style="width:7em;text-align:right" aria-label="${esc(x.code)} price for ${esc(l.name)}"></td>`; }).join("")}
      <td><input data-pr-qb="${x.id}" value="${esc(prQbText(x.qb))}" placeholder="12:5, 48:10" style="width:11em" aria-label="Quantity breaks for ${esc(x.code)}"></td></tr>`).join("")}
    </tbody></table></div></section>`;
}
function prPromosHtml(){
  const S = prState(), f = S.promo, cats = itemCats();
  const form = f ? `<section class="panel stack"><h2>${f.id ? "Change promotion" : "New promotion"}</h2>
    <div class="fields hdr"><label><span class="lbl">Name${REQ}</span><input data-pr-p="name" value="${esc(f.name)}" placeholder="Holiday sale"></label>
      <label><span class="lbl">Discount %${REQ}</span><input inputmode="decimal" data-pr-p="pct" value="${esc(f.pct)}"></label>
      <label><span class="lbl">From${REQ}</span><input type="date" data-pr-p="from" value="${esc(f.from)}"></label>
      <label><span class="lbl">To${REQ}</span><input type="date" data-pr-p="to" value="${esc(f.to)}"></label>
      <label><span class="lbl">Expected sales lift %</span><input inputmode="decimal" data-pr-p="lift" value="${esc(f.lift ?? "")}" placeholder="For planning, such as 30"></label></div>
    <div class="fields hdr"><label><span class="lbl">Item category</span><select data-pr-p="cat"><option value="">Every category</option>${cats.map(c => `<option ${keyOf(c) === keyOf(f.cat) ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label style="flex:2"><span class="lbl">Only these SKUs</span><input data-pr-p="skus" value="${esc(f.skus)}" placeholder="Leave blank for every item, or list SKUs separated by commas"></label>
      <label><span class="lbl">Customers</span><select data-pr-p="ch"><option value="">Wholesale and retail</option><option value="ws" ${f.ch === "ws" ? "selected" : ""}>Wholesale only</option><option value="rt" ${f.ch === "rt" ? "selected" : ""}>Retail only</option></select></label></div>
    <div class="form-foot"><button class="btn" data-act="pr-cancel">Cancel</button><button class="btn primary" data-act="pr-p-save">Save promotion</button></div></section>` : "";
  const st = x => x.to && x.to < TODAY ? stPill("Ended", "muted") : x.from && x.from > TODAY ? stPill("Starts " + fmtDate(x.from, true), "warn") : stPill("Running", "ok");
  const rows = promos().slice().sort((a, b) => (b.from || "").localeCompare(a.from || "")).map(x => `<tr><td class="l"><strong>${esc(x.name)}</strong></td><td class="amt">${+x.pct}%${x.lift ? `<div class="hint">+${+x.lift}% sales</div>` : ""}</td><td>${fmtDate(x.from, true)} to ${fmtDate(x.to, true)}</td>
    <td class="l">${[x.cat ? esc(x.cat) : "", (x.items || []).length ? x.items.map(id => esc((itemById(id) || {}).code || "")).join(", ") : "", x.ch === "ws" ? "wholesale" : x.ch === "rt" ? "retail" : ""].filter(Boolean).join("; ") || "Everything"}</td><td>${st(x)}</td>
    <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="pr-p-edit" data-id="${x.id}">Edit</button>`, [rmItem("pr-p-del", x.id, "Delete", "", "danger")], `More actions for ${x.name}`)}</td></tr>`).join("");
  return `${form}<section class="panel stack"><h2>Promotions</h2>
    <p class="hint" style="margin:0">A promotion takes its percentage off the price of the items it covers, on invoices, quotes and sales orders dated while it runs. When two cover the same item, the bigger discount is used. An expected sales lift raises the forecast under Planning for those items and dates.</p>
    ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Promotion</th><th>Off</th><th>Dates</th><th class="l">Covers</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("No promotions yet", "Add one for a sale, such as 15% off a collection for December.", `<button class="btn primary" data-act="pr-p-new">New promotion</button>`)}</section>`;
}
function renderPricing(){
  const S = prState(), T = {levels:"Price levels", list:"Price list", promos:"Promotions"};
  return `<div class="stack"><div class="seg sub-tabs" role="group" aria-label="Pricing">${Object.entries(T).map(([k, v]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="pr-tab" data-v="${k}" aria-pressed="${S.tab === k}">${v}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.tab === "list" ? prListHtml() : S.tab === "promos" ? prPromosHtml() : prLevelsHtml()}</div>`;
}
function prLevelSave(){
  const S = prState(), f = S.lvl, name = String(f.name).trim(), pct = +String(f.pct).replace("%", "").trim();
  if (!name){ S.msg = "Name the price level."; S.bad = true; render(); return; }
  if (String(f.pct).trim() === "" || isNaN(pct) || pct >= 100 || pct <= -1000){ S.msg = "Type the discount as a percentage under 100, such as 10, or a negative number for a markup."; S.bad = true; render(); return; }
  if (priceLevels().some(l => l.id !== f.id && keyOf(l.name) === keyOf(name))){ S.msg = `There’s already a price level called ${name}.`; S.bad = true; render(); return; }
  const l = f.id ? prLevel(f.id) : (priceLevels().push({id:"pl" + uid()}), priceLevels()[priceLevels().length - 1]);
  Object.assign(l, {name, base:f.base === "msrp" ? "msrp" : "wholesale", pct}); S.lvl = null; S.msg = `Saved price level ${name}.`; S.bad = false; persist(); render();
}
function prPromoSave(){
  const S = prState(), f = S.promo, name = String(f.name).trim(), pct = +String(f.pct).replace("%", "").trim();
  if (!name){ S.msg = "Name the promotion."; S.bad = true; render(); return; }
  if (!(pct > 0 && pct < 100)){ S.msg = "Type the discount as a percentage between 0 and 100."; S.bad = true; render(); return; }
  const liftS = String(f.lift ?? "").replace("%", "").trim(), lift = liftS === "" ? 0 : +liftS;
  if (!(lift >= 0 && lift <= 1000)){ S.msg = "Type the expected sales lift as a percentage, such as 30, or leave it blank."; S.bad = true; render(); return; }
  if (!f.from || !f.to || f.to < f.from){ S.msg = "Choose the dates it runs, with To on or after From."; S.bad = true; render(); return; }
  const ids = [];
  for (const s of String(f.skus || "").split(/[,;]/).map(x => x.trim()).filter(Boolean)){ const it = itemFromText(s); if (!it){ S.msg = `There’s no item with SKU ${s}.`; S.bad = true; render(); return; } ids.push(it.id); }
  const x = f.id ? promos().find(p => p.id === f.id) : (promos().push({id:"pm" + uid()}), promos()[promos().length - 1]);
  Object.assign(x, {name, pct, from:f.from, to:f.to, cat:f.cat || "", items:ids, ch:f.ch || ""}); if (lift) x.lift = lift; else delete x.lift; S.promo = null; S.msg = `Saved promotion ${name}.`; S.bad = false; persist(); render();
}
function prCsv(){
  const L = priceLevels(), rows = [["SKU", "Item", "Wholesale", "MSRP", ...L.map(l => l.name), "Quantity breaks"]];
  for (const x of items().filter(x => !x.inactive).sort(byCodeStr)) rows.push([x.code, x.name, x.wholesale ? (x.wholesale / 100).toFixed(2) : "", x.price ? (x.price / 100).toFixed(2) : "", ...L.map(l => (prLevelPrice(x, l) / 100).toFixed(2)), prQbText(x.qb)]);
  saveFile(`price-list-${TODAY}.csv`, csvBlob(rows));
}
VIEWS["pricing"] = "Price levels and promotions";
REPORT_DESC["pricing"] = "Price levels for groups of customers, item prices per level, quantity breaks and dated promotions, filled in on invoices and orders.";
X.view["pricing"] = renderPricing;
X.pageActs["pricing"] = b => { const S = prState(); return S.tab === "levels" && !S.lvl ? b("pr-l-new", "New price level", true) : S.tab === "promos" && !S.promo ? b("pr-p-new", "New promotion", true) : ""; };
X.forms.push(() => { const S = ui.x && ui.x.pr; return S ? [S.lvl && ["price level", S.lvl], S.promo && ["promotion", S.promo]].filter(Boolean) : []; });
X.act["pr-tab"] = b => { const S = prState(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["pr-cancel"] = () => { const S = prState(); S.lvl = null; S.promo = null; S.msg = ""; render(); };
X.act["pr-l-new"] = () => { const S = prState(); S.tab = "levels"; S.lvl = {id:"", name:"", base:"wholesale", pct:""}; S.msg = ""; render(); };
X.act["pr-l-edit"] = b => { const S = prState(), l = prLevel(b.dataset.id); if (!l) return; S.lvl = {id:l.id, name:l.name, base:l.base, pct:String(l.pct)}; S.msg = ""; render(); };
X.act["pr-l-save"] = () => prLevelSave();
X.act["pr-l-del"] = b => { if (!armed(b)) return; const l = prLevel(b.dataset.id); if (!l) return; books.priceLevels = priceLevels().filter(x => x !== l); for (const p of books.parties) if (p.pl === l.id) delete p.pl; for (const x of items()) if (x.prices) delete x.prices[l.id]; const S = prState(); S.msg = `Deleted price level ${l.name}; its customers are back on the wholesale price.`; S.bad = false; persist(); render(); };
X.act["pr-unassign"] = b => { const p = partyById(b.dataset.id); if (!p) return; delete p.pl; persist(); render(); };
X.act["pr-p-new"] = () => { const S = prState(); S.tab = "promos"; S.promo = {id:"", name:"", pct:"", from:TODAY, to:"", cat:"", skus:"", ch:"", lift:""}; S.msg = ""; render(); };
X.act["pr-p-edit"] = b => { const S = prState(), x = promos().find(p => p.id === b.dataset.id); if (!x) return; S.promo = {...x, pct:String(x.pct), lift:x.lift ? String(x.lift) : "", skus:(x.items || []).map(id => (itemById(id) || {}).code).filter(Boolean).join(", ")}; S.msg = ""; render(); };
X.act["pr-p-save"] = () => prPromoSave();
X.act["pr-p-del"] = b => { if (!armed(b)) return; const x = promos().find(p => p.id === b.dataset.id); if (!x) return; books.promos = promos().filter(p => p !== x); const S = prState(); S.msg = `Deleted promotion ${x.name}.`; S.bad = false; persist(); render(); };
X.act["pr-csv"] = () => prCsv();
X.input.push(t => {
  const S = prState();
  if (t.dataset.prL && S.lvl){ S.lvl[t.dataset.prL] = t.value; return true; }
  if (t.dataset.prP && S.promo){ S.promo[t.dataset.prP] = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = prState();
  if (t.dataset.prAssign){ const p = partyById(t.value); if (p){ p.pl = t.dataset.prAssign; persist(); render(); } return true; }
  if (t.dataset.prOwn){ const x = itemById(t.dataset.id); if (!x) return true; const v = String(t.value).trim() === "" ? 0 : parseAmt(t.value);
    if (isNaN(v) || v < 0){ S.msg = `${x.code}: type a price, or clear it to use the level’s.`; S.bad = true; render(); return true; }
    x.prices ||= {}; if (v) x.prices[t.dataset.prOwn] = v; else delete x.prices[t.dataset.prOwn]; S.msg = ""; persist(); render(); return true; }
  if (t.dataset.prQb){ const x = itemById(t.dataset.prQb), qb = prQbParse(t.value); if (!x) return true;
    if (!qb){ S.msg = `${x.code}: write quantity breaks as quantity:percent, such as 12:5, 48:10.`; S.bad = true; render(); return true; }
    if (qb.length) x.qb = qb; else delete x.qb; S.msg = ""; persist(); render(); return true; }
  if ((t.dataset.prL || t.dataset.prP) && t.tagName === "SELECT"){ (t.dataset.prL ? S.lvl : S.promo)[t.dataset.prL || t.dataset.prP] = t.value; return true; }
  return false;
});
