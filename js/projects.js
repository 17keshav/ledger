"use strict";
/* ---------- Projects and job costing (Create, Projects) ----------
   books.projects [{id, code (PRJ-0001), name, p (customer id, optional), status "open"|"closed", start?, end?, budInc?, budCost? (cents), desc?}].
   An entry belongs to one project (e.prj), set on the invoices and bills form, the Journal form and pay runs; all its income and
   expense lines count towards it. Time and mileage lines carry t.prj, and billable bill lines take their bill's project, so the
   invoice that bills them can be started for that project (prjInvoice). prjData() works out income, costs, profit, hours and
   what's still unbilled per project; ui.prj {form, open, msg, st} drives the page. */
const projects = () => books.projects || (books.projects = []);
const prjById = id => id ? projects().find(x => x.id === id) : undefined;
const prjLabel = x => x ? `${x.code} ${x.name}` : "";
function prjNextCode(){ let n = 1; for (const x of projects()){ const m = /^PRJ-(\d+)$/.exec(x.code || ""); if (m) n = Math.max(n, +m[1] + 1); } return "PRJ-" + String(n).padStart(4, "0"); }
function prjState(){ return ui.prj || (ui.prj = {form:null, open:"", msg:"", st:"open"}); }
// A Project drop-down for forms: open projects (for a customer's, when pid is given, plus those with no customer), keeping the current one.
function prjSelect(cur, attrs, pid){
  const list = sortByName(projects().filter(x => x.id === cur || (x.status !== "closed" && (!pid || !x.p || x.p === pid))));
  if (!list.length && !cur) return "";
  return `<label>Project<select ${attrs}><option value="">No project</option>${list.map(x => `<option value="${x.id}" ${x.id === cur ? "selected" : ""}>${esc(prjLabel(x))}${x.status === "closed" ? " (closed)" : ""}</option>`).join("")}</select></label>`;
}
function prjData(){
  const m = new Map(projects().map(x => [x.id, {x, inc:0, cost:0, byAcct:new Map(), entries:[], hours:0, miles:0, timeAmt:0, unbilled:0, unbilledN:0}]));
  for (const e of books.entries){
    const r = e.prj && m.get(e.prj); if (!r) continue;
    let touched = false;
    for (const l of e.lines){
      const a = acctById(l.a); if (!a) continue; const t = CATS[a.cat].t;
      if (t !== "income" && t !== "expense") continue;
      const v = t === "income" ? l.c - l.d : l.d - l.c;
      if (t === "income") r.inc += v; else r.cost += v;
      r.byAcct.set(a.id, (r.byAcct.get(a.id) || 0) + v); touched = true;
    }
    r.entries.push({e, touched});
  }
  for (const t of timeLog()){ const r = t.prj && m.get(t.prj); if (!r) continue; if (t.kind === "time") r.hours += t.qty; else r.miles += t.qty; r.timeAmt += Math.round(t.qty * t.rate); }
  // Unbilled: waiting billable expenses, time and mileage, by project.
  const custs = new Set(); for (const e of books.entries) for (const l of e.lines) if (l.bc) custs.add(l.bc); for (const t of timeLog()) if (t.p) custs.add(t.p);
  for (const pid of custs) for (const w of bxWaiting(pid)){ const r = w.prj && m.get(w.prj); if (r){ r.unbilled += w.amt; r.unbilledN++; } }
  for (const r of m.values()){ r.profit = r.inc - r.cost; r.margin = r.inc ? r.profit / r.inc : null; }
  return m;
}
function prjProblem(F){
  if (!String(F.name || "").trim()) return "Enter the project’s name.";
  const code = String(F.code || "").trim(); if (!code) return "Enter a project code.";
  if (projects().some(x => x.id !== F.id && keyOf(x.code) === keyOf(code))) return `Another project already uses the code ${code}.`;
  for (const k of ["budInc", "budCost"]) if (String(F[k] || "").trim() && isNaN(parseAmt(F[k]))) return "Budgets must be amounts, or blank.";
  if (F.start && F.end && F.end < F.start) return "The end date is before the start date.";
  return "";
}
function prjSave(){
  const P = prjState(), F = P.form; if (!F) return;
  const why = prjProblem(F); if (why){ P.msg = why; render(); return; }
  const row = {id:F.id || "j" + uid(), code:F.code.trim(), name:F.name.trim(), status:F.status || "open"};
  if (F.p) row.p = F.p; if (F.start) row.start = F.start; if (F.end) row.end = F.end; if (F.desc.trim()) row.desc = F.desc.trim();
  for (const k of ["budInc", "budCost"]){ const v = parseAmt(F[k]); if (String(F[k] || "").trim() && v) row[k] = v; }
  const list = projects(), i = list.findIndex(x => x.id === row.id);
  if (i >= 0) list[i] = row; else list.push(row);
  P.form = null; P.open = row.id; P.msg = `Saved project ${row.code} ${row.name}.`;
  persist(); render();
}
function prjUsed(id){ return books.entries.some(e => e.prj === id) || timeLog().some(t => t.prj === id); }
function prjDel(id){
  if (prjUsed(id)) return;
  books.projects = projects().filter(x => x.id !== id);
  const P = prjState(); if (P.open === id) P.open = ""; P.msg = "Deleted the project.";
  persist(); render();
}
function prjEdit(id){
  const x = prjById(id), P = prjState();
  P.form = x ? {id:x.id, code:x.code, name:x.name, p:x.p || "", status:x.status || "open", start:x.start || "", end:x.end || "", desc:x.desc || "", budInc:x.budInc ? centsToInput(x.budInc) : "", budCost:x.budCost ? centsToInput(x.budCost) : ""}
    : {id:null, code:prjNextCode(), name:"", p:"", status:"open", start:TODAY, end:"", desc:"", budInc:"", budCost:""};
  P.msg = ""; render(); foFocus("#prj-form");
}
// Starts an invoice to the project's customer with its waiting expenses, time and mileage.
function prjInvoice(id){
  const x = prjById(id); if (!x || !partyById(x.p)) return;
  ui.doc = newDoc("ar", x.p); ui.doc.prj = id; ui.docDone = "";
  const n = bxAdd(ui.doc, bxWaiting(x.p, ui.doc).map(w => w.key));
  ui.docDone = n ? `Added ${plural(n, "billable line", "billable lines")} for ${prjLabel(x)}. Check them, then save the invoice.` : "";
  go("documents");
}
const prjBar = (used, of) => { if (!of) return ""; const pct = used / of, w = Math.max(0, Math.min(1, pct)) * 100;
  return `<div class="prj-bar" title="${Math.round(pct * 100)}% of the budget"><span style="width:${w}%" class="${pct > 1 ? "over" : pct > .9 ? "near" : ""}"></span></div>`; };
function prjForm(F){
  const why = prjProblem(F);
  return `<section class="panel stack" id="prj-form"><h2>${F.id ? "Change project" : "New project"}</h2>
    <div class="fields hdr">
      <label><span class="lbl">Code${REQ}</span><input data-pj="code" value="${esc(F.code)}"></label>
      <label class="wide"><span class="lbl">Name${REQ}</span><input data-pj="name" value="${esc(F.name)}" placeholder="For example, Dallas store fit-out"></label>
      <label>Customer<select data-pj="p"><option value="">None</option>${pickParties("customer", F.p).map(c => `<option value="${c.id}" ${c.id === F.p ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
      <label>Status<select data-pj="status"><option value="open" ${F.status !== "closed" ? "selected" : ""}>Open</option><option value="closed" ${F.status === "closed" ? "selected" : ""}>Closed</option></select></label>
      <label>Start${dateBox(`data-pj="start"`, F.start)}</label>
      <label>End${dateBox(`data-pj="end"`, F.end)}</label>
      <label>Income budget<input data-pj="budInc" class="amt" inputmode="decimal" value="${esc(F.budInc)}" placeholder="None"></label>
      <label>Cost budget<input data-pj="budCost" class="amt" inputmode="decimal" value="${esc(F.budCost)}" placeholder="None"></label>
      <label class="wide">Description<input data-pj="desc" value="${esc(F.desc)}"></label>
    </div>
    <div class="form-foot"><span class="msg ${why ? "bad" : ""}" id="prj-msg">${esc(why)}</span><button class="btn" data-act="prj-cancel">Cancel</button><button class="btn primary" data-act="prj-save" id="prj-save" ${why ? "disabled" : ""}>Save</button></div>
  </section>`;
}
function prjDetail(r){
  const x = r.x, c = partyById(x.p), tile = (k, v, sub) => `<div class="prj-tile"><span class="hint">${k}</span><strong>${v}</strong>${sub ? `<span class="hint">${sub}</span>` : ""}</div>`;
  const accts = [...r.byAcct].map(([id, v]) => ({a:acctById(id), v})).filter(o => o.a && o.v).sort((p, q) => p.a.code.localeCompare(q.a.code));
  const inc = accts.filter(o => CATS[o.a.cat].t === "income"), exp = accts.filter(o => CATS[o.a.cat].t === "expense");
  const acctRows = (list, label, tot) => list.length ? `<tr class="grp"><td class="l" colspan="2"><strong>${label}</strong></td></tr>${list.map(o => `<tr><td class="l">${esc(acctLabel(o.a))}</td><td class="amt">${money(o.v)}</td></tr>`).join("")}<tr class="sub"><td class="l">Total ${label.toLowerCase()}</td><td class="amt">${money(tot)}</td></tr>` : "";
  const ents = r.entries.slice().reverse().slice(0, 100);
  const logs = timeLog().filter(t => t.prj === x.id).slice().reverse();
  return `<section class="panel stack" id="prj-detail">
    <div class="ent-head"><h2>${esc(prjLabel(x))} ${x.status === "closed" ? stPill("Closed", "muted") : stPill("Open", "ok")}</h2>
      <span class="row" style="gap:6px">${r.unbilled && c ? `<button class="btn primary" data-act="prj-inv" data-id="${x.id}">Invoice unbilled ${money(r.unbilled)}</button>` : ""}<button class="btn" data-act="prj-edit" data-id="${x.id}">Change</button><button class="btn" data-act="prj-close">Close panel</button></span></div>
    <p class="hint" style="margin:0">${c ? `For ${esc(c.name)}. ` : ""}${x.start ? `${fmtDate(x.start)}${x.end ? ` to ${fmtDate(x.end)}` : " onwards"}. ` : ""}${esc(x.desc || "")}</p>
    <div class="prj-tiles">${tile("Income", money(r.inc), x.budInc ? `of ${money(x.budInc)} budget${prjBar(r.inc, x.budInc)}` : "")}${tile("Costs", money(r.cost), x.budCost ? `of ${money(x.budCost)} budget${prjBar(r.cost, x.budCost)}` : "")}
      ${tile("Profit", money(r.profit), r.margin != null ? `${(r.margin * 100).toFixed(1)}% margin` : "")}${tile("Time logged", `${fmtQty(r.hours)} h`, r.miles ? `${fmtQty(r.miles)} miles` : "")}${tile("Unbilled", money(r.unbilled), r.unbilledN ? plural(r.unbilledN, "line", "lines") : "")}</div>
    ${accts.length ? `<table class="rat-acct"><tbody>${acctRows(inc, "Income", r.inc)}${acctRows(exp, "Costs", r.cost)}<tr class="total"><td class="l"><strong>Profit</strong></td><td class="amt"><strong>${money(r.profit)}</strong></td></tr></tbody></table>` : `<p class="hint" style="margin:0">No income or costs yet. Choose this project on invoices, bills, journal entries or pay runs.</p>`}
    ${ents.length ? `<h3>Entries <span class="hint">(${r.entries.length})</span></h3><div class="st-wrap"><table class="aging"><thead><tr><th>Date</th><th class="l">Entry</th><th class="l">Description</th><th class="amt">Amount</th></tr></thead><tbody>
      ${ents.map(({e}) => `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="linkish" data-act="edit" data-id="${e.id}">${esc(e.inv ? `${e.inv.kind === "ar" ? "Invoice" : "Bill"} ${e.inv.no}` : e.cn ? e.cn.no : e.pr ? `Pay run ${e.pr.no}` : e.no)}</button></td><td class="l">${esc(e.memo || "")}</td><td class="amt">${money(entryAmt(e))}</td></tr>`).join("")}</tbody></table></div>` : ""}
    ${logs.length ? `<h3>Time and mileage <span class="hint">(${logs.length})</span></h3><table class="rat-acct"><tbody>${logs.slice(0, 50).map(t => `<tr><td>${fmtDate(t.date, true)}</td><td class="l">${t.kind === "time" ? "Time" : "Mileage"} ${esc(t.desc || "")}</td><td class="amt">${fmtQty(t.qty)} ${t.kind === "time" ? "h" : "mi"}</td><td class="amt">${money(Math.round(t.qty * t.rate))}</td></tr>`).join("")}</tbody></table>` : ""}
  </section>`;
}
function renderProjects(){
  const P = prjState(), D = prjData(), all = [...D.values()];
  const list = all.filter(r => !P.st || (P.st === "open" ? r.x.status !== "closed" : r.x.status === "closed")).sort((a, b) => (a.x.code || "").localeCompare(b.x.code || "", undefined, {numeric:true}));
  const open = P.open && D.get(P.open);
  const tot = list.reduce((s, r) => ({inc:s.inc + r.inc, cost:s.cost + r.cost, unb:s.unb + r.unbilled}), {inc:0, cost:0, unb:0});
  const rows = list.map(r => { const x = r.x, c = partyById(x.p), used = prjUsed(x.id);
    return `<tr class="${P.open === x.id ? "on" : ""}"><td class="l"><button class="linkish" data-act="prj-open" data-id="${x.id}">${esc(x.code)}</button></td><td class="l">${esc(x.name)}</td><td class="l">${esc(c ? c.name : "")}</td>
      <td class="amt">${money(r.inc)}</td><td class="amt">${money(r.cost)}${x.budCost ? prjBar(r.cost, x.budCost) : ""}</td><td class="amt">${money(r.profit)}</td><td class="amt">${r.margin != null ? (r.margin * 100).toFixed(1) + "%" : "–"}</td>
      <td class="amt">${fmtQty(r.hours)}</td><td class="amt">${r.unbilled ? money(r.unbilled) : ""}</td><td>${x.status === "closed" ? stPill("Closed", "muted") : stPill("Open", "ok")}</td>
      <td>${rowMenu(`<button class="btn mini-btn" data-act="prj-open" data-id="${x.id}">Open</button>`, [rmItem("prj-edit", x.id, "Change"), r.unbilled && c ? rmItem("prj-inv", x.id, "Invoice unbilled") : "", used ? "" : rmItem("prj-del", x.id, "Delete", "", "danger")], `More actions for ${x.name}`)}</td></tr>`; }).join("");
  return `<div class="stack">
    ${P.msg ? `<p class="msg ok" style="margin:0">${esc(P.msg)}</p>` : ""}
    ${P.form ? prjForm(P.form) : ""}
    ${open ? prjDetail(open) : ""}
    <section class="panel">
      <div class="ent-head"><h2>Projects <span class="hint">(${list.length})</span></h2>
        <select data-pjf="st" aria-label="Status"><option value="open" ${P.st === "open" ? "selected" : ""}>Open</option><option value="closed" ${P.st === "closed" ? "selected" : ""}>Closed</option><option value="" ${!P.st ? "selected" : ""}>All</option></select></div>
      ${list.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th>Code</th><th class="l">Name</th><th class="l">Customer</th><th class="amt">Income</th><th class="amt">Costs</th><th class="amt">Profit</th><th class="amt">Margin</th><th class="amt">Hours</th><th class="amt">Unbilled</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr class="total"><td class="l" colspan="3">Total</td><td class="amt">${money(tot.inc)}</td><td class="amt">${money(tot.cost)}</td><td class="amt">${money(tot.inc - tot.cost)}</td><td></td><td></td><td class="amt">${tot.unb ? money(tot.unb) : ""}</td><td></td><td></td></tr></tfoot></table></div>`
      : all.length ? `<p class="hint">No ${P.st === "closed" ? "closed" : "open"} projects.</p>` : emptyState("No projects yet", "A project gathers the invoices, bills, journal entries, pay runs, time and mileage for one job, so you can see what it earned and what it cost.", `<button class="btn primary" data-act="prj-new">New project</button>`)}
    </section>
  </div>`;
}
function prjInput(t, typing){
  const P = prjState();
  if (t.dataset.pjf){ P.st = t.value; render(); return; }
  const F = P.form; if (!F) return;
  F[t.dataset.pj] = t.value; P.msg = "";
  if (typing){ const m = $("#prj-msg"), b = $("#prj-save"), why = prjProblem(F); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; return; }
  render();
}
