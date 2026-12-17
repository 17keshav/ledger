"use strict";
/* ---------- Month-end close checklist (sidebar, Month-end close) ----------
   The steps to finish each fiscal period, ticked off one period at a time. Steps the app can check (bank imports, recurring
   entries, depreciation, royalties, stock below zero, backup, closing the books) are ticked automatically when the books show
   they are done; any step can also be ticked by hand. books.closeSteps: {hide:[step ids], custom:[{id, name}]};
   books.closeDone: {periodEnd: {stepId: "yyyy-mm-dd" ticked}}. ui.close: {end, adding, name, msg}. */
const CLOSE_STEPS = [
  {id:"bank", name:"Import bank and card transactions", go:"bank-import", check:clBank},
  {id:"recon", name:"Reconcile bank and card statements", go:"bank-import", hint:"Enter each statement’s ending balance under Bank import, Reconcile."},
  {id:"rec", name:"Create recurring entries", go:"recurring", check:clRecurring},
  {id:"dep", name:"Post depreciation", go:"fixed-assets", check:clDep},
  {id:"roy", name:"Book royalties", go:"royalty-report", check:clRoy},
  {id:"stock", name:"Count stock and fix quantities below zero", go:"inventory", check:clStock},
  {id:"ar", name:"Review receivables aging", go:"receivables", hint:"Follow up overdue invoices and apply any unapplied payments."},
  {id:"ap", name:"Review payables aging", go:"payables", hint:"Check every bill for the period is entered and vendor credits are applied."},
  {id:"tax", name:"Review sales tax", go:"sales-tax"},
  {id:"pl", name:"Review the P&L and balance sheet", go:"profit-and-loss", hint:"Look for unusual amounts and compare with the budget."},
  {id:"backup", name:"Download a backup", check:clBackup},
  {id:"lock", name:"Close the books", check:clLock}
];
const clSet = () => books.closeSteps || {};
const clSteps = () => [...CLOSE_STEPS.filter(s => !(clSet().hide || []).includes(s.id)), ...(clSet().custom || []).map(c => ({...c, custom:true}))]
  // Closing the books stays last.
  .sort((a, b) => (a.id === "lock") - (b.id === "lock"));
const clDone = end => (books.closeDone || {})[end] || {};
const clPeriodName = m => `${fiscalYearOf(m.start).label} period ${m.n}`;
// Fiscal periods to choose from: the last two fiscal years and this one, newest first.
function clPeriods(){
  const out = []; let fy = fiscalYearOf(TODAY);
  for (let i = 0; i < 3; i++){ out.push(...[...fy.months].reverse().filter(m => m.start <= TODAY)); fy = fiscalYearOf(addDays(fy.start, -1)); }
  return out;
}
// The period to close next: once the books have been closed, the oldest ended period after the closing date; before that, the
// last period that has ended. When every ended period is closed, this period.
function clDefault(){
  const ps = clPeriods(), open = ps.filter(m => m.end < TODAY && m.end > lockDate());
  return (open.length ? (lockDate() ? open[open.length - 1] : open[0]) : ps[0]) || monthAt(TODAY).m;
}
function clPeriod(){
  const S = ui.close || (ui.close = {end:"", adding:false, name:"", msg:null});
  const ps = clPeriods(); let m = S.end && ps.find(p => p.end === S.end);
  if (!m){ m = clDefault(); S.end = m.end; }
  return m;
}

/* Automatic checks: {ok, text}, or null when the step can only be ticked by hand. */
function clBank(m){
  const last = books.entries.reduce((d, e) => e.bank && e.date > d ? e.date : d, "");
  if (!last) return null;
  return last >= m.end ? {ok:true, text:`Imported through ${fmtDate(last)}.`} : {ok:false, text:`Imported only through ${fmtDate(last)}.`};
}
function clRecurring(m){
  const list = (books.recurring || []).filter(r => { const d = recDate(r, r.n || 0); return d <= m.end && !(r.end && d > r.end); });
  if (!(books.recurring || []).length) return {ok:true, text:"No recurring schedules."};
  return list.length ? {ok:false, text:`${plural(list.length, "schedule has", "schedules have")} entries due by ${fmtDate(m.end)} not yet created.`} : {ok:true, text:"Every entry due is created."};
}
function clDep(m){
  if (!faList().length) return {ok:true, text:"No fixed assets."};
  const due = faDue(m.end);
  return due.length ? {ok:false, text:`Depreciation isn’t posted for ${plural(due.length, "period", "periods")} through ${fmtDate(m.end)}.`} : {ok:true, text:"Posted through this period."};
}
// Royalties earned on sales through the period end, less what royalty bills dated by then booked.
function clRoyLeft(end){
  const earned = new Map();
  for (const s of roySales("0000-01-01", end)) if (s.rate != null){ const k = keyOf(s.lic); earned.set(k, (earned.get(k) || 0) + royOf(s)); }
  let left = 0, n = 0;
  for (const [k, amt] of earned){
    const booked = books.entries.filter(e => e.roy && keyOf(e.roy.lic) === k && e.date <= end).reduce((t, e) => t + royTotal(e) - (e.roy.short || 0), 0);
    if (amt - booked > 0){ left += amt - booked; n++; }
  }
  return {left, n, any:earned.size > 0};
}
function clRoy(m){
  const r = clRoyLeft(m.end);
  if (!r.any) return {ok:true, text:"No licensed sales."};
  return r.left > 0 ? {ok:false, text:`${NF.format(r.left / 100)} earned by ${plural(r.n, "licensor", "licensors")} isn’t booked yet.`} : {ok:true, text:"Booked through this period."};
}
function clStock(m){
  if (!items().length) return null;
  const neg = new Set(); for (const s of stockSums(m.end).values()) if (s.q < -1e-9) neg.add(s.item);
  return neg.size ? {ok:false, text:`${plural(neg.size, "item is", "items are")} below zero on ${fmtDate(m.end)}. Count the stock, then fix it under Inventory.`} : null;
}
function clBackup(m){
  if (!downloads) return null;
  const at = backupAt();
  if (!at) return {ok:false, text:"No backup downloaded yet."};
  const d = new Date(at), iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return iso > m.end ? {ok:true, text:`Downloaded ${fmtDate(iso)}.`} : {ok:false, text:`Last downloaded ${fmtDate(iso)}, before the period ended.`};
}
function clLock(m){
  const L = lockDate();
  return L >= m.end ? {ok:true, text:`Closed through ${fmtDate(L)}.`} : {ok:false, text:L ? `Closed only through ${fmtDate(L)}.` : "The books are open."};
}
// Each step's state for a period: {s, chk (the automatic result or null), hand (date ticked by hand), done}.
function clRows(m){
  const done = clDone(m.end);
  return clSteps().map(s => { const chk = s.check ? s.check(m) : null, hand = done[s.id] || ""; return {s, chk, hand, done:!!hand || !!(chk && chk.ok)}; });
}
// For Home: the next period to close and how many steps are left, or null.
function clAttention(){
  const m = clDefault(); if (!(m.end < TODAY) || m.end <= lockDate()) return null;
  const rows = clRows(m), left = rows.filter(r => !r.done).length;
  return left ? {m, left, n:rows.length} : null;
}

function renderClose(){
  const m = clPeriod(), S = ui.close, rows = clRows(m), nDone = rows.filter(r => r.done).length, ended = m.end < TODAY;
  const step = r => {
    const s = r.s, auto = r.chk && r.chk.ok;
    const go = s.id === "backup" ? `<button class="btn" data-act="cl-backup">Download a backup</button>`
      : s.id === "lock" ? (lockDate() >= m.end ? "" : ended ? `<button class="btn primary" data-act="cl-lock">Close through ${esc(fmtDate(m.end))}</button>` : `<span class="hint">The period hasn’t ended yet.</span>`)
      : s.go ? `<button class="btn" data-act="cl-go" data-step="${s.id}">Open ${esc(VIEWS[s.go])}</button>` : "";
    return `<li class="cl-step${r.done ? " done" : ""}">
      <label class="cl-tick"><input type="checkbox" data-cl-tick="${s.id}" ${r.done ? "checked" : ""} ${auto ? "disabled" : ""} aria-label="${esc(s.name)}"></label>
      <div class="cl-body"><div class="cl-name">${esc(s.name)}</div>
        ${r.chk ? `<div class="cl-chk ${r.chk.ok ? "ok" : "bad"}">${r.chk.ok ? "✓ " : ""}${esc(r.chk.text)}</div>` : ""}
        ${r.hand && !auto ? `<div class="hint">Ticked ${esc(fmtDate(r.hand))}${r.chk && !r.chk.ok ? ", although the check above isn’t met" : ""}.</div>` : ""}
        ${s.hint && !r.done ? `<div class="hint">${esc(s.hint)}</div>` : ""}
      </div>
      <div class="cl-acts">${r.done && s.id !== "lock" ? "" : go}${s.custom ? `<button class="btn" data-act="cl-del" data-step="${s.id}" aria-label="Remove the step ${esc(s.name)}">Remove</button>` : `<button class="linkish" data-act="cl-hide" data-step="${s.id}" title="Remove this step from the checklist">Not needed</button>`}</div>
    </li>`;
  };
  const hidden = CLOSE_STEPS.filter(s => (clSet().hide || []).includes(s.id));
  return `<section class="panel stack">
    <div class="ent-head"><h2>Month-end close</h2>
      <label>Period<select data-cl="end">${clPeriods().map(p => `<option value="${p.end}" ${p.end === m.end ? "selected" : ""}>${esc(clPeriodName(p))}: ${esc(fmtDate(p.start))} to ${esc(fmtDate(p.end))}${p.end <= lockDate() ? " (closed)" : ""}</option>`).join("")}</select></label></div>
    <p class="hint" style="margin:0">Work down the list to finish ${esc(clPeriodName(m))}. Steps with a check are ticked when the books show they’re done; tick the others yourself. Closing the books comes last, so nothing in the period changes afterwards.</p>
    <div class="cl-progress"><div class="cl-bar"><span style="width:${rows.length ? Math.round(nDone / rows.length * 100) : 0}%"></span></div><strong>${nDone} of ${rows.length} done</strong>${!ended ? `<span class="hint">This period ends ${esc(fmtDate(m.end))}.</span>` : ""}</div>
    ${S.msg ? `<p class="msg ${S.msg.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg.text)}</p>` : ""}
    <ol class="cl-list">${rows.map(step).join("")}</ol>
    <div class="row" style="align-items:end">
      ${S.adding ? `<label style="flex:1;max-width:420px"><span class="lbl">New step${REQ}</span><input data-cl="name" value="${esc(S.name)}" maxlength="100" placeholder="For example, Accrue payroll"></label><button class="btn primary" data-act="cl-add">Add step</button><button class="btn" data-act="cl-add-cancel">Cancel</button>`
        : `<button class="btn" data-act="cl-add-open">Add a step</button>`}
      ${hidden.length ? `<button class="linkish" data-act="cl-restore">Put back ${plural(hidden.length, "removed step", "removed steps")}</button>` : ""}
    </div>
  </section>`;
}
function clGo(id){
  const s = clSteps().find(x => x.id === id), m = clPeriod(); if (!s || !s.go) return;
  if (s.go === "profit-and-loss"){ reportDefaults(); ui.from = m.start; ui.to = m.end; ui.preset = ""; savePeriod(); }
  else if (s.go === "royalty-report"){ royState(); ui.roy.to = m.end; ui.roy.msg = null; }
  else if (s.go === "receivables" || s.go === "payables"){ const sub = s.go === "receivables" ? "ar" : "ap"; ui.subView = {...(ui.subView || {}), [sub]:"overview"}; }
  go(s.go);
}
function clTick(id, on){
  const m = clPeriod(), all = books.closeDone || (books.closeDone = {}), d = all[m.end] || (all[m.end] = {});
  if (on) d[id] = TODAY; else delete d[id];
  if (!Object.keys(d).length) delete all[m.end];
  if (!Object.keys(all).length) delete books.closeDone;
  ui.close.msg = null; persist(); render();
}
function clEditSet(f){ const cs = books.closeSteps || (books.closeSteps = {}); f(cs); if (!(cs.hide || []).length) delete cs.hide; if (!(cs.custom || []).length) delete cs.custom; if (!Object.keys(cs).length) delete books.closeSteps; }
function clAdd(){
  const S = ui.close, name = (S.name || "").trim();
  if (!name){ S.msg = {bad:true, text:"Enter what the step is, such as Accrue payroll."}; render(); return; }
  if (clSteps().some(s => keyOf(s.name) === keyOf(name))){ S.msg = {bad:true, text:"That step is already on the list. Give it a different name."}; render(); return; }
  clEditSet(cs => { cs.custom = [...(cs.custom || []), {id:"c" + uid(), name}]; });
  Object.assign(S, {adding:false, name:"", msg:{text:`Added “${name}”. It’s on the checklist for every period.`}});
  persist(); render();
}
function clRemove(id){
  const s = clSteps().find(x => x.id === id); if (!s) return;
  clEditSet(cs => { if (s.custom) cs.custom = (cs.custom || []).filter(c => c.id !== id); else cs.hide = [...new Set([...(cs.hide || []), id])]; });
  ui.close.msg = {text:`Removed “${s.name}” from the checklist.${s.custom ? "" : " Put it back with the link at the foot of the list."}`};
  persist(); render();
}
function clLockNow(){
  const m = clPeriod();
  if (m.end >= TODAY){ ui.close.msg = {bad:true, text:"This period hasn’t ended yet. Close it once it’s over."}; render(); return; }
  if (lockDate() >= m.end) return;
  const prev = lockDate(); books.lockDate = m.end; auditPush({k:"lock", date:m.end, prev});
  ui.close.msg = {text:`Closed the books through ${fmtDate(m.end)}. Reopen them under Settings, Calendar if you need to.`};
  persist(); render();
}
