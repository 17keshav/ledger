"use strict";
/* ---------- Payment reminders (Receivables, Reminders) ----------
   Customers with overdue invoices, when each was last reminded, and a reminder email ready to send. The email lists the
   overdue invoices and attaches a statement (from the oldest open invoice to today). As with invoices, a web page can't
   send email itself: it opens the person's email app (mailto) with the PDF downloaded to attach, or shares the PDF where
   the browser can. The wording gets firmer with the oldest invoice's days overdue (REM_STAGES).
   books.reminders: [{pid, date, nos:[invoice numbers], amt (overdue cents), stage, via ("email"|"other")}], newest last,
   capped at 1,000. books.remSet: {every (days before a customer is due another reminder, default 7)}. */
const REM_STAGES = [{k:"friendly", from:1, label:"Friendly"}, {k:"firm", from:31, label:"Firm"}, {k:"final", from:61, label:"Final notice"}];
const remStage = days => [...REM_STAGES].reverse().find(s => days >= s.from) || REM_STAGES[0];
const remSet = () => books.remSet || (books.remSet = {every:7});
const remEvery = () => { const n = +remSet().every; return n > 0 ? Math.round(n) : 7; };
const remList = () => books.reminders || (books.reminders = []);
function remLast(pid){ const L = remList(); for (let i = L.length - 1; i >= 0; i--) if (L[i].pid === pid) return L[i]; return null; }
// One row per customer who owes money that is past due: [{p, late (open overdue invoices), overdue, oldest, last, due}].
function remRows(){
  const per = subTxns("ar", TODAY), every = remEvery(), out = [];
  for (const p of partiesOf("customer")){
    const r = ageItems(per[p.id] || [], p.terms, TODAY);
    if (r.balance <= 0) continue;
    const late = r.open.filter(o => o.late > 0 && o.open > 0); if (!late.length) continue;
    // Credits not yet applied reduce what's asked for, never below zero.
    const overdue = Math.min(late.reduce((t, o) => t + o.open, 0), r.balance);
    const oldest = late.reduce((m, o) => Math.max(m, o.late), 0), last = remLast(p.id);
    out.push({p, late, overdue, oldest, last, due:!last || daysBetween(last.date, TODAY) >= every});
  }
  return out.sort((a, b) => b.due - a.due || b.oldest - a.oldest || b.overdue - a.overdue);
}
const remDueCount = () => remRows().filter(r => r.due).length;
function remText(row){
  const p = row.p, st = remStage(row.oldest), co = books.company, tot = NF.format(row.overdue / 100);
  const list = row.late.map(o => `  ${o.no || "Balance"}: ${NF.format(o.open / 100)}, due ${fmtDate(o.due)} (${plural(o.late, "day", "days")} overdue)`).join("\n");
  const n = row.late.length, these = n === 1 ? "this invoice" : "these invoices";
  const subject = st.k === "final" ? `Final reminder: ${tot} overdue to ${co}` : st.k === "firm" ? `Overdue ${n === 1 ? "invoice" : "invoices"} from ${co}: ${tot}` : `Payment reminder from ${co}`;
  const open = st.k === "final"
    ? `Despite earlier reminders, ${these} ${n === 1 ? "is" : "are"} still unpaid${n === 1 ? "" : ", the oldest"} now ${plural(row.oldest, "day", "days")} past due:`
    : st.k === "firm" ? `Our records show ${these} ${n === 1 ? "is" : "are"} more than 30 days past due:` : `This is a friendly reminder that ${these} ${n === 1 ? "is" : "are"} now past due:`;
  const ask = st.k === "final"
    ? `Please pay ${tot} within 7 days, or contact us today to arrange payment.`
    : st.k === "firm" ? `Please arrange payment of ${tot} as soon as possible, or let us know if there’s a problem with ${n === 1 ? "it" : "any of them"}.` : `If you’ve already paid, thank you, and please ignore this note. Otherwise we’d be grateful for payment of ${tot} at your earliest convenience.`;
  const body = [`Hello ${p.name},`, "", open, "", list, "", `Total overdue: ${tot}`, "", ask, "", "A statement of your account is attached.", "", "Thank you,", co].join("\n");
  return {to:p.email || "", subject, body, st};
}
function remRecord(row, via){
  remList().push({pid:row.p.id, date:TODAY, nos:row.late.map(o => o.no).filter(Boolean), amt:row.overdue, stage:remStage(row.oldest).k, via});
  if (books.reminders.length > 1000) books.reminders.splice(0, books.reminders.length - 1000);
  persist();
}
const remState = () => ui.rem || (ui.rem = {msg:"", all:false});
function renderReminders(){
  const R = remState(), rows = remRows(), due = rows.filter(r => r.due), every = remEvery();
  const shown = R.all ? rows : due;
  const lastTxt = l => l ? `${fmtDate(l.date, true)} <span class="hint">${l.via === "other" ? "by phone or letter" : (REM_STAGES.find(s => s.k === l.stage) || REM_STAGES[0]).label.toLowerCase()}</span>` : `<span class="hint">Never</span>`;
  const body = shown.map(r => { const st = remStage(r.oldest);
    return `<tr><td class="l"><button class="acct" data-act="party" data-sub="ar" data-id="${r.p.id}">${esc(r.p.name)}</button>${r.p.email ? "" : `<div class="hint">No email address saved</div>`}</td>
      <td class="amt">${money(r.overdue)}</td><td class="amt">${r.late.length}</td>
      <td>${stPill(plural(r.oldest, "day", "days"), r.oldest > 60 ? "bad" : "warn")}</td>
      <td>${lastTxt(r.last)}</td>
      <td>${r.due ? stPill(`${st.label} reminder due`, st.k === "friendly" ? "warn" : "bad") : stPill(`Reminded ${plural(daysBetween(r.last.date, TODAY), "day", "days")} ago`, "muted")}</td>
      <td class="amt" style="white-space:nowrap">${rowMenu(`<button class="btn mini-btn ${r.due ? "primary" : ""}" data-act="rem-open" data-id="${r.p.id}">Send reminder</button>`, [
        rmItem("rem-mark", r.p.id, "Mark as reminded", `title="For a reminder made by phone or letter"`),
        downloads ? rmItem("rem-stmt", r.p.id, "Download statement") : "",
        rmItem("party", r.p.id, "Open ledger", `data-sub="ar"`)], `More actions for ${r.p.name}`)}</td></tr>`; }).join("");
  const hist = remList().slice(-15).reverse().map(h => { const p = partyById(h.pid);
    return `<tr><td>${fmtDate(h.date, true)}</td><td class="l">${esc(p ? p.name : "Removed customer")}</td><td class="l">${esc(h.nos.join(", ") || "–")}</td><td class="amt">${money(h.amt)}</td><td>${h.via === "other" ? "Phone or letter" : esc((REM_STAGES.find(s => s.k === h.stage) || REM_STAGES[0]).label)}</td></tr>`; }).join("");
  return `<div class="sub-wrap">
    <section class="panel stack">
      <div class="ent-head"><h2>Payment reminders <span class="hint">(${plural(due.length, "customer", "customers")} due)</span></h2>
        <label class="rem-every">Remind again after <input type="number" min="1" max="90" data-rem="every" value="${every}" style="width:5em;flex:none" aria-label="Days before another reminder"> days</label></div>
      <p class="hint" style="margin:0">Customers with overdue invoices. Send reminder opens a ready-written email listing what’s overdue, with a statement attached. The wording gets firmer with the oldest invoice: friendly up to 30 days overdue, firm from 31, and a final notice from 61. A customer is due again ${plural(every, "day", "days")} after their last reminder.</p>
      ${R.msg ? `<p class="msg ok" style="margin:0">${esc(R.msg)}</p>` : ""}
      <div class="seg sub-tabs" role="group" aria-label="Show"><button class="btn ${R.all ? "" : "on"}" data-act="rem-all" data-v="" aria-pressed="${!R.all}">Due now (${due.length})</button><button class="btn ${R.all ? "on" : ""}" data-act="rem-all" data-v="1" aria-pressed="${R.all}">All overdue (${rows.length})</button></div>
      ${shown.length ? `<div class="st-wrap"><table class="aging" style="min-width:860px"><thead><tr><th class="l">Customer</th><th class="amt">Overdue</th><th class="amt">Invoices</th><th>Oldest overdue</th><th>Last reminded</th><th>Status</th><th></th></tr></thead><tbody>${body}</tbody></table></div>`
        : rows.length ? emptyState("Everyone has been reminded", `Each overdue customer was reminded in the last ${plural(every, "day", "days")}.`, `<button class="btn" data-act="rem-all" data-v="1">Show all overdue</button>`)
        : emptyState("No customer is overdue", "Every open invoice is within its terms, so there’s no one to remind.", "")}
    </section>
    ${hist ? `<section class="panel"><h2>Recent reminders</h2><div class="st-wrap"><table class="aging"><thead><tr><th>Date</th><th class="l">Customer</th><th class="l">Invoices</th><th class="amt">Overdue</th><th>Reminder</th></tr></thead><tbody>${hist}</tbody></table></div></section>` : ""}
  </div>`;
}
function remOpen(pid){
  const row = remRows().find(r => r.p.id === pid); if (!row) return;
  const T = remText(row), canShare = shareOk(), dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>Payment reminder to ${esc(row.p.name)}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack dlg-form">
      <p class="hint" style="margin:0">${esc(T.st.label)} reminder: ${plural(row.late.length, "invoice", "invoices")} overdue, the oldest by ${plural(row.oldest, "day", "days")}.${row.last ? ` Last reminded ${fmtDate(row.last.date)}.` : ""}</p>
      <label><span class="lbl">To${REQ}</span><input id="em-to" type="email" value="${esc(T.to)}" placeholder="name@example.com" autocomplete="off"></label>
      ${row.p.email ? "" : `<p class="hint" style="margin:0">${esc(row.p.name)} has no email address saved. Type one here, or add it under Receivables so it’s filled in next time.</p>`}
      <label><span class="lbl">Subject${REQ}</span><input id="em-subject" value="${esc(T.subject)}"></label>
      <label>Message<textarea id="em-body" rows="14">${esc(T.body)}</textarea></label>
      ${downloads ? `<label class="inline"><input type="checkbox" id="rem-att" checked> Attach a statement (PDF)</label>` : ""}
      <p class="hint" style="margin:0">${canShare ? "Share sends the message and statement to an app you choose, such as Mail or Gmail. " : ""}Open in my email app ${downloads ? "downloads the statement and opens a new email. Attach the downloaded PDF before you send it." : "opens a new email."}</p>
      <p class="msg bad" id="em-msg" style="margin:0"></p>
      <div class="form-foot" style="margin:0">
        ${canShare ? `<button class="btn" data-act="rem-send" data-id="${pid}" data-v="share">Share with the statement</button>` : ""}
        <button class="btn primary" data-act="rem-send" data-id="${pid}" data-v="open">Open in my email app</button></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  $("#em-to").focus();
}
// The statement sent with a reminder runs from the oldest open invoice to today.
const remStmtFrom = row => row.late.reduce((m, o) => o.date < m ? o.date : m, TODAY);
async function remSend(pid, mode){
  const row = remRows().find(r => r.p.id === pid); if (!row) return;
  const f = emailFields(); if (!f) return;
  const att = downloads && $("#rem-att") && $("#rem-att").checked;
  const pdf = att || mode === "share" ? await stmtPdfBuild([pid], remStmtFrom(row), TODAY) : null;
  if ((att || mode === "share") && !pdf) return;
  if (mode === "share"){
    try { await navigator.share({files:[new File([pdf.blob], pdf.name, {type:"application/pdf"})], title:f.subject, text:f.body}); }
    catch(err){ if (err && err.name === "AbortError"){ setStatus("Sharing cancelled"); return; } setStatus("Couldn’t share the statement. Use Open in my email app instead.", true); return; }
  } else if (pdf){
    const res = await saveFile(pdf.name, pdf.blob);
    if (res === "failed") return;
    if (res === "declined"){ setStatus("Download cancelled"); return; }
  }
  // Keep the address for next time when the customer had none.
  if (!row.p.email && !f.to.includes(",")) row.p.email = f.to;
  remRecord(row, "email");
  remState().msg = `Reminder for ${row.p.name} recorded on ${fmtDate(TODAY)}.`;
  closeDlg("#ledger"); render();
  if (mode === "share") setStatus("Shared. Check the recipient’s address in your email app before sending.");
  else { setStatus(pdf ? "Opened a new email. Attach the downloaded statement, then send it." : "Opened a new email"); emailLaunch(mailtoUrl(f)); }
}
function remMark(pid){
  const row = remRows().find(r => r.p.id === pid); if (!row) return;
  remRecord(row, "other"); remState().msg = `${row.p.name} marked as reminded on ${fmtDate(TODAY)}.`; render();
}
async function remStmt(pid){
  const row = remRows().find(r => r.p.id === pid); if (!row) return;
  const r = await stmtPdfBuild([pid], remStmtFrom(row), TODAY); if (!r) return;
  const res = await saveFile(r.name, r.blob);
  if (res === "ok") setStatus(`Saved ${r.name}`); else if (res === "declined") setStatus("Download cancelled");
}
function remAction(act, b){
  if (act === "rem-open") remOpen(b.dataset.id);
  else if (act === "rem-send") remSend(b.dataset.id, b.dataset.v);
  else if (act === "rem-mark") remMark(b.dataset.id);
  else if (act === "rem-stmt") remStmt(b.dataset.id);
  else if (act === "rem-all"){ remState().all = !!b.dataset.v; render(); }
}
function remInput(t){
  if (t.dataset.rem === "every"){ const n = Math.round(+t.value); if (n >= 1 && n <= 365){ remSet().every = n; persist(); } render(); }
}
