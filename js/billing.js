"use strict";
/* ---------- Billable expenses, time and mileage, and custom fields ----------
   Billable expenses: an account line on a bill can be billable to a customer: bc (customer id), bm (markup %), bid (its id).
   Time and mileage: books.timeLog [{id, date, p (customer), kind "time"|"miles", qty, rate (cents per hour or mile), desc,
   bill (billable), je? (the entry mileage was expensed in)}]; default rates and accounts in books.billSet
   {timeRate, mileRate, exp, time (income accounts), mileExp}.
   Both wait for their customer (bxWaiting) until an invoice line names them: bfrom = a bill line's bid, tl = a log id.
   Removing that line, or deleting the invoice, puts them back.
   Custom fields: books.customFields [{id, name, on "doc"|"customer"|"vendor"|"item", pdf}]; values in e.cf, p.cf, x.cf. */
const billSet = () => books.billSet || (books.billSet = {});
function acctEnsure(name, cat){
  let a = postable().find(x => keyOf(x.name) === keyOf(name) && baseCat(x.cat) === cat); if (a) return a;
  const code = nextCode(cat), parent = books.accounts.find(h => h.header && secOf(h.cat) === secOf(cat) && baseCat(h.cat) === cat);
  let id = "a" + code; if (books.accounts.some(x => x.id === id)) id = "a" + uid();
  a = {id, code, name, cat, ...(parent ? {parent:parent.id} : {})};
  books.accounts.push(a);
  return a;
}
// The income account each kind of billable line goes to.
function bxAcct(kind){
  const S = billSet(), k = kind === "time" ? "time" : "exp";
  if (acctById(S[k]) && !acctById(S[k]).header) return acctById(S[k]);
  return acctEnsure(kind === "time" ? "Service income" : "Reimbursed expenses", "income-rev");
}
const timeLog = () => books.timeLog || (books.timeLog = []);
// Bill lines and log ids already on an invoice: {key: invoice entry}.
function bxUsed(exceptId){
  const m = new Map();
  for (const e of books.entries){ if (e.id === exceptId || !e.inv || e.inv.kind !== "ar") continue; for (const l of e.lines){ if (l.bfrom) m.set(l.bfrom, e); if (l.tl) m.set(l.tl, e); } }
  return m;
}
function bxWaiting(pid, D){
  const used = bxUsed(D && D.id), inD = new Set(); if (D) for (const r of D.lines){ if (r.bfrom) inD.add(r.bfrom); if (r.tl) inD.add(r.tl); }
  const out = [];
  if (!pid) return out;
  for (const e of books.entries){
    if (!e.inv || e.inv.kind !== "ap" || e.revOf || !e.lines.some(l => l.bc === pid)) continue;
    if (reversalsOf(e.id).length) continue;
    const vendor = partyById((e.lines.find(l => subOf(l.a) === "ap" && l.p) || {}).p);
    for (const l of e.lines){
      if (l.bc !== pid || !l.bid || used.has(l.bid)) continue;
      const cost = l.d - l.c, mk = +l.bm || 0, a = acctById(l.a);
      out.push({key:l.bid, kind:"exp", prj:e.prj || "", date:e.date, desc:l.m || (a ? a.name : "Expense"), cost, mk, amt:Math.round(cost * (1 + mk / 100)), e, vendor, added:inD.has(l.bid)});
    }
  }
  for (const t of timeLog()) if (t.p === pid && t.bill && !used.has(t.id)) out.push({key:t.id, kind:t.kind, prj:t.prj || "", date:t.date, desc:t.desc || (t.kind === "time" ? "Time" : "Mileage"), qty:t.qty, rate:t.rate, amt:Math.round(t.qty * t.rate), added:inD.has(t.id)});
  // An invoice for a project lists only that project's lines and those with no project.
  return out.filter(w => !D || !D.prj || !w.prj || w.prj === D.prj).sort((a, b) => a.date.localeCompare(b.date));
}
// Adds waiting expenses and time to an invoice form, before its trailing blank line.
function bxAdd(D, keys){
  const want = new Set(keys), list = bxWaiting(D.party, D).filter(w => want.has(w.key) && !w.added);
  const rows = list.map(w => {
    const base = {t:"", a:bxAcct(w.kind).id, loc:D.loc, dept:D.dept};
    if (w.kind === "exp") return {...base, desc:`${w.desc}${w.vendor ? `, ${w.vendor.name}` : ""}, ${fmtDate(w.date)}`, q:"1", p:centsToInput(w.amt), bfrom:w.key};
    return {...base, desc:`${w.kind === "miles" ? "Mileage: " : ""}${w.desc}, ${fmtDate(w.date)}`, q:String(w.qty), p:centsToInput(w.rate), tl:w.key};
  });
  let at = D.lines.length;
  while (at > 0){ const r = D.lines[at - 1]; if (String(r.t).trim() || r.a || String(r.p).trim() || String(r.desc).trim()) break; at--; }
  D.lines.splice(at, 0, ...rows);
  const pj = [...new Set(list.map(w => w.prj))]; if (!D.prj && pj.length === 1 && pj[0] && prjById(pj[0])) D.prj = pj[0];
  if (!D.lines.length || D.lines[D.lines.length - 1] !== undefined && (D.lines[D.lines.length - 1].a || D.lines[D.lines.length - 1].t)) D.lines.push(blankDocLine(D));
  return rows.length;
}
function bxHtml(D){
  if (D.kind !== "ar" || !partyById(D.party)) return "";
  const list = bxWaiting(D.party, D).filter(w => !w.added); if (!list.length) return "";
  const p = partyById(D.party), what = w => w.kind === "exp" ? `Bill ${esc(w.e.inv.no)}${w.vendor ? `, ${esc(w.vendor.name)}` : ""}: ${money(w.cost)}${w.mk ? ` + ${w.mk}% markup` : ""}` : w.kind === "time" ? `${fmtQty(w.qty)} ${w.qty === 1 ? "hour" : "hours"} at ${NF.format(w.rate / 100)}` : `${fmtQty(w.qty)} miles at ${NF.format(w.rate / 100)}`;
  return `<div class="bx-box"><div class="ent-head"><strong>Billable to ${esc(p.name)} <span class="hint">(${list.length})</span></strong><button class="btn mini-btn" data-act="bx-add-all">Add all</button></div>
    <table class="rat-acct"><tbody>${list.map(w => `<tr><td>${fmtDate(w.date, true)}</td><td class="l">${stPill(w.kind === "exp" ? "Expense" : w.kind === "time" ? "Time" : "Mileage", "muted")} ${esc(w.desc)} <span class="hint">${what(w)}</span></td><td class="amt">${money(w.amt)}</td><td class="amt"><button class="btn mini-btn" data-act="bx-add" data-id="${esc(w.key)}">Add</button></td></tr>`).join("")}</tbody></table></div>`;
}
// On a bill: which invoice each billable line is already on.
function bxBilledMap(){ const m = new Map(); for (const [k, e] of bxUsed()) m.set(k, e); return m; }
function bxBillCell(D, r, i, billed){
  if (D.kind !== "ap") return "";
  if (itemFromText(r.t)) return `<td><span class="hint">–</span></td>`;
  const on = r.bid && billed.get(r.bid);
  if (on) return `<td><span class="hint">${esc((partyById(r.bc) || {}).name || "")}, on ${esc(on.inv.no)}</span></td>`;
  return `<td style="min-width:19em"><div class="bx-cell"><select data-dl="bc" aria-label="Billable to a customer, line ${i+1}"><option value="">Not billable</option>${pickParties("customer", r.bc).map(x => `<option value="${x.id}" ${x.id === r.bc ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
    ${r.bc ? `<label class="inline bx-mk">Markup <input class="amt" data-dl="bm" inputmode="decimal" value="${esc(r.bm ?? "")}" placeholder="0" aria-label="Markup percent, line ${i+1}">%</label>` : ""}</div></td>`;
}

/* Custom fields */
const CF_ON = {doc:"Invoices and bills", customer:"Customers", vendor:"Vendors", item:"Items"};
const cfAll = () => books.customFields || [];
const cfList = on => cfAll().filter(f => f.on === on);
const cfVal = (o, f) => (o && o.cf && o.cf[f.id]) || "";
function cfSet(o, id, v){ v = String(v || "").trim(); if (v){ o.cf = o.cf || {}; o.cf[id] = v; } else if (o.cf){ delete o.cf[id]; if (!Object.keys(o.cf).length) delete o.cf; } }
function cfPanel(){
  const C = ui.cf || {}, list = cfAll();
  return `<section class="panel stack" id="cf-panel"><h2>Custom fields</h2>
    <p class="hint" style="margin:0">Extra fields, such as a PO number or a sales rep, on invoices and bills, customers, vendors or items. They show on their forms, on PDFs when ticked, and as columns and filters in custom reports.</p>
    ${list.length ? `<table class="rat-acct"><tbody>${list.map(f => rowEdOn("cfd", f.id) ? `<tr class="row-ed"><td class="l"><input data-cfd="name" data-id="${f.id}" value="${esc(f.name)}" aria-label="Field name"></td><td>${esc(CF_ON[f.on])}</td>
      <td>${f.on === "item" ? "" : `<label class="inline check" style="white-space:nowrap"><input type="checkbox" data-cfd="pdf" data-id="${f.id}" ${f.pdf ? "checked" : ""}> On PDFs</label>`}</td>
      ${rowEdCell("cfd", f.id, f.name)}</tr>` : `<tr><td class="l">${esc(f.name)}</td><td>${esc(CF_ON[f.on])}</td><td>${f.on === "item" ? "" : f.pdf ? "On PDFs" : `<span class="hint">Not on PDFs</span>`}</td>
      ${rowEdCell("cfd", f.id, f.name, [rmItem("cf-del", f.id, "Delete", `title="Deletes the field and its values"`, "danger")])}</tr>`).join("")}</tbody></table>` : ""}
    <div class="row"><input data-cfn="name" value="${esc(C.name || "")}" placeholder="New field, such as PO number" aria-label="New field name" style="flex:1;min-width:160px">
      <select data-cfn="on" aria-label="Field is on">${Object.entries(CF_ON).map(([k, v]) => `<option value="${k}" ${(C.on || "doc") === k ? "selected" : ""}>${v}</option>`).join("")}</select>
      <button class="btn" data-act="cf-add">Add field</button></div>
    ${C.msg ? `<p class="msg bad" style="margin:0">${esc(C.msg)}</p>` : ""}
  </section>`;
}
function cfAdd(){
  const C = ui.cf || (ui.cf = {}), name = String(C.name || "").trim(), on = C.on || "doc";
  if (!name){ C.msg = "Enter the field’s name."; render(); return; }
  if (cfList(on).some(f => keyOf(f.name) === keyOf(name))){ C.msg = `${CF_ON[on]} already have a field called ${name}.`; render(); return; }
  (books.customFields || (books.customFields = [])).push({id:"f" + uid(), name, on, pdf:on !== "item"});
  ui.cf = {on}; persist(); render();
}
// Deleting a field removes its values everywhere, except on entries in a closed period, which keep them.
function cfDel(id){
  const f = cfAll().find(x => x.id === id); if (!f) return;
  books.customFields = cfAll().filter(x => x.id !== id);
  const strip = o => { if (o && o.cf && o.cf[id] !== undefined) cfSet(o, id, ""); };
  if (f.on === "doc") for (const e of books.entries) if (!isLocked(e.date)) strip(e);
  if (f.on === "customer" || f.on === "vendor") books.parties.forEach(strip);
  if (f.on === "item") items().forEach(strip);
  persist(); render();
}
const cfDocFields = D => cfList("doc").map(f => `<label>${esc(f.name)}<input data-doc-cf="${f.id}" value="${esc(cfVal(D, f))}"></label>`).join("");
const cfPartyHead = kind => cfList(kind).map(f => `<th>${esc(f.name)}</th>`).join("");
const cfPartyCells = p => cfList(p.kind).map(f => `<td><input data-party="cf:${f.id}" data-id="${p.id}" value="${esc(cfVal(p, f))}" placeholder="None" aria-label="${esc(f.name)} for ${esc(p.name)}" style="min-width:8em"></td>`).join("");
const cfItemFields = x => cfList("item").map(f => `<label>${esc(f.name)}<input data-item="cf:${f.id}" value="${esc(cfVal(x, f))}"></label>`).join("");
// For PDFs: [label, value] pairs that are ticked to show.
const cfPdfRows = (o, on) => cfList(on).filter(f => f.pdf && cfVal(o, f)).map(f => [f.name, cfVal(o, f)]);

/* Time and mileage (Create, Time & mileage) */
function tmState(){ return ui.tm || (ui.tm = {form:null, f:{p:"", st:""}, msg:"", post:null}); }
function tmNew(kind = "time", pid = ""){
  const S = billSet();
  return {id:null, date:TODAY, p:pid, prj:"", kind, qty:"", rate:centsToInput(kind === "time" ? (S.timeRate || 0) : (S.mileRate || 7000)), desc:"", bill:!!pid};
}
function tmStatus(t, used){
  const inv = used.get(t.id);
  return inv ? {pill:stPill(`On ${inv.inv.no}`, "ok"), inv} : t.bill && t.p ? {pill:stPill("Waiting to invoice", "warn")} : {pill:stPill("Not billable", "muted")};
}
function tmProblem(F){
  if (!F.date) return "Pick the date.";
  const q = parseQty(F.qty); if (isNaN(q) || q <= 0) return `Enter the ${F.kind === "time" ? "hours" : "miles"}, more than zero.`;
  const r = parseAmt(F.rate); if (isNaN(r) || r < 0) return `Enter the rate per ${F.kind === "time" ? "hour" : "mile"}.`;
  if (F.bill && !partyById(F.p)) return "Choose the customer to bill, or untick Billable.";
  return "";
}
function tmSave(){
  const T = tmState(), F = T.form; if (!F || tmProblem(F)) return;
  const row = {id:F.id || "t" + uid(), date:F.date, kind:F.kind, qty:parseQty(F.qty), rate:parseAmt(F.rate), desc:F.desc.trim(), bill:!!F.bill, ...(F.p ? {p:F.p} : {}), ...(F.prj ? {prj:F.prj} : {})};
  const list = timeLog(), i = list.findIndex(x => x.id === row.id);
  if (i >= 0){ if (list[i].je) row.je = list[i].je; list[i] = row; } else list.push(row);
  list.sort((a, b) => a.date.localeCompare(b.date));
  const S = billSet(); if (row.kind === "time") S.timeRate = row.rate; else S.mileRate = row.rate;
  T.form = null; T.msg = `Saved ${row.kind === "time" ? `${fmtQty(row.qty)} ${row.qty === 1 ? "hour" : "hours"}` : `${fmtQty(row.qty)} miles`}${row.p ? ` for ${partyById(row.p).name}` : ""}.`;
  persist(); render();
}
// Mileage not yet expensed (its entry is gone or there never was one).
const tmUnposted = () => timeLog().filter(t => t.kind === "miles" && !(t.je && books.entries.some(e => e.id === t.je)));
function tmPostProblem(P, list){
  if (!list.length) return "There’s no mileage to expense up to that date.";
  if (!P.date) return "Pick the date of the entry.";
  if (isLocked(P.date)) return lockErr(P.date);
  if (!acctById(P.credit)) return "Choose the account to credit, such as what you owe the person who drove.";
  return "";
}
function tmPost(){
  const T = tmState(), P = T.post; if (!P) return;
  const list = tmUnposted().filter(t => t.date <= P.date), why = tmPostProblem(P, list); if (why){ P.msg = why; render(); return; }
  const amt = list.reduce((s, t) => s + Math.round(t.qty * t.rate), 0), exp = acctById(P.exp) || acctEnsure("Mileage", "exp-op"), d = bkDefaultDims();
  const loc = onlyId(books.locations) || d.loc, dept = onlyId(books.departments) || d.dept, miles = list.reduce((s, t) => s + t.qty, 0);
  const e = {id:uid(), no:nextJeNo(), date:P.date, memo:`Mileage, ${fmtQty(miles)} miles`, mile:true, lines:[{a:exp.id, d:amt, c:0, loc, dept}, {a:P.credit, d:0, c:amt, loc, dept}]};
  books.entries.push(e); sortEntries(books.entries);
  for (const t of list) t.je = e.id;
  billSet().mileExp = exp.id;
  T.post = null; T.msg = `Expensed ${fmtQty(miles)} miles, ${NF.format(amt / 100)}, to ${acctLabel(exp)} as ${e.no}.`;
  persist(); render();
}
function tmInvoice(pid){
  ui.doc = newDoc("ar", pid); ui.docDone = "";
  const n = bxAdd(ui.doc, bxWaiting(pid, ui.doc).map(w => w.key));
  ui.docDone = n ? `Added ${plural(n, "billable line", "billable lines")} for ${partyById(pid).name}. Check them, then save the invoice.` : "";
  go("documents");
}
function renderTime(){
  const T = tmState(), F = T.form, used = bxUsed(), all = timeLog();
  const list = all.filter(t => (!T.f.p || t.p === T.f.p) && (!T.f.st || (T.f.st === "wait" ? t.bill && t.p && !used.has(t.id) : T.f.st === "inv" ? used.has(t.id) : !t.bill))).slice().reverse();
  const cust = partiesOf("customer"), unit = t => t.kind === "time" ? (t.qty === 1 ? "hour" : "hours") : "miles";
  const waitBy = new Map(); for (const t of all) if (t.bill && t.p && !used.has(t.id)) waitBy.set(t.p, (waitBy.get(t.p) || 0) + Math.round(t.qty * t.rate));
  const rows = list.map(t => { const st = tmStatus(t, used), p = partyById(t.p), je = t.je && books.entries.find(e => e.id === t.je);
    return `<tr><td>${fmtDate(t.date, true)}</td><td class="l">${esc(p ? p.name : "–")}</td><td>${t.kind === "time" ? "Time" : "Mileage"}</td><td class="l">${esc(t.desc)}</td>
      <td class="amt">${fmtQty(t.qty)} <span class="hint">${unit(t)}</span></td><td class="amt">${money(t.rate)}</td><td class="amt">${money(Math.round(t.qty * t.rate))}</td>
      <td>${st.pill}${je ? ` ${stPill(`Expensed ${je.no}`, "muted")}` : ""}</td>
      <td>${rowMenu(st.inv ? `<button class="btn mini-btn" data-act="doc-edit" data-id="${st.inv.id}">Open invoice</button>` : `<button class="btn mini-btn" data-act="tm-edit" data-id="${t.id}">Edit</button>`,
        [!st.inv && t.bill && t.p ? rmItem("tm-inv", t.p, "Invoice the customer") : "", st.inv ? "" : rmItem("tm-del", t.id, "Delete", "", "danger")], `More actions for ${t.desc || "this line"}`)}</td></tr>`; }).join("");
  const why = F ? tmProblem(F) : "";
  const form = F ? `<section class="panel stack" id="tm-form"><h2>${F.id ? "Change" : "Log"} ${F.kind === "time" ? "time" : "mileage"}</h2>
    <div class="fields hdr">
      <label><span class="lbl">Type${REQ}</span><select data-tm="kind"><option value="time" ${F.kind === "time" ? "selected" : ""}>Time</option><option value="miles" ${F.kind === "miles" ? "selected" : ""}>Mileage</option></select></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-tm="date"`, F.date)}</label>
      <label>Customer<select data-tm="p"><option value="">None</option>${cust.map(x => `<option value="${x.id}" ${x.id === F.p ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
      ${prjSelect(F.prj, `data-tm="prj"`, F.p)}
      <label><span class="lbl">${F.kind === "time" ? "Hours" : "Miles"}${REQ}</span><input data-tm="qty" inputmode="decimal" value="${esc(F.qty)}"></label>
      <label><span class="lbl">Rate per ${F.kind === "time" ? "hour" : "mile"}${REQ}</span><input data-tm="rate" inputmode="decimal" value="${esc(F.rate)}"></label>
      <label class="wide">Description<input data-tm="desc" value="${esc(F.desc)}" placeholder="${F.kind === "time" ? "For example, Store setup" : "For example, Delivery to the Dallas store"}"></label>
      <label class="check" style="align-self:end"><input type="checkbox" data-tm="bill" ${F.bill ? "checked" : ""}> Billable to the customer</label>
    </div>
    <div class="form-foot"><span class="msg ${why ? "bad" : ""}" id="tm-msg">${esc(why)}</span><button class="btn" data-act="tm-cancel">Cancel</button><button class="btn primary" data-act="tm-save" id="tm-save" ${why ? "disabled" : ""}>Save</button></div>
  </section>` : "";
  const un = tmUnposted(), P = T.post;
  const postList = P ? un.filter(t => t.date <= P.date) : un, postAmt = postList.reduce((s, t) => s + Math.round(t.qty * t.rate), 0);
  const credits = postable().filter(a => !a.sub && !a.ic && !a.uf && !a.pp);
  const post = un.length ? `<section class="panel stack"><h2>Mileage as an expense</h2>
    <p class="hint" style="margin:0">${plural(un.length, "mileage line hasn’t", "mileage lines haven’t")} been expensed: ${fmtQty(un.reduce((s, t) => s + t.qty, 0))} miles, ${NF.format(un.reduce((s, t) => s + Math.round(t.qty * t.rate), 0) / 100)}. Expensing posts one entry: a debit to a mileage expense account and a credit to the account you choose, such as what you owe the person who drove, or owner’s equity when the owner drove their own car. Billing mileage to a customer is separate.</p>
    ${P ? `<div class="fields hdr">
      <label><span class="lbl">Up to and including${REQ}</span>${dateBox(`data-tmp="date"`, P.date)}</label>
      <label><span class="lbl">Expense account${REQ}</span><select data-tmp="exp">${postable().filter(a => CATS[a.cat].t === "expense").map(a => `<option value="${a.id}" ${a.id === P.exp ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}${postable().some(a => keyOf(a.name) === "mileage") ? "" : `<option value="" ${!P.exp ? "selected" : ""}>New account: Mileage</option>`}</select></label>
      <label><span class="lbl">Credit${REQ}</span><select data-tmp="credit"><option value="">Choose account</option>${credits.map(a => `<option value="${a.id}" ${a.id === P.credit ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label></div>
      <div class="form-foot"><span class="msg ${tmPostProblem(P, postList) ? "bad" : ""}">${esc(P.msg || tmPostProblem(P, postList) || `Ready: ${fmtQty(postList.reduce((s, t) => s + t.qty, 0))} miles, ${NF.format(postAmt / 100)}.`)}</span>
        <button class="btn" data-act="tm-post-cancel">Cancel</button><button class="btn primary" data-act="tm-post" ${tmPostProblem(P, postList) ? "disabled" : ""}>Post expense</button></div>`
      : `<div class="row"><button class="btn" data-act="tm-post-open">Expense mileage…</button></div>`}
  </section>` : "";
  return `<div class="stack">
    ${T.msg ? `<p class="msg ok" style="margin:0">${esc(T.msg)}</p>` : ""}
    ${form}
    ${waitBy.size ? `<section class="panel stack"><h2>Waiting to invoice</h2><table class="rat-acct"><tbody>${[...waitBy].map(([pid, v]) => `<tr><td class="l">${esc(partyById(pid).name)}</td><td class="amt">${money(v)}</td><td class="amt"><button class="btn mini-btn" data-act="tm-inv" data-id="${pid}">Invoice</button></td></tr>`).join("")}</tbody></table>
      <p class="hint" style="margin:0">Invoice adds the customer’s waiting time and mileage, and any billable expenses, to a new invoice. They can also be added from the invoice form.</p></section>` : ""}
    ${post}
    <section class="panel">
      <div class="ent-head"><h2>Time and mileage <span class="hint">(${list.length})</span></h2>
        <select data-tmf="p" aria-label="Customer"><option value="">All customers</option>${cust.map(x => `<option value="${x.id}" ${x.id === T.f.p ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
        <select data-tmf="st" aria-label="Status"><option value="">Any status</option><option value="wait" ${T.f.st === "wait" ? "selected" : ""}>Waiting to invoice</option><option value="inv" ${T.f.st === "inv" ? "selected" : ""}>Invoiced</option><option value="no" ${T.f.st === "no" ? "selected" : ""}>Not billable</option></select></div>
      ${list.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th>Date</th><th class="l">Customer</th><th>Type</th><th class="l">Description</th><th class="amt">Quantity</th><th class="amt">Rate</th><th class="amt">Amount</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : all.length ? `<p class="hint">Nothing matches.</p>` : emptyState("No time or mileage yet", "Log hours or miles against a customer, then add them to an invoice. Mileage can also be posted as an expense.", `<button class="btn primary" data-act="tm-new" data-v="time">Log time</button><button class="btn" data-act="tm-new" data-v="miles">Log mileage</button>`)}
    </section>
  </div>`;
}
function tmInput(t, typing){
  const T = tmState();
  if (t.dataset.tmf){ T.f[t.dataset.tmf] = t.value; render(); return true; }
  if (t.dataset.tmp && T.post){ T.post[t.dataset.tmp] = t.value; T.post.msg = ""; render(); return true; }
  const k = t.dataset.tm, F = T.form; if (!k || !F) return false;
  if (k === "bill") F.bill = t.checked;
  else if (k === "kind"){ F.kind = t.value; F.rate = centsToInput(t.value === "time" ? (billSet().timeRate || 0) : (billSet().mileRate || 7000)); }
  else if (k === "p"){ F.p = t.value; if (t.value && !F.id) F.bill = true; }
  else F[k] = t.value;
  if (typing){ const m = $("#tm-msg"), b = $("#tm-save"), why = tmProblem(F); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; return true; }
  render(); return true;
}
