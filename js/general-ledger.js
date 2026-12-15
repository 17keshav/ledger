"use strict";
/* ---------- General ledger ---------- */
const firstDate = () => books.entries.length ? books.entries[0].date : TODAY;
function glState(){ if (!ui.gl) ui.gl = {ids:null, label:"", from:ui.from, to:ui.to, q:"", back:""}; return ui.gl; }
function openDrill(k){
  const sp = ui.drills[+k]; if (!sp) return;
  ui.gl = {ids:sp.ids, label:sp.label, from: sp.from === EARLY ? (firstDate() < sp.to ? firstDate() : sp.to) : sp.from, to:sp.to, q:"", back:ui.view, restore:{loc:ui.loc, dept:ui.dept, cmp:ui.cmp}};
  if (sp.col){ if (ui.cmp === "loc") ui.loc = sp.col.loc; if (ui.cmp === "dept") ui.dept = sp.col.dept; }
  ui.cmp = "";
  go("general-ledger");
}
function glData(g){
  const accts = (g.ids ? g.ids.map(acctById).filter(Boolean) : postable()).sort(byCode), set = new Set(accts.map(a => a.id));
  const fyStart = fiscalYearOf(g.from).start, open = {}, rows = {};
  for (const e of books.entries){
    if (e.date > g.to) break;
    for (const l of e.lines){
      if (!set.has(l.a) || !lineIn(l)) continue;
      if (e.date < g.from){ if (!CATS[acctById(l.a).cat].pl || e.date >= fyStart) open[l.a] = (open[l.a]||0) + l.d - l.c; continue; }
      (rows[l.a] || (rows[l.a] = [])).push({e, l});
    }
  }
  return {accts, open, rows, fyStart};
}
const glMatch = (q, e, l) => !q || e.memo.toLowerCase().includes(q) || keyOf(e.no).includes(q) || (e.inv && keyOf(e.inv.no).includes(q)) || (e.pay && keyOf(e.pay.no).includes(q)) || keyOf(l.inv).includes(q) || (partyById(l.p) && partyById(l.p).name.toLowerCase().includes(q));
function renderGL(){
  ui.drills = [];
  const g = glState(), d = glData(g), q = g.q.trim().toLowerCase(), LIMIT = 1500;
  let body = "", count = 0, more = 0, TD = 0, TC = 0, n = 0;
  for (const a of d.accts){
    const list = d.rows[a.id] || [], op = d.open[a.id] || 0;
    if (!list.length && !op) continue;
    n++;
    let bal = op, ad = 0, ac = 0, rows = "";
    for (const {e, l} of list){
      bal += l.d - l.c; ad += l.d; ac += l.c;
      if (!glMatch(q, e, l)) continue;
      if (count >= LIMIT){ more++; continue; }
      count++;
      const p = partyById(l.p), lo = locById(l.loc), de = deptById(l.dept);
      rows += `<tr><td>${fmtDate(e.date,true)}</td><td><button class="acct" data-act="edit" data-id="${e.id}" title="Open in the Journal">${esc(e.no)}</button></td>
        <td>${esc(e.memo)}${e.inv ? ` <span class="hint">(${e.inv.kind === "ar" ? "invoice" : "bill"} ${esc(e.inv.no)})</span>` : l.inv ? ` <span class="hint">(pays ${esc(l.inv)})</span>` : ""}${e.att && e.att.length ? ` <span class="hint">(${e.att.length} ${e.att.length === 1 ? "file" : "files"})</span>` : ""}</td>
        <td>${p ? esc(p.name) : l.icl && locById(l.icl) ? `Intercompany, ${esc(dimLabel(locById(l.icl)))}` : ""}</td><td>${esc(dimLabel(lo))}</td><td>${esc(dimLabel(de))}</td>
        <td class="amt">${l.d ? money(l.d) : ""}</td><td class="amt">${l.c ? money(l.c) : ""}</td><td class="amt">${money(nat(a, bal), false)}</td></tr>`;
    }
    TD += ad; TC += ac;
    body += `<tbody><tr class="acc"><td colspan="9">${esc(a.code)} ${esc(a.name)} <span class="hint">${esc(CATS[a.cat].label)}</span></td></tr>
      <tr class="ob"><td colspan="8">Opening balance${CATS[a.cat].pl && g.from > d.fyStart ? `, fiscal year to ${fmtDate(addDays(g.from,-1),true)}` : ""}</td><td class="amt">${money(nat(a, op), false)}</td></tr>
      ${rows}
      <tr class="cb"><td colspan="6">Totals and closing balance</td><td class="amt">${money(ad,false)}</td><td class="amt">${money(ac,false)}</td><td class="amt">${money(nat(a, bal), false)}</td></tr></tbody>`;
  }
  const acctSel = `<select data-g="acct" aria-label="Accounts"><option value="">All accounts</option>
    ${g.ids && g.label ? `<option value="__drill" selected>${esc(g.label)} (${g.ids.length} ${g.ids.length === 1 ? "account" : "accounts"})</option>` : ""}
    ${acctTreeOrder().map(({a, depth}) => `<option value="${a.header ? "h:" : "a:"}${a.id}" ${!g.label && g.ids && g.ids.length === 1 && g.ids[0] === a.id ? "selected" : ""}>${depth ? "\u00a0\u00a0\u00a0" : ""}${esc(a.code)} ${esc(a.name)}${a.header ? " (all sub-accounts)" : ""}</option>`).join("")}</select>`;
  const pre = PRESETS;
  return `<div class="gl-wrap">
    <div class="panel">
      <div class="ent-head"><h2>General ledger</h2>
        <div class="row">${g.back ? `<button class="btn" data-act="gl-back">Back to ${esc(VIEWS[g.back] || "report")}</button>` : ""}
        ${downloads ? `<button class="btn" data-act="gl-csv">Export CSV</button>` : ""}</div></div>
      ${g.label ? `<p class="hint" style="margin:0 0 10px">Showing the activity behind <strong>${esc(g.label)}</strong>, ${fmtDate(g.from)} to ${fmtDate(g.to)}.</p>` : ""}
      <div class="period" style="margin:0;max-width:none">
        <label>From${dateBox(`data-g="from"`, g.from)}</label>
        <label>To${dateBox(`data-g="to"`, g.to)}</label>
        <label>Fiscal period<select data-g="period">${periodOptions(g.from, g.to, false)}</select></label>
        <label>Accounts${acctSel}</label>
        ${dimSelects()}
        <label>Search<input type="search" data-g="q" value="${esc(g.q)}" placeholder="Entry, description, name"></label>
        <div class="presets">${pre.map(([k,l]) => `<button class="btn" data-act="gpreset" data-preset="${k}">${l}</button>`).join("")}</div>
      </div>
      ${filterNote() ? `<p class="hint" style="margin:10px 0 0">${esc(filterNote())}.</p>` : ""}
    </div>
    <div class="panel">
      ${n ? `<div class="st-wrap"><table class="gl"><thead><tr><th>Date</th><th>Entry</th><th>Description</th><th>Name</th><th>Location</th><th>Department</th><th class="amt">Debit</th><th class="amt">Credit</th><th class="amt">Balance</th></tr></thead>
        ${body}
        <tbody><tr class="tot"><td colspan="6">Total for ${n} ${n === 1 ? "account" : "accounts"}</td><td class="amt">${money(TD,false)}</td><td class="amt">${money(TC,false)}</td><td class="amt"></td></tr></tbody></table></div>
        ${more ? `<p class="hint">Showing the first ${LIMIT.toLocaleString()} lines; ${more.toLocaleString()} more match. Export to CSV to see them all.</p>` : ""}`
        : `<p class="hint">No activity for these filters.</p>`}
      ${!downloads ? `<p class="hint">CSV export isn’t available in this view.</p>` : ""}
    </div>
  </div>`;
}

