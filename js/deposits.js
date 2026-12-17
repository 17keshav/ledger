"use strict";
/* ---------- Undeposited funds and bank deposits (Bank import, Deposits) ----------
   A customer payment can be received into Undeposited funds (an account flagged uf: true, made on first use) instead of a
   bank account. Receipts waiting there are grouped into one bank deposit, the way the bank shows them: a deposit entry
   (e.dpst = {no: "DEP-00001"}) debits the bank and credits Undeposited funds once per receipt, each credit line carrying
   ud = the receipt entry's id. A receipt is undeposited while no deposit line names it. Bank import suggests a deposit when a
   statement deposit equals the total of some undeposited receipts (action "dep:id,id,…").
   ui.dep: {bank, date, loc, dept, memo, ticked:[entry ids], msg, done}. */
const ufAcct = () => books.accounts.find(a => a.uf && !a.header) || null;
function ufEnsure(){
  let a = ufAcct(); if (a) return a;
  const cat = "asset-cash", code = nextCode(cat);
  const parent = books.accounts.find(h => h.header && h.id === "h1000") || books.accounts.find(h => h.header && secOf(h.cat) === secOf(cat) && baseCat(h.cat) === cat);
  let id = "a" + code; if (books.accounts.some(x => x.id === id)) id = "a" + uid();
  a = {id, code, name:"Undeposited funds", cat, uf:true, ...(parent ? {parent:parent.id} : {})};
  books.accounts.push(a);
  return a;
}
// Receipts waiting in Undeposited funds, oldest first: [{e, amt, l (its Undeposited funds line), p (party id)}].
function ufItems(){
  const A = ufAcct(); if (!A) return [];
  // A reversed receipt isn't waiting any more; a reversed deposit puts its receipts back.
  const reversed = new Set(books.entries.filter(e => e.revOf).map(e => e.revOf));
  const done = new Set(); for (const e of books.entries) if (e.dpst && !reversed.has(e.id)) for (const l of e.lines) if (l.ud) done.add(l.ud);
  const out = [];
  for (const e of books.entries){
    if (e.dpst || e.revOf || reversed.has(e.id) || done.has(e.id)) continue;
    let amt = 0; for (const l of e.lines) if (l.a === A.id) amt += l.d - l.c;
    if (amt > 0){ const l = e.lines.find(x => x.a === A.id && x.d > 0); out.push({e, amt, l, p:(e.lines.find(x => x.p) || {}).p || ""}); }
  }
  return out;
}
const depNoTaken = no => books.entries.some(e => e.dpst && keyOf(e.dpst.no) === keyOf(no));
function nextDepNo(){
  let n = nextNo(books.entries.filter(e => e.dpst).map(e => e.dpst.no), "DEP-00001");
  while (depNoTaken(n)) n = bumpNo(n);
  return n;
}
// The lines of a deposit of these receipts into a bank account; the bank line takes the location and department given.
function depLines(bankId, list, loc, dept){
  const uf = ufAcct(), total = list.reduce((t, x) => t + x.amt, 0);
  const lines = [{a:bankId, d:total, c:0, loc, dept}];
  for (const x of list) lines.push({a:uf.id, d:0, c:x.amt, loc:x.l.loc, dept:x.l.dept, ud:x.e.id, ...(x.p ? {p:x.p} : {})});
  const pairs = icPairs(lines);
  if (pairs.length){
    const rec = icAcct("rec"), pay = icAcct("pay");
    if (!rec || !pay) return null;
    lines.push(...icLines(pairs, rec.id, pay.id));
  }
  return lines;
}
function depState(){
  if (!ui.dep){ const b = bankAccounts()[0], d = bkDefaultDims(); ui.dep = {bank:b ? b.id : "", date:TODAY, loc:d.loc, dept:d.dept, memo:"", ticked:[], msg:"", done:""}; }
  return ui.dep;
}
function depProblem(D, picked){
  if (!picked.length) return "Tick the receipts going into this deposit.";
  if (!acctById(D.bank)) return "Choose the bank account the money went into.";
  if (!D.date) return "Pick the deposit date.";
  if (isLocked(D.date)) return lockErr(D.date);
  const early = picked.find(x => x.e.date > D.date);
  if (early) return `${early.e.pay ? early.e.pay.no : early.e.no} is dated ${fmtDate(early.e.date)}, after the deposit date.`;
  if (!locById(D.loc)) return "Choose a location.";
  if (!deptById(D.dept)) return "Choose a department.";
  return "";
}
function renderDeposits(){
  const D = depState(), items = ufItems(), uf = ufAcct(), ticked = new Set(D.ticked), picked = items.filter(x => ticked.has(x.e.id));
  const total = picked.reduce((t, x) => t + x.amt, 0), why = depProblem(D, picked);
  const recent = books.entries.filter(e => e.dpst).slice(-15).reverse();
  const bal = uf ? nat(uf, sums(() => true, true)[uf.id] || 0) : 0, waiting = items.reduce((t, x) => t + x.amt, 0);
  if (!uf) return `<section class="panel">${emptyState("Nothing waiting to be deposited", "When you receive a customer payment, choose “Undeposited funds” as Deposit to. Payments wait here until you group them into one deposit, the way your bank shows it.", `<button class="btn" data-act="go-pay-ar">Receive a payment</button>`)}</section>`;
  const rows = items.map(x => { const p = partyById(x.p), on = ticked.has(x.e.id);
    return `<tr class="${on ? "on" : ""}"><td><input type="checkbox" data-dep-tick="${x.e.id}" ${on ? "checked" : ""} aria-label="Deposit ${esc(x.e.pay ? x.e.pay.no : x.e.no)}"></td>
      <td>${fmtDate(x.e.date, true)}</td><td class="l">${esc(x.e.pay ? x.e.pay.no : "")}</td><td class="l">${esc(p ? p.name : "")}</td>
      <td class="l" style="white-space:normal">${esc(x.e.memo || "")}${x.e.pay && x.e.pay.ref ? ` <span class="hint">(${esc(x.e.pay.ref)})</span>` : ""}</td>
      <td><button class="acct" data-act="edit" data-id="${x.e.id}">${esc(x.e.no)}</button></td><td class="amt">${money(x.amt)}</td></tr>`; }).join("");
  const opt = (list, sel, lab) => list.map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(lab(x))}</option>`).join("");
  return `<section class="panel stack">
      <div class="fields hdr">
        <label><span class="lbl">Deposit to${REQ}</span><select data-dep="bank"><option value="">Choose bank account</option>${opt(bankAccounts(), D.bank, acctLabel)}</select></label>
        <label><span class="lbl">Deposit date${REQ}</span>${dateBox(`data-dep="date"`, D.date)}</label>
        <label><span class="lbl">Location${REQ}</span><select data-dep="loc">${dimOptions(books.locations, D.loc, "location")}</select></label>
        <label><span class="lbl">Department${REQ}</span><select data-dep="dept">${dimOptions(books.departments, D.dept, "department")}</select></label>
        <label>Description<input data-dep="memo" value="${esc(D.memo)}" placeholder="Deposit of ${picked.length || "the"} receipts"></label>
      </div>
      <p class="hint" style="margin:0">Tick the payments that went to the bank together. They post as one deposit, so it matches the single line on your bank statement. ${uf ? `${esc(acctLabel(uf))} holds ${NF.format(bal / 100)}.` : ""}${uf && bal !== waiting ? ` That differs from the receipts listed here (${NF.format(waiting / 100)}) because of journal entries posted straight to it.` : ""}</p>
      ${D.done ? `<p class="msg ok" style="margin:0">${esc(D.done)}</p>` : ""}${D.msg ? `<p class="msg bad" style="margin:0">${esc(D.msg)}</p>` : ""}
      <div class="ent-head"><h2>Undeposited receipts <span class="hint">(${items.length})</span></h2>
        <div class="row"><button class="btn" data-act="dep-all" ${items.length ? "" : "disabled"}>Tick all</button><button class="btn" data-act="dep-none" ${ticked.size ? "" : "disabled"}>Untick all</button></div></div>
      ${items.length ? `<div class="st-wrap"><table class="aging rec-table"><thead><tr><th></th><th>Date</th><th class="l">Receipt</th><th class="l">Customer</th><th class="l">Description</th><th>Entry</th><th class="amt">Amount</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="hint" style="margin:0">Every receipt has been deposited.</p>`}
      <div class="form-foot"><span class="msg ${why ? "bad" : "ok"}">${esc(why || `Ready: ${plural(picked.length, "receipt", "receipts")}, ${NF.format(total / 100)}.`)}</span>
        <button class="btn primary" data-act="dep-save" ${why ? "disabled" : ""}>Record deposit${total ? ` of ${NF.format(total / 100)}` : ""}</button></div>
    </section>
    <section class="panel">
      <h2>Recent deposits <span class="hint">(${books.entries.filter(e => e.dpst).length})</span></h2>
      ${recent.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Deposit</th><th>Date</th><th class="l">Bank account</th><th class="amt">Receipts</th><th class="amt">Amount</th><th>Entry</th></tr></thead><tbody>
        ${recent.map(e => { const b = e.lines.find(l => l.d > 0 && !l.ud && !(acctById(l.a) || {}).ic); return `<tr><td class="l">${esc(e.dpst.no)}</td><td>${fmtDate(e.date, true)}</td><td class="l">${esc(b ? acctLabel(acctById(b.a)) : "")}</td><td class="amt">${e.lines.filter(l => l.ud).length}</td><td class="amt">${money(b ? b.d : 0)}</td><td><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button></td></tr>`; }).join("")}
      </tbody></table></div>` : `<p class="hint" style="margin:0">No deposits yet.</p>`}
    </section>`;
}
function depSave(){
  const D = depState(), ticked = new Set(D.ticked), picked = ufItems().filter(x => ticked.has(x.e.id));
  if (depProblem(D, picked)) return;
  const lines = depLines(D.bank, picked, D.loc, D.dept);
  if (!lines){ D.msg = "These receipts are in other locations than the bank line. Add intercompany accounts under Settings, Accounts first."; render(); return; }
  const total = picked.reduce((t, x) => t + x.amt, 0), no = nextDepNo();
  const e = {id:uid(), no:nextJeNo(), date:D.date, memo:D.memo.trim() || `Deposit of ${plural(picked.length, "receipt", "receipts")}`, lines, dpst:{no}};
  books.entries.push(e); sortEntries(books.entries);
  ui.dep = {...D, ticked:[], memo:"", msg:"", done:`Recorded deposit ${no} of ${NF.format(total / 100)} to ${acctLabel(acctById(D.bank))} as ${e.no}.`};
  persist(); render();
}
// For bank import: undeposited receipts dated up to 14 days before a statement deposit that add up to it exactly,
// trying every receipt in the window first, then smaller groups. Receipts already claimed by other lines are skipped.
function depFind(amt, date, taken){
  const lo = addDays(date, -14), pool = ufItems().filter(x => x.e.date <= date && x.e.date >= lo && !taken.has(x.e.id)).slice(-16);
  if (!pool.length) return null;
  if (pool.reduce((t, x) => t + x.amt, 0) === amt) return pool;
  const hit = subsetSum(pool, x => x.amt, amt);
  return hit ? hit.sort((a, b) => a.e.date.localeCompare(b.e.date)) : null;
}
// Two or more of the list whose amounts add up to the target exactly, largest first; null when none is found in a bounded search.
function subsetSum(items, amtOf, target){
  const list = [...items].filter(x => amtOf(x) > 0).sort((a, b) => amtOf(b) - amtOf(a)); let steps = 0, hit = null;
  const go = (i, left, acc) => {
    if (hit || ++steps > 40000) return;
    if (left === 0 && acc.length > 1){ hit = [...acc]; return; }
    for (let j = i; j < list.length; j++) if (amtOf(list[j]) <= left){ acc.push(list[j]); go(j + 1, left - amtOf(list[j]), acc); acc.pop(); if (hit) return; }
  };
  if (target > 0) go(0, target, []);
  return hit;
}
function depInput(t){
  const D = depState();
  if (t.dataset.depTick){ const id = t.dataset.depTick; D.ticked = t.checked ? [...new Set([...D.ticked, id])] : D.ticked.filter(x => x !== id); D.done = ""; render(); return true; }
  const k = t.dataset.dep; if (!k) return false;
  D[k] = t.value; D.done = "";
  if (k === "memo") return true;
  render(); return true;
}
