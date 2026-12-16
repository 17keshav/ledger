"use strict";
/* ---------- Reversing entries ----------
   A reversal is the mirror image of an entry: every debit becomes a credit and every credit a debit, so the two net to nothing.
   The reversal carries revOf (the id of the entry it reverses). Journal entries can also reverse automatically on a chosen date
   (usually the first day of the next period, for accruals); those reversals also carry revAuto and follow the original when it
   is edited or deleted. Reversing an invoice or bill settles it: its receivables or payables lines name the document, so aging
   treats the reversal as applied to it. Entries with stock movements can't be reversed this way; credit notes and vendor
   returns put stock back at the right cost. */
const revOfEntry = e => e && e.revOf ? books.entries.find(x => x.id === e.revOf) : null;
const reversalsOf = id => books.entries.filter(x => x.revOf === id);
const autoRevOf = id => books.entries.find(x => x.revOf === id && x.revAuto);
// Why an entry can't be reversed, or "".
function revProblem(e){
  if (!e) return "That entry no longer exists.";
  if (e.revOf) return `${e.no} is itself a reversal. To undo it, delete it instead.`;
  const r = reversalsOf(e.id)[0]; if (r) return `${e.no} was already reversed by ${r.no}.`;
  if (e.lines.some(l => l.item || l.auto)) return `${e.no} moves stock, so it can’t be reversed with a mirror-image entry. ${e.inv && e.inv.kind === "ar" ? "Use a customer credit note to take the items back." : e.inv ? "Use a vendor return to send the items back." : "Edit or delete it instead."}`;
  return "";
}
function revLines(e){
  const k = e.inv ? e.inv.kind : "";
  return e.lines.map(l => {
    const o = {...l, d:l.c, c:l.d};
    if (k && subOf(l.a) === k) o.inv = e.inv.no;
    return o;
  });
}
const revMemo = e => `Reversal of ${e.no}${e.inv ? ` (${e.inv.kind === "ar" ? "invoice" : "bill"} ${e.inv.no})` : e.cn ? ` (${e.cn.kind === "ar" ? "credit note" : "vendor return"} ${e.cn.no})` : ""}${e.memo ? ": " + e.memo : ""}`;
function makeReversal(e, date, auto, keep){
  return {id:keep ? keep.id : uid(), no:keep ? keep.no : nextJeNo(), date, memo:revMemo(e), lines:revLines(e), revOf:e.id, ...(auto ? {revAuto:true} : {})};
}
// After a journal entry is saved: create, move or remove its automatic reversal. on is a date or "".
function syncAutoRev(e, on){
  const cur = autoRevOf(e.id);
  if (!on){ if (cur) books.entries = books.entries.filter(x => x !== cur); return; }
  const r = makeReversal(e, on, true, cur);
  if (cur) books.entries[books.entries.indexOf(cur)] = r; else books.entries.push(r);
  sortEntries(books.entries);
}
// Checks for the journal form's "Reverse automatically" box: a message, or "".
function autoRevErr(d){
  if (d.type !== "je" || !d.autoRev || d.revOf) return "";
  if (!d.revOn) return "Pick the date to reverse this entry on.";
  if (d.date && d.revOn <= d.date) return "The reversal date must be after the entry date.";
  const cur = d.id ? autoRevOf(d.id) : null;
  const lk = lockErr(d.revOn, cur ? cur.date : ""); if (lk) return lk;
  if (d.lines.some(l => l.item || l.auto) || (d.items || []).some(r => r.t)) return "Entries that move stock can’t be reversed automatically. Untick Reverse automatically.";
  return "";
}
const nextPeriodStart = iso => { try { return addDays(monthAt(iso).m.end, 1); } catch(_){ return addDays(iso, 1); } };
function revBlock(d){
  if (d.type !== "je") return "";
  if (d.revOf){ const o = books.entries.find(x => x.id === d.revOf);
    return `<p class="hint rev-note">This entry reverses ${esc(o ? o.no : "an entry that was deleted")}.${d.revAuto && o ? ` It was made automatically, so it’s rewritten whenever ${esc(o.no)} is saved again.` : ""}</p>`; }
  return `<div class="rev-row"><label class="inline"><input type="checkbox" data-f-autorev ${d.autoRev ? "checked" : ""}> Reverse automatically on</label>
    ${dateBox(`data-f="revOn" aria-label="Date to reverse this entry on"`, d.revOn || nextPeriodStart(d.date || TODAY))}
    <span class="hint">For accruals: the mirror-image entry is posted on this date, usually the first day of the next period.</span></div>`;
}
// Pills shown on entries in lists.
function revPills(e){
  const o = revOfEntry(e), by = reversalsOf(e.id);
  return (o ? ` <span class="pill" title="${esc(o.memo || "")}">Reverses ${esc(o.no)}</span>` : e.revOf ? ` <span class="pill">Reversal</span>` : "")
    + by.map(r => ` <span class="pill rev-pill" title="${esc(fmtDate(r.date))}">${r.revAuto && r.date > TODAY ? "Reverses" : "Reversed"} ${r.revAuto && r.date > TODAY ? "on " + esc(fmtDate(r.date, true)) : "by " + esc(r.no)}</span>`).join("");
}
const revButton = (e, cls = "btn") => !e.revOf && !reversalsOf(e.id).length && !e.lines.some(l => l.item || l.auto) ? `<button class="${cls}" data-act="rev-open" data-id="${e.id}" title="Post a mirror-image entry that cancels this one">Reverse</button>` : "";
function openReverse(id){
  const e = books.entries.find(x => x.id === id), why = revProblem(e);
  if (why){ showNotice("This entry can’t be reversed", why); return; }
  const def = e.date > TODAY ? e.date : TODAY, DD = e.inv || e.cn;
  const what = e.inv ? `${e.inv.kind === "ar" ? "invoice" : "bill"} ${e.inv.no}` : e.cn ? `${e.cn.kind === "ar" ? "credit note" : "vendor return"} ${e.cn.no}` : `entry ${e.no}`;
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>Reverse ${esc(DD ? DD.no : e.no)}</h2><button class="btn" data-act="close-ledger">Close</button></div>
    <div class="dlg-body stack dlg-form">
      <p style="margin:0">This posts a new journal entry with every debit and credit of ${esc(what)} swapped, so the two cancel out. ${esc(e.no)} stays in the books, and both show in the audit log.${e.inv ? ` The ${e.inv.kind === "ar" ? "invoice" : "bill"} is marked as settled by the reversal.` : ""}</p>
      ${e.inv ? `<p class="hint" style="margin:0">To cancel only part of it, use a ${e.inv.kind === "ar" ? "customer credit note" : "vendor return"} instead.</p>` : ""}
      <label style="max-width:240px"><span class="lbl">Reversal date${REQ}</span>${dateBox(`id="rev-date"`, def)}</label>
      <p class="hint" style="margin:0">${esc(e.no)} is dated ${esc(fmtDate(e.date))}. Use the same date to cancel it as if it never happened, or a later date to reverse it from then on.</p>
      <p class="msg bad" id="rev-msg" style="margin:0"></p>
      <div class="form-foot" style="margin:0"><button class="btn" data-act="close-ledger">Cancel</button><button class="btn primary" data-act="rev-post" data-id="${e.id}">Post the reversal</button></div>
    </div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
function postReverse(id){
  const e = books.entries.find(x => x.id === id), msg = $("#rev-msg"), date = ($("#rev-date") || {}).value || "";
  const why = revProblem(e); if (why){ msg.textContent = why; return; }
  if (!date){ msg.textContent = "Pick the date to post the reversal on."; return; }
  if (date < e.date){ msg.textContent = `The reversal can’t be dated before ${e.no} (${fmtDate(e.date)}).`; return; }
  const lk = lockErr(date); if (lk){ msg.textContent = lk; return; }
  const r = makeReversal(e, date, false);
  books.entries.push(r); sortEntries(books.entries);
  if (ui.draft && ui.draft.id === e.id){ dropDraft(); ui.draft = null; }
  ui.flashId = r.id; ui.notice = `Posted ${r.no}, the reversal of ${e.no}.`;
  closeDlg("#ledger"); persist(); render(); setStatus(`Posted ${r.no}`);
}
