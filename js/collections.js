"use strict";
/* ---------- Collections (Receivables, Collections) ----------
   How fast customers pay, as of today: what's owed and overdue, days sales outstanding (receivables over the last 90 days'
   invoicing, times 90), the average days from invoice to payment for invoices paid in full in the last 12 months (weighted
   by amount; ageItems records the date each was paid, o.paid), overdue receivables at the end of each of the last 12
   periods, and the customers with the most overdue. */
function collData(){
  const per = subTxns("ar", TODAY), yAgo = addDays(TODAY, -365), rows = [];
  let bal = 0, over = 0, wDays = 0, wLate = 0, wAmt = 0;
  for (const p of partiesOf("customer")){
    const txns = per[p.id] || [], r = ageItems(txns, p.terms, TODAY);
    const lateOpen = r.open.filter(o => o.late > 0), overdue = lateOpen.reduce((t, o) => t + o.open, 0);
    let pd = 0, pl = 0, pa = 0;
    for (const o of r.items) if (o.no && o.paid && o.paid >= yAgo && o.amt > 0){ pd += daysBetween(o.date, o.paid) * o.amt; pl += Math.max(0, daysBetween(o.due, o.paid)) * o.amt; pa += o.amt; }
    wDays += pd; wLate += pl; wAmt += pa;
    const pays = txns.filter(t => t.pay && t.amt < 0), last = pays[pays.length - 1] || null;
    bal += r.balance; over += overdue;
    rows.push({p, bal:r.balance, overdue, oldest:lateOpen.reduce((m, o) => Math.max(m, o.late), 0), avg:pa ? Math.round(pd / pa) : null, last,
      worst:[...lateOpen].sort((a, b) => b.late - a.late)[0] || null});
  }
  const from = addDays(TODAY, -89); let sales = 0;
  for (const e of books.entries) if (e.inv && e.inv.kind === "ar" && e.date >= from && e.date <= TODAY) sales += e.lines.filter(l => subOf(l.a) === "ar").reduce((t, l) => t + l.d - l.c, 0);
  const trend = homePeriods().map(x => {
    const d = x.m.end < TODAY ? x.m.end : TODAY; let o = 0, b = 0;
    for (const [pid, txns] of Object.entries(subTxns("ar", d))){ const p = partyById(pid), r = ageItems(txns, p ? p.terms : 30, d); b += r.balance; for (const it of r.open) if (it.late > 0) o += it.open; }
    return {m:x.m, fy:x.fy, d, over:o, bal:b};
  });
  return {rows, bal, over, sales, dso:sales > 0 ? Math.round(bal / sales * 90) : null, avg:wAmt ? Math.round(wDays / wAmt) : null, late:wAmt ? Math.round(wLate / wAmt) : null, trend};
}
function collChart(trend){
  const top = Math.max(1, ...trend.map(t => t.over));
  const mag = Math.pow(10, Math.floor(Math.log10(top / 100))), max = [1, 2, 2.5, 5, 10].map(k => k * mag * 100).find(v => v >= top);
  const axis = c => { const v = c / 100; return v >= 1e6 ? `${+(v/1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v/1e3).toFixed(1)}K` : String(v); };
  const share = t => t.bal > 0 ? `${(t.over / t.bal * 100).toFixed(1)}%` : "–";
  const cols = trend.map((t, i) => {
    const name = `${t.m.label}, ${t.fy.label}`, edge = i < 2 ? " l" : i > trend.length - 3 ? " r" : "";
    return `<button class="hc-col" data-act="coll-aging" data-to="${t.d}" aria-label="${esc(name)}: ${homeNum(t.over)} overdue of ${homeNum(t.bal)} owed. Open the aging as of ${esc(fmtDate(t.d))}.">
      <span class="hc-bars" aria-hidden="true"><span class="hc-bar exp" style="height:${Math.max(0, t.over) / max * 100}%"></span></span>
      <span class="hc-x" aria-hidden="true">${esc(homeShortLabel(t.m))}</span>
      <span class="hc-tip${edge}" aria-hidden="true"><strong>${esc(name)}</strong><span>Overdue<b>${homeNum(t.over)}</b></span><span>Owed to you<b>${homeNum(t.bal)}</b></span><span class="net">Share overdue<b>${share(t)}</b></span></span>
    </button>`;
  }).join("");
  return `<div class="hchart">
      <div class="hc-y" aria-hidden="true"><span style="bottom:100%">${axis(max)}</span><span style="bottom:50%">${axis(max/2)}</span><span style="bottom:0">0</span></div>
      <div class="hc-plot"><i class="hc-grid" style="bottom:100%"></i><i class="hc-grid" style="bottom:50%"></i><i class="hc-grid base" style="bottom:0"></i>${cols}</div>
    </div>
    <details class="hc-table"><summary>Show as a table</summary>
      <table class="home-table"><thead><tr><th>Period end</th><th class="amt">Owed to you</th><th class="amt">Overdue</th><th class="amt">Share overdue</th></tr></thead><tbody>
      ${trend.map(t => `<tr><td>${esc(fmtDate(t.d))}</td><td class="amt">${homeNum(t.bal)}</td><td class="amt">${homeNum(t.over)}</td><td class="amt">${share(t)}</td></tr>`).join("")}</tbody></table>
    </details>`;
}
function renderCollections(){
  const D = collData(), late = D.rows.filter(r => r.overdue > 0).sort((a, b) => b.overdue - a.overdue || b.oldest - a.oldest);
  const N = ui.collAll ? late.length : Math.min(late.length, 10);
  const rows = late.slice(0, N).map(r => {
    const we = r.worst && r.worst.no ? books.entries.find(e => sameDoc(e, "ar", r.worst.no)) : null;
    return `<tr><td class="l"><button class="acct" data-act="party" data-sub="ar" data-id="${r.p.id}">${esc(r.p.name)}</button></td>
      <td class="amt">${money(r.bal)}</td><td class="amt">${money(r.overdue)}</td>
      <td>${stPill(`${r.oldest} ${r.oldest === 1 ? "day" : "days"}`, r.oldest > 60 ? "bad" : "warn")}</td>
      <td class="amt">${r.avg == null ? "–" : `${r.avg} days`}</td>
      <td>${r.last ? `${fmtDate(r.last.date, true)} <span class="hint">${NF.format(-r.last.amt / 100)}</span>` : `<span class="hint">None</span>`}</td>
      <td>${rowMenu(`<button class="btn mini-btn" data-act="prefill" data-kind="pay" data-sub="ar" data-id="${r.p.id}">Record payment</button>`,
        [rmItem("rem-open", r.p.id, "Send reminder"), rmItem("party", r.p.id, "Open ledger", `data-sub="ar"`), rmItem("coll-stmt", r.p.id, "Statement"), we ? rmItem("wo-open", we.id, `Write off ${esc(r.worst.no)}`) : ""], `More actions for ${r.p.name}`)}</td></tr>`;
  }).join("");
  const pctOver = D.bal > 0 ? `${(D.over / D.bal * 100).toFixed(1)}%` : "";
  return `<div class="sub-wrap">
    <section class="panel stack">
      <p class="hint" style="margin:0">As of ${fmtDate(TODAY)}, for all locations and departments. Days sales outstanding is what customers owe divided by the last 90 days of invoicing, times 90: about how many days of sales are waiting to be collected. Average days to pay counts invoices paid in full in the last 12 months, weighted by amount.</p>
      <div class="rec-figs">
        <div><span>Owed to you</span><b>${cur(D.bal)}</b><small>${plural(D.rows.filter(r => r.bal > 0).length, "customer", "customers")}</small></div>
        <div class="${D.over ? "bad" : ""}"><span>Overdue</span><b>${cur(D.over)}</b><small>${D.over ? `${pctOver} of what’s owed` : "Nothing overdue"}</small></div>
        <div><span>Days sales outstanding</span><b>${D.dso == null ? "–" : D.dso}</b><small>${D.dso == null ? "No invoices in the last 90 days" : `On ${cur(D.sales)} invoiced in 90 days`}</small></div>
        <div><span>Average days to pay</span><b>${D.avg == null ? "–" : D.avg}</b><small>${D.avg == null ? "No invoices paid in the last year" : D.late ? `${D.late} ${D.late === 1 ? "day" : "days"} past due on average` : "Paid on time on average"}</small></div>
      </div>
    </section>
    <section class="panel">
      <h2>Overdue at each period end</h2>
      <p class="hint" style="margin:0 0 6px">Select a period to open the aging as of its last day.</p>
      ${collChart(D.trend)}
    </section>
    <section class="panel">
      <h2>Customers with the most overdue <span class="hint">(${late.length})</span></h2>
      ${late.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Customer</th><th class="amt">Owed</th><th class="amt">Overdue</th><th>Oldest overdue</th><th class="amt">Average days to pay</th><th>Last payment</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
        ${late.length > N ? `<div class="more"><button class="btn" data-act="coll-all">Show all (${late.length - N} more)</button></div>` : ""}`
        : emptyState("No customer is overdue", "Every open invoice is within its terms.", "")}
    </section>
  </div>`;
}
