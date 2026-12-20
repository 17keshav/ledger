"use strict";
/* ---------- Ramp card transactions (Integrations, Ramp; view "ramp") ----------
   Ramp's card transactions export (Merchant Name, Ramp Category, Transaction Date, Amount, Original Currency Amount and Code,
   Conversion Rate, User, Ramp Department, Ramp Location, Card Display Name, …) posts one journal entry per transaction: debit the
   account its Ramp Category is mapped to, credit the Ramp card liability account (a negative amount, a refund, the other way
   round), both lines on the same location and department. Ramp categories are mapped to accounts once (books.ramp.cats
   {category key: account id}) and remembered; a file posts nothing until every category in it is mapped. Ramp locations and
   departments match yours by name or code, else books.ramp.locs / depts, else the defaults. The merchant names a vendor on the
   expense line only when a vendor of that name already exists. The export has no transaction ID, so each transaction is known by
   date, merchant, amount, user and card, plus how many identical rows came before it in the file: e.chan {ch:"ramp", k}.
   Paying the Ramp statement comes in through Bank import (debit the Ramp card account). */
const RAMP_COLS = {
  merchant:["merchantname", "merchant", "vendor", "vendorname"],
  cat:["rampcategory", "category", "spendcategory"],
  gl:["accountingcategory", "glaccount", "glcode", "accountcode", "account"],
  date:["transactiondate", "date", "usertransactiontime", "transactiontime", "settlementdate"],
  amt:["amount", "usdamount", "transactionamount"],
  oamt:["originalcurrencyamount", "originalamount"],
  ocur:["originalcurrencycode", "originalcurrency", "currency"],
  rate:["conversionrate", "exchangerate"],
  user:["user", "username", "cardholder", "employee"],
  dept:["rampdepartment", "department"],
  loc:["ramplocation", "location"],
  card:["carddisplayname", "card", "cardname", "cardlast4"],
  memo:["memo", "notes", "note"],
};
const rampSet = () => books.ramp || (books.ramp = {card:"", loc:"", dept:"", cats:{}, locs:{}, depts:{}});
const rampState = () => (ui.x ||= {}).ramp || (ui.x.ramp = {file:null, msg:"", bad:false});
const rampCatKey = s => keyOf(String(s || "").trim() || "(No category)");
function rampCard(){
  const R = rampSet(), a = R.card && acctById(R.card); if (a && !a.header) return a.id;
  const n = acctEnsure("Ramp card", "liab-op"); R.card = n.id; return n.id;
}
// A Ramp location or department: yours by name or code, then the one it's mapped to, then the default.
function rampDim(list, v, map, def){
  const t = String(v || "").trim(), k = keyOf(t);
  if (t){
    const x = list.find(d => keyOf(d.name) === k || keyOf(d.code) === k || keyOf(dimLabel(d)) === k); if (x) return x.id;
    if (map[k] && list.some(d => d.id === map[k])) return map[k];
  }
  return list.some(d => d.id === def) ? def : "";
}
// Reads the rows into {items, probs, cats: [[key, name, count]] in the file, unmapped: keys, dims: {loc, dept} values not matched}.
function rampPlan(rows){
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return {items:[], probs:["The file is empty."], cats:[], unmapped:[], dims:{loc:[], dept:[]}};
  const H = rows[hi].map(normH), C = {}; for (const k of Object.keys(RAMP_COLS)) C[k] = RAMP_COLS[k].map(n => H.indexOf(n)).find(i => i >= 0) ?? -1;
  if (C.merchant < 0 || C.date < 0 || C.amt < 0) return {items:[], probs:["This doesn’t look like a Ramp card transactions export. In Ramp, go to Transactions, choose the date range, and select Export, CSV."], cats:[], unmapped:[], dims:{loc:[], dept:[]}};
  const R = rampSet(), get = (r, k) => C[k] < 0 ? "" : String(r[C[k]] ?? "").trim();
  const probs = [], items = [], seen = new Map(), have = chanKeys(), cats = new Map(), dims = {loc:new Set(), dept:new Set()};
  const vendors = new Map(books.parties.filter(p => p.kind === "vendor").map(p => [keyOf(p.name), p.id]));
  rows.slice(hi + 1).forEach((r, i) => {
    if (!r.some(c => String(c).trim())) return;
    const ln = hi + i + 2, merchant = get(r, "merchant"), date = chanDate(get(r, "date")), amt = parseMoney(get(r, "amt"));
    if (!date){ probs.push(`Row ${ln}: “${get(r, "date")}” isn’t a date.`); return; }
    if (isNaN(amt)){ probs.push(`Row ${ln}: “${get(r, "amt")}” isn’t an amount.`); return; }
    const user = get(r, "user"), card = get(r, "card"), catName = get(r, "cat"), ck = rampCatKey(catName);
    const base = ["ramp", date, keyOf(merchant), amt, keyOf(user), keyOf(card)].join("|"), n = (seen.get(base) || 0) + 1; seen.set(base, n);
    const k = `${base}|${n}`, x = {kind:"ramp", date, merchant, amt, user, card, k, cat:catName || "(No category)", m:get(r, "memo")};
    if (!amt){ x.skip = "Nothing to post"; items.push(x); return; }
    const glv = get(r, "gl"), gla = glv && postable().find(a => !a.header && (a.code === glv.split(/\s/)[0] || keyOf(a.name) === keyOf(glv)));
    x.a = gla ? gla.id : (R.cats[ck] && acctById(R.cats[ck]) ? R.cats[ck] : "");
    if (!gla){ const c = cats.get(ck) || [catName || "(No category)", 0]; c[1]++; cats.set(ck, c); }
    const lv = get(r, "loc"), dv = get(r, "dept");
    x.loc = rampDim(books.locations, lv, R.locs || {}, R.loc); x.dept = rampDim(books.departments, dv, R.depts || {}, R.dept);
    if (lv && !books.locations.some(d => [keyOf(d.name), keyOf(d.code), keyOf(dimLabel(d))].includes(keyOf(lv)))) dims.loc.add(lv);
    if (dv && !books.departments.some(d => [keyOf(d.name), keyOf(d.code), keyOf(dimLabel(d))].includes(keyOf(dv)))) dims.dept.add(dv);
    const oc = get(r, "ocur"), oa = get(r, "oamt");
    if (oc && oa && keyOf(oc) !== keyOf(curCode())) x.fx = `${oc.toUpperCase()} ${oa}${get(r, "rate") ? ` at ${get(r, "rate")}` : ""}`;
    x.p = vendors.get(keyOf(merchant)) || "";
    if (have.has(k)){ x.done = true; items.push(x); return; }
    if (isLocked(date)) probs.push(`Row ${ln}: ${fmtDate(date)} is in a closed period (the books are closed through ${fmtDate(lockDate())}).`);
    if (!x.loc) probs.push(`Row ${ln}: choose a location for “${lv || "no location"}” under Settings, or a default location.`);
    if (!x.dept) probs.push(`Row ${ln}: choose a department for “${dv || "no department"}” under Settings, or a default department.`);
    items.push(x);
  });
  const unmapped = [...cats.keys()].filter(ck => !(R.cats[ck] && acctById(R.cats[ck])) && items.some(x => !x.done && !x.skip && rampCatKey(x.cat) === ck));
  if (unmapped.length) probs.unshift(`Choose an account for ${plural(unmapped.length, "Ramp category", "Ramp categories")} below.`);
  return {items, probs, cats:[...cats.entries()].map(([k, [name, n]]) => [k, name, n]), unmapped, dims:{loc:[...dims.loc], dept:[...dims.dept]}};
}
function rampPost(){
  const S = rampState(), F = S.file; if (!F) return;
  const P = rampPlan(F.rows);
  if (P.probs.length){ S.msg = "Fix the problems first; nothing has been posted."; S.bad = true; render(); return; }
  const todo = P.items.filter(x => !x.skip && !x.done); if (!todo.length){ S.msg = "Everything in this file is already in the books."; S.bad = false; render(); return; }
  const keep = {draft:ui.draft, flash:ui.flashId, persist, render, where:auditWhere};
  const snap = JSON.stringify({entries:books.entries, accounts:books.accounts, ramp:books.ramp});
  let n = 0, total = 0, fail = "";
  auditSync(); auditWhere = "Integrations, Ramp";
  persist = () => true; render = () => {};
  try {
    const card = rampCard();
    for (const x of todo){
      const d = newDraft(), m = [x.merchant, x.user, x.card].filter(Boolean).join(", ") + (x.fx ? ` (${x.fx})` : "") + (x.m ? `: ${x.m}` : "");
      d.date = x.date; d.memo = `Ramp: ${x.merchant || "card transaction"}${x.amt < 0 ? ", refund" : ""}`;
      const v = centsToInput(Math.abs(x.amt)), dr = x.amt > 0;
      d.lines = [{...blankLine(), a:x.a, p:x.p, loc:x.loc, dept:x.dept, m, d:dr ? v : "", c:dr ? "" : v}, {...blankLine(), a:card, loc:x.loc, dept:x.dept, m, d:dr ? "" : v, c:dr ? v : ""}];
      ui.draft = d; ui.flashId = null; saveDraft();
      const e = books.entries.find(y => y.id === ui.flashId); if (!e) throw new Error(`${fmtDate(x.date)} ${x.merchant}: it wasn’t saved.${ui.draft && ui.draft.err ? " " + ui.draft.err : ""}`);
      e.chan = {ch:"ramp", k:x.k}; n++; total += x.amt;
    }
  } catch(ex){ fail = ex.message || String(ex); }
  finally { persist = keep.persist; render = keep.render; ui.draft = keep.draft; ui.flashId = keep.flash; }
  if (fail){ const o = JSON.parse(snap); books.entries = o.entries; books.accounts = o.accounts; books.ramp = o.ramp; auditWhere = keep.where; S.msg = `Nothing was posted. ${fail}`; S.bad = true; render(); return; }
  try { persist(); } finally { auditWhere = keep.where; }
  S.file = null; S.msg = `Posted ${plural(n, "card transaction", "card transactions")} from ${F.name}, ${NF.format(total / 100)} in all, to ${acctById(rampCard()).name}.`; S.bad = false;
  render();
}
/* ---------- Page ---------- */
const rampAcctOpts = (cur, f) => sortedAccounts().filter(a => !a.header && (!f || f(a))).map(a => `<option value="${a.id}" ${a.id === cur ? "selected" : ""}>${esc(a.code)} ${esc(a.name)}</option>`).join("");
const rampDimOpts = (list, cur) => [...list].sort(byCodeStr).map(d => `<option value="${d.id}" ${d.id === cur ? "selected" : ""}>${esc(dimLabel(d))}</option>`).join("");
function rampSettingsHtml(){
  const R = rampSet(), need = !locById(R.loc) || !deptById(R.dept);
  const liab = a => CATS[baseCat(a.cat)] && CATS[baseCat(a.cat)].t === "liability" && !subOf(a.id);
  return `<details class="fold" data-fold="ramp-set" ${foldOpen("ramp-set") || need ? "open" : ""}><summary><h2 style="display:inline">Settings</h2> ${need ? stPill("Needs setting up", "warn") : stPill("Ready", "ok")}</summary><div class="stack" style="margin-top:10px">
    <div class="fields hdr">
      <label><span class="lbl">Ramp card account</span><select data-ramp-set="card"><option value="">New account: Ramp card</option>${rampAcctOpts(R.card, liab)}</select></label>
      <label><span class="lbl">Default location${REQ}</span><select data-ramp-set="loc"><option value="">Choose location</option>${rampDimOpts(books.locations, R.loc)}</select></label>
      <label><span class="lbl">Default department${REQ}</span><select data-ramp-set="dept"><option value="">Choose department</option>${rampDimOpts(books.departments, R.dept)}</select></label>
    </div>
    <p class="hint" style="margin:0">The defaults are used when a transaction’s Ramp location or department doesn’t match one of yours by name or code. Pay the Ramp statement from Bank import, to the Ramp card account.</p>
  </div></details>`;
}
function rampMapHtml(P){
  const R = rampSet(); if (!P.cats.length && !P.dims.loc.length && !P.dims.dept.length) return "";
  const cat = P.cats.map(([k, name, n]) => `<tr><td class="l">${esc(name)} <span class="hint">${n}</span></td><td class="l"><select data-ramp-map="cats" data-k="${esc(k)}" aria-label="Account for ${esc(name)}"><option value="">Choose account</option>${rampAcctOpts(R.cats[k], a => !subOf(a.id))}</select> ${P.unmapped.includes(k) ? stPill("Needed", "bad") : ""}</td></tr>`).join("");
  const dim = (kind, vals, list, map, label) => vals.map(v => `<tr><td class="l">${label}: ${esc(v)}</td><td class="l"><select data-ramp-map="${kind}" data-k="${esc(keyOf(v))}" aria-label="${label} for ${esc(v)}"><option value="">Use the default</option>${rampDimOpts(list, (map || {})[keyOf(v)])}</select></td></tr>`).join("");
  return `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">In Ramp</th><th class="l">In your books</th></tr></thead><tbody>${cat}${dim("locs", P.dims.loc, books.locations, R.locs, "Location")}${dim("depts", P.dims.dept, books.departments, R.depts, "Department")}</tbody></table></div><p class="hint" style="margin:0">Choices are remembered for the next file.</p>`;
}
function rampFileHtml(){
  const S = rampState(), F = S.file, P = rampPlan(F.rows);
  const todo = P.items.filter(x => !x.skip && !x.done), done = P.items.filter(x => x.done), skip = P.items.filter(x => x.skip);
  const st = x => x.skip ? stPill(x.skip, "muted") : x.done ? stPill("Already posted", "muted") : x.a ? stPill("New", "ok") : stPill("No account", "bad");
  return `<section class="panel stack"><h2>${esc(F.name)}</h2>
    ${P.probs.length ? `<div class="imp-reject"><strong>Nothing can be posted until ${P.probs.length === 1 ? "this is" : `these ${P.probs.length} problems are`} fixed:</strong><ul>${P.probs.slice(0, 20).map(p => `<li>${esc(p)}</li>`).join("")}</ul>${P.probs.length > 20 ? `<p class="hint">And ${P.probs.length - 20} more.</p>` : ""}</div>` : ""}
    ${rampMapHtml(P)}
    <p style="margin:0">${plural(todo.length, "new transaction", "new transactions")} to post${done.length ? `, ${done.length} already in the books` : ""}${skip.length ? `, ${skip.length} left out` : ""}.</p>
    ${P.items.length ? `<div class="st-wrap" style="max-height:420px;overflow:auto"><table class="ledger"><thead><tr><th>Date</th><th class="l">Merchant</th><th class="l">Account</th><th class="l">Who</th><th>Amount</th><th>Status</th></tr></thead><tbody>${P.items.slice(0, 300).map(x => `<tr><td>${fmtDate(x.date, true)}</td><td class="l">${esc(x.merchant)}${x.fx ? ` <span class="hint">${esc(x.fx)}</span>` : ""}</td><td class="l">${x.a ? esc(acctById(x.a).name) : `<span class="hint">${esc(x.cat)}</span>`}</td><td class="l">${esc(x.user)}${x.card ? ` <span class="hint">${esc(x.card)}</span>` : ""}</td><td class="amt">${x.skip ? "" : money(x.amt)}</td><td>${st(x)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="form-foot"><button class="btn" data-act="ramp-clear">Choose another file</button><button class="btn primary" data-act="ramp-post" ${P.probs.length || !todo.length ? "disabled" : ""}>Post ${plural(todo.length, "transaction", "transactions")}</button></div></section>`;
}
function renderRamp(){
  const S = rampState(), recent = books.entries.filter(e => e.chan && e.chan.ch === "ramp").slice(-10).reverse();
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack">${rampSettingsHtml()}</section>
    ${S.file ? rampFileHtml() : `<section class="panel stack"><h2>Upload card transactions</h2>
      <p class="hint" style="margin:0">In Ramp, go to <strong>Transactions</strong>, choose the date range and select <strong>Export, CSV</strong>. Each transaction posts as a journal entry: the account its Ramp category is mapped to, against the Ramp card account; refunds the other way round. Upload overlapping files any time: transactions already posted are left out.</p>
      <label style="max-width:28em"><span class="lbl">File</span><input type="file" data-ramp-file accept=".csv,.tsv,.txt" aria-label="Choose a Ramp transactions file"></label>
      <p class="hint" style="margin:0">Live sync straight from Ramp needs a server, which this version doesn’t have; it’s planned for the hosted version.</p></section>`}
    <section class="panel stack"><h2>Recently posted</h2>${recent.length ? `<div class="st-wrap"><table class="ledger"><tbody>${recent.map(e => `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${e.id}" data-je="1">${esc(e.no)}</button> ${esc(e.memo)}</td><td class="amt">${money(e.lines.reduce((t, l) => t + l.d, 0))}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">Nothing from Ramp yet.</p>`}</section></div>`;
}
X.view["ramp"] = renderRamp;
X.act["ramp-clear"] = () => { const S = rampState(); S.file = null; S.msg = ""; render(); };
X.act["ramp-post"] = () => rampPost();
X.change.push(t => {
  if (t.hasAttribute("data-ramp-file")){ const S = rampState(), file = t.files && t.files[0]; if (file) file.text().then(x => { S.file = {name:file.name, rows:parseDelimited(x)}; S.msg = ""; render(); }).catch(() => { S.msg = "Couldn’t read that file. Save it as a CSV and try again."; S.bad = true; render(); }); return true; }
  if (t.dataset.rampSet){ rampSet()[t.dataset.rampSet] = t.value; persist(); render(); return true; }
  if (t.dataset.rampMap){ const R = rampSet(), m = (R[t.dataset.rampMap] ||= {}); if (t.value) m[t.dataset.k] = t.value; else delete m[t.dataset.k]; persist(); render(); return true; }
  return false;
});
