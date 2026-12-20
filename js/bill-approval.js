"use strict";
/* ---------- Approving bills (Payables, Approvals) ----------
   books.billAppr {on, over (cents; 0 = every bill)}: when on, a bill a bookkeeper enters (or changes the amount of) over that
   amount waits for the owner: e.inv.wait = true. The owner approves it (apprApprove: wait removed, e.inv.apd = date), and
   until then it can't be paid: openInvoices() leaves it out of Pay bills, Pay several bills, bank matching and prepayments.
   It still counts as owed in payables and the reports. Bills the owner enters need no approval.
   persist() calls apprMark() first: it carries wait and apd over when an edit rebuilt the entry, marks new or changed bills,
   and puts wait back if a bookkeeper took it off (only the owner approves). */
const apprSet = () => books.billAppr || (books.billAppr = {on:false, over:0});
const billWaits = e => !!(e && e.inv && e.inv.kind === "ap" && e.inv.wait);
const billAmt = e => Math.abs(e.lines.filter(l => subOf(l.a) === "ap").reduce((t, l) => t + l.c - l.d, 0));
const apprWaiting = () => books.entries.filter(billWaits);
// Bill numbers waiting for approval for one vendor (keys), for openInvoices().
function apprWaitNos(pid){
  const s = new Set();
  for (const e of books.entries) if (billWaits(e) && e.lines.some(l => subOf(l.a) === "ap" && l.p === pid)) s.add(keyOf(e.inv.no));
  return s;
}
function apprMark(){
  if (!books || books !== auditOf) return;
  const S = apprSet(), bk = roleNow() !== "owner";
  for (const e of books.entries){
    if (!e.inv || e.inv.kind !== "ap") continue;
    const ps = auditFull.get(e.id);
    if (ps === undefined){
      if (S.on && bk && !e.inv.apd && billAmt(e) > (S.over || 0)) e.inv.wait = true;
      continue;
    }
    const now = JSON.stringify(e); if (now === ps) continue;
    const prev = JSON.parse(ps), pi = prev.inv || {};
    if (!("wait" in e.inv) && !("apd" in e.inv)){ if (pi.wait) e.inv.wait = true; if (pi.apd) e.inv.apd = pi.apd; }
    if (!bk) continue;
    if (pi.wait && !e.inv.wait){ e.inv.wait = true; delete e.inv.apd; }
    else if (S.on && !e.inv.wait && billAmt(e) !== billAmt(prev) && billAmt(e) > (S.over || 0)){ e.inv.wait = true; delete e.inv.apd; }
  }
}
function apprApprove(ids){
  if (roleNow() !== "owner"){ setStatus("Only the owner can approve bills", true); return 0; }
  let n = 0;
  for (const id of ids){ const e = books.entries.find(x => x.id === id); if (!billWaits(e) || isLocked(e.date)) continue; delete e.inv.wait; e.inv.apd = TODAY; n++; }
  if (n) persist();
  return n;
}
const apprPill = e => billWaits(e) ? stPill("Awaiting approval", "warn", "The owner needs to approve this bill before it can be paid") + " " : "";
// The note on Pay bills and Pay several bills about bills that can't be paid yet.
function apprPayNote(pid){
  const list = apprWaiting().filter(e => !pid || e.lines.some(l => subOf(l.a) === "ap" && l.p === pid));
  if (!list.length) return "";
  return `<p class="hint" style="margin:0">${plural(list.length, "bill", "bills")}${pid ? " from this vendor" : ""} (${cur(list.reduce((t, e) => t + billAmt(e), 0))}) ${list.length === 1 ? "is" : "are"} waiting for approval and can’t be paid yet. <button class="acct" data-act="subview" data-sub="ap" data-v="appr">See approvals</button></p>`;
}
function apprAttention(att){
  const n = apprWaiting().length; if (!n) return;
  const amt = apprWaiting().reduce((t, e) => t + billAmt(e), 0);
  att.push(["appr", roleNow() === "owner" ? `${plural(n, "bill is", "bills are")} waiting for your approval` : `${plural(n, "bill is", "bills are")} waiting for the owner’s approval`, amt]);
}
function renderApprovals(){
  const S = apprSet(), owner = roleNow() === "owner", list = apprWaiting().slice().sort((a, b) => (a.inv.due || a.date).localeCompare(b.inv.due || b.date));
  const msg = ui.apprMsg || "";
  const vendorOf = e => partyById((e.lines.find(l => subOf(l.a) === "ap" && l.p) || {}).p);
  const recent = books.entries.filter(e => e.inv && e.inv.kind === "ap" && e.inv.apd).sort((a, b) => b.inv.apd.localeCompare(a.inv.apd)).slice(0, 10);
  const rows = list.map(e => { const v = vendorOf(e), locked = isLocked(e.date);
    return `<tr><td class="l">${esc(v ? v.name : "")}</td><td class="l"><button class="acct" data-act="doc-view" data-id="${e.id}">${esc(e.inv.no)}</button></td><td>${fmtDate(e.date, true)}</td><td>${e.inv.due ? fmtDate(e.inv.due, true) : "–"}</td><td class="amt">${money(billAmt(e), false)}</td>
      <td class="amt">${owner ? locked ? `<span class="hint">In a closed period</span>` : `<button class="btn mini-btn primary" data-act="appr-ok" data-id="${e.id}">Approve</button>` : `<span class="hint">Waiting for the owner</span>`}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${msg ? `<p class="msg ok" style="margin:0">${esc(msg)}</p>` : ""}
    <section class="panel stack">
      <h2>Approval settings</h2>
      <label class="check"><input type="checkbox" data-appr="on" ${S.on ? "checked" : ""} ${owner ? "" : "disabled"}> Bills a bookkeeper enters need the owner’s approval before they can be paid</label>
      <label style="max-width:22em">Only bills over<input data-appr="over" inputmode="decimal" value="${S.over ? centsToInput(S.over) : ""}" placeholder="Every bill" ${owner && S.on ? "" : "disabled"}></label>
      <p class="hint" style="margin:0">${owner ? "A waiting bill still counts as owed, but it’s left out of Pay bills, Pay several bills and bank matching until you approve it. If a bookkeeper changes the amount of an approved bill, it waits again. Bills you enter as the owner need no approval." : "Only the owner can change these settings and approve bills. Roles are set in Settings, Users and roles."}</p>
    </section>
    <section class="panel stack">
      <div class="ent-head"><h2>Waiting for approval <span class="hint">(${list.length})</span></h2>${owner && list.some(e => !isLocked(e.date)) ? `<button class="btn" data-act="appr-all">Approve all</button>` : ""}</div>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Vendor</th><th class="l">Bill no.</th><th>Date</th><th>Due</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No bills waiting", S.on ? "Bills a bookkeeper enters will wait here for the owner’s approval." : "Turn on approvals above to have bills wait for the owner before they’re paid.", "")}
    </section>
    ${recent.length ? `<section class="panel stack"><h2>Approved recently</h2><div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Vendor</th><th class="l">Bill no.</th><th>Approved</th><th class="amt">Amount</th></tr></thead><tbody>${recent.map(e => { const v = vendorOf(e); return `<tr><td class="l">${esc(v ? v.name : "")}</td><td class="l"><button class="acct" data-act="doc-view" data-id="${e.id}">${esc(e.inv.no)}</button></td><td>${fmtDate(e.inv.apd, true)}</td><td class="amt">${money(billAmt(e), false)}</td></tr>`; }).join("")}</tbody></table></div></section>` : ""}
  </div>`;
}
