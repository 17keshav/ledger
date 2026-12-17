"use strict";
/* ---------- Bank and card statement import ---------- */
// A CSV of transactions from a bank or credit card account is read, each line gets a suggested account (from rules,
// then from how similar lines were posted before), deposits and payments that match an open invoice or bill are offered
// as receipts or bill payments, lines already in the books are skipped, and approved lines are posted as journal entries.
// Amounts are kept as the debit to the bank or card account: positive is money in for a bank, a payment for a card.
const BK_HDR = {
  date:["date","postingdate","postdate","transactiondate","transdate","txndate","posted","posteddate","effectivedate","valuedate"],
  desc:["description","transactiondescription","payee","merchant","merchantname","details","name","memo","narrative","particulars","transaction","originaldescription"],
  amount:["amount","transactionamount","amountusd","value","netamount"],
  debit:["debit","debits","debitamount","withdrawal","withdrawals","withdrawalamount","moneyout","paidout","charge","charges","outflow"],
  credit:["credit","credits","creditamount","deposit","deposits","depositamount","moneyin","paidin","payment","payments","inflow"],
};
const bkFeeds = () => books.bankFeeds || (books.bankFeeds = {});
const bkRules = () => books.bankRules || (books.bankRules = []);
// Accounts that statements can be imported into: cash and bank accounts, and liabilities such as credit cards.
const bkAccounts = () => postable().filter(a => baseCat(a.cat) === "asset-cash" || (CATS[a.cat].t === "liability" && !a.sub && !a.ic));
const bkIsCard = a => a && CATS[a.cat].t === "liability";
const bkNorm = s => String(s || "").toUpperCase().replace(/\d{2}[\/-]\d{2}([\/-]\d{2,4})?/g, " ").replace(/[#*]+\S*/g, " ").replace(/\d+/g, " ").replace(/[^A-Z&' ]+/g, " ").replace(/\s+/g, " ").trim();
const bkKey = s => bkNorm(s).split(" ").filter(w => w.length > 1).slice(0, 3).join(" ");
function bkDefaultDims(){
  const locs = [...books.locations].sort(byCodeStr);
  const loc = locs.find(x => x.code === "100") || locs.find(x => /usa/i.test(x.name)) || locs[0];
  const dept = [...books.departments].sort(byCodeStr)[0];
  return {loc: loc ? loc.id : "", dept: dept ? dept.id : ""};
}
function bkFeed(acctId){
  const f = bkFeeds()[acctId] || {};
  const d = bkDefaultDims();
  return {loc: locById(f.loc) ? f.loc : d.loc, dept: deptById(f.dept) ? f.dept : d.dept, sign: f.sign || "", map: f.map || null, sig: f.sig || "", mode: f.mode || ""};
}
function bkState(){
  if (!ui.bank){ const a = bkAccounts()[0]; ui.bank = {acct: a ? a.id : "", rows:null, msg:"", done:"", endBal:"", endDate:""}; }
  return ui.bank;
}
// Finds the header row and the date, description and amount columns; a file with no header row is read by content.
function bkDetect(rows){
  for (let h = 0; h < Math.min(rows.length, 15); h++){
    // For each role, the column whose heading comes earliest in that role's list wins ("Description" over "Details").
    const map = {}, taken = new Set(), names = rows[h].map(normH);
    for (const [k, list] of Object.entries(BK_HDR)){
      let best = -1, rank = Infinity;
      names.forEach((n, i) => { const x = list.indexOf(n); if (x >= 0 && x < rank && !taken.has(i)){ rank = x; best = i; } });
      if (best >= 0){ map[k] = best; taken.add(best); }
    }
    if (map.date !== undefined && map.desc !== undefined && (map.amount !== undefined || map.debit !== undefined || map.credit !== undefined)) return {h, map, headers:rows[h].map((c, i) => String(c).trim() || `Column ${i+1}`)};
  }
  // No header: the first column that reads as dates, the first that reads as amounts, and the widest text column.
  const sample = rows.slice(0, 20), n = Math.max(...rows.map(r => r.length));
  const share = test => Array.from({length:n}, (_, i) => sample.filter(r => test(String(r[i] ?? "").trim())).length / sample.length);
  const isDate = share(v => !!parseDateStr(v, "mdy")), isAmt = share(v => /\d/.test(v) && !isNaN(parseMoney(v)) && !parseDateStr(v, "mdy")),
    len = Array.from({length:n}, (_, i) => sample.reduce((x, r) => x + String(r[i] ?? "").replace(/[\d.,$()\-\s]/g, "").length, 0));
  const date = isDate.findIndex(x => x >= .8), amount = isAmt.findIndex(x => x >= .8);
  const desc = len.indexOf(Math.max(...len.map((l, i) => i === date || i === amount ? -1 : l)));
  if (date < 0 || amount < 0 || desc < 0) return null;
  return {h:-1, map:{date, desc, amount}, headers:Array.from({length:n}, (_, i) => `Column ${i+1}`)};
}
function bkLoad(rows, source){
  const B = bkState(), A = acctById(B.acct);
  B.msg = ""; B.done = "";
  if (!A){ B.msg = "Choose the bank or card account this statement is for."; render(); return; }
  rows = rows.filter(r => r.some(c => String(c).trim()));
  const det = bkDetect(rows);
  if (!det){ B.msg = "Couldn’t find the date, description and amount columns in that file. It needs a column of dates, a description, and an amount (or separate debit and credit columns)."; render(); return; }
  const f = bkFeed(A.id), sig = det.headers.join("|");
  // A saved column choice for this account is reused when the file has the same columns.
  const same = f.map && f.sig === sig, map = same ? {...f.map} : det.map;
  const mode = same && f.mode ? f.mode : (map.amount !== undefined ? "single" : "split");
  Object.assign(B, {raw:rows.slice(det.h + 1), headers:det.headers, sig, map, mode, source, loc:f.loc, dept:f.dept, sign:same ? f.sign : "", endBal:"", endDate:""});
  ui.bankShown = 300;
  bkParse(); render();
}
// Turns the raw rows into transactions, using the chosen columns and sign, and decides what to suggest for each.
function bkParse(){
  const B = bkState(), A = acctById(B.acct), m = B.map, cell = (r, k) => m[k] === undefined || m[k] === "" ? "" : String(r[+m[k]] ?? "").trim();
  const dates = B.raw.map(r => cell(r, "date"));
  const order = guessOrder(dates);
  const parsed = B.raw.map((r, i) => {
    let v, bad = "";
    if (B.mode === "single") v = parseMoney(cell(r, "amount"));
    else { const cr = parseMoney(cell(r, "credit")), dr = parseMoney(cell(r, "debit")); v = isNaN(cr) || isNaN(dr) ? NaN : Math.abs(cr) - Math.abs(dr); }
    const date = parseDateStr(cell(r, "date"), order);
    if (!date) bad = `Date “${cell(r, "date")}” isn’t recognized`; else if (isNaN(v)) bad = "Amount isn’t a number";
    return {i, date, desc:cell(r, "desc").replace(/\s+/g, " "), v: isNaN(v) ? 0 : v, bad};
  }).filter(x => x.v || x.bad);
  // Sign: with one amount column, a card file that's mostly positive shows charges as positive.
  if (!B.sign){
    B.sign = B.mode === "single" && bkIsCard(A) && parsed.filter(x => x.v > 0).length > parsed.length / 2 ? "out" : "in";
  }
  const seen = {};
  B.fileEnd = parsed.map(x => x.date).filter(Boolean).sort().pop() || "";
  B.rows = parsed.map(x => {
    const amt = B.sign === "out" ? -x.v : x.v, n = bkNorm(x.desc), base = `${A.id}|${x.date}|${amt}|${n}`;
    seen[base] = (seen[base] || 0) + 1;
    return {...x, amt, fp: base + "#" + seen[base], action:"", pid:"", include:true, manual:false, rule:false};
  });
  bkMatch(); bkSuggest();
}
// Marks lines already imported, and lines that match an entry already in the books, such as a transfer posted from the other account.
function bkMatch(){
  const B = bkState(), A = B.acct, fps = new Set(), claimed = new Set();
  for (const e of books.entries) if (e.bank && e.bank.acct === A) fps.add(e.bank.fp);
  for (const r of B.rows){
    r.dup = ""; r.matchNo = "";
    if (r.bad) continue;
    if (fps.has(r.fp)){ r.dup = "imported"; r.include = false; continue; }
    const lo = addDays(r.date, -3), hi = addDays(r.date, 3);
    const m = books.entries.find(e => !claimed.has(e.id) && e.date >= lo && e.date <= hi && !(e.bank && e.bank.acct === A)
      && e.lines.reduce((x, l) => x + (l.a === A ? l.d - l.c : 0), 0) === r.amt);
    if (m){ claimed.add(m.id); r.dup = "match"; r.matchNo = m.no; r.include = false; }
  }
}
// Suggestions: an open invoice or bill of exactly this amount, then a rule, then the account used for similar lines before.
function bkSuggest(only){
  const B = bkState(), rules = bkRules(), hist = new Map(), card = bkIsCard(acctById(B.acct));
  for (const e of books.entries) if (e.bank && !e.pay){
    const off = e.lines.find(l => l.a !== e.bank.acct); if (off) hist.set(bkKey(e.memo), off.a);
  }
  const openAR = [], openAP = [];
  for (const p of partiesOf("customer")) for (const o of openInvoices("ar", p.id)) openAR.push({p, o});
  for (const p of partiesOf("vendor")) for (const o of openInvoices("ap", p.id)) openAP.push({p, o});
  const used = new Set(B.rows.filter(r => r.manual && /^a[rp]:/.test(r.action)).map(r => r.action));
  for (const r of B.rows){
    if (r.manual || r.bad || (only && !only(r))) continue;
    r.action = ""; r.pid = ""; r.why = "";
    if (r.dup) continue;
    const n = bkNorm(r.desc);
    // Customer payments arrive in a bank account; any account can pay a vendor's bill.
    const pool = r.amt > 0 ? (card ? [] : openAR.map(x => ({...x, k:"ar"}))) : openAP.map(x => ({...x, k:"ap"}));
    const hit = pool.find(x => x.o.open === Math.abs(r.amt) && !used.has(`${x.k}:${x.p.id}|${x.o.no}`));
    // Prefer an invoice or bill whose customer or vendor name appears in the description.
    const named = pool.find(x => x.o.open === Math.abs(r.amt) && !used.has(`${x.k}:${x.p.id}|${x.o.no}`) && bkNorm(x.p.name).split(" ")[0] && n.includes(bkNorm(x.p.name).split(" ")[0]));
    const pick = named || hit;
    if (pick){ r.action = `${pick.k}:${pick.p.id}|${pick.o.no}`; used.add(r.action); r.why = named ? "Matches an open " + (pick.k === "ar" ? "invoice" : "bill") : "Same amount as an open " + (pick.k === "ar" ? "invoice" : "bill"); continue; }
    const rule = rules.find(x => x.contains && n.includes(bkNorm(x.contains)) && acctById(x.acct) && !acctById(x.acct).header);
    if (rule){ r.action = "a:" + rule.acct; r.pid = rule.p || ""; r.why = `Rule: contains “${rule.contains}”`; continue; }
    const h = hist.get(bkKey(r.desc));
    if (h && acctById(h) && !acctById(h).header){ r.action = "a:" + h; r.why = "Like earlier lines"; }
  }
}
function bkActionOptions(r){
  const B = bkState(), opts = [];
  const pool = r.amt > 0 ? (bkIsCard(acctById(B.acct)) ? [] : partiesOf("customer").flatMap(p => openInvoices("ar", p.id).map(o => ({p, o, k:"ar"})))) : partiesOf("vendor").flatMap(p => openInvoices("ap", p.id).map(o => ({p, o, k:"ap"})));
  const docs = pool.filter(x => x.o.open >= Math.abs(r.amt) || `${x.k}:${x.p.id}|${x.o.no}` === r.action);
  if (docs.length) opts.push(`<optgroup label="${r.amt > 0 ? "Customer payment for" : "Pay vendor bill"}">${docs.map(x => { const v = `${x.k}:${x.p.id}|${x.o.no}`; return `<option value="${esc(v)}" ${v === r.action ? "selected" : ""}>${esc(x.p.name)}, ${esc(x.o.no)} (${NF.format(x.o.open/100)} open)</option>`; }).join("")}</optgroup>`);
  const acc = acctTreeOrder().filter(({a}) => a.id !== B.acct && !a.ic);
  for (const [t, label] of TYPES){
    const list = acc.filter(x => CATS[x.a.cat].t === t); if (!list.length) continue;
    opts.push(`<optgroup label="${label}">${list.map(({a, depth}) => a.header ? `<option disabled>${esc(a.code)} ${esc(a.name)}</option>` : `<option value="a:${a.id}" ${"a:" + a.id === r.action ? "selected" : ""}>${depth ? "   " : ""}${esc(a.code)} ${esc(a.name)}</option>`).join("")}</optgroup>`);
  }
  return `<option value="">Choose…</option>` + opts.join("");
}
function bkRowProblem(r){
  if (r.bad) return r.bad;
  if (isLocked(r.date)) return `In a closed period: the books are closed through ${fmtDate(lockDate())}`;
  if (!r.action) return "Choose an account";
  if (r.action.startsWith("a:")){
    const a = acctById(r.action.slice(2)); if (!a) return "Choose an account";
    if (a.header) return "Header accounts can’t be posted to; choose one of its sub-accounts";
    if (a.sub && !partyById(r.pid)) return `Choose a ${SUBS[a.sub].party.toLowerCase()}`;
  }
  return "";
}
function renderBank(){
  const B = bkState(), A = acctById(B.acct), accts = bkAccounts();
  const acctSel = `<select data-bk="acct" aria-label="Bank or card account"><option value="">Choose an account</option>
    ${[["Bank accounts", accts.filter(a => !bkIsCard(a))], ["Credit cards and other liabilities", accts.filter(bkIsCard)]].map(([l, list]) => list.length ? `<optgroup label="${l}">${list.map(a => `<option value="${a.id}" ${a.id === B.acct ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</optgroup>` : "").join("")}</select>`;
  const head = `<section class="panel">
    <div class="ent-head"><h2>Import a bank or card statement</h2></div>
    <p class="hint">Download your transactions as a CSV file from your bank or card website, choose the account here, then upload it. You review every line before anything is posted. Lines already in your books are skipped, including transfers you already posted from the other account.</p>
    <div class="fields hdr">
      <label><span class="lbl">Account${REQ}</span>${acctSel}</label>
      <label><span class="lbl">Statement file${REQ}</span><input type="file" data-bk-file accept=".csv,.tsv,.txt"></label>
      <div class="hint" style="align-self:end">${A ? (bkIsCard(A) ? "Card: charges are posted as money spent, payments reduce the balance owed." : "Bank: deposits are money in, withdrawals money out.") : ""}</div>
    </div>
    <details${B.addOpen ? " open" : ""}><summary class="hint" style="cursor:pointer">Add a bank account or credit card</summary>
      <div class="addrow"><label class="grow"><span class="lbl">Name${REQ}</span><input id="bk-new-name" placeholder="For example, Chase Business Checking or Amex Gold"></label>
        <label>Type<select id="bk-new-kind"><option value="bank">Bank account</option><option value="card">Credit card</option></select></label>
        <button class="btn" data-act="bk-add-acct">Add account</button></div></details>
    ${B.msg ? `<p class="msg bad">${esc(B.msg)}</p>` : ""}${B.done ? `<p class="msg ok">${esc(B.done)}</p>` : ""}
  </section>`;
  if (!B.rows) return `<div class="cash-wrap stack">${head}${rulesPanel()}</div>`;
  const colSel = (k, label, optional) => `<label><span class="lbl">${label}${optional ? "" : REQ}</span><select data-bk="map" data-k="${k}"><option value="">${optional ? "None" : "Choose"}</option>${B.headers.map((h, i) => `<option value="${i}" ${String(B.map[k]) === String(i) ? "selected" : ""}>${esc(h)}</option>`).join("")}</select></label>`;
  const single = B.mode === "single";
  const R = B.rows, live = R.filter(r => !r.bad), ready = R.filter(r => r.include && !bkRowProblem(r));
  const inSum = live.filter(r => r.amt > 0).reduce((x, r) => x + r.amt, 0), outSum = live.filter(r => r.amt < 0).reduce((x, r) => x - r.amt, 0);
  const dates = live.map(r => r.date).sort(), card = bkIsCard(A);
  const N = Math.min(R.length, ui.bankShown || 300);
  const rows = R.slice(0, N).map((r, idx) => {
    const p = bkRowProblem(r), a = r.action.startsWith("a:") ? acctById(r.action.slice(2)) : null;
    const status = r.dup === "imported" ? `<span class="pill dup">Already imported</span>` : r.dup === "match" ? `<span class="pill dup" title="An entry for this amount within 3 days is already in your books">Matches ${esc(r.matchNo)}</span>` : "";
    return `<tr data-r="${idx}" class="${r.include ? "" : "zero"}">
      <td><input type="checkbox" data-bk="inc" ${r.include ? "checked" : ""} ${r.bad ? "disabled" : ""} aria-label="Post line ${idx+1}"></td>
      <td class="l" style="white-space:nowrap">${r.date ? fmtDate(r.date, true) : "–"}</td>
      <td class="l" style="white-space:normal;min-width:16em">${esc(r.desc || "No description")}${status ? ` ${status}` : ""}${r.why && !r.manual ? `<div class="hint">${esc(r.why)}</div>` : ""}${r.bad ? `<div class="prob">${esc(r.bad)}</div>` : ""}</td>
      <td>${r.amt > 0 ? money(r.amt) : ""}</td><td>${r.amt < 0 ? money(-r.amt) : ""}</td>
      <td class="l" style="min-width:15em">${r.bad ? "" : `<select data-bk="act" style="width:100%" aria-label="Account for line ${idx+1}">${bkActionOptions(r)}</select>`}
        ${a && a.sub ? `<select data-bk="pid" style="width:100%;margin-top:5px" aria-label="Customer or vendor, line ${idx+1}"><option value="">Choose ${SUBS[a.sub].party.toLowerCase()}</option>${partiesOf(SUBS[a.sub].kind).map(x => `<option value="${x.id}" ${x.id === r.pid ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>` : ""}
        ${r.include && p && !r.bad ? `<div class="prob">${esc(p)}</div>` : ""}</td>
      <td class="l">${a && !r.bad ? `<label class="inline" title="Post future lines like this one to the same account"><input type="checkbox" data-bk="rule" ${r.rule ? "checked" : ""}> Remember</label>` : ""}</td></tr>`;
  }).join("");
  const bookBal = (() => { const d = B.endDate || B.fileEnd || TODAY, s = sums(x => x <= d, true); return {d, v: nat(A, s[A.id] || 0)}; })();
  const endV = String(B.endBal).trim() ? parseMoney(B.endBal) : NaN;
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}
    <section class="panel">
      <div class="ent-head"><h2>${esc(B.source)}</h2><div class="row"><button class="btn" data-act="bk-clear">Choose a different file</button></div></div>
      <p class="hint" style="margin:0 0 10px">${R.length} lines${dates.length ? `, ${fmtDate(dates[0], true)} to ${fmtDate(dates[dates.length-1], true)}` : ""}. ${card ? "Payments and credits" : "Money in"} ${NF.format(inSum/100)}; ${card ? "charges" : "money out"} ${NF.format(outSum/100)}. If those look reversed, use Flip signs.</p>
      <div class="period" style="margin:0 0 6px;max-width:none">
        ${colSel("date", "Date column")}${colSel("desc", "Description column")}
        ${single ? colSel("amount", "Amount column") : colSel("debit", card ? "Charges column" : "Withdrawals column", true) + colSel("credit", card ? "Payments column" : "Deposits column", true)}
        <button class="btn" data-act="bk-cols">${single ? "Use separate in and out columns" : "Use one amount column"}</button>
        <button class="btn" data-act="bk-flip">Flip signs</button>
        <label><span class="lbl">Location${REQ}</span><select data-bk="loc">${dimOptions(books.locations, B.loc, "location")}</select></label>
        <label><span class="lbl">Department${REQ}</span><select data-bk="dept">${dimOptions(books.departments, B.dept, "department")}</select></label>
      </div>
    </section>
    <section class="panel">
      <div class="ent-head"><h2>Review lines</h2>
        <div class="row"><button class="btn" data-act="bk-all" data-v="1">Select all new</button><button class="btn" data-act="bk-all" data-v="0">Select none</button></div></div>
      <p class="hint" style="margin:0 0 10px">Each line posts as a journal entry between ${esc(acctLabel(A))} and the account you choose. Tick Remember to post future lines with similar descriptions to the same account. To split a line across accounts, post it and then edit the entry in the Journal.</p>
      <div class="st-wrap"><table class="aging" style="min-width:900px"><thead><tr><th></th><th class="l">Date</th><th class="l">Description</th><th>${card ? "Payment" : "In"}</th><th>${card ? "Charge" : "Out"}</th><th class="l">Post to</th><th class="l"></th></tr></thead><tbody>${rows}</tbody></table></div>
      ${R.length > N ? `<div class="more"><button class="btn" data-act="bk-more">Show more (${R.length - N})</button></div>` : ""}
      <div class="form-foot"><span class="msg ${ready.length ? "ok" : ""}">${ready.length} of ${R.filter(r => r.include).length} selected ${R.filter(r => r.include).length === 1 ? "line is" : "lines are"} ready to post.</span>
        <button class="btn primary" data-act="bk-post" ${ready.length ? "" : "disabled"}>Post ${ready.length} ${ready.length === 1 ? "line" : "lines"}</button></div>
    </section>
    <section class="panel">
      <div class="ent-head"><h2>Reconcile</h2><button class="btn" data-act="rec-from-import">Reconcile line by line</button></div>
      <p class="hint" style="margin:0 0 10px">After posting, enter the ending balance from the statement${card ? " (the amount owed)" : ""} to check it against your books.</p>
      <div class="fields hdr"><label><span class="lbl">Statement date${REQ}</span>${dateBox(`data-bk="endDate"`, esc(B.endDate || B.fileEnd || ""))}</label>
        <label><span class="lbl">Statement ending balance${REQ}</span><input data-bk="endBal" inputmode="decimal" value="${esc(B.endBal)}" placeholder="0.00"></label>
        <div style="align-self:end">${!isNaN(endV) ? (endV === bookBal.v ? `<span class="msg ok">Reconciled: your books show ${NF.format(bookBal.v/100)} on ${fmtDate(bookBal.d, true)}.</span>` : `<span class="msg bad">Your books show ${NF.format(bookBal.v/100)} on ${fmtDate(bookBal.d, true)}, a difference of ${NF.format(Math.abs(endV - bookBal.v)/100)}.</span>`) : `<span class="hint">Your books show ${NF.format(bookBal.v/100)} on ${fmtDate(bookBal.d, true)}.</span>`}</div></div>
    </section>
    ${rulesPanel()}
  </div>`;
}
function rulesPanel(){
  const rules = bkRules();
  return `<section class="panel">
    <h2>Rules</h2>
    <p class="hint" style="margin:0 0 10px">A line whose description contains the text is suggested for the account. Rules are checked before earlier lines are. Matching ignores capitals, numbers and punctuation.</p>
    ${rules.length ? `<div class="st-wrap"><table class="accts parties" style="min-width:520px"><thead><tr><th>Description contains</th><th>Post to</th><th></th></tr></thead><tbody>
      ${rules.map(r => `<tr><td><input class="nm" data-rule="contains" data-id="${r.id}" value="${esc(r.contains)}" aria-label="Rule text"></td>
        <td><select data-rule="acct" data-id="${r.id}" style="width:100%" aria-label="Rule account">${accountOptions(r.acct)}</select></td>
        <td><button class="x" data-act="bk-rule-del" data-id="${r.id}" aria-label="Delete rule ${esc(r.contains)}">×</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="hint">No rules yet. Tick Remember on a line when you post it, or add one here.</p>`}
    <div class="addrow"><label class="grow"><span class="lbl">Description contains${REQ}</span><input id="bk-rule-text" placeholder="For example, TXU ENERGY"></label>
      <label><span class="lbl">Post to${REQ}</span><select id="bk-rule-acct">${accountOptions("")}</select></label><button class="btn" data-act="bk-rule-add">Add rule</button></div>
  </section>`;
}
function bkAddAccount(){
  const name = $("#bk-new-name").value.trim(), card = $("#bk-new-kind").value === "card", B = bkState();
  if (!name){ $("#bk-new-name").focus(); return; }
  const cat = card ? "liab-op" : "asset-cash", code = nextCode(cat);
  const parent = books.accounts.find(h => h.header && h.id === (card ? "h2000" : "h1000")) || books.accounts.find(h => h.header && secOf(h.cat) === secOf(cat) && baseCat(h.cat) === cat);
  let id = "a" + code; if (books.accounts.some(a => a.id === id)) id = "a" + uid();
  books.accounts.push({id, code, name, cat, ...(parent ? {parent:parent.id} : {})});
  Object.assign(B, {acct:id, rows:null, addOpen:false, msg:"", done:`Added ${code} ${name}. Upload its statement next.`});
  persist(); render();
}
function bkPost(){
  const B = bkState(), A = acctById(B.acct); if (!A) return;
  if (!locById(B.loc) || !deptById(B.dept)){ B.msg = "Choose a location and department for these lines."; render(); return; }
  const ready = B.rows.filter(r => r.include && !bkRowProblem(r)); if (!ready.length) return;
  const f = bkFeeds(); f[A.id] = {loc:B.loc, dept:B.dept, sign:B.sign, map:B.map, sig:B.sig, mode:B.mode};
  let posted = 0, receipts = 0, rulesAdded = 0; const problems = [];
  for (const r of ready){
    const L = B.loc, D = B.dept, amt = r.amt;
    const lines = [{a:A.id, d:amt > 0 ? amt : 0, c:amt < 0 ? -amt : 0, loc:L, dept:D}];
    let pay = null;
    if (r.action.startsWith("a:")){
      const o = acctById(r.action.slice(2));
      lines.push({a:o.id, d:amt < 0 ? -amt : 0, c:amt > 0 ? amt : 0, loc:L, dept:D, ...(o.sub && r.pid ? {p:r.pid} : {})});
      if (r.rule){
        const key = bkKey(r.desc);
        if (key && !bkRules().some(x => bkNorm(x.contains) === key)){ bkRules().push({id:"r" + uid(), contains:key, acct:o.id}); rulesAdded++; }
      }
    } else {
      const [kind, rest] = [r.action.slice(0, 2), r.action.slice(3)], pid = rest.slice(0, rest.indexOf("|")), no = rest.slice(rest.indexOf("|") + 1);
      const ar = kind === "ar", ctrl = sortedAccounts().find(a => a.sub === kind && !a.header), v = Math.abs(amt);
      lines[0].p = pid;
      const cl = docCtrlLines(kind, no, pid).filter(l => (ar ? l.d - l.c : l.c - l.d) > 0), base = cl.reduce((x, l) => x + Math.abs(l.d - l.c), 0);
      const side = (x, part) => ar ? {...x, d:0, c:part} : {...x, d:part, c:0};
      if (!cl.length || !base) lines.push(side({a:ctrl.id, p:pid, inv:no, loc:L, dept:D}, v));
      else { let left = v; cl.forEach((l, i) => { const part = i === cl.length - 1 ? left : Math.round(v * Math.abs(l.d - l.c) / base); left -= part; if (part) lines.push(side({a:l.a, p:pid, inv:no, loc:l.loc, dept:l.dept}, part)); }); }
      pay = {kind, no:nextPayNo(kind)}; receipts++;
    }
    const pairs = icPairs(lines);
    if (pairs.length){
      const rec = icAcct("rec"), pa = icAcct("pay");
      if (!rec || !pa){ problems.push(`${r.desc}: it moves money between locations and there are no intercompany accounts`); continue; }
      lines.push(...icLines(pairs, rec.id, pa.id));
    }
    for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
    books.entries.push({id:uid(), no:nextJeNo(), date:r.date, memo:r.desc || (amt > 0 ? "Deposit" : "Payment"), lines, bank:{acct:A.id, fp:r.fp, file:B.source}, ...(pay ? {pay} : {})});
    r.posted = true; posted++;
  }
  sortEntries(books.entries);
  B.rows = B.rows.filter(r => !r.posted);
  // Lines left waiting pick up the new rules, and the open invoices and bills that are left.
  bkMatch(); bkSuggest();
  const left = B.rows.filter(r => !r.dup).length;
  B.msg = problems.length ? `Not posted: ${problems.slice(0, 3).join("; ")}.` : "";
  B.done = `Posted ${posted} ${posted === 1 ? "line" : "lines"} to ${acctLabel(A)}${receipts ? `, ${receipts} as ${receipts === 1 ? "a payment" : "payments"} against invoices or bills` : ""}${rulesAdded ? `, and added ${rulesAdded} ${rulesAdded === 1 ? "rule" : "rules"}` : ""}.${left ? ` ${left} ${left === 1 ? "line is" : "lines are"} left to review.` : ""}`;
  persist(); render();
}
function bankInput(t){
  const B = bkState(), k = t.dataset.bk;
  if (k === "acct"){ B.acct = t.value; B.rows = null; B.msg = ""; B.done = ""; render(); return true; }
  if (k === "endBal"){ B.endBal = t.value; render(); return true; }
  if (k === "endDate"){ B.endDate = t.value; render(); return true; }
  if (k === "loc" || k === "dept"){ B[k] = t.value; render(); return true; }
  if (k === "map"){ B.map = {...B.map, [t.dataset.k]: t.value}; B.sign = ""; bkParse(); render(); return true; }
  const tr = t.closest("tr[data-r]"); if (!tr) return false;
  const r = B.rows[+tr.dataset.r]; if (!r) return false;
  if (k === "inc"){ r.include = t.checked; }
  else if (k === "act"){ r.action = t.value; r.manual = true; r.pid = ""; if (!t.value.startsWith("a:")) r.rule = false; }
  else if (k === "pid"){ r.pid = t.value; r.manual = true; }
  else if (k === "rule"){ r.rule = t.checked; }
  render(); return true;
}

