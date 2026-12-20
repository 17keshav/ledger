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
      <td>${on ? `<input class="terms" data-dimcode="${kind}" data-id="${x.id}" value="${esc(x.code)}" inputmode="numeric" maxlength="3" aria-label="Code of ${esc(x.name)}">` : esc(x.code)}</td>
      <td>${on ? `<input class="nm" data-dim="${kind}" data-id="${x.id}" value="${esc(x.name)}" aria-label="Name of ${esc(x.name)}">` : esc(x.name)}</td>
      <td class="amt">${s.lines.toLocaleString()}</td><td>${s.last ? fmtDate(s.last, true) : "–"}</td>
      <td class="amt">${money(s.rev)}</td><td class="amt">${money(s.ni)}</td>
      ${rowEdCell(kind, x.id, x.name, [s.lines || list.length === 1 || budUsesDim(x.id) ? "" : rmItem("deldim", x.id, "Delete", `data-kind="${kind}"`, "danger")])}</tr>`; }).join("");
  return `<div class="acc-grid">
    <section class="panel">
      <div class="ent-head"><h2>${title}</h2>${downloads ? `<div class="row"><button class="btn" data-act="dims-xlsx" data-kind="${kind}">Download (Excel)</button><button class="btn" data-act="dims-csv" data-kind="${kind}">Download CSV</button></div>` : ""}</div>
      <p class="hint">Every journal line is tagged with a ${word}. Choose Edit on a row to change its code or name; Cancel puts it back as it was. Codes are 3 digits, and no two locations or departments can share one. ${title} that have been used, in entries or in a budget, can’t be deleted. Revenue and net income are for ${fy.label} to date.</p>
      ${ui.dimMsg && ui.dimMsg.kind === kind ? `<p class="msg bad" style="margin:0 0 10px">${esc(ui.dimMsg.text)}</p>` : ""}
      <div class="st-wrap"><table class="accts"><thead><tr><th>Code</th><th>Name</th><th class="amt">Lines</th><th>Last used</th><th class="amt">Revenue, ${fy.label}</th><th class="amt">Net income, ${fy.label}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    </section>
    <div class="stack">
      <section class="panel stack">
        <h2>Add a ${word}</h2>
        <label>Code, 3 digits<input id="ndc-${kind}" inputmode="numeric" maxlength="3" placeholder="Leave blank to number automatically"></label>
        <label><span class="lbl">Name${REQ}</span><input id="nd-${kind}" placeholder="${isLoc ? "For example, Austin Café" : "For example, Research"}"></label>
        <div class="row"><button class="btn primary" data-act="adddim" data-kind="${kind}">Add ${word}</button></div>
      </section>
      <section class="panel stack">
        <h2>Reporting</h2>
        <p class="hint" style="margin:0">Filter any statement to one ${word}, or compare all ${title.toLowerCase()} side by side.</p>
        <div class="row"><button class="btn" data-act="cmp-go" data-v="${kind}" data-view="profit-and-loss">Compare profit and loss</button><button class="btn" data-act="cmp-go" data-v="${kind}" data-view="balance-sheet">Compare balance sheet</button></div>
      </section>
    </div>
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
function renderCalendar(){
  const s = ui.calDraft || (ui.calDraft = draftFromCal(books.calendar));
  const changed = JSON.stringify(calFromDraft(s)) !== JSON.stringify(books.calendar);
  const years = calYears(), cur = fiscalYearOf(TODAY), sel = years.find(y => y.start === ui.calYear) || cur, fi = fiscalInfo(TODAY);
  return `<div class="setup-grid">
    <div class="stack">
      <section class="panel stack setup-form">
        <h2>Fiscal calendar</h2>
        <p class="hint" style="margin:0">Today is in ${esc(fi.fy.label)}, period ${fi.period}, week ${fi.week}.</p>
        ${calendarFields(s)}
        <div class="row"><button class="btn primary" data-act="cal-save" ${changed && !calProblem(s) ? "" : "disabled"}>Save calendar</button>${changed ? `<button class="btn" data-act="cal-reset">Discard changes</button>` : ""}</div>
        <p class="hint" style="margin:0">Changing the calendar re-maps fiscal years, periods and weeks in every report and export. Entries and their dates don’t change.</p>
      </section>
      ${lockPanel()}
      <section class="panel stack">
        <h2>Fiscal years</h2>
        <p class="hint" style="margin:0">Select a year to see its periods and weeks.</p>
        <table class="ledger fy-table"><thead><tr><th>Year</th><th>Start</th><th>End</th><th class="amt">Weeks</th></tr></thead><tbody>
          ${years.map(y => `<tr class="${y.start === cur.start ? "now" : ""}${y.start === sel.start ? " sel" : ""}"><td><button class="acct" data-act="cal-year" data-v="${y.start}">${y.label}</button>${y.start === cur.start ? ` <span class="pill">Current</span>` : ""}</td><td>${fmtDate(y.start,true)}</td><td>${fmtDate(y.end,true)}</td><td class="amt">${y.weeks.length}</td></tr>`).join("")}
        </tbody></table>
      </section>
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
      <section class="panel stack"><h2>Company</h2><label><span class="lbl">Company name${REQ}</span><input data-company value="${esc(books.company)}"></label>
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

