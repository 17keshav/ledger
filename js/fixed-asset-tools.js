"use strict";
/* ---------- Fixed assets: categories, purchases not yet registered, and the asset report ----------
   books.faCats: [{id, name, life, acct, accum, exp}]: default life and accounts for new assets; an asset's cat names one.
   Purchases: debits to long-term asset accounts in bills and journal entries. An asset made from one carries src (the entry id);
   the purchase counts as registered once assets with that src and cost account add up to it. books.faIgnore lists "entryId|accountId"
   keys for purchases that aren't depreciable (land, deposits). ui.faTab: "register" | "categories" | "report". */
const faCats = () => books.faCats || (books.faCats = []);
const faCatById = id => faCats().find(c => c.id === id);
const FA_USUAL = [["Computers and software", 36], ["Furniture and fixtures", 84], ["Machinery and equipment", 84], ["Vehicles", 60], ["Leasehold improvements", 120]];
function faCatsAddUsual(){
  const d = faDefaults(); let n = 0;
  for (const [name, life] of FA_USUAL) if (!faCats().some(c => keyOf(c.name) === keyOf(name))){ faCats().push({id:uid(), name, life, acct:d.acct, accum:d.accum, exp:d.exp}); n++; }
  ui.faCatMsg = {text:n ? `Added ${plural(n, "category", "categories")}. Check their accounts and lives below.` : "Those categories are already here."};
  persist(); render();
}
function faCatAdd(){
  const name = ($("#fc-name").value || "").trim(), life = Number($("#fc-life").value), d = faDefaults();
  const bad = t => { ui.faCatMsg = {bad:true, text:t, keep:{name, life:$("#fc-life").value}}; render(); };
  if (!name) return bad("Enter a name for the category.");
  if (faCats().some(c => keyOf(c.name) === keyOf(name))) return bad(`There’s already a category called ${name}.`);
  if (!Number.isInteger(life) || life < 1 || life > 600) return bad("Enter the useful life as a whole number of months, from 1 to 600.");
  faCats().push({id:uid(), name, life, acct:d.acct, accum:d.accum, exp:d.exp});
  ui.faCatMsg = {text:`Added ${name}. Choose its accounts below.`}; persist(); render();
}
// A category field changed in the list.
function faCatSet(t){
  const c = faCatById(t.dataset.id), k = t.dataset.facat; if (!c) return;
  if (k === "name"){ const v = t.value.trim(); if (!v || faCats().some(x => x !== c && keyOf(x.name) === keyOf(v))){ ui.faCatMsg = {bad:true, text:v ? `There’s already a category called ${v}.` : "A category needs a name."}; render(); return; } c.name = v; }
  else if (k === "life"){ const n = Number(t.value); if (!Number.isInteger(n) || n < 1 || n > 600){ ui.faCatMsg = {bad:true, text:"Enter the useful life as a whole number of months, from 1 to 600."}; render(); return; } c.life = n; }
  else c[k] = t.value;
  ui.faCatMsg = null; persist(); render();
}
// When a category is picked on the asset form: take its life and accounts (accounts only while they can still change).
function faApplyCat(){
  const f = ui.faForm, c = faCatById(f.cat); if (!c) return;
  const a = f.id ? faById(f.id) : null, locked = a && (faPosted(a).total || faDisposal(a));
  if (!a || !faPosted(a).total) f.life = String(c.life);
  if (!locked){ if (c.acct) f.acct = c.acct; if (c.accum) f.accum = c.accum; if (c.exp) f.exp = c.exp; }
}
function renderFaCats(){
  const used = new Set(faList().map(a => a.cat));
  const sel = (c, k) => `<select data-facat="${k}" data-id="${c.id}" aria-label="${esc(c.name)}: ${k}">${accountOptions(c[k])}</select>`;
  const ro = id => acctById(id) ? esc(acctLabel(acctById(id))) : `<span class="hint">None</span>`;
  const rows = faCats().map(c => !rowEdOn("facat", c.id) ? `<tr><td>${esc(c.name)}</td><td class="amt">${c.life}</td><td>${ro(c.acct)}</td><td>${ro(c.accum)}</td><td>${ro(c.exp)}</td>
      <td class="amt">${faList().filter(a => a.cat === c.id).length || ""}</td>
      ${rowEdCell("facat", c.id, c.name, [used.has(c.id) ? "" : rmItem("fa-cat-del", c.id, "Delete", "", "danger")])}</tr>` : `<tr class="row-ed"><td><input class="nm" data-facat="name" data-id="${c.id}" value="${esc(c.name)}" aria-label="Category name"></td>
      <td class="amt"><input class="terms" inputmode="numeric" data-facat="life" data-id="${c.id}" value="${c.life}" aria-label="Useful life of ${esc(c.name)}, in months"></td>
      <td>${sel(c, "acct")}</td><td>${sel(c, "accum")}</td><td>${sel(c, "exp")}</td>
      <td class="amt">${faList().filter(a => a.cat === c.id).length || ""}</td>
      ${rowEdCell("facat", c.id, c.name)}</tr>`).join("");
  const m = ui.faCatMsg, kp = (m && m.keep) || {};
  return `<section class="panel stack">
    <h2>Asset categories</h2>
    <p class="hint" style="margin:0">A category gives new assets their useful life and accounts, and groups them in the asset report. Changing a category doesn’t change assets already in it.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="addrow"><label class="grow"><span class="lbl">Category name${REQ}</span><input id="fc-name" value="${esc(kp.name || "")}" placeholder="For example, Kitchen equipment"></label>
      <label><span class="lbl">Useful life (months)${REQ}</span><input id="fc-life" inputmode="numeric" value="${esc(kp.life || "")}" placeholder="60" style="width:120px"></label>
      <button class="btn primary" data-act="fa-cat-add">Add category</button>
      ${faCats().length < FA_USUAL.length ? `<button class="btn" data-act="fa-cat-usual" title="${esc(FA_USUAL.map(([n, l]) => `${n}, ${l} months`).join("; "))}">Add the usual categories</button>` : ""}</div>
    ${faCats().length ? `<div class="st-wrap"><table class="accts fa-cats"><thead><tr><th>Name</th><th class="amt">Life (months)</th><th>Cost account</th><th>Accumulated depreciation</th><th>Depreciation expense</th><th class="amt">Assets</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="hint">No categories yet.</p>`}
  </section>`;
}

/* Purchases on long-term asset accounts that aren't in the register yet. */
function faPurchases(){
  const costAccts = new Set(books.accounts.filter(a => !a.header && baseCat(a.cat) === "asset-inv").map(a => a.id));
  const ign = new Set(books.faIgnore || []), covered = new Map();
  for (const a of faList()) if (a.src){ const k = a.src + "|" + a.acct; covered.set(k, (covered.get(k) || 0) + a.cost); }
  const out = [];
  for (const e of books.entries){
    if (e.fad || e.revOf || reversalsOf(e.id).length) continue;
    const by = new Map();
    for (const l of e.lines) if (costAccts.has(l.a) && !l.auto){ const g = by.get(l.a) || {amt:0, l}; g.amt += l.d - l.c; by.set(l.a, g); }
    for (const [aid, g] of by){
      const k = e.id + "|" + aid, left = g.amt - (covered.get(k) || 0);
      if (left > 0 && !ign.has(k)) out.push({e, a:aid, l:g.l, amt:left, key:k, party:partyById((e.lines.find(x => x.p && partyById(x.p) && partyById(x.p).kind === "vendor") || {}).p)});
    }
  }
  return out.reverse();
}
const faPurchaseIds = () => new Set(faPurchases().map(p => p.e.id));
function faFromPurchase(entryId, acctId){
  const p = faPurchases().find(x => x.e.id === entryId && (!acctId || x.a === acctId)); if (!p) return false;
  const f = faDefaults(), cs = faCats().filter(c => c.acct === p.a), cat = cs.length === 1 ? cs[0] : null;
  Object.assign(f, {name:(p.l.m || p.e.memo || "").slice(0, 80), desc:p.l.m && p.e.memo && p.l.m !== p.e.memo ? p.e.memo : "", cost:centsToInput(p.amt), date:p.e.date, acct:p.a, loc:p.l.loc || f.loc, dept:p.l.dept || f.dept, src:p.e.id, cat:cat ? cat.id : ""});
  if (cat){ f.life = String(cat.life); if (cat.accum) f.accum = cat.accum; if (cat.exp) f.exp = cat.exp; }
  ui.faForm = f; ui.faFormMsg = ""; ui.faMsg = null; ui.faTab = "register";
  return true;
}
function faPurchasesHtml(){
  const list = faPurchases(); if (!list.length) return "";
  const N = 25;
  const rows = list.slice(0, N).map(p => { const A = acctById(p.a);
    return `<tr><td>${fmtDate(p.e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${p.e.id}">${esc(p.e.inv ? `${p.e.inv.kind === "ap" ? "Bill" : "Invoice"} ${p.e.inv.no}` : p.e.no)}</button></td>
      <td class="l">${esc(p.party ? p.party.name : "")}</td><td class="l">${esc(A ? `${A.code} ${A.name}` : "")}</td><td class="l">${esc(p.l.m || p.e.memo || "")}</td><td class="amt">${NF.format(p.amt/100)}</td>
      <td class="amt" style="white-space:nowrap"><button class="btn mini-btn primary" data-act="fa-from" data-id="${p.e.id}" data-a="${p.a}">Add to register</button> <button class="btn mini-btn" data-act="fa-ignore" data-k="${esc(p.key)}" title="For things that aren’t depreciated, such as land or deposits">Not an asset</button></td></tr>`; }).join("");
  return `<section class="panel stack">
    <h2>Purchases not in the register <span class="hint">(${list.length})</span></h2>
    <p class="hint" style="margin:0">Bills and journal entries that put money on a long-term asset account but aren’t linked to an asset yet. Add each one to the register to depreciate it, or mark it as not an asset.</p>
    <div class="st-wrap"><table class="ledger hist"><thead><tr><th>Date</th><th class="l">Entry</th><th class="l">Vendor</th><th class="l">Account</th><th class="l">Description</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
    ${list.length > N ? `<p class="hint" style="margin:0">Showing the newest ${N}.</p>` : ""}
    ${(books.faIgnore || []).length ? `<p class="hint" style="margin:0">${plural(books.faIgnore.length, "purchase is", "purchases are")} marked as not an asset. <button class="linkish" data-act="fa-unignore">Show them again</button></p>` : ""}
  </section>`;
}

/* The asset report: cost and accumulated depreciation rolled forward over a period, by category. */
function faRepState(){
  if (!ui.faRep){ const fy = fiscalYearOf(TODAY); ui.faRep = {from:fy.start, to:TODAY < fy.end ? TODAY : fy.end, by:"cat"}; }
  return ui.faRep;
}
// Accumulated depreciation on an asset at the end of a day: prior depreciation (as of the day before Ledger starts posting) plus posted entries.
function faAccAt(a, date){
  let v = 0; const priorAt = addDays(faPeriodAt(a.from || a.date).start, -1);
  if ((a.prior || 0) && priorAt <= date) v += a.prior;
  for (const e of books.entries) if (e.dep && e.date <= date) for (const l of e.lines) if (l.fa === a.id && l.a === a.accum) v += l.c - l.d;
  return v;
}
function faRepRow(a, from, to){
  const disp = faDisposal(a), dd = disp ? disp.date : "", before = addDays(from, -1);
  const inAt = d => a.date <= d && !(dd && dd <= d);
  const r = {a, c0:inAt(before) ? a.cost : 0, cAdd:a.date >= from && a.date <= to ? a.cost : 0, cDisp:dd && dd >= from && dd <= to ? a.cost : 0};
  r.c1 = r.c0 + r.cAdd - r.cDisp;
  r.d0 = inAt(before) ? faAccAt(a, before) : 0;
  r.dDisp = r.cDisp ? faAccAt(a, dd) : 0;
  r.d1 = inAt(to) ? faAccAt(a, to) : 0;
  r.dep = r.d1 - r.d0 + r.dDisp;
  // The gain or loss is whatever the disposal entry put on income or expense accounts.
  const isPL = id => { const x = acctById(id), C = x && CATS[baseCat(x.cat)]; return !!C && (C.t === "income" || C.t === "expense"); };
  r.gain = r.cDisp ? disp.lines.filter(l => isPL(l.a)).reduce((t, l) => t + l.c - l.d, 0) : 0;
  return r;
}
const FA_COLS = [["c0", "Cost, opening"], ["cAdd", "Additions"], ["cDisp", "Disposals"], ["c1", "Cost, closing"], ["d0", "Depreciation, opening"], ["dep", "Depreciation for the period"], ["dDisp", "Removed on disposal"], ["d1", "Depreciation, closing"], ["nbv", "Book value, closing"], ["gain", "Gain (loss) on disposal"]];
function faRepData(){
  const S = faRepState(), groups = new Map();
  const keyOfA = a => S.by === "loc" ? (a.loc || "") : (a.cat && faCatById(a.cat) ? a.cat : "");
  const nameOf = k => S.by === "loc" ? (locById(k) ? dimLabel(locById(k)) : "No location") : (faCatById(k) ? faCatById(k).name : "No category");
  for (const a of faList()){
    const r = faRepRow(a, S.from, S.to); r.nbv = r.c1 - r.d1;
    if (!r.c0 && !r.cAdd && !r.cDisp && !r.d0 && !r.dep) continue;
    const k = keyOfA(a); if (!groups.has(k)) groups.set(k, {name:nameOf(k), rows:[]}); groups.get(k).rows.push(r);
  }
  const sum = rows => Object.fromEntries(FA_COLS.map(([k]) => [k, rows.reduce((t, r) => t + r[k], 0)]));
  const list = [...groups.values()].sort((x, y) => x.name.localeCompare(y.name)).map(g => ({...g, tot:sum(g.rows)}));
  return {groups:list, tot:sum(list.flatMap(g => g.rows))};
}
function renderFaReport(){
  const S = faRepState(), R = faRepData(), due = faDue().filter(g => g.end <= S.to);
  const cells = o => FA_COLS.map(([k]) => `<td class="amt">${money(o[k])}</td>`).join("");
  const body = R.groups.map(g => `<tr class="fa-grp"><td class="l" colspan="${FA_COLS.length + 1}"><strong>${esc(g.name)}</strong></td></tr>`
    + g.rows.map(r => `<tr><td class="l fa-ind">${esc(faLabel(r.a))}</td>${cells(r)}</tr>`).join("")
    + `<tr class="fa-sub"><td class="l fa-ind">Total ${esc(g.name)}</td>${cells(g.tot)}</tr>`).join("");
  return `<section class="panel stack">
    <div class="ent-head"><h2>Fixed asset report</h2>${downloads ? `<div class="row"><button class="btn" data-act="fa-rep-csv">Download CSV</button><button class="btn" data-act="fa-rep-xlsx">Download Excel</button></div>` : ""}</div>
    <div class="fc-opts">
      <label>From${dateBox(`data-farep="from"`, S.from)}</label><label>To${dateBox(`data-farep="to"`, S.to)}</label>
      <label>Group by<select data-farep="by"><option value="cat" ${S.by !== "loc" ? "selected" : ""}>Category</option><option value="loc" ${S.by === "loc" ? "selected" : ""}>Location</option></select></label>
    </div>
    <p class="hint" style="margin:0">Cost and accumulated depreciation at the start of the period, what was added, depreciated and disposed of, and what’s left at the end. Only depreciation that has been posted is counted, so the closing figures match the general ledger.</p>
    ${due.length ? `<p class="msg bad" style="margin:0">Depreciation for ${plural(due.length, "period", "periods")} up to ${esc(fmtDate(S.to))} isn’t posted yet, so it’s not in this report. Post it on the Register tab.</p>` : ""}
    ${R.groups.length ? `<div class="st-wrap"><table class="ledger fa-rep"><thead><tr><th class="l">Asset</th>${FA_COLS.map(([, t]) => `<th class="amt">${t}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody><tfoot><tr class="fa-tot"><td class="l"><strong>Total</strong></td>${FA_COLS.map(([k]) => `<td class="amt"><strong>${money(R.tot[k], false)}</strong></td>`).join("")}</tr></tfoot></table></div>`
      : `<p class="hint">No assets in this period.</p>`}
  </section>`;
}
function faRepRows(){
  const S = faRepState(), R = faRepData(), c = v => (v / 100).toFixed(2);
  return [[`Fixed asset report, ${S.from} to ${S.to}`], [S.by === "loc" ? "Location" : "Category", "Asset code", "Asset", "Description", "In service", ...FA_COLS.map(([, t]) => t)],
    ...R.groups.flatMap(g => [...g.rows.map(r => [g.name, r.a.code || "", r.a.name, r.a.desc || "", r.a.date, ...FA_COLS.map(([k]) => c(r[k]))]), [g.name, "", `Total ${g.name}`, "", "", ...FA_COLS.map(([k]) => c(g.tot[k]))]]),
    ["", "", "Total", "", "", ...FA_COLS.map(([k]) => c(R.tot[k]))]];
}
function faRepDownload(kind){
  const S = faRepState(), name = `fixed-asset-report-${S.from}-to-${S.to}`, rows = faRepRows();
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Fixed assets", rows, widths:[24, 12, 30, 40, 12, ...FA_COLS.map(() => 16)]}]);
}
function faTabs(){
  const t = ui.faTab || "register", n = faPurchases().length;
  const b = (k, label) => `<button class="btn ${t === k ? "on" : ""}" data-act="fa-tab" data-v="${k}" aria-pressed="${t === k}">${label}</button>`;
  return `<div class="seg sub-tabs" role="group" aria-label="View">${b("register", `Register${n ? ` <span class="pill">${n} to add</span>` : ""}`)}${b("categories", "Categories")}${b("report", "Report")}</div>`;
}

/* ---------- Importing the register from a CSV file ----------
   One asset per row. Category, accounts, location and department are matched by name or code; a category that doesn't exist yet is
   created with the row's useful life and accounts. Each row passes the same checks as the form (faCheck); rows that don't are skipped
   and listed. Assets already in the register (same asset code) are left as they are. Nothing is posted. */
const FA_HDR = {code:["assetcode","code","assetno","assetnumber","assettag","tag"], name:["name","assetname","asset"], desc:["description","desc","details"],
  cat:["category","assetcategory","class","assetclass"], cost:["cost","originalcost","purchaseprice","purchasecost","amount"],
  date:["inservicedate","inservicefrom","inservice","dateplacedinservice","purchasedate","acquisitiondate","acquired","date"], life:["usefullifemonths","usefullife","lifemonths","life","months"],
  salvage:["salvagevalue","salvage","residualvalue","residual"], acct:["costaccountcode","costaccount","assetaccountcode","assetaccount"],
  accum:["accumulateddepreciationaccountcode","accumulateddepreciationaccount","accumaccount"], exp:["depreciationexpenseaccountcode","depreciationexpenseaccount","expenseaccountcode","expenseaccount"],
  loc:["locationcode","location"], dept:["departmentcode","department"], prior:["depreciationalreadyrecorded","accumulateddepreciation","priordepreciation","prior"], from:["startpostingfrom","postfrom","startfrom"]};
// A leading "*" marks a column every asset needs; the import ignores it when matching names.
const FA_TEMPLATE = [["*Asset code","*Name","*Description","*Category","*Cost","*In service date","Useful life (months)","Salvage value","Cost account code","Accumulated depreciation account code","Depreciation expense account code","Location code","Department code","Depreciation already recorded","Start posting from"],
  ["FA-0001","Probat roaster","15 kg drum roaster, serial P-22871","Machinery and equipment","36000.00","2025-01-15","84","2000.00","","","","","","4500.00","2026-01-01"]];
function faImport(rows, file){
  rows = rows.filter(r => r.some(c => String(c).trim()));
  let h = -1, map = null;
  for (let i = 0; i < Math.min(rows.length, 10) && h < 0; i++){
    const names = rows[i].map(normH), m = {}, taken = new Set();
    for (const [k, list] of Object.entries(FA_HDR)){ let best = -1, rank = Infinity; names.forEach((n, j) => { const x = list.indexOf(n); if (x >= 0 && x < rank && !taken.has(j)){ rank = x; best = j; } }); if (best >= 0){ m[k] = best; taken.add(best); } }
    if (["code", "name", "cost", "date"].every(k => m[k] !== undefined)){ h = i; map = m; }
  }
  if (h < 0){ ui.faMsg = {bad:true, text:`Couldn’t find the columns in ${file}. It needs at least Asset code, Name, Cost and In service date. Download the template to see every column.`}; render(); return; }
  const g = (r, k) => map[k] === undefined ? "" : String(r[map[k]] ?? "").trim();
  const order = /^d/i.test(books.dateFormat || "") ? "dmy" : "mdy";
  const acc = v => { if (!v) return ""; const a = books.accounts.find(x => !x.header && (x.code === v || keyOf(x.name) === keyOf(v))); return a ? a.id : null; };
  const dim = (list, v) => { if (!v) return onlyId(list) || ""; const x = list.find(d => d.code === v || keyOf(d.name) === keyOf(v)); return x ? x.id : null; };
  const cents = v => { if (!v) return ""; const n = parseMoney(v); return isNaN(n) ? "x" : centsToInput(Math.abs(n)); };
  let added = 0, newCats = 0; const bad = [];
  rows.slice(h + 1).forEach((r, i) => {
    const row = h + i + 2, code = g(r, "code"); if (!code && !g(r, "name")) return;
    const fail = t => bad.push(`row ${row}${code ? ` (${code})` : ""}: ${t}`);
    if (code && faList().some(a => keyOf(a.code) === keyOf(code))) return fail("already in the register");
    const f = faDefaults(); f.code = code; f.name = g(r, "name"); f.desc = g(r, "desc");
    const date = g(r, "date") ? parseDateStr(g(r, "date"), order) : ""; if (g(r, "date") && !date) return fail(`couldn’t read the date ${g(r, "date")}`);
    const from = g(r, "from") ? parseDateStr(g(r, "from"), order) : ""; if (g(r, "from") && !from) return fail(`couldn’t read the date ${g(r, "from")}`);
    f.date = date || ""; f.from = from || "";
    for (const k of ["acct", "accum", "exp"]){ const id = acc(g(r, k)); if (id === null) return fail(`no account ${g(r, k)}`); if (id) f[k] = id; }
    if (bad.length && bad[bad.length - 1].startsWith(`row ${row}`)) return;
    const loc = dim(books.locations, g(r, "loc")), dept = dim(books.departments, g(r, "dept"));
    if (loc === null) return fail(`no location ${g(r, "loc")}`); if (dept === null) return fail(`no department ${g(r, "dept")}`);
    if (loc) f.loc = loc; if (dept) f.dept = dept;
    f.cost = cents(g(r, "cost")); f.salvage = cents(g(r, "salvage")); f.prior = cents(g(r, "prior"));
    if (g(r, "life")) f.life = g(r, "life");
    const cn = g(r, "cat"); let made = null;
    if (cn){
      let c = faCats().find(x => keyOf(x.name) === keyOf(cn));
      if (!c){ const life = parseInt(g(r, "life"), 10); c = made = {id:uid(), name:cn, life:life > 0 && life <= 600 ? life : 60, acct:f.acct, accum:f.accum, exp:f.exp}; faCats().push(c); }
      f.cat = c.id;
      if (!g(r, "life")) f.life = String(c.life);
      for (const k of ["acct", "accum", "exp"]) if (!g(r, k) && c[k]) f[k] = c[k];
    }
    const err = faCheck(f);
    if (err){ if (made) books.faCats = faCats().filter(c => c !== made);
      const say = {"Choose a location.":"enter a Location code", "Choose a department.":"enter a Department code"}[err] || err.replace(/\.$/, "").replace(/^./, s => s.toLowerCase());
      return fail(say); }
    if (made) newCats++;
    faList().push({id:uid(), code:f.code.trim(), name:f.name.trim(), desc:f.desc.trim(), acct:f.acct, accum:f.accum, exp:f.exp, cost:parseAmt(f.cost), salvage:parseAmt(f.salvage), prior:parseAmt(f.prior),
      date:f.date, from:f.from || "", life:Number(f.life), loc:f.loc, dept:f.dept, cat:f.cat});
    added++;
  });
  ui.faTab = "register"; ui.faForm = null;
  ui.faMsg = {bad:!added && bad.length > 0, text:`${file}: added ${plural(added, "asset", "assets")}${newCats ? ` and ${plural(newCats, "category", "categories")}` : ""}${bad.length ? `; skipped ${bad.length}: ${bad.slice(0, 4).join("; ")}${bad.length > 4 ? "; …" : ""}` : ""}.${added && faDue().length ? " Depreciation is due: post it below." : ""}`};
  persist(); render();
}
