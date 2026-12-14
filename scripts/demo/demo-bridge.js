/* Demo build only (run.mjs copies this into demo/.site and adds it to index.html; never deployed).
   When the app runs as a phone inside the stage page (scripts/demo/stage.html), a click in the phone moves the keyboard
   into the app, and the stage stops hearing its keys. This forwards a few presenter keys to the stage:
     PageDown / PageUp (what presentation clickers send)  -> next / previous beat
     Ctrl+Shift+Right / Ctrl+Shift+Left                   -> next / previous beat  (plain Ctrl+arrows belong to macOS Spaces)
     Ctrl+Shift+1..4                                      -> jump to scene 1..4
     Ctrl+Shift+Z                                         -> zoom this phone (again: back)
   Nothing else is touched: letters, digits, arrows, Enter, Escape and Tab reach the app exactly as before.
   It also tells the stage once a second which page it is on, whether the app has drawn, which party it opened last
   (the Day-1 phone's new party code) and the colour at the top of the screen (for the phone's status bar).
   Not framed (a normal tab or window): it does nothing at all. */
(function () {
  "use strict";
  var framed = false;
  try { framed = window.parent && window.parent !== window; } catch (e) { framed = true; }
  if (!framed) return;
  var SOURCE = "receipts-demo-bridge";
  var target = "*";
  try { if (location.ancestorOrigins && location.ancestorOrigins.length) target = location.ancestorOrigins[0]; } catch (e) {}
  function post(msg) {
    msg.source = SOURCE;
    try { window.parent.postMessage(msg, target); } catch (e) {}
  }

  function commandFor(e) {
    if (e.isComposing || e.metaKey || e.altKey) return null;
    if (!e.ctrlKey && !e.shiftKey) {
      if (e.key === "PageDown") return "next";
      if (e.key === "PageUp") return "prev";
      return null;
    }
    if (e.ctrlKey && e.shiftKey) {
      if (e.key === "ArrowRight") return "next";
      if (e.key === "ArrowLeft") return "prev";
      if (/^Digit[1-4]$/.test(e.code || "")) return "scene:" + e.code.slice(5);
      if (e.code === "KeyZ") return "zoom";
    }
    return null;
  }
  window.addEventListener("keydown", function (e) {
    var cmd = commandFor(e);
    if (!cmd) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) post({ type: "command", command: cmd });
  }, true);

  window.addEventListener("pointerdown", function () { post({ type: "focus" }); }, true);

  /* the first opaque background at the top centre of the screen: what the status bar above the phone should match */
  function topColor() {
    try {
      var el = document.elementFromPoint(Math.round((window.innerWidth || 390) / 2), 1);
      for (; el && el.nodeType === 1; el = el.parentElement) {
        var c = getComputedStyle(el).backgroundColor || "";
        var m = /rgba?\(([^)]+)\)/.exec(c);
        if (!m) continue;
        var parts = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
        if (parts.length < 4 || parts[3] >= 0.9) return "rgb(" + parts[0] + "," + parts[1] + "," + parts[2] + ")";
      }
      return getComputedStyle(document.body).backgroundColor || "";
    } catch (e) { return ""; }
  }
  var lastSent = "", soon = 0;
  function status(always) {
    var party = "";
    try { party = localStorage.getItem("rcpt:lastParty") || ""; } catch (e) {}
    var msg = {
      type: "status",
      path: location.pathname,
      ready: !!document.querySelector(".app-shell, .tut, #app button, #app input"), // drawn something you can use
      shell: !!document.querySelector(".app-shell"), // inside a party (a signed-in member's phone is ready only then)
      party: party,
      theme: document.documentElement.getAttribute("data-theme") || "",
      top: topColor(),
      born: Math.round((performance && performance.timeOrigin) || 0), // when this page started loading (ms since 1970)
    };
    var key = [msg.ready, msg.shell, msg.party, msg.theme, msg.top].join("|");
    if (!always && key === lastSent) return;
    lastSent = key;
    post(msg);
  }
  status(true);
  setInterval(function () { status(true); }, 1000);
  document.addEventListener("DOMContentLoaded", function () { status(false); });
  // say so as soon as the screen changes (at most every 150 ms), so the stage can lift a phone's cover right away
  try {
    new MutationObserver(function () {
      if (soon) return;
      soon = setTimeout(function () { soon = 0; status(false); }, 150);
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
})();
