"use strict";
/* ---------- Matching a bill to its purchase order ----------
   A bill made from a purchase order (D.fromOrd), or an existing bill that one was made into (o.conv), is compared with the order
   line by line: items by item, other lines by account. Differences in vendor, quantity or unit cost, and lines on only one of the two,
   are listed on the bill form. The bill can't be saved until someone ticks that they've checked them; ticking covers only the
   differences shown at that moment (D.matchOk holds their signature). The order keeps the list it was billed with (o.match). */
// A purchase order with line ids is received in parts: the bill is compared with what's still on the order before it (other
// bills made from it count as received), billing less than that isn't a difference (the rest stays on order, listed in `rest`),
// and order lines not on this bill stay on order.
function poMatchOrder(D){
  if (!D || D.kind !== "ap") return null;
  let o = D.fromOrd ? ordById(D.fromOrd) : null;
  if (!o){ const r = D.lines.find(x => x.pol); if (r) o = ordById(String(r.pol).split(":")[0]); }
  if (!o && D.id) o = orders().find(x => x.kind === "po" && x.conv === D.id);
  return o && o.kind === "po" ? o : null;
}
function poMatch(D){
  const o = poMatchOrder(D); if (!o) return null;
  const descs = new Map();
  const label = k => { if (k.startsWith("i:")){ const it = itemById(k.slice(2)); return it ? `${it.code} ${it.name}` : "Deleted item"; } const a = acctById(k.slice(2)), d = descs.get(k); return d ? `${d} (${a ? acctLabel(a) : "account line"})` : a ? acctLabel(a) : "Account line"; };
  const sum = (m, k, q, amt, desc) => { const r = m.get(k) || (m.set(k, {q:0, amt:0}), m.get(k)); r.q += q; r.amt += amt; if (desc && !descs.has(k)) descs.set(k, desc); };
  const ord = new Map(), bill = new Map(), byLine = ordByLine(o), rest = [];
  const got = byLine ? soShipped(D.id, "pol") : null;
  for (const l of o.lines){
    const q = byLine ? Math.round((l.q - Math.min(l.q, l.item ? (got.get(soKey(o, l)) || 0) : (got.get(soKey(o, l)) ? l.q : 0))) * 10000) / 10000 : l.q;
    if (q <= 0) continue;
    sum(ord, l.item ? "i:" + l.item : "a:" + l.a, q, Math.round(q * l.p), l.item ? "" : l.desc);
  }
  for (const r of D.lines){
    const it = itemFromText(r.t), amt = docLineAmount(r); if (amt == null) continue;
    const q = String(r.q).trim() === "" ? 1 : parseQty(r.q) * (it ? pkN(r) : 1);
    if (it) sum(bill, "i:" + it.id, q, amt); else if (r.a) sum(bill, "a:" + r.a, q, amt, String(r.desc || "").trim());
  }
  const each = r => r.q ? r.amt / r.q : 0, q = v => fmtQty(v), m = v => NF.format(v / 100), diffs = [];
  if (D.party && D.party !== o.party){ const p = partyById(o.party); diffs.push(`Vendor: the order is to ${p ? p.name : "another vendor"}`); }
  const word = byLine ? "on order" : "ordered";
  for (const [k, a] of ord){
    const b = bill.get(k);
    if (!b){ if (byLine) rest.push(`${label(k)} ${q(a.q)}`); else diffs.push(`${label(k)}: ${q(a.q)} ordered, not on the bill`); continue; }
    if (byLine && b.q < a.q - 1e-9) rest.push(`${label(k)} ${q(a.q - b.q)}`);
    else if (Math.abs(a.q - b.q) > 1e-9) diffs.push(`${label(k)}: ${q(a.q)} ${word}, ${q(b.q)} billed`);
    if (Math.abs(each(a) - each(b)) >= 0.5) diffs.push(`${label(k)}: ${m(each(a))} each on the order, ${m(each(b))} on the bill`);
  }
  for (const [k, b] of bill) if (!ord.has(k)) diffs.push(`${label(k)}: ${q(b.q)} billed, not on the order`);
  const ot = ordTotal(o), bt = [...bill.values()].reduce((t, r) => t + r.amt, 0);
  return {o, diffs, ot, bt, rest, sig:diffs.join("\n")};
}
// What stops the save, or "".
function poMatchMsg(D){
  const r = poMatch(D); if (!r || !r.diffs.length || D.matchOk === r.sig) return "";
  return `This bill differs from purchase order ${r.o.no}. Check the differences, then tick Save with these differences.`;
}
function poMatchHtml(D){
  const r = poMatch(D); if (!r) return "";
  const rest = r.rest.length ? `<p class="hint po-match" style="margin:6px 0 0">Stays on purchase order ${esc(r.o.no)} for a later bill: ${esc(r.rest.join("; "))}. Close the order if the rest won’t come.</p>` : "";
  if (!r.diffs.length) return `<p class="msg ok po-match" style="margin:10px 0 0">${r.rest.length ? `Matches purchase order ${esc(r.o.no)} for what’s on this bill: same vendor, items and costs.` : `Matches purchase order ${esc(r.o.no)}: same vendor, items, quantities and costs.`}</p>${rest}`;
  return `<div class="po-match bad" style="margin-top:10px">
    <strong>Differs from purchase order ${esc(r.o.no)}</strong> <span class="hint">(order ${NF.format(r.ot / 100)}, bill ${NF.format(r.bt / 100)}, before sales tax)</span>
    <ul>${r.diffs.map(d => `<li>${esc(d)}</li>`).join("")}</ul>
    <label class="inline"><input type="checkbox" data-doc="matchOk" ${D.matchOk === r.sig ? "checked" : ""}> Save with these differences</label>
    <span class="hint">For example, the vendor sent more or changed the price. Save the bill for what was actually delivered and charged.</span>
  </div>${rest}`;
}
// After a bill is saved: the order remembers the differences it was billed with.
function poMatchRecord(D, e, before){
  const o = poMatchOrder({...D, id:e.id}); if (!o || !before) return;
  if (before.diffs.length) o.match = before.diffs; else delete o.match;
}
