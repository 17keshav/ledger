"use strict";
/* ---------- State ---------- */
let books = null;
// Tab bar menus. Each shows as one tab, in the place of its first view, and opens a list of its views, A to Z.
const TAB_MENUS = [
  {id:"create", label:"Create", views:["create", "journal", "documents", "orders", "recurring", "time", "projects", "receipts"]},
  {id:"reports", label:"Reports", views:["reports", "profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger", "sales-report", "royalty-report", "inventory-valuation", "inventory-ledger", "cash-forecast", "ratios", "custom-report", "saved-reports"]},
  {id:"settings", label:"Settings", views:["settings", "accounts", "budgets", "sales-tax", "locations", "departments", "calendar", "setup", "audit-log", "versions", "reclassify", "merge", "roles", "health-check"]}
];
// Create, Reports and Settings each open a page listing their pages (view = the menu's first view), grouped by subject;
// groups and the pages in them show A to Z (renderHub sorts them). Favourites opens a page of the starred ones.
const HUB_GROUPS = {
  create:[
    {label:"Sales", views:["documents:ar", "documents:sr", "documents:cn", "orders:qt"]},
    {label:"Purchases", views:["documents:ap", "documents:dn", "orders:po", "receipts"]},
    {label:"Accounting entries", views:["journal", "recurring"]},
    {label:"Projects & time", views:["projects", "time"]},
  ],
  settings:[
    {label:"Company", views:["setup", "roles", "audit-log", "versions"]},
    {label:"Accounts & structure", views:["accounts", "locations", "departments", "calendar", "budgets", "sales-tax"]},
    {label:"Clean-up & checks", views:["health-check", "reclassify", "merge"]},
  ],
};
const REPORT_GROUPS = [
  {label:"Financial statements", views:["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger"]},
  {label:"Sales & inventory", views:["sales-report", "royalty-report", "inventory-valuation", "inventory-ledger"]},
  {label:"Analysis", views:["cash-forecast", "ratios"]},
  {label:"Your reports", views:["custom-report", "saved-reports"]},
];
const REPORT_DESC = {
  "profit-and-loss":"Income and expenses for a period, by account, with comparisons by period, location, department or budget.",
  "balance-sheet":"What the business owns and owes, and its equity, on a date.",
  "cash-flow":"Where cash came from and went: operating, investing and financing.",
  "trial-balance":"Every account’s debit or credit balance, to check the books balance.",
  "general-ledger":"Every transaction on each account, with running balances.",
  "sales-report":"Sales, cost and gross margin by item, category, collection, licensor or customer.",
  "royalty-report":"Royalties owed to each licensor, with advances and yearly minimums, and booking royalty bills.",
  "inventory-valuation":"Stock on hand at FIFO cost on a date, aged by when it came in, with slow-moving items.",
  "inventory-ledger":"Each item’s opening stock, every movement and closing stock at FIFO cost.",
  "cash-forecast":"Cash expected over the next 13 weeks from open invoices, bills and recurring entries.",
  "ratios":"Liquidity, margins, days to collect and pay, and more, over the last 12 periods.",
  "custom-report":"Build your own report from transaction lines or invoices and bills: pick columns, filters and grouping.",
  "saved-reports":"Reports you saved with their filters, to open again in one click.",
  "documents":"Invoices, bills, credit notes, vendor credits and sales receipts.",
  "orders":"Quotes and purchase orders, which post nothing until made into an invoice or bill.",
  "receipts":"Photos of receipts, read for vendor, date and total, to make bills or record as paid.",
  "journal":"Journal entries, and every entry in the books with search.",
  "recurring":"Journal entries, invoices and bills that repeat weekly, monthly, quarterly or yearly.",
  "projects":"Jobs with their income, costs, profit, hours and unbilled work.",
  "time":"Hours and mileage, billable to customers or expensed.",
  "setup":"Company name, currency, date format, invoice styling, custom fields, Dropbox sync and backups.",
  "roles":"Owner, bookkeeper or read-only use of this company, and the owner PIN.",
  "audit-log":"Every entry added, changed or deleted, and who closed or reopened the books.",
  "versions":"Copies of the books kept in this browser, to compare with now or restore.",
  "accounts":"The chart of accounts and account categories.",
  "locations":"Locations, each with a 3-digit code; entries balance by location.",
  "departments":"Departments, each with a 3-digit code.",
  "calendar":"The fiscal calendar, and closing the books through a date.",
  "budgets":"Budgets by account and fiscal period, typed in, copied from actuals or uploaded.",
  "sales-tax":"Sales tax rates and their parts, and the sales tax report.",
  "health-check":"Checks the books for problems: unbalanced entries, subledgers that don’t agree, stock below zero and more.",
  "reclassify":"Move transaction lines to another account, location or department in bulk.",
  "merge":"Merge duplicate customers, vendors, items or accounts into one.",
};
const HUB_OF = {reports:REPORT_GROUPS, ...HUB_GROUPS};
// Sales and purchases share the Invoices & bills and Quotes & orders pages; "view:kind" opens one already showing that kind.
const SUB_PAGES = {
  "documents:ar":["Invoices", "Bill customers for goods and services, and see what each one owes."],
  "documents:sr":["Sales receipts", "Sales paid on the spot, by cash, card or bank."],
  "documents:cn":["Credit notes", "Credit customers for returns and allowances."],
  "orders:qt":["Quotes", "Quotes for customers, which post nothing until made into an invoice."],
  "documents:ap":["Bills", "Vendor bills to pay later."],
  "documents:dn":["Vendor credits", "Credits from vendors for returns and allowances."],
  "orders:po":["Purchase orders", "Orders to vendors, which post nothing until the bill comes."],
};
const pageBase = k => String(k).split(":")[0];
const pageName = k => SUB_PAGES[k] ? SUB_PAGES[k][0] : VIEWS[k];
const pageDesc = k => SUB_PAGES[k] ? SUB_PAGES[k][1] : (REPORT_DESC[k] || "");
const menuOf = view => TAB_MENUS.find(m => m.views.includes(view));
const VIEWS = {"home":"Home","reports":"Reports","create":"Create","settings":"Settings","favourites":"Favourites","journal":"Journal","documents":"Invoices & bills","orders":"Quotes & orders","recurring":"Recurring","fixed-assets":"Fixed assets","saved-reports":"Saved reports","cash-forecast":"Cash flow forecast","inventory-ledger":"Inventory ledger","royalty-report":"Royalties","inventory-valuation":"Inventory valuation","sales-report":"Sales and margins","profit-and-loss":"Profit & loss","balance-sheet":"Balance sheet","cash-flow":"Cash flow","trial-balance":"Trial balance","general-ledger":"General ledger","receivables":"Receivables","payables":"Payables","bank-import":"Bank import","month-end-close":"Month-end close","health-check":"Books health check","inventory":"Inventory","accounts":"Accounts","budgets":"Budgets","sales-tax":"Sales tax","locations":"Locations","departments":"Departments","calendar":"Calendar","setup":"Company","audit-log":"Audit log","ratios":"Financial ratios","versions":"Earlier versions","time":"Time & mileage","reclassify":"Reclassify transactions","merge":"Merge duplicates","custom-report":"Custom report","projects":"Projects","payroll":"Payroll","receipts":"Receipts","roles":"Users and roles"};
const ui = {view:"home", from:`${YEAR}-01-01`, to:TODAY, draft:null, filter:"", shown:60, preset:"ytd", flashId:null, loc:"", dept:"", cmp:"", drills:[], gl:null, setup:null, calDraft:null, calYear:""};
try { const p = JSON.parse(localStorage.getItem("ledger-period") || "null"); if (p && p.from && p.to) Object.assign(ui, p); } catch(e){}

const sortedAccounts = () => [...books.accounts].sort((a,b) => a.code.localeCompare(b.code, undefined, {numeric:true}));
// Folding sections (details.fold[data-fold]) start closed; ui.folds remembers the ones someone opened.
const foldOpen = k => !!(ui.folds || {})[k];
const postable = () => sortedAccounts().filter(a => !a.header);
let accIdx = {src:null, len:-1, map:new Map()};
function acctById(id){
  if (accIdx.src !== books.accounts || accIdx.len !== books.accounts.length) accIdx = {src:books.accounts, len:books.accounts.length, map:new Map(books.accounts.map(a => [a.id, a]))};
  return accIdx.map.get(id);
}
const subOf = id => (acctById(id) || {}).sub || "";
const partyById = id => id ? (books.parties || []).find(p => p.id === id) : undefined;
const partiesOf = kind => books.parties.filter(p => p.kind === kind).sort(byName);
// For pickers on new work: active customers or vendors, plus the one already chosen (keep) even if it has since been made inactive.
const pickParties = (kind, keep) => partiesOf(kind).filter(p => !p.inactive || p.id === keep);
const locById = id => (books.locations || []).find(x => x.id === id);
const deptById = id => (books.departments || []).find(x => x.id === id);
// Drop-down lists of names are sorted A to Z, ignoring case and accents, with numbers in number order.
const nameCmp = (a, b) => String(a ?? "").localeCompare(String(b ?? ""), undefined, {sensitivity:"base", numeric:true});
const byName = (a,b) => nameCmp(a.name, b.name);
const sortByName = list => [...list].sort(byName);
const icText = l => { const a = acctById(l.a), x = locById(l.icl); return a && a.ic && x ? `${a.ic === "rec" ? "due from" : "due to"} ${dimLabel(x)}` : ""; };
const lineLabel = l => { const a = acctById(l.a), p = partyById(l.p), ic = icText(l), it = l.item && typeof itemById === "function" ? itemById(l.item) : null;
  return acctLabel(a) + (p ? ` (${p.name})` : ic ? ` (${ic})` : "") + (it ? ` · ${it.code}${l.qty ? ` ${l.qty > 0 ? "+" : ""}${fmtQty(l.qty)}` : l.sq ? ` × ${fmtQty(l.sq)}` : ""}${l.auto === "cogs" || l.auto === "adj" || l.auto === "out" || l.auto === "in" || l.auto === "bin" ? " (automatic, FIFO)" : ""}` : ""); };
const icAcct = kind => books.accounts.find(a => a.ic === kind && !a.header);
const lineIn = l => (!ui.loc || l.loc === ui.loc) && (!ui.dept || l.dept === ui.dept);
function sums(pred, all=false, lf=null){
  const m = {};
  for (const e of books.entries){ if (!pred(e.date)) continue; for (const l of e.lines) if (all || (lf ? lf(l) : lineIn(l))) m[l.a] = (m[l.a]||0) + l.d - l.c; }
  return m;
}
const nat = (a, raw) => debitNormal(a.cat) ? raw : -raw;
function netIncome(s){ let t = 0; for (const a of books.accounts) if (CATS[a.cat].pl) t += s[a.id]||0; return -t; }

