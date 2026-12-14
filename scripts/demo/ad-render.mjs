#!/usr/bin/env node
/* npm run demo:ad — renders the stage show's ad soundtrack into demo/.ad/ (gitignored):
     vo-<step>.m4a, vo-<step>-cue.m4a, vo-<step>-x<N>.m4a   the voiceover (macOS `say`, the voice in scripts/demo/ad-copy.json)
     bed.m4a      the music under the show, title to "Coming next" (120 bpm, about 5 min, so a slow run never runs out)
     outro.m4a    the last 36 s: plays from the "Coming next" step and ends on a big hit at 32.5 s
     sfx-*.m4a    whoosh (scene changes), ding (the +15), thud (the void), gavel (the vote)
     ad.json      what the stage page (scripts/demo/stage-ad.js) loads: the files, their lengths, the taglines
   Everything is made here, offline: the music is synthesised note by note (no samples, no downloads).
   Options: --only voice|music  (re-render just that part), --voice <name>, --rate <wpm>. */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const OUT = path.join(ROOT, "demo", ".ad");
const COPY = JSON.parse(readFileSync(path.join(HERE, "ad-copy.json"), "utf8"));
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const ONLY = opt("--only");
const SR = 44100;
mkdirSync(OUT, { recursive: true });

/* ------------------------------------------------------------ wav in/out */
function writeWav(file, L, R) {
  const ch = R ? 2 : 1, n = L.length, b = Buffer.alloc(44 + n * ch * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * ch * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(ch, 22); b.writeUInt32LE(SR, 24);
  b.writeUInt32LE(SR * ch * 2, 28); b.writeUInt16LE(ch * 2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * ch * 2, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, (c ? R : L)[i])); b.writeInt16LE(Math.round(v * 32767), o); o += 2; }
  }
  writeFileSync(file, b);
}
function readWav(file) { // 16-bit PCM, any chunks
  const b = readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString("ascii", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) };
    if (id === "data") data = b.subarray(o + 8, o + 8 + size);
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data || fmt.bits !== 16) throw new Error(`${file}: not 16-bit PCM wav`);
  const n = Math.floor(data.length / (2 * fmt.ch)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2 * fmt.ch) / 32768;
  return { sr: fmt.sr, data: out };
}
const encode = (wav, m4a, kbps) => { execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-b", String(kbps * 1000), wav, m4a]); rmSync(wav, { force: true }); };
const peak = (...chs) => chs.reduce((m, a) => { for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i])); return m; }, 0);

/* ------------------------------------------------------------ the voice */
const sayText = (s) => String(s)
  .replace(/\s*\.\.\.\s*\.\.\.\s*/g, ". [[slnc 650]] ")
  .replace(/(^|\.\s+)\.\.\.\s*/g, "$1[[slnc 450]] ")      // a "..." on its own: a beat
  .replace(/\s*\.\.\.\s*/g, ", [[slnc 260]] ")             // "word... word": a held breath
  .replace(/\s+/g, " ").trim();
function renderVoice(name, text, voice, rate) {
  const aiff = path.join(OUT, `${name}.aiff`), wav = path.join(OUT, `${name}.wav`), m4a = path.join(OUT, `${name}.m4a`);
  execFileSync("say", ["-v", voice, "-r", String(rate), "-o", aiff, sayText(text)]);
  execFileSync("afconvert", ["-f", "WAVE", "-d", `LEI16@${SR}`, "-c", "1", aiff, wav]);
  rmSync(aiff, { force: true });
  let { data } = readWav(wav);
  // trim silence at both ends (keep 30 ms), normalise to -1.5 dBFS, a gentle high-shelf lift for presence
  const th = 0.004; let a = 0, z = data.length - 1;
  while (a < z && Math.abs(data[a]) < th) a++;
  while (z > a && Math.abs(data[z]) < th) z--;
  data = data.slice(Math.max(0, a - 1300), Math.min(data.length, z + 1300));
  let lp = 0; const k = 1 - Math.exp((-2 * Math.PI * 2500) / SR);
  for (let i = 0; i < data.length; i++) { lp += k * (data[i] - lp); data[i] = data[i] + 0.35 * (data[i] - lp); }
  const g = 0.84 / (peak(data) || 1);
  for (let i = 0; i < data.length; i++) data[i] *= g;
  for (let i = 0; i < 400 && i < data.length; i++) { data[i] *= i / 400; data[data.length - 1 - i] *= i / 400; }
  writeWav(wav, data);
  encode(wav, m4a, 128);
  return { file: `${name}.m4a`, dur: +(data.length / SR).toFixed(3) };
}

/* ------------------------------------------------------------ the music (synthesised) */
const BPM = 120, BEAT = 60 / BPM, BAR = 4 * BEAT;
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
let seed = 0x5eed;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1; };
const PROG = [ // I – V – vi – IV in C, voice-led
  { root: 48, notes: [60, 64, 67] }, { root: 43, notes: [59, 62, 67] },
  { root: 45, notes: [57, 60, 64] }, { root: 41, notes: [57, 60, 65] },
];
const HOOK = [ // [beat in the 4-bar phrase, midi, beats]
  [0, 76, 1], [1, 79, 0.5], [1.5, 81, 0.5], [2, 79, 1], [3.5, 76, 0.5],
  [4, 74, 1], [5, 79, 0.5], [5.5, 74, 0.5], [6, 71, 1.5],
  [8, 72, 1], [9, 76, 0.5], [9.5, 81, 0.5], [10, 79, 1], [11, 76, 1],
  [12, 77, 1], [13, 76, 0.5], [13.5, 74, 0.5], [14, 72, 2],
];
class Mix {
  constructor(sec) {
    this.n = Math.ceil(sec * SR);
    const mk = () => ({ L: new Float32Array(this.n), R: new Float32Array(this.n) });
    this.drums = mk(); this.music = mk(); this.fx = mk(); this.kicks = [];
  }
  put(bus, t, len, fn, gain = 1, pan = 0) { // fn(time since start, sample index from start) -> sample
    pan = Math.max(-1, Math.min(1, pan));
    const s0 = Math.round(t * SR), n = Math.round(len * SR), gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0; i < n; i++) { const j = s0 + i; if (j < 0) continue; if (j >= this.n) break; const v = fn(i / SR, i); bus.L[j] += v * gl; bus.R[j] += v * gr; }
  }
  kick(t, v = 1) {
    this.kicks.push(t); let ph = 0;
    this.put(this.drums, t, 0.42, (x) => { const f = 46 + 120 * Math.exp(-x / 0.032); ph += (2 * Math.PI * f) / SR; return (Math.sin(ph) * Math.exp(-x / 0.14) + (x < 0.004 ? rnd() * 0.5 : 0)) * v; });
  }
  clap(t, v = 1) {
    let lp = 0, hp = 0, prev = 0;
    for (const [d, side] of [[0, -0.25], [0.012, 0.25]]) {
      this.put(this.drums, t + d, 0.3, (x) => {
        const nz = rnd(); lp += 0.45 * (nz - lp); hp = 0.8 * (hp + lp - prev); prev = lp;
        const env = x < 0.02 ? Math.exp(-((x % 0.0095) / 0.003)) : Math.exp(-(x - 0.02) / 0.075);
        return hp * env * v * 0.9;
      }, 1, side);
    }
  }
  hat(t, v = 1, open = false) {
    let a = 0, b = 0, pa = 0, pb = 0;
    this.put(this.drums, t, open ? 0.35 : 0.08, (x) => { const nz = rnd(); a = 0.6 * (a + nz - pa); pa = nz; b = 0.6 * (b + a - pb); pb = a; return b * Math.exp(-x / (open ? 0.1 : 0.022)) * v * 0.55; }, 1, 0.3);
  }
  crash(t, v = 1) {
    let a = 0, pa = 0, c = 0, pc = 0;
    this.put(this.drums, t, 3.2, (x) => { const nz = rnd(); a = 0.7 * (a + nz - pa); pa = nz; return a * Math.exp(-x / 1.1) * v * 0.32; }, 1, -0.35);
    this.put(this.drums, t, 3.2, (x) => { const nz = rnd(); c = 0.7 * (c + nz - pc); pc = nz; return c * Math.exp(-x / 1.1) * v * 0.32; }, 1, 0.35);
  }
  boom(t, v = 1) { let ph = 0; this.put(this.drums, t, 2.2, (x) => { ph += (2 * Math.PI * (52 + 30 * Math.exp(-x / 0.08))) / SR; return Math.sin(ph) * Math.exp(-x / 0.55) * v; }); }
  riser(t0, t1, v = 1) {
    let lp = 0; const T = t1 - t0;
    this.put(this.fx, t0, T, (x) => { const p = x / T, fc = 300 + 7000 * p * p, k = 1 - Math.exp((-2 * Math.PI * fc) / SR); lp += k * (rnd() - lp); return lp * p * p * v * 0.5 * (x > T - 0.012 ? (T - x) / 0.012 : 1); });
  }
  bass(t, midi, dur, v = 1) {
    const f = mtof(midi); let ph = 0, l1 = 0, l2 = 0;
    this.put(this.music, t, dur + 0.03, (x) => {
      ph = (ph + f / SR) % 1;
      const saw = 2 * ph - 1, sq = ph < 0.5 ? 1 : -1, fc = 320 + 1400 * Math.exp(-x / 0.07), k = 1 - Math.exp((-2 * Math.PI * fc) / SR);
      l1 += k * ((saw * 0.7 + sq * 0.3) - l1); l2 += k * (l1 - l2);
      const env = Math.min(1, x / 0.004) * (x > dur ? Math.max(0, 1 - (x - dur) / 0.03) : 1);
      return (l2 + 0.35 * Math.sin(2 * Math.PI * f * 0.5 * x)) * env * v * 0.55;
    });
  }
  stab(t, notes, dur, v = 1) {
    notes.forEach((m, i) => {
      for (const det of [-0.0045, 0.0045]) {
        const f = mtof(m + 12) * (1 + det); let ph = rnd() * 0.5 + 0.5, l1 = 0, l2 = 0;
        this.put(this.music, t, dur + 0.25, (x) => {
          ph = (ph + f / SR) % 1;
          const fc = 700 + 3800 * Math.exp(-x / 0.07), k = 1 - Math.exp((-2 * Math.PI * fc) / SR);
          l1 += k * ((2 * ph - 1) - l1); l2 += k * (l1 - l2);
          return l2 * Math.min(1, x / 0.003) * Math.exp(-x / 0.16) * v * 0.16;
        }, 1, (i - 1) * 0.45 + det * 40);
      }
    });
  }
  pad(t, notes, dur, v = 1) {
    notes.forEach((m, i) => {
      for (const det of [-0.006, 0, 0.006]) {
        const f = mtof(m) * (1 + det); let ph = rnd() * 0.5 + 0.5, l1 = 0, l2 = 0; const k = 1 - Math.exp((-2 * Math.PI * 1100) / SR);
        this.put(this.music, t, dur + 0.9, (x) => {
          ph = (ph + f / SR) % 1; l1 += k * ((2 * ph - 1) - l1); l2 += k * (l1 - l2);
          const env = Math.min(1, x / 0.5) * (x > dur ? Math.max(0, 1 - (x - dur) / 0.9) : 1);
          return l2 * env * v * 0.07;
        }, 1, (i - 1) * 0.5 + det * 50);
      }
    });
  }
  bell(t, midi, v = 1, pan = 0) {
    const f = mtof(midi);
    this.put(this.fx, t, 0.9, (x) => { const w = 2 * Math.PI * f * x; return (Math.sin(w) + 0.45 * Math.sin(2 * w) * Math.exp(-x / 0.12) + 0.18 * Math.sin(3.01 * w) * Math.exp(-x / 0.05)) * Math.exp(-x / 0.3) * Math.min(1, x / 0.002) * v * 0.14; }, 1, pan);
  }
  lead(t, midi, beats, v = 1) {
    const f = mtof(midi), dur = beats * BEAT; let ph = 0, l1 = 0, l2 = 0;
    this.put(this.fx, t, dur + 0.45, (x) => {
      ph = (ph + (f * (1 + 0.003 * Math.sin(2 * Math.PI * 5.5 * x) * Math.min(1, x / 0.3))) / SR) % 1;
      const fc = 900 + 2600 * Math.exp(-x / 0.16), k = 1 - Math.exp((-2 * Math.PI * fc) / SR);
      l1 += k * ((2 * ph - 1) * 0.6 + Math.sin(2 * Math.PI * ph) * 0.5 - l1); l2 += k * (l1 - l2);
      const env = Math.min(1, x / 0.005) * Math.exp(-x / 0.55) * (x > dur ? Math.max(0, 1 - (x - dur) / 0.45) : 1);
      return l2 * env * v * 0.3;
    });
  }
  /* sidechain the music to the kicks, a ping-pong delay on the fx bus, sum, soft-clip, normalise */
  master(target = 0.89) {
    const { n } = this, L = new Float32Array(n), R = new Float32Array(n);
    const ks = this.kicks.map((t) => Math.round(t * SR)).sort((a, b) => a - b); let ki = -1;
    const dL = Math.round(BEAT * 0.75 * SR), dR = Math.round(BEAT * 0.5 * SR), bl = new Float32Array(n), br = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      while (ki + 1 < ks.length && ks[ki + 1] <= i) ki++;
      const pump = ki < 0 ? 1 : 1 - 0.55 * Math.exp(-(i - ks[ki]) / SR / 0.1);
      const xl = this.fx.L[i], xr = this.fx.R[i], dl = i >= dL ? bl[i - dL] : 0, dr = i >= dR ? br[i - dR] : 0;
      bl[i] = xl + 0.38 * dr; br[i] = xr + 0.38 * dl;
      L[i] = this.drums.L[i] + this.music.L[i] * pump + xl + 0.3 * dl;
      R[i] = this.drums.R[i] + this.music.R[i] * pump + xr + 0.3 * dr;
    }
    const drive = 1.4, norm = Math.tanh(drive);
    for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i] * drive) / norm; R[i] = Math.tanh(R[i] * drive) / norm; }
    const g = target / (peak(L, R) || 1);
    for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g; }
    for (let i = 0; i < Math.min(n, 2205); i++) { const f = i / 2205; L[i] *= f; R[i] *= f; }
    return { L, R };
  }
}
/* one bar of a section. o: {kick, clap, hats: 0|1|2 (offbeats | +16ths), bass, stabs, pad, arp, lead} as volumes */
function bar(mx, t, b, o, hookBar) {
  const c = PROG[b % 4];
  if (o.pad) mx.pad(t, c.notes, BAR - 0.05, o.pad);
  for (let q = 0; q < 8; q++) {
    const tq = t + q * BEAT / 2;
    if (o.kick && q % 2 === 0) mx.kick(tq, o.kick);
    if (o.clap && (q === 2 || q === 6)) mx.clap(tq, o.clap);
    if (o.hats && q % 2 === 1) mx.hat(tq, 0.9 * o.hatsV, q === 7 && b % 4 === 3);
    if (o.hats === 2 && q % 2 === 0) mx.hat(tq + BEAT / 4, 0.4 * o.hatsV);
    if (o.bass) mx.bass(tq, c.root + (q % 2 ? 12 : 0), BEAT / 2 * 0.8, o.bass * (q % 2 ? 1 : 0.75));
    if (o.stabs && q % 2 === 1) mx.stab(tq, c.notes, 0.14, o.stabs);
    if (o.arp) { const arp = [c.notes[0], c.notes[1], c.notes[2], c.notes[1] + 12, c.notes[2], c.notes[1], c.notes[0] + 12, c.notes[2]]; mx.bell(tq, arp[q] + 12, o.arp, q % 2 ? 0.4 : -0.4); }
  }
  if (o.lead && hookBar != null) for (const [beat, m, len] of HOOK) if (Math.floor(beat / 4) === hookBar) mx.lead(t + (beat - hookBar * 4) * BEAT, m, len, o.lead);
}
const SECTIONS = {
  intro: { pad: 0.9, arp: 0.7 },
  lift: { pad: 0.7, arp: 0.6, bass: 0.7, hats: 1, hatsV: 0.7 },
  build: { pad: 0.5, arp: 0.5, bass: 0.8, hats: 1, hatsV: 0.9, kick: 0.85 },
  full: { pad: 0.35, arp: 0.35, bass: 1, hats: 2, hatsV: 1, kick: 1, clap: 0.8, stabs: 1 },
  hook: { pad: 0.35, arp: 0.25, bass: 1, hats: 2, hatsV: 1, kick: 1, clap: 0.8, stabs: 0.85, lead: 1 },
  breakdown: { pad: 0.8, arp: 0.6, bass: 0.6, hats: 1, hatsV: 0.6 },
};
function renderBed() {
  const O = 1.0, BARS = 150, mx = new Mix(O + BARS * BAR + 3);
  const plan = (b) => b < 4 ? "intro" : b < 8 ? "lift" : b < 12 ? (b < 10 ? "build" : "build+clap")
    : b < 49 ? "full" : b < 74 ? "hook" : b < 89 ? "breakdown" : b < 97 ? "full" : b < 123 ? "hook" : "full";
  for (let b = 0; b < BARS; b++) {
    const t = O + b * BAR, p = plan(b);
    const o = p === "build+clap" ? { ...SECTIONS.build, clap: 0.6, hats: 2, hatsV: 0.9 } : SECTIONS[p];
    bar(mx, t, b, o, o.lead ? b % 4 : null);
    if ([12, 49, 89].includes(b)) { mx.crash(t, 1); mx.boom(t, 0.9); }
    else if (o.kick && b % 8 === 0) mx.crash(t, 0.55);
  }
  mx.riser(O + 10 * BAR, O + 12 * BAR, 1);   // into the drop at 25 s (Sign up)
  mx.riser(O + 87 * BAR, O + 89 * BAR, 0.9); // out of the breakdown (the vote)
  return mx.master();
}
function renderOutro() {
  const O = 0.5, mx = new Mix(O + 16 * BAR + 3.6);
  for (let b = 0; b < 14; b++) { const t = O + b * BAR; bar(mx, t, b, SECTIONS.hook, b % 4); if (b === 0 || b === 8) mx.crash(t, b ? 0.6 : 0.9); }
  bar(mx, O + 14 * BAR, 14, { pad: 0.8, arp: 0.7, bass: 0.6, hats: 2, hatsV: 0.8 }, null);
  mx.riser(O + 14 * BAR, O + 16 * BAR, 1);
  for (let q = 0; q < 4; q++) mx.stab(O + 15 * BAR + q * BEAT, PROG[3].notes, 0.12, 0.8); // four stabs into the hit
  const hit = O + 16 * BAR;                                                                 // 32.5 s
  mx.kick(hit, 1.2); mx.boom(hit, 1.1); mx.crash(hit, 1.2); mx.stab(hit, [60, 64, 67, 72], 0.5, 1.4); mx.pad(hit, [48, 55, 60, 64, 67], 1.5, 1.4); mx.bell(hit, 84, 1, 0); mx.bell(hit + 0.004, 91, 0.6, 0.3);
  return { ...mx.master(), hitAt: hit };
}
function renderSfx(kind) {
  const mx = new Mix(kind === "gavel" ? 1.2 : 1.6);
  if (kind === "whoosh") { let lp = 0; mx.put(mx.fx, 0, 0.9, (x) => { const p = x / 0.9, fc = 400 + 5000 * Math.sin(Math.PI * p), k = 1 - Math.exp((-2 * Math.PI * fc) / SR); lp += k * (rnd() - lp); return lp * Math.sin(Math.PI * p) ** 2 * 1.6; }); }
  if (kind === "ding") { mx.bell(0, 84, 2.2, -0.2); mx.bell(0.09, 91, 2.2, 0.2); mx.bell(0.18, 96, 1.6, 0); }
  if (kind === "thud") { mx.boom(0, 1.2); mx.kick(0, 1); let ph = 0; mx.put(mx.music, 0, 0.5, (x) => { ph = (ph + (220 - 260 * x) / SR) % 1; return (2 * ph - 1) * Math.exp(-x / 0.18) * 0.35; }); }
  if (kind === "gavel") { mx.kick(0, 1); mx.clap(0, 1.2); mx.kick(0.28, 1); mx.clap(0.28, 1.2); mx.bell(0.3, 79, 1.2, 0); }
  // no fade-in: an effect starts on the hit
  const { n } = mx, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = mx.drums.L[i] + mx.music.L[i] + mx.fx.L[i]; R[i] = mx.drums.R[i] + mx.music.R[i] + mx.fx.R[i]; }
  const g = 0.8 / (peak(L, R) || 1);
  for (let i = 0; i < n; i++) { L[i] = Math.tanh(L[i] * g * 1.2) / Math.tanh(1.2); R[i] = Math.tanh(R[i] * g * 1.2) / Math.tanh(1.2); }
  return { L, R };
}
function writeAudio(name, { L, R }, kbps = 192) {
  const wav = path.join(OUT, `${name}.wav`);
  writeWav(wav, L, R); encode(wav, path.join(OUT, `${name}.m4a`), kbps);
  return { file: `${name}.m4a`, dur: +(L.length / SR).toFixed(3) };
}

/* ------------------------------------------------------------ main */
const manifestFile = path.join(OUT, "ad.json");
const old = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, "utf8")) : {};
const man = { made: new Date().toISOString(), voice: null, steps: {}, music: old.music || null, sfx: old.sfx || null };
const voice = opt("--voice") || COPY.voice.name, rate = Number(opt("--rate") || COPY.voice.rate);
man.voice = { name: voice, rate };
const t0 = Date.now();
if (ONLY !== "music") {
  for (const [id, s] of Object.entries(COPY.steps)) {
    const e = { delay: s.delay ?? 0.35, supers: s.supers || [] };
    if (s.vo) e.vo = renderVoice(`vo-${id}`, s.vo, voice, rate);
    if (s.cue) e.cue = renderVoice(`vo-${id}-cue`, s.cue, voice, rate);
    if (s.extra) e.extra = s.extra.map((x, i) => ({ at: x.at, ...renderVoice(`vo-${id}-x${i}`, x.vo, voice, rate) }));
    man.steps[id] = e;
    console.log(`voice  ${id.padEnd(10)} ${e.vo ? e.vo.dur.toFixed(1) + " s" : ""}${e.cue ? ` + cue ${e.cue.dur.toFixed(1)} s` : ""}${e.extra ? e.extra.map((x) => ` + at ${x.at}s ${x.dur.toFixed(1)} s`).join("") : ""}`);
  }
} else man.steps = old.steps || {};
if (ONLY !== "voice") {
  const bed = writeAudio("bed", renderBed()); console.log(`music  bed        ${bed.dur.toFixed(1)} s`);
  const o = renderOutro(); const outro = { ...writeAudio("outro", o), hitAt: +o.hitAt.toFixed(3) }; console.log(`music  outro      ${outro.dur.toFixed(1)} s (the hit at ${outro.hitAt} s)`);
  man.music = { bed, outro, gain: 0.62, duck: 0.2 };
  man.sfx = {};
  for (const k of ["whoosh", "ding", "thud", "gavel"]) man.sfx[k] = writeAudio(`sfx-${k}`, renderSfx(k), 160);
  console.log(`sfx    ${Object.keys(man.sfx).join(", ")}`);
}
writeFileSync(manifestFile, JSON.stringify(man, null, 2) + "\n");
console.log(`\nwrote ${path.relative(ROOT, OUT)}/ (ad.json + ${Object.keys(man.steps).length} voice steps) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
