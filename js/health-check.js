"use strict";
/* ---------- Books health check (Reports) ----------
   One page that looks for problems and links to where each is fixed. Each check gives {id, title, why, sev ("bad": the books
   are wrong or will be; "warn": worth a look), items:[{key, label, sub?, amt?, acts (buttons), ok (can be ignored)}]}.
   Items that can be ignored are hidden by books.hcIgnore {key: date ignored}. hcData() is kept until the books are saved again. */
const HC_SUSPENSE = /suspense|uncategori[sz]ed|ask my accountant|clearing/i;
let hcCache = {key:"", data:null};
const hcBtn = (act, label, attrs) => `<button class="btn mini-btn" data-act="${act}" ${attrs}>${label}</button>`;
const hcOpenEntry = e => e.inv || e.cn ? hcBtn("doc-edit", "Open", `data-id="${e.id}"`) : hcBtn("edit", "Open", `data-id="${e.id}"`);
const hcEntryLabel = e => `${e.no || ""} ${e.memo || ""}`.trim() || "Entry";
function hcChecks(){
  const out = [], add = (id, title, why, sev, items) => out.push({id, title, why, sev, items});
  const acct = id => acctById(id), bal = balancesAt(TODAY);
  // Entries that don't balance, in total or for one location.
  const unbal = [];
  for (const e of books.entries){
    let t = 0; const byLoc = new Map();
    for (const l of e.lines){ t += l.d - l.c; byLoc.set(l.loc || "", (byLoc.get(l.loc || "") || 0) + l.d - l.c); }
    if (t) unbal.push({key:"unbal:" + e.id, label:hcEntryLabel(e), sub:`${fmtDate(e.date)}: debits and credits differ by ${NF.format(Math.abs(t) / 100)}`, acts:hcOpenEntry(e)});
    else if ([...byLoc.values()].some(v => v)) unbal.push({key:"unbal:" + e.id, label:hcEntryLabel(e), sub:`${fmtDate(e.date)}: a location doesn’t balance on its own. Open it and add intercompany lines.`, acts:hcOpenEntry(e)});
  }
  add("unbal", "Entries that don’t balance", "Every entry, and each location within it, must have equal debits and credits.", "bad", unbal);
  // Lines on header accounts, and lines without a location or department.
  const hdr = [], dims = [];
  for (const e of books.entries){
    if (e.lines.some(l => acct(l.a) && acct(l.a).header)) hdr.push({key:"hdr:" + e.id, label:hcEntryLabel(e), sub:`${fmtDate(e.date)}: posts to ${[...new Set(e.lines.filter(l => acct(l.a) && acct(l.a).header).map(l => acctLabel(acct(l.a))))].join(", ")}`, acts:hcOpenEntry(e)});
    if (e.lines.some(l => !l.loc || !l.dept)) dims.push({key:"dims:" + e.id, label:hcEntryLabel(e), sub:`${fmtDate(e.date)}: a line has no ${e.lines.some(l => !l.loc) ? "location" : "department"}`, acts:hcOpenEntry(e)});
  }
  add("hdr", "Entries posted to header accounts", "Header accounts only total the accounts under them. Move these lines to one of those accounts.", "bad", hdr);
  add("dims", "Lines without a location or department", "Reports by location and department leave these lines out. Open each entry and fill them in.", "warn", dims);
  // Subledgers against their control accounts, and lines with no customer or vendor.
  const sub = [], unassigned = [], credits = [], old = [];
  for (const s of ["ar", "ap"]){
    const S = SUBS[s], per = subTxns(s, TODAY), ctrl = books.accounts.filter(a => a.sub === s && !a.header).reduce((t, a) => t + (bal[a.id] || 0), 0);
    let assigned = 0;
    for (const [pid, txns] of Object.entries(per)){
      const tot = txns.reduce((t, x) => t + x.amt, 0);
      if (!pid){ if (tot) unassigned.push({key:"unas:" + s, label:`${s === "ar" ? "Receivables" : "Payables"}: ${NF.format(Math.abs(tot) / 100)} not assigned to a ${S.party.toLowerCase()}`, sub:`${plural(txns.length, "line", "lines")} on the control account have no ${S.party.toLowerCase()}`, acts:hcBtn("party", "See the lines", `data-sub="${s}" data-id=""`)}); continue; }
      assigned += tot;
      const p = partyById(pid);
      if (tot < 0) credits.push({key:`credit:${s}:${pid}`, ok:true, label:`${p ? p.name : "Unknown"} has a credit of ${NF.format(-tot / 100)}`, sub:s === "ar" ? "Paid more than they owe. Apply it to a new invoice or refund it." : "You paid more than you owe. Apply it to a new bill or ask for a refund.", acts:hcBtn("party", "Open ledger", `data-sub="${s}" data-id="${pid}"`)});
      if (s === "ar"){ const r = ageItems(txns, p ? p.terms : 30, TODAY); for (const o of r.open) if (o.open > 0 && o.late > 90) old.push({key:`old:${pid}:${o.no || o.date}`, ok:true, label:`${o.no || "Invoice"}, ${p ? p.name : ""}: ${NF.format(o.open / 100)} open`, sub:`${o.late} days overdue. Follow up, or write it off as a bad debt.`, acts:hcBtn("party", "Open ledger", `data-sub="ar" data-id="${pid}"`) + ((we => we ? hcBtn("wo-open", "Write off", `data-id="${we.id}"`) : "")(o.no ? books.entries.find(e => sameDoc(e, "ar", o.no)) : null))}); }
    }
    const tot = Object.values(per).flat().reduce((t, x) => t + x.amt, 0);
    if (ctrl !== tot) sub.push({key:"sub:" + s, label:`${s === "ar" ? "Receivables" : "Payables"}: the subledger and the control accounts differ by ${NF.format(Math.abs(ctrl - tot) / 100)}`, sub:"", acts:hcBtn("go", "Open", `data-view="${s === "ar" ? "receivables" : "payables"}"`)});
  }
  add("sub", "Subledgers that disagree with the general ledger", "The customer and vendor balances should add up to the receivables and payables accounts.", "bad", sub);
  add("unas", "Receivables or payables with no customer or vendor", "These amounts can’t be aged, collected or paid. Open the entries and name the customer or vendor.", "warn", unassigned);
  add("credit", "Customer and vendor credits", "A balance in the other direction usually means a payment that should be applied or refunded.", "warn", credits);
  add("old", "Invoices more than 90 days overdue", "Old balances may not be collected. Chase them, or write them off so receivables stay true.", "warn", old);
  // Duplicate-looking bills: same vendor and amount within 10 days.
  const dups = [], bills = books.entries.filter(e => e.inv && e.inv.kind === "ap");
  const billParty = e => (e.lines.find(l => subOf(l.a) === "ap" && l.p) || {}).p || "", billAmt = e => e.lines.filter(l => subOf(l.a) === "ap").reduce((t, l) => t + l.c - l.d, 0);
  for (let i = 0; i < bills.length; i++) for (let j = i + 1; j < bills.length; j++){
    const a = bills[i], b = bills[j]; if (daysBetween(a.date, b.date) > 10) break;
    if (billParty(a) && billParty(a) === billParty(b) && billAmt(a) === billAmt(b)){ const p = partyById(billParty(a));
      dups.push({key:`dup:${a.id}:${b.id}`, ok:true, label:`${p ? p.name : ""}: bills ${a.inv.no} and ${b.inv.no}, both ${NF.format(billAmt(a) / 100)}`, sub:`${fmtDate(a.date)} and ${fmtDate(b.date)}. If one was entered twice, delete it; if both are real, ignore this.`, acts:hcBtn("doc-edit", `Open ${esc(a.inv.no)}`, `data-id="${a.id}"`) + " " + hcBtn("doc-edit", `Open ${esc(b.inv.no)}`, `data-id="${b.id}"`)}); }
  }
  add("dup", "Bills that look entered twice", "Same vendor and amount within 10 days.", "warn", dups);
  // Stock: below zero, or on hand with no cost; and FIFO value against the inventory accounts.
  const neg = [], nocost = [], byItem = new Map();
  for (const s of stockSums(TODAY).values()){ const t = byItem.get(s.item) || (byItem.set(s.item, {q:0, v:0}), byItem.get(s.item)); t.q += s.q; t.v += s.v; }
  for (const [id, t] of byItem){ const x = itemById(id); if (!x) continue;
    if (t.q < -1e-9) neg.push({key:"neg:" + id, label:`${x.code} ${x.name}: ${fmtQty(t.q)} on hand`, sub:"Count the stock and enter the count, or check for a missing bill or receipt.", acts:hcBtn("item-open", "Open item", `data-id="${id}"`)});
    else if (t.q > 1e-9 && t.v <= 0) nocost.push({key:"nocost:" + id, label:`${x.code} ${x.name}: ${fmtQty(t.q)} on hand at no cost`, sub:"Cost of sales will be understated. Enter the opening stock or the bill at its cost.", acts:hcBtn("item-open", "Open item", `data-id="${id}"`)}); }
  add("neg", "Items below zero", "Selling stock you don’t have leaves cost of sales and stock value wrong until it is counted.", "bad", neg);
  add("nocost", "Stock on hand with no cost", "These items will sell at no cost, which overstates margins.", "warn", nocost);
  const invAccts = new Set(items().map(x => x.inv).filter(Boolean)); if (invDefaults().inv) invAccts.add(invDefaults().inv);
  const fifo = [...byItem.values()].reduce((t, s) => t + s.v, 0), gl = [...invAccts].reduce((t, id) => t + (bal[id] || 0), 0);
  add("fifo", "Stock value that disagrees with the general ledger", "Stock on hand, valued by each item’s cost method, should equal the inventory accounts.", "bad", items().length && Math.abs(Math.round(fifo) - gl) > 1 ? [{key:"fifo", label:`Stock on hand ${NF.format(Math.round(fifo) / 100)}, inventory accounts ${NF.format(gl / 100)}`, sub:"Check for journal entries posted straight to an inventory account.", acts:hcBtn("go", "Open inventory", `data-view="inventory"`)}] : []);
  // Money left in suspense or uncategorized accounts.
  const susp = books.accounts.filter(a => !a.header && HC_SUSPENSE.test(a.name) && bal[a.id]).map(a => ({key:"susp:" + a.id, ok:true, label:`${acctLabel(a)}: ${money(bal[a.id], false)}`, sub:"Move each amount to the account it belongs in.", acts:hcBtn("hc-gl", "See the activity", `data-id="${a.id}"`)}));
  add("susp", "Balances in suspense or uncategorized accounts", "These hold amounts waiting to be sorted. Clear them before closing a period.", "warn", susp);
  // Dates far in the future or long ago, usually a typing slip.
  const far = books.entries.filter(e => e.date > addDays(TODAY, 60) || e.date < "1990-01-01").map(e => ({key:"date:" + e.id, ok:true, label:hcEntryLabel(e), sub:`Dated ${fmtDate(e.date)}. Check the year.`, acts:hcOpenEntry(e)}));
  add("date", "Entries with unlikely dates", "More than 60 days ahead, or before 1990.", "warn", far);
  // Bank reconciliation: reconciled transactions changed since, and accounts not reconciled lately.
  const chg = reconChanges().map(c => ({key:`rchg:${c.r.id}:${c.x.id}`, label:`${c.A.name}, reconciled to ${fmtDate(c.r.date)}: ${c.e ? hcEntryLabel(c.e) : "a transaction"} ${c.e ? `now ${NF.format(c.now / 100)}, was ${NF.format(c.x.amt / 100)}` : `of ${NF.format(c.x.amt / 100)} was deleted`}`, sub:"The account no longer matches that statement. Put the transaction back, or undo the reconciliation and do it again.", acts:(c.e ? hcOpenEntry(c.e) + " " : "") + hcBtn("rec-open", "Open reconciliation", `data-id="${c.A.id}"`)}));
  add("rchg", "Reconciled transactions changed since", "A bank or card transaction was changed or deleted after its statement was reconciled.", "bad", chg);
  const stale = reconAccounts().filter(a => books.entries.some(e => e.lines.some(l => l.a === a.id))).filter(a => { const r = reconLast(a.id); return !r || daysBetween(r.date, TODAY) > 45; })
    .map(a => { const r = reconLast(a.id); return {key:`rstale:${a.id}:${r ? r.date : ""}`, ok:true, label:a.name, sub:r ? `Last reconciled to ${fmtDate(r.date)}, ${daysBetween(r.date, TODAY)} days ago.` : "Never reconciled.", acts:hcBtn("rec-open", "Reconcile", `data-id="${a.id}"`)}; });
  add("rstale", "Bank and card accounts not reconciled lately", "Reconcile each account to its statement every month to catch missing or doubled transactions.", "warn", stale);
  // 1099 vendors without a tax ID.
  const tin = partiesOf("vendor").filter(p => p.t1099 && !String(p.tin || "").trim()).map(p => ({key:"tin:" + p.id, ok:true, label:p.name, sub:"Tracked for 1099s with no TIN. Ask the vendor for a W-9.", acts:hcBtn("party", "Open ledger", `data-sub="ap" data-id="${p.id}"`)}));
  add("tin", "1099 vendors without a tax ID", "The 1099 needs the vendor’s TIN.", "warn", tin);
  return out;
}
function hcData(){
  const key = [books.savedAt || 0, books.entries.length, TODAY].join("|");
  if (hcCache.key !== key || hcCache.books !== books){
    const ign = books.hcIgnore || {}, checks = hcChecks();
    for (const c of checks){ c.ignored = c.items.filter(x => x.ok && ign[x.key]); c.items = c.items.filter(x => !(x.ok && ign[x.key])); }
    const bad = checks.filter(c => c.sev === "bad").reduce((t, c) => t + c.items.length, 0), warn = checks.filter(c => c.sev === "warn").reduce((t, c) => t + c.items.length, 0);
    hcCache = {key, books, data:{checks, bad, warn}};
  }
  return hcCache.data;
}
function renderHealth(){
  const D = hcData(), S = ui.hc || (ui.hc = {all:{}}), found = D.checks.filter(c => c.items.length), passed = D.checks.filter(c => !c.items.length);
  const ignored = D.checks.flatMap(c => c.ignored.map(x => ({c, x})));
  const ICO = {bad:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/>', warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'};
  const card = c => { const all = S.all[c.id], list = all ? c.items : c.items.slice(0, 8);
    return `<section class="panel hc-card ${c.sev}"><div class="hc-head"><span class="att-ico ${c.sev}" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICO[c.sev]}</svg></span>
        <h2>${esc(c.title)}</h2>${stPill(`${c.items.length} ${c.sev === "bad" ? (c.items.length === 1 ? "problem" : "problems") : "to review"}`, c.sev === "bad" ? "bad" : "warn")}</div>
      <p class="hint" style="margin:0 0 8px">${esc(c.why)}</p>
      <ul class="hc-list">${list.map(x => `<li><div class="hc-t"><div>${esc(x.label)}</div>${x.sub ? `<div class="hint">${esc(x.sub)}</div>` : ""}</div><div class="hc-acts">${x.acts}${x.ok ? ` <button class="btn mini-btn" data-act="hc-ignore" data-k="${esc(x.key)}" title="Hide this until something changes">Ignore</button>` : ""}</div></li>`).join("")}</ul>
      ${c.items.length > list.length ? `<div class="more"><button class="btn" data-act="hc-all" data-id="${c.id}">Show all ${c.items.length}</button></div>` : ""}
    </section>`; };
  const summary = D.bad + D.warn === 0 ? `<strong>No problems found.</strong> All ${D.checks.length} checks passed.`
    : `${D.bad ? stPill(plural(D.bad, "problem to fix", "problems to fix"), "bad") : ""} ${D.warn ? stPill(`${D.warn} to review`, "warn") : ""} <span class="hint">${passed.length} of ${D.checks.length} checks passed.</span>`;
  return `<div class="stack">
    <section class="panel hc-sum"><div class="hc-sum-t">${summary}</div><button class="btn" data-act="hc-run">Check again</button></section>
    ${found.sort((a, b) => (a.sev === "bad" ? 0 : 1) - (b.sev === "bad" ? 0 : 1)).map(card).join("")}
    <section class="panel"><details${found.length ? "" : " open"}><summary><strong>Passed</strong> <span class="hint">(${passed.length})</span></summary>
      <ul class="hc-passed">${passed.map(c => `<li><span class="cl-mark" aria-hidden="true">✓</span>${esc(c.title.replace(/^./, ch => ch))}: <span class="hint">none</span></li>`).join("")}</ul></details></section>
    ${ignored.length ? `<section class="panel"><details><summary><strong>Ignored</strong> <span class="hint">(${ignored.length})</span></summary>
      <ul class="hc-list">${ignored.map(({c, x}) => `<li><div class="hc-t"><div>${esc(x.label)}</div><div class="hint">${esc(c.title)}, ignored ${esc(fmtDate((books.hcIgnore || {})[x.key]))}</div></div><div class="hc-acts"><button class="btn mini-btn" data-act="hc-unignore" data-k="${esc(x.key)}">Show again</button></div></li>`).join("")}</ul></details></section>` : ""}
  </div>`;
}
function hcIgnore(k, on){
  const m = books.hcIgnore || (books.hcIgnore = {});
  if (on) m[k] = TODAY; else delete m[k];
  if (!Object.keys(m).length) delete books.hcIgnore;
  hcCache.key = ""; persist(); render();
}
// For Home and Month-end close.
function clHealth(){ const D = hcData(); return D.bad ? {ok:false, text:`${plural(D.bad, "problem", "problems")} to fix${D.warn ? `, ${D.warn} to review` : ""}.`} : {ok:true, text:D.warn ? `No problems; ${D.warn} to review.` : "No problems found."}; }
