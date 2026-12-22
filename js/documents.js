"use strict";
/* ---------- Invoices, bills, customer returns and vendor credits ---------- */
// A document-style form. It builds the same entry the Journal form would (so validation, numbering, aging, FIFO and
// item handling are shared) and saves it through saveDraft.
const DOC_KINDS = {
  ar:{label:"Customer invoice", short:"Invoice", noLabel:"Invoice no.", party:"customer", save:"Save invoice"},
  ap:{label:"Vendor bill", short:"Bill", noLabel:"Vendor’s bill no.", party:"vendor", save:"Save bill"},
  cn:{label:"Customer return / credit note", short:"Credit note", noLabel:"Credit note no.", party:"customer", save:"Save credit note"},
  dn:{label:"Vendor credit / return", short:"Vendor credit", noLabel:"Vendor credit no.", party:"vendor", save:"Save vendor credit"},
  sr:{label:"Sales receipt", short:"Sales receipt", noLabel:"Receipt no.", party:"customer", save:"Save sales receipt"},
};
const blankDocLine = prev => ({t:"", a:"", desc:"", q:"", p:"", loc:(prev && prev.loc) || "", dept:(prev && prev.dept) || ""});
function newDoc(kind, pid){
  const d = bkDefaultDims(), D = {kind, id:null, jeNo:"", party:pid || "", np:"", po:"", no:nextInvNo(kind), date:TODAY, due:"", apply:"", memo:"", dmg:false, loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, lines:[], att:[], msg:"", negOk:false, cf:{}, prj:"", srA:kind === "sr" ? srDefaultAcct() : "", srM:""};
  D.lines = [blankDocLine({loc:D.loc, dept:D.dept}), blankDocLine({loc:D.loc, dept:D.dept})];
  return D;
}
const docState = () => ui.doc || (ui.doc = {...newDoc("ar"), blank:true});
// Revenue and expense lines are credits on invoices and vendor credits, debits on bills and customer returns.
const docDebits = kind => kind === "ap" || kind === "cn";
function docToDraft(D){
  fxSyncDoc(D);
  const sub = docSub(D.kind), ctrl = D.kind === "sr" ? acctById(D.srA) : sortedAccounts().find(a => a.sub === sub && !a.header), probs = [], lines = [], items = [];
  let total = 0; const bases = new Map();
  const snSeen = new Set();
  D.lines.forEach((r, i) => {
    const empty = !String(r.t).trim() && !r.a && !String(r.p).trim() && !String(r.desc).trim() && !String(r.q).trim(); if (empty) return;
    const loc = r.loc || D.loc, dept = r.dept || D.dept, it = itemFromText(r.t);
    if (String(r.t).trim() && !it) return probs.push(`Line ${i + 1}: no item with SKU “${r.t}”`);
    const q = String(r.q).trim() === "" ? (it ? NaN : 1) : parseQty(r.q), p = parseMoney(r.p);
    if (isNaN(q) || q <= 0) return probs.push(`Line ${i + 1}: enter a quantity more than zero`);
    const qb = it ? q * pkN(r) : q;
    if (it && qtyProb(it, qb)) return probs.push(`Line ${i + 1}: ${qtyProb(it, qb)}`);
    if (isNaN(p) || !String(r.p).trim()) return probs.push(`Line ${i + 1}: enter a ${D.kind === "ap" ? "cost" : D.kind === "dn" ? "credit" : "price"}`);
    const amt = Math.round(q * p);
    if (it){
      if (amt <= 0) return probs.push(`Line ${i + 1}: an item line needs a positive amount`);
      const tid = lineTaxId(D, r); if (tid !== "none") bases.set(tid, (bases.get(tid) || 0) + amt);
      if (D.kind === "ap" && it.lots && !rvPol(r.pol) && !String(r.lot || "").trim()) return probs.push(`Line ${i + 1}: enter the lot number for ${it.code}`);
      const snOn = it.serial && !(D.kind === "ap" && rvPol(r.pol)), sns = snOn ? snParse(r.sn) : []; if (snOn){ const sp = snLineProb(D, it, qb, loc, sns, snSeen); if (sp) return probs.push(`Line ${i + 1}: ${sp}`); }
      items.push({t:itemLabel(it), q:String(q), p:String(p / 100), loc, dept, ...(taxDocKind(D.kind) && taxRates().length ? {txr:tid} : {}), ...(D.kind === "ap" && it.lots && !rvPol(r.pol) ? {lot:String(r.lot).trim()} : {}), ...(sns.length ? {sn:sns} : {}), ...(r.sol && docSide(D.kind) === "ar" ? {sol:r.sol} : {}), ...(r.pol && D.kind === "ap" ? {pol:r.pol} : {}), ...(pkN(r) > 1 ? {pk:r.pk} : {})}); total += amt; return;
    }
    if (!r.a) return probs.push(`Line ${i + 1}: choose an item or an account`);
    const debit = docDebits(D.kind) ? amt >= 0 : amt < 0, v = Math.abs(amt);
    const tid = lineTaxId(D, r); if (tid !== "none") bases.set(tid, (bases.get(tid) || 0) + amt);
    // A bill line billable to a customer keeps its id, so the invoice it goes on can name it.
    if (D.kind === "ap" && r.bc && !r.bid) r.bid = "b" + uid();
    const bill = D.kind === "ap" && r.bc ? {bc:r.bc, bid:r.bid, ...(+r.bm ? {bm:+r.bm} : {})} : {};
    const from = D.kind === "ar" || D.kind === "ap" ? {...(r.bfrom ? {bfrom:r.bfrom} : {}), ...(r.tl ? {tl:r.tl} : {})} : {};
    if (r.sol && docSide(D.kind) === "ar") from.sol = r.sol;
    if (r.pol && D.kind === "ap") from.pol = r.pol;
    lines.push({a:r.a, p:subOf(r.a) ? D.party : "", inv:"", icl:"", loc, dept, m:r.desc || "", d:debit ? centsToInput(v) : "", c:debit ? "" : centsToInput(v), ...(taxDocKind(D.kind) && taxRates().length ? {txr:tid} : {}), ...bill, ...from});
    total += amt;
  });
  // Sales tax: one line per part of each rate, on the same side as the sales.
  const taxes = [];
  for (const [tid, base] of bases){
    const rate = rateById(tid); if (!rate || !base) continue;
    let rt = 0;
    for (const part of rate.parts){
      const amt = Math.round(base * part.rate / 100); if (!amt) continue;
      const debit = docDebits(D.kind) ? amt >= 0 : amt < 0, v = Math.abs(amt);
      lines.push({a:rate.acct, p:"", inv:"", icl:"", loc:D.loc, dept:D.dept, m:`Sales tax, ${part.name} ${part.rate}%`, d:debit ? centsToInput(v) : "", c:debit ? "" : centsToInput(v), tx:{r:rate.id, p:part.name, rate:part.rate, base}});
      rt += amt;
    }
    taxes.push({rate, base, amt:rt}); total += rt;
  }
  if (ctrl){
    const debitCtrl = D.kind === "ar" || D.kind === "dn" || D.kind === "sr", v = Math.abs(total), pos = total >= 0;
    lines.unshift({a:ctrl.id, p:D.party, inv:isCredit(D.kind) ? D.apply : "", icl:"", loc:D.loc, dept:D.dept, m:"", manualAmt:true,
      d:(debitCtrl === pos) && v ? centsToInput(v) : "", c:(debitCtrl !== pos) && v ? centsToInput(v) : ""});
  } else probs.push(D.kind === "sr" ? "Choose the account the money went into" : `No account is set up for ${SUBS[sub].word}. Choose one in Accounts, using the Tracking column.`);
  while (lines.length < 2) lines.push(blankLine());
  const p = partyById(D.party);
  const memo = D.memo.trim() || `${DOC_KINDS[D.kind].short} ${D.no.trim()}${p ? `, ${p.name}` : ""}`;
  const cf = {}; for (const f of cfList("doc")) if (cfVal(D, f)) cf[f.id] = cfVal(D, f);
  const draft0 = {cf, ship:D.ship || null, po:String(D.po || "").trim(), prj:D.prj || "", rcpt:D.rcpt || "", srA:D.srA || "", srM:D.srM || "", id:D.id, no:D.jeNo || nextJeNo(), date:D.date, memo, type:D.kind, invNo:D.no, due:isCredit(D.kind) ? "" : D.due, pay:D.pay, rec:D.rec, att:D.att, removed:D.removed, lines, items:items.length ? items : [], dmg:D.dmg, negOk:D.negOk};
  const draft = draft0, fxp = fxDoc(D, draft, total); if (fxp) probs.push(fxp);
  return {draft, probs, total, taxes};
}
function docCheck(D){
  let draft, probs, total, taxes, s; const keep = ui.draft;
  try { ({draft, probs, total, taxes} = docToDraft(D)); ui.draft = draft; s = draftState(); }
  finally { ui.draft = keep; }
  const w = DOC_KINDS[D.kind].party;
  let msg = "";
  if (D.party && !partyById(D.party)) msg = partyMissing(SUBS[docSide(D.kind)].kind, D.np);
  else if (!D.party && D.kind !== "sr") msg = `Choose a ${w}.`;
  else if (probs.length) msg = probs[0] + ".";
  else if (!D.date) msg = "Pick a date.";
  else if (s.bad === true) msg = "Amounts must be numbers.";
  else if (s.bad === "acct") msg = "Choose an account for each line.";
  else if (s.bad === "header") msg = "Header accounts can’t be posted to. Choose one of their sub-accounts.";
  else if (s.bad === "loc") msg = "Choose a location for each line.";
  else if (s.bad === "dept") msg = "Choose a department for each line.";
  else if (s.bad === "party") msg = `Choose a ${w}.`;
  else if (s.bad === "item") msg = s.itemProb + ".";
  else if (s.bad) msg = "Check the lines.";
  else if (!total) msg = "Add a line with an amount.";
  else if (s.td !== s.tc) msg = `Out of balance by ${NF.format(Math.abs(s.td - s.tc)/100)}.`;
  else if (s.hdr) msg = s.hdr;
  if (!msg) msg = docShipMsg(D) || poMatchMsg(D);
  if (!msg) msg = licDocMsg(D);
  if (!msg) msg = soDocMsg(D);
  return {draft, s, msg, total, taxes};
}
function docTaxSummary(chk){
  if (!chk.taxes || !chk.taxes.length) return "";
  const t = chk.taxes.reduce((x, y) => x + y.amt, 0);
  return `<div style="display:grid;grid-template-columns:auto auto;gap:4px 28px;justify-content:end;margin:10px 4px 0;font-size:.92rem">
    <span class="hint">Subtotal</span><span style="text-align:right">${money(chk.total - t, false)}</span>
    ${chk.taxes.map(x => `<span class="hint">Sales tax, ${esc(x.rate.name)}</span><span style="text-align:right">${money(x.amt, false)}</span>`).join("")}
    <strong>Total</strong><strong style="text-align:right">${money(chk.total, false)}</strong></div>`;
}
function docFromEntry(e){
  const d = draftFromEntry(e), kind = d.type, sub = docSub(kind), ctrl = kind === "sr" ? d.lines.find(l => l.a === e.sr.a && parseAmt(l.d) > 0) : d.lines.find(l => subOf(l.a) === sub && l.p) || d.lines.find(l => subOf(l.a) === sub);
  const D = {kind, id:e.id, jeNo:e.no, party:ctrl ? ctrl.p : "", np:"", no:d.invNo, date:e.date, due:d.due || "", apply:ctrl ? ctrl.inv || "" : "", memo:e.memo, dmg:!!d.dmg,
    loc:ctrl ? ctrl.loc : bkDefaultDims().loc, dept:ctrl ? ctrl.dept : bkDefaultDims().dept, pay:e.pay, rec:e.rec, att:e.att ? [...e.att] : [], lines:[], msg:"", negOk:false, cf:{...(e.cf || {})}, ship:e.ship ? {...e.ship} : null, po:e.po || "", prj:e.prj || "", rcpt:e.rcpt || "", srA:d.srA || "", srM:d.srM || ""};
  // Older documents saved before sales tax keep no tax when edited.
  const tx = x => x || "none";
  for (const r of d.items || []) D.lines.push({t:r.t, a:"", desc:"", q:r.q, p:r.p, loc:r.loc, dept:r.dept, tax:tx(r.txr), ...(r.lot ? {lot:r.lot} : {}), ...(r.sn && r.sn.length ? {sn:r.sn.join(", ")} : {}), ...(r.sol ? {sol:r.sol} : {}), ...(r.pol ? {pol:r.pol} : {}), ...(r.pk ? {pk:r.pk} : {})});
  for (const l of d.lines){
    if (l === ctrl || l.tx || !(parseAmt(l.d) || parseAmt(l.c))) continue;
    const v = (parseAmt(l.d) || 0) - (parseAmt(l.c) || 0), signed = docDebits(kind) ? v : -v;
    D.lines.push({t:"", a:l.a, desc:l.m || "", q:"1", p:(signed / 100).toFixed(2), loc:l.loc, dept:l.dept, tax:tx(l.txr), ...["bc", "bm", "bid", "bfrom", "tl", "sol", "pol"].reduce((o, k) => l[k] !== undefined ? {...o, [k]:l[k]} : o, {})});
  }
  D.lines.push(blankDocLine(D.lines[D.lines.length - 1] || D));
  return fxDocFromEntry(D, e);
}
// Copy: a new document of the same kind filled in from a saved one, dated today with its own number. What belongs to the
// original alone stays behind: its PO number and order links, lots and serial numbers, payments, credits applied,
// attachments, and the time or expenses it billed (the lines stay, as ordinary charges).
function docCopy(id){
  const e = books.entries.find(x => x.id === id); if (!e || !docOf(e)) return;
  closeDlg("#ledger");
  const show = () => { if (ui.view === "documents") render(); else go("documents"); };
  if (ui.doc && !ui.doc.blank && unsavedBase.has(ui.doc) && unsavedBase.get(ui.doc) !== formJson(ui.doc)){
    ui.docDone = `Save or cancel the ${DOC_KINDS[ui.doc.kind].short.toLowerCase()} you’re working on before copying another.`; show(); scrollTo(0, 0); return;
  }
  const O = docFromEntry(e), K = DOC_KINDS[O.kind], p = partyById(O.party), was = `${K.short.toLowerCase()} ${O.no}`, notes = [];
  const again = O.lines.some(r => r.bfrom || r.tl), noTax = !e.lines.some(l => l.txr);
  const D = {...newDoc(O.kind, p && !p.inactive ? p.id : ""), loc:O.loc, dept:O.dept, memo:String(O.memo || "").startsWith(`${K.short} ${O.no}`) ? "" : O.memo || "",
    dmg:O.dmg, cf:{...O.cf}, ship:O.ship && O.ship.own && p && !p.inactive ? {...O.ship} : null, prj:O.prj, srA:O.srA || "", srM:O.srM || ""};
  D.lines = O.lines.map(r => {
    const c = {...r}; for (const k of ["lot", "sn", "sol", "pol", "bid", "bfrom", "tl", "pAuto"]) delete c[k];
    // An invoice from before sales tax, or a customer exempt since, takes today's default.
    if (noTax || (p && p.taxExempt)) delete c.tax;
    return c;
  });
  if (p && p.inactive) notes.push(`${p.name} is inactive, so choose a ${K.party}.`);
  if (((e.fx || {}).cur || "") !== (fxCurOf(D.party) || "")) notes.push(`The original’s amounts were in ${(e.fx || {}).cur || fxHome()}, so check the prices.`);
  if (again) notes.push(`Some lines charged time or expenses already billed on ${was}: remove them unless you mean to charge them again.`);
  if (O.kind === "ap") notes.push("Enter the vendor’s number for the new bill.");
  ui.doc = D; ui.docDone = `Copied from ${was}, dated today. ${notes.length ? notes.join(" ") : "Check it and save."}`;
  show();
  setTimeout(() => { const f = $("#doc-form"), i = f && f.querySelector(`[data-doc="${D.party ? "no" : "party"}"]`); if (i) i.focus({preventScroll:true}); scrollTo(0, 0); }, 80);
}
function docAcctOptions(sel, kind){
  const sub = docSub(kind), order = acctTreeOrder().filter(({a}) => !a.ic && a.sub !== sub);
  return `<option value="">Choose account</option>` + TYPES.map(([t, label]) => {
    const list = order.filter(x => CATS[x.a.cat].t === t); if (!list.length) return "";
    return `<optgroup label="${label}">${list.map(({a, depth}) => a.header ? `<option disabled>${esc(a.code)} ${esc(a.name)}</option>` : `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${"   ".repeat(depth)}${esc(a.code)} ${esc(a.name)}</option>`).join("")}</optgroup>`;
  }).join("");
}
function docLineAmount(r){ const it = itemFromText(r.t), q = String(r.q).trim() === "" ? (it ? NaN : 1) : parseQty(r.q), p = parseMoney(r.p); return q > 0 && String(r.p).trim() && !isNaN(p) ? Math.round(q * p) : null; }
function renderDocs(){
  const D = docState(), K = DOC_KINDS[D.kind], sub = docSide(D.kind), S = SUBS[sub], pw = K.party, cap = pw[0].toUpperCase() + pw.slice(1);
  const chk = docCheck(D), parties = pickParties(S.kind, D.party), p = partyById(D.party);
  const opts = (list, sel) => [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const openDocs = p ? openInvoices(sub, p.id, D.id) : [];
  const priceLabel = D.kind === "ap" ? "Unit cost" : D.kind === "dn" ? "Credit per unit" : "Unit price";
  const showTax = taxDocKind(D.kind) && taxRates().length > 0, billCol = D.kind === "ap", billed = billCol ? bxBilledMap() : null;
  const rows = D.lines.map((r, i) => { const it = itemFromText(r.t), amt = docLineAmount(r);
    const acct = it ? acctById(docSide(D.kind) === "ar" ? (it.sales || invDefaults().sales) : (it.inv || invDefaults().inv)) : null;
    return `<tr data-di="${i}">
      <td style="min-width:13em"><input list="item-dl" data-dl="t" value="${esc(r.t)}" placeholder="Optional item" style="width:100%" aria-label="Item, line ${i+1}">${r.t && !it ? `<div class="prob">No such item</div>` : ""}${it && it.lots && D.kind === "ap" && !rvPol(r.pol) ? `<input data-dl="lot" value="${esc(r.lot || "")}" placeholder="Lot number (required)" style="width:100%;margin-top:4px" aria-label="Lot number, line ${i+1}" aria-required="true">` : ""}${it && it.serial && !(D.kind === "ap" && rvPol(r.pol)) ? `<input data-dl="sn" value="${esc(r.sn || "")}" placeholder="Serial numbers, separated by commas${snNeeded(D.kind) ? " (required)" : ""}" style="width:100%;margin-top:4px" aria-label="Serial numbers, line ${i+1}"${snNeeded(D.kind) ? ' aria-required="true"' : ""}>` : ""}${r.sol || r.pol ? `<div class="hint">${esc(soLineLabel(r.sol || r.pol))}</div>` : ""}</td>
      <td style="min-width:14em">${it ? `<span class="hint" title="Set on the item">${esc(acctLabel(acct))}</span>` : `<select data-dl="a" style="width:100%" aria-label="Account, line ${i+1}">${docAcctOptions(r.a, D.kind)}</select>`}</td>
      <td style="min-width:12em"><input data-dl="desc" value="${esc(it && !r.desc ? it.name : r.desc)}" placeholder="Description" style="width:100%" ${it ? "disabled" : ""} aria-label="Description, line ${i+1}"></td>
      <td><select data-dl="loc" aria-label="Location, line ${i+1}">${opts(books.locations, r.loc || D.loc)}</select></td>
      <td><select data-dl="dept" aria-label="Department, line ${i+1}">${opts(books.departments, r.dept || D.dept)}</select></td>
      <td class="amt"><input class="amt" data-dl="q" value="${esc(r.q)}" inputmode="decimal" placeholder="${it ? "0" : "1"}" style="width:5.5em" aria-label="Quantity, line ${i+1}">${pkSelect(it, r, "doc", i)}</td>
      <td class="amt"><input class="amt" data-dl="p" value="${esc(r.p)}" inputmode="decimal" placeholder="0.00" style="width:7em" aria-label="${priceLabel}, line ${i+1}">${D.kind === "ap" ? stdCostHint(it, D.party, D.date) : ""}</td>
      ${showTax ? `<td><select data-dl="tax" aria-label="Sales tax, line ${i+1}">${taxOptions(lineTaxId(D, r))}</select></td><td class="amt" data-dtax>${amt != null && rateById(lineTaxId(D, r)) ? money(Math.round(amt * rateTotal(rateById(lineTaxId(D, r))) / 100)) : ""}</td>` : ""}
      ${bxBillCell(D, r, i, billed)}
      <td class="amt" data-damt>${amt != null ? money(amt) : ""}${r.bfrom || r.tl ? `<div class="hint">Billable ${r.tl ? ((timeLog().find(t => t.id === r.tl) || {}).kind === "miles" ? "mileage" : "time") : "expense"}</div>` : ""}</td>
      <td><button class="x" data-act="doc-rm" data-i="${i}" aria-label="Remove line ${i+1}">×</button></td></tr>`; }).join("");
  const form = `<section class="panel" id="doc-form">${itemList()}
    <div class="ent-head"><h2>${D.id ? "Edit" : "New"} ${K.label.toLowerCase()}</h2>${D.id ? `<span class="hint">${esc(D.jeNo)}</span>` : ""}</div>
    <div class="fields hdr">
      <label><span class="lbl">${cap}${D.kind === "sr" ? "" : REQ}</span><select data-doc="party"><option value="">${D.kind === "sr" ? "No customer (walk-in sale)" : `Choose ${pw}`}</option>${parties.map(x => `<option value="${x.id}" ${x.id === D.party ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
      ${partyGapNote(D.party)}
      <label><span class="lbl">${K.noLabel}${REQ}</span><input data-doc="no" value="${esc(D.no)}" autocomplete="off" placeholder="${D.kind === "ap" ? "As on the vendor’s bill" : ""}"></label>
      <label>PO number<input data-doc="po" value="${esc(D.po || "")}" autocomplete="off" placeholder="${docSide(D.kind) === "ar" ? "The customer’s purchase order" : "Your purchase order"}"></label>
      <label><span class="lbl">Date${REQ}</span>${dateBox(`data-doc="date"`, D.date)}</label>
      ${isCredit(D.kind) ? `<label>Applies to<select data-doc="apply"><option value="">Oldest open ${D.kind === "cn" ? "invoices" : "bills"}, or keep as a credit</option>${openDocs.map(o => `<option value="${esc(o.no)}" ${keyOf(o.no) === keyOf(D.apply) ? "selected" : ""}>${esc(o.no)}, ${NF.format(o.open/100)} open</option>`).join("")}${D.apply && !openDocs.some(o => keyOf(o.no) === keyOf(D.apply)) ? `<option value="${esc(D.apply)}" selected>${esc(D.apply)}</option>` : ""}</select></label>`
        : D.kind === "sr" ? `<label><span class="lbl">Deposit to${REQ}</span><select data-doc="srA">${srAcctOptions(D.srA)}</select></label>
          <label>Payment method<select data-doc="srM"><option value="">Not recorded</option>${SR_METHODS.map(m => `<option ${m === D.srM ? "selected" : ""}>${m}</option>`).join("")}</select></label>`
        : `<label>Due date${dateBox(`data-doc="due"`, D.due)}</label>`}
      <label><span class="lbl">Location${REQ}</span><select data-doc="loc">${opts(books.locations, D.loc)}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-doc="dept">${opts(books.departments, D.dept)}</select></label>
      ${docShipHtml(D)}
      <label class="wide">Description<input data-doc="memo" value="${esc(D.memo)}" placeholder="${esc(`${K.short} ${D.no || ""}${p ? `, ${p.name}` : ""}`)}"></label>
      ${prjSelect(D.prj, `data-doc="prj"`, docSide(D.kind) === "ar" ? D.party : "")}
      ${cfDocFields(D)}
      ${D.rcpt ? `<p class="hint" style="margin:0;align-self:end">${rcptLink(D.rcpt)}</p>` : ""}
    </div>
    <p class="hint" style="margin:0 0 8px">${showTax && p ? `Sales tax: ${p.taxExempt ? `customer is exempt${p.taxCert ? ` (certificate ${esc(p.taxCert)})` : ""}` : rateById(p.taxRate) ? `customer’s rate, ${esc(rateById(p.taxRate).name)}` : "location’s default rate"}. ` : ""}${{sr:"For a sale paid on the spot: the money goes straight into the account you choose, so there’s no invoice to collect. Choose Undeposited funds to group several receipts into one bank deposit later.", ar:`Due date blank uses the customer’s terms${p ? ` (${termsText(p)})` : ""}.`, ap:`Due date blank uses the vendor’s terms${p ? ` (${termsText(p)})` : ""}.`,
      cn:"Returned items go back into stock at the cost they left at. Account lines (for example a price adjustment) reduce that account.", dn:"Returned items leave stock at cost; any difference from the credit goes to Inventory adjustments."}[D.kind]}
      Each line uses an item, or an account if it has no item. A negative price on an account line, such as a discount, is allowed.</p>
    ${D.kind === "cn" ? `<label class="inline" style="margin:0 0 8px"><input type="checkbox" data-doc="dmg" ${D.dmg ? "checked" : ""}> Damaged: don’t put returned items back into stock</label>` : ""}
    <div class="lines-wrap"><table class="lines" style="min-width:${(showTax ? 1280 : 1080) + (billCol ? 300 : 0)}px"><thead><tr><th>Item</th><th>Account</th><th>Description</th><th>Location</th><th>Department</th><th class="amt">Quantity${REQ}</th><th class="amt">${priceLabel}${REQ}</th>${showTax ? `<th>Sales tax</th><th class="amt">Tax</th>` : ""}${billCol ? `<th title="Pass this cost on to a customer: it waits for their next invoice">Billable to</th>` : ""}<th class="amt">Amount</th><th></th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td colspan="${(showTax ? 9 : 7) + (billCol ? 1 : 0)}"><button class="btn" data-act="doc-addline">Add line</button></td><td class="amt" id="doc-total" style="font-size:1.05rem">${money(chk.total - (chk.taxes || []).reduce((t, x) => t + x.amt, 0), false)}</td><td></td></tr></tfoot></table></div>
    <div id="doc-bill">${bxHtml(D)}</div>
    <div id="doc-taxsum">${docTaxSummary(chk)}</div>
    <div id="doc-match">${poMatchHtml(D)}</div>
    <div id="doc-credit">${creditHtml(D, chk)}</div>
    ${fxRateHtml(D)}<div id="doc-fx">${fxDocHtml(D, chk)}</div>
    <div id="doc-lic">${licDocHtml(D)}</div>
    ${attBlock(D.att, "doc", "", "Supporting documents")}
    <div class="form-foot"><span class="msg ${chk.msg ? "bad" : "ok"}" id="doc-msg">${esc(chk.msg || `Ready. Total ${NF.format(chk.total/100)}.`)}</span>
      <label class="inline" id="doc-neg" ${chk.s.negfix && chk.msg === chk.s.hdr ? "" : "hidden"}><input type="checkbox" data-doc="negOk" ${D.negOk ? "checked" : ""}> Post anyway</label>
      <button class="btn" data-act="doc-cancel">Cancel</button>
      <button class="btn" data-act="doc-save" data-new="1" id="doc-save2" ${chk.msg ? "disabled" : ""}>Save and new</button>
      <button class="btn primary" data-act="doc-save" id="doc-save" ${chk.msg ? "disabled" : ""}>${D.id ? "Save changes" : K.save}</button></div>
  </section>`;
  // Recent documents
  const f = ui.docFilter || "", q = keyOf(ui.docQ);
  const openMap = new Map(); for (const s2 of ["ar", "ap"]) for (const r of invoiceList(s2, TODAY)) openMap.set(r.e.id, r);
  const kindOf = e => e.inv ? e.inv.kind : e.cn ? (e.cn.kind === "ar" ? "cn" : "dn") : e.sr ? "sr" : "";
  let list = [...books.entries, ...apprWaiting().filter(w => !w.was)].filter(e => docOf(e) && (!f || kindOf(e) === f)).reverse();
  const partyOf = e => e.sr ? srParty(e) : partyById((e.lines.find(l => subOf(l.a) === docSub(kindOf(e)) && l.p) || {}).p);
  if (q) list = list.filter(e => keyOf(docOf(e).no).includes(q) || keyOf(e.memo).includes(q) || keyOf((partyOf(e) || {}).name).includes(q));
  const N = ui.docShown || 50, shown = list.slice(0, N), faIds = faPurchaseIds();
  const sel = new Set(docSel()), selIds = shown.filter(e => !billWaits(e)).map(e => e.id);
  const rowsL = shown.map(e => { const k = kindOf(e), pp = partyOf(e), tot = e.sr ? srTotal(e) : Math.abs(e.lines.filter(l => subOf(l.a) === docSub(k)).reduce((t, l) => t + l.d - l.c, 0)), r = openMap.get(e.id);
    return `<tr class="${sel.has(e.id) ? "on" : ""}"><td>${billWaits(e) ? "" : `<input type="checkbox" data-dsel="${e.id}" ${sel.has(e.id) ? "checked" : ""} aria-label="Select ${esc(docOf(e).no)}">`}</td><td class="l">${esc(DOC_KINDS[k].short)}</td><td class="l"><button class="acct" data-act="doc-view" data-id="${e.id}">${esc(docOf(e).no)}</button></td><td class="l">${esc(pp ? pp.name : e.sr ? "Walk-in sale" : "Not assigned")}</td>
      <td>${fmtDate(e.date)}</td><td>${e.inv && e.inv.due ? fmtDate(e.inv.due) : "–"}</td><td>${k === "cn" || k === "dn" ? cur(-tot) : cur(tot)}</td><td>${billWaits(e) ? apprPill(e) : r ? invStatus(r) : reversalsOf(e.id).length ? stPill("Reversed", "muted") : e.sr ? stPill("Paid", "ok", e.sr.m ? `Paid by ${e.sr.m.toLowerCase()}` : "") : "–"}${docSide(k) === "ar" ? emailedTag(e.id) : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="doc-view" data-id="${e.id}">View</button>`, billWaits(e) ? [rmItem("doc-edit", e.id, "Edit")] : [
        rmItem("doc-edit", e.id, "Edit"), rmItem("doc-copy", e.id, "Copy"),
        downloads ? rmItem("pdf", e.id, "Download PDF") : "",
        docSide(k) === "ar" ? rmItem("email", e.id, "Email") : "",
        e.inv ? rmItem("rec-new", e.id, "Repeat", `title="Make this repeat every week, month, quarter or year"`) : "",
        revButton(e, ""),
        faIds.has(e.id) ? rmItem("fa-from", e.id, "Add to fixed assets", `title="Add this purchase to the fixed asset register"`) : ""], `More actions for ${docOf(e).no}`)}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${ui.docDone ? `<p class="msg ok" style="margin:0">${esc(ui.docDone)}</p>` : ""}
    ${D.blank ? "" : form}
    <section class="panel">
      <div class="ent-head"><h2>Documents <span class="hint">(${list.length.toLocaleString()})</span></h2>
        <input type="search" data-docq value="${esc(ui.docQ || "")}" placeholder="Search number, name or description" aria-label="Search documents">
        <select data-docf aria-label="Show"><option value="">All types</option>${Object.entries(DOC_KINDS).map(([k, v]) => `<option value="${k}" ${f === k ? "selected" : ""}>${v.label}</option>`).join("")}</select></div>
      ${docBatchBar()}
      ${list.length ? `<div class="st-wrap"><table class="aging" style="min-width:820px"><thead><tr><th><input type="checkbox" data-dsel-all="${esc(selIds.join(","))}" ${selIds.length && selIds.every(id => sel.has(id)) ? "checked" : ""} aria-label="Select all shown"></th><th class="l">Type</th><th class="l">No.</th><th class="l">Customer or vendor</th><th>Date</th><th>Due</th><th>Total</th><th>Status</th><th></th></tr></thead><tbody>${rowsL}</tbody></table></div>
        ${list.length > N ? `<div class="more"><button class="btn" data-act="doc-more">Show more (${list.length - N})</button></div>` : ""}` : q || f ? `<p class="hint">No documents match.</p>` : emptyState("No invoices or bills yet", "Create your first invoice or bill. Customers and vendors can be added as you go.", `<button class="btn primary" data-act="doc-new" data-v="ar">New invoice</button><button class="btn" data-act="doc-new" data-v="ap">New bill</button>`)}
    </section></div>`;
}
// Updates amounts, total and the message as someone types, without redrawing the form.
function docRefresh(){
  const D = ui.doc; if (!D) return;
  const chk = docCheck(D);
  document.querySelectorAll("#doc-form tr[data-di]").forEach(tr => { const r = D.lines[+tr.dataset.di], c = tr.querySelector("[data-damt]"); if (r && c){ const a = docLineAmount(r); c.innerHTML = a != null ? money(a) : ""; } });
  const tt = (chk.taxes || []).reduce((x, y) => x + y.amt, 0);
  const t = $("#doc-total"); if (t) t.innerHTML = money(chk.total - tt, false);
  const ts = $("#doc-taxsum"); if (ts) ts.innerHTML = docTaxSummary(chk);
  document.querySelectorAll("#doc-form tr[data-di]").forEach(tr => { const r = D.lines[+tr.dataset.di], c = tr.querySelector("[data-dtax]"), sel = tr.querySelector('[data-dl="tax"]'); if (!r || !c) return; const id = lineTaxId(D, r), a = docLineAmount(r); if (sel && sel.value !== id) sel.value = id; c.innerHTML = a != null && rateById(id) ? money(Math.round(a * rateTotal(rateById(id)) / 100)) : ""; });
  const m = $("#doc-msg"); if (m){ m.textContent = chk.msg || `Ready. Total ${NF.format(chk.total/100)}.`; m.className = "msg " + (chk.msg ? "bad" : "ok"); }
  for (const id of ["#doc-save", "#doc-save2"]){ const b = $(id); if (b) b.disabled = !!chk.msg; }
  const n = $("#doc-neg"); if (n) n.hidden = !(chk.s.negfix && chk.msg === chk.s.hdr);
  const mm = $("#doc-match"); if (mm) mm.innerHTML = poMatchHtml(D);
  const cr = $("#doc-credit"); if (cr) cr.innerHTML = creditHtml(D, chk);
  const fxe = $("#doc-fx"); if (fxe) fxe.innerHTML = fxDocHtml(D, chk);
  const li = $("#doc-lic"); if (li) li.innerHTML = licDocHtml(D);
}
function docSave(andNew){
  const D = ui.doc; if (!D) return;
  const chk = docCheck(D); if (chk.msg){ render(); return; }
  const keep = ui.draft, kind = D.kind, pm = poMatch(D);
  ui.flashId = null; ui.draft = chk.draft; saveDraft();
  const e = books.entries.find(x => x.id === ui.flashId) || apprWaiting().find(x => x.id === ui.flashId);
  ui.draft = keep && keep !== chk.draft ? keep : null;
  const pp = partyById(D.party);
  const fromOrd = e && D.fromOrd ? ordMarkDone(D.fromOrd, e) : null;
  if (e && pm){ poMatchRecord(D, e, pm); persist(); }
  ui.docDone = e ? `Saved ${DOC_KINDS[kind].short.toLowerCase()} ${(docOf(e) || {}).no}${pp ? ` for ${pp.name}` : ""}, total ${NF.format(Math.abs(chk.total)/100)}, as ${e.no}.${fromOrd ? " " + (ordByLine(fromOrd) ? soDoneText(fromOrd) : `${ORD[fromOrd.kind].label} ${fromOrd.no} is marked as ${ORD[fromOrd.kind].done.toLowerCase()}.`) : ""}${billWaits(e) ? ` It isn’t posted: it’s waiting for the owner’s approval${e.was ? ", and the bill stays as it was until then" : ""}.` : ""}` : "Saved.";
  // Save keeps the document open (to print or change it); Save and new starts a blank one.
  ui.doc = andNew || !e ? newDoc(kind) : docFromEntry(e);
  render(); scrollTo(0, 0);
}

