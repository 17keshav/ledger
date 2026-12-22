"use strict";
/* ---------- Cost sheets for new items (Inventory, view "cost-sheets"; names prefixed cst) ----------
   books.costSheets [{id, no CS-0001, name, item? (an item, once made or when costing one that exists), code, cat, coll, v vendor,
   fob, duty %, frt, oth (cents a unit), q order quantity, ws wholesale, msrp, lic licensor name ("" not licensed), wr, rr, tgt
   target wholesale margin %, std (make the item at standard cost), notes, at}]. cstCalc gives the landed cost (factory price +
   duty on it + freight + other), the royalty a unit at each price, the margin at the wholesale price and at the MSRP after
   royalty, and the most the factory price can be to reach the target. Make the item adds it to Items (at standard cost when
   asked); Use as standard cost opens Cost methods with the landed cost; Make a purchase order orders q from the vendor at the
   factory price. Nothing posts. */
const costSheets = () => books.costSheets || (books.costSheets = []);
const cstSt = () => ((ui.x ||= {}).cst ||= {form:null, msg:"", bad:false, q:""});
const cstNum = s => { const v = Number(String(s ?? "").replace(/[%,\s]/g, "")); return isFinite(v) ? v : NaN; };
function cstCalc(s){
  const fob = s.fob || 0, duty = Math.round(fob * (+s.duty || 0) / 100), landed = fob + duty + (s.frt || 0) + (s.oth || 0);
  const wr = +s.wr || 0, rr = s.rr === "" || s.rr == null ? wr : +s.rr || 0, lic = !!s.lic;
  const royWs = lic ? Math.round((s.ws || 0) * wr / 100) : 0, royRt = lic ? Math.round((s.msrp || 0) * rr / 100) : 0;
  const mWs = (s.ws || 0) - landed - royWs, mRt = (s.msrp || 0) - landed - royRt;
  const pWs = s.ws ? mWs / s.ws : null, pRt = s.msrp ? mRt / s.msrp : null, tgt = s.tgt === "" || s.tgt == null ? null : +s.tgt;
  const maxFob = tgt == null || !s.ws ? null : Math.floor((s.ws * (1 - tgt / 100) - royWs - (s.frt || 0) - (s.oth || 0)) / (1 + (+s.duty || 0) / 100));
  return {fob, duty, landed, royWs, royRt, mWs, mRt, pWs, pRt, tgt, maxFob, meets:tgt == null || pWs == null ? null : pWs * 100 >= tgt - 1e-9, total:landed * (+s.q || 0), mark:landed ? (s.ws || 0) / landed : null};
}
const cstNext = () => { let n = 0; for (const s of costSheets()){ const x = /(\d+)$/.exec(s.no || ""); if (x) n = Math.max(n, +x[1]); } return "CS-" + String(n + 1).padStart(4, "0"); };
// The form keeps typed text; cstFromForm turns it into a sheet (or a problem to fix).
function cstForm(s){
  const c = v => v ? centsToInput(v) : "";
  return s ? {id:s.id, name:s.name, item:s.item || "", code:s.code || "", cat:s.cat || "", coll:s.coll || "", v:s.v || "", fob:c(s.fob), duty:s.duty ?? "", frt:c(s.frt), oth:c(s.oth), q:s.q ? String(s.q) : "", ws:c(s.ws), msrp:c(s.msrp), lic:s.lic || "", wr:s.wr ?? "", rr:s.rr ?? "", tgt:s.tgt ?? "", std:!!s.std, notes:s.notes || ""}
    : {name:"", item:"", code:"", cat:"", coll:"", v:"", fob:"", duty:"", frt:"", oth:"", q:"", ws:"", msrp:"", lic:"", wr:"", rr:"", tgt:"", std:false, notes:""};
}
function cstFromForm(f){
  const amt = k => f[k] === "" ? 0 : parseAmt(f[k]), pct = k => f[k] === "" ? "" : cstNum(f[k]);
  if (!String(f.name).trim()) return {err:"Type a name for the cost sheet, such as the item you’re costing."};
  const fob = amt("fob"), frt = amt("frt"), oth = amt("oth"), ws = amt("ws"), msrp = amt("msrp");
  if (!(fob > 0)) return {err:"Enter the factory price a unit (FOB)."};
  if ([frt, oth].some(v => isNaN(v) || v < 0)) return {err:"Freight and other costs must be amounts a unit, or blank."};
  if (!(ws > 0) || !(msrp > 0)) return {err:"Enter the wholesale price and the MSRP."};
  for (const [k, n] of [["duty", "Duty"], ["wr", "Wholesale royalty"], ["rr", "Retail royalty"], ["tgt", "Target margin"]]){ const v = pct(k); if (v !== "" && !(v >= 0 && v < 100)) return {err:`${n} must be a percentage from 0 to 99, or blank.`}; }
  const q = f.q === "" ? 0 : parseQty(f.q); if (isNaN(q) || q < 0) return {err:"Order quantity must be a number, or blank."};
  if (f.lic && pct("wr") === "") return {err:"Enter the wholesale royalty rate for this licensor."};
  return {s:{name:f.name.trim(), ...(f.item ? {item:f.item} : {}), code:f.code.trim(), cat:f.cat.trim(), coll:f.coll.trim(), v:f.v, fob, duty:pct("duty") === "" ? 0 : pct("duty"), frt, oth, q, ws, msrp, lic:f.lic, wr:f.lic ? pct("wr") : "", rr:f.lic ? pct("rr") : "", tgt:pct("tgt"), std:!!f.std, notes:f.notes.trim()}};
}
function cstSave(){
  const S = cstSt(), r = cstFromForm(S.form); if (r.err){ S.msg = r.err; S.bad = true; render(); return; }
  const old = S.form.id && costSheets().find(s => s.id === S.form.id);
  if (old) Object.assign(old, r.s, {at:TODAY}); else costSheets().push({id:uid(), no:cstNext(), ...r.s, at:TODAY});
  if (old && !r.s.item) delete old.item;
  S.form = null; S.msg = `Saved ${r.s.name}.`; S.bad = false; persist(); render();
}
function cstMakeItemProblem(s){
  if (s.item && itemById(s.item)) return "This cost sheet already has an item.";
  if (!s.code) return "Type the SKU on the cost sheet first (Edit).";
  if (itemByCode(s.code)) return `SKU ${s.code} is already used. Change the SKU on the cost sheet.`;
  if (!s.cat) return "Type the item category on the cost sheet first (Edit).";
  if (!s.coll) return "Type the collection on the cost sheet first (Edit).";
  return "";
}
function cstMakeItem(id){
  const s = costSheets().find(x => x.id === id), S = cstSt(); if (!s) return;
  const why = cstMakeItemProblem(s); if (why){ S.msg = why; S.bad = true; render(); return; }
  const D = invDefaults(), C = cstCalc(s), lic = !!s.lic;
  const x = {id:"i" + uid(), code:s.code, name:s.name, desc:s.notes || s.name, unit:"", barcode:"", cat:itemCatAdd(s.cat), price:s.msrp, wholesale:s.ws, lic:lic ? "lic" : "non", coll:itemCollAdd(s.coll),
    ...(lic ? {licensor:licensorAdd(s.lic, s.wr, s.rr === "" ? s.wr : s.rr), wr:+s.wr, rr:s.rr === "" ? +s.wr : +s.rr} : {}), reorder:null, inv:D.inv, sales:D.sales, cogs:D.cogs,
    ...(s.std && C.landed > 0 ? {cmh:[{from:TODAY, cm:"std", std:C.landed}]} : {})};
  items().push(x); s.item = x.id;
  S.msg = `Added ${x.code} ${x.name} to Items${s.std ? ` at a standard cost of ${NF.format(C.landed / 100)}` : ""}.`; S.bad = false; persist(); render();
}
function cstUseStd(id){
  const s = costSheets().find(x => x.id === id); if (!s || !itemById(s.item)) return;
  const C = cstCalc(s); cmOpen(s.item); const E = cmState().ed; if (E){ E.cm = "std"; E.std = centsToInput(C.landed); render(); }
}
function cstMakePo(id){
  const s = costSheets().find(x => x.id === id), S = cstSt(); if (!s) return;
  const x = itemById(s.item), v = partyById(s.v);
  const why = !x ? "Make the item first." : !v ? "Choose the vendor on the cost sheet first (Edit)." : !(s.q > 0) ? "Type the order quantity on the cost sheet first (Edit)." : qtyProb(x, s.q);
  if (why){ S.msg = why; S.bad = true; render(); return; }
  const d = bkDefaultDims(), o = {id:uid(), kind:"po", no:ordNextNo("po"), party:v.id, date:TODAY, due:x.lead ? addDays(TODAY, x.lead) : "", memo:`From cost sheet ${s.no}`, loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept,
    lines:[{id:"l" + uid(), item:x.id, desc:x.name, q:s.q, p:s.fob}], status:"open"};
  wfOrderMark(o); orders().push(o); s.po = o.id;
  S.msg = `Made ${o.no} for ${fmtQty(s.q)} ${x.code} from ${v.name}.`; S.bad = false; persist(); render();
}
const cstPct = v => v == null ? "–" : `${(v * 100).toFixed(1)}%`;
function cstFormHtml(f){
  const r = cstFromForm(f), C = r.s ? cstCalc(r.s) : null, others = items().slice().sort(byCodeStr), it = f.item && itemById(f.item);
  const L = licensors().slice().sort((a, b) => nameCmp(a.name, b.name)), fld = (k, label, ph = "", req = false) => `<label><span class="lbl">${label}${req ? REQ : ""}</span><input data-cst="${k}" inputmode="decimal" value="${esc(f[k])}" placeholder="${esc(ph)}"></label>`;
  return `<section class="panel stack" id="cst-form"><h2>${f.id ? "Change the cost sheet" : "New cost sheet"}</h2>
    <div class="fields hdr" style="margin:0">
      <label><span class="lbl">Name${REQ}</span><input data-cst="name" value="${esc(f.name)}" placeholder="Logo tee, spring 2027"></label>
      <label>An item already in Items<select data-cst="item"><option value="">No, a new item</option>${others.map(x => `<option value="${x.id}" ${x.id === f.item ? "selected" : ""}>${esc(x.code)} ${esc(x.name)}</option>`).join("")}</select></label>
      ${it ? "" : `<label>SKU<input data-cst="code" value="${esc(f.code)}" placeholder="For making the item"></label>
      <label>Category<input data-cst="cat" value="${esc(f.cat)}" list="cst-cats"></label><datalist id="cst-cats">${itemCats().map(c => `<option value="${esc(c)}">`).join("")}</datalist>
      <label>Collection<input data-cst="coll" value="${esc(f.coll)}" list="cst-colls"></label><datalist id="cst-colls">${itemColls().map(c => `<option value="${esc(c)}">`).join("")}</datalist>`}
      <label>Vendor<select data-cst="v"><option value="">Choose a vendor</option>${pickParties("vendor", f.v).map(p => `<option value="${p.id}" ${p.id === f.v ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label></div>
    <h3>Cost a unit</h3>
    <div class="fields hdr" style="margin:0">${fld("fob", "Factory price (FOB)", "", true)}${fld("duty", "Duty %", "0")}${fld("frt", "Freight", "0.00")}${fld("oth", "Other (packaging, testing)", "0.00")}${fld("q", "Order quantity", "")}</div>
    <h3>Prices and royalty</h3>
    <div class="fields hdr" style="margin:0">${fld("ws", "Wholesale price", "", true)}${fld("msrp", "MSRP", "", true)}
      <label>Licensor<select data-cst="lic"><option value="">Not licensed</option>${L.map(l => `<option value="${esc(l.name)}" ${keyOf(l.name) === keyOf(f.lic) ? "selected" : ""}>${esc(l.name)}</option>`).join("")}${f.lic && !licensorByName(f.lic) ? `<option value="${esc(f.lic)}" selected>${esc(f.lic)}</option>` : ""}</select></label>
      ${f.lic ? `${fld("wr", "Wholesale royalty %", "", true)}${fld("rr", "Retail royalty %", "Same as wholesale")}` : ""}
      ${fld("tgt", "Target wholesale margin %", "50")}</div>
    <label>Notes<input data-cst="notes" value="${esc(f.notes)}" placeholder="Becomes the item’s description"></label>
    ${it ? "" : `<label class="check"><input type="checkbox" data-cst="std" ${f.std ? "checked" : ""}> When the item is made, hold it at the landed cost as its standard cost</label>`}
    <div id="cst-calc">${C ? cstCalcHtml(C, r.s) : ""}</div>
    <div class="form-foot" style="margin:0"><span class="msg ${r.err ? "bad" : ""}" id="cst-msg">${esc(r.err || "")}</span>
      <button class="btn" data-act="cst-cancel">Cancel</button><button class="btn primary" data-act="cst-save" id="cst-save" ${r.err ? "disabled" : ""}>Save</button></div></section>`;
}
function cstCalcHtml(C, s){
  const m = v => money(v, false), row = (l, v, cls = "") => `<tr class="${cls}"><td class="l">${l}</td><td class="amt">${v}</td></tr>`;
  return `<div class="row" style="align-items:flex-start;gap:24px">
    <table class="aging" style="width:auto"><thead><tr><th class="l">Landed cost a unit</th><th class="amt"></th></tr></thead><tbody>
      ${row("Factory price", m(C.fob))}${row(`Duty at ${+s.duty || 0}%`, m(C.duty))}${row("Freight", m(s.frt || 0))}${row("Other", m(s.oth || 0))}${row("<strong>Landed cost</strong>", `<strong>${m(C.landed)}</strong>`, "tot")}
      ${s.q ? row(`For ${fmtQty(s.q)} units`, m(C.total)) : ""}</tbody></table>
    <table class="aging" style="width:auto"><thead><tr><th class="l"></th><th class="amt">Wholesale</th><th class="amt">MSRP</th></tr></thead><tbody>
      <tr><td class="l">Price</td><td class="amt">${m(s.ws)}</td><td class="amt">${m(s.msrp)}</td></tr>
      <tr><td class="l">Landed cost</td><td class="amt">${m(C.landed)}</td><td class="amt">${m(C.landed)}</td></tr>
      ${s.lic ? `<tr><td class="l">Royalty</td><td class="amt">${m(C.royWs)}</td><td class="amt">${m(C.royRt)}</td></tr>` : ""}
      <tr class="tot"><td class="l"><strong>Margin</strong></td><td class="amt${C.mWs < 0 ? " pn-neg" : ""}">${m(C.mWs)}</td><td class="amt${C.mRt < 0 ? " pn-neg" : ""}">${m(C.mRt)}</td></tr>
      <tr><td class="l">Margin %</td><td class="amt">${cstPct(C.pWs)}</td><td class="amt">${cstPct(C.pRt)}</td></tr></tbody></table></div>
    ${C.tgt != null ? `<p style="margin:6px 0 0">${C.meets ? stPill("Meets the target", "ok") : stPill("Below the target", "bad")} To reach a ${C.tgt}% wholesale margin the factory price can be at most <strong>${C.maxFob > 0 ? NF.format(C.maxFob / 100) : "nothing: lower the costs or raise the price"}</strong>${C.maxFob > 0 ? ` (${C.maxFob >= C.fob ? `${NF.format((C.maxFob - C.fob) / 100)} of room` : `${NF.format((C.fob - C.maxFob) / 100)} too high`})` : ""}.</p>` : ""}`;
}
function renderCostSheets(){
  const S = cstSt(), q = keyOf(S.q), list = costSheets().filter(s => !q || keyOf(`${s.no} ${s.name} ${s.code} ${(itemById(s.item) || {}).code || ""}`).includes(q)).slice().reverse();
  const rows = list.map(s => { const C = cstCalc(s), x = itemById(s.item), v = partyById(s.v), po = s.po && orders().find(o => o.id === s.po);
    const more = [x ? rmItem("cst-std", s.id, "Use as standard cost") : rmItem("cst-item", s.id, "Make the item"), x && v && s.q ? rmItem("cst-po", s.id, "Make a purchase order") : "", rmItem("cst-copy", s.id, "Copy"), rmItem("cst-del", s.id, "Delete", "", "danger")];
    return `<tr><td class="l">${esc(s.no)}</td><td class="l">${esc(s.name)}</td><td class="l">${x ? `<button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code)}</button>` : s.code ? `${esc(s.code)} ${stPill("Not made", "muted")}` : "–"}</td><td class="l">${esc(v ? v.name : "")}</td>
      <td class="amt">${money(C.landed, false)}</td><td class="amt">${money(s.ws, false)}</td><td class="amt">${cstPct(C.pWs)}</td><td class="amt">${money(s.msrp, false)}</td><td class="amt">${cstPct(C.pRt)}</td>
      <td class="l">${C.meets == null ? "" : C.meets ? stPill("Meets target", "ok") : stPill("Below target", "bad")}${po ? ` <button class="linkish" data-act="po-view" data-id="${po.id}">${esc(po.no)}</button>` : ""}</td>
      <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="cst-edit" data-id="${s.id}">Edit</button>`, more.filter(Boolean), `More actions for ${esc(s.name)}`)}</td></tr>`; }).join("");
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}${S.form ? cstFormHtml(S.form) : ""}
    <section class="panel stack">
      <p class="hint" style="margin:0">Cost a product before the first order: the factory price plus duty, freight and other costs make the landed cost, and the margin is what’s left of the wholesale price and the MSRP after it and any royalty. Set a target margin to see the most you can pay the factory. When it works, make the item, hold it at the landed cost as its standard cost, and order it.</p>
      ${costSheets().length ? `<div class="row"><label>Search<input data-cst-q value="${esc(S.q)}" placeholder="Name or SKU" style="max-width:14em"></label></div>
        <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Sheet</th><th class="l">Name</th><th class="l">SKU</th><th class="l">Vendor</th><th class="amt">Landed cost</th><th class="amt">Wholesale</th><th class="amt">Margin</th><th class="amt">MSRP</th><th class="amt">Margin</th><th class="l"></th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No cost sheets yet", "Start one for a product you’re thinking of making.", `<button class="btn primary" data-act="cst-new">New cost sheet</button>`)}</section></div>`;
}
VIEWS["cost-sheets"] = "Cost sheets";
REPORT_DESC["cost-sheets"] = "Cost a new product before ordering it: landed cost, royalty and margin at wholesale and MSRP against a target, then make the item and order it.";
X.view["cost-sheets"] = renderCostSheets;
X.pageActs["cost-sheets"] = b => cstSt().form ? "" : b("cst-new", "New cost sheet", true);
X.forms.push(() => { const S = ui.x && ui.x.cst; return S && S.form ? [["cost sheet", S.form]] : []; });
X.act["cst-new"] = () => { const S = cstSt(); S.form = cstForm(null); S.msg = ""; render(); foFocus("#cst-form"); };
X.act["cst-edit"] = b => { const s = costSheets().find(x => x.id === b.dataset.id); if (!s) return; const S = cstSt(); S.form = cstForm(s); S.msg = ""; render(); foFocus("#cst-form"); };
X.act["cst-copy"] = b => { const s = costSheets().find(x => x.id === b.dataset.id); if (!s) return; const S = cstSt(), f = cstForm(s); delete f.id; f.item = ""; f.code = ""; f.name = `${s.name} (copy)`; S.form = f; S.msg = ""; render(); foFocus("#cst-form"); };
X.act["cst-cancel"] = () => { cstSt().form = null; render(); };
X.act["cst-save"] = () => cstSave();
X.act["cst-del"] = b => { if (!armed(b)) return; books.costSheets = costSheets().filter(s => s.id !== b.dataset.id); persist(); render(); };
X.act["cst-item"] = b => cstMakeItem(b.dataset.id);
X.act["cst-std"] = b => cstUseStd(b.dataset.id);
X.act["cst-po"] = b => cstMakePo(b.dataset.id);
// Typing updates the figures in place; picks that change which fields show redraw.
function cstRefresh(){
  const f = cstSt().form, r = cstFromForm(f), m = $("#cst-msg"), b = $("#cst-save"), c = $("#cst-calc");
  if (m){ m.textContent = r.err || ""; m.className = "msg " + (r.err ? "bad" : ""); } if (b) b.disabled = !!r.err; if (c) c.innerHTML = r.s ? cstCalcHtml(cstCalc(r.s), r.s) : "";
}
let cstTimer = null;
X.input.push(t => {
  if (t.hasAttribute("data-cst-q")){ cstSt().q = t.value; clearTimeout(cstTimer); cstTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-cst-q]", pos); }, 250); return true; }
  const S = ui.x && ui.x.cst; if (!t.dataset.cst || !S || !S.form) return false;
  if (t.type !== "checkbox"){ S.form[t.dataset.cst] = t.value; cstRefresh(); } return true;
});
X.change.push(t => {
  if (t.hasAttribute("data-cst-q")) return true;
  const S = ui.x && ui.x.cst; if (!t.dataset.cst || !S || !S.form) return false;
  const k = t.dataset.cst, f = S.form; f[k] = t.type === "checkbox" ? t.checked : t.value;
  if (k === "item"){ const x = itemById(f.item); if (x){ f.ws = x.wholesale ? centsToInput(x.wholesale) : f.ws; f.msrp = x.price ? centsToInput(x.price) : f.msrp; if (!String(f.name).trim()) f.name = x.name;
    const T = licTermsOn(x, TODAY); f.lic = T.lic === "lic" && T.licensor ? T.licensor : ""; f.wr = f.lic ? String(T.wr ?? "") : ""; f.rr = f.lic ? String(T.rr ?? "") : ""; } render(); return true; }
  if (k === "lic"){ const L = licensorByName(f.lic); f.wr = L && L.wr != null ? String(L.wr) : ""; f.rr = L && L.rr != null ? String(L.rr) : ""; render(); return true; }
  if (t.tagName === "SELECT"){ render(); return true; }
  cstRefresh(); return true;
});
