"use strict";
/* ---------- Licensor product approvals (Royalties, view "product-approvals"; names prefixed la) ----------
   Licensors approve each licensed product in stages before it can be made and sold. books.laSet {stages [{id, name}] in order,
   po (stage needed before a purchase order), sell (stage needed before an invoice), mode "warn"|"block"|"off", wait (days a
   submission can wait before Home mentions it), skip [licensor keys that don't need approvals]}. Each submission is a record
   in books.licAppr [{id, no LA-0001, item, lic (the licensor when submitted), stage, sub (date sent), st sub|apd|chg|rej, dec?
   (date decided), ref?, note?, att?}]. Per item and stage the latest submission counts (laState), and approving a later stage
   covers the earlier ones; submissions to an earlier licensor of the item don't count. Checks start once any submission is
   recorded (laActive): invoices and sales receipts get a note through licSaleProblems ("Sell anyway" when mode is block),
   purchase orders a warning through licBuyWarning, and with block ordCheck refuses the order. */
const LA_ST = {sub:["Submitted", "warn"], apd:["Approved", "ok"], chg:["Approved with changes", "ok"], rej:["Rejected", "bad"]};
const LA_DEF_STAGES = [{id:"concept", name:"Concept"}, {id:"pps", name:"Pre-production sample"}, {id:"prod", name:"Production sample"}];
function laSet(){
  const s = books.laSet || (books.laSet = {});
  if (!Array.isArray(s.stages) || !s.stages.length) s.stages = LA_DEF_STAGES.map(x => ({...x}));
  if (s.po === undefined) s.po = "pps"; if (s.sell === undefined) s.sell = "prod";
  if (!s.mode) s.mode = "warn"; if (!(s.wait > 0)) s.wait = 30; if (!Array.isArray(s.skip)) s.skip = [];
  return s;
}
const laRecs = () => books.licAppr || (books.licAppr = []);
const laSt = () => ((ui.x ||= {}).la ||= {tab:"items", lic:"", show:"", q:"", form:null, item:"", msg:"", bad:false});
const laStageIdx = id => laSet().stages.findIndex(s => s.id === id);
const laStageName = id => (laSet().stages.find(s => s.id === id) || {name:"a stage since removed"}).name;
const laActive = () => laSet().mode !== "off" && laRecs().length > 0;
const laNeeds = x => !!(x && x.lic === "lic" && x.licensor && !laSet().skip.includes(keyOf(x.licensor)));
const laOk = st => st === "apd" || st === "chg";
// Each stage's latest submission for an item (to its current licensor) as of a date, and the furthest stage approved by then.
function laState(x, asOf = TODAY){
  const by = {}, lic = keyOf(x.licensor || "");
  for (const r of laRecs()) if (r.item === x.id && keyOf(r.lic || "") === lic && r.sub <= asOf){ const o = by[r.stage]; if (!o || o.sub <= r.sub) by[r.stage] = r; }
  let reached = -1;
  laSet().stages.forEach((s, i) => { const r = by[s.id]; if (r && laOk(r.st) && (r.dec || r.sub) <= asOf) reached = i; });
  return {by, reached};
}
// Is item x approved through a stage on a date? Items that don't need approval, and books not tracking approvals, always are.
function laApproved(x, stage, asOf = TODAY){
  if (!laActive() || !laNeeds(x) || !stage) return true;
  const i = laStageIdx(stage); return i < 0 || laState(x, asOf).reached >= i;
}
// Where an item stands, in words: the furthest approval, or what's waiting or rejected.
function laWhere(x, asOf = TODAY){
  const S = laState(x, asOf), stages = laSet().stages;
  const last = Object.values(S.by).sort((a, b) => a.sub.localeCompare(b.sub) || laStageIdx(a.stage) - laStageIdx(b.stage)).pop();
  if (last && !laOk(last.st)) return `${laStageName(last.stage)} ${last.st === "rej" ? `rejected ${fmtDate(last.dec || last.sub)}` : `submitted ${fmtDate(last.sub)}`}`;
  return S.reached >= 0 ? `${stages[S.reached].name} approved` : "nothing submitted yet";
}
function laMsg(x, stage, date, what){
  if (laApproved(x, stage, date)) return "";
  return `${x.code} (${x.licensor}): not approved by the licensor for ${what} yet. It needs ${laStageName(stage)} approval, and ${laWhere(x, date)}.`;
}
/* ----- Checks on invoices and purchase orders ----- */
const laSaleProblems0 = licSaleProblems;
licSaleProblems = function(x, date, locId, cust){
  const out = laSaleProblems0(x, date, locId, cust), m = x && date ? laMsg(x, laSet().sell, date, "sale") : "";
  if (m) (laSet().mode === "block" ? out.bad : out.info).push(m);
  return out;
};
const laBuyWarning0 = licBuyWarning;
licBuyWarning = function(x, q, onHand, onOrder){
  const m = x ? laMsg(x, laSet().po, TODAY, "ordering") : "", w = laBuyWarning0(x, q, onHand, onOrder);
  return [m, w].filter(Boolean).join(" ");
};
// With mode block, a purchase order can't be saved with an item not approved for ordering.
function laOrdBlock(f){
  if (!f || f.kind !== "po" || laSet().mode !== "block" || !laActive()) return "";
  for (const [i, r] of (f.lines || []).entries()){
    const x = String(r.t || "").trim() ? itemFromText(r.t) : null;
    if (x && !laApproved(x, laSet().po)) return `Line ${i + 1}: ${x.code} isn’t approved by ${x.licensor} for ordering yet (it needs ${laStageName(laSet().po)} approval). Record the approval under Royalties, Product approvals, or set approvals to warn only.`;
  }
  return "";
}
const laOrdCheck0 = ordCheck;
ordCheck = function(f){ const r = laOrdCheck0(f); if (!r || r.err) return r; const m = laOrdBlock(f); return m ? {err:m} : r; };
// The item window: where the item stands with its licensor.
const laItemHtml0 = lotItemHtml;
lotItemHtml = function(x){
  const base = laItemHtml0(x); if (!laNeeds(x) || !laRecs().some(r => r.item === x.id)) return base;
  const S = laState(x), cells = laSet().stages.map(s => { const r = S.by[s.id]; return `<li>${esc(s.name)}: ${r ? `${stPill(LA_ST[r.st][0], LA_ST[r.st][1])} <span class="hint">${esc(fmtDate(r.dec || r.sub))}</span>` : `<span class="hint">Not submitted</span>`}</li>`; }).join("");
  return base + `<h3>Licensor approval</h3><ul class="la-item">${cells}</ul>`;
};
/* ----- Submissions ----- */
function laNextNo(){ let n = 0; for (const r of laRecs()){ const m = /^LA-(\d+)$/.exec(r.no || ""); if (m) n = Math.max(n, +m[1]); } return `LA-${String(n + 1).padStart(4, "0")}`; }
const laItems = () => items().filter(x => x.lic === "lic" && x.licensor).sort((a, b) => nameCmp(a.code, b.code));
function laFormProblem(f){
  const x = itemById(f.item);
  if (!x) return "Choose the item.";
  if (!laNeeds(x)) return x.lic === "lic" && x.licensor ? `${x.licensor} is set as not needing approvals. Change that under Settings on this page first.` : "Only licensed items with a licensor need approval.";
  if (laStageIdx(f.stage) < 0) return "Choose the stage.";
  if (!f.sub) return "Pick the date it was sent to the licensor.";
  if (!LA_ST[f.st]) return "Choose the status.";
  if (f.st !== "sub" && !f.dec) return "Pick the date the licensor decided.";
  if (f.st !== "sub" && f.dec < f.sub) return "The decision can’t be before the date it was sent.";
  if (f.st === "rej" && !String(f.note || "").trim()) return "Say why it was rejected, so the next submission can fix it.";
  return "";
}
// The stage to submit next for an item: a rejected or waiting one, else the one after the furthest approved.
function laNextStage(item){
  const x = itemById(item), stages = laSet().stages; if (!x) return stages[0].id;
  const st = laState(x), open = stages.find(s => st.by[s.id] && !laOk(st.by[s.id].st));
  return open ? open.id : stages[Math.min(st.reached + 1, stages.length - 1)].id;
}
function laOpen(item, id){
  const S = laSt(), r = id ? laRecs().find(x => x.id === id) : null;
  if (r) S.form = {id:r.id, item:r.item, stage:r.stage, sub:r.sub, st:r.st, dec:r.dec || "", ref:r.ref || "", note:r.note || "", att:[...(r.att || [])]};
  else {
    S.form = {item:item || "", stage:laNextStage(item), sub:TODAY, st:"sub", dec:"", ref:"", note:"", att:[]};
  }
  S.msg = ""; render(); foFocus("#la-form");
}
function laSave(){
  const S = laSt(), f = S.form; if (!f || laFormProblem(f)) return;
  const x = itemById(f.item), rec = {item:f.item, lic:x.licensor, stage:f.stage, sub:f.sub, st:f.st};
  if (f.st !== "sub") rec.dec = f.dec;
  for (const k of ["ref", "note"]) if (String(f[k] || "").trim()) rec[k] = String(f[k]).trim();
  if (f.att && f.att.length) rec.att = f.att;
  const old = f.id ? laRecs().find(r => r.id === f.id) : null;
  if (old){ for (const k of ["dec", "ref", "note", "att"]) delete old[k]; Object.assign(old, rec); }
  else laRecs().push({id:uid(), no:laNextNo(), ...rec});
  laRecs().sort((a, b) => a.sub.localeCompare(b.sub));
  S.msg = `Saved ${x.code}: ${laStageName(f.stage)} ${LA_ST[f.st][0].toLowerCase()}.`; S.bad = false; S.form = null; S.item = f.item;
  persist(); render();
}
// Onboarding: items already being sold were approved before tracking started.
function laMarkApproved(list){
  const last = laSet().stages[laSet().stages.length - 1].id; let n = 0;
  for (const x of list){ if (!laNeeds(x) || laRecs().some(r => r.item === x.id && keyOf(r.lic || "") === keyOf(x.licensor))) continue;
    laRecs().push({id:uid(), no:laNextNo(), item:x.id, lic:x.licensor, stage:last, sub:TODAY, st:"apd", dec:TODAY, note:"Approved before approvals were tracked here"}); n++; }
  laRecs().sort((a, b) => a.sub.localeCompare(b.sub));
  return n;
}
// Files on a submission: attachments with owner "la" (the open form, or a saved submission by id).
const laAttList0 = attOwnerList;
attOwnerList = function(owner, id){
  if (owner !== "la") return laAttList0(owner, id);
  if (!id){ const f = ui.x && ui.x.la && ui.x.la.form; return f ? (f.att || (f.att = [])) : null; }
  const r = laRecs().find(x => x.id === id); return r ? (r.att || (r.att = [])) : null;
};
const laAttachTo0 = attachTo;
attachTo = async function(owner, id, files){ await laAttachTo0(owner, id, files); if (owner === "la" && id) persist(); };
const laAttRemove0 = attRemove;
attRemove = function(owner, id, aid){ laAttRemove0(owner, id, aid); if (owner === "la" && id) persist(); };
/* ----- Page ----- */
// Rows for the Items tab: every licensed item with where it stands.
function laRows(){
  const s = laSet(), S = laSt(), through = (st, id) => { const i = laStageIdx(id); return i < 0 || st.reached >= i; };
  return laItems().filter(x => !S.lic || keyOf(x.licensor) === S.lic).map(x => {
    const st = laState(x), need = laNeeds(x), vals = Object.values(st.by);
    return {x, st, need, po:!need || through(st, s.po), sell:!need || through(st, s.sell), wait:vals.some(r => r.st === "sub"), rej:vals.some(r => r.st === "rej")};
  }).filter(r => !S.show || (S.show === "nosell" ? r.need && !r.sell : S.show === "wait" ? r.wait : S.show === "rej" ? r.rej : true));
}
// Submissions waiting on a licensor longer than the setting.
const laLate = () => laRecs().filter(r => r.st === "sub" && daysBetween(r.sub, TODAY) > laSet().wait && (() => { const x = itemById(r.item); return x && laNeeds(x) && laState(x).by[r.stage] === r; })());
function laFormHtml(f){
  const why = laFormProblem(f), list = laItems();
  if (f.item && !list.some(x => x.id === f.item) && itemById(f.item)) list.unshift(itemById(f.item));
  return `<section class="panel stack" id="la-form"><h2>${f.id ? "Change the submission" : "Record a submission"}</h2>
    <div class="fields hdr" style="margin:0">
      <label><span class="lbl">Item${REQ}</span><select data-la="item"><option value="">Choose a licensed item</option>${list.map(x => `<option value="${x.id}" ${x.id === f.item ? "selected" : ""}>${esc(x.code)}: ${esc(x.name)} (${esc(x.licensor)})</option>`).join("")}</select></label>
      <label><span class="lbl">Stage${REQ}</span><select data-la="stage">${laSet().stages.map(s => `<option value="${s.id}" ${s.id === f.stage ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
      <label><span class="lbl">Sent to the licensor${REQ}</span>${dateBox(`data-la="sub"`, f.sub)}</label>
      <label><span class="lbl">Status${REQ}</span><select data-la="st">${Object.entries(LA_ST).map(([k, v]) => `<option value="${k}" ${k === f.st ? "selected" : ""}>${v[0]}</option>`).join("")}</select></label>
      ${f.st !== "sub" ? `<label><span class="lbl">Decided${REQ}</span>${dateBox(`data-la="dec"`, f.dec)}</label>` : ""}
      <label>Licensor’s reference<input data-la="ref" value="${esc(f.ref)}" placeholder="Their submission number" autocomplete="off"></label>
      <label class="wide"><span class="lbl">Comments${f.st === "rej" ? REQ : ""}</span><textarea data-la="note" rows="2" placeholder="What the licensor asked for, or what was sent">${esc(f.note)}</textarea></label></div>
    ${attBlock(f.att, "la", "", "Files")}
    <div class="form-foot" style="margin:0"><span class="msg ${why ? "bad" : ""}" id="la-fmsg">${esc(why)}</span>
      <button class="btn" data-act="la-cancel">Cancel</button><button class="btn primary" data-act="la-save" id="la-fsave" ${why ? "disabled" : ""}>Save</button></div></section>`;
}
const laPill = r => r ? `${stPill(LA_ST[r.st][0], LA_ST[r.st][1])}<div class="hint">${esc(fmtDate(r.dec || r.sub))}</div>` : `<span class="hint">–</span>`;
function laItemDetail(x){
  const recs = laRecs().filter(r => r.item === x.id).slice().reverse();
  return `<section class="panel stack" id="la-detail"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><h2>${esc(x.code)}: ${esc(x.name)}</h2><button class="btn" data-act="la-item" data-id="">Close</button></div>
    <p class="hint" style="margin:0">${esc(x.licensor)}. ${esc(laWhere(x).replace(/^./, c => c.toUpperCase()))}.</p>
    ${recs.length ? `<div class="st-wrap"><table class="aging"><thead><tr><th class="l">Submission</th><th class="l">Stage</th><th class="l">Sent</th><th class="l">Status</th><th class="l">Decided</th><th class="l">Reference</th><th class="l">Comments</th><th class="l">Files</th><th></th></tr></thead><tbody>
      ${recs.map(r => `<tr><td class="l">${esc(r.no)}${keyOf(r.lic || "") !== keyOf(x.licensor) ? ` ${stPill(`To ${r.lic}`, "muted")}` : ""}</td><td class="l">${esc(laStageName(r.stage))}</td><td class="l">${esc(fmtDate(r.sub))}</td><td class="l">${stPill(LA_ST[r.st][0], LA_ST[r.st][1])}</td><td class="l">${r.dec ? esc(fmtDate(r.dec)) : ""}</td>
        <td class="l">${esc(r.ref || "")}</td><td class="l" style="white-space:normal;max-width:28em">${esc(r.note || "")}</td><td class="l">${attBlock(r.att, "la", r.id, "")}</td>
        <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="la-edit" data-id="${r.id}">Edit</button>`, [rmItem("la-del", r.id, "Delete", "", "danger")], `More actions for ${esc(r.no)}`)}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="hint" style="margin:0">Nothing submitted for this item yet.</p>`}
    <div class="form-foot" style="margin:0"><span></span><button class="btn primary" data-act="la-new" data-id="${x.id}">Record a submission</button></div></section>`;
}
function laItemsTab(){
  const S = laSt(), s = laSet(), rows = laRows(), all = laItems();
  if (!all.length) return emptyState("No licensed items", "Items marked Licensed, with a licensor, show here so you can track the licensor’s approval of each one.", `<button class="btn" data-act="go" data-view="inventory">Go to Items</button>`);
  const lics = [...new Set(all.map(x => x.licensor))].sort(nameCmp), fresh = rows.filter(r => r.need && !laRecs().some(q => q.item === r.x.id && keyOf(q.lic || "") === keyOf(r.x.licensor)));
  return `${S.item && itemById(S.item) ? laItemDetail(itemById(S.item)) : ""}
    <section class="panel stack">
      <div class="fields hdr" style="margin:0">
        <label>Licensor<select data-la-f="lic"><option value="">All licensors</option>${lics.map(n => `<option value="${esc(keyOf(n))}" ${keyOf(n) === S.lic ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>
        <label>Show<select data-la-f="show">${[["", "All licensed items"], ["nosell", "Not approved for sale"], ["wait", "Waiting on the licensor"], ["rej", "Rejected"]].map(([k, n]) => `<option value="${k}" ${k === S.show ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label>Search<input data-la-f="q" value="${esc(S.q)}" placeholder="SKU or name" autocomplete="off"></label></div>
      ${!laActive() && s.mode !== "off" ? `<p class="hint" style="margin:0">Invoices and purchase orders start checking approvals once the first submission is recorded. Items already on sale can be marked approved in one go below.</p>` : ""}
      ${s.mode === "off" ? `<p class="hint" style="margin:0">Checking is off: approvals are recorded but invoices and purchase orders don’t look at them. Turn it on under Settings.</p>` : ""}
      ${rows.length ? `<div class="st-wrap"><table class="aging la-grid"><thead><tr><th class="l">SKU</th><th class="l">Item</th><th class="l">Licensor</th>${s.stages.map(g => `<th class="l">${esc(g.name)}</th>`).join("")}<th class="l">Can order</th><th class="l">Can sell</th><th></th></tr></thead><tbody>
        ${rows.map(r => `<tr data-la-row="${esc(keyOf(`${r.x.code} ${r.x.name}`))}"${S.q && !keyOf(`${r.x.code} ${r.x.name}`).includes(keyOf(S.q)) ? " hidden" : ""}><td class="l"><button class="acct" data-act="item-open" data-id="${r.x.id}">${esc(r.x.code)}</button></td><td class="l">${esc(r.x.name)}</td><td class="l">${esc(r.x.licensor)}</td>
          ${r.need ? s.stages.map(g => `<td class="l">${laPill(r.st.by[g.id])}</td>`).join("") : `<td class="l" colspan="${s.stages.length}"><span class="hint">This licensor doesn’t need approvals</span></td>`}
          <td class="l">${r.po ? stPill("Yes", "ok") : stPill("No", "bad")}</td><td class="l">${r.sell ? stPill("Yes", "ok") : stPill("No", "bad")}</td>
          <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="la-item" data-id="${r.x.id}">History</button>`, r.need ? [rmItem("la-new", r.x.id, "Record a submission")] : [], `More actions for ${esc(r.x.code)}`)}</td></tr>`).join("")}</tbody></table></div>`
        : `<p class="hint" style="margin:0">No items match.</p>`}
      ${fresh.length ? `<div class="form-foot" style="margin:0"><span class="hint">${plural(fresh.length, "item shown has", "items shown have")} nothing recorded. If they’re already approved and on sale, mark them approved through ${esc(s.stages[s.stages.length - 1].name)} today.</span><button class="btn" data-act="la-mark">Mark ${plural(fresh.length, "item", "items")} approved</button></div>` : ""}
    </section>`;
}
function laSubsTab(){
  const recs = laRecs().slice().reverse(), late = new Set(laLate().map(r => r.id));
  if (!recs.length) return emptyState("No submissions yet", "Record each concept, sample or production piece you send a licensor, then its approval or rejection.", `<button class="btn primary" data-act="la-new">Record a submission</button>`);
  return `<section class="panel stack"><div class="st-wrap"><table class="aging"><thead><tr><th class="l">Submission</th><th class="l">SKU</th><th class="l">Licensor</th><th class="l">Stage</th><th class="l">Sent</th><th class="l">Status</th><th class="l">Decided</th><th class="amt">Days</th><th class="l">Reference</th><th></th></tr></thead><tbody>
    ${recs.map(r => { const x = itemById(r.item), days = daysBetween(r.sub, r.dec || TODAY);
      return `<tr><td class="l">${esc(r.no)}</td><td class="l">${x ? `<button class="acct" data-act="item-open" data-id="${x.id}">${esc(x.code)}</button>` : "<span class=\"hint\">Item since removed</span>"}</td><td class="l">${esc(r.lic || "")}</td><td class="l">${esc(laStageName(r.stage))}</td><td class="l">${esc(fmtDate(r.sub))}</td>
        <td class="l">${stPill(LA_ST[r.st][0], LA_ST[r.st][1])}${late.has(r.id) ? ` ${stPill("Waiting long", "bad")}` : ""}</td><td class="l">${r.dec ? esc(fmtDate(r.dec)) : ""}</td><td class="amt">${days}</td><td class="l">${esc(r.ref || "")}</td>
        <td class="amt">${rowMenu(`<button class="btn mini-btn" data-act="la-edit" data-id="${r.id}">Edit</button>`, [rmItem("la-del", r.id, "Delete", "", "danger")], `More actions for ${esc(r.no)}`)}</td></tr>`; }).join("")}</tbody></table></div>
    <p class="hint" style="margin:0">Days counts from sending to the decision, or to today while it waits.</p></section>`;
}
function laSetTab(){
  const s = laSet(), used = new Set(laRecs().map(r => r.stage)), stOpt = sel => `<option value="" ${!sel ? "selected" : ""}>No approval needed</option>${s.stages.map(g => `<option value="${g.id}" ${g.id === sel ? "selected" : ""}>${esc(g.name)}</option>`).join("")}`;
  return `<section class="panel stack"><h2>Checks</h2>
      <div class="fields hdr" style="margin:0">
        <label>When an item isn’t approved<select data-la-s="mode">${[["warn", "Warn on invoices and purchase orders"], ["block", "Stop invoices and purchase orders"], ["off", "Don’t check"]].map(([k, n]) => `<option value="${k}" ${k === s.mode ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <label>Before a purchase order<select data-la-s="po">${stOpt(s.po)}</select></label>
        <label>Before an invoice or sales receipt<select data-la-s="sell">${stOpt(s.sell)}</select></label>
        <label>Mention on Home after (days)<input data-la-s="wait" inputmode="numeric" value="${s.wait}"></label></div>
      <p class="hint" style="margin:0">Stopping an invoice still lets you tick Sell anyway, for example when the licensor agreed in writing. A stopped purchase order can’t be saved until the approval is recorded.</p></section>
    <section class="panel stack"><h2>Stages</h2>
      <p class="hint" style="margin:0">In the order the licensor approves them. Approving a later stage covers the earlier ones.</p>
      <div class="st-wrap"><table class="aging"><thead><tr><th class="l">Stage</th><th></th></tr></thead><tbody>
        ${s.stages.map((g, i) => `<tr><td class="l"><input data-la-stage="${g.id}" value="${esc(g.name)}" aria-label="Stage name" style="min-width:18em"></td>
          <td class="amt"><button class="btn mini-btn" data-act="la-stage-up" data-id="${g.id}" ${i ? "" : "disabled"} aria-label="Move ${esc(g.name)} up">↑</button> <button class="btn mini-btn danger" data-act="la-stage-del" data-id="${g.id}" ${used.has(g.id) || s.stages.length < 2 ? `disabled title="${used.has(g.id) ? "Submissions use this stage" : "Keep at least one stage"}"` : ""}>Delete</button></td></tr>`).join("")}</tbody></table></div>
      <div class="form-foot" style="margin:0"><span></span><button class="btn" data-act="la-stage-add">Add a stage</button></div></section>
    <section class="panel stack"><h2>Licensors that don’t need approvals</h2>
      ${licensors().length ? `<div class="fields" style="margin:0">${licensors().map(L => `<label class="check"><input type="checkbox" data-la-skip="${esc(keyOf(L.name))}" ${s.skip.includes(keyOf(L.name)) ? "checked" : ""}> ${esc(L.name)}</label>`).join("")}</div>` : `<p class="hint" style="margin:0">No licensors yet.</p>`}</section>`;
}
function renderProductApprovals(){
  const S = laSt(), tabs = [["items", "Items"], ["subs", "Submissions"], ["set", "Settings"]];
  const head = `<div class="seg sub-tabs" role="group" aria-label="Product approvals">${tabs.map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="la-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>`;
  return `<div class="stack">${head}${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}${S.form ? laFormHtml(S.form) : ""}
    ${S.tab === "subs" ? laSubsTab() : S.tab === "set" ? laSetTab() : laItemsTab()}</div>`;
}
VIEWS["product-approvals"] = "Product approvals";
REPORT_DESC["product-approvals"] = "Each licensed product’s approval by its licensor, stage by stage, checked before ordering and selling.";
X.view["product-approvals"] = renderProductApprovals;
X.pageActs["product-approvals"] = b => laSt().form ? "" : b("la-new", "Record a submission", true);
X.forms.push(() => { const f = ui.x && ui.x.la && ui.x.la.form; return f ? [["product approval", f]] : []; });
X.attention.push(att => {
  if (!laActive()) return;
  const late = laLate(); if (late.length) att.push(["go:product-approvals", `${plural(late.length, "product approval has", "product approvals have")} waited on licensors over ${laSet().wait} days`, null]);
  const ids = new Set(); for (const o of orders()) if (o.kind === "so" && ordStatus(o) === "open") for (const l of o.lines) if (l.item) ids.add(l.item);
  const n = [...ids].filter(id => { const x = itemById(id); return x && !laApproved(x, laSet().sell); }).length;
  if (n) att.push(["go:product-approvals", `${plural(n, "item on open sales orders isn’t", "items on open sales orders aren’t")} approved for sale by the licensor`, null]);
});
X.act["la-tab"] = b => { const S = laSt(); S.tab = b.dataset.v; S.msg = ""; render(); };
X.act["la-new"] = b => laOpen(b.dataset.id || "");
X.act["la-edit"] = b => laOpen("", b.dataset.id);
X.act["la-cancel"] = () => { const S = laSt(), f = S.form; if (f && !f.id) dropAtts(f.att); S.form = null; render(); };
X.act["la-save"] = () => laSave();
X.act["la-del"] = b => { if (!armed(b)) return; const r = laRecs().find(x => x.id === b.dataset.id); if (!r) return; if (assets) for (const a of r.att || []) assets.delete(a.id).catch(() => {});
  books.licAppr = laRecs().filter(x => x.id !== r.id); const S = laSt(); S.msg = `Deleted ${r.no}.`; S.bad = false; persist(); render(); };
X.act["la-item"] = b => { laSt().item = b.dataset.id || ""; render(); if (b.dataset.id) foFocus("#la-detail"); };
X.act["la-mark"] = b => { if (!armed(b)) return; const S = laSt(), list = laRows().filter(r => r.need).map(r => r.x), n = laMarkApproved(list); S.msg = n ? `Marked ${plural(n, "item", "items")} approved.` : "Nothing to mark."; S.bad = false; persist(); render(); };
X.act["la-stage-add"] = () => { const s = laSet(); s.stages.push({id:"st" + uid(), name:`Stage ${s.stages.length + 1}`}); persist(); render(); };
X.act["la-stage-del"] = b => { if (!armed(b)) return; const s = laSet(), id = b.dataset.id; if (laRecs().some(r => r.stage === id) || s.stages.length < 2) return;
  s.stages = s.stages.filter(g => g.id !== id); if (s.po === id) s.po = ""; if (s.sell === id) s.sell = ""; persist(); render(); };
X.act["la-stage-up"] = b => { const s = laSet(), i = laStageIdx(b.dataset.id); if (i > 0){ [s.stages[i - 1], s.stages[i]] = [s.stages[i], s.stages[i - 1]]; persist(); render(); } };
function laRefresh(){ const f = laSt().form; if (!f) return; const why = laFormProblem(f), m = $("#la-fmsg"), b = $("#la-fsave"); if (m){ m.textContent = why; m.className = "msg " + (why ? "bad" : ""); } if (b) b.disabled = !!why; }
X.input.push(t => {
  const S = ui.x && ui.x.la; if (!S) return false;
  if (t.dataset.la && S.form){ S.form[t.dataset.la] = t.value; laRefresh(); return true; }
  if (t.dataset.laF === "q"){ S.q = t.value; const q = keyOf(t.value); for (const tr of document.querySelectorAll("tr[data-la-row]")) tr.hidden = !!q && !tr.dataset.laRow.includes(q); return true; }
  if (t.dataset.laStage){ const g = laSet().stages.find(x => x.id === t.dataset.laStage); if (g && t.value.trim()){ g.name = t.value.trim(); } return true; }
  return false;
});
X.change.push(t => {
  const S = ui.x && ui.x.la; if (!S) return false;
  if (t.dataset.la && S.form){ const k = t.dataset.la; S.form[k] = t.value;
    if (k === "item" && !S.form.id) S.form.stage = laNextStage(t.value);
    if (k === "st" || t.tagName === "SELECT") render(); else laRefresh();
    return true; }
  if (t.dataset.laF === "q") return true;
  if (t.dataset.laF){ S[t.dataset.laF] = t.value; render(); return true; }
  if (t.dataset.laS){ const s = laSet(), k = t.dataset.laS; if (k === "wait"){ const n = parseInt(t.value, 10); if (n > 0) s.wait = n; } else s[k] = t.value; persist(); if (t.tagName === "SELECT") render(); return true; }
  if (t.dataset.laStage){ persist(); return true; }
  if (t.dataset.laSkip !== undefined && t.type === "checkbox"){ const s = laSet(), k = t.dataset.laSkip; s.skip = s.skip.filter(x => x !== k); if (t.checked) s.skip.push(k); persist(); render(); return true; }
  return false;
});
