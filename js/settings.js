"use strict";
/* ---------- Settings: locations, departments, calendar, company ---------- */
function dimStats(kind){
  const fy = fiscalYearOf(TODAY), st = {}, key = kind === "loc" ? "loc" : "dept";
  for (const e of books.entries) for (const l of e.lines){
    const id = l[key], s = st[id] || (st[id] = {lines:0, last:"", rev:0, ni:0});
    s.lines++; if (e.date > s.last) s.last = e.date;
    if (e.date >= fy.start && e.date <= fy.end){
      const a = acctById(l.a), c = a && CATS[a.cat];
      if (c && c.pl){ s.ni += l.c - l.d; if (c.pl === "rev") s.rev += l.c - l.d; }
    }
  }
  return {st, fy};
}
function renderDims(kind){
  const isLoc = kind === "loc", list = isLoc ? books.locations : books.departments;
  const word = isLoc ? "location" : "department", title = isLoc ? "Locations" : "Departments";
  const {st, fy} = dimStats(kind);
  const rows = [...list].sort(byCodeStr).map(x => { const s = st[x.id] || {lines:0, last:"", rev:0, ni:0}, on = rowEdOn(kind, x.id); return `${rowEdTr(kind, x.id)}
      <td>${on ? `<input class="terms" data-dimcode="${kind}" data-id="${x.id}" value="${esc(x.code)}" inputmode="numeric" maxlength="${kind === "loc" ? 2 : 3}" aria-label="Code of ${esc(x.name)}">` : esc(x.code)}</td>
      <td>${on ? `<input class="nm" data-dim="${kind}" data-id="${x.id}" value="${esc(x.name)}" aria-label="Name of ${esc(x.name)}">` : esc(x.name)}</td>
      <td class="amt">${s.lines.toLocaleString()}</td><td>${s.last ? fmtDate(s.last, true) : "–"}</td>
      <td class="amt">${money(s.rev)}</td><td class="amt">${money(s.ni)}</td>
      ${rowEdCell(kind, x.id, x.name, [list.length === 1 ? "" : s.lines || budUsesDim(x.id) ? rmItem("row-ed", x.id, "Move and delete…", `data-k="${kind}"`, "danger") : rmItem("deldim", x.id, "Delete", `data-kind="${kind}"`, "danger")], "Edit", dimDelExtra(kind, x, s.lines))}</tr>${on ? dimMoveRow(kind, x, s.lines) : ""}`; }).join("");
  const fAdd = "dim-add-" + kind, fRep = "dim-rep-" + kind;
  return `<div class="stack">
    <div class="acc-top">
      <section class="panel"><details class="fold" data-fold="${fAdd}" ${foldOpen(fAdd) ? "open" : ""}><summary><h2 style="display:inline">Add a ${word}</h2></summary>
        <div class="stack" style="margin-top:10px">
        <label>Code, ${isLoc ? 2 : 3} digits<input id="ndc-${kind}" inputmode="numeric" maxlength="${isLoc ? 2 : 3}" placeholder="Leave blank to number automatically"></label>
        <label><span class="lbl">Name${REQ}</span><input id="nd-${kind}" placeholder="${isLoc ? "For example, Austin Café" : "For example, Research"}"></label>
        <div class="row"><button class="btn primary" data-act="adddim" data-kind="${kind}">Add ${word}</button></div>
        </div></details></section>
      <section class="panel"><details class="fold" data-fold="${fRep}" ${foldOpen(fRep) ? "open" : ""}><summary><h2 style="display:inline">Reporting</h2></summary>
        <div class="stack" style="margin-top:10px">
        <p class="hint" style="margin:0">Filter any statement to one ${word}, or compare all ${title.toLowerCase()} side by side.</p>
        <div class="row"><button class="btn" data-act="cmp-go" data-v="${kind}" data-view="profit-and-loss">Compare profit and loss</button><button class="btn" data-act="cmp-go" data-v="${kind}" data-view="balance-sheet">Compare balance sheet</button></div>
        </div></details></section>
    </div>
    <section class="panel">
      <div class="ent-head"><h2>${title}</h2>${downloads ? `<div class="row"><button class="btn" data-act="dims-xlsx" data-kind="${kind}">Download (Excel)</button><button class="btn" data-act="dims-csv" data-kind="${kind}">Download CSV</button></div>` : ""}</div>
      <p class="hint">Every journal line is tagged with a ${word}. Choose Edit on a row to change its code or name; Cancel puts it back as it was. ${isLoc ? "Codes are 2 digits, such as 03" : "Codes are 3 digits, such as 203"}, and no two can share one. To delete one that’s been used, in entries or in a budget, choose Edit and move what uses it to another ${word} first. Revenue and net income are for ${fy.label} to date.</p>
      ${ui.dimMsg && ui.dimMsg.kind === kind ? `<p class="msg ${ui.dimMsg.ok ? "ok" : "bad"}" style="margin:0 0 10px">${esc(ui.dimMsg.text)}</p>` : ""}
      <div class="st-wrap accts-scroll dims-scroll scroll-keep" id="dims-scroll-${kind}" tabindex="0" aria-label="${title}"><table class="accts"><thead><tr><th>Code</th><th>Name</th><th class="amt">Lines</th><th>Last used</th><th class="amt">Revenue, ${fy.label}</th><th class="amt">Net income, ${fy.label}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
  </div>`;
}
function dimRows(kind){
  const list = kind === "loc" ? books.locations : books.departments, {st, fy} = dimStats(kind);
  return [["Code","Name","Lines","Last used",`Revenue ${fy.label} to date`,`Net income ${fy.label} to date`],
    ...[...list].sort(byCodeStr).map(x => { const s = st[x.id] || {lines:0, last:"", rev:0, ni:0}; return [x.code, x.name, s.lines, s.last, s.rev/100, s.ni/100]; })];
}
function calYears(){
  const lo = fiscalYearOf(firstDate() < TODAY ? firstDate() : TODAY), hi = fiscalYearOf(fiscalYearOf(fiscalYearOf(TODAY).nextStart).nextStart);
  const years = []; for (let fy = lo; fy.start <= hi.start; fy = fiscalYearOf(fy.nextStart)) years.push(fy);
  return years;
}
function calRows(){
  const years = calYears();
  const fyRows = [["Fiscal year","Start","End","Days","Weeks"], ...years.map(y => [y.label, y.start, y.end, daysBetween(y.start, y.nextStart), y.weeks.length])];
  const pRows = [["Fiscal year","Period","Name","Start","End","First week","Last week","Days"]];
  const wRows = [["Fiscal year","Week","Start (Sunday)","End (Saturday)","Period","Days"]];
  for (const y of years){
    for (const m of y.months) pRows.push([y.label, m.n, m.label, m.start, m.end, m.w1, m.w2, daysBetween(m.start, m.end) + 1]);
    for (const w of y.weeks){ const m = y.months.find(mm => w.start >= mm.start && w.start <= mm.end); wRows.push([y.label, w.n, w.start, w.end, m ? m.n : "", daysBetween(w.start, w.end) + 1]); }
  }
  return {fyRows, pRows, wRows};
}
// A panel that folds, closed until opened (or open while `force`). Its body is wrapped below the heading.
function foldPanel(key, title, body, force){
  return `<section class="panel"><details class="fold" data-fold="${key}" ${foldOpen(key) || force ? "open" : ""}><summary><h2 style="display:inline">${title}</h2></summary><div style="margin-top:10px">${body}</div></details></section>`;
}
function renderCalendar(){
  const s = ui.calDraft || (ui.calDraft = draftFromCal(books.calendar));
  const changed = JSON.stringify(calFromDraft(s)) !== JSON.stringify(books.calendar);
  const years = calYears(), cur = fiscalYearOf(TODAY), sel = years.find(y => y.start === ui.calYear) || cur, fi = fiscalInfo(TODAY);
  return `<div class="stack">
    <div class="acc-top fold-top">
      ${foldPanel("cal-set", "Fiscal calendar", `<div class="stack setup-form">
        <p class="hint" style="margin:0">Today is in ${esc(fi.fy.label)}, period ${fi.period}, week ${fi.week}.</p>
        ${calendarFields(s)}
        <div class="row"><button class="btn primary" data-act="cal-save" ${changed && !calProblem(s) ? "" : "disabled"}>Save calendar</button>${changed ? `<button class="btn" data-act="cal-reset">Discard changes</button>` : ""}</div>
        <p class="hint" style="margin:0">Changing the calendar re-maps fiscal years, periods and weeks in every report and export. Entries and their dates don’t change.</p>
      </div>`, changed)}
      ${lockPanel()}
      ${foldPanel("cal-years", "Fiscal years", `<div class="stack">
        <p class="hint" style="margin:0">Select a year to see its periods and weeks.</p>
        <table class="ledger fy-table"><thead><tr><th>Year</th><th>Start</th><th>End</th><th class="amt">Weeks</th></tr></thead><tbody>
          ${years.map(y => `<tr class="${y.start === cur.start ? "now" : ""}${y.start === sel.start ? " sel" : ""}"><td><button class="acct" data-act="cal-year" data-v="${y.start}">${y.label}</button>${y.start === cur.start ? ` <span class="pill">Current</span>` : ""}</td><td>${fmtDate(y.start,true)}</td><td>${fmtDate(y.end,true)}</td><td class="amt">${y.weeks.length}</td></tr>`).join("")}
        </tbody></table>
      </div>`)}
    </div>
    <section class="panel">
      <div class="ent-head"><h2>Calendar for ${esc(sel.label)}</h2>
        <div class="row"><label class="inline">Fiscal year <select data-cal="year">${years.map(y => `<option value="${y.start}" ${y.start === sel.start ? "selected" : ""}>${y.label}</option>`).join("")}</select></label>
        ${downloads ? `<button class="btn" data-act="cal-xlsx">Download (Excel)</button><button class="btn" data-act="cal-csv">Download weeks CSV</button>` : ""}</div></div>
      <p class="hint" style="margin:0 0 10px">${fmtDate(sel.start)} to ${fmtDate(sel.end)}, ${daysBetween(sel.start, sel.nextStart)} days in ${sel.weeks.length} weeks. Weeks run Sunday to Saturday${books.calendar.type === "standard" ? "; the first and last weeks can be partial" : ""}. Downloads cover ${years[0].label} to ${years[years.length-1].label}.</p>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Period</th><th>Start</th><th>End</th><th class="amt">Weeks</th><th class="amt">Days</th></tr></thead><tbody>
        ${sel.months.map(m => `<tr class="${TODAY >= m.start && TODAY <= m.end ? "now" : ""}"><td>${esc(m.label)}</td><td>${fmtDate(m.start,true)}</td><td>${fmtDate(m.end,true)}</td><td class="amt">${m.w1}–${m.w2}</td><td class="amt">${daysBetween(m.start, m.end) + 1}</td></tr>`).join("")}
      </tbody></table></div>
      <h3 style="font-size:.95rem;margin:18px 0 8px">Weeks</h3>
      <div class="weeks">${sel.weeks.map(w => `<div class="${TODAY >= w.start && TODAY <= w.end ? "now" : ""}"><strong>Week ${w.n}</strong><span>${fmtDayMonth(w.start)} to ${fmtDayMonth(w.end)}</span></div>`).join("")}</div>
    </section>
  </div>`;
}
function renderSetup(){
  const link = (v, t, d) => `<button class="setting-link" data-act="go" data-view="${v}"><strong>${t}</strong><span class="hint">${d}</span></button>`;
  return `<div class="setup-grid">
    <div class="stack">
      <section class="panel stack"><h2>Company details</h2><label><span class="lbl">Company name${REQ}</span><input data-company value="${esc(books.company)}"></label>
        <label>Date format<select data-datefmt>${DATE_FORMATS.map(f => `<option value="${f}" ${f === dateFmt() ? "selected" : ""}>${f.toLowerCase()}, as in ${f.replace("YYYY", "2026").replace("MM", "11").replace("DD", "30")}</option>`).join("")}</select></label>
        <p class="hint" style="margin:0">Used for every date the app shows and every date you type. Exports keep yyyy-mm-dd so spreadsheets read them correctly.</p>
        <label>Currency<select data-currency>${CURRENCIES.map(([k, n]) => `<option value="${k}" ${k === curCode() ? "selected" : ""}>${k}, ${esc(n)} (${esc(curSymbol(k).trim())})</option>`).join("")}</select></label>
        <p class="hint" style="margin:0">The currency these books are kept in. Invoices, bills, statements and other PDFs show its sign; amounts already entered aren’t converted.</p>
        <label class="inline check"><input type="checkbox" data-cursym ${books.curSym ? "checked" : ""}> Show the ${esc(curSymbol().trim())} sign on Home and in the invoice and bill lists</label></section>
      <section class="panel stack" id="theme-panel"><h2>Appearance</h2>
        <div class="seg-ctl" role="group" aria-label="Theme">${THEMES.map(([k, l]) => `<button class="btn ${themeGet() === k ? "on" : ""}" data-act="theme-set" data-v="${k}" aria-pressed="${themeGet() === k}">${l}</button>`).join("")}</div>
        <p class="hint" style="margin:0">Match this device follows your computer’s or phone’s light or dark setting, and changes when it does. The theme is kept in this browser, for every company.</p>
        ${langPanel()}
      </section>
      ${brandPanel()}
      ${cfPanel()}
      <section class="panel stack">
        <h2>Your data</h2>
        <p class="hint" style="margin:0">${ref ? "Your books are saved to your Claude account and are private to you, even if you share this page." : dbxOn() ? "Your books are saved in this browser and synced to Dropbox." : "Your books are saved in this browser only."}</p>
        <div class="row">
          <button class="btn" data-act="sample" data-confirm>Replace with sample company</button>
          <button class="btn danger" data-act="erase" data-confirm>Erase all entries</button>
        </div>
      </section>
      <section class="panel stack">
        <h2>Backup and restore</h2>
        <p class="hint" style="margin:0">Download a backup file of all your books: accounts, categories, customers and vendors, locations, departments, calendar and every entry. Restoring a backup replaces what’s here now. Supporting documents stay in file storage and are linked from the backup.</p>
        ${backupLine()}
        <div class="row">
          ${downloads ? `<button class="btn" data-act="backup">Download backup</button>` : ""}
          <label class="btn">Restore from backup<input type="file" hidden accept=".json,application/json" data-restore></label>
        </div>
        ${ui.restore && ui.restore.error ? `<p class="msg bad" style="margin:0">${esc(ui.restore.error)}</p>` : ""}
        ${ui.restore && ui.restore.books ? `<div class="restore"><p style="margin:0"><strong>${esc(ui.restore.name)}</strong>${ui.restore.at ? `, saved ${esc(fmtDate(ui.restore.at.slice(0,10)))}` : ""}: ${esc(ui.restore.books.company)}, ${ui.restore.entries.toLocaleString()} entries and ${ui.restore.accounts} accounts.</p>
          <div class="row"><button class="btn danger" data-act="restore-go">Replace my books with this backup</button><button class="btn" data-act="restore-cancel">Cancel</button></div></div>` : ""}
        ${!downloads ? `<p class="hint" style="margin:0">Downloading a backup isn’t available in this view.</p>` : ""}
      </section>
    </div>
    <div class="stack">${dbxPanel()}${companiesPanel()}
    <section class="panel stack">
      <h2>Other settings</h2>
      ${link("accounts", "Accounts", `${books.accounts.length} accounts and ${Object.keys(CATS).length} categories`)}
      ${link("locations", "Locations", `${books.locations.length} ${books.locations.length === 1 ? "location" : "locations"}`)}
      ${link("departments", "Departments", `${books.departments.length} ${books.departments.length === 1 ? "department" : "departments"}`)}
      ${link("calendar", "Calendar", `${books.calendar.type === "retail" ? "Custom fiscal calendar" : "Calendar months"}, ${fiscalInfo(TODAY).fy.label}`)}
      ${link("reclassify", "Reclassify transactions", "Move many lines to another account, location or department at once")}
      ${link("merge", "Merge duplicates", "Combine two customers, vendors, items or accounts into one")}
    </section></div>
  </div>`;
}
async function xlsxSave(filename, sheets){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  let X;
  try { X = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX); }
  catch(e){ setStatus("Couldn’t load the spreadsheet tools", true); return; }
  const wb = X.utils.book_new();
  for (const {name, rows, widths} of sheets){ const ws = X.utils.aoa_to_sheet(rows); if (widths) ws["!cols"] = widths.map(w => ({wch:w})); X.utils.book_append_sheet(wb, ws, name); }
  const out = X.write(wb, {bookType:"xlsx", type:"array"});
  saveFile(filename, new Blob([out], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
}

/* ---------- Deleting a location or department ----------
   One nothing uses is deleted straight away. One in use (journal lines, budgets) is deleted by moving everything that names it
   to another one first (dimMoveDel): every reference in the books (entry lines and intercompany lines, budgets, employees,
   orders, recurring schedules, fixed assets, bank rules, defaults and the rest) is pointed at the one kept, since ids are unique.
   Entries whose locations changed get their intercompany lines rebuilt. Refused for entries in a closed period, and for people
   who can't delete. The last location or department can't go. */
function dimDelExtra(kind, x, lines){
  const list = kind === "loc" ? books.locations : books.departments, word = kind === "loc" ? "location" : "department";
  if (list.length === 1) return `<span class="hint" style="white-space:nowrap">The only ${word} can’t be deleted</span>`;
  if (!lines && !budUsesDim(x.id)) return `<button class="btn mini-btn danger" data-act="deldim" data-kind="${kind}" data-id="${x.id}">Delete</button>`;
  return "";
}
// Under the row being edited, for one in use: where to move what uses it, and Move and delete.
function dimMoveRow(kind, x, lines){
  const list = kind === "loc" ? books.locations : books.departments;
  if (list.length === 1 || (!lines && !budUsesDim(x.id))) return "";
  const to = ((ui.dimMv || {})[x.id]) || "";
  return `<tr class="row-ed"><td colspan="7"><div class="row" style="justify-content:flex-end;gap:8px;flex-wrap:wrap"><span class="hint">To delete ${esc(x.name)}, move its ${lines ? plural(lines, "line", "lines") : "budget lines"} to</span><select data-dimmv="${x.id}" aria-label="Move what uses ${esc(x.name)} to"><option value="">Choose…</option>${[...list].filter(o => o.id !== x.id).sort(byCodeStr).map(o => `<option value="${o.id}" ${o.id === to ? "selected" : ""}>${esc(dimLabel(o))}</option>`).join("")}</select><button class="btn mini-btn danger" data-act="dim-mvdel" data-kind="${kind}" data-id="${x.id}">Move and delete</button></div></td></tr>`;
}
function dimMoveDel(kind, fromId, toId){
  const list = kind === "loc" ? books.locations : books.departments, from = list.find(x => x.id === fromId), to = list.find(x => x.id === toId);
  const fail = text => { ui.dimMsg = {kind, text}; render(); return false; };
  if (!from) return false;
  if (!to || to.id === from.id) return fail(`Choose the ${kind === "loc" ? "location" : "department"} to move ${from.name}’s lines to.`);
  if (typeof rolePerm === "function" && !rolePerm("del")) return fail("Your role can’t delete. Ask the owner to do it.");
  const uses = e => e.lines.some(l => l.loc === fromId || l.dept === fromId || l.icl === fromId);
  const lockedE = books.lockDate ? books.entries.find(e => e.date <= books.lockDate && uses(e)) : null;
  if (lockedE) return fail(`${from.name} is used in ${lockedE.no || "an entry"} on ${fmtDate(lockedE.date)}, in a closed period. Reopen the books to move it, or keep ${from.name}.`);
  const touched = kind === "loc" ? books.entries.filter(uses) : [];
  if (kind === "loc") books.locations = list.filter(x => x !== from); else books.departments = list.filter(x => x !== from);
  // Point every reference at the one kept. Ids are unique random strings, so a value equal to the id is a reference to it.
  const seen = new Set();
  const walk = o => {
    if (!o || typeof o !== "object" || seen.has(o)) return; seen.add(o);
    if (Array.isArray(o)){ for (let i = 0; i < o.length; i++){ if (o[i] === fromId) o[i] = toId; else walk(o[i]); } return; }
    for (const k of Object.keys(o)){
      if (o[k] === fromId) o[k] = toId; else walk(o[k]);
      if (k === fromId && !(toId in o)){ o[toId] = o[k]; delete o[k]; }
    }
  };
  for (const k of Object.keys(books)) if (k !== "audit") walk(books[k]);
  // Locations must balance on their own: rebuild the intercompany lines of entries that used the old location.
  const rec = icAcct("rec"), pay = icAcct("pay");
  for (const e of touched){
    if (!e.lines.some(l => l.icl)) continue;
    const autoIc = e.lines.some(l => l.auto === "ic"), rest = e.lines.filter(l => !l.icl), pairs = icPairs(rest);
    const extra = pairs.length && rec && pay ? icLines(pairs, rec.id, pay.id).map(x => { const y = {...x, ...(autoIc ? {auto:"ic"} : {})}; for (const k of Object.keys(y)) if (y[k] === undefined) delete y[k]; return y; }) : [];
    e.lines = [...rest, ...extra];
  }
  if (ui.loc === fromId) ui.loc = ""; if (ui.dept === fromId) ui.dept = "";
  ui.rowEd = null; if (ui.dimMv) delete ui.dimMv[fromId];
  ui.dimMsg = {kind, ok:true, text:`Moved everything from ${dimLabel(from)} to ${dimLabel(to)} and deleted ${from.name}.`};
  persist(); render(); return true;
}
X.act["dim-mvdel"] = b => { const to = (ui.dimMv || {})[b.dataset.id]; if (!to) return dimMoveDel(b.dataset.kind, b.dataset.id, ""); if (!armed(b)) return; dimMoveDel(b.dataset.kind, b.dataset.id, to); };
X.change.push(t => { if (!t.dataset.dimmv) return false; (ui.dimMv ||= {})[t.dataset.dimmv] = t.value; return true; });
// The Company page: every box folds under its heading, closed until opened (remembered in ui.folds, "set:<heading>"). A box
// opens by itself while it shows a message, a restore waiting to be confirmed or a row being edited.
function setupFolds(main){
  for (const sec of main.querySelectorAll("section.panel")){
    if (sec.classList.contains("dbx-conf") || sec.querySelector(":scope > details.fold")) continue;
    const h = [...sec.children].find(e => e.tagName === "H2"); if (!h) continue;
    const key = "set:" + keyOf(h.textContent);
    const d = document.createElement("details"); d.className = "fold"; d.dataset.fold = key;
    d.open = foldOpen(key) || !!sec.querySelector(".msg:not(:empty), .restore, tr.row-ed");
    const sum = document.createElement("summary"), body = document.createElement("div");
    body.className = "stack"; body.style.marginTop = "10px";
    h.style.display = "inline"; sum.appendChild(h);
    while (sec.firstChild) body.appendChild(sec.firstChild);
    d.append(sum, body); sec.appendChild(d);
  }
}
