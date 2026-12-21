"use strict";
/* ---------- Subledgers (receivables and payables) ---------- */
const utc = iso => { const [y,m,d] = iso.split("-").map(Number); return Date.UTC(y,m-1,d); };
const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
// Every movement on a control account, by party. Invoice entries carry their invoice number; payment lines may name the invoice they settle.
function subTxns(sub, asOf, exceptId){
  const S = SUBS[sub], ctrl = new Set(books.accounts.filter(a => a.sub === sub).map(a => a.id)), per = {};
  for (const e of books.entries){
    if (e.date > asOf || e.id === exceptId) continue;
    const isDoc = e.inv && e.inv.kind === sub;
    for (const l of e.lines){
      if (!ctrl.has(l.a)) continue;
      const p = partyById(l.p), pid = p && p.kind === S.kind ? p.id : "";
      (per[pid] ||= []).push({id:e.id, date:e.date, memo:e.memo, no:e.no || "", amt:S.sign * (l.d - l.c), inv: isDoc ? e.inv.no : (l.inv || ""), due: isDoc ? e.inv.due || "" : "", applied: !isDoc && !!l.inv,
        isDoc:!!isDoc, pay: e.pay && e.pay.kind === sub ? e.pay.no : "", loc:l.loc, dept:l.dept});
    }
  }
  return per;
}
// Open-item ageing: payments naming an invoice settle that invoice; anything else settles the oldest open items first.
function ageItems(txns, terms, asOf){
  const items = [], byNo = new Map(); let credit = 0, ptr = 0;
  const fifo = (p, date) => {
    for (let i = ptr; i < items.length && p > 0; i++){ const o = items[i]; if (!o.open) continue; const u = Math.min(p, o.open); o.open -= u; p -= u; if (!o.open) o.paid = date; }
    while (ptr < items.length && !items[ptr].open) ptr++;
    return p;
  };
  // Each item records the date it was paid in full (o.paid), for average days to pay.
  for (const t of txns){
    if (t.amt > 0){
      let o = t.inv ? byNo.get(keyOf(t.inv)) : null;
      if (o){ o.amt += t.amt; o.open += t.amt; ptr = 0; delete o.paid; }
      else { o = {no:t.inv || "", date:t.date, due:t.due || addDays(t.date, Number.isFinite(terms) ? terms : 0), memo:t.memo, amt:t.amt, open:t.amt}; items.push(o); if (t.inv) byNo.set(keyOf(t.inv), o); }
      const use = Math.min(o.open, credit); o.open -= use; credit -= use; if (!o.open) o.paid = t.date;
    } else if (t.amt < 0){
      let p = -t.amt;
      const o = t.inv ? byNo.get(keyOf(t.inv)) : null;
      if (o){ const u = Math.min(p, o.open); o.open -= u; p -= u; if (u && !o.open) o.paid = t.date; }
      if (p > 0) p = fifo(p, t.date);
      credit += p;
    }
  }
  const open = items.filter(o => o.open > 0), buckets = [0,0,0,0,0];
  for (const o of items){
    o.late = daysBetween(o.due, asOf);
    if (o.open > 0) buckets[o.late <= 0 ? 0 : o.late <= 30 ? 1 : o.late <= 60 ? 2 : o.late <= 90 ? 3 : 4] += o.open;
  }
  buckets[0] -= credit;
  return {open, items, credit, buckets, balance: buckets.reduce((x,y) => x + y, 0)};
}
function invoiceList(sub, asOf){
  const S = SUBS[sub], per = subTxns(sub, asOf), open = new Map();
  for (const [pid, txns] of Object.entries(per)){
    const p = partyById(pid);
    for (const o of ageItems(txns, p ? p.terms : 30, asOf).items) if (o.no) open.set(pid + "|" + keyOf(o.no), o);
  }
  return books.entries.filter(e => e.inv && e.inv.kind === sub && e.date <= asOf).map(e => {
    const cl = e.lines.filter(l => subOf(l.a) === sub), pp = partyById(docParty(e)), o = open.get((pp && pp.kind === S.kind ? pp.id : "") + "|" + keyOf(e.inv.no));
    return {e, pid:(cl.find(l => l.p) || {}).p, amt:cl.reduce((x,l) => x + S.sign*(l.d - l.c), 0), open:o ? o.open : 0, late:o ? o.late : 0};
  }).reverse();
}
function invStatus(r){
  // Paid green, overdue red, due within a week amber, later plain.
  if (r.open <= 0) return reversalsOf(r.e.id).some(x => x.date <= TODAY) ? stPill("Reversed", "muted") : stPill("Paid", "ok");
  const part = r.open < r.amt ? ", part paid" : "";
  if (r.late > 0) return stPill(`${r.late} ${r.late === 1 ? "day" : "days"} overdue${part}`, "bad");
  return stPill((r.late === 0 ? "Due today" : `Due in ${-r.late} ${r.late === -1 ? "day" : "days"}`) + part, r.late >= -7 ? "warn" : "");
}
function renderSub(sub){
  const S = SUBS[sub], asOf = ui.to, w = S.party.toLowerCase();
  const ctrl = sortedAccounts().filter(a => a.sub === sub);
  if (!ctrl.length) return `<div class="sub-wrap"><section class="panel"><h2>No ${S.word} account selected</h2><p class="hint">Choose which account holds your ${S.word} in <button class="linkish" data-act="go" data-view="accounts">Accounts</button>, using the Subledger column.</p></section></div>`;
  const per = subTxns(sub, asOf), parties = partiesOf(S.kind), tot = [0,0,0,0,0];
  // Every amount opens the invoices or bills behind it (ageDrill).
  const cells = (b, pid) => b.map((v, i) => `<td>${ageLink(sub, pid, i, money(v), v)}</td>`).join("");
  const rows = parties.map(p => {
    const r = ageItems(per[p.id] || [], p.terms, asOf); r.buckets.forEach((v,i) => tot[i] += v);
    return `<tr class="${r.balance ? "" : "zero"}"><td><button class="acct" data-act="party" data-sub="${sub}" data-id="${p.id}">${esc(p.name)}</button></td><td>${termsText(p)}</td>${cells(r.buckets, p.id)}<td><strong>${ageLink(sub, p.id, "all", money(r.balance,false), r.balance)}</strong></td></tr>`;
  }).join("");
  const un = per[""] ? ageItems(per[""], 30, asOf) : null;
  let unRow = "";
  if (un && un.balance){
    un.buckets.forEach((v,i) => tot[i] += v);
    unRow = `<tr class="unassigned"><td><button class="acct" data-act="party" data-sub="${sub}" data-id="">Not assigned to a ${w}</button></td><td>–</td>${cells(un.buckets, "")}<td><strong>${ageLink(sub, "", "all", money(un.balance,false), un.balance)}</strong></td></tr>`;
  }
  const total = tot.reduce((x,y) => x + y, 0);
  const s = sums(d => d <= asOf, true);
  const ctrlBal = ctrl.reduce((x,a) => x + nat(a, s[a.id]||0), 0);
  const assigned = total - (un ? un.balance : 0), ok = assigned === ctrlBal;
  const inv = invoiceList(sub, asOf), N = ui.invShown || 25, D = S.doc === "invoice" ? "Invoice" : "Bill";
  const invRows = inv.slice(0, N).map(r => `<tr>
      <td><button class="acct" data-act="doc-view" data-id="${r.e.id}" title="Preview ${esc(r.e.inv.no)}">${esc(r.e.inv.no)}</button></td>
      <td class="l">${esc((partyById(r.pid) || {name:"Not assigned"}).name)}</td>
      <td>${fmtDate(r.e.date,true)}</td><td>${r.e.inv.due ? fmtDate(r.e.inv.due,true) : "–"}</td>
      <td>${money(r.amt,false)}</td><td>${money(r.open)}</td><td>${invStatus(r)}${sub === "ar" ? emailedTag(r.e.id) : ""}</td>
      <td style="white-space:nowrap">${downloads ? `<button class="btn mini-btn" data-act="pdf" data-id="${r.e.id}">PDF</button>` : ""}${sub === "ar" ? ` <button class="btn mini-btn" data-act="email" data-id="${r.e.id}">Email</button>` : ""}${sub === "ar" && r.open > 0 && r.late > 0 ? ` <button class="btn mini-btn" data-act="wo-open" data-id="${r.e.id}" title="Write off what’s left as a bad debt">Write off</button>` : ""}</td></tr>`).join("");
  return `<div class="sub-wrap">
    <article class="panel">
      <h2>${S.title}</h2>
      <p class="hint">As of ${fmtDate(asOf)}. Balances are aged by days past due. Payments that name an ${S.doc} settle that ${S.doc}; other payments settle the oldest open ${S.doc}s first. Select a ${w} to see their statement, or any amount to see the ${S.doc}s that make it up.</p>
      <div class="recon">
        <div class="fig"><span>${esc(ctrl.map(acctLabel).join(" and "))}, general ledger</span><span>${money(ctrlBal,false)}</span></div>
        <div class="fig"><span>${S.parties} subledger</span><span>${money(assigned,false)}</span></div>
        <div class="verdict ${ok ? "" : "bad"}"><span class="dot"></span>${ok ? "The subledger agrees with the general ledger." : `${NF.format(Math.abs(ctrlBal - assigned)/100)} isn’t assigned to a ${w}. Open the unassigned row to see which entries need one.`}</div>
      </div>
      <div class="st-wrap"><table class="aging"><thead><tr><th>${S.party}</th><th>Terms</th>${BUCKETS.map(b => `<th>${b}</th>`).join("")}<th>Balance</th></tr></thead><tbody>
        ${rows || `<tr><td colspan="8">${emptyState(`No ${S.parties.toLowerCase()} yet`, "Add one here, or create one while entering an invoice, bill or journal line.", `<button class="btn primary" data-act="party-new" data-sub="${sub}">New ${w}</button>`)}</td></tr>`}
        ${unRow}
        <tr class="tot"><td>Total</td><td></td>${tot.map((v, i) => `<td>${ageLink(sub, "*", i, money(v,false), v)}</td>`).join("")}<td>${ageLink(sub, "*", "all", money(total,false), total)}</td></tr>
      </tbody></table></div>
    </article>
    <details class="panel fold" data-fold="inv-${sub}" ${foldOpen("inv-" + sub) ? "open" : ""}>
      <summary><h2>${sub === "ar" ? "Customer invoices" : "Vendor bills"} <span class="hint">(${inv.length})</span></h2>${inv.length ? `<span class="hint">${money(inv.reduce((t, r) => t + r.open, 0))} open${inv.some(r => r.open > 0 && r.late > 0) ? `, ${plural(inv.filter(r => r.open > 0 && r.late > 0).length, "overdue", "overdue")}` : ""}</span>` : ""}</summary>
      <div class="row" style="margin:10px 0"><button class="btn" data-act="prefill" data-kind="doc" data-sub="${sub}" data-id="">${S.docT}</button><button class="btn" data-act="imp-open" data-type="${sub}">Import ${S.doc}s</button></div>
      ${inv.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th>${D} no.</th><th class="l">${S.party}</th><th>Date</th><th>Due</th><th>Amount</th><th>Open</th><th>Status</th><th></th></tr></thead><tbody>${invRows}</tbody></table></div>
        ${inv.length > N ? `<div class="more"><button class="btn" data-act="sub-inv-more">Show more (${inv.length - N} older)</button></div>` : ""}`
        : `<p class="hint">No ${S.doc}s yet. Create one, or import them from a CSV or Excel file.</p>`}
    </details>
  </div>`;
}
// Customers or vendors (Receivables, Customers; Payables, Vendors): add one, and change names, terms and contact details.
function renderParties(sub){
  const S = SUBS[sub], w = S.party.toLowerCase(), parties = partiesOf(S.kind);
  const used = new Set(); for (const e of books.entries) for (const l of e.lines) if (l.p) used.add(l.p);
  // Rows are read-only; Edit opens that one in a panel above the list (ui.pEdit {sub, id, snap}), saved as each field changes, and Cancel puts back the snapshot.
  const E = ui.pEdit && ui.pEdit.sub === sub && partyById(ui.pEdit.id) ? ui.pEdit : null;
  const ro = v => v ? esc(v) : `<span class="hint">–</span>`;
  const viewRow = (p, on) => `<tr class="${on ? "p-editing" : ""}${p.inactive ? " p-inactive" : ""}">
      <td class="l"><b>${esc(p.name)}</b>${p.inactive ? ` ${stPill("Inactive", "muted")}` : ""}${!p.inactive && partyGaps(p).length ? ` ${stPill("Missing details", "warn", "Missing: " + gapList(partyGaps(p)))}` : ""}</td>
      <td>${termsText(p)}</td>
      ${sub === "ar" && taxRates().length ? `<td>${p.taxExempt ? `Exempt${p.taxCert ? ` <span class="hint">${esc(p.taxCert)}</span>` : ""}` : rateById(p.taxRate) ? esc(rateById(p.taxRate).name) : `<span class="hint">Location default</span>`}</td>` : ""}
      ${sub === "ar" ? `<td class="amt">${p.limit ? money(p.limit, false) : `<span class="hint">None</span>`}</td><td>${p.channel === "retail" ? "Retail" : "Wholesale"}</td>` : ""}
      <td>${ro(p.email)}</td><td>${ro(p.phone)}</td><td class="pc-addr-ro">${addrLines(p.bill).length ? addrLines(p.bill).map(esc).join("<br>") : `<span class="hint">–</span>`}${p.ship ? `<div class="hint">Ship to: ${partyShipLines(p).length ? partyShipLines(p).map(esc).join(", ") : "not filled in"}</div>` : ""}</td>
      ${sub === "ap" ? `<td>${p.t1099 ? `${p.f1099 === "misc" ? "MISC" : "NEC"}${p.tin ? "" : ` <span class="hint">no tax ID</span>`}` : `<span class="hint">No</span>`}</td>` : ""}
      ${cfList(p.kind).map(f => `<td>${ro(cfVal(p, f))}</td>`).join("")}
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="party-edit" data-sub="${sub}" data-id="${p.id}">Edit</button>`, [
        rmItem("party", p.id, "Open ledger", `data-sub="${sub}"`), rmItem("party-copy", p.id, "Copy", `data-sub="${sub}"`), rmItem("party-act", p.id, p.inactive ? "Make active" : "Make inactive", `data-sub="${sub}"`), used.has(p.id) ? "" : rmItem("delparty", p.id, "Delete", "", "danger")], `More actions for ${p.name}`)}</td></tr>`;
  // The one being edited opens in a panel above the list, so the table stays narrow and read-only.
  const ep = E ? partyById(E.id) : null;
  const editPanel = !ep ? "" : `<section class="panel stack" id="party-edit">
    <div class="ent-head"><h2>Edit ${esc(ep.name)}</h2></div>
    <p class="hint" style="margin:0">Each change saves as you make it. Cancel puts ${esc(ep.name)} back as it was when you chose Edit. Done needs every field marked with an asterisk.${E.back ? ` Done or Cancel takes you back to the form you came from.` : ""}</p>
    <div class="fields hdr">
      <label><span class="lbl">Name${REQ}</span><input data-party="name" data-id="${ep.id}" value="${esc(ep.name)}"></label>
      ${(() => { const custom = E.custom || (termsOk(ep) && !termsPreset(ep.terms)); return `<label><span class="lbl">Terms${REQ}</span>${termsSelect(`data-party="termsSel" data-id="${ep.id}"`, custom ? "custom" : termsOk(ep) ? ep.terms : "", !termsOk(ep) && !custom)}</label>
        ${custom ? `<label><span class="lbl">Custom days${REQ}</span><input inputmode="numeric" data-party="terms" data-id="${ep.id}" value="${termsOk(ep) ? ep.terms : ""}" placeholder="Days, such as 21"></label>` : ""}`; })()}
      ${sub === "ar" && taxRates().length ? `<label>Sales tax<select data-party="tax" data-id="${ep.id}"><option value="">Location default</option>${sortByName(taxRates()).map(r => `<option value="${r.id}" ${ep.taxRate === r.id && !ep.taxExempt ? "selected" : ""}>${esc(r.name)}</option>`).join("")}<option value="exempt" ${ep.taxExempt ? "selected" : ""}>Exempt</option></select></label>
        ${ep.taxExempt ? `<label>Exemption certificate<input data-party="cert" data-id="${ep.id}" value="${esc(ep.taxCert || "")}" placeholder="Certificate no."></label>` : ""}` : ""}
      ${sub === "ar" ? `<label>Credit limit<input inputmode="decimal" data-party="limit" data-id="${ep.id}" value="${ep.limit ? centsToInput(ep.limit) : ""}" placeholder="None"></label>
        <label>Channel<select data-party="channel" data-id="${ep.id}"><option value="">Wholesale</option><option value="retail" ${ep.channel === "retail" ? "selected" : ""}>Retail</option></select></label>` : ""}
      <label><span class="lbl">Email${REQ}</span><input type="email" data-party="email" data-id="${ep.id}" value="${esc(ep.email || "")}" placeholder="name@example.com"></label>
      <label>Phone<input type="tel" data-party="phone" data-id="${ep.id}" value="${esc(ep.phone || "")}" placeholder="None"></label>
      <h3 class="wide addr-h">Bill to address</h3>
      ${addrFields(k => `data-party="bill.${k}" data-id="${ep.id}"`, ep.bill, true)}
      <h3 class="wide addr-h">Ship to address</h3>
      <label class="inline wide addr-same"><input type="checkbox" data-party="shipSame" data-id="${ep.id}" ${ep.ship ? "" : "checked"}> Same as the bill to address</label>
      ${ep.ship ? addrFields(k => `data-party="ship.${k}" data-id="${ep.id}"`, ep.ship, true) : ""}
      ${sub === "ap" || cfList(ep.kind).length ? `<h3 class="wide addr-h">Other details</h3>` : ""}
      ${sub === "ap" ? `<label class="inline" style="align-self:end"><input type="checkbox" data-party="t1099" data-id="${ep.id}" ${ep.t1099 ? "checked" : ""}> Gets a 1099</label>
        ${ep.t1099 ? `<label>1099 form<select data-party="f1099" data-id="${ep.id}"><option value="nec" ${ep.f1099 !== "misc" ? "selected" : ""}>NEC, services</option><option value="misc" ${ep.f1099 === "misc" ? "selected" : ""}>MISC, rent and other</option></select></label>
          <label>Tax ID<input data-party="tin" data-id="${ep.id}" value="${esc(ep.tin || "")}" placeholder="EIN or SSN" autocomplete="off"></label>` : ""}` : ""}
      ${cfList(ep.kind).map(f => `<label>${esc(f.name)}<input data-party="cf:${f.id}" data-id="${ep.id}" value="${esc(cfVal(ep, f))}" placeholder="None"></label>`).join("")}
    </div>
    ${E.msg && partyProblem(ep) ? `<p class="msg bad" style="margin:0" role="alert">${esc(partyProblem(ep))}</p>` : ""}
    <div class="form-foot"><button class="btn" data-act="party-undo">Cancel</button><button class="btn primary" data-act="party-done">Done</button></div>
  </section>`;
  const nInact = parties.filter(p => p.inactive).length, showInact = !!(ui.pInact || {})[sub];
  const manage = parties.filter(p => showInact || !p.inactive || (E && E.id === p.id)).map(p => viewRow(p, E && E.id === p.id)).join("");
  const gaps = parties.filter(p => !p.inactive && partyGaps(p).length);
  const pm = ui.partyMsg && ui.partyMsg.sub === sub ? ui.partyMsg : null, kp = (pm && pm.keep) || {}, cp = partyCopySrc(sub);
  return `<div class="sub-wrap">
    ${!(foOpen("party-" + sub) || (pm && pm.bad)) ? (pm && pm.text ? `<p class="msg ok" style="margin:0">${esc(pm.text)}</p>` : "") : `<section class="panel stack" id="party-add">
      <h2>Add a ${w}</h2>
      ${cp ? `<p class="hint" style="margin:0">Copying <strong>${esc(cp.name)}</strong>. Change the name and check the email and addresses, then add it. ${partyCopyNote(cp)}</p>` : ""}
      <div class="addrow party-add">
        <label class="grow"><span class="lbl">${S.party} name${REQ}</span><input id="np-name" value="${esc(kp.name || "")}" placeholder="${sub === "ar" ? "For example, Maple Street Café" : "For example, Summit Paper Supply"}"></label>
        <label><span class="lbl">Terms${REQ}</span>${termsSelect(`id="np-terms-sel"`, kp.termsSel ?? "", true)}</label>
        <label id="np-terms-wrap" ${kp.termsSel === "custom" ? "" : "hidden"}><span class="lbl">Custom days${REQ}</span><input id="np-terms" class="terms" inputmode="numeric" value="${esc(kp.terms || "")}" placeholder="21"></label>
        <label><span class="lbl">Email${REQ}</span><input id="np-email" type="email" value="${esc(kp.email || "")}" placeholder="name@example.com"></label>
        <label>Phone<input id="np-phone" type="tel" value="${esc(kp.phone || "")}" placeholder="Optional"></label>
        ${sub === "ar" ? `<label><span class="lbl">Channel${REQ}</span><select id="np-channel" title="Which royalty rate their sales use"><option value="">Choose</option><option value="ws" ${kp.channel === "ws" ? "selected" : ""}>Wholesale</option><option value="retail" ${kp.channel === "retail" ? "selected" : ""}>Retail</option></select></label>` : ""}
      </div>
      <div class="fields hdr">
        <h3 class="wide addr-h">Bill to address</h3>
        ${addrFields(k => `id="np-b-${k}"`, kp.bill, true)}
        <h3 class="wide addr-h">Ship to address</h3>
        <label class="inline wide addr-same"><input type="checkbox" id="np-ship-same" ${kp.ship ? "" : "checked"}> Same as the bill to address</label>
        <div class="wide fields hdr" id="np-ship" ${kp.ship ? "" : "hidden"}>${addrFields(k => `id="np-s-${k}"`, kp.ship, true)}</div>
      </div>
      <div class="addrow party-add">
        <div class="row" style="margin-left:auto"><button class="btn" data-act="party-cancel" data-sub="${sub}">Cancel</button><button class="btn primary" data-act="addparty" data-sub="${sub}">Add ${w}</button></div>
      </div>
      <p class="msg${pm && pm.bad ? " bad" : ""}" id="np-msg" style="margin:0">${pm ? esc(pm.text) : ""}</p>
    </section>`}
    ${editPanel}
    <section class="panel" id="party-list">
      <div class="ent-head"><h2>${S.parties}</h2>${nInact ? `<label class="inline" style="margin-left:auto"><input type="checkbox" data-pinact="${sub}" ${showInact ? "checked" : ""}> Show inactive (${nInact})</label>` : ""}<button class="btn" data-act="imp-open" data-type="${sub === "ar" ? "cust" : "vend"}">Import ${S.parties.toLowerCase()}</button></div>
      ${gaps.length ? `<p class="msg warn" style="margin:0 0 8px">${gaps.length === 1 ? `1 ${w} is` : `${gaps.length} ${S.parties.toLowerCase()} are`} missing required details: ${esc(gaps.slice(0, 5).map(p => p.name).join(", "))}${gaps.length > 5 ? ` and ${gaps.length - 5} more` : ""}. Choose Edit on ${gaps.length === 1 ? "the row" : "each row"} marked Missing details to fill them in.</p>` : ""}
      <p class="hint">Choose Edit on a row to change its name, payment terms or contact details; each change saves as you make it, and Cancel puts the row back as it was. The bill to address, email and phone print under the name on ${S.doc}s${sub === "ar" ? " and statements; a different ship to address also prints on invoices, sales receipts and quotes" : ""}. ${S.parties} with transactions can’t be deleted; make them inactive instead, which takes them off the lists you pick from on new work and keeps their history and reports.</p>
      ${manage ? `<div class="st-wrap"><table class="accts parties"><thead><tr><th>Name</th><th>Terms</th>${sub === "ar" && taxRates().length ? "<th>Sales tax</th>" : ""}${sub === "ar" ? `<th class="amt" title="New invoices warn when they would take the customer’s balance over this">Credit limit</th><th title="Which royalty rate their sales use: wholesale or retail">Channel</th>` : ""}<th>Email</th><th>Phone</th><th>Address</th>${sub === "ap" ? `<th title="Contractors and landlords you file a 1099 for">1099</th>` : ""}${cfPartyHead(S.kind)}<th></th></tr></thead><tbody>${manage}</tbody></table></div>` : `<p class="hint">No ${S.parties.toLowerCase()} yet. Add one at the top of this page, or import a list with Import ${S.parties.toLowerCase()}.</p>`}
    </section>
  </div>`;
}
/* Aging drill-down: the open invoices or bills behind one amount in the aging table.
   pid is a party id, "" for lines with no party, or "*" for everyone; b is a bucket index (0 current … 4 over 90) or "all". */
function ageLink(sub, pid, b, html, v){
  if (!v) return html;
  const what = `${b === "all" ? "Balance" : BUCKETS[b]}${pid === "*" ? ", all " + SUBS[sub].parties.toLowerCase() : ""}`;
  return `<button class="acct age-link" data-act="age-drill" data-sub="${sub}" data-id="${esc(pid)}" data-b="${b}" title="Show the ${SUBS[sub].doc}s in this amount" aria-label="${esc(what)}: show the ${SUBS[sub].doc}s">${html}</button>`;
}
const ageBucket = late => late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : late <= 90 ? 3 : 4;
function ageDrillData(sub, pid, b, asOf){
  const per = subTxns(sub, asOf), ids = pid === "*" ? [...partiesOf(SUBS[sub].kind).map(p => p.id), ""] : [pid];
  const rows = [], credits = [];
  for (const id of ids){
    if (!per[id]) continue;
    const p = partyById(id), r = ageItems(per[id], p ? p.terms : 30, asOf);
    for (const o of r.open) if (b === "all" || ageBucket(o.late) === +b) rows.push({p, o, e:o.no ? books.entries.find(e => sameDoc(e, sub, o.no, sub === "ap" ? id : undefined)) : null});
    // Unapplied payments and credits sit in Current.
    if (r.credit && (b === "all" || +b === 0)) credits.push({p, amt:r.credit});
  }
  rows.sort((x, y) => y.o.late - x.o.late || (x.o.due < y.o.due ? -1 : 1));
  return {rows, credits, total:rows.reduce((t, x) => t + x.o.open, 0) - credits.reduce((t, c) => t + c.amt, 0)};
}
function ageDrill(sub, pid, b){
  const S = SUBS[sub], asOf = ui.to, d = ageDrillData(sub, pid, b, asOf), p = partyById(pid), D = S.doc === "invoice" ? "Invoice" : "Bill";
  const title = `${b === "all" ? "Open " + S.doc + "s" : BUCKETS[b]}${pid === "*" ? "" : `, ${p ? p.name : `not assigned to a ${S.party.toLowerCase()}`}`}`;
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(title)}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack age-drill">
      <p class="hint" style="margin:0">As of ${fmtDate(asOf)}${b === "all" || +b === 0 ? "" : `, ${BUCKETS[b].replace(" days", "")} days past due`}. ${plural(d.rows.length, S.doc, S.doc + "s")}, ${NF.format(d.total / 100)} in all. Select a number to open the ${S.doc}.</p>
      ${d.rows.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">${D} no.</th>${pid === "*" ? `<th class="l">${S.party}</th>` : ""}<th>Date</th><th>Due</th><th>Days overdue</th><th>Amount</th><th>Open</th></tr></thead><tbody>
        ${d.rows.map(x => `<tr><td class="l">${x.e ? `<button class="acct" data-act="doc-view" data-id="${x.e.id}">${esc(x.o.no)}</button>` : esc(x.o.no || x.o.memo || "Opening balance")}</td>${pid === "*" ? `<td class="l">${esc(x.p ? x.p.name : "Not assigned")}</td>` : ""}
          <td>${fmtDate(x.o.date, true)}</td><td>${fmtDate(x.o.due, true)}</td><td>${x.o.late > 0 ? stPill(plural(x.o.late, "day", "days"), x.o.late > 60 ? "bad" : "warn") : stPill("Not due", "muted")}</td><td>${money(x.o.amt, false)}</td><td>${money(x.o.open, false)}</td></tr>`).join("")}
        ${d.credits.map(c => `<tr><td class="l" colspan="${pid === "*" ? 6 : 5}">Payments and credits not yet applied${pid === "*" && c.p ? `, ${esc(c.p.name)}` : ""}</td><td>${money(-c.amt, false)}</td></tr>`).join("")}
        <tr class="tot"><td class="l" colspan="${pid === "*" ? 6 : 5}">Total</td><td>${money(d.total, false)}</td></tr>
      </tbody></table></div>` : `<p class="hint">Nothing open in this column.</p>`}
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
/* Addresses: a customer or vendor has a bill to address (p.bill) and, when it differs, a ship to address (p.ship; none means
   the same as bill to). Each is {street, line2, city, state, zip, country}, all optional. */
const ADDR_F = [["street", "Street"], ["line2", "Address line 2"], ["city", "City"], ["state", "State or province"], ["zip", "ZIP or postal code"], ["country", "Country"]];
const addrLines = a => {
  if (!a) return [];
  const v = k => String(a[k] || "").trim(), place = [v("city"), [v("state"), v("zip")].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [v("street"), v("line2"), place, v("country")].filter(Boolean);
};
const addrEmpty = a => !a || ADDR_F.every(([k]) => !String(a[k] || "").trim());
const partyShipLines = p => p && p.ship ? addrLines(p.ship) : [];
// Payment terms: a drop-down of the usual choices, or Custom days with a box for the number (termsSelect).
const TERMS_OPTS = [[0, "Due upon receipt"], [7, "7 days"], [15, "15 days"], [30, "30 days"], [45, "45 days"], [60, "60 days"], [90, "90 days"]];
const termsPreset = n => TERMS_OPTS.some(o => o[0] === n);
// sel: "" (nothing chosen), a number of days, or "custom".
const termsSelect = (attr, sel, blank) => `<select ${attr}>${blank ? `<option value="">Choose</option>` : ""}${TERMS_OPTS.map(([n, l]) => `<option value="${n}" ${String(sel) === String(n) ? "selected" : ""}>${l}</option>`).join("")}<option value="custom" ${sel === "custom" ? "selected" : ""}>Custom days</option></select>`;
// The parts of an address a new customer or vendor must have; state or province is left optional, since not every country has one.
const ADDR_REQ = ["street", "city", "zip", "country"];
function addrFields(attr, a, req = false){
  a = a || {};
  const ph = {street:"For example, 120 Market Street", line2:"Suite, unit or floor", country:"For example, United States"};
  return ADDR_F.map(([k, l]) => `<label><span class="lbl">${l}${req && ADDR_REQ.includes(k) ? REQ : ""}</span><input ${attr(k)} value="${esc(a[k] || "")}" placeholder="${ph[k] || ""}" autocomplete="off"></label>`).join("");
}
// What a new customer's or vendor's address is missing, in words, or "".
const addrMissing = a => { const n = {street:"street", city:"city", zip:"ZIP or postal code", country:"country"}, m = ADDR_REQ.filter(k => !String((a || {})[k] || "").trim()).map(k => n[k]); return m.length ? (m.length > 1 ? m.slice(0, -1).join(", ") + " and " + m.at(-1) : m[0]) : ""; };
// An address typed as text before addresses had their own fields: a "City, ST 12345" part is split out when it's there.
function addrParse(text){
  const parts = String(text || "").split(/\r?\n/).flatMap(l => l.split(",")).map(s => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const a = {}, i = parts.findIndex(x => /\d/.test(x) && /^[A-Za-z][A-Za-z .]*\s+[A-Za-z0-9]{3,5}(?:[- ][A-Za-z0-9]{3,4})?$/.test(x));
  if (i > 0){
    const m = parts[i].match(/^(.*?)\s+([A-Za-z0-9]{3,5}(?:[- ][A-Za-z0-9]{3,4})?)$/);
    a.state = m[1].trim(); a.zip = m[2];
    if (i >= 2) a.city = parts[i - 1];
    const rest = parts.slice(0, i >= 2 ? i - 1 : i);
    a.street = rest[0]; if (rest.length > 1) a.line2 = rest.slice(1).join(", ");
    if (parts.length > i + 1) a.country = parts.slice(i + 1).join(", ");
  } else { a.street = parts[0]; if (parts.length > 1) a.line2 = parts.slice(1).join(", "); }
  for (const k of Object.keys(a)) if (!a[k]) delete a[k];
  return a;
}
// Called by migrate(): moves the old one-box address into the bill to fields.
function addrMigrate(b){
  for (const p of b.parties || []) if (p.address != null){ if (!p.bill){ const a = addrParse(p.address); if (a) p.bill = a; } delete p.address; }
}
// Contact details: the bill to address, an email and a phone number, printed under the name on invoices,
// bills and statements.
const partyContact = p => p ? [...addrLines(p.bill), p.email || "", p.phone || ""].map(s => s.trim()).filter(Boolean) : [];
// Reads the address fields of the add form (ids np-b-street …, np-s-street …).
const addrRead = pre => { const a = {}; for (const [k] of ADDR_F){ const el = $("#" + pre + k), v = el ? el.value.trim() : ""; if (v) a[k] = v; } return a; };
const emailOk = v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
// The details every customer and vendor must have (the same as the New customer and New vendor form asks for).
// Channel isn't listed: blank already means Wholesale.
function partyGaps(p){
  const g = [];
  if (!String(p.name || "").trim()) g.push("name");
  if (!termsOk(p)) g.push("terms");
  if (!String(p.email || "").trim() || !emailOk(p.email)) g.push("email");
  if (addrMissing(p.bill)) g.push("bill to address");
  if (p.ship && addrMissing(p.ship)) g.push("ship to address");
  return g;
}
function partyProblem(p){
  const w = p.kind === "vendor" ? "vendor" : "customer";
  if (!String(p.name || "").trim()) return `Enter the ${w}’s name.`;
  if (!termsOk(p)) return "Choose the payment terms.";
  if (!String(p.email || "").trim()) return `Enter the ${w}’s email address.`;
  if (!emailOk(p.email)) return `“${p.email}” doesn’t look like an email address. Check it and try again.`;
  if (addrMissing(p.bill)) return `Fill in the bill to address: the ${addrMissing(p.bill)} ${addrMissing(p.bill).includes(" and ") ? "are" : "is"} missing.`;
  if (p.ship && addrMissing(p.ship)) return `Fill in the ship to address, or tick Same as the bill to address: the ${addrMissing(p.ship)} ${addrMissing(p.ship).includes(" and ") ? "are" : "is"} missing.`;
  return "";
}
// On a form: a note that the chosen customer or vendor is missing required details, with a way to fill them in and come back.
function partyGapNote(pid){
  const p = partyById(pid), g = p ? partyGaps(p) : []; if (!g.length) return "";
  return `<div class="wide gap-note" role="status">${stPill("Missing details", "warn")} ${esc(p.name)} has no ${esc(gapList(g))} on file${g.includes("email") ? ", so documents can’t be emailed to them" : ""}. <button class="linkish" data-act="party-fix" data-id="${p.id}">Fill ${g.length === 1 ? "it" : "them"} in</button></div>`;
}
const gapList = g => g.length < 2 ? g.join("") : g.slice(0, -1).join(", ") + " and " + g[g.length - 1];
/* Copy (row menu): opens Add a customer or vendor filled in from the one ui.partyCopy {sub, id} names. What the form doesn't show
   (PARTY_COPY) comes along when it's added. A sales tax exemption and a tax ID belong to one business, so they never do. */
const PARTY_COPY = ["limit", "taxRate", "pl", "cur", "t1099", "f1099", "cf"];
const partyCopySrc = sub => (ui.partyCopy && ui.partyCopy.sub === sub && partyById(ui.partyCopy.id)) || null;
function partyCopyExtra(p){
  const o = {}; if (p) for (const k of PARTY_COPY) if (p[k] !== undefined && p[k] !== "" && p[k] !== null) o[k] = JSON.parse(JSON.stringify(p[k]));
  return o;
}
function partyCopyNote(p){
  const has = [p.limit && "credit limit", p.taxRate && !p.taxExempt && "sales tax rate", p.pl && "price level", p.cur && "currency", p.t1099 && "1099 setting", p.cf && Object.keys(p.cf).length && "custom fields"].filter(Boolean);
  const not = [p.taxExempt && "sales tax exemption", p.tin && "tax ID"].filter(Boolean);
  return `${has.length ? `Also copied: ${esc(gapList(has))}. ` : ""}${not.length ? `Not copied: ${esc(gapList(not))}. ` : ""}Transactions and documents stay with ${esc(p.name)}.`;
}
function partyCopy(sub, id){
  const p = partyById(id); if (!p) return;
  // One being typed in isn't thrown away.
  const w = SUBS[sub].party.toLowerCase(), m = $("#np-msg");
  if (m && (unsavedList().includes("new " + w) || (ui.partyMsg && ui.partyMsg.bad))){ m.className = "msg bad"; m.textContent = `Add or cancel this ${w} before copying another.`; foFocus("#party-add"); return; }
  const custom = termsOk(p) && !termsPreset(p.terms);
  ui.partyCopy = {sub, id};
  ui.partyMsg = {sub, text:"", keep:{name:`${p.name} (copy)`, termsSel:custom ? "custom" : termsOk(p) ? String(p.terms) : "", terms:custom ? String(p.terms) : "", email:p.email || "", phone:p.phone || "",
    channel:sub === "ar" ? (p.channel === "retail" ? "retail" : "ws") : "", bill:{...(p.bill || {})}, ship:p.ship ? {...p.ship} : null}};
  foSet("party-" + sub, true); render(); foFocus("#party-add"); setTimeout(() => { const n = $("#np-name"); if (n) n.select(); }, 60);
}
function addParty(sub){
  const S = SUBS[sub], w = S.party.toLowerCase(), f = id => ($("#" + id) || {value:""}).value.trim();
  const name = f("np-name"), termsSel = f("np-terms-sel"), tt = termsSel === "custom" ? f("np-terms") : termsSel, terms = Number(tt), email = f("np-email"), phone = f("np-phone"), channel = sub === "ar" ? f("np-channel") : "";
  const bill = addrRead("np-b-"), same = !$("#np-ship-same") || $("#np-ship-same").checked, ship = same ? null : addrRead("np-s-");
  const bad = text => { ui.partyMsg = {sub, bad:true, text, keep:{name, termsSel, terms:termsSel === "custom" ? tt : "", email, phone, channel, bill, ship}}; render(); };
  // A new customer needs a name, terms, an email, a channel and an address; a new vendor the same without the channel.
  if (!name) return bad(`Enter the ${w}’s name.`);
  if (books.parties.some(p => p.kind === S.kind && keyOf(p.name) === keyOf(name))) return bad(`There’s already a ${w} called ${name}. Use a different name.`);
  if (!termsSel) return bad("Choose the payment terms.");
  if (tt === "") return bad("Enter the number of days for the custom terms.");
  if (!Number.isInteger(terms) || terms < 0 || terms > 365) return bad("Terms must be a whole number of days from 0 to 365.");
  if (!email) return bad(`Enter the ${w}’s email address.`);
  if (!emailOk(email)) return bad(`“${email}” doesn’t look like an email address. Check it and try again.`);
  if (sub === "ar" && !channel) return bad("Choose the customer’s channel: Wholesale or Retail.");
  if (addrMissing(bill)) return bad(`Fill in the bill to address: the ${addrMissing(bill)} ${addrMissing(bill).includes(" and ") ? "are" : "is"} missing.`);
  if (ship && addrMissing(ship)) return bad(`Fill in the ship to address, or tick Same as the bill to address: the ${addrMissing(ship)} ${addrMissing(ship).includes(" and ") ? "are" : "is"} missing.`);
  books.parties.push({id:"p"+uid(), name, kind:S.kind, terms, email, ...(phone ? {phone} : {}), ...(channel === "retail" ? {channel:"retail"} : {}), bill, ...(ship ? {ship} : {}), ...partyCopyExtra(partyCopySrc(sub))});
  ui.partyCopy = null; ui.partyMsg = {sub, text:`Added ${name}. Their details can be changed in the ${S.parties} list at the bottom of this page.`}; foSet("party-" + sub, false);
  persist(); render();
}
function openParty(sub, pid){
  ui.partyOpen = {sub, pid};
  const S = SUBS[sub], p = partyById(pid), asOf = ui.to, w = S.party.toLowerCase();
  const txns = subTxns(sub, asOf)[p ? p.id : ""] || [];
  const r = ageItems(txns, p ? p.terms : 30, asOf);
  let bal = 0;
  const hist = txns.map(t => { bal += t.amt; return `<tr><td>${fmtDate(t.date,true)}</td><td>${esc(t.no)}</td><td>${esc(t.memo)}${t.applied ? ` <span class="hint">(pays ${esc(t.inv)})</span>` : t.inv ? ` <span class="hint">(${esc(t.inv)})</span>` : ""}</td><td class="amt">${t.amt > 0 ? money(t.amt) : ""}</td><td class="amt">${t.amt < 0 ? money(-t.amt) : ""}</td><td class="amt">${money(bal,false)}</td></tr>`; }).join("");
  const openRows = r.open.map(o => `<tr><td>${esc(o.no || "–")}</td><td>${fmtDate(o.date,true)}</td><td>${fmtDate(o.due,true)}</td><td>${esc(o.memo)}</td><td class="amt">${money(o.amt)}</td><td class="amt">${money(o.open)}</td><td class="amt">${o.late > 0 ? `${o.late} days late` : "Not yet due"}</td></tr>`).join("");
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>${p ? esc(p.name) : `Not assigned to a ${w}`}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body">${partyContact(p).length ? `<p class="party-contact">${partyContact(p).map(esc).join(" · ")}</p>` : ""}
      <p class="hint">${p ? (termsOk(p) ? `${S.party} on ${p.terms}-day terms. ` : `${S.party} with no payment terms; ${S.doc}s are due on their ${S.doc} date. `) : `These entries post to the ${S.word} account without a ${w}. Edit them in the Journal to assign one. `}Balance ${money(r.balance,false)} as of ${fmtDate(asOf)}.</p>
      ${p ? `<div class="dlg-actions"><button class="btn" data-act="prefill" data-kind="doc" data-sub="${sub}" data-id="${p.id}">${S.docT}</button><button class="btn" data-act="prefill" data-kind="pay" data-sub="${sub}" data-id="${p.id}">Record payment</button>${sub === "ar" && downloads ? `<button class="btn" data-act="stmt-one" data-id="${p.id}" title="A statement for this month to date, as a PDF">Statement</button>` : ""}</div>` : ""}
      ${p ? `<h3>Documents</h3>${attBlock(p.att, "party", p.id, "") || `<p class="hint">No documents.</p>`}` : ""}
      <h3>Open ${S.doc}s</h3>
      ${openRows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>No.</th><th>Date</th><th>Due</th><th>Description</th><th class="amt">Original</th><th class="amt">Open</th><th class="amt">Status</th></tr></thead><tbody>${openRows}</tbody></table></div>` : `<p class="hint">Nothing open.</p>`}
      ${r.credit ? `<p class="hint">Unapplied credit of ${NF.format(r.credit/100)} will be applied to the next ${S.doc}.</p>` : ""}
      <h3>History</h3>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th>Entry</th><th>Description</th><th class="amt">${S.charge}</th><th class="amt">${S.pay}</th><th class="amt">Balance</th></tr></thead><tbody>
        ${hist || `<tr><td colspan="6" class="hint">No transactions yet.</td></tr>`}</tbody></table></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open",""); }
}
function prefill(sub, pid, kind){
  const p = partyById(pid);
  const ctrl = sortedAccounts().find(a => a.sub === sub), cash = sortedAccounts().find(a => a.cat === "asset-cash");
  if (!ctrl || (kind === "pay" && !p)) return;
  if (kind === "doc"){ ui.doc = newDoc(sub, p ? pid : ""); ui.docDone = ""; closeDlg("#ledger"); if (ui.view === "documents") render(); else go("documents"); return; }
  if (kind === "pay"){
    dropCash(); ui.cash = null; const c = cashState(sub); cashSelectParty(c, pid);
    const dlg = $("#ledger"); if (dlg.open) dlg.close();
    ui.subView = {...(ui.subView || {}), [sub]:"pay"};
    const view = sub === "ar" ? "receivables" : "payables";
    if (ui.view === view) render(); else go(view);
    return;
  }
  const pp = p ? pid : "", cashId = cash ? cash.id : "";
  const base = {id:null, no:nextJeNo(), date:TODAY, type:"je", invNo:"", due:""};
  if (kind === "doc"){
    base.type = sub; base.invNo = nextInvNo(sub);
    if (sub === "ar"){ base.memo = p ? `Invoice to ${p.name}` : ""; base.lines = [{...blankLine(), a:ctrl.id, p:pp}, blankLine()]; }
    else { base.memo = p ? `Bill from ${p.name}` : ""; base.lines = [blankLine(), {...blankLine(), a:ctrl.id, p:pp}]; }
  } else {
    const oldest = openInvoices(sub, pid)[0], amt = oldest ? centsToInput(oldest.open) : "", ref = oldest ? oldest.no : "";
    if (sub === "ar"){ base.memo = `Payment from ${p.name}`; base.lines = [{...blankLine(), a:cashId, d:amt}, {...blankLine(), a:ctrl.id, p:pid, inv:ref, c:amt}]; }
    else { base.memo = `Payment to ${p.name}`; base.lines = [{...blankLine(), a:ctrl.id, p:pid, inv:ref, d:amt}, {...blankLine(), a:cashId, c:amt}]; }
  }
  dropDraft(); ui.draft = base;
  const dlg = $("#ledger"); if (dlg.open) dlg.close();
  if (ui.view === "journal") render(); else go("journal");
}

/* ---------- AR and AP subledger detail ---------- */
function subTabs(sub){
  const v = (ui.subView || {})[sub] || "overview";
  return `<div class="seg sub-tabs" role="group" aria-label="View">
    <button class="btn ${v === "overview" ? "on" : ""}" data-act="subview" data-sub="${sub}" data-v="overview" aria-pressed="${v === "overview"}">Aging and ${SUBS[sub].doc}s</button>
    <button class="btn ${v === "parties" ? "on" : ""}" data-act="subview" data-sub="${sub}" data-v="parties" aria-pressed="${v === "parties"}">${SUBS[sub].parties}</button>
    <button class="btn ${v === "pay" ? "on" : ""}" data-act="subview" data-sub="${sub}" data-v="pay" aria-pressed="${v === "pay"}">${sub === "ar" ? "Receive payments" : "Pay bills"}</button>
    <button class="btn ${v === "ledger" ? "on" : ""}" data-act="subview" data-sub="${sub}" data-v="ledger" aria-pressed="${v === "ledger"}">${sub === "ar" ? "AR" : "AP"} subledger</button>
    ${sub === "ar" ? `<button class="btn ${v === "statements" ? "on" : ""}" data-act="subview" data-sub="ar" data-v="statements" aria-pressed="${v === "statements"}">Statements</button>` : ""}
    <button class="btn ${v === "pp" ? "on" : ""}" data-act="subview" data-sub="${sub}" data-v="pp" aria-pressed="${v === "pp"}">${PP[sub].tab}</button>
    ${sub === "ap" ? `<button class="btn ${v === "batch" ? "on" : ""}" data-act="subview" data-sub="ap" data-v="batch" aria-pressed="${v === "batch"}">Pay several bills</button>` : ""}
    ${sub === "ap" ? `<button class="btn ${v === "appr" ? "on" : ""}" data-act="subview" data-sub="ap" data-v="appr" aria-pressed="${v === "appr"}">Approvals${apprWaiting().length ? ` <span class="hint">${apprWaiting().length}</span>` : ""}</button>` : ""}
    ${sub === "ar" ? `<button class="btn ${v === "coll" ? "on" : ""}" data-act="subview" data-sub="ar" data-v="coll" aria-pressed="${v === "coll"}">Collections</button>` : ""}
    ${sub === "ar" ? `<button class="btn ${v === "rem" ? "on" : ""}" data-act="subview" data-sub="ar" data-v="rem" aria-pressed="${v === "rem"}">Reminders</button>` : ""}
    ${sub === "ap" ? `<button class="btn ${v === "t1099" ? "on" : ""}" data-act="subview" data-sub="ap" data-v="t1099" aria-pressed="${v === "t1099"}">1099s</button>` : ""}
  </div>`;
}
function slState(sub){
  ui.sl = ui.sl || {};
  if (!ui.sl[sub]) ui.sl[sub] = {from:fiscalYearOf(TODAY).start, to:TODAY, pid:"", q:""};
  return ui.sl[sub];
}
const slType = (sub, t) => t.isDoc ? (sub === "ar" ? "Invoice" : "Bill") : t.pay ? (sub === "ar" ? "Receipt" : "Payment") : "Journal";
// Every movement on the receivables or payables accounts, by customer or vendor, with opening and closing balances.
function slData(sub){
  const g = slState(sub), per = subTxns(sub, g.to), q = g.q.trim().toLowerCase();
  const parties = [...partiesOf(SUBS[sub].kind).map(p => ({id:p.id, name:p.name})), {id:"", name:`Not assigned to a ${SUBS[sub].party.toLowerCase()}`}];
  const groups = [];
  for (const p of parties){
    if (g.pid && p.id !== g.pid) continue;
    const list = per[p.id] || [];
    let open = 0, ch = 0, pd = 0; const rows = [];
    for (const t of list){
      if (t.date < g.from){ open += t.amt; continue; }
      if (t.amt > 0) ch += t.amt; else pd -= t.amt;
      rows.push(t);
    }
    if (!open && !rows.length) continue;
    let bal = open;
    const shown = rows.map(t => { bal += t.amt; return {...t, bal}; }).filter(t => !q || t.memo.toLowerCase().includes(q) || keyOf(t.no).includes(q) || keyOf(t.inv).includes(q) || keyOf(t.pay).includes(q));
    groups.push({p, open, ch, pd, close:open + ch - pd, rows:shown});
  }
  const ctrl = sortedAccounts().filter(a => a.sub === sub && !a.header), s = sums(d => d <= g.to, true);
  const gl = ctrl.reduce((x, a) => x + nat(a, s[a.id] || 0), 0);
  return {g, groups, gl, ctrl};
}
function renderSubledger(sub){
  const S = SUBS[sub], {g, groups, gl, ctrl} = slData(sub), LIMIT = 2000;
  let body = "", count = 0, more = 0;
  const T = {open:0, ch:0, pd:0, close:0};
  for (const x of groups){
    T.open += x.open; T.ch += x.ch; T.pd += x.pd; T.close += x.close;
    let rows = "";
    for (const t of x.rows){
      if (count >= LIMIT){ more++; continue; }
      count++;
      rows += `<tr><td>${fmtDate(t.date,true)}</td><td><button class="acct" data-act="edit" data-id="${t.id}" title="Open in the Journal">${esc(t.no)}</button></td>
        <td>${slType(sub, t)}</td><td>${esc(t.isDoc ? t.inv : t.pay || "")}</td><td>${esc(!t.isDoc && t.inv ? t.inv : "")}</td><td>${esc(t.memo)}</td>
        <td>${esc(dimLabel(locById(t.loc)))}</td><td>${esc(dimLabel(deptById(t.dept)))}</td>
        <td class="amt">${t.amt > 0 ? money(t.amt) : ""}</td><td class="amt">${t.amt < 0 ? money(-t.amt) : ""}</td><td class="amt">${money(t.bal, false)}</td></tr>`;
    }
    body += `<tbody><tr class="acc"><td colspan="11">${x.p.id ? `<button class="acct" data-act="party" data-sub="${sub}" data-id="${x.p.id}">${esc(x.p.name)}</button>` : esc(x.p.name)}${x.p.id ? ` <span class="hint">${termsOk(partyById(x.p.id)) ? `${partyById(x.p.id).terms}-day terms` : "no terms"}</span>` : ""}</td></tr>
      <tr class="ob"><td colspan="10">Opening balance at ${fmtDate(g.from,true)}</td><td class="amt">${money(x.open, false)}</td></tr>
      ${rows}
      <tr class="cb"><td colspan="8">Totals and closing balance</td><td class="amt">${money(x.ch, false)}</td><td class="amt">${money(x.pd, false)}</td><td class="amt">${money(x.close, false)}</td></tr></tbody>`;
  }
  const ok = T.close === gl;
  const pre = PRESETS;
  return `<div class="sub-wrap">
    <div class="panel">
      <div class="ent-head"><h2>${sub === "ar" ? "Accounts receivable" : "Accounts payable"} subledger</h2>
        ${downloads ? `<div class="row"><button class="btn" data-act="sl-xlsx" data-sub="${sub}">Download (Excel)</button><button class="btn" data-act="sl-csv" data-sub="${sub}">Download CSV</button></div>` : ""}</div>
      <p class="hint" style="margin:0 0 10px">Every ${S.doc}, ${sub === "ar" ? "receipt" : "payment"} and journal adjustment posted to ${esc(ctrl.map(acctLabel).join(" and "))}, by ${S.party.toLowerCase()}, with a running balance. Select an entry to open it in the Journal.</p>
      <div class="period" style="margin:0;max-width:none">
        <label>From${dateBox(`data-sl="from" data-sub="${sub}"`, g.from)}</label>
        <label>To${dateBox(`data-sl="to" data-sub="${sub}"`, g.to)}</label>
        <label>${S.party}<select data-sl="pid" data-sub="${sub}"><option value="">All ${S.parties.toLowerCase()}</option>${partiesOf(S.kind).map(p => `<option value="${p.id}" ${g.pid === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
        <label>Search<input type="search" data-sl="q" data-sub="${sub}" value="${esc(g.q)}" placeholder="Entry, document, description"></label>
        <div class="presets">${pre.map(([k,l]) => `<button class="btn" data-act="slpreset" data-sub="${sub}" data-preset="${k}">${l}</button>`).join("")}</div>
      </div>
      <div class="recon">
        <div class="fig"><span>Opening</span><span>${money(T.open,false)}</span></div>
        <div class="fig"><span>${S.charge}</span><span>${money(T.ch,false)}</span></div>
        <div class="fig"><span>${sub === "ar" ? "Received and credited" : "Paid and credited"}</span><span>${money(T.pd,false)}</span></div>
        <div class="fig"><span>Closing, ${fmtDate(g.to,true)}</span><span>${money(T.close,false)}</span></div>
        ${g.pid ? "" : `<div class="verdict ${ok ? "" : "bad"}"><span class="dot"></span>${ok ? `Agrees with the general ledger balance of ${NF.format(gl/100)}.` : `Differs from the general ledger balance of ${NF.format(gl/100)} by ${NF.format(Math.abs(gl - T.close)/100)}.`}</div>`}
      </div>
    </div>
    <div class="panel">
      ${groups.length ? `<div class="st-wrap"><table class="gl"><thead><tr><th>Date</th><th>Entry</th><th>Type</th><th>Document</th><th>Applied to</th><th>Description</th><th>Location</th><th>Department</th><th class="amt">${S.charge}</th><th class="amt">${sub === "ar" ? "Received" : "Paid"}</th><th class="amt">Balance</th></tr></thead>
        ${body}
        <tbody><tr class="tot"><td colspan="8">Total for ${groups.length} ${groups.length === 1 ? S.party.toLowerCase() : S.parties.toLowerCase()}</td><td class="amt">${money(T.ch,false)}</td><td class="amt">${money(T.pd,false)}</td><td class="amt">${money(T.close,false)}</td></tr></tbody></table></div>
        ${more ? `<p class="hint">Showing the first ${LIMIT.toLocaleString()} lines; ${more.toLocaleString()} more match. Download to see them all.</p>` : ""}`
        : `<p class="hint">No activity for these filters.</p>`}
    </div>
  </div>`;
}
function slRows(sub){
  const S = SUBS[sub], {g, groups} = slData(sub);
  const out = [[S.party, "Date", "Fiscal year", "Fiscal period", "Entry no.", "Type", "Document no.", "Applied to", "Description", "Location code", "Location", "Department code", "Department", S.charge, sub === "ar" ? "Received" : "Paid", "Balance"]];
  for (const x of groups){
    out.push([x.p.name, g.from, "", "", "", "Opening balance", "", "", "", "", "", "", "", "", "", x.open/100]);
    for (const t of x.rows){
      const fi = fiscalInfo(t.date), lo = locById(t.loc), de = deptById(t.dept);
      out.push([x.p.name, t.date, fi.fy.label, fi.period, t.no, slType(sub, t), t.isDoc ? t.inv : t.pay || "", !t.isDoc && t.inv ? t.inv : "", t.memo,
        lo ? lo.code : "", lo ? lo.name : "", de ? de.code : "", de ? de.name : "", t.amt > 0 ? t.amt/100 : "", t.amt < 0 ? -t.amt/100 : "", t.bal/100]);
    }
    out.push([x.p.name, g.to, "", "", "", "Closing balance", "", "", "", "", "", "", "", x.ch/100, x.pd/100, x.close/100]);
  }
  return out;
}

