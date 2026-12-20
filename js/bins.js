"use strict";
/* ---------- Bins inside a location (Inventory, view "bins") ----------
   books.bins [{id, loc, code, name}] are shelves or bins at a location. books.binDefs [{item, loc, bin, from}] give an item's
   default bin there from a date (binDef): stock coming in without a bin goes to it, and stock going out without one comes from
   it first, then from the other bins holding the item (by code), then from stock in no bin. books.binMoves
   [{id, date, item, loc, from, to, q, memo}] move stock between bins and post nothing ("" is no bin). A cycle count of one bin
   (books.binCounts [{id, date, loc, bin, lines [{item, exp, cnt}], je}]) posts the differences like a stock count, its lines
   carrying bin, so the next counts start from the right place. binStock() replays it all: Map "item|loc" -> Map bin -> qty.
   Standard cost revaluations (e.cmr) move nothing. */
const bins = () => books.bins || (books.bins = []);
const binById = id => bins().find(b => b.id === id);
const binName = id => { const b = binById(id); return b ? b.code + (b.name ? " " + b.name : "") : "No bin"; };
const binsAt = loc => bins().filter(b => b.loc === loc).sort((a, b) => nameCmp(a.code, b.code));
function binDef(item, loc, date = "9999-12-31"){
  let best = null; for (const d of books.binDefs || []) if (d.item === item && d.loc === loc && d.from <= date && (!best || d.from >= best.from)) best = d;
  return best && binById(best.bin) ? best.bin : "";
}
function binStock(asOf = "9999-12-31"){
  const m = new Map(), at = (item, loc) => { const k = item + "|" + loc; let B = m.get(k); if (!B) m.set(k, B = new Map()); return B; };
  const add = (B, bin, q) => B.set(bin, Math.round(((B.get(bin) || 0) + q) * 10000) / 10000);
  const out = (item, loc, q, date, bin) => {
    const B = at(item, loc);
    if (bin){ add(B, bin, -q); return; }
    const def = binDef(item, loc, date), order = [def, ...binsAt(loc).map(b => b.id).filter(id => id !== def), ""].filter((x, i, a) => a.indexOf(x) === i);
    for (const b of order){ if (q < 1e-9) break; const h = B.get(b) || 0; if (h > 1e-9){ const t = Math.min(h, q); add(B, b, -t); q -= t; } }
    if (q > 1e-9) add(B, def, -q);
  };
  const moves = (books.binMoves || []).filter(x => x.date <= asOf).sort((a, b) => a.date.localeCompare(b.date));
  let i = 0;
  const flush = date => { while (i < moves.length && moves[i].date < date){ const x = moves[i++]; out(x.item, x.loc, x.q, x.date, x.from || ""); add(at(x.item, x.loc), x.to || "", x.q); } };
  for (const e of books.entries){
    if (e.date > asOf) break;
    flush(e.date);
    if (e.cmr) continue;
    for (const l of e.lines){
      if (!l.item || !l.qty || !l.loc) continue;
      if (l.qty > 0) add(at(l.item, l.loc), l.bin || binDef(l.item, l.loc, e.date), l.qty);
      else out(l.item, l.loc, -l.qty, e.date, l.bin || "");
    }
  }
  flush("9999-99-99");
  return m;
}
const binState = () => (ui.x ||= {}).bins || (ui.x.bins = {tab:"stock", loc:"", mv:null, cnt:null, add:null, ed:null, msg:"", bad:false});
function binFail(m){ const S = binState(); S.msg = m; S.bad = true; render(); }
function binOk(m){ const S = binState(); S.msg = m; S.bad = false; persist(); render(); }
const binLoc = () => { const S = binState(); if (!locById(S.loc)) S.loc = bkDefaultDims().loc; return S.loc; };
const binOpts = (loc, sel, none = "No bin") => `<option value="">${none}</option>${binsAt(loc).map(b => `<option value="${b.id}" ${b.id === sel ? "selected" : ""}>${esc(binName(b.id))}</option>`).join("")}`;
const locOpts = sel => [...books.locations].sort(byCodeStr).map(l => `<option value="${l.id}" ${l.id === sel ? "selected" : ""}>${esc(dimLabel(l))}</option>`).join("");
const binLastCount = id => (books.binCounts || []).filter(c => c.bin === id).reduce((t, c) => c.date > t ? c.date : t, "");
function binAddSave(){
  const S = binState(), f = S.add, code = String(f.code).trim();
  if (!locById(f.loc)) return binFail("Choose the location the bin is at.");
  if (!code) return binFail("Enter the bin’s code, such as A-01.");
  if (bins().some(b => b.loc === f.loc && keyOf(b.code) === keyOf(code))) return binFail(`There’s already a bin ${code} at that location.`);
  bins().push({id:"bn" + uid(), loc:f.loc, code, name:String(f.name || "").trim()}); S.add = null; binOk(`Added bin ${code}.`);
}
function binUsed(id){ return (books.binMoves || []).some(x => x.from === id || x.to === id) || (books.binCounts || []).some(c => c.bin === id) || (books.binDefs || []).some(d => d.bin === id) || books.entries.some(e => e.lines.some(l => l.bin === id)); }
function binMoveSave(){
  const S = binState(), f = S.mv, it = itemFromText(f.t), q = parseQty(f.q);
  if (!f.date) return binFail("Choose the date of the move.");
  if (!it) return binFail("Choose the item to move.");
  if (!locById(f.loc)) return binFail("Choose the location.");
  if (!(q > 0)) return binFail("Enter a quantity more than zero.");
  if (qtyProb(it, q)) return binFail(qtyProb(it, q) + ".");
  if ((f.from || "") === (f.to || "")) return binFail("Choose a different bin to move it to.");
  const have = (binStock(f.date).get(it.id + "|" + f.loc) || new Map()).get(f.from || "") || 0;
  if (q > have + 1e-9) return binFail(`${binName(f.from)} has ${fmtQty(have)} of ${it.code} on ${fmtDate(f.date)}. Move no more than that.`);
  (books.binMoves ||= []).push({id:"bm" + uid(), date:f.date, item:it.id, loc:f.loc, from:f.from || "", to:f.to || "", q, ...(String(f.memo || "").trim() ? {memo:String(f.memo).trim()} : {})});
  S.mv = null; binOk(`Moved ${fmtQty(q)} of ${it.code} from ${binName(f.from)} to ${binName(f.to)}.`);
}
// What a bin holds, item by item: [{item, q}].
const binHolds = (loc, bin, date) => [...binStock(date)].filter(([k]) => k.split("|")[1] === loc).map(([k, B]) => ({item:k.split("|")[0], q:B.get(bin) || 0})).filter(r => Math.abs(r.q) > 1e-9);
function binCountSave(){
  const S = binState(), C = S.cnt;
  if (!C.date || !locById(C.loc) || !binById(C.bin) || !deptById(C.dept)) return binFail("Choose the date, location, bin and department.");
  if (isLocked(C.date)) return binFail(lockErr(C.date));
  const exp = new Map(binHolds(C.loc, C.bin, C.date).map(r => [r.item, r.q])), lines = [], rec = [], adj = adjAcct();
  for (const id of new Set([...exp.keys(), ...Object.keys(C.counts)])){
    const it = itemById(id), v = C.counts[id]; if (!it || v === undefined || String(v).trim() === "") continue;
    const n = parseQty(v); if (isNaN(n) || n < 0) return binFail(`Enter ${it.code}’s count as a number, or leave it blank.`);
    if (qtyProb(it, n)) return binFail(`${qtyProb(it, n)}. Fix its count, then post.`);
    const e0 = exp.get(id) || 0, d = Math.round((n - e0) * 10000) / 10000; rec.push({item:id, exp:e0, cnt:n});
    if (!d) continue;
    const ag = "g" + uid(), inv = it.inv || invDefaults().inv;
    lines.push({a:inv, d:0, c:0, loc:C.loc, dept:C.dept, item:id, qty:d, auto:d < 0 ? "out" : "in", ag, bin:C.bin}, {a:adj, d:0, c:0, loc:C.loc, dept:C.dept, item:id, auto:"adj", ag});
  }
  if (!rec.length) return binFail("Type the count for at least one item.");
  let je = null;
  if (lines.length){ je = {id:uid(), no:nextJeNo(), date:C.date, memo:`Cycle count, bin ${binName(C.bin)}, ${dimLabel(locById(C.loc))}`, lines}; books.entries.push(je); sortEntries(books.entries); }
  (books.binCounts ||= []).push({id:"bc" + uid(), date:C.date, loc:C.loc, bin:C.bin, lines:rec, ...(je ? {je:je.id} : {})});
  S.cnt = null; binOk(je ? `Counted bin ${binName(C.bin)}: ${plural(lines.length / 2, "difference", "differences")} posted as ${je.no}.` : `Counted bin ${binName(C.bin)}: no differences.`);
}
function renderBins(){
  const S = binState(), loc = binLoc(), tabs = [["stock", "Stock by bin"], ["move", "Move stock"], ["count", "Cycle count"], ["bins", "Bins"]];
  const head = `<div class="seg sub-tabs" role="group" aria-label="Bins">${tabs.map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="bin-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}">${esc(S.msg)}</p>` : ""}`;
  const locSel = `<label>Location<select data-bin-loc>${locOpts(loc)}</select></label>`;
  let body = "";
  if (S.tab === "bins"){
    const list = bins().slice().sort((a, b) => byCodeStr(locById(a.loc) || {}, locById(b.loc) || {}) || nameCmp(a.code, b.code)), st = binStock();
    const held = id => { let n = 0; for (const B of st.values()) n += Math.max(0, B.get(id) || 0); return n; };
    const f = S.add;
    body = `<section class="panel stack"><div class="ent-head"><h2>Bins</h2>${f ? "" : `<button class="btn primary" data-act="bin-add">New bin</button>`}</div>
      ${f ? `<div class="fields hdr" style="margin:0"><label><span class="lbl">Location${REQ}</span><select data-bin-add="loc">${locOpts(f.loc)}</select></label>
        <label><span class="lbl">Code${REQ}</span><input data-bin-add="code" value="${esc(f.code)}" placeholder="A-01"></label><label>Name<input data-bin-add="name" value="${esc(f.name)}" placeholder="Optional"></label></div>
        <div class="row"><button class="btn primary" data-act="bin-add-save">Save</button><button class="btn" data-act="bin-cancel">Cancel</button></div>` : ""}
      <p class="hint" style="margin:0">Bins are shelves or bays inside a location. Give each item a default bin under Stock by bin: what comes in goes there, and what goes out comes from there first. Counting the bins that were counted longest ago first keeps every bin checked in turn.</p>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>Location</th><th class="l">Code</th><th class="l">Name</th><th class="amt">Units held</th><th>Last counted</th><th></th></tr></thead><tbody>
        ${list.map(b => { const ed = S.ed && S.ed.id === b.id;
          return `<tr><td>${esc((locById(b.loc) || {}).code || "")}</td><td class="l">${ed ? `<input data-bin-ed="code" value="${esc(S.ed.code)}" aria-label="Code">` : esc(b.code)}</td><td class="l">${ed ? `<input data-bin-ed="name" value="${esc(S.ed.name)}" aria-label="Name">` : esc(b.name || "")}</td>
          <td class="amt">${fmtQty(held(b.id))}</td><td>${binLastCount(b.id) ? fmtDate(binLastCount(b.id)) : "Never"}</td>
          <td>${ed ? `<button class="btn primary" data-act="bin-ed-save">Done</button> <button class="btn" data-act="bin-cancel">Cancel</button>` : rowMenu(`<button class="btn" data-act="bin-ed" data-id="${b.id}">Edit</button>`, [rmItem("bin-count", b.id, "Count this bin"), rmItem("bin-del", b.id, "Delete", "", "danger")])}</td></tr>`; }).join("")}</tbody></table></div>`
        : emptyState("No bins yet", "Add the shelves or bins at each location, then give items a default bin.", `<button class="btn primary" data-act="bin-add">New bin</button>`)}</section>`;
  } else if (S.tab === "move"){
    const f = S.mv || (S.mv = {date:TODAY, t:"", loc, from:"", to:"", q:"", memo:""}), it = itemFromText(f.t);
    const have = it ? binStock(f.date || TODAY).get(it.id + "|" + f.loc) || new Map() : new Map();
    const recent = (books.binMoves || []).slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
    body = `${itemList()}<section class="panel stack"><h2>Move stock between bins</h2>
      <div class="fields hdr" style="margin:0"><label><span class="lbl">Date${REQ}</span><input type="date" data-bin-mv="date" value="${esc(f.date)}"></label>
        <label><span class="lbl">Item${REQ}</span><input list="item-dl" data-bin-mv="t" value="${esc(f.t)}" placeholder="SKU, name or barcode"></label>
        <label><span class="lbl">Location${REQ}</span><select data-bin-mv="loc">${locOpts(f.loc)}</select></label>
        <label>From bin<select data-bin-mv="from">${binOpts(f.loc, f.from)}</select></label><label>To bin<select data-bin-mv="to">${binOpts(f.loc, f.to)}</select></label>
        <label><span class="lbl">Quantity${REQ}</span><input data-bin-mv="q" inputmode="decimal" value="${esc(f.q)}"></label><label>Memo<input data-bin-mv="memo" value="${esc(f.memo)}"></label></div>
      ${it ? `<p class="hint" style="margin:0">${esc(it.code)} at ${esc((locById(f.loc) || {}).code || "")}: ${[...have].filter(([, q]) => Math.abs(q) > 1e-9).map(([b, q]) => `${esc(binName(b))} ${fmtQty(q)}`).join(", ") || "none on hand"}.</p>` : ""}
      <p class="hint" style="margin:0">Moving stock between bins posts nothing: the item stays at the same location and value.</p>
      <div class="row"><button class="btn primary" data-act="bin-mv-save">Move</button></div></section>
      ${recent.length ? `<section class="panel stack"><h2>Recent moves</h2><div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th class="l">SKU</th><th>Location</th><th class="l">From</th><th class="l">To</th><th class="amt">Quantity</th><th class="l">Memo</th></tr></thead><tbody>
        ${recent.map(x => `<tr><td>${fmtDate(x.date)}</td><td class="l">${esc((itemById(x.item) || {}).code || "")}</td><td>${esc((locById(x.loc) || {}).code || "")}</td><td class="l">${esc(binName(x.from))}</td><td class="l">${esc(binName(x.to))}</td><td class="amt">${fmtQty(x.q)}</td><td class="l">${esc(x.memo || "")}</td></tr>`).join("")}</tbody></table></div></section>` : ""}`;
  } else if (S.tab === "count"){
    const C = S.cnt;
    const due = binsAt(loc).map(b => ({b, last:binLastCount(b.id)})).sort((a, b) => (a.last || "").localeCompare(b.last || "") || nameCmp(a.b.code, b.b.code));
    if (!C) body = `<section class="panel stack"><div class="fields hdr" style="margin:0">${locSel}</div>
      <p class="hint" style="margin:0">Count one bin at a time. The bins counted longest ago are first.</p>
      ${due.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Bin</th><th>Last counted</th><th class="amt">Items in it</th><th></th></tr></thead><tbody>
        ${due.map(({b, last}) => `<tr><td class="l">${esc(binName(b.id))}</td><td>${last ? fmtDate(last) : "Never"}</td><td class="amt">${binHolds(loc, b.id).length}</td><td><button class="btn" data-act="bin-count" data-id="${b.id}">Count</button></td></tr>`).join("")}</tbody></table></div>`
        : emptyState("No bins at this location", "Add bins on the Bins tab first.", `<button class="btn" data-act="bin-tab" data-v="bins">Bins</button>`)}</section>`;
    else {
      const exp = binHolds(C.loc, C.bin, C.date), ids = [...new Set([...exp.map(r => r.item), ...Object.keys(C.counts)])].map(itemById).filter(Boolean).sort(byCodeStr);
      body = `${itemList()}<section class="panel stack" id="bin-count"><h2>Count bin ${esc(binName(C.bin))}</h2>
        <div class="fields hdr" style="margin:0"><label><span class="lbl">Date${REQ}</span><input type="date" data-bin-cnt="date" value="${esc(C.date)}"></label>
          <label><span class="lbl">Department${REQ}</span><select data-bin-cnt="dept">${dimOptions(books.departments, C.dept, "department")}</select></label>
          <label>Add an item found in the bin<input list="item-dl" data-bin-cnt-add placeholder="SKU, name or barcode"></label></div>
        ${ids.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="amt">Expected</th><th class="amt">Counted</th><th class="amt">Difference</th></tr></thead><tbody>
          ${ids.map(x => { const e0 = (exp.find(r => r.item === x.id) || {q:0}).q, v = C.counts[x.id], n = v === undefined || String(v).trim() === "" ? NaN : parseQty(v);
            return `<tr><td class="l">${esc(x.code)}</td><td class="l">${esc(x.name)}</td><td class="amt">${fmtQty(e0)}</td><td class="amt"><input class="amt" data-bin-cnt-q="${x.id}" inputmode="decimal" value="${esc(v || "")}" aria-label="Counted, ${esc(x.code)}" style="width:7em"></td><td class="amt" data-bin-diff="${x.id}">${isNaN(n) ? "" : fmtQty(Math.round((n - e0) * 10000) / 10000)}</td></tr>`; }).join("")}</tbody></table></div>`
          : `<p class="hint">The bin should be empty. Add any item you find in it.</p>`}
        <p class="hint" style="margin:0">Differences post as a stock count adjustment at that location, from this bin.</p>
        <div class="row"><button class="btn primary" data-act="bin-cnt-save">Post the count</button><button class="btn" data-act="bin-cancel">Cancel</button></div></section>`;
    }
  } else {
    const st = binStock(), here = [...st].filter(([k]) => k.split("|")[1] === loc), byBin = new Map();
    for (const [k, B] of here) for (const [b, q] of B) if (Math.abs(q) > 1e-9) (byBin.get(b) || (byBin.set(b, []), byBin.get(b))).push({item:k.split("|")[0], q});
    const order = [...binsAt(loc).map(b => b.id), ""].filter(b => byBin.has(b));
    const its = [...stockSums("9999-12-31", loc).values()].filter(s => Math.abs(s.q) > 1e-9).map(s => itemById(s.item)).filter(Boolean).sort(byCodeStr);
    body = `<section class="panel stack"><div class="fields hdr" style="margin:0">${locSel}</div>
      ${order.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Bin</th><th class="l">SKU</th><th class="l">Item</th><th class="amt">Quantity</th></tr></thead><tbody>
        ${order.map(b => byBin.get(b).sort((x, y) => byCodeStr(itemById(x.item) || {}, itemById(y.item) || {})).map((r, i) => `<tr><td class="l">${i ? "" : `<strong>${esc(binName(b))}</strong>`}</td><td class="l">${esc((itemById(r.item) || {}).code || "")}</td><td class="l">${esc((itemById(r.item) || {}).name || "")}</td><td class="amt">${fmtQty(r.q)}${r.q < 0 ? ` ${stPill("Below zero", "bad")}` : ""}</td></tr>`).join("")).join("")}</tbody></table></div>`
        : emptyState("No stock at this location", "Stock shows here by bin once it comes in.", "")}</section>
      ${its.length && binsAt(loc).length ? `<section class="panel stack"><h2>Default bins</h2><p class="hint" style="margin:0">Stock coming in goes to the item’s default bin, from today on. Stock already in a bin stays there until you move it.</p>
        <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Default bin</th></tr></thead><tbody>
        ${its.map(x => `<tr><td class="l">${esc(x.code)}</td><td class="l">${esc(x.name)}</td><td class="l"><select data-bin-def="${x.id}" aria-label="Default bin, ${esc(x.code)}">${binOpts(loc, binDef(x.id, loc), "None")}</select></td></tr>`).join("")}</tbody></table></div></section>` : ""}`;
  }
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}${body}</div>`;
}
VIEWS["bins"] = "Bins";
REPORT_DESC["bins"] = "Shelves and bins inside each location: stock by bin, moves between bins and cycle counts.";
X.view["bins"] = renderBins;
X.forms.push(() => { const S = ui.x && ui.x.bins; return S ? [S.add && ["new bin", S.add], S.cnt && ["cycle count", S.cnt]].filter(Boolean) : []; });
X.act["bin-tab"] = b => { const S = binState(); S.tab = b.dataset.v; S.msg = ""; S.mv = S.cnt = S.add = S.ed = null; render(); };
X.act["bin-cancel"] = () => { const S = binState(); S.cnt = S.add = S.ed = null; S.msg = ""; render(); };
X.act["bin-add"] = () => { const S = binState(); S.add = {loc:binLoc(), code:"", name:""}; S.msg = ""; render(); };
X.act["bin-add-save"] = () => binAddSave();
X.act["bin-ed"] = b => { const S = binState(), x = binById(b.dataset.id); if (!x) return; S.ed = {id:x.id, code:x.code, name:x.name || ""}; S.msg = ""; render(); };
X.act["bin-ed-save"] = () => { const S = binState(), x = S.ed && binById(S.ed.id); if (!x) return; const code = String(S.ed.code).trim(); if (!code) return binFail("Enter the bin’s code."); if (bins().some(b => b !== x && b.loc === x.loc && keyOf(b.code) === keyOf(code))) return binFail(`There’s already a bin ${code} at that location.`); x.code = code; x.name = String(S.ed.name).trim(); S.ed = null; binOk(`Saved bin ${code}.`); };
X.act["bin-del"] = b => { const x = binById(b.dataset.id); if (!x) return; if (binUsed(x.id)) return binFail(`Bin ${x.code} has been used, so it can’t be deleted. Move its stock to another bin instead.`); if (!armed(b)) return; books.bins = bins().filter(y => y !== x); binOk(`Deleted bin ${x.code}.`); };
X.act["bin-count"] = b => { const S = binState(), x = binById(b.dataset.id); if (!x) return; S.tab = "count"; S.loc = x.loc; S.cnt = {date:TODAY, loc:x.loc, bin:x.id, dept:bkDefaultDims().dept, counts:{}}; S.msg = ""; render(); };
X.act["bin-cnt-save"] = () => binCountSave();
X.act["bin-mv-save"] = () => binMoveSave();
X.input.push(t => {
  const S = binState();
  if (t.dataset.binAdd && S.add && t.tagName === "INPUT"){ S.add[t.dataset.binAdd] = t.value; return true; }
  if (t.dataset.binEd && S.ed){ S.ed[t.dataset.binEd] = t.value; return true; }
  if (t.dataset.binMv && S.mv && t.tagName === "INPUT" && t.type !== "date" && t.dataset.binMv !== "t"){ S.mv[t.dataset.binMv] = t.value; return true; }
  if (t.dataset.binCntQ && S.cnt){ S.cnt.counts[t.dataset.binCntQ] = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = binState();
  if (t.hasAttribute("data-bin-loc")){ S.loc = t.value; S.cnt = null; render(); return true; }
  if (t.dataset.binAdd && S.add){ S.add[t.dataset.binAdd] = t.value; return true; }
  if (t.dataset.binMv && S.mv){ S.mv[t.dataset.binMv] = t.value; if (t.dataset.binMv === "loc"){ S.mv.from = S.mv.to = ""; } if (t.tagName === "SELECT" || t.type === "date" || t.dataset.binMv === "t") render(); return true; }
  if (t.dataset.binCnt && S.cnt){ S.cnt[t.dataset.binCnt] = t.value; render(); return true; }
  if (t.hasAttribute("data-bin-cnt-add") && S.cnt){ const it = itemFromText(t.value); if (it && !(it.id in S.cnt.counts)) S.cnt.counts[it.id] = ""; render(); return true; }
  if (t.dataset.binCntQ && S.cnt){ S.cnt.counts[t.dataset.binCntQ] = t.value; render(); return true; }
  if (t.dataset.binDef){ const loc = binLoc(), id = t.dataset.binDef; books.binDefs = (books.binDefs || []).filter(d => !(d.item === id && d.loc === loc && d.from === TODAY)); books.binDefs.push({item:id, loc, bin:t.value, from:TODAY}); binOk(`Default bin for ${(itemById(id) || {}).code} set to ${binName(t.value)}.`); return true; }
  return false;
});
