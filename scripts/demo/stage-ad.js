/* The ad layer of the stage show (served at /__stage/ad.js, loaded after the player): while the show plays by itself it
   adds what turns it into an ad.
   - music: demo/.ad/bed.m4a from the title on, then outro.m4a from "Coming next" (it ends on a hit as the show ends)
   - an AI voiceover: one clip per step (vo-<step>.m4a), the post step's second half at the Post tap ("player:cue"),
     and extra lines at fixed times. The music ducks under the voice
   - taglines: big words across the bottom of the stage (scripts/demo/ad-copy.json "supers"), at a time in the step, at
     the cue, or at a tap the player makes; some with a sound (ding, thud, gavel); a whoosh when the scene changes
   It follows the player's events: P pauses all of it (the AudioContext is suspended, so the show clock and the audio stay
   together); Esc, Restart and a new Play stop it. A fast run (autoplay --fast) stays silent.
   M: music and voice on/off (remembered). No audio rendered yet (npm run demo:ad): it does nothing.
   window.StageAd = { ready: Promise<bool>, unlock(), stream(): MediaStream, get muted, mute(bool), state } (stream() for
   npm run demo:record: the same mix, whether or not M muted the speakers). */
(() => {
  "use strict";
  const W = window, D = document, BASE = "/__stage/ad/";
  const MUTE_KEY = "receipts-stage-ad-muted";
  const A = {
    man: null, buf: {}, ctx: null, pre: null, out: null, musicG: null, voG: null, sfxG: null, dest: null,
    on: false, step: null, stepT0: 0, scene: null, music: null, musicName: null, voEnd: 0, duckUntil: 0,
    pending: [], timers: 0, muted: (() => { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } })(),
  };
  const P = () => W.StagePlayer;
  const toast = (t) => { try { W.Stage && W.Stage.toast(t); } catch {} };

  /* ------------------------------------------------------------ audio graph */
  function graph() {
    if (A.ctx) return A.ctx;
    const C = W.AudioContext || W.webkitAudioContext;
    if (!C) return null;
    const ctx = (A.ctx = new C({ latencyHint: "playback" }));
    A.pre = ctx.createGain();                         // everything the ad plays
    A.out = ctx.createGain(); A.out.gain.value = A.muted ? 0 : 1;
    const comp = ctx.createDynamicsCompressor();      // glue, and no clipping when voice + music + a hit meet
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.2;
    A.pre.connect(comp); comp.connect(A.out); A.out.connect(ctx.destination);
    A.comp = comp;
    A.musicG = ctx.createGain(); A.musicG.gain.value = 0; A.musicG.connect(A.pre);
    A.voG = ctx.createGain(); A.voG.gain.value = 1; A.voG.connect(A.pre);
    A.sfxG = ctx.createGain(); A.sfxG.gain.value = 0.8; A.sfxG.connect(A.pre);
    return ctx;
  }
  const now = () => (A.ctx ? A.ctx.currentTime : 0);
  const MUSIC = () => (A.man && A.man.music && A.man.music.gain) || 0.55;
  const DUCK = () => (A.man && A.man.music && A.man.music.duck) || 0.18;

  const ready = (async () => {
    let man;
    try { const r = await fetch(BASE + "ad.json", { cache: "no-store" }); if (!r.ok) return false; man = await r.json(); } catch { return false; }
    if (!graph()) return false;
    const files = new Set();
    for (const s of Object.values(man.steps || {})) { if (s.vo) files.add(s.vo.file); if (s.cue) files.add(s.cue.file); for (const x of s.extra || []) files.add(x.file); }
    if (man.music) { files.add(man.music.bed.file); files.add(man.music.outro.file); }
    for (const x of Object.values(man.sfx || {})) files.add(x.file);
    await Promise.all([...files].map(async (f) => {
      try { const r = await fetch(BASE + f, { cache: "no-store" }); if (!r.ok) return; A.buf[f] = await A.ctx.decodeAudioData(await r.arrayBuffer()); } catch {}
    }));
    A.man = man;
    return Object.keys(A.buf).length > 0;
  })();

  function unlock() { const ctx = graph(); if (ctx && ctx.state === "suspended" && !A.held) ctx.resume().catch(() => {}); }
  // any click or key on the stage counts as the gesture the browser wants before it plays sound (Play is one)
  D.addEventListener("pointerdown", unlock, true);
  D.addEventListener("keydown", unlock, true);

  function play(file, when, gainNode, { offset = 0, gain = 1 } = {}) {
    const b = A.buf[file];
    if (!b || !A.ctx) return null;
    const src = A.ctx.createBufferSource(), g = A.ctx.createGain();
    src.buffer = b; g.gain.value = gain; src.connect(g); g.connect(gainNode);
    src.start(Math.max(now(), when), Math.max(0, Math.min(offset, b.duration - 0.05)));
    const h = { src, g, file, end: Math.max(now(), when) + b.duration - offset };
    src.onended = () => { try { g.disconnect(); } catch {} };
    return h;
  }
  function fadeStop(h, sec = 0.25) {
    if (!h || !A.ctx) return;
    const t = now();
    try { h.g.gain.cancelScheduledValues(t); h.g.gain.setValueAtTime(h.g.gain.value, t); h.g.gain.linearRampToValueAtTime(0, t + sec); h.src.stop(t + sec + 0.02); } catch {}
  }
  function duck(t0, t1) {
    const g = A.musicG.gain;
    A.duckUntil = Math.max(A.duckUntil, t1);
    try { g.cancelScheduledValues(t0); g.setTargetAtTime(MUSIC() * DUCK(), t0 - 0.05, 0.07); g.setTargetAtTime(MUSIC(), A.duckUntil + 0.1, 0.45); } catch {}
  }
  function say(file, at) {
    const b = A.buf[file];
    if (!b) return;
    const t = Math.max(at, A.voEnd + 0.12); // never talk over the last line: wait for it
    const h = play(file, t, A.voG);
    if (!h) return;
    A.voEnd = h.end; A.vo = h;
    duck(t, h.end);
  }
  function startMusic(name, offset = 0, fadeIn = 0.02) {
    const m = A.man && A.man.music && A.man.music[name];
    if (!m || !A.buf[m.file]) return;
    if (A.music) fadeStop(A.music, name === "outro" ? 0.6 : 0.3);
    A.music = play(m.file, now() + 0.02, A.musicG, { offset });
    A.musicName = name;
    const g = A.musicG.gain, t = now();
    if (!A.duckUntil || A.duckUntil < t) { try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(MUSIC(), t + fadeIn); } catch {} }
  }
  const sfx = (k, at = now()) => { const x = A.man && A.man.sfx && A.man.sfx[k]; if (x) play(x.file, at, A.sfxG); };

  /* ------------------------------------------------------------ taglines */
  const css = D.createElement("style");
  css.textContent = `
#ad-super { position: fixed; left: 50%; bottom: 2.6vh; z-index: 44; pointer-events: none; transform: translate(-50%, 0);
  display: flex; justify-content: center; width: max-content; max-width: 92vw; }
#ad-super .ln { font: 850 clamp(24px, 3vw, 58px)/1.05 var(--font, "Archivo", system-ui, sans-serif); font-stretch: 112%;
  letter-spacing: -0.02em; color: #fff; padding: 0.32em 0.62em 0.36em; border-radius: 0.42em; white-space: nowrap;
  background: rgb(11 14 19 / 0.82); box-shadow: 0 18px 50px rgb(0 0 0 / 0.45), inset 0 0 0 1px rgb(255 255 255 / 0.09);
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  opacity: 0; transform: translateY(30px) scale(0.94); transition: opacity 260ms ease, transform 420ms cubic-bezier(.2,1.3,.4,1); }
#ad-super .ln.in { opacity: 1; transform: none; }
#ad-super .ln.out { opacity: 0; transform: translateY(-16px) scale(0.98); transition: opacity 260ms ease, transform 300ms ease-in; }
#ad-super .ln em { font-style: normal; color: var(--accent, #3ddc6a); position: relative; }
#ad-super .ln em::after { content: ""; position: absolute; left: 0; right: 0; bottom: -0.06em; height: 0.1em; border-radius: 1em;
  background: currentColor; transform: scaleX(0); transform-origin: left; transition: transform 520ms cubic-bezier(.2,.9,.3,1) 220ms; }
#ad-super .ln.in em::after { transform: scaleX(1); }
#ad-super .ln .w { display: inline-block; opacity: 0; transform: translateY(0.35em); transition: opacity 240ms ease, transform 380ms cubic-bezier(.2,1.4,.4,1); }
#ad-super .ln.in .w { opacity: 1; transform: none; }
body.fx-lobby #ad-super { display: none; }
@media (prefers-reduced-motion: reduce) { #ad-super .ln, #ad-super .ln .w { transition: opacity 200ms linear !important; transform: none !important; } }
`;
  D.head.appendChild(css);
  let box = null, cur = null;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function superShow(text, hold) {
    if (!box) { box = D.createElement("div"); box.id = "ad-super"; box.setAttribute("aria-live", "polite"); D.body.appendChild(box); }
    superHide();
    const el = D.createElement("div");
    el.className = "ln";
    let i = 0;
    el.innerHTML = esc(text).replace(/\*([^*]+)\*/g, "<em>$1</em>").replace(/(<em>|<\/em>)|([^\s<>]+)/g, (m, tag, word) =>
      tag ? tag : `<span class="w" style="transition-delay:${60 + 70 * i++}ms">${word}</span>`);
    box.appendChild(el);
    void el.offsetWidth; el.classList.add("in");
    cur = { el, until: now() + (hold || 6) };
  }
  function superHide() {
    if (!cur) return;
    const el = cur.el; cur = null;
    el.classList.remove("in"); el.classList.add("out");
    setTimeout(() => el.remove(), 450);
  }
  function fire(s) { superShow(s.text, s.hold); if (s.sfx) sfx(s.sfx); }

  /* ------------------------------------------------------------ a clock that stops when the show pauses */
  function tick() {
    const t = now();
    for (const e of A.pending.slice()) if (t >= e.t) { A.pending.splice(A.pending.indexOf(e), 1); try { e.fn(); } catch {} }
    if (cur && t >= cur.until) superHide();
  }
  const at = (t, fn) => A.pending.push({ t, fn });

  /* ------------------------------------------------------------ following the show */
  function stopAll(fade = 0.5) {
    A.on = false; A.pending = []; A.step = null; A.scene = null; A.duckUntil = 0; A.voEnd = 0;
    if (A.music) fadeStop(A.music, fade); A.music = null; A.musicName = null;
    if (A.vo) fadeStop(A.vo, 0.15); A.vo = null;
    superHide();
    if (A.held && A.ctx) { A.held = false; A.ctx.resume().catch(() => {}); }
  }
  async function onStep(d) {
    if (!(await ready) || !A.man) return;
    const p = P();
    if (p && p.fast) { if (A.on) stopAll(0.2); return; }
    unlock();
    const id = d.id, e = A.man.steps[id] || {}, t = now();
    if (!A.on || d.index === 0) { // the show starts (or this page joined a run that was already on)
      stopAll(0.05);
      A.on = true;
      startMusic(id === "next" ? "outro" : "bed", id === "next" ? 0 : (d.elapsedMs || 0) / 1000, 0.6);
    } else if (id === "next" && A.musicName !== "outro") startMusic("outro", 0, 0.05);
    if (A.scene && d.scene !== A.scene && d.scene !== "day1") sfx("whoosh", t);
    A.scene = d.scene; A.step = { id, e, t0: t };
    A.pending = A.pending.filter((x) => x.keep);
    if (e.vo) say(e.vo.file, t + (e.delay || 0));
    for (const x of e.extra || []) if (typeof x.at === "number") at(t + x.at - 0.05, () => say(x.file, now()));
    for (const s of e.supers || []) if (typeof s.at === "number") at(t + s.at, () => fire(s));
  }
  function onCue(d) {
    if (!A.on || !A.step) return;
    const e = A.step.e;
    if (e.cue) say(e.cue.file, now() + 0.05);
    for (const s of e.supers || []) if (s.at === "cue") fire(s);
  }
  function onTap(d) {
    if (!A.on || !A.step) return;
    const label = String((d && d.label) || ""), hit = (x) => typeof x.at === "string" && x.at.startsWith("tap:") && label.startsWith(x.at.slice(4));
    for (const x of A.step.e.extra || []) if (hit(x)) say(x.file, now() + 0.05);
    for (const s of A.step.e.supers || []) if (typeof s.at === "string" && s.at.startsWith("tap:") && label.startsWith(s.at.slice(4))) fire(s);
  }
  function onState(d) {
    const st = String((d && d.state) || "");
    if (!A.ctx) return;
    if (st === "paused" && A.on) { A.held = true; A.ctx.suspend().catch(() => {}); return; }
    if (st === "playing" && A.held) { A.held = false; A.ctx.resume().catch(() => {}); return; }
    if (st === "idle" || st === "resetting") { if (A.on) stopAll(st === "idle" ? 0.8 : 0.2); return; }
    if (st === "done") { A.on = false; A.pending = []; setTimeout(superHide, 4000); } // the outro rings out
  }
  W.addEventListener("player:step", (e) => { onStep(e.detail || {}); });
  W.addEventListener("player:cue", (e) => onCue(e.detail || {}));
  W.addEventListener("player:tap", (e) => onTap(e.detail || {}));
  W.addEventListener("player:state", (e) => onState(e.detail || {}));
  setInterval(tick, 50);

  function mute(m) {
    A.muted = !!m;
    try { localStorage.setItem(MUTE_KEY, A.muted ? "1" : "0"); } catch {}
    if (A.out && A.ctx) { const t = now(); A.out.gain.cancelScheduledValues(t); A.out.gain.setTargetAtTime(A.muted ? 0 : 1, t, 0.05); }
    return A.muted;
  }
  D.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const tag = (e.target && e.target.tagName) || "";
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable)) return;
    if (e.key === "m" || e.key === "M") {
      ready.then((ok) => toast(ok ? (mute(!A.muted) ? "Music and voice off (M)" : "Music and voice on (M)") : "No ad audio yet: run npm run demo:ad"));
    }
  });

  W.StageAd = {
    ready, unlock,
    stream() { const ctx = graph(); if (!ctx) return null; if (!A.dest) { A.dest = ctx.createMediaStreamDestination(); A.comp.connect(A.dest); } return A.dest.stream; },
    get muted() { return A.muted; }, mute,
    get state() { return { on: A.on, step: A.step && A.step.id, music: A.musicName, ctx: A.ctx && A.ctx.state, t: now(), loaded: Object.keys(A.buf).length, voEnd: A.voEnd }; },
    test: { superShow, sfx },
  };
})();
