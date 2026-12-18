"use strict";
/* ---------- Exports: CSV, Excel and PDF ---------- */
// Outside Claude there's no downloads capability, so files are saved the ordinary way: a temporary link to the file, clicked.
const browserDownloads = {
  async save({filename, data}){
    const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.hidden = true;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
};
// Returns "ok", "declined" (the person cancelled) or "failed", so callers only say Saved when it was.
async function saveFile(filename, blob){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return "failed"; }
  try { await downloads.save({filename, data:blob}); return "ok"; }
  catch(e){
    if (e && e.code === "declined") return "declined";
    setStatus("Couldn’t save the file. Check that this site is allowed to download files, then try again.", true); return "failed";
  }
}
const csvCell = v => { const s = v == null ? "" : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csvBlob = rows => new Blob(["\uFEFF" + rows.map(r => r.map(csvCell).join(",")).join("\r\n")], {type:"text/csv"});
const dec = c => (c/100).toFixed(2);
function glCsv(){
  const g = glState(), d = glData(g), q = g.q.trim().toLowerCase();
  const out = [["Account code","Account name","Category","Date","Fiscal year","Fiscal period","Fiscal week","Entry no.","Type","Invoice or bill no.","Description","Name","Location code","Location","Department code","Department","Debit","Credit","Balance"]];
  for (const a of d.accts){
    const list = d.rows[a.id] || [], op = d.open[a.id] || 0;
    if (!list.length && !op) continue;
    out.push([a.code, a.name, CATS[a.cat].label, g.from, "", "", "", "", "Opening balance", "", "", "", "", "", "", "", "", "", dec(nat(a, op))]);
    let bal = op;
    for (const {e, l} of list){
      bal += l.d - l.c;
      if (!glMatch(q, e, l)) continue;
      const fi = fiscalInfo(e.date), p = partyById(l.p), lo = locById(l.loc), de = deptById(l.dept);
      out.push([a.code, a.name, CATS[a.cat].label, e.date, fi.fy.label, fi.period, fi.week, e.no,
        e.inv ? (e.inv.kind === "ar" ? "Customer invoice" : "Vendor bill") : e.pay ? (e.pay.kind === "ar" ? `Customer receipt ${e.pay.no}` : `Vendor payment ${e.pay.no}`) : "Journal entry", e.inv ? e.inv.no : (l.inv || ""),
        l.m || e.memo, p ? p.name : l.icl && locById(l.icl) ? `Intercompany, ${dimLabel(locById(l.icl))}` : "", lo ? lo.code : "", lo ? lo.name : "", de ? de.code : "", de ? de.name : "", l.d ? dec(l.d) : "", l.c ? dec(l.c) : "", dec(nat(a, bal))]);
    }
  }
  saveFile(`general-ledger-${g.from}-to-${g.to}.csv`, csvBlob(out));
}
function coaCsv(){
  const bal = balancesAt(TODAY);
  const out = [["Code","Name","Type","Category","Header account","Header code","Header name","Subledger","EBITDA add-back",`Balance at ${TODAY}`]];
  for (const {a} of acctTreeOrder()){
    const h = a.parent && acctById(a.parent);
    out.push([a.code, a.name, TYPES.find(t => t[0] === CATS[a.cat].t)[1], CATS[a.cat].label, a.header ? "Yes" : "No", h ? h.code : "", h ? h.name : "",
      a.ic ? `Intercompany ${a.ic === "rec" ? "receivable" : "payable"}` : a.sub === "ar" ? "Customers" : a.sub === "ap" ? "Vendors" : "", EBITDA_ROLES[a.ebitda] || "", dec(bal[a.id] || 0)]);
  }
  saveFile(`chart-of-accounts-${TODAY}.csv`, csvBlob(out));
}
async function coaXlsx(){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  let X;
  try { X = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX); }
  catch(e){ setStatus("Couldn’t load the spreadsheet tools", true); return; }
  const bal = balancesAt(TODAY), wb = X.utils.book_new();
  const accts = [["Code","Name","Type","Category","Header account","Header code","Header name","Subledger","EBITDA add-back",`Balance at ${TODAY}`]];
  for (const {a} of acctTreeOrder()){
    const h = a.parent && acctById(a.parent);
    accts.push([a.code, a.name, TYPES.find(t => t[0] === CATS[a.cat].t)[1], CATS[a.cat].label, a.header ? "Yes" : "No", h ? h.code : "", h ? h.name : "", a.ic ? `Intercompany ${a.ic === "rec" ? "receivable" : "payable"}` : a.sub === "ar" ? "Customers" : a.sub === "ap" ? "Vendors" : "", EBITDA_ROLES[a.ebitda] || "", (bal[a.id] || 0)/100]);
  }
  const cats = [["Category","Built-in or custom","Works like","Where it appears"]];
  for (const [k, c] of Object.entries(CATS)) cats.push([c.label, c.custom ? "Custom" : "Built-in", c.custom ? CATS[c.base].label : "", CAT_DESC[baseCat(k)]]);
  const dims = list => [["Code","Name"], ...[...list].sort(byCodeStr).map(x => [x.code, x.name])];
  const sheet = (rows, widths) => { const ws = X.utils.aoa_to_sheet(rows); ws["!cols"] = widths.map(w => ({wch:w})); return ws; };
  X.utils.book_append_sheet(wb, sheet(accts, [8,34,12,24,10,10,28,12,26,14]), "Chart of accounts");
  X.utils.book_append_sheet(wb, sheet(cats, [26,16,24,60]), "Categories");
  X.utils.book_append_sheet(wb, sheet(dims(books.locations), [8,30]), "Locations");
  X.utils.book_append_sheet(wb, sheet(dims(books.departments), [8,30]), "Departments");
  const out = X.write(wb, {bookType:"xlsx", type:"array"});
  saveFile(`chart-of-accounts-${TODAY}.xlsx`, new Blob([out], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
}
function loadScript(src, test){
  return new Promise((res, rej) => {
    if (test()) return res(test());
    const sc = document.createElement("script"); sc.src = src;
    sc.onload = () => test() ? res(test()) : rej(new Error("load")); sc.onerror = () => rej(new Error("load"));
    document.head.appendChild(sc);
  });
}
const pdfText = s => String(s ?? "").replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/g, "?");
async function invoicePdf(id){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  const r = await invoicePdfBlob(id); if (!r) return;
  const res = await saveFile(r.name, r.blob);
  if (res === "ok") setStatus(`Saved ${r.name}`); else if (res === "declined") setStatus("Download cancelled");
}
// Draws an invoice, bill or credit note as a PDF: {name, blob}, or null after saying what went wrong.
// A customer's ship to address under the bill to details, when it differs (invoices, sales receipts and quotes).
function pdfShipTo(doc, p, M, cy, muted, ink){
  const ls = partyShipLines(p); if (!ls.length) return cy;
  cy += 6; doc.setTextColor(...muted); doc.text("Ship to", M, cy); cy += 13; doc.setTextColor(...ink);
  for (const ln of ls){ const t = doc.splitTextToSize(pdfText(ln), 260); doc.text(t, M, cy); cy += 13 * t.length; }
  return cy;
}
async function invoicePdfBlob(id){
  const e = books.entries.find(x => x.id === id), DD = docOf(e); if (!DD) return null;
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = (await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF)); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return null; }
  const kind = DD.kind, S = SUBS[kind], ar = kind === "ar", credit = !!e.cn, sr = !!e.sr;
  // A sales receipt's "control" lines are the ones on the account the money went into.
  const ctl = sr ? e.lines.filter(l => l.a === e.sr.a && !l.item) : e.lines.filter(l => subOf(l.a) === kind), body = e.lines.filter(l => !ctl.includes(l) && subOf(l.a) !== kind && !l.tx && (!l.auto || l.fix != null));
  const amtOf = l => l.fix != null ? l.fix : (ar ? l.c - l.d : l.d - l.c) * (credit ? -1 : 1);
  const p = partyById((ctl.find(l => l.p) || {}).p);
  const total = sr ? srTotal(e) : Math.abs(ctl.reduce((x, l) => x + S.sign*(l.d - l.c), 0));
  const row = credit || sr ? null : invoiceList(kind, "9999-12-31").find(r => r.e.id === e.id), open = row ? row.open : total;
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, M = 54, ink = [19,46,39], muted = [90,113,106], acc = brandAcc();
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o);
  doc.setTextColor(...ink); pdfBrandHead(doc, M, 66);
  doc.setFontSize(24); doc.setTextColor(...acc); T(sr ? "SALES RECEIPT" : credit ? (ar ? "CREDIT NOTE" : "VENDOR CREDIT") : ar ? "INVOICE" : "VENDOR BILL", W - M, 68, {align:"right"});
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5); doc.setTextColor(...muted);
  const meta = sr ? [["Receipt no.", DD.no], ["Date", fmtDate(e.date)], ["Paid by", e.sr.m || "Paid in full"], ["Entry", e.no]] : credit ? [[ar ? "Credit note no." : "Vendor credit no.", DD.no], ["Date", fmtDate(e.date)], ["Applies to", (ctl.find(l => l.inv) || {}).inv || "Account balance"], ["Entry", e.no]] : [[ar ? "Invoice no." : "Bill no.", e.inv.no], [ar ? "Invoice date" : "Bill date", fmtDate(e.date)], ["Due date", e.inv.due ? fmtDate(e.inv.due) : "On receipt"], ["Terms", termsOk(p) ? `Net ${p.terms} days` : "Due on receipt"], ["Entry", e.no]];
  const show = brandCols();
  if (!show.entry) meta.pop();
  meta.push(...cfPdfRows(e, "doc"));
  let y = 104;
  for (const [k, v] of meta){ doc.setTextColor(...muted); T(k, W - M - 150, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
  doc.setTextColor(...muted); T(sr ? "Sold to" : ar ? (credit ? "Credit to" : "Bill to") : "Vendor", M, 104);
  doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(p ? p.name : sr ? "Cash sale" : "Not assigned", M, 121);
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
  // The customer's or vendor's address, email and phone, under the name; then the description.
  let cy = 137;
  doc.setTextColor(...ink); for (const ln of partyContact(p)){ const ls = doc.splitTextToSize(pdfText(ln), 260); doc.text(ls, M, cy); cy += 13 * ls.length; }
  if (ar && !credit) cy = pdfShipTo(doc, p, M, cy, muted, ink);
  if (p) for (const [k, v] of cfPdfRows(p, p.kind)){ const ls = doc.splitTextToSize(pdfText(`${k}: ${v}`), 260); doc.text(ls, M, cy); cy += 13 * ls.length; }
  if (e.memo){ const ls = doc.splitTextToSize(pdfText(e.memo), 260); doc.setTextColor(...muted); doc.text(ls, M, cy + (cy > 137 ? 6 : 2)); cy += 13 * ls.length + 6; }
  y = Math.max(y, cy, 160) + 14;
  // Account, location and department columns can be hidden (Settings, Company, Invoice styling); the description takes their room.
  const extra = [["acct", "Account", 120], ["loc", "Location", 92], ["dept", "Department", 70]].filter(c => show[c[0]]), xs = {};
  let cx = M + 454; for (const c of [...extra].reverse()){ cx -= c[2]; xs[c[0]] = cx; }
  const descW = cx - M - 10;
  const head = () => {
    doc.setFillColor(...brandTint()); doc.rect(M - 6, y - 13, W - 2*M + 12, 20, "F");
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(9);
    T("Description", M, y); for (const c of extra) T(c[1], xs[c[0]], y); T("Amount", W - M, y, {align:"right"});
    doc.setFont("helvetica","normal"); y += 20;
  };
  head();
  for (const l of body){
    const a = acctById(l.a), amt = amtOf(l);
    const it = l.item ? itemById(l.item) : null, iq = Math.abs(l.sq || l.qty || (e.lines.find(k => k.ag === l.ag && k.auto === "out") || {}).qty || 1);
    const desc = doc.splitTextToSize(pdfText(it ? `${it.code} ${it.name}, ${fmtQty(iq)} ${it.unit || ""} at ${NF.format(Math.abs(amt) / iq / 100)}` : (l.m || e.memo || (a ? a.name : ""))), descW);
    const cell = {acct:a ? `${a.code} ${a.name}` : "", loc:dimLabel(locById(l.loc)), dept:dimLabel(deptById(l.dept))};
    const parts = extra.map(c => [xs[c[0]], doc.splitTextToSize(pdfText(cell[c[0]]), c[2] - 8)]);
    const h = Math.max(desc.length, ...parts.map(x => x[1].length)) * 12;
    if (y + h > 700){ doc.addPage(); y = 72; head(); }
    doc.setTextColor(...ink); doc.text(desc, M, y); doc.setTextColor(...muted);
    for (const [x, t] of parts) doc.text(t, x, y);
    doc.setTextColor(...ink); T(NF.format(amt/100), W - M, y, {align:"right"});
    y += h + 6; doc.setDrawColor(188, 210, 224); doc.line(M - 6, y - 12, W - M + 6, y - 12);
  }
  if (y > 640){ doc.addPage(); y = 72; }
  y += 8;
  const sumRow = (k, v, bold) => { doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setTextColor(...(bold ? ink : muted)); T(k, W - M - 170, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 17; };
  const taxL = e.lines.filter(l => l.tx);
  if (taxL.length){
    const byRate = new Map(); for (const l of taxL){ const r = rateById(l.tx.r), k = r ? r.name : "Sales tax"; byRate.set(k, (byRate.get(k) || 0) + Math.abs(l.c - l.d)); }
    const tt = [...byRate.values()].reduce((x, y) => x + y, 0);
    sumRow("Subtotal", `$${NF.format((total - tt)/100)}`);
    for (const [k, v] of byRate) sumRow(`Sales tax, ${k}`, `$${NF.format(v/100)}`);
  }
  if (sr) sumRow("Total paid", `$${NF.format(total/100)}`, true);
  else if (credit) sumRow("Credit total", `$${NF.format(total/100)}`, true);
  else {
  sumRow("Total", `$${NF.format(total/100)}`, true);
  sumRow(ar ? "Paid to date" : "Paid to date", `$${NF.format((total - open)/100)}`);
  doc.setDrawColor(...ink); doc.line(W - M - 170, y - 11, W - M, y - 11);
  sumRow(ar ? "Balance due" : "Amount owed", `$${NF.format(open/100)}`, true);
  }
  y = pdfBrandNote(doc, M, W, y + 4, muted);
  doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(...muted);
  T(`${books.company}. Generated ${fmtDate(TODAY)}.`, M, 750);
  return {name:`${DD.no.replace(/[^\w.-]+/g, "_")}.pdf`, blob:doc.output("blob")};
}


/* ---------- Statement downloads: P&L, balance sheet and cash flow ---------- */
// Read back from the statement on screen, so a download has the same period, filters, comparison columns and view.
function stRead(){
  const art = $("main article.sheet"), tb = art && art.querySelector("table.st"); if (!tb) return null;
  const per = [], tx = n => n.textContent.replace(/\s+/g, " ").trim(); let cur = "";
  for (const n of art.querySelector(".per").childNodes){ if (n.nodeName === "BR"){ per.push(cur.trim()); cur = ""; } else cur += n.textContent; }
  if (cur.trim()) per.push(cur.trim());
  // Grouped columns are named with their group, such as "201 Operations Budget".
  const grp = []; for (const td of [...tb.querySelectorAll("tr.colgroup td")].slice(1)) for (let i = 0; i < td.colSpan; i++) grp.push(tx(td));
  const cols = [...tb.querySelectorAll("tr.colhead td")].slice(1).map((td, i) => (grp[i] ? grp[i] + " " : "") + tx(td)), rows = [];
  for (const tr of tb.querySelectorAll("tr:not(.colhead):not(.colgroup)")){
    const kind = ["sec","grp","hdr","line","sub","key","total"].find(k => tr.classList.contains(k)) || "line";
    const tds = [...tr.children], first = tds[0].cloneNode(true), note = first.querySelector(".note");
    if (note) note.remove();
    rows.push({kind, child:tr.classList.contains("child"), empty:tr.classList.contains("empty"), label:tx(first), note:note ? tx(note) : "", vals:tds.slice(1).map(tx), negs:tds.slice(1).map(td => !!td.querySelector(".neg"))});
  }
  const title = tx(art.querySelector(".st-head h2, h1"));
  // Footer notes keep their findings but drop hints about clicking, which mean nothing in a file.
  const foot = [...art.querySelectorAll(".st-foot")].map(f => tx(f).split(/(?<=\.)\s+/).filter(s => !/^(Select|Filter to)\b/.test(s)).join(" ")).filter(Boolean);
  return {co:tx(art.querySelector(".co")), title, per, cols, rows, foot,
    file:`${ui.view}-${ui.view === "balance-sheet" || ui.view === "trial-balance" ? ui.to : `${ui.from}-to-${ui.to}`}`};
}
// "(1,234.00)" → -1234, "12.3%" → 0.123, "–" → blank; anything else stays text.
function stValue(t){
  if (t === "" || t === "–") return null;
  const m = /^(\(?)(-?)([\d,]+(?:\.\d+)?)(%?)\)?$/.exec(t); if (!m) return t;
  const v = +m[3].replace(/,/g, "") * (m[1] || m[2] ? -1 : 1);
  return m[4] ? {v:v/100, z:"0.0%"} : {v, z:"#,##0.00;(#,##0.00);\"–\""};
}
// CSV: plain numbers (minus sign for negatives, no thousands separators) so spreadsheets read them as numbers.
function stCsv(){
  const S = stRead(); if (!S) return;
  const plain = t => { const v = stValue(t); return v && typeof v === "object" ? (v.z === "0.0%" ? `${(v.v*100).toFixed(1)}%` : v.v.toFixed(2)) : v ?? ""; };
  const rows = [[S.co], [S.title], ...S.per.map(p => [p]), [], ["", ...S.cols]];
  for (const r of S.rows){
    const pad = r.kind === "line" ? (r.child ? "      " : "   ") : r.kind === "hdr" || (r.kind === "sub" && r.child) ? "   " : "";
    rows.push([pad + r.label + (r.note ? ` (${r.note})` : ""), ...r.vals.map(plain)]);
  }
  if (S.foot.length) rows.push([], ...S.foot.map(f => [f]));
  saveFile(`${S.file}.csv`, csvBlob(rows));
}
async function stXlsx(){
  const S = stRead(); if (!S) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  let X;
  try { X = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", () => window.XLSX); }
  catch(e){ setStatus("Couldn’t load the spreadsheet tools. Check your internet connection and try again.", true); return; }
  const aoa = [[S.co], [S.title], ...S.per.map(p => [p]), [], ["", ...S.cols]];
  for (const r of S.rows){
    const pad = r.kind === "line" ? (r.child ? "      " : "   ") : r.kind === "hdr" || (r.kind === "sub" && r.child) ? "   " : "";
    aoa.push([pad + r.label + (r.note ? ` (${r.note})` : ""), ...r.vals.map(stValue)]);
  }
  if (S.foot.length) aoa.push([], ...S.foot.map(f => [f]));
  const ws = X.utils.aoa_to_sheet(aoa.map(r => r.map(c => c && typeof c === "object" ? c.v : c)));
  aoa.forEach((r, i) => r.forEach((c, j) => { if (c && typeof c === "object"){ const ref = X.utils.encode_cell({r:i, c:j}); ws[ref].z = c.z; } }));
  ws["!cols"] = [{wch:Math.min(60, Math.max(30, ...S.rows.map(r => r.label.length + 8)))}, ...S.cols.map(c => ({wch:Math.max(14, c.length + 2)}))];
  const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, S.title.slice(0, 31));
  saveFile(`${S.file}.xlsx`, new Blob([X.write(wb, {bookType:"xlsx", type:"array"})], {type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}));
}
async function stPdf(){
  const S = stRead(); if (!S) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF); }
  catch(e){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return; }
  // Very wide reports go on legal paper, landscape, so the columns stay readable.
  const n = S.cols.length, wide = n > 3, legal = n > 10, doc = new jsPDF({unit:"pt", format:legal ? "legal" : "letter", orientation:wide ? "landscape" : "portrait"});
  const W = legal ? 1008 : wide ? 792 : 612, H = wide ? 612 : 792, M = 44, ink = [19,46,39], muted = [90,113,106], red = [179,38,30], rule = [188,210,224];
  const fs = n > 8 ? 6.5 : n > 5 ? 7.5 : 9, lh = fs * 1.55, colW = Math.min(92, (W - 2*M - 170) / n), labW = W - 2*M - n*colW;
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o);
  const xr = j => M + labW + (j + 1) * colW;
  let y = M + 10;
  doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(11); T(S.co, W/2, y, {align:"center"});
  doc.setFontSize(15); y += 20; T(S.title, W/2, y, {align:"center"});
  doc.setFont("helvetica","normal"); doc.setFontSize(9); doc.setTextColor(...muted);
  for (const p of S.per){ y += 13; T(p, W/2, y, {align:"center"}); }
  y += 22;
  const head = () => {
    doc.setFont("helvetica","bold"); doc.setFontSize(fs); doc.setTextColor(...muted);
    S.cols.forEach((c, j) => { const ls = doc.splitTextToSize(pdfText(c), colW - 6); doc.text(ls, xr(j), y - (ls.length - 1) * fs, {align:"right"}); });
    doc.setDrawColor(...ink); doc.setLineWidth(0.8); doc.line(M, y + 4, W - M, y + 4); y += lh + 4;
  };
  head();
  for (const r of S.rows){
    const bold = ["sec","grp","sub","key","total"].includes(r.kind), ind = r.kind === "line" ? (r.child ? 20 : 10) : r.kind === "hdr" || (r.kind === "sub" && r.child) ? 10 : 0;
    doc.setFont("helvetica", bold || r.kind === "hdr" ? "bold" : r.empty ? "italic" : "normal"); doc.setFontSize(r.kind === "sec" ? fs + 1 : fs);
    const ls = doc.splitTextToSize(pdfText(r.label), (r.vals.length ? labW : W - 2*M) - ind - 4), h = ls.length * lh + (r.kind === "sec" ? 6 : 0);
    if (y + h > H - M - 20){ doc.addPage(); y = M + 14; head(); }
    if (r.kind === "sec") y += 6;
    if (r.kind === "key" || r.kind === "total"){ doc.setFillColor(232,240,234); doc.rect(M - 4, y - fs - 2, W - 2*M + 8, h + 1, "F"); }
    if (r.kind === "sub" || r.kind === "total"){ doc.setDrawColor(...rule); doc.setLineWidth(0.6); doc.line(M + labW, y - lh + 4.5, W - M, y - lh + 4.5); }
    doc.setTextColor(...(r.empty ? muted : ink)); doc.text(ls, M + ind, y);
    r.vals.forEach((v, j) => { doc.setTextColor(...(r.negs[j] ? red : ink)); T(v, xr(j), y, {align:"right"}); });
    if (r.kind === "total"){ doc.setDrawColor(...ink); doc.setLineWidth(0.6); doc.line(M + labW, y + h - lh + 4, W - M, y + h - lh + 4); doc.line(M + labW, y + h - lh + 6, W - M, y + h - lh + 6); }
    y += h;
  }
  doc.setFont("helvetica","normal"); doc.setFontSize(8); doc.setTextColor(...muted);
  for (const f of S.foot){ const ls = doc.splitTextToSize(pdfText(f), W - 2*M); if (y + ls.length * 11 + 14 > H - M){ doc.addPage(); y = M; } y += 14; doc.text(ls, M, y); y += (ls.length - 1) * 11; }
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++){ doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(...muted); T(`${S.co}, ${S.title}`, M, H - 24); T(`Page ${i} of ${pages}`, W - M, H - 24, {align:"right"}); }
  const res = await saveFile(`${S.file}.pdf`, doc.output("blob"));
  if (res === "ok") setStatus(`Saved ${S.file}.pdf`); else if (res === "declined") setStatus("Download cancelled");
}
