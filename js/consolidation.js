"use strict";
/* ---------- Consolidation (Reports, Consolidated statements) ----------
   One profit and loss or balance sheet for several companies kept in this browser (the open one and others in the company list,
   read from their saved copies). Accounts are matched across companies by code. books.consol (kept with the open company):
   {cos [company ids], elim [account codes: intercompany balances between the companies, such as "due from" and "due to" or
   intercompany sales and purchases], rates {coId: {close, avg}}}. Eliminated accounts get an Eliminations column that takes
   them out of the consolidated figure; if they don't net to zero across the companies, the report says by how much.
   A company in another currency is translated into this one's: balance sheet amounts at the closing rate, profit and loss at the
   average rate (both typed in, or this company's exchange rates on the To date); the difference lands in equity as the currency
   translation adjustment, so the consolidated balance sheet still balances. Intercompany accounts between locations of one
   company already net to zero and are left out. The fiscal year is the open company's. */
const csSet = () => books.consol || (books.consol = {cos:[], elim:[], rates:{}});
const csState = () => (ui.x ||= {}).cs || (ui.x.cs = {st:"pl"});
const csCatBase = (b, cat) => { const c = (b.categories || []).find(x => x.id === cat); return c ? c.base : cat; };
// Every company this browser has: [{id, name, b (books), cur}], the open one first.
function csCompanies(){
  const out = [{id:coId, name:books.company, b:books, cur:curCode(), open:true}];
  for (const x of (coReg && coReg.list) || []){
    if (x.id === coId) continue;
    const b = lsGet(coLsKey(x.id));
    out.push(validBooks(b) ? {id:x.id, name:b.company || x.name, b, cur:b.currency || "USD"} : {id:x.id, name:x.name, b:null});
  }
  return out;
}
// One company's figures by account code: {code: {name, base, raw}} — balance-sheet accounts as of `to`, P&L accounts from..to.
// Also prior-year and current-year net income (for retained earnings) as of `to`.
function csFigures(b, from, to, fyStart){
  const acc = new Map(b.accounts.filter(a => !a.header && !a.ic).map(a => [a.id, a])), m = new Map();
  let prior = 0, cur = 0;
  for (const e of b.entries){
    if (e.date > to) continue;
    for (const l of e.lines){
      const a = acc.get(l.a); if (!a) continue;
      const base = csCatBase(b, a.cat), def = CATS[base]; if (!def) continue;
      const v = l.d - l.c;
      if (def.pl){ if (e.date < fyStart) prior += v; else cur += v; if (e.date < from) continue; }
      const r = m.get(a.code) || {name:a.name, base, raw:0}; r.raw += v; m.set(a.code, r);
    }
  }
  return {m, prior:-prior, cur:-cur};
}
function csData(st){
  const S = csSet(), all = csCompanies(), chosen = all.filter(c => c.open || (S.cos.includes(c.id) && c.b));
  const from = st === "bs" ? EARLY : ui.from, to = ui.to, fy = fiscalYearOf(to), home = curCode(), elim = new Set(S.elim);
  const cols = chosen.map(c => {
    const f = csFigures(c.b, st === "bs" ? fy.start : ui.from, to, fy.start), rt = S.rates[c.id] || {};
    const close = c.cur === home ? 1 : fxParse(rt.close) || fxRate(c.cur, to), avg = c.cur === home ? 1 : fxParse(rt.avg) || close;
    return {...c, f, close, avg, missing:c.cur !== home && !close};
  });
  const codes = new Map();
  for (const c of cols) for (const [code, r] of c.f.m){ const d = CATS[r.base]; if (!d || (st === "pl" ? !d.pl : !d.bs)) continue; if (!codes.has(code) || c.open) codes.set(code, {code, name:r.name, base:r.base}); }
  const sign = base => debitNormal(base) ? 1 : -1;
  const rows = [...codes.values()].sort((a, b) => a.code.localeCompare(b.code, undefined, {numeric:true})).map(x => {
    const v = cols.map(c => { const r = c.f.m.get(x.code); if (!r) return 0; const rate = CATS[x.base].pl ? c.avg : c.close; return Math.round(sign(x.base) * r.raw * (rate || 0)); });
    const sum = v.reduce((t, y) => t + y, 0), el = elim.has(x.code) ? -sum : 0;
    return {...x, v, el, tot:sum + el};
  });
  // Retained earnings and current-year income per company, translated: prior at the closing rate, the year's at the average.
  const re = cols.map(c => Math.round(c.f.prior * (c.close || 0))), ni = cols.map(c => Math.round(c.f.cur * (c.avg || 0)));
  const elimNet = rows.filter(r => elim.has(r.code)).reduce((t, r) => t + r.v.reduce((x, y) => x + y, 0) * (CATS[r.base].t === "asset" || CATS[r.base].t === "expense" ? 1 : -1), 0);
  return {cols, rows, re, ni, from, to, fy, home, elimNet};
}
function csTable(D, st){
  const n = D.cols.length, td = v => `<td class="amt">${money(v)}</td>`;
  const sec = (label, list, key) => {
    if (!list.length) return {html:"", tot:new Array(n + 2).fill(0)};
    const tot = new Array(n + 2).fill(0);
    const body = list.map(r => { r.v.forEach((v, i) => tot[i] += v); tot[n] += r.el; tot[n + 1] += r.tot; return `<tr><td class="l" style="padding-left:20px">${esc(r.code)} ${esc(r.name)}</td>${r.v.map(td).join("")}${td(r.el)}${td(r.tot)}</tr>`; }).join("");
    return {html:`<tr class="grp"><td class="l" colspan="${n + 3}"><strong>${esc(label)}</strong></td></tr>${body}<tr class="sub"><td class="l">Total ${esc(label.toLowerCase())}</td>${tot.map(td).join("")}</tr>`, tot};
  };
  const by = k => D.rows.filter(r => (CATS[r.base].pl || CATS[r.base].bs) === k);
  const line = (label, arr, strong) => `<tr class="${strong ? "key" : "sub"}"><td class="l">${strong ? `<strong>${esc(label)}</strong>` : esc(label)}</td>${arr.map(v => strong ? `<td class="amt"><strong>${money(v)}</strong></td>` : td(v)).join("")}</tr>`;
  const add = (...xs) => xs[0].map((_, i) => xs.reduce((t, x) => t + x[i], 0)), neg = x => x.map(v => -v);
  let body = "", foot = "";
  if (st === "pl"){
    const rev = sec("Revenue", by("rev")), cogs = sec("Cost of sales", by("cogs")), opex = sec("Operating expenses", by("opex")), oinc = sec("Other income", by("oinc")), oexp = sec("Other expenses", by("oexp"));
    const gp = add(rev.tot, neg(cogs.tot)), op = add(gp, neg(opex.tot)), ni = add(op, oinc.tot, neg(oexp.tot));
    body = rev.html + cogs.html + line("Gross profit", gp) + opex.html + line("Operating income", op) + oinc.html + oexp.html + line("Net income", ni, true);
  } else {
    const ca = sec("Current assets", by("ca")), nca = sec("Non-current assets", by("nca")), cl = sec("Current liabilities", by("cl")), ncl = sec("Long-term liabilities", by("ncl")), eq = sec("Equity", by("eq"));
    const TA = add(ca.tot, nca.tot), TL = add(cl.tot, ncl.tot), re = [...D.re, 0, D.re.reduce((t, v) => t + v, 0)], ni = [...D.ni, 0, D.ni.reduce((t, v) => t + v, 0)];
    const pre = add(TL, eq.tot, re, ni), cta = TA.map((v, i) => v - pre[i]);
    const TE = add(eq.tot, re, ni, cta), TLE = add(TL, TE);
    body = ca.html + nca.html + line("Total assets", TA, true) + cl.html + ncl.html + line("Total liabilities", TL, true) + eq.html + line("Retained earnings, prior years", re) + line(`Net income, ${D.fy.label} to date`, ni)
      + (cta.some(v => v) ? line("Currency translation adjustment", cta) : "") + line("Total equity", TE) + line("Total liabilities and equity", TLE, true);
    if (cta.some((v, i) => v && i < n && D.cols[i].cur === D.home)) foot = `<p class="msg bad" style="margin:8px 0 0">A company’s balance sheet doesn’t balance on its own, so part of the difference shows as a translation adjustment. Check it with the books health check.</p>`;
  }
  return `<div class="st-wrap"><table class="ledger st"><thead><tr><th class="l">Account</th>${D.cols.map(c => `<th class="amt">${esc(c.name)}${c.cur !== D.home ? `<div class="hint">${esc(c.cur)} at ${st === "pl" ? c.avg : c.close}</div>` : ""}</th>`).join("")}<th class="amt">Eliminations</th><th class="amt">Consolidated</th></tr></thead><tbody>${body}</tbody></table></div>${foot}`;
}
function renderConsolidation(){
  const S = csSet(), U = csState(), all = csCompanies(), st = U.st || "pl", D = csData(st);
  const codes = [...new Map(D.cols.flatMap(c => [...c.f.m.entries()].map(([code, r]) => [code, r.name]))).entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, {numeric:true}));
  return `<div class="stack">
    <div class="period">${st === "bs" ? "" : `<label>From${dateBox(`data-p="from"`, ui.from)}</label>`}<label>${st === "bs" ? "As of" : "To"}${dateBox(`data-p="to"`, ui.to)}</label>${fiscalPickers(`data-p="period"`, ui.from, ui.to, st === "bs")}
      <div class="presets"><div class="seg-ctl" role="group" aria-label="Statement">${[["pl", "Profit & loss"], ["bs", "Balance sheet"]].map(([k, l]) => `<button class="btn ${st === k ? "on" : ""}" data-act="cs-st" data-v="${k}" aria-pressed="${st === k}">${l}</button>`).join("")}</div></div></div>
    <section class="panel stack"><h2>Companies</h2>
      <p class="hint" style="margin:0">${esc(books.company)} is always included. Tick the others to add. Companies are read from this browser, so open each one here at least once${typeof dbxOn === "function" && dbxOn() ? " (Dropbox sync keeps them up to date)" : ""}.</p>
      <div class="role-pages">${all.map(c => `<label class="check"><input type="checkbox" data-cs-co="${c.id}" ${c.open || S.cos.includes(c.id) ? "checked" : ""} ${c.open || !c.b ? "disabled" : ""}> ${esc(c.name)}${c.b ? (c.cur !== curCode() ? ` <span class="hint">${esc(c.cur)}</span>` : "") : ` <span class="hint">not in this browser</span>`}</label>`).join("")}</div>
      ${D.cols.filter(c => c.cur !== D.home).map(c => `<div class="row"><span>${esc(c.name)} (${esc(c.cur)} to ${esc(D.home)}):</span><label>Closing rate<input data-cs-rate="${c.id}:close" inputmode="decimal" value="${esc((S.rates[c.id] || {}).close || "")}" placeholder="${fxRate(c.cur, ui.to) || "Rate"}" style="max-width:8em"></label><label>Average rate<input data-cs-rate="${c.id}:avg" inputmode="decimal" value="${esc((S.rates[c.id] || {}).avg || "")}" placeholder="Same as closing" style="max-width:8em"></label>${c.missing ? `<span class="msg bad">Enter a rate.</span>` : ""}</div>`).join("")}
    </section>
    <details class="panel fold" data-fold="cs-elim" ${foldOpen("cs-elim") || !S.elim.length ? "open" : ""}><summary><h2>Eliminations</h2><span class="hint">${S.elim.length ? plural(S.elim.length, "account", "accounts") : "None chosen"}</span></summary>
      <p class="hint">Tick the accounts that hold balances between these companies (due to and due from each other, intercompany sales and purchases, investments in each other). They’re taken out of the consolidated figures.</p>
      <div class="role-pages">${codes.map(([code, name]) => `<label class="check"><input type="checkbox" data-cs-el="${esc(code)}" ${S.elim.includes(code) ? "checked" : ""}> ${esc(code)} ${esc(name)}</label>`).join("")}</div>
    </details>
    ${S.elim.length && D.elimNet ? `<p class="msg bad" style="margin:0">The eliminated accounts don’t cancel out: they’re ${NF.format(Math.abs(D.elimNet) / 100)} apart across the companies. Check that each intercompany amount is in both companies’ books, at the same value.</p>` : ""}
    <section class="panel"><div class="st-head"><h2>Consolidated ${st === "pl" ? "profit and loss" : "balance sheet"}</h2><p class="hint">${st === "pl" ? `${fmtDate(ui.from)} to ${fmtDate(ui.to)}` : `As of ${fmtDate(ui.to)}`}, in ${esc(D.home)}</p></div>${csTable(D, st)}</section>
  </div>`;
}
X.view["consolidation"] = renderConsolidation;
X.act["cs-st"] = b => { csState().st = b.dataset.v; render(); };
X.change.push(t => {
  if (t.dataset.csCo){ const S = csSet(); S.cos = S.cos.filter(x => x !== t.dataset.csCo); if (t.checked) S.cos.push(t.dataset.csCo); persist(); render(); return true; }
  if (t.dataset.csEl){ const S = csSet(); S.elim = S.elim.filter(x => x !== t.dataset.csEl); if (t.checked) S.elim.push(t.dataset.csEl); persist(); render(); return true; }
  if (t.dataset.csRate){ const [id, k] = t.dataset.csRate.split(":"), S = csSet(); (S.rates[id] ||= {})[k] = t.value; persist(); render(); return true; }
  return false;
});
