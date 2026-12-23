"use strict";
/* ---------- State ---------- */
let books = null;
// Hooks that feature files register in as they load (they all load before events.js): X.act[name](button, event) for clicks
// on data-act; X.input and X.change, functions (target) that return true when they handled the event; X.view[id]() draws a
// page; X.forms, functions returning [label, state] pairs for unsaved-work checks; X.attention, functions (att) adding Home
// items (["go:<view>", text, amount]); X.persist, functions run at the start of every save, after bill approvals.
const X = {act:{}, input:[], change:[], view:{}, forms:[], attention:[], persist:[], pageActs:{}, ordMenu:[], ordPanel:[], home:[]};
// Tab bar menus. Each shows as one tab, in the place of its first view, and opens a list of its views, A to Z.
const TAB_MENUS = [
  {id:"create", label:"Create", views:["create", "journal", "documents", "orders", "recurring", "time", "projects", "receipts", "batch-entry", "expense-reports", "amortization", "allocations", "crm", "subscriptions", "pricing", "requisitions", "rev-contracts"]},
  {id:"reports", label:"Reports", views:["reports", "profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger", "consolidation", "sales-report", "inventory-valuation", "inventory-ledger", "lot-tracking", "serial-numbers", "cash-forecast", "ratios", "mgmt-report", "tax-nexus", "marketing-return", "custom-report", "saved-reports", "report-schedules"]},
  {id:"settings", label:"Settings", views:["settings", "getting-started", "help", "tax-zip", "approvals", "accounting-books", "currencies", "accounts", "sales-tax", "locations", "departments", "calendar", "setup", "audit-log", "versions", "reclassify", "merge", "roles", "health-check"]},
  // Each module opens a page listing its parts too (its first view); the module's own page keeps its tabs. The ids match
  // the module views, for their sidebar icons.
  {id:"receivables", label:"Receivables", views:["receivables-home", "receivables", "customer-portal", "allowances"]},
  {id:"payables", label:"Payables", views:["payables-home", "payables", "vendor-portal"]},
  {id:"bank-import", label:"Bank", views:["bank-home", "bank-import"]},
  {id:"fixed-assets", label:"Fixed assets", views:["fixed-assets-home", "fixed-assets"]},
  {id:"inventory", label:"Inventory", views:["inventory-home", "inventory", "purchase-orders", "bins", "costing", "receiving", "landed-costs", "vendor-scorecard", "cost-sheets"]},
  {id:"payroll", label:"Payroll", views:["payroll-home", "payroll", "hr"]},
  {id:"sales-channels", label:"Integrations", views:["integrations-home", "sales-channels", "ramp"]},
  {id:"royalties", label:"Royalties", views:["royalties-home", "royalty-report", "licensors", "license-terms", "product-approvals"]},
  {id:"budgets", label:"Budgets", views:["budgets-home", "budgets", "forecasts", "budget-scenarios"]},
  {id:"planning", label:"Planning", views:["planning-home", "demand-plan", "stock-projection", "plan-forecasts", "open-to-buy", "plan-customers", "plan-licensing", "plan-money", "plan-versions"]},
];
// Create, Reports and Settings each open a page listing their pages (view = the menu's first view), grouped by subject;
// groups and the pages in them show A to Z (renderHub sorts them). Favourites opens a page of the starred ones.
const HUB_GROUPS = {
  create:[
    {label:"Sales", views:["crm", "subscriptions", "pricing", "documents:ar", "documents:sr", "documents:cn", "orders:qt", "orders:so"]},
    {label:"Purchases", views:["requisitions", "documents:ap", "documents:dn", "receipts", "batch-entry", "expense-reports"]},
    {label:"Accounting entries", views:["journal", "recurring", "amortization", "rev-contracts", "allocations"]},
    {label:"Projects & time", views:["projects", "time"]},
  ],
  settings:[
    {label:"Company", views:["getting-started", "help", "setup", "roles", "approvals", "audit-log", "versions"]},
    {label:"Accounts & structure", views:["accounts", "accounting-books", "currencies", "locations", "departments", "calendar", "sales-tax", "tax-zip"]},
    {label:"Clean-up & checks", views:["health-check", "reclassify", "merge"]},
  ],
  "receivables-home":[
    {label:"Customers & invoices", views:["receivables:overview", "receivables:parties", "receivables:ledger", "receivables:statements"]},
    {label:"Getting paid", views:["receivables:pay", "receivables:pp", "receivables:coll", "receivables:rem", "customer-portal", "allowances"]},
  ],
  "payables-home":[
    {label:"Vendors & bills", views:["payables:overview", "payables:parties", "payables:ledger", "payables:t1099"]},
    {label:"Paying", views:["payables:pay", "payables:batch", "payables:pp", "payables:appr", "vendor-portal"]},
  ],
  "bank-home":[{label:"", views:["bank-import:import", "bank-import:rec", "bank-import:dep"]}],
  "fixed-assets-home":[{label:"", views:["fixed-assets:register", "fixed-assets:categories", "fixed-assets:report"]}],
  "inventory-home":[
    {label:"Items", views:["inventory:items", "inventory:assemblies", "costing", "cost-sheets"]},
    {label:"Stock", views:["inventory:stock", "inventory:opening", "inventory:count", "inventory:transfer", "bins", "receiving"]},
    {label:"Buying & selling", views:["purchase-orders", "landed-costs", "vendor-scorecard", "inventory:reorder", "inventory:sales"]},
  ],
  "payroll-home":[
    {label:"Pay", views:["payroll:run", "payroll:runs", "payroll:year"]},
    {label:"People", views:["payroll:emps", "payroll:org", "hr"]},
  ],
  "budgets-home":[{label:"", views:["budgets", "forecasts", "budget-scenarios", "profit-and-loss:budget"]}],
  "planning-home":[{label:"Demand and supply", views:["demand-plan", "stock-projection", "plan-forecasts", "plan-customers"]}, {label:"Buying and money", views:["open-to-buy", "plan-licensing", "plan-money", "plan-versions"]}],
  "royalties-home":[{label:"", views:["royalty-report", "licensors", "license-terms", "product-approvals"]}],
  "integrations-home":[{label:"Online stores", views:["sales-channels:shopify", "sales-channels:amazon", "sales-channels:vendor"]}, {label:"Payments", views:["sales-channels:stripe"]}, {label:"Spend management", views:["ramp"]}],
};
const REPORT_GROUPS = [
  {label:"Financial statements", views:["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger", "consolidation", "mgmt-report"]},
  {label:"Sales & inventory", views:["sales-report", "royalty-report", "inventory-valuation", "inventory-ledger", "lot-tracking", "serial-numbers"]},
  {label:"Analysis", views:["cash-forecast", "ratios", "budget-scenarios", "tax-nexus", "marketing-return"]},
  {label:"Your reports", views:["custom-report", "saved-reports", "report-schedules"]},
];
const REPORT_DESC = {
  "profit-and-loss":"Income and expenses for a period, by account, with comparisons by period, location, department or budget.",
  "balance-sheet":"What the business owns and owes, and its equity, on a date.",
  "cash-flow":"Where cash came from and went: operating, investing and financing.",
  "subscriptions":"Plans billed each period with seats, add-ons, prorated changes and usage over an allowance, renewals and cancellations, and MRR, ARR and churn.",
  "sales-channels":"Shopify orders and payouts, and Amazon settlements, posted from their export files with stock, fees and refunds.",
  "ramp":"Ramp card transactions posted from its export, each category mapped once to an account, against the Ramp card account.",
  "crm":"Leads, opportunities by stage with a weighted pipeline, and calls, emails, meetings and follow-ups.",
  "report-schedules":"Saved reports sent to people every week, month or quarter: due sends show on Home, ready to download and email.",
  "customer-portal":"A page for each customer with their balance, open invoices in full, payments and a Pay button, to download or email.",
  "demand-plan":"A sales forecast for each item from its history and seasons, and what to buy to cover lead times, made into purchase orders.",
  "consolidation":"One profit and loss or balance sheet for several companies, with intercompany eliminations and currency translation.",
  "trial-balance":"Every account’s debit or credit balance, to check the books balance.",
  "general-ledger":"Every transaction on each account, with running balances.",
  "sales-report":"Sales, cost and gross margin by item, category, collection, licensor or customer.",
  "royalty-report":"Royalties owed to each licensor, with advances and yearly minimums, and booking royalty bills.",
  "inventory-valuation":"Stock on hand at cost on a date, aged by when it came in, with slow-moving items.",
  "inventory-ledger":"Each item’s opening stock, every movement and closing stock at cost.",
  "batch-entry":"Enter several bills or paid expenses in one grid, saved together.",
  "lot-tracking":"Every lot of items that track lots: when it came in, where it went and who bought it, for recalls.",
  "cash-forecast":"Cash expected over the next 13 weeks from open invoices, bills and recurring entries.",
  "ratios":"Liquidity, margins, days to collect and pay, and more, over the last 12 periods.",
  "custom-report":"Build your own report from transaction lines or invoices and bills: pick columns, filters and grouping.",
  "saved-reports":"Reports you saved with their filters, to open again in one click.",
  "documents":"Invoices, bills, credit notes, vendor credits and sales receipts.",
  "orders":"Quotes and sales orders, which post nothing until made into an invoice.",
  "receipts":"Photos of receipts, read for vendor, date and total, to make bills or record as paid.",
  "journal":"Journal entries, and every entry in the books with search.",
  "recurring":"Journal entries, invoices and bills that repeat weekly, monthly, quarterly or yearly.",
  "projects":"Jobs with their income, costs, profit, hours and unbilled work.",
  "time":"Hours and mileage, billable to customers or expensed.",
  "setup":"Company name, currency, date format, invoice styling, custom fields, Dropbox sync and backups.",
  "roles":"The people who keep the books and their roles, custom roles, signing in, and the owner PIN.",
  "currencies":"Exchange rates, the currency each customer and vendor deals in, and revaluing open foreign invoices and bills.",
  "accounting-books":"Parallel books, such as a tax book, with their own adjustments on top of the primary books.",
  "allocations":"Costs kept in one location and department, shared out to others each period by percentages or headcount.",
  "amortization":"Prepaid expenses spread over the periods they cover, and revenue recognized as it’s earned, posted each fiscal period.",
  "expense-reports":"Employees’ out-of-pocket expenses with receipts, approved, posted as owed to them, and paid.",
  "approvals":"What needs approval (journal entries, invoices over credit limits, purchase orders, expense reports), and what’s waiting.",
  "audit-log":"Every entry added, changed or deleted, and who closed or reopened the books.",
  "versions":"Copies of the books kept in this browser, to compare with now or restore.",
  "accounts":"The chart of accounts and account categories.",
  "locations":"Locations, each with a 2-digit code; entries balance by location.",
  "departments":"Departments, each with a 3-digit code.",
  "calendar":"The fiscal calendar, and closing the books through a date.",
  "budgets":"Budgets by account and fiscal period, typed in, copied from actuals or uploaded.",
  "sales-tax":"Sales tax rates and their parts, and the sales tax report.",
  "health-check":"Checks the books for problems: unbalanced entries, subledgers that don’t agree, stock below zero and more.",
  "reclassify":"Move transaction lines to another account, location or department in bulk.",
  "merge":"Merge duplicate customers, vendors, items or accounts into one.",
};
const HUB_OF = {reports:REPORT_GROUPS, ...HUB_GROUPS};
// Sales and purchases share the Invoices & bills page, and quotes and sales orders theirs; "view:kind" opens one already showing that kind.
const SUB_PAGES = {
  "profit-and-loss:budget":["Budget vs actual", "The profit and loss next to the budget, in total or side by side by department or location."],
  "documents:ar":["Invoices", "Bill customers for goods and services, and see what each one owes."],
  "documents:sr":["Sales receipts", "Sales paid on the spot, by cash, card or bank."],
  "documents:cn":["Credit notes", "Credit customers for returns and allowances."],
  "orders:qt":["Quotes", "Quotes for customers, which post nothing until made into an invoice."],
  "orders:so":["Sales orders", "Customer orders that set stock aside and can be invoiced in parts, with backorders."],
  "documents:ap":["Bills", "Vendor bills to pay later."],
  "documents:dn":["Vendor credits", "Credits from vendors for returns and allowances."],
  // Module pages: "view:tab" opens the module on that tab.
  "sales-channels:shopify":["Shopify", "Post paid orders, refunds and payouts from Shopify’s Orders and Payouts exports, with stock, tax and fees."],
  "sales-channels:amazon":["Amazon Seller Central", "Post settlement reports as sales by SKU less Amazon’s fees, promotions, refunds and reserves, matching each deposit."],
  "sales-channels:vendor":["Amazon Vendor Central", "Turn Amazon purchase orders into sales orders, and record remittances with co-op, shortages and other deductions."],
  "sales-channels:stripe":["Stripe", "Card payments from Stripe applied to the invoices they pay, less fees, and payouts to the bank."],
  "receivables:overview":["Aging and invoices", "What each customer owes, by age, with the invoices behind every amount."],
  "receivables:parties":["Customers", "Customers’ details, terms, credit limits and channels; add, edit or import them."],
  "receivables:ledger":["AR subledger", "Every receivables transaction, customer by customer, with running balances."],
  "receivables:statements":["Customer statements", "Statements for customers, on screen and as PDFs."],
  "receivables:pay":["Receive payments", "Record payments from customers against their open invoices."],
  "receivables:pp":["Customer deposits", "Money taken before an invoice, applied to invoices later or refunded."],
  "receivables:coll":["Collections", "What’s overdue, days sales outstanding, average days to pay and who owes most."],
  "receivables:rem":["Payment reminders", "Reminders for customers with overdue invoices, firmer as invoices age."],
  "payables:overview":["Aging and bills", "What you owe each vendor, by age, with the bills behind every amount."],
  "payables:parties":["Vendors", "Vendors’ details, terms and 1099 settings; add, edit or import them."],
  "payables:ledger":["AP subledger", "Every payables transaction, vendor by vendor, with running balances."],
  "payables:t1099":["1099s", "Payments to 1099 vendors in a year, and the yearly 1099 report."],
  "payables:pay":["Pay bills", "Pay a vendor’s open bills, with remittance advice."],
  "payables:batch":["Pay several bills", "Pay open bills across vendors due by a date, one payment per vendor."],
  "payables:pp":["Vendor prepayments", "Money paid before a bill, applied to bills later or refunded."],
  "payables:appr":["Bill approvals", "Bills a bookkeeper entered, waiting for the owner’s approval before they can be paid."],
  "bank-import:import":["Import a statement", "Bank and credit card CSV files, matched to the books with rules."],
  "bank-import:rec":["Reconcile", "Tick cleared transactions until they match the statement’s ending balance."],
  "bank-import:dep":["Bank deposits", "Group receipts waiting in Undeposited funds into one deposit."],
  "fixed-assets:register":["Asset register", "Fixed assets, their depreciation each period, disposals and purchases to add."],
  "fixed-assets:categories":["Asset categories", "Default life and accounts for each kind of asset."],
  "fixed-assets:report":["Fixed asset report", "Cost, depreciation and book value rolled forward for a period."],
  "inventory:items":["Items", "Products with their SKU, category, collection, prices, margins and stock; add, edit or import them."],
  "inventory:assemblies":["Assemblies", "Bills of materials, and building finished items from their components."],
  "inventory:stock":["Stock on hand", "Quantity and value of each item, by location, on a date."],
  "inventory:opening":["Opening stock", "Stock you had before you started using the app, at its cost."],
  "inventory:count":["Stock count", "Enter what you counted; the differences post as adjustments."],
  "inventory:transfer":["Transfer", "Move stock from one location to another at its cost."],
  "inventory:reorder":["Reorder", "Items at or below their reorder point, made into purchase orders by vendor."],
  "inventory:sales":["Sales by item", "Quantity sold, revenue, cost and margin for each item over a period."],
  "payroll:run":["Run payroll", "Work out and post a pay run for your employees."],
  "payroll:runs":["Pay runs", "Pay runs posted, with pay stubs and tax payments."],
  "payroll:year":["Year-end", "A W-2 style summary for each employee, with a CSV."],
  "payroll:emps":["Employees", "Employees, their pay, withholding, title and manager."],
  "payroll:org":["Org chart", "Active employees by manager."],
};
const pageBase = k => String(k).split(":")[0];
const pageName = k => SUB_PAGES[k] ? SUB_PAGES[k][0] : VIEWS[k];
const pageDesc = k => SUB_PAGES[k] ? SUB_PAGES[k][1] : (REPORT_DESC[k] || "");
const menuOf = view => TAB_MENUS.find(m => m.views.includes(view));
const VIEWS = {"home":"Home","reports":"Reports","create":"Create","settings":"Settings","favourites":"Favourites","journal":"Journal","documents":"Invoices & bills","orders":"Quotes & sales orders","recurring":"Recurring","fixed-assets":"Fixed assets","saved-reports":"Saved reports","cash-forecast":"Cash flow forecast","inventory-ledger":"Inventory ledger","lot-tracking":"Lot tracking","approvals":"Approvals","expense-reports":"Expense reports","amortization":"Amortization & deferrals","allocations":"Allocations","accounting-books":"Accounting books","currencies":"Currencies","consolidation":"Consolidated statements","demand-plan":"Demand planning","customer-portal":"Customer portal","report-schedules":"Report schedules","crm":"Sales pipeline","subscriptions":"Subscriptions","sales-channels":"Online stores","ramp":"Ramp","integrations-home":"Integrations","royalties-home":"Royalties","budgets-home":"Budgets","licensors":"Licensors","license-terms":"License terms","batch-entry":"Batch entry","royalty-report":"Royalty report","inventory-valuation":"Inventory valuation","sales-report":"Sales and margins","profit-and-loss":"Profit & loss","balance-sheet":"Balance sheet","cash-flow":"Cash flow","trial-balance":"Trial balance","general-ledger":"General ledger","receivables":"Receivables","payables":"Payables","bank-import":"Bank","receivables-home":"Receivables","payables-home":"Payables","bank-home":"Bank","fixed-assets-home":"Fixed assets","inventory-home":"Inventory","payroll-home":"Payroll","month-end-close":"Month-end close","health-check":"Books health check","inventory":"Inventory","accounts":"Accounts","budgets":"Budgets","sales-tax":"Sales tax","locations":"Locations","departments":"Departments","calendar":"Calendar","setup":"Company","audit-log":"Audit log","ratios":"Financial ratios","versions":"Earlier versions","time":"Time & mileage","reclassify":"Reclassify transactions","merge":"Merge duplicates","custom-report":"Custom report","projects":"Projects","payroll":"Payroll","receipts":"Receipts","roles":"Users and roles"};
const ui = {view:"home", from:`${YEAR}-01-01`, to:TODAY, draft:null, filter:"", shown:60, preset:"ytd", flashId:null, loc:"", dept:"", cmp:"", drills:[], gl:null, setup:null, calDraft:null, calYear:""};
try { const p = JSON.parse(localStorage.getItem("ledger-period") || "null"); if (p && p.from && p.to) Object.assign(ui, p); } catch(e){}

const sortedAccounts = () => [...books.accounts].sort((a,b) => a.code.localeCompare(b.code, undefined, {numeric:true}));
// Folding sections (details.fold[data-fold]) start closed; ui.folds remembers the ones someone opened.
const foldOpen = k => !!(ui.folds || {})[k];
// For sections that start open: open unless folded by hand (the click handler records either way in ui.folds).
const foldOpenDef = (k, dflt) => { const v = (ui.folds || {})[k]; return v === undefined ? dflt : !!v; };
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
  return acctLabel(a) + (p ? ` (${p.name})` : ic ? ` (${ic})` : "") + (it ? ` · ${it.code}${l.qty ? ` ${l.qty > 0 ? "+" : ""}${fmtQty(l.qty)}` : l.sq ? ` × ${fmtQty(l.sq)}` : ""}${l.auto === "cogs" || l.auto === "adj" || l.auto === "out" || l.auto === "in" || l.auto === "bin" ? " (automatic)" : ""}` : ""); };
const icAcct = kind => books.accounts.find(a => a.ic === kind && !a.header);
const lineIn = l => (!ui.loc || l.loc === ui.loc) && (!ui.dept || l.dept === ui.dept);
function sums(pred, all=false, lf=null){
  const m = {};
  for (const e of books.entries){ if (!pred(e.date)) continue; for (const l of e.lines) if (all || (lf ? lf(l) : lineIn(l))) m[l.a] = (m[l.a]||0) + l.d - l.c; }
  return m;
}
const nat = (a, raw) => debitNormal(a.cat) ? raw : -raw;
function netIncome(s){ let t = 0; for (const a of books.accounts) if (CATS[a.cat].pl) t += s[a.id]||0; return -t; }

