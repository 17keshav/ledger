"use strict";
/* ---------- Help (the ? beside every page title, and Settings, view "help"; names prefixed hp) ----------
   HELP [{k, t title, v [views it explains], b [paragraphs; "- " starts a list item], see [other article keys]}]. The ? on a
   page opens the article for that page (hpFor: the first whose v names the view, else a short note from REPORT_DESC) in the
   shared dialog, with a search over every article (hpSearch) and links to related ones. Plain text only, escaped. */
const HELP = [
  {k:"start", t:"Getting started", v:["getting-started", "setup", "help"], see:["accounts", "calendar", "backup"], b:[
    "Set up a company in this order: the fiscal calendar, the chart of accounts, locations and departments, sales tax, then opening balances, customers, vendors and items. Settings, Getting started lists the steps and ticks the ones it can see in your books.",
    "Set the fiscal calendar first. Once entries are dated in a period and the books are closed through it, the calendar can’t move that period.",
    "Opening balances go in as one journal entry dated the day before you start. Enter invoices customers still owe and bills you still owe as invoices and bills instead, so they show in aging and can be paid; leave their total out of the opening entry.",
    "Your books are saved in this browser. Connect Dropbox sync or download backups so they aren’t only here."]},
  {k:"journal", t:"Journal entries", v:["journal", "recurring", "batch-entry"], see:["closing", "reports"], b:[
    "A journal entry moves amounts between accounts. Debits must equal credits, and each location must balance on its own: when lines are in different locations the app adds intercompany lines for you.",
    "Every line needs an account, a location and a department. Lines on receivables or payables need a customer or vendor.",
    "- Recurring: repeat an entry, invoice or bill every week, month, quarter or year, created on its date or when you open the company.",
    "- Reverse on a date: an entry can reverse itself automatically, for accruals.",
    "- Batch entry: type many bills or paid expenses in a grid and save them together.",
    "Entries dated on or before the closing date can’t be added, changed or deleted. Every change is kept in the audit log."]},
  {k:"docs", t:"Invoices, bills and credit notes", v:["documents"], see:["payments", "parties", "items", "tax"], b:[
    "Invoices and bills post to receivables and payables, with item lines taking stock in or out at cost. Credit notes and vendor credits undo part or all of one; a sales receipt is a sale paid on the spot, debiting a bank or Undeposited funds account instead of receivables.",
    "Select any document to preview it as it prints. The Actions menu edits, copies, emails, prints, downloads it as a PDF, receives or pays it, writes it off, repeats it, reverses it or deletes it.",
    "Invoice numbers are unique across the company; bill numbers are unique per vendor.",
    "A customer over their credit limit, or a licensed item outside its license terms, shows a warning before the invoice saves.",
    "Tick documents in the list to print them together, download them as one PDF or delete them."]},
  {k:"payments", t:"Getting paid and paying bills", v:["receivables", "payables", "vendor-portal"], see:["bank", "docs", "collections"], b:[
    "Receive payments and Pay bills apply money to open invoices and bills. A payment can go to Undeposited funds and be grouped into one bank deposit later, under Bank, Deposits.",
    "Customer deposits and vendor prepayments hold money taken or paid before the invoice or bill exists, then apply it once it does.",
    "The vendor portal makes a page per vendor with open purchase orders, bills still owed and recent payments, to download or email.",
    "Pay several bills at once picks open bills across vendors due by a date and makes one payment per vendor, with remittance advice PDFs.",
    "The aging tables show what’s owed by how overdue it is. Every amount opens the documents behind it."]},
  {k:"collections", t:"Collections, reminders and statements", v:["customer-portal"], see:["payments", "allowances"], b:[
    "Receivables, Collections shows what’s owed and overdue, days sales outstanding, average days to pay and the customers with the most overdue.",
    "Reminders lists customers with overdue invoices. The email gets firmer as the oldest invoice ages (friendly, then firm from 31 days, final from 61) and attaches a statement.",
    "Statements show each customer’s activity and balance, on screen or as PDFs. The customer portal makes a page per customer with their open invoices and pay links, to download or email.",
    "An invoice that won’t be collected can be written off to bad debts from the invoice list."]},
  {k:"parties", t:"Customers and vendors", v:[], see:["docs", "payments"], b:[
    "Customers need a name, terms, an email, a sales channel and a bill-to address; vendors the same without the channel. Rows missing any show a Missing details pill.",
    "The sales channel (blank for wholesale, or Retail) decides the royalty rate on licensed items and how planning prices forecasts.",
    "Import customers or vendors from a CSV file on the list. The whole file is checked first and nothing is added if any row has a problem.",
    "Copy makes a new one filled in from another. Make inactive hides one from new work while keeping its history."]},
  {k:"allowances", t:"Customer allowances", v:["allowances"], see:["collections", "docs"], b:[
    "A program accrues a share of a customer’s net sales (invoices and sales receipts less credit notes, before tax) at the end of each fiscal period: it lowers revenue through Customer allowances and holds the amount in Accrued customer allowances, a liability.",
    "When the customer pays short and keeps the difference as an allowance, Record a deduction takes it off that invoice. What’s accrued for them is used first; anything over that lowers net sales in the deduction’s period.",
    "Accruals already posted don’t change when sales do later. Home says when accruals are due."]},
  {k:"items", t:"Items and inventory", v:["inventory", "inventory-home", "inventory-ledger", "inventory-valuation", "lot-tracking", "serial-numbers", "bins"], see:["costing", "po", "orders", "landed"], b:[
    "Each item has a SKU, category, collection, wholesale price, MSRP and the accounts it posts to. Licensed items carry their licensor and royalty rates.",
    "Stock is valued at cost and the inventory accounts always equal the value of stock on hand. The app replays every movement in date order each time you save, so a back-dated bill corrects everything after it.",
    "- Opening stock brings in what you already hold.",
    "- Stock counts post the difference from what the books say.",
    "- Transfers move stock between locations.",
    "- Assemblies build a finished item from components.",
    "- Lots, serial numbers, bins and case packs can be turned on per item.",
    "Reports: the inventory ledger shows every movement item by item; inventory valuation values stock on a date and ages it; lot tracking and serial numbers follow each lot or unit to the customers who got it."]},
  {k:"costing", t:"Cost methods", v:["costing"], see:["items", "landed", "po"], b:[
    "Each item is costed by FIFO (oldest stock first), average cost, or a standard cost, and the method can change from a date.",
    "A standard-cost item is held and sold at its standard; bills post at standard and the difference from the vendor’s price goes to Purchase price variance. Setting a new standard revalues the stock on hand.",
    "Purchase orders and bills fill in the standard cost, else the latest cost, and you can type over it.",
    "Inventory sold, when turned on, posts the stock taken by sales to a separate account from that date."]},
  {k:"po", t:"Purchase orders and receiving", v:["purchase-orders", "receiving", "vendor-scorecard", "requisitions"], see:["items", "landed", "costing"], b:[
    "A purchase order posts nothing. Make bill fills a bill with what’s still on order, so an order can be billed in parts; it’s done when every line is billed. A bill that differs from the order (quantities, costs, items) needs Save with these differences ticked.",
    "Receive the goods separately from the bill, set on the order, posts goods received not billed when they arrive and clears it when the bill comes, in either order.",
    "The reorder list and demand planning suggest orders by vendor. The vendor scorecard measures on-time delivery, lead times and billed cost against what was ordered."]},
  {k:"landed", t:"Landed costs", v:["landed-costs"], see:["costing", "po"], b:[
    "Freight, duty and brokerage can be added to the cost of the receipts they belong to, split by value or by quantity.",
    "The share for units still on hand goes onto their stock value; the share for units already sold goes to cost of sales. Standard-cost items take theirs to Purchase price variance."]},
  {k:"cost-sheets", t:"Cost sheets", v:["cost-sheets"], see:["costing", "po", "royalties"], b:[
    "Cost a product before ordering it: the factory price plus duty on it, freight and other costs make the landed cost.",
    "The margin is what’s left of the wholesale price and the MSRP after the landed cost and any royalty. With a target margin, the sheet shows the most you can pay the factory.",
    "When it works, Make the item adds it to Items (at the landed cost as its standard cost if ticked), and Make a purchase order orders the quantity from the vendor at the factory price. A cost sheet posts nothing."]},
  {k:"orders", t:"Quotes, sales orders and shipping", v:["orders"], see:["docs", "items"], b:[
    "Quotes and sales orders post nothing. A quote can become a sales order; a sales order is invoiced in parts, capped at stock at its location, with the rest on backorder. Quantities left on open orders are committed stock.",
    "Ship records a shipment with a packing slip; an order with shipments invoices what’s shipped. Drop ship makes a purchase order delivered straight to the customer.",
    "Price levels, quantity breaks and promotions fill in prices on orders and invoices."]},
  {k:"bank", t:"Bank import and reconciliation", v:["bank-import", "bank-home"], see:["payments", "closing"], b:[
    "Import a bank or card CSV file. Lines that match an entry already in the books are linked to it instead of posted again; payments matching open invoices or bills pay them; rules fill in the account for lines you see every month.",
    "Reconcile ticks cleared transactions until the cleared balance equals the statement’s ending balance. Only the latest reconciliation for an account can be undone, and changes to reconciled transactions are flagged.",
    "Deposits groups receipts waiting in Undeposited funds into one deposit, as it shows on the statement."]},
  {k:"closing", t:"Month-end close and closing the books", v:["month-end-close", "health-check", "audit-log"], see:["bank", "reports", "mgmt"], b:[
    "The month-end checklist lists the steps for each fiscal period. Some tick themselves from the books (bank imports, reconciliations, recurring entries, depreciation, royalties, stock, backups, the health check); tick the rest by hand.",
    "Closing the books through a date stops entries on or before it from being added, changed or deleted. Only the owner can close or reopen.",
    "The books health check runs 16 checks, from unbalanced entries to vendors missing a tax ID. Problems marked bad show on Home."]},
  {k:"reports", t:"Reports", v:["reports", "favourites", "profit-and-loss", "balance-sheet", "cash-flow", "trial-balance", "general-ledger", "sales-report", "ratios", "cash-forecast", "saved-reports", "custom-report", "report-schedules"], see:["budgets", "mgmt", "closing"], b:[
    "Every report opens on this period for the whole company. Compare by period, location, department or budget, switch between accrual and cash basis, and tick Non-zero lines only to hide empty accounts.",
    "Select any amount to see what makes it up. Back returns to the report as you left it.",
    "Columns adds, removes and reorders columns, and is remembered in this browser.",
    "Sales and margins shows sales by item, category, collection, licensor or customer at cost; financial ratios track liquidity, margins and days to collect and pay over 12 periods; the cash flow forecast looks 13 weeks ahead. Star any page to add it to Favourites.",
    "Save as custom report keeps a report’s filters under a name; report schedules remind you when one is due to send. Statements download as Excel, CSV or PDF."]},
  {k:"mgmt", t:"Management report", v:["mgmt-report"], see:["reports", "budgets", "closing"], b:[
    "A month-end report for owners or a board: the period’s results against the budget, the period before, the year to date and a year ago; the balance sheet against the period before; cash in and out; and key figures.",
    "Write what happened and why in the box under each part. It’s kept with that period, so the report for a past month keeps its commentary.",
    "It’s for the whole company on the accrual basis. Download PDF makes the copy to send."]},
  {k:"budgets", t:"Budgets and forecasts", v:["budgets", "forecasts", "budget-scenarios", "budgets-home"], see:["planning", "reports"], b:[
    "A budget holds amounts by account, location, department and fiscal period, typed in, copied from actual results or uploaded. The P&L compares with it.",
    "A forecast is a budget whose ended periods hold the actual results and whose rest comes from a budget, a run rate or last year. Keep a copy to freeze one.",
    "Budget scenarios set every budget of a year side by side with a reforecast for each."]},
  {k:"planning", t:"Planning", v:["planning-home", "demand-plan", "stock-projection", "plan-forecasts", "open-to-buy", "plan-customers", "plan-licensing", "plan-money", "plan-versions"], see:["budgets", "po", "royalties"], b:[
    "Every planning page uses the same forecast per item for the next 12 periods, worked out from sales (wholesale and retail-and-online separately), raised by promotions with an expected lift, or typed over on Forecasts and accuracy.",
    "- Stock projection: stock week by week, when it runs out and orders that arrive too late.",
    "- Open-to-buy: what you can still buy by category and period, at cost.",
    "- Key customers, Licensing outlook and Plan to budget show the plan by customer, against licensors’ minimums, and in money, which can be made into a forecast.",
    "- Plan versions keep a copy of the plan to compare with later."]},
  {k:"royalties", t:"Royalties and license terms", v:["royalties-home", "royalty-report", "licensors", "license-terms"], see:["items", "planning", "approvals-lic"], b:[
    "Royalties are owed on net sales of licensed items: the wholesale rate on wholesale sales, and the retail rate for Retail customers, Shopify, Amazon Seller Central and sales receipts with no customer. The rates in force on each sale’s date are used, and returns are priced at the terms of the invoice they undo.",
    "Booking royalties makes a bill to the licensor, using up any advance first and adding a shortfall against the yearly minimum. When less is owed than was booked, it makes a vendor credit.",
    "License terms set start and end dates, sell-off days, territory and channels; invoices outside them warn before saving."]},
  {k:"approvals-lic", t:"Licensor product approvals", v:["product-approvals"], see:["royalties", "items", "po"], b:[
    "Licensors approve each licensed product in stages, such as concept, pre-production sample and production sample. Record each submission when you send it, then the licensor’s decision: approved, approved with changes, or rejected with their comments. Attach the artwork, photos or the licensor’s approval form.",
    "Approving a later stage covers the earlier ones. If a stage is rejected, record the next submission of the same stage.",
    "Settings choose the stage needed before a purchase order and before an invoice, and whether a missing approval warns or stops them. Invoices can still go through with Sell anyway. Checks start once the first submission is recorded, so mark items already on sale as approved first.",
    "- Licensors that don’t need approvals can be ticked off under Settings.",
    "- Home mentions submissions waiting longer than the days you set, and items on open sales orders that aren’t approved for sale."]},
  {k:"tax", t:"Sales tax and nexus", v:["sales-tax", "tax-zip", "tax-nexus"], see:["docs", "parties"], b:[
    "Tax rates can have several parts (state, county, city), each owed to its account. A customer can have their own rate or be exempt, and items can be marked not taxable. Rates by ZIP code can be uploaded.",
    "Sales tax nexus measures sales shipped to each state against its economic nexus threshold, so you know where to register. Thresholds were set from published guides in December 2026 and change; confirm the states you’re near and type their figures with Edit test.",
    "Nothing is filed for you."]},
  {k:"marketing", t:"Marketing return by channel", v:["marketing-return"], see:["reports", "planning"], b:[
    "Shows each sales channel’s sales and gross margin against what you spend marketing it: spend as a share of sales, sales per dollar spent and margin after marketing.",
    "Choose the marketing accounts under Marketing accounts. Spend takes the channel of its vendor (such as Amazon Ads for Amazon Seller Central), else of its account; the rest is shown as not assigned, or spread by sales if ticked."]},
  {k:"assets", t:"Fixed assets", v:["fixed-assets", "fixed-assets-home"], see:["closing"], b:[
    "The register holds each asset with its cost, salvage value, life in fiscal periods and accounts. Depreciation is straight line, posted each period, starting part-way through the first.",
    "Assets can be added from bills and journal entries on long-term asset accounts, imported from CSV, and disposed of. Home says when depreciation is due."]},
  {k:"payroll", t:"Payroll", v:["payroll", "payroll-home", "hr"], see:["closing"], b:[
    "A pay run works out gross pay, Social Security, Medicare, flat federal and state withholding, other deductions and employer taxes, and posts them by each employee’s location and department, with pay stubs as PDFs.",
    "Time off builds up with each pay run; benefits add employee and employer shares. The quarterly and yearly summaries give the figures for Forms 941 and 940 and a W-2 style summary.",
    "Nothing is filed or paid for you."]},
  {k:"integrations", t:"Online stores and Ramp", v:["integrations-home", "sales-channels", "ramp"], see:["bank", "docs"], b:[
    "Shopify, Amazon Seller Central, Amazon Vendor Central and Stripe are brought in from their export files, since their systems can’t be reached from a browser-only app. Each file posts all or nothing, and the same order or payout is never posted twice.",
    "Ramp takes card transactions, reimbursements, Bill Pay and statement payments from Ramp’s exports, mapping Ramp categories to accounts once."]},
  {k:"users", t:"Users, roles and approvals", v:["roles", "approvals"], see:["closing", "backup"], b:[
    "Each browser uses a company as Owner, Bookkeeper or Read only, or a custom role. A bookkeeper can’t delete entries or accounts or close the books; the owner PIN brings back owner rights.",
    "Approvals can hold journal entries, invoices over a credit limit, bills and purchase orders over an amount until someone who can approve does.",
    "Sign-in is per browser, not a server login: it guards against mistakes, not someone determined."]},
  {k:"backup", t:"Backups, earlier versions and Dropbox", v:["versions"], see:["start", "users"], b:[
    "The books are saved in this browser. Download a backup from Settings, Company, or connect Dropbox sync to keep each company in your own Dropbox and use it from other browsers.",
    "Earlier versions keeps a copy of the books each day and before big changes, to compare with or put back.",
    "Supporting documents aren’t in backup files; with Dropbox sync they’re kept in Dropbox."]},
  {k:"accounts", t:"Chart of accounts, locations and departments", v:["accounts", "locations", "departments", "reclassify", "merge", "accounting-books", "currencies", "consolidation"], see:["start", "reports"], b:[
    "Accounts have a 5-digit code and a category that decides where they report. Header accounts group others and can nest under each other; postings only go to regular accounts.",
    "Locations have 2-digit codes and departments 3-digit codes. Every line carries one of each, and each location balances on its own.",
    "Reclassify moves lines to another account, location or department; Merge duplicates joins two customers, vendors, items or accounts."]},
  {k:"calendar", t:"Fiscal calendar", v:["calendar"], see:["start", "closing"], b:[
    "Choose the month your fiscal year starts, and calendar months or 4-4-5 periods. Reports, budgets, depreciation and the month-end checklist all follow these periods.",
    "A calendar change that would move periods with closed entries is refused."]},
  {k:"projects", t:"Projects, time and expenses", v:["projects", "time", "expense-reports", "receipts", "subscriptions", "crm", "pricing", "amortization", "allocations", "rev-contracts"], see:["docs"], b:[
    "Projects collect the income and costs of the entries assigned to them, with budgets, profit and unbilled amounts.",
    "Time and mileage can be billed to customers; billable bill lines wait for their customer’s next invoice.",
    "Receipts read a photo into a bill; expense reports are approved and paid; subscriptions invoice plans each period; amortization spreads prepaid expenses and deferred revenue."]},
];
const hpByKey = k => HELP.find(h => h.k === k) || null;
const hpFor = v => HELP.find(h => h.v.includes(v)) || null;
function hpSearch(q){
  const w = keyOf(q).split(/\s+/).filter(Boolean); if (!w.length) return [];
  return HELP.map(h => { const t = keyOf(h.t), b = keyOf(h.b.join(" ")); let s = 0; for (const x of w){ if (t.includes(x)) s += 3; else if (b.includes(x)) s += 1; else return null; } return {h, s}; }).filter(Boolean).sort((a, b) => b.s - a.s).map(r => r.h);
}
function hpBody(h){
  let out = "", list = [];
  const flush = () => { if (list.length){ out += `<ul>${list.map(t => `<li>${esc(t)}</li>`).join("")}</ul>`; list = []; } };
  for (const p of h.b){ if (p.startsWith("- ")) list.push(p.slice(2)); else { flush(); out += `<p>${esc(p)}</p>`; } }
  flush(); return out;
}
// The dialog: the page's article (or the one picked), related articles, and a search over all of them.
function hpOpen(v, key){
  const h = key ? hpByKey(key) : hpFor(v), dlg = $("#ledger"), name = VIEWS[v] || "";
  const art = h ? `<h3>${esc(h.t)}</h3>${hpBody(h)}${(h.see || []).length ? `<p class="hint">Related: ${h.see.map(k => hpByKey(k)).filter(Boolean).map(r => `<button class="linkish" data-act="help-art" data-k="${r.k}">${esc(r.t)}</button>`).join(", ")}</p>` : ""}`
    : `<h3>${esc(name)}</h3><p>${esc(REPORT_DESC[v] || "This page has no help article of its own yet. Search below, or see all topics.")}</p>`;
  dlg.innerHTML = `<div class="dlg-head"><h2>Help</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="hp-dlg stack" style="padding:16px 20px 20px">
      <label>Search help<input data-hp-q placeholder="Such as closing the books, royalties or landed costs" autocomplete="off"></label>
      <div id="hp-res"></div>
      <article class="hp-art" id="hp-art" data-view="${esc(v)}">${art}</article>
      <p style="margin:0"><button class="linkish" data-act="help-all">All help topics</button></p></div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
function hpList(list){ return list.length ? `<ul class="hp-list">${list.map(h => `<li><button class="linkish" data-act="help-art" data-k="${h.k}">${esc(h.t)}</button></li>`).join("")}</ul>` : `<p class="hint" style="margin:0">Nothing matches. Try another word.</p>`; }
function renderHelp(){
  const q = (ui.x && ui.x.hp && ui.x.hp.q) || "", list = q ? hpSearch(q) : HELP.slice().sort((a, b) => nameCmp(a.t, b.t)), open = ui.x && ui.x.hp && ui.x.hp.k;
  const h = open && hpByKey(open);
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">How each part of the app works. The ? beside any page’s title opens the help for that page.</p>
      <label>Search help<input data-hp-page value="${esc(q)}" placeholder="Such as closing the books, royalties or landed costs" style="max-width:24em"></label>
      ${hpList(list)}</section>
    ${h ? `<section class="panel stack hp-art" id="hp-page-art"><h2>${esc(h.t)}</h2>${hpBody(h)}${h.v.filter(x => VIEWS[x]).length ? `<p class="hint">Pages: ${h.v.filter(x => VIEWS[x]).map(x => `<button class="linkish" data-act="go" data-view="${x}">${esc(VIEWS[x])}</button>`).join(", ")}</p>` : ""}</section>` : ""}</div>`;
}
VIEWS["help"] = "Help";
REPORT_DESC["help"] = "How each part of the app works, searchable, with links to the pages.";
X.view["help"] = renderHelp;
X.act["help"] = b => hpOpen(b.dataset.view || ui.view);
X.act["help-art"] = b => {
  if (ui.view === "help" && !b.closest("#ledger")){ (ui.x ||= {}).hp = {...(ui.x.hp || {}), k:b.dataset.k}; render(); const a = $("#hp-page-art"); if (a) a.scrollIntoView({block:"nearest"}); return; }
  const art = $("#hp-art"); hpOpen(art ? art.dataset.view : ui.view, b.dataset.k);
};
X.act["help-all"] = () => { const r = $("#hp-res"); if (r) r.innerHTML = hpList(HELP.slice().sort((a, b) => nameCmp(a.t, b.t))); };
let hpTimer = null;
X.input.push(t => {
  if (t.hasAttribute("data-hp-q")){ const r = $("#hp-res"); if (r) r.innerHTML = t.value.trim() ? hpList(hpSearch(t.value)) : ""; return true; }
  if (t.hasAttribute("data-hp-page")){ (ui.x ||= {}).hp = {...(ui.x.hp || {}), q:t.value}; clearTimeout(hpTimer); hpTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-hp-page]", pos); }, 250); return true; }
  return false;
});
X.change.push(t => t.hasAttribute("data-hp-q") || t.hasAttribute("data-hp-page"));
