"use strict";
/* ---------- What makes up an amount in the general ledger ----------
   Every amount in the general ledger is a button (glNum, act "gl-why") that opens glWhy(key) in the dialog. Keys:
     l|entry id|line index   a debit or credit: the whole entry it was posted in, with its line marked
     b|account|n             a running balance: the opening balance and every line up to line n of that account
     e|account               the closing balance: the same, to the last line
     o|account               the opening balance, fiscal period by fiscal period
     p|account|from|to       one of those periods, line by line
     d|account, c|account    an account's total debits or credits, line by line
     D, C                    the report's total debits or credits, by account
   Amounts in the dialog open the same way, and Back returns to the one before (ui.glw, the keys opened so far). Figures come
   from glData, so they follow the page's dates, location, department and book, like the ledger behind them. */
const GLW_MAX = 500;
const glNum = (key, cents, zero = false) => `<button class="acct" data-act="gl-why" data-w="${esc(key)}" title="What makes this up">${money(cents, zero)}</button>`;
const glLineKey = (e, l) => `l|${e.id}|${e.lines.indexOf(l)}`;
// What an entry is, in words, and what one of its lines is for.
function glWhat(e){
  const d = docOf(e); if (!d) return e.memo || "";
  const n = d.kind === "ar" ? (e.sr ? "Sales receipt" : e.cn ? "Credit note" : "Invoice") : e.cn ? "Vendor credit" : "Bill";
  return `${n} ${d.no}${e.memo ? `, ${e.memo}` : ""}`;
}
function glLineWhat(e, l){
  const I = glItem(e, l), it = I.x, q = Math.abs(I.q), p = partyById(l.p), out = [];
  if (it) out.push(q ? `${it.code}, ${fmtQty(q)}${it.unit ? " " + it.unit : ""}${I.rate ? ` at ${I.rate} each` : ""}` : it.code);
  if (l.m) out.push(l.m);
  if (p) out.push(p.name);
  if (l.inv) out.push(`for ${l.inv}`);
  return out.join(", ");
}
// Lines [{e, l}] as rows. More than GLW_MAX show the latest, with the earlier ones added up in one row, so the list still totals.
function glwRows(list, amt, bal = null){
  const cut = Math.max(0, list.length - GLW_MAX), early = list.slice(0, cut).reduce((t, x) => t + amt(x.l), 0);
  let run = bal == null ? 0 : bal + early;
  return (cut ? `<tr><td class="l" colspan="4">${plural(cut, "earlier line", "earlier lines")}, added up</td><td>${money(early, false)}</td>${bal == null ? "" : `<td>${money(run, false)}</td>`}</tr>` : "")
    + list.slice(cut).map(({e, l}) => { const v = amt(l), p = partyById(l.p); run += v;
      return `<tr><td class="l">${fmtDate(e.date, true)}</td><td class="l">${e.adj ? esc(e.no) : `<button class="acct" data-act="edit" data-id="${e.id}">${esc(e.no)}</button>`}</td><td class="l" style="white-space:normal">${esc(glWhat(e))}</td><td class="l">${p ? esc(p.name) : ""}</td><td>${glNum(glLineKey(e, l), v)}</td>${bal == null ? "" : `<td>${money(run, false)}</td>`}</tr>`; }).join("");
}
const glwHead = last => `<thead><tr><th class="l">Date</th><th class="l">Entry</th><th class="l">Description</th><th class="l">Name</th>${last.map(x => `<th>${x}</th>`).join("")}</tr></thead>`;
const glwTable = (head, body) => `<div class="st-wrap"><table class="aging">${head}<tbody>${body}</tbody></table></div>`;
// {title, html} for a key, or null when what it names is gone.
function glwData(key){
  const [k, id, x, y] = String(key).split("|"), g = glState(), range = `${fmtDate(g.from)} to ${fmtDate(g.to)}`;
  if (k === "l"){
    const e = books.entries.find(z => z.id === id), l = e && e.lines[+x]; if (!l) return null;
    const a = acctById(l.a), doc = docOf(e), row = z => { const za = acctById(z.a), lo = locById(z.loc), de = deptById(z.dept);
      return `<tr${z === l ? ' class="glw-on" aria-current="true"' : ""}><td class="l">${esc(za ? acctLabel(za) : "")}</td><td class="l" style="white-space:normal">${esc(glLineWhat(e, z))}</td><td class="l">${esc([lo && lo.name, de && de.name].filter(Boolean).join(", "))}</td><td>${z.d ? money(z.d) : ""}</td><td>${z.c ? money(z.c) : ""}</td></tr>`; };
    const same = e.lines.filter(z => z.a === l.a), up = nat(a, l.d - l.c) >= 0;
    return {title:`${NF.format((l.d || l.c) / 100)} ${l.d ? "debit" : "credit"}, ${acctLabel(a)}`, html:`
      <p style="margin:0"><strong>${esc(e.no)}</strong>, ${fmtDate(e.date)}. ${esc(glWhat(e))}</p>
      <p class="hint" style="margin:0">This line ${up ? "raised" : "lowered"} ${esc(a.name)} by ${NF.format(Math.abs(l.d - l.c) / 100)}. It’s marked below among the other lines of the same entry, whose debits and credits are equal.${same.length > 1 ? ` The entry has ${same.length} lines on this account, ${NF.format(Math.abs(same.reduce((t, z) => t + z.d - z.c, 0)) / 100)} in all.` : ""}</p>
      ${glwTable(`<thead><tr><th class="l">Account</th><th class="l">For</th><th class="l">Location, department</th><th>Debit</th><th>Credit</th></tr></thead>`,
        e.lines.map(row).join("") + `<tr class="tot"><td class="l" colspan="3">Total</td><td>${money(e.lines.reduce((t, z) => t + z.d, 0), false)}</td><td>${money(e.lines.reduce((t, z) => t + z.c, 0), false)}</td></tr>`)}
      ${e.adj ? `<p class="hint" style="margin:0">An adjustment in this book only, kept under Settings, Accounting books.</p>` : `<div class="row">${doc ? `<button class="btn" data-act="doc-view" data-id="${e.id}">Open ${esc(glWhat({...e, memo:""}).toLowerCase().replace(doc.no.toLowerCase(), doc.no))}</button>` : ""}<button class="btn" data-act="edit" data-id="${e.id}" data-je="1">Open the journal entry</button></div>`}`};
  }
  if (k === "D" || k === "C"){
    const d = glData(g), s = k === "D" ? "d" : "c", w = k === "D" ? "debits" : "credits";
    const rows = d.accts.map(a => ({a, v:(d.rows[a.id] || []).reduce((t, z) => t + z.l[s], 0)})).filter(r => r.v);
    return {title:`Total ${w}`, html:`<p class="hint" style="margin:0">${range}, by account.</p>${glwTable(`<thead><tr><th class="l">Account</th><th>${k === "D" ? "Debits" : "Credits"}</th></tr></thead>`,
      rows.map(r => `<tr><td class="l">${esc(acctLabel(r.a))}</td><td>${glNum(`${s}|${r.a.id}`, r.v)}</td></tr>`).join("") + `<tr class="tot"><td class="l">Total</td><td>${money(rows.reduce((t, r) => t + r.v, 0), false)}</td></tr>`)}`};
  }
  const a = acctById(id); if (!a) return null;
  const nm = acctLabel(a), chg = l => nat(a, l.d - l.c), sum = (list, f) => list.reduce((t, z) => t + f(z.l), 0);
  if (k === "o" || k === "p"){
    // The opening balance is every line before the first date, from the start of the fiscal year on income and expense accounts.
    const fy = fiscalYearOf(g.from).start, pl = CATS[a.cat].pl, all = [];
    for (const e of books.entries){ if (e.date >= g.from) break; if (pl && e.date < fy) continue; for (const l of e.lines) if (l.a === id && lineIn(l)) all.push({e, l}); }
    if (k === "p"){ const list = all.filter(z => z.e.date >= x && z.e.date <= y);
      return {title:`${nm}, ${fmtDate(x)} to ${fmtDate(y)}`, html:glwTable(glwHead(["Change"]), glwRows(list, chg) + `<tr class="tot"><td class="l" colspan="4">Change in the period</td><td>${money(sum(list, chg), false)}</td></tr>`)}; }
    const per = []; for (const z of all){ const m = monthAt(z.e.date).m; let r = per[per.length - 1]; if (!r || r.s !== m.start) per.push(r = {s:m.start, to:m.end < g.from ? m.end : addDays(g.from, -1), v:0, n:0}); r.v += chg(z.l); r.n++; }
    let run = 0;
    return {title:`Opening balance, ${nm}`, html:`<p class="hint" style="margin:0">${pl ? `Income and expense accounts start each fiscal year at nothing, so this is the activity from ${fmtDate(fy)} up to ${fmtDate(addDays(g.from, -1))}.` : `Everything posted to the account before ${fmtDate(g.from)}, by fiscal period.`}</p>${per.length ? glwTable(`<thead><tr><th class="l">Period</th><th>Lines</th><th>Change</th><th>Balance after</th></tr></thead>`,
      per.map(r => { run += r.v; return `<tr><td class="l">${fmtDate(r.s, true)} to ${fmtDate(r.to, true)}</td><td>${r.n}</td><td>${glNum(`p|${id}|${r.s}|${r.to}`, r.v)}</td><td>${money(run, false)}</td></tr>`; }).join("") + `<tr class="tot"><td class="l" colspan="3">Opening balance</td><td>${money(run, false)}</td></tr>`) : `<p class="hint" style="margin:0">Nothing was posted before then.</p>`}`};
  }
  const d = glData(g), list = d.rows[id] || [], op = nat(a, d.open[id] || 0);
  if (k === "d" || k === "c"){
    const ls = list.filter(z => z.l[k]), w = k === "d" ? "debits" : "credits";
    return {title:`Total ${w}, ${nm}`, html:`<p class="hint" style="margin:0">${range}, ${plural(ls.length, "line", "lines")}.</p>${glwTable(glwHead([k === "d" ? "Debit" : "Credit"]), glwRows(ls, l => l[k]) + `<tr class="tot"><td class="l" colspan="4">Total ${w}</td><td>${money(sum(ls, l => l[k]), false)}</td></tr>`)}`};
  }
  if (k === "b" || k === "e"){
    const ls = k === "b" ? list.slice(0, +x + 1) : list, last = ls[ls.length - 1], D = sum(ls, l => l.d), C = sum(ls, l => l.c), end = op + nat(a, D - C), dr = nat(a, 1) > 0;
    return {title:`${k === "e" ? "Closing balance" : `Balance after ${last ? last.e.no : ""}`}, ${nm}`, html:`
      <p style="margin:0">Opening balance ${glNum(`o|${id}`, op)} ${dr ? "+" : "−"} debits ${money(D, false)} ${dr ? "−" : "+"} credits ${money(C, false)} = <strong>${money(end, false)}</strong></p>
      ${glwTable(glwHead(["Change", "Balance"]), `<tr><td class="l">${fmtDate(g.from, true)}</td><td class="l" colspan="4">Opening balance</td><td>${money(op, false)}</td></tr>` + glwRows(ls, chg, op) + `<tr class="tot"><td class="l" colspan="5">${k === "e" ? "Closing balance" : "Balance"}</td><td>${money(end, false)}</td></tr>`)}`};
  }
  return null;
}
function glWhy(key, back = false){
  const r = withBook(() => glwData(key)); if (!r) return;
  const dlg = $("#ledger"), open = dlg.open && dlg.querySelector(".gl-why");
  if (!back) ui.glw = [...(open ? ui.glw || [] : []), key];
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(r.title)}</h2><div class="row">${ui.glw.length > 1 ? `<button class="btn" data-act="gl-why-back">Back</button>` : ""}<button class="btn" data-act="close-ledger">Close</button></div></div>
    <div class="dlg-body stack age-drill gl-why">${r.html}</div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
X.act["gl-item"] = b => { ui.itemEdit = null; ui.itemMsg = ""; openItem(b.dataset.id); };
X.act["gl-why"] = b => glWhy(b.dataset.w);
X.act["gl-why-back"] = () => { ui.glw.pop(); glWhy(ui.glw[ui.glw.length - 1], true); };
