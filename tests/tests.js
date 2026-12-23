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
    show("licensors");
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
        if (!k.includes(":")){
          card.click(); await until(() => ui.view === k, 3000);
          ok([...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === hub).getAttribute("aria-current") === "page", `${k}: sidebar item not marked`);
          show(hub); await until(() => ui.view === hub, 3000); continue;
        }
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
  test("people sign in with roles, custom roles limit what they can do, and the audit log names them", async () => {
    show("roles");
    const U = usState(); U.name = "Pat Owner"; U.role = "owner"; await X.act["us-add"]();
    ok(usersOn() && curUser() && curUser().name === "Pat Owner", "the first person is signed in");
    U.name = "Sam"; U.role = "bk"; await X.act["us-add"]();
    U.rname = "Clerk"; X.act["rd-add"](); const d = roleDefs().find(x => x.name === "Clerk"); ok(d && d.perms.save && !d.perms.del, "a custom role starts able to save only");
    d.hide = ["payroll"]; persist();
    const sam = books.users.find(u => u.name === "Sam"); sam.role = d.id; persist();
    userSet(sam.id);
    eq(roleNow(), "bk", "a role that saves but lacks other permissions reads as bookkeeper");
    ok(roleBlocked("payroll") && roleBlocked("setup") && !roleBlocked("journal"), "hidden pages and settings pages are closed");
    show("payroll"); ok(/isn’t open to Clerk/.test(mainText()), "payroll is closed to a clerk");
    const n = books.entries.length, e0 = books.entries.find(e => !isLocked(e.date) && !e.inv && !e.pay);
    books.entries = books.entries.filter(e => e !== e0); persist();
    eq(books.entries.length, n, "a clerk deleting an entry is put back");
    books.users.push({id:"zz", name:"Hacker", role:"owner"}); persist();
    ok(!books.users.some(u => u.id === "zz"), "a clerk can't add people");
    const m = books.entries.find(e => !isLocked(e.date) && !e.inv && !e.pay && !e.cn && !e.revOf && !e.dep); m.memo = "Clerk edit"; persist();
    eq(books.audit[books.audit.length - 1].u, "Sam", "the audit log names who made the change");
    d.perms.save = false; persist();
    ok(roleDefs().find(x => x.name === "Clerk").perms.save, "a clerk can't change roles");
    userSet(""); eq(roleNow(), "ro", "no one signed in is read only");
    show("home"); ok(/No one is signed in/.test(mainText()), "the banner asks to sign in");
    const owner = books.users.find(u => u.role === "owner"); userSet(owner.id);
    delete books.users; delete books.roleDefs; persist(); userSet("");
    eq(roleNow(), "owner", "with no people set up, the browser is owner again");
  });
  test("approval workflows hold journal entries, invoices over credit limits and purchase orders until approved", () => {
    const W = wfSet(); W.je = {on:true, over:100000}; W.ar = {on:true, over:0}; W.po = {on:true, over:0}; persist();
    const loc = books.locations[0].id, dept = books.departments[0].id, cash = books.accounts.find(a => baseCat(a.cat) === "asset-cash" && !a.header), ex = books.accounts.find(a => baseCat(a.cat) === "exp-op" && !a.header);
    roleSet("bk");
    const mk = amt => ({id:uid(), no:nextJeNo(), date:TODAY, memo:"Wf test " + amt, lines:[{a:ex.id, d:amt, c:0, loc, dept}, {a:cash.id, d:0, c:amt, loc, dept}]});
    const small = mk(5000), big = mk(250000);
    books.entries.push(small, big); sortEntries(books.entries); persist();
    ok(books.entries.some(e => e.id === small.id), "a small entry posts");
    ok(!books.entries.some(e => e.id === big.id) && wfWaiting().some(e => e.id === big.id), "a big entry waits");
    const cust = partiesOf("customer").find(p => !p.inactive); const oldLim = cust.limit; cust.limit = 100; persist();
    const ar = books.accounts.find(a => a.sub === "ar" && !a.header), inc = books.accounts.find(a => baseCat(a.cat) === "income-rev" && !a.header);
    const inv = {id:uid(), no:nextJeNo(), date:TODAY, memo:"Wf invoice", inv:{kind:"ar", no:nextInvNo("ar"), due:TODAY}, lines:[{a:ar.id, d:20000, c:0, p:cust.id, loc, dept}, {a:inc.id, d:0, c:20000, loc, dept}]};
    books.entries.push(inv); persist();
    ok(wfWaiting().some(e => e.id === inv.id), "an invoice over the credit limit waits");
    ok(invNoTaken("ar", inv.inv.no), "a waiting invoice's number counts as taken");
    ordState().form = {...ordNew("po", partiesOf("vendor")[0].id), lines:[{t:"", a:ex.id, desc:"Paper", q:"2", p:"10"}]}; ordSave();
    const po = orders().find(o => o.kind === "po" && o.lines[0].desc === "Paper"); ok(po && po.wait, "the purchase order waits");
    ordConvert(po.id); ok(!ui.doc || !ui.doc.fromOrd || ui.doc.fromOrd !== po.id, "no bill is made from a waiting order");
    show("approvals"); ok(/Journal entry/.test(mainText()) && /Paper|PO-/.test(mainText()), "the approvals page lists them");
    eq(wfApprove([big.id]), 0, "a bookkeeper can't approve");
    roleSet("owner");
    eq(wfApprove([big.id, inv.id]), 2, "the owner approves both");
    ok(books.entries.some(e => e.id === big.id && e.apd) && books.entries.some(e => e.id === inv.id), "approved entries are posted");
    wfPoApprove(po.id); ok(!ordById(po.id).wait, "the order is approved");
    show("home"); ok(!/waiting for your approval/.test(mainText()), "nothing waits now");
    books.entries = books.entries.filter(e => ![small.id, big.id, inv.id].includes(e.id)); books.orders = orders().filter(o => o !== po);
    cust.limit = oldLim; if (oldLim == null) delete cust.limit; delete books.wf; persist();
  });
  test("expense reports post what's owed to the employee, wait for approval when the rules say, and get paid", () => {
    const loc = books.locations[0].id, dept = books.departments[0].id, ex = books.accounts.find(a => baseCat(a.cat) === "exp-op" && !a.header);
    employees().push({id:"empER", name:"Erin Expense", pay:"salary", rate:100000, freq:"monthly", loc, dept, title:"Sales", top:true});
    show("expense-reports"); X.act["er-new"]();
    const S = erState(); S.form.emp = "empER"; S.form.memo = "Client trip";
    S.form.lines[0] = {date:TODAY, a:ex.id, desc:"Taxi", amt:"45.50", loc, dept}; S.form.lines[1] = {date:TODAY, a:ex.id, desc:"Hotel", amt:"210", loc, dept};
    erSave(true);
    const r = expReports().find(x => x.memo === "Client trip"); ok(r && r.status === "apd", "an owner's report posts straight away: " + (r && r.status) + " " + S.msg);
    const je = books.entries.find(e => e.id === r.je), liab = erAcct();
    eq(je.lines.filter(l => l.a === liab.id).reduce((t, l) => t + l.c, 0), 25550, "owed to the employee");
    X.act["er-pay"]({dataset:{id:r.id}}); erPay();
    eq(r.status, "paid", "paid");
    eq(books.entries.filter(e => e.er === r.id || e.erp === r.id).flatMap(e => e.lines).filter(l => l.a === liab.id).reduce((t, l) => t + l.d - l.c, 0), 0, "nothing left owed");
    wfSet().er = {on:true, over:0}; persist(); roleSet("bk");
    S.form = erNew(); S.form.emp = "empER"; S.form.lines[0] = {date:TODAY, a:ex.id, desc:"Lunch", amt:"30", loc, dept}; erSave(true);
    const r2 = expReports().find(x => x.lines[0].desc === "Lunch"); eq(r2.status, "sub", "a bookkeeper's report waits");
    ok(!books.entries.some(e => e.er === r2.id), "nothing posted yet");
    roleSet("owner"); show("approvals"); ok(/Lunch/.test(mainText()), "it shows on the approvals page");
    erReject(r2.id, "Need the receipt"); eq(r2.status, "rej", "sent back");
    roleSet("bk"); S.form = erToForm(r2); erSave(true); eq(r2.status, "sub", "resubmitted");
    roleSet("owner"); erApprove(r2.id); eq(r2.status, "apd", "approved and posted");
    show("expense-reports"); ok(/ER-0002/.test(mainText()), "the list shows the reports");
    delete books.wf; persist();
  });
  test("amortization spreads a prepaid expense and revenue recognition defers an invoice line over fiscal periods", () => {
    show("amortization");
    const loc = books.locations[0].id, dept = books.departments[0].id, ex = books.accounts.find(a => baseCat(a.cat) === "exp-op" && !a.header);
    const pre = amzBsAcct("exp"), start = monthMove(monthAt(TODAY), -3).start;
    const S = amzState(); S.form = {...amzNew("exp"), name:"Insurance", bs:pre.id, pl:ex.id, amt:"1,200.00", start, n:"12", loc, dept}; amzSave();
    const s = amzList().find(x => x.name === "Insurance"); ok(s, "schedule saved: " + (S.form && S.form.msg));
    const plan = amzPlan(s); eq(plan.length, 12, "12 periods"); eq(plan.reduce((t, p) => t + p.amt, 0), 120000, "the plan adds up"); eq(plan[0].amt, 10000, "100.00 a period");
    const due = amzDue(); ok(due.length >= 3, "the 3 ended periods are due: " + due.length);
    show("home"); ok(/Amortization or revenue recognition is due/.test(mainText()), "Home says it's due");
    amzPostDue();
    eq(amzDue().length, 0, "nothing due after posting");
    const posted = [...amzPosted(s).values()].reduce((t, v) => t + v, 0); eq(posted, due.length * 10000, "posted equal shares");
    eq(amzBalance(s), 120000 - posted, "what's left");
    S.form = amzToForm(s); S.form.amt = "1,500.00"; amzSave();
    const left = amzPlan(s).filter(p => !p.posted); eq(left.reduce((t, p) => t + p.amt, 0), 150000 - posted, "a bigger total is spread over the periods left");
    const inv = books.entries.find(e => e.inv && e.inv.kind === "ar" && !isLocked(e.date) && e.lines.some(l => !l.item && !l.tx && !l.auto && baseCat((acctById(l.a) || {}).cat || "") === "income-rev" && l.c > 0));
    ok(inv, "an invoice with an income line");
    const li = inv.lines.findIndex(l => !l.item && !l.tx && !l.auto && baseCat(acctById(l.a).cat) === "income-rev" && l.c > 0), amt = inv.lines[li].c;
    amzFromLine(inv.id, li); S.form.n = "4"; amzSaveFromLine();
    const r = amzList().find(x => x.src === inv.id); ok(r && r.kind === "rev", "revenue schedule made");
    const rc = books.entries.find(e => e.amzr === r.id); ok(rc, "a reclassification entry");
    eq(rc.lines.find(l => l.a === amzBsAcct("rev").id).c, amt, "the line's amount moves to deferred revenue");
    amzPostDue();
    const recog = [...amzPosted(r).values()].reduce((t, v) => t + v, 0);
    eq(recog, amzPlan(r).filter(p => p.end <= TODAY).reduce((t, p) => t + p.amt, 0), "recognized the periods ended");
    ok(amzLines(inv.inv.no).some(x => x.e.id === inv.id && x.used), "the line shows as deferred");
    show("amortization"); ok(/Insurance/.test(mainText()) && /Deferred revenue/.test(mainText()), "the list shows both");
  });
  test("allocations share a pool of costs across departments and locations each period", () => {
    show("allocations");
    const L = books.locations, D = books.departments, cash = books.accounts.find(a => baseCat(a.cat) === "asset-cash" && !a.header);
    const rent = acctEnsure("Allocated rent test", "exp-op"); persist();
    const p = monthMove(monthAt(TODAY), -1);
    books.entries.push({id:uid(), no:nextJeNo(), date:p.start, memo:"Rent paid", lines:[{a:rent.id, d:100000, c:0, loc:L[0].id, dept:D[0].id}, {a:cash.id, d:0, c:100000, loc:L[0].id, dept:D[0].id}]}); sortEntries(books.entries); persist();
    const S = alcState(); S.form = {...alcNew(), name:"Rent", accts:[rent.id], loc:L[0].id, dept:D[0].id, start:p.start,
      targets:[{loc:L[0].id, dept:D[1].id, pct:"60"}, {loc:(L[1] || L[0]).id, dept:D[2].id, pct:"40"}]};
    S.form.targets[1].pct = "30"; alcSave(); ok(/add up to 90%/.test(S.form.msg), "percentages must add to 100: " + S.form.msg);
    S.form.targets[1].pct = "40"; alcSave();
    const A = allocs().find(a => a.name === "Rent"); ok(A, "saved");
    ok(alcDue().some(g => g.p.end === p.end && g.list.includes(A)), "last period is due");
    show("home"); ok(/Allocations are due/.test(mainText()), "Home says so");
    alcRun();
    eq(alcDue().filter(g => g.list.includes(A)).length, 0, "nothing more is due: " + S.msg);
    const at = (loc, dept) => books.entries.filter(e => e.date >= p.start && e.date <= p.end).flatMap(e => e.lines).filter(l => l.a === rent.id && l.loc === loc && l.dept === dept).reduce((t, l) => t + l.d - l.c, 0);
    eq(at(L[0].id, D[0].id), 0, "the pool is emptied");
    eq(at(L[0].id, D[1].id), 60000, "60% to the first target");
    eq(at((L[1] || L[0]).id, D[2].id), 40000, "40% to the second");
    const e = books.entries.find(x => x.alc === p.end); ok(e, "an allocation entry");
    if (L[1]) ok(e.lines.some(l => acctById(l.a).ic), "intercompany lines when a target is at another location");
    for (const loc of L) eq(e.lines.filter(l => l.loc === loc.id).reduce((t, l) => t + l.d - l.c, 0), 0, "location " + loc.code + " balances");
  });
  test("a tax book adds its own adjustments to the statements without touching the primary books", () => {
    show("accounting-books");
    const S = mbState(); S.name = "Tax"; X.act["mb-add"](); const bk = acctBooks().find(b => b.name === "Tax"); ok(bk, "book added");
    const loc = books.locations[0].id, dept = books.departments[0].id, ex = books.accounts.find(a => baseCat(a.cat) === "exp-op" && !a.header), dep = books.accounts.find(a => baseCat(a.cat) === "asset-dep" && !a.header) || acctEnsure("Accumulated depreciation, tax", "asset-dep");
    const cash = books.accounts.find(a => baseCat(a.cat) === "asset-cash" && !a.header);
    X.act["mb-new"](); S.form.memo = "Bonus depreciation"; S.form.lines = [{a:ex.id, d:"500", c:"", loc, dept}, {a:cash.id, d:"", c:"500", loc, dept}]; mbSave();
    ok(/cash or bank account/.test(S.form.msg), "cash can't be used: " + S.form.msg);
    S.form.lines[1].a = dep.id; mbSave();
    const adj = bookAdj().find(x => x.memo === "Bonus depreciation"); ok(adj, "adjustment saved");
    const nEntries = books.entries.length; ok(!books.entries.some(e => e.id === adj.id), "not in the primary entries");
    const cmp = mbCompare(), row = cmp.books.find(x => x.b.id === bk.id); eq(row.adj, -50000, "the book's net income is 500 lower"); eq(row.ni, cmp.base - 50000, "net income in the book");
    reportDefaults(); ui.from = fiscalYearOf(TODAY).start; ui.to = TODAY; ui.preset = ""; show("profit-and-loss");
    const prim = mainText(); ui.book = bk.id; render(); const tax = mainText();
    ok(prim !== tax && /Tax book/.test(tax), "the P&L changes with the book");
    show("balance-sheet"); ok(/^Balanced/.test(document.querySelector("#main .st-foot").textContent.trim()), "the tax book's balance sheet balances");
    reportDefaults(); eq(ui.book, "", "reports open on the primary book");
    eq(books.entries.length, nEntries, "the primary entries didn't change");
  });
  test("a customer in euros is invoiced and paid in euros, with exchange gains and a revaluation that reverses", () => {
    show("currencies");
    const base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length);
    const cust = {...JSON.parse(JSON.stringify(base)), id:"pEUR", name:"Euro Kunde GmbH", cur:"EUR"}; delete cust.limit; books.parties.push(cust);
    const d0 = monthMove(monthAt(TODAY), -2).start;
    fxSet().rates.push({cur:"EUR", date:d0, rate:1.1}, {cur:"EUR", date:TODAY, rate:1.2}); persist();
    eq(fxRate("EUR", addDays(d0, 3)), 1.1, "the rate on or before a date"); eq(fxRate("EUR", TODAY), 1.2, "today's rate");
    const inc = books.accounts.find(a => baseCat(a.cat) === "income-rev" && !a.header), arA = books.accounts.find(a => a.sub === "ar" && !a.header);
    const mkInv = (no, eur) => { const D = newDoc("ar", cust.id); D.no = no; D.date = d0; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), a:inc.id, desc:"Consulting", q:"1", p:eur, tax:"none"}];
      const chk = docCheck(D); eq(chk.msg, "", "the invoice form's message"); ok(D.fx && D.fx.cur === "EUR" && +D.fx.rate === 1.1, "the form picks up euros at 1.1"); ui.doc = D; docSave(); ui.doc = null; return books.entries.find(e => e.inv && e.inv.no === no); };
    const e1 = mkInv("EUR-1", "1000.00");
    ok(e1 && e1.fx && e1.fx.amt === 100000 && e1.fx.cur === "EUR", "the entry keeps the euro total");
    eq(e1.lines.filter(l => l.a === arA.id).reduce((t, l) => t + l.d - l.c, 0), 110000, "receivables in dollars at 1.1");
    const V = docViewData(e1.id); eq(V.total, 100000, "the preview shows euros"); eq(V.fxCur, "EUR", "in EUR");
    const D2 = docFromEntry(e1); ok(D2.fx && D2.lines.some(l => l.p === "1000.00"), "editing shows the euro amounts");
    ui.cash = null; cashState("ar"); cashSelectParty(ui.cash, cust.id); ok(ui.cash.fx && +ui.cash.fx.rate === 1.2, "the payment form uses today's rate");
    const it = fxItems(ui.cash, openInvoices("ar", cust.id)).find(o => o.no === "EUR-1"); eq(it.open, 100000, "open in euros");
    Object.assign(ui.cash, {amount:"1000.00", apply:{"EUR-1":"1000.00"}, loc:ui.cash.loc || books.locations[0].id, dept:ui.cash.dept || books.departments[0].id});
    eq(cashProblem(ui.cash, cashTotals(ui.cash)) || "", "", "the payment's problem"); cashSave();
    const pe = books.entries.find(e => e.pay && e.fx && e.lines.some(l => l.inv === "EUR-1"));
    ok(pe, "the payment posted");
    eq(pe.lines.filter(l => baseCat(acctById(l.a).cat) === "asset-cash").reduce((t, l) => t + l.d, 0), 120000, "the bank got 1,200 dollars");
    eq(pe.lines.filter(l => l.a === fxAcct().id).reduce((t, l) => t + l.c - l.d, 0), 10000, "a 100 dollar exchange gain");
    ok(!openInvoices("ar", cust.id).some(o => o.no === "EUR-1"), "the invoice is paid");
    const e2 = mkInv("EUR-2", "500.00");
    const S = fxState(); S.asOf = monthMove(monthAt(TODAY), -1).end; S.rv = {EUR:"1.3"};
    const rows = fxRevalRows(S.asOf, S.rv); const r = rows.find(x => x.no === "EUR-2"); ok(r, "the open invoice is listed");
    eq(r.book, 55000, "in the books at 550"); eq(r.now, 65000, "worth 650 at 1.3"); eq(r.diff, 10000, "a 100 gain");
    fxRevalue(S.asOf, S.rv);
    const rv = books.entries.find(e => e.fxr === S.asOf && !e.revOf), back = books.entries.find(e => e.fxr === S.asOf && e.revOf === rv.id);
    ok(rv && back && back.date === addDays(S.asOf, 1), "revalued, and reversed the next day");
    eq(ageItems(subTxns("ar", S.asOf)[cust.id] || [], cust.terms, S.asOf).items.find(o => o.no === "EUR-2").open, 65000, "the invoice is worth 650 at the period end");
    eq(ageItems(subTxns("ar", "9999-12-31")[cust.id] || [], cust.terms, TODAY).items.find(o => o.no === "EUR-2").open, 55000, "and back to 550 after the reversal");
    show("currencies"); ok(/Euro Kunde/.test(mainText()), "the page lists the customer");
  });
  test("consolidated statements add up companies, translate another currency and eliminate intercompany accounts", () => {
    const id = "cotest", copy = JSON.parse(JSON.stringify(books)); copy.company = "Sister Co"; copy.currency = "EUR"; copy.savedAt = Date.now();
    delete copy.consol; delete copy.users;
    localStorage.setItem(coLsKey(id), JSON.stringify(copy)); (coReg ||= {list:[]}).list.push({id, name:"Sister Co"});
    try {
      reportDefaults(); ui.from = fiscalYearOf(TODAY).start; ui.to = TODAY; ui.preset = "";
      const S = csSet(); S.cos = [id]; S.rates[id] = {close:"1.5", avg:"1.2"}; S.elim = []; csState().st = "pl";
      const D = csData("pl"); eq(D.cols.length, 2, "two companies");
      const ni1 = D.cols[0].f.cur; // this year's net income, own currency
      show("consolidation"); ok(/Sister Co/.test(mainText()) && /EUR at 1.2/.test(mainText()), "the page shows the second company and its rate");
      const sumRows = D.rows.reduce((t, r) => t + r.tot * (CATS[r.base].t === "income" ? 1 : -1), 0);
      const want = Math.round(ni1) + Math.round(ni1 * 1.2);
      ok(Math.abs(sumRows - want) <= D.rows.length, `consolidated net income ${sumRows} ≈ ${want} (ours plus theirs at 1.2)`);
      csState().st = "bs"; const B = csData("bs"); render();
      ok(/Currency translation adjustment/.test(mainText()), "a translation adjustment balances it");
      const keyRows = [...document.querySelectorAll("#main tr.key")].map(tr => tr.textContent);
      const last = [...document.querySelectorAll("#main tr.key")].pop(), first = document.querySelector("#main tr.key");
      eq(last.lastElementChild.textContent, first.lastElementChild.textContent, "total liabilities and equity equals total assets: " + keyRows.join(" | "));
      const ic = B.rows.find(r => CATS[r.base].bs === "cl"); S.elim = [ic.code];
      const E = csData("bs"), er = E.rows.find(r => r.code === ic.code); eq(er.tot, 0, "an eliminated account is out of the consolidated figure");
      ok(E.elimNet !== 0, "and the report notices it doesn't cancel out");
    } finally { localStorage.removeItem(coLsKey(id)); coReg.list = coReg.list.filter(x => x.id !== id); delete books.consol; persist(); }
  });
  test("demand planning forecasts from sales history and seasons and orders what's needed", () => {
    const flat = new Array(24).fill(0); flat.splice(18, 6, 10, 10, 10, 10, 10, 0);
    const a = dpForecast(flat, 3); eq(a.method, "3-period average", "short history uses the 3-period average"); eq(a.f[0], 10, "10 a period");
    const seas = []; for (let i = 0; i < 24; i++) seas.push(i % 12 === 0 ? 40 : 10); seas[23] = 0;
    const s = dpForecast(seas, 3); eq(s.method, "Seasonal", "two years of history is seasonal");
    ok(s.f.some(v => v > 15) && s.f.some(v => v < 15), "the forecast follows last year's busy period: " + s.f.map(v => v.toFixed(1)).join(", "));
    const x = items().find(i => books.entries.some(e => e.lines.some(l => l.item === i.id && l.sq > 0)));
    ok(x, "an item that has sold");
    show("demand-plan"); const S = dpState(); S.only = false; render();
    const r = dpRows().find(y => y.x.id === x.id); ok(r && r.h.some(v => v > 0), "its sales show in the history");
    ok(/Demand planning|Forecast/.test(mainText()), "the page draws");
    const v = partiesOf("vendor").find(p => !p.inactive); S.qty[x.id] = "7"; S.ven[x.id] = v.id; delete S.off[x.id];
    const n0 = orders().length; dpCreate();
    const po = orders().slice(n0).find(o => o.lines.some(l => l.item === x.id)); ok(po && po.lines.find(l => l.item === x.id).q === 7 && po.lines[0].id, "a purchase order with line ids: " + S.msg);
    ok(ordOnOrder().get(x.id) >= 7, "it counts as on order");
    books.orders = orders().filter(o => o !== po); persist();
  });
  test("a customer portal page lists the customer's open invoices in full with pay links", () => {
    show("customer-portal"); ok(/Portal pages/.test(mainText()), "the page draws");
    const P = ptSet(); P.pay = "https://pay.example.com/x?inv={invoice}&amt={amount}"; P.note = "Thanks for your business";
    const row = partiesOf("customer").map(p => ({p, d:ptData(p.id)})).find(x => x.d.open.length);
    ok(row, "a customer with open invoices");
    const html = ptHtml(row.p.id), first = row.d.open[0];
    ok(html.startsWith("<!DOCTYPE html>") && !/<script/i.test(html), "a complete page with no scripts");
    ok(html.includes(esc(first.V.DD.no)) && html.includes("Thanks for your business"), "it has the invoice and the message");
    ok(html.includes(`inv=${encodeURIComponent(first.V.DD.no)}&amp;amt=${(first.V.open / 100).toFixed(2)}`), "the pay link carries the invoice and amount");
    ok(html.includes(esc(row.p.name)), "it names the customer");
    eq(ptData(row.p.id).homeOpen, row.d.open.filter(x => !x.V.fxCur).reduce((t, x) => t + x.o.open, 0), "the balance due adds up");
    const eur = partyById("pEUR"); if (eur && ptData(eur.id).open.length) ok(ptHtml(eur.id).includes("EUR "), "a euro customer's page is in euros");
    delete books.portal;
  });
  test("a scheduled report comes due, sends by downloading and opening email, and moves to its next date", async () => {
    reportDefaults(); setPreset("month"); show("profit-and-loss");
    const sv = {id:"svSched", name:"Monthly P&L", view:"profit-and-loss", st:svCapture("profit-and-loss"), at:TODAY}; (books.savedViews ||= []).push(sv); persist();
    show("report-schedules"); X.act["rs-new"](); const S = rsState();
    S.form.sv = sv.id; S.form.fmt = "st-csv|"; S.form.to = "not-an-email"; rsSave(); ok(/isn’t an email address/.test(S.form.msg), "checks the addresses: " + S.form.msg);
    S.form.to = "owner@example.com, cpa@example.com"; S.form.start = monthMove(monthAt(TODAY), -2).start; rsSave();
    const r = repSched().find(x => x.sv === sv.id); ok(r, "saved"); eq(rsNext(r), recDate({every:"month", start:r.start}, r.n), "next date");
    ok(rsNext(r) >= TODAY, "an old start date moves up to today or later");
    r.n = 0; persist(); ok(rsDue().includes(r), "a send in the past is due");
    show("home"); ok(/scheduled report is due/.test(mainText()), "Home says so");
    const saved = []; const keepSave = saveFile, keepMail = emailLaunch; saveFile = async (name) => { saved.push(name); return "ok"; }; emailLaunch = url => saved.push(url);
    try { rsSend(r.id); await new Promise(res => setTimeout(res, 2700)); }
    finally { saveFile = keepSave; emailLaunch = keepMail; }
    ok(saved.some(n => /\.csv$/.test(n)), "the report was downloaded: " + saved.join(" "));
    ok(saved.some(n => /^mailto:owner%40example\.com,cpa%40example\.com\?subject=Monthly%20P%26L/.test(n)), "the email is addressed to both");
    eq(r.last, TODAY, "marked sent"); ok(rsNext(r) > TODAY, "the next send is after today"); ok(!rsDue().length, "nothing due now");
    books.repSched = []; books.savedViews = books.savedViews.filter(s => s !== sv); persist(); show("home");
  });
  test("the sales pipeline tracks leads, opportunities by stage and follow-ups, and turns a lead into a customer and a quote", () => {
    show("crm"); const S = crmState();
    X.act["crm-lead-new"](); Object.assign(S.lead, {name:"Harbor Bistro", contact:"Dana", email:"dana@harbor.example", source:"Trade show"}); X.act["crm-lead-save"]();
    const l = leads().find(x => x.name === "Harbor Bistro"); ok(l && l.status === "new", "lead added");
    X.act["crm-act-new"]({dataset:{on:"lead", id:l.id}}); Object.assign(S.act, {subject:"Intro call", due:addDays(TODAY, -1)}); X.act["crm-act-save"]();
    eq(l.status, "contacted", "logging a call marks the lead contacted");
    ok(actsDue().length >= 1, "the follow-up is due"); show("home"); ok(/follow-up is due|follow-ups are due/.test(mainText()), "Home lists it");
    show("crm"); X.act["crm-opp-new"]({dataset:{lead:l.id}}); Object.assign(S.opp, {name:"Coffee supply", amt:"5,000.00"}); X.act["crm-opp-save"]();
    const o = opps().find(x => x.name === "Coffee supply"); ok(o && o.lead === l.id && o.prob === 10, "opportunity on the lead at 10%");
    eq(oppW(o), 50000, "weighted 10% of 5,000");
    crmSetStage(o, "proposal"); eq(o.prob, 40, "moving stage updates the probability");
    S.tab = "pipe"; render(); ok(/Coffee supply/.test(mainText()) && /Proposal/.test(mainText()), "the board shows it");
    const base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length);
    books.parties.push({...JSON.parse(JSON.stringify(base)), id:"pHarbor", name:"Harbor Bistro"}); delete partyById("pHarbor").cur; persist();
    ok(l.status !== "converted", "a lead only links when it was being converted");
    l.conv = true; persist(); eq(l.status, "converted", "a lead being converted links to the customer of the same name"); eq(o.pid, "pHarbor", "its opportunity moves to the customer");
    X.act["crm-quote"]({dataset:{id:o.id}}); const f = ordState().form; ok(f && f.kind === "qt" && f.party === "pHarbor" && f.opp === o.id, "Make quote starts a linked quote"); ordSave();
    const q = orders().find(x => x.opp === o.id); ok(q, "the saved quote stays linked to the opportunity");
    crmSetStage(o, "won"); ok(o.closed === TODAY && o.prob === 100, "won");
    show("crm"); ok(/Win rate 100%/.test(mainText()), "win rate");
    books.orders = orders().filter(x => x !== q); books.parties = books.parties.filter(p => p.id !== "pHarbor"); delete books.leads; delete books.opps; delete books.acts; persist();
  });
  test("subscriptions invoice each period in advance, prorate changes, bill usage over the allowance, and report MRR", () => {
    const base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length);
    books.parties.push({...JSON.parse(JSON.stringify(base)), id:"pSubCo", name:"Sub Test Co", taxExempt:true}); { const c = partyById("pSubCo"); delete c.cur; delete c.limit; } persist();
    const inc = postable().find(a => baseCat(a.cat) === "income-rev");
    show("subscriptions"); const S = subState();
    X.act["sub-plan-new"](); Object.assign(S.plan, {name:"Pro seat", every:"month", price:"100.00", a:inc.id}); X.act["sub-plan-save"]();
    X.act["sub-plan-new"](); Object.assign(S.plan, {name:"API", every:"month", price:"0", a:inc.id, unit:"calls", incl:"1,000", over:"0.01"}); X.act["sub-plan-save"]();
    const pro = subPlans().find(p => p.name === "Pro seat"), api = subPlans().find(p => p.name === "API");
    ok(pro && pro.price === 10000 && api && api.incl === 1000 && api.over === 1, "plans saved: " + S.msg);
    const start = recDate({every:"month", start:TODAY}, -2);
    X.act["sub-new"](); Object.assign(S.sub, {p:"pSubCo", every:"month", start, lines:[{plan:pro.id, q:"2"}, {plan:api.id, q:"1"}]}); X.act["sub-save"]();
    const s = subsList().find(x => x.p === "pSubCo"); ok(s, "subscription started: " + S.msg);
    eq(subMrrAt(s, TODAY), 20000, "MRR is two seats");
    eq(subDue(s), [0, 1, 2], "three periods due, from two months ago to today");
    show("home"); ok(/subscription invoices are due/.test(mainText()), "Home says invoices are due");
    // An upgrade 15 days into the first period: one more seat for the 16 days left of 31.
    show("subscriptions"); const c = addDays(start, 15), b1 = subDate(s, 1), left = daysBetween(c, b1), days = daysBetween(start, b1);
    X.act["sub-chg"]({dataset:{id:s.id}}); S.chg.date = c; S.chg.lines[0].q = "3"; X.act["sub-chg-save"]();
    eq(subMrrAt(s, TODAY), 30000, "MRR after the upgrade");
    X.act["sub-use"]({dataset:{id:s.id}}); Object.assign(S.use, {date:addDays(start, 3), q:"1,500"}); X.act["sub-use-save"]();
    X.act["sub-use"]({dataset:{id:s.id}}); Object.assign(S.use, {date:addDays(b1, 2), q:"800"}); X.act["sub-use-save"]();
    eq(s.usage.length, 2, "usage recorded");
    const made = subRunDue(); eq(made.length, 3, "three invoices: " + S.msg);
    const amt = e => e.lines.filter(l => acctById(l.a) && acctById(l.a).sub === "ar").reduce((t, l) => t + l.d - l.c, 0);
    const byK = k => subEntries(s).find(e => e.subs.k === k);
    eq(amt(byK(0)), 20000 + Math.round(10000 * left / days), "first: two seats plus the prorated upgrade");
    eq(amt(byK(1)), 30000 + 500, "second: three seats plus 500 calls over the 1,000 included at 1 cent");
    eq(amt(byK(2)), 30000, "third: three seats, no usage over in the second period");
    ok(byK(0).inv.no && byK(0).lines.some(l => /prorated/.test(l.m || "")), "the proration is its own line");
    eq(subDue(s), [], "nothing due now");
    // Bill now: usage this period over the allowance, then more usage bills only the extra.
    X.act["sub-use"]({dataset:{id:s.id}}); Object.assign(S.use, {date:TODAY, q:"1200"}); X.act["sub-use-save"]();
    subBillNow(s.id); const bn = subEntries(s).find(e => e.subs.k === null); ok(bn, "Bill now made an invoice: " + S.msg); eq(amt(bn), 200, "200 calls over");
    X.act["sub-use"]({dataset:{id:s.id}}); Object.assign(S.use, {date:TODAY, q:"100"}); X.act["sub-use-save"]();
    eq(subPending(s).lines.length, 1, "only the new usage is pending"); eq(Math.round(parseQty(subPending(s).lines[0].q) * parseMoney(subPending(s).lines[0].p)), 100, "100 more over");
    // A downgrade dated inside today's period is credited on the next invoice made for it.
    const c2 = addDays(TODAY, 5), b3 = subDate(s, 3), d2 = daysBetween(TODAY, b3);
    X.act["sub-chg"]({dataset:{id:s.id}}); S.chg.date = c2; S.chg.lines[0].q = "1"; X.act["sub-chg-save"]();
    eq(subMrrAt(s, c2), 10000, "MRR after the downgrade"); eq(subMrrAt(s, TODAY), 30000, "not before it");
    // Deleting the third invoice puts that period back; remade, it carries the downgrade credit.
    books.entries = books.entries.filter(e => e !== byK(2)); persist(); eq(subDue(s), [2], "the period is due again");
    subRunDue(); eq(amt(byK(2)), 30000 - Math.round(20000 * (d2 - 5) / d2), "three seats less the prorated credit; usage dated today waits for the next invoice");
    for (const r of subMovement()){ eq(r.start + r.nw + r.exp - r.con - r.churn, r.end, "MRR movement adds up for " + r.p.end); eq(r.end, subMrr(r.p.end), "period-end MRR"); }
    // Cancelling: nothing is invoiced for periods after the last day.
    X.act["sub-cancel"]({dataset:{id:s.id}}); eq(S.cancel.date, addDays(b3, -1), "defaults to the end of this period"); X.act["sub-cancel-save"]();
    eq(s.end, addDays(b3, -1), "cancelled"); eq(subDue(s, addDays(b3, 40)), [], "no more invoices"); eq(subMrrAt(s, b3), 0, "MRR stops");
    S.tab = "mrr"; render(); ok(/ARR/.test(mainText()) && /Churn/.test(mainText()), "the recurring revenue tab draws");
    S.tab = "subs"; S.open = s.id; render(); ok(/Upgraded to Pro seat × 3/.test(mainText()), "history shows the upgrade");
    // A yearly plan recognized over the fiscal periods it covers.
    X.act["sub-plan-new"](); Object.assign(S.plan, {name:"Annual support", every:"year", price:"1,200.00", a:inc.id}); X.act["sub-plan-save"]();
    const yr = subPlans().find(p => p.name === "Annual support");
    X.act["sub-new"](); Object.assign(S.sub, {p:"pSubCo", every:"year", start:TODAY, rr:true, lines:[{plan:yr.id, q:"1"}]}); X.act["sub-save"]();
    const s2 = subsList().find(x => x.every === "year"); subRunDue();
    const z = amzList().find(a => a.src === (subEntries(s2)[0] || {}).id); ok(z && z.amt === 120000 && z.kind === "rev" && z.n >= 12, "a revenue schedule over its fiscal periods: " + (z ? z.n : "none"));
    ok(books.entries.some(e => e.amzr === z.id), "and the reclassification to deferred revenue");
    eq(z.n, (() => { let n = 1; const at = monthAt(TODAY), end = addDays(subDate(s2, 1), -1); while ((n === 1 ? at.m : monthMove(at, n - 1)).end < end) n++; return n; })(), "periods counted by hand");
    const ids = new Set([...subEntries(s), ...subEntries(s2)].map(e => e.id));
    books.entries = books.entries.filter(e => !ids.has(e.id) && e.amzr !== z.id); books.amz = amzList().filter(a => a !== z);
    delete books.subs; delete books.subPlans; books.parties = books.parties.filter(p => p.id !== "pSubCo"); persist();
  });
  test("Shopify orders, refunds and payouts and Amazon settlements post from their export files, once each", () => {
    const x = itemById(state.item.id), base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length);
    books.parties.push({...JSON.parse(JSON.stringify(base)), id:"pShop", name:"Online customers"}); { const c = partyById("pShop"); delete c.cur; delete c.limit; } persist();
    show("sales-channels"); const S = chanState(); S.tab = "shopify"; render();
    ok(/Needs setting up/.test(mainText()), "settings start incomplete");
    const bank = bankAccounts()[0].id, loc = state.item.loc, dept = books.departments[0].id;
    Object.assign(chanSet("shopify"), {p:"pShop", bank, loc, dept}); Object.assign(chanSet("amazon"), {p:"pShop", bank, loc, dept});
    const d1 = addDays(TODAY, -3), d2 = addDays(TODAY, -2);
    const csv = [`Name,Email,Financial Status,Paid at,Currency,Subtotal,Shipping,Taxes,Total,Discount Amount,Created at,Lineitem quantity,Lineitem name,Lineitem price,Lineitem sku,Refunded Amount,Cancelled at`,
      `#1001,a@x.example,paid,${d1} 10:00:00 -0500,USD,45.00,7.50,3.60,56.10,5.00,${d1} 09:58:00 -0500,2,Mug,25.00,${x.code},0,`,
      `#1002,b@x.example,pending,,USD,25.00,0,0,25.00,0,${d1} 11:00:00 -0500,1,Mug,25.00,${x.code},0,`,
      `#1003,c@x.example,partially_refunded,${d2} 12:00:00 -0500,USD,35.00,0,0,35.00,0,${d2} 12:00:00 -0500,1,Mug,25.00,${x.code},10.00,${d2}`,
      `#1003,,,,,,,,,,,1,Gift wrap,10.00,,,`].join("\n");
    chanLoad("shopify", parseDelimited(csv), "orders.csv");
    const F = S.file; eq(F.kind, "orders", "recognized as an orders export"); eq(F.probs, [], "no problems");
    eq(F.items.map(i => i.kind + (i.skip ? ":skip" : "")), ["order", "order:skip", "order", "refund"], "two paid orders, one left out, one refund");
    eq(F.items[0].oth, 0, "order 1001 adds up: 2 × 25 − 5 + 7.50 + 3.60 = 56.10");
    const sq = () => (stockSums().get(x.id + "|" + loc) || {q:0}).q, s0 = sq();
    chanPost(); ok(!S.bad, S.msg);
    const posted = books.entries.filter(e => e.chan && e.chan.ch === "shopify");
    eq(posted.length, 3, "two receipts and a refund");
    const o1 = posted.find(e => e.chan.k === "shopify|#1001"), clr = chanSet("shopify").clr, sum = (e, a) => e.lines.filter(l => l.a === a).reduce((t, l) => t + l.d - l.c, 0);
    ok(o1 && o1.sr, "order 1001 is a sales receipt"); eq(sum(o1, clr), 5610, "56.10 into Shopify clearing");
    eq(sum(o1, chanSet("shopify").disc), 500, "discount debited"); eq(sum(o1, chanSet("shopify").ship), -750, "shipping credited"); eq(sum(o1, chanSet("shopify").tax), -360, "tax collected credited");
    eq(o1.lines.filter(l => l.item === x.id && l.qty).reduce((t, l) => t + l.qty, 0), -2, "two mugs out of stock");
    eq(sq() - s0, -3, "stock down by three across both orders");
    const rf = posted.find(e => e.chan.k.includes("refund")); eq(sum(rf, chanSet("shopify").ret), 1000, "refund debits sales returns"); eq(sum(rf, clr), -1000, "and credits clearing");
    chanLoad("shopify", parseDelimited(csv), "orders.csv"); eq(S.file.items.filter(i => !i.skip && !i.done).length, 0, "loading it again posts nothing new");
    chanLoad("shopify", parseDelimited(csv.replace(`25.00,${x.code},10.00`, "25.00,NO-SUCH-SKU,10.00")), "bad.csv");
    ok(S.file.probs.some(p => /NO-SUCH-SKU/.test(p)), "an unknown SKU is a problem"); render(); ok(document.querySelector('[data-act="chan-post"]').disabled, "and nothing can be posted");
    const pay = `Payout Date,Status,Charges,Refunds,Adjustments,Reserved Funds,Fees,Retried Amount,Total,Currency\n${TODAY},paid,91.10,-10.00,0.00,0.00,-2.95,0.00,78.15,USD`;
    chanLoad("shopify", parseDelimited(pay), "payouts.csv"); eq(S.file.kind, "payouts", "recognized as payouts"); chanPost(); ok(!S.bad, S.msg);
    const po = books.entries.find(e => e.chan && e.chan.k.startsWith("shopify-payout")); eq(sum(po, bank), 7815, "78.15 into the bank"); eq(sum(po, chanSet("shopify").fee), 295, "fees 2.95"); eq(sum(po, clr), -8110, "81.10 out of clearing");
    eq(books.entries.filter(e => e.chan && e.chan.ch === "shopify").reduce((t, e) => t + sum(e, clr), 0), 0, "clearing is back to zero: 56.10 + 35.00 − 10.00 − 81.10");
    const T = r => r.join("\t"), sid = "1234567890";
    const tsv = [T(["settlement-id", "settlement-start-date", "settlement-end-date", "deposit-date", "total-amount", "currency", "transaction-type", "order-id", "amount-type", "amount-description", "amount", "posted-date", "sku", "quantity-purchased"]),
      T([sid, d1, d2, TODAY, "20.74", "USD", "", "", "", "", "", "", "", ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemPrice", "Principal", "60.00", d1, x.code, "3"]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemPrice", "Shipping", "4.00", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemPrice", "Tax", "4.80", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemWithheldTax", "MarketplaceFacilitatorTax-Principal", "-4.80", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemFees", "Commission", "-9.00", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "ItemFees", "FBAPerUnitFulfillmentFee", "-9.66", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Order", "111-1", "Promotion", "Shipping", "-2.00", d1, x.code, ""]),
      T([sid, "", "", "", "", "", "Refund", "111-0", "ItemPrice", "Principal", "-20.00", d2, x.code, ""]),
      T([sid, "", "", "", "", "", "Refund", "111-0", "ItemFees", "Commission", "2.40", d2, x.code, ""]),
      T([sid, "", "", "", "", "", "Current Reserve Amount", "", "other-transaction", "Current Reserve Amount", "-5.00", d2, "", ""])].join("\n");
    S.tab = "amazon"; chanLoad("amazon", parseDelimited(tsv), "settlement.txt"); eq(S.file.kind, "settlement", "recognized as a settlement"); eq(S.file.probs, [], "it adds up to 20.74");
    chanPost(); ok(!S.bad, S.msg);
    const az = books.entries.find(e => e.chan && e.chan.k === "amazon|" + sid), A = chanSet("amazon");
    ok(az && az.sr, "one sales receipt for the settlement"); eq(sum(az, bank), 2074, "the deposit, 20.74, into the bank"); eq(az.date, TODAY, "dated the deposit date");
    eq(sum(az, A.fee), 1626, "fees 9.00 + 9.66 − 2.40"); eq(sum(az, A.ret), 2000, "refund 20.00 to sales returns"); eq(sum(az, A.disc), 200, "promotion 2.00"); eq(sum(az, A.res), 500, "reserve 5.00 held"); eq(sum(az, A.ship), -400, "shipping 4.00");
    ok(!A.tax || !sum(az, A.tax), "facilitator tax nets to nothing");
    eq(az.lines.filter(l => l.item === x.id && l.qty).reduce((t, l) => t + l.qty, 0), -3, "three units out of stock");
    render(); ok(/Amazon settlement 1234567890/.test(mainText()), "listed as recently posted");
    show("integrations-home"); ok(/Shopify/.test(mainText()) && /Amazon Seller Central/.test(mainText()), "the Integrations page lists both"); ok(!menuOf("sales-channels") || menuOf("sales-channels").id !== "create", "not under Create");
    books.entries = books.entries.filter(e => !e.chan); delete books.chan; books.parties = books.parties.filter(p => p.id !== "pShop"); persist();
  });
  test("Amazon Vendor Central purchase orders become sales orders, and remittances settle invoices and book deductions", () => {
    const x = itemById(state.item.id), base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length), inc = postable().find(a => baseCat(a.cat) === "income-rev");
    books.parties.push({...JSON.parse(JSON.stringify(base)), id:"pAmz", name:"Amazon.com Services", taxExempt:true}); { const c = partyById("pAmz"); delete c.cur; delete c.limit; }
    x.asin = "B0TEST1234"; persist();
    const bank = bankAccounts()[0].id, loc = state.item.loc, dept = books.departments[0].id;
    Object.assign(chanSet("vendor"), {p:"pAmz", bank, loc, dept});
    show("sales-channels"); const S = chanState(); S.tab = "vendor"; render(); ok(/Amazon Vendor Central/.test(mainText()) && /PO items/.test(mainText()), "the Vendor Central tab draws");
    const po = [`PO,Vendor,Ordered On,Window End,ASIN,Model Number,Title,Quantity Requested,Accepted Quantity,Unit Cost`,
      `5ABC123,NFCR1,${addDays(TODAY, -5)},${addDays(TODAY, 10)},B0TEST1234,,Mug,10,8,$12.50`,
      `5ABC123,NFCR1,${addDays(TODAY, -5)},${addDays(TODAY, 10)},B0NONE0000,,Cancelled thing,5,0,$9.00`,
      `6DEF456,NFCR1,${addDays(TODAY, -4)},,,${x.code},Mug,4,,12.50`].join("\n");
    chanLoad("vendor", parseDelimited(po), "po_items.csv"); eq(S.file.kind, "vendor-po", "recognized as purchase order items"); eq(S.file.probs, [], "no problems: the cancelled line is left out");
    chanPost(); ok(!S.bad, S.msg);
    const so1 = orders().find(o => o.vc === "5ABC123"), so2 = orders().find(o => o.vc === "6DEF456");
    ok(so1 && so1.kind === "so" && so1.party === "pAmz", "PO 5ABC123 is a sales order for Amazon");
    eq(so1.lines.map(l => [l.item, l.q, l.p]), [[x.id, 8, 1250]], "matched by ASIN at the accepted quantity and Amazon's cost");
    eq(so2.lines.map(l => [l.item, l.q]), [[x.id, 4]], "matched by model number, at the quantity requested");
    ok(so1.lines[0].id && so1.due === addDays(TODAY, 10), "lines have ids and the ship window end is the due date");
    chanLoad("vendor", parseDelimited(po), "po_items.csv"); eq(S.file.items.filter(i => !i.skip && !i.done).length, 0, "loading it again makes nothing new");
    chanLoad("vendor", parseDelimited(po.replace("B0TEST1234,,Mug,10,8", "B0UNKNOWN1,,Mug,10,8")), "bad.csv"); ok(S.file.probs.some(p => /B0UNKNOWN1/.test(p)), "an unknown ASIN is a problem");
    soConvert(so1); eq(ui.doc && ui.doc.po, "5ABC123", "invoicing the sales order puts Amazon's PO number on the invoice"); ui.doc = null;
    const mkInv = amt => { const D = newDoc("ar", "pAmz"); D.loc = loc; D.dept = dept; D.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"Wholesale", q:"1", p:amt}]; ui.doc = D; ui.flashId = null; docSave(); return books.entries.find(e => e.id === ui.flashId); };
    const i1 = mkInv("1,000.00"), i2 = mkInv("500.00"); ui.doc = null;
    ok(i1 && i2, "two invoices to Amazon");
    const rem = [`Payment Number,Payment Date,Invoice Number,Invoice Date,Invoice Amount,Amount Paid,Terms Discount Taken,Transaction Type`,
      `P-1,${TODAY},${i1.inv.no},${i1.date},1000.00,980.00,20.00,Invoice`,
      `P-1,${TODAY},${i2.inv.no},${i2.date},500.00,450.00,0.00,Invoice`,
      `P-1,${TODAY},COOP-778,${TODAY},-75.00,-75.00,0.00,Co-op`,
      `P-1,${TODAY},SC-12,${TODAY},-30.00,-30.00,0.00,Shortage claim`].join("\n");
    chanLoad("vendor", parseDelimited(rem), "remittance.csv"); eq(S.file.kind, "vendor-pay", "recognized as a remittance"); eq(S.file.probs, [], "no problems");
    eq(S.file.items[0].total, 132500, "the deposit: 980 + 450 − 75 − 30 = 1,325");
    chanPost(); ok(!S.bad, S.msg);
    const pe = books.entries.find(e => e.chan && e.chan.k === "vc-pay|P-1"), V = chanSet("vendor"), sum = a => pe.lines.filter(l => l.a === a).reduce((t, l) => t + l.d - l.c, 0);
    ok(pe, "a journal entry for the payment"); eq(sum(bank), 132500, "1,325 into the bank"); eq(sum(V.disc), 2000, "20 early payment discount");
    eq(sum(V.coop), 7500, "75 co-op"); eq(sum(V.short), 3000, "30 shortage claim");
    eq(pe.lines.filter(l => l.inv).map(l => [l.inv, l.c]), [[i1.inv.no, 100000], [i2.inv.no, 45000]], "each invoice credited by what was paid plus the discount");
    const open = openInvoices("ar", "pAmz"); ok(!open.some(o => o.no === i1.inv.no), "the first invoice is settled"); eq((open.find(o => o.no === i2.inv.no) || {}).open, 5000, "50 stays open on the second, to dispute");
    chanLoad("vendor", parseDelimited(rem), "remittance.csv"); eq(S.file.items[0].done, true, "the same payment isn't posted twice");
    chanLoad("vendor", parseDelimited(rem.replace(`P-1,${TODAY},${i2.inv.no}`, `P-2,${TODAY},INV-NOPE`)), "bad.csv"); ok(S.file.probs.some(p => /INV-NOPE/.test(p)), "an invoice not in the books is a problem");
    render(); ok(/Amazon PO 5ABC123/.test(mainText()), "the sales orders are listed");
    books.entries = books.entries.filter(e => !e.chan && e !== i1 && e !== i2); books.orders = orders().filter(o => !o.vc); delete books.chan; delete x.asin;
    books.parties = books.parties.filter(p => p.id !== "pAmz"); persist();
  });
  test("Ramp card transactions post from its export, categories mapped once, refunds reversed, nothing twice", () => {
    const loc = books.locations[0].id, dept = books.departments[1] || books.departments[0], ven = books.parties.find(p => p.kind === "vendor" && !p.inactive);
    const travel = acctEnsure("Travel (Ramp test)", "exp-op").id, soft = acctEnsure("Software (Ramp test)", "exp-op").id;
    Object.assign(rampSet(), {loc, dept:books.departments[0].id, cats:{}});
    show("integrations-home"); ok(/Ramp/.test(mainText()) && /Spend management/.test(mainText()), "Integrations lists Ramp");
    const csv = [`Merchant Name,Ramp Category,Merchant City,Merchant State,Merchant Country,Transaction Date,Amount,Original Currency Amount,Original Currency Code,Conversion Rate,User,Ramp Department,Ramp Location,Card Display Name`,
      `Delta Air Lines,Travel,Atlanta,GA,US,${addDays(TODAY, -3)},412.30,412.30,USD,1,Pat Lee,${dept.name},,Travel card`,
      `"${ven.name}",Software,,,US,${addDays(TODAY, -2)},45.00,45.00,USD,1,Pat Lee,,,Pat card`,
      `"${ven.name}",Software,,,US,${addDays(TODAY, -2)},45.00,45.00,USD,1,Pat Lee,,,Pat card`,
      `Delta Air Lines,Travel,Atlanta,GA,US,${addDays(TODAY, -1)},-100.00,-100.00,USD,1,Pat Lee,,,Travel card`,
      `Hotel du Nord,Travel,Paris,,FR,${addDays(TODAY, -1)},220.50,205.00,EUR,1.0756,Sam Roy,,Nowhere Place,Sam card`,
      `Ramp,Fees,,,US,${addDays(TODAY, -1)},0.00,,,,Sam Roy,,,Sam card`].join("\n");
    show("ramp"); const S = rampState(); S.file = {name:"ramp.csv", rows:parseDelimited(csv)}; render();
    let P = rampPlan(S.file.rows);
    eq(P.unmapped.sort(), ["software", "travel"], "both categories need an account"); ok(P.probs.length && /2 categories/.test(P.probs[0]), "listed as a problem");
    eq(P.dims.loc, ["Nowhere Place"], "an unknown Ramp location is listed to map");
    const n0 = books.entries.length; rampPost(); eq(books.entries.length, n0, "nothing posts while a category has no account"); ok(S.bad, "and says so");
    Object.assign(rampSet().cats, {travel, software:soft}); render(); ok(/Post 5 entries/.test(mainText()), "five to post, the zero row left out");
    rampPost(); ok(!S.bad, S.msg);
    const es = books.entries.filter(e => e.chan && e.chan.ch === "ramp"); eq(es.length, 5, "five journal entries, the two identical rows both kept");
    const card = rampSet().card, bal = a => es.reduce((t, e) => t + e.lines.filter(l => l.a === a).reduce((s, l) => s + l.d - l.c, 0), 0);
    eq(acctById(card).name, "Ramp card", "the Ramp card account was made"); eq(baseCat(acctById(card).cat), "liab-op", "as a current liability");
    eq(bal(card), -62280, "the card owes 412.30 + 45 + 45 - 100 + 220.50 = 622.80");
    eq(bal(travel), 53280, "travel 412.30 - 100 + 220.50"); eq(bal(soft), 9000, "software 2 × 45");
    const ref = es.find(e => /refund/.test(e.memo)); ok(ref && ref.lines.find(l => l.a === travel).c === 10000 && ref.lines.find(l => l.a === card).d === 10000, "the refund credits travel and debits the card");
    const dl = es.find(e => e.lines.some(l => l.d === 41230)); ok(dl.lines.every(l => l.dept === dept.id && l.loc === loc), "Ramp department matched by name, default location");
    const ht = es.find(e => /Hotel/.test(e.memo)); ok(/EUR 205\.00 at 1\.0756/.test(ht.lines[0].m), "the original currency goes in the line memo");
    ok(es.filter(e => e.lines.some(l => l.a === soft)).every(e => e.lines.find(l => l.a === soft).p === ven.id), "the merchant names the vendor of that name");
    ok(es.every(e => e.lines.every(l => l.loc && l.dept)), "every line has a location and department");
    S.file = {name:"ramp.csv", rows:parseDelimited(csv)}; P = rampPlan(S.file.rows);
    eq(P.items.filter(x => !x.done && !x.skip).length, 0, "the same file again posts nothing new"); eq(P.probs, [], "and has no problems");
    const more = csv + `\n"${ven.name}",Software,,,US,${addDays(TODAY, -2)},45.00,45.00,USD,1,Pat Lee,,,Pat card`;
    P = rampPlan(parseDelimited(more)); eq(P.items.filter(x => !x.done && !x.skip).length, 1, "a third identical row is new");
    if (lockDate()){ const old = csv.split("\n")[0] + `\nShop,Travel,,,US,${lockDate()},10.00,,,,Pat,,,c`; ok(rampPlan(parseDelimited(old)).probs.some(p => /closed period/.test(p)), "a closed period is refused"); }
    ok(/doesn’t look like a Ramp/.test(rampPlan(parseDelimited("a,b\n1,2")).probs[0]), "another file is refused");
    S.file = null; render(); ok(/Recently posted/.test(mainText()) && /Ramp: Hotel du Nord/.test(mainText()), "recently posted lists them");
  });
  test("Ramp reimbursements, Bill Pay and statement payments post from their exports", () => {
    const R = rampSet(), bank = bankAccounts()[0].id, ven = books.parties.find(p => p.kind === "vendor" && !p.inactive), S = rampState();
    const travel = acctEnsure("Travel (Ramp test)", "exp-op"), soft = acctEnsure("Software (Ramp test)", "exp-op");
    R.bank = bank;
    const rampEs = () => books.entries.filter(e => e.chan && e.chan.ch === "ramp"), bal = (a, es) => es.reduce((t, e) => t + e.lines.filter(l => l.a === a).reduce((s, l) => s + l.d - l.c, 0), 0);
    const post = (csv, name) => { S.file = {name, rows:parseDelimited(csv)}; const P = rampPlan(S.file.rows); rampPost(); return P; };
    // Reimbursements
    const rh = `Requester Name,Requester Email,Status,Has Receipt,Receipts Link,Submitted Date,Submitted Time,Transaction Date,Reviewed Date,Reviewed Time,Amount Paid By Business,Currency Paid By Business,Flags,Memo,Payment Cleared Date,Limit,Assignee,QuickBooks Category Code,QuickBooks Category ID,QuickBooks Category,QuickBooks Business ID,QuickBooks Business,QuickBooks Class ID,QuickBooks Class,QuickBooks Payment Term ID,QuickBooks Payment Term,Expense Group,Trip,Reviewer`;
    const reim = [rh,
      `Pat Lee,p@example.com,Approved,Yes,,${addDays(TODAY, -4)},10:00,${addDays(TODAY, -5)},,,80.00,USD,,Taxi to client,,,,${travel.code},,,,,,,,,,NYC trip,`,
      `Sam Roy,s@example.com,Paid,Yes,,${addDays(TODAY, -5)},11:30,${addDays(TODAY, -6)},,,25.50,USD,,Team tool,${addDays(TODAY, -2)},,,,,${soft.name},,,,,,,,,`,
      `Kim Wu,k@example.com,Rejected,No,,${addDays(TODAY, -5)},12:00,${addDays(TODAY, -6)},,,999.00,USD,,Nope,,,,,,Nothing,,,,,,,,,`,
      `Lee Ho,l@example.com,Pending approval,No,,${addDays(TODAY, -1)},09:00,${addDays(TODAY, -1)},,,40.00,USD,,Later,,,,,,Nothing,,,,,,,,,`].join("\n");
    let P = rampPlan(parseDelimited(reim)); eq(P.kind, "reim", "recognised as reimbursements"); eq(P.probs, [], "categories matched by account code and name");
    eq(P.items.filter(x => !x.skip).map(x => x.kind), ["reim", "reim", "reimpay"], "two expenses and one payment; rejected and waiting left out");
    let n0 = new Set(rampEs().map(e => e.id)); post(reim, "reimbursements.csv"); ok(!S.bad, S.msg); let es = rampEs().filter(e => !n0.has(e.id)); eq(es.length, 3, "three entries");
    const owed = rampSet().reim; eq(acctById(owed).name, "Employee reimbursements", "owed to employees");
    eq(bal(owed, es), -8000, "80.00 + 25.50 owed, 25.50 paid: 80.00 still owed"); eq(bal(bank, es), -2550, "the bank paid 25.50");
    eq(bal(travel.id, es), 8000, "taxi to travel by account code"); eq(bal(soft.id, es), 2550, "tool to software by account name");
    eq(rampPlan(parseDelimited(reim)).items.filter(x => !x.skip && !x.done).length, 0, "loading it again posts nothing");
    const cleared = reim.replace(`Taxi to client,,`, `Taxi to client,${addDays(TODAY, -1)},`);
    P = rampPlan(parseDelimited(cleared)); eq(P.items.filter(x => !x.skip && !x.done).map(x => x.kind), ["reimpay"], "once Ramp pays it, only the payment is new");
    // Bill Pay
    const bh = `Vendor,Status,Rejection reason,Released at,Releasers,Bill amount,Payment method,Payment account,Payment scheduled date,Payment ID,Due date,Invoice date,Invoice number,Has invoice,Purchase order number,Bill sync status,QuickBooks Category ID,QuickBooks Category Code,QuickBooks Category,QuickBooks Business ID,QuickBooks Business Code,QuickBooks Business,QuickBooks Class ID,QuickBooks Class Code,QuickBooks Class,QuickBooks Payment Term ID,QuickBooks Payment Term Code,QuickBooks Payment Term,Description`;
    const bills = [bh,
      `"${ven.name}",Paid,,,,300.00,ACH,Checking,${addDays(TODAY, -1)},PAYX1,${addDays(TODAY, 20)},${addDays(TODAY, -10)},RB-100,Yes,,,,${travel.code},,,,,,,,,,,Conference booth`,
      `"${ven.name}",Approved,,,,150.00,ACH,Checking,${addDays(TODAY, 5)},PAYX2,${addDays(TODAY, 25)},${addDays(TODAY, -3)},RB-101,Yes,PO-9,,,${travel.code},,,,,,,,,,,Hotel`,
      `No Such Vendor Ltd,Rejected,Duplicate,,,75.00,ACH,,,,,${addDays(TODAY, -3)},X1,No,,,,,,,,,,,,,,,`].join("\n");
    P = rampPlan(parseDelimited(bills)); eq(P.kind, "bill", "recognised as Bill Pay"); eq(P.probs, [], "no problems");
    eq(P.items.filter(x => !x.skip).map(x => x.kind), ["bill", "billpay", "bill"], "two bills, one paid");
    n0 = new Set(rampEs().map(e => e.id)); post(bills, "bill pay.csv"); ok(!S.bad, S.msg); es = rampEs().filter(e => !n0.has(e.id)); eq(es.length, 3, "two bills and a payment");
    const b1 = books.entries.find(e => sameDoc(e, "ap", "RB-100", ven.id)), b2 = books.entries.find(e => sameDoc(e, "ap", "RB-101", ven.id));
    ok(b1 && b2, "both are bills for the vendor"); eq(b2.inv.due, addDays(TODAY, 25), "with Ramp's due date"); eq(b2.po, "PO-9", "and PO number");
    const open = openInvoices("ap", ven.id); ok(!open.some(o => o.no === "RB-100"), "the paid bill is settled"); eq((open.find(o => o.no === "RB-101") || {}).open, 15000, "the other is open for 150.00");
    eq(bal(bank, es), -30000, "the bank paid 300.00");
    eq(rampPlan(parseDelimited(bills)).items.filter(x => !x.skip && !x.done).length, 0, "loading it again posts nothing");
    ok(rampPlan(parseDelimited(bills.replace("Rejected,Duplicate", "Approved,"))).probs.some(p => /no vendor named “No Such Vendor Ltd”/.test(p)), "an unknown vendor is refused, never added");
    const paid2 = bills.replace(`"${ven.name}",Approved`, `"${ven.name}",Paid`);
    P = rampPlan(parseDelimited(paid2)); eq(P.items.filter(x => !x.skip && !x.done).map(x => [x.kind, x.amt]), [["billpay", 15000]], "paying the open bill later posts only the payment");
    // Statement payments
    const sh = `Type,From,To,Amount,Date,Status,Originator ID,Remark,Initiated By,Requested By,Recipient,ACH Company ID,ACH Trace Number,Standard Entry Class,Addenda,IMAD Number,Check Number,Source Account,Transfer ID`;
    const stmt = [sh, `Statement payment,Checking,Ramp,500.00,${addDays(TODAY, -1)},Completed,,Nov statement,,,,,,,,,,Checking,TR-1`,
      `Bill payment,Checking,${ven.name},300.00,${addDays(TODAY, -1)},Completed,,,,,,,,,,,,Checking,TR-2`,
      `Statement payment,Checking,Ramp,500.00,${addDays(TODAY, -3)},Failed,,,,,,,,,,,,Checking,TR-3`,
      `Statement payment,Checking,Ramp,200.00,${addDays(TODAY, 1)},Processing,,,,,,,,,,,,Checking,TR-4`].join("\n");
    P = rampPlan(parseDelimited(stmt)); eq(P.kind, "stmt", "recognised as statement payments"); eq(P.types.map(t => t[1]).sort(), ["Bill payment", "Statement payment"], "types listed to map");
    eq(P.items.filter(x => !x.skip).length, 1, "only the completed statement payment; bill payments, failed and processing left out");
    n0 = new Set(rampEs().map(e => e.id)); post(stmt, "statement payments.csv"); ok(!S.bad, S.msg); es = rampEs().filter(e => !n0.has(e.id)); eq(es.length, 1, "one entry");
    eq(bal(rampSet().card, es), 50000, "the Ramp card is paid down 500.00"); eq(bal(bank, es), -50000, "from the bank");
    R.types = {[keyOf("Bill payment")]:"card"}; eq(rampPlan(parseDelimited(stmt)).items.filter(x => !x.skip && !x.done).length, 1, "a type mapped to card statement payment is taken");
    R.types = {};
    show("ramp"); S.file = null; render(); ok(/Ramp Bill Pay/.test(mainText()) && /statement payment/.test(mainText()), "recently posted lists them");
  });
  test("shipments record what goes out with a packing slip, invoices follow them, and drop-ship lines are bought for the customer", () => {
    const p = partyById(state.inv.pid), loc = state.item.loc, v = vendor(), S = ordState(); S.tab = "so";
    billFor(mug().code, 5, 5);
    S.form = ordNew("so", p.id); S.form.loc = loc; S.form.lines = [{t:mug().code, a:"", desc:"", q:"3", p:"20"}, {t:mug().code, a:"", desc:"Gift box mug", q:"2", p:"25"}];
    ordSave(); eq(S.msg, "", "the sales order saved"); const o = orders().filter(x => x.kind === "so").pop(), [l1, l2] = o.lines;
    show("orders"); render(); ok(fulCanShip(o) && fulCanDs(o), "Ship and Drop ship are offered");
    const committed0 = soCommitted().get(mug().id) || 0;
    // Drop ship the second line
    fulDsOpen(o.id); const F = fulState(); eq(F.ds.rows.length, 2, "both lines can be drop-shipped"); F.ds.rows[0].on = false; F.ds.rows[1].p = "7.00"; F.ds.v = v.id;
    render(); ok(/Drop ship from/.test(mainText()), "the drop-ship form draws"); fulDsSave(); ok(!F.bad, F.msg);
    const po = orders().find(x => x.kind === "po" && x.ds === o.id); ok(po && l2.ds === po.id, "a purchase order linked to the line");
    eq(po.lines.map(l => [l.item, l.q, l.p, l.dsl]), [[mug().id, 2, 700, soKey(o, l2)]], "for 2 at 7.00, naming the sales order line");
    eq(soCommitted().get(mug().id) || 0, committed0 - 2, "the drop-ship line isn't committed stock");
    eq(fulRows(o).map(r => r.l.id), [l1.id], "only the first line ships from stock");
    // Ship 2 of 3
    fulOpen(o.id); eq(F.form.rows.length, 1, "one line to ship"); F.form.rows[0].q = "9"; fulSave(); ok(F.bad && /left to ship/.test(F.msg), "can't ship more than ordered: " + F.msg);
    F.form.rows[0].q = "2"; F.form.carrier = "UPS"; F.form.track = "1Z999"; fulSave(); ok(!F.bad, F.msg);
    const s = ships().find(x => x.so === o.id); eq(s.lines, [{l:l1.id, q:2}], "the shipment"); ok(/SHP-\d+/.test(s.no), "numbered");
    eq(fulOut(loc).get(mug().id), 2, "2 out and not invoiced"); ok(/Shipped 2 of 3/.test(soStatusHtml(o)), "status shows it");
    ok(fulToInvoice().includes(o), "Home will say it's waiting to be invoiced");
    const slip = fulSlipHtml(s); ok(/Packing slip/.test(slip) && slip.includes(esc(p.name)) && /UPS, 1Z999/.test(slip) && !/<script/i.test(slip), "the packing slip");
    // Invoice: the shipped 2, not the drop-ship line until it's billed
    ordConvert(o.id); let D = ui.doc; eq(D.lines.filter(r => r.sol).map(r => [r.sol, r.q]), [[soKey(o, l1), "2"]], "the invoice takes what's shipped");
    ok(/not billed yet/.test(ui.docDone) && /not shipped yet/.test(ui.docDone), "and says what's still to come: " + ui.docDone);
    eq(docCheck(D).msg, "", "the invoice form's message"); docSave(); ui.doc = null;
    ok(!fulOut(loc).get(mug().id), "nothing out once invoiced");
    // Bill the drop-ship order, then invoice it
    ordConvert(po.id); D = ui.doc; D.no = "DS-TEST-1"; eq(docCheck(D).msg, "", "the drop-ship bill's message"); docSave(); ui.doc = null;
    ordConvert(o.id); D = ui.doc; eq(D.lines.filter(r => r.sol).map(r => [r.sol, r.q]), [[soKey(o, l2), "2"]], "the billed drop-ship line is ready to invoice");
    eq(docCheck(D).msg, "", "second invoice"); docSave(); ui.doc = null;
    eq(soProgress(o).rows.map(r => r.left), [1, 0], "1 mug left to ship, the drop ship done");
    S.done = ""; show("orders"); S.tab = "so"; render(); ok(/Shipments/.test(mainText()), "shipments are listed");
  });
  test("price levels, quantity breaks and promotions set the price filled in on orders and invoices", () => {
    const x = mug(), keep = {w:x.wholesale, m:x.price}, p = partyById(state.inv.pid);
    x.wholesale = 1000; x.price = 2000;
    books.priceLevels = [{id:"plA", name:"Distributor", base:"wholesale", pct:10}, {id:"plB", name:"Boutique", base:"msrp", pct:30}];
    eq(itemSellPrice(x, p.id, 1), 1000, "no level: the wholesale price");
    p.pl = "plA"; eq(itemSellPrice(x, p.id, 1), 900, "10% off wholesale 10.00 = 9.00");
    p.pl = "plB"; eq(itemSellPrice(x, p.id, 1), 1400, "30% off MSRP 20.00 = 14.00");
    p.pl = "plA"; x.prices = {plA:850}; eq(itemSellPrice(x, p.id, 1), 850, "the item's own price for the level wins"); x.prices = {};
    x.qb = prQbParse("12:5, 48:10"); eq(x.qb, [{min:12, pct:5}, {min:48, pct:10}], "quantity breaks read");
    eq(prQbParse("lots"), null, "a bad break is refused");
    eq(itemSellPrice(x, p.id, 11), 900, "below the first break"); eq(itemSellPrice(x, p.id, 12), 855, "9.00 less 5% = 8.55"); eq(itemSellPrice(x, p.id, 50), 810, "9.00 less 10% = 8.10");
    books.promos = [{id:"pm1", name:"Holiday", pct:10, from:TODAY, to:addDays(TODAY, 5), cat:x.cat, items:[], ch:""},
      {id:"pm2", name:"Retail only", pct:50, from:TODAY, to:addDays(TODAY, 5), cat:"", items:[], ch:"rt"},
      {id:"pm3", name:"Last month", pct:40, from:addDays(TODAY, -40), to:addDays(TODAY, -10), cat:"", items:[], ch:""}];
    eq(itemSellPrice(x, p.id, 12), 770, "8.55 less the 10% promotion = 7.695, rounded to 7.70; the retail and past ones don't apply");
    eq(itemSellPrice(x, p.id, 12, addDays(TODAY, 9)), 855, "after the promotion ends");
    const S = ordState(); S.tab = "so"; S.form = ordNew("so", p.id); S.form.lines = [{t:x.code, a:"", desc:"", q:"", p:""}];
    ordPickItem(0); eq(parseAmt(S.form.lines[0].p), 810, "picking the item fills 9.00 less the promotion = 8.10");
    S.form.lines[0].q = "12"; ok(ordRepriced(0), "a new quantity reprices"); eq(parseAmt(S.form.lines[0].p), 770, "to 7.70 at 12");
    S.form.lines[0].p = "9.99"; S.form.lines[0].q = "50"; ok(!ordRepriced(0), "a price typed by hand isn't changed"); eq(S.form.lines[0].p, "9.99", "kept");
    S.form = null;
    show("pricing"); render(); ok(/Distributor/.test(mainText()) && new RegExp(p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(mainText()), "the levels page lists the level and its customer");
    prState().tab = "list"; render(); ok(/Quantity breaks/.test(mainText()), "the price list draws");
    prState().tab = "promos"; render(); ok(/Holiday/.test(mainText()) && /Running/.test(mainText()), "promotions are listed");
    delete p.pl; delete x.qb; delete x.prices; books.priceLevels = []; books.promos = []; x.wholesale = keep.w; x.price = keep.m; prState().tab = "levels"; persist();
  });
  test("Stripe payments pay the invoices they name or match, less fees, and payouts move to the bank", () => {
    const pid = state.inv.pid, cu = partyById(pid), loc = state.item.loc, dept = books.departments[0].id, bank = bankAccounts()[0].id, inc = postable().find(a => baseCat(a.cat) === "income-rev" && !a.sub);
    const D = newDoc("ar", pid); D.no = "STR-1"; D.loc = loc; D.dept = dept; D.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"Consulting", q:"1", p:"200", tax:"none"}];
    eq(docCheck(D).msg, "", "the invoice"); ui.doc = D; docSave(); ui.doc = null;
    const em = cu.email || "buyer@example.com"; cu.email = em;
    Object.assign(chanSet("stripe"), {p:pid, bank, loc, dept});
    const csv = [`id,Description,Created date (UTC),Amount,Amount Refunded,Currency,Fee,Status,Customer Email,Captured,client_reference_id (metadata)`,
      `ch_1,Card payment,${TODAY} 10:00:00,120.00,0.00,usd,3.78,Paid,someone@example.com,true,STR-1`,
      `ch_2,,${TODAY} 11:00:00,80.00,0.00,usd,2.62,Paid,${em},true,`,
      `ch_3,Coffee subscription,${TODAY} 12:00:00,15.00,5.00,usd,0.74,Paid,nobody@example.com,true,`,
      `ch_4,,${TODAY} 13:00:00,50.00,0.00,usd,0.00,Failed,${em},false,`].join("\n");
    let P = chanPlan("stripe", parseDelimited(csv)); eq(P.kind, "payments", "a payments export"); eq(P.probs, [], "no problems");
    eq(P.items.map(x => [x.kind, x.inv || "", x.skip ? "skip" : ""]), [["spay", "STR-1", ""], ["spay", "STR-1", ""], ["spay", "", ""], ["sref", "", ""], ["spay", "", "skip"]], "matched by the metadata number, then by email and amount; the failed one left out");
    const ids0 = new Set(books.entries.map(e => e.id)); chanLoad("stripe", parseDelimited(csv), "unified_payments.csv"); chanPost(); const S = chanState(); ok(!S.bad, S.msg);
    let es = books.entries.filter(e => !ids0.has(e.id)); eq(es.length, 4, "three payments and a refund");
    const bal = (a, list) => list.reduce((t, e) => t + e.lines.filter(l => l.a === a).reduce((s, l) => s + l.d - l.c, 0), 0), clr = chanSet("stripe").clr;
    eq(bal(clr, es), 20286, "Stripe balance 116.22 + 77.38 + 14.26 - 5.00 = 202.86"); eq(bal(chanSet("stripe").fee, es), 714, "fees 3.78 + 2.62 + 0.74");
    eq(bal(chanSet("stripe").oth, es), -1000, "15.00 not matched, 5.00 refunded: 10.00 Stripe sales");
    ok(!openInvoices("ar", pid).some(o => o.no === "STR-1"), "invoice STR-1 is paid");
    eq(chanPlan("stripe", parseDelimited(csv)).items.filter(x => !x.skip && !x.done).length, 0, "loading it again posts nothing");
    const D2 = newDoc("ar", pid); D2.no = "STR-2"; D2.loc = loc; D2.dept = dept; D2.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"More", q:"1", p:"40", tax:"none"}]; ui.doc = D2; docSave(); ui.doc = null;
    ok(chanPlan("stripe", parseDelimited(csv.split("\n")[0] + `\nch_9,Invoice STR-2,${TODAY},45.00,0,usd,1,Paid,x@example.com,true,`)).probs.some(p => /more than invoice STR-2 has open/.test(p)), "paying more than is open is refused");
    const pay = [`id,Amount,Currency,Arrival Date (UTC),Status,Description`, `po_1,150.00,usd,${TODAY},paid,STRIPE PAYOUT`, `po_2,52.86,usd,${addDays(TODAY, 2)},pending,STRIPE PAYOUT`].join("\n");
    P = chanPlan("stripe", parseDelimited(pay)); eq(P.kind, "payouts", "a payouts export"); eq(P.items.filter(x => !x.skip).length, 1, "the pending payout left out");
    const ids1 = new Set(books.entries.map(e => e.id)); chanLoad("stripe", parseDelimited(pay), "payouts.csv"); chanPost(); ok(!S.bad, S.msg);
    es = books.entries.filter(e => !ids1.has(e.id)); eq(bal(bank, es), 15000, "150.00 to the bank"); eq(bal(clr, es), -15000, "out of the Stripe balance");
    show("sales-channels"); S.tab = "stripe"; render(); ok(/Stripe/.test(mainText()) && /client_reference_id/.test(mainText()), "the Stripe tab draws");
    S.tab = "shopify";
  });
  test("purchase requisitions are approved or rejected, then made into purchase orders by vendor", () => {
    const S = rqState(), v = vendor(), exp = postable().find(a => baseCat(a.cat) === "exp-op" && !a.sub), loc = state.item.loc;
    const make = (lines, vid) => { S.form = rqNew(); S.form.loc = loc; S.form.v = vid || ""; S.form.memo = "For the fair"; S.form.lines = lines; rqSave(); ok(!S.bad, S.msg); return reqs()[reqs().length - 1]; };
    S.form = rqNew(); rqSave(); ok(S.bad && /at least one line/.test(S.msg), "an empty requisition is refused");
    S.form = rqNew(); S.form.lines = [{t:"", a:"", desc:"Chairs", q:"2", p:""}]; rqSave(); ok(S.bad && /account/.test(S.msg), "a line needs an item or an account");
    const r1 = make([{t:mug().code, a:"", desc:"", q:"10", p:"5"}], v.id), r2 = make([{t:"", a:exp.id, desc:"Booth rental", q:"1", p:"250"}], v.id), r3 = make([{t:"", a:exp.id, desc:"Snacks", q:"3", p:"10"}]);
    eq([r1.st, r1.no.startsWith("REQ-"), rqTotal(r1), rqTotal(r2)], ["sub", true, 5000, 25000], "sent for approval with their estimates");
    show("home"); ok(/requisitions are waiting for approval/.test(mainText()), "Home says they're waiting");
    roleSet("bk"); rqApprove(r1.id); ok(S.bad && r1.st === "sub", "a bookkeeper can't approve"); roleSet("owner");
    rqApprove(r1.id); rqApprove(r2.id); rqApprove(r3.id); eq([r1.st, r2.st, r3.st], ["apd", "apd", "apd"], "approved");
    S.rej = {id:r3.id, why:""}; r3.st = "sub"; rqReject(); ok(S.bad, "rejecting needs a reason"); S.rej.why = "Bring your own"; rqReject(); eq([r3.st, r3.why], ["rej", "Bring your own"], "rejected with the reason");
    const n0 = orders().length; rqMakePos(); ok(!S.bad, S.msg);
    eq(orders().length, n0 + 1, "one purchase order for the vendor"); const o = orders()[orders().length - 1];
    eq([o.kind, o.party, o.loc, o.reqs.length], ["po", v.id, loc, 2], "for both requisitions");
    eq(o.lines.map(l => [l.item || l.a, l.q, l.p]), [[mug().id, 10, 500], [exp.id, 1, 25000]], "with their lines and estimated costs");
    eq([r1.st, r1.po, r2.st], ["po", o.id, "po"], "the requisitions are marked ordered");
    show("requisitions"); S.show = "all"; render(); ok(/REQ-/.test(mainText()) && /Rejected/.test(mainText()) && new RegExp("On " + o.no).test(mainText()), "the list shows each status");
    books.orders = orders().filter(x => x !== o); S.show = "open"; persist();
  });
  test("vendor portal pages list open purchase orders, what's owed and payments, with no scripts", () => {
    const v = vendor(), S = ordState(); S.tab = "po"; S.form = ordNew("po", v.id); S.form.loc = state.item.loc; S.form.lines = [{t:mug().code, a:"", desc:"", q:"6", p:"4"}]; ordSave(); eq(S.msg, "", "a purchase order");
    const o = orders().filter(x => x.kind === "po").pop(); vpSet().email = "bills@example.com"; vpSet().note = "Put our PO number on invoices";
    const D = vpData(v.id); ok(D.pos.some(x => x.o.id === o.id && x.rows[0].left === 6), "the open order with 6 still to deliver");
    const ap = ageItems(subTxns("ap", "9999-12-31")[v.id] || [], v.terms, TODAY).items.filter(x => x.no && x.open > 0).reduce((t, x) => t + x.open, 0); eq(D.owed, ap, "owed matches the payables aging");
    const h = vpHtml(v.id); ok(h.includes(esc(o.no)) && /Still to deliver/.test(h) && /Put our PO number/.test(h), "the page shows the order and the note");
    ok(h.includes("mailto:bills%40example.com?subject=") && h.includes(encodeURIComponent(o.no)), "with a link to send the invoice for that order");
    ok(!/<script/i.test(h), "no scripts"); ok(/Payments, last 12 months/.test(h), "payments section");
    show("vendor-portal"); render(); ok(new RegExp(v.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).test(mainText()), "the vendor is listed");
    books.orders = orders().filter(x => x !== o); persist();
  });
  test("revenue contracts share an invoice's price by standalone selling price and recognise part of it over time", () => {
    const pid = state.inv.pid, loc = state.item.loc, dept = books.departments[0].id, i1 = acctEnsure("Equipment sales (test)", "income-rev"), i2 = acctEnsure("Support income (test)", "income-rev");
    const D = newDoc("ar", pid); D.no = "RC-TEST-1"; D.loc = loc; D.dept = dept;
    D.lines = [{...blankDocLine({loc, dept}), a:i1.id, desc:"Equipment", q:"1", p:"900", tax:"none"}, {...blankDocLine({loc, dept}), a:i2.id, desc:"Support, one year", q:"1", p:"100", tax:"none"}];
    eq(docCheck(D).msg, "", "the invoice"); ui.doc = D; docSave(); ui.doc = null;
    const e = books.entries.find(x => sameDoc(x, "ar", "RC-TEST-1")); ok(rvcCandidates().includes(e), "the invoice can be set up");
    const S = rvcState(); show("rev-contracts"); X.act["rvc-new"]({dataset:{id:e.id}}); eq(S.form.rows.length, 2, "two obligations");
    S.form.rows[0].ssp = "800"; S.form.rows[1].ssp = "400"; S.form.rows[1].kind = "over"; S.form.rows[1].n = "12";
    const A = rvcAlloc(e, S.form.rows); eq(A.rows.map(r => r.alloc), [66667, 33333], "1,000.00 × 800/1,200 = 666.67, and the rest 333.33");
    render(); ok(/666\.67/.test(mainText()), "the form shows the allocation");
    const n0 = amzList().length; rvcSave(); ok(!S.bad, S.msg);
    const c = revContracts()[revContracts().length - 1], je = books.entries.find(x => x.id === c.je);
    const bal = a => je.lines.filter(l => l.a === a).reduce((t, l) => t + l.c - l.d, 0);
    eq(bal(i1.id), -23333, "equipment revenue down from 900.00 to 666.67"); eq(bal(i2.id), -10000, "support's 100.00 billed taken out"); eq(bal(amzBsAcct("rev").id), 33333, "333.33 into deferred revenue");
    const s = amzList()[amzList().length - 1]; eq(amzList().length, n0 + 1, "one schedule"); eq([s.kind, s.amt, s.n, s.pl, s.src], ["rev", 33333, 12, i2.id, e.id], "recognising 333.33 of support over 12 periods");
    ok(!rvcCandidates().includes(e), "no longer offered"); render(); ok(/RC-\d{4}/.test(mainText()), "the contract is listed");
    rvcDelete(c.id); ok(!S.bad, S.msg); ok(!books.entries.some(x => x.id === c.je) && !amzList().includes(s), "deleting it takes out the entry and the schedule");
  });
  test("budget scenarios set budgets side by side with actuals and a reforecast, and copy one as a new scenario", () => {
    const fy = fiscalYearOf(TODAY), loc = books.locations[0].id, dept = books.departments[0].id;
    const rev = postable().find(a => CATS[a.cat].pl === "rev"), ox = postable().find(a => CATS[a.cat].pl === "opex");
    const base = {id:"bsT", name:"Plan (test)", fy:fy.start, lines:[{a:rev.id, loc, dept, m:Array(12).fill(100000)}, {a:ox.id, loc, dept, m:Array(12).fill(40000)}]};
    budgets().push(base); persist();
    const S = bsState(); S.fy = fy.start; const D = bsData(fy.start), k = bsEnded(fy), n = fy.months.length;
    const act = bsActual(fy, k), col = D.cols.find(c => c.b.id === "bsT");
    eq(col.full[rev.id], 100000 * n, "full-year revenue budget"); eq(col.ref[rev.id], (act[rev.id] || 0) + 100000 * (n - k), "reforecast = actual so far + budget for the periods left");
    eq(D.ni(col.full), (100000 - 40000) * n, "budgeted net income: revenue less operating expenses");
    show("budget-scenarios"); render(); ok(/Plan \(test\)/.test(mainText()) && /Reforecast/.test(mainText()) && /Net income/.test(mainText()), "the page draws the scenario");
    X.act["bs-new"](); S.form.src = "bsT"; S.form.name = "Plan (test)"; bsCopy(); ok(S.bad, "a name already used is refused");
    S.form.name = "Best case (test)"; S.form.inc = "10"; S.form.cost = "-5"; bsCopy(); ok(!S.bad, S.msg);
    const nb = budgets().find(b => b.name === "Best case (test)"); ok(nb && nb.fy === fy.start, "a new budget for the year");
    eq(nb.lines.map(l => l.m[0]), [110000, 38000], "1,000.00 + 10% = 1,100.00 revenue, 400.00 - 5% = 380.00 costs");
    render(); ok(/Best case \(test\)/.test(mainText()), "shown beside the first");
    books.budgets = budgets().filter(b => b !== base && b !== nb); persist();
  });
  test("a ZIP code rate table fills in each customer's sales tax from their address", () => {
    const base = books.parties.find(p => p.kind === "customer" && !p.inactive && !partyGaps(p).length), loc = state.item.loc, dept = books.departments[0].id;
    const inc = postable().find(a => baseCat(a.cat) === "income-rev" && !a.sub);
    books.parties.push({...JSON.parse(JSON.stringify(base)), id:"pZip", name:"Beverly Shop (test)", bill:{street:"1 Rodeo Dr", city:"Beverly Hills", state:"CA", zip:"90210", country:"US"}}); const c = partyById("pZip"); delete c.ship; delete c.taxRate; delete c.taxExempt; delete c.cur; delete c.limit;
    const csv = [`State,ZipCode,TaxRegionName,EstimatedCombinedRate,StateRate,EstimatedCountyRate,EstimatedCityRate,EstimatedSpecialRate,RiskLevel`,
      `CA,90210,BEVERLY HILLS,0.095,0.06,0.0025,0.0075,0.025,1`, `NY,10001,NEW YORK CITY,0.08875,0.04,0,0.045,0.00375,1`].join("\n");
    const P = tzParse(parseDelimited(csv)); eq(P.probs, [], "the table reads"); eq(P.rows["90210"].parts.map(p => p.rate), [6, 0.25, 0.75, 2.5], "decimals become percentages: 6 + 0.25 + 0.75 + 2.5 = 9.5");
    eq(tzParse(parseDelimited("Zip,Rate\n30301,8.9")).rows["30301"].parts[0].rate, 8.9, "a file in percentages stays as it is");
    tzLoad(parseDelimited(csv), "TAXRATES_ZIP5_CA.csv"); ok(!tzState().bad, tzState().msg);
    const D = newDoc("ar", "pZip"); D.no = "ZIP-1"; D.loc = loc; D.dept = dept; D.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"Service", q:"1", p:"100"}]; delete D.lines[0].tax;
    eq(defaultTax(D, D.lines[0]), "zip-90210", "the customer's ZIP code picks the rate"); eq(rateTotal(rateById("zip-90210")), 9.5, "9.5% in all");
    eq(docCheck(D).msg, "", "the invoice"); ui.doc = D; docSave(); ui.doc = null;
    const e = books.entries.find(x => sameDoc(x, "ar", "ZIP-1")); eq(e.lines.filter(l => l.tx).reduce((t, l) => t + l.c - l.d, 0), 950, "9.50 tax on 100.00, in four parts"); eq(e.lines.filter(l => l.tx).length, 4, "one line per part");
    c.taxExempt = true; eq(defaultTax(D, D.lines[0]), "none", "an exempt customer pays none"); delete c.taxExempt;
    const own = taxRates().find(r => !r.zip); if (own){ c.taxRate = own.id; eq(defaultTax(D, D.lines[0]), own.id, "the customer's own rate comes first"); delete c.taxRate; }
    tzLoad(parseDelimited(csv.replace("0.095,0.06,0.0025,0.0075,0.025", "0.1,0.06,0.0025,0.0075,0.03")), "update.csv"); eq(rateTotal(rateById("zip-90210")), 10, "a new table updates the rate in use");
    show("tax-zip"); render(); ok(/2 ZIP codes loaded/.test(mainText()), "the page says what's loaded");
    c.inactive = true; books.taxZip = {rows:{}, file:"", at:""}; persist();
  });
  test("each person picks their own dashboard figures on Home", () => {
    localStorage.removeItem(dashKey()); show("home"); render(); ok(/Add figures to my dashboard/.test(mainText()), "an empty dashboard offers to add figures");
    X.act["dash-edit"](); ok(/Tick the figures/.test(mainText()), "the picker opens");
    for (const [k, t] of Object.entries(DASH_TILES)){ let r = null; try { r = t.calc(); } catch(e){ ok(false, `${k} throws: ${e.message}`); } ok(r && r.v, `${k} works out a figure`); }
    dashPut(["inv", "so", "gm"]); X.act["dash-done"](); const txt = mainText();
    ok(/My dashboard/.test(txt) && /Inventory value/.test(txt) && /Open sales orders/.test(txt) && /Gross margin, this period/.test(txt), "the chosen tiles show");
    let v = 0; for (const s of stockSums().values()) v += s.v; ok(txt.includes(cur(Math.round(v))), "inventory value matches stock on hand");
    const fy = fiscalYearOf(TODAY), p = dashPl(fy.start, TODAY); eq(p.ni, p.rev - p.cogs - p.opex + p.oinc - p.oexp, "net income adds up");
    roleSet("bk"); eq(dashGet(), null, "a bookkeeper on this browser has a dashboard of their own"); roleSet("owner");
    eq(dashGet(), ["inv", "so", "gm"], "the owner's choice is kept"); localStorage.removeItem(dashKey()); render();
  });
  test("benefits come off pay runs, time off is earned and booked, and the 941 adds up", () => {
    const emp = {id:"eHR", name:"Hana Benefit", pay:"salary", rate:5200000, freq:"biweekly", fed:"10", st:"5", loc:state.item.loc, dept:dept0(), title:"Analyst", top:true};
    employees().push(emp); persist();
    books.benefits = [{id:"ben1", name:"Health", emp:10000, er:30000, pre:true, emps:["eHR"]}];
    const c = payCalc(emp, {}, TODAY);
    eq([c.gross, c.fed, c.st, c.ss, c.med, c.ded, c.erBen], [200000, 19000, 9500, 12400, 2900, 10000, 30000], "2,000.00 gross; withholding on 1,900.00 after the pre-tax 100.00; employer pays 300.00");
    eq(c.net, 200000 - 12400 - 2900 - 19000 - 9500 - 10000, "net pay 1,462.00");
    books.ptoPol = [{id:"ptoV", name:"Vacation", per:4, max:10, emps:["eHR"], since:"2000-01-01"}];
    const P = payState(); P.run = payNewRun(); if (!P.run.bank) P.run.bank = bankAccounts()[0].id;
    for (const id of Object.keys(P.run.rows)) P.run.rows[id].on = id === "eHR";
    const n0 = books.entries.length; payPost(); eq(books.entries.length, n0 + 1, "the pay run posted" + (P.run && P.run.msg ? ": " + P.run.msg : ""));
    const e = books.entries.filter(x => x.pr && x.pr.emps.some(r => r.id === "eHR")).pop(), bal = a => e.lines.filter(l => l.a === a).reduce((t, l) => t + l.d - l.c, 0);
    eq(bal(benExpAcct().id), 30000, "300.00 employer share to Employee benefits"); eq(e.lines.reduce((t, l) => t + l.d - l.c, 0), 0, "the pay run balances");
    eq(ptoBal("eHR", ptoPol()[0]).bal, 4, "4 hours of vacation earned in one pay run");
    const H = hrState(); H.req = {emp:"eHR", pol:"ptoV", from:TODAY, to:TODAY, hours:"6", note:""}; hrReqSave(); ok(H.bad && /has 4 hours/.test(H.msg), "can't book more than is held");
    H.req.hours = "3"; hrReqSave(); ok(!H.bad, H.msg); eq(ptoBal("eHR", ptoPol()[0]).bal, 1, "4 earned less 3 booked");
    (books.ptoOpen ||= {})["eHR|ptoV"] = 20; eq(ptoBal("eHR", ptoPol()[0]).bal, 10, "capped at the 10-hour limit");
    const q = Math.floor((+TODAY.slice(5, 7) - 1) / 3) + 1, Q = hrQuarter(+TODAY.slice(0, 4), q);
    eq(Q.l5e, Q.ssT + Q.medT + Q.addT, "line 5e adds up"); eq(Q.l10, Q.fed + Q.l5e + Q.l7, "line 10 adds up");
    ok(Q.wages >= 200000 && Q.fed >= 19000, "the quarter includes the pay run");
    show("hr"); render(); ok(/Vacation/.test(mainText()), "time off tab"); H.tab = "ben"; render(); ok(/Health/.test(mainText()), "benefits tab"); H.tab = "tax"; render(); ok(/Form 941/.test(mainText()) && /Form 940/.test(mainText()), "tax summaries tab");
    H.tab = "pto"; books.benefits = []; books.ptoPol = []; books.ptoReq = []; delete books.ptoOpen; emp.inactive = true; persist();
  });
  /* ---------- Serial numbers, cost methods, bins, language ---------- */
  const invFor = (kind, code, q, p, date, extra = {}, loc) => {
    const pid = state.inv.pid, D = newDoc(kind, pid); D.date = date || TODAY; D.loc = loc || state.item.loc;
    D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:code, q:String(q), p:String(p), ...extra}];
    const chk = docCheck(D); if (chk.msg) return {msg:chk.msg};
    ui.doc = D; docSave(); ui.doc = null;
    return {e:books.entries.find(x => docOf(x) && docOf(x).no === D.no && (kind === "cn" ? x.cn : kind === "sr" ? x.sr : x.inv))};
  };
  test("serial numbers: bills bring them in, sales take ones in stock, transfers and returns move them", () => {
    const Df = invDefaults(), x = {id:"i" + uid(), code:"TEST-SN", name:"Serial lamp", cat:"Test goods", coll:"Test line", desc:"Lamp with serial numbers", lic:"non", wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs, serial:true};
    items().push(x); persist(); state.sn = x;
    ok(/serial numbers/i.test(billFor(x.code, 2, 5, addDays(TODAY, -3)).msg || ""), "a bill with no serial numbers was accepted");
    ok(/entered twice/.test(billFor(x.code, 2, 5, addDays(TODAY, -3), {sn:"S1, S1"}).msg || ""), "a serial number entered twice was accepted");
    ok(/whole number/.test(billFor(x.code, 1.5, 5, addDays(TODAY, -3), {sn:"S1"}).msg || ""), "a part quantity was accepted");
    ok(billFor(x.code, 2, 5, addDays(TODAY, -3), {sn:"S1, S2"}).e, "bill for S1 and S2");
    ok(billFor(x.code, 1, 5, addDays(TODAY, -2), {sn:"S3"}).e, "bill for S3");
    ok(/already in stock/.test(billFor(x.code, 1, 5, addDays(TODAY, -1), {sn:"S2"}).msg || ""), "a serial number already in stock came in again");
    ok(/isn’t in stock/.test(invFor("ar", x.code, 1, 20, addDays(TODAY, -1), {sn:"S9"}).msg || ""), "a sale of an unknown serial number was accepted");
    ok(/isn’t in stock/.test(invFor("ar", x.code, 1, 20, addDays(TODAY, -3), {sn:"S3"}).msg || ""), "a sale dated before the serial number came in was accepted");
    const s = invFor("ar", x.code, 1, 20, addDays(TODAY, -1), {sn:"S2"}); ok(s.e, "sale of S2: " + s.msg);
    const r2 = snData().get(x.id).get("S2"); eq([r2.st, r2.hist.length, r2.hist[1].party.id], ["sold", 2, state.inv.pid], "S2 is sold to the customer");
    ok(docViewData(s.e.id).lines.some(l => /Serial number S2/.test(l.desc)), "the invoice shows the serial number");
    eq(docFromEntry(s.e).lines[0].sn, "S2", "editing the invoice keeps the serial number");
    ok(/is already in stock|isn’t in stock/.test(invFor("ar", x.code, 1, 20, TODAY, {sn:"S2"}).msg || ""), "S2 was sold twice");
    const to = other(), m = postMove("transfer", {date:TODAY, loc:state.item.loc, to:to.id, dept:dept0(), rows:[{t:x.code, q:"1", c:""}]}); ok(!m.err, m.err); persist();
    eq([snData().get(x.id).get("S1").loc, snData().get(x.id).get("S3").loc], [to.id, state.item.loc], "the transfer took the oldest, S1, to the other location");
    ok(/is at/.test(invFor("ar", x.code, 1, 20, TODAY, {sn:"S1"}).msg || ""), "a sale at the wrong location was accepted");
    ok(/in stock, so it can’t/.test(invFor("cn", x.code, 1, 20, TODAY, {sn:"S3"}).msg || ""), "a return of a serial number in stock was accepted");
    const c = invFor("cn", x.code, 1, 20, TODAY, {sn:"S2"}); ok(c.e, "return of S2: " + c.msg);
    eq(snData().get(x.id).get("S2").st, "on", "S2 is back in stock");
    eq(snUntracked(x.id), [], "every unit on hand has a serial number");
    show("serial-numbers"); ok(/S1/.test(mainText()) && /S3/.test(mainText()), "the serial numbers report lists them");
    snState().open = x.id + "|S2"; render(); ok(document.querySelector("#sn-detail") && /Returned by the customer/.test(mainText()), "S2's history");
    openItem(x.id); ok(/Serial numbers on hand/.test($("#ledger").textContent), "the item window's serial numbers"); closeDlg("#ledger");
    snState().open = ""; sound("serial numbers");
  });
  test("cost methods: average cost from a date, then standard cost with a revaluation and price variance on bills", () => {
    const Df = invDefaults(), x = {id:"i" + uid(), code:"TEST-CM", name:"Cost vase", cat:"Test goods", coll:"Test line", desc:"Vase for cost methods", lic:"non", wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs};
    items().push(x); persist(); state.cm = x;
    ok(billFor(x.code, 10, 2, addDays(TODAY, -5)).e && billFor(x.code, 10, 4, addDays(TODAY, -4)).e, "two bills: 10 at 2.00 and 10 at 4.00");
    const S = cmState(); S.ed = {id:x.id, cm:"avg", std:"", date:addDays(TODAY, -3)}; cmSave(); eq(S.msg.includes("average cost"), true, S.msg);
    eq(cmOn(x, addDays(TODAY, -4)).cm, "fifo", "FIFO before the date"); eq(cmOn(x, TODAY).cm, "avg", "average from it");
    const sale = invFor("ar", x.code, 5, 20, addDays(TODAY, -2)).e, cg = sale.lines.find(l => l.item === x.id && l.auto === "cogs");
    eq(cg.d, 1500, "5 at the average 3.00 (FIFO would be 10.00)");
    S.ed = {id:x.id, cm:"std", std:"", date:addDays(TODAY, -1)}; cmSave(); ok(/standard cost per unit/.test(S.msg), "standard cost with no cost was accepted");
    S.ed.std = "5.00"; cmSave();
    const rv = books.entries.find(e => e.cmr && e.cmr.item === x.id); ok(rv, "a revaluation entry");
    eq(rv.lines.find(l => l.auto === "adj").c, 3000, "15 on hand at 3.00 = 45.00 revalued to 75.00: 30.00 to the variance account");
    eq(Math.round(stockSums().get(x.id + "|" + state.item.loc).v), 7500, "stock at standard");
    const b = billFor(x.code, 4, 6, TODAY).e, il = b.lines.find(l => l.item === x.id), pv = b.lines.find(l => l.ppv);
    eq([il.d, pv.d, acctById(pv.a).name], [2000, 400, "Purchase price variance"], "the bill posts 4 at 5.00 and 4.00 of variance");
    eq(docViewData(b.id).lines[0].amt, 2400, "the bill shows what the vendor charged"); eq(docViewData(b.id).lines.length, 1, "no variance line on the bill");
    eq(docFromEntry(b).lines[0].p, "6.00", "editing the bill shows the vendor's price");
    const s2 = invFor("ar", x.code, 2, 20, TODAY).e; eq(s2.lines.find(l => l.item === x.id && l.auto === "cogs").d, 1000, "sold at standard: 2 at 5.00");
    const st = stockSums().get(x.id + "|" + state.item.loc); eq([st.q, Math.round(st.v)], [17, 8500], "17 on hand at 5.00");
    show("costing"); ok(/Standard cost/.test(mainText()) && /TEST-CM/.test(mainText()), "the cost methods page");
    sound("cost methods");
  });
  test("bins: stock by bin, moves between bins, default bins and a cycle count", () => {
    const x = state.cm, loc = state.item.loc, k = x.id + "|" + loc, T1 = addDays(TODAY, 1);
    books.bins = [{id:"bnA", loc, code:"A-01", name:""}, {id:"bnB", loc, code:"B-01", name:"Back"}];
    eq((binStock().get(k) || new Map()).get(""), 17, "everything starts in no bin");
    const S = binState(); S.mv = {date:TODAY, t:x.code, loc, from:"", to:"bnA", q:"5", memo:""}; binMoveSave();
    S.mv = {date:TODAY, t:x.code, loc, from:"bnA", to:"bnB", q:"3", memo:""}; binMoveSave();
    let B = binStock().get(k); eq([B.get(""), B.get("bnA"), B.get("bnB")], [12, 2, 3], "after the moves");
    S.mv = {date:TODAY, t:x.code, loc, from:"bnB", to:"bnA", q:"10", memo:""}; binMoveSave(); ok(/has 3/.test(S.msg), "moving more than a bin holds was accepted: " + S.msg);
    books.binDefs = [{item:x.id, loc, bin:"bnB", from:T1}];
    ok(invFor("ar", x.code, 4, 20, T1).e, "a sale of 4 tomorrow");
    B = binStock().get(k); eq([B.get(""), B.get("bnA"), B.get("bnB")], [12, 1, 0], "the sale took the default bin first, then A-01");
    S.cnt = {date:T1, loc, bin:"bnA", dept:dept0(), counts:{[x.id]:"3"}}; binCountSave();
    const ce = books.entries.find(e => /Cycle count, bin A-01/.test(e.memo)); ok(ce, "the cycle count posted: " + S.msg);
    eq(ce.lines.find(l => l.auto === "adj").c, 1000, "2 found at the standard 5.00");
    eq(binStock().get(k).get("bnA"), 3, "A-01 holds what was counted"); eq(binLastCount("bnA"), T1, "last counted");
    for (const t of ["stock", "move", "count", "bins"]){ S.tab = t; S.mv = S.cnt = null; show("bins"); ok(/A-01/.test(mainText()) || t === "move", "the " + t + " tab"); }
    sound("bins");
  });
  test("the screens can be shown in Spanish and back in English", async () => {
    try {
    langSet("es"); show("costing"); await new Promise(r => setTimeout(r, 30));
    ok([...document.querySelectorAll("#tabs .side-item")].some(b => b.textContent.trim() === "Inicio"), "the sidebar isn't in Spanish");
    ok(/Métodos de costo/.test(mainText()), "the page title isn't in Spanish: " + mainText().slice(0, 200)); eq(document.documentElement.lang, "es", "the page language");
    show("settings"); await new Promise(r => setTimeout(r, 30));
    langSet("en"); await new Promise(r => setTimeout(r, 30));
    ok([...document.querySelectorAll("#tabs .side-item")].some(b => b.textContent.trim() === "Home"), "the sidebar didn't go back to English");
    eq(document.documentElement.lang, "en", "the page language back");
    } finally { if (langGet() !== "en") langSet("en"); show("home"); }
  });
  test("royalties: returns use the invoice's terms, allowances count when allowed, and over-booking posts a vendor credit", () => {
    const T = n => addDays(TODAY, n), Df = invDefaults(), v = vendor(), p = partyById(state.inv.pid), ch = p.channel; delete p.channel;
    const inc = postable().find(a => baseCat(a.cat) === "income-rev" && !a.sub);
    (books.licensors ||= []).push({name:"Test Licensor", wr:10, rr:15, vendor:v.id}, {name:"Advance Licensor", wr:10, rr:15, vendor:v.id, adv:50000});
    const mk = (code, lic) => { const x = {id:"i" + uid(), code, name:code, cat:"Test goods", coll:"Test line", desc:"Licensed", lic:"lic", licensor:lic, wr:10, rr:15, wholesale:10000, price:20000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs}; items().push(x); return x; };
    const x = mk("TEST-ROY", "Test Licensor"), y = mk("TEST-ROY2", "Advance Licensor"); persist();
    ok(billFor(x.code, 20, 2, T(5)).e && billFor(y.code, 20, 2, T(5)).e, "stock for both items");
    const inv = invFor("ar", x.code, 10, 100, T(10)).e, inv2 = invFor("ar", y.code, 10, 100, T(10)).e; ok(inv && inv2, "two invoices of 1,000.00");
    const S = royState(); S.from = T(10); S.to = T(15); S.licensor = "";
    const plan = n => royData().plans.find(q => q.name === n);
    eq([plan("Test Licensor").amt, plan("Test Licensor").bill], [10000, 10000], "10% of 1,000.00, owed in payables");
    eq([plan("Advance Licensor").rec, plan("Advance Licensor").bill], [10000, 0], "the other one comes off the advance");
    royBook(); ok(!S.msg.bad, S.msg.text);
    // The rate goes up after the sale; the return is still priced at 10%.
    x.rh = [{until:T(16), lic:"lic", licensor:"Test Licensor", wr:10, rr:15}]; x.wr = 20;
    const cn = (code, q, extra, invNo) => { const D = newDoc("cn", p.id); D.date = T(20); D.loc = state.item.loc; D.apply = invNo; D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), ...(code ? {t:code, q:String(q), p:"100"} : extra)}]; const c = docCheck(D); if (c.msg) return c.msg; ui.doc = D; docSave(); ui.doc = null; return ""; };
    eq(cn(x.code, 3, null, inv.inv.no), "", "a return of 3");
    eq(cn("", 0, {a:inc.id, desc:"Price allowance", q:"1", p:"100", tax:"none"}, inv.inv.no), "", "an allowance of 100.00");
    eq(cn(y.code, 2, null, inv2.inv.no), "", "a return of 2 of the advance item");
    S.from = T(16); S.to = T(25);
    eq(plan("Test Licensor").earned, -3000, "the return at the invoice's 10%, not today's 20%; the allowance doesn't count yet");
    licRecord("Test Licensor").allow = true;
    const P = plan("Test Licensor"); eq([P.earned, P.cr, P.crAp, P.crPre], [-4000, 4000, 4000, 0], "with allowances: 30.00 + 10.00 back from the licensor");
    const Q = plan("Advance Licensor"); eq([Q.cr, Q.crAp, Q.crPre], [2000, 0, 2000], "royalties that came off the advance go back on it");
    royBook(); ok(!S.msg.bad && /royalty credits/.test(S.msg.text), S.msg.text);
    const vc = books.entries.find(e => e.cn && e.cn.kind === "ap" && e.roy && e.roy.lic === "Test Licensor"); ok(vc, "a vendor credit from the licensor");
    const apL = vc.lines.find(l => subOf(l.a) === "ap"); eq([apL.d, apL.p], [4000, v.id], "it lowers what's owed to the licensor's vendor");
    eq(vc.lines.reduce((t, l) => t + l.d - l.c, 0), 0, "it balances");
    eq([plan("Test Licensor").cr, plan("Test Licensor").amt, plan("Advance Licensor").cr], [0, 0, 0], "nothing left to book");
    eq(royPlan("Advance Licensor", T(0), T(30), 0).advLeft, 50000 - 10000 + 2000, "the advance has 420.00 left");
    show("royalty-report"); ok(/Test Licensor/.test(mainText()), "the royalty report draws");
    if (ch) p.channel = ch; x.wr = 10; delete x.rh; sound("royalties");
  });
  test("royalty bills can be dated after the period and still count as booked for it", () => {
    const T = n => addDays(TODAY, n), S = royState(), x = items().find(i => i.code === "TEST-ROY");
    ok(invFor("ar", x.code, 2, 100, T(40)).e, "an invoice of 200.00");
    S.from = T(40); S.to = T(45); S.licensor = ""; S.billDate = T(39); royBook(); ok(S.msg.bad && /before the start date/.test(S.msg.text), "a bill date before the period was accepted");
    S.billDate = T(52); royBook(); ok(!S.msg.bad, S.msg.text);
    const e = books.entries.find(z => z.roy && z.roy.lic === "Test Licensor" && z.roy.to === T(45)); ok(e && e.inv, "the royalty bill");
    eq([e.date, e.roy.from, e.lines.find(l => subOf(l.a) === "ap").c], [T(52), T(40), 2000], "dated the bill date, for the period, 10% of 200.00");
    eq(e.inv.due, dueFor(T(52), partyById(e.lines.find(l => subOf(l.a) === "ap").p)), "due from the bill date");
    const P = royData().plans.find(q => q.name === "Test Licensor"); eq([P.booked, P.amt], [2000, 0], "counted as booked for the period, nothing more to book");
    show("royalty-report"); ok(document.querySelector("[data-roy-date]"), "the bill date box");
  });
  test("Royalties is its own section: report, licensors and license terms", async () => {
    show("home"); const side = [...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === "royalties-home"); ok(side, "no Royalties in the sidebar");
    side.click(); await until(() => ui.view === "royalties-home", 3000);
    eq([...document.querySelectorAll("#main .rep-open")].map(c => c.dataset.view).sort(), ["license-terms", "licensors", "product-approvals", "royalty-report"], "its cards");
    for (const v of ["licensors", "license-terms", "royalty-report"]){
      show(v); ok(document.querySelector("#main .page-crumb") && document.querySelector("#main .page-crumb").dataset.view === "royalties-home", `${v}: no link back to Royalties`);
      ok([...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === "royalties-home").getAttribute("aria-current") === "page", `${v}: Royalties not marked`);
    }
    show("licensors"); ok(/Test Licensor/.test(mainText()) && /Allowances/.test(mainText()), "the licensors page");
    show("license-terms"); ok(document.querySelector("#lic-terms"), "the license terms page");
    invState().tab = "items"; show("inventory"); ok(!document.querySelector("#lic-terms"), "license terms are still on the Items page");
    ok(isReport("royalty-report"), "the royalty report still opens like a report"); show("home");
  });
  test("receiving: goods received before the bill owe Goods received not billed; billed before arriving they sit in transit", () => {
    const Df = invDefaults(), v = vendor(), loc = state.item.loc, dept = dept0(), T = n => addDays(TODAY, n);
    const x = {id:"i" + uid(), code:"TEST-RCV", name:"Received cup", cat:"Test goods", coll:"Test line", desc:"Cup for receiving", lic:"non", wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs, lots:true};
    items().push(x);
    const o = {id:"po" + uid(), kind:"po", no:"PO-RCV1", party:v.id, date:T(-10), due:"", memo:"", loc, dept, lines:[{id:"l1", item:x.id, desc:x.name, q:10, p:500}], status:"open", rcv:true};
    orders().push(o); persist();
    const q = () => (stockSums().get(x.id + "|" + loc) || {q:0, v:0}), grni = () => -rvAcctBal("Goods received not billed"), transit = () => rvAcctBal("Inventory in transit");
    eq(ordOnOrder().get(x.id), 10, "10 on order");
    rvOpen(o.id); const S = rvSt(); S.form.date = T(-8); S.form.rows.l1.q = "6"; rvSave(); ok(S.bad && /lot number/.test(S.msg), "received without a lot number: " + S.msg);
    S.form.rows.l1.q = "12"; S.form.rows.l1.lot = "R1"; rvSave(); ok(S.bad && /still to come/.test(S.msg), "received more than ordered");
    S.form.rows.l1.q = "6"; rvSave(); ok(!S.bad, S.msg);
    eq([q().q, Math.round(q().v), grni()], [6, 3000, 3000], "6 in stock at the PO's 5.00, owed to Goods received not billed");
    eq(ordOnOrder().get(x.id), 4, "4 still on order"); eq(ordStatus(o), "open", "the PO stays open");
    ok(lotsOnHand(x.id).some(L => L.lot === "R1" && L.onHand === 6), "the lot was captured at receiving");
    // The bill: 8 at 5.50, before the last 4 arrive. No lot asked for.
    ordConvert(o.id); const D = ui.doc; D.no = "RCV-BILL-1"; D.date = T(-5); D.lines[0].q = "8"; D.lines[0].p = "5.50";
    let c = docCheck(D); const m = poMatch(D); if (m && m.diffs.length) D.matchOk = m.sig; c = docCheck(D); eq(c.msg, "", "the bill");
    docSave(); ui.doc = null;
    const b = books.entries.find(e => e.inv && e.inv.no === "RCV-BILL-1"), gl = b.lines.find(l => l.rq), tl = b.lines.find(l => l.tq), pv = b.lines.find(l => l.ppv);
    eq([gl.rq, gl.d, pv.d, tl.tq, tl.d], [6, 3000, 300, 2, 1100], "6 clear Goods received not billed at 30.00 with 3.00 variance; 2 go to in transit at 11.00");
    eq([q().q, grni(), transit()], [6, 0, 1100], "no stock from the bill; nothing left owed for received goods; 11.00 in transit");
    eq(b.lines.filter(l => subOf(l.a) === "ap").reduce((t, l) => t + l.c - l.d, 0), 4400, "owed 44.00 to the vendor");
    eq(docViewData(b.id).lines.map(l => l.amt), [3300, 1100], "the bill shows 6 at 5.50 and 2 at 5.50");
    eq(docFromEntry(b).lines.filter(l => l.t).map(l => [l.q, l.p]), [["6", "5.50"], ["2", "5.50"]], "editing the bill keeps its quantities and prices");
    eq(soProgress(o).rows[0].left, 2, "2 left to bill");
    // The last 4 arrive: 2 out of transit at 5.50, 2 owed at 5.00.
    rvOpen(o.id); S.form.date = T(-3); S.form.rows.l1.lot = "R2"; rvSave(); ok(!S.bad, S.msg);
    eq([q().q, Math.round(q().v), transit(), grni()], [10, 5100, 0, 1000], "10 in stock worth 51.00; transit cleared; 10.00 owed for 2 received");
    eq(ordOnOrder().get(x.id) || 0, 0, "nothing on order"); eq(ordStatus(o), "open", "still open until billed");
    const first = rvReceipts().find(e => e.rcv.po === o.id); S.msg = ""; rvDelete({dataset:{id:first.id}}); ok(S.bad && /has been billed/.test(S.msg), "a billed receipt was deleted");
    ordConvert(o.id); const D2 = ui.doc; D2.no = "RCV-BILL-2"; D2.date = T(-1); eq(D2.lines[0].q, "2", "the bill fills the 2 not billed"); eq(docCheck(D2).msg, "", "the second bill"); docSave(); ui.doc = null;
    eq([grni(), transit(), ordStatus(o)], [0, 0, "done"], "everything received and billed");
    const S2 = ordState(); S2.form = ordToForm(o); S2.form.rcv = false; eq(rvFormProb(S2.form, o).includes("stays on"), true, "receiving can't be turned off once used"); S2.form = null;
    for (const t of ["to", "grni", "transit", "hist"]){ S.tab = t; show("receiving"); ok(/RCV-|PO-RCV1|Nothing/.test(mainText()), "the " + t + " tab"); }
    S.tab = "to"; S.msg = ""; sound("receiving");
  });
  test("price differences on received goods go onto the stock still on hand when over the tolerance", () => {
    const Df = invDefaults(), v = vendor(), loc = state.item.loc, dept = dept0(), T = n => addDays(TODAY, n);
    delete books.paTol;
    const x = {id:"i" + uid(), code:"TEST-PA", name:"Adjusted cup", cat:"Test goods", coll:"Test line", desc:"Cup for price adjustments", lic:"non", wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs};
    items().push(x);
    const po = no => { const o = {id:"po" + uid(), kind:"po", no, party:v.id, date:T(-20), due:"", memo:"", loc, dept, lines:[{id:"l1", item:x.id, desc:x.name, q:10, p:500}], status:"open", rcv:true}; orders().push(o); persist(); return o; };
    const rcv = (o, date) => { rvOpen(o.id); const S = rvSt(); S.form.date = date; rvSave(); ok(!S.bad, S.msg); };
    const bill = (o, no, date, p) => { ordConvert(o.id); const D = ui.doc; D.no = no; D.date = date; D.lines[0].p = p; const m = poMatch(D); if (m && m.diffs.length) D.matchOk = m.sig; eq(docCheck(D).msg, "", no); docSave(); ui.doc = null; return books.entries.find(e => e.inv && e.inv.no === no); };
    const st = () => stockSums().get(x.id + "|" + loc) || {q:0, v:0}, cogsOf = e => e.lines.filter(l => l.item === x.id && l.auto === "cogs").reduce((t, l) => t + l.d - l.c, 0);
    // 10 received at 5.00, 4 sold, then billed at 6.00: 10.00 more, over 5.00 and 1%.
    const o1 = po("PO-PA1"); rcv(o1, T(-15));
    const s1 = invFor("ar", "TEST-PA", 4, "10", T(-14)); ok(s1.e, s1.msg); eq(cogsOf(s1.e), 2000, "4 sold at 5.00");
    const b1 = bill(o1, "PA-BILL-1", T(-12), "6.00"), pa = b1.lines.find(l => l.auto === "pa"), pac = b1.lines.find(l => l.auto === "pac");
    ok(pa && pac && !b1.lines.some(l => l.a === cmVarAcct().id), "the bill posts a price adjustment, not a variance");
    eq([pa.d, pac.d, b1.lines.find(l => l.rq).d], [600, 400, 5000], "6.00 onto the 6 on hand, 4.00 to cost of sales for the 4 sold, 50.00 clears Goods received not billed");
    eq(b1.lines.filter(l => subOf(l.a) === "ap").reduce((t, l) => t + l.c - l.d, 0), 6000, "owed 60.00");
    eq([st().q, Math.round(st().v)], [6, 3600], "6 on hand worth 36.00");
    eq(docViewData(b1.id).lines.map(l => l.amt), [6000], "the bill shows what the vendor charged");
    eq(docFromEntry(b1).lines.filter(l => l.t).map(l => [l.q, l.p]), [["10", "6.00"]], "editing the bill keeps its price");
    const s2 = invFor("ar", "TEST-PA", 6, "10", T(-10)); ok(s2.e, s2.msg); eq(cogsOf(s2.e), 3600, "the other 6 sell at 6.00");
    eq([st().q, Math.round(st().v)], [0, 0], "nothing left");
    const L = invlData; invlState().from = T(-30); invlState().to = TODAY; invlState().q = "TEST-PA";
    const r = L().rows.find(y => y.x.id === x.id); ok(r && r.moves.some(m => m.kind === "Price adjustment" && m.v === 600), "the inventory ledger lists the price adjustment"); eq(Math.round(r.cv), 0, "and closes at nothing");
    invlState().q = "";
    // Under the tolerance: 0.20 goes to Purchase price variance.
    const o2 = po("PO-PA2"); rcv(o2, T(-9)); const b2 = bill(o2, "PA-BILL-2", T(-8), "5.02");
    ok(!b2.lines.some(l => l.auto === "pa"), "a small difference adjusted stock");
    eq(b2.lines.filter(l => l.a === cmVarAcct().id).reduce((t, l) => t + l.d - l.c, 0), 20, "0.20 to Purchase price variance");
    eq([st().q, Math.round(st().v)], [10, 5000], "10 on hand at 5.00");
    // Billed with a date before the goods arrived: the whole difference waits for them.
    const o3 = po("PO-PA3"); rcv(o3, T(-2)); const b3 = bill(o3, "PA-BILL-3", T(-4), "5.60");
    eq([b3.lines.find(l => l.auto === "pa").d, b3.lines.find(l => l.auto === "pac").d], [600, 0], "all 6.00 onto stock");
    eq([st().q, Math.round(st().v)], [20, 10600], "20 on hand worth 106.00");
    // The tolerance: zero spreads every difference; the setting is on Cost methods.
    show("costing"); ok(/Price differences on received goods/.test(mainText()), "the tolerance on Cost methods");
    const inp = document.querySelector('[data-pa-tol="amt"]'); inp.value = "0"; inp.dispatchEvent(new Event("change", {bubbles:true}));
    const inp2 = document.querySelector('[data-pa-tol="pct"]'); inp2.value = "0"; inp2.dispatchEvent(new Event("change", {bubbles:true}));
    eq(books.paTol, {amt:0, pct:0}, "the tolerance saved"); ok(paOver(1, 100000), "zero spreads a 0.01 difference");
    delete books.paTol; persist(); ok(!paOver(500, 1000) && paOver(501, 1000) && !paOver(900, 100000), "the default: over 5.00 and over 1%");
    eq(badChecks(), [], "serious problems"); sound("costing");
  });
  test("location codes are 2 digits: older 3-digit codes keep their last two", () => {
    ok(books.locations.every(l => /^\d{2}$/.test(l.code)), "a location code isn't 2 digits: " + books.locations.map(l => l.code).join(", "));
    ok(books.departments.every(d => /^\d{3}$/.test(d.code)), "department codes stay 3 digits");
    const b = structuredClone(books); b.v = 8;
    b.locations = [{id:"x1", code:"101", name:"A"}, {id:"x2", code:"201", name:"B"}, {id:"x3", code:"100", name:"C"}, {id:"x4", code:"07", name:"D"}, {id:"x5", name:"E"}];
    migrate(b);
    eq(b.locations.map(l => l.code), ["01", "02", "03", "07", "04"], "101 becomes 01, a clash or 00 takes the next free code, 2-digit codes stay");
    eq(b.v, 10, "the data version");
    ok(dimCodeOk("loc", "05") && !dimCodeOk("loc", "105") && dimCodeOk("dept", "205") && !dimCodeOk("dept", "05"), "the code rules");
    show("locations"); const inp = document.querySelector("#ndc-loc"); ok(inp && inp.maxLength === 2, "the new location code box takes 2 digits");
    ok(/2 digits/.test(mainText()), "the page says location codes are 2 digits"); show("home");
  });
  test("a location or department in use is deleted by moving its lines to another", () => {
    const L1 = [...books.locations].sort(byCodeStr)[0], D1 = [...books.departments].sort(byCodeStr)[0];
    const exp = books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub), cash = bankAccounts()[0];
    const tl = {id:"l" + uid(), code:"98", name:"Test closing site"}, td = {id:"d" + uid(), code:"298", name:"Test closing team"};
    books.locations.push(tl); books.departments.push(td);
    const base = [{a:exp.id, d:1234, c:0, loc:tl.id, dept:td.id}, {a:cash.id, d:0, c:1234, loc:L1.id, dept:D1.id}];
    const e = {id:uid(), no:nextJeNo(), date:TODAY, memo:"Test dims", lines:[...base, ...icLines(icPairs(base), icAcct("rec").id, icAcct("pay").id)]};
    ok(e.lines.some(l => l.icl), "intercompany lines between the two locations");
    books.entries.push(e); sortEntries(books.entries);
    books.budgets.push({id:"b" + uid(), name:"Test dim budget", fy:fiscalYearOf(TODAY).start, lines:[{a:exp.id, loc:tl.id, dept:td.id, m:Array(12).fill(100)}]});
    persist();
    // A closed period refuses.
    const lock0 = books.lockDate; books.lockDate = TODAY; ok(!dimMoveDel("loc", tl.id, L1.id) && /closed period/.test(ui.dimMsg.text), "moved lines in a closed period");
    books.lockDate = lock0; persist();
    show("locations"); ui.rowEd = null; document.querySelector(`[data-act="row-ed"][data-id="${tl.id}"]`).click();
    ok(document.querySelector(`[data-dimmv="${tl.id}"]`), "the edit row offers Move and delete");
    ok(dimMoveDel("loc", tl.id, L1.id), ui.dimMsg && ui.dimMsg.text);
    const e2 = books.entries.find(x => x.id === e.id);
    ok(!locById(tl.id) && !JSON.stringify({...books, audit:[]}).includes(tl.id), "something still names the deleted location");
    ok(!e2.lines.some(l => l.icl), "the intercompany lines went, both sides being one location now");
    eq(e2.lines.reduce((t, l) => t + l.d - l.c, 0), 0, "the entry balances");
    ok(dimMoveDel("dept", td.id, D1.id), ui.dimMsg && ui.dimMsg.text);
    ok(!deptById(td.id) && e2.lines.every(l => l.dept === D1.id) && books.budgets.at(-1).lines[0].dept === D1.id, "the lines and the budget moved to the other department");
    // One nothing uses goes straight away.
    const tu = {id:"d" + uid(), code:"297", name:"Test unused team"}; books.departments.push(tu); persist(); show("departments");
    document.querySelector(`[data-act="row-ed"][data-id="${tu.id}"]`).click();
    const del = document.querySelector(`[data-act="deldim"][data-id="${tu.id}"]`); ok(del, "Delete on an unused department"); del.click(); document.querySelector(`[data-act="deldim"][data-id="${tu.id}"]`).click();
    ok(!deptById(tu.id), "the unused department was deleted");
    books.entries = books.entries.filter(x => x.id !== e.id); books.budgets = books.budgets.filter(b => b.name !== "Test dim budget"); ui.dimMsg = null; persist(); show("home");
  });
  test("the chart of accounts scrolls in its own box and keeps its place when redrawn", () => {
    show("accounts"); const n = document.getElementById("accts-scroll"); ok(n, "no scroll box around the chart of accounts");
    ok(getComputedStyle(n).overflowY === "auto", "the box doesn't scroll on its own");
    if (n.scrollHeight > n.clientHeight + 50){ n.scrollTop = 40; render(); eq(document.getElementById("accts-scroll").scrollTop, 40, "the scroll position after a redraw"); }
    eq(getComputedStyle(document.querySelector("#accts-table thead th")).position, "sticky", "the headings stay in view");
    show("home");
  });
  test("header accounts nest: sub-accounts of sub-accounts roll up at every level", async () => {
    const L1 = [...books.locations].sort(byCodeStr)[0], D1 = [...books.departments].sort(byCodeStr)[0], cash = bankAccounts()[0];
    const H1 = {id:"h" + uid(), code:"69700", name:"Test outer group", cat:"exp-op", header:true};
    const H2 = {id:"h" + uid(), code:"69710", name:"Test inner group", cat:"exp-op", header:true, parent:H1.id};
    const A = {id:"a" + uid(), code:"69711", name:"Test nested cost", cat:"exp-op", parent:H2.id}, B = {id:"a" + uid(), code:"69720", name:"Test direct cost", cat:"exp-op", parent:H1.id};
    books.accounts.push(H1, H2, A, B);
    const e = {id:uid(), no:nextJeNo(), date:TODAY, memo:"Test nested accounts", lines:[{a:A.id, d:1500, c:0, loc:L1.id, dept:D1.id}, {a:B.id, d:500, c:0, loc:L1.id, dept:D1.id}, {a:cash.id, d:0, c:2000, loc:L1.id, dept:D1.id}]};
    books.entries.push(e); sortEntries(books.entries); persist();
    const bal = balancesAt(TODAY); eq([bal[H2.id], bal[H1.id]], [1500, 2000], "the inner header holds 15.00 and the outer 20.00");
    const ord = acctTreeOrder(), dep = x => ord.find(o => o.a.id === x.id).depth; eq([dep(H1), dep(H2), dep(A), dep(B)], [0, 1, 2, 1], "depths in the chart");
    ok(!parentsFor(H1).includes(H2) && parentsFor(A).includes(H2) && parentsFor(H2).includes(H1), "a header can't go under one beneath it");
    eq(acctLeaves(H1).map(a => a.id).sort(), [A.id, B.id].sort(), "the regular accounts under the outer header");
    reportDefaults(); show("profit-and-loss");
    ok(/Total Test inner group\s*15\.00/.test(mainText()) && /Total Test outer group\s*20\.00/.test(mainText()), "the P&L subtotals each level: " + (mainText().match(/Test[^\n]{0,60}/g) || []).join(" | "));
    const sub = [...document.querySelectorAll("#main tr.sub")].find(r => /Total Test inner group/.test(r.textContent)); ok(sub && parseFloat(sub.cells[0].style.paddingLeft) > 1.4, "the inner subtotal is indented further");
    // The edit row offers a parent for a header; the handler refuses a loop.
    show("accounts"); ui.rowEd = null; document.querySelector(`[data-act="row-ed"][data-id="${H1.id}"]`).click();
    const sel = document.querySelector(`select[data-acc="parent"][data-id="${H1.id}"]`); ok(sel && ![...sel.options].some(o => o.value === H2.id), "the outer header is offered the inner one");
    const fake = document.createElement("select"); fake.dataset.acc = "parent"; fake.dataset.id = H1.id; fake.innerHTML = `<option value="${H2.id}" selected></option>`; document.body.appendChild(fake);
    fake.dispatchEvent(new Event("change", {bubbles:true})); fake.remove(); ok(!H1.parent && /can’t go under it/.test(ui.accMsg), "a loop was allowed: " + ui.accMsg);
    ui.accMsg = ""; ui.rowEd = null;
    // The general ledger for a header shows every account beneath it.
    show("general-ledger"); const gs = document.querySelector('[data-g="acct"]'); gs.value = "h:" + H1.id; gs.dispatchEvent(new Event("change", {bubbles:true}));
    eq((ui.gl.ids || []).slice().sort(), [A.id, B.id].sort(), "the general ledger for the outer header");
    // A closed period protects the headers above accounts used in it, however deep.
    const lock0 = books.lockDate; books.lockDate = TODAY; persist(); H2.parent = ""; delete H2.parent; persist();
    eq(acctById(H2.id).parent, H1.id, "moving the inner header in a closed period was put back"); books.lockDate = lock0; persist();
    // Adding a header under a header works from the form.
    show("accounts"); $("#na-code").value = "69730"; $("#na-name").value = "Test added inner"; $("#na-cat").value = "exp-op"; $("#na-header").checked = true; $("#na-parent").value = H1.id; addAccount();
    const added = books.accounts.find(a => a.code === "69730"); ok(added && added.header && added.parent === H1.id, "a header added under a header");
    books.entries = books.entries.filter(x => x.id !== e.id); books.accounts = books.accounts.filter(a => ![H1.id, H2.id, A.id, B.id].includes(a.id) && a.code !== "69730"); persist(); show("home");
  });
  test("reports show every account by default, and Non-zero lines only hides the empty ones", () => {
    const x = {id:"a" + uid(), code:"69790", name:"Test never used", cat:"exp-op"}; books.accounts.push(x); persist();
    for (const v of ["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance"]){
      reportDefaults(); show(v); const all = document.querySelectorAll("#main tr.line").length;
      if (v === "profit-and-loss" || v === "trial-balance") ok(/Test never used/.test(mainText()), v + ": an empty account isn't shown by default");
      const box = document.querySelector('[data-p="nzOnly"]'); ok(box && !box.checked, v + ": no Non-zero lines only box, or it starts ticked");
      box.checked = true; box.dispatchEvent(new Event("change", {bubbles:true}));
      ok(ui.nzOnly && document.querySelectorAll("#main tr.line").length < all, v + ": non-zero lines only didn't hide any lines");
      ok(!/Test never used/.test(mainText()), v + ": the empty account still shows");
    }
    svCapture("profit-and-loss").nzOnly === true || ok(false, "saved reports don't keep Non-zero lines only");
    reportDefaults(); ok(!ui.nzOnly, "opening a report fresh shows every line again");
    books.accounts = books.accounts.filter(a => a.id !== x.id); persist(); show("home");
  });
  test("an app-checked month-end step can be unticked by hand and ticked again", () => {
    ui.close = null; const m = clPeriod();
    const r = clRows(m).find(x => x.chk && x.chk.ok && x.s.id !== "lock");
    ok(r, "some step is checked by the app in " + m.label);
    const id = r.s.id, before = clRows(m).filter(x => x.done).length;
    ui.view = "month-end-close"; ui.close.end = m.end; render(); let el = document.querySelector(`[data-cl-tick="${id}"]`);
    ok(el && el.checked, "the app-checked step shows a ticked checkbox");
    clTick(id, false);
    let r2 = clRows(m).find(x => x.s.id === id);
    ok(!r2.done && r2.off === TODAY, "unticking it marks it not done");
    eq(clRows(m).filter(x => x.done).length, before - 1, "one step fewer done");
    eq(books.closeOff[m.end][id], TODAY, "kept in closeOff");
    ok(!(books.closeDone || {})[m.end] || !books.closeDone[m.end][id], "nothing recorded as ticked by hand");
    el = document.querySelector(`[data-cl-tick="${id}"]`);
    ok(el && !el.checked, "the checkbox is unticked");
    ok(el.closest(".cl-step").textContent.includes("Unticked"), "it says it was unticked");
    eq(clState(m), m.end <= lockDate() ? "closed" : "started", "the period shows as started");
    clTick(id, true);
    r2 = clRows(m).find(x => x.s.id === id);
    ok(r2.done && !r2.off, "ticking it again counts it as done");
    ok(!books.closeOff, "closeOff is cleared");
    eq(clRows(m).filter(x => x.done).length, before, "back to the same count");
    const lk = document.querySelector('[data-cl-tick="lock"]');
    ok(!(m.end <= lockDate()) || !lk, "closing the books stays a mark when closed");
  });

  test("on the chart of accounts, Add an account and Categories fold and sit above the list", () => {
    ui.folds = {}; ui.rowEd = null; show("accounts");
    const add = document.querySelector('details.fold[data-fold="acc-add"]'), cats = document.querySelector('details.fold[data-fold="acc-cats"]'), tbl = document.querySelector("#accts-table");
    ok(add && cats && tbl, "both folds and the table are drawn");
    ok(!add.open && !cats.open, "both start folded");
    ok(add.compareDocumentPosition(tbl) & Node.DOCUMENT_POSITION_FOLLOWING, "Add an account comes before the list");
    ok(cats.compareDocumentPosition(tbl) & Node.DOCUMENT_POSITION_FOLLOWING, "Categories comes before the list");
    ok(add.querySelector("#na-code") && cats.querySelector("#nc-name"), "the forms are inside the folds");
    add.querySelector("summary").click(); render();
    ok(document.querySelector('details.fold[data-fold="acc-add"]').open, "opened by hand, it stays open after a redraw");
    ok(!document.querySelector('[data-act="acct-full"]'), "the full-width toggle is gone");
    ui.folds = {};
  });

  test("on locations and departments, Add and Reporting fold and sit above the list", () => {
    for (const [v, kind] of [["locations", "loc"], ["departments", "dept"]]){
      ui.folds = {}; ui.rowEd = null; show(v);
      const add = document.querySelector(`details.fold[data-fold="dim-add-${kind}"]`), rep = document.querySelector(`details.fold[data-fold="dim-rep-${kind}"]`), tbl = document.querySelector(`#dims-scroll-${kind} table`);
      ok(add && rep && tbl, v + ": both folds and the table are drawn");
      ok(!add.open && !rep.open, v + ": both start folded");
      ok(add.compareDocumentPosition(tbl) & Node.DOCUMENT_POSITION_FOLLOWING, v + ": Add comes before the list");
      ok(rep.compareDocumentPosition(tbl) & Node.DOCUMENT_POSITION_FOLLOWING, v + ": Reporting comes before the list");
      ok(add.querySelector(`#nd-${kind}`) && rep.querySelector('[data-act="cmp-go"]'), v + ": the form and buttons are inside the folds");
      add.querySelector("summary").click(); render();
      ok(document.querySelector(`details.fold[data-fold="dim-add-${kind}"]`).open, v + ": opened by hand, it stays open after a redraw");
    }
    ui.folds = {};
  });

  test("on the calendar settings, the three boxes fold and sit above the calendar", () => {
    ui.folds = {}; ui.lockMsg = null; ui.calDraft = null; show("calendar");
    const keys = ["cal-set", "cal-lock", "cal-years"], f = keys.map(k => document.querySelector(`details.fold[data-fold="${k}"]`));
    const cal = document.querySelector(".weeks");
    ok(f.every(Boolean) && cal, "the three folds and the calendar are drawn");
    ok(f.every(d => !d.open), "all start folded");
    ok(f.every(d => d.compareDocumentPosition(cal) & Node.DOCUMENT_POSITION_FOLLOWING), "they come before the calendar");
    ok(f[0].querySelector('[data-act="cal-save"]') && f[1].querySelector('[data-act="lock-set"]') && f[2].querySelector(".fy-table"), "each holds its own content");
    f[2].querySelector("summary").click(); render();
    ok(document.querySelector('details.fold[data-fold="cal-years"]').open, "opened by hand, it stays open after a redraw");
    ui.lockMsg = {text:"x"}; render();
    ok(document.querySelector('details.fold[data-fold="cal-lock"]').open, "Close the books opens to show its message");
    ui.lockMsg = null; ui.folds = {};
  });

  test("on the Company settings, every box folds under its heading", () => {
    ui.folds = {}; ui.restore = null; ui.brandMsg = null; ui.rowEd = null; show("setup");
    const f = [...document.querySelectorAll("#main section.panel > details.fold")];
    const names = f.map(d => d.querySelector("summary h2").textContent.trim());
    ok(["Company details", "Appearance", "Invoice styling", "Custom fields", "Your data", "Backup and restore", "Dropbox sync", "Companies", "Other settings"].every(n => names.includes(n)), "every box folds: " + names.join(", "));
    ok(f.every(d => !d.open), "all start folded");
    ok(document.querySelector('details.fold[data-fold="set:company details"] [data-company]'), "the company name is inside its fold");
    document.querySelector('details.fold[data-fold="set:appearance"] > summary').click(); render();
    ok(document.querySelector('details.fold[data-fold="set:appearance"]').open, "opened by hand, it stays open after a redraw");
    ui.restore = {error:"Not a backup file."}; render();
    ok(document.querySelector('details.fold[data-fold="set:backup and restore"]').open, "a box opens to show its message");
    ui.restore = null; ui.folds = {};
  });

  test("Copy on a chart of accounts row fills Add an account, and adding makes the copy", () => {
    ui.folds = {}; ui.accCopy = null; show("accounts");
    const src = books.accounts.find(a => !a.header && CATS[a.cat] && CATS[a.cat].pl && a.parent);
    ok(src, "an expense or income account under a header");
    const oldEb = src.ebitda; src.ebitda = src.ebitda || "int";
    ok(document.querySelector(`[data-act="acc-copy"][data-id="${src.id}"]`), "the row menu has Copy");
    X.act["acc-copy"]({dataset:{id:src.id}});
    ok(document.querySelector('details.fold[data-fold="acc-add"]').open, "Add an account opens");
    const code = $("#na-code").value;
    ok(/^\d{5}$/.test(code) && !books.accounts.some(a => a.code === code) && code > src.code, "the next free code after its own: " + code);
    eq($("#na-name").value, src.name + " (copy)", "name with (copy)");
    eq($("#na-cat").value, src.cat, "same category");
    eq($("#na-parent").value, src.parent, "same header");
    ok(!$("#na-header").checked, "not a header");
    ok(document.querySelector("#main").textContent.includes("Copying " + src.code), "says what it copies");
    $("#na-name").value = "Copied test account"; addAccount();
    const made = books.accounts.find(a => a.code === code);
    ok(made && made.name === "Copied test account" && made.cat === src.cat && made.parent === src.parent && made.ebitda === src.ebitda && !made.sub && !made.ic, "the copy keeps category, header and EBITDA tracking");
    ok(!ui.accCopy, "the copy is done");
    X.act["acc-copy"]({dataset:{id:src.id}}); X.act["acc-copy-cancel"]();
    ok(!ui.accCopy && $("#na-name").value === "", "Cancel copy clears the form");
    books.accounts = books.accounts.filter(a => a !== made); if (oldEb) src.ebitda = oldEb; else delete src.ebitda; persist(); ui.folds = {};
  });

  test("an item can be copied from the Items table and from its window", () => {
    const src = items().find(x => x.code === "TEST-SKU-1"), snap = JSON.stringify(src), n0 = items().length;
    const own = {licensor:"Copy Licensor", lic:"lic", wr:12, rr:8, barcode:"COPYBAR1", asin:"B0COPYTEST", notTaxable:true, serial:true, lead:9, qb:[{min:12, pct:5}], reorder:1200, reorderQty:24, unit:"each", bom:[{item:"x", q:1}], cmh:[{from:"2020-01-01", cm:"std", std:450}]};
    Object.assign(src, own);
    invState().tab = "items"; invState().q = ""; ui.itemCopy = ""; foSet("item", false); show("inventory");
    eq(document.querySelector("#main table.aging thead tr").children.length, document.querySelector("#main table.aging tbody tr").children.length, "headings and cells");
    document.querySelector(`#main [data-act="item-copy"][data-id="${src.id}"]`).click();
    const val = id => document.getElementById(id).value;
    eq([val("ni-code"), val("ni-barcode")], ["", ""], "SKU and barcode start blank");
    eq([val("ni-name"), val("ni-desc"), val("ni-cat"), val("ni-coll"), val("ni-unit")], [src.name + " (copy)", src.desc, src.cat, src.coll, "each"], "details copied");
    eq([val("ni-lic"), val("ni-licensor"), val("ni-wr"), val("ni-rr")], ["lic", "Copy Licensor", "12", "8"], "license copied");
    ok(!document.getElementById("ni-licbox").hidden, "license fields are shown");
    eq([val("ni-inv"), val("ni-sales"), val("ni-cogs")], [src.inv, src.sales, src.cogs], "accounts copied");
    addItem(); eq(items().length, n0, "added with no SKU");
    document.getElementById("ni-code").value = "TEST-SKU-1"; addItem(); eq(items().length, n0, "added with a SKU in use");
    document.getElementById("ni-code").value = "TEST-COPY-1"; addItem();
    const c = itemByCode("TEST-COPY-1"); ok(c && c.id !== src.id, "the copy is added");
    eq([c.wholesale, c.price, c.reorder, c.reorderQty, c.lead], [src.wholesale, src.price, 1200, 24, 9], "prices, reorder and lead time");
    ok(c.notTaxable && c.serial && !c.barcode && !c.asin && !c.bom, "settings come along; barcode, ASIN and parts don't");
    eq([cmOn(c, TODAY).cm, cmOn(c, TODAY).std], ["std", 450], "the cost method comes along");
    c.qb[0].min = 99; eq(src.qb[0].min, 12, "the copy's quantity breaks are its own");
    ok(!foOpen("item") && !ui.itemCopy, "the form closes");
    openItem(src.id); document.querySelector('#ledger [data-act="item-copy"]').click();
    ok(!document.getElementById("ledger").open && val("ni-name") === src.name + " (copy)", "Copy in the item window opens the form");
    document.getElementById("ni-code").value = "HALF-TYPED"; itemCopy(c.id);
    ok(val("ni-code") === "HALF-TYPED" && /cancel/i.test(document.getElementById("ni-msg").textContent), "an item being typed in is kept");
    document.querySelector('#main [data-act="item-cancel"]').click();
    document.querySelector('#main [data-act="item-new"]').click(); eq([val("ni-name"), val("ni-price")], ["", ""], "New item starts blank");
    foSet("item", false);
    books.items = items().filter(x => x !== c); const old = JSON.parse(snap); for (const k of Object.keys(src)) delete src[k]; Object.assign(src, old);
    books.licensors = (books.licensors || []).filter(L => L.name !== "Copy Licensor"); persist(); show("home");
  });
  test("the item window names the item's own cost method", () => {
    const x = items().find(i => i.code === "TEST-SKU-1"), old = x.cmh, txt = () => document.getElementById("ledger").textContent;
    const field = () => [...document.querySelectorAll("#ledger .iv-f")].find(d => d.querySelector("dt").textContent === "Cost method").querySelector("dd").textContent;
    delete x.cmh; openItem(x.id); eq(field(), "FIFO", "no method chosen"); ok(/at FIFO cost/.test(txt()), "value at FIFO cost");
    x.cmh = [{from:"2020-01-01", cm:"avg"}]; openItem(x.id); eq(field(), "Average cost", "average"); ok(/at average cost/.test(txt()) && !/FIFO/.test(txt()), "no FIFO for an average-cost item");
    x.cmh = [{from:"2020-01-01", cm:"std", std:450}]; openItem(x.id); eq(field(), "Standard cost, 4.50", "standard"); ok(/at standard cost/.test(txt()) && !/FIFO/.test(txt()), "no FIFO for a standard-cost item");
    x.cmh = [{from:addDays(TODAY, 5), cm:"avg"}]; openItem(x.id); eq(field(), `FIFO (Average cost from ${fmtDate(addDays(TODAY, 5))})`, "a change still to come");
    if (old) x.cmh = old; else delete x.cmh; closeDlg("#ledger");
  });

  test("the Items table shows each item's cost method and unit cost", () => {
    const x = items().find(i => i.code === "TEST-SKU-1"), old = x.cmh, Df = invDefaults(); invState().tab = "items"; invState().q = "";
    const y = {...JSON.parse(JSON.stringify(x)), id:"iCostCol", code:"COSTCOL-1", cmh:[{from:"2020-01-01", cm:"std", std:450}]}; delete y.barcode; items().push(y);
    const cell = (code, h) => { const i = [...document.querySelectorAll("#main table.aging thead th")].findIndex(t => t.textContent.replace(/[↑↓↕]/g, "").trim() === h);
      return [...document.querySelectorAll("#main table.aging tbody tr")].find(r => r.cells[0].textContent.trim() === code).cells[i].textContent.trim(); };
    x.cmh = [{from:"2020-01-01", cm:"avg"}]; show("inventory");
    const s = stockByItem().get(x.id); ok(s && s.q > 0, "the test item has stock");
    eq([cell(x.code, "Cost method"), cell(x.code, "Unit cost")], ["Average cost", NF.format(s.v / s.q / 100)], "average cost");
    eq([cell(y.code, "Cost method"), cell(y.code, "Unit cost")], ["Standard cost", "4.50"], "a standard cost shows with none on hand");
    eq(itemCostEach(y, null), 450, "margins use it too");
    delete x.cmh; render(); eq(cell(x.code, "Cost method"), "FIFO", "FIFO otherwise");
    if (old) x.cmh = old; books.items = items().filter(i => i !== y); show("home");
  });

  test("customers and vendors can be copied from their row menu", () => {
    const val = id => document.getElementById(id).value, addr = {street:"1 Copy St", city:"Dallas", state:"TX", zip:"75001", country:"United States"};
    const c = {id:"pCopyC", name:"Copy source café", kind:"customer", terms:21, email:"a@example.com", phone:"555", channel:"retail", bill:{...addr}, ship:{...addr, street:"2 Ship Rd"}, limit:500000, pl:"L1", cur:"CAD", taxRate:"tr1", taxExempt:true, taxCert:"X1", cf:{f1:"North"}, inactive:true};
    const v = {id:"pCopyV", name:"Copy source supply", kind:"vendor", terms:30, email:"v@example.com", bill:{...addr}, t1099:true, f1099:"misc", tin:"12-3456789"};
    const orig = books.parties.slice(); books.parties.push(c, v);
    ui.partyMsg = null; ui.partyCopy = null; ui.pInact = {ar:true}; ui.subView = {ar:"parties", ap:"parties"}; show("receivables");
    document.querySelector('#main [data-act="party-copy"][data-id="pCopyC"]').click();
    eq([val("np-name"), val("np-terms-sel"), val("np-terms"), val("np-email"), val("np-phone"), val("np-channel")], ["Copy source café (copy)", "custom", "21", "a@example.com", "555", "retail"], "customer details");
    eq([val("np-b-street"), val("np-s-street"), document.getElementById("np-ship-same").checked], ["1 Copy St", "2 Ship Rd", false], "addresses");
    ok(/Not copied: sales tax exemption/.test(document.getElementById("party-add").textContent), "says the exemption isn't copied");
    document.getElementById("np-name").value = "Copy source café"; addParty("ar"); ok(ui.partyMsg.bad && ui.partyCopy, "a name in use is refused and the copy goes on");
    partyCopy("ar", c.id); ok(/cancel/i.test(document.getElementById("np-msg").textContent), "one in progress is kept");
    document.getElementById("np-name").value = "Copied café"; addParty("ar");
    const n = books.parties.find(p => p.name === "Copied café"); ok(n, "added: " + JSON.stringify(ui.partyMsg));
    eq([n.terms, n.channel, n.limit, n.pl, n.cur, n.taxRate, n.cf.f1], [21, "retail", 500000, "L1", "CAD", "tr1", "North"], "the rest comes along");
    ok(!n.taxExempt && !n.taxCert && !n.inactive && n.bill !== c.bill && n.cf !== c.cf, "no exemption, active, and its own details");
    ok(!ui.partyCopy && !foOpen("party-ar"), "the form closes");
    document.querySelector('#main [data-act="party-new"]').click(); eq(val("np-name"), "", "New customer starts blank"); document.querySelector('#main [data-act="party-cancel"]').click();
    show("payables"); document.querySelector('#main [data-act="party-copy"][data-id="pCopyV"]').click();
    ok(document.getElementById("np-ship-same").checked && val("np-terms-sel") === "30", "vendor details"); addParty("ap");
    const w = books.parties.find(p => p.name === "Copy source supply (copy)"); ok(w && w.kind === "vendor" && w.t1099 && w.f1099 === "misc" && !w.tin, "1099 setting copied, tax ID not");
    books.parties = orig; ui.partyMsg = null; ui.pInact = {}; ui.subView = {}; persist(); show("home");
  });

  test("a standard cost can be changed from the item window, on the first press of Save", () => {
    const x = items().find(i => i.code === "TEST-SKU-1"), old = x.cmh ? JSON.stringify(x.cmh) : "", ents = books.entries.slice();
    const q = stockByItem().get(x.id).q; ok(q > 0, "the item has stock");
    const change = std => {
      openItem(x.id); document.querySelector('#ledger [data-act="cm-edit"]').click();
      ui.view = "costing"; render();
      const m = document.querySelector('#cm-form [data-cm="cm"]'); ok(m, "the form opens");
      if (m.value !== "std"){ m.value = "std"; m.dispatchEvent(new Event("change", {bubbles:true})); }
      const box = document.querySelector('#cm-form [data-cm="std"]'), save = document.querySelector('[data-act="cm-save"]');
      box.value = std; box.dispatchEvent(new Event("input", {bubbles:true})); box.dispatchEvent(new Event("change", {bubbles:true}));
      ok(save.isConnected, "Save is still the same button after leaving the cost box");
      ok(/will be revalued/.test(document.getElementById("cm-reval").textContent), "says what happens to stock on hand");
      save.click();
    };
    change("7.25"); eq(cmOn(x, TODAY).std, 725, "standard set: " + cmState().msg);
    eq(Math.round(stockByItem().get(x.id).v), Math.round(q * 725), "stock revalued");
    change("8.10"); eq(cmOn(x, TODAY).std, 810, "changed again on the same day: " + cmState().msg);
    eq(Math.round(stockByItem().get(x.id).v), Math.round(q * 810), "stock revalued again");
    if (old) x.cmh = JSON.parse(old); else delete x.cmh; books.entries = ents; persist(); show("home");
  });

  test("invoices and bills can be copied", () => {
    const keepE = books.entries.slice(), post = D => { ui.doc = D; const c = docCheck(D); ok(!c.msg, "saves: " + c.msg); docSave(); const e = books.entries.find(x => x.id === ui.doc.id); ui.doc = null; ui.docDone = ""; return e; };
    const cust = pickParties("customer")[0], vend = pickParties("vendor")[0], it = items().find(i => i.code === "TEST-SKU-1");
    const exp = postable().find(a => CATS[a.cat].t === "expense" && !a.sub && !a.ic), inc = postable().find(a => CATS[a.cat].t === "income" && !a.sub && !a.ic);
    const b = newDoc("ap", vend.id); Object.assign(b, {no:"COPY-1", date:addDays(TODAY, -5), po:"PO-77", memo:"Monthly supplies"});
    Object.assign(b.lines[0], {t:itemLabel(it), q:"3", p:"4.25"}); Object.assign(b.lines[1], {a:exp.id, desc:"Freight", p:"12.00", bc:cust.id, bm:"10"});
    const be = post(b), bid = be.lines.find(l => l.bid).bid;
    ui.docFilter = ""; ui.docQ = "COPY-1"; show("documents"); document.querySelector(`#main [data-act="doc-copy"][data-id="${be.id}"]`).click(); ui.docQ = "";
    let D = ui.doc; eq([D.id, D.kind, D.party, D.no, D.date, D.due, D.po, D.memo], [null, "ap", vend.id, "", TODAY, "", "", "Monthly supplies"], "bill details");
    ok(/number/.test(docCheck(D).msg), "a bill needs its own number: " + docCheck(D).msg);
    eq(D.lines.filter(l => l.p).map(l => [l.q, l.p, l.desc]), [["3", "4.25", ""], ["1", "12.00", "Freight"]], "bill lines");
    ok(document.getElementById("doc-form") && /Copied from bill COPY-1/.test(document.getElementById("main").textContent), "the form opens and says where it came from");
    D.no = "COPY-1"; ok(docCheck(D).msg, "the original's number is refused"); D.no = "COPY-2";
    docCopy(be.id); ok(ui.doc === D && /Save or cancel/.test(ui.docDone), "one in progress is kept");
    const b2 = post(D); eq(entryAmt(b2), entryAmt(be), "same total"); ok(b2.lines.find(l => l.bid).bid !== bid, "billable on its own");
    ok(books.entries.includes(be) || books.entries.some(x => x.id === be.id && x.inv.no === "COPY-1"), "the original stays");
    const v = newDoc("ar", cust.id); v.date = addDays(TODAY, -3); v.po = "THEIRS"; Object.assign(v.lines[0], {a:inc.id, desc:"Design work", q:"1", p:"250.00"}); Object.assign(v.lines[1], {a:inc.id, desc:"Rebilled", p:"13.20", bfrom:bid});
    const ve = post(v); docView(ve.id); document.querySelector('#ledger [data-act="doc-copy"]').click();
    D = ui.doc; ok(D.no && D.no !== ve.inv.no && D.memo === "" && !D.po && D.date === TODAY, "invoice gets its own number, date and description");
    ok(!D.lines.some(l => l.bfrom) && /already billed/.test(ui.docDone), "billed expenses are unlinked and pointed out");
    const v2 = post(D); eq(v2.inv.due, dueFor(TODAY, cust), "due by the customer's terms"); eq(entryAmt(v2), entryAmt(ve), "same total on the invoice");
    cust.inactive = true; docCopy(ve.id); eq(ui.doc.party, "", "an inactive customer isn't filled in"); delete cust.inactive;
    ui.doc = null; ui.docDone = ""; books.entries = books.entries.filter(x => keepE.some(k => k.id === x.id)); persist(); show("home");
  });

  test("purchase orders and bills start at an item's standard cost, which can be typed over", () => {
    const x = items().find(i => i.code === "TEST-SKU-1"), old = x.cmh, vend = pickParties("vendor")[0], keepE = books.entries.slice();
    const y = {...x, id:"itStdB", code:"STD-B", name:"Second standard item", barcode:"", cmh:[{from:"2000-01-01", cm:"std", std:910}]}; books.items.push(y);
    x.cmh = [{from:"2000-01-01", cm:"std", std:475}];
    const type = (sel, v) => { const i = document.querySelector(sel); i.value = v; i.dispatchEvent(new Event("input", {bubbles:true})); i.dispatchEvent(new Event("change", {bubbles:true})); };
    try {
      const S = ordState(); S.tab = "po"; S.form = ordNew("po", vend.id); show("purchase-orders");
      type('#main [data-oi="0"] [data-ol="t"]', "TEST-SKU-1"); eq(S.form.lines[0].p, "4.75", "the order starts at standard");
      ok(/Standard 4\.75/.test(document.querySelector('#main [data-oi="0"]').textContent), "and shows it");
      type('#main [data-oi="0"] [data-ol="t"]', "STD-B"); eq(S.form.lines[0].p, "9.10", "another item brings its own cost");
      type('#main [data-oi="0"] [data-ol="p"]', "9.60"); type('#main [data-oi="0"] [data-ol="t"]', "TEST-SKU-1"); eq(S.form.lines[0].p, "9.60", "a typed cost is kept");
      S.form = null;
      ui.doc = newDoc("ap", vend.id); ui.doc.no = "STD-BILL"; show("documents"); type('#doc-form [data-di="0"] [data-dl="t"]', "TEST-SKU-1");
      eq(ui.doc.lines[0].p, "4.75", "the bill starts at standard");
      type('#doc-form [data-di="0"] [data-dl="q"]', "10"); type('#doc-form [data-di="0"] [data-dl="p"]', "5.00");
      eq(docCheck(ui.doc).msg, "", "ready with a changed cost"); docSave();
      const e = books.entries.find(b => b.inv && b.inv.no === "STD-BILL"); eq(e.lines.find(l => l.ppv).d, 250, "10 at 0.25 over standard is the variance");
      eq(e.lines.find(l => subOf(l.a) === "ap").c, 5000, "the vendor is owed the cost typed");
      x.cmh = [{from:"2000-01-01", cm:"fifo"}]; eq(buyCost(x, TODAY, 333), 333, "other items use the cost they did"); eq(stdCostHint(x, vend.id, TODAY), "", "with no standard shown");
    } finally {
      if (old) x.cmh = old; else delete x.cmh; books.items = books.items.filter(i => i !== y); ordState().form = null; ui.doc = null; ui.docDone = "";
      books.entries = books.entries.filter(b => keepE.some(k => k.id === b.id)); persist(); show("home");
    }
  });

  test("stock sold can post to its own account, with a clearing entry", () => {
    const keep = JSON.stringify(books.entries), keepA = books.accounts.slice(), keepD = {...invDefaults()}, x = mug(), inv = x.inv, B = id => balancesAt(TODAY)[id] || 0;
    const agree = w => { const v = Math.round([...stockByItem(TODAY).values()].reduce((t, s) => t + s.v, 0)), g = [...invAcctIds()].reduce((t, id) => t + B(id), 0); eq(g - gap, v, w); };
    const v0 = Math.round([...stockByItem(TODAY).values()].reduce((t, s) => t + s.v, 0)), gap = [...invAcctIds()].reduce((t, id) => t + B(id), 0) - v0;
    const set = (on, from) => { delete (ui.x ||= {}).isd; const S = isdState(); S.on = on; if (from) S.from = from; isdSave(); return isdState(); };
    try {
      ok(billFor(x.code, 10, 4.5, addDays(TODAY, -6)).e, "stock bought");
      const old = invFor("ar", x.code, 1, 20, addDays(TODAY, -5)).e, mid = invFor("ar", x.code, 2, 20, addDays(TODAY, -3)).e, out = e => books.entries.find(b => b.id === e.id).lines.find(l => l.auto === "out");
      const tot = [...invAcctIds()].reduce((t, id) => t + B(id), 0), ni = B(x.cogs);
      let R = set(true, addDays(TODAY, -4)); ok(!R.bad, R.msg);
      const sold = invDefaults().sold; ok(sold && sold !== inv && acctById(sold).cat === acctById(inv).cat, "an account beside the inventory account");
      eq([out(old).a, out(old).ia, out(mid).a, out(mid).ia], [inv, undefined, sold, inv], "only sales from the start date move");
      eq([[...invAcctIds()].reduce((t, id) => t + B(id), 0), B(x.cogs)], [tot, ni], "total inventory and cost of sales stay the same"); const cost = books.entries.filter(e => e.date >= addDays(TODAY, -4) && e.date <= TODAY).flatMap(e => e.lines).filter(l => l.auto === "cogs" && !l.rq).reduce((t, l) => t + l.d - l.c, 0); eq(B(sold), -cost, "the sold account holds the cost of what was sold since then");
      const s2 = invFor("ar", x.code, 1, 20, addDays(TODAY, -2)).e, cn = invFor("cn", x.code, 1, 20, addDays(TODAY, -1)).e, b2 = billFor(x.code, 1, 4.5, TODAY).e;
      eq([out(s2).a, cn.lines.find(l => l.auto === "in").a, b2.lines.find(l => l.qty > 0).a], [sold, sold, inv], "sales and returns there, purchases on inventory");
      agree("stock value equals both accounts together");
      const E = docFromEntry(s2); E.memo = "Changed"; ui.doc = E; docSave(); ui.doc = null; eq([out(s2).a, out(s2).ia], [sold, inv], "editing keeps it there");
      ok(set(true, addDays(TODAY, -4)).msg.startsWith("Nothing"), "no change, nothing saved");
      show("costing"); ok(/Total inventory/.test(document.getElementById("isd-panel").textContent), "the page shows both accounts");
      const soldAt = balancesAt(addDays(TODAY, -2))[sold], pa = B(inv); ok(soldAt < 0, "something to clear");
      let S = isdState(); S.date = addDays(TODAY, -2); isdClear(); ok(!isdState().bad, isdState().msg);
      const c = books.entries.find(e => e.isc); eq(balancesAt(addDays(TODAY, -2))[sold] || 0, 0, "cleared through the date"); eq(B(inv), pa + soldAt, "against the inventory account"); eq(c.date, addDays(TODAY, -2), "dated then");
      agree("still equal after clearing"); ok(![...untrackedByAcct(TODAY).keys()].includes(sold), "the clearing entry isn't unlinked stock");
      isdState().date = addDays(TODAY, -3); isdClear(); ok(isdState().bad && /already cleared/.test(isdState().msg), "can't clear earlier again");
      isdState().date = addDays(TODAY, 1); isdClear(); ok(isdState().bad, "or in the future");
      R = set(true, addDays(TODAY, -3)); ok(R.bad && /already cleared/.test(R.msg), "can't restart inside a cleared period");
      set(false); eq([out(s2).a, books.entries.find(b => b.id === cn.id).lines.find(l => l.auto === "in").a], [sold, inv], "turning off moves back only what wasn't cleared");
      eq(B(sold), 0, "nothing left on the sold account"); eq(out(invFor("ar", x.code, 1, 20, TODAY).e).a, inv, "new sales come off inventory"); agree("equal once off");
      const lk = books.lockDate; books.lockDate = addDays(TODAY, -1); R = set(true, addDays(TODAY, -1)); books.lockDate = lk; ok(R.bad && /closed/.test(R.msg), "can't start in a closed period");
    } finally {
      delete books.invSold; books.entries = JSON.parse(keep); books.accounts = keepA; books.invDefaults = keepD; delete ui.x.isd; ui.doc = null; ui.docDone = ""; persist(); show("home");
    }
  });

  test("a report's columns can be taken out and added, downloaded and kept in a custom report", async () => {
    const heads = () => rcolCols(rcolTables(document.getElementById("main"))[0]).map(c => c.key), press = s => document.querySelector("#main " + s).click();
    const tick = (name, on) => { const i = [...document.querySelectorAll("#col-panel [data-col-t]")].find(x => x.value === name); i.checked = on; i.dispatchEvent(new Event("change", {bubbles:true})); };
    const pick = (k, v) => { const s = document.querySelector(`#col-panel [data-col-add="${k}"]`); s.value = v; ok(s.value === v, `offers ${v}`); s.dispatchEvent(new Event("change", {bubbles:true})); };
    const wide = () => { const t = rcolTables(document.getElementById("main"))[0], w = tr => [...tr.cells].reduce((n, c) => n + c.colSpan, 0), n = w(rcolHead(t)); return [...t.rows].every(r => w(r) === n); };
    const cell = (label, i) => { const r = [...document.querySelectorAll("#main table.st tr")].find(x => x.cells[0].textContent.startsWith(label)); return r.cells[i].textContent.trim(); };
    const keepSv = books.savedViews, saveWas = saveFile, sv0 = ui.svCur;
    try {
      // General ledger: remove a column, add a detail
      reportDefaults(); ui.preset = ""; ui.from = addDays(TODAY, -60); ui.to = TODAY; ui.colOpen = ""; show("general-ledger"); const usual = heads();
      press('[data-act="col-open"]'); tick("Location", false); eq(heads(), usual.filter(h => h !== "Location"), "Location is gone"); ok(wide(), "every row is as wide as the headings");
      pick("what", "f:entry.doc"); press('[data-act="col-add"]'); eq(heads().slice(-1), ["Document no."], "a detail is added"); ok(wide(), "still lined up");
      const b = [...document.querySelectorAll("#main table.gl button[data-id]")].find(x => { const e = books.entries.find(y => y.id === x.dataset.id); return e && e.inv; });
      ok(b, "an invoice or bill is listed"); eq(b.closest("tr").lastElementChild.textContent, books.entries.find(e => e.id === b.dataset.id).inv.no, "with its number");
      let file = null; saveFile = async (n, blob) => { file = {n, text:await blob.text()}; return "ok"; };
      await glCsv(); const h = file.text.replace(/^\uFEFF/, "").split("\r\n")[0]; ok(!/Location/.test(h) && /Document no\./.test(h), "the download has the same columns: " + h);
      const o0 = heads(); press(`[data-act="col-mv"][data-k="Balance"][data-d="-1"]`); press(`[data-act="col-mv"][data-k="Balance"][data-d="-1"]`); eq(heads(), ["Date", "Entry", "Memo", "SKU", "Description", "Quantity", "Rate", "Name", "Department", "Balance", "Debit", "Credit", "Document no."], "Balance moves two places left"); ok(wide(), "lined up after moving");
      const cbRow = document.querySelector("#main table.gl tr.cb"), glI = heads().indexOf("Balance"), a0 = acctById((books.accounts.find(a => cbRow.parentElement.textContent.trim().startsWith(a.code + " ")) || {}).id); eq(rcolTx(rcolCell(cbRow, glI)), rcolTx(Object.assign(document.createElement("i"), {innerHTML:money(nat(a0, balancesAt(TODAY)[a0.id] || 0), false)})), "the closing balance is under Balance");
      rcolMoveTo("0", "Document no.", 0); eq(heads()[0], "Document no.", "an added column can go first"); ok(wide(), "spanning rows split"); tick("Location", true); eq(heads().indexOf("Location"), heads().indexOf("Name") + 1, "a column put back returns to its place"); tick("Location", false);
      await glCsv(); ok(/^\uFEFF?"?Document no/.test(file.text), "the download follows the order");
      ui.colsMem = {}; reportDefaults(); show("general-ledger"); ok(!heads().includes("Location"), "remembered next time");
      // Kept in a custom report, while the usual one goes back
      ui.svNew = {view:"general-ledger", name:"Column test"}; svSave(); const sv = books.savedViews.find(s => s.name === "Column test"); eq(sv.st.cols.t0.hide, ["Location"], "saved with the custom report");
      svReset("general-ledger"); ui.colOpen = "general-ledger"; render(); press('[data-act="col-reset"]'); eq(heads(), usual, "back to the usual columns");
      svOpen(sv.id); render(); ok(!heads().includes("Location") && heads().includes("Document no."), "the custom report keeps its own"); reportDefaults();
      // Profit and loss: dates of their own, and columns worked out from others
      ui.preset = ""; ui.from = fiscalYearOf(TODAY).start; ui.to = TODAY; ui.colOpen = "profit-and-loss"; show("profit-and-loss");
      const now = cell("Total revenue", 1); pick("what", "per:ly"); press('[data-act="col-add"]'); eq(cell("Total revenue", 1), now, "the first column is unchanged");
      ui.from = shiftDate(ui.from, -12); ui.to = shiftDate(TODAY, -12); const hold = rcolGet("profit-and-loss"); rcolPut("profit-and-loss", {}); render(); const ly = cell("Total revenue", 1);
      ui.from = fiscalYearOf(TODAY).start; ui.to = TODAY; rcolPut("profit-and-loss", hold); render(); eq(cell("Total revenue", 2), ly, "last year matches the report run for last year");
      pick("what", "c:diff"); pick("a", "Selected period"); pick("b", "Same period last year"); press('[data-act="col-add"]');
      const N = s => stValue(s) ? stValue(s).v : 0; eq(Math.round(N(cell("Total revenue", 3)) * 100), Math.round((N(now) - N(ly)) * 100), "the difference");
      pick("what", "c:share"); pick("a", "Selected period"); press('[data-act="col-add"]'); eq(cell("Total revenue", 4), "100.0%", "share of revenue"); ok(wide(), "lined up");
      eq(stRead().cols.length, 4, "the statement downloads read them"); press('[data-act="col-add"]'); ok(/Choose what to add/.test(document.getElementById("col-panel").textContent), "says what's missing");
      // Every report offers it, hides a column and adds one
      const bad = []; reportDefaults(); rcolPut("profit-and-loss", {});
      for (const v of Object.keys(VIEWS).filter(rcolCan)){
        ui.colOpen = v; show(v); if (!document.querySelector('#main [data-act="col-open"]') || !document.getElementById("col-panel")){ bad.push(v + ": no Columns"); continue; }
        const I = ui.colInfo.info[0]; if (!I) continue; const names = I.cols.filter((k, i) => k && !(I.first && !i)), n0 = heads().length; if (names.length < 2) continue;
        rcolPut(v, {t0:{hide:[names[0]], add:I.nums.length ? [{k:"c", v:"share", a:I.nums[0]}] : [], order:[...names].reverse()}}); render();
        if (heads().length !== n0 - 1 + (I.nums.length ? 1 : 0) || !wide() || heads().filter(h => names.includes(h)).join() !== names.slice(1).reverse().join()) bad.push(`${v}: ${heads().join("|")}`); rcolPut(v, {});
      }
      eq(bad, [], "reports that don't line up");
    } finally { saveFile = saveWas; for (const v of Object.keys(VIEWS)) if (rcolCan(v)) rcolPut(v, {}); localStorage.removeItem(rcolKey()); ui.colsMem = {}; ui.colOpen = ""; ui.svCur = sv0; if (keepSv) books.savedViews = keepSv.filter(s => s.name !== "Column test"); else delete books.savedViews; reportDefaults(); persist(); show("home"); }
  });

  test("purchase orders are under Inventory, and selecting one opens its preview", async () => {
    const v = pickParties("vendor")[0], loc = books.locations[0].id, dept = books.departments[0].id, keepO = orders().slice(), keepE = books.entries.slice();
    const y = {...items()[0], id:"itPoV", code:"PO-VIEW", name:"Preview item", barcode:"", unit:"", lots:false, serial:false, cmh:[{from:"2000-01-01", cm:"fifo"}]}; books.items.push(y);
    const o = {id:"poViewT", kind:"po", no:"PO-VIEW-1", party:v.id, date:TODAY, due:"", memo:"Ring the <bell>", loc, dept, lines:[{id:"l1", item:y.id, desc:y.name, q:10, p:250}], status:"open"};
    const go1 = async (sel, view) => { const b = document.querySelector(sel); ok(b, `no ${sel}`); b.click(); await until(() => ui.view === view, 3000); };
    const dlg = document.querySelector("#ledger"), side = id => [...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === id).getAttribute("aria-current");
    try {
      orders().push(o); persist();
      ok(!HUB_GROUPS.create.some(g => g.views.some(k => k === "orders:po" || k === "purchase-orders")), "not on the Create page");
      show("inventory-home"); await go1('#main .rep-open[data-view="purchase-orders"]', "purchase-orders");
      eq(document.querySelector("#main h1").textContent, "Purchase orders", "its own title"); eq(side("inventory-home"), "page", "Inventory is marked"); eq(document.querySelector("#main .page-crumb").dataset.view, "inventory-home", "with a link back to Inventory");
      ok(!document.querySelector('#main [data-act="ord-tab"]'), "no quotes or sales orders on it");
      document.querySelector('#main [data-act="po-view"][data-id="poViewT"]').click(); ok(dlg.open && /PURCHASE ORDER/.test(dlg.textContent) && /PO-VIEW-1/.test(dlg.textContent) && /25\.00/.test(dlg.textContent), "the preview");
      ok(dlg.textContent.includes("Ring the <bell>") && !dlg.querySelector("bell"), "text is escaped"); ok(!/Billed so far/.test(dlg.textContent), "nothing billed yet");
      dlg.querySelector('#po-acts [data-act="ord-close"]').click(); eq(o.status, "closed", "closed from the preview"); ok(dlg.open && /Closed/.test(dlg.querySelector("h2").textContent), "which stays open and says so");
      dlg.querySelector('#po-acts [data-act="ord-reopen"]').click(); eq(o.status, "open", "and reopened");
      dlg.querySelector('#po-acts [data-act="ord-edit"]').click(); ok(!dlg.open && ui.view === "purchase-orders" && document.querySelector("#ord-form"), "Edit opens the form on the same page"); ordState().form = null; render();
      poView(o.id); dlg.querySelector('#po-acts [data-act="ord-convert"]').click(); await until(() => ui.view === "documents", 3000); ok(!dlg.open, "Make bill closes the preview");
      ui.doc.no = "PO-VIEW-B"; ui.doc.lines[0].q = "4"; docSave(); const bill = books.entries.find(e => e.inv && e.inv.no === "PO-VIEW-B"); ok(bill, "a bill for part of it");
      poView(o.id); const row = [...dlg.querySelectorAll(".dv-pays")][0].querySelector("tbody tr"); eq([...row.cells].map(c => c.textContent), ["PO-VIEW", "10", "4", "6"], "ordered, billed and to bill");
      ok(!dlg.querySelector('#po-acts [data-act="ord-del"]'), "a part billed order can't be deleted");
      dlg.querySelector(`.dv-pays [data-act="doc-view"][data-id="${bill.id}"]`).click(); ok(/VENDOR BILL/.test(dlg.textContent), "its bill opens"); closeDlg("#ledger");
      eq(gsResults("PO-VIEW-1").flatMap(g => g.list).find(r => r.id === o.id).act, "po-view", "search opens the preview");
      ordState().tab = "po"; show("orders"); eq(ordState().tab, "qt", "Create opens on quotes"); eq([...document.querySelectorAll('#main [data-act="ord-tab"]')].map(b => b.dataset.v), ["qt", "so"], "with quotes and sales orders only"); eq(side("create"), "page", "under Create");
      const old = migrate({...structuredClone(books), v:9, favReports:["orders:po", "orders:qt"], roleDefs:[{id:"r1", name:"X", perms:{}, hide:["orders"]}]});
      eq(old.favReports, ["purchase-orders", "orders:qt"], "favourites follow"); eq(old.roleDefs[0].hide, ["orders", "purchase-orders"], "closed pages stay closed");
    } finally {
      closeDlg("#ledger"); ui.doc = null; ui.docDone = ""; ui.ord = null; books.orders = keepO; books.items = books.items.filter(i => i !== y);
      books.entries = books.entries.filter(b => keepE.some(k => k.id === b.id)); persist(); show("home");
    }
  });
  test("every amount in the general ledger opens what makes it up, and it adds up", () => {
    const dlg = document.querySelector("#ledger"), num = t => { const s = String(t).trim(); return s === "" || s === "–" ? 0 : Math.round(parseFloat(s.replace(/[^\d.]/g, "")) * 100) * (/^[(−-]/.test(s) ? -1 : 1); };
    const T = () => { const r = [...dlg.querySelectorAll("tr.tot td")]; return num(r[r.length - 1].textContent); }, press = b => { b.click(); return dlg; };
    const keep = [ui.gl, ui.loc, ui.dept]; ui.loc = ui.dept = "";
    try {
      const m = monthAt(TODAY).m, prev = monthMove(monthAt(TODAY), -1), ids = [books.accounts.find(a => a.sub === "ar").id, books.accounts.find(a => a.sub === "ap").id, books.accounts.find(a => !a.header && CATS[a.cat].pl && books.entries.some(e => e.date >= prev.start && e.lines.some(l => l.a === a.id))).id];
      ui.gl = {ids, label:"", from:prev.start, to:m.end, q:"", back:""}; show("general-ledger");
      const main = document.querySelector("#main"), n = main.querySelectorAll("table.gl .amt").length; ok(n > 10, "a ledger to look at");
      ok(![...main.querySelectorAll("table.gl tr")].flatMap(r => [...r.cells].slice(-3)).filter(c => c.matches("td.amt")).some(c => c.textContent.trim() && !c.querySelector('[data-act="gl-why"]')), "an amount that can't be selected");
      const bad = []; let seen = 0;
      for (const b of [...main.querySelectorAll('table.gl [data-act="gl-why"]')]){
        const k = b.dataset.w, want = num(b.textContent); if (/^[lb]\|/.test(k) && seen++ > 120) continue;
        press(b); if (!dlg.open){ bad.push(k + " didn't open"); continue; }
        if (k[0] === "l"){ const on = dlg.querySelectorAll("tr.glw-on"); if (on.length !== 1 || !on[0].textContent.includes(b.textContent.trim())) bad.push(k + " line not marked"); }
        else if (dlg.querySelector("tr.tot") ? T() !== want : want !== 0) bad.push(`${k}: ${T()} against ${want}`);
        closeDlg("#ledger");
      }
      eq(bad, [], "amounts that don't add up");
      const o = [...main.querySelectorAll('[data-w^="o|"]')].find(b => num(b.textContent)); press(o); const p = dlg.querySelector('[data-w^="p|"]'), pv = num(p.textContent); press(p); eq(T(), pv, "a period of the opening balance adds up");
      press(dlg.querySelector('[data-w^="l|"]')); ok(dlg.querySelector("tr.glw-on"), "down to one entry"); press(dlg.querySelector('[data-act="gl-why-back"]')); eq(T(), pv, "Back returns to the period"); press(dlg.querySelector('[data-act="gl-why-back"]')); ok(!dlg.querySelector('[data-act="gl-why-back"]') && /Opening balance/.test(dlg.querySelector("h2").textContent), "and to the start"); closeDlg("#ledger");
      ui.loc = books.locations[0].id; render(); const c = main.querySelector('[data-w^="e|"]'); if (c){ const w = num(c.textContent); press(c); eq(T(), w, "a location's closing balance adds up"); closeDlg("#ledger"); }
      const x = main.querySelector('[data-w^="l|"]'); if (x){ press(x); press(dlg.querySelector('[data-act="doc-view"], [data-je]')); ok(true); }
    } finally { closeDlg("#ledger"); dropDraft(); [ui.gl, ui.loc, ui.dept] = keep; show("home"); }
  });
  test("the general ledger shows the SKU, description, quantity and rate of item lines", () => {
    const x = mug(), keep = ui.gl, inv = books.entries.find(e => e.inv && e.inv.kind === "ar" && e.lines.some(l => l.item === x.id && l.auto === "cogs")); ok(inv, "an invoice for the item");
    const out = inv.lines.find(l => l.item === x.id && l.auto === "out"), cg = inv.lines.find(l => l.item === x.id && l.auto === "cogs"), sale = inv.lines.find(l => l.item === x.id && l.sq);
    ui.gl = {ids:[out.a, cg.a, sale.a], label:"", from:inv.date, to:inv.date, q:"", back:""}; show("general-ledger");
    const main = document.querySelector("#main"), heads = [...main.querySelectorAll("table.gl th")].map(t => t.textContent), at = n => heads.indexOf(n);
    eq(heads, ["Date", "Entry", "Memo", "SKU", "Description", "Quantity", "Rate", "Name", "Location", "Department", "Debit", "Credit", "Balance"], "the columns");
    const cells = l => { const b = main.querySelector(`[data-w="${glLineKey(inv, l)}"]`); return [...b.closest("tr").cells].map(c => c.textContent.trim()); };
    for (const [l, q] of [[out, out.qty], [cg, -out.qty], [sale, sale.sq]]){ const c = cells(l); eq([c[at("SKU")], c[at("Description")], c[at("Quantity")]], [x.code, x.name, fmtQty(q)], "the item and quantity"); ok(Math.abs(parseFloat(c[at("Rate")].replace(/,/g, "")) * Math.abs(q) * 100 - Math.abs(l.d - l.c)) <= Math.abs(q), "rate times quantity is the amount"); }
    ok([...main.querySelectorAll("table.gl tr")].every(r => [...r.cells].reduce((t, c) => t + c.colSpan, 0) === 13), "every row spans the columns");
    main.querySelector('[data-act="gl-item"]').click(); ok(document.querySelector("#ledger .item-view"), "the SKU opens the item"); closeDlg("#ledger");
    const save = saveFile, got = []; saveFile = async (n, b) => { got.push(b); return "ok"; }; try { glCsv(); } finally { saveFile = save; } ok(got.length === 1, "the CSV downloads");
    ui.gl.q = x.code.toLowerCase(); render(); ok(main.querySelectorAll('[data-act="gl-item"]').length >= 3, "search finds the SKU"); ui.gl = keep; show("home");
  });
  test("Back from a figure returns to the report it was opened from, with its dates and filters, at any depth", async () => {
    const press = b => { ok(b, "a button to press"); b.click(); }, q = s => document.querySelector(s), at = v => until(() => ui.view === v && location.hash === "#" + v, 3000), crumb = () => q("#main .page-crumb");
    const loc = books.locations[0].id, m = monthMove(monthAt(TODAY), -1), rep = () => q("#main .sheet, #main table").textContent;
    try {
      ui.view = "home"; go("home"); await at("home"); press(q('#tabs [data-view="reports"]')); await at("reports"); press(q('#main .rep-open[data-view="profit-and-loss"]')); await at("profit-and-loss");
      eq(crumb().textContent, "‹ Reports", "from the menu, the usual link");
      Object.assign(ui, {from:m.start, to:m.end, preset:"", loc, plView:"detail", nzOnly:true}); render(); const was = rep();
      press(q('#main [data-act="drill"]')); await at("general-ledger"); eq(crumb().textContent, "‹ Back to Profit & loss", "the ledger's way back"); ok(!q('#main [data-act="gl-back"]'), "one Back button only"); const label = ui.gl.label, gl = rep();
      const e = [...document.querySelectorAll('#main table.gl [data-act="edit"]')].find(b => !docOf(books.entries.find(x => x.id === b.dataset.id)));
      if (e){ press(e); await at("journal"); eq(crumb().textContent, "‹ Back to General ledger", "the entry's way back"); press(crumb()); await at("general-ledger"); eq(ui.gl.label, label, "the same activity"); eq(rep(), gl, "the same ledger"); }
      eq(crumb().textContent, "‹ Back to Profit & loss", "still knows where it came from"); press(crumb()); await at("profit-and-loss");
      eq([ui.from, ui.to, ui.loc, ui.nzOnly], [m.start, m.end, loc, true], "the dates and filters"); eq(rep(), was, "the same report"); eq(crumb().textContent, "‹ Reports", "and its usual link");
      press(q('#main [data-act="drill"]')); await at("general-ledger"); ui.loc = ""; history.back(); await at("profit-and-loss"); eq([ui.from, ui.loc], [m.start, loc], "the browser's Back does the same"); eq(rep(), was, "the same report again");
      press(q('#tabs [data-view="reports"]')); await at("reports"); press(q('#main .rep-open[data-view="ratios"]')); await at("ratios"); history.go(-2); await at("profit-and-loss"); eq([ui.from, ui.to, ui.loc], [m.start, m.end, loc], "even after opening another report");
      press(q('#main [data-act="drill"]')); await at("general-ledger"); go("journal"); await at("journal"); dropDraft(); ui.draft = newDraft(); render(); ui.draft.memo = "typed"; if (unsavedList().length){ const f = crumb(); if (f.dataset.act === "nav-back"){ press(f); ok(q('[data-act="leave-confirm"][data-back]'), "unsaved work is asked about"); press(q('[data-act="leave-confirm"]')); await at("general-ledger"); ok(!unsavedList().length, "and dropped"); } }
    } finally { closeDlg("#ledger"); dropDraft(); leaveModule(); reportDefaults(); go("home"); await at("home"); }
  });
  test("the chart of accounts and its download are in code order, whatever header an account is under", async () => {
    const h = books.accounts.find(a => a.header && a.cat === "exp-op") || books.accounts.find(a => a.header && CATS[a.cat].t === "expense"), keep = books.accounts.slice();
    try {
      books.accounts.push({id:"aOrd1", code:"99991", name:"Late code", cat:h.cat, parent:h.id}, {id:"aOrd2", code:"10001", name:"Early code", cat:h.cat, parent:h.id});
      show("accounts"); const codes = [...document.querySelectorAll("#accts-scroll tbody tr:not(.typehead)")].map(r => r.cells[0].textContent.trim());
      eq(codes.length, books.accounts.length, "every account is listed once"); eq(codes, [...codes].sort((a, b) => +a - +b), "by code"); eq(codes[codes.length - 1], "99991", "a high code comes last");
      const save = saveFile, got = []; saveFile = async (n, b) => { got.push(b); return "ok"; }; try { coaCsv(); } finally { saveFile = save; }
      const out = (await got[0].text()).split("\r\n").slice(1).map(l => l.split(",")[0]); eq(out, codes, "the download too");
    } finally { books.accounts = keep; show("home"); }
  });
  test("searching the chart of accounts lists the matching accounts", async () => {
    const h = books.accounts.find(a => a.header && acctKids(a.id).length > 1), k = acctKids(h.id)[0]; show("accounts");
    const codes = () => [...document.querySelectorAll("#accts-scroll tbody tr:not(.typehead)")].map(r => r.cells[0].textContent.trim());
    const type = async v => { const i = document.querySelector("[data-accq]"); i.focus(); i.value = v; i.dispatchEvent(new Event("input", {bubbles:true})); await until(() => ui.accQ === v && document.querySelector("[data-accq]") !== i, 3000); };
    await type(k.code); eq(codes(), [k.code], "by code"); eq(document.activeElement, document.querySelector("[data-accq]"), "typing can go on");
    await type(k.name.toUpperCase()); ok(codes().includes(k.code), "by name, in any case");
    await type(h.name); ok([h, ...acctLeaves(h)].every(a => codes().includes(a.code)), "a header's name lists what's under it");
    await type("zz <none>"); eq(codes(), [], "nothing matches"); ok(document.querySelector("#accts-scroll").textContent.includes("No account matches “zz <none>”"), "and says so");
    await type(""); eq(codes().length, books.accounts.length, "clearing it shows them all"); ui.accQ = "x"; leaveModule(); ok(!ui.accQ, "leaving the page clears it"); show("home");
  });
  test("a licensor's yearly minimum can be for the fiscal, calendar or a contract year", () => {
    const keepL = structuredClone(books.licensors || []), keepE = books.entries.slice(), keepI = books.items.slice(), keepC = structuredClone(books.calendar), keepA = books.accounts.slice(), v = vendor(), Df = invDefaults(), loc = books.locations[0].id, dept = books.departments[0].id;
    const Y = +TODAY.slice(0, 4), ar = books.accounts.find(a => a.sub === "ar").id, cust = pickParties("customer").find(p => p.channel !== "retail") || pickParties("customer")[0], ch = cust.channel; delete cust.channel;
    try {
      const yr = (L, d) => { const y = royYear(L, d); return [y.start, y.end]; };
      eq(yr({yr:"cal"}, "2025-08-09"), ["2025-01-01", "2025-12-31"], "a calendar year"); eq(yr({yr:"con", ym:"07-01"}, "2025-06-30"), ["2024-07-01", "2025-06-30"], "the last day of a contract year"); eq(yr({yr:"con", ym:"07-01"}, "2025-07-01"), ["2025-07-01", "2026-06-30"], "and the first of the next"); eq(yr({yr:"con", ym:"03-01"}, "2024-01-15"), ["2023-03-01", "2024-02-29"], "ending on a leap day");
      books.calendar = {type:"standard", startMonth:4, naming:"end"}; eq(yr({}, "2025-05-05"), ["2025-04-01", "2026-03-31"], "your fiscal year unless set");
      const x = {id:"iYr", code:"ROY-YR", name:"Year item", cat:"Test goods", coll:"Test line", desc:"x", lic:"lic", licensor:"Year Licensor", wr:10, rr:10, wholesale:100, price:200, inv:Df.inv, sales:Df.sales, cogs:Df.cogs}; books.items.push(x);
      (books.licensors ||= []).push({name:"Year Licensor", wr:10, rr:10, vendor:v.id, mg:100000});
      const sale = (id, date, amt) => books.entries.push({id, no:id, date, memo:"", inv:{kind:"ar", no:id, due:date}, lines:[{a:ar, d:amt, c:0, loc, dept, p:cust.id}, {a:Df.sales, d:0, c:amt, loc, dept, item:x.id, sq:1}]});
      sale("YR-1", `${Y - 2}-09-10`, 200000); sale("YR-2", `${Y - 1}-03-10`, 300000); sale("YR-3", `${Y - 1}-10-10`, 100000); sortEntries(books.entries); persist();
      const L = licRecord("Year Licensor"), plan = (f, t) => { const S = royState(); S.from = f; S.to = t; S.licensor = "Year Licensor"; return royData().plans[0]; };
      licYearSet("Year Licensor", "yr", "cal"); eq(L.yr, "cal", "set to the calendar year");
      let p = plan(`${Y - 1}-10-01`, `${Y - 1}-12-31`); eq([p.fyEarned, p.short], [40000, 60000], "calendar: 400.00 of sales royalties, 600.00 short");
      eq(plan(`${Y - 1}-10-01`, `${Y - 1}-12-30`).short, 0, "nothing before the year ends"); eq(plan(`${Y - 1}-12-01`, `${Y}-01-15`).short, 60000, "and found when the dates run past it, as with 4-4-5 periods");
      licYearSet("Year Licensor", "yr", "con"); licYearSet("Year Licensor", "m", "7"); eq([L.ym, royYearText(L)], ["07-01", "Contract year from July 1"], "a contract year from July 1");
      p = plan(`${Y - 1}-04-01`, `${Y - 1}-06-30`); eq([p.fyEarned, p.short], [50000, 50000], "contract: 500.00 of sales royalties, 500.00 short");
      L.start = `${Y - 1}-07-01`; eq(plan(`${Y - 1}-04-01`, `${Y - 1}-06-30`).short, 0, "no minimum for a year before the license began"); delete L.start;
      plan(`${Y - 1}-04-01`, `${Y - 1}-06-30`); royBook("Year Licensor"); const e = books.entries.find(z => z.roy && z.roy.lic === "Year Licensor"); eq([e.roy.short, e.roy.fy], [50000, `${Y - 2}-07-01`], "booked for that year"); eq(plan(`${Y - 1}-04-01`, `${Y - 1}-06-30`).amt, 0, "and only once");
      licYearSet("Year Licensor", "d", "31"); licYearSet("Year Licensor", "m", "2"); eq(L.ym, "02-28", "a day the month doesn't have moves to its last");
      show("licensors"); ok(/Contract year from February 28/.test(document.querySelector("#main").textContent), "the list says which year"); document.querySelector('#main [data-act="row-ed"][data-id="Year Licensor"]')?.click();
      const pk = document.querySelector('[data-licyr="yr"]'); if (pk){ pk.value = ""; pk.dispatchEvent(new Event("change", {bubbles:true})); const now = licRecord("Year Licensor"); eq([now.yr, now.ym], [undefined, undefined], "back to the fiscal year"); } else ok(false, "the year can be chosen in Edit");
    } finally { ui.rowEd = null; ui.licMsg = null; ui.roy = null; books.licensors = keepL; books.entries = keepE; books.items = keepI; books.calendar = keepC; books.accounts = keepA; if (ch) cust.channel = ch; persist(); show("home"); }
  });
  test("every report with dates has Last period", () => {
    const m = monthMove(monthAt(TODAY), -1), b = q => document.querySelector(`#main [data-preset="lastmonth"]${q || ""}`);
    try {
      for (const v of ["profit-and-loss", "balance-sheet", "cash-flow", "trial-balance"]){ reportDefaults(); show(v); b().click(); eq([ui.from, ui.to, ui.preset], [m.start, m.end, "lastmonth"], v); ok(b().classList.contains("on"), `${v}: marked`); }
      reportDefaults(); show("general-ledger"); b().click(); eq([ui.gl.from, ui.gl.to], [m.start, m.end], "general ledger");
      for (const [v, F] of [["sales-report", srState], ["inventory-ledger", invlState], ["royalty-report", royState], ["custom-report", () => crState().f]]){ reportDefaults(); show(v); b().click(); eq([F().from, F().to], [m.start, m.end], v); ok(b().classList.contains("on"), `${v}: marked`); }
      reportDefaults(); show("inventory-valuation"); b().click(); eq(ivalState().asOf, m.end, "inventory valuation, as of its last day");
      for (const s of ["receivables", "payables"]){ show(s); ok(b(), `${s} has it`); }
      reportDefaults(); setPreset("lastmonth"); const st = svCapture("profit-and-loss"); eq(st.preset, "lastmonth", "a custom report keeps it as last period, so it moves on"); ok(/Last period/.test(svDescribe({view:"profit-and-loss", st})), "and says so");
    } finally { ui.crp = null; reportDefaults(); show("home"); }
  });
  test("royalty report: SKU, customer and ship to columns, and Already booked opens its bills", () => {
    const T = n => addDays(TODAY, n), p = partyById(state.inv.pid), S = royState(), keep = {bill:p.bill, ship:p.ship}, old = books.entries.filter(e => e.ship).map(e => [e, e.ship]), $ = q => document.querySelector("#main " + q);
    const heads = () => [...$("table.roy").tHead.rows[0].cells].map(c => c.textContent), wide = () => [...$("table.roy").rows].map(r => [...r.cells].reduce((t, c) => t + c.colSpan, 0));
    try {
      p.bill = {street:"1 Bill St", city:"Austin", state:"TX", zip:"78701", country:"US"}; p.ship = {street:"9 Dock Rd", city:"Reno", state:"NV", zip:"89501", country:"US"};
      for (const [e] of old) delete e.ship; // as invoices were before they kept their address
      Object.assign(S, {from:T(10), to:T(45), licensor:"Test Licensor", detail:false, byItem:false, bk:""}); show("royalty-report");
      eq(heads(), ["SKU", "Item", "Channel", "Customer", "Ship to", "Units", "Net sales", "Rate", "Royalty"], "its columns");
      const r = [...$("table.roy").tBodies[0].rows].find(x => x.cells[0].textContent === "TEST-ROY"); eq([r.cells[3].textContent, r.cells[4].textContent], [p.name, "9 Dock Rd, Reno, NV 89501, US"], "the customer and where it ships");
      ok(wide().every(n => n === 9), "every row is as wide as the headings: " + wide());
      const tots = () => [...document.querySelectorAll("#main table.roy tr.tot")].length; eq(tots(), 1, "one licensor: its total isn't repeated"); S.licensor = ""; show("royalty-report"); ok(royData().groups.length < 2 || tots() === royData().groups.length + 1, "several: a grand total too"); S.licensor = "Test Licensor";
      const roy = royData().T.roy; S.detail = true; show("royalty-report"); ok(wide().every(n => n === 9), "with invoice lines too"); ok($(".roy-line").textContent.includes("9 Dock Rd"), "invoice lines say where it shipped");
      const one = royData().groups[0].list[0].lines[0].e; one.ship = {street:"5 Pier Rd", city:"Boston", state:"MA", zip:"02110", country:"US"};
      ok(royData().groups[0].list.some(r => r.ship === "5 Pier Rd, Boston, MA 02110, US") && royData().groups[0].list.some(r => /9 Dock Rd/.test(r.ship)), "sales shipped to another address get a row of their own"); eq(royData().T.roy, roy, "with the same royalties"); delete one.ship;
      delete p.ship; eq(shipOfDoc(one, p), "1 Bill St, Austin, TX 78701, US", "no ship to address means the bill to one");
      const D = royTable(); for (const t of [D.rows, D.lines]) ok(t[0].includes("Ship to") && t[1].length === t[0].length, "the downloads have it");
      S.detail = false; S.byItem = true; show("royalty-report"); eq(heads().length, 7, "customers combined"); ok(wide().every(n => n === 7), "still lined up"); eq(royData().T.roy, roy, "the same royalties");
      const P = royData().plans[0]; ok(P.bookedEs.length > 1, "bills and a credit"); $('[data-act="roy-booked"]').click();
      const box = $("#roy-booked"); eq(box.querySelectorAll("tbody tr").length, P.bookedEs.length, "each one listed"); eq(box.querySelector("tfoot tr").lastElementChild.textContent, money(P.booked, false), "adding up to what's booked");
      eq(box.querySelector("tbody button").dataset.id, P.bookedEs[0].id, "each opens its bill"); box.querySelector(".ent-head button").click(); ok(!$("#roy-booked"), "Close closes it");
    } finally { for (const [e, a] of old) e.ship = a; Object.assign(p, keep); if (!keep.ship) delete p.ship; if (!keep.bill) delete p.bill; ui.roy = null; }
  });
  test("invoices keep the address they shipped to when the customer moves, or one typed for that invoice", async () => {
    const loc = state.item.loc, dept = books.departments[0].id, inc = postable().find(a => baseCat(a.cat) === "income-rev" && !a.sub), A = (street, zip) => ({street, city:"Reno", state:"NV", zip, country:"US"}), keepTz = books.taxZip;
    const c = {id:"pShip", kind:"customer", name:"Moving Shop (test)", terms:30, email:"shop@example.com", channel:"ws", bill:A("1 Old St", "89501")}; books.parties.push(c); persist();
    const mk = (no, f) => { const D = newDoc("ar", "pShip"); D.no = no; D.loc = loc; D.dept = dept; D.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"Goods", q:"1", p:"100"}]; if (f) f(D); eq(docCheck(D).msg, "", no); ui.doc = D; docSave(); ui.doc = null; return books.entries.find(x => sameDoc(x, "ar", no)); };
    const at = e => shipOfDoc(books.entries.find(x => x.id === e.id)), set = (k, v) => { const i = document.querySelector(`[data-dship="${k}"]`); i.value = v; i.dispatchEvent(new Event("input", {bubbles:true})); i.dispatchEvent(new Event("change", {bubbles:true})); };
    try {
      const one = mk("SHIP-1"); eq(at(one), "1 Old St, Reno, NV 89501, US", "the customer's address when it was saved");
      c.bill = A("2 New St", "89502"); persist(); eq(at(one), "1 Old St, Reno, NV 89501, US", "it stays when the customer moves"); ok(docPaperHtml(docViewData(one.id)).includes("1 Old St"), "and prints under Ship to");
      ui.doc = docFromEntry(one); ui.doc.memo = "Changed"; docSave(); eq(at(one), "1 Old St, Reno, NV 89501, US", "editing the invoice keeps it"); ui.doc = null;
      const two = mk("SHIP-2"); eq(at(two), "2 New St, Reno, NV 89502, US", "new invoices take the new address"); ok(!docPaperHtml(docViewData(two.id)).includes("Ship to"), "the same as bill to isn't printed twice");
      // Typed for one invoice, on the form.
      books.taxZip = {rows:{"10001":{st:"NY", name:"NYC", parts:[{name:"NY State", rate:4}]}}, file:"", at:""};
      ui.doc = newDoc("ar", "pShip"); const D = ui.doc; D.no = "SHIP-3"; D.loc = loc; D.dept = dept; D.lines = [{...blankDocLine({loc, dept}), a:inc.id, desc:"Goods", q:"1", p:"100"}]; delete D.lines[0].tax; show("documents");
      ok(/2 New St/.test(document.querySelector(".doc-ship").textContent), "the form says where it ships"); document.querySelector('[data-act="doc-ship-edit"]').click(); ok(/ship to address: the street/.test(docCheck(D).msg), "a blank address can't be saved");
      const st = document.querySelector('[data-dship="street"]'); set("street", "7 Pier Ave"); set("city", "New York"); set("state", "NY"); set("zip", "10001"); set("country", "US"); ok(st.isConnected, "leaving a box doesn't redraw the form");
      eq(lineTaxId(D, D.lines[0]), "zip-10001", "sales tax follows the address it ships to"); eq(docCheck(D).msg, "", "complete"); document.querySelector("#doc-save").click(); const three = books.entries.find(x => sameDoc(x, "ar", "SHIP-3")); eq(at(three), "7 Pier Ave, New York, NY 10001, US", "kept on the invoice"); eq(c.bill.street, "2 New St", "the customer is unchanged");
      eq([...shipUsed(newDoc("ar", "pShip")).keys()], ["7 Pier Ave, New York, NY 10001, US"], "offered next time"); eq(recFromEntry(three).ship.street, "7 Pier Ave", "repeating it keeps the address");
      ui.doc = null; docCopy(three.id); eq((ui.doc.ship || {}).street, "7 Pier Ave", "a copy ships to the same place"); ui.doc = docFromEntry(three); ui.doc.party = "pShip"; X.act["doc-ship-cust"](); docSave(); eq(at(three), "2 New St, Reno, NV 89502, US", "back to the customer's address"); ui.doc = null;
      // Older invoices, and ones added other ways.
      const e2 = books.entries.find(x => x.id === two.id); delete e2.ship; persist(); eq(at(two), "2 New St, Reno, NV 89502, US", "an older invoice uses the address now"); ui.doc = docFromEntry(e2); docSave(); ui.doc = null; ok(!books.entries.find(x => x.id === two.id).ship, "editing an older one doesn't guess");
      const cp = JSON.parse(JSON.stringify(e2)); Object.assign(cp, {id:"shipImp", no:nextJeNo(), inv:{...cp.inv, no:"SHIP-4"}}); books.entries.push(cp); sortEntries(books.entries); persist(); eq((books.entries.find(x => x.id === "shipImp").ship || {}).street, "2 New St", "one added another way is stamped when first saved");
      eq(crFields("docs").find(f => f.k === "ship").get({e:three, p:c}).slice(0, 4), "7 Pi", "a custom report column");
    } finally { ui.doc = null; ui.docDone = ""; books.taxZip = keepTz; c.inactive = true; persist(); show("home"); }
  });
  test("item reports have a SKU column of its own", () => {
    const wide = t => [...t.rows].map(r => [...r.cells].reduce((n, c) => n + c.colSpan, 0));
    for (const [v, set] of [["sales-report", () => { srState().by = "item"; srState().from = "2000-01-01"; srState().to = addDays(TODAY, 60); }], ["inventory-valuation", () => { ivalState().by = "item"; ivalState().asOf = addDays(TODAY, 60); }], ["inventory-ledger", () => { invlState().from = "2000-01-01"; invlState().to = addDays(TODAY, 60); }], ["demand-plan", () => { dpState().only = false; }]]){
      reportDefaults(); set(); show(v); const t = [...document.querySelectorAll("#main table")].find(x => x.querySelector('[data-act="item-open"]')); ok(t, v + " has items");
      const h = [...t.tHead.rows[0].cells].map(c => c.textContent), w = wide(t); ok(h.includes("SKU"), v + ": " + h); ok(w.every(n => n === h.length), v + " rows line up: " + [...new Set(w)]);
    }
    srState().by = "cat"; show("sales-report"); ok(!/SKU/.test(document.querySelector("#main thead").textContent), "not when grouped by category");
    const F = crFields("lines"), r = {e:{lines:[]}, l:{item:mug().id}}; eq(["sku", "itemn"].map(k => F.find(f => f.k === k).get(r)), [mug().code, mug().name], "the custom report has SKU and Item name");
    reportDefaults(); show("home");
  });
  test("Budgets is its own section: budgets, scenarios and budget vs actual", async () => {
    show("home"); const side = [...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === "budgets-home"); ok(side, "no Budgets in the sidebar");
    side.click(); await until(() => ui.view === "budgets-home", 3000);
    eq([...document.querySelectorAll("#main .rep-open")].map(c => c.dataset.view).sort(), ["budget-scenarios", "budgets", "forecasts", "profit-and-loss:budget"], "its cards");
    for (const v of ["budgets", "forecasts", "budget-scenarios"]){
      show(v); ok(document.querySelector("#main .page-crumb") && document.querySelector("#main .page-crumb").dataset.view === "budgets-home", `${v}: no link back to Budgets`);
      ok([...document.querySelectorAll("#tabs .side-item")].find(b => b.dataset.view === "budgets-home").getAttribute("aria-current") === "page", `${v}: Budgets not marked`);
    }
    show("budgets-home"); document.querySelector('#main .rep-open[data-view="profit-and-loss:budget"]').click(); await until(() => ui.view === "profit-and-loss", 3000);
    eq(ui.cmp, "bud", "Budget vs actual opens the P&L compared with the budget");
    ok(!TAB_MENUS.find(m => m.id === "settings").views.includes("budgets"), "Budgets is still under Settings");
    ok(isReport("budget-scenarios"), "budget scenarios still open like a report"); reportDefaults(); show("home");
  });
  /* ---------- Landed costs and case packs ---------- */
  test("landed costs add freight to the stock still on hand and the rest to cost of sales", () => {
    const v = vendor(), c = customer(), Df = invDefaults(), loc = state.item.loc;
    const mk = (code, name) => { const x = {id:"i" + uid(), code, name, cat:itemCatAdd("Test goods"), desc:name, lic:"non", coll:itemCollAdd("Test line"), wholesale:2000, price:3000, unit:"", reorder:null, inv:Df.inv, sales:Df.sales, cogs:Df.cogs}; items().push(x); return x; };
    const x1 = mk("LC-SKU-1", "Landed test lamp"), x2 = mk("LC-SKU-2", "Landed test shade"); persist();
    const bill = (no, lines) => { const D = newDoc("ap", v.id); D.no = no; D.loc = loc; D.lines = lines.map(l => ({...blankDocLine({loc, dept:D.dept}), ...l})); eq(docCheck(D).msg, "", `bill ${no}`); ui.doc = D; docSave(); ui.doc = null; return books.entries.find(e => e.inv && e.inv.kind === "ap" && e.inv.no === no); };
    const b1 = bill("LC-B1", [{t:x1.code, q:"10", p:"10.00"}]), b2 = bill("LC-B2", [{t:x2.code, q:"30", p:"5.00"}]);
    const D = newDoc("ar", c.id); D.loc = loc; D.lines = [{...blankDocLine({loc, dept:D.dept}), t:x1.code, q:"4", p:"20"}]; eq(docCheck(D).msg, "", "the invoice"); ui.doc = D; docSave(); ui.doc = null;
    const fr = acctEnsure("Freight in", "exp-cogs");
    const fb = bill("LC-FREIGHT", [{a:fr.id, q:"1", p:"50.00", desc:"Freight"}]);
    const val = id => { const s = stockByItem().get(id); return s ? Math.round(s.v) : 0; };
    eq([val(x1.id), val(x2.id)], [6000, 15000], "stock before the landed costs");
    show("landed-costs"); const S = lcSt(); S.tab = "new"; S.f = lcBlank(); render();
    ok(lcBills().some(e => e.id === fb.id), "the freight bill isn't offered under Fill from a bill");
    lcFill(fb.id); eq(S.f.costs.map(k => [k.a, parseMoney(k.amt)]), [[fr.id, 5000]], "the costs filled from the bill");
    S.f.recs = {[b1.id]:true, [b2.id]:true};
    const P = lcPlan(S.f); eq(P.err, "", "the plan's problem");
    eq(P.rows.map(r => r.lc), [2000, 3000], "split by value: 100.00 and 150.00 of 250.00");
    S.f.by = "qty"; eq(lcPlan(S.f).rows.map(r => r.lc), [1250, 3750], "split by quantity: 10 and 30 of 40 units"); S.f.by = "value";
    const keep = S.f.date; S.f.date = addDays(b1.date, -1); ok(/after this/.test(lcPlan(S.f).err), "dated before a receipt: " + lcPlan(S.f).err); S.f.date = keep;
    render(); ok(/How it’s split/.test(mainText()) && /20\.00/.test($("#lc-preview").textContent), "the preview");
    lcSave(); eq(S.bad, false, "posting: " + S.msg);
    const e = books.entries.find(z => z.lc && z.lc.recs.includes(b1.id)); ok(e, "the landed cost entry");
    const ln = (item, auto) => e.lines.find(l => l.item === item && l.auto === auto);
    eq([ln(x1.id, "lc").d, ln(x1.id, "lcc").d], [1200, 800], "6 of 10 lamps on hand take 12.00, the 4 sold 8.00 to cost of sales");
    eq([ln(x2.id, "lc").d, ln(x2.id, "lcc").d], [3000, 0], "every shade is on hand");
    eq([val(x1.id), val(x2.id)], [7200, 18000], "stock with the landed costs");
    eq(sumBal(balancesAt("9999-12-31"), a => a.id === fr.id) , 0, "Freight in is back to nothing");
    let sv = 0; for (const s of stockSums().values()) sv += s.v;
    eq(Math.round(sv), sumBal(balancesAt("9999-12-31"), a => new Set(books.items.map(x => x.inv)).has(a.id)), "stock at cost against the inventory accounts");
    eq(badChecks(), [], "serious problems");
    eq(lcBillLeft(fb).length, 0, "the freight bill still has costs left");
    const D2 = newDoc("ar", c.id); D2.loc = loc; D2.lines = [{...blankDocLine({loc, dept:D2.dept}), t:x1.code, q:"6", p:"20"}]; ui.doc = D2; docSave(); ui.doc = null;
    const inv2 = books.entries.filter(z => z.inv && z.inv.kind === "ar" && z.lines.some(l => l.item === x1.id && l.sq === 6)).pop();
    eq(inv2.lines.filter(l => l.auto === "cogs").reduce((t, l) => t + l.d - l.c, 0), 7200, "the last 6 lamps leave at 12.00 each");
    S.tab = "hist"; render(); ok(mainText().includes(e.lc.no), "the posted list");
    const b = document.createElement("button"); b.dataset.id = e.id; b.dataset.armed = "1"; lcDelete(b); if (books.entries.includes(e)) lcDelete(b);
    ok(!books.entries.includes(e), "deleting it"); eq(val(x2.id), 15000, "the shades are back at their cost");
    eq(badChecks(), [], "serious problems after deleting");
    S.tab = "new"; show("home");
  });
  test("case packs: lines in cases save single units, and price and quantity follow the pack", () => {
    const v = vendor(), c = customer(), Df = invDefaults(), loc = state.item.loc;
    const x = {id:"i" + uid(), code:"PK-SKU-1", name:"Pack test mug", cat:itemCatAdd("Test goods"), desc:"Mugs sold by the case", lic:"non", coll:itemCollAdd("Test line"), wholesale:250, price:500, unit:"", reorder:null, inv:Df.inv, sales:Df.sales, cogs:Df.cogs};
    items().push(x);
    ok(pkParse("Case", x).err, "a pack with no size is accepted"); ok(pkParse("Case:1", x).err, "a pack of one is accepted"); ok(pkParse("Case:24, case:12", x).err, "two packs with one name");
    x.packs = pkParse("Case:24, Inner:6", x).packs; x.pkBuy = "Case"; x.pkSell = "Case"; persist();
    eq(x.packs, [{u:"Case", n:24}, {u:"Inner", n:6}], "the packs");
    // A purchase order in cases
    const S = ordState(); S.tab = "po"; S.form = ordNew("po", v.id); S.form.loc = loc; S.form.lines = [{t:x.code, a:"", desc:"", q:"", p:""}];
    ordPickItem(0); const r = S.form.lines[0]; eq(r.pk, {u:"Case", n:24}, "the buying pack is chosen when the item is picked");
    r.q = "2"; r.p = "48.00"; ordSave(); eq(S.msg, "", "the purchase order");
    const o = orders().filter(z => z.kind === "po").pop();
    eq([o.lines[0].q, o.lines[0].pp, Math.round(o.lines[0].p * 24), ordTotal(o)], [48, 4800, 4800, 9600], "saved as 48 units at 2.00, 48.00 a case");
    ok(/2 × Case of 24/.test(pkQtyText(o.lines[0].pk, o.lines[0].q)), "quantity on the PDF");
    ordConvert(o.id); const B = ui.doc; B.no = "PK-BILL-1";
    eq([B.lines[0].q, B.lines[0].p, B.lines[0].pk && B.lines[0].pk.n], ["2", "48", 24], "the bill starts in cases");
    eq(poMatchMsg(B), "", "the bill matches the order"); eq(docCheck(B).msg, "", "the bill"); const q0 = stockQ(x.id, loc); docSave(); ui.doc = null;
    eq(stockQ(x.id, loc) - q0, 48, "48 units into stock"); eq(ordStatus(o), "done", "the purchase order is done");
    const be = books.entries.find(z => z.inv && z.inv.no === "PK-BILL-1"), sl = be.lines.find(l => l.item === x.id && l.qty > 0);
    eq([sl.qty, sl.d, sl.pk && sl.pk.u], [48, 9600, "Case"], "the stock line");
    const back = docFromEntry(be); eq([back.lines[0].q, back.lines[0].p, back.lines[0].pk.u], ["2", "48.00", "Case"], "opened again in cases");
    eq(docViewData(be.id).lines[0].qty, "2 × Case of 24", "the bill preview's quantity"); eq(docViewData(be.id).lines[0].price, "48.00", "the bill preview's price per case");
    // An invoice: picking the item fills the price for a case; switching to single mugs divides it
    const D = newDoc("ar", c.id); D.loc = loc; ui.doc = D; show("documents");
    D.lines[0].t = x.code; const ti = document.querySelector('#doc-form tr[data-di="0"] [data-dl="t"]'); ti.value = x.code; ti.dispatchEvent(new Event("change", {bubbles:true}));
    const ir = ui.doc.lines[0]; eq([ir.pk && ir.pk.u, ir.p], ["Case", centsToInput(itemSellPrice(x, c.id, 24, D.date) * 24)], "the selling pack and its price");
    ir.q = "1"; render();
    const sel = document.querySelector('#doc-form tr[data-di="0"] select[data-pk="doc"]'); ok(sel, "the pack choice on the line"); sel.value = ""; sel.dispatchEvent(new Event("change", {bubbles:true}));
    eq([ui.doc.lines[0].pk, ui.doc.lines[0].p], [undefined, centsToInput(itemSellPrice(x, c.id, 1, D.date))], "single mugs at the single price");
    const sel2 = document.querySelector('#doc-form tr[data-di="0"] select[data-pk="doc"]'); sel2.value = "Inner"; sel2.dispatchEvent(new Event("change", {bubbles:true}));
    ui.doc.lines[0].q = "3"; ui.doc.lines[0].p = "15.00"; eq(docCheck(ui.doc).msg, "", "the invoice"); docSave(); ui.doc = null;
    const ie = books.entries.filter(z => z.inv && z.inv.kind === "ar" && z.lines.some(l => l.item === x.id)).pop(), il = ie.lines.find(l => l.item === x.id && l.sq > 0);
    eq([il.sq, il.c, il.pk.u], [18, 4500, "Inner"], "3 inners of 6 sold as 18 mugs for 45.00");
    eq(stockQ(x.id, loc) - q0, 30, "stock left"); eq(badChecks(), [], "serious problems");
    // The reorder list rounds up to whole cases and orders in cases
    x.reorder = 40; x.reorderQty = 30; persist();
    const rr = roRows().find(z => z.x.id === x.id); ok(rr, "on the reorder list"); eq(rr.sug, 48, "30 rounds up to two cases");
    x.reorder = null; delete x.reorderQty; persist(); show("home");
  });
  test("sales orders keep a ship to address: typed for the order, carried to its invoice, packing slip and drop ship", () => {
    const c = customer(), v = vendor(), S = ordState(), loc = state.item.loc, x = itemById(state.item.id);
    S.tab = "so"; S.form = ordNew("so", c.id); S.form.loc = loc; S.form.lines = [{t:x.code, a:"", desc:"", q:"1", p:"12"}];
    show("orders"); ok(/Ship to/.test($("#ord-form").textContent) && $("#ord-form").textContent.includes(shipText(shipOfParty(c))), "the form shows the customer's address");
    document.querySelector('#ord-form [data-act="ord-ship-edit"]').click();
    ok(document.querySelector('#ord-form [data-oship="street"]'), "the address boxes");
    ordSave(); ok(/street|ZIP|city/i.test(S.msg), "an empty typed address is accepted: " + S.msg);
    Object.assign(S.form.ship, {street:"9 Harbour Road", city:"Portland", state:"OR", zip:"97201", country:"United States"}); S.msg = "";
    ordSave(); eq(S.msg, "", "saving the sales order");
    const o = orders().filter(z => z.kind === "so").pop();
    eq([o.ship.street, o.ship.zip, !!o.ship.own], ["9 Harbour Road", "97201", true], "the order keeps the typed address");
    S.form = ordToForm(o); render(); ok($("#ord-form").textContent.includes("9 Harbour Road"), "opened again with it"); S.form = null;
    eq(ordShipLines(o), [c.name, ...addrLines(o.ship)], "the name and address goods go to");
    // A packing slip and a drop-ship purchase order go to it
    fulOpen(o.id); const F = fulState(); F.form.rows.forEach(r => r.q = "1");
    X.act["ful-save"] ? X.act["ful-save"]() : null;
    const sh = ships().filter(s => s.so === o.id).pop(); ok(sh, "the shipment"); ok(fulSlipHtml(sh).includes("9 Harbour Road"), "the packing slip's address");
    // The invoice made from it starts with the address
    ordConvert(o.id); const D = ui.doc; eq(D.ship && D.ship.street, "9 Harbour Road", "the invoice's ship to");
    eq(docCheck(D).msg, "", "the invoice"); docSave(); ui.doc = null;
    const e = books.entries.filter(z => z.inv && z.inv.kind === "ar" && z.lines.some(l => l.sol && l.sol.startsWith(o.id))).pop();
    eq(e && e.ship && e.ship.street, "9 Harbour Road", "the invoice keeps it");
    // Drop ship: a second order with the customer's address, shipped by a vendor to a typed one
    S.form = ordNew("so", c.id); S.form.loc = loc; S.form.lines = [{t:x.code, a:"", desc:"", q:"2", p:"12"}]; ordSave();
    const o2 = orders().filter(z => z.kind === "so").pop(); eq(shipText(o2.ship), shipText(shipOfParty(c)), "a new order keeps the customer's address");
    o2.ship = {street:"1 Pier Lane", city:"Salem", zip:"97301", country:"United States", own:true}; persist();
    const po = {id:uid(), kind:"po", no:"PO-SHIPTEST", party:v.id, date:TODAY, due:"", memo:"", loc, dept:o2.dept, status:"open", ds:o2.id, lines:[{item:x.id, desc:x.name, q:2, p:500, id:"l" + uid(), dsl:o2.id + ":" + o2.lines[0].id}]};
    orders().push(po); persist();
    ok(poPaperHtml(po).includes("1 Pier Lane"), "the drop-ship purchase order's address");
    ok(vpHtml(v.id).includes("1 Pier Lane"), "the vendor portal's drop-ship address");
    // A quote made into a sales order keeps its address
    S.form = ordNew("qt", c.id); S.form.loc = loc; S.form.lines = [{t:x.code, a:"", desc:"", q:"1", p:"12"}]; S.form.shipEd = true; S.form.ship = {own:true, street:"5 Quote St", city:"Bend", zip:"97701", country:"United States"}; ordSave(); eq(S.msg, "", "the quote");
    const q = orders().filter(z => z.kind === "qt").pop(); soFromQuote(q.id); eq(ordById(q.soId).ship.street, "5 Quote St", "the sales order from the quote");
    // An order from before this was kept uses the customer's address
    const old = {...o2, id:uid(), no:"SO-OLDSHIP"}; delete old.ship; eq(ordShipLines(old), [c.name, ...(partyShipLines(c).length ? partyShipLines(c) : addrLines(c.bill))], "an older order");
    books.orders = orders().filter(z => ![po.id, o2.id, q.id, q.soId].includes(z.id)); persist(); show("home");
  });
  test("vendor scorecard: on time, lead time, short, overdue and cost billed over the purchase order, by hand", () => {
    const v0 = vendor(), x = itemById(state.item.id), loc = state.item.loc, S = ordState();
    const v = {...JSON.parse(JSON.stringify(v0)), id:"p" + uid(), name:"Scorecard Test Supplies"}; books.parties.push(v); persist();
    const lock = lockDate(), d0 = lock && addDays(lock, 1) > addDays(TODAY, -20) ? addDays(lock, 1) : addDays(TODAY, -20);
    const po = (q, due) => { S.tab = "po"; S.form = ordNew("po", v.id); S.form.loc = loc; S.form.date = d0; S.form.due = due; S.form.lines = [{t:x.code, a:"", desc:"", q:String(q), p:"5"}]; ordSave(); eq(S.msg, "", "the purchase order"); return orders().filter(z => z.kind === "po").pop(); };
    const bill = (o, no, date, q, p) => { ordConvert(o.id); const D = ui.doc; D.no = no; D.date = date; D.lines[0].q = String(q); D.lines[0].p = p; const r = poMatch(D); if (r && r.diffs.length) D.matchOk = r.sig; eq(docCheck(D).msg, "", `bill ${no}`); docSave(); ui.doc = null; };
    const A = po(10, addDays(d0, 2)), B = po(5, addDays(d0, 2)), C = po(8, addDays(d0, 5));
    bill(A, "VSC-1", addDays(d0, 1), 6, "5.00"); bill(A, "VSC-2", addDays(d0, 4), 4, "5.50"); bill(C, "VSC-3", addDays(d0, 1), 6, "5.00");
    C.status = "closed";
    { const D = newDoc("ap", v.id); D.no = "VSC-NOPO"; D.date = addDays(d0, 3); D.lines = [{...blankDocLine({loc, dept:D.dept}), a:books.accounts.find(a => !a.header && isCat(a, "expense") && !a.sub).id, q:"1", p:"20"}]; ui.doc = D; docSave(); ui.doc = null; }
    persist();
    const r = vscData(d0, TODAY).find(z => z.v.id === v.id); ok(r, "the vendor isn't on the scorecard");
    eq(r.nPos, 3, "purchase orders");
    eq([r.qOrd, r.qArr, r.qOnT], [23, 16, 12], "units ordered, arrived and on time (6 of A and 6 of C by their dates)");
    eq(Math.round(r.onTime * 1000) / 10, 75, "on time %");
    eq(r.lead, 1.75, "lead time: (6×1 + 4×4 + 6×1) / 16 days");
    eq(r.prom, 3, "promised: (2 + 2 + 5) / 3 days");
    eq([r.short, r.over, r.overdue], [2, 0, 5], "2 short on the closed order, 5 overdue on B");
    eq([r.billV, r.poV, r.diff], [8200, 8000, 200], "4 units billed at 5.50 against 5.00");
    eq([r.bills, r.noPo], [4, 1], "bills, one without a purchase order");
    const st = vscSt(); st.from = d0; st.to = TODAY; st.v = v.id; show("vendor-scorecard");
    ok(mainText().includes("Scorecard Test Supplies") && /75%/.test(mainText()), "the page shows the vendor and 75%");
    ok($("#vsc-detail") && /Partly late/.test($("#vsc-detail").textContent) && /Overdue/.test($("#vsc-detail").textContent), "the vendor's lines");
    st.v = ""; show("home");
  });
  test("forecasts: ended periods hold actual results, the rest is filled from a run rate or a budget, and copies stay put", () => {
    const fy = fiscalYearOf(TODAY), k = rfEnded(fy);
    ok(k >= 3 && k < 12, `this test needs 3 to 11 ended periods in ${fy.label}, there are ${k}`);
    const lock = books.lockDate; books.lockDate = "";
    const loc = books.locations[0].id, dept = books.departments[0].id, rc = postable().find(a => CATS[a.cat].pl === "rev").cat;
    const A = {id:"aRfT", code:"49871", name:"Forecast test income", cat:rc}; books.accounts.push(A);
    const cash = postable().find(a => CATS[a.cat].t === "asset" && !a.sub && !a.uf && !a.pp && !a.ic && a.id !== A.id);
    const post = (i, amt, n) => { const e = {id:"eRfT" + n, no:"RFT-" + n, date:fy.months[i].start, memo:"Forecast test", lines:[{a:cash.id, d:amt, c:0, loc, dept}, {a:A.id, d:0, c:amt, loc, dept}]}; books.entries.push(e); books.entries.sort((x, y) => x.date.localeCompare(y.date)); persist(); return e; };
    const es = [post(k - 3, 30000, 1), post(k - 2, 60000, 2), post(k - 1, 90000, 3)];
    const bud = {id:"bRfT", name:"Plan (forecast test)", fy:fy.start, lines:[{a:A.id, loc, dept, m:Array(12).fill(100000)}]}; budgets().push(bud); persist();
    show("forecasts"); X.act["rf-new"](); const S = rfSt(); Object.assign(S.nw, {name:"Outlook (test)", how:"run", n:"3", pct:"10"}); rfCreate(); ok(!S.bad, S.msg);
    const f = rfList().find(b => b.name === "Outlook (test)"); ok(f && f.fc && f.fy === fy.start, "made a forecast for the year");
    const L = () => f.lines.find(l => l.a === A.id && l.loc === loc && l.dept === dept);
    eq(L().m.slice(k - 3, k), [30000, 60000, 90000], "ended periods hold the actual results");
    ok(L().m.slice(0, k - 3).every(v => !v), "earlier periods had nothing on the account");
    ok(L().m.slice(k).every(v => v === 66000), "the rest: (300 + 600 + 900) / 3 = 600.00, plus 10% = 660.00 a period, got " + L().m.slice(k).join(", "));
    eq(budTotal(L()), 180000 + 66000 * (12 - k), "full year = actual so far + forecast for the rest");
    // The grid: ended periods can't be typed in, Rest of year spreads over the periods left.
    ok(ui.budEdit && ui.budEdit.id === f.id, "opens in the grid"); ui.budEdit = {id:f.id, loc, dept}; render();
    const ins = [...document.querySelectorAll(`#main input[data-bc="${A.id}"]`)].map(x => x.dataset.i);
    ok(!ins.some(i => i !== "r" && +i < k) && !ins.includes("t") && ins.includes("r") && ins.includes(String(k)), "only periods still to come and Rest of year take typing: " + ins.join(","));
    ok(/Actual/.test(document.querySelector("#main table.bud-grid thead").textContent) && /Back to forecasts/.test(mainText()), "ended periods are marked Actual");
    const r = document.querySelector(`#main input[data-bc="${A.id}"][data-i="r"]`); r.value = "1,000.01"; budSetCell(r);
    eq(L().m.slice(k), rfSpread(100001, 12 - k), "Rest of year 1,000.01 spread evenly, the odd cent first");
    eq(L().m.slice(k - 3, k), [30000, 60000, 90000], "actual results untouched");
    ui.budEdit = null;
    // Update the rest from the budget, 5% less.
    X.act["rf-upd"]({dataset:{id:f.id}}); Object.assign(S.upd, {how:"budget", src:bud.id, pct:"-5"}); rfRefill(); ok(!S.bad, S.msg);
    ok(L().m.slice(k).every(v => v === 95000), "1,000.00 budget less 5% = 950.00 a period");
    // A copy keeps it as it stands; the forecast follows new entries in ended periods.
    rfCopy(f.id); const c = rfList().find(b => b.frozen && b.name.startsWith("Outlook (test) as of")); ok(c, "a copy was kept");
    es.push(post(k - 1, 5000, 4));
    eq(budSums(f, fy.months[0].start, fy.months[k - 1].end).sums[A.id], -185000, "the forecast now has 300 + 600 + 950 actual (credit side in the ledger)");
    eq(c.lines.find(l => l.a === A.id).m[k - 1], 90000, "the copy didn't change");
    ui.budId = ""; ui.to = TODAY; ok(!budForReport().fc, "the P&L still compares with a budget unless a forecast is chosen");
    render(); ok(/Outlook \(test\)/.test(mainText()) && /Actual through/.test(mainText()) && /Copy kept/.test(mainText()), "the list shows the forecast and its copy");
    // Clean up.
    books.budgets = budgets().filter(b => b !== f && b !== c && b !== bud);
    books.entries = books.entries.filter(e => !es.includes(e)); books.accounts = books.accounts.filter(a => a !== A);
    books.lockDate = lock; persist(); show("home");
  });
  test("planning: stock week by week, forecasts typed over and checked, open-to-buy, key customers, licensing and plan to budget, by hand", () => {
    const Df = invDefaults(), loc = books.locations[0].id, dept = books.departments[0].id, lock = books.lockDate; books.lockDate = "";
    const x = {id:"iPnT", code:"PLAN-T1", name:"Plan test item", cat:itemCatAdd("Plan test cat"), desc:"For the planning test", lic:"lic", licensor:"Plan Lic (test)", wr:10, rr:20, coll:itemCollAdd("Test line"), wholesale:1000, price:2000, unit:"", inv:mug().inv, sales:Df.sales, cogs:Df.cogs};
    items().push(x); (books.licensors ||= []).push({name:"Plan Lic (test)", wr:10, rr:10, mg:100000, end:addDays(TODAY, 40), selloff:0});
    const cash = postable().find(a => CATS[a.cat].t === "asset" && !a.sub && !a.uf && !a.pp && !a.ic && a.id !== x.inv);
    // 14 in at 1.00 each before last period; last period 3 sold to a wholesale customer and 1 on a sales receipt with no customer.
    const Pp = dpPeriods(24, PN_N).past, lastEnded = Pp[Pp.length - 2], c0 = customer(), ch0 = c0.channel; delete c0.channel;
    const ar = books.accounts.find(a => a.sub === "ar" && !a.header), dept2 = (books.departments[1] || books.departments[0]).id;
    const e = {id:"ePnT", no:"PNT-1", date:addDays(lastEnded.start, -1), memo:"Plan test stock", lines:[{a:x.inv, d:1400, c:0, item:x.id, qty:14, loc, dept}, {a:cash.id, d:0, c:1400, loc, dept}]};
    const s1 = {id:"ePnS1", no:"PNT-2", date:lastEnded.start, memo:"Plan test sale", lines:[{a:ar.id, d:3000, c:0, p:c0.id, loc, dept}, {a:Df.sales, d:0, c:3000, item:x.id, sq:3, loc, dept}, {a:x.inv, d:0, c:0, item:x.id, qty:-3, auto:"out", ag:"gPn1", loc, dept}, {a:Df.cogs, d:0, c:0, auto:"cogs", ag:"gPn1", loc, dept}]};
    const s2 = {id:"ePnS2", no:"PNT-3", date:lastEnded.start, memo:"Plan test receipt", sr:{no:"SR-PNT1", a:cash.id}, lines:[{a:cash.id, d:2000, c:0, loc, dept:dept2}, {a:Df.sales, d:0, c:2000, item:x.id, sq:1, loc, dept:dept2}, {a:x.inv, d:0, c:0, item:x.id, qty:-1, auto:"out", ag:"gPn2", loc, dept:dept2}, {a:Df.cogs, d:0, c:0, auto:"cogs", ag:"gPn2", loc, dept:dept2}]};
    books.entries.push(e, s1, s2); books.entries.sort((a, b) => a.date.localeCompare(b.date));
    eq([saleCh({sr:{}}, null), saleCh({chan:{ch:"shopify"}}, {}), saleCh({chan:{ch:"amazon"}}, {}), saleCh({}, {channel:"retail"}), saleCh({}, {}), saleCh({chan:{ch:"vendor"}}, {})], ["rt", "rt", "rt", "rt", "ws", "ws"], "sales channels: retail and online, or wholesale");
    const so = {id:"oPnS", kind:"so", no:"SO-PNT1", party:customer().id, date:TODAY, due:addDays(TODAY, 8), memo:"", loc, dept, lines:[{id:"l1", item:x.id, desc:x.name, q:15, p:1000}], status:"open"};
    const po = {id:"oPnP", kind:"po", no:"PO-PNT1", party:vendor().id, date:TODAY, due:addDays(TODAY, 16), memo:"", loc, dept, lines:[{id:"l1", item:x.id, desc:x.name, q:20, p:50}], status:"open"};
    orders().push(so, po);
    const C0 = pnCtx(""), set = pnSet(), ovAll = q => { set.ov[x.id] = {}; for (const p of C0.P.next) set.ov[x.id][p.end] = q; persist(); };
    pnSt().loc = ""; ovAll(0); eq(stockQ(x.id, loc), 10, "10 on hand");
    // 1. Week by week: 10 on hand; week 2 the sales order takes 15 (more than the forecast of 0): -5; week 3 the PO brings 20: 15.
    const r = pnProjRows().find(z => z.x.id === x.id); ok(r, "the item is projected");
    eq(r.W.slice(0, 3).map(w => w.end), [10, -5, 15], "end of each week");
    eq(r.out, 1, "runs out in the second week"); eq(r.late.length, 1, "the purchase order arrives after it runs out");
    eq(Math.round(r.wos * 100) / 100, 8.67, "weeks of supply: 10 / (15 / 13) = 8.67");
    show("stock-projection"); ok(/Runs out week of/.test(mainText()) && /too late/.test(mainText()), "the page says so");
    // 2. Typed over, from a similar item, an end date, and accuracy.
    let fc = pnFc(x, pnCtx("")); ok(fc.typed.every(Boolean) && fc.f.every(v => v === 0), "typed-over forecast used");
    const N = {...x, id:"iPnN", code:"PLAN-N1", name:"Plan new item", lic:"non", licensor:undefined}; items().push(N);
    set.it[N.id] = {like:mug().id, likePct:"50", eol:pnCtx("").P.next[1].end}; persist();
    const C = pnCtx(""), fm = pnFc(mug(), C), fn = pnFc(N, C);
    eq(fn.method, `From ${mug().code}`, "forecast from the similar item");
    eq(fn.base.slice(0, 2).map(v => Math.round(v * 1000)), fm.base.slice(0, 2).map(v => Math.round(v * 500)), "at 50% of its forecast");
    ok(fn.base.slice(2).every(v => v === 0), "nothing after the end date");
    const h = [...Array(18).fill(0), 10, 10, 10, 20, 20, 20, 0], A = pnAccSum(pnAcc(h));
    eq([Math.round(A.err * 1000), Math.round(A.bias * 1000)], [444, -444], "forecasts 0, 3.33, 6.67, 10, 13.33, 16.67 against 10, 10, 10, 20, 20, 20: 40 off on 90 sold, 50 forecast");
    show("plan-forecasts"); ok(document.querySelector(`input[data-pnov="${x.id}"]`), "forecast boxes to type over");
    const box = document.querySelector(`input[data-pnov="${x.id}"]`); box.value = "7"; box.dispatchEvent(new Event("change", {bubbles:true}));
    eq(pnSet().ov[x.id][box.dataset.end], 7, "typing saves it"); ok(document.querySelector(`input[data-pnov="${x.id}"]`) === box, "without redrawing the page");
    // 3. Open-to-buy at a cost of 1.00 a unit (10 units cost 10.00), forecast 10 a period, hold 1 period of sales.
    ovAll(10); set.cover = 1; persist();
    const O = pnOtb(), g = O.cats.find(c => c.name === "Plan test cat"); ok(g, "the category is planned");
    const rest = pnUnits(pnFc(x, pnCtx("")), pnCtx("").P, TODAY, addDays(O.P[0].start, -1)) * 100;
    eq(Math.round(g.per[0].otb), Math.round(1000 + 1000 - (1000 - rest) - 1000), "first period: 10.00 sales + 10.00 to hold - (10.00 on hand less the rest of this period) - 10.00 on order (20 at 0.50): " + JSON.stringify({p:g.per[0], rest, start:O.P[0].start}));
    eq(g.per[1].otb, 1000, "next period: 10.00 + 10.00 - 10.00 held from before");
    // 5. Key customers.
    set.keys = [customer().id]; persist();
    const kc = pnCustData()[0], kr = kc.rows.find(z => z.x.id === x.id); ok(kr && kr.ord === 15 && kr.over && kr.sold12 === 3, "3 bought, 15 on the customer's open order, over their forecast of 1 a period");
    show("plan-customers"); ok(/Orders over forecast/.test(mainText()), "flagged on the page");
    // 6. Licensing: 30 on hand and on order, the forecast sells 10 a period until the license ends in 40 days.
    const L = pnLicData().find(d => d.L.name === "Plan Lic (test)"), lr = L.left.find(z => z.x.id === x.id); ok(lr, "stock left when the license ends");
    eq(lr.have, 30, "10 on hand + 20 on order");
    eq(Math.round(lr.sell * 1000), Math.round(pnUnits(pnFc(x, pnCtx("")), pnCtx("").P, TODAY, addDays(TODAY, 40)) * 1000), "what the forecast sells by then");
    eq(L.short, Math.max(0, 100000 - L.proj), "shortfall = minimum - projected");
    eq(pnRtShare(x, pnCtx("")), 0.25, "1 of 4 units sold retail or online");
    const yEnd = royYear(L.L, TODAY).end, endD = licSellEnd(L.L) < yEnd ? licSellEnd(L.L) : yEnd;
    eq(L.rest, Math.round(pnUnits(pnFc(x, pnCtx("")), pnCtx("").P, addDays(TODAY, 1), endD) * 175), "royalty a unit: 3/4 x 10.00 x 10% + 1/4 x 20.00 x 20% = 1.75");
    // 7. Plan to budget: 10 more units a period adds 100.00 revenue (at 10.00 wholesale) and 10.00 cost (at 1.00).
    const M1 = pnMoney(); ovAll(20); const M2 = pnMoney();
    eq(M2.per.map((p, i) => [p.rev - M1.per[i].rev, p.cogs - M1.per[i].cogs])[1], [12500, 1000], "10 more units: 10 x (3/4 x 10.00 wholesale + 1/4 x 20.00 MSRP) = 125.00 revenue, 10 x 1.00 = 10.00 cost");
    // Split by where it sold: 3 units at the first department, 1 at the second.
    if (dept2 !== dept){
      eq(pnDimShares(x, pnCtx("")).map(z => [z.dept, z.s]), [[dept, 0.75], [dept2, 0.25]], "3 of 4 units at the first department");
      const at = (M, dp) => M.acct.get(`${x.sales}|${loc}|${dp}|${M2.P[1].end}`) || 0;
      eq([at(M2, dept) - at(M1, dept), at(M2, dept2) - at(M1, dept2)], [9375, 3125], "125.00 more revenue split 93.75 and 31.25");
    }
    eq(pnSplit(1001, [{s:0.5}, {s:0.5}]), [501, 500], "whole cents, the odd one to the first"); eq(pnSplit(100, [{s:1/3}, {s:1/3}, {s:1/3}]).reduce((t, v) => t + v, 0), 100, "adds back up");
    pnMakeForecast(); const fcB = rfList().find(b => b.plan); ok(fcB && fcB.fc, pnSt().msg);
    const fy = fiscalYearOf(TODAY), i0 = fy.months.findIndex(m => m.end === M2.P[0].end);
    if (i0 >= 0) eq(fcB.lines.filter(l => l.a === x.sales).reduce((t, l) => t + l.m[i0], 0), [...M2.acct].filter(([k]) => k.startsWith(x.sales + "|") && k.endsWith("|" + M2.P[0].end)).reduce((t, [, v]) => t + v, 0), "the forecast's sales for that period come from the plan");
    // 8. Channels forecast apart: last period 3 wholesale and 1 retail, so 3-period averages of 1 and 1/3.
    delete set.ov[x.id]; persist();
    const P8 = pnCtx("").P.next, d0 = pnDays(P8[0]); let f8 = pnFc(x, pnCtx(""));
    eq([f8.ws[0], Math.round(f8.rt[0] * 3000), f8.method], [1, 1000, "3-period average"], "wholesale 1 a period, retail and online 1/3");
    // A 50% lift on retail and online for the first 10 days of the first period and all of the second.
    const pm = {id:"pmPnT", name:"Plan lift (test)", pct:0, lift:50, from:P8[0].start, to:addDays(P8[0].start, 9), items:[x.id], ch:"rt"}, pm2 = {...pm, id:"pmPnT2", from:P8[1].start, to:P8[1].end};
    const M8a = pnMoney(); promos().push(pm, pm2); persist(); f8 = pnFc(x, pnCtx("")); const M8b = pnMoney();
    eq(f8.ws.slice(0, 3), [1, 1, 1], "wholesale isn't lifted by a retail promotion");
    eq([Math.round(f8.rt[0] * 1e6), Math.round(f8.rt[1] * 1e6), Math.round(f8.rt[2] * 1e6)], [Math.round((1 + 0.5 * 10 / d0) / 3 * 1e6), 500000, 333333], "1/3 x (1 + 50% x 10 days of " + d0 + "), 1/3 x 1.5, then 1/3");
    eq(f8.promo[1], ["Plan lift (test) (+50%)"], "the promotion is named on the period");
    eq(M8b.per[1].rev - M8a.per[1].rev, 333, "1/6 more units at 20.00 MSRP: 1,000 + 1,000 - (1,000 + 666.67) = 3.33");
    show("plan-forecasts"); ok(document.querySelector(`input[data-pnov="${x.id}"]`).closest("td").classList.contains("pn-promo"), "marked on the forecast box");
    // Typed over: 8 split as the worked-out forecast was.
    set.ov[x.id] = {[P8[1].end]:8}; persist(); f8 = pnFc(x, pnCtx(""));
    eq([Math.round(f8.ws[1] * 1000), Math.round(f8.rt[1] * 1000)], [5333, 2667], "8 split 1 : 0.5");
    // Turned off: the total (4/3) forecast and split by the 1-in-4 share.
    delete set.ov[x.id]; set.byCh = false; persist(); f8 = pnFc(x, pnCtx(""));
    eq([Math.round(f8.ws[2] * 1000), Math.round(f8.rt[2] * 1000)], [1000, 333], "4/3 split 3 : 1"); delete set.byCh; persist();
    // 9. Versions: keep one with the promotions, take them away, and compare.
    const v1 = pnVerKeep("Plan test v1"); eq(pnVers()[0], v1, "kept, newest first");
    books.promos = promos().filter(p => p !== pm && p !== pm2); persist();
    const cmp = pnVerCompare(v1, pnVerGet("now")), cr = cmp.items.find(z => z.id === x.id), mr = cmp.money.find(z => z.end === P8[1].end);
    ok(cr && Math.abs(cr.d + 1/6 + 0.5 * 10 / d0 / 3) < 0.02, "units: the lift taken away " + JSON.stringify(cr && cr.d));
    eq(mr.b.rev - mr.a.rev, -333, "revenue for the second period down 3.33");
    eq(cmp.items[0].id, x.id, "the biggest change first");
    set.ov[x.id] = {[P8[0].end]:8}; set.it[x.id] = {eol:P8[5].end}; persist(); const v2 = pnVerKeep(""); delete set.ov[x.id]; delete set.it[x.id]; persist();
    ok(/^Plan of /.test(v2.name), "a name when none is typed");
    show("plan-versions"); ok(/Plan test v1/.test(mainText()), "versions listed");
    const ub = document.querySelector(`[data-act="pn-ver-use"][data-id="${v2.id}"]`); ub.click(); ok(!set.ov[x.id], "asks before using it"); ub.click();
    eq([set.ov[x.id] && set.ov[x.id][P8[0].end], set.it[x.id] && set.it[x.id].eol], [8, P8[5].end], "its typed forecasts and item settings put back");
    document.querySelector(`[data-act="pn-ver-cmp"][data-id="${v1.id}"]`).click(); ok(/compared with The plan now/.test(mainText()) && /Units by item/.test(mainText()), "the comparison shows");
    const db = document.querySelector(`[data-act="pn-ver-del"][data-id="${v1.id}"]`); db.click(); db.click(); ok(!pnVers().includes(v1), "deleted");
    books.planVers = pnVers().filter(v => v !== v2); delete set.ov[x.id]; delete set.it[x.id]; persist();
    show("plan-money"); ok(/Gross margin/.test(mainText()), "the page draws");
    ok(TAB_MENUS.find(m => m.id === "planning").views.includes("demand-plan") && !TAB_MENUS.find(m => m.id === "reports").views.includes("demand-plan"), "Demand planning moved under Planning");
    show("planning-home"); eq([...document.querySelectorAll("#main .rep-open")].map(c => c.dataset.view).sort(), ["demand-plan", "open-to-buy", "plan-customers", "plan-forecasts", "plan-licensing", "plan-money", "plan-versions", "stock-projection"], "Planning lists its pages");
    // Clean up.
    books.budgets = budgets().filter(b => b !== fcB); books.orders = orders().filter(o => o !== so && o !== po);
    books.entries = books.entries.filter(z => z !== e && z !== s1 && z !== s2); if (ch0) c0.channel = ch0; persist();
    books.items = items().filter(z => z !== x && z !== N); books.licensors = books.licensors.filter(Lc => Lc.name !== "Plan Lic (test)");
    delete set.ov[x.id]; delete set.it[N.id]; set.keys = []; books.lockDate = lock; persist(); show("home");
  });
  test("customer allowances, cost sheets, sales tax nexus, the management report and marketing return, by hand", () => {
    const Df = invDefaults(), loc = books.locations[0].id, dept = books.departments[0].id, lock = books.lockDate; books.lockDate = "";
    const P = monthMove(monthAt(TODAY), -1), ar = books.accounts.find(a => a.sub === "ar" && !a.header);
    const cash = postable().find(a => baseCat(a.cat) === "asset-cash" && !a.uf);
    const addr = {street:"1 Main St", city:"Cheyenne", state:"Wyoming", zip:"82001", country:"US"};
    const c = {id:"pAlwT", name:"Allowance test customer", kind:"customer", terms:30, email:"t@example.com", bill:addr}; books.parties.push(c);
    const inv = {id:"eAlwI", no:"ALWT-1", date:P.start, memo:"Test invoice", inv:{kind:"ar", no:"ALWT-1", due:addDays(P.start, 30)}, ship:{...addr}, lines:[{a:ar.id, d:10000, c:0, p:c.id, loc, dept}, {a:Df.sales, d:0, c:10000, loc, dept}]};
    const cn = {id:"eAlwC", no:"ALWT-2", date:addDays(P.start, 1), memo:"Test credit", cn:{kind:"ar", no:"CN-ALWT"}, lines:[{a:ar.id, d:0, c:2000, p:c.id, inv:"ALWT-1", loc, dept}, {a:Df.sales, d:2000, c:0, loc, dept}]};
    books.entries.push(inv, cn); sortEntries(books.entries); persist();
    // 1. Allowances: 5% of 100.00 invoiced less 20.00 credited = 4.00 accrued; a 6.00 deduction uses the 4.00 and puts 2.00 to allowances.
    alwProgs().push({id:"gAlwT", p:c.id, name:"Test markdown", kind:"markdown", pct:5, from:P.start});
    const due = alwDue().filter(d => d.g.id === "gAlwT"); eq(due.map(d => [d.m.end, d.base, d.amt]), [[P.end, 8000, 400]], "one period: 80.00 net sales, 4.00 to accrue");
    show("allowances"); ok(/Test markdown/.test(mainText()) && /To accrue/.test(mainText()), "listed on the page");
    document.querySelector('[data-act="alw-post"]').click();
    const ae = books.entries.find(e => e.alw && e.alw.prog === "gAlwT"); ok(ae && ae.date === P.end, "posted on the period end");
    eq(ae.lines.map(l => [acctById(l.a).name, l.d, l.c, l.p]), [["Customer allowances", 400, 0, c.id], ["Accrued customer allowances", 0, 400, c.id]], "debit allowances, credit the accrual, naming the customer");
    eq(alwHeld(c.id), 400, "4.00 held"); eq(alwDue().filter(d => d.g.id === "gAlwT").length, 0, "nothing more due");
    X.act["alw-ded"]({dataset:{}}); Object.assign(alwSt().ded, {pid:c.id, no:"ALWT-1", amt:"6.00", date:TODAY, kind:"markdown"}); alwDedSave();
    const de = books.entries.find(e => e.alwd && e.alwd.inv === "ALWT-1"); ok(de, alwSt().msg);
    eq(de.lines.map(l => [acctById(l.a).name, l.d, l.c]), [["Accrued customer allowances", 400, 0], ["Customer allowances", 200, 0], [ar.name, 0, 600]], "4.00 from the accrual, 2.00 to allowances, 6.00 off receivables");
    eq(openInvoices("ar", c.id).find(o => o.no === "ALWT-1").open, 7400, "100.00 - 20.00 - 6.00 = 74.00 still owed");
    const B = alwBalances().find(r => r.p === c.id); eq([B.acc, B.used, B.held, B.ded], [400, 400, 0, 600], "accrued, used, held, deducted");
    // 2. Cost sheets: FOB 5.00, duty 10%, freight 0.50, other 0.25 = 6.25 landed; at 20.00 wholesale with a 10% royalty, 11.75 margin.
    const C = cstCalc({fob:500, duty:10, frt:50, oth:25, ws:2000, msrp:4000, lic:"Lic", wr:10, rr:12, tgt:50, q:100});
    eq([C.duty, C.landed, C.royWs, C.royRt, C.mWs, C.mRt, Math.round(C.pWs * 10000), C.maxFob, C.meets, C.total], [50, 625, 200, 480, 1175, 2895, 5875, 659, true, 62500],
      "duty 0.50; landed 6.25; royalty 2.00 and 4.80; margin 11.75 (58.75%) and 28.95; most FOB for 50%: (10.00 - 2.00 - 0.50 - 0.25) / 1.1 = 6.59");
    eq(cstCalc({fob:800, ws:1000, msrp:2000, tgt:40}).meets, false, "8.00 on 10.00 is below a 40% margin");
    X.act["cst-new"](); Object.assign(cstSt().form, {name:"Test sheet", code:"CST-T1", cat:"Cost test cat", coll:"Cost test line", v:vendor().id, fob:"5.00", duty:"10", frt:"0.50", oth:"0.25", q:"100", ws:"20.00", msrp:"40.00", tgt:"50", std:true, notes:"Made from a cost sheet"});
    cstSave(); const sh = costSheets().find(s => s.name === "Test sheet"); ok(sh && /^CS-\d{4}$/.test(sh.no), cstSt().msg);
    show("cost-sheets"); ok(/Test sheet/.test(mainText()) && /Meets target/.test(mainText()), "listed, meeting its target");
    cstMakeItem(sh.id); const ix = itemById(sh.item); ok(ix && ix.code === "CST-T1" && ix.wholesale === 2000 && ix.price === 4000, cstSt().msg);
    eq(cmOn(ix, TODAY).cm === "std" && cmOn(ix, TODAY).std, 625, "held at the landed cost as its standard cost");
    cstMakePo(sh.id); const po = orders().find(o => o.id === sh.po); ok(po && po.party === vendor().id, cstSt().msg); eq(po.lines.map(l => [l.item, l.q, l.p]), [[ix.id, 100, 500]], "100 ordered at the factory price");
    // 3. Nexus: the invoice and credit note shipped to Wyoming: 80.00 in the last 12 months, 1 sale.
    eq([nxCode({state:"California"}), nxCode({state:"ny", country:"USA"}), nxCode({state:"ON", country:"Canada"}), nxCode({state:"Wy."})], ["CA", "NY", "", "WY"], "state codes from addresses");
    const wy = () => nxData().rows.find(r => r.st === "WY");
    eq([wy().t12.a, wy().t12.n, wy().status], [8000, 1, "under"], "80.00 and 1 sale, under 100,000.00");
    nxSet().over.WY = {amt:5000, n:null, and:false, w:"12m"}; persist(); eq(wy().status, "over", "over a threshold of 50.00");
    const att = []; for (const f of X.attention) f(att); ok(att.some(a => a[0] === "go:tax-nexus"), "on Home");
    nxSet().over.WY = {amt:5000, n:1, and:true, w:"12m"}; persist(); eq([wy().status, wy().share], ["under", 0.5], "both needed: more than 1 sale isn't met; half of it");
    nxSet().reg.push("WY"); persist(); eq(wy().status, "reg", "registered");
    show("tax-nexus"); ok(/Wyoming/.test(mainText()) && /Registered/.test(mainText()), "the page draws");
    delete nxSet().over.WY; nxSet().reg = nxSet().reg.filter(s => s !== "WY");
    // 4. Management report: net income for the year to date matches the books; the budget is compared.
    const keepB = books.budgets; books.budgets = [{id:"bMrT", name:"MR test budget", fy:P.end && fiscalYearOf(P.end).start, lines:[{a:Df.sales, loc, dept, m:fiscalYearOf(P.end).months.map(m => m.end === P.end ? 50000 : 0)}]}];
    const D = mrData(P.end), fy = fiscalYearOf(P.end);
    eq(D.plY.ni, netIncome(sums(d => d >= fy.start && d <= P.end, true)), "year-to-date net income as in the books");
    eq(D.pl.gm, D.pl.rev - D.pl.cogs, "gross margin = revenue - cost of sales");
    const bal = balancesAt(P.end); eq(D.bs.cash, postable().filter(a => baseCat(a.cat) === "asset-cash").reduce((t, a) => t + (bal[a.id] || 0), 0), "cash as in the balance sheet");
    eq([D.bud && D.bud.name, D.bud && D.bud.pl.rev], ["MR test budget", 50000], "the period's budget revenue");
    show("mgmt-report"); ok(/Budget/.test(mainText()) && /Balance sheet/.test(mainText()) && /Key figures/.test(mainText()), "the page draws");
    const ta = document.querySelector('textarea[data-mr-note="pl"]'); ta.value = "Sales were up"; ta.dispatchEvent(new Event("input", {bubbles:true})); ta.dispatchEvent(new Event("change", {bubbles:true}));
    eq(books.mgmtNotes[P.end].pl, "Sales were up", "commentary kept with the period"); ok(document.querySelector('textarea[data-mr-note="pl"]') === ta, "without redrawing");
    books.budgets = keepB; delete books.mgmtNotes[P.end];
    // 5. Marketing: a 200.00 sale with no customer; 300.00 of ads from a vendor mapped to it, 50.00 more mapped by account to Shopify.
    const ad = acctEnsure("Advertising test", "exp-op"), keepM = books.mkt; books.mkt = {accts:[ad.id], vend:{[vendor().id]:"direct"}, acct:{[ad.id]:"shopify"}};
    const sr = {id:"eMkS", no:"MKT-1", date:P.start, memo:"Test receipt", sr:{no:"SR-MKT1", a:cash.id}, lines:[{a:cash.id, d:20000, c:0, loc, dept}, {a:Df.sales, d:0, c:20000, loc, dept}]};
    const sp = {id:"eMkA", no:"MKT-2", date:P.start, memo:"Ads", lines:[{a:ad.id, d:30000, c:0, p:vendor().id, loc, dept}, {a:cash.id, d:0, c:30000, loc, dept}]};
    const sp2 = {id:"eMkB", no:"MKT-3", date:P.start, memo:"More ads", lines:[{a:ad.id, d:5000, c:0, loc, dept}, {a:cash.id, d:0, c:5000, loc, dept}]};
    books.entries.push(sr, sp, sp2); sortEntries(books.entries); persist();
    eq([mkCh({chan:{ch:"amazon"}, lines:[]}), mkCh({chan:{ch:"shopify"}, lines:[]}), mkCh(sr), mkCh(inv)], ["amazon", "shopify", "direct", "ws"], "channels");
    let M = mkData(P.start, P.end);
    eq([M.ch.direct.sales, M.ch.direct.spend, M.ch.direct.pct, Math.round(M.ch.direct.roas * 1000), M.ch.direct.after], [20000, 30000, 1.5, 667, -10000], "200.00 of sales on 300.00 spent: 150%, 0.67 a dollar, 100.00 short");
    eq(M.ch.shopify.spend, 5000, "50.00 to Shopify by its account");
    books.mkt.acct = {}; books.mkt.spread = true; M = mkData(P.start, P.end);
    eq([M.ch.none.spend, M.keys.includes("none")], [0, false], "nothing left unassigned when spread");
    eq(M.tot.spend, 35000, "the total spend is unchanged");
    show("marketing-return"); ok(/Sales receipts, no customer/.test(mainText()), "the page draws");
    ok(["allowances", "cost-sheets", "tax-nexus", "mgmt-report", "marketing-return"].every(v => TAB_MENUS.some(m => m.views.includes(v))), "every page is in a menu");
    // Clean up.
    books.mkt = keepM; const drop = new Set(["eAlwI", "eAlwC", "eMkS", "eMkA", "eMkB", ae.id, de.id]); books.entries = books.entries.filter(e => !drop.has(e.id));
    books.alwProgs = alwProgs().filter(g => g.id !== "gAlwT"); books.costSheets = costSheets().filter(s => s !== sh); books.orders = orders().filter(o => o !== po);
    books.items = items().filter(x => x !== ix); books.parties = books.parties.filter(p => p !== c); books.lockDate = lock; persist(); show("home");
  });
  test("getting started ticks steps from the books and by hand, and every page's ? opens its help", () => {
    const keep = books.setup ? JSON.parse(JSON.stringify(books.setup)) : null; delete books.setup; persist();
    const R = () => suRows(), st = id => R().find(r => r.id === id).st;
    eq(st("cust"), partiesOf("customer").length ? "auto" : "", "customers tick themselves when there are some");
    eq(st("inv"), books.entries.some(e => e.inv && e.inv.kind === "ar") ? "auto" : "", "so does the first invoice");
    eq(st("cal"), "", "the calendar waits to be ticked");
    show("getting-started"); ok(/of 13 done/.test(mainText()), "progress shows");
    document.querySelector('[data-act="su-done"][data-id="cal"]').click(); eq([st("cal"), books.setup.done.cal], ["done", TODAY], "ticked by hand");
    document.querySelector('[data-act="su-skip"][data-id="co"]').click(); eq(st("co"), "skip", "marked not needed");
    document.querySelector('[data-act="su-undo"][data-id="co"]').click(); eq(st("co"), "", "and put back");
    const left = suLeft(R()).length; show("home"); ok(left ? /Getting started/.test(mainText()) : true, "the card on Home");
    const nx = document.querySelector('.su-home [data-act="go"]'); ok(!left || (nx && SU_STEPS.some(s => s.go === nx.dataset.view)), "with a step to open");
    document.querySelector('.su-home [data-act="su-hide"]') && document.querySelector('.su-home [data-act="su-hide"]').click(); ok(!/Getting started/.test(mainText()), "hidden");
    // Help: the ? opens the page's article; search finds articles; every article's pages exist.
    show("landed-costs"); const q = document.querySelector('#main .help-btn'); ok(q, "a ? beside the title"); q.click();
    ok(/Landed costs/.test(document.getElementById("ledger").textContent) && /Purchase price variance/.test(document.getElementById("ledger").textContent), "its article opens");
    const box = document.querySelector("[data-hp-q]"); box.value = "closing date"; box.dispatchEvent(new Event("input", {bubbles:true}));
    ok(/Journal entries|Month-end close/.test(document.getElementById("hp-res").textContent), "search finds articles");
    document.querySelector('#hp-res [data-act="help-art"]').click(); ok(document.getElementById("ledger").open, "an article from the results opens"); closeDlg("#ledger");
    eq(hpSearch("royalt").map(h => h.k)[0], "royalties", "the best match first");
    const bad = HELP.flatMap(h => [...h.v.filter(v => !VIEWS[v]).map(v => `${h.k}: page ${v}`), ...(h.see || []).filter(k => !hpByKey(k)).map(k => `${h.k}: see ${k}`)]);
    eq(bad, [], "every article names real pages and articles");
    const none = Object.keys(VIEWS).filter(v => !["home"].includes(v) && !hpFor(v) && !TAB_MENUS.some(m => m.views[0] === v));
    eq(none, [], "every page has a help article");
    show("help"); ok(/Royalties and license terms/.test(mainText()), "the Help page lists them");
    document.querySelector('#main [data-act="help-art"][data-k="bank"]').click(); ok(/Reconcile ticks/.test(mainText()), "and opens one");
    if (keep) books.setup = keep; else delete books.setup; persist(); show("home");
  });
  test("licensor product approvals: stages, checks on invoices and purchase orders, and the page", async () => {
    books.licAppr = []; delete books.laSet; const Df = invDefaults();
    const mk = code => { const x = {id:"i" + uid(), code, name:code + " tee", cat:"Test goods", coll:"Test line", desc:"Licensed", lic:"lic", licensor:"Appr Licensor", wr:10, rr:15, wholesale:1000, price:2000, inv:mug().inv, sales:Df.sales, cogs:Df.cogs}; items().push(x); return x; };
    const x = mk("APPR-1"), y = mk("APPR-2"), cust = customer(), loc = state.item.loc;
    const has = (arr, re) => arr.some(m => re.test(m));
    ok(!laActive(), "not checking before any submission");
    eq(has(licSaleProblems(x, TODAY, loc, cust).info, /not approved/), false, "no note before tracking starts");
    laOpen(x.id); const f = laSt().form; eq(f.stage, "concept", "the first stage is suggested");
    f.st = "apd"; eq(laFormProblem(f), "Pick the date the licensor decided.", "a decision needs its date");
    f.dec = TODAY; f.sub = addDays(TODAY, -20); f.dec = addDays(TODAY, -15); laSave();
    ok(laActive(), "checking once a submission is recorded"); eq(laRecs()[0].no, "LA-0001", "numbered");
    eq(laState(x).reached, 0, "concept approved"); ok(!laApproved(x, "pps"), "not yet approved for ordering");
    const p1 = licSaleProblems(x, TODAY, loc, cust); ok(has(p1.info, /APPR-1 \(Appr Licensor\): not approved by the licensor for sale/) && !p1.bad.length, "a note on invoices when warning");
    ok(/not approved by the licensor for ordering yet\. It needs Pre-production sample approval, and Concept approved/.test(licBuyWarning(x, 10, 0, 0)), "a warning on purchase orders");
    const po = ordNew("po", vendor().id); po.lines = [{...blankOrdLine(), t:itemLabel(x), q:"10", p:"5.00"}];
    eq(ordCheck(po).err, undefined, "a warning doesn't stop the order");
    laSet().mode = "block";
    ok(/Line 1: APPR-1 isn’t approved by Appr Licensor for ordering yet/.test(ordCheck(po).err || ""), "block stops the order");
    ok(has(licSaleProblems(x, TODAY, loc, cust).bad, /not approved/), "block needs Sell anyway on invoices");
    // A rejection needs a reason; the next submission of that stage replaces it.
    laOpen(x.id); eq(laSt().form.stage, "pps", "the next stage is suggested");
    Object.assign(laSt().form, {sub:addDays(TODAY, -10), st:"rej", dec:addDays(TODAY, -8)}); ok(/Say why/.test(laFormProblem(laSt().form)), "a rejection needs comments");
    laSt().form.note = "Colour is off"; laSave(); eq(laWhere(x), `Pre-production sample rejected ${fmtDate(addDays(TODAY, -8))}`, "where it stands");
    laOpen(x.id); eq(laSt().form.stage, "pps", "resubmit the rejected stage");
    Object.assign(laSt().form, {sub:addDays(TODAY, -6), st:"chg", dec:addDays(TODAY, -4)}); laSave();
    ok(laApproved(x, "pps") && !laApproved(x, "prod"), "approved with changes counts; not yet for sale");
    eq(ordCheck(po).err, undefined, "the order saves once approved for ordering");
    laOpen(x.id); Object.assign(laSt().form, {sub:addDays(TODAY, -3), st:"apd", dec:TODAY}); laSave();
    ok(laApproved(x, "prod") && !laApproved(x, "prod", addDays(TODAY, -1)), "approved for sale from the decision date only");
    eq(licSaleProblems(x, TODAY, loc, cust).bad.filter(m => /approved/.test(m)), [], "no problem once approved");
    // A later stage covers the earlier ones; licensors can be left out.
    laRecs().push({id:uid(), no:laNextNo(), item:y.id, lic:"Appr Licensor", stage:"prod", sub:addDays(TODAY, -2), st:"apd", dec:addDays(TODAY, -1)}); ok(laApproved(y, "pps"), "production approval covers earlier stages");
    laRecs().pop(); ok(!laApproved(y, "pps"), "y not approved"); laSet().skip = [keyOf("Appr Licensor")]; ok(laApproved(y, "prod"), "a licensor that doesn't need approvals"); laSet().skip = [];
    // A submission to the item's earlier licensor doesn't count.
    const z = mk("APPR-3"); z.licensor = "Other Appr Licensor"; laRecs().push({id:uid(), no:laNextNo(), item:z.id, lic:"Appr Licensor", stage:"prod", sub:TODAY, st:"apd", dec:TODAY}); ok(!laApproved(z, "prod"), "approval to another licensor");
    eq(laMarkApproved([y, z, x]), 2, "mark approved skips items with records for their licensor"); ok(laApproved(y, "prod") && laApproved(z, "prod"), "marked approved");
    // Waiting too long shows on Home.
    const w = mk("APPR-4"); laRecs().unshift({id:uid(), no:laNextNo(), item:w.id, lic:"Appr Licensor", stage:"concept", sub:addDays(TODAY, -45), st:"sub"});
    eq(laLate().map(r => r.item), [w.id], "waiting over 30 days"); const att = []; for (const fn of X.attention) try { fn(att, new Map()); } catch(e){} ok(att.some(a => /waited on licensors over 30 days/.test(a[1])), "on Home");
    persist();
    show("product-approvals"); ok(/APPR-1/.test(mainText()) && document.querySelector("table.la-grid"), "the items tab");
    laSt().tab = "items"; laSt().show = "wait"; show("product-approvals"); eq([...document.querySelectorAll("tr[data-la-row]")].length, 1, "filter: waiting");
    laSt().show = ""; laSt().item = x.id; show("product-approvals"); ok(/Colour is off/.test(document.querySelector("#la-detail").textContent), "the item's history");
    laSt().tab = "subs"; show("product-approvals"); ok(/Waiting long/.test(mainText()), "submissions tab");
    laSt().tab = "set"; show("product-approvals"); ok(document.querySelector("[data-la-s=mode]") && document.querySelector("[data-la-stage=pps]"), "settings tab");
    eq(hpFor("product-approvals").k, "approvals-lic", "its help article");
    laSt().tab = "items"; laSt().item = ""; books.licAppr = []; delete books.laSet; persist(); show("home");
  });
  test("the books still balance and stay healthy after all of the above", () => {
    show("balance-sheet"); { const f = document.querySelector("#main .st-foot"); ok(f && /^Balanced/.test(f.textContent.trim()), "the balance sheet says: " + (f ? f.textContent.trim() : mainText().slice(0, 200))); }
    eq(badChecks(), [], "serious problems");
    show("home");
  });

  // run.ps1 -Only "pattern" runs just the tests whose names match, plus the setup tests the others build on.
  const ONLY = (() => { try { return new URLSearchParams(parent.location.search).get("only") || ""; } catch(e){ return ""; } })();
  const CORE = new Set(["the sample company loads", "a bill for an item brings in stock at its cost", "an invoice posts receivables, takes stock and keeps the books balanced", "the books still balance and stay healthy after all of the above"]);
  const chosen = ONLY ? tests.filter(t => CORE.has(t.name) || new RegExp(ONLY, "i").test(t.name)) : tests.slice();
  tests.length = 0; tests.push(...chosen);
  const lines = []; let failed = 0;
  for (const t of tests){
    const n = errors.length;
    try {
      await t.fn();
      if (errors.length > n) throw new Error("page error: " + errors.slice(n).join("; "));
      lines.push("PASS  " + t.name);
    } catch (e){ failed++; const at = String(e && e.stack || "").split("\n").filter(x => /tests\.js/.test(x)).map(x => (x.match(/:(\d+):\d+\)?$/) || [])[1]).filter(Boolean).slice(0, 4); lines.push("FAIL  " + t.name + "\n      " + (e && e.message || e) + (at.length ? `  (tests.js line ${at.join(", ")})` : "")); }
    await sleep(25); // a page change the test started (go) arrives before the next one begins
  }
  if (parent && parent.reportTests) parent.reportTests(lines, failed, tests.length);
  else console.log(lines.join("\n"));
})();
