"use strict";
/* ---------- Import ---------- */
let imp = null;
const IMP_TYPES = {je:"Journal entries", ar:"Customer invoices", ap:"Vendor bills"};
const HDR = {
  inv:["invoice","invoiceno","invoicenumber","invno","invoiceid","invoicenum","bill","billno","billnumber","billid","vendorinvoice","vendorinvoiceno","vendorinvoicenumber","documentno","docno","documentnumber"],
  ref:["entry","entryno","entrynumber","entryid","ref","reference","refno","journal","journalno","journalnumber","journalid","je","jeno","jenumber","jeid","voucher","voucherno","transactionid","txnid","txn","batch"],
  date:["date","postingdate","entrydate","transactiondate","txndate","postdate","gldate","effectivedate","invoicedate","billdate","documentdate","docdate"],
  due:["duedate","due","paymentdue","dueon"],
  terms:["terms","paymentterms","termsdays","netdays"],
  memo:["description","memo","narration","details","explanation","particulars","notes","note","linememo","linedescription"],
  itemCode:["itemcode","sku","itemno","itemnumber","itemsku","productcode","partnumber","partno","item"],
  iqty:["quantity","qty","units","itemquantity"],
  code:["accountcode","acctcode","accountno","accountnumber","acctno","acctnumber","glcode","glaccountnumber","glaccountcode","code"],
  acct:["account","accountname","acct","acctname","glaccount","glaccountname","ledger","ledgeraccount"],
  debit:["debit","dr","debitamount","debits"],
  credit:["credit","cr","creditamount","credits"],
  amount:["amount","value","netamount","net","lineamount","total","linetotal"],
  icLoc:["iclocationcode","intercompanylocationcode","duetofromlocationcode","counterpartylocationcode","counterpartycode","iclocation"],
  locCode:["locationcode","loccode","locationno","locationnumber","sitecode","branchcode","storecode","entitycode","subsidiarycode"],
  deptCode:["departmentcode","deptcode","departmentno","departmentnumber","divisioncode","costcentercode","costcentrecode"],
  loc:["location","loc","locationname","subsidiary","site","branch","store","entity"],
  dept:["department","dept","departmentname","division","costcenter","costcentre"],
  party:["party","customer","vendor","supplier","customervendor","customerorvendor","vendorcustomer","contact","payee","name","partyname","customername","vendorname","suppliername","client","clientname"],
};
const MONTHS = ["jan","feb","mar","apr","may","jun","jul","aug","sep","oct","nov","dec"];
const normH = s => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
function catOptions(sel){ return Object.entries(CATS).map(([k,c]) => `<option value="${k}" ${k===sel?"selected":""}>${esc(c.label)}</option>`).join(""); }
function parseDelimited(text){
  text = String(text).replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/).find(l => l.trim()) || "";
  const delim = [",",";","\t"].map(d => [d, first.split(d).length]).sort((a,b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++){
    const ch = text[i];
    if (q){ if (ch === '"'){ if (text[i+1] === '"'){ f += '"'; i++; } else q = false; } else f += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim){ row.push(f); f = ""; }
    else if (ch === "\n" || ch === "\r"){ if (ch === "\r" && text[i+1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += ch;
  }
  if (f || row.length){ row.push(f); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim()));
}
function mapHeader(rows, type){
  for (let h = 0; h < Math.min(rows.length, 10); h++){
    const map = {};
    rows[h].forEach((c, i) => { const n = normH(c); for (const [k, list] of Object.entries(HDR)) if (map[k] === undefined && list.includes(n)){ map[k] = i; break; } });
    const base = map.date !== undefined && map.memo !== undefined && map.code !== undefined && map.acct !== undefined && map.locCode !== undefined && map.loc !== undefined
      && map.deptCode !== undefined && map.dept !== undefined && (map.amount !== undefined || map.debit !== undefined || map.credit !== undefined);
    if (base && (type === "je" || ((map.inv !== undefined || map.ref !== undefined) && map.party !== undefined))) return {h, map};
  }
  return null;
}
function parseMoney(v){
  let s = String(v ?? "").trim(); if (!s) return 0;
  let neg = false;
  if (/^\(.*\)$/.test(s)){ neg = true; s = s.slice(1, -1); }
  if (/-$/.test(s)){ neg = true; s = s.slice(0, -1); }
  s = s.replace(/[^0-9.,\-]/g, "");
  if (/,\d{1,2}$/.test(s) && s.indexOf(".") < s.lastIndexOf(",")) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (s.startsWith("-")){ neg = !neg; s = s.slice(1); }
  const n = Number(s);
  if (s === "" || !isFinite(n)) return NaN;
  return Math.round(n*100) * (neg ? -1 : 1);
}
function parseDateStr(v, order){
  const s = String(v ?? "").trim(); let m;
  const iso = (y, mo, d) => {
    y = +y; if (y < 100) y += 2000; mo = +mo; d = +d;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const t = new Date(y, mo-1, d); if (t.getMonth() !== mo-1) return null;
    return `${y}-${String(mo).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
  };
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return iso(m[1], m[2], m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/))) return order === "dmy" ? iso(m[3], m[2], m[1]) : iso(m[3], m[1], m[2]);
  if ((m = s.match(/^(\d{1,2})[-\s]([a-z]{3})[a-z]*\.?[-\s,]+(\d{2,4})$/i))){ const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; return mo ? iso(m[3], mo, m[1]) : null; }
  if ((m = s.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{2,4})$/i))){ const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; return mo ? iso(m[3], mo, m[2]) : null; }
  if (/^\d{5}$/.test(s)) return new Date(Date.UTC(1899,11,30) + (+s)*864e5).toISOString().slice(0,10);
  return null;
}
const SLASH = /^(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}$/;
function guessOrder(vals){
  for (const v of vals){ const m = String(v).trim().match(SLASH); if (m){ if (+m[1] > 12) return "dmy"; if (+m[2] > 12) return "mdy"; } }
  return dateFmt().startsWith("DD") ? "dmy" : "mdy";
}
function resolveAccount(code, name){
  const acc = books.accounts, lc = x => x.toLowerCase().trim();
  if (code){ const a = acc.find(a => a.code === code); if (a) return a; }
  if (name){
    let a = acc.find(a => lc(a.name) === lc(name)) || acc.find(a => a.code === name);
    if (a) return a;
    const m = name.match(/^([0-9][\w.]*)\s*[-–:.]?\s+(.+)$/);
    if (m){ a = acc.find(a => a.code === m[1]) || acc.find(a => lc(a.name) === lc(m[2])); if (a) return a; }
  }
  return null;
}
function guessCat(code, name){
  const n = (name || "").toLowerCase();
  if (/accum/.test(n) && /depreciation|amorti/.test(n)) return "asset-dep";
  if (/cash|bank|checking|savings|petty/.test(n)) return "asset-cash";
  if (/receivable|prepaid|inventory|deposit/.test(n)) return "asset-op";
  if (/loan|mortgage|notes? payable|long[- ]term debt/.test(n)) return "liab-fin";
  if (/payable|accrued|unearned|deferred revenue/.test(n)) return "liab-op";
  if (/equipment|vehicle|building|furniture|property|computer|machinery|land/.test(n)) return "asset-inv";
  if (/capital|equity|drawing|retained|dividend|contribution/.test(n)) return "equity";
  if (/cost of|cogs/.test(n)) return "exp-cogs";
  if (/revenue|sales|income|fees earned/.test(n)) return /interest|other|gain/.test(n) ? "income-oth" : "income-rev";
  if (/interest|income tax|loss on/.test(n)) return "exp-oth";
  return {1:"asset-op",2:"liab-op",3:"equity",4:"income-rev",5:"exp-cogs",6:"exp-op",7:"exp-oth",8:"exp-oth",9:"exp-oth"}[(code || "")[0]] || "exp-op";
}
function nextCode(cat){
  const base = {"asset-cash":10000,"asset-op":11000,"asset-inv":15000,"asset-dep":15900,"liab-op":20000,"liab-fin":25000,"equity":30000,"income-rev":40000,"income-oth":49000,"exp-cogs":50000,"exp-op":60000,"exp-oth":70000}[baseCat(cat)] || 90000;
  const used = new Set(books.accounts.map(a => a.code)); let n = base;
  while (used.has(String(n)) && n < 99990) n += 10;
  return String(n);
}
function loadRows(rows, source){
  const type = (imp && imp.type) || "je";
  if (PI_TYPES[type]) return piLoad(rows, source);
  const hm = mapHeader(rows, type);
  if (!hm){
    imp = {type, error: type === "je"
      ? "Couldn’t find the required columns. The header row needs Date, Description, Account code, Account name, Location code, Location name, Department code, Department name, and Debit and Credit (or Amount). Download the template to see the layout."
      : `Couldn’t find the required columns. The header row needs ${type === "ar" ? "Invoice no., Customer" : "Bill no., Vendor"}, Date, Description, Account code, Account name, Location code, Location name, Department code, Department name and Amount. Download the template to see the layout.`};
    renderImport(); return;
  }
  const {h, map} = hm, g = (r, k) => map[k] === undefined ? "" : String(r[map[k]] ?? "").trim();
  const useDC = map.debit !== undefined || map.credit !== undefined, unknown = {}, lines = [];
  rows.slice(h + 1).forEach((r, i) => {
    const l = {row:h + i + 2, ref:g(r,"ref"), inv:g(r,"inv") || (type !== "je" ? g(r,"ref") : ""), date:g(r,"date"), due:g(r,"due"), terms:g(r,"terms"), memo:g(r,"memo"), code:g(r,"code"), name:g(r,"acct"), party:g(r,"party"), loc:g(r,"loc"), dept:g(r,"dept"), locCode:g(r,"locCode"), deptCode:g(r,"deptCode"), icLoc:g(r,"icLoc"), itemCode:type === "je" ? "" : g(r,"itemCode"), iqty:g(r,"iqty")};
    const dr = g(r,"debit"), cr = g(r,"credit"), amt = g(r,"amount");
    if (!l.code && !l.name && !dr && !cr && !amt && !l.locCode && !l.deptCode) return;
    let net;
    if (useDC && (dr || cr)){ const dv = parseMoney(dr), cv = parseMoney(cr); net = isNaN(dv) || isNaN(cv) ? NaN : (type === "ar" ? cv - dv : dv - cv); }
    else net = parseMoney(amt);
    l.badAmt = isNaN(net);
    if (type === "je"){ l.d = net > 0 ? net : 0; l.c = net < 0 ? -net : 0; } else l.amt = l.badAmt ? 0 : net;
    // Accounts are matched by code only; an unknown 5-digit code can be created using the name in the file.
    // Item lines take their account from the item.
    if (l.itemCode){
      const it = itemByCode(l.itemCode) || itemIndex().code.get("sku:" + keyOf(l.itemCode)); l.item = it || null;
      l.acct = it ? acctById(type === "ar" ? (it.sales || invDefaults().sales) : (it.inv || invDefaults().inv)) || null : null;
      lines.push(l); return;
    }
    l.acct = l.code ? books.accounts.find(a => a.code === l.code) || null : null;
    if (!l.acct && l.code){
      l.key = l.code;
      if (!unknown[l.key]){
        const ok = ACCT_CODE.test(l.code);
        unknown[l.key] = {label:[l.code, l.name].filter(Boolean).join(" "), code:l.code, name:l.name || `Account ${l.code}`, cat:guessCat(l.code, l.name), create:ok, bad:!ok, count:0};
      }
      unknown[l.key].count++;
    }
    lines.push(l);
  });
  if (!lines.length){ imp = {type, error:"The file has a header row but no lines under it."}; renderImport(); return; }
  const dates = lines.map(l => l.date).concat(lines.map(l => l.due).filter(Boolean));
  imp = {type, lines, cols:map, source, unknown, order:guessOrder(dates), ambiguous:dates.some(d => SLASH.test(d)), mode:"add"};
  renderImport();
}
const entrySig = e => e.date + "|" + (e.memo || "").trim().toLowerCase() + "|" + e.lines.map(l => `${l.a}:${l.d}:${l.c}`).sort().join(",");
function dimFor(kind, code, name){
  if (!code) return null;
  const list = kind === "loc" ? books.locations : books.departments, other = kind === "loc" ? books.departments : books.locations;
  const ex = list.find(x => x.code === code);
  if (ex) return {id:ex.id};
  if (!dimCodeOk(kind, code)) return {bad:`${kind === "loc" ? "Location" : "Department"} code ${code} isn’t ${kind === "loc" ? 2 : 3} digits`};
  if (other.some(x => x.code === code)) return {bad:`Code ${code} belongs to a ${kind === "loc" ? "department" : "location"}`};
  return {key:code, code, name:(name || "").trim() || `${kind === "loc" ? "Location" : "Department"} ${code}`};
}
function lineDims(l, cur){
  const loc = dimFor("loc", l.locCode, l.loc), dept = dimFor("dept", l.deptCode, l.dept);
  if (!loc) cur.probs.push(`Row ${l.row} has no location code`); else if (loc.bad) cur.probs.push(`Row ${l.row}: ${loc.bad}`);
  if (!dept) cur.probs.push(`Row ${l.row} has no department code`); else if (dept.bad) cur.probs.push(`Row ${l.row}: ${dept.bad}`);
  return {loc, dept};
}
// Description and the account, location and department names are required on every row with an amount.
function rowRequired(l, cur){
  const miss = [["description", l.memo], ["account name", l.itemCode ? "item" : l.name], ["location name", l.loc], ["department name", l.dept]].filter(x => !x[1]).map(x => x[0]);
  if (miss.length) cur.probs.push(`Row ${l.row} has no ${miss.length > 1 ? miss.slice(0, -1).join(", ") + " or " + miss[miss.length - 1] : miss[0]}`);
}
function lineProblems(l, cur){
  if (l.acct && l.acct.header){ cur.probs.push(`${acctLabel(l.acct)} is a header account; post to one of its sub-accounts`); return false; }
  if (l.acct) return true;
  if (!l.key){ cur.probs.push(`Row ${l.row} has no account code`); return false; }
  const u = imp.unknown[l.key];
  if (u.bad){ cur.probs.push(`Account code ${l.code} isn’t 5 digits`); return false; }
  if (!u.create) cur.probs.push(`Account ${u.label} isn’t being created`);
  return true;
}
// Customers and vendors are never added by an import: a name that isn't in the books is a problem on that row.
function partyFor(kind, name){
  const ex = books.parties.find(p => p.kind === kind && keyOf(p.name) === keyOf(name));
  return ex ? {pid:ex.id, ...(ex.inactive ? {inactive:ex.name} : {})} : null;
}
function buildJournal(){
  const groups = [], byRef = new Map(), hasRef = imp.cols.ref !== undefined; let cur = null;
  for (const l of imp.lines){
    let start;
    if (hasRef) start = l.ref ? (!cur || keyOf(l.ref) !== keyOf(cur.ref)) : !cur;
    else start = !cur || ((l.date || l.memo) && (l.date !== cur.rawDate || l.memo !== cur.memo || (cur.lines.length >= 2 && cur.sum === 0)));
    if (start){
      const k = keyOf(l.ref);
      if (hasRef && k && byRef.has(k)) cur = byRef.get(k);
      else { cur = {ref:l.ref, rawDate:l.date, memo:l.memo, lines:[], sum:0, probs:[]}; groups.push(cur); if (hasRef && k) byRef.set(k, cur); }
    }
    (cur.rows || (cur.rows = [])).push(l.row);
    if (!cur.rawDate && l.date) cur.rawDate = l.date;
    if (!cur.memo && l.memo) cur.memo = l.memo;
    if (l.badAmt){ cur.probs.push(`Amount on row ${l.row} isn’t a number`); continue; }
    if (!l.d && !l.c) continue;
    rowRequired(l, cur);
    if (!lineProblems(l, cur)) continue;
    const dims = lineDims(l, cur), icl = l.icLoc ? (books.locations.find(x => x.code === l.icLoc) || null) : null;
    if (l.acct && l.acct.ic){
      if (!l.icLoc) cur.probs.push(`Row ${l.row} is an intercompany line and needs an IC location code`);
      else if (!icl) cur.probs.push(`Row ${l.row}: IC location code ${l.icLoc} isn’t a location`);
    }
    cur.lines.push({acct:l.acct, key:l.key, d:l.d, c:l.c, party:l.party, inv:l.inv, icl: icl ? icl.id : "", ...dims}); cur.sum += l.d - l.c;
  }
  const replace = imp.mode === "replace";
  const bySig = replace ? new Map() : new Map(books.entries.map(e => [entrySig(e), e]));
  const byNo = replace ? new Map() : new Map(books.entries.map(e => [keyOf(e.no), e]));
  for (const g of groups){
    g.no = (g.ref || "").trim();
    g.date = parseDateStr(g.rawDate, imp.order);
    if (!g.date) g.probs.unshift(g.rawDate ? `Date “${g.rawDate}” isn’t recognized` : "No date");
    if (g.lines.length < 2) g.probs.push("Needs at least two lines with amounts");
    else if (g.sum) g.probs.push(`Out of balance by ${NF.format(Math.abs(g.sum)/100)}`);
    if (!g.probs.length){
      const tok = x => x && (x.id || (x.key ? "new:" + x.key : "")), locs = new Map(), depts = new Map();
      for (const l of g.lines){ const t = tok(l.loc); if (t && !locs.has(t)){ locs.set(t, l.loc); depts.set(t, l.dept); } }
      const pairs = icPairs(g.lines.map(l => ({loc:tok(l.loc), dept:tok(l.loc), d:l.d, c:l.c})));
      if (pairs.length){
        const rec = icAcct("rec"), pay = icAcct("pay");
        if (!rec || !pay) g.probs.push("Locations don’t balance on their own, and there are no intercompany accounts to record the transfer");
        else for (const x of icLines(pairs, rec.id, pay.id)){
          g.lines.push({acct:acctById(x.a), d:x.d, c:x.c, loc:locs.get(x.loc), dept:depts.get(x.loc), icTok:x.icl, auto:true});
          g.icAdded = true;
        }
      }
    }
    g.total = g.lines.reduce((x, l) => x + l.d, 0);
    const sig = !g.probs.length && g.lines.every(l => l.acct) ? entrySig({date:g.date, memo:g.memo, lines:g.lines.map(l => ({a:l.acct.id, d:l.d, c:l.c}))}) : null;
    if (g.no){
      const ex = byNo.get(keyOf(g.no));
      if (ex){ if (sig && entrySig(ex) === sig) g.status = "dup"; else g.probs.push(`Entry number ${g.no} is already used in your books`); }
    } else if (sig && bySig.has(sig)) g.status = "dup";
    if (isLocked(g.date)) g.probs.push(`It’s dated in a closed period: the books are closed through ${fmtDate(lockDate())}`);
    if (g.probs.length) g.status = "bad"; else if (!g.status) g.status = "ok";
  }
  const newParties = {}, usedUnknown = new Set(), missingNames = new Set(); let unassigned = 0;
  for (const g of groups) if (g.status === "ok"){
    for (const l of g.lines){
      const sub = l.acct && l.acct.sub;
      if (!l.party) continue;
      if (!sub){ if (!books.parties.some(p => keyOf(p.name) === keyOf(l.party))) g.probs.push(`There’s no customer or vendor named ${l.party}. Add them on the Receivables or Payables page first, or clear the name`); continue; }
      const f = partyFor(SUBS[sub].kind, l.party);
      if (f && f.inactive) g.probs.push(`${f.inactive} is inactive. Make them active on the ${sub === "ar" ? "Receivables" : "Payables"} page first`);
      else if (f) l.pid = f.pid; else g.probs.push(partyMissing(SUBS[sub].kind, l.party).replace(/\.$/, ""));
    }
    if (g.probs.length){ g.status = "bad"; continue; }
    for (const l of g.lines){
      if (l.key) usedUnknown.add(l.key);
      const sub = l.acct && l.acct.sub;
      if (!sub){
        if (l.party){ const ex = books.parties.find(p => keyOf(p.name) === keyOf(l.party)); if (ex) l.pid = ex.id; else missingNames.add(l.party); }
        continue;
      }
      if (!l.party){ unassigned++; continue; }
    }
  }
  return {groups, newParties, unassigned, usedUnknown, missingNames, ...newDims(groups)};
}
function buildInvoices(){
  const kind = imp.type, S = SUBS[kind], w = S.party.toLowerCase(), D = kind === "ar" ? "Invoice" : "Bill";
  const ctrl = sortedAccounts().find(a => a.sub === kind);
  const groups = [], byNo = new Map(); let cur = null;
  for (const l of imp.lines){
    // Bills are told apart by vendor and number, since two vendors can use the same number.
    const k = !keyOf(l.inv) ? "" : kind === "ap" ? keyOf(l.party || (cur && keyOf(cur.no) === keyOf(l.inv) ? cur.party : "")) + "|" + keyOf(l.inv) : keyOf(l.inv);
    if (k){ cur = byNo.get(k); if (!cur){ cur = {no:l.inv.trim(), party:"", rawDate:"", rawDue:"", memo:"", terms:"", lines:[], probs:[]}; groups.push(cur); byNo.set(k, cur); } }
    else if (!cur){ cur = {no:"", party:"", rawDate:"", rawDue:"", memo:"", terms:"", lines:[], probs:[]}; groups.push(cur); }
    (cur.rows || (cur.rows = [])).push(l.row);
    if (l.party){ if (!cur.party) cur.party = l.party; else if (keyOf(l.party) !== keyOf(cur.party) && !cur.mixed){ cur.mixed = true; cur.probs.push(`Rows name more than one ${w}`); } }
    if (!cur.rawDate && l.date) cur.rawDate = l.date;
    if (!cur.rawDue && l.due) cur.rawDue = l.due;
    if (!cur.memo && l.memo) cur.memo = l.memo;
    if (!cur.terms && l.terms) cur.terms = l.terms;
    const tn = parseInt(cur.terms, 10); cur.termsN = cur.terms && isFinite(tn) && tn >= 0 && tn <= 365 ? tn : NaN;
    if (l.badAmt){ cur.probs.push(`Amount on row ${l.row} isn’t a number`); continue; }
    if (!l.amt) continue;
    rowRequired(l, cur);
    if (l.itemCode){
      const q = parseQty(l.iqty);
      if (!l.item){ cur.probs.push(`Row ${l.row}: item ${l.itemCode} isn’t in your items`); continue; }
      if (!l.acct){ cur.probs.push(`Row ${l.row}: item ${l.itemCode} has no ${kind === "ar" ? "sales" : "inventory"} account`); continue; }
      if (!(q > 0)){ cur.probs.push(`Row ${l.row}: an item line needs a quantity more than zero`); continue; }
      if (qtyProb(l.item, q)){ cur.probs.push(`Row ${l.row}: ${qtyProb(l.item, q)}`); continue; }
      if (l.amt <= 0){ cur.probs.push(`Row ${l.row}: item lines need a positive amount; returns go on a credit note or vendor return`); continue; }
      cur.lines.push({acct:l.acct, amt:l.amt, m:l.memo, item:l.item.id, iq:q, ...lineDims(l, cur)}); continue;
    }
    if (!lineProblems(l, cur)) continue;
    cur.lines.push({acct:l.acct, key:l.key, amt:l.amt, m:l.memo, ...lineDims(l, cur)});
  }
  const docKey = (no, partyName) => kind === "ap" ? keyOf(partyName) + "|" + keyOf(no) : keyOf(no);
  const existing = new Map(books.entries.filter(e => e.inv && e.inv.kind === kind).map(e => [docKey(e.inv.no, (partyById(docParty(e)) || {}).name), e]));
  const newParties = {}, usedUnknown = new Set();
  for (const g of groups){
    if (!g.no) g.probs.unshift(`No ${S.doc} number`);
    if (!ctrl) g.probs.push(`No account is set up for ${S.word}`);
    g.date = parseDateStr(g.rawDate, imp.order);
    if (!g.date) g.probs.push(g.rawDate ? `Date “${g.rawDate}” isn’t recognized` : "No date");
    g.due = g.rawDue ? parseDateStr(g.rawDue, imp.order) : "";
    if (g.due === null) g.probs.push(`Due date “${g.rawDue}” isn’t recognized`);
    if (!g.party) g.probs.push(`No ${w}`);
    if (g.lines.length && g.lines.every(l => l.amt < 0)) g.lines.forEach(l => { l.amt = -l.amt; });
    g.total = g.lines.reduce((x, l) => x + l.amt, 0);
    if (!g.lines.length) g.probs.push("No lines with amounts");
    else if (g.total <= 0) g.probs.push(`The ${S.doc} total must be more than zero`);
    const ex = g.no && existing.get(docKey(g.no, g.party));
    if (ex){
      const exAmt = ex.lines.filter(l => subOf(l.a) === kind).reduce((x,l) => x + S.sign*(l.d - l.c), 0);
      const exParty = partyById((ex.lines.find(l => l.p) || {}).p);
      if (ex.date === g.date && exAmt === g.total && exParty && keyOf(exParty.name) === keyOf(g.party)) g.status = "dup";
      else g.probs.push(kind === "ap" ? `Bill number ${g.no} is already used for ${g.party} in your books` : `${D} number ${g.no} is already used in your books`);
    }
    if (isLocked(g.date)) g.probs.push(`It’s dated in a closed period: the books are closed through ${fmtDate(lockDate())}`);
    const f = g.party ? partyFor(S.kind, g.party) : null;
    if (g.party && !f && g.status !== "dup") g.probs.push(partyMissing(S.kind, g.party).replace(/\.$/, ""));
    if (f && f.inactive && g.status !== "dup") g.probs.push(`${f.inactive} is inactive. Make them active on the ${kind === "ar" ? "Receivables" : "Payables"} page first`);
    if (g.probs.length) g.status = "bad"; else if (!g.status) g.status = "ok";
    if (g.status === "ok"){
      for (const l of g.lines) if (l.key) usedUnknown.add(l.key);
      g.pid = f.pid;
    }
  }
  return {groups, newParties, unassigned:0, usedUnknown, ctrl, missingNames:new Set(), ...newDims(groups)};
}
function newDims(groups){
  const newLocs = {}, newDepts = {}, locKeys = new Set();
  for (const g of groups) if (g.status === "ok") for (const l of g.lines) if (l.loc && l.loc.key) locKeys.add(l.loc.key);
  for (const g of groups) if (g.status === "ok" && g.lines.some(l => l.dept && l.dept.key && locKeys.has(l.dept.key))){ g.probs.push("The same new code is used for a location and a department"); g.status = "bad"; }
  for (const g of groups) if (g.status === "ok") for (const l of g.lines){
    if (l.loc && l.loc.key) newLocs[l.loc.key] = l.loc;
    if (l.dept && l.dept.key) newDepts[l.dept.key] = l.dept;
  }
  return {newLocs, newDepts};
}
const buildImport = () => imp.type === "je" ? buildJournal() : buildInvoices();
function openImport(type){
  imp = {type: type || "je"}; renderImport();
  const d = $("#import"); if (!d.open){ if (d.showModal) d.showModal(); else d.setAttribute("open",""); }
}
// Template columns. A leading "*" marks a required column.
function templateCols(type){
  const dims = [["*Location code","Required. The location’s 2-digit code, such as 01. An unknown code adds a new location."],["*Location name","Required. The location’s name; it also names a new location."],
    ["*Department code","Required. The department’s 3-digit code, such as 201. An unknown code adds a new department."],["*Department name","Required. The department’s name; it also names a new department."]];
  const acct = [["*Account code","Required. The account’s 5-digit code, such as 61100. An unknown code can be added as a new account."],["*Account name","Required. The account’s name; it also names a new account."]];
  const y = YEAR;
  if (type === "je") return [
    ["Entry no.","Optional. The entry’s unique number, such as JE-104. Rows with the same number become one entry. It must not already be in your books; leave it out to number entries automatically."],
    ["*Date",`Required. ${y}-01-31, 01/31/${y} or 31 Jan ${y}`], ["*Description","Required on every row. The first row’s description also describes the entry."], ...acct, ["Name","Optional. A customer or vendor; required on receivables and payables lines."], ...dims,
    ["*Debit","Enter the line’s amount in Debit or in Credit."], ["*Credit","Enter the line’s amount in Debit or in Credit."], ["Invoice","Optional. On a payment line, the invoice or bill number it settles."],
    ["IC location code","Optional. On an intercompany receivable or payable line, the other location’s code. When an entry moves amounts between locations without these lines, they’re added for you."]];
  const ar = type === "ar", D = ar ? "invoice" : "bill";
  return [
    [ar ? "*Invoice no." : "*Bill no.", `Required. Unique per ${D}; rows with the same number become one ${D} with several lines.`],
    [ar ? "*Customer" : "*Vendor","Required. Must match a customer or vendor already in the books; add new ones on the Receivables or Payables page first."],
    ["*Date",`Required. ${y}-01-31, 01/31/${y} or 31 Jan ${y}`],
    ["Due date",`Optional. If left out, the due date comes from Terms, then the ${ar ? "customer" : "vendor"}’s saved terms; with neither, it’s the ${D} date.`],
    ["Terms","Optional. Net days, such as 30."], ["*Description",`Required on every row. Each line’s description; the first also describes the ${D}.`],
    ...acct, ...dims, ["*Amount",`Required. Each line’s amount. The ${ar ? "receivables" : "payables"} side is posted for you.`],
    ["SKU",`Optional. An item’s SKU or barcode. The line then ${ar ? "credits the item’s sales account and takes the stock out at FIFO cost, posting cost of sales" : "adds the stock to the item’s inventory account"}; Account code and name can be left blank.`],
    ["Quantity","Required with SKU. Amount is the line total, so the unit price is Amount divided by Quantity."]];
}
const columnsHelp = type => (PI_TYPES[type] ? piCols(type) : templateCols(type)).map(([c, d]) => `<tr><td>${esc(c)}</td><td>${esc(d)}</td></tr>`).join("");
function renderImport(){
  const dlg = $("#import"), prev = dlg.querySelector(".dlg-body"), keep = prev && prev.dataset.step === "2" ? prev.scrollTop : 0;
  const type = imp.type || "je";
  if (imp.prows){ piRender(); return; }
  const head = t => `<div class="dlg-head"><h2>${t}</h2><button class="btn" data-act="imp-close">Close</button></div>`;
  if (!imp.lines){
    dlg.innerHTML = head("Import") + `<div class="dlg-body" data-step="1">
      <div class="opts" role="radiogroup" aria-label="What are you importing?" style="margin-top:4px">
        ${Object.entries(IMP_TYPES).map(([k,v]) => `<label><input type="radio" name="imp-type" data-imp="type" value="${k}" ${k===type?"checked":""}> ${v}</label>`).join("")}
      </div>
      <p class="hint">${PI_TYPES[type] ? `Upload a CSV or Excel file with one row per ${PI_TYPES[type].one}. Every ${PI_TYPES[type].one} needs the same details as the New ${PI_TYPES[type].one} form, and one row with a problem stops the whole file. Names already in your books are skipped.` : type === "je"
        ? "Upload a CSV or Excel file with one row per journal line. Rows that share an entry number become one entry."
        : `Upload a CSV or Excel file with one row per ${type === "ar" ? "invoice" : "bill"} line. Each ${type === "ar" ? "invoice" : "bill"} is posted as a journal entry with its own entry number, ${type === "ar" ? "debiting receivables and crediting the income accounts" : "debiting the expense accounts and crediting payables"}.`}</p>
      ${imp.error ? `<p class="msg bad">${esc(imp.error)}</p>` : ""}
      <div class="imp-drop" id="imp-drop"><strong>Choose a file or drop it here</strong><br><span class="hint">CSV, TSV or Excel (.xlsx, first sheet)</span><br>
        <input type="file" data-imp-file accept=".csv,.tsv,.txt,.xlsx,.xls" aria-label="Choose a file to import">
        ${imp.loading ? `<p class="hint">Reading the workbook…</p>` : ""}</div>
      <h3>Or paste rows from a spreadsheet</h3>
      <textarea id="imp-text" placeholder="Include the header row"></textarea>
      <div class="dlg-actions"><button class="btn" data-act="imp-paste">Read pasted rows</button></div>
      <h3>Columns</h3><p class="hint" style="margin:2px 0 6px">Columns starting with * are required, and required columns need a value on every row.${PI_TYPES[type] ? "" : " Codes decide which account, location and department a line posts to."}</p>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Column</th><th>What it accepts</th></tr></thead><tbody>${columnsHelp(type)}</tbody></table></div>
      ${downloads ? `<div class="dlg-actions" style="margin-top:12px"><button class="btn" data-act="imp-template">Download a template</button></div>` : ""}
    </div>`;
    return;
  }
  const r = buildImport(), G = r.groups, isJ = type === "je";
  const ok = G.filter(g => g.status === "ok"), dup = G.filter(g => g.status === "dup"), bad = G.filter(g => g.status === "bad");
  const dates = ok.map(g => g.date).sort();
  const unk = Object.entries(imp.unknown).filter(([k]) => imp.lines.some(l => l.key === k)), np = Object.values(r.newParties);
  const shown = [...bad, ...ok, ...dup], LIMIT = 200;
  const noun = n => isJ ? (n === 1 ? "entry" : "entries") : type === "ar" ? (n === 1 ? "invoice" : "invoices") : (n === 1 ? "bill" : "bills");
  const pill = g => g.status === "ok" ? `<span class="pill">Ready</span>` : g.status === "dup" ? `<span class="pill dup">Already imported</span>` : `<span class="pill bad">Problem</span>`;
  const probs = g => g.probs.length ? `<div class="prob">${esc(g.probs.join(". "))}</div>` : "";
  const rows = shown.slice(0, LIMIT).map(g => isJ
    ? `<tr><td>${pill(g)}</td><td>${esc(g.no || "Auto")}</td><td>${g.date ? fmtDate(g.date,true) : esc(g.rawDate || "–")}</td><td>${esc(g.memo || "No description")}${probs(g)}</td><td class="amt">${g.lines.length}</td><td class="amt">${money(g.total)}</td></tr>`
    : `<tr><td>${pill(g)}</td><td>${esc(g.no || "–")}</td><td>${esc(g.party || "–")}${probs(g)}</td><td>${g.date ? fmtDate(g.date,true) : esc(g.rawDate || "–")}</td><td>${g.due ? fmtDate(g.due,true) : "Terms"}</td><td class="amt">${g.lines.length}</td><td class="amt">${money(g.total)}</td></tr>`).join("");
  const names = list => list.map(p => p.name).join(", ");
  const npC = np.filter(p => p.kind === "customer"), npV = np.filter(p => p.kind === "vendor");
  dlg.innerHTML = head(`Review ${IMP_TYPES[type].toLowerCase()}`) + `<div class="dlg-body" data-step="2">
    <p class="imp-summary">${esc(imp.source)}: ${G.length} ${noun(G.length)} from ${imp.lines.length} rows</p>
    ${bad.length ? `<div class="imp-reject" role="alert"><strong>This file can’t be imported.</strong> ${bad.length} ${bad.length === 1 ? noun(1) + " has a problem" : noun(2) + " have problems"}, and nothing is imported until every one is fixed. Correct the file, then choose it again with “Choose a different file”.
      <ul>${bad.slice(0, 5).map(g => `<li>${esc([isJ ? (g.no ? `Entry ${g.no}` : g.memo || "An entry") : `${type === "ar" ? "Invoice" : "Bill"} ${g.no || "with no number"}`, g.probs.join(". ")].join(": "))}.</li>`).join("")}</ul>${bad.length > 5 ? `<p style="margin:0">And ${bad.length - 5} more, listed first below.</p>` : ""}${downloads ? `<div class="dlg-actions" style="margin-top:8px"><button class="btn" data-act="imp-probs">Download the problems as CSV</button></div>` : ""}</div>` : ""}
    <p class="hint" style="margin:0">${bad.length ? "" : `${ok.length} ready to import${dates.length ? `, dated ${fmtDate(dates[0],true)} to ${fmtDate(dates[dates.length-1],true)}` : ""}. `}
      ${dup.length ? `${dup.length} ${dup.length === 1 ? "is" : "are"} already in your books and will be skipped.` : ""}</p>
    <div class="opts">
      ${imp.ambiguous ? `<label>Dates like 03/04 mean <select data-imp="order"><option value="mdy" ${imp.order==="mdy"?"selected":""}>March 4 (month first)</option><option value="dmy" ${imp.order==="dmy"?"selected":""}>3 April (day first)</option></select></label>` : ""}
      ${isJ ? `<label><input type="radio" name="imp-mode" data-imp="mode" value="add" ${imp.mode==="add"?"checked":""}> Add to existing entries</label>
      <label><input type="radio" name="imp-mode" data-imp="mode" value="replace" ${imp.mode==="replace"?"checked":""}> Replace all ${books.entries.length} existing entries</label>` : ""}
    </div>
    ${unk.length ? `<h3>Accounts not in your chart of accounts</h3>
      <p class="hint" style="margin:2px 0 6px">These will be created with the details below. If you untick one, the ${noun(2)} that use it have a problem and the file can’t be imported.</p>
      <div class="st-wrap"><table class="ledger"><thead><tr><th>Create</th><th>In file</th><th class="amt">Lines</th><th>Code</th><th>Name</th><th>Category</th></tr></thead><tbody>
      ${unk.map(([k,u]) => `<tr><td>${u.bad ? "" : `<input type="checkbox" data-imp="create" data-key="${esc(k)}" ${u.create?"checked":""} aria-label="Create ${esc(u.label)}">`}</td><td>${esc(u.label)}${u.bad ? `<div class="prob">Not a 5-digit code</div>` : ""}</td><td class="amt">${u.count}</td>
        <td>${esc(u.code)}</td>
        <td><input data-imp="name" data-key="${esc(k)}" value="${esc(u.name)}" aria-label="Name for ${esc(u.label)}"></td>
        <td><select data-imp="cat" data-key="${esc(k)}" aria-label="Category for ${esc(u.label)}">${catOptions(u.cat)}</select></td></tr>`).join("")}
      </tbody></table></div>` : ""}
    ${Object.keys(r.newLocs).length ? `<p class="hint">New locations to add: ${esc(Object.values(r.newLocs).map(dimLabel).join(", "))}.</p>` : ""}
    ${Object.keys(r.newDepts).length ? `<p class="hint">New departments to add: ${esc(Object.values(r.newDepts).map(dimLabel).join(", "))}.</p>` : ""}
    ${isJ && G.some(g => g.status === "ok" && g.icAdded) ? `<p class="hint">${G.filter(g => g.status === "ok" && g.icAdded).length} entries move amounts between locations, so intercompany receivable and payable lines will be added to keep each location in balance.</p>` : ""}
    ${r.unassigned ? `<p class="hint">${r.unassigned} receivables or payables ${r.unassigned === 1 ? "line has" : "lines have"} no customer or vendor and will show as not assigned in the subledger.</p>` : ""}
    <h3>${isJ ? "Entries" : type === "ar" ? "Invoices" : "Bills"}</h3>
    <div class="st-wrap"><table class="ledger"><thead><tr>${isJ
      ? `<th>Status</th><th>Entry no.</th><th>Date</th><th>Description</th><th class="amt">Lines</th><th class="amt">Debits</th>`
      : `<th>Status</th><th>${type === "ar" ? "Invoice" : "Bill"} no.</th><th>${type === "ar" ? "Customer" : "Vendor"}</th><th>Date</th><th>Due</th><th class="amt">Lines</th><th class="amt">Total</th>`}</tr></thead><tbody>${rows}</tbody></table></div>
    ${shown.length > LIMIT ? `<p class="hint">Showing the first ${LIMIT} of ${shown.length}.</p>` : ""}
  </div>
  <div class="dlg-foot"><button class="btn" data-act="imp-back">Choose a different file</button>
    <button class="btn primary" data-act="imp-go" ${ok.length && !bad.length ? "" : "disabled"}>${bad.length ? "Fix the file to import" : imp.mode === "replace" && isJ ? `Replace with ${ok.length} ${noun(ok.length)}` : `Import ${ok.length} ${noun(ok.length)}`}</button></div>`;
  const nb = dlg.querySelector(".dlg-body"); if (nb) nb.scrollTop = keep;
}
async function readFile(file){
  const type = (imp && imp.type) || "je";
  try {
    if (/\.xlsx?$/i.test(file.name)){
      imp = {type, loading:true}; renderImport();
      const X = await new Promise((res, rej) => {
        if (window.XLSX) return res(window.XLSX);
        const sc = document.createElement("script");
        sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
        sc.onload = () => res(window.XLSX); sc.onerror = () => rej(new Error("load"));
        document.head.appendChild(sc);
      });
      const wb = X.read(await file.arrayBuffer(), {type:"array", cellDates:true});
      const rows = X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {header:1, raw:false, dateNF:"yyyy-mm-dd", defval:""});
      loadRows(rows.filter(r => r.some(c => String(c).trim())), file.name);
    } else loadRows(parseDelimited(await file.text()), file.name);
  } catch(e){
    imp = {type, error:"Couldn’t read that file. Save it as a CSV and try again."}; renderImport();
  }
}
function doImport(btn){
  if (imp && imp.prows) return piDo();
  const type = imp.type, r = buildImport(), okG = r.groups.filter(g => g.status === "ok");
  // All or nothing: one row with a problem stops the whole file.
  if (!okG.length || r.groups.some(g => g.status === "bad")) return;
  const replaced = type === "je" && imp.mode === "replace";
  if (replaced && !armed(btn)) return;
  const created = {};
  for (const key of r.usedUnknown){
    const u = imp.unknown[key];
    let code = (u.code || "").trim();
    if (!ACCT_CODE.test(code) || books.accounts.some(a => a.code === code)) code = nextCode(u.cat);
    let id = "a" + code.replace(/[^\w-]/g, "");
    if (id === "a" || books.accounts.some(a => a.id === id)) id = "a" + uid();
    const a = {id, code, name:(u.name || "").trim() || `Account ${code}`, cat:u.cat};
    books.accounts.push(a); created[key] = a;
  }
  const pmap = {};
  for (const [k, np] of Object.entries(r.newParties)){ const p = {id:"p" + uid(), name:np.name, kind:np.kind, terms:np.terms ?? null}; books.parties.push(p); pmap[k] = p.id; }
  const dimIds = {loc:{}, dept:{}};
  for (const [k, v] of Object.entries(r.newLocs)){ const x = {id:"l"+uid(), code:v.code, name:v.name}; books.locations.push(x); dimIds.loc[k] = x.id; }
  for (const [k, v] of Object.entries(r.newDepts)){ const x = {id:"d"+uid(), code:v.code, name:v.name}; books.departments.push(x); dimIds.dept[k] = x.id; }
  const dimId = (kind, v) => v.id || dimIds[kind][v.key];
  const base = replaced ? [] : books.entries;
  const taken = new Set(base.map(e => keyOf(e.no)));
  if (type === "je") okG.forEach(g => { if (g.no) taken.add(keyOf(g.no)); });
  let next = nextNo(base.map(e => e.no).concat(type === "je" ? okG.map(g => g.no).filter(Boolean) : []), "JE-00001");
  const assign = () => { while (taken.has(keyOf(next))) next = bumpNo(next); const n = next; taken.add(keyOf(n)); next = bumpNo(next); return n; };
  const acc = l => l.acct || created[l.key];
  let fresh;
  if (type === "je"){
    fresh = okG.map(g => ({id:uid(), no:g.no || assign(), date:g.date, memo:(g.memo || "").trim(), lines:g.lines.map(l => {
      const a = acc(l), out = {a:a.id, d:l.d, c:l.c, loc:dimId("loc", l.loc), dept:dimId("dept", l.dept)};
      if (l.icl) out.icl = l.icl;
      else if (l.icTok) out.icl = l.icTok.startsWith("new:") ? dimIds.loc[l.icTok.slice(4)] : l.icTok;
      const pid = l.pid || pmap[l.pkey]; if (pid) out.p = pid;
      if (a.sub && l.inv) out.inv = l.inv;
      return out;
    })}));
  } else {
    const ctrl = r.ctrl, ar = type === "ar";
    fresh = [...okG].sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0).map(g => {
      const pid = g.pid || pmap[g.pkey], p = partyById(pid);
      const memo = (g.memo || "").trim() || (ar ? `Invoice ${g.no}, ${p.name}` : `Bill ${g.no}, ${p.name}`);
      const ctl = new Map();
      const body = g.lines.flatMap(l => {
        const a = acc(l), v = l.amt, loc = dimId("loc", l.loc), dept = dimId("dept", l.dept), k = loc + "|" + dept;
        if (!ctl.has(k)) ctl.set(k, {a:ctrl.id, d:0, c:0, p:pid, loc, dept});
        const c = ctl.get(k); if (ar) c.d += v; else c.c += v;
        const base = {a:a.id, d:ar ? (v < 0 ? -v : 0) : (v > 0 ? v : 0), c:ar ? (v > 0 ? v : 0) : (v < 0 ? -v : 0), p:pid, loc, dept, ...(l.m && l.m !== memo ? {m:l.m} : {})};
        if (!l.item) return [base];
        const it = itemById(l.item);
        if (!ar) return [{...base, item:l.item, qty:l.iq}];
        const ag = "g" + uid();
        return [{...base, item:l.item, sq:l.iq}, {a:it.cogs || invDefaults().cogs, d:0, c:0, loc, dept, item:l.item, auto:"cogs", ag}, {a:it.inv || invDefaults().inv, d:0, c:0, loc, dept, item:l.item, qty:-l.iq, auto:"out", ag}];
      });
      // one receivables or payables line per location and department, so each location stays in balance
      const cls = [...ctl.values()].map(c => { const n = c.d - c.c; return {...c, d: n > 0 ? n : 0, c: n < 0 ? -n : 0}; }).filter(c => c.d || c.c);
      return {id:uid(), no:assign(), date:g.date, memo, inv:{kind:type, no:g.no, due:g.due || (Number.isFinite(g.termsN) ? addDays(g.date, g.termsN) : dueFor(g.date, p))}, lines: ar ? [...cls, ...body] : [...body, ...cls]};
    });
  }
  if (replaced) books.entries = fresh; else books.entries.push(...fresh);
  sortEntries(books.entries);
  const nAcc = Object.keys(created).length, nPar = Object.keys(pmap).length;
  const what = type === "je" ? (fresh.length === 1 ? "entry" : "entries") : type === "ar" ? (fresh.length === 1 ? "invoice" : "invoices") : (fresh.length === 1 ? "bill" : "bills");
  ui.notice = `Imported ${fresh.length} ${what}${nAcc ? `, added ${nAcc} ${nAcc === 1 ? "account" : "accounts"}` : ""}${nPar ? `, added ${nPar} ${nPar === 1 ? "customer or vendor" : "customers and vendors"}` : ""}.`;
  ui.filter = ""; ui.shown = 60; ui.draft = null;
  const d = $("#import"); d.close ? d.close() : d.removeAttribute("open"); imp = null;
  persist();
  if (type === "je"){ if (ui.view === "journal") render(); else go("journal"); }
  else { const v = type === "ar" ? "receivables" : "payables"; if (ui.view === v) render(); else go(v); }
}
async function downloadTemplate(){
  if (PI_TYPES[imp.type]) return piTemplate(imp.type);
  const y = YEAR, type = imp.type || "je", head = templateCols(type).map(c => c[0]);
  const loc = [...books.locations].sort(byCodeStr)[0], dep = [...books.departments].sort(byCodeStr)[0];
  const a = id => acctById(id) || {code:"", name:""}, L = [loc.code, loc.name], Dp = [dep.code, dep.name];
  const cash = a("a1000"), cap = a("a3000"), arA = a("a1100"), sales = a("a4000"), svc = a("a4100"), invA = a("a1200"), sup = a("a6600");
  const rows = {
    je:[["JE-1001",`${y}-01-02`,"Owner investment",cash.code,cash.name,"",...L,...Dp,"50000.00","",""],
        ["JE-1001",`${y}-01-02`,"Owner investment",cap.code,cap.name,"",...L,...Dp,"","50000.00",""],
        ["JE-1002",`${y}-02-10`,"Payment received",cash.code,cash.name,"Juniper Café",...L,...Dp,"1200.00","",""],
        ["JE-1002",`${y}-02-10`,"Payment received",arA.code,arA.name,"Juniper Café",...L,...Dp,"","1200.00","INV-2001"]],
    ar:[["INV-2001","Juniper Café",`${y}-01-15`,"","30","Espresso blend 20 kg",sales.code,sales.name,...L,...Dp,"1150.00"],
        ["INV-2001","Juniper Café",`${y}-01-15`,"","30","Delivery",svc.code,svc.name,...L,...Dp,"50.00"],
        ["INV-2002","Harbor Street Bakery",`${y}-01-18`,`${y}-02-17`,"","House roast 12 kg",sales.code,sales.name,...L,...Dp,"360.00"]],
    ap:[["RG-5001","Ridgeway Green Coffee Imports",`${y}-01-10`,"","30","Green coffee",invA.code,invA.name,...L,...Dp,"4200.00"],
        ["PP-9001","Pacific Packaging Co.",`${y}-01-12`,`${y}-02-11`,"","Bags and labels",invA.code,invA.name,...L,...Dp,"640.00"],
        ["PP-9001","Pacific Packaging Co.",`${y}-01-12`,"","","Shipping",sup.code,sup.name,...L,...Dp,"35.00"]],
  }[type];
  const name = {je:"journal-import-template.csv", ar:"ar-invoice-import-template.csv", ap:"ap-bill-import-template.csv"}[type];
  saveFile(name, csvBlob([head, ...rows.map(r => r.concat(Array(Math.max(0, head.length - r.length)).fill("")))]));
}

// The problems that stop an import, one per line, to fix the file against: the file's row numbers, the entry, document or name, and the problem.
const rowSpan = rows => { const r = [...new Set(rows || [])].sort((a, b) => a - b), out = []; for (let i = 0; i < r.length; i++){ let j = i; while (j + 1 < r.length && r[j + 1] === r[j] + 1) j++; out.push(j > i ? `${r[i]}-${r[j]}` : String(r[i])); i = j; } return out.join(", "); };
function impProbsCsv(){
  if (!imp) return;
  const type = imp.type, base = String(imp.source || "import").replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "-");
  let head, rows;
  if (imp.prows){ head = ["Row", PI_TYPES[type].one === "customer" ? "Customer" : "Vendor", "Problem"]; rows = piBuild().filter(x => x.status === "bad").flatMap(x => x.probs.map(p => [x.row, x.name, p])); }
  else {
    const lbl = type === "je" ? "Entry" : type === "ar" ? "Invoice" : "Bill";
    head = ["Rows", lbl, "Problem"];
    rows = buildImport().groups.filter(g => g.status === "bad").flatMap(g => g.probs.map(p => [rowSpan(g.rows), g.no || g.ref || g.memo || "", p]));
  }
  saveFile(`${base}-problems.csv`, csvBlob([head, ...rows]));
}
