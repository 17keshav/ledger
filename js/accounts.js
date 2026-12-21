"use strict";
/* ---------- Accounts ---------- */
/* Header accounts nest: a header can sit under another header of the same section, as deep as wanted. Postings go only to
   regular accounts; a header's balance is the sum of every regular account anywhere beneath it. */
const acctKids = id => books.accounts.filter(a => a.parent === id);
// The header accounts above an account, nearest first (stopping at a loop, or a parent that's gone or isn't a header).
function acctAncestors(a){
  const out = [], seen = new Set([a.id]); let p = a.parent && acctById(a.parent);
  while (p && p.header && !seen.has(p.id)){ out.push(p); seen.add(p.id); p = p.parent && acctById(p.parent); }
  return out;
}
// Every regular account anywhere under a header.
function acctLeaves(h){
  const out = [], seen = new Set();
  const go = id => { if (seen.has(id)) return; seen.add(id); for (const k of acctKids(id)) if (k.header) go(k.id); else out.push(k); };
  go(h.id); return out;
}
// The headers an account can be filed under: same section, not itself, and for a header none of the headers beneath it.
const parentsFor = a => headersFor(a.cat).filter(h => h.id !== a.id && !(a.header && acctAncestors(h).some(x => x.id === a.id)));
function acctTreeOrder(){
  const acc = sortedAccounts(), kids = new Map(), top = [];
  for (const a of acc){
    const p = a.parent && acctById(a.parent);
    if (p && p.header && p.id !== a.id){ if (!kids.has(p.id)) kids.set(p.id, []); kids.get(p.id).push(a); } else top.push(a);
  }
  const out = [], seen = new Set();
  const walk = (a, depth) => { if (seen.has(a.id)) return; seen.add(a.id); out.push({a, depth}); for (const k of kids.get(a.id) || []) walk(k, depth + 1); };
  for (const t of top) walk(t, 0);
  for (const a of acc) if (!seen.has(a.id)) walk(a, 0);
  return out;
}
// Every account strictly by code, for the chart of accounts and its downloads, each with its depth under its headers.
const acctCodeOrder = () => { const d = new Map(acctTreeOrder().map(x => [x.a.id, x.depth])); return sortedAccounts().map(a => ({a, depth:d.get(a.id) || 0})); };
function balancesAt(date){
  const s = sums(d => d <= date, true), bal = {};
  for (const a of books.accounts) if (!a.header) bal[a.id] = nat(a, s[a.id] || 0);
  for (const a of books.accounts) if (a.header) bal[a.id] = acctLeaves(a).reduce((x, k) => x + (bal[k.id] || 0), 0);
  return bal;
}
const headersFor = cat => sortedAccounts().filter(h => h.header && secOf(h.cat) === secOf(cat));
// What the Tracking column says for an account: its subledger, intercompany side or EBITDA add-back.
const acctTrack = a => a.header ? "" : a.sub === "ar" ? "Customers" : a.sub === "ap" ? "Vendors" : a.ic ? `Intercompany ${CATS[a.cat].t === "asset" ? "receivable" : "payable"}` : a.ebitda && EBITDA_ROLES[a.ebitda] ? `EBITDA: ${EBITDA_ROLES[a.ebitda]}` : "";
function renderAccounts(){
  const bal = balancesAt(TODAY);
  const used = new Set(); for (const e of books.entries) for (const l of e.lines) used.add(l.a);
  for (const x of books.items || []) for (const k of ["inv", "sales", "cogs", "sold"]) if (x[k]) used.add(x[k]);
  if (isdSet().on) used.add(soldDefault());
  // A sales tax rate posts to its account, so that account can't be deleted while the rate exists.
  for (const r of taxRates()) if (r.acct) used.add(r.acct);
  // A budget amount belongs to its account, so an account with one can't be deleted while the budget exists.
  for (const bd of budgets()) for (const l of bd.lines) used.add(l.a);
  const hasKids = new Set(books.accounts.filter(a => a.parent).map(a => a.parent));
  const catOpts = sel => Object.entries(CATS).map(([k,c]) => `<option value="${k}" ${k===sel?"selected":""}>${esc(c.label)}</option>`).join("");
  // Strictly by code. A type's heading comes before each run of its accounts, so a code out of its usual range shows where it falls.
  // The search looks in the code, name, category, tracking and every header above an account; the row being edited always shows.
  const all = acctCodeOrder(), words = keyOf(ui.accQ).split(/\s+/).filter(Boolean);
  const hit = a => { const t = keyOf([a.code, a.name, CATS[a.cat].label, acctTrack(a), ...acctAncestors(a).map(acctLabel)].join(" ")); return words.every(w => t.includes(w)); };
  const shown = words.length ? all.filter(x => rowEdOn("acc", x.a.id) || hit(x.a)) : all;
  const runs = []; for (const x of shown){ const t = CATS[x.a.cat].t; if (!runs.length || runs[runs.length - 1].t !== t) runs.push({t, list:[]}); runs[runs.length - 1].list.push(x); }
  const rows = runs.map(({t, list}) => {
    return `<tr class="typehead"><td colspan="7">${TYPES.find(y => y[0] === t)[1]}</td></tr>` + list.map(({a, depth}) => !rowEdOn("acc", a.id) ? `${rowEdTr("acc", a.id, a.header ? "hrow" : "")}
      <td>${esc(a.code)}</td>
      <td class="nm-ro" style="padding-left:${6 + depth*18}px" title="${esc(a.name)}">${a.header ? `<b>${esc(a.name)}</b>` : esc(a.name)}</td>
      <td>${esc(CATS[a.cat].label)}</td>
      <td>${a.header ? `Header account${a.parent && acctById(a.parent) ? `, under ${esc(acctLabel(acctById(a.parent)))}` : ""}` : a.parent && acctById(a.parent) ? esc(acctLabel(acctById(a.parent))) : `<span class="hint">None</span>`}</td>
      <td>${esc(acctTrack(a))}</td>
      <td class="amt">${a.header ? `<strong>${money(bal[a.id]||0)}</strong>` : money(bal[a.id]||0)}</td>
      ${rowEdCell("acc", a.id, `${a.code} ${a.name}`, [rmItem("acc-copy", a.id, "Copy"), used.has(a.id) || hasKids.has(a.id) ? "" : rmItem("delacc", a.id, "Delete", "", "danger")])}
    </tr>` : `<tr class="row-ed${a.header ? " hrow" : ""}">
      <td><input class="code" data-acc="code" data-id="${a.id}" value="${esc(a.code)}" inputmode="numeric" maxlength="5" aria-label="Code of ${esc(a.name)}" title="Edit the 5-digit code"></td>
      <td style="padding-left:${6 + depth*18}px"><input class="nm" data-acc="name" data-id="${a.id}" value="${esc(a.name)}" title="${esc(a.name)}" aria-label="Name of account ${esc(a.code)}"></td>
      <td><select data-acc="cat" data-id="${a.id}" aria-label="Category of account ${esc(a.code)}">${catOpts(a.cat)}</select></td>
      <td>${a.header
        ? `<select data-acc="parent" data-id="${a.id}" aria-label="Type of account ${esc(a.code)}" title="A header groups sub-accounts and can’t be posted to"><option value="__header" ${a.parent ? "" : "selected"}>Header account, not under another</option>${parentsFor(a).length ? `<optgroup label="Header account under">${parentsFor(a).map(h => `<option value="${h.id}" ${a.parent === h.id ? "selected" : ""}>${esc(h.code)} ${esc(h.name)}</option>`).join("")}</optgroup>` : ""}<option value="__regular">Make it a regular account</option></select>`
        : `<select data-acc="parent" data-id="${a.id}" aria-label="Header for account ${esc(a.code)}"><option value="">None</option>${parentsFor(a).map(h => `<option value="${h.id}" ${a.parent===h.id?"selected":""}>${esc(h.code)} ${esc(h.name)}</option>`).join("")}<optgroup label="Change type"><option value="__header">Make it a header account</option></optgroup></select>`}</td>
      <td>${!a.header && subOk(a.cat) ? `<select data-acc="sub" data-id="${a.id}" aria-label="Subledger for account ${esc(a.code)}"><option value="">No subledger</option><option value="ar" ${a.sub==="ar"?"selected":""}>Customers</option><option value="ap" ${a.sub==="ap"?"selected":""}>Vendors</option><option value="ic" ${a.ic?"selected":""}>Intercompany ${CATS[a.cat].t === "asset" ? "receivable" : "payable"}</option></select>`
        : !a.header && CATS[a.cat].pl ? `<select data-acc="ebitda" data-id="${a.id}" aria-label="EBITDA add-back for account ${esc(a.code)}"><option value="">Not added back</option>${Object.entries(EBITDA_ROLES).map(([k,v]) => `<option value="${k}" ${a.ebitda===k?"selected":""}>EBITDA: ${v}</option>`).join("")}</select>` : ""}</td>
      <td class="amt">${a.header ? `<strong>${money(bal[a.id]||0)}</strong>` : money(bal[a.id]||0)}</td>
      ${rowEdCell("acc", a.id, a.name)}
    </tr>`).join("");
  }).join("");
  const allHeaders = sortedAccounts().filter(h => h.header), cp = ui.accCopy || null, cpFrom = cp && acctById(cp.from);
  return `<div class="stack">
    <div class="acc-top">
      <section class="panel"><details class="fold" data-fold="acc-add" ${foldOpen("acc-add") || cp ? "open" : ""}><summary><h2 style="display:inline">Add an account</h2></summary>
        <div class="stack" style="margin-top:10px">
        ${cpFrom ? `<p class="hint" style="margin:0">Copying <strong>${esc(cpFrom.code)} ${esc(cpFrom.name)}</strong>: its ${["category", cpFrom.parent ? "header" : "", !cpFrom.header && cpFrom.ebitda ? "EBITDA tracking" : ""].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1")}. Check the code and name, then add it. <button class="linkish" data-act="acc-copy-cancel">Cancel copy</button></p>` : ""}
        <label><span class="lbl">Code, 5 digits${REQ}</span><input id="na-code" inputmode="numeric" maxlength="5" placeholder="For example, 40300" value="${cp ? esc(cp.code) : ""}"></label>
        <label><span class="lbl">Name${REQ}</span><input id="na-name" placeholder="For example, Subscription revenue" value="${cp ? esc(cp.name) : ""}"></label>
        <label><span class="lbl">Category${REQ}</span><select id="na-cat">${catOpts(cp ? cp.cat : "income-rev")}</select></label>
        <label class="check"><input type="checkbox" id="na-header" ${cp && cp.header ? "checked" : ""}> Header account, to group sub-accounts</label>
        <label>Under header<select id="na-parent"><option value="">None</option>${allHeaders.map(h => `<option value="${h.id}" ${cp && cp.parent === h.id ? "selected" : ""}>${esc(h.code)} ${esc(h.name)}</option>`).join("")}</select></label>
        <div class="row"><button class="btn primary" data-act="addacc">Add account</button></div>
        <p class="msg bad" id="na-msg" style="font-size:.85rem;margin:0"></p>
        </div></details></section>
      ${categoriesPanel()}
    </div>
    <section class="panel">
      <div class="ent-head"><h2>Chart of accounts</h2>${downloads ? `<div class="row"><button class="btn" data-act="coa-xlsx">Download all (Excel)</button><button class="btn" data-act="coa-csv">Download CSV</button></div>` : ""}</div>
      <p class="hint">Choose Edit on a row to change its code, name, category, header or tracking; each change saves as you make it, and Cancel puts the account back as it was. Codes are 5 digits. Header accounts group sub-accounts on the statements and show their total; they can’t be posted to. Set an account’s header to file it under one, or pick Make it a header account in that dropdown to turn an account with nothing posted to it into a header. In Tracking, give a current asset or liability a subledger to track it by customer or vendor, or mark it as an intercompany receivable or payable, and mark interest, tax, depreciation and amortization accounts so the profit and loss can add them back to show EBITDA. Accounts with transactions or sub-accounts can’t be deleted. Balances are as of today.</p>
      ${ui.accMsg ? `<p class="msg bad" style="margin:0 0 10px">${esc(ui.accMsg)}</p>` : ""}
      <div class="row" style="margin:0 0 10px"><input type="search" data-accq value="${esc(ui.accQ || "")}" placeholder="Search code, name, category or header" aria-label="Search the chart of accounts" style="width:min(24em,100%)">${words.length ? `<span class="hint">${shown.length} of ${plural(all.length, "account", "accounts")}</span>` : ""}</div>
      <div class="row" style="justify-content:flex-end;margin:0 0 6px"><span class="hint" style="margin-right:auto">Drag the edge of a column heading to make it wider or narrower.</span>${acctColsCustom() ? `<button class="linkish" data-act="acct-cols-reset">Reset column widths</button>` : ""}</div>
      <div class="st-wrap accts-scroll scroll-keep" id="accts-scroll" tabindex="0" aria-label="Chart of accounts"><table class="accts rs" id="accts-table" style="width:${acctCols().reduce((x, w) => x + w, 0)}px"><colgroup>${acctCols().map(w => `<col style="width:${w}px">`).join("")}</colgroup>
        <thead><tr>${ACCT_COL_NAMES.map((n, i) => `<th${i === 5 ? ' class="amt"' : ""} title="${n}">${n}${i < ACCT_COL_NAMES.length - 1 ? `<button class="col-grip" data-grip="${i}" aria-label="Resize the ${n || "last"} column; use the left and right arrow keys" title="Drag to resize. Double-click to reset."></button>` : ""}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>${shown.length ? "" : `<p class="hint" style="margin:12px 6px">No account matches “${esc(ui.accQ.trim())}”.</p>`}</div>
    </section>
  </div>`;
}
// Column widths for the chart of accounts, in pixels, remembered in this browser.
const ACCT_COL_NAMES = ["Code","Name","Category","Header","Tracking","Balance",""];
const ACCT_COL_DEFAULT = [88, 240, 200, 240, 250, 120, 150], ACCT_COL_MIN = [64, 90, 90, 90, 90, 80, 150], ACCT_COL_KEY = "ledger-acct-cols";
let acctColsCache = null;
function acctCols(){
  if (acctColsCache) return acctColsCache;
  let w = null; try { w = JSON.parse(localStorage.getItem(ACCT_COL_KEY) || "null"); } catch(e){}
  acctColsCache = Array.isArray(w) && w.length === ACCT_COL_DEFAULT.length && w.every(Number.isFinite) ? w.map((x, i) => Math.max(ACCT_COL_MIN[i], Math.min(900, x))) : [...ACCT_COL_DEFAULT];
  return acctColsCache;
}
const acctColsCustom = () => acctCols().some((w, i) => w !== ACCT_COL_DEFAULT[i]);
function saveAcctCols(){ try { localStorage.setItem(ACCT_COL_KEY, JSON.stringify(acctCols())); } catch(e){} }
// Changes a column's width in place, without redrawing the page, so a drag stays smooth.
function setAcctCol(i, w){
  const cols = acctCols(); cols[i] = Math.round(Math.max(ACCT_COL_MIN[i], Math.min(900, w)));
  const t = $("#accts-table"); if (!t) return;
  t.querySelectorAll("col")[i].style.width = cols[i] + "px";
  t.style.width = cols.reduce((x, y) => x + y, 0) + "px";
}
let colDrag = null;
document.addEventListener("pointerdown", ev => {
  const g = ev.target.closest && ev.target.closest(".col-grip"); if (!g) return;
  ev.preventDefault();
  colDrag = {i:+g.dataset.grip, x:ev.clientX, w:acctCols()[+g.dataset.grip], g};
  g.classList.add("on"); document.body.classList.add("resizing");
  try { g.setPointerCapture(ev.pointerId); } catch(e){}
});
document.addEventListener("pointermove", ev => { if (colDrag) setAcctCol(colDrag.i, colDrag.w + ev.clientX - colDrag.x); });
const endColDrag = () => { if (!colDrag) return; colDrag.g.classList.remove("on"); document.body.classList.remove("resizing"); colDrag = null; saveAcctCols(); if (ui.view === "accounts") render(); };
document.addEventListener("pointerup", endColDrag);
document.addEventListener("pointercancel", endColDrag);
document.addEventListener("dblclick", ev => {
  const g = ev.target.closest && ev.target.closest(".col-grip"); if (!g) return;
  const i = +g.dataset.grip; setAcctCol(i, ACCT_COL_DEFAULT[i]); saveAcctCols(); render();
});
document.addEventListener("keydown", ev => {
  const g = ev.target.closest && ev.target.closest(".col-grip"); if (!g || (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight")) return;
  ev.preventDefault(); const i = +g.dataset.grip;
  setAcctCol(i, acctCols()[i] + (ev.key === "ArrowRight" ? 1 : -1) * (ev.shiftKey ? 50 : 10)); saveAcctCols();
});
function categoriesPanel(){
  const used = new Set(books.accounts.map(a => a.cat));
  const baseOpts = sel => BUILTIN.map(k => `<option value="${k}" ${k===sel?"selected":""}>${CATS[k].label}</option>`).join("");
  const open = foldOpen("acc-cats") || !!(ui.rowEd && ui.rowEd.k === "cat");
  return `<section class="panel"><details class="fold" data-fold="acc-cats" ${open ? "open" : ""}><summary><h2 style="display:inline">Categories</h2> <span class="hint">(${(books.categories || []).length} of your own)</span></summary>
    <div class="stack" style="margin-top:10px">
    <p class="hint" style="margin:0">A category decides where an account appears on the statements and cash flow. Add your own: each works like the built-in category you pick, and shows as its own group with a subtotal.</p>
    <table class="accts parties"><thead><tr><th>Category</th><th>Works like</th><th></th></tr></thead><tbody>
      ${(books.categories || []).map(c => rowEdOn("cat", c.id) ? `<tr class="row-ed"><td><input class="nm" data-catname="${c.id}" value="${esc(c.name)}" aria-label="Name of category ${esc(c.name)}"></td>
        <td><select data-catbase="${c.id}" aria-label="What ${esc(c.name)} works like">${baseOpts(c.base)}</select></td>
        ${rowEdCell("cat", c.id, c.name)}</tr>` : `<tr><td>${esc(c.name)}</td><td>${esc(CATS[c.base] ? CATS[c.base].label : "")}</td>
        ${rowEdCell("cat", c.id, c.name, [used.has(c.id) ? "" : rmItem("delcat", c.id, "Delete", "", "danger")])}</tr>`).join("")}
      ${BUILTIN.map(k => `<tr><td>${CATS[k].label}</td><td class="hint">${CAT_DESC[k]}</td><td></td></tr>`).join("")}
    </tbody></table>
    <div class="addrow" style="margin-top:4px"><label class="grow"><span class="lbl">New category${REQ}</span><input id="nc-name" placeholder="For example, Research and development"></label>
      <label><span class="lbl">Works like${REQ}</span><select id="nc-base">${baseOpts("exp-op")}</select></label>
      <button class="btn" data-act="addcat">Add category</button></div>
  </div></details></section>`;
}
function addAccount(){
  const code = $("#na-code").value.trim(), name = $("#na-name").value.trim(), cat = $("#na-cat").value, header = $("#na-header").checked, parent = $("#na-parent").value, msg = $("#na-msg");
  const ph = parent && acctById(parent);
  if (!code || !name){ msg.textContent = "Enter a code and a name."; return; }
  if (!ACCT_CODE.test(code)){ msg.textContent = "Account codes are 5 digits, such as 40300."; return; }
  if (books.accounts.some(a => a.code === code)){ msg.textContent = `Code ${code} is already in use.`; return; }
  if (ph && secOf(ph.cat) !== secOf(cat)){ msg.textContent = `${ph.name} groups ${CATS[ph.cat].label.toLowerCase()} accounts, so its sub-accounts need a category from the same section.`; return; }
  let id = (header ? "h" : "a") + code.replace(/[^\w-]/g,""); if (id.length < 2 || books.accounts.some(a => a.id === id)) id = "a" + uid();
  const src = ui.accCopy && acctById(ui.accCopy.from), eb = !header && src && src.ebitda && CATS[cat] && CATS[cat].pl ? src.ebitda : "";
  books.accounts.push({id, code, name, cat, ...(header ? {header:true} : {}), ...(ph ? {parent:ph.id} : {}), ...(eb ? {ebitda:eb} : {})}); ui.accCopy = null; ui.accQ = ""; persist(); render();
}

/* Boxes with their own scroll bar (.scroll-keep with an id, such as the chart of accounts list) keep their scroll position when
   the page is drawn again after a change. */
const scrollKeepRender = render;
render = function(){
  const keep = [...document.querySelectorAll(".scroll-keep[id]")].map(n => [n.id, n.scrollTop, n.scrollLeft]);
  const r = scrollKeepRender.apply(this, arguments);
  for (const [id, t, l] of keep){ const n = document.getElementById(id); if (n){ n.scrollTop = t; n.scrollLeft = l; } }
  return r;
};
// Copy (row menu): fills Add an account with the account's category, header and EBITDA tracking, the next free code after
// its own and its name with "(copy)". Subledger, intercompany and other special roles aren't copied.
function accNextCode(code){
  const used = new Set(books.accounts.map(a => a.code));
  for (let n = +code + 1; n <= 99999; n++){ const c = String(n).padStart(5, "0"); if (!used.has(c)) return c; }
  for (let n = +code - 1; n >= 10000; n--){ const c = String(n).padStart(5, "0"); if (!used.has(c)) return c; }
  return "";
}
X.act["acc-copy"] = b => {
  const a = acctById(b.dataset.id); if (!a) return;
  ui.accCopy = {from:a.id, code:accNextCode(a.code), name:`${a.name} (copy)`, cat:a.cat, header:!!a.header, parent:a.parent || ""};
  ui.rowEd = null; (ui.folds ||= {})["acc-add"] = true; render();
  const n = document.getElementById("na-name"); if (n){ n.closest("section").scrollIntoView({block:"nearest"}); n.focus(); n.select(); }
};
X.act["acc-copy-cancel"] = () => { ui.accCopy = null; render(); };
