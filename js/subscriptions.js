"use strict";
/* ---------- Subscription billing (Create, Subscriptions) ----------
   books.subPlans [{id, name, every "week"|"month"|"quarter"|"year", price (cents per unit per period), a (income account),
   unit? (what usage is counted in, such as "API calls"), incl (units included each period), over (cents per unit over), desc?}].
   books.subs [{id, no SUB-0001, p (customer), start, every, hist:[{id, date, lines:[{plan, q}], mrr, k "start"|"change", d}],
   term (periods per term, 0 = no term), renew (renews for another term), notice (days before the term ends to remind), loc, dept,
   first (first period to invoice, default 0), skip [period numbers not to invoice], rr? (spread each invoice over its fiscal
   periods), end? (last day of service, once cancelled), why?, usage:[{id, date, plan, q}]}].
   Period k runs from subDate(s, k) (recDate: same day of the month) to the day before subDate(s, k + 1), and is invoiced in advance
   on its first day, for the plans in effect that day. A change dated inside a period is prorated by days left: the difference
   between the old and new plans goes on the next invoice made for the subscription (a credit when it goes down). A change dated on
   the first day of a period isn't prorated. Usage over the included units is billed in arrears on the next invoice: for each period,
   what's over the allowance less what was already billed for it. Invoices carry e.subs {id, k (period, or null for Bill now),
   chg [change ids], use [usage ids]}; deleting one puts what it billed back. MRR: each period's amount over the months it covers. */
const SUB_EVERY = {week:"Weekly", month:"Monthly", quarter:"Quarterly", year:"Yearly"};
const SUB_MONTHS = {week:12 / 52, month:1, quarter:3, year:12};
const SUB_UNIT = {week:"week", month:"month", quarter:"quarter", year:"year"};
const subPlans = () => books.subPlans || (books.subPlans = []), subsList = () => books.subs || (books.subs = []);
const subPlan = id => subPlans().find(p => p.id === id), subById = id => subsList().find(s => s.id === id);
const subState = () => (ui.x ||= {}).subs || (ui.x.subs = {tab:"subs", plan:null, sub:null, chg:null, use:null, cancel:null, open:"", msg:"", bad:false, show:"active"});
function subNextNo(){ const n = subsList().reduce((m, s) => { const x = /^SUB-(\d+)$/.exec(s.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "SUB-" + String(n + 1).padStart(4, "0"); }
const subDate = (s, k) => recDate({every:s.every, start:s.start}, k);
const subPeriodOf = (s, d) => { let k = 0; while (k < 5000 && subDate(s, k + 1) <= d) k++; return k; };
const subLinesAmt = lines => lines.reduce((t, l) => { const p = subPlan(l.plan); return t + (p ? Math.round(p.price * l.q) : 0); }, 0);
const subMrrOf = (lines, every) => Math.round(subLinesAmt(lines) / SUB_MONTHS[every]);
const subLinesAt = (s, d) => { let h = null; for (const x of s.hist) if (x.date <= d) h = x; return h ? h.lines : []; };
const subLines = s => s.hist.length ? s.hist[s.hist.length - 1].lines : [];
const subLinesText = lines => lines.map(l => { const p = subPlan(l.plan); return p ? `${p.name}${l.q !== 1 ? ` × ${l.q}` : ""}` : "Deleted plan"; }).join(", ");
// The last day of service from the term, when it doesn't renew ("" when it runs on).
const subTermEnd = s => s.term > 0 && !s.renew ? addDays(subDate(s, s.term), -1) : "";
// The date the current term renews (renewing subscriptions with a term).
function subRenewal(s, asOf = TODAY){
  if (!(s.term > 0) || !s.renew) return "";
  const k = subPeriodOf(s, asOf < s.start ? s.start : asOf); return subDate(s, (Math.floor(k / s.term) + 1) * s.term);
}
// Last day of service: cancellation or the end of a term that doesn't renew.
const subLastDay = s => [s.end, subTermEnd(s)].filter(Boolean).sort()[0] || "";
function subStatus(s){
  const last = subLastDay(s);
  if (last && last < TODAY) return ["Ended", "muted"];
  if (s.start > TODAY) return ["Starts " + fmtDate(s.start, true), "muted"];
  if (s.end) return ["Ends " + fmtDate(s.end, true), "warn"];
  return ["Active", "ok"];
}
const subLive = (s, d = TODAY) => s.start <= d && !(subLastDay(s) && subLastDay(s) < d);
const subMrrAt = (s, d) => subLive(s, d) ? subMrrOf(subLinesAt(s, d), s.every) : 0;
// Invoices made for a subscription (posted, or waiting for approval).
const subEntries = s => [...books.entries, ...(books.waiting || [])].filter(e => e.subs && e.subs.id === s.id);
function subBilled(s){
  const per = new Set(), chg = new Set(), use = new Map();
  for (const e of subEntries(s)){ if (e.subs.k != null) per.add(e.subs.k); for (const c of e.subs.chg || []) chg.add(c); for (const u of e.subs.use || []) use.set(u, e.id); }
  return {per, chg, use};
}
// Periods due to be invoiced by a date, oldest first.
function subDue(s, asOf = TODAY){
  const out = [], B = subBilled(s), last = subLastDay(s), skip = new Set(s.skip || []);
  for (let k = s.first || 0; out.length < 36; k++){
    const d = subDate(s, k); if (d > asOf || (last && d > last)) break;
    if (!B.per.has(k) && !skip.has(k)) out.push(k);
  }
  return out;
}
const subDueAll = () => subsList().flatMap(s => subDue(s).map(k => ({s, k})));
// Proration lines for changes not yet billed, dated before a date.
function subProration(s, before, B = subBilled(s)){
  const out = [], ids = [];
  s.hist.forEach((h, i) => {
    if (!i || h.k !== "change" || B.chg.has(h.id) || h.date >= before) return;
    const k = subPeriodOf(s, h.date), a = subDate(s, k), b = subDate(s, k + 1);
    ids.push(h.id);
    if (h.date === a) return;
    const left = daysBetween(h.date, b), days = daysBetween(a, b), was = s.hist[i - 1].lines, plans = new Set([...was, ...h.lines].map(l => l.plan));
    for (const pid of plans){
      const p = subPlan(pid); if (!p) continue;
      const q0 = was.filter(l => l.plan === pid).reduce((t, l) => t + l.q, 0), q1 = h.lines.filter(l => l.plan === pid).reduce((t, l) => t + l.q, 0);
      if (q0 === q1) continue;
      const amt = Math.round((q1 - q0) * p.price * left / days); if (!amt) continue;
      out.push({a:p.a, desc:`${p.name}: ${q0} to ${q1}, prorated ${left} of ${days} days from ${fmtDate(h.date)}`, q:"1", p:centsToInput(amt)});
    }
  });
  return {lines:out, ids};
}
// Usage over the allowance not yet billed, for usage dated before a date.
function subUsageLines(s, before, B = subBilled(s)){
  const out = [], ids = [], groups = new Map();
  for (const u of s.usage || []){ if (u.date >= before) continue; const key = u.plan + "|" + subPeriodOf(s, u.date); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(u); }
  for (const [key, list] of groups){
    const [pid, k] = key.split("|"), p = subPlan(pid); if (!p || !p.unit) continue;
    const fresh = list.filter(u => !B.use.has(u.id)); if (!fresh.length) continue;
    const all = list.reduce((t, u) => t + u.q, 0), done = list.filter(u => B.use.has(u.id)).reduce((t, u) => t + u.q, 0);
    const over = Math.max(0, all - (p.incl || 0)) - Math.max(0, done - (p.incl || 0));
    ids.push(...fresh.map(u => u.id));
    if (over > 0 && p.over) out.push({a:p.a, desc:`${p.name}: ${over} ${p.unit} over the ${p.incl || 0} included, ${fmtDate(subDate(s, +k))} to ${fmtDate(addDays(subDate(s, +k + 1), -1))}`, q:String(over), p:centsToInput(p.over)});
  }
  return {lines:out, ids};
}
// What Bill now would invoice: changes dated today or earlier and usage up to today.
function subPending(s){ const B = subBilled(s), pr = subProration(s, addDays(TODAY, 1), B), us = subUsageLines(s, addDays(TODAY, 1), B); return {lines:[...pr.lines, ...us.lines], chg:pr.ids, use:us.ids}; }
function subPeriodText(s, k){ return `${fmtDate(subDate(s, k))} to ${fmtDate(addDays(subDate(s, k + 1), -1))}`; }
// Makes one invoice: period k (or null for Bill now). Saves through the invoices form. Returns {entry} or {err}.
function subInvoice(s, k){
  const p = partyById(s.p); if (!p) return {err:`${s.no}: its customer has been deleted.`};
  const date = k == null ? TODAY : subDate(s, k), lk = lockErr(date); if (lk) return {err:`${s.no}: ${lk}`};
  const B = subBilled(s), before = k == null ? addDays(TODAY, 1) : addDays(date, 1);
  const lines = [];
  if (k != null) for (const l of subLinesAt(s, date)){ const pl = subPlan(l.plan); if (!pl) return {err:`${s.no}: one of its plans has been deleted.`}; if (!acctById(pl.a)) return {err:`${s.no}: plan ${pl.name} has no income account. Choose one on the Plans tab.`};
    lines.push({a:pl.a, desc:`${pl.name}, ${subPeriodText(s, k)}`, q:String(l.q), p:centsToInput(pl.price), plan:true}); }
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].plan && !parseMoney(lines[i].p)) lines.splice(i, 1);
  const pr = subProration(s, k == null ? before : subDate(s, k + 1), B), us = subUsageLines(s, k == null ? before : date, B);
  lines.push(...pr.lines, ...us.lines);
  if (!lines.length) return {err:"", none:true};
  const D = newDoc("ar", s.p); D.date = date; D.loc = s.loc; D.dept = s.dept;
  D.memo = `Subscription ${s.no}${k != null ? `, ${subPeriodText(s, k)}` : ", changes and usage"}`;
  D.lines = lines.map(l => ({...blankDocLine({loc:s.loc, dept:s.dept}), a:l.a, desc:l.desc, q:l.q, p:l.p}));
  const keepDoc = ui.doc, keepDone = ui.docDone, keepDraft = ui.draft, keepFlash = ui.flashId;
  let e = null, err = "";
  try {
    const chk = docCheck(D);
    if (chk.msg) err = `${s.no}: ${chk.msg}`;
    else { ui.doc = D; docSave(); e = books.entries.find(x => x.id === ui.flashId) || (books.waiting || []).find(x => x.id === ui.flashId) || null; if (!e) err = `${s.no}: the invoice wasn’t saved.`; }
  } finally { ui.doc = keepDoc; ui.docDone = keepDone; ui.draft = keepDraft; ui.flashId = keepFlash; }
  if (!e) return {err};
  e.subs = {id:s.id, k, ...(pr.ids.length ? {chg:pr.ids} : {}), ...(us.ids.length ? {use:us.ids} : {})};
  if (s.rr && k != null && books.entries.includes(e)) subDefer(s, e, k);
  return {entry:e};
}
// Spreads the plan lines of a period's invoice over the fiscal periods it covers, through an amortization schedule.
function subDefer(s, e, k){
  const a = subDate(s, k), b = addDays(subDate(s, k + 1), -1), at = monthAt(a);
  let n = 1; while (n < 600 && (n === 1 ? at.m : monthMove(at, n - 1)).end < b) n++;
  if (n < 2) return;
  const amt = e.lines.filter(l => l.m && / to /.test(l.m) && !l.tx && subPlans().some(p => p.a === l.a && l.m.startsWith(p.name + ", "))).reduce((t, l) => t + l.c - l.d, 0);
  if (amt <= 0) return;
  const pl = e.lines.find(l => l.c > 0 && !l.tx && subPlans().some(p => p.a === l.a && (l.m || "").startsWith(p.name + ", ")));
  const id = uid(), bs = amzBsAcct("rev").id, code = amzNextCode(), name = `${s.no} ${partyById(s.p).name}, ${subPeriodText(s, k)}`.slice(0, 80);
  amzList().push({id, code, kind:"rev", name, bs, pl:pl.a, amt, start:a, n, loc:s.loc, dept:s.dept, p:s.p, src:e.id, srcLine:e.lines.indexOf(pl)});
  books.entries.push({id:uid(), no:nextJeNo(), date:a, memo:`Deferred: ${name}`, amzr:id, lines:[{a:pl.a, d:amt, c:0, loc:s.loc, dept:s.dept, m:code}, {a:bs, d:0, c:amt, loc:s.loc, dept:s.dept, m:code}]});
  sortEntries(books.entries);
}
// Creates every period due across all subscriptions; stops a subscription at its first problem.
function subRunDue(){
  const S = subState(), made = [], errs = []; let nothing = false;
  auditSync(); auditWhere = "Subscriptions";
  try {
    for (const s of subsList()) for (const k of subDue(s)){ const x = subInvoice(s, k); if (x.err){ errs.push(x.err); break; } if (x.entry) made.push(x.entry); else if (x.none){ (s.skip ||= []).push(k); nothing = true; } }
    if (made.length || nothing) persist();
  } finally { auditWhere = ""; }
  const total = made.reduce((t, e) => t + e.lines.filter(l => l.a && acctById(l.a) && acctById(l.a).sub === "ar").reduce((x, l) => x + l.d - l.c, 0), 0);
  S.msg = made.length ? `Created ${plural(made.length, "invoice", "invoices")}, ${NF.format(total / 100)} in all.${errs.length ? " " + errs.join(" ") : ""}` : errs.length ? errs.join(" ") : "Nothing is due.";
  S.bad = !made.length && !!errs.length; render();
  return made;
}
function subBillNow(id){
  const S = subState(), s = subById(id); if (!s) return;
  auditSync(); auditWhere = "Subscriptions";
  let x; try { x = subInvoice(s, null); if (x.entry) persist(); } finally { auditWhere = ""; }
  S.msg = x.entry ? `Invoiced ${s.no}’s changes and usage as ${x.entry.inv.no}.` : x.none ? "There’s nothing to bill yet." : x.err; S.bad = !x.entry; render();
}
const subMrr = (d = TODAY) => subsList().reduce((t, s) => t + subMrrAt(s, d), 0);
// MRR movement for each of the last 12 fiscal periods.
function subMovement(){
  const out = []; let at = monthAt(TODAY);
  const pers = []; for (let i = 0; i < 12; i++) pers.unshift(i ? monthMove(at, -i) : at.m);
  for (const p of pers){
    const d0 = addDays(p.start, -1), r = {p, start:0, nw:0, exp:0, con:0, churn:0, end:0, subs:0};
    for (const s of subsList()){
      const m0 = subMrrAt(s, d0), m1 = subMrrAt(s, p.end); r.start += m0; r.end += m1; if (m1) r.subs++;
      if (!m0 && m1) r.nw += m1; else if (m0 && !m1) r.churn += m0; else if (m1 > m0) r.exp += m1 - m0; else r.con += m0 - m1;
    }
    out.push(r);
  }
  return out;
}
// Subscriptions whose term ends or renews within their notice days.
const subRenewing = () => subsList().filter(s => { if (subLastDay(s) && subLastDay(s) < TODAY) return false; const d = subRenewal(s) || (s.end ? "" : subTermEnd(s)); return d && daysBetween(TODAY, d) <= (s.notice ?? 30) && daysBetween(TODAY, d) >= 0; });
X.attention.push(att => {
  if (!books.subs || !books.subs.length) return;
  const due = subDueAll(); if (due.length) att.push(["go:subscriptions", `${plural(due.length, "subscription invoice is", "subscription invoices are")} due`, due.reduce((t, x) => t + subLinesAmt(subLinesAt(x.s, subDate(x.s, x.k))), 0)]);
  const rn = subRenewing(); if (rn.length) att.push(["go:subscriptions", `${plural(rn.length, "subscription renews or ends", "subscriptions renew or end")} soon`, null]);
});
// What stops a change, or "".
function subChangeProblem(s, date, lines){
  if (!date) return "Pick the date the change takes effect.";
  if (date < s.start) return "The change can’t be before the subscription starts.";
  const lastH = s.hist[s.hist.length - 1]; if (lastH && date < lastH.date) return `It can’t be dated before the last change, on ${fmtDate(lastH.date)}.`;
  if (subLastDay(s) && date > subLastDay(s)) return "The subscription has ended by then.";
  return subLinesProblem(lines, s.every);
}
function subLinesProblem(lines, every){
  if (!lines.length) return "Add a plan.";
  for (const l of lines){ const p = subPlan(l.plan); if (!p) return "Choose a plan on each line."; if (p.every !== every) return `${p.name} is billed ${SUB_EVERY[p.every].toLowerCase()}; every plan on a subscription must be billed alike.`; if (!(l.q > 0)) return `Enter a quantity more than zero for ${p.name}.`; }
  return "";
}
const subFormLines = f => f.lines.filter(l => l.plan).map(l => ({plan:l.plan, q:parseQty(String(l.q || "1"))}));
/* ---------- Page ---------- */
function subPlansHtml(){
  const S = subState(), list = [...subPlans()].sort(byName), used = new Set(subsList().flatMap(s => s.hist.flatMap(h => h.lines.map(l => l.plan))));
  return `<section class="panel stack"><h2>Plans</h2>
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Plan</th><th class="l">Billed</th><th>Price</th><th class="l">Usage</th><th class="l">Income account</th><th>Subscriptions</th><th></th></tr></thead><tbody>${list.map(p => { const n = subsList().filter(s => subLive(s) && subLines(s).some(l => l.plan === p.id)).length;
      return `<tr><td class="l"><strong>${esc(p.name)}</strong>${p.desc ? `<div class="hint">${esc(p.desc)}</div>` : ""}</td><td class="l">${SUB_EVERY[p.every]}</td><td class="amt">${p.price ? money(p.price) : `<span class="hint">Usage only</span>`}</td><td class="l">${p.unit ? `${NF0(p.incl || 0)} ${esc(p.unit)} included, then ${money(p.over || 0, false)} each` : "–"}</td><td class="l">${acctById(p.a) ? esc(acctLabel(acctById(p.a))) : `<span class="late">Choose one</span>`}</td><td class="amt">${n}</td>
        <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="sub-plan-edit" data-id="${p.id}">Edit</button>`, [used.has(p.id) ? "" : rmItem("sub-plan-del", p.id, "Delete", "", "danger")].filter(Boolean), `More actions for ${esc(p.name)}`)}</td></tr>`; }).join("")}</tbody></table></div>`
      : emptyState("No plans yet", "A plan is what you sell on repeat: a price per seat or unit each week, month, quarter or year, and optionally usage charged over an allowance.", `<button class="btn primary" data-act="sub-plan-new">New plan</button>`)}</section>`;
}
const NF0 = n => Number(n).toLocaleString("en-US", {maximumFractionDigits:4});
function subListHtml(){
  const S = subState(), all = [...subsList()].sort((a, b) => b.no.localeCompare(a.no)), list = all.filter(s => S.show === "all" || !(subLastDay(s) && subLastDay(s) < TODAY));
  if (!all.length) return `<section class="panel">${emptyState("No subscriptions yet", subPlans().length ? "Start one for a customer: it invoices each period in advance, prorates changes and bills usage over the allowance." : "Add a plan first, then start subscriptions for your customers.", subPlans().length ? `<button class="btn primary" data-act="sub-new">New subscription</button>` : `<button class="btn primary" data-act="sub-plan-new">New plan</button>`)}</section>`;
  const rows = list.map(s => { const p = partyById(s.p), [st, tone] = subStatus(s), due = subDue(s), pend = subPending(s), next = (() => { const B = subBilled(s), last = subLastDay(s), skip = new Set(s.skip || []); for (let k = s.first || 0; k < 5000; k++){ const d = subDate(s, k); if (last && d > last) return ""; if (!B.per.has(k) && !skip.has(k)) return d; } return ""; })();
    const live = !(subLastDay(s) && subLastDay(s) < TODAY), hasUse = subLines(s).some(l => (subPlan(l.plan) || {}).unit);
    return `<tr><td class="l"><button class="acct" data-act="sub-open" data-id="${s.id}" aria-expanded="${S.open === s.id}">${esc(s.no)}</button></td><td class="l">${esc(p ? p.name : "Deleted customer")}</td><td class="l">${esc(subLinesText(subLines(s)))}</td><td class="l">${SUB_EVERY[s.every]}</td><td class="amt">${live ? money(subMrrAt(s, TODAY) || subMrrOf(subLines(s), s.every)) : "–"}</td>
      <td class="${due.length ? "late" : ""}">${next ? fmtDate(next, true) : "–"}${due.length > 1 ? ` <span class="hint">(${due.length} due)</span>` : ""}</td><td>${stPill(st, tone)}${s.term > 0 && !s.end ? `<div class="hint">${s.renew ? `Renews ${fmtDate(subRenewal(s), true)}` : `Term ends ${fmtDate(subTermEnd(s), true)}`}</div>` : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(live ? `<button class="btn mini-btn" data-act="sub-chg" data-id="${s.id}">Change</button>` : "", [
        hasUse && live ? rmItem("sub-use", s.id, "Record usage") : "", pend.lines.length ? rmItem("sub-bill", s.id, "Bill changes and usage now") : "",
        rmItem("sub-edit", s.id, "Edit terms"), live && !s.end ? rmItem("sub-cancel", s.id, "Cancel") : "", s.end ? rmItem("sub-uncancel", s.id, "Undo the cancellation") : "",
        subEntries(s).length ? "" : rmItem("sub-del", s.id, "Delete", "", "danger")].filter(Boolean), `More actions for ${esc(s.no)}`)}</td></tr>
      ${S.open === s.id ? `<tr><td colspan="8" style="background:var(--panel-2,transparent)">${subDetail(s)}</td></tr>` : ""}`; }).join("");
  return `<section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Subscriptions</h2><div class="seg-ctl">${[["active", "Current"], ["all", "All"]].map(([k, l]) => `<button class="btn ${S.show === k ? "on" : ""}" data-act="sub-show" data-v="${k}" aria-pressed="${S.show === k}">${l}</button>`).join("")}</div></div>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">No.</th><th class="l">Customer</th><th class="l">Plans</th><th class="l">Billed</th><th>MRR</th><th>Next invoice</th><th>Status</th><th></th></tr></thead><tbody>${rows || `<tr><td colspan="8" class="hint">No current subscriptions. Choose All to see ended ones.</td></tr>`}</tbody></table></div></section>`;
}
function subDetail(s){
  const inv = subEntries(s).sort((a, b) => b.date.localeCompare(a.date)), pend = subPending(s), use = [...(s.usage || [])].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20), B = subBilled(s);
  const ctrl = e => e.lines.filter(l => acctById(l.a) && acctById(l.a).sub === "ar").reduce((t, l) => t + l.d - l.c, 0);
  return `<div class="stack" style="padding:6px 0">
    <div><strong>History</strong><ul style="margin:4px 0;padding-left:18px">${s.hist.map(h => `<li>${fmtDate(h.date)}: ${esc(h.d)} <span class="hint">MRR ${money(h.mrr, false)}</span></li>`).join("")}${s.end ? `<li>${fmtDate(s.end)}: last day of service${s.why ? ` (${esc(s.why)})` : ""}</li>` : ""}</ul></div>
    ${pend.lines.length ? `<p class="msg" style="margin:0">Waiting for the next invoice: ${pend.lines.map(l => `${esc(l.desc)} ${money(Math.round(parseQty(l.q) * parseMoney(l.p)), false)}`).join("; ")}. <button class="btn mini-btn" data-act="sub-bill" data-id="${s.id}">Bill now</button></p>` : ""}
    <div><strong>Invoices</strong>${inv.length ? `<table class="ledger" style="margin-top:4px"><tbody>${inv.map(e => `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.inv.no)}</button>${e.wait ? " " + stPill("Awaiting approval", "warn") : ""}</td><td class="l">${e.subs.k != null ? esc(subPeriodText(s, e.subs.k)) : "Changes and usage"}</td><td class="amt">${money(ctrl(e))}</td></tr>`).join("")}</tbody></table>` : ` <span class="hint">None yet.</span>`}</div>
    ${use.length ? `<div><strong>Usage</strong><table class="ledger" style="margin-top:4px"><tbody>${use.map(u => { const p = subPlan(u.plan); return `<tr><td>${fmtDate(u.date, true)}</td><td class="l">${esc(p ? p.name : "")}</td><td class="amt">${NF0(u.q)} ${esc(p && p.unit || "")}</td><td>${B.use.has(u.id) ? stPill("Billed", "muted") : stPill("Not billed", "warn")}</td><td>${B.use.has(u.id) ? "" : `<button class="x" data-act="sub-use-del" data-id="${s.id}" data-u="${u.id}" aria-label="Delete this usage">×</button>`}</td></tr>`; }).join("")}</tbody></table></div>` : ""}
  </div>`;
}
function subMrrHtml(){
  const mv = subMovement(), now = subMrr(), live = subsList().filter(s => subMrrAt(s, TODAY) > 0), custs = new Set(live.map(s => s.p)), last = mv[mv.length - 2] || mv[mv.length - 1];
  const churnRate = last && last.start ? Math.round(last.churn * 1000 / last.start) / 10 : 0;
  return `<div class="cards crm-kpis">
      <div class="panel"><span class="hint">MRR</span><b>${cur(now)}</b><span class="hint">Monthly recurring revenue</span></div>
      <div class="panel"><span class="hint">ARR</span><b>${cur(now * 12)}</b><span class="hint">MRR × 12</span></div>
      <div class="panel"><span class="hint">Active subscriptions</span><b>${live.length}</b><span class="hint">${plural(custs.size, "customer", "customers")}${custs.size ? `, ${money(Math.round(now / custs.size), false)} each a month` : ""}</span></div>
      <div class="panel"><span class="hint">Churn, last period</span><b>${churnRate}%</b><span class="hint">MRR lost over MRR at its start</span></div>
    </div>
    <section class="panel stack"><h2>MRR by period</h2><p class="hint" style="margin:0">How recurring revenue moved each fiscal period: new subscriptions, upgrades (expansion), downgrades (contraction) and cancellations (churn). Usage charges aren’t recurring and aren’t counted.</p>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Period ending</th><th>Start</th><th>New</th><th>Expansion</th><th>Contraction</th><th>Churn</th><th>End</th><th>Subscriptions</th></tr></thead><tbody>${mv.map(r => `<tr><td class="l">${fmtDate(r.p.end)}</td><td class="amt">${money(r.start)}</td><td class="amt">${r.nw ? money(r.nw) : "–"}</td><td class="amt">${r.exp ? money(r.exp) : "–"}</td><td class="amt">${r.con ? money(-r.con) : "–"}</td><td class="amt">${r.churn ? money(-r.churn) : "–"}</td><td class="amt"><strong>${money(r.end)}</strong></td><td class="amt">${r.subs}</td></tr>`).join("")}</tbody></table></div></section>`;
}
function subFormsHtml(){
  const S = subState(); let h = "";
  const dims = (list, sel, attr, word) => `<label><span class="lbl">${word}${REQ}</span><select ${attr}>${[...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(x.code)} ${esc(x.name)}</option>`).join("")}</select></label>`;
  const linesEd = (f, g, every) => `<table class="lines" style="max-width:640px"><thead><tr><th>Plan${REQ}</th><th class="amt">Quantity${REQ}</th><th class="amt">Per ${SUB_UNIT[every] || "period"}</th><th></th></tr></thead><tbody>${f.lines.map((l, i) => { const p = subPlan(l.plan), q = parseQty(String(l.q || "1"));
    return `<tr><td><select data-subf="${g}:plan" data-i="${i}" aria-label="Plan, line ${i + 1}"><option value="">Choose plan</option>${[...subPlans()].sort(byName).filter(x => !every || x.every === every).map(x => `<option value="${x.id}" ${x.id === l.plan ? "selected" : ""}>${esc(x.name)} (${money(x.price, false)})</option>`).join("")}</select></td><td class="amt"><input class="amt" data-subf="${g}:q" data-i="${i}" value="${esc(l.q)}" inputmode="decimal" style="width:6em" aria-label="Quantity, line ${i + 1}"></td><td class="amt">${p && q > 0 ? money(Math.round(p.price * q), false) : ""}</td><td><button class="x" data-act="sub-line-rm" data-g="${g}" data-i="${i}" aria-label="Remove line ${i + 1}">×</button></td></tr>`; }).join("")}</tbody>
    <tfoot><tr><td><button class="btn" data-act="sub-line-add" data-g="${g}">Add a plan</button></td><td></td><td class="amt"><strong>${money(subLinesAmt(subFormLines(f).filter(l => l.q > 0)), false)}</strong></td><td></td></tr></tfoot></table>`;
  if (S.plan){ const f = S.plan;
    h += `<section class="panel stack" id="sub-plan-form"><h2>${f.id ? `Plan ${esc(f.name)}` : "New plan"}</h2><div class="fields hdr">
      <label><span class="lbl">Name${REQ}</span><input data-subf="plan:name" value="${esc(f.name)}" placeholder="Pro, per seat"></label>
      <label><span class="lbl">Billed${REQ}</span><select data-subf="plan:every" ${f.inUse ? "disabled" : ""}>${Object.entries(SUB_EVERY).map(([k, l]) => `<option value="${k}" ${k === f.every ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label><span class="lbl">Price per unit or seat${REQ}</span><input data-subf="plan:price" value="${esc(f.price)}" inputmode="decimal" placeholder="0.00"></label>
      <label><span class="lbl">Income account${REQ}</span><select data-subf="plan:a">${docAcctOptions(f.a, "ar")}</select></label>
      <label><span class="lbl">Usage counted in</span><input data-subf="plan:unit" value="${esc(f.unit)}" placeholder="Optional: API calls, hours, GB"></label>
      ${String(f.unit).trim() ? `<label><span class="lbl">Included each period</span><input data-subf="plan:incl" value="${esc(f.incl)}" inputmode="decimal"></label><label><span class="lbl">Price for each one over</span><input data-subf="plan:over" value="${esc(f.over)}" inputmode="decimal" placeholder="0.00"></label>` : ""}
      <label class="wide" style="grid-column:1/-1"><span class="lbl">Description</span><input data-subf="plan:desc" value="${esc(f.desc)}"></label></div>
      ${f.inUse ? `<p class="hint" style="margin:0">Subscriptions use this plan, so how often it’s billed can’t change. A new price applies from each subscription’s next invoice.</p>` : ""}
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="sub-x" data-f="plan">Cancel</button><button class="btn primary" data-act="sub-plan-save">Save plan</button></div></section>`; }
  if (S.sub){ const f = S.sub, every = f.every;
    h += `<section class="panel stack" id="sub-form"><h2>${f.id ? `Terms of ${esc(f.no)}` : "New subscription"}</h2><div class="fields hdr">
      <label><span class="lbl">Customer${REQ}</span><select data-subf="sub:p" ${f.id ? "disabled" : ""}><option value="">Choose customer</option>${pickParties("customer", f.p).map(p => `<option value="${p.id}" ${p.id === f.p ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      ${f.id ? "" : `<label><span class="lbl">Billed${REQ}</span><select data-subf="sub:every">${Object.entries(SUB_EVERY).filter(([k]) => subPlans().some(p => p.every === k)).map(([k, l]) => `<option value="${k}" ${k === every ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label><span class="lbl">Starts${REQ}</span>${dateBox(`data-subf="sub:start"`, f.start)}</label>`}
      <label><span class="lbl">Term, in ${SUB_UNIT[every] || "period"}s</span><input data-subf="sub:term" value="${esc(f.term)}" inputmode="numeric" placeholder="Blank: no term"></label>
      ${String(f.term).trim() && +f.term > 0 ? `<label class="chk" style="align-self:end"><input type="checkbox" data-subf="sub:renew" ${f.renew ? "checked" : ""}> Renews automatically for another term</label>
      <label><span class="lbl">Remind me, days before</span><input data-subf="sub:notice" value="${esc(f.notice)}" inputmode="numeric"></label>` : ""}
      ${dims(books.locations, f.loc, 'data-subf="sub:loc"', "Location")}${dims(books.departments, f.dept, 'data-subf="sub:dept"', "Department")}
      ${every !== "month" && every !== "week" ? `<label class="chk" style="align-self:end;grid-column:1/-1"><input type="checkbox" data-subf="sub:rr" ${f.rr ? "checked" : ""}> Recognize each invoice’s plan charges over the fiscal periods it covers (through Amortization & deferrals)</label>` : ""}
      ${f.id ? "" : `<label class="chk" style="grid-column:1/-1"><input type="checkbox" data-subf="sub:past" ${f.past ? "checked" : ""}> Already invoiced up to today (only invoice from the next period on)</label>`}
      </div>${f.id ? "" : linesEd(f, "sub", every)}
      ${partyById(f.p) && partyById(f.p).cur ? `<p class="hint" style="margin:0">${esc(partyById(f.p).name)} is billed in ${esc(partyById(f.p).cur)}, so these prices are in ${esc(partyById(f.p).cur)}.</p>` : ""}
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="sub-x" data-f="sub">Cancel</button><button class="btn primary" data-act="sub-save">${f.id ? "Save terms" : "Start subscription"}</button></div></section>`; }
  if (S.chg){ const f = S.chg, s = subById(f.id); if (s){ const k = f.date ? subPeriodOf(s, f.date) : 0, a = subDate(s, k), b = subDate(s, k + 1), nl = subFormLines(f).filter(l => l.q > 0), diff = subLinesAmt(nl) - subLinesAmt(subLinesAt(s, f.date || TODAY));
    h += `<section class="panel stack" id="sub-chg-form"><h2>Change ${esc(s.no)}, ${esc((partyById(s.p) || {}).name || "")}</h2><p class="hint" style="margin:0">Upgrade, downgrade, add or remove plans and seats. Dated inside a period, the difference for the days left is prorated onto the next invoice (a credit when it goes down).</p>
      <div class="fields hdr"><label><span class="lbl">Takes effect${REQ}</span>${dateBox(`data-subf="chg:date"`, f.date)}</label></div>${linesEd(f, "chg", s.every)}
      ${f.date && diff && f.date > a ? `<p class="hint" style="margin:0">Prorated: ${money(Math.round(diff * daysBetween(f.date, b) / daysBetween(a, b)), false)} for ${daysBetween(f.date, b)} of ${daysBetween(a, b)} days, then ${money(subLinesAmt(nl), false)} a ${SUB_UNIT[s.every]}.</p>` : ""}
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="sub-x" data-f="chg">Cancel</button><button class="btn primary" data-act="sub-chg-save">Save change</button></div></section>`; } }
  if (S.use){ const f = S.use, s = subById(f.id); if (s){ const ups = subLines(s).map(l => subPlan(l.plan)).filter(p => p && p.unit);
    h += `<section class="panel stack" id="sub-use-form"><h2>Record usage for ${esc(s.no)}, ${esc((partyById(s.p) || {}).name || "")}</h2><div class="fields hdr">
      <label><span class="lbl">Plan${REQ}</span><select data-subf="use:plan">${ups.map(p => `<option value="${p.id}" ${p.id === f.plan ? "selected" : ""}>${esc(p.name)} (${esc(p.unit)})</option>`).join("")}</select></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-subf="use:date"`, f.date)}</label><label><span class="lbl">Quantity${REQ}</span><input data-subf="use:q" value="${esc(f.q)}" inputmode="decimal"></label></div>
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="sub-x" data-f="use">Cancel</button><button class="btn primary" data-act="sub-use-save">Record</button></div></section>`; } }
  if (S.cancel){ const f = S.cancel, s = subById(f.id); if (s)
    h += `<section class="panel stack" id="sub-cancel-form"><h2>Cancel ${esc(s.no)}, ${esc((partyById(s.p) || {}).name || "")}</h2><p class="hint" style="margin:0">Nothing is invoiced for periods starting after the last day of service. Time already invoiced isn’t credited: issue a credit note if you refund it. Usage up to then can still be billed with Bill now.</p><div class="fields hdr">
      <label><span class="lbl">Last day of service${REQ}</span>${dateBox(`data-subf="cancel:date"`, f.date)}</label><label><span class="lbl">Reason</span><input data-subf="cancel:why" value="${esc(f.why)}" placeholder="Optional"></label></div>
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="sub-x" data-f="cancel">Keep it</button><button class="btn danger" data-act="sub-cancel-save">Cancel subscription</button></div></section>`; }
  return h;
}
function renderSubscriptions(){
  const S = subState();
  const tabs = `<div class="seg sub-tabs" role="group" aria-label="Subscriptions">${[["subs", "Subscriptions"], ["plans", "Plans"], ["mrr", "Recurring revenue"]].map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="sub-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>`;
  const due = subDueAll();
  return `<div class="stack">${tabs}${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${due.length && S.tab === "subs" ? `<div class="msg" style="margin:0">${plural(due.length, "invoice is", "invoices are")} due, for ${plural(new Set(due.map(x => x.s.id)).size, "subscription", "subscriptions")}. <button class="btn primary mini-btn" data-act="sub-run">Create ${due.length === 1 ? "it" : "them"}</button></div>` : ""}
    ${subFormsHtml()}${S.tab === "plans" ? subPlansHtml() : S.tab === "mrr" ? subMrrHtml() : subListHtml()}</div>`;
}
X.view["subscriptions"] = renderSubscriptions;
X.pageActs["subscriptions"] = b => b("sub-new", "New subscription", true) + b("sub-plan-new", "New plan", false);
X.forms.push(() => { const S = ui.x && ui.x.subs; return S ? [S.plan && ["plan", S.plan], S.sub && ["subscription", S.sub], S.chg && ["change", S.chg], S.use && ["usage", S.use], S.cancel && ["cancellation", S.cancel]].filter(Boolean) : []; });
X.input.push(t => {
  const S = ui.x && ui.x.subs; if (!S || !t.dataset.subf || t.type === "checkbox" || t.tagName === "SELECT") return false;
  const [g, k] = t.dataset.subf.split(":"), f = S[g]; if (!f) return true;
  if (t.dataset.i != null) f.lines[+t.dataset.i][k] = t.value; else f[k] = t.value;
  return true;
});
X.change.push(t => {
  const S = ui.x && ui.x.subs; if (!S || !t.dataset.subf) return false;
  const [g, k] = t.dataset.subf.split(":"), f = S[g]; if (!f) return true;
  const v = t.type === "checkbox" ? t.checked : t.value;
  if (t.dataset.i != null) f.lines[+t.dataset.i][k] = v; else f[k] = v;
  if (g === "sub" && k === "every") f.lines = f.lines.map(l => subPlan(l.plan) && subPlan(l.plan).every !== v ? {plan:"", q:l.q} : l);
  if (t.tagName === "SELECT" || t.type === "checkbox" || k === "q" || k === "date" || k === "unit" || k === "term") render();
  return true;
});
X.act["sub-tab"] = b => { const S = subState(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["sub-show"] = b => { subState().show = b.dataset.v; render(); };
X.act["sub-open"] = b => { const S = subState(); S.open = S.open === b.dataset.id ? "" : b.dataset.id; render(); };
X.act["sub-x"] = b => { subState()[b.dataset.f] = null; render(); };
X.act["sub-line-add"] = b => { const f = subState()[b.dataset.g]; if (f){ f.lines.push({plan:"", q:"1"}); render(); } };
X.act["sub-line-rm"] = b => { const f = subState()[b.dataset.g]; if (f){ f.lines.splice(+b.dataset.i, 1); if (!f.lines.length) f.lines.push({plan:"", q:"1"}); render(); } };
X.act["sub-run"] = () => subRunDue();
X.act["sub-bill"] = b => subBillNow(b.dataset.id);
X.act["sub-plan-new"] = () => { const S = subState(), inc = postable().find(a => baseCat(a.cat) === "income-rev"); S.plan = {id:"", name:"", every:"month", price:"", a:inc ? inc.id : "", unit:"", incl:"", over:"", desc:"", msg:""}; S.tab = "plans"; S.msg = ""; render(); foFocus("#sub-plan-form"); };
X.act["sub-plan-edit"] = b => { const S = subState(), p = subPlan(b.dataset.id); if (!p) return;
  S.plan = {...p, price:centsToInput(p.price), incl:p.unit ? String(p.incl || 0) : "", over:p.unit ? centsToInput(p.over || 0) : "", unit:p.unit || "", desc:p.desc || "", inUse:subsList().some(s => s.hist.some(h => h.lines.some(l => l.plan === p.id))), msg:""}; S.msg = ""; render(); foFocus("#sub-plan-form"); };
X.act["sub-plan-save"] = () => {
  const S = subState(), f = S.plan; if (!f) return; f.msg = "";
  const price = parseAmt(f.price), unit = String(f.unit).trim(), incl = unit ? parseQty(String(f.incl || "0")) : 0, over = unit ? parseAmt(String(f.over || "0")) : 0;
  if (!String(f.name).trim()) f.msg = "Name the plan, such as “Pro, per seat”.";
  else if (subPlans().some(p => p.id !== f.id && nameCmp(p.name, f.name.trim()) === 0)) f.msg = `There’s already a plan called ${f.name.trim()}.`;
  else if (isNaN(price) || price < 0) f.msg = "Enter the price per unit or seat (0 for usage only).";
  else if (!acctById(f.a) || acctById(f.a).header) f.msg = "Choose the income account it’s booked to.";
  else if (unit && (isNaN(incl) || incl < 0)) f.msg = "Enter how many are included each period, or 0.";
  else if (unit && (isNaN(over) || over < 0)) f.msg = "Enter the price for each one over the allowance.";
  else if (!unit && price === 0) f.msg = "A plan without usage needs a price.";
  if (f.msg){ render(); return; }
  const old = f.id && subPlan(f.id), rec = {id:old ? old.id : uid(), name:f.name.trim(), every:old && f.inUse ? old.every : f.every, price, a:f.a, ...(unit ? {unit, incl, over} : {}), ...(String(f.desc || "").trim() ? {desc:f.desc.trim()} : {})};
  if (old){ for (const k of Object.keys(old)) delete old[k]; Object.assign(old, rec); } else subPlans().push(rec);
  S.plan = null; S.msg = `${old ? "Saved" : "Added"} plan ${rec.name}.`; S.bad = false; persist(); render();
};
X.act["sub-plan-del"] = b => { if (!armed(b)) return; books.subPlans = subPlans().filter(p => p.id !== b.dataset.id); persist(); render(); };
X.act["sub-new"] = () => {
  const S = subState();
  if (!subPlans().length){ S.tab = "plans"; S.msg = "Add a plan first: it sets the price and how often it’s billed."; S.bad = true; render(); return; }
  const d = bkDefaultDims(), every = ["month", "year", "quarter", "week"].find(k => subPlans().some(p => p.every === k));
  S.sub = {id:"", no:subNextNo(), p:"", every, start:TODAY, term:"", renew:true, notice:"30", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, rr:false, past:false, lines:[{plan:"", q:"1"}], msg:""};
  S.tab = "subs"; S.msg = ""; render(); foFocus("#sub-form");
};
X.act["sub-edit"] = b => { const S = subState(), s = subById(b.dataset.id); if (!s) return; S.sub = {id:s.id, no:s.no, p:s.p, every:s.every, start:s.start, term:s.term ? String(s.term) : "", renew:!!s.renew, notice:String(s.notice ?? 30), loc:s.loc, dept:s.dept, rr:!!s.rr, lines:[], msg:""}; S.msg = ""; render(); foFocus("#sub-form"); };
X.act["sub-save"] = () => {
  const S = subState(), f = S.sub; if (!f) return; f.msg = "";
  const term = String(f.term).trim() === "" ? 0 : parseInt(f.term, 10), notice = String(f.notice).trim() === "" ? 30 : parseInt(f.notice, 10), lines = subFormLines(f);
  if (!f.id && !partyById(f.p)) f.msg = "Choose the customer.";
  else if (!f.id && !f.start) f.msg = "Pick the start date.";
  else if (!(term >= 0) || String(term) !== String(f.term).trim() && String(f.term).trim() !== "") f.msg = `Enter the term as a whole number of ${SUB_UNIT[f.every]}s, or leave it blank.`;
  else if (!(notice >= 0)) f.msg = "Enter the reminder as a number of days.";
  else if (!locById(f.loc) || !deptById(f.dept)) f.msg = "Choose a location and department.";
  else if (!f.id) f.msg = subLinesProblem(lines, f.every);
  if (f.msg){ render(); return; }
  if (f.id){ const s = subById(f.id); Object.assign(s, {term, renew:term > 0 && !!f.renew, notice, loc:f.loc, dept:f.dept, rr:!!f.rr && f.every !== "month" && f.every !== "week"});
    S.sub = null; S.msg = `Saved the terms of ${s.no}.`; S.bad = false; persist(); render(); return; }
  const s = {id:uid(), no:f.no || subNextNo(), p:f.p, start:f.start, every:f.every, hist:[], term, renew:term > 0 && !!f.renew, notice, loc:f.loc, dept:f.dept, first:0, skip:[], usage:[], ...(f.rr && f.every !== "month" && f.every !== "week" ? {rr:true} : {})};
  s.hist.push({id:uid(), date:f.start, lines, mrr:subMrrOf(lines, f.every), k:"start", d:`Started: ${subLinesText(lines)}`});
  if (f.past && f.start <= TODAY) s.first = subPeriodOf(s, TODAY) + 1;
  subsList().push(s); S.sub = null; S.open = s.id;
  S.msg = `Started ${s.no} for ${partyById(s.p).name}: ${money(subLinesAmt(lines), false)} a ${SUB_UNIT[s.every]}.${subDue(s).length ? ` ${plural(subDue(s).length, "invoice is", "invoices are")} due; choose Create to make ${subDue(s).length === 1 ? "it" : "them"}.` : ""}`; S.bad = false;
  persist(); render();
};
X.act["sub-chg"] = b => { const S = subState(), s = subById(b.dataset.id); if (!s) return; S.chg = {id:s.id, date:TODAY < s.start ? s.start : TODAY, lines:subLines(s).map(l => ({plan:l.plan, q:String(l.q)})), msg:""}; S.msg = ""; render(); foFocus("#sub-chg-form"); };
X.act["sub-chg-save"] = () => {
  const S = subState(), f = S.chg, s = f && subById(f.id); if (!s) return;
  const lines = subFormLines(f); f.msg = subChangeProblem(s, f.date, lines);
  const before = subLinesAt(s, f.date);
  if (!f.msg && JSON.stringify(before) === JSON.stringify(lines)) f.msg = "Nothing has changed.";
  if (!f.msg && isLocked(f.date)) f.msg = lockErr(f.date);
  if (f.msg){ render(); return; }
  const m0 = subMrrOf(before, s.every), m1 = subMrrOf(lines, s.every), same = s.hist.findIndex(h => h.date === f.date && h.k === "change" && !subBilled(s).chg.has(h.id));
  const rec = {id:uid(), date:f.date, lines, mrr:m1, k:"change", d:`${m1 > m0 ? "Upgraded" : m1 < m0 ? "Downgraded" : "Changed"} to ${subLinesText(lines)}`};
  if (same > 0) s.hist[same] = rec; else if (s.hist[0].date === f.date && s.hist.length === 1 && !subEntries(s).length) s.hist[0] = {...s.hist[0], lines, mrr:m1, d:`Started: ${subLinesText(lines)}`}; else s.hist.push(rec);
  S.chg = null; S.open = s.id; S.msg = `Changed ${s.no}: MRR ${money(m0, false)} to ${money(m1, false)}.`; S.bad = false; persist(); render();
};
X.act["sub-use"] = b => { const S = subState(), s = subById(b.dataset.id); if (!s) return; const p = subLines(s).map(l => subPlan(l.plan)).find(p => p && p.unit); S.use = {id:s.id, plan:p ? p.id : "", date:TODAY, q:"", msg:""}; S.msg = ""; render(); foFocus("#sub-use-form"); };
X.act["sub-use-save"] = () => {
  const S = subState(), f = S.use, s = f && subById(f.id); if (!s) return;
  const q = parseQty(String(f.q)); f.msg = "";
  if (!subPlan(f.plan) || !subPlan(f.plan).unit) f.msg = "Choose the plan the usage is for.";
  else if (!f.date) f.msg = "Pick the date.";
  else if (f.date < s.start || (subLastDay(s) && f.date > subLastDay(s))) f.msg = "The date is outside the subscription.";
  else if (isNaN(q) || q <= 0) f.msg = "Enter the quantity used.";
  if (f.msg){ render(); return; }
  (s.usage ||= []).push({id:uid(), date:f.date, plan:f.plan, q});
  S.use = null; S.open = s.id; S.msg = `Recorded ${NF0(q)} ${subPlan(f.plan).unit} for ${s.no}. Anything over the allowance goes on the next invoice.`; S.bad = false; persist(); render();
};
X.act["sub-use-del"] = b => { const s = subById(b.dataset.id); if (!s) return; if (subBilled(s).use.has(b.dataset.u)) return; s.usage = (s.usage || []).filter(u => u.id !== b.dataset.u); persist(); render(); };
X.act["sub-cancel"] = b => { const S = subState(), s = subById(b.dataset.id); if (!s) return; const k = subPeriodOf(s, TODAY < s.start ? s.start : TODAY); S.cancel = {id:s.id, date:addDays(subDate(s, k + 1), -1), why:"", msg:""}; S.msg = ""; render(); foFocus("#sub-cancel-form"); };
X.act["sub-cancel-save"] = () => {
  const S = subState(), f = S.cancel, s = f && subById(f.id); if (!s) return;
  if (!f.date){ f.msg = "Pick the last day of service."; render(); return; }
  if (f.date < addDays(s.start, -1)){ f.msg = "That’s before the subscription starts."; render(); return; }
  const B = subBilled(s), late = [...B.per].filter(k => subDate(s, k) > f.date);
  if (late.length){ f.msg = `Periods after that are already invoiced (from ${fmtDate(subDate(s, Math.min(...late)))}). Delete those invoices first, or pick a later date.`; render(); return; }
  s.end = f.date; if (String(f.why).trim()) s.why = f.why.trim(); else delete s.why;
  S.cancel = null; S.msg = `${s.no} ends on ${fmtDate(f.date)}.`; S.bad = false; persist(); render();
};
X.act["sub-uncancel"] = b => { const s = subById(b.dataset.id); if (!s) return; delete s.end; delete s.why; const S = subState(); S.msg = `${s.no} carries on.`; S.bad = false; persist(); render(); };
X.act["sub-del"] = b => { if (!armed(b)) return; const s = subById(b.dataset.id); if (!s || subEntries(s).length) return; books.subs = subsList().filter(x => x !== s); persist(); render(); };
