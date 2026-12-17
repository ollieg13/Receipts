/* The audience's phone: the controller of the interactive ad (demo build only, never deployed).
   The phone gateway (scripts/demo/run.mjs, "7d. the phone gateway") puts <script src="/__follow.js"> first in the body of the
   app's page, for AUDIENCE devices only (the ones that scanned the QR code on the stage): it draws at once, before the app is
   there. The app signs itself in behind it (/__follow/signin.js). While the stage plays its film
   (scripts/demo/stage-player.js, the script is scripts/demo/ad-copy.json) the phones in the room set a goal, answer its
   questions, tap a post out, react to it and vote on a penalty; then one of them comes last; then each prints its owner a
   receipt, with room for a photo of the goal. Between its turns a phone says "Watch the screen", and nothing else.
   WORDS: plain labels that say what is so, or what a tap does. No slogans, no jokes, nothing that isn't true.

   THE CONTRACT (the gateway serves, this file reads; same origin, so the app's CSP lets it):
     GET  /__follow/cues.json  {version: 1, steps: [{id, index, titles: [...], phone: [...]}], room: {questions: {id: {..., done?, hold?, made?, short?}},
                              last: {title, sub, button, others}}, me: {key, name} | null}, built from ad-copy.json (its "_" key documents the cues); me = the
                              family member this phone was dealt (or chose: /__phone, "Change")
     GET  /__follow/stream     text/event-stream:
       "event: show", data {state, step, label, elapsedMs, stepAtMs, at, now, gen, ...}: the stage player's last report
                              (state idle | resetting | playing | paused | done | error; step = its index; label = what it is
                              doing, e.g. "Ollie: tap Post"; elapsedMs = the show's clock when it reported; stepAtMs = the
                              show's clock when this step started), at = the server's ms when the report came in, now = the
                              server's ms when this message left (the clock offset), gen = the stage's generation (a reset or
                              a new run changes it)
       "event: room", data RoomView (scripts/demo/room.mjs): the open question (ask: live, lead, left, level ...), the
                              results of the closed ones, the last-place moment
       "event: me",   data MeView: this phone's name, answers, points, rank, the lines of its receipt, whether it is last
     POST /__follow/play       {do: "answer", id, key} | {do: "tap", n (at most 20)} | {do: "here", on: false when this page is out
                              of sight} -> {ok, me}
     GET  /__follow/photo/fake the photo of the "Real or fake?" question
     GET  /__follow/awake.mp4  20 s of black and silence (awakeTap())
   THE CLOCK: showMs = elapsedMs + (serverNow - at) while playing, frozen otherwise; serverNow = Date.now() - offset, offset =
   the smallest (Date.now() - now) of the last messages. A cue's time ("at", seconds) is from the step's start (stepAtMs);
   "cue" = the post step's Post tap (the label "<who>: tap Post"); "tap:<x>" = a tap whose name starts with x;
   "room:<question>" = the moment its answers closed; "delay" = seconds after that; "if": "players:some" = only then.
   Everything fires once per run (gen); a phone that joins late lands on the open question, else on "Watch the screen".
   A TEXT can be {by, is} (by a question's outcome, "phones", "players", "crowd") and hold {tokens}: both are worked
   out here, from the room view (resolve(), token()). A token nobody can fill in drops the line rather than showing it.

   WHAT THE PHONE DOES (all of it in one shadow root, so the app's CSS can't reach it and it can't reach the app's):
     - the goal (the question "promise"), at once after the scan: "You're signed in as Dad" (Change), four answers
     - QUESTIONS: full screen. The edge flashes white once when one arrives (the stage plays the tone), the answers stand grey
       until it is live, and only then a clock runs. Nothing here ever says how the room is leaning; that is the big screen's.
       join: the whole screen is one green button, and it leaves upwards. push: the whole screen is the button; the room's level
       rises behind the count, and "Keep tapping" when it is full before the film is ready. cheer: one of the app's five
       reactions flies up, and is also made for real in the app under this layer, on Ollie's newest post (react()). fake,
       penalty: changeable until time is up. Afterwards only what is this phone's own: "Correct +15"
     - the film's few cues: its owner's goal while the room's goals are on the big screen (it comes apart with them), "light"
       (the screen breathes green on the score's beat, from the synced clock; in it the weeks go by), the penalty as a paper
       slip, the rank, the list of what is planned, black
     - LAST PLACE (the room's "last" moment): every phone goes black; one turns white; the others read that it isn't them;
       then everybody's points roll to 0
     - THE RECEIPT prints up out of a slot: the goal, the turns, the total, the place, PHOTO ... None yet. One
       button takes the photo, which prints into the paper as a thermal printer would (1 bit, dithered) and is drawn into a
       picture of the receipt to keep. THE PHOTO NEVER LEAVES THE PHONE: it is read from the file input into a canvas, here;
       nothing in this file sends it or stores it
     - behind its words, the film's own room: the same concrete studio and one light per mood as the big screen
       (scripts/demo/stage-world.js), painted here once per mood, in slices, ahead of need (air(), studio())
   THE APP is under all of it, live, one quiet tap away ("Open the app"). Someone in the app keeps it: a small pill brings the
   film back (it comes back by itself after 45 s untouched). A question interrupts someone who is looking around, never
   someone who is typing or has one of the app's sheets open: for them the pill says it is their turn.
   window.ReceiptsFollow = {state, feed(msg), room(view), me(view), cues(json), test: {...}} (by hand, for tests). */
(function () {
  "use strict";
  var W = window, D = document;
  if (W.ReceiptsFollow || !D.documentElement) return;

  var STREAM = "/__follow/stream", CUES = "/__follow/cues.json", PLAY = "/__follow/play", PHOTO = "/__follow/photo/", AWAKE = "/__follow/awake.mp4", WHO = "/__phone";
  var APP_IDLE_MS = 45000; // in the app and untouched for this long while the film plays: "Watch the screen" comes back
  var CUE_TAP = "Post"; // "cue" = this tap of the step (the post step's Post button)
  var PULSE_MS = 1000; // "light": one pulse per beat pair at the score's 120 bpm; never faster than this
  var TAP_BATCH_MS = 150, TAP_MAX = 20, TAP_RATE = 15; // push: a POST at most this often, this many taps in one, counted a second (the room's own limit)
  var RESULT_MS = 2500, RANK_MS = 3000;
  var HERO = "ollie"; // the one on stage: the reactions are for his newest post
  var TABS = { home: "home", standings: "standings", board: "standings", penalty: "vote", vote: "vote", profile: "you", you: "you" };
  var ACCENT = "#3ddc6a", PAPER = "#f4f1ea";
  /* the words of ad-copy.json that a question or a cue can also bring with it; these stand in when it doesn't */
  var SAY = {
    done: "You're in.", hold: "Keep tapping", made: "{taps} taps in {push_seconds} seconds", short: "Not enough taps",
    last: { title: "You finished last", sub: "Your penalty:", button: "OK", others: "You didn't finish last" }, task: "Ask the first question.",
  };

  /* ------------------------------------------------------------ state */
  var F = {
    conn: "connecting", lostAt: 0, fresh: true, show: null, gen: null, offsets: [], offset: 0,
    cues: null, defs: {}, me: null,
    room: null, mev: null, opts: {}, // the room (RoomView), this phone in it (MeView), the questions' options seen so far
    run: null, app: 0, touchAt: 0, wasBusy: null, // app: in the app since (by choice)
    seek: null, lastPost: null, log: [],
    hitAt: 0, hitBefore: 0, // the last two touches on the film's side
    after: null, score: null, rc: null, // a result that waits for the big screen's; this phone's score as it was ranked; its receipt
    late: false, toldWho: false, moStage: null, moAt: 0, doneAt: 0, bornAt: 0,
  };
  function newRunState() { return { steps: {}, fired: {}, cur: null, lastElapsed: 0 }; }
  F.run = newRunState();

  var now = function () { return Date.now(); };
  var serverNow = function () { return now() - F.offset; };
  function showMs() {
    var m = F.show;
    if (!m) return 0;
    var e = Number(m.elapsedMs) || 0;
    if (m.state === "playing") return e + Math.max(0, serverNow() - (Number(m.at) || serverNow()));
    return e;
  }
  var reduced = false;
  try {
    var mq = W.matchMedia("(prefers-reduced-motion: reduce)");
    reduced = mq.matches;
    var onMq = function () { reduced = mq.matches; };
    if (mq.addEventListener) mq.addEventListener("change", onMq); else if (mq.addListener) mq.addListener(onMq);
  } catch (e) {}
  var esc = function (t) { return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); };
  var cssId = function (s) { try { return W.CSS && W.CSS.escape ? W.CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"); } catch (e) { return String(s); } };
  function num(v) { if (v === null || v === undefined || v === "" || typeof v === "boolean") return null; var n = Number(v); return isFinite(n) ? n : null; }
  var clamp = function (x, a, b) { return x < a ? a : x > b ? b : x; };
  var plural = function (n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); };
  function ord(n) { var t = n % 100, u = n % 10; return t > 10 && t < 14 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"; }
  function note(type, detail) { // what happened, for tests (ReceiptsFollow.test.log)
    F.log.push({ t: Math.round(showMs()), wall: now(), type: type, detail: detail || null });
    if (F.log.length > 200) F.log.splice(0, F.log.length - 200);
  }

  /* ------------------------------------------------------------ the room's words: outcomes, tokens, this phone's own lines */
  var LINES = { promise: /promis/i, join: /join/i, push: /^taps?\b|push/i, cheer: /cheer|told|react/i, fake: /fake/i, penalty: /ballot|vote/i }; // a question's line on the receipt
  function myName() { return (F.mev && F.mev.name) || (F.me && F.me.name) || null; }
  function idOf(line) { if (line.id) return String(line.id); for (var k in LINES) if (LINES[k].test(String(line.label || ""))) return k; return null; }
  function myPoints(id) {
    var ls = (F.mev && Array.isArray(F.mev.lines) ? F.mev.lines : []).filter(function (l) { return l && idOf(l) === id; });
    var n = ls.length ? parseInt(String(ls[0].points).replace(/[^\d-]/g, ""), 10) : NaN;
    return isFinite(n) ? n : 0;
  }
  function myAnswer(id) { var a = F.mev && F.mev.answers; return (a && a[id]) || null; }
  /* a question's words: what the room sent with it, what the script has (cues.json), what stands in */
  function wordsOf(id, k) {
    var a = Q && Q.id === id ? Q.ask : null, q = F.cues && F.cues.room && F.cues.room.questions && F.cues.room.questions[id];
    return (a && a[k]) || (q && q[k]) || SAY[k] || "";
  }
  function optText(id, key) { return (F.opts[id] && F.opts[id][key] && F.opts[id][key].text) || ""; }
  function optShort(id, key) { return (F.opts[id] && F.opts[id][key] && F.opts[id][key].short) || optText(id, key); }
  function myPromise() { var k = myAnswer("promise") || (Q && Q.id === "promise" && Q.picked) || null; return k ? optText("promise", k) : ""; }
  function learn(id, q) { // the options' words outlive the question (the room's results only have keys); short: the ballot's, for a phone
    if (!q || !Array.isArray(q.options) || !q.options.length) return;
    var was = F.opts[id] || {}, o = (F.opts[id] = {}), sh = Array.isArray(q.short) ? q.short : [];
    q.options.forEach(function (x, i) { if (x && x.key != null) o[x.key] = { text: String(x.text || ""), short: String(x.short || sh[i] || (was[x.key] && was[x.key].short) || "") }; });
  }
  function resultOf(id) { var r = F.room && F.room.results; return (r && r[id]) || null; }
  function outcomeOf(by) {
    var r = F.room, n = (r && num(r.players)) || 0;
    if (by === "phones") return "some"; // this is one
    if (by === "players") return n ? "some" : "none";
    if (by === "crowd") return (r && r.crowd) || "none";
    var res = resultOf(by);
    return res && res.outcome ? String(res.outcome) : "none";
  }
  function pushSeconds(res) { var s = res && (num(res.seconds) !== null ? num(res.seconds) : num(res.ms) !== null ? num(res.ms) / 1000 : null); return s === null ? null : s.toFixed(1); }
  function token(name) { // null: nobody knows yet
    var r = F.room, res;
    switch (name) {
      case "me": return myName();
      case "following": case "players": case "reactions": case "comments": return r && num(r[name]) !== null ? String(num(r[name])) : null;
      case "taps": res = resultOf("push"); return res && num(res.total) !== null ? String(num(res.total)) : r && num(r.taps) !== null ? String(num(r.taps)) : null;
      case "push_seconds": return pushSeconds(resultOf("push"));
      case "promise_total": res = resultOf("promise"); return res ? String(num(res.total) || 0) : null;
      case "promise_top": return optText("promise", outcomeOf("promise")) || null;
      case "penalty_text": return optText("penalty", outcomeOf("penalty")) || null;
      default: return null;
    }
  }
  /* a cue's text: {by, is} picked by its outcome, {tokens} filled in; "" = say nothing */
  function resolve(text) {
    if (text && typeof text === "object") {
      var is = text.is && typeof text.is === "object" ? text.is : {}, k = outcomeOf(String(text.by || ""));
      text = Object.prototype.hasOwnProperty.call(is, k) ? is[k] : is["else"];
    }
    var lost = false;
    var out = String(text == null ? "" : text).replace(/\{(\w+)\}/g, function (_, n) { var v = token(n); if (v === null) lost = true; return v === null ? "" : v; });
    return lost ? "" : out.trim();
  }
  function holds(cond) { // "players:some"; a list: all of them
    return [].concat(cond == null ? [] : cond).every(function (c) { var p = String(c).split(":"); return outcomeOf(p[0]) === p[1]; });
  }

  /* ------------------------------------------------------------ the layer (a shadow root on a tag the app never styles) */
  var MARK = '<svg viewBox="4 2 16 20" aria-hidden="true"><path class="p" fill="' + ACCENT + '" d="M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"/><path class="ln" fill="none" stroke="#0b0e13" stroke-width="1.6" stroke-linecap="round" d="M8.5 8h7M8.5 11.5h7M8.5 15h4.5"/></svg>';
  var CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.5 10 18 19.5 6.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="square"/></svg>';
  var CSS = [
    ":host{all:initial}",
    ".rf{--f:'Archivo',-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,'Helvetica Neue',Arial,system-ui,sans-serif;--n:'Archivo','Avenir Next Condensed','Roboto Condensed','Arial Narrow',system-ui,sans-serif;--m:ui-monospace,'SF Mono',SFMono-Regular,Menlo,'Roboto Mono',monospace;",
    "  --g:" + ACCENT + ";--ink:#06080a;--paper:" + PAPER + ";--e:cubic-bezier(.2,0,0,1);--o:cubic-bezier(.16,.84,.24,1);--top:calc(env(safe-area-inset-top,0px) + 40px);--sat:env(safe-area-inset-top,0px);--sab:env(safe-area-inset-bottom,0px);--vh:8px;--vw:3.9px;",
    "  position:fixed;inset:0;pointer-events:none;font-family:var(--f);color:#f4f6f9;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;-webkit-tap-highlight-color:transparent;-webkit-text-size-adjust:100%;text-size-adjust:100%;line-height:1.4}",
    ".rf *{box-sizing:border-box}",
    "button{font:inherit;color:inherit;-webkit-appearance:none;appearance:none;margin:0;padding:0;border:0;border-radius:0;background:none;cursor:pointer;-webkit-tap-highlight-color:transparent}",
    "button:focus{outline:none}button:focus-visible{outline:2px solid currentColor;outline-offset:-4px}",
    // giant words and numbers: the logo's heavy condensed italic
    ".G{margin:0;font-family:var(--n);font-style:italic;font-weight:800;font-stretch:75%;letter-spacing:-.018em;line-height:.96;color:#f6f8fa;text-wrap:balance}",
    ".k{margin:0;font:650 17px/1.2 var(--f);letter-spacing:-.006em;color:rgba(246,248,250,.82)}",
    // words that rise into place one after another (rise())
    ".W{display:inline-block;overflow:hidden;vertical-align:top;padding:.08em .09em .16em .05em;margin:-.08em -.09em -.16em -.05em}",
    ".W i{display:inline-block;font-style:inherit;transform:translate3d(0,118%,0);transition:transform .62s var(--o);transition-delay:calc(var(--i) * 42ms)}",
    ".on .W i{transform:none}",
    // the pill: only in the app, the way back to the film
    ".pill{position:absolute;left:50%;top:var(--top);transform:translate(-50%,0);z-index:6;display:inline-flex;align-items:center;gap:8px;height:32px;max-width:calc(100vw - 32px);padding:0 15px 0 13px;border-radius:999px;",
    "  background:rgba(12,14,18,.86);-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);box-shadow:inset 0 0 0 .5px rgba(255,255,255,.16),0 10px 28px -12px rgba(0,0,0,.65);",
    "  color:rgba(242,244,247,.94);font:600 13.5px/1 var(--f);white-space:nowrap;pointer-events:auto;opacity:0;visibility:hidden;transition:opacity .25s var(--e),visibility 0s linear .25s}",
    ".rf.app .pill{opacity:1;visibility:visible;transition:opacity .5s var(--e) .2s,visibility 0s}",
    ".pill::before{content:'';position:absolute;inset:-8px -4px}",
    ".pill b{flex:none;width:7px;height:7px;border-radius:50%;background:var(--g)}",
    ".pill.turn{background:var(--g);color:var(--ink)}.pill.turn b{background:var(--ink)}",
    // the film's side of the phone: one full screen. Its light is under its words
    ".screen{position:absolute;inset:0;z-index:3;background:#000;overflow:hidden;opacity:0;visibility:hidden;transition:opacity .45s var(--e),visibility 0s linear .45s;pointer-events:none;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;overscroll-behavior:none}",
    ".screen.on{opacity:1;visibility:visible;transition:opacity .3s var(--e),visibility 0s;pointer-events:auto}",
    ".screen.on.cut{transition:none}",
    ".air{position:absolute;left:-9%;top:-7%;width:118%;height:114%;object-fit:cover;object-position:50% 42%;opacity:0;transition:opacity .6s linear;will-change:transform;pointer-events:none;animation:rf-air 22s ease-in-out infinite alternate}",
    ".air.on{opacity:1}.low .air.on{opacity:.5;transition-duration:1.2s}.cut .air{transition-duration:.12s}",
    "@keyframes rf-air{from{transform:translate3d(-3%,-1.5%,0) scale(1)}to{transform:translate3d(3%,1.5%,0) scale(1.07)}}",
    ".light{position:absolute;inset:-2px;opacity:0;will-change:opacity;pointer-events:none;background:radial-gradient(130% 84% at 50% 46%,rgba(29,158,71,.9),rgba(43,190,87,.96) 58%,#47e276 100%)}",
    ".guard{position:absolute;inset:0;z-index:4;display:none;touch-action:none;pointer-events:auto}.guard.on{display:block}",
    // a question arrives: the edge of the phone, white, once
    ".edge{position:absolute;inset:0;z-index:7;opacity:0;will-change:opacity;pointer-events:none;box-shadow:inset 0 0 0 5px #fff,inset 0 0 46px 14px rgba(255,255,255,.85)}",
    ".slide{position:absolute;inset:0;display:flex;flex-direction:column;align-items:flex-start;justify-content:center;text-align:left;padding:calc(var(--sat) + 56px) 26px calc(var(--sab) + 76px);opacity:0;transition:opacity .3s linear}",
    ".slide.on{opacity:1}",
    ".slide.out{opacity:0;transition:opacity .22s linear;pointer-events:none}",
    ".slide.cut{transition:none}.slide.cut.out{opacity:0}",
    ".slide>.G.title{font-size:60px;max-width:100%}",
    ".lk{display:block;flex:none;pointer-events:auto;min-height:48px;padding:0 18px;font:600 16px/1 var(--f);color:rgba(244,246,249,.72)}",
    ".lk:active{color:#fff}",
    ".bar .k{font-size:15.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".bar{position:absolute;left:24px;right:8px;top:calc(var(--sat) + 14px);display:flex;align-items:center;justify-content:space-between;height:48px;z-index:3}",
    ".foot{position:absolute;left:8px;right:8px;bottom:calc(var(--sab) + 16px);display:flex;justify-content:space-between;opacity:0;transition:opacity .8s ease .9s}.on>.foot{opacity:1}",
    // between the turns
    ".rest .title{animation:rf-dim 2.6s ease 4.5s both}.rest .foot .lk{color:rgba(244,246,249,.46)}",
    "@keyframes rf-dim{from{opacity:1}to{opacity:.42}}",
    ".sub{max-width:21em;margin:18px 0 0;font:450 18px/1.42 var(--f);color:rgba(246,248,250,.84)}.sub:empty{display:none}",
    ".cover .k{opacity:0;animation:rf-in .4s linear 2.5s forwards}@keyframes rf-in{to{opacity:1}}",
    // the logo: the receipt prints out of a slot
    ".lockup{display:flex;align-items:center;gap:.2em;font-size:min(74px,calc(var(--vw) * 18.4))}",
    ".print{position:relative;flex:none;width:.82em;height:.82em;overflow:hidden}",
    ".print svg{display:block;width:100%;height:100%;transform:translate3d(0,-101%,0);transition:transform .9s cubic-bezier(.3,0,.1,1) .05s}",
    ".print svg .p{fill:var(--g);transition:fill .25s linear}",
    ".lit .print svg .p{fill:#f6f8fa}.lit .res .you b{color:#f6f8fa}",
    ".slide.on .print svg{transform:none}",
    ".word{font-family:var(--n);font-style:italic;font-weight:800;font-stretch:75%;letter-spacing:-.02em;line-height:1;color:#f6f8fa}",
    ".logo{align-items:center}",
    // the lamp: the weeks as they go by
    ".lamp{align-items:center;text-align:center}",
    ".wk{display:flex;flex-direction:column;align-items:center;line-height:.8}.wk span{font-size:calc(var(--vw) * 17);line-height:1;text-transform:uppercase;letter-spacing:0}.wk b{display:block;font-size:calc(var(--vh) * 44);line-height:.86;letter-spacing:-.03em;will-change:transform}",
    // the coming list
    ".coming>.k{margin:0 0 26px}",
    ".list{list-style:none;align-self:stretch;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}",
    ".list li{font-size:42px;line-height:1.02;white-space:nowrap;opacity:1;transition:opacity .6s var(--e)}",
    ".list li .W i{transition-duration:.55s}",
    ".list li:not(.on) .W i{transform:translate3d(0,118%,0)}",
    ".list li.on .W i{transform:none}",
    ".list li.on.past{opacity:.5}",
    // your goal, in your hand while the room's are on the big screen; then it comes apart
    ".mine>.k{margin:0 0 16px}.wait>.k{margin:0 0 14px}",
    ".mine .L{display:inline-block;transition:transform .62s cubic-bezier(.5,0,.9,.5),opacity .5s linear .1s;transition-delay:calc(var(--d) * 1ms)}",
    ".mine.out{opacity:1;transition:opacity .2s linear .9s}",
    ".mine.out .L{opacity:0;transform:translate3d(calc(var(--x) * 1px),calc(var(--y) * 1px),0) rotate(calc(var(--r) * 1deg))}",
    ".mine.out>.k{opacity:0;transition:opacity .25s linear}",
    // a question: a countdown line, the words, and the whole lower half of the screen to answer with. .pre: not live yet
    ".ask{padding:0;align-items:stretch;justify-content:flex-start}",
    ".cd{position:absolute;left:0;right:0;top:var(--sat);height:5px;z-index:4;overflow:hidden;background:rgba(255,255,255,.14);transition:opacity .12s linear}",
    ".cd i{display:block;width:100%;height:100%;background:var(--g);transform-origin:0 50%;will-change:transform}",
    ".ask.free .cd{display:none}.ask.pre .cd,.ask.pre .sec{opacity:0}",
    ".hd{flex:1 1 0;min-height:0;display:flex;flex-direction:column;justify-content:flex-end;padding:calc(var(--sat) + 62px) 24px 24px;position:relative}",
    ".ask .sec{font-size:34px;font-variant-numeric:tabular-nums;min-width:1.1em;padding-right:14px;text-align:right}",
    ".tt{position:relative}",
    ".tt>div{transition:opacity .2s linear}",
    ".tt .G{font-size:54px}",
    ".tt .sub2{margin:12px 0 0;font:450 17.5px/1.36 var(--f);color:rgba(246,248,250,.84)}",
    ".tt .L2{position:absolute;left:0;right:0;bottom:0;opacity:0}",
    ".L2 em{font-style:normal;color:var(--g);font-weight:700}",
    ".ask.locked .L1{opacity:0;transition:opacity .1s linear}.ask.locked .L2{opacity:1;transition:opacity .16s linear .1s}.ask.up .op:not(.sel){opacity:.3!important}.ask.up .sec{opacity:.4}",
    ".ops{flex:none;position:relative;border-bottom:calc(var(--sab)) solid transparent}",
    ".op{position:relative;display:flex;align-items:center;width:100%;min-height:72px;height:calc(var(--vh) * 11.6);max-height:112px;padding:0 24px;overflow:hidden;text-align:left;touch-action:manipulation;",
    "  font-family:var(--n);font-style:italic;font-weight:800;font-stretch:75%;font-size:32px;line-height:1.02;letter-spacing:-.012em;color:#f4f6f9;background:rgba(5,7,9,.5);transition:color .12s linear .07s,opacity .16s linear,transform .5s var(--o);transform:translate3d(0,14px,0);opacity:0}",
    ".op::before{content:'';position:absolute;left:0;right:0;top:0;height:1px;background:rgba(255,255,255,.17)}",
    ".slide.on .op{transform:none;opacity:1;transition-delay:.07s,0s,calc(var(--i) * 45ms)}",
    ".slide.on.pre .op{opacity:.3}",
    ".op span{position:relative;z-index:2;flex:1;padding:2px 0 4px;text-wrap:balance}",
    ".op .fl{position:absolute;z-index:1;left:0;top:0;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;background:var(--g);transform:scale(0);opacity:0;will-change:transform}",
    ".op .ck{position:relative;z-index:2;flex:none;width:30px;height:30px;opacity:0}",
    ".op .ck svg{display:block;width:30px;height:30px}",
    ".op .ck path{stroke-dasharray:24;stroke-dashoffset:24;transition:stroke-dashoffset .28s var(--o) .14s}",
    ".op.sel{color:var(--ink)}",
    ".op.sel .ck{opacity:1}.op.sel .ck path{stroke-dashoffset:0}",
    ".ask.locked.on .op:not(.sel){opacity:.42;transition-delay:0s}",
    // the photo question: the photo fills the top half, and the camera creeps in on it
    ".ask .ph{position:relative;flex:1 1 auto;min-height:0;overflow:hidden;background:#0b0e12}",
    ".ask .ph img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:50% 100%;transform-origin:60% 74%;opacity:0;transition:opacity .3s linear;-webkit-user-drag:none;pointer-events:none}",
    ".ask .ph img.in{opacity:1;animation:rf-creep 13s linear both}",
    "@keyframes rf-creep{from{transform:scale(1.001)}to{transform:scale(1.22)}}",
    ".ask .ph::after{content:'';position:absolute;left:0;right:0;top:0;height:96px;background:linear-gradient(180deg,rgba(0,0,0,.62),rgba(0,0,0,0))}",
    ".ask.photo .hd{flex:none;padding:18px 24px 18px;background:rgba(5,5,7,.62)}",
    ".ask.photo .tt .sub2{margin:0 0 10px;font-size:19px;color:rgba(244,246,249,.86)}",
    ".ask.photo .L2 .G{white-space:nowrap}.ask.photo .L2 br{display:none}",
    // two answers: side by side, as big as they come
    ".ops.two{display:flex}",
    ".ops.two .op{flex:1 1 50%;justify-content:center;text-align:center;height:calc(var(--vh) * 19);min-height:104px;max-height:176px;padding:0 10px;font-size:58px}",
    ".ops.two .op + .op::after{content:'';position:absolute;left:0;top:0;bottom:0;width:1px;background:rgba(255,255,255,.17);z-index:3}",
    ".ops.two .op .ck{display:none}",
    // join: the whole screen is the button, and once it is tapped it leaves for the big one
    ".jn{position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;justify-content:space-between;align-items:flex-start;text-align:left;padding:calc(var(--sat) + 34px) 26px calc(var(--sab) + 40px);background:var(--g);color:var(--ink);transition:background-color .14s linear,color .14s linear}",
    ".jn::after{content:'';position:absolute;left:0;right:0;top:100%;height:46%;margin-top:-1px;background:linear-gradient(180deg,rgba(61,220,106,.6),rgba(61,220,106,0))}",
    ".jn .G{color:inherit}.jn .inv{font-size:34px}.jn .go{font-size:92px;line-height:.88}",
    ".pre .jn{background:#123a20;color:rgba(234,255,241,.36)}",
    ".join .cd{background:rgba(6,8,10,.16)}.join .cd i{background:var(--ink)}.join.locked .cd{opacity:0}",
    ".alone{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 26px;opacity:0;pointer-events:none;transition:opacity .25s linear .3s}.locked .alone{opacity:1}",
    // cheer: the app's five
    ".five{flex:1 1 0;min-height:0;display:grid;grid-template-columns:repeat(6,1fr);grid-template-rows:repeat(3,1fr);margin:0 0 calc(var(--sab) + 14px)}",
    ".cheer .hd{flex:none}",
    ".rx{grid-column:span 3;display:flex;align-items:center;justify-content:center;touch-action:manipulation;transition:opacity .2s linear}.rx:nth-child(3){grid-column:1 / 7}",
    ".rx i{display:block;font:normal 400 min(118px,calc(var(--vh) * 13.6))/1.15 'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif;transition:transform .5s var(--o);transition-delay:calc(var(--i) * 45ms);transform:scale(.6)}",
    ".slide.on .rx i{transform:none}.pre .rx i{filter:grayscale(1);opacity:.34}",
    ".cheer.locked .hd,.cheer.locked .bar,.cheer.locked .cd{opacity:0}.alone .sub{font-size:24px}.cheer .hd,.cheer .bar{transition:opacity .2s linear}.cheer.locked .rx:not(.sel){opacity:0}.cheer.locked .alone{transition-delay:.5s}",
    // push: the whole screen is the button
    ".push{cursor:pointer}.rf.pushing .air{animation-play-state:paused}",
    ".tide{position:absolute;left:0;right:0;top:0;height:100%;will-change:transform;transform:translate3d(0,96%,0);transition:transform .34s cubic-bezier(.25,.6,.3,1),opacity .14s linear;pointer-events:none}.pre .tide{opacity:0}",
    ".tide b{position:absolute;inset:0;background:linear-gradient(180deg,rgb(40,156,74),rgb(27,120,55) 26%,rgb(12,62,29) 100%)}",
    ".tide::before{content:'';position:absolute;left:0;right:0;top:-90px;height:90px;background:linear-gradient(0deg,rgba(61,220,106,.34),rgba(61,220,106,0))}",
    ".tide::after{content:'';position:absolute;left:0;right:0;top:-1px;height:3px;background:#c9ffd8;transition:opacity .4s linear}.tide.high::after{opacity:.28}.tide.full::after{opacity:0}.tide u{transition:opacity .3s linear}.tide.high u{opacity:0}",
    ".tide u{position:absolute;right:20px;top:-25px;text-decoration:none;font:700 13px/1 var(--f);letter-spacing:.02em;color:#c9ffd8}",
    ".rip{position:absolute;left:-110px;top:-110px;width:220px;height:220px;opacity:0;will-change:transform,opacity;pointer-events:none;",
    "  background:radial-gradient(closest-side,rgba(240,255,244,.98) 0,rgba(150,255,184,.82) 13%,rgba(61,220,106,.42) 34%,rgba(61,220,106,.1) 60%,rgba(170,255,198,.62) 79%,rgba(61,220,106,.2) 88%,rgba(61,220,106,0) 99%)}",
    ".push .hd{position:absolute;left:0;right:0;top:0;justify-content:flex-start;padding-bottom:0;pointer-events:none}",
    ".cnt{contain:layout style;position:absolute;left:0;right:0;bottom:calc(var(--sab) + var(--vh) * 9);text-align:center;pointer-events:none;transition:opacity .14s linear}.pre .cnt{opacity:.26}",
    ".cnt .n{display:inline-block;font-size:calc(var(--vh) * 36);line-height:.84;letter-spacing:-.045em;font-variant-numeric:tabular-nums;padding:0 .08em 0 0;will-change:transform}",
    ".cnt .n.w{font-size:calc(var(--vh) * 21);padding-bottom:.06em}",
    ".cnt .e{display:block;height:26px;margin-top:18px;font:600 19px/26px var(--f);color:rgba(244,246,249,.86)}",
    ".cnt .e b{font-weight:800;color:#fff}",
    // what came of it, for this phone
    ".res>.k,.rank>.k,.reset>.k{margin:0 0 14px}",
    ".res .G{max-width:100%}",
    ".res .you{display:flex;align-items:baseline;gap:16px;margin:30px 0 0;min-height:56px;opacity:0;transform:translate3d(0,16px,0);transition:opacity .25s linear .45s,transform .5s var(--o) .45s}",
    ".res.on .you{opacity:1;transform:none}",
    ".res .you span{font:600 22px/1.15 var(--f);letter-spacing:-.01em;color:rgba(244,246,249,.9)}.res .you span:empty{display:none}",
    ".res .you b{font-size:72px;line-height:1;color:var(--g)}",
    ".rank .big{display:flex;align-items:flex-start;font-size:calc(var(--vh) * 30);line-height:.8;font-variant-numeric:proportional-nums}",
    ".rank .big sup{font-size:.3em;line-height:1;margin:.04em 0 0 .1em;vertical-align:baseline}",
    ".rank .of{margin:18px 0 0;font-size:42px}",
    ".reset .big{font-size:calc(var(--vh) * 34);line-height:.8;letter-spacing:-.04em;font-variant-numeric:tabular-nums}",
    // the penalty: a slip of paper, the whole screen
    ".slip{background:var(--paper);color:#111;font:500 15px/1.5 var(--m);justify-content:center;padding:calc(var(--sat) + 30px) 26px calc(var(--sab) + 30px)}",
    ".slip .G{color:#111;clip-path:inset(0 -10% 0 -10%);animation:rf-feed .34s steps(9,end) both}",
    "@keyframes rf-feed{from{clip-path:inset(0 -10% 100% -10%)}to{clip-path:inset(0 -10% 0 -10%)}}",
    ".slip p.t{margin:0;display:flex;align-self:stretch;justify-content:space-between;padding:0 0 12px;margin:0 0 26px;border-bottom:2px dashed rgba(17,17,17,.4)}",
    ".slip p.b{margin:28px 0 0;padding:12px 0 0;display:flex;align-self:stretch;justify-content:space-between;border-top:2px dashed rgba(17,17,17,.4)}.slip p.b:empty{display:none}",
    // last place: the one white phone; the others
    ".lastp{background:#fff;color:#000;justify-content:space-between;padding:calc(var(--sat) + 34px) 26px calc(var(--sab) + 26px)}",
    ".lastp .G{color:#000}.lastp .l1{font-size:64px}.lastp .l2{margin:0 0 12px;font:600 20px/1.2 var(--f);letter-spacing:-.01em}",
    ".lastp .l3{font-size:40px;line-height:1;margin:0 0 24px}.lastp>div{align-self:stretch}",
    ".cta{position:relative;display:flex;align-items:center;justify-content:center;width:100%;height:64px;font:italic 800 28px/1 var(--n);font-stretch:75%;letter-spacing:-.01em;cursor:pointer;overflow:hidden;touch-action:manipulation}",
    ".lastp .cta{background:#000;color:#fff}.lastp .cta svg{width:0;height:26px;transition:width .2s var(--o)}.lastp .cta.done svg{width:26px;margin-right:12px}.lastp .cta.done{background:#fff;color:#000;box-shadow:inset 0 0 0 3px #000}",
    // the receipt: pure white on the big screen's paper white. It comes up out of the slot over the button
    ".rcw{padding:0;display:block;background:var(--paper);color:#17191a}",
    ".rc{position:absolute;left:0;right:0;top:0;bottom:calc(var(--sab) + 136px);overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y}",
    ".rc.printing{overflow:hidden;touch-action:none}",
    ".rc .col{position:relative;min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;padding:calc(var(--sat) + 16px) 0 20px;overflow:hidden}",
    ".pw{position:relative;flex:none;will-change:transform;font-size:calc(14px * var(--s,1));transform:translate3d(0,120vh,0)}",
    ".pw .sh{position:absolute;left:3%;right:3%;top:1.5%;bottom:0;box-shadow:0 2px 6px rgba(60,50,30,.16),0 18px 44px 4px rgba(60,50,30,.26)}",
    ".paper{position:relative;width:24em;padding:2.1em 1.6em 1.1em;color:#17191a;background:#fff;font:500 1em/calc(1.44 + var(--r,0) * .34) var(--m);font-variant-numeric:tabular-nums;font-variant-ligatures:none}",
    ".paper::before{content:'';position:absolute;inset:0;pointer-events:none;background:linear-gradient(98deg,rgba(64,54,34,.1),rgba(64,54,34,0) 13%,rgba(64,54,34,0) 84%,rgba(64,54,34,.09))}",
    ".paper .G{color:#17191a;text-wrap:nowrap;line-height:1.05;letter-spacing:-.012em}",
    ".paper .top{display:flex;align-items:center;justify-content:center;gap:.46em;margin:0 0 .2em -.4em}",
    ".paper .top svg{width:1.42em;height:1.7em}.paper .top .p{fill:#17191a}.paper .top .ln{stroke:#fff}",
    ".paper .top b{font-size:2.3em}",
    ".paper p{position:relative;margin:0;display:flex;white-space:pre}",
    ".paper p.c{justify-content:center}",
    ".paper p i{flex:1;min-width:1em;margin:0 .4em;overflow:hidden;font-style:normal;opacity:.55;direction:rtl}",
    ".paper p i::before{content:'................................................'}",
    ".paper p b{font-weight:500}",
    ".paper p .v{margin-left:1.2em}.paper .em{margin-left:1.2em;filter:grayscale(1) contrast(1.5)}",
    ".paper p.own{padding-left:1.2em;margin-top:-.12em;overflow:hidden}",
    ".paper p.cut{height:calc(1.1em + var(--r,0) * .9em)}.paper p.cut::before{content:'';position:absolute;left:0;right:0;top:50%;border-top:1px dashed rgba(23,25,26,.55)}",
    ".paper p.x{align-items:baseline;font-size:2em}.paper p.x i{font:500 .5em/1 var(--m);margin:0 .7em;letter-spacing:0}.paper p.x b{font-weight:800}.paper p.tot{font-size:2.5em}",
    ".paper .dots{position:relative;display:block;margin:.5em 0 .6em;image-rendering:pixelated;image-rendering:crisp-edges;image-rendering:pixelated}",
    ".paper .bc{position:relative;margin:.9em 0 .5em;text-align:center;font-size:.86em;letter-spacing:.14em}",
    ".paper .bc svg{display:block;width:100%;height:calc(3.4em + var(--r,0) * 1.4em);margin:0 0 .25em;fill:#17191a}",
    ".desk{position:absolute;left:0;right:0;bottom:0;height:calc(var(--sab) + 136px);background:var(--paper);z-index:2}",
    ".desk::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;background:#17191a;opacity:1;transition:opacity .6s linear}.desk::after{content:'';position:absolute;left:0;right:0;top:3px;height:12px;background:linear-gradient(180deg,rgba(60,50,30,.2),rgba(60,50,30,0));transition:opacity .6s linear}",
    ".torn .desk::before,.torn .desk::after{opacity:0}",
    ".desk .cta{position:absolute;left:20px;right:20px;top:18px;width:auto;background:var(--g);color:var(--ink);opacity:0;transform:translate3d(0,10px,0);transition:opacity .25s linear,transform .5s var(--o)}.desk .cta:active{filter:brightness(.94)}",
    ".desk input{position:absolute;inset:0;width:100%;height:100%;opacity:0;font-size:60px;cursor:pointer}.lk.again{position:relative;display:flex;align-items:center;overflow:hidden}",
    ".desk .foot{bottom:calc(var(--sab) + 2px);transition-delay:.15s}.desk .foot .lk{color:rgba(23,25,26,.62)}.on>.desk>.foot{opacity:0}",
    ".on.ready>.desk>.cta{opacity:1;transform:none}.on.ready>.desk>.foot{opacity:1}.slide:not(.ready)>.desk>*{pointer-events:none}",
    ".saver{position:absolute;inset:0;z-index:5;background:#0a0c0e;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:calc(var(--sat) + 14px) 0 calc(var(--sab) + 4px);opacity:0;transition:opacity .25s linear}.saver.on{opacity:1}",
    ".saver img{flex:1 1 0;min-height:0;max-width:100%;object-fit:contain;touch-action:none;-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto}",
    ".saver p{margin:14px 24px 0;font:600 18px/1.3 var(--f);color:#f4f6f9;text-align:center}",
    ".awake{position:absolute;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:0}",
    ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}",
    // on its side: the words left, the answers right
    "@media (orientation:landscape) and (max-height:520px){",
    "  .ask:not(.push):not(.join){flex-direction:row}.ask:not(.push) .hd{flex:1 1 50%;padding-left:calc(env(safe-area-inset-left,0px) + 24px)}.ask:not(.push) .ops{flex:1 1 50%;display:flex;flex-direction:column;justify-content:stretch}.ask .op,.ops.two .op{height:auto;min-height:0;max-height:none;flex:1 1 0}",
    "  .ask.photo .ph{flex:1 1 34%}.ask.photo .hd{flex:1 1 30%}.ops.two{flex-direction:column}.slide>.G.title{font-size:48px}.slide{padding-left:calc(env(safe-area-inset-left,0px) + 26px)}.ask,.rcw{padding:0}",
    "  .ask.photo .L2 .G{white-space:normal}.ask.photo .L2 br{display:inline}.ask .bar{right:50%}.ask.push .bar{right:8px}.res .you{margin-top:calc(var(--vh) * 5);min-height:0}.res .you b{font-size:48px}",
    "  .cheer .five{margin:0;flex:1 1 60%}.rx i{font-size:calc(var(--vh) * 22)}.jn .go br{display:none}.jn .go{font-size:calc(var(--vh) * 26)}.cnt .n{font-size:calc(var(--vh) * 46)}.cnt{left:45%}",
    "  .lastp{flex-direction:row;align-items:center;gap:30px}.lastp>div{align-self:center;flex:1 1 0}",
    "  .rc{bottom:0;right:44%}.desk{left:56%;top:0;height:auto}.desk::before,.desk::after{display:none}.desk .cta{top:50%;margin-top:-50px}",
    "}",
    "@media (prefers-reduced-motion:reduce){",
    "  .slide,.pill,.screen,.list li,.op,.res .you,.mine .L,.rx i,.desk .cta{transition:opacity .3s linear!important;transition-delay:0s!important;transform:none!important}",
    "  .pill{transform:translate(-50%,0)!important}",
    "  .W i{transform:none!important;transition:none!important}.list li:not(.on){opacity:0}",
    "  .print svg{transform:none!important;transition:none!important}",
    "  .air,.ask .ph img.in,.slip .G{animation:none!important}",
    "  .tide{transition:none}.op .fl,.op .ck path{transition:none!important}",
    "}",
  ].join("\n");

  var host = null, root = null, ui = {};
  function build() {
    if (host) return;
    host = D.createElement("receipts-follow");
    var hs = host.style;
    ["position:fixed", "inset:0", "left:0", "top:0", "width:100%", "height:100%", "z-index:2147483000", "pointer-events:none", "display:block", "margin:0", "padding:0", "border:0", "background:none", "transform:none", "filter:none", "opacity:1", "visibility:visible"]
      .forEach(function (d) { var i = d.indexOf(":"); hs.setProperty(d.slice(0, i), d.slice(i + 1), "important"); });
    root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    root.innerHTML = '<style>' + CSS + '</style><div class="rf" part="layer">' +
      '<div class="screen cut" role="dialog" aria-modal="false" aria-hidden="true"><canvas class="air" aria-hidden="true" width="236" height="508"></canvas><div class="light" aria-hidden="true"></div><i class="words"></i></div>' +
      '<div class="guard" aria-hidden="true"></div>' +
      '<button type="button" class="pill" aria-live="polite"><b></b><span class="tx"></span></button>' +
      '<div class="edge" aria-hidden="true"></div></div>';
    var q = function (s) { return root.querySelector(s); };
    ui = { rf: q(".rf"), pill: q(".pill"), pillTx: q(".pill .tx"), screen: q(".screen"), air: q(".air"), light: q(".light"), edge: q(".edge"), guard: q(".guard"), words: q(".words") };
    [ui.screen, ui.guard].forEach(function (e) { e.addEventListener(W.PointerEvent ? "pointerdown" : "touchstart", function () { F.hitBefore = F.hitAt; F.hitAt = now(); }, { passive: true }); });
    ui.pill.addEventListener("click", onPill);
    ui.screen.addEventListener("click", onScreenTap);
    // nothing here scrolls, zooms or selects (the app behind it must not move); a receipt taller than the phone scrolls, and
    // the picture to save answers to a long press
    ui.screen.addEventListener("touchmove", function (e) { if (!(scr && scr.kind === "receipt") && e.cancelable) e.preventDefault(); }, { passive: false });
    ["gesturestart", "contextmenu", "selectstart", "dragstart"].forEach(function (n) { ui.screen.addEventListener(n, function (e) { if (!(e.target && e.target.closest && e.target.closest(".saver"))) e.preventDefault(); }); });
    size();
    W.addEventListener("resize", size, { passive: true });
    // the giant words and the receipt's type, ready before they are needed (the app's page already links the family)
    try {
      if (D.fonts && D.fonts.load) {
        ["italic 800 condensed 60px Archivo", "600 18px Archivo"].forEach(function (f) { D.fonts.load(f).then(refit, function () {}); });
      }
    } catch (e) {}
    attach();
    settle();
  }
  function attach() {
    if (!host || host.isConnected) return;
    (D.body || D.documentElement).appendChild(host);
  }
  var VW = 390, VH = 780;
  function size() { // the layer's real size (no vh: on an iPhone that is the page without its toolbars)
    var r = host && host.isConnected ? host.getBoundingClientRect() : null;
    VW = (r && r.width) || W.innerWidth || 390; VH = (r && r.height) || W.innerHeight || 780;
    if (ui.rf) { ui.rf.style.setProperty("--vh", VH / 100 + "px"); ui.rf.style.setProperty("--vw", VW / 100 + "px"); }
    refit();
  }
  function refit() { if (scr && scr.fit) { try { scr.fit(scr.slide); } catch (e) {} } }
  /* the browser's bars take the screen's colour (Safari and Chrome read the first theme-color that applies) */
  var themeTag = null;
  function theme(c) {
    if (c && !themeTag && D.head) { themeTag = D.createElement("meta"); themeTag.name = "theme-color"; D.head.insertBefore(themeTag, D.head.firstChild); }
    if (c && themeTag) themeTag.content = c;
    if (!c && themeTag) { themeTag.remove(); themeTag = null; }
  }
  /* giant words: every word rises into place from behind its own line (CSS .W); short sentences get a line each */
  function rise(text) {
    var t = String(text == null ? "" : text).trim(), s = t.replace(/([.!?]["”’']?)\s+/g, "$1\n").split("\n"), i = 0;
    var parts = s.every(function (x) { return x.length <= 24; }) ? s : [t];
    return '<span class="sr">' + esc(t) + '</span><span aria-hidden="true">' + parts.map(function (p) {
      return p.trim().split(/\s+/).map(function (w) { return '<span class="W"><i style="--i:' + i++ + '">' + esc(w) + "</i></span>"; }).join(" ");
    }).join("<br>") + "</span>";
  }
  /* the biggest size (px) that keeps the words inside their box: no wider than it, no taller than maxH */
  function fit(el, max, min, maxH) {
    if (!el) return;
    for (var s = Math.round(max); s >= min; s -= s > 60 ? 4 : 2) {
      el.style.fontSize = s + "px";
      if (el.scrollWidth <= el.clientWidth + s * 0.1 && (!maxH || el.offsetHeight <= maxH)) break;
    }
  }
  function fitTitle(max, wide) { return function (slide) { fit(slide.querySelector(".G.title"), Math.min(max, VW * (wide || 0.3)), 30, VH * 0.6); }; } // wide: its size at most, as a share of the screen's width
  function anim(el, frames, o) { try { return el.animate ? el.animate(frames, o) : null; } catch (e) { return null; } }
  function vibrate(p) { try { if (!D.hidden && navigator.vibrate) navigator.vibrate(p); } catch (e) {} }

  /* ------------------------------------------------------------ the app under it: what is on, how busy the person is */
  function appTop() { // where the pill goes: on the lower edge of the app's header (it has the safe area in it), else near the top
    var t = D.querySelector(".app-shell .top");
    if (t) { var r = t.getBoundingClientRect(); if (r.height > 20 && r.bottom > 0) return Math.round(r.bottom - 12) + "px"; }
    return "calc(env(safe-area-inset-top, 0px) + 10px)";
  }
  var TYPING = "input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=file]),textarea,select,[contenteditable=''],[contenteditable='true']";
  var SHEETS = ".scrim,.sheet,.lightbox,.tut,.lockscreen,[role=dialog][aria-modal=true]";
  /* in the app and in the middle of something: nothing may cover that */
  function engaged() {
    if (!F.app) return null;
    var a = D.activeElement;
    try { if (a && a !== D.body && a.matches && a.matches(TYPING)) return "typing"; } catch (e) {}
    return D.querySelector(SHEETS) ? "sheet" : null;
  }
  function busyReason() { return engaged() || (F.app ? "app" : null); }
  function onTouch(e) {
    try { var p = e.composedPath ? e.composedPath() : []; if (p.indexOf(host) >= 0) return; } catch (x) {}
    F.touchAt = now();
    wake();
  }
  ["pointerdown", "touchstart", "wheel", "keydown"].forEach(function (n) { W.addEventListener(n, onTouch, { capture: true, passive: true }); });
  D.addEventListener("focusin", function () { wake(); }, true);
  D.addEventListener("focusout", function () { setTimeout(wake, 50); }, true);
  function toApp() { // "Open the app"
    F.app = F.touchAt = now();
    note("app");
    if (scr) { leave(scr); scr = null; }
    screenOff(); paint(); wake();
  }
  function toFilm() {
    F.app = 0;
    note("film");
    try { var a = D.activeElement; if (a && a !== D.body && a.matches(TYPING)) a.blur(); } catch (e) {} // they came back: the keyboard goes
    settle(); paint(); wake();
  }

  function dockBtn(tab) {
    return D.querySelector('.dock [data-act="tab"][data-tab="' + tab + '"]') || D.querySelector('.dock-btn[data-act="tab"][data-tab="' + tab + '"]');
  }
  function onTab(tab) { var b = dockBtn(tab); return !!b && b.getAttribute("aria-current") === "true"; }
  /* the dock's tab (home | standings | penalty | profile): the app's own button, as a person would tap it */
  function tapTab(name) {
    var tab = TABS[String(name || "").toLowerCase()] || String(name || ""), b = dockBtn(tab);
    if (!b || b.getAttribute("aria-current") === "true") return !!b;
    b.click();
    note("tab", { tab: tab });
    return true;
  }
  function viewBand() { // the part of the screen between the header and the dock
    var top = 0, bottom = W.innerHeight || 800, t = D.querySelector(".app-shell .top"), d = D.querySelector(".app-shell .dock");
    if (t) top = Math.max(0, t.getBoundingClientRect().bottom);
    if (d) bottom = Math.min(bottom, d.getBoundingClientRect().top);
    return { top: top, bottom: bottom };
  }
  function postIdOf(art) {
    var b = art && art.querySelector('[data-act="react"][data-id],[data-act="comment-focus"][data-id]');
    return b ? b.getAttribute("data-id") : null;
  }
  function byMember(art, key) {
    var b = art.querySelector('.post-head [data-act="open-profile"][data-id]'), n = art.querySelector(".post-head .who-name"), id, name;
    if (!b) return false;
    id = String(b.getAttribute("data-id") || "").toLowerCase(); name = String((n || b).textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    return id === key || id === "gk_" + key || (id.length > key.length && id.slice(-key.length - 1) === "_" + key) || name === key || name.indexOf(key + " ") === 0;
  }
  function newestOf(key) { // a member's newest post in the feed (Latest: the newest first; a pinned one is an old one)
    var arts = D.querySelectorAll("article.post");
    for (var i = 0; i < arts.length; i++) {
      var id = postIdOf(arts[i]);
      if (id && byMember(arts[i], key) && !/\bpinned\b/i.test((arts[i].querySelector(".post-head .tag") || {}).textContent || "")) return { id: id, el: arts[i] };
    }
    return null;
  }
  function articleById(id) { var b = D.querySelector('article [data-act="react"][data-id="' + cssId(id) + '"]'); return b ? b.closest("article") : null; }
  /* "reveal": a member's new post, brought into view in the app under this: there when its owner opens the app, and there for
     react(). It may still be on its way (Firestore brings it live), so it is looked for during 8 s */
  function seek() {
    var s = F.seek;
    if (!s) return;
    if (now() > s.until || engaged()) { F.seek = null; return; }
    if (D.hidden) return; // the app draws nothing while the phone is away
    if (!onTab("home")) { if (!s.tabbed) { s.tabbed = true; tapTab("home"); } return; }
    var p = newestOf(s.member);
    if (!p || p.id === s.id) return;
    s.id = p.id; F.lastPost = { id: p.id, member: s.member };
    note("reveal", { id: p.id });
    if (F.app && now() - F.touchAt < 8000) return; // they are reading something else
    var r = p.el.getBoundingClientRect(), b = viewBand(), dy = r.height > b.bottom - b.top - 40 ? r.top - b.top - 56 : (r.top + r.bottom - b.top - b.bottom) / 2;
    if (Math.abs(dy) > 4) { try { W.scrollBy(0, Math.round(dy)); } catch (e) {} }
  }
  /* the real reaction, in the app, as this family member, on the hero's newest post: the app's own buttons. One per person:
     another one they had on it goes. The answer in the room counts whether this works or not */
  function react(emoji) {
    var end = now() + 4000, clicks = 0;
    (function go() {
      if (now() > end || clicks > 8 || engaged()) return note("react-lost", { emoji: emoji });
      var art = (F.lastPost && F.lastPost.member === HERO && articleById(F.lastPost.id)) || (newestOf(HERO) || {}).el;
      if (!art) { if (!onTab("home")) tapTab("home"); return setTimeout(go, 150); }
      var all = [].slice.call(art.querySelectorAll('[data-act="react"][data-emoji]')), on = all.filter(function (b) { return b.getAttribute("aria-pressed") === "true" || b.classList.contains("on"); });
      var is = function (b) { return b.getAttribute("data-emoji") === emoji; }, other = on.filter(function (b) { return !is(b); })[0], picker = art.querySelector('[data-act="react-picker"]'), open = picker && picker.getAttribute("aria-expanded") === "true";
      if (on.some(is) && !other) { if (open) picker.click(); return note("reacted", { emoji: emoji, id: postIdOf(art) }); }
      var b = other || all.filter(is)[0] || (!open && picker);
      if (!b) return setTimeout(go, 150);
      clicks++; b.click();
      setTimeout(go, 70);
    })();
  }

  /* ------------------------------------------------------------ the film's side: one screen at a time */
  var scr = null; // {kind, slide, until, clock, at, fit, q, text}
  var BASE = { cover: 1, rest: 1, wait: 1, starting: 1 }; // what stands when nothing else is on (settle())
  function until(holdMs) {
    if (holdMs === Infinity) return { until: Infinity, clock: "wall" };
    if (F.show && F.show.state === "playing") return { until: showMs() + holdMs, clock: "show" };
    return { until: now() + holdMs, clock: "wall" };
  }
  /* o: {cut: at once, wall: its time is real time (the show's clock jumps ahead when everyone has answered), cls: more
     classes, fit(slide): size its words, q: its question, air: its room, low: that room half lit, theme: its colour} */
  function showScreen(kind, html, holdMs, o) {
    build();
    o = o || {};
    var s = ui.screen, slide = D.createElement("div"), old = scr, wasOn = s.classList.contains("on");
    slide.className = "slide " + (o.cls || kind) + (o.cut ? " cut" : "");
    slide.innerHTML = html;
    if (old) leave(old, o.cut);
    s.insertBefore(slide, ui.words);
    s.classList.toggle("cut", !!o.cut);
    s.classList.toggle("low", !!o.low);
    s.setAttribute("aria-hidden", "false");
    s.classList.add("on");
    ui.rf.classList.remove("app");
    theme(o.theme || "#000000");
    air(o.q ? ASK_AIR[o.q.id] || "open" : o.air || null);
    var u = o.wall ? { until: now() + holdMs, clock: "wall" } : until(holdMs);
    scr = { kind: kind, slide: slide, until: u.until, clock: u.clock, at: now(), fit: o.fit || null, q: o.q || null, text: o.text || "" };
    refit();
    void slide.offsetWidth;
    var fell = now() - fellAt < 900 ? 900 - (now() - fellAt) : 0;
    if (o.cut) slide.classList.add("on"); else setTimeout(function () { slide.classList.add("on"); }, fell || (wasOn ? 140 : 40));
    note("screen", { kind: kind, text: scr.text || null });
    wake();
    return scr;
  }
  var fellAt = 0;
  function leave(x, cut) {
    if (x.kind === "mine" && !cut) fellAt = now();
    if (x.off) { try { x.off(); } catch (e) {} }
    if (cut) { x.slide.remove(); return; }
    x.slide.classList.add("out");
    if (x.kind !== "mine" || reduced) x.slide.classList.remove("on");
    setTimeout(function () { x.slide.remove(); }, x.kind === "mine" ? 1150 : 400);
  }
  function screenOff() {
    if (ui.screen.classList.contains("on")) guard();
    ui.screen.classList.remove("on", "cut");
    ui.screen.setAttribute("aria-hidden", "true");
    ui.rf.classList.add("app");
    theme(null);
  }
  /* someone was tapping away as the film's side went: their next taps are not for the app's buttons under it */
  function guard() {
    var t0 = now();
    ui.guard.classList.add("on");
    clearTimeout(guard.t);
    (function again() { var w = now(); if (w - t0 > 350 && (w - F.hitAt > 500 || w - t0 > 3000)) ui.guard.classList.remove("on"); else guard.t = setTimeout(again, 120); })();
  }
  /* this moment is over: back to the app for who was there, else what stands between the turns */
  function clear() {
    if (!scr) return;
    leave(scr); scr = null;
    if (F.app) screenOff(); else settle();
    paint();
  }
  /* what this phone shows when nothing else is on */
  function base() {
    var st = F.show ? F.show.state : null;
    if (F.rc && !F.rc.put && (F.mev || now() - F.bornAt > 3000)) return "receipt"; // joined just now: its lines are on their way
    if (Q && !Q.timed && !Q.picked) return "ask";
    if (!F.show && !F.room) return "cover";
    if (st === "resetting") return "starting";
    return Q && !Q.timed && Q.picked && st !== "playing" ? "wait" : "rest";
  }
  function settle() {
    if (F.app || (scr && !BASE[scr.kind])) return;
    var k = base(), me = myName(), soon = scr && scr.kind === "starting" && k === "rest" ? nextScreenIn(showMs()) : null;
    if (soon !== null && soon < 1500) return; // the film's first moment is right behind
    if (scr && scr.kind === k && !(k === "rest" && scr.who !== (F.late && !F.toldWho && !!me))) return;
    if (k === "receipt") return openReceipt(true);
    if (k === "ask") return openQ();
    if (k === "wait") return showWait();
    if (k === "cover") return void showScreen("cover", '<p class="k">Connecting</p>' + APP_LINK, Infinity, { cut: true, text: "" });
    if (k === "starting") return void showScreen("starting", '<p class="G title">' + rise("The film is starting") + "</p>", Infinity, { text: "The film is starting", air: "open", fit: fitTitle(116, 0.205) });
    var who = F.late && !F.toldWho && !!me; // came in during the film, so nobody asked: who they are, until their first turn
    showScreen("rest", (who ? whoBar() : "") + '<p class="G title">' + rise("Watch the screen") + "</p>" + APP_LINK, Infinity, { text: "Watch the screen", air: stepAir(), low: true, fit: fitTitle(116, 0.205) });
    scr.who = who;
  }
  var APP_LINK = '<div class="foot"><button type="button" class="lk" data-rf="app">Open the app</button></div>';
  function whoBar() { var n = myName(); return '<div class="bar"><span class="k">' + (n ? "You're signed in as " + esc(n) : "") + '</span><button type="button" class="lk" data-rf="who">Change</button></div>'; }
  function onScreenTap(e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-rf],[data-key]") : null, what = t && t.getAttribute("data-rf");
    if (!scr || !t) return;
    if (t.hasAttribute("data-key")) return pick(t, e);
    if (now() - scr.at < 350 || (now() - scr.at < 3000 && F.hitAt - F.hitBefore < 500 && F.hitBefore > scr.at - 900)) return; // the tail of many taps, meant for what was there before
    if (what === "app") return toApp();
    if (what === "again") return openQ();
    if (what === "who") { try { W.location.href = WHO; } catch (x) {} return; }
    if (what === "fair") { t.classList.add("done"); t.setAttribute("aria-pressed", "true"); vibrate(20); return note("fair"); }
    if (what === "back") { F.rc.put = true; return toApp(); }
    if (what === "save") return savePicture();
    if (what === "saved") { var v = scr.slide.querySelector(".saver"); if (v) v.remove(); }
  }

  /* ------------------------------------------------------------ air: the room the film plays in (stage-world.js's set:
     concrete, a wet floor, one practical light per mood), in the hand. One picture per mood, painted small before it is
     needed, in slices of a few ms, and drifting as a layer. Black and paper have none.
     f: where the wall meets the floor (0 top .. 1 bottom); amb: what bounces about; foot: [colour, height, x, width] a glow
     low on the wall; blade: [x, half width, colour] a door left ajar; win: [x, height, half width, half height, columns, rows,
     lean, colour] light through a window; up: [colour, [x...]] lamps in the floor; pool: [x, depth, size, colour] a hard lamp
     overhead. Linear light; x from the middle, in heights of the picture */
  var ASK_AIR = { promise: "open", join: "open", push: "later", cheer: "later", fake: "tension", penalty: "tension" };
  var STEP_AIR = { title: "open", create: "open", invite: "open", join: "open", family: "open", home: "later", post: "later", reacts: "later", void: "tension", vote: "tension", standings: "resolve", next: "finale" };
  function stepAir() { var d = F.run.cur != null ? F.defs[F.run.cur] : null; return (d && STEP_AIR[d.id]) || "open"; }
  var AIR = {
    open: { f: 0.5, amb: [0.0007, 0.0018, 0.0015], blade: [0.155, 0.016, [0.056, 0.098, 0.08]], foot: [[0.0015, 0.011, 0.007], 0.13, 0.12, 0.26] },
    later: { f: 0.5, amb: [0.0014, 0.001, 0.0012], win: [0.08, 0.205, 0.185, 0.125, 4, 2, 0.16, [0.2, 0.069, 0.0125]], foot: [[0.016, 0.005, 0.001], 0.1, 0.08, 0.26] },
    tension: { f: 0.5, amb: [0.001, 0.0008, 0.0013], foot: [[0.135, 0.0046, 0.0026], 0.088, -0.03, 0.17], pool: [0.03, 0.19, 0.16, [0.026, 0.028, 0.033]] },
    resolve: { f: 0.48, amb: [0.0008, 0.0022, 0.0016], win: [0.09, 0.23, 0.18, 0.14, 4, 3, -0.2, [0.12, 0.064, 0.0115]], foot: [[0.0012, 0.01, 0.006], 0.1, -0.1, 0.26] },
    finale: { f: 0.57, amb: [0.0006, 0.0014, 0.0011], foot: [[0.0008, 0.006, 0.004], 0.1, 0, 0.5], up: [[0.06, 0.22, 0.134], [-0.165, 0.18]] },
  };
  var airOn = null, airJob = null; // the mood that is on the canvas; the one being painted
  function air(name) {
    if (!ui.air) return;
    ui.airWant = AIR[name] ? name : null;
    ui.air.classList.toggle("on", !!ui.airWant && airOn === ui.airWant);
    if (ui.airWant) airPaint(name);
  }
  function airPaint(name) {
    if (airOn === name || (airJob && airJob.name === name)) return;
    var c = ui.air, g = null, job = (airJob = { name: name, p: null });
    try { g = c.getContext("2d"); job.p = studio(AIR[name], c.width, c.height); } catch (e) {}
    if (!g || !job.p) return;
    (function slice() {
      if (airJob !== job) return;
      if (!job.p.go(6)) return setTimeout(slice, 10);
      airJob = null; airOn = name;
      try { var im = g.createImageData(c.width, c.height); im.data.set(job.p.data); g.putImageData(im, 0, 0); } catch (e) { return; }
      if (ui.airWant === name) ui.air.classList.add("on");
    })();
  }
  function studio(m, w, h) { // -> {data: RGBA, go(ms): paints for that long; true when it is done}
    var D8 = new Uint8ClampedArray(w * h * 4), fy = Math.round(m.f * h), wall = new Float32Array(w * fy * 3), P = new Float32Array(4096), G = new Uint8Array(65536), seed = 97, y = 0, i;
    for (i = 0; i < 4096; i++) { seed = (seed * 16807) % 2147483647; P[i] = seed / 2147483647; }
    for (i = 0; i < 65536; i++) G[i] = Math.round(255 * Math.pow(1 - Math.exp((-i / 65536) * 4), 0.4545)); // a film's shoulder, then the screen's gamma
    function nz(u, v) {
      var xi = Math.floor(u), yi = Math.floor(v), f = u - xi, g = v - yi, a = (xi + yi * 61) & 4095, b = (a + 61) & 4095;
      f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g);
      return (P[a] * (1 - f) + P[(a + 1) & 4095] * f) * (1 - g) + (P[b] * (1 - f) + P[(b + 1) & 4095] * f) * g;
    }
    function st(a, b, x) { x = (x - a) / (b - a); return x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x); }
    function panes(p, n, so) { // across one side of the window: n panes between -1 and 1, soft at the edges and the bars
      var q = (p + 1) * 0.5 * n, k = Math.round(q);
      return st(1 + so, 1 - so, Math.abs(p)) * (k > 0 && k < n ? st(0.004, 0.012 + so * 1.1, (Math.abs(q - k) * 2) / n) : 1);
    }
    function put(o, r, g, b) { // with a grain finer than a step, so nothing bands
      var n = (Math.random() - 0.5) * 3.4;
      D8[o] = G[Math.min(65535, r * 65536) | 0] + n; D8[o + 1] = G[Math.min(65535, g * 65536) | 0] + n; D8[o + 2] = G[Math.min(65535, b * 65536) | 0] + n; D8[o + 3] = 255;
    }
    function wallRow(yy) {
      var H = (fy - yy - 0.5) / h, o = yy * w * 3, seam = 1 - 0.3 * st(0.003, 0.0008, Math.abs(H - 0.215)), top = 1 - 0.5 * st(0.28, 0.56, H), x, c, k, n;
      for (x = 0; x < w; x++, o += 3) {
        var u = (x + 0.5 - w / 2) / h, r = m.amb[0], g = m.amb[1], b = m.amb[2], d;
        c = m.foot[0]; d = (u - m.foot[2]) / m.foot[3]; k = Math.exp(-H / m.foot[1] - d * d); r += c[0] * k; g += c[1] * k; b += c[2] * k;
        if (m.win) { // the panes, mottled by the leaves outside
          var q = m.win, dx = u - q[0], dh = H - q[1], pu = (dx + q[6] * dh) / q[2], ph = (dh - q[6] * 0.5 * dx) / q[3];
          k = 0.05 * Math.exp(-(pu * pu + ph * ph) * 0.45);
          if (Math.abs(pu) < 1.2 && Math.abs(ph) < 1.2) k += panes(pu, q[4], 0.11) * panes(ph, q[5], 0.14) * (0.22 + 0.78 * st(0.3, 0.66, nz(u * 11 + 9, H * 9 + 4) * 0.72 + nz(u * 31, H * 27) * 0.28)) * (0.72 + 0.28 * pu);
          c = q[7]; r += c[0] * k; g += c[1] * k; b += c[2] * k;
        }
        if (m.blade) { c = m.blade[2]; d = Math.abs(u - m.blade[0] - H * 0.045) / m.blade[1]; k = st(1.3, 0.7, d) * (0.5 + 0.5 * st(0.5, 0, H)) + 0.05 * Math.exp(-d * 0.2); r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        if (m.up) for (c = m.up[0], n = 0; n < m.up[1].length; n++) { d = Math.abs(u - m.up[1][n]); k = d / (0.011 + H * 0.2); k = Math.exp(-k * k - H / 0.085) * 1.1 + 0.05 * Math.exp(-d / 0.07 - H / 0.16); r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        k = (0.62 + 0.42 * nz(u * 9 + 3, H * 9) + 0.2 * nz(u * 34, H * 30) + 0.12 * nz(u * 130, H * 130)) * top * seam * (1 - 0.3 * st(0.003, 0.0008, Math.min(Math.abs(u - 0.085), Math.abs(u + 0.13)))); // the concrete, its seams
        wall[o] = r * k; wall[o + 1] = g * k; wall[o + 2] = b * k;
      }
    }
    function floorRow(yy) { // the wall again, upside down in the wet: longer, softer and darker the nearer it comes
      var v = (yy - fy + 0.5) / h, z = 1 / (v + 0.035), fade = 0.62 * Math.exp(-v / 0.24), o = yy * w * 4, x, n, c, k;
      for (x = 0; x < w; x++) {
        var u = (x + 0.5 - w / 2) / h, wu = u * z * 0.16, wet = 0.3 + 0.7 * st(0.3, 0.66, nz(wu * 3.2 + 5, z * 0.5) * 0.65 + nz(wu * 9, z * 1.3) * 0.35), grit = 0.6 + 0.8 * nz(wu * 60, z * 46);
        var rip = (nz(wu * 5, z * 5.5) - 0.5) * 0.62 + (nz(wu * 15 + 3, z * 15) - 0.5) * 0.38, sx = x + rip * h * (0.004 + v * 0.05), r = 0, g = 0, b = 0;
        for (n = 0; n < 5; n++) {
          var sy = clamp(fy - 1 - Math.round((v * (0.74 + n * 0.13) + rip * (0.006 + v * 0.4)) * h), 0, fy - 1), xi = clamp((sx + (n - 2) * v * h * 0.035) | 0, 0, w - 1);
          k = (sy * w + xi) * 3; r += wall[k]; g += wall[k + 1]; b += wall[k + 2];
        }
        k = (fade * wet) / 5; r = r * k + m.amb[0] * 0.16; g = g * k + m.amb[1] * 0.16; b = b * k + m.amb[2] * 0.16;
        if (m.blade) { c = m.blade[2]; k = st(1.5, 0.5, Math.abs(u - m.blade[0] + v * 1.25) / (m.blade[1] * (0.55 + v * 2.2))) * 0.16 * grit * Math.exp(-v / 0.2); r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        if (m.pool) { c = m.pool[3]; var ex = (u - m.pool[0]) / m.pool[2], ey = (v - m.pool[1]) / (m.pool[2] * 0.36), e = Math.sqrt(ex * ex + ey * ey); k = (st(1.22, 0.74, e) * 0.8 + 0.14 * Math.exp(-e * e * 0.4)) * grit * (0.55 + 0.45 * wet); r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        put(o + x * 4, r, g, b);
      }
    }
    function row(yy) {
      if (yy >= fy) return floorRow(yy);
      wallRow(yy);
      for (var x = 0, o = yy * w; x < w; x++) put((o + x) * 4, wall[(o + x) * 3], wall[(o + x) * 3 + 1], wall[(o + x) * 3 + 2]);
    }
    return { data: D8, go: function (ms) { var t0 = now(); while (y < h) { row(y++); if ((y & 3) === 0 && now() - t0 >= ms) break; } return y >= h; } };
  }

  /* ------------------------------------------------------------ light: the whole phone, in time with the score */
  var lit = null; // {due, total, a: the running animation}
  function pulseFrames(n) { // in fast, out slow; the first is the brightest
    var f = [{ opacity: 0, offset: 0, easing: "cubic-bezier(.2,.6,.3,1)" }];
    for (var i = 0; i < n; i++) {
      f.push({ opacity: i ? 0.86 - Math.min(3, i) * 0.06 : 1, offset: (i + 0.13) / n, easing: "cubic-bezier(.3,.05,.45,1)" });
      f.push({ opacity: i < n - 1 ? 0.05 : 0, offset: (i + 1) / n, easing: "cubic-bezier(.2,.6,.3,1)" });
    }
    return f;
  }
  function lightOff() { if (lit) { try { lit.a.cancel(); } catch (e) {} lit = null; } if (ui.rf) ui.rf.classList.remove("lit"); }
  function light(beats, late, due, weeks) {
    var n = clamp(Math.ceil((Number(beats) || 2) / 2), 1, 12), total = n * PULSE_MS;
    if (reduced || F.app || late > total - 300) return note("skip", { type: "light", late: Math.round(late) });
    lightOff();
    if (!scr || BASE[scr.kind]) { showScreen("lamp", weeks ? '<p class="G wk"><span>Week</span><b class="G"></b></p>' : "", total - late, { cut: true, air: stepAir(), text: weeks ? "weeks" : "" }); if (weeks) countWeeks(scr, total, due, weeks); }
    var a = anim(ui.light, pulseFrames(n), { duration: total, fill: "none" });
    if (!a) return;
    lit = { due: due, total: total, a: a };
    a.currentTime = Math.max(0, late);
    a.onfinish = function () { if (lit && lit.a === a) lightOff(); };
    ui.rf.classList.add("lit");
    note("light", { pulses: n, late: Math.round(late) });
  }
  /* the weeks as they fly past on the big screen: each lands on the beat as there, two beats a week while there is time, then one */
  function countWeeks(me, total, due, weeks) {
    var el = me.slide.querySelector("b"), beats = Math.max(1, Math.floor((total + 60) / 500)), two = clamp(beats - weeks, 0, weeks), on = 0;
    (function step() {
      if (scr !== me) return;
      var t = showMs() - due, k = 1, at = 0, next = 0;
      for (var i = 0, b = 0; i < weeks; i++) { at = Math.min(b * 500, total - 300); if (t >= at) { k = i + 1; next = 0; } else if (!next) next = at; b += i < two ? 2 : 1; }
      if (k !== on) { on = k; el.textContent = k; anim(el, [{ transform: "scale(1.14)", opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 240, easing: "cubic-bezier(.16,.84,.24,1)" }); }
      if (next) setTimeout(step, F.show && F.show.state === "playing" ? Math.max(8, next - t) : 250);
    })();
  }
  function lightSync() { // paused with the film, and back on its beat when it goes on
    if (!lit) return;
    var t = showMs() - lit.due, a = lit.a;
    if (t < -50 || t > lit.total) return lightOff();
    try { if (!(F.show && F.show.state === "playing")) a.pause(); else { if (a.playState === "paused") a.play(); if (Math.abs((a.currentTime || 0) - t) > 40) a.currentTime = Math.max(0, t); } } catch (e) {}
  }
  function bloom(k) { if (!reduced && !lit) anim(ui.light, [{ opacity: 0, easing: "ease-out" }, { opacity: k, offset: 0.16, easing: "cubic-bezier(.3,.05,.45,1)" }, { opacity: 0 }], { duration: 800 }); }
  function flash() { // a question has arrived: the tone is the stage's, this is the phone's half of it
    anim(ui.edge, [{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.22, easing: "cubic-bezier(.3,0,.5,1)" }, { opacity: 0 }], { duration: reduced ? 900 : 620 });
    vibrate(30);
    note("flash");
  }

  /* ------------------------------------------------------------ the questions: this phone's turn
     Q = the question open in the room: {id, ask, taps: is it "push", one: one tap and done, timed, live, liveAt, picked, sure:
     what the server has, endAt, total, held, leadHeld, leftHeld, full: on the screen, n/mine: taps counted here, pend: taps
     not sent yet} */
  var Q = null;
  function play(body) {
    if (!W.fetch) return Promise.reject(new Error("no fetch"));
    return W.fetch(PLAY, { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { if (j && j.me) onMe(j.me); if (!r.ok || !j || j.ok === false) throw new Error(String(r.status)); return j; }); });
  }
  function onRoom(v) {
    if (!v || typeof v !== "object") return;
    build();
    var first = !F.room, was = F.room, a = v.ask && typeof v.ask === "object" && v.ask.id ? v.ask : null, s = curStep();
    F.room = v;
    if (a) learn(a.id, a);
    Object.keys(v.results && typeof v.results === "object" ? v.results : {}).forEach(function (id) { // "room:<question>" cues: its answers just closed
      if (was && was.results && was.results[id]) return;
      if (s && s.rooms[id] == null) { s.rooms[id] = first ? -Infinity : showMs(); note("room-closed", { id: id, outcome: v.results[id] && v.results[id].outcome }); }
    });
    if (Q && (!a || a.id !== Q.id || Math.abs((num(a.openedAt) || 0) - (num(Q.ask.openedAt) || 0)) > 500)) askOver(resultOf(Q.id));
    if (a && !Q) askNew(a, first); else if (a) askSame(a);
    if (scr && scr.kind === "wait") paintWait();
    moment(); settle(); paint(); tick(); wake();
  }
  function onMe(me) {
    if (!me || typeof me !== "object") return;
    F.mev = me;
    if (num(me.points) && !(me.moment && me.moment.stage === "reset")) F.score = { points: num(me.points), rank: num(me.rank), of: num(me.of) || 0 };
    if (Q) {
      var mine = myAnswer(Q.id);
      if (mine && !Q.picked) { // answered before (a page that reloaded)
        Q.picked = Q.sure = mine;
        if (!Q.timed && Q.full) { Q.full = false; showWait(); } else paintQ();
      } else if (mine && mine === Q.picked) { Q.sure = mine; paintQ(); }
      if (Q.taps) paintEarned();
    }
    if (scr && scr.late) scr.late();
    moment(); paint(); wake();
  }
  var leftQ = function () { return !Q || !Q.timed ? Infinity : Q.held ? Q.leftHeld : Q.live ? Q.endAt - now() : Q.total || 1e4; };
  function clockQ(a) {
    var left = num(a.left), lead = a.live === false ? Math.max(0, num(a.lead) || 0) : 0, held = !!a.held;
    Q.timed = left !== null || num(a.closesAt) !== null;
    if (a.live !== false) goLive(); else if (!Q.live) { Q.liveAt = now() + lead; clearTimeout(Q.liveT); if (!held) { var q = Q; Q.liveT = setTimeout(function () { if (Q === q && !q.held) goLive(); }, lead); } }
    if (left === null) left = num(a.closesAt) !== null ? Math.max(0, num(a.closesAt) - serverNow()) : 0;
    if (!Q.total) Q.total = Math.max(left, num(a.closesAt) !== null ? num(a.closesAt) - (num(a.liveAt) || num(a.openedAt) || 0) : 0);
    var moved = Q.held !== held || !Q.endAt || Math.abs(leftQ() - left) > 250;
    if (!Q.timed || !moved) return;
    Q.held = held; Q.leftHeld = left;
    if (Q.live) Q.endAt = now() + left;
    if (Q.up && left > 300) { Q.up = false; if (Q.full) { scr.slide.classList.remove("up"); paintQ(); } }
    paintHeld(); runBar();
  }
  function goLive() { // it can be answered now: the colour comes, the clock runs
    if (Q.live) return;
    Q.live = true;
    if (!Q.endAt && Q.timed) Q.endAt = now() + (Q.total || 0);
    if (!Q.full) return;
    scr.slide.classList.remove("pre");
    note("live", { id: Q.id });
    runBar(); qTick();
  }
  function askNew(a, join) {
    Q = { id: String(a.id), ask: a, taps: a.kind === "taps", one: a.id === "join" || !!a.react, timed: false, live: false, liveAt: 0, picked: myAnswer(a.id), sure: null, endAt: 0, total: 0, held: false, leftHeld: 0, full: false, mine: 0, pend: 0, level: 0 };
    Q.sure = Q.picked;
    clockQ(a);
    note("ask", { id: Q.id, timed: Q.timed, live: Q.live, left: num(a.left) });
    if (!Q.timed) { // the goal: no flash, no hurry. Joining: what this phone answered before may be right behind
      if (!Q.picked && !join) settle();
      else if (!Q.picked) { var q = Q; setTimeout(function () { if (Q === q && !q.picked) settle(); }, F.mev ? 0 : 160); }
      return;
    }
    if (Q.live && leftQ() < 900) return; // as good as over
    F.after = null; F.toldWho = true;
    flash();
    if (!engaged()) openQ();
  }
  function askSame(a) {
    var was = Q.ask;
    Q.ask = a;
    clockQ(a);
    if (Q.taps && (num(a.level) !== num(was.level) || a.ready !== was.ready || a.full !== was.full)) tide();
  }
  function openQ() {
    if (!Q || (scr && scr.q === Q)) return;
    var a = Q.ask, q = Q, kind = Q.taps ? " push" : a.photo ? " photo" : a.react ? " cheer" : Q.id === "join" ? " join" : "";
    try { var el = D.activeElement; if (el && el !== D.body && el.matches && el.matches(TYPING)) el.blur(); } catch (e) {} // they opened it: the keyboard goes
    Q.full = true;
    showScreen("ask", askHtml(a), Infinity, { cut: Q.timed, q: Q, text: a.title, fit: fitAsk, cls: "ask" + kind + (Q.timed ? "" : " free") + (Q.live ? "" : " pre") });
    var sl = scr.slide;
    if (Q.taps) { bindPush(sl); ui.rf.classList.add("pushing"); }
    var im = sl.querySelector(".ph img");
    if (im) {
      im.onload = function () { im.classList.add("in"); };
      im.onerror = function () { sl.classList.remove("photo"); sl.querySelector(".ph").remove(); refit(); };
      im.src = PHOTO + encodeURIComponent(String(a.photo));
    }
    q.timer = setInterval(qTick, 100);
    scr.off = function () { clearInterval(q.timer); q.full = false; ui.rf.classList.remove("pushing"); };
    runBar(); qTick(); paintQ(); paintHeld(); tide();
  }
  function askHtml(a) {
    var ops = Array.isArray(a.options) ? a.options : [], cd = '<div class="cd"><i></i></div>', title = esc(a.title);
    if (Q.id === "join") { // the one button there is
      return '<div class="alone L2"><p class="G title">' + breaks(wordsOf("join", "done")) + '</p><p class="sub"></p></div><button type="button" class="jn" data-key="' + esc(ops[0] && ops[0].key) + '"><span class="G inv">' + title + '</span><span class="G go">' + esc(ops[0] && ops[0].text).replace(/ (?=\S+ \S+$)/, " <br>") + "</span></button>" + cd;
    }
    var bar = Q.timed ? '<div class="bar"><span class="k">Your turn</span><span class="G sec" aria-hidden="true"></span></div>' : whoBar();
    if (a.react) {
      return cd + bar + '<div class="hd"><h2 class="G">' + rise(a.title) + '</h2></div><div class="alone L2"><p class="G title">Watch the screen</p><p class="sub"></p></div><div class="five" role="group" aria-label="' + title + '">' + ops.map(function (o, i) {
        return '<button type="button" class="rx" data-key="' + esc(o.key) + '" aria-label="' + esc(o.key) + '"><i style="--i:' + i + '">' + esc(o.text) + "</i></button>";
      }).join("") + "</div>";
    }
    var l1 = '<div class="L1"><h2 class="G">' + rise(a.title) + "</h2>", sub = a.sub ? '<p class="sub2">' + esc(a.sub) + "</p>" : "";
    if (Q.taps) {
      var rips = "";
      for (var i = 0; i < 14; i++) rips += '<div class="rip"></div>';
      return '<div class="tide"><b></b><u>The room</u></div>' + rips + cd + bar + '<div class="hd"><div class="tt">' + l1 + sub + "</div></div></div>" +
        '<div class="cnt"><span class="G n w">Tap</span><span class="e">anywhere on the screen</span></div><button type="button" class="sr" data-tap="1">Tap</button>';
    }
    var words = '<div class="tt">' + (a.photo && a.sub ? l1.replace('<h2', sub + "<h2") + "</div>" : l1 + sub + "</div>") + // under a photo, its caption first
      '<div class="L2" aria-live="polite">' + (a.photo ? '<p class="sub2"></p>' : "") + '<h2 class="G">Answer saved</h2>' + (a.photo ? "" : '<p class="sub2"></p>') + "</div></div>";
    return cd + bar + (a.photo ? '<div class="ph"><img alt="" draggable="false"></div>' : "") + '<div class="hd">' + words + "</div>" +
      '<div class="ops' + (ops.length === 2 ? " two" : "") + '" role="group" aria-label="' + title + '">' + ops.map(function (o, i) {
        return '<button type="button" class="op" data-key="' + esc(o.key) + '" aria-pressed="false" style="--i:' + i + '"><b class="fl"></b><span>' + esc(optShort(Q.id, o.key) || o.text) + '</span><b class="ck">' + CHECK + "</b></button>";
      }).join("") + "</div>";
  }
  function breaks(t) { return esc(t).replace(/([.!?]) (?=\S)/g, "$1<br>"); } // a line for each sentence
  function fitAsk(slide) {
    var hd = slide.querySelector(".hd"), g = slide.querySelector(".hd .G"), s = slide.querySelector(".L1 .sub2"), g2 = slide.querySelector(".L2 .G"), is = function (c) { return slide.classList.contains(c); }, photo = is("photo"), wide = VW > VH;
    if (is("join")) { fit(slide.querySelector(".go"), Math.min(VW * 0.46, VH * 0.34, 210), 34); fit(g2, Math.min(92, VW * 0.2), 30); return; }
    if (is("cheer")) { fit(g, Math.min(92, VH * (wide ? 0.24 : 0.115)), 34); fit(g2, Math.min(116, VW * 0.205), 30); return; }
    if (!hd || !g) return;
    var cs = getComputedStyle(hd), room = is("push") ? VH * 0.3 : photo ? VH * 0.14 : hd.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - (s ? s.offsetHeight + 14 : 0);
    fit(g, photo ? 74 : is("push") ? 62 : Math.min(84, VW * 0.18), 28, room);
    if (g2) fit(g2, photo ? 66 : Math.min(84, VW * 0.18), 26, photo && !wide ? 0 : room);
    slide.querySelectorAll(".op span").forEach(function (x) { x.style.fontSize = ""; });
    slide.querySelectorAll(".op").forEach(function (o) { var x = o.querySelector("span"); if (x.scrollWidth > x.clientWidth + 2 || x.offsetHeight > o.clientHeight - 8) fit(x, slide.querySelector(".ops.two") ? 54 : 30, 18, o.clientHeight - 8); });
  }
  function runBar() {
    var i = Q && Q.full && scr.slide.querySelector(".cd i");
    if (!i || !Q.timed) return;
    if (Q.bar) { try { Q.bar.cancel(); } catch (e) {} Q.bar = null; }
    var l = Math.max(0, leftQ()), f = "scaleX(" + clamp(l / (Q.total || l || 1), 0, 1).toFixed(4) + ")";
    i.style.transform = f;
    if (Q.live && !Q.held && l > 0) Q.bar = anim(i, [{ transform: f }, { transform: "scaleX(0)" }], { duration: l, fill: "forwards" });
  }
  function paintHeld() { var k = Q && Q.full && Q.timed && scr.slide.querySelector(".bar .k"); if (k) k.textContent = Q.held ? "Paused" : "Your turn"; }
  function qTick() {
    if (!Q || !Q.full || !Q.timed || !Q.live) return;
    var l = leftQ(), el = scr.slide.querySelector(".sec"), n = String(Math.max(0, Math.ceil(l / 1000)));
    if (el && el.textContent !== n) el.textContent = n;
    if (Q.taps && l < TAP_BATCH_MS) flush();
    if (l < -300 && !Q.up && !Q.held) timeUp();
    if (l < overdue()) askOver(null);
  }
  var overdue = function () { return F.conn === "open" ? -14000 : -2500; }; // how long past its time a question may stand: the film closes it (a little later when a step runs late); with the stream gone nobody will
  function timeUp() {
    Q.up = true;
    var sl = scr.slide, g = sl.querySelector(".L2 .G"), t = sl.querySelector(".L2 .sub2");
    sl.classList.add("up");
    if (Q.taps) { flush(); if (!Q.hold) { sl.querySelector(".L1 .G").innerHTML = rise("Time's up"); refit(); } }
    else if (!Q.picked && Q.one) { Q.full && clear(); }
    else if (!Q.picked) { sl.classList.add("locked"); g.textContent = "Time's up"; if (t) t.textContent = ""; refit(); }
    note("time-up", { id: Q.id });
  }
  /* an answer: lit at once, then confirmed by the POST; another one until the question closes (join and cheer: one tap) */
  function pick(btn, e) {
    var key = btn.getAttribute("data-key");
    if (!Q || !scr || scr.q !== Q || Q.taps || !Q.live || now() - scr.at < 220 || leftQ() <= -300 || Q.up || (Q.one && Q.picked)) return; // not a tap that was on its way to something else
    var r = btn.getBoundingClientRect(), x = e && e.clientX ? e.clientX - r.left : r.width / 2, y = e && e.clientY ? e.clientY - r.top : r.height / 2;
    if (!Q.one) flood(btn, x, y, r);
    if (key === Q.picked && key === Q.sure) return;
    Q.picked = key; Q.fail = false;
    vibrate(12);
    note("answer", { id: Q.id, key: key });
    if (Q.one) { btn.classList.add("sel"); goUp(btn); }
    paintQ();
    send(Q, key, 0);
    if (Q.ask.react) { var mine = optText(Q.id, key); setTimeout(function () { react(mine); }, reduced ? 0 : 560); } // after its flight: the app draws its feed again
    if (!Q.timed) { var q = Q; clearTimeout(q.go); q.go = setTimeout(function () { if (scr && scr.q === q && q.picked) { scr.off(); showWait(); } }, 780); }
  }
  /* join, cheer: what was tapped leaves over the top of the phone, for the big screen */
  function goUp(btn) {
    var el = btn.querySelector("i") || btn, r = el.getBoundingClientRect(), o = { duration: 560, easing: "cubic-bezier(.55,-.12,.75,.4)", fill: "forwards" };
    if (el === btn) { o.easing = "cubic-bezier(.5,0,.75,.4)"; anim(el, [{ transform: "none" }, { transform: "translate3d(0,-150%,0)" }], o); }
    else anim(el, [{ transform: "none" }, { transform: "scale(1.25)", offset: 0.22, easing: "cubic-bezier(.5,0,.85,.5)" }, { transform: "translate3d(0," + -Math.round(r.bottom + 60) + "px,0) scale(1.5)" }], o);
    if (reduced || !el.animate) el.style.visibility = "hidden";
  }
  function flood(btn, x, y, r) {
    var f = btn.querySelector(".fl"), far = Math.max(Math.hypot(x, y), Math.hypot(r.width - x, y), Math.hypot(x, r.height - y), Math.hypot(r.width - x, r.height - y));
    var k = "scale(" + (far / 20 + 0.3).toFixed(2) + ")";
    f.style.left = x + "px"; f.style.top = y + "px"; f.style.opacity = "1"; f.style.transform = k;
    if (!reduced) anim(f, [{ transform: "scale(.4)" }, { transform: k }], { duration: 420, easing: "cubic-bezier(.16,.84,.3,1)" });
  }
  function send(q, key, tries) {
    play({ do: "answer", id: q.id, key: key }).then(function () { if (q.picked === key) { q.sure = key; if (Q === q) paintQ(); } }).catch(function () {
      if (Q !== q || q.picked !== key) return;
      if (tries < 2) { setTimeout(function () { if (Q === q && q.picked === key) send(q, key, tries + 1); }, 350); return; }
      q.picked = q.sure; q.fail = true;
      note("answer-lost", { id: q.id, key: key });
      clearTimeout(q.go);
      if (q.one && q.full) { leave(scr, true); scr = null; openQ(); } // its button comes back
      else if (scr && scr.kind === "wait") { leave(scr, true); scr = null; openQ(); }
      paintQ();
    });
  }
  function paintQ() {
    if (!Q || !Q.full || Q.taps) return;
    var sl = scr.slide, on = Q.picked, p = Q.sure && Q.sure === on ? myPoints(Q.id) : 0;
    sl.classList.toggle("locked", (!!on && Q.timed) || !!Q.up);
    if (Q.one) { // gone up; what it was worth, once the room has it
      if (p) sl.querySelector(".L2 .sub").innerHTML = "<em>+" + p + "</em>";
      return;
    }
    sl.querySelectorAll(".op").forEach(function (b) {
      var mine = b.getAttribute("data-key") === on;
      b.classList.toggle("sel", mine);
      b.setAttribute("aria-pressed", mine ? "true" : "false");
      var f = b.querySelector(".fl");
      if (mine && f.style.opacity !== "1") { var r = b.getBoundingClientRect(); flood(b, r.width / 2, r.height / 2, r); }
      if (!mine && f.style.opacity === "1") { anim(f, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 }); f.style.opacity = "0"; }
    });
    var s1 = sl.querySelector(".L1 .sub2"), s2 = sl.querySelector(".L2 .sub2");
    if (Q.fail && s1) s1.textContent = "That wasn't sent. Tap again.";
    // the points, once the room has counted the answer; whether it was the right one is for the reveal
    if (s2 && on) s2.innerHTML = (p ? "<em>+" + p + "</em> " : "") + (Q.ask.photo ? (p ? "for answering" : "") : "You can change it until time's up");
  }

  /* push: every finger is light where it lands, and a tap */
  function bindPush(slide) {
    var rips = slide.querySelectorAll(".rip"), k = 0, els = { n: slide.querySelector(".cnt .n"), e: slide.querySelector(".cnt .e") }, q = Q, due = 0, punch = null, stamps = [];
    q.els = els;
    function draw() {
      due = 0;
      els.n.classList.remove("w");
      els.n.textContent = String(q.mine);
      if (q.mine === 100 || q.mine === 1) els.n.style.fontSize = q.mine === 100 ? "calc(var(--vh) * 29)" : "";
      if (!reduced) { if (punch) punch.cancel(); punch = anim(els.n, [{ transform: "scale(1.07)" }, { transform: "scale(1)" }], { duration: 170, easing: "cubic-bezier(.2,.7,.3,1)" }); }
    }
    function hit(x, y) {
      if (Q !== q || q.held || !q.live || leftQ() <= 0) return;
      var t = now();
      if (!reduced) {
        var r = rips[k++ % rips.length], at = "translate3d(" + x + "px," + y + "px,0) ";
        if (r.a) r.a.cancel();
        r.a = anim(r, [{ transform: at + "scale(.22)", opacity: 1, easing: "cubic-bezier(.12,.7,.3,1)" }, { transform: at + "scale(1.9)", opacity: 0 }], { duration: 640 });
      }
      while (stamps.length && t - stamps[0] >= 1000) stamps.shift();
      if (stamps.length >= TAP_RATE) return; // the room counts this many a second: so does the number
      stamps.push(t);
      q.mine++; q.pend++;
      if (navigator.vibrate) vibrate(8);
      if (!due) due = W.requestAnimationFrame ? W.requestAnimationFrame(draw) : setTimeout(draw, 16);
      if (!q.sendT) { var since = t - (q.sentAt || 0); q.sendT = setTimeout(flush, since >= TAP_BATCH_MS ? 0 : TAP_BATCH_MS - since); }
    }
    if (q.mine) draw(); // opened again (they were in the app)
    if (W.PointerEvent) slide.addEventListener("pointerdown", function (e) { if (e.pointerType === "mouse" && e.button > 0) return; hit(e.clientX, e.clientY); });
    else slide.addEventListener("touchstart", function (e) { for (var i = 0; i < e.changedTouches.length; i++) hit(e.changedTouches[i].clientX, e.changedTouches[i].clientY); });
    slide.addEventListener("touchstart", function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false }); // no double-tap zoom, no callout, no click after
    slide.querySelector("[data-tap]").addEventListener("click", function (e) { if (!e.clientX && !e.clientY) hit(VW / 2, VH * 0.7); }); // a keyboard or a screen reader
  }
  function flush() {
    var q = Q;
    if (!q || !q.taps) return;
    clearTimeout(q.sendT); q.sendT = 0;
    if (!q.pend || (q.out || 0) > 2) { if (q.pend) q.sendT = setTimeout(flush, TAP_BATCH_MS); return; }
    var n = Math.min(TAP_MAX, q.pend);
    q.pend -= n; q.out = (q.out || 0) + 1; q.sentAt = now();
    play({ do: "tap", n: n }).catch(function () { if (Q === q) q.pend = Math.min(TAP_MAX * 2, q.pend + n); }).then(function () { q.out--; if (Q === q && q.pend && !q.sendT) q.sendT = setTimeout(flush, TAP_BATCH_MS); });
  }
  /* the room's light rises behind the count: taps against the target, no help from the clock. Full before the film is ready
     for it: "Keep tapping", all green */
  function tide() {
    if (!Q || !Q.taps || !Q.full) return;
    var a = Q.ask, lv = clamp(num(a.level) || 0, 0, 1), el = scr.slide.querySelector(".tide"), hold = !Q.up && (a.full || lv >= 1) && a.ready === false;
    el.style.transform = "translate3d(0," + (hold ? 0 : 96 - lv * 90).toFixed(2) + "%,0)";
    el.classList.toggle("full", hold);
    el.classList.toggle("high", lv > 0.56); // up among the words
    if (hold && !Q.hold) { Q.hold = true; scr.slide.querySelector(".L1 .G").innerHTML = rise(wordsOf("push", "hold")); refit(); bloom(0.5); note("together"); }
  }
  function paintEarned() {
    if (!Q || !Q.els || !Q.mine) return;
    var p = myPoints(Q.id);
    if (Q.earned !== p) { Q.earned = p; Q.els.e.innerHTML = p ? "<b>+" + p + "</b> " + (p === 1 ? "point" : "points") : "taps"; }
  }
  /* it closed. How the room decided is the big screen's to say; what is this phone's own comes a moment later, when it has
     been seen there. The ballot says nothing at all here: the film still has to say it */
  var RESULT_IN = { push: 0, fake: 1400 };
  function askOver(r) {
    var q = Q;
    if (!q) return;
    if (q.taps && q.pend) flush();
    Q = null;
    clearInterval(q.timer); clearTimeout(q.go); clearTimeout(q.liveT);
    note("ask-over", { id: q.id, picked: q.picked, outcome: r && r.outcome });
    var mine = q.picked || q.mine, shown = scr && scr.q === q;
    if (r && mine && RESULT_IN[q.id] != null && !engaged()) {
      F.after = { q: q, r: r, at: now() + RESULT_IN[q.id] };
      if (!RESULT_IN[q.id]) return showResult();
    }
    if (shown && q.id === "promise" && F.show && F.show.state === "playing" && q.picked) return; // its own cue takes it from here ("mine")
    if (shown) clear();
  }
  function showResult() {
    var q = F.after.q, r = F.after.r, out = String(r.outcome || "none"), kick = "", what = "", you = "", total = num(r.total) || 0;
    F.after = null;
    if (engaged()) return;
    if (q.taps) { what = resolve(out === "made" ? wordsOf("push", "made") : wordsOf("push", "short")); kick = out === "made" ? "The room" : num(r.target) ? total + " of " + num(r.target) : ""; }
    else {
      var right = r.correct != null ? r.correct : "fake", n = r.counts && num(r.counts[out]), words = optText(q.id, out).toLowerCase();
      what = q.picked === right ? "Correct" : "Incorrect";
      kick = out === "tie" ? "The room is split" : "The room: " + (total < 5 ? n + " of " + total : (r.pct && num(r.pct[out])) + "%") + " " + words;
    }
    showScreen("result", '<p class="k">' + esc(kick) + '</p><p class="G what">' + rise(what) + '</p><p class="you"><span></span><b class="G"></b></p>', RESULT_MS, { cut: true, wall: true, air: ASK_AIR[q.id], cls: "res", text: what, fit: function (s) { fit(s.querySelector(".what"), Math.min(104, VW * 0.25), 30, VH * 0.46); } });
    var sl = scr.slide;
    scr.late = function () { // the points may be right behind
      var p = myPoints(q.id), n = q.taps ? Math.max(num(F.mev && F.mev.taps) || 0, 0) || q.mine : 0;
      sl.querySelector(".you span").textContent = q.taps ? "You: " + n : "";
      sl.querySelector(".you b").textContent = p ? "+" + p : "";
    };
    scr.late();
  }

  /* ------------------------------------------------------------ the goal (the question "promise"): set, and let go */
  function showWait() {
    showScreen("wait", whoBar() + '<p class="k">Your goal</p><p class="G title">' + rise(myPromise()) + '</p><p class="sub"></p>' +
      '<div class="foot"><button type="button" class="lk" data-rf="app">Open the app</button><button type="button" class="lk" data-rf="again">Change goal</button></div>', Infinity, { text: "Your goal", air: "open", fit: fitTitle(116) });
    paintWait();
  }
  function paintWait() {
    var n = num(F.room && F.room.ask && F.room.ask.total) || 0;
    scr.slide.querySelector(".sub").innerHTML = "Saved. No points yet.<br>" + (n > 1 ? n + " people have answered." : "The film plays on the big screen.");
  }
  /* the film opens on the room's goals: this phone shows its own, and lets it go when the big screen does */
  function showMine(holdMs) {
    var text = myPromise();
    if (!text || holdMs < 500 || F.app) return;
    showScreen("mine", '<p class="k">Your goal</p><p class="G title"><span class="sr">' + esc(text) + '</span><span aria-hidden="true">' + letters(text) + "</span></p>", holdMs, { text: text, fit: fitTitle(112) });
  }
  function letters(text) { // each letter can fall on its own (CSS .mine.out)
    var i = 0, seed = 7, rnd = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    return text.split(/\s+/).map(function (w) {
      return '<span class="W"><i style="--i:' + i + '"><span style="white-space:nowrap">' + w.split("").map(function (c) { i++; return '<span class="L" style="--d:' + Math.round(rnd() * 240) + ";--x:" + Math.round((rnd() - 0.5) * 70) + ";--y:" + Math.round(90 + rnd() * 260) + ";--r:" + Math.round((rnd() - 0.5) * 80) + '">' + esc(c) + "</span>"; }).join("") + "</span></i></span>";
    }).join(" ");
  }

  /* ------------------------------------------------------------ the penalty, the rank, last place */
  function showSlip(ev, holdMs) {
    if (F.app) return;
    var id = ev.ask || "penalty", out = outcomeOf(id), mine = myAnswer(id), text = resolve(ev.text) || optShort(id, out), p = myPoints(id);
    if (!text) return note("skip", { type: "slip" });
    showScreen("slip", '<p class="t"><span>PENALTY</span><span>' + stamp().time + '</span></p><p class="G title">' + esc(text) + '</p><p class="b">' + (mine ? "<span>" + (mine === out ? "YOUR PICK" : "NOT YOUR PICK") + "</span>" + (p ? "<span>+" + p + "</span>" : "") : "") + "</p>",
      holdMs, { cut: true, theme: PAPER, text: text, fit: fitTitle(104, 0.215) });
    vibrate(40);
  }
  function showRank(holdMs) {
    var s = F.score;
    if (F.app || !s || !s.rank) return note("skip", { type: "rank" });
    showScreen("rank", '<p class="k">Your place</p><p class="G big"><span>' + s.rank + "</span><sup>" + ord(s.rank) + '</sup></p><p class="G of">' + (s.of > 1 ? "of " + Math.max(s.of, s.rank) + ", " : "") + plural(s.points, "point") + "</p>", holdMs, { cut: true, air: "resolve", text: s.rank + ord(s.rank) + " of " + s.of });
    bloom(0.5);
  }
  /* the room's "last" moment: dark (every phone, black) -> lit (one of them white, the others read that it isn't them) -> reset (the points
     roll to 0) -> null. Which one, only that phone is told (MeView.moment.you). It stays white to the end */
  var MOMENT = { dark: 1, lastp: 1, others: 1, reset: 1 };
  function moment() {
    var r = F.room && F.room.moment, m = F.mev && F.mev.moment, st = (r && r.stage) || null, you = !!(m && m.you), k = scr && scr.kind, w = (F.cues && F.cues.room && F.cues.room.last) || {};
    var say = function (x) { return w[x] || SAY.last[x]; };
    if (st !== F.moStage) { F.moStage = st; F.moAt = now(); }
    if (!st) { if (MOMENT[k]) clear(); return; }
    if (engaged() || (Q && Q.full)) return;
    if (st === "dark") { if (k !== "dark") showScreen("dark", "", Infinity, { cut: true }); return; }
    if (k === "lastp") return;
    if (st === "lit" && you) {
      showScreen("lastp", '<div><p class="G l1">' + esc(say("title")) + '</p></div><div><p class="l2">' + esc(say("sub")) + '</p><p class="G l3">' + esc((F.mev && F.mev.penalty) || SAY.task) + '</p><button type="button" class="cta" data-rf="fair" aria-pressed="false">' + CHECK + "<span>" + esc(say("button")) + "</span></button></div>", Infinity, { cut: true, theme: "#ffffff", text: say("title") });
      vibrate([60, 60, 60]);
    } else if (st === "lit") {
      if (!r.on) { if (k === "dark") clear(); return; } // nobody is last tonight
      if (k === "others" || (!(m && m.stage === "lit") && now() - F.moAt < 600)) { if (k !== "others") setTimeout(moment, 620); return; } // is it me? that message is right behind
      showScreen("others", '<p class="G title">' + breaks(say("others")) + "</p>", Infinity, { text: say("others"), fit: fitTitle(116, 0.205) });
    } else if (st === "reset" && k !== "reset") {
      if (F.score && F.score.points) rollDown(); else if (MOMENT[k]) clear();
    }
  }
  function rollDown() { // for show: the receipt prints what was earned
    var from = F.score.points;
    showScreen("reset", '<p class="k">Your points</p><p class="G big">' + from + "</p>", Infinity, { cut: true, air: "resolve", text: "reset" });
    var me = scr, el = me.slide.querySelector(".big"), t0 = 0;
    if (reduced || !W.requestAnimationFrame) { el.textContent = "0"; return; }
    W.requestAnimationFrame(function step(t) {
      if (scr !== me) return;
      t0 = t0 || t;
      var u = clamp((t - t0 - 120) / 700, 0, 1);
      el.textContent = String(Math.round(from * (1 - u * u * (3 - 2 * u))));
      if (u < 1) W.requestAnimationFrame(step);
    });
  }

  /* ------------------------------------------------------------ the receipt: the payoff, and the one thing left to do */
  /* Code 128, set B: a real barcode (it scans) of text: its bars, [x, width] in modules, and how many modules in all */
  var C128 = "212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141114131311141411131211412211214211232";
  function bars(text) {
    var codes = [104], sum = 104, x = 10, d = [];
    for (var i = 0; i < text.length; i++) { var c = clamp(text.charCodeAt(i) - 32, 0, 94); codes.push(c); sum += c * (i + 1); }
    codes.push(sum % 103);
    var w = codes.map(function (c) { return C128.substr(c * 6, 6); }).join("") + "2331112";
    for (var k = 0; k < w.length; k++) { var n = Number(w[k]); if (k % 2 === 0) d.push([x, n]); x += n; }
    return { list: d, n: x + 10 };
  }
  function stamp() { // the real date and time of this showing
    var d = new Date(serverNow()), f = function (m, o) { try { return d[m]("en-US", o).toUpperCase(); } catch (e) { return ""; } };
    return { date: f("toLocaleDateString", { month: "short", day: "numeric", year: "numeric" }), time: f("toLocaleTimeString", { hour: "numeric", minute: "2-digit" }) };
  }
  /* what is on it: only what this phone did (room.mjs me().lines), the goal apart */
  function receiptData() {
    var m = F.mev || {}, s = stamp(), name = myName() || "Someone new", total = num(m.total) !== null ? num(m.total) : num(m.points) || 0, rank = num(m.rank);
    return {
      name: name, date: s.date, time: s.time, promise: myPromise() || "None", total: total, place: rank ? rank + " of " + Math.max(rank, num(m.of) || 0) : "",
      penalty: m.penalty ? String(m.penalty).replace(/\.$/, "") : "",
      rows: (Array.isArray(m.lines) ? m.lines : []).filter(function (l) { return l && idOf(l) !== "promise"; }).map(function (l) {
        var id = idOf(l), v = String(l.value == null ? "" : l.value);
        return { label: String(l.label || ""), value: id === "penalty" ? optShort(id, myAnswer(id)) || v : v, emoji: id === "cheer", points: "+" + (num(l.points) || 0) };
      }),
      code: (String(m.key || (F.me && F.me.key) || name).replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "YOU").slice(0, 10) + "-" + ("000" + total).slice(-4),
    };
  }
  var OWN = 30; // a line longer than this many characters: its value gets its own
  function receiptHtml(d) {
    var row = function (r) {
      var own = r.label.length + r.value.length + r.points.length > OWN;
      return "<p><span>" + esc(r.label) + "</span>" + (r.value && !own ? '<span class="' + (r.emoji ? "em" : "v") + '">' + esc(r.value) + "</span>" : "") + "<i></i><b>" + esc(r.points) + "</b></p>" + (own ? '<p class="own">' + esc(r.value) + "</p>" : "");
    };
    var cut = '<p class="cut"></p>', c = function (t) { return '<p class="c">' + esc(t) + "</p>"; }, big = function (a, b, cls, o) { return '<p class="x G ' + (cls || "") + '"' + (o || "") + "><span>" + esc(a) + "</span><i></i><b>" + esc(b) + "</b></p>"; };
    return '<div class="top">' + MARK + '<b class="G">Receipts</b></div>' + c(d.name.toUpperCase()) + c(d.date + "  " + d.time) + cut +
      big("GOAL", d.promise, "", ' data-feed="150"') + cut +
      (d.rows.length ? d.rows.map(row).join("") + cut : "") +
      big("TOTAL", d.total, "tot", ' data-hold="140" data-feed="130"') + (d.place ? row({ label: "PLACE", value: "", points: d.place }) : "") + (d.penalty ? row({ label: "PENALTY", value: "", points: d.penalty }) : "") + cut +
      big("PHOTO", "None yet", "none", ' data-hold="260" data-feed="150"');
  }
  function proofHtml(d) {
    var b = bars(d.code);
    return '<canvas class="dots late"></canvas><p class="x G late"><span>PHOTO</span><i></i><b>Added</b></p><p class="c late">Stays on your phone</p><div class="bc late"><svg viewBox="0 0 ' + b.n + ' 10" preserveAspectRatio="none" shape-rendering="crispEdges" aria-hidden="true"><path d="' +
      b.list.map(function (x) { return "M" + x[0] + " 0h" + x[1] + "v10h-" + x[1] + "z"; }).join("") + '"/></svg>' + esc(d.code) + "</div>";
  }
  var TEETH = 9.5;
  function zigzag(w, h) { // [[x, y]...]: torn off against a row of teeth, top and bottom
    var n = Math.max(12, Math.round(w / TEETH)), t = w / n, d = t * 0.56, p = [], i;
    for (i = 0; i <= n * 2; i++) p.push([(i * t) / 2, i % 2 ? 0 : d]);
    for (i = n * 2; i >= 0; i--) p.push([(i * t) / 2, i % 2 ? h : h - d]);
    return p;
  }
  var GAP = 20, IN_SLOT = GAP + 9; // under the torn paper; how far down it stands while it is still in the printer (its teeth out of sight)
  var rest = function () { return "translate3d(0," + (F.rc.proof ? 0 : IN_SLOT) + "px,0)"; };
  function fitPaper(slide) {
    var rc = slide.querySelector(".rc"), pw = slide.querySelector(".pw"), paper = pw.querySelector(".paper"), late = 0;
    paper.style.width = "";
    pw.style.setProperty("--s", "1"); pw.style.setProperty("--r", "0");
    paper.querySelectorAll(".late").forEach(function (x) { late += x.offsetHeight; });
    paper.querySelectorAll(".own,.x").forEach(function (x) { x.style.fontSize = ""; if (x.scrollWidth > x.clientWidth + 1) x.style.fontSize = (parseFloat(getComputedStyle(x).fontSize) * x.clientWidth) / x.scrollWidth - 0.2 + "px"; });
    var free = rc.clientHeight - GAP - 18, wide = rc.clientWidth - 26, h = paper.offsetHeight - late, s = clamp(Math.min(free / h, wide / paper.offsetWidth), 0.8, 1.2);
    pw.style.setProperty("--s", s.toFixed(4));
    paper.querySelectorAll(".x").forEach(function (x) { if (x.style.fontSize) x.style.fontSize = parseFloat(x.style.fontSize) * s + "px"; });
    var spare = free - h * s; // as wide as the phone and still short of it: more air between the lines
    if (spare > 24) { pw.style.setProperty("--r", "1"); var h1 = paper.offsetHeight - late * s; pw.style.setProperty("--r", clamp(spare / Math.max(1, h1 - h * s), 0, 1).toFixed(3)); }
    var w = Math.round(paper.offsetWidth), v = rc.clientWidth;
    paper.style.width = w - ((v - w) % 2) + "px"; // whole pixels left and right: the dots of the picture must not blur
    drawDots(paper);
    paper.style.clipPath = paper.style.webkitClipPath = "polygon(" + zigzag(paper.offsetWidth, paper.offsetHeight).map(function (p) { return p[0].toFixed(2) + "px " + p[1].toFixed(2) + "px"; }).join(",") + ")";
  }
  function showReceipt(late) {
    if (F.rc && F.rc.put) return;
    F.rc = F.rc || { put: false, proof: null };
    if (engaged()) { F.rc.wait = true; return; } // the pill says so; tick() brings it once they are done
    F.app = 0;
    openReceipt(late > 3500);
  }
  function openReceipt(printed) {
    if (scr && scr.kind === "receipt") return;
    var R = (F.rc = F.rc || { put: false, proof: null });
    R.put = R.wait = false;
    if (!R.data || (F.room && F.room.phase !== "lobby" && F.room.run === R.run)) { R.data = receiptData(); R.run = F.room ? F.room.run : null; } // opened again later, it is the same receipt (the next lobby clears the score)
    showScreen("receipt", '<div class="rc printing"><div class="col"><div class="pw"><div class="sh"></div><div class="paper">' + receiptHtml(R.data) + "</div></div></div></div>" + '<div class="desk"></div>', Infinity, { cut: true, theme: PAPER, text: "Receipt", fit: fitPaper, cls: "rcw" });
    var me = scr, sl = me.slide, paper = sl.querySelector(".paper");
    if (R.proof) { paper.querySelector(".none").remove(); paper.insertAdjacentHTML("beforeend", proofHtml(R.data)); sl.classList.add("torn"); }
    desk(sl);
    sl.addEventListener("change", onFile);
    note("receipt", { name: R.data.name, total: R.data.total, penalty: R.data.penalty, printed: !!printed || reduced });
    setTimeout(function () { // after a frame, so the type is laid out
      if (scr !== me) return;
      fitPaper(sl);
      feed(me, [].slice.call(paper.children), !!printed || !!R.proof, false, function () { sl.classList.add("ready"); note("printed"); setTimeout(picture, 500); });
    }, 40);
  }
  function desk(sl) { // the button, and the two quiet ones under it
    var input = '<input type="file" accept="image/*" capture="environment">', p = F.rc.proof;
    sl.querySelector(".desk").innerHTML = (p ? '<button type="button" class="cta" data-rf="save">Save receipt</button>' : '<label class="cta">Add a photo' + input + "</label>") +
      '<div class="foot">' + (p ? '<label class="lk again">Change photo' + input + "</label>" : '<button type="button" class="lk" data-rf="save">Save receipt</button>') + '<button type="button" class="lk" data-rf="back">Open the app</button></div>';
  }
  /* the printer: each row's bottom edge comes up to the slot, then waits for the next. The picture comes in bands of dots.
     from: where the paper stands before it (px below its place); none: all of it is still inside */
  function feed(me, rows, atOnce, from, done) {
    var sl = me.slide, rc = sl.querySelector(".rc"), pw = sl.querySelector(".pw"), H = pw.querySelector(".paper").offsetHeight, end = function () { pw.style.transform = rest(); rc.classList.remove("printing"); rc.scrollTop = rc.scrollHeight; done(); };
    rc.scrollTop = rc.scrollHeight;
    if (atOnce || reduced) return end();
    rc.classList.add("printing");
    var line = "cubic-bezier(.3,.1,.4,1)", at = function (v) { return "translate3d(0," + v.toFixed(1) + "px,0)"; }, y = from === false ? GAP + H + 6 : from, t = 0, f = [{ at: 0, transform: at(y), easing: line }], buzz = [];
    rows.forEach(function (el, i) {
      var hold = Number(el.getAttribute("data-hold")) || 0, dots = el.nodeName === "CANVAS", ms = dots ? 1200 : Number(el.getAttribute("data-feed")) || (i || from !== false ? 46 : 260), gap = dots ? 160 : 30, to = GAP + H - el.offsetTop - el.offsetHeight - 2;
      if (to >= y) return;
      f[f.length - 1].easing = dots ? "steps(" + Math.max(8, Math.round((y - to) / 8)) + ",end)" : line;
      if (hold) { t += hold; f.push({ at: t, transform: at(y), easing: line }); }
      t += ms; y = to;
      f.push({ at: t, transform: at(y), easing: "linear" });
      t += gap;
      f.push({ at: t, transform: at(y), easing: line });
      buzz.push(dots ? 300 : 7, dots ? 60 : ms + gap - 7);
    });
    t += 120; f.push({ at: t, transform: at(IN_SLOT), easing: "linear" });
    var torn = t + 220;
    if (F.rc.proof) { f.push({ at: torn, transform: at(IN_SLOT), easing: "cubic-bezier(.2,.75,.2,1)" }); t = torn + 620; f.push({ at: t, transform: rest() }); setTimeout(function () { if (scr === me) { sl.classList.add("torn"); vibrate(18); } }, torn); }
    f.forEach(function (x) { x.offset = x.at / t; delete x.at; });
    var a = anim(pw, f, { duration: t, fill: "forwards" });
    if (!a) return end();
    vibrate(buzz);
    me.off = function () { try { a.cancel(); } catch (e) {} };
    a.onfinish = function () { if (scr !== me) return; end(); a.cancel(); me.off = null; };
  }

  /* ---- the photo ("proof" in this code): read here and drawn here. It goes into a canvas in this page's memory and nowhere else */
  function onFile(e) {
    var inp = e.target, f = inp && inp.files && inp.files[0], me = scr;
    if (!f || !me || me.kind !== "receipt" || !F.rc) return; // cancelled, or the camera was refused: still the same receipt
    var cta = me.slide.querySelector(".cta"), url = URL.createObjectURL(f), im = new Image(), off = function () { URL.revokeObjectURL(url); };
    me.slide.classList.remove("ready");
    im.onload = function () {
      try { F.rc.proof = crop(im); } catch (x) { note("error", { type: "proof", why: String(x && x.message) }); }
      off(); F.rc.pic = null;
      if (scr === me) printProof(me);
    };
    im.onerror = function () { off(); note("proof-unreadable"); if (scr === me) { desk(me.slide); me.slide.classList.add("ready"); } };
    im.src = url;
    if (cta) inp.value = "";
    note("proof", { type: f.type, bytes: f.size });
  }
  function crop(im) { // what the paper can take of it: no taller than 1.2 times its width, no flatter than 3:4
    var w = im.naturalWidth, h = im.naturalHeight, r = clamp(h / w, 0.75, 1.2), cw = Math.min(w, h / r), ch = cw * r, c = D.createElement("canvas"), g;
    c.width = 900; c.height = Math.round(900 * r);
    g = c.getContext("2d"); g.imageSmoothingQuality = "high";
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, c.width, c.height);
    return c;
  }
  /* as a thermal printer would: w dots across, each one black or nothing. Levels stretched, edges sharpened, then an ordered
     8 x 8 dither */
  function thermal(src, w) {
    var h = Math.round((src.height * w) / src.width), n = w * h, c = D.createElement("canvas"), g, d, i, x, y, L = new Float32Array(n), B = new Float32Array(n), hist = new Uint32Array(256);
    c.width = w; c.height = h;
    g = c.getContext("2d", { willReadFrequently: true }); g.imageSmoothingQuality = "high"; g.drawImage(src, 0, 0, w, h);
    var im = g.getImageData(0, 0, w, h); d = im.data;
    for (i = 0; i < n; i++) { L[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114; hist[L[i] | 0]++; }
    var lo = 0, hi = 255, s = 0, mean = 0;
    for (i = 0; i < 256; i++) { s += hist[i]; if (s < n * 0.015) lo = i; if (s < n * 0.985) hi = i; }
    if (hi - lo < 24) { lo = Math.max(0, lo - 30); hi = Math.min(255, hi + 30); }
    for (i = 0; i < n; i++) { L[i] = clamp((L[i] - lo) / Math.max(1, hi - lo), 0, 1); mean += L[i]; }
    var k = clamp(Math.log(0.56) / Math.log(clamp(mean / n, 0.06, 0.94)), 0.45, 1.7); // a night or a snowfield: to the middle
    for (i = 0; i < n; i++) L[i] = Math.pow(L[i], k);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) { // what is around each dot, 5 x 5 (every other one)
      s = 0; var m = 0;
      for (var v = -2; v <= 2; v += 2) for (var u = -2; u <= 2; u += 2) { var xx = x + u, yy = y + v; if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += L[yy * w + xx]; m++; } }
      B[y * w + x] = s / m;
    }
    for (y = 0, i = 0; y < h; y++) for (x = 0; x < w; x++, i++) {
      var t = 0, a = x, b = y, q; // the threshold: the bits of x ^ y and y, reversed and woven
      for (q = 0; q < 3; q++) { t = (t << 2) | (((a ^ b) & 1) << 1) | (b & 1); a >>= 1; b >>= 1; }
      var on = L[i] + (L[i] - B[i]) * 1.5 < (t + 0.5) / 64;
      d[i * 4] = 23; d[i * 4 + 1] = 25; d[i * 4 + 2] = 26; d[i * 4 + 3] = on ? 255 : 0;
    }
    g.putImageData(im, 0, 0);
    return c;
  }
  function drawDots(paper) { // one dot is a whole number of the screen's pixels
    var c = paper.querySelector(".dots");
    if (!c || !F.rc || !F.rc.proof) return;
    var dpr = W.devicePixelRatio || 1, cs = getComputedStyle(paper), inner = paper.clientWidth - 2 * parseFloat(cs.paddingLeft), k = Math.max(1, Math.round(dpr)), w = Math.floor((inner * dpr) / k);
    if (c._w === w) return;
    var dots = thermal(F.rc.proof, w), g;
    c._w = w; c.width = dots.width * k; c.height = dots.height * k;
    c.style.width = c.width / dpr + "px"; c.style.height = c.height / dpr + "px";
    g = c.getContext("2d"); g.imageSmoothingEnabled = false; g.drawImage(dots, 0, 0, c.width, c.height);
  }
  /* "None yet" goes back into the printer, and the photo comes out */
  function printProof(me) {
    var sl = me.slide, paper = sl.querySelector(".paper"), pw = sl.querySelector(".pw"), none = paper.querySelector(".none"), back = none ? none.offsetHeight + 4 : 0;
    var go = function () {
      if (scr !== me) return;
      var H0 = paper.offsetHeight, off = none ? back : 0;
      if (none) none.remove();
      paper.querySelectorAll(".late").forEach(function (x) { x.remove(); });
      paper.insertAdjacentHTML("beforeend", proofHtml(F.rc.data));
      sl.classList.remove("torn");
      fitPaper(sl); desk(sl);
      feed(me, [].slice.call(paper.querySelectorAll(".late")), false, IN_SLOT + paper.offsetHeight - H0 + off, function () { sl.classList.add("torn", "ready"); note("proof-printed"); setTimeout(picture, 60); });
    };
    sl.classList.remove("ready");
    var a = none && !reduced && anim(pw, [{ transform: rest0(0) }, { transform: rest0(back) }], { duration: 170, easing: "cubic-bezier(.4,0,.6,1)", fill: "forwards" });
    if (!a) return go();
    a.onfinish = function () { go(); a.cancel(); };
  }
  var rest0 = function (y) { return "translate3d(0," + (IN_SLOT + y) + "px,0)"; };

  /* ---- the picture to keep: the receipt, drawn at 1080 px across. {file, url}; made ahead of the tap that shares it */
  function picture() {
    var R = F.rc;
    if (!R || !R.data || R.pic) return;
    var c, pic = (R.pic = { file: null, url: null, ready: null });
    try { c = drawPicture(R.data, R.proof); } catch (e) { note("error", { type: "picture", why: String(e && e.message) }); R.pic = null; return; }
    pic.ready = new Promise(function (ok) {
      c.toBlob(function (b) {
        if (b) { try { pic.file = new File([b], "receipt-" + R.data.code.toLowerCase() + ".png", { type: "image/png" }); } catch (e) {} pic.url = URL.createObjectURL(b); note("picture", { w: c.width, h: c.height, bytes: b.size }); }
        ok(pic);
      }, "image/png");
    });
  }
  function savePicture() {
    picture();
    var pic = F.rc && F.rc.pic;
    if (!pic) return;
    var can = false;
    try { can = !!(pic.file && navigator.share && navigator.canShare && navigator.canShare({ files: [pic.file] })); } catch (e) {}
    if (can) { note("share"); navigator.share({ files: [pic.file] }).catch(function (e) { if (!e || e.name !== "AbortError") holdToSave(pic); }); return; }
    holdToSave(pic);
  }
  function holdToSave(pic) { // no share sheet (a plain http page has none): the picture itself, for a long press
    if (!scr || scr.kind !== "receipt" || scr.slide.querySelector(".saver")) return;
    var v = D.createElement("div"), im;
    v.className = "saver";
    v.innerHTML = '<img alt="Your receipt"><p>Press and hold the picture to save it</p><button type="button" class="lk" data-rf="saved">Done</button>';
    im = v.querySelector("img");
    if (pic.url) im.src = pic.url; else pic.ready.then(function () { if (pic.url) im.src = pic.url; });
    scr.slide.appendChild(v);
    void v.offsetWidth;
    v.classList.add("on");
    note("hold-to-save");
  }
  function drawPicture(d, proof) {
    var W0 = 1080, PX = 84, PWID = W0 - 2 * PX, E = PWID / 24, L = E * 1.5, X = PX + E * 1.6, XR = W0 - PX - E * 1.6, IN = XR - X, INK = "#17191a";
    var c = D.createElement("canvas"), g, y, dots = null, k = 3;
    if (proof) dots = thermal(proof, Math.floor(IN / k));
    var MONO = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, 'Roboto Mono', monospace", HEAVY = "Archivo, 'Avenir Next Condensed', 'Roboto Condensed', 'Arial Narrow', sans-serif";
    function mono(px, a) { g.font = "500 " + px + "px " + MONO; g.fillStyle = INK; g.globalAlpha = a || 1; }
    function heavy(px) { g.font = "italic 800 condensed " + px + "px " + HEAVY; g.fillStyle = INK; g.globalAlpha = 1; }
    function txt(t, x, yy, al) { g.textAlign = al || "left"; g.fillText(t, x, yy); return g.measureText(t).width; }
    function lead(x0, x1, yy) { mono(E, 0.5); var w = g.measureText(".").width, n = Math.floor((x1 - x0) / w); if (n > 0) txt(new Array(n + 1).join("."), x1, yy, "right"); g.globalAlpha = 1; }
    function cut() { y += L * 0.95; g.globalAlpha = 0.6; g.strokeStyle = INK; g.lineWidth = 2; g.setLineDash([9, 7]); g.beginPath(); g.moveTo(X, y - L * 0.42); g.lineTo(XR, y - L * 0.42); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
    function row(a, v, b, emoji) {
      var own = a.length + v.length + b.length > OWN, w, r;
      y += L; mono(E); w = txt(a, X, y); r = txt(b, XR, y, "right");
      if (v && !own) { if (emoji) { var e = inkEmoji(v, E * 1.12); g.drawImage(e, X + w + E * 1.1, y - E * 0.98); w += E * 1.1 + e.width; } else w += E * 1.2 + txt(v, X + w + E * 1.2, y); }
      lead(X + w + E * 0.5, XR - r - E * 0.5, y);
      if (own) { y += L * 0.92; mono(E); txt(v, X + E * 1.2, y); }
    }
    function big(a, b, px) {
      y += px * 1.16; heavy(px);
      var w = g.measureText(a).width, r = g.measureText(b).width;
      if (w + r > IN - E) { px = (px * (IN - E)) / (w + r); heavy(px); }
      w = txt(a, X, y); r = txt(b, XR, y, "right");
      lead(X + w + E * 0.6, XR - r - E * 0.6, y);
    }
    function paint(draw) { // twice: once to know how long it is
      y = PX + E * 1.5;
      y += E * 2.5; heavy(E * 2.5);
      var lw = g.measureText("Receipts").width, mw = E * 1.5, x0 = W0 / 2 - (lw + mw + E * 0.5) / 2;
      txt("Receipts", x0 + mw + E * 0.5, y);
      g.save(); g.translate(x0, y - E * 1.82); g.scale(mw / 14, mw / 14); g.translate(-5, -2.5);
      g.fill(new Path2D("M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z")); g.strokeStyle = "#fff"; g.lineWidth = 1.6; g.lineCap = "round"; g.stroke(new Path2D("M8.5 8h7M8.5 11.5h7M8.5 15h4.5")); g.restore(); g.lineCap = "butt";
      y += L * 1.2; mono(E); txt(d.name.toUpperCase(), W0 / 2, y, "center");
      y += L; txt(d.date + "  " + d.time, W0 / 2, y, "center");
      cut(); big("GOAL", d.promise, E * 2); y += E * 0.35;
      cut(); y -= L * 0.2; if (d.rows.length) { d.rows.forEach(function (r) { row(r.label, r.value, r.points, r.emoji); }); y += E * 0.35; cut(); }
      big("TOTAL", String(d.total), E * 2.5); y += E * 0.3; if (d.place) row("PLACE", "", d.place); if (d.penalty) row("PENALTY", "", d.penalty);
      y += E * 0.35; cut();
      if (dots) { y += E * 0.5; if (draw) { g.imageSmoothingEnabled = false; g.drawImage(dots, Math.round(X), Math.round(y), dots.width * k, dots.height * k); g.imageSmoothingEnabled = true; } y += dots.height * k + E * 0.2; }
      big("PHOTO", dots ? "Added" : "None yet", E * 2);
      y += E * 1.4;
      var b = bars(d.code), m = Math.floor((IN + E) / b.n), bx = Math.round((W0 - b.n * m) / 2), bh = Math.round(E * 4.2);
      mono(E); b.list.forEach(function (q) { g.fillRect(bx + q[0] * m, Math.round(y), q[1] * m, bh); });
      y += bh + L * 0.86; mono(E * 0.86); txt(d.code.split("").join(" "), W0 / 2, y, "center");
      y += E * 2.1;
    }
    c.width = W0; c.height = 10; g = c.getContext("2d"); paint(false);
    var PB = Math.ceil(y), H = PB + PX;
    c.height = H; g = c.getContext("2d");
    // the table: warm white, light from the upper left
    var bg = g.createLinearGradient(0, 0, W0 * 0.9, H); bg.addColorStop(0, "#f7f4ee"); bg.addColorStop(0.55, "#ece7dc"); bg.addColorStop(1, "#dcd5c6");
    g.fillStyle = bg; g.fillRect(0, 0, W0, H);
    var edge = function () { g.beginPath(); zigzag(PWID / 2.7, (PB - PX) / 2.7).forEach(function (p, i) { g[i ? "lineTo" : "moveTo"](PX + p[0] * 2.7, PX + p[1] * 2.7); }); g.closePath(); };
    [[90, 26, 46, 0.2], [16, 5, 8, 0.16]].forEach(function (s) { g.save(); g.shadowColor = "rgba(58,46,22," + s[3] + ")"; g.shadowBlur = s[0]; g.shadowOffsetX = s[1]; g.shadowOffsetY = s[2]; g.fillStyle = "#fff"; edge(); g.fill(); g.restore(); });
    var pg = g.createLinearGradient(PX, 0, W0 - PX, 0); pg.addColorStop(0, "#f1ede4"); pg.addColorStop(0.1, "#fdfcfa"); pg.addColorStop(0.5, "#ffffff"); pg.addColorStop(0.88, "#fbf9f5"); pg.addColorStop(1, "#ebe6da");
    g.fillStyle = pg; edge(); g.fill();
    paint(true);
    return c;
  }
  function inkEmoji(t, px) { // printed, so grey
    var c = D.createElement("canvas"), n = Math.ceil(px * 1.2), g, im, i, v;
    c.width = c.height = n; g = c.getContext("2d", { willReadFrequently: true }); g.font = px + "px 'Apple Color Emoji','Noto Color Emoji',sans-serif"; g.textBaseline = "top"; g.fillText(t, 0, px * 0.08);
    im = g.getImageData(0, 0, n, n);
    for (i = 0; i < n * n * 4; i += 4) { v = clamp((im.data[i] * 0.299 + im.data[i + 1] * 0.587 + im.data[i + 2] * 0.114 - 128) * 1.5 + 112, 20, 235); im.data[i] = im.data[i + 1] = im.data[i + 2] = v; }
    g.putImageData(im, 0, 0);
    return c;
  }

  /* ------------------------------------------------------------ what the film asks for */
  function comingTimes(ev) {
    var items = Array.isArray(ev.items) ? ev.items : [], n = items.length, from = num(ev.from) !== null ? num(ev.from) : num(ev.at) || 0, to = num(ev.to);
    if (to === null || to < from) to = from + n;
    return items.map(function (_, k) { return (n > 1 ? from + (k * (to - from)) / (n - 1) : from) * 1000; });
  }
  function showComing(ev, late) {
    if (F.app) return;
    var items = ev.items || [], holdMs = ((num(ev.to) || 0) - (num(ev.at) || 0) + 2) * 1000 - late;
    showScreen("coming", '<p class="k">' + esc(ev.title || "Planned next") + '</p><ol class="list">' + items.map(function (t) { return '<li class="G">' + rise(t) + "</li>"; }).join("") + "</ol>", Math.max(500, holdMs), {
      air: "finale", text: ev.title || "Planned next", fit: function (s) { // one size for all of them: the longest decides
        var li = [].slice.call(s.querySelectorAll("li")), max = Math.round(Math.min(58, VW * 0.142, (VH * 0.62) / Math.max(1, li.length) / 1.2)), k = 1;
        li.forEach(function (x) { x.style.fontSize = max + "px"; });
        li.forEach(function (x) { k = Math.min(k, x.clientWidth / Math.max(1, x.scrollWidth)); });
        li.forEach(function (x) { x.style.fontSize = Math.max(20, Math.floor(max * k)) + "px"; });
      },
    });
    scr.times = comingTimes(ev); scr.step = F.run.cur;
    paintComing();
  }
  function paintComing() {
    if (!scr || scr.kind !== "coming") return;
    var t = showMs() - stepStart(scr.step), n = -1, all;
    scr.times.forEach(function (x, k) { if (t >= x) n = k; });
    all = n === scr.times.length - 1 && t > scr.times[n] + 500; // the last one said: all of them
    if (n === scr.n && all === scr.all) return;
    scr.n = n; scr.all = all;
    scr.slide.querySelectorAll("li").forEach(function (li, i) { li.classList.toggle("on", i <= n); li.classList.toggle("past", i < n && !all); });
  }

  /* ------------------------------------------------------------ the film's timeline */
  /* a step's moments here: its phone cues. The opening has one of its own: the room's goals stand on the big screen from 0.5 to
     3.9 s (ad-copy.json, steps.title.room), and this phone shows its owner's (showMine) unless a cue {do: "mine"} says when */
  function eventsOf(def) {
    if (def._ev) return def._ev;
    var out = [];
    (Array.isArray(def.phone) ? def.phone : []).forEach(function (p, n) {
      if (!p || typeof p !== "object" || !p.do) return;
      var e = {};
      for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) e[k] = p[k];
      e.key = "p" + n; e.type = String(p.do);
      out.push(e);
    });
    if (def.id === "title" && !out.some(function (e) { return e.type === "mine"; })) out.push({ key: "mine", type: "mine", at: 0.6, hold: 3.3 });
    def._ev = out;
    return out;
  }
  function curStep() { return F.run.cur == null ? null : F.run.steps[F.run.cur] || null; }
  function stepStart(i) {
    var r = F.run, idx = i == null ? r.cur : i;
    if (idx != null && r.steps[idx] && typeof r.steps[idx].at === "number") return r.steps[idx].at;
    return r.cur != null && r.steps[r.cur] ? r.steps[r.cur].at : 0;
  }
  function dueOf(ev, s, i) {
    var d = (Number(ev.delay) || 0) * 1000, t = null;
    if (typeof ev.at === "number") return stepStart(i) + ev.at * 1000 + d;
    if (ev.at === "cue") t = s.cueAt;
    else if (typeof ev.at === "string" && ev.at.indexOf("tap:") === 0) t = s.taps[ev.at.slice(4)];
    else if (typeof ev.at === "string" && ev.at.indexOf("room:") === 0) t = s.rooms[ev.at.slice(5)];
    return t == null ? null : t + d;
  }
  var SCREENS = { mine: 1, card: 1, slip: 1, rank: 1, coming: 1, receipt: 1 };
  function fire(ev, late) {
    var hold = Math.max(0, Number(ev.hold) || 3) * 1000, skip = function () { note("skip", { type: ev.type, late: Math.round(late) }); };
    if (!holds(ev["if"])) return skip();
    if (SCREENS[ev.type] && ev.type !== "receipt" && ((Q && Q.full) || late > hold + 4000)) return skip(); // a question is open: it stays
    switch (ev.type) {
      case "mine": return late > hold - 600 ? skip() : showMine(hold - late);
      case "card": {
        if (F.app || late > hold - 600) return skip();
        var text = resolve(ev.text), logo = ev.kind === "logo";
        if (!text) return void showScreen("black", "", hold - late, { cut: true }); // black, like the big screen
        return void showScreen("card", logo ? '<div class="lockup"><span class="print">' + MARK + '</span><span class="word">' + esc(text) + "</span></div>" : '<p class="G title">' + rise(text) + "</p>", hold - late, { cls: logo ? "logo" : "", text: text, fit: logo ? null : fitTitle(96) });
      }
      case "light": return light(ev.beats, late, showMs() - late, num(ev.weeks));
      case "slip": return late > hold - 600 ? skip() : showSlip(ev, hold - late);
      case "rank": return late > hold + 500 ? skip() : showRank(Math.max(hold, RANK_MS) - late); // the room's dark or its reset ends it
      case "coming": return late > ((num(ev.to) || 0) - (num(ev.at) || 0)) * 1000 ? skip() : showComing(ev, late);
      case "receipt": return showReceipt(late);
      case "tab": if (!F.app && late < 5000) tapTab(ev.tab); return;
      case "reveal": if (ev.member && late < 12000) { F.seek = { member: String(ev.member).toLowerCase(), until: now() + 8000, id: null, tabbed: false }; seek(); } return;
      default: return;
    }
  }
  /* the next full-screen moment in this step (ms from now), or null */
  function nextScreenIn(t) {
    var s = curStep(), def = F.run.cur != null ? F.defs[F.run.cur] : null, best = null;
    if (s && def) eventsOf(def).forEach(function (ev) {
      if (!SCREENS[ev.type] || F.run.fired[F.run.cur + ":" + ev.key]) return;
      var due = dueOf(ev, s, F.run.cur);
      if (due !== null && due >= t && (best === null || due - t < best)) best = due - t;
    });
    return best;
  }
  function tick() {
    attach();
    var m = F.show, t = showMs(), w = now(), b = busyReason();
    if (F.wasBusy !== b) { F.wasBusy = b; moment(); }
    if (F.after && w >= F.after.at) showResult();
    if (scr && scr.until !== Infinity && (scr.clock === "show" ? t >= scr.until : w >= scr.until)) {
      var next = scr.kind === "black" ? nextScreenIn(t) : null;
      if (next === null || next > 800) clear(); // else the black stays until what comes next
    }
    // the film's moments
    var s = curStep(), def = F.run.cur != null ? F.defs[F.run.cur] : null;
    if (m && s && def && /^(playing|paused|done|error)$/.test(m.state)) {
      eventsOf(def).forEach(function (ev) {
        var key = F.run.cur + ":" + ev.key;
        if (F.run.fired[key]) return;
        var due = dueOf(ev, s, F.run.cur);
        if (due === null || due > t) return;
        if (!F.mev && (ev.type === "rank" || ev.type === "receipt") && w - F.bornAt < 3000) return; // joined just now: the score is on its way
        F.run.fired[key] = true;
        try { fire(ev, t - due); } catch (e) { note("error", { type: ev.type, why: String((e && e.message) || e) }); }
      });
    }
    if (scr && scr.kind === "coming") { if (scr.step !== F.run.cur) clear(); else paintComing(); }
    lightSync();
    if (Q && Q.timed && !Q.full) {
      if (Q.live && leftQ() < overdue()) askOver(null);
      else if (!engaged() && !Q.picked && leftQ() > 1500) openQ(); // they were typing
    }
    if (F.rc && F.rc.wait && !engaged()) { F.app = 0; openReceipt(true); }
    seek();
    signInAgain();
    if (F.app && !engaged() && m && m.state === "playing" && !F.rc && w - F.touchAt > APP_IDLE_MS) toFilm();
    if (!scr) settle();
    if (F.app) paint();
  }
  /* A reset wipes the demo's sign-ins (the Auth emulator recreates the accounts), so after one a phone finds itself signed
     out the next time it loads (or refreshes its sign-in). A phone on the app's sign-in screen for a while (nobody typing
     there, nothing of the film on) signs in again as the one it follows as: /__start?as=<who>. Once per gen (the stage's
     generation), so a person who signs out on purpose stays out. */
  function signInAgain() {
    var w = now(), key = F.me && F.me.key;
    if (!key || F.gen === null || D.querySelector(".app-shell")) { F.outSince = 0; return; }
    var out = !!D.querySelector('#fb-email, [data-act="fb-email-submit"], [data-act="fb-mode"]');
    if (!out || !/^[A-Za-z0-9_-]{1,40}$/.test(key) || engaged() || (scr && scr.kind !== "rest" && scr.kind !== "wait") || lit) { F.outSince = 0; return; }
    if (!F.outSince) { F.outSince = w; return; }
    if (w - F.outSince < 6000) return;
    var once = "rf-signin:" + F.gen;
    try { if (sessionStorage.getItem(once)) return; sessionStorage.setItem(once, "1"); } catch (e) {}
    note("sign-in-again", { as: key });
    try { W.location.replace("/__start?as=" + encodeURIComponent(key)); } catch (e) {}
  }

  /* ------------------------------------------------------------ messages from the stage */
  function tapName(label) { // "Ollie: tap Void (under Matthew's post)" -> "Void (under Matthew's post)"
    var m = /(?:^|:\s*)tap\s+(.+)$/.exec(String(label || "").trim());
    return m ? m[1].trim() : null;
  }
  function onLabel(label, join) {
    var s = curStep(), def = F.run.cur != null ? F.defs[F.run.cur] : null, name = tapName(label);
    if (!s || !name || s.labels[label]) return;
    s.labels[label] = 1;
    var t = join ? -Infinity : Number(F.show.elapsedMs) || showMs(); // joined on this label: its moment is already past
    if (s.cueAt == null && (name === CUE_TAP || name.indexOf(CUE_TAP + " (") === 0)) { s.cueAt = t; note("cue", { label: label, join: !!join }); }
    if (def) eventsOf(def).forEach(function (ev) {
      if (typeof ev.at !== "string" || ev.at.indexOf("tap:") !== 0) return;
      var x = ev.at.slice(4);
      if (x && s.taps[x] == null && name.indexOf(x) === 0) { s.taps[x] = t; note("tap", { tap: x, join: !!join }); }
    });
  }
  function newRun(why) { // everything of the last run goes; its receipt stays until the next film really starts
    note("new-run", { why: why });
    F.run = newRunState();
    F.seek = null; F.lastPost = null; F.after = null; F.score = null; F.late = false; F.toldWho = false;
    lightOff();
    if (scr && !BASE[scr.kind] && !scr.q && scr.kind !== "receipt") clear();
  }
  function onShow(msg, join) {
    if (!msg || typeof msg !== "object") return;
    build();
    var w = now();
    if (num(msg.now) !== null) {
      F.offsets.push(w - num(msg.now));
      if (F.offsets.length > 8) F.offsets.shift();
      F.offset = Math.min.apply(null, F.offsets);
    }
    if (F.show) tick(); // what was due before this news, first
    var prev = F.show, was = prev ? prev.state : null;
    var st = /^(idle|resetting|playing|paused|done|error)$/.test(String(msg.state)) ? String(msg.state) : "idle";
    // "error" is a run that is stuck (the presenter can carry on: as paused) or one that ended ("autoplay stopped", or
    // before the film began): that one is as good as idle, the stage waits for Play again
    if (st === "error" && (/autoplay stopped/i.test(String(msg.label || "")) || !(num(msg.elapsedMs) > 0))) st = "idle";
    var gen = msg.gen == null ? null : String(msg.gen), step = num(msg.step), elapsed = num(msg.elapsedMs) || 0, on = /^(playing|paused|done|error)$/.test(st);
    if (F.gen !== null && gen !== null && gen !== F.gen) { newRun("gen"); loadCues(); }
    if (gen !== null) F.gen = gen;
    if (st === "idle" && was && was !== "idle") newRun("idle");
    if (st === "resetting" && was && was !== "resetting") newRun("resetting");
    if (on && step !== null && F.run.cur !== null && (step < F.run.cur || elapsed + 5000 < F.run.lastElapsed)) newRun("rewound");
    F.show = { state: st, step: step, label: msg.label ? String(msg.label) : "", elapsedMs: elapsed, stepAtMs: num(msg.stepAtMs), at: num(msg.at) !== null ? num(msg.at) : serverNow(), gen: gen };
    F.run.lastElapsed = Math.max(F.run.lastElapsed, elapsed);
    if (on && step !== null) {
      if (was !== st && st === "playing" && step === 0 && F.rc) { F.rc = null; if (scr && scr.kind === "receipt") clear(); } // a new film: the old receipt goes
      if (step !== F.run.cur) {
        F.run.cur = step;
        if (!F.run.steps[step]) F.run.steps[step] = { at: F.show.stepAtMs !== null ? F.show.stepAtMs : elapsed, cueAt: null, taps: {}, rooms: {}, labels: {} };
        if (scr && scr.kind === "rest") air(stepAir()); // its room goes with the film
      } else if (F.show.stepAtMs !== null) F.run.steps[step].at = F.show.stepAtMs;
      onLabel(F.show.label, join);
      if (join && st !== "done" && !myAnswer("promise")) F.late = true;
    }
    if ((st === "resetting" || st === "playing") && scr && scr.q && !scr.q.timed && !scr.q.picked) { var s2 = scr.slide.querySelector(".L1 .sub2"); if (s2) s2.textContent = "The film is starting"; }
    if (st === "done" && !F.rc) { if (join) F.rc = { put: false, proof: null, shown: true }; else showReceipt(0); }
    awake();
    settle(); paint(); tick(); wake();
  }

  /* ------------------------------------------------------------ the pill: in the app, the way back */
  var pillTop = null, pillText = null;
  function paint() {
    if (!ui.pill) return;
    var m = F.show, st = m ? m.state : null, turn = !!Q && !Q.full && !Q.picked && leftQ() > 900 && F.app, text;
    if (turn) text = Q.timed ? "Your turn" : "Set a goal";
    else if (F.rc) text = "Your receipt";
    else if (F.conn === "lost" && now() - F.lostAt > 4000) text = "Reconnecting";
    else text = !m || st === "idle" ? "Waiting for the film" : "Back to the film";
    ui.pill.classList.toggle("turn", turn);
    if (text !== pillText) { pillText = text; ui.pillTx.textContent = text; }
    if (F.app) { var top = appTop(); if (top !== pillTop) { pillTop = top; ui.rf.style.setProperty("--top", top); } }
    var who = scr && scr.slide.querySelector('[data-rf="who"]'), n = myName();
    if (who && n) { var k = who.previousSibling, t = "You're signed in as " + n; if (k.textContent !== t) k.textContent = t; }
  }
  function onPill() { if (F.rc) F.rc.put = !!(Q && !Q.timed && !Q.picked); toFilm(); }

  /* ------------------------------------------------------------ awake: a phone that locks itself misses its turn. The wake
     lock where the page may have one (https). Over plain http, as here: a real video with a real, silent sound track, with the
     sound on, which is what keeps an iPhone's screen lit. It starts inside a tap (the goal), never ends (back to its start
     at 18 s of 20) and starts again at the next tap when something stopped it. From the lobby to a while after the receipt */
  var lockOn = null, lockTry = 0, vid = null;
  function wantAwake() { return !!F.show && !D.hidden && (F.show.state !== "done" || now() - (F.doneAt || 0) < 90000); }
  function awake() {
    if (F.show && F.show.state === "done") F.doneAt = F.doneAt || now(); else F.doneAt = 0;
    if (!wantAwake()) return sleepy();
    if (lockOn || !navigator.wakeLock || !W.isSecureContext || now() - lockTry < 3000) return;
    lockTry = now();
    try { navigator.wakeLock.request("screen").then(function (l) { lockOn = l; l.addEventListener("release", function () { lockOn = null; }); }, function () {}); } catch (e) {}
  }
  function awakeTap() { // in the middle of a tap: only then may a page play something with its sound on
    if (!wantAwake() || (navigator.wakeLock && W.isSecureContext)) return;
    if (!vid) {
      vid = D.createElement("video");
      vid.setAttribute("playsinline", ""); vid.setAttribute("aria-hidden", "true"); vid.setAttribute("tabindex", "-1"); vid.disablePictureInPicture = true; vid.disableRemotePlayback = true;
      vid.className = "awake"; vid.preload = "auto"; vid.muted = false; vid.volume = 1; vid.src = AWAKE;
      var again = function () { if (vid && vid.currentTime >= 18) vid.currentTime = 0; };
      vid.addEventListener("timeupdate", again);
      vid.addEventListener("ended", function () { again(); if (vid) vid.play().catch(function () {}); });
      vid.addEventListener("error", function () { note("awake-none"); });
      ui.rf.insertBefore(vid, ui.rf.firstChild);
      try { if (navigator.mediaSession && W.MediaMetadata) navigator.mediaSession.metadata = new W.MediaMetadata({ title: "Receipts" }); } catch (e) {}
    }
    if (vid.paused && !vid.error) { var p = vid.play(); if (p && p.then) p.then(function () { note("awake"); }, function () {}); }
  }
  function sleepy() {
    try { if (lockOn) lockOn.release(); } catch (e) {}
    lockOn = null;
    if (vid) { var v = vid; vid = null; try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {} v.remove(); }
  }
  ["touchend", "click"].forEach(function (n) { W.addEventListener(n, function () { awakeTap(); }, { capture: true, passive: true }); });
  function here(on) { // the room lights up a phone its owner can see
    try { navigator.sendBeacon(PLAY, new Blob([JSON.stringify({ do: "here", on: on })], { type: "application/json" })); } catch (e) {}
  }

  /* ------------------------------------------------------------ one loop, only while it has something to do */
  var loopTimer = 0, loopAt = 0;
  /* ms (show clock) until the next of this step's moments is due, or until the screen on the show's clock runs out */
  function nextDueIn() {
    var m = F.show;
    if (!m || m.state !== "playing") return null;
    var t = showMs(), best = null, s = curStep(), def = F.run.cur != null ? F.defs[F.run.cur] : null;
    var see = function (at) { if (at !== null && isFinite(at) && (best === null || at - t < best)) best = at - t; };
    if (s && def) eventsOf(def).forEach(function (ev) { if (!F.run.fired[F.run.cur + ":" + ev.key]) see(dueOf(ev, s, F.run.cur)); });
    if (scr && scr.clock === "show" && scr.until !== Infinity) see(scr.until);
    return best;
  }
  function nextWake() {
    var m = F.show, w = now(), ms = null;
    var want = function (x) { if (x !== null && x >= 0 && (ms === null || x < ms)) ms = x; };
    if (m && m.state === "playing") { want(250); var due = nextDueIn(); if (due !== null) want(Math.max(0, due) + 4); } // on the moment, not up to 250 ms after it
    if (F.after) want(Math.max(0, F.after.at - w) + 4);
    if (F.seek || lit) want(250);
    if ((scr && scr.until !== Infinity) || (Q && Q.timed)) want(300);
    if (F.app || !F.room || !F.mev) want(1000);
    if (F.conn === "lost" && m) want(1500);
    if (F.me && F.me.key && F.gen !== null && !D.querySelector(".app-shell")) want(1000); // signed out? (signInAgain)
    if (F.doneAt && (vid || lockOn)) want(5000);
    return ms;
  }
  function loop() {
    loopTimer = 0;
    try { tick(); if (F.doneAt) awake(); } catch (e) { note("error", { type: "tick", why: String((e && e.message) || e) }); }
    wake();
  }
  function wake() {
    var ms = nextWake();
    if (ms === null) { if (loopTimer) { clearTimeout(loopTimer); loopTimer = 0; } return; }
    ms = Math.max(8, Math.min(ms, 5000));
    var at = now() + ms;
    if (loopTimer && loopAt <= at) return;
    if (loopTimer) clearTimeout(loopTimer);
    loopAt = at;
    loopTimer = setTimeout(loop, ms);
  }

  /* ------------------------------------------------------------ the stream and the cues */
  var es = null, esTries = 0, esTimer = 0, streamOn = true;
  function connect() {
    clearTimeout(esTimer); esTimer = 0;
    if (!streamOn || es || !W.EventSource) return;
    try { es = new W.EventSource(STREAM); } catch (e) { es = null; retry(); return; }
    var mine = es;
    var on = function (name, fn) {
      mine.addEventListener(name, function (e) {
        if (es !== mine) return;
        var msg;
        try { msg = JSON.parse(e.data); } catch (x) { return; }
        F.conn = "open"; esTries = 0;
        try { fn(msg); } catch (x) { note("error", { type: name, why: String((x && x.message) || x) }); }
      });
    };
    es.addEventListener("open", function () { if (es !== mine) return; F.conn = "open"; F.fresh = true; esTries = 0; paint(); });
    on("show", function (msg) { var join = F.fresh; F.fresh = false; onShow(msg, join); });
    on("room", onRoom);
    on("me", onMe);
    es.addEventListener("error", function () {
      if (es !== mine) return;
      if (F.conn !== "lost") { F.conn = "lost"; F.lostAt = now(); }
      if (es.readyState === 2) { es.close(); es = null; retry(); }
      paint(); wake();
    });
  }
  function retry() {
    if (!streamOn || esTimer) return;
    var ms = Math.min(15000, 1000 * Math.pow(2, Math.min(esTries++, 4))) * (0.75 + Math.random() * 0.5);
    esTimer = setTimeout(function () { esTimer = 0; connect(); }, ms);
  }
  function disconnect() { if (es) { try { es.close(); } catch (e) {} es = null; } clearTimeout(esTimer); esTimer = 0; }
  var cuesTries = 0, cuesTimer = 0, cuesOn = true;
  function setCues(j) {
    if (!j || typeof j !== "object" || !Array.isArray(j.steps)) return false;
    var qs = j.room && j.room.questions;
    F.cues = j;
    F.defs = {};
    j.steps.forEach(function (s, k) { if (s && typeof s === "object") F.defs[typeof s.index === "number" ? s.index : k] = s; });
    if (j.me && typeof j.me === "object" && j.me.name) F.me = { key: String(j.me.key || ""), name: String(j.me.name) };
    if (qs && typeof qs === "object") Object.keys(qs).forEach(function (id) { if (!(Q && Q.id === id)) learn(id, qs[id]); if (qs[id] && qs[id].photo) preload(qs[id].photo); });
    note("cues", { steps: j.steps.length, me: F.me && F.me.name });
    if (F.show) tick();
    paint(); wake();
    return true;
  }
  var pre = null;
  function preload(photo) { if (pre) return; pre = new Image(); pre.decoding = "async"; pre.src = PHOTO + encodeURIComponent(String(photo)); } // the question's photo is there when it opens
  function loadCues() {
    clearTimeout(cuesTimer); cuesTimer = 0;
    if (!cuesOn || !W.fetch) return;
    W.fetch(CUES, { cache: "no-store", credentials: "same-origin" })
      .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then(function (j) { if (!setCues(j)) throw new Error("bad cues"); cuesTries = 0; })
      .catch(function () { if (cuesOn) cuesTimer = setTimeout(loadCues, Math.min(30000, 2000 * Math.pow(2, Math.min(cuesTries++, 4)))); });
  }
  // a phone that slept or lost the Wi-Fi: back on the stream as soon as it can
  D.addEventListener("visibilitychange", function () {
    here(!D.hidden);
    if (D.hidden) { F.hiddenAt = now(); return; }
    if (streamOn && (!es || es.readyState === 2 || now() - (F.hiddenAt || 0) > 30000)) { disconnect(); F.fresh = true; connect(); }
    if (F.show) awake();
    paint(); tick(); wake();
  });
  W.addEventListener("online", function () { if (streamOn && (!es || es.readyState !== 1)) { disconnect(); connect(); } });
  W.addEventListener("pagehide", function () { disconnect(); });
  W.addEventListener("pageshow", function (e) { if (e.persisted && streamOn) { F.fresh = true; connect(); } }); // back from "Who are you?"

  /* ------------------------------------------------------------ start */
  function start() {
    F.bornAt = now();
    build();
    loadCues();
    connect();
    wake();
  }
  if (D.body) start(); else D.addEventListener("DOMContentLoaded", start);

  W.ReceiptsFollow = {
    get state() {
      var m = F.show;
      return {
        conn: F.conn, busy: busyReason(), app: !!F.app, show: m ? { state: m.state, step: m.step, label: m.label, gen: m.gen, stepAtMs: F.run.cur != null && F.run.steps[F.run.cur] ? F.run.steps[F.run.cur].at : null } : null,
        showMs: Math.round(showMs()), offset: F.offset, me: F.me, screen: scr ? { kind: scr.kind, text: scr.text || scr.slide.textContent } : null,
        ask: Q ? { id: Q.id, timed: Q.timed, live: Q.live, left: Q.timed ? Math.round(leftQ()) : null, held: !!Q.held, picked: Q.picked, sure: Q.sure, full: Q.full, taps: Q.mine, hold: !!Q.hold } : null,
        mev: F.mev, light: !!lit, receipt: F.rc ? { put: !!F.rc.put, proof: !!F.rc.proof, picture: !!(F.rc.pic && F.rc.pic.url) } : null,
        lastPost: F.lastPost, cues: !!F.cues, awake: lockOn ? "lock" : vid ? (vid.paused ? "paused" : "video") : null, pill: F.app ? pillText : null,
      };
    },
    /* a show message by hand ({state, step, elapsedMs, stepAtMs, label, gen, ...}; at and now default to this moment) */
    feed: function (msg, join) {
      var m = {};
      for (var k in msg || {}) if (Object.prototype.hasOwnProperty.call(msg, k)) m[k] = msg[k];
      if (m.now == null) m.now = now() - F.offset;
      if (m.at == null) m.at = m.now;
      onShow(m, join == null ? F.show === null : !!join);
      return W.ReceiptsFollow.state;
    },
    room: function (v) { onRoom(v); return W.ReceiptsFollow.state; },
    me: function (v) { onMe(v); return W.ReceiptsFollow.state; },
    cues: function (j) { return setCues(j); },
    test: {
      log: F.log,
      tick: function () { tick(); return W.ReceiptsFollow.state; },
      stream: function (on) { streamOn = !!on; cuesOn = !!on; if (on) { connect(); loadCues(); } else { disconnect(); clearTimeout(cuesTimer); F.conn = "manual"; paint(); } return streamOn; },
      app: function (on) { if (on) toApp(); else toFilm(); },
      idle: function (ms) { F.touchAt -= ms; tick(); },
      react: react, thermal: thermal, picture: function () { picture(); return F.rc && F.rc.pic; },
      root: function () { return root; },
    },
  };
})();
