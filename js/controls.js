"use strict";
/* ---------- Closed periods and the change history ---------- */
// books.lockDate: entries dated on or before it can't be added, changed or deleted until the period is reopened.
// books.audit: what was added, changed or deleted, newest last. persist() compares the entries with a snapshot
// taken at the last save, so every way of changing entries is covered. Automatic inventory amounts are left out
// of the comparison: they are worked out again on every save and aren't changes anyone made.
const AUDIT_MAX = 2000, AUDIT_BULK = 50;
let auditOf = null, auditFull = new Map(), auditKey = new Map();
const auditSlim = e => ({...e, lines:e.lines.filter(l => !l.auto)});
const auditK = e => JSON.stringify(auditSlim(e));
const lockDate = () => (books && books.lockDate) || "";
const isLocked = date => !!lockDate() && !!date && date <= lockDate();
// The message for a change that touches a closed period, or "" when the dates are open.
function lockErr(...dates){
  if (!dates.some(isLocked)) return "";
  return `The books are closed through ${fmtDate(lockDate())}, so entries dated on or before then can’t be added, changed or deleted. Use a later date, or reopen the period in Settings, Company.`;
}
function auditSnapshot(){
  auditOf = books; auditFull = new Map(); auditKey = new Map();
  if (!books) return;
  for (const e of books.entries){ auditFull.set(e.id, JSON.stringify(e)); auditKey.set(e.id, auditK(e)); }
}
// Called whenever books may have been swapped for others (opened, restored, a new company): starts a fresh snapshot.
function auditSync(){ if (books !== auditOf) auditSnapshot(); }
function auditChanges(){
  const ch = [], cur = new Map(books.entries.map(e => [e.id, e]));
  for (const [id, k] of auditKey){
    const e = cur.get(id);
    if (!e) ch.push({k:"del", b:JSON.parse(k)});
    else { const nk = auditK(e); if (nk !== k) ch.push({k:"edit", b:JSON.parse(k), a:JSON.parse(nk)}); }
  }
  for (const e of books.entries) if (!auditKey.has(e.id)) ch.push({k:"add", a:auditSlim(e)});
  return ch;
}
// Adding or removing a supporting document isn't a change to the accounting, so it's allowed in a closed period.
const noAtt = e => JSON.stringify({...e, att:undefined});
const attOnly = x => x.k === "edit" && noAtt(x.b) === noAtt(x.a);
const entryAmt = e => e.lines.reduce((t, l) => t + (l.d || 0), 0);
function auditPush(rec){
  if (!Array.isArray(books.audit)) books.audit = [];
  books.audit.push({t:Date.now(), w:VIEWS[ui.view] || "", ...rec});
  if (books.audit.length > AUDIT_MAX) books.audit.splice(0, books.audit.length - AUDIT_MAX);
}
// Runs at the start of every save. Returns false, after putting the entries back, when a change touches a closed period.
function auditCheck(){
  if (!books) return true;
  if (books !== auditOf){ auditSnapshot(); return true; }
  const ch = auditChanges();
  if (!ch.length) return true;
  const bad = lockDate() && ch.find(x => !attOnly(x) && ((x.b && isLocked(x.b.date)) || (x.a && isLocked(x.a.date))));
  if (bad){
    books.entries = [...auditFull.values()].map(s => JSON.parse(s));
    const e = bad.a || bad.b, n = ch.length;
    setStatus("Not saved: the period is closed", true);
    showNotice("This change wasn’t saved", `${e.no ? `Entry ${e.no}` : "An entry"}, dated ${fmtDate(e.date)}, is in a closed period: the books are closed through ${fmtDate(lockDate())}. ${n > 1 ? `None of the ${n} changes made together with it were saved. ` : ""}Nothing was changed. To make this change, reopen the period in Settings, Company, then try again.`);
    return false;
  }
  const by = k => ch.filter(x => x.k === k);
  for (const k of ["add", "edit", "del"]){
    const list = by(k); if (!list.length) continue;
    if (list.length > AUDIT_BULK){
      const ds = list.map(x => (x.a || x.b).date).sort();
      auditPush({k:"bulk-" + k, n:list.length, from:ds[0], to:ds[ds.length - 1]});
      continue;
    }
    for (const x of list){
      const e = x.a || x.b;
      auditPush({k, id:e.id, no:e.no || "", date:e.date, memo:e.memo || "", amt:entryAmt(e), ...(x.b && k !== "add" ? {b:x.b} : {}), ...(k === "edit" ? {a:x.a} : {})});
    }
  }
  return true;
}

/* ---------- Closing a period (Settings, Company) ---------- */
function lockPanel(){
  const L = lockDate(), n = L ? books.entries.filter(e => e.date <= L).length : 0;
  const sug = addDays(monthAt(TODAY).m.start, -1);
  return `<section class="panel stack"><h2>Close the books</h2>
    <p class="hint" style="margin:0">Closing the books through a date stops anyone adding, changing or deleting entries dated on or before it, so reports you’ve already filed or shared stay the same. You can reopen it later.</p>
    ${L ? `<p style="margin:0"><strong>Closed through ${esc(fmtDate(L))}.</strong> ${n.toLocaleString()} ${n === 1 ? "entry is" : "entries are"} in the closed period.</p>` : `<p style="margin:0">The books are open: any date can be changed.</p>`}
    <div class="row" style="align-items:end">
      <label>${L ? "Close through a different date" : "Close the books through"}${dateBox(`data-lockdate`, ui.lockPick || sug)}</label>
      <button class="btn primary" data-act="lock-set">Close the books</button>
      ${L ? `<button class="btn danger" data-act="lock-open" data-confirm>Reopen all periods</button>` : ""}
    </div>
    ${ui.lockMsg ? `<p class="msg${ui.lockMsg.bad ? " bad" : ""}" style="margin:0">${esc(ui.lockMsg.text)}</p>` : ""}
  </section>`;
}
function lockSet(){
  const v = ui.lockPick || addDays(monthAt(TODAY).m.start, -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)){ ui.lockMsg = {bad:true, text:"Pick the last date to close, such as the last day of last month."}; render(); return; }
  if (v >= TODAY){ ui.lockMsg = {bad:true, text:"Pick a date before today. Closing today or later would stop you recording today’s entries."}; render(); return; }
  const prev = lockDate(); if (v === prev){ ui.lockMsg = {text:`The books are already closed through ${fmtDate(v)}.`}; render(); return; }
  books.lockDate = v; auditPush({k:"lock", date:v, prev});
  ui.lockMsg = {text:`Closed the books through ${fmtDate(v)}.`}; ui.lockPick = "";
  persist(); render();
}
function lockOpen(){
  const prev = lockDate(); if (!prev) return;
  books.lockDate = ""; auditPush({k:"unlock", prev});
  ui.lockMsg = {text:`Reopened the books. Entries dated on or before ${fmtDate(prev)} can be changed again.`};
  persist(); render();
}

/* ---------- Change history page (Settings, Change history) ---------- */
const AUDIT_WHAT = {add:"Added", edit:"Changed", del:"Deleted", "bulk-add":"Added", "bulk-edit":"Changed", "bulk-del":"Deleted", lock:"Closed the books", unlock:"Reopened the books", restore:"Restored a backup"};
function auditTime(t){ const d = new Date(t), iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; return `${fmtDate(iso)} ${d.toLocaleTimeString("en-US", {hour:"numeric", minute:"2-digit"})}`; }
function auditDesc(r){
  if (r.k === "lock") return `Closed through ${fmtDate(r.date)}${r.prev ? ` (was ${fmtDate(r.prev)})` : ""}`;
  if (r.k === "unlock") return `Was closed through ${fmtDate(r.prev)}`;
  if (r.k === "restore") return r.name ? `From ${r.name}` : "";
  if (r.k.startsWith("bulk-")) return `${r.n.toLocaleString()} entries dated ${fmtDate(r.from)} to ${fmtDate(r.to)}, too many to list one by one`;
  return `${r.no ? `${r.no}, ` : ""}${fmtDate(r.date)}${r.memo ? `, ${r.memo}` : ""}`;
}
function auditLines(e){
  return `<table class="ledger audit-lines"><thead><tr><th>Account</th><th>Location</th><th>Department</th><th class="amt">Debit</th><th class="amt">Credit</th></tr></thead><tbody>${e.lines.map(l => `<tr><td>${esc(lineLabel(l))}${l.m ? `<span class="hint"> · ${esc(l.m)}</span>` : ""}</td><td>${esc(dimLabel(locById(l.loc)) || "")}</td><td>${esc(dimLabel(deptById(l.dept)) || "")}</td><td class="amt">${l.d ? NF.format(l.d/100) : ""}</td><td class="amt">${l.c ? NF.format(l.c/100) : ""}</td></tr>`).join("")}</tbody></table>`;
}
// What changed between two versions of an entry, in words, then both versions in full.
function auditDetail(r){
  const parts = [];
  if (r.k === "edit"){
    const b = r.b, a = r.a, ch = [];
    if (b.date !== a.date) ch.push(`Date ${fmtDate(b.date)} → ${fmtDate(a.date)}`);
    if ((b.no || "") !== (a.no || "")) ch.push(`Number ${b.no || "none"} → ${a.no || "none"}`);
    if ((b.memo || "") !== (a.memo || "")) ch.push(`Description “${b.memo || ""}” → “${a.memo || ""}”`);
    if (entryAmt(b) !== entryAmt(a)) ch.push(`Total ${NF.format(entryAmt(b)/100)} → ${NF.format(entryAmt(a)/100)}`);
    if (JSON.stringify(b.lines) !== JSON.stringify(a.lines)) ch.push("Lines changed");
    if (noAtt(b) === noAtt(a)) ch.push("Supporting documents changed");
    parts.push(`<p style="margin:0">${ch.map(esc).join("<br>") || "Other details changed"}</p><h3>Before</h3>${auditLines(b)}<h3>After</h3>${auditLines(a)}`);
  } else if (r.k === "del" && r.b) parts.push(`<h3>What was deleted</h3>${auditLines(r.b)}`);
  return parts.join("");
}
function renderHistory(){
  const all = books.audit || [], q = (ui.audQ || "").trim().toLowerCase(), kind = ui.audK || "";
  const list = all.map((r, i) => ({r, i})).reverse().filter(({r}) => (!kind || r.k.replace("bulk-", "") === kind) && (!q || `${AUDIT_WHAT[r.k]} ${auditDesc(r)} ${r.w || ""}`.toLowerCase().includes(q)));
  const shown = list.slice(0, ui.audShown || 100);
  const rows = shown.map(({r, i}) => {
    const live = r.id && books.entries.some(e => e.id === r.id), det = r.k === "edit" || (r.k === "del" && r.b);
    return `<tr><td style="white-space:nowrap">${esc(auditTime(r.t))}</td><td>${esc(AUDIT_WHAT[r.k] || r.k)}</td>
      <td>${esc(auditDesc(r))}${det ? `<details class="aud-det"><summary>Show details</summary>${auditDetail(r)}</details>` : ""}</td>
      <td class="amt">${r.amt != null ? NF.format(r.amt/100) : ""}</td><td>${esc(r.w || "")}</td>
      <td class="amt">${live && r.k !== "del" ? `<button class="btn mini-btn" data-act="edit" data-id="${r.id}">Open</button>` : ""}</td></tr>`;
  }).join("");
  const opt = (v, l) => `<option value="${v}" ${kind === v ? "selected" : ""}>${l}</option>`;
  return `<section class="panel stack">
    <h2>Change history</h2>
    <p class="hint" style="margin:0">Every entry added, changed or deleted in this company, newest first, with what it looked like before. Closing and reopening the books, and restoring a backup, are listed too. The latest ${AUDIT_MAX.toLocaleString()} changes are kept. On this website there’s one user per browser, so the history records when and what, not who.</p>
    <div class="row" style="align-items:end">
      <label>Search<input data-aud="q" value="${esc(ui.audQ || "")}" placeholder="Entry number, description, page"></label>
      <label>Show<select data-aud="k">${opt("", "Everything")}${opt("add", "Added")}${opt("edit", "Changed")}${opt("del", "Deleted")}${opt("lock", "Closing the books")}</select></label>
      ${downloads && all.length ? `<button class="btn" data-act="aud-csv">Download CSV</button>` : ""}
    </div>
    ${all.length ? (rows ? `<div class="st-wrap"><table class="ledger hist"><thead><tr><th>When</th><th>What</th><th>Entry</th><th class="amt">Amount</th><th>Page</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
      ${list.length > shown.length ? `<div class="row"><button class="btn" data-act="aud-more">Show more (${(list.length - shown.length).toLocaleString()} left)</button></div>` : ""}` : `<p class="hint">No changes match.</p>`)
      : `<p class="hint">No changes recorded yet. Changes made from now on are listed here.</p>`}
  </section>`;
}
function auditCsv(){
  const rows = [["When", "What", "Entry number", "Entry date", "Description", "Amount", "Page", "Details"]];
  for (const r of [...(books.audit || [])].reverse()){
    const d = new Date(r.t);
    rows.push([d.toISOString(), AUDIT_WHAT[r.k] || r.k, r.no || "", r.date || "", r.memo || (r.k.startsWith("bulk-") || r.k === "lock" || r.k === "unlock" || r.k === "restore" ? auditDesc(r) : ""), r.amt != null ? dec(r.amt) : "", r.w || "",
      r.k === "edit" && r.b && r.a ? `Before: ${r.b.date} total ${dec(entryAmt(r.b))}; after: ${r.a.date} total ${dec(entryAmt(r.a))}` : ""]);
  }
  saveFile(`change-history-${TODAY}.csv`, csvBlob(rows));
}

/* ---------- Backups: a reminder on the website, where the books live only in this browser ---------- */
const backupKey = () => "ledger-backup-at:" + lsKey;
function backupAt(){ try { return +localStorage.getItem(backupKey()) || 0; } catch(e){ return 0; } }
// A reminder when there are entries, something changed since the last backup, and that backup is over a week old.
function backupDue(){
  if (ref || !books || !books.entries.length || !downloads) return null;
  const at = backupAt();
  if (at && (books.savedAt || 0) <= at) return null;
  const days = at ? Math.floor((Date.now() - at) / 864e5) : null;
  if (days != null && days < 7) return null;
  return {days};
}
async function doBackup(){
  const res = await saveFile(`ledger-backup-${books.company.replace(/[^\w.-]+/g, "-").toLowerCase()}-${TODAY}.json`, backupBlob());
  if (res === "ok"){ try { localStorage.setItem(backupKey(), String(Date.now())); } catch(e){} setStatus("Backup downloaded. Keep the file somewhere safe, such as a cloud drive."); render(); }
  else if (res === "declined") setStatus("Backup cancelled");
}
function backupLine(){
  if (ref) return "";
  const at = backupAt();
  return `<p style="margin:0">${at ? `Last backup downloaded ${esc(auditTime(at))}.` : "<strong>No backup downloaded yet.</strong>"} Your books are kept only in this browser, so clearing its data or using another computer loses them. Download a backup now and then, and keep the file somewhere safe.</p>`;
}
