"use strict";
/* ---------- Landed costs (Inventory, view "landed-costs") ----------
   Freight, duty, brokerage and other costs of getting stock in are added to the cost of the goods they came with. Pick the
   receipts (bills that brought stock in, goods received on purchase orders, or opening stock) and the costs, each with the
   account it's credited to: usually the account the freight or duty bill was posted to, which "Fill from a bill" picks up.
   Each cost is split over the receipts' lines by value or by quantity (largest remainder, so the cents add up).
   Posting makes one entry, e.lc {no LC-0001, by, src?, recs [entry ids], costs [{k, a, amt}]}: per receipt line an automatic pair,
   auto "lc" on the item's inventory account (lcs = the receipt entry, lcv = the amount) and "lcc" on cost of sales, sharing ag;
   revalueInventory puts the share for that receipt's units still on hand at the location onto those units and the rest on cost of
   sales. Standard-cost items take theirs to Purchase price variance on a plain line. Credits go per cost, location and department,
   so every location balances. */
const lcSt = () => (ui.x ||= {}).lc || (ui.x.lc = {tab:"new", f:lcBlank(), q:"", msg:"", bad:false});
const lcBlank = () => ({date:TODAY, memo:"", by:"value", src:"", recs:{}, costs:[{k:"Freight", a:"", amt:""}]});
const LC_KINDS = ["Freight", "Customs duty", "Brokerage", "Insurance", "Handling", "Other"];
const lcEntries = () => books.entries.filter(e => e.lc);
function lcNextNo(){ const n = lcEntries().reduce((m, e) => { const x = /^LC-(\d+)$/.exec(e.lc.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "LC-" + String(n + 1).padStart(4, "0"); }
// Entries that brought stock in on plain lines: bills, goods received and opening stock (not transfers, counts or returns).
const lcIsRec = e => !e.lc && e.lines.some(l => l.item && l.qty > 0 && !l.auto);
function lcRecLines(e){
  const m = new Map();
  for (const l of e.lines) if (l.item && l.qty > 0 && !l.auto && itemById(l.item)){
    const k = l.item + "|" + l.loc + "|" + l.dept, r = m.get(k) || (m.set(k, {item:l.item, loc:l.loc, dept:l.dept, q:0, v:0}), m.get(k));
    r.q += l.qty; r.v += l.d - l.c;
  }
  return [...m.values()];
}
function lcRecInfo(e){
  const d = docOf(e), o = e.rcv ? ordById(e.rcv.po) : null, pl = e.lines.find(l => l.p && partyById(l.p));
  const party = pl ? partyById(pl.p).name : o && partyById(o.party) ? partyById(o.party).name : "";
  return {kind:e.rcv ? "Goods received" : d && d.kind === "ap" ? "Bill" : "Stock in", no:e.rcv ? e.rcv.no : d ? d.no : e.no, party, po:o ? o.no : e.po || ""};
}
// Landed costs already on each receipt: Map entry id -> cents.
function lcSoFar(){ const m = new Map(); for (const e of lcEntries()) for (const l of e.lines) if (l.auto === "lc" || (l.lcs && l.ppv)) m.set(l.lcs, (m.get(l.lcs) || 0) + (l.lcv || 0)); return m; }
// What's left of a bill's account lines to use as landed costs, by account: [{a, k, amt}].
function lcBillLeft(e){
  const used = new Map(); for (const x of lcEntries()) if (x.lc.src === e.id) for (const c of x.lc.costs || []) used.set(c.a, (used.get(c.a) || 0) + c.amt);
  const by = new Map();
  for (const l of e.lines){
    if (l.item || l.tx || l.auto || subOf(l.a) || !acctById(l.a)) continue;
    const v = (l.d || 0) - (l.c || 0); if (!v) continue;
    const r = by.get(l.a) || (by.set(l.a, {a:l.a, k:l.m || acctById(l.a).name, amt:0}), by.get(l.a)); r.amt += v;
  }
  return [...by.values()].map(r => ({...r, amt:r.amt - (used.get(r.a) || 0)})).filter(r => r.amt > 0);
}
const lcBills = () => books.entries.filter(e => { const d = docOf(e); return d && d.kind === "ap" && e.inv && e.date >= addDays(TODAY, -400) && lcBillLeft(e).length; }).sort((a, b) => b.date.localeCompare(a.date));
// Splits amt (cents) over weights so the parts add up exactly.
function lcSplit(amt, ws){
  const W = ws.reduce((t, w) => t + w, 0), s = Math.sign(amt), A = Math.abs(amt); if (!W) return ws.map(() => 0);
  const raw = ws.map(w => A * w / W), out = raw.map(Math.floor); let left = A - out.reduce((t, x) => t + x, 0);
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0]).slice(0, left).forEach(([, i]) => out[i]++);
  return out.map(x => x * s);
}
// The plan for the form: {rows, costs, total, err}.
function lcPlan(f){
  const recs = Object.keys(f.recs).filter(id => f.recs[id]).map(id => books.entries.find(e => e.id === id)).filter(Boolean);
  const rows = []; for (const e of recs) for (const r of lcRecLines(e)) rows.push({...r, e, lc:0});
  const costs = [];
  for (const [i, c] of f.costs.entries()){
    const blank = !String(c.amt || "").trim() && !c.a; if (blank) continue;
    const amt = parseMoney(c.amt), a = acctById(c.a), k = String(c.k || "").trim() || "Landed cost";
    if (isNaN(amt) || !amt) return {rows, costs, total:0, err:`Cost ${i + 1}: enter the amount.`};
    if (!a) return {rows, costs, total:0, err:`Cost ${i + 1}: choose the account it’s credited to, usually where the ${k.toLowerCase()} bill was posted.`};
    if (a.header) return {rows, costs, total:0, err:`Cost ${i + 1}: ${a.name} is a header account. Choose one of its sub-accounts.`};
    if (a.sub || a.ic) return {rows, costs, total:0, err:`Cost ${i + 1}: choose an account other than receivables, payables or intercompany.`};
    costs.push({k, a:a.id, amt});
  }
  const total = costs.reduce((t, c) => t + c.amt, 0);
  const ws = rows.map(r => f.by === "qty" ? r.q : Math.max(0, r.v));
  for (const c of costs){ c.parts = lcSplit(c.amt, ws); c.parts.forEach((p, i) => rows[i].lc += p); }
  let err = "";
  if (!f.date) err = "Pick the date.";
  else if (isLocked(f.date)) err = lockErr(f.date);
  else if (!recs.length) err = "Tick the receipts these costs belong to.";
  else if (!costs.length) err = "Enter at least one cost.";
  else if (!ws.some(w => w > 0)) err = f.by === "qty" ? "The receipts ticked have no quantities." : "The receipts ticked have no value to split by. Split by quantity instead.";
  else { const late = recs.find(e => e.date > f.date); if (late) err = `${lcRecInfo(late).no} is dated ${fmtDate(late.date)}, after this. Date the landed costs on or after the last receipt.`; }
  return {rows, costs, total, err};
}
function lcLines(f, P){
  const lines = [];
  for (const r of P.rows){
    if (!r.lc) continue;
    const it = itemById(r.item), dims = {loc:r.loc, dept:r.dept};
    if (cmOn(it, f.date).cm === "std"){ lines.push({a:cmVarAcct().id, d:r.lc > 0 ? r.lc : 0, c:r.lc < 0 ? -r.lc : 0, ...dims, lcs:r.e.id, lcv:r.lc, ppv:true, m:`Landed cost, ${it.code} (standard cost)`}); continue; }
    const g = "g" + uid();
    lines.push({a:it.inv || invDefaults().inv, d:0, c:0, ...dims, item:r.item, auto:"lc", ag:g, lcs:r.e.id, lcv:r.lc, m:`Landed cost, ${it.code}`},
      {a:it.cogs || invDefaults().cogs, d:0, c:0, ...dims, item:r.item, auto:"lcc", ag:g, m:`Landed cost on stock sold, ${it.code}`});
  }
  for (const c of P.costs){
    const by = new Map();
    c.parts.forEach((p, i) => { if (!p) return; const r = P.rows[i], k = r.loc + "|" + r.dept; by.set(k, (by.get(k) || 0) + p); });
    for (const [k, v] of by){ const [loc, dept] = k.split("|"); lines.push({a:c.a, d:v < 0 ? -v : 0, c:v > 0 ? v : 0, loc, dept, m:c.k}); }
  }
  return lines;
}
function lcFail(m){ const S = lcSt(); S.msg = m; S.bad = true; render(); scrollTo(0, 0); }
function lcSave(){
  const S = lcSt(), f = S.f, P = lcPlan(f); if (P.err) return lcFail(P.err);
  if (!rolePerm("save")) return lcFail("Your role can’t post entries.");
  const no = lcNextNo(), src = f.src && books.entries.find(e => e.id === f.src), sd = src ? docOf(src) : null;
  const memo = f.memo.trim() || `Landed costs ${no}${sd ? `, bill ${sd.no}` : ""}`;
  books.entries.push({id:uid(), no:nextJeNo(), date:f.date, memo, lines:lcLines(f, P), lc:{no, by:f.by, ...(src ? {src:src.id} : {}), recs:[...new Set(P.rows.map(r => r.e.id))], costs:P.costs.map(c => ({k:c.k, a:c.a, amt:c.amt}))}});
  sortEntries(books.entries);
  S.f = lcBlank(); S.msg = `Posted ${no}: ${money(P.total, false)} added to the cost of ${plural(new Set(P.rows.filter(r => r.lc).map(r => r.item)).size, "item", "items")}. The share for units already sold went to cost of sales.`; S.bad = false;
  persist(); render(); scrollTo(0, 0);
}
function lcDelete(b){
  const e = books.entries.find(x => x.id === b.dataset.id && x.lc); if (!e) return;
  if (isLocked(e.date)) return lcFail(lockErr(e.date));
  if (!rolePerm("del")) return lcFail("Your role can’t delete entries.");
  if (!armed(b)) return;
  books.entries = books.entries.filter(x => x !== e); const S = lcSt(); S.msg = `Deleted ${e.lc.no}. The stock is back at its cost without it.`; S.bad = false; persist(); render();
}
function lcFill(id){
  const S = lcSt(), f = S.f, e = books.entries.find(x => x.id === id); f.src = e ? e.id : "";
  if (!e) return;
  const left = lcBillLeft(e);
  f.costs = left.map(r => ({k:LC_KINDS.find(k => keyOf(r.k).includes(keyOf(k.split(" ").pop()))) || r.k, a:r.a, amt:centsToInput(r.amt)}));
  if (e.date > f.date) f.date = e.date;
  if (!f.memo) f.memo = "";
}
function lcPreviewHtml(f){
  const P = lcPlan(f), m = v => NF.format(Math.round(v) / 100);
  if (!P.rows.length || !P.costs.length) return `<p class="hint" style="margin:0">Tick receipts and enter the costs to see how they’re split.</p>`;
  const rows = P.rows.map(r => { const it = itemById(r.item), info = lcRecInfo(r.e);
    return `<tr><td class="l">${esc(it.code)}</td><td class="l">${esc(it.name)}</td><td class="l">${esc(info.no)}</td><td class="l">${esc((locById(r.loc) || {}).code || "")}</td>
      <td class="amt">${fmtQty(r.q)}</td><td class="amt">${m(r.v)}</td><td class="amt"><strong>${m(r.lc)}</strong></td><td class="amt">${r.q ? m(r.v / r.q) : ""}</td><td class="amt">${r.q ? m((r.v + r.lc) / r.q) : ""}</td></tr>`; }).join("");
  const tv = P.rows.reduce((t, r) => t + r.v, 0);
  return `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Receipt</th><th class="l">Location</th><th class="amt">Quantity</th><th class="amt">Cost</th><th class="amt">Landed cost</th><th class="amt">Unit cost</th><th class="amt">With landed cost</th></tr></thead>
    <tbody>${rows}</tbody><tfoot><tr><td class="l" colspan="5"><strong>Total</strong></td><td class="amt">${m(tv)}</td><td class="amt"><strong>${m(P.total)}</strong></td><td></td><td></td></tr></tfoot></table></div>
    ${P.err ? `<p class="msg bad" style="margin:0">${esc(P.err)}</p>` : ""}`;
}
function renderLandedCosts(){
  const S = lcSt(), f = S.f, tabs = [["new", "New landed costs"], ["hist", "Posted"]];
  const head = `<div class="seg sub-tabs" role="group" aria-label="Landed costs">${tabs.map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="lc-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l} ${k === "hist" && lcEntries().length ? `<span class="hint">${lcEntries().length}</span>` : ""}</button>`).join("")}</div>
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}">${esc(S.msg)}</p>` : ""}`;
  if (S.tab === "hist"){
    const list = lcEntries().slice().sort((a, b) => b.date.localeCompare(a.date) || b.lc.no.localeCompare(a.lc.no));
    const body = list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">No.</th><th>Date</th><th class="l">Memo</th><th class="l">Receipts</th><th class="l">Split by</th><th class="amt">Amount</th><th></th></tr></thead><tbody>
      ${list.map(e => { const amt = (e.lc.costs || []).reduce((t, c) => t + c.amt, 0), recs = (e.lc.recs || []).map(id => books.entries.find(x => x.id === id)).map(x => x ? lcRecInfo(x).no : "deleted");
        return `<tr><td class="l"><button class="acct" data-act="edit" data-id="${e.id}" data-je="1">${esc(e.lc.no)}</button></td><td>${fmtDate(e.date)}</td><td class="l" style="white-space:normal">${esc(e.memo)}</td><td class="l" style="white-space:normal">${esc(recs.join(", "))}</td><td class="l">${e.lc.by === "qty" ? "Quantity" : "Value"}</td>
          <td class="amt">${money(amt, false)}</td><td>${rowMenu("", [rmItem("lc-del", e.id, "Delete", "", "danger")], `More actions for ${e.lc.no}`)}</td></tr>`; }).join("")}</tbody></table></div>`
      : emptyState("No landed costs yet", "Landed costs you post show here.", `<button class="btn primary" data-act="lc-tab" data-v="new">New landed costs</button>`);
    return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}<section class="panel stack">${body}</section></div>`;
  }
  const so = lcSoFar(), q = keyOf(S.q);
  const recs = books.entries.filter(lcIsRec).filter(e => f.recs[e.id] || e.date >= addDays(TODAY, -365)).map(e => ({e, info:lcRecInfo(e), lines:lcRecLines(e)}))
    .filter(r => f.recs[r.e.id] || !q || [r.info.no, r.info.party, r.info.po, ...r.lines.map(l => (itemById(l.item) || {}).code)].some(v => keyOf(v).includes(q)))
    .sort((a, b) => (f.recs[b.e.id] ? 1 : 0) - (f.recs[a.e.id] ? 1 : 0) || b.e.date.localeCompare(a.e.date)).slice(0, 60);
  const accts = acctTreeOrder().filter(({a}) => !a.sub && !a.ic);
  const acctOpts = sel => `<option value="">Choose account</option>${accts.map(({a, depth}) => a.header ? `<option disabled>${esc(a.code)} ${esc(a.name)}</option>` : `<option value="${a.id}" ${a.id === sel ? "selected" : ""}>${"   ".repeat(depth)}${esc(acctLabel(a))}</option>`).join("")}`;
  const bills = lcBills();
  const costRows = f.costs.map((c, i) => `<tr data-lci="${i}">
      <td><input list="lc-kinds" data-lcc="k" value="${esc(c.k)}" placeholder="Freight" aria-label="Cost ${i + 1}, what it is" style="width:100%"></td>
      <td><select data-lcc="a" aria-label="Cost ${i + 1}, account credited" style="width:100%">${acctOpts(c.a)}</select></td>
      <td class="amt"><input class="amt" data-lcc="amt" value="${esc(c.amt)}" inputmode="decimal" placeholder="0.00" style="width:8em" aria-label="Cost ${i + 1}, amount"></td>
      <td><button class="x" data-act="lc-cost-del" data-i="${i}" aria-label="Remove cost ${i + 1}">×</button></td></tr>`).join("");
  const recRows = recs.map(({e, info, lines}) => { const v = lines.reduce((t, l) => t + l.v, 0), qn = lines.reduce((t, l) => t + l.q, 0);
    return `<tr><td><input type="checkbox" data-lcr="${e.id}" ${f.recs[e.id] ? "checked" : ""} aria-label="Add landed costs to ${esc(info.no)}"></td><td>${fmtDate(e.date)}</td><td class="l">${esc(info.kind)}</td>
      <td class="l"><button class="acct" data-act="edit" data-id="${e.id}" data-je="1">${esc(info.no)}</button>${info.po ? ` <span class="hint">${esc(info.po)}</span>` : ""}</td><td class="l">${esc(info.party)}</td>
      <td class="l" style="white-space:normal;max-width:22em">${esc(lines.map(l => (itemById(l.item) || {}).code).join(", "))}</td><td class="amt">${fmtQty(qn)}</td><td class="amt">${money(v, false)}</td><td class="amt">${so.get(e.id) ? money(so.get(e.id), false) : "–"}</td></tr>`; }).join("");
  return `<div class="stack" style="max-width:1180px;margin:0 auto">${head}
    <section class="panel stack" id="lc-form">
      <h2>New landed costs</h2>
      <p class="hint" style="margin:0">Add freight, customs duty, brokerage and other costs of bringing stock in to the cost of the goods they came with. Enter the vendor’s bill for them as usual, then choose it under Fill from a bill: the costs come off the accounts it was posted to and onto the stock. Each cost is split over the receipts you tick by value or by quantity. Units already sold take their share to cost of sales. Items at standard cost take theirs to Purchase price variance.</p>
      <div class="fields hdr" style="margin:0">
        <label><span class="lbl">Date${REQ}</span>${dateBox(`data-lc="date"`, f.date)}</label>
        <label>Split by<select data-lc="by"><option value="value" ${f.by === "value" ? "selected" : ""}>Value</option><option value="qty" ${f.by === "qty" ? "selected" : ""}>Quantity</option></select></label>
        <label>Fill from a bill<select data-lc="src"><option value="">None, I’ll enter the costs</option>${bills.map(e => { const d = docOf(e), pl = e.lines.find(l => l.p && partyById(l.p)); return `<option value="${e.id}" ${e.id === f.src ? "selected" : ""}>${esc(`${d.no}, ${pl ? partyById(pl.p).name : ""}, ${fmtDate(e.date)}: ${NF.format(lcBillLeft(e).reduce((t, r) => t + r.amt, 0) / 100)} left`)}</option>`; }).join("")}</select></label>
        <label class="wide" style="grid-column:span 2">Memo<input data-lc="memo" value="${esc(f.memo)}" placeholder="Optional"></label>
      </div>
      <h3 style="font-size:.95rem;margin:4px 0 0">Costs</h3>
      <datalist id="lc-kinds">${LC_KINDS.map(k => `<option value="${esc(k)}">`).join("")}</datalist>
      <div class="lines-wrap"><table class="lines" style="min-width:640px"><thead><tr><th>Cost</th><th>Account credited${REQ}</th><th class="amt">Amount${REQ}</th><th></th></tr></thead><tbody>${costRows}</tbody>
        <tfoot><tr><td colspan="4"><button class="btn" data-act="lc-cost-add">Add cost</button></td></tr></tfoot></table></div>
      <div class="ent-head"><h3 style="font-size:.95rem;margin:4px 0 0">Receipts</h3><input type="search" data-lc="q" value="${esc(S.q)}" placeholder="Find by number, vendor, PO or SKU" aria-label="Find receipts" style="max-width:18em"></div>
      ${recRows ? `<div class="st-wrap"><table class="ledger"><thead><tr><th></th><th>Date</th><th class="l">Kind</th><th class="l">Number</th><th class="l">Vendor</th><th class="l">Items</th><th class="amt">Units</th><th class="amt">Cost</th><th class="amt">Landed so far</th></tr></thead><tbody>${recRows}</tbody></table></div>`
        : emptyState("No receipts", q ? "Nothing matches that search." : "Bills, goods received and opening stock from the last year show here.", "")}
      <h3 style="font-size:.95rem;margin:4px 0 0">How it’s split</h3>
      <div id="lc-preview">${lcPreviewHtml(f)}</div>
      <div class="form-foot" style="margin:0"><button class="btn" data-act="lc-reset">Clear</button><button class="btn primary" data-act="lc-save">Post landed costs</button></div>
    </section></div>`;
}
VIEWS["landed-costs"] = "Landed costs";
REPORT_DESC["landed-costs"] = "Add freight, duty and other costs of bringing stock in to the cost of the goods they came with.";
X.view["landed-costs"] = renderLandedCosts;
X.forms.push(() => { const S = ui.x && ui.x.lc; return S && S.tab === "new" && S.f ? [["landed costs", S.f]] : []; });
X.act["lc-tab"] = b => { const S = lcSt(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["lc-save"] = () => lcSave();
X.act["lc-del"] = b => lcDelete(b);
X.act["lc-reset"] = () => { const S = lcSt(); S.f = lcBlank(); S.msg = ""; render(); };
X.act["lc-cost-add"] = () => { lcSt().f.costs.push({k:"", a:"", amt:""}); render(); };
X.act["lc-cost-del"] = b => { const f = lcSt().f; f.costs.splice(+b.dataset.i, 1); if (!f.costs.length) f.costs.push({k:"", a:"", amt:""}); render(); };
const lcRefresh = () => { const w = document.querySelector("#lc-preview"); if (w) w.innerHTML = lcPreviewHtml(lcSt().f); };
X.input.push(t => {
  if (ui.view !== "landed-costs") return false;
  const S = lcSt();
  if (t.dataset.lcc){ const tr = t.closest("tr[data-lci]"), c = tr && S.f.costs[+tr.dataset.lci]; if (c && t.tagName === "INPUT"){ c[t.dataset.lcc] = t.value; lcRefresh(); } return true; }
  if (t.dataset.lc === "memo"){ S.f.memo = t.value; return true; }
  if (t.dataset.lc === "date"){ S.f.date = t.value; lcRefresh(); return true; }
  return false;
});
X.change.push(t => {
  if (ui.view !== "landed-costs") return false;
  const S = lcSt();
  if (t.dataset.lcr){ if (t.checked) S.f.recs[t.dataset.lcr] = true; else delete S.f.recs[t.dataset.lcr]; render(); return true; }
  if (t.dataset.lcc === "a"){ const tr = t.closest("tr[data-lci]"), c = tr && S.f.costs[+tr.dataset.lci]; if (c){ c.a = t.value; lcRefresh(); } return true; }
  if (t.dataset.lcc) return true;
  if (t.dataset.lc === "by"){ S.f.by = t.value; lcRefresh(); return true; }
  if (t.dataset.lc === "src"){ lcFill(t.value); render(); return true; }
  if (t.dataset.lc === "q"){ S.q = t.value; render(); return true; }
  if (t.dataset.lc === "date"){ S.f.date = t.value; lcRefresh(); return true; }
  if (t.dataset.lc === "memo") return true;
  return false;
});
