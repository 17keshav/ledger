"use strict";
/* ---------- A separate account for stock sold (Inventory, Cost methods) ---------- */
/* Off by default. books.invSold {on, from}: from that date, stock leaving on customer invoices and sales receipts, and coming
   back on customer returns, posts to an "Inventory sold" account instead of the item's inventory account, so the balance sheet
   shows purchases and sales apart. Purchases, vendor returns, counts, transfers and builds stay in the inventory account.
   The account is the item's own (x.sold) or the default (books.invDefaults.sold, made on first use). A line posted there
   carries ia, the inventory account it stands in for, so it can be put back and cleared. A clearing entry (e.isc = the date
   it clears through) moves the balance back to the inventory accounts; both its lines carry ia, so the lines with ia always
   add up to what is still uncleared. Stock value = the inventory accounts plus the sold accounts (invAcctIds). */
const isdSet = () => books.invSold || {};
const soldOn = date => !!isdSet().on && !!date && date >= isdSet().from;
// Every account in use for stock sold: the default and items' own.
const soldAcctIds = () => new Set([(books.invDefaults || {}).sold, ...items().map(x => x.sold)].filter(id => id && acctById(id)));
function soldDefault(){
  const d = invDefaults(), have = acctById(d.sold); if (have && !have.header) return have.id;
  let a = postable().find(x => keyOf(x.name) === "inventory sold" && CATS[x.cat].t === "asset");
  if (!a){
    // Beside the inventory account: same category and header, the next free code after it.
    const inv = acctById(d.inv), cat = inv ? inv.cat : "asset-op"; let n = inv ? +inv.code : 0;
    if (n) do n += 10; while (books.accounts.some(x => +x.code === n));
    const code = n ? String(n).padStart(5, "0") : nextCode(cat); let id = "a" + code; if (books.accounts.some(x => x.id === id)) id = "a" + uid();
    a = {id, code, name:"Inventory sold", cat, ...(inv && inv.parent ? {parent:inv.parent} : {})}; books.accounts.push(a);
  }
  d.sold = a.id; return a.id;
}
const soldAcctFor = it => { const a = acctById(it.sold); return a && !a.header ? a.id : soldDefault(); };
// The account a sale takes stock from, or a customer return puts it back to: {a} or {a, ia}.
function saleInv(it, date){ const ia = it.inv || invDefaults().inv; return soldOn(date) ? {a:soldAcctFor(it), ia} : {a:ia}; }

const isdClears = () => books.entries.filter(e => e.isc && !reversalsOf(e.id).length);
const isdLastClear = () => isdClears().reduce((m, e) => e.isc > m ? e.isc : m, "");
// Nothing dated on or before this moves when the setting changes: closed periods, and what a clearing entry covered.
const isdFixed = () => [lockDate(), isdLastClear()].sort().pop();
const isdSaleLine = (e, l) => l.item && ((l.auto === "out" && ((e.inv && e.inv.kind === "ar") || e.sr)) || (l.auto === "in" && e.cn && e.cn.kind === "ar"));
// Puts every sale after isdFixed() on the account the setting gives it; returns how many documents changed.
function isdApply(){
  const fixed = isdFixed(); let n = 0;
  for (const e of books.entries){
    if (e.date <= fixed) continue; let hit = false;
    for (const l of e.lines){
      if (!isdSaleLine(e, l)) continue; const it = itemById(l.item);
      if (soldOn(e.date) && !l.ia && it){ l.ia = l.a; l.a = soldAcctFor(it); hit = true; }
      else if (!soldOn(e.date) && l.ia){ l.a = l.ia; delete l.ia; hit = true; }
    }
    if (hit) n++;
  }
  return n;
}
// What's on the sold accounts and not cleared, through a date, by sold account, inventory account, location and department.
function isdOpen(asOf){
  const m = new Map();
  for (const e of books.entries){
    if (e.date > asOf) break;
    for (const l of e.lines){ if (!l.ia || l.a === l.ia) continue; const k = [l.a, l.ia, l.loc, l.dept].join("|"), r = m.get(k) || (m.set(k, {a:l.a, ia:l.ia, loc:l.loc, dept:l.dept, v:0}), m.get(k)); r.v += l.d - l.c; }
  }
  return [...m.values()].filter(r => r.v);
}
const isdState = () => (ui.x ||= {}).isd || (ui.x.isd = {on:!!isdSet().on, from:isdSet().from || fiscalYearOf(TODAY).start, date:"", msg:"", bad:false});
function isdSay(msg, bad){ const S = isdState(); S.msg = msg; S.bad = !!bad; render(); }
function isdSave(){
  const S = isdState(), was = isdSet(), fixed = isdFixed();
  if (S.on && !S.from) return isdSay("Choose the date to start from.", true);
  if (!!was.on === S.on && (!S.on || was.from === S.from)) return isdSay("Nothing to save: that’s how it’s already set.");
  if (S.on && fixed && S.from <= fixed) return isdSay(`${isLocked(S.from) ? `The books are closed through ${fmtDate(lockDate())}` : `Stock sold is already cleared through ${fmtDate(isdLastClear())}`}, so start from ${fmtDate(addDays(fixed, 1))} or later.`, true);
  books.invSold = {on:S.on, from:S.on ? S.from : was.from};
  if (S.on) soldDefault();
  const n = isdApply(), left = !S.on && isdOpen("9999-12-31").length;
  delete ui.x.isd; persist();
  isdSay(S.on ? `From ${fmtDate(S.from)}, stock sold posts to ${acctLabel(acctById(soldDefault()))}.${n ? ` Moved ${plural(n, "document", "documents")} already in the books.` : ""}`
    : `Stock sold comes straight off the inventory accounts again.${n ? ` Moved ${plural(n, "document", "documents")} back.` : ""}${left ? " Sales in closed or cleared periods stay where they are; clear what’s left below." : ""}`);
}
function isdClear(){
  const S = isdState(), date = S.date || isdClearDate(), last = isdLastClear();
  if (!date) return isdSay("Choose the date to clear through.", true);
  if (date > TODAY) return isdSay("Choose today or an earlier date, so later sales aren’t missed.", true);
  if (isLocked(date)) return isdSay(lockErr(date), true);
  if (last && date < last) return isdSay(`Stock sold is already cleared through ${fmtDate(last)}. Choose a later date.`, true);
  const open = isdOpen(date); if (!open.length) return isdSay(`Nothing to clear through ${fmtDate(date)}.`, true);
  const side = (a, r, v) => ({a, d:v > 0 ? v : 0, c:v < 0 ? -v : 0, loc:r.loc, dept:r.dept, ia:r.ia});
  const e = {id:uid(), no:nextJeNo(), date, memo:`Clear stock sold against inventory through ${fmtDate(date)}`, lines:open.flatMap(r => [side(r.a, r, -r.v), side(r.ia, r, r.v)]), isc:date};
  books.entries.push(e); sortEntries(books.entries);
  delete ui.x.isd; persist();
  isdSay(`Cleared ${NF.format(Math.abs(open.reduce((t, r) => t + r.v, 0)) / 100)} in ${e.no}. Total inventory is unchanged.`);
}
// The last fiscal year end not yet cleared, or "" for the person to choose.
function isdClearDate(){ const d = addDays(fiscalYearOf(TODAY).start, -1); return isdOpen(d).length && !isLocked(d) && d >= isdLastClear() ? d : ""; }
function isdPanel(){
  const S = isdState(), on = !!isdSet().on, open = isdOpen(TODAY), bal = balancesAt(TODAY);
  const sold = [...new Set([...(on ? soldAcctIds() : []), ...open.map(r => r.a)])], inv = [...invAcctIds()].filter(id => !soldAcctIds().has(id) && acctById(id) && (bal[id] || !on || id === invDefaults().inv));
  const row = id => `<tr><td class="l">${esc(acctLabel(acctById(id)))}</td><td class="amt">${money(bal[id] || 0, false)}</td></tr>`;
  return `<section class="panel stack" id="isd-panel"><h2>Separate account for stock sold</h2>
    <p class="hint" style="margin:0">Normally a sale takes its cost straight off the item’s inventory account. Turn this on to leave purchases in that account and post stock sold, and customer returns, to an “Inventory sold” account beside it. The two add up to the stock you have. Cost of sales and total inventory don’t change. An item can have its own account, in its window.</p>
    <div class="row"><label class="inline" style="flex-direction:row;align-items:center"><input type="checkbox" data-isd="on" ${S.on ? "checked" : ""}> Post stock sold to a separate account</label></div>
    ${S.on ? `<div class="fields hdr" style="margin:0"><label><span class="lbl">Start from${REQ}</span><input type="date" data-isd="from" value="${esc(S.from)}"></label></div>
    <p class="hint" style="margin:0">Sales already in the books on or after this date move too. Closed periods don’t change.</p>` : ""}
    <div class="row"><button class="btn primary" data-act="isd-save">Save</button></div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${on || open.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Account</th><th class="amt">Balance today</th></tr></thead><tbody>${[...inv, ...sold].map(row).join("")}
      <tr class="tot"><td class="l">Total inventory</td><td class="amt">${money([...inv, ...sold].reduce((t, id) => t + (bal[id] || 0), 0), false)}</td></tr></tbody></table></div>
    <h3 style="margin:8px 0 0">Clear stock sold</h3>
    <p class="hint" style="margin:0">Both balances keep growing, so once a year, usually on the last day of the fiscal year, clear stock sold against the inventory accounts. One entry moves it, and total inventory stays the same.${isdLastClear() ? ` Last cleared through ${fmtDate(isdLastClear())}.` : ""}</p>
    <div class="row" style="align-items:end"><label><span class="lbl">Clear through${REQ}</span><input type="date" data-isd="date" value="${esc(S.date || isdClearDate())}"></label><button class="btn" data-act="isd-clear">Post clearing entry</button></div>` : ""}</section>`;
}
// The item window's picker: the default first, then accounts that aren't an item's inventory account.
function isdPick(x){
  const D = invDefaults(), invs = new Set([D.inv, ...items().map(i => i.inv)]);
  return `<label>Inventory sold account${acctPick('data-item="sold"', x.sold || D.sold, a => isInvAcct(a) && !invs.has(a.id))}</label>`;
}
X.act["isd-save"] = () => isdSave();
X.act["isd-clear"] = () => isdClear();
X.change.push(t => {
  const k = t.dataset.isd; if (!k) return false;
  const S = isdState();
  // Only the tick box redraws; leaving a date to press a button mustn't replace the button.
  if (k === "on"){ S.on = t.checked; S.msg = ""; render(); } else S[k] = t.value;
  return true;
});
