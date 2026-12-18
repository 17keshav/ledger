"use strict";
/* ---------- Basics ---------- */
const $ = s => document.querySelector(s);
/* Theme (Settings, Appearance): light, dark, or the device's setting, kept per browser in localStorage "ledger-theme".
   The CSS follows data-theme on <html>; with none it follows prefers-color-scheme. index.html applies it before the page draws. */
const THEMES = [["system", "Match this device"], ["light", "Light"], ["dark", "Dark"]];
function themeGet(){ try { const t = localStorage.getItem("ledger-theme"); return t === "light" || t === "dark" ? t : "system"; } catch(e){ return "system"; } }
function themeSet(t){
  try { if (t === "light" || t === "dark") localStorage.setItem("ledger-theme", t); else localStorage.removeItem("ledger-theme"); } catch(e){}
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
}
themeSet(themeGet());
// Marks a field that must be filled in: a red asterisk, read out as "required".
const REQ = `<span class="req" title="Required"><span aria-hidden="true">*</span><span class="sr-only"> (required)</span></span>`;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const TODAY = new Date().toLocaleDateString("en-CA");
const YEAR = TODAY.slice(0,4);
const r2 = n => Math.round(n*100)/100;
const uid = () => Math.random().toString(36).slice(2,8) + Date.now().toString(36).slice(-4);
const NF = new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
/* Currency (Settings, Company): books.currency, an ISO code, USD when not set. It only labels amounts; nothing is converted. */
const CURRENCIES = [["USD", "US dollar"], ["EUR", "Euro"], ["GBP", "British pound"], ["CAD", "Canadian dollar"], ["AUD", "Australian dollar"], ["NZD", "New Zealand dollar"],
  ["INR", "Indian rupee"], ["JPY", "Japanese yen"], ["CNY", "Chinese yuan"], ["HKD", "Hong Kong dollar"], ["SGD", "Singapore dollar"], ["CHF", "Swiss franc"],
  ["SEK", "Swedish krona"], ["NOK", "Norwegian krone"], ["DKK", "Danish krone"], ["PLN", "Polish złoty"], ["MXN", "Mexican peso"], ["BRL", "Brazilian real"],
  ["ZAR", "South African rand"], ["AED", "UAE dirham"], ["SAR", "Saudi riyal"], ["ILS", "Israeli new shekel"], ["TRY", "Turkish lira"], ["KRW", "South Korean won"],
  ["PHP", "Philippine peso"], ["MYR", "Malaysian ringgit"], ["THB", "Thai baht"], ["IDR", "Indonesian rupiah"], ["PKR", "Pakistani rupee"], ["BDT", "Bangladeshi taka"],
  ["NGN", "Nigerian naira"], ["KES", "Kenyan shilling"], ["EGP", "Egyptian pound"]];
const curCode = () => (typeof books !== "undefined" && books && books.currency) || "USD";
const curSymCache = {};
// The currency's sign, such as $, €, £, CA$ or "CHF " (a space after letters).
function curSymbol(code = curCode()){
  if (curSymCache[code]) return curSymCache[code];
  let s = code;
  try { s = new Intl.NumberFormat("en-US", {style:"currency", currency:code, currencyDisplay:"symbol"}).formatToParts(0).find(p => p.type === "currency").value; } catch(e){}
  return curSymCache[code] = /[A-Za-z.]$/.test(s) ? s + " " : s;
}
// PDFs use the standard fonts, which have $, £, ¥ and € but not ₹ or ₩: other signs print as the code.
const pdfCur = () => { const s = curSymbol(); return /^[\x20-\x7E£¥€]+$/.test(s) ? s : curCode() + " "; };
function money(c, dash=true){
  if (!c) return dash ? "–" : "0.00";
  const s = NF.format(Math.abs(c)/100);
  return c < 0 ? `<span class="neg">(${s})</span>` : s;
}
function parseAmt(s){
  s = String(s ?? "").replace(/[,$\s]/g,"");
  if (!s) return 0;
  const n = Number(s);
  return isFinite(n) && n >= 0 ? Math.round(n*100) : NaN;
}
// Amounts put into boxes carry comma separators (1,234.50); every reader (parseAmt, parseQty, budParse) ignores them.
const centsToInput = c => c ? NF.format(c/100) : "";
// Adds comma separators to a typed number, keeping its decimals as typed: "1234567.5" → "1,234,567.5". Anything else is left alone.
function numGroup(s){
  const m = String(s ?? "").trim().replace(/,/g, "").match(/^(-?)(\d+)(\.\d*)?$/);
  return m ? m[1] + BigInt(m[2]).toLocaleString("en-US") + (m[3] || "") : s;
}
// Dates are shown, and typed, in the format chosen under Settings, Company (mm-dd-yyyy unless changed); they're stored, and exported, as yyyy-mm-dd.
const DATE_FORMATS = ["MM-DD-YYYY","MM/DD/YYYY","DD-MM-YYYY","DD/MM/YYYY","DD.MM.YYYY","YYYY-MM-DD"];
const dateFmt = () => (typeof books !== "undefined" && books && DATE_FORMATS.includes(books.dateFormat)) ? books.dateFormat : "MM-DD-YYYY";
function fmtDate(iso){
  const [y,m,d] = String(iso || "").slice(0, 10).split("-");
  return y && m && d ? dateFmt().replace("YYYY", y).replace("MM", m).replace("DD", d) : String(iso || "");
}
// Day and month only, for lists of weeks.
const fmtDayMonth = iso => { const f = dateFmt(), [, m, d] = iso.split("-"); return (f.startsWith("YYYY") ? f.slice(5) : f.slice(0, 5)).replace("MM", m).replace("DD", d); };
// Reads a date typed in the chosen format; separators can be - / . or a space, or none (8 digits). Returns yyyy-mm-dd, or null.
function parseUserDate(text){
  const t = String(text || "").trim(); if (!t) return "";
  const order = dateFmt().match(/YYYY|MM|DD/g);
  let parts = t.match(/\d+/g) || [];
  if (parts.length === 1 && parts[0].length === 8) parts = order.map((k, i, a) => { const at = a.slice(0, i).reduce((x, q) => x + (q === "YYYY" ? 4 : 2), 0); return parts[0].slice(at, at + (k === "YYYY" ? 4 : 2)); });
  if (parts.length !== 3) return null;
  const v = {}; order.forEach((k, i) => { v[k] = +parts[i]; });
  if (String(parts[order.indexOf("YYYY")]).length === 2) v.YYYY += 2000;
  if (v.YYYY < 1900 || v.YYYY > 2200 || v.MM < 1 || v.MM > 12 || v.DD < 1 || v.DD > 31) return null;
  const dt = new Date(v.YYYY, v.MM - 1, v.DD); if (dt.getMonth() !== v.MM - 1) return null;
  return `${v.YYYY}-${String(v.MM).padStart(2, "0")}-${String(v.DD).padStart(2, "0")}`;
}
// A date field: a text box in the chosen format and a calendar button. The value the app reads lives in a hidden
// native date input that carries the field's data attributes, so the rest of the code sees yyyy-mm-dd as before.
const CAL_ICON = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3" width="13" height="11.5" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M1.5 6.5h13M5 1.5v3M11 1.5v3" stroke="currentColor" stroke-width="1.4" fill="none"/></svg>`;
function dateBox(attrs, iso){
  iso = iso || ""; const ph = dateFmt().toLowerCase();
  return `<span class="dbox"><input type="text" class="dtext" inputmode="numeric" autocomplete="off" placeholder="${ph}" value="${esc(iso ? fmtDate(iso) : "")}" title="Type a date as ${ph}, or use the calendar"><button type="button" class="dcal" data-dcal tabindex="-1" aria-label="Pick a date from a calendar" title="Pick a date">${CAL_ICON}</button><input type="date" class="dnative" ${attrs} value="${esc(iso)}" tabindex="-1" aria-hidden="true"></span>`;
}
function commitDateText(t){
  const nat = t.parentElement && t.parentElement.querySelector(".dnative"); if (!nat) return;
  const iso = parseUserDate(t.value);
  if (iso === null){ t.classList.add("bad"); t.title = `Enter the date as ${dateFmt().toLowerCase()}`; return; }
  t.classList.remove("bad"); t.title = `Type a date as ${dateFmt().toLowerCase()}, or use the calendar`;
  if (iso) t.value = fmtDate(iso);
  if (iso === nat.value) return;
  nat.value = iso;
  nat.dispatchEvent(new Event("input", {bubbles:true}));
  if (nat.isConnected) nat.dispatchEvent(new Event("change", {bubbles:true}));
}
document.addEventListener("change", ev => { if (ev.target.classList && ev.target.classList.contains("dtext")) commitDateText(ev.target); }, true);
document.addEventListener("keydown", ev => { if (ev.key === "Enter" && ev.target.classList && ev.target.classList.contains("dtext")){ ev.preventDefault(); commitDateText(ev.target); } }, true);
document.addEventListener("input", ev => { if (ev.target.classList && ev.target.classList.contains("dtext")) ev.target.classList.remove("bad"); }, true);
// A date picked from the calendar shows in the text box straight away.
const syncDateText = ev => { const n = ev.target; if (n.classList && n.classList.contains("dnative")){ const t = n.parentElement.querySelector(".dtext"); if (t){ t.value = n.value ? fmtDate(n.value) : ""; t.classList.remove("bad"); } } };
document.addEventListener("input", syncDateText, true);
document.addEventListener("change", syncDateText, true);
document.addEventListener("click", ev => {
  const b = ev.target.closest && ev.target.closest("[data-dcal]"); if (!b) return;
  ev.preventDefault();
  const nat = b.parentElement.querySelector(".dnative"), txt = b.parentElement.querySelector(".dtext");
  try { nat.showPicker(); } catch(e){ txt.focus(); }
});
function addDays(iso, n){ const [y,m,d]=iso.split("-").map(Number); const t=new Date(y,m-1,d+n); return t.toLocaleDateString("en-CA"); }
const lcFirst = s => s.charAt(0).toLowerCase() + s.slice(1);

