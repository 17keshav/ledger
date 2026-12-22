"use strict";
/* ---------- Vendor scorecard (Inventory, view "vendor-scorecard"; names prefixed vsc) ----------
   How each vendor delivers, from the purchase orders dated in the period and what's already recorded against them; nothing new
   to type. For each item line of a purchase order (o.lines with item and id, key soKey):
   - arrivals: goods received (receiving.js, lines with rpol) or, on orders not received separately, the bill's stock lines (pol);
   - on time: units that arrived on or before the order's expected date (o.due), of the units that arrived; orders with no expected
     date count for lead time but not on time;
   - lead time: days from the order date to each arrival, weighted by units, against the promised days (expected date less order date);
   - short: units never arriving on orders no longer open (billed in full, or closed); over: units beyond what was ordered;
     overdue: units still to come on open orders past their expected date;
   - cost: what bills charged on those lines (bill rows read back like draftFromEntry, price variance added back with cmPvOf)
     against the purchase order's cost for the same units.
   Bills from the vendor in the period with no purchase order are counted too. */
const vscSt = () => (ui.x ||= {}).vsc || (ui.x.vsc = {from:addDays(TODAY, -364), to:TODAY, v:"", sort:"pos"});
const vsc4 = v => Math.round(v * 10000) / 10000;
// Arrivals and billing by purchase order line key.
function vscIndex(){
  const arr = new Map(), bill = new Map();
  const add = (m, k, x) => { if (!m.has(k)) m.set(k, []); m.get(k).push(x); };
  for (const e of books.entries){
    if (e.rcv){ for (const l of e.lines) if (l.rpol && l.qty > 0) add(arr, l.rpol, {date:e.date, q:l.qty, e}); continue; }
    if (!e.inv || e.inv.kind !== "ap") continue;
    for (const l of e.lines){
      if (!l.pol) continue;
      if (l.qty > 0 && !l.auto) add(arr, l.pol, {date:e.date, q:l.qty, e});
      if (pkRowLine("ap", l)){ const q = l.qty || l.rq || l.tq || 0; if (q > 0) add(bill, l.pol, {date:e.date, q, v:l.d - l.c + cmPvOf(e, l), e}); }
    }
  }
  return {arr, bill};
}
function vscData(from, to){
  const S = {from, to}, ix = vscIndex(), by = new Map();
  const V = id => by.get(id) || (by.set(id, {v:partyById(id), pos:new Set(), lines:[], qOrd:0, qArr:0, qOnT:0, qDue:0, leadQ:0, leadD:0, promN:0, promD:0, short:0, over:0, overdue:0, billQ:0, billV:0, poV:0, diffLines:0, noPo:0, bills:0}), by.get(id));
  for (const o of orders()){
    if (o.kind !== "po" || o.wait || o.date < S.from || o.date > S.to || !partyById(o.party)) continue;
    const R = V(o.party), open = ordStatus(o) === "open" && o.status !== "closed";
    if (o.due){ R.promN++; R.promD += daysBetween(o.date, o.due); }
    for (const l of o.lines){
      if (!l.item || !l.id) continue;
      const k = soKey(o, l), arrs = (ix.arr.get(k) || []).slice().sort((a, b) => a.date.localeCompare(b.date)), bills = ix.bill.get(k) || [];
      const rec = vsc4(arrs.reduce((t, a) => t + a.q, 0)), counted = Math.min(rec, l.q);
      let onT = 0, left = l.q; if (o.due) for (const a of arrs){ const q = Math.min(a.q, left); left -= q; if (a.date <= o.due) onT += q; }
      R.pos.add(o.id); R.qOrd += l.q; R.qArr += counted;
      if (o.due){ R.qDue += counted; R.qOnT += onT; }
      for (const a of arrs){ R.leadQ += a.q; R.leadD += a.q * daysBetween(o.date, a.date); }
      const short = !open && rec < l.q - 1e-9 ? vsc4(l.q - rec) : 0, over = rec > l.q + 1e-9 ? vsc4(rec - l.q) : 0;
      const overdue = open && o.due && o.due < TODAY && rec < l.q - 1e-9 ? vsc4(l.q - rec) : 0;
      R.short += short; R.over += over; R.overdue += overdue;
      const bq = bills.reduce((t, b) => t + b.q, 0), bv = bills.reduce((t, b) => t + b.v, 0), pv = Math.round(bq * l.p);
      R.billQ += bq; R.billV += bv; R.poV += pv; if (bq && Math.abs(bv - pv) >= Math.max(1, Math.round(bq / 2))) R.diffLines++;
      R.lines.push({o, l, rec, onT, arrs, last:arrs.length ? arrs[arrs.length - 1].date : "", short, over, overdue, bq, bv, pv,
        lead:arrs.length ? Math.round(arrs.reduce((t, a) => t + a.q * daysBetween(o.date, a.date), 0) / arrs.reduce((t, a) => t + a.q, 0)) : null});
    }
  }
  // Bills in the period, and those with no purchase order behind them.
  for (const e of books.entries){
    if (e.date < S.from || e.date > S.to || !e.inv || e.inv.kind !== "ap" || e.revOf) continue;
    const pl = e.lines.find(l => l.p && subOf(l.a) === "ap"), pid = pl && pl.p; if (!pid || !partyById(pid)) continue;
    const R = V(pid); R.bills++; if (!e.lines.some(l => l.pol) && !e.po) R.noPo++;
  }
  const rows = [...by.values()].filter(R => R.pos.size || R.bills).map(R => ({...R, nPos:R.pos.size,
    onTime:R.qDue > 0 ? R.qOnT / R.qDue : null, lead:R.leadQ > 0 ? R.leadD / R.leadQ : null, prom:R.promN ? R.promD / R.promN : null,
    diff:R.billV - R.poV, diffPct:R.poV ? (R.billV - R.poV) / R.poV : null}));
  return rows;
}
const vscPct = v => v == null ? "–" : `${Math.round(v * 1000) / 10}%`;
const vscDays = v => v == null ? "–" : `${Math.round(v)}`;
const vscOnPill = v => v == null ? `<span class="hint">No expected dates</span>` : stPill(vscPct(v), v >= 0.95 ? "ok" : v >= 0.8 ? "warn" : "bad");
const VSC_COLS = [
  ["name", "Vendor", r => r.v.name], ["pos", "Purchase orders", r => r.nPos], ["on", "On time", r => r.onTime == null ? -1 : r.onTime], ["lead", "Lead time (days)", r => r.lead == null ? -1 : r.lead],
  ["short", "Short", r => r.short], ["over", "Over", r => r.over], ["overdue", "Overdue", r => r.overdue], ["diff", "Billed over PO cost", r => r.diff], ["nopo", "Bills without a PO", r => r.noPo],
];
function vscSorted(rows, sort){
  const c = VSC_COLS.find(x => x[0] === sort) || VSC_COLS[1];
  return rows.slice().sort((a, b) => c[0] === "name" ? nameCmp(a.v.name, b.v.name) : (c[2](b) - c[2](a)) || nameCmp(a.v.name, b.v.name));
}
function vscDetailHtml(R){
  const m = v => NF.format(Math.round(v) / 100);
  const rows = R.lines.slice().sort((a, b) => b.o.date.localeCompare(a.o.date) || a.o.no.localeCompare(b.o.no)).map(x => { const it = itemById(x.l.item) || {};
    const on = !x.o.due ? `<span class="hint">No date</span>` : !x.arrs.length ? (x.overdue ? stPill("Overdue", "bad") : `<span class="hint">Not yet</span>`) : x.onT >= Math.min(x.rec, x.l.q) - 1e-9 ? stPill("On time", "ok") : x.onT > 0 ? stPill("Partly late", "warn") : stPill("Late", "bad");
    const unitPo = x.l.p, unitBill = x.bq ? x.bv / x.bq : null;
    return `<tr><td class="l">${poLink(x.o)}</td><td>${fmtDate(x.o.date)}</td><td>${x.o.due ? fmtDate(x.o.due) : "–"}</td><td class="l">${esc(it.code || "")}</td>
      <td class="amt">${fmtQty(x.l.q)}</td><td class="amt">${fmtQty(x.rec)}</td><td>${x.last ? fmtDate(x.last) : "–"}</td><td>${on}</td><td class="amt">${x.lead == null ? "–" : x.lead}</td>
      <td class="amt">${x.short ? fmtQty(x.short) : x.over ? `+${fmtQty(x.over)}` : "–"}</td><td class="amt">${m(unitPo)}</td><td class="amt">${unitBill == null ? "–" : `<span class="${Math.abs(unitBill - unitPo) >= 0.5 ? "late" : ""}">${m(unitBill)}</span>`}</td></tr>`; }).join("");
  return `<section class="panel stack" id="vsc-detail"><div class="ent-head"><h2>${esc(R.v.name)}</h2><button class="btn" data-act="vsc-close">Close</button></div>
    <p class="hint" style="margin:0">Every item line of ${esc(R.v.name)}’s purchase orders in the period: when it arrived against the expected date, how long it took, what arrived short or over, and the cost billed against the order’s.</p>
    ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">PO</th><th>Date</th><th>Expected</th><th class="l">SKU</th><th class="amt">Ordered</th><th class="amt">Arrived</th><th>Last arrival</th><th>Delivery</th><th class="amt">Days</th><th class="amt">Short or over</th><th class="amt">PO cost</th><th class="amt">Billed cost</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="hint" style="margin:0">No item lines on purchase orders in the period; only bills.</p>`}</section>`;
}
function renderVendorScorecard(){
  const S = vscSt(), rows = vscSorted(vscData(S.from, S.to), S.sort), m = v => NF.format(Math.round(v) / 100);
  const head = `<div class="fields hdr" style="margin:0;max-width:640px"><label>From${dateBox(`data-vsc="from"`, S.from)}</label><label>To${dateBox(`data-vsc="to"`, S.to)}</label></div>`;
  const th = VSC_COLS.map(([k, l], i) => `<th class="${i ? "amt" : "l"}"><button class="acct" data-act="vsc-sort" data-v="${k}" aria-pressed="${S.sort === k}">${l}${S.sort === k ? " ▾" : ""}</button></th>`).join("");
  const body = rows.map(r => `<tr${S.v === r.v.id ? ' class="sel"' : ""}><td class="l"><button class="acct" data-act="vsc-open" data-id="${r.v.id}">${esc(r.v.name)}</button></td><td class="amt">${r.nPos}</td><td class="amt">${vscOnPill(r.onTime)}</td>
    <td class="amt">${vscDays(r.lead)}${r.prom != null ? ` <span class="hint">promised ${vscDays(r.prom)}</span>` : ""}</td><td class="amt">${r.short ? fmtQty(r.short) : "–"}</td><td class="amt">${r.over ? fmtQty(r.over) : "–"}</td>
    <td class="amt">${r.overdue ? `<span class="late">${fmtQty(r.overdue)}</span>` : "–"}</td><td class="amt">${r.billQ ? `${r.diff ? `<span class="${r.diff > 0 ? "late" : ""}">${m(r.diff)}</span>` : "0.00"} <span class="hint">${vscPct(r.diffPct)}</span>` : "–"}</td>
    <td class="amt">${r.noPo ? `${r.noPo} of ${r.bills}` : r.bills ? "0" : "–"}</td></tr>`).join("");
  const sel = S.v && rows.find(r => r.v.id === S.v);
  return `<div class="stack" style="max-width:1280px;margin:0 auto">
    <section class="panel stack">
      <div class="ent-head"><h2>Vendors</h2><button class="btn" data-act="vsc-csv" ${rows.length ? "" : "disabled"}>Download CSV</button></div>
      <p class="hint" style="margin:0">From the purchase orders dated in the period and what’s been received and billed on them. On time counts units that arrived by the order’s expected date. Lead time is the days from order to arrival, against the days promised by the expected date. Short counts units that never came on orders billed in full or closed; overdue, units still to come past the expected date. Billed over PO cost compares what bills charged with the purchase order’s cost for the same units.</p>
      ${head}
      ${rows.length ? `<div class="st-wrap"><table class="ledger" style="min-width:1000px"><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table></div>`
        : emptyState("No purchase orders in these dates", "Vendors show here once they have purchase orders or bills in the period.", "")}
    </section>
    ${sel ? vscDetailHtml(sel) : ""}</div>`;
}
function vscCsv(){
  const S = vscSt(), rows = vscSorted(vscData(S.from, S.to), S.sort), d = v => (Math.round(v) / 100).toFixed(2);
  const out = [["Vendor", "Purchase orders", "Units ordered", "Units arrived", "On time %", "Lead time days", "Promised days", "Short", "Over", "Overdue", "Billed", "PO cost of billed units", "Billed over PO cost", "Bills", "Bills without a PO"],
    ...rows.map(r => [r.v.name, r.nPos, vsc4(r.qOrd), vsc4(r.qArr), r.onTime == null ? "" : (r.onTime * 100).toFixed(1), r.lead == null ? "" : r.lead.toFixed(1), r.prom == null ? "" : r.prom.toFixed(1), vsc4(r.short), vsc4(r.over), vsc4(r.overdue), d(r.billV), d(r.poV), d(r.diff), r.bills, r.noPo])];
  saveFile(`vendor-scorecard-${S.from}-to-${S.to}.csv`, csvBlob(out));
}
VIEWS["vendor-scorecard"] = "Vendor scorecard";
REPORT_DESC["vendor-scorecard"] = "How each vendor delivers: on time, lead time, short or over, and costs billed against purchase orders.";
X.view["vendor-scorecard"] = renderVendorScorecard;
X.act["vsc-open"] = b => { const S = vscSt(); S.v = S.v === b.dataset.id ? "" : b.dataset.id; render(); if (S.v) setTimeout(() => { const d = $("#vsc-detail"); if (d) d.scrollIntoView({block:"start"}); }, 30); };
X.act["vsc-close"] = () => { vscSt().v = ""; render(); };
X.act["vsc-sort"] = b => { vscSt().sort = b.dataset.v; render(); };
X.act["vsc-csv"] = () => vscCsv();
X.change.push(t => { if (!t.dataset.vsc) return false; const S = vscSt(); if (t.value) S[t.dataset.vsc] = t.value; render(); return true; });
