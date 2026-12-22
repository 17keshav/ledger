"use strict";
/* ---------- Two-step confirm for destructive buttons ---------- */
function armed(btn){
  if (btn.dataset.armed) return true;
  const label = btn.textContent;
  btn.dataset.armed = "1"; btn.classList.add("armed"); btn.textContent = "Click again to confirm";
  setTimeout(() => { if (btn.isConnected){ delete btn.dataset.armed; btn.classList.remove("armed"); btn.textContent = label; } }, 3500);
  return false;
}

/* ---------- Events ---------- */
const closeDlg = sel => { const d = $(sel); if (d.open){ d.close ? d.close() : d.removeAttribute("open"); } };
// A message that needs reading before going on, shown in the shared dialog with a Close button.
function showNotice(title, text){
  const dlg = $("#ledger");
  dlg.innerHTML = `<div class="dlg-head"><h2>${esc(title)}</h2><button class="btn" data-act="close-ledger">Close</button></div><div style="padding:16px 20px 20px"><p style="margin:0">${esc(text)}</p></div>`;
  if (!dlg.open){ if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", ""); }
}
function glSet(patch){ Object.assign(glState(), patch); render(); }
document.addEventListener("click", ev => {
  // Remember whether a folding section is open, so redrawing the page doesn't fold it again.
  const fs = ev.target.closest("details.fold[data-fold] > summary"); if (fs) (ui.folds ||= {})[fs.parentElement.dataset.fold] = !fs.parentElement.open;
  const b = ev.target.closest("[data-act]"); if (!b) return;
  const act = b.dataset.act;
  // An item in a row menu closes the menu once it has run, unless it is waiting for a second click to confirm.
  // Actions in the invoice preview that open another page close the preview first.
  if (b.closest("#dv-acts") && ["rec-new", "rev-open"].includes(act)) closeDlg("#ledger");
  if (b.closest("#po-acts") && ["ord-convert", "ord-edit"].includes(act)) closeDlg("#ledger");
  const rp = b.closest(".row-pop"); if (rp) setTimeout(() => { if (!b.dataset.armed && rp.isConnected && rp.matches(":popover-open")) rp.hidePopover(); }, 0);
  if (X.act[act]){ X.act[act](b, ev); return; }
  if (act === "fav-rep"){ favToggle(b.dataset.view); return; }
  if (act === "sv-open"){ const sv = (books.savedViews || []).find(x => x.id === b.dataset.id);
    if (sv && sv.view !== ui.view){ const lost = unsavedList(); if (lost.length && !b.dataset.sure){ closeTabMenus(); navOpen(false); leaveAsk(lost, `data-sv="${esc(b.dataset.id)}"`); return; } leaveModule(); }
    svOpen(b.dataset.id); return; }
  if (act === "nav-back"){ const lost = unsavedList(); if (lost.length) leaveAsk(lost, `data-back="1"`); else navBack(); return; }
  if (act === "leave-stay"){ closeDlg("#ledger"); return; }
  if (act === "leave-confirm"){ closeDlg("#ledger");
    if (b.dataset.back){ navBack(); return; }
    if (b.dataset.sv){ const sv = (books.savedViews || []).find(x => x.id === b.dataset.sv); if (sv && sv.view !== ui.view) leaveModule(); svOpen(b.dataset.sv); }
    else { const [v, sub] = b.dataset.view.split(":"); ui.addingCompany = false; leaveModule(); if (isReport(v)) reportDefaults(); pageSub(v, sub); go(v); }
    return; }
  if (act === "j-new"){ const keep = ui.draft && ui.draft.blank ? ui.draft.date : ""; dropDraft(); ui.draft = newDraft(); if (keep) ui.draft.date = keep; render(); foFocus("#entry-form"); return; }
  if (act === "j-open"){ closeTabMenus(); navOpen(false); jOpen(); return; }
  if (act === "item-new"){ const S = invState(); S.tab = "items"; S.msg = ""; S.done = ""; ui.itemCopy = ""; foSet("item", true); render(); foFocus("#item-add"); return; }
  if (act === "item-copy"){ itemCopy(b.dataset.id); return; }
  if (act === "item-cancel"){ ui.itemCopy = ""; foSet("item", false); render(); return; }
  if (act === "party-new"){ const sub = b.dataset.sub; ui.subView = {...(ui.subView || {}), [sub]:"parties"}; ui.partyMsg = null; ui.partyCopy = null; foSet("party-" + sub, true); render(); foFocus("#party-add"); return; }
  if (act === "age-drill"){ ageDrill(b.dataset.sub, b.dataset.id, b.dataset.b); return; }
  if (act === "party-copy"){ partyCopy(b.dataset.sub, b.dataset.id); return; }
  if (act === "party-cancel"){ ui.partyMsg = null; ui.partyCopy = null; foSet("party-" + b.dataset.sub, false); render(); return; }
  if (act === "cl-go"){ clGo(b.dataset.step); return; }
  if (act === "bank-tab"){ ui.bankTab = b.dataset.v || ""; render(); return; }
  if (act === "rec-open"){ ui.bankTab = "rec"; ui.rec = {acct:b.dataset.id, date:"", bal:"", ticked:[], msg:null}; go("bank-import"); return; }
  if (act === "rec-from-import"){ const B = bkState(); ui.rec = {acct:B.acct, date:B.endDate || B.fileEnd || "", bal:B.endBal || "", ticked:[], msg:null}; ui.bankTab = "rec"; render(); scrollTo(0, 0); return; }
  if (act === "rec-all" || act === "rec-none"){ const F = recFigures(); if (F) F.R.ticked = act === "rec-all" ? F.cand.map(c => c.e.id) : []; render(); return; }
  if (act === "rec-finish"){ recFinish(); return; }
  if (act === "rec-imported"){ const F = recFigures(); if (F){ const f = recImported(F.A); F.R.ticked = [...new Set([...F.R.ticked, ...F.cand.filter(c => f(c.e)).map(c => c.e.id)])]; } render(); return; }
  if (act === "dep-all" || act === "dep-none"){ const D = depState(); D.ticked = act === "dep-all" ? ufItems().map(x => x.e.id) : []; D.done = ""; render(); return; }
  if (act === "dep-save"){ depSave(); return; }
  if (act === "go-pay-ar"){ ui.subView = {...(ui.subView || {}), ar:"pay"}; go("receivables"); return; }
  if (act === "wo-open"){ closeDlg("#ledger"); woOpen(b.dataset.id); return; }
  if (act === "wo-cancel"){ ui.wo = null; render(); return; }
  if (act === "wo-save"){ woSave(); return; }
  if (act === "pp-open"){ closeDlg("#ledger"); ppOpen(b.dataset.kind, b.dataset.m, b.dataset.id || ""); return; }
  if (act === "pp-cancel"){ ui.pp = null; render(); return; }
  if (act === "pp-save"){ ppSave(); return; }
  if (act === "rat-csv"){ ratCsv(); return; }
  if (act === "prj-new"){ prjEdit(null); return; }
  if (act === "prj-edit"){ prjEdit(b.dataset.id); return; }
  if (act === "prj-cancel"){ prjState().form = null; render(); return; }
  if (act === "prj-save"){ prjSave(); return; }
  if (act === "prj-open"){ const P = prjState(); P.open = b.dataset.id; P.form = null; P.msg = ""; render(); foFocus("#prj-detail"); return; }
  if (act === "prj-close"){ prjState().open = ""; render(); return; }
  if (act === "prj-del"){ if (!armed(b)) return; prjDel(b.dataset.id); return; }
  if (act === "prj-inv"){ prjInvoice(b.dataset.id); return; }
  if (act === "pay-tab"){ const P = payState(); P.tab = b.dataset.v; P.msg = ""; render(); return; }
  if (act === "pay-emp-new"){ const P = payState(); P.tab = "emps"; P.form = empNew(); P.msg = ""; render(); foFocus("#emp-form"); return; }
  if (act === "pay-emp-edit"){ const P = payState(), x = empById(b.dataset.id); if (!x) return; P.tab = "emps"; P.form = empToForm(x); P.msg = ""; render(); foFocus("#emp-form"); return; }
  if (act === "pay-emp-cancel"){ payState().form = null; render(); return; }
  if (act === "pay-emp-off" || act === "pay-emp-on"){ empSetActive(b.dataset.id, act === "pay-emp-on"); return; }
  if (act === "pay-emp-del"){ if (!armed(b)) return; empDelete(b.dataset.id); return; }
  if (act === "pay-emp-save"){ empSave(); return; }
  if (act === "pay-run-new"){ const P = payState(); P.tab = "run"; P.run = payNewRun(); P.msg = ""; render(); return; }
  if (act === "pay-run-cancel"){ payState().run = null; render(); return; }
  if (act === "pay-run-post"){ payPost(); return; }
  if (act === "pay-liab-open"){ payState().liab = {date:TODAY, amt:centsToInput(payLiabBal(TODAY)), bank:(payAcct("bank") || {}).id || "", memo:"", msg:""}; render(); return; }
  if (act === "pay-liab-cancel"){ payState().liab = null; render(); return; }
  if (act === "pay-liab-post"){ payLiabPost(); return; }
  if (act === "pay-stub"){ payStubPdf(b.dataset.id, b.dataset.v || ""); return; }
  if (act === "pay-year-csv"){ payYearCsv(payState().year); return; }
  if (act === "rcpt-view"){ rcptView(b.dataset.id); return; }
  if (act === "rcpt-bill"){ rcptBill(b.dataset.id); return; }
  if (act === "rcpt-paid"){ rcptPaid(b.dataset.id); return; }
  if (act === "rcpt-del"){ if (!armed(b)) return; rcptDel(b.dataset.id); return; }
  if (act === "asm-del"){ if (!armed(b)) return; asmDel(b.dataset.id); return; }
  if (act && (act.startsWith("asm-") || act === "bld-post")){ asmAction(act, b); return; }
  if (act && act.startsWith("rem-")){ remAction(act, b); return; }
  if (act && act.startsWith("role-")){ if (act === "role-pin-clear" && !armed(b)) return; roleAction(act, b); return; }
  if (act === "rc-go"){ rcDo(); return; }
  if (act === "rc-all"){ const R = rcState(); if (R.off.size) R.off = new Set(); else R.off = new Set((rcRows() || []).map(r => r.key)); render(); return; }
  if (act === "mg-type"){ ui.mg = {type:b.dataset.v, from:"", into:"", msg:""}; render(); return; }
  if (act === "mg-pick"){ const M = mgState(); M.from = b.dataset.id; M.into = b.dataset.v; M.msg = ""; M.ok = false; render(); return; }
  if (act === "mg-go"){ if (!armed(b)) return; mgDo(); return; }
  if (act === "cr-sort"){ const C = crState(); if (C.sort === b.dataset.k) C.desc = !C.desc; else { C.sort = b.dataset.k; C.desc = false; } render(); return; }
  if (act === "cr-csv"){ crCsv(); return; }
  if (act === "brand-logo-rm"){ for (const k of ["logo", "lw", "lh"]) brandSet(k, ""); persist(); render(); return; }
  if (act === "brand-color-rm"){ brandSet("color", ""); persist(); render(); return; }
  if (act === "bx-add" || act === "bx-add-all"){ const D = ui.doc; if (!D) return; const keys = act === "bx-add" ? [b.dataset.id] : bxWaiting(D.party, D).map(w => w.key); bxAdd(D, keys); render(); return; }
  if (act === "cf-add"){ cfAdd(); return; }
  if (act === "cf-del"){ if (!armed(b)) return; cfDel(b.dataset.id); return; }
  if (act === "tm-new"){ const T = tmState(); T.form = tmNew(b.dataset.v || "time", T.f.p); T.msg = ""; render(); foFocus("#tm-form"); return; }
  if (act === "tm-edit"){ const T = tmState(), t = timeLog().find(x => x.id === b.dataset.id); if (!t) return; T.form = {id:t.id, date:t.date, p:t.p || "", prj:t.prj || "", kind:t.kind, qty:String(t.qty), rate:centsToInput(t.rate), desc:t.desc || "", bill:!!t.bill}; T.msg = ""; render(); foFocus("#tm-form"); return; }
  if (act === "tm-cancel"){ tmState().form = null; render(); return; }
  if (act === "tm-save"){ tmSave(); return; }
  if (act === "tm-del"){ if (!armed(b)) return; books.timeLog = timeLog().filter(x => x.id !== b.dataset.id); tmState().msg = "Deleted."; persist(); render(); return; }
  if (act === "tm-inv"){ tmInvoice(b.dataset.id); return; }
  if (act === "tm-post-open"){ const S = billSet(), m = postable().find(a => keyOf(a.name) === "mileage"); tmState().post = {date:TODAY, exp:acctById(S.mileExp) ? S.mileExp : m ? m.id : "", credit:"", msg:""}; render(); return; }
  if (act === "tm-post-cancel"){ tmState().post = null; render(); return; }
  if (act === "tm-post"){ tmPost(); return; }
  if (act === "dbx-connect"){ dbxConnect(); return; }
  if (act === "dbx-setup"){ ui.dbxWelcome = true; render(); return; }
  if (act === "dbx-sync"){ dbxState.err = ""; dbxQueue(dbxRunSync); render(); return; }
  if (act === "dbx-disconnect"){ if (!armed(b)) return; dbxDisconnect(); return; }
  if (act === "dbx-use-remote" || act === "dbx-keep-local"){ dbxResolve(act === "dbx-use-remote"); return; }
  if (act === "rat-pick"){ ratPick(b.dataset.k, +b.dataset.i); return; }
  if (act === "rat-step"){ if (ui.rat){ ui.rat.i += +b.dataset.v; render(); } return; }
  if (act === "rat-close"){ ui.rat = null; render(); return; }
  if (act === "rat-gl"){ ratGl(b.dataset.id, b.dataset.from, b.dataset.to); return; }
  if (act === "ver-save"){ verSaveNow(); return; }
  if (act === "ver-cmp"){ verCompare(b.dataset.id); return; }
  if (act === "ver-close"){ verState().sel = null; render(); return; }
  if (act === "ver-restore"){ if (!armed(b)) return; verRestore(); return; }
  if (act === "ver-dl"){ verDownload(b.dataset.id); return; }
  if (act === "ver-del"){ if (!armed(b)) return; const V = verState(); verDelete(b.dataset.id).then(() => { if (V.sel && V.sel.id === b.dataset.id) V.sel = null; V.list = null; V.msg = "Deleted the version."; render(); }); return; }
  if (act === "bp-all"){ const P = bpState(); for (const x of bpBills()) if ((!P.due || x.o.due <= P.due) && P.picks[x.key] === undefined) P.picks[x.key] = centsToInput(x.o.open); P.done = null; render(); return; }
  if (act === "bp-none"){ bpState().picks = {}; render(); return; }
  if (act === "bp-due"){ bpState().due = b.dataset.v || ""; render(); return; }
  if (act === "bp-save"){ bpSave(); return; }
  if (act === "remit-pdf"){ remitPdf((b.dataset.ids || b.dataset.id || "").split(",").filter(Boolean)); return; }
  if (act === "coll-all"){ ui.collAll = true; render(); return; }
  if (act === "coll-aging"){ ui.to = b.dataset.to; ui.preset = ""; ui.subView = {...(ui.subView || {}), ar:"overview"}; render(); scrollTo(0, 0); return; }
  if (act === "coll-stmt"){ stmtState().view = b.dataset.id; ui.subView = {...(ui.subView || {}), ar:"statements"}; render(); scrollTo(0, 0); return; }
  if (act === "rec-undo"){ if (!armed(b)) return; recUndo(b.dataset.id); return; }
  if (act === "hc-run"){ hcCache.key = ""; render(); setStatus("Checked the books"); return; }
  if (act === "hc-all"){ (ui.hc || (ui.hc = {all:{}})).all[b.dataset.id] = true; render(); return; }
  if (act === "hc-ignore" || act === "hc-unignore"){ hcIgnore(b.dataset.k, act === "hc-ignore"); return; }
  if (act === "hc-gl"){ const a = acctById(b.dataset.id); if (!a) return; ui.gl = {ids:[a.id], label:acctLabel(a), from:firstDate(), to:TODAY, q:"", back:""}; go("general-ledger"); return; }
  if (act === "cl-period"){ if (!b.dataset.end) return; clPeriod(); ui.close.end = b.dataset.end; ui.close.msg = null; render(); return; }
  if (act === "cl-edit"){ clPeriod(); ui.close.edit = !ui.close.edit; ui.close.adding = false; ui.close.msg = null; render(); return; }
  if (act === "cl-backup"){ doBackup(); return; }
  if (act === "cl-lock"){ clLockNow(); return; }
  if (act === "cl-hide" || act === "cl-del"){ clRemove(b.dataset.step); return; }
  if (act === "cl-restore"){ clEditSet(cs => { delete cs.hide; }); ui.close.msg = {text:"Put back the standard steps."}; persist(); render(); return; }
  if (act === "cl-add-open"){ Object.assign(ui.close, {adding:true, name:"", msg:null}); render(); const i = $('[data-cl="name"]'); if (i) i.focus(); return; }
  if (act === "cl-add-cancel"){ Object.assign(ui.close, {adding:false, name:"", msg:null}); render(); return; }
  if (act === "cl-add"){ clAdd(); return; }
  if (act === "sv-del"){ svDelete(b.dataset.id); return; }
  if (act === "svr-del"){ if (!armed(b)) return; svDelete(b.dataset.id); return; }
  if (act === "sv-update"){ svUpdate(b.dataset.id); return; }
  if (act === "sv-exp"){ svExport(b.dataset.id, b.dataset.i); return; }
  if (act === "sv-reset"){ svReset(b.dataset.v); return; }
  if (act === "sv-new"){ ui.svNew = {view:ui.view, name:svSuggest(ui.view)}; ui.svMsg = null; render(); svFocus(); return; }
  if (act === "sv-cancel"){ ui.svNew = null; render(); return; }
  if (act === "sv-save"){ svSave(); return; }

  if (act === "side-collapse"){ setSideMini(!sideMini()); return; }
  if (act === "nav-toggle"){ navOpen(!document.body.classList.contains("nav-open")); return; }
  if (act === "go"){ closeTabMenus(); navOpen(false);
    const [gv, gsub] = b.dataset.view.split(":");
    if (books && gv !== ui.view){ const lost = unsavedList(); if (lost.length){ leaveAsk(lost, `data-view="${esc(b.dataset.view)}"`); return; } }
    ui.addingCompany = false; if (books && gv !== ui.view) leaveModule();
    if (gsub){ if (books && isReport(gv)) reportDefaults(); pageSub(gv, gsub); go(gv); return; } if (books && isReport(b.dataset.view)) reportDefaults(); go(b.dataset.view); }
  else if (act === "home") homeGo(b.dataset.v);
  else if (act === "home-priv"){ const on = !homePrivate(); homePrivSet(on); render(); const f = document.querySelector('[data-act="home-priv"]'); if (f) f.focus(); setStatus(on ? "Amounts are hidden on Home." : "Amounts are showing on Home."); }
  else if (act === "exb-per"){ ui.exbPer = b.dataset.v; render(); const f = document.querySelector(`[data-act="exb-per"][data-v="${b.dataset.v}"]`); if (f) f.focus(); }
  else if (act === "exb-gl"){ const a = acctById(b.dataset.id); if (!a) return; ui.gl = {ids:[a.id], label:acctLabel(a), from:b.dataset.from, to:b.dataset.to, q:"", back:"home", restore:{loc:ui.loc, dept:ui.dept, cmp:ui.cmp}}; ui.loc = ""; ui.dept = ""; ui.cmp = ""; go("general-ledger"); }
  else if (act === "exb-dept"){ ui.from = b.dataset.from; ui.to = b.dataset.to; ui.preset = ""; ui.loc = ""; ui.cmp = ""; ui.dept = b.dataset.id || ""; savePeriod(); go("profit-and-loss"); }
  else if (act === "home-period"){ ui.from = b.dataset.from; ui.to = b.dataset.to; ui.preset = ""; savePeriod(); go("profit-and-loss"); }
  else if (act === "co-add"){ ui.addingCompany = true; ui.setup = null; render(); scrollTo(0, 0); }
  else if (act === "co-cancel"){ ui.addingCompany = false; ui.setup = null; render(); }
  else if (act === "co-open") switchCompany(b.dataset.id);
  else if (act === "co-remove"){ if (!armed(b)) return; removeCompany(b.dataset.id); }

  else if (act === "sample" && books && ui.addingCompany){ startNewCompany(sampleBooks()).then(() => { reportDefaults(); persist(); go("profit-and-loss"); render(); }); }
  else if (act === "sample" && !books){ startNewCompany(sampleBooks()).then(() => { reportDefaults(); persist(); go("profit-and-loss"); render(); }); }
  else if (act === "sample"){ if (b.hasAttribute("data-confirm") && !armed(b)) return; verTake("sample", "Before replacing with the sample company"); books = sampleBooks(); books.company = (coEntry() || {}).name || books.company; ui.draft = null; ui.calDraft = null; reportDefaults(); persist(); go("profit-and-loss"); }
  else if (act === "create") createCompany(!!b.dataset.import);
  else if (act === "cal-sunday"){ const s = (books && !ui.addingCompany) ? ui.calDraft : ui.setup; if (s && s.start) s.start = addDays(s.start, -DOW(s.start)); render(); }
  else if (act === "cal-save"){ const s = ui.calDraft; if (calProblem(s)) return; const lk = calLockErr(calFromDraft(s)); if (lk){ showNotice("The calendar wasn’t changed", lk); return; } books.calendar = calFromDraft(s); ui.calDraft = null; ui.calYear = ""; setPreset(ui.preset || "ytd"); persist(); render(); }
  else if (act === "cal-reset"){ ui.calDraft = null; render(); }
  else if (act === "erase"){ if (lockDate() && books.entries.some(e => isLocked(e.date))){ showNotice("Entries weren’t erased", lockErr(lockDate())); return; } if (!armed(b)) return; verTake("erase", "Before erasing all entries"); books.entries = []; ui.draft = null; persist(); render(); }
  else if (act === "preset"){ setPreset(b.dataset.preset); render(); }
  else if (act === "cmp-go"){ ui.cmp = b.dataset.v; savePeriod(); go(b.dataset.view); }
  else if (act === "gl-back"){ const g = glState(); if (g.restore){ ui.loc = g.restore.loc; ui.dept = g.restore.dept; ui.cmp = g.restore.cmp; } go(g.back || "profit-and-loss"); }
  else if (act === "cal-year"){ ui.calYear = b.dataset.v; render(); }
  else if (act === "dims-csv"){ const k = b.dataset.kind; saveFile(`${k === "loc" ? "locations" : "departments"}-${TODAY}.csv`, csvBlob(dimRows(k))); }
  else if (act === "dims-xlsx"){ const k = b.dataset.kind; xlsxSave(`${k === "loc" ? "locations" : "departments"}-${TODAY}.xlsx`, [{name:k === "loc" ? "Locations" : "Departments", rows:dimRows(k), widths:[8,30,10,12,18,18]}]); }
  else if (act === "cal-csv"){ saveFile(`fiscal-calendar-weeks-${TODAY}.csv`, csvBlob(calRows().wRows)); }
  else if (act === "cal-xlsx"){ const r = calRows(); xlsxSave(`fiscal-calendar-${TODAY}.xlsx`, [{name:"Fiscal years", rows:r.fyRows, widths:[12,12,12,8,8]}, {name:"Periods", rows:r.pRows, widths:[12,8,18,12,12,10,10,8]}, {name:"Weeks", rows:r.wRows, widths:[12,8,14,14,8,8]}]); }
  else if (act === "gpreset"){ const r = presetRange(b.dataset.preset); glSet({from:r.from, to:r.to}); }
  else if (act === "drill") openDrill(b.dataset.k);
  else if (act === "gl-csv") glCsv();
  else if (act === "st-xlsx"){ closeTabMenus(); stXlsx(); }
  else if (act === "st-csv"){ closeTabMenus(); stCsv(); }
  else if (act === "st-pdf"){ closeTabMenus(); stPdf(); }
  else if (act === "bud-edit"){ const bd = budById(b.dataset.id); if (!bd) return; ui.budEdit = {id:bd.id, ...budStartSlice(bd)}; ui.budUp = null; ui.budMsg = null; render(); }
  else if (act === "bud-back"){ ui.budEdit = null; ui.budUp = null; render(); }
  else if (act === "bud-slice"){ if (ui.budEdit){ const bd = budById(ui.budEdit.id); ui.budEdit.loc = b.dataset.loc; ui.budEdit.dept = b.dataset.dept || (bd ? budStartSlice(bd).dept : ""); render(); } }
  else if (act === "bud-del"){ if (!armed(b)) return; const list = budgets(), i = list.findIndex(x => x.id === b.dataset.id); if (i >= 0){ ui.budMsg = {text:`Deleted the ${list[i].fc ? "forecast" : "budget"} ${list[i].name}.`}; list.splice(i, 1); if (ui.budId === b.dataset.id) ui.budId = ""; persist(); } render(); }
  else if (act === "bud-xlsx" || act === "bud-csv"){ const bd = budById(b.dataset.id); if (bd) budDownload(bd, act === "bud-csv" ? "csv" : "xlsx", fiscalYearOf(bd.fy)); }
  else if (act === "bud-tpl") budDownload(null, b.dataset.kind, fiscalYearOf(ui.budNew.fy));
  else if (act === "bud-create") budCreate();
  else if (act === "bud-replace"){ if (!armed(b)) return; const bd = budById(b.dataset.id); if (!bd && ui.budUp){ const f = ui.budUp.file; ui.budUp = null; budUpLost(f, coId); } else if (bd && budUpOk(ui.budUp)){ bd.lines = ui.budUp.lines; ui.budUp = null; ui.budEdit = {id:bd.id, ...budStartSlice(bd)}; persist(); setStatus("Budget replaced"); } render(); }
  else if (act === "bud-up-cancel"){ ui.budUp = null; render(); }
  else if (act === "bud-clear"){ if (!armed(b)) return; const bd = budById(b.dataset.id); if (bd){ bd.lines = bd.lines.filter(l => l.loc && l.dept); persist(); setStatus("Cleared the unassigned amounts"); } render(); }
  else if (act === "coa-csv") coaCsv();
  else if (act === "acct-cols-reset"){ acctColsCache = [...ACCT_COL_DEFAULT]; saveAcctCols(); render(); }
  else if (act === "coa-xlsx") coaXlsx();
  else if (act === "addcat"){
    const inp = $("#nc-name"), name = inp.value.trim(), base = $("#nc-base").value;
    if (!name){ inp.focus(); return; }
    if (Object.values(CATS).some(c => keyOf(c.label) === keyOf(name))){ inp.select(); return; }
    (books.categories || (books.categories = [])).push({id:"k" + uid(), name, base}); persist(); render();
  }
  else if (act === "delcat"){ if (!armed(b)) return; books.categories = books.categories.filter(c => c.id !== b.dataset.id); persist(); render(); }
  else if (act === "pdf") invoicePdf(b.dataset.id);
  else if (act === "close-ledger") closeDlg("#ledger");
  else if (act === "email") openEmail(b.dataset.id);
  else if (act === "em-open") emailOpen(b.dataset.id);
  else if (act === "em-share") emailShare(b.dataset.id);
  else if (act === "rev-open") openReverse(b.dataset.id);
  else if (act === "rev-post") postReverse(b.dataset.id);
  else if (act === "fa-new"){ ui.faForm = faDefaults(); ui.faFormMsg = ""; ui.faMsg = null; render(); scrollTo(0, 0); }
  else if (act === "fa-tab"){ ui.faTab = b.dataset.v; render(); }
  else if (act === "fa-cat-add") faCatAdd();
  else if (act === "fa-cat-usual") faCatsAddUsual();
  else if (act === "fa-cat-del"){ if (faList().some(a => a.cat === b.dataset.id)) return; books.faCats = faCats().filter(c => c.id !== b.dataset.id); ui.faCatMsg = null; persist(); render(); }
  else if (act === "fa-from"){ if (!faFromPurchase(b.dataset.id, b.dataset.a)){ showNotice("Nothing to add", "That entry has no purchases on a long-term asset account left to add. It may already be in the register."); return; } closeDlg("#ledger"); if (ui.view === "fixed-assets") render(); else go("fixed-assets"); scrollTo(0, 0); }
  else if (act === "fa-ignore"){ (books.faIgnore ||= []).push(b.dataset.k); persist(); render(); }
  else if (act === "fa-unignore"){ books.faIgnore = []; persist(); render(); }
  else if (act === "fa-rep-csv") faRepDownload("csv");
  else if (act === "fa-rep-xlsx") faRepDownload("xlsx");
  else if (act === "fa-edit"){ const a = faById(b.dataset.id); if (!a) return; ui.faTab = "register"; ui.faForm = {cat:a.cat || "", src:a.src || "", id:a.id, code:a.code || "", name:a.name, desc:a.desc || "", acct:a.acct, accum:a.accum, exp:a.exp, cost:centsToInput(a.cost), salvage:centsToInput(a.salvage), prior:centsToInput(a.prior), date:a.date, from:a.from || "", life:String(a.life), loc:a.loc, dept:a.dept}; ui.faFormMsg = ""; ui.faMsg = null; render(); scrollTo(0, 0); }
  else if (act === "fa-cancel"){ ui.faForm = null; ui.faFormMsg = ""; render(); }
  else if (act === "fa-save") faSave();
  else if (act === "fa-del"){ const a = faById(b.dataset.id); if (!a || faPosted(a).total || faDisposal(a)) return; if (!armed(b)) return; books.fixedAssets = faList().filter(x => x !== a); if (ui.faForm && ui.faForm.id === a.id) ui.faForm = null; ui.faMsg = {text:`Deleted ${a.name}.`}; persist(); render(); }
  else if (act === "fa-sched") faSchedDialog(b.dataset.id);
  else if (act === "ord-tab"){ const S = ordState(); S.tab = b.dataset.v; S.form = null; S.msg = ""; S.done = ""; render(); }
  else if (act === "ord-new"){ const S = ordState(); S.form = ordNew(S.tab); S.msg = ""; S.done = ""; render(); scrollTo(0, 0); }
  else if (act === "ord-edit"){ const o = ordById(b.dataset.id); if (!o) return; const S = ordState(); S.tab = o.kind; S.form = ordToForm(o); S.msg = ""; S.done = ""; closeDlg("#ledger"); if (ui.view !== ordPage(o.kind)) go(ordPage(o.kind)); else render(); scrollTo(0, 0); }
  else if (act === "gs-party") gsParty(b.dataset.id);
  else if (act === "gs-acct") gsAcct(b.dataset.id);
  else if (act === "ord-cancel"){ const S = ordState(); S.form = null; S.msg = ""; render(); }
  else if (act === "ord-save") ordSave();
  else if (act === "ord-line-add"){ const f = ordState().form; if (f){ f.lines.push(blankOrdLine()); render(); } }
  else if (act === "ord-line-del"){ const f = ordState().form; if (f){ f.lines.splice(+b.dataset.i, 1); if (!f.lines.length) f.lines.push(blankOrdLine()); render(); } }
  else if (act === "ord-convert") ordConvert(b.dataset.id);
  else if (act === "ord-close" || act === "ord-reopen"){ const o = ordById(b.dataset.id); if (!o) return; o.status = act === "ord-close" ? "closed" : "open"; const S = ordState(); S.done = `${ORD[o.kind].label} ${o.no} ${act === "ord-close" ? "closed" : "reopened"}.`; persist(); render(); if (b.closest("#po-acts")) poView(o.id); }
  else if (act === "ord-to-so") soFromQuote(b.dataset.id);
  else if (act === "att-open") attOpen(b.dataset.aid, b.dataset.name, b.dataset.type);
  else if (act === "batch-print") docBatchPrint();
  else if (act === "batch-pdf") docBatchPdf();
  else if (act === "batch-del"){ if (!rolePerm("del")){ ui.docDone = "Your role can’t delete documents."; render(); return; } if (!armed(b)) return; docBatchDel(); }
  else if (act === "batch-clear"){ ui.docSel = []; render(); }
  else if (act === "be-kind"){ const B = beState(); B.kind = b.dataset.v; B.msg = ""; B.probs = []; B.done = ""; render(); }
  else if (act === "be-add"){ const B = beState(); for (let k = 0; k < (+b.dataset.n || 1); k++) B.rows.push(beRow(B.rows[B.rows.length - 1])); render(); }
  else if (act === "be-rm"){ const B = beState(); B.rows.splice(+b.dataset.i, 1); if (!B.rows.length) B.rows.push(beRow()); B.probs = []; render(); }
  else if (act === "be-clear"){ ui.be = null; render(); }
  else if (act === "be-save") beSave();
  else if (act === "appr-ok" || act === "appr-all"){ const ids = act === "appr-ok" ? [b.dataset.id] : apprWaiting().map(e => e.id), n = apprApprove(ids); ui.apprMsg = n ? `Approved and posted ${plural(n, "bill", "bills")}. ${n === 1 ? "It" : "They"} can now be paid.` : ""; ui.dvWait = false; closeDlg("#ledger"); render(); }
  else if (act === "appr-view"){ ui.dvWait = true; docView(b.dataset.id); }
  else if (act === "appr-del"){ if (!armed(b)) return; const w = apprDiscard(b.dataset.id); ui.apprMsg = w ? `Discarded ${w.was ? "the change to " : ""}bill ${w.inv.no}.` : ""; ui.apprErr = ""; ui.dvWait = false; closeDlg("#ledger"); render(); }
  else if (act === "lot-open"){ const S = lotState(); S.open = b.dataset.k; closeDlg("#ledger"); if (ui.view !== "lot-tracking"){ const k = S.open; reportDefaults(); lotState().open = k; go("lot-tracking"); } else render(); }
  else if (act === "ord-del"){ const o = ordById(b.dataset.id); if (!o || ordStatus(o) === "done" || (ordByLine(o) && soProgress(o).shipped)) return; if (!armed(b)) return; books.orders = orders().filter(x => x !== o); const S = ordState(); if (S.form && S.form.id === o.id) S.form = null; S.done = `Deleted ${ORD[o.kind].label.toLowerCase()} ${o.no}.`; persist(); if (b.closest("#po-acts")) closeDlg("#ledger"); render(); }
  else if (act === "ro-create") roCreate();
  else if (act === "ord-pdf") ordPdf(b.dataset.id);
  else if (act === "ord-email"){ const o = ordById(b.dataset.id); if (o && o.wait){ const S = ordState(); S.done = ""; S.msg = `Purchase order ${o.no} is waiting for approval, so it can’t be emailed yet.`; render(); return; } openOrdEmail(b.dataset.id); }
  else if (act === "ord-em-open") ordEmailSend(b.dataset.id, false);
  else if (act === "ord-em-share") ordEmailSend(b.dataset.id, true);
  else if (act === "fa-template") saveFile("fixed-assets-import-template.csv", csvBlob(FA_TEMPLATE));
  else if (act === "fa-post") faPostDue();
  else if (act === "fa-disp") faDispDialog(b.dataset.id);
  else if (act === "fa-disp-post") faDispPost(b.dataset.id);
  else if (act === "fc-week"){ const S = fcState(), i = +b.dataset.i; S.week = S.week === i ? -1 : i; render(); }
  else if (act === "fc-csv") fcCsv();
  else if (act === "invl-dl") invlDownload(b.dataset.kind);
  else if (act === "roy-dl") royDownload(b.dataset.kind);
  else if (act === "sr-dl") srDownload(b.dataset.kind);
  else if (act === "ival-dl") ivalDownload(b.dataset.kind);
  else if (act === "invl-more"){ invlState().shown += 1000; render(); }
  else if (act === "t99-csv") t99Download("csv");
  else if (act === "t99-xlsx") t99Download("xlsx");
  else if (act === "addline"){ const L = ui.draft.lines; L.push(blankLine(L[L.length-1])); render(); const sels = document.querySelectorAll('select[data-l="a"]'); sels[sels.length-1]?.focus(); }
  else if (act === "rmline"){ ui.draft.lines.splice(+b.dataset.i, 1); render(); }
  else if (act === "save") saveDraft();
  else if (act === "att-del"){ if (!armed(b)) return; attRemove(b.dataset.owner, b.dataset.id, b.dataset.aid); }
  else if (act === "backup") doBackup();
  else if (act === "lock-set") lockSet();
  else if (act === "lock-open"){ if (!armed(b)) return; lockOpen(); }
  else if (act === "aud-csv") auditCsv();
  else if (act === "stmt-view"){ const S = stmtState(); S.view = S.view === b.dataset.id ? "" : b.dataset.id; render(); }
  else if (act === "stmt-pdf") stmtPdf([b.dataset.id]);
  else if (act === "stmt-pdf-all"){ const S = stmtState(); stmtPdf(stmtCustomers(S).map(d => d.p.id)); }
  else if (act === "stmt-one"){ stmtState(); stmtPdf([b.dataset.id]); }
  else if (act === "rec-new") recStart(b.dataset.id);
  else if (act === "rec-save") recSave();
  else if (act === "rec-cancel"){ ui.recForm = null; ui.recMsg = null; render(); }
  else if (act === "rec-edit") recEditStart(b.dataset.id);
  else if (act === "rec-run") recRun(b.dataset.id);
  else if (act === "rec-run-all") recRun("");
  else if (act === "rec-skip") recSkip(b.dataset.id);
  else if (act === "rec-del"){ if (!armed(b)) return; const r = recById(b.dataset.id); if (r){ books.recurring = recList().filter(x => x !== r); if (ui.recForm && ui.recForm.id === r.id) ui.recForm = null; ui.recMsg = {text:`Deleted ${r.name}. Entries it already created stay.`}; persist(); } render(); }
  else if (act === "aud-more"){ ui.audShown = (ui.audShown || 100) + 100; render(); }
  else if (act === "restore-go"){ if (!armed(b)) return; restoreBackup(); }
  else if (act === "restore-cancel"){ ui.restore = null; render(); }
  else if (act === "subview"){ ui.subView = {...(ui.subView || {}), [b.dataset.sub]:b.dataset.v}; render(); }
  else if (act === "slpreset"){ const r = presetRange(b.dataset.preset), g = slState(b.dataset.sub); g.from = r.from; g.to = r.to; render(); }
  else if (act === "sl-csv"){ const sub = b.dataset.sub, g = slState(sub); saveFile(`${sub}-subledger-${g.from}-to-${g.to}.csv`, csvBlob(slRows(sub))); }
  else if (act === "sl-xlsx"){ const sub = b.dataset.sub, g = slState(sub); xlsxSave(`${sub}-subledger-${g.from}-to-${g.to}.xlsx`, [{name:sub === "ar" ? "AR subledger" : "AP subledger", rows:slRows(sub), widths:[28,11,10,8,11,10,12,12,34,8,22,8,18,12,12,12]}]); }
  else if (act === "cash-auto"){ cashAuto(); render(); }
  else if (act === "cash-clear"){ ui.cash.apply = {}; render(); }
  else if (act === "cash-save") cashSave();
  else if (act === "item-sort"){ const S = invState(), k = b.dataset.k; if ((S.sort || "code") === k) S.desc = !S.desc; else { S.sort = k; S.desc = false; } render(); const f = document.querySelector(`#main [data-act="item-sort"][data-k="${k}"]`); if (f) f.focus(); }
  else if (act === "inv-tab"){ const S = invState(); S.tab = b.dataset.v; S.msg = ""; S.done = ""; S.shown = 200; render(); }
  else if (act === "inv-more"){ invState().shown += 500; render(); }
  else if (act === "item-edit"){ ui.itemEdit = b.dataset.id; ui.itemMsg = ""; openItem(b.dataset.id); const f = document.querySelector('#ledger [data-item="code"]'); if (f) f.focus(); }
  else if (act === "item-view"){ ui.itemEdit = null; ui.itemMsg = ""; ui.itemCatNew = false; ui.itemUnitNew = false; ui.itemCollNew = false; ui.itemLicNew = false; openItem(b.dataset.id); const f = document.querySelector('#ledger [data-act="item-edit"]'); if (f) f.focus(); }
  else if (act === "item-open"){ ui.itemEdit = null; ui.itemMsg = ""; ui.itemCatNew = false; ui.itemUnitNew = false; ui.itemCollNew = false; ui.itemLicNew = false; openItem(b.dataset.id); }
  else if (act === "item-add") addItem();
  else if (act === "icoll-add"){ const v = ($("#icoll-new").value || "").trim(); if (!v) ui.itemCollMsg = {bad:true, text:"Enter a name for the new collection."};
    else if (itemColls().some(c => keyOf(c) === keyOf(v))) ui.itemCollMsg = {bad:true, text:`There’s already a collection called ${v}.`};
    else { itemCollAdd(v); ui.itemCollMsg = {text:`Added ${v}.`}; persist(); } render(); }
  else if (act === "icoll-del"){ if (b.hasAttribute("data-confirm") && !armed(b)) return; ui.rowEd = null; const n = b.dataset.name; if (items().some(x => keyOf(x.coll) === keyOf(n))) return; books.itemColls = (books.itemColls || []).filter(c => keyOf(c) !== keyOf(n)); ui.itemCollMsg = {text:`Deleted ${n}.`}; persist(); render(); }
  else if (act === "lic-add") licensorAddFromPanel();
  else if (act === "rh-del"){ const x = itemById(ui.itemOpen); if (!x) return; licHistDel(x, +b.dataset.i); ui.itemMsg = ""; persist(); render(); openItem(x.id); }
  else if (act === "roy-book") royBook(b.dataset.name || "");
  else if (act === "lic-del"){ if (b.hasAttribute("data-confirm") && !armed(b)) return; ui.rowEd = null; const n = b.dataset.name; if (items().some(x => keyOf(x.licensor) === keyOf(n))) return; books.licensors = (books.licensors || []).filter(L => keyOf(L.name) !== keyOf(n)); ui.licMsg = {text:`Deleted ${n}.`}; persist(); render(); }
  else if (act === "icat-add"){ const el = $("#icat-new"), v = el ? el.value.trim() : ""; if (!v) ui.itemCatMsg = {bad:true, text:"Enter a name for the new category."};
    else if (itemCats().some(c => keyOf(c) === keyOf(v))) ui.itemCatMsg = {bad:true, text:`There’s already a category called ${v}.`};
    else { itemCatAdd(v); ui.itemCatMsg = {text:`Added ${v}.`}; persist(); } render(); }
  else if (act === "mv-del"){
    const k = b.dataset.k, from = b.dataset.name, sel = b.closest("tr") && b.closest("tr").querySelector("[data-mv]"), to = sel ? sel.value : "";
    const msgKey = k === "icat" ? "itemCatMsg" : k === "icoll" ? "itemCollMsg" : "licMsg";
    if (!to){ ui[msgKey] = {bad:true, text:`Choose where to move the items using ${from}.`}; render(); return; }
    if (!armed(b)) return;
    const n = itemsMove(k, from, to); ui.rowEd = null;
    ui[msgKey] = {text:`Moved ${plural(n, "item", "items")} from ${from} to ${to}, and deleted ${from}.${k === "lic" ? " The items keep their royalty rates, and sales already made stay under " + from + " for royalties." : ""}`};
    persist(); render();
  }
  else if (act === "icat-del"){ if (b.hasAttribute("data-confirm") && !armed(b)) return; ui.rowEd = null; const n = b.dataset.name; if (items().some(x => keyOf(x.cat) === keyOf(n))) return; books.itemCats = (books.itemCats || []).filter(c => keyOf(c) !== keyOf(n)); ui.itemCatMsg = {text:`Deleted ${n}.`}; persist(); render(); }
  else if (act === "item-del"){ if (!armed(b)) return; books.items = items().filter(x => x.id !== b.dataset.id); closeDlg("#ledger"); persist(); render(); }
  else if (act === "items-csv") itemsCsv();
  else if (act === "items-template") saveFile("items-import-template.csv", csvBlob([["*SKU","*Name","*Category","*Description","*Licensed","Licensor","Wholesale royalty rate (%)","Retail royalty rate (%)","*Collection","Unit","Barcode","*Wholesale price","*MSRP","Reorder at","Inventory account code","Sales account code","Cost of sales account code"],["HB-12OZ","House Blend 12 oz bag","Coffee","Medium roast, whole bean","Non-licensed","","","","Core","each","012345678905","9.00","14.50","40","11200","40100","50000"]]));
  else if (act === "stock-csv"){ const S = invState(), by = stockSums(S.asOf || TODAY, S.loc); saveFile(`stock-on-hand-${S.asOf || TODAY}.csv`, csvBlob([["SKU","Item name","Location code","Location","Quantity","Value"], ...[...by.values()].filter(s => s.q || s.v).map(s => { const x = itemById(s.item) || {}, lo = locById(s.loc) || {}; return [x.code, x.name, lo.code, lo.name, s.q, dec(Math.round(s.v))]; })])); }
  else if (act === "sales-csv"){ const S = invState(), r = new Map(); for (const e of books.entries){ if (e.date < S.from || e.date > S.to) continue; for (const l of e.lines){ if (!l.item || (S.loc && l.loc !== S.loc)) continue; const t = r.get(l.item) || (r.set(l.item, {q:0, rev:0, cost:0}), r.get(l.item)); if (l.sq){ t.q += l.sq; t.rev += l.c - l.d; } else if (l.auto === "cogs") t.cost += l.d - l.c; } }
    saveFile(`sales-by-item-${S.from}-to-${S.to}.csv`, csvBlob([["SKU","Item name","Quantity sold","Sales","Cost of sales","Margin"], ...[...r.entries()].map(([id, t]) => { const x = itemById(id) || {}; return [x.code, x.name, t.q, dec(t.rev), dec(Math.round(t.cost)), dec(Math.round(t.rev - t.cost))]; })])); }
  else if (act === "mv-add"){ const S = invState(), M = S[S.tab]; M.rows.push({t:"", q:"", c:"", loc:(M.rows[M.rows.length - 1] || {}).loc || ""}); render(); }
  else if (act === "mv-rm"){ const S = invState(), M = S[S.tab]; M.rows.splice(+b.dataset.i, 1); if (!M.rows.length) M.rows.push({t:"", q:"", c:""}); render(); }
  else if (act === "mv-post" && b.dataset.kind === "link") postLink();
  else if (act === "mv-post"){ const S = invState(), kind = b.dataset.kind, res = postMove(kind, S[kind]);
    if (res.err){ S.msg = res.err; S.done = ""; render(); return; }
    persist(); S.msg = ""; S.done = `Posted ${kind === "opening" ? "opening stock" : "the transfer"} as ${res.entry.no}.`; S[kind] = null; render(); }
  else if (act === "cn-clear"){ invState().count.counts = {}; render(); }
  else if (act === "cn-post") postCount();
  else if (act === "tax-add"){
    const name = $("#tx-name").value.trim(), parts = parseParts($("#tx-parts").value, name), T = ui.tax || {};
    if (!name){ $("#tx-name").focus(); return; }
    if (!parts){ T.msg = "Enter the parts as a name and a percent each, separated by semicolons, such as “Texas 6.25; Dallas city 1”."; ui.tax = T; render(); return; }
    if (taxRates().some(r => keyOf(r.name) === keyOf(name))){ T.msg = `${name} already exists.`; ui.tax = T; render(); return; }
    (books.taxRates || (books.taxRates = [])).push({id:"t" + uid(), name, parts, acct:taxAcct()}); T.msg = ""; persist(); render();
  }
  else if (act === "tax-del"){ if (!armed(b)) return; books.taxRates = taxRates().filter(r => r.id !== b.dataset.id); persist(); render(); }
  else if (act === "tax-pay"){
    const a = acctById(b.dataset.id), v = +b.dataset.v, bank = bankAccounts()[0], d = bkDefaultDims();
    dropDraft(); ui.draft = {...newDraft(), memo:`Sales tax payment, ${fmtDate((ui.tax || {}).to || TODAY)}`, lines:[{...blankLine(), a:a.id, d:centsToInput(v), loc:d.loc, dept:d.dept}, {...blankLine(), a:bank ? bank.id : "", c:centsToInput(v), loc:d.loc, dept:d.dept}]};
    go("journal");
  }
  else if (act === "tax-csv"){
    const T = ui.tax, g = new Map();
    for (const e of books.entries){ if (e.date < T.from || e.date > T.to) continue; for (const l of e.lines){ if (!l.tx || (T.loc && l.loc !== T.loc)) continue; const k = l.tx.p + "|" + l.tx.rate, x = g.get(k) || (g.set(k, {p:l.tx.p, rate:l.tx.rate, base:0, tax:0}), g.get(k)); x.base += (l.c - l.d >= 0 ? 1 : -1) * l.tx.base; x.tax += l.c - l.d; } }
    saveFile(`sales-tax-${T.from}-to-${T.to}.csv`, csvBlob([["Part","Rate %","Taxable sales","Tax"], ...[...g.values()].map(x => [x.p, x.rate, dec(x.base), dec(x.tax)])]));
  }
  else if (act === "doc-new"){ ui.doc = newDoc(b.dataset.v); ui.docDone = ""; render(); foFocus("#doc-form"); }
  else if (act === "doc-copy") docCopy(b.dataset.id);
  else if (act === "doc-addline"){ const D = docState(); D.lines.push(blankDocLine(D.lines[D.lines.length - 1] || D)); render(); }
  else if (act === "doc-rm"){ const D = docState(); D.lines.splice(+b.dataset.i, 1); if (!D.lines.length) D.lines.push(blankDocLine(D)); render(); }
  else if (act === "doc-cancel"){ ui.doc = {...newDoc(docState().kind), blank:true}; ui.docDone = ""; render(); }
  else if (act === "doc-save") docSave(!!b.dataset.new);
  else if (act === "doc-more"){ ui.docShown = (ui.docShown || 50) + 100; render(); }
  else if (act === "doc-edit"){ const e = (ui.dvWait || !books.entries.some(x => x.id === b.dataset.id) ? apprWaiting().find(x => x.id === b.dataset.id) : null) || books.entries.find(x => x.id === b.dataset.id); if (!e) return; ui.dvWait = false; ui.doc = docFromEntry(e); ui.docDone = ""; closeDlg("#ledger"); if (ui.view === "documents") render(); else go("documents"); setTimeout(() => { const f = $("#doc-form"); if (f) f.scrollIntoView({block:"start"}); }, 60); }
  else if (act === "negok"){ if (ui.draft){ ui.draft.negOk = true; updateTotals(); } }
  else if (act === "it-add"){ const I = ui.draft.items || (ui.draft.items = []); I.push(blankItemRow(I[I.length - 1])); render(); }
  else if (act === "it-rm"){ ui.draft.items.splice(+b.dataset.i, 1); if (!ui.draft.items.length) ui.draft.items.push(blankItemRow()); syncCtrlAmount(); render(); }
  else if (act === "bk-add-acct") bkAddAccount();
  else if (act === "bk-clear"){ const B = bkState(); B.rows = null; B.done = ""; B.msg = ""; render(); }
  else if (act === "bk-cols"){ const B = bkState(); B.mode = B.mode === "single" ? "split" : "single"; B.sign = ""; bkParse(); render(); }
  else if (act === "bk-flip"){ const B = bkState(); B.sign = B.sign === "out" ? "in" : "out"; bkParse(); render(); }
  else if (act === "bk-all"){ const B = bkState(), on = b.dataset.v === "1"; for (const r of B.rows || []) r.include = on && !r.bad && r.dup !== "imported"; render(); }
  else if (act === "bk-more"){ ui.bankShown = (ui.bankShown || 300) + 300; render(); }
  else if (act === "bk-post") bkPost();
  else if (act === "bk-rule-del"){ if (!armed(b)) return; books.bankRules = bkRules().filter(r => r.id !== b.dataset.id); persist(); if (ui.bank && ui.bank.rows) bkSuggest(); render(); }
  else if (act === "bk-rule-add"){
    const inp = $("#bk-rule-text"), text = inp.value.trim(), acct = $("#bk-rule-acct").value;
    if (!text){ inp.focus(); return; } if (!acctById(acct)) return;
    bkRules().push({id:"r" + uid(), contains:text, acct}); persist(); if (ui.bank && ui.bank.rows) bkSuggest(); render();
  }
  else if (act === "icfix"){
    const rec = icAcct("rec"), pay = icAcct("pay");
    if (!rec || !pay){ setStatus("Add intercompany receivable and payable accounts on the Accounts tab first", true); return; }
    const L = ui.draft.lines, extra = icLines(icPairs(L.map(l => ({loc:l.loc, dept:l.dept, d:parseAmt(l.d) || 0, c:parseAmt(l.c) || 0}))), rec.id, pay.id);
    for (const x of extra) L.push({...blankLine(), a:x.a, loc:x.loc, dept:x.dept || "", icl:x.icl, d:centsToInput(x.d), c:centsToInput(x.c)});
    render();
  }
  else if (act === "cancel"){ dropDraft(); ui.draft = newDraft(); ui.draft.blank = true; render(); }
  // Invoices, bills, credit notes and sales receipts open as a preview; "Open the journal entry" (data-je) opens the Journal form.
  else if (act === "edit"){ const e = books.entries.find(x => x.id === b.dataset.id); if (e && docOf(e) && !b.dataset.je) docView(e.id); else editEntry(b.dataset.id); }
  else if (act === "doc-view"){ ui.dvWait = false; docView(b.dataset.id); }
  else if (act === "dv-print") docViewPrint();
  else if (act === "del"){ const gone = books.entries.find(e => e.id === b.dataset.id); if (gone && isLocked(gone.date)){ showNotice("This entry can’t be deleted", lockErr(gone.date)); return; } const goneRev = gone && autoRevOf(gone.id); if (goneRev && isLocked(goneRev.date)){ showNotice("This entry can’t be deleted", `Its automatic reversal ${goneRev.no} is in a closed period. ${lockErr(goneRev.date)}`); return; } if (!armed(b)) return; if (gone && gone.att && assets) for (const a of gone.att) assets.delete(a.id).catch(() => {}); books.entries = books.entries.filter(e => e.id !== b.dataset.id && e !== goneRev); if (ui.draft && ui.draft.id === b.dataset.id){ dropDraft(); ui.draft = null; } if (ui.docView === b.dataset.id && gone){ ui.docView = null; closeDlg("#ledger"); setStatus(`Deleted ${(docOf(gone) || {}).no || gone.no}.`); } persist(); render(); }
  else if (act === "more"){ ui.shown += 100; render(); }
  else if (act === "sub-inv-more"){ ui.invShown = (ui.invShown || 25) + 50; render(); }
  else if (act === "addacc") addAccount();
  else if (act === "delacc"){ if (!armed(b)) return; books.accounts = books.accounts.filter(a => a.id !== b.dataset.id); persist(); render(); }
  else if (act === "adddim"){
    const k = b.dataset.kind, inp = $(`#nd-${k}`), name = inp.value.trim(), list = k === "loc" ? books.locations : books.departments;
    let code = $(`#ndc-${k}`).value.trim();
    ui.dimMsg = null;
    if (!name){ inp.focus(); return; }
    if (list.some(x => keyOf(x.name) === keyOf(name))){ ui.dimMsg = {kind:k, text:`${name} already exists.`}; render(); return; }
    const taken = new Set([...books.locations, ...books.departments].map(x => x.code));
    if (code && !dimCodeOk(k, code)){ ui.dimMsg = {kind:k, text:dimCodeMsg(k)}; render(); return; }
    if (code && taken.has(code)){ ui.dimMsg = {kind:k, text:`Code ${code} is already used.`}; render(); return; }
    if (!code){ if (k === "loc"){ let n = 1; while (taken.has(String(n).padStart(2, "0")) && n < 99) n++; code = String(n).padStart(2, "0"); } else { let n = 201; while (taken.has(String(n)) && n < 999) n++; code = String(n); } }
    list.push({id:(k === "loc" ? "l" : "d") + uid(), code, name}); persist(); render();
  }
  else if (act === "deldim"){ if (!armed(b)) return; const k = b.dataset.kind; if (k === "loc") books.locations = books.locations.filter(x => x.id !== b.dataset.id); else books.departments = books.departments.filter(x => x.id !== b.dataset.id); if (ui.loc === b.dataset.id) ui.loc = ""; if (ui.rowEd && ui.rowEd.id === b.dataset.id) ui.rowEd = null; if (ui.dept === b.dataset.id) ui.dept = ""; persist(); render(); }
  else if (act === "imp-open") openImport(b.dataset.type);
  else if (act === "imp-close"){ closeDlg("#import"); imp = null; }
  else if (act === "imp-paste"){ const ta = $("#imp-text"); if (!ta.value.trim()){ ta.focus(); return; } loadRows(parseDelimited(ta.value), "Pasted rows"); }
  else if (act === "imp-back"){ imp = {type: imp ? imp.type : "je"}; renderImport(); }
  else if (act === "imp-go") doImport(b);
  else if (act === "imp-template") downloadTemplate();
  else if (act === "imp-probs") impProbsCsv();
  else if (act === "party") openParty(b.dataset.sub, b.dataset.id);
  else if (act === "prefill") prefill(b.dataset.sub, b.dataset.id, b.dataset.kind);
  else if (act === "addparty") addParty(b.dataset.sub);
  else if (act === "delparty"){ if (!armed(b)) return; books.parties = books.parties.filter(p => p.id !== b.dataset.id); if (ui.pEdit && ui.pEdit.id === b.dataset.id) ui.pEdit = null; persist(); render(); }
  else if (act === "party-edit"){ const p = partyById(b.dataset.id); if (!p) return; ui.partyMsg = null; ui.pEdit = {sub:b.dataset.sub, id:p.id, snap:JSON.parse(JSON.stringify(p))}; render(); const n = document.querySelector(`#party-edit [data-party="name"]`); if (n){ n.focus(); n.scrollIntoView({block:"nearest"}); } }
  else if (act === "theme-set"){ themeSet(b.dataset.v); render(); setStatus(`Theme: ${(THEMES.find(t => t[0] === themeGet()) || THEMES[0])[1].toLowerCase()}.`); }
  else if (act === "row-ed"){ rowEdStart(b.dataset.k, b.dataset.id); render(); const f = document.querySelector("tr.row-ed input:not([type=checkbox]), tr.row-ed select"); if (f) f.focus(); }
  else if (act === "row-ed-done"){ edFlush(); ui.rowEd = null; render(); }
  else if (act === "row-ed-cancel"){ rowEdCancel(); render(); setStatus("No changes kept."); }
  else if (act === "party-act"){
    const p = partyById(b.dataset.id); if (!p) return; const sub = p.kind === "vendor" ? "ap" : "ar";
    if (p.inactive) delete p.inactive; else { p.inactive = true; if (ui.pEdit && ui.pEdit.id === p.id) ui.pEdit = null; }
    ui.partyMsg = {sub, text:p.inactive ? `${p.name} is inactive. They’re off the lists you pick from on new work; choose Show inactive to see them.` : `${p.name} is active again.`};
    persist(); render();
  }
  else if (act === "party-fix"){
    // From a form's "Missing details" note: open the edit panel, and come back to the form after Done or Cancel.
    const p = partyById(b.dataset.id); if (!p) return; const sub = p.kind === "vendor" ? "ap" : "ar", v = sub === "ar" ? "receivables" : "payables";
    ui.partyMsg = null; ui.pEdit = {sub, id:p.id, snap:JSON.parse(JSON.stringify(p)), back:{view:ui.view, sv:(ui.subView || {})[sub]}};
    ui.subView = {...(ui.subView || {}), [sub]:"parties"}; if (ui.view === v) render(); else go(v);
    setTimeout(() => { const n = document.querySelector("#party-edit"); if (n) n.scrollIntoView({block:"start"}); }, 150);
  }
  else if ((act === "party-done" || act === "party-undo") && ui.pEdit && ui.pEdit.back && (act === "party-undo" || !partyProblem(partyById(ui.pEdit.id) || {}))){
    edFlush(); const E = ui.pEdit, p = partyById(E.id), sub = E.sub;
    if (act === "party-undo" && p){ for (const k of Object.keys(p)) delete p[k]; Object.assign(p, E.snap); }
    ui.pEdit = null; persist();
    ui.subView = {...(ui.subView || {}), [sub]:E.back.sv}; if (!E.back.sv) delete ui.subView[sub];
    if (ui.view === E.back.view) render(); else go(E.back.view);
    setStatus(p ? (act === "party-undo" ? `No changes kept for ${p.name}.` : `Saved ${p.name}.`) : "");
  }
  else if (act === "party-done"){ edFlush(); const p = ui.pEdit && partyById(ui.pEdit.id), why = p ? partyProblem(p) : "";
    if (why){ ui.pEdit.msg = why; render(); return; }
    ui.pEdit = null; if (p) ui.partyMsg = {sub:p.kind === "vendor" ? "ap" : "ar", text:`Saved ${p.name}.`}; render(); }
  else if (act === "party-undo"){ const E = ui.pEdit, p = E && partyById(E.id); ui.pEdit = null; if (p){ for (const k of Object.keys(p)) delete p[k]; Object.assign(p, E.snap); ui.partyMsg = {sub:p.kind === "vendor" ? "ap" : "ar", text:`No changes kept for ${p.name}.`}; persist(); } render(); }
});
$("#ledger").addEventListener("click", e => { if (e.target.id === "ledger") e.target.close(); });

document.addEventListener("dragover", e => { const z = e.target.closest && e.target.closest("#imp-drop"); if (z){ e.preventDefault(); z.classList.add("over"); } });
document.addEventListener("dragleave", e => { const z = e.target.closest && e.target.closest("#imp-drop"); if (z) z.classList.remove("over"); });
document.addEventListener("drop", e => { const z = e.target.closest && e.target.closest("#imp-drop"); if (z){ e.preventDefault(); z.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) readFile(f); } });

let filterTimer = null, glTimer = null;
function refocus(sel, pos){ const f = $(sel); if (!f) return; f.focus(); try { f.setSelectionRange(pos, pos); } catch(e){} }
document.addEventListener("input", ev => {
  const t = ev.target;
  if (t.hasAttribute && t.hasAttribute("data-rep-search")){ repFilter(t.value); return; }
  for (const f of X.input) if (f(t, ev)) return;
  if (t.dataset.aud === "q"){ ui.audQ = t.value; ui.audShown = 100; clearTimeout(filterTimer); filterTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus(`[data-aud="q"]`, pos); }, 250); return; }
  if (t.dataset.sv === "name" && ui.svNew){ ui.svNew.name = t.value; return; }
  if (t.dataset.cl === "name" && ui.close){ ui.close.name = t.value; return; }
  if (t.dataset.rec === "bal" && ui.rec){ ui.rec.bal = t.value; ui.rec.msg = null; clearTimeout(filterTimer); filterTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-rec="bal"]', pos); }, 350); return; }
  if (t.dataset.rec === "name" && ui.recForm){ ui.recForm.name = t.value; return; }
  if (t.dataset.bpAmt){ bpInput(t); clearTimeout(filterTimer); const sel = `[data-bp-amt="${CSS.escape(t.dataset.bpAmt)}"]`; filterTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus(sel, pos); }, 450); return; }
  if (t.dataset.wo === "amt" || t.dataset.wo === "memo"){ woInput(t); return; }
  if (t.dataset.dep === "memo"){ depInput(t); return; }
  if (t.dataset.pp === "amt" || t.dataset.pp === "memo" || t.dataset.ppAmt){ ppInput(t, true); return; }
  if (t.dataset.ver === "note"){ verState().note = t.value; return; }
  if (t.dataset.dbx === "key"){ ui.dbxKey = t.value; return; }
  if (t.dataset.fa && ui.faForm){ ui.faForm[t.dataset.fa] = t.value; return; }
  if (t.dataset.bn && ui.budNew && (t.dataset.bn === "name" || t.dataset.bn === "pct")){ ui.budNew[t.dataset.bn] = t.value; return; }
  if (t.dataset.dl && ui.doc){ const tr = t.closest("tr[data-di]"), r = tr && ui.doc.lines[+tr.dataset.di]; if (!r) return; r[t.dataset.dl] = t.value; ui.doc.negOk = false; if (t.dataset.dl !== "t") docRefresh(); return; }
  if (t.dataset.docCf && ui.doc){ cfSet(ui.doc, t.dataset.docCf, t.value); if (!ui.doc.cf) ui.doc.cf = {}; return; }
  if (t.dataset.cfn){ (ui.cf || (ui.cf = {}))[t.dataset.cfn] = t.value; ui.cf.msg = ""; return; }
  if (t.dataset.tm === "qty" || t.dataset.tm === "rate" || t.dataset.tm === "desc"){ tmInput(t, true); return; }
  if (t.dataset.pj){ prjInput(t, true); return; }
  if (t.dataset.pe){ payInput(t, true); return; }
  if (t.dataset.doc && ui.doc && ["no", "memo", "np", "po"].includes(t.dataset.doc)){ ui.doc[t.dataset.doc] = t.value; docRefresh(); return; }
  if (t.hasAttribute && t.hasAttribute("data-docq")){ ui.docQ = t.value; ui.docShown = 50; clearTimeout(glTimer); glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-docq]", pos); }, 250); return; }
  if (t.dataset.it && ui.draft){
    const i = +t.closest("tr").dataset.ii, r = ui.draft.items[i], k = t.dataset.it; if (!r) return;
    r[k] = t.value;
    if (k === "q" || k === "p"){ const q = parseQty(r.q), p = parseAmt(r.p), cell = t.closest("tr").querySelector("[data-amt]"); if (cell) cell.textContent = q > 0 && !isNaN(p) ? NF.format(Math.round(q * p)/100) : ""; }
    ui.draft.negOk = false;
    if (k !== "t"){ syncCtrlAmount(); updateTotals(); }
    return;
  }
  if (t.dataset.mv && invState()[invState().tab]){ const M = invState()[invState().tab], tr = t.closest("tr[data-mi]"); if (tr){ M.rows[+tr.dataset.mi][t.dataset.mv] = t.value; } return; }
  if (t.dataset.cnt){ invState().count.counts[t.dataset.cnt] = t.value; return; }
  if (t.dataset.of && ordState().form){ ordState().form[t.dataset.of] = t.value; return; }
  if (t.dataset.ol && ordState().form){ const tr = t.closest("tr[data-oi]"), r = tr && ordState().form.lines[+tr.dataset.oi]; if (r){ r[t.dataset.ol] = t.value; if (t.dataset.ol === "q" || t.dataset.ol === "p") ordRefreshTotals(); } return; }
  if (t.matches("[data-accq]")){ ui.accQ = t.value; clearTimeout(glTimer); glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-accq]", pos); }, 200); return; }
  if (t.dataset.ordq !== undefined && t.matches("[data-ordq]")){ ordState().q = t.value; clearTimeout(glTimer); glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus("[data-ordq]", pos); }, 250); return; }
  if (t.dataset.ro === "qty"){ const S = invState(); (S.ro || (S.ro = {qty:{}, ven:{}, off:{}})).qty[t.dataset.id] = t.value; return; }
  if (t.dataset.invl === "q"){ invlState().q = t.value; invlState().shown = 1000; clearTimeout(glTimer);
    glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-invl="q"]', pos); }, 250); return; }
  if (t.dataset.inv === "q" || t.dataset.cn === "q"){
    if (t.dataset.inv) invState().q = t.value; else invState().count.q = t.value;
    invState().shown = 200; clearTimeout(glTimer);
    glTimer = setTimeout(() => { const pos = t.selectionStart, sel = t.dataset.inv ? '[data-inv="q"]' : '[data-cn="q"]'; render(); refocus(sel, pos); }, 250);
    return;
  }
  if (t.dataset.l){
    const i = +t.closest("tr").dataset.i, line = ui.draft.lines[i], k = t.dataset.l;
    line[k] = t.value;
    if (k === "inv" || k === "np" || k === "loc" || k === "dept" || k === "icl"){ updateTotals(); return; }
    if (k === "a" || k === "p"){
      if (k === "a"){
        const sub = subOf(line.a), p = partyById(line.p);
        if (sub && (!p || p.kind !== SUBS[sub].kind)) line.p = "";
        if (acctById(line.a) && acctById(line.a).ic) line.p = ""; else line.icl = "";
        line.inv = "";
      } else line.inv = "";
      render();
      document.querySelector(`tr[data-i="${i}"] [data-l="${k === "p" && line.p === "__new" ? "np" : k}"]`)?.focus();
      return;
    }
    if ((k === "d" || k === "c") && subOf(line.a) === docSub(ui.draft.type)) line.manualAmt = true;
    if ((k === "d" || k === "c") && t.value.trim()){
      const other = k === "d" ? "c" : "d";
      if (line[other]){ line[other] = ""; t.closest("tr").querySelector(`[data-l="${other}"]`).value = ""; }
    }
    updateTotals();
  }
  else if (t.dataset.f === "type"){
    ui.draft.type = t.value;
    if (t.value !== "je" && !ui.draft.invNo) ui.draft.invNo = nextInvNo(t.value);
    ui.draft.lines.forEach(l => { if (subOf(l.a) === t.value) l.inv = ""; });
    render(); $('[data-f="type"]')?.focus();
  }
  else if (t.dataset.c && ui.cash){
    const c = ui.cash, k = t.dataset.c;
    if (k === "apply") c.apply[t.dataset.no] = t.value;
    else if (k === "pick"){ const o = openInvoices(c.kind, c.pid).find(x => x.no === t.dataset.no); if (t.checked && o) c.apply[o.no] = centsToInput(o.open); else delete c.apply[t.dataset.no]; render(); return; }
    else if (k === "pid"){ cashSelectParty(c, t.value); render(); return; }
    else c[k] = t.value;
    if (k === "date" || k === "bank" || k === "loc" || k === "dept"){ render(); return; }
    updateCashTotals();
  }
  else if (["date","memo","no","invNo","due","revOn","prj"].includes(t.dataset.f)){ ui.draft[t.dataset.f] = t.value; updateTotals(); }
  else if (t.dataset.f === "filter"){
    ui.filter = t.value; ui.shown = 60; clearTimeout(filterTimer);
    filterTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-f="filter"]', pos); }, 250);
  }
  else if (t.dataset.sl === "q"){
    slState(t.dataset.sub).q = t.value; clearTimeout(glTimer);
    glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-sl="q"]', pos); }, 300);
  }
  else if (t.dataset.g === "q"){
    glState().q = t.value; clearTimeout(glTimer);
    glTimer = setTimeout(() => { const pos = t.selectionStart; render(); refocus('[data-g="q"]', pos); }, 300);
  }
  else if (t.dataset.s === "company" || t.dataset.s === "locs" || t.dataset.s === "depts"){ ui.setup[t.dataset.s] = t.value; }
  else if (t.hasAttribute("data-company")){ books.company = t.value || "My Company"; renameInReg(); renderTabs(); persist(); }
});
/* Done and Cancel on a row or panel being edited: pressing them mustn't move focus first, or the field's change event
   would redraw the page before the click lands. Done saves the field still being typed in (edFlush). */
document.addEventListener("mousedown", ev => {
  if (ev.target.closest && ev.target.closest('[data-act="row-ed-done"],[data-act="row-ed-cancel"],[data-act="party-done"],[data-act="party-undo"]')) ev.preventDefault();
});
function edFlush(){
  const a = document.activeElement;
  if (a && a.matches("input:not([type=checkbox]),select,textarea") && a.closest("tr.row-ed,#party-edit")) a.dispatchEvent(new Event("change", {bubbles:true}));
}
/* Number boxes (inputmode="decimal": amounts, quantities, rates) get comma separators when you leave them. This runs
   before the page's own handlers, and passes the new text on as an input event so forms keeping the typed text keep it too.
   Codes and day counts use inputmode="numeric" and are left alone. */
document.addEventListener("change", ev => {
  const t = ev.target;
  if (!(t instanceof HTMLInputElement) || t.getAttribute("inputmode") !== "decimal") return;
  const g = numGroup(t.value);
  if (g !== t.value){ t.value = g; t.dispatchEvent(new Event("input", {bubbles:true})); }
}, true);
document.addEventListener("change", ev => {
  const t = ev.target;
  for (const f of X.change) if (f(t, ev)) return;
  if (t.id === "np-terms-sel"){ const w = $("#np-terms-wrap"); if (w) w.hidden = t.value !== "custom"; if (t.value === "custom"){ const c = $("#np-terms"); if (c) c.focus(); } return; }
  if (t.id === "np-ship-same"){ const d = $("#np-ship"); if (d) d.hidden = t.checked; if (!t.checked){ const s = $("#np-s-street"); if (s) s.focus(); } return; }
  if (t.dataset.exbCmp){ ui.exbCmp = t.value; render(); const f = $("[data-exb-cmp]"); if (f) f.focus(); return; }
  if (t.dataset.aud === "k"){ ui.audK = t.value; ui.audShown = 100; render(); return; }
  if (t.dataset.clTick){ clTick(t.dataset.clTick, t.checked); return; }
  if (t.dataset.recTick && ui.rec){ const s = new Set(ui.rec.ticked); if (t.checked) s.add(t.dataset.recTick); else s.delete(t.dataset.recTick); ui.rec.ticked = [...s]; ui.rec.msg = null; render(); return; }
  if (t.dataset.rec === "acct"){ ui.rec = {acct:t.value, date:"", bal:"", ticked:[], msg:null}; render(); return; }
  if (t.dataset.depTick || (t.dataset.dep && t.dataset.dep !== "memo")){ depInput(t); return; }
  if (t.dataset.bpPick || t.dataset.bp){ bpInput(t); return; }
  if (t.dataset.ppPick || (t.dataset.pp && t.dataset.pp !== "amt" && t.dataset.pp !== "memo")){ ppInput(t, false); return; }
  if (t.dataset.wo && t.dataset.wo !== "amt" && t.dataset.wo !== "memo"){ woInput(t); return; }
  if (t.dataset.p === "basis"){ ui.basis = t.value; render(); return; }
  if (t.dataset.cfn){ (ui.cf || (ui.cf = {}))[t.dataset.cfn] = t.value; return; }
  if (t.dataset.cfd){ const f = cfAll().find(x => x.id === t.dataset.id); if (f){ if (t.dataset.cfd === "pdf") f.pdf = t.checked; else if (t.value.trim()) f.name = t.value.trim(); persist(); render(); } return; }
  if (t.dataset.tmf || t.dataset.tmp || (t.dataset.tm && !["qty", "rate", "desc"].includes(t.dataset.tm))){ tmInput(t, false); return; }
  if (t.dataset.pj || t.dataset.pjf){ prjInput(t, false); return; }
  if (t.dataset.pe || t.dataset.prr || t.dataset.prh || t.dataset.pl || t.dataset.ps || t.hasAttribute("data-pyy")){ payInput(t, false); return; }
  if (t.hasAttribute("data-rcpt-file")){ const f = [...(t.files || [])]; t.value = ""; rcptAdd(f); return; }
  if (t.dataset.rc){ rcptInput(t); return; }
  if (t.dataset.asm || t.dataset.asr || t.dataset.bld){ asmInput(t); return; }
  if (t.dataset.svr === "name"){ svRename(t.dataset.id, t.value); return; }
  if (t.dataset.rem){ remInput(t); return; }
  if (t.dataset.rcf || t.dataset.rct || t.dataset.rcLine){ rcInput(t); return; }
  if (t.dataset.cr || t.dataset.crf || t.dataset.crcf || t.dataset.crCol){ crInput(t); return; }
  if (t.dataset.mg){ const M = mgState(); M[t.dataset.mg] = t.value; if (M.into === M.from) M.into = ""; M.msg = ""; M.ok = false; render(); return; }
  if (t.hasAttribute("data-brand-logo")){ brandLogo(t.files && t.files[0]); t.value = ""; return; }
  if (t.dataset.brand){ brandSet(t.dataset.brand, t.dataset.brand === "note" ? t.value.trim() : t.value); persist(); render(); return; }
  if (t.dataset.brandCol){ brandSet(t.dataset.brandCol, t.checked ? "" : false); persist(); render(); return; }
  if (t.dataset.rat === "k" && ui.rat){ ui.rat.k = t.value; render(); return; }
  if (t.dataset.rec === "date" && ui.rec){ ui.rec.date = t.value; ui.rec.msg = null; render(); return; }
  if (t.dataset.cl === "end" && ui.close){ ui.close.end = t.value; ui.close.msg = null; render(); return; }
  if (t.dataset.fa === "cat" && ui.faForm){ ui.faForm.cat = t.value; faApplyCat(); render(); return; }
  if (t.dataset.fa && ui.faForm){ ui.faForm[t.dataset.fa] = t.value; return; }
  if (t.dataset.facat){ faCatSet(t); return; }
  if (t.dataset.farep){ const S = faRepState(), k = t.dataset.farep; if ((k === "from" || k === "to") && !t.value) return; S[k] = t.value; render(); return; }
  if (t.dataset.fc){ fcState()[t.dataset.fc] = t.value; render(); return; }
  if (t.dataset.of && ordState().form){ ordState().form[t.dataset.of] = t.value; if (t.dataset.of === "party") render(); return; }
  if (t.dataset.ol && ordState().form){ const i = +t.closest("tr[data-oi]").dataset.oi, r = ordState().form.lines[i]; if (!r) return; r[t.dataset.ol] = t.value;
    if (t.dataset.ol === "t"){ ordPickItem(i); render(); } else if (t.dataset.ol === "a") render(); else if (t.dataset.ol === "q" && ordRepriced(i)) render(); else ordRefreshTotals(); return; }
  if (t.matches("[data-ordshow]")){ ordState().show = t.value; render(); return; }
  if (t.dataset.ro && t.dataset.ro !== "qty"){ const S = invState(), R = S.ro || (S.ro = {qty:{}, ven:{}, off:{}}); if (t.dataset.ro === "on"){ if (t.checked) delete R.off[t.dataset.id]; else R.off[t.dataset.id] = true; } else R.ven[t.dataset.id] = t.value; render(); return; }
  if (t.dataset.roy){ const S = royState(); if (t.type === "checkbox") S[t.dataset.roy] = t.checked; else S[t.dataset.roy] = t.value; S.msg = null; render(); return; }
  if (t.dataset.royset){ const R = roySet(); R[t.dataset.royset] = t.value; royState().msg = null; persist(); render(); return; }
  if (t.dataset.sr){ srState()[t.dataset.sr] = t.value; render(); return; }
  if (t.dataset.dsel){ const s = new Set(docSel()); if (t.checked) s.add(t.dataset.dsel); else s.delete(t.dataset.dsel); ui.docSel = [...s]; render(); return; }
  if (t.dataset.dselAll !== undefined){ const ids = t.dataset.dselAll ? t.dataset.dselAll.split(",") : [], s = new Set(docSel()); for (const id of ids) if (t.checked) s.add(id); else s.delete(id); ui.docSel = [...s]; render(); return; }
  if (t.dataset.be && ui.be){ const B = ui.be; if (t.dataset.be === "from") B.from = t.value; else { const r = B.rows[+t.dataset.i]; if (r) r[t.dataset.be] = t.value; } B.done = ""; if (t.tagName === "SELECT" || t.dataset.be === "date" || t.dataset.be === "amt") render(); return; }
  if (t.dataset.lots){ const S = lotState(); S[t.dataset.lots] = t.value; S.open = ""; render(); if (t.dataset.lots === "q"){ const n = document.querySelector('[data-lots="q"]'); if (n){ n.focus(); n.setSelectionRange(n.value.length, n.value.length); } } return; }
  if (t.dataset.appr){ if (roleNow() !== "owner") return; const A = apprSet(); if (t.dataset.appr === "on") A.on = t.checked; else { const n = t.value.trim() ? parseAmt(t.value) : 0; if (isNaN(n) || n < 0){ ui.apprMsg = ""; render(); return; } A.over = n; } persist(); render(); return; }
  if (t.dataset.ival){ const S = ivalState(); if (t.dataset.ival === "only") S.only = t.checked; else S[t.dataset.ival] = t.value; render(); return; }
  if (t.dataset.invl && t.dataset.invl !== "q"){ const S = invlState(); S[t.dataset.invl] = t.value; S.shown = 1000; render(); return; }
  if (t.dataset.t99){ const S = t99State(), k = t.dataset.t99; S[k] = t.value; if (k === "year") S.min = centsToInput(t99Default(t.value)); render(); return; }
  if (t.dataset.stmt){ const S = stmtState(), k = t.dataset.stmt; if (k === "note"){ books.stmtNote = t.value; persist(); return; } if ((k === "from" || k === "to") && !t.value) return; S[k] = t.value; render(); return; }
  if (t.dataset.rec && ui.recForm){ const k = t.dataset.rec; ui.recForm[k] = t.type === "checkbox" ? t.checked : t.value; ui.recMsg = null; if (k === "every") render(); return; }
  if (t.hasAttribute("data-lockdate")){ ui.lockPick = t.value; ui.lockMsg = null; return; }
  if (t.dataset.bn && ui.budNew){ if (t.dataset.bn === "name" || t.dataset.bn === "pct") return; ui.budNew[t.dataset.bn] = t.type === "checkbox" ? t.checked : t.value; if (t.dataset.bn === "fy" || t.dataset.bn === "start") ui.budUp = null; render(); return; }
  if (t.dataset.be && ui.budEdit){ const bd = budById(ui.budEdit.id); if (!bd) return;
    if (t.dataset.be === "name"){ const v = t.value.trim(); if (v){ bd.name = v; persist(); render(); } else t.value = bd.name; return; }
    ui.budEdit[t.dataset.be] = t.value; render(); return; }
  if (t.classList.contains("bud-in")){ budSetCell(t); return; }
  if (t.dataset.budfile){ if (t.files && t.files[0]) budReadFile(t.files[0], t.dataset.budfile); t.value = ""; return; }
  if (t.dataset.p === "bud"){ ui.budId = t.value; render(); return; }
  if (t.dataset.att){ if (t.files && t.files.length) attachTo(t.dataset.att, t.dataset.id, t.files); return; }
  if (t.dataset.it && ui.draft){
    const tr = t.closest("tr"), r = ui.draft.items[+tr.dataset.ii]; if (!r) return;
    if (t.dataset.it === "t"){
      const it = itemFromText(t.value);
      if (it){ r.t = itemLabel(it); if (!String(r.p).trim()){ if (docSide(ui.draft.type) === "ar" && (it.wholesale || it.price)) r.p = centsToInput(it.wholesale || it.price); else if (docSub(ui.draft.type) === "ap"){ const s = stockByItem().get(it.id); if (s && s.q > 0) r.p = (Math.round(s.v / s.q) / 100).toFixed(2); } } }
      const I = ui.draft.items; if (I[I.length - 1] === r && it) I.push(blankItemRow(r));
      syncCtrlAmount(); render();
      const next = document.querySelector(`#entry-form tr[data-ii="${I.indexOf(r)}"] [data-it="q"]`); if (next && it) next.focus();
    } else { syncCtrlAmount(); updateTotals(); }
    return;
  }
  if (t.hasAttribute("data-fa-file")){ const f = t.files && t.files[0]; if (f) f.text().then(x => faImport(parseDelimited(x), f.name)).catch(() => { ui.faMsg = {bad:true, text:"Couldn’t read that file. Save it as a CSV and try again."}; render(); }); t.value = ""; return; }
  if (t.hasAttribute("data-inv-file")){ const f = t.files && t.files[0], kind = t.dataset.invFile; if (f){ if (kind === "opening" && !invState().opening) invMoveView("opening"); if (kind === "count" && !invState().count) invCountView(); if (kind === "link" && !invState().link) invLinkView(); f.text().then(x => invImport(kind, parseDelimited(x), f.name)).catch(() => { invState().msg = "Couldn’t read that file. Save it as a CSV and try again."; render(); }); } return; }
  if (t.dataset.inv && t.dataset.inv !== "q"){ const S = invState(), k = t.dataset.inv; S[k] = k === "low" || k === "neg" ? t.checked : t.value; S.shown = 200; render(); return; }
  if (t.dataset.mv){ const S = invState(), M = S[S.tab]; if (!M) return; const k = t.dataset.mv, tr = t.closest("tr[data-mi]");
    if (tr){ const r = M.rows[+tr.dataset.mi]; r[k] = t.value; if (k === "t"){ const it = itemFromText(t.value); if (it) r.t = itemLabel(it); if (it && M.rows[M.rows.length - 1] === r) M.rows.push({t:"", q:"", c:"", loc:r.loc || ""}); } }
    else M[k] = t.type === "checkbox" ? t.checked : t.value;
    render(); return; }
  if (t.dataset.cn && t.dataset.cn !== "q"){ const C = invState().count; C[t.dataset.cn] = t.dataset.cn === "all" ? t.checked : t.value; render(); return; }
  if (t.dataset.cnt){ invState().count.counts[t.dataset.cnt] = t.value; render(); refocus(`[data-cnt="${t.dataset.cnt}"]`, 0); return; }
  if (t.hasAttribute("data-nilic")){ const box = $("#ni-licbox"); if (box) box.hidden = t.value !== "lic"; return; }
  if (t.hasAttribute("data-nilicensor")){ const n = $("#ni-licensor-new"); if (n){ n.hidden = t.value !== "__new"; if (!n.hidden) n.focus(); }
    const L = licensorByName(t.value); if (L){ if (L.wr != null) $("#ni-wr").value = L.wr; if (L.rr != null) $("#ni-rr").value = L.rr; } return; }
  if (t.dataset.icoll !== undefined && t.matches("[data-icoll]")){ itemCollRename(t.dataset.icoll, t.value); return; }
  if (t.dataset.licname !== undefined && t.matches("[data-licname]")){ licensorRename(t.dataset.licname, t.value); return; }
  if (t.dataset.licrate){ licensorRate(t.dataset.name, t.dataset.licrate, t.value); return; }
  if (t.dataset.unitdec !== undefined){ unitDecSet(t.dataset.unitdec, t.checked); return; }
  if (t.dataset.licterm){ licTermChange(t.dataset.name, t.dataset.licterm, t.value); return; }
  if (t.dataset.licloc){ licTermLoc(t.dataset.name, t.dataset.licloc, t.checked); return; }
  if (t.dataset.licch){ licTermCh(t.dataset.name, t.dataset.licch, t.checked); return; }
  if (t.dataset.licyr){ licYearSet(t.dataset.name, t.dataset.licyr, t.value); return; }
  if (t.dataset.licmoney){ licensorMoney(t.dataset.name, t.dataset.licmoney, t.value); return; }
  if (t.dataset.licvendor !== undefined){ licensorVendor(t.dataset.licvendor, t.value); return; }
  if (t.dataset.rh !== undefined){ const x = itemById(ui.itemOpen); if (!x) return; ui.itemMsg = ""; licHistDate(x, +t.dataset.rh, t.value); persist(); render(); openItem(x.id); return; }
  if (t.dataset.catpick){ const el = $("#" + t.dataset.catpick); if (el){ el.hidden = t.value !== "__new"; if (!el.hidden) el.focus(); } return; }
  if (t.dataset.icat !== undefined && t.matches("[data-icat]")){ itemCatRename(t.dataset.icat, t.value); return; }
  if (t.dataset.item === "cat" && t.value === "__new"){ ui.itemCatNew = true; ui.itemMsg = ""; openItem(ui.itemOpen); const n = document.querySelector('[data-item="catNew"]'); if (n) n.focus(); return; }
  if (t.dataset.item === "unit" && t.value === "__new"){ ui.itemUnitNew = true; ui.itemMsg = ""; openItem(ui.itemOpen); const n = document.querySelector('[data-item="unitNew"]'); if (n) n.focus(); return; }
  if (t.dataset.item === "unitNew"){ const x = itemById(ui.itemOpen); if (!x) return; const v = t.value.trim(); ui.itemUnitNew = false; ui.itemMsg = v ? "" : "Enter the new unit, or choose one from the list.";
    if (v){ x.unit = itemUnitAdd(v); persist(); render(); } openItem(x.id); return; }
  if (t.dataset.item === "catNew"){ const x = itemById(ui.itemOpen); if (!x) return; const v = t.value.trim(); ui.itemCatNew = false; ui.itemMsg = v ? "" : "Enter a name for the new category, or choose one from the list.";
    if (v){ x.cat = itemCatAdd(v); persist(); render(); } openItem(x.id); return; }
  if (t.dataset.item){
    const x = itemById(ui.itemOpen); if (!x) return;
    const k = t.dataset.item, v = t.value.trim(); ui.itemMsg = "";
    const lh = licItemChange(x, k, t);
    if (lh === "new"){ openItem(x.id); const n = document.querySelector(`[data-item="${k}New"]`); if (n) n.focus(); return; }
    if (lh){ persist(); render(); openItem(x.id); return; }
    if (k === "wholesale"){ const n = parseAmt(v); if (isNaN(n)) ui.itemMsg = "Wholesale price must be a number."; else if (n) x.wholesale = n; else ui.itemMsg = "Enter the wholesale price. The item keeps its old price until you do."; persist(); render(); openItem(x.id); return; }
    if (k === "code"){ const ex = itemByCode(v); if (!v) ui.itemMsg = "Enter a SKU. The item keeps its old SKU until you do."; else if (ex && ex !== x) ui.itemMsg = `SKU ${v} is already used by ${ex.name}. Enter a different SKU.`; else { x.code = v; itemIdx.len = -1; } }
    else if (k === "name"){ if (v) x.name = v; else ui.itemMsg = "Enter a name."; }
    else if (k === "cat"){ if (v) x.cat = v; else ui.itemMsg = "Choose a category. The item keeps its old category until you do."; }
    else if (k === "desc"){ if (v) x.desc = v; else ui.itemMsg = "Enter a description. The item keeps its old description until you do."; }
    else if (k === "barcode"){ const ex = v && itemIndex().code.get("sku:" + keyOf(v)); if (ex && ex !== x) ui.itemMsg = `That barcode is used by ${ex.code}. Enter a different barcode.`; else { x.barcode = v; itemIdx.len = -1; } }
    else if (k === "price"){ const n = parseAmt(v); if (isNaN(n)) ui.itemMsg = "MSRP must be a number."; else if (!n) ui.itemMsg = "Enter the MSRP. The item keeps its old MSRP until you do."; else x.price = n; }
    else if (k === "taxable"){ if (t.checked) delete x.notTaxable; else x.notTaxable = true; }
    else if (k === "lots"){ if (t.checked) x.lots = true; else delete x.lots; }
    else if (k === "serial"){ if (t.checked) x.serial = true; else delete x.serial; }
    else if (k === "asin"){ const a = v.toUpperCase().replace(/\s+/g, ""); const ex = a && books.items.find(y => y !== x && (y.asin || "") === a); if (ex) ui.itemMsg = `That ASIN is used by ${ex.code}. Enter a different ASIN.`; else if (a) x.asin = a; else delete x.asin; }
    else if (k === "lead"){ const n = v === "" ? 0 : parseInt(v, 10); if (!(n >= 0 && n <= 999) || String(n) !== v && v !== "") ui.itemMsg = "Lead time is a whole number of days, or blank for the default."; else if (n) x.lead = n; else delete x.lead; }
    else if (k === "reorderQty"){ const n = v === "" ? 0 : parseQty(v); if (isNaN(n) || n < 0) ui.itemMsg = "Reorder quantity must be a number more than zero, or blank."; else if (n && qtyProb(x, n)) ui.itemMsg = `${x.code} uses the unit “${x.unit}”, so its reorder quantity must be a whole number.`; else if (n) x.reorderQty = n; else delete x.reorderQty; }
    else if (k.startsWith("cf:")) cfSet(x, k.slice(3), v);
    else if (k === "reorder"){ const n = v === "" ? null : parseQty(v); if (n !== null && isNaN(n)) ui.itemMsg = "Reorder quantity must be a number."; else if (n && qtyProb(x, n)) ui.itemMsg = `${x.code} uses the unit “${x.unit}”, so its reorder point must be a whole number.`; else x.reorder = n; }
    else x[k] = v;
    persist(); render(); openItem(x.id); return;
  }
  if (t.dataset.dl && ui.doc){
    const D = ui.doc, tr = t.closest("tr[data-di]"), r = tr && D.lines[+tr.dataset.di]; if (!r) return;
    const k = t.dataset.dl; r[k] = t.value;
    if (k === "bc"){ if (t.value && !r.bid) r.bid = "b" + uid(); render(); return; }
    if (k === "t"){
      const it = itemFromText(t.value);
      if (it){ r.t = itemLabel(it); r.a = ""; delete r.tax;
        if (docSub(D.kind) === "ap"){ if (!String(r.p).trim() || (r.pAuto && r.p === r.pAuto)){ const st = stockByItem().get(it.id), c = buyCostFor(buyCost(it, D.date, st && st.q > 0 ? Math.round(st.v / st.q) : 0), D.party, D.date); r.p = c ? centsToInput(c) : ""; r.pAuto = r.p; } }
        else if (!String(r.p).trim()){ const p = itemSellPrice(it, D.party, parseQty(r.q) || 1, D.date); if (p) r.p = r.pAuto = centsToInput(p); }
        pkPick(r, it, docSub(D.kind) === "ap" || D.kind === "dn" ? "buy" : "sell", D.party, D.date); }
      if (it && D.lines[D.lines.length - 1] === r) D.lines.push(blankDocLine(r));
      render(); const n = document.querySelector(`#doc-form tr[data-di="${D.lines.indexOf(r)}"] [data-dl="${it ? "q" : "a"}"]`); if (n) n.focus();
      return;
    }
    if (k === "a" && D.lines[D.lines.length - 1] === r && t.value){ D.lines.push(blankDocLine(r)); render(); return; }
    if (k === "q" && docSide(D.kind) === "ar" && r.pAuto && r.p === r.pAuto){ const it = itemFromText(r.t), np = it && pkSellPrice(it, D.party, r, D.date); if (np && centsToInput(np) !== r.p){ r.p = r.pAuto = centsToInput(np); render(); return; } }
    docRefresh(); return;
  }
  if (t.dataset.taxr){
    const r = rateById(t.dataset.id); if (!r) return; const k = t.dataset.taxr, T = ui.tax || (ui.tax = {}); T.msg = "";
    if (k === "name"){ const v = t.value.trim(); if (v) r.name = v; }
    else if (k === "parts"){ const pp = parseParts(t.value, r.name); if (pp) r.parts = pp; else T.msg = "Enter the parts as a name and a percent each, separated by semicolons."; }
    else if (acctById(t.value)) r.acct = t.value;
    persist(); render(); return;
  }
  if (t.dataset.taxloc){ const x = locById(t.dataset.taxloc); if (x){ if (t.value) x.taxRate = t.value; else delete x.taxRate; persist(); render(); } return; }
  if (t.dataset.tx && ui.tax){ if (t.value || t.dataset.tx === "loc") ui.tax[t.dataset.tx] = t.value; render(); return; }
  if (t.dataset.doc && ui.doc){
    const D = ui.doc, k = t.dataset.doc;
    if (k === "dmg" || k === "negOk"){ D[k] = t.checked; docRefresh(); return; }
    if (k === "matchOk"){ const r = poMatch(D); D.matchOk = t.checked && r ? r.sig : ""; docRefresh(); return; }
    if (k === "licOk"){ D.licOk = t.checked ? licDocCheck(D).sig : ""; docRefresh(); return; }
    if (k === "loc" || k === "dept"){ const old = D[k]; D[k] = t.value; for (const r of D.lines) if (!r[k] || r[k] === old) r[k] = t.value; render(); return; }
    if (k === "party"){ D.party = t.value; D.apply = ""; D.ship = null; D.shipEd = false; render(); return; }
    if (k === "srA" && t.value === "__uf"){ D.srA = ufEnsure().id; persist(); render(); return; }
    // Text fields are already up to date from typing; redrawing on blur would interrupt the next click.
    if (k === "no" || k === "memo" || k === "np"){ D[k] = t.value; docRefresh(); return; }
    D[k] = t.value; render(); return;
  }
  if (t.hasAttribute("data-docf")){ ui.docFilter = t.value; ui.docShown = 50; render(); return; }
  if (t.hasAttribute("data-f-autorev")){ if (ui.draft){ ui.draft.autoRev = t.checked; if (t.checked && !ui.draft.revOn) ui.draft.revOn = nextPeriodStart(ui.draft.date || TODAY); updateTotals(); } return; }
  if (t.hasAttribute("data-f-dmg")){ if (ui.draft) ui.draft.dmg = t.checked; return; }
  if (t.hasAttribute("data-cosw")){
    const v = t.value;
    if (v === "__add"){ t.value = coId; ui.addingCompany = true; ui.setup = null; render(); scrollTo(0, 0); }
    else if (v === "__manage"){ t.value = coId; ui.addingCompany = false; go("setup"); }
    else switchCompany(v);
    return;
  }
  if (t.hasAttribute("data-datefmt")){ books.dateFormat = t.value; persist(); render(); return; }
  if (t.hasAttribute("data-currency")){ if (CURRENCIES.some(c => c[0] === t.value)){ books.currency = t.value; persist(); render(); setStatus(`Currency: ${t.value}.`); } return; }
  if (t.hasAttribute("data-cursym")){ if (t.checked) books.curSym = true; else delete books.curSym; persist(); render(); return; }
  if (t.hasAttribute("data-restore")){ if (t.files && t.files[0]) readBackup(t.files[0]); return; }
  if (t.hasAttribute("data-imp-file")){ if (t.files && t.files[0]) readFile(t.files[0]); return; }
  if (t.hasAttribute("data-bk-file")){ const file = t.files && t.files[0]; if (file) file.text().then(x => bkLoad(parseDelimited(x), file.name)).catch(() => { bkState().msg = "Couldn’t read that file. Save it as a CSV and try again."; render(); }); return; }
  if (t.dataset.bk && books){ bankInput(t); return; }
  if (t.dataset.rule){
    const r = bkRules().find(x => x.id === t.dataset.id); if (!r) return;
    if (t.dataset.rule === "contains"){ const v = t.value.trim(); if (v) r.contains = v; else t.value = r.contains; }
    else if (acctById(t.value)) r.acct = t.value;
    persist(); if (ui.bank && ui.bank.rows){ bkSuggest(); render(); } return;
  }
  if (t.dataset.imp && imp){
    const k = t.dataset.imp, u = t.dataset.key !== undefined ? imp.unknown[t.dataset.key] : null;
    if (k === "type"){ imp = {type:t.value}; renderImport(); }
    else if (k === "order" || k === "mode" || k === "defLoc" || k === "defDept"){ imp[k] = t.value; renderImport(); }
    else if (k === "create" && u){ u.create = t.checked; renderImport(); }
    else if (u) u[k] = t.value;
    return;
  }
  if (t.dataset.s && t.dataset.s !== "company" && t.dataset.s !== "locs" && t.dataset.s !== "depts"){
    const s = (books && !ui.addingCompany) ? ui.calDraft : ui.setup; if (!s) return;
    s[t.dataset.s] = t.value; render(); return;
  }
  if (t.dataset.sl && t.dataset.sl !== "q"){ const g = slState(t.dataset.sub); if (t.dataset.sl === "pid" || t.value) g[t.dataset.sl] = t.value; render(); return; }
  if (t.dataset.cal === "year"){ ui.calYear = t.value; render(); return; }
  if (t.dataset.p){
    const k = t.dataset.p;
    if (k === "loc" || k === "dept"){ ui[k] = t.value; render(); return; }
    if (k === "pcmp" || k === "pn"){ ui[k] = t.value; savePeriod(); render(); return; }
    if (k === "nzOnly"){ ui.nzOnly = t.checked; render(); return; }
    if (k === "cmp" || k === "plView" || k === "budBy"){ ui[k] = t.value; savePeriod(); render(); return; }
    if (k === "pvar"){ ui.pvar = t.checked; savePeriod(); render(); return; }
    if (k === "period"){ if (!t.value) return; const [a, z] = t.value.split("|"); if (ui.view !== "balance-sheet" && ui.view !== "trial-balance" && ui.view !== "receivables" && ui.view !== "payables") ui.from = a; ui.to = z; ui.preset = ""; savePeriod(); render(); return; }
    if (t.value){ ui[k] = t.value; ui.preset = ""; savePeriod(); render(); }
    return;
  }
  if (t.dataset.g){
    const k = t.dataset.g;
    if (k === "from" || k === "to"){ if (t.value) glSet({[k]:t.value}); }
    else if (k === "period"){ if (t.value){ const [a, z] = t.value.split("|"); glSet({from:a, to:z}); } }
    else if (k === "acct"){
      const v = t.value;
      if (!v) glSet({ids:null, label:""});
      else if (v.startsWith("h:")){ const h = acctById(v.slice(2)); glSet({ids:acctLeaves(h).map(a => a.id), label:h.name}); }
      else if (v.startsWith("a:")) glSet({ids:[v.slice(2)], label:""});
    }
    return;
  }
  if (t.dataset.dimcode){
    const list = t.dataset.dimcode === "loc" ? books.locations : books.departments, x = list.find(v => v.id === t.dataset.id); if (!x) return;
    const c = t.value.trim(), clash = [...books.locations, ...books.departments].some(v => v !== x && v.code === c);
    ui.dimMsg = null;
    if (!dimCodeOk(t.dataset.dimcode, c)) ui.dimMsg = {kind:t.dataset.dimcode, text:dimCodeMsg(t.dataset.dimcode)};
    else if (clash) ui.dimMsg = {kind:t.dataset.dimcode, text:`Code ${c} is already used.`};
    else x.code = c;
    persist(); render(); return;
  }
  if (t.dataset.catname){
    const c = books.categories.find(v => v.id === t.dataset.catname); if (!c) return;
    const name = t.value.trim(); if (name && !Object.entries(CATS).some(([k, v]) => k !== c.id && keyOf(v.label) === keyOf(name))) c.name = name;
    persist(); render(); return;
  }
  if (t.dataset.catbase){
    const c = books.categories.find(v => v.id === t.dataset.catbase); if (!c) return;
    c.base = t.value; applyCats();
    for (const a of books.accounts){
      if (a.cat !== c.id) continue;
      if (!subOk(a.cat)) delete a.sub;
      const ph = a.parent && acctById(a.parent); if (ph && secOf(ph.cat) !== secOf(a.cat)) delete a.parent;
      if (a.header) for (const kid of books.accounts) if (kid.parent === a.id && secOf(kid.cat) !== secOf(a.cat)) delete kid.parent;
    }
    persist(); render(); return;
  }
  if (t.dataset.dim){
    const list = t.dataset.dim === "loc" ? books.locations : books.departments, x = list.find(v => v.id === t.dataset.id); if (!x) return;
    const name = t.value.trim();
    if (name && !list.some(v => v !== x && keyOf(v.name) === keyOf(name))) x.name = name;
    t.value = x.name; persist(); return;
  }
  if (t.dataset.acc){
    const a = acctById(t.dataset.id); if (!a) return;
    const k = t.dataset.acc;
    if (k === "name"){ a.name = t.value.trim() || a.name; t.value = a.name; }
    else if (k === "code"){
      const c = t.value.trim(); ui.accMsg = "";
      if (!ACCT_CODE.test(c)) ui.accMsg = `“${c}” isn’t a valid code. Account codes are 5 digits, such as 40300.`;
      else if (books.accounts.some(x => x !== a && x.code === c)) ui.accMsg = `Code ${c} is already used by ${acctLabel(books.accounts.find(x => x !== a && x.code === c))}.`;
      else a.code = c;
    }
    else if (k === "sub"){
      delete a.sub; delete a.ic;
      if (t.value === "ic") a.ic = CATS[a.cat].t === "asset" ? "rec" : "pay"; else if (t.value) a.sub = t.value;
    }
    else if (k === "ebitda"){ if (t.value) a.ebitda = t.value; else delete a.ebitda; }
    else if (k === "parent" && t.value === "__header"){
      // A header can.t hold postings and carries no subledger or EBITDA tracking. On a header this means "not under another".
      if (a.header){ delete a.parent; ui.accMsg = ""; persist(); render(); return; }
      const n = books.entries.reduce((x, e) => x + e.lines.filter(l => l.a === a.id).length, 0);
      if (n) ui.accMsg = `${acctLabel(a)} can’t become a header account because it has ${n.toLocaleString()} posted ${n === 1 ? "line" : "lines"}. Headers can’t hold postings: create a new header account and file this account under it instead.`;
      else { a.header = true; delete a.sub; delete a.ic; delete a.ebitda; ui.accMsg = ""; }
    }
    else if (k === "parent" && t.value === "__regular"){
      const kids = books.accounts.filter(x => x.parent === a.id);
      if (kids.length) ui.accMsg = `${acctLabel(a)} still has ${kids.length} ${kids.length === 1 ? "sub-account" : "sub-accounts"} filed under it. Set their Header to None or another header first.`;
      else { delete a.header; ui.accMsg = ""; }
    }
    else if (k === "parent"){
      const h = t.value && acctById(t.value);
      if (!t.value) delete a.parent;
      else if (h && parentsFor(a).includes(h)) a.parent = h.id;
      else ui.accMsg = h ? `${acctLabel(h)} sits under ${acctLabel(a)}, so ${a.name} can’t go under it.` : "Choose a header account.";
    }
    else {
      a.cat = t.value;
      if (!subOk(a.cat)){ delete a.sub; delete a.ic; }
      else if (a.ic) a.ic = CATS[a.cat].t === "asset" ? "rec" : "pay";
      if (!CATS[a.cat].pl) delete a.ebitda;
      if (a.header){ for (const kid of books.accounts) if (kid.parent === a.id && secOf(kid.cat) !== secOf(a.cat)) delete kid.parent; }
      else if (a.parent && acctById(a.parent) && secOf(acctById(a.parent).cat) !== secOf(a.cat)) delete a.parent;
    }
    persist();
    if (k !== "name") render();
    return;
  }
  if (t.dataset.pinact){ ui.pInact = {...(ui.pInact || {}), [t.dataset.pinact]:t.checked}; render(); return; }
  if (t.dataset.party){
    const p = partyById(t.dataset.id); if (!p) return;
    if (t.dataset.party === "name"){ p.name = t.value.trim() || p.name; t.value = p.name; }
    else if (t.dataset.party === "tax"){ if (t.value === "exempt"){ p.taxExempt = true; delete p.taxRate; } else { delete p.taxExempt; if (t.value) p.taxRate = t.value; else delete p.taxRate; } }
    else if (t.dataset.party === "cert"){ p.taxCert = t.value.trim(); }
    else if (t.dataset.party === "channel"){ if (t.value === "retail") p.channel = "retail"; else delete p.channel; }
    else if (t.dataset.party === "limit"){ const n = parseAmt(t.value); if (isNaN(n)){ ui.partyMsg = {sub:"ar", bad:true, text:`The credit limit must be an amount, or blank, so ${p.name}’s limit wasn’t changed.`}; render(); return; } if (n) p.limit = n; else delete p.limit; ui.partyMsg = null; }
    else if (t.dataset.party === "email"){ const v = t.value.trim(); if (!emailOk(v)){ ui.partyMsg = {sub:p.kind === "customer" ? "ar" : "ap", bad:true, text:`“${v}” doesn’t look like an email address, so ${p.name}’s email wasn’t changed. Check it, or clear the box.`}; render(); return; } if (v) p.email = v; else delete p.email; ui.partyMsg = null; }
    else if (t.dataset.party === "t1099"){ if (t.checked){ p.t1099 = true; p.f1099 = p.f1099 || "nec"; } else { delete p.t1099; delete p.f1099; } }
    else if (t.dataset.party === "f1099"){ p.f1099 = t.value === "misc" ? "misc" : "nec"; }
    else if (t.dataset.party.startsWith("cf:")) cfSet(p, t.dataset.party.slice(3), t.value);
    else if (t.dataset.party === "tin"){ const v = t.value.trim(); if (v) p.tin = v; else delete p.tin; }
    else if (t.dataset.party === "phone"){ const v = t.value.trim(); if (v) p.phone = v; else delete p.phone; }
    else if (t.dataset.party === "termsSel"){ if (t.value === "custom"){ if (ui.pEdit) ui.pEdit.custom = true; render(); setTimeout(() => { const c = $('#party-edit [data-party="terms"]'); if (c) c.focus(); }, 0); return; } if (ui.pEdit) ui.pEdit.custom = false; p.terms = t.value === "" ? null : Number(t.value); }
    else if (t.dataset.party === "shipSame"){ if (t.checked) delete p.ship; else p.ship = {...(p.bill || {})}; }
    else if (/^(bill|ship)\./.test(t.dataset.party)){
      // One field of the bill to or ship to address; an empty bill to address is removed, a ship to one stays until "Same" is ticked.
      const [w, k] = t.dataset.party.split("."), v = t.value.trim(), a = p[w] || (p[w] = {});
      if (v) a[k] = v; else delete a[k];
      if (w === "bill" && addrEmpty(a)) delete p.bill;
    }
    else { const v = t.value.trim(), n = parseInt(v,10); if (!v) p.terms = null; else if (isFinite(n) && n >= 0 && n <= 365) p.terms = n; t.value = termsOk(p) ? p.terms : ""; }
    persist(); render();
  }
});
document.addEventListener("keydown", ev => {
  // Up and down move through the sidebar and its fly-out menus; right opens a heading's menu; Escape closes the sidebar on narrow screens.
  if (ev.target.matches && ev.target.matches("#tabs .side-head") && ev.key === "ArrowRight"){ ev.preventDefault(); const p = $(`#${ev.target.getAttribute("popovertarget")}`); if (p) p.showPopover(); return; }
  if (ev.target.closest && ev.target.closest(".side-pop") && ev.key === "ArrowLeft"){ ev.preventDefault(); ev.target.closest(".side-pop").hidePopover(); return; }
  if (ev.target.matches && ev.target.matches('[data-cl="name"]') && ev.key === "Enter"){ ev.preventDefault(); clAdd(); return; }
  if (ev.target.matches && ev.target.matches('[data-sv="name"]')){ if (ev.key === "Enter"){ ev.preventDefault(); svSave(); } else if (ev.key === "Escape"){ ui.svNew = null; render(); } return; }
  const rpop = ev.target.closest && ev.target.closest(".row-pop");
  if (rpop && (ev.key === "ArrowDown" || ev.key === "ArrowUp")){ ev.preventDefault(); const bs = [...rpop.querySelectorAll("button")], i = bs.indexOf(ev.target), n = bs[(i + (ev.key === "ArrowDown" ? 1 : -1) + bs.length) % bs.length]; if (n) n.focus(); return; }
  const tab = ev.target.closest && (ev.target.closest("#tabs button") || ev.target.closest(".side-pop button"));
  if (tab && (ev.key === "ArrowDown" || ev.key === "ArrowUp")){
    const all = [...(tab.closest(".side-pop") || $("#tabs")).querySelectorAll('button[data-act="go"], button[data-act="sv-open"], .side-head, .side-item')].filter(x => x.offsetParent !== null), i = all.indexOf(tab.matches('[data-act="fav-rep"], [data-act="sv-del"]') ? tab.previousElementSibling : tab);
    const next = all[i + (ev.key === "ArrowDown" ? 1 : -1)];
    if (next){ ev.preventDefault(); next.focus(); next.scrollIntoView({block:"nearest"}); }
    return;
  }
  if (ev.key === "Escape" && document.body.classList.contains("nav-open")){ navOpen(false); $("#nav-toggle").focus(); return; }
  if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter" && ui.view === "journal" && $("#savebtn") && !$("#savebtn").disabled){ ev.preventDefault(); saveDraft(); }
});
