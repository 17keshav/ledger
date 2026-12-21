"use strict";
/* ---------- Persistence ---------- */
// Books are stored as one settings document plus entries split across documents of up to ~150 KB each.
// Every save is stamped with savedAt, and on opening the newer of the browser copy and the account copy is used.
const LS = "ledger-books-v1", CHUNK = 150000;
let ref = null, saveTimer = null, writing = false, dirty = false, written = [], writtenItems = [], downloads = null, lsKey = LS;
function lsGet(key = lsKey){ try { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; } catch(e){ return null; } }
// Returns false when the browser refused, which on the website means the change wasn’t saved anywhere.
function lsSet(b){ try { localStorage.setItem(lsKey, JSON.stringify(b)); return true; } catch(e){ return false; } }
let lsFullWarned = false;
function setStatus(t, warn=false){ const el = $("#status"); el.textContent = t; el.classList.toggle("warn", warn); }
function persist(){
  try { apprMark(); } catch(e){ console.error(e); }
  for (const f of X.persist) try { f(); } catch(e){ console.error(e); }
  if (!roleGuard()) return;
  if (!auditCheck()) return;
  verDaily();
  try { revalueInventory(); } catch(e){ console.error(e); }
  auditSnapshot();
  books.savedAt = Date.now();
  const kept = lsSet(books);
  dbxSchedule();
  if (!ref){
    if (kept){ lsFullWarned = false; setStatus("Saved in this browser"); return; }
    setStatus("Not saved: this browser’s storage is full", true);
    if (!lsFullWarned){ lsFullWarned = true; showNotice("Your changes couldn’t be saved", "This browser’s storage for this site is full, so your latest changes are only on this screen and will be lost when the page closes. Download a backup now from Settings, Company. Then free up space by removing companies you no longer need, or clearing other sites’ data in your browser settings."); }
    return;
  }
  dirty = true; setStatus("Saving…");
  clearTimeout(saveTimer); saveTimer = setTimeout(flush, 700);
}
function splitEntries(entries){
  const out = []; let cur = [], size = 2;
  for (const e of entries){
    const n = JSON.stringify(e).length + 1;
    if (cur.length && size + n > CHUNK){ out.push(cur); cur = []; size = 2; }
    cur.push(e); size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}
async function flush(retried=false){
  if (writing || !dirty) return;
  writing = true; dirty = false;
  const pre = coPrefix();
  try {
    const {entries, items:itemList0, ...meta} = JSON.parse(JSON.stringify(books));
    // Items are saved in blocks of their own, so thousands of them don't make the settings document too large.
    const ichunks = splitEntries(itemList0 || []), istrs = ichunks.map(c => JSON.stringify(c));
    for (let i = 0; i < ichunks.length; i++){
      if (writtenItems[i] === istrs[i]) continue;
      await ref.doc(pre + "items-" + i).set({items:ichunks[i]});
      writtenItems[i] = istrs[i];
    }
    meta.itemChunks = ichunks.length;
    const chunks = splitEntries(entries), strs = chunks.map(c => JSON.stringify(c));
    for (let i = 0; i < chunks.length; i++){
      if (written[i] === strs[i]) continue;
      await ref.doc(pre + "entries-" + i).set({entries:chunks[i]});
      written[i] = strs[i];
    }
    await ref.doc(pre + "books").set({...meta, chunks:chunks.length});
    for (let i = chunks.length; i < written.length; i++) await ref.doc(pre + "entries-" + i).delete().catch(() => {});
    written.length = chunks.length;
    for (let i = ichunks.length; i < writtenItems.length; i++) await ref.doc(pre + "items-" + i).delete().catch(() => {});
    writtenItems.length = ichunks.length;
    setStatus("Saved");
  } catch(e){
    if (e && e.code === "unavailable" && !retried){ writing = false; dirty = true; setTimeout(() => flush(true), 1200 + Math.random()*1200); return; }
    setStatus(e && e.code === "quota_exceeded" ? "Storage is full; saved in this browser only" : "Couldn’t sync; saved in this browser", true);
  }
  writing = false;
  if (dirty) flush();
}
async function connectDb(){
  if (!(window.claude && typeof window.claude.use === "function")) return null;
  const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
  if (!db || !user) return null;
  const id = await user.id();
  if (!id) return null;
  return {col:db.collection("data/users/" + id), id};
}
async function loadRemote(col, pre = ""){
  const snap = await col.doc(pre + "books").get();
  if (!snap.exists) return null;
  const d = JSON.parse(JSON.stringify(snap.data()));
  if (Array.isArray(d.entries)) return {books:d, legacy:true};
  const n = d.chunks || 0, entries = [];
  for (let i = 0; i < n; i++){
    const c = await col.doc(pre + "entries-" + i).get();
    if (!c.exists) continue;
    const arr = JSON.parse(JSON.stringify(c.data().entries || []));
    entries.push(...arr); written[i] = JSON.stringify(arr);
  }
  if (d.itemChunks){
    const list = [];
    for (let i = 0; i < d.itemChunks; i++){ const c = await col.doc(pre + "items-" + i).get(); if (!c.exists) continue; const arr = JSON.parse(JSON.stringify(c.data().items || [])); list.push(...arr); writtenItems[i] = JSON.stringify(arr); }
    const seenI = new Set(); d.items = list.filter(x => x && x.id && !seenI.has(x.id) && seenI.add(x.id));
  }
  delete d.itemChunks;
  delete d.chunks;
  // An interrupted save can leave an entry in two chunks; keep one copy of each.
  const seen = new Set(); d.entries = entries.filter(e => !e || !e.id || seen.has(e.id) ? false : (seen.add(e.id), true));
  return {books:d, legacy:false, dupes: d.entries.length !== entries.length};
}
/* ---------- Companies ---------- */
// Each company keeps its own books. The first company uses the original storage names ("books", "entries-0", ...),
// so books made before companies existed stay where they are; each added company prefixes its documents with its id.
// The list of companies is kept in a "companies" document (and in the browser); which one is open is remembered per computer.
let userId = "", coId = "main", coReg = null;
const coPrefix = () => coId === "main" ? "" : coId + "-";
const lsBase = () => userId ? LS + ":" + userId : LS;
const coLsKey = id => id === "main" ? lsBase() : lsBase() + ":" + id;
const regKey = () => "ledger-companies:" + lsBase(), curKey = () => "ledger-company-open:" + lsBase();
const coEntry = (id = coId) => coReg && coReg.list.find(x => x.id === id);
const withTimeout = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(undefined), ms))]);
function saveReg(){
  if (!coReg) return;
  try { localStorage.setItem(regKey(), JSON.stringify(coReg)); } catch(e){}
  if (ref) ref.doc("companies").set(JSON.parse(JSON.stringify(coReg))).catch(() => {});
  dbxRegChanged();
}
let regTimer = null;
function renameInReg(){ const x = coEntry(); if (x && books && x.name !== books.company){ x.name = books.company; clearTimeout(regTimer); regTimer = setTimeout(saveReg, 800); } }
// Loads one company's books: the newer of the account copy and the browser copy, as at startup.
async function openCompany(id){
  coId = id; lsKey = coLsKey(id); written = []; writtenItems = [];
  let remote = null, legacy = false, dupes = false;
  if (ref){
    const r = await withTimeout(loadRemote(ref, coPrefix()).catch(() => null), 15000);
    if (r){ remote = r.books; legacy = r.legacy; dupes = r.dupes; }
  }
  let local = lsGet();
  if (id === "main" && !validBooks(local) && lsKey !== LS && !validBooks(remote)) local = lsGet(LS);
  const localNewer = validBooks(local) && (!validBooks(remote) || (local.savedAt || 0) > (remote.savedAt || 0));
  books = localNewer ? local : (validBooks(remote) ? remote : null);
  const upgrade = books && (!books.v || books.v < 8 || !Array.isArray(books.parties));
  if (books) migrate(books);
  if (books && ((ref && (localNewer || !validBooks(remote))) || upgrade || legacy || dupes)) persist();
  else if (books){ lsSet(books); setStatus(ref ? "Saved" : "Saved in this browser"); }
  else setStatus("");
  auditSync();
  await dbxAfterOpen();
}
// Waits for pending saves to the account before another company is opened.
async function settleSaves(){
  await dbxFlush();
  clearTimeout(saveTimer);
  for (let i = 0; ref && (dirty || writing) && i < 150; i++){ if (dirty && !writing) await flush(); else await new Promise(r => setTimeout(r, 100)); }
}
function resetCompanyUi(){
  Object.assign(ui, {rec:null, hc:null, bankTab:"", dep:null, wo:null, bp:null, collAll:false, pp:null, ppMsg:null, ver:null, rat:null, tm:null, cf:null, prj:null, pay:null, rc2:null, rcptMsg:"", rem:null, pEdit:null, rowEd:null, docView:null, rc:null, mg:null, crp:null, brandMsg:"", fo:null, close:null, svNew:null, svMsg:null, faTab:"register", faCatMsg:null, faRep:null, faForm:null, faMsg:null, faFormMsg:"", fc:null, t99:null, invl:null, roy:null, sr:null, ival:null, ord:null, itemCatMsg:null, itemCatNew:false, itemUnitNew:false, itemCollNew:false, itemLicNew:false, itemCollMsg:null, licMsg:null, licTermMsg:null, unitMsg:null, partyMsg:null, stmt:null, recForm:null, recMsg:null, audQ:"", audK:"", audShown:100, lockMsg:null, lockPick:"", budEdit:null, budNew:null, budUp:null, budMsg:null, budId:"", draft:null, cash:null, bank:null, gl:null, sl:null, calDraft:null, restore:null, partyOpen:null, loc:"", dept:"", filter:"", shown:60, notice:"", accMsg:"", dimMsg:null, addingCompany:false, setup:null, inv:null, itemOpen:null, doc:null, docDone:"", docQ:"", docFilter:"", tax:null});
  imp = null; closeDlg("#ledger"); closeDlg("#import");
}
async function switchCompany(id){
  if (id === coId || !coEntry(id)) { render(); return; }
  setStatus("Opening…"); $("#main").innerHTML = `<p class="loading">Opening ${esc(coEntry(id).name)}…</p>`;
  await settleSaves();
  resetCompanyUi();
  await openCompany(id);
  try { localStorage.setItem(curKey(), id); } catch(e){}
  if (!books){ setStatus(`Couldn’t open ${coEntry(id).name}`, true); }
  else setPreset(ui.preset || "ytd");
  recAuto();
  render();
}
// A new company gets its own id and its own storage, then opens.
async function startNewCompany(newBooks){
  await settleSaves();
  const id = "c" + uid();
  if (!coReg) coReg = {list:[]};
  const first = !coReg.list.length && !books;
  const entry = {id:first ? "main" : id, name:newBooks.company};
  coReg.list.push(entry); saveReg();
  resetCompanyUi();
  coId = entry.id; lsKey = coLsKey(entry.id); written = []; writtenItems = [];
  books = newBooks;
  try { localStorage.setItem(curKey(), entry.id); } catch(e){}
}
async function removeCompany(id){
  const x = coEntry(id); if (!x || id === coId) return;
  setStatus(`Removing ${x.name}…`);
  const pre = id === "main" ? "" : id + "-";
  try {
    if (ref){
      const r = await withTimeout(loadRemote(ref, pre).catch(() => null), 15000);
      const atts = r && r.books ? [...r.books.entries.flatMap(e => e.att || []), ...(r.books.parties || []).flatMap(p => p.att || [])] : [];
      if (assets) for (const a of atts) assets.delete(a.id).catch(() => {});
      const snap = await ref.doc(pre + "books").get().catch(() => null), n = snap && snap.exists ? (snap.data().chunks || 0) : 0;
      for (let i = 0; i < n + 2; i++) await ref.doc(pre + "entries-" + i).delete().catch(() => {});
      const ni = snap && snap.exists ? (snap.data().itemChunks || 0) : 0;
      for (let i = 0; i < ni + 1; i++) await ref.doc(pre + "items-" + i).delete().catch(() => {});
      await ref.doc(pre + "books").delete().catch(() => {});
    }
    try { localStorage.removeItem(coLsKey(id)); } catch(e){}
  } finally {
    // Removed ids are remembered, so a company list synced from elsewhere doesn't bring the company back.
    coReg.list = coReg.list.filter(c => c.id !== id); coReg.removed = [...new Set([...(coReg.removed || []), id])]; saveReg();
    dbxRemoveCo(id, coLsKey(id));
    setStatus(`Removed ${x.name}`); render();
  }
}
function companiesPanel(){
  const list = coReg ? coReg.list : [];
  return `<section class="panel stack"><h2>Companies</h2>
    <p class="hint" style="margin:0">Each company has its own books, accounts, customers and vendors, locations, departments, calendar and settings. Switch between them with the company name at the top left.</p>
    <table class="accts parties" style="min-width:0"><tbody>${list.map(c => `<tr><td>${esc(c.name)}${c.id === coId ? ` <span class="pill">Open</span>` : ""}</td>
      <td class="amt" style="white-space:nowrap">${c.id === coId ? "" : `<button class="btn mini-btn" data-act="co-open" data-id="${c.id}">Open</button> <button class="btn mini-btn danger" data-act="co-remove" data-id="${c.id}" title="Deletes this company’s books for good">Remove</button>`}</td></tr>`).join("")}</tbody></table>
    <div class="row"><button class="btn primary" data-act="co-add">Add a company</button></div>
    ${list.length > 1 ? `<p class="hint" style="margin:0">Remove deletes that company’s books, and its attached files, for good: download a backup of it first.</p>` : ""}
  </section>`;
}

async function boot(){
  renderTabs();
  if (window.claude && typeof window.claude.use === "function") window.claude.use("downloads").then(d => { downloads = d; }).catch(() => {});
  else downloads = browserDownloads;
  // On the website the books live only in this browser: ask it not to clear them when space runs low.
  if (!(window.claude && typeof window.claude.use === "function") && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if (window.claude && typeof window.claude.use === "function") window.claude.use("assets").then(a => { assets = a; if (books) render(); }).catch(() => {});
  const res = await withTimeout((async () => {
    const c = await connectDb(); if (!c) return null;
    const snap = await c.col.doc("companies").get().catch(() => null);
    return {c, reg: snap && snap.exists ? JSON.parse(JSON.stringify(snap.data())) : null};
  })().catch(() => null), 15000);
  // The browser copy is kept per account. A copy saved before that (without an account) is only used when the account has no books yet.
  if (res){ ref = res.c.col; userId = res.c.id; }
  let reg = res && res.reg; if (!reg){ try { reg = JSON.parse(localStorage.getItem(regKey()) || "null"); } catch(e){} }
  coReg = reg && Array.isArray(reg.list) && reg.list.length ? reg : null;
  // Finishes a Dropbox sign-in and brings in the company list kept there.
  await dbxBoot();
  let cur = "main"; try { cur = localStorage.getItem(curKey()) || "main"; } catch(e){}
  if (coReg && !coReg.list.some(x => x.id === cur)) cur = coReg.list[0].id;
  await openCompany(cur);
  // Books made before companies existed become the first company.
  if (books && !coReg){ coReg = {list:[{id:coId, name:books.company}]}; saveReg(); }
  recAuto();
  readHash(); navTag();
  if (books && isReport(ui.view)) reportDefaults();
  else if (books && ui.preset) setPreset(ui.preset);
  render();
}

// Save straight away when the page is hidden or closed, rather than waiting for the delay.
function flushNow(){ if (ref && dirty){ clearTimeout(saveTimer); flush(); } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushNow(); });
window.addEventListener("pagehide", flushNow);

