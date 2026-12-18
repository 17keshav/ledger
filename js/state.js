"use strict";
/* ---------- State ---------- */
let books = null;
// Tab bar menus. Each shows as one tab, in the place of its first view, and opens a list of its views, A to Z.
const TAB_MENUS = [
  {id:"create", label:"Create", views:["journal", "documents", "orders", "recurring", "time", "projects", "receipts"]},
  {id:"reports", label:"Reports", views:["profit-and-loss", "balance-sheet", "cash-flow", "cash-forecast", "trial-balance", "general-ledger", "inventory-ledger", "inventory-valuation", "sales-report", "royalty-report", "health-check", "ratios", "custom-report", "saved-reports"]},
  {id:"settings", label:"Settings", views:["accounts", "budgets", "sales-tax", "locations", "departments", "calendar", "setup", "audit-log", "versions", "reclassify", "merge", "roles"]}
];
const menuOf = view => TAB_MENUS.find(m => m.views.includes(view));
const VIEWS = {"home":"Home","journal":"Journal","documents":"Invoices & bills","orders":"Quotes & orders","recurring":"Recurring","fixed-assets":"Fixed assets","saved-reports":"Saved reports","cash-forecast":"Cash flow forecast","inventory-ledger":"Inventory ledger","royalty-report":"Royalties","inventory-valuation":"Inventory valuation","sales-report":"Sales and margins","profit-and-loss":"Profit & loss","balance-sheet":"Balance sheet","cash-flow":"Cash flow","trial-balance":"Trial balance","general-ledger":"General ledger","receivables":"Receivables","payables":"Payables","bank-import":"Bank import","month-end-close":"Month-end close","health-check":"Books health check","inventory":"Inventory","accounts":"Accounts","budgets":"Budgets","sales-tax":"Sales tax","locations":"Locations","departments":"Departments","calendar":"Calendar","setup":"Company","audit-log":"Audit log","ratios":"Financial ratios","versions":"Earlier versions","time":"Time & mileage","reclassify":"Reclassify transactions","merge":"Merge duplicates","custom-report":"Custom report","projects":"Projects","payroll":"Payroll","receipts":"Receipts","roles":"Users and roles"};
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

