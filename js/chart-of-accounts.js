"use strict";
/* ---------- Chart of accounts ---------- */
const CATS = {
  "asset-cash": {t:"asset", cf:"cash", bs:"ca",  label:"Cash and bank"},
  "asset-op":   {t:"asset", cf:"op",   bs:"ca",  label:"Current asset"},
  "asset-inv":  {t:"asset", cf:"inv",  bs:"nca", label:"Long-term asset"},
  "asset-dep":  {t:"asset", cf:"op",   bs:"nca", label:"Accumulated depreciation"},
  "liab-op":    {t:"liability", cf:"op",  bs:"cl",  label:"Current liability"},
  "liab-fin":   {t:"liability", cf:"fin", bs:"ncl", label:"Long-term debt"},
  "equity":     {t:"equity", cf:"fin", bs:"eq", label:"Owner’s equity"},
  "income-rev": {t:"income", pl:"rev",  label:"Revenue"},
  "income-oth": {t:"income", pl:"oinc", label:"Other income"},
  "exp-cogs":   {t:"expense", pl:"cogs", label:"Cost of sales"},
  "exp-op":     {t:"expense", pl:"opex", label:"Operating expense"},
  "exp-oth":    {t:"expense", pl:"oexp", label:"Other expense"},
};
const SUBS = {
  ar: {kind:"customer", party:"Customer", parties:"Customers", title:"Accounts receivable aging", word:"receivables", sign:1, doc:"invoice", docT:"New invoice", charge:"Invoiced", pay:"Received"},
  ap: {kind:"vendor", party:"Vendor", parties:"Vendors", title:"Accounts payable aging", word:"payables", sign:-1, doc:"bill", docT:"New bill", charge:"Billed", pay:"Paid"},
};
const BUCKETS = ["Current","1–30 days","31–60 days","61–90 days","Over 90 days"];
const TYPES = [["asset","Assets"],["liability","Liabilities"],["equity","Equity"],["income","Income"],["expense","Expenses"]];
const debitNormal = cat => CATS[cat].t === "asset" || CATS[cat].t === "expense";
const secOf = cat => CATS[cat].bs || CATS[cat].pl;
const BUILTIN = Object.keys(CATS);
const baseCat = cat => (CATS[cat] && CATS[cat].base) || cat;
const subOk = cat => ["asset-op","liab-op"].includes(baseCat(cat));
const CAT_DESC = {"asset-cash":"Balance sheet, current assets; counted as cash", "asset-op":"Balance sheet, current assets; operating cash flow", "asset-inv":"Balance sheet, non-current assets; investing cash flow",
  "asset-dep":"Balance sheet, non-current assets; added back in operating cash flow", "liab-op":"Balance sheet, current liabilities; operating cash flow", "liab-fin":"Balance sheet, long-term liabilities; financing cash flow",
  "equity":"Balance sheet, equity; financing cash flow", "income-rev":"Profit and loss, revenue", "income-oth":"Profit and loss, other income", "exp-cogs":"Profit and loss, cost of sales",
  "exp-op":"Profit and loss, operating expenses", "exp-oth":"Profit and loss, other expenses"};
// Custom categories behave like the built-in category they're based on, under their own name.
function applyCats(){
  for (const k of Object.keys(CATS)) if (!BUILTIN.includes(k)) delete CATS[k];
  for (const c of (books && books.categories) || []) if (CATS[c.base] && !CATS[c.base].base) CATS[c.id] = {...CATS[c.base], label:c.name, base:c.base, custom:true};
}
const acctLabel = a => a ? `${a.code} ${a.name}` : "Unknown account";
const dimLabel = x => x ? `${x.code} ${x.name}` : "";
const byCodeStr = (a,b) => String(a.code).localeCompare(String(b.code), undefined, {numeric:true});
const termsOk = p => p && Number.isFinite(p.terms);
const termsText = p => !termsOk(p) || p.terms === 0 ? "Due upon receipt" : `${p.terms} days`;
// Customers and vendors are only added on the Receivables and Payables pages, never from another form or an import.
const partyMissing = (kind, name) => { const w = kind === "vendor" ? "vendor" : "customer", pg = kind === "vendor" ? "Payables, Vendors" : "Receivables, Customers"; name = String(name || "").trim(); return name ? `There’s no ${w} named ${name}. Add them under ${pg} first, then try again.` : `There are no ${w}s yet. Add one under ${pg} first.`; };
const dueFor = (date, p) => termsOk(p) ? addDays(date, p.terms) : date;
const EBITDA_ROLES = {int:"Interest", tax:"Taxes", da:"Depreciation and amortization"};
function guessEbitda(a){
  if (a.header || !CATS[a.cat] || !CATS[a.cat].pl) return "";
  const n = a.name.toLowerCase();
  if (/depreciation|amortization|amortisation/.test(n)) return "da";
  if (/income tax|tax expense|taxes on income/.test(n)) return "tax";
  if (/interest/.test(n)) return "int";
  return "";
}
const ACCT_CODE = /^\d{5}$/, DIM_CODE = /^\d{3}$/, LOC_CODE = /^\d{2}$/;
// Locations have 2-digit codes (01 to 99), departments 3-digit ones.
const dimCodeOk = (kind, c) => (kind === "loc" ? LOC_CODE : DIM_CODE).test(c || "");
const dimCodeMsg = kind => kind === "loc" ? "Location codes are 2 digits, such as 03." : "Department codes are 3 digits, such as 203.";
const DEFAULT_ACCOUNTS = [
  ["h1000","1000","Cash and bank","asset-cash",0,0,1],
  ["a1000","1010","Cash at bank","asset-cash",0,"h1000"],
  ["h1100","1100","Current assets","asset-op",0,0,1],
  ["a1100","1110","Accounts receivable","asset-op","ar","h1100"],
  ["a1200","1120","Inventory","asset-op",0,"h1100"],
  ["a1300","1130","Prepaid expenses","asset-op",0,"h1100"],
  ["a1150","1150","Intercompany receivables","asset-op"],
  ["h1500","1500","Property and equipment","asset-inv",0,0,1],
  ["a1500","1510","Equipment","asset-inv",0,"h1500"],
  ["a1510","1590","Accumulated depreciation","asset-dep",0,"h1500"],
  ["h2000","2000","Current liabilities","liab-op",0,0,1],
  ["a2000","2010","Accounts payable","liab-op","ap","h2000"],
  ["a2100","2020","Accrued liabilities","liab-op",0,"h2000"],
  ["a2050","2050","Intercompany payables","liab-op"],
  ["a2500","2500","Bank loan","liab-fin"],
  ["h3000","3000","Owner’s equity","equity",0,0,1],
  ["a3000","3010","Owner’s capital","equity",0,"h3000"],
  ["a3100","3020","Owner’s drawings","equity",0,"h3000"],
  ["h4000","4000","Sales","income-rev",0,0,1],
  ["a4000","4010","Product sales","income-rev",0,"h4000"],
  ["a4100","4020","Service revenue","income-rev",0,"h4000"],
  ["a4900","4900","Interest income","income-oth"],
  ["a5000","5000","Cost of goods sold","exp-cogs"],
  ["h6000","6000","Occupancy","exp-op",0,0,1],
  ["a6000","6010","Rent","exp-op",0,"h6000"],
  ["a6200","6020","Utilities","exp-op",0,"h6000"],
  ["a6400","6030","Insurance","exp-op",0,"h6000"],
  ["h6100","6100","Payroll","exp-op",0,0,1],
  ["a6100","6110","Salaries and wages","exp-op",0,"h6100"],
  ["a6110","6120","Payroll taxes","exp-op",0,"h6100"],
  ["h6500","6500","General and administrative","exp-op",0,0,1],
  ["a6300","6510","Marketing","exp-op",0,"h6500"],
  ["a6500","6520","Depreciation","exp-op",0,"h6500"],
  ["a6600","6530","Office supplies","exp-op",0,"h6500"],
  ["a7000","7000","Interest expense","exp-oth"],
].map(([id,code,name,cat,sub,parent,header]) => ({id, code:code + "0", name, cat, ...(sub ? {sub} : {}), ...(parent ? {parent} : {}), ...(header ? {header:true} : {})}));

for (const a of DEFAULT_ACCOUNTS){ if (a.id === "a1150") a.ic = "rec"; if (a.id === "a2050") a.ic = "pay"; }
// Pairs up locations that don't balance on their own within one entry. A location with more debits than credits
// received value from another, so it records a payable to that location, which records a matching receivable.
function icPairs(lines){
  const net = new Map(), dept = new Map();
  for (const l of lines){ if (!l.loc) continue; net.set(l.loc, (net.get(l.loc) || 0) + l.d - l.c); if (!dept.has(l.loc) && l.dept) dept.set(l.loc, l.dept); }
  const owe = [], due = [];
  for (const [k, v] of net){ if (v > 0) owe.push({loc:k, v}); else if (v < 0) due.push({loc:k, v:-v}); }
  const out = []; let i = 0, j = 0;
  while (i < owe.length && j < due.length){
    const m = Math.min(owe[i].v, due[j].v);
    out.push({payLoc:owe[i].loc, recLoc:due[j].loc, amt:m, payDept:dept.get(owe[i].loc), recDept:dept.get(due[j].loc)});
    owe[i].v -= m; due[j].v -= m; if (!owe[i].v) i++; if (!due[j].v) j++;
  }
  return out;
}
const icLines = (pairs, recId, payId) => pairs.flatMap(p => [{a:payId, d:0, c:p.amt, loc:p.payLoc, dept:p.payDept, icl:p.recLoc}, {a:recId, d:p.amt, c:0, loc:p.recLoc, dept:p.recDept, icl:p.payLoc}]);
// Addresses for the sample company's customers and vendors; Juniper Café ships to a second address.
const SAMPLE_EMAIL = {c1:"accounts@junipercafe.example", c2:"office@harborstreetbakery.example", c3:"ap@oaklinegrocers.example", c4:"owner@copperkettlediner.example", v1:"billing@ridgewaycoffee.example", v2:"ar@pacificpackaging.example"};
const SAMPLE_ADDR = {
  c1:{bill:{street:"418 Alder Street", city:"Portland", state:"OR", zip:"97205", country:"United States"}, ship:{street:"22 Pier Road", line2:"Kiosk 3", city:"Portland", state:"OR", zip:"97209", country:"United States"}},
  c2:{bill:{street:"75 Harbor Street", city:"Seattle", state:"WA", zip:"98101", country:"United States"}},
  c3:{bill:{street:"1200 Oakline Avenue", line2:"Receiving dock B", city:"Tacoma", state:"WA", zip:"98402", country:"United States"}},
  v1:{bill:{street:"9 Coffee Exchange Way", city:"Oakland", state:"CA", zip:"94607", country:"United States"}},
  c4:{bill:{street:"301 Copper Lane", city:"Spokane", state:"WA", zip:"99201", country:"United States"}},
  v2:{bill:{street:"88 Dock Street", line2:"Unit 4", city:"Everett", state:"WA", zip:"98201", country:"United States"}},
};
function sampleBooks(){
  const E = [], y = YEAR, L1 = "l1", L2 = "l2", OPS = "d1", SAL = "d2", FIN = "d3", HR = "d4", MKT = "d5";
  const parties = [
    ["c1","Juniper Café","customer",30],["c2","Harbor Street Bakery","customer",30],
    ["c3","Oakline Grocers","customer",45],["c4","Copper Kettle Diner","customer",15],
    ["v1","Ridgeway Green Coffee Imports","vendor",30],["v2","Pacific Packaging Co.","vendor",30],
  ].map(([id,name,kind,terms]) => ({id:"p"+id, name, kind, terms, email:SAMPLE_EMAIL[id], ...(SAMPLE_ADDR[id] || {})}));
  const P = id => parties.find(p => p.id === "p"+id);
  // line: [account, debit, credit, party, invoice, location, department]; dims default to the entry's
  const add = (date, memo, lines, dims, inv) => E.push({id:uid(), date, memo, ...(inv ? {inv} : {}),
    lines: lines.map(([code,d,c,p,ap,loc,dept]) => ({a:"a"+code, d:Math.round(d*100), c:Math.round(c*100), loc:loc || dims[0], dept:dept || dims[1], ...(p ? {p:"p"+p} : {}), ...(ap ? {inv:ap} : {})}))});
  let invN = 1001;
  const invoice = (date, c, amt, acct, what) => { const no = `INV-${invN++}`; add(date, `${what}, ${P(c).name}`, [["1100",amt,0,c],[acct,0,amt]], [L1,SAL], {kind:"ar", no, due:addDays(date, P(c).terms)}); return {no, amt}; };
  const bill = (date, v, no, amt, acct, what) => { add(date, `${what}, ${P(v).name}`, [[acct,amt,0,v],["2000",0,amt,v]], [L1,OPS], {kind:"ap", no, due:addDays(date, P(v).terms)}); return {no, amt}; };
  let rcN = 1, pyN = 1;
  const receive = (date, c, it) => { if (it){ add(date, `Payment from ${P(c).name}`, [["1000",it.amt,0,c],["1100",0,it.amt,c,it.no]], [L1,FIN]); E[E.length-1].pay = {kind:"ar", no:`RCPT-${String(rcN++).padStart(5,"0")}`}; } };
  const pay = (date, v, it) => { if (it && it.amt){ add(date, `Payment to ${P(v).name}`, [["2000",it.amt,0,v,it.no],["1000",0,it.amt,v]], [L1,FIN]); E[E.length-1].pay = {kind:"ap", no:`PAY-${String(pyN++).padStart(5,"0")}`}; } };
  add(`${y}-01-02`,"Owner investment",[["1000",50000,0],["3000",0,50000]],[L1,FIN]);
  add(`${y}-01-03`,"Bank loan drawn down",[["1000",30000,0],["2500",0,30000]],[L1,FIN]);
  add(`${y}-01-05`,"Purchased roasting equipment",[["1500",36000,0],["1000",0,36000]],[L1,OPS]);
  add(`${y}-01-06`,"Annual insurance paid in advance",[["1300",2400,0],["1000",0,2400]],[L1,FIN]);
  const inv = {c1:[],c2:[],c3:[],c4:[]}, bills = {v1:[bill(`${y}-01-08`,"v1","RG-4400",12000,"1200","Opening green coffee stock")], v2:[]};
  let prevUtil = 0, loan = 30000;
  for (let m = 1; m <= 12; m++){
    const mm = String(m).padStart(2,"0"), D = d => `${y}-${mm}-${String(d).padStart(2,"0")}`;
    const cashSales = r2(11000 + m*520 + Math.sin(m/1.7)*700), creditSales = r2(3600 + m*260), service = r2(1200 + (m%4)*150);
    const cafe = r2(cashSales*0.4), shop = r2(cashSales - cafe);
    const cogs = r2((cashSales + creditSales) * 0.38), cogsCafe = r2(cafe*0.38), cogsMain = r2(cogs - cogsCafe), purchase = r2(cogs + 250*(m%3));
    const util = r2(540 + (m%3)*85), interest = r2(loan*0.06/12), principal = 600, mkt = 650 + (m%2)*220;
    const s1 = r2(creditSales*0.45), s2 = r2(creditSales*0.30), s3 = r2(creditSales - s1 - s2);
    const green = r2(purchase*0.85), pack = r2(purchase - green);
    add(D(1),"Monthly rent",[["6000",2000,0,0,0,L1],["1000",0,2000,0,0,L1,FIN],["6000",1200,0,0,0,L2],["1000",0,1200,0,0,L2,FIN]],[L1,OPS]);
    add(D(3),"Loan repayment",[["2500",principal,0],["7000",interest,0],["1000",0,r2(principal+interest)]],[L1,FIN]); loan -= principal;
    receive(D(5),"c1",inv.c1[m-1]); receive(D(6),"c2",inv.c2[m-1]); receive(D(7),"c3",inv.c3[m-2]);
    if (m < 9) receive(D(8),"c4",inv.c4[m-1]);
    bills.v1[m] = bill(D(10),"v1",`RG-${4400+m}`,green,"1200","Green coffee");
    bills.v2[m] = bill(D(11),"v2",`PP-${880+m*3}`,pack,"1200","Packaging and bags");
    if (prevUtil) add(D(12),"Utilities bill paid",[["2100",prevUtil,0],["1000",0,prevUtil,0,0,0,FIN]],[L1,OPS]);
    add(D(15),"Cash coffee sales for the month",[["1000",shop,0,0,0,L1,FIN],["4000",0,shop,0,0,L1],["1000",cafe,0,0,0,L2,FIN],["4000",0,cafe,0,0,L2]],[L1,SAL]);
    inv.c1[m] = invoice(D(15),"c1",s1,"4000","Wholesale coffee");
    inv.c2[m] = invoice(D(15),"c2",s2,"4000","Wholesale coffee");
    inv.c3[m] = invoice(D(15),"c3",s3,"4000","Wholesale coffee");
    add(D(15),"Cost of coffee sold",[["5000",cogsMain,0],["1200",0,cogsMain],["5000",cogsCafe,0,0,0,L2],["1200",0,cogsCafe]],[L1,OPS]);
    add(D(18),"Social and print advertising",[["6300",mkt,0],["1000",0,mkt,0,0,0,FIN]],[L1,MKT]);
    inv.c4[m] = invoice(D(20),"c4",service,"4100","Contract roasting");
    pay(D(25),"v1",bills.v1[m-1]);
    if (m >= 2) pay(D(26),"v2",bills.v2[m-2]);
    add(D(28),"Payroll",[["6100",2600,0,0,0,L1,OPS],["6100",1200,0,0,0,L1,SAL],["6100",700,0,0,0,L1,FIN],["6100",500,0,0,0,L1,HR],["6100",1400,0,0,0,L2,OPS],["6110",490,0,0,0,L1,HR],["1000",0,6890]],[L1,FIN]);
    add(D(28),"Utilities for the month, accrued",[["6200",util,0],["2100",0,util]],[L1,OPS]);
    add(D(28),"Depreciation on equipment",[["6500",500,0],["1510",0,500]],[L1,OPS]);
    add(D(28),"Insurance expensed for the month",[["6400",200,0],["1300",0,200]],[L1,FIN]);
    add(D(28),"Bank interest earned",[["1000",18,0],["4900",0,18]],[L1,FIN]);
    if (m%3 === 0) add(D(28),"Owner drawings",[["3100",2500,0],["1000",0,2500]],[L1,FIN]);
    if (m === 6) add(D(22),"Office supplies",[["6600",340,0],["1000",0,340]],[L1,FIN]);
    if (m%3 === 0) E.push({id:uid(), date:D(27), memo:"Intercompany settlement, Fort Worth Café to Dallas Roastery", lines:[
      {a:"a2050", d:600000, c:0, loc:L2, dept:FIN, icl:L1}, {a:"a1000", d:0, c:600000, loc:L2, dept:FIN},
      {a:"a1000", d:600000, c:0, loc:L1, dept:FIN}, {a:"a1150", d:0, c:600000, loc:L1, dept:FIN, icl:L2}]});
    prevUtil = util;
  }
  for (const e of E){ const extra = icLines(icPairs(e.lines), "a1150", "a2050"); if (extra.length) e.lines.push(...extra); }
  const entries = sortEntries(E.filter(e => e.date <= TODAY));
  entries.forEach((e, i) => { e.no = `JE-${String(i+1).padStart(5,"0")}`; });
  const b = {v:10, company:"Northfield Coffee Roasters", calendar:{type:"standard", startMonth:1, naming:"end"},
    accounts:withEbitda(structuredClone(DEFAULT_ACCOUNTS)), parties,
    locations:[{id:L1, code:"01", name:"Dallas Roastery"},{id:L2, code:"02", name:"Fort Worth Café"}],
    departments:[{id:OPS, code:"201", name:"Operations"},{id:SAL, code:"202", name:"Sales"},{id:FIN, code:"203", name:"Finance"},{id:HR, code:"204", name:"HR"},{id:MKT, code:"205", name:"Marketing"}],
    categories:[],
    entries};
  b.budgets = sampleBudget(b, E);
  return b;
}
function migrate(b){
  if (!Array.isArray(b.budgets)) b.budgets = [];
  if (!Array.isArray(b.parties)) b.parties = [];
  addrMigrate(b);
  if (!b.v || b.v < 2){
    if (!b.accounts.some(a => a.sub)){
      const ar = b.accounts.find(a => a.id === "a1100"), ap = b.accounts.find(a => a.id === "a2000");
      if (ar) ar.sub = "ar"; if (ap) ap.sub = "ap";
    }
    b.v = 2;
  }
  if (b.v < 3){
    const taken = new Set(b.entries.filter(e => e.no).map(e => String(e.no).trim().toLowerCase()));
    let n = 0;
    for (const e of b.entries){
      if (e.no) continue;
      let no; do { n++; no = `JE-${String(n).padStart(5,"0")}`; } while (taken.has(no.toLowerCase()));
      e.no = no; taken.add(no.toLowerCase());
    }
    b.v = 3;
  }
  if (b.v < 4){
    if (!b.calendar) b.calendar = {type:"standard", startMonth:1, naming:"end"};
    if (!Array.isArray(b.locations) || !b.locations.length) b.locations = [{id:"l"+uid(), name:"Main location"}];
    if (!Array.isArray(b.departments) || !b.departments.length) b.departments = [{id:"d"+uid(), name:"General"}];
    const L = b.locations[0].id, D = b.departments[0].id;
    for (const e of b.entries) for (const l of e.lines){ if (!l.loc) l.loc = L; if (!l.dept) l.dept = D; }
    b.v = 4;
  }
  if (b.v < 5){
    if (!Array.isArray(b.categories)) b.categories = [];
    const used = new Set(), later = [];
    for (const a of [...b.accounts].sort(byCodeStr)){
      let c = String(a.code || "").trim();
      if (/^\d{1,5}$/.test(c)){
        c = c.length === 4 ? c + "0" : c.padEnd(5, "0");
        while (used.has(c) && +c < 99999) c = String(+c + 1).padStart(5, "0");
        a.code = c; used.add(c);
      } else later.push(a);
    }
    for (const a of later){ let n = 90000; while (used.has(String(n))) n += 10; a.code = String(n); used.add(a.code); }
    assignDimCodes(b);
    b.v = 5;
  }
  if (b.v < 6){
    if (!b.accounts.some(a => a.ebitda)) for (const a of b.accounts){ const r = guessEbitda(a); if (r) a.ebitda = r; }
    b.v = 6;
  }
  if (b.v < 7){
    if (!b.accounts.some(a => a.ic)){
      const add = (id, code, name, cat, ic) => {
        const used = new Set(b.accounts.map(a => a.code)); let c = code; while (used.has(c)) c = String(+c + 10);
        if (b.accounts.some(a => a.id === id)) id = id + uid();
        b.accounts.push({id, code:c, name, cat, ic});
      };
      add("a1150", "11500", "Intercompany receivables", "asset-op", "rec");
      add("a2050", "20500", "Intercompany payables", "liab-op", "pay");
    }
    b.v = 7;
  }
  if (b.v < 8){
    // Items: the item code is now called the SKU (still x.code); the old "Barcode or SKU" field becomes Barcode.
    for (const x of b.items || []){ if ("sku" in x){ if (x.sku && !x.barcode) x.barcode = x.sku; delete x.sku; } }
    // Fixed assets: every asset has a code (FA-0001, …) and a description (asked for the next time the asset is changed).
    for (const a of b.fixedAssets || []) if (!a.code) a.code = faNextCode(b.fixedAssets);
    b.v = 8;
  }
  if (b.v < 9){
    // Location codes went from 3 digits to 2 (101 becomes 01).
    assignDimCodes(b);
    b.v = 9;
  }
  if (b.v < 10){
    // Purchase orders moved from the orders page to their own page under Inventory: favourites and closed pages follow.
    if (Array.isArray(b.favReports)) b.favReports = [...new Set(b.favReports.map(v => v === "orders:po" ? "purchase-orders" : v))];
    for (const d of b.roleDefs || []) if ((d.hide || []).includes("orders") && !d.hide.includes("purchase-orders")) d.hide.push("purchase-orders");
    b.v = 10;
  }
  return b;
}
function withEbitda(list){ for (const a of list){ const r = guessEbitda(a); if (r) a.ebitda = r; } return list; }
function assignDimCodes(b){
  // Locations: 2 digits, a 3-digit code keeping its last two (101 becomes 01) when free, else the next free from 01.
  const lt = new Set(b.locations.map(x => x.code).filter(c => LOC_CODE.test(c || "")));
  for (const x of b.locations) if (!LOC_CODE.test(x.code || "")){
    const t = /^\d(\d\d)$/.exec(x.code || ""), c = t && t[1] !== "00" && !lt.has(t[1]) ? t[1] : null;
    if (c){ x.code = c; lt.add(c); } else x.code = null;
  }
  for (const x of b.locations) if (!x.code){ let n = 1; while (lt.has(String(n).padStart(2, "0")) && n < 99) n++; x.code = String(n).padStart(2, "0"); lt.add(x.code); }
  const taken = new Set(b.departments.map(x => x.code).filter(c => DIM_CODE.test(c || "")));
  let n = 201; for (const x of b.departments) if (!DIM_CODE.test(x.code || "")){ while (taken.has(String(n))) n++; x.code = String(n); taken.add(x.code); }
}
const sortEntries = arr => arr.sort((a,b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
const validBooks = b => b && Array.isArray(b.accounts) && Array.isArray(b.entries) && typeof b.company === "string";

