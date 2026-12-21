"use strict";
/* ---------- CRM: leads, opportunities and activities (Create, Sales pipeline) ----------
   books.leads [{id, name, contact, email, phone, source, status "new"|"contacted"|"qualified"|"lost"|"converted", notes, created,
   pid? (the customer it became)}]; books.opps [{id, no OPP-0001, name, pid? (customer) or lead? (lead id), amt (cents), stage
   (CRM_STAGES), prob (%), close (expected date), created, closed? (date won or lost), why? (reason lost)}];
   books.acts [{id, kind "call"|"email"|"meeting"|"task"|"note", subject, date, due?, done? (date), lead?, pid?, opp?, notes}].
   A lead becomes a customer through the New customer form (filled in from the lead; the lead links to the customer once it's
   saved under the same name). An opportunity's weighted value is amount × probability; the pipeline shows open ones by stage,
   and Make quote starts a quote for its customer that stays linked (o.opp). Follow-ups due today or earlier show on Home. */
const CRM_STAGES = [["qualify", "Qualifying", 10], ["proposal", "Proposal", 40], ["negotiate", "Negotiating", 70], ["won", "Won", 100], ["lost", "Lost", 0]];
const CRM_OPEN = ["qualify", "proposal", "negotiate"];
const LEAD_ST = {new:["New", "muted"], contacted:["Contacted", "warn"], qualified:["Qualified", "ok"], lost:["Lost", "muted"], converted:["Customer", "ok"]};
const ACT_KINDS = {call:"Call", email:"Email", meeting:"Meeting", task:"Task", note:"Note"};
const leads = () => books.leads || (books.leads = []), opps = () => books.opps || (books.opps = []), acts = () => books.acts || (books.acts = []);
const crmState = () => (ui.x ||= {}).crm || (ui.x.crm = {tab:"pipe", lead:null, opp:null, act:null, msg:"", bad:false, q:"", show:"open"});
const stageOf = k => CRM_STAGES.find(s => s[0] === k) || CRM_STAGES[0];
const oppWho = o => o.pid && partyById(o.pid) ? partyById(o.pid).name : o.lead && leads().find(l => l.id === o.lead) ? leads().find(l => l.id === o.lead).name : "";
const oppW = o => Math.round(o.amt * (o.prob ?? stageOf(o.stage)[2]) / 100);
function oppNextNo(){ const n = opps().reduce((m, o) => { const x = /^OPP-(\d+)$/.exec(o.no || ""); return x ? Math.max(m, +x[1]) : m; }, 0); return "OPP-" + String(n + 1).padStart(4, "0"); }
const actsDue = () => acts().filter(a => !a.done && a.due && a.due <= TODAY);
const actWho = a => a.opp && opps().find(o => o.id === a.opp) ? `${opps().find(o => o.id === a.opp).no} ${opps().find(o => o.id === a.opp).name}` : a.pid && partyById(a.pid) ? partyById(a.pid).name : a.lead && leads().find(l => l.id === a.lead) ? leads().find(l => l.id === a.lead).name : "";
// Leads waiting to become customers link up once a customer of the same name exists.
function crmLink(){
  let n = 0;
  for (const l of leads()) if (l.conv && !l.pid){ const p = partiesOf("customer").find(c => nameCmp(c.name, l.name) === 0); if (p){ l.pid = p.id; l.status = "converted"; delete l.conv; n++;
    for (const o of opps()) if (o.lead === l.id && !o.pid) o.pid = p.id; for (const a of acts()) if (a.lead === l.id && !a.pid) a.pid = p.id; } }
  return n;
}
X.persist.push(() => { if (books && books.leads) crmLink(); });
X.attention.push(att => { const d = actsDue(); if (d.length) att.push(["go:crm", `${plural(d.length, "follow-up is", "follow-ups are")} due`, null]); });
function crmPipeline(){
  const open = opps().filter(o => CRM_OPEN.includes(o.stage)), S = crmState();
  const cols = CRM_OPEN.map(k => { const list = open.filter(o => o.stage === k).sort((a, b) => (a.close || "9").localeCompare(b.close || "9")); return {k, label:stageOf(k)[1], list, tot:list.reduce((t, o) => t + o.amt, 0), w:list.reduce((t, o) => t + oppW(o), 0)}; });
  const closed = opps().filter(o => o.closed && o.closed >= addDays(TODAY, -365)), won = closed.filter(o => o.stage === "won"), lost = closed.filter(o => o.stage === "lost");
  const per = [0, 1, 2].map(k => k ? monthMove(monthAt(TODAY), k) : monthAt(TODAY).m);
  const fc = per.map(p => ({p, w:open.filter(o => o.close && o.close >= (p === per[0] ? "0000" : p.start) && o.close <= p.end).reduce((t, o) => t + oppW(o), 0)}));
  const card = o => { const late = o.close && o.close < TODAY, q = orders().find(x => x.opp === o.id);
    return `<div class="crm-card"><div class="row" style="justify-content:space-between;gap:6px"><button class="acct" data-act="crm-opp-edit" data-id="${o.id}"><strong>${esc(o.name)}</strong></button><span class="hint">${esc(o.no)}</span></div>
      <div class="hint">${esc(oppWho(o) || "No customer yet")}</div>
      <div class="row" style="justify-content:space-between"><b>${cur(o.amt)}</b><span class="hint">${o.prob ?? stageOf(o.stage)[2]}%</span></div>
      <div class="${late ? "late" : "hint"}">${o.close ? `Close ${fmtDate(o.close, true)}` : "No close date"}</div>
      ${q ? `<div class="hint">Quote ${esc(q.no)}</div>` : ""}
      <div class="row" style="gap:6px;margin-top:6px"><select data-crm-stage="${o.id}" aria-label="Stage of ${esc(o.name)}">${CRM_STAGES.map(s => `<option value="${s[0]}" ${s[0] === o.stage ? "selected" : ""}>${s[1]}</option>`).join("")}</select>${rowMenu("", [rmItem("crm-act-new", o.id, "Log activity", 'data-on="opp"'), o.pid ? rmItem("crm-quote", o.id, q ? "Open the quote" : "Make quote") : "", rmItem("crm-opp-del", o.id, "Delete", "", "danger")].filter(Boolean))}</div></div>`; };
  return `<div class="cards crm-kpis">
      <div class="panel"><span class="hint">Open pipeline</span><b>${cur(open.reduce((t, o) => t + o.amt, 0))}</b><span class="hint">${plural(open.length, "opportunity", "opportunities")}</span></div>
      <div class="panel"><span class="hint">Weighted</span><b>${cur(open.reduce((t, o) => t + oppW(o), 0))}</b><span class="hint">Amount × probability</span></div>
      <div class="panel"><span class="hint">Won, last 12 months</span><b>${cur(won.reduce((t, o) => t + o.amt, 0))}</b><span class="hint">${won.length + lost.length ? `Win rate ${Math.round(won.length * 100 / (won.length + lost.length))}%` : "Nothing closed yet"}</span></div>
      <div class="panel"><span class="hint">Expected to close</span>${fc.map(x => `<div class="row" style="justify-content:space-between"><span class="hint">${x.p === per[0] ? "This period" : fmtDate(x.p.end, true)}</span><b style="font-size:1rem">${cur(x.w)}</b></div>`).join("")}</div>
    </div>
    <div class="crm-board">${cols.map(c => `<section class="crm-col"><h3>${esc(c.label)} <span class="hint">${c.list.length}</span></h3><div class="hint" style="margin-bottom:8px">${cur(c.tot)} · weighted ${cur(c.w)}</div>${c.list.map(card).join("") || `<p class="hint">None</p>`}</section>`).join("")}</div>`;
}
function crmLeads(){
  const S = crmState(), q = String(S.q || "").toLowerCase(), list = leads().filter(l => (S.show === "all" || !["lost", "converted"].includes(l.status)) && (!q || `${l.name} ${l.contact} ${l.email} ${l.source}`.toLowerCase().includes(q))).sort((a, b) => b.created.localeCompare(a.created));
  return `<section class="panel stack"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Leads</h2><div class="row"><input data-crm="q" value="${esc(S.q || "")}" placeholder="Search leads" aria-label="Search leads" style="max-width:14em"><div class="seg-ctl">${[["open", "Open"], ["all", "All"]].map(([k, l]) => `<button class="btn ${S.show === k ? "on" : ""}" data-act="crm-show" data-v="${k}" aria-pressed="${S.show === k}">${l}</button>`).join("")}</div></div></div>
    ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Name</th><th class="l">Contact</th><th class="l">Source</th><th>Added</th><th>Status</th><th class="l">Last activity</th><th></th></tr></thead><tbody>${list.map(l => { const [st, tone] = LEAD_ST[l.status] || LEAD_ST.new, la = acts().filter(a => a.lead === l.id || (l.pid && a.pid === l.pid)).sort((a, b) => b.date.localeCompare(a.date))[0];
      return `<tr><td class="l"><button class="acct" data-act="crm-lead-edit" data-id="${l.id}">${esc(l.name)}</button></td><td class="l">${esc(l.contact || "")}${l.email ? `<div class="hint">${esc(l.email)}</div>` : ""}${l.phone ? `<div class="hint">${esc(l.phone)}</div>` : ""}</td><td class="l">${esc(l.source || "")}</td><td>${fmtDate(l.created, true)}</td><td>${stPill(st, tone)}</td><td class="l">${la ? `${esc(ACT_KINDS[la.kind])}: ${esc(la.subject)} <span class="hint">${fmtDate(la.date, true)}</span>` : "–"}</td>
        <td class="amt" style="white-space:nowrap">${rowMenu(l.status === "converted" ? "" : `<button class="btn mini-btn" data-act="crm-opp-new" data-lead="${l.id}">Add opportunity</button>`, [rmItem("crm-act-new", l.id, "Log activity", 'data-on="lead"'), l.status !== "converted" ? rmItem("crm-convert", l.id, "Make a customer") : "", l.status !== "lost" && l.status !== "converted" ? rmItem("crm-lead-lost", l.id, "Mark lost") : "", rmItem("crm-lead-del", l.id, "Delete", "", "danger")].filter(Boolean))}</td></tr>`; }).join("")}</tbody></table></div>`
      : emptyState("No leads", "People or companies who might buy from you: add them, log calls and emails, and turn them into opportunities and customers.", `<button class="btn primary" data-act="crm-lead-new">New lead</button>`)}
  </section>`;
}
function crmActs(){
  const due = acts().filter(a => !a.done && a.due).sort((a, b) => a.due.localeCompare(b.due)), done = acts().filter(a => a.done || !a.due).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
  const row = a => `<tr><td>${a.due && !a.done ? `<input type="checkbox" data-crm-done="${a.id}" aria-label="Mark ${esc(a.subject)} done">` : ""}</td><td class="l">${esc(ACT_KINDS[a.kind] || "")}</td><td class="l">${esc(a.subject)}${a.notes ? `<div class="hint">${esc(a.notes)}</div>` : ""}</td><td class="l">${esc(actWho(a))}</td><td class="${a.due && !a.done && a.due < TODAY ? "late" : ""}">${a.due && !a.done ? `Due ${fmtDate(a.due, true)}` : fmtDate(a.done || a.date, true)}</td><td class="amt"><button class="x" data-act="crm-act-del" data-id="${a.id}" aria-label="Delete ${esc(a.subject)}">×</button></td></tr>`;
  const head = `<thead><tr><th></th><th class="l">Kind</th><th class="l">Subject</th><th class="l">With</th><th>Date</th><th></th></tr></thead>`;
  return `<section class="panel stack"><h2>Follow-ups</h2>${due.length ? `<div class="st-wrap"><table class="ledger">${head}<tbody>${due.map(row).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">Nothing to follow up.</p>`}</section>
    <section class="panel stack"><h2>Activity</h2>${done.length ? `<div class="st-wrap"><table class="ledger">${head}<tbody>${done.map(row).join("")}</tbody></table></div>` : `<p class="hint" style="margin:0">Calls, emails, meetings and notes you log show here.</p>`}</section>`;
}
function crmForms(){
  const S = crmState(), L = S.lead, O = S.opp, A = S.act;
  const fld = (grp, k, label, val, req, extra = "") => `<label><span class="lbl">${label}${req ? REQ : ""}</span><input data-crmf="${grp}:${k}" value="${esc(val || "")}" ${extra}></label>`;
  let h = "";
  if (L) h += `<section class="panel stack" id="crm-lead-form"><h2>${L.id ? "Lead" : "New lead"}</h2><div class="fields hdr">${fld("lead", "name", "Company or person", L.name, true)}${fld("lead", "contact", "Contact name", L.contact)}${fld("lead", "email", "Email", L.email, false, 'type="email"')}${fld("lead", "phone", "Phone", L.phone)}${fld("lead", "source", "Source", L.source, false, 'placeholder="Website, referral, trade show…"')}
    <label><span class="lbl">Status</span><select data-crmf="lead:status">${Object.entries(LEAD_ST).filter(([k]) => k !== "converted" || L.status === "converted").map(([k, v]) => `<option value="${k}" ${k === L.status ? "selected" : ""}>${v[0]}</option>`).join("")}</select></label>
    <label class="wide" style="grid-column:1/-1"><span class="lbl">Notes</span><textarea data-crmf="lead:notes" rows="2">${esc(L.notes || "")}</textarea></label></div>
    <div class="form-foot"><span class="msg bad">${esc(L.msg || "")}</span><button class="btn" data-act="crm-cancel" data-f="lead">Cancel</button><button class="btn primary" data-act="crm-lead-save">Save lead</button></div></section>`;
  if (O) h += `<section class="panel stack" id="crm-opp-form"><h2>${O.id ? `Opportunity ${esc(O.no)}` : "New opportunity"}</h2><div class="fields hdr">${fld("opp", "name", "Name", O.name, true, 'placeholder="Spring order, 200 units"')}
    <label><span class="lbl">Customer or lead${REQ}</span><select data-crmf="opp:who"><option value="">Choose</option><optgroup label="Customers">${pickParties("customer", O.pid).map(p => `<option value="p:${p.id}" ${O.pid === p.id ? "selected" : ""}>${esc(p.name)}</option>`).join("")}</optgroup><optgroup label="Leads">${leads().filter(l => !l.pid && l.status !== "lost").sort(byName).map(l => `<option value="l:${l.id}" ${!O.pid && O.lead === l.id ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</optgroup></select></label>
    ${fld("opp", "amt", "Amount", O.amt, true, 'inputmode="decimal"')}
    <label><span class="lbl">Stage</span><select data-crmf="opp:stage">${CRM_STAGES.map(s => `<option value="${s[0]}" ${s[0] === O.stage ? "selected" : ""}>${s[1]}</option>`).join("")}</select></label>
    ${fld("opp", "prob", "Probability %", O.prob, false, 'inputmode="numeric"')}
    <label><span class="lbl">Expected close</span>${dateBox(`data-crmf="opp:close"`, O.close || "")}</label>
    ${O.stage === "lost" ? fld("opp", "why", "Why it was lost", O.why) : ""}</div>
    <div class="form-foot"><span class="msg bad">${esc(O.msg || "")}</span><button class="btn" data-act="crm-cancel" data-f="opp">Cancel</button><button class="btn primary" data-act="crm-opp-save">Save opportunity</button></div></section>`;
  if (A) h += `<section class="panel stack" id="crm-act-form"><h2>Log activity${A.whoName ? ` with ${esc(A.whoName)}` : ""}</h2><div class="fields hdr">
    <label><span class="lbl">Kind</span><select data-crmf="act:kind">${Object.entries(ACT_KINDS).map(([k, l]) => `<option value="${k}" ${k === A.kind ? "selected" : ""}>${l}</option>`).join("")}</select></label>
    ${fld("act", "subject", "Subject", A.subject, true)}<label><span class="lbl">Date</span>${dateBox(`data-crmf="act:date"`, A.date)}</label><label><span class="lbl">Follow up by</span>${dateBox(`data-crmf="act:due"`, A.due || "")}</label>
    <label class="wide" style="grid-column:1/-1"><span class="lbl">Notes</span><textarea data-crmf="act:notes" rows="2">${esc(A.notes || "")}</textarea></label></div>
    <div class="form-foot"><span class="msg bad">${esc(A.msg || "")}</span><button class="btn" data-act="crm-cancel" data-f="act">Cancel</button><button class="btn primary" data-act="crm-act-save">Save</button></div></section>`;
  return h;
}
function renderCrm(){
  const S = crmState(); crmLink();
  const tabs = `<div class="seg sub-tabs" role="group" aria-label="Sales pipeline">${[["pipe", "Pipeline"], ["leads", "Leads"], ["acts", `Activities${actsDue().length ? ` <span class="hint">${actsDue().length} due</span>` : ""}`]].map(([k, l]) => `<button class="btn ${S.tab === k ? "on" : ""}" data-act="crm-tab" data-v="${k}" aria-pressed="${S.tab === k}">${l}</button>`).join("")}</div>`;
  return `<div class="stack">${tabs}${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}${crmForms()}${S.tab === "leads" ? crmLeads() : S.tab === "acts" ? crmActs() : crmPipeline()}</div>`;
}
X.view["crm"] = renderCrm;
X.pageActs["crm"] = b => b("crm-opp-new", "New opportunity", true) + b("crm-lead-new", "New lead", false) + b("crm-act-new", "Log activity", false);
X.forms.push(() => { const S = ui.x && ui.x.crm; return S ? [S.lead && ["lead", S.lead], S.opp && ["opportunity", S.opp], S.act && ["activity", S.act]].filter(Boolean) : []; });
let crmTimer = null;
X.input.push(t => {
  const S = ui.x && ui.x.crm; if (!S) return false;
  if (t.dataset.crm === "q"){ S.q = t.value; clearTimeout(crmTimer); crmTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-crm="q"]', pos); }, 250); return true; }
  if (t.dataset.crmf){ const [g, k] = t.dataset.crmf.split(":"), f = S[g]; if (f) f[k] = t.value; return true; }
  return false;
});
X.change.push(t => {
  const S = ui.x && ui.x.crm;
  if (t.dataset.crmStage){ const o = opps().find(x => x.id === t.dataset.crmStage); if (!o) return true; crmSetStage(o, t.value); persist(); render(); return true; }
  if (t.dataset.crmDone){ const a = acts().find(x => x.id === t.dataset.crmDone); if (a){ a.done = TODAY; persist(); render(); } return true; }
  if (!S || !t.dataset.crmf) return false;
  const [g, k] = t.dataset.crmf.split(":"), f = S[g]; if (!f) return true;
  if (g === "opp" && k === "who"){ const [kind, id] = t.value.split(":"); f.pid = kind === "p" ? id : ""; f.lead = kind === "l" ? id : ""; return true; }
  f[k] = t.value;
  if (g === "opp" && k === "stage"){ f.prob = String(stageOf(t.value)[2]); render(); }
  return true;
});
function crmSetStage(o, stage){
  const was = o.stage; o.stage = stage;
  if (CRM_OPEN.includes(stage)){ delete o.closed; if (!CRM_OPEN.includes(was) || o.prob == null || o.prob === stageOf(was)[2]) o.prob = stageOf(stage)[2]; }
  else { o.closed = TODAY; o.prob = stageOf(stage)[2]; }
  if (stage === "won" && o.lead && !o.pid){ const l = leads().find(x => x.id === o.lead); if (l && l.status !== "converted") l.status = "qualified"; }
}
X.act["crm-tab"] = b => { crmState().tab = b.dataset.v; render(); };
X.act["crm-show"] = b => { crmState().show = b.dataset.v; render(); };
X.act["crm-cancel"] = b => { crmState()[b.dataset.f] = null; render(); };
X.act["crm-lead-new"] = () => { const S = crmState(); S.lead = {id:"", name:"", contact:"", email:"", phone:"", source:"", status:"new", notes:""}; S.tab = "leads"; S.msg = ""; render(); foFocus("#crm-lead-form"); };
X.act["crm-lead-edit"] = b => { const S = crmState(), l = leads().find(x => x.id === b.dataset.id); if (!l) return; S.lead = {...l}; S.msg = ""; render(); foFocus("#crm-lead-form"); };
X.act["crm-lead-save"] = () => {
  const S = crmState(), f = S.lead; if (!f) return; f.msg = "";
  if (!String(f.name).trim()) f.msg = "Enter the company or person’s name.";
  else if (f.email && !emailOk(f.email.trim())) f.msg = "That email address doesn’t look right.";
  else if (leads().some(l => l.id !== f.id && nameCmp(l.name, f.name.trim()) === 0)) f.msg = `There’s already a lead called ${f.name.trim()}.`;
  if (f.msg){ render(); return; }
  const old = f.id && leads().find(l => l.id === f.id), rec = {id:old ? old.id : uid(), name:f.name.trim(), contact:String(f.contact || "").trim(), email:String(f.email || "").trim(), phone:String(f.phone || "").trim(), source:String(f.source || "").trim(), status:f.status || "new", notes:String(f.notes || "").trim(), created:old ? old.created : TODAY, ...(old && old.pid ? {pid:old.pid} : {}), ...(old && old.conv ? {conv:true} : {})};
  if (old) Object.assign(old, rec); else leads().push(rec);
  S.lead = null; S.msg = `${old ? "Saved" : "Added"} lead ${rec.name}.`; S.bad = false; persist(); render();
};
X.act["crm-lead-lost"] = b => { const l = leads().find(x => x.id === b.dataset.id); if (!l) return; l.status = "lost"; persist(); render(); };
X.act["crm-lead-del"] = b => { if (!armed(b)) return; const id = b.dataset.id, S = crmState();
  if (opps().some(o => o.lead === id && !o.pid)){ S.msg = "This lead has opportunities. Delete them, or mark the lead lost instead."; S.bad = true; render(); return; }
  books.leads = leads().filter(l => l.id !== id); books.acts = acts().filter(a => a.lead !== id || a.pid); persist(); render(); };
// Opens the New customer form filled in from the lead; saving it links the two.
X.act["crm-convert"] = b => {
  const l = leads().find(x => x.id === b.dataset.id); if (!l) return;
  const p = partiesOf("customer").find(c => nameCmp(c.name, l.name) === 0);
  if (p){ l.conv = true; crmLink(); crmState().msg = `${l.name} is already a customer, so the lead is now linked to them.`; persist(); render(); return; }
  l.conv = true; persist();
  ui.subView = {...(ui.subView || {}), ar:"parties"}; ui.partyMsg = {sub:"ar", text:`Fill in the rest of ${l.name}’s details to add them as a customer. The lead links to them once they’re saved.`, keep:{name:l.name, email:l.email || "", phone:l.phone || ""}};
  ui.partyCopy = null; foSet("party-ar", true); go("receivables"); foFocus("#party-add");
};
X.act["crm-opp-new"] = b => { const S = crmState(), lead = b.dataset.lead || "", l = lead && leads().find(x => x.id === lead);
  S.opp = {id:"", no:oppNextNo(), name:"", pid:l && l.pid ? l.pid : "", lead:l && !l.pid ? l.id : "", amt:"", stage:"qualify", prob:"10", close:monthMove(monthAt(TODAY), 1).end, msg:""};
  if (S.tab === "acts") S.tab = "pipe"; S.msg = ""; render(); foFocus("#crm-opp-form"); };
X.act["crm-opp-edit"] = b => { const S = crmState(), o = opps().find(x => x.id === b.dataset.id); if (!o) return; S.opp = {...o, amt:centsToInput(o.amt), prob:String(o.prob ?? stageOf(o.stage)[2]), msg:""}; S.msg = ""; render(); foFocus("#crm-opp-form"); };
X.act["crm-opp-save"] = () => {
  const S = crmState(), f = S.opp; if (!f) return; f.msg = "";
  const amt = parseAmt(f.amt), prob = String(f.prob).trim() === "" ? stageOf(f.stage)[2] : Number(f.prob);
  if (!String(f.name).trim()) f.msg = "Name the opportunity.";
  else if (!partyById(f.pid) && !leads().some(l => l.id === f.lead)) f.msg = "Choose the customer or lead.";
  else if (isNaN(amt) || amt <= 0) f.msg = "Enter the amount you expect.";
  else if (!(prob >= 0 && prob <= 100)) f.msg = "Probability is a percentage from 0 to 100.";
  if (f.msg){ render(); return; }
  const old = f.id && opps().find(o => o.id === f.id);
  const rec = {id:old ? old.id : uid(), no:f.no || oppNextNo(), name:f.name.trim(), ...(partyById(f.pid) ? {pid:f.pid} : {lead:f.lead}), amt, stage:f.stage, prob, close:f.close || "", created:old ? old.created : TODAY, ...(f.why ? {why:String(f.why).trim()} : {})};
  if (!CRM_OPEN.includes(rec.stage)) rec.closed = old && old.closed && old.stage === rec.stage ? old.closed : TODAY;
  if (old){ for (const k of Object.keys(old)) delete old[k]; Object.assign(old, rec); } else opps().push(rec);
  S.opp = null; S.msg = `${old ? "Saved" : "Added"} ${rec.no} ${rec.name}.`; S.bad = false; persist(); render();
};
X.act["crm-opp-del"] = b => { if (!armed(b)) return; books.opps = opps().filter(o => o.id !== b.dataset.id); books.acts = acts().filter(a => a.opp !== b.dataset.id); persist(); render(); };
X.act["crm-act-new"] = b => {
  const S = crmState(), on = b.dataset.on || "", id = b.dataset.id || "", o = on === "opp" ? opps().find(x => x.id === id) : null, l = on === "lead" ? leads().find(x => x.id === id) : null;
  S.act = {kind:"call", subject:"", date:TODAY, due:"", notes:"", opp:o ? o.id : "", pid:o ? o.pid || "" : l ? l.pid || "" : "", lead:l ? l.id : o && o.lead || "", whoName:o ? o.name : l ? l.name : "", msg:""};
  S.msg = ""; render(); foFocus("#crm-act-form");
};
X.act["crm-act-save"] = () => {
  const S = crmState(), f = S.act; if (!f) return;
  if (!String(f.subject).trim()){ f.msg = "Enter a subject, such as “Called about the spring order”."; render(); return; }
  if (!f.date){ f.msg = "Pick the date."; render(); return; }
  acts().push({id:uid(), kind:f.kind, subject:f.subject.trim(), date:f.date, ...(f.due ? {due:f.due} : {}), ...(f.notes.trim() ? {notes:f.notes.trim()} : {}), ...(f.opp ? {opp:f.opp} : {}), ...(f.pid ? {pid:f.pid} : {}), ...(f.lead ? {lead:f.lead} : {})});
  if (f.lead){ const l = leads().find(x => x.id === f.lead); if (l && l.status === "new") l.status = "contacted"; }
  S.act = null; S.msg = `Logged ${ACT_KINDS[f.kind].toLowerCase()}${f.due ? `, follow up by ${fmtDate(f.due)}` : ""}.`; S.bad = false; persist(); render();
};
X.act["crm-act-del"] = b => { books.acts = acts().filter(a => a.id !== b.dataset.id); persist(); render(); };
X.act["crm-quote"] = b => {
  const o = opps().find(x => x.id === b.dataset.id); if (!o || !partyById(o.pid)) return;
  const q = orders().find(x => x.opp === o.id), S = ordState(); S.tab = "qt";
  if (q){ S.form = ordToForm(q); S.form.opp = o.id; go("orders"); return; }
  const inc = postable().find(a => baseCat(a.cat) === "income-rev");
  S.form = ordNew("qt", o.pid); S.form.memo = o.name; S.form.opp = o.id; S.form.lines = [{t:"", a:inc ? inc.id : "", desc:o.name, q:"1", p:centsToInput(o.amt)}, blankOrdLine()];
  S.msg = ""; S.done = `Started a quote from ${o.no} ${o.name}. Add items or change the line, then save.`; go("orders");
};
