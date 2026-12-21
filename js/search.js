"use strict";
/* ---------- Search everywhere ----------
   One box in the header finds entries (by number, memo, document number, line memo or amount), invoices and bills, customers and
   vendors, items, fixed assets, quotes and purchase orders, and accounts. Results open the same way as elsewhere in the app.
   Press / anywhere to jump to the box; Enter opens the first result; Escape closes the list. */
const GS_MAX = 6;
function gsResults(q){
  const k = keyOf(q); if (k.length < 2) return [];
  const has = (...vals) => vals.some(v => keyOf(v).includes(k));
  const cents = /^[$€£]?\s*-?[\d,]+(\.\d{1,2})?$/.test(q.trim()) ? Math.abs(parseMoney(q)) : NaN;
  const out = [], add = (group, list) => { if (list.length) out.push({group, list}); };
  // Entries, newest first.
  const ents = [];
  for (let i = books.entries.length - 1; i >= 0 && ents.length < GS_MAX; i--){
    const e = books.entries[i], doc = docOf(e), tot = e.lines.reduce((t, l) => t + (l.d || 0), 0);
    const p = (e.lines.find(l => l.p) || {}).p, pn = p ? (partyById(p) || {}).name : "";
    if (has(e.no, e.memo, doc && doc.no, pn) || e.lines.some(l => l.m && keyOf(l.m).includes(k)) || (!isNaN(cents) && cents > 0 && (tot === cents || e.lines.some(l => l.d === cents || l.c === cents)))){
      const kind = e.inv ? (e.inv.kind === "ar" ? "Invoice" : "Bill") : e.cn ? (e.cn.kind === "ar" ? "Credit note" : "Vendor credit") : e.sr ? "Sales receipt" : e.pay ? "Payment" : "Entry";
      ents.push({act:doc ? "doc-edit" : "edit", id:e.id, title:`${doc ? `${kind} ${doc.no}` : e.no}${pn ? ` · ${pn}` : ""}`, sub:`${fmtDate(e.date)} · ${doc ? e.no + " · " : ""}${e.memo || ""}`, amt:tot});
    }
  }
  add("Entries, invoices and bills", ents);
  add("Customers and vendors", books.parties.filter(p => has(p.name, p.email, p.phone)).slice(0, GS_MAX)
    .map(p => ({act:"gs-party", id:p.id, title:p.name, sub:[p.kind === "vendor" ? "Vendor" : "Customer", p.email, p.phone].filter(Boolean).join(" · ")})));
  add("Items", items().filter(x => has(x.code, x.name, x.barcode, x.cat, x.desc)).slice(0, GS_MAX)
    .map(x => ({act:"item-open", id:x.id, title:`${x.code} — ${x.name}`, sub:[x.cat, x.desc].filter(Boolean).join(" · ")})));
  add("Fixed assets", faList().filter(a => has(a.code, a.name, a.desc)).slice(0, GS_MAX)
    .map(a => ({act:"fa-sched", id:a.id, title:faLabel(a), sub:a.desc || "", amt:a.cost})));
  add("Quotes and orders", orders().filter(o => has(o.no, o.memo, (partyById(o.party) || {}).name)).slice(0, GS_MAX)
    .map(o => ({act:o.kind === "po" ? "po-view" : "ord-edit", id:o.id, title:`${ORD[o.kind].label} ${o.no}`, sub:`${fmtDate(o.date)} · ${(partyById(o.party) || {}).name || ""}`, amt:ordTotal(o)})));
  add("Accounts", books.accounts.filter(a => !a.header && has(a.code, a.name)).slice(0, GS_MAX)
    .map(a => ({act:"gs-acct", id:a.id, title:acctLabel(a), sub:(CATS[a.cat] || {}).label || ""})));
  return out;
}
function gsShow(){
  const box = $("#gs-res"), inp = $("#gs-q"); if (!box || !inp || !books) return;
  const q = inp.value, res = gsResults(q);
  if (keyOf(q).length < 2){ box.hidden = true; box.innerHTML = ""; return; }
  box.innerHTML = res.length ? res.map(g => `<div class="gs-grp">${esc(g.group)}</div>${g.list.map(r => `<button class="gs-item" data-act="${r.act}" data-id="${r.id}" data-gs><span class="gs-t">${esc(r.title)}</span>${r.amt ? `<span class="gs-a">${money(r.amt, false)}</span>` : ""}${r.sub ? `<span class="gs-s">${esc(r.sub)}</span>` : ""}</button>`).join("")}`).join("")
    : `<p class="gs-none">Nothing matches “${esc(q.trim())}”.</p>`;
  box.hidden = false;
}
const gsHide = () => { const box = $("#gs-res"); if (box) box.hidden = true; };
// Opening a result. Items, entries, assets and orders use their usual actions; these two are only reached from search.
function gsParty(id){
  const p = partyById(id); if (!p) return;
  const sub = p.kind === "vendor" ? "ap" : "ar";
  ui.subView = {...(ui.subView || {}), [sub]:"ledger"}; slState(sub).pid = id; slState(sub).from = firstDate();
  go(sub === "ap" ? "payables" : "receivables");
}
function gsAcct(id){
  const a = acctById(id); if (!a) return;
  ui.gl = {ids:[id], label:acctLabel(a), from:firstDate(), to:TODAY, q:"", back:""};
  go("general-ledger");
}
let gsTimer = 0;
document.addEventListener("input", ev => { if (ev.target.id === "gs-q"){ clearTimeout(gsTimer); gsTimer = setTimeout(gsShow, 120); } });
document.addEventListener("focusin", ev => { if (ev.target.id === "gs-q" && keyOf(ev.target.value).length >= 2) gsShow(); });
document.addEventListener("keydown", ev => {
  const t = ev.target;
  if (ev.key === "/" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && books && !t.closest("input, textarea, select, [contenteditable]") && !$("#ledger").open){ const i = $("#gs-q"); if (i && !$("#gsearch").hidden){ ev.preventDefault(); i.focus(); i.select(); } return; }
  if (t.id === "gs-q"){
    if (ev.key === "Escape"){ gsHide(); t.blur(); }
    else if (ev.key === "Enter"){ ev.preventDefault(); gsShow(); const f = document.querySelector("#gs-res .gs-item"); if (f) f.click(); }
    else if (ev.key === "ArrowDown"){ const f = document.querySelector("#gs-res .gs-item"); if (f){ ev.preventDefault(); f.focus(); } }
    return;
  }
  if (t.matches && t.matches("#gs-res .gs-item")){
    const all = [...document.querySelectorAll("#gs-res .gs-item")], i = all.indexOf(t);
    if (ev.key === "ArrowDown" && all[i + 1]){ ev.preventDefault(); all[i + 1].focus(); }
    else if (ev.key === "ArrowUp"){ ev.preventDefault(); (all[i - 1] || $("#gs-q")).focus(); }
    else if (ev.key === "Escape"){ gsHide(); $("#gs-q").focus(); }
  }
});
// Clicking a result runs its action (the click listener in events.js), then closes the list; clicking elsewhere closes it too.
document.addEventListener("click", ev => {
  if (ev.target.closest("[data-gs]")) setTimeout(gsHide, 0);
  else if (!ev.target.closest("#gsearch")) gsHide();
}, true);
