"use strict";
/* ---------- Desktop app and local backups ---------- */
// In the installed desktop app the books, and copies of attached files, are also saved to a folder on this computer:
// ledger-books.json (always the latest), backups\ledger-backup-YYYY-MM-DD.json (one a day, the last 30 kept)
// and attachments\. Turned on per computer, from Settings, Company.
let desktop = null, installState = "", bkTimer = null, bkRunning = false;
const BK_DIR = "~/Documents/Ledger", BK_KEEP = 30, BK_PREF = "ledger-local-backup";
const bk = {on:false, last:"", error:"", busy:false, perm:""};
try { bk.on = localStorage.getItem(BK_PREF) === "on"; bk.last = localStorage.getItem(BK_PREF + "-last") || ""; } catch(e){}
function drawIcon(){
  const c = document.createElement("canvas"); c.width = c.height = 256; const g = c.getContext("2d");
  g.fillStyle = "#1C6A4D"; g.beginPath(); g.roundRect ? g.roundRect(8, 8, 240, 240, 44) : g.rect(8, 8, 240, 240); g.fill();
  g.fillStyle = "#FBFDFB"; g.fillRect(58, 48, 140, 164);
  g.fillStyle = "#BCD2E0"; for (let y = 88; y <= 184; y += 24) g.fillRect(74, y, 108, 4);
  g.fillStyle = "#1C6A4D"; g.fillRect(146, 48, 4, 164);
  g.fillStyle = "#132E27"; g.fillRect(58, 48, 140, 22);
  return c.toDataURL("image/png");
}
async function startDesktop(){
  if (!desktop) return;
  if (desktop.fs){
    desktop.app.dock.setIcon(drawIcon()).catch(() => {});
    try { bk.perm = await desktop.permissions.state("full-access"); } catch(e){ bk.perm = "unavailable"; }
    if (bk.on && bk.perm === "granted") queueLocalBackup(1500);
  } else {
    try { installState = await desktop.install.state(); } catch(e){ installState = ""; }
  }
  if (books && ui.view === "setup") render();
}
function queueLocalBackup(delay = 5000){
  if (!desktop || !desktop.fs || !bk.on) return;
  clearTimeout(bkTimer); bkTimer = setTimeout(runLocalBackup, delay);
}
// The first company backs up to Documents\\Ledger itself; each added company to its own folder inside it.
const bkPath = (...parts) => [BK_DIR, ...((coEntry() || {}).folder ? [coEntry().folder] : []), ...parts].join("/");
const safeName = s => String(s || "file").replace(/[^\w.\- ]+/g, "_").slice(0, 80);
async function runLocalBackup(){
  if (!desktop || !desktop.fs || !books) return false;
  if (bkRunning){ queueLocalBackup(); return false; }
  bkRunning = true; bk.busy = true;
  const fs = desktop.fs;
  try {
    await fs.mkdir(bkPath("backups"), {recursive:true});
    await fs.mkdir(bkPath("attachments"), {recursive:true});
    const text = JSON.stringify({app:"Ledger", backupVersion:1, exportedAt:new Date().toISOString(), books}, null, 1);
    // Write to a temporary file first, then swap it in, so an interrupted save never leaves a half-written file.
    const tmp = bkPath("ledger-books.tmp");
    await fs.writeFile(tmp, text, "utf8");
    await fs.rename(tmp, bkPath("ledger-books.json"));
    await fs.writeFile(bkPath("backups", `ledger-backup-${TODAY}.json`), text, "utf8");
    // Keep the newest daily copies; older ones go to the Recycle Bin.
    const daily = (await fs.readdir(bkPath("backups"))).filter(d => d.isFile && /^ledger-backup-\d{4}-\d{2}-\d{2}\.json$/.test(d.name)).map(d => d.name).sort();
    for (const name of daily.slice(0, Math.max(0, daily.length - BK_KEEP))) await desktop.shell.trashItem(bkPath("backups", name)).catch(() => {});
    // Copy any attached files not copied yet.
    const atts = [];
    for (const e of books.entries) for (const a of e.att || []) atts.push(a);
    for (const p of books.parties || []) for (const a of p.att || []) atts.push(a);
    let missed = 0;
    for (const a of atts){
      const dest = bkPath("attachments", `${safeName(a.id)}-${safeName(a.name)}`);
      if (await fs.exists(dest)) continue;
      try {
        const r = await fetch("/_blob/" + encodeURIComponent(a.id)); if (!r.ok) throw new Error(String(r.status));
        await fs.writeFile(dest, new Uint8Array(await r.arrayBuffer()));
      } catch(e){ missed++; }
    }
    bk.last = new Date().toISOString(); bk.error = missed ? `${missed} attached ${missed === 1 ? "file" : "files"} couldn’t be copied; they’ll be tried again next time.` : "";
    try { localStorage.setItem(BK_PREF + "-last", bk.last); } catch(e){}
    return true;
  } catch(e){
    const m = String(e && e.message || e);
    bk.error = /^EPERM/.test(m) ? "This app doesn’t have permission to save files on this computer." : `Couldn’t save the local backup (${m.slice(0, 120)}).`;
    return false;
  } finally {
    bkRunning = false; bk.busy = false;
    if (ui.view === "setup") render();
  }
}
async function enableLocalBackup(){
  if (!desktop || !desktop.fs) return;
  try { const st = await desktop.permissions.request(["full-access"]); bk.perm = st["full-access"]; }
  catch(e){ bk.perm = "unavailable"; }
  if (bk.perm !== "granted"){ bk.error = bk.perm === "denied" ? "File access was turned down. Use Permissions to allow it." : "File access isn’t available for this app."; render(); return; }
  bk.on = true; bk.error = ""; try { localStorage.setItem(BK_PREF, "on"); } catch(e){}
  render(); runLocalBackup();
}
function disableLocalBackup(){ bk.on = false; clearTimeout(bkTimer); try { localStorage.setItem(BK_PREF, "off"); } catch(e){} render(); }
function desktopPanel(){
  if (!desktop) return "";
  if (!desktop.fs){
    if (installState === "available") return `<section class="panel stack"><h2>Desktop app</h2>
      <p class="hint" style="margin:0">Install this as an app on your computer, with its own window and icon. Your books stay in your Claude account, and the app can also keep a backup in your Documents folder.</p>
      <div class="row"><button class="btn primary" data-act="dt-install">Install as desktop app</button></div></section>`;
    if (installState === "installed") return `<section class="panel stack"><h2>Desktop app</h2><p class="hint" style="margin:0">The desktop app is installed on this computer. Open it from the Start menu to turn on backups to your Documents folder.</p></section>`;
    return "";
  }
  const when = bk.last ? `${fmtDate(new Date(bk.last).toLocaleDateString("en-CA"))} ${new Date(bk.last).toLocaleTimeString("en-US", {hour:"numeric", minute:"2-digit"})}` : "";
  return `<section class="panel stack"><h2>Backups on this computer</h2>
    <p class="hint" style="margin:0">When this is on, every change is also saved to <strong>${esc(bkPath().replace("~/", "").replace(/\//g, "\\"))}</strong>: the latest books in ledger-books.json, one dated copy a day in the backups folder (the last ${BK_KEEP} are kept; older ones go to the Recycle Bin), and copies of attached files. To bring a copy back, use Restore from backup and choose one of these files.</p>
    ${bk.on ? `<p style="margin:0">${bk.busy ? "Saving a backup…" : when ? `Last backup ${esc(when)}.` : "No backup yet."}</p>` : ""}
    ${bk.error ? `<p class="msg bad" style="margin:0">${esc(bk.error)}</p>` : ""}
    <div class="row">${bk.on
      ? `<button class="btn" data-act="bk-now" ${bk.busy ? "disabled" : ""}>Back up now</button><button class="btn" data-act="bk-open">Open folder</button><button class="btn" data-act="bk-off">Turn off</button>`
      : `<button class="btn primary" data-act="bk-on">Turn on backups to this computer</button>`}
      ${bk.perm === "denied" ? `<button class="btn" data-act="bk-perms">Permissions</button>` : ""}</div></section>`;
}

