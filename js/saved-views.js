/* ---------- Saved report views ---------- */
// A saved view is a report plus its filters, under a name: books.savedViews = [{id, name, view, st}]. The statements keep the
// period preset when one was chosen (so "This quarter" is always the current quarter) or else the dates; a "To" or "As of" date
// that was today is saved as today, so it moves on. Saved views are listed in the Favourites fly-out and on Home.
const SV_STATE = {"cash-forecast":"fc", "inventory-ledger":"invl", "inventory-valuation":"ival", "sales-report":"sr", "royalty-report":"roy", "custom-report":"crp"};
const SV_STMT = ["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger"];
const svList = () => (books && books.savedViews || []).filter(s => VIEWS[s.view]);
const svSorted = () => [...svList()].sort((a, b) => nameCmp(a.name, b.name));
const svCan = v => SV_STMT.includes(v) || !!SV_STATE[v];
function svCapture(v){
  if (SV_STMT.includes(v)){
    const st = {loc:ui.loc || "", dept:ui.dept || "", cmp:ui.cmp || "", basis:ui.basis || "", plView:ui.plView || "detail", budBy:ui.budBy || "", budId:ui.budId || "", pcmp:ui.pcmp || "", pn:ui.pn || "", pvar:ui.pvar !== false};
    if (ui.preset) st.preset = ui.preset; else { st.from = ui.from; st.to = ui.to === TODAY ? "today" : ui.to; }
    if (v === "general-ledger" && ui.gl){ const g = ui.gl; st.gl = {ids:g.ids, label:g.label, from:g.from, to:g.to === TODAY ? "today" : g.to, q:g.q || ""}; }
    return st;
  }
  const k = SV_STATE[v], s = {...(ui[k] || {})};
  delete s.msg; delete s.shown; delete s.week; delete s.open;
  for (const f of ["to", "asOf"]) if (s[f] === TODAY) s[f] = "today";
  return s;
}
const svDay = d => d === "today" ? TODAY : d;
function svApply(sv){
  const v = sv.view, st = sv.st || {};
  if (SV_STMT.includes(v)){
    reportDefaults();
    Object.assign(ui, {loc:st.loc || "", dept:st.dept || "", cmp:st.cmp || "", basis:st.basis || "", plView:st.plView || "detail", budBy:st.budBy || "", budId:st.budId || "", pcmp:st.pcmp || "", pn:st.pn || "", pvar:st.pvar !== false});
    // A location, department or budget deleted since the view was saved falls back to all of them.
    if (ui.loc && !books.locations.some(x => x.id === ui.loc)) ui.loc = "";
    if (ui.dept && !books.departments.some(x => x.id === ui.dept)) ui.dept = "";
    if (st.preset) setPreset(st.preset); else { ui.from = st.from || ui.from; ui.to = svDay(st.to) || ui.to; ui.preset = ""; savePeriod(); }
    ui.gl = st.gl ? {...st.gl, to:svDay(st.gl.to), back:""} : null;
    if (ui.gl && ui.gl.ids) ui.gl.ids = ui.gl.ids.filter(id => books.accounts.some(a => a.id === id));
    if (ui.gl && ui.gl.ids && !ui.gl.ids.length) ui.gl = null;
    return;
  }
  const k = SV_STATE[v]; ui[k] = null;
  const base = {...({fc:fcState, invl:invlState, ival:ivalState, sr:srState, roy:royState, crp:crState}[k])()};
  ui[k] = {...base, ...st};
  for (const f of ["to", "asOf"]) if (ui[k][f] === "today") ui[k][f] = TODAY;
  if (ui[k].loc && !books.locations.some(x => x.id === ui[k].loc)) ui[k].loc = "";
}
function svOpen(id){
  const sv = svList().find(s => s.id === id); if (!sv) return;
  closeTabMenus(); navOpen(false); ui.addingCompany = false; ui.svNew = null; ui.svMsg = null;
  svApply(sv); go(sv.view); scrollTo(0, 0);
}
// A suggested name from the report and its filters, such as "Profit and loss, This quarter, by location, vs budget".
function svSuggest(v){
  const parts = [VIEWS[v]], dim = (list, id) => { const x = list.find(d => d.id === id); return x ? x.name : ""; };
  if (SV_STMT.includes(v)){
    const p = PRESETS.find(x => x[0] === ui.preset);
    parts.push(p ? p[1] : v === "balance-sheet" || v === "trial-balance" ? `as of ${fmtDate(ui.to)}` : `${fmtDate(ui.from)} to ${fmtDate(ui.to)}`);
    if (ui.loc) parts.push(dim(books.locations, ui.loc));
    if (ui.dept) parts.push(dim(books.departments, ui.dept));
    if (ui.cmp === "loc") parts.push("by location"); else if (ui.cmp === "dept") parts.push("by department");
    else if (ui.cmp === "per") parts.push("by period");
    else if (ui.cmp === "bud") parts.push(ui.budBy === "loc" ? "vs budget by location" : ui.budBy === "dept" ? "vs budget by department" : "vs budget");
    if (v === "profit-and-loss" && ui.plView === "summary") parts.push("summary");
    if (v === "general-ledger" && ui.gl && ui.gl.label) parts.push(ui.gl.label);
  } else {
    const s = ui[SV_STATE[v]] || {};
    if (s.loc) parts.push(dim(books.locations, s.loc));
    if (s.by && s.by !== "item") parts.push(`by ${s.by}`);
    if (s.licensor) parts.push(s.licensor);
    if (s.cat) parts.push(s.cat);
  }
  return parts.filter(Boolean).join(", ").slice(0, 80);
}
function svSave(){
  const n = ui.svNew, v = ui.view; if (!n || n.view !== v || !svCan(v)) return;
  const name = (n.name || "").trim();
  if (!name){ n.msg = "Enter a name for the view."; render(); svFocus(); return; }
  const list = books.savedViews || (books.savedViews = []), old = list.find(s => nameCmp(s.name, name) === 0);
  if (old) Object.assign(old, {name, view:v, st:svCapture(v)});
  else list.push({id:"sv" + uid(), name, view:v, st:svCapture(v)});
  ui.svNew = null; ui.svMsg = {view:v, text:`${old ? "Updated" : "Saved"} “${name}”. Open it from Favourites in the sidebar or on Home.`};
  persist(); render();
}
function svDelete(id){
  const sv = svList().find(s => s.id === id); if (!sv) return;
  books.savedViews = books.savedViews.filter(s => s.id !== id);
  if (!books.savedViews.length) delete books.savedViews;
  ui.svMsg = {view:ui.view, text:`Deleted the saved view “${sv.name}”.`};
  persist(); render();
}
const svFocus = () => { const i = $('[data-sv="name"]'); if (i){ i.focus(); i.select(); } };
// The bar above a report: Save view, and the views already saved for this report.
function svBar(v){
  if (!svCan(v)) return "";
  const mine = svSorted().filter(s => s.view === v), n = ui.svNew && ui.svNew.view === v ? ui.svNew : null;
  if (ui.svMsg && ui.svMsg.view !== v) ui.svMsg = null;
  if (!n && !mine.length && !ui.svMsg) return "";
  return `<div class="sv-bar">
    ${n ? `<label class="sv-name"><span class="lbl">Name this view${REQ}</span><input data-sv="name" value="${esc(n.name)}" maxlength="80"></label>
      <button class="btn primary" data-act="sv-save">Save view</button><button class="btn" data-act="sv-cancel">Cancel</button>
      ${n.msg ? `<span class="msg bad">${esc(n.msg)}</span>` : `<span class="hint">Saves the dates and filters. A period such as This quarter stays current.</span>`}`
    : `${mine.length ? `<span class="sv-chips"><span class="hint">Saved:</span>${mine.map(s => `<button class="chip" data-act="sv-open" data-id="${s.id}">${esc(s.name)}</button>`).join("")}</span>` : ""}
      ${ui.svMsg ? `<span class="msg ok">${esc(ui.svMsg.text)}</span>` : ""}`}
  </div>`;
}
// Saved views in the Favourites fly-out, each with a delete button.
function svMenuHtml(){
  const list = svSorted(); if (!list.length) return "";
  return `<div class="menu-head">Saved views</div>` + list.map(s => `<div class="menu-row sv-row"><button data-act="sv-open" data-id="${s.id}" title="${esc(VIEWS[s.view])}">${esc(s.name)}</button><button class="fav sv-del" data-act="sv-del" data-id="${s.id}" aria-label="Delete the saved view ${esc(s.name)}" title="Delete this saved view">×</button></div>`).join("");
}
