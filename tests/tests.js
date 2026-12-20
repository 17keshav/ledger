"use strict";
/* ---------- Ledger tests ----------
   Runs inside the app (runner.js adds this file to the app's frame), so it uses books, ui and the app's functions
   directly. It loads the sample company and checks:
   - the invariants in CLAUDE.md (entries balance, balance sheet balanced, stock at FIFO equals the inventory accounts,
     subledgers agree with their control accounts, the health check finds no serious problems);
   - the main flows (invoice, bill, payment, closed periods, the audit log, all-or-nothing imports, inactive customers,
     unsaved work);
   - every page draws without an error;
   - Home (expense breakdown and its comparison, Recent entries, Hide amounts).
   Tests run in order and later ones build on earlier ones (the payment pays the invoice the invoice test made).
   Add a test with test("what it checks", () => { … }); throw (or use ok/eq) to fail. */
(async () => {
  const tests = [], errors = [];
  const test = (name, fn) => tests.push({name, fn});
  const ok = (cond, msg) => { if (!cond) throw new Error(msg || "check failed"); };
  const eq = (got, want, msg) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${msg || "not equal"}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (cond, ms = 8000) => { const t0 = Date.now(); while (!cond()){ if (Date.now() - t0 > ms) throw new Error("timed out waiting"); await sleep(50); } };
  const show = v => { ui.view = v; render(); return document.getElementById("main"); };
  const mainText = () => document.getElementById("main").textContent;
  window.addEventListener("error", e => errors.push(e.message));
  window.addEventListener("unhandledrejection", e => errors.push(String(e.reason && e.reason.message || e.reason)));

  // Helpers that work the numbers out another way than the app does.
  const isCat = (a, t) => CATS[a.cat] && CATS[a.cat].t === t;
  const sumBal = (bal, pred) => books.accounts.filter(a => !a.header && pred(a)).reduce((t, a) => t + (bal[a.id] || 0), 0);
  const arBal = () => sumBal(balancesAt("9999-12-31"), a => a.sub === "ar");
  const stockQ = (item, loc) => { const s = stockSums().get(item + "|" + loc); return s ? s.q : 0; };
  const badChecks = () => hcChecks().filter(c => c.sev === "bad" && c.items.length).map(c => `${c.title}: ${c.items.length}`);
  const customer = () => partiesOf("customer").find(p => !p.inactive && !partyGaps(p).length);
  const vendor = () => partiesOf("vendor").find(p => !p.inactive && !partyGaps(p).length);
  const state = {};

  /* ---------- The sample company ---------- */
  test("the sample company loads", async () => {
    await until(() => document.querySelector('[data-act="sample"]'));
    document.querySelector('[data-act="sample"]').click();
    await until(() => books && books.entries.length > 50);
    await sleep(300);
    ok(books.accounts.length && books.parties.length, `accounts ${books.accounts.length}, parties ${books.parties.length}`);
  });

  /* ---------- Invariants ---------- */
  test("every entry balances, in total and for each location", () => {
    const bad = [];
    for (const e of books.entries){
      let t = 0; const byLoc = new Map();
      for (const l of e.lines){ t += (l.d || 0) - (l.c || 0); byLoc.set(l.loc || "", (byLoc.get(l.loc || "") || 0) + (l.d || 0) - (l.c || 0)); }
      if (t || [...byLoc.values()].some(v => v)) bad.push(e.no);
    }
    eq(bad, [], "entries that don't balance");
  });
  test("money is whole cents everywhere", () => {
    const bad = books.entries.filter(e => e.lines.some(l => !Number.isInteger(l.d || 0) || !Number.isInteger(l.c || 0))).map(e => e.no);
    eq(bad, [], "entries with fractions of a cent");
  });
  test("the trial balance balances", () => {
    let d = 0, c = 0; for (const e of books.entries) for (const l of e.lines){ d += l.d || 0; c += l.c || 0; }
    eq(d, c, "total debits and credits");
  });
  test("the balance sheet says Balanced", () => {
    ui.loc = ""; ui.dept = ""; ui.cmp = "";
    show("balance-sheet");
    { const f = document.querySelector("#main .st-foot"); ok(f && /^Balanced/.test(f.textContent.trim()), "the balance sheet says: " + (f ? f.textContent.trim() : mainText().slice(0, 200))); }
  });
  test("stock at FIFO equals the inventory accounts", () => {
    let v = 0; for (const s of stockSums().values()) v += s.v;
    const inv = new Set(books.items.map(x => x.inv).filter(Boolean));
    eq(v, sumBal(balancesAt("9999-12-31"), a => inv.has(a.id)), "stock value against the inventory accounts");
  });
  test("receivables and payables agree with their control accounts", () => {
    const bal = balancesAt("9999-12-31");
    for (const sub of ["ar", "ap"]){
      const ctl = sumBal(bal, a => a.sub === sub);
      const byParty = Object.values(subTxns(sub, "9999-12-31")).flat().reduce((t, x) => t + x.amt, 0);
      eq(byParty, ctl, `${sub} subledger against its control accounts`);
    }
  });
  test("the health check finds no serious problems", () => eq(badChecks(), [], "serious problems"));
  test("invoice numbers are unique", () => {
    const seen = new Set(), dup = [];
    for (const e of books.entries) if (e.inv && e.inv.kind === "ar"){ if (seen.has(e.inv.no)) dup.push(e.inv.no); seen.add(e.inv.no); }
    eq(dup, [], "repeated invoice numbers");
  });

  /* ---------- Invoices, bills and payments ---------- */
  test("a bill for an item brings in stock at its cost", () => {
    const v = vendor(), Df = invDefaults(); ok(v, "a vendor with every detail");
    ok(Df.inv && Df.sales && Df.cogs, `default item accounts: ${JSON.stringify(Df)}`);
    // The sample's Inventory account holds stock bought before it had items, so the test item gets an account of its own.
    const base = acctById(Df.inv), ia = {...base, id:"a" + uid(), code:"11299", name:"Test inventory"};
    books.accounts.push(ia); books.invDefaults.inv = ia.id; Df.inv = ia.id;
    const x = {id:"i" + uid(), code:"TEST-SKU-1", name:"Test mug", cat:itemCatAdd("Test goods"), desc:"A mug made by the tests", lic:"non", coll:itemCollAdd("Test line"), wholesale:1200, price:2000, unit:"", reorder:null, inv:Df.inv, sales:Df.sales, cogs:Df.cogs};
    items().push(x); persist();
    const D = newDoc("ap", v.id); D.no = "TEST-STOCK-1";
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:x.code, q:"10", p:"5.00"}];
    const inv0 = sumBal(balancesAt("9999-12-31"), a => a.id === x.inv);
    eq(docCheck(D).msg, "", "the bill form's message");
    ui.doc = D; docSave(); ui.doc = null;
    eq(stockQ(x.id, D.loc), 10, "stock on hand after the bill");
    eq(sumBal(balancesAt("9999-12-31"), a => a.id === x.inv) - inv0, 5000, "inventory account went up by 50.00");
    eq(badChecks(), [], "serious problems after the bill");
    state.item = {id:x.id, loc:D.loc};
  });
  test("selecting a SKU opens the item to view, and Edit opens its fields", () => {
    const x = itemById(state.item.id); show("inventory");
    invState().tab = "items"; show("inventory");
    const sku = () => [...document.querySelectorAll('#main [data-act="item-open"]')].find(b => b.dataset.id === x.id);
    ok(sku(), "the SKU isn't in the Items table"); sku().click();
    const dlg = document.getElementById("ledger");
    ok(dlg.open, "the item window isn't open");
    eq(dlg.querySelectorAll("[data-item]").length, 0, "fields to type in while viewing");
    ok(/Test mug/.test(dlg.querySelector(".item-view").textContent), "the view doesn't show the name");
    dlg.querySelector('[data-act="item-edit"]').click();
    const name = dlg.querySelector('[data-item="name"]'); ok(name, "Edit didn't open the fields");
    name.value = "Test mug, blue"; name.dispatchEvent(new Event("change", {bubbles:true}));
    eq(itemById(x.id).name, "Test mug, blue", "the name wasn't saved");
    ok(document.querySelector('#ledger [data-item="name"]'), "the window left edit mode after a change");
    document.querySelector('#ledger [data-act="item-view"]').click();
    eq(document.querySelectorAll("#ledger [data-item]").length, 0, "fields still showing after Done");
    ok(/Test mug, blue/.test(document.querySelector("#ledger .item-view").textContent), "the view doesn't show the new name");
    closeDlg("#ledger"); show("inventory"); sku().click();
    ok(!document.querySelector('#ledger [data-item="name"]'), "opening again didn't start in view");
    closeDlg("#ledger"); show("home");
  });
  test("the Items table shows category, collection and licensor columns", () => {
    invState().tab = "items"; show("inventory");
    const heads = [...document.querySelectorAll("#main table.aging thead th")].map(th => th.textContent.replace(/[↑↓↕]/g, "").trim());
    ok(["Category", "Collection", "Licensor"].every(h => heads.includes(h)), "columns: " + heads.join(", "));
    const row = [...document.querySelectorAll("#main table.aging tbody tr")].find(tr => /TEST-SKU-1/.test(tr.textContent));
    const cell = h => row.children[heads.indexOf(h)].textContent.trim();
    eq([cell("Category"), cell("Collection"), cell("Licensor")], ["Test goods", "Test line", "Non-licensed"], "the test item's cells");
    show("home");
  });
  test("the Items table sorts by any column and reverses", () => {
    const Df = invDefaults();
    items().push({id:"i" + uid(), code:"TEST-SKU-0", name:"Aardvark bowl", cat:"Test goods", coll:"Test line", desc:"A bowl", lic:"non", wholesale:900, price:1500, inv:Df.inv, sales:Df.sales, cogs:Df.cogs});
    persist(); invState().tab = "items"; invState().sort = ""; invState().desc = false; show("inventory");
    const col = h => { const heads = [...document.querySelectorAll("#main table.aging thead th")].map(t => t.textContent.replace(/[↑↓↕]/g, "").trim()); const i = heads.indexOf(h);
      return [...document.querySelectorAll("#main table.aging tbody tr")].map(tr => tr.children[i].textContent.trim()); };
    const click = k => document.querySelector(`#main [data-act="item-sort"][data-k="${k}"]`).click();
    eq(col("SKU"), [...col("SKU")].sort((a, b) => a.localeCompare(b, undefined, {numeric:true})), "SKU order at first");
    click("name"); eq(col("Name")[0], "Aardvark bowl", "first by name");
    ok(document.querySelector('#main th[aria-sort="ascending"] [data-k="name"]'), "Name isn't marked ascending");
    click("name"); eq(col("Name").slice(-1)[0], "Aardvark bowl", "last by name, reversed");
    click("q"); const q = col("On hand").map(v => parseFloat(v.replace(/,/g, "")) || 0);
    eq(q, [...q].sort((a, b) => b - a), "On hand, largest first");
    ok(document.querySelector('#main th[aria-sort="descending"] [data-k="q"]'), "On hand isn't marked descending");
    click("q"); const q2 = col("On hand").map(v => parseFloat(v.replace(/,/g, "")) || 0);
    eq(q2, [...q2].sort((a, b) => a - b), "On hand, smallest first");
    invState().sort = ""; invState().desc = false; show("home");
  });
  test("a new item needs a collection", () => {
    invState().tab = "items"; foSet("item", true); show("inventory");
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    set("ni-code", "TEST-SKU-2"); set("ni-name", "Test plate"); set("ni-desc", "A plate"); set("ni-cat", "Test goods"); set("ni-lic", "non");
    set("ni-wholesale", "5"); set("ni-price", "9"); set("ni-coll", "");
    const n0 = items().length; addItem();
    eq(items().length, n0, "items added with no collection");
    ok(/collection/i.test(document.getElementById("ni-msg").textContent), "message: " + document.getElementById("ni-msg").textContent);
    foSet("item", false); show("home");
  });
  test("categories, collections and licensors are renamed or deleted from Edit", () => {
    invState().tab = "items"; itemCatAdd("Test spare"); show("inventory");
    const editBtn = name => document.querySelector(`#main [data-act="row-ed"][data-k="icat"][data-id="${name}"]`);
    ok(editBtn("Test spare"), "no Edit button for a category");
    ok(![...document.querySelectorAll("#main button")].some(b => b.textContent.trim() === "Rename"), "a Rename button is still showing");
    editBtn("Test goods").click();
    ok(!document.querySelector('#main [data-act="icat-del"]'), "Delete offered for a category in use");
    ok(document.querySelector("#main [data-mv]"), "no choice to move the items of a category in use");
    document.querySelector('#main [data-act="row-ed-cancel"]').click();
    editBtn("Test spare").click();
    const del = () => document.querySelector('#main [data-act="icat-del"]'); ok(del(), "no Delete for an unused category");
    del().click(); ok(itemCats().includes("Test spare"), "deleted on the first click");
    del().click(); ok(!itemCats().includes("Test spare"), "not deleted after confirming");
    eq(ui.rowEd, null, "the row is still being edited");
    show("home");
  });
  test("a category, collection or licensor in use can have its items moved, then be deleted", () => {
    const Df = invDefaults();
    const y = {id:"i" + uid(), code:"TEST-SKU-9", name:"Test tote", cat:itemCatAdd("Test bags"), coll:itemCollAdd("Test old line"), desc:"A tote", lic:"lic", licensor:licensorAdd("Test Licensor A", 10, 12), wr:10, rr:12, wholesale:800, price:1600, inv:Df.inv, sales:Df.sales, cogs:Df.cogs};
    items().push(y); licensorAdd("Test Licensor B", 5, 6); itemCatAdd("Test spare bags"); persist();
    invState().tab = "items"; show("inventory");
    const move = (k, id, to) => {
      document.querySelector(`#main [data-act="row-ed"][data-k="${k}"][data-id="${id}"]`).click();
      const sel = document.querySelector("#main [data-mv]"); ok(sel, `${id}: no Move to list`);
      ok(![...sel.options].some(o => o.value === id), `${id} is offered as a place to move to`);
      sel.value = to;
      const b = () => document.querySelector('#main [data-act="mv-del"]');
      b().click(); ok(document.querySelector('#main [data-act="mv-del"]'), "moved on the first click");
      b().click();
    };
    move("icat", "Test bags", "Test spare bags");
    eq(itemById(y.id).cat, "Test spare bags", "the item's category"); ok(!itemCats().includes("Test bags"), "the old category is still there");
    move("coll", "Test old line", "Test line");
    eq(itemById(y.id).coll, "Test line", "the item's collection"); ok(!itemColls().includes("Test old line"), "the old collection is still there");
    move("lic", "Test Licensor A", "Test Licensor B");
    eq(itemById(y.id).licensor, "Test Licensor B", "the item's licensor"); eq(itemById(y.id).wr, 10, "the item's own royalty rate");
    ok(!licensors().some(L => L.name === "Test Licensor A"), "the old licensor is still there");
    eq(ui.rowEd, null, "a row is still being edited");
    show("home");
  });
  test("every section on the Inventory pages folds, and stays folded", () => {
    for (const tab of ["items", "stock", "opening", "count", "transfer", "assemblies", "sales", "reorder"]){
      invState().tab = tab; show("inventory");
      const loose = [...document.querySelectorAll("#main section.panel")].filter(s => s.id !== "item-add" && s.querySelector("h2"));
      eq(loose.map(s => s.querySelector("h2").textContent), [], `${tab}: sections that don't fold`);
    }
    invState().tab = "items"; show("inventory");
    const f = () => document.querySelector('#main details.fold[data-fold="inv:items:items"]'); ok(f() && f().open, "the Items list isn't open at first");
    f().querySelector("summary").click(); ok(!f().open, "it didn't fold");
    render(); ok(!f().open, "it opened again after a redraw");
    f().querySelector("summary").click(); render(); ok(f().open, "it didn't open again");
    show("home");
  });
  test("an invoice posts receivables, takes stock and keeps the books balanced", () => {
    const p = customer(); ok(p, "a customer with every detail");
    const withStock = [...stockSums().values()].filter(s => s.q >= 2 && s.v > 0 && itemById(s.item));
    const stock = withStock.find(s => itemById(s.item).lic !== "lic") || withStock[0];
    ok(stock, `an item with stock (${stockSums().size} item and location pairs)`);
    const x = itemById(stock.item), D = newDoc("ar", p.id);
    D.loc = stock.loc; D.lines = [{...blankDocLine({loc:stock.loc, dept:D.dept}), t:x.code, q:"1", p:"123.45"}];
    const ar0 = arBal(), q0 = stockQ(x.id, stock.loc), n0 = books.entries.length, no = D.no;
    const chk = docCheck(D); eq(chk.msg, "", "the invoice form's message");
    ui.doc = D; docSave(); ui.doc = null;
    eq(books.entries.length, n0 + 1, "entries added");
    const e = books.entries.find(z => z.inv && z.inv.kind === "ar" && z.inv.no === no); ok(e, "the invoice is in the books");
    eq(arBal() - ar0, chk.total, "receivables went up by the invoice total");
    ok(chk.total >= 12345, "the total includes the line");
    eq(stockQ(x.id, stock.loc), q0 - 1, "stock on hand");
    const cogs = e.lines.filter(l => l.auto === "cogs").reduce((t, l) => t + l.d - l.c, 0);
    if (x.id === state.item.id) eq(cogs, 500, "cost of sales at FIFO for one mug bought at 5.00");
    eq(badChecks(), [], "serious problems after the invoice");
    state.inv = {no, pid:p.id, total:chk.total, ar0, id:e.id};
  });
  test("the audit log records the invoice", () => {
    const e = books.entries.find(z => z.id === state.inv.id);
    ok(books.audit.some(r => r.k === "add" && r.id === e.id), "no add record for the invoice");
  });
  test("an invoice number already used is refused", () => {
    const D = newDoc("ar", state.inv.pid); D.no = state.inv.no;
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:books.accounts.find(a => !a.header && isCat(a, "income")).id, q:"1", p:"10"}];
    const n0 = books.entries.length; ui.doc = D; docSave(); ui.doc = null;
    eq(books.entries.length, n0, "entries after saving a repeated number");
  });
  test("a customer that isn't in the books is an error, not a new customer", () => {
    const D = newDoc("ar"); D.np = "Nobody Such Trading Co";
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:books.accounts.find(a => !a.header && isCat(a, "income")).id, q:"1", p:"10"}];
    const n0 = books.parties.length, msg = docCheck(D).msg;
    ok(msg, "no message for an unknown customer");
    eq(books.parties.length, n0, "customers after the check");
  });
  test("receiving payment settles the invoice", () => {
    const amt = (state.inv.total / 100).toFixed(2);
    ui.cash = null; cashState("ar"); Object.assign(ui.cash, {pid:state.inv.pid, amount:amt, apply:{[state.inv.no]:amt}, loc:ui.cash.loc || books.locations[0].id, dept:ui.cash.dept || books.departments[0].id});
    ok(ui.cash.bank, "a bank account for the payment");
    eq(cashProblem(ui.cash, cashTotals(ui.cash)) || "", "", "the payment form's problem");
    const n0 = books.entries.length; cashSave(); ui.cash = null;
    eq(books.entries.length, n0 + 1, "entries after the payment");
    eq(arBal(), state.inv.ar0, "receivables are back where they were");
    const p = partyById(state.inv.pid), A = ageItems(subTxns("ar", "9999-12-31")[p.id] || [], p.terms, TODAY);
    ok(A.items.some(i => i.no === state.inv.no), "the invoice isn't in the aging");
    eq(A.open.filter(i => i.no === state.inv.no).length, 0, "the invoice is still open");
    eq(badChecks(), [], "serious problems after the payment");
  });
  test("a bill posts payables, and a bill number is unique per vendor", () => {
    const v = vendor(); ok(v, "a vendor with every detail");
    const exp = books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub); ok(exp, "an expense account");
    const mk = () => { const D = newDoc("ap", v.id); D.no = "TEST-BILL-1"; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:exp.id, q:"1", p:"250"}]; return D; };
    const ap0 = sumBal(balancesAt("9999-12-31"), a => a.sub === "ap"), n0 = books.entries.length;
    ui.doc = mk(); docSave(); ui.doc = null;
    eq(books.entries.length, n0 + 1, "entries after the bill");
    eq(sumBal(balancesAt("9999-12-31"), a => a.sub === "ap") - ap0, 25000, "payables went up by 250.00");
    ui.doc = mk(); docSave(); ui.doc = null;
    eq(books.entries.length, n0 + 1, "entries after the same bill number again");
  });

  /* ---------- Closed periods ---------- */
  test("a change in a closed period is refused and put back", () => {
    const first = books.entries[0], memo = first.memo;
    books.lockDate = first.date; persist();
    first.memo = "Changed by a test"; persist();
    const again = books.entries.find(e => e.id === first.id);
    eq(again.memo, memo, "the memo of an entry in the closed period");
    books.lockDate = ""; persist();
  });

  /* ---------- Imports ---------- */
  const HDR = ["Name", "Terms", "Email", "Channel", "Bill street", "Bill city", "Bill ZIP", "Bill country"];
  const row = (n, email = "a@example.com") => [n, "30", email, "Wholesale", "1 Main St", "Springfield", "12345", "United States"];
  test("a customer import with one bad row adds nothing", () => {
    const n0 = books.parties.length;
    imp = {type:"cust"}; piLoad([HDR, row("Test Import One"), row("Test Import Two", "")], "test.csv");
    const R = piBuild();
    ok(R.some(x => x.status === "bad"), "the row with no email isn't a problem");
    piDo(); eq(books.parties.length, n0, "customers after a file with a problem");
    closeDlg("#import"); imp = null;
  });
  test("a clean customer import adds every row", () => {
    const n0 = books.parties.length;
    imp = {type:"cust"}; piLoad([HDR, row("Test Import One"), row("Test Import Two")], "test.csv");
    piDo(); eq(books.parties.length, n0 + 2, "customers after a clean file");
    if (imp){ closeDlg("#import"); imp = null; }
  });

  /* ---------- Customers ---------- */
  test("an inactive customer is left out of pickers but kept when already chosen", () => {
    const p = books.parties.find(x => x.name === "Test Import One"); ok(p, "the imported customer");
    p.inactive = true;
    ok(!pickParties("customer").some(x => x.id === p.id), "inactive customer offered");
    ok(pickParties("customer", p.id).some(x => x.id === p.id), "inactive customer dropped when already chosen");
    delete p.inactive; persist();
  });

  /* ---------- Unsaved work ---------- */
  test("an invoice being typed counts as unsaved work", () => {
    ui.doc = newDoc("ar"); show("documents");
    eq(unsavedList(), [], "unsaved work before typing");
    ui.doc.memo = "Typed by a test";
    ok(unsavedList().length, "typing isn't noticed");
    ui.doc = null; show("home");
  });

  /* ---------- Every page ---------- */
  test("every page draws without an error", () => {
    const failed = [];
    for (const v of Object.keys(VIEWS)){
      const n = errors.length;
      try { show(v); if (!document.getElementById("main").children.length) failed.push(`${v}: empty`); }
      catch (e){ failed.push(`${v}: ${e.message}`); }
      if (errors.length > n) failed.push(`${v}: ${errors.slice(n).join("; ")}`);
    }
    show("home");
    eq(failed, [], "pages that failed");
  });
  test("each module opens on a page of cards, and a card opens the module on that tab", async () => {
    const mods = [["receivables-home", "receivables", () => ui.subView.ar], ["payables-home", "payables", () => ui.subView.ap], ["bank-home", "bank-import", () => ui.bankTab || "import"],
      ["fixed-assets-home", "fixed-assets", () => ui.faTab], ["inventory-home", "inventory", () => invState().tab], ["payroll-home", "payroll", () => payState().tab]];
    for (const [hub, view, tabNow] of mods){
      const side = [...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === hub);
      ok(side, `no sidebar item for ${hub}`);
      side.click(); await until(() => ui.view === hub, 3000);
      const cards = [...document.querySelectorAll("#main .rep-open")];
      const want = HUB_OF[hub].flatMap(G => G.views);
      eq(cards.map(c => c.dataset.view).sort(), [...want].sort(), `${hub} cards`);
      for (const k of want){
        const card = [...document.querySelectorAll("#main .rep-open")].find(c => c.dataset.view === k);
        card.click(); await until(() => ui.view === view, 3000);
        eq(tabNow(), k.split(":")[1], `${k} opened on the wrong tab`);
        const on = document.querySelector("#main .sub-tabs .btn.on"); ok(on, `${k}: no tab marked`);
        const crumb = document.querySelector("#main .page-crumb"); ok(crumb && crumb.dataset.view === hub, `${k}: no link back to ${hub}`);
        ok([...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === hub).getAttribute("aria-current") === "page", `${k}: sidebar item not marked`);
        crumb.click(); await until(() => ui.view === hub, 3000);
      }
    }
    eq(VIEWS["bank-import"], "Bank", "the bank page's name");
    ok([...document.querySelectorAll("#tabs .side-item")].some(b => b.textContent.trim() === "Bank"), "the sidebar doesn't say Bank");
    show("home");
  });
  test("a module page can be starred as a favourite", () => {
    favToggle("inventory:reorder"); show("favourites");
    ok([...document.querySelectorAll("#main .rep-open")].some(c => c.dataset.view === "inventory:reorder"), "Reorder isn't on Favourites");
    favToggle("inventory:reorder"); show("home");
  });
  test("search finds invoices", () => {
    const r = gsResults(state.inv.no);
    ok(r && (Array.isArray(r) ? r.length : Object.values(r).flat().length), "nothing found for " + state.inv.no);
  });

  /* ---------- Home ---------- */
  const expBetween = (from, to) => {
    const a = balancesAt(to), b = balancesAt(addDays(from, -1));
    return books.accounts.filter(x => !x.header && isCat(x, "expense")).reduce((t, x) => t + (a[x.id] || 0) - (b[x.id] || 0), 0);
  };
  test("the expense breakdown totals match the general ledger for each period", () => {
    for (const [k] of EXB_PERIODS){
      const R = exbRange(k), D = exbData(R.from, R.to);
      eq(D.total, expBetween(R.from, R.to), `${k}: expenses`);
      for (const map of [D.byA, D.byD]){
        const S = exbSlices(map, String);
        ok(S.s.length <= 6, `${k}: more than six slices`);
        eq(S.s.reduce((t, x) => t + x.v, 0) - S.credits, D.total, `${k}: slices less credits against the total`);
        ok(S.s.every((x, i) => i === 0 || x.other || x.v <= S.s[i - 1].v), `${k}: slices aren't largest first`);
      }
    }
  });
  test("changes are worked out and written plainly", () => {
    eq(exbChg(150, 100), "+50%"); eq(exbChg(75, 100), "−25%"); eq(exbChg(105, 100), "+5.0%");
    eq(exbChg(100, 100), "0%"); eq(exbChg(100, 0), "New"); eq(exbChg(100, -5), "New"); eq(exbChg(100, null), "");
  });
  test("the comparison dates match day for day", () => {
    const cur = monthAt(TODAY), prev = monthAt(addDays(cur.m.start, -1)).m;
    const R = exbCmpRange("this", "prev");
    eq(R.from, prev.start, "previous period start");
    eq(daysBetween(R.from, R.to), Math.min(daysBetween(cur.m.start, TODAY), daysBetween(prev.start, prev.end)), "days compared");
    const L = exbCmpRange("last", "prev"), before = monthAt(addDays(prev.start, -1)).m;
    eq([L.from, L.to], [before.start, before.end], "last period against the one before");
    const ly = fiscalYearOf(addDays(cur.fy.start, -1)), Y = exbCmpRange("ytd", "yoy");
    eq(Y.from, ly.start, "last year's start");
    eq(exbCmpKey("ytd"), "yoy", "year to date compares with last year");
    eq(exbCmpRange("this", ""), null, "no comparison");
  });
  test("the comparison adds each slice's change to Home", () => {
    ui.exbPer = "last"; ui.exbCmp = "prev"; show("home");
    const R = exbCmpRange("last", "prev"), C = exbData(R.from, R.to), cells = document.querySelectorAll("#exb-a .exb-c");
    if (C.total > 0){
      const P = exbRange("last"), S = exbSlices(exbData(P.from, P.to).byA, String, C.byA);
      eq(cells.length, S.s.length, "change cells");
      S.s.forEach((x, i) => eq(cells[i].textContent, exbChg(x.v, x.c), `change for slice ${i + 1}`));
      ok(/previous period/.test(document.querySelector(".exb-head .hint").textContent), "the heading doesn't name the comparison");
    } else {
      eq(cells.length, 0, "change cells with nothing to compare");
      ok(/to compare with/.test(document.querySelector(".exb-head .hint").textContent), "the heading doesn't say there's nothing to compare");
    }
    const sel = document.querySelector("[data-exb-cmp]"); sel.value = ""; sel.dispatchEvent(new Event("change", {bubbles:true}));
    eq(document.querySelectorAll(".exb-c").length, 0, "change cells with Compare with Nothing");
    ui.exbPer = "ytd"; show("home");
    ok(![...document.querySelectorAll("[data-exb-cmp] option")].some(o => o.value === "prev"), "year to date offers Previous period");
    ui.exbPer = "this"; ui.exbCmp = null; show("home");
  });
  test("selecting an account opens its general ledger for the period", async () => {
    const b = document.querySelector('#exb-a [data-act="exb-gl"]'); ok(b, "an account row");
    b.click(); await until(() => ui.view === "general-ledger", 3000).catch(() => {}); eq(ui.view, "general-ledger", "page opened"); eq(ui.gl.ids, [b.dataset.id], "account shown");
    show("home");
  });
  test("Recent entries folds and starts closed", () => {
    const d = document.querySelector('details[data-fold="home-recent"]'); ok(d, "the fold");
    ok(!d.open, "Recent entries starts open");
  });
  test("Hide amounts blurs every figure and comes back", () => {
    document.querySelector('[data-act="home-priv"]').click();
    ok(document.querySelector(".home.private"), "Home isn't marked private");
    for (const s of [".kpi-v", ".exb-v", ".exb-donut", ".hc-bars"]){
      const el = document.querySelector(s); if (el) ok(getComputedStyle(el).filter.includes("blur"), `${s} isn't blurred`);
    }
    eq(document.querySelectorAll(".exb-arc title").length, 0, "slice tooltips while hidden");
    eq(localStorage.getItem("ledger-hide-amounts"), "1", "the choice isn't remembered");
    document.querySelector('[data-act="home-priv"]').click();
    ok(!document.querySelector(".home.private"), "amounts still hidden");
    ok(document.querySelectorAll(".exb-arc title").length > 0, "slice tooltips didn't come back");
  });

  /* ---------- After everything ---------- */
  /* ---------- More accounting flows: after each, the books must still hold together ---------- */
  const sound = what => {
    const bad = [];
    for (const e of books.entries){ let t = 0; const byLoc = new Map();
      for (const l of e.lines){ t += (l.d || 0) - (l.c || 0); byLoc.set(l.loc || "", (byLoc.get(l.loc || "") || 0) + (l.d || 0) - (l.c || 0)); }
      if (t || [...byLoc.values()].some(v => v)) bad.push(e.no); }
    eq(bad, [], `${what}: entries that don't balance`);
    eq(badChecks(), [], `${what}: serious problems`);
    let v = 0; for (const s of stockSums().values()) v += s.v;
    const inv = new Set(items().map(x => x.inv).filter(Boolean)); if (invDefaults().inv) inv.add(invDefaults().inv);
    eq(Math.round(v), sumBal(balancesAt("9999-12-31"), a => inv.has(a.id)), `${what}: stock value against the inventory accounts`);
  };
  const mug = () => itemById(state.item.id);
  const other = () => books.locations.find(l => l.id !== state.item.loc);
  const dept0 = () => books.departments[0].id;
  test("a credit note takes back stock and lowers receivables", () => {
    const p = partyById(state.inv.pid), D = newDoc("cn", p.id), q0 = stockQ(mug().id, state.item.loc), ar0 = arBal();
    D.loc = state.item.loc; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:mug().code, q:"1", p:"123.45"}];
    const chk = docCheck(D); eq(chk.msg, "", "the credit note form's message");
    ui.doc = D; docSave(); ui.doc = null;
    eq(stockQ(mug().id, state.item.loc), q0 + 1, "stock after the return");
    eq(ar0 - arBal(), Math.abs(chk.total), "receivables went down by the credit");
    sound("credit note");
  });
  test("a stock transfer moves stock between locations at cost, each location balanced", () => {
    const to = other(); ok(to, "a second location");
    const a0 = stockQ(mug().id, state.item.loc), b0 = stockQ(mug().id, to.id);
    const r = postMove("transfer", {date:TODAY, loc:state.item.loc, to:to.id, dept:dept0(), rows:[{t:mug().code, q:"2", c:""}]});
    ok(!r.err, "transfer refused: " + r.err); persist();
    eq([stockQ(mug().id, state.item.loc), stockQ(mug().id, to.id)], [a0 - 2, b0 + 2], "stock at each location");
    const s = stockSums().get(mug().id + "|" + to.id); eq(Math.round(s.v), (b0 + 2) * 500, "value moved at 5.00 each");
    sound("transfer");
  });
  test("a stock count posts the difference as an adjustment", () => {
    const S = invState(), have = stockQ(mug().id, state.item.loc);
    S.count = {date:TODAY, loc:state.item.loc, dept:dept0(), counts:{[mug().id]:String(have - 1)}, q:"", all:false};
    postCount();
    eq(stockQ(mug().id, state.item.loc), have - 1, "stock after the count");
    sound("stock count");
  });
  test("building an assembly uses its components at FIFO cost", () => {
    const Df = invDefaults(), kit = {id:"i" + uid(), code:"TEST-KIT", name:"Test gift set", cat:"Test goods", coll:"Test line", desc:"Two mugs", lic:"non", wholesale:3000, price:5000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs, bom:[{item:mug().id, q:2}]};
    items().push(kit); persist();
    const m0 = stockQ(mug().id, state.item.loc), A = asmState();
    A.build = {asm:kit.id, q:"1", date:TODAY, loc:state.item.loc, dept:dept0(), negOk:false}; bldPost();
    eq([stockQ(kit.id, state.item.loc), stockQ(mug().id, state.item.loc)], [1, m0 - 2], "kits and mugs after the build");
    eq(Math.round(stockSums().get(kit.id + "|" + state.item.loc).v), 1000, "the kit costs two mugs at 5.00");
    sound("assembly build");
  });
  test("a sales receipt takes stock and puts the money in the bank, not receivables", () => {
    const p = partyById(state.inv.pid), D = newDoc("sr", p.id), q0 = stockQ(mug().id, state.item.loc), ar0 = arBal();
    D.loc = state.item.loc; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:mug().code, q:"1", p:"20"}];
    ok(D.srA, "a cash or bank account for the receipt");
    const cash0 = sumBal(balancesAt("9999-12-31"), a => a.id === D.srA), chk = docCheck(D); eq(chk.msg, "", "the sales receipt form's message");
    ui.doc = D; docSave(); ui.doc = null;
    eq(stockQ(mug().id, state.item.loc), q0 - 1, "stock after the sale");
    eq(arBal(), ar0, "receivables changed");
    eq(sumBal(balancesAt("9999-12-31"), a => a.id === D.srA) - cash0, chk.total, "the money went to the bank account");
    sound("sales receipt");
  });
  test("writing off an invoice clears it from receivables", () => {
    const p = partyById(state.inv.pid), inc = books.accounts.find(a => !a.header && isCat(a, "income")), D = newDoc("ar", p.id), no = D.no;
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:inc.id, q:"1", p:"300"}]; ui.doc = D; docSave(); ui.doc = null;
    const e = books.entries.find(x => x.inv && x.inv.no === no), ar0 = arBal();
    woOpen(e.id); ok(ui.wo, "the write-off form didn't open"); woSave();
    eq(ar0 - arBal(), 30000, "receivables went down by 300.00");
    const A = ageItems(subTxns("ar", "9999-12-31")[p.id] || [], p.terms, TODAY);
    eq(A.open.filter(i => i.no === no).length, 0, "the invoice is still open");
    ui.wo = null; sound("write-off");
  });
  test("reversing a bill cancels it", () => {
    const v = vendor(), exp = books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub), D = newDoc("ap", v.id); D.no = "TEST-REV-1";
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:exp.id, q:"1", p:"75"}];
    const ap = () => sumBal(balancesAt("9999-12-31"), a => a.sub === "ap"), ap0 = ap();
    ui.doc = D; docSave(); ui.doc = null; eq(ap() - ap0, 7500, "payables after the bill");
    const e = books.entries.find(x => x.inv && x.inv.kind === "ap" && x.inv.no === "TEST-REV-1");
    openReverse(e.id); postReverse(e.id);
    eq(ap(), ap0, "payables after the reversal");
    ok(books.entries.some(x => x.revOf === e.id), "no reversal entry");
    sound("reversal");
  });
  test("a customer deposit is held as a liability for that customer", () => {
    const p = partyById(state.inv.pid);
    ppOpen("ar", "rec", p.id); Object.assign(ui.pp, {amt:"150", loc:state.item.loc, dept:dept0()});
    ok(ui.pp.bank, "a bank account for the deposit");
    eq(ppProblem(ui.pp) || "", "", "the deposit form's problem");
    ppSave();
    const held = ppHeld("ar", "9999-12-31"), mine = held instanceof Map ? held.get(p.id) : held[p.id];
    eq(mine, 15000, "deposit held for the customer");
    ui.pp = null; sound("customer deposit");
  });
  test("depreciation posts for a fixed asset's ended periods", () => {
    const fy = fiscalYearOf(TODAY), acct = (code, re) => books.accounts.find(a => !a.header && re.test(a.name));
    const a = {id:uid(), code:faNextCode(), name:"Test van", desc:"A van", acct:acct(0, /^Equipment$/).id, accum:acct(0, /^Accumulated depreciation$/).id, exp:acct(0, /^Depreciation$/).id,
      cost:1200000, salvage:0, prior:0, date:fy.start, from:"", life:12, loc:state.item.loc, dept:dept0()};
    faList().push(a); persist();
    const due = faDue().length; ok(due > 0, "no depreciation due");
    faPostDue();
    const posted = books.entries.filter(e => e.lines.some(l => l.fa === a.id)).reduce((t, e) => t + e.lines.filter(l => l.fa === a.id).reduce((s, l) => s + l.d, 0), 0);
    const ended = fy.months.filter(m => m.end < TODAY).length;
    eq(posted, ended * 100000, `depreciation for ${ended} ended periods at 1,000.00 each`);
    eq(faDue().filter(x => (x.a || x.asset || x).id === a.id).length, 0, "still due after posting");
    sound("depreciation");
  });
  test("a pay run posts wages, taxes and the bank", () => {
    (books.employees || (books.employees = [])).push({id:"e" + uid(), name:"Test Person", pay:"salary", rate:5200000, freq:"biweekly", fed:"10", st:"4", loc:state.item.loc, dept:dept0(), title:"Tester", top:true});
    persist();
    const P = payState(); P.run = payNewRun(); if (!P.run.bank) P.run.bank = bankAccounts()[0].id;
    for (const id of Object.keys(P.run.rows)) P.run.rows[id].on = books.employees.find(e => e.id === id).name === "Test Person";
    const n0 = books.entries.length; payPost();
    eq(books.entries.length, n0 + 1, "entries after the pay run" + (P.run && P.run.msg ? ": " + P.run.msg : ""));
    const e = books.entries.find(x => x.pr && x.pr.emps && x.pr.emps.length);
    const wages = e.lines.filter(l => acctById(l.a).name === "Wages and salaries" || l.a === (payAcct("wages") || {}).id).reduce((t, l) => t + l.d - l.c, 0);
    eq(wages, 200000, "gross pay: 52,000.00 a year over 26 pay periods");
    sound("pay run");
  });
  /* ---------- Lot tracking ---------- */
  const billFor = (code, q, p, date, extra = {}) => {
    const v = vendor(), D = newDoc("ap", v.id); D.no = "TB-" + uid().slice(-6); D.date = date || TODAY; D.loc = state.item.loc;
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:code, q:String(q), p:String(p), ...extra}];
    const chk = docCheck(D); if (chk.msg) return {msg:chk.msg};
    ui.doc = D; docSave(); ui.doc = null;
    return {e:books.entries.find(x => x.inv && x.inv.kind === "ap" && x.inv.no === D.no)};
  };
  test("an item that tracks lots needs a lot number on its bills", () => {
    const Df = invDefaults(), x = {id:"i" + uid(), code:"TEST-LOT", name:"Lot mug", cat:"Test goods", coll:"Test line", desc:"Mug with lots", lic:"non", wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs, lots:true};
    items().push(x); persist(); state.lot = x;
    ok(/lot number/i.test(billFor(x.code, 5, 2, addDays(TODAY, -2)).msg || ""), "a bill with no lot number was accepted");
    ok(billFor(x.code, 5, 2, addDays(TODAY, -2), {lot:"A1"}).e, "bill for lot A1");
    ok(billFor(x.code, 5, 3, addDays(TODAY, -1), {lot:"B2"}).e, "bill for lot B2");
    eq(lotsOnHand(x.id).map(L => [L.lot, L.onHand]), [["A1", 5], ["B2", 5]], "lots on hand");
    sound("lot bills");
  });
  test("a sale takes the oldest lot first and the invoice shows the lots", () => {
    const x = state.lot, p = partyById(state.inv.pid), D = newDoc("ar", p.id); D.loc = state.item.loc;
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:x.code, q:"7", p:"20"}];
    eq(docCheck(D).msg, "", "the invoice form's message"); ui.doc = D; docSave(); ui.doc = null;
    const e = books.entries.find(z => z.inv && z.inv.no === D.no), out = e.lines.find(l => l.item === x.id && l.auto === "out");
    eq(out.lots, [{n:"A1", q:5}, {n:"B2", q:2}], "lots on the sale");
    eq(e.lines.find(l => l.item === x.id && l.auto === "cogs").d, 5 * 200 + 2 * 300, "cost of sales: 5 at 2.00 and 2 at 3.00");
    ok(docViewData(e.id).lines.some(l => /Lots A1 × 5, B2 × 2/.test(l.desc)), "the invoice doesn't show its lots");
    const L = lotData().find(z => z.item === x.id && z.lot === "A1");
    eq([L.rec, L.out, L.onHand], [5, 5, 0], "lot A1 received, out and on hand");
    ok(L.moves.some(m => m.party && m.party.id === p.id && m.q === -5), "lot A1 doesn't list the customer");
    state.lotInv = e;
    sound("lot sale");
  });
  test("a transfer carries the lot to the other location; the lot report and item window draw", () => {
    const x = state.lot, to = other();
    const r = postMove("transfer", {date:TODAY, loc:state.item.loc, to:to.id, dept:dept0(), rows:[{t:x.code, q:"1", c:""}]}); ok(!r.err, r.err); persist();
    const inn = r.entry.lines.find(l => l.item === x.id && l.auto === "in");
    eq(inn.lots, [{n:"B2", q:1}], "lot on the transfer in");
    const L = lotsOnHand(x.id)[0]; eq([L.lot, L.onHand, L.locs.get(to.id)], ["B2", 3, 1], "lot B2 after the transfer");
    lotState().open = L.key; show("lot-tracking");
    ok(/Sold to 1 customer/.test(mainText()) && document.querySelector("#lot-detail"), "the lot's detail");
    openItem(x.id); ok(/Lots on hand/.test($("#ledger").textContent), "the item window's lots"); closeDlg("#ledger");
    sound("lot transfer");
  });

  /* ---------- Approving bills ---------- */
  const apBal = () => sumBal(balancesAt("9999-12-31"), a => a.sub === "ap");
  const posted = id => books.entries.find(z => z.id === id), waiting = id => apprWaiting().find(z => z.id === id);
  test("with approvals on, a bookkeeper's bill isn't posted, owed or payable until approved", () => {
    const v = vendor(), ap0 = apBal(), q0 = stockQ(mug().id, state.item.loc), n0 = books.entries.length;
    Object.assign(apprSet(), {on:true, over:0}); persist();
    roleSet("bk");
    try {
      const D = newDoc("ap", v.id); D.no = "TEST-APPR-1"; D.loc = state.item.loc; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:mug().code, q:"1", p:"4"}];
      ui.doc = D; docSave(); ui.doc = null;
      const w = apprWaiting().find(z => z.inv.no === "TEST-APPR-1"); ok(w, "the bill isn't waiting"); state.apprBill = w.id;
      ok(/waiting for the owner/.test(ui.docDone), "the saved message: " + ui.docDone);
      eq(books.entries.length, n0, "entries after the waiting bill");
      eq([apBal(), stockQ(mug().id, state.item.loc)], [ap0, q0], "payables and stock moved for a waiting bill");
      ok(!openInvoices("ap", v.id).some(o => o.no === "TEST-APPR-1"), "a waiting bill can be paid");
      const D2 = newDoc("ap", v.id); D2.no = "TEST-APPR-1"; D2.lines = [{...blankDocLine({loc:D2.loc, dept:D2.dept}), t:mug().code, q:"1", p:"4"}];
      ok(/already used/.test(docCheck(D2).msg), "a second bill took a waiting bill's number");
      const E = docFromEntry(w); E.lines[0].p = "5"; ui.doc = E; docSave(); ui.doc = null;
      eq([apprWaiting().filter(z => z.id === w.id).length, billAmt(waiting(w.id)), books.entries.length], [1, 500, n0], "after editing the waiting bill");
      eq(apprApprove([w.id]), 0, "a bookkeeper approved a bill");
      show("home"); ok(/waiting for the owner’s approval/.test(mainText()), "Home doesn't say a bill is waiting");
      show("documents"); ok(/Awaiting approval/.test(mainText()), "the documents list doesn't show the waiting bill");
    } finally { roleSet("owner"); }
    sound("waiting bill");
  });
  test("the owner approves it; a bookkeeper's change of amount waits while the bill stays as it was", () => {
    const v = vendor(), ap0 = apBal(), id = state.apprBill;
    ui.subView = {...(ui.subView || {}), ap:"appr"}; show("payables");
    ok(document.querySelector('[data-act="appr-ok"]'), "no Approve button on the approvals tab");
    eq(apprApprove([id]), 1, "approved");
    ok(posted(id) && !waiting(id) && posted(id).inv.apd === TODAY && !posted(id).inv.wait, "not posted on approval");
    eq(apBal() - ap0, 500, "payables went up by the bill");
    ok(openInvoices("ap", v.id).some(o => o.no === "TEST-APPR-1"), "an approved bill can't be paid");
    roleSet("bk");
    try {
      const D = docFromEntry(posted(id)); D.lines[0].p = "7"; ui.doc = D; docSave(); ui.doc = null;
      eq([billAmt(posted(id)), waiting(id) && billAmt(waiting(id)), !!(waiting(id) || {}).was], [500, 700, true], "posted and waiting amounts after a bookkeeper's change");
      const D2 = docFromEntry(posted(id)); D2.memo = "Just a note"; ui.doc = D2; docSave(); ui.doc = null;
      eq([posted(id).memo, billAmt(waiting(id))], ["Just a note", 700], "an edit that keeps the amount");
    } finally { roleSet("owner"); }
    ui.dvWait = true; docView(id); ok(/Discard the change/.test($("#ledger").innerHTML), "the waiting change's preview"); eq([docViewData(id).row, docViewData(id).total], [null, 700], "the waiting change's status and total"); ui.dvWait = false; closeDlg("#ledger");
    eq(apprApprove([id]), 1, "the change approved");
    eq([billAmt(posted(id)), !!waiting(id)], [700, false], "after approving the change");
    roleSet("bk");
    try { const D = newDoc("ap", v.id); D.no = "TEST-APPR-2"; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub).id, q:"1", p:"20"}]; ui.doc = D; docSave(); ui.doc = null; }
    finally { roleSet("owner"); }
    const w2 = apprWaiting().find(z => z.inv.no === "TEST-APPR-2"); ok(w2, "second waiting bill");
    const E = docFromEntry(w2); ui.doc = E; docSave(); ui.doc = null;
    ok(posted(w2.id) && !waiting(w2.id), "the owner saving a waiting bill didn't post it");
    roleSet("bk"); try { const D = docFromEntry(posted(id)); D.lines[0].p = "9"; ui.doc = D; docSave(); ui.doc = null; } finally { roleSet("owner"); }
    ok(apprDiscard(id) && billAmt(posted(id)) === 700 && !waiting(id), "discarding a change");
    apprSet().on = false; persist();
    sound("approvals");
  });

  /* ---------- Sales orders and backorders ---------- */
  test("a sales order sets stock aside and is invoiced in parts as stock comes in", () => {
    const p = partyById(state.inv.pid), loc = state.item.loc, inc = books.accounts.find(a => !a.header && isCat(a, "income"));
    billFor(mug().code, 4, 5);
    const have = stockQ(mug().id, loc); ok(have >= 4, "stock to sell");
    const S = ordState(); S.tab = "so"; S.form = ordNew("so", p.id); S.form.loc = loc;
    S.form.lines = [{t:mug().code, a:"", desc:"", q:String(have + 3), p:"10"}, {t:"", a:inc.id, desc:"Setup", q:"1", p:"50"}];
    ordSave(); eq(S.msg, "", "the sales order form's message");
    const o = orders().filter(x => x.kind === "so").pop(); state.so = o.id;
    ok(o.lines.every(l => l.id), "lines without ids");
    eq(soCommitted().get(mug().id), have + 3, "committed");
    ordConvert(o.id); const D = ui.doc;
    eq(D.lines.filter(r => r.sol).map(r => r.q), [String(have), "1"], "what the invoice took: all in stock, and the setup");
    eq(docCheck(D).msg, "", "the invoice form's message"); docSave(); ui.doc = null;
    eq(ordStatus(o), "open", "status after the first invoice");
    eq(soCommitted().get(mug().id), 3, "left on backorder");
    ok(/Part invoiced/.test(soStatusHtml(o)), "status shown");
    ordConvert(o.id); ok(/Nothing on sales order/.test(S.done), "converted with nothing in stock: " + S.done);
    billFor(mug().code, 5, 5);
    ordConvert(o.id); const D2 = ui.doc;
    D2.lines[0].q = "4"; ok(/left to invoice/.test(docCheck(D2).msg), "invoicing more than is left was allowed");
    D2.lines[0].q = "3"; eq(docCheck(D2).msg, "", "the second invoice's message"); docSave(); ui.doc = null;
    eq(ordStatus(o), "done", "status when fully invoiced");
    ok(!soCommitted().has(mug().id), "still committed");
    eq(soInvoices(o).length, 2, "invoices made from it");
    sound("sales order");
  });
  test("a sales order can't be cut below what's invoiced, and a quote becomes a sales order", () => {
    const o = ordById(state.so), S = ordState();
    ok(/can’t be less/.test(soEditProblem(o, [{...o.lines[0], q:1}, o.lines[1]])), "a line cut below what's invoiced");
    ok(/can’t be removed/.test(soEditProblem(o, [o.lines[0]])), "an invoiced line removed");
    S.form = ordToForm(o); ok(/can’t be changed/.test(ordFormHtml()), "a fully invoiced sales order can be changed"); S.form = null;
    const p = partyById(state.inv.pid); S.tab = "qt"; S.form = ordNew("qt", p.id); S.form.lines = [{t:mug().code, a:"", desc:"", q:"2", p:"10"}]; ordSave();
    const q = orders().filter(x => x.kind === "qt").pop(); soFromQuote(q.id);
    const so = ordById(q.soId); ok(so && so.kind === "so" && so.lines[0].id, "no sales order made from the quote");
    eq(ordStatus(q), "done", "the quote's status");
    S.tab = "so"; show("orders"); ok(/Committed stock/.test(mainText()), "the committed stock panel");
    books.orders = orders().filter(x => x !== so); delete q.soId; persist();
  });
  /* ---------- Purchase orders received in parts ---------- */
  test("a purchase order is billed in parts and the rest stays on order", () => {
    const v = vendor(), S = ordState(); S.tab = "po"; S.form = ordNew("po", v.id); S.form.loc = state.item.loc;
    S.form.lines = [{t:mug().code, a:"", desc:"", q:"10", p:"5"}]; ordSave(); eq(S.msg, "", "the purchase order form's message");
    const o = orders().filter(x => x.kind === "po").pop(), on0 = ordOnOrder().get(mug().id) || 0; state.po = o.id;
    ok(o.lines[0].id, "purchase order lines have ids");
    ordConvert(o.id); const D = ui.doc; D.no = "TEST-PO-1";
    eq([D.lines[0].q, !!D.lines[0].pol], ["10", true], "the bill starts with the whole order");
    D.lines[0].q = "4";
    eq(poMatchMsg(D), "", "billing part of the order counts as a difference");
    ok(poMatch(D).rest.length === 1 && /6/.test(poMatch(D).rest[0]), "what stays on order: " + poMatch(D).rest);
    const q0 = stockQ(mug().id, state.item.loc); eq(docCheck(D).msg, "", "the bill form's message"); docSave(); ui.doc = null;
    eq(stockQ(mug().id, state.item.loc) - q0, 4, "stock received");
    eq(ordStatus(o), "open", "status after the first bill");
    eq((ordOnOrder().get(mug().id) || 0), on0 - 4, "still on order");
    ok(/Part received/.test(soStatusHtml(o)), "status shown");
    ok(/can’t be less/.test(soEditProblem(o, [{...o.lines[0], q:3}])), "the line cut below what's billed");
    ordConvert(o.id); const D2 = ui.doc; D2.no = "TEST-PO-2";
    eq(D2.lines[0].q, "6", "the second bill starts with what's left");
    D2.lines[0].p = "6"; const m = poMatch(D2); ok(m.diffs.length === 1 && /each/.test(m.diffs[0]), "a price change: " + m.diffs);
    ok(poMatchMsg(D2), "a price change didn't stop the save");
    D2.matchOk = m.sig; eq(docCheck(D2).msg, "", "after ticking Save with these differences"); docSave(); ui.doc = null;
    eq([ordStatus(o), ordOnOrder().get(mug().id) || 0, soInvoices(o).length], ["done", on0 - 10, 2], "status, on order and bills after the second bill");
    const old = {id:uid(), kind:"po", no:ordNextNo("po"), party:v.id, date:TODAY, due:"", memo:"", loc:state.item.loc, dept:dept0(), lines:[{item:mug().id, desc:"Mug", q:2, p:500}], status:"open"};
    orders().push(old); persist(); ordConvert(old.id);
    ok(old.lines[0].id && ui.doc.lines[0].pol, "an older purchase order gets line ids when billed");
    ui.doc = null; books.orders = orders().filter(x => x !== old); persist();
    sound("purchase order in parts");
  });

  /* ---------- Batch actions ---------- */
  test("ticked documents print together and delete together, leaving paid ones alone", () => {
    const p = partyById(state.inv.pid), inc = books.accounts.find(a => !a.header && isCat(a, "income")), made = [];
    for (const amt of ["11", "22"]){ const D = newDoc("ar", p.id); D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:inc.id, q:"1", p:amt}]; ui.doc = D; docSave(); ui.doc = null; made.push(books.entries.find(e => e.inv && e.inv.no === D.no).id); }
    const paid = books.entries.find(e => e.inv && e.inv.kind === "ar" && !isLocked(e.date) && docPayments(docViewData(e.id)).length); ok(paid, "a paid invoice");
    ui.docSel = [...made, paid.id]; ui.docFilter = ""; ui.docShown = 100000; show("documents"); ui.docShown = 0;
    ok(/3 documents selected/.test(mainText()), "the selection bar");
    eq(document.querySelectorAll("[data-dsel]:checked").length, 3, "ticked rows shown");
    docBatchPrint(); eq($("#ledger").querySelectorAll(".doc-paper").length, 3, "papers to print"); closeDlg("#ledger");
    const n0 = books.entries.length; docBatchDel();
    eq(books.entries.length, n0 - 2, "entries after deleting");
    ok(!made.some(id => books.entries.some(e => e.id === id)) && books.entries.some(e => e.id === paid.id), "deleted the wrong documents");
    ok(/Left alone: .*payments/.test(ui.docDone), "the message: " + ui.docDone);
    eq(docSel(), [], "the selection after deleting");
    sound("batch delete");
  });
  test("batch entry saves several bills or expenses together, or none if a row has a problem", () => {
    const v = vendor(), exp = books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub), bank = bankAccounts()[0], n0 = books.entries.length, ap0 = apBal();
    ui.be = null; const B = beState();
    Object.assign(B.rows[0], {p:v.id, no:"TEST-BE-1", a:exp.id, desc:"Paper", amt:"12.50"});
    Object.assign(B.rows[1], {p:v.id, no:"TEST-BE-1", a:exp.id, desc:"Ink", amt:"7.50"});
    beSave(); eq(books.entries.length, n0, "entries after a batch with a problem");
    ok(B.probs.some(x => x.i === 1 && /also on row 1/.test(x.msg)), "the duplicate number: " + B.msg);
    B.rows[1].no = "TEST-BE-2"; beSave();
    eq([books.entries.length - n0, apBal() - ap0], [2, 2000], "bills and payables after saving");
    ok(/Saved 2 bills, 20.00/.test(B.done), "the message: " + B.done);
    B.kind = "exp"; B.from = bank.id; Object.assign(B.rows[0], {p:v.id, a:exp.id, desc:"Coffee", amt:"4.25"}); Object.assign(B.rows[1], {p:v.id, a:"", desc:"No account", amt:"3"});
    const b0 = sumBal(balancesAt("9999-12-31"), a => a.id === bank.id);
    beSave(); eq(books.entries.length - n0, 2, "an expense batch with a problem saved something");
    B.rows[1] = beRow(); beSave();
    eq(b0 - sumBal(balancesAt("9999-12-31"), a => a.id === bank.id), 425, "the bank went down by the expense");
    const e = books.entries[books.entries.length - 1]; ok(e.lines.some(l => l.a === exp.id && l.d === 425 && l.p === v.id), "the expense line");
    show("batch-entry"); ok(/Expenses already paid/.test(mainText()), "the batch entry page");
    ui.be = null; sound("batch entry");
  });
  /* ---------- Supporting documents outside Claude ---------- */
  test("Excel, image and PDF backups attach to bills and journal entries, kept in this browser", async () => {
    ok(assets && assets.local, "no file store outside Claude");
    // Headless Chrome's virtual time never answers IndexedDB, so the store gets an in-memory stand-in with the same calls.
    const mem = new Map(), later = f => setTimeout(f, 0);
    attDbP = Promise.resolve({transaction(){ const tx = {objectStore(){ return {
      put(v, k){ mem.set(k, v); later(() => tx.oncomplete && tx.oncomplete()); },
      get(k){ const r = {}; later(() => { r.result = mem.get(k); r.onsuccess && r.onsuccess(); }); return r; },
      delete(k){ mem.delete(k); } }; } }; return tx; }});
    const v = vendor(), D = newDoc("ap", v.id); D.no = "TEST-ATT-1"; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub).id, q:"1", p:"15"}];
    ui.doc = D; show("documents"); ok(document.querySelector('#doc-form [data-att="doc"]'), "no Attach files button on the bill form");
    await attachTo("doc", "", [new File(["a,b\n1,2"], "backup.xlsx"), new File(["%PDF-1.4"], "quote.pdf"), new File(["x"], "virus.exe")]);
    eq(ui.doc.att.map(a => [a.name, a.type]), [["backup.xlsx", ATT_TYPES.xlsx], ["quote.pdf", "application/pdf"]], "files attached (and the .exe refused)");
    docSave(); ui.doc = null;
    const e = books.entries.find(x => x.inv && x.inv.no === "TEST-ATT-1"); eq((e.att || []).length, 2, "files kept on the saved bill");
    const b = await attGet(e.att[0].id); ok(b && b.size === 7, "the spreadsheet isn't stored in this browser");
    ui.draft = newDraft(); await attachTo("draft", "", [new File([new Uint8Array([137, 80, 78, 71])], "receipt.png")]);
    eq(ui.draft.att.map(a => a.type), ["image/png"], "image on the journal entry");
    const aid = ui.draft.att[0].id; attRemove("draft", "", aid); eq(await attGetLocal(aid), null, "a removed file is still stored");
    ui.draft = null;
    show("documents"); ui.docView = null; docView(e.id); closeDlg("#ledger");
    const big = await uploadFiles([new File([new Uint8Array(ATT_MAX + 1)], "huge.pdf")]); ok(!big.out.length && /20 MB/.test(big.errs[0]), "a file over 20 MB: " + big.errs);
    attDbP = null;
  });
  test("the books still balance and stay healthy after all of the above", () => {
    show("balance-sheet"); { const f = document.querySelector("#main .st-foot"); ok(f && /^Balanced/.test(f.textContent.trim()), "the balance sheet says: " + (f ? f.textContent.trim() : mainText().slice(0, 200))); }
    eq(badChecks(), [], "serious problems");
    show("home");
  });

  // run.ps1 -Only "pattern" runs just the tests whose names match, plus the setup tests the others build on.
  const ONLY = (() => { try { return new URLSearchParams(parent.location.search).get("only") || ""; } catch(e){ return ""; } })();
  const CORE = new Set(["the sample company loads", "a bill for an item brings in stock at its cost", "an invoice posts receivables, takes stock and keeps the books balanced", "the books still balance and stay healthy after all of the above"]);
  const chosen = ONLY ? tests.filter(t => CORE.has(t.name) || new RegExp(ONLY, "i").test(t.name)) : tests;
  tests.length = 0; tests.push(...chosen);
  const lines = []; let failed = 0;
  for (const t of tests){
    const n = errors.length;
    try {
      await t.fn();
      if (errors.length > n) throw new Error("page error: " + errors.slice(n).join("; "));
      lines.push("PASS  " + t.name);
    } catch (e){ failed++; lines.push("FAIL  " + t.name + "\n      " + (e && e.message || e)); }
  }
  if (parent && parent.reportTests) parent.reportTests(lines, failed, tests.length);
  else console.log(lines.join("\n"));
})();
