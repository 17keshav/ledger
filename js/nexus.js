"use strict";
/* ---------- Sales tax nexus (Reports, view "tax-nexus"; names prefixed nx) ----------
   Sales shipped to each US state (the ship-to address each invoice, sales receipt and credit note kept, `e.ship`, else the
   customer's: nxState) are measured against that state's economic nexus threshold (NX_RULES: amount in cents, transactions or
   null, "and" when both must be met, window "cal" (this or last calendar year) or "12m" (the last 12 months)). Revenue lines
   count, before tax and less credit notes; transactions are invoices and sales receipts. Marketplace sales (Amazon Seller
   Central, `e.chan.ch` "amazon") are left out unless books.nexus.mkt. books.nexus {reg [states registered], over {state: {amt
   cents, n, and, w}} (your own figures for a state), warn (% of a threshold that warns, default 80), mkt}. States over a
   threshold and not registered are on Home. The rules were checked in December 2026 and change: the page says to confirm them. */
const NX_RULES = {
  AL:[25000000, null, 0, "cal"], AK:[10000000, null, 0, "cal"], AZ:[10000000, null, 0, "cal"], AR:[10000000, 200, 0, "cal"], CA:[50000000, null, 0, "cal"],
  CO:[10000000, null, 0, "cal"], CT:[10000000, 200, 1, "12m"], DC:[10000000, 200, 0, "cal"], FL:[10000000, null, 0, "cal"], GA:[10000000, 200, 0, "cal"],
  HI:[10000000, 200, 0, "cal"], ID:[10000000, null, 0, "cal"], IL:[10000000, null, 0, "12m"], IN:[10000000, null, 0, "cal"], IA:[10000000, null, 0, "cal"],
  KS:[10000000, null, 0, "cal"], KY:[10000000, null, 0, "cal"], LA:[10000000, null, 0, "cal"], ME:[10000000, null, 0, "cal"], MD:[10000000, 200, 0, "cal"],
  MA:[10000000, null, 0, "cal"], MI:[10000000, 200, 0, "cal"], MN:[10000000, 200, 0, "12m"], MS:[25000000, null, 0, "12m"], MO:[10000000, null, 0, "12m"],
  NE:[10000000, 200, 0, "cal"], NV:[10000000, 200, 0, "cal"], NJ:[10000000, 200, 0, "cal"], NM:[10000000, null, 0, "cal"], NY:[50000000, 100, 1, "12m"],
  NC:[10000000, null, 0, "cal"], ND:[10000000, null, 0, "cal"], OH:[10000000, 200, 0, "cal"], OK:[10000000, null, 0, "cal"], PA:[10000000, null, 0, "12m"],
  RI:[10000000, 200, 0, "cal"], SC:[10000000, null, 0, "cal"], SD:[10000000, null, 0, "cal"], TN:[10000000, null, 0, "12m"], TX:[50000000, null, 0, "12m"],
  UT:[10000000, null, 0, "cal"], VT:[10000000, 200, 0, "12m"], VA:[10000000, 200, 0, "cal"], WA:[10000000, null, 0, "cal"], WV:[10000000, 200, 0, "cal"],
  WI:[10000000, null, 0, "cal"], WY:[10000000, null, 0, "cal"]};
const NX_NAMES = {AL:"Alabama", AK:"Alaska", AZ:"Arizona", AR:"Arkansas", CA:"California", CO:"Colorado", CT:"Connecticut", DE:"Delaware", DC:"District of Columbia", FL:"Florida", GA:"Georgia",
  HI:"Hawaii", ID:"Idaho", IL:"Illinois", IN:"Indiana", IA:"Iowa", KS:"Kansas", KY:"Kentucky", LA:"Louisiana", ME:"Maine", MD:"Maryland", MA:"Massachusetts", MI:"Michigan", MN:"Minnesota",
  MS:"Mississippi", MO:"Missouri", MT:"Montana", NE:"Nebraska", NV:"Nevada", NH:"New Hampshire", NJ:"New Jersey", NM:"New Mexico", NY:"New York", NC:"North Carolina", ND:"North Dakota",
  OH:"Ohio", OK:"Oklahoma", OR:"Oregon", PA:"Pennsylvania", RI:"Rhode Island", SC:"South Carolina", SD:"South Dakota", TN:"Tennessee", TX:"Texas", UT:"Utah", VT:"Vermont", VA:"Virginia",
  WA:"Washington", WV:"West Virginia", WI:"Wisconsin", WY:"Wyoming"};
const NX_NONE = ["DE", "MT", "NH", "OR"];   // no statewide sales tax
const nxSet = () => { const s = books.nexus || (books.nexus = {}); s.reg ||= []; s.over ||= {}; if (s.warn == null) s.warn = 80; return s; };
const nxSt = () => ((ui.x ||= {}).nx ||= {open:"", ed:"", show:"sales"});
const NX_BY_NAME = new Map(Object.entries(NX_NAMES).map(([k, n]) => [keyOf(n), k]));
// A state code from what was typed in an address ("CA", "ca", "California"), or "" outside the US.
function nxCode(a){
  if (!a) return ""; const c = keyOf(a.country);
  if (c && !["us", "usa", "united states", "united states of america", "u.s.", "u.s.a."].includes(c)) return "";
  const s = String(a.state || "").trim(); if (!s) return "";
  const up = s.toUpperCase().replace(/\./g, ""); return NX_NAMES[up] ? up : NX_BY_NAME.get(keyOf(s)) || "";
}
function nxState(e){
  if (e.ship) return nxCode(e.ship);
  const src = e.cn && e.lines.map(l => l.src).find(Boolean), inv = src && books.entries.find(x => x.id === src);
  if (inv && inv.ship) return nxCode(inv.ship);
  return nxCode(shipOfParty(shipParty(e)));
}
const nxRule = st => { const o = nxSet().over[st], r = NX_RULES[st]; if (o) return {amt:o.amt, n:o.n ?? null, and:!!o.and, w:o.w || "cal", own:true}; return r ? {amt:r[0], n:r[1], and:!!r[2], w:r[3]} : null; };
// Sales and transactions by state in the windows: this calendar year, last calendar year, the last 12 months.
function nxData(){
  const S = nxSet(), y = TODAY.slice(0, 4), ly = String(+y - 1), t12 = addDays(TODAY, -364), from = `${ly}-01-01` < t12 ? `${ly}-01-01` : t12;
  const m = new Map(), get = st => m.get(st) || (m.set(st, {st, cy:{a:0, n:0}, ly:{a:0, n:0}, t12:{a:0, n:0}, docs:[]}), m.get(st));
  let none = 0;
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > TODAY) break;
    const inv = e.inv && e.inv.kind === "ar", cn = e.cn && e.cn.kind === "ar"; if (!inv && !cn && !e.sr) continue;
    if (!S.mkt && e.chan && e.chan.ch === "amazon") continue;
    let amt = 0; for (const l of e.lines){ const a = acctById(l.a); if (a && baseCat(a.cat) === "income-rev" && !l.tx) amt += l.c - l.d; }
    if (!amt) continue;
    const st = nxState(e); if (!st){ none += amt; continue; }
    const r = get(st), n = cn ? 0 : 1;
    for (const [k, ok] of [["cy", e.date.slice(0, 4) === y], ["ly", e.date.slice(0, 4) === ly], ["t12", e.date >= t12]]) if (ok){ r[k].a += amt; r[k].n += n; }
    if (e.date >= t12 || e.date.slice(0, 4) >= ly) r.docs.push(e);
  }
  const rows = Object.keys(NX_NAMES).map(st => {
    const r = m.get(st) || {st, cy:{a:0, n:0}, ly:{a:0, n:0}, t12:{a:0, n:0}, docs:[]}, R = nxRule(st), reg = S.reg.includes(st);
    if (!R) return {...r, R, reg, status:NX_NONE.includes(st) ? "none" : "under", share:0};
    const test = x => R.n == null ? x.a >= R.amt : R.and ? x.a >= R.amt && x.n > R.n : x.a >= R.amt || x.n >= R.n;
    const share = x => Math.max(x.a / R.amt, R.n == null ? 0 : R.and ? Math.min(x.a / R.amt, x.n / (R.n + 1)) : x.n / R.n);
    const win = R.w === "12m" ? [r.t12] : [r.cy, r.ly], over = win.some(test), sh = R.and ? Math.max(...win.map(x => Math.min(x.a / R.amt, R.n ? x.n / (R.n + 1) : 1))) : Math.max(...win.map(share));
    return {...r, R, reg, over, share:sh, status:reg ? "reg" : over ? "over" : sh * 100 >= S.warn ? "near" : "under"};
  });
  return {rows, none, y, ly, t12};
}
const NX_ST = {over:["Over, not registered", "bad"], near:["Getting close", "warn"], reg:["Registered", "ok"], under:["Under", "muted"], none:["No sales tax", "muted"]};
const nxTest = R => !R ? "–" : `${NF.format(R.amt / 100)}${R.n == null ? "" : ` ${R.and ? "and more than" : "or"} ${R.n} sales`}${R.w === "12m" ? ", 12 months" : ", calendar year"}${R.own ? " (your figures)" : ""}`;
function renderNexus(){
  const S = nxSet(), U = nxSt(), D = nxData(), m = v => money(v, false);
  const order = {over:0, near:1, reg:2, under:3, none:4};
  let rows = D.rows.slice().sort((a, b) => order[a.status] - order[b.status] || b.share - a.share || a.st.localeCompare(b.st));
  if (U.show === "sales") rows = rows.filter(r => r.cy.a || r.ly.a || r.t12.a || r.reg);
  const cnt = k => D.rows.filter(r => r.status === k).length;
  const body = rows.map(r => {
    const open = U.open === r.st, ed = U.ed === r.st, o = S.over[r.st] || {};
    return `<tr><td class="l"><button class="linkish" data-act="nx-open" data-id="${r.st}" aria-expanded="${open}">${esc(NX_NAMES[r.st])}</button></td><td class="l">${stPill(...NX_ST[r.status])}</td>
      <td class="amt">${m(r.cy.a)}</td><td class="amt">${r.cy.n}</td><td class="amt">${m(r.ly.a)}</td><td class="amt">${r.ly.n}</td><td class="amt">${m(r.t12.a)}</td><td class="amt">${r.t12.n}</td>
      <td class="amt">${r.R ? `${Math.round(r.share * 100)}%` : "–"}</td><td class="l">${esc(nxTest(r.R))}</td>
      <td class="l">${r.status === "none" ? "" : `<label class="check"><input type="checkbox" data-nx-reg="${r.st}" ${r.reg ? "checked" : ""}> Registered</label>`}</td>
      <td class="amt">${r.status === "none" ? "" : `<button class="btn mini-btn" data-act="nx-ed" data-id="${r.st}">${ed ? "Done" : "Edit test"}</button>`}</td></tr>
      ${ed ? `<tr><td></td><td colspan="11"><div class="row" style="margin:4px 0">
        <label>Sales threshold<input data-nx-o="amt" data-st="${r.st}" inputmode="decimal" value="${o.amt != null ? esc(centsToInput(o.amt)) : ""}" placeholder="${r.R ? esc(centsToInput(NX_RULES[r.st] ? NX_RULES[r.st][0] : r.R.amt)) : ""}" style="max-width:9em"></label>
        <label>Transactions<input data-nx-o="n" data-st="${r.st}" inputmode="numeric" value="${o.n != null ? esc(o.n) : ""}" placeholder="${NX_RULES[r.st] && NX_RULES[r.st][1] ? NX_RULES[r.st][1] : "None"}" style="max-width:7em"></label>
        <label>Both needed<select data-nx-o="and" data-st="${r.st}"><option value="">Either one</option><option value="1" ${o.and ? "selected" : ""}>Both</option></select></label>
        <label>Measured over<select data-nx-o="w" data-st="${r.st}"><option value="cal">This or last calendar year</option><option value="12m" ${o.w === "12m" ? "selected" : ""}>The last 12 months</option></select></label>
        ${S.over[r.st] ? `<button class="btn mini-btn" data-act="nx-reset" data-id="${r.st}" style="align-self:end">Use the standard test</button>` : ""}</div>
        <p class="hint" style="margin:0">Leave a box blank to use the standard figure. Type the threshold to change any part of it.</p></td></tr>` : ""}
      ${open ? `<tr><td></td><td colspan="11">${nxDocs(r)}</td></tr>` : ""}`; }).join("");
  return `<div class="stack">
    <section class="panel stack">
      <p class="hint" style="margin:0">Once your sales into a state pass its economic nexus threshold, you have to register there and collect its sales tax, even with no office or stock in the state. This counts each invoice, sales receipt and credit note by the address it shipped to: revenue before tax, less credit notes, and the number of invoices and sales receipts. Thresholds are as published in December 2026 and change often, and states differ on whether wholesale (resale) and exempt sales count, so confirm each state you’re near with its department of revenue and type its figures with Edit test. Tick Registered for the states you collect tax in, including your home state. A calendar-year threshold counts this year or last; a 12-month one the last 12 months.</p>
      <div class="row">
        <span>${stPill(`${cnt("over")} over`, cnt("over") ? "bad" : "muted")} ${stPill(`${cnt("near")} getting close`, cnt("near") ? "warn" : "muted")} ${stPill(`${cnt("reg")} registered`, "muted")}</span>
        <label>Show<select data-nx="show"><option value="sales">States with sales or registered</option><option value="all" ${U.show === "all" ? "selected" : ""}>Every state</option></select></label>
        <label>Warn at<input data-nx="warn" inputmode="decimal" value="${esc(S.warn)}" style="max-width:5em"> % of a threshold</label>
        <label class="check" style="align-self:end"><input type="checkbox" data-nx="mkt" ${S.mkt ? "checked" : ""}> Count Amazon marketplace sales</label></div>
      ${D.none ? `<p class="hint" style="margin:0">${m(D.none)} of sales in these dates have no US state on the ship-to address (or ship outside the US) and aren’t counted. Fill in customers’ addresses to count them.</p>` : ""}
      ${rows.length ? "" : `<p class="hint" style="margin:0">No sales shipped to a US state in these dates and no registrations. Choose Every state to see them all.</p>`}
      <div class="st-wrap"><table class="aging nx-grid"><thead><tr><th class="l">State</th><th class="l">Status</th><th class="amt">${D.y} sales</th><th class="amt">${D.y} count</th><th class="amt">${D.ly} sales</th><th class="amt">${D.ly} count</th><th class="amt">Last 12 months</th><th class="amt">12-month count</th><th class="amt">Of threshold</th><th class="l">Threshold</th><th class="l">Registration</th><th class="amt">Test</th></tr></thead><tbody>${body}</tbody></table></div>
    </section></div>`;
}
function nxDocs(r){
  const list = r.docs.slice().reverse().slice(0, 100);
  if (!list.length) return `<p class="hint" style="margin:4px 0">No sales shipped to ${esc(NX_NAMES[r.st])} in these dates.</p>`;
  return `<table class="aging" style="width:auto;margin:4px 0"><thead><tr><th class="l">Document</th><th class="l">Date</th><th class="l">Customer</th><th class="amt">Sales</th></tr></thead><tbody>
    ${list.map(e => { const d = docOf(e), p = shipParty(e), a = e.lines.reduce((t, l) => { const ac = acctById(l.a); return ac && baseCat(ac.cat) === "income-rev" && !l.tx ? t + l.c - l.d : t; }, 0);
      return `<tr><td class="l"><button class="acct" data-act="edit" data-id="${e.id}">${esc(d ? d.no : e.no)}</button></td><td class="l">${esc(fmtDate(e.date))}</td><td class="l">${esc(p ? p.name : "")}</td><td class="amt">${money(a, false)}</td></tr>`; }).join("")}</tbody></table>
    ${r.docs.length > 100 ? `<p class="hint" style="margin:0">The latest 100 of ${r.docs.length}.</p>` : ""}`;
}
let nxKey = "", nxMemo = null;
const nxCached = () => { const k = `${coId}|${books.savedAt}|${books.entries.length}|${TODAY}|${JSON.stringify(books.nexus || {})}`; if (k !== nxKey){ nxKey = k; nxMemo = nxData(); } return nxMemo; };
VIEWS["tax-nexus"] = "Sales tax nexus";
REPORT_DESC["tax-nexus"] = "Sales shipped to each state against its economic nexus threshold, so you know where to register for sales tax before you have to.";
X.view["tax-nexus"] = renderNexus;
X.attention.push(att => { if (!books.entries.length) return; const o = nxCached().rows.filter(r => r.status === "over"); if (o.length) att.push(["go:tax-nexus", `Sales into ${o.length === 1 ? NX_NAMES[o[0].st] : `${o.length} states`} passed the sales tax nexus threshold without a registration`, null]); });
X.act["nx-open"] = b => { const U = nxSt(); U.open = U.open === b.dataset.id ? "" : b.dataset.id; render(); };
X.act["nx-ed"] = b => { const U = nxSt(); U.ed = U.ed === b.dataset.id ? "" : b.dataset.id; render(); };
X.act["nx-reset"] = b => { delete nxSet().over[b.dataset.id]; persist(); render(); };
X.input.push(t => !!(t.dataset.nxO || t.dataset.nx === "warn"));
X.change.push(t => {
  const S = nxSet();
  if (t.dataset.nxReg){ const st = t.dataset.nxReg; S.reg = S.reg.filter(x => x !== st); if (t.checked) S.reg.push(st); S.reg.sort(); persist(); render(); return true; }
  if (t.dataset.nx === "show"){ nxSt().show = t.value; render(); return true; }
  if (t.dataset.nx === "mkt"){ if (t.checked) S.mkt = true; else delete S.mkt; persist(); render(); return true; }
  if (t.dataset.nx === "warn"){ const v = Number(String(t.value).replace(/[%,\s]/g, "")); if (v > 0 && v <= 100){ S.warn = v; persist(); render(); } else { t.classList.add("bad"); setStatus("Type a percentage from 1 to 100, such as 80", true); } return true; }
  if (t.dataset.nxO){
    const st = t.dataset.st, k = t.dataset.nxO, base = NX_RULES[st] || [0, null, 0, "cal"], o = S.over[st] || {amt:base[0], n:base[1], and:!!base[2], w:base[3]};
    if (k === "amt"){ const v = t.value.trim() === "" ? base[0] : parseAmt(t.value); if (!(v > 0)){ t.classList.add("bad"); setStatus("Type the sales threshold as an amount, such as 100,000", true); return true; } o.amt = v; }
    else if (k === "n"){ const v = t.value.trim() === "" ? base[1] : Math.round(+t.value.replace(/,/g, "")); if (v != null && !(v > 0)){ t.classList.add("bad"); setStatus("Type the number of transactions, such as 200, or leave it blank", true); return true; } o.n = v; }
    else if (k === "and") o.and = t.value === "1"; else o.w = t.value === "12m" ? "12m" : "cal";
    const same = o.amt === base[0] && (o.n ?? null) === base[1] && !!o.and === !!base[2] && o.w === base[3];
    if (same) delete S.over[st]; else S.over[st] = o;
    persist(); render(); return true;
  }
  return false;
});
