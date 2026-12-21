"use strict";
/* ---------- Recurring entries, invoices and bills ---------- */
// books.recurring: [{id, name, kind "je"|"ar"|"ap", every "week"|"month"|"quarter"|"year", start, n, made, last, end?, auto?,
//   src:{memo, lines, dueDays, billNo, from}}]. Occurrence k falls on start plus k weeks, months, quarters or years; a monthly
//   date keeps the start's day of the month, or the month's last day when the month is shorter. n counts the occurrences
//   created or skipped since start, so the next one is occurrence n. A template is a copy of an entry, made with Repeat.
const REC_EVERY = {week:"Every week", month:"Every month", quarter:"Every quarter", year:"Every year"};
const REC_KIND = {je:"Journal entry", ar:"Invoice", ap:"Bill"};
const REC_CATCHUP = 36;
const recList = () => books.recurring || (books.recurring = []);
const recById = id => recList().find(r => r.id === id);
function recDate(r, k){
  if (r.every === "week") return addDays(r.start, 7 * k);
  const months = ({month:1, quarter:3, year:12}[r.every] || 1) * k;
  const [y, m, d] = r.start.split("-").map(Number), t = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}
const recNext = r => recDate(r, r.n || 0);
const recEnded = r => !!r.end && recNext(r) > r.end;
// The dates due by today and not yet created, oldest first.
function recDueDates(r){
  const out = [];
  for (let k = r.n || 0; out.length < REC_CATCHUP; k++){ const d = recDate(r, k); if (d > TODAY || (r.end && d > r.end)) break; out.push(d); }
  return out;
}
const recAmt = r => r.src.lines.reduce((t, l) => t + (l.d || 0), 0);
const recParty = r => { const l = r.src.lines.find(l => l.p && subOf(l.a)); return l ? partyById(l.p) : null; };

// Why an entry can't be repeated, or "".
function recCant(e){
  if (!e) return "That entry no longer exists.";
  if (e.pay) return "Receipts and payments can’t repeat, because each one applies to particular invoices or bills. Repeat the invoice or bill instead.";
  if (e.cn) return "Credit notes and vendor returns can’t repeat.";
  return "";
}
function recFromEntry(e){
  const kind = e.inv ? e.inv.kind : "je";
  // A line that applies a payment to one document, or a return costed from one invoice, belongs to that entry only.
  const lines = e.lines.map(l => { const x = {...l}; delete x.inv; delete x.src; return x; });
  return {memo:e.memo || "", lines, dueDays: e.inv && e.inv.due ? Math.max(0, daysBetween(e.date, e.inv.due)) : 0, billNo: kind === "ap" ? e.inv.no : "", from:e.no || "", ...(e.ship && e.ship.own ? {ship:{...e.ship}} : {})};
}
// What stops a template being created on a date, or "".
function recProblem(r, date){
  const lk = lockErr(date); if (lk) return lk;
  const s = r.src;
  if (s.lines.reduce((t, l) => t + (l.d || 0) - (l.c || 0), 0)) return "Its lines don’t balance.";
  for (const l of s.lines){
    const a = acctById(l.a);
    if (!a) return "One of its accounts has been deleted. Delete this schedule and make a new one from an up-to-date entry.";
    if (a.header) return `${acctLabel(a)} has become a header account, which can’t be posted to. Delete this schedule and make a new one.`;
    if (l.p && !partyById(l.p)) return "Its customer or vendor has been deleted. Delete this schedule and make a new one.";
    if (!locById(l.loc) || !deptById(l.dept)) return "One of its locations or departments has been deleted. Delete this schedule and make a new one.";
    if (l.item && typeof itemById === "function" && !itemById(l.item)) return "One of its items has been deleted. Delete this schedule and make a new one.";
  }
  return "";
}
// Creates the occurrence due on a date. Doesn't save: the caller saves once for everything it creates.
function recMake(r, date){
  const err = recProblem(r, date); if (err) return {err};
  const s = r.src, groups = {};
  // Automatic inventory lines come in groups; each new entry gets groups of its own.
  const lines = s.lines.map(l => { const x = JSON.parse(JSON.stringify(l)); if (x.ag) x.ag = groups[x.ag] || (groups[x.ag] = "g" + uid()); return x; });
  const e = {id:uid(), no:nextJeNo(), date, memo:s.memo, lines, rec:r.id};
  if (r.kind === "ar"){ e.inv = {kind:"ar", no:nextInvNo("ar"), due:addDays(date, s.dueDays)}; if (s.ship) e.ship = {...s.ship}; }
  if (r.kind === "ap"){
    const pid = (recParty(r) || {}).id || "";
    let no = `${s.billNo || "BILL"}-${date}`; while (invNoTaken("ap", no, null, pid)) no = bumpNo(no);
    e.inv = {kind:"ap", no, due:addDays(date, s.dueDays)};
  }
  books.entries.push(e); sortEntries(books.entries);
  r.n = (r.n || 0) + 1; r.made = (r.made || 0) + 1; r.last = date;
  return {entry:e};
}
// Creates everything due for one template, oldest first, stopping at the first problem.
function recCatchUp(r){
  const made = []; let err = "";
  for (const d of recDueDates(r)){ const x = recMake(r, d); if (x.err){ err = x.err; break; } made.push(x.entry); }
  return {made, err};
}
function recRunAll(onlyAuto){
  const made = [], errs = [];
  for (const r of recList()){ if (onlyAuto && !r.auto) continue; const x = recCatchUp(r); made.push(...x.made); if (x.err) errs.push(`${r.name}: ${x.err}`); }
  return {made, errs};
}
const recWord = n => `${n} recurring ${n === 1 ? "entry" : "entries"}`;
// Schedules set to create automatically do so when the company opens.
function recAuto(){
  if (!books || !recList().some(r => r.auto)) return;
  auditSync();
  const x = recRunAll(true);
  if (!x.made.length && !x.errs.length) return;
  auditWhere = "Recurring, automatically";
  try { if (x.made.length) persist(); } finally { auditWhere = ""; }
  if (x.made.length) setStatus(`Created ${recWord(x.made.length)} that came due`);
  if (x.errs.length) ui.recMsg = {bad:true, text:`Some recurring entries weren’t created. ${x.errs.join(" ")}`};
}
const recDueCount = () => recList().reduce((t, r) => t + recDueDates(r).length, 0);

/* ---------- Recurring page (Create, Recurring) ---------- */
function recStart(entryId){
  const e = books.entries.find(x => x.id === entryId), why = recCant(e);
  ui.recMsg = why ? {bad:true, text:why} : null;
  ui.recForm = why ? null : {src:entryId, name:e.memo || e.no || "", every:"month", start:recDate({start:e.date, every:"month"}, 1), end:"", auto:false};
  go("recurring");
}
function recEditStart(id){
  const r = recById(id); if (!r) return;
  ui.recForm = {id, name:r.name, every:r.every, start:recNext(r), end:r.end || "", auto:!!r.auto}; ui.recMsg = null; render();
}
function recSave(){
  const f = ui.recForm; if (!f) return;
  const bad = text => { ui.recMsg = {bad:true, text}; render(); };
  const name = String(f.name).trim();
  if (!name) return bad("Give the schedule a name, such as Monthly rent.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.start)) return bad("Pick the date of the next one.");
  if (f.end && f.end < f.start) return bad("The end date is before the next date. Pick a later end date, or leave it blank to repeat with no end.");
  if (isLocked(f.start)) return bad(`The books are closed through ${fmtDate(lockDate())}. Pick a next date after that.`);
  if (f.id){
    const r = recById(f.id); if (!r) return bad("That schedule no longer exists.");
    if (f.every !== r.every || f.start !== recNext(r)){ r.start = f.start; r.n = 0; }
    Object.assign(r, {name, every:f.every, end:f.end || "", auto:!!f.auto});
    ui.recMsg = {text:`Saved ${name}.`};
  } else {
    const e = books.entries.find(x => x.id === f.src), why = recCant(e); if (why) return bad(why);
    recList().push({id:"r" + uid(), name, kind: e.inv ? e.inv.kind : "je", every:f.every, start:f.start, n:0, made:0, end:f.end || "", auto:!!f.auto, src:recFromEntry(e)});
    ui.recMsg = {text:`${name} repeats ${REC_EVERY[f.every].toLowerCase()}, next on ${fmtDate(f.start)}.${f.start <= TODAY ? " It’s due now: select Create to make it." : ""}`};
  }
  ui.recForm = null; persist(); render();
}
function recRun(id){
  const list = id ? [recById(id)].filter(Boolean) : recList();
  const made = [], errs = [];
  for (const r of list){ const x = recCatchUp(r); made.push(...x.made); if (x.err) errs.push(`${r.name}: ${x.err}`); }
  if (made.length) persist();
  ui.recMsg = errs.length ? {bad:true, text:`${made.length ? `Created ${made.map(e => e.no).join(", ")}. ` : ""}Not created: ${errs.join(" ")}`}
    : made.length ? {text:`Created ${made.length === 1 ? made[0].no : `${made.length} entries: ${made.map(e => e.no).join(", ")}`}.`} : {text:"Nothing is due yet."};
  render();
}
function recSkip(id){
  const r = recById(id); if (!r || recEnded(r)) return;
  const d = recNext(r); r.n = (r.n || 0) + 1; persist();
  ui.recMsg = {text:`Skipped ${fmtDate(d)}. ${recEnded(r) ? `${r.name} has ended.` : `The next one is ${fmtDate(recNext(r))}.`}`}; render();
}
function recFormHtml(){
  const f = ui.recForm, r = f.id ? recById(f.id) : null, e = r ? null : books.entries.find(x => x.id === f.src);
  const kind = r ? r.kind : e && e.inv ? e.inv.kind : "je";
  const what = r ? `${REC_KIND[r.kind]} copied from ${r.src.from || "an entry"}, ${NF.format(recAmt(r)/100)}` : e ? `${REC_KIND[kind]} ${e.inv ? e.inv.no : e.no}, ${e.memo || "no description"}, ${NF.format(entryAmt(e)/100)}` : "";
  const opt = (v, l, cur) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`;
  return `<section class="panel stack"><h2>${r ? `Change ${esc(r.name)}` : "Repeat an entry"}</h2>
    <p class="hint" style="margin:0">${esc(what)}. Each one is a copy with the same lines and amounts${kind === "ar" ? ", the next invoice number, and the same number of days to pay" : kind === "ap" ? ", a bill number made from the original and the date, and the same number of days to pay" : " and the next entry number"}. ${r ? "To change the lines or amounts, delete this schedule, then repeat an entry that has the new amounts." : "You can change any of them after they’re created."}</p>
    <div class="row" style="align-items:end;flex-wrap:wrap">
      <label><span class="lbl">Name${REQ}</span><input data-rec="name" value="${esc(f.name)}"></label>
      <label><span class="lbl">Repeats${REQ}</span><select data-rec="every">${Object.entries(REC_EVERY).map(([k, l]) => opt(k, l, f.every)).join("")}</select></label>
      <label><span class="lbl">${r ? "Next one on" : "First one on"}${REQ}</span>${dateBox(`data-rec="start"`, f.start)}</label>
      <label>Ends on (optional)${dateBox(`data-rec="end"`, f.end)}</label>
    </div>
    <label class="inline check"><input type="checkbox" data-rec="auto" ${f.auto ? "checked" : ""}> Create each one automatically when it’s due, the next time the books are opened</label>
    <div class="row"><button class="btn primary" data-act="rec-save">${r ? "Save" : "Start repeating"}</button><button class="btn" data-act="rec-cancel">Cancel</button></div>
  </section>`;
}
function renderRecurring(){
  const list = recList(), due = recDueCount();
  const rows = list.map(r => {
    const p = recParty(r), dd = recDueDates(r), ended = recEnded(r);
    return `<tr><td><strong>${esc(r.name)}</strong><br><span class="hint">${REC_KIND[r.kind]}${p ? `, ${esc(p.name)}` : ""}${r.auto ? ", created automatically" : ""}</span></td>
      <td class="amt">${NF.format(recAmt(r)/100)}</td><td>${REC_EVERY[r.every]}</td>
      <td>${ended ? stPill("Ended", "muted") : `${fmtDate(recNext(r))}${dd.length ? " " + stPill(dd.length > 1 ? `${dd.length} due` : "Due", "warn") : ""}`}</td>
      <td>${r.end ? fmtDate(r.end) : "No end"}</td><td class="amt">${(r.made || 0).toLocaleString()}${r.last ? `<br><span class="hint">last ${fmtDate(r.last)}</span>` : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(dd.length ? `<button class="btn mini-btn primary" data-act="rec-run" data-id="${r.id}">Create${dd.length > 1 ? ` ${dd.length}` : ""}</button>` : `<button class="btn mini-btn" data-act="rec-edit" data-id="${r.id}">Change</button>`, [
        ended ? "" : rmItem("rec-skip", r.id, `Skip ${fmtDate(recNext(r), true)}`, `title="Skip ${fmtDate(recNext(r))} without creating it"`),
        dd.length ? rmItem("rec-edit", r.id, "Change") : "",
        rmItem("rec-del", r.id, "Delete", "data-confirm", "danger")], `More actions for ${r.name}`)}</td></tr>`;
  }).join("");
  return `<div class="stack">
    ${ui.recForm ? recFormHtml() : ""}
    <section class="panel stack">
      <div class="ent-head"><h2>Recurring entries</h2>${due ? `<button class="btn primary" data-act="rec-run-all">Create everything due (${due})</button>` : ""}</div>
      <p class="hint" style="margin:0">Rent, subscriptions, retainers and other entries that repeat. To start one, open the Journal or Invoices &amp; bills and select Repeat on an entry, invoice or bill. When one is due it shows on Home; create it here, or let it be created automatically.${lockDate() ? ` Dates on or before ${esc(fmtDate(lockDate()))} are in the closed period: skip them.` : ""}</p>
      ${ui.recMsg ? `<p class="msg${ui.recMsg.bad ? " bad" : ""}" style="margin:0">${esc(ui.recMsg.text)}</p>` : ""}
      ${list.length ? `<div class="st-wrap"><table class="ledger hist"><thead><tr><th>Name</th><th class="amt">Amount</th><th>Repeats</th><th>Next</th><th>Ends</th><th class="amt">Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No recurring entries yet", "Select Repeat on a journal entry, invoice or bill to make it repeat every week, month, quarter or year.", `<button class="btn" data-act="go" data-view="journal">Open the Journal</button><button class="btn" data-act="go" data-view="documents">Open Invoices &amp; bills</button>`)}
    </section></div>`;
}
