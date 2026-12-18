"use strict";
/* ---------- Sales tax ---------- */
// Customer invoices and credit notes can carry sales tax. A rate is made of parts (for example a state, a city and a
// transit authority); each part posts its own line to the rate's liability account, marked tx, so the report can show
// what's due for each part. Revenue lines record the rate they were taxed at in txr ("none" when exempt).
const taxRates = () => (books && books.taxRates) || [];
const rateById = id => id && id !== "none" ? taxRates().find(r => r.id === id) : undefined;
const rateTotal = r => r ? Math.round(r.parts.reduce((t, p) => t + p.rate, 0) * 10000) / 10000 : 0;
const partsText = r => r.parts.map(p => `${p.name} ${p.rate}%`).join("; ");
function parseParts(text, fallback){
  const out = [];
  for (const s of String(text || "").split(/[;\n]+/).map(x => x.trim()).filter(Boolean)){
    const m = s.match(/^(.*?)[\s:]*(\d+(?:\.\d+)?)\s*%?$/); if (!m) return null;
    const rate = +m[2]; if (!(rate >= 0 && rate <= 100)) return null;
    out.push({name:m[1].trim() || fallback || "Sales tax", rate});
  }
  return out.length ? out : null;
}
function taxAcct(){
  let a = postable().find(x => /sales tax/i.test(x.name) && CATS[x.cat].t === "liability" && !x.sub && !x.ic);
  if (!a){ const code = nextCode("liab-op"), parent = books.accounts.find(h => h.header && h.id === "h2000"); a = {id:"a" + code, code, name:"Sales tax payable", cat:"liab-op", ...(parent ? {parent:parent.id} : {})}; if (books.accounts.some(x => x.id === a.id)) a.id = "a" + uid(); books.accounts.push(a); }
  return a.id;
}
const taxDocKind = k => k === "ar" || k === "cn" || k === "sr";
// The rate a line is taxed at when nobody has picked one.
function defaultTax(D, r){
  if (!taxDocKind(D.kind) || !taxRates().length) return "none";
  const p = partyById(D.party), it = itemFromText(r.t);
  if (p && p.taxExempt) return "none";
  if (it && it.notTaxable) return "none";
  if (!it){ const a = acctById(r.a); if (!a || CATS[a.cat].t !== "income") return "none"; }
  if (D.kind === "cn" && D.apply){
    const src = books.entries.find(e => e.inv && e.inv.kind === "ar" && keyOf(e.inv.no) === keyOf(D.apply));
    const l = src && src.lines.find(l => l.txr && (it ? l.item === it.id : l.a === r.a));
    if (l) return rateById(l.txr) ? l.txr : "none";
  }
  if (p && rateById(p.taxRate)) return p.taxRate;
  const loc = locById(r.loc || D.loc); if (loc && rateById(loc.taxRate)) return loc.taxRate;
  return "none";
}
const lineTaxId = (D, r) => { if (!taxDocKind(D.kind)) return "none"; const v = r.tax !== undefined && r.tax !== "" ? r.tax : defaultTax(D, r); return rateById(v) ? v : "none"; };
const taxOptions = sel => sortByName(taxRates()).map(r => `<option value="${r.id}" ${r.id === sel ? "selected" : ""}>${esc(r.name)}</option>`).join("") + `<option value="none" ${sel === "none" ? "selected" : ""}>Exempt</option>`;

function renderSalesTax(){
  const T = ui.tax || (ui.tax = {from:fiscalYearOf(TODAY).months.find(m => TODAY >= m.start && TODAY <= m.end)?.start || TODAY, to:TODAY, loc:"", msg:""});
  const used = new Set(); for (const e of books.entries) for (const l of e.lines){ if (l.tx) used.add(l.tx.r); if (l.txr) used.add(l.txr); }
  for (const x of [...books.locations, ...books.parties]) if (x.taxRate) used.add(x.taxRate);
  const liab = postable().filter(a => CATS[a.cat].t === "liability" && !a.sub && !a.ic);
  const rows = taxRates().map(r => !rowEdOn("tax", r.id) ? `<tr><td>${esc(r.name)}</td><td>${esc(partsText(r))}</td><td class="amt">${rateTotal(r)}%</td>
    <td>${acctById(r.acct) ? esc(acctLabel(acctById(r.acct))) : `<span class="hint">None</span>`}</td>
    ${rowEdCell("tax", r.id, r.name, [used.has(r.id) ? "" : rmItem("tax-del", r.id, "Delete", "", "danger")])}</tr>` : `<tr class="row-ed"><td><input class="nm" data-taxr="name" data-id="${r.id}" value="${esc(r.name)}" aria-label="Name of ${esc(r.name)}"></td>
    <td><input class="nm" data-taxr="parts" data-id="${r.id}" value="${esc(partsText(r))}" aria-label="Parts of ${esc(r.name)}"></td><td class="amt">${rateTotal(r)}%</td>
    <td><select data-taxr="acct" data-id="${r.id}" aria-label="Account for ${esc(r.name)}">${liab.map(a => `<option value="${a.id}" ${a.id === r.acct ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></td>
    ${rowEdCell("tax", r.id, r.name)}</tr>`).join("");
  // Report
  const g = new Map(); let exempt = 0, taxedSales = 0;
  for (const e of books.entries){
    if (e.date < T.from) continue; if (e.date > T.to) break;
    if (!((e.inv && e.inv.kind === "ar") || (e.cn && e.cn.kind === "ar") || e.sr)) continue;
    for (const l of e.lines){
      if (T.loc && l.loc !== T.loc) continue;
      if (l.tx){ const k = l.tx.p + "|" + l.tx.rate, x = g.get(k) || (g.set(k, {p:l.tx.p, rate:l.tx.rate, base:0, tax:0}), g.get(k)), sign = l.c - l.d >= 0 ? 1 : -1; x.base += sign * l.tx.base; x.tax += l.c - l.d; }
      else if (l.txr === "none" && acctById(l.a) && CATS[acctById(l.a).cat].t === "income") exempt += l.c - l.d;
      else if (l.txr && l.txr !== "none") taxedSales += l.c - l.d;
    }
  }
  const parts = [...g.values()].sort((a, b) => b.tax - a.tax), due = parts.reduce((t, x) => t + x.tax, 0);
  const s = sums(d => d <= T.to, true), accts = [...new Set(taxRates().map(r => r.acct))].filter(acctById).map(id => ({a:acctById(id), bal:-(s[id] || 0)}));
  const locSel = `<select data-tx="loc"><option value="">All locations</option>${[...books.locations].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === T.loc ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("")}</select>`;
  return `<div class="stack" style="max-width:1100px;margin:0 auto">
    ${T.msg ? `<p class="msg bad" style="margin:0">${esc(T.msg)}</p>` : ""}
    <section class="panel">
      <h2>Sales tax rates</h2>
      <p class="hint">A rate can be made of parts, separated by semicolons, such as “Texas 6.25; Dallas city 1; DART 1”. Each part is reported separately. Rates in use can’t be deleted.</p>
      ${rows ? `<div class="st-wrap"><table class="accts" style="min-width:760px"><thead><tr><th>Name</th><th>Made up of</th><th class="amt">Rate</th><th>Posts to</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="hint">No rates yet. Add one below.</p>`}
      <div class="addrow"><label class="grow"><span class="lbl">Name${REQ}</span><input id="tx-name" placeholder="For example, TX Dallas 8.25%"></label><label class="grow"><span class="lbl">Made up of${REQ}</span><input id="tx-parts" placeholder="Texas 6.25; Dallas city 1; DART 1"></label><button class="btn primary" data-act="tax-add">Add rate</button></div>
    </section>
    ${taxRates().length ? `<section class="panel">
      <h2>Default rate for each location</h2>
      <p class="hint">Used on invoice lines unless the customer has its own rate or is exempt, or the item isn’t taxable. Mark items on the Inventory tab, and customers on the Receivables tab.</p>
      <table class="accts parties" style="min-width:0"><tbody>${[...books.locations].sort(byCodeStr).map(x => `<tr><td>${esc(dimLabel(x))}</td><td><select data-taxloc="${x.id}" aria-label="Default rate for ${esc(x.name)}"><option value="">No default</option>${sortByName(taxRates()).map(r => `<option value="${r.id}" ${r.id === x.taxRate ? "selected" : ""}>${esc(r.name)}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table>
    </section>` : ""}
    <section class="panel">
      <div class="ent-head"><h2>Sales tax report</h2>${downloads ? `<button class="btn" data-act="tax-csv">Export CSV</button>` : ""}</div>
      <div class="period" style="margin:0 0 10px;max-width:none"><label>From${dateBox(`data-tx="from"`, T.from)}</label><label>To${dateBox(`data-tx="to"`, T.to)}</label><label>Location${locSel}</label></div>
      ${parts.length || exempt ? `<div class="st-wrap"><table class="aging" style="min-width:600px"><thead><tr><th class="l">Part of the rate</th><th>Rate</th><th>Taxable sales</th><th>Tax due</th></tr></thead><tbody>
        ${parts.map(x => `<tr><td class="l">${esc(x.p)}</td><td>${x.rate}%</td><td>${money(x.base, false)}</td><td>${money(x.tax, false)}</td></tr>`).join("")}
        <tr class="tot"><td class="l" colspan="3">Total tax collected</td><td>${money(due, false)}</td></tr></tbody></table></div>
        <p class="hint">Exempt and non-taxable sales in this period: ${NF.format(exempt/100)}. Credit notes reduce the figures.</p>` : `<p class="hint">No taxed or exempt sales in this period. Tax is added on the Invoices &amp; bills tab.</p>`}
      ${accts.length ? `<div class="recon">${accts.map(x => `<div class="fig"><span>${esc(acctLabel(x.a))}, balance on ${fmtDate(T.to)}</span><span>${money(x.bal, false)}</span></div>`).join("")}
        <div class="row" style="margin-left:auto">${accts.filter(x => x.bal > 0).map(x => `<button class="btn" data-act="tax-pay" data-id="${x.a.id}" data-v="${x.bal}">Record payment of ${NF.format(x.bal/100)}</button>`).join("")}</div></div>` : ""}
    </section></div>`;
}

