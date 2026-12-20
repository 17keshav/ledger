"use strict";
/* ---------- Amortization and revenue recognition (Create, Amortization & deferrals) ----------
   books.amz [{id, code (AMZ-0001), kind "exp"|"rev", name, bs (balance sheet account: a prepaid asset, or deferred revenue),
   pl (the expense or income account), amt (cents), start (date), n (fiscal periods), loc, dept, p? (party), src? (the invoice or
   bill entry it came from), stop? (date: nothing more is recognized after it)}].
   Each fiscal period from the one holding start gets an equal share, the remainder on the last; what's already posted stays, and
   anything left (after an edit) is spread over the periods not yet posted. Posting a period (amzPostDue) makes one entry per
   period end for all schedules due (e.amz = period end; its lines carry amz = the schedule id): expenses debit pl and credit bs,
   revenue debits bs (deferred revenue) and credits pl (income).
   Deferring a line of an invoice or bill (amzFromLine) also posts a reclassification on the document's date (e.amzr = schedule id)
   that moves the line's amount from income to deferred revenue, or from expense to prepaid expenses, so the schedule then
   recognizes it period by period. The document itself isn't changed. */
const amzList = () => books.amz || (books.amz = []);
const amzById = id => amzList().find(s => s.id === id);
const AMZ = {exp:{label:"Prepaid expense", bsName:"Prepaid expenses", bsCat:"asset-op", plCats:["exp-op", "exp-cogs", "exp-oth"], verb:"Expense"},
  rev:{label:"Deferred revenue", bsName:"Deferred revenue", bsCat:"liab-op", plCats:["income-rev", "income-oth"], verb:"Recognize"}};
const amzBsAcct = kind => books.accounts.find(a => a.amzA === kind && !a.header) || Object.assign(acctEnsure(AMZ[kind].bsName, AMZ[kind].bsCat), {amzA:kind});
function amzNextCode(){ const n = amzList().reduce((m, s) => { const x = /^AMZ-(\d+)$/.exec(s.code || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "AMZ-" + String(n + 1).padStart(4, "0"); }
// The fiscal periods a schedule runs over: [{start, end}].
function amzPeriods(s){
  const out = [], a = monthAt(s.start);
  for (let k = 0; k < Math.max(1, Math.min(600, +s.n || 1)); k++) out.push(k ? monthMove(a, k) : a.m);
  return out;
}
// Amounts posted per period end for one schedule (from the entries).
function amzPosted(s){
  const m = new Map();
  for (const e of books.entries) if (e.amz) for (const l of e.lines) if (l.amz === s.id && l.a === s.pl) m.set(e.amz, (m.get(e.amz) || 0) + (s.kind === "exp" ? l.d - l.c : l.c - l.d));
  return m;
}
// Each period with what's planned and what's posted.
function amzPlan(s){
  const per = amzPeriods(s), posted = amzPosted(s), done = [...posted.values()].reduce((t, v) => t + v, 0);
  const open = per.filter(p => !posted.has(p.end) && (!s.stop || p.start <= s.stop));
  let left = s.amt - done;
  return per.map(p => {
    if (posted.has(p.end)) return {...p, amt:posted.get(p.end), posted:true};
    if (s.stop && p.start > s.stop) return {...p, amt:0, stopped:true};
    const i = open.indexOf(p), v = i === open.length - 1 ? left : Math.round((s.amt - done) / open.length);
    left -= v; return {...p, amt:v};
  });
}
const amzBalance = s => { const plan = amzPlan(s); return s.amt - plan.filter(p => p.posted).reduce((t, p) => t + p.amt, 0); };
// Period ends due: ended by today and not posted, with each schedule's amount.
function amzDue(asOf = TODAY){
  const m = new Map();
  for (const s of amzList()) for (const p of amzPlan(s)) if (!p.posted && !p.stopped && p.amt && p.end <= asOf){ if (!m.has(p.end)) m.set(p.end, []); m.get(p.end).push({s, amt:p.amt}); }
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([end, items]) => ({end, items}));
}
function amzPostDue(){
  const S = amzState(); let made = 0, locked = 0, total = 0;
  for (const g of amzDue()){
    if (isLocked(g.end)){ locked++; continue; }
    const lines = [];
    for (const {s, amt} of g.items){
      const dr = s.kind === "exp" ? s.pl : s.bs, cr = s.kind === "exp" ? s.bs : s.pl, sign = amt >= 0;
      lines.push({a:sign ? dr : cr, d:Math.abs(amt), c:0, loc:s.loc, dept:s.dept, amz:s.id, m:`${s.code} ${s.name}`}, {a:sign ? cr : dr, d:0, c:Math.abs(amt), loc:s.loc, dept:s.dept, amz:s.id, m:`${s.code} ${s.name}`});
      total += amt;
    }
    books.entries.push({id:uid(), no:nextJeNo(), date:g.end, memo:`Amortization and revenue recognition, period ending ${fmtDate(g.end)}`, lines, amz:g.end});
    made++;
  }
  if (made){ sortEntries(books.entries); persist(); }
  S.msg = made ? `Posted ${plural(made, "period", "periods")}, ${NF.format(total / 100)} in all.${locked ? ` ${plural(locked, "period is", "periods are")} in the closed period and weren’t posted.` : ""}` : locked ? "Everything due is in the closed period. Reopen it in Settings, Calendar." : "Nothing is due.";
  S.bad = !made;
  render();
}
const amzState = () => (ui.x ||= {}).amz || (ui.x.amz = {form:null, msg:"", bad:false, q:"", open:""});
function amzNew(kind){ const d = bkDefaultDims(); return {id:"", code:amzNextCode(), kind, name:"", bs:"", pl:"", amt:"", start:TODAY, n:"12", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept}; }
const amzToForm = s => ({...s, amt:centsToInput(s.amt), n:String(s.n), stop:s.stop || ""});
function amzCheck(f){
  if (!String(f.name).trim()) return "Name the schedule, such as “Insurance 2027” or “Support contract, Acme”.";
  if (!f.bs || !acctById(f.bs)) return `Choose the ${f.kind === "exp" ? "prepaid asset" : "deferred revenue"} account.`;
  if (!f.pl || !acctById(f.pl)) return `Choose the ${f.kind === "exp" ? "expense" : "income"} account.`;
  const amt = parseAmt(f.amt); if (isNaN(amt) || amt <= 0) return "Enter the total amount.";
  if (!f.start) return "Pick the start date.";
  const n = parseInt(f.n, 10); if (!(n >= 1 && n <= 600)) return "Enter the number of fiscal periods, from 1 to 600.";
  if (!locById(f.loc) || !deptById(f.dept)) return "Choose a location and department.";
  if (amzList().some(s => s.id !== f.id && keyOf(s.code) === keyOf(f.code))) return `Code ${f.code} is already used.`;
  const old = f.id && amzById(f.id);
  if (old){ const posted = [...amzPosted(old).values()].reduce((t, v) => t + v, 0); if (amt < posted) return `${NF.format(posted / 100)} is already posted, so the total can’t be less.`;
    const firstPosted = amzPlan(old).find(p => p.posted); if (firstPosted && (f.start !== old.start || f.bs !== old.bs || f.pl !== old.pl || f.loc !== old.loc || f.dept !== old.dept)) return "Periods are already posted, so the start date, accounts, location and department can’t change. Change the amount or the number of periods."; }
  return "";
}
function amzSave(){
  const S = amzState(), f = S.form; if (!f) return;
  const err = amzCheck(f); if (err){ f.msg = err; render(); return; }
  const old = f.id ? amzById(f.id) : null;
  const rec = {id:old ? old.id : uid(), code:f.code, kind:f.kind, name:String(f.name).trim(), bs:f.bs, pl:f.pl, amt:parseAmt(f.amt), start:f.start, n:parseInt(f.n, 10), loc:f.loc, dept:f.dept,
    ...(f.p ? {p:f.p} : {}), ...(f.src ? {src:f.src} : {}), ...(f.stop ? {stop:f.stop} : {})};
  if (old){ for (const k of Object.keys(old)) delete old[k]; Object.assign(old, rec); } else amzList().push(rec);
  S.form = null; S.msg = `${old ? "Saved" : "Added"} ${rec.code} ${rec.name}: ${NF.format(rec.amt / 100)} over ${plural(rec.n, "period", "periods")}.`; S.bad = false;
  persist(); render();
}
// Lines of invoices and bills that could be deferred: income lines of invoices and sales receipts, expense lines of bills.
function amzLines(q){
  q = String(q || "").trim().toLowerCase(); const out = [];
  const used = new Set(amzList().filter(s => s.src).map(s => s.src + "|" + s.srcLine));
  for (const e of books.entries){
    const kind = e.inv && e.inv.kind === "ar" || e.sr ? "rev" : e.inv && e.inv.kind === "ap" ? "exp" : ""; if (!kind) continue;
    const no = e.inv ? e.inv.no : e.sr.no, p = partyById((e.lines.find(l => l.p) || {}).p);
    if (q && !`${no} ${e.no} ${e.memo} ${p ? p.name : ""}`.toLowerCase().includes(q)) continue;
    e.lines.forEach((l, i) => {
      const a = acctById(l.a); if (!a || l.auto || l.tx || l.item && kind === "exp" || !AMZ[kind].plCats.includes(baseCat(a.cat))) return;
      const amt = kind === "rev" ? l.c - l.d : l.d - l.c; if (amt <= 0) return;
      out.push({e, i, l, kind, no, p, amt, used:used.has(e.id + "|" + i)});
    });
  }
  return out.reverse().slice(0, 60);
}
// Opens the form for a schedule deferring one line of an invoice or bill.
function amzFromLine(eid, i){
  const e = books.entries.find(x => x.id === eid), l = e && e.lines[+i]; if (!l) return;
  const kind = e.inv && e.inv.kind === "ap" ? "exp" : "rev", amt = kind === "rev" ? l.c - l.d : l.d - l.c, p = partyById((e.lines.find(x => x.p) || {}).p), no = e.inv ? e.inv.no : e.sr.no;
  const S = amzState();
  S.form = {...amzNew(kind), name:`${l.m || acctById(l.a).name}, ${no}${p ? ` ${p.name}` : ""}`.slice(0, 80), bs:amzBsAcct(kind).id, pl:l.a, amt:centsToInput(amt), start:e.date, loc:l.loc, dept:l.dept, p:p ? p.id : "", src:e.id, srcLine:+i, fromLine:true};
  S.msg = ""; render(); foFocus("#amz-form");
}
// Saving a schedule made from a line also posts the reclassification.
function amzSaveFromLine(){
  const S = amzState(), f = S.form; if (!f || !f.fromLine) return amzSave();
  const err = amzCheck(f); if (err){ f.msg = err; render(); return; }
  if (isLocked(f.start)){ f.msg = lockErr(f.start); render(); return; }
  const id = uid(), amt = parseAmt(f.amt), dr = f.kind === "exp" ? f.bs : f.pl, cr = f.kind === "exp" ? f.pl : f.bs;
  const rec = {id, code:f.code, kind:f.kind, name:String(f.name).trim(), bs:f.bs, pl:f.pl, amt, start:f.start, n:parseInt(f.n, 10), loc:f.loc, dept:f.dept, ...(f.p ? {p:f.p} : {}), src:f.src, srcLine:f.srcLine};
  amzList().push(rec);
  const src = books.entries.find(e => e.id === f.src);
  books.entries.push({id:uid(), no:nextJeNo(), date:f.start, memo:`${f.kind === "exp" ? "Prepaid" : "Deferred"}: ${rec.name}`, amzr:id, lines:[{a:dr, d:amt, c:0, loc:f.loc, dept:f.dept, m:rec.code, ...(f.p && !subOf(dr) ? {p:f.p} : {})}, {a:cr, d:0, c:amt, loc:f.loc, dept:f.dept, m:rec.code, ...(f.p && !subOf(cr) ? {p:f.p} : {})}]});
  sortEntries(books.entries);
  S.form = null; S.msg = `Added ${rec.code}: moved ${NF.format(amt / 100)} of ${src ? (src.inv || src.sr).no : "the document"} to ${acctLabel(acctById(f.kind === "exp" ? f.bs : f.bs))}, to ${f.kind === "exp" ? "expense" : "recognize"} over ${plural(rec.n, "period", "periods")}.`; S.bad = false;
  persist(); render();
}
function amzDelete(id){
  const s = amzById(id); if (!s) return;
  const S = amzState();
  if (books.entries.some(e => e.amz && e.lines.some(l => l.amz === id))){ S.msg = `${s.code} has periods posted. Delete those entries first, or set a stop date to recognize nothing more.`; S.bad = true; render(); return; }
  const rc = books.entries.find(e => e.amzr === id);
  if (rc && isLocked(rc.date)){ S.msg = lockErr(rc.date); S.bad = true; render(); return; }
  books.entries = books.entries.filter(e => e.amzr !== id);
  books.amz = amzList().filter(x => x !== s); S.msg = `Deleted ${s.code}${rc ? " and its reclassification entry" : ""}.`; S.bad = false; persist(); render();
}
X.attention.push(att => { const d = amzDue(); if (d.length) att.push(["go:amortization", `Amortization or revenue recognition is due for ${plural(d.length, "period", "periods")}`, d.reduce((t, g) => t + g.items.reduce((x, i) => x + i.amt, 0), 0)]); });
function amzFormHtml(){
  const f = amzState().form, K = AMZ[f.kind], old = f.id && amzById(f.id);
  const bsList = postable().filter(a => baseCat(a.cat) === K.bsCat && !a.sub && !a.uf), plList = postable().filter(a => K.plCats.includes(baseCat(a.cat)));
  const opts = (list, sel) => `<option value="">Choose account</option>` + list.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("");
  return `<section class="panel stack" id="amz-form"><h2>${old ? `Change ${esc(old.code)}` : `New ${K.label.toLowerCase()} schedule`}</h2>
    <p class="hint" style="margin:0">${f.fromLine ? `Saving moves ${esc(f.amt)} from ${esc(acctLabel(acctById(f.pl)))} to ${esc(acctLabel(acctById(f.bs)))} on ${fmtDate(f.start)}, then ${f.kind === "exp" ? "expenses" : "recognizes"} it in equal parts each fiscal period from then on.` : f.kind === "exp" ? "For an amount already in a prepaid asset account, such as a year of insurance paid up front: each fiscal period moves an equal part to expense." : "For an amount already in deferred revenue, such as a support contract invoiced up front: each fiscal period moves an equal part to income."}</p>
    <div class="fields hdr">
      <label><span class="lbl">Code${REQ}</span><input data-amz="code" value="${esc(f.code)}"></label>
      <label class="wide" style="grid-column:span 2"><span class="lbl">Name${REQ}</span><input data-amz="name" value="${esc(f.name)}"></label>
      <label><span class="lbl">${f.kind === "exp" ? "Prepaid asset account" : "Deferred revenue account"}${REQ}</span><select data-amz="bs">${opts(bsList, f.bs)}</select>${!f.bs ? `<button class="linkish" data-act="amz-mk-bs">Make “${K.bsName}”</button>` : ""}</label>
      <label><span class="lbl">${f.kind === "exp" ? "Expense account" : "Income account"}${REQ}</span><select data-amz="pl" ${f.fromLine ? "disabled" : ""}>${opts(plList, f.pl)}</select></label>
      <label><span class="lbl">Total${REQ}</span><input data-amz="amt" inputmode="decimal" value="${esc(f.amt)}" ${f.fromLine ? "disabled" : ""}></label>
      <label><span class="lbl">Starts${REQ}</span>${dateBox(`data-amz="start"`, f.start)}</label>
      <label><span class="lbl">Fiscal periods${REQ}</span><input data-amz="n" inputmode="numeric" value="${esc(f.n)}"></label>
      <label><span class="lbl">Location${REQ}</span><select data-amz="loc">${dimOptions(books.locations, f.loc, "location")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-amz="dept">${dimOptions(books.departments, f.dept, "department")}</select></label>
      ${old ? `<label>Stop after${dateBox(`data-amz="stop"`, f.stop || "")}</label>` : ""}
    </div>
    <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="amz-cancel">Cancel</button><button class="btn primary" data-act="amz-save">Save schedule</button></div>
  </section>`;
}
function renderAmortization(){
  const S = amzState(), list = amzList().slice().sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric:true})), due = amzDue();
  const rows = list.map(s => { const plan = amzPlan(s), bal = amzBalance(s), next = plan.find(p => !p.posted && !p.stopped && p.amt), last = plan[plan.length - 1], open = S.open === s.id;
    return `<tr><td class="l"><button class="acct" data-act="amz-open" data-id="${s.id}" aria-expanded="${open}">${esc(s.code)}</button></td><td class="l">${esc(s.name)}${s.p && partyById(s.p) ? `<div class="hint">${esc(partyById(s.p).name)}</div>` : ""}</td><td>${s.kind === "exp" ? "Prepaid expense" : "Deferred revenue"}</td>
      <td>${fmtDate(plan[0].start, true)} to ${fmtDate(last.end, true)}</td><td class="amt">${money(s.amt, false)}</td><td class="amt">${money(bal)}</td><td>${bal === 0 ? stPill("Done", "ok") : s.stop ? stPill(`Stopped ${fmtDate(s.stop, true)}`, "muted") : next ? (next.end <= TODAY ? stPill("Due", "warn") : `<span class="hint">Next ${fmtDate(next.end, true)}</span>`) : ""}</td>
      <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="amz-edit" data-id="${s.id}">Edit</button>`, [rmItem("amz-del", s.id, "Delete", "", "danger")])}</td></tr>
      ${open ? `<tr><td colspan="8"><table class="ledger" style="margin:4px 0 10px"><thead><tr><th>Period ending</th><th class="amt">Amount</th><th>Status</th></tr></thead><tbody>${plan.map(p => `<tr><td>${fmtDate(p.end, true)}</td><td class="amt">${money(p.amt)}</td><td>${p.posted ? stPill("Posted", "ok") : p.stopped ? stPill("Stopped", "muted") : p.end <= TODAY ? stPill("Due", "warn") : ""}</td></tr>`).join("")}</tbody></table></td></tr>` : ""}`; }).join("");
  const lines = S.pick ? amzLines(S.q) : [];
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.form ? amzFormHtml() : ""}
    ${due.length ? `<section class="panel row" style="justify-content:space-between"><span>${plural(due.length, "period is", "periods are")} due: ${NF.format(due.reduce((t, g) => t + g.items.reduce((x, i) => x + i.amt, 0), 0) / 100)} to post, through ${fmtDate(due[due.length - 1].end)}.</span><button class="btn primary" data-act="amz-post">Post what’s due</button></section>` : ""}
    ${S.pick ? `<section class="panel stack"><h2>Defer a line of an invoice or bill</h2>
      <p class="hint" style="margin:0">Income on an invoice or sales receipt that’s earned over time (a year of support, a subscription), or an expense on a bill that covers several periods (insurance, rent in advance). Choose its line to spread it.</p>
      <input data-amz-q value="${esc(S.q || "")}" placeholder="Search by number, customer, vendor or memo" aria-label="Search invoices and bills" style="max-width:30em">
      ${lines.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Document</th><th>Date</th><th class="l">Line</th><th class="amt">Amount</th><th></th></tr></thead><tbody>${lines.map(x => `<tr><td class="l">${x.kind === "rev" ? "" : "Bill "}${esc(x.no)}${x.p ? `, ${esc(x.p.name)}` : ""}</td><td>${fmtDate(x.e.date, true)}</td><td class="l">${esc(acctLabel(acctById(x.l.a)))}${x.l.m ? `<div class="hint">${esc(x.l.m)}</div>` : ""}</td><td class="amt">${money(x.amt, false)}</td>
        <td class="amt">${x.used ? stPill("Deferred", "muted") : `<button class="btn mini-btn" data-act="amz-line" data-id="${x.e.id}" data-i="${x.i}">${x.kind === "rev" ? "Defer revenue" : "Spread expense"}</button>`}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No matching lines.</p>`}
      <div><button class="btn" data-act="amz-pick">Close</button></div></section>` : ""}
    <section class="panel stack"><h2>Schedules</h2>
      ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Code</th><th class="l">Name</th><th>Kind</th><th>Periods</th><th class="amt">Total</th><th class="amt">Left</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : emptyState("No schedules yet", "Spread a prepaid expense over the periods it covers, or recognize revenue over the time it’s earned.", `<button class="btn primary" data-act="amz-pick">Defer a line of an invoice or bill</button>`)}
    </section>
  </div>`;
}
X.view["amortization"] = renderAmortization;
X.pageActs["amortization"] = b => amzState().form ? "" : b("amz-pick", "Defer an invoice or bill line", true) + b("amz-new", "New prepaid expense", false, 'data-v="exp"') + b("amz-new", "New deferred revenue", false, 'data-v="rev"');
X.forms.push(() => { const S = ui.x && ui.x.amz; return S && S.form ? [["schedule", S.form]] : []; });
X.input.push(t => {
  if (t.dataset.amz && ui.x && ui.x.amz && ui.x.amz.form){ ui.x.amz.form[t.dataset.amz] = t.value; return true; }
  if (t.hasAttribute && t.hasAttribute("data-amz-q")){ const S = amzState(); S.q = t.value; clearTimeout(amzTimer); amzTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-amz-q]", pos); }, 250); return true; }
  return false;
});
let amzTimer = null;
X.change.push(t => { if (t.dataset.amz && ui.x && ui.x.amz && ui.x.amz.form){ ui.x.amz.form[t.dataset.amz] = t.value; return true; } return false; });
X.act["amz-new"] = b => { const S = amzState(); S.form = amzNew(b.dataset.v); S.pick = false; S.msg = ""; render(); foFocus("#amz-form"); };
X.act["amz-edit"] = b => { const S = amzState(), s = amzById(b.dataset.id); if (!s) return; S.form = amzToForm(s); S.msg = ""; render(); foFocus("#amz-form"); };
X.act["amz-cancel"] = () => { amzState().form = null; render(); };
X.act["amz-save"] = () => { const f = amzState().form; if (f && f.fromLine) amzSaveFromLine(); else amzSave(); };
X.act["amz-mk-bs"] = () => { const f = amzState().form; if (!f) return; f.bs = amzBsAcct(f.kind).id; persist(); render(); };
X.act["amz-post"] = amzPostDue;
X.act["amz-pick"] = () => { const S = amzState(); S.pick = !S.pick; S.msg = ""; render(); };
X.act["amz-line"] = b => { amzState().pick = false; amzFromLine(b.dataset.id, b.dataset.i); };
X.act["amz-open"] = b => { const S = amzState(); S.open = S.open === b.dataset.id ? "" : b.dataset.id; render(); };
X.act["amz-del"] = b => { if (!armed(b)) return; amzDelete(b.dataset.id); };
