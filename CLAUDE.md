# Accounting Software (Ledger)

A bookkeeping app in HTML, CSS and plain JavaScript, with no build step and no dependencies to install: `index.html` (markup),
`css/styles.css`, and `js/*.js`, one file per area. `ledger.html` is the original single-file version, kept for reference.
It is published as a website on GitHub Pages at https://17keshav.github.io/ledger/ (public repo 17keshav/ledger, served from main). It started as a Claude artifact; that artifact was deleted and the website is the only version now.

Features: a Home page (cash, receivables, payables, net income, what needs attention, quick actions, a 12-period income and
expenses chart, recent entries); double-entry journal; P&L (detail and summary views), balance sheet, cash flow, trial balance, general ledger with drill-down;
closing the books through a date (`books.lockDate`); an audit log of every entry added, changed or deleted (`books.audit`, Settings, Audit log); a backup reminder on Home; recurring journal entries, invoices and bills (Create, Recurring; `books.recurring`); customer statements (Receivables, Statements: on screen and as PDFs, `stmtData`, `stmtPdf`); emailing invoices and credit notes (opens the email app through mailto with the PDF downloaded to attach, or the Web Share API with the PDF attached; `js/email.js`); reversing any entry, invoice or bill without stock lines, and journal entries that reverse automatically on a date (`js/reversals.js`); a fixed asset register with straight-line depreciation posted each fiscal period, disposals, asset categories, adding assets from bills and journal entries on long-term asset accounts, and a roll-forward asset report (Create, Fixed assets; `js/fixed-assets.js`, `js/fixed-asset-tools.js`); a 13-week cash flow forecast (Reports; `js/forecast.js`); 1099 tracking for vendors and a yearly 1099 report (Payables, 1099s; `js/vendor-1099.js`); quotes and purchase orders that post nothing until made into an invoice or bill, with PDFs and email (Create, Quotes & orders; `js/orders.js`, `js/order-pdf.js`: `ordPdfBlob`, `openOrdEmail`; `o.emailed`); a reorder list that creates purchase orders by vendor (Inventory, Reorder); importing the fixed asset register from CSV (`faImport`); search everywhere from the header box (press /; `js/search.js`); an inventory ledger report, item by item, with opening and closing stock at FIFO cost and every movement between (Reports; `js/inventory-ledger.js`); a royalty report by licensor and item: net sales of licensed items (invoices less credit notes) times the wholesale royalty rate, or the retail rate for customers whose sales channel is Retail, using the licensor and rates the item had on each sale's date (item royalty history, `x.rh`), with booking royalty bills to licensors that use up advances first and add yearly-minimum shortfalls (Reports, Royalties; `js/royalty.js`); sales by item, category, collection, licensor or customer with FIFO cost and gross margin (Reports, Sales and margins; `js/sales-report.js`); item margins (Items table and item window); customer credit limits that warn on invoices (`p.limit`, `creditHtml`); license terms per licensor (start and end dates, sell-off days, territory by location, wholesale/retail channels) checked on customer invoices, with Home warnings for licenses ending, sell-off periods and stock left under ended licenses (Inventory, Items, License terms; `js/license-terms.js`), and purchase orders and the reorder list warn when a license has ended or stock would outlast its sell-off at the last 90 days' sales rate (`licBuyWarning`, `licOrdHtml`); an inventory valuation report as of a date by item, category, collection or licensor, aged by FIFO receipts (0–90, 91–180, 181–365, over a year) with slow-moving items (Reports; `js/inventory-valuation.js`, `ivalData`);
a month-end close checklist per fiscal period (sidebar, Month-end close; `js/close-checklist.js`): standard steps in `CLOSE_STEPS`, some checked automatically from the books (bank imports, recurring entries, depreciation, unbooked royalties, stock below zero, backup, closing the books), the rest ticked by hand (`books.closeDone` {periodEnd: {stepId: date}}); steps can be removed or added (`books.closeSteps` {hide, custom}); it opens on last period, or the first after the closing date, and Home says when that period has steps left (`clAttention`);
comparisons by period, location, department or budget (in total, or side by side by department or location); budgets by account and fiscal period (typed in, copied from actuals, or uploaded); receivables and payables aging and subledgers; receive payments and pay bills;
bank and credit card CSV import with rules and reconciliation; inventory with FIFO costing, counts, transfers, linking an existing
balance; invoices, bills, customer credit notes and vendor credits; sales tax with multi-part rates; multiple companies;
custom and 4-4-5 fiscal calendars; intercompany lines between locations; CSV/Excel import and export; invoice PDFs; P&L, balance sheet and cash flow downloads as Excel, CSV or PDF (`stXlsx`, `stCsv`, `stPdf` in `js/export.js`, read from the statement on screen).

## Running it

Open `index.html` through a local web server (VS Code's Live Server extension, or `npx serve .`), or use the live site. On the website it saves to the
browser's localStorage only.

## Claude platform dependencies

`window.claude.use(name)` exists only inside Claude. Each capability resolves to `null` elsewhere, and the app must keep working without it.
- `db` and `user`: account storage. Each company's books are saved as a settings document plus chunked documents (`entries-N`,
  `items-N`), under `data/users/<userId>/`. The first company uses no prefix; added companies prefix their documents with their id.
  A `companies` document lists the companies.
- `assets`: attachment uploads (served at `/_blob/<id>`).
- `downloads`: every file download (CSV, Excel, PDF, backups). Outside Claude, `browserDownloads`
  (in `js/export.js`) saves files with an `<a download>` link to a Blob URL instead.
Excel and PDF use SheetJS and jsPDF, loaded from cdnjs when needed.

## Data model (the `books` object, one per company)

- Money is **integer cents** everywhere. Dates are stored as `yyyy-mm-dd` strings; `fmtDate()` displays them in the chosen
  `books.dateFormat`. Exports keep `yyyy-mm-dd`.
- `accounts`: `{id, code (5 digits), name, cat, parent, header, sub ("ar"|"ap"), ic ("rec"|"pay"), ebitda}`. Categories are in `CATS`;
  custom categories in `books.categories` map onto a built-in base.
- `entries` (kept sorted by date): `{id, no, date, memo, lines, inv?, cn?, pay?, bank?, att?, rec?, revOf?, revAuto?, dep?, fad?}`. `dep` = last day of the fiscal period a depreciation entry is for (its lines carry `fa`, the asset id); `fad` = the asset a disposal entry disposes of. `revOf` = id of the entry a reversal reverses (lines swapped by `revLines`; on an invoice or bill the control lines name the document so aging settles it); `revAuto` marks a journal entry's automatic reversal, rewritten by `syncAutoRev` when the original is saved and deleted with it.
  `inv` = invoice or bill `{kind "ar"|"ap", no, due}`; `cn` = credit note or vendor credit `{kind, no, dmg?}`; `pay` = receipt or payment.
- Line fields: `a` account, `d`/`c` debit/credit cents, `loc`, `dept`, `p` party, `inv` (document a payment or credit applies to),
  `icl` (other location on intercompany lines), `m` line memo.
  Inventory: `item`, `qty` (+in/-out stock), `sq` (quantity sold on a sales line; negative for returns), `auto` ("out", "in", "cogs",
  "adj", "ic") for lines valued automatically, `ag` (groups an automatic set), `src` (invoice a return is costed from), `rq`
  (damaged-return quantity), `fix` (vendor credit amount).
  Sales tax: `tx` `{r rate id, p part name, rate, base}` on tax lines; `txr` (rate id or "none") on revenue lines.
- `budgets`: `{id, name, fy (first day of its fiscal year), lines:[{a, loc, dept, m:[12 cents]}]}`. Amounts follow the account's natural side
  (income and expenses both positive). Every line needs a `loc` and a `dept`: there are no whole-company amounts (older lines without them
  still count, and the editor offers to clear them). The P&L counts only whole fiscal periods inside the dates.
- `lockDate`: entries dated on or before it can't be added, changed or deleted. `audit`: the audit log, newest last, capped at 2,000 records
  (`{t, k "add"|"edit"|"del"|"bulk-…"|"lock"|"unlock"|"restore", w page, id, no, date, memo, amt, b before, a after}`).
- `recurring`: `{id, name, kind "je"|"ar"|"ap", every "week"|"month"|"quarter"|"year", start, n, made, last, end?, auto?, src:{memo, lines, dueDays, billNo, from}}`.
  Occurrence k is `recDate(r, k)`; n counts occurrences created or skipped. Entries made from one carry `rec` (its id). Schedules with `auto`
  are created by `recAuto()` when a company opens.
- `emailed`: `{entryId: "yyyy-mm-dd"}`, when each invoice or credit note was last emailed (shown as "Emailed" in the lists).
- `items`: `{id, code, name, cat, desc, lic ("lic"|"non", required), licensor?, wr?, rr? (wholesale and retail royalty %, required when licensed), rh? (royalty history `[{until, lic, licensor, wr, rr}]`, oldest first: the terms for sales dated before `until`; `licTrack` adds a line dated today when the terms change on an item that already has sales; `licTermsOn(x, date)`), coll? (collection), wholesale (cents), price (the MSRP, cents; both required on new items, and the item window refuses clearing them), unit (optional, picked from `itemUnits()`: `ITEM_UNITS` plus `books.itemUnits` plus units in use; counted units take whole quantities and weights, volumes, lengths and time allow decimals, as do items with no unit: `unitDec(u)`, `UNIT_DEC`, overridden by `books.unitDec` {unit key: bool} under Inventory, Items, Units; `qtyProb(x, q)` is checked on invoices, bills, orders, the reorder list, stock counts, opening stock, transfers, journal item rows and CSV imports), barcode?, price, reorder, inv, sales, cogs, notTaxable?}`. `code` is the item's SKU (shown as "SKU" everywhere; required and unique); `cat` (a category name, picked from `itemCats()`: `books.itemCats` plus any category an item uses; managed under Inventory, Items, Item categories, where renaming changes it on every item) and `desc` are required on new items; `barcode` is optional and also finds the item (`itemIndex()` keys it as `"sku:"+barcode`). Data version 8 moved the old `sku` field to `barcode`. Invoices, credit notes and quotes fill in `wholesale`, or the MSRP when there is none. Licensors are `books.licensors` (`{name, wr, rr, adv?, mg?, vendor?, start?, end?, selloff? (days), locs? (location ids; empty = all), chs? ("ws"/"rt"; empty = both)}`: advance paid and yearly minimum in cents, and the vendor royalty bills go to: default royalty rates copied to an item when the licensor is picked) and collections `books.itemColls`; both lists also include names items use (`licensors()`, `itemColls()` in `js/item-licensing.js`).
- `orders`: `{id, kind "po"|"qt", no (PO-0001, Q-0001), party, date, due, memo, loc, dept, lines:[{item?, a?, desc, q, p cents}], status "open"|"closed", conv?}`. `conv` is the bill or invoice made from it (`ordConvert` fills the documents form with `fromOrd`; `docSave` calls `ordMarkDone`); `ordStatus()` is "done" only while that entry exists. A bill made from a purchase order, or later edited, is compared with it (`poMatch` in `js/po-match.js`: vendor, items, quantities, unit costs, lines on only one side); differences block saving until "Save with these differences" is ticked (`D.matchOk` = their signature), and the order keeps them in `o.match`. Open purchase orders count as on order (`ordOnOrder`), and items may carry `reorderQty` for the reorder list (`roRows`, `roCreate`).
- `fixedAssets`: `{id, code, name, desc, acct, accum, exp, cost, salvage, prior, date, from, life (fiscal periods), loc, dept, cat?, src?}`. `code` (FA-0001, …; `faNextCode()`) and `desc` are required (version 8 gave existing assets codes; their description is asked for the next time they are changed). `cat` (required when an asset is saved) is a `faCats` id (`{id, name, life, acct, accum, exp}`, defaults for new assets); `src` is the entry the asset was bought on: `faPurchases()` lists debits to long-term asset accounts not yet covered by assets with that `src` and account, less keys in `faIgnore`. `faSchedule(a)` gives the first fiscal period a weight of the days left in it from the in-service date over its days (`faFirstShare`), adds one extra period at the end for the rest, and spreads what is left (cost - salvage - prior - posted) over the open periods by weight, so edits correct later periods; posted amounts come from the entries, and an asset is disposed while an entry with its `fad` exists. `faDue()` lists periods ended and not posted (shown on Home).
- Vendors may carry `t1099`, `f1099` ("nec"|"misc") and `tin`. `t99Paid(year)` counts cash and bank payments in a calendar year (card payments are excluded: they go on a 1099-K). The threshold defaults to $600 through 2025 and $2,000 from 2026, editable on the page.
- Also: `parties` (customers and vendors: `{id, name, kind, terms, email?, phone?, address?}` plus tax settings; customers may carry `channel: "retail"` (Receivables, Customers, Channel; blank means Wholesale), which picks the royalty rate, and `limit` (credit limit, cents); royalty bills carry `e.roy` `{lic, from, to, short?, fy?}` (kept when edited in the journal), and `books.roySet` `{exp, pre, loc, dept}` holds the booking accounts; `partyContact()` gives the lines printed under the name on invoices, bills and statements), `locations`, `departments` (3-digit codes), `items`,
  `taxRates` (`{id, name, parts:[{name, rate}], acct}`), `bankFeeds`, `bankRules`, `calendar`, `invDefaults`.

## Invariants (keep these true)

- `persist()` calls `auditCheck()` first: it compares the entries, accounts, categories and calendar with the snapshot from the last save, refuses (and puts them back)
  any change that touches a closed period (an entry dated in it; the category, header or EBITDA tracking of an account with entries in it;
  a calendar that moves its fiscal months), and records the rest. Forms also check `lockErr()` up front so people see why.
- Every entry balances, and each location balances on its own (`icPairs`/`icLines` add intercompany lines).
- Inventory valued by FIFO equals the inventory accounts in the general ledger. `revalueInventory()` replays all stock movements in
  date order on every `persist()` and rewrites the automatic lines.
- The receivables and payables subledgers agree with their control accounts.
- Invoice numbers are unique per company; bill numbers are unique per vendor.
- Escape everything that goes into HTML with `esc()`.

## Code map

The `js/` files are classic scripts (not modules) that share one global scope, loaded in the order listed in `index.html`:
basics, chart-of-accounts, state, storage (persistence and companies), calendar (routing and fiscal calendar), shell, statements,
general-ledger, journal, accounts, settings, subledgers, cash, bank, inventory, sales-tax, documents, import, export, attachments,
home, budgets, controls (closed periods, audit log, backup reminder), recurring, cust-statements, fixed-assets, fixed-asset-tools, forecast, vendor-1099, inventory-ledger, inventory-valuation, item-licensing, license-terms, orders, order-pdf, po-match, search, email, reversals, royalty, sales-report, saved-views, close-checklist, events, and `main.js`, which calls `boot()` last. A function can call one in any file, but top-level code that runs as a
file loads can only use what earlier files define. Keep that order, and add a new file before `events.js`.

`render()` dispatches on `ui.view` (the URL hash), and each view has a `renderX()` function. Opening a report (from the menu, a Home
shortcut, page load or the sample) calls `reportDefaults()`: this period, all locations and departments, no comparison, detail view. The left sidebar (`renderTabs`, `#tabs` in `#side-wrap`; a slide-over opened by the menu button on screens under 860px) shows Home, Favourites, then the other views and menu headings A to Z, with icons (`SIDE_ICONS`; the button at its foot collapses it to icons only, remembered in localStorage `ledger-side-mini`, `setSideMini`), with
headings whose menus fly out beside the sidebar (Favourites, then Create, Reports, Settings as defined in `TAB_MENUS` in `js/state.js`; popovers `#side-<id>` placed by `placeSideMenu`), listed A to Z (`tabMenuHtml`); any page under Create, Reports or Settings can be starred as a favourite (`books.favReports`, view ids, the name kept from when only reports could be; `favToggle`), listed in the Favourites fly-out under Home (`sideMenuHtml`), and on Home. Saved report views (`books.savedViews` `[{id, name, view, st}]`, `js/saved-views.js`): the "Save view" bar above each report (`svBar`) saves its filters under a name (`svCapture`; a period preset is kept so it stays current, and a To or As of date of today is saved as "today"; the same name replaces the old one), listed in the Favourites fly-out (`svMenuHtml`, with delete), on Home and as chips on the report; `svOpen` restores them (`svApply`) without the usual `reportDefaults`. Drop-down lists of names (customers, vendors, items, categories, collections, licensors, units, tax rates, asset categories, budgets, companies) are sorted A to Z with `nameCmp`/`byName`/`sortByName` (state.js); accounts, locations and departments stay in code order. Event handling is delegated:
one click, input and change listener on `document`, keyed by `data-act` and other `data-*` attributes.
Key functions: `persist`, `flush`, `loadRemote`, `openCompany`, `switchCompany` (saving); `draftState`, `saveDraft`,
`draftFromEntry` (the Journal form, which other forms build on); `docToDraft`, `docCheck`, `docSave` (invoices and bills form);
`subTxns`, `ageItems` (aging); `budSums`, `budFromRows` (budgets); `revalueInventory`, `stockSums`; `renderPL`, `renderBS`, `renderCF`, `renderTB` (statements); `auditCheck`, `lockErr`, `renderHistory`, `doBackup` (controls); `invoicePdfBlob` (invoice PDFs), `openEmail`, `emailOpen`; `openReverse`, `postReverse`, `revProblem`, `syncAutoRev`, `autoRevErr` (reversals); `faSchedule`, `faDue`, `faPostDue`, `faPurchases`, `faFromPurchase`, `faRepData` (fixed assets); `fcItems`, `fcData` (forecast); `t99Paid` (1099s); `invlData`, `invKind` (inventory ledger); `ordCheck`, `ordConvert`, `roRows` (orders and reorder); `faCheck`, `faImport` (asset checks and import); `gsResults` (search); `royData`, `royPlan`, `royBook`, `licTermsOn` (royalties); `licStatus`, `licSaleProblems`, `licDocCheck` (license terms; problems block an invoice until "Sell anyway", `D.licOk`); `srData`, `itemMargin`, `creditHtml` (sales, margins, credit limits);
`bkLoad`, `bkPost` (bank import); `buildJournal`, `buildInvoices`, `doImport` (CSV import).

## Testing

Changes were tested with Playwright: the page served locally, with `window.claude` stubbed (an in-memory `db`, fake `assets`,
and `downloads`) and the sample company loaded ("Explore a sample company" on the welcome screen). Check results against hand
calculations, and confirm the balance sheet still says "Balanced" and that the Stock on hand page agrees with the general ledger.

## UI conventions

Sentence case, plain words, no exclamation marks. Error messages say what to do next. Mark every field a form can't save without with `REQ` (a red asterisk, read out as "required"), inside the label's text span: `<label><span class="lbl">Name${REQ}</span><input …></label>`, so it stays on the label's line. Keep the existing look (Manrope font, the green
palette in `:root`, light and dark themes).
