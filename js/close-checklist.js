"use strict";
/* ---------- Month-end close checklist (sidebar, Month-end close) ----------
   The steps to finish each fiscal period, ticked off one period at a time. Steps the app can check (bank imports, recurring
   entries, depreciation, royalties, stock below zero, backup, closing the books) are ticked automatically when the books show
   they are done; any step can also be ticked by hand. books.closeSteps: {hide:[step ids], custom:[{id, name}]};
   books.closeDone: {periodEnd: {stepId: "yyyy-mm-dd" ticked}}; books.closeOff: the same for app-checked steps unticked by hand. ui.close: {end, adding, name, msg}. */
const CLOSE_STEPS = [
  {id:"bank", name:"Import bank and card transactions", go:"bank-import", check:clBank},
  {id:"recon", name:"Reconcile bank and card statements", go:"bank-import", check:m => clRecon(m), hint:"Tick each statement’s transactions under Bank import, Reconcile."},
  {id:"rec", name:"Create recurring entries", go:"recurring", check:clRecurring},
  {id:"dep", name:"Post depreciation", go:"fixed-assets", check:clDep},
  {id:"roy", name:"Book royalties", go:"royalty-report", check:clRoy},
  {id:"stock", name:"Count stock and fix quantities below zero", go:"inventory", check:clStock},
  {id:"ar", name:"Review receivables aging", go:"receivables", hint:"Follow up overdue invoices and apply any unapplied payments."},
  {id:"ap", name:"Review payables aging", go:"payables", hint:"Check every bill for the period is entered and vendor credits are applied."},
  {id:"tax", name:"Review sales tax", go:"sales-tax"},
  {id:"health", name:"Run the books health check", go:"health-check", check:() => clHealth()},
  {id:"pl", name:"Review the P&L and balance sheet", go:"profit-and-loss", hint:"Look for unusual amounts and compare with the budget."},
  {id:"backup", name:"Download a backup", check:clBackup},
  {id:"lock", name:"Close the books", check:clLock}
];
const clSet = () => books.closeSteps || {};
const clSteps = () => [...CLOSE_STEPS.filter(s => !(clSet().hide || []).includes(s.id)), ...(clSet().custom || []).map(c => ({...c, custom:true}))]
  // Closing the books stays last.
  .sort((a, b) => (a.id === "lock") - (b.id === "lock"));
const clDone = end => (books.closeDone || {})[end] || {};
// App-checked steps unticked by hand: books.closeOff {periodEnd: {stepId: "yyyy-mm-dd" unticked}}.
const clOff = end => (books.closeOff || {})[end] || {};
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
    const booked = books.entries.filter(e => e.roy && keyOf(e.roy.lic) === k && (e.roy.to || e.date) <= end).reduce((t, e) => t + royTotal(e) - (e.roy.short || 0), 0);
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
  const done = clDone(m.end), offs = clOff(m.end);
  return clSteps().map(s => { const chk = s.check ? s.check(m) : null, hand = done[s.id] || "", off = chk && chk.ok && s.id !== "lock" ? offs[s.id] || "" : "";
    return {s, chk, hand, off, done:!off && (!!hand || !!(chk && chk.ok))}; });
}
// For Home: the next period to close and how many steps are left, or null.
function clAttention(){
  const m = clDefault(); if (!(m.end < TODAY) || m.end <= lockDate()) return null;
  const rows = clRows(m), left = rows.filter(r => !r.done).length;
  return left ? {m, left, n:rows.length} : null;
}

// The checklist in stages; your own steps go before locking the period.
const CL_STAGES = [["Bring everything in", ["bank", "recon", "rec"]], ["Adjust", ["dep", "roy", "stock"]], ["Review", ["ar", "ap", "tax", "health", "pl"]], ["Your steps", null], ["Lock the period", ["backup", "lock"]]];
// A period's state for the strip of recent periods: closed, not ended yet, started (something ticked by hand) or not started.
function clState(m){
  if (m.end <= lockDate()) return "closed";
  if (m.end >= TODAY) return "open";
  return Object.keys(clDone(m.end)).length || Object.keys(clOff(m.end)).length ? "started" : "todo";
}
const CL_STATE = {closed:["Closed", "ok"], open:["Not ended yet", ""], started:["In progress", "warn"], todo:["Not started", "muted"]};
function renderClose(){
  const m = clPeriod(), S = ui.close, rows = clRows(m), nDone = rows.filter(r => r.done).length, ended = m.end < TODAY, locked = lockDate() >= m.end;
  const ps = clPeriods(), i = ps.findIndex(p => p.end === m.end), older = ps[i + 1], newer = ps[i - 1];
  const st = locked ? "closed" : !ended ? "open" : nDone > rows.filter(r => r.chk && r.chk.ok && !r.off).length || rows.some(r => r.off) ? "started" : "todo";
  const days = ended ? daysBetween(m.end, TODAY) : daysBetween(TODAY, m.end);
  const step = r => {
    const s = r.s, auto = r.chk && r.chk.ok && !r.off, mark = auto && s.id === "lock";
    const go = s.id === "backup" ? `<button class="linkish" data-act="cl-backup">Download a backup</button>`
      : s.id === "lock" ? (locked ? "" : ended ? `<button class="btn primary" data-act="cl-lock">Close through ${esc(fmtDate(m.end))}</button>` : `<span class="hint">After the period ends</span>`)
      : s.go ? `<button class="linkish" data-act="cl-go" data-step="${s.id}">Go to ${esc(VIEWS[s.go])} →</button>` : "";
    const status = auto ? stPill("Checked by the app", "ok") + ` <span class="hint">${esc(r.chk.text)}</span>`
      : r.off ? stPill(`Unticked ${fmtDate(r.off, true)}`, "warn") + ` <span class="hint">The app’s check passes (${esc(r.chk.text.replace(/\.$/, ""))}), but you unticked it by hand. Tick it again to count it as done.</span>`
      : r.chk ? stPill("Needs attention", "warn") + ` <span class="hint">${esc(r.chk.text)}</span>` : "";
    return `<li class="cl-step${r.done ? " done" : ""}">
      ${mark ? `<span class="cl-mark" role="img" aria-label="Done: checked by the app">✓</span>` : `<label class="cl-tick"${auto ? ` title="Checked by the app. Untick it to mark the step as not done."` : ""}><input type="checkbox" data-cl-tick="${s.id}" ${r.done ? "checked" : ""} aria-label="${esc(s.name)}${auto ? ", checked by the app" : ""}"></label>`}
      <div class="cl-body"><div class="cl-name">${esc(s.name)}</div>
        ${status ? `<div class="cl-chk">${status}</div>` : ""}
        ${r.hand && !auto ? `<div class="cl-chk">${stPill(`Ticked ${fmtDate(r.hand, true)}`, "muted")}${r.chk ? ` <span class="hint">Ticked by hand, although the check isn’t met.</span>` : ""}</div>` : ""}
        ${s.hint && !r.done ? `<div class="hint">${esc(s.hint)}</div>` : ""}
      </div>
      <div class="cl-acts">${r.done && s.id !== "lock" ? "" : go}${!S.edit ? "" : s.custom ? `<button class="btn mini-btn danger" data-act="cl-del" data-step="${s.id}" aria-label="Remove the step ${esc(s.name)}">Remove</button>` : `<button class="btn mini-btn" data-act="cl-hide" data-step="${s.id}" aria-label="Remove the step ${esc(s.name)} from the checklist">Not needed</button>`}</div>
    </li>`;
  };
  const used = new Set(CL_STAGES.flatMap(g => g[1] || []));
  const stages = CL_STAGES.map(([name, ids]) => {
    const list = rows.filter(r => ids ? ids.includes(r.s.id) : !used.has(r.s.id));
    if (!list.length) return "";
    return `<div class="cl-stage"><h3>${name} <span class="hint">${list.filter(r => r.done).length} of ${list.length}</span></h3><ol class="cl-list">${list.map(step).join("")}</ol></div>`;
  }).join("");
  const ready = ended && !locked && rows.every(r => r.done || r.s.id === "lock");
  const strip = ps.slice(0, 12).reverse().map(p => { const s = clState(p), [label] = CL_STATE[s];
    return `<button class="cl-chip ${s}${p.end === m.end ? " on" : ""}" data-act="cl-period" data-end="${p.end}" aria-pressed="${p.end === m.end}" title="${esc(`${p.label}: ${label}`)}"><span class="cl-chip-m">${esc(homeShortLabel(p))}</span><span class="cl-chip-d" aria-hidden="true"></span><span class="sr">${esc(label)}</span></button>`; }).join("");
  const hidden = CLOSE_STEPS.filter(s => (clSet().hide || []).includes(s.id));
  return `<section class="panel stack cl-head">
      <div class="cl-title">
        <button class="btn mini-btn" data-act="cl-period" data-end="${older ? older.end : ""}" ${older ? "" : "disabled"} aria-label="Previous period">‹</button>
        <div class="cl-name-wrap"><h2>${esc(m.label)}</h2><div class="hint">${esc(clPeriodName(m))}: ${esc(fmtDate(m.start))} to ${esc(fmtDate(m.end))}</div></div>
        <button class="btn mini-btn" data-act="cl-period" data-end="${newer ? newer.end : ""}" ${newer ? "" : "disabled"} aria-label="Next period">›</button>
        ${stPill(CL_STATE[st][0], CL_STATE[st][1])}
      </div>
      <div class="cl-progress"><div class="cl-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${rows.length}" aria-valuenow="${nDone}" aria-label="Steps done"><span style="width:${rows.length ? Math.round(nDone / rows.length * 100) : 0}%"></span></div>
        <strong>${nDone} of ${rows.length} done</strong><span class="hint">${ended ? `Ended ${days === 0 ? "today" : plural(days, "day", "days") + " ago"}` : `Ends ${days === 0 ? "today" : `in ${plural(days, "day", "days")}`}`}</span></div>
      <div class="cl-strip" role="group" aria-label="Recent periods">${strip}</div>
      <div class="cl-legend hint"><span><i class="cl-chip-d closed"></i>Closed</span><span><i class="cl-chip-d started"></i>In progress</span><span><i class="cl-chip-d todo"></i>Not started</span><span><i class="cl-chip-d open"></i>Not ended yet</span></div>
    </section>
    ${S.msg ? `<p class="msg ${S.msg.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg.text)}</p>` : ""}
    ${ready ? `<div class="cl-ready"><span><strong>Everything’s ready.</strong> Close the books so nothing in ${esc(m.label)} can change.</span><button class="btn primary" data-act="cl-lock">Close through ${esc(fmtDate(m.end))}</button></div>` : ""}
    <section class="panel stack">
      ${stages}
      ${S.edit ? `<div class="row" style="align-items:end">
        ${S.adding ? `<label style="flex:1;max-width:420px"><span class="lbl">New step${REQ}</span><input data-cl="name" value="${esc(S.name)}" maxlength="100" placeholder="For example, Accrue payroll"></label><button class="btn primary" data-act="cl-add">Add step</button><button class="btn" data-act="cl-add-cancel">Cancel</button>`
          : `<button class="btn" data-act="cl-add-open">Add a step</button>`}
        ${hidden.length ? `<button class="linkish" data-act="cl-restore">Put back ${plural(hidden.length, "removed step", "removed steps")}</button>` : ""}
      </div>` : ""}
    </section>`;
}
function clGo(id){
  const s = clSteps().find(x => x.id === id), m = clPeriod(); if (!s || !s.go) return;
  if (s.go === "profit-and-loss"){ reportDefaults(); ui.from = m.start; ui.to = m.end; ui.preset = ""; savePeriod(); }
  else if (s.go === "royalty-report"){ royState(); ui.roy.to = m.end; ui.roy.msg = null; }
  else if (s.id === "recon"){ ui.bankTab = "rec"; }
  else if (s.go === "receivables" || s.go === "payables"){ const sub = s.go === "receivables" ? "ar" : "ap"; ui.subView = {...(ui.subView || {}), [sub]:"overview"}; }
  go(s.go);
}
// Ticking or unticking a step by hand. An app-checked step unticked is kept in books.closeOff until ticked again.
function clMapSet(key, end, id, val){
  const all = books[key] || (books[key] = {}), d = all[end] || (all[end] = {});
  if (val) d[id] = val; else delete d[id];
  if (!Object.keys(d).length) delete all[end];
  if (!Object.keys(all).length) delete books[key];
}
function clTick(id, on){
  const m = clPeriod(), r = clRows(m).find(x => x.s.id === id); if (!r) return;
  const appOk = !!(r.chk && r.chk.ok) && id !== "lock";
  clMapSet("closeOff", m.end, id, !on && appOk ? TODAY : "");
  clMapSet("closeDone", m.end, id, on && !appOk ? TODAY : "");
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
  ui.close.msg = {text:`Removed “${s.name}” from the checklist.${s.custom ? "" : " Put it back with the link at the foot of the list while editing steps."}`};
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
