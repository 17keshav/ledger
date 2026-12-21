/* ---------- Custom reports (saved report views) ---------- */
// Every report opens on its default view. A custom report is a report plus its filters, under a name:
// books.savedViews = [{id, name, view, st, at?}]. The statements keep the period preset when one was chosen (so "This
// quarter" is always the current quarter) or else the dates; a "To" or "As of" date that was today is saved as today, so it
// moves on. They are listed on Reports, Saved reports (renderSavedReports), in the Reports fly-out and on Home. ui.svCur is
// the one open now: its bar offers Update and Back to the default view; reportDefaults clears it.
const SV_STATE = {"cash-forecast":"fc", "inventory-ledger":"invl", "inventory-valuation":"ival", "sales-report":"sr", "royalty-report":"roy", "custom-report":"crp"};
const SV_STMT = ["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger"];
const svList = () => (books && books.savedViews || []).filter(s => VIEWS[s.view]);
const svSorted = () => [...svList()].sort((a, b) => nameCmp(a.name, b.name));
const svCan = v => SV_STMT.includes(v) || !!SV_STATE[v];
function svCapture(v){
  if (SV_STMT.includes(v)){
    const st = {loc:ui.loc || "", dept:ui.dept || "", cmp:ui.cmp || "", basis:ui.basis || "", book:ui.book || "", plView:ui.plView || "detail", nzOnly:!!ui.nzOnly, budBy:ui.budBy || "", budId:ui.budId || "", pcmp:ui.pcmp || "", pn:ui.pn || "", pvar:ui.pvar !== false};
    if (ui.preset) st.preset = ui.preset; else { st.from = ui.from; st.to = ui.to === TODAY ? "today" : ui.to; }
    if (v === "general-ledger" && ui.gl){ const g = ui.gl; st.gl = {ids:g.ids, label:g.label, from:g.from, to:g.to === TODAY ? "today" : g.to, q:g.q || ""}; }
    return st;
  }
  const k = SV_STATE[v], s = {...(ui[k] || {})};
  delete s.msg; delete s.shown; delete s.week; delete s.open; delete s.bk;
  for (const f of ["to", "asOf"]) if (s[f] === TODAY) s[f] = "today";
  return s;
}
const svDay = d => d === "today" ? TODAY : d;
function svApply(sv){
  const v = sv.view, st = sv.st || {};
  if (SV_STMT.includes(v)){
    reportDefaults();
    Object.assign(ui, {loc:st.loc || "", dept:st.dept || "", cmp:st.cmp || "", basis:st.basis || "", book:st.book && bookById(st.book) ? st.book : "", plView:st.plView || "detail", nzOnly:!!st.nzOnly, budBy:st.budBy || "", budId:st.budId || "", pcmp:st.pcmp || "", pn:st.pn || "", pvar:st.pvar !== false});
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
  svApply(sv); ui.svCur = sv.id; go(sv.view); scrollTo(0, 0);
}
// The downloads each report offers, as [label, data-act, data-kind?]; a custom report exports through its report's own.
const SV_EXPORTS = {"profit-and-loss":[["Excel", "st-xlsx"], ["CSV", "st-csv"], ["PDF", "st-pdf"]], "balance-sheet":[["Excel", "st-xlsx"], ["CSV", "st-csv"], ["PDF", "st-pdf"]], "cash-flow":[["Excel", "st-xlsx"], ["CSV", "st-csv"], ["PDF", "st-pdf"]],
  "general-ledger":[["CSV", "gl-csv"]], "cash-forecast":[["CSV", "fc-csv"]], "custom-report":[["CSV", "cr-csv"]],
  "inventory-ledger":[["Excel", "invl-dl", "xlsx"], ["CSV", "invl-dl", "csv"]], "inventory-valuation":[["Excel", "ival-dl", "xlsx"], ["CSV", "ival-dl", "csv"]],
  "sales-report":[["Excel", "sr-dl", "xlsx"], ["CSV", "sr-dl", "csv"]], "royalty-report":[["Excel", "roy-dl", "xlsx"], ["CSV", "roy-dl", "csv"]]};
const svExports = v => downloads ? SV_EXPORTS[v] || [] : [];
// Opens a custom report with its filters, then runs one of its report's downloads, as if its button had been pressed.
function svExport(id, i){
  const sv = svList().find(s => s.id === id), x = sv && svExports(sv.view)[+i]; if (!x) return;
  if (ui.svCur !== id || ui.view !== sv.view) svOpen(id);
  setTimeout(() => {
    render();
    const b = document.createElement("button"); b.dataset.act = x[1]; if (x[2]) b.dataset.kind = x[2]; b.hidden = true;
    document.body.appendChild(b); b.click(); b.remove();
  }, 120);
}
const svExportBtns = (sv, cls) => svExports(sv.view).map((x, i) => `<button class="btn mini-btn ${cls || ""}" data-act="sv-exp" data-id="${sv.id}" data-i="${i}" title="Download this custom report as ${x[0]}">${x[0]}</button>`).join("");
// Back to a report's default view: its usual dates and filters, no custom report.
function svReset(v){
  reportDefaults();
  if (ui.view !== v) go(v); else render();
}
// Saves what's on screen into the open custom report.
function svUpdate(id){
  const sv = svList().find(s => s.id === id); if (!sv || sv.view !== ui.view) return;
  sv.st = svCapture(sv.view); sv.at = TODAY;
  ui.svMsg = {view:sv.view, text:`Updated “${sv.name}”.`}; persist(); render();
}
// The filters a custom report keeps, in words.
function svDescribe(sv){
  const st = sv.st || {}, parts = [], dim = (list, id) => { const x = list.find(d => d.id === id); return x ? x.name : ""; };
  if (SV_STMT.includes(sv.view)){
    const p = PRESETS.find(x => x[0] === st.preset), day = d => d === "today" ? "today" : fmtDate(d);
    parts.push(p ? p[1] : sv.view === "balance-sheet" || sv.view === "trial-balance" ? `As of ${day(st.to)}` : `${day(st.from)} to ${day(st.to)}`);
    if (st.loc) parts.push(dim(books.locations, st.loc) || "a deleted location");
    if (st.dept) parts.push(dim(books.departments, st.dept) || "a deleted department");
    parts.push({loc:"by location", dept:"by department", per:"by period", bud:"vs budget"}[st.cmp] || "");
    if (st.basis === "cash") parts.push("cash basis");
    if (st.plView === "summary" && sv.view === "profit-and-loss") parts.push("summary");
    if (st.nzOnly) parts.push("non-zero lines only");
    if (st.gl && st.gl.label) parts.push(st.gl.label);
  } else {
    if (st.from || st.to) parts.push(`${st.from ? fmtDate(st.from) : "Start"} to ${st.to === "today" ? "today" : st.to ? fmtDate(st.to) : "today"}`);
    if (st.asOf) parts.push(`As of ${st.asOf === "today" ? "today" : fmtDate(st.asOf)}`);
    if (st.loc) parts.push(dim(books.locations, st.loc));
    if (st.by) parts.push(`by ${st.by}`);
    if (st.licensor) parts.push(st.licensor);
    if (st.cat) parts.push(st.cat);
  }
  const t = parts.filter(Boolean).join(", "); return t ? t[0].toUpperCase() + t.slice(1) : "Default filters";
}
function svRename(id, name){
  const sv = svList().find(s => s.id === id); name = String(name || "").trim(); if (!sv) return;
  const R = ui.svr || (ui.svr = {});
  if (!name){ R.msg = {bad:true, text:"A custom report needs a name. Type one, or delete the report."}; render(); return; }
  if (svList().some(s => s.id !== id && nameCmp(s.name, name) === 0)){ R.msg = {bad:true, text:`There’s already a custom report called ${name}. Use a different name.`}; render(); return; }
  R.msg = {text:`Renamed to “${name}”.`}; sv.name = name; persist(); render();
}
// Reports, Saved reports: every custom report, grouped by the report it's based on.
function renderSavedReports(){
  const list = svSorted(), R = ui.svr || {}, q = keyOf(R.q);
  const shown = list.filter(s => !q || keyOf(s.name).includes(q) || keyOf(VIEWS[s.view]).includes(q));
  const rows = shown.map(s => `${rowEdTr("svr", s.id)}<td class="l">${rowEdOn("svr", s.id) ? `<input class="nm" data-svr="name" data-id="${s.id}" value="${esc(s.name)}" aria-label="Name of the custom report ${esc(s.name)}">` : `<b>${esc(s.name)}</b>`}</td>
      <td class="l">${esc(VIEWS[s.view])}</td><td class="l">${esc(svDescribe(s))}</td><td>${s.at ? fmtDate(s.at, true) : "–"}</td>
      ${rowEdOn("svr", s.id) ? rowEdCell("svr", s.id, s.name) : `<td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn primary" data-act="sv-open" data-id="${s.id}">Open</button>`, [rmItem("row-ed", s.id, "Rename", `data-k="svr"`), ...svExports(s.view).map((x, i) => rmItem("sv-exp", s.id, `Export to ${x[0]}`, `data-i="${i}"`)), rmItem("svr-del", s.id, "Delete", "", "danger")], `More actions for ${s.name}`)}</td>`}</tr>`).join("");
  const can = [...TAB_MENUS.find(m => m.id === "reports").views, "royalty-report", "budget-scenarios"].filter(svCan);
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Custom reports <span class="hint">(${list.length})</span></h2></div>
      <p class="hint" style="margin:0">Every report opens on its default view. To keep a set of dates and filters, open the report, set it up, and choose Save as custom report. A period such as This quarter stays current. Rename a report from its ⋯ menu. Export one from its ⋯ menu, as Excel, CSV or PDF where its report offers them; the download uses today’s figures.</p>
      ${R.msg ? `<p class="msg${R.msg.bad ? " bad" : " ok"}" style="margin:0">${esc(R.msg.text)}</p>` : ""}
      ${list.length ? shown.length ? `<div class="st-wrap"><table class="aging" style="min-width:820px"><thead><tr><th class="l">Name</th><th class="l">Based on</th><th class="l">Filters</th><th>Saved</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="hint">No custom reports match.</p>`
        : emptyState("No custom reports yet", "Open a report, choose its dates and filters, then Save as custom report. It will be listed here.", "")}
    </section>
    <section class="panel"><h2>Reports you can customise</h2><div class="home-actions">${can.sort((a, b) => nameCmp(VIEWS[a], VIEWS[b])).map(v => `<button class="btn" data-act="go" data-view="${v}">${esc(VIEWS[v])}</button>`).join("")}</div></section>
  </div>`;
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
    if (ui.nzOnly) parts.push("non-zero lines only");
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
  if (!name){ n.msg = "Enter a name for the custom report."; render(); svFocus(); return; }
  const list = books.savedViews || (books.savedViews = []), old = list.find(s => nameCmp(s.name, name) === 0);
  if (old) Object.assign(old, {name, view:v, st:svCapture(v), at:TODAY});
  else list.push({id:"sv" + uid(), name, view:v, st:svCapture(v), at:TODAY});
  ui.svCur = (old || list[list.length - 1]).id;
  ui.svNew = null; ui.svMsg = {view:v, text:`${old ? "Updated" : "Saved"} the custom report “${name}”. Find it under Reports, Saved reports.`};
  persist(); render();
}
function svDelete(id){
  const sv = svList().find(s => s.id === id); if (!sv) return;
  books.savedViews = books.savedViews.filter(s => s.id !== id);
  if (!books.savedViews.length) delete books.savedViews;
  if (ui.svCur === id) ui.svCur = null;
  ui.svMsg = {view:ui.view, text:`Deleted the custom report “${sv.name}”.`};
  if (ui.svr) ui.svr.msg = {text:`Deleted the custom report “${sv.name}”.`};
  persist(); render();
}
const svFocus = () => { const i = $('[data-sv="name"]'); if (i){ i.focus(); i.select(); } };
// The bar above a report: Save view, and the views already saved for this report.
function svBar(v){
  if (!svCan(v)) return "";
  const mine = svSorted().filter(s => s.view === v), n = ui.svNew && ui.svNew.view === v ? ui.svNew : null;
  const cur = mine.find(s => s.id === ui.svCur);
  if (ui.svMsg && ui.svMsg.view !== v) ui.svMsg = null;
  if (!n && !mine.length && !ui.svMsg) return "";
  return `<div class="sv-bar">
    ${n ? `<label class="sv-name"><span class="lbl">Name this custom report${REQ}</span><input data-sv="name" value="${esc(n.name)}" maxlength="80"></label>
      <button class="btn primary" data-act="sv-save">Save custom report</button><button class="btn" data-act="sv-cancel">Cancel</button>
      ${n.msg ? `<span class="msg bad">${esc(n.msg)}</span>` : `<span class="hint">Saves the dates and filters under this name. The default view doesn’t change. A period such as This quarter stays current.</span>`}`
    : `${cur ? `<span class="sv-cur">${stPill("Custom report", "muted")} <b>${esc(cur.name)}</b></span><button class="btn mini-btn" data-act="sv-update" data-id="${cur.id}" title="Save the dates and filters on screen into this custom report">Update</button><button class="btn mini-btn" data-act="sv-reset" data-v="${v}">Back to the default view</button>${svExports(v).length ? `<span class="sv-exp"><span class="hint">Export:</span>${svExportBtns(cur)}</span>` : ""}` : ""}
      ${mine.filter(s => s !== cur).length ? `<span class="sv-chips"><span class="hint">${cur ? "Other custom reports" : "Custom reports"}:</span>${mine.filter(s => s !== cur).map(s => `<button class="chip" data-act="sv-open" data-id="${s.id}">${esc(s.name)}</button>`).join("")}</span>` : ""}
      ${ui.svMsg ? `<span class="msg ok">${esc(ui.svMsg.text)}</span>` : ""}`}
  </div>`;
}
// Custom reports in the Reports fly-out, each with a delete button.
function svMenuHtml(){
  const list = svSorted(); if (!list.length) return "";
  return `<div class="menu-head">Custom reports</div>` + list.map(s => `<div class="menu-row sv-row"><button data-act="sv-open" data-id="${s.id}" title="${esc(VIEWS[s.view])}: ${esc(svDescribe(s))}">${esc(s.name)}</button><button class="fav sv-del" data-act="sv-del" data-id="${s.id}" aria-label="Delete the custom report ${esc(s.name)}" title="Delete this custom report">×</button></div>`).join("");
}
