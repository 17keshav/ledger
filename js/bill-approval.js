"use strict";
/* ---------- Approving bills (Payables, Approvals) ----------
   books.billAppr {on, over (cents; 0 = every bill)}. When on, a bill a bookkeeper enters over that amount doesn't post: it's
   kept, whole, in books.billsWaiting (with inv.wait) until the owner approves it, so it isn't owed, isn't in the reports or
   aging, and no payment can settle it. A bookkeeper changing the amount of a bill already posted leaves the posted bill as it
   was and keeps the change waiting (w.was); approving it replaces the posted bill. Bills the owner enters need no approval,
   and the owner saving a waiting bill approves it.
   persist() calls apprMark() first, which moves those bills out of books.entries. apprApprove() posts them (inv.apd = date). */
const apprSet = () => books.billAppr || (books.billAppr = {on:false, over:0});
const apprWaiting = () => books.billsWaiting || (books.billsWaiting = []);
const billWaits = e => !!(e && e.inv && e.inv.kind === "ap" && e.inv.wait);
const billAmt = e => Math.abs(e.lines.filter(l => subOf(l.a) === "ap").reduce((t, l) => t + l.c - l.d, 0));
const billVendor = e => partyById((e.lines.find(l => subOf(l.a) === "ap" && l.p) || {}).p);
function apprMark(){
  if (!books || books !== auditOf) return;
  const S = apprSet(), bk = roleNow() !== "owner", W = apprWaiting();
  for (let i = books.entries.length - 1; i >= 0; i--){
    const e = books.entries[i]; if (!e.inv || e.inv.kind !== "ap") continue;
    const ps = auditFull.get(e.id), wi = W.findIndex(x => x.id === e.id);
    if (ps !== undefined && JSON.stringify(e) === ps) continue;
    if (!bk){ if (wi >= 0) W.splice(wi, 1); continue; }
    const prev = ps !== undefined ? JSON.parse(ps) : null;
    // An edit that keeps the posted amount is an ordinary edit (a change already waiting stays waiting).
    if (prev && billAmt(e) === billAmt(prev)) continue;
    if (wi < 0 && !(S.on && billAmt(e) > (S.over || 0))) continue;
    const w = {...e, inv:{...e.inv, wait:true}}; delete w.inv.apd; if (prev) w.was = true; else delete w.was;
    if (prev) books.entries[i] = prev; else books.entries.splice(i, 1);
    if (wi >= 0) W[wi] = w; else W.push(w);
  }
}
// Why a waiting bill can't be posted now, or "".
function apprProblem(w){
  const old = books.entries.find(e => e.id === w.id), v = billVendor(w);
  if (isLocked(w.date) || (old && isLocked(old.date))) return `Bill ${w.inv.no} is dated in a closed period. Reopen the period, or change the bill's date, then approve it.`;
  if (invNoTaken("ap", w.inv.no, w.id, v ? v.id : "")) return `Bill number ${w.inv.no} is already used for ${v ? v.name : "this vendor"}. Change the bill's number, then approve it.`;
  return "";
}
function apprApprove(ids){
  if (roleNow() !== "owner"){ ui.apprErr = "Only the owner can approve bills."; return 0; }
  const W = apprWaiting(); let n = 0; ui.apprErr = "";
  for (const id of ids){
    const w = W.find(x => x.id === id); if (!w) continue;
    const pr = apprProblem(w); if (pr){ ui.apprErr = pr; continue; }
    const e = {...w, inv:{...w.inv, apd:TODAY}}; delete e.inv.wait; delete e.was;
    const i = books.entries.findIndex(x => x.id === id); if (i >= 0) books.entries[i] = e; else books.entries.push(e);
    W.splice(W.indexOf(w), 1); n++;
  }
  if (n){ sortEntries(books.entries); persist(); }
  return n;
}
function apprDiscard(id){ const W = apprWaiting(), i = W.findIndex(x => x.id === id); if (i < 0) return null; const [w] = W.splice(i, 1); persist(); return w; }
const apprPill = e => billWaits(e) ? stPill("Awaiting approval", "warn", "Not posted until the owner approves it") + " " : "";
// The note on Pay bills and Pay several bills about bills that can't be paid yet.
function apprPayNote(pid){
  const list = apprWaiting().filter(e => !pid || (billVendor(e) || {}).id === pid);
  if (!list.length) return "";
  return `<p class="hint" style="margin:0">${plural(list.length, "bill", "bills")}${pid ? " from this vendor" : ""} (${cur(list.reduce((t, e) => t + billAmt(e), 0))}) ${list.length === 1 ? "is" : "are"} waiting for approval, so ${list.length === 1 ? "it isn’t" : "they aren’t"} posted or payable yet. <button class="acct" data-act="subview" data-sub="ap" data-v="appr">See approvals</button></p>`;
}
function apprAttention(att){
  const W = apprWaiting(); if (!W.length) return;
  att.push(["appr", roleNow() === "owner" ? `${plural(W.length, "bill is", "bills are")} waiting for your approval` : `${plural(W.length, "bill is", "bills are")} waiting for the owner’s approval`, W.reduce((t, e) => t + billAmt(e), 0)]);
}
// The Actions menu of a waiting bill's preview.
function apprActions(e){
  const owner = roleNow() === "owner";
  return [owner ? rmItem("appr-ok", e.id, "Approve and post") : "", rmItem("doc-edit", e.id, "Edit"), rmItem("dv-print", e.id, "Print"), rmItem("appr-del", e.id, e.was ? "Discard the change" : "Discard", "", "danger")].filter(Boolean);
}
function renderApprovals(){
  const S = apprSet(), owner = roleNow() === "owner", list = apprWaiting().slice().sort((a, b) => (a.inv.due || a.date).localeCompare(b.inv.due || b.date));
  const recent = books.entries.filter(e => e.inv && e.inv.kind === "ap" && e.inv.apd).sort((a, b) => b.inv.apd.localeCompare(a.inv.apd)).slice(0, 10);
  const rows = list.map(e => { const v = billVendor(e), old = e.was ? books.entries.find(x => x.id === e.id) : null, pr = apprProblem(e);
    return `<tr><td class="l">${esc(v ? v.name : "")}</td><td class="l"><button class="acct" data-act="appr-view" data-id="${e.id}">${esc(e.inv.no)}</button>${e.was ? `<div class="hint">Change to a posted bill${old ? `, was ${NF.format(billAmt(old) / 100)}` : ""}</div>` : ""}</td><td>${fmtDate(e.date, true)}</td><td>${e.inv.due ? fmtDate(e.inv.due, true) : "–"}</td><td class="amt">${money(billAmt(e), false)}</td>
      <td class="amt" style="white-space:nowrap">${owner ? pr ? `<span class="hint" title="${esc(pr)}">Can’t post yet</span>` : `<button class="btn mini-btn primary" data-act="appr-ok" data-id="${e.id}">Approve</button>` : `<span class="hint">Waiting for the owner</span>`}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${ui.apprMsg ? `<p class="msg ok" style="margin:0">${esc(ui.apprMsg)}</p>` : ""}${ui.apprErr ? `<p class="msg bad" style="margin:0">${esc(ui.apprErr)}</p>` : ""}
    <section class="panel stack">
      <h2>Approval settings</h2>
      <label class="check"><input type="checkbox" data-appr="on" ${S.on ? "checked" : ""} ${owner ? "" : "disabled"}> Bills a bookkeeper enters need the owner’s approval before they’re posted</label>
      <label style="max-width:22em">Only bills over<input data-appr="over" inputmode="decimal" value="${S.over ? centsToInput(S.over) : ""}" placeholder="Every bill" ${owner && S.on ? "" : "disabled"}></label>
      <p class="hint" style="margin:0">${owner ? "A waiting bill isn’t posted: it isn’t owed, it’s not in payables, the reports or stock, and nothing can pay it until you approve it. If a bookkeeper changes the amount of a posted bill, the bill stays as it was and the change waits here. Bills you enter or save as the owner need no approval." : "Only the owner can change these settings and approve bills. Roles are set in Settings, Users and roles."}</p>
    </section>
    <section class="panel stack">
      <div class="ent-head"><h2>Waiting for approval <span class="hint">(${list.length})</span></h2>${owner && list.some(e => !apprProblem(e)) ? `<button class="btn" data-act="appr-all">Approve all</button>` : ""}</div>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Vendor</th><th class="l">Bill no.</th><th>Date</th><th>Due</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No bills waiting", S.on ? "Bills a bookkeeper enters will wait here for the owner’s approval." : "Turn on approvals above to have bills wait for the owner before they’re posted.", "")}
    </section>
    ${recent.length ? `<section class="panel stack"><h2>Approved recently</h2><div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Vendor</th><th class="l">Bill no.</th><th>Approved</th><th class="amt">Amount</th></tr></thead><tbody>${recent.map(e => { const v = billVendor(e); return `<tr><td class="l">${esc(v ? v.name : "")}</td><td class="l"><button class="acct" data-act="doc-view" data-id="${e.id}">${esc(e.inv.no)}</button></td><td>${fmtDate(e.inv.apd, true)}</td><td class="amt">${money(billAmt(e), false)}</td></tr>`; }).join("")}</tbody></table></div></section>` : ""}
  </div>`;
}
