"use strict";
/* ---------- Vendor portal pages (Payables, Vendor portal; view "vendor-portal") ----------
   Like the customer portal: vendors can't sign in, so each gets a page of their own, one HTML file with no scripts: their open
   purchase orders (what's still to deliver of each line, by when, and where), their bills with what's still owed and when it's
   due, and payments made in the last 12 months with the bills each paid (remitData). To send an invoice, the page gives a link
   that opens an email to the company's billing address (books.vportal.email) with the PO number in the subject.
   Downloaded (vpDownload, books.vportalSent {vendor id: date}) or emailed (vpEmail). */
const vpSet = () => books.vportal || (books.vportal = {email:"", note:""});
const vpState = () => (ui.x ||= {}).vp || (ui.x.vp = {q:"", msg:"", bad:false, all:false});
function vpData(vid){
  const p = partyById(vid); if (!p || p.kind !== "vendor") return null;
  const pos = orders().filter(o => o.kind === "po" && o.party === vid && ordStatus(o) === "open" && !o.wait).map(o => {
    const rows = ordByLine(o) ? soProgress(o).rows : o.lines.map(l => ({l, left:l.q}));
    return {o, rows:rows.filter(r => r.left > 0).map(r => ({sku:r.l.item ? (itemById(r.l.item) || {}).code || "" : "", desc:r.l.desc || (itemById(r.l.item) || {}).name || "", q:r.l.q, left:r.left, p:r.l.p}))};
  }).filter(x => x.rows.length);
  const items = ageItems(subTxns("ap", "9999-12-31")[vid] || [], p.terms, TODAY).items;
  const bills = items.filter(o => o.no && o.open > 0).map(o => ({no:o.no, date:o.date, due:o.due, amt:o.amt ?? o.open, open:o.open}));
  const since = addDays(TODAY, -365);
  const pays = books.entries.filter(e => e.date >= since && (e.pay || e.ppay || e.lines.some(l => l.p === vid && subOf(l.a) === "ap" && l.d > 0 && l.inv)) && !e.inv && !e.cn && e.lines.some(l => l.p === vid && (subOf(l.a) === "ap" || e.ppay) && l.d > 0))
    .slice(-24).reverse().map(e => { const R = remitData(e); return {e, R}; });
  return {p, pos, bills, pays, owed:bills.reduce((t, b) => t + b.open, 0), overdue:bills.filter(b => b.due < TODAY).reduce((t, b) => t + b.open, 0)};
}
function vpHtml(vid){
  const D = vpData(vid); if (!D) return "";
  const p = D.p, b = brand(), acc = brandAcc(), color = `rgb(${acc.join(",")})`, S = vpSet(), m = c => `${curCode()} ${NF.format(c / 100)}`;
  const mail = no => S.email ? `mailto:${encodeURIComponent(S.email)}?subject=${encodeURIComponent(`Invoice from ${p.name}${no ? ` for ${no}` : ""}`)}` : "";
  const po = D.pos.map(({o, rows}) => { const loc = locById(o.loc);
    return `<details class="inv" open><summary><span class="no">${esc(o.no)}</span><span>${esc(fmtDate(o.date))}</span><span>${o.due ? `Needed by ${esc(fmtDate(o.due))}` : ""}</span><span class="amt">${m(rows.reduce((t, r) => t + Math.round(r.left * r.p), 0))} to deliver</span></summary>
      <div class="body">${o.ds && ordById(o.ds) ? `<p><b>Ship directly to our customer:</b> ${esc([partyById(ordById(o.ds).party) || {}].map(c => [c.name, ...(partyShipLines(c).length ? partyShipLines(c) : addrLines(c.bill))].filter(Boolean).join(", "))[0])}</p>` : loc ? `<p>Deliver to ${esc(books.company)}, ${esc(loc.name)}</p>` : ""}
        <table class="lines"><thead><tr><th>SKU</th><th>Description</th><th class="r">Ordered</th><th class="r">Still to deliver</th><th class="r">Price</th></tr></thead><tbody>
        ${rows.map(r => `<tr><td>${esc(r.sku)}</td><td>${esc(r.desc)}</td><td class="r">${esc(fmtQty(r.q))}</td><td class="r"><b>${esc(fmtQty(r.left))}</b></td><td class="r">${NF.format(r.p / 100)}</td></tr>`).join("")}</tbody></table>
        ${mail(o.no) ? `<p style="margin-top:12px"><a class="pay" href="${mail(o.no)}">Send your invoice for ${esc(o.no)}</a></p>` : ""}</div></details>`; }).join("");
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(books.company)}: account for ${esc(p.name)}</title><style>
body{margin:0;background:#f3f6f4;font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1c2b26}.wrap{max-width:900px;margin:0 auto;padding:28px 18px}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:18px}header img{max-height:64px;max-width:220px}h1{font-size:1.4rem;margin:0}h2{font-size:1.1rem;margin:28px 0 8px}
.note{background:#fff;border-left:4px solid ${color};padding:10px 14px;border-radius:6px}.cards{display:flex;gap:12px;flex-wrap:wrap;margin-top:14px}.card{background:#fff;border-radius:10px;padding:12px 16px;min-width:170px}.card span{display:block;color:#5a716a;font-size:.85rem}.card b{font-size:1.3rem}
details.inv{background:#fff;border-radius:10px;margin:8px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}details.inv summary{display:grid;grid-template-columns:1.1fr 1fr 1.6fr 1.4fr;gap:10px;padding:12px 16px;cursor:pointer;list-style:none}
details.inv summary::-webkit-details-marker{display:none}.no{font-weight:700}.amt,.r{text-align:right;font-variant-numeric:tabular-nums}.late{color:#b3261e}.body{padding:0 16px 16px}
table{width:100%;border-collapse:collapse}.lines th,.lines td,.pays th,.pays td{border-bottom:1px solid #e3ebe6;padding:6px 4px;text-align:left}.lines .r,.pays .r{text-align:right}thead th{font-size:.8rem;color:#5a716a;text-transform:uppercase;letter-spacing:.03em}
a.pay{display:inline-block;background:${color};color:#fff;text-decoration:none;font-weight:700;padding:9px 16px;border-radius:8px}footer{margin-top:36px;color:#5a716a;font-size:.85rem}
@media print{body{background:#fff}details.inv{box-shadow:none;border:1px solid #ccc}a.pay{display:none}}@media(max-width:560px){details.inv summary{grid-template-columns:1fr 1fr}}
</style></head><body><div class="wrap">
<header><div>${b.logo ? `<img src="${b.logo}" alt="${esc(books.company)}">` : `<h1>${esc(books.company)}</h1>`}</div><div style="text-align:right"><strong>Vendor account: ${esc(p.name)}</strong><br><span style="color:#5a716a">As of ${esc(fmtDate(TODAY))}</span></div></header>
${S.note ? `<div class="note">${esc(S.note)}</div>` : ""}
<div class="cards"><div class="card"><span>We owe you</span><b>${m(D.owed)}</b></div>${D.overdue ? `<div class="card"><span>Past due</span><b class="late">${m(D.overdue)}</b></div>` : ""}<div class="card"><span>Open purchase orders</span><b>${D.pos.length}</b></div></div>
<h2>Open purchase orders</h2>${po || "<p>No open purchase orders.</p>"}
<h2>Your invoices we haven’t paid yet</h2>${D.bills.length ? `<table class="pays"><thead><tr><th>Your invoice</th><th>Date</th><th>Due</th><th class="r">Still owed</th></tr></thead><tbody>${D.bills.map(x => `<tr><td>${esc(x.no)}</td><td>${esc(fmtDate(x.date))}</td><td class="${x.due < TODAY ? "late" : ""}">${esc(fmtDate(x.due))}</td><td class="r">${m(x.open)}</td></tr>`).join("")}</tbody></table>` : "<p>Nothing is waiting to be paid.</p>"}
<h2>Payments, last 12 months</h2>${D.pays.length ? `<table class="pays"><thead><tr><th>Date</th><th>Reference</th><th>Invoices paid</th><th class="r">Amount</th></tr></thead><tbody>${D.pays.map(({e, R}) => `<tr><td>${esc(fmtDate(e.date))}</td><td>${esc(e.pay ? e.pay.no || e.no : e.no)}</td><td>${esc(R.bills.map(x => x.no).join(", ") || (R.onAcct ? "On account" : ""))}</td><td class="r">${m(R.total)}</td></tr>`).join("")}</tbody></table>` : "<p>No payments in the last 12 months.</p>"}
<footer>${S.email ? `Send invoices to <a href="${mail("")}">${esc(S.email)}</a>, with our PO number on them. ` : ""}${p.terms != null ? `Your terms: ${p.terms ? `${p.terms} days` : "due upon receipt"}.` : ""}<br>This page was made on ${esc(fmtDate(TODAY))} and doesn’t change; ask us for a new one any time.</footer>
</div></body></html>`;
}
const vpName = p => `${String(p.name).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "vendor"}-vendor-account-${TODAY}.html`;
async function vpDownload(vid){
  const p = partyById(vid); if (!p) return false;
  const r = await saveFile(vpName(p), new Blob([vpHtml(vid)], {type:"text/html"}));
  if (r === "ok"){ (books.vportalSent ||= {})[vid] = TODAY; persist(); }
  return r === "ok";
}
async function vpEmail(vid){
  const p = partyById(vid), S = vpState(); if (!p) return;
  if (!p.email){ S.msg = `${p.name} has no email address. Add one on their vendor record.`; S.bad = true; render(); return; }
  if (!(await vpDownload(vid))) return;
  const D = vpData(vid), body = `Hello,\n\nAttached is a page with your account with ${books.company}: ${plural(D.pos.length, "open purchase order", "open purchase orders")}, ${NF.format(D.owed / 100)} ${curCode()} owed to you, and the payments we’ve made in the last 12 months.\n\nOpen the attached file in any browser.${vpSet().email ? ` Send invoices to ${vpSet().email}.` : ""}\n\nThank you,\n${books.company}`;
  S.msg = `Downloaded ${vpName(p)}. Attach it to the email that’s opening.`; S.bad = false; render();
  emailLaunch(mailtoUrl({to:p.email, subject:`Your account with ${books.company}`, body}));
}
function renderVendorPortal(){
  const S = vpState(), P = vpSet(), q = String(S.q || "").toLowerCase();
  const list = partiesOf("vendor").filter(p => !p.inactive && (!q || p.name.toLowerCase().includes(q))).map(p => { const D = vpData(p.id); return {p, pos:D.pos.length, owed:D.owed}; })
    .filter(r => S.all || r.pos || r.owed).sort((a, b) => b.owed - a.owed || a.p.name.localeCompare(b.p.name));
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Vendor pages</h2>
      <p class="hint" style="margin:0">Vendors can’t sign in to these books, so each one gets a page of their own: a single file that opens in any browser, with their open purchase orders and what’s still to deliver, what you owe them and when it’s due, and the payments you’ve made. Download it or email it; make a new one whenever they ask.</p>
      <label>Send invoices to<input type="email" data-vp="email" value="${esc(P.email || "")}" placeholder="bills@yourcompany.com"></label>
      <p class="hint" style="margin:0">Optional. Each purchase order on the page gets a button that opens an email to this address with the PO number in the subject.</p>
      <label>Message at the top<input data-vp="note" value="${esc(P.note || "")}" placeholder="Please put our PO number on every invoice."></label></section>
    <section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Vendors</h2>
      <div class="row"><input data-vp-q value="${esc(S.q || "")}" placeholder="Search vendors" aria-label="Search vendors" style="max-width:16em"><label class="check"><input type="checkbox" data-vp-all ${S.all ? "checked" : ""}> Include vendors with nothing open</label></div></div>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Vendor</th><th class="amt">Open POs</th><th class="amt">You owe</th><th>Last sent</th><th></th></tr></thead><tbody>${list.map(r => `<tr><td class="l">${esc(r.p.name)}</td><td class="amt">${r.pos || "–"}</td><td class="amt">${money(r.owed, false)}</td><td>${(books.vportalSent || {})[r.p.id] ? fmtDate(books.vportalSent[r.p.id], true) : "–"}</td>
        <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn primary" data-act="vp-email" data-id="${r.p.id}">Email</button>`, [rmItem("vp-dl", r.p.id, "Download"), rmItem("vp-view", r.p.id, "Preview")])}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No vendors have open purchase orders or bills.</p>`}</section></div>`;
}
VIEWS["vendor-portal"] = "Vendor portal";
REPORT_DESC["vendor-portal"] = "A page for each vendor with their open purchase orders, what you owe them and the payments you've made, to download or email.";
X.view["vendor-portal"] = renderVendorPortal;
let vpTimer = null;
X.input.push(t => {
  if (t.dataset.vp){ vpSet()[t.dataset.vp] = t.value.trim(); clearTimeout(vpTimer); vpTimer = setTimeout(persist, 600); return true; }
  if (t.hasAttribute && t.hasAttribute("data-vp-q")){ vpState().q = t.value; clearTimeout(vpTimer); vpTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-vp-q]", pos); }, 250); return true; }
  return false;
});
X.change.push(t => { if (t.hasAttribute && t.hasAttribute("data-vp-all")){ vpState().all = t.checked; render(); return true; } return false; });
X.act["vp-dl"] = async b => { const S = vpState(), ok = await vpDownload(b.dataset.id); S.msg = ok ? `Downloaded the page for ${partyById(b.dataset.id).name}.` : ""; S.bad = false; render(); };
X.act["vp-email"] = b => vpEmail(b.dataset.id);
X.act["vp-view"] = b => {
  const w = window.open("", "_blank"); if (!w){ const S = vpState(); S.msg = "The browser blocked the preview window. Allow pop-ups for this site, or use Download."; S.bad = true; render(); return; }
  const url = URL.createObjectURL(new Blob([vpHtml(b.dataset.id)], {type:"text/html"})); w.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60000);
};
