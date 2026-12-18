"use strict";
/* ---------- Customer deposits and vendor prepayments ----------
   Money taken from a customer before there's an invoice is held in a liability, "Customer deposits"; money paid to a vendor
   before their bill arrives is an asset, "Vendor prepayments". Each is the account with pp: "ar" or "ap", made on first use
   (ppEnsure). Every line on them names the party (p), so what is held for each is the sum of its lines (ppHeld).
   Receivables, Deposits and Payables, Prepayments; the form is ui.pp = {kind, mode, pid, date, amt, bank, loc, dept, memo,
   picks:{doc no.: amount as typed}, msg}. Entries carry ppay = {kind, m}:
   - m "rec": the bank and the deposit account;
   - m "apply": the deposit account and the invoice's or bill's own control lines, naming it (inv), so aging settles it;
   - m "refund": the money paid back. */
const PP = {
  ar:{acct:"Customer deposits", cat:"liab-op", sign:-1, one:"deposit", One:"Deposit", many:"deposits", tab:"Deposits", Party:"Customer", parties:"customers", kind:"customer", doc:"invoice"},
  ap:{acct:"Vendor prepayments", cat:"asset-op", sign:1, one:"prepayment", One:"Prepayment", many:"prepayments", tab:"Prepayments", Party:"Vendor", parties:"vendors", kind:"vendor", doc:"bill"},
};
const ppAcct = kind => books.accounts.find(a => a.pp === kind && !a.header) || null;
function ppEnsure(kind){
  let a = ppAcct(kind); if (a) return a;
  const cat = PP[kind].cat, code = nextCode(cat);
  const parent = books.accounts.find(h => h.header && secOf(h.cat) === secOf(cat) && baseCat(h.cat) === cat);
  let id = "a" + code; if (books.accounts.some(x => x.id === id)) id = "a" + uid();
  a = {id, code, name:PP[kind].acct, cat, pp:kind, ...(parent ? {parent:parent.id} : {})};
  books.accounts.push(a);
  return a;
}
// What is held for each party, up to a date (all dates when none): {pid: cents}. Lines with no party count under "".
function ppHeld(kind, asOf){
  const a = ppAcct(kind), m = {}; if (!a) return m;
  for (const e of books.entries){
    if (asOf && e.date > asOf) break;
    for (const l of e.lines) if (l.a === a.id){ const k = l.p || ""; m[k] = (m[k] || 0) + PP[kind].sign * (l.d - l.c); }
  }
  return m;
}
// The location and department of the party's latest deposit line, else the usual defaults.
function ppDims(kind, pid){
  const a = ppAcct(kind), d = bkDefaultDims();
  if (a && pid) for (let i = books.entries.length - 1; i >= 0; i--){ const l = books.entries[i].lines.find(x => x.a === a.id && x.p === pid); if (l) return {loc:l.loc || d.loc, dept:l.dept || d.dept}; }
  return {loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept};
}
const ppPicked = P => Object.values(P.picks).reduce((t, v) => { const n = parseAmt(v); return t + (isNaN(n) ? 0 : n); }, 0);
// Applying: tick the oldest open documents until what's held runs out.
function ppAutoPicks(P){
  P.picks = {};
  let left = Math.max(0, ppHeld(P.kind, P.date || TODAY)[P.pid] || 0);
  for (const o of openInvoices(P.kind, P.pid)){ if (left <= 0) break; const v = Math.min(left, o.open); P.picks[o.no] = centsToInput(v); left -= v; }
}
function ppSetParty(P, pid){
  P.pid = pid; P.picks = {}; P.msg = "";
  const d = ppDims(P.kind, pid); P.loc = d.loc; P.dept = d.dept;
  const held = Math.max(0, ppHeld(P.kind)[pid] || 0);
  if (P.mode === "refund") P.amt = held ? centsToInput(held) : "";
  if (P.mode === "apply") ppAutoPicks(P);
}
function ppOpen(kind, mode, pid = ""){
  const b = bankAccounts()[0];
  ui.pp = {kind, mode, pid:"", date:TODAY, amt:"", bank:b ? b.id : "", loc:"", dept:"", memo:"", picks:{}, msg:""};
  ppSetParty(ui.pp, pid);
  ui.ppMsg = null;
  const view = kind === "ar" ? "receivables" : "payables";
  ui.subView = {...(ui.subView || {}), [kind]:"pp"};
  if (ui.view === view) render(); else go(view);
  foFocus("#pp-form");
}
function ppProblem(P){
  const W = PP[P.kind];
  if (!partyById(P.pid)) return `Choose the ${W.kind}.`;
  if (!P.date) return "Pick the date.";
  if (isLocked(P.date)) return lockErr(P.date);
  if (books.locations.length && !locById(P.loc)) return "Choose the location.";
  if (books.departments.length && !deptById(P.dept)) return "Choose the department.";
  const held = ppHeld(P.kind, P.date)[P.pid] || 0;
  if (P.mode === "apply"){
    const open = new Map(openInvoices(P.kind, P.pid).map(o => [keyOf(o.no), o]));
    for (const [no, v] of Object.entries(P.picks)){
      if (!String(v).trim()) continue;
      const n = parseAmt(v), o = open.get(keyOf(no));
      if (isNaN(n) || n < 0) return `The amount for ${no} isn’t a number.`;
      if (o && n > o.open) return `${no} has only ${NF.format(o.open / 100)} open.`;
    }
    const total = ppPicked(P);
    if (!total) return `Tick the ${W.doc}s to apply the ${W.one} to.`;
    if (total > held) return `Only ${NF.format(Math.max(0, held) / 100)} is held for ${partyById(P.pid).name} on ${fmtDate(P.date)}.`;
    return "";
  }
  if (!acctById(P.bank)) return "Choose the bank account.";
  const amt = parseAmt(P.amt);
  if (isNaN(amt) || amt <= 0) return "Enter the amount.";
  if (P.mode === "refund" && amt > held) return `Only ${NF.format(Math.max(0, held) / 100)} is held for ${partyById(P.pid).name} on ${fmtDate(P.date)}.`;
  return "";
}
const ppMemo = (P, p, nos) => P.memo.trim() || (P.mode === "rec" ? (P.kind === "ar" ? `Deposit from ${p.name}` : `Prepayment to ${p.name}`)
  : P.mode === "refund" ? (P.kind === "ar" ? `Deposit refunded to ${p.name}` : `Prepayment refunded by ${p.name}`)
  : `${PP[P.kind].One} applied to ${nos.join(", ")}`);
function ppSave(){
  const P = ui.pp; if (!P || ppProblem(P)) return;
  const W = PP[P.kind], p = partyById(P.pid), dep = ppEnsure(P.kind), dims = {loc:P.loc, dept:P.dept}, lines = [];
  const side = (debit, v) => debit ? {d:v, c:0} : {d:0, c:v};
  // A customer deposit is a credit to the deposit account, a vendor prepayment a debit.
  const intoDep = P.kind === "ap";
  let total = 0, nos = [];
  if (P.mode === "apply"){
    const ctrlDefault = sortedAccounts().find(a => a.sub === P.kind && !a.header);
    for (const o of openInvoices(P.kind, P.pid)){
      const v = P.picks[o.no]; if (v === undefined) continue;
      const amt = parseAmt(v); if (isNaN(amt) || !amt) continue;
      total += amt; nos.push(o.no);
      const nat = l => P.kind === "ar" ? l.d - l.c : l.c - l.d;
      const cl = docCtrlLines(P.kind, o.no, P.pid).filter(l => nat(l) > 0), base = cl.reduce((t, l) => t + nat(l), 0);
      if (!cl.length || !base){ lines.push({a:ctrlDefault.id, ...side(P.kind === "ap", amt), p:P.pid, inv:o.no, ...dims}); continue; }
      let left = amt;
      cl.forEach((l, i) => { const x = i === cl.length - 1 ? left : Math.round(amt * nat(l) / base); left -= x; if (x) lines.push({a:l.a, ...side(P.kind === "ap", x), p:P.pid, inv:o.no, loc:l.loc, dept:l.dept}); });
    }
    lines.push({a:dep.id, ...side(P.kind === "ar", total), p:P.pid, ...dims});
    const pairs = icPairs(lines);
    if (pairs.length){
      const rec = icAcct("rec"), pay = icAcct("pay");
      if (!rec || !pay){ P.msg = `The ${W.doc}s are in another location and there are no intercompany accounts to balance it. Add them in Settings, Accounts, or choose the ${W.doc}’s location.`; render(); return; }
      lines.push(...icLines(pairs, rec.id, pay.id));
    }
  } else {
    total = parseAmt(P.amt);
    const toDep = P.mode === "rec" ? intoDep : !intoDep;
    lines.push({a:dep.id, ...side(toDep, total), p:P.pid, ...dims}, {a:P.bank, ...side(!toDep, total), p:P.pid, ...dims});
  }
  for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
  const e = {id:uid(), no:nextJeNo(), date:P.date, memo:ppMemo(P, p, nos), lines, ppay:{kind:P.kind, m:P.mode}};
  books.entries.push(e); sortEntries(books.entries);
  const what = P.mode === "rec" ? `Recorded a ${W.one} of ${NF.format(total / 100)} ${P.kind === "ar" ? "from" : "to"} ${p.name}`
    : P.mode === "refund" ? `Recorded a refund of ${NF.format(total / 100)} ${P.kind === "ar" ? "to" : "from"} ${p.name}`
    : `Applied ${NF.format(total / 100)} of ${p.name}’s ${W.one} to ${nos.join(", ")}`;
  ui.pp = null; ui.ppMsg = {kind:P.kind, text:`${what} as ${e.no}.`};
  persist(); render();
}
function ppInput(t, typing){
  const P = ui.pp; if (!P) return false;
  if (t.dataset.ppPick){
    const no = t.dataset.ppPick;
    if (t.checked){ const o = openInvoices(P.kind, P.pid).find(x => keyOf(x.no) === keyOf(no)), left = Math.max(0, (ppHeld(P.kind, P.date || TODAY)[P.pid] || 0) - ppPicked(P)); P.picks[no] = centsToInput(Math.min(o ? o.open : 0, left)); }
    else delete P.picks[no];
    P.msg = ""; render(); return true;
  }
  if (t.dataset.ppAmt){ if (String(t.value).trim()) P.picks[t.dataset.ppAmt] = t.value; else delete P.picks[t.dataset.ppAmt]; ppRefresh(); return true; }
  const k = t.dataset.pp; if (!k) return false;
  P.msg = "";
  if (k === "pid"){ ppSetParty(P, t.value); render(); return true; }
  P[k] = t.value;
  if (typing){ ppRefresh(); return true; }
  render(); return true;
}
// Updates the message, total and Save button while typing, without redrawing the form.
function ppRefresh(){
  const P = ui.pp; if (!P) return;
  const why = ppProblem(P), m = $("#pp-msg"), b = $("#pp-save"), t = $("#pp-total");
  if (m){ m.textContent = why || P.msg || ""; m.className = "msg " + (why || P.msg ? "bad" : ""); }
  if (b) b.disabled = !!why;
  if (t) t.textContent = NF.format(ppPicked(P) / 100);
}
function renderPpForm(){
  const P = ui.pp; if (!P) return "";
  const W = PP[P.kind], p = partyById(P.pid), why = ppProblem(P), heldNow = P.pid ? ppHeld(P.kind, P.date || TODAY)[P.pid] || 0 : 0;
  const title = P.mode === "rec" ? `Record a ${W.one}` : P.mode === "refund" ? `Refund a ${W.one}` : `Apply a ${W.one}`;
  const intro = P.mode === "rec" ? (P.kind === "ar" ? "Money a customer pays before you invoice them. It’s held as a liability, Customer deposits, until you apply it to their invoice." : "Money paid to a vendor before their bill arrives. It’s held as an asset, Vendor prepayments, until you apply it to their bill.")
    : P.mode === "refund" ? (P.kind === "ar" ? "Money paid back to a customer out of their deposit." : "Money a vendor pays back out of a prepayment.")
    : `Takes what’s held off the ${W.doc}s ticked, so they show as paid. No money moves: it was ${P.kind === "ar" ? "received" : "paid"} when the ${W.one} was recorded.`;
  const parties = pickParties(W.kind, P.pid), held = P.mode === "rec" ? {} : ppHeld(P.kind);
  const list = P.mode === "rec" ? parties : parties.filter(x => (held[x.id] || 0) > 0 || x.id === P.pid);
  const bankLbl = P.mode === "rec" ? (P.kind === "ar" ? "Deposit to" : "Pay from") : (P.kind === "ar" ? "Refund from" : "Deposit to");
  const docs = P.mode === "apply" && P.pid ? openInvoices(P.kind, P.pid) : [];
  const docRows = docs.map(o => { const v = P.picks[o.no], on = v !== undefined;
    return `<tr class="${on ? "on" : ""}"><td><input type="checkbox" data-pp-pick="${esc(o.no)}" ${on ? "checked" : ""} aria-label="Apply to ${esc(o.no)}"></td>
      <td class="l">${esc(o.no)}</td><td>${fmtDate(o.date, true)}</td><td>${fmtDate(o.due, true)}</td><td class="amt">${money(o.open)}</td>
      <td class="amt"><input class="amt" inputmode="decimal" data-pp-amt="${esc(o.no)}" value="${esc(v ?? "")}" placeholder="0.00" aria-label="Amount to apply to ${esc(o.no)}"></td></tr>`; }).join("");
  return `<section class="panel stack" id="pp-form">
    <h2>${title}</h2>
    <p class="hint" style="margin:0">${intro}</p>
    <div class="fields hdr">
      <label><span class="lbl">${W.Party}${REQ}</span><select data-pp="pid"><option value="">Choose ${W.kind}</option>${list.map(x => `<option value="${x.id}" ${x.id === P.pid ? "selected" : ""}>${esc(x.name)}${P.mode !== "rec" ? ` (${NF.format((held[x.id] || 0) / 100)} held)` : ""}</option>`).join("")}</select></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-pp="date"`, P.date)}</label>
      ${P.mode === "apply" ? "" : `<label><span class="lbl">Amount${REQ}</span><input data-pp="amt" inputmode="decimal" value="${esc(P.amt)}"></label>
      <label><span class="lbl">${bankLbl}${REQ}</span><select data-pp="bank"><option value="">Choose bank account</option>${bankAccounts().map(a => `<option value="${a.id}" ${a.id === P.bank ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>`}
      <label><span class="lbl">Location${REQ}</span><select data-pp="loc">${dimOptions(books.locations, P.loc, "location")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-pp="dept">${dimOptions(books.departments, P.dept, "department")}</select></label>
      <label>Description<input data-pp="memo" value="${esc(P.memo)}" placeholder="${esc(p ? ppMemo({...P, memo:""}, p, Object.keys(P.picks)) : "")}"></label>
    </div>
    ${P.mode !== "rec" && p ? `<p style="margin:0">${NF.format(Math.max(0, heldNow) / 100)} is held for ${esc(p.name)} on ${fmtDate(P.date || TODAY)}.</p>` : ""}
    ${P.mode === "apply" && p ? (docs.length ? `<div class="st-wrap"><table class="aging rec-table"><thead><tr><th></th><th class="l">${W.doc === "invoice" ? "Invoice" : "Bill"} no.</th><th>Date</th><th>Due</th><th class="amt">Open</th><th class="amt">Apply</th></tr></thead><tbody>${docRows}</tbody>
      <tfoot><tr><td colspan="5" class="l">Total applied</td><td class="amt" id="pp-total">${NF.format(ppPicked(P) / 100)}</td></tr></tfoot></table></div>`
      : `<p class="hint" style="margin:0">${esc(p.name)} has no open ${W.doc}s. Apply the ${W.one} once the ${W.doc} is entered, or refund it.</p>`) : ""}
    <div class="form-foot"><span class="msg ${why || P.msg ? "bad" : ""}" id="pp-msg">${esc(why || P.msg)}</span>
      <button class="btn" data-act="pp-cancel">Cancel</button><button class="btn primary" data-act="pp-save" id="pp-save" ${why ? "disabled" : ""}>${P.mode === "rec" ? `Record ${W.one}` : P.mode === "refund" ? "Record refund" : `Apply ${W.one}`}</button></div>
  </section>`;
}
function renderPrepay(kind){
  const W = PP[kind], a = ppAcct(kind), held = ppHeld(kind), M = ui.ppMsg && ui.ppMsg.kind === kind ? ui.ppMsg.text : "";
  const rows = Object.entries(held).filter(([pid, v]) => v).map(([pid, v]) => ({p:partyById(pid), pid, v, open:pid ? openInvoices(kind, pid) : []}))
    .sort((x, y) => nameCmp(x.p ? x.p.name : "", y.p ? y.p.name : ""));
  const total = rows.reduce((t, r) => t + r.v, 0);
  const body = rows.map(r => {
    const openAmt = r.open.reduce((t, o) => t + o.open, 0), can = r.v > 0 && r.open.length && r.p;
    const main = can ? `<button class="btn mini-btn" data-act="pp-open" data-kind="${kind}" data-m="apply" data-id="${r.pid}">Apply</button>`
      : r.p && r.v > 0 ? `<button class="btn mini-btn" data-act="pp-open" data-kind="${kind}" data-m="refund" data-id="${r.pid}">Refund</button>` : "";
    return `<tr><td class="l">${r.p ? `<button class="acct" data-act="party" data-sub="${kind}" data-id="${r.pid}">${esc(r.p.name)}</button>` : `<span class="hint">No ${W.kind} named</span>`}</td>
      <td class="amt">${money(r.v)}</td>
      <td>${r.v < 0 ? stPill("Applied more than held", "bad") : can ? stPill(`${plural(r.open.length, `open ${W.doc}`, `open ${W.doc}s`)}`, "warn") : stPill("Waiting", "muted")}</td>
      <td class="amt">${r.open.length ? money(openAmt) : ""}</td>
      <td>${r.p ? rowMenu(main, [can ? rmItem("pp-open", r.pid, "Refund", `data-kind="${kind}" data-m="refund"`) : "", rmItem("pp-open", r.pid, `Record another ${W.one}`, `data-kind="${kind}" data-m="rec"`), rmItem("party", r.pid, "Open ledger", `data-sub="${kind}"`)], `More actions for ${r.p.name}`) : ""}</td></tr>`;
  }).join("");
  const recent = books.entries.filter(e => e.ppay && e.ppay.kind === kind).slice(-15).reverse().map(e => {
    const l = e.lines.find(x => a && x.a === a.id) || {}, p = partyById(l.p), amt = e.lines.filter(x => a && x.a === a.id).reduce((t, x) => t + W.sign * (x.d - x.c), 0);
    const typ = e.ppay.m === "apply" ? "Applied" : e.ppay.m === "refund" ? "Refund" : W.One;
    return `<tr><td>${fmtDate(e.date, true)}</td><td class="l">${typ}</td><td class="l">${esc(p ? p.name : "")}</td><td class="l">${esc(e.memo || "")}</td><td class="amt">${money(Math.abs(amt))}</td><td><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button></td></tr>`;
  }).join("");
  return `<div class="sub-wrap stack">
    ${M ? `<p class="msg ok" style="margin:0">${esc(M)}</p>` : ""}
    ${ui.pp && ui.pp.kind === kind ? renderPpForm() : ""}
    <section class="panel stack">
      <div class="ent-head"><h2>${W.many[0].toUpperCase() + W.many.slice(1)} held <span class="hint">(${cur(total)})</span></h2>
        <div class="row"><button class="btn primary" data-act="pp-open" data-kind="${kind}" data-m="rec" data-id="">Record a ${W.one}</button></div></div>
      <p class="hint" style="margin:0">${kind === "ar" ? "Money customers paid before being invoiced, held in Customer deposits (a liability) until it’s applied to their invoices or refunded." : "Money paid to vendors before their bills, held in Vendor prepayments (an asset) until it’s applied to their bills or refunded."} Apply it once the ${W.doc} is entered: that settles the ${W.doc} without moving money again.</p>
      ${rows.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">${W.Party}</th><th class="amt">Held</th><th>Status</th><th class="amt">Open ${W.doc}s</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`
        : emptyState(`No ${W.many} held`, `Record a ${W.one} when ${kind === "ar" ? "a customer pays before you invoice them" : "you pay a vendor before their bill arrives"}.`, "")}
    </section>
    ${recent ? `<section class="panel"><h2>Recent</h2><div class="st-wrap"><table class="aging"><thead><tr><th>Date</th><th class="l">Type</th><th class="l">${W.Party}</th><th class="l">Description</th><th class="amt">Amount</th><th>Entry</th></tr></thead><tbody>${recent}</tbody></table></div></section>` : ""}
  </div>`;
}
// Home: parties holding money that could settle open documents.
function ppAttention(att){
  for (const kind of ["ar", "ap"]){
    if (!ppAcct(kind)) continue;
    let n = 0, amt = 0;
    for (const [pid, v] of Object.entries(ppHeld(kind))) if (v > 0 && pid && openInvoices(kind, pid).length){ n++; amt += v; }
    if (n) att.push(["pp-" + kind, kind === "ar" ? `${plural(n, "customer has a deposit", "customers have deposits")} to apply to open invoices` : `${plural(n, "vendor has a prepayment", "vendors have prepayments")} to apply to open bills`, amt]);
  }
}
