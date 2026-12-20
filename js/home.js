"use strict";
/* ---------- Home ---------- */
// What needs attention today, for the whole company (all locations and departments). Every figure and line opens the
// page that deals with it. Amounts are figured the same way as on the balance sheet, the aging and the P&L.

// Receivables or payables as of today: the balance, what's overdue, and what falls due in the next week.
function homeAging(sub){
  const per = subTxns(sub, TODAY); let balance = 0, overdue = 0, nOver = 0, soon = 0, nSoon = 0;
  for (const [pid, txns] of Object.entries(per)){
    const p = partyById(pid), r = ageItems(txns, p ? p.terms : 30, TODAY);
    balance += r.balance;
    for (const o of r.open){
      if (o.late > 0){ overdue += o.open; nOver++; }
      else if (o.late >= -7){ soon += o.open; nSoon++; }
    }
  }
  return {balance, overdue, nOver, soon, nSoon};
}
// Income and expenses for each of the last 12 fiscal periods, up to the one that holds today.
function homePeriods(){
  const fy = fiscalYearOf(TODAY), prev = fiscalYearOf(addDays(fy.start, -1));
  const per = [...prev.months, ...fy.months].filter(m => m.start <= TODAY).slice(-12).map(m => ({m, fy: m.start >= fy.start ? fy : prev, inc:0, exp:0}));
  const type = {}; for (const a of books.accounts) type[a.id] = CATS[a.cat] ? CATS[a.cat].t : "";
  const first = per[0].m.start, last = per[per.length - 1].m.end;
  let i = 0;
  for (const e of books.entries){
    if (e.date < first) continue;
    if (e.date > last) break;
    while (e.date > per[i].m.end) i++;
    for (const l of e.lines){ const t = type[l.a]; if (t === "income") per[i].inc += l.c - l.d; else if (t === "expense") per[i].exp += l.d - l.c; }
  }
  return per;
}
const homeShortLabel = (m) => cal().type === "retail" ? `P${m.n}` : new Date(utc(m.start)).toLocaleDateString("en-US", {month:"short", timeZone:"UTC"});
const homeNum = c => c < 0 ? `(${NF.format(-c/100)})` : NF.format(c/100);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
// Hide amounts: a choice for this browser that blurs every figure and chart on Home, for sharing a screen.
const HOME_PRIV_KEY = "ledger-hide-amounts";
function homePrivate(){ try { return localStorage.getItem(HOME_PRIV_KEY) === "1"; } catch (e){ return false; } }
function homePrivSet(on){ try { if (on) localStorage.setItem(HOME_PRIV_KEY, "1"); else localStorage.removeItem(HOME_PRIV_KEY); } catch (e){} }

function homeChart(per){
  const top = Math.max(1, ...per.map(p => Math.max(p.inc, p.exp, 0)));
  // A round axis maximum: 1, 2, 2.5 or 5 times a power of ten.
  const mag = Math.pow(10, Math.floor(Math.log10(top / 100))), max = [1, 2, 2.5, 5, 10].map(k => k * mag * 100).find(v => v >= top);
  const pct = c => Math.max(0, c) / max * 100;
  const axis = c => { const v = c / 100; return v >= 1e6 ? `${+(v/1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v/1e3).toFixed(1)}K` : String(v); };
  const cols = per.map((p, i) => {
    const name = `${p.m.label}, ${p.fy.label}`, edge = i < 2 ? " l" : i > per.length - 3 ? " r" : "";
    return `<button class="hc-col" data-act="home-period" data-from="${p.m.start}" data-to="${p.m.end}" aria-label="${esc(name)}: income ${homeNum(p.inc)}, expenses ${homeNum(p.exp)}. Open the profit and loss for this period.">
      <span class="hc-bars" aria-hidden="true"><span class="hc-bar inc" style="height:${pct(p.inc)}%"></span><span class="hc-bar exp" style="height:${pct(p.exp)}%"></span></span>
      <span class="hc-x" aria-hidden="true">${esc(homeShortLabel(p.m))}</span>
      <span class="hc-tip${edge}" aria-hidden="true"><strong>${esc(name)}</strong>
        <span><i class="sw inc"></i>Income<b>${homeNum(p.inc)}</b></span><span><i class="sw exp"></i>Expenses<b>${homeNum(p.exp)}</b></span><span class="net">Net income<b>${homeNum(p.inc - p.exp)}</b></span></span>
    </button>`;
  }).join("");
  const rows = per.map(p => `<tr><td>${esc(p.m.label)}, ${esc(p.fy.label)}</td><td class="amt">${homeNum(p.inc)}</td><td class="amt">${homeNum(p.exp)}</td><td class="amt">${homeNum(p.inc - p.exp)}</td></tr>`).join("");
  return `<div class="hc-legend"><span><i class="sw inc"></i>Income</span><span><i class="sw exp"></i>Expenses</span></div>
    <div class="hchart">
      <div class="hc-y" aria-hidden="true"><span style="bottom:100%">${axis(max)}</span><span style="bottom:50%">${axis(max/2)}</span><span style="bottom:0">0</span></div>
      <div class="hc-plot"><i class="hc-grid" style="bottom:100%"></i><i class="hc-grid" style="bottom:50%"></i><i class="hc-grid base" style="bottom:0"></i>${cols}</div>
    </div>
    <details class="hc-table"><summary>Show as a table</summary>
      <table class="home-table"><thead><tr><th>Period</th><th class="amt">Income</th><th class="amt">Expenses</th><th class="amt">Net income</th></tr></thead><tbody>${rows}</tbody></table>
    </details>`;
}

// Needs attention: overdue and ended things are urgent (red), reminders like the backup are for information (grey), the rest
// are to do soon (amber). Each gets an icon so the list doesn't rely on colour.
const attSev = (v, text) => v === "health" ? "bad" : /overdue|ended|expired|below zero|isn’t closed/i.test(text) && v !== "close" ? "bad" : v === "backup" ? "info" : "warn";
const ATT_ICO = {bad:'<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.5h.01"/>', warn:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.5h.01"/>'};
function renderHome(){
  const bal = balancesAt(TODAY);
  const cashAccts = books.accounts.filter(a => !a.header && baseCat(a.cat) === "asset-cash");
  const cash = cashAccts.reduce((t, a) => t + (bal[a.id] || 0), 0);
  const ar = homeAging("ar"), ap = homeAging("ap");
  const per = homePeriods(), cur0 = per[per.length - 1], last = per[per.length - 2];
  const ni = p => p ? p.inc - p.exp : 0;

  // Each card: the figure, the change since the end of last period, and a line of its last 12 period ends.
  const ends = per.map(p => p.m.end < TODAY ? p.m.end : TODAY), at = ends.map(d => balancesAt(d));
  const sumOf = (b, test) => books.accounts.filter(a => !a.header && test(a)).reduce((t, a) => t + (b[a.id] || 0), 0);
  const isCash = a => baseCat(a.cat) === "asset-cash", series = {cash:at.map(b => sumOf(b, isCash)), ar:at.map(b => sumOf(b, a => a.sub === "ar")), ap:at.map(b => sumOf(b, a => a.sub === "ap")), pl:per.map(ni)};
  const delta = (k, now, good) => {
    const s = series[k], prev = s.length > 1 ? s[s.length - 2] : null; if (prev == null) return "";
    const since = `Change since ${fmtDate(ends[ends.length - 2])}, the end of last period`;
    const d = now - prev; if (!d) return `<span class="kpi-d" title="${esc(since)}">No change vs last period</span>`;
    const pct = prev ? ` (${Math.abs(d / Math.abs(prev) * 100).toFixed(1)}%)` : "", cls = good == null ? "" : (d > 0) === good ? " up" : " down";
    return `<span class="kpi-d${cls}" title="${esc(since)}">${d > 0 ? "▲" : "▼"} ${cur(Math.abs(d))}${pct} vs last period</span>`;
  };
  const spark = vals => {
    if (vals.length < 2) return "";
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const pts = vals.map((v, i) => `${(i / (vals.length - 1) * 100).toFixed(1)},${(22 - (v - lo) / span * 20).toFixed(1)}`).join(" ");
    return `<svg class="kpi-spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  };
  const kpi = (act, label, value, sub, extra = "") => `<button class="kpi" data-act="home" data-v="${act}"><span class="kpi-l">${label}</span><span class="kpi-v">${value}</span><span class="kpi-s">${sub}</span>${extra}</button>`;
  const kpis = [
    kpi("cash", "Cash in bank", cur(cash), cashAccts.length === 1 ? esc(cashAccts[0].name) : `${cashAccts.length} accounts`, delta("cash", cash, true) + spark(series.cash)),
    kpi("ar", "Owed to you", cur(ar.balance), ar.overdue ? `${cur(ar.overdue)} overdue` : "Nothing overdue", delta("ar", series.ar[series.ar.length - 1]) + spark(series.ar)),
    kpi("ap", "You owe", cur(ap.balance), ap.overdue ? `${cur(ap.overdue)} overdue` : ap.soon ? `${cur(ap.soon)} due in 7 days` : "Nothing due this week", delta("ap", series.ap[series.ap.length - 1]) + spark(series.ap)),
    kpi("pl", "Net income", cur(ni(cur0)), `${esc(cur0.m.label)} to date${last ? `; last period ${cur(ni(last))}` : ""}`, spark(series.pl)),
  ].join("");

  // Needs attention: only what's true today.
  const att = [];
  if (ar.nOver) att.push(["ar", `${plural(ar.nOver, "invoice", "invoices")} overdue`, ar.overdue]);
  if (ap.nOver) att.push(["ap", `${plural(ap.nOver, "bill", "bills")} overdue`, ap.overdue]);
  if (ap.nSoon) att.push(["ap", `${plural(ap.nSoon, "bill", "bills")} due in the next 7 days`, ap.soon]);
  if (ar.nSoon) att.push(["ar", `${plural(ar.nSoon, "invoice", "invoices")} due in the next 7 days`, ar.soon]);
  const stock = new Map(); for (const s of stockSums(TODAY).values()) stock.set(s.item, (stock.get(s.item) || 0) + s.q);
  const onOrd = ordOnOrder(), com = soCommitted(), low = items().filter(x => x.reorder != null && (stock.get(x.id) || 0) + (onOrd.get(x.id) || 0) - (com.get(x.id) || 0) <= x.reorder).length;
  if (low) att.push(["low", `${plural(low, "item needs", "items need")} reordering`, null]);
  licAttention(att, stock);
  const lastBank = books.entries.reduce((d, e) => e.bank && e.date > d ? e.date : d, "");
  if (lastBank && daysBetween(lastBank, TODAY) > 14) att.push(["bank", `Bank and card transactions are imported up to ${fmtDate(lastBank)}, ${daysBetween(lastBank, TODAY)} days ago`, null]);
  const fd = faDueCount(); if (fd) att.push(["fa", `Depreciation is due for ${plural(fd, "period", "periods")}`, null]);
  const fp = faPurchases().length; if (fp) att.push(["fa-add", `${plural(fp, "asset purchase isn’t", "asset purchases aren’t")} in the fixed asset register yet`, null]);
  const rd = recDueCount(); if (rd) att.push(["recurring", `${recWord(rd)} ${rd === 1 ? "is" : "are"} due to be created`, null]);
  ppAttention(att);
  apprAttention(att);
  for (const [k, sub, one, many] of [["customer", "ar", "customer is", "customers are"], ["vendor", "ap", "vendor is", "vendors are"]]){
    const n = partiesOf(k).filter(p => !p.inactive && partyGaps(p).length).length; if (n) att.push(["gaps-" + sub, `${plural(n, one, many)} missing required details`, null]);
  }
  const rem = remDueCount(); if (rem) att.push(["rem", `${plural(rem, "customer is", "customers are")} due a payment reminder`, null]);
  const hc = hcData(); if (hc.bad) att.push(["health", `${plural(hc.bad, "problem", "problems")} found by the books health check`, null]);
  const cl = clAttention(); if (cl) att.push(["close", `${clPeriodName(cl.m)} isn’t closed: ${cl.left} of ${plural(cl.n, "step", "steps")} left on the month-end checklist`, null]);
  for (const f of X.attention) try { f(att); } catch(e){ console.error(e); }
  const bk = backupDue(); if (bk) att.push(["backup", bk.days == null ? "No backup downloaded yet. Your books are kept only in this browser" : `Last backup downloaded ${plural(bk.days, "day", "days")} ago. Download a new one`, null]);
  const attList = att.length
    ? `<ul class="home-att">${att.map(([v, text, amt]) => { const s = attSev(v, text);
        return `<li><button data-act="home" data-v="${v}"><span class="att-ico ${s}" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ATT_ICO[s]}</svg></span><span class="att-t">${esc(text)}</span>${amt != null ? `<b>${cur(amt)}</b>` : ""}<span class="go" aria-hidden="true">›</span></button></li>`; }).join("")}</ul>`
    : `<p class="hint">Nothing needs attention.</p>`;

  const actions = [["new-inv", "New invoice"], ["new-sr", "Sales receipt"], ["new-bill", "New bill"], ["receive", "Receive payment"], ["pay", "Pay bill"], ["journal", "Journal entry"], ["bank", "Import bank statement"]];
  const recent = books.entries.slice(-8).reverse().map(e => {
    const amt = e.lines.reduce((t, l) => t + l.d, 0);
    return `<li><button data-act="edit" data-id="${e.id}" aria-label="Open ${esc(e.no)} in the journal"><span class="d">${fmtDate(e.date, true)}</span><span class="no">${esc(e.no)}</span><span class="m">${esc(e.memo || "")}</span><b>${cur(amt)}</b></button></li>`;
  }).join("");

  const priv = homePrivate();
  return `<div class="home${priv ? " private" : ""}">
    <div class="home-bar"><button class="btn home-priv" data-act="home-priv" aria-pressed="${priv}" title="${priv ? "Show the amounts and charts again" : "Blur every amount and chart on Home, for when your screen is shared"}">${priv
      ? `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>Show amounts`
      : `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.7 8.4 2 12 2 12s3.5 7 10 7a9.8 9.8 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>Hide amounts`}</button>
      </div>
    <div class="home-kpis">${kpis}</div>
    ${X.home.map(f => { try { return f(); } catch(e){ console.error(e); return ""; } }).join("")}
    <div class="home-row">
      <section class="panel"><h2>Needs attention</h2>${attList}</section>
      <section class="panel"><h2>Quick actions</h2><div class="home-actions">${actions.map(([v, l]) => `<button class="btn" data-act="home" data-v="${v}">${l}</button>`).join("")}</div>
        <h3 style="margin:16px 0 8px">Favourites</h3>${favReports().length + svList().length ? `<div class="home-actions">${favReports().sort((a, b) => nameCmp(pageName(a), pageName(b))).map(v => `<button class="btn" data-act="go" data-view="${v}">★ ${esc(pageName(v))}</button>`).join("")}${svSorted().map(s => `<button class="btn" data-act="sv-open" data-id="${s.id}" title="${esc(VIEWS[s.view])}">▤ ${esc(s.name)}</button>`).join("")}</div>` : `<p class="hint" style="margin:0">Star a page on any page of cards, such as Create, Reports or Inventory, or save a report view, to add it here.</p>`}</section>
    </div>
    <section class="panel"><h2>Income and expenses, last ${per.length} fiscal periods</h2><p class="hint">Select a period to open its profit and loss.</p>${homeChart(per)}</section>
    ${homeExpenses()}
    <details class="panel fold" data-fold="home-recent" ${foldOpen("home-recent") ? "open" : ""}><summary><h2>Recent entries</h2><span class="hint">The latest ${Math.min(8, books.entries.length)} by date</span></summary>${recent ? `<ul class="recent">${recent}</ul>` : emptyState("No entries yet", "Your latest entries, invoices and bills will show here.", `<button class="btn primary" data-act="home" data-v="journal">New journal entry</button><button class="btn" data-act="home" data-v="new-inv">New invoice</button>`)}</details>
  </div>`;
}

// Where each Home link goes.
function homeGo(v){
  const sv = (sub, k) => { ui.subView = {...(ui.subView || {}), [sub]:k}; };
  if (v === "cash"){ reportDefaults(); go("balance-sheet"); }
  else if (v === "ar"){ sv("ar", "overview"); go("receivables"); }
  else if (v === "ap"){ sv("ap", "overview"); go("payables"); }
  else if (v === "pl"){ reportDefaults(); go("profit-and-loss"); }
  else if (v === "lic"){ const S = invState(); S.tab = "items"; S.msg = ""; S.done = ""; go("inventory"); setTimeout(() => { const p = $("#lic-terms"); if (p) p.scrollIntoView({block:"start"}); }, 80); }
  else if (v === "low"){ const S = invState(); S.tab = "reorder"; S.loc = ""; S.msg = ""; S.done = ""; go("inventory"); }
  else if (v === "bank") go("bank-import");
  else if (v === "backup"){ doBackup(); return; }
  else if (v === "recurring") go("recurring");
  else if (v === "close"){ ui.close = null; go("month-end-close"); }
  else if (v === "health") go("health-check");
  else if (v === "rem"){ sv("ar", "rem"); go("receivables"); }
  else if (v === "gaps-ar" || v === "gaps-ap"){ const k = v.slice(5); sv(k, "parties"); go(k === "ar" ? "receivables" : "payables"); }
  else if (v === "pp-ar" || v === "pp-ap"){ const k = v.slice(3); sv(k, "pp"); go(k === "ar" ? "receivables" : "payables"); }
  else if (v === "fa" || v === "fa-add"){ ui.faTab = "register"; go("fixed-assets"); }
  else if (v === "new-inv" || v === "new-bill" || v === "new-sr"){ ui.doc = newDoc(v === "new-inv" ? "ar" : v === "new-sr" ? "sr" : "ap"); ui.docDone = ""; go("documents"); }
  else if (v === "receive"){ sv("ar", "pay"); go("receivables"); }
  else if (v === "pay"){ sv("ap", "pay"); go("payables"); }
  else if (v === "appr"){ sv("ap", "appr"); go("payables"); }
  else if (v === "journal") jOpen();
  else if (v.startsWith("go:")){ const [view, sub] = v.slice(3).split(":"); if (sub) pageSub(view, sub); go(view); }
}
