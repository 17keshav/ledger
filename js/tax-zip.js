"use strict";
/* ---------- Sales tax by ZIP code (Settings, view "tax-zip") ----------
   A rate table uploaded from a CSV, such as Avalara's free tax rate tables by state (State, ZipCode, TaxRegionName,
   EstimatedCombinedRate, StateRate, EstimatedCountyRate, EstimatedCityRate, EstimatedSpecialRate), or any file with a ZIP code
   column and a combined rate or the parts. Rates may be decimals (0.0725) or percentages (7.25).
   books.taxZip {rows {zip5: {st, name, parts [{name, rate %}]}}, file, at}. When a customer has no sales tax rate of their own
   and isn't exempt, defaultTax (wrapped here) uses the rate for their ship-to ZIP code, or bill-to when they ship to the same
   address: a tax rate "zip-<zip>" (flag zip) made the first time it's needed, kept up to date when a new table is uploaded.
   Posted invoices keep the rates they were taxed at. Filing returns isn't done here: the sales tax report shows what's due. */
const tzSet = () => books.taxZip || (books.taxZip = {rows:{}, file:"", at:""});
const tzState = () => (ui.x ||= {}).tz || (ui.x.tz = {q:"", msg:"", bad:false});
const tzZip = s => { const m = String(s || "").match(/\d{5}/); return m ? m[0] : ""; };
const tzPartyZip = p => p ? tzZip((p.ship && p.ship.zip) || (p.bill && p.bill.zip)) : "";
const tzPct = (v, dec) => { const s = String(v ?? "").replace("%", "").trim(); if (s === "") return 0; const n = +s; if (isNaN(n)) return NaN; return Math.round((dec ? n * 100 : n) * 10000) / 10000; };
function tzParse(rows){
  const hi = rows.findIndex(r => r.some(c => String(c).trim())); if (hi < 0) return {rows:{}, probs:["The file is empty."], n:0};
  const H = rows[hi].map(normH), at = (...ns) => ns.map(n => H.indexOf(n)).find(i => i >= 0) ?? -1;
  const C = {zip:at("zipcode", "zip", "postalcode", "zip5"), st:at("state", "statecode"), name:at("taxregionname", "region", "name", "jurisdiction"),
    tot:at("estimatedcombinedrate", "combinedrate", "totalrate", "rate"), s:at("staterate"), c:at("estimatedcountyrate", "countyrate"), y:at("estimatedcityrate", "cityrate"), x:at("estimatedspecialrate", "specialrate", "districtrate")};
  if (C.zip < 0 || (C.tot < 0 && C.s < 0)) return {rows:{}, probs:["This file needs a ZIP code column and a combined rate (or state, county, city and special rates). Avalara’s free rate tables have both."], n:0};
  const rateCols = ["tot", "s", "c", "y", "x"].map(k => C[k]).filter(i => i >= 0), nums = rows.slice(hi + 1).flatMap(r => rateCols.map(i => +String(r[i] ?? "").replace("%", "").trim())).filter(n => !isNaN(n) && n > 0);
  const dec = nums.length > 0 && Math.max(...nums) < 1;
  const out = {}, probs = [];
  rows.slice(hi + 1).forEach((r, i) => {
    if (!r.some(c => String(c).trim())) return;
    const ln = hi + i + 2, zip = tzZip(r[C.zip]); if (!zip){ probs.push(`Row ${ln}: “${r[C.zip]}” isn’t a ZIP code.`); return; }
    const g = k => C[k] < 0 ? 0 : tzPct(r[C[k]], dec), st = C.st < 0 ? "" : String(r[C.st] || "").trim().toUpperCase();
    const parts = [["State", g("s")], ["County", g("c")], ["City", g("y")], ["Special district", g("x")]].filter(([, v]) => v > 0).map(([n, v]) => ({name:`${st ? st + " " : ""}${n}`.trim(), rate:v}));
    if ([g("s"), g("c"), g("y"), g("x"), g("tot")].some(isNaN)){ probs.push(`Row ${ln}: a rate isn’t a number.`); return; }
    const tot = g("tot"), sum = parts.reduce((t, p) => t + p.rate, 0);
    const use = parts.length && (!tot || Math.abs(sum - tot) < 0.01) ? parts : tot ? [{name:`${st ? st + " " : ""}Sales tax`, rate:tot}] : [];
    out[zip] = {st, name:C.name < 0 ? "" : String(r[C.name] || "").trim(), parts:use};
  });
  return {rows:out, probs, n:Object.keys(out).length};
}
// The tax rate for a ZIP code: made, or brought up to date, from the table.
function tzRateId(zip){
  const z = tzSet().rows[zip]; if (!z || !z.parts.length) return "";
  const id = "zip-" + zip, name = `${z.st ? z.st + " " : ""}${zip}${z.name ? " " + z.name : ""}`.trim();
  let r = (books.taxRates ||= []).find(x => x.id === id);
  if (!r){ r = {id, name, parts:z.parts.map(p => ({...p})), acct:taxAcct(), zip:true}; books.taxRates.push(r); }
  return id;
}
// ship: the address typed on the invoice, when it isn't the customer's own.
function tzRateFor(p, ship){
  if (!p || p.kind !== "customer" || p.taxExempt || rateById(p.taxRate)) return "";
  const zip = ship ? tzZip(ship.zip) : tzPartyZip(p); return zip ? tzRateId(zip) : "";
}
const defaultTaxBase = defaultTax;
defaultTax = function(D, r){
  if (!taxDocKind(D.kind) || (D.kind === "cn" && D.apply)) return defaultTaxBase(D, r);
  const z = tzRateFor(partyById(D.party), D.ship); if (!z) return defaultTaxBase(D, r);
  const it = itemFromText(r.t); if (it && it.notTaxable) return "none";
  if (!it){ const a = acctById(r.a); if (!a || CATS[a.cat].t !== "income") return "none"; }
  return z;
};
function tzLoad(rows, name){
  const S = tzState(), P = tzParse(rows);
  if (P.probs.length){ S.msg = `Nothing was loaded. ${P.probs.slice(0, 3).join(" ")}${P.probs.length > 3 ? ` And ${P.probs.length - 3} more problems.` : ""}`; S.bad = true; render(); return; }
  const T = tzSet(); Object.assign(T.rows, P.rows); T.file = name; T.at = TODAY;
  let upd = 0; for (const r of taxRates()) if (r.zip && P.rows[r.id.slice(4)] && P.rows[r.id.slice(4)].parts.length){ r.parts = P.rows[r.id.slice(4)].parts.map(p => ({...p})); upd++; }
  S.msg = `Loaded ${plural(P.n, "ZIP code", "ZIP codes")} from ${name}${upd ? `, and brought ${plural(upd, "rate", "rates")} already in use up to date` : ""}. Invoices to customers in them now fill in their rate.`; S.bad = false;
  persist(); render();
}
function renderTaxZip(){
  const S = tzState(), T = tzSet(), zips = Object.keys(T.rows), q = String(S.q || "").trim();
  const custs = books.parties.filter(p => p.kind === "customer" && !p.inactive).map(p => ({p, zip:tzPartyZip(p)}));
  const covered = custs.filter(c => !c.p.taxExempt && !rateById(c.p.taxRate) && c.zip && T.rows[c.zip]), missing = custs.filter(c => !c.p.taxExempt && !rateById(c.p.taxRate) && c.zip && !T.rows[c.zip]);
  const hits = q ? zips.filter(z => z.startsWith(q.replace(/\D/g, "")) || keyOf(T.rows[z].name).includes(keyOf(q))).slice(0, 50) : [];
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Rate table</h2>
      <p class="hint" style="margin:0">Upload a sales tax rate table by ZIP code, such as Avalara’s free tables (search “Avalara sales tax rate tables”, pick a state, download the CSV). Customers with no rate of their own then get the rate for their ship-to ZIP code on new invoices, split into state, county, city and special parts. Upload more states into the same table, and a new month’s file to update the rates.</p>
      <p style="margin:0">${zips.length ? `${plural(zips.length, "ZIP code", "ZIP codes")} loaded${T.file ? ` from ${esc(T.file)}` : ""}${T.at ? `, ${fmtDate(T.at)}` : ""}.` : "No table loaded yet."}</p>
      <label style="max-width:28em"><span class="lbl">Rate table file</span><input type="file" data-tz-file accept=".csv,.txt" aria-label="Choose a rate table"></label>
      ${zips.length ? `<div class="row"><input data-tz-q value="${esc(q)}" placeholder="Look up a ZIP code or place" aria-label="Look up a ZIP code" style="max-width:18em"><button class="btn danger" data-act="tz-clear">Clear the table</button></div>
      ${hits.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">ZIP code</th><th class="l">Place</th><th class="l">Parts</th><th>Total</th></tr></thead><tbody>${hits.map(z => { const r = T.rows[z]; return `<tr><td class="l">${esc(z)}</td><td class="l">${esc(r.st)} ${esc(r.name)}</td><td class="l">${esc(r.parts.map(p => `${p.name} ${p.rate}%`).join("; "))}</td><td class="amt">${Math.round(r.parts.reduce((t, p) => t + p.rate, 0) * 10000) / 10000}%</td></tr>`; }).join("")}</tbody></table></div>` : q ? `<p class="hint" style="margin:0">No ZIP code matches.</p>` : ""}` : ""}</section>
    <section class="panel stack"><h2>Customers</h2>
      <p style="margin:0">${plural(covered.length, "customer gets", "customers get")} a rate from the table.${missing.length ? ` ${plural(missing.length, "customer’s ZIP code isn’t", "customers’ ZIP codes aren’t")} in it, so ${missing.length === 1 ? "it uses" : "they use"} the location’s rate: ${missing.slice(0, 12).map(c => `${esc(c.p.name)} (${esc(c.zip)})`).join(", ")}${missing.length > 12 ? ", …" : ""}.` : ""}</p>
      <p class="hint" style="margin:0">A customer’s own sales tax rate, or being exempt, always comes first. Filing and paying returns isn’t done here: the sales tax report under Sales tax shows what’s due for each part.</p></section></div>`;
}
VIEWS["tax-zip"] = "Sales tax by ZIP code";
REPORT_DESC["tax-zip"] = "Upload a rate table by ZIP code, and invoices fill in each customer's rate from their address.";
X.view["tax-zip"] = renderTaxZip;
X.act["tz-clear"] = b => { if (!armed(b)) return; books.taxZip = {rows:{}, file:"", at:""}; const S = tzState(); S.msg = "Cleared the rate table. Rates already made stay, for the invoices that used them."; S.bad = false; persist(); render(); };
let tzTimer = null;
X.input.push(t => { if (t.hasAttribute && t.hasAttribute("data-tz-q")){ tzState().q = t.value; clearTimeout(tzTimer); tzTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-tz-q]", pos); }, 250); return true; } return false; });
X.change.push(t => {
  if (t.hasAttribute("data-tz-file")){ const S = tzState(), file = t.files && t.files[0]; if (file) file.text().then(x => tzLoad(parseDelimited(x), file.name)).catch(() => { S.msg = "Couldn’t read that file. Save it as a CSV and try again."; S.bad = true; render(); }); return true; }
  return false;
});
