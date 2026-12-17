/* The film engine of the stage show (served at /__stage/ad.js, re-read on every request; loaded after the player, the 3D
   world and the room). While the show plays by itself (Play in the lobby, not a fast run) it turns the stage into an
   interactive ad, directed by scripts/demo/ad-copy.json (its "_" key explains every cue), with the voice and the score that
   npm run demo:ad rendered into demo/.ad/:
   - THE CLOCK. One film clock (seconds since Play) drives all of it: titles, camera, pictures, the world
     (StageWorld.tick) and the sound. P stops it (and suspends the AudioContext), so everything freezes together.
   - CUES. Every cue has a WHEN: seconds after its step starts | "cue" (the Post tap) | "aim:<label start>" (the finger sets
     off: player:aim) | "tap:<label start>" | "room:<question>" (window event room:close), plus delay; "if": "<fact>:<outcome>"
     is asked at that moment. Near the act's own impact (music.acts.*.hitAt) and at the finale's end they keep to the music
     itself, not to the clock. A voice line or a title can be a BRANCH {by, is}: which one plays is StageRoom.outcome(by)
     at that moment; an empty branch says nothing. {tokens} in titles come from StageRoom.vars(); a title whose token has no
     value is not shown (never an invented number).
   - THE SCORE, in acts (music.acts: open | day1 | later | tension | resolve | finale, each {file, dur, bpm, loopStart,
     loopEnd, hitAt?, cutAt?, chords?}). A new act starts on the next beat of the one playing; an act with loop points loops
     while its steps run long; the finale plays out so its last hit lands as the show ends. Music cues: hit | lift | rise |
     hush (the score falls away) | silence (everything but the voice, to zero, until the next hit). An impact the act already
     contains is never doubled.
     The room plays along: StageAd.note() plucks a note of the current chord on the next sixteenth. When a question appears
     one soft note says "your turn", the same every time; while it is open the score steps back behind a low-pass filter and,
     from the moment it can be answered, a clock ticks on the beat; the filter opens as time runs out (or, for taps, as far as
     the room has tapped), and lets go when the answers close.
   - THE VOICE: never two lines at once (a queue); the score ducks under it phrase by phrase; every branch is decoded before
     the show. A recording is only played while its words are the copy's (npm run demo:ad makes them again).
   - THE PICTURE: black from the moment Play is pressed, then titles: card (words on black), room (a fact about this room, on
     the floor under the phones), chapter (top left, its line fills up as the chapter runs; it goes when a phone, a question or
     a picture needs the room), big (StageWorld.big: giant type behind the phones), logo (the end card: black on paper). "Planned
     next" is a list that grows and stays until the cut. A soft ring shows where the finger goes and taps. The letterbox
     opens on the title's hit and closes in for the tension act.
   - THE WHOLE FRAME ("frame" cues): a photo (it stands still and darker while its question is open, then the camera goes in
     on the spot that gives it away), and the result of the vote as black words on paper (StageAd.holding: the player keeps
     the step until it, or a line of the voice, is over).
   - THE CAMERA. Where StageWorld runs, its 3D shots lead: the world gets mood / shot / wall / pulse / big cues, tick()
     every frame, audio() from an analyser on the score, focusPhone() while the player works a phone (until 1.5 s after the
     last tap), energy() from the room's tapping; a close-up (shot "macro") gets the box of the element it is about. This 2D
     camera only breathes (a quarter of the copy's zoom, a punch on a hit). Without the world the 2D camera does it all: the
     copy's framings, following the finger, keeping every phone whole.
   - STILLNESS. While a question is open nothing else moves: the camera's breathing stops, no words arrive.
   - The demo's family is data on the phones, never the story: no names over the phones, nothing from the feed beside them.
   Optional, looked up at the moment they are needed: window.StageWorld (stage-world.js), window.StageRoom (stage-room.js).
   Missing files: no StageRoom = the branches for an empty room; no voice or score = a silent but complete film (it needs
   ad.json or /__stage/ad/copy.json for its cues; with neither it does nothing). A fast run (autoplay --fast) stays plain
   and silent. Esc, Restart and a new Play stop it through a short dip to black, and the stage is the presenter's again,
   exactly as it was.
   THE FILM (the stage page with ?film=1; npm run demo:record): scripts/demo/film-copy.json directs, demo/.ad/film.json has its score.
   No room, no questions, no voice, no finger at rest. Every cue keeps the film's own time (a step that starts late doesn't move
   them), cuts are hard, and only the phones a shot is about stand in it ("only": [keys]; a shot of one phone has it alone).
   Its titles: feature {text, sub, side: l | r | auto, hold} (a heading in the part of the frame the phone leaves free),
   name (the same, for the montage), line {text} (at the foot of the frame, with a giant number), tally {rows, n} and tallyWin {row}
   (the ballot), mark (the logo on the first hit). ?lines=1: what the presenter says, at the foot of the frame (the practice video).
   M: music and voice on/off (remembered).
   window.StageAd = { ready: Promise<bool>, unlock(), stream(): MediaStream, get muted, mute(bool), state,
                      note(i, vel) } (stream() for npm run demo:record: the full mix, whether or not M muted the speakers). */
(() => {
  "use strict";
  const W = window, D = document, BASE = "/__stage/ad/";
  const QS = new URLSearchParams(location.search), FILM = QS.get("film") === "1", LINES = FILM && QS.get("lines") === "1";
  const MUTE_KEY = "receipts-stage-ad-muted";
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v, d) => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const P = () => W.StagePlayer || null;
  const S = () => W.Stage || null;
  const toast = (t) => { try { S() && S().toast(t); } catch {} };
  function pstate() { const p = P(); let s = null; try { s = p && p.state; } catch {} return String((s && typeof s === "object" ? s.state : s) || "idle"); }
  const isFast = () => { try { return !!(P() && P().fast); } catch { return false; } };
  const isBusy = () => { try { return !!(P() && P().busy); } catch { return false; } };
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const warn = (what, err) => console.warn("stage-ad:", what, err);

  /* ============================================================ the script: branches, tokens */
  const R = () => (W.StageRoom && typeof W.StageRoom === "object" ? W.StageRoom : null);
  function roomCall(m, ...a) { const r = R(); if (!r || typeof r[m] !== "function") return undefined; try { return r[m](...a); } catch (err) { warn("StageRoom." + m, err); return undefined; } }
  const roomView = () => { const r = R(); try { return (r && r.view) || null; } catch { return null; } };
  /* "phones" / "players": some | none; a question: its outcome, "none" when nobody answered (or there is no room) */
  const outcome = (by) => { const o = roomCall("outcome", String(by || "")); return o == null || o === "" ? "none" : String(o); };
  /* a plain value, or the branch of {by, is} the room chose (its own key, else "else"); null = nothing */
  function branch(v) {
    if (!v || typeof v !== "object" || !v.is || typeof v.is !== "object") return v == null ? null : v;
    const k = outcome(v.by);
    return own(v.is, k) ? v.is[k] : own(v.is, "else") ? v.is.else : null;
  }
  const audioOf = (v) => { const b = branch(v); return b && typeof b.file === "string" && b.file ? b : null; };
  function vars() {
    const v = Object.assign({}, roomCall("vars") || {});
    if (!v.penalty_text) { try { v.penalty_text = P().defaults.penalty; } catch {} } // nobody chose: the player votes for this one
    return v;
  }
  /* a title's words: the branch, its tokens filled in; null = don't show it. min: the first token has to reach it */
  function words(x) {
    let t = branch(x.text);
    if (t == null || t === "") return null;
    t = String(t).replace(/(\p{L})'(?=\p{L})/gu, "$1’"); // set as type
    if (!/\{\w+\}/.test(t)) return t;
    const v = vars();
    let ok = true, first = true;
    t = t.replace(/\{(\w+)\}/g, (_, k) => {
      const s = v[k] == null ? "" : String(v[k]).trim();
      if (s === "" || (first && x.min != null && !(num(s, 0) >= num(x.min, 1)))) ok = false;
      first = false;
      return s;
    });
    return ok ? t.replace(/\b1 (\w+?)s\b/g, "1 $1") : null;
  }

  /* ============================================================ sound */
  const A = {
    man: null, buf: {}, ctx: null, pre: null, out: null, last: null, scoreG: null, musicG: null, lpf: null, hushG: null, silG: null, voG: null, sfxG: null, noteG: null,
    an: null, anT: null, anF: null, dest: null, on: false, held: false, act: null, vo: null, voEnd: 0, duckUntil: 0, silUntil: 0, askOn: false, tickAt: 0, level: 0, bass: 0,
    muted: (() => { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } })(),
  };
  function graph() {
    if (A.ctx) return A.ctx;
    const C = W.AudioContext || W.webkitAudioContext;
    if (!C) return null;
    const ctx = (A.ctx = new C({ latencyHint: "playback" }));
    const gain = (v, to) => { const g = ctx.createGain(); g.gain.value = v; if (to) g.connect(to); return g; };
    A.out = gain(A.muted ? 0 : 1, ctx.destination);
    const lim = ctx.createDynamicsCompressor();       // the ceiling: voice, score, a hit and the room's notes together never clip
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
    lim.connect(A.out); A.last = lim;
    const comp = ctx.createDynamicsCompressor();      // gentle glue
    comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 2.5; comp.attack.value = 0.006; comp.release.value = 0.25;
    comp.connect(lim);
    A.pre = gain(0.92, comp);                         // everything the ad plays
    A.silG = gain(1, A.pre);                          // silence: everything but the voice
    A.hushG = gain(1, A.silG);                        // hush: the score falls away, its room stays
    A.lpf = ctx.createBiquadFilter(); A.lpf.type = "lowpass"; A.lpf.frequency.value = 20000; A.lpf.Q.value = 0.5; A.lpf.connect(A.hushG); // a question is open
    A.musicG = gain(0.6, A.lpf);                      // ducking under the voice
    A.scoreG = gain(1, A.musicG);                     // the acts, as written (what the world hears)
    A.voG = gain(1, A.pre);
    A.sfxG = gain(0.9, A.silG);
    A.noteG = gain(1, A.silG);                        // the room's notes
    const an = (A.an = ctx.createAnalyser());
    an.fftSize = 1024; an.smoothingTimeConstant = 0; an.minDecibels = -72; an.maxDecibels = -14;
    A.scoreG.connect(an); A.sfxG.connect(an); A.noteG.connect(an);
    A.anT = new Float32Array(an.fftSize); A.anF = new Uint8Array(an.frequencyBinCount);
    return ctx;
  }
  const now = () => (A.ctx ? A.ctx.currentTime : 0);
  const MUSIC = () => num(A.man && A.man.music && A.man.music.gain, 0.6);
  const DUCK = () => num(A.man && A.man.music && A.man.music.duck, 0.22);

  /* the score's acts: music.acts, or (an older manifest) the bed under everything and the outro as the finale */
  function acts() {
    const m = (A.man && A.man.music) || {};
    if (m.acts && typeof m.acts === "object") return m.acts;
    const o = {};
    if (m.bed && m.bed.file) o.bed = { file: m.bed.file, dur: m.bed.dur, bpm: 120, loopStart: null, loopEnd: null };
    if (m.outro && m.outro.file) o.finale = { file: m.outro.file, dur: m.outro.dur, bpm: 120, loopStart: null, loopEnd: null, hitAt: m.outro.hitAt };
    return o;
  }
  function actFor(id, e) {
    const all = acts();
    if (e && e.act) { // an act can have a version for a small or an empty room ("resolve-few", "resolve-none")
      const small = e.act + "-" + outcome("crowd");
      return all[small] ? small : all[e.act] ? String(e.act) : null; // named but not rendered: what plays carries on
    }
    if (all.bed) return id === "next" && all.finale ? "finale" : "bed";
    return null;
  }
  function finaleTimes() {
    const f = acts().finale || {}, c = (A.man && A.man.finale) || {};
    return { hitAt: num(f.hitAt, num(c.hitAt, 12.5)), logoAt: num(f.logoAt, num(c.logoAt, 7.5)) };
  }

  /* the manifest: ad.json (what was rendered) with the cues of the script as it is now (copy.json = ad-copy.json, when the
     stage serves it), so an edit of the titles shows without rendering again. A voice line comes along only while it says what
     the copy says: a recording of other words is worse than none */
  const norm = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
  function merge(ad, copy) {
    if (!copy || !copy.steps || typeof copy.steps !== "object") return ad;
    const man = Object.assign({}, ad || {}, { finale: copy.finale || (ad && ad.finale) || null, steps: {} }), old = [], all = new Map();
    const note = (x) => { if (!x || typeof x !== "object") return; if (x.file && x.text) all.set(norm(x.text), x); Object.values(x.is || {}).forEach(note); };
    for (const s of Object.values((ad && ad.steps) || {})) [s.vo, s.cue, ...(s.extra || [])].forEach(note);
    const line = (rec, want, id) => {
      if (want && typeof want === "object") return { by: want.by, is: Object.fromEntries(Object.entries(want.is || {}).map(([k, t]) => [k, line(rec && rec.is && rec.is[k], t, id + "-" + k)])) };
      if (!norm(want)) return null;
      if (rec && rec.file && (rec.text == null || norm(rec.text) === norm(want))) return rec;
      const same = all.get(norm(want)); // said somewhere else (a line that moved)
      if (!same) old.push(id);
      return same || null;
    };
    for (const [id, c] of Object.entries(copy.steps)) {
      const a = (ad && ad.steps && ad.steps[id]) || {}, { vo, cue, extra, ...rest } = c || {}, got = Array.isArray(a.extra) ? a.extra : [];
      man.steps[id] = Object.assign({}, rest, { vo: line(a.vo, vo, id), cue: line(a.cue, cue, id + "-cue"),
        extra: (Array.isArray(extra) ? extra : []).map((x, i) => Object.assign({}, line(got[i], x.vo, id + "-x" + i), { at: x.at, delay: x.delay }, x.if ? { if: x.if } : {})) });
    }
    if (ad && old.length) console.info("The voice doesn't say these lines of scripts/demo/ad-copy.json yet (npm run demo:ad): " + old.join(", "));
    return man;
  }
  const getJson = async (f) => { try { const r = await fetch(BASE + f, { cache: "no-store" }); return r.ok ? await r.json() : null; } catch { return null; } };
  function filesOf(man) {
    const files = new Set(), add = (x) => {
      if (!x || typeof x !== "object") return;
      if (typeof x.file === "string" && x.file) files.add(x.file);
      if (x.is && typeof x.is === "object") for (const b of Object.values(x.is)) add(b); // every branch, up front
    };
    for (const s of Object.values(man.steps || {})) { add(s.vo); add(s.cue); for (const x of s.extra || []) add(x); }
    const m = man.music || {};
    for (const x of Object.values(m.acts || {})) add(x);
    add(m.bed); add(m.outro);
    for (const x of Object.values(man.sfx || {})) add(x);
    return [...files];
  }
  async function loadFiles(man) {
    await Promise.all(filesOf(man).filter((f) => !A.buf[f]).map(async (f) => {
      try { const r = await fetch(BASE + f, { cache: "no-store" }); if (!r.ok) return; A.buf[f] = await A.ctx.decodeAudioData(await r.arrayBuffer()); } catch {}
    }));
  }
  // the manifest first (the picture needs only that), then the audio it names
  const manReady = (async () => {
    const [ad, copy] = await Promise.all([FILM ? getJson("film.json").then((f) => { A.filmScore = !!f; return f || getJson("ad.json"); }) : getJson("ad.json"), getJson(FILM ? "film-copy.json" : "copy.json")]);
    A.man = merge(ad, copy);
    if (FILM && A.man && copy) A.say = Array.isArray(copy.say) ? copy.say : [];
    return A.man;
  })();
  const ready = (async () => {
    const man = await manReady;
    if (!man || !graph()) return false;
    await loadFiles(man);
    return Object.keys(A.buf).length > 0;
  })();

  function unlock() { const ctx = graph(); if (ctx && ctx.state === "suspended" && !A.held) ctx.resume().catch(() => {}); }
  // any click or key on the stage counts as the gesture the browser wants before it plays sound (Play is one)
  D.addEventListener("pointerdown", unlock, true);
  D.addEventListener("keydown", unlock, true);

  function play(buf, when, node, { offset = 0, gain = 1, rate = 1, pan = 0 } = {}) {
    const b = typeof buf === "string" ? A.buf[buf] : buf;
    if (!b || !A.ctx) return null;
    const src = A.ctx.createBufferSource(), g = A.ctx.createGain();
    const t = Math.max(now(), when), off = Math.max(0, Math.min(offset, b.duration - 0.05));
    src.buffer = b; g.gain.value = gain; src.connect(g);
    if (rate !== 1) src.playbackRate.value = rate;
    let end = g;
    if (pan && A.ctx.createStereoPanner) { end = A.ctx.createStereoPanner(); end.pan.value = pan; g.connect(end); }
    end.connect(node);
    src.start(t, off);
    const h = { src, g, start: t, end: t + (b.duration - off) / rate };
    src.onended = () => { try { g.disconnect(); end.disconnect(); } catch {} };
    return h;
  }
  /* fade a sound out from time t (now when t is past) over sec, then stop it */
  function fadeAt(h, t, sec = 0.25) {
    if (!h || !A.ctx) return;
    t = Math.max(now(), t);
    try {
      h.g.gain.cancelScheduledValues(t); h.g.gain.setValueAtTime(h.g.gain.value, t); h.g.gain.linearRampToValueAtTime(0, t + Math.max(0.01, sec));
      h.src.stop(t + sec + 0.05);
    } catch {}
  }
  /* the score makes room for the voice phrase by phrase: down in 80 ms, back up in 250 ms between two sentences */
  function duck(spans) {
    const g = A.musicG.gain, last = spans[spans.length - 1];
    if (!last) return;
    A.duckUntil = Math.max(A.duckUntil, last[1]);
    try {
      g.cancelScheduledValues(spans[0][0] - 0.08);
      for (const [t0, t1] of spans) { g.setTargetAtTime(MUSIC() * DUCK(), Math.max(now(), t0 - 0.08), 0.03); g.setTargetAtTime(MUSIC(), t1 + 0.04, 0.09); }
    } catch {}
  }
  /* nothing at all but the voice, for dur seconds. A hit ends it: the one the act itself has next (to the millisecond), or the
     one that is played (silenceOff) */
  function silence(dur) {
    if (!A.silG) return;
    const g = A.silG.gain, t = now(), a = A.act, p = a ? actPos(a, t) : 0;
    const own = a ? [a.hit, ...blows(a.name)].filter((b) => b > p + 0.1 && b <= p + dur + 0.3 && !(a.loop && b >= a.le - 0.01)).sort((x, y) => x - y)[0] : undefined;
    const end = own !== undefined ? t + (own - p) - 0.012 : t + dur;
    A.silUntil = end;
    try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.035); g.setValueAtTime(0, Math.max(t + 0.04, end - 0.006)); g.linearRampToValueAtTime(1, Math.max(t + 0.045, end)); } catch {}
  }
  function silenceOff(t = now()) {
    if (!(A.silUntil > t)) return;
    A.silUntil = 0;
    try { const g = A.silG.gain; g.cancelScheduledValues(t); g.setValueAtTime(0, t); g.linearRampToValueAtTime(1, t + 0.004); } catch {}
  }
  function hush(t, dur) { // the score falls to near silence, then comes back
    const g = A.hushG && A.hushG.gain;
    if (!g) return;
    try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.setTargetAtTime(0.05, t, 0.25); g.setTargetAtTime(1, t + Math.max(0.5, dur), 0.6); } catch {}
  }
  /* the voice: never over the last line (it waits); returns when it starts (AudioContext time) */
  function say(spec, at) {
    const v = audioOf(spec);
    if (!v || !A.buf[v.file]) return null;
    const t = Math.max(at, A.voEnd + 0.15);
    const h = play(v.file, t, A.voG);
    if (!h) return null;
    A.voEnd = h.end; A.vo = h;
    duck(speech(v.file).map(([a, b]) => [t + a, t + b]));
    log("say", v.file + " +" + (t - now()).toFixed(2));
    return t;
  }

  /* ------------------------------------------------------------ the acts
     A.act = {name, h, t0 (context time its offset `off` plays), off, bpm, loop, ls, le, dur}. A beat grid starts at the
     top of each file; loop points sit on it. */
  function actPos(a, t) {
    let p = a.off + Math.max(0, t - a.t0);
    if (a.loop && p > a.le) p = a.ls + ((p - a.ls) % (a.le - a.ls));
    return p;
  }
  /* the context time of the act's first beat at least `lead` seconds from now (now, when it has no tempo or has ended) */
  function nextBeat(a, lead = 0.06) {
    const t = now() + lead;
    if (!a || !(a.bpm > 0)) return t;
    const b = 60 / a.bpm, p = actPos(a, t);
    let q = Math.ceil(p / b - 1e-4) * b;
    if (a.loop && q > a.le) q = a.le;                // the loop's end: its start comes round on the beat
    if (!a.loop && p >= a.dur - 0.02) return t;      // it has played out
    if (Number.isFinite(a.cut) && p >= a.cut - 1) return t + Math.max(0, a.cut - p); // a one-shot's cut: the next act lands on it
    return t + Math.max(0, q - p);
  }
  function startAct(name, { at = now() + 0.02, offset = 0, fadeIn = 0.04, xfade = 0.5, sync = 0, blow = false } = {}) {
    const def = acts()[name], b = def && A.buf[def.file];
    if (!b || !A.ctx) return false;
    const t = Math.max(now() + 0.01, at);
    if (blow) silenceOff(t - 0.004);
    if (A.act) fadeAt(A.act.h, t, xfade);
    // where it goes round: in the hold before the next thing it waits for (its sync, below), else in its own loop
    const wait = syncOf(name).slice(sync).find((y) => Array.isArray(y.hold) && y.hold[1] > offset + 0.05);
    const ls = num(wait ? wait.hold[0] : def.loopStart, NaN), le0 = num(wait ? wait.hold[1] : def.loopEnd, NaN), le = Math.min(le0, b.duration);
    const loop = Number.isFinite(ls) && Number.isFinite(le0) && le - ls > 0.5 && ls >= 0;
    const src = A.ctx.createBufferSource(), g = A.ctx.createGain();
    src.buffer = b;
    if (loop) { src.loop = true; src.loopStart = ls; src.loopEnd = le; }
    const off = clamp(offset, 0, (loop ? le : b.duration) - 0.05);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + Math.max(0.01, fadeIn));
    src.connect(g); g.connect(A.scoreG);
    src.start(t, off);
    src.onended = () => { try { g.disconnect(); } catch {} };
    // cut: where a one-shot hands over (its cutAt, else half a second before its end: the open act's riser stops dead
    // there); hit: the impact written into the act itself
    const cut = loop ? NaN : num(def.cutAt, b.duration - 0.5);
    A.act = { name, h: { src, g }, t0: t, off, bpm: num(def.bpm, 0), loop, ls, le, dur: b.duration, cut, hit: num(def.hitAt, NaN), sync, blow };
    if (!(A.duckUntil > now())) { try { A.musicG.gain.cancelScheduledValues(now()); A.musicG.gain.setValueAtTime(MUSIC(), now()); } catch {} }
    log("act", name + (off ? " from " + off.toFixed(2) : ""));
    return true;
  }
  /* the act follows the show: its sync list [{on, at, q, hold, delay}] says where it plays on from when something happens
     ("cue", "tap:<label>", "live:<question>" (it can be answered now), "room:<question>" (it closed), "step:<id>"); until then it goes round in `hold`, whose end is a breath of
     silence. delay: the music moves at once, to that long before `at`, so a roll leads into the blow */
  const syncOf = (name) => { const d = name && acts()[name]; return d && Array.isArray(d.sync) ? d.sync : []; };
  function actSync(on) {
    const a = A.act, list = a ? syncOf(a.name) : [], i = list.findIndex((y, k) => k >= a.sync && (y.on === on || (on.startsWith("tap:") && String(y.on).startsWith("tap:") && on.startsWith(y.on))));
    if (i < 0) return;
    if (!A.on) return;
    const y = list[i], lead = Math.max(0, num(y.delay, 0)), hit = y.q !== "beat" || lead > 0;
    startAct(a.name, { at: hit ? now() + 0.012 : nextBeat(a, 0.04), offset: Math.max(0, num(y.at, 0) - lead), fadeIn: 0.006, xfade: hit ? 0.12 : 0.04, sync: i + 1, blow: hit && !lead });
  }
  const sfx = (k, at = now()) => { const x = A.man && A.man.sfx && A.man.sfx[k]; if (x && x.file && A.buf[x.file]) play(x.file, at, A.sfxG); };
  /* the moments where an act strikes by itself (its marks) */
  const blows = (name) => { const m = (acts()[name] || {}).marks || {}; return ["land", "post", "answer", "void", "tie", "verdict"].flatMap((k) => (m[k] == null ? [] : [].concat(m[k]))).map(Number); };
  /* a music cue; key: the phone it happened on (a tap's), for the picture's hit */
  function musicCue(m, key) {
    const what = String((m && m.do) || "");
    if (what === "hit") {
      // the score's own impact when the act has one right here (the open act's at 8.0, an act that starts on its downbeat)
      const a = A.act, p = a ? actPos(a, now()) : NaN;
      const mine = a && a.name !== "bed" && ((Number.isFinite(a.hit) && Math.abs(p - a.hit) < 0.3) || (a.off < 0.05 && p < 0.25) || (a.blow && now() - a.t0 < 0.4) || blows(a.name).some((b) => Math.abs(p - b) < 0.3));
      silenceOff();
      if (!mine && !A.filmScore) sfx("hit", now() + 0.01); // (the film's score has every one of its accents written in)
      pictureHit(key, m);
    }
    else if (what === "lift" || what === "rise") {
      const a = A.act, m1 = a && ((acts()[a.name] || {}).marks || {})[what]; // not when the act has its own right here
      if (!a || m1 == null || Math.abs(actPos(a, now()) - Number(m1)) > 0.3) sfx(what, now() + 0.01);
    }
    else if (what === "tick") sfx("tick", now() + 0.005);
    else if (what === "hush") hush(now(), num(m.dur, 4));
    else if (what === "silence") silence(num(m.dur, 1));
  }
  function stopAudio(fade = 0.5) {
    A.on = false; A.duckUntil = 0; A.voEnd = 0;
    if (A.act) fadeAt(A.act.h, now(), fade); A.act = null;
    if (A.vo) fadeAt(A.vo, now(), 0.15); A.vo = null;
    if (A.ctx) { silenceOff(); const t = now(); try { A.hushG.gain.cancelScheduledValues(t); A.hushG.gain.setTargetAtTime(1, t + fade, 0.2); A.musicG.gain.cancelScheduledValues(t); A.musicG.gain.setValueAtTime(A.musicG.gain.value, t); } catch {} }
    askSound(null);
    if (A.held && A.ctx) { A.held = false; A.ctx.resume().catch(() => {}); }
  }

  /* ------------------------------------------------------------ the room plays along
     The score's chord at a moment: the act's own chords ([{at, notes}] in the manifest), as four notes going up. An act
     without them (someone's own music) gets no notes: anything pitched would clash with it. */
  function chordAt(name, pos) {
    const def = name && acts()[name], list = def && Array.isArray(def.chords) ? def.chords : [];
    let c = null;
    for (const x of list) if (x && Array.isArray(x.notes) && x.notes.length && num(x.at, 0) <= pos + 0.01) c = x.notes;
    return c ? c.slice(0, 4) : null;
  }
  /* one plucked note (the renderer's sfx.note, or this one: a few decaying partials), and the clock's tick */
  function synth(dur, fn) {
    const sr = A.ctx.sampleRate, b = A.ctx.createBuffer(1, Math.round(dur * sr), sr), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = fn(i / sr);
    return b;
  }
  const NOTE_ROOT = 62;
  function noteBuf() {
    const x = A.man && A.man.sfx && A.man.sfx.note;
    if (x && A.buf[x.file]) return { b: A.buf[x.file], root: num(x.root, NOTE_ROOT) };
    if (!A.noteB) {
      const f = 440 * Math.pow(2, (NOTE_ROOT - 69) / 12), tau = 2 * Math.PI;
      A.noteB = synth(1.6, (t) => Math.min(1, t / 0.003) * Math.min(1, (1.6 - t) / 0.1) * 0.5 *
        [1, 0.42, 0.2, 0.1, 0.05].reduce((a, g, k) => a + g * Math.exp(-t * (3.2 + 2.6 * k)) * Math.sin(tau * f * (k + 1) * (1 + 0.0004 * (k + 1) * (k + 1)) * t), 0));
    }
    return { b: A.noteB, root: NOTE_ROOT };
  }
  const NB = { at: [], slots: new Map() };
  function note(i = 0, vel = 0.7) {
    if (!A.ctx || A.ctx.state !== "running" || V.held) return false;
    const t = now() + 0.015, a = A.act, g16 = a && a.bpm > 0 ? 15 / a.bpm : 0;
    if (!a || !chordAt(a.name, actPos(a, t))) return false;
    NB.at = NB.at.filter((x) => x > t - 1);
    if (NB.at.length >= 10) return false;
    let when = t;
    if (g16) { const p = actPos(a, t); when = t + Math.ceil(p / g16 - 1e-3) * g16 - p; }
    // two notes at most on a sixteenth; the rest roll on to the next three, then they are dropped
    const key = () => Math.round(when * 1000), step = g16 || 0.12;
    for (const k of NB.slots.keys()) if (k < (t - 0.5) * 1000) NB.slots.delete(k);
    const taken = () => { let n = 0; for (const [k, c] of NB.slots) if (Math.abs(k - key()) < 30) n += c; return n; };
    for (let k = 0; taken() >= 2; k++) { if (k >= 3) return false; when += step; }
    NB.slots.set(key(), (NB.slots.get(key()) || 0) + 1);
    NB.at.push(t);
    const chord = chordAt(a.name, actPos(a, when + 0.01)), ladder = [...chord.map((m) => m + 12), chord[0] + 24, chord[1 % chord.length] + 24];
    const n = ladder.length, j = ((Math.round(num(i, 0)) % (2 * n - 2)) + (2 * n - 2)) % (2 * n - 2), m = ladder[j < n ? j : 2 * n - 2 - j]; // up the chord and down again
    const { b, root } = noteBuf(), talking = A.voEnd > when && A.vo && A.vo.start < when + 0.2;
    play(b, when, A.noteG, { gain: 0.36 * clamp(num(vel, 0.7), 0, 1) * (talking ? 0.45 : 1), rate: Math.pow(2, (m - root) / 12), pan: (((j * 5) % n) / (n - 1) - 0.5) * 0.9 });
    return true;
  }
  /* "your turn": one soft struck note, the same every time (the renderer's, or this one: 330 Hz and its octave) */
  function turnTone() {
    if (!A.ctx || A.ctx.state !== "running" || !A.on) return;
    if (A.man && A.man.sfx && A.man.sfx.turn && A.buf[A.man.sfx.turn.file]) return sfx("turn", now() + 0.01);
    if (!A.turnB) A.turnB = synth(1.4, (x) => Math.min(1, x / 0.004) * Math.min(1, (1.4 - x) / 0.1) * Math.exp(-x / 0.22) * (0.62 * Math.sin(2 * Math.PI * 330 * x) + 0.3 * Math.sin(2 * Math.PI * 660 * x) + 0.08 * Math.exp(-x * 14) * Math.sin(2 * Math.PI * 1980 * x)));
    play(A.turnB, now() + 0.01, A.sfxG, { gain: 0.34 });
  }
  /* a question is open: the score steps behind a filter, and from the moment it can be answered (live) a clock ticks. ask =
     {id, kind, left (s), total (s), level, live} | null */
  function askSound(ask) {
    if (!A.ctx || !A.lpf) return;
    const f = A.lpf.frequency, t = now();
    if (ask && syncOf(A.act && A.act.name).some((y) => y.on === "room:" + ask.id)) ask = null; // the act has written this question: its own clock ticks
    if (!ask) {
      if (A.askOn) { A.askOn = false; try { f.cancelScheduledValues(t); f.setTargetAtTime(20000, t, 0.06); } catch {} }
      return;
    }
    if (!A.askOn) { A.askOn = true; A.tickAt = 0; }
    const taps = ask.kind === "taps", p = taps ? clamp(num(ask.level, 0), 0, 1) : clamp(1 - ask.left / Math.max(1, ask.total), 0, 1);
    const hz = (taps ? 700 : 1300) * Math.pow(taps ? 22 : 5, taps ? p : p * p); // taps: the room opens the music up
    try { f.cancelScheduledValues(t); f.setTargetAtTime(Math.min(18000, hz), t, 0.14); } catch {}
    if (taps || !ask.live || A.ctx.state !== "running" || !(A.act && A.act.bpm > 0)) return;
    const fast = ask.left <= 3.1, b = (60 / A.act.bpm) * (fast ? 0.5 : 1), pos = actPos(A.act, t + 0.02), at = t + 0.02 + Math.ceil(pos / b - 1e-3) * b - pos; // the next beat (the last 3 s: eighths)
    if (at > A.tickAt + 0.05 && at - t < 0.2) {
      if (!A.tickB) A.tickB = synth(0.09, (x) => Math.min(1, x / 0.0008) * (Math.exp(-x * 90) * Math.sin(2 * Math.PI * 1480 * x) + 0.5 * Math.exp(-x * 160) * Math.sin(2 * Math.PI * 2730 * x)) * 0.6);
      A.tickAt = at;
      play(A.tickB, at, A.sfxG, { gain: 0.16 + 0.2 * p });
    }
  }
  /* the score's loudness and its low end, 0..1, for the world's light: fast up, slow down */
  function hear(dt) {
    let l = 0, b = 0;
    if (A.an && A.ctx.state === "running") {
      A.an.getFloatTimeDomainData(A.anT); A.an.getByteFrequencyData(A.anF);
      let s = 0;
      for (let i = 0; i < A.anT.length; i += 2) s += A.anT[i] * A.anT[i];
      l = clamp(Math.sqrt(s / (A.anT.length / 2)) / 0.24, 0, 1);
      b = clamp(((A.anF[1] + A.anF[2] + A.anF[3]) / 765 - 0.45) / 0.5, 0, 1);
    } else if (V.held) return;
    const up = 1 - Math.exp(-dt / 0.03), down = 1 - Math.exp(-dt / 0.28);
    A.level += (l - A.level) * (l > A.level ? up : down);
    A.bass += (b - A.bass) * (b > A.bass ? up : down);
  }

  /* the spans of a line that have sound in them: [[from, to], ...], pauses of 0.35 s and more between them */
  const speechCache = new Map();
  function speech(file) {
    if (speechCache.has(file)) return speechCache.get(file);
    const b = A.buf[file], out = [];
    if (!b) return out;
    const ch = b.getChannelData(0), win = Math.round(b.sampleRate * 0.02), env = [];
    for (let i = 0; i < ch.length; i += win) { let m = 0; const e = Math.min(ch.length, i + win); for (let j = i; j < e; j += 2) m += ch[j] * ch[j]; env.push(Math.sqrt((2 * m) / (e - i))); }
    const thr = env.reduce((a, v) => Math.max(a, v), 0) * 0.05;
    let cur = null;
    env.forEach((v, i) => { const t = i * 0.02; if (v <= thr) return; if (cur && t - cur[1] < 0.35) cur[1] = t + 0.02; else out.push((cur = [t, t + 0.02])); });
    if (!out.length) out.push([0, b.duration]);
    speechCache.set(file, out);
    return out;
  }

  /* ============================================================ the picture
     Type: the logo's heavy condensed italic for giant words and numbers, a firm upright for sentences. Words rise out of
     their own line (a mask), one after the other. Nothing is smaller than 44 px on the 1920 x 1080 stage: it has to be read from
     the last row, with the lights on. */
  const LOGO = '<svg class="logo" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"/><path class="ln" d="M8.5 8h7M8.5 11.5h7M8.5 15h4.5"/></svg>';
  const css = D.createElement("style");
  css.id = "stage-ad-css";
  css.textContent = `
.ad-l { position: fixed; inset: 0; pointer-events: none; font-family: var(--font); }
.ad-l .m { display: inline-block; overflow: hidden; vertical-align: top; padding: 0.06em 0.09em 0.14em; margin: -0.06em -0.09em -0.14em; }
.ad-l .m > i { display: inline-block; font-style: inherit; transform: translateY(125%); will-change: transform; }
#ad-vig { z-index: 32; background: radial-gradient(ellipse 78% 74% at 50% 48%, rgb(0 0 0 / 0) 56%, rgb(0 0 0 / 0.22) 82%, rgb(0 0 0 / 0.55) 100%); }
#ad-scrim { z-index: 33; opacity: 0; background: linear-gradient(to top, rgb(2 4 6 / 0.9), rgb(2 4 6 / 0.72) 16%, rgb(2 4 6 / 0.3) 33%, rgb(2 4 6 / 0) 48%); }
#ad-tip { z-index: 35; overflow: hidden; }
#ad-bars { z-index: 36; }
#ad-bars::before, #ad-bars::after { content: ""; position: absolute; left: 0; right: 0; height: var(--ad-bar, 60px); background: #000; }
#ad-bars::before { top: 0; } #ad-bars::after { bottom: 0; }
#ad-grain { z-index: 44; inset: -96px; background-repeat: repeat; animation: ad-grain 1s steps(1, end) infinite; }
@keyframes ad-grain { 0% { transform: translate(0, 0); } 10% { transform: translate(-37px, 21px); } 20% { transform: translate(18px, -44px); } 30% { transform: translate(-52px, -9px); }
  40% { transform: translate(41px, 33px); } 50% { transform: translate(-13px, 56px); } 60% { transform: translate(29px, -27px); } 70% { transform: translate(-46px, 38px); }
  80% { transform: translate(55px, 6px); } 90% { transform: translate(-22px, -51px); } }
#ad-vig, #ad-bars, #ad-grain, #ad-tip, #ad-roll, #ad-chap, #ad-line, #ad-photo, #ad-paper { opacity: 0; visibility: hidden; }
body.ad-on :is(#ad-vig, #ad-bars, #ad-grain, #ad-tip, #ad-roll, #ad-chap, #ad-line) { opacity: 1; visibility: visible; }
body.ad-on :is(#ad-photo, #ad-paper).on { opacity: 1; visibility: visible; }
body.ad-macro #room { opacity: 0 !important; } /* a close-up is a cut: what the room's answer still shows goes with it */
body.ad-full :is(#ad-bars, #ad-tip, #ad-chap, #ad-line), body.ad-flat #ad-grain { opacity: 0; visibility: hidden; } /* a picture has the whole frame; paper and the code stand perfectly still */
body.ad-held #ad-grain, body:not(.ad-on) #ad-grain { animation-play-state: paused; }
#ad-black { z-index: 41; background: #000; opacity: 0; visibility: hidden; }
#ad-black.prep::after { content: ""; position: absolute; left: 50%; bottom: calc(var(--u) * 104px); width: calc(var(--u) * 132px); height: 2px; margin-left: calc(var(--u) * -66px);
  background: linear-gradient(90deg, rgb(255 255 255 / 0), rgb(255 255 255 / 0.42), rgb(255 255 255 / 0)) no-repeat; background-size: 40% 100%; animation: ad-prep 2.2s cubic-bezier(0.45, 0, 0.55, 1) infinite; opacity: 0.8; }
@keyframes ad-prep { from { background-position: -60% 0; } to { background-position: 160% 0; } }

/* words on black */
#ad-cards, #ad-logo { display: grid; place-items: center; }
#ad-cards, #ad-logo { z-index: 43; }
#ad-cards > div { grid-area: 1 / 1; max-width: 88vw; text-align: center; text-wrap: balance; color: #f6f7f5; font: 700 calc(var(--u) * 142px)/1.02 var(--font); font-stretch: 84%; letter-spacing: -0.034em; }
#ad-cards > div.long { font-size: calc(var(--u) * 118px); }
/* a fact about this room: it stands on the floor, under the phones */
#ad-line { z-index: 38; inset: auto 0 calc(var(--ad-bar, 0px) + var(--u) * 46px) 0; display: grid; justify-items: center; align-items: end; }
#ad-line > div { grid-area: 1 / 1; max-width: 86vw; text-align: center; color: #f7f8f6; font: 700 calc(var(--u) * 60px)/1.08 var(--font); font-stretch: 88%; letter-spacing: -0.026em; }
/* the chapter: top left (right, when a phone is there), with a line that fills as it runs */
#ad-chap { z-index: 38; }
#ad-chap > div { position: absolute; left: calc(var(--u) * 96px); top: calc(max(var(--ad-bar, 0px), var(--u) * 12px) + var(--u) * 84px); white-space: nowrap; color: #f6f7f5; font: 750 calc(var(--u) * 46px)/1 var(--font); font-stretch: 88%; letter-spacing: -0.022em;
  text-shadow: 0 0 calc(var(--u) * 26px) rgb(2 4 6 / 0.75); }
#ad-chap > div.r { left: auto; right: calc(var(--u) * 96px); text-align: right; }
#ad-chap .br { display: block; position: relative; width: calc(var(--u) * 236px); height: calc(var(--u) * 4px); margin-top: calc(var(--u) * 18px); background: rgb(255 255 255 / 0.2); overflow: hidden; }
#ad-chap .r .br { margin-left: auto; }
#ad-chap .br > i { position: absolute; inset: 0; background: #3ddc6a; transform-origin: 0 50%; transform: scaleX(0); }
/* "Planned next": a list that stays */
#ad-roll { z-index: 37; }
#ad-roll > div { position: absolute; left: calc(var(--u) * 96px); top: 50%; display: grid; gap: calc(var(--u) * 34px); transform: translateY(calc(-50% + var(--u) * 44px)); }
#ad-roll small { color: rgb(246 247 245 / 0.72); font: 650 calc(var(--u) * 44px)/1 var(--font); letter-spacing: -0.015em; }
#ad-roll b { display: block; white-space: nowrap; color: #f6f7f5; font: 800 italic calc(var(--u) * var(--sz, 84) * 1px)/1 var(--font); font-stretch: 78%; letter-spacing: -0.02em; will-change: opacity; text-shadow: 0 0 calc(var(--u) * 40px) rgb(2 4 6 / 0.5); }
/* the whole frame: a photo with its caption, the slip, the paper the film ends on */
#ad-photo { z-index: 31; background: #000; overflow: hidden; }
#ad-photo > canvas { position: absolute; left: 50%; top: 50%; transform-origin: 0 0; will-change: transform; }
#ad-photo > .sh { position: absolute; inset: 0; background: radial-gradient(44% 42% at 10% 100%, rgb(4 3 2 / 0.7), rgb(4 3 2 / 0.5) 45%, rgb(4 3 2 / 0)), linear-gradient(to top, rgb(4 3 2 / 0.8), rgb(4 3 2 / 0.5) 12%, rgb(4 3 2 / 0.14) 25%, rgb(4 3 2 / 0) 34%); }
#ad-photo > .dm { position: absolute; inset: 0; background: #000; opacity: 0; }
#ad-photo > .tx { position: absolute; left: calc(var(--u) * 96px); bottom: calc(var(--u) * 92px); max-width: calc(100vw - var(--u) * 192px); color: #fff; }
#ad-photo .tx :is(b, span) { display: block; font: 550 calc(var(--u) * 48px)/1.25 var(--font); font-stretch: 94%; letter-spacing: -0.012em; }
#ad-photo .tx span { font-size: calc(var(--u) * 44px); color: rgb(255 255 255 / 0.78); }
#ad-paper { z-index: 41; background: #f4f1ea; color: #111; }
#ad-paper > p { position: absolute; left: calc(var(--u) * 96px); right: calc(var(--u) * 96px); top: 50%; margin: 0; transform: translateY(-52%); text-wrap: balance; font: 750 calc(var(--u) * 130px)/1.04 var(--font); font-stretch: 84%; letter-spacing: -0.036em; }
#ad-paper > p > small { display: block; margin: 0 0 calc(var(--u) * 34px) calc(var(--u) * 6px); font: 600 calc(var(--u) * 50px)/1 var(--font); font-stretch: 94%; letter-spacing: -0.012em; color: #5c584f; }
/* the end card: the logo in black on the paper, the room's receipt to the right of it (stage-room.js) */
#ad-logo .lg { display: flex; flex-direction: column; align-items: flex-start; color: #111; will-change: transform; }
body.ad-slip #ad-logo { place-items: center start; padding-left: calc(var(--u) * 128px); }
#ad-logo .mk { display: flex; align-items: center; gap: calc(var(--u) * 30px); }
#ad-logo .mk .logo { width: calc(var(--u) * 158px); height: calc(var(--u) * 158px); fill: #1d8a3f; }
#ad-logo .mk .logo .ln { fill: none; stroke: #f4f1ea; }
#ad-logo .mk b { font: 800 italic calc(var(--u) * 214px)/1 var(--font); font-stretch: 78%; letter-spacing: -0.024em; }
#ad-logo .tg { margin: calc(var(--u) * 30px) 0 0 calc(var(--u) * 14px); font: 700 calc(var(--u) * 72px)/1.1 var(--font); font-stretch: 88%; letter-spacing: -0.028em; }

/* the finger */
.ad-tip { position: absolute; left: 0; top: 0; width: calc(var(--u) * 74px); height: calc(var(--u) * 74px); margin: calc(var(--u) * -37px); opacity: 0; will-change: transform, opacity; }
.ad-tip i { position: absolute; inset: 0; border-radius: 50%; }
.ad-tip .d { background: rgb(28 34 42 / 0.36); border: calc(var(--u) * 4px) solid #fff; box-shadow: 0 0 0 calc(var(--u) * 2px) rgb(8 12 18 / 0.42), 0 calc(var(--u) * 10px) calc(var(--u) * 34px) rgb(0 0 0 / 0.42); }
.ad-tip .r { border: calc(var(--u) * 4px) solid #3ddc6a; opacity: 0; }

/* the stage while the ad plays: no presenter chrome, no names over the phones, the title's mark full size */
body.ad-on { background: radial-gradient(120% 92% at 50% 46%, #0b0f14 0%, #06080b 58%, #020304 100%); }
body.ad-on #top, body.ad-on #caption, body.ad-on #fx-subs, body.ad-on #fx-prep, body.ad-on #bar { opacity: 0 !important; visibility: hidden !important; transition: none !important; }
body.ad-on:not(.ad-stuck) #fx-prog { opacity: 0 !important; visibility: hidden !important; }
body.ad-on #fx-restart { opacity: 0; pointer-events: none; transition: opacity 500ms var(--ease); }
body.ad-on.ad-mouse #fx-restart { opacity: 0.3; pointer-events: auto; }
body.ad-on.ad-mouse #fx-restart:hover, body.ad-on #fx-restart:focus-visible { opacity: 0.9; }
body.ad-on #phones .label { opacity: 0 !important; }
body.ad-cam:not(.ad-3d) #phones .device { transition: transform 750ms var(--ease), filter 650ms var(--ease); }
body.ad-cam:not(.ad-3d) #phones .phone.ad-soft .device { filter: brightness(0.5) saturate(0.8); }
body.ad-wall #phones { opacity: 0; }
body.ad-on #flow { opacity: 0 !important; }
body.ad-on #card-title :is(.t-lines, .foot, .t-pitch) { display: none; }
body.ad-on #card-title .st { animation: none; }
body.ad-on #card-title .t-mark { gap: calc(var(--u) * 48px); }
body.ad-on #phones .device:has(.cover.hold) .sb { background: #0b0e13 !important; color: #f4f6f9 !important; } /* a locked phone is dark to its top edge, whatever the app's theme */
body.ad-on #card-title .t-mark .logo { width: calc(var(--u) * 232px); height: calc(var(--u) * 232px); }
body.ad-on #card-title .t-mark b { font-size: calc(var(--u) * 326px); letter-spacing: -0.028em; }
body.ad-on #card-cards { opacity: 0 !important; }
body.ad-stuck :is(#ad-black, #ad-cards, #ad-logo, #ad-roll, #ad-photo, #ad-paper) { visibility: hidden !important; }
body.ad-stuck #card-cards { opacity: 1 !important; }
body.ad-stuck #fx-prog { z-index: 46; } /* a stuck step: the presenter sees what to do, above the bars */
body.ad-stuck #fx-restart { opacity: 0.9; pointer-events: auto; }
@media (prefers-reduced-motion: reduce) { #ad-grain { animation: none; } }

/* the film */
body.ad-film #phones .phone { transition: none !important; } /* a cut is one frame long */
#ad-feat { z-index: 38; }
#ad-feat > div { position: absolute; left: 0; top: 0; color: #fbfcfa; will-change: transform; }
#ad-feat h2 { margin: 0; font: 800 italic calc(var(--u) * 148px)/0.96 var(--font); font-stretch: 78%; letter-spacing: -0.026em; text-wrap: balance; text-shadow: 0 calc(var(--u) * 3px) calc(var(--u) * 44px) rgb(2 4 6 / 0.5); }
#ad-feat p { margin: calc(var(--u) * 34px) 0 0 calc(var(--u) * 4px); font: 560 calc(var(--u) * 54px)/1.18 var(--font); font-stretch: 92%; letter-spacing: -0.018em; text-wrap: balance; color: rgb(251 252 250 / 0.92); text-shadow: 0 0 calc(var(--u) * 26px) rgb(2 4 6 / 0.7); }
#ad-feat .m { padding: 0.1em 0.12em 0.2em; margin: -0.1em -0.12em -0.2em; }
#ad-feat .ty { display: grid; gap: 0; }
#ad-feat .ty > div { display: flex; align-items: center; justify-content: space-between; gap: calc(var(--u) * 48px); padding: calc(var(--u) * 20px) 0 calc(var(--u) * 22px); border-bottom: calc(var(--u) * 2px) solid rgb(255 255 255 / 0.2); transition: none; }
#ad-feat .ty span { font: 620 calc(var(--u) * 52px)/1.06 var(--font); font-stretch: 88%; letter-spacing: -0.02em; }
#ad-feat .ty b { font: 800 italic calc(var(--u) * 112px)/0.9 var(--font); font-stretch: 78%; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
#ad-feat > .line { text-align: center; text-wrap: balance; font: 700 calc(var(--u) * 66px)/1.1 var(--font); font-stretch: 88%; letter-spacing: -0.026em; text-shadow: 0 0 calc(var(--u) * 30px) rgb(2 4 6 / 0.8); }
body.ad-film #ad-black.prep::after { display: none; }
body.ad-film #ad-photo .tx { bottom: calc(var(--u) * 84px); }
body.ad-film #ad-photo .tx b { font: 800 italic calc(var(--u) * 148px)/0.98 var(--font); font-stretch: 78%; letter-spacing: -0.026em; text-shadow: 0 0 calc(var(--u) * 40px) rgb(4 3 2 / 0.5); }
body.ad-film #ad-photo .tx span { margin-top: calc(var(--u) * 18px); font-size: calc(var(--u) * 60px); color: rgb(255 255 255 / 0.94); }
body.ad-film #ad-photo > .sh { background: linear-gradient(to top, rgb(4 3 2 / 0.82), rgb(4 3 2 / 0.55) 22%, rgb(4 3 2 / 0.16) 42%, rgb(4 3 2 / 0) 54%); }
body.ad-film #ad-photo > .sh + .dm { z-index: 0; }
body.ad-film.ad-on #card-title .t-pitch { display: block; margin-top: calc(var(--u) * 46px); color: #f6f7f5; font: 560 calc(var(--u) * 62px)/1.15 var(--font); font-stretch: 92%; letter-spacing: -0.02em; opacity: 0; animation: none; }
body.ad-film.ad-on.ad-mark #card-title .t-pitch { opacity: 1; transition: opacity 700ms ease 500ms; }
body.ad-film.ad-on:not(.ad-mark) #card-title { opacity: 0 !important; } /* the room is there before its name is */
body.ad-film.ad-on.ad-mark #card-title { transition: none; transform: none; opacity: 1; }
body.ad-film #ad-paper > p { font-size: calc(var(--u) * 190px); }
body.ad-film #ad-paper > p > small { font-size: calc(var(--u) * 60px); }
body.ad-film #ad-roll small { font-size: calc(var(--u) * 60px); color: rgb(246 247 245 / 0.86); margin-bottom: calc(var(--u) * 8px); }
body.ad-film :is(#toast, #fx-feed, #top, #caption) { display: none !important; }
#ad-say { z-index: 60; inset: auto 0 0 0; padding: calc(var(--u) * 20px) calc(var(--u) * 80px) calc(var(--u) * 22px); background: rgb(0 0 0 / 0.84); text-align: center; text-wrap: balance; color: #fff; font: 600 calc(var(--u) * 46px)/1.2 var(--font); letter-spacing: -0.01em; }
#ad-say small { display: block; margin-top: calc(var(--u) * 10px); font: 500 calc(var(--u) * 30px)/1.2 var(--font); color: rgb(255 255 255 / 0.62); }
#ad-say:empty { display: none; }
`;
  D.head.appendChild(css);

  const E = {}; // the layers, made once
  function build() {
    if (E.black) return;
    const mk = (id) => { const e = D.createElement("div"); e.id = id; e.className = "ad-l"; e.setAttribute("aria-hidden", "true"); D.body.appendChild(e); return e; };
    for (const k of ["photo", "vig", "scrim", "tip", "bars", "roll", "chap", "line", ...(FILM ? ["feat"] : []), "black", "paper", "cards", "logo", "grain", ...(LINES ? ["say"] : [])]) E[k] = mk("ad-" + k);
    // film grain: a small tile of sparse light and dark specks, moved ten times a second by the compositor
    try {
      const n = 192, c = D.createElement("canvas"); c.width = c.height = n;
      const g = c.getContext("2d"), img = g.createImageData(n, n), d = img.data;
      for (let i = 0; i < n * n; i++) {
        const r = Math.random(), v = r < 0.5 ? 255 : 0, a = Math.random() < 0.55 ? Math.round(Math.random() * Math.random() * 34) : 0;
        d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = a;
      }
      g.putImageData(img, 0, 0);
      const k = n / Math.min(2, Math.max(1, W.devicePixelRatio || 1));
      E.grain.style.backgroundImage = "url(" + c.toDataURL("image/png") + ")";
      E.grain.style.backgroundSize = k + "px " + k + "px";
    } catch {}
  }
  const U = () => Math.max(0.45, Math.min(innerWidth / 1920, innerHeight / 1080));

  /* ------------------------------------------------------------ the clock: seconds of show, stopped while paused */
  const CL = { base: 0, at: 0, run: false };
  const pnow = () => performance.now() / 1000;
  const clock = () => CL.base + (CL.run ? pnow() - CL.at : 0);
  function clockRun() { if (!CL.run) { CL.at = pnow(); CL.run = true; } }
  function clockHold() { if (CL.run) { CL.base = clock(); CL.run = false; } }
  let Q = []; // [{t, fn, mark, must}] in show time; mark {act, pos}: when that act's music reaches pos (it can lag the
  // picture when the machine is busy), at the latest 2 s after t; must: runs even when the next step comes first
  const at = (t, fn, mark, must) => { Q.push({ t, fn, n: Q.length, mark, must }); };
  function isDue(e, t) {
    const m = e.mark, a = A.act;
    if (!m || !a || a.name !== m.act || !A.ctx || A.ctx.state !== "running") return t >= e.t;
    return actPos(a, now()) >= m.pos - 0.02 || t >= e.t + 2;
  }
  const runAll = (list) => { for (const e of list.sort((a, b) => a.t - b.t || a.n - b.n)) { try { e.fn(); } catch (err) { warn("cue", err); } } };
  function runQueue() {
    const t = clock();
    if (!Q.some((e) => isDue(e, t))) return;
    const due = Q.filter((e) => isDue(e, t));
    Q = Q.filter((e) => !due.includes(e));
    runAll(due);
  }
  /* the last 400 things the film did: [{t, step, at (seconds into the step), what, detail}] (StageAd.test.log) */
  const LOG = [];
  function log(what, detail) { const t = clock(); LOG.push({ t: +t.toFixed(2), step: V.step ? V.step.id : null, at: V.step ? +(t - V.step.T).toFixed(2) : null, what, detail: detail == null ? "" : String(detail) }); if (LOG.length > 400) LOG.shift(); }

  const V = { on: false, release: null, held: false, stuck: false, holds: [], items: [], step: null, scene: null, opening: null, lastT: 0, dark: null, full: false,
    world: false, worldT: 0, shot: "", big: null, focusKey: null, focusUntil: 0, energy: 0, taps: 0, roll: null, ask: null, askK: 0, heard: "", actT0: 0, chap: null };
  const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
  const expo = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : (1 - Math.pow(2, -10 * x)) / 0.9990234375);
  const sine = (x) => (1 - Math.cos(Math.PI * clamp(x, 0, 1))) / 2;
  const cubic = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  /* set a style only when it changed */
  function put(e, k, v) { const c = e._ad || (e._ad = {}); if (c[k] !== v) { c[k] = v; e.style[k] = v; } }

  /* the letterbox, in stage px: wide open in the world; about 2.4:1 under the opening cards (it opens on the hit), 2:1 for
     the tension act; a constant 60 without the world (the 2D camera keeps the phones between the bars). --ad-bar = its height
     now, for anyone who lays something out at the frame's edge */
  const BAR = { v: 60, from: 60, to: 60, t0: 0, dur: 0, css: "" };
  function bars(to, dur = 1.2) { if (FILM) { BAR.v = BAR.from = BAR.to = 0; return; } if (!V.world) to = 60; if (to === BAR.to) return; BAR.from = BAR.v; BAR.to = to; BAR.t0 = clock(); BAR.dur = dur; }
  function barTick(t) {
    BAR.v = BAR.dur > 0.001 ? BAR.from + (BAR.to - BAR.from) * cubic((t - BAR.t0) / BAR.dur) : BAR.to;
    const c = barH() + "px";
    if (c !== BAR.css) { BAR.css = c; D.documentElement.style.setProperty("--ad-bar", c); }
  }
  const barH = () => Math.round(BAR.v * U());

  /* black: holds {t0, t1, fin, fout, from}; the black is the most any of them asks for */
  function holdAt(h, t) {
    if (t < h.t0) return 0;
    if (t < h.t0 + h.fin) return h.from + (1 - h.from) * easeOut((t - h.t0) / h.fin);
    if (t <= h.t1) return 1;
    if (t < h.t1 + h.fout) return 1 - sine((t - h.t1) / h.fout);
    return 0;
  }
  const blackAt = (t) => V.holds.reduce((a, h) => Math.max(a, holdAt(h, t)), 0);
  function addHold(h) {
    const t = clock();
    h = Object.assign({ fin: 0.3, fout: 0.35, t1: Infinity }, h);
    h.from = h.t0 <= t + 0.001 ? blackAt(t) : 0;
    V.holds.push(h);
    return h;
  }
  /* a hit cuts the black that is about to lift (a card held to it), and the words on it */
  function cutBlack(t) {
    for (const h of V.holds) if (h.t1 !== Infinity && h.t1 >= t - 0.15 && h.t1 <= t + 0.7) { h.t1 = t; h.fout = 0.04; }
    for (const it of V.items) if (it.kind === "card" && it.t1 >= t - 0.4) { it.t1 = Math.min(it.t1, t - 0.05); it.fout = 0.05; }
  }

  /* titles: items {kind, el, t0, t1, fin, fout, ws: [{i, d}], paint?}: each word rises out of its line d seconds after t0;
     out = a fade. paint(item, t) draws what is special about a kind */
  function addItem(x) { const it = Object.assign({ fin: 0.62, fout: 0.36, t1: Infinity, ws: [], o: -1 }, x); V.items.push(it); return it; } // (the caller may go on setting it up)
  const masked = (text) => String(text).split(/\s+/).filter(Boolean).map((w) => '<span class="m"><i>' + esc(w) + "</i></span>").join(" ");
  const wordsOf = (e, lead = 0, step = 0.055) => [...e.querySelectorAll(".m > i")].map((i, n) => ({ i, d: lead + n * step }));
  function rise(ws, t, fin) { for (const w of ws) { const k = expo((t - w.d) / (w.fin || fin)); put(w.i, "transform", k >= 1 ? "none" : "translateY(" + ((1 - k) * 125).toFixed(1) + "%)"); } }
  function paintItem(it, t) {
    const o = t < it.t0 ? 0 : t <= it.t1 ? 1 : 1 - sine((t - it.t1) / Math.max(0.01, it.fout)), dim = it.kind === "chapter" ? it.vis : it.step ? 1 - V.askK : 1;
    it.o = o * dim;
    put(it.el, "opacity", it.o.toFixed(3));
    if (it.ws.length) rise(it.ws, t - it.t0, it.fin);
    if (it.paint) it.paint(it, t);
    return it.o;
  }
  function el(parent, cls, html) { const e = D.createElement("div"); if (cls) e.className = cls; e.innerHTML = html; parent.appendChild(e); return e; }
  const endItems = (kind, t, fout) => { for (const it of V.items) if (it.kind === kind && it.t1 > t) { it.t1 = t; if (fout) it.fout = fout; } };

  /* a title, starting at show time T. o.until: a card's black is held to then (the next card, or a hit: o.cut = the black
     is cut there) */
  function title(x, T, o = {}) {
    if (!x || !V.on) return;
    const kind = String(x.kind || "card"), hold = x.hold === "end" ? Infinity : num(x.hold, 4), t1 = T + hold, text = words(x);
    if (text == null && kind !== "logo" && kind !== "mark" && kind !== "tally") { log("title", kind + " (nothing to say)"); return; }
    log("title", kind + " " + JSON.stringify(text) + (x.from ? " from " + x.from : ""));
    if (kind === "big" && V.world) { V.big = { t0: T, t1: T + (Number.isFinite(hold) ? hold : 6) }; }
    if (kind === "card") {
      const up = blackAt(T) > 0.9, e = el(E.cards, text.length > 34 ? "long" : "", masked(text)); // words on black, up to the next card or a hit
      if (x.size) e.style.fontSize = "calc(var(--u) * " + num(x.size, 118) + "px)";
      addHold({ t0: T, t1: Math.max(t1, o.until != null ? o.until : t1), fin: up ? 0.01 : 0.12, fout: o.cut ? 0.04 : 0.3 });
      addItem({ kind, el: e, t0: T, t1: t1 - 0.05, fout: 0.16, ws: wordsOf(e, up ? 0.02 : 0.1) });
    } else if (kind === "room") {
      endItems("room", T, 0.2);
      const e = el(E.line, "", masked(text));
      addItem({ kind, step: true, el: e, t0: T, t1, ws: wordsOf(e) });
    } else if (FILM && (kind === "feature" || kind === "name" || kind === "tally" || kind === "line" || kind === "mark")) {
      filmTitle(kind, x, T, t1, text);
    } else if (kind === "chapter") {
      endItems("chapter", T, 0.2);
      const e = el(E.chap, "", masked(text) + '<span class="br"><i></i></span>'), bar = e.lastChild, fill = bar.firstChild;
      const it = { kind, el: e, t0: T + 0.1, t1, fin: 0.8, fout: 0.5, ws: wordsOf(e), side: "l", vis: 0, freeT: 0,
        paint: (c, t) => { put(bar, "transform", "scaleX(" + expo((t - c.t0 - 0.15) / 0.9).toFixed(4) + ")"); put(bar, "transformOrigin", c.side === "r" ? "100% 50%" : "0 50%"); put(fill, "transform", "scaleX(" + clamp((t - c.t0) / Math.max(1, hold), 0, 1).toFixed(4) + ")"); } };
      addItem(it); V.chap = V.items[V.items.length - 1];
    } else if (kind === "big") {
      world("big", { text, from: x.from == null ? undefined : String(x.from), hold: Number.isFinite(hold) ? hold : 6, dur: num(x.dur, 0.9) });
    } else if (kind === "logo") { // the last hit: from black to paper, the logo already standing on it
      paperOn(); D.body.classList.toggle("ad-slip", !!R());
      const lg = el(E.logo, "lg", '<div class="mk">' + LOGO + "<b>Receipts</b></div>" + (text ? '<div class="tg">' + esc(text) + "</div>" : ""));
      lg.style.transformOrigin = R() ? "0 50%" : "50% 50%";
      addItem({ kind, el: lg, t0: T, t1: Infinity, paint: (c, t) => put(lg, "transform", "scale(" + (1 + 0.05 * Math.exp(-(t - T) / 0.14)).toFixed(5) + ")") });
    }
  }

  /* ------------------------------------------------------------ the film's titles
     A heading stands in the widest part of the frame its phone leaves free, from 84 px beside the phone to 100 px from the edge, as large as it can be in
     two lines (three at most). Where that is gets settled in its first frames, before any word has risen, and then it stays. */
  const FT = { GAP: 84, EDGE: 100, MAX: 168, MIN: 92 };
  function freeSide(want) {
    const u = U(), b = Object.values(frameBoxes()).map((q) => q.r), w = innerWidth;
    if (!b.length) return { x: 150 * u, w: w - 300 * u, cy: innerHeight / 2 };
    const l = Math.min(...b.map((r) => r.x)), r = Math.max(...b.map((q) => q.x + q.w)), side = want === "l" || want === "r" ? want : l > w - r ? "l" : "r";
    return side === "l" ? { x: FT.EDGE * u, w: Math.max(300 * u, l - (FT.GAP + FT.EDGE) * u), cy: innerHeight / 2 } : { x: r + FT.GAP * u, w: Math.max(300 * u, w - r - (FT.GAP + FT.EDGE) * u), cy: innerHeight / 2 };
  }
  function fitFeature(it, x) {
    const u = U(), f = freeSide(x.side), h = it.el.querySelector("h2");
    if (x.w) { f.w = x.w * u; f.x = x.side === "r" ? innerWidth - FT.EDGE * u - f.w : FT.EDGE * u; } // it stays up over several shots: the narrowest of them
    it.el.style.width = f.w.toFixed(0) + "px";
    if (h) for (let z = num(x.size, FT.MAX); z >= FT.MIN; z -= 6) {
      h.style.fontSize = (z * u).toFixed(1) + "px";
      const wide = [...h.querySelectorAll(".m")].some((m) => m.offsetWidth > f.w + z * u * 0.3);
      if (!wide && h.offsetHeight <= z * u * 0.96 * 2.2) break;
    }
    it.el.style.left = f.x.toFixed(0) + "px";
    it.el.style.top = Math.max(60 * u, f.cy - it.el.offsetHeight / 2 + num(x.dy, 0) * u).toFixed(0) + "px";
  }
  function filmTitle(kind, x, T, t1, text) {
    if (kind === "mark") { D.body.classList.add("ad-mark"); return; }
    if (kind === "line") { // under a giant number, in the part of the frame the phones leave free
      endItems("line", T, 0.2);
      const e = el(E.feat, "line", masked(text)), it = addItem({ kind, el: e, t0: T, t1, ws: wordsOf(e, 0, 0.045), fout: 0.3 });
      it.paint = (c, t) => { if (t - c.t0 > 0.12) return; const f = freeSide(x.side); e.style.left = f.x.toFixed(0) + "px"; e.style.width = f.w.toFixed(0) + "px"; e.style.top = "auto"; e.style.bottom = (74 * U()).toFixed(0) + "px"; };
      it.paint(it, T);
      return;
    }
    for (const k of ["feature", "name", "tally"]) endItems(k, T, 0.01); // one heading at a time
    if (kind === "tally") {
      const e = el(E.feat, "", '<div class="ty">' + (x.rows || []).map((r) => "<div><span>" + masked(r) + "</span><b>" + masked(String(x.n)) + "</b></div>").join("") + "</div>");
      const it = addItem({ kind, el: e, t0: T, t1, fout: 0.2, ws: [] }), rows = [...e.querySelectorAll(".ty > div")];
      it.ws = rows.flatMap((r, i) => [...r.querySelectorAll(".m > i")].map((w, n) => ({ i: w, d: num(x.every, 0.14) * i + 0.02 * n })));
      it.paint = (c, t) => {
        if (t - c.t0 < 0.12) fitFeature(it, x);
        rows.forEach((r, i) => { const on = it.win === i, k = it.win == null ? 0 : easeOut((t - it.winAt) / 0.35); put(r, "opacity", (on ? 1 : 1 - 0.62 * k).toFixed(3)); });
      };
      V.tally = it; it.rows = rows;
      return;
    }
    const e = el(E.feat, kind, "<h2>" + masked(text) + "</h2>" + (x.sub ? "<p>" + masked(String(x.sub).replace(/(\p{L})'(?=\p{L})/gu, "$1’")) + "</p>" : ""));
    const h = [...e.querySelectorAll("h2 .m > i")].map((i, n) => ({ i, d: 0.02 + n * 0.06, fin: 0.72 })), p = [...e.querySelectorAll("p .m > i")].map((i, n) => ({ i, d: 0.34 + n * 0.022, fin: 0.6 }));
    const it = addItem({ kind, el: e, t0: T, t1: t1 - 0.22, fout: 0.22, ws: kind === "name" ? h.map((w) => Object.assign(w, { d: w.d * 0.4, fin: 0.34 })) : h.concat(p) });
    // it drifts towards the phone, so slowly that it only looks alive
    it.paint = (c, t) => { if (t - c.t0 < 0.12) fitFeature(it, x); put(e, "transform", "translate3d(" + (-9 * U() * Math.min(1, (t - c.t0) / 7)).toFixed(2) + "px,0,0)"); };
    fitFeature(it, x);
  }
  function tallyWin(i) {
    const it = V.tally;
    if (!it || !V.items.includes(it) || !it.rows[i]) return;
    it.win = i; it.winAt = clock();
    const b = it.rows[i].querySelector("b");
    b.textContent = String(num(b.textContent, 6) + 1); b.style.color = "#3ddc6a";
  }

  const wordOff = (t) => { if (V.big && V.big.t1 > t) { V.big.t1 = t; world("bigOff"); } };

  /* "Planned next": the names arrive one after the other, as a list that stands still until the cut. roll {from, every, size} */
  function buildRoll(e, T, end) {
    E.roll.textContent = ""; V.roll = null;
    const r = e.roll || {}, coming = (e.phone || []).find((p) => p && p.do === "coming" && Array.isArray(p.items)), names = Array.isArray(r.items) ? r.items.map(String) : coming ? coming.items.map(String) : [];
    if (!names.length) return;
    const box = el(E.roll, "", names.map((n) => "<b>" + masked(n) + "</b>").join(""));
    if (r.title) { const h = D.createElement("small"); h.textContent = r.title; box.prepend(h); }
    box.style.setProperty("--sz", String(num(r.size, 84)));
    V.roll = { end, rows: [...box.querySelectorAll("b")].map((b, i) => ({ el: b, ws: wordsOf(b, 0, 0.05), t: T + num(r.from, 0.8) + i * num(r.every, 1) })) };
    V.roll.rows.forEach((w, i) => at(w.t, () => { log("roll", names[i]); CAM.kick = { t0: clock(), k: 0.012 }; world("pulse", 0.22); }));
  }
  function paintRoll(t) {
    const r = V.roll;
    if (!r) return;
    if (t >= r.end) { E.roll.textContent = ""; V.roll = null; return; }
    const n = r.rows.length, all = easeOut((t - r.rows[n - 1].t - 0.55) / 0.35); // the newest one is lit; at the end all of them are
    r.rows.forEach((w, i) => {
      rise(w.ws, t - w.t, 0.5);
      const next = r.rows[i + 1], old = next ? easeOut((t - next.t) / 0.4) : 0;
      put(w.el, "opacity", (t < w.t ? 0 : 1 - 0.5 * old * (1 - all)).toFixed(3));
    });
  }

  /* ------------------------------------------------------------ the whole frame (the copy's "frame" cues)
     photo: {src, crop: [x, y] (what stands in the middle, as parts of the photo), lift (gamma, for a dark photo), text, sub, dim:
     <question> (darker, and without its words, while that is open), push: {at, delay, on: [x, y], zoom, dur}, hold | until: "aim:..."}
     slip: {label, text, hold}: black on paper, the label small above it. */
  const F = { pics: new Map(), photo: null, slip: null };
  /* a photo as a canvas, its shadows lifted once (asked for when the film starts, so a cut to it never waits) */
  function picture(src, lift) {
    const key = src + "|" + num(lift, 1);
    if (!F.pics.has(key)) F.pics.set(key, (async () => {
      const r = await fetch(src, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const b = await createImageBitmap(await r.blob()), k = Math.min(1, 2880 / b.width), c = D.createElement("canvas");
      c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
      const g = c.getContext("2d"), y = num(lift, 1);
      g.imageSmoothingQuality = "high";
      g.drawImage(b, 0, 0, c.width, c.height);
      b.close();
      if (y !== 1) {
        const lut = new Uint8ClampedArray(256), img = g.getImageData(0, 0, c.width, c.height), d = img.data;
        for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.pow(i / 255, 1 / y));
        for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
        g.putImageData(img, 0, 0);
      }
      return c;
    })().catch((err) => { F.pics.delete(key); warn("photo " + src, err); return null; }));
    return F.pics.get(key);
  }
  function loadPictures() { for (const st of Object.values((A.man && A.man.steps) || {})) for (const x of st.frame || []) if (x && x.do === "photo" && x.src) picture(x.src, x.lift); }
  const spot = (v, d) => (Array.isArray(v) && v.length === 2 ? v.map(Number) : d);
  function frameCue(x, T) {
    const st = V.step;
    log("frame", x.do + " " + (x.src || ""));
    if (x.do === "photo") picture(x.src, x.lift).then((c) => { if (c && V.on && V.step === st) photoOn(c, x, T); });
    else if (x.do === "slip") slipOn(x, T);
  }
  function photoOn(c, x, T) {
    photoOff();
    const p = F.photo = { x, c, t0: T, t1: x.hold != null ? T + num(x.hold, 4) : Infinity, push: null, dim: 0, say: 1, age: 0, asked: false };
    E.photo.textContent = "";
    E.photo.appendChild(c);
    if (x.text) p.sh = el(E.photo, "sh", "");
    p.dm = el(E.photo, "dm", "");
    if (x.text) p.tx = el(E.photo, "tx", "<b>" + esc(words(x) || "") + "</b>" + (x.sub ? "<span>" + esc(x.sub) + "</span>" : ""));
    E.photo.classList.add("on");
    if (x.push && typeof x.push.at === "number") at(V.step.T + x.push.at, () => { if (F.photo === p) { p.asked = true; p.push = { t0: clock(), dur: num(x.push.dur, 2.5), zoom: num(x.push.zoom, 1.5), on: x.push.on }; } });
    full();
  }
  function photoOff() { if (!F.photo) return; F.photo = null; E.photo.classList.remove("on"); E.photo.textContent = ""; full(); }
  function paintPhoto(t, dt) {
    const p = F.photo;
    if (!p) return;
    if (t >= p.t1) return photoOff();
    const open = !!(V.ask && p.x.dim === V.ask.id);
    if (open) p.asked = true;
    p.age += dt * (1 - V.askK); // it creeps in, and stands still while the room decides
    const c = p.c, base = Math.max(innerWidth / c.width, innerHeight / c.height), a = spot(p.x.crop, [0.5, 0.5]), q = p.push, b = q ? spot(q.on, a) : a;
    const k = q ? cubic((t - q.t0) / q.dur) : 0, z = base * (FILM ? 1 + num(p.x.creep, 0.03) * p.age : 1 + 0.05 * (1 - Math.exp(-p.age / 6))) * (q ? 1 + (q.zoom - 1) * k : 1);
    const put1 = (i, len, win) => clamp(-(a[i] + (b[i] - a[i]) * k) * z * len, win / 2 - z * len, -win / 2).toFixed(2) + "px"; // (never past the photo's edge)
    put(c, "transform", "translate(" + put1(0, c.width, innerWidth) + "," + put1(1, c.height, innerHeight) + ") scale(" + z.toFixed(5) + ")");
    p.dim += ((open || (p.asked && !q) ? 1 : 0) - p.dim) * (1 - Math.exp(-dt / 0.14)); // dark until the camera moves in
    put(p.dm, "opacity", (0.45 * p.dim).toFixed(3));
    if (p.asked && p.tx && p.say > 0) { p.say = Math.max(0, p.say - dt / 0.2); put(p.tx, "opacity", p.say.toFixed(3)); put(p.sh, "opacity", p.say.toFixed(3)); } // the question has the frame
  }
  function slipOn(x, T) {
    const text = words(x);
    if (!text) return;
    F.slip = { t1: T + num(x.hold, 2.5) };
    sfx("paper");
    paperOn("<p>" + (x.label ? "<small>" + esc(x.label) + "</small>" : "") + esc(text) + "</p>");
  }
  function paperOn(html) { E.paper.innerHTML = html || ""; E.paper.classList.add("on"); full(); }
  function paperOff() { F.slip = null; if (E.paper) { E.paper.textContent = ""; E.paper.classList.remove("on"); } full(); }
  function paintFrame(t, dt) {
    paintPhoto(t, dt);
    if (F.slip && t >= F.slip.t1) paperOff();
  }
  /* who has the frame: the letterbox and the finger step back; on paper and under the code the grain stops too */
  function full() {
    const flat = !!(E.paper && E.paper.classList.contains("on")) || V.roomShow === "code", any = flat || !!F.photo;
    V.full = any;
    D.body.classList.toggle("ad-full", any);
    D.body.classList.toggle("ad-flat", flat);
    D.body.classList.toggle("ad-paper", !!(E.paper && E.paper.classList.contains("on")));
  }
  function frameClear() { photoOff(); paperOff(); D.body.classList.remove("ad-slip"); full(); }

  /* ------------------------------------------------------------ the 3D world (window.StageWorld) */
  const SW = () => (W.StageWorld && typeof W.StageWorld === "object" ? W.StageWorld : null);
  const worldWarned = new Set();
  function world(m, ...a) {
    const w = V.world ? SW() : null;
    if (!w || typeof w[m] !== "function") return undefined;
    try { return w[m](...a); } catch (err) { if (!worldWarned.has(m)) { worldWarned.add(m); warn("StageWorld." + m, err); } return undefined; }
  }
  /* on, under the black. start() may say false (no WebGL here), at once or later: then the 2D camera does it all */
  function worldUp() {
    const w = SW();
    if (V.world || V.noWorld || !V.on || !w || typeof w.start !== "function") return;
    const no = (err) => { if (err) warn("StageWorld.start", err); V.noWorld = true; if (V.world) { V.world = false; D.body.classList.remove("ad-3d", "ad-wall"); bars(60, 0); } };
    V.world = true;
    D.body.classList.add("ad-3d");
    BAR.v = BAR.from = BAR.to = 130; BAR.dur = 0;
    let r;
    try { r = w.start(); } catch (err) { return no(err); }
    if (r === false) return no();
    if (r && typeof r.then === "function") { const run = V.worldT; r.then((ok) => { if (ok === false && run === V.worldT) no(); }, (err) => { if (run === V.worldT) no(err); }); }
  }
  function worldDown() {
    if (V.world) world("stop");
    V.world = false; V.noWorld = false; V.worldT++; V.shot = V.shotIs = ""; V.energy = 0; V.focusKey = null;
    D.body.classList.remove("ad-3d", "ad-wall");
  }
  const in3d = () => { if (!V.world) return false; const s = sceneDef(); return !!(s && s.kind === "phones"); };
  /* a close-up is framed on an element: where that is on its phone, from the tap it comes with, or asked for just before the cut (without it the world asks, and cuts when it knows) */
  const RECT = new Map();
  function askRect(c) { const p = P(); if (c.sel && p && typeof p.rect === "function") p.rect(c.focus, c.sel).then((r) => { if (r) RECT.set(c.focus + c.sel, r); }, () => {}); }
  function shot(c, d) {
    if (FILM) { V.only = Array.isArray(c.only) ? c.only : /^(hero-left|hero-right|front|macro)$/.test(c.shot) && c.focus ? [c.focus] : null; stand(); }
    const is = c.shot + " " + (c.focus || "");
    if (c.cut && !c.sel && V.shotIs === is) return; // it stands there already
    V.shotIs = is; V.shot = String(c.shot || "");
    D.body.classList.toggle("ad-macro", V.shot === "macro");
    const rect = !c.sel ? null : d && d.phone === c.focus && d.sel === c.sel && d.rect ? d.rect : RECT.get(c.focus + c.sel) || null;
    world("shot", c.shot, Object.assign(FILM ? Object.assign({}, c) : {}, { focus: c.focus || null, dur: c.cut && !c.to ? 0 : c.dur, cut: !!c.cut, sel: c.sel || null, zoom: c.zoom == null ? undefined : num(c.zoom, 3), rect }));
  }
  /* the film: who stands in the picture. The stage takes a phone off with .off, and the world follows that */
  function stand() {
    if (!FILM || !V.on) return;
    for (const p of D.querySelectorAll("#phones .phone")) {
      const key = p.dataset.key, s = S() && S().phone(key);
      if (s && s.on) p.classList.toggle("off", !!V.only && !V.only.includes(key));
    }
  }
  function worldCue(c, d) {
    const what = String((c && c.do) || "");
    log("world", what + " " + (c.mood || c.shot || c.k || c.dur || "") + (c.focus ? " " + c.focus : "") + (c.cut ? " cut" : ""));
    if (what === "mood") {
      world("mood", c.mood, c.dur);
      const t = clock(); // "black" is the film's own black, until the next mood
      if (c.mood === "black") { if (!V.dark) V.dark = addHold({ t0: t, t1: Infinity, fin: 0.01, fout: 0.04 }); }
      else if (V.dark) { V.dark.t1 = t; if (FILM && c.lift) V.dark.fout = num(c.lift, 0.04); V.dark = null; }
    }
    else if (what === "shot") shot(c, d);
    else if (what === "pulse") world("pulse", num(c.k, 1));
    else if (what === "cards") world("cards", Object.assign({}, c));
    else if (what === "cardsOff") world("cardsOff", Object.assign({}, c));
    else if (what === "wall") {
      const dur = num(c.dur, 3.6);
      if (V.world && typeof SW().wall === "function") { // the flight has the screen to itself; the phones arrive with the cut at its end
        D.body.classList.add("ad-wall");
        world("wall", { dur, weeks: num(c.weeks, 5) });
        at(clock() + dur, () => D.body.classList.remove("ad-wall"), null, true);
      } else { // no world: the chapter's words on black
        const ch = ((V.step && V.step.e.titles) || []).find((x) => x && x.kind === "chapter");
        if (ch) title({ kind: "card", text: String(ch.text) + ".", hold: dur - 0.1 }, clock(), { until: clock() + dur, cut: true });
      }
    }
  }
  const PRINT_IN = 0.35; // the receipt prints just after its hit, so both are heard
  function roomCue(c) {
    const what = String((c && c.do) || ""), s = what === "receipt" && A.man && A.man.sfx && A.man.sfx.print, t = clock();
    log("room", what + (c.stage ? " " + c.stage : ""));
    if (what === "receipt") { sfx("print", now() + PRINT_IN); roomCall("show", what, Object.assign({ delay: PRINT_IN }, s && s.lines ? { lines: s.lines, cutAt: s.cutAt } : {})); } // the paper feeds with the sound's own lines
    else roomCall("show", what, { text: c.text, hold: c.hold, dur: c.dur, stage: c.stage });
    V.roomShow = /^(board|last|receipt|code|rebuild)$/.test(what) ? what : ""; // these have the stage to themselves
    if (what === "last") wordOff(t);
    if (c.hold) at(t + num(c.hold, 4), () => { if (V.roomShow === what) { V.roomShow = ""; full(); } }, null, true);
    full();
  }

  /* ------------------------------------------------------------ the question that is open now (StageRoom.view.ask)
     The room's panel has the stage then (V.askK, 0..1, eased), the score waits behind its filter.
     It can be read before it can be answered (live); the turn tone sounds when it appears, the clock ticks from live on.
     Nothing else moves meanwhile: the camera's breathing stops, no words arrive.
     The lobby's "promise" closes by itself on the opening black and holds nothing. */
  function askTick(t, dt) {
    const v = roomView(), q = v && v.ask && v.ask.id && v.ask.id !== "promise" ? v.ask : null;
    if (q) {
      if (!V.ask || V.ask.id !== String(q.id)) { V.ask = { id: String(q.id), t0: t }; log("ask", q.id); wordOff(t); turnTone(); }
      if (q.live !== false && !V.ask.live) { V.ask.live = true; actSync("live:" + V.ask.id); }
      const left = q.left != null ? num(q.left, 0) / 1000 : 9, total = q.closesAt != null && q.openedAt != null ? (num(q.closesAt, 0) - num(q.openedAt, 0)) / 1000 : 9;
      V.ask.gone = 0;
      if (t - (V.ask.snd || 0) > 0.08) { V.ask.snd = t; askSound({ id: String(q.id), kind: q.kind === "taps" ? "taps" : "pick", left: Math.max(0, left), total: Math.max(1, total), level: num(q.level, 0), live: q.live !== false }); }
    } else if (V.ask) {
      // closed: room:close says so; if that event never comes (the server went away), its cues still play
      if (!V.ask.gone) { V.ask.gone = t; askSound(null); }
      if (V.heard === V.ask.id || t - V.ask.gone > 1.2) { const id = V.ask.id; V.ask = null; if (V.heard !== id) roomClosed({ id }); }
    }
    V.askK = clamp(V.askK + (q ? dt / 0.28 : -dt / 0.5), 0, 1);
    // the room's tapping lights the world: how far it has come, plus how fast it is going
    const n = v ? num(v.taps, 0) : 0, fresh = Math.max(0, n - V.taps);
    V.taps = n;
    V.rate = Math.min(1, (V.rate || 0) * Math.exp(-dt / 0.7) + fresh * 0.06 + (V.burst || 0)); V.burst = 0;
    const goal = clamp(Math.max(V.rate, q && q.kind === "taps" ? num(q.level, 0) : 0), 0, 1);
    V.energy += (goal - V.energy) * (1 - Math.exp(-dt / (goal > V.energy ? 0.12 : 0.9)));
  }

  /* ------------------------------------------------------------ the camera
     pose {cx, cy, z}: the stage point (layout px, without the camera) at the centre of the frame, and the zoom. Applied as
     translate + scale (the individual properties: the stage's own transforms stay its own) on #phones and the card scenes,
     around their centre, which is the window's centre. A move {from, tgt: {key, z, fy?, auto?}, t0, dur, ease} eases from
     where the camera was to the target's framing; once it has arrived the shot keeps pushing in, slowly; a float rides on
     top, and a hit kicks it. In the world (in3d) the shots belong to StageWorld: a framing is only a breath of zoom around
     the frame's centre. Without it a framing is worked out every frame from where the phone really is, and whatever the
     camera does, the phone it frames (every phone, for a wide shot) stays whole between the letterbox bars. */
  const PUSH = 0.035, PUSH_TAU = 14, AUTO_Z = 1.11, AUTO_HOLD = 2.0, SOFT = 0.25;
  const CAM = { base: { key: "wide", z: 1 }, move: null, auto: null, lock: 0, applied: null, str: "", soft: "", kick: null, t: 0 };
  const camEls = () => ["phones", "card-title", "card-cards"].map((id) => D.getElementById(id)).filter(Boolean);
  const wide = (z = 1) => ({ cx: innerWidth / 2, cy: innerHeight / 2, z });
  function sceneDef() { try { const s = S(), c = s && s.config, w = s && s.state(); return c && w && c.scenes ? c.scenes[w.scene] || null : null; } catch { return null; } }
  function phoneOn(key) { let p = null; try { p = S() && S().phone(key); } catch {} return p && p.el && p.on && !p.el.classList.contains("off") ? p : null; }
  /* the on-stage phones' device boxes: r = on screen (a turned phone's projected box), and x, y, w, h in stage px (the
     applied camera taken back out); read once a frame, before anything moves */
  let boxes = null;
  function frameBoxes() {
    if (boxes) return boxes;
    boxes = {};
    const sc = sceneDef(), a = CAM.applied || wide(1), cx = innerWidth / 2, cy = innerHeight / 2;
    for (const sp of sc && sc.kind === "phones" ? sc.phones || [] : []) {
      const ph = phoneOn(sp.key);
      if (!ph) continue;
      const r = (ph.el.querySelector(".device") || ph.el).getBoundingClientRect();
      if (r.width > 0) boxes[sp.key] = { x: a.cx + (r.left - cx) / a.z, y: a.cy + (r.top - cy) / a.z, w: r.width / a.z, h: r.height / a.z, r: { x: r.left, y: r.top, w: r.width, h: r.height }, el: ph.el };
    }
    return boxes;
  }
  function union(list) {
    if (!list.length) return null;
    const x0 = Math.min(...list.map((b) => b.x)), y0 = Math.min(...list.map((b) => b.y)), x1 = Math.max(...list.map((b) => b.x + b.w)), y1 = Math.max(...list.map((b) => b.y + b.h));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  /* what a shot must keep whole: its phone, or every phone on stage for a wide one */
  function focusBox(tgt) {
    const b = frameBoxes();
    if (tgt && tgt.key !== "wide" && b[tgt.key]) return b[tgt.key];
    return union(Object.values(b));
  }
  function goal(tgt) {
    if (in3d()) return wide(tgt && tgt.z3 ? tgt.z3 : 1 + ((tgt ? tgt.z : 1) - 1) * SOFT);
    if (!tgt || tgt.key === "wide") return wide(tgt ? tgt.z : 1);
    const b = frameBoxes()[tgt.key];
    if (!b) return wide(1);
    const cy0 = b.y + b.h / 2;
    return { cx: b.x + b.w / 2, cy: tgt.fy != null ? cy0 + (tgt.fy - cy0) * 0.7 : cy0, z: tgt.z };
  }
  /* the pose moved and zoomed as little as needed so the box stays between the bars (m px inside the frame) */
  function keepWhole(p, fb, m) {
    if (!fb || V.world) return p;
    const H = innerHeight, Wd = innerWidth, top = barH() + m, bot = H - barH() - m, l = m, r = Wd - m;
    const z = Math.max(0.5, Math.min(p.z, (bot - top) / fb.h, (r - l) / fb.w));
    const cyLo = fb.y + fb.h - (bot - H / 2) / z, cyHi = fb.y + (H / 2 - top) / z;
    const cxLo = fb.x + fb.w - (r - Wd / 2) / z, cxHi = fb.x + (Wd / 2 - l) / z;
    return { cx: cxLo > cxHi ? (cxLo + cxHi) / 2 : clamp(p.cx, cxLo, cxHi), cy: cyLo > cyHi ? (cyLo + cyHi) / 2 : clamp(p.cy, cyLo, cyHi), z };
  }
  const zMax = (tgt) => { const fb = focusBox(tgt); return fb ? keepWhole({ cx: 0, cy: 0, z: 9 }, fb, 12 * U()).z : 1.25; };
  /* the camera without the float: the move, then the slow push */
  function rawPose(t) {
    const m = CAM.move;
    if (!m) return wide(1);
    const g = goal(m.tgt), k = m.dur > 0.001 ? clamp((t - m.t0) / m.dur, 0, 1) : 1, e = m.ease(k), f = m.from || g;
    const p = { cx: f.cx + (g.cx - f.cx) * e, cy: f.cy + (g.cy - f.cy) * e, z: f.z + (g.z - f.z) * e };
    const after = t >= m.t0 + m.dur ? CAM.t - m.c0 - m.dur : 0;
    if (after > 0) p.z *= 1 + PUSH * (in3d() ? 0.4 : 1) * (1 - Math.exp(-after / PUSH_TAU));
    return keepWhole(p, focusBox(m.tgt), 12 * U());
  }
  function camPose(t) {
    const p = rawPose(t), u = U() * (V.world ? 0.5 : 1), w = (s) => (2 * Math.PI * CAM.t) / s; // CAM.t: the clock of everything that only breathes; it stops while a question is open
    const dx = (7 * Math.sin(w(21) + 0.6) + 3 * Math.sin(w(8.3) + 2.1)) * u, dy = (5 * Math.sin(w(26) + 1.7) + 2 * Math.sin(w(9.7) + 0.3)) * u;
    const kick = CAM.kick && t >= CAM.kick.t0 ? 1 + CAM.kick.k * Math.exp(-(t - CAM.kick.t0) / 0.2) : 1;
    const f = { cx: p.cx - dx / p.z, cy: p.cy - dy / p.z, z: p.z * (1 + 0.004 * Math.sin(w(31) + 0.9)) * kick };
    return keepWhole(f, focusBox(CAM.move && CAM.move.tgt), 3 * u);
  }
  function startMove(tgt, dur, ease) {
    const t = clock();
    CAM.move = { from: dur > 0.001 ? rawPose(t) : null, tgt, t0: t, c0: CAM.t, dur: Math.max(0, dur), ease: ease || cubic };
  }
  /* a cut: under the black when the black is coming up */
  function camCut(tgt) {
    const t = clock(), rising = V.holds.filter((h) => t >= h.t0 && t < h.t0 + h.fin);
    if (rising.length && blackAt(t) < 0.97) { at(Math.max(...rising.map((h) => h.t0 + h.fin)), () => camCut(tgt)); return; }
    startMove(tgt, 0, cubic);
    CAM.lock = t + 0.5;
  }
  const tgtOf = (c) => ({ key: String(c.target || "wide"), z: num(c.zoom, 1), z3: num(c.zoom3d, 0) }); // zoom3d: the zoom itself, in the world (a step back makes room beside the phones)
  /* an explicit cue from the copy: it is the step's framing now, and it wins over following the action */
  function camCue(c) {
    if (!V.on || !c) return;
    const dur = Math.max(0, num(c.dur, 3)), tgt = tgtOf(c);
    log("camera", tgt.key + "@" + tgt.z + " " + dur);
    CAM.base = tgt; CAM.auto = null;
    if (dur <= 0.08) return camCut(tgt);
    CAM.lock = clock() + Math.min(dur, 2.5);
    startMove(tgt, dur, dur > 5 ? sine : cubic);
  }
  /* following the action. In the world the phone turns to face us (StageWorld.focusPhone) until 1.5 s after the last tap;
     without it the 2D camera eases toward the phone, tilted toward the button or field */
  function follow(d, typing) {
    if (!V.on || !V.step || !d) return;
    const key = String(d.phone || ""), b = frameBoxes()[key];
    if (!(FILM && typing)) tipAim(d, typing);
    if (!b) return;
    const t = clock(), busy = typing ? num(d.durationMs, 800) / 1000 : num(d.durationMs, 380) / 1000;
    if (in3d()) {
      V.focusUntil = t + busy + 1.5;
      if (V.focusKey !== key) { V.focusKey = key; world("focusPhone", key); }
      return;
    }
    const sr = d.stageRect, a = CAM.applied || wide(1);
    const fy = sr && Number.isFinite(sr.y) ? a.cy + (sr.y + (sr.h || 0) / 2 - innerHeight / 2) / a.z : null;
    CAM.auto = { key, fy, until: t + busy + AUTO_HOLD };
    if (t >= CAM.lock) autoGo();
  }
  function autoGo() {
    const au = CAM.auto, base = CAM.base;
    if (!au) return;
    const z = base.key === au.key ? Math.max(base.z, 1.08) : AUTO_Z, cur = CAM.move && CAM.move.tgt;
    if (cur && cur.auto && cur.key === au.key && Math.abs(cur.z - z) < 0.005 && Math.abs((cur.fy || 0) - (au.fy || 0)) < 24) return; // already there
    startMove({ key: au.key, z, fy: au.fy, auto: true }, 0.8, easeOut);
  }
  function camTick(t) {
    if (V.focusKey && t > V.focusUntil && !V.ask) { V.focusKey = null; world("focusPhone", null); }
    const au = CAM.auto, m = CAM.move;
    if (au && t > au.until) { CAM.auto = null; if (m && m.tgt.auto) startMove(CAM.base, 1.7, sine); return; } // back to the step's framing
    if (au && t >= CAM.lock && !(m && m.tgt.auto)) autoGo(); // an explicit move has had its moment
  }
  /* a hit: a kick that settles in a fifth of a second; without the world also an instant re-frame on the beat (a punch-in;
     out when the shot is as tight as it goes), unless the copy moves the camera on the same beat */
  function camHit(key, reframe) {
    const t = clock(), sc = sceneDef(), phones = !!(sc && sc.kind === "phones");
    CAM.kick = { t0: t, k: V.world ? (phones ? 0.028 : 0.1) : phones ? 0 : 0.08 };
    if (V.world || !reframe || !phones) return;
    const m = CAM.move, cur = rawPose(t);
    const k = key && frameBoxes()[key] ? key : m ? m.tgt.key : "wide", tgt0 = { key: k, z: cur.z, fy: m && m.tgt.key === k ? m.tgt.fy : null };
    const zm = zMax(tgt0), z = cur.z >= zm - 0.035 ? Math.max(1, cur.z - 0.075) : Math.min(zm, cur.z + 0.06);
    startMove(Object.assign(tgt0, { z, auto: !!(m && m.tgt.auto) }), 0, cubic);
    CAM.lock = t + 0.6;
  }
  function camApply(pose, t) {
    CAM.applied = pose;
    const tx = -pose.z * (pose.cx - innerWidth / 2), ty = -pose.z * (pose.cy - innerHeight / 2);
    const tr = tx.toFixed(2) + "px " + ty.toFixed(2) + "px", sc = pose.z.toFixed(5), str = tr + "|" + sc;
    if (str !== CAM.str) { CAM.str = str; for (const e of camEls()) { e.style.translate = tr; e.style.scale = sc; } }
  }
  /* depth of field without the world: in a close shot the phones around the one in focus dim */
  function camSoft(pose) {
    const m = CAM.move, k = !V.world && m && m.tgt.key !== "wide" && pose.z > 1.06 && frameBoxes()[m.tgt.key] ? m.tgt.key : "";
    if (k === CAM.soft) return;
    CAM.soft = k;
    for (const ph of D.querySelectorAll("#phones .phone")) ph.classList.toggle("ad-soft", !!k && ph.dataset.key !== k);
  }
  function camClear() {
    CAM.base = { key: "wide", z: 1 }; CAM.move = null; CAM.auto = null; CAM.lock = 0; CAM.applied = null; CAM.str = ""; CAM.soft = ""; CAM.kick = null; CAM.t = 0;
    for (const e of camEls()) { e.style.removeProperty("translate"); e.style.removeProperty("scale"); }
    for (const ph of D.querySelectorAll("#phones .phone.ad-soft")) ph.classList.remove("ad-soft");
  }

  /* ------------------------------------------------------------ the finger and the chapter
     In screen px, worked out every frame from where the phones are (turned, moving); all on the show's clock. */
  const N = { tapped: null, tip: null };
  /* the finger: a soft disc that glides to the button and presses it (window events player:aim, player:tap, player:type) */
  function tipAim(d, typing) {
    if (!E.tip || !d.rect || !phoneOn(String(d.phone || ""))) return;
    const t = clock(), old = N.tip, shown = old && t < old.until + 0.2 && old.pos, dur = typing ? 0.26 : Math.max(0.12, num(d.durationMs, 380) / 1000);
    const e = old ? old.el : el(E.tip, "ad-tip", '<i class="r"></i><i class="d"></i>');
    N.tip = { el: e, phone: String(d.phone), rect: d.rect, t0: t, dur, from: shown ? old.pos : null, in0: shown ? old.in0 : t, tap: typing ? t + dur : Infinity, until: t + dur + (typing ? 0.5 : 3), pos: old ? old.pos : null };
  }
  function tipTap(d) {
    if (!d || !d.rect) return;
    const t = clock();
    if (!N.tip || N.tip.phone !== String(d.phone) || t > N.tip.until) { tipAim(Object.assign({}, d, { durationMs: 120 }), false); if (!N.tip) return; }
    N.tip.rect = d.rect; N.tip.tap = Math.max(t, Math.min(t + 0.12, N.tip.t0 + N.tip.dur)); N.tip.until = N.tip.tap + 0.12; // gone 0.3 s after it: the screen under it has changed
  }
  function tipBox() { // where its button is now
    const p = N.tip && phoneOn(N.tip.phone), q = N.tip && N.tip.rect;
    if (!p || !q || !q.vw || !p.iframe) return null;
    const b = p.iframe.getBoundingClientRect(), k = b.width / q.vw;
    return { x: b.left + (q.x + q.w / 2) * k, y: b.top + (q.y + q.h / 2) * (b.height / (q.vh || q.vw * (b.height / b.width))), k };
  }
  function paintTip(t, box) {
    const c = N.tip;
    if (!c) return;
    if (t > c.until + 0.2) { c.el.remove(); N.tip = null; return; }
    const u = U(), p = box || c.pos;
    if (!p) { put(c.el, "opacity", "0"); return; }
    const k = cubic((t - c.t0) / c.dur), from = c.from || { x: p.x + 150 * u, y: p.y + 230 * u };
    const x = from.x + (p.x - from.x) * k, y = from.y + (p.y - from.y) * k;
    if (k >= 1 || c.from || t - c.t0 > 0.05) c.pos = { x, y };
    const q = t - c.tap, press = q < -0.09 ? 1 : q < 0 ? 1 - 0.26 * sine((q + 0.09) / 0.09) : 0.74 + 0.26 * easeOut(q / 0.24);
    const o = easeOut((t - c.in0) / 0.16) * (t > c.until ? 1 - sine((t - c.until) / 0.18) : 1);
    put(c.el, "opacity", o.toFixed(3));
    put(c.el, "transform", "translate3d(" + x.toFixed(1) + "px," + y.toFixed(1) + "px,0)");
    put(c.el.lastChild, "transform", "scale(" + press.toFixed(3) + ")");
    const rg = q < 0 ? 0 : clamp(q / 0.3, 0, 1);
    put(c.el.firstChild, "opacity", q < 0 ? "0" : (0.95 * (1 - rg)).toFixed(3));
    put(c.el.firstChild, "transform", "scale(" + (0.7 + 1.5 * easeOut(rg)).toFixed(3) + ")");
  }

  /* every frame: where the callouts are and how far in or out. m = the positions read at the start of the frame */
  const readFx = () => ({ tip: tipBox() });
  function paintFx(t, dt, m) {
    paintTip(t, m.tip);
    chapTick(t, Object.values(frameBoxes()).map((b) => b.r), U());
  }
  /* the chapter keeps clear of the phones: when one covers its corner it changes sides; when both corners are taken, or a question,
     its result, the board or the photo flight has the frame, it goes, and comes back once there has been room for a moment */
  const tallWord = (t) => { // a giant word of two lines reaches up to the labels
    if (!V.big || t < V.big.t0 - 0.1 || t > V.big.t1 + 0.4) return false;
    const w = (SW() && SW().state || {}).word;
    return !!(w && w.lines && w.lines.length > 1);
  };
  function chapTick(t, live, u) {
    const c = V.chap;
    if (!c || !V.items.includes(c)) { V.chap = null; return; }
    if (!c.w) c.w = c.el.offsetWidth;
    const y1 = barH() + 200 * u, hit = (s) => live.some((r) => r.y < y1 && (s === "l" ? r.x < 96 * u + c.w + 30 * u : r.x + r.w > innerWidth - 96 * u - c.w - 30 * u));
    const other = c.side === "l" ? "r" : "l", here = hit(c.side), taken = V.askK > 0.01 || !!V.ask || !!V.roomShow || !!D.querySelector("#room .rm-q") || V.full || V.shot === "macro" || D.body.classList.contains("ad-wall") || tallWord(t);
    if (taken || (here && hit(other))) c.freeT = t + 0.7;
    const go = t < c.freeT || here ? 0 : 1, dt = clamp(t - (c.visT || t), 0, 0.2);
    c.visT = t; c.vis = V.full || V.shot === "macro" ? 0 : clamp(c.vis + (go ? dt / 0.5 : -dt / (V.ask ? 0.1 : 0.22)), 0, 1);
    if (c.vis <= 0 && here && !taken && !hit(other)) { c.side = other; c.el.classList.toggle("r", other === "r"); c.freeT = t; } // while nobody sees it, it changes corners
  }
  function fxClear() {
    N.tapped = null; N.tip = null;
    if (E.tip) { E.tip.textContent = ""; E.roll.textContent = ""; }
    V.roll = null; V.chap = null;
  }

  /* ------------------------------------------------------------ one loop for all of it */
  let raf = 0;
  function frame() {
    raf = 0;
    try { render(); } catch (err) { warn("frame", err); }
    if (V.on || V.release) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };
  setInterval(() => { if (V.on) runQueue(); }, 100); // the sound keeps its times when frames are throttled
  function render() {
    if (V.release) return renderRelease();
    if (!V.on) return;
    boxes = null;
    runQueue();
    const t = clock(), dt = clamp(t - V.lastT, 0, 0.25), u = U();
    V.lastT = t;
    askTick(t, dt);
    CAM.t += dt * (1 - V.askK);
    camTick(t);
    if (FILM) { stand(); if (LINES) sayTick(t); }
    frameBoxes(); // all reading first, then all writing
    const where = readFx();
    barTick(t);
    if (V.world) { hear(dt); world("audio", { level: A.level, bass: A.bass }); world("energy", V.energy < 0.004 ? 0 : V.energy); world("tick", t); }
    V.holds = V.holds.filter((h) => t < h.t1 + h.fout || h.t1 === Infinity);
    put(E.black, "opacity", blackAt(t).toFixed(3));
    paintFrame(t, dt);
    let line = 0;
    for (const it of V.items.slice()) {
      if (t > it.t1 + it.fout) { it.el.remove(); V.items.splice(V.items.indexOf(it), 1); continue; }
      const o = paintItem(it, t);
      if (it.kind === "room") line = Math.max(line, o * clamp((t - it.t0) / 0.3, 0, 1));
    }
    put(E.scrim, "opacity", line.toFixed(3));
    paintRoll(t);
    const pose = camPose(t);
    camApply(pose, t);
    camSoft(pose);
    paintFx(t, dt, where);
  }
  /* ?lines=1: the line the presenter is on, and the next one under it */
  function sayTick(t) {
    const s = t - V.t0, list = A.say || [], i = list.reduce((a, x, n) => (num(x.at, 0) - 0.4 <= s ? n : a), -1);
    if (i === V.sayAt || V.t0 == null) return;
    V.sayAt = i;
    const n = list[i + 1];
    E.say.innerHTML = (i >= 0 ? esc(list[i].text) : "") + (n ? "<small>" + esc(n.text) + "</small>" : "");
    E.say.style.opacity = "1";
  }
  /* the ad stopped: a dip to black (wall clock), everything goes while it is black, and the stage is the presenter's again */
  const DIP = 0.2, BACK = 0.5;
  function renderRelease() {
    const r = V.release, k = pnow() - r.t0;
    if (!r.gone) {
      E.black.style.opacity = Math.max(r.black, sine(k / DIP)).toFixed(3);
      if (k >= DIP || r.black > 0.98) { cleanup(true); r.gone = true; r.t0 = pnow(); E.black.style.visibility = "visible"; E.black.style.opacity = "1"; }
      return;
    }
    E.black.style.opacity = (1 - sine((k - 0.06) / BACK)).toFixed(3);
    if (k >= BACK + 0.06) { V.release = null; blackOff(); }
  }
  function blackOff() { if (E.black) { E.black.style.opacity = "0"; E.black.style.visibility = ""; E.black._ad = null; E.black.classList.remove("prep"); } }
  function cleanup(keepBlack) {
    worldDown();
    for (const it of V.items) it.el.remove();
    V.items = []; V.holds = []; Q = []; V.big = null; V.opening = null; V.dark = null; V.ask = null; V.askK = 0; V.roomShow = "";
    fxClear();
    if (E.black) frameClear();
    if (E.black) {
      if (!keepBlack) { V.release = null; blackOff(); }
      put(E.scrim, "opacity", "0");
      for (const c of [E.cards, E.logo, E.line, E.chap, E.feat, E.say]) if (c) c.textContent = "";
      if (V.only) { V.only = null; for (const p of D.querySelectorAll("#phones .phone")) { const s = S() && S().phone(p.dataset.key); if (s && s.on) p.classList.remove("off"); } }
    }
    camClear();
    D.body.classList.remove("ad-film", "ad-mark", "ad-on", "ad-cam", "ad-held", "ad-stuck", "ad-wall", "ad-full", "ad-flat", "ad-paper", "ad-macro");
    fxQuiet(false);
  }

  /* ------------------------------------------------------------ on and off */
  const wanted = () => { const s = pstate(); return (s === "resetting" || s === "playing" || s === "paused") && isBusy() && !isFast(); };
  function fxQuiet(on) { try { if (W.StageFX && "quiet" in W.StageFX) W.StageFX.quiet = on; } catch {} }
  let starting = null;
  function start() {
    if (V.on) return Promise.resolve(true);
    if (starting) return starting;
    starting = (async () => {
      const man = await manReady;
      starting = null;
      if (!man || V.on || !wanted()) return false;
      if (V.release) cleanup();
      build();
      fxClear(); frameClear(); RECT.clear();
      loadPictures();
      Object.assign(V, { on: true, held: false, stuck: false, items: [], holds: [], step: null, scene: null, lastT: 0, dark: null, roll: null, ask: null, askK: 0, rate: 0, burst: 0, energy: 0,
        taps: num((roomView() || {}).taps, 0), shot: "", focusKey: null, focusUntil: 0, heard: "", roomShow: "", world: false, noWorld: false });
      Q = []; LOG.length = 0;
      CL.base = 0; CL.at = pnow(); CL.run = pstate() !== "paused";
      camClear();
      CAM.move = { from: null, tgt: { key: "wide", z: 1 }, t0: 0, c0: 0, dur: 0, ease: cubic };
      BAR.v = BAR.from = BAR.to = 60; BAR.dur = 0; BAR.css = "";
      D.body.classList.add("ad-on", "ad-cam");
      D.body.classList.toggle("ad-film", FILM);
      V.only = null; V.t0 = null; V.sayAt = null; V.tally = null;
      D.body.classList.toggle("ad-held", !CL.run);
      fxQuiet(true);
      E.black.style.visibility = "visible";
      E.black.classList.add("prep"); // getting ready: black, and a hairline
      V.opening = addHold({ t0: clock(), t1: Infinity, fin: 0.35, fout: 0.3 });
      const run = V.worldT;
      setTimeout(() => { if (V.on && run === V.worldT) worldUp(); }, 380); // its shaders compile under the black
      kick();
      return true;
    })();
    return starting;
  }
  function stopPicture() {
    if (!V.on) return;
    const t = clock();
    V.on = false;
    if (R()) roomCall("show", "hide");
    const r = V.release = { t0: pnow(), black: blackAt(t), gone: false };
    kick();
    setTimeout(() => { if (V.release === r && !r.gone) cleanup(); }, 900); // no frames (the window is hidden): clear it all the same
  }
  function stopAll(fade) { stopAudio(fade); stopPicture(); }

  /* a hit, on the picture: the black that waits for it is cut, the letterbox opens, the camera kicks */
  function pictureHit(key, m) {
    if (!V.on) return;
    cutBlack(clock());
    if (V.step && V.step.index === 0) bars(0, 0.9);
    camHit(key, !(m && m.noCam));
    log("hit", m && m.own ? "the act's own" : "");
  }

  /* ------------------------------------------------------------ following the show */
  const LISTS = ["world", "frame", "room", "camera", "music", "titles", "extra"]; // in this order, when they come together
  /* a cue's "if": "<question or fact>:<outcome>" */
  const wants = (x) => { const m = x && typeof x.if === "string" ? /^(\w+):(\w+)$/.exec(x.if) : null; return !m || outcome(m[1]) === m[2]; };
  /* one cue, now. tap: the tap it came with */
  function fire(kind, x, { T = clock(), tap = null, noCam = false, title: o } = {}) {
    if (!V.on || !wants(x)) return;
    if (kind === "world") worldCue(x, tap);
    else if (kind === "frame") frameCue(x, T);
    else if (kind === "room") roomCue(x);
    else if (kind === "camera") camCue(x);
    else if (kind === "music") { log("music", x.do); musicCue(noCam ? Object.assign({}, x, { noCam: true }) : x, tap && tap.phone); }
    else if (kind === "titles" && x.kind === "tallyWin") tallyWin(num(x.row, 0));
    else if (kind === "titles") title(x, T, o);
    else if (kind === "extra") { if (say(x, now() + 0.05) == null) log("say", "(nothing)"); }
  }
  /* the cues of this step that wait for a moment ("cue", the finger setting off, a tap, a question's close) */
  function fireAt(match, tap) {
    if (!V.on || !V.step) return;
    const p = F.photo, q = p && p.x.push;
    if (p && typeof p.x.until === "string" && match(p.x.until)) photoOff();
    if (q && !p.push && typeof q.at === "string" && match(q.at)) at(clock() + num(q.delay, 0), () => { if (F.photo === p) p.push = { t0: clock(), dur: num(q.dur, 2.5), zoom: num(q.zoom, 1.5), on: q.on }; });
    const e = V.step.e, T = clock(), list = (k) => (e[k] || []).filter((x) => x && typeof x.at === "string" && match(x.at));
    const cams = list("camera").some((c) => !(num(c.delay, 0) > 0.3));
    for (const k of LISTS) for (const x of list(k)) {
      const dl = num(x.delay, 0), opt = { tap, noCam: cams };
      V.step.fired.add(x);
      if (k === "world" && x.sel && dl > 0.02) at(T + Math.max(0, dl - 0.2), () => askRect(x));
      if (dl > 0.02) at(T + dl, () => fire(k, x, Object.assign({ T: T + dl }, opt)), null, k === "room" || (k === "world" && x.do === "mood"));
      else fire(k, x, Object.assign({ T }, opt));
    }
    noRoom(list);
  }
  /* no room at all (stage-room.js isn't there): nobody will close a question, so its cues come 2 s after the cue before them */
  function noRoom(list) {
    if (R() && typeof R().open === "function") return;
    for (const k of LISTS) {
      const all = (V.step.e[k] || []).filter(Boolean);
      for (const x of list(k)) {
        const next = all[all.indexOf(x) + 1], q = next && typeof next.at === "string" && next.at.startsWith("room:") ? next.at.slice(5) : null;
        if (q && !V.step.fired.has(next)) at(clock() + num(x.delay, 0) + 2, () => roomClosed({ id: q }));
      }
    }
  }
  async function onStep(d) {
    if (!(await start())) return;
    if (isFast()) return;
    worldUp();
    const man = A.man || {}, id = String(d.id || ""), e = (man.steps && man.steps[id]) || {}, late = FILM ? Math.max(0, (num(d.elapsedMs, 0) - num(d.atMs, 0)) / 1000) : 0, T = clock() - late, ct = now();
    if (FILM && V.t0 == null) V.t0 = T;
    if (FILM && d.index !== 0) D.body.classList.remove("ad-mark");
    unlock();
    const left = Q.filter((q) => q.must); // what the last step still had waiting is dropped (a step that started late), but a mood or the room's layer keeps its order
    Q = [];
    runAll(left);
    const prevScene = V.scene, newScene = prevScene != null && d.scene !== prevScene;
    V.scene = d.scene;
    V.step = { id, e, T, index: d.index, fired: new Set() };
    if (F.photo && F.photo.t1 === Infinity) photoOff(); // its moment never came
    log("step", id);
    const of = (k) => (e[k] || []).filter((x) => x && typeof x.at === "number");
    const camera = of("camera"), titles = of("titles"), music = of("music"), def = acts()[actFor(id, e)] || {};
    const cards = titles.filter((x) => x.kind === "card" && words(x) != null).sort((a, b) => a.at - b.at), wall = of("world").find((x) => x.do === "wall" && x.at <= 0.3);
    const hitAtStart = music.some((m) => m.do === "hit" && m.at <= 0.15), cardAtStart = cards.some((x) => x.at <= 0.5);

    // the score: the step's act, on the next beat of the one playing (at once on a hit, or when nothing plays)
    const want = actFor(id, e);
    let shift = 0, cutAt = ct; // cutAt: when a scene change's black lifts (on the new act's first beat)
    A.on = true;
    let began = false;
    if (want && (!A.act || A.act.name !== want)) {
      let when = ct + 0.02;
      if (A.act && !hitAtStart && !FILM) when = nextBeat(A.act, newScene && !cardAtStart && !wall ? 0.32 : 0.06);
      let off = 0;
      if (FILM) off = late; // the score keeps the film's time
      else if (want === "finale") { // started late: further in, so its last hit still lands as the show ends
        const ft = finaleTimes(), remain = num(d.durationMs, 29000) / 1000 - (when - ct);
        off = clamp(ft.hitAt + 0.8 - remain, 0, 3);
        shift = off;
      }
      if (startAct(want, { at: when, offset: off, fadeIn: d.index === 0 ? 0.02 : 0.04, xfade: hitAtStart ? 0.1 : 0.55 })) { cutAt = when; began = true; V.actT0 = T + (when - ct) - off; }
    } else if (A.act) { // the same act: on to this step's place in it
      actSync("step:" + id);
      if (newScene && !cardAtStart) cutAt = nextBeat(A.act, 0.32);
    }
    const ft = finaleTimes(), fin = want === "finale" && began && !FILM;
    const sh = (x) => (shift && x >= ft.logoAt - 1 ? Math.max(0, x - shift) : x); // the finale's late start moves its end with it
    // the act's own impact (a one-shot's hitAt): the picture hits with it; what comes right with it keeps to the music
    const hit = FILM ? NaN : began && want !== "finale" && Number.isFinite(num(def.hitAt, NaN)) ? num(def.hitAt, NaN) + V.actT0 - T : want !== "finale" && !began && num(def.hitAt, 0) > 0.3 && d.index === 0 ? num(def.hitAt, NaN) : NaN;
    // (the photo flight, "later": its act starts on the next beat, up to half a second after the step. Everything of the step
    // moves with it, and from the landing on it waits for the music itself)
    const land = began && !fin && !FILM ? num((def.marks || {}).land, NaN) : NaN, T1 = Number.isFinite(land) ? V.actT0 : T;
    const mk = (s) => (FILM ? undefined : fin && s >= ft.logoAt - 1 ? { act: "finale", pos: T + sh(s) - V.actT0 } : began && Number.isFinite(hit) && Math.abs(s - hit) < 0.05 ? { act: want, pos: T + s - V.actT0 } : s >= land - 0.05 ? { act: want, pos: s } : undefined);

    // the voice and the cues on the clock
    if (V.world) { if (d.index !== 0) bars(want === "tension" ? 58 : 0, want === "tension" ? 2 : 1.4); }
    if (e.vo && say(e.vo, ct + T1 - T + num(e.delay, 0)) == null) log("say", "(nothing)");
    for (const x of of("extra")) { const s0 = sh(x.at) + num(x.delay, 0); at(T1 + s0 - 0.05, () => fire("extra", x), mk(s0)); }
    for (const k of ["world", "frame", "room"]) for (const x of of(k)) { const s0 = sh(x.at) + num(x.delay, 0); if (x.sel) at(T1 + s0 - 0.2, () => askRect(x)); at((x.do === "mood" && s0 < 0.05 ? T : T1) + s0, () => fire(k, x), mk(s0), k === "room" || x.do === "mood"); }
    for (const m of music) { const s0 = sh(m.at) + num(m.delay, 0), same = camera.some((c) => Math.abs(c.at - m.at) <= 0.3); at(T1 + s0, () => fire("music", m, { noCam: same }), mk(s0)); }
    const hits = music.filter((m) => m.do === "hit").map((m) => m.at);
    if (Number.isFinite(hit) && !hits.some((h) => Math.abs(h - hit) < 0.3)) { hits.push(hit); at(T + hit, () => { pictureHit(null, { noCam: true, own: true }); }, mk(hit)); }

    // black: the cards (held into each other when less than 0.8 s apart; into a hit right after them), the scene change
    const holdTo = new Map();
    cards.forEach((x, i) => {
      const end = x.at + num(x.hold, 4), n = cards[i + 1], h = hits.find((y) => y - end >= -0.2 && y - end < 0.7);
      if (n && n.at - end < 0.8) holdTo.set(x, { until: n.at });
      else if (h != null) holdTo.set(x, { until: h, cut: true });
    });
    E.black.classList.remove("prep");
    if (V.opening && V.opening.t1 === Infinity) { // from Play to here it was black: to the first card, or the hit, or up onto the picture
      const first = cards.find((x) => x.at <= 8), h0 = hits.find((h) => h <= 8);
      if (FILM) { V.opening.t1 = T + num(e.lightAt, 0.3); V.opening.fout = num(e.lightIn, 0.3); }
      else V.opening.t1 = first ? T + first.at : h0 != null ? T + h0 : T + 0.3;
      if (!FILM && !first && h0 != null) V.opening.fout = 0.04;
      V.opening = null;
    } else if (newScene && !cardAtStart && !FILM) {
      addHold({ t0: T, t1: T + Math.max(wall ? 0.12 : 0.3, cutAt - ct), fin: 0.07, fout: 0.08 }); // a cut through black, on the beat
    }
    for (const x of titles) {
      const o = holdTo.get(x) || {}, s0 = T1 + sh(x.at) + num(x.delay, 0);
      at(s0, () => {
        const late = Math.max(0, clock() - s0); // held for the music: everything of it moves with it
        fire("titles", x, { T: s0 + late, title: { until: o.until != null ? T + o.until + late : null, cut: o.cut } });
      }, mk(sh(x.at)));
    }

    // the camera: a new scene cuts to its first framing (wide, unless the copy says otherwise at its start)
    const first = camera.find((c) => c.at <= 0.3), fresh = newScene || d.index === 0;
    if (fresh) {
      CAM.auto = null; CAM.kick = null;
      if (V.focusKey) { V.focusKey = null; world("focusPhone", null); }
      camCut(first ? tgtOf(first) : { key: "wide", z: 1 });
      CAM.base = first ? tgtOf(first) : { key: "wide", z: 1 };
    }
    for (const c of camera) if (!(fresh && c === first)) { const s0 = sh(c.at) + num(c.delay, 0); at(T1 + s0, () => fire("camera", c), mk(s0)); }
    const sc = S() && S().config && (S().config.scenes || []).find((s) => s.key === d.scene);
    if (FILM && e.roll) buildRoll(e, T, T + num(e.roll.hold, 10));
    else if (sc && sc.kind === "cards") buildRoll(e, T, (began ? V.actT0 : T) + sh(ft.logoAt));
    else if (V.roll) { E.roll.textContent = ""; V.roll = null; }
    if (newScene && V.roomShow) { roomCall("show", "hide"); V.roomShow = ""; full(); } // the board stays behind
    if (newScene) V.big = null;
    else if (of("world").some((x) => x.do === "shot" && x.cut && x.at <= 0.6)) wordOff(T); // the cut to another shot comes without the last step's word
    runQueue();
    kick();
  }
  function onCue() {
    if (!V.on || !V.step) return;
    log("cue");
    actSync("cue");
    if (V.step.e.cue && say(V.step.e.cue, now() + 0.05) == null) log("say", "(nothing)");
    fireAt((w) => w === "cue", N.tapped || null);
  }
  function onTap(d) {
    if (!V.on || !V.step || !d) return;
    const label = String(d.label || "");
    log("tap", d.phone + ": " + label);
    tipTap(d);
    N.tapped = d;
    if (V.focusKey === d.phone) V.focusUntil = clock() + 1.5;
    actSync("tap:" + label);
    fireAt((w) => w.startsWith("tap:") && label.startsWith(w.slice(4)), d);
  }
  /* the finger sets off ("aim:<label>") */
  function onAim(d) {
    if (!d) return;
    follow(d, false);
    const label = String(d.label || "");
    log("aim", d.phone + ": " + label);
    fireAt((w) => w.startsWith("aim:") && label.startsWith(w.slice(4)), d);
  }
  /* a question closed (window event room:close {id, outcome, result}): the score comes back, its cues play */
  function roomClosed(d) {
    const id = String((d && d.id) || "");
    if (!V.on || !id) return;
    V.heard = id;
    log("room closed", id + " = " + outcome(id));
    askSound(null);
    actSync("room:" + id);
    fireAt((w) => w === "room:" + id, null);
  }
  let lastState = "idle";
  function onState(d) {
    const st = String((d && d.state) || ""), prev = lastState;
    lastState = st;
    if (st === "resetting" || st === "playing") {
      if (isFast()) { if (V.on) stopAll(0.2); return; }
      // a new Play (after "done" or a run that ended): start over; out of a pause or a stuck step: carry on
      if (st === "resetting" && V.on && prev !== "paused" && prev !== "error") { stopAudio(0.2); V.on = false; if (R()) roomCall("show", "hide"); cleanup(); }
      if (!V.on) { start(); return; }
      clockRun();
      V.held = false; V.stuck = false;
      D.body.classList.remove("ad-held", "ad-stuck");
      if (A.held && A.ctx) { A.held = false; A.ctx.resume().catch(() => {}); }
      return;
    }
    if (st === "paused" || (st === "error" && isBusy())) { // P, or a step stuck (the presenter does it by hand: the picture shows)
      if (!V.on) return;
      clockHold();
      V.held = true; V.stuck = st === "error";
      D.body.classList.add("ad-held");
      D.body.classList.toggle("ad-stuck", V.stuck);
      if (A.ctx) { A.held = true; A.ctx.suspend().catch(() => {}); }
      return;
    }
    if (st === "idle" || st === "error") { if (V.on || A.on) stopAll(st === "idle" ? 0.7 : 0.3); return; }
    if (st === "done") A.on = false; // the finale rings out; the end card stays until Esc, Restart or a new Play
  }
  W.addEventListener("player:step", (e) => { onStep(e.detail || {}); });
  W.addEventListener("player:cue", () => onCue());
  W.addEventListener("player:tap", (e) => onTap(e.detail || {}));
  W.addEventListener("player:aim", (e) => onAim(e.detail));
  W.addEventListener("player:type", (e) => follow(e.detail, true));
  W.addEventListener("player:state", (e) => onState(e.detail || {}));
  W.addEventListener("room:close", (e) => roomClosed(e.detail));
  W.addEventListener("room:tap", (e) => { if (V.on) V.burst = Math.min(0.5, (V.burst || 0) + 0.04 * num(e.detail && e.detail.n, 1)); });
  // after "done" the player has nothing to stop: Restart (it moves the stage to the title) and the presenter's own moves end it
  W.addEventListener("stage:scene", () => { if (V.on && pstate() === "done") stopAll(0.7); });
  W.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !V.on || pstate() !== "done") return;
    const help = D.getElementById("help");
    if (help && help.classList.contains("on")) return;
    stopAll(0.7);
  });
  // ↺ Restart comes back while the mouse moves
  let mouseT = 0;
  W.addEventListener("mousemove", () => {
    if (!V.on) return;
    D.body.classList.add("ad-mouse");
    clearTimeout(mouseT);
    mouseT = setTimeout(() => D.body.classList.remove("ad-mouse"), 2200);
  }, { passive: true });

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
    ready, unlock, note,
    stream() { const ctx = graph(); if (!ctx) return null; if (!A.dest) { A.dest = ctx.createMediaStreamDestination(); A.last.connect(A.dest); } return A.dest.stream; },
    get muted() { return A.muted; }, mute,
    /* true while the film needs the step to last a little longer: the slip is on the screen, or the voice is still speaking */
    get holding() { return V.on && (!!F.slip || (A.on && A.voEnd > now() + 0.05)); },
    get state() {
      const p = CAM.applied, t = now();
      return {
        on: A.on, picture: V.on, step: V.step && V.step.id, act: A.act && A.act.name, actPos: A.act ? +actPos(A.act, t).toFixed(2) : null,
        music: A.act && A.act.name, ctx: A.ctx && A.ctx.state, t, clock: +clock().toFixed(3), held: V.held,
        loaded: Object.keys(A.buf).length, voEnd: A.voEnd, black: E.black ? Number(E.black.style.opacity) || 0 : 0,
        world: V.world, shot: V.shot, ask: V.ask && V.ask.id, focus: V.focusKey, energy: +V.energy.toFixed(3), level: +A.level.toFixed(3), bass: +A.bass.toFixed(3), bars: Math.round(BAR.v),
        camera: p ? { cx: Math.round(p.cx), cy: Math.round(p.cy), z: +p.z.toFixed(4), target: CAM.move && CAM.move.tgt.key, auto: !!(CAM.move && CAM.move.tgt.auto), base: CAM.base.key + "@" + CAM.base.z } : null,
        titles: V.items.map((it) => ({ kind: it.kind || "card", text: it.el.textContent, o: Math.max(0, it.o) })),
        frame: F.slip ? "slip" : F.photo ? "photo" : V.roomShow || null, silent: A.silUntil > t,
      };
    },
    test: {
      log: LOG, title: (x) => title(x, clock()), camera: camCue, cue: musicCue, world: worldCue, graph: A,
      /* plays from another manifest (an experiment, or a test before npm run demo:ad has written the acts) */
      async load(man, copy) { A.man = merge(man, copy); if (graph()) await loadFiles(A.man); return Object.keys(A.buf).length; },
    },
  };
})();
