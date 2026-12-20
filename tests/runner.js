"use strict";
/* Opens the app in a frame, then puts tests.js into it so the tests run in the app's own scope (they can use books,
   ui and every function directly). The tests start from empty books and load the sample company, so this page erases
   everything the app has saved on this address. It refuses to run anywhere but a local address, and on one where
   books are saved that the tests didn't make. run.ps1 serves the app on an address of its own and uses a fresh browser
   profile, so it never touches real books. */
(function(){
  const st = document.getElementById("state"), out = document.getElementById("results"), MARK = "ledger-test-origin";
  const stop = why => { st.textContent = why; out.textContent = "RESULT: NOT RUN"; };
  if (!["127.0.0.1", "localhost"].includes(location.hostname)) return stop("The tests run only on a local test server. Run tests/run.ps1.");
  const saved = Object.keys(localStorage).some(k => k.startsWith("ledger") && k !== MARK);
  if (saved && !localStorage.getItem(MARK)) return stop("Books are saved on this address in this browser, and the tests would erase them. Run tests/run.ps1, which uses an address and browser profile of its own.");
  localStorage.clear(); localStorage.setItem(MARK, "1");
  window.reportTests = (lines, failed, total) => {
    out.textContent = `${lines.join("\n")}\n\n${total - failed} of ${total} passed\nRESULT: ${failed ? "FAIL" : "PASS"}`;
    st.textContent = failed ? `${failed} of ${total} failed` : `All ${total} passed`;
    document.title = (failed ? "FAIL" : "PASS") + " · Ledger tests";
  };
  const f = document.getElementById("app");
  f.addEventListener("load", () => {
    const s = f.contentDocument.createElement("script");
    // ?suite=crawl runs crawl.js instead: every page and tab, clicking every button that isn't destructive.
    s.src = (new URLSearchParams(location.search).get("suite") === "crawl" ? "tests/crawl.js?" : "tests/tests.js?") + Date.now();
    f.contentDocument.body.appendChild(s);
  }, {once:true});
  f.src = "../index.html";
})();
