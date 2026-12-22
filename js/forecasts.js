"use strict";
/* ---------- Forecasts (Budgets, view "forecasts"; names prefixed rf) ----------
   A forecast is a budget with fc: true in books.budgets, same shape ({id, name, fy, lines:[{a, loc, dept, m:[12]}]}), so the
   budget grid edits it, the P&L compares with it (Compare, Budget) and Budget scenarios lists it. What differs:
   - periods of its year that have ended hold the actual results, by account, location and department (rfSync, run lazily by
     rfSyncAll whenever the books were saved since), so the full year is always actual so far + forecast for the rest;
   - the periods still to come are filled from a budget, a run rate (average of the last n ended periods), the same periods
     last year, or nothing, each changed by a percentage (rfFill), when made and again whenever asked (Update the rest);
   - Keep a copy saves it as it stands (frozen: date), never synced again and read-only, to compare with later.
   b.at is the day the rest was last filled. */
const rfSt = () => (ui.x ||= {}).rf || (ui.x.rf = {nw:null, upd:null, msg:"", bad:false});
const rfList = () => budgets().filter(b => b.fc);
// Periods of the year that have ended by today.
const rfEnded = fy => fy.months.filter(m => m.end < TODAY).length;
// Actual P&L amounts (natural side) by "account|location|department", one per period of months. Lines without both are left out,
// as every forecast amount belongs to a location and a department, like a budget's.
function rfActual(months){
  const out = new Map(); if (!months.length) return out;
  const from = months.reduce((x, m) => m.start < x ? m.start : x, months[0].start), to = months.reduce((x, m) => m.end > x ? m.end : x, months[0].end);
  for (const e of books.entries){
    if (e.date < from || e.date > to) continue;
    const i = months.findIndex(m => e.date >= m.start && e.date <= m.end); if (i < 0) continue;
    for (const l of e.lines){
      const a = acctById(l.a); if (!a || a.header || !CATS[a.cat] || !CATS[a.cat].pl || !l.loc || !l.dept) continue;
      const k = `${a.id}|${l.loc}|${l.dept}`;
      if (!out.has(k)) out.set(k, Array(months.length).fill(0));
      out.get(k)[i] += nat(a, (l.d || 0) - (l.c || 0));
    }
  }
  return out;
}
// The n fiscal periods before period k of fy (k may be 0: the ones before the year), oldest first, none before the first entry.
function rfBefore(fy, k, n){
  const out = [], first = firstDate(); let y = fy, i = k - 1;
  for (let guard = 0; out.length < n && guard < 60; guard++){
    if (i < 0){ y = fiscalYearOf(addDays(y.start, -1)); i = y.months.length - 1; }
    const m = y.months[i]; if (m.end < first) break;
    out.unshift(m); i--;
  }
  return out;
}
const rfLineMap = b => new Map(b.lines.map(l => [`${l.a}|${l.loc}|${l.dept}`, l]));
function rfLine(b, map, k){
  let l = map.get(k);
  if (!l){ const [a, loc, dept] = k.split("|"); l = {a, loc, dept, m:Array(12).fill(0)}; b.lines.push(l); map.set(k, l); }
  return l;
}
// Puts the actual results into the periods that have ended.
function rfSync(b){
  if (!b.fc || b.frozen) return;
  const fy = fiscalYearOf(b.fy), k = rfEnded(fy); if (!k) return;
  for (const l of b.lines) for (let i = 0; i < k; i++) l.m[i] = 0;
  const map = rfLineMap(b);
  for (const [key, m] of rfActual(fy.months.slice(0, k))){ const l = rfLine(b, map, key); for (let i = 0; i < k; i++) l.m[i] = m[i]; }
  b.lines = b.lines.filter(l => l.m.some(v => v));
}
let rfKey = "";
function rfSyncAll(){
  if (!books || !books.budgets) return;
  const list = books.budgets.filter(b => b.fc && !b.frozen); if (!list.length) return;
  const key = `${coId}|${books.savedAt}|${TODAY}|${books.entries.length}`;
  if (key === rfKey) return;
  rfKey = key;
  for (const b of list) rfSync(b);
}
// Fills the periods still to come. o: {how "budget"|"run"|"ly"|"blank", src (budget id), n (periods), pct}. Returns a problem or "".
function rfFill(b, o){
  const fy = fiscalYearOf(b.fy), k = rfEnded(fy);
  if (k >= 12) return `Every period of ${fy.label} has ended, so there’s nothing left to forecast.`;
  const pctText = String(o.pct ?? "").replace(/[%\s]/g, ""), pct = pctText === "" ? 0 : Number(pctText);
  if (!isFinite(pct) || pct <= -100) return `“${o.pct}” isn’t a percentage. Type a number such as 5 or -10, or 0 to keep the amounts as they are.`;
  const f = 1 + pct / 100, put = [];
  if (o.how === "budget"){
    const src = budById(o.src);
    if (!src || src.fc) return "Choose the budget to start from.";
    if (src.fy !== b.fy) return `Choose a budget for ${fy.label}.`;
    for (const l of src.lines) if (l.loc && l.dept) put.push([`${l.a}|${l.loc}|${l.dept}`, i => l.m[i] || 0]);
  } else if (o.how === "run"){
    const n = Math.max(1, Math.min(12, parseInt(o.n, 10) || 3)), months = rfBefore(fy, k, n);
    if (!months.length) return "There are no ended periods with results to work out a run rate from. Start from a budget or from nothing.";
    for (const [key, m] of rfActual(months)){ const avg = m.reduce((t, v) => t + v, 0) / months.length; put.push([key, () => avg]); }
  } else if (o.how === "ly"){
    const prev = fiscalYearOf(addDays(fy.start, -1));
    for (const [key, m] of rfActual(prev.months)) put.push([key, i => m[i] || 0]);
  } else if (o.how !== "blank") return "Choose what to fill the periods still to come from.";
  for (const l of b.lines) for (let i = k; i < 12; i++) l.m[i] = 0;
  const map = rfLineMap(b);
  for (const [key, get] of put){
    if (!acctById(key.split("|")[0])) continue;
    const l = rfLine(b, map, key);
    for (let i = k; i < 12; i++) l.m[i] = Math.round(get(i) * f);
  }
  b.lines = b.lines.filter(l => l.m.some(v => v));
  b.at = TODAY;
  return "";
}
// Spreads a total over n periods in whole cents; leftover cents go to the first ones.
function rfSpread(total, n){
  const sign = total < 0 ? -1 : 1, abs = Math.abs(total), base = Math.floor(abs / n), rest = abs - base * n;
  return Array.from({length:n}, (_, i) => sign * (base + (i < rest ? 1 : 0)));
}
const RF_HOW = [["budget", "A budget for the year"], ["run", "Run rate: the average of recent periods"], ["ly", "The same periods last year"], ["blank", "Nothing: type the amounts in"]];
function rfHowFields(o, fy, attr){
  const buds = sortByName(budgets().filter(b => !b.fc && b.fy === fy.start));
  return `<label><span class="lbl">Fill the periods still to come from${REQ}</span><select ${attr}="how">${RF_HOW.map(([v, t]) => `<option value="${v}" ${o.how === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
    ${o.how === "budget" ? (buds.length ? `<label><span class="lbl">Budget${REQ}</span><select ${attr}="src">${buds.map(b => `<option value="${b.id}" ${o.src === b.id ? "selected" : ""}>${esc(b.name)}</option>`).join("")}</select></label>`
      : `<p class="msg bad" style="margin:0">There’s no budget for ${esc(fy.label)} yet. Make one under Budgets, or choose another way to fill the forecast.</p>`) : ""}
    ${o.how === "run" ? `<label>Average of the last<select ${attr}="n">${[1, 3, 6, 12].map(n => `<option value="${n}" ${String(o.n) === String(n) ? "selected" : ""}>${n} ${n === 1 ? "period" : "periods"}</option>`).join("")}</select></label>` : ""}
    ${o.how !== "blank" ? `<label>Change every amount by, in percent<input ${attr}="pct" value="${esc(o.pct)}" inputmode="decimal" placeholder="0"></label>` : ""}`;
}
// Fills in a budget choice that exists for the year, so the form never points at a missing one.
function rfFixSrc(o, fy){
  if (o.how !== "budget") return;
  const buds = sortByName(budgets().filter(b => !b.fc && b.fy === fy.start));
  if (!buds.some(b => b.id === o.src)) o.src = buds.length ? buds[0].id : "";
}
// The budget a forecast is set against in the list: the first by name for its year.
const rfBudFor = b => sortByName(budgets().filter(x => !x.fc && x.fy === b.fy))[0] || null;
function renderForecasts(){
  const ed = ui.budEdit && budById(ui.budEdit.id);
  if (ed && ed.fc){ rfSyncAll(); return renderBudEditor(ed); }
  ui.budEdit = null;
  rfSyncAll();
  const S = rfSt(), list = rfList().sort((x, y) => y.fy.localeCompare(x.fy) || (x.frozen ? 1 : 0) - (y.frozen ? 1 : 0) || nameCmp(x.name, y.name));
  let form = "";
  if (S.nw){
    const n = S.nw, fy = fiscalYearOf(n.fy); rfFixSrc(n, fy);
    form = `<section class="panel stack"><h2>New forecast</h2>
      <div class="fields hdr">
        <label>Name<input data-rfn="name" value="${esc(n.name)}" placeholder="${esc(fy.label)} forecast"></label>
        <label><span class="lbl">Fiscal year${REQ}</span><select data-rfn="fy">${budYears().map(y => `<option value="${y.start}" ${y.start === n.fy ? "selected" : ""}>${esc(y.label)}</option>`).join("")}</select></label>
        ${rfHowFields(n, fy, "data-rfn")}
      </div>
      <p class="hint" style="margin:0">${rfEnded(fy) ? `${rfEnded(fy)} of ${fy.months.length} periods of ${esc(fy.label)} have ended: they hold the actual results and change by themselves as entries are made.` : `No period of ${esc(fy.label)} has ended yet, so every period is forecast.`} You can change any period still to come afterwards.</p>
      <div class="form-foot"><button class="btn" data-act="rf-cancel">Cancel</button><button class="btn primary" data-act="rf-create">Create forecast</button></div></section>`;
  }
  const up = S.upd && budById(S.upd.id);
  if (up){
    const fy = fiscalYearOf(up.fy); rfFixSrc(S.upd, fy);
    form += `<section class="panel stack"><h2>Update the rest of ${esc(up.name)}</h2>
      <div class="fields hdr">${rfHowFields(S.upd, fy, "data-rfu")}</div>
      <p class="hint" style="margin:0">This replaces every amount in the ${12 - rfEnded(fy)} periods still to come, including ones typed in. The ended periods keep the actual results. Keep a copy first to compare with later.</p>
      <div class="form-foot"><button class="btn" data-act="rf-cancel">Cancel</button><button class="btn primary" data-act="rf-refill">Replace the periods still to come</button></div></section>`;
  }
  const rows = list.map(b => {
    const s = budSummary(b), fy = fiscalYearOf(b.fy), k = rfEnded(fy), bud = rfBudFor(b), bs = bud ? budSummary(bud) : null;
    const status = b.frozen ? stPill(`Copy kept ${fmtDate(b.frozen)}`, "muted") : k >= 12 ? stPill("Year ended", "muted") : stPill(k ? `Actual through ${fy.months[k - 1].label}` : "All forecast", "ok");
    return `<tr><td><button class="linkish" data-act="bud-edit" data-id="${b.id}">${esc(b.name)}</button></td><td>${esc(fy.label)}</td><td>${status}</td>
      <td class="amt">${money(s.rev + s.oinc)}</td><td class="amt">${money(s.cogs + s.opex + s.oexp)}</td><td class="amt">${money(s.ni)}</td>
      <td class="amt" ${bud ? `title="Against ${esc(bud.name)}"` : ""}>${bs ? money(s.ni - bs.ni) : "–"}</td>
      <td class="l" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn" data-act="bud-edit" data-id="${b.id}">${b.frozen ? "Open" : "Edit"}</button>`, [
        ...(b.frozen || k >= 12 ? [] : [rmItem("rf-upd", b.id, "Update the rest")]),
        ...(b.frozen ? [] : [rmItem("rf-copy", b.id, "Keep a copy")]),
        ...(downloads ? [rmItem("bud-xlsx", b.id, "Download (Excel)"), rmItem("bud-csv", b.id, "Download CSV")] : []),
        rmItem("bud-del", b.id, "Delete", "", "danger")])}</td></tr>`; }).join("");
  return `<div class="stack">${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${ui.budMsg ? `<p class="msg ${ui.budMsg.bad ? "bad" : "ok"}" style="margin:0">${esc(ui.budMsg.text)}</p>` : ""}${form}
    <section class="panel stack">
      <p class="hint" style="margin:0">A forecast is your latest view of the year: the actual results for the periods that have ended, and amounts you expect for the rest, by account, location and department. Update the rest as things change, keep a copy to see later how close it came, and compare it with what happens on the Profit &amp; loss (Compare, Budget) or with your budgets on Budget scenarios. vs budget is the forecast’s net income less the budget’s for the year.</p>
      ${list.length ? `<div class="st-wrap"><table class="accts"><thead><tr><th>Name</th><th>Fiscal year</th><th>Status</th><th class="amt">Income</th><th class="amt">Costs</th><th class="amt">Net income</th><th class="amt">vs budget</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : S.nw ? "" : emptyState("No forecasts yet", "Start one from a budget, from recent results or from last year. Periods that have ended fill in with actual results.", `<button class="btn primary" data-act="rf-new">New forecast</button>`)}
    </section></div>`;
}
function rfCreate(){
  const S = rfSt(), n = S.nw, fy = fiscalYearOf(n.fy);
  const name = String(n.name).trim() || `${fy.label} forecast`;
  if (rfList().some(b => b.fy === fy.start && keyOf(b.name) === keyOf(name))){ S.msg = `There’s already a forecast called ${name} for ${fy.label}. Give this one a different name.`; S.bad = true; render(); return; }
  const b = {id:"b" + uid(), name, fy:fy.start, fc:true, at:TODAY, lines:[]};
  rfSync(b);
  const err = rfFill(b, n);
  if (err){ S.msg = err; S.bad = true; render(); return; }
  budgets().push(b); rfKey = "";
  S.nw = null; S.msg = ""; S.bad = false; ui.budMsg = null;
  ui.budEdit = {id:b.id, ...budStartSlice(b)};
  persist(); render();
}
function rfRefill(){
  const S = rfSt(), b = S.upd && budById(S.upd.id); if (!b) { S.upd = null; render(); return; }
  rfSync(b);
  const err = rfFill(b, S.upd);
  if (err){ S.msg = err; S.bad = true; render(); return; }
  S.msg = `Updated the periods still to come in ${b.name}.`; S.bad = false; S.upd = null; persist(); render();
}
function rfCopy(id){
  const S = rfSt(), b = budById(id); if (!b || !b.fc) return;
  rfSync(b);
  let name = `${b.name} as of ${fmtDate(TODAY)}`;
  for (let i = 2; rfList().some(x => x.fy === b.fy && keyOf(x.name) === keyOf(name)); i++) name = `${b.name} as of ${fmtDate(TODAY)} (${i})`;
  budgets().push({id:"b" + uid(), name, fy:b.fy, fc:true, frozen:TODAY, at:b.at || TODAY, lines:b.lines.map(l => ({...l, m:[...l.m]}))});
  S.msg = `Kept a copy as ${name}. It won’t change, so you can compare it with the actual results later.`; S.bad = false; persist(); render();
}
VIEWS["forecasts"] = "Forecasts";
REPORT_DESC["forecasts"] = "Your latest view of the year: actual results for the periods that have ended and expected amounts for the rest, by account, location and department.";
X.view["forecasts"] = renderForecasts;
X.pageActs["forecasts"] = b => rfSt().nw || (ui.budEdit && budById(ui.budEdit.id)) ? "" : b("rf-new", "New forecast", true);
X.forms.push(() => { const S = ui.x && ui.x.rf; return S ? [S.nw && ["forecast", S.nw], S.upd && ["forecast update", S.upd]].filter(Boolean) : []; });
X.act["rf-new"] = () => { const S = rfSt(); S.nw = {name:"", fy:fiscalYearOf(TODAY).start, how:budgets().some(b => !b.fc && b.fy === fiscalYearOf(TODAY).start) ? "budget" : "run", src:"", n:"3", pct:""}; S.upd = null; S.msg = ""; ui.budMsg = null; render(); };
X.act["rf-cancel"] = () => { const S = rfSt(); S.nw = null; S.upd = null; S.msg = ""; render(); };
X.act["rf-create"] = () => rfCreate();
X.act["rf-upd"] = b => { const S = rfSt(), f = budById(b.dataset.id); if (!f) return; S.upd = {id:f.id, how:"run", src:"", n:"3", pct:""}; S.nw = null; S.msg = ""; render(); };
X.act["rf-refill"] = () => rfRefill();
X.act["rf-copy"] = b => rfCopy(b.dataset.id);
X.input.push(t => {
  const S = rfSt();
  if (t.dataset.rfn && S.nw && (t.dataset.rfn === "name" || t.dataset.rfn === "pct")){ S.nw[t.dataset.rfn] = t.value; return true; }
  if (t.dataset.rfu && S.upd && t.dataset.rfu === "pct"){ S.upd.pct = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = rfSt();
  if (t.dataset.rfn && S.nw){ S.nw[t.dataset.rfn] = t.value; if (t.dataset.rfn !== "name" && t.dataset.rfn !== "pct") render(); return true; }
  if (t.dataset.rfu && S.upd){ S.upd[t.dataset.rfu] = t.value; if (t.dataset.rfu !== "pct") render(); return true; }
  return false;
});
