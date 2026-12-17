"use strict";
/* ---------- Royalty report (Reports) ----------
   What is owed to each licensor for sales of licensed items in the dates: net sales (invoice sales lines less credit-note returns,
   l.c - l.d on lines with an item and l.sq) times the item's wholesale royalty rate, or its retail rate when the customer's
   sales channel is Retail (party.channel). The rates used are the ones on the item now.
   ui.roy: {from, to, licensor ("" = all), detail (show invoice lines)}. */
const royState = () => ui.roy || (ui.roy = {from:fiscalYearOf(TODAY).start, to:TODAY, licensor:"", detail:false});
const ROY_CH = {ws:"Wholesale", rt:"Retail"};
function royData(){
  const S = royState(), from = S.from || "0000-01-01", to = S.to || TODAY;
  const groups = new Map(), T = {q:0, net:0, roy:0}, missing = new Set();
  for (const e of books.entries){
    if (e.date < from) continue;
    if (e.date > to) break;
    const ctl = e.lines.find(l => l.p && subOf(l.a) === "ar") || e.lines.find(l => l.p), cust = ctl ? partyById(ctl.p) : null;
    for (const l of e.lines){
      if (!l.item || !l.sq) continue;
      const x = itemById(l.item);
      if (!x || x.lic !== "lic" || (S.licensor && keyOf(x.licensor || "") !== keyOf(S.licensor))) continue;
      const ch = cust && cust.channel === "retail" ? "rt" : "ws", rate = ch === "rt" ? x.rr : x.wr;
      const q = e.revOf ? -l.sq : l.sq, net = l.c - l.d;
      if (rate == null || isNaN(rate)) missing.add(x.id);
      const lname = x.licensor || "No licensor";
      const g = groups.get(lname) || (groups.set(lname, {name:lname, rows:new Map(), q:0, net:0, roy:0}), groups.get(lname));
      const key = x.id + "|" + ch;
      const r = g.rows.get(key) || (g.rows.set(key, {x, ch, rate:rate ?? null, q:0, net:0, lines:[]}), g.rows.get(key));
      r.q += q; r.net += net; r.lines.push({e, cust, q, net});
    }
  }
  const out = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const g of out){
    g.list = [...g.rows.values()].sort((a, b) => byCodeStr(a.x, b.x) || a.ch.localeCompare(b.ch) * -1);
    for (const r of g.list){ r.roy = r.rate == null ? 0 : Math.round(r.net * r.rate / 100); g.q += r.q; g.net += r.net; g.roy += r.roy; }
    T.q += g.q; T.net += g.net; T.roy += g.roy;
  }
  return {from, to, groups:out, T, missing:[...missing].map(itemById)};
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
      if (S.detail) for (const k of r.lines) body.push(`<tr class="roy-line"><td class="l hint" style="padding-left:28px">${fmtDate(k.e.date)} · <button class="acct" data-act="edit" data-id="${k.e.id}">${esc(k.e.inv ? "Invoice " + k.e.inv.no : k.e.cn ? "Credit note " + k.e.cn.no : k.e.no)}</button>${k.cust ? " · " + esc(k.cust.name) : ""}</td><td></td>
        <td class="amt hint">${fmtQty(k.q)}</td><td class="amt hint">${m(k.net)}</td><td></td><td class="amt hint">${r.rate == null ? "" : m(Math.round(k.net * r.rate / 100))}</td></tr>`);
    }
    body.push(`<tr class="tot"><td class="l">Total ${esc(g.name)}</td><td></td><td class="amt">${fmtQty(g.q)}</td><td class="amt">${m(g.net)}</td><td></td><td class="amt">${m(g.roy)}</td></tr>`);
  }
  const names = licensors().map(l => l.name);
  return `<div class="stack" style="max-width:1100px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Royalties</h2><span class="hint">${esc(fmtDate(D.from))} to ${esc(fmtDate(D.to))}</span>
        <div class="row"><button class="btn" data-act="roy-dl" data-kind="xlsx">Excel</button><button class="btn" data-act="roy-dl" data-kind="csv">CSV</button></div></div>
      <p class="hint" style="margin:0">Royalties owed on licensed items: net sales (invoices less credit notes) times the item’s wholesale royalty rate, or its retail rate for customers whose sales channel is Retail. Set the channel on the Receivables page, under Customers. The rates are the ones on each item now.</p>
      <div class="fc-opts">
        <label>From${dateBox(`data-roy="from"`, S.from)}</label><label>To${dateBox(`data-roy="to"`, S.to)}</label>
        <label>Licensor<select data-roy="licensor"><option value="">All licensors</option>${names.map(n => `<option ${keyOf(n) === keyOf(S.licensor) ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        <label class="check" style="flex-direction:row;align-items:center"><input type="checkbox" data-roy="detail" ${S.detail ? "checked" : ""}> Show invoice lines</label>
      </div>
      ${D.missing.length ? `<p class="msg bad" style="margin:0">${plural(D.missing.length, "item", "items")} ${D.missing.length === 1 ? "has" : "have"} no royalty rate, so ${D.missing.length === 1 ? "its" : "their"} royalty shows as zero: ${D.missing.slice(0, 5).map(x => esc(x.code)).join(", ")}. Open the item and enter its rates.</p>` : ""}
      ${D.groups.length ? `<div class="fc-sum">
          <div><span class="hint">Units sold</span><b>${fmtQty(D.T.q)}</b></div>
          <div><span class="hint">Net sales</span><b>${m(D.T.net)}</b></div>
          <div><span class="hint">Royalties owed</span><b>${m(D.T.roy)}</b></div>
        </div>
        <div class="st-wrap"><table class="ledger roy"><thead><tr><th class="l">Item</th><th class="l">Channel</th><th class="amt">Units</th><th class="amt">Net sales</th><th class="amt">Rate</th><th class="amt">Royalty</th></tr></thead>
          <tbody>${body.join("")}</tbody>
          <tfoot><tr class="tot"><td class="l">Total</td><td></td><td class="amt">${fmtQty(D.T.q)}</td><td class="amt">${m(D.T.net)}</td><td></td><td class="amt">${m(D.T.roy)}</td></tr></tfoot></table></div>`
        : `<p class="hint">${items().some(x => x.lic === "lic") ? "No sales of licensed items in these dates." : "No licensed items yet. Mark items as Licensed on the Inventory page and choose their licensor."}</p>`}
    </section></div>`;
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
    lines.push([g.name, r.x.code, r.x.name, ROY_CH[r.ch], k.e.date, k.e.no, k.e.inv ? "Invoice " + k.e.inv.no : k.e.cn ? "Credit note " + k.e.cn.no : "", k.cust ? k.cust.name : "", k.q, c(k.net), r.rate ?? "", r.rate == null ? "" : c(Math.round(k.net * r.rate / 100))]);
  return {D, rows, lines};
}
function royDownload(kind){
  const {D, rows, lines} = royTable(), name = `royalties-${D.from}-to-${D.to}`;
  if (kind === "csv") saveFile(`${name}.csv`, csvBlob(royState().detail ? lines : rows)).then(r => { if (r === "ok") setStatus(`Saved ${name}.csv`); });
  else xlsxSave(`${name}.xlsx`, [{name:"Royalties", rows, widths:[22, 14, 30, 18, 11, 9, 12, 12, 12]}, {name:"Invoice lines", rows:lines, widths:[22, 14, 30, 11, 11, 10, 18, 24, 9, 12, 12, 12]}]);
}
