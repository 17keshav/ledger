"use strict";
/* ---------- Multi-book accounting (Settings, Accounting books) ----------
   The books everyone keeps are the primary book. books.acctBooks [{id, name, note?}] adds parallel books, such as a tax book,
   and books.bookAdj [{id, book, no (ADJ-00001), date, memo, lines:[{a, d, c, loc, dept, m}], by?}] holds each one's adjusting
   entries: what that book counts differently (tax depreciation, expenses that aren't deductible, revenue timing). They're kept
   apart from books.entries, so nothing else (receivables, payables, stock, bank, the health check) ever sees them.
   A book's statements are the primary entries plus its own adjustments: with Book chosen above the profit and loss, balance
   sheet, trial balance, cash flow or general ledger (ui.book), withBook swaps in that list while the report draws.
   Adjustments can't use receivables, payables, cash and bank, inventory or intercompany accounts, must balance in each location,
   and follow the closing date like any entry. */
const acctBooks = () => books.acctBooks || [];
const bookAdj = () => books.bookAdj || (books.bookAdj = []);
const bookById = id => acctBooks().find(b => b.id === id);
const MB_VIEWS = ["profit-and-loss", "balance-sheet", "trial-balance", "cash-flow", "general-ledger"];
let mbCache = null;
function withBook(fn){
  const b = ui.book && bookById(ui.book); if (!b) return fn();
  const key = `${books.savedAt || ""}|${books.entries.length}|${bookAdj().length}|${b.id}`;
  if (!mbCache || mbCache.key !== key || mbCache.books !== books){
    const list = [...books.entries, ...bookAdj().filter(x => x.book === b.id).map(x => ({...x, adj:true}))];
    sortEntries(list); mbCache = {key, books, list};
  }
  const real = books.entries; books.entries = mbCache.list;
  try { return fn(); } finally { books.entries = real; }
}
const mbBar = () => acctBooks().length && MB_VIEWS.includes(ui.view) ? `<label>Book<select data-p="book"><option value="">Primary</option>${sortByName(acctBooks()).map(b => `<option value="${b.id}" ${ui.book === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>` : "";
const mbNote = () => ui.book && bookById(ui.book) && MB_VIEWS.includes(ui.view) ? `<p class="msg" style="margin:0 0 10px">${esc(bookById(ui.book).name)} book: the primary books plus its ${plural(bookAdj().filter(x => x.book === ui.book).length, "adjustment", "adjustments")}.</p>` : "";
// Accounts an adjustment can't use.
function mbAcctBad(a){
  if (!a || a.header) return "a header account";
  if (a.sub) return "receivables or payables"; if (a.ic) return "an intercompany account"; if (a.uf || a.pp) return "a deposit or prepayment account";
  if (baseCat(a.cat) === "asset-cash") return "a cash or bank account";
  if (items().some(x => x.inv === a.id) || (invDefaults() || {}).inv === a.id || soldAcctIds().has(a.id)) return "an inventory account";
  return "";
}
function mbNextNo(){ const n = bookAdj().reduce((m, x) => { const r = /^ADJ-(\d+)$/.exec(x.no || ""); return r ? Math.max(m, +r[1]) : m; }, 0); return "ADJ-" + String(n + 1).padStart(5, "0"); }
const mbState = () => (ui.x ||= {}).mb || (ui.x.mb = {book:"", form:null, msg:"", bad:false, name:""});
function mbNew(book){ const d = bkDefaultDims(), loc = onlyId(books.locations) || d.loc, dept = onlyId(books.departments) || d.dept; return {id:"", book, no:mbNextNo(), date:TODAY, memo:"", lines:[{a:"", d:"", c:"", loc, dept, m:""}, {a:"", d:"", c:"", loc, dept, m:""}]}; }
function mbCheck(f){
  if (!bookById(f.book)) return {err:"Choose the book."};
  if (!f.date) return {err:"Pick the date."};
  if (isLocked(f.date)) return {err:lockErr(f.date)};
  if (!String(f.memo).trim()) return {err:"Say what the adjustment is for."};
  const lines = [];
  for (const [i, l] of f.lines.entries()){
    if (!l.a && !String(l.d).trim() && !String(l.c).trim()) continue;
    const a = acctById(l.a), bad = mbAcctBad(a);
    if (!a) return {err:`Line ${i + 1}: choose an account.`};
    if (bad) return {err:`Line ${i + 1}: ${acctLabel(a)} is ${bad}, which a book adjustment can’t use.`};
    const d = String(l.d).trim() ? parseAmt(l.d) : 0, c = String(l.c).trim() ? parseAmt(l.c) : 0;
    if (isNaN(d) || isNaN(c)) return {err:`Line ${i + 1}: amounts must be numbers.`};
    if (!d === !c) return {err:`Line ${i + 1}: enter a debit or a credit.`};
    if (!locById(l.loc) || !deptById(l.dept)) return {err:`Line ${i + 1}: choose a location and department.`};
    lines.push({a:l.a, d, c, loc:l.loc, dept:l.dept, ...(String(l.m || "").trim() ? {m:String(l.m).trim()} : {})});
  }
  if (lines.length < 2) return {err:"Add at least two lines."};
  const td = lines.reduce((t, l) => t + l.d, 0), tc = lines.reduce((t, l) => t + l.c, 0);
  if (td !== tc) return {err:`Out of balance by ${NF.format(Math.abs(td - tc) / 100)}.`};
  const byLoc = new Map(); for (const l of lines) byLoc.set(l.loc, (byLoc.get(l.loc) || 0) + l.d - l.c);
  if ([...byLoc.values()].some(v => v)) return {err:"Each location must balance on its own. Put both sides of the adjustment in the same location."};
  return {lines};
}
function mbSave(){
  const S = mbState(), f = S.form; if (!f) return;
  const c = mbCheck(f); if (c.err){ f.msg = c.err; render(); return; }
  const old = f.id ? bookAdj().find(x => x.id === f.id) : null;
  if (old && isLocked(old.date)){ f.msg = lockErr(old.date); render(); return; }
  const rec = {id:old ? old.id : uid(), book:f.book, no:f.no || mbNextNo(), date:f.date, memo:String(f.memo).trim(), lines:c.lines, ...(userName() ? {by:userName()} : {})};
  if (old) Object.assign(old, rec); else bookAdj().push(rec);
  auditPush({k:old ? "edit" : "add", id:rec.id, no:rec.no, date:rec.date, memo:`${bookById(f.book).name} book: ${rec.memo}`, amt:rec.lines.reduce((t, l) => t + l.d, 0)});
  S.form = null; S.msg = `${old ? "Saved" : "Added"} ${rec.no} to the ${bookById(f.book).name} book.`; S.bad = false; persist(); render();
}
// Net income for this fiscal year to date: primary, and each book.
function mbCompare(){
  const fy = fiscalYearOf(TODAY), inYr = d => d >= fy.start && d <= TODAY;
  const pl = new Set(books.accounts.filter(a => CATS[a.cat] && CATS[a.cat].pl).map(a => a.id));
  const ni = list => -list.filter(e => inYr(e.date)).reduce((t, e) => t + e.lines.filter(l => pl.has(l.a)).reduce((x, l) => x + l.d - l.c, 0), 0);
  const base = ni(books.entries);
  return {fy, base, books:sortByName(acctBooks()).map(b => { const adj = ni(bookAdj().filter(x => x.book === b.id)); return {b, adj, ni:base + adj}; })};
}
function renderBooks(){
  const S = mbState(), list = sortByName(acctBooks()), cur = S.book && bookById(S.book) ? S.book : (list[0] || {}).id || "", f = S.form;
  if (cur !== S.book) S.book = cur;
  const adj = bookAdj().filter(x => x.book === cur).sort((a, b) => b.date.localeCompare(a.date));
  const cmp = list.length ? mbCompare() : null;
  const aOpts = sel => `<option value="">Choose account</option>` + postable().filter(a => !mbAcctBad(a)).map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Books</h2>
      <p class="hint" style="margin:0">Everything you record goes in the primary book. Add another book, such as Tax or IFRS, for figures that are worked out differently there, and record only the differences in it as adjustments. Choose the book above any statement to see it.</p>
      ${cmp ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Book</th><th class="amt">Adjustments, ${esc(cmp.fy.label)} to date</th><th class="amt">Net income, ${esc(cmp.fy.label)} to date</th><th></th></tr></thead><tbody>
        <tr><td class="l">Primary</td><td class="amt">–</td><td class="amt">${money(cmp.base, false)}</td><td></td></tr>
        ${cmp.books.map(x => `<tr><td class="l">${esc(x.b.name)}</td><td class="amt">${money(x.adj)}</td><td class="amt">${money(x.ni, false)}</td><td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="mb-pl" data-id="${x.b.id}">Profit & loss</button>`, [rmItem("mb-del", x.b.id, "Delete book", "", "danger")])}</td></tr>`).join("")}</tbody></table></div>` : ""}
      <div class="row"><input data-mb="name" value="${esc(S.name)}" placeholder="Book name, such as Tax" aria-label="New book name" style="max-width:16em"><button class="btn" data-act="mb-add">Add book</button></div>
    </section>
    ${list.length ? `<section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Adjustments</h2>
      <div class="row"><select data-mb="book" aria-label="Book">${list.map(b => `<option value="${b.id}" ${b.id === cur ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select>${f ? "" : `<button class="btn primary" data-act="mb-new">New adjustment</button>`}</div></div>
      ${f ? `<div class="stack" id="mb-form" style="border:1px solid var(--rule);border-radius:10px;padding:12px">
        <div class="fields hdr"><label><span class="lbl">Date${REQ}</span>${dateBox(`data-mbf="date"`, f.date)}</label><label class="wide" style="grid-column:span 2"><span class="lbl">What it’s for${REQ}</span><input data-mbf="memo" value="${esc(f.memo)}" placeholder="Tax depreciation over book depreciation"></label></div>
        <div class="st-wrap"><table class="lines"><thead><tr><th>Account</th><th>Location</th><th>Department</th><th>Memo</th><th class="amt">Debit</th><th class="amt">Credit</th><th></th></tr></thead><tbody>${f.lines.map((l, i) => `<tr>
          <td><select data-mbl="a" data-i="${i}" aria-label="Account, line ${i + 1}">${aOpts(l.a)}</select></td><td><select data-mbl="loc" data-i="${i}" aria-label="Location, line ${i + 1}">${dimOptions(books.locations, l.loc, "location")}</select></td>
          <td><select data-mbl="dept" data-i="${i}" aria-label="Department, line ${i + 1}">${dimOptions(books.departments, l.dept, "department")}</select></td><td><input data-mbl="m" data-i="${i}" value="${esc(l.m || "")}" aria-label="Memo, line ${i + 1}"></td>
          <td class="amt"><input class="amt" data-mbl="d" data-i="${i}" value="${esc(l.d)}" inputmode="decimal" style="width:7em" aria-label="Debit, line ${i + 1}"></td><td class="amt"><input class="amt" data-mbl="c" data-i="${i}" value="${esc(l.c)}" inputmode="decimal" style="width:7em" aria-label="Credit, line ${i + 1}"></td>
          <td><button class="x" data-act="mb-line-del" data-i="${i}" aria-label="Remove line ${i + 1}">×</button></td></tr>`).join("")}</tbody></table></div>
        <div class="form-foot"><button class="btn mini-btn" data-act="mb-line-add" style="margin-right:auto">Add a line</button><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="mb-cancel">Cancel</button><button class="btn primary" data-act="mb-save">Save adjustment</button></div></div>` : ""}
      ${adj.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">No.</th><th>Date</th><th class="l">What it’s for</th><th class="l">Lines</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${adj.map(x => `<tr><td class="l">${esc(x.no)}</td><td>${fmtDate(x.date, true)}</td><td class="l">${esc(x.memo)}${x.by ? `<div class="hint">by ${esc(x.by)}</div>` : ""}</td>
        <td class="l">${x.lines.map(l => `<div>${esc(acctLabel(acctById(l.a)))} <span class="hint">${l.d ? "Dr " + NF.format(l.d / 100) : "Cr " + NF.format(l.c / 100)}</span></div>`).join("")}</td><td class="amt">${money(x.lines.reduce((t, l) => t + l.d, 0), false)}</td>
        <td class="amt">${isLocked(x.date) ? stPill("Closed", "muted") : rowMenu(`<button class="btn mini-btn" data-act="mb-edit" data-id="${x.id}">Edit</button>`, [rmItem("mb-adj-del", x.id, "Delete", "", "danger")])}</td></tr>`).join("")}</tbody></table></div>` : f ? "" : `<p class="hint" style="margin:0">No adjustments in this book yet.</p>`}
    </section>` : ""}
  </div>`;
}
X.view["accounting-books"] = renderBooks;
X.forms.push(() => { const S = ui.x && ui.x.mb; return S && S.form ? [["book adjustment", S.form]] : []; });
X.input.push(t => {
  const S = ui.x && ui.x.mb; if (!S) return false;
  if (t.dataset.mb === "name"){ S.name = t.value; return true; }
  if (t.dataset.mbf && S.form){ S.form[t.dataset.mbf] = t.value; return true; }
  if (t.dataset.mbl && S.form){ const l = S.form.lines[+t.dataset.i]; if (l) l[t.dataset.mbl] = t.value; return true; }
  return false;
});
X.change.push(t => {
  if (t.dataset.p === "book"){ ui.book = t.value; render(); return true; }
  const S = ui.x && ui.x.mb; if (!S) return false;
  if (t.dataset.mb === "book"){ S.book = t.value; S.form = null; render(); return true; }
  if (t.dataset.mbf && S.form){ S.form[t.dataset.mbf] = t.value; return true; }
  if (t.dataset.mbl && S.form){ const i = +t.dataset.i, l = S.form.lines[i]; if (l) l[t.dataset.mbl] = t.value; if (i === S.form.lines.length - 1 && l.a){ S.form.lines.push({a:"", d:"", c:"", loc:l.loc, dept:l.dept, m:""}); render(); } return true; }
  return false;
});
X.act["mb-add"] = () => {
  const S = mbState(), name = String(S.name || "").trim(); S.bad = true;
  if (!name) S.msg = "Enter a name for the book.";
  else if (/^primary$/i.test(name) || acctBooks().some(b => nameCmp(b.name, name) === 0)) S.msg = `There’s already a book called ${name}.`;
  else { const b = {id:"bk" + uid(), name}; (books.acctBooks ||= []).push(b); S.book = b.id; S.name = ""; S.msg = `Added the ${name} book. Record only what it counts differently from the primary book.`; S.bad = false; persist(); }
  render();
};
X.act["mb-del"] = b => {
  if (!armed(b)) return; const S = mbState(), bk = bookById(b.dataset.id); if (!bk) return;
  const adj = bookAdj().filter(x => x.book === bk.id);
  if (adj.some(x => isLocked(x.date))){ S.msg = `The ${bk.name} book has adjustments in the closed period, so it can’t be deleted.`; S.bad = true; render(); return; }
  books.acctBooks = acctBooks().filter(x => x !== bk); books.bookAdj = bookAdj().filter(x => x.book !== bk.id); if (ui.book === bk.id) ui.book = "";
  S.msg = `Deleted the ${bk.name} book and its ${plural(adj.length, "adjustment", "adjustments")}.`; S.bad = false; persist(); render();
};
X.act["mb-new"] = () => { const S = mbState(); S.form = mbNew(S.book); S.msg = ""; render(); foFocus("#mb-form"); };
X.act["mb-edit"] = b => { const S = mbState(), x = bookAdj().find(y => y.id === b.dataset.id); if (!x) return; S.form = {...x, lines:[...x.lines.map(l => ({...l, d:centsToInput(l.d), c:centsToInput(l.c), m:l.m || ""})), {a:"", d:"", c:"", loc:x.lines[0].loc, dept:x.lines[0].dept, m:""}]}; S.msg = ""; render(); foFocus("#mb-form"); };
X.act["mb-cancel"] = () => { mbState().form = null; render(); };
X.act["mb-save"] = mbSave;
X.act["mb-line-add"] = () => { const f = mbState().form; if (f){ const l = f.lines[f.lines.length - 1] || {}; f.lines.push({a:"", d:"", c:"", loc:l.loc || "", dept:l.dept || "", m:""}); render(); } };
X.act["mb-line-del"] = b => { const f = mbState().form; if (!f) return; f.lines.splice(+b.dataset.i, 1); while (f.lines.length < 2) f.lines.push({a:"", d:"", c:"", loc:"", dept:"", m:""}); render(); };
X.act["mb-adj-del"] = b => {
  if (!armed(b)) return; const S = mbState(), x = bookAdj().find(y => y.id === b.dataset.id); if (!x) return;
  if (isLocked(x.date)){ S.msg = lockErr(x.date); S.bad = true; render(); return; }
  if (!rolePerm("del")){ S.msg = "Your role can’t delete entries."; S.bad = true; render(); return; }
  books.bookAdj = bookAdj().filter(y => y !== x); auditPush({k:"del", id:x.id, no:x.no, date:x.date, memo:`${(bookById(x.book) || {}).name || ""} book: ${x.memo}`, amt:x.lines.reduce((t, l) => t + l.d, 0)});
  S.msg = `Deleted ${x.no}.`; S.bad = false; persist(); render();
};
X.act["mb-pl"] = b => { reportDefaults(); ui.book = b.dataset.id; go("profit-and-loss"); };
