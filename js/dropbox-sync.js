"use strict";
/* ---------- Dropbox sync ----------
   Keeps each company's books in an app folder in the user's own Dropbox, so they're the same in every browser.
   Files: /books-<company id>.json (the whole books object) and /companies.json (the company list, with removed ids).
   Sign-in is Dropbox OAuth with PKCE (no secret): the app key comes from the user's own Dropbox app (Settings, Company,
   Dropbox sync), or DBX_APP_KEY when built in. Tokens are kept in localStorage ("ledger-dbx:…"); for each company,
   "ledger-dbx-sync:<lsKey>" holds {rev, savedAt, at, dirty}: the Dropbox revision and books.savedAt of the last sync, and
   whether this browser has changes not yet uploaded (set on every save, cleared by an upload of the latest; never compared
   across computers, whose clocks can differ). Books here that were never synced count as changed.
   - persist() calls dbxSchedule(): upload 2.5 s later, as an update of the last revision seen.
   - Opening a company, returning to the tab, and every minute or so: dbxRunSync() compares revisions. A copy changed in
     Dropbox replaces the books here when they have no unsynced changes; when both changed, dbxBanner() asks which to keep,
     and the other is kept as an earlier version (verTake "sync").
   All calls go through one queue (dbxQueue), so two never overlap. */
const DBX_APP_KEY = "";
const DBX_API = "https://api.dropboxapi.com", DBX_CONTENT = "https://content.dropboxapi.com";
const dbxCfgLs = () => "ledger-dbx:" + lsBase();
const dbxMetaLs = (k = lsKey) => "ledger-dbx-sync:" + k;
function dbxCfg(){ try { return JSON.parse(localStorage.getItem(dbxCfgLs()) || "null") || {}; } catch(e){ return {}; } }
function dbxSetCfg(c){ try { localStorage.setItem(dbxCfgLs(), JSON.stringify(c)); } catch(e){} }
const dbxAppKey = () => dbxCfg().key || DBX_APP_KEY;
const dbxOn = () => !!dbxCfg().refresh;
function dbxMeta(k = lsKey){ try { return JSON.parse(localStorage.getItem(dbxMetaLs(k)) || "null") || {}; } catch(e){ return {}; } }
function dbxSetMeta(m, k = lsKey){ try { localStorage.setItem(dbxMetaLs(k), JSON.stringify(m)); } catch(e){} }
const dbxPath = id => `/books-${id}.json`, DBX_REG = "/companies.json";
const dbxRedirect = () => location.origin + location.pathname;
const dbxState = {busy:null, timer:null, regTimer:null, lastCheck:0, err:"", conflict:null, working:false};
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function dbxQueue(fn){ const run = (dbxState.busy || Promise.resolve()).then(fn, fn); dbxState.busy = run.catch(() => {}); return run; }

/* Signing in */
async function dbxConnect(){
  const key = String(ui.dbxKey ?? dbxAppKey()).trim();
  if (!key){ dbxState.err = "Paste the app key from your Dropbox app first."; render(); return; }
  if (!(window.crypto && crypto.subtle)){ dbxState.err = "Connecting needs the website or a local web server. It doesn’t work on a page opened as a file."; render(); return; }
  const c = dbxCfg(); c.key = key; dbxSetCfg(c);
  const ver = b64url(crypto.getRandomValues(new Uint8Array(48))), st = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const ch = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ver)));
  try { sessionStorage.setItem("ledger-dbx-pkce", JSON.stringify({ver, st, hash:location.hash})); } catch(e){}
  location.href = "https://www.dropbox.com/oauth2/authorize?" + new URLSearchParams({client_id:key, response_type:"code", code_challenge:ch, code_challenge_method:"S256", redirect_uri:dbxRedirect(), token_access_type:"offline", state:st});
}
// Back from Dropbox's sign-in page: trade the code for tokens.
async function dbxReturn(){
  const q = new URLSearchParams(location.search); if (!q.has("code") && !q.has("error")) return;
  let p = null; try { p = JSON.parse(sessionStorage.getItem("ledger-dbx-pkce") || "null"); sessionStorage.removeItem("ledger-dbx-pkce"); } catch(e){}
  history.replaceState(null, "", location.pathname + ((p && p.hash) || location.hash));
  if (q.has("error")){ dbxState.err = q.get("error") === "access_denied" ? "Dropbox wasn’t connected: access was declined." : `Dropbox wasn’t connected: ${q.get("error_description") || q.get("error")}.`; return; }
  if (!p || p.st !== q.get("state")){ dbxState.err = "Dropbox wasn’t connected: the sign-in didn’t match this page. Select Connect Dropbox again."; return; }
  try {
    const r = await fetch(DBX_API + "/oauth2/token", {method:"POST", body:new URLSearchParams({code:q.get("code"), grant_type:"authorization_code", code_verifier:p.ver, client_id:dbxAppKey(), redirect_uri:dbxRedirect()})});
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) throw new Error(j.error_description || j.error || `error ${r.status}`);
    const c = dbxCfg(); Object.assign(c, {refresh:j.refresh_token, access:j.access_token, exp:Date.now() + (j.expires_in || 14400) * 1000 - 60000}); dbxSetCfg(c);
    try { const a = await dbxRpc("/2/users/get_current_account", null); const c2 = dbxCfg(); c2.name = (a.name && a.name.display_name) || ""; dbxSetCfg(c2); } catch(e){}
    dbxState.err = ""; dbxState.connected = true;
  } catch(e){ dbxState.err = `Dropbox wasn’t connected: ${e.message}. Check the app key and that ${dbxRedirect()} is listed under Redirect URIs in your Dropbox app.`; }
}
async function dbxToken(force){
  const c = dbxCfg();
  if (!c.refresh) throw {status:401, summary:"not connected"};
  if (!force && c.access && c.exp > Date.now()) return c.access;
  const r = await fetch(DBX_API + "/oauth2/token", {method:"POST", body:new URLSearchParams({grant_type:"refresh_token", refresh_token:c.refresh, client_id:c.key || DBX_APP_KEY})});
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token){ if (r.status === 400 || r.status === 401) dbxLost(); throw {status:r.status, summary:j.error || "token"}; }
  const n = dbxCfg(); n.access = j.access_token; n.exp = Date.now() + (j.expires_in || 14400) * 1000 - 60000; dbxSetCfg(n);
  return n.access;
}
// Dropbox no longer accepts the sign-in (revoked, or the app was deleted).
function dbxLost(){ const c = dbxCfg(); delete c.refresh; delete c.access; dbxSetCfg(c); dbxState.err = "Dropbox disconnected: it no longer accepts this sign-in. Connect again in Settings, Company."; }
async function dbxAuthFetch(url, opts = {}){
  for (let i = 0; i < 2; i++){
    const t = await dbxToken(i > 0);
    const r = await fetch(url, {...opts, headers:{...(opts.headers || {}), Authorization:"Bearer " + t}});
    if (r.status !== 401) return r;
  }
  dbxLost(); throw {status:401, summary:"unauthorized"};
}
async function dbxErr(r){ const t = await r.text().catch(() => ""); let s = t; try { s = JSON.parse(t).error_summary || t; } catch(e){} return {status:r.status, summary:String(s)}; }
async function dbxRpc(path, arg){
  const r = await dbxAuthFetch(DBX_API + path, {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(arg)});
  if (!r.ok) throw await dbxErr(r);
  return r.json();
}
async function dbxStat(path){ try { return await dbxRpc("/2/files/get_metadata", {path}); } catch(e){ if (e.status === 409 && /not_found/.test(e.summary)) return null; throw e; } }
async function dbxDownload(path){
  const r = await dbxAuthFetch(DBX_CONTENT + "/2/files/download", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path})}});
  if (r.status === 409) return null;
  if (!r.ok) throw await dbxErr(r);
  return r.text();
}
// Uploads as an update of rev (or a new file): {conflict:true} when Dropbox has another revision.
async function dbxUpload(path, text, rev){
  const mode = rev === "*" ? {".tag":"overwrite"} : rev ? {".tag":"update", update:rev} : {".tag":"add"};
  const r = await dbxAuthFetch(DBX_CONTENT + "/2/files/upload", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path, mode, autorename:false, mute:true}), "Content-Type":"application/octet-stream"}, body:text});
  if (r.status === 409) return {conflict:true};
  if (!r.ok) throw await dbxErr(r);
  return r.json();
}
const dbxParse = t => { try { const b = JSON.parse(t); return validBooks(b) ? b : null; } catch(e){ return null; } };

/* Syncing the open company */
function dbxApply(rb, rev){
  books = migrate(rb); auditSnapshot(); lsSet(books);
  dbxSetMeta({rev, savedAt:books.savedAt || 0, at:Date.now(), dirty:false});
  dbxState.conflict = null;
  renameInReg();
  setStatus("Updated from Dropbox");
  render();
}
async function dbxPushNow(){
  const id = coId, key = lsKey; if (!books) return;
  const m = dbxMeta(key), saved = books.savedAt || 0;
  const r = await dbxUpload(dbxPath(id), JSON.stringify(books), m.rev);
  if (r.conflict) return dbxSyncCo(true);
  if (coId === id) dbxSetMeta({rev:r.rev, savedAt:saved, at:Date.now(), dirty:!!books && (books.savedAt || 0) !== saved}, key);
  setStatus("Saved and synced to Dropbox");
}
async function dbxSyncCo(afterConflict){
  if (!dbxOn()) return;
  const id = coId, key = lsKey, m = dbxMeta(key);
  if (dbxState.conflict && dbxState.conflict.key === key) return;
  const st = await dbxStat(dbxPath(id));
  if (coId !== id) return;
  const dirty = !!books && (!!m.dirty || (!m.rev && books.entries.length > 0));
  if (!st){ if (books && !afterConflict) await dbxPushNow(); return; }
  if (st.rev === m.rev){ if (dirty && !afterConflict) await dbxPushNow(); else if (!dirty){ dbxSetMeta({...m, at:Date.now()}, key); setStatus("Synced with Dropbox"); } return; }
  const rb = dbxParse(await dbxDownload(dbxPath(id)) || "");
  if (coId !== id) return;
  if (!rb){ setStatus("The Dropbox copy couldn’t be read; saved in this browser", true); return; }
  if (!books || !dirty){ dbxApply(rb, st.rev); return; }
  if ((rb.savedAt || 0) === (books.savedAt || 0)){ dbxSetMeta({rev:st.rev, savedAt:books.savedAt, at:Date.now(), dirty:false}, key); return; }
  dbxState.conflict = {key, id, rev:st.rev, remote:rb, at:st.server_modified ? Date.parse(st.server_modified) : 0};
  setStatus("Changed here and in Dropbox: choose which to keep", true);
  render();
}
async function dbxRunSync(){
  if (!dbxOn()) return;
  dbxState.lastCheck = Date.now(); dbxState.working = true;
  try { await dbxSyncReg(); await dbxSyncCo(); dbxState.err = ""; }
  catch(e){
    if (!dbxOn()) setStatus("Dropbox disconnected; saved in this browser", true);
    else { dbxState.err = `Couldn’t reach Dropbox${e && e.summary ? ` (${e.summary})` : e && e.message ? ` (${e.message})` : ""}. Your changes are saved in this browser and will sync when it can.`; setStatus("Saved in this browser; couldn’t reach Dropbox", true); }
    clearTimeout(dbxState.timer); dbxState.timer = setTimeout(() => dbxQueue(dbxRunSync), 60000);
  }
  dbxState.working = false;
  if (ui.view === "setup") render();
}
// After every save: sync a moment later, so quick changes go up together.
function dbxSchedule(){
  if (!dbxOn()) return;
  const m = dbxMeta(); if (!m.dirty) dbxSetMeta({...m, dirty:true});
  clearTimeout(dbxState.timer);
  dbxState.timer = setTimeout(() => { dbxState.timer = null; dbxQueue(dbxRunSync); }, 2500);
}
// Before switching company, or when the page is hidden: send what's waiting now.
async function dbxFlush(){
  if (!dbxOn()) return;
  if (dbxState.timer){ clearTimeout(dbxState.timer); dbxState.timer = null; await withTimeout(dbxQueue(dbxRunSync), 15000); }
  else if (dbxState.busy) await withTimeout(dbxState.busy, 15000);
}

/* The company list: merged with the one in Dropbox, so each browser sees every company; removed ids stay removed. */
async function dbxSyncReg(){
  if (!dbxOn()) return;
  const t = await dbxDownload(DBX_REG);
  let remote = null; try { remote = t ? JSON.parse(t) : null; } catch(e){}
  const local = coReg || {list:[]}, removed = new Set([...(local.removed || []), ...((remote && remote.removed) || [])]);
  const list = [], seen = new Set();
  for (const c of [...local.list, ...((remote && remote.list) || [])]){
    if (!c || !c.id || seen.has(c.id) || (removed.has(c.id) && c.id !== coId)) continue;
    seen.add(c.id); list.push({id:c.id, name:c.name});
  }
  const merged = {...local, list, ...(removed.size ? {removed:[...removed]} : {})};
  const same = s => JSON.stringify({list:(s && s.list) || [], removed:(s && s.removed) || []}) === JSON.stringify({list:merged.list, removed:merged.removed || []});
  if (list.length && !same(coReg)){ coReg = merged; try { localStorage.setItem(regKey(), JSON.stringify(coReg)); } catch(e){} if (books) renderTabs(); }
  if (list.length && !same(remote)) await dbxUpload(DBX_REG, JSON.stringify({list:merged.list, removed:merged.removed || []}), "*");
}
function dbxRegChanged(){
  if (!dbxOn()) return;
  clearTimeout(dbxState.regTimer);
  dbxState.regTimer = setTimeout(() => dbxQueue(() => dbxSyncReg().catch(() => {})), 1500);
}
function dbxRemoveCo(id, key){
  try { localStorage.removeItem(dbxMetaLs(key)); } catch(e){}
  if (dbxOn()) dbxQueue(() => dbxRpc("/2/files/delete_v2", {path:dbxPath(id)}).catch(() => {}));
}
// At startup: finish a sign-in, then bring in the company list.
async function dbxBoot(){
  await dbxReturn();
  if (dbxOn()) await withTimeout(dbxQueue(() => dbxSyncReg().catch(e => { dbxState.err = `Couldn’t reach Dropbox${e && e.summary ? ` (${e.summary})` : ""}.`; })), 12000);
}
async function dbxAfterOpen(){ if (dbxOn()) await withTimeout(dbxQueue(dbxRunSync), 15000); }
async function dbxDisconnect(){
  const c = dbxCfg();
  if (c.refresh) dbxRpc("/2/auth/token/revoke", null).catch(() => {});
  delete c.refresh; delete c.access; delete c.exp; delete c.name; dbxSetCfg(c);
  for (const x of (coReg ? coReg.list : [])) try { localStorage.removeItem(dbxMetaLs(coLsKey(x.id))); } catch(e){}
  dbxState.conflict = null; dbxState.err = ""; clearTimeout(dbxState.timer);
  setStatus("Disconnected from Dropbox"); render();
}
// When both copies changed: keep one, and keep the other as an earlier version.
async function dbxResolve(useRemote){
  const C = dbxState.conflict; if (!C || C.key !== lsKey) return;
  if (useRemote){
    await verTake("sync", "This browser’s copy, before the Dropbox copy replaced it");
    dbxApply(C.remote, C.rev);
  } else {
    await verTake("sync", "The Dropbox copy, before this browser’s copy replaced it", JSON.stringify(C.remote));
    dbxSetMeta({...dbxMeta(), rev:C.rev, dirty:true});
    dbxState.conflict = null; render();
    dbxQueue(dbxRunSync);
  }
}
document.addEventListener("visibilitychange", () => {
  if (!dbxOn()) return;
  if (document.visibilityState === "hidden"){ if (dbxState.timer){ clearTimeout(dbxState.timer); dbxState.timer = null; dbxQueue(dbxRunSync); } }
  else if (Date.now() - dbxState.lastCheck > 20000) dbxQueue(dbxRunSync);
});
setInterval(() => { if (dbxOn() && books && document.visibilityState === "visible" && Date.now() - dbxState.lastCheck > 90000) dbxQueue(dbxRunSync); }, 30000);

/* Pages */
function dbxBanner(){
  const C = dbxState.conflict; if (!C || C.key !== lsKey || !books) return "";
  const n = b => (b.entries || []).length.toLocaleString();
  return `<section class="panel stack dbx-conf" role="alert">
    <h2>Your books changed here and in Dropbox</h2>
    <p style="margin:0">Since this browser last synced, the books were changed here and also in Dropbox, from another browser or computer. Choose which copy to keep. The other is kept under Settings, Earlier versions, so nothing is lost.</p>
    <div class="rec-figs">
      <div><span>This browser</span><b>${n(books)} entries</b><small>Last changed ${books.savedAt ? esc(auditTime(books.savedAt)) : "–"}</small></div>
      <div><span>Dropbox</span><b>${n(C.remote)} entries</b><small>Last changed ${C.remote.savedAt ? esc(auditTime(C.remote.savedAt)) : "–"}</small></div>
    </div>
    <div class="row"><button class="btn primary" data-act="dbx-use-remote">Use the Dropbox copy</button><button class="btn" data-act="dbx-keep-local">Keep this browser’s copy</button></div>
  </section>`;
}
function dbxPanel(){
  const c = dbxCfg(), on = dbxOn(), m = books ? dbxMeta() : {}, key = ui.dbxKey ?? dbxAppKey();
  const steps = `<ol class="dbx-steps">
      <li>Go to <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noopener">dropbox.com/developers/apps</a> and select Create app.</li>
      <li>Choose Scoped access, then App folder, and give it a name, such as “Ledger books”.</li>
      <li>On the Permissions tab, tick files.metadata.read, files.content.read and files.content.write, then select Submit.</li>
      <li>On the Settings tab, under Redirect URIs, add <code>${esc(dbxRedirect())}</code> and select Add.</li>
      <li>Copy the App key from the Settings tab and paste it here.</li></ol>`;
  return `<section class="panel stack" id="dbx">
    <h2>Dropbox sync</h2>
    ${on ? `<p style="margin:0">Connected${c.name ? ` as <strong>${esc(c.name)}</strong>` : ""}. Your books are saved to your Dropbox, in Apps, in the folder named after your Dropbox app: one file per company. Every browser connected to the same Dropbox sees the same books.</p>
      <p class="hint" style="margin:0">${dbxState.working ? "Syncing…" : m.at ? `Last synced ${esc(auditTime(m.at))}.` : "Not synced yet."} Changes go up a few seconds after you make them; changes from other browsers come in when you return to this page.</p>
      ${dbxState.err ? `<p class="msg bad" style="margin:0">${esc(dbxState.err)}</p>` : ""}
      <div class="row"><button class="btn" data-act="dbx-sync" ${books ? "" : "disabled"}>Sync now</button><button class="btn danger" data-act="dbx-disconnect">Disconnect</button></div>`
    : `<p class="hint" style="margin:0">Keep your books in your own Dropbox, so they’re the same in every browser and computer you use, and safe if this browser’s data is cleared. Setting it up takes about 10 minutes, once: create a free Dropbox app, which gives you an app key, then connect.</p>
      <details class="hc-table" ${c.key ? "" : "open"}><summary>Create your Dropbox app</summary>${steps}</details>
      <div class="row"><label style="flex:1;min-width:220px"><span class="lbl">App key${REQ}</span><input data-dbx="key" value="${esc(key)}" placeholder="For example, a1b2c3d4e5f6g7h" autocomplete="off" spellcheck="false"></label>
        <button class="btn primary" data-act="dbx-connect" style="align-self:end">Connect Dropbox</button></div>
      ${dbxState.err ? `<p class="msg bad" style="margin:0">${esc(dbxState.err)}</p>` : ""}
      <p class="hint" style="margin:0">Connecting opens Dropbox to sign in and allow access to that app folder only, then brings you back here. If Dropbox already has books from another browser, they’re loaded; if this browser has books too, you choose which to keep.</p>`}
  </section>`;
}
