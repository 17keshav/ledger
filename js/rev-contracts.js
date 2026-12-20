"use strict";
/* ---------- Revenue contracts, ASC 606 (Create, Accounting entries, view "rev-contracts") ----------
   An invoice that sells several things (say equipment, installation and a year of support) is one contract: its price is split
   across what it delivers (performance obligations) by standalone selling price, not by what each line happened to be billed at.
   books.revContracts [{id, code RC-0001, inv (invoice entry id), date, lines [{li (index of the invoice line), a, loc, dept, desc,
   billed, ssp, alloc, kind "point"|"over", n?, start?, amz? (schedule id)}], je (the reclassification entry id)}].
   Each line's allocation = invoice revenue × its standalone selling price ÷ the total (the last line takes the rounding). Saving
   posts one entry on the invoice date (e.rc = contract id): a line recognised at a point in time is moved from what was billed to
   its allocation; a line recognised over time has its billed amount taken out of revenue and its allocation put into deferred
   revenue, with an amortization schedule (books.amz, kind "rev", src = the invoice) that recognises it over its fiscal periods.
   Items remember their standalone selling price and recognition (x.ssp, x.rec606 {kind, n}) for the next contract.
   A contract can be deleted while none of its schedules has posted a period. */
const revContracts = () => books.revContracts || (books.revContracts = []);
const rvcState = () => (ui.x ||= {}).rvc || (ui.x.rvc = {form:null, msg:"", bad:false});
const rvcIsRev = l => { const a = acctById(l.a); return a && ["income-rev", "income-oth"].includes(baseCat(a.cat)) && !l.tx && !l.auto && l.c - l.d !== 0; };
const rvcNextCode = () => { const n = revContracts().reduce((m, c) => { const x = /^RC-(\d+)$/.exec(c.code || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "RC-" + String(n + 1).padStart(4, "0"); };
// Invoices that could be contracts: two or more revenue lines, not already a contract or deferred line by line.
function rvcCandidates(){
  const used = new Set(revContracts().map(c => c.inv)), deferred = new Set(amzList().map(s => s.src).filter(Boolean));
  return books.entries.filter(e => e.inv && e.inv.kind === "ar" && !used.has(e.id) && !deferred.has(e.id) && !e.revOf && !isLocked(e.date) && e.lines.filter(rvcIsRev).length >= 2);
}
function rvcDefaults(e){
  return e.lines.map((l, i) => ({l, i})).filter(x => rvcIsRev(x.l)).map(({l, i}) => {
    const it = l.item && itemById(l.item), q = Math.abs(l.sq || l.qty || 1), r = (it && it.rec606) || {};
    const ssp = it && (it.ssp || it.wholesale || it.price) ? Math.round((it.ssp || it.wholesale || it.price) * q) : l.c - l.d;
    return {li:i, ssp:centsToInput(ssp), kind:r.kind === "over" ? "over" : "point", n:r.n ? String(r.n) : "12", start:e.date};
  });
}
// Allocation of the invoice's revenue across its lines by standalone selling price.
function rvcAlloc(e, rows){
  const out = rows.map(r => { const l = e.lines[r.li]; return {...r, l, billed:l.c - l.d, sspC:parseAmt(r.ssp)}; });
  const total = out.reduce((t, r) => t + r.billed, 0), sum = out.reduce((t, r) => t + (r.sspC > 0 ? r.sspC : 0), 0);
  let left = total;
  out.forEach((r, k) => { r.alloc = k === out.length - 1 ? left : sum > 0 ? Math.round(total * Math.max(0, r.sspC) / sum) : r.billed; left -= r.alloc; });
  return {rows:out, total, sum};
}
function rvcProblem(e, rows){
  if (!e) return "That invoice isn’t in the books any more.";
  if (isLocked(e.date)) return lockErr(e.date);
  for (const r of rows){ const l = e.lines[r.li], name = (itemById(l.item) || {}).code || l.m || (acctById(l.a) || {}).name;
    if (!(parseAmt(r.ssp) > 0)) return `${name}: type its standalone selling price, what it sells for on its own.`;
    if (r.kind === "over"){ const n = parseInt(r.n, 10); if (!(n >= 1 && n <= 600)) return `${name}: type how many fiscal periods it’s delivered over.`; if (!r.start) return `${name}: choose when delivery starts.`; if (isLocked(r.start)) return `${name}: ${lockErr(r.start)}`; } }
  return "";
}
function rvcSave(){
  const S = rvcState(), f = S.form, e = f && books.entries.find(x => x.id === f.inv);
  const err = rvcProblem(e, f.rows); if (err){ S.msg = err; S.bad = true; render(); return; }
  const A = rvcAlloc(e, f.rows), def = amzBsAcct("rev"), pid = docParty(e), id = uid(), code = rvcNextCode(), lines = [], sched = [];
  for (const r of A.rows){
    const l = r.l, desc = (itemById(l.item) || {}).name || l.m || (acctById(l.a) || {}).name, base = {loc:l.loc, dept:l.dept, m:`${code} ${desc}`};
    if (r.kind === "point"){ const d = r.alloc - r.billed; if (d) lines.push({...base, a:l.a, d:d < 0 ? -d : 0, c:d > 0 ? d : 0}); }
    else {
      lines.push({...base, a:l.a, d:r.billed > 0 ? r.billed : 0, c:r.billed < 0 ? -r.billed : 0});
      lines.push({...base, a:def.id, c:r.alloc > 0 ? r.alloc : 0, d:r.alloc < 0 ? -r.alloc : 0});
      const s = {id:uid(), code:amzNextCode(), kind:"rev", name:`${code} ${desc}`, bs:def.id, pl:l.a, amt:r.alloc, start:r.start, n:parseInt(r.n, 10), loc:l.loc, dept:l.dept, ...(pid ? {p:pid} : {}), src:e.id, rc:id};
      amzList().push(s); sched.push(s); r.amz = s.id;
    }
  }
  let je = null;
  if (lines.length){
    const keep = {draft:ui.draft, flash:ui.flashId}, d = newDraft(); d.date = e.date; d.memo = `Revenue contract ${code}, invoice ${e.inv.no}`;
    d.lines = lines.filter(l => l.d || l.c).map(l => ({...blankLine(), a:l.a, loc:l.loc, dept:l.dept, m:l.m, d:l.d ? centsToInput(l.d) : "", c:l.c ? centsToInput(l.c) : ""}));
    ui.draft = d; ui.flashId = null; saveDraft(); je = books.entries.find(x => x.id === ui.flashId); ui.draft = keep.draft; ui.flashId = keep.flash;
    if (!je){ for (const s of sched) books.amz = amzList().filter(x => x !== s); S.msg = "The reclassification couldn’t be saved. Check the invoice’s accounts, locations and departments."; S.bad = true; render(); return; }
    je.rc = id;
  }
  revContracts().push({id, code, inv:e.id, date:e.date, je:je ? je.id : "", lines:A.rows.map(r => ({li:r.li, a:r.l.a, loc:r.l.loc, dept:r.l.dept, desc:(itemById(r.l.item) || {}).name || r.l.m || "", billed:r.billed, ssp:r.sspC, alloc:r.alloc, kind:r.kind, ...(r.kind === "over" ? {n:parseInt(r.n, 10), start:r.start, amz:r.amz} : {})}))});
  for (const r of A.rows){ const it = r.l.item && itemById(r.l.item), q = Math.abs(r.l.sq || r.l.qty || 1); if (it){ it.ssp = Math.round(r.sspC / q); it.rec606 = r.kind === "over" ? {kind:"over", n:parseInt(r.n, 10)} : {kind:"point"}; } }
  S.form = null; S.msg = `Saved ${code}: ${NF.format(A.total / 100)} allocated across ${plural(A.rows.length, "obligation", "obligations")}${sched.length ? `, ${plural(sched.length, "recognised over time", "recognised over time")} through Amortization & deferrals` : ""}.`; S.bad = false;
  persist(); render();
}
function rvcDelete(id){
  const c = revContracts().find(x => x.id === id), S = rvcState(); if (!c) return;
  const ids = c.lines.map(l => l.amz).filter(Boolean);
  if (books.entries.some(e => e.amz && e.lines.some(l => ids.includes(l.amz)))){ S.msg = `${c.code} has revenue recognised already. Delete those amortization entries first.`; S.bad = true; render(); return; }
  const je = books.entries.find(e => e.id === c.je); if (je && isLocked(je.date)){ S.msg = lockErr(je.date); S.bad = true; render(); return; }
  books.entries = books.entries.filter(e => e.id !== c.je); books.amz = amzList().filter(s => !ids.includes(s.id)); books.revContracts = revContracts().filter(x => x !== c);
  S.msg = `Deleted ${c.code}; the invoice’s revenue is back as billed.`; S.bad = false; persist(); render();
}
function rvcFormHtml(){
  const S = rvcState(), f = S.form, e = books.entries.find(x => x.id === f.inv); if (!e) return "";
  const A = rvcAlloc(e, f.rows), p = partyById(docParty(e));
  return `<section class="panel stack"><h2>Revenue contract for invoice ${esc(e.inv.no)} <span class="hint">${esc(p ? p.name : "")}, ${fmtDate(e.date)}</span></h2>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Obligation</th><th>Billed</th><th>Standalone selling price</th><th>Allocated</th><th class="l">Recognised</th><th>Periods</th><th>Starting</th></tr></thead><tbody>
      ${A.rows.map((r, k) => { const it = itemById(r.l.item); return `<tr><td class="l">${esc(it ? `${it.code} ${it.name}` : r.l.m || (acctById(r.l.a) || {}).name)}</td><td class="amt">${money(r.billed, false)}</td>
        <td><input inputmode="decimal" data-rvc-r="ssp" data-k="${k}" value="${esc(f.rows[k].ssp)}" style="width:8em;text-align:right" aria-label="Standalone selling price"></td><td class="amt"><strong>${money(r.alloc, false)}</strong></td>
        <td class="l"><select data-rvc-r="kind" data-k="${k}" aria-label="When it's recognised"><option value="point" ${r.kind === "point" ? "selected" : ""}>At the invoice date</option><option value="over" ${r.kind === "over" ? "selected" : ""}>Over time</option></select></td>
        <td>${r.kind === "over" ? `<input inputmode="numeric" data-rvc-r="n" data-k="${k}" value="${esc(f.rows[k].n)}" style="width:5em;text-align:right" aria-label="Fiscal periods">` : ""}</td>
        <td>${r.kind === "over" ? `<input type="date" data-rvc-r="start" data-k="${k}" value="${esc(f.rows[k].start)}" aria-label="Delivery starts">` : ""}</td></tr>`; }).join("")}
      <tr class="tot"><td class="l">Total</td><td class="amt">${money(A.total, false)}</td><td class="amt">${money(A.sum, false)}</td><td class="amt">${money(A.rows.reduce((t, r) => t + r.alloc, 0), false)}</td><td colspan="3"></td></tr>
    </tbody></table></div>
    <p class="hint" style="margin:0">The standalone selling price is what each item or service sells for on its own; the invoice’s revenue is shared out in proportion to it. Over time spreads a line’s share evenly over its fiscal periods, through Amortization &amp; deferrals.</p>
    <div class="form-foot"><button class="btn" data-act="rvc-cancel">Cancel</button><button class="btn primary" data-act="rvc-save">Save contract</button></div></section>`;
}
function renderRevContracts(){
  const S = rvcState(), cand = rvcCandidates().slice(-40).reverse(), list = revContracts().slice().reverse();
  const recog = c => { const ids = c.lines.map(l => l.amz).filter(Boolean); let done = 0; for (const e of books.entries) if (e.amz) for (const l of e.lines) if (ids.includes(l.amz) && l.a !== amzBsAcct("rev").id) done += l.c - l.d; return done + c.lines.filter(l => l.kind === "point").reduce((t, l) => t + l.alloc, 0); };
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.form ? rvcFormHtml() : ""}
    <section class="panel stack"><h2>Contracts</h2>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Contract</th><th>Date</th><th class="l">Invoice</th><th class="l">Obligations</th><th class="amt">Price</th><th class="amt">Recognised</th><th></th></tr></thead><tbody>
        ${list.map(c => { const e = books.entries.find(x => x.id === c.inv), tot = c.lines.reduce((t, l) => t + l.alloc, 0), rec = recog(c); return `<tr><td class="l"><strong>${esc(c.code)}</strong></td><td>${fmtDate(c.date, true)}</td><td class="l">${e ? `<button class="acct" data-act="doc-view" data-id="${e.id}">${esc(e.inv.no)}</button> <span class="hint">${esc((partyById(docParty(e)) || {}).name || "")}</span>` : stPill("Invoice deleted", "bad")}</td>
          <td class="l" style="white-space:normal">${c.lines.map(l => `${esc(l.desc || (acctById(l.a) || {}).name)} <span class="hint">${money(l.alloc, false)}${l.kind === "over" ? `, ${l.n} periods` : ""}</span>`).join("; ")}</td><td class="amt">${money(tot, false)}</td><td class="amt">${money(rec, false)} ${rec >= tot ? stPill("Done", "muted") : ""}</td>
          <td class="amt">${rowMenu("", [rmItem("rvc-del", c.id, "Delete", "", "danger")], `More actions for ${c.code}`)}</td></tr>`; }).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No contracts yet. Pick an invoice below that sells more than one thing.</p>`}</section>
    <section class="panel stack"><h2>Invoices to set up</h2>
      <p class="hint" style="margin:0">Invoices with two or more revenue lines, not in a closed period. Set one up when its lines are priced differently from what they’d sell for on their own, or when part of it is delivered over time.</p>
      ${cand.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Invoice</th><th>Date</th><th class="l">Customer</th><th class="amt">Revenue</th><th></th></tr></thead><tbody>${cand.map(e => `<tr><td class="l">${esc(e.inv.no)}</td><td>${fmtDate(e.date, true)}</td><td class="l">${esc((partyById(docParty(e)) || {}).name || "")}</td><td class="amt">${money(e.lines.filter(rvcIsRev).reduce((t, l) => t + l.c - l.d, 0), false)}</td><td class="amt"><button class="btn mini-btn" data-act="rvc-new" data-id="${e.id}">Set up</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No invoices with more than one revenue line.</p>`}</section></div>`;
}
VIEWS["rev-contracts"] = "Revenue contracts";
REPORT_DESC["rev-contracts"] = "ASC 606: an invoice's price shared across what it delivers by standalone selling price, recognised at once or over time.";
X.view["rev-contracts"] = renderRevContracts;
X.forms.push(() => { const S = ui.x && ui.x.rvc; return S && S.form ? [["revenue contract", S.form]] : []; });
X.act["rvc-new"] = b => { const S = rvcState(), e = books.entries.find(x => x.id === b.dataset.id); if (!e) return; S.form = {inv:e.id, rows:rvcDefaults(e)}; S.msg = ""; render(); scrollTo(0, 0); };
X.act["rvc-cancel"] = () => { const S = rvcState(); S.form = null; S.msg = ""; render(); };
X.act["rvc-save"] = () => rvcSave();
X.act["rvc-del"] = b => { if (armed(b)) rvcDelete(b.dataset.id); };
X.input.push(t => { const S = rvcState(); if (t.dataset.rvcR && S.form && t.tagName === "INPUT" && t.type !== "date"){ S.form.rows[+t.dataset.k][t.dataset.rvcR] = t.value; return true; } return false; });
X.change.push(t => { const S = rvcState(); if (t.dataset.rvcR && S.form){ S.form.rows[+t.dataset.k][t.dataset.rvcR] = t.value; render(); return true; } return false; });
