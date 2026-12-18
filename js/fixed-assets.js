"use strict";
/* ---------- Fixed assets and depreciation ----------
   books.fixedAssets: [{id, name, acct (cost account), accum (accumulated depreciation account), exp (depreciation expense account),
   cost, salvage, prior (depreciation recorded before Ledger, in cents), date (in service), from (first period Ledger posts), life (months,
   that is fiscal periods), loc, dept}]. Straight line: whatever is left to depreciate is spread evenly over the periods that are left, so
   changing the cost or life later corrects the remaining periods. Depreciation entries carry dep (the period's last day); their lines carry
   fa (the asset). A disposal entry carries fad (the asset); deleting it makes the asset active again. */
const faList = () => books.fixedAssets || (books.fixedAssets = []);
const faById = id => faList().find(a => a.id === id);
const faPeriodAt = iso => { const r = monthAt(iso); return {...r.m, fy:r.fy, name:cal().type === "retail" ? `${r.fy.label}, period ${r.m.n}` : r.m.label}; };
const faNextPeriod = p => faPeriodAt(addDays(p.end, 1));
const faDisposal = a => books.entries.find(e => e.fad === a.id);
function faPosted(a){
  const by = new Map(); let total = 0;
  for (const e of books.entries){ if (!e.dep) continue;
    for (const l of e.lines) if (l.fa === a.id && l.a === a.accum){ const v = l.c - l.d; by.set(e.dep, (by.get(e.dep) || 0) + v); total += v; } }
  return {by, total};
}
// The share of its first fiscal period an asset is in service for: the days from the in-service date to the period's end,
// over the days in the period (1 when it starts on the period's first day).
function faFirstShare(a){
  const p = faPeriodAt(a.date), days = daysBetween(p.start, p.end) + 1, left = daysBetween(a.date, p.end) + 1;
  return {left, days, f:Math.min(1, Math.max(0, left / days))};
}
// Every period of the asset's life: {start, end, name, amt, w (weight), posted, before (covered by prior depreciation), after (after disposal)}.
// Straight line by period, with the first period prorated by the days left in it; the part of a period that leaves over falls in one
// extra period at the end, so the life still adds up to its months. What is left to depreciate is spread over the open periods by weight.
function faSchedule(a){
  const {f} = faFirstShare(a), n = a.life + (f < 1 ? 1 : 0), P = []; let p = faPeriodAt(a.date);
  for (let i = 0; i < n; i++){ P.push({...p, w:i === 0 ? f : (f < 1 && i === n - 1 ? 1 - f : 1)}); p = faNextPeriod(p); }
  const posted = faPosted(a), disp = faDisposal(a), from = faPeriodAt(a.from || a.date).start;
  let remaining = a.cost - a.salvage - (a.prior || 0) - posted.total;
  const open = P.filter(x => x.start >= from && !posted.by.has(x.end) && !(disp && x.end >= disp.date));
  let wLeft = open.reduce((t, x) => t + x.w, 0), nLeft = open.length;
  return P.map(x => {
    const before = x.start < from, after = !!(disp && x.end >= disp.date) && !posted.by.has(x.end);
    let amt = 0, isPosted = posted.by.has(x.end);
    if (isPosted) amt = posted.by.get(x.end);
    else if (!before && !after && nLeft > 0){ amt = nLeft === 1 ? remaining : Math.round(remaining * x.w / wLeft); remaining -= amt; wLeft -= x.w; nLeft--; }
    return {start:x.start, end:x.end, name:x.name, w:x.w, amt, posted:isPosted, before, after};
  });
}
// Depreciation not yet posted for periods that have ended (through asOf), by period end: [{end, name, items:[{a, amt}]}].
function faDue(asOf = TODAY){
  const by = new Map();
  for (const a of faList()) for (const r of faSchedule(a)){
    if (r.posted || r.before || r.after || !r.amt || r.end > asOf) continue;
    if (!by.has(r.end)) by.set(r.end, {end:r.end, name:r.name, items:[]});
    by.get(r.end).items.push({a, amt:r.amt});
  }
  return [...by.values()].sort((x, y) => x.end.localeCompare(y.end));
}
const faDueCount = () => faDue().length;
function faPostDue(){
  const due = faDue(); let made = 0, locked = 0, total = 0;
  for (const g of due){
    if (isLocked(g.end)){ locked++; continue; }
    const lines = [];
    for (const {a, amt} of g.items) lines.push({a:a.exp, d:amt, c:0, loc:a.loc, dept:a.dept, fa:a.id, m:a.name}, {a:a.accum, d:0, c:amt, loc:a.loc, dept:a.dept, fa:a.id, m:a.name});
    books.entries.push({id:uid(), no:nextJeNo(), date:g.end, memo:`Depreciation, ${g.name}`, lines, dep:g.end});
    made++; total += g.items.reduce((t, x) => t + x.amt, 0);
  }
  if (made){ sortEntries(books.entries); persist(); }
  ui.faMsg = made ? {text:`Posted depreciation for ${plural(made, "period", "periods")}, ${NF.format(total/100)} in all.${locked ? ` ${plural(locked, "period is", "periods are")} in the closed period and weren’t posted: reopen it in Settings, Calendar, or change the asset’s Start posting from date.` : ""}`}
    : {bad:true, text:locked ? `All the depreciation due is in the closed period (through ${fmtDate(lockDate())}). Reopen it in Settings, Calendar, or change the asset’s Start posting from date.` : "Nothing is due."};
  render();
}
function faStatus(a){
  const disp = faDisposal(a); if (disp) return {k:"disposed", text:`Disposed ${fmtDate(disp.date, true)}`};
  const acc = (a.prior || 0) + faPosted(a).total;
  if (acc >= a.cost - a.salvage) return {k:"done", text:"Fully depreciated"};
  if (a.date > TODAY) return {k:"future", text:"Not yet in service"};
  return {k:"on", text:"Depreciating"};
}
// The next free asset code: FA-0001, FA-0002, …
function faNextCode(list = faList()){ const n = list.reduce((m, a) => { const x = /^FA-(\d+)$/i.exec(a.code || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return `FA-${String(n + 1).padStart(4, "0")}`; }
function faDefaults(){
  const pick = (cat, re) => (postable().find(x => baseCat(x.cat) === cat && re.test(x.name)) || postable().find(x => baseCat(x.cat) === cat) || {}).id || "";
  return {id:"", code:faNextCode(), name:"", desc:"", acct:pick("asset-inv", /equip|furnit|vehicle|machin|propert/i), accum:pick("asset-dep", /./), exp:pick("exp-op", /depreciation/i),
    cost:"", salvage:"", prior:"", date:TODAY, from:"", life:"60", loc:books.locations.length === 1 ? books.locations[0].id : "", dept:books.departments.length === 1 ? books.departments[0].id : ""};
}
const faLabel = a => a.code ? `${a.code} — ${a.name}` : a.name;
function faFormHtml(){
  const f = ui.faForm, a = f.id ? faById(f.id) : null, posted = a ? faPosted(a).total > 0 || !!faDisposal(a) : false;
  const acctSel = (k, label, hint) => `<label><span class="lbl">${label}</span><select data-fa="${k}" ${posted ? "disabled" : ""}>${accountOptions(f[k])}</select>${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
  return `<section class="panel stack" id="fa-form">
    <h2>${a ? `Change ${esc(a.name)}` : "Add a fixed asset"}</h2>
    <p class="hint" style="margin:0">Record the purchase itself as a bill or journal entry to the cost account, as usual. This register works out the depreciation and posts it each period, using straight line over the asset’s useful life. The first period is prorated by the days left in it from the in-service date, and the rest of that period’s share is taken in one extra period at the end.</p>
    ${f.src && books.entries.find(e => e.id === f.src) ? `<p class="hint" style="margin:0">From ${esc((e => e.inv ? `${e.inv.kind === "ap" ? "bill" : "invoice"} ${e.inv.no} (${e.no})` : e.no)(books.entries.find(e => e.id === f.src)))}, dated ${esc(fmtDate(books.entries.find(e => e.id === f.src).date))}.</p>` : ""}
    <div class="fields fa-fields">
      <label><span class="lbl">Asset code${REQ}</span><input data-fa="code" value="${esc(f.code || "")}" autocomplete="off" placeholder="For example, FA-0001"></label>
      <label class="wide fa-name"><span class="lbl">Name${REQ}</span><input data-fa="name" value="${esc(f.name)}" placeholder="For example, Probat roaster"></label>
      <label class="wide fa-desc"><span class="lbl">Description${REQ}</span><input data-fa="desc" value="${esc(f.desc || "")}" placeholder="For example, 15 kg drum roaster, serial P-22871, roasting room"></label>
      <label><span class="lbl">Category${REQ}</span><select data-fa="cat"><option value="">${faCats().length ? "Choose category" : "No categories yet"}</option>${sortByName(faCats()).map(c => `<option value="${c.id}" ${f.cat === c.id ? "selected" : ""}>${esc(c.name)} (${c.life} months)</option>`).join("")}</select>${faCats().length ? "" : `<span class="hint"><button class="linkish" data-act="fa-cat-usual">Add the usual categories</button> or <button class="linkish" data-act="fa-tab" data-v="categories">make your own</button>.</span>`}</label>
      <label><span class="lbl">Cost${REQ}</span><input class="amt" inputmode="decimal" data-fa="cost" value="${esc(f.cost)}" placeholder="0.00"></label>
      <label><span class="lbl">In service from${REQ}</span>${dateBox(`data-fa="date"`, f.date)}</label>
      <label><span class="lbl">Useful life (months)${REQ}</span><input inputmode="numeric" data-fa="life" value="${esc(f.life)}" placeholder="60"></label>
      <label>Salvage value<input class="amt" inputmode="decimal" data-fa="salvage" value="${esc(f.salvage)}" placeholder="0.00"></label>
      ${acctSel("acct", "Cost account" + REQ, "")}
      ${acctSel("accum", "Accumulated depreciation account" + REQ, "")}
      ${acctSel("exp", "Depreciation expense account" + REQ, "")}
      <label><span class="lbl">Location${REQ}</span><select data-fa="loc">${dimOptions(books.locations, f.loc, "location")}</select></label>
      <label><span class="lbl">Department${REQ}</span><select data-fa="dept">${dimOptions(books.departments, f.dept, "department")}</select></label>
      <label>Depreciation already recorded<input class="amt" inputmode="decimal" data-fa="prior" value="${esc(f.prior)}" placeholder="0.00"><span class="hint">Before Ledger, for assets you already owned.</span></label>
      <label>Start posting from${dateBox(`data-fa="from"`, f.from)}<span class="hint">Blank: the in-service date. Earlier periods are covered by the amount already recorded.</span></label>
    </div>
    ${posted ? `<p class="hint" style="margin:0">Depreciation has been posted for this asset, so its accounts can’t change. A new cost, life or salvage value is spread over the periods that are left.</p>` : ""}
    ${ui.faFormMsg ? `<p class="msg bad" style="margin:0">${esc(ui.faFormMsg)}</p>` : ""}
    <div class="form-foot" style="margin:0"><button class="btn" data-act="fa-cancel">Cancel</button><button class="btn primary" data-act="fa-save">${a ? "Save changes" : "Add asset"}</button></div>
  </section>`;
}
// The checks a new or changed asset must pass (the form and CSV import). Returns what to fix, or "".
function faCheck(f){
  const bad = t => t;
  const cost = parseAmt(f.cost), salvage = parseAmt(f.salvage), prior = parseAmt(f.prior), life = Number(f.life);
  const code = String(f.code || "").trim(), desc = String(f.desc || "").trim();
  if (!code) return bad("Enter an asset code, for example FA-0001.");
  if (faList().some(x => x.id !== f.id && keyOf(x.code) === keyOf(code))) return bad(`Asset code ${code} is already used. Enter a different code (the next free one is ${faNextCode()}).`);
  if (!f.name.trim()) return bad("Enter a name for the asset.");
  if (!desc) return bad("Enter a description of the asset, such as its model, serial number or where it is.");
  if (!faCatById(f.cat)) return bad(faCats().length ? "Choose a category. If none fits, add one on the Categories tab." : "Add a category first: use Add the usual categories under Category, or make your own on the Categories tab.");
  if (faList().some(x => x.id !== f.id && keyOf(x.name) === keyOf(f.name))) return bad(`There’s already an asset called ${f.name.trim()}. Use a different name.`);
  if (isNaN(cost) || cost <= 0) return bad("Enter the cost as a positive amount.");
  if (!f.date) return bad("Pick the date the asset went into service.");
  if (!Number.isInteger(life) || life < 1 || life > 600) return bad("Enter the useful life as a whole number of months, from 1 to 600.");
  if (isNaN(salvage) || salvage >= cost) return bad("The salvage value must be less than the cost.");
  if (isNaN(prior) || prior > cost - salvage) return bad(`Depreciation already recorded can’t be more than cost less salvage value (${NF.format((cost - salvage)/100)}).`);
  if (f.from && f.from < f.date) return bad("Start posting from can’t be before the in-service date.");
  for (const [k, w] of [["acct", "cost"], ["accum", "accumulated depreciation"], ["exp", "depreciation expense"]]){ const x = acctById(f[k]); if (!x || x.header) return bad(`Choose the ${w} account.`); }
  if (new Set([f.acct, f.accum, f.exp]).size < 3) return bad("Use three different accounts for cost, accumulated depreciation and expense.");
  if (!locById(f.loc)) return bad("Choose a location."); if (!deptById(f.dept)) return bad("Choose a department.");
  return "";
}
function faSave(){
  const f = ui.faForm, bad = t => { ui.faFormMsg = t; render(); };
  const err = faCheck(f); if (err) return bad(err);
  const cost = parseAmt(f.cost), salvage = parseAmt(f.salvage), prior = parseAmt(f.prior), life = Number(f.life);
  const code = String(f.code || "").trim(), desc = String(f.desc || "").trim();
  const a = f.id ? faById(f.id) : null;
  const rec = {id:a ? a.id : uid(), code, name:f.name.trim(), desc, acct:f.acct, accum:f.accum, exp:f.exp, cost, salvage, prior, date:f.date, from:f.from || "", life, loc:f.loc, dept:f.dept};
  if (faCatById(f.cat)) rec.cat = f.cat;
  const src = f.src || (a && a.src); if (src) rec.src = src;
  if (a) delete a.cat;
  if (a && (faPosted(a).total || faDisposal(a))){ rec.acct = a.acct; rec.accum = a.accum; rec.exp = a.exp; }
  if (a){
    // Posted periods keep their amounts. A schedule that now posts less than has already been posted can't be met.
    const tmp = {...rec}; if (faPosted(tmp).total + prior > cost - salvage) return bad(`More depreciation has already been posted (${NF.format((faPosted(tmp).total + prior)/100)}) than cost less salvage value allows. Delete some depreciation entries first, or raise the cost.`);
    Object.assign(a, rec);
  } else faList().push(rec);
  ui.faForm = null; ui.faFormMsg = ""; ui.faMsg = {text:`${a ? "Saved" : "Added"} ${rec.name}.${faDue().length ? " Depreciation is due: post it below." : ""}`};
  persist(); render();
}
function faRegisterCheck(){
  // The register against the general ledger, account by account: cost (assets not disposed) and accumulated depreciation.
  const bal = balancesAt(TODAY), want = new Map(), add = (id, v) => want.set(id, (want.get(id) || 0) + v);
  for (const a of faList()){ if (faDisposal(a) && faDisposal(a).date <= TODAY) continue; if (a.date > TODAY) continue;
    add(a.acct, a.cost); add(a.accum, -((a.prior || 0) + faPosted(a).total)); }
  // Accumulated depreciation accounts carry a natural debit sign, so their balance is negative.
  return [...want.entries()].map(([id, v]) => ({a:acctById(id), reg:v, gl:bal[id] || 0})).filter(x => x.a);
}
function renderFixedAssets(){
  const list = faList(), due = faDue(), dueTotal = due.reduce((t, g) => t + g.items.reduce((s, x) => s + x.amt, 0), 0);
  const cur = faPeriodAt(TODAY);
  const rows = list.map(a => {
    const s = faStatus(a), sch = faSchedule(a), acc = (a.prior || 0) + faPosted(a).total, thisP = sch.find(r => r.end === cur.end);
    const nextAmt = thisP ? thisP.amt : (sch.find(r => !r.posted && !r.before && !r.after && r.end > TODAY) || {}).amt || 0;
    return `<tr><td class="l"><strong>${esc(a.code || "")}</strong> ${esc(a.name)}<br><span class="hint">${esc([a.desc || "", faCatById(a.cat) ? faCatById(a.cat).name : "", locById(a.loc) ? dimLabel(locById(a.loc)) : ""].filter(Boolean).join(", "))}</span></td>
      <td>${fmtDate(a.date, true)}</td><td class="amt">${NF.format(a.cost/100)}</td><td>${a.life} mo</td>
      <td class="amt">${s.k === "on" || s.k === "future" ? NF.format(nextAmt/100) : "–"}</td><td class="amt">${NF.format(acc/100)}</td><td class="amt"><strong>${NF.format((a.cost - acc)/100)}</strong></td>
      <td>${stPill(s.text, s.k === "on" ? "ok" : s.k === "future" ? "" : "muted")}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="fa-sched" data-id="${a.id}">Schedule</button>`, [
        rmItem("fa-edit", a.id, "Change"),
        s.k !== "disposed" ? rmItem("fa-disp", a.id, "Dispose") : "",
        !faPosted(a).total && !faDisposal(a) ? rmItem("fa-del", a.id, "Delete", "", "danger") : ""], `More actions for ${a.code || a.name}`)}</td></tr>`;
  }).join("");
  const T = list.reduce((t, a) => { const acc = (a.prior || 0) + faPosted(a).total; if (!faDisposal(a)){ t.cost += a.cost; t.acc += acc; } return t; }, {cost:0, acc:0});
  const chk = list.length ? faRegisterCheck() : [], off = chk.filter(x => x.reg !== x.gl);
  const tab = ui.faTab || "register";
  if (tab === "categories") return `<div class="stack" style="max-width:1180px;margin:0 auto">${faTabs()}${renderFaCats()}</div>`;
  if (tab === "report") return `<div class="stack" style="max-width:1280px;margin:0 auto">${faTabs()}${renderFaReport()}</div>`;
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${faTabs()}
    ${ui.faForm ? faFormHtml() : ""}
    <section class="panel stack">
      <div class="ent-head"><h2>Fixed assets <span class="hint">(${list.length})</span></h2><div class="row"><label class="btn">Import assets (CSV)<input type="file" hidden accept=".csv,.tsv,.txt" data-fa-file></label>${downloads ? `<button class="btn" data-act="fa-template">Template</button>` : ""}</div></div>
      <p class="hint" style="margin:0">Equipment, vehicles, furniture and other things that last more than a year. Each period’s depreciation is worked out here and posted as one journal entry. Due depreciation also shows on Home. In the import template, a * before a column name marks one every asset needs; the rest default from the asset’s category.</p>
      ${ui.faMsg ? `<p class="msg${ui.faMsg.bad ? " bad" : " ok"}" style="margin:0">${esc(ui.faMsg.text)}</p>` : ""}
      ${due.length ? `<div class="fa-due"><span><strong>Depreciation due</strong> for ${plural(due.length, "period", "periods")} (${esc(due[0].name)}${due.length > 1 ? ` to ${esc(due[due.length - 1].name)}` : ""}): ${NF.format(dueTotal/100)}</span><button class="btn primary" data-act="fa-post">Post depreciation</button></div>` : list.length ? `<p class="hint" style="margin:0">Depreciation is posted through ${esc(faPeriodAt(addDays(cur.start, -1)).name)}. ${esc(cur.name)} is due once it ends.</p>` : ""}
      ${list.length ? `<div class="st-wrap"><table class="ledger hist fa-table"><thead><tr><th class="l">Asset</th><th>In service</th><th class="amt">Cost</th><th>Life</th><th class="amt">This period</th><th class="amt">Depreciated</th><th class="amt">Book value</th><th>Status</th><th></th></tr></thead>
        <tbody>${rows}</tbody><tfoot><tr><td class="l">Total, not disposed</td><td></td><td class="amt">${NF.format(T.cost/100)}</td><td></td><td></td><td class="amt">${NF.format(T.acc/100)}</td><td class="amt"><strong>${NF.format((T.cost - T.acc)/100)}</strong></td><td colspan="2"></td></tr></tfoot></table></div>` : emptyState("No fixed assets yet", "Add equipment, vehicles and other long-term assets to depreciate them each period.", ui.faForm ? "" : `<button class="btn primary" data-act="fa-new">Add a fixed asset</button>`)}
      ${off.length ? `<div class="hint fa-check"><strong>The register and the general ledger differ.</strong> ${off.map(x => `${esc(x.a.code)} ${esc(x.a.name)}: register ${NF.format(Math.abs(x.reg)/100)}, general ledger ${NF.format(Math.abs(x.gl)/100)}`).join("; ")}. Usually an asset isn’t in the register yet, or depreciation was posted by hand. Add the missing assets, or set Depreciation already recorded.</div>` : list.length ? `<p class="hint" style="margin:0">The register agrees with the general ledger.</p>` : ""}
    </section>${faPurchasesHtml()}</div>`;
}
function faSchedDialog(id){
  const a = faById(id); if (!a) return;
  const sch = faSchedule(a); let acc = a.prior || 0;
  const pre = sch.filter(r => r.before);
  const preRow = pre.length ? `<tr class="zero"><td class="l">${esc(pre[0].name)} to ${esc(pre[pre.length - 1].name)}</td><td>${fmtDate(pre[pre.length - 1].end, true)}</td><td class="amt">${NF.format((a.prior || 0)/100)}</td><td class="amt">${NF.format((a.prior || 0)/100)}</td><td class="amt">${NF.format((a.cost - (a.prior || 0))/100)}</td><td>Before Ledger</td></tr>` : "";
  const rows = preRow + sch.filter(r => !r.before).map(r => { acc += r.amt;
    const st = r.posted ? "Posted" : r.before ? "Before Ledger" : r.after ? "After disposal" : r.end <= TODAY ? `<strong>Due</strong>` : "Planned";
    return `<tr class="${r.before || r.after ? "zero" : ""}"><td class="l">${esc(r.name)}</td><td>${fmtDate(r.end, true)}</td><td class="amt">${r.before || r.after ? "–" : NF.format(r.amt/100)}</td><td class="amt">${r.before ? "–" : NF.format(acc/100)}</td><td class="amt">${r.before ? "–" : NF.format((a.cost - acc)/100)}</td><td>${st}</td></tr>`; }).join("");
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(faLabel(a))}: depreciation schedule</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body"><p class="hint">Cost ${NF.format(a.cost/100)}, salvage ${NF.format(a.salvage/100)}, ${a.life} months from ${fmtDate(a.date)}, straight line.${(s => s.f < 1 ? ` The first period counts ${s.left} of its ${s.days} days; the rest falls in ${esc(sch[sch.length - 1].name)}.` : "")(faFirstShare(a))}${a.prior ? ` ${NF.format(a.prior/100)} was recorded before Ledger.` : ""}</p>
    <table class="ledger hist"><thead><tr><th class="l">Period</th><th>Ends</th><th class="amt">Depreciation</th><th class="amt">Accumulated</th><th class="amt">Book value</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
function faDispDialog(id){
  const a = faById(id); if (!a) return;
  const cash = (postable().find(x => baseCat(x.cat) === "asset-cash") || {}).id || "";
  const gl = (postable().find(x => /gain|loss|disposal/i.test(x.name) && /income|exp/.test(CATS[baseCat(x.cat)] ? CATS[baseCat(x.cat)].t : "")) || postable().find(x => baseCat(x.cat) === "income-oth") || {}).id || "";
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>Dispose of ${esc(faLabel(a))}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack dlg-form">
      <p style="margin:0">This posts an entry that removes the asset’s cost and accumulated depreciation, records what you got for it, and books the difference as a gain or loss. Depreciation stops from the disposal date.</p>
      <label style="max-width:240px"><span class="lbl">Disposal date${REQ}</span>${dateBox(`id="fd-date"`, TODAY)}</label>
      <label style="max-width:240px">Sale proceeds<input id="fd-amt" class="amt" inputmode="decimal" placeholder="0.00"><span class="hint">Leave blank if it was scrapped.</span></label>
      <label>Proceeds received into<select id="fd-cash">${accountOptions(cash)}</select></label>
      <label><span class="lbl">Gain or loss account${REQ}</span><select id="fd-gl">${accountOptions(gl)}</select></label>
      <p class="msg bad" id="fd-msg" style="margin:0"></p>
      <div class="form-foot" style="margin:0"><button class="btn" data-act="close-ledger">Cancel</button><button class="btn primary" data-act="fa-disp-post" data-id="${a.id}">Post the disposal</button></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
function faDispPost(id){
  const a = faById(id), msg = $("#fd-msg"), date = $("#fd-date").value, amt = parseAmt($("#fd-amt").value), cashA = $("#fd-cash").value, glA = $("#fd-gl").value;
  const bad = t => { msg.textContent = t; };
  if (!a) return bad("That asset no longer exists.");
  if (faDisposal(a)) return bad(`${a.name} has already been disposed of.`);
  if (!date) return bad("Pick the disposal date.");
  if (date < a.date) return bad(`The disposal date can’t be before the asset went into service (${fmtDate(a.date)}).`);
  const lk = lockErr(date); if (lk) return bad(lk);
  if (isNaN(amt)) return bad("Enter the sale proceeds as a positive amount, or leave it blank.");
  if (amt && (!acctById(cashA) || acctById(cashA).header)) return bad("Choose the account the proceeds went into.");
  if (!acctById(glA) || acctById(glA).header) return bad("Choose the gain or loss account.");
  const later = faSchedule(a).filter(r => r.posted && r.end >= date);
  if (later.length) return bad(`Depreciation is already posted for ${later[0].name}${later.length > 1 ? ` to ${later[later.length - 1].name}` : ""}, after the disposal date. Delete those depreciation entries in the Journal first, or use a later disposal date.`);
  const unposted = faSchedule(a).filter(r => !r.posted && !r.before && r.amt && r.end < date);
  if (unposted.length) return bad(`Post the depreciation due through ${unposted[unposted.length - 1].name} first, so the book value is up to date.`);
  const acc = (a.prior || 0) + faPosted(a).total, diff = amt + acc - a.cost, L = {loc:a.loc, dept:a.dept, fad:a.id, m:a.name};
  const lines = [];
  if (amt) lines.push({a:cashA, d:amt, c:0, ...L});
  if (acc) lines.push({a:a.accum, d:acc, c:0, ...L});
  lines.push({a:a.acct, d:0, c:a.cost, ...L});
  if (diff) lines.push({a:glA, d:diff < 0 ? -diff : 0, c:diff > 0 ? diff : 0, ...L});
  const e = {id:uid(), no:nextJeNo(), date, memo:`Disposal of ${a.name}`, lines, fad:a.id};
  books.entries.push(e); sortEntries(books.entries);
  ui.faMsg = {text:`Posted ${e.no}: ${a.name} disposed of with a ${diff >= 0 ? "gain" : "loss"} of ${NF.format(Math.abs(diff)/100)}. Delete ${e.no} in the Journal to undo it.`};
  closeDlg("#ledger"); persist(); render();
}
