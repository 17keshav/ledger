"use strict";
/* ---------- Royalty report (Reports) ----------
   What is owed to each licensor for sales of licensed items in the dates: net sales (invoice sales lines less credit-note returns,
   l.c - l.d on lines with an item and l.sq) times the item's wholesale royalty rate, or its retail rate when the customer's
   sales channel is Retail (party.channel). Each sale uses the terms it was made under (licTermsOn: the item's royalty history).
   Booking: royBook() posts a bill to the licensor's vendor dated the end date, for royalties earned in the dates less those already
   booked in them (entries with e.roy {lic, from, to, short?, fy?}), plus, once the licensor's year is over (royYear: fiscal, calendar or contract, L.yr and L.ym), any
   shortfall below its yearly minimum (L.mg). Whatever is left of the licensor's advance (L.adv, less what earlier royalty entries recouped)
   is used up first, as a credit to Prepaid royalties; only the rest goes to Payables.
   ui.roy: {from, to, licensor ("" = all), detail (show invoice lines), msg}. books.roySet: {exp, pre, loc, dept}. */
const royState = () => ui.roy || (ui.roy = {from:fiscalYearOf(TODAY).start, to:TODAY, licensor:"", detail:false, msg:null});
const roySet = () => books.roySet || (books.roySet = {});
const ROY_CH = {ws:"Wholesale", rt:"Retail"};
const acT = a => (CATS[baseCat(a.cat)] || {}).t;
// The invoice a credit note or reversal undoes: the entry a reversal reverses, or the invoice a credit note is costed from or
// applied to. Returns and allowances are priced at that invoice's terms (licensor, rates) rather than the credit note's date.
function roySrc(e, byNo){
  if (e.revOf) return books.entries.find(x => x.id === e.revOf) || null;
  if (!e.cn || e.cn.kind !== "ar") return null;
  const id = (e.lines.find(l => l.src) || {}).src; if (id){ const s = books.entries.find(x => x.id === id); if (s) return s; }
  const no = (e.lines.find(l => l.inv && subOf(l.a) === "ar") || {}).inv;
  return no ? byNo.get(keyOf(no)) || null : null;
}
// Every licensed sale in the dates: [{e, x, cust, ch, lic, rate, q, net, src?, allow?}]. Returns (credit note lines with items)
// count as negative sales; credit notes with only account lines (allowances, discounts) count too for licensors with allow,
// spread over the licensed lines of the invoice they're applied to by each line's share of its revenue.
// A sale's channel: "rt" (retail and online: a Retail customer, Shopify or Amazon Seller Central, or a sales receipt with no
// customer) or "ws" (wholesale: everyone else). A return takes the channel of the sale it undoes.
const ECOM_CH = ["shopify", "amazon"];
const saleCh = (e, cust) => (cust && cust.channel === "retail") || (e && e.chan && ECOM_CH.includes(e.chan.ch)) || (e && e.sr && !cust) ? "rt" : "ws";
function roySales(from, to){
  const out = [], byNo = new Map();
  for (const e of books.entries) if (e.inv && e.inv.kind === "ar") byNo.set(keyOf(e.inv.no), e);
  const custOf = e => { const ctl = e.lines.find(k => k.p && subOf(k.a) === "ar") || e.lines.find(k => k.p); return ctl ? partyById(ctl.p) || null : null; };
  const row = (e, x, cust, T, q, net, extra) => { const ch = saleCh((extra && extra.src) || e, cust), rate = ch === "rt" ? T.rr : T.wr; out.push({e, x, cust, ch, lic:T.licensor || "No licensor", rate:rate == null || isNaN(rate) ? null : rate, q, net, ...extra}); };
  for (const e of books.entries){
    if (e.date < from) continue;
    if (e.date > to) break;
    const src = e.revOf || e.cn ? roySrc(e, byNo) : null, tDate = src ? src.date : e.date;
    let cust;
    for (const l of e.lines){
      if (!l.item || !l.sq) continue;
      const x = itemById(l.item); if (!x) continue;
      const T = licTermsOn(x, tDate); if (T.lic !== "lic") continue;
      if (cust === undefined) cust = custOf(e);
      row(e, x, cust, T, e.revOf ? -l.sq : l.sq, l.c - l.d, src ? {src} : {});
    }
    // Allowances: income lines with no item on a credit note applied to an invoice.
    if (!e.cn || e.cn.kind !== "ar" || !src || !src.inv) continue;
    const allow = e.lines.filter(l => !l.item && !l.tx && acctById(l.a) && acT(acctById(l.a)) === "income").reduce((t, l) => t + l.d - l.c, 0);
    if (allow <= 0) continue;
    const inc = src.lines.filter(l => !l.tx && acctById(l.a) && acT(acctById(l.a)) === "income"), rev = inc.reduce((t, l) => t + l.c - l.d, 0);
    if (rev <= 0) continue;
    if (cust === undefined) cust = custOf(e);
    for (const l of inc){
      if (!l.item || !(l.sq > 0)) continue;
      const x = itemById(l.item); if (!x) continue;
      const T = licTermsOn(x, src.date); if (T.lic !== "lic" || !royLicRec(T.licensor || "").allow) continue;
      row(e, x, cust, T, 0, -Math.round(allow * (l.c - l.d) / rev), {src, allow:true});
    }
  }
  return out;
}
const royOf = s => s.rate == null ? 0 : Math.round(s.net * s.rate / 100);
function royEarned(lic, from, to){ let t = 0; for (const s of roySales(from, to)) if (keyOf(s.lic) === keyOf(lic)) t += royOf(s); return t; }
// Royalty entries and what each booked: debits in all, the part that was a minimum shortfall, and the part recouped from the advance.
const royEntries = lic => books.entries.filter(e => e.roy && keyOf(e.roy.lic) === keyOf(lic));
// A royalty credit (e.cn, booked when returns leave less earned than booked) counts negative: it debits payables and any advance it puts back.
const royTotal = e => (e.cn ? -1 : 1) * e.lines.reduce((t, l) => t + (l.d || 0), 0);
const royRecouped = e => e.cn ? -e.lines.reduce((t, l) => t + (subOf(l.a) === "ap" ? 0 : l.d || 0), 0) : e.lines.reduce((t, l) => t + (subOf(l.a) === "ap" ? 0 : l.c || 0), 0);
// What royalty bills and credits have put in payables for a licensor, net.
const royApNet = es => es.reduce((t, e) => t + e.lines.reduce((s, l) => s + (subOf(l.a) === "ap" ? (l.c || 0) - (l.d || 0) : 0), 0), 0);
const royLicRec = name => (books.licensors || []).find(L => keyOf(L.name) === keyOf(name)) || {name};
function royVendorFor(name, sameNameOnly){
  const L = royLicRec(name);
  if (!sameNameOnly && partyById(L.vendor)) return partyById(L.vendor);
  return partiesOf("vendor").find(p => keyOf(p.name) === keyOf(name)) || null;
}
// The 12 months a licensor's yearly minimum covers, for the year holding a date: {start, end}. L.yr is "cal" (January to December),
// "con" (a contract year starting each year on L.ym, "mm-dd") or absent (your fiscal year).
function royYear(L, iso){
  if (L.yr !== "cal" && L.yr !== "con"){ const f = fiscalYearOf(iso); return {start:f.start, end:f.end}; }
  const md = L.yr === "con" ? L.ym || "01-01" : "01-01", y = +iso.slice(0, 4), s = iso.slice(5) >= md ? y : y - 1;
  return {start:`${s}-${md}`, end:addDays(`${s + 1}-${md}`, -1)};
}
const ROY_MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const royMonthDays = m => [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
function royYearText(L){
  if (L.yr === "cal") return "Calendar year";
  if (L.yr !== "con") return "Fiscal year";
  const [m, d] = (L.ym || "01-01").split("-").map(Number); return `Contract year from ${ROY_MON[m - 1]} ${d}`;
}
// The year whose shortfall booking these dates would add: the latest one that is over and ends within them, while the license
// ran (its start and end dates, when set).
function royYearDue(L, from, to){
  let y = royYear(L, to); if (y.end > to) y = royYear(L, addDays(y.start, -1));
  return y.end >= from && y.end < TODAY && !(L.start && y.end < L.start) && !(L.end && y.start > L.end) ? y : null;
}
// What booking would post for one licensor, for the report's dates.
function royPlan(name, from, to, earned){
  const L = royLicRec(name), es = royEntries(name);
  // A royalty entry counts for the period it covers (e.roy.to), whatever date it was posted on.
  const rto = e => (e.roy && e.roy.to) || e.date;
  const bookedEs = es.filter(e => rto(e) >= from && rto(e) <= to), booked = bookedEs.reduce((t, e) => t + royTotal(e) - (e.roy.short || 0), 0);
  const short0 = y => Math.max(0, L.mg - royEarned(name, y.start, y.end)), booked0 = y => es.filter(e => e.roy.fy && e.roy.fy >= y.start && e.roy.fy <= y.end).reduce((t, e) => t + (e.roy.short || 0), 0);
  const cur = royYear(L, to), dueY = L.mg > 0 ? royYearDue(L, from, to) : null, short = dueY ? Math.max(0, short0(dueY) - booked0(dueY)) : 0;
  // Shown: the year whose shortfall is due, or once that is settled how the year under way is going.
  const fy = dueY && (short || dueY.start === cur.start) ? dueY : cur, yearOver = !!dueY && fy === dueY;
  const fyEarned = L.mg > 0 ? royEarned(name, fy.start, fy.end) : 0, shortAll = L.mg > 0 ? Math.max(0, L.mg - fyEarned) : 0;
  const recAll = es.reduce((t, e) => t + royRecouped(e), 0), advLeft = Math.max(0, (L.adv || 0) - recAll);
  // More booked than earned (returns after booking): a credit, taken off what's owed in payables first (the latest royalties,
  // since the advance is used first), the rest put back on the advance.
  const due = earned - booked, net = due + short, amt = Math.max(0, net), rec = Math.min(advLeft, amt), cr = net < 0 ? -net : 0;
  const crPre = cr ? Math.min(Math.max(0, recAll), Math.max(0, cr - Math.max(0, royApNet(es)))) : 0, crAp = cr - crPre;
  return {L, booked, bookedEs, due, short, shortAll, fy, yearOver, fyEarned, advLeft, amt, rec, bill:amt - rec, cr, crAp, crPre};
}
function royData(){
  const S = royState(), from = S.from || "0000-01-01", to = S.to || TODAY;
  const groups = new Map(), T = {q:0, net:0, roy:0}, missing = new Set();
  for (const s of roySales(from, to)){
    if (S.licensor && keyOf(s.lic) !== keyOf(S.licensor)) continue;
    if (s.rate == null) missing.add(s.x.id);
    const g = groups.get(s.lic) || (groups.set(s.lic, {name:s.lic, rows:new Map(), q:0, net:0, roy:0}), groups.get(s.lic));
    const ship = shipOfDoc(s.e, s.cust, s.src), cust = S.byItem ? null : s.cust, key = [s.x.id, s.ch, s.rate, cust ? cust.id : "", S.byItem ? "" : ship].join("|");
    const r = g.rows.get(key) || (g.rows.set(key, {x:s.x, ch:s.ch, rate:s.rate, cust, ship:S.byItem ? "" : ship, q:0, net:0, roy:0, lines:[]}), g.rows.get(key));
    const roy = royOf(s); r.q += s.q; r.net += s.net; r.roy += roy; r.lines.push({e:s.e, cust:s.cust, ship, q:s.q, net:s.net, roy});
  }
  const out = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const g of out){
    g.list = [...g.rows.values()].sort((a, b) => byCodeStr(a.x, b.x) || nameCmp(a.cust ? a.cust.name : "", b.cust ? b.cust.name : "") || nameCmp(a.ship, b.ship) || b.ch.localeCompare(a.ch) || (a.rate ?? -1) - (b.rate ?? -1));
    for (const r of g.list){ g.q += r.q; g.net += r.net; g.roy += r.roy; }
    T.q += g.q; T.net += g.net; T.roy += g.roy;
  }
  // Licensors with a minimum or royalty entries but no sales in the dates still get a booking line.
  const names = new Map(out.map(g => [keyOf(g.name), g]));
  for (const L of licensors()){ const rec = royLicRec(L.name); if (!names.has(keyOf(L.name)) && (!S.licensor || keyOf(S.licensor) === keyOf(L.name)) && (rec.mg > 0 || rec.adv > 0 || royEntries(L.name).length)) names.set(keyOf(L.name), {name:L.name, roy:0}); }
  const plans = [...names.values()].map(g => ({name:g.name, earned:g.roy, ...royPlan(g.name, from, to, g.roy)})).sort((a, b) => a.name.localeCompare(b.name));
  return {from, to, groups:out, T, missing:[...missing].map(itemById), plans};
}
const royDocLabel = e => e.inv ? (e.inv.kind === "ar" ? "Invoice " : "Bill ") + e.inv.no : e.cn ? "Credit note " + e.cn.no : e.no;
function royAccts(){
  const R = roySet(), ok = (id, t) => { const a = acctById(id); return a && !a.header && acT(a) === t ? id : ""; };
  const find = (t, re) => (postable().find(a => acT(a) === t && re.test(a.name)) || {}).id || "";
  return {exp:ok(R.exp, "expense") || find("expense", /royalt/i), pre:ok(R.pre, "asset") || find("asset", /prepaid royalt|royalty advance|advance.*royalt/i)};
}
// The bills and credits behind a licensor's Already booked (S.bk names the licensor). A minimum shortfall on a bill isn't part of it.
function royBookedHtml(D){
  const S = royState(), p = S.bk && D.plans.find(x => keyOf(x.name) === keyOf(S.bk)); if (!p || !p.bookedEs.length) return "";
  const m = v => v ? money(v, false) : "–", rows = p.bookedEs.map(e => ({e, all:royTotal(e), rec:royRecouped(e), short:e.roy.short || 0})), sum = k => rows.reduce((t, r) => t + r[k], 0);
  return `<div class="stack" id="roy-booked"><div class="ent-head"><h3 style="margin:0">Already booked: ${esc(p.name)}</h3><button class="btn" data-act="roy-booked" data-name="">Close</button></div>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Bill or credit</th><th class="l">Date</th><th class="l">Sales from</th><th class="l">Sales to</th><th class="amt">In payables</th><th class="amt">From advance</th><th class="amt">Less minimum shortfall</th><th class="amt">Already booked</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td class="l"><button class="acct" data-act="edit" data-id="${r.e.id}">${esc(r.e.cn ? "Vendor credit " + r.e.cn.no : r.e.inv ? "Bill " + r.e.inv.no : "Entry " + r.e.no)}</button></td><td class="l">${fmtDate(r.e.date)}</td><td class="l">${r.e.roy.from ? fmtDate(r.e.roy.from) : ""}</td><td class="l">${fmtDate(r.e.roy.to || r.e.date)}</td>
        <td class="amt">${m(r.all - r.rec)}</td><td class="amt">${m(r.rec)}</td><td class="amt">${m(-r.short)}</td><td class="amt">${m(r.all - r.short)}</td></tr>`).join("")}</tbody>
      <tfoot><tr class="tot"><td class="l" colspan="4">Total</td><td class="amt">${m(sum("all") - sum("rec"))}</td><td class="amt">${m(sum("rec"))}</td><td class="amt">${m(-sum("short"))}</td><td class="amt">${money(p.booked, false)}</td></tr></tfoot></table></div></div>`;
}
X.act["roy-booked"] = b => { const S = royState(); S.bk = keyOf(S.bk) === keyOf(b.dataset.name) ? "" : b.dataset.name; render(); const el = document.getElementById("roy-booked"); if (el) el.scrollIntoView({block:"nearest"}); };
function royBookPanel(D){
  const S = royState(), A = royAccts(), R = roySet(), m = v => money(v, false);
  const pick = (k, sel, t, none) => `<select data-royset="${k}"><option value="">${none}</option>${postable().filter(a => acT(a) === t).sort(byCodeStr).map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select>`;
  const dims = (list, sel) => [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const dd = bkDefaultDims(), loc = locById(R.loc) ? R.loc : dd.loc, dept = deptById(R.dept) ? R.dept : dd.dept;
  const rows = D.plans.map(p => {
    const v = royVendorFor(p.name);
    return `<tr><td class="l"><b>${esc(p.name)}</b><div class="hint">${v ? `Bills go to ${esc(v.name)}` : p.bill > 0 || p.crAp > 0 ? `<span class="bad">No vendor named ${esc(p.name)}. Add one under Payables, or pick the vendor under Royalties, Licensors.</span>` : "No vendor set"}</div></td>
      <td class="amt">${m(p.earned)}</td><td class="amt">${p.bookedEs.length ? `<button class="acct" data-act="roy-booked" data-name="${esc(p.name)}" title="The royalty bills and credits behind this" aria-expanded="${keyOf(S.bk) === keyOf(p.name)}">${m(p.booked)}</button>` : m(p.booked)}</td>
      <td class="amt">${p.L.mg > 0 ? `${m(p.short)}<div class="hint">${p.yearOver ? `${m(p.fyEarned)} owed on sales in the year to ${fmtDate(p.fy.end)}, of a minimum of ${m(p.L.mg)}` : `Year to ${fmtDate(p.fy.end)}: ${m(p.fyEarned)} of ${m(p.L.mg)} minimum so far`}</div>` : "–"}</td>
      <td class="amt">${p.L.adv > 0 ? `${m(p.rec)}<div class="hint">${m(p.advLeft)} left</div>` : "–"}</td>
      <td class="amt"><b>${p.cr ? `Credit ${m(p.cr)}` : m(p.bill)}</b>${p.cr ? `<div class="hint">${[p.crAp && `${m(p.crAp)} from ${esc(v ? v.name : p.name)}`, p.crPre && `${m(p.crPre)} back on the advance`].filter(Boolean).join(", ")}</div>` : ""}</td>
      <td>${p.cr ? `<button class="btn" data-act="roy-book" data-name="${esc(p.name)}">Book credit ${m(p.cr)}</button>` : p.amt ? `<button class="btn" data-act="roy-book" data-name="${esc(p.name)}">Book ${m(p.amt)}</button>` : `<span class="hint">Up to date</span>`}</td></tr>`;
  }).join("");
  const n = D.plans.filter(p => p.amt > 0 || p.cr > 0).length;
  return `<section class="panel stack" id="roy-book">
    <div class="ent-head"><h2>Book royalties</h2>${n > 1 ? `<button class="btn primary" data-act="roy-book">Book all (${n})</button>` : ""}</div>
    <p class="hint" style="margin:0">Posts a bill to each licensor, dated the bill date (the end date unless you choose another), for royalties owed on sales in these dates less any already booked in them. When these dates include the last day of a licensor’s year (fiscal, calendar or contract, set under Royalties, Licensors) and that year is over, any shortfall below its yearly minimum is added. Any advance left is used up first, on Prepaid royalties; only the rest goes to Payables. When returns leave less owed than was booked, it posts a vendor credit from the licensor instead, putting back any of the advance the returned royalties used. Set advances, minimums and vendors under Royalties, Licensors. Pay the bills from Payables like any other.</p>
    ${S.msg ? `<p class="msg ${S.msg.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg.text)}</p>` : ""}
    <div class="fc-opts">
      <label>Royalty expense account${pick("exp", A.exp, "expense", "Create Royalty expense")}</label>
      <label>Prepaid royalties account${pick("pre", A.pre, "asset", "Create Prepaid royalties")}</label>
      <label>Location<select data-royset="loc">${dims(books.locations, loc)}</select></label>
      <label>Department<select data-royset="dept">${dims(books.departments, dept)}</select></label>
      <label>Bill date<input type="date" data-roy-date value="${esc(S.billDate || D.to)}"></label>
    </div>
    ${D.plans.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Licensor</th><th class="amt">Owed on sales</th><th class="amt">Already booked</th><th class="amt">Minimum shortfall</th><th class="amt">From advance</th><th class="amt">Bill</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>${royBookedHtml(D)}`
      : `<p class="hint" style="margin:0">Nothing to book in these dates.</p>`}
  </section>`;
}
function royMakeAcct(name, cat){ const code = nextCode(cat); let id = "a" + code; if (books.accounts.some(a => a.id === id)) id = "a" + uid(); books.accounts.push({id, code, name, cat}); return id; }
function royBook(only){
  const S = royState(), D = royData(), R = roySet(), say = (text, bad) => { S.msg = {text, bad}; render(); };
  const date = S.billDate || D.to;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return say("Choose the bill date.", true);
  if (date < D.from) return say(`The bill date can’t be before the start date, ${fmtDate(D.from)}.`, true);
  if (isLocked(date)) return say(`${fmtDate(date)} is in the closed period (through ${fmtDate(lockDate())}), so nothing was booked. Choose a later bill date, or reopen the period in Settings, Calendar.`, true);
  const plans = D.plans.filter(p => (p.amt > 0 || p.cr > 0) && (!only || keyOf(p.name) === keyOf(only)));
  if (!plans.length) return say("Nothing to book.", true);
  const ap = (postable().find(a => a.sub === "ap") || {}).id;
  if (!ap) return say("There’s no payables account to post to. Add one under Settings, Accounts, with Payables as its subledger.", true);
  const dd = bkDefaultDims(), loc = locById(R.loc) ? R.loc : dd.loc, dept = deptById(R.dept) ? R.dept : dd.dept;
  if (!loc || !dept) return say("Add a location and a department first.", true);
  let A = royAccts();
  if (!A.exp) R.exp = royMakeAcct("Royalty expense", "exp-cogs");
  if (!A.pre && plans.some(p => p.rec > 0 || p.crPre > 0)) R.pre = royMakeAcct("Prepaid royalties", "asset-op");
  A = royAccts();
  const noV = plans.find(p => (p.bill > 0 || p.crAp > 0) && !royVendorFor(p.name));
  if (noV) return say(`${partyMissing("vendor", noV.name)} Or pick the vendor royalty bills go to under Royalties, Licensors.`, true);
  let total = 0, credits = 0;
  for (const p of plans){
    let v = royVendorFor(p.name);
    if (v && !partyById(royLicRec(p.name).vendor)) licRecord(p.name).vendor = v.id;
    if (p.cr){
      const memo = `Royalty credit, ${p.name}, ${fmtDate(D.from)} to ${fmtDate(D.to)}: returns after royalties were booked`, lines = [];
      if (p.crAp) lines.push({a:ap, d:p.crAp, c:0, loc, dept, p:v.id, m:""});
      if (p.crPre) lines.push({a:A.pre, d:p.crPre, c:0, loc, dept, m:`Back on the advance, ${p.name}`});
      lines.push({a:A.exp, d:0, c:p.cr, loc, dept, m:memo});
      let no = `ROYC-${D.to}`, k = 1; while (books.entries.some(x => x.cn && x.cn.kind === "ap" && keyOf(x.cn.no) === keyOf(no))) no = `ROYC-${D.to}-${++k}`;
      books.entries.push({id:uid(), no:nextJeNo(), date, memo, lines, cn:{kind:"ap", no}, roy:{lic:p.name, from:D.from, to:D.to}}); credits += p.cr;
      continue;
    }
    const memo = `Royalties, ${p.name}, ${fmtDate(D.from)} to ${fmtDate(D.to)}${p.short ? `, with the shortfall below the minimum for the year to ${fmtDate(p.fy.end)}` : ""}`;
    const lines = [{a:A.exp, d:p.amt, c:0, loc, dept, m:memo}];
    if (p.rec) lines.push({a:A.pre, d:0, c:p.rec, loc, dept, m:`From the advance, ${p.name}`});
    if (p.bill) lines.push({a:ap, d:0, c:p.bill, loc, dept, p:v.id, m:""});
    const e = {id:uid(), no:nextJeNo(), date, memo, lines, roy:{lic:p.name, from:D.from, to:D.to, ...(p.short ? {short:p.short, fy:p.fy.start} : {})}};
    if (p.bill){ let no = `ROY-${D.to}`, k = 1; while (books.entries.some(x => sameDoc(x, "ap", no, v.id))) no = `ROY-${D.to}-${++k}`; e.inv = {kind:"ap", no, due:dueFor(date, v)}; }
    books.entries.push(e); total += p.amt;
  }
  sortEntries(books.entries); persist();
  say([total ? `Booked ${NF.format(total / 100)} of royalties` : "", credits ? `${total ? "and" : "Booked"} ${NF.format(credits / 100)} of royalty credits` : ""].filter(Boolean).join(" ") + ` for ${plural(plans.length, "licensor", "licensors")}, dated ${fmtDate(date)}.`);
}
function renderRoyalty(){
  const S = royState(), D = royData(), m = v => money(v, false);
  const rate = r => r.rate == null ? `<span class="bad">No rate</span>` : esc(fmtPct(r.rate)) + "%";
  // Customer and Ship to: on every row, or with customers combined only once invoice lines show.
  const who = !S.byItem || S.detail, whoCells = (p, ship, cls) => who ? `<td class="l ${cls}">${p ? esc(p.name) : ""}</td><td class="l roy-ship ${cls}">${esc(ship)}</td>` : "";
  const body = [];
  for (const g of D.groups){
    body.push(`<tr class="invl-item"><td class="l" colspan="${who ? 9 : 7}"><b>${esc(g.name)}</b></td></tr>`);
    for (const r of g.list){
      body.push(`<tr><td class="l" style="white-space:nowrap"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}${r.x.coll ? ` <span class="hint">${esc(r.x.coll)}</span>` : ""}</td><td class="l">${ROY_CH[r.ch]}</td>${whoCells(r.cust, r.ship, "")}
        <td class="amt">${fmtQty(r.q)}</td><td class="amt">${m(r.net)}</td><td class="amt">${rate(r)}</td><td class="amt">${m(r.roy)}</td></tr>`);
      if (S.detail) for (const k of r.lines) body.push(`<tr class="roy-line"><td class="l hint" colspan="2" style="padding-left:28px">${fmtDate(k.e.date)} · <button class="acct" data-act="edit" data-id="${k.e.id}">${esc(royDocLabel(k.e))}</button></td><td></td>${whoCells(k.cust, k.ship, "hint")}
        <td class="amt hint">${fmtQty(k.q)}</td><td class="amt hint">${m(k.net)}</td><td></td><td class="amt hint">${r.rate == null ? "" : m(k.roy)}</td></tr>`);
    }
    body.push(`<tr class="tot"><td class="l" colspan="2">Total ${esc(g.name)}</td><td></td>${whoCells(null, "", "")}<td class="amt">${fmtQty(g.q)}</td><td class="amt">${m(g.net)}</td><td></td><td class="amt">${m(g.roy)}</td></tr>`);
  }
  const names = licensors().map(l => l.name);
  return `<div class="stack" style="max-width:1400px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Royalties</h2><span class="hint">${esc(fmtDate(D.from))} to ${esc(fmtDate(D.to))}</span>
        <div class="row"><button class="btn" data-act="roy-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="roy-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Royalties owed on licensed items: net sales (invoices less credit notes) times the item’s wholesale royalty rate, or its retail rate for customers whose sales channel is Retail. Set the channel on the Receivables page, under Customers. Each sale uses the licensor and rates the item had on the sale’s date.</p>
      <div class="fc-opts">
        <label>From${dateBox(`data-roy="from"`, S.from)}</label><label>To${dateBox(`data-roy="to"`, S.to)}</label>
        <label>Licensor<select data-roy="licensor"><option value="">All licensors</option>${names.map(n => `<option ${keyOf(n) === keyOf(S.licensor) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        <label class="check" style="flex-direction:row;align-items:center;align-self:center"><input type="checkbox" data-roy="detail" ${S.detail ? "checked" : ""}> Show invoice lines</label>
        <label class="check" style="flex-direction:row;align-items:center;align-self:center"><input type="checkbox" data-roy="byItem" ${S.byItem ? "checked" : ""}> Combine customers</label>
      </div>
      ${repPresets("roy", S)}
      ${D.missing.length ? `<p class="msg bad" style="margin:0">${plural(D.missing.length, "item", "items")} ${D.missing.length === 1 ? "has" : "have"} no royalty rate, so ${D.missing.length === 1 ? "its" : "their"} royalty shows as zero: ${D.missing.slice(0, 5).map(x => esc(x.code)).join(", ")}. Open the item and enter its rates.</p>` : ""}
      ${D.groups.length ? `<div class="fc-sum">
          <div><span class="hint">Units sold</span><b>${fmtQty(D.T.q)}</b></div>
          <div><span class="hint">Net sales</span><b>${m(D.T.net)}</b></div>
          <div><span class="hint">Royalties owed</span><b>${m(D.T.roy)}</b></div>
        </div>
        <div class="st-wrap"><table class="ledger roy"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Channel</th>${who ? `<th class="l">Customer</th><th class="l">Ship to</th>` : ""}<th class="amt">Units</th><th class="amt">Net sales</th><th class="amt">Rate</th><th class="amt">Royalty</th></tr></thead>
          <tbody>${body.join("")}</tbody>
          ${D.groups.length > 1 ? `<tfoot><tr class="tot"><td class="l" colspan="2">Total</td><td></td>${whoCells(null, "", "")}<td class="amt">${fmtQty(D.T.q)}</td><td class="amt">${m(D.T.net)}</td><td></td><td class="amt">${m(D.T.roy)}</td></tr></tfoot>` : ""}</table></div>`
        : `<p class="hint">${items().some(x => x.lic === "lic" || (x.rh || []).some(h => h.lic === "lic")) ? "No sales of licensed items in these dates." : "No licensed items yet. Mark items as Licensed on the Inventory page and choose their licensor."}</p>`}
    </section>
    ${royBookPanel(D)}</div>`;
}
function royTable(){
  const D = royData(), c = v => v / 100, who = (a, b) => royState().byItem ? [] : [a, b];
  const rows = [["Licensor", "SKU", "Item", "Collection", "Channel", ...who("Customer", "Ship to"), "Units", "Net sales", "Royalty rate %", "Royalty"]];
  for (const g of D.groups){
    for (const r of g.list) rows.push([g.name, r.x.code, r.x.name, r.x.coll || "", ROY_CH[r.ch], ...who(r.cust ? r.cust.name : "", r.ship), r.q, c(r.net), r.rate ?? "", c(r.roy)]);
    rows.push([`Total ${g.name}`, "", "", "", "", ...who("", ""), g.q, c(g.net), "", c(g.roy)]);
  }
  if (D.groups.length > 1) rows.push([], ["Total", "", "", "", "", ...who("", ""), D.T.q, c(D.T.net), "", c(D.T.roy)]);
  const lines = [["Licensor", "SKU", "Item", "Channel", "Date", "Entry", "Document", "Customer", "Ship to", "Units", "Net sales", "Royalty rate %", "Royalty"]];
  for (const g of D.groups) for (const r of g.list) for (const k of r.lines)
    lines.push([g.name, r.x.code, r.x.name, ROY_CH[r.ch], k.e.date, k.e.no, royDocLabel(k.e), k.cust ? k.cust.name : "", k.ship, k.q, c(k.net), r.rate ?? "", r.rate == null ? "" : c(k.roy)]);
  const book = [["Licensor", "Owed on sales", "Already booked", "Minimum shortfall", "From advance", "Advance left", "Bill"]];
  for (const p of D.plans) book.push([p.name, c(p.earned), c(p.booked), c(p.short), c(p.rec), c(p.advLeft), c(p.bill)]);
  return {D, rows, lines, book};
}
function royDownload(kind){
  const {D, rows, lines, book} = royTable(), name = `royalties-${D.from}-to-${D.to}`;
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(royState().detail ? lines : rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Royalties", rows, widths:[22, 14, 30, 18, 11, ...(royState().byItem ? [] : [26, 44]), 9, 12, 12, 12]}, {name:"Invoice lines", rows:lines, widths:[22, 14, 30, 11, 11, 10, 18, 24, 44, 9, 12, 12, 12]}, {name:"Booking", rows:book, widths:[24, 12, 14, 16, 13, 13, 12]}]);
}
// Licensors, Allowances: whether credit notes with no items lower the licensor's royalties.
X.change.push(t => { if (!t.dataset.licallow) return false; const L = licRecord(t.dataset.licallow); if (t.checked) L.allow = true; else delete L.allow; persist(); return true; });
// The Royalties section (sidebar, landing view "royalties-home"): the royalty report, licensors and license terms.
REPORT_DESC["licensors"] = "The companies you license from: default royalty rates, advances, yearly minimums, allowances and the vendor their bills go to.";
REPORT_DESC["license-terms"] = "Each license’s start and end, sell-off days, territory and channels, checked on invoices and purchase orders.";
X.view["licensors"] = () => `<div class="stack" style="max-width:1180px;margin:0 auto">${licensorsPanel()}</div>`;
X.view["license-terms"] = () => `<div class="stack" style="max-width:1180px;margin:0 auto">${licTermsPanel()}</div>`;
// Book royalties, Bill date: the date royalty bills and credits are posted on (blank = the report's end date).
X.change.push(t => { if (!t.hasAttribute("data-roy-date")) return false; const S = royState(); S.billDate = t.value; S.msg = null; render(); return true; });
