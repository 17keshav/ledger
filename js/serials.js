"use strict";
/* ---------- Serial numbers (Reports, view "serial-numbers") ----------
   An item with serial: true ("Track serial numbers" in the item window) takes whole quantities, and each item line of a
   bill, invoice or sales receipt names one serial number per unit (credit notes and vendor credits may): the form's
   "Serial numbers" box (row sn, comma separated), saved on the document's item line as sn [strings] (the bill's stock line,
   the invoice's or credit note's sales line, the vendor credit's adjustment line). snLineProb() checks them as the form is
   filled in: a bill can't bring in a serial number already in stock; a sale or vendor credit must take one in stock at that
   location on its date; a customer return one that isn't.
   snData() replays the entries into each serial number's status (on hand at a location, sold, returned to the vendor,
   returned damaged, or out on a count or an assembly) and history. Movements that don't name serial numbers (transfers,
   counts, assemblies, older documents) take the oldest at that location, and transfers carry them across; stock brought in
   without them (opening stock, count gains, older bills) is on hand without a serial number (snUntracked). Standard cost
   revaluations (e.cmr) move nothing. */
const SN_ST = {on:["On hand", "ok"], sold:["Sold", "muted"], vend:["Returned to vendor", "muted"], dmg:["Returned damaged", "warn"], out:["Out of stock", "warn"]};
const snParse = v => Array.isArray(v) ? v.map(String) : String(v || "").split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
const snNeeded = kind => kind === "ap" || kind === "ar" || kind === "sr";
const snDocKind = e => e.sr ? "sr" : e.cn ? (e.cn.kind === "ar" ? "cn" : "dn") : e.inv ? e.inv.kind : "";
const snItems = () => items().filter(x => x.serial || books.entries.some(e => e.lines.some(l => l.item === x.id && l.sn)));
let snCache = null;
// {item id: Map(serial: {sn, item, loc, st, first, hist:[{e, loc, kind, party}]})}, in the order first received.
function snData(asOf = "9999-12-31", exceptId = ""){
  const ck = `${asOf}|${exceptId}|${books.entries.length}|${books.savedAt || 0}|${items().filter(x => x.serial).length}`;
  if (snCache && snCache.k === ck && snCache.b === books) return snCache.m;
  const m = new Map(), tracked = new Set(items().filter(x => x.serial).map(x => x.id));
  const get = (item, sn) => { let I = m.get(item); if (!I) m.set(item, I = new Map()); let r = I.get(sn); if (!r) I.set(sn, r = {sn, item, loc:"", st:"", first:"", hist:[]}); return r; };
  const onAt = (item, loc) => [...(m.get(item) || new Map()).values()].filter(r => r.st === "on" && r.loc === loc);
  const move = (e, item, sn, st, loc, kind) => { const r = get(item, sn); r.st = st; r.loc = st === "on" ? loc : ""; if (!r.first) r.first = e.date; r.hist.push({e, loc, kind, party:lotParty(e)}); };
  const take = (item, loc, n, named) => named && named.length ? named : onAt(item, loc).slice(0, Math.max(0, Math.round(n))).map(r => r.sn);
  for (const e of books.entries){
    if (e.date > asOf) break;
    if (e.id === exceptId || e.cmr || !e.lines.some(l => l.item && (tracked.has(l.item) || l.sn))) continue;
    const dk = snDocKind(e), mine = l => l.item && (tracked.has(l.item) || l.sn);
    if (dk){
      for (const l of e.lines){
        if (!mine(l)) continue;
        if (dk === "ap" && l.qty > 0 && !l.auto) for (const s of l.sn || []) move(e, l.item, s, "on", l.loc, "Received");
        else if ((dk === "ar" || dk === "sr") && l.sq > 0) for (const s of take(l.item, l.loc, l.sq, l.sn)) move(e, l.item, s, "sold", l.loc, "Sold");
        else if (dk === "cn" && l.sq < 0) for (const s of l.sn || []) move(e, l.item, s, e.cn.dmg ? "dmg" : "on", l.loc, e.cn.dmg ? "Returned damaged" : "Returned by the customer");
        else if (dk === "dn" && l.auto === "adj" && l.fix != null){ const out = e.lines.find(k => k.ag === l.ag && k.auto === "out"); if (out) for (const s of take(l.item, out.loc, -out.qty, l.sn)) move(e, l.item, s, "vend", out.loc, "Returned to vendor"); }
      }
      continue;
    }
    for (const l of e.lines){
      if (!mine(l) || !l.qty) continue;
      if (!l.ag){ if (l.qty > 0) for (const s of l.sn || []) move(e, l.item, s, "on", l.loc, invKind(e, l)); else for (const s of take(l.item, l.loc, -l.qty, l.sn)) move(e, l.item, s, "out", l.loc, invKind(e, l)); continue; }
      if (l.qty > 0) continue;
      const inn = e.lines.find(k => k.ag === l.ag && k.auto === "in" && k.item === l.item), sns = take(l.item, l.loc, -l.qty, l.sn);
      for (const s of sns) inn ? move(e, l.item, s, "on", inn.loc, "Transferred") : move(e, l.item, s, "out", l.loc, invKind(e, l));
    }
  }
  snCache = {k:ck, b:books, m};
  return m;
}
// Units on hand without a serial number, by location: [{loc, q}].
function snUntracked(itemId){
  const I = snData().get(itemId) || new Map(), out = [];
  for (const s of stockSums().values()){
    if (s.item !== itemId) continue;
    const n = [...I.values()].filter(r => r.st === "on" && r.loc === s.loc).length, q = Math.round((s.q - n) * 10000) / 10000;
    if (q) out.push({loc:s.loc, q});
  }
  return out;
}
// The problem with one form line's serial numbers, or "".
function snLineProb(D, it, q, loc, sns, seen){
  if (!Number.isInteger(q)) return `${it.code} has serial numbers, so its quantity must be a whole number`;
  if (!sns.length && !snNeeded(D.kind)) return "";
  if (sns.length !== q) return sns.length ? `${plural(sns.length, "serial number", "serial numbers")} for ${fmtQty(q)} of ${it.code}. Enter one for each unit, separated by commas` : `enter ${q === 1 ? "the serial number" : `the ${q} serial numbers`} for ${it.code}, separated by commas`;
  const dup = sns.find((s, i) => sns.indexOf(s) !== i || seen.has(it.id + "|" + s));
  if (dup) return `serial number ${dup} of ${it.code} is entered twice`;
  for (const s of sns) seen.add(it.id + "|" + s);
  const I = snData(D.kind === "ap" ? "9999-12-31" : D.date || TODAY, D.id || "").get(it.id) || new Map(), lc = id => (locById(id) || {}).code || "?";
  for (const s of sns){
    const r = I.get(s), on = r && r.st === "on";
    if (D.kind === "ap" && on) return `${it.code} serial number ${s} is already in stock at ${lc(r.loc)}`;
    if (D.kind === "cn" && on) return `${it.code} serial number ${s} is in stock, so it can’t come back from a customer`;
    if (D.kind !== "ap" && D.kind !== "cn" && !(on && r.loc === loc)) return on ? `${it.code} serial number ${s} is at ${lc(r.loc)}, not ${lc(loc)}` : `${it.code} serial number ${s} isn’t in stock${D.date ? ` on ${fmtDate(D.date)}` : ""}`;
  }
  return "";
}
// Invoices, bills and credit notes print the serial numbers after the lots.
const snLotText = lotText;
lotText = function(e, itemId){
  const sns = e.lines.filter(l => l.item === itemId && l.sn).flatMap(l => l.sn);
  return [snLotText(e, itemId), sns.length ? (sns.length === 1 ? "Serial number " : "Serial numbers ") + sns.join(", ") : ""].filter(Boolean).join("; ");
};
// The item window's serial numbers on hand.
const snLotItemHtml = lotItemHtml;
lotItemHtml = function(x){
  const base = snLotItemHtml(x);
  if (!x.serial && !snItems().includes(x)) return base;
  const on = [...(snData().get(x.id) || new Map()).values()].filter(r => r.st === "on"), un = snUntracked(x.id), lc = id => (locById(id) || {}).code || "";
  return base + `<h3>Serial numbers on hand</h3>${on.length ? `<p style="margin:4px 0">${on.map(r => `<button class="acct" data-act="sn-open" data-k="${esc(x.id + "|" + r.sn)}">${esc(r.sn)}</button> <span class="hint">${esc(lc(r.loc))}</span>`).join(", ")}</p>` : `<p class="hint" style="margin:4px 0">None on hand.${x.serial ? " Bills for this item ask for a serial number per unit." : ""}</p>`}
    ${un.length ? `<p class="hint" style="margin:4px 0">Without a serial number: ${esc(un.map(u => `${lc(u.loc)} ${fmtQty(u.q)}`).join(", "))}.</p>` : ""}`;
};
const snState = () => (ui.x ||= {}).sn || (ui.x.sn = {q:"", item:"", st:"", open:""});
function renderSerials(){
  const S = snState(), data = snData(), its = snItems().sort(byCodeStr), q = keyOf(S.q), lc = id => (locById(id) || {}).code || "";
  const all = [...data.values()].flatMap(I => [...I.values()]);
  const list = all.filter(r => (!S.item || r.item === S.item) && (!S.st || r.st === S.st) && (!q || keyOf(r.sn).includes(q) || keyOf((itemById(r.item) || {}).code).includes(q)))
    .sort((a, b) => byCodeStr(itemById(a.item) || {}, itemById(b.item) || {}) || nameCmp(a.sn, b.sn));
  const open = S.open ? all.find(r => r.item + "|" + r.sn === S.open) : null;
  const rows = list.slice(0, 500).map(r => { const x = itemById(r.item) || {}, lastH = r.hist[r.hist.length - 1], st = SN_ST[r.st] || ["", "muted"], k = r.item + "|" + r.sn;
    return `<tr class="${open === r ? "on" : ""}"><td class="l"><button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code || "")}</button></td><td class="l">${esc(x.name || "")}</td>
      <td class="l"><button class="acct" data-act="sn-open" data-k="${esc(k)}" aria-pressed="${open === r}">${esc(r.sn)}</button></td><td>${stPill(st[0], st[1])}</td><td>${esc(lc(r.loc))}</td><td>${fmtDate(r.first)}</td>
      <td class="l">${lastH ? `${fmtDate(lastH.e.date)} ${esc(lastH.kind)}${lastH.party ? ", " + esc(lastH.party.name) : ""}` : ""}</td></tr>`; }).join("");
  let detail = "";
  if (open){
    const x = itemById(open.item) || {};
    detail = `<section class="panel stack" id="sn-detail"><div class="ent-head"><h2>${esc(x.code || "")} serial number ${esc(open.sn)}</h2><button class="btn" data-act="sn-open" data-k="">Close</button></div>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Date</th><th class="l">Document</th><th class="l">What happened</th><th class="l">Customer or vendor</th><th>Location</th></tr></thead><tbody>
      ${open.hist.map(h => { const D = docOf(h.e);
        return `<tr><td>${fmtDate(h.e.date)}</td><td class="l">${D ? `<button class="acct" data-act="doc-view" data-id="${h.e.id}">${esc(D.no)}</button>` : `<button class="acct" data-act="edit" data-id="${h.e.id}" data-je="1">${esc(h.e.no)}</button>`}</td><td class="l">${esc(h.kind)}</td><td class="l">${esc(h.party ? h.party.name : "")}</td><td>${esc(lc(h.loc))}</td></tr>`; }).join("")}</tbody></table></div></section>`;
  }
  const untracked = its.map(x => ({x, u:snUntracked(x.id)})).filter(y => y.u.length);
  return `<div class="stack" style="max-width:1180px;margin:0 auto"><section class="panel stack">
    <div class="fields hdr" style="margin:0">
      <label>Item<select data-sn="item"><option value="">All items</option>${its.map(x => `<option value="${x.id}" ${x.id === S.item ? "selected" : ""}>${esc(itemLabel(x))}</option>`).join("")}</select></label>
      <label>Status<select data-sn="st"><option value="">Any status</option>${Object.entries(SN_ST).map(([k, v]) => `<option value="${k}" ${k === S.st ? "selected" : ""}>${v[0]}</option>`).join("")}</select></label>
      <label>Find a serial number<input type="search" data-sn-q value="${esc(S.q)}" placeholder="Serial number or SKU"></label></div>
    <p class="hint" style="margin:0">Turn on Track serial numbers in an item’s window. Bills, invoices and sales receipts for it then ask for one serial number per unit, and only take ones in stock at that location. Select a serial number to see where it has been and who bought it.</p>
    ${untracked.length ? `<p class="msg warn" style="margin:0">On hand without serial numbers: ${esc(untracked.map(y => `${y.x.code} ${y.u.map(u => `${fmtQty(u.q)} at ${lc(u.loc)}`).join(", ")}`).join("; "))}. These came in before tracking started or on opening stock and count gains.</p>` : ""}
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Serial number</th><th>Status</th><th>Location</th><th>First received</th><th class="l">Last movement</th></tr></thead><tbody>${rows}</tbody></table></div>${list.length > 500 ? `<p class="hint">Showing 500 of ${list.length}. Search to narrow them down.</p>` : ""}`
      : emptyState(all.length ? "No serial numbers match" : "No serial numbers yet", all.length ? "Try another serial number, item or status." : "Turn on Track serial numbers for an item in its window, then enter them on the bills that buy it.", "")}
  </section>${detail}</div>`;
}
VIEWS["serial-numbers"] = "Serial numbers";
REPORT_DESC["serial-numbers"] = "Every serial number: in stock and where, or who bought it, with its full history.";
X.view["serial-numbers"] = renderSerials;
X.act["sn-open"] = b => { const S = snState(); S.open = b.dataset.k; closeDlg("#ledger"); if (ui.view !== "serial-numbers"){ const k = S.open; reportDefaults(); snState().open = k; go("serial-numbers"); } else render(); };
X.input.push(t => {
  if (!t.hasAttribute("data-sn-q")) return false;
  const S = snState(); S.q = t.value; S.open = ""; render();
  const n = document.querySelector("[data-sn-q]"); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); }
  return true;
});
X.change.push(t => { if (!t.dataset.sn) return false; const S = snState(); S[t.dataset.sn] = t.value; S.open = ""; render(); return true; });
