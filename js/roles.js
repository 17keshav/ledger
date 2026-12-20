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
/* People and custom roles. books.users [{id, name, role ("owner"|"bk"|"ro"|a custom role id), pin? {salt, hash}}]: once there
   are any, whoever uses the company in a browser signs in as one of them (localStorage ledger-user:<lsKey>), and until someone
   does the browser is read only. The audit log records who made each change (u). books.roleDefs [{id, name, perms {save, del,
   close, settings, approve}, hide [view ids]}] are custom roles: save = may change anything at all (without it, read only);
   del = delete entries and accounts; close = close and reopen the books; settings = open the company settings pages
   (ROLE_BK_BLOCK); approve = approve bills and anything else waiting for approval; hide = pages closed to the role. */
const PERMS = [["save", "Record and change entries", "Without this the role is read only."], ["del", "Delete entries and accounts", ""], ["close", "Close and reopen the books", ""],
  ["settings", "Company settings and the chart of accounts", "Company, accounts, locations, departments, calendar, earlier versions and merging."], ["approve", "Approve bills, journal entries, orders and expense reports", "Anything waiting for approval."]];
const ROLE_PERMS = {owner:{save:true, del:true, close:true, settings:true, approve:true}, bk:{save:true}, ro:{}};
const userKey = () => "ledger-user:" + lsKey;
const usersOn = () => !!(books && Array.isArray(books.users) && books.users.length);
const roleDefs = () => (books && books.roleDefs) || [];
function curUser(){ if (!usersOn()) return null; let id = ""; try { id = localStorage.getItem(userKey()) || ""; } catch(e){} return books.users.find(u => u.id === id) || null; }
function userSet(id){ try { if (id) localStorage.setItem(userKey(), id); else localStorage.removeItem(userKey()); } catch(e){} }
const roleName = r => ROLES[r] ? ROLES[r][0] : ((roleDefs().find(d => d.id === r) || {}).name || "Unknown role");
// The role in use: the signed-in person's, or this browser's when no people are set up.
function roleId(){
  if (usersOn()){ const u = curUser(); return u ? (ROLES[u.role] || roleDefs().some(d => d.id === u.role) ? u.role : "ro") : "ro"; }
  try { const r = localStorage.getItem(roleKey()); return ROLES[r] ? r : "owner"; } catch(e){ return "owner"; }
}
function rolePerm(k){ const r = roleId(); if (ROLE_PERMS[r]) return !!ROLE_PERMS[r][k]; const d = roleDefs().find(x => x.id === r); return !!(d && d.perms && d.perms[k]); }
// "owner", "bk" or "ro", as the rest of the app reads it: a custom role is "ro" without save, "owner" with every permission.
function roleNow(){ const r = roleId(); if (ROLES[r]) return r; return !rolePerm("save") ? "ro" : PERMS.every(([k]) => rolePerm(k)) ? "owner" : "bk"; }
function roleSet(r){ try { if (r === "owner") localStorage.removeItem(roleKey()); else localStorage.setItem(roleKey(), r); } catch(e){} }
const roleBlocked = v => { const r = roleId(); if (r === "owner") return false; if (!rolePerm("settings") && ROLE_BK_BLOCK.includes(v) && r !== "ro") return true; const d = roleDefs().find(x => x.id === r); return !!(d && (d.hide || []).includes(v)); };
const userName = () => { const u = curUser(); return u ? u.name : ""; };
async function roleHash(pin, salt){
  const s = `${salt}|${pin}`;
  if (window.crypto && crypto.subtle){ const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join(""); }
  let h = 5381; for (const c of s) h = ((h << 5) + h + c.charCodeAt(0)) >>> 0; return "d" + h.toString(16);
}
// Called by persist(): false when this role may not save these changes (the books are then put back as last saved).
function roleGuard(){
  if (!books) return true;
  const r = roleNow(), saved = lsGet();
  if (r === "owner"){
    // Only someone with the built-in Owner role (or anyone, before people are set up) changes people, roles and the PIN.
    if (usersOn() && roleId() !== "owner" && saved && JSON.stringify([saved.users || null, saved.roleDefs || null]) !== JSON.stringify([books.users || null, books.roleDefs || null])){
      if (validBooks(saved)){ books = migrate(saved); auditSnapshot(); }
      setStatus("Not saved: only an owner can change people and roles", true); return false;
    }
    return true;
  }
  const back = why => {
    if (saved && validBooks(saved)){ books = migrate(saved); auditSnapshot(); }
    setStatus(`Not saved: ${why}`, true);
    showNotice("This change wasn’t saved", `${why} Nothing was changed. The owner can make this change, or switch roles in Settings, Users and roles.`);
    return false;
  };
  if (r === "ro") return back(usersOn() && !curUser() ? "no one is signed in, so this browser is read only. Sign in under Settings, Users and roles." : usersOn() ? `${roleName(roleId())} is a read-only role.` : "this browser is set to read only.");
  if (saved){
    const who = usersOn() ? roleName(roleId()) : "a bookkeeper";
    const now = new Set(books.entries.map(e => e.id)), gone = (saved.entries || []).filter(e => !now.has(e.id));
    if (gone.length && !rolePerm("del")) return back(`${who} can’t delete entries (${gone.slice(0, 3).map(e => e.no).join(", ")}${gone.length > 3 ? "…" : ""}).`);
    if ((saved.lockDate || "") !== (books.lockDate || "") && !rolePerm("close")) return back(`${who} can’t close or reopen the books.`);
    if (!rolePerm("del") && JSON.stringify(saved.accounts) !== JSON.stringify(books.accounts) && saved.accounts.some(a => !books.accounts.some(b => b.id === a.id))) return back(`${who} can’t delete accounts.`);
    if (JSON.stringify(saved.rolePin || null) !== JSON.stringify(books.rolePin || null)) return back("only the owner can change the PIN.");
    if (JSON.stringify([saved.users || null, saved.roleDefs || null]) !== JSON.stringify([books.users || null, books.roleDefs || null])) return back("only an owner can change people and roles.");
    if (JSON.stringify(saved.wf || null) !== JSON.stringify(books.wf || null)) return back("only the owner can change approval rules.");
    if (JSON.stringify(saved.billAppr || null) !== JSON.stringify(books.billAppr || null) && (saved.billAppr || books.billAppr.on)) return back("only the owner can change bill approval settings.");
  }
  return true;
}
function roleBanner(){
  if (ui.view === "roles") return "";
  if (usersOn()){
    const u = curUser();
    if (!u) return `<div class="role-bar ro"><span>No one is signed in, so nothing you change here is saved.</span><button class="linkish" data-act="go" data-view="roles">Sign in</button></div>`;
    if (roleId() === "owner") return "";
    return `<div class="role-bar ${roleNow()}"><span>Signed in as ${esc(u.name)} (${esc(roleName(roleId()))})${rolePerm("save") ? "" : ": nothing you change here is saved"}.</span><button class="linkish" data-act="go" data-view="roles">Switch person</button></div>`;
  }
  const r = roleNow(); if (r === "owner") return "";
  return `<div class="role-bar ${r}"><span>${r === "ro" ? "Read only: nothing you change here is saved." : "Bookkeeper: deleting entries, closing the books and company settings are for the owner."}</span><button class="linkish" data-act="go" data-view="roles">Switch role</button></div>`;
}
const roleBlockedHtml = v => usersOn()
  ? `<section class="panel">${emptyState(`${VIEWS[v]} isn’t open to ${roleName(roleId())}`, "Your role doesn’t include this page. Ask an owner to change your role, or sign in as someone whose role does.", `<button class="btn primary" data-act="go" data-view="roles">Switch person</button>`)}</section>`
  : `<section class="panel">${emptyState(`${VIEWS[v]} is for the owner`, "This browser is set to Bookkeeper. Switch to Owner, with the owner’s PIN, to open this page.", `<button class="btn primary" data-act="go" data-view="roles">Switch role</button>`)}</section>`;
function renderRoles(){
  return `<div class="stack">${usersOn() ? usersSignIn() : renderRolesBrowser()}${usersPanel()}${roleDefsPanel()}</div>`;
}
function renderRolesBrowser(){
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
const usState = () => ui.x && ui.x.us || ((ui.x ||= {}).us = {name:"", role:"bk", pin:"", msg:"", ok:false, sign:"", spin:""});
// Signing in, once people are set up.
function usersSignIn(){
  const U = usState(), u = curUser(), list = sortByName(books.users);
  return `<section class="panel stack"><h2>Signed in</h2>
    <p class="hint" style="margin:0">${u ? `This browser uses ${esc(books.company)} as <strong>${esc(u.name)}</strong>, ${esc(roleName(roleId()))}. Every change is recorded in the audit log under their name.` : `No one is signed in to ${esc(books.company)} in this browser, so it’s read only. Choose who you are.`}</p>
    <div class="row"><select data-us="sign" aria-label="Person"><option value="">Choose a person</option>${list.map(x => `<option value="${x.id}" ${U.sign === x.id ? "selected" : ""}>${esc(x.name)} (${esc(roleName(x.role))})</option>`).join("")}</select>
      <input type="password" data-us="spin" inputmode="numeric" autocomplete="off" placeholder="PIN, if they have one" aria-label="PIN" style="max-width:12em">
      <button class="btn primary" data-act="us-in">Sign in</button>${u ? `<button class="btn" data-act="us-out">Sign out</button>` : ""}</div>
    ${U.smsg ? `<p class="msg ${U.sok ? "ok" : "bad"}" style="margin:0">${esc(U.smsg)}</p>` : ""}
  </section>`;
}
const roleOpts = sel => [...Object.keys(ROLES).map(k => [k, ROLES[k][0]]), ...sortByName(roleDefs()).map(d => [d.id, d.name])].map(([k, l]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(l)}</option>`).join("");
function usersPanel(){
  const U = usState(), can = !usersOn() ? roleNow() === "owner" : roleId() === "owner", list = sortByName(books.users || []);
  return `<section class="panel stack"><h2>People</h2>
    <p class="hint" style="margin:0">Add the people who keep these books, each with a role. Once anyone is added, each browser signs in as one of them, and the audit log shows who made every change. Give owners a PIN so no one else can sign in as them. The first person added must be an owner.</p>
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Name</th><th class="l">Role</th><th class="l">PIN</th><th></th></tr></thead><tbody>${list.map(x => `<tr><td class="l">${esc(x.name)}${curUser() === x ? " " + stPill("Signed in here", "ok") : ""}</td>
      <td class="l">${can ? `<select data-us-role="${x.id}" aria-label="Role of ${esc(x.name)}">${roleOpts(x.role)}</select>` : esc(roleName(x.role))}</td><td class="l">${x.pin ? "Set" : "None"}</td>
      <td class="amt">${can ? `<button class="btn mini-btn danger" data-act="us-del" data-id="${x.id}">Remove</button>` : ""}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${can ? `<div class="row"><input data-us="name" value="${esc(U.name)}" placeholder="Name" aria-label="Name" style="max-width:16em"><select data-us="role" aria-label="Role">${roleOpts(U.role)}</select>
      <input type="password" data-us="pin" inputmode="numeric" autocomplete="new-password" placeholder="PIN (optional)" aria-label="PIN" style="max-width:10em"><button class="btn" data-act="us-add">Add person</button></div>` : `<p class="hint" style="margin:0">Only an owner can add or change people.</p>`}
    ${U.msg ? `<p class="msg ${U.ok ? "ok" : "bad"}" style="margin:0">${esc(U.msg)}</p>` : ""}
  </section>`;
}
// Pages a custom role can be kept out of: every page but Home and this one.
const roleHideable = () => Object.keys(VIEWS).filter(v => !["home", "roles", "favourites", "create", "reports", "settings"].includes(v) && !v.endsWith("-home")).sort((a, b) => nameCmp(VIEWS[a], VIEWS[b]));
function roleDefsPanel(){
  const U = usState(), can = !usersOn() ? roleNow() === "owner" : roleId() === "owner", defs = sortByName(roleDefs());
  return `<section class="panel stack"><h2>Custom roles</h2>
    <p class="hint" style="margin:0">Besides Owner, Bookkeeper and Read only, make roles of your own: choose what each may do, and any pages it shouldn’t open.</p>
    ${defs.map(d => `<details class="fold" data-fold="role-${d.id}" ${foldOpen("role-" + d.id) ? "open" : ""}><summary><h3 style="margin:0">${esc(d.name)}</h3><span class="hint">${esc(PERMS.filter(([k]) => d.perms[k]).map(p => p[1]).join(", ") || "Read only")}</span></summary>
      <div class="stack" style="padding:8px 0">
        <label style="max-width:20em">Name<input data-rd="${d.id}" data-rdf="name" value="${esc(d.name)}" ${can ? "" : "disabled"}></label>
        ${PERMS.map(([k, l, h]) => `<label class="check"><input type="checkbox" data-rd="${d.id}" data-rdf="p:${k}" ${d.perms[k] ? "checked" : ""} ${can ? "" : "disabled"}> ${esc(l)}${h ? ` <span class="hint">${esc(h)}</span>` : ""}</label>`).join("")}
        <div><span class="lbl">Pages it can’t open</span><div class="role-pages">${roleHideable().map(v => `<label class="check"><input type="checkbox" data-rd="${d.id}" data-rdf="h:${v}" ${(d.hide || []).includes(v) ? "checked" : ""} ${can ? "" : "disabled"}> ${esc(VIEWS[v])}</label>`).join("")}</div></div>
        ${can ? `<div><button class="btn danger" data-act="rd-del" data-id="${d.id}">Delete role</button></div>` : ""}
      </div></details>`).join("")}
    ${can ? `<div class="row"><input data-us="rname" value="${esc(U.rname || "")}" placeholder="Role name, such as Sales clerk" aria-label="New role name" style="max-width:18em"><button class="btn" data-act="rd-add">Add role</button></div>` : ""}
    ${U.rmsg ? `<p class="msg bad" style="margin:0">${esc(U.rmsg)}</p>` : ""}
  </section>`;
}
X.input.push(t => {
  if (t.dataset.us){ usState()[t.dataset.us] = t.value; return true; }
  if (t.dataset.rd && t.dataset.rdf === "name"){ const d = roleDefs().find(x => x.id === t.dataset.rd); if (d && t.value.trim()){ d.name = t.value.trim(); clearTimeout(roleTimer); roleTimer = setTimeout(persist, 600); } return true; }
  return false;
});
let roleTimer = null;
X.change.push(t => {
  if (t.dataset.us === "sign" || t.dataset.us === "role"){ usState()[t.dataset.us] = t.value; return true; }
  if (t.dataset.usRole){ const u = (books.users || []).find(x => x.id === t.dataset.usRole); if (!u) return true;
    const was = u.role; u.role = t.value;
    if (!books.users.some(x => x.role === "owner")){ u.role = was; usState().msg = "Keep at least one person as Owner."; usState().ok = false; render(); return true; }
    persist(); render(); return true; }
  if (t.dataset.rd && t.dataset.rdf !== "name"){ const d = roleDefs().find(x => x.id === t.dataset.rd); if (!d) return true;
    const [k, v] = t.dataset.rdf.split(":");
    if (k === "p") d.perms[v] = t.checked; else { d.hide = (d.hide || []).filter(x => x !== v); if (t.checked) d.hide.push(v); }
    persist(); render(); return true; }
  return false;
});
X.act["us-add"] = async () => {
  const U = usState(), name = String(U.name || "").trim(), pin = (document.querySelector('[data-us="pin"]') || {}).value || "";
  U.ok = false;
  if (!name) U.msg = "Enter the person’s name.";
  else if ((books.users || []).some(x => nameCmp(x.name, name) === 0)) U.msg = `${name} is already in the list.`;
  else if (pin && !/^\d{4,12}$/.test(pin)) U.msg = "Use 4 to 12 digits for the PIN, or leave it empty.";
  else if (!usersOn() && U.role !== "owner") U.msg = "Add yourself first, as an owner, so someone can always change the settings.";
  else {
    const u = {id:uid(), name, role:U.role || "bk"};
    if (pin){ const salt = uid() + uid(); u.pin = {salt, hash:await roleHash(pin, salt)}; }
    const first = !usersOn(); (books.users ||= []).push(u);
    if (first) userSet(u.id);
    U.name = ""; U.msg = first ? `Added ${name}. You’re signed in as ${name} in this browser.` : `Added ${name} as ${roleName(u.role)}.`; U.ok = true;
    persist();
  }
  render();
};
X.act["us-del"] = b => {
  if (!armed(b)) return;
  const U = usState(), u = (books.users || []).find(x => x.id === b.dataset.id); if (!u) return;
  const rest = books.users.filter(x => x !== u);
  if (rest.length && !rest.some(x => x.role === "owner")){ U.msg = "Keep at least one person as Owner."; U.ok = false; render(); return; }
  books.users = rest; if (!rest.length) delete books.users;
  U.msg = `Removed ${u.name}.${rest.length ? "" : " With no people set up, this browser uses the role chosen above."}`; U.ok = true;
  persist(); render();
};
X.act["us-in"] = async () => {
  const U = usState(), u = (books.users || []).find(x => x.id === U.sign), pin = (document.querySelector('[data-us="spin"]') || {}).value || "";
  U.sok = false;
  if (!u) U.smsg = "Choose who you are.";
  else if (u.pin && await roleHash(pin, u.pin.salt) !== u.pin.hash) U.smsg = "That PIN isn’t right.";
  else { userSet(u.id); U.smsg = `Signed in as ${u.name}.`; U.sok = true; U.sign = ""; }
  render();
};
X.act["us-out"] = () => { userSet(""); const U = usState(); U.smsg = "Signed out. This browser is read only until someone signs in."; U.sok = true; render(); };
X.act["rd-add"] = () => {
  const U = usState(), name = String(U.rname || "").trim(); U.rmsg = "";
  if (!name) U.rmsg = "Enter a name for the role.";
  else if (Object.values(ROLES).some(r => nameCmp(r[0], name) === 0) || roleDefs().some(d => nameCmp(d.name, name) === 0)) U.rmsg = `There’s already a role called ${name}.`;
  else { const d = {id:"r" + uid(), name, perms:{save:true}, hide:[]}; (books.roleDefs ||= []).push(d); (ui.folds ||= {})["role-" + d.id] = true; U.rname = ""; persist(); }
  render();
};
X.act["rd-del"] = b => {
  if (!armed(b)) return;
  const U = usState(), id = b.dataset.id, used = (books.users || []).filter(u => u.role === id);
  if (used.length){ U.rmsg = `${used.map(u => u.name).join(", ")} ${used.length === 1 ? "has" : "have"} this role. Give ${used.length === 1 ? "them" : "each"} another role first.`; render(); return; }
  books.roleDefs = roleDefs().filter(d => d.id !== id); persist(); render();
};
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
