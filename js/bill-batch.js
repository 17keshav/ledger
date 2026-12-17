"use strict";
/* ---------- Paying several bills at once, and remittance advice ----------
   Payables, Pay several bills: every open bill across vendors, filtered to those due by a date. Ticked bills are paid from one
   bank account on one date, posting one payment per vendor (pay = {kind:"ap", no, batch}) laid out like Pay bills: a credit
   to the bank and debits to payables for each bill, split over the bill's own payables lines. The bank line takes the
   location and department of the vendor's first bill paid. Each payment can be downloaded as a remittance advice PDF.
   ui.bp: {date, bank, due ("" = all), picks:{"pid|no": amount as typed}, msg, done:{text, ids}}. */
function bpState(){
  if (!ui.bp){ const b = bankAccounts()[0]; ui.bp = {date:TODAY, bank:b ? b.id : "", due:addDays(TODAY, 7), picks:{}, msg:"", done:null}; }
  return ui.bp;
}
// Open bills, by due date then vendor: [{p, o, key}].
function bpBills(){
  const out = [];
  for (const p of partiesOf("vendor")) for (const o of openInvoices("ap", p.id)) out.push({p, o, key:`${p.id}|${o.no}`});
  return out.sort((a, b) => a.o.due.localeCompare(b.o.due) || nameCmp(a.p.name, b.p.name) || nameCmp(a.o.no, b.o.no));
}
function bpTotals(P, bills){
  let total = 0, bad = ""; const by = new Map();
  for (const x of bills){
    const v = P.picks[x.key]; if (v === undefined || !String(v).trim()) continue;
    const amt = parseAmt(v);
    if (isNaN(amt) || amt < 0){ bad = `The amount for ${x.o.no} isn’t a number.`; continue; }
    if (amt > x.o.open){ bad = `${x.o.no} from ${x.p.name} has only ${NF.format(x.o.open / 100)} open.`; continue; }
    if (!amt) continue;
    total += amt; if (!by.has(x.p.id)) by.set(x.p.id, []); by.get(x.p.id).push({...x, amt});
  }
  return {total, by, bad};
}
function bpProblem(P, t){
  if (t.bad) return t.bad;
  if (!t.by.size) return "Tick the bills to pay.";
  if (!acctById(P.bank)) return "Choose the bank account to pay from.";
  if (!P.date) return "Pick the payment date.";
  if (isLocked(P.date)) return lockErr(P.date);
  return "";
}
function renderBatchPay(){
  const P = bpState(), all = bpBills(), bills = all.filter(x => !P.due || x.o.due <= P.due || P.picks[x.key] !== undefined);
  const t = bpTotals(P, all), why = bpProblem(P, t);
  let lastP = "";
  const rows = bills.map(x => {
    const v = P.picks[x.key], on = v !== undefined, late = daysBetween(x.o.due, P.date || TODAY), first = x.p.id !== lastP; lastP = x.p.id;
    return `<tr class="${on ? "on" : ""}"><td><input type="checkbox" data-bp-pick="${esc(x.key)}" ${on ? "checked" : ""} aria-label="Pay ${esc(x.o.no)} from ${esc(x.p.name)}"></td>
      <td class="l">${esc(x.p.name)}</td><td class="l">${esc(x.o.no)}</td><td>${fmtDate(x.o.date, true)}</td><td>${fmtDate(x.o.due, true)}</td>
      <td>${late > 0 ? stPill(`${late} ${late === 1 ? "day" : "days"} overdue`, "bad") : late >= -7 ? stPill(late === 0 ? "Due today" : `Due in ${-late} ${late === -1 ? "day" : "days"}`, "warn") : ""}</td>
      <td class="amt">${money(x.o.open)}</td>
      <td class="amt"><input class="amt" inputmode="decimal" data-bp-amt="${esc(x.key)}" value="${esc(v ?? "")}" placeholder="0.00" aria-label="Amount to pay on ${esc(x.o.no)}"></td></tr>`;
  }).join("");
  const done = P.done;
  return `<div class="cash-wrap stack">
    ${done ? `<section class="panel stack"><p class="msg ok" style="margin:0">${esc(done.text)}</p>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Payment</th><th class="l">Vendor</th><th class="l">Bills</th><th class="amt">Amount</th><th>Entry</th>${downloads ? "<th></th>" : ""}</tr></thead><tbody>
      ${done.ids.map(id => books.entries.find(e => e.id === id)).filter(Boolean).map(e => { const r = remitData(e); return `<tr><td class="l">${esc(e.pay.no)}</td><td class="l">${esc(r.p ? r.p.name : "")}</td><td class="l">${esc(r.bills.map(b => b.no).join(", "))}</td><td class="amt">${money(r.total)}</td><td><button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button></td>${downloads ? `<td><button class="btn mini-btn" data-act="remit-pdf" data-id="${e.id}">Remittance</button></td>` : ""}</tr>`; }).join("")}
      </tbody></table></div>
      ${downloads && done.ids.length > 1 ? `<div class="row"><button class="btn" data-act="remit-pdf" data-ids="${esc(done.ids.join(","))}">Download all remittances (one PDF)</button></div>` : ""}</section>` : ""}
    <section class="panel stack">
      <p class="hint" style="margin:0">Tick the bills to pay and change any amount to pay part of a bill. Each vendor gets one payment covering their bills, so their balances and aging update, and you can download a remittance advice to send with it.</p>
      <div class="fields hdr">
        <label><span class="lbl">Pay from${REQ}</span><select data-bp="bank"><option value="">Choose bank account</option>${bankAccounts().map(a => `<option value="${a.id}" ${a.id === P.bank ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
        <label><span class="lbl">Payment date${REQ}</span>${dateBox(`data-bp="date"`, P.date)}</label>
        <label>Show bills due by${dateBox(`data-bp="due"`, P.due)}</label>
        <div class="row" style="align-self:end"><button class="btn" data-act="bp-due" data-v="">Show all bills</button></div>
      </div>
      <div class="ent-head"><h2>Open bills <span class="hint">(${bills.length}${bills.length < all.length ? ` of ${all.length}` : ""})</span></h2>
        <div class="row"><button class="btn" data-act="bp-all" ${bills.length ? "" : "disabled"}>Tick all shown</button><button class="btn" data-act="bp-none" ${Object.keys(P.picks).length ? "" : "disabled"}>Clear</button></div></div>
      ${bills.length ? `<div class="st-wrap"><table class="aging rec-table"><thead><tr><th></th><th class="l">Vendor</th><th class="l">Bill no.</th><th>Date</th><th>Due</th><th>Status</th><th class="amt">Open</th><th class="amt">Pay</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<p class="hint" style="margin:0">${all.length ? "No bills are due by that date. Show all bills to pay one early." : "There are no open bills."}</p>`}
      <div class="form-foot"><span class="msg ${why ? "bad" : "ok"}">${esc(why || `Ready: ${plural([...t.by.values()].reduce((n, l) => n + l.length, 0), "bill", "bills")} to ${plural(t.by.size, "vendor", "vendors")}.`)}</span>
        ${P.msg ? `<span class="msg bad">${esc(P.msg)}</span>` : ""}
        <button class="btn primary" data-act="bp-save" ${why ? "disabled" : ""}>Pay ${t.total ? NF.format(t.total / 100) : "bills"}</button></div>
    </section>
  </div>`;
}
function bpSave(){
  const P = bpState(), t = bpTotals(P, bpBills()); if (bpProblem(P, t)) return;
  const batch = "b" + uid(), ids = [], made = []; let skipped = "";
  const ctrlDefault = sortedAccounts().find(a => a.sub === "ap" && !a.header); if (!ctrlDefault) return;
  for (const [pid, list] of t.by){
    const p = partyById(pid), total = list.reduce((s, x) => s + x.amt, 0);
    const first = docCtrlLines("ap", list[0].o.no, pid)[0] || {}, loc = first.loc || bkDefaultDims().loc, dept = first.dept || bkDefaultDims().dept;
    const lines = [{a:P.bank, d:0, c:total, p:pid, loc, dept}];
    for (const x of list){
      const cl = docCtrlLines("ap", x.o.no, pid).filter(l => l.c - l.d > 0), base = cl.reduce((s, l) => s + l.c - l.d, 0);
      if (!cl.length || !base){ lines.push({a:ctrlDefault.id, d:x.amt, c:0, p:pid, inv:x.o.no, loc, dept}); continue; }
      let left = x.amt;
      cl.forEach((l, i) => { const v = i === cl.length - 1 ? left : Math.round(x.amt * (l.c - l.d) / base); left -= v; if (v) lines.push({a:l.a, d:v, c:0, p:pid, inv:x.o.no, loc:l.loc, dept:l.dept}); });
    }
    const pairs = icPairs(lines);
    if (pairs.length){
      const rec = icAcct("rec"), pay = icAcct("pay");
      if (!rec || !pay){ skipped = `${p.name} wasn’t paid: the bills are in other locations and there are no intercompany accounts.`; continue; }
      lines.push(...icLines(pairs, rec.id, pay.id));
    }
    for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
    const e = {id:uid(), no:nextJeNo(), date:P.date, memo:`Payment to ${p.name}`, pay:{kind:"ap", no:nextPayNo("ap"), batch}, lines};
    books.entries.push(e); ids.push(e.id); made.push(total);
  }
  sortEntries(books.entries);
  const sum = made.reduce((s, v) => s + v, 0);
  ui.bp = {...P, picks:{}, msg:skipped, done:ids.length ? {text:`Recorded ${plural(ids.length, "payment", "payments")} totaling ${NF.format(sum / 100)} from ${acctLabel(acctById(P.bank))} on ${fmtDate(P.date)}.`, ids} : null};
  persist(); render();
}
function bpInput(t){
  const P = bpState();
  if (t.dataset.bpPick){ const k = t.dataset.bpPick, x = bpBills().find(b => b.key === k); if (t.checked && x) P.picks[k] = centsToInput(x.o.open); else delete P.picks[k]; P.done = null; render(); return true; }
  if (t.dataset.bpAmt){ const k = t.dataset.bpAmt; if (String(t.value).trim()) P.picks[k] = t.value; else delete P.picks[k]; return "soft"; }
  const k = t.dataset.bp; if (!k) return false;
  P[k] = t.value; P.done = null; render(); return true;
}
// What a payment paid: the vendor, the bills (with their dates and amounts) and anything left on account.
function remitData(e){
  const cl = e.lines.filter(l => subOf(l.a) === "ap"), pid = (cl.find(l => l.p) || e.lines.find(l => l.p) || {}).p, p = partyById(pid);
  const by = new Map(); let onAcct = 0;
  for (const l of cl){ const v = l.d - l.c; if (l.inv) by.set(keyOf(l.inv), {no:l.inv, amt:((by.get(keyOf(l.inv)) || {}).amt || 0) + v}); else onAcct += v; }
  const bills = [...by.values()].map(b => { const be = books.entries.find(x => sameDoc(x, "ap", b.no, pid || "")); return {...b, date:be ? be.date : "", amt0:be ? be.lines.filter(l => subOf(l.a) === "ap").reduce((s, l) => s + l.c - l.d, 0) : 0}; });
  const bank = e.lines.find(l => !subOf(l.a) && l.c > 0 && !(acctById(l.a) || {}).ic);
  return {p, bills, onAcct, total:bills.reduce((s, b) => s + b.amt, 0) + onAcct, bank:bank ? acctById(bank.a) : null};
}
async function remitPdf(ids){
  const list = ids.map(id => books.entries.find(e => e.id === id)).filter(e => e && e.pay && e.pay.kind === "ap");
  if (!list.length) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return; }
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, H = 792, M = 54, ink = [19,46,39], muted = [90,113,106], acc = [28,106,77], rule = [188,210,224];
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o);
  list.forEach((e, n) => {
    if (n) doc.addPage();
    const r = remitData(e);
    let y = 66;
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(16); T(books.company, M, y);
    doc.setFontSize(20); doc.setTextColor(...acc); T("REMITTANCE ADVICE", W - M, y + 2, {align:"right"});
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
    y = 104;
    for (const [k, v] of [["Payment no.", e.pay.no], ["Payment date", fmtDate(e.date)], ["Paid from", r.bank ? r.bank.name : ""], ...(e.pay.ref ? [["Reference", e.pay.ref]] : [])]){ doc.setTextColor(...muted); T(k, W - M - 190, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
    doc.setTextColor(...muted); T("Paid to", M, 104);
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(r.p ? r.p.name : "", M, 121);
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5); let cy = 137; for (const ln of partyContact(r.p)){ const ls = doc.splitTextToSize(pdfText(ln), 260); doc.text(ls, M, cy); cy += 13 * ls.length; }
    y = Math.max(y, cy) + 26;
    const c = [M, M + 150, W - M - 170, W - M];
    const head = () => { doc.setFont("helvetica","bold"); doc.setFontSize(9); doc.setTextColor(...ink); T("Bill no.", c[0], y); T("Bill date", c[1], y); T("Bill amount", c[2], y, {align:"right"}); T("Amount paid", c[3], y, {align:"right"}); doc.setDrawColor(...ink); doc.setLineWidth(0.8); doc.line(M - 6, y + 6, W - M + 6, y + 6); y += 22; doc.setFont("helvetica","normal"); };
    head();
    for (const b of r.bills){
      if (y > H - 110){ doc.addPage(); y = 66; head(); }
      doc.setFontSize(9.5); doc.setTextColor(...ink); T(b.no, c[0], y); doc.setTextColor(...muted); T(b.date ? fmtDate(b.date) : "", c[1], y); doc.setTextColor(...ink);
      T(b.amt0 ? NF.format(b.amt0 / 100) : "", c[2], y, {align:"right"}); T(NF.format(b.amt / 100), c[3], y, {align:"right"});
      y += 18; doc.setDrawColor(...rule); doc.setLineWidth(0.4); doc.line(M - 6, y - 12, W - M + 6, y - 12);
    }
    if (r.onAcct){ doc.setTextColor(...muted); T("Paid on account, not applied to a bill", c[0], y); doc.setTextColor(...ink); T(NF.format(r.onAcct / 100), c[3], y, {align:"right"}); y += 18; }
    y += 6; doc.setFillColor(232, 240, 234); doc.rect(M - 6, y - 14, W - 2*M + 12, 26, "F");
    doc.setFont("helvetica","bold"); doc.setFontSize(11); T("Total paid", c[2], y + 3, {align:"right"}); doc.setTextColor(...acc); T(NF.format(r.total / 100), c[3], y + 3, {align:"right"});
    doc.setFont("helvetica","normal"); doc.setFontSize(8); doc.setTextColor(...muted); T(`${books.company}. Remittance advice for payment ${e.pay.no}.`, M, H - 40);
  });
  const one = list.length === 1 ? remitData(list[0]) : null;
  const name = one ? `remittance-${(one.p ? one.p.name : "vendor").replace(/[^\w.-]+/g, "-").toLowerCase()}-${list[0].pay.no}.pdf` : `remittances-${list[0].date}.pdf`;
  const res = await saveFile(name, doc.output("blob"));
  if (res === "ok") setStatus(`Saved ${name}`); else if (res === "declined") setStatus("Download cancelled");
}
