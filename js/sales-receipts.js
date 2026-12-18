"use strict";
/* ---------- Sales receipts ----------
   A sale paid on the spot. It is one entry with the items, any account lines and sales tax, built like an invoice: stock
   leaves at FIFO and cost of sales posts automatically. The money goes straight to a bank, cash or Undeposited funds
   account instead of receivables, so there is nothing to settle later.
   Entries carry e.sr {no (SR-0001), a (the account deposited to), m? (payment method)}. The customer, if any, is named
   on that account's line (l.p), which is where the sales and royalty reports look for one. Sales receipts are made and
   changed on the invoices form (kind "sr"); a receipt into Undeposited funds waits on Bank import, Deposits. */
const SR_METHODS = ["Cash", "Card", "Check", "Bank transfer", "Other"];
const srNoTaken = (no, exceptId) => books.entries.some(e => e.id !== exceptId && e.sr && keyOf(e.sr.no) === keyOf(no));
function nextSrNo(){ let n = nextNo(books.entries.filter(e => e.sr).map(e => e.sr.no), "SR-0001"); while (srNoTaken(n)) n = bumpNo(n); return n; }
// Where a sales receipt's money can go: cash and bank accounts, and Undeposited funds.
const srAccts = () => postable().filter(a => baseCat(a.cat) === "asset-cash" && !a.sub && !a.ic);
function srDefaultAcct(){
  const last = (books.srSet || {}).a, a = acctById(last); if (a && !a.header) return last;
  const uf = ufAcct(); if (uf) return uf.id;
  const b = srAccts()[0]; return b ? b.id : "";
}
function srAcctOptions(sel){
  const list = srAccts();
  return `<option value="">Choose account</option>${list.map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}${ufAcct() ? "" : `<option value="__uf">Undeposited funds (to deposit later)</option>`}`;
}
// The amount received: the deposit account's lines, less nothing else.
const srTotal = e => e.lines.filter(l => l.a === e.sr.a && !l.item).reduce((t, l) => t + l.d - l.c, 0);
const srParty = e => partyById((e.lines.find(l => l.a === e.sr.a && l.p) || {}).p);
// Document details for any invoice, bill, credit note or sales receipt: {kind ("ar"|"ap"), no, sr?}.
const docOf = e => e ? e.inv || e.cn || (e.sr ? {kind:"ar", no:e.sr.no, sr:true} : null) : null;
