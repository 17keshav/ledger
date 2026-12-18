"use strict";
/* ---------- Vendor 1099s ----------
   Vendors marked for a 1099 carry t1099: true, f1099 ("nec" for services, "misc" for rent and other) and tin (tax id, optional).
   The report adds up what each vendor was paid from cash and bank accounts in a calendar year. Card and payment-app payments are
   reported by the card company on a 1099-K, so they aren't counted. ui.t99: {year, min}. */
const T99_FORMS = {nec:"1099-NEC", misc:"1099-MISC"};
// The reporting threshold: $600 through 2025; $2,000 for payments made from 2026 (adjusted for inflation after 2026).
const t99Default = y => (Number(y) >= 2026 ? 200000 : 60000);
function t99State(){
  if (!ui.t99){ const y = Number(TODAY.slice(0, 4)), m = Number(TODAY.slice(5, 7)); const year = String(m <= 3 ? y - 1 : y); ui.t99 = {year, min:centsToInput(t99Default(year))}; }
  return ui.t99;
}
// What each vendor was paid from cash and bank accounts in the year: Map(pid -> cents).
function t99Paid(year){
  const ids = fcCashIds(), from = `${year}-01-01`, to = `${year}-12-31`, paid = new Map();
  const add = (pid, v) => paid.set(pid, (paid.get(pid) || 0) + v);
  for (const e of books.entries){
    if (e.date < from || e.date > to || e.cn) continue;
    const out = -fcCashOf(e.lines, ids); if (!out) continue;
    const isV = l => { const p = partyById(l.p); return p && p.kind === "vendor"; };
    // Paying bills: split by the payables lines. Otherwise, the vendor named on the entry's lines.
    let w = new Map();
    for (const l of e.lines) if (isV(l) && subOf(l.a) === "ap") w.set(l.p, (w.get(l.p) || 0) + l.d - l.c);
    if (![...w.values()].some(v => v > 0)){ w = new Map(); for (const l of e.lines) if (isV(l) && !subOf(l.a)) w.set(l.p, (w.get(l.p) || 0) + Math.abs(l.d - l.c)); }
    const list = [...w.entries()].filter(([, v]) => v > 0), tot = list.reduce((t, [, v]) => t + v, 0); if (!tot) continue;
    let left = out;
    list.forEach(([pid, v], i) => { const share = i === list.length - 1 ? left : Math.round(out * v / tot); left -= share; add(pid, share); });
  }
  return paid;
}
const tinMask = t => { const d = String(t || "").replace(/\D/g, ""); return d.length >= 4 ? `•••••${d.slice(-4)}` : ""; };
function t99Rows(){
  const S = t99State(), paid = t99Paid(S.year), min = parseAmt(S.min) || 0;
  const vendors = partiesOf("vendor");
  const marked = vendors.filter(p => p.t1099).map(p => {
    const amt = paid.get(p.id) || 0, miss = [];
    if (amt >= min){ if (!p.tin) miss.push("tax ID"); if (!addrLines(p.bill).length) miss.push("address"); }
    return {p, amt, need:amt >= min && amt > 0, miss};
  });
  const others = vendors.filter(p => !p.t1099 && (paid.get(p.id) || 0) >= min && min > 0).map(p => ({p, amt:paid.get(p.id)}));
  return {marked, others, min};
}
function renderT1099(){
  const S = t99State(), R = t99Rows(), years = new Set([S.year, TODAY.slice(0, 4)]);
  for (const e of books.entries) years.add(e.date.slice(0, 4));
  const need = R.marked.filter(r => r.need), total = need.reduce((t, r) => t + r.amt, 0);
  const rows = R.marked.sort((a, b) => b.amt - a.amt).map(r => `<tr class="${r.need ? "" : "zero"}"><td class="l"><button class="acct" data-act="party" data-sub="ap" data-id="${r.p.id}">${esc(r.p.name)}</button></td>
      <td>${T99_FORMS[r.p.f1099 || "nec"]}</td><td>${r.p.tin ? esc(tinMask(r.p.tin)) : `<span class="hint">None</span>`}</td>
      <td class="l">${addrLines(r.p.bill).length ? esc(addrLines(r.p.bill).join(", ")) : `<span class="hint">None</span>`}</td><td class="amt">${money(r.amt, false)}</td>
      <td>${r.need ? (r.miss.length ? `<span class="neg">Needs a 1099. Missing ${r.miss.join(" and ")}</span>` : "Needs a 1099") : `<span class="hint">Below ${NF.format(R.min/100)}</span>`}</td></tr>`).join("");
  return `<div class="sub-wrap"><section class="panel stack">
    <div class="ent-head"><h2>1099s for ${esc(S.year)}</h2>
      ${downloads ? `<div class="row"><button class="btn" data-act="t99-csv">Download CSV</button><button class="btn" data-act="t99-xlsx">Download Excel</button></div>` : ""}</div>
    <div class="fc-opts">
      <label>Year<select data-t99="year">${[...years].sort().reverse().map(y => `<option ${y === S.year ? "selected" : ""}>${y}</option>`).join("")}</select></label>
      <label>Threshold<input data-t99="min" class="amt" inputmode="decimal" value="${esc(S.min)}"></label>
    </div>
    <p class="hint" style="margin:0">Vendors marked for a 1099 under Payables, with what you paid them from cash and bank accounts in ${esc(S.year)}. Payments by credit card or through payment apps are reported on a 1099-K by those companies, so they aren’t counted here. The threshold is $600 for payments through 2025 and $2,000 from 2026. Check the IRS instructions for the year you’re filing. Ledger doesn’t file the forms: use these totals with the IRS’s IRIS portal or your filing service.</p>
    ${R.marked.length ? `<p style="margin:0"><strong>${plural(need.length, "vendor needs", "vendors need")} a 1099</strong>, ${NF.format(total/100)} in all.</p>
      <div class="st-wrap"><table class="ledger hist"><thead><tr><th class="l">Vendor</th><th>Form</th><th>Tax ID</th><th class="l">Address</th><th class="amt">Paid in ${esc(S.year)}</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="hint">No vendors are marked for a 1099 yet. Tick the 1099 box for each contractor or landlord in the vendor list on Payables, Aging and bills.</p>`}
    ${R.others.length ? `<div class="hint fa-check"><strong>Check these vendors.</strong> They were paid ${NF.format(R.min/100)} or more in ${esc(S.year)} but aren’t marked for a 1099: ${R.others.map(r => `${esc(r.p.name)} (${NF.format(r.amt/100)})`).join(", ")}. Corporations and suppliers of goods usually don’t need one; individuals, partnerships and LLCs paid for services or rent usually do.</div>` : ""}
  </section></div>`;
}
function t99Table(){
  const S = t99State(), R = t99Rows();
  return [["Vendor", "Form", "Tax ID", "Address", "Email", `Paid in ${S.year}`, "Needs a 1099", "Missing"],
    ...R.marked.sort((a, b) => b.amt - a.amt).map(r => [r.p.name, T99_FORMS[r.p.f1099 || "nec"], r.p.tin || "", addrLines(r.p.bill).join(", "), r.p.email || "", (r.amt/100).toFixed(2), r.need ? "Yes" : "No", r.miss.join(", ")])];
}
function t99Download(kind){
  const S = t99State(), rows = t99Table(), name = `1099-vendors-${S.year}`;
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:`1099s ${S.year}`, rows, widths:[30, 11, 14, 44, 26, 14, 12, 18]}]);
}
