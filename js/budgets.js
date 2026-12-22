"use strict";
/* ---------- Budgets: amounts by account and fiscal period, compared with actuals on the P&L ---------- */
// books.budgets: [{id, name, fy (first day of its fiscal year), lines:[{a, loc, dept, m:[12 amounts in cents]}]}]
// Amounts follow each account's natural direction, so income and expenses are both entered as positive numbers.
// Every line has a location and a department (older lines without them still count, and the editor offers to clear them).
// Budgets never touch entries or balances.
const budgets = () => books.budgets || (books.budgets = []);
const budById = id => budgets().find(b => b.id === id);
const budAccounts = () => postable().filter(a => CATS[a.cat].pl);
const BUD_SECS = [["rev","Revenue"],["cogs","Cost of sales"],["opex","Operating expenses"],["oinc","Other income"],["oexp","Other expenses"]];
const budSign = k => k === "rev" || k === "oinc" ? 1 : -1;   // how a section counts toward net income
const budTotal = l => l.m.reduce((t, v) => t + (v || 0), 0);
// A location or department with budget amounts counts as used, so it can't be deleted while those amounts exist.
const budUsesDim = id => (books.budgets || []).some(b => b.lines.some(l => (l.loc === id || l.dept === id) && l.m.some(v => v)));
const budCodeOf = id => { const x = books.locations.find(l => l.id === id) || books.departments.find(d => d.id === id); return x ? x.code : ""; };

// The budget compared on the P&L: the one chosen, else the one for the fiscal year of the To date, else the newest.
function budForReport(){
  const list = budgets(); if (!list.length) return null;
  const fy = fiscalYearOf(ui.to).start, plain = list.filter(b => !b.fc);
  return budById(ui.budId) || plain.find(b => b.fy === fy) || list.find(b => b.fy === fy) || plain[plain.length - 1] || list[list.length - 1];
}
// Budget sums by account in ledger direction (debits positive), for the whole fiscal periods inside from..to,
// keeping only lines that match the location and department filters. Periods cut by the dates are left out and listed.
function budSums(bud, from, to, c = {}){
  if (bud.fc) rfSyncAll();
  const fy = fiscalYearOf(bud.fy), idx = [], split = [];
  fy.months.forEach((m, i) => { if (m.start >= from && m.end <= to) idx.push(i); else if (m.start <= to && m.end >= from) split.push(m); });
  const sums = {};
  for (const l of bud.lines){
    const by = colsBy(), lf = c.loc || (by === "loc" ? "" : ui.loc), df = c.dept || (by === "dept" ? "" : ui.dept);
    if ((lf && l.loc !== lf) || (df && l.dept !== df)) continue;
    const a = acctById(l.a); if (!a || !CATS[a.cat].pl) continue;
    const v = idx.reduce((t, i) => t + (l.m[i] || 0), 0);
    if (v) sums[a.id] = (sums[a.id] || 0) + nat(a, v);
  }
  return {sums, split, count:idx.length, fy};
}
function budNote(bud){
  if (!bud) return "";
  const {split, count, fy} = budSums(bud, ui.from, ui.to), out = [];
  if (!count) out.push(`These dates don’t cover any whole period of ${bud.name} (${fy.label}), so the budget column is empty. Pick dates inside ${fy.label}.`);
  else if (split.length) out.push(`The budget counts whole periods only. ${split.map(m => m.label).join(" and ")} ${split.length === 1 ? "is" : "are"} only partly inside these dates, so ${split.length === 1 ? "its" : "their"} budget isn’t included.`);
  const by = colsBy();
  if (by) out.push(`Each ${by === "dept" ? "department" : "location"} is compared with the budget amounts set for it, and the Total columns add them all up.`);
  if ((ui.loc && by !== "loc") || (ui.dept && by !== "dept")) out.push("With a location or department filter, only budget amounts set for that location or department are counted.");
  out.push(`Variance is favorable when positive: income above budget, or costs below it.${by ? "" : ` Full-year budget is all of ${fy.label}, and Remaining is the full-year budget minus actual results for these dates: income still to earn, or budget still to spend.`}`);
  return out.map(t => `<div class="st-foot"><span class="dot"></span>${esc(t)}</div>`).join("");
}

/* ----- The Budgets page ----- */
function budYears(){
  const first = fiscalYearOf(firstDate() < TODAY ? firstDate() : TODAY), last = fiscalYearOf(fiscalYearOf(fiscalYearOf(TODAY).nextStart).nextStart), out = [];
  for (let y = first; y.start <= last.start; y = fiscalYearOf(y.nextStart)) out.push(y);
  return out.reverse();
}
function budSummary(bud, loc, dept){
  const t = {}; for (const [k] of BUD_SECS) t[k] = 0;
  for (const l of bud.lines){
    if (loc !== undefined && (l.loc !== loc || l.dept !== dept)) continue;
    const a = acctById(l.a); if (a && CATS[a.cat].pl) t[CATS[a.cat].pl] += budTotal(l);
  }
  return {...t, ni:BUD_SECS.reduce((x, [k]) => x + budSign(k) * t[k], 0)};
}
function renderBudgets(){
  const ed = ui.budEdit && budById(ui.budEdit.id);
  if (ed) return renderBudEditor(ed);
  ui.budEdit = null;
  const list = budgets().filter(b => !b.fc), years = budYears();
  const rows = list.map(b => { const s = budSummary(b), fy = fiscalYearOf(b.fy); return `<tr>
      <td><button class="linkish" data-act="bud-edit" data-id="${b.id}">${esc(b.name)}</button></td><td>${esc(fy.label)}</td>
      <td class="amt">${money(s.rev + s.oinc)}</td><td class="amt">${money(s.cogs + s.opex + s.oexp)}</td><td class="amt">${money(s.ni)}</td>
      <td class="l" style="white-space:nowrap"><button class="btn mini-btn" data-act="bud-edit" data-id="${b.id}">Edit</button>
        ${downloads ? `<button class="btn mini-btn" data-act="bud-xlsx" data-id="${b.id}">Excel</button><button class="btn mini-btn" data-act="bud-csv" data-id="${b.id}">CSV</button>` : ""}
        <button class="btn mini-btn danger" data-act="bud-del" data-id="${b.id}">Delete</button></td></tr>`; }).join("");
  const n = ui.budNew || (ui.budNew = {name:"", fy:fiscalYearOf(TODAY).start, start:"blank", src:fiscalYearOf(addDays(fiscalYearOf(TODAY).start, -1)).start, pct:"0", split:false});
  // The year to copy from must be one the list offers: the latest before the new budget's year, else the earliest.
  if (!years.some(y => y.start === n.src)) n.src = (years.find(y => y.start < n.fy) || years[years.length - 1]).start;
  const yOpt = (sel, all) => (all || years).map(y => `<option value="${y.start}" ${sel === y.start ? "selected" : ""}>${esc(y.label)}</option>`).join("");
  const up = ui.budUp && ui.budUp.target === "new" ? ui.budUp : null;
  return `<div class="acc-grid">
    <section class="panel">
      <div class="ent-head"><h2>Budgets</h2></div>
      <p class="hint">A budget sets an amount for each income and expense account in each fiscal period. To compare it with what actually happened, open the Profit &amp; loss and choose Compare, Budget.</p>
      ${ui.budMsg ? `<p class="msg ${ui.budMsg.bad ? "bad" : "ok"}" style="margin:0 0 10px">${esc(ui.budMsg.text)}</p>` : ""}
      ${list.length ? `<div class="st-wrap"><table class="accts"><thead><tr><th>Name</th><th>Fiscal year</th><th class="amt">Income</th><th class="amt">Costs</th><th class="amt">Net income</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="hint">No budgets yet. Create one on the right.</p>`}
    </section>
    <div class="stack">
      <section class="panel stack">
        <h2>New budget</h2>
        <label>Name<input data-bn="name" value="${esc(n.name)}" placeholder="For example, ${esc(fiscalYearOf(n.fy).label)} plan"></label>
        <label><span class="lbl">Fiscal year${REQ}</span><select data-bn="fy">${yOpt(n.fy)}</select></label>
        <label>Start from<select data-bn="start">
          <option value="blank" ${n.start === "blank" ? "selected" : ""}>Nothing: type the amounts in</option>
          <option value="actuals" ${n.start === "actuals" ? "selected" : ""}>Actual results from another year</option>
          <option value="upload" ${n.start === "upload" ? "selected" : ""}>A spreadsheet (CSV or Excel)</option></select></label>
        ${n.start === "actuals" ? `<label>Copy actual results from<select data-bn="src">${yOpt(n.src)}</select></label>
          <label>Adjust every amount by, in percent<input data-bn="pct" value="${esc(n.pct)}" inputmode="decimal"></label>
          <p class="hint" style="margin:0">For example, 5 for 5% more or -10 for 10% less. Each period copies the same period of that year, by location and department.</p>` : ""}
        ${n.start === "upload" ? `${downloads ? `<div class="row"><button class="btn" data-act="bud-tpl" data-kind="xlsx">Download template (Excel)</button><button class="btn" data-act="bud-tpl" data-kind="csv">Download template (CSV)</button></div>` : ""}
          <p class="hint" style="margin:0">The template has a row for each income and expense account at each location and department, with one column per fiscal period of the year chosen above. Fill in the amounts you need; rows left blank are skipped. Every row needs a location code and a department code. A row with only a Total is spread evenly over the year, and rows for the same account, location and department are added together.</p>
          <label class="btn">Choose a file<input type="file" hidden accept=".csv,.xlsx,.xls,text/csv" data-budfile="new"></label>
          ${budUpPreview(up)}` : ""}
        <div class="row"><button class="btn primary" data-act="bud-create" ${n.start === "upload" && !budUpOk(up) ? "disabled" : ""}>Create budget</button></div>
      </section>
    </div>
  </div>`;
}
// An upload goes through only when every row is right: any problem blocks it, and nothing is saved until the file is fixed.
const budUpOk = up => !!up && !up.error && !up.probs.length && up.lines.length > 0;
function budUpPreview(up){
  if (!up) return "";
  if (up.error) return `<p class="msg bad" style="margin:0">${esc(up.error)} Nothing was uploaded.</p>`;
  if (up.probs.length) return `<div class="stack" style="gap:6px"><p class="msg bad" style="margin:0"><strong>${esc(up.file)}</strong> can’t be uploaded: ${up.probs.length} ${up.probs.length === 1 ? "row has a problem" : "rows have problems"}. Fix ${up.probs.length === 1 ? "it" : "them"} in the file and choose it again. Nothing was uploaded.</p>
      <ul class="hint" style="margin:0;padding-left:18px">${up.probs.slice(0, 12).map(p => `<li>${esc(p)}</li>`).join("")}${up.probs.length > 12 ? `<li>and ${up.probs.length - 12} more</li>` : ""}</ul></div>`;
  if (!up.lines.length) return `<p class="msg bad" style="margin:0"><strong>${esc(up.file)}</strong> has no amounts. Fill in the amounts and choose it again. Nothing was uploaded.</p>`;
  const s = budSummary({lines:up.lines});
  return `<p style="margin:0"><strong>${esc(up.file)}</strong>: ${up.lines.length} ${up.lines.length === 1 ? "row" : "rows"} ready. Income ${money(s.rev + s.oinc, false)}, costs ${money(s.cogs + s.opex + s.oexp, false)}, net income ${money(s.ni, false)}.</p>`;
}
// The editor: one grid per location and department pair. Every amount belongs to a location and a department.
// Amounts without both (saved before that rule) still count in the totals; the editor points them out and can clear them.
const budUnassigned = bud => bud.lines.filter(l => (!l.loc || !l.dept) && l.m.some(v => v));
function budUnassignedWarning(bud){
  const un = budUnassigned(bud); if (!un.length) return "";
  const accts = [...new Set(un.map(l => l.a))].map(acctById).filter(Boolean), list = accts.slice(0, 6).map(acctLabel).join(", ");
  return `This budget has amounts that aren’t assigned to both a location and a department, for ${list}${accts.length > 6 ? ` and ${accts.length - 6} more` : ""}. Budgets are set by location and department, so these can’t be edited, but they still count in the totals. Download the budget, add a location and department code to those rows and replace from the spreadsheet, or clear them.`;
}
// The first location and department pair to open: one with amounts, else the first of each.
function budStartSlice(bud){
  const l = bud.lines.find(x => x.loc && x.dept && locById(x.loc) && deptById(x.dept));
  if (l) return {loc:l.loc, dept:l.dept};
  return {loc:([...books.locations].sort(byCodeStr)[0] || {}).id || "", dept:([...books.departments].sort(byCodeStr)[0] || {}).id || ""};
}
// combined (Location "All, combined") shows every line added together, read-only.
const budIn = (E, l) => E.loc === "*" || (l.loc === E.loc && l.dept === E.dept);
function renderBudEditor(bud){
  const E = ui.budEdit, fy = fiscalYearOf(bud.fy), accts = budAccounts(), combined = E.loc === "*";
  // A forecast: periods that have ended hold the actual results and can't be typed in; Total is the full year, and Rest of year spreads.
  const fc = !!bud.fc, k = fc ? (bud.frozen ? 12 : rfEnded(fy)) : 0, rest = fc && !bud.frozen && !combined && k < 12, ncol = 14 + (rest ? 1 : 0);
  const sumOf = id => { const m = Array(12).fill(0); let any = false; for (const l of bud.lines) if (l.a === id && budIn(E, l)){ any = true; l.m.forEach((v, i) => { m[i] += v || 0; }); } return any ? m : null; };
  const head = fy.months.map((m, i) => `<th class="amt">${esc(m.label.replace(/^(\w{3})\w* (\d{4})$/, "$1 $2"))}${fc && !bud.frozen && i < k ? `<span class="rf-tag">Actual</span>` : ""}</th>`).join("");
  const ro = i => combined || (fc && (i === "t" || (i !== "r" && i < k)));
  const cell = (id, i, v) => ro(i) ? `<td class="amt${fc && i !== "t" && !bud.frozen && i < k ? " rf-act" : ""}"${fc && i === "t" && !combined ? ` data-rt="${id}"` : ""}>${money(v || 0)}</td>`
    : `<td><input class="bud-in" data-bc="${id}" data-i="${i}" value="${v ? NF.format(v/100) : ""}" inputmode="decimal" aria-label="${esc(acctLabel(acctById(id)))}, ${i === "t" ? "total" : i === "r" ? "rest of year" : esc(fy.months[i].label)}"></td>`;
  const mixed = new Set(budUnassigned(bud).map(l => l.a));
  let body = "";
  for (const [sk, label] of BUD_SECS){
    const list = accts.filter(a => CATS[a.cat].pl === sk); if (!list.length) continue;
    body += `<tr class="bud-sec"><td colspan="${ncol}">${esc(label)}</td></tr>`;
    body += list.map(a => { const m = sumOf(a.id) || []; return `<tr${mixed.has(a.id) ? ` class="bud-mixed" title="This account has amounts without a location and department"` : ""}><td class="bud-acct">${esc(acctLabel(a))}${mixed.has(a.id) ? ` <span class="bud-flag" aria-label="Has amounts without a location and department">!</span>` : ""}</td>${fy.months.map((_, i) => cell(a.id, i, m[i])).join("")}${cell(a.id, "t", m.reduce((x, y) => x + y, 0))}${rest ? cell(a.id, "r", m.slice(k).reduce((x, y) => x + (y || 0), 0)) : ""}</tr>`; }).join("");
    body += `<tr class="bud-tot"><td>Total ${esc(label.toLowerCase())}</td>${fy.months.map((_, i) => `<td class="amt" data-bt="${sk}:${i}"></td>`).join("")}<td class="amt" data-bt="${sk}:t"></td>${rest ? `<td class="amt" data-bt="${sk}:r"></td>` : ""}</tr>`;
  }
  body += `<tr class="bud-ni"><td>Net income</td>${fy.months.map((_, i) => `<td class="amt" data-bt="ni:${i}"></td>`).join("")}<td class="amt" data-bt="ni:t"></td>${rest ? `<td class="amt" data-bt="ni:r"></td>` : ""}</tr>`;
  const slices = [...new Set(bud.lines.filter(l => l.loc && l.dept && l.m.some(v => v) && (combined || !(l.loc === E.loc && l.dept === E.dept))).map(l => l.loc + "|" + l.dept))]
    .sort((x, y) => (x === "|" ? -1 : y === "|" ? 1 : x.localeCompare(y)));
  const sliceName = (loc, dept) => [loc ? dimLabel(locById(loc)) : "", dept ? dimLabel(deptById(dept)) : ""].filter(Boolean).join(", ") || "No location or department";
  const dimOpt = (list, sel) => [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${sel === x.id ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const up = ui.budUp && ui.budUp.target === bud.id ? ui.budUp : null;
  return `<section class="panel stack">
    <div class="ent-head"><h2>${esc(bud.name.includes(fy.label) ? bud.name : `${bud.name}, ${fy.label}`)}</h2><div class="row"><button class="btn" data-act="bud-back">Back to ${fc ? "forecasts" : "budgets"}</button>
      ${downloads ? `<button class="btn" data-act="bud-xlsx" data-id="${bud.id}">Download (Excel)</button><button class="btn" data-act="bud-csv" data-id="${bud.id}">Download CSV</button>` : ""}</div></div>
    <div class="period" style="margin:0;max-width:none">
      <label>Name<input data-be="name" value="${esc(bud.name)}"></label>
      <label>Location<select data-be="loc"><option value="*" ${combined ? "selected" : ""}>All, combined (read-only)</option>${dimOpt(books.locations, combined ? "-" : E.loc)}</select></label>
      ${combined ? "" : `<label>Department<select data-be="dept">${dimOpt(books.departments, E.dept)}</select></label>`}
      ${bud.frozen ? "" : `<label class="btn" style="align-self:end">Replace from a spreadsheet<input type="file" hidden accept=".csv,.xlsx,.xls,text/csv" data-budfile="${bud.id}"></label>`}
    </div>
    ${up ? `<div class="restore stack" style="gap:8px">${budUpPreview(up)}${budUpOk(up) ? `<div class="row"><button class="btn danger" data-act="bud-replace" data-id="${bud.id}">Replace all amounts in this budget</button><button class="btn" data-act="bud-up-cancel">Cancel</button></div>` : `<div class="row"><button class="btn" data-act="bud-up-cancel">Cancel</button></div>`}</div>` : ""}
    ${budUnassignedWarning(bud) ? `<div class="stack" style="gap:6px"><p class="msg bad" style="margin:0">${esc(budUnassignedWarning(bud))}</p><div class="row"><button class="btn danger" data-act="bud-clear" data-id="${bud.id}">Clear the unassigned amounts</button></div></div>` : ""}
    <p class="hint" style="margin:0">${fc ? (bud.frozen ? `This copy was kept on ${esc(fmtDate(bud.frozen))} and doesn’t change. Compare it with the actual results on the Profit &amp; loss (Compare, Budget). ` : k >= 12 ? "Every period of this year has ended, so it shows the actual results. " : `${k ? `The periods marked Actual have ended and show the actual results; they change by themselves as entries are made. ` : ""}Total is the full year${k ? ": actual so far plus the forecast for the rest" : ""}. ${combined ? "" : "Type in a period still to come, or an amount under Rest of year to spread it evenly over them. "}`) : ""}${fc && !combined ? `You’re looking at <strong>${esc(sliceName(E.loc, E.dept))}</strong>.` : combined ? `This is every amount in the budget added together, across all locations and departments, as the Profit &amp; loss counts them with no filter. It can’t be edited here: choose a location to change amounts.`
      : fc ? "" : `You’re editing the amounts for <strong>${esc(sliceName(E.loc, E.dept))}</strong>. Every budget amount belongs to a location and a department. Enter income and expenses as positive numbers. Type in a period, or type a total in the Total column to spread it evenly over the year. Changes save as you go.`}
      ${slices.length ? ` ${combined ? "Amounts are set for" : "This budget also has amounts for"}: ${slices.map(s => { const [l, d] = s.split("|"); return `<button class="linkish" data-act="bud-slice" data-loc="${l}" data-dept="${d}">${esc(sliceName(l, d))}</button>`; }).join(", ")}.` : ""}
      ${combined ? "" : ` <button class="linkish" data-act="bud-slice" data-loc="*" data-dept="">See all of it combined</button>.`}</p>
    <div class="st-wrap"><table class="bud-grid"><thead><tr><th>Account</th>${head}<th class="amt">${fc ? "Full year" : "Total"}</th>${rest ? `<th class="amt">Rest of year</th>` : ""}</tr></thead><tbody>${body}</tbody></table></div>
  </section>`;
}
// Recomputes the total rows of the open editor from the budget, without redrawing the inputs.
function budRefresh(){
  const E = ui.budEdit, bud = E && budById(E.id); if (!bud) return;
  const t = {ni:Array(14).fill(0)}, fyk = bud.fc && !bud.frozen ? rfEnded(fiscalYearOf(bud.fy)) : 12;
  for (const [k] of BUD_SECS) t[k] = Array(14).fill(0);
  for (const l of bud.lines){
    if (!budIn(E, l)) continue;
    const a = acctById(l.a), k = a && CATS[a.cat].pl; if (!k) continue;
    for (let i = 0; i < 12; i++){ const v = l.m[i] || 0; t[k][i] += v; t[k][12] += v; t.ni[i] += budSign(k) * v; t.ni[12] += budSign(k) * v; if (i >= fyk){ t[k][13] += v; t.ni[13] += budSign(k) * v; } }
  }
  for (const el of document.querySelectorAll("[data-bt]")){ const [k, i] = el.dataset.bt.split(":"); el.innerHTML = money(t[k][i === "t" ? 12 : i === "r" ? 13 : +i], false); }
}
// "1,234.50", "-80" or "(80)" → cents; blank → 0; anything else → NaN.
function budParse(s){
  s = String(s ?? "").replace(/[,$\s]/g, ""); if (!s) return 0;
  const neg = /^\(.*\)$/.test(s); if (neg) s = s.slice(1, -1);
  const n = Number(s); return isFinite(n) ? Math.round(n * 100) * (neg ? -1 : 1) : NaN;
}
// Spreads a total over 12 periods in whole cents; the leftover cents go to the first periods.
function budSpread(total){
  const sign = total < 0 ? -1 : 1, abs = Math.abs(total), base = Math.floor(abs / 12), rest = abs - base * 12;
  return Array.from({length:12}, (_, i) => sign * (base + (i < rest ? 1 : 0)));
}
function budSetCell(inp){
  const E = ui.budEdit, bud = E && budById(E.id); if (!bud || !E.loc || !E.dept || E.loc === "*") return;
  const fk = bud.fc ? (bud.frozen ? 12 : rfEnded(fiscalYearOf(bud.fy))) : 0, ix = inp.dataset.i;
  if (bud.fc && (ix === "t" || (ix !== "r" && +ix < fk) || (ix === "r" && fk >= 12))) return;
  const v = budParse(inp.value);
  if (isNaN(v)){ inp.classList.add("bad"); setStatus("Type a number, such as 1250 or 1,250.00", true); return; }
  inp.classList.remove("bad");
  let l = bud.lines.find(x => x.a === inp.dataset.bc && x.loc === E.loc && x.dept === E.dept);
  if (!l){ l = {a:inp.dataset.bc, loc:E.loc, dept:E.dept, m:Array(12).fill(0)}; bud.lines.push(l); }
  if (ix === "r"){ const sp = rfSpread(v, 12 - fk); for (let i = fk; i < 12; i++) l.m[i] = sp[i - fk]; }
  else if (ix === "t") l.m = budSpread(v); else l.m[+ix] = v;
  if (!budTotal(l) && l.m.every(x => !x)) bud.lines.splice(bud.lines.indexOf(l), 1);
  const row = inp.closest("tr");
  row.querySelectorAll("input.bud-in").forEach(x => { if (x === inp && x.dataset.i !== "t") return; const val = x.dataset.i === "t" ? budTotal(l) : x.dataset.i === "r" ? l.m.slice(fk).reduce((s, y) => s + (y || 0), 0) : l.m[+x.dataset.i]; x.value = val ? (val/100).toFixed(2) : ""; x.classList.remove("bad"); });
  if (ix !== "t" && ix !== "r") inp.value = v ? (v/100).toFixed(2) : "";
  const rt = row.querySelector("[data-rt]"); if (rt) rt.innerHTML = money(budTotal(l));
  persist(); budRefresh();
}
function budCreate(){
  const n = ui.budNew, fy = fiscalYearOf(n.fy), list = budgets();
  if (n.start === "upload" && !budUpOk(ui.budUp)) return;
  const name = n.name.trim() || `${fy.label} plan`;
  if (list.some(b => !b.fc && b.name.trim().toLowerCase() === name.toLowerCase() && b.fy === fy.start)){ ui.budMsg = {bad:true, text:`There’s already a budget called ${name} for ${fy.label}. Give this one a different name.`}; render(); return; }
  let lines = [];
  if (n.start === "actuals"){
    const pctText = String(n.pct).replace(/[%\s]/g, ""), pct = pctText === "" ? 0 : Number(pctText);
    if (!isFinite(pct)){ ui.budMsg = {bad:true, text:`“${n.pct}” isn’t a percentage. Type a number such as 5 or -10, or 0 to copy the amounts as they are.`}; render(); return; }
    const src = fiscalYearOf(n.src), f = 1 + pct / 100, by = new Map();
    for (const e of books.entries){
      if (e.date < src.start || e.date > src.end) continue;
      const i = src.months.findIndex(m => e.date >= m.start && e.date <= m.end); if (i < 0) continue;
      for (const l of e.lines){
        const a = acctById(l.a); if (!a || !CATS[a.cat].pl) continue;
        if (!l.loc || !l.dept) continue;
        const key = `${a.id}|${l.loc}|${l.dept}`;
        if (!by.has(key)) by.set(key, {a:a.id, loc:l.loc, dept:l.dept, m:Array(12).fill(0)});
        by.get(key).m[i] += nat(a, (l.d || 0) - (l.c || 0));
      }
    }
    lines = [...by.values()].map(l => ({...l, m:l.m.map(v => Math.round(v * f))})).filter(l => l.m.some(v => v));
    if (!lines.length){ ui.budMsg = {bad:true, text:`There are no income or expense results in ${src.label} to copy. Choose a year with entries, or start from nothing.`}; render(); return; }
  } else if (n.start === "upload"){
    if (!budUpOk(ui.budUp)) return;
    lines = ui.budUp.lines;
  }
  const bud = {id:"b" + uid(), name, fy:fy.start, lines};
  list.push(bud);
  ui.budNew = null; ui.budUp = null; ui.budMsg = null;
  ui.budEdit = {id:bud.id, ...budStartSlice(bud)};
  persist(); render();
}
// Reads an uploaded budget: Account code, optional Account name, Location and Department codes, 12 period columns and an optional Total.
function budFromRows(rows, fy){
  const probs = [], hdr = (rows[0] || []).map(h => String(h).trim().toLowerCase());
  const find = re => hdr.findIndex(h => re.test(h));
  const cName = find(/name/), cCode = hdr.findIndex((h, i) => i !== cName && /code|account/.test(h) && !/location|department/.test(h));
  const cLoc = find(/location/), cDept = find(/department/), cTot = find(/^total$/);
  if (cCode < 0) return {error:"The first row needs an Account code column. Start from the template to get the columns right."};
  if (cLoc < 0 || cDept < 0) return {error:"The first row needs Location and Department columns, because every budget amount belongs to a location and a department. Start from the template to get the columns right."};
  const fixed = new Set([cName, cCode, cLoc, cDept, cTot]), per = hdr.map((h, i) => i).filter(i => !fixed.has(i) && hdr[i]);
  if (per.length && per.length !== 12) return {error:`The file has ${per.length} period columns, and a budget needs 12, one for each fiscal period of ${fy.label}. Start from the template to get the columns right.`};
  if (!per.length && cTot < 0) return {error:"The file needs 12 period columns or a Total column. Start from the template to get the columns right."};
  const byCode = new Map(books.accounts.map(a => [a.code, a])), dim = list => new Map(list.map(x => [x.code, x.id]));
  const locs = dim(books.locations), depts = dim(books.departments), by = new Map();
  rows.slice(1).forEach((r, k) => {
    const row = k + 2, code = String(r[cCode] ?? "").trim(); if (!code && !r.some(c => String(c).trim())) return;
    if (![...per, cTot].some(i => i >= 0 && String(r[i] ?? "").trim())) return;   // no amounts: an unfilled template row
    const a = byCode.get(code);
    if (!a) return probs.push(`Row ${row}: there’s no account with code ${code || "(blank)"}`);
    if (a.header) return probs.push(`Row ${row}: ${code} is a header account. Budget its accounts instead`);
    if (!CATS[a.cat].pl) return probs.push(`Row ${row}: ${code} ${a.name} is a balance sheet account. Budgets are for income and expense accounts`);
    const lc = cLoc >= 0 ? String(r[cLoc] ?? "").trim() : "", dc = cDept >= 0 ? String(r[cDept] ?? "").trim() : "";
    if (!lc || !dc) return probs.push(`Row ${row}: add a location code and a department code. Every budget amount belongs to a location and a department`);
    if (lc && !locs.has(lc)) return probs.push(`Row ${row}: there’s no location with code ${lc}`);
    if (dc && !depts.has(dc)) return probs.push(`Row ${row}: there’s no department with code ${dc}`);
    let m = per.map(i => budParse(r[i]));
    const bad = m.findIndex(v => isNaN(v));
    if (bad >= 0) return probs.push(`Row ${row}: “${r[per[bad]]}” under ${rows[0][per[bad]]} isn’t a number`);
    if (!m.some(v => v) && cTot >= 0){ const t = budParse(r[cTot]); if (isNaN(t)) return probs.push(`Row ${row}: the Total “${r[cTot]}” isn’t a number`); m = budSpread(t); }
    if (!m.length) m = Array(12).fill(0);
    const key = `${a.id}|${locs.get(lc) || ""}|${depts.get(dc) || ""}`;
    if (by.has(key)){ const l = by.get(key); l.m = l.m.map((v, i) => v + m[i]); }
    else by.set(key, {a:a.id, loc:locs.get(lc) || "", dept:depts.get(dc) || "", m});
  });
  return {lines:[...by.values()].filter(l => l.m.some(v => v)), probs};
}
// Where an upload was going, if it is still there: the New budget form, or a budget in the same company.
const budUpTarget = (target, co) => co !== coId ? null : target === "new" ? ui.budNew : budById(target);
function budUpLost(file, co){
  showNotice("An error occurred with your upload", co !== coId
    ? `${file} wasn’t added because you switched to another company while it was being read. Nothing was changed. Go back to that company, open the budget and upload the file again.`
    : `${file} wasn’t added because the budget it was going into was deleted or closed while the file was being read. Nothing was changed. Open the budget you want, or start a new one, and upload the file again.`);
}
async function budReadFile(file, target){
  const co = coId, dest = budUpTarget(target, co);
  if (!dest){ budUpLost(file.name, co); return; }
  const fy = fiscalYearOf(dest.fy);
  let rows;
  try {
    if (/\.xlsx?$/i.test(file.name)){
      const X = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX);
      const wb = X.read(await file.arrayBuffer(), {type:"array"});
      rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header:1, raw:false, defval:""});
    } else rows = parseDelimited(await file.text());
  } catch(e){ if (!budUpTarget(target, co)){ budUpLost(file.name, co); return; } ui.budUp = {target, file:file.name, error:"Couldn’t read that file. Save it as a CSV and try again."}; render(); return; }
  if (!budUpTarget(target, co)){ budUpLost(file.name, co); return; }
  const r = budFromRows(rows.filter(x => x.some(c => String(c).trim())), fy);
  ui.budUp = {target, file:file.name, lines:r.lines || [], probs:r.probs || [], error:r.error || ""};
  render();
}
// Rows for a budget download or template: the same layout the upload reads.
function budRows(bud, fy){
  const head = ["Account code", "Account name", "Location", "Department", ...fy.months.map(m => m.label), "Total"];
  const out = [head], has = new Set();
  const lines = bud ? [...bud.lines] : [];
  const order = new Map(budAccounts().map((a, i) => [a.id, i]));
  lines.sort((x, y) => (order.get(x.a) ?? 1e9) - (order.get(y.a) ?? 1e9) || budCodeOf(x.loc).localeCompare(budCodeOf(y.loc)) || budCodeOf(x.dept).localeCompare(budCodeOf(y.dept)));
  for (const l of lines){ const a = acctById(l.a); if (!a) continue; has.add(a.id); out.push([a.code, a.name, budCodeOf(l.loc), budCodeOf(l.dept), ...l.m.map(v => v / 100), budTotal(l) / 100]); }
  // The template has a row for every account at every location and department pair.
  if (!bud) for (const L of [...books.locations].sort(byCodeStr)) for (const D of [...books.departments].sort(byCodeStr)) for (const a of budAccounts()) out.push([a.code, a.name, L.code, D.code, ...Array(12).fill(""), ""]);
  return out;
}
async function budDownload(bud, kind, fy){
  const rows = budRows(bud, fy), base = bud ? `budget-${bud.name.replace(/[^\w.-]+/g, "-").toLowerCase()}-${fy.label}` : `budget-template-${fy.label}`;
  if (kind === "csv"){ saveFile(`${base}.csv`, csvBlob(rows.map(r => r.map(v => typeof v === "number" ? v.toFixed(2) : v)))); return; }
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  let X;
  try { X = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX); }
  catch(e){ setStatus("Couldn’t load the spreadsheet tools. Check your internet connection and try again.", true); return; }
  const ws = X.utils.aoa_to_sheet(rows);
  for (const k of Object.keys(ws)) if (ws[k] && ws[k].t === "n") ws[k].z = "#,##0.00";
  ws["!cols"] = [{wch:13}, {wch:30}, {wch:10}, {wch:12}, ...fy.months.map(() => ({wch:14})), {wch:14}];
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "Budget");
  saveFile(`${base}.xlsx`, new Blob([X.write(wb, {bookType:"xlsx", type:"array"})], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
}
// The sample company's budget: its full-year plan by location and department, a little above or below what then happened.
function sampleBudget(b, allEntries){
  return withCal(b.calendar, () => {
    const fy = fiscalYearOf(TODAY), cats = new Map(b.accounts.map(a => [a.id, a])), by = new Map();
    for (const e of allEntries){
      if (e.date < fy.start || e.date > fy.end) continue;
      const i = fy.months.findIndex(m => e.date >= m.start && e.date <= m.end);
      for (const l of e.lines){
        const a = cats.get(l.a); if (!a || !CATS[a.cat] || !CATS[a.cat].pl) continue;
        if (!l.loc || !l.dept) continue;
        const k = a.id + "|" + l.loc + "|" + l.dept;
        if (!by.has(k)) by.set(k, {a:a.id, loc:l.loc, dept:l.dept, m:Array(12).fill(0)});
        by.get(k).m[i] += debitNormal(a.cat) ? (l.d || 0) - (l.c || 0) : (l.c || 0) - (l.d || 0);
      }
    }
    const lines = [...by.values()].map(l => { const f = 1 + ((+cats.get(l.a).code.slice(1, 4) % 7) - 3) * 0.02;
      return {...l, m:l.m.map(v => Math.round(v * f / 1000) * 1000)}; }).filter(l => l.m.some(v => v));
    return [{id:"bsample", name:`${fy.label} plan`, fy:fy.start, lines}];
  });
}
