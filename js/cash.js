"use strict";
/* ---------- Cash: receive payments and pay bills ---------- */
const PAY_PREFIX = {ar:"RCPT-", ap:"PAY-"};
const payNoTaken = (kind, no, exceptId) => { const k = keyOf(no); return books.entries.some(e => e.id !== exceptId && e.pay && e.pay.kind === kind && keyOf(e.pay.no) === k); };
function nextPayNo(kind){
  let n = nextNo(books.entries.filter(e => e.pay && e.pay.kind === kind).map(e => e.pay.no), PAY_PREFIX[kind] + "00001");
  while (payNoTaken(kind, n)) n = bumpNo(n);
  return n;
}
const bankAccounts = () => postable().filter(a => baseCat(a.cat) === "asset-cash" && !a.uf);
function cashState(kind){
  const k = kind || (ui.cash && ui.cash.kind) || "ar";
  if (!ui.cash || ui.cash.kind !== k){
    const bank = bankAccounts()[0];
    ui.cash = {kind:k, pid:"", date:TODAY, no:nextPayNo(k), bank:bank ? bank.id : "", loc:onlyId(books.locations), dept:onlyId(books.departments), ref:"", memo:"", amount:"", apply:{}, msg:"", done:ui.cash && ui.cash.done};
  }
  return ui.cash;
}
// Where an invoice or bill was posted: its receivables or payables lines, with location and department.
function docCtrlLines(kind, no, pid){
  const e = books.entries.find(x => sameDoc(x, kind, no, pid));
  return e ? e.lines.filter(l => subOf(l.a) === kind) : [];
}
function cashSelectParty(c, pid){
  c.pid = pid; c.apply = {}; c.msg = ""; c.done = ""; fxSyncCash(c);
  const p = partyById(pid), sub = c.kind;
  if (!p) return;
  const first = openInvoices(sub, pid)[0];
  if (first){ const cl = docCtrlLines(sub, first.no, pid)[0]; if (cl){ if (!c.loc) c.loc = cl.loc; if (!c.dept) c.dept = cl.dept; } }
  c.memo = sub === "ar" ? `Payment from ${p.name}` : `Payment to ${p.name}`;
}
function cashTotals(c){
  let applied = 0, bad = "";
  const open = new Map(fxItems(c, openInvoices(c.kind, c.pid)).map(o => [keyOf(o.no), o]));
  for (const [no, v] of Object.entries(c.apply)){
    if (!String(v).trim()) continue;
    const amt = parseAmt(v), o = open.get(keyOf(no));
    if (isNaN(amt)) bad = `The amount for ${no} isn’t a number.`;
    else if (o && amt > o.open) bad = `${no} has only ${NF.format(o.open/100)} open.`;
    else applied += amt;
  }
  const typed = String(c.amount).trim(), amount = typed ? parseAmt(c.amount) : applied;
  if (!bad && typed && isNaN(amount)) bad = "The payment amount isn’t a number.";
  if (!bad && amount < applied) bad = `The payment is ${NF.format((applied - amount)/100)} less than the amounts applied.`;
  return {applied, amount: isNaN(amount) ? 0 : amount, unapplied: isNaN(amount) ? 0 : Math.max(0, amount - applied), bad};
}
// Shown as a tab of Receivables (kind "ar") and of Payables (kind "ap"). Moving to the other one drops an unsaved
// payment of the first kind, with its uploaded documents.
function renderCash(kind){
  if (ui.cash && ui.cash.kind !== kind){ dropCash(); ui.cash = null; }
  const c = cashState(kind), S = SUBS[c.kind], ar = c.kind === "ar", w = S.party.toLowerCase();
  const items = c.pid ? fxItems(c, openInvoices(c.kind, c.pid)) : [], waitNote = c.kind === "ap" && c.pid ? apprPayNote(c.pid) : "";
  const t = cashTotals(c);
  const recent = books.entries.filter(e => e.pay && e.pay.kind === c.kind).slice(-25).reverse();
  const opt = (list, sel, word, lab) => `<option value="">Choose ${word}</option>` + list.map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(lab(x))}</option>`).join("");
  const rows = items.map(o => {
    const v = c.apply[o.no] ?? "", on = String(v).trim() !== "", late = daysBetween(o.due, c.date || TODAY);
    return `<tr><td><input type="checkbox" data-c="pick" data-no="${esc(o.no)}" ${on ? "checked" : ""} aria-label="Pay ${esc(o.no)} in full"></td>
      <td>${esc(o.no)}</td><td>${fmtDate(o.date,true)}</td><td>${fmtDate(o.due,true)}${late > 0 ? ` ${late} days late` : ""}</td>
      <td class="amt">${money(o.amt)}</td><td class="amt">${money(o.open)}</td>
      <td class="amt"><input class="amt" inputmode="decimal" data-c="apply" data-no="${esc(o.no)}" value="${esc(v)}" placeholder="0.00" aria-label="Amount to apply to ${esc(o.no)}"></td></tr>`;
  }).join("");
  return `<div class="cash-wrap">
    ${c.done ? `<p class="msg ok" style="margin:0 0 12px">${esc(c.done)}</p>` : ""}
    <section class="panel">
      <h2>${ar ? "Receive a customer payment" : "Pay vendor bills"}</h2>
      <p class="hint">${ar ? "Record money received and apply it to open invoices. It posts a debit to the bank and credits receivables for each invoice, so the customer’s balance and aging update."
        : "Record a payment and apply it to open bills. It posts debits to payables for each bill and a credit to the bank, so the vendor’s balance and aging update."} Anything not applied stays on the ${w}’s account as a credit.</p>
      <div class="fields hdr">
        <label><span class="lbl">${S.party}${REQ}</span><select data-c="pid">${opt(pickParties(S.kind, c.pid), c.pid, w, p => p.name)}</select></label>
        ${partyGapNote(c.pid)}
        <label><span class="lbl">Payment date${REQ}</span>${dateBox(`data-c="date"`, c.date)}</label>
        <label><span class="lbl">${ar ? "Receipt no." : "Payment no."}${REQ}</span><input data-c="no" value="${esc(c.no)}" autocomplete="off"></label>
        <label><span class="lbl">${ar ? "Deposit to" : "Pay from"}${REQ}</span><select data-c="bank">${opt(bankAccounts(), c.bank, "bank account", acctLabel)}${ar ? `<option value="__uf" ${c.bank === "__uf" ? "selected" : ""}>Undeposited funds (deposit later with others)</option>` : ""}</select></label>
        <label><span class="lbl">Location${REQ}</span><select data-c="loc">${opt([...books.locations].sort(byCodeStr), c.loc, "location", dimLabel)}</select></label>
        <label><span class="lbl">Department${REQ}</span><select data-c="dept">${opt([...books.departments].sort(byCodeStr), c.dept, "department", dimLabel)}</select></label>
        <label>Reference<input data-c="ref" value="${esc(c.ref)}" placeholder="Check or transfer no." autocomplete="off"></label>
        <label>${ar ? "Amount received" : "Amount paid"}<input data-c="amount" inputmode="decimal" value="${esc(c.amount)}" placeholder="Total of amounts applied"></label>
        <label>Description<input data-c="memo" value="${esc(c.memo)}"></label>
        ${fxCashField(c)}
      </div>
      ${!c.pid ? `<p class="hint">Choose a ${w} to see their open ${S.doc}s.</p>`
        : items.length ? `<div class="st-wrap"><table class="lines cash-table"><thead><tr><th></th><th>${ar ? "Invoice" : "Bill"} no.</th><th>Date</th><th>Due</th><th class="amt">Original</th><th class="amt">Open</th><th class="amt">Apply</th></tr></thead><tbody>${rows}</tbody></table></div>
          <div class="row" style="margin-top:10px"><button class="btn" data-act="cash-auto">Apply to oldest first</button><button class="btn" data-act="cash-clear">Clear amounts</button></div>`
        : `<p class="hint">This ${w} has no open ${S.doc}s. A payment will be kept on their account as a credit.</p>`}
      ${waitNote}
      ${attBlock(c.att, "cash", "", "Supporting documents")}
      <div class="form-foot"><span class="msg" id="cash-msg"></span>
        <span class="hint" id="cash-totals"></span>
        <button class="btn primary" data-act="cash-save" id="cash-save">${ar ? "Record receipt" : "Record payment"}</button></div>
    </section>
    <section class="panel" style="margin-top:18px">
      <h2>${ar ? "Recent receipts" : "Recent payments"}</h2>
      ${recent.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>${ar ? "Receipt" : "Payment"}</th><th>Date</th><th>${S.party}</th><th>Applied to</th><th class="amt">Amount</th><th>Entry</th>${!ar && downloads ? "<th></th>" : ""}</tr></thead><tbody>
        ${recent.map(e => { const cl = e.lines.filter(l => subOf(l.a) === c.kind), p = partyById((cl.find(l => l.p) || {}).p), amt = cl.reduce((x, l) => x - SUBS[c.kind].sign*(l.d - l.c), 0);
          const docs = [...new Set(cl.filter(l => l.inv).map(l => l.inv))]; const un = cl.filter(l => !l.inv).reduce((x, l) => x - SUBS[c.kind].sign*(l.d - l.c), 0);
          return `<tr><td>${esc(e.pay.no)}</td><td>${fmtDate(e.date,true)}</td><td>${esc(p ? p.name : "")}</td><td>${esc(docs.join(", ") || "–")}${un ? ` <span class="hint">(${NF.format(un/100)} on account)</span>` : ""}</td><td class="amt">${money(amt)}</td><td><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button></td>${!ar && downloads ? `<td><button class="btn mini-btn" data-act="remit-pdf" data-id="${e.id}" title="A PDF for the vendor listing the bills this pays">Remittance</button></td>` : ""}</tr>`; }).join("")}
      </tbody></table></div>` : `<p class="hint">Nothing recorded yet.</p>`}
    </section>
  </div>`;
}
function cashProblem(c, t){
  if (!partyById(c.pid)) return `Choose a ${SUBS[c.kind].party.toLowerCase()}.`;
  if (!c.date) return "Pick a payment date.";
  if (isLocked(c.date)) return lockErr(c.date);
  if (!c.no.trim()) return "Enter a payment number.";
  if (payNoTaken(c.kind, c.no)) return `${c.kind === "ar" ? "Receipt" : "Payment"} number ${c.no.trim()} is already used.`;
  if (!acctById(c.bank) && !(c.bank === "__uf" && c.kind === "ar")) return "Choose a bank account.";
  if (!locById(c.loc)) return "Choose a location.";
  if (!deptById(c.dept)) return "Choose a department.";
  if (t.bad) return t.bad;
  if (!t.amount) return "Enter an amount, or amounts to apply.";
  return "";
}
function updateCashTotals(){
  const c = ui.cash, msg = $("#cash-msg"), btn = $("#cash-save"), tot = $("#cash-totals"); if (!msg || !c) return;
  const t = cashTotals(c), p = cashProblem(c, t);
  tot.textContent = `Applied ${NF.format(t.applied/100)}${t.unapplied ? `, ${NF.format(t.unapplied/100)} on account` : ""}. Total ${NF.format(t.amount/100)}.`;
  msg.textContent = p; msg.className = "msg " + (p ? "bad" : "ok"); btn.disabled = !!p;
}
function cashAuto(){
  const c = ui.cash, items = fxItems(c, openInvoices(c.kind, c.pid)).sort((a, b) => a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
  let left = String(c.amount).trim() ? parseAmt(c.amount) : items.reduce((x, o) => x + o.open, 0);
  if (isNaN(left)) return;
  c.apply = {};
  for (const o of items){ if (left <= 0) break; const u = Math.min(left, o.open); c.apply[o.no] = centsToInput(u); left -= u; }
}
function cashSave(){
  if (ui.cash && ui.cash.fx) return fxCashSave();
  const c = ui.cash, t = cashTotals(c); if (cashProblem(c, t)) return;
  const kind = c.kind, ar = kind === "ar", p = partyById(c.pid), ctrlDefault = sortedAccounts().find(a => a.sub === kind && !a.header);
  if (!ctrlDefault) return;
  const bankId = c.bank === "__uf" ? ufEnsure().id : c.bank;
  const lines = [], side = (amt, x) => ar ? {d:0, c:amt, ...x} : {d:amt, c:0, ...x};
  lines.push(ar ? {a:bankId, d:t.amount, c:0, p:p.id, loc:c.loc, dept:c.dept} : {a:bankId, d:0, c:t.amount, p:p.id, loc:c.loc, dept:c.dept});
  for (const [no, v] of Object.entries(c.apply)){
    const amt = parseAmt(v); if (!amt) continue;
    // spread the application over the document's own receivables or payables lines, in proportion
    const cl = docCtrlLines(kind, no, p.id).filter(l => (ar ? l.d - l.c : l.c - l.d) > 0), base = cl.reduce((x, l) => x + Math.abs(l.d - l.c), 0);
    if (!cl.length || !base){ lines.push(side(amt, {a:ctrlDefault.id, p:p.id, inv:no, loc:c.loc, dept:c.dept})); continue; }
    let left = amt;
    cl.forEach((l, i) => { const part = i === cl.length - 1 ? left : Math.round(amt * Math.abs(l.d - l.c) / base); left -= part; if (part) lines.push(side(part, {a:l.a, p:p.id, inv:no, loc:l.loc, dept:l.dept})); });
  }
  if (t.unapplied) lines.push(side(t.unapplied, {a:ctrlDefault.id, p:p.id, loc:c.loc, dept:c.dept}));
  const pairs = icPairs(lines);
  if (pairs.length){
    const rec = icAcct("rec"), pay = icAcct("pay");
    if (!rec || !pay){ $("#cash-msg").textContent = "This payment moves money between locations. Add intercompany accounts on the Accounts tab first."; return; }
    lines.push(...icLines(pairs, rec.id, pay.id));
  }
  for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
  const entry = {id:uid(), no:nextJeNo(), date:c.date, memo:c.memo.trim() || (ar ? `Payment from ${p.name}` : `Payment to ${p.name}`), pay:{kind, no:c.no.trim(), ...(c.ref.trim() ? {ref:c.ref.trim()} : {})}, lines, ...(c.att && c.att.length ? {att:c.att} : {})};
  books.entries.push(entry); sortEntries(books.entries);
  const docs = Object.keys(c.apply).filter(k => parseAmt(c.apply[k]));
  const done = `Recorded ${ar ? "receipt" : "payment"} ${entry.pay.no} of ${NF.format(t.amount/100)} ${ar ? "from" : "to"} ${p.name} as ${entry.no}${docs.length ? `, applied to ${docs.join(", ")}` : ""}${t.unapplied ? `, with ${NF.format(t.unapplied/100)} on account` : ""}${pairs.length ? ", with intercompany lines" : ""}.`;
  const keepBank = c.bank === "__uf" ? "__uf" : "";
  ui.cash = null; cashState(kind); ui.cash.done = done; if (keepBank) ui.cash.bank = keepBank;
  persist(); render();
}

