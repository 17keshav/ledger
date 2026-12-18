"use strict";
/* ---------- Emailing invoices ----------
   A web page can't send email by itself, so this opens the person's own email app (a mailto: link) with the address,
   subject and message filled in, and downloads the invoice PDF for them to attach. Where the browser can share files
   (phones, tablets, some desktops), "Share" hands the PDF and message to the email app together.
   books.emailed: {entryId: "yyyy-mm-dd"} remembers when each document was last sent. */
const emailedOn = id => (books.emailed || {})[id] || "";
function emailParty(e){ if (e.sr) return srParty(e); const k = e.inv ? e.inv.kind : e.cn ? e.cn.kind : ""; return partyById((e.lines.find(l => subOf(l.a) === k && l.p) || {}).p); }
function emailDefaults(e){
  const DD = docOf(e), p = emailParty(e), isCn = !!e.cn;
  if (e.sr) return {to:(p && p.email) || "", subject:`Sales receipt ${DD.no} from ${books.company}`, word:"sales receipt",
    body:[`Hello${p ? " " + p.name : ""},`, "", `Please find attached sales receipt ${DD.no} for ${NF.format(srTotal(e)/100)}, paid in full.`, "", "Thank you for your business.", "", books.company].join("\n")};
  const r = e.inv ? invoiceList("ar", "9999-12-31").find(x => x.e.id === e.id) : null;
  const amt = r ? r.open : Math.abs(e.lines.filter(l => subOf(l.a) === "ar").reduce((t, l) => t + l.d - l.c, 0));
  const word = isCn ? "credit note" : "invoice";
  const subject = `${isCn ? "Credit note" : "Invoice"} ${DD.no} from ${books.company}`;
  const lines = [`Hello${p ? " " + p.name : ""},`, "",
    isCn ? `Please find attached credit note ${DD.no} for ${NF.format(amt/100)}.`
      : r && r.open <= 0 ? `Please find attached invoice ${DD.no}. It has been paid in full, thank you.`
      : `Please find attached invoice ${DD.no} for ${NF.format(amt/100)}${DD.due ? `, due ${fmtDate(DD.due)}` : ""}.`,
    "", `Thank you for your business.`, "", books.company];
  return {to:(p && p.email) || "", subject, body:lines.join("\n"), word};
}
function openEmail(id){
  const e = books.entries.find(x => x.id === id); if (!e || !docOf(e) || docOf(e).kind !== "ar") return;
  const D = emailDefaults(e), p = emailParty(e), canShare = shareOk();
  const dlg = $("#ledger"), sent = emailedOn(id);
  dlg.innerHTML = `<div class="dlg-head"><h2>Email ${esc(docOf(e).no)}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack dlg-form">
      ${sent ? `<p class="hint" style="margin:0">Last emailed ${fmtDate(sent)}.</p>` : ""}
      <label><span class="lbl">To${REQ}</span><input id="em-to" type="email" value="${esc(D.to)}" placeholder="name@example.com" autocomplete="off"></label>
      ${p && !p.email ? `<p class="hint" style="margin:0">${esc(p.name)} has no email address saved. Type one here, or add it under Receivables so it’s filled in next time.</p>` : ""}
      <label><span class="lbl">Subject${REQ}</span><input id="em-subject" value="${esc(D.subject)}"></label>
      <label>Message<textarea id="em-body" rows="9">${esc(D.body)}</textarea></label>
      <p class="hint" style="margin:0">${canShare ? "Share sends the PDF and message to an app you choose, such as Mail or Gmail." : ""} ${downloads ? `Open in my email app downloads the PDF (${esc(pdfFileName(e))}) and opens a new email. Attach the downloaded PDF before you send it.` : "Open in my email app opens a new email. PDFs can’t be downloaded in this view, so the invoice isn’t attached."}</p>
      <p class="msg bad" id="em-msg" style="margin:0"></p>
      <div class="form-foot" style="margin:0">
        ${canShare ? `<button class="btn" data-act="em-share" data-id="${e.id}">Share with the PDF attached</button>` : ""}
        <button class="btn primary" data-act="em-open" data-id="${e.id}">Open in my email app</button></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  $("#em-to").focus();
}
const pdfFileName = e => `${docOf(e).no.replace(/[^\w.-]+/g, "_")}.pdf`;
const shareOk = () => !!(navigator.canShare && navigator.share && window.File && (() => { try { return navigator.canShare({files:[new File([""], "x.pdf", {type:"application/pdf"})]}); } catch(_){ return false; } })());
function emailFields(){
  const to = $("#em-to").value.trim(), subject = $("#em-subject").value.trim(), body = $("#em-body").value, msg = $("#em-msg");
  const bad = t => { msg.textContent = t; return null; };
  if (!to) return bad("Enter the email address to send it to.");
  const list = to.split(/[;,]\s*/).filter(Boolean);
  if (list.some(x => !emailOk(x) )) return bad(`“${list.find(x => !emailOk(x))}” doesn’t look like an email address. Check it and try again.`);
  if (!subject) return bad("Enter a subject.");
  msg.textContent = "";
  return {to:list.join(","), subject, body};
}
const mailtoUrl = f => `mailto:${f.to.split(",").map(encodeURIComponent).join(",")}?subject=${encodeURIComponent(f.subject)}&body=${encodeURIComponent(f.body.replace(/\r?\n/g, "\r\n"))}`;
function markEmailed(id){ (books.emailed ||= {})[id] = TODAY; persist(); }
async function emailOpen(id){
  const f = emailFields(); if (!f) return;
  if (downloads){
    const r = await invoicePdfBlob(id); if (!r) return;
    const res = await saveFile(r.name, r.blob);
    if (res === "failed") return;
    if (res === "declined"){ setStatus("Download cancelled"); return; }
  }
  markEmailed(id);
  closeDlg("#ledger"); render();
  setStatus(downloads ? "Opened a new email. Attach the downloaded PDF, then send it." : "Opened a new email");
  emailLaunch(mailtoUrl(f));
}
// Kept separate so tests can watch the address instead of leaving the page.
function emailLaunch(url){ location.href = url; }
async function emailShare(id){
  const f = emailFields(); if (!f) return;
  const r = await invoicePdfBlob(id); if (!r) return;
  const file = new File([r.blob], r.name, {type:"application/pdf"});
  try { await navigator.share({files:[file], title:f.subject, text:f.body}); }
  catch(err){ if (err && err.name === "AbortError"){ setStatus("Sharing cancelled"); return; } setStatus("Couldn’t share the PDF. Use Open in my email app instead.", true); return; }
  markEmailed(id); closeDlg("#ledger"); render(); setStatus("Shared. The recipient’s address isn’t passed along, so check it in your email app before sending.");
}
const emailedTag = id => emailedOn(id) ? " " + stPill(`Emailed ${fmtDate(emailedOn(id), true)}`, "muted", `Last emailed ${fmtDate(emailedOn(id))}`) : "";
