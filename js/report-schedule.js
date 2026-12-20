"use strict";
/* ---------- Scheduled reports (Reports, Report schedules) ----------
   A schedule sends a saved report to people every week, month or quarter: books.repSched [{id, sv (saved report id), every
   "week"|"month"|"quarter", start (first send date), n (sends done or skipped), to (email addresses, comma separated), fmt
   (one of the report's downloads: the data-act and kind from SV_EXPORTS), last? (date last sent)}]. With no server, nothing is
   sent while the app is closed: when a send is due, Home says so, and Send opens the saved report (as of that day, since a saved
   report keeps its period preset), downloads it in the chosen format, and opens the email app addressed to the recipients, to
   attach the file. Sends missed for a while collapse into one (the next date moves past today). */
const repSched = () => books.repSched || (books.repSched = []);
const rsNext = r => recDate(r, r.n || 0);
const rsDue = () => repSched().filter(r => svList().some(s => s.id === r.sv) && rsNext(r) <= TODAY);
const rsState = () => (ui.x ||= {}).rs || (ui.x.rs = {form:null, msg:"", bad:false});
const RS_EVERY = {week:"Every week", month:"Every month", quarter:"Every quarter"};
const rsFmtLabel = (sv, fmt) => { const x = (SV_EXPORTS[sv.view] || []).find(e => `${e[1]}|${e[2] || ""}` === fmt); return x ? x[0] : "File"; };
// Moves a schedule past today, counting the sends it stands for.
function rsAdvance(r){ while (rsNext(r) <= TODAY && (r.n || 0) < 5000) r.n = (r.n || 0) + 1; }
function rsSend(id){
  const r = repSched().find(x => x.id === id), sv = r && svList().find(s => s.id === r.sv), S = rsState(); if (!sv) return;
  const [act, kind] = r.fmt.split("|");
  svOpen(sv.id); ui.view = sv.view; render();
  // The report is on screen now: download it the way its own Download button would.
  const b = document.createElement("button"); b.dataset.act = act; if (kind) b.dataset.kind = kind; b.hidden = true; document.body.append(b); b.click(); b.remove();
  r.last = TODAY; rsAdvance(r); persist();
  const subject = `${sv.name}: ${books.company}, ${fmtDate(TODAY)}`;
  const body = `Hello,\n\nAttached is ${sv.name} for ${books.company}, as of ${fmtDate(TODAY)}.\n\nThis is sent ${RS_EVERY[r.every].toLowerCase()}; the next one is due on ${fmtDate(rsNext(r))}.\n`;
  S.msg = `Downloaded ${sv.name}. Attach it to the email that’s opening. Next send: ${fmtDate(rsNext(r))}.`; S.bad = false;
  setTimeout(() => emailLaunch(mailtoUrl({to:r.to.replace(/\s+/g, ""), subject, body})), 2500);
}
X.attention.push(att => { const d = rsDue(); if (d.length) att.push(["go:report-schedules", `${plural(d.length, "scheduled report is", "scheduled reports are")} due to send`, null]); });
function rsCheck(f){
  const sv = svList().find(s => s.id === f.sv);
  if (!sv) return "Choose a saved report. Save one first with “Save as custom report” above a report.";
  if (!(SV_EXPORTS[sv.view] || []).length) return `${VIEWS[sv.view]} has no download, so it can’t be sent on a schedule.`;
  if (!(SV_EXPORTS[sv.view] || []).some(e => `${e[1]}|${e[2] || ""}` === f.fmt)) return "Choose the file format.";
  const to = String(f.to || "").split(/[,;\s]+/).filter(Boolean);
  if (!to.length) return "Enter who it goes to.";
  const bad = to.find(x => !emailOk(x)); if (bad) return `${bad} isn’t an email address.`;
  if (!f.start) return "Pick the first send date.";
  return "";
}
function rsSave(){
  const S = rsState(), f = S.form; if (!f) return;
  const err = rsCheck(f); if (err){ f.msg = err; render(); return; }
  const old = f.id ? repSched().find(x => x.id === f.id) : null;
  const rec = {id:old ? old.id : uid(), sv:f.sv, every:f.every, start:f.start, n:old && old.start === f.start && old.every === f.every ? old.n : 0, to:String(f.to).split(/[,;\s]+/).filter(Boolean).join(", "), fmt:f.fmt, ...(old && old.last ? {last:old.last} : {})};
  if (!old || rec.n === 0) while (rsNext(rec) < TODAY && rec.n < 5000) rec.n++;
  if (old) Object.assign(old, rec); else repSched().push(rec);
  S.form = null; S.msg = `Saved. ${svList().find(s => s.id === rec.sv).name} goes to ${rec.to} ${RS_EVERY[rec.every].toLowerCase()}, next on ${fmtDate(rsNext(rec))}.`; S.bad = false; persist(); render();
}
function renderSchedules(){
  const S = rsState(), f = S.form, svs = svSorted().filter(s => (SV_EXPORTS[s.view] || []).length), list = repSched().slice().sort((a, b) => rsNext(a).localeCompare(rsNext(b)));
  const sv = f && svList().find(s => s.id === f.sv), fmts = sv ? SV_EXPORTS[sv.view] || [] : [];
  return `<div class="stack" style="max-width:1180px;margin:0 auto">
    ${S.msg ? `<p class="msg ${S.bad ? "bad" : "ok"}" style="margin:0">${esc(S.msg)}</p>` : ""}
    ${f ? `<section class="panel stack" id="rs-form"><h2>${f.id ? "Change schedule" : "New schedule"}</h2>
      <p class="hint" style="margin:0">The app runs in your browser, so it can’t send email by itself. When a report is due, Home tells you; Send downloads it and opens your email app with the recipients filled in, so you attach the file and send.</p>
      <div class="fields hdr">
        <label class="wide" style="grid-column:span 2"><span class="lbl">Saved report${REQ}</span><select data-rs="sv"><option value="">Choose a saved report</option>${svs.map(s => `<option value="${s.id}" ${s.id === f.sv ? "selected" : ""}>${esc(s.name)} (${esc(VIEWS[s.view])})</option>`).join("")}</select></label>
        <label><span class="lbl">Format${REQ}</span><select data-rs="fmt">${fmts.map(e => `<option value="${e[1]}|${e[2] || ""}" ${`${e[1]}|${e[2] || ""}` === f.fmt ? "selected" : ""}>${esc(e[0])}</option>`).join("")}</select></label>
        <label><span class="lbl">How often${REQ}</span><select data-rs="every">${Object.entries(RS_EVERY).map(([k, l]) => `<option value="${k}" ${k === f.every ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        <label><span class="lbl">First send${REQ}</span>${dateBox(`data-rs="start"`, f.start)}</label>
        <label class="wide" style="grid-column:span 2"><span class="lbl">Send to${REQ}</span><input data-rs="to" value="${esc(f.to)}" placeholder="owner@example.com, accountant@example.com"></label>
      </div>
      ${!svs.length ? `<p class="hint" style="margin:0">No saved reports yet. Open a report, set it up, and choose “Save as custom report” above it.</p>` : ""}
      <div class="form-foot"><span class="msg bad">${esc(f.msg || "")}</span><button class="btn" data-act="rs-cancel">Cancel</button><button class="btn primary" data-act="rs-save">Save schedule</button></div></section>` : ""}
    <section class="panel stack"><h2>Schedules</h2>
      ${list.length ? `<div class="st-wrap"><table class="ledger"><thead><tr><th class="l">Report</th><th>How often</th><th class="l">To</th><th>Format</th><th>Last sent</th><th>Next</th><th></th></tr></thead><tbody>${list.map(r => { const s = svList().find(x => x.id === r.sv), due = s && rsNext(r) <= TODAY;
        return `<tr><td class="l">${s ? esc(s.name) : `<span class="hint">Saved report deleted</span>`}</td><td>${RS_EVERY[r.every]}</td><td class="l">${esc(r.to)}</td><td>${s ? esc(rsFmtLabel(s, r.fmt)) : ""}</td><td>${r.last ? fmtDate(r.last, true) : "–"}</td><td>${due ? stPill("Due", "warn") : fmtDate(rsNext(r), true)}</td>
          <td class="amt" style="white-space:nowrap">${rowMenu(s ? `<button class="btn mini-btn ${due ? "primary" : ""}" data-act="rs-send" data-id="${r.id}">Send${due ? "" : " now"}</button>` : "", [rmItem("rs-edit", r.id, "Edit"), due ? rmItem("rs-skip", r.id, "Skip this one") : "", rmItem("rs-del", r.id, "Delete", "", "danger")].filter(Boolean))}</td></tr>`; }).join("")}</tbody></table></div>`
        : emptyState("No schedules yet", "Send a saved report, such as last month’s profit and loss, to yourself or your accountant every week, month or quarter.", `<button class="btn primary" data-act="rs-new">New schedule</button>`)}
    </section>
  </div>`;
}
X.view["report-schedules"] = renderSchedules;
X.pageActs["report-schedules"] = b => rsState().form ? "" : b("rs-new", "New schedule", true);
X.forms.push(() => { const S = ui.x && ui.x.rs; return S && S.form ? [["report schedule", S.form]] : []; });
X.input.push(t => { const f = ui.x && ui.x.rs && ui.x.rs.form; if (!t.dataset.rs || !f) return false; f[t.dataset.rs] = t.value; return true; });
X.change.push(t => {
  const f = ui.x && ui.x.rs && ui.x.rs.form; if (!t.dataset.rs || !f) return false;
  f[t.dataset.rs] = t.value;
  if (t.dataset.rs === "sv"){ const s = svList().find(x => x.id === t.value), e = s && (SV_EXPORTS[s.view] || [])[0]; f.fmt = e ? `${e[1]}|${e[2] || ""}` : ""; const pdf = s && (SV_EXPORTS[s.view] || []).find(x => x[0] === "PDF"); if (pdf) f.fmt = `${pdf[1]}|${pdf[2] || ""}`; render(); }
  return true;
});
X.act["rs-new"] = () => { const S = rsState(); S.form = {id:"", sv:"", fmt:"", every:"month", start:monthMove(monthAt(TODAY), 1).start, to:"", msg:""}; S.msg = ""; render(); foFocus("#rs-form"); };
X.act["rs-edit"] = b => { const S = rsState(), r = repSched().find(x => x.id === b.dataset.id); if (!r) return; S.form = {...r, msg:""}; S.msg = ""; render(); foFocus("#rs-form"); };
X.act["rs-cancel"] = () => { rsState().form = null; render(); };
X.act["rs-save"] = rsSave;
X.act["rs-send"] = b => rsSend(b.dataset.id);
X.act["rs-skip"] = b => { const r = repSched().find(x => x.id === b.dataset.id); if (!r) return; rsAdvance(r); rsState().msg = `Skipped. Next send: ${fmtDate(rsNext(r))}.`; persist(); render(); };
X.act["rs-del"] = b => { if (!armed(b)) return; books.repSched = repSched().filter(x => x.id !== b.dataset.id); rsState().msg = "Deleted the schedule."; persist(); render(); };
