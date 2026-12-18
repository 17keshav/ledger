"use strict";
/* ---------- Royalty report (Reports) ----------
   What is owed to each licensor for sales of licensed items in the dates: net sales (invoice sales lines less credit-note returns,
   l.c - l.d on lines with an item and l.sq) times the item's wholesale royalty rate, or its retail rate when the customer's
   sales channel is Retail (party.channel). Each sale uses the terms it was made under (licTermsOn: the item's royalty history).
   Booking: royBook() posts a bill to the licensor's vendor dated the end date, for royalties earned in the dates less those already
   booked in them (entries with e.roy {lic, from, to, short?, fy?}), plus, once the fiscal year is over, any shortfall below the
   licensor's yearly minimum (L.mg). Whatever is left of the licensor's advance (L.adv, less what earlier royalty entries recouped)
   is used up first, as a credit to Prepaid royalties; only the rest goes to Payables.
   ui.roy: {from, to, licensor ("" = all), detail (show invoice lines), msg}. books.roySet: {exp, pre, loc, dept}. */
const royState = () => ui.roy || (ui.roy = {from:fiscalYearOf(TODAY).start, to:TODAY, licensor:"", detail:false, msg:null});
const roySet = () => books.roySet || (books.roySet = {});
const ROY_CH = {ws:"Wholesale", rt:"Retail"};
const acT = a => (CATS[baseCat(a.cat)] || {}).t;
// Every licensed sale in the dates: [{e, x, cust, ch, lic, rate, q, net}].
function roySales(from, to){
  const out = [];
  for (const e of books.entries){
    if (e.date < from) continue;
    if (e.date > to) break;
    let cust;
    for (const l of e.lines){
      if (!l.item || !l.sq) continue;
      const x = itemById(l.item); if (!x) continue;
      const T = licTermsOn(x, e.date); if (T.lic !== "lic") continue;
      if (cust === undefined){ const ctl = e.lines.find(k => k.p && subOf(k.a) === "ar") || e.lines.find(k => k.p); cust = ctl ? partyById(ctl.p) || null : null; }
      const ch = cust && cust.channel === "retail" ? "rt" : "ws", rate = ch === "rt" ? T.rr : T.wr;
      out.push({e, x, cust, ch, lic:T.licensor || "No licensor", rate:rate == null || isNaN(rate) ? null : rate, q:e.revOf ? -l.sq : l.sq, net:l.c - l.d});
    }
  }
  return out;
}
const royOf = s => s.rate == null ? 0 : Math.round(s.net * s.rate / 100);
function royEarned(lic, from, to){ let t = 0; for (const s of roySales(from, to)) if (keyOf(s.lic) === keyOf(lic)) t += royOf(s); return t; }
// Royalty entries and what each booked: debits in all, the part that was a minimum shortfall, and the part recouped from the advance.
const royEntries = lic => books.entries.filter(e => e.roy && keyOf(e.roy.lic) === keyOf(lic));
const royTotal = e => e.lines.reduce((t, l) => t + (l.d || 0), 0);
const royRecouped = e => e.lines.reduce((t, l) => t + (subOf(l.a) === "ap" ? 0 : l.c || 0), 0);
const royLicRec = name => (books.licensors || []).find(L => keyOf(L.name) === keyOf(name)) || {name};
function royVendorFor(name, sameNameOnly){
  const L = royLicRec(name);
  if (!sameNameOnly && partyById(L.vendor)) return partyById(L.vendor);
  return partiesOf("vendor").find(p => keyOf(p.name) === keyOf(name)) || null;
}
// What booking would post for one licensor, for the report's dates.
function royPlan(name, from, to, earned){
  const L = royLicRec(name), es = royEntries(name);
  const booked = es.filter(e => e.date >= from && e.date <= to).reduce((t, e) => t + royTotal(e) - (e.roy.short || 0), 0);
  const fy = fiscalYearOf(to), yearOver = L.mg > 0 && to >= fy.end && TODAY > fy.end;
  const fyEarned = L.mg > 0 ? royEarned(name, fy.start, fy.end) : 0;
  const shortAll = L.mg > 0 ? Math.max(0, L.mg - fyEarned) : 0;
  const shortBooked = es.filter(e => e.roy.fy === fy.start).reduce((t, e) => t + (e.roy.short || 0), 0);
  const short = yearOver ? Math.max(0, shortAll - shortBooked) : 0;
  const advLeft = Math.max(0, (L.adv || 0) - es.reduce((t, e) => t + royRecouped(e), 0));
  const due = earned - booked, amt = Math.max(0, due) + short, rec = Math.min(advLeft, amt);
  return {L, booked, due, short, shortAll, fy, yearOver, fyEarned, advLeft, amt, rec, bill:amt - rec};
}
function royData(){
  const S = royState(), from = S.from || "0000-01-01", to = S.to || TODAY;
  const groups = new Map(), T = {q:0, net:0, roy:0}, missing = new Set();
  for (const s of roySales(from, to)){
    if (S.licensor && keyOf(s.lic) !== keyOf(S.licensor)) continue;
    if (s.rate == null) missing.add(s.x.id);
    const g = groups.get(s.lic) || (groups.set(s.lic, {name:s.lic, rows:new Map(), q:0, net:0, roy:0}), groups.get(s.lic));
    const key = [s.x.id, s.ch, s.rate].join("|");
    const r = g.rows.get(key) || (g.rows.set(key, {x:s.x, ch:s.ch, rate:s.rate, q:0, net:0, roy:0, lines:[]}), g.rows.get(key));
    const roy = royOf(s); r.q += s.q; r.net += s.net; r.roy += roy; r.lines.push({e:s.e, cust:s.cust, q:s.q, net:s.net, roy});
  }
  const out = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const g of out){
    g.list = [...g.rows.values()].sort((a, b) => byCodeStr(a.x, b.x) || b.ch.localeCompare(a.ch) || (a.rate ?? -1) - (b.rate ?? -1));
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
function royBookPanel(D){
  const S = royState(), A = royAccts(), R = roySet(), m = v => money(v, false);
  const pick = (k, sel, t, none) => `<select data-royset="${k}"><option value="">${none}</option>${postable().filter(a => acT(a) === t).sort(byCodeStr).map(a => `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select>`;
  const dims = (list, sel) => [...list].sort(byCodeStr).map(x => `<option value="${x.id}" ${x.id === sel ? "selected" : ""}>${esc(dimLabel(x))}</option>`).join("");
  const dd = bkDefaultDims(), loc = locById(R.loc) ? R.loc : dd.loc, dept = deptById(R.dept) ? R.dept : dd.dept;
  const rows = D.plans.map(p => {
    const v = royVendorFor(p.name), over = p.due < 0;
    return `<tr><td class="l"><b>${esc(p.name)}</b><div class="hint">${v ? `Bills go to ${esc(v.name)}` : p.bill > 0 ? `<span class="bad">No vendor named ${esc(p.name)}. Add one under Payables, or pick the vendor under Inventory, Items, Licensors.</span>` : "No vendor set"}</div></td>
      <td class="amt">${m(p.earned)}</td><td class="amt">${m(p.booked)}</td>
      <td class="amt">${p.L.mg > 0 ? `${m(p.short)}<div class="hint">${p.yearOver ? `${m(p.fyEarned)} earned of ${m(p.L.mg)}` : `Year to ${fmtDate(p.fy.end)}: ${m(p.fyEarned)} of ${m(p.L.mg)} so far`}</div>` : "–"}</td>
      <td class="amt">${p.L.adv > 0 ? `${m(p.rec)}<div class="hint">${m(p.advLeft)} left</div>` : "–"}</td>
      <td class="amt"><b>${m(p.bill)}</b></td>
      <td>${over ? `<span class="bad">Booked ${m(-p.due)} more than earned. Edit the royalty bill to correct it.</span>` : p.amt ? `<button class="btn" data-act="roy-book" data-name="${esc(p.name)}">Book ${m(p.amt)}</button>` : `<span class="hint">Up to date</span>`}</td></tr>`;
  }).join("");
  const n = D.plans.filter(p => p.amt > 0 && p.due >= 0).length;
  return `<section class="panel stack" id="roy-book">
    <div class="ent-head"><h2>Book royalties</h2>${n > 1 ? `<button class="btn primary" data-act="roy-book">Book all (${n})</button>` : ""}</div>
    <p class="hint" style="margin:0">Posts a bill to each licensor, dated ${esc(fmtDate(D.to))}, for royalties earned in these dates less any already booked in them. When the end date is the last day of a fiscal year that’s over, any shortfall below the licensor’s yearly minimum for that year is added. Any advance left is used up first, on Prepaid royalties; only the rest is owed in Payables. Set advances, minimums and vendors under Inventory, Items, Licensors. Pay the bills from Payables like any other.</p>
    ${S.msg ? `<p class="msg ${S.msg.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg.text)}</p>` : ""}
    <div class="fc-opts">
      <label>Royalty expense account${pick("exp", A.exp, "expense", "Create Royalty expense")}</label>
      <label>Prepaid royalties account${pick("pre", A.pre, "asset", "Create Prepaid royalties")}</label>
      <label>Location<select data-royset="loc">${dims(books.locations, loc)}</select></label>
      <label>Department<select data-royset="dept">${dims(books.departments, dept)}</select></label>
    </div>
    ${D.plans.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Licensor</th><th class="amt">Earned</th><th class="amt">Already booked</th><th class="amt">Minimum shortfall</th><th class="amt">From advance</th><th class="amt">Bill</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="hint" style="margin:0">Nothing to book in these dates.</p>`}
  </section>`;
}
function royMakeAcct(name, cat){ const code = nextCode(cat); let id = "a" + code; if (books.accounts.some(a => a.id === id)) id = "a" + uid(); books.accounts.push({id, code, name, cat}); return id; }
function royBook(only){
  const S = royState(), D = royData(), R = roySet(), say = (text, bad) => { S.msg = {text, bad}; render(); };
  if (isLocked(D.to)) return say(`${fmtDate(D.to)} is in the closed period (through ${fmtDate(lockDate())}), so nothing was booked. Choose a later end date, or reopen the period in Settings, Calendar.`, true);
  const plans = D.plans.filter(p => p.amt > 0 && p.due >= 0 && (!only || keyOf(p.name) === keyOf(only)));
  if (!plans.length) return say("Nothing to book.", true);
  const ap = (postable().find(a => a.sub === "ap") || {}).id;
  if (!ap) return say("There’s no payables account to post to. Add one under Settings, Accounts, with Payables as its subledger.", true);
  const dd = bkDefaultDims(), loc = locById(R.loc) ? R.loc : dd.loc, dept = deptById(R.dept) ? R.dept : dd.dept;
  if (!loc || !dept) return say("Add a location and a department first.", true);
  let A = royAccts();
  if (!A.exp) R.exp = royMakeAcct("Royalty expense", "exp-cogs");
  if (!A.pre && plans.some(p => p.rec > 0)) R.pre = royMakeAcct("Prepaid royalties", "asset-op");
  A = royAccts();
  const noV = plans.find(p => p.bill > 0 && !royVendorFor(p.name));
  if (noV) return say(`${partyMissing("vendor", noV.name)} Or pick the vendor royalty bills go to under Inventory, Items, Licensors.`, true);
  let total = 0;
  for (const p of plans){
    let v = royVendorFor(p.name);
    if (v && !partyById(royLicRec(p.name).vendor)) licRecord(p.name).vendor = v.id;
    const memo = `Royalties, ${p.name}, ${fmtDate(D.from)} to ${fmtDate(D.to)}${p.short ? `, with the shortfall below the yearly minimum` : ""}`;
    const lines = [{a:A.exp, d:p.amt, c:0, loc, dept, m:memo}];
    if (p.rec) lines.push({a:A.pre, d:0, c:p.rec, loc, dept, m:`From the advance, ${p.name}`});
    if (p.bill) lines.push({a:ap, d:0, c:p.bill, loc, dept, p:v.id, m:""});
    const e = {id:uid(), no:nextJeNo(), date:D.to, memo, lines, roy:{lic:p.name, from:D.from, to:D.to, ...(p.short ? {short:p.short, fy:p.fy.start} : {})}};
    if (p.bill){ let no = `ROY-${D.to}`, k = 1; while (books.entries.some(x => sameDoc(x, "ap", no, v.id))) no = `ROY-${D.to}-${++k}`; e.inv = {kind:"ap", no, due:dueFor(D.to, v)}; }
    books.entries.push(e); total += p.amt;
  }
  sortEntries(books.entries); persist();
  say(`Booked ${NF.format(total / 100)} of royalties for ${plural(plans.length, "licensor", "licensors")}, dated ${fmtDate(D.to)}.`);
}
function renderRoyalty(){
  const S = royState(), D = royData(), m = v => money(v, false);
  const rate = r => r.rate == null ? `<span class="bad">No rate</span>` : esc(fmtPct(r.rate)) + "%";
  const body = [];
  for (const g of D.groups){
    body.push(`<tr class="invl-item"><td class="l" colspan="6"><b>${esc(g.name)}</b></td></tr>`);
    for (const r of g.list){
      body.push(`<tr><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button> ${esc(r.x.name)}${r.x.coll ? ` <span class="hint">${esc(r.x.coll)}</span>` : ""}</td><td class="l">${ROY_CH[r.ch]}</td>
        <td class="amt">${fmtQty(r.q)}</td><td class="amt">${m(r.net)}</td><td class="amt">${rate(r)}</td><td class="amt">${m(r.roy)}</td></tr>`);
      if (S.detail) for (const k of r.lines) body.push(`<tr class="roy-line"><td class="l hint" style="padding-left:28px">${fmtDate(k.e.date)} · <button class="acct" data-act="edit" data-id="${k.e.id}">${esc(royDocLabel(k.e))}</button>${k.cust ? " · " + esc(k.cust.name) : ""}</td><td></td>
        <td class="amt hint">${fmtQty(k.q)}</td><td class="amt hint">${m(k.net)}</td><td></td><td class="amt hint">${r.rate == null ? "" : m(k.roy)}</td></tr>`);
    }
    body.push(`<tr class="tot"><td class="l">Total ${esc(g.name)}</td><td></td><td class="amt">${fmtQty(g.q)}</td><td class="amt">${m(g.net)}</td><td></td><td class="amt">${m(g.roy)}</td></tr>`);
  }
  const names = licensors().map(l => l.name);
  return `<div class="stack" style="max-width:1100px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Royalties</h2><span class="hint">${esc(fmtDate(D.from))} to ${esc(fmtDate(D.to))}</span>
        <div class="row"><button class="btn" data-act="roy-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="roy-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Royalties earned on licensed items: net sales (invoices less credit notes) times the item’s wholesale royalty rate, or its retail rate for customers whose sales channel is Retail. Set the channel on the Receivables page, under Customers. Each sale uses the licensor and rates the item had on the sale’s date.</p>
      <div class="fc-opts">
        <label>From${dateBox(`data-roy="from"`, S.from)}</label><label>To${dateBox(`data-roy="to"`, S.to)}</label>
        <label>Licensor<select data-roy="licensor"><option value="">All licensors</option>${names.map(n => `<option ${keyOf(n) === keyOf(S.licensor) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        <label class="check" style="flex-direction:row;align-items:center;align-self:center"><input type="checkbox" data-roy="detail" ${S.detail ? "checked" : ""}> Show invoice lines</label>
      </div>
      ${D.missing.length ? `<p class="msg bad" style="margin:0">${plural(D.missing.length, "item", "items")} ${D.missing.length === 1 ? "has" : "have"} no royalty rate, so ${D.missing.length === 1 ? "its" : "their"} royalty shows as zero: ${D.missing.slice(0, 5).map(x => esc(x.code)).join(", ")}. Open the item and enter its rates.</p>` : ""}
      ${D.groups.length ? `<div class="fc-sum">
          <div><span class="hint">Units sold</span><b>${fmtQty(D.T.q)}</b></div>
          <div><span class="hint">Net sales</span><b>${m(D.T.net)}</b></div>
          <div><span class="hint">Royalties earned</span><b>${m(D.T.roy)}</b></div>
        </div>
        <div class="st-wrap"><table class="ledger roy"><thead><tr><th class="l">Item</th><th class="l">Channel</th><th class="amt">Units</th><th class="amt">Net sales</th><th class="amt">Rate</th><th class="amt">Royalty</th></tr></thead>
          <tbody>${body.join("")}</tbody>
          <tfoot><tr class="tot"><td class="l">Total</td><td></td><td class="amt">${fmtQty(D.T.q)}</td><td class="amt">${m(D.T.net)}</td><td></td><td class="amt">${m(D.T.roy)}</td></tr></tfoot></table></div>`
        : `<p class="hint">${items().some(x => x.lic === "lic" || (x.rh || []).some(h => h.lic === "lic")) ? "No sales of licensed items in these dates." : "No licensed items yet. Mark items as Licensed on the Inventory page and choose their licensor."}</p>`}
    </section>
    ${royBookPanel(D)}</div>`;
}
function royTable(){
  const D = royData(), c = v => v / 100;
  const rows = [["Licensor", "SKU", "Item", "Collection", "Channel", "Units", "Net sales", "Royalty rate %", "Royalty"]];
  for (const g of D.groups){
    for (const r of g.list) rows.push([g.name, r.x.code, r.x.name, r.x.coll || "", ROY_CH[r.ch], r.q, c(r.net), r.rate ?? "", c(r.roy)]);
    rows.push([`Total ${g.name}`, "", "", "", "", g.q, c(g.net), "", c(g.roy)]);
  }
  rows.push([], ["Total", "", "", "", "", D.T.q, c(D.T.net), "", c(D.T.roy)]);
  const lines = [["Licensor", "SKU", "Item", "Channel", "Date", "Entry", "Document", "Customer", "Units", "Net sales", "Royalty rate %", "Royalty"]];
  for (const g of D.groups) for (const r of g.list) for (const k of r.lines)
    lines.push([g.name, r.x.code, r.x.name, ROY_CH[r.ch], k.e.date, k.e.no, royDocLabel(k.e), k.cust ? k.cust.name : "", k.q, c(k.net), r.rate ?? "", r.rate == null ? "" : c(k.roy)]);
  const book = [["Licensor", "Earned", "Already booked", "Minimum shortfall", "From advance", "Advance left", "Bill"]];
  for (const p of D.plans) book.push([p.name, c(p.earned), c(p.booked), c(p.short), c(p.rec), c(p.advLeft), c(p.bill)]);
  return {D, rows, lines, book};
}
function royDownload(kind){
  const {D, rows, lines, book} = royTable(), name = `royalties-${D.from}-to-${D.to}`;
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(royState().detail ? lines : rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Royalties", rows, widths:[22, 14, 30, 18, 11, 9, 12, 12, 12]}, {name:"Invoice lines", rows:lines, widths:[22, 14, 30, 11, 11, 10, 18, 24, 9, 12, 12, 12]}, {name:"Booking", rows:book, widths:[24, 12, 14, 16, 13, 13, 12]}]);
}
