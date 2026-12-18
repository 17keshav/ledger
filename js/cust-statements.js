"use strict";
/* ---------- Customer statements (Receivables, Statements) ---------- */
// For one customer and a period: the balance brought forward, every invoice, payment and credit in the period with a running
// balance, the invoices still open at the end, and how overdue they are. Figures come from the same receivables lines and
// open-item aging as the Receivables page, so a statement's balance due equals the customer's balance there.
const reEsc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const STMT_NOTE = "Thank you for your business. Please contact us with any questions about this statement.";
function stmtState(){
  if (!ui.stmt){ const m = monthAt(TODAY).m; ui.stmt = {from:m.start, to:TODAY, show:"active", view:""}; }
  return ui.stmt;
}
function stmtData(pid, from, to){
  const p = partyById(pid), txns = subTxns("ar", to)[pid] || [], byId = new Map(books.entries.map(e => [e.id, e]));
  let fwd = 0; const rows = [];
  // An invoice split across locations has one receivables line per location: show it as one row.
  for (const t of txns){
    if (t.date < from){ fwd += t.amt; continue; }
    const last = rows[rows.length - 1];
    if (last && last.id === t.id && last.inv === t.inv && (last.amt > 0) === (t.amt > 0)){ last.amt += t.amt; continue; }
    rows.push({...t});
  }
  let bal = fwd, charged = 0, paid = 0;
  const lines = rows.filter(t => t.amt).map(t => {
    const e = byId.get(t.id);
    const what = t.isDoc ? `Invoice ${t.inv}` : t.pay ? `Payment ${t.pay}${t.inv ? `, for ${t.inv}` : ""}` : e && e.cn ? `Credit note ${e.cn.no}${t.inv ? `, for ${t.inv}` : ""}` : t.amt > 0 ? "Charge" : "Credit";
    bal += t.amt; if (t.amt > 0) charged += t.amt; else paid -= t.amt;
    // Descriptions often repeat the customer’s name, which a statement to that customer doesn’t need.
    const memo = String(t.memo || "").replace(new RegExp(`^Payment from ${reEsc(p ? p.name : "")}$|,\\s*${reEsc(p ? p.name : "")}$`, "i"), "").trim();
    return {date:t.date, what, memo, charge: t.amt > 0 ? t.amt : 0, paid: t.amt < 0 ? -t.amt : 0, bal};
  });
  const ag = ageItems(txns, p ? p.terms : 30, to);
  return {p, from, to, fwd, lines, charged, paid, close:bal, ag, overdue: ag.buckets.slice(1).reduce((x, y) => x + y, 0)};
}
// Customers to list: those with a balance or activity in the period, or only those with a balance.
function stmtCustomers(S){
  return partiesOf("customer").map(p => stmtData(p.id, S.from, S.to)).filter(d => S.show === "all" ? true : S.show === "due" ? d.close > 0 : (d.fwd || d.lines.length || d.close));
}
const stmtTerms = p => termsOk(p) ? `Net ${p.terms} days` : "Due on receipt";
function stmtHtml(d){
  const rows = d.lines.map(l => `<tr><td>${fmtDate(l.date, true)}</td><td>${esc(l.what)}${l.memo ? `<span class="hint"> · ${esc(l.memo)}</span>` : ""}</td><td class="amt">${l.charge ? NF.format(l.charge/100) : ""}</td><td class="amt">${l.paid ? NF.format(l.paid/100) : ""}</td><td class="amt">${money(l.bal, false)}</td></tr>`).join("");
  const open = d.ag.open.map(o => `<tr><td>${esc(o.no || "–")}</td><td>${fmtDate(o.date, true)}</td><td>${fmtDate(o.due, true)}</td><td class="amt">${NF.format(o.amt/100)}</td><td class="amt">${NF.format(o.open/100)}</td><td class="amt">${o.late > 0 ? o.late : ""}</td></tr>`).join("");
  return `<article class="sheet stmt"><header class="st-head"><div class="co">${esc(books.company)}</div><h2>Statement</h2>
      <div class="per"><strong>${esc(d.p.name)}</strong>${partyContact(d.p).map(l => `<br>${esc(l)}`).join("")}<br>${fmtDate(d.from)} to ${fmtDate(d.to)} · ${esc(stmtTerms(d.p))}</div></header>
    <div class="stmt-sum"><div><span>Balance forward</span><b>${money(d.fwd, false)}</b></div><div><span>Invoiced</span><b>${NF.format(d.charged/100)}</b></div><div><span>Payments and credits</span><b>${NF.format(d.paid/100)}</b></div><div class="due"><span>Balance due</span><b>${money(d.close, false)}</b></div></div>
    <h3>Activity</h3>
    <div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th>Description</th><th class="amt">Invoiced</th><th class="amt">Paid</th><th class="amt">Balance</th></tr></thead><tbody>
      <tr><td>${fmtDate(d.from, true)}</td><td>Balance forward</td><td></td><td></td><td class="amt">${money(d.fwd, false)}</td></tr>${rows}
      ${rows ? "" : `<tr><td colspan="5" class="hint">No activity in this period.</td></tr>`}</tbody></table></div>
    <h3>Open invoices on ${fmtDate(d.to)}</h3>
    ${open ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th class="amt">Amount</th><th class="amt">Open</th><th class="amt">Days overdue</th></tr></thead><tbody>${open}</tbody></table></div>` : `<p class="hint">No open invoices.</p>`}
    <div class="st-wrap"><table class="ledger stmt-age"><thead><tr>${BUCKETS.map(b => `<th class="amt">${b}</th>`).join("")}<th class="amt">Total due</th></tr></thead><tbody><tr>${d.ag.buckets.map(v => `<td class="amt">${money(v, false)}</td>`).join("")}<td class="amt"><b>${money(d.ag.balance, false)}</b></td></tr></tbody></table></div>
    ${d.ag.credit ? `<p class="hint">Includes ${NF.format(d.ag.credit/100)} of payments or credits not yet applied to an invoice.</p>` : ""}
    <p class="stmt-note">${esc(books.stmtNote ?? STMT_NOTE)}</p></article>`;
}
function renderStatements(){
  const S = stmtState(), list = stmtCustomers(S), bad = S.from > S.to;
  const opt = (v, l) => `<option value="${v}" ${S.show === v ? "selected" : ""}>${l}</option>`;
  const rows = list.map(d => `<tr class="${S.view === d.p.id ? "now" : ""}"><td><button class="acct" data-act="stmt-view" data-id="${d.p.id}">${esc(d.p.name)}</button></td><td class="amt">${money(d.fwd, false)}</td><td class="amt">${NF.format(d.charged/100)}</td><td class="amt">${NF.format(d.paid/100)}</td><td class="amt"><b>${money(d.close, false)}</b></td><td class="amt">${d.overdue ? NF.format(d.overdue/100) : "–"}</td>
    <td class="amt" style="white-space:nowrap"><button class="btn mini-btn" data-act="stmt-view" data-id="${d.p.id}">${S.view === d.p.id ? "Hide" : "View"}</button>${downloads ? ` <button class="btn mini-btn" data-act="stmt-pdf" data-id="${d.p.id}">PDF</button>` : ""}</td></tr>`).join("");
  const shown = S.view && list.find(d => d.p.id === S.view);
  return `<section class="panel stack">
    <h2>Customer statements</h2>
    <p class="hint" style="margin:0">A statement shows a customer what they owed at the start of the period, each invoice, payment and credit in it, and what they owe now, with the invoices still open and how overdue they are. Send one with a payment reminder.</p>
    <div class="row" style="align-items:end;flex-wrap:wrap">
      <label>From${dateBox(`data-stmt="from"`, S.from)}</label><label>To${dateBox(`data-stmt="to"`, S.to)}</label>
      <label>Customers<select data-stmt="show">${opt("active", "With a balance or activity")}${opt("due", "With a balance due")}${opt("all", "All customers")}</select></label>
      ${downloads && list.length && !bad ? `<button class="btn primary" data-act="stmt-pdf-all">Download all (${list.length}) as one PDF</button>` : ""}
    </div>
    ${bad ? `<p class="msg bad" style="margin:0">The start date is after the end date. Pick an earlier start date.</p>` : list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th>Customer</th><th class="amt">Balance forward</th><th class="amt">Invoiced</th><th class="amt">Payments and credits</th><th class="amt">Balance due</th><th class="amt">Overdue</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="hint">No customers match. Choose All customers, or a longer period.</p>`}
    <label>Message at the end of every statement<textarea data-stmt="note" rows="2">${esc(books.stmtNote ?? STMT_NOTE)}</textarea></label>
  </section>
  ${shown && !bad ? stmtHtml(shown) : ""}`;
}

async function stmtPdf(pids){
  const S = stmtState(); if (S.from > S.to) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  const r = await stmtPdfBuild(pids, S.from, S.to); if (!r) return;
  const res = await saveFile(r.name, r.blob);
  if (res === "ok") setStatus(`Saved ${r.name}`); else if (res === "declined") setStatus("Download cancelled");
}
// Builds one PDF with a statement per customer: {name, blob}, or null when there's nothing to show or jsPDF won't load.
async function stmtPdfBuild(pids, from, to){
  const list = pids.map(id => stmtData(id, from, to)).filter(d => d.p);
  if (!list.length) return null;
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = (await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF)); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return null; }
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, H = 792, M = 54, ink = [19,46,39], muted = [90,113,106], acc = brandAcc(), rule = [188,210,224];
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o), $m = v => (v < 0 ? `(${NF.format(-v/100)})` : NF.format(v/100));
  const starts = [];
  list.forEach((d, n) => {
    if (n) doc.addPage();
    starts.push(doc.getNumberOfPages());
    let y = 66;
    const ensure = (h, again) => { if (y + h > H - 70){ doc.addPage(); y = 66; if (again) again(); } };
    doc.setTextColor(...ink); pdfBrandHead(doc, M, y);
    doc.setFontSize(24); doc.setTextColor(...acc); T("STATEMENT", W - M, y + 2, {align:"right"});
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
    y = 104;
    for (const [k, v] of [["Statement date", fmtDate(d.to)], ["Period", `${fmtDate(d.from)} to ${fmtDate(d.to)}`], ["Terms", stmtTerms(d.p)]]){ doc.setTextColor(...muted); T(k, W - M - 190, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
    doc.setTextColor(...muted); T("Statement for", M, 104);
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(d.p.name, M, 121);
    doc.setFont("helvetica","normal"); doc.setFontSize(9.5); let cy = 137; for (const ln of partyContact(d.p)){ const ls = doc.splitTextToSize(pdfText(ln), 260); doc.text(ls, M, cy); cy += 13 * ls.length; }
    // Summary band
    y = Math.max(166, cy + 22); doc.setFillColor(...brandTint()); doc.rect(M - 6, y - 16, W - 2*M + 12, 40, "F");
    const sw = (W - 2*M) / 4;
    [["Balance forward", $m(d.fwd)], ["Invoiced", $m(d.charged)], ["Payments and credits", $m(d.paid)], ["Balance due", $m(d.close)]].forEach(([k, v], i) => {
      const x = M + sw * (i + 1) - 6; doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(...muted); T(k, x, y - 2, {align:"right"});
      doc.setFont("helvetica","bold"); doc.setFontSize(i === 3 ? 12 : 10.5); doc.setTextColor(...(i === 3 ? acc : ink)); T(v, x, y + 14, {align:"right"});
    });
    y += 50;
    // Activity
    const ac = [M, M + 70, W - M - 170, W - M - 85, W - M];
    const aHead = () => { doc.setFont("helvetica","bold"); doc.setFontSize(9); doc.setTextColor(...ink); T("Date", ac[0], y); T("Description", ac[1], y); T("Invoiced", ac[2], y, {align:"right"}); T("Paid", ac[3], y, {align:"right"}); T("Balance", ac[4], y, {align:"right"}); doc.setDrawColor(...ink); doc.setLineWidth(0.6); doc.line(M - 6, y + 5, W - M + 6, y + 5); y += 19; doc.setFont("helvetica","normal"); };
    doc.setFont("helvetica","bold"); doc.setFontSize(11); doc.setTextColor(...ink); T("Activity", M, y); y += 20; aHead();
    const aRow = (date, what, memo, ch, pd, bal) => {
      const desc = doc.splitTextToSize(pdfText(what + (memo ? ` · ${memo}` : "")), ac[2] - ac[1] - 70), h = desc.length * 12;
      ensure(h + 6, aHead);
      doc.setFontSize(9); doc.setTextColor(...muted); T(date, ac[0], y); doc.setTextColor(...ink); doc.text(desc, ac[1], y);
      if (ch) T(NF.format(ch/100), ac[2], y, {align:"right"}); if (pd) T(NF.format(pd/100), ac[3], y, {align:"right"}); T($m(bal), ac[4], y, {align:"right"});
      y += h + 4; doc.setDrawColor(...rule); doc.setLineWidth(0.4); doc.line(M - 6, y - 10, W - M + 6, y - 10);
    };
    aRow(fmtDate(d.from), "Balance forward", "", 0, 0, d.fwd);
    for (const l of d.lines) aRow(fmtDate(l.date), l.what, l.memo, l.charge, l.paid, l.bal);
    if (!d.lines.length){ doc.setTextColor(...muted); T("No activity in this period.", ac[1], y); y += 16; }
    // Open invoices
    y += 14; ensure(60);
    doc.setFont("helvetica","bold"); doc.setFontSize(11); doc.setTextColor(...ink); T(`Open invoices on ${fmtDate(d.to)}`, M, y); y += 20;
    const oc = [M, M + 110, M + 200, W - M - 170, W - M - 85, W - M];
    const oHead = () => { doc.setFont("helvetica","bold"); doc.setFontSize(9); doc.setTextColor(...ink); T("Invoice", oc[0], y); T("Date", oc[1], y); T("Due", oc[2], y); T("Amount", oc[3], y, {align:"right"}); T("Open", oc[4], y, {align:"right"}); T("Days overdue", oc[5], y, {align:"right"}); doc.setDrawColor(...ink); doc.setLineWidth(0.6); doc.line(M - 6, y + 5, W - M + 6, y + 5); y += 19; doc.setFont("helvetica","normal"); };
    if (d.ag.open.length){
      oHead();
      for (const o of d.ag.open){
        ensure(18, oHead); doc.setFontSize(9); doc.setTextColor(...ink);
        T(o.no || "–", oc[0], y); doc.setTextColor(...muted); T(fmtDate(o.date), oc[1], y); T(fmtDate(o.due), oc[2], y); doc.setTextColor(...ink);
        T(NF.format(o.amt/100), oc[3], y, {align:"right"}); T(NF.format(o.open/100), oc[4], y, {align:"right"}); T(o.late > 0 ? String(o.late) : "", oc[5], y, {align:"right"});
        y += 16; doc.setDrawColor(...rule); doc.setLineWidth(0.4); doc.line(M - 6, y - 10, W - M + 6, y - 10);
      }
    } else { doc.setFont("helvetica","normal"); doc.setFontSize(9); doc.setTextColor(...muted); T("No open invoices.", M, y); y += 16; }
    // Aging
    y += 12; ensure(56);
    const bw = (W - 2*M) / 6;
    doc.setFillColor(...brandTint()); doc.rect(M - 6, y - 12, W - 2*M + 12, 38, "F");
    [...BUCKETS, "Total due"].forEach((k, i) => {
      const x = M + bw * (i + 1) - 6, v = i < 5 ? d.ag.buckets[i] : d.ag.balance;
      doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(...muted); T(k, x, y, {align:"right"});
      doc.setFont("helvetica", i === 5 ? "bold" : "normal"); doc.setFontSize(10); doc.setTextColor(...ink); T($m(v), x, y + 16, {align:"right"});
    });
    y += 44;
    doc.setFont("helvetica","normal"); doc.setFontSize(9); doc.setTextColor(...muted);
    if (d.ag.credit){ ensure(14); T(`Includes ${NF.format(d.ag.credit/100)} of payments or credits not yet applied to an invoice.`, M, y); y += 16; }
    const note = String(books.stmtNote ?? STMT_NOTE).trim();
    if (note){ const ls = doc.splitTextToSize(pdfText(note), W - 2*M); ensure(ls.length * 12 + 6); doc.setTextColor(...ink); doc.text(ls, M, y + 4); }
  });
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++){ const s = starts.filter(x => x <= i).pop(), e = (starts.find(x => x > i) || pages + 1) - 1; doc.setPage(i); doc.setFont("helvetica","normal"); doc.setFontSize(8); doc.setTextColor(...muted); T(`${books.company}. Statement generated ${fmtDate(TODAY)}.`, M, H - 40); T(`Page ${i - s + 1} of ${e - s + 1}`, W - M, H - 40, {align:"right"}); }
  const name = list.length === 1 ? `statement-${list[0].p.name.replace(/[^\w.-]+/g, "-").toLowerCase()}-${to}.pdf` : `statements-${to}.pdf`;
  return {name, blob:doc.output("blob")};
}
