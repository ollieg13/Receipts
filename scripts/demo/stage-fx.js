/* scripts/demo/stage-fx.js: the lobby and the show effects of the stage (served by scripts/demo/stage.mjs at /__stage/fx.js;
   the look is scripts/demo/stage-fx.css at /__stage/fx.css; the lobby's markup is #lobby in scripts/demo/stage.html).

   Contract [D] (FX). It drives nothing but the lobby's own buttons; everything else is a reaction to what really happens:
     window "stage:state"   detail = the polled GET /__stage/state:
                              events [{id, at, kind, member, who, emoji, text, party, target, scene, quote?}]  the family's live
                                feed: only events newer than this page (the ids seen in the first poll are history; a new
                                server boot or ids going backwards start that over)
                              phone.audienceUrl  (the lobby's QR card: /__stage/qr.svg; the card hides on null or a 404)
                              fresh              (the lobby's readiness chip; false = the opening lobby shows "Reset
                                                 first" instead of the QR code: a reset would cut off phones that scanned
                                                 it. A lobby opened mid-show (L) always shows the code)
     window "stage:scene"   {scene, beat, sceneId, beatId}: title sweeps, the Day-1 tray, the Thank-you confetti, the lobby
                            hides when the presenter moves the stage
     window "player:state"  {state, error?}   "player:step" {index, total, scene, beat, say, label, atMs, durationMs, elapsedMs,
                            speakMs, cue}   "player:cue" {index, word, speakMs}: the subtitles say the words before cue.word,
                            hold there (all said) until player:cue, then say the rest (a fallback lets go after 12 s)
     window "stage:day1-reset"  Shift+R in Day 1: the Day-1 tray starts empty again (and so does a new Day-1 party's code)
     window "player:tap"    {phone, label, rect: {x, y, w, h, vw, vh} in the phone's CSS px}   "player:type" {phone, text}
     window "message"       the bridge's {source: "receipts-demo-bridge", type: "focus"} (a phone the presenter clicked into)
   It reads window.Stage (config, state(), go(), phone(key) -> {key, iframe, el, origin, port}, toast()) and calls
   window.StagePlayer (play/pause/resume/stop, state) from the lobby; every field may be missing (then that effect is skipped).
   It exposes window.StageFX = {
     lobby: { show(), hide({present}), toggle(), visible, atStart },   stage.html's hotkey(): L, Enter, the first → / 1;
                                                              hide({present: true}) goes to the title only from the opening
                                                              lobby (atStart); a lobby opened mid-show just closes
     subtitles: { toggle(), on },                             S
     moment(kind, event?)                                     play a moment by hand: "post" "void" "vote" "join" "react" "comment" "party" "thanks"
     quiet                                                    true while the ad plays (scripts/demo/stage-ad.js sets it): no
                                                              moments at all, and no taps (the ad draws its own finger); false: as before
   }
   Moments: reactions fly as emoji from the member's phone (or the screen edge, with a name chip) to the post's phone; comments
   are cards in the side rails; Day-1 joins fill a 13-seat tray with a counter; Ollie's post = confetti + "+15 · now #1" (the
   rank only for his first post since the reset, the script's); the void = a VOID stamp with the name and points the feed
   says ("Matthew −15"), low on Ollie's phone so the struck-through post stays visible (the phones shake); the vote = a gavel
   and the verdict, low on the phones (the results stay readable), when the subtitles reach "The family picked" (by hand:
   about 2 s after the vote); "Coming next" = confetti on Thank you. Queued moments are dropped on a reset.
   Overlays never take clicks (pointer-events: none), motion is transform/opacity, one rAF loop runs only while something
   moves, particles are capped, nothing runs while the tab is hidden, and prefers-reduced-motion tones it all down. */
(function () {
  "use strict";
  if (window.StageFX) return;
  const W = window, D = document, R = D.documentElement;
  const $ = (id) => D.getElementById(id);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const now = () => performance.now();
  const mq = W.matchMedia ? W.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const reduced = () => !!(mq && mq.matches);
  const hidden = () => D.hidden === true;
  const U = () => { const v = parseFloat(R.style.getPropertyValue("--u")); return v > 0 ? v : Math.max(0.45, Math.min(innerWidth / 1920, innerHeight / 1080)); };
  const SS_KEY = "receipts-stage:fx";
  let prefs = {};
  try { prefs = JSON.parse(sessionStorage.getItem(SS_KEY) || "{}") || {}; } catch { prefs = {}; }
  const savePrefs = () => { try { sessionStorage.setItem(SS_KEY, JSON.stringify(prefs)); } catch {} };

  /* the family (demo/gullick/family.json): names and the app's avatar colours, for chips, cards and the Day-1 tray */
  const AV = ["#4bc8ff", "#33e6a0", "#ff5d6c", "#ffd36b", "#a78bd8", "#ff9f57", "#5b9bff", "#3ee0c8", "#ff6ec7", "#7cff6e", "#ffae42", "#6e8bff"];
  const FAMILY = [["ollie", "Ollie", 6], ["mom", "Mom", 4], ["grandma", "Grandma", 3], ["dad", "Dad", 5], ["mollie", "Mollie", 8], ["tracy", "Tracy", 7],
    ["joe", "Joe", 11], ["matthew", "Matthew", 2], ["nick", "Nick", 1], ["keilah", "Keilah", 9], ["maddy", "Maddy", 10], ["zach", "Zach", 0], ["olivia", "Olivia", 4]];
  const FAM = new Map(FAMILY.map(([k, n, c]) => [k, { key: k, name: n, color: AV[c] }]));
  const BY_NAME = new Map(FAMILY.map(([k, n]) => [n.toLowerCase(), k]));
  const hash = (s) => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
  function person(member, who) {
    const f = member && FAM.get(member);
    const name = who || (f && f.name) || (member ? member[0].toUpperCase() + member.slice(1) : "Someone");
    return { key: member || null, name, color: f ? f.color : AV[hash(name) % AV.length], initial: (name.match(/\p{L}/u) || ["?"])[0].toUpperCase() };
  }
  const avatar = (p, extra = "") => '<span class="fx-av" style="--c:' + p.color + ";" + extra + '">' + esc(p.initial) + "</span>";

  /* ------------------------------------------------------------------ the stage (window.Stage, from stage.html) */
  const S = () => (W.Stage && typeof W.Stage === "object" ? W.Stage : null);
  const cfg = () => { const s = S(); return (s && s.config) || null; };
  function where() { const s = S(); try { return s && typeof s.state === "function" ? s.state() || null : null; } catch { return null; } }
  function sceneDef() { const c = cfg(), w = where(); return c && w && c.scenes ? c.scenes[w.scene] || null : null; }
  const sceneId = () => { const w = where(); return (w && w.sceneId) || (sceneDef() || {}).key || null; };
  function phoneRec(key) { const s = S(); if (!key || !s || typeof s.phone !== "function") return null; try { return s.phone(key) || null; } catch { return null; } }
  function shown(key) {
    const sd = sceneDef();
    if (!sd || sd.kind !== "phones" || !(sd.phones || []).some((p) => p.key === key)) return null;
    const p = phoneRec(key);
    return p && p.el && !p.el.classList.contains("off") && p.iframe ? p : null;
  }
  const onStage = () => ((sceneDef() || {}).phones || []).map((p) => shown(p.key)).filter(Boolean);
  function heroPhone() {
    const sd = sceneDef();
    if (!sd || sd.kind !== "phones") return null;
    const z = (sd.phones || []).reduce((a, p) => (!a || p.size > a.size ? p : a), null);
    return z ? shown(z.key) : null;
  }
  /* the member's phone on stage: Ollie works the brand-new phone in Day 1 */
  function memberPhone(member, scene) {
    if (!member) return null;
    if (member === "ollie" && (scene || sceneId()) === "day1") return shown("day1") || shown("ollie");
    return shown(member);
  }
  const deviceRect = (p) => (p.el.querySelector(".device") || p.el).getBoundingClientRect();
  const screenRect = (p) => p.iframe.getBoundingClientRect();
  function toast(text) { const s = S(); if (s && typeof s.toast === "function") { try { s.toast(String(text)); } catch {} } } // plain text: Stage.toast escapes it

  /* ------------------------------------------------------------------ layers, the one animation loop */
  const mk = (tag, cls, html) => { const e = D.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const under = mk("div", "fx-under"), layer = mk("div", "fx-layer"), top = mk("div", "fx-top");
  for (const l of [under, layer, top]) l.setAttribute("aria-hidden", "true");
  const MAX_NODES = 90;
  /* quiet (StageFX.quiet, the ad): nothing flies, stamps, counts or glows, and a tap shows nothing here. setQuiet() is at the end */
  let quiet = false;
  const full = () => layer.childElementCount > MAX_NODES;
  const loops = new Set();
  let raf = 0;
  function frame(t) {
    raf = 0;
    for (const fn of [...loops]) { let keep = false; try { keep = fn(t) !== false; } catch { keep = false; } if (!keep) loops.delete(fn); }
    if (loops.size && !hidden()) raf = requestAnimationFrame(frame);
  }
  function loop(fn) { loops.add(fn); if (!raf && !hidden()) raf = requestAnimationFrame(frame); }
  D.addEventListener("visibilitychange", () => {
    R.classList.toggle("fx-hidden", hidden());
    if (hidden()) { if (raf) cancelAnimationFrame(raf); raf = 0; parts.length = 0; clearCanvas(); for (const a of D.getAnimations ? D.getAnimations() : []) { if (a.effect && a.effect.target && layer.contains(a.effect.target)) a.finish(); } }
    else if (loops.size && !raf) raf = requestAnimationFrame(frame);
  });
  /* place an element by its anchor (0..1 of its own size) at a screen point; returns the base transform for keyframes */
  function at(el, x, y, ax = 0.5, ay = 0.5) {
    const w = el.offsetWidth, h = el.offsetHeight;
    const base = "translate(" + Math.round(x - w * ax) + "px," + Math.round(y - h * ay) + "px)";
    el.style.transform = base;
    return base;
  }
  /* Web Animations: an ease over the whole run for a plain A -> B, linear for anything with holds in it (an overall ease
     would squash the holds; a keyframe's own "easing" shapes its segment) */
  function anim(el, frames, opts) {
    try { return el.animate(frames, Object.assign({ fill: "both", easing: frames.length === 2 ? "cubic-bezier(0.2, 0, 0, 1)" : "linear" }, opts)); }
    catch { return null; }
  }
  const gone = (el, a) => { if (a) a.finished.then(() => el.remove(), () => el.remove()); else setTimeout(() => el.remove(), 3000); };

  /* ------------------------------------------------------------------ confetti (one canvas, drawn only while it flies) */
  const cv = mk("canvas", "fx-confetti");
  cv.setAttribute("aria-hidden", "true");
  let ctx = null, cvW = 0, cvH = 0;
  const parts = [], MAX_PARTS = 240;
  const CONF = ["#3ddc6a", "#7ff0a0", "#2f7d32", "#ffd36b", "#ffffff", "#4bc8ff", "#ff6ec7", "#ff9f57"];
  function sizeCanvas() {
    const dpr = Math.min(1.5, W.devicePixelRatio || 1);
    cvW = innerWidth; cvH = innerHeight;
    cv.width = Math.round(cvW * dpr); cv.height = Math.round(cvH * dpr);
    ctx = cv.getContext("2d");
    if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function clearCanvas() { if (ctx) ctx.clearRect(0, 0, cvW, cvH); }
  function confetti({ x, y, n = 90, angle = -90, spread = 70, speed = 15, colors = CONF, gravity = 0.42, drift = 0 }) {
    if (quiet || hidden() || reduced()) return; // reduced motion: the badges and banners carry the moment, nothing flies
    if (!ctx || cvW !== innerWidth || cvH !== innerHeight) sizeCanvas();
    if (!ctx) return;
    const u = U();
    n = Math.min(n, MAX_PARTS - parts.length);
    for (let i = 0; i < n; i++) {
      const a = ((angle + rnd(-spread / 2, spread / 2)) * Math.PI) / 180, v = speed * rnd(0.55, 1.15) * Math.max(0.6, u);
      parts.push({ x, y, vx: Math.cos(a) * v + drift, vy: Math.sin(a) * v, r: rnd(0, 6.28), vr: rnd(-0.3, 0.3), w: rnd(7, 13) * u, h: rnd(4, 8) * u, t: rnd(0, 6.28),
        c: colors[(Math.random() * colors.length) | 0], life: 0, ttl: rnd(110, 190), round: Math.random() < 0.25, g: gravity * Math.max(0.6, u) });
    }
    loop(confettiStep);
  }
  function confettiStep() {
    if (!ctx) return false;
    clearCanvas();
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.life++; p.vy += p.g; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.t += 0.12;
      if (p.life > p.ttl || p.y > cvH + 40) { parts.splice(i, 1); continue; }
      const fade = p.life > p.ttl - 30 ? (p.ttl - p.life) / 30 : 1;
      ctx.globalAlpha = fade;
      ctx.fillStyle = p.c;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.scale(1, Math.cos(p.t));
      if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.h * 0.6, 0, 6.283); ctx.fill(); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    if (!parts.length) { clearCanvas(); return false; }
    return true;
  }
  function cannons() { // from both bottom corners, up and in
    const H = innerHeight, Wd = innerWidth;
    confetti({ x: -10, y: H * 0.92, angle: -60, spread: 40, speed: 26, n: 110 });
    confetti({ x: Wd + 10, y: H * 0.92, angle: -120, spread: 40, speed: 26, n: 110 });
  }

  /* ------------------------------------------------------------------ geometry: the side rails beside the phones */
  function rails() {
    const u = U(), Wd = innerWidth, H = innerHeight, pad = 30 * u, boxes = onStage().map((p) => ({ p, r: deviceRect(p) }));
    let minL = Wd * 0.3, maxR = Wd * 0.7, topY = 130 * u, botY = H - 130 * u;
    if (boxes.length) {
      minL = Math.min(...boxes.map((b) => b.r.left)); maxR = Math.max(...boxes.map((b) => b.r.right));
      topY = Math.min(...boxes.map((b) => b.r.top)); botY = Math.max(...boxes.map((b) => b.r.bottom));
    }
    return { u, W: Wd, H, top: topY, bottom: botY, boxes, left: { x0: pad, x1: Math.max(pad + 200 * u, minL - pad) }, right: { x0: Math.min(Wd - pad - 200 * u, maxR + pad), x1: Wd - pad } };
  }
  function sideOf(p, g) {
    if (!p) return null;
    const r = deviceRect(p), mid = (r.left + r.right) / 2;
    if (g.boxes.length <= 1) return mid < g.W / 2 ? "left" : "right";
    if (Math.abs(r.left - Math.min(...g.boxes.map((b) => b.r.left))) < 2) return "left";
    if (Math.abs(r.right - Math.max(...g.boxes.map((b) => b.r.right))) < 2) return "right";
    return null;
  }

  /* ------------------------------------------------------------------ the phone being driven */
  const spot = { key: null, t: 0 };
  function spotlight(key, ms = 3200) {
    if (quiet) return;
    const s = S();
    if (!s) return;
    const p = phoneRec(key);
    for (const ph of (cfg() || {}).phones || []) { const r = phoneRec(ph.key); if (r && r.el && r !== p) r.el.classList.remove("fx-spot"); }
    if (!p || !p.el) return;
    p.el.classList.add("fx-spot");
    spot.key = key;
    clearTimeout(spot.t);
    spot.t = setTimeout(() => { p.el.classList.remove("fx-spot"); if (spot.key === key) spot.key = null; }, ms);
  }
  function pulse(p) { if (quiet || !p || !p.el || reduced()) return; p.el.classList.remove("fx-pulse"); void p.el.offsetWidth; p.el.classList.add("fx-pulse"); setTimeout(() => p.el.classList.remove("fx-pulse"), 1000); }

  /* a tap: where the player tapped in the phone, on screen (getBoundingClientRect covers the stage's scale and zoom) */
  function tapPoint(p, rect, stageRect) {
    const r = screenRect(p);
    const vw = Number(rect && rect.vw) || p.iframe.clientWidth || 390;
    const k = r.width / vw;
    if (rect && Number(rect.vw) > 0 && k > 0) return { x: r.left + (Number(rect.x) + Number(rect.w || 0) / 2) * k, y: r.top + (Number(rect.y) + Number(rect.h || 0) / 2) * k, k };
    const sr = stageRect; // the player's own conversion, when the phone's box came without its width
    if (sr && Number.isFinite(Number(sr.x)) && Number.isFinite(Number(sr.y))) return { x: Number(sr.x) + (Number(sr.w) || 0) / 2, y: Number(sr.y) + (Number(sr.h) || 0) / 2, k: Number(sr.scale) > 0 ? Number(sr.scale) : k || 1 };
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, k: k || 1 };
  }
  const offscreen = (pt) => pt.y < 0 || pt.y > innerHeight || pt.x < 0 || pt.x > innerWidth;
  /* the finger on its way (player:aim, durationMs before the tap): a ring closing in on the button */
  function aimFx(d) {
    if (quiet || !d || hidden() || reduced()) return;
    const p = shown(d.phone) || phoneRec(d.phone);
    if (!p || !p.iframe) return;
    spotlight(d.phone, 3600);
    const pt = tapPoint(p, d.rect, d.stageRect);
    if (offscreen(pt)) return;
    const size = clamp(46 * pt.k, 22, 80), ms = clamp(Number(d.durationMs) || 380, 200, 1200);
    const a = mk("div", "fx-tap fx-aim", "<i></i>");
    a.style.setProperty("--s", size + "px");
    a.style.transform = "translate(" + pt.x + "px," + pt.y + "px)";
    layer.appendChild(a);
    gone(a, anim(a.firstChild, [{ opacity: 0, transform: "scale(2.6)", easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" }, { opacity: 1, transform: "scale(1)", offset: ms / (ms + 220) }, { opacity: 0, transform: "scale(0.85)" }], { duration: ms + 220 }));
  }
  function tapFx(d) {
    if (quiet || !d || hidden()) return; // the ad draws the finger itself (stage-ad.js)
    const p = shown(d.phone) || phoneRec(d.phone);
    if (!p || !p.iframe) return;
    spotlight(d.phone, 3600);
    const pt = tapPoint(p, d.rect, d.stageRect);
    if (offscreen(pt)) return;
    const size = clamp(46 * pt.k, 22, 80);
    const t = mk("div", "fx-tap", '<i class="ring"></i><i class="dot"></i>');
    t.style.setProperty("--s", size + "px");
    t.style.transform = "translate(" + pt.x + "px," + pt.y + "px)";
    layer.appendChild(t);
    const [ring, dot] = t.children;
    anim(dot, [{ opacity: 0, transform: "scale(1.6)" }, { opacity: 1, transform: "scale(0.86)", offset: 0.22 }, { opacity: 0.9, transform: "scale(1)", offset: 0.45 }, { opacity: 0, transform: "scale(1)" }], { duration: 1100 });
    gone(t, anim(ring, [{ opacity: 0.9, transform: "scale(0.6)" }, { opacity: 0, transform: "scale(2.6)" }], { duration: reduced() ? 400 : 900, delay: 90, easing: "cubic-bezier(0.1, 0.6, 0.3, 1)" }));
    if (d.label && !full()) {
      const tag = mk("div", "fx-tag");
      tag.textContent = String(d.label).replace(/\s*\(.*\)\s*$/, "").slice(0, 48);
      layer.appendChild(tag);
      const right = pt.x + size + 220 * U() < innerWidth;
      const base = at(tag, pt.x + (right ? size * 0.9 : -size * 0.9), pt.y - size * 0.9, right ? 0 : 1, 1);
      gone(tag, anim(tag, [{ opacity: 0, transform: base + " translateY(8px) scale(0.92)" }, { opacity: 1, transform: base, offset: 0.15 }, { opacity: 1, transform: base, offset: 0.75 }, { opacity: 0, transform: base + " translateY(-6px)" }], { duration: 1100 })); // gone before the next screen settles
    }
  }
  const typing = new Map();
  /* typing: a "Typing…" chip under the field (above it in the lower half of the phone) when the player says where it is,
     else beside the phone */
  function typePoint(p, d) {
    const u = U();
    if ((d.rect && Number(d.rect.vw) > 0) || d.stageRect) {
      const pt = tapPoint(p, d.rect, d.stageRect), h = d.rect && Number(d.rect.vw) > 0 ? (Number(d.rect.h) || 40) * pt.k : Number(d.stageRect.h) || 40;
      // under the field, or above it when it sits in the lower half of the phone (the button under it, e.g. Post, stays readable)
      const r = screenRect(p), low = r.height > 0 && pt.y > r.top + r.height * 0.55;
      return low ? { x: pt.x, y: pt.y - h * 0.5 - 10 * u, ax: 0.5, ay: 1 } : { x: pt.x, y: pt.y + h * 0.5 + 10 * u, ax: 0.5, ay: 0 };
    }
    const r = deviceRect(p), side = sideOf(p, rails()) || "left";
    return side === "left" ? { x: r.left - 16 * u, y: r.top + r.height * 0.3, ax: 1, ay: 0.5 } : { x: r.right + 16 * u, y: r.top + r.height * 0.3, ax: 0, ay: 0.5 };
  }
  function typeFx(d) {
    if (quiet || !d || hidden()) return;
    const p = shown(d.phone);
    if (!p) return;
    spotlight(d.phone, 4200);
    let t = typing.get(d.phone);
    const q = typePoint(p, d);
    if (!t) {
      t = { el: mk("div", "fx-typing", "<span>Typing</span><b><i></i><i></i><i></i></b>"), timer: 0 };
      layer.appendChild(t.el);
      typing.set(d.phone, t);
      const base = at(t.el, q.x, q.y, q.ax, q.ay);
      anim(t.el, [{ opacity: 0, transform: base + " translateY(8px)" }, { opacity: 1, transform: base }], { duration: 300, fill: "none" });
    } else at(t.el, q.x, q.y, q.ax, q.ay);
    clearTimeout(t.timer);
    const len = String(d.text || "").length, ms = Number(d.durationMs) || len * 70 + 900;
    t.timer = setTimeout(() => { typing.delete(d.phone); gone(t.el, anim(t.el, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 })); }, clamp(ms, 900, 9000));
  }

  /* ------------------------------------------------------------------ reactions: emoji fly from who did it to the post */
  function ownerPhone(ev) {
    const m = /(\p{L}+)['’]s\b/u.exec(String(ev.text || "").replace(/^\S+\s+\S+\s+/, ""));
    const key = m ? BY_NAME.get(m[1].toLowerCase()) : null;
    return (key && memberPhone(key, ev.scene)) || heroPhone();
  }
  function emojiFly(ev) {
    if (hidden() || full()) return;
    const u = U(), g = rails(), emoji = ev.emoji || "❤️", who = person(ev.member, ev.who);
    const src = memberPhone(ev.member, ev.scene), dst = ownerPhone(ev);
    let x0, y0, chip = false;
    if (src && src !== dst) { const r = screenRect(src); x0 = r.left + r.width / 2; y0 = r.top + r.height * 0.6; }
    else if (src) { const r = screenRect(src); x0 = r.left + r.width * rnd(0.3, 0.7); y0 = r.top + r.height * 0.75; }
    else {
      chip = true;
      const side = hash(ev.member || ev.who || "") % 2 ? "right" : "left", rail = g[side];
      x0 = side === "left" ? rail.x0 + (rail.x1 - rail.x0) * rnd(0.35, 0.65) : rail.x0 + (rail.x1 - rail.x0) * rnd(0.35, 0.65);
      y0 = g.H - 150 * u;
    }
    let x1, y1;
    if (dst && dst !== src) { const r = screenRect(dst); x1 = r.left + r.width * rnd(0.3, 0.7); y1 = r.top + r.height * rnd(0.3, 0.45); }
    else { x1 = x0 + rnd(-60, 60) * u; y1 = y0 - 360 * u; }
    const el = mk("div", "fx-emo", '<span class="e">' + esc(emoji) + "</span>" + (chip ? '<span class="fx-chip">' + avatar(who) + esc(who.name) + "</span>" : ""));
    el.style.setProperty("--fs", (chip ? 72 : 64) * u + "px");
    layer.appendChild(el);
    const w = el.offsetWidth, h = el.offsetHeight, e = el.firstElementChild, eh = e.offsetHeight;
    const cx = (x0 + x1) / 2 + rnd(-80, 80) * u, cy = Math.min(y0, y1) - 180 * u; // a curve up and over
    const N = 12, frames = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N, it = 1 - t;
      const x = it * it * x0 + 2 * it * t * cx + t * t * x1, y = it * it * y0 + 2 * it * t * cy + t * t * y1;
      const s = i === 0 ? 0.3 : i === 1 ? 1.15 : 1 - t * 0.35;
      frames.push({ transform: "translate(" + Math.round(x - w / 2) + "px," + Math.round(y - eh / 2) + "px) scale(" + s.toFixed(3) + ") rotate(" + Math.round(Math.sin(t * 6) * 10) + "deg)",
        opacity: i === 0 ? 0 : i === N ? (dst && dst !== src ? 0.9 : 0) : 1 });
    }
    if (reduced()) frames.splice(1, N - 1);
    const dur = reduced() ? 900 : (chip ? 2300 : 1900);
    const a = anim(el, frames, { duration: dur, easing: "cubic-bezier(0.35, 0, 0.25, 1)" });
    if (chip && el.children[1]) anim(el.children[1], [{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0, offset: 0.7 }, { opacity: 0 }], { duration: dur });
    gone(el, a);
    void h;
    if (dst && dst !== src && a) a.finished.then(() => { pop(x1, y1, emoji); }, () => {});
  }
  function pop(x, y, emoji, color) { // a ring and a few small copies where something lands
    if (hidden() || full()) return;
    const u = U(), b = mk("div", "fx-burst", "<i></i>");
    b.style.setProperty("--s", 70 * u + "px");
    if (color) b.style.setProperty("--c", color);
    b.style.transform = "translate(" + x + "px," + y + "px)";
    layer.appendChild(b);
    gone(b, anim(b.firstChild, [{ opacity: 0.9, transform: "scale(0.3)" }, { opacity: 0, transform: "scale(1.8)" }], { duration: 650 }));
    if (reduced() || !emoji) return;
    for (let i = 0; i < 5; i++) {
      const m = mk("div", "fx-emo", '<span class="e">' + esc(emoji) + "</span>");
      m.style.setProperty("--fs", 26 * u + "px");
      layer.appendChild(m);
      const a = rnd(0, 6.28), d = rnd(50, 110) * u, base = "translate(" + Math.round(x - 13 * u) + "px," + Math.round(y - 13 * u) + "px)";
      gone(m, anim(m, [{ opacity: 1, transform: base + " scale(0.4)" }, { opacity: 0, transform: base + " translate(" + Math.round(Math.cos(a) * d) + "px," + Math.round(Math.sin(a) * d - 30 * u) + "px) scale(1)" }],
        { duration: 800, easing: "cubic-bezier(0.1, 0.7, 0.3, 1)" }));
    }
  }

  /* ------------------------------------------------------------------ cards in the side rails (comments, posts, notes) */
  const stacks = { left: [], right: [] };
  function card({ side, member, who, title, html, icon, kind, phone }) {
    if (hidden()) return;
    const g = rails(), u = U(), p = person(member, who);
    if (!side) {
      const s = sideOf(phone, g);
      side = s || (sceneId() === "day1" ? "left" : hash(member || who || "") % 2 ? "right" : "left");
    }
    const rail = g[side];
    const w = clamp(rail.x1 - rail.x0, 250 * u, 400 * u);
    const tail = phone && sideOf(phone, g) === side ? (side === "left" ? "tail-r" : "tail-l") : "";
    const el = mk("div", "fx-card " + tail + (kind ? " kind-" + kind : ""),
      '<div class="in">' + avatar(p) + '<div><div class="hd">' + esc(title || p.name) + "</div>" + (html ? '<div class="tx">' + html + "</div>" : "") + "</div>" +
      (icon ? '<span class="ic">' + esc(icon) + "</span>" : "") + "</div>");
    el.style.setProperty("--w", w + "px");
    el.style.opacity = "0";
    layer.appendChild(el);
    const c = { el, side, x: side === "left" ? Math.max(8, rail.x1 - w) : Math.min(g.W - w - 8, rail.x0), h: el.offsetHeight, y: 0 };
    const list = stacks[side];
    c.fresh = true;
    list.push(c);
    const ttl = clamp(4600 + 45 * el.textContent.length, 5200, 9500);
    c.timer = setTimeout(() => dropCard(c), ttl);
    relayout(side);
    const inner = el.firstElementChild, dx = (side === "left" ? -1 : 1) * 46 * u;
    el.style.opacity = "";
    anim(inner, [{ opacity: 0, transform: "translateX(" + dx + "px) scale(0.96)" }, { opacity: 1, transform: "none" }], { duration: reduced() ? 200 : 520, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.05)" });
    return c;
  }
  function dropCard(c) {
    const list = stacks[c.side], i = list.indexOf(c);
    if (i < 0) return;
    list.splice(i, 1);
    clearTimeout(c.timer);
    const dx = (c.side === "left" ? -1 : 1) * 40 * U();
    gone(c.el, anim(c.el.firstElementChild, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(" + dx + "px)" }], { duration: 380 }));
    relayout(c.side);
  }
  function relayout(side) {
    const g = rails(), u = U(), list = stacks[side];
    let y = Math.max(118 * u, g.top + 10 * u) + (side === "right" && tray.el && tray.on ? tray.el.offsetHeight + 24 * u : 0);
    const maxY = g.H - 140 * u;
    for (let i = list.length - 1; i >= 0; i--) { // newest at the top, the rest move down; what falls off the bottom goes
      const c = list[i];
      if (y + c.h > maxY && i < list.length - 1) { dropCard(c); continue; }
      c.y = y;
      if (c.fresh) c.el.style.transition = "none"; // a new card appears in its place; the others glide to theirs
      c.el.style.transform = "translate(" + Math.round(c.x) + "px," + Math.round(y) + "px)";
      if (c.fresh) { void c.el.offsetWidth; c.el.style.transition = ""; c.fresh = false; }
      y += c.h + 14 * u;
    }
  }
  function clearCards() { for (const side of ["left", "right"]) for (const c of [...stacks[side]]) dropCard(c); }

  /* ------------------------------------------------------------------ Day 1: the family arriving, seat by seat */
  const TOTAL = FAMILY.length;
  const tray = { el: null, on: false, joined: [], slots: [], party: null };
  function trayBuild() {
    if (tray.el) return;
    const party = (cfg() && cfg().invite && cfg().invite.partyName) || (cfg() && cfg().party && cfg().party.name) || "Gullick Family";
    tray.el = mk("div", "fx-tray",
      '<div class="k">New party</div><h4>' + esc(party) + '</h4><div class="count"><b>0</b> of ' + TOTAL + " joined</div>" +
      '<div class="bar"><i></i></div><div class="slots">' + Array.from({ length: TOTAL }, () => '<div class="slot"><div class="ph"></div><span class="nm"></span></div>').join("") + "</div>" +
      '<div class="done">Everyone\'s in 🎉</div>');
    tray.el.style.opacity = "0";
    layer.appendChild(tray.el);
    tray.slots = [...tray.el.querySelectorAll(".slot")];
  }
  function trayPlace() {
    if (!tray.el) return;
    const g = rails(), u = U();
    const railW = g.right.x1 - g.right.x0, w = 392 * u, k = clamp(railW / w, 0.6, 1);
    const x = g.right.x0 + Math.max(0, (railW - w * k) / 2), y = Math.max(118 * u, g.top + 10 * u);
    tray.el.style.transformOrigin = "0 0";
    tray.el.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px) scale(" + k.toFixed(3) + ")";
  }
  function trayShow(on) {
    if (on && quiet) return;
    if (on && !tray.el) trayBuild();
    if (!tray.el || tray.on === on) return;
    tray.on = on;
    if (on) { trayPlace(); tray.el.style.visibility = ""; tray.el.style.opacity = "1"; anim(tray.el, [{ opacity: 0, translate: "40px 0" }, { opacity: 1, translate: "0 0" }], { duration: 520, fill: "none" }); }
    else { tray.el.style.opacity = "0"; tray.el.style.visibility = "hidden"; }
    relayout("right");
  }
  function trayReset() { if (tray.el) tray.el.remove(); tray.el = null; tray.on = false; tray.joined = []; tray.slots = []; tray.party = null; }
  /* a Day-1 event of another party than the tray's (Day 1 done again): the tray starts over */
  function trayFor(code) { if (code && tray.party && code !== tray.party) trayReset(); if (code) tray.party = code; }
  function trayJoin(member, who, fromPhone) {
    trayShow(true);
    if (!tray.el) return;
    if (!tray.joined.length && member !== "ollie") seat("ollie", null, null, true); // the party's maker is always in it
    seat(member, who, fromPhone, false);
  }
  function seat(member, who, fromPhone, instant) {
    const key = member || who || "?";
    if (tray.joined.includes(key) || tray.joined.length >= tray.slots.length) return;
    tray.joined.push(key);
    const p = person(member, who), slot = tray.slots[tray.joined.length - 1], n = tray.joined.length;
    const fill = () => {
      slot.classList.add("on");
      slot.insertAdjacentHTML("beforeend", avatar(p));
      slot.querySelector(".nm").textContent = p.name;
      const av = slot.querySelector(".fx-av");
      anim(av, [{ transform: "scale(0.2)", opacity: 0 }, { transform: "scale(1.22)", opacity: 1, offset: 0.6 }, { transform: "scale(1)", opacity: 1 }], { duration: reduced() ? 150 : 480, easing: "ease-out" });
      const b = tray.el.querySelector(".count b");
      b.textContent = String(tray.slots.filter((s) => s.classList.contains("on")).length);
      b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump");
      tray.el.querySelector(".bar").style.setProperty("--p", String(clamp(Number(b.textContent) / TOTAL, 0, 1)));
      tray.el.querySelector(".bar i").style.transform = "scaleX(" + clamp(Number(b.textContent) / TOTAL, 0, 1) + ")";
      if (Number(b.textContent) >= TOTAL && !tray.el.classList.contains("full")) {
        tray.el.classList.add("full");
        const r = tray.el.getBoundingClientRect();
        confetti({ x: r.left + r.width / 2, y: r.top + r.height * 0.3, n: 70, spread: 120, speed: 13 });
      }
    };
    if (instant || reduced() || hidden()) { fill(); return; }
    const sr = slot.querySelector(".ph").getBoundingClientRect(), u = U();
    let x0, y0;
    if (fromPhone) { const r = screenRect(fromPhone); x0 = r.left + r.width / 2; y0 = r.top + r.height * 0.55; }
    else { x0 = innerWidth + 30 * u; y0 = sr.top + rnd(-160, 160) * u; }
    const fl = mk("div", "", avatar(p, "--av:" + Math.round(sr.width) + "px"));
    layer.appendChild(fl);
    const s = sr.width, x1 = sr.left, y1 = sr.top, cx = (x0 + x1) / 2, cy = Math.min(y0, y1) - 120 * u;
    const frames = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, it = 1 - t;
      frames.push({ transform: "translate(" + Math.round(it * it * (x0 - s / 2) + 2 * it * t * cx + t * t * x1) + "px," + Math.round(it * it * (y0 - s / 2) + 2 * it * t * cy + t * t * y1) + "px) scale(" + (i === 0 ? 0.4 : 1 + Math.sin(t * Math.PI) * 0.3).toFixed(3) + ")", opacity: i === 0 ? 0 : 1 });
    }
    const a = anim(fl, frames, { duration: fromPhone ? 1100 : 900, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
    const done = () => { fl.remove(); fill(); pop(x1 + s / 2, y1 + s / 2, null, p.color); };
    if (a) a.finished.then(done, done); else done();
  }

  /* ------------------------------------------------------------------ the big moments */
  const TROPHY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v2h3v3a4 4 0 0 1-4 4h-.3A5 5 0 0 1 13 14.9V17h3v3H8v-3h3v-2.1A5 5 0 0 1 8.3 12H8a4 4 0 0 1-4-4V5h3zm-1 4v1a2 2 0 0 0 1.4 1.9A5 5 0 0 1 7 8V7zm11 0v1c0 .6-.1 1.3-.4 1.9A2 2 0 0 0 18 8V7z"/></svg>';
  /* what a moment shows, read from the live feed's text (scripts/demo/live.mjs), with the script's values as the fallback:
       post "Ollie posted Workout (+15)" -> {pts, rank}   void "Ollie voided Matthew's fake post" -> {name, pts}
       vote "Joe: Rake the leaves at Grandma's" -> {name, penalty} */
  function parseMoment(kind, ev) {
    const text = String((ev && ev.text) || "");
    if (kind === "post") { // rank: only what the event says (scoreMoment adds the script's #1 for the first post)
      const m = /\(\+(\d+)\)/.exec(text), rm = /#(\d+)/.exec(String((ev && ev.rank) || text));
      return { pts: m ? m[1] : "15", rank: rm ? rm[1] : null };
    }
    if (kind === "void") { // the name the feed says; its points when it says them (the script's fake: Matthew's 15)
      const m = /voided\s+(\p{L}+)['’]s/u.exec(text), pm = /[−-]\s?(\d+)/.exec(text);
      const name = m ? m[1] : "";
      return { name, pts: pm ? pm[1] : name === "Matthew" ? "15" : "" };
    }
    if (kind === "vote") {
      const t = text || "Joe: Rake the leaves at Grandma's", i = t.indexOf(":");
      return i > 0 ? { name: t.slice(0, i).trim(), penalty: t.slice(i + 1).trim() } : { name: "", penalty: t.trim() };
    }
    return {};
  }
  function scoreMoment(ev, first = true) {
    if (quiet) return;
    const p = memberPhone("ollie", "later") || heroPhone();
    const m = parseMoment("post", ev), pts = m.pts, rank = m.rank || (first && pts === "15" ? "1" : null); // the script: +15 takes him to #1
    let x = innerWidth / 2, y = innerHeight * 0.3;
    if (p) { const r = screenRect(p); x = r.left + r.width / 2; y = r.top + r.height * 0.7; pulse(p); spotlight(p.key, 4000); }
    if (hidden()) return;
    confetti({ x: x - 120 * U(), y, angle: -105, spread: 55, speed: 22, n: 90 });
    confetti({ x: x + 120 * U(), y, angle: -75, spread: 55, speed: 22, n: 90 });
    const el = mk("div", "fx-score", "<span>+" + esc(pts) + "</span>" + (rank ? '<span class="rank">' + TROPHY + "<span><small>now</small>#" + esc(rank) + "</span></span>" : ""));
    top.appendChild(el);
    const base = at(el, x, y);
    gone(el, anim(el, reduced()
      ? [{ opacity: 0, transform: base }, { opacity: 1, transform: base, offset: 0.15 }, { opacity: 1, transform: base, offset: 0.85 }, { opacity: 0, transform: base }]
      : [{ opacity: 0, transform: base + " scale(0.2) rotate(-8deg)", easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" }, { opacity: 1, transform: base + " scale(1.12) rotate(2deg)", offset: 0.1 }, { opacity: 1, transform: base + " scale(1) rotate(0)", offset: 0.17 },
        { opacity: 1, transform: base + " scale(1)", offset: 0.78, easing: "ease-in" }, { opacity: 0, transform: base + " translateY(-90px) scale(0.85)" }], { duration: 3400 }));
  }
  function voidMoment(ev) {
    if (quiet) return;
    const p = memberPhone((ev && ev.member) || "ollie", "later") || heroPhone();
    const { name, pts } = parseMoment("void", ev);
    // low on the phone: the voided post (its struck-through +15, "Remove void") stays in view above it
    let x = innerWidth / 2, y = innerHeight * 0.66;
    if (p) { const r = screenRect(p); x = r.left + r.width / 2; y = r.top + r.height * 0.72; spotlight(p.key, 2600); }
    if (hidden()) return;
    const sub = name || pts ? "<span>" + esc(name) + (pts ? " <em>−" + esc(pts) + "</em>" : "") + "</span>" : "";
    const el = mk("div", "fx-stamp", "<b>VOID</b>" + sub);
    top.appendChild(el);
    const base = at(el, x, y);
    const slam = reduced()
      ? [{ opacity: 0, transform: base + " rotate(-9deg)" }, { opacity: 1, transform: base + " rotate(-9deg)", offset: 0.1 }, { opacity: 1, transform: base + " rotate(-9deg)", offset: 0.85 }, { opacity: 0, transform: base + " rotate(-9deg)" }]
      : [{ opacity: 0, transform: base + " scale(2.8) rotate(-22deg)" }, { opacity: 1, transform: base + " scale(0.94) rotate(-8deg)", offset: 0.09 }, { opacity: 1, transform: base + " scale(1.04) rotate(-9deg)", offset: 0.13 },
        { opacity: 1, transform: base + " scale(1) rotate(-9deg)", offset: 0.17 }, { opacity: 1, transform: base + " scale(1) rotate(-9deg)", offset: 0.82 }, { opacity: 0, transform: base + " scale(1.08) rotate(-9deg)" }];
    if (!reduced()) slam[0].easing = "cubic-bezier(0.5, 0, 0.9, 0.6)";
    gone(el, anim(el, slam, { duration: 2400 }));
    if (!reduced()) {
      const ph = $("phones");
      setTimeout(() => { if (ph) anim(ph, [{ translate: "0 0" }, { translate: "-9px 5px" }, { translate: "8px -4px" }, { translate: "-6px 3px" }, { translate: "4px -2px" }, { translate: "0 0" }], { duration: 420, easing: "linear", fill: "none" }); }, 270);
      if (pts) setTimeout(() => {
        const mi = mk("div", "fx-minus", "−" + esc(pts));
        top.appendChild(mi);
        const b2 = at(mi, x + (el.offsetWidth || 300) * 0.5 + 46 * U(), y - (el.offsetHeight || 120) * 0.45); // beside the stamp, not on it
        gone(mi, anim(mi, [{ opacity: 0, transform: b2 + " scale(0.6)" }, { opacity: 1, transform: b2 + " scale(1.1)", offset: 0.2 }, { opacity: 0, transform: b2 + " translateY(-110px) scale(1)" }], { duration: 1800 }));
      }, 420);
    }
  }
  const GAVEL = '<svg viewBox="0 0 100 100" aria-hidden="true"><rect x="8" y="80" width="56" height="10" rx="3" fill="#8a5a2b"/><rect x="14" y="74" width="44" height="8" rx="3" fill="#a8743d"/>' +
    '<g class="hits" stroke="#ffd36b" stroke-width="4" stroke-linecap="round" opacity="0"><path d="M10 64l-8-6M36 60V48M62 64l8-6"/></g>' +
    '<g class="hammer"><rect x="56" y="30" width="9" height="56" rx="4" transform="rotate(-45 60 58)" fill="#c58b4e"/><rect x="22" y="40" width="44" height="22" rx="6" transform="rotate(-45 44 51)" fill="#d9a066"/>' +
    '<rect x="22" y="40" width="7" height="22" rx="2" transform="rotate(-45 44 51)" fill="#ffd36b"/><rect x="59" y="40" width="7" height="22" rx="2" transform="rotate(-45 44 51)" fill="#ffd36b"/></g></svg>';
  function voteMoment(ev) {
    if (quiet) return;
    const { name, penalty } = parseMoment("vote", ev);
    const hero = heroPhone();
    // low on the phones, above their labels: the result rows and the rank cards stay readable
    let x = innerWidth / 2, y = innerHeight * 0.7;
    if (hero) { const r = screenRect(hero); x = r.left + r.width / 2; y = r.top + r.height * 0.83; }
    if (hidden()) return;
    const el = mk("div", "fx-verdict", '<div class="gv">' + GAVEL + '</div><div><div class="k">The votes are in</div><h4>' + esc(penalty) + "</h4>" +
      (name ? "<p>" + esc(name) + "'s penalty, chosen by the family</p>" : "") + "</div>");
    top.appendChild(el);
    const base = at(el, clamp(x, el.offsetWidth / 2 + 20, innerWidth - el.offsetWidth / 2 - 20), y);
    gone(el, anim(el, [{ opacity: 0, transform: base + " translateY(30px) scale(0.92)", easing: "cubic-bezier(0.2, 0.9, 0.3, 1.1)" }, { opacity: 1, transform: base + " scale(1)", offset: 0.08 }, { opacity: 1, transform: base, offset: 0.86 }, { opacity: 0, transform: base + " translateY(-20px)" }],
      { duration: 4600 }));
    if (reduced()) return;
    const hammer = el.querySelector(".hammer"), hits = el.querySelector(".hits");
    if (hammer) {
      hammer.style.transformBox = "view-box"; hammer.style.transformOrigin = "86px 86px";
      anim(hammer, [{ transform: "rotate(-38deg)" }, { transform: "rotate(6deg)", offset: 0.22, easing: "ease-in" }, { transform: "rotate(-24deg)", offset: 0.4 }, { transform: "rotate(6deg)", offset: 0.6, easing: "ease-in" }, { transform: "rotate(0deg)" }],
        { duration: 1300, delay: 300 });
      anim(hits, [{ opacity: 0 }, { opacity: 1, offset: 0.24 }, { opacity: 0, offset: 0.4 }, { opacity: 1, offset: 0.62 }, { opacity: 0 }], { duration: 1300, delay: 300 });
    }
    setTimeout(() => { const r = el.getBoundingClientRect(); confetti({ x: r.left + 70 * U(), y: r.top + r.height / 2, n: 40, spread: 160, speed: 11, colors: ["#ffd36b", "#ffae42", "#ffffff", "#3ddc6a"] }); }, 620);
  }
  function thanksMoment() {
    if (quiet || hidden()) return;
    cannons();
    const f = D.querySelector("#card-cards .foot");
    if (f) { f.classList.remove("fx-thanks"); void f.offsetWidth; f.classList.add("fx-thanks"); }
    if (!reduced()) setTimeout(() => { if (!hidden()) { for (let i = 0; i < 5; i++) confetti({ x: innerWidth * (0.1 + i * 0.2), y: -20, angle: 90, spread: 50, speed: 4, n: 30, gravity: 0.18 }); } }, 500);
  }
  function partyMoment(ev) {
    const p = memberPhone("ollie", "day1");
    if (p) { pulse(p); const r = screenRect(p); confetti({ x: r.left + r.width / 2, y: r.top + r.height * 0.3, n: 50, spread: 100, speed: 12 }); }
    trayJoin("ollie", (ev && ev.who) || null, null);
  }

  /* ------------------------------------------------------------------ scene title sweeps */
  let lastScene = null, lastBeat = null, firstScene = true;
  function sweep(sd, index, total) {
    if (quiet || hidden() || !sd) return;
    const u = U();
    const el = mk("div", "fx-sweep", '<div class="band"></div><div class="txt"><small>' + esc("Scene " + (index + 1) + " of " + total) + "</small><b>" + esc(sd.name) + "</b></div>");
    top.appendChild(el);
    el.style.transform = "translateY(" + Math.round(innerHeight / 2 - 105 * u) + "px)";
    const band = el.firstChild, txt = el.lastChild;
    if (reduced()) { gone(el, anim(el, [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 1100, fill: "none" })); return; }
    const io = "cubic-bezier(0.7, 0, 0.3, 1)";
    anim(band, [{ transform: "translateX(-101%)", easing: io }, { transform: "translateX(0)", offset: 0.3 }, { transform: "translateX(0)", offset: 0.68, easing: io }, { transform: "translateX(101%)" }], { duration: 1500 });
    gone(el, anim(txt, [{ opacity: 0, transform: "translateX(-80px)" }, { opacity: 0, transform: "translateX(-80px)", offset: 0.16, easing: "cubic-bezier(0.2, 0, 0, 1)" }, { opacity: 1, transform: "translateX(0)", offset: 0.36 },
      { opacity: 1, transform: "translateX(20px)", offset: 0.66, easing: "ease-in" }, { opacity: 0, transform: "translateX(140px)", offset: 0.82 }, { opacity: 0, transform: "translateX(140px)" }], { duration: 1500 }));
  }
  function onScene(d) {
    if (!d) return;
    const changed = lastScene !== null && (d.scene !== lastScene || d.beat !== lastBeat);
    const sceneChanged = lastScene !== null && d.scene !== lastScene;
    const first = firstScene;
    firstScene = false;
    lastScene = d.scene; lastBeat = d.beat;
    if (changed && lobby.visible && !lobby.starting) lobbyHide({ via: "stage" });
    for (const t of typing.values()) { clearTimeout(t.timer); t.el.remove(); }
    typing.clear();
    const c = cfg(), sd = c && c.scenes ? c.scenes[d.scene] : null, id = d.sceneId || (sd && sd.key);
    if (sceneChanged) {
      // "Thank you" keeps its place until the scene changes (the player's step comes just before its scene: subtitles on, keep it)
      if (!D.body.classList.contains("fx-subs")) D.body.classList.remove("fx-subs-room");
      clearCards();
      if (spot.key) { const p = phoneRec(spot.key); if (p && p.el) p.el.classList.remove("fx-spot"); spot.key = null; }
      if (sd && sd.kind !== "title" && !lobby.visible && !first) sweep(sd, d.scene, c.scenes.length);
    }
    if (id !== "day1") trayShow(false);
    else if (tray.joined.length) setTimeout(() => { if (sceneId() === "day1") { trayPlace(); trayShow(true); } }, 800);
    if (sceneChanged && id === "next" && !player.active() && !first) setTimeout(() => { if (sceneId() === "next") thanksMoment(); }, 1400);
    setTimeout(() => { relayout("left"); relayout("right"); trayPlace(); }, 820); // after the stage's 750 ms layout move
  }

  /* ------------------------------------------------------------------ the family's live feed (GET /__stage/state events) */
  const feed = { seen: -1, boot: null, gen: null, queue: [], busy: false, scored: false };
  /* the feed's new events, in id order. f = {seen, boot}: seen < 0 = this page has not looked yet. Ids only grow within a
     server run; what is already there on the first look, or after the server restarted (a new boot), happened before: none
     of it plays. Ids going backwards without a boot (an older server) = the feed started over: all of it is new. */
  function feedPick(f, s) {
    const evs = s && Array.isArray(s.events) ? s.events.filter((e) => e && Number.isFinite(Number(e.id))) : null;
    if (!evs) return [];
    const maxId = evs.reduce((a, e) => Math.max(a, Number(e.id)), 0), boot = s.boot != null ? s.boot : null;
    if (f.seen < 0 || (boot !== null && f.boot != null && boot !== f.boot)) { f.seen = maxId; if (boot !== null) f.boot = boot; return []; }
    if (boot !== null) f.boot = boot;
    if (maxId < f.seen) f.seen = 0;
    const out = evs.filter((e) => Number(e.id) > f.seen).sort((a, b) => Number(a.id) - Number(b.id));
    if (out.length) f.seen = Number(out[out.length - 1].id);
    return out;
  }
  function onState(s) {
    if (!s || typeof s !== "object") return;
    lobbyState(s);
    const gen = String(s.generation);
    if (feed.gen !== null && gen !== feed.gen) { trayReset(); clearCards(); feed.queue.length = 0; feed.scored = false; } // a reset: nothing queued plays
    feed.gen = gen;
    const fresh = feedPick(feed, s);
    if (!fresh.length) return;
    if (hidden()) return; // nobody is watching: don't pile up moments for later
    for (const e of fresh) feed.queue.push(e);
    if (feed.queue.length > 40) feed.queue.splice(0, feed.queue.length - 40);
    drain();
  }
  function drain() {
    if (feed.busy) return;
    const e = feed.queue.shift();
    if (!e) return;
    feed.busy = true;
    let gap = 120;
    try { gap = play(e); } catch { gap = 120; }
    setTimeout(() => { feed.busy = false; drain(); }, gap);
  }
  /* fn() once the subtitles show the line that matches re (at most maxMs from now), so a moment doesn't give the words
     away; without subtitles for it (presenting by hand) after manualMs */
  function whenSaid(re, maxMs, manualMs, fn) {
    const k = player.k, target = player.active() && k.chunks ? k.chunks.findIndex((c) => re.test(c.join(" "))) : -1;
    if (target < 0) { setTimeout(fn, manualMs); return; }
    const t0 = now();
    const tick = () => { if (player.k !== k || k.chunk >= target || now() - t0 > maxMs) fn(); else setTimeout(tick, 120); };
    tick();
  }
  /* one event -> one moment; returns how long to wait before the next one */
  function play(e) {
    if (lobby.visible || quiet) return 0; // quiet: the ad plays (the feed still moves on: nothing is kept for later)
    const here = sceneId(), scene = e.scene || null, member = e.member || null;
    if (scene && here && scene !== here) return 0; // the Day-1 party while the stage shows the family, or the other way round
    const who = e.who || person(member).name;
    const kind = String(e.kind || "other");
    if (kind === "react") { emojiFly(e); return 260; }
    if (kind === "comment") {
      const q = e.quote || (/[“"](.+)[”"]\s*$/.exec(String(e.text || "")) || [])[1];
      const p = memberPhone(member, scene);
      card({ member, who, phone: p, html: q ? "<q>" + esc(q) + "</q>" : esc(String(e.text || "").replace(new RegExp("^" + who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*:?\\s*"), "")), icon: "💬" });
      if (p) spotlight(p.key, 2200);
      return 500;
    }
    if (kind === "join") {
      if ((scene || here) === "day1") { trayFor(e.party); trayJoin(member, e.who, memberPhone(member, "day1")); return member === "mom" ? 500 : 280; }
      card({ member, who, html: esc(e.text || who + " joined"), icon: "👋" });
      return 400;
    }
    if (kind === "party") { if ((scene || here) === "day1") { trayFor(e.party); partyMoment(e); } return 600; }
    if (kind === "post") {
      if (member === "ollie" && (scene || here) !== "day1") { scoreMoment(e, !feed.scored); feed.scored = true; return 1600; }
      const first = (scene || here) === "day1";
      card({ member, who, kind: "post", title: first ? who + " posted the first photo" : who + " posted", html: esc(String(e.text || "").replace(/^\S+\s+posted\s*/i, "") || "a new post"), icon: "📸" });
      if (first) { const p = heroPhone(); if (p) { const r = screenRect(p); confetti({ x: r.left + r.width / 2, y: r.top + r.height * 0.35, n: 60, spread: 110, speed: 12 }); } }
      return 600;
    }
    if (kind === "void") { voidMoment(e); return 1800; }
    if (kind === "vote") { whenSaid(/\bfamily picked\b/i, 6000, 1800, () => voteMoment(e)); return 2000; }
    if (e.text) card({ member, who, html: esc(e.text) });
    return 400;
  }

  /* ------------------------------------------------------------------ the autoplay: subtitles, progress, getting ready */
  const subs = mk("div", "", '<div class="who"><span class="wave"><i></i><i></i><i></i><i></i></span>Ollie</div><div class="line"></div>');
  subs.id = "fx-subs";
  subs.setAttribute("aria-hidden", "true");
  const prog = mk("div", "", '<span class="st"><i></i><span>Autoplay</span></span><span class="lb"></span><div class="tr"></div><span class="tm"></span>');
  prog.id = "fx-prog";
  prog.setAttribute("aria-hidden", "true");
  const prep = mk("div", "", '<span class="fx-spin"></span><div><b>Getting the demo ready</b><span>Fresh data, phones restarting. The show starts by itself.</span></div>');
  prep.id = "fx-prep";
  prep.setAttribute("role", "status");
  const player = {
    state: "idle", sayOn: prefs.subs === true, step: null, // captions off unless S turns them on
    elBase: 0, elAt: 0, pausedAt: 0,
    k: { chunks: [], weights: [], total: 0, start: 0, dur: 0, chunk: -1, word: -1 },
    active() { return this.state === "playing" || this.state === "paused" || this.state === "resetting"; },
    elapsed() { return this.elBase + (this.state === "playing" ? now() - this.elAt : 0); },
  };
  function totalMs() { const sp = W.StagePlayer; if (sp && Number(sp.totalMs) > 0) return Number(sp.totalMs); const c = cfg(); const t = c && c.scenes ? c.scenes.reduce((a, s) => a + (Number(s.budgetSec) || 0), 0) * 1000 : 0; return t || 280000; }
  const fmt = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  function buildProgress() {
    const c = cfg(), tr = prog.querySelector(".tr");
    if (!c || !c.scenes || tr.childElementCount) return;
    tr.innerHTML = c.scenes.map((s) => '<div class="sg" style="--f:' + (Number(s.budgetSec) || 1) + '"><b>' + esc(s.name) + '</b><div class="tk"><i></i></div></div>').join("");
  }
  /* the SAY line in short pieces (a subtitle is one line), each word weighted by its length and the pause after it */
  const MAXC = 58;
  const chars = (ws) => ws.reduce((a, w) => a + w.length + 1, -1);
  function chunkify(text) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    // sentences, then clauses (after , ; : —), each a list of words
    const split = (ws, re) => { const out = []; let cur = []; for (const w of ws) { cur.push(w); if (re.test(w)) { out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; };
    const out = [];
    for (const sentence of split(words, /[.!?…]["”’)]*$/)) {
      if (chars(sentence) <= MAXC) { out.push(sentence); continue; }
      let cur = [];
      for (const clause of split(sentence, /[,;:—–]["”’)]*$/)) {
        if (cur.length && chars(cur.concat(clause)) <= MAXC) { cur = cur.concat(clause); continue; }
        if (cur.length) out.push(cur);
        cur = clause;
        if (chars(cur) > MAXC) { // still too long: even pieces
          const n = Math.ceil(chars(cur) / MAXC), per = Math.ceil(cur.length / n);
          for (let i = 0; i < cur.length; i += per) out.push(cur.slice(i, i + per));
          cur = [];
        }
      }
      if (cur.length) out.push(cur);
    }
    // a tiny tail ("Thank you.") joins the line before it when that still fits
    for (let i = out.length - 1; i > 0; i--) if (chars(out[i]) < 14 && chars(out[i - 1].concat(out[i])) <= MAXC + 8) { out[i - 1] = out[i - 1].concat(out[i]); out.splice(i, 1); }
    for (let i = 0; i < out.length - 1; i++) if (chars(out[i]) < 14 && chars(out[i].concat(out[i + 1])) <= MAXC + 8) { out[i] = out[i].concat(out[i + 1]); out.splice(i + 1, 1); } // and a tiny head ("Next:")
    return out;
  }
  const weight = (w) => w.length + 2 + (/[.!?…]["”’)]*$/.test(w) ? 7 : /[,;:—–]["”’)]*$/.test(w) ? 3 : 0);
  function onStep(d) {
    if (!d) return;
    player.step = d;
    if (Number.isFinite(Number(d.elapsedMs))) { player.elBase = Number(d.elapsedMs); player.elAt = now(); }
    if (player.state !== "playing" && player.state !== "paused") setPlayer("playing");
    buildProgress();
    player.label = d.label ? String(d.label) : "";
    prog.querySelector(".lb").textContent = player.label;
    const say = String(d.say || "").trim();
    if (say) {
      const chunks = chunkify(say), weights = chunks.map((c) => c.map(weight));
      const words = say.split(/\s+/).length, total = weights.flat().reduce((a, b) => a + b, 0) || 1;
      const dur = Number(d.speakMs) > 0 ? Number(d.speakMs) : Number(d.durationMs) > 0 ? Number(d.durationMs) : Math.max(2000, (words / 2.6) * 1000);
      // base/span: the part of the line (in weight units) this stretch of time says; a cue says the first part, then holds
      player.k = { chunks, weights, total, base: 0, span: total, start: now(), dur, chunk: -1, word: -1, paused: 0, hold: null };
      const cw = d.cue && Number(d.cue.word) > 0 && Number(d.cue.word) < words ? Number(d.cue.word) : 0;
      if (cw) {
        const flat = weights.flat(), first = flat.slice(0, cw).reduce((a, b) => a + b, 0);
        let ci = 0, n = 0; // the chunk and the word in it where the first part ends
        while (ci < chunks.length && n + chunks[ci].length < cw) n += chunks[ci++].length;
        player.k.span = first;
        player.k.dur = Number(d.cue.speakMs) > 0 ? Number(d.cue.speakMs) : (cw / 2.6) * 1000;
        player.k.hold = { word: cw, rest: total - first, chunk: Math.min(ci, chunks.length - 1), upTo: cw - n, index: d.index };
      }
      if (player.state === "paused") player.k.pausedAt = now();
      subsShow(true);
      if (d.scene === "next" || /thank you\.?$/i.test(say)) player.k.thanks = true;
    }
    loop(tickPlayer);
  }
  /* the cue came (player:cue), or never came within 12 s of the first part: say the rest (once the first words are said) */
  function release(speakMs) {
    const k = player.k, h = k.hold;
    if (!h) return;
    const t = now(), active = t - k.start - (k.paused || 0) - (k.pausedAt ? t - k.pausedAt : 0);
    if (active < k.dur) { h.go = Number(speakMs) || 0; return; } // early: tickPlayer lets go when the first part is said
    k.hold = null; k.base = k.base + k.span; k.span = h.rest; k.start = now(); k.paused = 0;
    k.dur = Number(speakMs) > 0 ? Number(speakMs) : Math.max(1500, (h.rest / Math.max(1, k.total)) * 9000);
    if (k.pausedAt) k.pausedAt = now();
    loop(tickPlayer);
  }
  const h0 = (k) => k.hold && k.hold.go != null;
  function tickPlayer() {
    const k = player.k, t = now();
    if (subs.classList.contains("on") && k.chunks.length) {
      const pausedFor = k.pausedAt ? t - k.pausedAt : 0;
      const active = t - k.start - (k.paused || 0) - pausedFor;
      const p = clamp(active / k.dur, 0, 1);
      if (k.hold && (active > k.dur + 12000 || (h0(k) && p >= 1))) { release(k.hold.go || 0); return true; } // the cue came early, or never came: the rest from the next frame
      let acc = 0, ci = 0, wi = -1;
      const target = k.base + p * k.span;
      outer: for (let i = 0; i < k.weights.length; i++) {
        for (let j = 0; j < k.weights[i].length; j++) {
          if (acc + k.weights[i][j] * 0.35 > target) { ci = i; wi = j; break outer; }
          acc += k.weights[i][j]; ci = i; wi = j + 1;
        }
      }
      if (k.hold && (p >= 1 || ci > k.hold.chunk)) { ci = k.hold.chunk; wi = k.hold.upTo; } // waiting for the cue: the first part stays, all said
      else if (wi >= k.chunks[ci].length && ci < k.chunks.length - 1) { ci++; wi = 0; }
      if (ci !== k.chunk) renderChunk(ci);
      if (wi !== k.word) {
        k.word = wi;
        const spans = subs.querySelectorAll(".line span");
        spans.forEach((s, i) => { s.className = i < wi ? "said" : i === wi ? "now" : ""; });
      }
      if (p >= 1 && !k.hold && k.thanks && !k.thanked) { k.thanked = true; thanksMoment(); }
      if (p >= 1) subs.classList.add("idle"); else subs.classList.remove("idle");
    }
    if (prog.classList.contains("on")) {
      const c = cfg(), el = player.elapsed();
      if (c && c.scenes) {
        let s0 = 0;
        const sgs = prog.querySelectorAll(".sg");
        c.scenes.forEach((s, i) => {
          const len = (Number(s.budgetSec) || 0) * 1000, f = len ? clamp((el - s0) / len, 0, 1) : 0;
          const sg = sgs[i];
          if (sg) {
            const fi = sg.firstElementChild.nextElementSibling.firstElementChild, v = f.toFixed(3);
            if (fi.dataset.v !== v) { fi.dataset.v = v; fi.style.transform = "scaleX(" + v + ")"; }
            const nowSeg = player.step && player.step.scene ? player.step.scene === s.key : f > 0 && f < 1;
            sg.classList.toggle("now", nowSeg);
          }
          s0 += len;
        });
      }
      const txt = fmt(el), tot = fmt(Math.max(totalMs(), el));
      const tm = prog.querySelector(".tm");
      if (tm.dataset.v !== txt + tot) { tm.dataset.v = txt + tot; tm.innerHTML = esc(txt) + " <small>/ " + esc(tot) + "</small>"; }
    }
    return subs.classList.contains("on") || prog.classList.contains("on");
  }
  function renderChunk(ci) {
    const k = player.k, line = subs.querySelector(".line");
    k.chunk = ci; k.word = -1;
    line.innerHTML = (k.chunks[ci] || []).map((w) => "<span>" + esc(w) + "</span>").join(" ");
    if (!reduced()) anim(line, [{ opacity: 0, transform: "translateY(10px)" }, { opacity: 1, transform: "none" }], { duration: 260, fill: "none" });
  }
  function subsShow(on) {
    const want = on && player.sayOn && player.k.chunks.length > 0;
    subs.classList.toggle("on", want);
    D.body.classList.toggle("fx-subs", want);
    if (want) D.body.classList.add("fx-subs-room"); // kept until the scene changes (onScene): "Thank you" doesn't jump
  }
  function setPlayer(state, error) {
    const was = player.state;
    if (state === was) return;
    const t = now();
    if (was === "playing") player.elBase = player.elapsed();
    player.state = state;
    if (state === "playing") {
      player.elAt = t;
      if (player.k.pausedAt) { player.k.paused = (player.k.paused || 0) + (t - player.k.pausedAt); player.k.pausedAt = 0; }
    }
    if ((state === "paused" || state === "error") && !player.k.pausedAt) player.k.pausedAt = t;
    // a new run (from idle, done or a dead end): the clock and the words start over; carrying on after "stuck" keeps them
    const startOver = (state === "resetting" && was !== "paused") || (state === "playing" && ["idle", "done", "stopped"].includes(was));
    if (startOver) { player.elBase = 0; player.elAt = t; player.k = { chunks: [], weights: [], total: 0, start: 0, dur: 0, chunk: -1, word: -1 }; }
    prep.classList.toggle("on", state === "resetting" && !lobby.visible);
    lobby.el && lobby.el.classList.toggle("starting", state === "resetting" || (state === "playing" && lobby.visible && !lobby.leaving));
    if (state === "resetting" && lobby.visible) lobbyPlayText("Getting the demo ready…", "Fresh data, phones restarting");
    if (lobby.visible) lobbyQr();
    if (state === "playing") { if (lobby.visible) lobbyHide({ via: "play" }); buildProgress(); prog.classList.add("on"); D.body.classList.add("fx-playing"); }
    // stuck ("error"): the player waits for the presenter to do the step by hand; P carries on, Esc ends it (its own toast says so)
    const paused = state === "paused", stuck = state === "error";
    prog.classList.toggle("paused", paused || stuck);
    prog.classList.toggle("stuck", stuck);
    subs.classList.toggle("paused", paused);
    prog.querySelector(".st span").textContent = paused ? "Paused · P resumes" : stuck ? "Stuck · do it by hand, then P" : "Autoplay";
    if (state === "done") {
      if (player.k.thanks && !player.k.thanked) { player.k.thanked = true; thanksMoment(); }
      setTimeout(() => { if (player.state === "done") { prog.classList.remove("on"); subsShow(false); D.body.classList.remove("fx-playing"); } }, 2500);
    }
    if (stuck) subsShow(false);
    if (state === "idle" || state === "stopped" || (stuck && (was === "resetting" || lobby.visible))) {
      prog.classList.remove("on"); subsShow(false); D.body.classList.remove("fx-playing"); prep.classList.remove("on");
      if (lobby.visible) { lobby.starting = false; lobby.el.classList.remove("starting"); lobbyPlayText(stuck ? "Couldn't start" : "", stuck && error ? String(error).slice(0, 80) : ""); }
    }
    loop(tickPlayer);
  }

  /* ------------------------------------------------------------------ the lobby */
  const lobby = { el: null, visible: false, starting: false, leaving: false, qrUrl: undefined, filled: false, t: 0, atStart: false, fresh: undefined, resetting: false };
  const LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="paper" d="M5 0.5h14v21l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"/>' +
    '<path class="ln l1" pathLength="1" d="M8.5 6h7"/><path class="ln l2" pathLength="1" d="M8.5 10h7"/><path class="ln l3" pathLength="1" d="M8.5 14h4.5"/></svg>';
  function lobbyFill() {
    const el = lobby.el;
    if (!el) return;
    const c = cfg() || {}, t = c.title || {};
    const word = t.wordmark || "Receipts";
    if (!lobby.filled) {
      lobby.filled = true;
      $("lb-logo").innerHTML = LOGO;
      $("lb-word").innerHTML = [...word].map((ch, i) => '<span style="--i:' + i + '">' + esc(ch) + "</span>").join("");
      const faces = ["ollie", "mom", "grandma", "dad", "mollie", "joe", "matthew", "nick"];
      $("lb-faces").innerHTML = faces.map((k, i) => avatar(person(k), "--i:" + i)).join("") + '<span class="fx-av" style="--c:#1d2530;color:#a6b0bf;--i:' + faces.length + '">+' + (TOTAL - faces.length) + "</span>";
      const fl = el.querySelector(".lb-floaters");
      if (fl && !fl.childElementCount) {
        const E = ["❤️", "🔥", "👏", "😂", "💪", "📸", "🏆", "🧾"];
        fl.innerHTML = Array.from({ length: 14 }, (_, i) => '<span style="left:' + (4 + ((i * 37) % 92)) + "%;--sz:" + (28 + ((i * 13) % 30)) + "px;--d:" + (13 + ((i * 7) % 11)) + "s;--dl:-" + ((i * 2.3) % 14).toFixed(1) + "s;--dx:" + (((i * 53) % 120) - 60) + 'px">' + E[i % E.length] + "</span>").join("");
      }
    }
    $("lb-pitch").textContent = t.pitch || "A weekly points game for families and friends";
    const party = (c.party && c.party.name) || "Gullick Family";
    $("lb-party").textContent = "The " + party.replace(/^the\s+/i, "");
    $("lb-party-sub").textContent = "Ollie, Mom, Grandma and " + (TOTAL - 3) + " more, on live phones";
    const mins = totalMs();
    const stats = [[TOTAL, "family members"], [5, "weeks of history"], [3, "live phones"], [fmt(mins), "live show"]];
    const st = $("lb-stats");
    if (st && st.dataset.v !== String(mins)) {
      st.dataset.v = String(mins);
      st.innerHTML = stats.map(([n, k], i) => '<div class="lb-in" style="--i:' + (i + 3) + '"><b data-n="' + esc(n) + '">' + esc(n) + "</b><span>" + esc(k) + "</span></div>").join("");
    }
  }
  function countUp() {
    if (reduced()) return;
    const els = [...lobby.el.querySelectorAll(".lb-stats b")].filter((b) => /^\d+$/.test(b.dataset.n || ""));
    const t0 = now() + 900;
    for (const b of els) b.textContent = "0";
    loop(() => {
      const p = clamp((now() - t0) / 1100, 0, 1), e = 1 - Math.pow(1 - p, 3);
      for (const b of els) b.textContent = String(Math.round(Number(b.dataset.n) * e));
      return p < 1 && lobby.visible;
    });
  }
  function lobbyPlayText(label, sub) {
    const has = !!(W.StagePlayer && typeof W.StagePlayer.play === "function");
    if (!lobby.el) return;
    lobby.el.classList.toggle("noplay", !has);
    $("lb-play-label").textContent = label || (has ? "Play the demo" : "Autoplay isn't loaded");
    $("lb-play-sub").textContent = sub || (has ? "It plays by itself, about " + fmt(totalMs()) : "Present it yourself, or check scripts/demo/stage-player.js");
  }
  function lobbyShow(opts = {}) {
    const el = lobby.el;
    if (!el || lobby.visible) return;
    lobbyFill();
    const w = where();
    // the opening lobby (at load, or on the title with nothing playing): → presents from the title. Opened mid-show (L)
    // it is only an overlay: → just closes it where the presenter was, and it always shows the QR code (latecomers)
    lobby.atStart = !!opts.initial || (!player.active() && (!w || (w.scene === 0 && w.beat === 0)));
    lobby.visible = true; lobby.leaving = false; lobby.starting = false;
    lobbyQr();
    clearTimeout(lobby.t);
    el.hidden = false;
    el.classList.remove("out", "on", "play", "starting");
    lobbyPlayText();
    D.body.classList.add("fx-lobby");
    clearCards();
    void el.offsetWidth;
    el.classList.add("on", "play");
    countUp();
  }
  function lobbyHide(opts = {}) {
    const el = lobby.el;
    if (!el || !lobby.visible) return;
    lobby.visible = false; lobby.leaving = true; lobby.starting = false;
    el.classList.add("out");
    el.classList.remove("starting");
    D.body.classList.remove("fx-lobby");
    clearTimeout(lobby.t);
    lobby.t = setTimeout(() => { el.hidden = true; el.classList.remove("on", "out", "play"); lobby.leaving = false; }, 800);
    if (opts.present && lobby.atStart) {
      const s = S(), w = where();
      if (s && typeof s.go === "function" && w && (w.scene !== 0 || w.beat !== 0)) { try { s.go(0, 0); } catch {} }
    }
    const w = where();
    if (!w || w.scene === 0) { const card = $("card-title"); if (card && card.classList.contains("on")) { card.classList.remove("on"); void card.offsetWidth; card.classList.add("on"); } }
    if (player.state === "resetting") prep.classList.add("on");
  }
  /* The QR card: hidden until its image loads; in the opening lobby on data that isn't fresh, "Reset first" instead of the
     code (Play would wipe and reseed under the phones that scanned it: their live updates would stop) */
  function lobbyQr() {
    const box = $("lb-qr"), wait = $("lb-qr-wait");
    if (!box) return;
    const busy = lobby.resetting || player.state === "resetting";
    box.classList.toggle("stale", lobby.fresh === false && lobby.atStart);
    if (wait) {
      const b = wait.querySelector("b"), sp = wait.querySelector("span");
      const t = busy ? ["Resetting the demo…", "Fresh data, every phone restarting. The code appears in a moment."] : ["Reset first", "The code to follow along appears once the demo data is fresh (Reset demo, bottom left): a reset would cut off phones that scanned it before."];
      if (b && b.textContent !== t[0]) { b.textContent = t[0]; sp.textContent = t[1]; }
      wait.classList.toggle("busy", busy);
    }
  }
  function lobbyState(s) {
    if (!lobby.el) return;
    const url = s.phone && typeof s.phone.audienceUrl === "string" && s.phone.audienceUrl ? s.phone.audienceUrl : null;
    if (url !== lobby.qrUrl) {
      lobby.qrUrl = url;
      const box = $("lb-qr"), img = $("lb-qr-img");
      if (!url) { box.hidden = true; lobby.el.classList.add("no-qr"); }
      else {
        img.onload = () => { if (lobby.qrUrl === url) { box.hidden = false; lobby.el.classList.remove("no-qr"); } };
        img.onerror = () => { box.hidden = true; lobby.el.classList.add("no-qr"); };
        img.src = "/__stage/qr.svg?v=" + hash(url).toString(36);
      }
    }
    lobby.fresh = s.fresh;
    lobbyQr();
    const f = $("lb-fresh");
    if (f) {
      const html = s.fresh === true ? "<i></i>Fresh demo data: ready to play" : s.fresh === false ? (lobby.resetting ? "<i></i>Resetting…" : "<i></i>Played before: Reset demo now (Play would reset first)") : "";
      if (f.innerHTML !== html) { f.innerHTML = html; f.classList.toggle("old", s.fresh === false); }
    }
  }
  async function resetDemo() {
    const b = $("lb-reset");
    if (!b || b.disabled) return;
    b.disabled = true; b.textContent = "Resetting…";
    lobby.resetting = true; lobbyQr();
    let ok = false, err = "";
    try {
      // longer than the server's own limit (its reset child may take 120 s, after waiting for one already running)
      const r = await fetch("/__stage/reset", { method: "POST", signal: AbortSignal.timeout(150000) });
      const j = await r.json().catch(() => ({}));
      ok = r.ok && j.ok !== false;
      if (!ok) err = j.error || (r.status === 404 ? "this stage can't reset (run npm run demo:reset)" : "HTTP " + r.status);
    } catch (e) { err = (e && e.message) || String(e); }
    lobby.resetting = false; lobbyQr();
    b.textContent = ok ? "Reset ✓" : "Reset failed";
    if (!ok) toast("The reset didn't work: " + err);
    setTimeout(() => { b.disabled = false; b.textContent = "Reset demo"; }, 2500);
  }
  function startPlay() {
    const P = W.StagePlayer;
    if (!P || typeof P.play !== "function") { lobbyPlayText(); toast("The autoplay isn't loaded (scripts/demo/stage-player.js). Present it yourself: →"); return; }
    let st = null;
    try { st = P.state; } catch {}
    const name = String((st && typeof st === "object" ? st.state : st) || "idle");
    if (name === "playing" || name === "resetting") return;
    // Play in the lobby always starts the show over from the top: a paused or stuck run is ended first (play() then
    // resets the demo, because the data isn't fresh any more)
    if ((name === "paused" || name === "error") && typeof P.stop === "function") { try { P.stop(); } catch {} }
    lobby.starting = true;
    lobby.el.classList.add("starting");
    lobbyPlayText("Starting…", "Getting the phones ready");
    try {
      const r = P.play();
      if (r && typeof r.then === "function") r.then(null, (e) => { setPlayer("error", (e && e.message) || String(e)); });
    } catch (e) { setPlayer("error", (e && e.message) || String(e)); }
    clearTimeout(lobby.watch);
    lobby.watch = setTimeout(() => { if (lobby.visible && lobby.starting && player.state !== "resetting" && player.state !== "playing") { lobby.starting = false; lobby.el.classList.remove("starting"); lobbyPlayText(); } }, 45000);
  }
  /* ↺ Restart, top right (hidden in the lobby): ends whatever plays and goes back to the lobby, the QR code and Play.
     Play there starts the show from the top (it resets the demo first, because the data isn't fresh any more). */
  function restartToLobby() {
    const P = W.StagePlayer;
    try { if (P && typeof P.stop === "function") P.stop(); } catch {}
    try { if (W.Stage && typeof W.Stage.go === "function") W.Stage.go(0, 0); } catch {}
    if (lobby.visible) return;
    lobbyShow({ initial: true });
  }
  function bindRestart() {
    if ($("fx-restart")) return;
    const b = D.createElement("button");
    b.id = "fx-restart"; b.type = "button"; b.title = "Back to the start: the QR code and Play";
    b.innerHTML = '<span aria-hidden="true">↺</span> Restart';
    b.addEventListener("click", (e) => { e.preventDefault(); e.currentTarget.blur(); restartToLobby(); });
    D.body.appendChild(b);
  }
  function bindLobby() {
    lobby.el = $("lobby");
    if (!lobby.el) return;
    const click = (id, fn) => { const b = $(id); if (b) b.addEventListener("click", (e) => { e.currentTarget.blur(); fn(); }); };
    click("lb-play", startPlay);
    click("lb-self", () => lobbyHide({ present: true }));
    click("lb-reset", resetDemo);
  }
  function wantLobbyAtStart() {
    const q = new URLSearchParams(location.search);
    if (q.get("lobby") === "1") return true;
    if (q.get("film") === "1") return false; // the recorded film starts on black (scripts/demo/record-ad.mjs)
    if (q.get("lobby") === "0" || q.get("scene")) return false;
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem("receipts-stage:v1") || "{}") || {}; } catch {}
    return !(Number(saved.scene) > 0);
  }

  /* ------------------------------------------------------------------ quiet: the ad plays (scripts/demo/stage-ad.js)
     On: what is on screen goes (cards, the Day-1 tray, typing chips, confetti, a moment in flight, the green spotlight) and
     nothing new comes; the feed's events are dropped, not saved for later. Off: as before (the next event plays). */
  function setQuiet(on) {
    on = !!on;
    if (on === quiet) return quiet;
    quiet = on;
    if (D.body) D.body.classList.toggle("fx-quiet", on);
    if (!on) return quiet;
    feed.queue.length = 0;
    clearCards();
    trayShow(false);
    for (const t of typing.values()) { clearTimeout(t.timer); t.el.remove(); }
    typing.clear();
    clearTimeout(spot.t); spot.key = null;
    for (const ph of (cfg() || {}).phones || []) { const r = phoneRec(ph.key); if (r && r.el) r.el.classList.remove("fx-spot", "fx-pulse"); }
    parts.length = 0; clearCanvas();
    for (const el of [...layer.children, ...top.children]) if (el !== tray.el) el.remove();
    return quiet;
  }

  /* ------------------------------------------------------------------ wiring */
  function start() {
    D.body.appendChild(under); D.body.appendChild(cv); D.body.appendChild(layer); D.body.appendChild(top);
    D.body.appendChild(subs); D.body.appendChild(prog); D.body.appendChild(prep);
    bindLobby();
    bindRestart();
    const cssOk = () => getComputedStyle(R).getPropertyValue("--fx-loaded").trim() === "1";
    if (lobby.el && wantLobbyAtStart()) {
      // the lobby needs its styles: if stage-fx.css didn't arrive it stays hidden (the stage works as before)
      const tryShow = (n) => { if (cssOk()) lobbyShow({ initial: true }); else if (n > 0) setTimeout(() => tryShow(n - 1), 100); };
      tryShow(30);
    }
    W.addEventListener("stage:state", (e) => onState(e.detail));
    W.addEventListener("stage:scene", (e) => onScene(e.detail));
    W.addEventListener("player:state", (e) => { const d = e.detail || {}; setPlayer(String(d.state || "idle"), d.error); });
    W.addEventListener("player:step", (e) => onStep(e.detail));
    W.addEventListener("player:aim", (e) => aimFx(e.detail));
    W.addEventListener("player:tap", (e) => tapFx(e.detail));
    W.addEventListener("player:cue", (e) => { const d = e.detail || {}; const h = player.k.hold; if (h && (d.index == null || h.index == null || d.index === h.index)) release(d.speakMs); });
    // what the player is doing now; after 4 s back to the step's name (a tap's label goes stale)
    let lbT = 0;
    W.addEventListener("player:action", (e) => {
      const d = e.detail || {}, lb = prog.querySelector(".lb");
      lb.textContent = String(d.label || player.label || "").slice(0, 60);
      clearTimeout(lbT);
      lbT = setTimeout(() => { if (player.label) lb.textContent = player.label; }, 4000);
    });
    W.addEventListener("stage:day1-reset", () => { trayReset(); feed.queue = feed.queue.filter((x) => x.scene !== "day1"); });
    W.addEventListener("player:type", (e) => typeFx(e.detail));
    W.addEventListener("message", (e) => {
      const d = e.data, c = cfg();
      if (!d || typeof d !== "object" || d.type !== "focus" || !c || d.source !== ((c.bridge && c.bridge.source) || "receipts-demo-bridge")) return;
      const ph = (c.phones || []).find((p) => p.origin === e.origin);
      if (ph && !player.active()) spotlight(ph.key, 6000);
    });
    let rz = 0;
    W.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { sizeCanvas(); relayout("left"); relayout("right"); trayPlace(); }, 150); });
    // the flow line's glint needs the line's length
    lobbyPlayText();
    // a player that loads after us, or is already playing when we load
    let tries = 0;
    const late = setInterval(() => {
      tries++;
      if (lobby.visible && !lobby.starting) lobbyPlayText();
      if (lobby.visible) lobbyFill();
      if (W.StagePlayer || tries > 40) clearInterval(late);
    }, 250);
  }

  W.StageFX = {
    lobby: {
      show: lobbyShow, hide: lobbyHide,
      toggle() { if (lobby.visible) lobbyHide({}); else lobbyShow(); },
      restart: restartToLobby,
      get visible() { return lobby.visible; },
      get atStart() { return lobby.visible && lobby.atStart; },
    },
    subtitles: {
      toggle() { player.sayOn = !player.sayOn; prefs.subs = player.sayOn; savePrefs(); subsShow(player.active() || player.state === "done"); return player.sayOn; },
      get on() { return player.sayOn; },
    },
    moment(kind, ev = {}) {
      const e = Object.assign({ id: -1, kind, member: kind === "react" ? "grandma" : kind === "comment" ? "matthew" : kind === "join" ? "dad" : "ollie", emoji: "❤️", text: "", scene: sceneId() }, ev);
      if (kind === "thanks") return thanksMoment();
      if (kind === "vote" && !e.text) e.text = "Joe: Rake the leaves at Grandma's";
      if (kind === "comment" && !e.quote) e.quote = "Enjoy first place while it lasts.";
      return play(e);
    },
    get playerState() { return player.state; },
    get quiet() { return quiet; },
    set quiet(on) { setQuiet(on); },
    util: { chunkify, feedPick, parseMoment, person, fmt }, // pure helpers (tests/demo-fx.test.mjs)
  };
  if (D.body) start(); else D.addEventListener("DOMContentLoaded", start, { once: true });
})();
