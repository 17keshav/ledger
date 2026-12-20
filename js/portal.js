"use strict";
/* ---------- Customer portal pages (Receivables, Customer portal) ----------
   The app has no server, so a customer can't log in to it. Instead, for any customer this makes a portal page: one HTML file,
   complete in itself (styles and logo inside it, no scripts), with their balance, every open invoice in full (lines, tax, what's
   been paid), recent payments and credits, and a Pay button on each invoice when a payment link is set. It's downloaded, and can
   be emailed (the email app opens with a message; attach the file). books.portal {pay (a payment link: {invoice}, {amount},
   {customer} and {currency} are filled in, such as a Stripe or PayPal link), note (shown at the top)}. Foreign-currency invoices
   show in their own currency. */
const ptSet = () => books.portal || (books.portal = {pay:"", note:""});
const ptState = () => (ui.x ||= {}).pt || (ui.x.pt = {q:"", msg:"", bad:false, all:false});
const ptEsc = s => esc(s);
function ptPayUrl(V, p){
  const t = String(ptSet().pay || "").trim(); if (!t || !/^https:\/\//i.test(t)) return "";
  return t.replace(/\{invoice\}/g, encodeURIComponent(V.DD.no)).replace(/\{amount\}/g, (V.open / 100).toFixed(2)).replace(/\{customer\}/g, encodeURIComponent(p.name)).replace(/\{currency\}/g, encodeURIComponent(V.fxCur || curCode()));
}
// What the page shows for one customer.
function ptData(pid){
  const p = partyById(pid); if (!p) return null;
  const items = ageItems(subTxns("ar", "9999-12-31")[pid] || [], p.terms, TODAY).items;
  const open = items.filter(o => o.no && o.open > 0).map(o => { const e = books.entries.find(x => sameDoc(x, "ar", o.no, pid)); const V = e ? docViewData(e.id) : null; return V ? {o, V, pays:docPayments(V)} : null; }).filter(Boolean);
  const since = addDays(TODAY, -365);
  const pays = books.entries.filter(e => e.date >= since && (e.pay || e.ppay) && e.lines.some(l => l.p === pid && subOf(l.a) === "ar" || l.p === pid && e.ppay)).slice(-24).reverse()
    .map(e => ({e, amt:e.fx ? e.fx.amt : e.lines.filter(l => l.p === pid && (subOf(l.a) === "ar" || e.ppay)).reduce((t, l) => t + l.c - l.d, 0), cur:e.fx ? e.fx.cur : ""}));
  const credit = items.filter(o => o.open < 0).reduce((t, o) => t - o.open, 0);
  const homeOpen = open.filter(x => !x.V.fxCur).reduce((t, x) => t + x.V.open, 0), overdue = open.filter(x => !x.V.fxCur && x.o.due < TODAY).reduce((t, x) => t + x.V.open, 0);
  const byCur = new Map(); for (const x of open.filter(x => x.V.fxCur)) byCur.set(x.V.fxCur, (byCur.get(x.V.fxCur) || 0) + x.V.open);
  return {p, open, pays, credit, homeOpen, overdue, byCur};
}
function ptHtml(pid){
  const D = ptData(pid); if (!D) return "";
  const p = D.p, b = brand(), acc = brandAcc(), color = `rgb(${acc.join(",")})`, home = curCode(), S = ptSet();
  const m = (c, cur) => `${cur || home} ${NF.format(c / 100)}`;
  const inv = D.open.map(({o, V, pays}) => { const pay = ptPayUrl(V, p), late = o.due < TODAY, cur = V.fxCur || "";
    return `<details class="inv"><summary><span class="no">${ptEsc(V.DD.no)}</span><span>${ptEsc(fmtDate(V.e.date))}</span><span class="${late ? "late" : ""}">Due ${ptEsc(fmtDate(o.due))}${late ? ` · ${daysBetween(o.due, TODAY)} days overdue` : ""}</span><span class="amt">${m(V.open, cur)}</span></summary>
      <div class="body">
        <table class="meta">${V.meta.map(([k, v]) => `<tr><th>${ptEsc(k)}</th><td>${ptEsc(v)}</td></tr>`).join("")}</table>
        <table class="lines"><thead><tr>${V.items ? "<th>SKU</th>" : ""}<th>Description</th><th class="r">Qty</th><th class="r">Price</th><th class="r">Amount</th></tr></thead><tbody>
          ${V.lines.map(l => `<tr>${V.items ? `<td>${ptEsc(l.sku)}</td>` : ""}<td>${ptEsc(l.desc)}</td><td class="r">${ptEsc(l.qty)}</td><td class="r">${ptEsc(l.price)}</td><td class="r">${NF.format(l.amt / 100)}</td></tr>`).join("")}</tbody>
          <tfoot>${V.taxes.map(([k, v]) => `<tr><td colspan="${V.items ? 4 : 3}" class="r">${ptEsc(k)}</td><td class="r">${NF.format(v / 100)}</td></tr>`).join("")}
            <tr class="tot"><td colspan="${V.items ? 4 : 3}" class="r">Total</td><td class="r">${m(V.total, cur)}</td></tr>
            ${pays.map(x => `<tr><td colspan="${V.items ? 4 : 3}" class="r">${ptEsc(x.what)}, ${ptEsc(fmtDate(x.x.date))}</td><td class="r">−${NF.format(Math.round(x.amt * (V.fxCur ? V.total / Math.max(1, docViewTotalHome(V)) : 1)) / 100)}</td></tr>`).join("")}
            <tr class="tot"><td colspan="${V.items ? 4 : 3}" class="r">Balance due</td><td class="r">${m(V.open, cur)}</td></tr></tfoot></table>
        ${pay ? `<p><a class="pay" href="${ptEsc(pay)}" target="_blank" rel="noopener">Pay ${m(V.open, cur)}</a></p>` : ""}
      </div></details>`; }).join("");
  const contact = [books.company, ...(books.companyAddr ? addrLines(books.companyAddr) : [])].filter(Boolean);
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${ptEsc(books.company)}: account for ${ptEsc(p.name)}</title>
<style>
body{font:15px/1.5 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1d2b27;background:#f4f7f5;margin:0}
.wrap{max-width:860px;margin:0 auto;padding:28px 18px 60px}
header{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:3px solid ${color};padding-bottom:14px}
header img{max-height:64px;max-width:220px}h1{font-size:1.5rem;margin:0}h2{font-size:1.1rem;margin:28px 0 10px;color:${color}}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin-top:18px}
.card{background:#fff;border-radius:10px;padding:14px 16px;box-shadow:0 1px 3px rgba(0,0,0,.08)}.card b{display:block;font-size:1.35rem;font-variant-numeric:tabular-nums}.card span{color:#5a716a;font-size:.85rem}
.note{background:#fff;border-left:4px solid ${color};padding:10px 14px;border-radius:6px;margin-top:16px}
details.inv{background:#fff;border-radius:10px;margin:8px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}
details.inv summary{display:grid;grid-template-columns:1.1fr 1fr 2fr 1.2fr;gap:10px;padding:12px 16px;cursor:pointer;list-style:none}
details.inv summary::-webkit-details-marker{display:none}.no{font-weight:700}.amt,.r{text-align:right;font-variant-numeric:tabular-nums}.late{color:#b3261e}
.body{padding:0 16px 16px}table{width:100%;border-collapse:collapse}.lines th,.lines td{border-bottom:1px solid #e3ebe6;padding:6px 4px;text-align:left}.lines .r{text-align:right}
.lines thead th{font-size:.8rem;color:#5a716a;text-transform:uppercase;letter-spacing:.03em}.tot td{font-weight:700}
.meta{width:auto;margin:6px 0 12px}.meta th{text-align:left;color:#5a716a;font-weight:500;padding:2px 14px 2px 0}
a.pay{display:inline-block;background:${color};color:#fff;text-decoration:none;font-weight:700;padding:10px 18px;border-radius:8px}
.pays td,.pays th{padding:6px 4px;border-bottom:1px solid #e3ebe6;text-align:left}footer{margin-top:36px;color:#5a716a;font-size:.85rem}
@media print{body{background:#fff}details.inv{box-shadow:none;border:1px solid #ccc}details.inv .body{display:block}a.pay{display:none}}
@media(max-width:560px){details.inv summary{grid-template-columns:1fr 1fr}}
</style></head><body><div class="wrap">
<header><div>${b.logo ? `<img src="${b.logo}" alt="${ptEsc(books.company)}">` : `<h1>${ptEsc(books.company)}</h1>`}</div><div style="text-align:right"><strong>Account for ${ptEsc(p.name)}</strong><br><span style="color:#5a716a">As of ${ptEsc(fmtDate(TODAY))}</span></div></header>
${S.note ? `<div class="note">${ptEsc(S.note)}</div>` : ""}
<div class="cards"><div class="card"><span>Balance due</span><b>${m(D.homeOpen)}</b></div>${D.overdue ? `<div class="card"><span>Overdue</span><b class="late">${m(D.overdue)}</b></div>` : ""}${[...D.byCur].map(([c, v]) => `<div class="card"><span>Balance due in ${ptEsc(c)}</span><b>${m(v, c)}</b></div>`).join("")}${D.credit ? `<div class="card"><span>Credit on your account</span><b>${m(D.credit)}</b></div>` : ""}<div class="card"><span>Open invoices</span><b>${D.open.length}</b></div></div>
<h2>Open invoices</h2>${inv || `<p>Nothing is due. Thank you.</p>`}
${D.open.length ? `<p style="color:#5a716a;font-size:.85rem">Select an invoice to see it in full.</p>` : ""}
<h2>Payments received, last 12 months</h2>${D.pays.length ? `<table class="pays"><thead><tr><th>Date</th><th>Reference</th><th class="r">Amount</th></tr></thead><tbody>${D.pays.map(x => `<tr><td>${ptEsc(fmtDate(x.e.date))}</td><td>${ptEsc(x.e.pay ? x.e.pay.no : (x.e.ppay ? "Deposit" : ""))}</td><td class="r">${m(x.amt, x.cur)}</td></tr>`).join("")}</tbody></table>` : `<p>None in the last 12 months.</p>`}
<footer>${contact.map(ptEsc).join(" · ")}${(p.terms != null) ? ` · Your terms: ${p.terms ? `${p.terms} days` : "due upon receipt"}` : ""}<br>This page was made on ${ptEsc(fmtDate(TODAY))} and doesn’t change; ask us for a new one any time.</footer>
</div></body></html>`;
}
// The home total of a document's preview, to scale payments into its currency.
const docViewTotalHome = V => { const t = fxDocTotals(V.e); return t ? t.home : V.total; };
const ptName = p => `${String(p.name).replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "customer"}-account-${TODAY}.html`;
async function ptDownload(pid){
  const p = partyById(pid); if (!p) return false;
  const r = await saveFile(ptName(p), new Blob([ptHtml(pid)], {type:"text/html"}));
  if (r === "ok"){ (books.portalSent ||= {})[pid] = TODAY; persist(); }
  return r === "ok";
}
async function ptEmail(pid){
  const p = partyById(pid), S = ptState(); if (!p) return;
  if (!p.email){ S.msg = `${p.name} has no email address. Add one on their customer record.`; S.bad = true; render(); return; }
  if (!(await ptDownload(pid))) return;
  const D = ptData(pid), subject = `Your account with ${books.company}`;
  const body = `Hello,\n\nAttached is a page with your account with ${books.company}: ${D.open.length ? `${plural(D.open.length, "open invoice", "open invoices")}, ${NF.format(D.homeOpen / 100)} ${curCode()} due${D.overdue ? ` (${NF.format(D.overdue / 100)} overdue)` : ""}` : "nothing is due"}. Open it in any web browser to see each invoice in full${ptSet().pay ? " and pay online" : ""}.\n\nThank you,\n${books.company}`;
  S.msg = `Downloaded ${ptName(p)}. Attach it to the email that’s opening.`; S.bad = false; render();
  emailLaunch(mailtoUrl({to:p.email, subject, body}));
}
function renderPortal(){
  const S = ptState(), P = ptSet(), q = String(S.q || "").toLowerCase();
  const list = partiesOf("customer").filter(p => !p.inactive && (!q || p.name.toLowerCase().includes(q))).map(p => { const items = ageItems(subTxns("ar", "9999-12-31")[p.id] || [], p.terms, TODAY).items.filter(o => o.no && o.open > 0); return {p, n:items.length, open:items.reduce((t, o) => t + o.open, 0), late:items.filter(o => o.due < TODAY).length}; })
    .filter(r => S.all || r.n).sort((a, b) => b.open - a.open);
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    <section class="panel stack"><h2>Portal pages</h2>
      <p class="hint" style="margin:0">Customers can’t sign in to these books, so instead each one gets a page of their own: a single file that opens in any browser, with their balance, every open invoice in full, payments and a Pay button. Download it or email it; it shows the account as it is today.</p>
      <label>Payment link<input data-pt="pay" value="${esc(P.pay || "")}" placeholder="https://pay.example.com/acme?invoice={invoice}&amount={amount}"></label>
      <p class="hint" style="margin:0">Optional. A link to your payment page (Stripe, PayPal, Square or your bank). {invoice}, {amount}, {customer} and {currency} are filled in for each invoice. It must start with https://.</p>
      <label>Message at the top<input data-pt="note" value="${esc(P.note || "")}" placeholder="Thank you for your business. Questions? Call 555-0100."></label>
    </section>
    <section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Customers</h2>
      <div class="row"><input data-pt-q value="${esc(S.q || "")}" placeholder="Search customers" aria-label="Search customers" style="max-width:16em"><label class="check"><input type="checkbox" data-pt-all ${S.all ? "checked" : ""}> Include customers with nothing due</label></div></div>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Customer</th><th class="amt">Open invoices</th><th class="amt">Balance</th><th>Last sent</th><th></th></tr></thead><tbody>${list.map(r => `<tr><td class="l">${esc(r.p.name)}${r.late ? ` ${stPill(`${r.late} overdue`, "bad")}` : ""}</td><td class="amt">${r.n}</td><td class="amt">${money(r.open, false)}</td><td>${(books.portalSent || {})[r.p.id] ? fmtDate(books.portalSent[r.p.id], true) : "–"}</td>
        <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn primary" data-act="pt-email" data-id="${r.p.id}">Email</button>`, [rmItem("pt-dl", r.p.id, "Download"), rmItem("pt-view", r.p.id, "Preview")])}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No customers have open invoices.</p>`}
    </section>
  </div>`;
}
X.view["customer-portal"] = renderPortal;
let ptTimer = null;
X.input.push(t => {
  if (t.dataset.pt){ ptSet()[t.dataset.pt] = t.value.trim(); clearTimeout(ptTimer); ptTimer = setTimeout(persist, 600); return true; }
  if (t.hasAttribute && t.hasAttribute("data-pt-q")){ ptState().q = t.value; clearTimeout(ptTimer); ptTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-pt-q]", pos); }, 250); return true; }
  return false;
});
X.change.push(t => {
  if (t.hasAttribute && t.hasAttribute("data-pt-all")){ ptState().all = t.checked; render(); return true; }
  if (t.dataset.pt === "pay" && t.value.trim() && !/^https:\/\//i.test(t.value.trim())){ const S = ptState(); S.msg = "The payment link must start with https://."; S.bad = true; render(); return true; }
  return false;
});
X.act["pt-dl"] = async b => { const S = ptState(), ok = await ptDownload(b.dataset.id); S.msg = ok ? `Downloaded the portal page for ${partyById(b.dataset.id).name}.` : ""; S.bad = false; render(); };
X.act["pt-email"] = b => ptEmail(b.dataset.id);
X.act["pt-view"] = b => {
  const w = window.open("", "_blank"); if (!w){ const S = ptState(); S.msg = "The browser blocked the preview window. Allow pop-ups for this site, or use Download."; S.bad = true; render(); return; }
  const url = URL.createObjectURL(new Blob([ptHtml(b.dataset.id)], {type:"text/html"})); w.location.href = url; setTimeout(() => URL.revokeObjectURL(url), 60000);
};
