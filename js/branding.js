"use strict";
/* ---------- Invoice styling: logo, brand colour, footer note and which columns invoices show ----------
   books.brand {logo (PNG data URL, downscaled), lw, lh (its size in pixels), color ("#rrggbb"), note (printed under the totals),
   acct, loc, dept, entry (false hides that column or line on invoice, bill and credit note PDFs)}.
   Every PDF (invoices, statements, quotes and orders, remittances) draws its heading with pdfBrandHead and its colours from
   brandAcc and brandTint. */
const BRAND_DEF = "#1c6a4d";
const brand = () => (books && books.brand) || {};
function hexRgb(h){ const m = /^#?([0-9a-f]{6})$/i.exec(String(h || "")); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; }
const brandAcc = () => hexRgb(brand().color) || [28,106,77];
// The light fill behind table headings: the brand colour at 11% on white.
const brandTint = () => brandAcc().map(c => Math.round(255 - (255 - c) * 0.11));
const brandCols = () => { const b = brand(); return {acct:b.acct !== false, loc:b.loc !== false, dept:b.dept !== false, entry:b.entry !== false}; };
// Draws the logo (up to 150 by 40 points) and the company name beside it, with the baseline at y.
function pdfBrandHead(doc, M, y){
  const b = brand(); let x = M;
  if (b.logo && b.lw && b.lh){
    const s = Math.min(150 / b.lw, 40 / b.lh), w = b.lw * s, h = b.lh * s;
    try { doc.addImage(b.logo, "PNG", M, y - Math.min(h, 40) + 6, w, h); x = M + w + 10; } catch(e){ x = M; }
  }
  doc.setFont("helvetica","bold"); doc.setFontSize(16);
  doc.text(pdfText(books.company), x, y);
}
// The footer note under an invoice's totals; returns the new y.
function pdfBrandNote(doc, M, W, y, muted){
  const n = String(brand().note || "").trim(); if (!n) return y;
  doc.setFont("helvetica","normal"); doc.setFontSize(9); doc.setTextColor(...muted);
  const ls = doc.splitTextToSize(pdfText(n), W - 2 * M);
  if (y + ls.length * 12 > 735){ doc.addPage(); y = 72; }
  doc.text(ls, M, y + 10); return y + 10 + ls.length * 12;
}
function brandSet(k, v){ const b = books.brand || (books.brand = {}); if (v === "" || v == null) delete b[k]; else b[k] = v; if (!Object.keys(b).length) delete books.brand; }
// Reads an image file, shrinks it to fit 400 by 160 pixels and keeps it as a PNG.
function brandLogo(file){
  if (!file) return;
  if (!/^image\//.test(file.type)){ ui.brandMsg = "Choose an image file, such as a PNG or JPEG."; render(); return; }
  const rd = new FileReader();
  rd.onload = () => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 400 / img.width, 160 / img.height), w = Math.max(1, Math.round(img.width * s)), h = Math.max(1, Math.round(img.height * s));
      const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(img, 0, 0, w, h);
      brandSet("logo", c.toDataURL("image/png")); brandSet("lw", w); brandSet("lh", h);
      ui.brandMsg = ""; persist(); render();
    };
    img.onerror = () => { ui.brandMsg = "That image couldn’t be read. Try a PNG or JPEG."; render(); };
    img.src = rd.result;
  };
  rd.readAsDataURL(file);
}
function brandPanel(){
  const b = brand(), c = brandCols(), last = [...books.entries].reverse().find(e => e.inv && e.inv.kind === "ar");
  const box = (k, t) => `<label class="inline check"><input type="checkbox" data-brand-col="${k}" ${c[k] ? "checked" : ""}> ${t}</label>`;
  return `<section class="panel stack" id="brand-panel"><h2>Invoice styling</h2>
    <p class="hint" style="margin:0">Your logo and colour on invoice, credit note, statement, quote, order and remittance PDFs.</p>
    <div class="row brand-logo">${b.logo ? `<img src="${esc(b.logo)}" alt="Logo" style="max-height:48px;max-width:180px">` : `<span class="hint">No logo</span>`}
      <label class="btn">${b.logo ? "Change logo" : "Upload logo"}<input type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" data-brand-logo></label>
      ${b.logo ? `<button class="btn" data-act="brand-logo-rm">Remove</button>` : ""}</div>
    <div class="row"><label class="inline">Brand colour <input type="color" data-brand="color" value="${esc(b.color || BRAND_DEF)}"></label>
      ${b.color && b.color !== BRAND_DEF ? `<button class="btn mini-btn" data-act="brand-color-rm">Use the standard green</button>` : ""}</div>
    <div class="stack" style="gap:4px"><span class="lbl">Show on invoices and bills</span>
      <div class="row">${box("acct", "Account")}${box("loc", "Location")}${box("dept", "Department")}${box("entry", "Entry number")}</div></div>
    <label>Note under the totals<textarea data-brand="note" rows="2" placeholder="For example, payment instructions or a thank-you">${esc(b.note || "")}</textarea></label>
    ${ui.brandMsg ? `<p class="msg bad" style="margin:0">${esc(ui.brandMsg)}</p>` : ""}
    ${last && downloads ? `<div class="row"><button class="btn" data-act="pdf" data-id="${last.id}">Preview with invoice ${esc(last.inv.no)}</button></div>` : ""}
  </section>`;
}
