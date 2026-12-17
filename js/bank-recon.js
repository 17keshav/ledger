"use strict";
/* ---------- Bank reconciliation (Bank import, Reconcile) ----------
   Tick the transactions that appear on a bank or card statement until the cleared balance (the last reconciliation's
   statement balance plus the ticked transactions) equals the statement's ending balance, then finish to save it.
   books.recons: [{id, acct, date (statement date), bal (statement ending balance, in the account's natural sign, cents),
   start (the balance it started from), lines:[{id (entry id), amt (what it moved on the account)}], at (date done)}].
   An entry counts as cleared on an account once a reconciliation lists it; only the latest reconciliation of an account can
   be undone. Reconciling changes no entries, so it works in closed periods too.
   ui.rec: {acct, date, bal (as typed), ticked:[entry ids], msg}; ui.bankTab: "" (import) or "rec". */
const recons = () => books.recons || [];
const reconsOf = acct => recons().filter(r => r.acct === acct).sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
const reconLast = acct => { const l = reconsOf(acct); return l[l.length - 1] || null; };
function reconCleared(acct){ const s = new Set(); for (const r of reconsOf(acct)) for (const x of r.lines) s.add(x.id); return s; }
// What an entry moved on the account, in the account's natural sign: a deposit is + on a bank account, a charge + on a card.
function reconAmt(e, A){ let t = 0; for (const l of e.lines) if (l.a === A.id) t += l.d - l.c; return nat(A, t); }
// Accounts reconciled like a bank: cash accounts, and card or other accounts that bank import or a reconciliation has used.
function reconAccounts(){
  const used = new Set(recons().map(r => r.acct)); for (const e of books.entries) if (e.bank && e.bank.acct) used.add(e.bank.acct);
  return bkAccounts().filter(a => baseCat(a.cat) === "asset-cash" || used.has(a.id));
}
function recState(){
  const accts = reconAccounts();
  if (!ui.rec || !accts.some(a => a.id === ui.rec.acct)) ui.rec = {acct:accts[0] ? accts[0].id : "", date:"", bal:"", ticked:[], msg:null};
  return ui.rec;
}
// Transactions on the account dated on or before the statement date and not yet cleared, oldest first.
function recCandidates(A, date){
  const done = reconCleared(A.id), out = [];
  for (const e of books.entries){ if (e.date > date) break; if (done.has(e.id) || !e.lines.some(l => l.a === A.id)) continue; const amt = reconAmt(e, A); if (amt) out.push({e, amt}); }
  return out;
}
// Reconciled transactions that were since deleted or changed on the account: [{r (the reconciliation), A, x (its line), e, now}].
function reconChanges(){
  const out = [], byId = new Map(books.entries.map(e => [e.id, e]));
  for (const r of recons()){ const A = acctById(r.acct); if (!A) continue;
    for (const x of r.lines){ const e = byId.get(x.id), now = e ? reconAmt(e, A) : 0; if (now !== x.amt) out.push({r, A, x, e, now}); } }
  return out;
}
function recFigures(){
  const R = recState(), A = acctById(R.acct); if (!A) return null;
  const last = reconLast(A.id), start = last ? last.bal : 0, date = R.date || TODAY, cand = recCandidates(A, date);
  const ticked = new Set(R.ticked.filter(id => cand.some(c => c.e.id === id)));
  const cleared = start + cand.reduce((t, c) => t + (ticked.has(c.e.id) ? c.amt : 0), 0);
  const stmt = String(R.bal).trim() ? parseMoney(R.bal) : NaN, diff = isNaN(stmt) ? NaN : stmt - cleared;
  const why = !R.date ? "Enter the statement date." : R.date > TODAY ? "The statement date can’t be after today."
    : last && R.date < last.date ? `The statement date can’t be before the last reconciliation, ${fmtDate(last.date)}.`
    : isNaN(stmt) ? "Enter the statement’s ending balance." : diff ? `There’s a difference of ${NF.format(Math.abs(diff) / 100)}. Tick or untick transactions until it’s zero, or check the ending balance.` : "";
  return {R, A, last, start, date, cand, ticked, cleared, stmt, diff, why};
}
function renderRecon(){
  const accts = reconAccounts(), F = recFigures();
  if (!F) return `<section class="panel">${emptyState("No bank or card accounts to reconcile", "Add a bank account or credit card on the Import statement tab, or a cash account under Settings, Accounts.", `<button class="btn" data-act="bank-tab" data-v="">Import statement</button>`)}</section>`;
  const {R, A, last, start, cand, ticked, cleared, stmt, diff, why} = F, card = bkIsCard(A);
  const rows = cand.map(({e, amt}) => `<tr class="${ticked.has(e.id) ? "on" : ""}"><td><input type="checkbox" data-rec-tick="${e.id}" ${ticked.has(e.id) ? "checked" : ""} aria-label="Cleared: ${esc(e.no)} ${esc(e.memo || "")}"></td>
      <td>${fmtDate(e.date, true)}</td><td class="l">${esc(e.no || "")}</td><td class="l" style="white-space:normal">${esc(e.memo || "")}</td>
      <td class="amt">${amt > 0 ? NF.format(amt / 100) : ""}</td><td class="amt">${amt < 0 ? NF.format(-amt / 100) : ""}</td></tr>`).join("");
  const hist = [...reconsOf(A.id)].reverse(), changed = new Set(reconChanges().map(c => c.r.id));
  const histRows = hist.map((r, i) => `<tr><td>${fmtDate(r.date)}</td><td class="amt">${NF.format(r.bal / 100)}</td><td class="amt">${r.lines.length.toLocaleString()}</td><td>${fmtDate(r.at)}</td>
      <td>${changed.has(r.id) ? stPill("Changed since", "bad", "A transaction it cleared was changed or deleted afterwards. See the books health check.") : stPill("Balanced", "ok")}</td>
      <td class="amt">${i === 0 ? `<button class="btn mini-btn danger" data-act="rec-undo" data-id="${r.id}" data-confirm title="Its transactions go back to not cleared">Undo</button>` : ""}</td></tr>`).join("");
  return `<section class="panel stack">
      <div class="fields hdr">
        <label><span class="lbl">Account${REQ}</span><select data-rec="acct">${accts.map(a => `<option value="${a.id}" ${a.id === A.id ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
        <label><span class="lbl">Statement date${REQ}</span>${dateBox(`data-rec="date"`, R.date)}</label>
        <label><span class="lbl">Statement ending balance${REQ}</span><input data-rec="bal" inputmode="decimal" value="${esc(R.bal)}" placeholder="0.00"></label>
      </div>
      <p class="hint" style="margin:0">Tick each transaction that appears on the statement. When the cleared balance equals the statement’s ending balance${card ? " (the amount owed)" : ""}, finish to save the reconciliation. Transactions left unticked, such as cheques not yet cashed, wait for the next statement.</p>
      <div class="rec-figs">
        <div><span>Starting balance</span><b>${NF.format(start / 100)}</b><small>${last ? `Reconciled ${esc(fmtDate(last.date))}` : "Never reconciled"}</small></div>
        <div><span>${card ? "Charges less payments ticked" : "Deposits less withdrawals ticked"}</span><b>${NF.format((cleared - start) / 100)}</b><small>${plural(ticked.size, "transaction", "transactions")}</small></div>
        <div><span>Cleared balance</span><b>${NF.format(cleared / 100)}</b></div>
        <div><span>Statement ending balance</span><b>${isNaN(stmt) ? "–" : NF.format(stmt / 100)}</b></div>
        <div class="${isNaN(diff) ? "" : diff ? "bad" : "ok"}"><span>Difference</span><b>${isNaN(diff) ? "–" : NF.format(diff / 100)}</b></div>
      </div>
      ${R.msg ? `<p class="msg ${R.msg.bad ? "bad" : "ok"}" style="margin:0">${esc(R.msg.text)}</p>` : ""}
      <div class="ent-head"><h2>Not yet cleared <span class="hint">(${cand.length.toLocaleString()}${R.date ? `, to ${esc(fmtDate(R.date, true))}` : ""})</span></h2>
        <div class="row"><button class="btn" data-act="rec-imported" ${(f => cand.some(c => f(c.e)))(recImported(A)) ? "" : "disabled"} title="Tick the transactions that came from, or were matched to, a statement you imported">Tick imported</button><button class="btn" data-act="rec-all" ${cand.length ? "" : "disabled"}>Tick all</button><button class="btn" data-act="rec-none" ${ticked.size ? "" : "disabled"}>Untick all</button></div></div>
      ${cand.length ? `<div class="st-wrap"><table class="aging rec-table"><thead><tr><th></th><th>Date</th><th class="l">No.</th><th class="l">Description</th><th class="amt">${card ? "Charge" : "In"}</th><th class="amt">${card ? "Payment" : "Out"}</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="hint" style="margin:0">Every transaction ${R.date ? "to this date " : ""}is cleared.</p>`}
      <div class="form-foot"><span class="msg ${why ? "bad" : "ok"}">${esc(why || "Balanced. Finish to save the reconciliation.")}</span>
        <button class="btn primary" data-act="rec-finish" ${why ? "disabled" : ""}>Finish reconciliation</button></div>
    </section>
    <section class="panel">
      <h2>Reconciliation history <span class="hint">(${hist.length})</span></h2>
      ${hist.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th>Statement date</th><th class="amt">Ending balance</th><th class="amt">Cleared</th><th>Done on</th><th>Status</th><th></th></tr></thead><tbody>${histRows}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No reconciliations of ${esc(A.name)} yet.</p>`}
    </section>`;
}
function recFinish(){
  const F = recFigures(); if (!F || F.why) return;
  const {R, A, start, cand, ticked, stmt} = F, lines = cand.filter(c => ticked.has(c.e.id)).map(c => ({id:c.e.id, amt:c.amt}));
  (books.recons || (books.recons = [])).push({id:"rc" + uid(), acct:A.id, date:R.date, bal:stmt, start, lines, at:TODAY});
  ui.rec = {acct:A.id, date:"", bal:"", ticked:[], msg:{text:`Reconciled ${A.name} through ${fmtDate(R.date)}: ${plural(lines.length, "transaction", "transactions")} cleared, ending balance ${NF.format(stmt / 100)}.`}};
  persist(); render();
}
function recUndo(id){
  const r = recons().find(x => x.id === id); if (!r || reconLast(r.acct) !== r) return;
  books.recons = recons().filter(x => x !== r); if (!books.recons.length) delete books.recons;
  ui.rec = {acct:r.acct, date:r.date, bal:centsToInput(r.bal), ticked:r.lines.map(x => x.id), msg:{text:`Undid the reconciliation to ${fmtDate(r.date)}. Its transactions are ticked again below, ready to finish once more.`}};
  persist(); render();
}
// Transactions that came from, or were matched to, a statement imported into this account.
function recImported(A){
  const ids = new Set(); for (const [k, id] of Object.entries(books.bankLinks || {})) if (k.startsWith(A.id + "|")) ids.add(id);
  return e => (e.bank && e.bank.acct === A.id) || ids.has(e.id);
}
const bankTabs = () => `<div class="seg sub-tabs" role="group" aria-label="Bank">${[["", "Import statement"], ["rec", "Reconcile"], ["dep", "Deposits"]].map(([k, l]) => `<button class="btn ${(ui.bankTab || "") === k ? "on" : ""}" data-act="bank-tab" data-v="${k}" aria-pressed="${(ui.bankTab || "") === k}">${l}</button>`).join("")}</div>`;
// For Month-end close: every bank-like account with activity by the period end has a reconciliation to within a week of it.
function clRecon(m){
  const accts = reconAccounts().filter(a => books.entries.some(e => e.date <= m.end && e.lines.some(l => l.a === a.id)));
  if (!accts.length) return null;
  const miss = accts.filter(a => !reconsOf(a.id).some(r => r.date >= addDays(m.end, -6)));
  return miss.length ? {ok:false, text:`Not reconciled to ${fmtDate(m.end)}: ${miss.map(a => a.name).join(", ")}.`} : {ok:true, text:`${plural(accts.length, "account", "accounts")} reconciled to ${fmtDate(m.end)}.`};
}
