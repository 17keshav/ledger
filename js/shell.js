"use strict";
/* ---------- Render shell ---------- */
// The header's height, so the sidebar sits under it.
function setTopH(){ const h = document.querySelector("header.top"); if (h) document.documentElement.style.setProperty("--top-h", h.offsetHeight + "px"); }
// Each menu in TAB_MENUS is one tab that opens a list of its views. The lists are popovers, so the scrolling tab bar
// doesn't clip them. They're made once and only their contents are redrawn, so a redraw doesn't close an open one.
function placeTabMenu(pop){
  const b = $(`[popovertarget="${pop.id}"]`); if (!b) return;
  const r = b.getBoundingClientRect();
  pop.style.top = r.bottom + "px";
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + "px";
}
const openTabMenu = () => document.querySelector(".tab-pop:popover-open");
function closeTabMenus(){ const m = openTabMenu(); if (m) m.hidePopover(); }
window.addEventListener("resize", () => { setTopH(); const m = openTabMenu(); if (m) (m.classList.contains("side-pop") ? placeSideMenu : m.classList.contains("row-pop") ? placeRowMenu : placeTabMenu)(m); });
// On narrow screens the sidebar slides over the page from the menu button.
function navOpen(on){ document.body.classList.toggle("nav-open", on); const b = $("#nav-toggle"); if (b) b.setAttribute("aria-expanded", String(on)); }
// Menus inside a page, such as Download on the statements, open under their button too.
for (const ev of ["beforetoggle", "toggle"]) document.addEventListener(ev, e => { if (e.newState === "open" && e.target.id === "dl-menu") placeTabMenu(e.target); }, true);
window.addEventListener("scroll", () => { const m = $("#dl-menu"); if (m && m.matches(":popover-open")) m.hidePopover(); }, {passive:true});
/* Menu items are listed A to Z. Any page under Create, Reports or Settings can be a favourite (books.favReports, view ids; the
   name is kept from when only reports could be): favourites have their own fly-out under Home and are shown on Home. The star
   beside each page adds or removes it. */
const favReports = () => (books && Array.isArray(books.favReports) ? books.favReports : []).filter(v => !!menuOf(pageBase(v)) && (!String(v).includes(":") || SUB_PAGES[v]));
// After moving to view: show the kind a "view:kind" page asks for.
function pageSub(view, sub){
  if (!sub) return;
  if (view === "documents" && DOC_KINDS[sub]){ ui.docFilter = sub; ui.docShown = 50; }
  else if (view === "orders" && ORD[sub] && sub !== "po") ordState().tab = sub;
  else if (view === "receivables" || view === "payables") ui.subView = {...(ui.subView || {}), [view === "receivables" ? "ar" : "ap"]:sub};
  else if (view === "bank-import") ui.bankTab = sub === "import" ? "" : sub;
  else if (view === "fixed-assets") ui.faTab = sub;
  else if (view === "inventory"){ const S = invState(); S.tab = sub; S.msg = ""; S.done = ""; }
  else if (view === "payroll"){ const P = payState(); P.tab = sub; P.msg = ""; }
  else if (view === "sales-channels" && CHAN[sub]){ const S = chanState(); S.tab = sub; S.msg = ""; }
  else if (view === "profit-and-loss" && sub === "budget") ui.cmp = "bud";
}
function tabMenuHtml(m, here){
  const az = [...m.views].sort((a, b) => nameCmp(VIEWS[a], VIEWS[b])), favs = favReports();
  return az.map(k => favRow(k, here, favs.includes(k))).join("");
}
// A page with its star: in its menu and in Favourites.
// The favourite star: an outline when the page isn't a favourite, filled when it is.
const favStar = on => `<svg viewBox="0 0 24 24" width="18" height="18" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/></svg>`;
const favRow = (k, here, on) => `<div class="menu-row"><button data-act="go" data-view="${k}" ${here(k)}>${VIEWS[k]}</button><button class="fav${on ? " on" : ""}" data-act="fav-rep" data-view="${k}" aria-pressed="${on}" aria-label="${on ? "Remove" : "Add"} ${esc(VIEWS[k])} ${on ? "from" : "to"} favourites" title="${on ? "Remove from favourites" : "Add to favourites"}">${favStar(on)}</button></div>`;
/* Sidebar groups (Favourites, then each menu in TAB_MENUS) open as fly-out menus beside the sidebar: popovers made once, whose
   contents are redrawn, so a redraw (such as starring a report) doesn't close the open one. */
const SIDE_GROUPS = () => [{id:"favs", label:"Favourites", views:favReports()}, ...TAB_MENUS];
for (const id of ["favs", ...TAB_MENUS.map(m => m.id)]){
  const pop = document.createElement("div");
  pop.id = `side-${id}`; pop.className = "tab-pop side-pop"; pop.popover = "auto"; pop.setAttribute("role", "menu");
  pop.addEventListener("beforetoggle", e => { if (e.newState === "open") placeSideMenu(pop); });
  pop.addEventListener("toggle", e => {
    const head = document.querySelector(`[popovertarget="${pop.id}"]`);
    if (head) head.setAttribute("aria-expanded", String(e.newState === "open"));
    if (e.newState === "open"){ placeSideMenu(pop); const f = pop.querySelector('[aria-current="page"]') || pop.querySelector("button"); if (f) f.focus(); }
    else if (pop.contains(document.activeElement) && head) head.focus();
  });
  document.body.append(pop);
}
// Beside its heading: to the right of the sidebar, kept on screen.
function placeSideMenu(pop){
  const b = document.querySelector(`[popovertarget="${pop.id}"]`); if (!b) return;
  const r = b.getBoundingClientRect(), side = $("#side-wrap").getBoundingClientRect();
  const left = Math.min(side.right + 4, innerWidth - pop.offsetWidth - 8);
  pop.style.left = Math.max(8, left) + "px";
  pop.style.top = Math.max(8, Math.min(r.top - 4, innerHeight - pop.offsetHeight - 8)) + "px";
}
$("#side-wrap").addEventListener("scroll", () => { const m = document.querySelector(".side-pop:popover-open"); if (m) placeSideMenu(m); }, {passive:true});
function sideMenuHtml(g, here){
  if (g.id === "reports"){
    const favs = favReports();
    return `<button class="menu-all" data-act="go" data-view="reports" ${here("reports")}>All reports</button><div class="menu-groups">${REPORT_GROUPS.map(G =>
      `<div class="menu-group"><div class="menu-head">${esc(G.label)}</div>${G.views.map(k => favRow(k, here, favs.includes(k))).join("")}</div>`).join("")}</div>`;
  }
  if (g.id !== "favs") return tabMenuHtml(g, here);
  const favs = [...g.views].sort((a, b) => nameCmp(VIEWS[a], VIEWS[b]));
  return favs.length ? favs.map(k => favRow(k, here, true)).join("") : `<p class="side-empty">Star a page under Create, Reports or Settings to add it here. Custom reports are under Reports.</p>`;
}
function sideHeadHtml(g){
  const cur = g.views.includes(ui.view) && !!books, pop = $(`#side-${g.id}`), open = !!(pop && pop.matches(":popover-open"));
  return `<button class="side-head" popovertarget="side-${g.id}" aria-haspopup="menu" aria-expanded="${open}" ${cur ? 'aria-current="true"' : ""} ${sideMini() ? `title="${esc(g.label)}"` : ""}>${sideIcon(g.id)}<span class="side-label">${g.label}</span>${g.id === "favs" && g.views.length ? ` <span class="side-n">${g.views.length}</span>` : ""}<span class="caret" aria-hidden="true">▸</span></button>`;
}
function favToggle(v){
  if (!books || !menuOf(pageBase(v))) return;
  const f = favReports(), on = f.includes(v);
  books.favReports = on ? f.filter(x => x !== v) : [...f, v];
  if (!books.favReports.length) delete books.favReports;
  persist(); renderTabs();
  if (ui.view === "home" || ui.view === "favourites" || HUB_OF[ui.view]) render();
  setStatus(on ? `Removed ${pageName(v)} from favourites.` : `Added ${pageName(v)} to favourites.`);
  const open = document.querySelector(".side-pop:popover-open"), b = open && (open.querySelector(`[data-act="fav-rep"][data-view="${v}"]`) || open.querySelector("button")); if (b) b.focus();
  if (open) placeSideMenu(open);
  if (!open){ const s = document.querySelector(`#main .rep-card [data-act="fav-rep"][data-view="${v}"]`); if (s) s.focus(); }
}
/* Sidebar icons (24px line drawings in the text colour), one for each view outside a menu and each heading. */
const SIDE_ICONS = {
  home:'<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
  favs:'<path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  create:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/>',
  reports:'<path d="M3 20h18M6 16v-5M11 16V6M16 16v-8"/>',
  receivables:'<path d="M12 3v11M7.5 9.5L12 14l4.5-4.5"/><path d="M4 16v4h16v-4"/>',
  payables:'<path d="M12 14V3M7.5 7.5L12 3l4.5 4.5"/><path d="M4 16v4h16v-4"/>',
  "bank-import":'<path d="M3 9l9-5 9 5"/><path d="M5 10v7M9.7 10v7M14.3 10v7M19 10v7M3 20h18"/>',
  inventory:'<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  "payroll":'<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M18.5 7v10M20.5 9.2c-.3-.8-1.1-1.2-2-1.2-1.1 0-2 .6-2 1.5s.9 1.3 2 1.5 2 .6 2 1.5-.9 1.5-2 1.5c-.9 0-1.7-.4-2-1.2"/>',
  budgets:'<circle cx="12" cy="12" r="9"/><path d="M12 3v9h9"/><path d="M12 12l6.4 6.4"/>',
  planning:'<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/><path d="M16 7h4v4"/>',
  royalties:'<circle cx="12" cy="9" r="5.5"/><path d="M8.6 13.4L7 21l5-2.8 5 2.8-1.6-7.6"/>',
  "sales-channels":'<path d="M4 4h16v6H4zM4 14h7v6H4zM15 14h5v6h-5"/><path d="M7 7h.01M7 17h.01"/>',
  "fixed-assets":'<rect x="4" y="3" width="11" height="18" rx="1"/><path d="M15 9h4a1 1 0 0 1 1 1v11M2 21h20M8 7h3M8 11h3M8 15h3M17.5 13h0M17.5 17h0"/>',
  "month-end-close":'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8.5l1.5 1.5L12 7.5M8 14.5l1.5 1.5 2.5-2.5M14.5 9h2M14.5 15h2"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
};
const sideIcon = k => `<svg class="side-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SIDE_ICONS[k] || '<circle cx="12" cy="12" r="8"/>'}</svg>`;
/* Collapsing the sidebar to its icons: a choice for this browser (localStorage), on screens wide enough for the sidebar. */
const SIDE_MINI_KEY = "ledger-side-mini";
function sideMini(){ try { return localStorage.getItem(SIDE_MINI_KEY) === "1"; } catch (e){ return false; } }
function setSideMini(on){
  try { if (on) localStorage.setItem(SIDE_MINI_KEY, "1"); else localStorage.removeItem(SIDE_MINI_KEY); } catch (e){}
  closeTabMenus(); renderTabs();
  const b = $("#side-collapse"); if (b) b.focus();
}
/* The sidebar: each view, Favourites under Home, and each menu in TAB_MENUS as a heading that opens its fly-out menu. */
function renderTabs(){
  const here = k => ui.view === k && books ? 'aria-current="page"' : "";
  const groups = SIDE_GROUPS(), favs = groups[0], mini = sideMini();
  document.body.classList.toggle("side-mini", mini);
  const cb = $("#side-collapse");
  if (cb){ cb.setAttribute("aria-pressed", String(mini)); cb.setAttribute("aria-label", mini ? "Expand the sidebar" : "Collapse the sidebar to icons"); cb.title = mini ? "Expand the sidebar" : "Collapse the sidebar";
    cb.innerHTML = `<svg class="side-ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${mini ? '<path d="M6 6l6 6-6 6M13 6l6 6-6 6"/>' : '<path d="M18 6l-6 6 6 6M11 6l-6 6 6 6"/>'}</svg><span class="side-label">Collapse</span>`; }
  // Home and Favourites first; then the other views and the menu headings, A to Z.
  const item = k => `<button class="side-item" data-act="go" data-view="${k}" ${here(k)} ${mini ? `title="${esc(VIEWS[k])}"` : ""}>${sideIcon(k)}<span class="side-label">${VIEWS[k]}</span></button>`;
  // No fly-outs: Favourites, Create, Reports and Settings each open a page listing their pages, and stay marked on any of them.
  const hubItem = (view, label, ico, on) => `<button class="side-item" data-act="go" data-view="${view}" ${on && books ? 'aria-current="page"' : ""} ${mini ? `title="${esc(label)}"` : ""}>${sideIcon(ico)}<span class="side-label">${esc(label)}</span></button>`;
  const hubs = ["home", "favourites", ...Object.keys(HUB_OF)];
  const rest = [...Object.keys(VIEWS).filter(k => !hubs.includes(k) && !menuOf(k)).map(k => ({label:VIEWS[k], html:item(k)})), ...TAB_MENUS.map(m => ({label:m.label, html:hubItem(m.views[0], m.label, m.id, menuOf(ui.view) === m)}))];
  $("#tabs").innerHTML = item("home") + hubItem("favourites", "Favourites", "favs", ui.view === "favourites") + rest.sort((a, b) => nameCmp(a.label, b.label)).map(x => x.html).join("");
  for (const g of groups){ const pop = $(`#side-${g.id}`); if (pop) pop.innerHTML = sideMenuHtml(g, here); }
  $("#side-wrap").hidden = !books; $("#gsearch").hidden = !books; $("#nav-toggle").hidden = !books;
  if (!books) navOpen(false);
  const cur = $("#tabs").querySelector('[aria-current="page"]'); if (cur) cur.scrollIntoView({block:"nearest"});
  requestAnimationFrame(setTopH);
  let sub = "Ledger";
  if (books){ const fi = fiscalInfo(TODAY); sub = `${fi.fy.label}, period ${fi.period}, week ${fi.week}`; }
  $("#brand").innerHTML = !books ? "Ledger" : `<select class="co-switch" data-cosw aria-label="Company: switch to another company or add one" title="Switch company">${sortByName(coReg ? coReg.list.map(c => c.id === coId ? {...c, name:books.company} : c) : [{id:coId, name:books.company}]).map(c => `<option value="${c.id}" ${c.id === coId ? "selected" : ""}>${esc(c.id === coId ? books.company : c.name)}</option>`).join("")}<option disabled>────</option><option value="__add">Add a company…</option><option value="__manage">Manage companies…</option></select><small>${esc(sub)}</small>`;
}
function render(){
  applyCats();
  renderTabs();
  const main = $("#main");
  if (!books || ui.addingCompany){ main.innerHTML = welcome(); return; }
  auditSync();
  const v = ui.view;
  // Opening the activity behind an amount changes the report filters; put them back when leaving the general ledger, however it's left.
  if (v !== "general-ledger" && ui.gl && ui.gl.restore){ Object.assign(ui, ui.gl.restore); delete ui.gl.restore; ui.gl.back = ""; }
  if (roleBlocked(v)) main.innerHTML = roleBlockedHtml(v);
  else if (v === "journal") main.innerHTML = renderJournal();
  else if (v === "accounts") main.innerHTML = renderAccounts();
  else if (v === "setup") main.innerHTML = renderSetup();
  else if (v === "locations") main.innerHTML = renderDims("loc");
  else if (v === "departments") main.innerHTML = renderDims("dept");
  else if (v === "calendar") main.innerHTML = renderCalendar();
  else if (v === "home") main.innerHTML = renderHome();
  else if (v === "general-ledger") main.innerHTML = mbNote() + withBook(renderGL);
  else if (v === "bank-import") main.innerHTML = `<div class="stack">${bankTabs()}${ui.bankTab === "rec" ? renderRecon() : ui.bankTab === "dep" ? renderDeposits() : renderBank()}</div>`;
  else if (v === "health-check") main.innerHTML = renderHealth();
  else if (v === "ratios") main.innerHTML = renderRatios();
  else if (v === "time") main.innerHTML = renderTime();
  else if (v === "projects") main.innerHTML = renderProjects();
  else if (v === "payroll") main.innerHTML = renderPayroll();
  else if (v === "receipts") main.innerHTML = renderReceipts();
  else if (v === "roles") main.innerHTML = renderRoles();
  else if (v === "reclassify") main.innerHTML = renderReclassify();
  else if (v === "merge") main.innerHTML = renderMerge();
  else if (v === "custom-report") main.innerHTML = renderCustomReport();
  else if (v === "saved-reports") main.innerHTML = renderSavedReports();
  else if (HUB_OF[v] || v === "favourites") main.innerHTML = renderHub(v);
  else if (v === "versions") main.innerHTML = renderVersions();
  else if (v === "inventory") main.innerHTML = renderInventory();
  else if (v === "documents") main.innerHTML = renderDocs();
  else if (v === "sales-tax") main.innerHTML = renderSalesTax();
  else if (v === "budgets") main.innerHTML = renderBudgets();
  else if (v === "audit-log") main.innerHTML = renderHistory();
  else if (v === "recurring") main.innerHTML = renderRecurring();
  else if (v === "fixed-assets") main.innerHTML = renderFixedAssets();
  else if (v === "cash-forecast") main.innerHTML = renderForecast();
  else if (v === "inventory-ledger") main.innerHTML = renderInvLedger();
  else if (v === "lot-tracking") main.innerHTML = renderLots();
  else if (v === "batch-entry") main.innerHTML = renderBatchEntry();
  else if (v === "royalty-report") main.innerHTML = renderRoyalty();
  else if (v === "inventory-valuation") main.innerHTML = renderInvValuation();
  else if (v === "sales-report") main.innerHTML = renderSalesReport();
  else if (v === "orders") main.innerHTML = renderOrders();
  else if (v === "month-end-close") main.innerHTML = renderClose();
  else if (X.view[v]) main.innerHTML = X.view[v]();
  else if (v === "receivables" || v === "payables"){
    const sub = v === "receivables" ? "ar" : "ap", sv = (ui.subView || {})[sub];
    main.innerHTML = `<div class="sub-wrap">${subTabs(sub)}</div>` + (sv === "ledger" ? renderSubledger(sub) : sv === "parties" ? renderParties(sub) : sv === "pay" ? renderCash(sub) : sv === "statements" && sub === "ar" ? renderStatements() : sv === "t1099" && sub === "ap" ? renderT1099()
      : sv === "coll" && sub === "ar" ? renderCollections() : sv === "rem" && sub === "ar" ? renderReminders() : sv === "pp" ? renderPrepay(sub) : sv === "batch" && sub === "ap" ? renderBatchPay() : sv === "appr" && sub === "ap" ? renderApprovals() : periodBar(true, true) + (sub === "ar" && ui.wo ? `<div class="sub-wrap">${renderWriteOff()}</div>` : "") + renderSub(sub));
    if (sv === "pay") updateCashTotals();
  }
  else {
    // Budgets exist only for the P&L; the balance sheet and cash flow show no comparison while Budget is chosen.
    const keep = ui.cmp; if ((keep === "bud" && v !== "profit-and-loss") || v === "trial-balance") ui.cmp = "";
    const body = () => v === "profit-and-loss" ? renderPL() : v === "balance-sheet" ? renderBS() : v === "trial-balance" ? renderTB() : renderCF();
    try { main.innerHTML = periodBar(v === "balance-sheet" || v === "trial-balance") + mbNote() + withBook(() => ui.basis === "cash" && (v === "profit-and-loss" || v === "balance-sheet") ? withCashBasis(body) : body()); }
    finally { ui.cmp = keep; }
  }
  if (svCan(v)) main.insertAdjacentHTML("afterbegin", svBar(v));
  main.insertAdjacentHTML("afterbegin", pageHead(v));
  const firstH = main.querySelector(".page-head ~ * h2, .page-head ~ h2");
  if (firstH && firstH.textContent.trim() === VIEWS[v]) firstH.remove();
  const rb = roleBanner(); if (rb){ const ph = main.querySelector(".page-head"); if (ph) ph.insertAdjacentHTML("afterend", rb); else main.insertAdjacentHTML("afterbegin", rb); }
  if (ui.wfNote){ const ph = main.querySelector(".page-head"), h = `<p class="msg bad" style="margin:0 0 12px">${esc(ui.wfNote)}</p>`; if (ph) ph.insertAdjacentHTML("afterend", h); else main.insertAdjacentHTML("afterbegin", h); ui.wfNote = ""; }
  const conf = dbxBanner(); if (conf){ const ph = main.querySelector(".page-head"); if (ph) ph.insertAdjacentHTML("afterend", conf); else main.insertAdjacentHTML("afterbegin", conf); }
  if (v === "inventory") invFolds(main);
  if (v === "setup") setupFolds(main);
  if (rcolCan(v)) rcolApply(main, v);
  clipHints(main, v);
  if (v === "journal") updateTotals();
  if (v === "budgets" || v === "forecasts") budRefresh();
  trackForms();
  addTopScrollbars();
}
// A table too wide for the page gets a second scrollbar above it, kept in step with the one below,
// so a big report can be scrolled sideways without first scrolling down to its end.
function addTopScrollbars(){
  for (const w of document.querySelectorAll("#main .st-wrap")){
    let top = w.previousElementSibling;
    if (!top || !top.classList.contains("x-top")){
      top = document.createElement("div"); top.className = "x-top"; top.setAttribute("aria-hidden", "true"); top.innerHTML = "<div></div>";
      w.before(top);
      top.addEventListener("scroll", () => { if (w.scrollLeft !== top.scrollLeft) w.scrollLeft = top.scrollLeft; }, {passive:true});
      w.addEventListener("scroll", () => { if (top.scrollLeft !== w.scrollLeft) top.scrollLeft = w.scrollLeft; }, {passive:true});
    }
    top.firstChild.style.width = w.scrollWidth + "px";
    top.hidden = w.scrollWidth <= w.clientWidth + 1;
  }
}
window.addEventListener("resize", addTopScrollbars);
function welcome(){
  const s = ui.setup || (ui.setup = {company:"", ...draftFromCal(null), locs:"01 Main location", depts:"201 Finance\n202 HR\n203 Operations\n204 Sales"});
  return `<section class="welcome">
    <h1>${books ? "Add a company" : "Set up your company"}</h1>
    <p>Name the company, choose its fiscal calendar, and list the locations and departments that every journal line will be tagged with. You can change any of this later under Settings, Company.</p>
    <div class="panel stack setup-form">
      <label><span class="lbl">Company name${REQ}</span><input data-s="company" value="${esc(s.company)}" placeholder="For example, Northfield Coffee Roasters"></label>
      ${calendarFields(s)}
      <div class="two">
        <label>Locations, one per line<textarea data-s="locs" rows="4">${esc(s.locs)}</textarea></label>
        <label>Departments, one per line<textarea data-s="depts" rows="4">${esc(s.depts)}</textarea></label>
      </div>
      <p class="hint" style="margin:0">Locations get a 2-digit code and departments a 3-digit one. Start a line with your own code, such as “01 Dallas Roastery” or “201 Finance”, or leave it out to number them automatically: locations from 01, departments from 201.</p>
      <div>
      </div>
      <p class="msg bad" id="setup-msg">${esc(s.msg || "")}</p>
      <div class="row"><button class="btn primary" data-act="create">Create company</button><button class="btn" data-act="create" data-import="1">Create company and import entries</button>${books ? `<button class="btn" data-act="co-cancel">Cancel</button>` : ""}</div>
    </div>
    <p class="hint" style="margin-top:16px">Just looking around? <button class="linkish" data-act="sample">${books ? "Add the sample company" : "Explore a sample company"}</button> instead.</p>
    ${!books ? `<p class="hint" style="margin-top:8px">Already keep your books in Dropbox? <button class="linkish" data-act="dbx-setup">Connect Dropbox</button> to load them here.</p>
    ${ui.dbxWelcome || dbxState.err || dbxOn() ? `<div style="margin-top:12px">${dbxPanel()}</div>` : ""}` : ""}
  </section>`;
}
const parseDimLine = t => { const m = t.match(/^(\d{2,3})\s+(.+)$/); return m ? {code:m[1], name:m[2].trim()} : {code:"", name:t}; };
const splitLines = t => [...new Set(String(t || "").split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
async function createCompany(thenImport){
  const s = ui.setup, locs = splitLines(s.locs), depts = splitLines(s.depts);
  const codes = [...locs, ...depts].map(parseDimLine).map(x => x.code).filter(Boolean);
  s.msg = !s.company.trim() ? "Enter the company name." : calProblem(s) || (!locs.length ? "Add at least one location." : !depts.length ? "Add at least one department." : new Set(codes).size !== codes.length ? "Two locations or departments share a code. Each code must be different." : "");
  if (s.msg){ render(); return; }
  const nb = {v:10, company:s.company.trim(), calendar:calFromDraft(s), accounts:withEbitda(structuredClone(DEFAULT_ACCOUNTS)), parties:[],
    locations:locs.map(parseDimLine).map(x => ({id:"l"+uid(), ...x})), departments:depts.map(parseDimLine).map(x => ({id:"d"+uid(), ...x})), categories:[], entries:[],
    ...(books && books.dateFormat ? {dateFormat:books.dateFormat} : {})};
  assignDimCodes(nb);
  await startNewCompany(nb);
  ui.setup = null; ui.draft = thenImport ? null : newDraft(); setPreset("ytd"); persist(); go("journal"); render();
  if (thenImport) openImport("je");
}
function presetRange(k){
  const fy = fiscalYearOf(TODAY), mo = fy.months.find(m => TODAY >= m.start && TODAY <= m.end) || fy.months[0];
  if (k === "month") return {from:mo.start, to:TODAY};
  if (k === "lastmonth"){ const p = monthMove(monthAt(TODAY), -1); return {from:p.start, to:p.end}; }
  if (k === "quarter") return {from:fy.months[Math.floor((mo.n - 1)/3)*3].start, to:TODAY};
  if (k === "year") return {from:fy.start, to:fy.end};
  if (k === "lastyear"){ const p = fiscalYearOf(addDays(fy.start, -1)); return {from:p.start, to:p.end}; }
  if (k === "all"){ const ds = books.entries.map(e => e.date); return {from: ds.length ? ds[0] : fy.start, to: ds.length && ds[ds.length-1] > TODAY ? ds[ds.length-1] : TODAY}; }
  return {from:fy.start, to:TODAY};
}
/* ---------- Page header ----------
   Every page but Home starts with its title and its main actions, then its tabs. Forms open on demand: the Journal and the
   invoices form are hidden while their draft is the untouched blank one (d.blank); the item, customer and vendor forms open with
   ui.fo[key] (foOpen, foSet). The first heading on the page is dropped when it only repeats the title. */
/* Row actions: the main action stays a button and the rest go in a "⋯" menu, a popover placed under its button (placeRowMenu).
   rmItem builds one menu item; items keep their data-act, so the usual click handling runs them. A status is a coloured pill
   (st-pill: ok, warn, bad, muted). */
let rmSeq = 0;
const rmItem = (act, id, label, extra = "", cls = "") => `<button ${cls ? `class="${cls}" ` : ""}data-act="${act}" data-id="${id}" ${extra}>${label}</button>`;
/* Read-only rows with an Edit button (accounts, locations, departments, categories, licensors, tax rates, rules and more):
   ui.rowEd {k, id, view, snap} is the one row being edited. It shows the fields, saved as each changes; Done closes it and
   Cancel puts back the lists in ROW_ED[k] as they were when Edit was chosen. Name-keyed rows follow a rename (rowEdRename). */
const ROW_ED = {acc:["accounts"], cat:["categories"], loc:["locations"], dept:["departments"], icat:["itemCats", "items"], coll:["itemColls", "items"],
  lic:["licensors", "items"], lterm:["licensors"], tax:["taxRates"], rule:["bankRules"], facat:["faCats"], cfd:["customFields"], svr:["savedViews"]};
const rowEdOn = (k, id) => !!(ui.rowEd && ui.rowEd.view === ui.view && ui.rowEd.k === k && keyOf(String(ui.rowEd.id)) === keyOf(String(id)));
function rowEdStart(k, id){
  const snap = {}; for (const key of ROW_ED[k] || []) snap[key] = books[key] === undefined ? undefined : JSON.parse(JSON.stringify(books[key]));
  // Renaming a licensor also renames it on royalty bills.
  if (k === "lic") snap.roy = Object.fromEntries(books.entries.filter(e => e.roy).map(e => [e.id, e.roy.lic]));
  ui.rowEd = {k, id, view:ui.view, snap};
}
function rowEdCancel(){
  const R = ui.rowEd; ui.rowEd = null; if (!R) return;
  for (const [key, v] of Object.entries(R.snap)) if (key !== "roy"){ if (v === undefined) delete books[key]; else books[key] = v; }
  if (R.snap.roy) for (const e of books.entries) if (e.roy && R.snap.roy[e.id] != null) e.roy.lic = R.snap.roy[e.id];
  if (R.k === "cat") applyCats();
  persist();
}
const rowEdRename = (k, old, v) => { if (ui.rowEd && ui.rowEd.k === k && keyOf(String(ui.rowEd.id)) === keyOf(String(old))) ui.rowEd.id = v; };
const rowEdTr = (k, id, cls = "") => `<tr class="${[cls, rowEdOn(k, id) ? "row-ed" : ""].filter(Boolean).join(" ")}">`;
// The last cell: Edit (and a ⋯ menu for the rest), or Cancel and Done on the row being edited.
// edExtra: more buttons shown beside Cancel and Done while the row is being edited (such as Delete).
function rowEdCell(k, id, name, more = [], editLabel = "Edit", edExtra = ""){
  if (rowEdOn(k, id)) return `<td class="amt row-ed-acts"><span class="row-acts">${edExtra}<button class="btn mini-btn" data-act="row-ed-cancel">Cancel</button><button class="btn mini-btn primary" data-act="row-ed-done">Done</button></span></td>`;
  return `<td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="row-ed" data-k="${k}" data-id="${esc(id)}" aria-label="${editLabel} ${esc(name)}">${editLabel}</button>`, more, `More actions for ${name}`)}</td>`;
}
// Delete for a name list's row being edited: a two-step button when nothing uses the name, otherwise why it can't go.
const rowEdDel = (act, name, used, what = "item") => used
  ? `<span class="hint" style="white-space:nowrap">Used by ${used} ${used === 1 ? what : what + "s"}, so it can’t be deleted</span>`
  : `<button class="btn mini-btn danger" data-act="${act}" data-name="${esc(name)}" data-confirm="Delete ${esc(name)}?">Delete</button>`;
// For a name in use, instead of Delete: move every item using it to another name, then delete it.
const rowEdMove = (kind, name, used, others, what = "item") => !others.length
  ? `<span class="hint" style="white-space:nowrap">Used by ${used} ${used === 1 ? what : what + "s"}. Add another to move ${used === 1 ? "it" : "them"} to, then delete this one.</span>`
  : `<label class="mv-to"><span class="hint">Move ${used === 1 ? `its ${what}` : `its ${used} ${what}s`} to</span><select data-mv="${kind}" aria-label="Move the ${what}s using ${esc(name)} to"><option value="">Choose…</option>${others.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("")}</select></label><button class="btn mini-btn danger" data-act="mv-del" data-k="${kind}" data-name="${esc(name)}" data-confirm="1">Move and delete</button>`;
const roNone = (v, none = "None") => v || v === 0 ? esc(String(v)) : `<span class="hint">${none}</span>`;
function rowMenu(main, more, label = "More actions"){
  const items = more.filter(Boolean); if (!items.length) return main || "";
  const id = "rm" + (++rmSeq);
  return `<span class="row-acts">${main || ""}<button class="btn mini-btn more-btn" popovertarget="${id}" aria-haspopup="menu" aria-label="${esc(label)}" title="${esc(label)}">⋯</button><div id="${id}" class="tab-pop row-pop" popover role="menu">${items.join("")}</div></span>`;
}
function placeRowMenu(pop){
  const b = $(`[popovertarget="${pop.id}"]`); if (!b) return;
  const r = b.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  pop.style.left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)) + "px";
  pop.style.top = (r.bottom + 4 + h > innerHeight && r.top - 4 - h > 0 ? r.top - 4 - h : r.bottom + 4) + "px";
}
for (const ev of ["beforetoggle", "toggle"]) document.addEventListener(ev, e => {
  const p = e.target; if (e.newState !== "open" || !p.classList || !p.classList.contains("row-pop")) return;
  placeRowMenu(p);
  // Opened from the keyboard, the first item takes the focus; opened with a mouse or finger, nothing is highlighted.
  if (ev === "toggle" && Date.now() - rmPointerAt > 600){ const f = p.querySelector("button"); if (f) f.focus({preventScroll:true}); }
}, true);
let rmPointerAt = 0;
document.addEventListener("pointerdown", () => { rmPointerAt = Date.now(); }, true);
// A row menu closes when the page or a table scrolls, since it would no longer sit by its row.
document.addEventListener("scroll", e => { const m = document.querySelector(".row-pop:popover-open"); if (m && !m.contains(e.target)) m.hidePopover(); }, {capture:true, passive:true});
const stPill = (text, k = "", title = "") => `<span class="st-pill${k ? " " + k : ""}"${title ? ` title="${esc(title)}"` : ""}>${esc(text)}</span>`;
const foOpen = k => !!(ui.fo && ui.fo[k]);
function foSet(k, on){ ui.fo = {...(ui.fo || {}), [k]:on}; }
function pageActions(v){
  const b = (act, label, primary, extra = "") => `<button class="btn${primary ? " primary" : ""}" data-act="${act}" ${extra}>${label}</button>`;
  // While a form holds an entry in progress or an entry being changed, the header has no New buttons that would throw it away.
  if (X.pageActs[v]) return X.pageActs[v](b);
  if (v === "journal") return ui.draft && !ui.draft.blank ? "" : b("j-new", "New journal entry", true);
  if (v === "documents") return ui.doc && ui.doc.id ? "" : b("doc-new", "New invoice", true, 'data-v="ar"') + b("doc-new", "New bill", false, 'data-v="ap"') + b("doc-new", "New credit note", false, 'data-v="cn"') + b("doc-new", "New vendor credit", false, 'data-v="dn"') + b("doc-new", "New sales receipt", false, 'data-v="sr"');
  if (v === "receivables") return b("home", "New invoice", true, 'data-v="new-inv"') + b("party-new", "New customer", false, 'data-sub="ar"');
  if (v === "payables") return b("home", "New bill", true, 'data-v="new-bill"') + b("party-new", "New vendor", false, 'data-sub="ap"');
  if (v === "inventory") return foOpen("item") && invState().tab === "items" ? "" : b("item-new", "New item", true);
  if (v === "orders"){ const S = ordState(); if (S.tab === "po") S.tab = "qt"; return S.form && S.form.kind !== "po" ? "" : b("ord-new", `New ${ORD[S.tab].label.toLowerCase()}`, true); }
  if (v === "fixed-assets") return ui.faForm || (ui.faTab || "register") !== "register" ? "" : b("fa-new", "Add a fixed asset", true);
  if (svCan(v)) return (v === "custom-report" ? b("cr-csv", "Download CSV", false) : "") + (ui.svNew && ui.svNew.view === v ? "" : b("sv-new", "Save as custom report", false));
  if (v === "ratios") return b("rat-csv", "Download CSV", false);
  if (v === "custom-report") return b("cr-csv", "Download CSV", false);
  if (v === "projects") return prjState().form ? "" : b("prj-new", "New project", true);
  if (v === "payroll") return payActions(b);
  if (v === "receipts") return `<label class="btn primary">Add receipts<input type="file" hidden multiple accept="image/*" data-rcpt-file></label>`;
  if (v === "time") return tmState().form ? "" : b("tm-new", "Log time", true, 'data-v="time"') + b("tm-new", "Log mileage", false, 'data-v="miles"');
  if (v === "month-end-close") return b("cl-edit", ui.close && ui.close.edit ? "Done editing" : "Edit steps", false);
  return "";
}
// On a phone, a header with more than two buttons shows one "New" menu holding them instead.
function pageHead(v){
  if (v === "home" || !VIEWS[v]) return "";
  const acts = pageActions(v), n = (acts.match(/<button/g) || []).length, id = "pm" + (++rmSeq);
  const phone = n > 2 ? `<div class="page-acts phone"><button class="btn primary" popovertarget="${id}" aria-haspopup="menu">New<span class="caret" aria-hidden="true"> ▾</span></button><div id="${id}" class="tab-pop row-pop" popover role="menu">${acts.replace(/class="btn( primary)?" /g, "")}</div></div>` : "";
  const bk = navFrom(), m = menuOf(v), crumb = bk ? `<button class="linkish page-crumb" data-act="nav-back">‹ Back to ${esc(bk.name)}</button>` : m && m.views[0] !== v ? `<button class="linkish page-crumb" data-act="go" data-view="${m.views[0]}">‹ ${esc(m.label)}</button>` : "";
  const help = typeof hpOpen === "function" ? `<button class="help-btn" data-act="help" data-view="${v}" aria-label="Help for ${esc(VIEWS[v])}" title="Help for this page">?</button>` : "";
  return `<header class="page-head">${crumb}<div class="page-title"><h1>${esc(VIEWS[v])}</h1>${help}</div>${acts ? `<div class="page-acts${phone ? " desk" : ""}">${acts}</div>${phone}` : ""}</header>`;
}
// A list with nothing in it yet: what it is for and the first thing to do.
const emptyState = (title, text, acts = "") => `<div class="empty-state"><strong>${title}</strong>${text ? `<p>${text}</p>` : ""}${acts ? `<div class="row">${acts}</div>` : ""}</div>`;
// Long instructions at the top of a panel show one line, with "How this works" to read the rest. Opened ones stay open
// (ui.hintsOpen, by page and opening words).
function clipHints(main, v){
  if (v === "home") return;
  const open = ui.hintsOpen || (ui.hintsOpen = new Set());
  for (const p of main.querySelectorAll(".panel > p.hint")){
    if (p !== p.parentElement.querySelector(":scope > p.hint") || p.offsetParent === null) continue;
    const key = v + "|" + p.textContent.trim().slice(0, 60);
    p.classList.add("hint-clip");
    if (p.scrollHeight <= p.clientHeight + 2){ p.classList.remove("hint-clip"); continue; }
    const b = document.createElement("button"); b.type = "button"; b.className = "linkish hint-more";
    const set = on => { p.classList.toggle("open", on); b.textContent = on ? "Show less" : "ⓘ How this works"; b.setAttribute("aria-expanded", String(on)); };
    set(open.has(key));
    b.addEventListener("click", () => { const on = !p.classList.contains("open"); if (on) open.add(key); else open.delete(key); set(on); });
    p.after(b);
  }
}
// Money for Home and the lists: brackets for negatives, and the currency symbol when the company shows it (Settings, Company).
const cur = c => { const s = (books && books.curSym ? curSymbol() : "") + NF.format(Math.abs(c || 0) / 100); return c < 0 ? `(${s})` : s; };
// Opens a form that appears on demand: scrolls to it and puts the cursor in its first field.
function foFocus(sel){ setTimeout(() => { const f = $(sel); if (!f) return; f.scrollIntoView({block:"start", behavior:"smooth"}); const i = f.querySelector("input:not([type=hidden]):not([type=checkbox]), select, textarea"); if (i) i.focus({preventScroll:true}); }, 30); }
// Opening a report starts from the defaults: this period, all locations and departments, no comparison, detail view.
// The royalty report lives under Royalties but behaves like the other reports (defaults, saved views).
const isReport = v => v === "royalty-report" || v === "budget-scenarios" || v === "demand-plan" || (TAB_MENUS.find(m => m.id === "reports") || {views:[]}).views.includes(v);
// Every report's default view. The other reports' filters (forecast, inventory, sales, royalties) go back to theirs too;
// the custom report builder keeps what's being built.
function reportDefaults(){ ui.loc = ""; ui.nzOnly = false; ui.dept = ""; ui.cmp = ""; ui.plView = "detail"; ui.budBy = ""; ui.basis = ""; ui.book = ""; ui.gl = null; ui.svCur = null; for (const k of ["fc", "invl", "ival", "sr", "roy", "lots"]) ui[k] = null; setPreset("month"); }
/* Moving to another page from the sidebar leaves every page to open fresh next time: forms and changes not yet saved
   are dropped (a customer, vendor or settings row being edited goes back to how it was when Edit was chosen), and each
   page lands on its default tab. Reports reset through reportDefaults. Saved work is untouched. */
const LEAVE_KEYS = ["accQ", "colOpen", "colAdd", "draft", "accCopy", "partyCopy", "itemCopy", "doc", "docDone", "docView", "docShown", "docQ", "docFilter", "subView", "partyMsg", "partyOpen", "pEdit", "pInact", "rowEd", "cash", "pp", "ppMsg", "wo",
  "fo", "folds", "itemOpen", "itemMsg", "itemCatNew", "itemUnitNew", "itemCollNew", "itemLicNew", "itemCatMsg", "itemCollMsg", "licMsg", "licTermMsg", "unitMsg", "dimMsg", "accMsg",
  "faForm", "faFormMsg", "faMsg", "faCatMsg", "faTab", "recForm", "recMsg", "rec", "bank", "bankTab", "bankShown", "budEdit", "budId", "budNew", "budMsg", "budUp", "tax", "cf",
  "brandMsg", "lockMsg", "lockPick", "restore", "rcptMsg", "svMsg", "svNew", "mg", "rc", "ver", "dep", "bp", "tm", "prj", "pay", "ord", "inv", "invShown", "close", "rem", "stmt",
  "sl", "audShown", "audQ", "audK", "collAll", "notice", "calDraft", "hc", "docQ", "x"];
function leaveModule(){
  let changed = false;
  const E = ui.pEdit, p = E && partyById(E.id);
  if (p && E.snap && JSON.stringify(p) !== JSON.stringify(E.snap)){ for (const k of Object.keys(p)) delete p[k]; Object.assign(p, E.snap); changed = true; }
  if (ui.rowEd){ rowEdCancel(); changed = true; }
  dropCash(); dropDraft();
  if (ui.doc && ui.doc.att) dropAtts(ui.doc.att, (savedEntry({id:ui.doc.id}) || {}).att);
  for (const k of LEAVE_KEYS) delete ui[k];
  ui.filter = ""; ui.shown = 60; ui.flashId = null; ui.draft = null;
  if (changed) persist();
}
/* Unsaved work: each open form's state is compared with how it was when the form first drew (its baseline, kept per
   object), so a form that was opened but not changed doesn't count. Messages and status fields are left out. */
const unsavedBase = new WeakMap();
const formJson = o => JSON.stringify(o, (k, v) => ["msg", "done", "match", "blank", "matchOk", "licOk"].includes(k) ? undefined : v);
function openForms(){
  const S = (k, f) => ui[k] && ui[k][f];
  const docW = D => D ? (DOC_KINDS[D.kind] ? DOC_KINDS[D.kind].short.toLowerCase() : "document") : "";
  return [
    ui.draft && !ui.draft.blank && ["journal entry", ui.draft],
    ui.doc && !ui.doc.blank && [docW(ui.doc), ui.doc],
    ui.cash && [ui.cash.kind === "ap" ? "bill payment" : "customer payment", ui.cash],
    S("ord", "form") && ["order", ui.ord.form], S("pay", "form") && ["employee", ui.pay.form], S("pay", "run") && ["pay run", ui.pay.run],
    S("prj", "form") && ["project", ui.prj.form], S("tm", "form") && ["time or mileage entry", ui.tm.form],
    ui.faForm && ["fixed asset", ui.faForm], ui.recForm && ["recurring schedule", ui.recForm], ui.wo && ["write-off", ui.wo], ui.pp && ["deposit or prepayment", ui.pp],
    ...X.forms.flatMap(f => f() || []),
    ui.budEdit && ["budget", ui.budEdit], ui.inv && ui.inv.asm && ui.inv.asm.form && ["bill of materials", ui.inv.asm.form], ui.inv && ui.inv.asm && ui.inv.asm.build && ["build", ui.inv.asm.build],
  ].filter(Boolean);
}
function trackForms(){ for (const [, o] of openForms()) if (o && typeof o === "object" && !unsavedBase.has(o)) unsavedBase.set(o, formJson(o)); }
// What would be lost by leaving this page, as short names ("invoice", "customer changes"); empty when nothing is.
function unsavedList(){
  const out = [];
  for (const [w, o] of openForms()) if (unsavedBase.has(o) && unsavedBase.get(o) !== formJson(o)) out.push(w);
  const E = ui.pEdit, p = E && partyById(E.id);
  if (p && E.snap && JSON.stringify(p) !== JSON.stringify(E.snap)) out.push(`changes to ${p.name}`);
  if (ui.rowEd && Object.entries(ui.rowEd.snap).some(([k, v]) => k !== "roy" && JSON.stringify(books[k]) !== JSON.stringify(v))) out.push("changes to a settings row");
  const typed = sel => [...document.querySelectorAll(`#main ${sel} input:not([type=checkbox]):not([type=radio]):not([type=file]), #main ${sel} textarea`)].some(i => i.value.trim() && i.value !== i.defaultValue);
  if (typed("#party-add")) out.push(`new ${ui.view === "payables" ? "vendor" : "customer"}`);
  if (typed("#item-add")) out.push("new item");
  return [...new Set(out)];
}
// Asks before a sidebar move would drop unsaved work; go() runs the move when there's none or the person chooses to leave.
function leaveAsk(lost, attrs){
  const d = $("#ledger");
  d.innerHTML = `<div class="dlg-head"><h2>Leave without saving?</h2></div>
    <div class="dlg-body stack"><p style="margin:0">Your ${esc(gapList(lost))} ${lost.length === 1 && !/^changes/.test(lost[0]) ? "isn’t" : "aren’t"} saved. If you leave this page, ${lost.length === 1 && !/^changes/.test(lost[0]) ? "it" : "they"} will be lost.</p>
      <p style="margin:0"><b>Are you sure you want to leave?</b></p></div>
    <div class="dlg-foot"><button class="btn" data-act="leave-stay">Stay on this page</button><button class="btn primary danger-fill" data-act="leave-confirm" ${attrs}>Leave without saving</button></div>`;
  if (!d.open){ if (d.showModal) d.showModal(); else d.setAttribute("open", ""); }
  setTimeout(() => { const b = d.querySelector('[data-act="leave-stay"]'); if (b) b.focus(); }, 0);
}
window.addEventListener("beforeunload", ev => { if (books && unsavedList().length){ ev.preventDefault(); ev.returnValue = ""; } });
// A landing page (Create, Reports, Settings, or Favourites): each page as a card with what it's for and a star, in its
// groups, with a search box that filters the cards as you type.
function renderHub(hub){
  const favs = favReports(), nSaved = (books.savedViews || []).length;
  const groups = hub === "favourites" ? (favs.length ? [{label:"", views:[...favs].sort((a, b) => nameCmp(pageName(a), pageName(b)))}] : []) : [...HUB_OF[hub]].sort((a, b) => nameCmp(a.label, b.label)).map(G => ({...G, views:[...G.views].sort((a, b) => nameCmp(pageName(a), pageName(b)))}));
  const card = k => `<div class="rep-card" data-rep-q="${esc((pageName(k) + " " + pageDesc(k)).toLowerCase())}">
      <button class="rep-open" data-act="go" data-view="${k}"><b>${esc(pageName(k))}${k === "saved-reports" && nSaved ? ` <span class="side-n">${nSaved}</span>` : ""}</b><span>${esc(pageDesc(k))}</span></button>
      <button class="fav${favs.includes(k) ? " on" : ""}" data-act="fav-rep" data-view="${k}" aria-pressed="${favs.includes(k)}" aria-label="${favs.includes(k) ? "Remove" : "Add"} ${esc(pageName(k))} ${favs.includes(k) ? "from" : "to"} Favourites" title="${favs.includes(k) ? "Remove from favourites" : "Add to favourites"}">${favStar(favs.includes(k))}</button></div>`;
  return `<div class="stack">
    ${!groups.length ? emptyState("No favourites yet", "Star a page on any page of cards, such as Create, Reports, Receivables or Inventory, to keep it here and on Home.", `<button class="btn" data-act="go" data-view="reports">Go to Reports</button>`) : `
    <label class="rep-search"><span class="lbl">Find a page</span><input type="search" data-rep-search placeholder="${hub === "reports" ? "Search by name or what it shows, such as margin or stock" : "Search by name or what it’s for"}" autocomplete="off"></label>
    ${groups.map(G => `<section class="rep-group">${G.label ? `<h2>${esc(G.label)}</h2>` : ""}<div class="rep-grid">${G.views.map(card).join("")}</div></section>`).join("")}
    <p class="hint rep-none" hidden>Nothing matches. Try another word.</p>`}
    ${hub === "reports" ? `<p class="hint">The books health check is under Settings, and on the Month-end close checklist.</p>` : ""}
  </div>`;
}
function repFilter(q){
  q = String(q || "").trim().toLowerCase(); let any = false;
  document.querySelectorAll("#main .rep-group").forEach(g => { let n = 0; g.querySelectorAll(".rep-card").forEach(c => { const on = !q || q.split(/\s+/).every(w => c.dataset.repQ.includes(w)); c.hidden = !on; if (on) n++; }); g.hidden = !n; if (n) any = true; });
  const none = document.querySelector("#main .rep-none"); if (none) none.hidden = any;
}
function setPreset(k){ const r = presetRange(k); ui.from = r.from; ui.to = r.to; ui.preset = k; savePeriod(); }
function savePeriod(){ try { localStorage.setItem("ledger-period", JSON.stringify({from:ui.from, to:ui.to, preset:ui.preset, cmp:ui.cmp, pcmp:ui.pcmp, pn:ui.pn, pvar:ui.pvar, plView:ui.plView, budBy:ui.budBy})); } catch(e){} }
// Two pickers: Fiscal year and Fiscal month. Each option's value is a date range "start|end", so choosing either one sets
// the report dates. Switching year keeps the month that was chosen (period 3 stays period 3); otherwise it picks the full year.
function fiscalPickers(attr, from, to, asOf){
  const fy = fiscalYearOf(asOf ? to : from), match = m => asOf ? to === m.end : (from === m.start && to === m.end);
  const full = asOf ? to === fy.end : (from === fy.start && to === fy.end), mo = asOf && full ? null : fy.months.find(match);
  const hasYtd = TODAY >= fy.start && TODAY < fy.end, ytd = hasYtd && !mo && (asOf ? to === TODAY : (from === fy.start && to === TODAY));
  const curM = hasYtd && !asOf ? fy.months.find(m => TODAY >= m.start && TODAY < m.end) : null, ptd = !!curM && !mo && from === curM.start && to === TODAY;
  const first = fiscalYearOf(firstDate() < TODAY ? firstDate() : TODAY), last = fiscalYearOf(fiscalYearOf(TODAY).nextStart), years = [];
  for (let y = first; y.start <= last.start; y = fiscalYearOf(y.nextStart)) years.push(y);
  if (!years.some(y => y.start === fy.start)) years.push(fy);
  years.sort((a, b) => b.start.localeCompare(a.start));
  const range = r => `${r.start}|${r.end}`;
  const yOpts = years.map(y => `<option value="${range(mo ? y.months[mo.n - 1] : y)}" ${y.start === fy.start ? "selected" : ""}>${esc(y.label)}</option>`).join("");
  const mOpts = (!mo && !full && !ytd && !ptd ? `<option value="" selected disabled>Custom dates</option>` : "")
    + `<option value="${range(fy)}" ${full ? "selected" : ""}>Full year</option>`
    + (hasYtd ? `<option value="${fy.start}|${TODAY}" ${ytd ? "selected" : ""}>Year to date</option>` : "")
    + (curM ? `<option value="${curM.start}|${TODAY}" ${ptd ? "selected" : ""}>${esc(curM.label)} to date</option>` : "")
    + fy.months.map(m => `<option value="${range(m)}" ${mo === m ? "selected" : ""}>${esc(m.label)}: ${fmtDate(m.start,true)} to ${fmtDate(m.end,true)}</option>`).join("");
  return `<label>Fiscal year<select ${attr} aria-label="Fiscal year">${yOpts}</select></label><label>Fiscal month<select ${attr} aria-label="Fiscal month">${mOpts}</select></label>`;
}
function dimSelects(hideLoc, hideDept){
  return `${hideLoc ? "" : `<label>Location<select data-p="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${ui.loc===x.id?"selected":""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>`}
    ${hideDept ? "" : `<label>Department<select data-p="dept"><option value="">All departments</option>${[...books.departments].sort(byCodeStr).map(x => `<option value="${x.id}" ${ui.dept===x.id?"selected":""}>${esc(dimLabel(x))}</option>`).join("")}</select></label>`}`;
}
const PRESETS = [["month","This period"],["lastmonth","Last period"],["quarter","This quarter"],["ytd","Year to date"],["year","Full year"],["lastyear","Last year"],["all","All time"]];
// The same period buttons for a report that keeps its own dates (act "rep-preset"; key in ui): from and to, or a date in `asOf`.
function repPresets(key, F, asOf){
  const pre = PRESETS.filter(p => !(asOf && p[0] === "year")), on = (pre.find(([k]) => { const r = presetRange(k); return asOf ? F[asOf] === r.to : F.from === r.from && F.to === r.to; }) || [])[0];
  return `<div class="presets"><div class="seg-ctl" role="group" aria-label="Period">${pre.map(([k, l]) => `<button class="btn ${on === k ? "on" : ""}" data-act="rep-preset" data-key="${key}" data-as="${asOf || ""}" data-preset="${k}" aria-pressed="${on === k}">${l}</button>`).join("")}</div></div>`;
}
X.act["rep-preset"] = b => {
  const k = b.dataset.key, F = {invl:invlState, ival:ivalState, sr:srState, roy:royState, crp:() => crState().f}[k](), r = presetRange(b.dataset.preset);
  if (b.dataset.as) F[b.dataset.as] = r.to; else { F.from = r.from; F.to = r.to; }
  if (k === "roy") F.msg = null; if (k === "invl") F.shown = 1000;
  render();
};
function periodBar(asOf, noDims){
  const pre = asOf ? PRESETS.filter(p => p[0] !== "year") : PRESETS;
  const mode = ui.pcmp || "ly", opt = (v, l, cur) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`;
  const cmp = noDims || ui.view === "trial-balance" ? "" : `<label>Compare<select data-p="cmp">${[["","None"],["per","Periods"],["loc","Locations"],["dept","Departments"], ...(ui.view === "profit-and-loss" ? [["bud","Budget"]] : [])].map(([k,l]) => opt(k, l, ui.cmp || "")).join("")}</select></label>
    ${ui.cmp === "bud" ? (budgets().length ? `<label>Budget<select data-p="bud">${sortByName(budgets()).map(b => { const L = fiscalYearOf(b.fy).label; return opt(b.id, (b.name.includes(L) ? esc(b.name) : `${esc(b.name)}, ${esc(L)}`) + (b.fc ? " (forecast)" : ""), (budForReport() || {}).id); }).join("")}</select></label>`
      : `<button class="btn" data-act="go" data-view="budgets" style="align-self:end">Create a budget</button>`) : ""}
    ${ui.cmp === "bud" && budgets().length ? `<label>Columns<select data-p="budBy">${opt("", "Total", ui.budBy || "")}${opt("dept", "By department", ui.budBy || "")}${opt("loc", "By location", ui.budBy || "")}</select></label>` : ""}
    ${ui.cmp === "per" ? `<label>With<select data-p="pcmp">${Object.entries(PCMP).map(([k,l]) => opt(k, l, mode)).join("")}</select></label>
      ${mode === "trend" ? `<label>Periods<select data-p="pn">${[2,3,4,5,6,8,12].map(n => opt(n, n, +ui.pn || 3)).join("")}</select></label>`
        : `<label class="inline check"><input type="checkbox" data-p="pvar" ${ui.pvar !== false ? "checked" : ""}> Show change</label>`}` : ""}`;
  return `<div class="period">
    ${asOf ? "" : `<label>From${dateBox(`data-p="from"`, ui.from)}</label>`}
    <label>${asOf ? "As of" : "To"}${dateBox(`data-p="to"`, ui.to)}</label>
    ${fiscalPickers(`data-p="period"`, ui.from, ui.to, asOf)}
    ${noDims ? "" : dimSelects(colsBy() === "loc", colsBy() === "dept")}
    ${cmp}
    ${ui.view === "profit-and-loss" || ui.view === "balance-sheet" ? `<label>Basis<select data-p="basis">${opt("", "Accrual", ui.basis || "")}${opt("cash", "Cash", ui.basis || "")}</select></label>` : ""}
    ${mbBar()}
    ${ui.view === "profit-and-loss" ? `<label>View<select data-p="plView">${opt("detail", "Detail", ui.plView || "detail")}${opt("summary", "Summary", ui.plView || "detail")}</select></label>` : ""}
    ${["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance"].includes(ui.view) ? `<label class="inline check" style="align-self:end"><input type="checkbox" data-p="nzOnly" ${ui.nzOnly ? "checked" : ""}> Non-zero lines only</label>` : ""}
    <div class="presets"><div class="seg-ctl" role="group" aria-label="Period">${pre.map(([k,l]) => `<button class="btn ${ui.preset===k?"on":""}" data-act="preset" data-preset="${k}" aria-pressed="${ui.preset===k}">${l}</button>`).join("")}</div>
    ${!noDims && downloads ? `<button class="btn dl-btn" popovertarget="dl-menu">Download<span class="caret" aria-hidden="true">▾</span></button>
      <div id="dl-menu" class="tab-pop" popover aria-label="Download"><button data-act="st-xlsx">Excel (.xlsx)</button><button data-act="st-csv">CSV (.csv)</button><button data-act="st-pdf">PDF (.pdf)</button></div>` : ""}
    </div>
  </div>`;
}

