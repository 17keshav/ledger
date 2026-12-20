"use strict";
/* ---------- Approval workflows (Settings, Approvals) ----------
   books.wf: rules beyond bill approvals (books.billAppr, js/bill-approval.js), each {on, over (cents; 0 = all)}:
   - je: journal entries (entries with no document, payment or other special kind) over the amount;
   - ar: invoices that take a customer over their credit limit (no amount);
   - po: purchase orders over the amount (o.wait until approved: no bill can be made from it and it can't be emailed);
   - er: expense reports over the amount (js/expense-reports.js submits them; approving posts them).
   Only people whose role can't approve (rolePerm("approve")) need approval. Journal entries and invoices that need it don't
   post: persist() runs wfMark(), which moves them out of books.entries into books.waiting (whole entries, with wait "je"|"ar",
   by (who entered it) and was (a change to a posted entry, which stays as it was until the change is approved)), the way
   bill approvals work. wfApprove posts them, wfDiscard drops them. */
const wfSet = () => { const w = books.wf || (books.wf = {}); for (const k of ["je", "ar", "po", "er"]) w[k] ||= {on:false, over:0}; return w; };
const wfWaiting = () => books.waiting || (books.waiting = []);
const WF_SPECIAL = ["inv", "cn", "pay", "bank", "dpst", "wo", "ppay", "revOf", "dep", "fad", "pr", "prpay", "bld", "sr", "mile", "roy", "amz", "amzr", "alc", "er", "erp", "fxr", "rec", "chan"];
const wfIsJe = e => !WF_SPECIAL.some(k => e[k]) && !e.lines.some(l => l.auto);
const wfAmt = e => e.lines.reduce((t, l) => t + (l.d || 0), 0);
const wfInvAmt = e => e.lines.filter(l => subOf(l.a) === "ar").reduce((t, l) => t + l.d - l.c, 0);
const wfParty = e => partyById((e.lines.find(l => subOf(l.a) === "ar" && l.p) || {}).p);
// The customer's balance with this invoice, if it goes over their credit limit; otherwise 0.
function wfOverLimit(e){
  const p = wfParty(e); if (!p || !(p.limit > 0)) return 0;
  const bal = ageItems(subTxns("ar", "9999-12-31", e.id)[p.id] || [], p.terms, TODAY).items.reduce((t, o) => t + o.open, 0) + wfInvAmt(e);
  return bal > p.limit ? bal : 0;
}
const wfNeeds = (k, amt) => { const r = wfSet()[k]; return !!(r.on && !rolePerm("approve") && (k === "ar" || amt > (r.over || 0))); };
function wfKind(e){ if (e.inv && e.inv.kind === "ar") return "ar"; if (wfIsJe(e)) return "je"; return ""; }
function wfMark(){
  if (!books || books !== auditOf || !books.wf) return;
  const W = wfWaiting(), approver = rolePerm("approve");
  for (let i = books.entries.length - 1; i >= 0; i--){
    const e = books.entries[i], k = wfKind(e); if (!k) continue;
    const ps = auditFull.get(e.id), wi = W.findIndex(x => x.id === e.id);
    if (ps !== undefined && JSON.stringify(e) === ps) continue;
    if (approver){ if (wi >= 0) W.splice(wi, 1); continue; }
    const prev = ps !== undefined ? JSON.parse(ps) : null;
    const need = wi >= 0 || (k === "je" ? wfNeeds("je", wfAmt(e)) : wfNeeds("ar", 0) && wfOverLimit(e) > 0);
    if (!need) continue;
    const w = {...e, wait:k, by:userName() || "", at:TODAY}; if (prev) w.was = true; else delete w.was;
    if (prev) books.entries[i] = prev; else books.entries.splice(i, 1);
    if (wi >= 0) W[wi] = w; else W.push(w);
    ui.wfNote = `${k === "je" ? `Journal entry ${e.no}` : `Invoice ${e.inv.no}`} needs approval, so it isn’t posted yet. It’s waiting under Settings, Approvals.`;
  }
}
X.persist.push(wfMark);
function wfProblem(w){
  const old = books.entries.find(e => e.id === w.id);
  if (isLocked(w.date) || (old && isLocked(old.date))) return `${w.no} is dated in a closed period. Reopen the period or discard it.`;
  if (w.wait === "ar" && invNoTaken("ar", w.inv.no, w.id)) return `Invoice number ${w.inv.no} has since been used. Discard this one and enter it again.`;
  return "";
}
function wfApprove(ids){
  ui.x ||= {}; ui.x.wfErr = "";
  if (!rolePerm("approve")){ ui.x.wfErr = "Your role can’t approve."; return 0; }
  const W = wfWaiting(); let n = 0;
  for (const id of ids){
    const w = W.find(x => x.id === id); if (!w) continue;
    const pr = wfProblem(w); if (pr){ ui.x.wfErr = pr; continue; }
    const e = {...w, apd:TODAY}; delete e.wait; delete e.was; delete e.at;
    if (!books.entries.some(x => x.id === id) && jeNoTaken(e.no, id)) e.no = nextJeNo();
    const i = books.entries.findIndex(x => x.id === id); if (i >= 0) books.entries[i] = e; else books.entries.push(e);
    W.splice(W.indexOf(w), 1); n++;
  }
  if (n){ sortEntries(books.entries); persist(); }
  return n;
}
function wfDiscard(id){ const W = wfWaiting(), i = W.findIndex(x => x.id === id); if (i < 0) return; W.splice(i, 1); persist(); }
// Purchase orders: called by ordSave with the order as it will be saved.
function wfOrderMark(o){
  if (o.kind !== "po") return;
  if (rolePerm("approve")){ delete o.wait; return; }
  if (o.wait || wfNeeds("po", ordTotal(o))){ o.wait = true; o.by = userName() || ""; }
}
const wfPoWaiting = () => orders().filter(o => o.kind === "po" && o.wait && ordStatus(o) === "open");
function wfPoApprove(id){
  const o = ordById(id); if (!o || !rolePerm("approve")) return;
  delete o.wait; o.apd = TODAY; persist();
}
const wfCount = () => wfWaiting().length + wfPoWaiting().length + (typeof erWaiting === "function" ? erWaiting().length : 0);
X.attention.push(att => {
  const n = wfCount(); if (!n) return;
  att.push(["go:approvals", rolePerm("approve") ? `${plural(n, "item is", "items are")} waiting for your approval` : `${plural(n, "item is", "items are")} waiting for approval`, null]);
});
function wfLinesHtml(e){
  return `<table class="ledger" style="margin:6px 0"><thead><tr><th class="l">Account</th><th class="l">Location</th><th class="l">Department</th><th class="l">Memo</th><th class="amt">Debit</th><th class="amt">Credit</th></tr></thead><tbody>${e.lines.map(l => `<tr><td class="l">${esc(lineLabel(l))}</td><td class="l">${esc(dimLabel(locById(l.loc)))}</td><td class="l">${esc(dimLabel(deptById(l.dept)))}</td><td class="l">${esc(l.m || "")}</td><td class="amt">${money(l.d)}</td><td class="amt">${money(l.c)}</td></tr>`).join("")}</tbody></table>`;
}
function renderWorkflows(){
  const S = wfSet(), owner = roleNow() === "owner" && (!usersOn() || roleId() === "owner"), can = rolePerm("approve"), W = wfWaiting(), pos = wfPoWaiting(), bills = apprWaiting();
  const rule = (k, label, amtLabel) => `<div class="wf-rule"><label class="check"><input type="checkbox" data-wf="${k}:on" ${S[k].on ? "checked" : ""} ${owner ? "" : "disabled"}> ${label}</label>
    ${amtLabel ? `<label>${amtLabel}<input data-wf="${k}:over" inputmode="decimal" value="${S[k].over ? centsToInput(S[k].over) : ""}" placeholder="Any amount" ${owner && S[k].on ? "" : "disabled"} style="max-width:10em"></label>` : ""}</div>`;
  const act = (id, kind) => can ? `<button class="btn mini-btn primary" data-act="wf-ok" data-id="${id}" data-k="${kind}">Approve</button> <button class="btn mini-btn danger" data-act="wf-del" data-id="${id}" data-k="${kind}">${kind === "po" ? "Send back" : "Discard"}</button>` : `<span class="hint">Waiting for approval</span>`;
  const rows = W.slice().sort((a, b) => a.date.localeCompare(b.date)).map(e => { const pr = wfProblem(e), p = wfParty(e), lim = e.wait === "ar" ? wfOverLimit(e) : 0;
    return `<tr><td class="l">${e.wait === "ar" ? `Invoice ${esc(e.inv.no)}${p ? `, ${esc(p.name)}` : ""}${lim ? `<div class="hint">Balance would be ${NF.format(lim / 100)}, limit ${NF.format(p.limit / 100)}</div>` : ""}` : `Journal entry ${esc(e.no)}`}${e.was ? `<div class="hint">A change to a posted entry</div>` : ""}</td>
      <td>${fmtDate(e.date, true)}</td><td class="l">${esc(e.memo || "")}<details><summary class="hint">Lines</summary>${wfLinesHtml(e)}</details></td><td class="l">${esc(e.by || "")}</td><td class="amt">${money(e.wait === "ar" ? wfInvAmt(e) : wfAmt(e), false)}</td>
      <td class="amt" style="white-space:nowrap">${pr && can ? `<span class="hint" title="${esc(pr)}">Can’t post yet</span> <button class="btn mini-btn danger" data-act="wf-del" data-id="${e.id}" data-k="e">Discard</button>` : act(e.id, "e")}</td></tr>`; }).join("");
  const poRows = pos.map(o => { const p = partyById(o.party); return `<tr><td class="l"><button class="acct" data-act="ord-edit" data-id="${o.id}">${esc(o.no)}</button>${p ? `, ${esc(p.name)}` : ""}</td><td>${fmtDate(o.date, true)}</td><td class="l">${esc(o.memo || "")}</td><td class="l">${esc(o.by || "")}</td><td class="amt">${money(ordTotal(o), false)}</td><td class="amt" style="white-space:nowrap">${act(o.id, "po")}</td></tr>`; }).join("");
  const erHtml = typeof erApprovalsHtml === "function" ? erApprovalsHtml() : "";
  const head = `<thead><tr><th class="l">What</th><th>Date</th><th class="l">Description</th><th class="l">Entered by</th><th class="amt">Amount</th><th></th></tr></thead>`;
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${ui.x && ui.x.wfMsg ? `<p class="msg ok" style="margin:0">${esc(ui.x.wfMsg)}</p>` : ""}${ui.x && ui.x.wfErr ? `<p class="msg bad" style="margin:0">${esc(ui.x.wfErr)}</p>` : ""}
    <section class="panel stack"><h2>Rules</h2>
      <p class="hint" style="margin:0">Choose what needs approval before it counts. Approval applies to people whose role can’t approve (bookkeepers, and custom roles without “Approve”); what they enter waits here, posting nothing, until someone who can approve does. ${owner ? "" : "Only the owner changes these rules."}</p>
      ${rule("je", "Journal entries need approval", "Only over")}
      ${rule("ar", "Invoices that take a customer over their credit limit need approval", "")}
      ${rule("po", "Purchase orders need approval before a bill is made or they’re emailed", "Only over")}
      ${rule("er", "Expense reports need approval before they’re posted", "Only over")}
      <p class="hint" style="margin:0">Bills have their own rule under <button class="acct" data-act="go" data-view="payables:appr">Payables, Approvals</button>${bills.length ? `, where ${plural(bills.length, "bill is", "bills are")} waiting` : ""}.</p>
    </section>
    <section class="panel stack"><h2>Journal entries and invoices</h2>
      ${rows ? `<div class="st-wrap"><table class="ledger">${head}<tbody>${rows}</tbody></table></div>${can && W.length > 1 ? `<div><button class="btn" data-act="wf-all">Approve all</button></div>` : ""}` : `<p class="hint" style="margin:0">Nothing waiting.</p>`}
    </section>
    <section class="panel stack"><h2>Purchase orders</h2>
      ${poRows ? `<div class="st-wrap"><table class="ledger">${head}<tbody>${poRows}</tbody></table></div>` : `<p class="hint" style="margin:0">Nothing waiting.</p>`}
    </section>
    ${erHtml}
  </div>`;
}
X.view["approvals"] = renderWorkflows;
X.change.push(t => {
  if (!t.dataset.wf) return false;
  const [k, f] = t.dataset.wf.split(":"), S = wfSet();
  if (f === "on") S[k].on = t.checked;
  else { const n = t.value.trim() ? parseAmt(t.value) : 0; if (isNaN(n)) return true; S[k].over = n; }
  persist(); render(); return true;
});
X.act["wf-ok"] = b => {
  ui.x ||= {}; ui.x.wfMsg = ""; const k = b.dataset.k, id = b.dataset.id;
  if (k === "po"){ wfPoApprove(id); ui.x.wfMsg = `Approved purchase order ${(ordById(id) || {}).no || ""}.`; }
  else if (k === "er"){ erApprove(id); }
  else if (wfApprove([id])) ui.x.wfMsg = "Approved and posted.";
  render();
};
X.act["wf-all"] = () => { const n = wfApprove(wfWaiting().map(w => w.id)); ui.x.wfMsg = n ? `Approved and posted ${plural(n, "entry", "entries")}.` : ""; render(); };
X.act["wf-del"] = b => {
  if (!armed(b)) return;
  const k = b.dataset.k, id = b.dataset.id; ui.x ||= {};
  if (k === "po"){ const o = ordById(id); if (o){ o.status = "closed"; delete o.wait; persist(); ui.x.wfMsg = `Closed purchase order ${o.no} without approving it.`; } }
  else if (k === "er") erReject(id);
  else { wfDiscard(id); ui.x.wfMsg = "Discarded."; }
  render();
};
