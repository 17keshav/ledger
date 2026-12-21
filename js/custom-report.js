"use strict";
/* ---------- Custom report builder (Reports, Custom report) ----------
   ui.crp {src "lines"|"docs", cols:[field keys], f:{from, to, a, loc, dept, p, q, cf:{key: text}}, group (field key), sort, desc}.
   Transaction lines: one row per journal line. Invoices and bills: one row per invoice, bill, credit note or vendor credit.
   Both offer the custom fields of documents, customers and vendors (and items, on lines) as columns, filters and groups.
   crFields(src) lists the fields {k, label, num?, get(row)}; crData() filters, sorts and groups; saved views keep ui.crp. */
const CR_SRC = {lines:"Transaction lines", docs:"Invoices and bills"};
const CR_DEF = {lines:["date", "no", "type", "memo", "acct", "party", "net"], docs:["date", "kind", "no", "party", "due", "total", "open"]};
function crState(){
  const C = ui.crp || (ui.crp = {src:"lines", cols:[...CR_DEF.lines], f:{from:ui.from || "", to:ui.to || TODAY, a:"", loc:"", dept:"", p:"", q:"", cf:{}}, group:"", sort:"date", desc:false});
  if (!C.f.cf) C.f.cf = {};
  return C;
}
const crType = e => e.inv ? (e.inv.kind === "ar" ? "Invoice" : "Bill") : e.cn ? (e.cn.kind === "ar" ? "Credit note" : "Vendor credit") : e.sr ? "Sales receipt" : e.bld ? "Build" : e.pay ? (e.pay.kind === "ar" ? "Receipt" : "Payment") : e.dpst ? "Deposit" : e.wo ? "Write-off" : e.ppay ? (e.ppay.kind === "ar" ? "Customer deposit" : "Vendor prepayment") : e.dep ? "Depreciation" : e.revOf ? "Reversal" : "Journal entry";
const crParty = e => partyById((e.lines.find(l => l.p && subOf(l.a)) || e.lines.find(l => l.p) || {}).p);
function crFields(src){
  const F = [], f = (k, label, get, num) => F.push({k, label, get, ...(num ? {num:true} : {})});
  if (src === "lines"){
    f("date", "Date", r => r.e.date); f("no", "Entry no.", r => r.e.no); f("type", "Type", r => crType(r.e));
    f("doc", "Invoice or bill no.", r => docOf(r.e) ? docOf(r.e).no : r.l.inv || "");
    f("memo", "Description", r => r.l.m || r.e.memo || ""); f("acct", "Account", r => acctLabel(acctById(r.l.a)));
    f("cat", "Category", r => { const a = acctById(r.l.a); return a ? CATS[a.cat].label : ""; });
    f("loc", "Location", r => dimLabel(locById(r.l.loc))); f("dept", "Department", r => dimLabel(deptById(r.l.dept)));
    f("party", "Customer or vendor", r => { const p = partyById(r.l.p) || crParty(r.e); return p ? p.name : ""; });
    f("prj", "Project", r => prjLabel(prjById(r.e.prj)));
    f("ship", "Ship to", r => shipDocSide(r.e) ? shipOfDoc(r.e) : "");
    f("sku", "SKU", r => { const x = r.l.item && itemById(r.l.item); return x ? x.code : ""; }); f("itemn", "Item name", r => { const x = r.l.item && itemById(r.l.item); return x ? x.name : ""; });
    f("item", "SKU and item", r => { const x = r.l.item && itemById(r.l.item); return x ? `${x.code} ${x.name}` : ""; });
    f("qty", "Quantity", r => r.l.item ? Math.abs(r.l.sq || r.l.qty || 0) : null, true);
    f("debit", "Debit", r => r.l.d || 0, true); f("credit", "Credit", r => r.l.c || 0, true); f("net", "Net (debit less credit)", r => r.l.d - r.l.c, true);
    for (const c of cfList("doc")) f("cf:" + c.id, c.name, r => cfVal(r.e, c));
    for (const c of [...cfList("customer"), ...cfList("vendor")]) f("pcf:" + c.id, `${c.name} (${c.on})`, r => cfVal(partyById(r.l.p) || crParty(r.e), c));
    for (const c of cfList("item")) f("icf:" + c.id, `${c.name} (item)`, r => cfVal(r.l.item && itemById(r.l.item), c));
  } else {
    f("date", "Date", r => r.e.date); f("kind", "Type", r => crType(r.e)); f("no", "Number", r => docOf(r.e).no);
    f("party", "Customer or vendor", r => r.p ? r.p.name : ""); f("due", "Due", r => r.e.inv ? r.e.inv.due || "" : "");
    f("memo", "Description", r => r.e.memo || ""); f("entry", "Entry no.", r => r.e.no); f("prj", "Project", r => prjLabel(prjById(r.e.prj)));
    f("ship", "Ship to", r => shipDocSide(r.e) ? shipOfDoc(r.e, r.p) : "");
    f("loc", "Location", r => dimLabel(locById((r.e.lines.find(l => subOf(l.a)) || {}).loc)));
    f("total", "Total", r => r.amt, true); f("open", "Open", r => r.open, true);
    f("status", "Status", r => r.e.cn ? "Credit" : r.open <= 0 ? "Paid" : r.late > 0 ? "Overdue" : "Open");
    for (const c of cfList("doc")) f("cf:" + c.id, c.name, r => cfVal(r.e, c));
    for (const c of [...cfList("customer"), ...cfList("vendor")]) f("pcf:" + c.id, `${c.name} (${c.on})`, r => cfVal(r.p, c));
  }
  return F;
}
function crRows(C){
  const F = C.f, q = (F.q || "").trim().toLowerCase(), from = F.from || "0000-01-01", to = F.to || "9999-12-31";
  if (C.src === "lines"){
    const out = [];
    for (const e of books.entries){
      if (e.date < from || e.date > to) continue;
      for (const l of e.lines){
        if ((F.a && l.a !== F.a) || (F.loc && l.loc !== F.loc) || (F.dept && l.dept !== F.dept)) continue;
        if (F.p && l.p !== F.p && !(crParty(e) && crParty(e).id === F.p)) continue;
        if (q && !`${e.no} ${e.memo || ""} ${l.m || ""} ${e.inv ? e.inv.no : ""}`.toLowerCase().includes(q)) continue;
        out.push({e, l});
      }
    }
    return out;
  }
  const S = {ar:SUBS.ar, ap:SUBS.ap}, list = [...invoiceList("ar", TODAY), ...invoiceList("ap", TODAY)].map(r => ({...r, p:partyById(r.pid)}));
  for (const e of books.entries) if (e.cn){ const cl = e.lines.filter(l => subOf(l.a) === e.cn.kind); list.push({e, p:partyById((cl.find(l => l.p) || {}).p), amt:-cl.reduce((x, l) => x + S[e.cn.kind].sign * (l.d - l.c), 0), open:0, late:0}); }
  for (const e of books.entries) if (e.sr) list.push({e, p:srParty(e), amt:srTotal(e), open:0, late:0});
  return list.filter(r => r.e.date >= from && r.e.date <= to && (!F.p || (r.p && r.p.id === F.p)) && (!F.loc || r.e.lines.some(l => (subOf(l.a) || (r.e.sr && l.a === r.e.sr.a)) && l.loc === F.loc))
    && (!q || `${r.e.no} ${r.e.memo || ""} ${docOf(r.e).no}`.toLowerCase().includes(q)));
}
function crData(){
  const C = crState(), fields = crFields(C.src), byK = new Map(fields.map(x => [x.k, x]));
  const cols = C.cols.map(k => byK.get(k)).filter(Boolean);
  let rows = crRows(C);
  // Custom-field filters: the value contains the text, case ignored.
  for (const [k, v] of Object.entries(C.f.cf)){ const fd = byK.get(k), t = String(v || "").trim().toLowerCase(); if (fd && t) rows = rows.filter(r => String(fd.get(r) || "").toLowerCase().includes(t)); }
  const sf = byK.get(C.sort) || byK.get("date"), dir = C.desc ? -1 : 1;
  rows.sort((a, b) => { const x = sf.get(a), y = sf.get(b); return dir * (sf.num ? (x || 0) - (y || 0) : String(x ?? "").localeCompare(String(y ?? ""), undefined, {numeric:true, sensitivity:"base"})); });
  const gf = byK.get(C.group), groups = [];
  if (gf){ const m = new Map(); for (const r of rows){ const k = String(gf.get(r) ?? "") || "(none)"; (m.get(k) || m.set(k, []).get(k)).push(r); } for (const [k, list] of [...m].sort((a, b) => a[0].localeCompare(b[0], undefined, {numeric:true}))) groups.push({k, rows:list}); }
  else groups.push({k:"", rows});
  const sum = list => cols.map(c => c.num ? list.reduce((s, r) => s + (c.get(r) || 0), 0) : null);
  return {C, fields, cols, rows, groups, gf, sum};
}
const crCell = (c, v) => c.num ? (v == null ? "" : c.k === "qty" ? fmtQty(v) : money(v)) : c.k === "date" || c.k === "due" ? (v ? fmtDate(v, true) : "") : esc(v ?? "");
const crCsvVal = (c, v) => c.num ? (v == null ? "" : c.k === "qty" ? String(v) : (v / 100).toFixed(2)) : String(v ?? "");
function crCsv(){
  const D = crData(), out = [[...(D.gf ? [D.gf.label] : []), ...D.cols.map(c => c.label)]];
  for (const g of D.groups){
    for (const r of g.rows) out.push([...(D.gf ? [g.k] : []), ...D.cols.map(c => crCsvVal(c, c.get(r)))]);
    if (D.gf) out.push([`Total ${g.k}`, ...D.sum(g.rows).map((v, i) => v == null ? "" : crCsvVal(D.cols[i], v))]);
  }
  out.push([...(D.gf ? ["Total"] : []), ...D.sum(D.rows).map((v, i) => v == null ? (i || D.gf ? "" : "Total") : crCsvVal(D.cols[i], v))]);
  saveFile(`custom-report-${TODAY}.csv`, csvBlob(out));
}
function renderCustomReport(){
  const D = crData(), C = D.C, F = C.f, max = 2000;
  const cfFields = D.fields.filter(x => /^(cf|pcf|icf):/.test(x.k));
  const opt = (sel, list, none) => `<option value="">${none}</option>` + list.map(([v, t]) => `<option value="${v}" ${v === sel ? "selected" : ""}>${esc(t)}</option>`).join("");
  // A total row's label spans the text columns before the first amount.
  const lead = Math.max(1, D.cols.findIndex(c => c.num) < 0 ? D.cols.length : D.cols.findIndex(c => c.num));
  const totRow = (cls, label, list) => { const s = D.sum(list); return `<tr class="${cls}"><td class="l" colspan="${lead}">${label}</td>${s.slice(lead).map((v, j) => `<td class="${D.cols[j + lead].num ? "amt" : "l"}">${v == null ? "" : crCell(D.cols[j + lead], v)}</td>`).join("")}</tr>`; };
  let shown = 0;
  const body = D.groups.map(g => {
    const rows = g.rows.slice(0, Math.max(0, max - shown)); shown += rows.length;
    return `${D.gf ? `<tr class="grp"><td colspan="${D.cols.length}"><strong>${esc(g.k)}</strong> <span class="hint">(${g.rows.length})</span></td></tr>` : ""}
      ${rows.map(r => `<tr>${D.cols.map(c => `<td class="${c.num ? "amt" : "l"}${c.num || c.k === "date" || c.k === "due" || c.k === "no" || c.k === "type" || c.k === "kind" ? " nw" : ""}">${crCell(c, c.get(r))}</td>`).join("")}</tr>`).join("")}
      ${D.gf ? totRow("sub", `Total ${esc(g.k)}`, g.rows) : ""}`;
  }).join("");
  return `<div class="stack">
    <section class="panel stack">
      <div class="fields hdr">
        <label>Report on<select data-cr="src">${Object.entries(CR_SRC).map(([k, v]) => `<option value="${k}" ${C.src === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>From${dateBox(`data-crf="from"`, F.from)}</label>
        <label>To${dateBox(`data-crf="to"`, F.to)}</label>
        ${C.src === "lines" ? `<label>Account<select data-crf="a">${opt(F.a, postable().map(a => [a.id, acctLabel(a)]), "Any account")}</select></label>` : ""}
        <label>Location<select data-crf="loc">${opt(F.loc, books.locations.map(x => [x.id, dimLabel(x)]), "Any location")}</select></label>
        ${C.src === "lines" ? `<label>Department<select data-crf="dept">${opt(F.dept, books.departments.map(x => [x.id, dimLabel(x)]), "Any department")}</select></label>` : ""}
        <label>Customer or vendor<select data-crf="p">${opt(F.p, sortByName([...books.parties]).map(p => [p.id, p.name]), "Anyone")}</select></label>
        <label>Text<input data-crf="q" value="${esc(F.q || "")}" placeholder="Number or description"></label>
        ${cfFields.map(x => `<label>${esc(x.label)}<input data-crcf="${x.k}" value="${esc(F.cf[x.k] || "")}" placeholder="Contains"></label>`).join("")}
      </div>
      ${repPresets("crp", F)}
      <div class="fields hdr">
        <label>Group by<select data-cr="group">${opt(C.group, D.fields.filter(x => !x.num).map(x => [x.k, x.label]), "No grouping")}</select></label>
        <label>Sort by<select data-cr="sort">${D.fields.map(x => `<option value="${x.k}" ${x.k === C.sort ? "selected" : ""}>${esc(x.label)}</option>`).join("")}</select></label>
        <label class="inline check" style="align-self:end"><input type="checkbox" data-cr="desc" ${C.desc ? "checked" : ""}> Largest or latest first</label>
      </div>
      <details class="cr-cols"${C.open ? " open" : ""}><summary>Columns (${D.cols.length} of ${D.fields.length})</summary>
        <div class="row" style="flex-wrap:wrap;gap:4px 14px;margin-top:6px">${D.fields.map(x => `<label class="inline check"><input type="checkbox" data-cr-col="${x.k}" ${C.cols.includes(x.k) ? "checked" : ""}> ${esc(x.label)}</label>`).join("")}</div></details>
    </section>
    <section class="panel">
      <div class="ent-head"><h2>${esc(CR_SRC[C.src])} <span class="hint">(${D.rows.length.toLocaleString()})</span></h2></div>
      ${!D.cols.length ? `<p class="hint">Tick at least one column.</p>` : !D.rows.length ? `<p class="hint">Nothing matches these filters.</p>` :
      `<div class="st-wrap"><table class="aging cr-table"><thead><tr>${D.cols.map(c => `<th class="${c.num ? "amt" : "l"}"><button class="linkish" data-act="cr-sort" data-k="${c.k}">${esc(c.label)}${C.sort === c.k ? (C.desc ? " ↓" : " ↑") : ""}</button></th>`).join("")}</tr></thead>
        <tbody>${body}</tbody>
        <tfoot>${totRow("total", "Total", D.rows)}</tfoot></table></div>
        ${D.rows.length > max ? `<p class="hint">Showing the first ${max.toLocaleString()} of ${D.rows.length.toLocaleString()} rows; totals and the CSV include them all.</p>` : ""}`}
    </section>
  </div>`;
}
function crInput(t){
  const C = crState();
  if (t.dataset.cr === "src"){ C.src = t.value; C.cols = [...CR_DEF[t.value]]; C.group = ""; C.sort = "date"; C.f.cf = {}; }
  else if (t.dataset.cr === "desc") C.desc = t.checked;
  else if (t.dataset.cr) C[t.dataset.cr] = t.value;
  else if (t.dataset.crf) C.f[t.dataset.crf] = t.value;
  else if (t.dataset.crcf) C.f.cf[t.dataset.crcf] = t.value;
  else if (t.dataset.crCol){
    const k = t.dataset.crCol, order = crFields(C.src).map(x => x.k);
    C.cols = t.checked ? order.filter(x => x === k || C.cols.includes(x)) : C.cols.filter(x => x !== k);
    C.open = true;
  }
  render();
}
