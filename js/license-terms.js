"use strict";
/* ---------- License terms: dates, sell-off periods and territories ----------
   On each licensor record (books.licensors): start? and end? (yyyy-mm-dd), selloff (days after the end when existing stock may still
   be sold), locs (location ids it may be sold at; empty = all) and chs (sales channels, "ws" and/or "rt"; empty = both).
   Customer invoices check each licensed item against its licensor's terms on the invoice date (licTermsOn picks the licensor the
   item had then): problems stop the save until "Sell anyway" is ticked (D.licOk = their signature). Home lists licenses ending
   in the next 60 days, sell-off periods running, and stock left under ended licenses. */
const LIC_SOON = 60;
const licSellEnd = L => L.end ? addDays(L.end, Math.max(0, +L.selloff || 0)) : "";
function licStatus(L, date = TODAY){
  if (L.start && date < L.start) return {k:"future", text:`Starts ${fmtDate(L.start)}`};
  if (!L.end) return {k:"on", text:"No end date"};
  if (date <= L.end) return {k:"on", text:`Ends ${fmtDate(L.end)}`};
  const se = licSellEnd(L);
  if (date <= se) return {k:"selloff", text:`Sell-off until ${fmtDate(se)}`};
  return {k:"ended", text:`Ended ${fmtDate(L.end)}`};
}
// What's wrong with selling item x on a date, at a location, to a customer: {bad:[], info:[]}.
function licSaleProblems(x, date, locId, cust){
  const out = {bad:[], info:[]}; if (!x || !date) return out;
  const T = licTermsOn(x, date); if (T.lic !== "lic" || !T.licensor) return out;
  const L = royLicRec(T.licensor), who = `${x.code} (${L.name})`, st = licStatus(L, date);
  if (st.k === "future") out.bad.push(`${who}: the license starts ${fmtDate(L.start)}`);
  else if (st.k === "ended") out.bad.push(`${who}: the license ended ${fmtDate(L.end)}${+L.selloff ? `, and its sell-off period ended ${fmtDate(licSellEnd(L))}` : ""}`);
  else if (st.k === "selloff") out.info.push(`${who}: in the sell-off period, which ends ${fmtDate(licSellEnd(L))}`);
  if ((L.locs || []).length && locId && !L.locs.includes(locId)) out.bad.push(`${who}: not licensed for sale at ${dimLabel(locById(locId) || {code:"", name:"this location"})}`);
  const ch = cust && cust.channel === "retail" ? "rt" : "ws";
  if ((L.chs || []).length && !L.chs.includes(ch)) out.bad.push(`${who}: not licensed for ${ch === "rt" ? "retail" : "wholesale"} sales${cust ? ` (${cust.name} is a ${ch === "rt" ? "retail" : "wholesale"} customer)` : ""}`);
  return out;
}
// The invoices form.
function licDocCheck(D){
  const res = {bad:[], info:[]}; if (D.kind !== "ar" && D.kind !== "sr") return res;
  const cust = partyById(D.party), seen = new Set();
  for (const r of D.lines){
    const it = itemFromText(r.t); if (!it) continue;
    const p = licSaleProblems(it, D.date, r.loc || D.loc, cust);
    for (const k of ["bad", "info"]) for (const m of p[k]) if (!seen.has(m)){ seen.add(m); res[k].push(m); }
  }
  res.sig = res.bad.join("\n");
  return res;
}
function licDocMsg(D){
  const r = licDocCheck(D); if (!r.bad.length || D.licOk === r.sig) return "";
  return "This invoice breaks a license’s terms. Check the list, then tick Sell anyway if it’s allowed.";
}
function licDocHtml(D){
  const r = licDocCheck(D); if (!r.bad.length && !r.info.length) return "";
  return `<div class="po-match${r.bad.length ? " bad" : ""}" style="margin-top:10px">
    <strong>${r.bad.length ? "License terms" : "Licensing"}</strong>
    <ul>${[...r.bad, ...r.info].map(m => `<li>${esc(m)}</li>`).join("")}</ul>
    ${r.bad.length ? `<label class="inline"><input type="checkbox" data-doc="licOk" ${D.licOk === r.sig ? "checked" : ""}> Sell anyway</label>
    <span class="hint">For example, the licensor agreed to it in writing. Change the dates, territory or channels under Royalties, License terms.</span>` : ""}
  </div>`;
}
/* Buying licensed stock: a warning when the license has ended or is in its sell-off period, or when, at the last 90 days' sales rate,
   stock on hand plus on order plus this quantity would last past the end of the sell-off period. Returns "" or the warning. */
const LIC_RATE_DAYS = 90;
function licSoldPerDay(id){
  const from = addDays(TODAY, -LIC_RATE_DAYS); let q = 0;
  for (let i = books.entries.length - 1; i >= 0; i--){ const e = books.entries[i]; if (e.date > TODAY) continue; if (e.date < from) break; for (const l of e.lines) if (l.item === id && l.sq) q += e.revOf ? -l.sq : l.sq; }
  return Math.max(0, q) / LIC_RATE_DAYS;
}
function licBuyWarning(x, q, onHand, onOrder){
  if (!x || x.lic !== "lic" || !x.licensor) return "";
  const L = royLicRec(x.licensor), st = licStatus(L), name = `${x.code} (${L.name})`;
  if (st.k === "ended") return `${name}: the license ended ${fmtDate(L.end)}${+L.selloff ? ` and the sell-off period ${fmtDate(licSellEnd(L))}` : ""}, so new stock can’t be sold.`;
  if (!L.end) return "";
  const se = licSellEnd(L), days = daysBetween(TODAY, se), rate = licSoldPerDay(x.id), total = Math.max(0, onHand) + Math.max(0, onOrder) + q;
  if (st.k === "selloff" && !rate) return `${name}: the license has ended and is in its sell-off period until ${fmtDate(se)}, with no sales in the last ${LIC_RATE_DAYS} days.`;
  if (!rate) return days <= LIC_SOON * 3 ? `${name}: no sales in the last ${LIC_RATE_DAYS} days, and selling under the license ends ${fmtDate(se)}.` : "";
  const sellable = rate * Math.max(0, days), left = total - sellable;
  if (left <= 1e-9) return "";
  const out = addDays(TODAY, Math.ceil(total / rate));
  return `${name}: at the recent rate of ${fmtQty(Math.round(rate * 30 * 10) / 10)} a month, ${fmtQty(Math.round(total * 10) / 10)} on hand and on order with this would last until about ${fmtDate(out)}, after selling under the license ends ${fmtDate(se)}. About ${fmtQty(Math.ceil(left))} may be left unsold.`;
}
// The purchase order form: a warning for each licensed item line.
function licOrdHtml(f){
  if (!f || f.kind !== "po") return "";
  const stock = stockByItem(TODAY), on = ordOnOrder(), own = f.id ? ordById(f.id) : null, qs = new Map();
  for (const r of f.lines){ const it = itemFromText(r.t), q = parseQty(r.q) * (it ? pkN(r) : 1); if (it && q > 0) qs.set(it.id, (qs.get(it.id) || 0) + q); }
  const warns = [];
  for (const [id, q] of qs){
    const mine = own && ordStatus(own) === "open" ? own.lines.filter(l => l.item === id).reduce((t, l) => t + l.q, 0) : 0;
    const w = licBuyWarning(itemById(id), q, (stock.get(id) || {q:0}).q, (on.get(id) || 0) - mine); if (w) warns.push(w);
  }
  return warns.length ? `<div class="po-match bad"><strong>License terms</strong><ul>${warns.map(w => `<li>${esc(w)}</li>`).join("")}</ul><span class="hint">${typeof laOrdBlock === "function" && laOrdBlock(f) ? "Items not approved by their licensor stop the order until the approval is recorded under Royalties, Product approvals." : "You can still save the order."} License dates and sell-off periods are under Royalties, License terms.</span></div>` : "";
}
// A short note for the items table.
function licBadge(x){
  if (x.lic !== "lic" || !x.licensor) return "";
  const st = licStatus(royLicRec(x.licensor));
  return st.k === "ended" ? ` <span class="bad" style="font-size:.85em">License ended</span>` : st.k === "selloff" ? ` <span class="hint">Sell-off</span>` : "";
}
// Home: what needs attention.
function licAttention(att, stock){
  const soon = [], off = [], ended = new Set();
  for (const L0 of licensors()){
    const L = royLicRec(L0.name), st = licStatus(L);
    if (st.k === "on" && L.end && daysBetween(TODAY, L.end) <= LIC_SOON) soon.push(L);
    else if (st.k === "selloff") off.push(L);
    else if (st.k === "ended") ended.add(keyOf(L.name));
  }
  if (soon.length) att.push(["lic", soon.length === 1 ? `${soon[0].name}’s license ends ${fmtDate(soon[0].end)}` : `${plural(soon.length, "license ends", "licenses end")} in the next ${LIC_SOON} days`, null]);
  if (off.length) att.push(["lic", off.length === 1 ? `${off[0].name}’s sell-off period ends ${fmtDate(licSellEnd(off[0]))}` : `${plural(off.length, "license is", "licenses are")} in their sell-off period`, null]);
  const left = items().filter(x => x.lic === "lic" && ended.has(keyOf(x.licensor)) && (stock.get(x.id) || 0) > 0).length;
  if (left) att.push(["lic", `${plural(left, "item has", "items have")} stock left under an ended license`, null]);
}
// The panel under Items.
function licTermsPanel(){
  const list = licensors(); if (!list.length) return "";
  const locs = [...books.locations].sort(byCodeStr), m = ui.licTermMsg;
  const rows = list.map(L0 => {
    const L = royLicRec(L0.name), st = licStatus(L), n = esc(L.name), sl = L.locs || [], sc = L.chs || [];
    if (!rowEdOn("lterm", L.name)) return `<tr><td class="l"><b>${n}</b><div class="${st.k === "ended" ? "bad" : "hint"}">${esc(st.text)}</div></td>
      <td>${L.start ? fmtDate(L.start) : `<span class="hint">None</span>`}</td><td>${L.end ? fmtDate(L.end) : `<span class="hint">None</span>`}</td>
      <td class="amt">${+L.selloff || `<span class="hint">0</span>`}</td>
      <td>${sl.length ? esc(sl.map(id => (locById(id) || {}).code || "").filter(Boolean).sort().join(", ")) : "All locations"}</td>
      <td>${!sc.length || sc.length === 2 ? "Wholesale and retail" : sc.includes("ws") ? "Wholesale" : "Retail"}</td>
      ${rowEdCell("lterm", L.name, L.name)}</tr>`;
    return `<tr class="row-ed"><td class="l"><b>${n}</b><div class="${st.k === "ended" ? "bad" : "hint"}">${esc(st.text)}</div></td>
      <td>${dateBox(`data-licterm="start" data-name="${n}" aria-label="License start for ${n}"`, L.start || "")}</td>
      <td>${dateBox(`data-licterm="end" data-name="${n}" aria-label="License end for ${n}"`, L.end || "")}</td>
      <td class="amt"><input class="terms" inputmode="numeric" data-licterm="selloff" data-name="${n}" value="${+L.selloff || ""}" placeholder="0" aria-label="Sell-off days for ${n}"></td>
      <td><details><summary>${sl.length ? esc(sl.map(id => (locById(id) || {}).code || "").filter(Boolean).sort().join(", ")) : "All locations"}</summary>
        ${locs.map(x => `<label class="inline"><input type="checkbox" data-licloc="${x.id}" data-name="${n}" ${sl.includes(x.id) ? "checked" : ""}> ${esc(dimLabel(x))}</label>`).join("")}</details></td>
      <td><label class="inline"><input type="checkbox" data-licch="ws" data-name="${n}" ${!sc.length || sc.includes("ws") ? "checked" : ""}> Wholesale</label>
        <label class="inline"><input type="checkbox" data-licch="rt" data-name="${n}" ${!sc.length || sc.includes("rt") ? "checked" : ""}> Retail</label></td>
      ${rowEdCell("lterm", L.name, L.name)}</tr>`;
  }).join("");
  return `<section class="panel stack" id="lic-terms">
    <h2>License terms</h2>
    <p class="hint" style="margin:0">When each license runs, how many days after it ends existing stock may still be sold, and where and to whom. Customer invoices check licensed items against these and won’t save a sale outside them unless you tick Sell anyway. Leave the locations unticked to allow all of them.</p>
    ${m ? `<p class="msg${m.bad ? " bad" : " ok"}" style="margin:0">${esc(m.text)}</p>` : ""}
    <div class="st-wrap"><table class="accts"><thead><tr><th>Licensor</th><th>Start</th><th>End</th><th class="amt">Sell-off (days)</th><th>Territory</th><th>Channels</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  </section>`;
}
function licTermChange(name, k, v){
  const L = licRecord(name); v = String(v || "").trim();
  if (k === "selloff"){ const n = v === "" ? 0 : Number(v); if (!Number.isInteger(n) || n < 0 || n > 3650){ ui.licTermMsg = {bad:true, text:"Sell-off must be a whole number of days, or blank."}; render(); return; } if (n) L.selloff = n; else delete L.selloff; }
  else { if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)){ ui.licTermMsg = {bad:true, text:"Enter a date, or clear it."}; render(); return; }
    const start = k === "start" ? v : L.start, end = k === "end" ? v : L.end;
    if (start && end && end < start){ ui.licTermMsg = {bad:true, text:`The end date must be after the start date, so ${name}’s ${k === "start" ? "start" : "end"} wasn’t changed.`}; render(); return; }
    if (v) L[k] = v; else delete L[k]; }
  ui.licTermMsg = {text:`Saved ${name}’s license terms.`}; persist(); render();
}
function licTermLoc(name, id, on){ const L = licRecord(name), s = new Set(L.locs || []); if (on) s.add(id); else s.delete(id); if (s.size) L.locs = [...s]; else delete L.locs; ui.licTermMsg = {text:`Saved ${name}’s territory.`}; persist(); render(); }
function licTermCh(name, ch, on){
  const L = licRecord(name), s = new Set((L.chs || []).length ? L.chs : ["ws", "rt"]); if (on) s.add(ch); else s.delete(ch);
  if (!s.size){ ui.licTermMsg = {bad:true, text:"Keep at least one channel ticked."}; render(); return; }
  if (s.size === 2) delete L.chs; else L.chs = [...s];
  ui.licTermMsg = {text:`Saved ${name}’s channels.`}; persist(); render();
}
