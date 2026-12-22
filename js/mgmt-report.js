"use strict";
/* ---------- Monthly management report (Reports, view "mgmt-report"; names prefixed mr) ----------
   One fiscal period (ui.x.mr.end, default the last ended): key figures, a summary P&L against the budget, the period before
   and the year to date, a summary balance sheet against the period before, cash in and out, and key ratios, each with a
   commentary box kept per period in books.mgmtNotes {periodEnd: {sec: text}} (saved as typed, never redrawing). The whole
   company, accrual basis, from the books (mrData); Download PDF draws it with jsPDF (mrPdf). */
const MR_SECS = [["sum", "Summary"], ["pl", "Profit and loss"], ["bs", "Balance sheet"], ["cash", "Cash"], ["kpi", "Key figures"]];
const mrSt = () => ((ui.x ||= {}).mr ||= {end:""});
const mrNotes = end => ((books.mgmtNotes ||= {})[end] ||= {});
// The fiscal periods that have ended, newest first, plus the current one.
function mrPeriods(){ const out = [], a = monthAt(TODAY); for (let k = 0; k > -36; k--){ const m = monthMove(a, k); out.push(m); } return out; }
const mrDefault = () => monthMove(monthAt(TODAY), -1).end;
// Line totals by account between two dates (debits less credits), the whole company.
function mrSums(from, to){ const m = {}; for (const e of books.entries){ if (e.date < from) continue; if (e.date > to) break; for (const l of e.lines) m[l.a] = (m[l.a] || 0) + l.d - l.c; } return m; }
function mrPl(s){
  const o = {rev:0, cogs:0, opex:0, oth:0};
  for (const a of books.accounts){ if (a.header || !s[a.id]) continue; const c = CATS[a.cat]; if (!c || !c.pl) continue;
    const v = s[a.id]; if (c.pl === "rev") o.rev -= v; else if (c.pl === "cogs") o.cogs += v; else if (c.pl === "opex") o.opex += v; else o.oth -= v; }
  o.gm = o.rev - o.cogs; o.op = o.gm - o.opex; o.ni = o.op + o.oth; return o;
}
function mrBs(date){
  const b = balancesAt(date), inv = invAcctIds(), o = {cash:0, ar:0, inv:0, oca:0, nca:0, ap:0, ocl:0, ltd:0};
  for (const a of books.accounts){ if (a.header) continue; const v = b[a.id] || 0; if (!v) continue; const c = CATS[a.cat]; if (!c || c.pl) continue;
    if (c.t === "asset"){ if (baseCat(a.cat) === "asset-cash") o.cash += v; else if (a.sub === "ar") o.ar += v; else if (inv.has(a.id)) o.inv += v; else if (c.bs === "ca") o.oca += v; else o.nca += v; }
    else if (c.t === "liability"){ if (a.sub === "ap") o.ap += v; else if (c.bs === "cl") o.ocl += v; else o.ltd += v; } }
  o.ca = o.cash + o.ar + o.inv + o.oca; o.ta = o.ca + o.nca; o.cl = o.ap + o.ocl; o.tl = o.cl + o.ltd; o.eq = o.ta - o.tl; return o;
}
// Cash in and out of cash and bank accounts, leaving out moves between them.
function mrCash(from, to){
  const cash = new Set(postable().filter(a => baseCat(a.cat) === "asset-cash").map(a => a.id)); let inn = 0, out = 0;
  for (const e of books.entries){ if (e.date < from) continue; if (e.date > to) break;
    let net = 0, other = false; for (const l of e.lines){ if (cash.has(l.a)) net += l.d - l.c; else if (l.d || l.c) other = true; }
    if (!other) continue; if (net > 0) inn += net; else out -= net; }
  return {inn, out};
}
function mrBudget(m){
  const fy = fiscalYearOf(m.end), b = budgets().filter(x => x.fy === fy.start), bud = b.find(x => !x.fc) || b[0]; if (!bud) return null;
  const keep = [ui.loc, ui.dept]; ui.loc = ""; ui.dept = "";
  try { return {name:bud.name, pl:mrPl(budSums(bud, m.start, m.end).sums)}; }
  finally { [ui.loc, ui.dept] = keep; }
}
function mrData(end){
  const at = monthAt(end), m = at.m, pm = monthMove(at, -1), fy = at.fy, ly = monthMove(at, -12);
  const pl = mrPl(mrSums(m.start, m.end)), plP = mrPl(mrSums(pm.start, pm.end)), plY = mrPl(mrSums(fy.start, m.end)), plL = mrPl(mrSums(ly.start, ly.end));
  const bs = mrBs(m.end), bsP = mrBs(pm.end), cf = mrCash(m.start, m.end), bud = mrBudget(m), days = daysBetween(m.start, m.end) + 1;
  const k = {gmp:pl.rev ? pl.gm / pl.rev : null, nmp:pl.rev ? pl.ni / pl.rev : null, cur:bs.cl ? bs.ca / bs.cl : null, quick:bs.cl ? (bs.cash + bs.ar) / bs.cl : null,
    dso:pl.rev > 0 ? bs.ar / pl.rev * days : null, dpo:pl.cogs + pl.opex > 0 ? bs.ap / (pl.cogs + pl.opex) * days : null, dio:pl.cogs > 0 ? bs.inv / pl.cogs * days : null, de:bs.eq > 0 ? bs.tl / bs.eq : null};
  return {m, pm, fy, ly, pl, plP, plY, plL, bs, bsP, cf, bud, k, days};
}
const mrP = v => v == null ? "–" : `${(v * 100).toFixed(1)}%`;
const mrX = (v, u) => v == null ? "–" : u === "d" ? `${Math.round(v)} days` : `${v.toFixed(2)}`;
// Plain text amounts (negatives in brackets), for the page and the PDF alike.
const mrM = v => { const r = Math.round(v); return r < 0 ? `(${NF.format(-r / 100)})` : NF.format(r / 100); };
const mrChg = (a, b) => { const d = Math.round(a - b); return `${d > 0 ? "+" : ""}${mrM(d)}`; };
const MR_PL = [["rev", "Revenue"], ["cogs", "Cost of sales"], ["gm", "Gross margin", 1], ["opex", "Operating expenses"], ["op", "Operating income", 1], ["oth", "Other income less other expenses"], ["ni", "Net income", 1]];
const MR_BS = [["cash", "Cash and bank"], ["ar", "Receivables"], ["inv", "Inventory"], ["oca", "Other current assets"], ["ca", "Current assets", 1], ["nca", "Long-term assets, net"], ["ta", "Total assets", 1],
  ["ap", "Payables"], ["ocl", "Other current liabilities"], ["cl", "Current liabilities", 1], ["ltd", "Long-term debt"], ["tl", "Total liabilities", 1], ["eq", "Equity", 1]];
// The report as sections of plain rows, shared by the page and the PDF: [title, key, cols, rows [[label, …values, bold]]].
function mrSections(D){
  const m = mrM, sum = [
    ["Revenue", m(D.pl.rev), mrChg(D.pl.rev, D.plP.rev)], ["Gross margin", m(D.pl.gm), mrChg(D.pl.gm, D.plP.gm)], ["Net income", m(D.pl.ni), mrChg(D.pl.ni, D.plP.ni)],
    ["Cash at the end", m(D.bs.cash), mrChg(D.bs.cash, D.bsP.cash)], ["Receivables", m(D.bs.ar), mrChg(D.bs.ar, D.bsP.ar)], ["Payables", m(D.bs.ap), mrChg(D.bs.ap, D.bsP.ap)]];
  const plCols = ["This period", ...(D.bud ? ["Budget", "Difference"] : []), "Period before", "Year to date", "A year ago"];
  const pl = MR_PL.map(([k, l, b]) => [l, m(D.pl[k]), ...(D.bud ? [m(D.bud.pl[k]), mrChg(D.pl[k], D.bud.pl[k])] : []), m(D.plP[k]), m(D.plY[k]), m(D.plL[k]), b]);
  const bs = MR_BS.map(([k, l, b]) => [l, m(D.bs[k]), m(D.bsP[k]), mrChg(D.bs[k], D.bsP[k]), b]);
  const cash = [["Cash at the start", m(D.bsP.cash)], ["Money in", m(D.cf.inn)], ["Money out", m(-D.cf.out)], ["Cash at the end", m(D.bs.cash), 1]];
  const kpi = [["Gross margin", mrP(D.k.gmp)], ["Net margin", mrP(D.k.nmp)], ["Current ratio", mrX(D.k.cur)], ["Quick ratio", mrX(D.k.quick)], ["Days to collect", mrX(D.k.dso, "d")], ["Days to pay", mrX(D.k.dpo, "d")], ["Days of stock", mrX(D.k.dio, "d")], ["Debt to equity", mrX(D.k.de)]];
  return [["Summary", "sum", ["Amount", "Change on the period before"], sum], ["Profit and loss", "pl", plCols, pl], ["Balance sheet", "bs", [fmtDate(D.m.end), fmtDate(D.pm.end), "Change"], bs], ["Cash", "cash", [""], cash], ["Key figures", "kpi", [""], kpi]];
}
function renderMgmtReport(){
  const U = mrSt(); if (!U.end) U.end = mrDefault();
  const D = mrData(U.end), N = mrNotes(U.end), secs = mrSections(D);
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">A month-end report for the owners or the board: the period’s results against the budget, the period before and a year ago, where the balance sheet and cash stand, and key figures, with a box under each part for what happened and why. What you write is kept with the period. Download it as a PDF to send.</p>
      <div class="row"><label>Period<select data-mr="end">${mrPeriods().map(p => `<option value="${p.end}" ${p.end === U.end ? "selected" : ""}>${esc(p.label)}${p.end >= TODAY ? " (to date)" : ""}</option>`).join("")}</select></label>
        <span class="hint" style="align-self:end">${esc(fmtDate(D.m.start))} to ${esc(fmtDate(D.m.end))}${D.bud ? ` · Budget: ${esc(D.bud.name)}` : " · No budget for this fiscal year"}</span></div></section>
    ${secs.map(([title, key, cols, rows]) => `<section class="panel stack mr-sec"><h2>${title}</h2>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l"></th>${cols.map(c => `<th class="amt">${esc(c)}</th>`).join("")}</tr></thead><tbody>
        ${rows.map(r => { const b = r[cols.length + 1] === 1, vals = r.slice(1, cols.length + 1);
          return `<tr class="${b ? "tot" : ""}"><td class="l">${b ? `<strong>${esc(r[0])}</strong>` : esc(r[0])}</td>${vals.map(v => `<td class="amt${String(v).startsWith("(") ? " pn-neg" : ""}">${b ? `<strong>${esc(v)}</strong>` : esc(v)}</td>`).join("")}</tr>`; }).join("")}</tbody></table></div>
      <label>Commentary<textarea data-mr-note="${key}" rows="3" placeholder="What happened and why">${esc(N[key] || "")}</textarea></label></section>`).join("")}</div>`;
}
async function mrPdf(){
  const U = mrSt(), end = U.end || mrDefault(), D = mrData(end), N = mrNotes(end), secs = mrSections(D);
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  setStatus("Preparing PDF…");
  let jsPDF; try { jsPDF = await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF); }
  catch(e){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return; }
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, H = 792, M = 44, ink = [19, 46, 39], muted = [90, 113, 106], acc = brandAcc();
  const T = (t, x, y, o = {}) => doc.text(pdfText(t), x, y, o); let y = M + 14;
  doc.setTextColor(...ink); pdfBrandHead(doc, M, y); y += 24;
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); T("Management report", M, y); y += 16;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(...muted); T(`${D.m.label}: ${fmtDate(D.m.start)} to ${fmtDate(D.m.end)}${D.bud ? `. Budget: ${D.bud.name}` : ""}`, M, y); y += 18;
  const need = h => { if (y + h > H - M){ doc.addPage(); y = M + 10; } };
  for (const [title, key, cols, rows] of secs){
    const c = cols, n = cols.length, colW = Math.min(80, (W - 2 * M - 150) / n), labW = W - 2 * M - n * colW, xr = j => M + labW + (j + 1) * colW;
    need(40); doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(...acc); T(title, M, y); y += 14;
    doc.setFontSize(7.5); doc.setTextColor(...muted); c.forEach((h, j) => { const ls = doc.splitTextToSize(pdfText(h), colW - 4); doc.text(ls, xr(j), y - (ls.length - 1) * 7.5, {align:"right"}); });
    doc.setDrawColor(...ink); doc.setLineWidth(0.6); doc.line(M, y + 3, W - M, y + 3); y += 13;
    for (const r of rows){
      need(13); const b = r[n + 1] === 1; doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(8.5); doc.setTextColor(...ink);
      T(r[0], M, y); r.slice(1, n + 1).forEach((v, j) => T(String(v), xr(j), y, {align:"right"})); y += 12;
    }
    const note = String(N[key] || "").trim();
    if (note){ doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...muted); const ls = doc.splitTextToSize(pdfText(note), W - 2 * M); for (const l of ls){ need(12); doc.text(l, M, y + 2); y += 11; } }
    y += 12;
  }
  const r = await saveFile(`Management report ${D.m.end}.pdf`, doc.output("blob")); if (r === "ok") setStatus("Saved the PDF.");
}
VIEWS["mgmt-report"] = "Management report";
REPORT_DESC["mgmt-report"] = "A month-end report: results against budget, the balance sheet, cash and key figures, with your commentary on each, as a PDF to send.";
X.view["mgmt-report"] = renderMgmtReport;
X.pageActs["mgmt-report"] = b => b("mr-pdf", "Download PDF", true);
X.act["mr-pdf"] = () => mrPdf();
X.input.push(t => { if (!t.dataset.mrNote) return false; const end = mrSt().end || mrDefault(), N = mrNotes(end), v = t.value; if (v.trim()) N[t.dataset.mrNote] = v; else delete N[t.dataset.mrNote]; if (!Object.keys(N).length) delete books.mgmtNotes[end]; clearTimeout(mrTimer); mrTimer = setTimeout(() => persist(), 600); return true; });
let mrTimer = null;
X.change.push(t => {
  if (t.dataset.mrNote){ clearTimeout(mrTimer); persist(); return true; }
  if (t.dataset.mr === "end"){ mrSt().end = t.value; render(); return true; }
  return false;
});
