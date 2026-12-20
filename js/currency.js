"use strict";
/* ---------- Multi-currency (Settings, Currencies) ----------
   The company's own currency (books.currency) is the home currency: every amount in the books stays in home cents. A customer or
   vendor can deal in another currency (p.cur). Their invoices, bills, credit notes and sales receipts are typed in that currency
   with an exchange rate (home per one unit of theirs, from books.fx.rates [{cur, date, rate}] on the document's date, or typed in):
   docToDraft converts every line to home (fxDoc), and the entry keeps e.fx {cur, rate, amt (foreign total, cents), lines (the
   form's lines, in their currency, for editing)}. Previews and PDFs show the foreign amounts (scaled from home by amt / home total).
   Payments from or to them are typed in their currency too, at the rate on the payment date: each document is settled at its own
   home value (in full, its open home balance; in part, in proportion), the bank gets the foreign amount at today's rate, and the
   difference is a realized exchange gain or loss (fxGainAcct). Open documents can be revalued at a period end (fxRevalue): an
   entry moves each one's home balance to the new rate, against unrealized gain or loss, and reverses itself the next day (revAuto),
   so payments still settle at the document's own rate. */
const fxSet = () => books.fx || (books.fx = {rates:[]});
const fxHome = () => curCode();
const fxCurOf = pid => { const p = partyById(pid), c = p && p.cur; return c && c !== (books.currency || "USD") ? c : ""; };
const fxCurs = () => [...new Set([...fxSet().rates.map(r => r.cur), ...(books.parties || []).map(p => p.cur).filter(Boolean)])].filter(c => c !== (books.currency || "USD")).sort();
// Home per one foreign unit on a date: the latest rate on or before it, or the earliest after; 0 when there's none.
function fxRate(cur, date){
  const list = fxSet().rates.filter(r => r.cur === cur).sort((a, b) => a.date.localeCompare(b.date));
  if (!list.length) return 0;
  let best = list[0]; for (const r of list) if (r.date <= date) best = r;
  return best.rate;
}
const fxParse = s => { const n = Number(String(s ?? "").replace(/,/g, "").trim()); return isFinite(n) && n > 0 ? n : 0; };
const fxAcct = () => books.accounts.find(a => a.fxg && !a.header) || Object.assign(acctEnsure("Foreign exchange gain or loss", "income-oth"), {fxg:true});
const fxFmt = (cur, c) => `${cur} ${NF.format(c / 100)}`;
/* ----- Documents ----- */
// Keeps the form's currency in step with its customer or vendor.
function fxSyncDoc(D){
  const cur = fxCurOf(D.party);
  if (!cur){ delete D.fx; return; }
  if (!D.fx || D.fx.cur !== cur) D.fx = {cur, rate:String(fxRate(cur, D.date || TODAY) || "")};
}
// Converts a document draft built in the foreign currency to home amounts, in place. Returns a problem, or "".
function fxDoc(D, draft, total){
  if (!D.fx) return "";
  const rate = fxParse(D.fx.rate); if (!rate) return `Enter the exchange rate: how many ${fxHome()} one ${D.fx.cur} is worth.`;
  const conv = s => { const v = parseAmt(s); return isNaN(v) || !v ? s : centsToInput(Math.round(v * rate)); };
  let ctrl = null, sum = 0;
  for (const l of draft.lines){
    if (l.manualAmt && subOf(l.a) || (D.kind === "sr" && l.a === D.srA && l.manualAmt)){ ctrl = l; continue; }
    l.d = conv(l.d); l.c = conv(l.c); sum += (parseAmt(l.d) || 0) - (parseAmt(l.c) || 0);
  }
  for (const it of draft.items || []){
    const p = parseAmt(it.p), q = parseQty(it.q); if (isNaN(p)) continue;
    const hp = Math.round(p * rate); it.p = String(hp / 100);
    const amt = Math.round(q * hp), debit = D.kind === "ap" || D.kind === "cn";
    sum += debit ? amt : -amt;
  }
  if (ctrl){ ctrl.d = sum < 0 ? centsToInput(-sum) : ""; ctrl.c = sum > 0 ? centsToInput(sum) : ""; }
  draft.fx = {cur:D.fx.cur, rate, amt:total, lines:D.lines.filter(r => String(r.t).trim() || r.a || String(r.p).trim()).map(r => ({...r}))};
  return "";
}
function fxRateHtml(D){
  if (!D.fx) return "";
  return `<div class="row" style="margin:8px 0 0;align-items:end"><label style="max-width:20em"><span class="lbl">Exchange rate${REQ}</span><input data-dfx="rate" inputmode="decimal" value="${esc(D.fx.rate)}" placeholder="0.0000"></label>
    <span class="hint" style="padding-bottom:8px">${fxHome()} per 1 ${esc(D.fx.cur)}. Amounts on this ${esc(DOC_KINDS[D.kind].short.toLowerCase())} are in ${esc(D.fx.cur)}.</span>${fxRate(D.fx.cur, D.date) && fxParse(D.fx.rate) !== fxRate(D.fx.cur, D.date) ? `<button class="linkish" data-act="fx-doc-rate" style="padding-bottom:8px">Use the rate for ${fmtDate(D.date, true)}: ${fxRate(D.fx.cur, D.date)}</button>` : ""}</div>`;
}
function fxDocHtml(D, chk){
  if (!D.fx || !chk || !chk.total) return "";
  const r = fxParse(D.fx.rate); if (!r) return `<p class="msg bad" style="margin:6px 0 0">Enter the exchange rate for ${esc(D.fx.cur)}.</p>`;
  return `<p class="hint" style="margin:6px 4px 0;text-align:right">${fxFmt(D.fx.cur, chk.total)} at ${r} = ${fxFmt(fxHome(), Math.round(chk.total * r))} in the books</p>`;
}
// Opening a saved document for editing puts back its lines in the foreign currency.
function fxDocFromEntry(D, e){
  if (!e.fx) return D;
  D.fx = {cur:e.fx.cur, rate:String(e.fx.rate)};
  if (Array.isArray(e.fx.lines) && e.fx.lines.length){ D.lines = e.fx.lines.map(r => ({...r})); D.lines.push(blankDocLine(D.lines[D.lines.length - 1] || D)); }
  return D;
}
// The document's foreign total and home total, from its entry.
function fxDocTotals(e){
  if (!e || !e.fx) return null;
  const k = docOf(e); if (!k) return null;
  const home = e.sr ? srTotal(e) : Math.abs(e.lines.filter(l => subOf(l.a) === k.kind).reduce((t, l) => t + l.d - l.c, 0));
  return {cur:e.fx.cur, fx:e.fx.amt, home};
}
/* ----- Previews and PDFs ----- */
let FX_CUR = "";
{
  const dvd = docViewData;
  docViewData = function(id){
    const V = dvd(id); if (!V || !V.e.fx) return V;
    const t = fxDocTotals(V.e); if (!t || !t.home) return V;
    const f = t.fx / t.home, sc = c => Math.round(c * f);
    V.lines = V.lines.map(l => ({...l, amt:sc(l.amt), price:l.price ? NF.format(sc(Math.round(parseFloat(String(l.price).replace(/,/g, "")) * 100)) / 100) : l.price}));
    V.taxes = V.taxes.map(([k, v]) => [k, sc(v)]); V.tt = sc(V.tt); V.total = t.fx; V.open = sc(V.open); if (V.row) V.row = {...V.row, open:sc(V.row.open)};
    V.fxCur = t.cur; V.meta = [...V.meta, ["Currency", t.cur]];
    return V;
  };
  const dph = docPaperHtml;
  docPaperHtml = function(V){ const keep = FX_CUR; FX_CUR = V && V.fxCur || ""; try { return dph(V); } finally { FX_CUR = keep; } };
  const dv = docView;
  docView = function(id){ const e = books.entries.find(x => x.id === id), keep = FX_CUR; FX_CUR = e && e.fx ? e.fx.cur : ""; try { return dv(id); } finally { FX_CUR = keep; } };
}
/* ----- Payments ----- */
// Open documents shown in a payment form, in the party's currency when they deal in one.
function fxItems(c, items){
  if (!c || !c.fx) return items;
  return items.map(o => {
    const e = books.entries.find(x => sameDoc(x, c.kind, o.no, c.pid)), t = fxDocTotals(e);
    if (!t || !t.home) return {...o, fxNone:true};
    return {...o, homeOpen:o.open, homeAmt:o.amt, amt:t.fx, open:Math.round(o.open * t.fx / t.home), ratio:t.home / t.fx};
  });
}
function fxSyncCash(c){
  const cur = fxCurOf(c.pid);
  if (!cur){ delete c.fx; return; }
  if (!c.fx || c.fx.cur !== cur) c.fx = {cur, rate:String(fxRate(cur, c.date || TODAY) || "")};
}
function fxCashField(c){
  if (!c.fx) return "";
  return `<label><span class="lbl">Exchange rate${REQ}</span><input data-cfx="rate" inputmode="decimal" value="${esc(c.fx.rate)}" placeholder="${fxHome()} per 1 ${esc(c.fx.cur)}"></label>
    <p class="hint" style="grid-column:1/-1;margin:0">Amounts here are in ${esc(c.fx.cur)}, at ${fxHome()} ${esc(c.fx.rate || "?")} per ${esc(c.fx.cur)}. Each ${c.kind === "ar" ? "invoice" : "bill"} is settled at its own rate; the difference is posted as an exchange gain or loss.</p>`;
}
// Saves a payment in a foreign currency. Called by cashSave when c.fx is set.
function fxCashSave(){
  const c = ui.cash, t = cashTotals(c), rate = fxParse(c.fx.rate), msg = $("#cash-msg");
  if (cashProblem(c, t)) return;
  if (!rate){ if (msg) msg.textContent = `Enter the exchange rate for ${c.fx.cur}.`; return; }
  const kind = c.kind, ar = kind === "ar", p = partyById(c.pid), ctrlDefault = sortedAccounts().find(a => a.sub === kind && !a.header); if (!ctrlDefault) return;
  const bankId = c.bank === "__uf" ? ufEnsure().id : c.bank, items = new Map(fxItems(c, openInvoices(kind, c.pid)).map(o => [keyOf(o.no), o]));
  const lines = [], side = (amt, x) => ar ? {d:0, c:amt, ...x} : {d:amt, c:0, ...x};
  const bankHome = Math.round(t.amount * rate);
  lines.push(ar ? {a:bankId, d:bankHome, c:0, p:p.id, loc:c.loc, dept:c.dept, fx:t.amount} : {a:bankId, d:0, c:bankHome, p:p.id, loc:c.loc, dept:c.dept, fx:t.amount});
  let ctrlHome = 0;
  for (const [no, v] of Object.entries(c.apply)){
    const fa = parseAmt(v); if (!fa) continue;
    const o = items.get(keyOf(no)); if (!o) continue;
    const home = o.fxNone ? Math.round(fa * rate) : fa >= o.open ? o.homeOpen : Math.round(fa * o.ratio);
    const cl = docCtrlLines(kind, no, p.id).filter(l => (ar ? l.d - l.c : l.c - l.d) > 0), base = cl.reduce((x, l) => x + Math.abs(l.d - l.c), 0);
    if (!cl.length || !base) lines.push(side(home, {a:ctrlDefault.id, p:p.id, inv:no, loc:c.loc, dept:c.dept, fx:fa}));
    else { let left = home; cl.forEach((l, i) => { const part = i === cl.length - 1 ? left : Math.round(home * Math.abs(l.d - l.c) / base); left -= part; if (part) lines.push(side(part, {a:l.a, p:p.id, inv:no, loc:l.loc, dept:l.dept, ...(i === 0 ? {fx:fa} : {})})); }); }
    ctrlHome += home;
  }
  if (t.unapplied){ const h = Math.round(t.unapplied * rate); lines.push(side(h, {a:ctrlDefault.id, p:p.id, loc:c.loc, dept:c.dept, fx:t.unapplied})); ctrlHome += h; }
  // What the bank got (or paid) against the home value settled: a gain on receipts when more came in, on payments when less went out.
  const diff = bankHome - ctrlHome;
  if (diff){ const g = fxAcct(); lines.push(ar ? (diff > 0 ? {a:g.id, d:0, c:diff, loc:c.loc, dept:c.dept, m:`Exchange gain, ${c.fx.cur}`} : {a:g.id, d:-diff, c:0, loc:c.loc, dept:c.dept, m:`Exchange loss, ${c.fx.cur}`})
    : (diff < 0 ? {a:g.id, d:0, c:-diff, loc:c.loc, dept:c.dept, m:`Exchange gain, ${c.fx.cur}`} : {a:g.id, d:diff, c:0, loc:c.loc, dept:c.dept, m:`Exchange loss, ${c.fx.cur}`})); }
  const pairs = icPairs(lines);
  if (pairs.length){ const rec = icAcct("rec"), pay = icAcct("pay"); if (!rec || !pay){ if (msg) msg.textContent = "This payment moves money between locations. Add intercompany accounts on the Accounts tab first."; return; } lines.push(...icLines(pairs, rec.id, pay.id)); }
  for (const l of lines) for (const k of Object.keys(l)) if (l[k] === undefined || l[k] === "") delete l[k];
  const entry = {id:uid(), no:nextJeNo(), date:c.date, memo:c.memo.trim() || (ar ? `Payment from ${p.name}` : `Payment to ${p.name}`), pay:{kind, no:c.no.trim(), ...(c.ref.trim() ? {ref:c.ref.trim()} : {})}, fx:{cur:c.fx.cur, rate, amt:t.amount}, lines, ...(c.att && c.att.length ? {att:c.att} : {})};
  books.entries.push(entry); sortEntries(books.entries);
  const done = `Recorded ${ar ? "receipt" : "payment"} ${entry.pay.no} of ${fxFmt(c.fx.cur, t.amount)} (${fxFmt(fxHome(), bankHome)}) ${ar ? "from" : "to"} ${p.name} as ${entry.no}${diff ? `, with an exchange ${(ar ? diff > 0 : diff < 0) ? "gain" : "loss"} of ${NF.format(Math.abs(diff) / 100)}` : ""}.`;
  ui.cash = null; cashState(kind); ui.cash.done = done;
  persist(); render();
}
/* ----- Revaluation ----- */
// Open foreign documents as of a date, valued at that date's rate (or the typed rates in ui.x.fx.rv).
function fxRevalRows(asOf, rates){
  const out = [];
  for (const sub of ["ar", "ap"]){
    const txns = subTxns(sub, asOf);
    for (const [pid, list] of Object.entries(txns)){
      const cur = fxCurOf(pid); if (!cur) continue;
      const p = partyById(pid), rate = fxParse((rates || {})[cur]) || fxRate(cur, asOf); if (!rate) continue;
      for (const o of ageItems(list, p.terms, asOf).items){
        if (!o.no || !(o.open > 0)) continue;
        const e = books.entries.find(x => sameDoc(x, sub, o.no, pid)), t = fxDocTotals(e); if (!t || !t.home) continue;
        const fo = Math.round(o.open * t.fx / t.home), now = Math.round(fo * rate), diff = now - o.open;
        out.push({sub, p, no:o.no, cur, fo, book:o.open, rate, now, diff, e});
      }
    }
  }
  return out;
}
function fxRevalue(asOf, rates){
  const S = fxState(), rows = fxRevalRows(asOf, rates).filter(r => r.diff);
  if (!rows.length){ S.msg = "Nothing to revalue: no open foreign-currency invoices or bills, or their values haven’t changed."; S.bad = true; render(); return; }
  if (isLocked(asOf) || isLocked(addDays(asOf, 1))){ S.msg = lockErr(isLocked(asOf) ? asOf : addDays(asOf, 1)); S.bad = true; render(); return; }
  if (books.entries.some(e => e.fxr === asOf && !e.revOf)){ S.msg = `Open documents are already revalued as of ${fmtDate(asOf)}. Delete that entry first to do it again.`; S.bad = true; render(); return; }
  const g = fxAcct(), lines = []; let net = 0;
  for (const r of rows){
    const cl = r.e.lines.find(l => subOf(l.a) === r.sub) || {}, loc = cl.loc, dept = cl.dept;
    // Receivables worth more (diff > 0) is a gain; payables worth more is a loss.
    const v = r.sub === "ar" ? r.diff : -r.diff;
    lines.push({a:cl.a, d:v > 0 ? v : 0, c:v < 0 ? -v : 0, p:r.p.id, inv:r.no, loc, dept, m:`Revalued ${r.cur} at ${r.rate}`});
    lines.push({a:g.id, d:v < 0 ? -v : 0, c:v > 0 ? v : 0, loc, dept, m:`Unrealized exchange ${(r.sub === "ar" ? r.diff > 0 : r.diff < 0) ? "gain" : "loss"}, ${r.no}`});
    net += r.sub === "ar" ? r.diff : -r.diff;
  }
  const e = {id:uid(), no:nextJeNo(), date:asOf, memo:`Foreign currency revaluation as of ${fmtDate(asOf)}`, fxr:asOf, lines};
  books.entries.push(e);
  books.entries.push({id:uid(), no:nextJeNo(), date:addDays(asOf, 1), memo:`Reverses the foreign currency revaluation of ${fmtDate(asOf)}`, fxr:asOf, lines:revLines(e), revOf:e.id, revAuto:true});
  sortEntries(books.entries);
  S.msg = `Revalued ${plural(rows.length, "document", "documents")} as of ${fmtDate(asOf)}: an unrealized ${net >= 0 ? "gain" : "loss"} of ${NF.format(Math.abs(net) / 100)}, reversed on ${fmtDate(addDays(asOf, 1))}.`; S.bad = false;
  persist(); render();
}
/* ----- The page ----- */
const fxState = () => (ui.x ||= {}).fx || (ui.x.fx = {cur:"", date:TODAY, rate:"", msg:"", bad:false, asOf:monthMove(monthAt(TODAY), -1).end, rv:{}});
async function fxFetch(){
  const S = fxState(), curs = fxCurs(); if (!curs.length){ S.msg = "Add a currency first: give a customer or vendor one, or add a rate for it."; S.bad = true; render(); return; }
  setStatus("Getting exchange rates…");
  try {
    const r = await fetch(`https://api.frankfurter.app/latest?from=${encodeURIComponent(fxHome())}&to=${curs.map(encodeURIComponent).join(",")}`);
    if (!r.ok) throw new Error(r.status);
    const j = await r.json(), date = j.date || TODAY; let n = 0;
    for (const [cur, per] of Object.entries(j.rates || {})){ if (!(per > 0)) continue; const rate = Math.round(1e6 / per) / 1e6; fxSet().rates = fxSet().rates.filter(x => !(x.cur === cur && x.date === date)); fxSet().rates.push({cur, date, rate, src:"ECB"}); n++; }
    S.msg = n ? `Added ${plural(n, "rate", "rates")} for ${fmtDate(date)} from the European Central Bank.` : "No rates came back for these currencies. Type them in instead."; S.bad = !n;
    setStatus(""); if (n) persist();
  } catch(err){ S.msg = "Couldn’t get rates. Check your internet connection, or type the rates in."; S.bad = true; setStatus(""); }
  render();
}
function renderCurrencies(){
  const S = fxState(), home = fxHome(), curs = fxCurs(), rates = fxSet().rates.slice().sort((a, b) => b.date.localeCompare(a.date) || a.cur.localeCompare(b.cur));
  const parties = sortByName((books.parties || []).filter(p => !p.inactive || p.cur));
  const rows = fxRevalRows(S.asOf, S.rv), net = rows.reduce((t, r) => t + (r.sub === "ar" ? r.diff : -r.diff), 0);
  const curOpts = sel => `<option value="">${esc(home)} (home)</option>` + CURRENCIES.filter(c => c[0] !== home).map(c => `<option value="${c[0]}" ${c[0] === sel ? "selected" : ""}>${esc(c[0])} ${esc(c[1])}</option>`).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Exchange rates</h2>
      <p class="hint" style="margin:0">The books are kept in ${esc(home)}. Each rate says how many ${esc(home)} one unit of the other currency is worth on a date; documents and payments use the latest rate on or before their date, and you can change it on each one.</p>
      <div class="row"><select data-fx="cur" aria-label="Currency"><option value="">Currency</option>${CURRENCIES.filter(c => c[0] !== home).map(c => `<option value="${c[0]}" ${c[0] === S.cur ? "selected" : ""}>${esc(c[0])} ${esc(c[1])}</option>`).join("")}</select>
        ${dateBox(`data-fx="date" aria-label="Date"`, S.date)}<input data-fx="rate" inputmode="decimal" value="${esc(S.rate)}" placeholder="${esc(home)} per 1" aria-label="Rate" style="max-width:9em"><button class="btn" data-act="fx-add">Add rate</button>
        <button class="btn" data-act="fx-fetch" title="Today’s reference rates from the European Central Bank, through frankfurter.app. Only the currency codes are sent.">Get today’s rates</button></div>
      ${rates.length ? `<div class="st-wrap" style="max-height:320px;overflow:auto"><table class="ledger"><thead><tr><th class="l">Currency</th><th>Date</th><th class="amt">${esc(home)} per 1</th><th class="amt">Per 1 ${esc(home)}</th><th></th></tr></thead><tbody>${rates.map(r => `<tr><td class="l">${esc(r.cur)}</td><td>${fmtDate(r.date, true)}</td><td class="amt">${r.rate}</td><td class="amt">${Math.round(1e4 / r.rate) / 1e4}</td><td class="amt"><button class="x" data-act="fx-del" data-cur="${esc(r.cur)}" data-date="${r.date}" aria-label="Delete the ${esc(r.cur)} rate for ${fmtDate(r.date)}">×</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">No rates yet.</p>`}
    </section>
    <section class="panel stack"><h2>Customers and vendors</h2>
      <p class="hint" style="margin:0">Choose the currency each one deals in. Their invoices, bills and payments are then typed in it. Change a currency only before they have documents in it.</p>
      <div class="st-wrap" style="max-height:360px;overflow:auto"><table class="ledger"><thead><tr><th class="l">Name</th><th class="l">Kind</th><th class="l">Currency</th></tr></thead><tbody>${parties.map(p => `<tr><td class="l">${esc(p.name)}</td><td class="l">${p.kind === "customer" ? "Customer" : "Vendor"}</td><td class="l"><select data-fx-party="${p.id}" aria-label="Currency of ${esc(p.name)}">${curOpts(p.cur || "")}</select></td></tr>`).join("")}</tbody></table></div>
    </section>
    <section class="panel stack"><h2>Revalue open invoices and bills</h2>
      <p class="hint" style="margin:0">At a period end, moves the home value of foreign-currency invoices and bills still open to that day’s rate, as an unrealized gain or loss, and reverses it the next day. Payments still settle at each document’s own rate.</p>
      <div class="row"><label>As of${dateBox(`data-fx="asOf"`, S.asOf)}</label>${curs.map(c => `<label>${esc(c)} rate<input data-fx-rv="${esc(c)}" inputmode="decimal" value="${esc(S.rv[c] ?? (fxRate(c, S.asOf) || ""))}" style="max-width:8em"></label>`).join("")}</div>
      ${rows.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Document</th><th class="l">Name</th><th class="amt">Open</th><th class="amt">In the books</th><th class="amt">At the new rate</th><th class="amt">Gain or loss</th></tr></thead><tbody>${rows.map(r => `<tr><td class="l">${r.sub === "ar" ? "Invoice" : "Bill"} ${esc(r.no)}</td><td class="l">${esc(r.p.name)}</td><td class="amt">${esc(fxFmt(r.cur, r.fo))}</td><td class="amt">${money(r.book, false)}</td><td class="amt">${money(r.now, false)}</td><td class="amt">${money(r.sub === "ar" ? r.diff : -r.diff)}</td></tr>`).join("")}
        <tr><td class="l" colspan="5"><strong>Total</strong></td><td class="amt"><strong>${money(net)}</strong></td></tr></tbody></table></div>
        <div><button class="btn primary" data-act="fx-reval">Post the revaluation</button></div>` : `<p class="hint" style="margin:0">No open foreign-currency invoices or bills on that date.</p>`}
    </section>
  </div>`;
}
X.view["currencies"] = renderCurrencies;
X.input.push(t => {
  if (t.dataset.fx){ fxState()[t.dataset.fx] = t.value; return true; }
  if (t.dataset.fxRv){ fxState().rv[t.dataset.fxRv] = t.value; return true; }
  if (t.dataset.dfx && ui.doc && ui.doc.fx){ ui.doc.fx.rate = t.value; docRefresh(); return true; }
  if (t.dataset.cfx && ui.cash && ui.cash.fx){ ui.cash.fx.rate = t.value; updateCashTotals(); return true; }
  return false;
});
X.change.push(t => {
  if (t.dataset.fx){ fxState()[t.dataset.fx] = t.value; if (t.dataset.fx === "asOf"){ fxState().rv = {}; render(); } return true; }
  if (t.dataset.fxRv){ fxState().rv[t.dataset.fxRv] = t.value; render(); return true; }
  if (t.dataset.fxParty){
    const p = partyById(t.dataset.fxParty), S = fxState(); if (!p) return true;
    const used = books.entries.some(e => e.fx && e.lines.some(l => l.p === p.id));
    if (used && (p.cur || "") !== t.value){ S.msg = `${p.name} already has documents in ${p.cur}. Keep the currency, or add a new ${p.kind} for the other currency.`; S.bad = true; render(); return true; }
    if (t.value) p.cur = t.value; else delete p.cur;
    S.msg = t.value ? `${p.name} now deals in ${t.value}.${fxRate(t.value, TODAY) ? "" : ` Add a rate for ${t.value} above.`}` : `${p.name} now deals in ${fxHome()}.`; S.bad = false;
    persist(); render(); return true;
  }
  return false;
});
X.act["fx-add"] = () => {
  const S = fxState(), rate = fxParse(S.rate);
  if (!S.cur) S.msg = "Choose the currency.";
  else if (!S.date) S.msg = "Pick the date.";
  else if (!rate) S.msg = `Enter how many ${fxHome()} one ${S.cur} is worth.`;
  else { fxSet().rates = fxSet().rates.filter(x => !(x.cur === S.cur && x.date === S.date)); fxSet().rates.push({cur:S.cur, date:S.date, rate}); S.msg = `Added ${S.cur} at ${rate} for ${fmtDate(S.date)}.`; S.bad = false; S.rate = ""; persist(); render(); return; }
  S.bad = true; render();
};
X.act["fx-del"] = b => { fxSet().rates = fxSet().rates.filter(x => !(x.cur === b.dataset.cur && x.date === b.dataset.date)); persist(); render(); };
X.act["fx-fetch"] = fxFetch;
X.act["fx-reval"] = () => { const S = fxState(); fxRevalue(S.asOf, S.rv); };
X.act["fx-doc-rate"] = () => { const D = ui.doc; if (D && D.fx){ D.fx.rate = String(fxRate(D.fx.cur, D.date)); render(); } };
