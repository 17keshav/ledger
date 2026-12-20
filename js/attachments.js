"use strict";
/* ---------- Supporting documents and backups ---------- */
// Files are kept in an asset store; entries and customers or vendors hold references to them ({id, name, size, type, at}).
// Inside Claude that's Claude's asset store (window.claude.use("assets"), files served at /_blob/<id>). Everywhere else it's
// localAssets: this browser's IndexedDB ("ledger-files", store "f", key lsKey|id) and, when Dropbox sync is connected, the
// file /files/<id> in the user's Dropbox app folder, so other browsers can open it (and keep a copy). Opening one (att-open)
// shows a PDF or image in a new tab and downloads anything else, such as a spreadsheet, under its own name.
const ATT_TYPES = {pdf:"application/pdf", png:"image/png", jpg:"image/jpeg", jpeg:"image/jpeg", gif:"image/gif", webp:"image/webp", heic:"image/heic", heif:"image/heif", svg:"image/svg+xml",
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls:"application/vnd.ms-excel", xlsm:"application/vnd.ms-excel.sheet.macroEnabled.12",
  docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document", doc:"application/msword",
  csv:"text/csv", txt:"text/plain", md:"text/markdown", json:"application/json", mp4:"video/mp4", webm:"video/webm"};
const ATT_MAX = 20 * 1048576;
let attDbP = null;
function attDb(){
  if (!window.indexedDB) return Promise.reject(new Error("no IndexedDB"));
  return attDbP || (attDbP = new Promise((ok, no) => { const r = indexedDB.open("ledger-files", 1); r.onupgradeneeded = () => r.result.createObjectStore("f"); r.onsuccess = () => ok(r.result); r.onerror = () => { attDbP = null; no(r.error); }; }));
}
const attKey = id => lsKey + "|" + id, attPath = id => `/files/${id}`;
async function attPut(id, blob){ const db = await attDb(); return new Promise((ok, no) => { const tx = db.transaction("f", "readwrite"); tx.objectStore("f").put(blob, attKey(id)); tx.oncomplete = ok; tx.onerror = () => no(tx.error); }); }
async function attGetLocal(id){ try { const db = await attDb(); return await new Promise((ok, no) => { const r = db.transaction("f").objectStore("f").get(attKey(id)); r.onsuccess = () => ok(r.result || null); r.onerror = () => no(r.error); }); } catch(e){ return null; } }
// A file: from this browser, or else from Dropbox (kept here for next time).
async function attGet(id){
  let b = await attGetLocal(id); if (b) return b;
  if (typeof dbxOn === "function" && dbxOn()){
    try { const r = await dbxQueue(() => dbxAuthFetch(DBX_CONTENT + "/2/files/download", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path:attPath(id)})}}));
      if (r.ok){ b = await r.blob(); attPut(id, b).catch(() => {}); return b; } } catch(e){}
  }
  return null;
}
const localAssets = {
  local:true,
  async upload(file, {type}){
    if (file.size > ATT_MAX) throw {code:"too_large"};
    const id = "f" + uid() + uid(), blob = new Blob([file], {type});
    try { await attPut(id, blob); } catch(e){ throw {code:"quota_or_state"}; }
    if (typeof dbxOn === "function" && dbxOn()) dbxQueue(() => dbxAuthFetch(DBX_CONTENT + "/2/files/upload", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path:attPath(id), mode:{".tag":"overwrite"}, autorename:false, mute:true}), "Content-Type":"application/octet-stream"}, body:blob})).catch(() => {});
    return {id, sizeBytes:file.size};
  },
  async delete(id){
    try { const db = await attDb(); db.transaction("f", "readwrite").objectStore("f").delete(attKey(id)); } catch(e){}
    if (typeof dbxOn === "function" && dbxOn()) dbxQueue(() => dbxRpc("/2/files/delete_v2", {path:attPath(id)})).catch(() => {});
  }
};
let assets = window.indexedDB ? localAssets : null;
async function attOpen(aid, name, type){
  const w = /^(application\/pdf|image\/(png|jpeg|gif|webp|svg\+xml))$/.test(type || "") ? window.open("", "_blank") : null;
  const b = await attGet(aid);
  if (!b){ if (w) w.close(); showNotice("This file isn’t here", `${name} isn’t in this browser${typeof dbxOn === "function" && dbxOn() ? " or in Dropbox" : ""}. Files are kept in the browser they were attached in, and in Dropbox when Dropbox sync is connected. Open it there, or connect Dropbox sync in that browser so it’s shared.`); return; }
  const url = URL.createObjectURL(b.type ? b : new Blob([b], {type}));
  if (w){ w.location.href = url; }
  else { const a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const ATT_ACCEPT = Object.keys(ATT_TYPES).map(x => "." + x).join(",");
const fmtSize = b => b >= 1048576 ? `${(b/1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b/1024))} KB`;
const attErr = e => ({too_large:"it’s larger than 20 MB", unsupported_type:"that file type isn’t supported", quota_or_state:"file storage is full",
  rate_limited:"too many uploads at once; try again in a moment", store_unavailable:"the file service was busy; try again", upstream_auth:"your session expired; reload the page"}[e && e.code] || "it couldn’t be uploaded");
async function uploadFiles(files){
  const out = [], errs = [];
  if (!assets){ return {out, errs:["File uploads aren’t available in this view."]}; }
  for (const f of files){
    const ext = (f.name.split(".").pop() || "").toLowerCase(), type = ATT_TYPES[ext];
    if (!type){ errs.push(`${f.name} wasn’t attached: use a PDF, an image, an Excel or Word file, CSV, text or video.`); continue; }
    setStatus(`Uploading ${f.name}…`);
    try { const r = await assets.upload(f, {type}); out.push({id:r.id, name:f.name, size:r.sizeBytes || f.size, type, at:TODAY}); }
    catch(e){ errs.push(`${f.name} wasn’t attached: ${attErr(e)}.`); }
  }
  setStatus(errs.length ? errs.join(" ") : (ref ? "Saved" : "Saved in this browser"), !!errs.length);
  return {out, errs};
}
function attBlock(list, owner, id, title){
  list = list || [];
  const chips = list.map(a => `<span class="att">${assets && !assets.local ? `<a href="/_blob/${esc(a.id)}" target="_blank" rel="noopener" title="Open ${esc(a.name)}">${esc(a.name)}</a>` : `<button class="acct" data-act="att-open" data-aid="${esc(a.id)}" data-name="${esc(a.name)}" data-type="${esc(a.type || "")}" title="Open ${esc(a.name)}">${esc(a.name)}</button>`}<span class="hint">${fmtSize(a.size || 0)}</span>${assets ? `<button class="x" data-act="att-del" data-owner="${owner}" data-id="${esc(id || "")}" data-aid="${esc(a.id)}" aria-label="Remove ${esc(a.name)}">×</button>` : ""}</span>`).join("");
  const up = assets ? `<label class="btn att-add" title="PDFs, images, Excel and Word files, up to 20 MB each">Attach files<input type="file" multiple hidden accept="${ATT_ACCEPT}" data-att="${owner}" data-id="${esc(id || "")}"></label>` : "";
  if (!chips && !up) return "";
  return `<div class="atts">${title ? `<span class="att-title">${title}</span>` : ""}${chips}${up}</div>`;
}
function attOwnerList(owner, id){
  if (owner === "draft") return ui.draft ? (ui.draft.att || (ui.draft.att = [])) : null;
  if (owner === "doc") return ui.doc ? (ui.doc.att || (ui.doc.att = [])) : null;
  if (owner === "cash") return ui.cash ? (ui.cash.att || (ui.cash.att = [])) : null;
  if (owner === "er") return ui.x && ui.x.er && ui.x.er.form ? (ui.x.er.form.att || (ui.x.er.form.att = [])) : null;
  if (owner === "entry"){ const e = books.entries.find(x => x.id === id); return e ? (e.att || (e.att = [])) : null; }
  if (owner === "party"){ const p = partyById(id); return p ? (p.att || (p.att = [])) : null; }
  return null;
}
async function attachTo(owner, id, files){
  const {out} = await uploadFiles([...files]);
  if (!out.length) return;
  const list = attOwnerList(owner, id); if (!list) return;
  list.push(...out);
  if (owner === "entry" || owner === "party") persist();
  if (owner === "party"){ const d = $("#ledger"); if (d.open && ui.partyOpen) openParty(ui.partyOpen.sub, ui.partyOpen.pid); }
  render();
}
// Files a saved entry or payment doesn't hold, from a draft that's being thrown away.
function dropAtts(list, keepList){
  if (!assets || !list) return;
  const keep = new Set((keepList || []).map(a => a.id));
  for (const a of list) if (!keep.has(a.id)) assets.delete(a.id).catch(() => {});
}
const savedEntry = d => d && d.id ? books.entries.find(e => e.id === d.id) : null;
function dropDraft(){ const d = ui.draft; if (d) dropAtts(d.att, (savedEntry(d) || {}).att); }
function dropCash(){ if (ui.cash) dropAtts(ui.cash.att); }
function attRemove(owner, id, aid){
  const list = attOwnerList(owner, id); if (!list) return;
  const i = list.findIndex(a => a.id === aid); if (i < 0) return;
  list.splice(i, 1);
  const own = owner === "draft" ? ui.draft : owner === "doc" ? ui.doc : null;
  const saved = own && ((savedEntry(own) || {}).att || []).some(a => a.id === aid);
  // A file the saved entry still holds is deleted only when the edit is saved.
  if (saved) (own.removed || (own.removed = [])).push(aid);
  else if (assets) assets.delete(aid).catch(() => {});
  if (owner === "entry" || owner === "party") persist();
  if (owner === "party" && ui.partyOpen) openParty(ui.partyOpen.sub, ui.partyOpen.pid);
  render();
}
const attCount = list => list && list.length ? ` <span class="pill dup" title="${list.length} supporting ${list.length === 1 ? "document" : "documents"}">${list.length} ${list.length === 1 ? "file" : "files"}</span>` : "";
function backupBlob(){
  return new Blob([JSON.stringify({app:"Ledger", backupVersion:1, exportedAt:new Date().toISOString(), books}, null, 1)], {type:"application/json"});
}
async function readBackup(file){
  try {
    const data = JSON.parse(await file.text()), b = data && data.books ? data.books : data;
    if (!validBooks(b)) throw new Error("shape");
    ui.restore = {books:b, name:file.name, at:data.exportedAt || "", entries:b.entries.length, accounts:b.accounts.length};
  } catch(e){ ui.restore = {error:`${file.name} isn’t a backup from this app.`}; }
  render();
}
function restoreBackup(){
  const r = ui.restore; if (!r || !r.books) return;
  verTake("restore", `Before restoring ${r.name}`);
  books = migrate(JSON.parse(JSON.stringify(r.books)));
  auditSnapshot(); auditPush({k:"restore", name:r.name});
  ui.restore = null; ui.draft = null; ui.calDraft = null; ui.cash = null; ui.loc = ""; ui.dept = ""; ui.cmp = "";
  setPreset(ui.preset || "ytd"); persist(); render();
  setStatus(`Restored ${r.name}`);
}

