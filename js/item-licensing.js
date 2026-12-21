"use strict";
/* ---------- Item licensing, licensors and collections ----------
   Items carry lic ("lic" licensed | "non" non-licensed, required), and when licensed a licensor (its name) and royalty rates in percent:
   wr (wholesale) and rr (retail). Licensors (books.licensors: [{name, wr, rr}]) hold default rates that a licensed item picks up when the
   licensor is chosen; the item can then change its own. Collections (books.itemColls: names) are an optional grouping, like categories.
   Lists also include any licensor or collection an item already uses, so imported values show up. */
const LIC = {lic:"Licensed", non:"Non-licensed"};
const parsePct = s => { s = String(s ?? "").replace(/[%\s]/g, ""); if (!s) return null; const n = Number(s); return isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 1000) / 1000 : NaN; };
const fmtPct = n => n == null || n === "" ? "" : String(n);
const pctText = n => n == null ? "–" : `${n}%`;

// Collections
function itemColls(){
  const m = new Map();
  for (const n of [...(books.itemColls || []), ...items().map(x => x.coll)]) if (n && !m.has(keyOf(n))) m.set(keyOf(n), n);
  return [...m.values()].sort(nameCmp);
}
function itemCollAdd(name){
  name = String(name || "").trim(); if (!name) return "";
  const ex = itemColls().find(c => keyOf(c) === keyOf(name)); if (ex) return ex;
  (books.itemColls || (books.itemColls = [])).push(name); return name;
}
function itemCollOptions(sel){
  return `<option value="">No collection</option>${itemColls().map(c => `<option value="${esc(c)}" ${sel && keyOf(c) === keyOf(sel) ? "selected" : ""}>${esc(c)}</option>`).join("")}<option value="__new">Add a new collection…</option>`;
}

// Licensors
function licensors(){
  const m = new Map();
  for (const L of books.licensors || []) if (L.name && !m.has(keyOf(L.name))) m.set(keyOf(L.name), L);
  for (const x of items()) if (x.licensor && !m.has(keyOf(x.licensor))) m.set(keyOf(x.licensor), {name:x.licensor, wr:null, rr:null});
  return [...m.values()].sort(byName);
}
const licensorByName = n => n ? licensors().find(L => keyOf(L.name) === keyOf(n)) : null;
// Adds a licensor if it's new (with these default rates) and returns the name to use.
function licensorAdd(name, wr = null, rr = null){
  name = String(name || "").trim(); if (!name) return "";
  const ex = (books.licensors || []).find(L => keyOf(L.name) === keyOf(name)); if (ex) return ex.name;
  const inUse = licensorByName(name);
  (books.licensors || (books.licensors = [])).push({name:inUse ? inUse.name : name, wr, rr}); return inUse ? inUse.name : name;
}
function licensorOptions(sel){
  const list = licensors();
  return `<option value="">${list.length ? "Choose licensor" : "No licensors yet"}</option>${list.map(L => `<option value="${esc(L.name)}" ${sel && keyOf(L.name) === keyOf(sel) ? "selected" : ""}>${esc(L.name)}</option>`).join("")}<option value="__new">Add a new licensor…</option>`;
}
const licOptions = sel => `<option value="">Choose</option>${Object.entries(LIC).map(([k, v]) => `<option value="${k}" ${sel === k ? "selected" : ""}>${v}</option>`).join("")}`;

// The licensing and collection fields on the Add an item form (shown and hidden in place, so typed values stay).
function licFieldsAdd(cp){
  const none = !licensors().length;
  return `<label><span class="lbl">Licensed${REQ}</span><select id="ni-lic" data-nilic>${licOptions(cp ? cp.lic || "" : "")}</select></label>
    <label><span class="lbl">Collection${REQ}</span><select id="ni-coll" data-catpick="ni-coll-new">${itemCollOptions(cp ? cp.coll || "" : "")}</select><input id="ni-coll-new" hidden placeholder="New collection name" aria-label="New collection name"></label>
    <div class="ni-licbox" id="ni-licbox" ${cp && cp.lic === "lic" ? "" : "hidden"}>
      <label><span class="lbl">Licensor${REQ}</span><select id="ni-licensor" data-nilicensor>${licensorOptions(cp ? cp.licensor || "" : "")}</select><input id="ni-licensor-new" ${none ? "" : "hidden"} placeholder="New licensor name" aria-label="New licensor name"></label>
      <label><span class="lbl">Wholesale royalty rate (%)${REQ}</span><input id="ni-wr" value="${cp && cp.wr != null ? esc(fmtPct(cp.wr)) : ""}" inputmode="decimal" placeholder="For example, 12"></label>
      <label><span class="lbl">Retail royalty rate (%)${REQ}</span><input id="ni-rr" value="${cp && cp.rr != null ? esc(fmtPct(cp.rr)) : ""}" inputmode="decimal" placeholder="For example, 8"></label>
    </div>`;
}
// Reads and checks them: {err} or {lic, licensor, wr, rr, coll}. Nothing is saved until the item is.
function licFromAdd(){
  const v = id => ($(id) ? $(id).value.trim() : "");
  const lic = v("#ni-lic"); if (!LIC[lic]) return {err:"Choose Licensed or Non-licensed."};
  const cp = v("#ni-coll"); if (cp === "__new" && !v("#ni-coll-new")) return {err:"Enter the new collection’s name, or choose one from the list."};
  const coll = cp === "__new" ? v("#ni-coll-new") : cp;
  if (!coll) return {err:"Choose a collection, or add a new one."};
  if (lic === "non") return {lic, coll};
  const lp = v("#ni-licensor"), licensor = lp && lp !== "__new" ? lp : (lp === "__new" || !licensors().length ? v("#ni-licensor-new") : "");
  if (!licensor) return {err:lp === "__new" || !licensors().length ? "Enter the new licensor’s name." : "Choose the licensor."};
  const wr = parsePct(v("#ni-wr")), rr = parsePct(v("#ni-rr"));
  if (wr == null || rr == null) return {err:"Enter the wholesale and retail royalty rates, as percentages."};
  if (isNaN(wr) || isNaN(rr)) return {err:"Royalty rates must be percentages from 0 to 100."};
  return {lic, licensor, wr, rr, coll};
}
// The same fields in an item's window.
function licFieldsDlg(x){
  return `<label><span class="lbl">Licensed${REQ}</span><select data-item="lic">${licOptions(x.lic || "")}</select></label>
    <label><span class="lbl">Collection${REQ}</span><select data-item="coll">${itemCollOptions(x.coll || "")}</select>${ui.itemCollNew ? `<input data-item="collNew" placeholder="New collection name" aria-label="New collection name">` : ""}</label>
    ${x.lic === "lic" ? `<label><span class="lbl">Licensor${REQ}</span><select data-item="licensor">${licensorOptions(x.licensor || "")}</select>${ui.itemLicNew ? `<input data-item="licensorNew" placeholder="New licensor name" aria-label="New licensor name">` : ""}</label>
    <label><span class="lbl">Wholesale royalty rate (%)${REQ}</span><input data-item="wr" inputmode="decimal" value="${esc(fmtPct(x.wr))}"></label>
    <label><span class="lbl">Retail royalty rate (%)${REQ}</span><input data-item="rr" inputmode="decimal" value="${esc(fmtPct(x.rr))}"></label>` : ""}`;
}
// What an item still needs, for the message in its window.
function licMissing(x){
  if (!x.coll) return "Choose a collection for this item.";
  if (!LIC[x.lic]) return "Choose Licensed or Non-licensed for this item.";
  if (x.lic === "lic" && !x.licensor) return "Choose the licensor for this item.";
  if (x.lic === "lic" && (x.wr == null || x.rr == null)) return "Enter the wholesale and retail royalty rates for this item.";
  return "";
}
/* Royalty history. x.rh: [{until, lic, licensor, wr, rr}], oldest first: the terms that applied to sales dated before `until` (and on or
   after the previous line's date). Sales on or after the last date use the item's current terms. A line is added, dated today, the
   first time an item's licensing, licensor or rates change on a day when it already has sales. */
const licTermsOf = x => ({lic:x.lic || "", licensor:x.licensor || "", wr:x.wr ?? null, rr:x.rr ?? null});
function licTermsOn(x, date){ for (const h of x.rh || []) if (date < h.until) return h; return licTermsOf(x); }
const licSame = (a, b) => a.lic === b.lic && keyOf(a.licensor) === keyOf(b.licensor) && a.wr === b.wr && a.rr === b.rr;
function itemSoldBefore(id, date){ for (const e of books.entries){ if (e.date >= date) break; if (e.lines.some(l => l.item === id && l.sq)) return true; } return false; }
function licTrack(x, fn){
  const before = licTermsOf(x), r = fn(), after = licTermsOf(x);
  if (!licSame(before, after) && !(x.rh || []).some(h => h.until === TODAY) && itemSoldBefore(x.id, TODAY)){
    (x.rh || (x.rh = [])).push({until:TODAY, ...before}); x.rh.sort((a, b) => a.until < b.until ? -1 : a.until > b.until ? 1 : 0);
  }
  return r;
}
const licTermsText = h => h.lic !== "lic" ? "Non-licensed" : `${h.licensor || "No licensor"}: wholesale ${h.wr == null ? "–" : fmtPct(h.wr) + "%"}, retail ${h.rr == null ? "–" : fmtPct(h.rr) + "%"}`;
function licHistHtml(x){
  const h = x.rh || []; if (!h.length) return "";
  return `<h3>Royalty history</h3>
    <p class="hint" style="margin:0 0 4px">The royalty report uses the terms each sale was made under. Change a date if new terms started on a different day.</p>
    <table class="ledger"><thead><tr><th class="l">Sales dated</th><th class="l">Terms</th><th></th></tr></thead><tbody>${h.map((r, i) => `<tr><td class="l"><span class="hint">Before</span> ${dateBox(`data-rh="${i}" aria-label="Terms apply to sales before"`, r.until)}</td><td class="l">${esc(licTermsText(r))}</td><td><button class="x" data-act="rh-del" data-i="${i}" aria-label="Delete this line">×</button></td></tr>`).join("")}
    <tr><td class="l">From ${esc(fmtDate(h[h.length - 1].until))}</td><td class="l">${esc(licTermsText(licTermsOf(x)))} <span class="hint">(now)</span></td><td></td></tr></tbody></table>`;
}
function licHistDate(x, i, v){
  const h = (x.rh || [])[i]; if (!h) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)){ ui.itemMsg = "Enter a date."; return; }
  if (x.rh.some((r, j) => j !== i && r.until === v)){ ui.itemMsg = "Another line already starts on that date. Choose a different date, or delete one of them."; return; }
  h.until = v; x.rh.sort((a, b) => a.until < b.until ? -1 : a.until > b.until ? 1 : 0);
}
function licHistDel(x, i){ if (x.rh){ x.rh.splice(i, 1); if (!x.rh.length) delete x.rh; } }
// A change in an item's window. Returns true when it handled the field.
function licItemChange(x, k, t){ return licTrack(x, () => licItemChange0(x, k, t)); }
function licItemChange0(x, k, t){
  const v = t.value.trim();
  if (k === "lic"){ if (!LIC[v]){ ui.itemMsg = "Choose Licensed or Non-licensed. The item keeps its old setting until you do."; return true; }
    x.lic = v; if (v === "non"){ delete x.licensor; delete x.wr; delete x.rr; } return true; }
  if (k === "coll"){ if (v === "__new"){ ui.itemCollNew = true; return "new"; } if (v) x.coll = v; else ui.itemMsg = "Choose a collection. The item keeps its old collection until you do."; return true; }
  if (k === "collNew"){ ui.itemCollNew = false; if (v) x.coll = itemCollAdd(v); else ui.itemMsg = "Enter the new collection’s name, or choose one from the list."; return true; }
  if (k === "licensor"){ if (v === "__new"){ ui.itemLicNew = true; return "new"; }
    if (!v){ ui.itemMsg = "Choose the licensor. The item keeps its old licensor until you do."; return true; }
    const L = licensorByName(v); x.licensor = L ? L.name : v; if (L && L.wr != null) x.wr = L.wr; if (L && L.rr != null) x.rr = L.rr; return true; }
  if (k === "licensorNew"){ ui.itemLicNew = false; if (!v){ ui.itemMsg = "Enter the new licensor’s name, or choose one from the list."; return true; }
    x.licensor = licensorAdd(v, x.wr ?? null, x.rr ?? null); return true; }
  if (k === "wr" || k === "rr"){ const n = parsePct(v);
    if (n == null) ui.itemMsg = "Enter the royalty rate as a percentage. The item keeps its old rate until you do.";
    else if (isNaN(n)) ui.itemMsg = "Royalty rates must be percentages from 0 to 100."; else x[k] = n; return true; }
  return false;
}

// Collections and licensors, managed under Items (next to categories).
function itemCollsPanel(){
  const list = itemColls(), used = new Map(); for (const x of items()) if (x.coll) used.set(keyOf(x.coll), (used.get(keyOf(x.coll)) || 0) + 1);
  const m = ui.itemCollMsg;
  return `<section class="panel stack">
    <h2>Collections <span class="hint">(${list.length})</span></h2>
    <p class="hint" style="margin:0">Every item belongs to a collection, such as a season or a product line. Select Edit to rename a collection, which changes it on all its items (Cancel puts the old name back), or to delete it. If items use it, Edit lets you move them to another collection and delete it in one step.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="addrow"><label class="grow"><span class="lbl">New collection${REQ}</span><input id="icoll-new" placeholder="For example, Holiday 2026"></label><button class="btn primary" data-act="icoll-add">Add collection</button></div>
    ${list.length ? `<div class="st-wrap"><table class="accts"><thead><tr><th>Name</th><th class="amt">Items</th><th></th></tr></thead><tbody>${list.map(c => `${rowEdTr("coll", c)}<td>${rowEdOn("coll", c) ? `<input class="nm" data-icoll="${esc(c)}" value="${esc(c)}" aria-label="Collection name">` : esc(c)}</td><td class="amt">${used.get(keyOf(c)) || 0}</td>
      ${rowEdCell("coll", c, c, [], "Edit", used.get(keyOf(c)) ? rowEdMove("icoll", c, used.get(keyOf(c)), list.filter(o => keyOf(o) !== keyOf(c))) : rowEdDel("icoll-del", c, 0))}</tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No collections yet.</p>`}
  </section>`;
}
function itemCollRename(old, v){
  v = String(v || "").trim();
  if (!v){ ui.itemCollMsg = {bad:true, text:"Enter a name for the collection."}; render(); return; }
  const other = itemColls().find(c => keyOf(c) === keyOf(v) && keyOf(c) !== keyOf(old));
  if (other){ ui.itemCollMsg = {bad:true, text:`There’s already a collection called ${other}. Use a different name.`}; render(); return; }
  for (const x of items()) if (keyOf(x.coll) === keyOf(old)) x.coll = v;
  rowEdRename("coll", old, v);
  books.itemColls = (books.itemColls || []).filter(c => keyOf(c) !== keyOf(old)); books.itemColls.push(v);
  ui.itemCollMsg = {text:`Renamed ${old} to ${v}.`}; persist(); render();
}
// Which year a licensor's minimum is for: L.yr ("cal", "con", or absent for the fiscal year) and L.ym, the day a contract year starts.
function licYearPick(L){
  const [m, d] = (L.ym || "01-01").split("-").map(Number), n = esc(L.name), o = (v, l, on) => `<option value="${v}" ${on ? "selected" : ""}>${l}</option>`;
  return `<select data-licyr="yr" data-name="${n}" aria-label="Year ${n}’s minimum is for" style="display:block;margin:4px 0 0 auto">${o("", "Fiscal year", !L.yr)}${o("cal", "Calendar year", L.yr === "cal")}${o("con", "Contract year", L.yr === "con")}</select>${L.yr === "con" ? `<div class="row" style="margin-top:4px;flex-wrap:nowrap;justify-content:flex-end"><span class="hint">from</span><select data-licyr="m" data-name="${n}" aria-label="Month ${n}’s contract year starts">${ROY_MON.map((x, i) => o(i + 1, x, m === i + 1)).join("")}</select><select data-licyr="d" data-name="${n}" aria-label="Day ${n}’s contract year starts">${Array.from({length:royMonthDays(m)}, (_, i) => o(i + 1, i + 1, d === i + 1)).join("")}</select></div>` : ""}`;
}
function licYearSet(name, k, v){
  const L = licRecord(name);
  if (k === "yr"){ if (v) L.yr = v; else delete L.yr;
    // A contract year starts on the license's own start date to begin with.
    if (v === "con"){ if (!L.ym) L.ym = L.start ? L.start.slice(5).replace("02-29", "02-28") : "01-01"; } else delete L.ym; }
  else { let [m, d] = (L.ym || "01-01").split("-").map(Number); if (k === "m") m = +v; else d = +v; d = Math.min(d, royMonthDays(m)); L.ym = `${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`; }
  ui.licMsg = {text:`${name}’s yearly minimum is now for the ${royYearText(L).replace(/^\w/, c => c.toLowerCase())}.`}; persist(); render();
}
function licensorsPanel(){
  const list = licensors(), used = new Map(); for (const x of items()) if (x.licensor) used.set(keyOf(x.licensor), (used.get(keyOf(x.licensor)) || 0) + 1);
  const m = ui.licMsg;
  return `<section class="panel stack">
    <h2>Licensors <span class="hint">(${list.length})</span></h2>
    <p class="hint" style="margin:0">The companies whose licenses your licensed items are made under. A licensor’s royalty rates are the defaults for its items: choosing the licensor on an item fills them in, and each item can then have its own. Changing a licensor’s rates here doesn’t change items already set up. Advance paid is the total advance against royalties, which royalties on sales use up before anything is left to pay; record the payment itself on Prepaid royalties. The yearly minimum is the least owed for each year, which can be your fiscal year, the calendar year or a contract year starting on a day you choose. Royalty bills go to the vendor chosen here, or a vendor with the licensor’s name. Returns always lower royalties, at the terms of the invoice they came from; tick Allowances when the license also lets credit notes with no items, such as price allowances, lower them.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="addrow"><label class="grow"><span class="lbl">New licensor${REQ}</span><input id="lic-new" placeholder="Licensor name"></label>
      <label><span class="lbl">Wholesale royalty (%)</span><input id="lic-new-wr" inputmode="decimal" style="width:130px" placeholder="12"></label>
      <label><span class="lbl">Retail royalty (%)</span><input id="lic-new-rr" inputmode="decimal" style="width:130px" placeholder="8"></label>
      <button class="btn primary" data-act="lic-add">Add licensor</button></div>
    ${list.length ? `<div class="st-wrap"><table class="accts"><thead><tr><th>Name</th><th class="amt">Wholesale royalty (%)</th><th class="amt">Retail royalty (%)</th><th class="amt">Advance paid</th><th class="amt">Yearly minimum</th><th>Allowances</th><th>Vendor for bills</th><th class="amt">Items</th><th></th></tr></thead><tbody>${list.map(L => !rowEdOn("lic", L.name) ? `<tr>
      <td><b>${esc(L.name)}</b></td><td class="amt">${roNone(fmtPct(L.wr))}</td><td class="amt">${roNone(fmtPct(L.rr))}</td>
      <td class="amt">${L.adv ? money(L.adv, false) : `<span class="hint">None</span>`}</td><td class="amt">${L.mg ? `${money(L.mg, false)}<div class="hint">${royYearText(L)}</div>` : `<span class="hint">None</span>`}</td><td>${L.allow ? "Lower royalties" : `<span class="hint">Don’t count</span>`}</td>
      <td>${esc(partyById(L.vendor) ? partyById(L.vendor).name : royVendorFor(L.name, true) ? royVendorFor(L.name, true).name : "New vendor, " + L.name)}</td>
      <td class="amt">${used.get(keyOf(L.name)) || 0}</td>
      ${rowEdCell("lic", L.name, L.name)}</tr>` : `<tr class="row-ed">
      <td><input class="nm" style="min-width:11em" data-licname="${esc(L.name)}" value="${esc(L.name)}" aria-label="Licensor name"></td>
      <td class="amt"><input class="terms" data-licrate="wr" data-name="${esc(L.name)}" value="${esc(fmtPct(L.wr))}" inputmode="decimal" aria-label="Wholesale royalty rate for ${esc(L.name)}"></td>
      <td class="amt"><input class="terms" data-licrate="rr" data-name="${esc(L.name)}" value="${esc(fmtPct(L.rr))}" inputmode="decimal" aria-label="Retail royalty rate for ${esc(L.name)}"></td>
      <td class="amt"><input class="terms" style="width:7em" data-licmoney="adv" data-name="${esc(L.name)}" value="${L.adv ? centsToInput(L.adv) : ""}" placeholder="None" inputmode="decimal" aria-label="Advance paid to ${esc(L.name)}"></td>
      <td class="amt"><input class="terms" style="width:7em" data-licmoney="mg" data-name="${esc(L.name)}" value="${L.mg ? centsToInput(L.mg) : ""}" placeholder="None" inputmode="decimal" aria-label="Yearly minimum royalty for ${esc(L.name)}">${licYearPick(L)}</td>
      <td><label class="check" title="Credit notes with no items, such as price allowances, lower this licensor’s royalties when applied to an invoice"><input type="checkbox" data-licallow="${esc(L.name)}" ${L.allow ? "checked" : ""}> Lower royalties</label></td>
      <td><select style="max-width:11em" data-licvendor="${esc(L.name)}" aria-label="Vendor for ${esc(L.name)}’s royalty bills"><option value="">${esc(royVendorFor(L.name, true) ? royVendorFor(L.name, true).name + " (same name)" : "New vendor, " + L.name)}</option>${partiesOf("vendor").map(p => `<option value="${p.id}" ${p.id === L.vendor ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></td>
      <td class="amt">${used.get(keyOf(L.name)) || 0}</td>
      ${rowEdCell("lic", L.name, L.name, [], "Edit", used.get(keyOf(L.name)) ? rowEdMove("lic", L.name, used.get(keyOf(L.name)), list.map(o => o.name).filter(o => keyOf(o) !== keyOf(L.name))) : rowEdDel("lic-del", L.name, 0))}</tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No licensors yet.</p>`}
  </section>`;
}
function licensorAddFromPanel(){
  const name = ($("#lic-new").value || "").trim(), wr = parsePct($("#lic-new-wr").value), rr = parsePct($("#lic-new-rr").value);
  if (!name) ui.licMsg = {bad:true, text:"Enter the licensor’s name."};
  else if (licensorByName(name)) ui.licMsg = {bad:true, text:`There’s already a licensor called ${licensorByName(name).name}.`};
  else if (isNaN(wr) || isNaN(rr)) ui.licMsg = {bad:true, text:"Royalty rates must be percentages from 0 to 100, or blank."};
  else { licensorAdd(name, wr, rr); ui.licMsg = {text:`Added ${name}.`}; persist(); }
  render();
}
// Licensors that are only named on items get a record the first time their rates or name change here.
const licRecord = name => { licensorAdd(name); return (books.licensors || []).find(L => keyOf(L.name) === keyOf(name)); };
function licensorRename(old, v){
  v = String(v || "").trim();
  if (!v){ ui.licMsg = {bad:true, text:"Enter a name for the licensor."}; render(); return; }
  const other = licensors().find(L => keyOf(L.name) === keyOf(v) && keyOf(L.name) !== keyOf(old));
  if (other){ ui.licMsg = {bad:true, text:`There’s already a licensor called ${other.name}. Use a different name.`}; render(); return; }
  const L = licRecord(old); L.name = v;
  for (const x of items()){ if (keyOf(x.licensor) === keyOf(old)) x.licensor = v; for (const h of x.rh || []) if (keyOf(h.licensor) === keyOf(old)) h.licensor = v; }
  for (const e of books.entries) if (e.roy && keyOf(e.roy.lic) === keyOf(old)) e.roy.lic = v;
  rowEdRename("lic", old, v); rowEdRename("lterm", old, v);
  ui.licMsg = {text:`Renamed ${old} to ${v}.`}; persist(); render();
}
function licensorRate(name, k, val){
  const n = parsePct(val);
  if (isNaN(n)){ ui.licMsg = {bad:true, text:"Royalty rates must be percentages from 0 to 100, or blank."}; render(); return; }
  licRecord(name)[k] = n; ui.licMsg = {text:`Saved ${name}’s ${k === "wr" ? "wholesale" : "retail"} royalty rate. Items already set up keep theirs.`}; persist(); render();
}
function licensorMoney(name, k, val){
  const n = parseAmt(val);
  if (isNaN(n)){ ui.licMsg = {bad:true, text:`${k === "adv" ? "The advance" : "The yearly minimum"} must be an amount, or blank.`}; render(); return; }
  const L = licRecord(name); if (n) L[k] = n; else delete L[k];
  ui.licMsg = {text:`Saved ${name}’s ${k === "adv" ? "advance" : "yearly minimum"}.`}; persist(); render();
}
function licensorVendor(name, id){ const L = licRecord(name); if (partyById(id)) L.vendor = id; else delete L.vendor; ui.licMsg = {text:`Saved the vendor for ${name}’s royalty bills.`}; persist(); render(); }
// CSV import: "Licensed" columns may say yes/no, licensed/non-licensed and so on.
const licFromText = s => /^(y|yes|true|1|licensed|lic|l)$/i.test(String(s).trim()) ? "lic" : /^(n|no|false|0|non.?licensed|unlicensed|not licensed|none|nl)$/i.test(String(s).trim()) ? "non" : "";
