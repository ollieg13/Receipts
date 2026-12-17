/* The ad's score, for scripts/demo/ad-render.mjs: written note by note in JS (no samples, no downloads), in D minor and F
   major, on ONE tempo grid: 120 bpm (a beat is 0.5 s, a bar 2 s). The stage page (scripts/demo/stage-ad.js) switches acts at
   step starts (on the next beat), because steps drift, and moves inside an act when the room or the film does something.

   THE TONE: a documentary, not a trailer. The voice carries the film and the score stays under it: held strings, a felt piano with few
   notes, a muted bass pulse. No low-brass blasts, no swells or risers into cuts, no drum rolls, no heartbeat, no clock, no tremolo, nothing that
   climbs to announce what comes. The questions and the last place are calm: the same two chords, for as long as they take.
   A hit is one heavy thing set down: short, dry, over in half a second. There are six (the title, the landing, the post, the void, the
   result, the end) and a few much softer ones (touch()). The silences are digital zero.
   One phrase runs through it, four notes on the piano: D A G F. In the opening it is heard whole, then without its last note; it is whole again
   when the photo is posted; the last note of the film ends it on F sharp: major.

   Instruments, all synthesised: a felt piano (inharmonic partials, two strings per note, a felt attack, a dark filter), a string section
   (detuned band-limited saws that wander a little, a 4-pole low-pass, bows, vibrato), a muted bass pulse, one drum, an impact, air. Two
   feedback-delay-network halls; the master is a 24 Hz high-pass, a tonal curve that takes the weight off the sub and leaves 2-4 kHz to the
   voice, a written-down loudness for every stretch (mix()), a gentle tanh, a limiter at -1 dBFS. Where somebody speaks it is at -24 LUFS or
   below, so that after the page's own gain and ducking it is about 17 LU under the voice.

   The acts (seconds from the act's own start; with a room the show runs exactly like this):
   open     0-17, one-shot (the title). The phrase, whole; from 4.0 again, unfinished; 6.6-8.0 SILENCE; 8.0 THE HIT, with no third in its
            chord; 9-17 four chords and the pulse, under the sentence that says what it is.
   day1     create..family, 36 s + loop 36-44. F, B-flat, G minor. 14 the invite; 22 somebody has joined (a soft blow); 30 the count is
            complete: the chord opens, nothing is struck; 32 the violas, when the sentence is over.
   later    home..reacts, 40 s + loop 40-48. 0-4 the photo flight: five short strokes (0, 1, 2, 3, 3.5), all as loud as each other; 4.0 THE
            LANDING. 14-23 the taps: an even pulse that doesn't grow by itself (the page opens its filter with the taps); 24.0 THE POST, 26.5
            first place, softer. 28-37 the others react; 37 the pulse stops; 40 held, for as long as the step lasts.
   tension  void..vote, 55 s + loop 56-60. A low D. 5.9 the photo: the score is gone. 8-17 and 36.5-45.5 the questions (nine seconds, as
            long as the answers are open); 17 the answer, and almost nothing under the words; 22 VOIDED; 27 the vote; 45.5 the ballot is in;
            49.65-50 SILENCE; 50 THE RESULT, short and dry.
   resolve  standings, 16 s + loop 16-24 (the room has a last place). Three chords, 5.0 the top of the board; 6.0-7.2 SILENCE; the sound of a
            room; 8.6 one phone lights up: a quiet click; 12.4 the reset: F major.
   resolve-few   the same with a handful of phones: no last place; 6.8 the reset. 10 s + loop 10-18.
   resolve-none  nobody follows: the number on the screen falls to 0 at 2.0: a blow, and the reset. 10 s + loop 10-18.
   finale   what is planned, 0-24, one-shot. Four chords; 7.5-12.5 SILENCE; 12.5 THE END, D major; 15-18 the piano, alone; it rings to 24.
   sfx      hit, lift (a soft chord), rise (a low chord that breathes in and out, 2.06 s: it does not rise), note (a plucked felt-piano note
            for the room's taps), turn ("your turn": 330 Hz and its octave), paper (a sheet set down on a desk), click (a small switch), print
            (the receipt: a thermal printer, a line every sixteenth, cut at 1.94 s).
   Each act also says what the page may do with it (ACTS.<name>({dry: true})): its chords, its named moments (marks), and how it
   can follow a live show (sync: the places to go round in until something happens, and where to go on when it does).
   All randomness comes from seeded PRNGs: the same code renders the same audio. */

export const SR = 44100;
export const BPM = 120;
const TAU = 2 * Math.PI;
const BEAT = 60 / BPM, E8 = BEAT / 2, S16 = BEAT / 4;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
export const dB = (g) => 20 * Math.log10(Math.max(g, 1e-9));
const panL = (p) => Math.cos(((clamp(p, -1, 1) + 1) * Math.PI) / 4);
const panR = (p) => Math.sin(((clamp(p, -1, 1) + 1) * Math.PI) / 4);

export function prng(seed) { // mulberry32
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* piecewise automation: [[t, v], ...], smoothstep between points */
const pw = (pts) => (t) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i], u = (t - t0) / (t1 - t0);
      return v0 + (v1 - v0) * u * u * (3 - 2 * u);
    }
  }
  return pts[pts.length - 1][1];
};

/* attack (sine-shaped), hold until d, then an exponential release over r */
function adsr(x, a, d, r) {
  if (x <= d) { if (x >= a) return 1; const u = Math.sin((Math.PI / 2) * (x / a)); return u * u; }
  const k = x - d;
  if (k >= r) return 0;
  let lv = 1;
  if (d < a) { const u = Math.sin((Math.PI / 2) * (d / a)); lv = u * u; }
  return lv * Math.exp((-5 * k) / r) * Math.min(1, (r - k) / 0.06);
}

/* ------------------------------------------------------------ filters */
class LP4 { // 4-pole low-pass: two TPT state-variable stages with Butterworth Qs (safe to sweep)
  constructor() { this.a = 0; this.b = 0; this.c = 0; this.d = 0; this.set(1000); }
  set(fc) {
    const g = Math.tan((Math.PI * clamp(fc, 10, 0.45 * SR)) / SR);
    this.p1 = 1 / (1 + g * (g + 1.8478)); this.p2 = g * this.p1; this.p3 = g * this.p2;
    this.q1 = 1 / (1 + g * (g + 0.7654)); this.q2 = g * this.q1; this.q3 = g * this.q2;
  }
  copy(o) { this.p1 = o.p1; this.p2 = o.p2; this.p3 = o.p3; this.q1 = o.q1; this.q2 = o.q2; this.q3 = o.q3; }
  run(x) {
    let v3 = x - this.b;
    const v1 = this.p1 * this.a + this.p2 * v3, v2 = this.b + this.p2 * this.a + this.p3 * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b;
    v3 = v2 - this.d;
    const w1 = this.q1 * this.c + this.q2 * v3, w2 = this.d + this.q2 * this.c + this.q3 * v3;
    this.c = 2 * w1 - this.c; this.d = 2 * w2 - this.d;
    return w2;
  }
}
class SVF { // 2-pole state-variable filter: lp / hp
  constructor(fc = 1000, q = 0.707) { this.k = 1 / q; this.a = 0; this.b = 0; this.set(fc); }
  set(fc) { const g = Math.tan((Math.PI * clamp(fc, 5, 0.45 * SR)) / SR); this.g = g; this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2; }
  tick(x) {
    const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; this.v1 = v1; this.v2 = v2;
    return v2;
  }
  lp(x) { return this.tick(x); }
  hp(x) { this.tick(x); return x - this.k * this.v1 - this.v2; }
}
/* RBJ biquads, in place (the voice chain in ad-render.mjs uses these) */
export function biquad(x, type, f, { q = 0.707, gain = 0 } = {}) {
  const A = Math.pow(10, gain / 40), w = (TAU * f) / SR, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
  let b0, b1, b2, a0, a1, a2;
  if (type === "highpass") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === "lowpass") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (type === "lowshelf" || type === "highshelf") {
    const s = 2 * Math.sqrt(A) * al, sg = type === "lowshelf" ? 1 : -1;
    b0 = A * ((A + 1) - sg * (A - 1) * cs + s); b1 = sg * 2 * A * ((A - 1) - sg * (A + 1) * cs); b2 = A * ((A + 1) - sg * (A - 1) * cs - s);
    a0 = (A + 1) + sg * (A - 1) * cs + s; a1 = -sg * 2 * ((A - 1) + sg * (A + 1) * cs); a2 = (A + 1) + sg * (A - 1) * cs - s;
  } else if (type === "peak") { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  else throw new Error("biquad type " + type);
  b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y; }
  return x;
}

/* ------------------------------------------------------------ the reverb: an 8-line feedback delay network */
function fdnRun(inL, inR, P) {
  const n = inL.length, N = 8, { lens, g, kd, pd, kh } = P;
  const buf = lens.map((l) => new Float32Array(l)), pos = new Int32Array(N), lp = new Float64Array(N), y = new Float64Array(N);
  const AP = [[142, 107, 379, 277], [151, 113, 389, 263]].map((ls) => ls.map((l) => ({ b: new Float32Array(l), p: 0, n: l })));
  const [apL, apR] = AP, ag = 0.6;
  let hl = 0, hr = 0, pl = 0, pr = 0;
  const oL = new Float32Array(n), oR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const xl0 = i >= pd ? inL[i - pd] : 0, xr0 = i >= pd ? inR[i - pd] : 0;
    hl = kh * (hl + xl0 - pl); pl = xl0; hr = kh * (hr + xr0 - pr); pr = xr0;
    let xl = hl, xr = hr;
    for (let k = 0; k < 4; k++) {
      let a = apL[k], d = a.b[a.p], v = xl - ag * d; a.b[a.p] = v; xl = d + ag * v; if (++a.p >= a.n) a.p = 0;
      a = apR[k]; d = a.b[a.p]; v = xr - ag * d; a.b[a.p] = v; xr = d + ag * v; if (++a.p >= a.n) a.p = 0;
    }
    let s = 0;
    for (let j = 0; j < N; j++) { const v = buf[j][pos[j]]; lp[j] += kd * (v - lp[j]); y[j] = lp[j]; s += lp[j]; }
    s *= 2 / N; // Householder: lossless mixing of all the lines
    for (let j = 0; j < N; j++) {
      buf[j][pos[j]] = g[j] * (y[j] - s) + (j & 1 ? xr : xl) * 0.35;
      if (++pos[j] >= lens[j]) pos[j] = 0;
    }
    oL[i] = y[0] - y[2] + y[4] - y[6];
    oR[i] = y[1] - y[3] + y[5] - y[7];
  }
  return { L: oL, R: oR };
}
/* wet only, scaled to a unit-energy impulse response (so a send of 0.5 is a reverb 6 dB under a held sound) */
export function fdn(inL, inR, { rt60 = 3, damp = 5000, size = 1, predelay = 0.02, hp = 100 } = {}) {
  const lens = [1117, 1361, 1559, 1777, 2011, 2269, 2503, 2777].map((d) => Math.round(d * size));
  const P = {
    lens, g: lens.map((l) => Math.pow(10, (-3 * l) / (rt60 * SR))), kd: 1 - Math.exp((-TAU * damp) / SR),
    pd: Math.round(predelay * SR), kh: Math.exp((-TAU * hp) / SR),
  };
  const m = Math.ceil(Math.min(9, rt60 * 1.8 + predelay) * SR), il = new Float32Array(m), ir = new Float32Array(m);
  il[0] = ir[0] = 1;
  const h = fdnRun(il, ir, P);
  let e = 0;
  for (let i = 0; i < m; i++) e += h.L[i] * h.L[i] + h.R[i] * h.R[i];
  const s = 1 / Math.sqrt(e / 2 || 1), w = fdnRun(inL, inR, P);
  for (let i = 0; i < w.L.length; i++) { w.L[i] *= s; w.R[i] *= s; }
  return w;
}

/* ------------------------------------------------------------ the canvas: two buses (music, impacts), each with a reverb send */
const KH = Math.exp((-TAU * 150) / SR);
class Canvas {
  constructor(sec, seed) {
    this.n = Math.ceil(sec * SR);
    const st = () => [new Float32Array(this.n), new Float32Array(this.n)];
    this.bus = { mus: st(), musSend: st(), fx: st(), fxSend: st() };
    this.gate = new Float32Array(this.n).fill(1);   // cuts to black: the music bus, after its reverb
    this.gateFx = new Float32Array(this.n).fill(1); // the same for the impact bus (cut(..., { fx: true }))
    this.holes = [];                                // the silences: [from, to] (both buses), digital zero in the end
    this.rand = prng(seed);
    this.stems = new Map();
  }
  r() { return this.rand(); }
  s() { return this.rand() * 2 - 1; }
  add(t, L, R, { bus = "mus", gain = 1, pan = 0, send = 0, tag = bus } = {}) {
    const dry = this.bus[bus], wet = this.bus[bus + "Send"];
    let gl = gain, gr = gain;
    if (!R) { R = L; gl = gain * panL(pan) * Math.SQRT2; gr = gain * panR(pan) * Math.SQRT2; }
    const s0 = Math.round(t * SR);
    let st = this.stems.get(tag);
    if (!st) this.stems.set(tag, (st = new Float64Array(Math.ceil(this.n / SR) + 1)));
    let h1 = 0, p1 = 0, h2 = 0, p2 = 0; // the meter hears through two 150 Hz high-passes: the sub weighs less, as it does to the ear
    for (let i = 0; i < L.length; i++) {
      const j = s0 + i;
      if (j < 0) continue;
      if (j >= this.n) break;
      const l = L[i] * gl, r = R[i] * gr, m = 0.5 * (l + r);
      dry[0][j] += l; dry[1][j] += r;
      if (send) { wet[0][j] += l * send; wet[1][j] += r * send; }
      h1 = KH * (h1 + m - p1); p1 = m; h2 = KH * (h2 + h1 - p2); p2 = h1;
      st[(j / SR) | 0] += 2 * h2 * h2;
    }
  }
  /* the fader, over both buses and their halls: pts = [[t, gain], ...] in order; before and after them it stays at 1 */
  ride(pts) {
    const f = pw(pts), a = Math.max(0, Math.round(pts[0][0] * SR)), b = Math.min(this.n, Math.round(pts[pts.length - 1][0] * SR));
    for (let j = a; j < b; j += 64) { const v = f(j / SR), e = Math.min(b, j + 64); for (let i = j; i < e; i++) { this.gate[i] *= v; this.gateFx[i] *= v; } }
  }
  /* the music falls silent from t0 (fading over fo) and comes back from t1 (over fi); fx: the impact bus too */
  cut(t0, t1, fo = 0.01, fi = 0.3, { fx = false } = {}) {
    const a = Math.round(t0 * SR), b = Math.round(t1 * SR), F = Math.max(1, Math.round(fo * SR)), I = Math.max(1, Math.round(fi * SR));
    if (fx) this.holes.push([a, b]);
    for (const g of fx ? [this.gate, this.gateFx] : [this.gate]) {
      for (let j = Math.max(0, a - F); j < Math.min(this.n, b + I); j++) {
        const v = j < a ? (a - j) / F : j < b ? 0 : (j - b) / I;
        if (v < g[j]) g[j] = v;
      }
    }
  }
}

/* ------------------------------------------------------------ instruments */
const blepSaw = (ph, dt) => { // a band-limited (PolyBLEP) saw sample
  let s = 2 * ph - 1;
  if (ph < dt) { const u = ph / dt; s -= u + u - u * u - 1; } else if (ph > 1 - dt) { const u = (ph - 1) / dt; s -= u * u + u + u + 1; }
  return s;
};
function sawInto(L, R, n, f, gl, gr, ph, amp = 1) { // a band-limited saw, added into L/R
  const dt = f / SR;
  for (let i = 0; i < n; i++) {
    ph += dt; if (ph >= 1) ph -= 1;
    const s = blepSaw(ph, dt) * amp; L[i] += s * gl; R[i] += s * gr;
  }
}

/* the string section on a set of notes: each note is `voices` detuned saws (drifting, with delayed vibrato), spread
   across the stereo field; the sum goes through a 4-pole low-pass that opens with the bow (and follows `cutoff`, a
   number or a function of time); `amp` (a function of time) shapes it; trem = tremolo rate in Hz */
function strings(C, t, dur, notes, o = {}) {
  const { gain = 0.05, attack = 1.5, release = 2.5, cutoff = 1400, voices = 4, detune = 8, spread = 0.7, vib = 6, vibDelay = 0.7,
    trem = 0, tremDepth = 0.6, open = 0.4, amp = null, bus = "mus", send = 0.5, tag = "strings", pan = 0, bow = 0.02 } = o;
  const len = dur + release, n = Math.ceil(len * SR), L = new Float32Array(n), R = new Float32Array(n), BL = 64;
  for (const m of notes) {
    const f0 = mtof(m);
    for (let v = 0; v < voices; v++) {
      const pos = voices === 1 ? 0 : (2 * v) / (voices - 1) - 1;
      const f = f0 * Math.pow(2, (detune * pos + 1.5 * C.s()) / 1200);
      const p = pan + spread * pos + 0.12 * C.s(), gl = panL(p), gr = panR(p);
      const dr = 0.06 + 0.14 * C.r(), dp = TAU * C.r(), vr = 4.6 + 0.9 * C.r(), vp = TAU * C.r();
      const wr = 0.11 + 0.23 * C.r(), wp = TAU * C.r(); // no two players hold a note equally loud
      let ph = C.r(), w = 1;
      for (let b = 0; b < n; b += BL) {
        const x = b / SR, ve = clamp((x - vibDelay) / 1.5, 0, 1);
        w = 1 + 0.22 * Math.sin(TAU * wr * x + wp);
        const dt = (f * Math.pow(2, (2.4 * Math.sin(TAU * dr * x + dp) + vib * ve * Math.sin(TAU * vr * x + vp)) / 1200)) / SR;
        const e = Math.min(n, b + BL);
        for (let i = b; i < e; i++) {
          ph += dt; if (ph >= 1) ph -= 1;
          const s = blepSaw(ph, dt) * w;
          L[i] += s * gl; R[i] += s * gr;
        }
      }
    }
  }
  if (bow) { const b = bow * Math.sqrt(voices * notes.length); for (let i = 0; i < n; i++) { L[i] += b * C.s(); R[i] += b * C.s(); } }
  const fL = new LP4(), fR = new LP4(), cut = typeof cutoff === "function" ? cutoff : () => cutoff;
  let a0 = amp ? amp(t) : 1;
  for (let b = 0; b < n; b += BL) {
    const x = b / SR, e = Math.min(n, b + BL), env0 = adsr(x, attack, dur, release);
    fL.set(cut(t + x) * (1 - open + open * env0)); fR.copy(fL);
    const a1 = amp ? amp(t + e / SR) : 1;
    for (let i = b; i < e; i++) {
      const xi = i / SR;
      let g = adsr(xi, attack, dur, release) * (a0 + ((a1 - a0) * (i - b)) / BL);
      if (trem) g *= 1 - tremDepth * 0.5 * (1 + Math.sin(TAU * trem * xi));
      L[i] = fL.run(L[i]) * g; R[i] = fR.run(R[i]) * g;
    }
    a0 = a1;
  }
  C.add(t, L, R, { bus, gain: gain / Math.sqrt(voices), send, tag });
}

/* the felt piano: partials k = 1.. with string inharmonicity, each a damped oscillator (a rotating phasor), two
   strings per partial (a quick "prompt" decay and a long aftersound, a few tenths of a cent apart, so it beats);
   then a soft felt attack, a little hammer noise and a dark low-pass that closes as the note rings */
function pianoBuf(C, midi, o = {}) {
  const { vel = 0.5, tone = 1, decay = 1, dur = null, maxLen = 9 } = o;
  const f0 = mtof(midi), tau = clamp(2.6 * Math.pow(261.6 / f0, 0.55), 0.5, 6) * decay;
  const len = Math.min(maxLen, dur != null ? dur + 0.45 : tau * 4.2 + 0.3), n = Math.ceil(len * SR), out = new Float32Array(n);
  const B = 0.00016 * Math.pow(2, (midi - 60) / 18), tilt = 1.3 + 0.9 * (1 - vel);
  for (let k = 1; k <= 12; k++) {
    const fk = k * f0 * Math.sqrt(1 + B * k * k);
    if (fk > 7000) break;
    const ak = Math.pow(k, -tilt) * (1 + 0.15 * C.s()), tk = tau / (1 + 0.5 * (k - 1));
    for (let s = 0; s < 2; s++) {
      const w = (TAU * fk * Math.pow(2, ((s ? 1 : -1) * (0.25 + 0.35 * C.r())) / 1200)) / SR;
      const T = s ? tk : tk * 0.32, a = ak * (s ? 0.35 : 0.65), r = Math.exp(-1 / (T * SR)), cr = r * Math.cos(w), sr = r * Math.sin(w);
      let re = 1, im = 0;
      const lim = Math.min(n, Math.ceil(T * 7 * SR));
      for (let i = 0; i < lim; i++) { const nr = re * cr - im * sr; im = re * sr + im * cr; re = nr; out[i] += a * im; }
    }
  }
  const att = Math.round((0.004 + 0.012 * (1 - vel)) * SR);
  for (let i = 0; i < att && i < n; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / att);
  let nz = 0;
  const kn = 1 - Math.exp((-TAU * 1100) / SR), nN = Math.min(n, Math.round(0.08 * SR));
  for (let i = 0; i < nN; i++) { nz += kn * (C.s() - nz); out[i] += nz * 0.5 * vel * Math.exp(-i / (0.012 * SR)); }
  const fc0 = (380 + 2600 * vel * vel) * tone;
  let y1 = 0, y2 = 0;
  for (let b = 0; b < n; b += 64) {
    const fc = fc0 * (0.6 + 0.4 * Math.exp(-b / SR / 0.6)), k = 1 - Math.exp((-TAU * fc) / SR), e = Math.min(n, b + 64);
    for (let i = b; i < e; i++) { y1 += k * (out[i] - y1); y2 += k * (y1 - y2); out[i] = y2; }
  }
  if (dur != null) { const d0 = Math.round(dur * SR); for (let i = d0; i < n; i++) out[i] *= Math.exp(-(i - d0) / (0.07 * SR)); }
  const fo = Math.min(n, Math.round(0.25 * SR));
  for (let i = n - fo; i < n; i++) out[i] *= (n - i) / fo;
  return out;
}
function piano(C, t, midi, o = {}) {
  const { gain = 0.3, pan = clamp((midi - 62) / 32, -0.45, 0.45), send = 0.55, bus = "mus", tag = "piano" } = o;
  C.add(t, pianoBuf(C, midi, o), null, { bus, gain, pan, send, tag });
}

/* timpani: the modes of a kettle drum, a little pitch glide, a felt mallet */

/* an impact: a thump (a sine that settles from f0 to f1 at once), a punch, a dark noise transient, and the body at 200-500 Hz: five damped
   modes, a thud of noise and the thump's own saturated overtones (what a laptop or a ceiling speaker plays). decay: how long it stays */
const DOOR = [[203, 1, 0.2], [268, 0.85, 0.16], [331, 0.8, 0.14], [419, 0.55, 0.11], [508, 0.4, 0.085]];
function impact(C, t, o = {}) {
  const { gain = 1, sub = 0.5, f0 = 74, f1 = 48, drop = 0.045, decay = 0.3, body = 0.5, mid = 0.75, noise = 0.2, len = 1.6, send = 0.2, bus = "fx", tag = "impact" } = o;
  const n = Math.ceil(len * SR), L = new Float32Array(n), R = new Float32Array(n);
  if (sub || body) {
    let ph = 0, ph2 = 0;
    const nt = Math.tanh(1.6);
    for (let i = 0; i < n; i++) {
      const x = i / SR;
      ph += (f1 + (f0 - f1) * Math.exp(-x / drop)) / SR; ph2 += (68 + 110 * Math.exp(-x / 0.025)) / SR;
      const s = (Math.tanh(1.6 * Math.sin(TAU * ph)) / nt) * (1 - Math.exp(-x / 0.0025)) * Math.exp(-x / decay) * sub
        + Math.sin(TAU * ph2) * Math.exp(-x / 0.14) * (1 - Math.exp(-x / 0.002)) * body;
      L[i] += s; R[i] += s;
    }
  }
  if (mid) {
    const nM = Math.min(n, Math.round(1.6 * SR)), nl = new SVF(320, 1), nr = new SVF(320, 1), hp = new SVF(170, 0.707), lp = new SVF(720, 0.707), ph = DOOR.map(() => 0);
    let ps = 0;
    for (let i = 0; i < nM; i++) {
      const x = i / SR, e = Math.min(1, (nM - i) / 4000);
      let s = 0;
      for (let k = 0; k < DOOR.length; k++) { const [f, a, T] = DOOR[k]; ph[k] += (f * (1 + 0.12 * Math.exp(-x / 0.02))) / SR; s += a * Math.sin(TAU * ph[k]) * Math.exp(-x / T); }
      ps += (f1 + (f0 - f1) * Math.exp(-x / drop)) / SR;
      const g = lp.lp(hp.hp(Math.tanh(6 * Math.sin(TAU * ps)))) * Math.exp(-x / (decay * 0.8)) * 0.5; // the sub, heard through its overtones
      nl.tick(C.s()); nr.tick(C.s());
      const b = 1.5 * Math.exp(-x / 0.06), a = (1 - Math.exp(-x / 0.0015)) * mid * e;
      L[i] += (0.42 * s + g + nl.v1 * b) * a; R[i] += (0.42 * s + g + nr.v1 * b) * a;
    }
  }
  if (noise) {
    const fl = new SVF(1000, 0.6), fr = new SVF(1000, 0.6), nN = Math.min(n, Math.round(2.5 * SR));
    for (let b = 0; b < nN; b += 32) {
      const x = b / SR, e = Math.min(nN, b + 32);
      fl.set(220 + 4200 * Math.exp(-x / 0.05)); fr.set(220 + 4200 * Math.exp(-x / 0.05));
      for (let i = b; i < e; i++) {
        const xi = i / SR, g = (Math.exp(-xi / 0.07) + 0.12 * Math.exp(-xi / 0.6)) * noise * Math.min(1, xi / 0.001);
        L[i] += fl.lp(C.s()) * g; R[i] += fr.lp(C.s()) * g;
      }
    }
  }
  const fo = Math.round(0.3 * SR);
  for (let i = n - fo; i < n; i++) { L[i] *= (n - i) / fo; R[i] *= (n - i) / fo; }
  C.add(t, L, R, { bus, gain, send, tag });
}

/* the pulse: a synth bass, two saws a few cents apart and a sine, through a 4-pole low-pass with a snappy envelope */
function pulse(C, t, midi, len, o = {}) {
  const { gain = 0.08, cutoff = 300, env = 1600, decay = 0.07, sub = 0.55, width = 0.35, send = 0.1, tag = "pulse", bus = "mus" } = o;
  const f = mtof(midi), rel = 0.035, n = Math.ceil((len + rel) * SR), L = new Float32Array(n), R = new Float32Array(n);
  sawInto(L, R, n, f * Math.pow(2, -7 / 1200), panL(-width), panR(-width), C.r());
  sawInto(L, R, n, f * Math.pow(2, 7 / 1200), panL(width), panR(width), C.r());
  const fL = new LP4(), fR = new LP4();
  let sp = C.r();
  for (let b = 0; b < n; b += 32) {
    const x = b / SR, e = Math.min(n, b + 32);
    fL.set(cutoff + env * Math.exp(-x / decay)); fR.copy(fL);
    for (let i = b; i < e; i++) {
      const xi = i / SR, g = Math.min(1, xi / 0.002) * (xi > len ? Math.max(0, 1 - (xi - len) / rel) : 1);
      sp += f / SR; if (sp >= 1) sp -= 1;
      const s = Math.sin(TAU * sp) * sub;
      L[i] = (fL.run(L[i]) + s) * g; R[i] = (fR.run(R[i]) + s) * g;
    }
  }
  C.add(t, L, R, { bus, gain, send, tag });
}

/* a drum: a membrane (a saturated sine that bends down to its pitch, an inharmonic second mode) and a skin slap
   (low-passed noise). Taiko: low and long; toms: higher and shorter */
function drum(C, t, o = {}) {
  const { f = 60, bend = 1.5, bendT = 0.035, decay = 0.5, gain = 0.3, vel = 1, skin = 0.5, skinFc = 1800, skinT = 0.04, ring = 0.25,
    drive = 1.8, pan = 0, send = 0.45, len = 1.5, tag = "drums", bus = "mus" } = o;
  const n = Math.round(len * SR), out = new Float32Array(n), nd = Math.tanh(drive), sv = new SVF(skinFc * (0.55 + 0.6 * vel), 0.8);
  const nS = Math.round(0.4 * SR), fo = Math.round(0.05 * SR);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < n; i++) {
    const x = i / SR, fr = f * (1 + (bend - 1) * Math.exp(-x / bendT));
    p1 += fr / SR; if (p1 >= 1) p1 -= 1; p2 += (fr * 1.58) / SR; if (p2 >= 1) p2 -= 1;
    let s = (Math.tanh(drive * Math.sin(TAU * p1)) / nd) * Math.exp(-x / decay) + ring * Math.sin(TAU * p2) * Math.exp(-x / (decay * 0.3));
    s *= 1 - Math.exp(-x / 0.0012);
    if (i < nS) s += sv.lp(C.s()) * skin * Math.exp(-x / skinT);
    out[i] = s * (i > n - fo ? (n - i) / fo : 1);
  }
  C.add(t, out, null, { bus, gain: gain * vel, pan, send, tag });
}
const DRUM = {
  taiko: { f: 56, bend: 1.5, bendT: 0.04, decay: 0.55, skin: 0.6, skinFc: 1500, skinT: 0.045, ring: 0.22, send: 0.5, len: 1.8, tag: "taiko" },
};

/* ------------------------------------------------------------ the harmony (D minor / F major), voiced for strings */
/* root: the bass; pad: the section, open and wide (a fifth or more between the low voices); hi: the violins; arp: what the page
   may play over it */
const CH = {
  F: { root: 41, pad: [53, 60, 67, 69], hi: [72, 81], arp: [65, 69, 72, 77] },            // F (add 9)
  FA: { root: 45, pad: [53, 60, 65, 69], hi: [72, 77], arp: [65, 69, 72, 77] },           // F over A
  Bb: { root: 46, pad: [53, 57, 62, 69], hi: [74, 77], arp: [62, 65, 70, 74] },           // B-flat major 7
  Gm: { root: 43, pad: [50, 58, 65, 69], hi: [70, 77], arp: [62, 65, 70, 74] },           // G minor 9
  Dm: { root: 38, pad: [50, 57, 65, 69], hi: [74, 77], arp: [62, 65, 69, 74] },           // D minor
  C: { root: 48, pad: [55, 60, 64, 67], hi: [72, 76], arp: [64, 67, 72, 76] },            // C
  CE: { root: 40, pad: [55, 60, 64, 72], hi: [72, 76], arp: [64, 67, 72, 76] },           // C over E
  Csus: { root: 36, pad: [55, 58, 65, 72], hi: [74, 77], arp: [65, 67, 72, 77] },         // B-flat and F over C: the push's plateau
  Asus: { root: 45, pad: [52, 57, 62, 64], hi: [69, 76], arp: [62, 64, 69, 74] },         // A with a D in it: the dominant, held
  A: { root: 45, pad: [52, 57, 61, 64], hi: [69, 73], arp: [61, 64, 69, 73] },            // A major
  EbD: { root: 38, pad: [51, 58, 63, 67], hi: [75, 79], arp: [63, 67, 70, 75] },          // E-flat over D: doubt
  GmD: { root: 38, pad: [50, 58, 62, 67], hi: [74, 79], arp: [62, 67, 70, 74] },          // G minor over D
  D5: { root: 38, pad: [50, 57, 62, 64, 69], hi: [76, 81], arp: [62, 64, 69, 74] },       // D with no third: the title
  D: { root: 38, pad: [50, 57, 62, 66, 69], hi: [74, 78], arp: [62, 66, 69, 74] },        // D major: the end
};

/* one chord for the section: violas and violins on the voicing, celli and basses on the root (and its octave, so that it is
   heard without a subwoofer), the violins on top (hi) */
function bed(C, t, dur, name, o = {}) {
  const { g = 1, cutoff = 1500, attack = 0.9, release = 1.6, hi = 0, bass = 1, low = 0, trem = 0, send = 0.6, amp = null, voices = 5 } = o, ch = CH[name];
  strings(C, t - 0.12, dur + 0.12, ch.pad, { gain: 0.04 * g, cutoff, attack, release, amp, voices, detune: 8, spread: 0.8, trem, tremDepth: 0.35, send, tag: "pad" });
  if (bass) strings(C, t - 0.08, dur + 0.08, ch.root >= 48 ? [ch.root - 12, ch.root] : [ch.root], { gain: 0.07 * g * bass, cutoff: 520, attack: attack * 0.8, release, amp, voices: 4, detune: 5, spread: 0.3, vib: 3, open: 0.25, send: 0.35, tag: "bass" });
  if (low) strings(C, t - 0.08, dur + 0.08, [ch.root >= 40 ? ch.root - 12 : ch.root], { gain: 0.06 * g * low, cutoff: 240, attack, release, amp, voices: 3, detune: 4, spread: 0.2, vib: 0, open: 0.1, send: 0.25, tag: "low" });
  if (hi) strings(C, t - 0.05, dur + 0.05, ch.hi, { gain: 0.032 * g * hi, cutoff: 5200, attack: attack * 1.3, release: release * 1.1, amp, voices: 5, detune: 10, spread: 0.9, vib: 8, send: 0.8, tag: "hi" });
}
/* a melody, legato: notes = [[s, midi, dur s], ...] from t; low / oct: an octave under / over, at that gain */
function mel(C, t, notes, o = {}) {
  const { gain = 0.07, cutoff = 2600, voices = 5, first = 0.2, attack = 0.11, release = 0.9, vib = 9, low = 0, oct = 0, pan = 0, spread = 0.5, send = 0.7, tag = "line" } = o;
  notes.forEach(([a, m, d], i) => {
    const p = { attack: i ? attack : first, release, voices, detune: 9, vib, vibDelay: 0.3, pan, spread, send, tag };
    strings(C, t + a - 0.03, d + 0.06, [m], { ...p, gain, cutoff });
    if (low) strings(C, t + a - 0.03, d + 0.06, [m - 12], { ...p, gain: gain * low, cutoff: cutoff * 0.7 });
    if (oct) strings(C, t + a - 0.03, d + 0.06, [m + 12], { ...p, gain: gain * oct, cutoff: cutoff * 1.6 });
  });
}
/* the piano: notes = [[s, midi | [midis], velocity], ...] from t */
function keys(C, t, notes, o = {}) {
  const { gain = 0.16, maxLen = 5, send = 0.65, tone = 1 } = o;
  for (const [a, m, v] of notes) for (const x of [].concat(m)) piano(C, t + a, x, { vel: v, gain: gain * 0.5, maxLen, send, tone });
}
/* the muted pulse: a bass note on 3 + 3 + 2 eighths of every bar ("332"), or on every beat / eighth / sixteenth */
function throb(C, t0, t1, root, o = {}) {
  const { gain = 0.07, every = "332", cutoff = 240, env = 800, amp = () => 1, len = 0.16, sub = 0.35 } = o;
  const step = every === "332" ? E8 : every;
  for (let k = 0; t0 + k * step < t1 - 0.02; k++) {
    const t = t0 + k * step, q = k % 8;
    if (every === "332" && q !== 0 && q !== 3 && q !== 6) continue;
    const a = (every === "332" ? [1, 0, 0, 0.75, 0, 0, 0.85][q] : k % 4 === 0 ? 1.1 : k % 2 ? 0.75 : 0.9) * amp(t);
    if (a > 0.01) pulse(C, t, typeof root === "function" ? root(t) : root, len, { gain: gain * a, cutoff: cutoff * (0.7 + 0.5 * a), env: env * a, decay: 0.08, sub, send: 0.25, tag: "pulse" });
  }
}
/* the blow: something heavy set down, once: an impact, a drum, the low strings' short stroke and a low octave on the piano. It is over
   in half a second, and what stays is the room; w: how heavy. touch(): the same, hardly more than a hand on a table */
function blow(C, t, root, o = {}) {
  const { w = 1, notes = null, bright = 1, ...rest } = o;
  impact(C, t, { gain: 0.95 * w, ...rest });
  drum(C, t, { ...DRUM.taiko, f: 66, gain: 0.3 * w, vel: 0.7 + 0.2 * Math.min(1, w), send: 0.18 });
  strings(C, t, 0.1, notes || [root, root + 12, root + 19], { gain: 0.07 * w, cutoff: 2300 * bright, attack: 0.008, release: 0.3, voices: 4, detune: 7, spread: 0.6, vib: 0, open: 0.5, send: 0.3, tag: "stroke" });
  keys(C, t, [[0, [root >= 40 ? root - 12 : root, root >= 40 ? root : root + 12], 0.5 + 0.12 * w]], { gain: 0.13, maxLen: 3, send: 0.4 });
}
const touch = (C, t, root, w = 0.4) => blow(C, t, root, { w, noise: 0.06, bright: 0.6, decay: 0.2 });
/* a small switch: pressed, and 14 ms later home; a low tap of the case under it. In the score at 8.6 of resolve, and as an effect of its own */
function clickBuf(C) {
  const n = Math.round(0.12 * SR), out = new Float32Array(n);
  for (const [t0, g] of [[0, 1], [0.014, 0.55]]) {
    for (let i = Math.round(t0 * SR); i < n; i++) {
      const t = i / SR - t0;
      out[i] += g * Math.min(1, t / 0.0002) * (0.5 * Math.sin(TAU * 1750 * t) * Math.exp(-t / 0.0022) + 0.28 * Math.sin(TAU * 3100 * t) * Math.exp(-t / 0.0014) + 0.5 * Math.sin(TAU * 420 * t) * Math.exp(-t / 0.011) + 0.22 * C.s() * Math.exp(-t / 0.0007));
    }
  }
  for (let i = n - 400; i < n; i++) out[i] *= (n - i) / 400;
  return out;
}
/* the room itself, when nothing plays: air, far under everything */
function air(C, t0, t1, g = 1, o = {}) {
  const { fi = 0.6, fo = 0.6, tag = "air" } = o, n = Math.ceil((t1 - t0) * SR), L = new Float32Array(n), R = new Float32Array(n), a = new SVF(420, 0.6), b = new SVF(420, 0.6), ha = new SVF(110, 0.7), hb = new SVF(110, 0.7);
  for (let i = 0; i < n; i++) { const e = 0.02 * g * Math.min(1, i / (fi * SR), (n - i) / (fo * SR)); L[i] = ha.hp(a.lp(C.s())) * e; R[i] = hb.hp(b.lp(C.s())) * e; }
  C.add(t0, L, R, { bus: "fx", gain: 1, tag });
}

/* ------------------------------------------------------------ the motif: D A G F, in seconds */
const MOTIF = [74, 81, 79, 77], CALL = [0, 0.5, 1, 1.25];
const call = (shift = 0, at = CALL, v = [0.46, 0.5, 0.44, 0.5], last = null) => MOTIF.map((m, i) => [at[i], (i === 3 && last != null ? last : m) + shift, v[i]]); // for keys()

/* ------------------------------------------------------------ the master */
export function limit(L, R, ceiling, look = 0.004, rel = 0.25) { // look-ahead peak limiter: gain ramps down before a peak, recovers slowly
  const n = L.length, W = Math.max(1, Math.round(look * SR)), g = new Float32Array(n);
  for (let i = 0; i < n; i++) { const p = Math.max(Math.abs(L[i]), Math.abs(R[i])); g[i] = p > ceiling ? ceiling / p : 1; }
  for (let i = n - 2; i >= 0; i--) { const v = g[i + 1] + 1 / W; if (v < g[i]) g[i] = v; }
  const kr = 1 - Math.exp(-1 / (rel * SR));
  let e = 1, gr = 1;
  for (let i = 0; i < n; i++) {
    e = g[i] < e ? g[i] : e + (g[i] - e) * kr;
    L[i] *= e; R[i] *= e;
    if (e < gr) gr = e;
  }
  return gr;
}
/* the buses and their halls, summed; tone: the mastering curve: the sub steps back (a classroom's speakers don't play it, and it
   eats the headroom of what they do play), 2-4 kHz is left to the voice, a little air above; loud: [t0, t1, LUFS] sets the level
   from that stretch, levels: see mix(); peak normalises instead; then a gentle tanh, the limiter at -1 dBFS, and the silences: digital zero */
function toneCurve(x) {
  biquad(x, "lowshelf", 95, { q: 0.7, gain: -6 }); biquad(x, "highshelf", 1300, { q: 0.6, gain: 5 });
  biquad(x, "peak", 2900, { q: 0.9, gain: -3.5 }); biquad(x, "highshelf", 5500, { q: 0.6, gain: 4 });
}
/* the mix: levels = [[from, to, LUFS, ramp], ...]: one fader over everything, so that every stretch of an act is as loud as it is
   meant to be (the dynamics are written down, not left to chance). Up, or into a blow (a stretch under 0.45 s): just before it;
   down: over the half second after it starts (it rings); ramp: over that many seconds around its start (for what grows). -> dB */
function mix(L, R, levels) {
  const g = levels.map(([a, b, db]) => db - lufs([L, R].map((x) => x.subarray(Math.round(a * SR), Math.round(b * SR))))), pts = [[0, g[0]]];
  levels.forEach(([a, b, , r], i) => {
    if (!i) return;
    const t = r ? [a - r / 2, a + r / 2] : g[i] > g[i - 1] || b - a < 0.45 ? [a - 0.03, a - 0.001] : [a, a + 0.5];
    pts.push([t[0], g[i - 1]], [t[1], g[i]]);
  });
  const f = pw(pts);
  for (let i = 0, n = L.length, v = Math.pow(10, g[0] / 20); i < n; i += 16) {
    const w = Math.pow(10, f((i + 16) / SR) / 20), e = Math.min(n, i + 16);
    for (let j = i; j < e; j++) { const x = v + ((w - v) * (j - i)) / 16; L[j] *= x; R[j] *= x; }
    v = w;
  }
  return g.map((x) => +x.toFixed(1));
}
function finish(C, o = {}) {
  const { loud = null, levels = null, tone = true, trim = 1, peak = 0, ceiling = 0.89, drive = 0.8, revMus = {}, revFx = {}, fadeIn = 0.002, fadeOut = 1 } = o;
  const { mus, musSend, fx, fxSend } = C.bus, n = C.n, g = C.gate, gf = C.gateFx;
  const wm = fdn(musSend[0], musSend[1], { rt60: 3.6, damp: 3600, size: 1.35, predelay: 0.035, hp: 160, ...revMus });
  const wf = fdn(fxSend[0], fxSend[1], { rt60: 4.4, damp: 2800, size: 1.5, predelay: 0.016, hp: 90, ...revFx });
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    L[i] = (mus[0][i] + wm.L[i]) * g[i] + (fx[0][i] + wf.L[i]) * gf[i];
    R[i] = (mus[1][i] + wm.R[i]) * g[i] + (fx[1][i] + wf.R[i]) * gf[i];
  }
  for (const x of [L, R]) { const h = new SVF(24, 0.707); for (let i = 0; i < n; i++) x[i] = h.hp(x[i]); }
  if (tone) { toneCurve(L); toneCurve(R); }
  let k = trim, plan = null;
  if (levels) plan = mix(L, R, levels);
  else if (loud) {
    const [a, b, db] = loud, i0 = Math.round(a * SR), i1 = Math.min(n, Math.round(b * SR));
    k = Math.pow(10, (db - lufs([L.subarray(i0, i1), R.subarray(i0, i1)])) / 20);
  } else if (peak) { let p = 0; for (let i = 0; i < n; i++) p = Math.max(p, Math.abs(L[i]), Math.abs(R[i])); k = peak / (p || 1); }
  for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i] * k * drive) / drive; R[i] = Math.tanh(R[i] * k * drive) / drive; }
  const gr = limit(L, R, ceiling);
  const fi = Math.round(fadeIn * SR), fo = Math.round(fadeOut * SR);
  for (let i = 0; i < fi && i < n; i++) { L[i] *= i / fi; R[i] *= i / fi; }
  for (let i = Math.max(0, n - fo); i < n; i++) { const v = Math.pow((n - i) / fo, 1.5); L[i] *= v; R[i] *= v; }
  const H = Math.round(0.006 * SR); // what the filters still ring with goes too
  for (const [a, b] of C.holes) for (let i = Math.max(0, a - H); i < Math.min(n, b); i++) { const v = i < a ? (a - i) / H : 0; L[i] *= v; R[i] *= v; }
  for (let i = 0; i < n; i++) if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) throw new Error(`the score has a NaN/Infinity at ${(i / SR).toFixed(3)} s`);
  return { L, R, limiter: gr, gain: k, plan, stems: C.stems };
}
/* ------------------------------------------------------------ an act, and the ways round in it */
/* a seamless loop: the last x s before loopEnd crossfade (equal power) into what leads into loopStart, so the jump
   loopEnd -> loopStart continues the waveform */
export function loopSeam({ L, R }, ls, le, x = 0.06) {
  const a = Math.round(ls * SR), b = Math.round(le * SR), X = Math.round(x * SR);
  for (let i = 0; i < X; i++) {
    const w = (i + 1) / X, ga = Math.cos((w * Math.PI) / 2), gb = Math.sin((w * Math.PI) / 2), j = b - X + i, k = a - X + i;
    L[j] = L[j] * ga + L[k] * gb; R[j] = R[j] * ga + R[k] * gb;
  }
}
/* all the loops of an act at once (its own and the holds of its sync), each from the untouched audio; and just after a loop's
   end, for a player that goes straight on there, the step in the waveform is let down over 2 ms, so that it doesn't click. A loop
   that ends in silence (a question's clock) keeps it: only its last 5 ms lead back in */
function seams(out, list) {
  const src = { L: out.L.slice(), R: out.R.slice() }, n = out.L.length;
  for (const [ls, le, x = 0.06] of list) {
    const a = Math.round(ls * SR), b = Math.round(le * SR);
    let pk = 0;
    for (let i = b - Math.round(0.03 * SR); i < b; i++) pk = Math.max(pk, Math.abs(src.L[i]), Math.abs(src.R[i]));
    const X = Math.min(a, Math.round((pk < 1e-4 ? 0.005 : x) * SR));
    for (const c of ["L", "R"]) {
      for (let i = 0; i < X; i++) { const w = (i + 1) / X; out[c][b - X + i] = src[c][b - X + i] * Math.cos((w * Math.PI) / 2) + out[c][a - X + i] * Math.sin((w * Math.PI) / 2); } // out: where one loop starts, another may have ended
      const d = out[c][b - 1] - src[c][b - 1];
      for (let i = 0; i < 600 && b + i < n; i++) out[c][b + i] = src[c][b + i] + d * Math.exp(-i / 90);
    }
  }
}
/* the notes the page may play over a chord (StageAd.note: the room's taps and answers play along), low to high: chord tones
   only, so a run of them is an arpeggio and any two at once are in tune */
const playable = (name) => { const a = CH[name].arp; return [...new Set([...a, ...a.map((m) => m + 12)])].sort((x, y) => x - y).slice(0, 6); };
/* [[t, chord name], ...] -> [{at, chord, notes}], repeats merged */
const chordTable = (list) => list.filter(([, c], i) => !i || c !== list[i - 1][1]).map(([at, c]) => ({ at, chord: c, notes: playable(c) }));
/* an act: draw(C) writes it all, from 0 to past its loop (loop: [from, to]: what is written after `to` is never heard in the show,
   so it only fades); levels: see mix(); facts: {chords, hitAt, cutAt, marks, sync}; dry: only the facts, no audio */
function act({ dur, loop = null, seed, levels, chords, draw, master = {}, ...facts }, dry) {
  const info = { dur, ...(loop ? { loopStart: loop[0], loopEnd: loop[1] } : {}), chords: chordTable(chords), ...facts };
  if (dry) return info;
  const C = new Canvas(dur, seed);
  draw(C);
  const out = finish(C, { levels, fadeIn: 0.002, fadeOut: loop ? Math.min(2, dur - loop[1]) : 0.4, ...master });
  const ways = [...(loop ? [loop] : []), ...(facts.sync || []).map((y) => y.hold).filter(Boolean)].filter(([a, b], i, l) => l.findIndex(([c, d]) => a === c && b === d) === i);
  seams(out, ways);
  return { ...out, ...info };
}

/* ------------------------------------------------------------ open: the title step, one-shot */
export const OPEN_HIT = 8.0;
const OPEN_HOLE = 6.6, OPEN_OUT = 17.0;
export function renderOpen({ dry = false } = {}) {
  return act({ dur: 17.7, seed: 0x0be11, hitAt: OPEN_HIT, cutAt: OPEN_OUT, marks: { broken: 4.0, silence: [OPEN_HOLE, OPEN_HIT] },
    levels: [[0, 4, -26], [4, 6.6, -26], [8, 8.4, -12.5], [8.4, 11, -25], [11, 17, -25]], chords: [[0, "Dm"], [OPEN_HIT, "D5"], [9, "Dm"], [11, "Bb"], [13, "Gm"], [15, "Asus"]], draw(C) {
      /* 0 - 6.6: a room, a low D, and D A G F on the piano, a note a second. From 4.0 again, and the last note doesn't come */
      air(C, 0, OPEN_HOLE, 1, { fi: 0.5, fo: 0.05 });
      strings(C, 0, 6.5, [38, 50], { gain: 0.034, cutoff: 260, attack: 3, release: 0.2, voices: 5, detune: 5, spread: 0.6, vib: 0, open: 0.1, send: 0.5, tag: "drone" });
      keys(C, 0, [[0.5, [38, 50], 0.3], [0.5, 74, 0.4], [1.5, 81, 0.38], [2.5, 79, 0.36], [3.0, 77, 0.4]], { gain: 0.17, maxLen: 6, send: 0.7 });
      keys(C, 0, [[4.0, [38, 50], 0.32], [4.0, 74, 0.4], [5.0, 81, 0.38], [6.0, 79, 0.36]], { gain: 0.17, maxLen: 4, send: 0.7 });
      C.cut(OPEN_HOLE, OPEN_HIT, 0.03, 0.002, { fx: true });
      /* 8.0 THE HIT: the name. D, A and E: no third. It is short: the next sentence starts 0.2 s later, and has the rest of the act */
      blow(C, OPEN_HIT, 38, { w: 1.1 });
      keys(C, OPEN_HIT, [[0, [50, 57, 64], 0.5]], { gain: 0.11, maxLen: 5, send: 0.6 });
      [["D5", 8.1, 0.9], ["Dm", 9, 2], ["Bb", 11, 2], ["Gm", 13, 2], ["Asus", 15, 1.9]].forEach(([c, t, d], k) => bed(C, t, d, c, { g: 0.6, cutoff: 900, attack: k ? 0.8 : 0.3, hi: k > 2 ? 0.25 : 0 }));
      throb(C, 9, 17, (t) => (t < 11 ? 38 : t < 13 ? 34 : t < 15 ? 43 : 33), { gain: 0.06 });
      C.cut(OPEN_OUT + 0.3, 17.7, 0.3, 0);
    } }, dry);
}

/* ------------------------------------------------------------ day1: create .. family */
const D1 = { invite: 14, join: 20, mom: 22, family: 26, all: 30 };
export function renderDay1({ dry = false } = {}) {
  const seq = [["F", 0, 4], ["Bb", 4, 4], ["Gm", 8, 2], ["Csus", 10, 2], ["C", 12, 2], ["Dm", 14, 2], ["Bb", 16, 2], ["Csus", 18, 2], ["FA", 20, 2], ["Bb", 22, 2], ["C", 24, 2],
    ["Dm", 26, 2], ["Bb", 28, 2], ["F", 30, 2], ["CE", 32, 2], ["Dm", 34, 2], ["Bb", 36, 2], ["FA", 38, 2], ["Gm", 40, 2], ["C", 42, 2], ["Bb", 44, 2]];
  return act({ dur: 46.2, loop: [36, 44], seed: 0xda41, levels: [[0, 4, -24], [4, 14, -24.5], [14, 20, -24.5], [20, 22, -25.5], [22, 22.4, -15.5], [22.4, 26, -24], [26, 30, -24.5], [30, 32, -23], [32, 36, -22.5], [36, 44, -25, 1]], chords: seq.map(([c, t]) => [t, c]),
    marks: { invite: D1.invite, join: D1.join, mom: D1.mom, family: D1.family, all: D1.all },
    sync: [
      { on: "step:invite", at: D1.invite, hold: [6, 14], q: "beat" }, { on: "step:join", at: D1.join, hold: [16, 20], q: "beat" },
      { on: "tap:Join the party", at: D1.mom, hold: [20, 22], q: "now" }, { on: "step:family", at: D1.family, hold: [24, 26], q: "beat" },
    ], draw(C) {
      const roots = (t) => { const c = seq.filter(([, a]) => a <= t + 1e-6).pop()[0], r = CH[c].root; return r >= 46 ? r - 12 : r; };
      for (const [c, t, d] of seq) bed(C, t, d, c, { g: t >= 30 && t < 36 ? 0.75 : 0.6, cutoff: t < 14 ? 900 : t < 30 ? 1100 : 1500, attack: t ? 0.6 : 0.25, hi: t < 14 ? 0 : t < 30 ? 0.25 : 0.5 });
      /* 0: the piano, and the four notes in major */
      touch(C, 0, 41, 0.35);
      keys(C, 0, [...call(0, [0.5, 1.5, 2.5, 3], [0.36, 0.38, 0.34, 0.38]), [8, 74, 0.36], [9, 81, 0.38], [10, 79, 0.34], [11.5, 77, 0.34], [12, 76, 0.38]], { gain: 0.15 });
      throb(C, 4, 20, roots, { gain: 0.055, amp: pw([[4, 0.6], [8, 1]]) });
      /* 14: the link goes out; 20: a phone that waits; 22: one more has joined, a short soft blow */
      keys(C, 14, [[0, 74, 0.36], [1.5, 81, 0.36], [3, 79, 0.34], [4, 77, 0.36]], { gain: 0.14 });
      keys(C, 20, [[0, [45, 57], 0.32], [1, 79, 0.32]], { gain: 0.14 });
      blow(C, 22, 46, { w: 0.6, bright: 0.8 });
      keys(C, 22, [[0, [58, 65, 74], 0.44], [1, 81, 0.36], [2, 79, 0.34], [2.5, 77, 0.36]], { gain: 0.14 });
      throb(C, 22, 46, roots, { gain: 0.055 });
      /* 26: everybody else; 30: the count is complete: the chord opens, nothing is struck. The violas have the phrase when the sentence is over */
      keys(C, 26, [[0, [50, 62], 0.34], [2, [46, 65], 0.34], [4, [41, 53, 69], 0.4]], { gain: 0.15 });
      mel(C, 32, [[0, 67, 1], [1, 72, 1], [2, 69, 1.9]], { gain: 0.05, cutoff: 1900, pan: 0.15 });
      /* 36 - 44 (only when this step runs late): at rest */
      for (const t of [36, 44]) keys(C, t, t === 44 ? [[0, 74, 0.38]] : [[0, 74, 0.38], [1, 81, 0.38], [2, 79, 0.34], [2.5, 77, 0.38], [4, 74, 0.36], [5, 70, 0.34], [6, 72, 0.38]], { gain: 0.15 });
    } }, dry);
}

/* ------------------------------------------------------------ later: home .. reacts */
const LATER_WEEKS = [0, 1, 2, 3, 3.5], LATER_LAND = 4.0, LATER_PUSH = 14.0, LATER_POST = 24.0, LATER_FIRST = 26.5, LATER_REACTS = 28, LATER_DROP = 37, LATER_HUSH = 40; // five weeks on the beat (stage-world.js counts them there too)
const BREATH = 0.07; // the silence before a landing
/* 0 - 4: the photo flight. A short stroke for every week, all as loud as each other, the bass a step higher each time (D F G A C), over
   a steady pulse; a breath; the landing is a downbeat at 4.0 */
function flight(C) {
  const W = [...LATER_WEEKS, LATER_LAND], roots = [38, 41, 43, 45, 48], tops = [[62, 69], [65, 72], [67, 74], [69, 76], [72, 79]];
  roots.forEach((r, k) => {
    const a = W[k], b = W[k + 1];
    touch(C, a, r, 0.42);
    keys(C, a, [[0, tops[k], 0.4]], { gain: 0.12, maxLen: 2.5 });
    strings(C, a + 0.02, b - a - 0.04, [r + 12, ...tops[k]], { gain: 0.02, cutoff: 1100, attack: 0.15, release: 0.4, voices: 5, send: 0.5, tag: "pad" });
    throb(C, a, b, r >= 46 ? r - 12 : r, { every: E8, gain: 0.05, len: 0.12 });
  });
  C.cut(LATER_LAND - BREATH, LATER_LAND, 0.015, 0.002, { fx: true });
}
export function renderLater({ dry = false } = {}) {
  return act({ dur: 50.2, loop: [LATER_HUSH, 48], seed: 0x1a7e, levels: [[0, 3.9, -22.5], [4, 4.4, -12.5], [4.4, 8, -25], [8, 14, -24], [14, 19, -24.5], [19, 23.7, -23], [24, 24.4, -12], [24.4, 26.4, -24], [26.5, 26.9, -18], [26.9, 28, -24], [28, 32, -24], [32, 37, -22],
      [37, 40, -25], [40, 48, -27, 1]],
    chords: [[0, "Dm"], [1, "F"], [2, "Gm"], [3, "A"], [3.5, "C"], [4, "F"], [8, "Gm"], [10, "Bb"], [12, "Csus"], [14, "Dm"], [16, "CE"], [17, "F"], [18, "Gm"], [19, "Csus"], [24, "Bb"], [26.5, "F"],
      [28, "Dm"], [30, "Bb"], [32, "FA"], [34, "Gm"], [36, "Csus"], [37, "Bb"], [44, "FA"], [48, "Bb"]],
    marks: { weeks: LATER_WEEKS, land: LATER_LAND, push: LATER_PUSH, post: LATER_POST, first: LATER_FIRST, reacts: LATER_REACTS, drop: LATER_DROP, hush: LATER_HUSH },
    sync: [
      { on: "step:post", at: LATER_PUSH, hold: [10, 14], q: "beat" }, { on: "cue", at: LATER_POST, hold: [19, 23], q: "now" },
      { on: "step:reacts", at: LATER_REACTS, hold: [LATER_HUSH, 48], q: "beat" },
    ], draw(C) {
      flight(C);
      /* 4.0: the landing: one blow, and out of the way */
      blow(C, LATER_LAND, 41, { w: 1.05, notes: [41, 53, 60, 65] });
      keys(C, 4, [[0, [53, 60, 69, 77], 0.46]], { gain: 0.11, maxLen: 5, send: 0.6 });
      /* 4 - 14: held strings; the phrase, when the voice has finished, and it stops one note short */
      for (const [c, t, d] of [["F", 4.1, 3.9], ["Gm", 8, 2], ["Bb", 10, 2], ["Csus", 12, 2]]) bed(C, t, d, c, { g: 0.58, cutoff: 1000, attack: 0.7, hi: t < 8 ? 0 : 0.3 });
      keys(C, 0, [[8.75, 74, 0.36], [9.25, 81, 0.38], [10, 79, 0.34], [10.75, 74, 0.36], [11.75, 81, 0.38], [12.75, 79, 0.36]], { gain: 0.15, send: 0.7 });
      throb(C, 8, 14, (t) => (t < 10 ? 43 : t < 12 ? 34 : 36), { gain: 0.055 });
      /* 14 - 23: the push: an even pulse in eighths, a chord that changes and then stays; from 19 the first three notes go round on the piano.
         It doesn't grow by itself: the page opens its filter as the room taps */
      for (const [c, t, d] of [["Dm", 14, 2], ["CE", 16, 1], ["F", 17, 1], ["Gm", 18, 1], ["Csus", 19, 4.7]]) bed(C, t, d, c, { g: 0.6, cutoff: t < 19 ? 1100 : 1600, attack: 0.4, release: 0.8, hi: t < 19 ? 0.2 : 0.5 });
      throb(C, 14, 23.7, (t) => (t < 16 ? 38 : t < 17 ? 40 : t < 18 ? 41 : t < 19 ? 43 : 36), { gain: 0.06, every: E8, len: 0.14 });
      for (const t of [19, 20, 21, 22, 23]) keys(C, t, [[0, 74, 0.38], [0.5, 81, 0.36], [0.75, 79, 0.34]], { gain: 0.13, maxLen: 2, send: 0.5 });
      C.cut(23.7, LATER_POST, 0.015, 0.002, { fx: true }); // (the page makes its own silence from the finger to the tap)
      /* 24: the post: one blow, and the four notes, whole; 26.5: first place, a smaller one */
      blow(C, LATER_POST, 46, { w: 1.1, notes: [34, 46, 53, 58, 65] });
      bed(C, 24.05, 2.4, "Bb", { g: 0.7, cutoff: 1500, attack: 0.2, release: 0.8, hi: 0.4 });
      keys(C, 24, [[0, [58, 65, 74], 0.48], [1, 81, 0.4], [2, 79, 0.36], [2.25, 77, 0.38]], { gain: 0.13 });
      touch(C, LATER_FIRST, 41, 0.5);
      bed(C, LATER_FIRST, 1.5, "F", { g: 0.7, cutoff: 1600, attack: 0.2, release: 1.2, hi: 0.4 });
      throb(C, 24, 37, (t) => (t < 26.5 ? 34 : t < 28 ? 41 : t < 30 ? 38 : t < 32 ? 34 : t < 34 ? 33 : t < 36 ? 43 : 36), { gain: 0.06 });
      /* 28 - 37: the others react: the sentence first, then violas and violins pass the phrase on */
      for (const [c, t, d] of [["Dm", 28, 2], ["Bb", 30, 2], ["FA", 32, 2], ["Gm", 34, 2], ["Csus", 36, 1]]) bed(C, t, d, c, { g: 0.65, cutoff: 1300, attack: 0.5, release: 1, hi: 0.35 });
      keys(C, 28, [[0, [50, 62], 0.36], [2, [46, 58], 0.34]], { gain: 0.15 });
      mel(C, 32, [[0, 65, 1], [1, 72, 1], [2, 70, 0.5], [2.5, 69, 1.4]], { gain: 0.05, cutoff: 1800, pan: 0.2 });
      keys(C, 34, [[0, 74, 0.38], [1, 81, 0.38], [2, 79, 0.34]], { gain: 0.14 });
      /* 37: the pulse stops: violins, held, and the piano ends the phrase */
      strings(C, LATER_DROP, 3.1, [65, 69, 74], { gain: 0.03, cutoff: 1800, attack: 0.5, release: 1.5, voices: 6, detune: 8, spread: 0.95, vib: 5, send: 0.8, tag: "hi" });
      keys(C, LATER_DROP, [[0.5, 74, 0.36], [1, 81, 0.36], [1.75, 79, 0.34], [2.5, [65, 77], 0.38]], { gain: 0.16, maxLen: 6, send: 0.8 });
      /* 40 - 48: the same, for as long as the step lasts */
      for (const [t, n] of [[40, [65, 69, 74]], [44, [65, 69, 72]], [48, [65, 69, 74]]]) strings(C, t, 4, n, { gain: 0.03, cutoff: 1700, attack: 1.2, release: 1.6, voices: 6, detune: 8, spread: 0.95, vib: 5, send: 0.8, tag: "hi" });
      keys(C, 40, [[1, 74, 0.34], [3, 81, 0.34], [5, 79, 0.32], [7, 77, 0.34]], { gain: 0.14, send: 0.8 });
    } }, dry);
}

/* ------------------------------------------------------------ tension: void .. vote */
/* the questions: {from: the clock starts as the answers open, to: nine seconds later they close} in seconds of the act */
const PHOTO = 5.9, Q1 = { from: 8, to: 17 }, VOID = 22, VOTE = 27, JOE = 32, BALLOT = 34, Q2 = { from: 36.5, to: 45.5 }, SUBMIT = 48.7, VERDICT = 50;
/* a question is open: two chords that lean on each other over a low D, and a piano note every second beat. No clock and no climb: it can
   go round in its last four seconds for as long as it takes, and it stops, with a breath, when the answers are in */
function waiting(C, { from, to }) {
  const b = to - BREATH;
  strings(C, from - 0.1, b - from + 0.1, [38, 45], { gain: 0.045, cutoff: 360, attack: 1.2, release: 0.05, voices: 5, detune: 5, spread: 0.5, vib: 0, open: 0.1, send: 0.4, tag: "drone" });
  for (let t = to - 10, k = 0; t < b; t += 2, k++) { // ten seconds back from the end, so that the last four are whole
    const a = Math.max(t, from), d = Math.min(t + 2, b) - a;
    if (d < 0.6) continue;
    bed(C, a, d, k % 2 ? "Dm" : "GmD", { g: 0.5, cutoff: 900, attack: 0.7, release: t + 2 > b ? 0.05 : 1.2, bass: 0 });
    if (a === t) keys(C, t, [[0, k % 2 ? 62 : 67, 0.32], [1, k % 2 ? 69 : 65, 0.3]], { gain: 0.15, maxLen: 4, send: 0.7 });
  }
  C.cut(b, to, 0.015, 0.002, { fx: true });
}
export function renderTension({ dry = false } = {}) {
  return act({ dur: 62.2, loop: [56, 60], seed: 0x7e45, levels: [[0, 0.4, -18], [0.4, 5.9, -25], [5.95, 8, -38], [8, 16.9, -27], [17, 17.4, -19], [17.4, 21, -28], [21, 21.95, -28], [22, 22.4, -12.5], [22.4, 27, -26], [27, 32, -25.5], [32, 32.4, -22], [32.4, 36.5, -27],
      [36.5, 45.4, -27], [45.5, 45.9, -20], [45.9, 48.6, -28], [48.7, 49.65, -27], [50, 50.4, -11.5], [50.4, 51.4, -27], [51.4, 55, -33], [55, 60, -30, 1]],
    chords: [[0, "Dm"], [2.5, "GmD"], [5.9, "Dm"], [9, "GmD"], [11, "Dm"], [13, "GmD"], [15, "Dm"], [17, "Dm"], [22, "Dm"], [27, "Gm"], [29, "Bb"], [31, "Asus"], [32, "Dm"], [37.5, "GmD"], [39.5, "Dm"], [41.5, "GmD"], [43.5, "Dm"], [45.5, "Asus"], [VERDICT, "Dm"]],
    marks: { photo: PHOTO, ask: [Q1.from, Q2.from], answer: [Q1.to, Q2.to], void: VOID, minus: 23.5, vote: VOTE, joe: JOE, ballot: BALLOT, submit: SUBMIT, verdict: VERDICT },
    sync: [
      { on: "live:fake", at: Q1.from, q: "now" }, { on: "room:fake", at: Q1.to, hold: [13, Q1.to], q: "now" }, { on: "tap:Void", at: VOID, hold: [19, 21], q: "now" },
      { on: "step:vote", at: VOTE, hold: [25, 27], q: "beat" }, { on: "live:penalty", at: Q2.from, q: "now" }, { on: "room:penalty", at: Q2.to, hold: [41.5, Q2.to], q: "now" },
      { on: "tap:Submit ballot", delay: VERDICT - SUBMIT - 0.012, at: VERDICT, hold: [46.5, 48.5], q: "now" }, // the page starts a jump 12 ms after its event: the blow is 1.3 s after the tap
    ], draw(C) {
      const low = (t, d, g = 1, notes = [38, 45], at = 0.4, rel = 0.8) => strings(C, t, d, notes, { gain: 0.05 * g, cutoff: 360, attack: at, release: rel, voices: 5, detune: 5, spread: 0.5, vib: 0, open: 0.1, send: 0.45, tag: "drone" });
      /* 0 - 5.9: the rule and the claim: a D that stays, two chords, three notes */
      touch(C, 0, 38, 0.45);
      low(0, 5.9, 1, [38, 45], 0.1, 0.3);
      bed(C, 0, 2.5, "Dm", { g: 0.5, cutoff: 850, attack: 0.3, bass: 0 }); bed(C, 2.5, 3.3, "GmD", { g: 0.5, cutoff: 850, attack: 0.6, release: 0.3, bass: 0 });
      keys(C, 0, [[0, [50, 62], 0.38], [2.5, 67, 0.34], [5, 65, 0.3]], { gain: 0.15, send: 0.7 });
      /* 5.9: the photo, the whole screen. The score is gone; the room stays (the page turns even that down) */
      low(5.95, 2.2, 0.35, [38, 50], 0.5, 0.8);
      C.cut(PHOTO - 0.02, PHOTO + 0.03, 0.04, 0.5);
      air(C, 5.9, 8.4, 1.2, { fi: 0.2 });
      /* 8 - 17: real or fake? */
      waiting(C, Q1);
      /* 17: the answer: one low stroke, and then room for the words and the picture */
      touch(C, Q1.to, 38, 0.5);
      low(17, 5, 0.6, [38, 45], 0.8, 0.2); air(C, 17, 22, 1);
      C.cut(VOID - 0.05, VOID, 0.02, 0.002, { fx: true });
      /* 22: voided: one blow. 23.5: the points come off, a tap on the same D. Then the low D alone, under the words */
      blow(C, VOID, 38, { w: 1, notes: [38, 45, 50, 57] });
      touch(C, 23.5, 38, 0.3);
      low(22, 5.1, 0.8, [38, 45], 0.3, 0.6);
      bed(C, 22.6, 4.4, "Dm", { g: 0.4, cutoff: 800, attack: 1, release: 0.8, bass: 0 });
      /* 27: the vote: the piano, a chord every bar, strings under it */
      for (const [c, t, d] of [["Gm", 27, 2], ["Bb", 29, 2], ["Asus", 31, 1]]) bed(C, t, d, c, { g: 0.55, cutoff: 850, attack: 0.5, release: 0.8 });
      keys(C, 27, [[0, [43, 62], 0.36], [2, [46, 65], 0.34], [4, [45, 64], 0.34]], { gain: 0.16, send: 0.6 });
      /* 32: the options are up; 34: one ballot is left */
      keys(C, JOE, [[0, [38, 50, 57], 0.38]], { gain: 0.16, send: 0.6 });
      low(31.9, 4.7, 0.65, [38, 45], 0.4, 0.5);
      bed(C, 32, 4.5, "Dm", { g: 0.4, cutoff: 800, attack: 0.8, release: 0.6, bass: 0 });
      /* 36.5 - 45.5: the second question: exactly the first one again */
      waiting(C, Q2);
      /* 45.5: it is in. A low A, held */
      touch(C, Q2.to, 45, 0.45);
      low(45.5, 4.1, 0.7, [33, 45], 0.3, 0.1); air(C, 45.5, 49.6, 1);
      /* 48.7: the finger. The dominant joins, quietly; 49.65 nothing; 50 */
      strings(C, 48.6, 1.04, [52, 57, 62, 64], { gain: 0.03, cutoff: 900, attack: 0.5, release: 0.05, voices: 5, send: 0.5, tag: "pad" });
      C.cut(49.65, VERDICT, 0.015, 0.002, { fx: true });
      /* 50 THE RESULT: a stamp: short and dry. It is read in near silence over one low D */
      blow(C, VERDICT, 38, { w: 1.15, notes: [38, 45, 50, 57], send: 0.12 });
      low(50.3, 4.9, 0.5, [38, 45], 1.2, 0.8); air(C, 50.5, 62, 1);
      /* 55 -: only when the vote runs late */
      for (const t of [55, 56, 60]) low(t, t === 55 ? 1 : 4, 0.55, [38, 45], 0.6, 0.8);
      keys(C, 55, [[1, [50, 57], 0.3], [3, 62, 0.28], [5, [50, 57], 0.3]], { gain: 0.15, send: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ the release (what the three versions of the standings share) */
/* the reset: every score goes to zero and F major opens, softly: the phrase a third higher, F C B-flat A, so that it ends where it can begin again */
function reset(C, t, o = {}) {
  const { w = 0.4, g = 1 } = o;
  if (w) touch(C, t, 41, w);
  strings(C, t - 0.04, 2.1, [53, 60, 65, 69, 72], { gain: 0.045 * g, cutoff: 1500, attack: 0.4, release: 1.8, voices: 6, detune: 8, spread: 0.9, vib: 5, send: 0.7, tag: "pad" });
  strings(C, t - 0.04, 2.1, [41], { gain: 0.06 * g, cutoff: 480, attack: 0.3, release: 1.6, voices: 4, detune: 5, spread: 0.3, vib: 3, open: 0.25, send: 0.4, tag: "bass" });
  keys(C, t, [[0, [41, 53, 65, 77], 0.42], [1, 84, 0.38], [2, 82, 0.34], [2.5, 81, 0.38]], { gain: 0.15, maxLen: 6, send: 0.7 });
}
/* the board comes up: three chords, B-flat, C, D minor, over the pulse; 5.0: the top of it: F, and a tap */
function climbUp(C) {
  touch(C, 0, 46, 0.35);
  [["Bb", 0, 2], ["C", 2, 2], ["Dm", 4, 1]].forEach(([c, t, d]) => bed(C, t, d, c, { g: 0.6, cutoff: 1100, attack: 0.5, release: 0.8, hi: 0.25 }));
  throb(C, 0, 5, (t) => (t < 2 ? 34 : t < 4 ? 36 : 38), { gain: 0.055 });
  keys(C, 0, [[2, [48, 60], 0.32], [4, [50, 62], 0.34]], { gain: 0.14 });
  touch(C, 5, 41, 0.5);
  bed(C, 5, 1, "F", { g: 0.7, cutoff: 1500, attack: 0.1, release: 1, hi: 0.4 });
  keys(C, 5, [[0, [65, 72, 77], 0.4]], { gain: 0.13, maxLen: 4, send: 0.7 });
}
/* what follows a reset for as long as the step lasts: [loop from, to), four bars, at rest */
function restOf(C, from, end) {
  const seq = [["Bb", 0], ["FA", 2], ["Gm", 4], ["Csus", 6]], n = [[0, 74, 0.36], [1, 81, 0.36], [2, 79, 0.34], [2.5, 77, 0.36], [5, 74, 0.34], [6, 72, 0.36]];
  for (let t = from; t < end; t += 8) { for (const [c, a] of seq) if (t + a < end) bed(C, t + a, 2, c, { g: 0.6, cutoff: 1100, attack: 0.6, hi: 0.3 }); keys(C, t, n.filter(([a]) => t + a < end - 0.5), { gain: 0.15, send: 0.7 }); }
  throb(C, from, end - 0.5, (t) => [34, 33, 43, 36][Math.floor(((t - from) % 8) / 2 + 1e-6)], { gain: 0.055 });
}

/* ------------------------------------------------------------ resolve: standings, the room has a last place */
const DARK = 6.0, DARK_END = 7.2, LIT = 8.6, RESET = 12.4;
export function renderResolve({ dry = false } = {}) {
  return act({ dur: 26.2, loop: [16, 24], seed: 0x2e50, levels: [[0, 5, -24.5], [5, 5.4, -19], [5.4, 6, -23], [7.2, 8.5, -42], [8.6, 12.3, -32], [12.4, 14, -24], [14, 16, -24], [16, 24, -25, 1]], hitAt: LIT, marks: { winner: 5, land: DARK, dark: DARK, silence: [DARK, DARK_END], lit: LIT, lift: RESET, reset: RESET },
    chords: [[0, "Bb"], [2, "C"], [4, "Dm"], [5, "F"], [DARK, "Dm"], [RESET, "F"], [14, "Csus"], [16, "Bb"], [18, "FA"], [20, "Gm"], [22, "Csus"], [24, "Bb"]], draw(C) {
      climbUp(C);
      C.cut(DARK, DARK_END, 0.03, 0.02, { fx: true });
      /* 7.2 - 12.4: black, and only the sound of the room. 8.6: one phone lights up: a switch; then three notes on the piano, far apart */
      air(C, DARK_END, 16, 1, { fi: 1 });
      C.add(LIT, clickBuf(C), null, { bus: "fx", gain: 0.3, send: 0.5, tag: "click" });
      strings(C, LIT + 0.3, 3.4, [50, 57], { gain: 0.022, cutoff: 700, attack: 1.6, release: 0.9, voices: 5, vib: 3, send: 0.7, tag: "pad" });
      keys(C, 0, [[9.5, 62, 0.34], [10.5, 69, 0.32], [11.5, 67, 0.32]], { gain: 0.17, maxLen: 6, send: 0.8 }); // D, A, G ...
      /* 12.4: the reset */
      reset(C, RESET, { w: 0.3 });
      bed(C, 14.5, 1.5, "Csus", { g: 0.6, cutoff: 1100, attack: 0.8, hi: 0.3 });
      restOf(C, 16, 26);
    } }, dry);
}

/* ------------------------------------------------------------ resolve-few: standings, one to four phones: the board and the reset */
const RESET_FEW = 6.8;
export function renderResolveFew({ dry = false } = {}) {
  return act({ dur: 20.2, loop: [10, 18], seed: 0x2e51, levels: [[0, 5, -24.5], [5, 5.4, -19], [5.4, 6.7, -24.5], [6.8, 8.5, -24], [8.5, 10, -24], [10, 18, -25, 1]], marks: { winner: 5, land: RESET_FEW, lift: RESET_FEW, reset: RESET_FEW },
    chords: [[0, "Bb"], [2, "C"], [4, "Dm"], [5, "F"], [8.5, "Csus"], [10, "Bb"], [12, "FA"], [14, "Gm"], [16, "Csus"], [18, "Bb"]], draw(C) {
      climbUp(C);
      reset(C, RESET_FEW, { w: 0.3 });
      bed(C, 8.5, 1.5, "Csus", { g: 0.6, cutoff: 1100, attack: 0.7, hi: 0.3 });
      restOf(C, 10, 20);
    } }, dry);
}

/* ------------------------------------------------------------ resolve-none: standings, nobody follows: the number on the screen falls to 0 at 2.0 */
const ZERO = 2.0;
export function renderResolveNone({ dry = false } = {}) {
  return act({ dur: 20.2, loop: [10, 18], seed: 0x2e52, levels: [[0, 1.9, -25], [2, 2.4, -14], [2.4, 6, -24.5], [6, 10, -24], [10, 18, -25, 1]], hitAt: ZERO, marks: { land: ZERO, lift: ZERO, reset: ZERO },
    chords: [[0, "Dm"], [ZERO, "F"], [4, "Bb"], [6, "Gm"], [8, "Csus"], [10, "Bb"], [12, "FA"], [14, "Gm"], [16, "Csus"], [18, "Bb"]], draw(C) {
      bed(C, 0, 1.9, "Dm", { g: 0.55, cutoff: 900, attack: 0.4, release: 0.1 });
      keys(C, 0, [[0, [50, 62], 0.34], [1, 69, 0.32]], { gain: 0.16, send: 0.7 });
      C.cut(ZERO - 0.05, ZERO, 0.02, 0.002, { fx: true });
      /* 2.0: zero: one blow, and the reset's phrase under the sentence */
      blow(C, ZERO, 41, { w: 0.8, notes: [41, 53, 60, 65] });
      reset(C, ZERO, { w: 0 });
      for (const [c, t] of [["Bb", 4], ["Gm", 6], ["Csus", 8]]) bed(C, t, 2, c, { g: 0.6, cutoff: 1100, attack: 0.6, hi: 0.3 });
      throb(C, 4, 10, (t) => (t < 6 ? 34 : t < 8 ? 43 : 36), { gain: 0.055 });
      restOf(C, 10, 20);
    } }, dry);
}

/* ------------------------------------------------------------ finale: what is planned, and the end; one-shot */
export const FINALE_CUT = 7.5, FINALE_HIT = 12.5;
export function renderFinale({ dry = false } = {}) {
  return act({ dur: 24, seed: 0xf1a1e, levels: [[0, 0.4, -19], [0.4, 7.5, -24.5], [12.5, 12.9, -12], [12.9, 15, -22], [15, 18, -25], [18, 20.5, -24], [20.5, 24, -28, 2]], hitAt: FINALE_HIT, cutAt: FINALE_CUT, marks: { silence: [FINALE_CUT, FINALE_HIT], end: FINALE_HIT, last: 18 },
    master: { fadeOut: 3 },
    chords: [[0, "Dm"], [2, "Bb"], [4, "Gm"], [6, "Asus"], [FINALE_HIT, "D"]], draw(C) {
      /* 0 - 7.5: four chords and the pulse under a list that is read out; it is cut, not built up */
      touch(C, 0, 38, 0.45);
      [["Dm", 0, 2], ["Bb", 2, 2], ["Gm", 4, 2], ["Asus", 6, 1.6]].forEach(([c, t, d]) => bed(C, t, d, c, { g: 0.6, cutoff: 1100, attack: 0.5, release: 0.8, hi: 0.3 }));
      throb(C, 0, 7.5, (t) => (t < 2 ? 38 : t < 4 ? 34 : t < 6 ? 43 : 33), { gain: 0.06 });
      keys(C, 0, [[0, [50, 62], 0.36], [2, [46, 65], 0.34], [4, [43, 62], 0.34], [6, [45, 64], 0.34]], { gain: 0.15 });
      C.cut(FINALE_CUT, FINALE_HIT, 0.012, 0.002, { fx: true });
      /* 12.5 THE END: the last short blow, on D major, while the receipt prints */
      blow(C, FINALE_HIT, 38, { w: 1.15, notes: [38, 45, 50, 57, 62] });
      keys(C, FINALE_HIT, [[0, [50, 57, 62, 66, 74], 0.48]], { gain: 0.12, maxLen: 8, send: 0.7 });
      bed(C, FINALE_HIT + 0.1, 2.2, "D", { g: 0.7, cutoff: 1300, attack: 0.3, release: 2.5, hi: 0.3 });
      /* 15 - 18: the piano, alone: D, A, G, and the note that was missing: F sharp. It rings to 24 */
      keys(C, 15, [[0, 74, 0.4], [1, 81, 0.4], [2, 79, 0.36], [3, [38, 50, 57, 66, 78], 0.42]], { gain: 0.18, maxLen: 8, send: 0.8 });
      strings(C, 17.6, 3, [50, 57, 62, 66], { gain: 0.034, cutoff: 1200, attack: 1.6, release: 3, voices: 6, detune: 7, spread: 0.9, vib: 4, send: 0.8, tag: "pad" });
    } }, dry);
}

/* ------------------------------------------------------------ the sound effects */
export function renderHit() { // the blow, for when the act has none of its own there, 2 s
  const C = new Canvas(2.0, 0x417);
  blow(C, 0, 38, { w: 1 });
  return finish(C, { peak: 0.7, fadeIn: 0, fadeOut: 0.8, revFx: { rt60: 1.6 }, revMus: { rt60: 1.6 } });
}
export function renderLift() { // a soft chord, 3 s: A, D and E, so it sits on every chord of the acts
  const C = new Canvas(3.0, 0x11f7);
  strings(C, 0, 0.8, [57, 62, 69, 76], { bus: "fx", gain: 0.06, attack: 0.5, release: 1.8, cutoff: 1500, voices: 6, detune: 8, spread: 0.9, vib: 4, vibDelay: 0.2, send: 0.7, tag: "lift" });
  piano(C, 0.25, 69, { bus: "fx", vel: 0.38, gain: 0.14, maxLen: 2.6, send: 0.7, tag: "lift" });
  return finish(C, { peak: 0.15, fadeIn: 0, fadeOut: 0.8, revFx: { rt60: 2.4, damp: 3600 } });
}
export function renderRise() { // 2.06 s. No riser: a low chord that breathes in and out again, fullest in the middle, gone at the end
  const C = new Canvas(2.06, 0x415e);
  strings(C, 0, 1.0, [50, 57, 62], { bus: "fx", gain: 0.06, attack: 0.95, release: 1.0, cutoff: 800, voices: 5, detune: 6, spread: 0.8, vib: 3, send: 0.4, tag: "rise" });
  return finish(C, { peak: 0.12, fadeIn: 0, fadeOut: 0.4, revFx: { rt60: 1.5 } });
}

/* "your turn": one soft struck note, 330 Hz and its octave, gone in half a second; always this one, so the room learns it. Level: 8 dB
   under the voice (-18 LUFS) as the page plays it (its effects bus is at 0.9) */
export function renderTurn() {
  const C = new Canvas(1.1, 0x330), n = Math.round(0.95 * SR), x = new Float32Array(n), k = 1 - Math.exp((-TAU * 900) / SR);
  let y = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    y += k * (C.s() - y); // the felt
    x[i] = (Math.sin(TAU * 330 * t) * Math.exp(-t / 0.17) + 0.42 * Math.sin(TAU * 660 * t) * Math.exp(-t / 0.12) + 0.05 * Math.sin(TAU * 1320 * t) * Math.exp(-t / 0.03) + 0.5 * y * Math.exp(-t / 0.006)) * (1 - Math.exp(-t / 0.0025)) * Math.min(1, (n - i) / 4000);
  }
  C.add(0, x, null, { bus: "fx", gain: 0.3, send: 0.16 });
  return finish(C, { tone: false, loud: [0, 0.4, -25.1], drive: 0.4, fadeIn: 0, fadeOut: 0.12, revFx: { rt60: 0.7, damp: 3600, size: 0.6, hp: 220 } });
}

export function renderClick() {
  const C = new Canvas(1.4, 0xc11c);
  C.add(0, clickBuf(C), null, { bus: "fx", gain: 0.5, send: 0.8, tag: "click" });
  return finish(C, { tone: false, peak: 0.16, fadeIn: 0, fadeOut: 0.5, drive: 0.4, revFx: { rt60: 2.2, damp: 3600, size: 1.2, hp: 200 } });
}

/* a sheet of heavy paper slapped flat on a desk: the slap (the air pushed out from under it, in a few uneven breaths), the desk (wood,
   130 to 520 Hz: the part that hits), and the sheet settling. For the verdict and for the end card, on top of the act's own blow */
export function renderPaper() {
  const C = new Canvas(1.1, 0x9a9e), n = Math.round(0.95 * SR), L = new Float32Array(n), R = new Float32Array(n);
  const bl = new SVF(1500, 0.7), br = new SVF(1500, 0.7), hl = new SVF(380, 0.7), hr = new SVF(380, 0.7), rl = new SVF(1900, 0.8), rr = new SVF(1900, 0.8);
  const puffs = [[0, 1, 0.009], [0.011, 0.6, 0.012], [0.027, 0.42, 0.016], [0.052, 0.2, 0.02]], ph = [0, 0, 0, 0, 0];
  let sw = 0, sT = 0, sV = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let e = 0;
    for (const [a, g, d] of puffs) if (t >= a) e += g * Math.min(1, (t - a) / 0.0007) * Math.exp(-(t - a) / d);
    const fc = 900 + 3600 * Math.exp(-t / 0.02);
    if (i % 16 === 0) { bl.set(fc); br.set(fc); }
    if (i % 260 === 0) sT = Math.pow(C.r(), 3); // the rustle: uneven, and dying away
    sV += 0.004 * (sT - sV); sw = t > 0.07 ? sV * 0.3 * Math.exp(-(t - 0.07) / 0.14) * Math.min(1, (t - 0.07) / 0.03) : 0;
    let w = 0;
    [[131, 0.9, 0.09], [217, 1, 0.075], [305, 0.8, 0.055], [398, 0.6, 0.042], [521, 0.4, 0.03]].forEach(([f, g, d], k) => { ph[k] += (f * (1 + 0.15 * Math.exp(-t / 0.008))) / SR; w += g * Math.sin(TAU * ph[k]) * Math.exp(-t / d); });
    w *= (1 - Math.exp(-t / 0.0008)) * 0.34;
    const u = Math.min(1, (n - i) / 3000);
    L[i] = (hl.hp(bl.lp(C.s())) * e * 0.95 + w + rl.lp(C.s()) * sw) * u; R[i] = (hr.hp(br.lp(C.s())) * e * 0.95 + w + rr.lp(C.s()) * sw) * u;
  }
  C.add(0, L, R, { bus: "fx", gain: 0.5, send: 0.2, tag: "paper" });
  return finish(C, { tone: false, peak: 0.6, fadeIn: 0, fadeOut: 0.25, drive: 0.6, revFx: { rt60: 0.6, damp: 4200, size: 0.6, hp: 180 } });
}

/* one note the page plays, pitched by playbackRate from MIDI 62 (2 ** ((midi - root) / 12)): a felt piano with a plucked edge,
   dry enough and short enough that ten a second stay clear, with a little room of its own */
export const NOTE_ROOT = 62;
export function renderNote() {
  const C = new Canvas(1.2, 0x407e);
  C.add(0, pianoBuf(C, NOTE_ROOT, { vel: 0.5, tone: 2.2, decay: 0.3, maxLen: 1.2 }), null, { bus: "fx", gain: 1, send: 0.28 });
  // the pluck: an octave, a twelfth and a high partial that are gone in a tenth of a second, so it speaks at once over the score
  const n = Math.round(0.5 * SR), x = new Float32Array(n), f = mtof(NOTE_ROOT);
  for (let i = 0; i < n; i++) { const t = i / SR; x[i] = (Math.sin(TAU * 2 * f * t) * Math.exp(-t / 0.09) + 0.5 * Math.sin(TAU * 3.004 * f * t) * Math.exp(-t / 0.06) + 0.34 * Math.sin(TAU * 6.02 * f * t) * Math.exp(-t / 0.03)) * Math.min(1, t / 0.0025) * Math.min(1, (n - i) / 2000); }
  C.add(0, x, null, { bus: "fx", gain: 0.26, send: 0.35 });
  return { ...finish(C, { tone: false, peak: 0.4, fadeIn: 0, fadeOut: 0.35, drive: 0.5, revFx: { rt60: 0.8, damp: 4200, size: 0.6, hp: 180 } }), root: NOTE_ROOT };
}
/* the receipt, printing: a thermal printer, close up. A stepper motor pulls the paper line by line (a line every sixteenth
   of the score, 0.125 s): each line is a short run of steps that spins up, holds and stops, and every step knocks the
   plastic a little differently; under it the paper hisses; then the last feed, the blade, and the paper is free. The motor
   runs at D, F sharp and A (294, 370, 440 steps a second), so it hums inside the score's last chord.
   lines: when each line starts; cutAt: the blade */
export function renderPrint() {
  const LINES = 13, FEED = LINES * S16, CUT = FEED + 0.315, DUR = 2.25, C = new Canvas(DUR, 0x9417), n = C.n, r = () => C.r(), lines = [];
  const x = new Float32Array(n), paper = new Float32Array(n), speed = new Float32Array(n), knock = new Float32Array(n);
  const blank = new Set([3, 10]); // an empty line runs a little faster and lighter: the header, the items, the total
  const run = (t0, len, top, g) => { // steps from t0 for len seconds, up to `top` steps a second
    let t = t0, k = 0;
    while (t < t0 + len) {
      const u = (t - t0) / len, v = top * Math.min(1, 0.35 + (t - t0) / 0.018) * (u > 0.86 ? 1 - 2.6 * (u - 0.86) : 1);
      const i0 = Math.round(t * SR), a = g * (k % 2 ? 0.72 : 1) * (k % 4 === 2 ? 0.86 : 1) * (0.9 + 0.2 * r()), w = Math.round(0.0005 * SR);
      for (let i = 0; i < w * 3 && i0 + i < n; i++) x[i0 + i] += a * (i < w ? 1 : -0.5) * (0.85 + 0.3 * r()); // the step's kick, through the case below
      for (let i = 0; i < 90 && i0 + i < n; i++) knock[i0 + i] += a * C.s() * Math.exp(-i / 22); // and the click of the gear, as it is
      for (let i = i0; i < i0 + SR / v && i < n; i++) speed[i] = g;
      t += (1 / v) * (1 + 0.05 * C.s()); k++; // never quite even
    }
  };
  for (let k = 0; k < LINES; k++) { const t = k * S16; lines.push(+t.toFixed(3)); run(t, blank.has(k) ? 0.085 : 0.108, blank.has(k) ? 370 : 293.7, blank.has(k) ? 0.7 : 0.94 + 0.12 * r()); }
  run(FEED, 0.24, 440, 0.85); // the last of the paper, in one go
  // the case: the steps ring a few plastic and metal modes; a low body so that it sits close, not thin
  const out = new Float32Array(n);
  for (const [f, q, g] of [[165, 1.2, 1.3], [330, 1.4, 0.8], [640, 2.6, 0.8], [1130, 4, 0.75], [1870, 5, 0.6], [2900, 5, 0.42], [4300, 4, 0.22]]) {
    const y = x.slice(), w = (TAU * f) / SR, al = Math.sin(w) / (2 * q), a0 = 1 + al, b0 = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0; // band-pass, 0 dB at its peak
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) { const v = y[i], o = b0 * (v - x2) - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; out[i] += o * g * Math.sqrt(q); }
  }
  // the paper: a dry hiss that follows the motor, rougher with every step
  const h = new SVF(2600, 0.7), l = new SVF(7200, 0.7);
  let sp = 0;
  for (let i = 0; i < n; i++) { sp += 0.0015 * (speed[i] - sp); paper[i] = l.lp(h.hp(C.s())) * sp * (0.75 + 0.25 * Math.sin((TAU * 146.8 * i) / SR)); }
  // the blade: its motor's short growl, the snap, the paper springing back
  const cut = new Float32Array(Math.round(0.28 * SR)), cl = new SVF(3400, 1.2), ch = new SVF(700, 0.8);
  for (let i = 0; i < cut.length; i++) {
    const t = i / SR, growl = t < 0.07 ? Math.sign(Math.sin(TAU * 148 * t)) * 0.16 * Math.sin((Math.PI * t) / 0.07) : 0, s = t - 0.07;
    const snap = s >= 0 ? (C.s() * Math.exp(-s / 0.004) + 0.8 * Math.sin(TAU * 320 * s) * Math.exp(-s / 0.018) + 0.35 * Math.sin(TAU * 1480 * s) * Math.exp(-s / 0.01)) : 0;
    const back = t > 0.12 ? C.s() * 0.10 * Math.exp(-(t - 0.12) / 0.045) : 0;
    cut[i] = ch.hp(cl.lp(growl + snap + back)) * 0.8 + (s >= 0 ? 0.5 * Math.sin(TAU * 210 * s) * Math.exp(-s / 0.022) : 0);
  }
  const pk = out.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  for (let i = 0; i < n; i++) out[i] = out[i] / pk + 0.34 * paper[i] + 0.2 * knock[i];
  const t0 = Math.round(0.002 * SR);
  for (let i = 0; i < t0; i++) out[i] *= i / t0;
  C.add(0, out, null, { bus: "fx", gain: 0.6, pan: 0.04, send: 0.1 });
  C.add(CUT - 0.07, cut, null, { bus: "fx", gain: 0.85, pan: -0.06, send: 0.16 });
  return { ...finish(C, { tone: false, peak: 0.34, fadeIn: 0, fadeOut: 0.12, drive: 0.6, revFx: { rt60: 0.45, damp: 5200, size: 0.4, predelay: 0.004, hp: 200 } }), lines, cutAt: +CUT.toFixed(3) };
}

/* the acts, in show order; the stage page reads them from ad.json's music.acts. ACTS.<name>({dry: true}) = the act's facts
   (dur, loop points, hit, cut, chords, marks, sync) without rendering it */
export const ACTS = {
  open: renderOpen, day1: renderDay1, later: renderLater, tension: renderTension,
  resolve: renderResolve, "resolve-few": renderResolveFew, "resolve-none": renderResolveNone, finale: renderFinale,
};

export const SFX = { hit: renderHit, lift: renderLift, rise: renderRise, note: renderNote, turn: renderTurn, paper: renderPaper, click: renderClick, print: renderPrint };

/* ------------------------------------------------------------ the film's instruments (npm run demo:record: 240 s, no voice, somebody talks over it live)
   Another piece than the show's acts above: D major, light drums, a bass that a laptop can play (its overtones at 100-300 Hz carry it), muted
   plucks, pads, a piano. The presenter's band, 300 Hz to 3 kHz, is kept thin by how things are written (pads low, tops high, short plucks) and
   by a dip on the music bus. THE PHRASE: B D A F#, on 3 + 3 + 2 eighths, the last note on the next bar. In the opening it is heard whole and then
   without its last note; the fake photo ends it on a wrong one (F natural); it comes back whole with the post, and closes the film. */
class Film extends Canvas { // two more buses: the kit, and the bass (which steps back for a moment under every kick, like the music)
  constructor(sec, seed) {
    super(sec, seed);
    for (const b of ["kit", "kitSend", "low", "lowSend"]) this.bus[b] = [new Float32Array(this.n), new Float32Array(this.n)];
    this.kicks = [];
    this.dot = 0.375; // the echo: a dotted eighth
  }
}
/* root: the bass; pad: low and open; top: far above the presenter; plk: the plucks' four notes */
const FC = {
  D: { root: 38, pad: [50, 57, 62, 64], top: [78, 81], plk: [69, 74, 76, 78] },
  DF: { root: 42, fifth: 8, pad: [50, 57, 62, 64], top: [78, 81], plk: [69, 74, 76, 78] },
  G: { root: 43, pad: [50, 55, 59, 66], top: [78, 81], plk: [71, 74, 78, 79] },
  A: { root: 45, pad: [52, 57, 59, 64], top: [76, 81], plk: [69, 73, 76, 71] },
  Asus: { root: 45, pad: [52, 57, 62, 64], top: [76, 81], plk: [69, 74, 76, 71] },
  Bm: { root: 47, pad: [54, 59, 62, 69], top: [78, 81], plk: [71, 74, 78, 81] },
  Em: { root: 40, pad: [52, 59, 62, 67], top: [78, 83], plk: [71, 74, 76, 79] },
  Fm: { root: 42, pad: [54, 57, 61, 64], top: [76, 81], plk: [69, 73, 76, 78] },
  CB: { root: 35, pad: [47, 52, 60, 67], top: [79, 84], plk: [67, 71, 72, 76] },    // C over B: the fake
  Bq: { root: 35, pad: [47, 54, 59, 61], top: [78, 85], plk: [66, 71, 73, 78] },    // B with its second, no third: the vote
  Fs: { root: 42, pad: [49, 54, 58, 61], top: [78, 82], plk: [66, 70, 73, 78] },    // F sharp major: the question
};
const PHRASE = [[0, 71], [1.5, 74], [3, 81], [4, 78]], ANSWER = [[0, 71], [1.5, 74], [3, 83], [4, 81]], OPENEND = [[0, 71], [1.5, 74], [3, 81], [4, 76]], CLOSE = [[0, 79], [1.5, 78], [3, 76], [4, 74]]; // in beats

function fKick(C, t, v = 1) {
  const n = Math.round(0.4 * SR), x = new Float32Array(n), nd = Math.tanh(2.2);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const s = i / SR;
    ph += (49 + 135 * Math.exp(-s / 0.014) + 46 * Math.exp(-s / 0.055)) / SR;
    x[i] = ((Math.tanh(2.2 * Math.sin(TAU * ph)) / nd) * Math.exp(-s / 0.1) + 0.22 * Math.sin(TAU * 1700 * s) * Math.exp(-s / 0.0022) + 0.2 * C.s() * Math.exp(-s / 0.0016)) * Math.min(1, s / 0.0006) * Math.min(1, (n - i) / 2000);
  }
  C.add(t, x, null, { bus: "kit", gain: 0.42 * v, send: 0.04, tag: "kick" });
  C.kicks.push([t, v]);
}
function fSnap(C, t, v = 1) { // fingers and a brush on a small drum: short, a little wide
  const n = Math.round(0.3 * SR), L = new Float32Array(n), R = new Float32Array(n), bl = new SVF(2300, 0.9), br = new SVF(2600, 0.9), hl = new SVF(900, 0.7), hr = new SVF(900, 0.7);
  for (let i = 0; i < n; i++) {
    const s = i / SR;
    let e = 0.5 * Math.exp(-s / 0.055);
    for (const [a, g] of [[0, 0.5], [0.0085, 0.7], [0.0175, 1]]) if (s >= a) e += g * Math.exp(-(s - a) / 0.0045);
    bl.tick(C.s()); br.tick(C.s());
    const b = (0.4 * Math.sin(TAU * 192 * s) + 0.22 * Math.sin(TAU * 291 * s)) * Math.exp(-s / 0.045), u = Math.min(1, s / 0.0005) * Math.min(1, (n - i) / 2000);
    L[i] = (hl.hp(bl.v1) * e + b) * u; R[i] = (hr.hp(br.v1) * e + b) * u;
  }
  C.add(t, L, R, { bus: "kit", gain: 0.27 * v, send: 0.4, tag: "snap" });
}
function fShake(C, t, v = 1, { pan = 0.25, att = 0.012, dec = 0.028, fc = 5600, g = 0.15, tag = "shaker" } = {}) { // also the hats: att 0.001
  const n = Math.round((att + dec * 6) * SR), x = new Float32Array(n), h = new SVF(fc, 0.8), h2 = new SVF(fc * 0.8, 0.7);
  for (let i = 0; i < n; i++) { const s = i / SR; x[i] = h2.hp(h.hp(C.s())) * (s < att ? Math.pow(s / att, 1.6) : Math.exp(-(s - att) / dec)) * Math.min(1, (n - i) / 300); }
  C.add(t, x, null, { bus: "kit", gain: g * v, pan, send: 0.1, tag });
}
const fHat = (C, t, v = 1, dec = 0.022) => fShake(C, t, v, { pan: -0.3, att: 0.0008, dec, fc: 6400, g: 0.14, tag: "hat" });
const fTock = (C, t, v = 1, f = 420, pan = -0.15) => { // a knuckle on wood
  const n = Math.round(0.12 * SR), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const s = i / SR; x[i] = (Math.sin(TAU * f * s) * Math.exp(-s / 0.016) + 0.5 * Math.sin(TAU * f * 2.71 * s) * Math.exp(-s / 0.006) + 0.25 * C.s() * Math.exp(-s / 0.0015)) * Math.min(1, s / 0.0005) * Math.min(1, (n - i) / 500); }
  C.add(t, x, null, { bus: "kit", gain: 0.13 * v, pan, send: 0.5, tag: "tock" });
};
function fSplash(C, t, v = 1, dec = 0.55) { // air after a hit: a soft, dark cymbal
  const n = Math.round(dec * 5 * SR), L = new Float32Array(n), R = new Float32Array(n), a = new SVF(5200, 0.6), b = new SVF(5600, 0.6), c = new SVF(11000, 0.6), d = new SVF(11000, 0.6);
  for (let i = 0; i < n; i++) { const s = i / SR, e = (1 - Math.exp(-s / 0.004)) * (0.6 * Math.exp(-s / (dec * 0.25)) + 0.4 * Math.exp(-s / dec)) * Math.min(1, (n - i) / 4000); L[i] = c.lp(a.hp(C.s())) * e; R[i] = d.lp(b.hp(C.s())) * e; }
  C.add(t, L, R, { bus: "kit", gain: 0.17 * v, send: 0.4, tag: "splash" });
}
/* the bass: a sine driven into its third harmonic, harder at the start of a note; LP so that it stays round */
function fBass(C, t, midi, len, o = {}) {
  const { v = 1, drive = 1, rel = 0.05 } = o, f = mtof(midi), n = Math.ceil((len + rel) * SR), x = new Float32Array(n), lp = new SVF(1000, 0.7);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const s = i / SR, e = Math.min(1, s / 0.005) * (0.66 + 0.34 * Math.exp(-s / 0.14)) * (s > len ? Math.max(0, 1 - (s - len) / rel) : 1), d = (1.1 + 1.9 * Math.exp(-s / 0.11)) * drive;
    ph += f / SR; if (ph >= 1) ph -= 1;
    x[i] = lp.lp(0.8 * Math.tanh(d * Math.sin(TAU * ph)) / Math.tanh(Math.max(1, d)) + 0.44 * Math.sin(2 * TAU * ph)) * e;
  }
  C.add(t, x, null, { bus: "low", gain: 0.2 * v, tag: "bass" });
}
/* decaying sines, struck: the plucks (muted, wooden) and the glass (high, rings) */
function struck(C, t, midi, parts, { v = 0.5, gain, att, pan, send, len, click = 0, tag, bus = "mus", echo = 0 }) {
  const f = mtof(midi), n = Math.round(len * SR), L = new Float32Array(n), R = new Float32Array(n), k = Math.pow(440 / f, 0.4);
  parts.forEach(([r, a, d], j) => {
    if (f * r > 14000) return;
    for (const [O, c] of [[L, -1.6], [R, 1.6]]) {
      const w = (TAU * f * r * Math.pow(2, (c + C.s()) / 1200)) / SR, g = a * Math.pow(v * 1.6, j * 0.35), q = Math.exp(-1 / (d * k * SR)), cr = q * Math.cos(w), sr = q * Math.sin(w), m = Math.min(n, Math.ceil(d * k * 7 * SR));
      let re = 1, im = 0;
      for (let i = 0; i < m; i++) { const z = re * cr - im * sr; im = re * sr + im * cr; re = z; O[i] += g * im; }
    }
  });
  const A = Math.round(att * SR), F = Math.round(0.02 * SR);
  for (let i = 0; i < A; i++) { L[i] *= i / A; R[i] *= i / A; }
  if (click) for (let i = 0; i < 300; i++) { const z = click * C.s() * Math.exp(-i / 60); L[i] += z; R[i] += z; }
  for (let i = n - F; i < n; i++) { L[i] *= (n - i) / F; R[i] *= (n - i) / F; }
  const gl = panL(pan) * Math.SQRT2, gr = panR(pan) * Math.SQRT2;
  for (let i = 0; i < n; i++) { L[i] *= gl; R[i] *= gr; }
  C.add(t, L, R, { bus, gain: gain * v, send, tag });
  if (echo) { C.add(t + C.dot, R, L, { bus, gain: gain * v * echo, send: send * 1.4, tag: "echo" }); C.add(t + 2 * C.dot, L, R, { bus, gain: gain * v * echo * 0.32, send: send * 1.4, tag: "echo" }); } // from the other side each time
}
const fPluck = (C, t, midi, o = {}) => struck(C, t, midi, [[1, 1, 0.17 * (o.ring || 1)], [2, 0.5, 0.1 * (o.ring || 1)], [3.01, 0.34, 0.07], [4.9, 0.36, 0.04], [7.1, 0.3, 0.022], [10.3, 0.2, 0.012]], { v: 0.5, gain: 0.16, att: 0.0015, pan: 0, send: 0.35, len: 0.9, click: 0.06, tag: "pluck", echo: 0.24, ...o });
const fGlass = (C, t, midi, o = {}) => struck(C, t, midi, [[1, 1, 0.8], [2, 0.22, 0.45], [2.76, 0.2, 0.22], [5.4, 0.12, 0.09]], { v: 0.5, gain: 0.06, att: 0.002, pan: 0.15, send: 0.7, len: 2.6, click: 0.02, tag: "glass", echo: 0.3, ...o });
const fPiano = (C, t, midi, v = 0.5, o = {}) => { for (const m of [].concat(midi)) piano(C, t, m, { vel: v, gain: 0.095, tone: 3, send: 0.42, maxLen: 5, pan: clamp((m - 66) / 40, -0.35, 0.35), ...o }); };
/* the phrase (or another line), in beats of b seconds from t: piano, with glass an octave over it. how: "both" | "piano" | "glass" | "pluck" */
function say(C, t, b, notes, { v = 0.5, how = "both", oct = 0 } = {}) {
  for (const [a, m] of notes) {
    if (how !== "glass" && how !== "pluck") fPiano(C, t + a * b, m + oct, v);
    if (how === "both" || how === "glass") fGlass(C, t + a * b, m + 12 + oct, { v });
    if (how === "pluck") fPluck(C, t + a * b, m + 12 + oct, { v, ring: 1.6, pan: 0.1 });
  }
}
function fPad(C, t, d, name, { g = 1, cut = 700, top = 0, att = 0.35, rel = 0.9 } = {}) {
  const c = FC[name];
  strings(C, t - 0.04, d + 0.04, c.pad, { gain: 0.06 * g, cutoff: cut, attack: att, release: rel, voices: 5, detune: 11, spread: 0.95, vib: 3, vibDelay: 1, open: 0.35, send: 0.45, bow: 0.008, tag: "pad" });
  if (top) strings(C, t - 0.04, d + 0.04, c.top, { gain: 0.02 * top, cutoff: 6500, attack: att * 1.6, release: rel * 1.2, voices: 5, detune: 12, spread: 1, vib: 5, open: 0.5, send: 0.8, tag: "top" });
}
const low12 = (r) => (r >= 44 ? r - 12 : r); // the bass stays between 33 and 43
/* the one long line, high strings, where the film is at its widest: [[s, midi, dur s], ...] */
const line = (C, t, notes, g = 1) => mel(C, t, notes, { gain: 0.034 * g, cutoff: 4200, voices: 6, first: 0.35, attack: 0.16, vib: 7, spread: 0.9, send: 0.8, tag: "line" });
/* a stretch of the piece: seq = [[chord, beats], ...] from t, a beat = b s. kit 0-4, bass (a pattern), plk (a pattern) with its level, pad and top levels */
const BASS = { // [beat, length in beats, 1: an octave up, 5: the chord's fifth, level]
  long: [[0, 3.6, 0, 0.9]], walk: [[0, 1.3, 0, 1], [1.5, 0.4, 0, 0.7], [2.5, 0.7, 5, 0.75], [3.5, 0.4, 1, 0.5]], push: [[0, 0.6, 0, 1], [1.5, 0.35, 0, 0.85], [2, 0.35, 1, 0.55], [3, 0.4, 5, 0.75], [3.5, 0.35, 1, 0.6]],
  drive: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((x) => [x, 0.36, x === 1.5 ? 1 : x === 3.5 ? 5 : 0, x % 1 ? 0.7 : 0.9]), thin: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((x) => [x, 0.16, 0, x % 2 ? 0.5 : 0.8]),
};
const PLK = { // per sixteenth of a bar: which of the chord's four notes (null: none); octave: "^"
  seed: [0, null, null, 2, null, null, 1, null, 3, null, null, 2, null, null, 1, null], run: [0, null, 1, 2, null, 1, 3, null, 2, null, 1, 3, null, 2, 1, null],
  all: [0, 2, 1, 3, 2, 1, 3, 2, 0, 2, 1, 3, 2, 3, 1, 2], eighth: [0, null, 1, null, 2, null, 1, null, 3, null, 1, null, 2, null, 1, null],
};
function part(C, t, b, seq, o = {}) {
  C.dot = 0.75 * b;
  const { kit = 0, bass = null, plk = null, pl = 1, oct = 0, pad = 1, cut = 700, top = 0, bl = 1, shake = 1, att = 0.35, rel = 0.9 } = o;
  for (const [name, beats] of seq) {
    const c = FC[name], at = (x) => t + x * b, r = low12(c.root);
    if (pad) fPad(C, t, beats * b, name, { g: pad, cut, top, att, rel });
    if (bass) for (const [x, len, up, v] of BASS[bass]) if (x < beats) fBass(C, at(x), r + (up === 5 ? c.fifth || 7 : up ? 12 : 0), Math.min(len, beats - x) * b * 0.96, { v: v * bl });
    if (plk) for (let k = 0; k < beats * 4; k++) { const i = PLK[plk][k % 16]; if (i != null) fPluck(C, at(k / 4) + 0.004 * C.r(), c.plk[i] + oct, { v: (k % 8 === 0 ? 0.6 : k % 2 ? 0.34 : 0.45) * pl, pan: (k % 2 ? 0.45 : -0.45) * (0.7 + 0.3 * C.r()) }); }
    for (let x = 0; x < beats; x += 0.25) { // the kit: 1 shaker and a soft kick, 2 and a snap, 3 and off-beats, 4 a kick on every beat
      if (!kit) break;
      const q = x % 4, on = q % 1 === 0, off = q % 1 === 0.5;
      if (kit >= 4 ? on : q === 0 || (kit >= 2 && q === 2.5) || (kit === 1 && q === 2)) fKick(C, at(x), q === 0 ? 1 : kit >= 4 ? 0.85 : 0.62);
      if (kit >= 2 && (q === 1 || q === 3)) fSnap(C, at(x), kit >= 3 ? 1 : 0.6);
      if (kit >= 3 && off) fHat(C, at(x), 0.9, q === 3.5 ? 0.07 : 0.03);
      if (shake && (kit >= 2 || off || on)) fShake(C, at(x) + (x * 4) % 2 * 0.006, shake * (off ? 0.95 : on ? 0.5 : 0.3) * (0.85 + 0.3 * C.r()));
    }
    t += beats * b;
  }
  return t;
}
/* an accent: the kick and a low note that stays, a thud of 200-500 Hz for small speakers, the chord struck wide, and air. w: how heavy */
function fHit(C, t, name, { w = 1, dry = false, splash = 1 } = {}) {
  const c = FC[name], r = low12(c.root);
  fKick(C, t, 1.25 * w);
  impact(C, t, { gain: 0.46 * w, sub: 0.4, f0: 92, f1: 55, decay: dry ? 0.14 : 0.3, body: 0.6, mid: 1.25, noise: 0.14, len: 1.4, send: dry ? 0.06 : 0.2, bus: "kit", tag: "impact" });
  fBass(C, t, r, dry ? 0.25 : 1.1, { v: 1.15 * w, rel: dry ? 0.12 : 0.6 });
  if (dry) { fPiano(C, t, [r, r + 12], 0.5 * w + 0.1, { maxLen: 2 }); return; }
  fPiano(C, t, [r + 12, ...c.pad.slice(1), c.plk[2]], 0.42 + 0.2 * w, { gain: 0.085 });
  c.plk.forEach((m, k) => fGlass(C, t, m + 12, { v: 0.34 * w, pan: (k - 1.5) * 0.4 }));
  strings(C, t, 0.25, c.pad, { gain: 0.05 * w, cutoff: 2400, attack: 0.01, release: 0.7, voices: 5, detune: 9, spread: 0.9, vib: 0, open: 0.6, send: 0.5, tag: "stroke" });
  if (splash) fSplash(C, t, splash * w);
}
const fTouch = (C, t, name, w = 0.5) => { const c = FC[name], r = low12(c.root); fKick(C, t, 0.8 * w); fBass(C, t, r, 0.3, { v: w, rel: 0.2 }); fPiano(C, t, [r + 12, c.pad[1], c.plk[1]], 0.3 + 0.2 * w); };

/* the film's master. The music and the bass step back under each kick; the music bus leaves the presenter room; then the levels as they are
   written (mix()), a soft clip, the limiter. ceiling 0.82: the AAC encoder and the space between samples add up to 0.6 dB */
function filmFinish(C, { levels, fadeOut = 0.5, ceiling = 0.82, dip = 1 }) {
  const n = C.n, { mus, musSend, low, kit, kitSend, fx, fxSend } = C.bus, sl = new Float32Array(n), sr = new Float32Array(n), L = new Float32Array(n), R = new Float32Array(n), duck = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) { sl[i] = musSend[0][i] + fxSend[0][i]; sr[i] = musSend[1][i] + fxSend[1][i]; }
  const hall = fdn(sl, sr, { rt60: 2.3, damp: 5200, size: 1.2, predelay: 0.024, hp: 240 }), room = fdn(kitSend[0], kitSend[1], { rt60: 0.55, damp: 6000, size: 0.55, predelay: 0.006, hp: 260 });
  for (const [t, v] of C.kicks) { const a = Math.round((t - 0.004) * SR), N = Math.round(0.24 * SR); for (let i = 0; i < N && a + i < n; i++) if (a + i >= 0) { const s = i / SR, d = 1 - 0.34 * Math.min(1, v) * Math.min(1, s / 0.004) * Math.exp(-Math.max(0, s - 0.03) / 0.06); if (d < duck[a + i]) duck[a + i] = d; } }
  [[L, 0], [R, 1]].forEach(([o, c]) => {
    const m = new Float32Array(n), h = c ? hall.R : hall.L, rm = c ? room.R : room.L;
    for (let i = 0; i < n; i++) m[i] = (mus[c][i] + fx[c][i] + h[i]) * duck[i];
    biquad(m, "highpass", 105, { q: 0.6 }); biquad(m, "peak", 680, { q: 0.6, gain: -6.5 * dip }); biquad(m, "peak", 1900, { q: 0.7, gain: -5.5 * dip }); biquad(m, "highshelf", 4800, { q: 0.6, gain: 8 });
    for (let i = 0; i < n; i++) o[i] = (m[i] + low[c][i] * (0.35 + 0.65 * duck[i]) + kit[c][i] + rm[i]) * C.gate[i];
    biquad(o, "highpass", 30, { q: 0.707 }); biquad(o, "lowshelf", 95, { q: 0.7, gain: -6 });
  });
  const plan = mix(L, R, levels), drive = 0.9;
  for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i] * drive) / drive; R[i] = Math.tanh(R[i] * drive) / drive; }
  const gr = limit(L, R, ceiling, 0.003, 0.12), fo = Math.round(fadeOut * SR), H = Math.round(0.006 * SR);
  for (let i = 0; i < 88; i++) { L[i] *= i / 88; R[i] *= i / 88; }
  for (let i = Math.max(0, n - fo); i < n; i++) { const v = Math.pow((n - i) / fo, 1.5); L[i] *= v; R[i] *= v; }
  for (const [a, b] of C.holes) for (let i = Math.max(0, a - H); i < Math.min(n, b); i++) { const v = i < a ? (a - i) / H : 0; L[i] *= v; R[i] *= v; }
  for (let i = 0; i < n; i++) if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) throw new Error(`the film's score has a NaN/Infinity at ${(i / SR).toFixed(3)} s`);
  return { L, R, limiter: gr, plan, stems: C.stems };
}
/* an act of the film: len is its place in the film; it is written 3 s longer (TAIL), without drums, for a step that comes late */
const TAIL = 3;
function filmAct({ len, seed, levels, chords = [], draw, tail = TAIL, fadeOut = 1.5, ...facts }, dry) {
  const info = { dur: len + tail, len, chords: chords.map(([at, c]) => ({ at, chord: c, notes: [...new Set(FC[c].plk)].sort((a, b) => a - b) })), cutAt: len, ...facts };
  if (dry) return info;
  const C = new Film(len + tail, seed);
  draw(C);
  const out = filmFinish(C, { levels, fadeOut });
  seams(out, (facts.sync || []).map((y) => y.hold).filter(Boolean));
  return { ...out, ...info };
}
const B2 = 0.5; // a beat at 120

/* ------------------------------------------------------------ film-open: 0-18, the four goals and the name */
export function renderFilmOpen({ dry = false } = {}) {
  return filmAct({ len: 18, seed: 0xf11a, hitAt: 8, marks: { goals: [0.5, 1.5, 2.5, 3.5], broken: 4.5, silence: [7.4, 8], hit: 8, photos: [12, 14, 16] }, chords: [[0, "G"], [4.5, "Em"], [8, "D"], [12, "Bm"], [14, "G"], [16, "A"]],
    levels: [[0, 4.5, -25], [4.5, 7.4, -26], [8, 8.4, -12.5], [8.4, 12, -19.5], [12, 18, -18], [18, 21, -25]], draw(C) {
      strings(C, 0, 4.4, [43, 50, 57], { gain: 0.05, cutoff: 420, attack: 1.2, release: 0.6, voices: 5, detune: 8, spread: 0.9, vib: 2, send: 0.5, tag: "pad" });
      strings(C, 4.4, 2.9, [40, 47, 54], { gain: 0.05, cutoff: 380, attack: 0.5, release: 0.3, voices: 5, detune: 8, spread: 0.9, vib: 2, send: 0.5, tag: "pad" });
      [[0.5, 71], [1.5, 74], [2.5, 81], [3.5, 78]].forEach(([t, m]) => { fPiano(C, t, m, 0.5); fGlass(C, t, m + 12, { v: 0.3 }); });
      [[4.5, 71], [5.25, 74], [6, 81]].forEach(([t, m], k) => { fPiano(C, t, m, 0.44 - 0.06 * k); fGlass(C, t, m + 12, { v: 0.24 - 0.04 * k }); });
      C.cut(7.4, 8, 0.25, 0.001, { fx: true });
      fHit(C, 8, "D", { w: 1.1 });
      part(C, 8, B2, [["D", 4], ["D", 4]], { kit: 1, bass: "walk", plk: "seed", pad: 0.7, pl: 0.9 });
      say(C, 8.5, B2, [[0, 71], [1.5, 74], [3, 81], [5, 76]], { v: 0.4, how: "glass" });
      part(C, 12, B2, [["Bm", 4], ["G", 4], ["A", 4]], { kit: 2, bass: "walk", plk: "run", pad: 0.8, top: 0.5 });
      for (const [t, c] of [[12, "Bm"], [14, "G"], [16, "A"]]) { fPiano(C, t, [FC[c].pad[1], FC[c].plk[1], FC[c].plk[2]], 0.5); fGlass(C, t, FC[c].plk[3] + 12, { v: 0.5 }); }
      fPad(C, 18, 2.4, "A", { g: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ film-day1: 18-55, the group, the link, the people */
export function renderFilmDay1({ dry = false } = {}) {
  return filmAct({ len: 37, seed: 0xf11b, marks: { cards: 8, points: 12, invite: 16, family: 25, all: 29 },
    chords: [[0, "D"], [4, "G"], [8, "Bm"], [12, "G"], [14, "A"], [16, "Em"], [20, "G"], [22, "A"], [25, "G"], [27, "A"], [29, "D"], [31, "Bm"], [33, "G"], [35, "A"]],
    levels: [[0, 8, -21], [8, 16, -19.5], [16, 25, -20.5], [25, 29, -20, 0.5], [29, 29.4, -12.5], [29.4, 37, -16.5], [37, 40, -25]], draw(C) {
      part(C, 0, B2, [["D", 4], ["D", 4], ["G", 4], ["G", 4]], { kit: 1, bass: "walk", plk: "seed", pad: 0.65 });
      say(C, 2, B2, OPENEND, { v: 0.36, how: "pluck" });
      part(C, 8, B2, [["Bm", 4], ["Bm", 4], ["G", 4], ["A", 4]], { kit: 2, bass: "walk", plk: "run", pad: 0.8, top: 0.4 });
      fGlass(C, 8, 90, { v: 0.5 }); fGlass(C, 8.25, 93, { v: 0.4 }); fPiano(C, 8, [59, 71, 78], 0.46); fPiano(C, 12, [55, 71, 79], 0.46);
      // two phones: a call on the left, its answer on the right
      part(C, 16, B2, [["Em", 4], ["Em", 4], ["G", 4], ["A", 4], ["A", 2]], { kit: 1, bass: "push", plk: "seed", pad: 0.7, pl: 0.7 });
      for (const t of [16, 20]) { [[0, 83], [0.75, 86]].forEach(([a, m]) => fPluck(C, t + a, m, { v: 0.6, pan: -0.6, ring: 1.8 })); [[1.5, 93], [2, 90]].forEach(([a, m]) => fPluck(C, t + a, m, { v: 0.6, pan: 0.6, ring: 1.8 })); }
      // eight arrivals, a beat apart, then the chord they make
      part(C, 25, B2, [["G", 4], ["A", 4]], { kit: 1, bass: "long", pad: 0.8, shake: 0.7, top: 0.4 });
      [67, 71, 74, 78, 69, 76, 81, 85].forEach((m, k) => { fPluck(C, 25 + k / 2, m, { v: 0.5 + 0.03 * k, pan: k % 2 ? 0.5 : -0.5, ring: 2 }); fGlass(C, 25 + k / 2, m + 12, { v: 0.2 + 0.03 * k, pan: k % 2 ? 0.5 : -0.5 }); });
      fHit(C, 29, "D", { w: 1 });
      part(C, 29, B2, [["D", 4], ["Bm", 4], ["G", 4], ["A", 4]], { kit: 3, bass: "push", plk: "run", pad: 0.9, top: 0.7 });
      say(C, 29, B2, OPENEND, { v: 0.5 }); say(C, 33, B2, ANSWER, { v: 0.5 }); line(C, 29, [[0, 86, 4], [4, 83, 2], [6, 85, 2]]);
      fPad(C, 37, 2.4, "A", { g: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ film-later: 55-105, the flight, the home screen, the post, the others */
export function renderFilmLater({ dry = false } = {}) {
  const W = [0, 1, 2, 3, 4];
  return filmAct({ len: 50, seed: 0xf11c, marks: { weeks: W, land: 4.5, push: 15, hold: [23, 24.5], post: 24.5, first: 27, reacts: 31, story: 42 }, sync: [{ on: "tap:Post", at: 24.5, hold: [23, 24.5], q: "now" }],
    chords: [[0, "Bm"], [1, "D"], [2, "Em"], [3, "DF"], [4, "A"], [4.5, "G"], [6.5, "DF"], [8.5, "Em"], [10.5, "G"], [12.5, "A"], [15, "Bm"], [17, "G"], [19, "D"], [21, "A"], [23, "Asus"], [24.5, "D"], [27, "G"], [29, "A"], [31, "Bm"], [33, "G"], [35, "D"], [37, "A"], [39, "Em"], [41, "A"], [42, "G"], [44, "DF"], [46, "Em"], [48, "A"]],
    levels: [[0, 4.4, -18], [4.5, 4.9, -12], [4.9, 15, -20], [15, 22.9, -19], [24.5, 24.9, -11.5], [24.9, 26.95, -15], [27, 27.4, -12.5], [27.4, 31, -15], [31, 42, -18], [42, 50, -20.5], [50, 53, -25]], draw(C) {
      // five weeks: the same stroke, a step higher each time; nothing speeds up but the plucks, from eighths to sixteenths
      ["Bm", "D", "Em", "DF", "A"].forEach((c, k) => {
        const t = W[k], d = k < 4 ? 1 : 0.5, r = low12(FC[c].root);
        fKick(C, t, 0.95); fBass(C, t, r, d * 0.7, { v: 1 }); fPiano(C, t, [r + 12, FC[c].pad[2], FC[c].plk[1], FC[c].plk[2]], 0.5); fSnap(C, t + 0.5, k < 4 ? 0.5 : 0);
        fPad(C, t, d, c, { g: 0.8, att: 0.06, rel: 0.4, cut: 900, top: 0.4 });
        const s = k < 2 ? 0.25 : 0.125;
        for (let x = 0; x < d - 0.01; x += s) { fPluck(C, t + x, FC[c].plk[[0, 2, 1, 3][Math.round(x / s) % 4]] + (k > 2 ? 12 : 0), { v: 0.42 + 0.03 * k, pan: Math.round(x / s) % 2 ? 0.5 : -0.5 }); if (Math.round(x / 0.125) % 2 === 0) fShake(C, t + x, 0.6); }
      });
      C.cut(4.42, 4.5, 0.02, 0.001, { fx: true });
      fHit(C, 4.5, "G", { w: 1.1 });
      part(C, 4.5, B2, [["G", 4], ["DF", 4], ["Em", 4], ["G", 4], ["A", 5]], { kit: 1, bass: "walk", plk: "seed", pad: 0.85, top: 0.4 });
      say(C, 6.5, B2, OPENEND, { v: 0.4, how: "glass" }); say(C, 10.5, B2, PHRASE.slice(0, 3), { v: 0.4, how: "glass" }); // again without its end
      part(C, 15, B2, [["Bm", 4], ["G", 4], ["D", 4]], { kit: 2, bass: "push", plk: "run", pad: 0.75, top: 0.3 });
      part(C, 21, B2, [["A", 4]], { kit: 2, bass: "push", plk: "run", pad: 0.75, top: 0.3, rel: 0.2 });
      fPad(C, 22.6, 1.9, "Asus", { g: 0.8, top: 0.6, att: 0.35, rel: 0.12 }); // the hold: a chord and no beat. Nothing starts on its seam, so it can go round
      [23.25, 23.75, 24.25].forEach((x, k) => fPluck(C, x, 81, { v: 0.36, pan: k % 2 ? 0.3 : -0.3, ring: 1.4 }));
      // the post: the phrase, whole; the bar has five beats, so that first place is a downbeat too
      fHit(C, 24.5, "D", { w: 1.15 });
      part(C, 24.5, B2, [["D", 5]], { kit: 3, bass: "push", plk: "run", pad: 0.9, top: 0.8 });
      say(C, 24.5, B2, PHRASE, { v: 0.62 });
      fHit(C, 27, "G", { w: 0.8, splash: 0.7 });
      part(C, 27, B2, [["G", 4], ["A", 4]], { kit: 3, bass: "push", plk: "run", pad: 0.9, top: 0.8 });
      say(C, 27, B2, ANSWER, { v: 0.56 }); line(C, 24.5, [[0, 86, 2.5], [2.5, 83, 2], [4.5, 85, 2], [6.5, 86, 1.5]]);
      part(C, 31, B2, [["Bm", 4], ["G", 4], ["D", 4], ["A", 4], ["Em", 4], ["A", 2]], { kit: 2, bass: "push", plk: "seed", pad: 0.75, top: 0.4 });
      // the others answer, left and right, never the same beat twice
      [[32, 86, -1], [32.5, 90, 1], [33.5, 88, -1], [34, 93, 1], [35.5, 86, 1], [36, 85, -1], [37, 93, 1], [38, 88, -1], [38.5, 90, 1], [39.5, 83, -1], [40, 88, 1]].forEach(([t, m, s]) => fGlass(C, t, m, { v: 0.55, pan: 0.7 * s }));
      // stories: no snap; long bass, the phrase in slow notes
      part(C, 42, B2, [["G", 4], ["DF", 4], ["Em", 4], ["A", 4]], { kit: 1, bass: "long", plk: "eighth", pl: 0.7, pad: 1, top: 0.9, shake: 0.7 });
      say(C, 42, 1, [[0, 71], [1.5, 74], [3, 81], [4, 78], [6, 76]], { v: 0.46 });
      fPad(C, 50, 2.4, "A", { g: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ film-rank: 105-147, standings, compare, record, challenges */
export function renderFilmRank({ dry = false } = {}) {
  return filmAct({ len: 42, seed: 0xf11d, marks: { compare: 12, profile: 22, goals: 34, out: 40 },
    chords: [[0, "Bm"], [4, "G"], [8, "Em"], [10, "A"], [12, "D"], [14, "Fm"], [16, "G"], [18, "Em"], [20, "A"], [22, "Bm"], [24, "DF"], [26, "G"], [28, "Bm"], [30, "G"], [32, "A"], [34, "G"], [36, "DF"], [38, "Em"], [40, "A"]],
    levels: [[0, 12, -18], [12, 22, -20], [22, 34, -17], [34, 40, -20], [40, 42, -23, 1], [42, 45, -28]], draw(C) {
      part(C, 0, B2, [["Bm", 4], ["Bm", 4], ["G", 4], ["G", 4], ["Em", 4], ["A", 4]], { kit: 3, bass: "drive", plk: "seed", pad: 0.6, pl: 1, oct: 0 });
      fTouch(C, 0, "Bm", 0.9); say(C, 4, B2, OPENEND, { v: 0.42, how: "pluck" }); say(C, 8, B2, [...CLOSE.slice(0, 3), [4, 73]], { v: 0.42, how: "pluck" });
      // two people: the same figure left and right, a bar apart, then together
      part(C, 12, B2, [["D", 4], ["Fm", 4], ["G", 4], ["Em", 4], ["A", 4]], { kit: 2, bass: "walk", pad: 0.8, top: 0.4 });
      const pair = [[0, 0], [0.25, 1], [0.75, 2], [1, 1], [1.5, 3]];
      [["D", 12, -1], ["Fm", 14, 1], ["G", 16, -1], ["Em", 18, 1], ["A", 20, -1], ["A", 20, 1]].forEach(([c, t, s], k) => { for (const [a, i] of pair) fPluck(C, t + a, FC[c].plk[i] + (s > 0 ? 12 : 0), { v: 0.62, pan: 0.8 * s, ring: 1.5 }); if (k < 4) fGlass(C, t + 1.5, FC[c].plk[3] + 12, { v: 0.3, pan: 0.8 * s }); });
      part(C, 22, B2, [["Bm", 4], ["DF", 4], ["G", 4], ["Bm", 4], ["G", 4], ["A", 4]], { kit: 3, bass: "drive", plk: "run", pad: 0.8, top: 0.6 });
      say(C, 22, B2, PHRASE, { v: 0.46 }); say(C, 26, B2, ANSWER, { v: 0.46 }); say(C, 30, B2, OPENEND, { v: 0.46 });
      // three challenges: three notes; the drums leave two bars before the photo
      part(C, 34, B2, [["G", 4], ["DF", 4], ["Em", 4]], { kit: 1, bass: "long", plk: "eighth", pad: 0.9, top: 0.6, pl: 0.7 });
      [[34, 83], [34.5, 86], [35, 90]].forEach(([t, m], k) => { fGlass(C, t, m, { v: 0.6, pan: (k - 1) * 0.5 }); fPiano(C, t, m - 12, 0.46); });
      fPad(C, 40, 2, "A", { g: 0.9, top: 0.5, rel: 1.4 }); fBass(C, 40, 33, 1.6, { v: 0.6 });
      fPad(C, 42.2, 1, "A", { g: 0.4, rel: 1.5 });
    } }, dry);
}

/* ------------------------------------------------------------ film-tension: 147-190, the fake photo and the vote */
export function renderFilmTension({ dry = false } = {}) {
  return filmAct({ len: 43, seed: 0xf11e, marks: { photo: 0, push: 9, void: 14, minus: 15.5, vote: 20, tie: [28, 28.5, 29, 29.5], submit: 32.5, silence: [33.3, 34], verdict: 34, slip: 37 },
    sync: [{ on: "tap:Void", at: 14, hold: [13, 14], q: "now" }, { on: "tap:Submit ballot", at: 34, delay: 1.488, hold: [31.5, 32.5], q: "now" }],
    chords: [[0, "Bq"], [9, "CB"], [14, "Bm"], [16, "Em"], [20, "Bq"], [24, "Em"], [26, "Fs"], [34, "Bm"], [37, "G"], [39, "Em"], [41, "A"]],
    levels: [[0, 9, -25], [9, 14, -24], [14, 14.4, -14], [14.4, 20, -24], [20, 28, -22.5], [28, 30, -20], [30, 33.3, -22.5], [34, 34.4, -13], [34.4, 37, -23], [37, 43, -20.5], [43, 46, -25]], draw(C) {
      const drone = (t, d, ns, o = {}) => strings(C, t, d, ns, { gain: 0.06, cutoff: 360, attack: 0.5, release: 0.6, voices: 5, detune: 9, spread: 0.9, vib: 2, open: 0.2, send: 0.4, bow: 0.02, tag: "drone", ...o });
      const thin = (t, d, ns, g = 1) => strings(C, t, d, ns, { gain: 0.012 * g, cutoff: 7000, attack: 1.2, release: 0.8, voices: 4, detune: 6, spread: 1, vib: 4, send: 0.9, tag: "thin" });
      // the photo: one low note, a thread of high strings, and the phrase with a wrong last note
      drone(0, 8.9, [35, 47, 54]); thin(0.5, 8.2, [90, 91]);
      fBass(C, 0, 35, 0.9, { v: 0.8, rel: 0.7 });
      say(C, 1, B2, [[0, 71], [1.5, 74], [3, 81], [5, 77]], { v: 0.42 });
      // closer: C over the same low B
      fBass(C, 9, 35, 1.4, { v: 1, rel: 0.9 }); drone(9, 3.4, [35, 47, 52, 60], { attack: 0.3, release: 0.3 }); thin(9, 3, [91, 96], 1.1);
      fPiano(C, 10.5, 79, 0.4); fPiano(C, 11.5, 78, 0.36); fGlass(C, 11.5, 91, { v: 0.2 });
      drone(12.3, 1.7, [35, 47], { attack: 0.5, release: 0.08 }); // the hold: 13-14
      fHit(C, 14, "Bm", { w: 1.1, dry: true });
      fTouch(C, 15.5, "Bm", 0.5);
      drone(16, 3.9, [40, 47, 55, 62]); say(C, 16, B2, [[0, 74], [3, 71]], { v: 0.4, how: "piano" });
      // the vote: muted eighths on one note, wood on two and four, a chord that asks
      [["Bq", 20], ["Bq", 22], ["Em", 24], ["Fs", 26], ["Fs", 28], ["Fs", 30]].forEach(([c, t]) => {
        fPad(C, t, 2, c, { g: 0.6, cut: 520, top: 0.25 });
        for (let k = 0; k < 8; k++) if (t + k / 4 < 33.25) { fBass(C, t + k / 4, low12(FC[c].root), 0.11, { v: k % 4 ? 0.5 : 0.8 }); if (k % 4 === 2) fTock(C, t + k / 4, 0.8, k === 2 ? 420 : 470); if (k % 2) fShake(C, t + k / 4, 0.35); }
      });
      fPad(C, 32, 1.2, "Fs", { g: 0.6, cut: 520, top: 0.25, rel: 0.2 });
      for (let k = 0; k < 5; k++) { fBass(C, 32 + k / 4, 42, 0.11, { v: k % 4 ? 0.5 : 0.8 }); if (k === 2) fTock(C, 32.5, 0.8, 420); }
      [[20.5, 78], [21.25, 73], [22.5, 78], [23.25, 76], [24.5, 79], [25.25, 76], [26.5, 78], [27.25, 73]].forEach(([t, m], k) => fPluck(C, t, m, { v: 0.42, pan: k % 2 ? 0.4 : -0.4, ring: 1.6 }));
      [0, 1, 2, 3].forEach((k) => { fPluck(C, 28 + k / 2, 78, { v: 0.75, pan: (k - 1.5) * 0.45, ring: 2 }); fPiano(C, 28 + k / 2, [54, 66], 0.46); fTock(C, 28 + k / 2, 1, 420); }); // 6 6 6 6
      C.cut(33.3, 34, 0.12, 0.001, { fx: true });
      // the result: dry; then the groove from far down, for the slip and the video
      fHit(C, 34, "Bm", { w: 1.15, dry: true }); fPad(C, 34, 2.9, "Bm", { g: 0.6, cut: 480, att: 0.2 }); fPiano(C, 35.5, 78, 0.36);
      part(C, 37, B2, [["G", 4], ["Em", 4], ["A", 4]], { kit: 2, bass: "walk", plk: "seed", pad: 0.8, top: 0.3 });
      fPad(C, 43, 2.4, "A", { g: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ film-resolve: 190-198, everything back to zero */
export function renderFilmResolve({ dry = false } = {}) {
  return filmAct({ len: 8, seed: 0xf11f, marks: { count: 0, zero: 2 }, chords: [[0, "Asus"], [2, "D"], [4, "G"], [6, "A"]],
    levels: [[0, 1.95, -22], [2, 2.4, -13], [2.4, 8, -18.5], [8, 11, -25]], draw(C) {
      fPad(C, 0.04, 1.8, "Asus", { g: 0.9, top: 0.8, att: 0.15, rel: 0.3 }); fBass(C, 0, 33, 1.5, { v: 0.7, rel: 0.3 });
      [93, 90, 88, 86, 85, 83, 81, 78, 76, 74, 73, 71, 69, 66, 64, 62].forEach((m, k) => { const t = k < 8 ? k * 0.15 : 1.2 + (k - 8) * 0.1; if (t < 1.95) fPluck(C, t, m, { v: 0.5, pan: 0.6 - 0.08 * k, ring: 1.3 }); });
      // zero: the widest chord of the film and almost no beat
      fHit(C, 2, "D", { w: 0.9, splash: 0.8 });
      part(C, 2, B2, [["D", 4], ["G", 4], ["A", 4]], { kit: 1, bass: "long", pad: 1.1, top: 1, plk: "eighth", pl: 0.55, shake: 0.5 });
      say(C, 2.5, B2, [[0, 71], [1.5, 74], [3, 81], [4, 78]], { v: 0.5 }); say(C, 6, B2, [[0, 76], [2, 78], [3, 81]], { v: 0.42 });
      fPad(C, 8, 2.4, "A", { g: 0.7 });
    } }, dry);
}

/* ------------------------------------------------------------ film-finale: 198-240, the summary, the montage, what is planned, the end */
export const FILM_BAR = 12 / 7; // the montage: seven bars in twelve seconds (140 bpm)
const FILM_END = 33.5;
export function renderFilmFinale({ dry = false } = {}) {
  const M = FILM_BAR, q = M / 4, N = 1.8, p = N / 4;
  return filmAct({ len: 42, tail: 0, fadeOut: 1.2, seed: 0xf120, hitAt: FILM_END, cutAt: 42, marks: { summary: 0, seasons: 6, bars: [0, 1, 2, 3, 4, 5, 6].map((k) => +(10 + k * M).toFixed(4)), next: [0, 1, 2, 3, 4].map((k) => +(22 + k * N).toFixed(3)), gather: 31, silence: [33.2, 33.5], end: FILM_END, last: 36 },
    chords: [[0, "G"], [2, "DF"], [4, "Em"], [6, "Bm"], [8, "A"], [10, "G"], [10 + M, "DF"], [10 + 2 * M, "Bm"], [10 + 3 * M, "A"], [10 + 4 * M, "Em"], [10 + 5 * M, "G"], [10 + 6 * M, "A"], [22, "D"], [23.8, "Bm"], [25.6, "G"], [27.4, "Em"], [29.2, "A"], [31, "Asus"], [33.5, "D"]].map(([t, c]) => [+t.toFixed(3), c]),
    levels: [[0, 4, -19.5], [4, 9.5, -17.5, 2], [10, 10.4, -12], [10.4, 15, -14.5], [15, 22, -13.5, 3], [22, 31, -18], [31, 33.2, -19], [33.5, 33.9, -11.5], [33.9, 36, -19], [36, 42, -22]], draw(C) {
      part(C, 0, B2, [["G", 4], ["DF", 4]], { kit: 1, bass: "walk", plk: "eighth", pad: 0.9, top: 0.5 });
      part(C, 4, B2, [["Em", 4], ["Bm", 4], ["A", 3]], { kit: 2, bass: "push", plk: "run", pad: 0.95, top: 0.8 });
      say(C, 0, B2, OPENEND, { v: 0.42, how: "pluck" }); say(C, 4, B2, CLOSE, { v: 0.46, how: "pluck" }); say(C, 8, B2, [[0, 73], [1, 76], [2, 78]], { v: 0.5 });
      [3, 2, 1].forEach((k) => fTock(C, 10 - (k * q) / 2, 1 - 0.1 * k, 480 - 30 * k)); // three knocks, eighths of the new tempo
      // the montage: one bar a shot, everything in
      fHit(C, 10, "G", { w: 0.8 });
      ["G", "DF", "Bm", "A", "Em", "G", "A"].forEach((c, k) => {
        const t = 10 + k * M;
        part(C, t, q, [[c, 4]], { kit: 4, bass: "drive", plk: "all", pad: 0.9, cut: 950, top: 1, att: 0.08 });
        fPiano(C, t, [low12(FC[c].root) + 12, FC[c].pad[1], FC[c].pad[2], FC[c].plk[1]], 0.56); if (k) fSplash(C, t, 0.6, 0.3);
      });
      say(C, 10, q, PHRASE, { v: 0.66 }); say(C, 10 + 2 * M, q, ANSWER, { v: 0.66 }); say(C, 10 + 4 * M, q, CLOSE, { v: 0.66 }); say(C, 10 + 6 * M, q, [[0, 76], [1.5, 78], [3, 81]], { v: 0.66 });
      line(C, 10, [86, 85, 83, 85, 86, 83, 85].map((m, k) => [k * M, m, M]).concat([[7 * M, 86, 1.2]]), 1.2);
      // what is planned: half as busy, a chord for each of the five
      fTouch(C, 22, "D", 0.5); say(C, 22, p, [[0, 78]], { v: 0.5 });
      ["D", "Bm", "G", "Em", "A"].forEach((c, k) => { part(C, 22 + k * N, p, [[c, 4]], { kit: 1, bass: "walk", plk: "seed", pad: 0.9, top: 0.6, shake: 0.8 }); fPiano(C, 22 + k * N, [FC[c].pad[1], FC[c].plk[1], FC[c].plk[2]], 0.44); fGlass(C, 22 + k * N, FC[c].plk[3] + 12, { v: 0.45 }); });
      // everything comes together: one chord, notes closing in from the sides
      fPad(C, 31, 2.2, "Asus", { g: 1, top: 1, att: 0.25, rel: 0.2 }); fBass(C, 31, 33, 2, { v: 0.8 });
      [69, 93, 71, 90, 74, 88, 76, 86].forEach((m, k) => fPluck(C, 31 + k * 0.25, m, { v: 0.5, pan: (k % 2 ? 1 : -1) * (0.9 - 0.11 * k), ring: 1.5 }));
      C.cut(33.2, FILM_END, 0.1, 0.001, { fx: true });
      fHit(C, FILM_END, "D", { w: 1.25 });
      fPad(C, FILM_END + 0.05, 5.2, "D", { g: 0.9, top: 0.8, att: 0.2, rel: 2.2 }); fBass(C, FILM_END + 1.2, 38, 3.6, { v: 0.4, rel: 1.8 });
      [[36, 71], [36.75, 74], [37.5, 81], [38, 78]].forEach(([t, m]) => { fPiano(C, t, m, 0.5, { maxLen: 4 }); fGlass(C, t, m + 12, { v: 0.36 }); }); fPiano(C, 38, [38, 50, 57, 62, 66], 0.4, { maxLen: 4 });
    } }, dry);
}

/* ------------------------------------------------------------ the film's effects and list */
export function renderFilmLift() { // cards leave the phone: four soft plucks, close together, going up (A D E A), and a breath of air
  const C = new Film(1.3, 0xf17f);
  [69, 74, 76, 81].forEach((m, k) => fPluck(C, 0.01 + k * 0.055, m + 12, { v: 0.5 - 0.05 * k, pan: (k - 1.5) * 0.35, ring: 1.6, send: 0.5 }));
  const n = Math.round(0.5 * SR), L = new Float32Array(n), R = new Float32Array(n), a = new SVF(3800, 0.6), b = new SVF(4200, 0.6);
  for (let i = 0; i < n; i++) { const e = 0.03 * Math.pow(Math.sin((Math.PI * i) / n), 2); L[i] = a.hp(C.s()) * e; R[i] = b.hp(C.s()) * e; }
  C.add(0, L, R, { bus: "fx", gain: 1, send: 0.3 });
  return finish(C, { tone: false, peak: 0.2, fadeIn: 0, fadeOut: 0.4, revFx: { rt60: 1.1 }, revMus: { rt60: 1.1 } });
}
export function renderFilmTick() { // a small wooden tick with a little air over it
  const C = new Canvas(0.16, 0xf171), n = Math.round(0.1 * SR), x = new Float32Array(n);
  for (let i = 0; i < n; i++) { const s = i / SR; x[i] = (Math.sin(TAU * 1250 * s) * Math.exp(-s / 0.005) + 0.5 * Math.sin(TAU * 3400 * s) * Math.exp(-s / 0.0025) + 0.35 * Math.sin(TAU * 410 * s) * Math.exp(-s / 0.012) + 0.2 * C.s() * Math.exp(-s / 0.0012)) * Math.min(1, s / 0.0004) * Math.min(1, (n - i) / 300); }
  C.add(0, x, null, { bus: "fx", gain: 0.5 });
  return finish(C, { tone: false, peak: 0.22, fadeIn: 0, fadeOut: 0.03 });
}
/* the film's acts in order, and where each starts (film.json: music.acts.<name>; the step that starts it: FILM.md) */
export const FILM_AT = { open: 0, day1: 18, later: 55, rank: 105, tension: 147, resolve: 190, finale: 198 }, FILM_LEN = 240;
export const FILM_ACTS = { open: renderFilmOpen, day1: renderFilmDay1, later: renderFilmLater, rank: renderFilmRank, tension: renderFilmTension, resolve: renderFilmResolve, finale: renderFilmFinale };
export function renderFilmHit() { const C = new Film(1.8, 0xf141); fHit(C, 0, "D", { w: 1 }); return filmFinish(C, { levels: [[0, 0.4, -15], [0.4, 1.8, -24]], fadeOut: 0.8 }); }
export const FILM_SFX = { hit: renderFilmHit, lift: renderFilmLift, tick: renderFilmTick }; // the others are the show's: turn, paper, print, note, click, rise

/* ------------------------------------------------------------ checks */
/* integrated loudness (ITU-R BS.1770: K-weighting, 400 ms blocks, the two gates), in LUFS; chs: one or two channels */
export function lufs(chs) {
  const n = chs[0].length, B = Math.round(0.4 * SR), H = Math.round(0.1 * SR), bl = [];
  const K = Math.tan((Math.PI * 1681.974) / SR), Q = 0.70718, Vh = Math.pow(10, 3.99984 / 20), Vb = Math.pow(Vh, 0.49967), a0 = 1 + K / Q + K * K;
  const k = Math.tan((Math.PI * 38.1355) / SR), q = 0.50033, c0 = 1 + k / q + k * k;
  const b = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a = [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0], c = [(2 * (k * k - 1)) / c0, (1 - k / q + k * k) / c0];
  const sq = new Float64Array(n + 1);
  const ys = chs.map((x) => {
    const o = new Float32Array(n);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0;
    for (let i = 0; i < n; i++) { const y = b[0] * x[i] + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2, z = y - 2 * y1 + y2 - c[0] * z1 - c[1] * z2; x2 = x1; x1 = x[i]; y2 = y1; y1 = y; z2 = z1; z1 = z; o[i] = z; }
    return o;
  });
  for (let i = 0; i < n; i++) { let e = 0; for (const y of ys) e += y[i] * y[i]; sq[i + 1] = sq[i] + e; }
  for (let s = 0; s === 0 || s + B <= n; s += H) bl.push((sq[Math.min(n, s + B)] - sq[s]) / B);
  const L = (e) => -0.691 + 10 * Math.log10(e + 1e-12), mean = (v) => v.reduce((m, e) => m + e, 0) / (v.length || 1);
  const on = bl.filter((e) => L(e) > -70), rel = L(mean(on)) - 10;
  return on.length ? L(mean(on.filter((e) => L(e) > rel))) : -Infinity;
}

export function timeline({ L, R }, step = 1) {
  const out = [], W = Math.round(step * SR);
  for (let s = 0; s < L.length; s += W) {
    const e = Math.min(L.length, s + W);
    let q = 0, p = 0;
    for (let i = s; i < e; i++) { q += L[i] * L[i] + R[i] * R[i]; const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > p) p = a; }
    out.push({ t: s / SR, rms: dB(Math.sqrt(q / (2 * (e - s)))), peak: dB(p) });
  }
  return out;
}
export function stats({ L, R }, t0 = 0, t1 = Infinity) {
  let p = 0, q = 0, bad = 0;
  const a = Math.round(t0 * SR), b = Math.min(L.length, Math.round(t1 * SR));
  for (let i = a; i < b; i++) {
    if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) { bad++; continue; }
    p = Math.max(p, Math.abs(L[i]), Math.abs(R[i])); q += L[i] * L[i] + R[i] * R[i];
  }
  return { peak: dB(p), rms: dB(Math.sqrt(q / (2 * Math.max(1, b - a)))), bad, dur: L.length / SR };
}
/* each instrument's share (dry, before the master), dB relative to the loudest, over [t0, t1) s */
export function stemLevels(stems, t0, t1) {
  const out = {};
  for (const [k, v] of stems) { let e = 0; for (let s = Math.floor(t0); s < Math.min(v.length, t1); s++) e += v[s]; out[k] = 10 * Math.log10(e / (t1 - t0) / SR + 1e-12); }
  const top = Math.max(...Object.values(out));
  for (const k in out) out[k] = +(out[k] - top).toFixed(1);
  return out;
}
