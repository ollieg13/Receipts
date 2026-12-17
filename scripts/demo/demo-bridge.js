/* Demo build only (run.mjs copies this into demo/.site and adds it to index.html; never deployed).
   When the app runs as a phone inside the stage page (scripts/demo/stage.html), a click in the phone moves the keyboard
   into the app, and the stage stops hearing its keys. This forwards a few presenter keys to the stage:
     PageDown / PageUp (what presentation clickers send)  -> next / previous beat
     Ctrl+Shift+Right / Ctrl+Shift+Left                   -> next / previous beat  (plain Ctrl+arrows belong to macOS Spaces)
     Ctrl+Shift+1..4                                      -> jump to scene 1..4
     Ctrl+Shift+Z                                         -> zoom this phone (again: back)
     Ctrl+Shift+P                                         -> play / pause the autoplay, or carry on when it is stuck
                                                             (the presenter did the step by hand inside this phone)
   Nothing else is touched: letters, digits, arrows, Enter, Escape and Tab reach the app exactly as before.
   It also tells the stage once a second which page it is on, whether the app has drawn, which party it opened last
   (the Day-1 phone's new party code) and the colour at the top of the screen (for the phone's status bar).
   Not framed (a normal tab or window): it does nothing at all.

   COMMANDS (contract [B], for the self-playing show in scripts/demo/stage-player.js): the stage page can drive this phone.
     stage -> phone:  iframe.contentWindow.postMessage({source: "receipts-stage", type: "cmd", id, op, args}, phoneOrigin)
     phone -> stage:  parent.postMessage({source: "receipts-demo-bridge", type: "res", id, ok, value, rect, error}, stage)
   Obeyed only when event.source === window.parent AND event.origin === the stage origin computed below
   (location.ancestorOrigins[0]) AND that origin is this Mac (http://127.0.0.1|localhost|[::1]:<port>); anything else,
   another frame, another origin, a page that framed the app from the internet, is ignored without an answer.
   ok is false only when the op itself failed (unknown op, bad selector); "not there" is ok: true, value: false.
   rect = {x, y, w, h, vw, vh}: the element's box in this page's CSS px (viewport), vw/vh = the page's viewport size.
   Taps are el.click() on the app's own [data-act] buttons (the app listens for clicks); nothing is focused, so the stage
   keeps the keyboard (P, Esc) while it plays.
     ping()                         {path, ready, shell}: the same as the status message
     has(sel, text?)                true when an element matches sel (and its text contains `text`, if given)
     enabled(sel, text?)            true when it is there and not disabled
     probe([{sel, text?, enabled?}])  has() for several at once: [true, false, ...] (one round trip per poll)
     rect(sel, text?, {scroll}?)    its rect (scrolled to the middle first when {scroll: true}), or null
     click(sel, text?)              scrollIntoView (centre, smooth, only when it is not comfortably in view; waits until the
                                    scroll settles), then el.click(); value true/false, rect = its box just before the click;
                                    a disabled element is not clicked (value false, error "disabled")
     type(sel, text, msPerChar)     sets the field a character at a time with input events (the element is looked up
                                    again for every character: the app may draw the form again), then a change event
     select(sel, value | null)      a <select>: that option (null: its first one), then a change event
     typeSecret(sel, name, msPerChar)  the same with a demo secret that never leaves this page: name "password" = the
                                    shared demo password from this origin's own /__start page (run.mjs's sign-in helper)
     text()                         document.body.innerText
     scroll(dy)                     scrolls the app's .main (or the page, when .main doesn't scroll) by dy px, smoothly
     reveal(sel, text?, {closest?, block?})  scrolls the element (or its closest(closest) ancestor, e.g. a feed post's
                                    "article") into view (block: "center" by default; nothing moves when it is already
                                    comfortably in view), waits until the scroll settles; value true/false, rect = its box
     photo({name, type, buffer})    puts the file into #photo-input exactly as the app's own picker does (dataset.act =
                                    "photo-file", files via DataTransfer, a bubbling "change"); rect = the Photo button */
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
      if (e.code === "KeyP") return "play";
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
  /* The invite sheet and the picture of the standings write the page's own host. Here that is this Mac's port; show the
     host the deployed app shows. Text only: the app builds the link it shares and copies from the page's address. */
  var publicHost = function (t) { return String(t).replace(/(127\.0\.0\.1|localhost|\[::1\]):\d+/, "receipts-crew.web.app"); };
  function inviteHost() {
    try {
      document.querySelectorAll(".inv-link").forEach(function (el) {
        var u = publicHost(el.textContent);
        if (u !== el.textContent) el.textContent = u;
      });
    } catch (e) {}
  }
  try {
    var canvas = CanvasRenderingContext2D.prototype, fillText = canvas.fillText;
    canvas.fillText = function (t) { var a = [].slice.call(arguments); a[0] = publicHost(t); return fillText.apply(this, a); };
  } catch (e) {}
  /* "Suggest tasks" without the AI (there is none on this Mac) shuffles the app's built-in list, so every run would show
     other rows. While it makes the list, random numbers stay in the upper half: the app's shuffle then keeps the list's
     own order (a run, 10,000 steps, ... the same rows in every recording), and ids are still unique. */
  document.addEventListener("click", function (e) {
    if (!e.target || !e.target.closest || !e.target.closest('[data-act="onb-theme-generate"]')) return;
    var random = Math.random, t0 = Date.now();
    var upper = Math.random = function () { return 0.5 + random.call(Math) / 2; };
    var timer = setInterval(function () {
      if (!document.querySelector(".ai-row") && Date.now() - t0 < 8000) return;
      clearInterval(timer);
      if (Math.random === upper) Math.random = random;
    }, 50);
  }, true);
  var lastSent = "", soon = 0;
  /* Tells the stage how this phone is doing. always: also when nothing has changed since the last message. */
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
      inviteHost();
      if (soon) return;
      soon = setTimeout(function () { soon = 0; status(false); }, 150);
    }).observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}

  /* ---------------------------------------------------------------- commands from the stage (see the header) */
  var CMD_SOURCE = "receipts-stage";
  var LOCAL_ORIGIN = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/;
  if (target === "*" || !LOCAL_ORIGIN.test(target)) return; // the stage's origin is unknown or not this Mac: no commands
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var norm = function (s) { return String(s == null ? "" : s).replace(/\s+/g, " ").trim(); };
  function find(sel, text) {
    var all = document.querySelectorAll(String(sel)); // a bad selector throws: the answer says so (ok: false)
    for (var i = 0; i < all.length; i++) if (!text || norm(all[i].textContent).indexOf(String(text)) >= 0) return all[i];
    return null;
  }
  function rectOf(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, vw: window.innerWidth, vh: window.innerHeight };
  }
  var isOff = function (el) { return !!el.disabled || el.getAttribute("aria-disabled") === "true"; };
  function inFixed(el) {
    for (var e = el; e && e.nodeType === 1; e = e.parentElement) if (getComputedStyle(e).position === "fixed") return true;
    return false;
  }
  /* Scroll el to the middle of the screen unless it is already comfortably in view (a person doesn't scroll for a button
     they can see) or can't scroll (the tab bar), then wait until the smooth scroll has ended ("scrollend", or no movement
     for a while), so the rect is where the finger lands. */
  async function bringIntoView(el, block) {
    var r = el.getBoundingClientRect(), vh = window.innerHeight || 1;
    if ((r.top >= vh * 0.1 && r.bottom <= vh * 0.9) || inFixed(el)) return false;
    var ended = false, onEnd = function () { ended = true; };
    document.addEventListener("scrollend", onEnd, true); // capture: element scrollers' scrollend doesn't bubble
    var where = ["start", "center", "end", "nearest"].indexOf(block) >= 0 ? block : "center";
    try { el.scrollIntoView({ block: where, inline: "nearest", behavior: "smooth" }); } catch (e) { try { el.scrollIntoView(); } catch (e2) {} }
    var first = r.top, moved = false, last = null, still = 0, t0 = Date.now();
    while (!ended && Date.now() - t0 < 1600) {
      await wait(40);
      if (!el.isConnected) break;
      var top = el.getBoundingClientRect().top;
      if (top !== first) moved = true;
      if (!moved && Date.now() - t0 > 400) break; // nothing scrolls it
      if (top === last) { if (++still >= 8) break; } else still = 0; // 320 ms without a move
      last = top;
    }
    document.removeEventListener("scrollend", onEnd, true);
    return true;
  }
  async function typeInto(sel, text, ms) {
    var el = find(sel);
    if (!el) return { value: false };
    await bringIntoView(el);
    var rect = rectOf(el), chars = Array.from(String(text == null ? "" : text)), step = Math.max(0, Number(ms) || 0);
    for (var i = 1; i <= chars.length; i++) {
      el = find(sel) || el; // the app may have drawn the form again since the last character
      el.value = chars.slice(0, i).join("");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (step) await wait(step);
    }
    if (!chars.length) { el.value = ""; el.dispatchEvent(new Event("input", { bubbles: true })); }
    (find(sel) || el).dispatchEvent(new Event("change", { bubbles: true }));
    return { value: true, rect: rect };
  }
  /* the demo's shared password, from this origin's sign-in helper (it is in that page's JSON block for the members'
     sign-in); fetched here so it never crosses into the stage page */
  async function secret(name) {
    if (name !== "password") throw new Error("unknown secret " + name);
    var res = await fetch("/__start", { cache: "no-store", credentials: "same-origin" });
    var html = await res.text();
    var m = /<script id="demo-config" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    var cfg = null;
    try { cfg = m ? JSON.parse(m[1]) : null; } catch (e) { cfg = null; }
    if (!cfg || typeof cfg.password !== "string" || !cfg.password) throw new Error("this phone's /__start has no demo password");
    return cfg.password;
  }
  var OPS = {
    ping: function () {
      return { value: { path: location.pathname, ready: !!document.querySelector(".app-shell, .tut, #app button, #app input"), shell: !!document.querySelector(".app-shell") } };
    },
    has: function (sel, text) { return { value: !!find(sel, text) }; },
    enabled: function (sel, text) { var el = find(sel, text); return { value: !!el && !isOff(el) }; },
    probe: function (list) {
      return { value: (Array.isArray(list) ? list : []).map(function (q) {
        var el = q && q.sel ? find(q.sel, q.text) : null;
        return !!el && !(q.enabled && isOff(el));
      }) };
    },
    rect: async function (sel, text, opts) {
      var el = find(sel, text);
      if (!el) return { value: null };
      if (opts && opts.scroll) { await bringIntoView(el); el = find(sel, text) || el; }
      var r = rectOf(el);
      return { value: r, rect: r };
    },
    click: async function (sel, text) {
      var el = find(sel, text);
      if (!el) return { value: false };
      if (await bringIntoView(el)) el = find(sel, text) || el; // the app may have drawn again meanwhile
      if (!el.isConnected) return { value: false, error: "gone" };
      var rect = rectOf(el);
      if (isOff(el)) return { value: false, rect: rect, error: "disabled" };
      el.click();
      return { value: true, rect: rect };
    },
    type: function (sel, text, ms) { return typeInto(sel, text, ms); },
    select: function (sel, value) {
      var el = find(sel);
      if (!el || !el.options || !el.options.length) return { value: false };
      el.value = value == null ? el.options[0].value : String(value);
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { value: true };
    },
    typeSecret: async function (sel, name, ms) {
      if (!find(sel)) return { value: false };
      var r = await typeInto(sel, await secret(name), ms);
      return { value: r.value, rect: r.rect };
    },
    text: function () { return { value: document.body ? document.body.innerText : "" }; },
    scroll: function (dy) {
      var m = document.querySelector(".main"); // the app's scroller; else the page
      if (!m || m.scrollHeight <= m.clientHeight + 1) m = document.scrollingElement || document.documentElement;
      try { m.scrollBy({ top: Number(dy) || 0, behavior: "smooth" }); } catch (e) { m.scrollTop += Number(dy) || 0; }
      return { value: true };
    },
    reveal: async function (sel, text, opts) {
      var el = find(sel, text);
      if (!el) return { value: false };
      var box = (opts && opts.closest && el.closest(String(opts.closest))) || el;
      await bringIntoView(box, opts && opts.block);
      return { value: true, rect: rectOf(box) };
    },
    photo: function (f) {
      var inp = document.getElementById("photo-input");
      if (!inp) return { value: false, error: "no #photo-input on this screen" };
      if (!f || !f.buffer) throw new Error("no picture to hand over");
      var file = new File([f.buffer], String(f.name || "photo.jpg"), { type: String(f.type || "image/jpeg"), lastModified: Date.now() });
      var dt = new DataTransfer();
      dt.items.add(file);
      inp.dataset.act = "photo-file"; // what the app's Photo button does before it opens the picker
      inp.files = dt.files;
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      var btn = document.querySelector('[data-act="pick-photo"]');
      return { value: true, rect: btn ? rectOf(btn) : null };
    },
  };
  window.addEventListener("message", function (e) {
    if (e.source !== window.parent || e.origin !== target) return; // only the stage that framed this phone
    var d = e.data;
    if (!d || typeof d !== "object" || d.source !== CMD_SOURCE || d.type !== "cmd") return;
    var id = d.id, fn = Object.prototype.hasOwnProperty.call(OPS, d.op) ? OPS[d.op] : null;
    Promise.resolve().then(function () {
      if (!fn) throw new Error("unknown op " + d.op);
      return fn.apply(null, Array.isArray(d.args) ? d.args : []);
    }).then(function (r) {
      r = r || {};
      post({ type: "res", id: id, ok: true, value: r.value === undefined ? null : r.value, rect: r.rect || null, error: r.error || null });
    }, function (err) {
      post({ type: "res", id: id, ok: false, value: null, rect: null, error: String((err && err.message) || err) });
    });
  });
})();
