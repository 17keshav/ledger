"use strict";
/* ---------- Getting started (Settings, view "getting-started"; names prefixed su) ----------
   The steps to set up a new company (SU_STEPS: id, title, what it's for, the page that does it, and an optional check of the
   books that marks it done by itself). books.setup {done {step: date}, skip {step: true}, hide} keeps what was ticked by hand,
   marked not needed, and whether the card on Home is hidden. Home shows progress and the next steps until every step is done
   or the card is hidden; the page lists them all. */
const SU_STEPS = [
  {id:"co", t:"Company details", d:"The company name printed on invoices and reports, the date format and the currency.", go:"setup"},
  {id:"cal", t:"Fiscal calendar", d:"When your fiscal year starts, and calendar months or 4-4-5 periods. Set this before entering anything, since closed periods can’t move.", go:"calendar"},
  {id:"acc", t:"Chart of accounts", d:"Rename, add or remove accounts to match how you report. Add your bank and credit card accounts here too.", go:"accounts"},
  {id:"dims", t:"Locations and departments", d:"Every line is tagged with one of each. Rename the defaults, or add your warehouses, stores and teams.", go:"locations"},
  {id:"tax", t:"Sales tax", d:"The rates you charge and the account they’re owed to. Skip it if you don’t collect sales tax.", go:"sales-tax", auto:() => taxRates().length > 0},
  {id:"open", t:"Opening balances", d:"What each account held on the day you start: a journal entry dated the day before, with open invoices and bills entered as invoices and bills so they can be paid.", go:"journal", auto:() => books.entries.some(e => !e.inv && !e.cn && !e.sr && !e.pay && !e.bank && e.lines.length > 2)},
  {id:"cust", t:"Customers", d:"Add them one at a time, or import a CSV file from the customer list.", go:"receivables:parties", auto:() => partiesOf("customer").length > 0},
  {id:"vend", t:"Vendors", d:"Add them one at a time, or import a CSV file from the vendor list.", go:"payables:parties", auto:() => partiesOf("vendor").length > 0},
  {id:"item", t:"Items", d:"What you sell and buy, with SKU, prices and the accounts each posts to. Bring in stock you already hold under Opening stock.", go:"inventory:items", auto:() => items().length > 0},
  {id:"brand", t:"Invoice styling", d:"Your logo, colour and a note on invoices.", go:"setup", auto:() => !!(books.brand && books.brand.logo)},
  {id:"users", t:"Users and roles", d:"Set an owner PIN and add the people who use these books, so a bookkeeper can’t delete entries or close the books.", go:"roles", auto:() => !!books.rolePin},
  {id:"backup", t:"Backups", d:"Connect Dropbox sync, or download a backup, so the books aren’t only in this browser.", go:"setup", auto:() => (typeof dbxOn === "function" && dbxOn()) || backupAt() > 0},
  {id:"inv", t:"Your first invoice", d:"Make one to see how it posts, prints and gets paid.", go:"documents:ar", auto:() => books.entries.some(e => e.inv && e.inv.kind === "ar")},
];
const suSet = () => { const s = books.setup || (books.setup = {}); s.done ||= {}; s.skip ||= {}; return s; };
// Each step's state: "auto" (the books show it's done), "done" (ticked), "skip" (not needed) or "" (to do).
function suRows(){ const S = suSet(); return SU_STEPS.map(s => ({...s, st:S.done[s.id] ? "done" : S.skip[s.id] ? "skip" : s.auto && s.auto() ? "auto" : ""})); }
const suLeft = R => R.filter(r => !r.st);
const suGo = s => `data-act="go" data-view="${s.go}"`;
function renderGettingStarted(){
  const R = suRows(), n = R.filter(r => r.st).length, S = suSet();
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">The steps to set up a company, roughly in order. Steps the app can see in your books tick themselves; tick the rest when you’re done, or mark them not needed. ${S.hide ? "The card on Home is hidden." : "Home shows the next steps until they’re all done."}</p>
      <div class="su-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${R.length}" aria-valuenow="${n}" aria-label="Setup steps done"><span style="width:${Math.round(n / R.length * 100)}%"></span></div>
      <p style="margin:0"><strong>${n} of ${R.length} done</strong></p>
      <ol class="su-list">${R.map(r => `<li class="su-step ${r.st ? "su-done" : ""}">
        <div class="su-txt"><span><strong>${esc(r.t)}</strong> ${r.st === "auto" ? stPill("Done", "ok") : r.st === "done" ? stPill(`Done ${fmtDate(S.done[r.id])}`, "ok") : r.st === "skip" ? stPill("Not needed", "muted") : ""}</span><span class="hint">${esc(r.d)}</span></div>
        <div class="su-acts"><button class="btn mini-btn${r.st ? "" : " primary"}" ${suGo(r)}>Open</button>
          ${r.st === "auto" ? "" : r.st ? `<button class="btn mini-btn" data-act="su-undo" data-id="${r.id}">Undo</button>` : `<button class="btn mini-btn" data-act="su-done" data-id="${r.id}">Mark done</button><button class="btn mini-btn" data-act="su-skip" data-id="${r.id}">Not needed</button>`}</div></li>`).join("")}</ol>
      <div class="row"><button class="btn" data-act="su-hide">${S.hide ? "Show the card on Home" : "Hide the card on Home"}</button></div>
    </section></div>`;
}
// The card on Home: progress and the next three steps.
function suHomeHtml(){
  const S = suSet(); if (S.hide) return "";
  const R = suRows(), left = suLeft(R); if (!left.length) return "";
  const n = R.length - left.length;
  return `<section class="panel stack su-home"><div class="row" style="justify-content:space-between;align-items:center"><h2 style="margin:0">Getting started</h2><span class="hint">${n} of ${R.length} done</span></div>
    <div class="su-bar"><span style="width:${Math.round(n / R.length * 100)}%"></span></div>
    <ul class="su-next">${left.slice(0, 3).map(r => `<li><span><strong>${esc(r.t)}</strong> <span class="hint">${esc(r.d)}</span></span><button class="btn mini-btn primary" ${suGo(r)}>Open</button></li>`).join("")}</ul>
    <div class="row"><button class="btn mini-btn" data-act="go" data-view="getting-started">See every step</button><button class="btn mini-btn" data-act="su-hide">Hide</button></div></section>`;
}
VIEWS["getting-started"] = "Getting started";
REPORT_DESC["getting-started"] = "The steps to set up a new company, from the fiscal calendar and accounts to customers, items and your first invoice.";
X.view["getting-started"] = renderGettingStarted;
X.home.unshift(() => suHomeHtml());
X.act["su-done"] = b => { suSet().done[b.dataset.id] = TODAY; delete suSet().skip[b.dataset.id]; persist(); render(); };
X.act["su-skip"] = b => { suSet().skip[b.dataset.id] = true; delete suSet().done[b.dataset.id]; persist(); render(); };
X.act["su-undo"] = b => { delete suSet().done[b.dataset.id]; delete suSet().skip[b.dataset.id]; persist(); render(); };
X.act["su-hide"] = () => { const S = suSet(); if (S.hide) delete S.hide; else S.hide = true; persist(); render(); };
