"use strict";
/* ---------- Cash-basis profit and loss and balance sheet ----------
   With Basis set to Cash (ui.basis = "cash"), the P&L and balance sheet are drawn from a rewritten copy of the entries:
   - On an invoice, bill, credit note, vendor credit or write-off (a "document"), the income and expense lines are taken out,
     with the share of receivables or payables they stand for. Balance sheet lines (stock, sales tax and the like) stay.
   - When cash settles a document (a payment, receipt or refund line naming it), that line is replaced by the document's income
     and expense lines in proportion to the amount settled, dated on the payment, plus whatever share of the receivable or
     payable stands for its balance sheet lines.
   A credit note or write-off applied to an invoice settles nothing, so an invoice credited or written off in part counts only
   the cash received for it, and the credit note or write-off itself counts only for any cash refunded on it. Payments not
   applied to a document stay as they are. Each rewritten entry still balances, so the balance sheet still does. */
let CASH_BASIS = false, cbCache = null;
// Documents, and reversals of documents (which are left out the same way, so a reversed write-off counts for nothing).
let cbDocIds = new Set();
const cbIsDoc = e => !!(e.inv || e.cn || e.wo || (e.revOf && cbDocIds.has(e.revOf)));
const cbKey = (kind, no, p) => kind === "ar" ? `ar|${keyOf(no)}` : `ap|${keyOf(no)}|${p || ""}`;
const cbLine = (l, v) => ({...l, d:v > 0 ? v : 0, c:v < 0 ? -v : 0});
// The control lines scaled to a new total, the remainder on the last one.
function cbScale(lines, from, to){
  if (!lines.length || from === to) return lines;
  let left = to;
  return lines.map((l, i) => { const v = i === lines.length - 1 ? left : Math.round((l.d - l.c) * to / from); left -= v; return cbLine(l, v); }).filter(l => l.d || l.c);
}
function cbEntries(){
  const key = `${books.savedAt || ""}|${books.entries.length}|${books.accounts.length}`;
  if (cbCache && cbCache.key === key && cbCache.books === books) return cbCache.list;
  const pl = new Set(books.accounts.filter(a => CATS[a.cat] && CATS[a.cat].pl).map(a => a.id));
  cbDocIds = new Set(books.entries.filter(e => e.inv || e.cn || e.wo).map(e => e.id));
  const docs = new Map();
  for (const e of books.entries){
    if (!cbIsDoc(e)) continue;
    const cl = e.lines.filter(l => subOf(l.a)); if (!cl.length) continue;
    const no = e.inv ? e.inv.no : e.cn ? e.cn.no : ""; if (!no) continue;
    const kind = subOf(cl[0].a), cnet = cl.reduce((t, l) => t + l.d - l.c, 0); if (!cnet) continue;
    docs.set(cbKey(kind, no, (cl.find(l => l.p) || {}).p), {cnet, def:e.lines.filter(l => !subOf(l.a) && pl.has(l.a))});
  }
  const list = books.entries.map(e => {
    if (!e.lines.some(l => subOf(l.a))) return e;
    if (cbIsDoc(e)){
      const def = e.lines.filter(l => !subOf(l.a) && pl.has(l.a)); if (!def.length) return e;
      const cl = e.lines.filter(l => subOf(l.a)), cnet = cl.reduce((t, l) => t + l.d - l.c, 0); if (!cnet) return e;
      const dsum = def.reduce((t, l) => t + l.d - l.c, 0);
      return {...e, lines:[...e.lines.filter(l => !subOf(l.a) && !pl.has(l.a)), ...cbScale(cl, cnet, cnet + dsum)]};
    }
    let changed = false; const lines = [];
    for (const l of e.lines){
      const k = subOf(l.a), d = k && l.inv ? docs.get(cbKey(k, l.inv, l.p)) : null;
      if (!d){ lines.push(l); continue; }
      const v = l.d - l.c; let tot = 0;
      for (const x of d.def){ const s = Math.round((x.d - x.c) * -v / d.cnet); if (!s) continue; tot += s; lines.push(cbLine(x, s)); }
      if (v - tot) lines.push(cbLine(l, v - tot));
      changed = true;
    }
    return changed ? {...e, lines} : e;
  });
  cbCache = {key, books, list};
  return list;
}
// Runs fn with the cash-basis entries in place of the real ones, putting them back however it ends.
function withCashBasis(fn){
  const real = books.entries; books.entries = cbEntries(); CASH_BASIS = true;
  try { return fn(); } finally { books.entries = real; CASH_BASIS = false; }
}
const cbNote = () => `<div class="st-foot"><span class="dot"></span>Cash basis: income and expenses on invoices, bills, credit notes and write-offs count when they’re paid, in proportion to the amount paid. Stock, sales tax and other balance sheet lines stay on their own dates, so receivables and payables show only those parts. Amounts can’t be opened from here; switch Basis to Accrual to see the ledger activity behind them.</div>`;
