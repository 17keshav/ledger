"use strict";
/* ---------- Ramp (Integrations, Ramp; view "ramp") ----------
   Four Ramp exports come in through one upload box, recognised by their headers (rampKind):
   - Card transactions (Merchant Name, Ramp Category, Transaction Date, Amount, Original Currency…, User, Ramp Department,
     Ramp Location, Card Display Name): one journal entry each, debit the account the Ramp Category maps to, credit the Ramp card
     liability (books.ramp.card, "Ramp card" made on first use); a negative amount, a refund, the other way round.
   - Reimbursements (Requester Name, Status, Transaction Date, Amount Paid By Business, Memo, Payment Cleared Date,
     QuickBooks Category…, QuickBooks Class…): approved ones post the expense on the transaction date against the reimbursements
     owed account (books.ramp.reim, "Employee reimbursements"); once Payment Cleared Date is filled in, a second entry pays it
     from the bank (books.ramp.bank). Rejected, draft and waiting ones are left out.
   - Bill Pay (Vendor, Status, Bill amount, Payment ID, Due date, Invoice date, Invoice number, QuickBooks Category…,
     QuickBooks Class…, Description): each bill becomes a bill (inv ap) for that vendor, which must already exist; one with a bill
     number the vendor already has is taken as already in the books. Paid ones also post the payment (a journal entry: debit
     payables naming the bill, credit the bank), dated Payment scheduled date.
   - Statement payments (Type, From, To, Amount, Date, Status, …, Transfer ID): each completed transfer of a Type mapped to
     "Card statement payment" (books.ramp.types {type key: "card"|"skip"}; statement, repayment and card types by default) debits
     the Ramp card and credits the bank. Other types are left out, since bills and reimbursements post from their own files.
   Categories (Ramp Category, or QuickBooks Category Code / name when it matches an account) map to accounts once
   (books.ramp.cats {category key: account id}); locations and departments (Ramp Location / Department, QuickBooks Class as the
   department) match yours by name or code, then books.ramp.locs / depts, then the defaults. Nothing in a file posts while any
   row has a problem. None of the exports has a transaction ID for cards or reimbursements, so those are known by their details
   plus how many identical rows came before (e.chan {ch:"ramp", k}); bills by vendor and number, payments by Payment ID or
   Transfer ID. */
const RAMP_COLS = {
  merchant:["merchantname", "merchant"],
  cat:["rampcategory", "spendcategory"],
  qcode:["quickbookscategorycode", "glcode", "accountcode"],
  qcat:["quickbookscategory", "accountingcategory", "glaccount"],
  qclass:["quickbooksclass", "class"],
  date:["transactiondate", "date"],
  amt:["amount", "usdamount", "transactionamount"],
  oamt:["originalcurrencyamount", "originalamount"],
  ocur:["originalcurrencycode", "originalcurrency"],
  rate:["conversionrate", "exchangerate"],
  user:["user", "username", "cardholder"],
  dept:["rampdepartment", "department"],
  loc:["ramplocation", "location"],
  card:["carddisplayname", "cardname"],
  // reimbursements
  req:["requestername", "requester", "employee"],
  sdate:["submitteddate"], stime:["submittedtime"],
  ramt:["amountpaidbybusiness", "amountpaid"],
  rcur:["currencypaidbybusiness"],
  memo:["memo", "notes", "remark"],
  cleared:["paymentcleareddate", "paiddate"],
  trip:["trip"], group:["expensegroup"],
  status:["status"],
  // bill pay
  vendor:["vendor", "vendorname"],
  bamt:["billamount", "amountdue", "total"],
  sched:["paymentscheduleddate", "paymentdate"],
  payid:["paymentid"],
  due:["duedate"],
  idate:["invoicedate", "billdate"],
  ino:["invoicenumber", "billnumber"],
  released:["releasedat"],
  pono:["purchaseordernumber", "ponumber"],
  desc:["description"],
  // statement payments
  type:["type", "transfertype"],
  from:["from"], to:["to"],
  tid:["transferid", "transactionid", "acharacenumber"],
};
const RAMP_KINDS = {card:"Card transactions", reim:"Reimbursements", bill:"Bill Pay", stmt:"Statement payments"};
const rampSet = () => books.ramp || (books.ramp = {card:"", reim:"", bank:"", loc:"", dept:"", cats:{}, locs:{}, depts:{}, types:{}});
const rampState = () => (ui.x ||= {}).ramp || (ui.x.ramp = {file:null, msg:"", bad:false});
const rampCatKey = s => keyOf(String(s || "").trim() || "(No category)");
function rampAcctOf(k, name, cat){
  const R = rampSet(), a = R[k] && acctById(R[k]); if (a && !a.header) return a.id;
  const n = acctEnsure(name, cat); R[k] = n.id; return n.id;
}
const rampCard = () => rampAcctOf("card", "Ramp card", "liab-op");
const rampReim = () => rampAcctOf("reim", "Employee reimbursements", "liab-op");
// A Ramp location or department: yours by name or code, then the one it's mapped to, then the default.
const rampDimHit = (list, v) => { const k = keyOf(v); return list.find(d => keyOf(d.name) === k || keyOf(d.code) === k || keyOf(dimLabel(d)) === k); };
function rampDim(list, v, map, def){
  const t = String(v || "").trim();
  if (t){ const x = rampDimHit(list, t); if (x) return x.id; const m = map[keyOf(t)]; if (m && list.some(d => d.id === m)) return m; }
  return list.some(d => d.id === def) ? def : "";
}
// Statement payment types: "card" or "skip", as mapped, else card for statement and repayment types.
const rampTypeOf = t => { const m = (rampSet().types || {})[keyOf(t || "(No type)")]; return m || (/statement|repay|card|autopay|balance/i.test(t || "") ? "card" : "skip"); };
// What a status means: "skip" (rejected, draft, cancelled), "wait" (not approved yet), "fail" (approved, payment failed), "paid" or "ok".
function rampStatus(s){
  const t = String(s || "").toLowerCase();
  if (/reject|declin|cancel|void|draft|archiv|delet|withdr/.test(t)) return "skip";
  if (/pending approval|awaiting|needs? (review|approval)|in review|submitted|^pending$|^review/.test(t)) return "wait";
  if (/fail|return/.test(t)) return "fail";
  if (/\bpaid\b|complete|cleared|reimbursed|settled|delivered/.test(t) && !/unpaid/.test(t)) return "paid";
  return "ok";
}
function rampKind(H){
  const has = k => RAMP_COLS[k].some(n => H.includes(n));
  if (has("merchant") && has("amt") && has("date")) return "card";
  if (has("req") && has("ramt")) return "reim";
  if (has("vendor") && has("bamt")) return "bill";
  if (has("type") && has("amt") && (has("tid") || (has("from") && has("to")))) return "stmt";
  return "";
}
const RAMP_EMPTY = probs => ({kind:"", items:[], probs, cats:[], unmapped:[], dims:{loc:[], dept:[]}, types:[]});
// Reads a Ramp export into {kind, items, probs, cats: [[key, name, count]], unmapped, dims: {loc, dept} values to map, types}.
function rampPlan(rows){
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return RAMP_EMPTY(["The file is empty."]);
  const H = rows[hi].map(normH), kind = rampKind(H);
  if (!kind) return RAMP_EMPTY(["This doesn’t look like a Ramp export. Export card transactions (Transactions), reimbursements (Reimbursements), bills (Bill Pay) or statement payments (Business account, Statement payments) as CSV."]);
  const C = {}; for (const k of Object.keys(RAMP_COLS)) C[k] = RAMP_COLS[k].map(n => H.indexOf(n)).find(i => i >= 0) ?? -1;
  if (kind === "card"){ C.memo = -1; C.status = -1; }
  if (kind === "stmt"){ C.date = H.indexOf("date"); C.memo = H.indexOf("remark"); }
  const R = rampSet(), get = (r, k) => C[k] < 0 ? "" : String(r[C[k]] ?? "").trim();
  const probs = [], items = [], seen = new Map(), have = chanKeys(), cats = new Map(), dims = {loc:new Set(), dept:new Set()}, types = new Map(), billSeen = new Set();
  const vendors = new Map(books.parties.filter(p => p.kind === "vendor").map(p => [keyOf(p.name), p.id]));
  const once = base => { const n = (seen.get(base) || 0) + 1; seen.set(base, n); return `${base}|${n}`; };
  const glAcct = (code, name) => postable().find(a => !a.header && ((code && a.code === code.split(/\s/)[0]) || (name && keyOf(a.name) === keyOf(name))));
  const needBank = () => !acctById(R.bank) && !probs.includes(RAMP_BANK) && probs.push(RAMP_BANK);
  rows.slice(hi + 1).forEach((r, i) => {
    if (!r.some(c => String(c).trim())) return;
    const ln = hi + i + 2, row = s => `Row ${ln}: ${s}`;
    const amtCol = {card:"amt", reim:"ramt", bill:"bamt", stmt:"amt"}[kind], amtS = get(r, amtCol), amt = parseMoney(amtS);
    const dateS = kind === "reim" ? get(r, "date") || get(r, "sdate") : kind === "bill" ? get(r, "idate") || get(r, "released") || get(r, "sched") : get(r, "date");
    const date = chanDate(dateS), st = C.status >= 0 ? rampStatus(get(r, "status")) : "ok", status = get(r, "status");
    const x = {kind, date, amt, status};
    if (st === "skip" || st === "wait"){ x.skip = st === "wait" ? "Waiting for approval" : status || "Left out"; x.who = get(r, kind === "reim" ? "req" : kind === "bill" ? "vendor" : "type"); items.push(x); return; }
    if (!date){ probs.push(row(`“${dateS}” isn’t a date.`)); return; }
    if (isNaN(amt)){ probs.push(row(`“${amtS}” isn’t an amount.`)); return; }
    if (!amt){ x.skip = "Nothing to post"; items.push(x); return; }
    // The account, location and department of an expense line.
    const expense = (catName, code) => {
      const gla = kind === "card" ? null : glAcct(code, catName), ck = rampCatKey(catName);
      x.cat = catName || "(No category)";
      x.a = gla ? gla.id : (R.cats[ck] && acctById(R.cats[ck]) ? R.cats[ck] : "");
      if (!gla){ const c = cats.get(ck) || [x.cat, 0]; c[1]++; cats.set(ck, c); }
      const lv = get(r, "loc"), dv = kind === "card" ? get(r, "dept") : get(r, "qclass");
      x.loc = rampDim(books.locations, lv, R.locs || {}, R.loc); x.dept = rampDim(books.departments, dv, R.depts || {}, R.dept);
      if (lv && !rampDimHit(books.locations, lv)) dims.loc.add(lv);
      if (dv && !rampDimHit(books.departments, dv)) dims.dept.add(dv);
      if (!x.loc) probs.push(row(`choose a location for “${lv || "no location"}”, or a default location under Settings.`));
      if (!x.dept) probs.push(row(`choose a department for “${dv || "no department"}”, or a default department under Settings.`));
    };
    const dims0 = () => { x.loc = rampDim(books.locations, "", {}, R.loc); x.dept = rampDim(books.departments, "", {}, R.dept); if (!x.loc || !x.dept) probs.push(row("choose a default location and department under Settings.")); };
    const closed = d => isLocked(d) && probs.push(row(`${fmtDate(d)} is in a closed period (the books are closed through ${fmtDate(lockDate())}).`));
    if (kind === "card"){
      const merchant = get(r, "merchant"), user = get(r, "user"), card = get(r, "card");
      Object.assign(x, {merchant, who:user, card, k:once(["ramp", date, keyOf(merchant), amt, keyOf(user), keyOf(card)].join("|")), p:vendors.get(keyOf(merchant)) || ""});
      const oc = get(r, "ocur"), oa = get(r, "oamt");
      if (oc && oa && keyOf(oc) !== keyOf(curCode())) x.fx = `${oc.toUpperCase()} ${oa}${get(r, "rate") ? ` at ${get(r, "rate")}` : ""}`;
      if (have.has(x.k)){ x.done = true; items.push(x); return; }
      expense(get(r, "cat")); closed(date); items.push(x); return;
    }
    if (kind === "reim"){
      const who = get(r, "req"), base = ["ramp-reim", keyOf(who), date, amt, get(r, "sdate"), keyOf(get(r, "stime"))].join("|"), k = once(base);
      Object.assign(x, {who, merchant:[get(r, "memo"), get(r, "trip"), get(r, "group")].filter(Boolean).join(", "), k});
      const rc = get(r, "rcur"); if (rc && keyOf(rc) !== keyOf(curCode())) x.fx = rc.toUpperCase();
      expense(get(r, "qcat"), get(r, "qcode"));
      if (have.has(k)) x.done = true; else closed(date);
      items.push(x);
      const cd = chanDate(get(r, "cleared"));
      if (cd && st !== "fail"){
        const y = {kind:"reimpay", date:cd, amt, who, k:`${k}|pay`, loc:x.loc, dept:x.dept, status};
        if (have.has(y.k)) y.done = true; else { closed(cd); needBank(); }
        items.push(y);
      }
      return;
    }
    if (kind === "bill"){
      const vn = get(r, "vendor"), pid = vendors.get(keyOf(vn)) || "", no = get(r, "ino") || get(r, "payid");
      Object.assign(x, {who:vn, p:pid, no, due:chanDate(get(r, "due")) || date, desc:get(r, "desc"), po:get(r, "pono"), k:`ramp-bill|${pid || keyOf(vn)}|${keyOf(no)}`});
      if (billSeen.has(x.k)){ x.skip = "Repeated row"; items.push(x); return; }
      billSeen.add(x.k);
      if (!pid) probs.push(row(`there’s no vendor named “${vn}”. Add it under Payables, Customers and vendors, then load the file again.`));
      if (!no) probs.push(row("the bill has no invoice number or payment ID."));
      const inBooks = pid && no && (have.has(x.k) || invNoTaken("ap", no, null, pid));
      if (inBooks) x.done = true; else { expense(get(r, "qcat"), get(r, "qcode")); closed(date); }
      items.push(x);
      if (st === "paid" && pid && no){
        const pd = chanDate(get(r, "sched")) || date, pk = `ramp-billpay|${get(r, "payid") ? keyOf(get(r, "payid")) : `${pid}|${keyOf(no)}`}`;
        const y = {kind:"billpay", date:pd, amt, who:vn, p:pid, no, k:pk, loc:x.loc, dept:x.dept, status};
        if (have.has(pk)) y.done = true;
        else if (inBooks){ const o = openInvoices("ap", pid).find(b => b.no === no); if (!o) y.done = "paid"; else y.amt = Math.min(amt, o.open); }
        if (!y.done){ closed(pd); needBank(); if (!y.loc){ const b = books.entries.find(e => sameDoc(e, "ap", no, pid)); const l = b && b.lines.find(l => l.loc); y.loc = (l && l.loc) || R.loc; y.dept = (l && l.dept) || R.dept; } }
        items.push(y);
      }
      return;
    }
    // Statement payments
    const type = get(r, "type"), tk = keyOf(type || "(No type)"), tc = types.get(tk) || [type || "(No type)", 0]; tc[1]++; types.set(tk, tc);
    const tid = get(r, "tid");
    Object.assign(x, {who:type, merchant:[get(r, "to"), get(r, "memo")].filter(Boolean).join(", "), k:tid ? `ramp-stmt|${keyOf(tid)}` : once(["ramp-stmt", date, amt, keyOf(type)].join("|"))});
    if (st === "fail"){ x.skip = status; items.push(x); return; }
    if (/process|initiat|schedul|pending|revers/i.test(status)){ x.skip = status; items.push(x); return; }
    if (rampTypeOf(type) !== "card"){ x.skip = "Not a card payment"; items.push(x); return; }
    if (have.has(x.k)){ x.done = true; items.push(x); return; }
    dims0(); closed(date); needBank(); items.push(x);
  });
  const unmapped = [...cats.keys()].filter(ck => !(R.cats[ck] && acctById(R.cats[ck])) && items.some(x => !x.done && !x.skip && x.cat && rampCatKey(x.cat) === ck));
  if (unmapped.length) probs.unshift(`Choose an account for ${plural(unmapped.length, "category", "categories")} below.`);
  return {kind, items, probs, cats:[...cats.entries()].map(([k, [name, n]]) => [k, name, n]), unmapped, dims:{loc:[...dims.loc], dept:[...dims.dept]}, types:[...types.entries()].map(([k, [name, n]]) => [k, name, n])};
}
const RAMP_BANK = "Choose the bank account Ramp pays from under Settings.";
function rampJe(date, memo, lines){
  const d = newDraft(); d.date = date; d.memo = memo;
  d.lines = lines.map(l => ({...blankLine(), a:l.a, p:l.p || "", loc:l.loc, dept:l.dept, m:l.m || "", inv:l.inv || "", d:l.d ? centsToInput(l.d) : "", c:l.c ? centsToInput(l.c) : ""}));
  ui.draft = d; ui.flashId = null; saveDraft();
  const e = books.entries.find(y => y.id === ui.flashId); if (!e) throw new Error(`${fmtDate(date)} ${memo}: it wasn’t saved. Check the accounts, locations and departments.`);
  return e;
}
// Two lines moving an amount: debit `dr`, credit `cr` (the other way round when negative).
const rampPair = (dr, cr, amt, x, m, extra = {}) => { const v = Math.abs(amt), pos = amt > 0; return [{a:dr, d:pos ? v : 0, c:pos ? 0 : v, loc:x.loc, dept:x.dept, m, ...(extra.dr || {})}, {a:cr, d:pos ? 0 : v, c:pos ? v : 0, loc:x.loc, dept:x.dept, m, ...(extra.cr || {})}]; };
function rampPostOne(x){
  const R = rampSet();
  if (x.kind === "card"){
    const m = [x.merchant, x.who, x.card].filter(Boolean).join(", ") + (x.fx ? ` (${x.fx})` : "");
    return rampJe(x.date, `Ramp: ${x.merchant || "card transaction"}${x.amt < 0 ? ", refund" : ""}`, rampPair(x.a, rampCard(), x.amt, x, m, {dr:{p:x.p}}));
  }
  if (x.kind === "reim") return rampJe(x.date, `Ramp reimbursement: ${x.who}`, rampPair(x.a, rampReim(), x.amt, x, [x.who, x.merchant].filter(Boolean).join(", ") + (x.fx ? ` (${x.fx})` : "")));
  if (x.kind === "reimpay") return rampJe(x.date, `Ramp reimbursement paid: ${x.who}`, rampPair(rampReim(), R.bank, x.amt, x, `Reimbursement to ${x.who}`));
  if (x.kind === "stmt") return rampJe(x.date, "Ramp card statement payment", rampPair(rampCard(), R.bank, x.amt, x, [x.who, x.merchant].filter(Boolean).join(", ")));
  if (x.kind === "billpay"){
    const ap = sortedAccounts().find(a => a.sub === "ap" && !a.header);
    return rampJe(x.date, `Ramp Bill Pay: ${x.who} ${x.no}`, rampPair(ap.id, R.bank, x.amt, x, `Paid through Ramp, ${x.no}`, {dr:{p:x.p, inv:x.no}}));
  }
  // A bill
  const D = newDoc("ap", x.p); Object.assign(D, {no:x.no, date:x.date, due:x.due, loc:x.loc, dept:x.dept, po:x.po || "", memo:x.desc || ""});
  D.lines = [{...blankDocLine({loc:x.loc, dept:x.dept}), a:x.a, desc:x.desc || `Bill from ${x.who}`, q:"1", p:centsToInput(x.amt), tax:"none"}];
  const chk = docCheck(D); if (chk.msg) throw new Error(`${x.who} ${x.no}: ${chk.msg}`);
  ui.doc = D; ui.flashId = null; docSave();
  const e = books.entries.find(y => y.id === ui.flashId) || books.entries.find(y => sameDoc(y, "ap", x.no, x.p));
  if (!e) throw new Error(`${x.who} ${x.no}: it wasn’t saved.${(books.billsWaiting || []).some(w => sameDoc(w, "ap", x.no, x.p)) ? " It’s waiting for approval: approve it under Payables, Approvals, then load the file again." : ""}`);
  return e;
}
function rampPost(){
  const S = rampState(), F = S.file; if (!F) return;
  const P = rampPlan(F.rows);
  if (P.probs.length){ S.msg = "Fix the problems first; nothing has been posted."; S.bad = true; render(); return; }
  const todo = P.items.filter(x => !x.skip && !x.done); if (!todo.length){ S.msg = "Everything in this file is already in the books."; S.bad = false; render(); return; }
  const keep = {doc:ui.doc, docDone:ui.docDone, draft:ui.draft, flash:ui.flashId, persist, render, where:auditWhere};
  const snap = JSON.stringify({entries:books.entries, accounts:books.accounts, ramp:books.ramp});
  let n = 0, fail = "";
  auditSync(); auditWhere = "Integrations, Ramp";
  persist = () => true; render = () => {};
  try { for (const x of todo){ const e = rampPostOne(x); e.chan = {ch:"ramp", k:x.k}; n++; } }
  catch(ex){ fail = ex.message || String(ex); }
  finally { persist = keep.persist; render = keep.render; ui.doc = keep.doc; ui.docDone = keep.docDone; ui.draft = keep.draft; ui.flashId = keep.flash; }
  if (fail){ const o = JSON.parse(snap); books.entries = o.entries; books.accounts = o.accounts; books.ramp = o.ramp; auditWhere = keep.where; S.msg = `Nothing was posted. ${fail}`; S.bad = true; render(); return; }
  try { persist(); } finally { auditWhere = keep.where; }
  const total = todo.filter(x => x.kind !== "reimpay" && x.kind !== "billpay").reduce((t, x) => t + x.amt, 0);
  S.file = null; S.msg = `Posted ${plural(n, "entry", "entries")} from ${F.name} (${RAMP_KINDS[P.kind].toLowerCase()}), ${NF.format(total / 100)} in all.`; S.bad = false;
  render();
}
/* ---------- Page ---------- */
const rampAcctOpts = (cur, f) => sortedAccounts().filter(a => !a.header && (!f || f(a))).map(a => `<option value="${a.id}" ${a.id === cur ? "selected" : ""}>${esc(a.code)} ${esc(a.name)}</option>`).join("");
const rampDimOpts = (list, cur) => [...list].sort(byCodeStr).map(d => `<option value="${d.id}" ${d.id === cur ? "selected" : ""}>${esc(dimLabel(d))}</option>`).join("");
function rampSettingsHtml(){
  const R = rampSet(), need = !locById(R.loc) || !deptById(R.dept) || !acctById(R.bank);
  const liab = a => CATS[baseCat(a.cat)] && CATS[baseCat(a.cat)].t === "liability" && !subOf(a.id);
  return `<details class="fold" data-fold="ramp-set" ${foldOpen("ramp-set") || need ? "open" : ""}><summary><h2 style="display:inline">Settings</h2> ${need ? stPill("Needs setting up", "warn") : stPill("Ready", "ok")}</summary><div class="stack" style="margin-top:10px">
    <div class="fields hdr">
      <label><span class="lbl">Ramp pays from${REQ}</span><select data-ramp-set="bank"><option value="">Choose account</option>${rampAcctOpts(R.bank, a => bankAccounts().some(b => b.id === a.id))}</select></label>
      <label><span class="lbl">Ramp card account</span><select data-ramp-set="card"><option value="">New account: Ramp card</option>${rampAcctOpts(R.card, liab)}</select></label>
      <label><span class="lbl">Reimbursements owed</span><select data-ramp-set="reim"><option value="">New account: Employee reimbursements</option>${rampAcctOpts(R.reim, liab)}</select></label>
      <label><span class="lbl">Default location${REQ}</span><select data-ramp-set="loc"><option value="">Choose location</option>${rampDimOpts(books.locations, R.loc)}</select></label>
      <label><span class="lbl">Default department${REQ}</span><select data-ramp-set="dept"><option value="">Choose department</option>${rampDimOpts(books.departments, R.dept)}</select></label>
    </div>
    <p class="hint" style="margin:0">The defaults are used when a row’s location, department or QuickBooks class doesn’t match one of yours by name or code. “Ramp pays from” is the bank account card statements, reimbursements and bills are paid from.</p>
  </div></details>`;
}
function rampMapHtml(P){
  const R = rampSet(); if (!P.cats.length && !P.dims.loc.length && !P.dims.dept.length && !P.types.length) return "";
  const cat = P.cats.map(([k, name, n]) => `<tr><td class="l">Category: ${esc(name)} <span class="hint">${n}</span></td><td class="l"><select data-ramp-map="cats" data-k="${esc(k)}" aria-label="Account for ${esc(name)}"><option value="">Choose account</option>${rampAcctOpts(R.cats[k], a => !subOf(a.id))}</select> ${P.unmapped.includes(k) ? stPill("Needed", "bad") : ""}</td></tr>`).join("");
  const dim = (kind, vals, list, map, label) => vals.map(v => `<tr><td class="l">${label}: ${esc(v)}</td><td class="l"><select data-ramp-map="${kind}" data-k="${esc(keyOf(v))}" aria-label="${label} for ${esc(v)}"><option value="">Use the default</option>${rampDimOpts(list, (map || {})[keyOf(v)])}</select></td></tr>`).join("");
  const typ = P.types.map(([k, name, n]) => `<tr><td class="l">Type: ${esc(name)} <span class="hint">${n}</span></td><td class="l"><select data-ramp-map="types" data-k="${esc(k)}" aria-label="What ${esc(name)} is"><option value="card" ${rampTypeOf(name) === "card" ? "selected" : ""}>Card statement payment</option><option value="skip" ${rampTypeOf(name) !== "card" ? "selected" : ""}>Leave out</option></select></td></tr>`).join("");
  return `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">In Ramp</th><th class="l">In your books</th></tr></thead><tbody>${cat}${dim("locs", P.dims.loc, books.locations, R.locs, "Location")}${dim("depts", P.dims.dept, books.departments, R.depts, P.kind === "card" ? "Department" : "Class")}${typ}</tbody></table></div><p class="hint" style="margin:0">Choices are remembered for the next file.${P.types.length ? " Leave out transfers for bills and reimbursements: those post from their own exports." : ""}</p>`;
}
const RAMP_WHAT = {card:"Card", reim:"Reimbursement", reimpay:"Reimbursement paid", bill:"Bill", billpay:"Bill paid", stmt:"Statement payment"};
function rampFileHtml(){
  const S = rampState(), F = S.file, P = rampPlan(F.rows);
  const todo = P.items.filter(x => !x.skip && !x.done), done = P.items.filter(x => x.done), skip = P.items.filter(x => x.skip);
  const st = x => x.skip ? stPill(x.skip, "muted") : x.done === "paid" ? stPill("Already paid", "muted") : x.done ? stPill("Already posted", "muted") : x.cat !== undefined && !x.a ? stPill("No account", "bad") : stPill("New", "ok");
  const acct = x => x.a ? esc(acctById(x.a).name) : x.cat ? `<span class="hint">${esc(x.cat)}</span>` : "";
  return `<section class="panel stack"><h2>${esc(F.name)} ${P.kind ? `<span class="hint">${RAMP_KINDS[P.kind]}</span>` : ""}</h2>
    ${P.probs.length ? `<div class="imp-reject"><strong>Nothing can be posted until ${P.probs.length === 1 ? "this is" : `these ${P.probs.length} problems are`} fixed:</strong><ul>${P.probs.slice(0, 20).map(p => `<li>${esc(p)}</li>`).join("")}</ul>${P.probs.length > 20 ? `<p class="hint">And ${P.probs.length - 20} more.</p>` : ""}</div>` : ""}
    ${rampMapHtml(P)}
    <p style="margin:0">${plural(todo.length, "new entry", "new entries")} to post${done.length ? `, ${done.length} already in the books` : ""}${skip.length ? `, ${skip.length} left out` : ""}.</p>
    ${P.items.length ? `<div class="st-wrap" style="max-height:420px;overflow:auto"><table class="ledger"><thead><tr><th>Date</th><th class="l">What</th><th class="l">Who</th><th class="l">Details</th><th class="l">Account</th><th>Amount</th><th>Status</th></tr></thead><tbody>${P.items.slice(0, 300).map(x => `<tr><td>${x.date ? fmtDate(x.date, true) : "–"}</td><td class="l">${RAMP_WHAT[x.kind]}${x.no ? ` ${esc(x.no)}` : ""}</td><td class="l">${esc(x.who || "")}${x.card ? ` <span class="hint">${esc(x.card)}</span>` : ""}</td><td class="l">${esc(x.merchant || x.desc || "")}${x.fx ? ` <span class="hint">${esc(x.fx)}</span>` : ""}</td><td class="l">${acct(x)}</td><td class="amt">${x.skip || isNaN(x.amt) ? "" : money(x.amt)}</td><td>${st(x)}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <div class="form-foot"><button class="btn" data-act="ramp-clear">Choose another file</button><button class="btn primary" data-act="ramp-post" ${P.probs.length || !todo.length ? "disabled" : ""}>Post ${plural(todo.length, "entry", "entries")}</button></div></section>`;
}
function renderRamp(){
  const S = rampState(), recent = books.entries.filter(e => e.chan && e.chan.ch === "ramp").slice(-10).reverse();
  const no = e => e.inv ? e.inv.no : e.no, amt = e => e.lines.reduce((t, l) => t + l.d, 0);
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack">${rampSettingsHtml()}</section>
    ${S.file ? rampFileHtml() : `<section class="panel stack"><h2>Upload a Ramp export</h2>
      <p class="hint" style="margin:0">Export any of these from Ramp as CSV and upload it here; the file’s headers say which it is.</p>
      <ul class="hint" style="margin:0">
        <li><strong>Card transactions</strong> (Transactions): each posts to the account its Ramp category is mapped to, against the Ramp card account; refunds the other way round.</li>
        <li><strong>Reimbursements</strong>: approved ones post the expense, owed to the employee; once Ramp has paid them, the payment from the bank.</li>
        <li><strong>Bill Pay</strong>: each bill becomes a bill for that vendor (add vendors under Payables first), and paid ones are paid from the bank.</li>
        <li><strong>Statement payments</strong>: each card statement payment moves money from the bank to the Ramp card account.</li>
      </ul>
      <p class="hint" style="margin:0">Upload overlapping files any time: what’s already posted is left out. If you also import your bank statement, Bank import matches these payments instead of posting them again.</p>
      <label style="max-width:28em"><span class="lbl">File</span><input type="file" data-ramp-file accept=".csv,.tsv,.txt" aria-label="Choose a Ramp export"></label>
      <p class="hint" style="margin:0">Live sync straight from Ramp needs a server, which this version doesn’t have; it’s planned for the hosted version.</p></section>`}
    <section class="panel stack"><h2>Recently posted</h2>${recent.length ? `<div class="st-wrap"><table class="ledger"><tbody>${recent.map(e => `<tr><td>${fmtDate(e.date, true)}</td><td class="l"><button class="acct" data-act="edit" data-id="${e.id}" ${e.inv ? "" : `data-je="1"`}>${esc(no(e))}</button> ${esc(e.memo || (e.inv ? `Bill, ${(partyById(e.lines.find(l => l.p) && e.lines.find(l => l.p).p) || {}).name || ""}` : ""))}</td><td class="amt">${money(amt(e))}</td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">Nothing from Ramp yet.</p>`}</section></div>`;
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
