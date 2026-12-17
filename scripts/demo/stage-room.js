/* The room on the big screen (served at /__stage/room.js; loaded after the player and the world, before the ad). Everyone who
   scanned the code in the lobby plays the film on their phone; this file shows what the room does, and tells the film what came
   of it. One motif all the way through: a person is a point of light. The server keeps the rules and the score
   (scripts/demo/room.mjs): GET /__stage/room/stream sends the RoomView, POST /__stage/room takes open / ready / close / hold /
   resume / answer / tap / last / run / over / lobby. Nothing here makes a number up: what isn't in the view isn't shown.

   window.StageRoom
     ready              Promise<bool>: true once the server's room has answered
     view               the latest RoomView (or null)
     open(id, ms, lead) puts a question to the room (join | push | cheer | fake | penalty) and on the screen: greyed out for `lead`
                        ms, then it can be answered for `ms` of the film's clock
     formReady(id)      the push: what Ollie's phone had to do first is done; from now on a full meter is the end of it
     playing            is anyone playing: a phone follows, or the laptop's keys (or a click) answered something since the lobby
     allIn(id)          every phone that follows has answered (not in the first moments: people read first); taps: the meter is full
                        and the form ready; with no phones, the laptop answered a moment ago
     close(id)          -> Promise<result {outcome, total, counts, pct, ...}>; "room:close" at once, the promise when the film can
                        go on (at most a second). The picture of the result stays until the finger sets off for what it decided
     outcome(by)        "phones" | "players": some | none; "crowd": full | few | none; a question's outcome: an option key | tie |
                        none, push: made | short | none
     choiceText(id)     the chosen option's text exactly as the app shows it, or null
     vars()             the copy's tokens, as strings
     show(what, o)      promises | collapse | rebuild {dur} | code {text, hold} | board | last {stage: dark | lit | reset} |
                        receipt {delay, lines: [s], cutAt} (when the print's sound starts, its line feeds, the tear) | hide
     live, showing      the server's room is on the line; what of the room is on the film now: a question's id, "result", "board"
                        or null
     el                 the film layer's root
   Events on window: "room:close" {id, outcome, result}, "room:answer" {id, n}, "room:tap" {n, level}; "live:comment"
   {member, name, color, text, at, scene, target}, as the server sends it.

   The moments
     lobby      beside the code: the first question, four answers, and every answer is a light that flies in and settles under
                its word; the words grow with their answers (keys 1-4 or a click on the laptop). Closes 3.2 s into the film
     promises   the film opens on what the room picked: dust gathers into giant words, sized by votes, coming toward us
     collapse   the words wear away from the middle and drift off as ash; black after 2.9 s
     rebuild    the end: the same words rise from the floor again. Nobody picked anything: the question's four answers, with no
                numbers (in the opening too, unless the film has a card of its own there). WebGL, text and dust on one clock
     code       the room's own code on paper white, large and perfectly still
     join       every tap is a light that flies into the group and becomes a name
     push       a line of light climbs round the phone with the room's taps, and the five points it is behind run out with it.
                No help from the clock: it is enough or it isn't, and the screen says which
     cheer      reactions fly into the phone; beside it, how many of each
     fake       over the photo: identical white dots wait on the line between Real and Fake. Nothing leans before the close; then
                they fall to their sides and the larger side lands
     penalty    the ballot's four rows, six votes each; the room's pick makes one of them seven
     board      the room's own top five, last to first, in the order the phones have (equal points: who got there first)
     last       dark: everything goes black. lit: somebody's phone lights up, the screen says to look, never who. reset: the board
                again, and every number on it rolls to 0 on one beat
     receipt    on paper white, beside the logo: what the room did, in numbers; with nobody playing, what the film did
   Everything runs on one clock that stops while the film is paused (player:state). Esc, Restart, the lobby and a run that ended
   clear it all away at once (the receipt stays after "done", with the end card). Presenting by hand never shows any of it.
   Layers: #room z 35 (over the phones and the vignette, under the letterbox); with .over z 42 (the questions on a photo, the
   black of "last"); #room-film z 42 (promises), #room-code z 42 (on its own paper white), #room-paper z 43 (the receipt: the
   paper white under it and the logo to its left are the ad's, #ad-paper and #ad-logo). */
(() => {
  "use strict";
  const W = window, D = document;
  if (W.StageRoom) return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, k) => a + (b - a) * k;
  const sine = (x) => (1 - Math.cos(Math.PI * clamp(x, 0, 1))) / 2, out3 = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3), out5 = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 5);
  const inOut = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const glide = (v, to, dt, tau) => v + (to - v) * (1 - Math.exp(-dt / tau));
  const num = (v, d) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const U = () => Math.max(0.45, Math.min(innerWidth / 1920, innerHeight / 1080));
  const barH = () => { const v = parseFloat(D.documentElement.style.getPropertyValue("--ad-bar")); return Math.max(Number.isFinite(v) ? v : 60 * U(), 24 * U()); }; // the film's letterbox now (stage-ad.js), or the margin of an open frame
  const many = (n, one, more) => n + " " + (n === 1 ? one : more || one + "s");
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
  const S = () => W.Stage || null;
  const pstate = () => { let s = null; try { s = W.StagePlayer && W.StagePlayer.state; } catch {} return String((s && typeof s === "object" ? s.state : s) || "idle"); };
  const pflag = (k) => { try { return !!(W.StagePlayer && W.StagePlayer[k]); } catch { return false; } };
  const retired = () => { try { return !!(S() && S().retired); } catch { return false; } };
  const emit = (name, detail) => { try { W.dispatchEvent(new CustomEvent(name, { detail })); } catch {} };
  const mk = (parent, cls, html, tag) => { const e = D.createElement(tag || "div"); if (cls) e.className = cls; if (html != null) e.innerHTML = html; if (parent) parent.appendChild(e); return e; };
  const put = (e, k, v) => { if (e["$" + k] !== v) { e["$" + k] = v; e.style[k] = v; } }; // only what changed
  const say = (e, t) => { t = String(t); if (e.$t !== t) { e.$t = t; e.textContent = t; } };

  /* the film around it: each may be missing */
  const world = (fn, ...a) => { try { const w = W.StageWorld; if (w && typeof w[fn] === "function") w[fn](...a); } catch {} };
  let noteAt = 0;
  function note(i, vel) { // at most 10 a second (the ad drops the rest anyway)
    const t = performance.now();
    if (t - noteAt < 95) return;
    noteAt = t;
    try { if (W.StageAd && typeof W.StageAd.note === "function") W.StageAd.note(i, vel); } catch {}
  }

  /* ------------------------------------------------------------ the words
     The questions come with the server's view; the lines around them are the film's script (ad-copy.json), the voice's name is
     in ad.json (npm run demo:ad). Words of our own say what a thing is, nothing more; no names but the phones' own. */
  let COPY = null, AD = null;
  const getJson = (url) => fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const readCopy = () => { getJson("/__stage/ad/copy.json").then((c) => { if (c) COPY = c; }); getJson("/__stage/ad/ad.json").then((a) => { if (a) AD = a; }); };
  const words = (id) => (COPY && COPY.room && COPY.room.questions && COPY.room.questions[id]) || {};
  const fill = (t) => { const v = vars(); return String(t || "").replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? "" : v[k])); };
  const TIE = 6; // votes every option of Joe's ballot already has (family.json currentVote, deadHeat: the seeder refuses anything else)
  const GAP = 5; // points: how far the phone in the film is behind first place, as the voice says
  const PCT_FROM = 5; // answers: below it the room is counted, from here on percentages mean something

  /* ------------------------------------------------------------ the clock: seconds, stopped while the film is paused */
  const pnow = () => performance.now() / 1000;
  const CL = { base: 0, at: pnow(), run: true };
  const clock = () => CL.base + (CL.run ? pnow() - CL.at : 0);
  function hold(on) { if (on === !CL.run) return; if (on) { CL.base = clock(); CL.run = false; } else { CL.at = pnow(); CL.run = true; } }
  /* one loop for everything that draws: parts {tick(t, dt) -> false when over, rest: true = nothing moves but a slow glow} */
  const parts = new Set();
  let raf = 0, lastT = 0, lastW = 0;
  function frame() {
    raf = 0;
    if (!parts.size) return;
    const w = pnow(), calm = !CL.run || [...parts].every((p) => p.rest);
    if (!calm || w - lastW > 0.05) { // at rest (the lobby waiting) about 20 frames a second are enough on a laptop's battery
      const t = clock(), dt = clamp(t - lastT, 0, 0.1);
      lastT = t; lastW = w;
      for (const p of [...parts]) { try { if (p.tick(t, dt) === false) drop(p); } catch (err) { console.warn("stage-room:", err); drop(p); } }
    }
    if (parts.size) raf = requestAnimationFrame(frame);
  }
  function add(p) { parts.add(p); if (!raf) { lastT = clock(); raf = requestAnimationFrame(frame); } return p; }
  function drop(p) { if (parts.delete(p) && p.end) p.end(); }
  /* ------------------------------------------------------------ the link to the server's room */
  const N = { es: null, live: false, missing: false, tries: 0, view: null, t: 0 };
  let readyYes; const ready = new Promise((r) => { readyYes = r; });
  function connect() {
    clearTimeout(N.t);
    if (retired() || !W.EventSource) { readyYes(false); return; }
    let es = null;
    try { es = N.es = new EventSource("/__stage/room/stream"); } catch { readyYes(false); return; }
    es.addEventListener("room", (e) => {
      if (retired()) { es.close(); return; } // a newer stage window shows the room now
      let v = null; try { v = JSON.parse(e.data); } catch {}
      if (!v || typeof v !== "object") return;
      N.live = true; N.missing = false; N.tries = 0;
      apply(v); readyYes(true);
    });
    es.addEventListener("comment", (e) => { if (!retired()) try { emit("live:comment", JSON.parse(e.data)); } catch {} }); // a real comment, the moment it is written
    es.onerror = () => {
      N.live = false;
      if (es.readyState !== 2) return; // it reconnects by itself
      es.close(); readyYes(false);
      if (!N.view) N.missing = true; // no such route: a film without a room
      N.t = setTimeout(connect, Math.min(30000, 2000 * Math.pow(2, N.tries++)));
    };
  }
  /* -> the view after it; never throws */
  async function send(m) {
    if (N.missing || retired()) return N.view;
    try {
      const r = await fetch("/__stage/room", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(m), signal: AbortSignal.timeout(2500) });
      if (r.ok) { const v = await r.json(); if (v && typeof v === "object" && "ask" in v) apply(v); }
    } catch {} // a hiccup: the stream has the truth
    return N.view;
  }

  /* a new view: what is new in it becomes light, sound and events */
  const R = { stage: {}, pick: {}, asks: {}, at: 0 }; // the laptop's own answers (at: the last one); the closed questions; every question as it was last seen
  function apply(v) {
    const p = N.view, a = v.ask || null, b = p && p.ask;
    N.view = v;
    if (a) R.asks[a.id] = a;
    if (p && num(v.run, 0) !== num(p.run, 0)) { R.pick = {}; R.stage = R.stage.promise ? { promise: R.stage.promise } : {}; }
    if (p && v.phase === "lobby" && p.phase !== "lobby") { R.pick = {}; R.stage = {}; }
    if (a && b && a.id === b.id && p.run === v.run) {
      const taps = a.kind === "taps", n = taps ? num(v.taps, 0) - num(p.taps, 0) : num(a.total, 0) - num(b.total, 0);
      if (n > 0 && taps) { emit("room:tap", { n, level: num(a.level, 0) }); if (Q && Q.ui && Q.ui.taps) Q.ui.taps(n); }
      else if (n > 0) { emit("room:answer", { id: a.id, n: num(a.total, 0) }); note(num(a.total, 0) % 8, clamp(0.45 + 0.1 * n, 0, 0.8)); world("pulse", 0.12); }
    }
    if (lobbyUp() && (v.phase !== "lobby" || !v.ask)) lobbyCheck();
    lobbyView(v);
    if (Q && Q.ui && a && a.id === Q.id) { try { Q.ui.view(a, v); } catch (err) { console.warn("stage-room:", err); } }
    if (FILMS.el && a && a.id === "promise") FILMS.recount(a);
  }

  /* ------------------------------------------------------------ what came of it */
  const following = () => num(N.view && N.view.following, 0), noPhones = () => following() === 0;
  const askOf = (id) => { const a = N.view && N.view.ask; return a && a.id === id ? a : null; };
  const resultOf = (id) => (R.pick[id] && R.pick[id].result) || (N.view && N.view.results && N.view.results[id]) || null;
  const optsOf = (id) => ((R.asks[id] || {}).options || words(id).options || []);
  function outcome(by) {
    const v = N.view || {}, r = resultOf(by), a = askOf(by);
    if (by === "phones") return following() > 0 ? "some" : "none";
    if (by === "players") return num(v.players, 0) > 0 ? "some" : "none";
    if (by === "crowd") return String(v.crowd || "none");
    if (r) return String(r.outcome || "none");
    const best = a ? Math.max(0, ...(a.options || []).map((o) => num(o.n, 0))) : 0; // still open (the promise, on the opening black): who leads now
    if (!best) return "none";
    const top = a.options.filter((o) => num(o.n, 0) === best);
    return top.length > 1 ? "tie" : top[0].key;
  }
  /* is anyone playing? A phone that follows, or the laptop: it answered or tapped since the lobby came up */
  function playing() { const pr = resultOf("promise"); return following() > 0 || num(N.view && N.view.taps, 0) > 0 || Object.keys(R.stage).length > 0 || num(pr && pr.total, 0) > 0; }
  function choiceText(id) { const k = outcome(id), o = optsOf(id).find((x) => x.key === k); return o ? String(o.text) : null; }
  /* what the room said, in its own numbers: "3 of 4 say fake", from five answers on "86% fake". One answer is no number */
  function said(r, opts) {
    const n = num(r && r.total, 0), w = String((r && r.outcome) || "none"), o = opts.find((x) => x.key === w), c = (r && r.counts) || {};
    if (n < 2) return "";
    if (w === "tie") return n < PCT_FROM ? n / 2 + " – " + n / 2 : "50 – 50";
    return o ? (n < PCT_FROM ? c[w] + " of " + n + " say " : num(r.pct && r.pct[w], 0) + "% ") + String(o.text).toLowerCase() : "";
  }
  function vars() {
    const v = N.view || {}, t = (v.top || [])[0] || null, pr = resultOf("promise"), pa = askOf("promise"), fk = resultOf("fake"), pu = resultOf("push"), n = (k) => String(num(v[k], 0));
    const top = optsOf("promise").slice().sort((x, y) => num(y.n, 0) - num(x.n, 0))[0];
    return { following: n("following"), players: n("players"), reactions: n("reactions"), taps: n("taps"),
      push_seconds: pu && pu.seconds != null ? num(pu.seconds, 0).toFixed(1) : "",
      winner: t ? String(t.name) : "", winner_points: t ? String(num(t.points, 0)) : "0", promise_total: String(num(pa ? pa.total : pr && pr.total, 0)),
      promise_top: choiceText("promise") || (top && num(top.n, 0) ? String(top.text) : ""), fake_pct: String(num(fk && fk.pct && fk.pct.fake, 0)), fake_line: said(fk, optsOf("fake")),
      penalty_text: choiceText("penalty") || String((optsOf("penalty")[0] || {}).text || "") };
  }

  /* ------------------------------------------------------------ the look
     Nothing under 44 px of 1080; 60 and more for what people act on. The set behind is lit: shades are there for the words,
     no darker than the words need. */
  const GREEN = "#3ddc6a", PAPER = "#f4f1ea";
  const css = D.createElement("style");
  css.id = "room-css";
  css.textContent = `
#room, #room-film, #room-code, #room-paper { position: fixed; inset: 0; pointer-events: none; overflow: hidden; font-family: var(--font); color: #fff; }
#room { z-index: 35; } #room-film, #room-code, #room.over { z-index: 42; } #room-paper { z-index: 43; }
body.fx-lobby :is(#room, #room-film, #room-code, #room-paper) { visibility: hidden; }
#room canvas, #room-film canvas, .rm-lights { position: absolute; left: 0; top: 0; width: 100%; height: 100%; pointer-events: none; }
.rm-big { font-family: var(--font); font-weight: 800; font-style: italic; font-stretch: 75%; letter-spacing: -0.02em; line-height: 1; white-space: nowrap; font-variant-numeric: tabular-nums; }
.rm-q { position: absolute; inset: 0; opacity: 0; }
.rm-q > *, .rm-shade { position: absolute; left: 0; top: 0; white-space: nowrap; }
.rm-shade { right: 0; bottom: 0; }
.rm-q button { margin: 0; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; pointer-events: auto; outline: none; }
.rm-60 { font: 600 calc(var(--u) * 60px)/1.05 var(--font); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.rm-key { font: 600 calc(var(--u) * 44px)/1 var(--font); color: rgb(255 255 255 / 0.55); }

/* the lobby: the question and its answers, in #lb-ask */
#lb-ask h3 { margin: 0; font: 600 calc(var(--u) * 60px)/1.06 var(--font); letter-spacing: -0.024em; color: #fff; text-wrap: balance; }
#lb-ask > :not(h3) { position: absolute; left: 0; top: 0; }
#lb-ask .rm-w { padding: 0; border: 0; background: none; color: #fff; text-align: left; transform-origin: 0 100%; cursor: pointer; }
#lb-ask .rm-w b { display: block; font-size: calc(var(--u) * 88px); transform-origin: 0 100%; }
#lb-ask .rm-w:focus-visible { outline: none; }
#lb-ask .rm-n { font-size: calc(var(--u) * 60px); color: ${GREEN}; }
#lobby:not(.rm-on) #lb-ask > *, #lobby:not(.rm-on) .rm-lights { display: none; }

/* real | fake, the ballot, the push */
.rm-fake b { display: block; font-size: calc(var(--u) * 220px); letter-spacing: -0.03em; transform-origin: 0 84%; }
.rm-fake .res { font-size: calc(var(--u) * 112px); }
.rm-pen .hd { font-size: calc(var(--u) * 116px); }
.rm-pen .rule { position: absolute; left: 0; right: 0; bottom: 0; height: calc(var(--u) * 2px); background: rgb(255 255 255 / 0.34); }
.rm-pen .tx { position: absolute; left: 0; top: 50%; transform: translateY(-50%); font: 650 calc(var(--u) * 60px)/1 var(--font); font-stretch: 84%; letter-spacing: -0.024em; }
.rm-pen .ct { position: absolute; right: 0; top: 0; bottom: 0; width: calc(var(--u) * 110px); overflow: hidden; text-align: right; font-size: calc(var(--u) * 128px); }
.rm-pen .ct i { position: absolute; right: calc(var(--u) * 8px); top: 50%; margin-top: -0.46em; font-style: inherit; }
.rm-pen .ct i + i { color: ${GREEN}; }
.rm-push .hd { font-size: calc(var(--u) * 96px); }
.rm-push .gap { display: block; font-size: calc(var(--u) * 470px); line-height: 0.84; letter-spacing: -0.05em; margin: calc(var(--u) * 34px) 0 calc(var(--u) * 16px) calc(var(--u) * -12px); }
.rm-push .ln { margin-top: calc(var(--u) * 34px); font-size: calc(var(--u) * 88px); min-height: 1em; }
.rm-push .ln b { color: ${GREEN}; }

/* who came, what they sent */
.rm-join .nm { display: block; }
.rm-cheer .em { display: flex; align-items: center; gap: calc(var(--u) * 26px); font-size: calc(var(--u) * 104px); }
.rm-cheer .em span { font-size: calc(var(--u) * 80px); font-style: normal; letter-spacing: 0; }

/* the board, and the dark after it */
body.room-board #ad-chap { visibility: hidden; }
.rm-board > .shade { right: 0; bottom: 0; background: linear-gradient(180deg, rgb(0 0 0 / 0.5), rgb(0 0 0 / 0.66)); }
.rm-line { will-change: transform, opacity; }
.rm-line > * { position: absolute; bottom: 0; white-space: nowrap; line-height: 0.8; }
.rm-line .rk { left: 0; color: rgb(255 255 255 / 0.6); }
.rm-line .pt { right: 0; }
.rm-line .rule { left: 0; right: 0; bottom: calc(var(--u) * -17px); height: calc(var(--u) * 2px); background: rgb(255 255 255 / 0.26); transform-origin: 0 50%; }
.rm-board .ft { font: 500 calc(var(--u) * 44px)/1 var(--font); letter-spacing: -0.012em; color: rgb(255 255 255 / 0.78); }
.rm-last { background: #000; opacity: 1; }
.rm-last p { position: absolute; inset: 0; margin: 0; display: grid; place-content: center; font: 600 calc(var(--u) * 104px)/1.1 var(--font); letter-spacing: -0.028em; text-align: center; opacity: 0; }

/* paper white: the code; the receipt */
#room-code { background: ${PAPER}; }
#room-code > * { position: absolute; }
#room-code p { left: 0; right: 0; margin: 0; text-align: center; color: #111; }
.rm-slot { position: absolute; overflow: hidden; }
.rm-slit { position: absolute; height: calc(var(--u) * 5px); border-radius: 9px; background: #17191a; transform-origin: 50% 50%; transform: scaleX(0); }
.rm-paper { position: absolute; left: 50%; top: 0; transform-origin: 50% 0; filter: drop-shadow(0 calc(var(--u) * 26px) calc(var(--u) * 34px) rgb(60 50 30 / 0.2)) drop-shadow(0 calc(var(--u) * 3px) calc(var(--u) * 5px) rgb(60 50 30 / 0.16)); }
.rm-tape { box-sizing: border-box; height: 100%; display: flex; flex-direction: column; justify-content: space-between; background: #fff; color: #141617; padding: calc(var(--u) * 50px) calc(var(--u) * 46px) calc(var(--u) * 54px); font: 500 var(--fs)/1.2 ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.rm-tape .top { display: flex; align-items: center; justify-content: center; gap: calc(var(--u) * 14px); }
.rm-tape .top svg { width: calc(var(--u) * 66px); height: calc(var(--u) * 66px); }
.rm-tape .top b { font-size: calc(var(--u) * 88px); }
.rm-tape p { margin: 0; display: flex; white-space: pre; }
.rm-tape p.c { justify-content: center; }
.rm-tape p i { flex: 1; overflow: hidden; margin: 0 0.35em; font-style: normal; opacity: 0.5; direction: rtl; }
.rm-tape p i::before { content: "................................"; }
.rm-tape hr { width: 100%; margin: 0; border: 0; border-top: calc(var(--u) * 3px) dashed rgb(20 22 23 / 0.45); }
.rm-tape p.pen { display: block; white-space: normal; font: 800 italic calc(var(--u) * 60px)/1 var(--font); font-stretch: 75%; letter-spacing: -0.012em; text-wrap: balance; }
`;
  D.head.appendChild(css);
  const layer = (id) => { let e = D.getElementById(id); if (!e) { e = D.createElement("div"); e.id = id; e.setAttribute("aria-hidden", "true"); } D.body.appendChild(e); return e; }; // (again) last in the page: above the ad's layers of the same z
  const root = D.createElement("div");
  root.id = "room"; root.setAttribute("aria-hidden", "true");
  D.body.appendChild(root);

  /* text widths, in the stage's own face */
  const pen = D.createElement("canvas").getContext("2d");
  const BIG = (px) => `italic 800 condensed ${px}px Archivo, -apple-system, sans-serif`;
  function wide(text, font, track = 0) { pen.font = font; try { pen.letterSpacing = "0px"; } catch {} return pen.measureText(text).width + track * text.length; }
  const bigW = (text, px) => wide(text, BIG(px), -0.02 * px);

  /* ------------------------------------------------------------ lights: the people of this room
     A light flies in along a curve from the frame's edge, with a short tail, and settles at its slot (a function: the words it
     belongs to move and grow). {x0, y0, slot, t0, dur, r, land, hot}; gone = leaving since. Drawn additively from one sprite. */
  const sprite = (() => {
    const make = (stops) => { const c = D.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d"), r = g.createRadialGradient(64, 64, 0, 64, 64, 64); for (const [o, s] of stops) r.addColorStop(o, s); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return c; };
    return { dot: make([[0, "rgba(255,255,255,1)"], [0.1, "rgba(240,255,245,1)"], [0.16, "rgba(170,245,195,0.62)"], [0.34, "rgba(61,220,106,0.17)"], [0.62, "rgba(61,220,106,0.045)"], [1, "rgba(61,220,106,0)"]]),
      white: make([[0, "rgba(255,255,255,1)"], [0.1, "rgba(255,255,255,1)"], [0.18, "rgba(235,242,246,0.5)"], [0.4, "rgba(214,228,236,0.1)"], [1, "rgba(214,228,236,0)"]]) };
  })();
  class Lights {
    constructor(parent, cls) { this.c = mk(parent, cls || "", null, "canvas"); this.g = this.c.getContext("2d"); this.list = []; this.k = 0; this.size(); }
    size() { const k = Math.min(1.5, W.devicePixelRatio || 1), w = Math.round(innerWidth * k), h = Math.round(innerHeight * k); if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; } this.k = k; }
    begin() { this.size(); const g = this.g; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.c.width, this.c.height); g.setTransform(this.k, 0, 0, this.k, 0, 0); g.globalCompositeOperation = "lighter"; return g; }
    add(o) {
      const a = o.x0 == null ? edge() : [o.x0, o.y0], l = Object.assign({ x0: a[0], y0: a[1], t0: clock(), dur: 1.15 + Math.random() * 0.5, r: 8, bend: (Math.random() - 0.5) * 0.7, seed: Math.random() * 9, hot: 0, img: sprite.dot, gone: 0 }, o);
      if (reduced()) l.dur = 0.001;
      this.list.push(l);
      return l;
    }
    at(l, k) {
      const [x1, y1] = l.slot(l), e = inOut(k) * 0.35 + out3(k) * 0.65, dx = x1 - l.x0, dy = y1 - l.y0, s = Math.sin(Math.PI * e) * l.bend;
      return [l.x0 + dx * e - dy * s * 0.5, l.y0 + dy * e + dx * s * 0.28];
    }
    dot(x, y, r, a, img) { if (a <= 0.004) return; const g = this.g, d = r * 5.4; g.globalAlpha = Math.min(1, a); g.drawImage(img, x - d, y - d, d * 2, d * 2); }
    /* -> true while any of them is on its way */
    draw(t, dim = 1) {
      const u = U(); let moving = false;
      for (const l of this.list) {
        const k = (t - l.t0) / l.dur, r = l.r * u;
        if (k < 0) { moving = true; continue; }
        if (l.gone && t - l.gone > 0.5) { l.dead = true; continue; }
        const fade = l.gone ? 1 - sine((t - l.gone) / 0.5) : 1;
        if (l.gone) moving = true;
        if (k >= 1) {
          if (!l.landed) { l.landed = true; l.hot = t; if (l.land) l.land(l); }
          const [x, y] = l.slot(l), h = Math.exp(-(t - l.hot) / 0.35);
          if (h > 0.02) moving = true;
          this.dot(x, y, r * (1 + 0.9 * h), dim * fade * (0.72 + 0.1 * Math.sin(t * 1.1 + l.seed) + 0.3 * h), l.img);
          if (l.once && t - l.hot > 0.3) l.dead = true;
          continue;
        }
        moving = true;
        const [x, y] = this.at(l, k), g = this.g, up = Math.min(1, k * 5), span = 0.15 / Math.max(0.4, l.dur);
        let px = x, py = y;
        g.strokeStyle = "#8ff0ae"; g.lineCap = "round";
        for (let j = 1; j <= 9; j++) { const q = k - (span * j) / 9; if (q < 0) break; const [qx, qy] = this.at(l, q), f = 1 - j / 10; g.globalAlpha = dim * fade * up * 0.5 * f * f; g.lineWidth = r * 0.95 * f; g.beginPath(); g.moveTo(px, py); g.lineTo(qx, qy); g.stroke(); px = qx; py = qy; }
        this.dot(x, y, r * 1.12, dim * fade * up, l.img);
      }
      if (this.list.some((l) => l.dead)) this.list = this.list.filter((l) => !l.dead);
      return moving;
    }
    remove() { this.c.remove(); this.list = []; }
  }
  /* people come from outside the frame: mostly from below, where the room sits */
  function edge() { const r = Math.random(), w = innerWidth, h = innerHeight; return r < 0.6 ? [Math.random() * w, h + 30] : r < 0.8 ? [-30, h * (0.35 + 0.6 * Math.random())] : [w + 30, h * (0.35 + 0.6 * Math.random())]; }
  /* one light per answer: new answers fly in, a changed mind flies across, slots(i of its option) say where they rest */
  class Crowd {
    constructor(L, slot, o) { this.L = L; this.slot = slot; this.o = o || {}; this.by = {}; }
    set(options, quiet) {
      const extra = [], need = [];
      for (const o of options) {
        const list = (this.by[o.key] = this.by[o.key] || []), n = Math.min(60, num(o.n, 0));
        while (list.length > n) extra.push(list.pop());
        for (let i = list.length; i < n; i++) need.push(o.key);
      }
      need.forEach((key, j) => {
        const l = extra.pop(), list = this.by[key], i = list.length, slot = () => this.slot(key, i), land = () => this.o.land && this.o.land(key);
        if (l) { const [x, y] = l.slot(l); this.L.list = this.L.list.filter((x) => x !== l); list.push(this.L.add(Object.assign({ x0: x, y0: y, slot, land, dur: 0.8 }, this.o.light))); }
        else list.push(this.L.add(Object.assign({ slot, land, t0: clock() + (quiet ? -9 : Math.min(0.5, j * 0.07)) }, quiet ? { landed: true, hot: -9 } : {}, this.o.light)));
      });
      for (const l of extra) l.gone = clock();
    }
    leave() { for (const k in this.by) for (const l of this.by[k]) if (!l.gone) l.gone = clock(); this.by = {}; }
  }
  /* ------------------------------------------------------------ the phones, where they really are
     The world turns the phones in 3D: four empty corner marks inside the device say where its corners land on screen. */
  const DEVICE = { w: 418, h: 906, r: 66 };
  function phone(key) {
    let p = null; try { p = S() && S().phone(key); } catch {}
    const el = p && p.on && p.el && p.el.querySelector(".device");
    if (!el) return null;
    let m = el.$marks;
    if (!m) { m = el.$marks = [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => { const i = D.createElement("i"); i.className = "rm-mark"; i.style.cssText = `position:absolute;left:${x}%;top:${y}%;width:0;height:0;pointer-events:none`; el.appendChild(i); return i; }); }
    const q = m.map((i) => { const r = i.getBoundingClientRect(); return [r.left, r.top]; });
    const xs = q.map((c) => c[0]), ys = q.map((c) => c[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    return x1 - x0 > 20 ? { q, x0, x1, y0, y1, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 } : null;
  }
  function phoneOff() { for (const m of D.querySelectorAll(".rm-mark")) { const d = m.parentNode; m.remove(); if (d) d.$marks = null; } }
  /* the plane of those corners: (u, v) in 0..1 -> the screen, in perspective */
  function plane(q) {
    const [a, b, c, d] = q, sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1], dx1 = b[0] - c[0], dx2 = d[0] - c[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1];
    const det = dx1 * dy2 - dx2 * dy1 || 1e-6, g = (sx * dy2 - dx2 * sy) / det, h = (dx1 * sy - sx * dy1) / det;
    const m = [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0], b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1]];
    return (u, v) => { const z = g * u + h * v + 1; return [(m[0] * u + m[1] * v + m[2]) / z, (m[3] * u + m[4] * v + m[5]) / z]; };
  }
  /* the phone's outline, grown by `o` device px: n points from the bottom's middle round one side to the top's middle */
  function halfRing(o, side, n) {
    const w = DEVICE.w + 2 * o, h = DEVICE.h + 2 * o, r = DEVICE.r + o, a = w / 2 - r, arc = (Math.PI / 2) * r, v = h - 2 * r, len = 2 * a + 2 * arc + v, pts = [];
    for (let i = 0; i <= n; i++) {
      let s = (i / n) * len, x, y;
      if (s <= a) { x = s; y = h / 2; } else if ((s -= a) <= arc) { const f = s / r; x = a + r * Math.sin(f); y = h / 2 - r + r * Math.cos(f); }
      else if ((s -= arc) <= v) { x = w / 2; y = h / 2 - r - s; } else if ((s -= v) <= arc) { const f = s / r; x = a + r * Math.cos(f); y = -h / 2 + r - r * Math.sin(f); } else { x = a - (s - arc); y = -h / 2; }
      pts.push([0.5 + (side * x) / DEVICE.w, 0.5 + y / DEVICE.h]);
    }
    return pts;
  }
  /* where words can stand: beside that phone (no phone: the frame's two halves) */
  function zones(key) {
    const u = U(), w = innerWidth, m = 96 * u, p = phone(key), l = p ? p.x0 - 56 * u : w * 0.42, r = p ? p.x1 + 56 * u : w * 0.58;
    return { p, m, l: [m, Math.max(m + 300 * u, l)], r: [Math.min(w - m - 300 * u, r), w - m] };
  }

  /* ------------------------------------------------------------ the room's code (the server's picture of the audience's link)
     Drawn in whole pixels, so a camera at the back reads it. m modules a side, without the quiet zone. */
  const QR = { url: null, m: 0, d: "", typed: "" };
  async function readCode(phone) {
    const url = (phone && phone.audienceUrl) || null;
    QR.typed = String((phone && phone.typed) || url || "").replace(/^https?:\/\//, "");
    if (url === QR.url) return;
    QR.url = url; QR.m = 0;
    if (!url) return;
    try {
      const svg = await (await fetch("/__stage/qr.svg", { cache: "no-store" })).text(), n = Number((/viewBox="0 0 (\d+)/.exec(svg) || [])[1]), d = (/<path d="([^"]+)"/.exec(svg) || [])[1];
      if (QR.url === url && n > 20 && d) { QR.m = n - 8; QR.d = d; sizeCode(); }
    } catch {}
  }
  const modulePx = (size) => { const k = W.devicePixelRatio || 1; return Math.ceil((size * U() * k) / QR.m) / k; }; // at least `size` of 1080
  function sizeCode() { // the lobby's: 760 and up, 60 of white around it
    const img = D.getElementById("lb-qr-img");
    if (!img || !QR.m) return;
    const px = modulePx(760), size = (QR.m + 8) * px, edge = Math.round(4 * px - 60 * U()); // the picture has 4 modules of white of its own
    img.style.width = img.style.height = size + "px"; img.style.margin = -edge + "px";
    img.parentNode.style.width = img.parentNode.style.height = size - 2 * edge + "px";
  }
  function showCode(o) {
    if (!QR.m) return; // no phones can come: the invite stays on the film's own phone
    const el = layer("room-code"), size = QR.m * modulePx(800);
    const top = Math.round((innerHeight - size - 96 * U()) / 2), left = Math.round((innerWidth - size) / 2); // on whole pixels too
    el.innerHTML = `<svg width="${size}" height="${size}" viewBox="4 4 ${QR.m} ${QR.m}" shape-rendering="crispEdges" style="left:${left}px;top:${top}px"><path fill="#000" d="${QR.d}"/></svg><p class="rm-60" style="top:${Math.round(top + size + 34 * U())}px">${esc((o && o.text) || "")}</p>`;
    timers.push({ t: clock() + num(o && o.hold, 4.8), fn: hideCode });
  }
  function hideCode() { const el = D.getElementById("room-code"); if (el) el.remove(); }

  /* ------------------------------------------------------------ the lobby: what did you promise yourself? */
  const LB = { el: null, h: null, words: [], lights: null, crowd: null, on: false, part: null, box: null, w: 0 };
  const lobbyUp = () => { const l = D.getElementById("lobby"); return !!(l && !l.hidden && D.body.classList.contains("fx-lobby")); };
  function lobbyMount() {
    if (LB.el) return true;
    LB.el = D.getElementById("lb-ask"); LB.host = D.getElementById("lobby");
    if (!LB.el || !LB.host) return false;
    LB.h = mk(LB.el, "", "", "h3");
    if (W.ResizeObserver) { const o = new ResizeObserver(() => { LB.box = null; if (LB.part) LB.part.rest = false; }); o.observe(LB.h); o.observe(LB.el); } // the type arrives a little after the page
    LB.lights = new Lights(LB.host, "rm-lights");
    LB.crowd = new Crowd(LB.lights, lobbySlot, { light: { r: 10 }, land: (key) => { const w = LB.words.find((x) => x.key === key); if (w) w.hit = clock(); } });
    return true;
  }
  function lobbyWords(opts) {
    if (LB.words.length === opts.length && LB.words.every((w, i) => w.key === opts[i].key)) return;
    for (const w of LB.words) { w.b.remove(); w.n.remove(); w.k.remove(); }
    LB.words = opts.map((o, i) => {
      const b = mk(LB.el, "rm-w", '<b class="rm-big">' + esc(o.text) + "</b>", "button");
      b.type = "button"; b.tabIndex = -1;
      b.addEventListener("click", () => { b.blur(); answer("promise", o.key); });
      return { key: o.key, text: o.text, b, t: b.firstChild, n: mk(LB.el, "rm-n rm-big", ""), k: mk(LB.el, "rm-key", String(i + 1)), v: 0, s: 0, hit: -9 };
    });
    LB.w = 0;
  }
  /* four lines, each as large as its share of the answers; its lights stand under it */
  const LOB = { min: 62, max: 88 }; // px of 1080
  function lobbyTick(t, dt) {
    const u = U(), box = LB.box || (LB.box = (() => { const r = LB.el.getBoundingClientRect(); return { x: r.left, y: r.top, w: LB.el.clientWidth, h: LB.el.clientHeight, top: LB.h.offsetHeight }; })()), words = LB.words, snap = !LB.w;
    if (!words.length) return;
    LB.w = box.w;
    const total = words.reduce((a, w) => a + w.v, 0), top = Math.max(1, ...words.map((w) => w.v)), warm = clamp(total / 4, 0, 1), foot = 104 * u; // below them: who is in, and Play
   
    const y0 = box.top + 14 * u, pitch = Math.min(134 * u, (box.h - foot - y0) / words.length), k = Math.min(1, pitch / (104 * u));
    let moving = false;
    words.forEach((w, i) => {
      const want = k * lerp(78, LOB.min + (LOB.max - LOB.min) * Math.pow(w.v / top, 1.1), warm), was = w.s, h = Math.exp(-(t - w.hit) / 0.3);
      w.s = snap ? want : glide(w.s, want, dt, 0.32);
      if (Math.abs(w.s - was) > 0.02 || h > 0.02) moving = true;
      w.y = y0 + (i + 1) * pitch - 32 * u; w.w = bigW(w.text, w.s * u);
      put(w.b, "transform", `translate(0px,${(w.y - 88 * u * 0.87).toFixed(1)}px)`); put(w.t, "transform", `scale(${((w.s / 88) * (1 + 0.03 * h)).toFixed(4)})`);
      put(w.t, "transformOrigin", "0 87%"); put(w.t, "opacity", (total ? 0.6 + 0.4 * clamp(w.v / top, 0, 1) + 0.3 * h : 1).toFixed(2));
      put(w.n, "transform", `translate(${(w.w + 22 * u).toFixed(1)}px,${(w.y - 60 * u * 0.87).toFixed(1)}px)`); put(w.n, "opacity", w.v ? "1" : "0");
      put(w.k, "transform", `translate(${(box.w - 40 * u).toFixed(1)}px,${(w.y - 40 * u).toFixed(1)}px)`); put(w.k, "opacity", total || following() ? "0" : "1");
    });
    LB.lights.begin();
    if (LB.lights.draw(t)) moving = true;
    LB.part.rest = !moving;
  }
  function lobbySlot(key, i) {
    const u = U(), w = LB.words.find((x) => x.key === key), b = LB.box;
    if (!w || !b) return [innerWidth / 2, innerHeight];
    return [b.x + (i + 0.5) * Math.min(30 * u, b.w / Math.max(1, w.v)), b.y + w.y + 23 * u];
  }
  function lobbyView(v) {
    const a = v.ask && v.ask.id === "promise" ? v.ask : null, up = lobbyUp(), n = num(v.following, 0);
    const on = up && !!a && pstate() !== "playing" && lobbyMount(), inn = D.getElementById("lb-in"), url = D.getElementById("lb-url");
    const pitch = D.getElementById("lb-pitch"), logo = ((((COPY && COPY.steps) || {}).next || {}).titles || []).find((t) => t && t.kind === "logo");
    if (up && pitch && logo && typeof logo.text === "string") say(pitch, logo.text); // without phones the lobby is a poster: the end card's line
    if (up && inn) say(inn, n ? n + " joined" : "");
    if (up && url) { const t = QR.typed && QR.typed.length < 30; url.classList.toggle("note", !t); say(url, t ? QR.typed : QR.url ? "Use the same Wi-Fi as this laptop." : ""); }
    if (LB.host) LB.host.classList.toggle("rm-on", on || (LB.on && !up)); // it leaves with the lobby, not before it
    if (!on) { if (LB.on && !up) setTimeout(() => { if (!lobbyUp()) lobbyStop(); }, 800); else if (LB.on) lobbyStop(); return; }
    const fresh = !LB.on;
    say(LB.h, a.title || "");
    lobbyWords(a.options || []);
    for (const w of LB.words) { const o = a.options.find((x) => x.key === w.key); w.v = num(o && o.n, 0); say(w.n, w.v || ""); }
    LB.box = null; LB.on = true;
    if (!LB.part) LB.part = add({ tick: lobbyTick, rest: false });
    LB.part.rest = false;
    LB.crowd.set(a.options || [], fresh);
  }
  function lobbyStop() {
    LB.on = false; LB.w = 0;
    if (LB.part) { drop(LB.part); LB.part = null; }
    if (LB.crowd) { LB.crowd.by = {}; LB.lights.list = []; LB.lights.begin(); }
    if (LB.host) LB.host.classList.remove("rm-on");
  }
  W.addEventListener("resize", () => { LB.box = null; sizeCode(); if (LB.part) LB.part.rest = false; });

  /* ------------------------------------------------------------ the promises: the film's first picture and its last (WebGL)
     The words are drawn once into an atlas (one strip per word). Their text is a quad per word; their dust is a point for every
     few pixels of that text. Both know when their spot arrives (arr), when it goes (rel) and when it is back (back), so the text
     wears away exactly where the dust lifts off, and stands again exactly where it lands. uT: seconds since the start, uC: since
     "collapse", uB: since "rebuild" (each -1 when that isn't on). uW = per word: how fast it comes toward us, a sideways drift,
     its brightness. */
  const GLSL = `
precision highp float;
uniform vec2 uR; uniform float uT, uC, uB, uK; uniform vec4 uW[4];
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p) { return noise(p) * 0.6 + noise(p * 2.3 + 7.1) * 0.28 + noise(p * 5.1 + 3.7) * 0.12; }
float arr(vec2 p, float w) { return 0.04 + w * 0.12 + 0.34 * p.x / uR.x + 0.3 * fbm(p / (170.0 * uK)); }
float back(vec2 p) { return 1.0 + 0.62 * (1.0 - p.y / uR.y) + 0.52 * fbm(p / (150.0 * uK)); } // the lowest words first; all of them by 2.2
float rel(vec2 p) { vec2 d = (p - uR * 0.5) / uR; float k = smoothstep(0.03, 0.42, abs(d.y) + 0.10 * abs(d.x)); return 0.66 * k + (0.34 + 0.3 * k) * fbm(p / (120.0 * uK)); }
`;
  const VQ = GLSL + `
attribute vec4 a; attribute vec2 b; varying vec2 vUV, vH; varying float vW, vD;
void main() { vec4 w = uW[int(a.z)]; vec2 p = uR * 0.5 + (a.xy - uR * 0.5) * (1.0 + w.x * uT) + vec2(w.y, 0.0) * uT; vUV = b; vH = a.xy; vW = a.z; vD = w.z; gl_Position = vec4(p / uR * vec2(2, -2) + vec2(-1, 1), 0, 1); }`;
  const FQ = GLSL + `
uniform sampler2D uA; varying vec2 vUV, vH; varying float vW, vD;
void main() {
  vec4 c = texture2D(uA, vUV); float g = hash(floor(vH / 2.0)) * 0.12;
  float k = smoothstep(0.0, 0.16, uT - arr(vH, vW) - 0.62 - g * 1.6), hot = 0.0;
  if (uB >= 0.0) { float r = uB - back(vH) - g; k = smoothstep(-0.04, 0.06, r); hot = smoothstep(0.0, 0.06, r) * (1.0 - smoothstep(0.06, 0.5, r)); }
  if (uC >= 0.0) { float r = uC - rel(vH) - g; k *= 1.0 - smoothstep(0.0, 0.05, r); hot = smoothstep(-0.16, 0.0, r); }
  gl_FragColor = c * vD * k * (1.0 + 0.35 * hot);
}`;
  const VP = GLSL + `
uniform float uP; attribute vec4 a; attribute float g; varying vec4 vC; varying float vS;
void main() {
  vec4 w = uW[int(a.z)]; vec2 h = a.xy; float s = a.w, s2 = fract(s * 57.31), s3 = fract(s * 113.71), s4 = fract(s * 191.37), gr = hash(floor(h / 2.0)) * 0.12;
  vec2 p = uR * 0.5 + (h - uR * 0.5) * (1.0 + w.x * uT) + vec2(w.y, 0.0) * uT;
  vec3 col = mix(vec3(0.96, 0.97, 0.965), vec3(0.24, 0.86, 0.42), g) * w.z; float al = 0.0, size = uP;
  if (uB >= 0.0) { // back: what fell lies on the floor, stirs, and climbs into its place
    float t = uB - (back(h) + gr) + 0.96, k = clamp(t / 0.96, 0.0, 1.0), e = k * k * (3.0 - 2.0 * k), f = 1.0 - e;
    vec2 o = vec2(h.x + (s2 - 0.5) * uR.x * 0.5, uR.y * (0.968 - (0.012 + 0.05 * fbm(vec2(h.x / (210.0 * uK), 3.0))) * s3 * s3 * (0.4 + s4))), n = vec2(fbm(h / 240.0 / uK + vec2(uB * 0.6, s * 0.3)), fbm(h / 240.0 / uK + vec2(17.0, uB * 0.6))) - 0.5;
    p = mix(o, p, vec2(pow(k, 1.5), e * e * 0.35 + e * 0.65)) + n * 520.0 * uK * sin(3.14159 * e) + vec2(0.0, -5.0 * s4 * uK) * smoothstep(0.0, 0.5, uB) * (1.0 - k);
    al = smoothstep(0.0, 0.4 + 0.3 * s4, uB) * mix(0.34, 1.0, smoothstep(0.0, 0.5, k)) * (k < 1.0 ? 1.0 : 0.0); col = mix(vec3(0.42, 0.45, 0.45), col, smoothstep(0.1, 0.8, k)); size *= mix(0.8 + 0.9 * s4 * s4, 1.0, e);
  } else if (uC < 0.0) { // gathering: dust from all over the dark, curling into its place
    float k = clamp((uT - arr(h, a.z) - gr) / 0.74, 0.0, 1.0), e = 1.0 - pow(1.0 - k, 3.2), f = 1.0 - e;
    vec2 o = vec2(s2, s3) * uR * vec2(1.3, 1.5) - uR * vec2(0.15, 0.25), n = vec2(fbm(h / 260.0 / uK + s * 0.4 + uT * 0.5), fbm(h / 260.0 / uK + 31.0 - uT * 0.5)) - 0.5;
    p = mix(p, mix(p, o, 0.42) + n * 420.0 * uK, f);
    al = k > 0.0 && k < 1.0 ? smoothstep(0.0, 0.5, k) * (1.0 - smoothstep(0.9, 1.0, k)) * mix(0.35, 1.0, e) : 0.0; size *= mix(1.0 + 1.6 * s4 * s4, 1.0, e);
  } else { // gone: lifts, catches the draught, falls like ash
    float t = uC - rel(h) - gr;
    if (t > 0.0) {
      float life = mix(0.75, 1.6, s2), q = t / life, near = smoothstep(0.972, 1.0, s3);
      vec2 n = vec2(fbm(h / 210.0 / uK + vec2(uC * 0.55, 0.0)), fbm(h / 210.0 / uK + vec2(9.0, uC * 0.55))) - 0.5, n2 = vec2(noise(h / 46.0 / uK + uC * 1.3), noise(h / 46.0 / uK + 5.0 - uC * 1.3)) - 0.5;
      p += uK * (vec2(46.0 + 190.0 * s4, -34.0 * s3) * t + (n * 640.0 + n2 * 150.0) * t * (0.35 + 0.65 * min(t, 1.0)) + vec2(0.0, 1.0) * (70.0 + 250.0 * s2) * t * t);
      p = uR * 0.5 + (p - uR * 0.5) * (1.0 + near * 0.9 * t);
      al = (1.0 - smoothstep(0.25, 1.0, q)) * (near > 0.0 ? 0.2 : 1.0);
      vec2 m = (p - uR * 0.5) / (uK * vec2(560.0, 92.0)); al *= mix(1.0, smoothstep(0.55, 1.5, length(m)), 0.86 * smoothstep(0.0, 0.3, t)); // the sentence stands clear
      col = mix(col, mix(vec3(0.5, 0.53, 0.54), vec3(0.2, 0.62, 0.34), step(0.93, s4)), smoothstep(0.0, 0.7, t));
      size *= mix(1.0, 0.62, q) * (1.0 + near * 7.0);
      if (q >= 1.0) al = 0.0;
    }
  }
  vC = vec4(col, 1.0) * al; vS = size; gl_PointSize = max(1.0, size); gl_Position = vec4(al > 0.002 ? p / uR * vec2(2, -2) + vec2(-1, 1) : vec2(9.0), 0, 1);
}`;
  const FP = `precision highp float; varying vec4 vC; varying float vS;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0, k = vS < 3.5 ? 1.0 : 1.0 - smoothstep(0.35, 1.0, d); gl_FragColor = vC * k; }`;
  const ASH_S = 2.9; // from "collapse" to black
  const FILMS = {
    el: null, part: null, gl: null, list: [], t0: 0, c0: null,
    /* the poster: the most promised largest, the block centred, each line with its count. Nobody picked anything: the question's
       own answers, all of one size, with no number anywhere */
    lay(opts) {
      const u = U(), w = innerWidth, h = innerHeight, all = opts.map((o, i) => ({ key: o.key, text: String(o.text), n: num(o.n, 0), i })), made = all.filter((x) => x.n > 0), list = (made.length ? made : all).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 4);
      const line = (x, px) => bigW(x.text, px) + (x.n ? px * 0.16 + bigW(String(x.n), px) : 0), top = list[0].n;
      for (const x of list) x.k = top ? Math.min(0.36 + 0.64 * Math.pow(x.n / top, 0.9), line(list[0], 100) / line(x, 100)) : 1; // none wider than the first
      const sumH = list.reduce((a, x) => a + x.k * 0.94, 0), maxW = Math.max(...list.map((x) => line(x, 100) * x.k)) / 100, size = Math.min((w * 0.84) / maxW, (h * 0.72) / sumH, 440 * u), x0 = w / 2 - (maxW * size) / 2;
      let y = h / 2 - (sumH * size) / 2;
      for (const x of list) { x.px = x.k * size; x.x = x0; x.y = y + x.px * 0.84; y += x.px * 0.94; }
      return list;
    },
    /* one strip per word; -> {cv, strips [{x, y, w, h (on screen), v (its top in the atlas)}]} */
    raster(list, k) {
      const strips = []; let v = 0, mw = 0;
      for (const x of list) { x.tw = bigW(x.text, x.px); const s = { x: x.x - x.px * 0.14, y: x.y - x.px * 0.98, w: x.tw + x.px * 0.5 + bigW(String(x.n), x.px), h: x.px * 1.32, v }; strips.push(s); v += s.h; mw = Math.max(mw, s.w); }
      const cv = D.createElement("canvas"); cv.width = Math.ceil(mw * k); cv.height = Math.ceil(v * k);
      const g = cv.getContext("2d", { willReadFrequently: true });
      g.scale(k, k); g.textBaseline = "alphabetic";
      list.forEach((x, i) => {
        const s = strips[i], y = s.v + x.y - s.y;
        g.font = BIG(x.px); try { g.letterSpacing = (-0.02 * x.px).toFixed(2) + "px"; } catch {}
        g.fillStyle = "#f5f7f6"; g.fillText(x.text, x.x - s.x, y);
        if (x.n) { g.fillStyle = GREEN; g.fillText(String(x.n), x.x - s.x + x.tw + x.px * 0.16, y); }
      });
      return { cv, strips, w: mw, h: v };
    },
    promises() { this.begin(null); },
    /* the end: dur = how long they take to stand again */
    rebuild(dur) { this.begin(Math.max(0.5, num(dur, 2.2))); },
    begin(back) {
      const a = askOf("promise"), r = resultOf("promise"), c = a || !r ? null : r.counts || {};
      const opts = a ? a.options : optsOf("promise").map((o) => ({ key: o.key, text: o.text, n: num(c && c[o.key], 0) }));
      this.stop();
      if (!opts.length) return;
      this.house = !opts.some((o) => num(o.n, 0) > 0);
      const el = (this.el = layer("room-film"));
      el.textContent = ""; el.style.background = "#000";
      this.list = this.lay(opts); this.t0 = clock(); this.c0 = null; this.back = back;
      try { if (!this.start()) this.plain(); } catch (err) { console.warn("stage-room:", err); this.gl = null; el.textContent = ""; this.plain(); }
      this.part = add({ tick: (t) => this.tick(t), end: () => this.clear() });
    },
    start() {
      if (reduced()) return false;
      const k = (this.k = Math.min(1.5, W.devicePixelRatio || 1)), cv = mk(this.el, "", null, "canvas");
      cv.width = Math.round(innerWidth * k); cv.height = Math.round(innerHeight * k);
      const gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
      if (!gl) return false;
      const prog = (vs, fs, at) => {
        const p = gl.createProgram();
        for (const [ty, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(ty); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
        at.forEach((n, i) => gl.bindAttribLocation(p, i, n));
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {}; for (const n of ["uR", "uT", "uC", "uB", "uK", "uW", "uP", "uA"]) u[n] = gl.getUniformLocation(p, n);
        return { p, u };
      };
      this.gl = gl;
      this.quad = prog(VQ, FQ, ["a", "b"]); this.dust = prog(VP, FP, ["a", "g"]);
      this.bq = gl.createBuffer(); this.bp = gl.createBuffer(); this.tex = gl.createTexture();
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.clearColor(0, 0, 0, 0);
      const top = this.list[0].n;
      this.uW = new Float32Array(16);
      this.list.forEach((x, i) => this.uW.set([0.03, 0, top ? 0.62 + 0.38 * Math.pow(x.n / top, 0.7) : 1, 0], i * 4));
      this.load();
      return true;
    },
    /* the atlas and its dust to the card (again when a late answer changes a count) */
    load() {
      const gl = this.gl, k = this.k, A = this.raster(this.list, k), q = [], W1 = A.cv.width, H1 = A.cv.height;
      A.strips.forEach((s, i) => { const c = [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]]; for (const [x, y] of c) q.push(s.x + x * s.w, s.y + y * s.h, i, 0, (x * s.w * k) / W1, ((s.v + y * s.h) * k) / H1); });
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bq); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(q), gl.STATIC_DRAW); this.nq = q.length / 6;
      gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, A.cv);
      for (const [n, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, n, v);
      const d = A.cv.getContext("2d").getImageData(0, 0, W1, H1).data, st = Math.max(2, Math.round(2 * k * U())), out = [];
      let si = 0;
      for (let y = 0; y < H1; y += st) {
        while (si < A.strips.length - 1 && y >= A.strips[si + 1].v * k) si++;
        const s = A.strips[si];
        for (let x = 0; x < W1; x += st) { const j = (y * W1 + x) * 4; if (d[j + 3] > 110) out.push(s.x + x / k, s.y + y / k - s.v, si, Math.random(), d[j] < 150 ? 1 : 0); }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, this.bp); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(out), gl.STATIC_DRAW); this.np = out.length / 5; this.px = st * 1.15;
    },
    recount(a) { // a late answer, while the words still stand
      if (!this.gl || this.c0 != null) return;
      let news = false;
      for (const x of this.list) { const o = (a.options || []).find((y) => y.key === x.key), n = num(o && o.n, x.n); if (n !== x.n && n > 0) { x.n = n; news = true; } }
      if (news) this.load();
    },
    collapse() { if (this.el && this.c0 == null) this.c0 = clock(); },
    tick(t) {
      const uT = t - this.t0, uC = this.c0 == null ? -1 : t - this.c0, uB = this.back ? (uT * 2.2) / this.back : -1;
      if (uC > ASH_S || uT > 30) return false;
      if (this.house && !this.back && uT > 0.15 && uT < 0.6) { const c = D.getElementById("ad-cards"); if (c && c.textContent.trim()) return false; } // the film has its own words here
      if (!this.gl) { this.el.firstChild.style.opacity = (uC >= 0 ? 1 - sine(uC / 0.9) : sine(uT / (this.back || 0.6))).toFixed(3); return true; }
      const gl = this.gl;
      gl.viewport(0, 0, this.gl.drawingBufferWidth, this.gl.drawingBufferHeight); gl.clear(gl.COLOR_BUFFER_BIT);
      const use = (P, buf, n2, stride) => {
        gl.useProgram(P.p); gl.uniform2f(P.u.uR, innerWidth, innerHeight); gl.uniform1f(P.u.uT, uT); gl.uniform1f(P.u.uC, uC); gl.uniform1f(P.u.uB, uB); gl.uniform1f(P.u.uK, U()); gl.uniform4fv(P.u.uW, this.uW);
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
        gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, n2, gl.FLOAT, false, stride, 16);
      };
      use(this.quad, this.bq, 2, 24); gl.uniform1i(this.quad.u.uA, 0); gl.drawArrays(gl.TRIANGLES, 0, this.nq);
      if (uC >= 0 || (uB < 0 ? uT < 2.4 : uB < 2.4)) { use(this.dust, this.bp, 1, 20); gl.uniform1f(this.dust.u.uP, this.px); gl.drawArrays(gl.POINTS, 0, this.np); }
      return true;
    },
    plain() { // no WebGL, or less motion wanted: the same words, a plain fade
      const A = this.raster(this.list, 1), cv = mk(this.el, "", null, "canvas"), g = cv.getContext("2d");
      cv.width = innerWidth; cv.height = innerHeight; cv.style.opacity = "0";
      for (const s of A.strips) g.drawImage(A.cv, 0, Math.round(s.v), A.cv.width, Math.floor(s.h), s.x, s.y, A.cv.width, Math.floor(s.h));
    },
    stop() { if (this.part) drop(this.part); },
    clear() {
      this.part = null; this.c0 = null;
      if (this.gl) { try { const x = this.gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch {} this.gl = null; }
      if (this.el) { this.el.remove(); this.el = null; }
    },
  };
  /* ------------------------------------------------------------ the questions on screen
     Each ui: {view(ask, view), tick(t, dt) -> false when gone, close(outcome, result) -> seconds until the film can go on, gone:
     since when it is leaving, off: the finger's next target that takes it away, end()}. After its close a picture stays until
     the finger sets off for that target (a close-up, or the cut to it), the next step comes, or its own time is up. */
  let Q = null; // the question that is open on screen: {id, ms, t0, live, ui, closing}
  let shown = null; // its picture, which may outlast it
  const FADE = 0.28;
  const leave = (ui) => { if (ui && ui.gone == null) ui.gone = clock(); };
  const fade = (ui, t) => (ui.gone == null ? 1 : 1 - sine((t - ui.gone) / FADE));
  const past = (ui, t) => ui.gone != null && t - ui.gone > FADE;
  const isLive = (q, t) => sine((t - q.live) / 0.25); // 0 while it can only be read, 1 once it can be answered
  /* the time that is left: a white line along the foot of the frame, from the moment it can be answered */
  function countdown(g, q, t, a) {
    if (t < q.live) return;
    const u = U(), k = clamp(1 - (t - q.live) / (q.ms / 1000), 0, 1), w = innerWidth * 0.5 * k, h = 10 * u;
    g.globalCompositeOperation = "source-over"; g.globalAlpha = a; g.fillStyle = "#fff"; g.fillRect(innerWidth / 2 - w, innerHeight - (root.classList.contains("over") ? 0 : barH()) - h, w * 2, h); g.globalCompositeOperation = "lighter";
  }
  const inLine = (a, did) => { const n = following(); return n ? Math.max(0, n - num(a.waiting, 0)) + " of " + n + " " + did : ""; };
  /* beside a phone: the wider side of it, {x, w, right} and the shade that carries the words there */
  function beside(key, most) {
    const z = zones(key), u = U(), wl = z.l[1] - z.l[0], wr = z.r[1] - z.r[0], right = wr >= wl, w = Math.min(most * u, right ? wr : wl);
    return { u, p: z.p, right, w, x: right ? z.r[0] + Math.min(40 * u, wr - w) : z.l[1] - w };
  }
  /* the gap between that phone and the next one, on the side where it is wider: [x0, x1] */
  function gapBy(key) {
    const p = phone(key), m = 96 * U(); if (!p) return [m, innerWidth * 0.4];
    let l = m, r = innerWidth - m; const c = (p.x0 + p.x1) / 2;
    for (const k of (W.Stage && W.Stage.phones ? W.Stage.phones() : [])) { const q = k === key ? null : phone(k); if (q) { if ((q.x0 + q.x1) / 2 < c) l = Math.max(l, q.x1); else r = Math.min(r, q.x0); } }
    return p.x0 - l >= r - p.x1 ? [l, p.x0] : [p.x1, r];
  }
  const sideShade = (b, k) => { const u = b.u, a = b.right ? b.x - 150 * u : innerWidth - b.x - b.w - 150 * u; return `linear-gradient(${b.right ? "90deg" : "270deg"}, rgb(0 0 0 / 0) ${Math.round(a)}px, rgb(0 0 0 / ${k * 0.82}) ${Math.round(a + 190 * u)}px, rgb(0 0 0 / ${k}) 62%, rgb(0 0 0 / ${Math.min(0.86, k + 0.2).toFixed(2)}) 100%)`; };

  /* every tap is a light that flies into the group and becomes a name */
  function joinUI(q) {
    const el = mk(root, "rm-q rm-join"), shade = mk(el, "rm-shade"), L = new Lights(el), ct = mk(el, "rm-60"), people = [];
    let cap = Math.max(1, following()), end = null, b = null;
    const grid = () => { const n = Math.max(cap, people.length), c = n <= 6 ? 1 : n <= 14 ? 2 : 3, rows = Math.ceil(n / c), fs = n <= 6 ? 104 : n <= 14 ? 76 : n <= 30 ? 56 : 46; return { c, rows, fs, dy: Math.min(fs * 1.42, 800 / rows) }; };
    const at = (i) => { const g = grid(), u = b.u, w = b.w / g.c, x = b.x + (i % g.c) * w, top = innerHeight / 2 - (g.rows * g.dy * u) / 2 + 46 * u; return { x, y: top + (Math.floor(i / g.c) + 0.5) * g.dy * u, w, fs: g.fs * u }; };
    const ui = {
      view(a) {
        const who = a.who || [], n = a.who ? who.length : num(a.total, 0);
        cap = Math.max(cap, following());
        for (let i = people.length; i < Math.min(n, 39); i++) {
          const e = mk(el, "nm rm-big", esc(who[i] ? who[i].name : "")), x = { e, hit: null };
          people.push(x);
          L.add({ slot: () => { if (!b) return [innerWidth / 2, innerHeight / 2]; const s = at(i); return [s.x + s.fs * 0.2, s.y]; }, r: 12, t0: clock() + 0.05 * (i % 4), dur: 0.8 + Math.random() * 0.25, land: () => { x.hit = clock(); note(i % 8, 0.6); } });
        }
        say(ct, inLine(a, "joined"));
      },
      tick(t) {
        if (past(ui, t)) return false;
        b = beside("mom", 1180);
        const u = b.u, g = grid();
        el.style.opacity = (fade(ui, t) * sine((t - q.t0) / 0.3)).toFixed(3);
        put(shade, "background", sideShade(b, 0.62));
        put(ct, "transform", `translate(${b.x.toFixed(1)}px,${(innerHeight / 2 - (g.rows * g.dy * u) / 2 - 70 * u).toFixed(1)}px)`);
        people.forEach((x, i) => {
          const s = at(i), k = x.hit == null ? 0 : out3((t - x.hit) / 0.35), size = Math.min(s.fs, (s.fs * (s.w - s.fs * 0.75)) / Math.max(1, bigW(x.e.textContent, s.fs)));
          put(x.e, "fontSize", size.toFixed(1) + "px"); put(x.e, "opacity", k.toFixed(3));
          put(x.e, "transform", `translate(${(s.x + s.fs * 0.55 - (1 - k) * 18 * u).toFixed(1)}px,${(s.y - size * 0.52).toFixed(1)}px)`);
        });
        const c = L.begin(); if (end == null) countdown(c, q, t, 1);
        L.draw(t);
        if (end != null && t - end > 1.6) leave(ui);
        return true;
      },
      close(out, r) { if (r.who) ui.view({ who: r.who, waiting: following() - r.who.length }); end = clock(); return 0.3; },
      end() { el.remove(); phoneOff(); },
    };
    return ui;
  }

  /* the push: the meter is the room's taps and nothing else */
  function pushUI(q, a) {
    const el = mk(root, "rm-q rm-push"), shade = mk(el, "rm-shade"), L = new Lights(el), W0 = words("push");
    const col = mk(el, "col", '<div class="rm-big hd"></div><b class="gap rm-big">' + GAP + '</b><div class="rm-60 un"></div><div class="ln rm-big"></div>'), [hd, gapE, un, ln] = col.children;
    const half = [1, -1].map((s) => halfRing(26, s, 90));
    let lv = 0, want = 0, seen = 0, taps = 0, gap = GAP, tick0 = -9, full = null, end = null, made = false, rate = 0, sparks = 0, beat = 0, heads = null;
    const ring = (g, pts, w, a0, color) => { if (pts.length < 2) return; g.globalAlpha = a0; g.strokeStyle = color; g.lineWidth = w; g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.stroke(); };
    const win = () => { if (made) return; made = true; world("pulse", 0.8); note(9, 0.8); };
    const ui = {
      off: /^post/i,
      view(x, v) {
        want = num(x.level, 0); taps = num(v.taps, 0);
        if (x.full && x.ready && end == null) win();
      },
      taps(n) { // every tap a spark, as many as the eye can tell apart
        rate += n;
        const t = clock();
        for (let i = 0; i < Math.min(n, 4) && sparks < 14; i++) { sparks++; L.add({ slot: () => (heads ? heads[i % 2] : [innerWidth / 2, innerHeight / 2]), t0: t + i * 0.03, dur: 0.42 + Math.random() * 0.22, r: 5.5, once: true, bend: (Math.random() - 0.5) * 1.1, land: () => { sparks--; } }); }
        note(Math.floor(lv * 12), 0.3);
      },
      tick(t, dt) {
        if (past(ui, t)) return false;
        const b = beside("ollie", 1060), u = b.u, p = b.p, on = isLive(q, t);
        seen = glide(seen, playing() ? 1 : 0, dt, 0.16); // nobody to tap: nothing to see
        lv = glide(lv, made ? 1 : Math.min(want, 0.985), dt, 0.12); // full but the form isn't: it stops short, and waits
        if (made && lv > 0.99) lv = 1;
        if (lv === 1 && full == null) full = t;
        const g1 = made ? 0 : Math.max(1, GAP - Math.floor(want * GAP + 0.001)), short = end != null && !made;
        if (g1 !== gap) { gap = g1; tick0 = t; say(gapE, gap); if (seen > 0.4) note(GAP - gap, 0.6); }
        say(un, gap === 1 ? "point behind first place" : "points behind first place");
        const wait = !made && !short && want >= 0.8;
        say(hd, wait ? W0.hold || a.title : a.title || ""); put(hd, "color", wait ? GREEN : ""); put(hd, "visibility", made || short ? "hidden" : "visible");
        say(ln, made && end != null ? fill(W0.made) : short ? W0.short || "" : taps ? many(taps, "tap") : noPhones() ? "Press the space bar" : "");
        rate *= Math.exp(-dt / 0.7);
        if (t - beat > 0.1) { beat = t; world("energy", end != null ? 0 : clamp(rate / (3.2 * Math.max(1, following())), 0, 1)); }
        el.style.opacity = (seen * fade(ui, t) * out3((t - q.t0) / 0.5)).toFixed(3);
        put(shade, "background", sideShade(b, 0.62));
        const jolt = Math.exp(-(t - tick0) / 0.16), ch = col.offsetHeight;
        put(col, "opacity", (0.45 + 0.55 * on).toFixed(3)); put(col, "transform", `translate(${b.x.toFixed(1)}px,${(innerHeight / 2 - ch / 2).toFixed(1)}px)`);
        put(gapE, "transform", `translateY(${(jolt * 22 * u).toFixed(1)}px)`); put(gapE, "opacity", (1 - 0.75 * jolt).toFixed(3)); put(gapE, "color", made ? GREEN : "#fff");
        const g = L.begin();
        if (p) {
          const at = plane(p.q), hot = full == null ? 0 : Math.exp(-(t - full) / 0.35), k = p.w / 400;
          g.lineJoin = g.lineCap = "round";
          const R2 = half.map((h) => h.map(([x1, y1]) => at(x1, y1))), n = lv * 90, i0 = Math.floor(n), f = n - i0;
          heads = R2.map((pts) => { const A = pts[Math.min(90, i0)], B = pts[Math.min(90, i0 + 1)]; return [lerp(A[0], B[0], f), lerp(A[1], B[1], f)]; });
          R2.forEach((pts, j) => {
            ring(g, pts, 2 * u, 0.22, "#fff");
            const part = pts.slice(0, i0 + 1).concat([heads[j]]), cut = short ? 0.4 : 1;
            ring(g, part, 34 * k, (0.045 + 0.09 * hot) * cut, GREEN); ring(g, part, 16 * k, (0.1 + 0.2 * hot) * cut, GREEN); ring(g, part, 7 * k, 0.5 * cut, GREEN); ring(g, part, 2.6 * k, 0.95 * cut, "#f2fff6");
          });
          if (lv < 1 && !short) for (const [hx, hy] of heads) L.dot(hx, hy, 11 * u * (1 + 0.25 * clamp(rate / 12, 0, 1)), 1, sprite.dot);
          else if (hot > 0.02) L.dot(heads[0][0], heads[0][1], 46 * u * (0.6 + hot), hot, sprite.white);
        }
        if (end == null && !made) countdown(g, q, t, 1);
        L.draw(t);
        if (end != null && t - end > 2.1) leave(ui);
        return true;
      },
      close(out, r) { if (out === "made") win(); end = clock(); world("energy", 0); return made ? 0.35 : 0.1; },
      end() { el.remove(); world("energy", 0); phoneOff(); },
    };
    return ui;
  }

  /* the room's reactions: into Ollie's phone, and beside it how many of each there are */
  function cheerUI(q, a) {
    const el = mk(root, "rm-q rm-cheer"), shade = mk(el, "rm-shade"), L = new Lights(el);
    const rows = (a.options || []).map((o) => ({ key: o.key, in: [], up: null, y: 0, e: mk(el, "em rm-big", "<span>" + esc(o.text) + "</span><b></b>") }));
    let total = 0, end = null, p = null;
    const ui = {
      view(x) {
        const n = num(x.total, 0);
        for (let i = total; i < Math.min(n, total + 12); i++) { const du = 0.3 + 0.4 * Math.random(), dv = 0.56 + 0.16 * Math.random(); L.add({ slot: () => (p ? plane(p.q)(du, dv) : [innerWidth / 2, innerHeight * 0.6]), t0: clock() + 0.05 * (i - total), dur: 0.7 + Math.random() * 0.3, r: 10, once: true }); }
        total = Math.max(total, n);
        for (const r of rows) { const o = (x.options || []).find((y) => y.key === r.key), c = num(o && o.n, 0); while (r.in.length < c) r.in.push(clock() + 0.7); if (c && r.up == null) r.up = r.in[0]; }
      },
      tick(t, dt) {
        if (past(ui, t)) return false;
        const u = U(), up = rows.filter((r) => r.up != null && t >= r.up), g0 = gapBy("ollie"), mid = (g0[0] + g0[1]) / 2, k0 = clamp((g0[1] - g0[0]) / (270 * u), 0.62, 1);
        p = phone("ollie");
        el.style.opacity = fade(ui, t).toFixed(3);
        put(shade, "background", `radial-gradient(ellipse ${Math.round(250 * u)}px 56% at ${Math.round(mid)}px 50%, rgb(0 0 0 / 0.6), rgb(0 0 0 / 0.44) 45%, rgb(0 0 0 / 0))`); put(shade, "opacity", up.length ? sine((t - Math.min(...up.map((r) => r.up))) / 0.5).toFixed(3) : "0");
        up.forEach((r, i) => {
          const y = innerHeight / 2 + (i - (up.length - 1) / 2) * 148 * u - 52 * u, k = out3((t - r.up) / 0.4), here = r.in.filter((x) => x <= t), h = Math.exp(-(t - here[here.length - 1]) / 0.18);
          r.y = r.y ? glide(r.y, y, dt, 0.1) : y;
          say(r.e.lastChild, here.length); // counted as they land
          put(r.e, "transform", `translate(${(mid - (80 * u + 26 * u + 54 * u) * k0 / 2).toFixed(1)}px,${(r.y + (1 - k) * 26 * u).toFixed(1)}px) scale(${k0.toFixed(3)})`); put(r.e, "opacity", (k * (1 - 0.35 * h)).toFixed(3));
        });
        for (const r of rows) if (!up.includes(r)) put(r.e, "opacity", "0");
        const g = L.begin(); if (end == null) countdown(g, q, t, 1);
        L.draw(t);
        if (end != null && t - end > 2.2) leave(ui);
        return true;
      },
      close(out, r) { ui.view({ total: r.total, options: rows.map((x) => ({ key: x.key, n: (r.counts || {})[x.key] })) }); end = clock(); return 0.1; },
      end() { el.remove(); phoneOff(); },
    };
    return ui;
  }

  /* real or fake: nothing leans while it is open. Every answer is the same white dot, waiting on the line */
  function fakeUI(q, a) {
    root.classList.add("over"); // the photo fills the frame
    const el = mk(root, "rm-q rm-fake"), shade = mk(el, "rm-shade"), L = new Lights(el), ct = mk(el, "rm-60"), res = mk(el, "res rm-big");
    const sides = (a.options || []).slice(0, 2).map((o, i) => {
      const b = mk(el, "", '<b class="rm-big">' + esc(o.text) + "</b>", "button"); b.type = "button"; b.tabIndex = -1;
      b.addEventListener("click", () => answer("fake", o.key));
      return { key: o.key, text: String(o.text), b, t: b.firstChild, k: mk(el, "rm-key", String(i + 1)), s: 1, o: 1, x: 0 };
    });
    let n = 0, end = null, win = -1, tie = false, landed = false, G = null;
    const dots = []; // {l: its light, i: its place on the line, side, j: its place under the word}
    const HOLD = 0.5, FALL = 0.6, place = () => { const u = U(), w = sides.map((s) => bigW(s.text, 220 * u)), gut = 64 * u, A = 96 * u, x = A + w[0] + gut; return { u, w, gut, A, x, base: 420 * u, y0: 250 * u, y1: 735 * u }; };
    const onLine = (i) => { const sp = Math.min(44 * G.u, (G.y1 - G.y0 - 60 * G.u) / Math.max(1, n - 1)), m = (G.y0 + G.y1) / 2; return [G.x, m + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * sp]; }; // from the middle outwards
    const under = (d) => { const u = G.u, sp = 42 * u, row = 8, s = d.side; return [(s ? G.x + G.gut : G.A) + ((d.j % row) + 0.5) * sp, G.base + 84 * u + Math.floor(d.j / row) * sp]; };
    const spot = (d, t) => {
      if (!G) return [innerWidth / 2, innerHeight / 2];
      const [x0, y0] = onLine(d.i);
      if (end == null || d.side == null) return [x0, y0];
      const k = clamp((t - end - HOLD - (d.j % 5) * 0.012) / FALL, 0, 1), [x1, y1] = under(d);
      if (reduced()) return k < 1 ? [x0, y0] : [x1, y1];
      return [lerp(x0, x1, sine(k)), lerp(y0, y1, k * k) - Math.sin(Math.PI * k) * 46 * G.u];
    };
    const ui = {
      off: /^void/i,
      view(x) { n = Math.min(60, num(x.total, 0)); for (let i = dots.length; i < n; i++) { const d = { i, side: null, j: 0 }; d.l = L.add({ slot: () => spot(d, clock()), img: sprite.white, r: 11, steady: true, dur: 0.7 + Math.random() * 0.2 }); dots.push(d); } say(ct, inLine(x, "answered")); },
      tick(t, dt) {
        if (past(ui, t)) return false;
        G = place();
        const { u, w, gut, A, x, base } = G, c = end == null ? 0 : t - end - HOLD - FALL, down = end != null && c > 0 && (win >= 0 || tie), on = isLive(q, t);
        el.style.opacity = (fade(ui, t) * sine((t - q.t0) / 0.3)).toFixed(3);
        put(shade, "background", "linear-gradient(90deg, rgb(0 0 0 / 0.62) 0%, rgb(0 0 0 / 0.5) 38%, rgb(0 0 0 / 0) 66%)");
        if (down && !landed) { landed = true; world("pulse", 0.6); note(7, 0.8); }
        sides.forEach((s, i) => {
          const me = down && i === win, off = down && win >= 0 && i !== win;
          s.s = glide(s.s, me ? 1.24 : off ? 0.86 : 1, dt, 0.07); s.o = glide(s.o, off ? 0.3 : 0.42 + 0.58 * on, dt, 0.07);
          s.x = i ? x + gut + (down && win === 0 ? w[0] * 0.24 : 0) * clamp((s.s - 1) / -0.14, 0, 1) : A;
          put(s.b, "transform", `translate(${s.x.toFixed(1)}px,${(base - 220 * u * 0.84).toFixed(1)}px)`); put(s.t, "transform", `scale(${s.s.toFixed(4)})`); put(s.t, "opacity", s.o.toFixed(3));
          put(s.k, "transform", `translate(${(s.x + 4 * u).toFixed(1)}px,${(base + 40 * u).toFixed(1)}px)`); put(s.k, "opacity", noPhones() && !n && end == null && t >= q.live ? "1" : "0");
        });
        put(ct, "transform", `translate(${A.toFixed(1)}px,${(118 * u).toFixed(1)}px)`); put(ct, "opacity", end == null ? on.toFixed(3) : (1 - sine((t - end - HOLD) / 0.2)).toFixed(3));
        const rk = down ? out3(c / 0.3) : 0;
        put(res, "transform", `translate(${A.toFixed(1)}px,${(96 * u + (1 - rk) * 24 * u).toFixed(1)}px)`); put(res, "opacity", rk.toFixed(3));
        const g = L.begin(), la = 0.85 * (0.5 + 0.5 * on) * (end == null ? 1 : 1 - sine((t - end - HOLD) / 0.25)), gv = g.createLinearGradient(0, G.y0, 0, G.y1);
        gv.addColorStop(0, "rgba(255,255,255,0)"); gv.addColorStop(0.12, "rgba(255,255,255,1)"); gv.addColorStop(0.88, "rgba(255,255,255,1)"); gv.addColorStop(1, "rgba(255,255,255,0)");
        g.globalAlpha = la; g.fillStyle = gv; g.fillRect(x - 2 * u, G.y0, 4 * u, G.y1 - G.y0);
        if (end == null) countdown(g, q, t, 1);
        L.draw(t);
        if (end != null && (win < 0 && !tie ? t - end > 0.05 : c > 2.5)) leave(ui);
        return true;
      },
      close(out, r) {
        win = sides.findIndex((s) => s.key === out); tie = out === "tie";
        const c = sides.map((s) => num((r.counts || {})[s.key], 0)), j = [0, 0];
        ui.view({ total: c[0] + c[1], waiting: Math.max(0, following() - num(r.total, 0)) });
        dots.forEach((d) => { d.side = j[0] / Math.max(1, c[0]) <= j[1] / Math.max(1, c[1]) && j[0] < c[0] ? 0 : j[1] < c[1] ? 1 : 0; d.j = j[d.side]++; }); // the sides take turns down the line: where a dot waited says nothing about whose it was
        say(res, said(r, a.options || []));
        end = clock();
        return 0.3;
      },
      end() { el.remove(); root.classList.remove("over"); },
    };
    return ui;
  }

  /* the ballot: six votes for each; the room's is the seventh */
  function penaltyUI(q, a) {
    const el = mk(root, "rm-q rm-pen"), shade = mk(el, "rm-shade"), L = new Lights(el), hd = mk(el, "hd rm-big", esc(a.title)), sub = mk(el, "rm-60", esc(a.sub)), ct = mk(el, "rm-60");
    const rows = (a.options || []).slice(0, 5).map((o, i) => {
      const e = mk(el, "rm-row", `<span class="rule"></span><span class="tx">${esc(o.text)}</span><span class="ct rm-big"><i>${TIE}</i><i>${TIE + 1}</i></span>`, "button"); e.type = "button"; e.tabIndex = -1;
      e.addEventListener("click", () => answer("penalty", o.key));
      return { key: o.key, text: String(o.text), e, tx: e.children[1], six: e.children[2].children[0], seven: e.children[2].children[1], k: mk(el, "rm-key", String(i + 1)), o: 1 };
    });
    let end = null, win = -1, sent = false, b = null;
    const ui = {
      off: /submit/i,
      view(x) { say(ct, inLine(x, "answered")); },
      tick(t, dt) {
        if (past(ui, t)) return false;
        b = beside("ollie", 1130);
        const { u, x, w } = b, on = isLive(q, t), c = end == null ? 0 : t - end, rh = 142 * u, tall = 116 * u + 84 * u + rows.length * rh + 108 * u, y = innerHeight / 2 - tall / 2, y0 = y + 200 * u;
        const longest = Math.max(...rows.map((r) => wide(r.text, "650 100px Archivo", -2.4))) * 0.9, fs = Math.min(64 * u, ((w - 130 * u) / longest) * 100), keys = noPhones() && end == null && t >= q.live;
        el.style.opacity = (fade(ui, t) * sine((t - q.t0) / 0.3)).toFixed(3);
        put(shade, "background", sideShade(b, 0.66));
        put(hd, "transform", `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`); put(sub, "transform", `translate(${x.toFixed(1)}px,${(y + 122 * u).toFixed(1)}px)`);
        put(ct, "transform", `translate(${x.toFixed(1)}px,${(y0 + rows.length * rh + 44 * u).toFixed(1)}px)`); put(ct, "opacity", (on * (1 - sine(c / 0.2))).toFixed(3));
        rows.forEach((r, i) => {
          const k = out3((t - q.t0 - 0.1 - i * 0.06) / 0.5), me = i === win, roll = me ? inOut((c - 0.12) / 0.4) : 0;
          r.o = glide(r.o, win >= 0 && !me ? 0.3 : 0.45 + 0.55 * (end == null ? on : 1), dt, 0.1);
          put(r.e, "width", w.toFixed(1) + "px"); put(r.e, "height", rh.toFixed(1) + "px"); put(r.tx, "fontSize", fs.toFixed(1) + "px");
          put(r.e, "transform", `translate(${(x + (1 - k) * 40 * u).toFixed(1)}px,${(y0 + i * rh).toFixed(1)}px)`); put(r.e, "opacity", (k * r.o).toFixed(3));
          put(r.six, "transform", `translateY(${(-roll * 150 * u).toFixed(1)}px)`); put(r.seven, "transform", `translateY(${((1 - roll) * 150 * u).toFixed(1)}px)`);
          put(r.k, "transform", `translate(${(x - 46 * u).toFixed(1)}px,${(y0 + i * rh + rh / 2 - 22 * u).toFixed(1)}px)`); put(r.k, "opacity", keys ? "1" : "0");
        });
        if (win >= 0 && !sent && c > 0.5) { // the ballot itself goes where it counts: into Ollie's phone
          sent = true; world("pulse", 0.5); note(7, 0.8);
          const p = b.p; if (p) L.add({ x0: x + w - 50 * u, y0: y0 + win * rh + rh / 2, slot: () => plane(p.q)(0.5, 0.6), dur: 0.55, r: 15, once: true, bend: -0.5 });
        }
        const g = L.begin(); if (end == null) countdown(g, q, t, 1);
        L.draw(t);
        if (end != null && c > 5) leave(ui);
        return true;
      },
      /* nobody answered: Ollie's own pick (the player's) gets the seventh vote, as in the app */
      close(out) { let d = ""; try { d = W.StagePlayer.defaults.penalty; } catch {} win = rows.findIndex((r) => (out === "none" ? d && r.text.startsWith(d) : r.key === out)); end = clock(); return win < 0 ? 0.1 : 0.9; },
      end() { el.remove(); phoneOff(); },
    };
    return ui;
  }
  const UIS = { join: joinUI, push: pushUI, cheer: cheerUI, fake: fakeUI, penalty: penaltyUI };

  function open(id, ms, lead) {
    if (retired() || !UIS[id]) return;
    if (shown) { drop(shown); shown = null; }
    const t = clock(), q = (Q = { id, ms: num(ms, 9000), t0: t, live: t + num(lead, 0) / 1000, ui: null, closing: false });
    delete R.pick[id]; delete R.stage[id];
    send({ do: "open", id, ms: q.ms, lead: num(lead, 0) }).then((v) => {
      const a = v && v.ask;
      if (Q !== q || q.closing || !a || a.id !== id) return;
      q.ui = shown = UIS[id](q, a);
      q.ui.view(a, v);
      add(q.ui);
    });
  }
  const formReady = (id) => { send({ do: "ready", id }); };
  const READ = { join: 1, cheer: 1 }; // s after it went live before everyone's answer ends it (the others: 2)
  function allIn(id) {
    const a = askOf(id);
    if (!Q || Q.id !== id || !a) return false;
    if (a.kind === "taps") return !!(a.full && a.ready);
    if (noPhones()) return !!R.stage[id] && clock() - R.at > 1.2; // nobody but the laptop: it has had its say
    return clock() - Q.live >= (READ[id] || 2) && num(a.waiting, 1) === 0;
  }
  async function close(id) {
    const q = Q && Q.id === id ? Q : null, a = askOf(id);
    if (q) q.closing = true;
    const v = await send({ do: "close", id });
    const result = Object.assign({ outcome: "none", total: 0, counts: {}, pct: {} }, v && v.results && v.results[id]);
    R.pick[id] = { result };
    emit("room:close", { id, outcome: result.outcome, result });
    if (q && q.ui) {
      const t0 = clock(), sec = q.ui.close(result.outcome, result) || 0;
      while (Q === q && clock() - t0 < sec) await new Promise((r) => setTimeout(r, 30));
    }
    if (Q === q) Q = null;
    return result;
  }
  W.addEventListener("player:aim", (e) => { if (shown && !Q && shown.off && shown.off.test(String((e.detail && e.detail.label) || ""))) leave(shown); });
  function answer(id, key) {
    const a = askOf(id);
    if (!a || a.live === false || (Q && Q.id === id && Q.closing)) return;
    R.stage[id] = key; R.at = clock();
    send({ do: "answer", id, key });
  }
  const tap = (n) => send({ do: "tap", n });

  /* ------------------------------------------------------------ the room's own scoreboard, last to first; the dark; the reset */
  let board = null;
  const mixed = (a, k) => `rgb(${Math.round(lerp(61, 255, k))} ${Math.round(lerp(220, 255, k))} ${Math.round(lerp(106, 255, k))} / ${lerp(1, a, k).toFixed(2)})`; // GREEN -> white
  const bare = (on) => { try { W.Stage.bare(on); } catch {} }; // the phones step out of the picture
  function showBoard(up) { // up: at once (it comes back after the dark)
    const v = N.view || {}, top = (v.top || []).slice(0, 5), N1 = top.length;
    if (board) drop(board);
    if (!N1) return;
    D.body.classList.add("room-board"); bare(true);
    const el = mk(root, "rm-q rm-board", '<div class="shade"></div>'), L = new Lights(el), t0 = clock() - (up ? 60 : 0), hd = mk(el, "rm-60", "This room");
    const rows = top.map((p, i) => {
      const e = mk(el, "rm-line" + (i ? "" : " one"), `<span class="rk rm-big">${num(p.rank, i + 1)}</span><span class="nm rm-big">${esc(p.name)}</span><span class="pt rm-big">0</span><span class="rule"></span>`), [rk, nm, pt, rule] = e.children;
      return { e, rk, nm, pt, rule, p: num(p.points, 0), at: i ? 0.5 + (N1 - 1 - i) * 0.62 : N1 > 1 ? 0.5 + (N1 - 1) * 0.62 + 0.4 : 0.5 };
    });
    const bits = [[num(v.players, 0), "player"], [num(v.taps, 0), "tap"], [num(v.reactions, 0), "reaction"]].filter(([n]) => n > 0);
    const ft = mk(el, "ft", bits.map(([n, w]) => many(n, w)).join("&ensp;·&ensp;"));
    let end = null, zero = null, crowned = !!up;
    board = add({
      tick(t) {
        if (end != null && t - end > 0.4) return false;
        const u = U(), T = t - t0, z = zero == null ? 0 : inOut((t - zero) / 0.8), w = Math.min(innerWidth - 192 * u, 1560 * u), x = (innerWidth - w) / 2, small = 100 * u, one = lerp(232 * u, small, z), pitch = 124 * u;
        const full = 60 * u + 46 * u + 232 * u * 0.8 + 58 * u + (N1 - 1) * pitch + 44 * u; // the block's height as it arrives: it doesn't move when the first row shrinks
        el.style.opacity = (sine((t - t0) / 0.3) * (end == null ? 1 : 1 - sine((t - end) / 0.4))).toFixed(3);
        let y = innerHeight / 2 - full / 2 + (z * (232 * u - small) * 0.8) / 2;
        put(hd, "transform", `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`);
        y += 106 * u;
        const y1 = y, at1 = rows[0].at;
        rows.forEach((r, i) => {
          const px = i ? small : one, h = px * 0.8, k = out5((T - r.at) / 0.7), ix = 176 * u, n = Math.round(r.p * out3((T - r.at - 0.1) / (i ? 0.5 : 0.9)) * (1 - out3(zero == null ? 0 : (t - zero) / 0.8)));
          const fit = Math.min(1, (w - ix - bigW(String(r.p), px) - 60 * u) / Math.max(1, bigW(r.nm.textContent, px)));
          put(r.e, "width", w.toFixed(1) + "px"); put(r.e, "height", h.toFixed(1) + "px");
          put(r.rk, "fontSize", px.toFixed(1) + "px"); put(r.pt, "fontSize", px.toFixed(1) + "px"); put(r.nm, "fontSize", (px * fit).toFixed(1) + "px"); put(r.nm, "left", ix.toFixed(1) + "px");
          put(r.e, "transform", `translate(${(x - (1 - k) * 110 * u).toFixed(1)}px,${y.toFixed(1)}px)`); put(r.e, "opacity", clamp((T - r.at) / 0.25, 0, 1).toFixed(3));
          put(r.rule, "transform", `scaleX(${k.toFixed(4)})`);
          say(r.pt, Math.max(0, n));
          if (!i) { put(r.pt, "color", mixed(1, z)); put(r.rk, "color", mixed(0.6, z)); }
          y += i ? pitch : h + lerp(58, 44, z) * u;
        });
        put(ft, "transform", `translate(${x.toFixed(1)}px,${(y - (N1 > 1 ? 4 : -14) * u).toFixed(1)}px)`); put(ft, "opacity", (sine((T - at1 - 0.7) / 0.5) * (1 - z)).toFixed(3));
        if (T > at1 && !crowned) { crowned = true; world("pulse", 0.8); note(8, 0.9); }
        // first place: a line of light runs under the name, and stays until everyone is equal again
        const g = L.begin(), up1 = sine((T - at1) / 0.7), ly = y1 + one * 0.8 + 17 * u;
        if (up1 > 0 && z < 1) {
          const lg = g.createLinearGradient(x, 0, x + w, 0); lg.addColorStop(0, "rgba(61,220,106,1)"); lg.addColorStop(0.5, "rgba(190,255,212,1)"); lg.addColorStop(1, "rgba(61,220,106,0.9)"); g.globalAlpha = 1 - z; g.fillStyle = lg; g.fillRect(x, ly - 2 * u, w * up1, 4 * u);
          if (up1 < 1) L.dot(x + w * up1, ly, 14 * u, 1 - up1, sprite.dot);
        }
        return true;
      },
      reset() { if (zero == null) { zero = clock(); world("pulse", 0.6); } },
      hide() { if (end == null) end = clock(); },
      end() { el.remove(); board = null; D.body.classList.remove("room-board"); bare(false); },
    });
  }
  /* "dark" | "lit" | "reset" | null. The server chooses who it is and lights that phone; this page never learns who */
  let last = null;
  function showLast(stage) {
    if (stage === "dark") {
      if (!last) { const el = mk(root, "rm-q rm-last"); last = { el, p: mk(el, "", "", "p") }; }
      root.classList.add("over");
      if (board) drop(board);
      send({ do: "last", stage });
    } else if (stage === "lit") {
      const now = last;
      send({ do: "last", stage }).then((v) => {
        if (!now || last !== now || !v || !v.moment || !v.moment.on) return; // nobody is left to light up: it stays dark
        const t = String((COPY && COPY.room && COPY.room.last && COPY.room.last.stage) || "");
        say(now.p, t); now.p.style.opacity = "1";
      });
    } else if (stage === "reset") {
      send({ do: "last", stage });
      if (last) { lastOff(); showBoard(true); }
      if (board) board.reset();
    } else { if (last) lastOff(); if (N.view && N.view.moment) send({ do: "last", stage: null }); }
  }
  function lastOff() { last.el.remove(); last = null; root.classList.remove("over"); }

  /* ------------------------------------------------------------ the receipt
     Facts only: the date, the room's numbers, how it answered the photo, the penalty it really chose in the app. Nobody played:
     what the film did in the app. The voice says what it is, unless a person read every line (ad.json voice: kind, and the
     lines a macOS voice still says). */
  const LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#1d8a3f" d="M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"/><path fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" d="M8.5 8h7M8.5 11.5h7M8.5 15h4.5"/></svg>';
  /* what was decided, in the film's own words (ad-copy.json: the slip) */
  function penaltyText() {
    const f = ((((COPY && COPY.steps) || {}).vote || {}).frame || []).find((x) => x && x.do === "slip"), t = f && f.text;
    return t && t.is ? String(t.is[outcome("penalty")] || t.is.else || "") : String(t || choiceText("penalty") || "");
  }
  function receiptHtml() {
    const v = N.view || {}, row = (k, x) => "<p>" + esc(k) + "<i></i><span>" + esc(x) + "</span></p>", cut = "<hr>", people = num(v.players, 0), V = (AD && AD.voice) || null;
    const now = new Date(), day = now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), hm = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); // today's, not the Monday the app's clock is set to
    const head = '<div class="top">' + LOGO + '<b class="rm-big">Receipts</b></div><p class="c">' + esc((day + "  " + hm).toUpperCase()) + "</p>";
    const answers = ["promise", "join", "cheer", "fake", "penalty"].reduce((a, id) => a + num((resultOf(id) || {}).total, 0), 0), fk = resultOf("fake");
    const body = people ? [["PEOPLE", people], ["ANSWERS", answers], ["TAPS", num(v.taps, 0)], ["REACTIONS", Math.max(num(v.reactions, 0), num((resultOf("cheer") || {}).total, 0))]].filter((x) => x[1] > 0) : [["WORKOUT", "+15"], ["26 MILE RUN", "VOIDED"]];
    const photo = people && fk && num(fk.total, 0) ? cut + "<div><p>THE PHOTO</p>" + optsOf("fake").map((o) => [o, num(fk.counts && fk.counts[o.key], 0)]).sort((a, b) => b[1] - a[1]).map(([o, n]) => row(String(o.text).toUpperCase(), n)).join("") + "</div>" : "";
    const pen = penaltyText(), said = pen ? cut + '<div><p>PENALTY</p><p class="pen">' + esc(pen) + "</p></div>" : "";
    const ai = !D.body.classList.contains("ad-film") && V && V.name && (!/^(person|own)$/.test(V.kind) || (V.macos || []).length);
    return head + cut + "<div>" + body.map((x) => row(x[0], x[1])).join("") + "</div>" + photo + said + (ai ? cut + row("VOICE", "AI") : "");
  }
  let paper = null;
  const PRINT = { delay: 0, lines: Array.from({ length: 15 }, (_, i) => i / 8), cutAt: 2.0 }; // if the film does not say
  function showReceipt(o) {
    const P = Object.assign({}, PRINT, o || {}), feeds = P.lines && P.lines.length ? P.lines : PRINT.lines, FEED = 0.085;
    if (paper) drop(paper);
    const el = layer("room-paper"); el.textContent = "";
    const slot = mk(el, "rm-slot"), p = mk(slot, "rm-paper", '<div class="rm-tape">' + receiptHtml() + "</div>"), slit = mk(el, "rm-slit"), tape = p.firstChild, t0 = clock();
    const u0 = U(), w = 680 * u0, h = 960 * u0;
    p.style.width = w.toFixed(0) + "px"; p.style.height = h.toFixed(0) + "px";
    for (let fs = 46; fs >= 34; fs -= 1) { tape.style.setProperty("--fs", (fs * u0).toFixed(1) + "px"); if (tape.scrollHeight <= tape.clientHeight + 1 && tape.scrollWidth <= tape.clientWidth + 1) break; }
    const tooth = w / 30, teeth = (y, d) => Array.from({ length: 31 }, (_, i) => `${(i * tooth).toFixed(1)}px ${(y + (i % 2 ? d : 0)).toFixed(1)}px`);
    tape.style.clipPath = "polygon(" + teeth(0, tooth * 0.7).concat(teeth(h, -tooth * 0.7).reverse()).join(",") + ")";
    paper = add({
      rest: false,
      tick(t) {
        const T = t - t0, u = U(), y0 = innerHeight / 2 - h / 2, cx = innerWidth - 96 * u - w / 2, tp = T - P.delay, fed = reduced() ? sine(T / 0.4) : feeds.reduce((a, s) => a + out3((tp - s) / FEED), 0) / feeds.length, torn = tp - P.cutAt;
        put(slot, "left", (cx - w / 2 - 70 * u).toFixed(1) + "px"); put(slot, "top", y0.toFixed(1) + "px"); put(slot, "width", (w + 140 * u).toFixed(1) + "px"); put(slot, "height", (innerHeight - y0).toFixed(1) + "px");
        if (torn > 0) put(slot, "overflow", "visible");
        const r = out3(torn / 0.5), kick = torn > 0 ? Math.sin(Math.min(1, torn / 0.5) * Math.PI) * 5 * u : 0;
        p.style.transform = `translate(-50%, ${(-(h + 60 * u) * (1 - fed) + kick).toFixed(2)}px) rotate(${(-0.9 * r).toFixed(3)}deg)`;
        put(slit, "left", (cx - w / 2 - 24 * u).toFixed(1) + "px"); put(slit, "top", (y0 - 4 * u).toFixed(1) + "px"); put(slit, "width", (w + 48 * u).toFixed(1) + "px");
        put(slit, "transform", `scaleX(${(out3(T / 0.15) * (1 - inOut((torn - 0.05) / 0.4))).toFixed(4)})`);
        this.rest = torn > 1;
        return true;
      },
      end() { el.remove(); paper = null; },
    });
  }

  function show(what, o) {
    if (retired() || (paper && what !== "receipt" && what !== "hide")) return; // the receipt is the last word
    o = o || {};
    if (what === "promises") FILMS.promises();
    else if (what === "collapse") FILMS.collapse();
    else if (what === "rebuild") FILMS.rebuild(o.dur);
    else if (what === "code") showCode(o);
    else if (what === "board") showBoard();
    else if (what === "last") showLast(o.stage);
    else if (what === "receipt") { FILMS.stop(); showReceipt(o); } // on the cut
    else if (what === "hide") clean();
  }

  /* ------------------------------------------------------------ the film's state */
  let timers = []; // [{t, fn}] on the film's clock
  setInterval(() => { if (!timers.length) return; const t = clock(), due = timers.filter((x) => x.t <= t); if (due.length) { timers = timers.filter((x) => x.t > t); for (const x of due) x.fn(); } }, 60);
  let running = false, askedLobby = 0;
  function clean(keepPaper) {
    timers = []; Q = null;
    if (shown) { drop(shown); shown = null; }
    if (board) drop(board);
    showLast(null);
    FILMS.stop(); hideCode();
    if (paper && !keepPaper) drop(paper);
    world("energy", 0);
    phoneOff();
  }
  function closeOpen() { const a = N.view && N.view.ask; if (a && (a.id !== "promise" || N.view.phase !== "lobby")) send({ do: "close", id: a.id }); } // the phones' question goes too
  W.addEventListener("player:state", (e) => {
    const st = String((e.detail && e.detail.state) || ""), busy = pflag("busy");
    if (pflag("fast") || retired()) return;
    if (st === "resetting" || st === "playing") {
      const was = !CL.run;
      hold(false);
      if (!running) { running = true; clean(); send({ do: "run" }); } // the lobby's answers and players come along
      else if (was) { const a = N.view && N.view.ask; if (a && a.id !== "promise") send({ do: "resume", id: a.id }); }
    } else if (st === "paused" || (st === "error" && busy)) {
      hold(true);
      const a = N.view && N.view.ask;
      if (a && a.id !== "promise") send({ do: "hold", id: a.id });
    } else { // done, stopped, or ended in error
      if (!running) return;
      running = false;
      hold(false);
      clean(st === "done");
      if (st === "done") send({ do: "over" }); else closeOpen();
    }
  });
  W.addEventListener("player:step", (e) => {
    if (!running || pflag("fast")) return;
    const id = e.detail && e.detail.id;
    if (shown && !Q) leave(shown);
    hideCode();
    if (id !== "standings") { if (board) board.hide(); showLast(null); }
    if (id === "title") timers.push({ t: clock() + 3.2, fn: () => { if (askOf("promise")) close("promise"); } });
  });
  W.addEventListener("stage:scene", () => { if (!running && !pflag("busy") && (paper || board)) clean(); }); // the presenter moves on after the end card

  /* "Reset demo" in the lobby: new data, and the promises made while testing go too. (The reset that Play does keeps them: busy) */
  let gen = null;
  W.addEventListener("stage:state", (e) => {
    const s = e.detail || {}, g = String(s.boot) + ":" + String(s.generation), was = gen;
    gen = g;
    readCode(s.phone).then(() => { if (N.view && lobbyUp()) lobbyView(N.view); });
    if (was !== null && g !== was && lobbyUp() && !pflag("busy")) send({ do: "lobby", fresh: true });
  });

  /* the lobby comes and goes (stage-fx.js): body.fx-lobby. The opening lobby starts the room over; one opened mid-show does not */
  function lobbyCheck() {
    const v = N.view;
    if (!lobbyUp() || pflag("busy")) return;
    clean(); readCopy();
    let start = true; try { start = !W.StageFX || !W.StageFX.lobby || W.StageFX.lobby.atStart !== false; } catch {}
    if (start && v && (v.phase !== "lobby" || !v.ask) && Date.now() - askedLobby > 2000) { askedLobby = Date.now(); send({ do: "lobby" }); }
  }
  let wasUp = null;
  function lobbyWatch() { const up = lobbyUp(); if (up === wasUp) return; wasUp = up; if (up) { sizeCode(); lobbyCheck(); } if (N.view) lobbyView(N.view); }
  new MutationObserver(lobbyWatch).observe(D.body, { attributes: true, attributeFilter: ["class"] });

  /* the laptop plays too: keys 1-4 (push: space) and clicks, before the stage's own keys see them */
  const covered = () => ["help", "blank", "card-test"].some((id) => { const e = D.getElementById(id); return e && e.classList.contains("on"); });
  const myTurn = (a) => (a.id === "promise" ? (LB.on && lobbyUp()) || (running && pstate() === "playing") : !!(Q && Q.id === a.id && !Q.closing && pstate() === "playing"));
  W.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || retired()) return;
    const a = N.view && N.view.ask;
    if (!a || covered() || !myTurn(a)) return;
    const i = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1, o = a.kind !== "taps" && i >= 0 ? (a.options || [])[i] : null;
    if (!o && !(a.kind === "taps" && e.key === " ")) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.repeat) return;
    if (o) answer(a.id, o.key); else tap(1);
  }, true);
  W.addEventListener("pointerdown", (e) => {
    const a = N.view && N.view.ask;
    if (!a || a.kind !== "taps" || retired() || !myTurn(a) || (e.target.closest && e.target.closest("button, #bar, #help, a"))) return;
    tap(1);
  }, true);

  W.StageRoom = {
    ready, open, formReady, allIn, close, outcome, choiceText, vars, show, el: root,
    get view() { return N.view; },
    get playing() { return playing(); },
    get live() { return N.live; }, // the server's room is on the line
    get showing() { return Q ? Q.id : shown ? "result" : board || last ? "board" : null; }, // what of the room stands beside the phones now
  };
  try { D.fonts.load(BIG(100), "Receipts 0123456789"); D.fonts.load("600 60px Archivo", "Receipts"); } catch {}
  readCopy(); connect();
  wasUp = lobbyUp();
})();
