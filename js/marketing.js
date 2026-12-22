"use strict";
/* ---------- Marketing return by channel (Reports, view "marketing-return"; names prefixed mk) ----------
   Sales by channel (mkCh: Amazon Seller Central and Shopify by e.chan, Amazon Vendor Central by its customer
   books.chan.vendor.p, Retail customers by p.channel, sales receipts with no customer, else Wholesale): revenue and cost of
   sales lines of invoices, sales receipts and credit notes. Marketing spend: debits less credits on the marketing accounts
   (books.mkt.accts; at first every expense account named for advertising, marketing or promotion), given a channel by its
   vendor (books.mkt.vend {party id: channel}), else its account (books.mkt.acct {account id: channel}), else left unassigned,
   which can be spread over the channels by their sales (books.mkt.spread). For each channel: sales, gross margin, spend,
   spend as a share of sales, sales per dollar spent, and margin after marketing, over the dates and period by period. */
const MK_CH = [["ws", "Wholesale"], ["retail", "Retail customers"], ["shopify", "Shopify"], ["amazon", "Amazon Seller Central"], ["vendor", "Amazon Vendor Central"], ["direct", "Sales receipts, no customer"]];
const MK_NAME = Object.fromEntries(MK_CH);
const mkSet = () => { const s = books.mkt || (books.mkt = {}); s.vend ||= {}; s.acct ||= {}; if (!s.accts) s.accts = postable().filter(a => CATS[a.cat].t === "expense" && /advertis|marketing|promotion|\bads?\b/i.test(a.name)).map(a => a.id); return s; };
const mkSt = () => ((ui.x ||= {}).mk ||= {from:"", to:"", setup:false});
const mkCust = e => (e.lines.find(l => l.p && subOf(l.a) === "ar") || {}).p || (e.lines.find(l => l.p) || {}).p || "";
function mkCh(e){
  if (e.chan && e.chan.ch === "amazon") return "amazon";
  if (e.chan && e.chan.ch === "shopify") return "shopify";
  const pid = mkCust(e), vc = books.chan && books.chan.vendor && books.chan.vendor.p;
  if (pid && vc && pid === vc) return "vendor";
  const p = pid ? partyById(pid) : null;
  if (p && p.channel === "retail") return "retail";
  if (e.sr && !p) return "direct";
  return "ws";
}
const mkVendOf = e => { const l = e.lines.find(k => k.p && partyById(k.p) && partyById(k.p).kind === "vendor"); return l ? l.p : ""; };
function mkData(from, to){
  const S = mkSet(), accts = new Set(S.accts), P = alwPeriods(from, to), pi = d => P.findIndex(p => d >= p.start && d <= p.end);
  const blank = () => ({sales:0, cogs:0, spend:0, per:P.map(() => ({sales:0, cogs:0, spend:0}))}), ch = Object.fromEntries([...MK_CH.map(([k]) => [k, blank()]), ["none", blank()]]);
  for (const e of books.entries){
    if (e.date < from) continue; if (e.date > to) break;
    const i = pi(e.date), doc = (e.inv && e.inv.kind === "ar") || (e.cn && e.cn.kind === "ar") || e.sr;
    if (doc){ const c = ch[mkCh(e)];
      for (const l of e.lines){ const a = acctById(l.a); if (!a) continue; const b = baseCat(a.cat);
        if (b === "income-rev" && !l.tx){ c.sales += l.c - l.d; if (i >= 0) c.per[i].sales += l.c - l.d; }
        else if (b === "exp-cogs"){ c.cogs += l.d - l.c; if (i >= 0) c.per[i].cogs += l.d - l.c; } } }
    let v0 = null;
    for (const l of e.lines){ if (!accts.has(l.a) || !(l.d || l.c)) continue;
      if (v0 === null) v0 = mkVendOf(e);
      const k = (l.p && S.vend[l.p]) || (v0 && S.vend[v0]) || S.acct[l.a] || "none", c = ch[ch[k] ? k : "none"];
      c.spend += l.d - l.c; if (i >= 0) c.per[i].spend += l.d - l.c; }
  }
  if (S.spread && ch.none.spend){
    const tot = MK_CH.reduce((t, [k]) => t + Math.max(0, ch[k].sales), 0);
    if (tot > 0){ let left = ch.none.spend; MK_CH.forEach(([k], j) => { const v = j === MK_CH.length - 1 ? left : Math.round(ch.none.spend * Math.max(0, ch[k].sales) / tot); ch[k].spend += v; left -= v; });
      P.forEach((p, i) => { const n = ch.none.per[i].spend, t = MK_CH.reduce((s, [k]) => s + Math.max(0, ch[k].per[i].sales), 0); if (!n) return; let left = n;
        MK_CH.forEach(([k], j) => { const v = j === MK_CH.length - 1 ? left : t > 0 ? Math.round(n * Math.max(0, ch[k].per[i].sales) / t) : 0; ch[k].per[i].spend += v; left -= v; }); });
      ch.none = blank(); }
  }
  for (const c of Object.values(ch)){ c.gm = c.sales - c.cogs; c.after = c.gm - c.spend; c.pct = c.sales > 0 ? c.spend / c.sales : null; c.roas = c.spend > 0 ? c.sales / c.spend : null; }
  const keys = [...MK_CH.map(([k]) => k), "none"].filter(k => ch[k].sales || ch[k].spend || ch[k].cogs), tot = blank();
  for (const k of keys){ tot.sales += ch[k].sales; tot.cogs += ch[k].cogs; tot.spend += ch[k].spend; }
  tot.gm = tot.sales - tot.cogs; tot.after = tot.gm - tot.spend; tot.pct = tot.sales > 0 ? tot.spend / tot.sales : null; tot.roas = tot.spend > 0 ? tot.sales / tot.spend : null;
  return {P, ch, keys, tot};
}
const mkRange = () => { const U = mkSt(), a = monthAt(TODAY); return {from:U.from || monthMove(a, -5).start, to:U.to || TODAY}; };
const mkName = k => k === "none" ? "Not assigned to a channel" : MK_NAME[k];
function renderMarketing(){
  const U = mkSt(), S = mkSet(), R = mkRange(), D = mkData(R.from, R.to), m = v => money(v, false), pc = v => v == null ? "–" : `${(v * 100).toFixed(1)}%`, x = v => v == null ? "–" : `${v.toFixed(2)}`;
  const row = (name, c, cls = "") => `<tr class="${cls}"><td class="l">${name}</td><td class="amt">${m(c.sales)}</td><td class="amt">${m(c.gm)}</td><td class="amt">${m(c.spend)}</td><td class="amt">${pc(c.pct)}</td><td class="amt">${x(c.roas)}</td><td class="amt${c.after < 0 ? " pn-neg" : ""}">${m(c.after)}</td></tr>`;
  const trend = D.P.length > 1 && D.keys.length ? `<h3>Spend as a share of sales, period by period</h3><div class="st-wrap"><table class="aging"><thead><tr><th class="l">Channel</th>${D.P.map(p => `<th class="amt">${esc(fmtDate(p.end, true))}</th>`).join("")}</tr></thead><tbody>
      ${D.keys.filter(k => k !== "none").map(k => `<tr><td class="l">${esc(mkName(k))}</td>${D.ch[k].per.map(p => `<td class="amt" title="${esc(`${NF.format(p.spend / 100)} on ${NF.format(p.sales / 100)} of sales`)}">${p.sales > 0 ? pc(p.spend / p.sales) : p.spend ? "No sales" : "–"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : "";
  const exp = postable().filter(a => CATS[a.cat].t === "expense").sort(byCodeStr), vends = partiesOf("vendor").slice().sort((a, b) => nameCmp(a.name, b.name));
  const opts = sel => `<option value="">No channel</option>${MK_CH.map(([k, n]) => `<option value="${k}" ${sel === k ? "selected" : ""}>${n}</option>`).join("")}`;
  const setup = U.setup ? `<section class="panel stack" id="mk-setup"><h2>Marketing spend</h2>
      <p class="hint" style="margin:0">Tick the accounts marketing is booked to. Spend takes the channel of its vendor (such as Amazon Ads for Amazon Seller Central, Meta for Shopify), else of its account; the rest isn’t assigned.</p>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Account</th><th class="l">Marketing</th><th class="l">Channel</th></tr></thead><tbody>
        ${exp.map(a => `<tr><td class="l">${esc(acctLabel(a))}</td><td class="l"><input type="checkbox" data-mk-acc="${a.id}" ${S.accts.includes(a.id) ? "checked" : ""} aria-label="Marketing account: ${esc(a.name)}"></td><td class="l">${S.accts.includes(a.id) ? `<select data-mk-ach="${a.id}" aria-label="Channel for ${esc(a.name)}">${opts(S.acct[a.id])}</select>` : ""}</td></tr>`).join("")}</tbody></table></div>
      <h3>Vendors</h3>
      <div class="row">${vends.filter(p => S.vend[p.id]).map(p => `<label>${esc(p.name)}<select data-mk-vch="${p.id}">${opts(S.vend[p.id])}</select></label>`).join("")}
        <label>Give a vendor a channel<select data-mk-vadd><option value="">Choose a vendor</option>${vends.filter(p => !S.vend[p.id]).map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></label></div>
      <div class="form-foot" style="margin:0"><span></span><button class="btn" data-act="mk-setup">Done</button></div></section>` : "";
  return `<div class="stack">${setup}
    <section class="panel stack">
      <p class="hint" style="margin:0">What each sales channel brings in against what you spend marketing it. Sales are revenue before tax less credit notes; spend is what’s booked to your marketing accounts, given a channel by vendor or account. Spend as a share of sales is what each dollar of sales cost in marketing; sales per dollar spent is the return on ad spend; margin after marketing is gross margin less the spend.</p>
      <div class="row"><label>From${dateBox(`data-mk="from"`, R.from)}</label><label>To${dateBox(`data-mk="to"`, R.to)}</label>
        <label class="check" style="align-self:end"><input type="checkbox" data-mk="spread" ${S.spread ? "checked" : ""}> Spread spend not assigned over the channels by their sales</label></div>
      ${!S.accts.length ? `<p class="msg bad" style="margin:0">No marketing accounts are chosen. Choose them under Marketing accounts.</p>` : ""}
      ${D.keys.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Channel</th><th class="amt">Sales</th><th class="amt">Gross margin</th><th class="amt">Marketing spend</th><th class="amt">Spend of sales</th><th class="amt">Sales per $1 spent</th><th class="amt">Margin after marketing</th></tr></thead><tbody>
        ${D.keys.map(k => row(esc(mkName(k)), D.ch[k])).join("")}${row("<strong>Total</strong>", D.tot, "tot")}</tbody></table></div>${trend}`
        : `<p class="hint" style="margin:0">No sales or marketing spend in these dates.</p>`}</section></div>`;
}
function mkCsv(){
  const R = mkRange(), D = mkData(R.from, R.to), out = [["Channel", "Sales", "Cost of sales", "Gross margin", "Marketing spend", "Spend of sales %", "Sales per 1 spent", "Margin after marketing"]];
  const r = (n, c) => out.push([n, dec(c.sales), dec(c.cogs), dec(c.gm), dec(c.spend), c.pct == null ? "" : (c.pct * 100).toFixed(1), c.roas == null ? "" : c.roas.toFixed(2), dec(c.after)]);
  for (const k of D.keys) r(mkName(k), D.ch[k]); r("Total", D.tot);
  return saveFile(`Marketing return ${R.from} to ${R.to}.csv`, csvBlob(out));
}
VIEWS["marketing-return"] = "Marketing return by channel";
REPORT_DESC["marketing-return"] = "Sales, gross margin and marketing spend by channel, the cost of each dollar of sales and the return on ad spend.";
X.view["marketing-return"] = renderMarketing;
X.pageActs["marketing-return"] = b => b("mk-setup", mkSt().setup ? "Hide marketing accounts" : "Marketing accounts", false) + b("mk-csv", "Download CSV", false);
X.act["mk-setup"] = () => { const U = mkSt(); U.setup = !U.setup; render(); };
X.act["mk-csv"] = () => mkCsv();
X.change.push(t => {
  const S = () => mkSet();
  if (t.dataset.mk === "from" || t.dataset.mk === "to"){ mkSt()[t.dataset.mk] = t.value; render(); return true; }
  if (t.dataset.mk === "spread"){ if (t.checked) S().spread = true; else delete S().spread; persist(); render(); return true; }
  if (t.dataset.mkAcc){ const s = S(), id = t.dataset.mkAcc; s.accts = s.accts.filter(x => x !== id); if (t.checked) s.accts.push(id); else delete s.acct[id]; persist(); render(); return true; }
  if (t.dataset.mkAch){ const s = S(); if (t.value) s.acct[t.dataset.mkAch] = t.value; else delete s.acct[t.dataset.mkAch]; persist(); render(); return true; }
  if (t.dataset.mkVch){ const s = S(); if (t.value) s.vend[t.dataset.mkVch] = t.value; else delete s.vend[t.dataset.mkVch]; persist(); render(); return true; }
  if (t.hasAttribute("data-mk-vadd")){ if (t.value){ S().vend[t.value] = "ws"; persist(); } render(); return true; }
  return false;
});
