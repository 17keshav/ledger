"use strict";
/* ---------- Allocation schedules (Create, Allocations) ----------
   books.allocs [{id, code (ALC-0001), name, accts [account ids: the pool], loc, dept (where the pool sits), method "pct"|"head",
   targets [{loc, dept, pct}] (pct: percentages adding up to 100), start (date: the first fiscal period it runs for), off?}].
   For each fiscal period from start that has ended, alcRun moves the pool's activity for that period (each account's debits less
   credits at the pool's location and department, leaving out this allocation's own lines) to the targets: one entry per period
   end (e.alc = period end; lines carry alc = the allocation id), crediting the pool and debiting each target its share, on the
   same accounts. "head" shares by active employees' location and department (Payroll), worked out when it runs. Targets at
   other locations get intercompany lines, so each location still balances. */
const allocs = () => books.allocs || (books.allocs = []);
const alcById = id => allocs().find(a => a.id === id);
function alcNextCode(){ const n = allocs().reduce((m, a) => { const x = /^ALC-(\d+)$/.exec(a.code || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "ALC-" + String(n + 1).padStart(4, "0"); }
// Shares [{loc, dept, w}] with weights adding up to 1, or [] when there are none.
function alcShares(A){
  if (A.method === "head"){
    const m = new Map(); for (const e of employees()) if (!e.inactive && e.loc && e.dept){ const k = e.loc + "|" + e.dept; m.set(k, (m.get(k) || 0) + 1); }
    const n = [...m.values()].reduce((t, v) => t + v, 0);
    return n ? [...m.entries()].map(([k, v]) => { const [loc, dept] = k.split("|"); return {loc, dept, w:v / n}; }) : [];
  }
  const tot = A.targets.reduce((t, x) => t + (+x.pct || 0), 0);
  return tot ? A.targets.filter(x => +x.pct > 0).map(x => ({loc:x.loc, dept:x.dept, w:+x.pct / tot})) : [];
}
// The pool's activity per account in one period, before this allocation.
function alcPool(A, p){
  const set = new Set(A.accts), m = new Map();
  for (const e of books.entries){ if (e.date < p.start || e.date > p.end) continue;
    for (const l of e.lines) if (set.has(l.a) && l.loc === A.loc && l.dept === A.dept && l.alc !== A.id) m.set(l.a, (m.get(l.a) || 0) + l.d - l.c); }
  return m;
}
// Run for a period: its entry exists, or there was nothing to allocate (A.none lists those period ends).
const alcPosted = (A, end) => (A.none || []).includes(end) || books.entries.some(e => e.alc === end && e.lines.some(l => l.alc === A.id));
// Fiscal periods ended (by asOf) since the allocation's start and not yet run.
function alcDue(asOf = TODAY){
  const out = new Map();
  for (const A of allocs()){
    if (A.off || !A.start) continue;
    const a = monthAt(A.start);
    for (let k = 0, p = a.m; p.end <= asOf && k < 240; k++, p = monthMove(a, k)) if (!alcPosted(A, p.end)){ if (!out.has(p.end)) out.set(p.end, {p, list:[]}); out.get(p.end).list.push(A); }
  }
  return [...out.values()].sort((x, y) => x.p.end.localeCompare(y.p.end));
}
// The lines one allocation posts for a period, or {err}.
function alcLines(A, p){
  const shares = alcShares(A); if (!shares.length) return {err:`${A.code} has nowhere to allocate to${A.method === "head" ? ": no active employees have a location and department" : ""}.`};
  const lines = [];
  for (const [a, v] of alcPool(A, p)){
    if (!v) continue;
    const amt = Math.abs(v), debitPool = v < 0, tag = {alc:A.id, m:`${A.code} ${A.name}`};
    lines.push({a, d:debitPool ? amt : 0, c:debitPool ? 0 : amt, loc:A.loc, dept:A.dept, ...tag});
    let left = amt;
    shares.forEach((s, i) => { const part = i === shares.length - 1 ? left : Math.round(amt * s.w); left -= part; if (part) lines.push({a, d:debitPool ? 0 : part, c:debitPool ? part : 0, loc:s.loc, dept:s.dept, ...tag}); });
  }
  return {lines};
}
function alcRun(){
  const S = alcState(); let made = 0, locked = 0, total = 0; const errs = [];
  for (const g of alcDue()){
    if (isLocked(g.p.end)){ locked++; continue; }
    const lines = [];
    const ran = [];
    for (const A of g.list){ const r = alcLines(A, g.p); if (r.err){ errs.push(r.err); continue; } ran.push(A); lines.push(...r.lines); total += r.lines.filter(l => l.loc === A.loc && l.dept === A.dept && l.alc === A.id).reduce((t, l) => t + l.c - l.d, 0); }
    const pairs = icPairs(lines);
    if (pairs.length){ const rec = icAcct("rec"), pay = icAcct("pay"); if (!rec || !pay){ errs.push("An allocation moves amounts between locations. Add intercompany accounts on the Accounts tab first."); continue; } lines.push(...icLines(pairs, rec.id, pay.id)); }
    // An allocation with nothing in its pool that period is marked as run without an entry.
    for (const A of ran) if (!lines.some(l => l.alc === A.id)) (A.none ||= []).push(g.p.end);
    if (lines.length){ books.entries.push({id:uid(), no:nextJeNo(), date:g.p.end, memo:`Allocations, period ending ${fmtDate(g.p.end)}`, lines, alc:g.p.end}); made++; }
    else if (ran.length) made++;
  }
  if (made){ sortEntries(books.entries); persist(); }
  S.msg = (made ? `Ran allocations for ${plural(made, "period", "periods")}, moving ${NF.format(Math.abs(total) / 100)} in all.` : locked ? "Everything due is in the closed period." : "Nothing is due.") + (locked && made ? ` ${plural(locked, "period is", "periods are")} in the closed period and weren’t run.` : "") + (errs.length ? " " + [...new Set(errs)].join(" ") : "");
  S.bad = !made || errs.length > 0;
  render();
}
const alcState = () => (ui.x ||= {}).alc || (ui.x.alc = {form:null, msg:"", bad:false});
function alcNew(){ const d = bkDefaultDims(); return {id:"", code:alcNextCode(), name:"", accts:[], loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, method:"pct", targets:[{loc:"", dept:"", pct:""}, {loc:"", dept:"", pct:""}], start:monthAt(TODAY).m.start}; }
const alcToForm = A => ({...A, accts:[...A.accts], targets:[...A.targets.map(t => ({...t, pct:String(t.pct)})), {loc:"", dept:"", pct:""}]});
function alcCheck(f){
  if (!String(f.name).trim()) return "Name the allocation, such as “Rent by department”.";
  if (!f.accts.length) return "Tick the accounts to allocate.";
  if (!locById(f.loc) || !deptById(f.dept)) return "Choose the location and department the costs are in now.";
  if (!f.start) return "Pick the first period to run it for.";
  if (allocs().some(a => a.id !== f.id && keyOf(a.code) === keyOf(f.code))) return `Code ${f.code} is already used.`;
  if (f.method === "pct"){
    const t = f.targets.filter(x => x.loc || x.dept || String(x.pct).trim());
    if (!t.length) return "Add where the costs go, with a percentage for each.";
    for (const [i, x] of t.entries()){ if (!locById(x.loc) || !deptById(x.dept)) return `Target ${i + 1}: choose a location and department.`; const p = Number(String(x.pct).replace(/%/g, "")); if (!(p > 0)) return `Target ${i + 1}: enter a percentage more than zero.`; }
    const sum = t.reduce((s, x) => s + Number(String(x.pct).replace(/%/g, "")), 0); if (Math.abs(sum - 100) > 0.0001) return `The percentages add up to ${Math.round(sum * 100) / 100}%. Make them add up to 100%.`;
    if (new Set(t.map(x => x.loc + "|" + x.dept)).size !== t.length) return "Two targets have the same location and department. Combine them.";
  } else if (!alcShares({method:"head"}).length) return "No active employees have a location and department yet. Add them under Payroll, or share by percentages.";
  return "";
}
function alcSave(){
  const S = alcState(), f = S.form; if (!f) return;
  const err = alcCheck(f); if (err){ f.msg = err; render(); return; }
  const old = f.id ? alcById(f.id) : null;
  const rec = {id:old ? old.id : uid(), code:f.code, name:String(f.name).trim(), accts:[...f.accts], loc:f.loc, dept:f.dept, method:f.method, start:f.start,
    targets:f.method === "pct" ? f.targets.filter(x => x.loc && x.dept && String(x.pct).trim()).map(x => ({loc:x.loc, dept:x.dept, pct:Number(String(x.pct).replace(/%/g, ""))})) : [], ...(f.off ? {off:true} : {}), ...(old && old.none ? {none:old.none} : {})};
  if (old){ for (const k of Object.keys(old)) delete old[k]; Object.assign(old, rec); } else allocs().push(rec);
  S.form = null; S.msg = `${old ? "Saved" : "Added"} ${rec.code} ${rec.name}.`; S.bad = false; persist(); render();
}
X.attention.push(att => { const d = alcDue(); if (d.length) att.push(["go:allocations", `Allocations are due for ${plural(d.length, "period", "periods")}`, null]); });
function alcFormHtml(){
  const f = alcState().form, cats = ["exp-op", "exp-cogs", "exp-oth", "income-rev", "income-oth"];
  const accts = postable().filter(a => cats.includes(baseCat(a.cat)));
  const prev = f.accts.length && locById(f.loc) && deptById(f.dept) ? (() => { const p = monthMove(monthAt(TODAY), -1), m = alcPool({...f, id:f.id || "-"}, p); return {p, amt:[...m.values()].reduce((t, v) => t + v, 0)}; })() : null;
  const shares = f.method === "head" ? alcShares({method:"head"}) : [];
  return `<section class="panel stack" id="alc-form"><h2>${f.id ? `Change ${esc(f.code)}` : "New allocation"}</h2>
    <p class="hint" style="margin:0">Each fiscal period, the activity on these accounts at one location and department (the pool) is moved to others, by percentages or by headcount. Good for rent, utilities, IT or management costs kept in one place and shared out.</p>
    <div class="fields hdr">
      <label><span class="lbl">Code${REQ}</span><input data-alc="code" value="${esc(f.code)}"></label>
      <label class="wide" style="grid-column:span 2"><span class="lbl">Name${REQ}</span><input data-alc="name" value="${esc(f.name)}" placeholder="Rent by department"></label>
      <label><span class="lbl">Pool location${REQ}</span><select data-alc="loc">${dimOptions(books.locations, f.loc, "location")}</select></label>
      <label><span class="lbl">Pool department${REQ}</span><select data-alc="dept">${dimOptions(books.departments, f.dept, "department")}</select></label>
      <label><span class="lbl">First period${REQ}</span>${dateBox(`data-alc="start"`, f.start)}</label>
      <label><span class="lbl">Share by${REQ}</span><select data-alc="method"><option value="pct" ${f.method === "pct" ? "selected" : ""}>Percentages</option><option value="head" ${f.method === "head" ? "selected" : ""}>Headcount (active employees)</option></select></label>
      ${f.id ? `<label class="check" style="align-self:end"><input type="checkbox" data-alc-off ${f.off ? "checked" : ""}> Paused</label>` : ""}
    </div>
    <div><span class="lbl">Accounts in the pool${REQ}</span><div class="role-pages">${accts.map(a => `<label class="check"><input type="checkbox" data-alc-a="${a.id}" ${f.accts.includes(a.id) ? "checked" : ""}> ${esc(acctLabel(a))}</label>`).join("")}</div></div>
    ${prev ? `<p class="hint" style="margin:0">Last period (${fmtDate(prev.p.start, true)} to ${fmtDate(prev.p.end, true)}) the pool held ${NF.format(prev.amt / 100)}.</p>` : ""}
    ${f.method === "pct" ? `<div class="st-wrap"><table class="lines"><thead><tr><th>Location</th><th>Department</th><th class="amt">Share %</th><th></th></tr></thead><tbody>${f.targets.map((t, i) => `<tr>
      <td><select data-alct="loc" data-i="${i}" aria-label="Location, target ${i + 1}">${dimOptions(books.locations, t.loc, "location")}</select></td><td><select data-alct="dept" data-i="${i}" aria-label="Department, target ${i + 1}">${dimOptions(books.departments, t.dept, "department")}</select></td>
      <td class="amt"><input class="amt" data-alct="pct" data-i="${i}" value="${esc(t.pct)}" inputmode="decimal" style="width:6em" aria-label="Share, target ${i + 1}"></td><td><button class="x" data-act="alc-t-del" data-i="${i}" aria-label="Remove target ${i + 1}">×</button></td></tr>`).join("")}</tbody>
      <tfoot><tr><td colspan="2"><button class="btn mini-btn" data-act="alc-t-add">Add a target</button></td><td class="amt" id="alc-sum">${Math.round(f.targets.reduce((s, x) => s + (Number(String(x.pct).replace(/%/g, "")) || 0), 0) * 100) / 100}%</td><td></td></tr></tfoot></table></div>`
      : `<p class="hint" style="margin:0">${shares.length ? `Shared now as: ${shares.map(s => `${esc(dimLabel(locById(s.loc)))} / ${esc(dimLabel(deptById(s.dept)))} ${Math.round(s.w * 1000) / 10}%`).join(", ")}. Worked out again each time it runs.` : "No active employees have a location and department yet."}</p>`}
    <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="alc-cancel">Cancel</button><button class="btn primary" data-act="alc-save">Save allocation</button></div>
  </section>`;
}
function renderAllocations(){
  const S = alcState(), list = allocs().slice().sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric:true})), due = alcDue();
  const lastRun = A => books.entries.reduce((d, e) => e.alc && e.lines.some(l => l.alc === A.id) && e.alc > d ? e.alc : d, "");
  const rows = list.map(A => `<tr><td class="l">${esc(A.code)}</td><td class="l">${esc(A.name)}<div class="hint">${esc(A.accts.map(id => acctLabel(acctById(id))).join(", "))}</div></td>
    <td class="l">${esc(dimLabel(locById(A.loc)))} / ${esc(dimLabel(deptById(A.dept)))}</td><td class="l">${A.method === "head" ? "Headcount" : esc(A.targets.map(t => `${dimLabel(deptById(t.dept))} ${t.pct}%`).join(", "))}</td>
    <td>${lastRun(A) ? fmtDate(lastRun(A), true) : "–"}</td><td>${A.off ? stPill("Paused", "muted") : due.some(g => g.list.includes(A)) ? stPill("Due", "warn") : stPill("Up to date", "ok")}</td>
    <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="alc-edit" data-id="${A.id}">Edit</button>`, [rmItem("alc-del", A.id, "Delete", "", "danger")])}</td></tr>`).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.form ? alcFormHtml() : ""}
    ${due.length ? `<section class="panel row" style="justify-content:space-between"><span>Allocations are due for ${plural(due.length, "period", "periods")}, through ${fmtDate(due[due.length - 1].p.end)}. Run them once the period’s costs are in.</span><button class="btn primary" data-act="alc-run">Run allocations</button></section>` : ""}
    <section class="panel stack"><h2>Allocations</h2>
      ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Code</th><th class="l">Name and accounts</th><th class="l">Pool</th><th class="l">Shared to</th><th>Last run</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No allocations yet", "Share costs kept in one location and department, such as rent or IT, across the others each period, by percentages or headcount.", `<button class="btn primary" data-act="alc-new">New allocation</button>`)}
    </section>
  </div>`;
}
X.view["allocations"] = renderAllocations;
X.pageActs["allocations"] = b => alcState().form ? "" : b("alc-new", "New allocation", true);
X.forms.push(() => { const S = ui.x && ui.x.alc; return S && S.form ? [["allocation", S.form]] : []; });
const alcF = () => ui.x && ui.x.alc && ui.x.alc.form;
X.input.push(t => {
  const f = alcF(); if (!f) return false;
  if (t.dataset.alc){ f[t.dataset.alc] = t.value; return true; }
  if (t.dataset.alct){ const x = f.targets[+t.dataset.i]; if (x) x[t.dataset.alct] = t.value; if (t.dataset.alct === "pct"){ const el = $("#alc-sum"); if (el) el.textContent = Math.round(f.targets.reduce((s, x) => s + (Number(String(x.pct).replace(/%/g, "")) || 0), 0) * 100) / 100 + "%"; } return true; }
  return false;
});
X.change.push(t => {
  const f = alcF(); if (!f) return false;
  if (t.dataset.alc){ f[t.dataset.alc] = t.value; if (["method", "loc", "dept"].includes(t.dataset.alc)) render(); return true; }
  if (t.dataset.alcA){ f.accts = f.accts.filter(x => x !== t.dataset.alcA); if (t.checked) f.accts.push(t.dataset.alcA); render(); return true; }
  if (t.hasAttribute("data-alc-off")){ f.off = t.checked; return true; }
  if (t.dataset.alct){ const i = +t.dataset.i, x = f.targets[i]; if (x) x[t.dataset.alct] = t.value; if (i === f.targets.length - 1 && x.loc && x.dept){ f.targets.push({loc:"", dept:"", pct:""}); render(); } return true; }
  return false;
});
X.act["alc-new"] = () => { const S = alcState(); S.form = alcNew(); S.msg = ""; render(); foFocus("#alc-form"); };
X.act["alc-edit"] = b => { const S = alcState(), A = alcById(b.dataset.id); if (!A) return; S.form = alcToForm(A); S.msg = ""; render(); foFocus("#alc-form"); };
X.act["alc-cancel"] = () => { alcState().form = null; render(); };
X.act["alc-save"] = alcSave;
X.act["alc-run"] = alcRun;
X.act["alc-t-add"] = () => { const f = alcF(); if (f){ f.targets.push({loc:"", dept:"", pct:""}); render(); } };
X.act["alc-t-del"] = b => { const f = alcF(); if (!f) return; f.targets.splice(+b.dataset.i, 1); if (!f.targets.length) f.targets.push({loc:"", dept:"", pct:""}); render(); };
X.act["alc-del"] = b => {
  if (!armed(b)) return; const S = alcState(), A = alcById(b.dataset.id); if (!A) return;
  if (books.entries.some(e => e.alc && e.lines.some(l => l.alc === A.id))){ S.msg = `${A.code} has already run. Pause it instead (Edit, Paused), or delete its entries first.`; S.bad = true; render(); return; }
  books.allocs = allocs().filter(x => x !== A); S.msg = `Deleted ${A.code}.`; S.bad = false; persist(); render();
};
