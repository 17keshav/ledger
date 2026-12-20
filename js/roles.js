"use strict";
/* ---------- Users and roles (Settings, Users and roles) ----------
   Each browser uses a company in one role, kept in localStorage `ledger-role:<lsKey>`: "owner" (everything), "bk" (bookkeeper:
   records and changes entries, but can't delete entries, close or reopen the books, or open company settings, accounts,
   locations, departments, the calendar, earlier versions or merging) or "ro" (read only: nothing is saved). Moving down needs
   nothing; moving back to owner needs the owner's PIN when one is set (books.rolePin {salt, hash}, SHA-256). persist() calls
   roleGuard() first, which refuses a save the role doesn't allow and puts the books back as last saved; render() shows
   ROLE_BK_BLOCK pages as closed to a bookkeeper. It guards against mistakes on a shared computer, not against someone set on
   getting round it: anyone with a backup, the Dropbox file or the browser's developer tools has the books. */
const ROLES = {owner:["Owner", "Everything, including company settings, closing the books and deleting entries."], bk:["Bookkeeper", "Records and changes invoices, bills, payments and entries. Can’t delete entries, close or reopen the books, or change company settings and the chart of accounts."], ro:["Read only", "Looks at everything, changes nothing."]};
const ROLE_BK_BLOCK = ["setup", "accounts", "locations", "departments", "calendar", "versions", "merge"];
const roleKey = () => "ledger-role:" + lsKey;
function roleNow(){ try { const r = localStorage.getItem(roleKey()); return ROLES[r] ? r : "owner"; } catch(e){ return "owner"; } }
function roleSet(r){ try { if (r === "owner") localStorage.removeItem(roleKey()); else localStorage.setItem(roleKey(), r); } catch(e){} }
const roleBlocked = v => roleNow() === "bk" && ROLE_BK_BLOCK.includes(v);
async function roleHash(pin, salt){
  const s = `${salt}|${pin}`;
  if (window.crypto && crypto.subtle){ const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
  let h = 5381; for (const c of s) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return "d" + h.toString(16);
}
// Called by persist(): false when this role may not save these changes (the books are then put back as last saved).
function roleGuard(){
  const r = roleNow(); if (r === "owner" || !books) return true;
  const saved = lsGet();
  const back = why => {
    if (saved && validBooks(saved)){ books = migrate(saved); auditSnapshot(); }
    setStatus(`Not saved: ${why}`, true);
    showNotice("This change wasn’t saved", `${why} Nothing was changed. The owner can make this change, or switch roles in Settings, Users and roles.`);
    return false;
  };
  if (r === "ro") return back("this browser is set to read only.");
  if (saved){
    const now = new Set(books.entries.map(e => e.id)), gone = (saved.entries || []).filter(e => !now.has(e.id));
    if (gone.length) return back(`a bookkeeper can’t delete entries (${gone.slice(0, 3).map(e => e.no).join(", ")}${gone.length > 3 ? "…" : ""}).`);
    if ((saved.lockDate || "") !== (books.lockDate || "")) return back("a bookkeeper can’t close or reopen the books.");
    if (JSON.stringify(saved.accounts) !== JSON.stringify(books.accounts) && saved.accounts.some(a => !books.accounts.some(b => b.id === a.id))) return back("a bookkeeper can’t delete accounts.");
    if (JSON.stringify(saved.rolePin || null) !== JSON.stringify(books.rolePin || null)) return back("only the owner can change the PIN.");
    if (JSON.stringify(saved.billAppr || null) !== JSON.stringify(books.billAppr || null) && (saved.billAppr || books.billAppr.on)) return back("only the owner can change bill approval settings.");
  }
  return true;
}
function roleBanner(){
  const r = roleNow(); if (r === "owner" || ui.view === "roles") return "";
  return `<div class="role-bar ${r}"><span>${r === "ro" ? "Read only: nothing you change here is saved." : "Bookkeeper: deleting entries, closing the books and company settings are for the owner."}</span><button class="linkish" data-act="go" data-view="roles">Switch role</button></div>`;
}
const roleBlockedHtml = v => `<section class="panel">${emptyState(`${VIEWS[v]} is for the owner`, "This browser is set to Bookkeeper. Switch to Owner, with the owner’s PIN, to open this page.", `<button class="btn primary" data-act="go" data-view="roles">Switch role</button>`)}</section>`;
function renderRoles(){
  const r = roleNow(), R = ui.roleUi || (ui.roleUi = {pin:"", pin2:"", msg:"", ok:false}), hasPin = !!books.rolePin;
  return `<div class="stack">
    <section class="panel stack"><h2>This browser</h2>
      <p class="hint" style="margin:0">Choose what whoever uses ${esc(books.company)} in this browser can do. The role stays with this browser and this company. ${hasPin ? "Switching back to Owner needs the owner’s PIN." : "Set an owner PIN below, or anyone can switch back to Owner."}</p>
      <div class="role-grid">${Object.entries(ROLES).map(([k, [name, text]]) => `<button class="role-opt ${k === r ? "on" : ""}" data-act="role-pick" data-v="${k}" aria-pressed="${k === r}"><strong>${name}${k === r ? " ✓" : ""}</strong><span>${text}</span></button>`).join("")}</div>
      ${R.ask ? `<div class="row"><input type="password" data-role="pin" inputmode="numeric" autocomplete="off" placeholder="Owner PIN" aria-label="Owner PIN" style="max-width:12em"><button class="btn primary" data-act="role-unlock">Switch to Owner</button><button class="btn" data-act="role-cancel">Cancel</button></div>` : ""}
      ${R.msg ? `<p class="msg ${R.ok ? "ok" : "bad"}" style="margin:0">${esc(R.msg)}</p>` : ""}
    </section>
    ${r === "owner" ? `<section class="panel stack"><h2>Owner PIN</h2>
      <p class="hint" style="margin:0">${hasPin ? "A PIN is set. Change it or remove it here." : "With a PIN, a bookkeeper or read-only browser can’t switch itself back to Owner."} Use 4 to 12 digits. The PIN travels with the books (as a one-way hash), so it’s the same in every browser and in Dropbox.</p>
      <div class="row"><input type="password" data-role="new" inputmode="numeric" autocomplete="new-password" placeholder="New PIN" aria-label="New PIN" style="max-width:10em"><input type="password" data-role="new2" inputmode="numeric" autocomplete="new-password" placeholder="Again" aria-label="New PIN again" style="max-width:10em">
        <button class="btn" data-act="role-pin-set">${hasPin ? "Change PIN" : "Set PIN"}</button>${hasPin ? `<button class="btn danger" data-act="role-pin-clear" title="Click twice to remove">Remove PIN</button>` : ""}</div>
    </section>` : ""}
    <section class="panel stack"><h2>What this protects</h2>
      <p class="hint" style="margin:0">Roles stop mistakes by someone sharing your computer or your Dropbox books, such as deleting an entry or reopening a closed month. They aren’t a lock against someone determined: anyone with a backup file, the Dropbox file or the browser’s developer tools can still read and change the books. Every change is in the audit log either way.</p>
    </section>
  </div>`;
}
async function roleAction(act, b){
  const R = ui.roleUi || (ui.roleUi = {});
  if (act === "role-pick"){
    const v = b.dataset.v, cur = roleNow(); R.msg = ""; R.ok = false;
    if (v === cur) return render();
    if (v === "owner" && books.rolePin){ R.ask = true; render(); const i = document.querySelector('[data-role="pin"]'); if (i) i.focus(); return; }
    roleSet(v); R.ask = false; R.msg = `This browser now uses ${books.company} as ${ROLES[v][0]}.`; R.ok = true; render(); return;
  }
  if (act === "role-cancel"){ R.ask = false; R.msg = ""; render(); return; }
  if (act === "role-unlock"){
    const pin = (document.querySelector('[data-role="pin"]') || {}).value || "", P = books.rolePin;
    if (P && await roleHash(pin, P.salt) !== P.hash){ R.msg = "That PIN isn’t right."; R.ok = false; render(); return; }
    roleSet("owner"); R.ask = false; R.msg = "This browser is back to Owner."; R.ok = true; render(); return;
  }
  if (act === "role-pin-set"){
    const a = (document.querySelector('[data-role="new"]') || {}).value || "", c = (document.querySelector('[data-role="new2"]') || {}).value || "";
    if (!/^\d{4,12}$/.test(a)){ R.msg = "Use 4 to 12 digits for the PIN."; R.ok = false; render(); return; }
    if (a !== c){ R.msg = "The two PINs don’t match. Type it again in both boxes."; R.ok = false; render(); return; }
    const salt = uid() + uid(); books.rolePin = {salt, hash:await roleHash(a, salt)};
    R.msg = "Saved the owner PIN."; R.ok = true; persist(); render(); return;
  }
  if (act === "role-pin-clear"){ delete books.rolePin; R.msg = "Removed the owner PIN."; R.ok = true; persist(); render(); }
}
