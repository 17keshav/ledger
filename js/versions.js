"use strict";
/* ---------- Earlier versions (Settings, Earlier versions) ----------
   Copies of the books kept in this browser's IndexedDB ("ledger-versions": store "meta" for the list, "data" for the copy).
   - At the start of each day the books change, persist() calls verDaily(): the copy saved before that first change is kept
     (kind "auto"; the last VER_AUTO per company).
   - By hand, and before erasing entries, replacing with the sample or restoring a backup or version (the last VER_OTHER).
   A version can be compared with the books now (verDiff) and restored. Restoring keeps today's audit log and closing date,
   is refused when it would change entries in a closed period, and first keeps a copy of the books as they are. */
const VER_DB = "ledger-versions", VER_AUTO = 30, VER_OTHER = 20;
const VER_KIND = {auto:["Start of day", "muted"], manual:["Saved by hand", "ok"], restore:["Before a restore", "warn"], erase:["Before erasing", "warn"], sample:["Before the sample", "warn"], sync:["Before a sync choice", "warn"]};
let verDbP = null;
function verDb(){
  if (!verDbP) verDbP = new Promise((res, rej) => {
    if (!window.indexedDB) { rej(new Error("IndexedDB unavailable")); return; }
    const r = indexedDB.open(VER_DB, 1);
    r.onupgradeneeded = () => { const s = r.result.createObjectStore("meta", {keyPath:"id"}); s.createIndex("co", "co"); r.result.createObjectStore("data", {keyPath:"id"}); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  verDbP.catch(() => { verDbP = null; });
  return verDbP;
}
const verReq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const verTx = (db, mode) => db.transaction(["meta", "data"], mode);
async function verList(co = lsKey){
  const db = await verDb();
  const list = await verReq(verTx(db, "readonly").objectStore("meta").index("co").getAll(co));
  return list.sort((a, b) => b.at - a.at);
}
// Keeps a copy: str is the books as JSON (the books on screen when left out).
async function verTake(kind, note = "", str = null){
  try {
    const s = str || JSON.stringify(books), b = str ? JSON.parse(str) : books;
    const meta = {id:"v" + uid(), co:lsKey, at:Date.now(), kind, note, company:b.company || "", entries:(b.entries || []).length, savedAt:b.savedAt || 0, size:s.length};
    const db = await verDb(), tx = verTx(db, "readwrite");
    tx.objectStore("meta").put(meta); tx.objectStore("data").put({id:meta.id, s});
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
    await verPrune();
    if (ui.ver) ui.ver.list = null;
    return meta;
  } catch(e){ console.warn("Couldn’t keep a version", e); return null; }
}
async function verPrune(){
  const list = await verList(), auto = list.filter(m => m.kind === "auto"), other = list.filter(m => m.kind !== "auto");
  const drop = [...auto.slice(VER_AUTO), ...other.slice(VER_OTHER)];
  if (!drop.length) return;
  const db = await verDb(), tx = verTx(db, "readwrite");
  for (const m of drop){ tx.objectStore("meta").delete(m.id); tx.objectStore("data").delete(m.id); }
  await new Promise(res => { tx.oncomplete = res; tx.onerror = res; });
}
async function verGet(id){ const db = await verDb(); const r = await verReq(verTx(db, "readonly").objectStore("data").get(id)); return r ? r.s : null; }
async function verDelete(id){ const db = await verDb(), tx = verTx(db, "readwrite"); tx.objectStore("meta").delete(id); tx.objectStore("data").delete(id); await new Promise(res => { tx.oncomplete = res; tx.onerror = res; }); }
// Called by persist() before it saves: on the first save of a day, keep the books as they were last saved.
function verDaily(){
  try {
    const k = "ledger-ver-day:" + lsKey;
    if (localStorage.getItem(k) === TODAY) return;
    localStorage.setItem(k, TODAY);
    const prev = localStorage.getItem(lsKey);
    if (prev) verTake("auto", "", prev);
  } catch(e){}
}
function verState(){ return ui.ver || (ui.ver = {list:null, loading:false, err:"", sel:null, note:"", msg:""}); }
async function verLoad(){
  const V = verState(); if (V.loading) return;
  V.loading = true;
  try { V.list = await verList(); V.err = ""; } catch(e){ V.list = []; V.err = "Earlier versions can’t be kept in this browser, because its storage for sites (IndexedDB) is turned off or unavailable, as in some private windows. Download backups from Settings, Company instead."; }
  V.loading = false;
  if (ui.view === "versions") render();
}
// What restoring old would change: entries that come back, go and change, and counts for the other lists.
function verDiff(old){
  const now = new Map(books.entries.map(e => [e.id, e])), was = new Map(old.entries.map(e => [e.id, e]));
  const back = [], gone = [], changed = [];
  for (const [id, e] of was){ const c = now.get(id); if (!c) back.push(e); else if (auditK(c) !== auditK(e)) changed.push({was:e, now:c}); }
  for (const [id, e] of now) if (!was.has(id)) gone.push(e);
  const lists = [["accounts", "Accounts"], ["parties", "Customers and vendors"], ["items", "Items"], ["fixedAssets", "Fixed assets"], ["orders", "Quotes and orders"], ["budgets", "Budgets"], ["recurring", "Recurring schedules"], ["taxRates", "Sales tax rates"], ["locations", "Locations"], ["departments", "Departments"]]
    .map(([k, label]) => { const a = books[k] || [], b = old[k] || []; return {label, now:a.length, was:b.length, same:JSON.stringify(a) === JSON.stringify(b)}; }).filter(x => !x.same);
  const lockHit = !lockDate() ? [] : [...back, ...gone, ...changed.flatMap(x => [x.was, x.now])].filter(e => isLocked(e.date));
  return {back, gone, changed, lists, lockHit};
}
async function verCompare(id){
  const V = verState(), m = (V.list || []).find(x => x.id === id); if (!m) return;
  V.sel = {id, m, loading:true}; V.msg = ""; render();
  try {
    const s = await verGet(id); if (!s) throw new Error("missing");
    const old = migrate(JSON.parse(s));
    V.sel = {id, m, old, diff:verDiff(old)};
  } catch(e){ V.sel = {id, m, err:"This version couldn’t be read. It may have been removed by the browser to free up space."}; }
  render();
  foFocus("#ver-cmp");
}
async function verRestore(){
  const V = verState(), S = V.sel; if (!S || !S.old) return;
  const D = verDiff(S.old);
  if (D.lockHit.length){ V.msg = ""; S.diff = D; render(); return; }
  const kept = await verTake("restore", `Before restoring the version from ${auditTime(S.m.at)}`);
  if (!kept && !confirm("A copy of the books as they are now couldn’t be kept first, so this restore can’t be undone from here. Restore anyway?")) return;
  const audit = books.audit, lock = books.lockDate;
  books = migrate(JSON.parse(JSON.stringify(S.old)));
  books.audit = audit; if (lock) books.lockDate = lock; else delete books.lockDate;
  auditSnapshot(); auditPush({k:"restore", name:`the version kept ${auditTime(S.m.at)}`});
  resetCompanyUi();
  ui.ver = {list:null, loading:false, err:"", sel:null, note:"", msg:`Restored the version from ${auditTime(S.m.at)}. ${kept ? "A copy of the books from just before is at the top of the list, if you need to go back." : ""}`};
  setPreset(ui.preset || "ytd"); persist(); render();
  setStatus("Restored an earlier version");
}
async function verDownload(id){
  const V = verState(), m = (V.list || []).find(x => x.id === id); if (!m) return;
  const s = await verGet(id).catch(() => null); if (!s){ setStatus("That version couldn’t be read", true); return; }
  const blob = new Blob([`{"app":"Ledger","backupVersion":1,"exportedAt":${JSON.stringify(new Date(m.at).toISOString())},"books":${s}}`], {type:"application/json"});
  const d = new Date(m.at), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const res = await saveFile(`ledger-backup-${(m.company || "books").replace(/[^\w.-]+/g, "-").toLowerCase()}-${day}.json`, blob);
  if (res === "ok") setStatus("Version downloaded as a backup file");
}
async function verSaveNow(){
  const V = verState(), note = V.note.trim();
  const m = await verTake("manual", note);
  V.note = ""; V.msg = m ? "Saved a version of the books as they are now." : "The version couldn’t be kept. This browser may be out of storage space.";
  V.list = null; render();
}
const verRow = e => `<tr><td>${fmtDate(e.date, true)}</td><td class="l">${esc(e.no || "")}</td><td class="l">${esc(e.memo || "")}</td><td class="amt">${money(entryAmt(e))}</td></tr>`;
function verCmpHtml(S){
  if (S.loading) return `<section class="panel" id="ver-cmp"><p class="hint" style="margin:0">Reading the version…</p></section>`;
  if (S.err) return `<section class="panel" id="ver-cmp"><p class="msg bad" style="margin:0">${esc(S.err)}</p></section>`;
  const D = S.diff, same = !D.back.length && !D.gone.length && !D.changed.length && !D.lists.length;
  const grp = (title, list, row) => list.length ? `<details class="hc-table" ${list.length <= 10 ? "open" : ""}><summary>${title} (${list.length})</summary><div class="st-wrap"><table class="aging"><thead><tr><th>Date</th><th class="l">No.</th><th class="l">Description</th><th class="amt">Amount</th></tr></thead><tbody>${list.slice(0, 100).map(row).join("")}</tbody></table></div>${list.length > 100 ? `<p class="hint">And ${list.length - 100} more.</p>` : ""}</details>` : "";
  const sorted = l => [...l].sort((a, b) => a.date.localeCompare(b.date));
  return `<section class="panel stack" id="ver-cmp">
    <div class="ent-head"><h2>Compare with the version from ${esc(auditTime(S.m.at))}</h2><button class="btn" data-act="ver-close">Close</button></div>
    ${same ? `<p style="margin:0">This version is the same as your books now.</p>` : `<p class="hint" style="margin:0">Restoring it would make these changes to your books now. The audit log and the closing date stay as they are.</p>
      <div class="rec-figs">
        <div><span>Entries that come back</span><b>${D.back.length}</b><small>Deleted since</small></div>
        <div><span>Entries removed</span><b>${D.gone.length}</b><small>Added since</small></div>
        <div><span>Entries changed back</span><b>${D.changed.length}</b><small>Changed since</small></div>
      </div>
      ${grp("Entries that come back", sorted(D.back), verRow)}${grp("Entries removed", sorted(D.gone), verRow)}${grp("Entries changed back (as they were)", sorted(D.changed.map(x => x.was)), verRow)}
      ${D.lists.length ? `<p style="margin:0">Also different: ${D.lists.map(x => `${esc(x.label)} (${x.was} then, ${x.now} now)`).join("; ")}.</p>` : ""}`}
    ${D.lockHit.length ? `<p class="msg bad" style="margin:0">This version can’t be restored: it would change ${plural(D.lockHit.length, "entry", "entries")} dated on or before ${fmtDate(lockDate())}, when the books are closed. Reopen the period in Settings, Calendar first.</p>` : ""}
    ${same ? "" : `<div class="row"><button class="btn danger" data-act="ver-restore" ${D.lockHit.length ? "disabled" : ""}>Restore this version</button></div>`}
  </section>`;
}
function renderVersions(){
  const V = verState();
  if (!V.list && !V.loading) verLoad();
  const rows = (V.list || []).map(m => { const [k, tone] = VER_KIND[m.kind] || [m.kind, "muted"];
    return `<tr class="${V.sel && V.sel.id === m.id ? "on" : ""}"><td>${esc(auditTime(m.at))}</td><td>${stPill(k, tone)}</td><td class="l">${esc(m.note || "")}</td><td class="amt">${m.entries.toLocaleString()}</td><td>${m.savedAt ? esc(auditTime(m.savedAt)) : ""}</td>
      <td>${rowMenu(`<button class="btn mini-btn" data-act="ver-cmp" data-id="${m.id}">Compare</button>`, [downloads ? rmItem("ver-dl", m.id, "Download as a backup file") : "", rmItem("ver-del", m.id, "Delete", "", "danger")], `More actions for the version from ${auditTime(m.at)}`)}</td></tr>`; }).join("");
  return `<div class="stack">
    ${V.msg ? `<p class="msg ok" style="margin:0">${esc(V.msg)}</p>` : ""}
    ${V.sel ? verCmpHtml(V.sel) : ""}
    <section class="panel stack">
      <p class="hint" style="margin:0">A copy of your books is kept in this browser at the start of each day they change (the last ${VER_AUTO}), and when you save one here, erase entries, or restore a backup or version (the last ${VER_OTHER}). Compare a version to see what restoring it would change. Restoring replaces your books now but keeps the audit log and the closing date, and a copy of the books from just before is kept, so it can be undone. Versions stay in this browser only and aren’t a backup: download one from Settings, Company now and then.</p>
      ${V.err ? `<p class="msg bad" style="margin:0">${esc(V.err)}</p>` : `<div class="row"><input data-ver="note" value="${esc(V.note)}" placeholder="Note, such as Before the year-end adjustments" aria-label="Note for the version" style="flex:1;min-width:200px"><button class="btn primary" data-act="ver-save">Save a version now</button></div>`}
    </section>
    <section class="panel">
      <h2>Versions${V.list ? ` <span class="hint">(${V.list.length})</span>` : ""}</h2>
      ${!V.list ? `<p class="hint" style="margin:0">Loading…</p>` : V.list.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th>Kept</th><th>Why</th><th class="l">Note</th><th class="amt">Entries</th><th>Books last saved</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No versions yet", "The first is kept the next time your books change on a new day, or save one now.", "")}
    </section>
  </div>`;
}
