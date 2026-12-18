"use strict";
/* ---------- Assemblies (Inventory, Assemblies) ----------
   An assembly is an item made from other items. Its bill of materials is x.bom [{item, q (per finished unit)}], with
   optional labour and overhead x.bomX {amt (cents per unit), a (account credited)}. A build posts one entry
   e.bld {no BLD-0001, item, q}: every component leaves stock at FIFO cost (auto "out" lines), and the finished item comes
   in (auto "bin", same ag) at the components' total plus labour and overhead (l.bx, credited to its account on a
   plain line). revalueInventory values the group, so the finished item's cost follows the components' FIFO cost. */
const asmItems = () => sortByName(items().filter(x => x.bom && x.bom.length));
const asmState = () => { const S = invState(); return S.asm || (S.asm = {form:null, build:null, msg:"", done:""}); };
// True when adding comp to fin's bill of materials would make fin part of itself.
function asmLoop(finId, compId, seen = new Set()){
  if (compId === finId) return true;
  if (seen.has(compId)) return false; seen.add(compId);
  const c = itemById(compId);
  return !!(c && c.bom && c.bom.some(r => asmLoop(finId, r.item, seen)));
}
// Average cost of what's on hand (at one location when given), else the item's latest purchase cost: an estimate only.
function asmUnitCost(id, loc, date){
  const s = loc ? stockSums(date || TODAY, loc).get(id + "|" + loc) : null;
  if (s && s.q > 0) return s.v / s.q;
  const t = stockByItem(date || TODAY).get(id); if (t && t.q > 0) return t.v / t.q;
  for (let i = books.entries.length - 1; i >= 0; i--) for (const l of books.entries[i].lines) if (l.item === id && l.qty > 0 && !l.auto) return (l.d - l.c) / l.qty;
  return 0;
}
const asmEstimate = (x, loc, date) => Math.round(x.bom.reduce((t, r) => t + r.q * asmUnitCost(r.item, loc, date), 0) + ((x.bomX && x.bomX.amt) || 0));
// How many could be built now from the stock at a location (or everywhere).
function asmCanBuild(x, loc, date){
  const have = stockSums(date || TODAY, loc || ""), on = id => { let q = 0; for (const s of have.values()) if (s.item === id && (!loc || s.loc === loc)) q += s.q; return q; };
  return Math.max(0, Math.min(...x.bom.map(r => Math.floor((on(r.item) + 1e-9) / r.q))));
}
const asmBuilds = () => books.entries.filter(e => e.bld);
const bldNoTaken = no => books.entries.some(e => e.bld && keyOf(e.bld.no) === keyOf(no));
function nextBldNo(){ let n = nextNo(asmBuilds().map(e => e.bld.no), "BLD-0001"); while (bldNoTaken(n)) n = bumpNo(n); return n; }
const asmXAcct = () => acctEnsure("Assembly labour and overhead applied", "exp-cogs");

/* The bill of materials form */
function asmEdit(id){
  const A = asmState(), x = itemById(id);
  A.form = x ? {id:x.id, t:itemLabel(x), rows:[...(x.bom || []).map(r => ({t:itemLabel(itemById(r.item)), q:String(r.q)})), {t:"", q:""}], x:x.bomX && x.bomX.amt ? centsToInput(x.bomX.amt) : "", xa:(x.bomX && x.bomX.a) || ""}
    : {id:"", t:"", rows:[{t:"", q:""}, {t:"", q:""}], x:"", xa:""};
  A.msg = ""; A.done = ""; A.build = null;
}
function asmProblem(F){
  const fin = itemFromText(F.t);
  if (!fin) return "Choose the item this assembly makes. Add it under Items first if it’s new.";
  if (!F.id && fin.bom && fin.bom.length) return `${fin.code} already has components. Choose Edit components on its row instead.`;
  const rows = [], seen = new Set();
  for (const [i, r] of F.rows.entries()){
    if (!String(r.t).trim() && !String(r.q).trim()) continue;
    const c = itemFromText(r.t), q = parseQty(r.q);
    if (!c) return `Component ${i + 1}: choose an item.`;
    if (!(q > 0)) return `Component ${i + 1}: enter the quantity used in one ${fin.unit || "unit"} of ${fin.code}.`;
    if (asmLoop(fin.id, c.id)) return c.id === fin.id ? `${fin.code} can’t be one of its own components.` : `${c.code} is itself made with ${fin.code}, so it can’t be a component of it.`;
    if (seen.has(c.id)) return `${c.code} is listed twice. Put its total on one line.`;
    seen.add(c.id); rows.push({item:c.id, q});
  }
  if (!rows.length) return "Add at least one component.";
  const x = parseAmt(F.x || "");
  if (String(F.x || "").trim() && (isNaN(x) || x < 0)) return "Labour and overhead must be an amount of zero or more.";
  if (x > 0 && F.xa && !acctById(F.xa)) return "Choose the account labour and overhead is credited to.";
  return {fin, rows, x:x > 0 ? x : 0};
}
function asmSave(){
  const A = asmState(), r = asmProblem(A.form);
  if (typeof r === "string"){ A.msg = r; render(); return; }
  r.fin.bom = r.rows;
  if (r.x) r.fin.bomX = {amt:r.x, a:A.form.xa || asmXAcct().id}; else delete r.fin.bomX;
  A.form = null; A.msg = ""; A.done = `Saved the components of ${r.fin.code}.`;
  persist(); render();
}
function asmDel(id){
  const A = asmState(), x = itemById(id); if (!x) return;
  delete x.bom; delete x.bomX; A.done = `${x.code} is no longer an assembly. Its past builds stay in the books.`; A.msg = "";
  persist(); render();
}

/* Building */
function asmBuildOpen(id){
  const A = asmState(), d = bkDefaultDims();
  A.build = {asm:id || (asmItems()[0] || {}).id || "", q:"1", date:TODAY, loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, negOk:false};
  A.form = null; A.msg = ""; A.done = "";
}
// What one build needs: [{c (item), need, have, short}], plus the finished item and quantity, or a problem.
function bldPlan(B){
  const x = itemById(B.asm), q = parseQty(B.q);
  if (!x || !x.bom || !x.bom.length) return {err:"Choose an assembly to build."};
  if (!(q > 0)) return {err:"Enter how many to build."};
  if (qtyProb(x, q)) return {err:qtyProb(x, q) + "."};
  if (!B.date) return {err:"Pick a date."};
  if (!locById(B.loc) || !deptById(B.dept)) return {err:"Choose a location and department."};
  const have = stockSums(B.date, B.loc), rows = [];
  for (const r of x.bom){
    const c = itemById(r.item); if (!c) return {err:"A component of this assembly was deleted. Edit its components."};
    const need = Math.round(r.q * q * 10000) / 10000, h = (have.get(c.id + "|" + B.loc) || {q:0}).q;
    if (qtyProb(c, need)) return {err:`${c.code} uses whole ${c.unit}s, and ${fmtQty(q)} × ${fmtQty(r.q)} is ${fmtQty(need)}. Build a quantity that uses whole ${c.unit}s.`};
    if (!acctById(c.inv || invDefaults().inv)) return {err:`${c.code} has no inventory account.`};
    rows.push({c, need, have:h, short:need > h + 1e-9});
  }
  if (!acctById(x.inv || invDefaults().inv)) return {err:`${x.code} has no inventory account.`};
  return {x, q, rows};
}
function bldPost(){
  const A = asmState(), B = A.build, P = bldPlan(B);
  if (P.err){ A.msg = P.err; render(); return; }
  if (isLocked(B.date)){ A.msg = lockErr(B.date); render(); return; }
  const short = P.rows.filter(r => r.short);
  if (short.length && !B.negOk){ A.msg = `Not enough stock at ${dimLabel(locById(B.loc))}: ${short.slice(0, 3).map(r => `${r.c.code} has ${fmtQty(r.have)}, this needs ${fmtQty(r.need)}`).join("; ")}. Tick Allow negative stock to build anyway.`; render(); return; }
  const ag = "g" + uid(), X = P.x.bomX && P.x.bomX.amt ? Math.round(P.x.bomX.amt * P.q) : 0;
  const lines = P.rows.map(r => ({a:r.c.inv || invDefaults().inv, d:0, c:0, loc:B.loc, dept:B.dept, item:r.c.id, qty:-r.need, auto:"out", ag, m:`Used to build ${P.x.code}`}));
  lines.push({a:P.x.inv || invDefaults().inv, d:0, c:0, loc:B.loc, dept:B.dept, item:P.x.id, qty:P.q, auto:"bin", ag, m:`Built from ${plural(P.rows.length, "component", "components")}`, ...(X ? {bx:X} : {})});
  if (X){ const xa = acctById(P.x.bomX.a) ? P.x.bomX.a : asmXAcct().id; lines.push({a:xa, d:0, c:X, loc:B.loc, dept:B.dept, m:`Labour and overhead, ${P.x.code}`}); }
  const no = nextBldNo(), e = {id:uid(), no:nextJeNo(), date:B.date, memo:`Build ${no}: ${fmtQty(P.q)} × ${P.x.code} ${P.x.name}`, bld:{no, item:P.x.id, q:P.q}, lines};
  books.entries.push(e); sortEntries(books.entries);
  persist();
  const posted = books.entries.find(x => x.id === e.id), fin = posted && posted.lines.find(l => l.auto === "bin");
  A.build = null; A.msg = "";
  A.done = posted ? `Posted ${no} as ${e.no}: built ${fmtQty(P.q)} × ${P.x.code} at a cost of ${NF.format(fin.d / 100)} (${NF.format(fin.d / P.q / 100)} each).` : "Couldn’t post the build.";
  render();
}

function asmView(){
  const A = asmState(), list = asmItems();
  const head = `${A.msg ? `<p class="msg bad">${esc(A.msg)}</p>` : ""}${A.done ? `<p class="msg ok">${esc(A.done)}</p>` : ""}`;
  return `${head}${A.form ? asmFormHtml(A.form) : ""}${A.build ? bldFormHtml(A.build) : ""}
    <section class="panel">
      <div class="ent-head"><h2>Assemblies <span class="hint">(${list.length})</span></h2>
        <button class="btn" data-act="asm-new">New assembly</button>${list.length ? `<button class="btn primary" data-act="asm-build" data-id="">Build</button>` : ""}</div>
      <p class="hint" style="margin:0 0 8px">An assembly is an item you make from other items, such as a gift set or a kit. List what goes into one, then build them: the components leave stock at their FIFO cost and the finished item comes in at that cost, plus any labour and overhead.</p>
      ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:820px"><thead><tr><th class="l">Assembly</th><th class="l">Components</th><th class="amt">Estimated cost each</th><th class="amt">On hand</th><th class="amt">Can build now</th><th></th></tr></thead><tbody>
        ${list.map(x => { const st = stockByItem(TODAY).get(x.id);
          return `<tr><td class="l"><b>${esc(x.code)}</b> ${esc(x.name)}</td>
          <td class="l">${x.bom.map(r => { const c = itemById(r.item); return `${fmtQty(r.q)} × ${esc(c ? c.code : "deleted item")}`; }).join(", ")}${x.bomX && x.bomX.amt ? `<div class="hint">Plus ${NF.format(x.bomX.amt / 100)} labour and overhead</div>` : ""}</td>
          <td class="amt">${money(asmEstimate(x))}</td><td class="amt">${fmtQty(st ? st.q : 0)}</td><td class="amt">${fmtQty(asmCanBuild(x))}</td>
          <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="asm-build" data-id="${x.id}">Build</button>`, [
            rmItem("asm-edit", x.id, "Edit components"), rmItem("asm-del", x.id, "Stop making this", "", "danger")], `More actions for ${x.code}`)}</td></tr>`; }).join("")}
      </tbody></table></div>` : emptyState("No assemblies yet", "Choose New assembly, pick the finished item, and list the items that go into one.", `<button class="btn primary" data-act="asm-new">New assembly</button>`)}
    </section>
    ${asmBuildsHtml()}`;
}
function asmFormHtml(F){
  const fin = itemFromText(F.t);
  const rows = F.rows.map((r, i) => { const c = itemFromText(r.t), q = parseQty(r.q), uc = c ? asmUnitCost(c.id) : 0;
    return `<tr data-ai="${i}"><td style="min-width:20em"><input list="item-dl" data-asr="t" value="${esc(r.t)}" placeholder="SKU, name or barcode" style="width:100%" aria-label="Component ${i + 1}">${r.t && !c ? `<div class="prob">No item with that SKU</div>` : ""}</td>
      <td class="amt"><input class="amt" data-asr="q" value="${esc(r.q)}" inputmode="decimal" placeholder="0" style="width:6em" aria-label="Quantity of component ${i + 1} in one unit"></td>
      <td>${c ? esc(c.unit || "") : ""}</td><td class="amt">${c && q > 0 ? money(Math.round(q * uc)) : ""}</td>
      <td><button class="x" data-act="asm-rmrow" data-i="${i}" aria-label="Remove component ${i + 1}">×</button></td></tr>`; }).join("");
  const xOpts = postable().filter(a => CATS[a.cat].t === "expense").map(a => `<option value="${a.id}" ${a.id === F.xa ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("");
  return `<section class="panel" id="asm-form">${itemList()}
    <h2>${F.id ? `Components of ${esc(fin ? fin.code : "")}` : "New assembly"}</h2>
    <div class="fields hdr">
      <label class="wide"><span class="lbl">Finished item${REQ}</span><input list="item-dl" data-asm="t" value="${esc(F.t)}" placeholder="The item this makes" ${F.id ? "disabled" : ""}>${F.t && !fin ? `<div class="prob">No item with that SKU</div>` : ""}</label>
      <label><span class="lbl">Labour and overhead per unit</span><input class="amt" data-asm="x" value="${esc(F.x)}" inputmode="decimal" placeholder="0.00"></label>
      <label><span class="lbl">Credited to</span><select data-asm="xa"><option value="">Assembly labour and overhead applied</option>${xOpts}</select></label>
    </div>
    <p class="hint" style="margin:0 0 8px">Quantities are for one ${esc(fin && fin.unit ? fin.unit : "unit")} of the finished item. Labour and overhead is optional: it’s added to the finished item’s cost and credited to an expense account, so the cost you already booked there moves into stock.</p>
    <div class="st-wrap"><table class="lines" style="min-width:640px"><thead><tr><th>Component${REQ}</th><th class="amt">Quantity per unit${REQ}</th><th>Unit</th><th class="amt">Estimated cost</th><th></th></tr></thead><tbody>${rows}</tbody>
      <tfoot><tr><td colspan="5"><button class="btn" data-act="asm-addrow">Add component</button></td></tr></tfoot></table></div>
    <div class="form-foot"><button class="btn" data-act="asm-cancel">Cancel</button><button class="btn primary" data-act="asm-save">Save components</button></div>
  </section>`;
}
function bldFormHtml(B){
  const P = bldPlan(B), x = itemById(B.asm);
  const opts = asmItems().map(a => `<option value="${a.id}" ${a.id === B.asm ? "selected" : ""}>${esc(itemLabel(a))}</option>`).join("");
  const locOpts = [...books.locations].sort(byCodeStr).map(l => `<option value="${l.id}" ${l.id === B.loc ? "selected" : ""}>${esc(dimLabel(l))}</option>`).join("");
  const est = P.rows ? Math.round(P.rows.reduce((t, r) => t + r.need * asmUnitCost(r.c.id, B.loc, B.date), 0) + (x.bomX && x.bomX.amt ? x.bomX.amt * P.q : 0)) : 0;
  return `<section class="panel" id="bld-form">
    <h2>Build ${x ? esc(x.code) : "an assembly"}</h2>
    <div class="fields hdr">
      <label class="wide"><span class="lbl">Assembly${REQ}</span><select data-bld="asm">${opts}</select></label>
      <label><span class="lbl">Quantity${REQ}</span><input class="amt" data-bld="q" value="${esc(B.q)}" inputmode="decimal"></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-bld="date"`, B.date)}</label>
      <label><span class="lbl">Location${REQ}</span><select data-bld="loc"><option value="">Choose location</option>${locOpts}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-bld="dept">${dimOptions(books.departments, B.dept, "department")}</select></label>
    </div>
    ${P.rows ? `<div class="st-wrap"><table class="aging" style="min-width:620px"><thead><tr><th class="l">Component</th><th class="amt">Needed</th><th class="amt">On hand</th><th class="amt">Estimated cost</th><th></th></tr></thead><tbody>
      ${P.rows.map(r => `<tr><td class="l"><b>${esc(r.c.code)}</b> ${esc(r.c.name)}</td><td class="amt">${fmtQty(r.need)}</td><td class="amt">${fmtQty(r.have)}</td><td class="amt">${money(Math.round(r.need * asmUnitCost(r.c.id, B.loc, B.date)))}</td><td>${r.short ? stPill(`Short ${fmtQty(r.need - r.have)}`, "bad") : stPill("Enough", "ok")}</td></tr>`).join("")}
      ${x.bomX && x.bomX.amt ? `<tr><td class="l">Labour and overhead</td><td></td><td></td><td class="amt">${money(Math.round(x.bomX.amt * P.q))}</td><td></td></tr>` : ""}
      </tbody><tfoot><tr><td class="l"><b>Estimated total</b> <span class="hint">${P.q ? `${NF.format(est / P.q / 100)} each` : ""}</span></td><td></td><td></td><td class="amt"><b>${money(est)}</b></td><td></td></tr></tfoot></table></div>
      <p class="hint" style="margin:8px 0 0">The estimate uses the average cost on hand. The build posts at FIFO cost: the oldest stock of each component is used first.</p>` : `<p class="msg bad" style="margin:0">${esc(P.err)}</p>`}
    ${P.rows && P.rows.some(r => r.short) ? `<label class="inline" style="margin-top:10px"><input type="checkbox" data-bld="negOk" ${B.negOk ? "checked" : ""}> Allow negative stock</label>` : ""}
    <div class="form-foot"><button class="btn" data-act="asm-cancel">Cancel</button><button class="btn primary" data-act="bld-post" ${P.err ? "disabled" : ""}>Post build</button></div>
  </section>`;
}
function asmBuildsHtml(){
  const list = asmBuilds().slice(-30).reverse(); if (!list.length) return "";
  return `<section class="panel"><h2>Recent builds</h2><div class="st-wrap"><table class="aging" style="min-width:760px"><thead><tr><th>Date</th><th class="l">Build</th><th class="l">Assembly</th><th class="amt">Quantity</th><th class="l">Location</th><th class="amt">Cost</th><th class="amt">Each</th><th></th></tr></thead><tbody>
    ${list.map(e => { const x = itemById(e.bld.item), fin = e.lines.find(l => l.auto === "bin"), v = fin ? fin.d - fin.c : 0;
      return `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.bld.no)}</button> <span class="hint">${esc(e.no)}</span></td><td class="l">${esc(x ? itemLabel(x) : "Deleted item")}</td>
        <td class="amt">${fmtQty(e.bld.q)}</td><td class="l">${esc(dimLabel(locById(fin && fin.loc)))}</td><td class="amt">${money(v)}</td><td class="amt">${money(Math.round(v / (e.bld.q || 1)))}</td>
        <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="edit" data-id="${e.id}">Open</button>`, [rmItem("del", e.id, "Delete", "", "danger")], `More actions for ${e.bld.no}`)}</td></tr>`; }).join("")}
  </tbody></table></div></section>`;
}
function asmAction(act, b){
  const A = asmState();
  if (act === "asm-new"){ asmEdit(""); render(); foFocus("#asm-form"); }
  else if (act === "asm-edit"){ asmEdit(b.dataset.id); render(); foFocus("#asm-form"); }
  else if (act === "asm-cancel"){ A.form = null; A.build = null; A.msg = ""; render(); }
  else if (act === "asm-save") asmSave();
  else if (act === "asm-addrow"){ A.form.rows.push({t:"", q:""}); render(); }
  else if (act === "asm-rmrow"){ A.form.rows.splice(+b.dataset.i, 1); if (!A.form.rows.length) A.form.rows.push({t:"", q:""}); render(); }
  else if (act === "asm-build"){ asmBuildOpen(b.dataset.id); render(); foFocus("#bld-form"); }
  else if (act === "bld-post") bldPost();
}
function asmInput(t){
  const A = asmState();
  if (t.dataset.asm && A.form){ A.form[t.dataset.asm] = t.value; if (t.dataset.asm === "t"){ const it = itemFromText(t.value); if (it) A.form.t = itemLabel(it); } render(); return; }
  if (t.dataset.asr && A.form){
    const tr = t.closest("tr[data-ai]"), r = tr && A.form.rows[+tr.dataset.ai]; if (!r) return;
    r[t.dataset.asr] = t.value;
    if (t.dataset.asr === "t"){ const it = itemFromText(t.value); if (it){ r.t = itemLabel(it); if (A.form.rows[A.form.rows.length - 1] === r) A.form.rows.push({t:"", q:""}); } }
    render(); return;
  }
  if (t.dataset.bld && A.build){ A.build[t.dataset.bld] = t.dataset.bld === "negOk" ? t.checked : t.value; A.msg = ""; render(); }
}
