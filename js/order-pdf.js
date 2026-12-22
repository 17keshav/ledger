"use strict";
/* ---------- PDFs and email for quotes and purchase orders ----------
   The same look as invoice PDFs (invoicePdfBlob) and the same email dialog fields as invoices (emailFields, mailtoUrl, shareOk).
   An order remembers when it was last emailed in o.emailed. */
// Draws a quote or purchase order as a PDF: {name, blob}, or null after saying what went wrong.
async function ordPdfBlob(id){
  const o = ordById(id); if (!o) return null;
  setStatus("Preparing PDF…");
  let jsPDF;
  try { jsPDF = (await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js", () => window.jspdf && window.jspdf.jsPDF)); }
  catch(err){ setStatus("Couldn’t load the PDF tools. Check your internet connection and try again.", true); return null; }
  const po = o.kind === "po", K = ORD[o.kind], p = partyById(o.party), loc = locById(o.loc);
  const doc = new jsPDF({unit:"pt", format:"letter"}), W = 612, M = 54, ink = [19,46,39], muted = [90,113,106], acc = brandAcc();
  const T = (t, x, y, opt = {}) => doc.text(pdfText(t), x, y, opt);
  doc.setTextColor(...ink); pdfBrandHead(doc, M, 66);
  doc.setFontSize(24); doc.setTextColor(...acc); T(po ? "PURCHASE ORDER" : "QUOTE", W - M, 68, {align:"right"});
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
  const meta = [[`${K.label} no.`, o.no], ["Date", fmtDate(o.date)]]; if (o.due) meta.push([K.due, fmtDate(o.due)]);
  let y = 104;
  for (const [k, v] of meta){ doc.setTextColor(...muted); T(k, W - M - 150, y); doc.setTextColor(...ink); T(v, W - M, y, {align:"right"}); y += 15; }
  doc.setTextColor(...muted); T(po ? "Vendor" : "Prepared for", M, 104);
  doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(12); T(p ? p.name : "", M, 121);
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5);
  let cy = 137;
  for (const ln of partyContact(p)){ const ls = doc.splitTextToSize(pdfText(ln), 260); doc.text(ls, M, cy); cy += 13 * ls.length; }
  if (!po) cy = pdfShipTo(doc, p, M, cy, muted, ink);
  const dsc = po && o.ds && ordById(o.ds) ? partyById(ordById(o.ds).party) : null;
  if (dsc){ cy += 8; doc.setTextColor(...muted); T("Drop ship to", M, cy); cy += 13; doc.setTextColor(...ink); for (const ln of [dsc.name, ...(partyShipLines(dsc).length ? partyShipLines(dsc) : addrLines(dsc.bill))]){ const t = doc.splitTextToSize(pdfText(ln), 260); doc.text(t, M, cy); cy += 13 * t.length; } }
  else if (po && loc){ cy += 8; doc.setTextColor(...muted); T("Deliver to", M, cy); cy += 13; doc.setTextColor(...ink); T(`${books.company}, ${loc.name}`, M, cy); cy += 13; }
  if (o.memo){ const ls = doc.splitTextToSize(pdfText(o.memo), 260); doc.setTextColor(...muted); doc.text(ls, M, cy + 6); cy += 13 * ls.length + 6; }
  y = Math.max(y, cy, 160) + 14;
  const cols = [M, W - M - 190, W - M - 95, W - M];
  const head = () => {
    doc.setFillColor(...brandTint()); doc.rect(M - 6, y - 13, W - 2*M + 12, 20, "F");
    doc.setTextColor(...ink); doc.setFont("helvetica","bold"); doc.setFontSize(9);
    T("Description", cols[0], y); T("Quantity", cols[1], y, {align:"right"}); T(K.price, cols[2], y, {align:"right"}); T("Amount", cols[3], y, {align:"right"});
    doc.setFont("helvetica","normal"); y += 20;
  };
  head();
  for (const l of o.lines){
    const it = l.item ? itemById(l.item) : null, amt = Math.round(l.q * l.p);
    const desc = doc.splitTextToSize(pdfText(it ? `${it.code} ${l.desc || it.name}` : l.desc), cols[1] - cols[0] - 60);
    const h = desc.length * 12;
    if (y + h > 700){ doc.addPage(); y = 72; head(); }
    doc.setTextColor(...ink); doc.text(desc, cols[0], y);
    T(pkQtyText(l.pk, l.q, it && it.unit), cols[1], y, {align:"right"}); T(NF.format((l.pk ? (l.pp != null ? l.pp : l.p * pkN(l)) : l.p) / 100), cols[2], y, {align:"right"}); T(NF.format(amt / 100), cols[3], y, {align:"right"});
    y += h + 6; doc.setDrawColor(188, 210, 224); doc.line(M - 6, y - 12, W - M + 6, y - 12);
  }
  if (y > 660){ doc.addPage(); y = 72; }
  y += 8; doc.setFont("helvetica","bold"); doc.setTextColor(...ink); T("Total", W - M - 170, y); T(`${po && fxCurOf(o.party) ? fxCurOf(o.party) + " " : pdfCur()}${NF.format(ordTotal(o) / 100)}`, W - M, y, {align:"right"});
  doc.setFont("helvetica","normal"); doc.setFontSize(9.5); doc.setTextColor(...muted); y += 30;
  const note = po ? `Please quote ${o.no} on your invoice and delivery note.` : `${o.due ? `This quote is valid until ${fmtDate(o.due)}. ` : ""}Prices exclude any sales tax, which is added on the invoice.`;
  doc.text(doc.splitTextToSize(pdfText(note), W - 2*M), M, y);
  doc.setFontSize(8.5); T(`${books.company}. Generated ${fmtDate(TODAY)}.`, M, 750);
  return {name:`${o.no.replace(/[^\w.-]+/g, "_")}.pdf`, blob:doc.output("blob")};
}
async function ordPdf(id){
  if (!downloads){ setStatus("Downloads aren’t available in this view", true); return; }
  const r = await ordPdfBlob(id); if (!r) return;
  const res = await saveFile(r.name, r.blob);
  if (res === "ok") setStatus(`Saved ${r.name}`); else if (res === "declined") setStatus("Download cancelled");
}
function ordEmailDefaults(o){
  const K = ORD[o.kind], p = partyById(o.party), po = o.kind === "po";
  const subject = `${K.label} ${o.no} from ${books.company}`;
  const body = [`Hello${p ? " " + p.name : ""},`, "",
    po ? `Please find attached purchase order ${o.no} for ${NF.format(ordTotal(o)/100)}${o.due ? `. We’d like it delivered by ${fmtDate(o.due)}` : ""}. Please confirm you can supply it, and quote ${o.no} on your invoice.`
      : `Please find attached quote ${o.no} for ${NF.format(ordTotal(o)/100)}${o.due ? `, valid until ${fmtDate(o.due)}` : ""}. Let us know if you’d like to go ahead.`,
    "", "Thank you.", "", books.company].join("\n");
  return {to:(p && p.email) || "", subject, body};
}
function openOrdEmail(id){
  const o = ordById(id); if (!o) return;
  const K = ORD[o.kind], D = ordEmailDefaults(o), p = partyById(o.party), canShare = shareOk(), dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>Email ${esc(o.no)}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack dlg-form">
      ${o.emailed ? `<p class="hint" style="margin:0">Last emailed ${fmtDate(o.emailed)}.</p>` : ""}
      <label><span class="lbl">To${REQ}</span><input id="em-to" type="email" value="${esc(D.to)}" placeholder="name@example.com" autocomplete="off"></label>
      ${p && !p.email ? `<p class="hint" style="margin:0">${esc(p.name)} has no email address saved. Type one here, or add it under ${K.party === "vendor" ? "Payables" : "Receivables"} so it’s filled in next time.</p>` : ""}
      <label><span class="lbl">Subject${REQ}</span><input id="em-subject" value="${esc(D.subject)}"></label>
      <label>Message<textarea id="em-body" rows="9">${esc(D.body)}</textarea></label>
      <p class="hint" style="margin:0">${canShare ? "Share sends the PDF and message to an app you choose, such as Mail or Gmail. " : ""}${downloads ? `Open in my email app downloads the PDF (${esc(o.no.replace(/[^\w.-]+/g, "_"))}.pdf) and opens a new email. Attach the downloaded file before you send it.` : "Open in my email app opens a new email with the message filled in."}</p>
      <p class="msg bad" id="em-msg" style="margin:0"></p>
      <div class="form-foot" style="margin:0">
        ${canShare ? `<button class="btn" data-act="ord-em-share" data-id="${o.id}">Share with the PDF attached</button>` : ""}
        <button class="btn primary" data-act="ord-em-open" data-id="${o.id}">Open in my email app</button></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
  $("#em-to").focus();
}
async function ordEmailSend(id, share){
  const o = ordById(id), f = emailFields(); if (!o || !f) return;
  if (share){
    const r = await ordPdfBlob(id); if (!r) return;
    try { await navigator.share({files:[new File([r.blob], r.name, {type:"application/pdf"})], title:f.subject, text:f.body}); }
    catch(err){ if (err && err.name === "AbortError"){ setStatus("Sharing cancelled"); return; } setStatus("Couldn’t share the PDF. Use Open in my email app instead.", true); return; }
    o.emailed = TODAY; persist(); closeDlg("#ledger"); render(); setStatus("Shared. The recipient’s address isn’t passed along, so check it in your email app before sending."); return;
  }
  if (downloads){
    const r = await ordPdfBlob(id); if (!r) return;
    const res = await saveFile(r.name, r.blob);
    if (res === "failed") return;
    if (res === "declined"){ setStatus("Download cancelled"); return; }
  }
  o.emailed = TODAY; persist(); closeDlg("#ledger"); render();
  setStatus(downloads ? "Opened a new email. Attach the downloaded PDF, then send it." : "Opened a new email");
  emailLaunch(mailtoUrl(f));
}
