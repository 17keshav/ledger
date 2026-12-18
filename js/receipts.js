"use strict";
/* ---------- Receipt capture (Create, Receipts) ----------
   Snap or upload receipt photos. Each is shrunk to 1600 pixels and kept in this browser's IndexedDB ("ledger-receipts", store
   "img", key lsKey|id), and in Dropbox at /receipts/<id>.jpg when Dropbox sync is connected, so other browsers can open it.
   books.receipts [{id, at, name, st "reading"|"new"|"failed", vendor (party id or a new name), date, amt (cents), a (account), text?}]:
   text recognition (Tesseract.js, loaded from a CDN when first needed) guesses the vendor, date and total (rcptParse).
   "Make a bill" opens the bills form filled in; "Record as paid" posts an expense paid from a bank or card account. Either way
   the entry keeps e.rcpt (the receipt id), shown as "View receipt" on the forms; a receipt is done while such an entry exists. */
const receipts = () => books.receipts || (books.receipts = []);
const rcptKey = id => `${lsKey}|${id}`;
const rcptPath = id => `/receipts/${id}.jpg`;
let rcptDbP = null;
function rcptDb(){
  if (!window.indexedDB) return Promise.reject(new Error("no IndexedDB"));
  return rcptDbP || (rcptDbP = new Promise((ok, no) => { const r = indexedDB.open("ledger-receipts", 1); r.onupgradeneeded = () => r.result.createObjectStore("img"); r.onsuccess = () => ok(r.result); r.onerror = () => { rcptDbP = null; no(r.error); }; }));
}
async function rcptPut(id, blob){ const db = await rcptDb(); return new Promise((ok, no) => { const tx = db.transaction("img", "readwrite"); tx.objectStore("img").put(blob, rcptKey(id)); tx.oncomplete = ok; tx.onerror = () => no(tx.error); }); }
async function rcptGetLocal(id){ try { const db = await rcptDb(); return await new Promise((ok, no) => { const r = db.transaction("img").objectStore("img").get(rcptKey(id)); r.onsuccess = () => ok(r.result || null); r.onerror = () => no(r.error); }); } catch(e){ return null; } }
async function rcptDelLocal(id){ try { const db = await rcptDb(); db.transaction("img", "readwrite").objectStore("img").delete(rcptKey(id)); } catch(e){} }
// The image: from this browser, or else from Dropbox (and kept here for next time).
async function rcptGet(id){
  let b = await rcptGetLocal(id); if (b) return b;
  if (typeof dbxOn === "function" && dbxOn()){
    try { const r = await dbxQueue(() => dbxAuthFetch(DBX_CONTENT + "/2/files/download", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path:rcptPath(id)})}}));
      if (r.ok){ b = await r.blob(); rcptPut(id, b).catch(() => {}); return b; } } catch(e){}
  }
  return null;
}
function rcptShrink(file){
  return new Promise((ok, no) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => { const s = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => b ? ok(b) : no(new Error("encode")), "image/jpeg", 0.82); };
    img.onerror = () => { URL.revokeObjectURL(url); no(new Error("read")); };
    img.src = url;
  });
}
async function rcptAdd(files){
  const list = [...(files || [])].filter(f => /^image\//.test(f.type)); if (!list.length){ ui.rcptMsg = "Choose photos or images of receipts (JPEG, PNG or HEIC is turned into JPEG when the browser can read it)."; render(); return; }
  try { await rcptDb(); } catch(e){ ui.rcptMsg = "Receipts are kept in this browser’s storage, which isn’t available on this page. Open the app from the website or a local web server."; render(); return; }
  const added = [];
  for (const f of list){
    let blob; try { blob = await rcptShrink(f); } catch(e){ ui.rcptMsg = `${f.name} couldn’t be read as an image.`; continue; }
    const r = {id:"r" + uid(), at:TODAY, name:f.name || "Receipt", st:"reading", vendor:"", date:"", amt:0, a:""};
    await rcptPut(r.id, blob); receipts().push(r); added.push([r, blob]);
    if (dbxOn()) dbxQueue(() => dbxAuthFetch(DBX_CONTENT + "/2/files/upload", {method:"POST", headers:{"Dropbox-API-Arg":JSON.stringify({path:rcptPath(r.id), mode:{".tag":"overwrite"}, autorename:false, mute:true}), "Content-Type":"application/octet-stream"}, body:blob})).catch(() => {});
  }
  if (!added.length){ render(); return; }
  ui.rcptMsg = ""; persist(); render();
  for (const [r, blob] of added) await rcptRead(r, blob);
}
let rcptWorker = null;
async function rcptRead(r, blob){
  try {
    const T = await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js", () => window.Tesseract);
    if (!rcptWorker) rcptWorker = T.createWorker("eng");
    const w = await rcptWorker, res = await w.recognize(blob), text = (res && res.data && res.data.text) || "";
    Object.assign(r, rcptParse(text), {text:text.slice(0, 4000), st:"new"});
  } catch(e){ console.error(e); r.st = "failed"; }
  const x = receipts().find(y => y.id === r.id); if (!x) return;
  persist(); if (ui.view === "receipts") render();
}
// Guesses {vendor, date, amt, a} from the recognised text.
function rcptParse(text){
  const lines = String(text || "").split(/\r?\n/).map(s => s.trim()).filter(Boolean), out = {};
  const num = s => { const m = String(s).replace(/\s/g, "").match(/\d{1,3}(?:[,.]\d{3})*[.,]\d{2}(?!\d)/g); return m ? m.map(v => Math.round(parseFloat(v.replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".")) * 100)) : []; };
  const tot = lines.filter(l => /\b(grand\s*total|amount\s*due|balance\s*due|total\s*due|total)\b/i.test(l) && !/sub\s*-?\s*total|tax|savings|discount|items?\s+total/i.test(l));
  for (const l of [...tot].reverse()){ const v = num(l); if (v.length){ out.amt = v[v.length - 1]; break; } }
  if (!out.amt){ const all = lines.flatMap(num).filter(v => v > 0 && v < 10000000); if (all.length) out.amt = Math.max(...all); }
  const MON = {jan:1, feb:2, mar:3, apr:4, may:5, jun:6, jul:7, aug:8, sep:9, oct:10, nov:11, dec:12}, pad = n => String(n).padStart(2, "0");
  const ok = (y, m, d) => { if (y < 100) y += 2000; if (m < 1 || m > 12 || d < 1 || d > 31) return ""; const iso = `${y}-${pad(m)}-${pad(d)}`; return iso <= addDays(TODAY, 1) && iso >= addDays(TODAY, -800) ? iso : ""; };
  const blob = lines.join(" ");
  let m;
  for (const re of [/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g]) while (!out.date && (m = re.exec(blob))) out.date = ok(+m[1], +m[2], +m[3]);
  const us = /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/g; while (!out.date && (m = us.exec(blob))) out.date = ok(+m[3], +m[1], +m[2]) || ok(+m[3], +m[2], +m[1]);
  const mon = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})\b/gi; while (!out.date && (m = mon.exec(blob))) out.date = ok(+m[3], MON[m[1].toLowerCase()], +m[2]);
  const mon2 = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{2,4})\b/gi; while (!out.date && (m = mon2.exec(blob))) out.date = ok(+m[3], MON[m[2].toLowerCase()], +m[1]);
  // A vendor already in the books whose name appears in the text, longest first; else the first line that looks like a name.
  const low = blob.toLowerCase(), known = partiesOf("vendor").filter(p => p.name.length >= 3 && low.includes(p.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0];
  if (known){ out.vendor = known.id; const a = rcptLastAcct(known.id); if (a) out.a = a; }
  else { const first = lines.find(l => /[a-z]{3}/i.test(l) && !/receipt|invoice|tel|phone|www|http|@|\d{3}[-.\s]\d{3}/i.test(l) && l.length <= 40); if (first) out.vendor = first.replace(/[^\w&'’.,\- ]+/g, "").replace(/\s+/g, " ").trim(); }
  return out;
}
// The expense account used last on a bill from this vendor.
function rcptLastAcct(pid){
  for (let i = books.entries.length - 1; i >= 0; i--){ const e = books.entries[i]; if (!e.inv || e.inv.kind !== "ap" || !e.lines.some(l => l.p === pid && subOf(l.a) === "ap")) continue;
    const l = e.lines.find(x => !subOf(x.a) && !x.tx && !x.auto && acctById(x.a) && CATS[acctById(x.a).cat].t === "expense"); if (l) return l.a; }
  return "";
}
const rcptEntry = id => books.entries.find(e => e.rcpt === id);
function rcptProblem(r, paid){
  if (!r.vendor) return "Choose the vendor.";
  if (!partyById(r.vendor) && !partiesOf("vendor").some(x => keyOf(x.name) === keyOf(r.vendor))) return partyMissing("vendor", r.vendor);
  if (!r.date) return "Enter the receipt’s date.";
  if (!r.amt || r.amt <= 0) return "Enter the total.";
  if (!acctById(r.a)) return "Choose the expense account.";
  if (paid){ if (isLocked(r.date)) return lockErr(r.date); if (!acctById(r.paid)) return "Choose the account it was paid from."; }
  return "";
}
function rcptBill(id){
  const r = receipts().find(x => x.id === id); if (!r || rcptProblem(r)) return;
  const pid = partyById(r.vendor) ? r.vendor : "";
  ui.doc = newDoc("ap", pid); const D = ui.doc;
  if (!pid){ const ex = partiesOf("vendor").find(x => keyOf(x.name) === keyOf(r.vendor)); if (ex) D.party = ex.id; else { D.party = "__missing"; D.np = r.vendor; } }
  D.date = r.date; D.no = "R-" + id.slice(-6).toUpperCase(); D.rcpt = id; D.memo = "";
  Object.assign(D.lines[0], {a:r.a, desc:"Receipt", q:"1", p:centsToInput(r.amt)});
  ui.docDone = "Check the bill made from the receipt, then save it.";
  go("documents");
}
function rcptPaid(id){
  const r = receipts().find(x => x.id === id); if (!r) return;
  const why = rcptProblem(r, true); if (why){ ui.rcptMsg = why; render(); return; }
  let p = partyById(r.vendor);
  if (!p){ p = books.parties.find(x => x.kind === "vendor" && keyOf(x.name) === keyOf(r.vendor)) || null; if (!p){ ui.rcptMsg = partyMissing("vendor", r.vendor); render(); return; } r.vendor = p.id; }
  const d = bkDefaultDims(), loc = onlyId(books.locations) || d.loc, dept = onlyId(books.departments) || d.dept;
  const e = {id:uid(), no:nextJeNo(), date:r.date, memo:`Receipt, ${p.name}`, rcpt:id, lines:[{a:r.a, d:r.amt, c:0, loc, dept, p:p.id}, {a:r.paid, d:0, c:r.amt, loc, dept}]};
  books.entries.push(e); sortEntries(books.entries);
  ui.rcptMsg = `Recorded ${NF.format(r.amt / 100)} paid to ${p.name} from ${acctLabel(acctById(r.paid))}, as ${e.no}.`;
  persist(); render();
}
function rcptDel(id){
  if (rcptEntry(id)) return;
  books.receipts = receipts().filter(x => x.id !== id); rcptDelLocal(id);
  if (dbxOn()) dbxQueue(() => dbxRpc("/2/files/delete_v2", {path:rcptPath(id)})).catch(() => {});
  persist(); render();
}
async function rcptView(id){
  const w = window.open("", "_blank"); const b = await rcptGet(id);
  if (!b){ if (w) w.close(); setStatus("That receipt’s image isn’t in this browser" + (dbxOn() ? " or in Dropbox" : "") + ".", true); return; }
  const url = URL.createObjectURL(b); if (w) w.location = url; else location.href = url;
}
const rcptLink = id => `<button class="linkish" data-act="rcpt-view" data-id="${esc(id)}">View receipt</button>`;
async function rcptThumbs(){
  for (const img of document.querySelectorAll("img[data-rcpt-img]")){ if (img.src) continue; const b = await rcptGet(img.dataset.rcptImg); if (b && img.isConnected) img.src = URL.createObjectURL(b); }
}
function renderReceipts(){
  const list = receipts().slice().reverse(), vendors = partiesOf("vendor"), exp = postable().filter(a => CATS[a.cat].t === "expense" || baseCat(a.cat) === "asset-inv" || baseCat(a.cat) === "asset-op");
  const paidFrom = postable().filter(a => (baseCat(a.cat) === "asset-cash" && !a.uf) || (CATS[a.cat].t === "liability" && !a.sub && !a.ic && !a.pp));
  const open = list.filter(r => !rcptEntry(r.id)), done = list.filter(r => rcptEntry(r.id));
  setTimeout(rcptThumbs, 0);
  const card = r => { const e = rcptEntry(r.id), why = rcptProblem(r), known = partyById(r.vendor);
    return `<div class="rcpt-card">
      <button class="rcpt-thumb" data-act="rcpt-view" data-id="${r.id}" title="Open the receipt"><img data-rcpt-img="${r.id}" alt="Receipt ${esc(r.name)}"></button>
      <div class="stack" style="gap:8px;flex:1;min-width:0">
        <div class="ent-head"><strong>${esc(known ? known.name : r.vendor || r.name)}</strong>${r.st === "reading" ? stPill("Reading…", "muted") : r.st === "failed" ? stPill("Couldn’t read it", "warn") : e ? stPill(`${e.inv ? `Bill ${e.inv.no}` : e.no}`, "ok") : stPill("To record", "warn")}</div>
        ${e ? `<p class="hint" style="margin:0">${fmtDate(e.date)}, ${money(entryAmt(e))}. <button class="linkish" data-act="edit" data-id="${e.id}">Open the entry</button></p>` : `
        <div class="fields hdr rcpt-fields">
          <label><span class="lbl">Vendor${REQ}</span><select data-rc="vendor" data-id="${r.id}"><option value="">Choose</option>${!known && r.vendor ? `<option value="${esc(r.vendor)}" selected>Read as ${esc(r.vendor)} (not a vendor yet)</option>` : ""}${vendors.filter(v => !v.inactive || v.id === r.vendor).map(v => `<option value="${v.id}" ${v.id === r.vendor ? "selected" : ""}>${esc(v.name)}</option>`).join("")}</select></label>
          <label><span class="lbl">Date${REQ}</span>${dateBox(`data-rc="date" data-id="${r.id}"`, r.date)}</label>
          <label><span class="lbl">Total${REQ}</span><input class="amt" data-rc="amt" data-id="${r.id}" inputmode="decimal" value="${r.amt ? centsToInput(r.amt) : ""}"></label>
          <label><span class="lbl">Expense account${REQ}</span><select data-rc="a" data-id="${r.id}"><option value="">Choose</option>${exp.map(a => `<option value="${a.id}" ${a.id === r.a ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
          <label>Paid from<select data-rc="paid" data-id="${r.id}"><option value="">Not paid yet (make a bill)</option>${paidFrom.map(a => `<option value="${a.id}" ${a.id === r.paid ? "selected" : ""}>${esc(acctLabel(a))}</option>`).join("")}</select></label>
        </div>
        <div class="form-foot"><span class="msg ${why ? "bad" : ""}">${esc(r.st === "reading" ? "Reading the receipt…" : why || "Ready.")}</span>
          <button class="btn danger" data-act="rcpt-del" data-id="${r.id}" title="Click twice to delete">Delete</button>
          ${r.paid ? `<button class="btn primary" data-act="rcpt-paid" data-id="${r.id}" ${rcptProblem(r, true) ? "disabled" : ""}>Record as paid</button>` : `<button class="btn primary" data-act="rcpt-bill" data-id="${r.id}" ${why ? "disabled" : ""}>Make a bill</button>`}</div>`}
      </div></div>`; };
  return `<div class="stack">
    ${ui.rcptMsg ? `<p class="msg ${/^Recorded/.test(ui.rcptMsg) ? "ok" : "bad"}" style="margin:0">${esc(ui.rcptMsg)}</p>` : ""}
    <section class="panel stack"><h2>To record <span class="hint">(${open.length})</span></h2>
      <p class="hint" style="margin:0">Take a photo of a receipt, or upload images. The vendor, date and total are read from the picture: check them, choose the expense account, then make a bill (to pay later) or record it as already paid. The picture stays with the entry. Photos are kept in this browser${dbxOn() ? " and in your Dropbox" : "; connect Dropbox sync to open them in other browsers too"}.</p>
      <div class="row"><label class="btn">Take a photo<input type="file" hidden accept="image/*" capture="environment" data-rcpt-file></label><label class="btn">Upload images<input type="file" hidden multiple accept="image/*" data-rcpt-file></label></div>
      ${open.length ? open.map(card).join("") : `<p class="hint" style="margin:0">Nothing waiting.</p>`}
    </section>
    ${done.length ? `<section class="panel stack"><h2>Recorded <span class="hint">(${done.length})</span></h2>${done.slice(0, 30).map(card).join("")}</section>` : ""}
  </div>`;
}
function rcptInput(t){
  const r = receipts().find(x => x.id === t.dataset.id); if (!r) return;
  const k = t.dataset.rc;
  if (k === "amt"){ const v = parseAmt(t.value); r.amt = isNaN(v) ? 0 : v; }
  else if (k === "newv"){ const v = t.value.trim(); if (!v) return; const ex = partiesOf("vendor").find(p => keyOf(p.name) === keyOf(v)); r.vendor = ex ? ex.id : v; if (ex && !r.a) r.a = rcptLastAcct(ex.id); }
  else if (k === "vendor"){ r.vendor = t.value; if (partyById(t.value) && !r.a) r.a = rcptLastAcct(t.value); }
  else r[k] = t.value;
  ui.rcptMsg = ""; persist(); render();
}
