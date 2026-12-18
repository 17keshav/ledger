"use strict";
/* ---------- Importing customers and vendors ----------
   Imports are the only bulk way in, so they hold the same rules as the New customer and New vendor form:
   a name, terms, an email, a bill to address (street, city, ZIP, country), a channel for customers, and a complete
   ship to address when one is given. All or nothing: one row with a problem stops the whole file.
   Rows whose name is already a customer (or vendor) are skipped, not changed. */
const PI_TYPES = {cust:{kind:"customer", sub:"ar", one:"customer", many:"customers"}, vend:{kind:"vendor", sub:"ap", one:"vendor", many:"vendors"}};
IMP_TYPES.cust = "Customers"; IMP_TYPES.vend = "Vendors";
const PI_HDR = {
  name:["name","customername","vendorname","customer","vendor","supplier","suppliername","company","companyname","businessname","displayname"],
  terms:["terms","paymentterms","netdays","termsdays","termdays"],
  email:["email","emailaddress","mail","billingemail"],
  phone:["phone","telephone","phonenumber","tel","mobile"],
  channel:["channel","saleschannel"],
  limit:["creditlimit","limit"],
  b_street:["billstreet","billtostreet","billingstreet","billingaddress","billaddress","billaddress1","billingaddress1","street","address","address1","addressline1","streetaddress"],
  b_line2:["billline2","billtoline2","billingline2","billaddress2","billingaddress2","address2","addressline2","line2"],
  b_city:["billcity","billtocity","billingcity","city","town"],
  b_state:["billstate","billtostate","billingstate","state","province","region","stateprovince"],
  b_zip:["billzip","billtozip","billingzip","billpostalcode","billingpostalcode","zip","zipcode","postalcode","postcode"],
  b_country:["billcountry","billtocountry","billingcountry","country"],
  s_street:["shipstreet","shiptostreet","shippingstreet","shippingaddress","shipaddress","shipaddress1","shippingaddress1"],
  s_line2:["shipline2","shiptoline2","shippingline2","shipaddress2","shippingaddress2"],
  s_city:["shipcity","shiptocity","shippingcity"],
  s_state:["shipstate","shiptostate","shippingstate"],
  s_zip:["shipzip","shiptozip","shippingzip","shippostalcode","shippingpostalcode"],
  s_country:["shipcountry","shiptocountry","shippingcountry"],
  t1099:["1099","gets1099","t1099","is1099"],
  f1099:["1099form","form1099","1099type"],
  tin:["taxid","tin","ein","ssn","taxnumber"],
};
function piCols(type){
  const c = type === "cust", w = PI_TYPES[type].one;
  return [
    ["*Name", `Required. The ${w}’s name. A name already in your books is skipped, not changed.`],
    ["*Terms", "Required. Days to pay: 0 or “Due upon receipt”, or a number of days up to 365, such as 30 or “Net 30”."],
    ["*Email", "Required. Where invoices, statements and reminders go."],
    ["Phone", "Optional."],
    ...(c ? [["*Channel", "Required. Wholesale or Retail; it picks the royalty rate their sales use."], ["Credit limit", "Optional. An amount; new invoices warn when they would take the balance over it."]] : []),
    ["*Bill street", "Required."], ["Bill line 2", "Optional. Suite, unit or building."], ["*Bill city", "Required."], ["Bill state", "Optional. State, province or region."],
    ["*Bill ZIP", "Required. ZIP or postal code."], ["*Bill country", "Required."],
    ["Ship street", "Optional. Fill in the ship to columns only when goods go somewhere else; then street, city, ZIP and country are required."],
    ["Ship line 2", "Optional."], ["Ship city", "Required with a ship to address."], ["Ship state", "Optional."], ["Ship ZIP", "Required with a ship to address."], ["Ship country", "Required with a ship to address."],
    ...(c ? [] : [["1099", "Optional. Yes if you file a 1099 for them."], ["1099 form", "Optional. NEC (services, the default) or MISC (rent and other)."], ["Tax ID", "Optional. EIN or SSN, for the 1099."]]),
  ];
}
function piTerms(v){
  const s = String(v || "").trim().toLowerCase(); if (!s) return null;
  if (/receipt|immediate|^cod$|on delivery/.test(s)) return 0;
  const m = s.match(/\d+/); if (!m) return NaN;
  const n = Number(m[0]); return Number.isInteger(n) && n >= 0 && n <= 365 ? n : NaN;
}
function piLoad(rows, source){
  const type = imp.type, P = PI_TYPES[type];
  let hm = null;
  for (let h = 0; h < Math.min(rows.length, 10) && !hm; h++){
    const map = {};
    rows[h].forEach((c, i) => { const n = normH(c); for (const [k, list] of Object.entries(PI_HDR)) if (map[k] === undefined && list.includes(n)){ map[k] = i; break; } });
    if (map.name !== undefined && map.email !== undefined && map.terms !== undefined) hm = {h, map};
  }
  if (!hm){ imp = {type, error:`Couldn’t find the required columns. The header row needs Name, Terms, Email${type === "cust" ? ", Channel" : ""}, Bill street, Bill city, Bill ZIP and Bill country. Download the template to see the layout.`}; renderImport(); return; }
  const {h, map} = hm, g = (r, k) => map[k] === undefined ? "" : String(r[map[k]] ?? "").trim();
  const prows = rows.slice(h + 1).map((r, i) => {
    const addr = p => { const a = {}; for (const [k] of ADDR_F){ const v = g(r, p + k); if (v) a[k] = v; } return a; };
    return {row:h + i + 2, name:g(r, "name"), termsRaw:g(r, "terms"), email:g(r, "email"), phone:g(r, "phone"), channel:g(r, "channel"), limitRaw:g(r, "limit"),
      bill:addr("b_"), ship:addr("s_"), t1099:g(r, "t1099"), f1099:g(r, "f1099"), tin:g(r, "tin")};
  }).filter(x => Object.values(x).some(v => typeof v === "string" ? v : v && typeof v === "object" && Object.keys(v).length));
  imp = {type, source, prows, lines:[]};
  renderImport();
}
// Checks every row and gives back the customers or vendors it would add.
function piBuild(){
  const type = imp.type, P = PI_TYPES[type], seen = new Map();
  const have = new Set(partiesOf(P.kind).map(p => keyOf(p.name)));
  for (const x of imp.prows){
    const pr = [], k = keyOf(x.name);
    if (!x.name) pr.push("No name");
    else if (seen.has(k)) pr.push(`The name ${x.name} is also on row ${seen.get(k)}`);
    if (x.name && !seen.has(k)) seen.set(k, x.row);
    x.status = x.name && have.has(k) ? "dup" : "";
    const terms = piTerms(x.termsRaw);
    if (terms === null) pr.push("No terms"); else if (Number.isNaN(terms)) pr.push(`Terms “${x.termsRaw}” aren’t a number of days from 0 to 365`);
    if (!x.email) pr.push("No email"); else if (!emailOk(x.email)) pr.push(`“${x.email}” doesn’t look like an email address`);
    let channel = "";
    if (type === "cust"){ const c = x.channel.toLowerCase(); if (!c) pr.push("No channel: Wholesale or Retail"); else if (/^(retail|rt|r)$/.test(c)) channel = "retail"; else if (!/^(wholesale|ws|w)$/.test(c)) pr.push(`Channel “${x.channel}” isn’t Wholesale or Retail`); }
    let limit = 0;
    if (type === "cust" && x.limitRaw){ limit = parseAmt(x.limitRaw); if (isNaN(limit) || limit < 0){ pr.push(`Credit limit “${x.limitRaw}” isn’t an amount`); limit = 0; } }
    if (addrMissing(x.bill)) pr.push(`The bill to address has no ${addrMissing(x.bill)}`);
    const ship = Object.keys(x.ship).length ? x.ship : null;
    if (ship && addrMissing(ship)) pr.push(`The ship to address has no ${addrMissing(ship)}`);
    let t1099 = false, f1099 = "nec";
    if (type === "vend"){
      const t = x.t1099.toLowerCase(); if (/^(y|yes|true|1|x)$/.test(t)) t1099 = true; else if (t && !/^(n|no|false|0)$/.test(t)) pr.push(`1099 “${x.t1099}” isn’t Yes or No`);
      const f = x.f1099.toLowerCase(); if (/misc/.test(f)) f1099 = "misc"; else if (f && !/nec/.test(f)) pr.push(`1099 form “${x.f1099}” isn’t NEC or MISC`);
    }
    x.probs = pr;
    if (x.status !== "dup") x.status = pr.length ? "bad" : "ok";
    x.party = {id:"", name:x.name, kind:P.kind, terms, email:x.email, ...(x.phone ? {phone:x.phone} : {}), ...(channel ? {channel} : {}), ...(limit ? {limit} : {}),
      bill:x.bill, ...(ship ? {ship} : {}), ...(t1099 ? {t1099:true, f1099} : {}), ...(t1099 && x.tin ? {tin:x.tin} : {})};
  }
  return imp.prows;
}
function piRender(){
  const dlg = $("#import"), type = imp.type, P = PI_TYPES[type], R = piBuild();
  const ok = R.filter(x => x.status === "ok"), dup = R.filter(x => x.status === "dup"), bad = R.filter(x => x.status === "bad");
  const noun = n => n === 1 ? P.one : P.many;
  const pill = x => x.status === "ok" ? `<span class="pill">Ready</span>` : x.status === "dup" ? `<span class="pill dup">Already in your books</span>` : `<span class="pill bad">Problem</span>`;
  const rows = [...bad, ...ok, ...dup].slice(0, 300).map(x => `<tr><td>${pill(x)}</td><td class="amt">${x.row}</td><td>${esc(x.name || "–")}${x.status === "bad" ? `<div class="prob">${esc(x.probs.join(". "))}.</div>` : ""}</td>
    <td>${esc(x.email || "–")}</td><td>${Number.isFinite(x.party.terms) ? esc(termsText(x.party)) : "–"}</td><td>${esc(addrLines(x.bill).join(", ") || "–")}</td></tr>`).join("");
  dlg.innerHTML = `<div class="dlg-head"><h2>Review ${P.many}</h2><button class="btn" data-act="imp-close">Close</button></div><div class="dlg-body" data-step="2">
    <p class="imp-summary">${esc(imp.source)}: ${R.length} ${R.length === 1 ? "row" : "rows"}</p>
    ${bad.length ? `<div class="imp-reject" role="alert"><strong>This file can’t be imported.</strong> ${bad.length} ${bad.length === 1 ? "row has a problem" : "rows have problems"}, and nothing is imported until every one is fixed. Correct the file, then choose it again with “Choose a different file”.
      <ul>${bad.slice(0, 5).map(x => `<li>Row ${x.row}${x.name ? `, ${esc(x.name)}` : ""}: ${esc(x.probs.join(". "))}.</li>`).join("")}</ul>${bad.length > 5 ? `<p style="margin:0">And ${bad.length - 5} more, listed first below.</p>` : ""}${downloads ? `<div class="dlg-actions" style="margin-top:8px"><button class="btn" data-act="imp-probs">Download the problems as CSV</button></div>` : ""}</div>` : ""}
    <p class="hint" style="margin:0">${bad.length ? "" : `${ok.length} ${noun(ok.length)} ready to add. `}${dup.length ? `${dup.length} ${dup.length === 1 ? "is" : "are"} already in your books and will be skipped; nothing about ${dup.length === 1 ? "it" : "them"} is changed.` : ""}</p>
    <div class="st-wrap"><table class="ledger"><thead><tr><th>Status</th><th class="amt">Row</th><th>Name</th><th>Email</th><th>Terms</th><th>Bill to</th></tr></thead><tbody>${rows}</tbody></table></div>
    ${R.length > 300 ? `<p class="hint">Showing the first 300 of ${R.length}.</p>` : ""}
  </div>
  <div class="dlg-foot"><button class="btn" data-act="imp-back">Choose a different file</button>
    <button class="btn primary" data-act="imp-go" ${ok.length && !bad.length ? "" : "disabled"}>${bad.length ? "Fix the file to import" : `Add ${ok.length} ${noun(ok.length)}`}</button></div>`;
}
function piDo(){
  const type = imp.type, P = PI_TYPES[type], R = piBuild(), ok = R.filter(x => x.status === "ok");
  if (!ok.length || R.some(x => x.status === "bad")) return;
  for (const x of ok) books.parties.push({...x.party, id:"p" + uid()});
  const skipped = R.length - ok.length;
  ui.partyMsg = {sub:P.sub, text:`Added ${ok.length} ${ok.length === 1 ? P.one : P.many} from ${imp.source}${skipped ? `; ${skipped} already in your books ${skipped === 1 ? "was" : "were"} skipped` : ""}.`};
  closeDlg("#import"); imp = null; persist();
  ui.subView = {...(ui.subView || {}), [P.sub]:"parties"};
  const v = P.sub === "ar" ? "receivables" : "payables"; if (ui.view === v) render(); else go(v);
}
function piTemplate(type){
  const head = piCols(type).map(c => c[0]), c = type === "cust";
  const rows = c ? [
    ["Maple Street Café", "30", "accounts@maplestreet.example", "555-0142", "Wholesale", "5000", "12 Maple Street", "", "Portland", "OR", "97205", "United States", "", "", "", "", "", ""],
    ["Corner Market", "Due upon receipt", "owner@cornermarket.example", "", "Retail", "", "400 Main Street", "Suite 2", "Salem", "OR", "97301", "United States", "9 Dock Road", "", "Salem", "OR", "97302", "United States"],
  ] : [
    ["Summit Paper Supply", "Net 30", "billing@summitpaper.example", "555-0199", "88 Mill Road", "", "Eugene", "OR", "97401", "United States", "", "", "", "", "", "", "No", "", ""],
    ["Ana Ruiz Design", "15", "ana@ruizdesign.example", "", "7 Oak Court", "", "Bend", "OR", "97701", "United States", "", "", "", "", "", "", "Yes", "NEC", "12-3456789"],
  ];
  saveFile(c ? "customer-import-template.csv" : "vendor-import-template.csv", csvBlob([head, ...rows]));
}
