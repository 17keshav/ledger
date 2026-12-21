"use strict";
/* ---------- Cost methods: FIFO, average and standard cost (Inventory, view "costing") ----------
   Each item is costed by FIFO unless its history x.cmh [{from, cm "fifo"|"avg"|"std", std? cents}] (oldest first) says
   otherwise from a date: cmOn(item, date) gives the method in force. revalueInventory() asks it for every movement out:
   - avg: before stock leaves, every cost layer at that location is set to the layers' average unit cost (a moving average).
   - std: stock is held at the standard cost. A bill line for the item posts at standard (cmBillLines, from saveDraft), and the
     difference from the vendor's price goes to "Purchase price variance" on a line with ppv: true; both lines carry the same
     pvg, so the bill form and preview add it back (cmPvOf) and show what the vendor charged. Count gains and returns without a
     source come in at standard. Choosing standard cost, or a new standard, revalues what's on hand that day (cmRevalLines):
     an entry e.cmr {item, std} that takes the stock out at its value and back in at the new standard, the difference to the
     variance account (the out and adj lines work like a vendor credit's, adj.fix = the new value). Serial numbers and bins
     leave these entries out, since nothing moves.
   A change applies from its date (after the closing date), so closed periods keep the cost they were closed with. */
const CM_NAMES = {fifo:"FIFO", avg:"Average cost", std:"Standard cost"};
function cmOn(itemOrId, date){
  const x = typeof itemOrId === "string" ? itemById(itemOrId) : itemOrId;
  let s = {cm:"fifo", std:0};
  if (!x || !x.cmh || !x.cmh.length) return s;
  for (const h of x.cmh) if (h.from <= (date || TODAY)) s = h;
  return s;
}
// Cost per unit: what the stock on hand is held at, or the standard cost when there is none; null when there is neither.
const itemUnitCost = (x, s) => { const m = cmOn(x, TODAY); return s && s.q ? s.v / s.q : m.cm === "std" && m.std > 0 ? m.std : null; };
// The cost a purchase starts from: the standard cost on that date for an item held at standard, otherwise the cost given
// (its latest bill, or what its stock is held at). Only a starting point: every form lets it be typed over.
const stdCost = (x, date) => { const m = cmOn(x, date || TODAY); return m.cm === "std" && m.std > 0 ? m.std : 0; };
const buyCost = (x, date, other) => stdCost(x, date) || other || 0;
// A cost in the vendor's own currency; 0 (left blank) when there's no exchange rate for it yet.
function buyCostFor(c, pid, date){ const cur = fxCurOf(pid); if (!cur) return c; const r = fxRate(cur, date || TODAY); return r ? Math.round(c / r) : 0; }
const stdCostHint = (x, pid, date) => { const c = x && buyCostFor(stdCost(x, date), pid, date); return c ? `<div class="hint" style="white-space:nowrap">Standard ${NF.format(c / 100)}</div>` : ""; };
const cmVarAcct = () => acctEnsure("Purchase price variance", "exp-cogs");
// How an item is costed today, for its window: "average cost" beside its value, and the method with any change still to come.
const cmLabel = x => ({fifo:"FIFO cost", avg:"average cost", std:"standard cost"})[cmOn(x, TODAY).cm];
function cmText(x){
  const m = cmOn(x, TODAY), next = (x.cmh || []).find(h => h.from > TODAY), t = h => CM_NAMES[h.cm] + (h.cm === "std" ? `, ${NF.format(h.std / 100)}` : "");
  return t(m) + (next ? ` (${t(next)} from ${fmtDate(next.from)})` : "");
}
// The lines a bill's item row posts: at standard cost with a variance line, or as typed.
function cmBillLines(r, it, date, line){
  const s = cmOn(it, date);
  if (s.cm !== "std" || !(s.std > 0)) return [line];
  const at = Math.round(r.iq * s.std), diff = line.d - at, g = "p" + uid(), out = [{...line, d:at, pvg:g}];
  if (diff) out.push({a:cmVarAcct().id, d:diff > 0 ? diff : 0, c:diff < 0 ? -diff : 0, loc:line.loc, dept:line.dept, pvg:g, ppv:true, m:`Price variance, ${it.code}`});
  return out;
}
// The price variance posted with a bill line (debit positive).
const cmPvOf = (e, l) => l.pvg ? e.lines.filter(k => k.ppv && k.pvg === l.pvg).reduce((t, k) => t + k.d - k.c, 0) : 0;
// Lines that revalue an item's stock on hand at each location to a new standard cost.
function cmRevalLines(x, std, date){
  const lines = [], inv = x.inv || invDefaults().inv, dept = bkDefaultDims().dept;
  for (const s of stockSums(date).values()){
    if (s.item !== x.id || !(s.q > 1e-9)) continue;
    const ag = "g" + uid(), v = Math.round(s.q * std), va = cmVarAcct().id;
    lines.push({a:inv, d:v, c:0, loc:s.loc, dept, item:x.id, qty:s.q, m:`At standard cost, ${x.code}`},
      {a:inv, d:0, c:0, loc:s.loc, dept, item:x.id, qty:-s.q, auto:"out", ag},
      {a:va, d:0, c:0, loc:s.loc, dept, item:x.id, auto:"adj", ag, fix:v});
  }
  return lines;
}
const cmState = () => (ui.x ||= {}).cm || (ui.x.cm = {q:"", ed:null, msg:"", bad:false});
function cmFail(m){ const S = cmState(); S.msg = m; S.bad = true; render(); }
function cmSave(){
  const S = cmState(), f = S.ed, x = f && itemById(f.id); if (!x) return;
  if (!f.date) return cmFail("Choose the date the method starts.");
  if (isLocked(f.date)) return cmFail(`${lockErr(f.date)} Choose a date after the books were closed.`);
  const std = f.cm === "std" ? parseAmt(f.std) : 0;
  if (f.cm === "std" && !(std > 0)) return cmFail("Enter the standard cost per unit, more than zero.");
  const now = cmOn(x, f.date);
  if (now.cm === f.cm && (f.cm !== "std" || now.std === std)) return cmFail(`${x.code} already uses ${CM_NAMES[f.cm].toLowerCase()} on that date.`);
  x.cmh = [...(x.cmh || []).filter(h => h.from !== f.date), {from:f.date, cm:f.cm, ...(f.cm === "std" ? {std} : {})}].sort((a, b) => a.from.localeCompare(b.from));
  let note = "";
  if (f.cm === "std"){
    const lines = cmRevalLines(x, std, f.date);
    if (lines.length){
      const e = {id:uid(), no:nextJeNo(), date:f.date, memo:`Standard cost for ${x.code} set to ${NF.format(std / 100)}`, lines, cmr:{item:x.id, std}};
      books.entries.push(e); sortEntries(books.entries); note = ` Revalued the stock on hand in ${e.no}.`;
    }
  }
  S.ed = null; S.msg = `${x.code} uses ${CM_NAMES[f.cm].toLowerCase()} from ${fmtDate(f.date)}.${note}`; S.bad = false;
  persist(); render();
}
// What choosing this standard cost does to the stock on hand, or "".
function cmRevalNote(f){
  const std = parseAmt(f.std), s = stockByItem().get(f.id) || {q:0, v:0};
  return f.cm === "std" && std > 0 && s.q > 0 ? `The ${fmtQty(s.q)} on hand, now worth ${NF.format(Math.round(s.v) / 100)}, will be revalued to ${NF.format(Math.round(s.q * std) / 100)} on that date, the difference going to Purchase price variance.` : "";
}
// Opens the form for one item, from the Cost methods list, the Items table or the item window.
function cmOpen(id){
  const S = cmState(), x = itemById(id); if (!x) return;
  const m = cmOn(x, TODAY); closeDlg("#ledger");
  S.ed = {id:x.id, cm:m.cm, std:m.std ? centsToInput(m.std) : "", date:TODAY}; S.msg = "";
  if (ui.view === "costing") render(); else go("costing");
  foFocus("#cm-form"); setTimeout(() => { const n = document.querySelector('#cm-form [data-cm="std"]'); if (n){ n.focus({preventScroll:true}); n.select(); } }, 80);
}
function renderCosting(){
  const S = cmState(), q = keyOf(S.q), by = stockByItem();
  const list = items().filter(x => itemMatches(x, q)).sort(byCodeStr);
  let form = "";
  if (S.ed){
    const x = itemById(S.ed.id), f = S.ed;
    form = `<section class="panel stack" id="cm-form"><h2>Cost method for ${esc(x.code)} ${esc(x.name)}</h2>
      <div class="fields hdr" style="margin:0">
        <label><span class="lbl">Method${REQ}</span><select data-cm="cm">${Object.entries(CM_NAMES).map(([k, n]) => `<option value="${k}" ${k === f.cm ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        ${f.cm === "std" ? `<label><span class="lbl">Standard cost per unit${REQ}</span><input data-cm="std" inputmode="decimal" value="${esc(f.std)}"></label>` : ""}
        <label><span class="lbl">From${REQ}</span><input type="date" data-cm="date" value="${esc(f.date)}"></label></div>
      <p class="hint" id="cm-note" style="margin:0">${{fifo:"Stock leaves at the cost of the oldest stock first.", avg:"Stock leaves at the average cost of everything on hand at that location, worked out again each time stock comes in.", std:"Stock is held and sold at the standard cost. Bills post at standard and the difference from the vendor’s price goes to Purchase price variance."}[f.cm]} <span id="cm-reval">${esc(cmRevalNote(f))}</span></p>
      <div class="row"><button class="btn primary" data-act="cm-save">Save</button><button class="btn" data-act="cm-cancel">Cancel</button></div></section>`;
  }
  const rows = list.map(x => { const m = cmOn(x, TODAY), s = by.get(x.id) || {q:0, v:0};
    return `<tr><td class="l"><button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code)}</button></td><td class="l">${esc(x.name)}</td><td class="l">${CM_NAMES[m.cm]}${x.cmh && x.cmh.some(h => h.from > TODAY) ? ` ${stPill("Change dated later", "muted")}` : ""}</td>
      <td class="amt">${m.cm === "std" ? NF.format(m.std / 100) : ""}</td><td class="amt">${fmtQty(s.q)}</td><td class="amt">${NF.format(Math.round(s.v) / 100)}</td><td class="amt">${s.q > 0 ? NF.format(s.v / s.q / 100) : ""}</td>
      <td><button class="btn" data-act="cm-edit" data-id="${x.id}">Change</button></td></tr>`; }).join("");
  const hist = items().filter(x => x.cmh && x.cmh.length).sort(byCodeStr).flatMap(x => x.cmh.map(h => ({x, h}))).sort((a, b) => b.h.from.localeCompare(a.h.from));
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}">${esc(S.msg)}</p>` : ""}${form}
    <section class="panel stack"><h2>Items</h2>
      <p class="hint" style="margin:0">Every item is costed by FIFO until you choose another method from a date. Average cost takes stock out at the average of what’s on hand; standard cost holds stock at a fixed cost per unit and sends price differences to Purchase price variance. Periods before the date keep the cost they had.</p>
      <label style="max-width:320px">Find an item<input type="search" data-cm-q value="${esc(S.q)}" placeholder="SKU or name"></label>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Method today</th><th class="amt">Standard cost</th><th class="amt">On hand</th><th class="amt">Value</th><th class="amt">Unit cost</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState(items().length ? "No items match" : "No items yet", items().length ? "Try another SKU or name." : "Add items under Inventory, Items.", "")}</section>
    ${typeof paTolPanel === "function" ? paTolPanel() : ""}
    ${isdPanel()}
    ${hist.length ? `<section class="panel stack"><h2>Changes</h2><div class="st-wrap"><table class="ledger"><thead><tr><th>From</th><th class="l">SKU</th><th class="l">Method</th><th class="amt">Standard cost</th></tr></thead><tbody>
      ${hist.map(({x, h}) => `<tr><td>${fmtDate(h.from)}</td><td class="l">${esc(x.code)}</td><td class="l">${CM_NAMES[h.cm]}</td><td class="amt">${h.cm === "std" ? NF.format(h.std / 100) : ""}</td></tr>`).join("")}</tbody></table></div></section>` : ""}</div>`;
}
VIEWS["costing"] = "Cost methods";
REPORT_DESC["costing"] = "Choose FIFO, average or standard cost for each item, from a date.";
X.view["costing"] = renderCosting;
X.forms.push(() => { const S = ui.x && ui.x.cm; return S && S.ed ? [["cost method", S.ed]] : []; });
X.act["cm-edit"] = b => cmOpen(b.dataset.id);
X.act["cm-cancel"] = () => { const S = cmState(); S.ed = null; S.msg = ""; render(); };
X.act["cm-save"] = () => cmSave();
X.input.push(t => {
  const S = cmState();
  if (t.hasAttribute("data-cm-q")){ S.q = t.value; render(); const n = document.querySelector("[data-cm-q]"); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } return true; }
  if (t.dataset.cm && S.ed && t.tagName === "INPUT"){ S.ed[t.dataset.cm] = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = cmState();
  if (t.dataset.cm && S.ed){
    S.ed[t.dataset.cm] = t.value;
    // Leaving a box to press Save mustn't redraw the page: the button would be replaced under the pointer and the press lost.
    if (t.tagName === "INPUT"){ const n = $("#cm-reval"); if (n) n.textContent = cmRevalNote(S.ed); } else render();
    return true; }
  return false;
});
