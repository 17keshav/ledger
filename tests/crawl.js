"use strict";
/* ---------- Crawl: every page, every tab, every safe button ----------
   Run with tests\run.ps1 -Crawl. Loads the sample company (plus an item with stock), then for every page in VIEWS clicks
   each button that isn't destructive or outward-facing (no deleting, erasing, restoring, importing, downloading, emailing,
   printing, switching company or signing in), two levels deep (a tab's own buttons too), and reports any error thrown,
   any page that draws empty, and the books' invariants at the end. It changes the books as it goes (it may save empty
   forms, post entries), which is the point: whatever a person can click shouldn't break. */
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const errors = [], found = [];
  window.addEventListener("error", e => errors.push(e.message + (e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "")));
  window.addEventListener("unhandledrejection", e => errors.push("promise: " + String(e.reason && (e.reason.stack || e.reason.message) || e.reason).split("\n").slice(0, 2).join(" ")));
  const origErr = console.error; console.error = (...a) => { errors.push("console: " + a.map(x => x && x.stack ? x.stack.split("\n").slice(0, 2).join(" ") : String(x)).join(" ")); origErr(...a); };
  // Nothing leaves the page.
  window.open = () => null; window.print = () => {}; window.alert = () => {}; window.confirm = () => true; window.prompt = () => "";
  const aClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function(){ if (this.download || /^(mailto|blob):/.test(this.href)) return; aClick.call(this); };
  if (navigator.share) navigator.share = () => Promise.resolve();

  while (!document.querySelector('[data-act="sample"]')) await sleep(50);
  document.querySelector('[data-act="sample"]').click();
  while (!(books && books.entries.length > 50)) await sleep(50);
  await sleep(300);
  try { browserDownloads = () => {}; } catch (e){}

  // An item with stock, so the inventory pages have something to show.
  const Df = invDefaults(), ia = {...acctById(Df.inv), id:"a" + uid(), code:"11299", name:"Crawl inventory"};
  books.accounts.push(ia); books.invDefaults.inv = ia.id;
  items().push({id:"icrawl", code:"CRAWL-1", name:"Crawl mug", cat:itemCatAdd("Crawl goods"), coll:itemCollAdd("Crawl line"), desc:"A mug", lic:"lic", licensor:licensorAdd("Crawl Licensor", 8, 10), wr:8, rr:10, wholesale:1200, price:2000, inv:ia.id, sales:Df.sales, cogs:Df.cogs, reorder:5});
  persist();
  const v = partiesOf("vendor")[0], D = newDoc("ap", v.id); D.no = "CRAWL-BILL";
  D.lines = [{...blankDocLine({loc:D.loc, dept:D.dept}), t:"CRAWL-1", q:"20", p:"5"}]; ui.doc = D; docSave(); ui.doc = null;

  const SKIP = /del|erase|remove|wipe|reset|sample|restore|dbx|role|pin|lock|close-books|reopen|merge|mg-|rc-do|import|file|backup|download|csv|xlsx|pdf|print|email|mail|share|template|^co-|switch|leave-|clear|ver-|camera|rcpt-take|logout|nav-toggle|side-collapse|theme|fav-rep|home-priv/i;
  const key = b => b.dataset.act + "|" + JSON.stringify(Object.fromEntries(Object.entries(b.dataset).filter(([k]) => k !== "armed")));
  const btnsOf = () => [...document.querySelectorAll("#main [data-act], #ledger[open] [data-act]")].filter(b => !SKIP.test(b.dataset.act) && !b.disabled && b.offsetParent !== null);
  const closeAll = () => { for (const id of ["#ledger", "#import"]) try { closeDlg(id); } catch (e){} document.querySelectorAll("[popover]").forEach(p => { try { p.hidePopover(); } catch (e){} }); };
  const show = view => { closeAll(); ui.view = view; render(); };
  let clicks = 0;
  async function clickAll(view, prep, depth){
    prep(); const keys = [...new Set(btnsOf().map(key))].slice(0, 80);
    for (const k of keys){
      prep();
      const b = btnsOf().find(x => key(x) === k); if (!b) continue;
      const n = errors.length, where = `${view}${depth ? " > " + depth : ""}: ${b.dataset.act} "${(b.textContent || b.getAttribute("aria-label") || "").trim().slice(0, 40)}"`;
      try { b.click(); if (b.dataset.confirm !== undefined && document.contains(b)) b.click(); clicks++; await sleep(15); if (ui.view !== view) render(); }
      catch (e){ errors.push(e.message); }
      if (errors.length > n) found.push(`${where}\n      ${[...new Set(errors.slice(n))].join("\n      ")}`);
      if (!depth && /tab|subview|-per$|kind|filter/.test(b.dataset.act) && ui.view === view){
        const snapTab = JSON.stringify({sv:ui.subView, bt:ui.bankTab, fa:ui.faTab, it:ui.inv && ui.inv.tab, pt:ui.pay && ui.pay.tab, df:ui.docFilter});
        await clickAll(view, () => { show(view); const s = JSON.parse(snapTab); ui.subView = s.sv; ui.bankTab = s.bt; ui.faTab = s.fa; if (ui.inv) ui.inv.tab = s.it; if (ui.pay) ui.pay.tab = s.pt; ui.docFilter = s.df; render(); }, b.dataset.act + "=" + (b.dataset.v || b.dataset.k || ""));
      }
    }
  }
  for (const view of Object.keys(VIEWS)){
    const n = errors.length;
    try { show(view); if (!document.getElementById("main").children.length) found.push(`${view}: draws nothing`); } catch (e){ found.push(`${view}: ${e.message}`); continue; }
    if (errors.length > n) found.push(`${view} (opening): ${errors.slice(n).join("; ")}`);
    await clickAll(view, () => show(view), "");
  }
  closeAll();
  // The books should still hold together after all that.
  let d = 0, c = 0; const unbal = [];
  for (const e of books.entries){ let t = 0; for (const l of e.lines){ d += l.d || 0; c += l.c || 0; t += (l.d || 0) - (l.c || 0); } if (t) unbal.push(e.no); }
  if (d !== c || unbal.length) found.push(`books: unbalanced entries ${unbal.join(", ")}`);
  const bad = hcChecks().filter(x => x.sev === "bad" && x.items.length).map(x => `${x.title}: ${x.items.map(i => i.label).slice(0, 3).join("; ")}`);
  if (bad.length) found.push("health check: " + bad.join(" | "));
  const lines = found.length ? found.map(f => "FAIL  " + f) : ["PASS  no errors"];
  lines.push(`(${clicks} clicks on ${Object.keys(VIEWS).length} pages)`);
  parent.reportTests(lines, found.length, Math.max(found.length, 1));
})();
