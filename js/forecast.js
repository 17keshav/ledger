"use strict";
/* ---------- Cash flow forecast ----------
   Thirteen weeks from today, starting from the cash and bank balances. Money comes in when open invoices fall due and goes out when
   open bills fall due; recurring schedules add what they'll create; entries already dated in the future count on their dates.
   ui.fc: {late (days customers pay after the due date), overdue ("now" | "skip"), min (cash to keep, cents), week (index shown in detail)}. */
const FC_WEEKS = 13;
const fcShort = iso => new Date(utc(iso)).toLocaleDateString("en-US", {month:"short", day:"numeric", timeZone:"UTC"});
const fcState = () => ui.fc || (ui.fc = {late:"0", overdue:"now", min:"", week:-1});
const fcCashIds = () => new Set(books.accounts.filter(a => !a.header && baseCat(a.cat) === "asset-cash").map(a => a.id));
// Cash effect of a set of lines: debits to cash accounts in, credits out.
const fcCashOf = (lines, ids) => lines.reduce((t, l) => t + (ids.has(l.a) ? (l.d || 0) - (l.c || 0) : 0), 0);
function fcItems(){
  const S = fcState(), late = Math.max(0, Math.min(365, parseInt(S.late, 10) || 0)), end = addDays(TODAY, 7 * FC_WEEKS - 1), ids = fcCashIds(), out = [];
  const push = (date, kind, label, amt, ref) => { if (amt && date <= end) out.push({date:date < TODAY ? TODAY : date, orig:date, kind, label, amt, ref}); };
  // Open invoices and bills, item by item (including opening balances without a document number).
  for (const sub of ["ar", "ap"]){
    const per = subTxns(sub, "9999-12-31");
    for (const [pid, txns] of Object.entries(per)){
      const p = partyById(pid), r = ageItems(txns, p ? p.terms : 30, TODAY);
      for (const o of r.open){
        let d = sub === "ar" ? addDays(o.due, late) : o.due;
        if (sub === "ar" && o.due < TODAY && S.overdue === "skip") continue;
        push(d, sub === "ar" ? "in" : "out", `${o.no || "Opening balance"}, ${p ? p.name : "no " + SUBS[sub].party.toLowerCase()}${o.due < TODAY ? ` (due ${fmtDate(o.due, true)})` : ""}`, sub === "ar" ? o.open : -o.open, o.no);
      }
    }
  }
  // Recurring schedules: each occurrence not yet created.
  for (const r of recList()){
    for (let k = r.n || 0, guard = 0; guard < 400; k++, guard++){
      const d = recDate(r, k); if (d > end || (r.end && d > r.end)) break;
      if (r.kind === "je"){ const c = fcCashOf(r.src.lines, ids); push(d, "rec", `${r.name} (recurring)`, c); }
      else {
        const amt = r.src.lines.reduce((t, l) => t + (subOf(l.a) === r.kind ? (l.d || 0) - (l.c || 0) : 0), 0);
        const due = addDays(d, Number(r.src.dueDays) || 0);
        push(r.kind === "ar" ? addDays(due, late) : due, "rec", `${r.name} (recurring ${r.kind === "ar" ? "invoice" : "bill"}, made ${fmtDate(d < TODAY ? TODAY : d, true)})`, amt);
      }
    }
  }
  // Entries already in the books with a future date that move cash (scheduled payments, transfers out of the bank).
  for (const e of books.entries){ if (e.date <= TODAY) continue; const c = fcCashOf(e.lines, ids); if (c) push(e.date, "sched", `${e.no}: ${e.memo || "Scheduled entry"}`, c); }
  return out.sort((a, b) => a.date.localeCompare(b.date) || b.amt - a.amt);
}
function fcData(){
  const ids = fcCashIds(), bal = balancesAt(TODAY), open = [...ids].reduce((t, id) => t + (bal[id] || 0), 0);
  const weeks = Array.from({length:FC_WEEKS}, (_, i) => ({i, start:addDays(TODAY, 7 * i), end:addDays(TODAY, 7 * i + 6), inv:0, bill:0, rec:0, sched:0, items:[]}));
  for (const it of fcItems()){
    const w = weeks[Math.floor(daysBetween(TODAY, it.date) / 7)]; if (!w) continue;
    w.items.push(it);
    if (it.kind === "in") w.inv += it.amt; else if (it.kind === "out") w.bill += it.amt; else if (it.kind === "rec") w.rec += it.amt; else w.sched += it.amt;
  }
  let run = open;
  for (const w of weeks){ w.open = run; w.net = w.inv + w.bill + w.rec + w.sched; run += w.net; w.close = run; }
  return {open, weeks, low:weeks.reduce((m, w) => w.close < m.close ? w : m, weeks[0])};
}
function renderForecast(){
  const S = fcState(), D = fcData(), W = D.weeks, min = parseAmt(S.min) || 0;
  const cell = v => `<td class="amt">${v ? money(v, false) : `<span class="hint">–</span>`}</td>`;
  const row = (label, k, cls = "") => `<tr class="${cls}"><td class="l">${label}</td>${W.map(w => cell(w[k])).join("")}<td class="amt">${money(W.reduce((t, w) => t + w[k], 0), false)}</td></tr>`;
  const short = W.filter(w => w.close < min || w.close < 0);
  const head = W.map(w => `<th class="amt"><button class="linkish ${S.week === w.i ? "on" : ""}" data-act="fc-week" data-i="${w.i}" title="${esc(fmtDate(w.start))} to ${esc(fmtDate(w.end))}">${fcShort(w.start)}</button></th>`).join("");
  const sel = S.week >= 0 ? W[S.week] : null, items = sel ? sel.items : W.flatMap(w => w.items);
  const KIND = {in:"Invoice", out:"Bill", rec:"Recurring", sched:"Scheduled"};
  const detail = items.slice(0, 300).map(it => `<tr><td>${fmtDate(it.date, true)}</td><td class="l">${KIND[it.kind]}</td><td class="l">${esc(it.label)}</td><td class="amt">${money(it.amt, false)}</td></tr>`).join("");
  return `<div class="stack" style="max-width:1280px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Cash flow forecast</h2><span class="hint">13 weeks from ${esc(fmtDate(TODAY))}</span><button class="btn" data-act="fc-csv">Download CSV</button></div>
      <p class="hint" style="margin:0">Starts from today’s cash and bank balances. Customers pay open invoices on their due dates, and open bills are paid on theirs. Recurring entries, invoices and bills count when they’re due, and entries already dated in the future count on their dates. Invoices and bills you haven’t entered yet aren’t included.</p>
      <div class="fc-opts">
        <label>Customers pay<span class="fc-inline"><input data-fc="late" inputmode="numeric" value="${esc(S.late)}" aria-label="Days after the due date customers pay"> days after the due date</span></label>
        <label>Overdue invoices<select data-fc="overdue"><option value="now" ${S.overdue === "now" ? "selected" : ""}>Expect them this week</option><option value="skip" ${S.overdue === "skip" ? "selected" : ""}>Leave them out</option></select></label>
        <label>Keep at least<input data-fc="min" class="amt" inputmode="decimal" value="${esc(S.min)}" placeholder="0.00" aria-label="Cash to keep on hand"></label>
      </div>
      <div class="fc-sum">
        <div><span class="hint">Cash today</span><b>${money(D.open, false)}</b></div>
        <div><span class="hint">In 13 weeks</span><b>${money(W[W.length - 1].close, false)}</b></div>
        <div class="${D.low.close < min || D.low.close < 0 ? "bad" : ""}"><span class="hint">Lowest, week of ${esc(fmtDate(D.low.start, true))}</span><b>${money(D.low.close, false)}</b></div>
      </div>
      ${short.length ? `<p class="msg bad" style="margin:0">Cash falls ${short.some(w => w.close < 0) ? "below zero" : `below ${NF.format(min/100)}`} in the week of ${esc(fmtDate(short[0].start))}. Collect overdue invoices, move bill payments, or arrange funding before then.</p>` : ""}
      <div class="st-wrap"><table class="ledger fc-table"><thead><tr><th class="l">Week starting</th>${head}<th class="amt">Total</th></tr></thead><tbody>
        <tr class="fc-open"><td class="l">Opening cash</td>${W.map(w => `<td class="amt">${money(w.open, false)}</td>`).join("")}<td></td></tr>
        ${row("Customer invoices", "inv")}${row("Bills", "bill")}${row("Recurring", "rec")}${row("Scheduled entries", "sched")}
        ${row("Net change", "net", "fc-net")}
        <tr class="fc-close"><td class="l"><strong>Closing cash</strong></td>${W.map(w => `<td class="amt ${w.close < min || w.close < 0 ? "neg" : ""}"><strong>${money(w.close, false)}</strong></td>`).join("")}<td></td></tr>
      </tbody></table></div>
    </section>
    <section class="panel stack">
      <div class="ent-head"><h2>${sel ? `Week of ${esc(fmtDate(sel.start))}` : "Everything in the forecast"} <span class="hint">(${items.length})</span></h2>${sel ? `<button class="btn" data-act="fc-week" data-i="-1">Show all weeks</button>` : `<span class="hint">Select a week above to see only that week.</span>`}</div>
      ${items.length ? `<div class="st-wrap"><table class="ledger hist"><thead><tr><th>Expected</th><th class="l">Type</th><th class="l">What</th><th class="amt">Amount</th></tr></thead><tbody>${detail}</tbody></table></div>${items.length > 300 ? `<p class="hint">Showing the first 300. Download the CSV for all of them.</p>` : ""}` : `<p class="hint">Nothing expected ${sel ? "this week" : "in the next 13 weeks"}.</p>`}
    </section></div>`;
}
function fcCsv(){
  const D = fcData(), W = D.weeks, c = v => (v / 100).toFixed(2);
  const rows = [["Week starting", ...W.map(w => w.start)], ["Opening cash", ...W.map(w => c(w.open))], ["Customer invoices", ...W.map(w => c(w.inv))], ["Bills", ...W.map(w => c(w.bill))],
    ["Recurring", ...W.map(w => c(w.rec))], ["Scheduled entries", ...W.map(w => c(w.sched))], ["Net change", ...W.map(w => c(w.net))], ["Closing cash", ...W.map(w => c(w.close))], [],
    ["Expected", "Type", "What", "Amount"], ...W.flatMap(w => w.items).map(it => [it.date, {in:"Invoice", out:"Bill", rec:"Recurring", sched:"Scheduled"}[it.kind], it.label, c(it.amt)])];
  saveFile(`cash-flow-forecast-${TODAY}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved cash-flow-forecast-${TODAY}.csv`); });
}
