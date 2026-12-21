"use strict";
/* ---------- Purchase requisitions (Create, Purchases, view "requisitions") ----------
   Anyone who can save asks for something to be bought: books.reqs [{id, no REQ-0001, by, at, date, need, v? (vendor id),
   loc, dept, memo, lines [{item?, a?, desc, q, p (estimated cents per unit)}], st "sub"|"apd"|"rej"|"po", apBy?, apAt?, why?, po?}].
   Someone with the approve permission (rolePerm("approve"): the owner, or a custom role with it) approves or rejects it, with a
   reason. Make purchase orders turns approved requisitions into purchase orders, one per vendor (o.reqs = their ids;
   the requisitions get st "po" and po = the order id). Requisitions post nothing. Home counts those waiting for approval. */
const reqs = () => books.reqs || (books.reqs = []);
const rqState = () => (ui.x ||= {}).rq || (ui.x.rq = {form:null, show:"open", msg:"", bad:false, rej:null});
const rqNextNo = () => { let n = nextNo(reqs().map(r => r.no), "REQ-0001"); while (reqs().some(r => r.no === n)) n = bumpNo(n); return n; };
const rqTotal = r => r.lines.reduce((t, l) => t + Math.round(l.q * l.p), 0);
const rqWho = () => userName() || ({owner:"Owner", bk:"Bookkeeper", ro:"Read only"}[roleNow()] || "Owner");
const rqBlank = () => ({t:"", a:"", desc:"", q:"", p:""});
function rqNew(){
  const d = bkDefaultDims();
  return {id:"", date:TODAY, need:"", v:"", loc:onlyId(books.locations) || d.loc, dept:onlyId(books.departments) || d.dept, memo:"", lines:[rqBlank(), rqBlank()]};
}
function rqSave(){
  const S = rqState(), f = S.form; if (!f) return;
  const fail = m => { S.msg = m; S.bad = true; render(); };
  if (!locById(f.loc) || !deptById(f.dept)) return fail("Choose a location and department.");
  if (f.v && (!partyById(f.v) || partyById(f.v).kind !== "vendor")) return fail("Choose a vendor from the list, or leave it blank for purchasing to choose.");
  const lines = [];
  for (const [i, r] of f.lines.entries()){
    const any = String(r.t).trim() || r.a || String(r.desc).trim() || String(r.q).trim() || String(r.p).trim(); if (!any) continue;
    const it = String(r.t).trim() ? itemFromText(r.t) : null, ln = `Line ${i + 1}`;
    if (String(r.t).trim() && !it) return fail(`${ln}: there’s no item with SKU ${String(r.t).trim()}.`);
    if (!it && !r.a) return fail(`${ln}: choose an item, or an account for something that isn’t stocked.`);
    if (!it && !String(r.desc).trim()) return fail(`${ln}: say what’s needed.`);
    const q = parseQty(r.q); if (!(q > 0)) return fail(`${ln}: type the quantity needed.`);
    if (it){ const qp = qtyProb(it, q); if (qp) return fail(`${ln}: ${qp}`); }
    const p = String(r.p).trim() === "" ? 0 : parseAmt(r.p); if (isNaN(p) || p < 0) return fail(`${ln}: type the estimated cost per unit, or leave it blank.`);
    lines.push(it ? {item:it.id, desc:String(r.desc).trim() || it.name, q, p} : {a:r.a, desc:String(r.desc).trim(), q, p});
  }
  if (!lines.length) return fail("Add at least one line saying what’s needed.");
  const old = f.id && reqs().find(r => r.id === f.id);
  if (old && old.st === "po") return fail("This requisition is already on a purchase order. Change the purchase order instead.");
  const r = old || {id:uid(), no:rqNextNo(), by:rqWho(), at:new Date().toISOString()};
  Object.assign(r, {date:f.date || TODAY, need:f.need || "", v:f.v || "", loc:f.loc, dept:f.dept, memo:String(f.memo).trim(), lines, st:"sub"}); delete r.apBy; delete r.apAt; delete r.why;
  if (!old) reqs().push(r);
  S.form = null; S.msg = `${old ? "Changed" : "Sent"} requisition ${r.no} for approval.`; S.bad = false; persist(); render();
}
function rqForm(r){
  const last = ordLastBuys();
  return {id:r.id, date:r.date, need:r.need, v:r.v, loc:r.loc, dept:r.dept, memo:r.memo, lines:[...r.lines.map(l => { const it = l.item && itemById(l.item); return {t:it ? itemLabel(it) : "", a:l.a || "", desc:l.desc, q:fmtQty(l.q), p:l.p ? centsToInput(l.p) : (it && buyCost(it, TODAY, (last.get(it.id) || {}).cost) ? centsToInput(buyCost(it, TODAY, (last.get(it.id) || {}).cost)) : "")}; }), rqBlank()]};
}
function rqApprove(id){
  const r = reqs().find(x => x.id === id), S = rqState(); if (!r || r.st !== "sub") return;
  if (!rolePerm("approve")){ S.msg = "Only someone who can approve can approve requisitions."; S.bad = true; render(); return; }
  Object.assign(r, {st:"apd", apBy:rqWho(), apAt:TODAY}); S.msg = `Approved ${r.no}.`; S.bad = false; persist(); render();
}
function rqReject(){
  const S = rqState(), j = S.rej, r = j && reqs().find(x => x.id === j.id); if (!r) return;
  if (!rolePerm("approve")){ S.msg = "Only someone who can approve can reject requisitions."; S.bad = true; render(); return; }
  if (!String(j.why).trim()){ S.msg = "Say why, so the person who asked knows what to change."; S.bad = true; render(); return; }
  Object.assign(r, {st:"rej", apBy:rqWho(), apAt:TODAY, why:String(j.why).trim()}); S.rej = null; S.msg = `Rejected ${r.no}.`; S.bad = false; persist(); render();
}
// Approved requisitions with a vendor become purchase orders, one per vendor.
function rqMakePos(){
  const S = rqState(), ready = reqs().filter(r => r.st === "apd");
  if (!ready.length){ S.msg = "There are no approved requisitions to order."; S.bad = true; render(); return; }
  const noV = ready.filter(r => !partyById(r.v));
  const by = new Map(); for (const r of ready.filter(r => partyById(r.v))){ const k = `${r.v}|${r.loc}|${r.dept}`; if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  const made = [];
  for (const group of by.values()){
    const f = group[0], need = group.map(r => r.need).filter(Boolean).sort()[0] || "";
    const o = {id:uid(), kind:"po", no:ordNextNo("po"), party:f.v, date:TODAY, due:need, memo:`From ${group.map(r => r.no).join(", ")}`, loc:f.loc, dept:f.dept, status:"open", reqs:group.map(r => r.id),
      lines:group.flatMap(r => r.lines.map(l => ({id:"l" + uid(), ...(l.item ? {item:l.item} : {a:l.a}), desc:l.desc, q:l.q, p:l.p})))};
    orders().push(o); for (const r of group){ r.st = "po"; r.po = o.id; } made.push(o);
  }
  S.msg = made.length ? `Made ${plural(made.length, "purchase order", "purchase orders")}: ${made.map(o => o.no).join(", ")}. Check the costs and email them from Quotes & orders, Purchase orders.${noV.length ? ` ${plural(noV.length, "approved requisition has", "approved requisitions have")} no vendor yet: choose one on ${noV.map(r => r.no).join(", ")}.` : ""}`
    : `Choose a vendor on ${noV.map(r => r.no).join(", ")} first.`;
  S.bad = !made.length; if (made.length) persist(); render();
}
const rqPill = r => r.st === "sub" ? stPill("Waiting for approval", "warn") : r.st === "apd" ? stPill("Approved", "ok", r.apBy ? `By ${r.apBy}` : "") : r.st === "rej" ? stPill("Rejected", "bad", r.why || "") : stPill(ordById(r.po) ? `On ${ordById(r.po).no}` : "Ordered", "muted");
function rqFormHtml(){
  const S = rqState(), f = S.form, accts = sortedAccounts().filter(a => !a.header && !subOf(a.id));
  return `<section class="panel stack"><h2>${f.id ? "Change requisition" : "New requisition"}</h2>
    <div class="fields hdr"><label><span class="lbl">Date</span><input type="date" data-rq="date" value="${esc(f.date)}"></label>
      <label><span class="lbl">Needed by</span><input type="date" data-rq="need" value="${esc(f.need)}"></label>
      <label><span class="lbl">Vendor</span><select data-rq="v"><option value="">Purchasing chooses</option>${pickParties("vendor", f.v).map(p => `<option value="${p.id}" ${p.id === f.v ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Location${REQ}</span><select data-rq="loc">${[...books.locations].sort(byCodeStr).map(l => `<option value="${l.id}" ${l.id === f.loc ? "selected" : ""}>${esc(dimLabel(l))}</option>`).join("")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-rq="dept">${[...books.departments].sort(byCodeStr).map(d => `<option value="${d.id}" ${d.id === f.dept ? "selected" : ""}>${esc(dimLabel(d))}</option>`).join("")}</select></label></div>
    <label><span class="lbl">Why it’s needed</span><input data-rq="memo" value="${esc(f.memo)}"></label>
    <div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Or account</th><th class="l">Description</th><th>Quantity</th><th>Estimated cost each</th></tr></thead><tbody>
      ${f.lines.map((r, i) => `<tr data-ri="${i}"><td><input data-rq-l="t" list="item-dl" value="${esc(r.t)}" aria-label="SKU, line ${i + 1}" style="width:11em"></td>
        <td><select data-rq-l="a" aria-label="Account, line ${i + 1}" ${String(r.t).trim() ? "disabled" : ""}><option value="">–</option>${accts.map(a => `<option value="${a.id}" ${a.id === r.a ? "selected" : ""}>${esc(a.code)} ${esc(a.name)}</option>`).join("")}</select></td>
        <td><input data-rq-l="desc" value="${esc(r.desc)}" aria-label="Description, line ${i + 1}"></td>
        <td><input inputmode="decimal" data-rq-l="q" value="${esc(r.q)}" style="width:6em;text-align:right" aria-label="Quantity, line ${i + 1}"></td>
        <td><input inputmode="decimal" data-rq-l="p" value="${esc(r.p)}" style="width:8em;text-align:right" aria-label="Estimated cost, line ${i + 1}"></td></tr>`).join("")}
    </tbody></table></div>${itemList()}
    <div class="form-foot"><button class="btn" data-act="rq-line">Add a line</button><span style="flex:1"></span><button class="btn" data-act="rq-cancel">Cancel</button><button class="btn primary" data-act="rq-save">${f.id ? "Save and send again" : "Send for approval"}</button></div></section>`;
}
function renderReqs(){
  const S = rqState(), can = rolePerm("approve"), list = reqs().filter(r => S.show === "all" || r.st === "sub" || r.st === "apd").slice().sort((a, b) => b.date.localeCompare(a.date) || b.no.localeCompare(a.no));
  const apd = reqs().filter(r => r.st === "apd").length;
  const rows = list.map(r => { const v = partyById(r.v), items = r.lines.map(l => `${l.item ? esc((itemById(l.item) || {}).code || "") : esc(l.desc)} × ${fmtQty(l.q)}`).join(", ");
    const main = r.st === "sub" && can ? `<button class="btn mini-btn primary" data-act="rq-approve" data-id="${r.id}">Approve</button>` : r.st === "po" && ordById(r.po) ? `<button class="btn mini-btn" data-act="ord-edit" data-id="${r.po}">View order</button>` : `<button class="btn mini-btn" data-act="rq-edit" data-id="${r.id}">${r.st === "po" ? "View" : "Change"}</button>`;
    return `<tr><td class="l"><strong>${esc(r.no)}</strong></td><td>${fmtDate(r.date, true)}</td><td class="l">${esc(r.by)}</td><td class="l" style="white-space:normal">${items}${r.memo ? `<br><span class="hint">${esc(r.memo)}</span>` : ""}</td>
      <td class="l">${r.st === "apd" ? `<select data-rq-v="${r.id}" aria-label="Vendor for ${esc(r.no)}"><option value="">Choose vendor</option>${pickParties("vendor", r.v).map(p => `<option value="${p.id}" ${p.id === r.v ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</select>` : esc(v ? v.name : "–")}</td>
      <td>${r.need ? fmtDate(r.need, true) : "–"}</td><td class="amt">${money(rqTotal(r), false)}</td><td>${rqPill(r)}${r.st === "rej" && r.why ? `<br><span class="hint">${esc(r.why)}</span>` : ""}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(main, [r.st === "sub" && can ? rmItem("rq-rej", r.id, "Reject") : "", r.st === "sub" && can ? rmItem("rq-edit", r.id, "Change") : "", r.st !== "po" ? rmItem("rq-del", r.id, "Delete", "", "danger") : ""], `More actions for ${r.no}`)}</td></tr>`; }).join("");
  const rej = S.rej && reqs().find(r => r.id === S.rej.id);
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${S.form ? rqFormHtml() : ""}
    ${rej ? `<section class="panel stack"><h2>Reject ${esc(rej.no)}</h2><label><span class="lbl">Why${REQ}</span><input data-rq-why value="${esc(S.rej.why)}" placeholder="Over budget, buy from our usual vendor, wait until next month"></label><div class="form-foot"><button class="btn" data-act="rq-rej-cancel">Cancel</button><button class="btn primary" data-act="rq-rej-save">Reject</button></div></section>` : ""}
    <section class="panel stack"><div class="ent-head"><h2>Requisitions <span class="hint">(${list.length})</span></h2>
      <select data-rq-show aria-label="Show"><option value="open" ${S.show === "open" ? "selected" : ""}>Waiting and approved</option><option value="all" ${S.show === "all" ? "selected" : ""}>All</option></select>
      ${apd ? `<button class="btn primary" data-act="rq-make">Make purchase orders (${apd})</button>` : ""}</div>
      <p class="hint" style="margin:0">Anyone can ask for something to be bought. ${can ? "You can approve or reject requests; " : "Someone who can approve signs it off; "}approved ones become purchase orders, one per vendor, with Make purchase orders. Requisitions post nothing.</p>
      ${rows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">No.</th><th>Date</th><th class="l">Asked by</th><th class="l">What</th><th class="l">Vendor</th><th>Needed by</th><th class="amt">Estimate</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState("No requisitions waiting", "Ask for something to be bought with New requisition.", "")}</section></div>`;
}
VIEWS["requisitions"] = "Purchase requisitions";
REPORT_DESC["requisitions"] = "Requests to buy, approved by someone who can approve, then made into purchase orders by vendor.";
X.view["requisitions"] = renderReqs;
X.pageActs["requisitions"] = b => rqState().form ? "" : b("rq-new", "New requisition", true);
X.forms.push(() => { const S = ui.x && ui.x.rq; return S && S.form ? [["requisition", S.form]] : []; });
X.attention.push(att => { if (!rolePerm("approve")) return; const w = reqs().filter(r => r.st === "sub"); if (w.length) att.push(["go:requisitions", `${plural(w.length, "requisition is", "requisitions are")} waiting for approval`, w.reduce((t, r) => t + rqTotal(r), 0)]); });
X.act["rq-new"] = () => { const S = rqState(); S.form = rqNew(); S.msg = ""; render(); };
X.act["rq-edit"] = b => { const S = rqState(), r = reqs().find(x => x.id === b.dataset.id); if (!r) return; S.form = rqForm(r); S.msg = ""; render(); scrollTo(0, 0); };
X.act["rq-line"] = () => { const f = rqState().form; if (f){ f.lines.push(rqBlank()); render(); } };
X.act["rq-cancel"] = () => { const S = rqState(); S.form = null; S.msg = ""; render(); };
X.act["rq-save"] = () => rqSave();
X.act["rq-approve"] = b => rqApprove(b.dataset.id);
X.act["rq-rej"] = b => { const S = rqState(); S.rej = {id:b.dataset.id, why:""}; S.msg = ""; render(); };
X.act["rq-rej-cancel"] = () => { const S = rqState(); S.rej = null; render(); };
X.act["rq-rej-save"] = () => rqReject();
X.act["rq-make"] = () => rqMakePos();
X.act["rq-del"] = b => { if (!armed(b)) return; const r = reqs().find(x => x.id === b.dataset.id); if (!r || r.st === "po") return; books.reqs = reqs().filter(x => x !== r); const S = rqState(); S.msg = `Deleted ${r.no}.`; S.bad = false; persist(); render(); };
X.input.push(t => {
  const S = rqState();
  if (t.dataset.rq && S.form){ S.form[t.dataset.rq] = t.value; return true; }
  if (t.dataset.rqL && S.form){ const i = +t.closest("tr[data-ri]").dataset.ri, r = S.form.lines[i]; if (r) r[t.dataset.rqL] = t.value; return true; }
  if (t.hasAttribute("data-rq-why") && S.rej){ S.rej.why = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = rqState();
  if (t.dataset.rqL === "t" && S.form){ const i = +t.closest("tr[data-ri]").dataset.ri, r = S.form.lines[i], it = itemFromText(t.value);
    if (r && it){ r.t = itemLabel(it); r.a = ""; if (!String(r.desc).trim()) r.desc = it.name; if (!String(r.p).trim()){ const c = buyCost(it, TODAY, (ordLastBuys().get(it.id) || {}).cost); if (c) r.p = centsToInput(c); } if (i === S.form.lines.length - 1) S.form.lines.push(rqBlank()); }
    render(); return true; }
  if (t.dataset.rqL === "a" && S.form){ const i = +t.closest("tr[data-ri]").dataset.ri; S.form.lines[i].a = t.value; if (i === S.form.lines.length - 1 && t.value){ S.form.lines.push(rqBlank()); render(); } return true; }
  if (t.dataset.rqV){ const r = reqs().find(x => x.id === t.dataset.rqV); if (r && r.st === "apd"){ r.v = t.value; persist(); render(); } return true; }
  if (t.hasAttribute("data-rq-show")){ S.show = t.value; render(); return true; }
  if (t.dataset.rq && S.form && t.tagName === "SELECT"){ S.form[t.dataset.rq] = t.value; return true; }
  return false;
});
