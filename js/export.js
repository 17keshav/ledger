"use strict";
/* ---------- Exports: CSV and PDF ---------- */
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
async function saveFile(filename, blob){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  try { await downloads.save({filename, data:blob}); }
  catch(e){ if (e && e.code !== "declined") setStatus("Couldn’t save the file", true); }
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
  const e = books.entries.find(x => x.id === id), DD = e && (e.inv || e.cn); if (!DD) return;
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = (await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF)); }
  catch(err){ setStatus("Couldn’t load the PDF tools", true); return; }
  const kind = DD.kind, S = SUBS[kind], ar = kind === "ar", credit = !!e.cn;
  const ctl = e.lines.filter(l => subOf(l.a) === kind), body = e.lines.filter(l => subOf(l.a) !== kind && !l.tx && (!l.auto || l.fix != null));
  const amtOf = l => l.fix != null ? l.fix : (ar ? l.c - l.d : l.d - l.c) * (credit ? -1 : 1);
  const p = partyById((ctl.find(l => l.p) || {}).p);
  const total = Math.abs(ctl.reduce((x, l) => x + S.sign*(l.d - l.c), 0));
  const row = credit ? null : invoiceList(kind, "9999-12-31").find(r => r.e.id === e.id), open = row ? row.open : total;
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, M = 54, ink = [19,46,39], muted = [90,113,106], acc = [28,106,77];
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o);
  doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(16); T(books.company, M, 66);
  doc.setFontSize(24); doc.setTextColor(...acc); T(credit ? (ar ? "CREDIT NOTE" : "VENDOR CREDIT") : ar ? "INVOICE" : "VENDOR BILL", W - M, 68, {align:"right"});
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5); doc.setTextColor(...muted);
  const meta = credit ? [[ar ? "Credit note no." : "Vendor credit no.", DD.no], ["Date", fmtDate(e.date)], ["Applies to", (ctl.find(l => l.inv) || {}).inv || "Account balance"], ["Entry", e.no]] : [[ar ? "Invoice no." : "Bill no.", e.inv.no], [ar ? "Invoice date" : "Bill date", fmtDate(e.date)], ["Due date", e.inv.due ? fmtDate(e.inv.due) : "On receipt"], ["Terms", termsOk(p) ? `Net ${p.terms} days` : "Due on receipt"], ["Entry", e.no]];
  let y = 104;
  for (const [k, v] of meta){ doc.setTextColor(...muted); T(k, W - M - 150, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
  doc.setTextColor(...muted); T(ar ? (credit ? "Credit to" : "Bill to") : "Vendor", M, 104);
  doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(p ? p.name : "Not assigned", M, 121);
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
  if (e.memo){ doc.setTextColor(...muted); doc.text(doc.splitTextToSize(pdfText(e.memo), 260), M, 139); }
  y = Math.max(y, 160) + 14;
  const cols = [M, M + 180, M + 300, M + 392, W - M];
  const head = () => {
    doc.setFillColor(232, 240, 234); doc.rect(M - 6, y - 13, W - 2*M + 12, 20, "F");
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(9);
    T("Description", cols[0], y); T("Account", cols[1], y); T("Location", cols[2], y); T("Department", cols[3], y); T("Amount", cols[4], y, {align:"right"});
    doc.setFont("helvetica","normal"); y += 20;
  };
  head();
  for (const l of body){
    const a = acctById(l.a), amt = amtOf(l);
    const it = l.item ? itemById(l.item) : null, iq = Math.abs(l.sq || l.qty || (e.lines.find(k => k.ag === l.ag && k.auto === "out") || {}).qty || 1);
    const desc = doc.splitTextToSize(pdfText(it ? `${it.code} ${it.name}, ${fmtQty(iq)} ${it.unit || ""} at ${NF.format(Math.abs(amt) / iq / 100)}` : (l.m || e.memo || (a ? a.name : ""))), 170), acct = doc.splitTextToSize(pdfText(a ? `${a.code} ${a.name}` : ""), 112);
    const loc = doc.splitTextToSize(pdfText(dimLabel(locById(l.loc))), 84), dep = doc.splitTextToSize(pdfText(dimLabel(deptById(l.dept))), 62);
    const h = Math.max(desc.length, acct.length, loc.length, dep.length) * 12;
    if (y + h > 700){ doc.addPage(); y = 72; head(); }
    doc.setTextColor(...ink); doc.text(desc, cols[0], y); doc.setTextColor(...muted); doc.text(acct, cols[1], y);
    doc.text(loc, cols[2], y); doc.text(dep, cols[3], y);
    doc.setTextColor(...ink); T(NF.format(amt/100), cols[4], y, {align:"right"});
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
  if (credit) sumRow("Credit total", `$${NF.format(total/100)}`, true);
  else {
  sumRow("Total", `$${NF.format(total/100)}`, true);
  sumRow(ar ? "Paid to date" : "Paid to date", `$${NF.format((total - open)/100)}`);
  doc.setDrawColor(...ink); doc.line(W - M - 170, y - 11, W - M, y - 11);
  sumRow(ar ? "Balance due" : "Amount owed", `$${NF.format(open/100)}`, true);
  }
  doc.setFont("helvetica","normal"); doc.setFontSize(8.5); doc.setTextColor(...muted);
  T(`${books.company}. Generated ${fmtDate(TODAY)}.`, M, 750);
  await saveFile(`${DD.no.replace(/[^\w.-]+/g, "_")}.pdf`, doc.output("blob"));
  setStatus(ref ? "Saved" : "Saved in this browser");
}

