"use strict";
/* ---------- Routing ---------- */
function readHash(){
  const h = location.hash.slice(1);
  // Receiving payments and paying bills used to be a Cash tab; old links open Receive payments under Receivables.
  if (h === "cash"){ ui.view = "receivables"; ui.subView = {...(ui.subView || {}), ar:"pay"}; history.replaceState(null, "", "#receivables"); return; }
  if (VIEWS[h]) ui.view = h;
}
window.addEventListener("hashchange", () => { readHash(); render(); });
function go(view){ if (location.hash.slice(1) !== view) location.hash = view; else render(); }

/* ---------- Fiscal calendar ---------- */
// Weeks run Sunday to Saturday. A custom calendar starts each fiscal year on a Sunday and adds a 53rd week
// whenever that keeps the year starting within three days of the first year's anniversary.
const PATTERNS = {"445":[4,4,5], "454":[4,5,4], "544":[5,4,4]};
const DOW = iso => new Date(utc(iso)).getUTCDay();
const WEEKDAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
let calOverride = null, calCache = {key:"", starts:new Map(), years:new Map()};
const cal = () => calOverride || (books && books.calendar) || {type:"standard", startMonth:1, naming:"end"};
function withCal(c, fn){ const prev = calOverride; calOverride = c; try { return fn(); } finally { calOverride = prev; } }
function ensureCal(){ const k = JSON.stringify(cal()); if (calCache.key !== k) calCache = {key:k, starts:new Map(), years:new Map()}; }
function anniversary(iso, k){ const [y,m,d] = iso.split("-").map(Number); const t = new Date(y+k, m-1, d); if (t.getMonth() !== m-1) t.setDate(0); return t.toLocaleDateString("en-CA"); }
function retailStart(c, k){
  if (calCache.starts.has(k)) return calCache.starts.get(k);
  let s;
  if (k === 0) s = c.start;
  else if (k > 0){ s = addDays(retailStart(c, k-1), 364); if (daysBetween(s, anniversary(c.start, k)) > 3) s = addDays(s, 7); }
  else { s = addDays(retailStart(c, k+1), -364); if (daysBetween(anniversary(c.start, k), s) > 3) s = addDays(s, -7); }
  calCache.starts.set(k, s); return s;
}
function fiscalYearOf(iso){
  ensureCal(); const c = cal();
  if (c.type === "retail"){
    let k = Math.floor(daysBetween(c.start, iso) / 364);
    while (iso < retailStart(c, k)) k--;
    while (iso >= retailStart(c, k+1)) k++;
    return buildYear(retailStart(c, k), retailStart(c, k+1));
  }
  const [y, m] = iso.split("-").map(Number), sm = +c.startMonth || 1, sy = m >= sm ? y : y - 1, mm = String(sm).padStart(2,"0");
  return buildYear(`${sy}-${mm}-01`, `${sy+1}-${mm}-01`);
}
const weekNo = (weeks, iso) => { for (const w of weeks) if (iso >= w.start && iso <= w.end) return w.n; return 0; };
function buildYear(start, nextStart){
  if (calCache.years.has(start)) return calCache.years.get(start);
  const c = cal(), end = addDays(nextStart, -1), months = [];
  if (c.type === "retail"){
    const pat = PATTERNS[c.pattern] || PATTERNS["445"], total = daysBetween(start, nextStart) / 7;
    let w = 0;
    for (let i = 0; i < 12; i++){
      const n = pat[i % 3] + (i === 11 ? total - 52 : 0), ms = addDays(start, w*7);
      w += n; months.push({n:i+1, start:ms, end:addDays(start, w*7 - 1)});
    }
  } else {
    let [y, m] = start.split("-").map(Number);
    for (let i = 0; i < 12; i++){
      const ms = `${y}-${String(m).padStart(2,"0")}-01`; m++; if (m > 12){ m = 1; y++; }
      months.push({n:i+1, start:ms, end:addDays(`${y}-${String(m).padStart(2,"0")}-01`, -1)});
    }
  }
  const weeks = []; let ws = start, n = 1;
  while (ws <= end){ const sat = addDays(ws, (6 - DOW(ws) + 7) % 7), we = sat < end ? sat : end; weeks.push({n, start:ws, end:we}); ws = addDays(we, 1); n++; }
  for (const mo of months){
    mo.w1 = weekNo(weeks, mo.start); mo.w2 = weekNo(weeks, mo.end);
    mo.label = c.type === "retail" ? `Period ${mo.n}` : new Date(utc(mo.start)).toLocaleDateString("en-US", {month:"long", year:"numeric", timeZone:"UTC"});
  }
  const fy = {label:"FY" + (c.naming === "start" ? start.slice(0,4) : end.slice(0,4)), start, end, nextStart, months, weeks};
  calCache.years.set(start, fy); return fy;
}
function fiscalInfo(iso){
  const fy = fiscalYearOf(iso), mo = fy.months.find(m => iso >= m.start && iso <= m.end);
  return {fy, period: mo ? mo.n : 0, week: weekNo(fy.weeks, iso)};
}
function calProblem(s){
  if (!s.calType) return "Choose which calendar to follow.";
  if (s.calType === "retail"){
    if (!s.start) return "Enter the first day of a fiscal year.";
    if (DOW(s.start) !== 0) return `Fiscal weeks start on Sunday, and ${fmtDate(s.start)} is a ${WEEKDAYS[DOW(s.start)]}.`;
  }
  return "";
}
function calFromDraft(s){
  if (s.calType === "standard") return {type:"standard", startMonth:+s.startMonth || 1, naming:s.naming || "end"};
  if (s.calType === "retail") return {type:"retail", start:s.start, pattern:s.pattern || "445", naming:s.naming || "end"};
  return null;
}
const draftFromCal = c => ({calType:c ? c.type : "", startMonth:(c && c.startMonth) || 1, start:(c && c.start) || "", pattern:(c && c.pattern) || "445", naming:(c && c.naming) || "end"});
function calPreview(s){
  const p = calProblem(s);
  if (p){
    const fix = s.calType === "retail" && s.start && DOW(s.start) !== 0 ? ` <button class="linkish" data-act="cal-sunday">Use Sunday, ${fmtDate(addDays(s.start, -DOW(s.start)), true)}</button>` : "";
    return `<span class="${s.calType ? "neg" : ""}">${esc(p)}</span>${fix}`;
  }
  return withCal(calFromDraft(s), () => {
    const fy = fiscalYearOf(TODAY), m1 = fy.months[0], m12 = fy.months[11];
    return `The current fiscal year is ${fy.label}: ${fmtDate(fy.start)} to ${fmtDate(fy.end)}, ${fy.weeks.length} weeks. ${m1.label} runs ${fmtDate(m1.start,true)} to ${fmtDate(m1.end,true)}; ${m12.label} ends ${fmtDate(m12.end,true)}.`;
  });
}
function calendarFields(s){
  const months = Array.from({length:12}, (_, i) => `<option value="${i+1}" ${+s.startMonth === i+1 ? "selected" : ""}>${new Date(2026, i, 1).toLocaleDateString("en-US",{month:"long"})}</option>`).join("");
  return `<fieldset class="cal"><legend>Which calendar should the company follow?</legend>
    <label class="radio"><input type="radio" name="cal-type" data-s="calType" value="standard" ${s.calType === "standard" ? "checked" : ""}><span><strong>Calendar months</strong><br><span class="hint">Twelve fiscal months that match calendar months, starting in the month you choose.</span></span></label>
    <label class="radio"><input type="radio" name="cal-type" data-s="calType" value="retail" ${s.calType === "retail" ? "checked" : ""}><span><strong>Custom fiscal calendar</strong><br><span class="hint">Twelve fiscal months made of whole weeks, Sunday to Saturday, laid out from the first day of your fiscal year.</span></span></label>
    <div class="cal-opts">
      ${s.calType === "standard" ? `<label><span class="lbl">Fiscal year starts in${REQ}</span><select data-s="startMonth">${months}</select></label>` : ""}
      ${s.calType === "retail" ? `<label><span class="lbl">First day of a fiscal year${REQ}</span>${dateBox(`data-s="start"`, esc(s.start))}</label>
        <label>Weeks per month in each quarter<select data-s="pattern">${["445","454","544"].map(p => `<option value="${p}" ${s.pattern === p ? "selected" : ""}>${p.split("").join("-")}</option>`).join("")}</select></label>` : ""}
      ${s.calType ? `<label>Name each fiscal year by<select data-s="naming"><option value="end" ${s.naming !== "start" ? "selected" : ""}>The year it ends</option><option value="start" ${s.naming === "start" ? "selected" : ""}>The year it starts</option></select></label>` : ""}
    </div>
    <p class="hint cal-preview">${calPreview(s)}</p>
  </fieldset>`;
}

