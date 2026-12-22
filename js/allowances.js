"use strict";
/* ---------- Customer allowances (Receivables, view "allowances"; names prefixed alw) ----------
   Retailers take markdown money, co-op advertising and rebates as a share of what they buy. A program (books.alwProgs
   [{id, p customer, name, kind, pct, from, to?}]) accrues pct of the customer's net sales (revenue lines of invoices and sales
   receipts, less credit notes) each fiscal period: alwPost posts e.alw {prog, end} on the period end, debiting "Customer
   allowances" (revenue, so net sales drop) and crediting "Accrued customer allowances" (a liability), split by location and
   department like the sales, every line naming the customer. When the customer takes a deduction from a payment, Record a
   deduction (ui.x.alw.ded) posts e.alwd {no DED-0001, inv, kind}: receivables for that invoice are credited (split over its
   receivables lines, so aging settles it), what's accrued for the customer is used first and the rest goes to the allowances
   account. Posted accruals don't change when sales do later. */
const ALW_KINDS = {markdown:"Markdown money", coop:"Co-op advertising", rebate:"Volume rebate", short:"Shortage or damage", other:"Other"};
const alwProgs = () => books.alwProgs || (books.alwProgs = []);
const alwSt = () => ((ui.x ||= {}).alw ||= {form:null, ded:null, msg:"", bad:false});
const alwExp = () => acctEnsure("Customer allowances", "income-rev");
const alwLiab = () => acctEnsure("Accrued customer allowances", "liab-op");
const alwFind = (name, cat) => postable().find(x => keyOf(x.name) === keyOf(name) && baseCat(x.cat) === cat) || null;
// Fiscal periods from one date's period to another's.
function alwPeriods(from, to){ const out = [], a = monthAt(from); for (let k = 0; k < 600; k++){ const m = monthMove(a, k); if (m.start > to) break; out.push(m); } return out; }
const alwIsDoc = e => (e.inv && e.inv.kind === "ar") || (e.cn && e.cn.kind === "ar") || !!e.sr;
const alwCust = e => (e.lines.find(l => l.p && subOf(l.a) === "ar") || e.lines.find(l => l.p) || {}).p || "";
// Net sales to a customer between two dates, by "loc|dept": revenue lines of invoices, sales receipts and credit notes.
function alwSales(pid, from, to){
  const m = new Map(), skip = new Set([alwFind("Customer allowances", "income-rev")].filter(Boolean).map(a => a.id));
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    if (!alwIsDoc(e) || alwCust(e) !== pid) continue;
    for (const l of e.lines){ const a = acctById(l.a); if (!a || baseCat(a.cat) !== "income-rev" || skip.has(a.id) || l.tx) continue; const k = `${l.loc || ""}|${l.dept || ""}`; m.set(k, (m.get(k) || 0) + l.c - l.d); }
  }
  return m;
}
const alwSum = m => [...m.values()].reduce((t, v) => t + v, 0);
const alwPosted = () => { const s = new Set(); for (const e of books.entries) if (e.alw) s.add(`${e.alw.prog}|${e.alw.end}`); return s; };
// Accruals due: each program's ended periods not posted yet, with something to accrue.
function alwDue(){
  const done = alwPosted(), out = [], last = addDays(TODAY, -1);
  for (const g of alwProgs()){
    if (!partyById(g.p) || !g.from || g.from > last) continue;
    for (const m of alwPeriods(g.from, g.to && g.to < last ? g.to : last)){
      if (m.end > last || done.has(`${g.id}|${m.end}`)) continue;
      const from = g.from > m.start ? g.from : m.start, to = g.to && g.to < m.end ? g.to : m.end, by = alwSales(g.p, from, to);
      const base = alwSum(by), amt = Math.round(base * (+g.pct || 0) / 100);
      if (amt > 0) out.push({g, m, by, base, amt, locked:isLocked(m.end)});
    }
  }
  return out;
}
// Splits an amount over "loc|dept" weights in whole cents (largest remainder), ignoring negative weights.
function alwSplit(amt, by){
  const parts = [...by].filter(([, v]) => v > 0), tot = parts.reduce((t, [, v]) => t + v, 0);
  if (!tot){ const d = bkDefaultDims(); return [{loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, v:amt}]; }
  const raw = parts.map(([k, v]) => { const [loc, dept] = k.split("|"); const x = amt * v / tot; return {loc, dept, v:Math.floor(x), r:x - Math.floor(x)}; });
  let left = amt - raw.reduce((t, p) => t + p.v, 0);
  for (const p of [...raw].sort((a, b) => b.r - a.r)){ if (left <= 0) break; p.v++; left--; }
  return raw.filter(p => p.v);
}
function alwPost(){
  const due = alwDue().filter(d => !d.locked); if (!due.length) return 0;
  const exp = alwExp(), liab = alwLiab();
  for (const d of due){
    const lines = [];
    for (const p of alwSplit(d.amt, d.by)) lines.push({a:exp.id, d:p.v, c:0, loc:p.loc, dept:p.dept, p:d.g.p, alw:d.g.id}, {a:liab.id, d:0, c:p.v, loc:p.loc, dept:p.dept, p:d.g.p, alw:d.g.id});
    for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
    books.entries.push({id:uid(), no:nextJeNo(), date:d.m.end, memo:`${ALW_KINDS[d.g.kind] || "Allowance"} accrued: ${d.g.name}, ${d.m.label}`, lines, alw:{prog:d.g.id, end:d.m.end}});
  }
  sortEntries(books.entries); return due.length;
}
// What's held for a customer on a date: the accrued allowances liability lines that name them.
function alwHeld(pid, asOf = "9999-12-31"){
  const L = alwFind("Accrued customer allowances", "liab-op"); if (!L) return 0;
  let t = 0; for (const e of books.entries){ if (e.date > asOf) break; for (const l of e.lines) if (l.a === L.id && l.p === pid) t += l.c - l.d; }
  return t;
}
function alwBalances(){
  const L = alwFind("Accrued customer allowances", "liab-op"), m = new Map(), get = p => m.get(p) || (m.set(p, {p, acc:0, used:0, held:0, ded:0}), m.get(p));
  for (const g of alwProgs()) get(g.p);
  for (const e of books.entries){
    if (e.alwd){ const p = alwCust(e); if (p) get(p).ded += e.lines.filter(l => l.inv && subOf(l.a) === "ar").reduce((t, l) => t + l.c - l.d, 0); }
    if (!L) continue;
    for (const l of e.lines) if (l.a === L.id && l.p){ const r = get(l.p); if (l.c > l.d) r.acc += l.c - l.d; else r.used += l.d - l.c; r.held += l.c - l.d; }
  }
  return [...m.values()].filter(r => partyById(r.p)).sort((a, b) => nameCmp(partyById(a.p).name, partyById(b.p).name));
}
const alwNextDed = () => { let n = 0; for (const e of books.entries) if (e.alwd){ const x = /(\d+)$/.exec(e.alwd.no || ""); if (x) n = Math.max(n, +x[1]); } return "DED-" + String(n + 1).padStart(4, "0"); };
/* ----- Program form ----- */
function alwFormProblem(f){
  if (!partyById(f.p)) return "Choose the customer.";
  if (!String(f.name || "").trim()) return "Type a name for the program, such as 2027 markdown money.";
  const pct = Number(String(f.pct).replace(/[%,\s]/g, ""));
  if (!(pct > 0 && pct <= 100)) return "Type the percentage of net sales to accrue, such as 3.";
  if (!f.from) return "Pick the date the program starts.";
  if (f.to && f.to < f.from) return "The end date can’t be before the start date.";
  const g = f.id && alwProgs().find(x => x.id === f.id);
  if (g){
    const posted = books.entries.filter(e => e.alw && e.alw.prog === g.id);
    if (posted.length && (f.p !== g.p || pct !== +g.pct || f.from !== g.from)) return "Accruals have been posted for this program, so only its name, kind and end date can change. To change the rest, end it and start a new one.";
    if (posted.length && f.to && posted.some(e => e.alw.end > f.to && monthAt(f.to).m.end !== e.alw.end)) return "Accruals are posted after that end date. Delete those entries first, or pick a later date.";
  }
  return "";
}
function alwFormSave(){
  const S = alwSt(), f = S.form, why = alwFormProblem(f); if (why){ S.msg = why; S.bad = true; render(); return; }
  const v = {p:f.p, name:f.name.trim(), kind:ALW_KINDS[f.kind] ? f.kind : "other", pct:Number(String(f.pct).replace(/[%,\s]/g, "")), from:f.from, ...(f.to ? {to:f.to} : {})};
  const g = f.id && alwProgs().find(x => x.id === f.id);
  if (g){ Object.assign(g, v); if (!f.to) delete g.to; } else alwProgs().push({id:uid(), ...v});
  S.form = null; S.msg = `Saved ${v.name}.`; S.bad = false; persist(); render();
}
function alwFormHtml(f){
  const why = alwFormProblem(f);
  return `<section class="panel stack" id="alw-form"><h2>${f.id ? "Change the program" : "New allowance program"}</h2>
    <div class="fields hdr" style="margin:0">
      <label><span class="lbl">Customer${REQ}</span><select data-alw="p"><option value="">Choose a customer</option>${pickParties("customer", f.p).map(p => `<option value="${p.id}" ${p.id === f.p ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Name${REQ}</span><input data-alw="name" value="${esc(f.name)}" placeholder="2027 markdown money"></label>
      <label><span class="lbl">Kind${REQ}</span><select data-alw="kind">${Object.entries(ALW_KINDS).map(([k, n]) => `<option value="${k}" ${k === f.kind ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label><span class="lbl">Share of net sales %${REQ}</span><input data-alw="pct" inputmode="decimal" value="${esc(f.pct)}" placeholder="3"></label>
      <label><span class="lbl">Starts${REQ}</span>${dateBox(`data-alw="from"`, f.from)}</label>
      <label>Ends${dateBox(`data-alw="to"`, f.to || "")}</label></div>
    <div class="form-foot" style="margin:0"><span class="msg ${why ? "bad" : ""}" id="alw-fmsg">${esc(why)}</span>
      <button class="btn" data-act="alw-cancel">Cancel</button><button class="btn primary" data-act="alw-save" id="alw-fsave" ${why ? "disabled" : ""}>Save</button></div></section>`;
}
/* ----- Deduction form ----- */
const alwOpenInv = D => (openInvoices("ar", D.pid).find(o => keyOf(o.no) === keyOf(D.no)) || {open:0}).open;
function alwDedProblem(D){
  if (!partyById(D.pid)) return "Choose the customer who took the deduction.";
  if (!D.no) return "Choose the invoice the deduction was taken from.";
  const amt = parseAmt(D.amt), open = alwOpenInv(D);
  if (!D.date) return "Pick the date of the deduction.";
  if (isLocked(D.date)) return lockErr(D.date);
  if (isNaN(amt) || amt <= 0) return "Enter the amount deducted.";
  if (amt > open) return `${D.no} has only ${NF.format(open / 100)} open.`;
  return "";
}
function alwDedHtml(D){
  const why = alwDedProblem(D), inv = D.pid ? openInvoices("ar", D.pid) : [], held = D.pid ? Math.max(0, alwHeld(D.pid, D.date || TODAY)) : 0, amt = parseAmt(D.amt) || 0;
  const use = D.use ? Math.min(held, amt) : 0;
  return `<section class="panel stack" id="alw-ded"><h2>Record a deduction</h2>
    <p class="hint" style="margin:0">When a customer pays less than an invoice and the difference is an allowance they took, record it here. It takes the amount off what they owe on that invoice. What’s accrued for them is used first, and the rest lowers net sales through Customer allowances.</p>
    <div class="fields hdr" style="margin:0">
      <label><span class="lbl">Customer${REQ}</span><select data-alwd="pid"><option value="">Choose a customer</option>${pickParties("customer", D.pid).map(p => `<option value="${p.id}" ${p.id === D.pid ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Invoice${REQ}</span><select data-alwd="no"><option value="">${D.pid ? (inv.length ? "Choose an invoice" : "No open invoices") : "Choose the customer first"}</option>${inv.map(o => `<option value="${esc(o.no)}" ${keyOf(o.no) === keyOf(D.no) ? "selected" : ""}>${esc(o.no)}, ${NF.format(o.open / 100)} open</option>`).join("")}</select></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-alwd="date"`, D.date)}</label>
      <label><span class="lbl">Amount${REQ}</span><input data-alwd="amt" inputmode="decimal" value="${esc(D.amt)}"></label>
      <label><span class="lbl">Kind${REQ}</span><select data-alwd="kind">${Object.entries(ALW_KINDS).map(([k, n]) => `<option value="${k}" ${k === D.kind ? "selected" : ""}>${n}</option>`).join("")}</select></label>
      <label>Description<input data-alwd="memo" value="${esc(D.memo)}" placeholder="Retailer’s deduction reference"></label></div>
    <label class="check"><input type="checkbox" data-alwd="use" ${D.use ? "checked" : ""}> Use what’s accrued for this customer first (${NF.format(held / 100)} held)</label>
    <p class="hint" id="alw-dsplit" style="margin:0">${amt > 0 ? `${NF.format(use / 100)} from what’s accrued, ${NF.format((amt - use) / 100)} to Customer allowances.` : ""}</p>
    <div class="form-foot" style="margin:0"><span class="msg ${why ? "bad" : ""}" id="alw-dmsg">${esc(why)}</span>
      <button class="btn" data-act="alw-ded-cancel">Cancel</button><button class="btn primary" data-act="alw-ded-save" id="alw-dsave" ${why ? "disabled" : ""}>Record the deduction</button></div></section>`;
}
function alwDedSave(){
  const S = alwSt(), D = S.ded; if (!D || alwDedProblem(D)) return;
  const amt = parseAmt(D.amt), held = D.use ? Math.max(0, alwHeld(D.pid, D.date)) : 0, use = Math.min(held, amt), exp = alwExp(), liab = use ? alwLiab() : null;
  const ctrl = sortedAccounts().find(a => a.sub === "ar" && !a.header), cl = docCtrlLines("ar", D.no, D.pid).filter(l => l.d - l.c > 0), base = cl.reduce((t, l) => t + l.d - l.c, 0);
  const parts = cl.length && base ? (() => { let left = amt; return cl.map((l, i) => { const v = i === cl.length - 1 ? left : Math.round(amt * (l.d - l.c) / base); left -= v; return {a:l.a, loc:l.loc, dept:l.dept, v}; }); })()
    : [{a:ctrl.id, loc:onlyId(books.locations) || bkDefaultDims().loc, dept:onlyId(books.departments) || bkDefaultDims().dept, v:amt}];
  const lines = []; let uleft = use;
  parts.filter(x => x.v).forEach((x, i, arr) => {
    const u = i === arr.length - 1 ? uleft : Math.min(uleft, Math.round(use * x.v / amt)); uleft -= u;
    if (u) lines.push({a:liab.id, d:u, c:0, loc:x.loc, dept:x.dept, p:D.pid});
    if (x.v - u) lines.push({a:exp.id, d:x.v - u, c:0, loc:x.loc, dept:x.dept, p:D.pid});
    lines.push({a:x.a, d:0, c:x.v, loc:x.loc, dept:x.dept, p:D.pid, inv:D.no});
  });
  for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
  const no = alwNextDed(), e = {id:uid(), no:nextJeNo(), date:D.date, memo:D.memo.trim() || `${ALW_KINDS[D.kind]} deducted from ${D.no}`, lines, alwd:{no, inv:D.no, kind:D.kind}};
  books.entries.push(e); sortEntries(books.entries);
  S.ded = null; S.msg = `Recorded ${no}: ${NF.format(amt / 100)} off ${D.no}${use ? `, ${NF.format(use / 100)} of it from what was accrued` : ""}.`; S.bad = false;
  persist(); render();
}
/* ----- Page ----- */
function renderAllowances(){
  const S = alwSt(), due = alwDue(), bal = alwBalances(), posted = alwPosted(), progs = [...alwProgs()].sort((a, b) => nameCmp((partyById(a.p) || {}).name || "", (partyById(b.p) || {}).name || "") || a.from.localeCompare(b.from));
  const accrued = g => books.entries.filter(e => e.alw && e.alw.prog === g.id).reduce((t, e) => t + e.lines.filter(l => l.d > 0).reduce((s, l) => s + l.d, 0), 0);
  const ded = books.entries.filter(e => e.alwd).slice(-30).reverse();
  const okDue = due.filter(d => !d.locked);
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.form ? alwFormHtml(S.form) : ""}${S.ded ? alwDedHtml(S.ded) : ""}
    <section class="panel stack"><h2>Accruals due</h2>
      <p class="hint" style="margin:0">Each program accrues its share of the customer’s net sales (invoices and sales receipts less credit notes, before tax) at the end of every fiscal period, so allowances show in the period of the sales rather than when the customer deducts them.</p>
      ${due.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Customer</th><th class="l">Program</th><th class="l">Period</th><th class="amt">Net sales</th><th class="amt">Rate</th><th class="amt">To accrue</th></tr></thead><tbody>
        ${due.map(d => `<tr><td class="l">${esc(partyById(d.g.p).name)}</td><td class="l">${esc(d.g.name)}</td><td class="l">${esc(d.m.label)}${d.locked ? ` ${stPill("Closed", "muted")}` : ""}</td><td class="amt">${money(d.base, false)}</td><td class="amt">${+d.g.pct}%</td><td class="amt">${money(d.amt, false)}</td></tr>`).join("")}</tbody></table></div>
        <div class="form-foot" style="margin:0"><span class="hint">${due.length > okDue.length ? "Periods closed in the books can’t be posted. Reopen them, or leave them out." : ""}</span><button class="btn primary" data-act="alw-post" ${okDue.length ? "" : "disabled"}>Post ${plural(okDue.length, "accrual", "accruals")}</button></div>`
        : `<p class="hint" style="margin:0">${progs.length ? "Nothing to accrue: every ended period is posted." : "No programs yet."}</p>`}</section>
    <section class="panel stack"><h2>Programs</h2>
      ${progs.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Customer</th><th class="l">Program</th><th class="l">Kind</th><th class="amt">Rate</th><th class="l">Dates</th><th class="amt">Accrued</th><th></th></tr></thead><tbody>
        ${progs.map(g => { const p = partyById(g.p), used = [...posted].some(k => k.startsWith(g.id + "|"));
          return `<tr><td class="l">${esc(p ? p.name : "A customer since removed")}</td><td class="l">${esc(g.name)}</td><td class="l">${ALW_KINDS[g.kind] || "Other"}</td><td class="amt">${+g.pct}%</td>
            <td class="l">${esc(fmtDate(g.from))} to ${g.to ? esc(fmtDate(g.to)) : "no end"}${g.to && g.to < TODAY ? ` ${stPill("Ended", "muted")}` : ""}</td><td class="amt">${money(accrued(g), false)}</td>
            <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="alw-edit" data-id="${g.id}">Edit</button>`, used ? [] : [rmItem("alw-del", g.id, "Delete", "", "danger")], `More actions for ${esc(g.name)}`)}</td></tr>`; }).join("")}</tbody></table></div>`
        : emptyState("No allowance programs", "Add one for each customer that takes markdown money, co-op or rebates, at the share of net sales agreed.", `<button class="btn primary" data-act="alw-new">New program</button>`)}</section>
    <section class="panel stack"><h2>By customer</h2>
      ${bal.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Customer</th><th class="amt">Accrued</th><th class="amt">Used by deductions</th><th class="amt">Still held</th><th class="amt">Deductions taken</th></tr></thead><tbody>
        ${bal.map(r => `<tr><td class="l">${esc(partyById(r.p).name)}</td><td class="amt">${money(r.acc, false)}</td><td class="amt">${money(r.used, false)}</td><td class="amt${r.held < 0 ? " pn-neg" : ""}">${money(r.held, false)}</td><td class="amt">${money(r.ded, false)}</td></tr>`).join("")}</tbody></table></div>
        <p class="hint" style="margin:0">Still held is what’s accrued and not yet deducted. A customer deducting more than was accrued shows as Customer allowances in their period.</p>` : `<p class="hint" style="margin:0">Nothing accrued or deducted yet.</p>`}</section>
    <section class="panel stack"><h2>Deductions</h2>
      ${ded.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Deduction</th><th class="l">Date</th><th class="l">Customer</th><th class="l">Invoice</th><th class="l">Kind</th><th class="amt">Amount</th><th class="amt">From accrued</th></tr></thead><tbody>
        ${ded.map(e => { const p = partyById(alwCust(e)), L = alwFind("Accrued customer allowances", "liab-op"), amt = e.lines.filter(l => l.inv).reduce((t, l) => t + l.c - l.d, 0), u = L ? e.lines.filter(l => l.a === L.id).reduce((t, l) => t + l.d - l.c, 0) : 0;
          return `<tr><td class="l"><button class="acct" data-act="edit" data-je="1" data-id="${e.id}">${esc(e.alwd.no)}</button></td><td class="l">${esc(fmtDate(e.date))}</td><td class="l">${esc(p ? p.name : "")}</td><td class="l">${esc(e.alwd.inv)}</td><td class="l">${ALW_KINDS[e.alwd.kind] || "Other"}</td><td class="amt">${money(amt, false)}</td><td class="amt">${money(u, false)}</td></tr>`; }).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No deductions recorded yet.</p>`}</section></div>`;
}
VIEWS["allowances"] = "Customer allowances";
REPORT_DESC["allowances"] = "Markdown money, co-op and rebates accrued as a share of each customer’s net sales, and the deductions they take against them.";
X.view["allowances"] = renderAllowances;
X.pageActs["allowances"] = b => alwSt().form || alwSt().ded ? "" : b("alw-new", "New program", true) + b("alw-ded", "Record a deduction", false);
X.forms.push(() => { const S = ui.x && ui.x.alw; return S ? [S.form && ["allowance program", S.form], S.ded && ["deduction", S.ded]].filter(Boolean) : []; });
X.attention.push(att => { if (!alwProgs().length) return; const d = alwDue().filter(x => !x.locked); if (d.length) att.push(["go:allowances", `${plural(d.length, "customer allowance accrual is", "customer allowance accruals are")} due`, d.reduce((t, x) => t + x.amt, 0)]); });
X.act["alw-new"] = () => { const S = alwSt(); S.form = {p:"", name:"", kind:"markdown", pct:"", from:monthAt(TODAY).m.start, to:""}; S.ded = null; S.msg = ""; render(); foFocus("#alw-form"); };
X.act["alw-edit"] = b => { const g = alwProgs().find(x => x.id === b.dataset.id); if (!g) return; const S = alwSt(); S.form = {id:g.id, p:g.p, name:g.name, kind:g.kind, pct:String(g.pct), from:g.from, to:g.to || ""}; S.ded = null; S.msg = ""; render(); foFocus("#alw-form"); };
X.act["alw-cancel"] = () => { alwSt().form = null; render(); };
X.act["alw-save"] = () => alwFormSave();
X.act["alw-del"] = b => { if (!armed(b)) return; books.alwProgs = alwProgs().filter(g => g.id !== b.dataset.id); persist(); render(); };
X.act["alw-post"] = () => { const n = alwPost(); const S = alwSt(); S.msg = n ? `Posted ${plural(n, "accrual", "accruals")}.` : "Nothing to post."; S.bad = false; persist(); render(); };
X.act["alw-ded"] = b => { const S = alwSt(); S.ded = {pid:b.dataset.pid || "", no:b.dataset.no || "", date:TODAY, amt:"", kind:"markdown", memo:"", use:true}; S.form = null; S.msg = ""; render(); foFocus("#alw-ded"); };
X.act["alw-ded-cancel"] = () => { alwSt().ded = null; render(); };
X.act["alw-ded-save"] = () => alwDedSave();
function alwRefresh(id, why){ const m = $(id + "msg"), b = $(id + "save"); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; }
X.input.push(t => {
  const S = ui.x && ui.x.alw; if (!S) return false;
  if (t.dataset.alw && S.form){ S.form[t.dataset.alw] = t.value; alwRefresh("#alw-f", alwFormProblem(S.form)); return true; }
  if (t.dataset.alwd && S.ded && t.type !== "checkbox"){ S.ded[t.dataset.alwd] = t.value; alwRefresh("#alw-d", alwDedProblem(S.ded));
    const D = S.ded, amt = parseAmt(D.amt) || 0, held = D.pid ? Math.max(0, alwHeld(D.pid, D.date || TODAY)) : 0, use = D.use ? Math.min(held, amt) : 0, n = $("#alw-dsplit");
    if (n) n.textContent = amt > 0 ? `${NF.format(use / 100)} from what’s accrued, ${NF.format((amt - use) / 100)} to Customer allowances.` : "";
    return true; }
  return false;
});
X.change.push(t => {
  const S = ui.x && ui.x.alw; if (!S) return false;
  if (t.dataset.alw && S.form){ S.form[t.dataset.alw] = t.value; if (t.tagName === "SELECT") render(); else alwRefresh("#alw-f", alwFormProblem(S.form)); return true; }
  if (t.dataset.alwd && S.ded){
    const k = t.dataset.alwd; S.ded[k] = t.type === "checkbox" ? t.checked : t.value;
    if (k === "pid"){ S.ded.no = ""; }
    if (k === "no"){ const o = openInvoices("ar", S.ded.pid).find(x => keyOf(x.no) === keyOf(S.ded.no)); if (o && !S.ded.amt) S.ded.amt = ""; }
    if (t.tagName === "SELECT" || t.type === "checkbox") render(); else alwRefresh("#alw-d", alwDedProblem(S.ded));
    return true;
  }
  return false;
});
