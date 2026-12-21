"use strict";
/* ---------- Choosing a report's columns ---------- */
/* Works on the table a report has drawn, so every report has it: render() calls rcolApply(main, v), which adds the chosen
   columns at the end of each row and takes out the hidden ones, shrinking cells that span several. The choice for a report is
   {t<n>: {hide:[column names], add:[…], order:[column names]}} for the nth table on the page (rcolTables). Added columns are one of
     {k:"per", v:"prev"|"ly"|"ytd"|"fye"|"bud"}  a statement column with its own dates (rcolStCols, called by startReport)
     {k:"f", v:"entry.po"|"item.cat"|"acct.cat"|…} a detail of the entry, item or account the row is about (RCOL_F)
     {k:"c", v:"diff"|"chg"|"of"|"share", a, b}   worked out from other columns, by name
   It's remembered in this browser per company and report (localStorage ledger-cols:<lsKey>); a custom report keeps its own in
   st.cols (svCapture), held in ui.colsSv while it's open. The statements' downloads read the page, so they follow; the other
   reports' downloads are taken from the page too once columns have been changed (rcolDownload). */
const RCOL_NOT = ["reports", "saved-reports", "report-schedules", "custom-report"];
const rcolCan = v => (isReport(v) && !RCOL_NOT.includes(v)) || ((v === "receivables" || v === "payables") && !(ui.subView || {})[v === "receivables" ? "ar" : "ap"]);
const rcolKey = () => `ledger-cols:${lsKey}`;
function rcolStore(){ try { const o = JSON.parse(localStorage.getItem(rcolKey()) || "{}"); return o && typeof o === "object" ? o : {}; } catch(e){ return {}; } }
// The custom report that is open, when it is one of this report’s.
const rcolSv = v => !!ui.svCur && svList().some(s => s.id === ui.svCur && s.view === v);
const rcolGet = v => (rcolSv(v) ? ui.colsSv : (ui.colsMem ||= {})[lsKey + v] ||= rcolStore()[v]) || {};
function rcolPut(v, spec){
  for (const k of Object.keys(spec)) if (!spec[k].hide.length && !spec[k].add.length && !(spec[k].order || []).length) delete spec[k];
  if (rcolSv(v)){ ui.colsSv = spec; return; }
  (ui.colsMem ||= {})[lsKey + v] = spec;
  const all = rcolStore(); if (Object.keys(spec).length) all[v] = spec; else delete all[v];
  try { localStorage.setItem(rcolKey(), JSON.stringify(all)); } catch(e){}
}
const rcolOf = (spec, t) => ({hide:[], add:[], order:[], ...(spec[t] || {})});
const rcolChanged = v => Object.keys(rcolGet(v)).length > 0;

/* Statement columns with dates of their own */
const RCOL_PER = {prev:"Previous period", ly:"Same period last year", ytd:"Fiscal year to date", fye:"End of last fiscal year", bud:"Budget"};
const rcolPers = v => v === "profit-and-loss" ? ["prev", "ly", "ytd", ...(ui.cmp !== "bud" && budForReport() ? ["bud"] : [])] : v === "cash-flow" ? ["prev", "ly", "ytd"] : v === "balance-sheet" ? ["prev", "ly", "fye"] : [];
function rcolStCols(asOf){
  const can = rcolPers(ui.view), want = rcolOf(rcolGet(ui.view), "t0").add.filter(a => a.k === "per" && can.includes(a.v)).map(a => a.v);
  if (!want.length || ui.from > ui.to) return [];
  const base = asOf ? {from:monthAt(ui.to).m.start, to:ui.to} : {from:ui.from, to:ui.to}, fy = fiscalYearOf(ui.to);
  return want.map(k => {
    if (k === "bud") return {label:RCOL_PER.bud, bud:cols0Bud(budForReport())};
    const n = k === "prev" ? -monthSpan(base) : -12, r = k === "ytd" ? {from:fy.start, to:ui.to} : k === "fye" ? {from:EARLY, to:addDays(fy.start, -1)} : {from:shiftDate(base.from, n), to:shiftDate(base.to, n)};
    return {...r, label:asOf && k === "ly" ? "Same date last year" : asOf && k === "prev" ? "End of previous period" : RCOL_PER[k], period:true};
  });
}

/* Details of what a row is about */
const rcolDocLine = e => e.lines.find(l => l.p) || {};
const RCOL_F = {
  "entry.memo":["Description", e => e.memo], "entry.doc":["Document no.", e => (docOf(e) || {}).no], "entry.name":["Customer or vendor", e => (partyById(rcolDocLine(e).p) || {}).name],
  "entry.po":["PO number", e => e.po], "entry.ship":["Ship to", e => shipDocSide(e) ? shipOfDoc(e) : ""], "entry.due":["Due date", e => e.inv && e.inv.due ? fmtDate(e.inv.due) : ""], "entry.prj":["Project", e => e.prj && prjById(e.prj) ? prjLabel(prjById(e.prj)) : ""],
  "entry.no":["Entry no.", e => e.no], "entry.total":["Entry total", e => money(entryAmt(e), false), true],
  "item.name":["Item name", x => x.name], "item.desc":["Item description", x => x.desc], "item.cat":["Category", x => x.cat], "item.coll":["Collection", x => x.coll], "item.lic":["Licensor", x => x.lic === "lic" ? x.licensor : ""], "item.bar":["Barcode", x => x.barcode],
  "item.unit":["Unit", x => x.unit], "item.ws":["Wholesale price", x => x.wholesale ? money(x.wholesale) : "", true], "item.msrp":["MSRP", x => x.price ? money(x.price) : "", true], "item.cm":["Cost method", x => cmText(x)], "item.reorder":["Reorder at", x => x.reorder != null ? fmtQty(x.reorder) : "", true],
  "item.now":["On hand today", (x, C) => { const s = (C.stock ||= stockByItem(TODAY)).get(x.id); return s ? fmtQty(s.q) : "0"; }, true],
  "acct.cat":["Account category", a => CATS[a.cat].label], "acct.head":["Header account", a => a.parent && acctById(a.parent) ? acctLabel(acctById(a.parent)) : ""],
};
function rcolFields(kinds){
  const out = Object.entries(RCOL_F).filter(([k]) => kinds.has(k.split(".")[0])).map(([k, [n]]) => [k, n]);
  if (kinds.has("entry")) for (const f of cfList("doc")) out.push([`entry.cf:${f.id}`, f.name]);
  if (kinds.has("item")) for (const f of cfList("item")) out.push([`item.cf:${f.id}`, f.name]);
  return out;
}
const rcolFieldName = k => { const m = /\.cf:(.+)$/.exec(k), f = m && (books.customFields || []).find(x => x.id === m[1]); return m ? (f ? f.name : "") : (RCOL_F[k] || [""])[0]; };
function rcolFieldVal(k, o, C){
  if (!o) return ""; const m = /\.cf:(.+)$/.exec(k); if (m) return esc(cfVal(o, {id:m[1]}));
  const F = RCOL_F[k]; if (!F) return ""; const v = F[1](o, C); return F[2] ? v : esc(v || "");
}
// The entry, item and account a row is about. An item heading covers the rows under it.
function rcolRow(tr, C){
  const id = s => { const b = tr.querySelector(s); return b ? b.dataset.id : ""; };
  const it = itemById(id('[data-act="item-open"]')); if (it) C.item = it;
  const eid = id('[data-act="edit"],[data-act="doc-view"],[data-act="doc-edit"]'); let acct = null;
  if (C.st && tr.classList.contains("line")){ const m = /^(\d+) /.exec(tr.cells[0].textContent.trim()); acct = m && (C.codes ||= new Map(postable().map(a => [a.code, a]))).get(m[1]); }
  return {entry:eid ? (C.ents ||= new Map(books.entries.map(e => [e.id, e]))).get(eid) : null, item:C.item || null, acct};
}

/* Reading a table: its columns, and the cell of each row in a column */
const rcolTx = n => n.textContent.replace(/\s+/g, " ").trim();
const rcolSt = t => t.classList.contains("st");
const rcolHead = t => rcolSt(t) ? [...t.rows].find(r => r.classList.contains("colhead")) : t.tHead && t.tHead.rows[t.tHead.rows.length - 1];
function rcolTables(main){ return [...main.querySelectorAll("table")].filter(t => { const h = !t.closest("#col-panel,dialog") && !t.parentElement.closest("table") && rcolHead(t); return h && h.cells.length > (rcolSt(t) ? 1 : 2); }); }
function rcolCols(t){
  const h = rcolHead(t), up = h.previousElementSibling, grp = [], seen = new Map(), out = [];
  if (up && (up.classList.contains("colgroup") || up.parentElement === t.tHead)) for (const c of up.cells) for (let i = 0; i < c.colSpan; i++) grp.push(rcolTx(c));
  for (const c of h.cells) for (let i = 0; i < c.colSpan; i++){
    const n = rcolTx(c), base = n ? (grp[out.length] ? grp[out.length] + " " : "") + n : "", k = (seen.get(base) || 0) + 1; seen.set(base, k);
    out.push({key:base && k > 1 ? `${base} (${k})` : base, amt:c.classList.contains("amt")});
  }
  return out;
}
const rcolCell = (tr, i) => { let at = 0; for (const c of tr.cells){ if (at === i) return c.colSpan === 1 ? c : null; at += c.colSpan; if (at > i) return null; } return null; };
// A cell as a number: {v, pct}, or null. A dash is zero.
function rcolNum(c){
  if (!c) return null; const s = rcolTx(c); if (s === "–") return {v:0, dash:true};
  const v = s && stValue(s); return v && typeof v === "object" ? {v:v.v, pct:v.z === "0.0%", money:/\.\d\d\)?$/.test(s)} : null;
}
const RCOL_C = {share:"% of total", diff:"Difference between two columns", chg:"% change between two columns", of:"One column as a % of another"};
const rcolCalcName = (a, v) => a.v === "share" ? `${a.a}, % of ${v === "profit-and-loss" ? "revenue" : v === "balance-sheet" ? "total assets" : "total"}` : a.v === "diff" ? `${a.a} less ${a.b}` : a.v === "chg" ? `% change, ${a.a} vs ${a.b}` : `${a.a} as % of ${a.b}`;
const rcolAddName = (a, v) => a.k === "f" ? rcolFieldName(a.v) : a.k === "c" ? rcolCalcName(a, v) : v === "balance-sheet" ? ({prev:"End of previous period", ly:"Same date last year"})[a.v] || RCOL_PER[a.v] : RCOL_PER[a.v];
const rcolP = p => { const t = `${Math.abs(p) >= 1000 ? Math.round(p).toLocaleString() : p.toFixed(1)}%`; return p < 0 ? `<span class="neg">${t}</span>` : t; };
function rcolCalc(a, tr, ix, total){
  const A = rcolNum(rcolCell(tr, ix.get(a.a))); if (a.v === "share") return A && total ? rcolP(A.v / total * 100) : "";
  const B = rcolNum(rcolCell(tr, ix.get(a.b))); if (!A && !B) return "";
  const x = A ? A.v : 0, y = B ? B.v : 0;
  if (a.v === "diff"){ const d = x - y; return (A && A.pct) || (B && B.pct) ? rcolP(d * 100) : (A && (A.money || A.dash)) || (B && (B.money || B.dash)) ? money(Math.round(d * 100)) : fmtQty(d); }
  return !y ? (x ? "n/a" : "–") : rcolP((a.v === "chg" ? (x - y) / Math.abs(y) : x / y) * 100);
}
// The columns in the order wanted, as a list of where each one is now. Columns the order doesn't name follow the one before them.
function rcolOrder(keys, fixed, want){
  const free = keys.map((k, i) => i).filter(i => !fixed[i]); if (!want || !want.length) return keys.map((k, i) => i);
  const out = [...new Set(want)].map(k => free.find(i => keys[i] === k)).filter(i => i !== undefined);
  free.forEach((i, n) => { if (!out.includes(i)) out.splice(n ? out.indexOf(free[n - 1]) + 1 : 0, 0, i); });
  return keys.map((k, i) => fixed[i] ? i : out.shift());
}
// Puts each row's cells in that order. A cell across several columns that end up apart is split: its text stays with the first
// part, except in a row of group headings, where every part keeps the name.
function rcolMove(rows, order, heading){
  for (const tr of rows){
    const at = []; for (const c of tr.cells) for (let i = 0; i < c.colSpan; i++) at.push(c);
    if (at.length !== order.length || new Set(at).size === 1) continue;
    const used = new Set(), out = []; let prev = null;
    for (const i of order){
      const c = at[i]; if (c === prev){ out[out.length - 1].colSpan++; continue; }
      let n = c; if (used.has(c)){ n = c.cloneNode(heading(tr)); n.removeAttribute("id"); } used.add(c); n.colSpan = 1; out.push(n); prev = c;
    }
    tr.replaceChildren(...out);
  }
}
function rcolApply(main, v){
  const spec = rcolGet(v), info = [];
  rcolTables(main).forEach((t, n) => {
    const S = rcolOf(spec, "t" + n), st = rcolSt(t), head = rcolHead(t), cols = rcolCols(t), rows = [...t.rows], body = rows.filter(r => r.parentElement !== t.tHead && r !== head && !r.classList.contains("colgroup"));
    const ix = new Map(cols.map((c, i) => [c.key, i])), C = {st}, kinds = new Set();
    if (st && !["cash-flow"].includes(v)) kinds.add("acct");
    if (t.querySelector('[data-act="item-open"]')) kinds.add("item"); if (t.querySelector('[data-act="edit"],[data-act="doc-view"],[data-act="doc-edit"]')) kinds.add("entry");
    const isNum = i => cols[i].amt || body.slice(0, 60).some(r => { const x = i && rcolNum(rcolCell(r, i)); return x && !x.dash; });
    const sec = t.closest("section, .panel, article"), h = sec && sec.querySelector("h2, h3");
    info.push({n, title:h ? rcolTx(h) : VIEWS[v], cols:cols.map(c => c.key), first:st, nums:cols.map((c, i) => i && c.key && isNum(i) ? c.key : "").filter(Boolean), fields:rcolFields(kinds).filter(([, name]) => !ix.has(name) && !S.add.some(a => a.k === "f" && rcolFieldName(a.v) === name))});
    const add = S.add.filter(a => a.k === "f" ? kinds.has(a.v.split(".")[0]) && rcolFieldName(a.v) : a.k === "c" && ix.has(a.a) && (a.v === "share" || ix.has(a.b)));
    if (add.length){
      const totals = add.map(a => { if (a.k !== "c" || a.v !== "share") return 0;
        const by = st && v === "profit-and-loss" ? "Total revenue" : st && v === "balance-sheet" ? "Total assets" : "", r = by ? body.find(x => rcolTx(x.cells[0]).startsWith(by)) : [...body].reverse().find(x => /\b(tot|total)\b/.test(x.className));
        const x = r && rcolNum(rcolCell(r, ix.get(a.a))); return x ? x.v : 0; });
      for (const tr of rows){
        const top = tr === head, other = !body.includes(tr) && !top;
        if (!top && tr.cells.length === 1 && tr.cells[0].colSpan >= cols.length){ tr.cells[0].colSpan += add.length; if (!other) rcolRow(tr, C); continue; }
        const R = top || other ? null : rcolRow(tr, C), tot = /\b(tot|total|sub|cb|ob|key|invl-open)\b/.test(tr.className);
        add.forEach((a, j) => {
          const num = a.k === "c" || (RCOL_F[a.v] || [])[2], c = document.createElement(top && !st ? "th" : "td"); c.className = num || st ? "amt" : "l"; c.dataset.added = "1";
          if (top) c.textContent = rcolAddName(a, v); else if (!other) c.innerHTML = a.k === "c" ? rcolCalc(a, tr, ix, totals[j]) : tot ? "" : rcolFieldVal(a.v, R[a.v.split(".")[0]], C);
          tr.appendChild(c);
        });
      }
    }
    // The order: every column by name, the hidden ones too, so one put back returns to its place. A statement's first column
    // stays first and unnamed columns (tick boxes, buttons) stay where they are.
    const keys = [...cols.map(c => c.key), ...add.map(a => rcolAddName(a, v))], fixed = keys.map((k, i) => !k || (st && i === 0)), order = rcolOrder(keys, fixed, S.order);
    if (order.some((o, i) => o !== i)) rcolMove(rows, order, tr => !body.includes(tr) && tr !== head);
    Object.assign(info[info.length - 1], {order:order.filter(i => !fixed[i]).map(i => keys[i])});
    const gone = new Set(S.hide.map(k => order.findIndex(i => i < cols.length && keys[i] === k)).filter(i => i >= 0 && !(st && i === 0)));
    if (gone.size && gone.size < keys.length) for (const tr of rows){
      let at = 0;
      for (const c of [...tr.cells]){ const w = c.colSpan; let cut = 0; for (let i = at; i < at + w; i++) if (gone.has(i)) cut++; at += w; if (cut === w) c.remove(); else if (cut) c.colSpan = w - cut; }
    }
    if (st && (add.length || gone.size)){ const k = rcolCols(t).length - 1; t.style.setProperty("--cols", k); t.classList.toggle("multi", k > 1); const a = t.closest(".sheet"); if (a) a.classList.toggle("wide", k > 1); }
    else if (gone.size && !add.length) t.style.minWidth = "0";
  });
  ui.colInfo = {v, info};
  if (ui.colOpen !== v) return;
  const ph = main.querySelector(".page-head"), html = rcolPanel(v, info); if (ph) ph.insertAdjacentHTML("afterend", html); else main.insertAdjacentHTML("afterbegin", html);
}

/* The panel */
function rcolPanel(v, info){
  const spec = rcolGet(v), pers = rcolPers(v), F = ui.colAdd || (ui.colAdd = {});
  const o = (val, label, sel) => `<option value="${esc(val)}" ${val === sel ? "selected" : ""}>${esc(label)}</option>`;
  const one = I => {
    const S = rcolOf(spec, "t" + I.n), f = F[I.n] || {}, per = I.n === 0 ? pers.filter(p => !S.add.some(a => a.k === "per" && a.v === p)) : [], what = f.what || "", calc = what.startsWith("c:") ? what.slice(2) : "";
    const pick = (k, lab) => `<label>${lab}<select data-col-add="${k}" data-t="${I.n}"><option value="">Choose a column</option>${I.nums.map(x => o(x, x, f[k])).join("")}</select></label>`;
    return `<div class="stack" style="gap:10px">${info.length > 1 ? `<h3 style="margin:0">${esc(I.title)}</h3>` : ""}
      <ul class="col-list" data-t="${I.n}">${I.order.map((k, i, all) => { const j = S.add.findIndex(a => rcolAddName(a, v) === k), mv = (d, sign, word) => `<button data-act="col-mv" data-t="${I.n}" data-k="${esc(k)}" data-d="${d}" ${all[i + d] === undefined ? "disabled" : ""} aria-label="Move ${esc(k)} ${word}" title="Move ${word}">${sign}</button>`;
        return `<li draggable="true" data-t="${I.n}" data-k="${esc(k)}">${mv(-1, "‹", "left")}${j < 0 ? `<label><input type="checkbox" data-col-t="${I.n}" value="${esc(k)}" ${S.hide.includes(k) ? "" : "checked"}> ${esc(k)}</label>` : `<span>${esc(k)}</span><button class="x" data-act="col-rm" data-t="${I.n}" data-i="${j}" aria-label="Remove the column ${esc(k)}" title="Remove this column">×</button>`}${mv(1, "›", "right")}</li>`; }).join("")}
        ${S.add.map((a, i) => I.order.includes(rcolAddName(a, v)) ? "" : `<li><span class="hint">${esc(rcolAddName(a, v) || "Deleted field")} (not in this view)</span><button class="x" data-act="col-rm" data-t="${I.n}" data-i="${i}" aria-label="Remove this column" title="Remove this column">×</button></li>`).join("")}</ul>
      ${per.length || I.fields.length || I.nums.length ? `<div class="row" style="align-items:end"><label>Add a column<select data-col-add="what" data-t="${I.n}"><option value="">Choose what to add</option>
        ${per.length ? `<optgroup label="Other dates">${per.map(p => o("per:" + p, rcolAddName({k:"per", v:p}, v), what)).join("")}</optgroup>` : ""}
        ${I.fields.length ? `<optgroup label="Details">${I.fields.map(([k, n]) => o("f:" + k, n, what)).join("")}</optgroup>` : ""}
        ${I.nums.length ? `<optgroup label="Worked out from other columns">${Object.entries(RCOL_C).filter(([k]) => k === "share" ? v !== "cash-flow" : I.nums.length > 1).map(([k, n]) => o("c:" + k, k === "share" ? n.replace("total", v === "profit-and-loss" ? "revenue" : v === "balance-sheet" ? "total assets" : "total") : n, what)).join("")}</optgroup>` : ""}</select></label>
        ${calc ? pick("a", calc === "share" ? "Of" : "Column") + (calc === "share" ? "" : pick("b", {diff:"Less", chg:"Compared with", of:"As a % of"}[calc])) : ""}
        <button class="btn" data-act="col-add" data-t="${I.n}">Add</button></div>` : ""}
      ${f.msg ? `<p class="msg bad" style="margin:0">${esc(f.msg)}</p>` : ""}</div>`;
  };
  return `<section class="panel stack" id="col-panel"><div class="ent-head"><h2>Columns</h2><div class="row">${rcolChanged(v) ? `<button class="btn" data-act="col-reset">Back to the usual columns</button>` : ""}<button class="btn primary" data-act="col-open">Done</button></div></div>
    <p class="hint" style="margin:0">Untick a column to remove it. Drag a column, or use its arrows, to move it. ${rcolSv(v) ? "Choose Update above the report to keep these columns in this custom report." : `This browser remembers your columns for this report.${svCan(v) ? " Save as custom report keeps a version of its own." : ""}`}</p>
    ${info.length ? info.map(one).join("<hr>") : `<p class="hint" style="margin:0">There’s no table to change yet. Choose dates or filters with something in them.</p>`}</section>`;
}
const rcolEdit = (t, fn) => { const v = ui.view, spec = JSON.parse(JSON.stringify(rcolGet(v))), S = spec[t] = rcolOf(spec, t); fn(S); rcolPut(v, spec); render(); };
X.act["col-open"] = () => { ui.colOpen = ui.colOpen === ui.view ? "" : ui.view; ui.colAdd = {}; render(); const p = $("#col-panel"); if (p) p.scrollIntoView({block:"nearest"}); };
X.act["col-reset"] = () => { rcolPut(ui.view, {}); ui.colAdd = {}; render(); };
X.act["col-rm"] = b => rcolEdit("t" + b.dataset.t, S => { S.add.splice(+b.dataset.i, 1); });
// Moves a column one place, or (dropped on another) to that one's place.
function rcolMoveTo(n, key, to){
  const I = ((ui.colInfo || {}).info || [])[+n]; if (!I) return;
  const list = [...I.order], i = list.indexOf(key); if (i < 0 || to < 0 || to >= list.length || to === i) return;
  list.splice(i, 1); list.splice(to, 0, key); rcolEdit("t" + n, S => { S.order = list; });
}
X.act["col-mv"] = b => {
  const {t, k, d} = b.dataset, I = ui.colInfo.info[+t]; rcolMoveTo(t, k, I.order.indexOf(k) + +d);
  const same = [...document.querySelectorAll('#col-panel [data-act="col-mv"]')].filter(x => x.dataset.t === t && x.dataset.k === k), f = same.find(x => x.dataset.d === d && !x.disabled) || same.find(x => !x.disabled); if (f) f.focus({preventScroll:true});
};
let rcolDrag = null;
const rcolLi = e => e.target.closest && e.target.closest(".col-list li[data-k]");
document.addEventListener("dragstart", e => { const li = rcolLi(e); if (!li) return; rcolDrag = {t:li.dataset.t, k:li.dataset.k}; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", li.dataset.k); li.classList.add("drag"); });
document.addEventListener("dragover", e => { const li = rcolDrag && rcolLi(e); document.querySelectorAll(".col-list li.over").forEach(x => { if (x !== li) x.classList.remove("over"); }); if (li && li.dataset.t === rcolDrag.t){ e.preventDefault(); if (li.dataset.k !== rcolDrag.k) li.classList.add("over"); } });
document.addEventListener("drop", e => { const li = rcolDrag && rcolLi(e); if (!li || li.dataset.t !== rcolDrag.t) return; e.preventDefault(); const d = rcolDrag; rcolDrag = null; rcolMoveTo(d.t, d.k, ui.colInfo.info[+d.t].order.indexOf(li.dataset.k)); });
document.addEventListener("dragend", () => { rcolDrag = null; document.querySelectorAll(".col-list li").forEach(x => x.classList.remove("drag", "over")); });
X.act["col-add"] = b => {
  const n = b.dataset.t, F = (ui.colAdd ||= {}), f = F[n] ||= {}, i = (f.what || "").indexOf(":"), k = (f.what || "").slice(0, i), v = (f.what || "").slice(i + 1);
  const bad = m => { f.msg = m; render(); };
  if (!k) return bad("Choose what to add first.");
  if (k === "c" && !f.a) return bad("Choose the column to work from.");
  if (k === "c" && v !== "share" && (!f.b || f.b === f.a)) return bad("Choose a second, different column.");
  const a = k === "c" ? {k, v, a:f.a, ...(v === "share" ? {} : {b:f.b})} : {k, v};
  if (rcolOf(rcolGet(ui.view), "t" + n).add.some(x => JSON.stringify(x) === JSON.stringify(a))) return bad("That column is already there.");
  F[n] = {}; rcolEdit("t" + n, S => { S.add.push(a); });
};
X.change.push(t => {
  if (t.dataset.colAdd){ const f = (ui.colAdd ||= {})[t.dataset.t] ||= {}; f[t.dataset.colAdd] = t.value; f.msg = ""; if (t.dataset.colAdd === "what") render(); return true; }
  if (t.dataset.colT === undefined) return false;
  const n = t.dataset.colT, I = ((ui.colInfo || {}).info || [])[+n]; if (!I) return true;
  if (!t.checked && document.querySelectorAll(`[data-col-t="${n}"]:checked`).length + rcolOf(rcolGet(ui.view), "t" + n).add.length < 1){ t.checked = true; ((ui.colAdd ||= {})[n] ||= {}).msg = "Keep at least one column."; render(); return true; }
  const key = t.value, on = t.checked; if ((ui.colAdd || {})[n]) ui.colAdd[n].msg = "";
  rcolEdit("t" + n, S => { S.hide = S.hide.filter(k => k !== key); if (!on) S.hide.push(key); });
  const back = [...document.querySelectorAll(`[data-col-t="${n}"]`)].find(i => i.value === key); if (back) back.focus({preventScroll:true});
  return true;
});

/* Downloads: once columns have been changed, a report's file is the table on the page, with every row */
function rcolRows(t){
  const day = s => /^\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}$/.test(s) ? parseUserDate(s) || s : s;
  return [...t.rows].map(tr => [...tr.cells].flatMap(c => { const s = rcolTx(c), v = /^0\d/.test(s) ? s : stValue(s); return [v && typeof v === "object" ? (v.z === "0.0%" ? s : v.v) : v == null ? "" : day(v), ...Array(c.colSpan - 1).fill("")]; }));
}
function rcolDownload(kind){
  const v = ui.view, L = ui.invl, was = L && L.shown;
  ui.colAll = true; if (L) L.shown = 1e9;
  let rows = [], name = `${v}-${TODAY}`;
  try {
    render(); const ts = rcolTables($("#main")), I = (ui.colInfo || {}).info || [];
    (v === "cash-forecast" ? ts : ts.slice(0, 1)).forEach((t, i) => { if (i) rows.push([], [I[i] ? I[i].title : ""]); rows.push(...rcolRows(t)); });
  } finally { ui.colAll = false; if (L) L.shown = was; render(); }
  if (kind === "xlsx") return xlsxSave(`${name}.xlsx`, [{name:VIEWS[v].slice(0, 31), rows, widths:(rows[0] || []).map((h, i) => Math.min(40, Math.max(10, ...rows.slice(0, 200).map(r => String(r[i] ?? "").length + 1))))}]);
  return saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
}
{
  const swap = f => (...a) => rcolChanged(ui.view) ? rcolDownload(a[0]) : f(...a);
  glCsv = swap(glCsv); fcCsv = swap(fcCsv); ratCsv = swap(ratCsv); invlDownload = swap(invlDownload); royDownload = swap(royDownload); srDownload = swap(srDownload); ivalDownload = swap(ivalDownload);
  const acts = pageActions; pageActions = v => (acts(v) || "") + (rcolCan(v) ? `<button class="btn" data-act="col-open" aria-expanded="${ui.colOpen === v}">Columns${rcolChanged(v) ? " (changed)" : ""}</button>` : "");
  const cap = svCapture; svCapture = v => { const st = cap(v); delete st.cols; if (rcolChanged(v)) st.cols = JSON.parse(JSON.stringify(rcolGet(v))); return st; };
  const open = svOpen; svOpen = id => { const sv = svList().find(s => s.id === id); if (sv) ui.colsSv = JSON.parse(JSON.stringify((sv.st || {}).cols || {})); return open(id); };
  const save = svSave; svSave = () => { const now = JSON.parse(JSON.stringify(rcolGet(ui.view))), n = ui.svNew; if (n && n.view === ui.view && (n.name || "").trim()) ui.colsSv = now; save(); };
  const say = svDescribe; svDescribe = sv => say(sv) + ((sv.st || {}).cols ? ", own columns" : "");
}
