"use strict";
/* ---------- Reclassify transactions and merge duplicates (Settings) ----------
   Reclassify (view "reclassify", ui.rc {f:{a, from, to, loc, dept, p, q, min, max}, to:{a, loc, dept}, off:Set of keys left out, msg}):
   finds lines that can be moved (rcMovable: typed lines, not automatic inventory, tax, intercompany, receivables or payables control,
   undeposited funds, deposit or prepayment, depreciation or disposal lines, nor in a closed period or an automatic reversal) and
   moves the ticked ones to another account, location or department in one save. A location change rebuilds the entry's
   intercompany lines (icPairs, icLines).
   Merge (view "merge", ui.mg {type "customer"|"vendor"|"item"|"account", from, into, msg}): every reference to "from" is pointed at
   "into" and "from" is deleted (mgRefs counts them, mgProblem says why not, mgDo does it). */

/* Reclassify */
function rcState(){ return ui.rc || (ui.rc = {f:{a:"", from:"", to:"", loc:"", dept:"", p:"", q:"", min:"", max:""}, to:{a:"", loc:"", dept:""}, off:new Set(), msg:""}); }
function rcMovable(e, l){
  if (isLocked(e.date) || e.revAuto || e.fad || e.dep) return false;
  if (l.auto || l.tx || l.item || l.icl || l.fa || l.ud || l.ia) return false;
  const a = acctById(l.a); if (!a || a.sub || a.ic || a.uf || a.pp) return false;
  return true;
}
const rcTargets = () => postable().filter(a => !a.sub && !a.ic && !a.uf && !a.pp);
function rcRows(){
  const F = rcState().f, out = [], q = F.q.trim().toLowerCase(), min = parseAmt(F.min), max = parseAmt(F.max);
  const any = F.a || F.from || F.to || F.loc || F.dept || F.p || q || F.min || F.max; if (!any) return null;
  for (const e of books.entries){
    if ((F.from && e.date < F.from) || (F.to && e.date > F.to)) continue;
    const party = F.p ? e.lines.some(l => l.p === F.p) : true; if (!party) continue;
    e.lines.forEach((l, i) => {
      if (!rcMovable(e, l)) return;
      if ((F.a && l.a !== F.a) || (F.loc && l.loc !== F.loc) || (F.dept && l.dept !== F.dept)) return;
      const amt = Math.abs(l.d - l.c);
      if (!isNaN(min) && F.min !== "" && amt < min) return;
      if (!isNaN(max) && F.max !== "" && amt > max) return;
      if (q && !`${e.no} ${e.memo || ""} ${l.m || ""} ${e.inv ? e.inv.no : ""}`.toLowerCase().includes(q)) return;
      out.push({key:`${e.id}:${i}`, e, l, i, amt});
    });
  }
  return out;
}
function rcProblem(R, sel){
  const T = R.to;
  if (!T.a && !T.loc && !T.dept) return "Choose the account, location or department to move the lines to.";
  if (!sel.length) return "Tick at least one line to move.";
  if (T.loc && (!icAcct("rec") || !icAcct("pay"))){
    const moved = new Set(sel.map(r => r.l));
    const needs = [...new Set(sel.map(r => r.e))].some(e => icPairs(e.lines.filter(l => !l.icl).map(l => moved.has(l) ? {...l, loc:T.loc} : l)).length);
    if (needs) return "Moving these lines to that location makes intercompany lines. Add intercompany accounts on the Accounts page first.";
  }
  const same = sel.every(r => (!T.a || r.l.a === T.a) && (!T.loc || r.l.loc === T.loc) && (!T.dept || r.l.dept === T.dept));
  if (same) return "The ticked lines are already there.";
  return "";
}
function rcDo(){
  const R = rcState(), rows = rcRows() || [], sel = rows.filter(r => !R.off.has(r.key)), why = rcProblem(R, sel);
  if (why){ R.msg = why; render(); return; }
  const T = R.to, touched = new Set(); let n = 0;
  for (const r of sel){
    const was = `${r.l.a}|${r.l.loc}|${r.l.dept}`;
    if (T.a) r.l.a = T.a; if (T.loc) r.l.loc = T.loc; if (T.dept) r.l.dept = T.dept;
    if (`${r.l.a}|${r.l.loc}|${r.l.dept}` !== was){ n++; touched.add(r.e); }
  }
  // A new location can leave locations unbalanced in an entry: rebuild its intercompany lines.
  if (T.loc) for (const e of touched){
    const rest = e.lines.filter(l => !l.icl), pairs = icPairs(rest);
    e.lines = pairs.length ? [...rest, ...icLines(pairs, icAcct("rec").id, icAcct("pay").id)] : rest;
  }
  const to = [T.a && acctLabel(acctById(T.a)), T.loc && dimLabel(locById(T.loc)), T.dept && dimLabel(deptById(T.dept))].filter(Boolean).join(", ");
  persist();
  R.off = new Set(); R.msg = `Moved ${plural(n, "line", "lines")} on ${plural(touched.size, "entry", "entries")} to ${to}.`;
  render();
}
function renderReclassify(){
  const R = rcState(), F = R.f, T = R.to, rows = rcRows();
  const acctOpt = (sel, list, none) => `<option value="">${none}</option>` + list.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("");
  const dimOpt = (sel, list, none) => `<option value="">${none}</option>` + list.map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const shown = rows ? rows.slice(0, 500) : [], sel = rows ? rows.filter(r => !R.off.has(r.key)) : [];
  const why = rows ? rcProblem(R, sel) : "";
  const total = sel.reduce((s, r) => s + r.l.d - r.l.c, 0);
  return `<div class="stack">
    <section class="panel stack"><h2>Find lines</h2>
      <p class="hint" style="margin:0">Choose filters to list the lines to move. Lines made automatically (stock, cost of sales, sales tax, intercompany, depreciation), receivables and payables lines, and lines in a closed period can’t be moved here.</p>
      <div class="fields hdr">
        <label>Account<select data-rcf="a">${acctOpt(F.a, postable().filter(a => !a.sub && !a.ic && !a.uf && !a.pp), "Any account")}</select></label>
        <label>From${dateBox(`data-rcf="from"`, F.from)}</label>
        <label>To${dateBox(`data-rcf="to"`, F.to)}</label>
        <label>Location<select data-rcf="loc">${dimOpt(F.loc, books.locations, "Any location")}</select></label>
        <label>Department<select data-rcf="dept">${dimOpt(F.dept, books.departments, "Any department")}</select></label>
        <label>Customer or vendor<select data-rcf="p"><option value="">Anyone</option>${sortByName([...books.parties]).map(p => `<option value="${p.id}" ${p.id === F.p ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
        <label>Text<input data-rcf="q" value="${esc(F.q)}" placeholder="Entry no. or description"></label>
        <label>Amount from<input data-rcf="min" class="amt" inputmode="decimal" value="${esc(F.min)}"></label>
        <label>Amount to<input data-rcf="max" class="amt" inputmode="decimal" value="${esc(F.max)}"></label>
      </div>
    </section>
    ${rows ? `<section class="panel stack"><h2>Move to</h2>
      <div class="fields hdr">
        <label>Account<select data-rct="a">${acctOpt(T.a, rcTargets(), "Keep the account")}</select></label>
        <label>Location<select data-rct="loc">${dimOpt(T.loc, books.locations, "Keep the location")}</select></label>
        <label>Department<select data-rct="dept">${dimOpt(T.dept, books.departments, "Keep the department")}</select></label>
      </div>
      <div class="form-foot"><span class="msg ${why ? "bad" : ""}" id="rc-msg">${esc(why || `${plural(sel.length, "line", "lines")} ticked, net ${NF.format(total / 100)}.`)}</span>
        <button class="btn primary" data-act="rc-go" ${why ? "disabled" : ""}>Move ${plural(sel.length, "line", "lines")}</button></div>
    </section>` : ""}
    ${R.msg ? `<p class="msg ${/^Moved/.test(R.msg) ? "ok" : "bad"}" style="margin:0">${esc(R.msg)}</p>` : ""}
    <section class="panel">
      ${!rows ? emptyState("Choose what to look for", "Pick an account, dates or another filter above to list the lines.", "")
        : !rows.length ? `<p class="hint">No lines that can be moved match.</p>`
        : `<div class="ent-head"><h2>Lines <span class="hint">(${rows.length})</span></h2><button class="btn mini-btn" data-act="rc-all">${R.off.size ? "Tick all" : "Untick all"}</button></div>
        <div class="st-wrap"><table class="aging"><thead><tr><th></th><th>Date</th><th>Entry</th><th class="l">Description</th><th class="l">Account</th><th>Location</th><th>Department</th><th class="amt">Debit</th><th class="amt">Credit</th></tr></thead><tbody>
        ${shown.map(r => `<tr><td><input type="checkbox" data-rc-line="${r.key}" ${R.off.has(r.key) ? "" : "checked"} aria-label="Move line ${r.i + 1} of ${esc(r.e.no)}"></td><td>${fmtDate(r.e.date, true)}</td>
          <td><button class="linkish" data-act="edit" data-id="${r.e.id}">${esc(r.e.inv ? r.e.inv.no : r.e.no)}</button></td><td class="l">${esc(r.l.m || r.e.memo || "")}</td>
          <td class="l">${esc(acctLabel(acctById(r.l.a)))}</td><td>${esc(dimLabel(locById(r.l.loc)))}</td><td>${esc(dimLabel(deptById(r.l.dept)))}</td>
          <td class="amt">${r.l.d ? money(r.l.d) : ""}</td><td class="amt">${r.l.c ? money(r.l.c) : ""}</td></tr>`).join("")}
        </tbody></table></div>${rows.length > shown.length ? `<p class="hint">Showing the first 500 of ${rows.length.toLocaleString()} lines; all ${rows.length.toLocaleString()} are moved unless unticked. Narrow the filters to see the rest.</p>` : ""}`}
    </section>
  </div>`;
}
function rcInput(t){
  const R = rcState();
  if (t.dataset.rcf){ R.f[t.dataset.rcf] = t.value; R.off = new Set(); R.msg = ""; }
  else if (t.dataset.rct){ R.to[t.dataset.rct] = t.value; R.msg = ""; }
  else if (t.dataset.rcLine){ if (t.checked) R.off.delete(t.dataset.rcLine); else R.off.add(t.dataset.rcLine); R.msg = ""; }
  render();
}

/* Merge duplicates */
const MG_TYPES = {customer:"Customers", vendor:"Vendors", item:"Items", account:"Accounts"};
function mgState(){ return ui.mg || (ui.mg = {type:"customer", from:"", into:"", msg:""}); }
function mgChoices(type){
  if (type === "customer" || type === "vendor") return sortByName(partiesOf(type).slice()).map(p => ({id:p.id, label:p.name}));
  if (type === "item") return sortByName(items().slice()).map(x => ({id:x.id, label:`${x.code} ${x.name}`, name:x.name}));
  return postable().map(a => ({id:a.id, label:acctLabel(a)}));
}
// Entries that name "from": [entry, ...].
function mgEntries(type, from){
  const hit = type === "item" ? l => l.item === from : type === "account" ? l => l.a === from : l => l.p === from || l.bc === from;
  return books.entries.filter(e => e.lines.some(hit));
}
function mgRefs(type, from){
  const out = [], add = (n, what) => { if (n) out.push(plural(n, what[0], what[1])); };
  add(mgEntries(type, from).length, ["entry", "entries"]);
  const recLines = (books.recurring || []).filter(r => r.src.lines.some(l => type === "item" ? l.item === from : type === "account" ? l.a === from : l.p === from)).length;
  add(recLines, ["recurring schedule", "recurring schedules"]);
  if (type === "customer" || type === "vendor"){
    add((books.orders || []).filter(o => o.party === from).length, ["quote or order", "quotes and orders"]);
    add(timeLog().filter(t => t.p === from).length, ["time or mileage line", "time and mileage lines"]);
    add((books.bankRules || []).filter(r => r.p === from).length, ["bank rule", "bank rules"]);
    add((books.licensors || []).filter(l => l.vendor === from).length, ["licensor", "licensors"]);
  }
  if (type === "item") add((books.orders || []).filter(o => o.lines.some(l => l.item === from)).length, ["quote or order", "quotes and orders"]);
  if (type === "account"){
    add((books.budgets || []).filter(b => b.lines.some(l => l.a === from)).length, ["budget", "budgets"]);
    add((books.bankRules || []).filter(r => r.acct === from).length, ["bank rule", "bank rules"]);
    add(items().filter(x => [x.inv, x.sales, x.cogs, x.sold].includes(from)).length, ["item", "items"]);
    add((books.fixedAssets || []).filter(x => [x.acct, x.accum, x.exp].includes(from)).length, ["fixed asset", "fixed assets"]);
    add((books.taxRates || []).filter(r => r.acct === from).length, ["sales tax rate", "sales tax rates"]);
  }
  return out;
}
function mgProblem(M){
  const T = M.type, from = M.from, into = M.into;
  if (!from || !into) return "Choose the duplicate to remove and the one to keep.";
  if (from === into) return "Choose two different ones.";
  const ents = mgEntries(T, from), locked = ents.find(e => isLocked(e.date));
  if (locked) return `${locked.inv ? locked.inv.no : locked.no}, dated ${fmtDate(locked.date)}, is in a closed period. Reopen the period in Settings, Calendar, then merge.`;
  if (T === "vendor"){
    const nos = new Set(books.entries.filter(e => e.inv && e.inv.kind === "ap" && e.lines.some(l => l.p === into && subOf(l.a) === "ap")).map(e => e.inv.no));
    const clash = books.entries.find(e => e.inv && e.inv.kind === "ap" && e.lines.some(l => l.p === from && subOf(l.a) === "ap") && nos.has(e.inv.no));
    if (clash) return `Both vendors have a bill numbered ${clash.inv.no}. Bill numbers must be unique per vendor: renumber one of them first.`;
  }
  if (T === "item"){
    const a = itemById(from), b = itemById(into);
    if ((a.inv || "") !== (b.inv || "")) return "The two items use different inventory accounts. Give them the same inventory account first.";
    if ((a.unit || "") !== (b.unit || "")) return `The items are counted in different units (${a.unit || "no unit"} and ${b.unit || "no unit"}). Give them the same unit first.`;
  }
  if (T === "account"){
    const a = acctById(from), b = acctById(into);
    if (a.cat !== b.cat) return `The accounts are in different categories (${CATS[a.cat].label} and ${CATS[b.cat].label}). Only accounts in the same category can be merged; reclassify the lines instead.`;
    for (const k of ["sub", "ic", "uf", "pp"]) if ((a[k] || "") !== (b[k] || "")) return "One of the accounts has a special role (receivables, payables, intercompany, undeposited funds or deposits) and the other doesn’t. They can’t be merged.";
    if (soldAcctIds().has(from) !== soldAcctIds().has(into)) return "One of the accounts holds stock sold and the other doesn’t. They can’t be merged.";
    const recA = (books.recons || []).some(r => r.acct === from), recB = (books.recons || []).some(r => r.acct === into);
    if (recA && recB) return "Both accounts have bank reconciliations. Merging would mix their reconciled balances, so it isn’t allowed.";
  }
  return "";
}
function mgDo(){
  const M = mgState(), why = mgProblem(M); if (why){ M.msg = why; render(); return; }
  const T = M.type, from = M.from, into = M.into;
  const sw = (o, k) => { if (o && o[k] === from) o[k] = into; };
  const fromName = (mgChoices(T).find(c => c.id === from) || {}).label, intoName = (mgChoices(T).find(c => c.id === into) || {}).label;
  if (T === "customer" || T === "vendor"){
    for (const e of books.entries) for (const l of e.lines){ sw(l, "p"); sw(l, "bc"); }
    for (const r of books.recurring || []) for (const l of r.src.lines) sw(l, "p");
    for (const o of books.orders || []) sw(o, "party");
    for (const t of timeLog()) sw(t, "p");
    for (const r of books.bankRules || []) sw(r, "p");
    for (const l of books.licensors || []) sw(l, "vendor");
    const a = partyById(from), b = partyById(into);
    for (const k of ["email", "phone", "bill", "ship", "tin", "terms", "limit"]) if (b[k] == null || b[k] === "") if (a[k] != null && a[k] !== "") b[k] = a[k];
    if (a.cf) b.cf = {...a.cf, ...(b.cf || {})};
    books.parties = books.parties.filter(p => p.id !== from);
  } else if (T === "item"){
    for (const e of books.entries) for (const l of e.lines) sw(l, "item");
    for (const r of books.recurring || []) for (const l of r.src.lines) sw(l, "item");
    for (const o of books.orders || []) for (const l of o.lines) sw(l, "item");
    const a = itemById(from), b = itemById(into);
    if (a.cf) b.cf = {...a.cf, ...(b.cf || {})};
    books.items = books.items.filter(x => x.id !== from);
  } else {
    for (const e of books.entries) for (const l of e.lines){ sw(l, "a"); sw(l, "ia"); }
    for (const r of books.recurring || []) for (const l of r.src.lines) sw(l, "a");
    for (const b of books.budgets || []){
      const keep = [];
      for (const l of b.lines){
        if (l.a !== from){ keep.push(l); continue; }
        const t = b.lines.find(x => x.a === into && x.loc === l.loc && x.dept === l.dept);
        if (t) t.m = t.m.map((v, i) => v + (l.m[i] || 0)); else { l.a = into; keep.push(l); }
      }
      b.lines = keep;
    }
    for (const r of books.bankRules || []) sw(r, "acct");
    for (const x of items()) for (const k of ["inv", "sales", "cogs", "sold"]) sw(x, k);
    for (const x of books.fixedAssets || []) for (const k of ["acct", "accum", "exp"]) sw(x, k);
    for (const x of books.faCats || []) for (const k of ["acct", "accum", "exp"]) sw(x, k);
    for (const r of books.taxRates || []) sw(r, "acct");
    for (const r of books.recons || []) sw(r, "acct");
    for (const o of [books.roySet, books.invDefaults, books.billSet]) if (o) for (const k of Object.keys(o)) sw(o, k);
    const F = books.bankFeeds || {}; if (F[from]){ if (!F[into]) F[into] = F[from]; delete F[from]; }
    const L = books.bankLinks || {}; for (const k of Object.keys(L)) if (k.startsWith(from + "|")){ L[into + k.slice(from.length)] = L[k]; delete L[k]; }
    if (books.faIgnore) books.faIgnore = books.faIgnore.map(k => k.endsWith("|" + from) ? k.slice(0, -from.length) + into : k);
    books.accounts = books.accounts.filter(a => a.id !== from);
  }
  persist();
  ui.mg = {type:T, from:"", into:"", msg:`Merged ${fromName} into ${intoName}.`, ok:true};
  render();
}
function renderMerge(){
  const M = mgState(), list = mgChoices(M.type), why = mgProblem(M), refs = M.from ? mgRefs(M.type, M.from) : [];
  const opt = (sel, skip, none) => `<option value="">${none}</option>` + list.filter(c => c.id !== skip).map(c => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.label)}</option>`).join("");
  // Names that look alike: same words once case, punctuation and "inc", "llc" and the like are left out.
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\b(inc|llc|ltd|co|corp|the|company)\b/g, "").replace(/\s+/g, " ").trim();
  const groups = new Map(); for (const c of list){ const k = norm(c.name || (M.type === "account" ? acctById(c.id).name : c.label)); if (!k) continue; (groups.get(k) || groups.set(k, []).get(k)).push(c); }
  const dupes = [...groups.values()].filter(g => g.length > 1);
  return `<div class="stack">
    <div class="seg sub-tabs" role="group" aria-label="What to merge">${Object.entries(MG_TYPES).map(([k, v]) => `<button class="btn ${M.type === k ? "on" : ""}" data-act="mg-type" data-v="${k}" aria-pressed="${M.type === k}">${v}</button>`).join("")}</div>
    <section class="panel stack"><h2>Merge ${MG_TYPES[M.type].toLowerCase()}</h2>
      <p class="hint" style="margin:0">Everything that names the duplicate (entries, recurring schedules, orders${M.type === "account" ? ", budgets, items, fixed assets, tax rates and bank rules" : M.type === "item" ? "" : ", time and bank rules"}) moves to the one you keep, then the duplicate is deleted. Entries in a closed period can’t change, so a duplicate used there can’t be merged.</p>
      <div class="fields hdr">
        <label><span class="lbl">Duplicate to remove${REQ}</span><select data-mg="from">${opt(M.from, "", "Choose")}</select></label>
        <label><span class="lbl">Keep${REQ}</span><select data-mg="into">${opt(M.into, M.from, "Choose")}</select></label>
      </div>
      ${M.from ? `<p class="hint" style="margin:0">${refs.length ? `Moves ${refs.join(", ")}.` : "Nothing names it yet."}</p>` : ""}
      <div class="form-foot"><span class="msg ${why && M.from && M.into ? "bad" : ""}">${esc(M.from && M.into ? why : "")}</span>
        <button class="btn primary" data-act="mg-go" ${why ? "disabled" : ""} title="Click twice to confirm">Merge</button></div>
    </section>
    ${M.msg ? `<p class="msg ${M.ok ? "ok" : "bad"}" style="margin:0">${esc(M.msg)}</p>` : ""}
    ${dupes.length ? `<section class="panel stack"><h2>Possible duplicates</h2><table class="rat-acct"><tbody>${dupes.slice(0, 30).map(g => `<tr><td class="l">${g.map(c => esc(c.label)).join(" · ")}</td><td class="amt"><button class="btn mini-btn" data-act="mg-pick" data-id="${g[1].id}" data-v="${g[0].id}">Merge these</button></td></tr>`).join("")}</tbody></table></section>` : ""}
  </div>`;
}
