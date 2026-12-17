/* What happens to a TAKE (a natural recording of a line or of many lines: a person, or a neural voice) on its way into the ad.
   Used by ad-render.mjs (npm run demo:ad) and, as a command, by voice-make.py: so a sample, a check and the film sound the same.
     decode      any file, any sample rate, any channels -> one channel at 44.1 kHz
     hear        what the Mac's own recogniser hears, word by word with times (macOS 26, offline, nothing is sent or downloaded);
                 null where there is none: then everything below goes by the silences alone
     cutLines    one long recording -> its lines, in the order of the script. A line that was said twice: the last time counts
     cutPhrases  a line -> its phrases: cut at the pause where "..." or a full stop is written
     fit         the phrases on their moments, inside the line's slot: first the pauses give way, then the pace (at most 6 %)
     finish      a light chain: high-pass, a noisy room held down between words, a little warmth, gentle compression, the esses, a
                 trace of room, then every line equally loud (-18 LUFS). The melody is never touched
   As a command: node scripts/demo/voice-take.mjs < job.json (see the end) */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SR, biquad, fdn, limit, lufs } from "./ad-score.mjs";

export const VOICE_LUFS = -18;
export const MOST = 1.06; // the most a take is sped up
export const PACE = 192, SLOWEST = 1 / 1.12; // a neural voice reads too fast for this film: brought down to so many words a minute, its sound at most 12 % longer
const LEAD = 0.03, TAIL = 0.28; // s: before the first sound, and the fade after the last
const db = (p) => 10 * Math.log10(p + 1e-12), clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ------------------------------------------------------------ the words */
/* text -> [{text, brk}]: brk = the pause before it: "sentence" | "beat" (after a full stop and "...") | "breath" ("..." inside a
   sentence). A phrase that goes on gets a comma, so the voice stays up; "..." itself is never spoken (a voice hesitates on it) */
export function phrasesOf(text) {
  const out = [];
  String(text).replace(/\s*(?:\.\.\.|…)\s*/g, " … ").trim().split(/\s*…\s*/).forEach((part) => {
    if (!part) return;
    part.split(/(?<=[.!?])\s+/).forEach((t, j) => out.push({ text: t, brk: j ? "sentence" : !out.length ? null : /[.!?,]$/.test(out[out.length - 1].text) ? "beat" : "breath" }));
    const last = out[out.length - 1];
    if (!/[.!?,;:]$/.test(last.text)) last.open = true; // "word..." : it isn't over
  });
  out.forEach((p) => { if (p.open) p.text += ","; });
  return out;
}
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split(" "), NTH = { "1st": "first", "2nd": "second", "3rd": "third", "4th": "fourth", "5th": "fifth" };
export const inWords = (n) => (n < 20 ? ONES[n] : n < 100 ? TENS[(n / 10) | 0] + (n % 10 ? " " + ONES[n % 10] : "") : n < 1000 ? ONES[(n / 100) | 0] + " hundred" + (n % 100 ? " " + inWords(n % 100) : "") : String(n));
export const wordsOf = (t) => String(t).toLowerCase().replace(/[’']/g, "").replace(/\b\d(?:st|nd|rd|th)\b/g, (m) => NTH[m] || m).replace(/\d+/g, (m) => ` ${inWords(+m)} `).split(/[^a-z0-9]+/).filter(Boolean);
/* how alike two words sound, 0 to 1: the recogniser writes "Ali's" for "Ollie's" and "prove" for "proof" */
const bones = (w) => w.replace(/ph/g, "f").replace(/(.)\1/g, "$1").replace(/[aeiouyhw]/g, "").replace(/v/g, "f").replace(/z/g, "s").replace(/d/g, "t").replace(/b/g, "p").replace(/[cqg]/g, "k") || w[0];
function alike(a, b) {
  if (a === b) return 1;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { let p = d[0]; d[0] = i; for (let j = 1; j <= b.length; j++) { const q = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; } }
  const s = 1 - d[b.length] / Math.max(a.length, b.length);
  return bones(a) === bones(b) ? Math.max(0.8, s) : s >= 0.6 ? s : 0;
}
/* the script's words against the heard ones: {score (0 to 1), pairs: [[script word, heard word]], missing, extra} */
function align(want, got) {
  const n = want.length, m = got.length, S = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let i = 1; i <= n; i++) S[i][0] = -i * 0.6;
  for (let j = 1; j <= m; j++) S[0][j] = -j * 0.3;
  const hit = (i, j) => { const a = alike(want[i - 1], got[j - 1]); return a ? a : -0.5; };
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) S[i][j] = Math.max(S[i - 1][j - 1] + hit(i, j), S[i - 1][j] - 0.6, S[i][j - 1] - 0.3);
  const pairs = [];
  for (let i = n, j = m; i > 0 && j > 0;) {
    if (Math.abs(S[i][j] - (S[i - 1][j - 1] + hit(i, j))) < 1e-5) { if (alike(want[i - 1], got[j - 1])) pairs.unshift([i - 1, j - 1]); i--; j--; } else if (Math.abs(S[i][j] - (S[i - 1][j] - 0.6)) < 1e-5) i--; else j--;
  }
  return { score: Math.max(0, S[n][m]) / (n || 1), pairs, missing: want.filter((_, i) => !pairs.some((p) => p[0] === i)), extra: got.filter((_, j) => !pairs.some((p) => p[1] === j)) };
}

/* ------------------------------------------------------------ files */
const WORK = () => (WORK.dir ||= (process.on("exit", () => rmSync(WORK.dir, { recursive: true, force: true })), mkdtempSync(path.join(os.tmpdir(), "receipts-take-"))));
let nth = 0;
const tmp = (ext) => path.join(WORK(), `${++nth}.${ext}`);
export function readWav(file) { // PCM 16/24/32 or float, any chunks -> {sr, ch: [Float32Array]}
  const b = readFileSync(file);
  let o = 12, f = null, d = null;
  while (o + 8 <= b.length) {
    const id = b.toString("latin1", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") { f = { tag: b.readUInt16LE(o + 8), n: b.readUInt16LE(o + 10), sr: b.readUInt32LE(o + 12), bits: b.readUInt16LE(o + 22) }; if (f.tag === 0xfffe) f.tag = b.readUInt16LE(o + 32); }
    if (id === "data") d = b.subarray(o + 8, Math.min(b.length, o + 8 + size));
    o += 8 + size + (size & 1);
  }
  if (!f || !d || ![1, 3].includes(f.tag) || f.bits < 16) throw new Error(`${file}: not a plain wav file`);
  const w = f.bits / 8, n = Math.floor(d.length / (w * f.n)), ch = Array.from({ length: f.n }, () => new Float32Array(n));
  const at = f.tag === 3 ? (p) => d.readFloatLE(p) : w === 2 ? (p) => d.readInt16LE(p) / 32768 : w === 3 ? (p) => d.readIntLE(p, 3) / 8388608 : (p) => d.readInt32LE(p) / 2147483648;
  for (let i = 0; i < n; i++) for (let c = 0; c < f.n; c++) ch[c][i] = at((i * f.n + c) * w);
  return { sr: f.sr, ch };
}
export function writeWav(file, x, sr = SR) { // one channel, 16 bit, in one move
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(clamp(x[i], -1, 1) * 32767), 44 + i * 2);
  writeFileSync(file + ".part", b); renameSync(file + ".part", file);
}
const convert = (args, file) => { try { execFileSync("afconvert", args, { stdio: ["ignore", "ignore", "pipe"] }); } catch (e) { throw new Error(`can't read ${file}: ${String((e && e.stderr) || e).trim().split("\n")[0]}`); } };
/* to SR: a windowed sinc (64 taps at the lower rate, Kaiser), by table */
export function resample(x, from) {
  if (from === SR) return x;
  const r = SR / from, cut = Math.min(1, r) * 0.96, half = Math.ceil(32 / Math.min(1, r)), N = 512, I0 = (v) => { let s = 1, t = 1; for (let k = 1; k < 25; k++) { t *= (v / 2 / k) ** 2; s += t; } return s; }, top = I0(9);
  const h = Float64Array.from({ length: half * N + 2 }, (_, i) => { const t = i / N; return t >= half ? 0 : cut * (t ? Math.sin(Math.PI * cut * t) / (Math.PI * cut * t) : 1) * (I0(9 * Math.sqrt(1 - (t / half) ** 2)) / top); });
  const y = new Float32Array(Math.round(x.length * r));
  for (let i = 0; i < y.length; i++) {
    const c = i / r, a = Math.max(0, Math.ceil(c - half)), b = Math.min(x.length - 1, Math.floor(c + half));
    let s = 0;
    for (let j = a; j <= b; j++) { const t = Math.abs(j - c) * N, k = t | 0; s += x[j] * (h[k] + (h[k + 1] - h[k]) * (t - k)); }
    y[i] = s;
  }
  return y;
}
/* any audio file -> one channel at SR. A stereo file: both sides, or the louder one when the other is empty */
export function decode(file) {
  let w = null;
  if (/\.wav$/i.test(file)) try { w = readWav(file); } catch {} // a plain one needs no help (starting afconvert costs more than the work)
  if (!w) { const f = tmp("wav"); convert(["-f", "WAVE", "-d", `LEF32@${SR}`, "-r", "127", "--src-complexity", "bats", file, f], file); w = readWav(f); rmSync(f, { force: true }); }
  const e = w.ch.map((c) => c.reduce((s, v) => s + v * v, 0)), top = Math.max(...e), use = w.ch.filter((_, i) => e[i] > top * 0.1);
  if (!(top > 0)) throw new Error(`${file} is silent`);
  return resample(use.length === 1 ? use[0] : use[0].map((_, i) => use.reduce((s, c) => s + c[i], 0) / use.length), w.sr);
}
export function writeM4a(file, x, kbps = 128) {
  const wav = tmp("wav"), m4a = tmp("m4a");
  writeWav(wav, x);
  convert(["-f", "m4af", "-d", "aac", "-b", String(kbps * 1000), wav, m4a], file);
  execFileSync("cp", [m4a, file + ".part"]); renameSync(file + ".part", file);
  rmSync(wav, { force: true }); rmSync(m4a, { force: true });
}

/* ------------------------------------------------------------ hearing: Apple's recogniser on this Mac (a few lines of Swift, compiled once) */
const SWIFT = `import Foundation
import Speech
import AVFoundation
@main struct Hear { static func main() async {
  guard #available(macOS 26, *), SpeechTranscriber.isAvailable, await SpeechTranscriber.installedLocales.contains(where: { $0.identifier == "en_US" }) else { print("none"); return }
  for f in CommandLine.arguments.dropFirst() {
    var out: [String: Any] = ["file": f]
    do {
      let t = SpeechTranscriber(locale: Locale(identifier: "en_US"), transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange])
      let a = SpeechAnalyzer(modules: [t])
      let got = Task { () throws -> [[Any]] in
        var w: [[Any]] = []
        for try await r in t.results { for run in r.text.runs {
          let s = String(r.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines)
          if !s.isEmpty, let x = run.audioTimeRange { w.append([s, x.start.seconds, x.end.seconds]) }
        } }
        return w
      }
      if let last = try await a.analyzeSequence(from: AVAudioFile(forReading: URL(fileURLWithPath: f))) { try await a.finalizeAndFinish(through: last) } else { await a.cancelAndFinishNow() }
      out["words"] = try await got.value
    } catch { out["error"] = String(describing: error) }
    if let d = try? JSONSerialization.data(withJSONObject: out) { print(String(data: d, encoding: .utf8)!) }
  }
} }
`;
let ear;
function earPath() {
  if (ear !== undefined) return ear;
  ear = null;
  if (process.env.VOICE_NO_EAR) return ear;
  const bin = path.join(os.tmpdir(), `receipts-hear-${createHash("sha1").update(SWIFT).digest("hex").slice(0, 10)}`);
  try {
    if (!existsSync(bin)) { const src = tmp("swift"); writeFileSync(src, SWIFT); execFileSync("/usr/bin/swiftc", ["-parse-as-library", "-O", src, "-o", bin + ".part"], { stdio: "ignore", timeout: 120000 }); renameSync(bin + ".part", bin); }
    if (execFileSync(bin, [], { encoding: "utf8", timeout: 20000 }).trim() !== "none") ear = bin;
  } catch {}
  return ear;
}
/* [file] -> per file [{w (as wordsOf), raw, a, b (s)}], or null (no recogniser here, or it failed on that one) */
export function hear(files) {
  const bin = earPath();
  if (!bin || !files.length) return files.map(() => null);
  const by = {};
  for (let k = 0; k < files.length; k += 12) {
    try {
      for (const l of execFileSync(bin, files.slice(k, k + 12), { encoding: "utf8", timeout: 600000, maxBuffer: 1 << 26 }).split("\n")) if (l.startsWith("{")) { const r = JSON.parse(l); by[r.file] = r.words || null; }
    } catch {}
  }
  return files.map((f) => by[f] && by[f].flatMap(([raw, a, b]) => { const ws = wordsOf(raw); return ws.map((w, i) => ({ w, raw, a: a + ((b - a) * i) / ws.length, b: a + ((b - a) * (i + 1)) / ws.length })); }));
}
/* the same for sound in memory. Starting to listen takes longer than listening, so the pieces go in together, silence between them */
export function hearAudio(xs) {
  if (!xs.length || !earPath()) return xs.map(() => null);
  const GAP = 1.6, rolls = [];
  xs.forEach((x, i) => { let r = rolls[rolls.length - 1]; if (!r || r.n > 240 * SR) rolls.push((r = { n: Math.round(0.4 * SR), of: [] })); r.of.push({ i, at: r.n }); r.n += x.length + Math.round(GAP * SR); });
  const out = xs.map(() => null), files = rolls.map((r) => { const y = new Float32Array(r.n), f = tmp("wav"); for (const { i, at } of r.of) y.set(xs[i], at); writeWav(f, y); return f; });
  hear(files).forEach((words, k) => {
    if (!words) return;
    for (const { i, at } of rolls[k].of) { // a word's start may reach back into the silence before it: its end says whose it is
      const a = at / SR, b = a + xs[i].length / SR;
      out[i] = words.filter((w) => w.b > a + 0.06 && w.b <= b + GAP / 2 && w.a < b).map((w) => ({ ...w, a: Math.max(0, w.a - a), b: Math.min(w.b, b) - a }));
    }
  });
  files.forEach((f) => rmSync(f, { force: true }));
  return out;
}

/* ------------------------------------------------------------ sound and silence */
const H = Math.round(0.01 * SR); // 10 ms frames
/* where there is sound: {e (dB per frame), floor, speech, thr, gaps: [{a, b}] (s; the silences of 40 ms and more between two sounds), from, to} */
export function listen(x) {
  const y = biquad(biquad(x.slice(), "highpass", 90), "lowpass", 9000), n = Math.max(1, Math.ceil(y.length / H)), e = new Float32Array(n);
  for (let k = 0; k < n; k++) { let s = 0; const a = k * H, b = Math.min(y.length, a + H); for (let i = a; i < b; i++) s += y[i] * y[i]; e[k] = db(s / Math.max(1, b - a)); }
  const sorted = [...e].filter((v) => v > -110).sort((p, q) => p - q), at = (q) => (sorted.length ? sorted[Math.floor(q * (sorted.length - 1))] : -120);
  const speech = at(0.9), floor = sorted.length < 0.95 * n ? -110 : Math.min(at(0.04), speech - 12), thr = Math.min(speech - 14, Math.max(floor + 9, speech - 36));
  const on = Array.from(e, (v) => v > thr), runs = [];
  for (let k = 0, cur = null; k < n; k++) { if (!on[k]) { cur = null; continue; } if (!cur) runs.push((cur = [k, k + 1])); cur[1] = k + 1; }
  const real = runs.filter(([a, b]) => b - a >= 3 || Math.max(...e.subarray(a, b)) > speech - 12); // a click isn't a word
  const gaps = [];
  for (let i = 1; i < real.length; i++) if (real[i][0] - real[i - 1][1] >= 4) gaps.push({ a: real[i - 1][1] / 100, b: real[i][0] / 100 });
  return { e, floor, speech, thr, gaps, from: real.length ? real[0][0] / 100 : 0, to: real.length ? real[real.length - 1][1] / 100 : 0 };
}
const syllables = (t) => wordsOf(t).reduce((n, w) => n + Math.max(1, (w.replace(/e$/, "").match(/[aeiouy]+/g) || []).length), 0);
/* n texts in [from, to]: which silences lie between them. Long ones, where the texts' lengths expect them. -> n - 1 gaps, or null */
function bySilence(texts, gaps, from, to) {
  const n = texts.length, g = gaps.filter((q) => q.a > from && q.b < to);
  if (n === 1) return [];
  if (g.length < n - 1) return null;
  const syl = texts.map(syllables), all = syl.reduce((a, b) => a + b, 0), quiet = [...g].sort((p, q) => q.b - q.a - (p.b - p.a)).slice(0, n - 1).reduce((s, q) => s + q.b - q.a, 0);
  const pace = Math.max(0.05, (to - from - quiet) / all), off = (d, i) => ((d - syl[i] * pace) / (0.2 + 0.35 * syl[i] * pace)) ** 2, long = (q) => 2.2 * Math.log((q.b - q.a) / 0.1);
  let best = g.map((q) => ({ c: off(q.a - from, 0) - long(q), p: null }));
  const trail = [best];
  for (let i = 1; i < n - 1; i++) { best = g.map((q, j) => { let m = { c: Infinity, p: null }; for (let k = 0; k < j; k++) { const c = best[k].c + off(q.a - g[k].b, i) - long(q); if (c < m.c) m = { c, p: k }; } return m; }); trail.push(best); }
  let j = -1, low = Infinity;
  best.forEach((m, k) => { const c = m.c + off(to - g[k].b, n - 1); if (c < low) { low = c; j = k; } });
  if (j < 0) return null;
  const out = [];
  for (let i = n - 2; i >= 0; i--) { out.unshift(g[j]); j = trail[i][j].p; }
  return out;
}
/* the silence between two heard words (the recogniser gives a pause to the word beside it): the longest one that touches them */
const between = (gaps, u, v) => gaps.filter((q) => q.b > u.a + 0.05 && q.a < v.b - 0.03).reduce((m, q) => (!m || q.b - q.a > m.b - m.a ? q : m), null);

/* a line's phrases in x: [{from, to (s)}], the sound only; glued: it runs on from the phrase before it without a pause (they stay
   together). check = {missing, extra, heard} when somebody listened */
export function cutPhrases(x, texts, words = null) {
  const s = listen(x), n = texts.length;
  if (!(s.to > s.from)) throw new Error("there is nothing in it but silence");
  let cuts = null, check = null, from = s.from, to = s.to;
  if (words && words.length) {
    const owner = texts.flatMap((t, i) => wordsOf(t).map(() => i)), al = align(texts.flatMap(wordsOf), words.map((w) => w.w));
    check = { missing: al.missing, extra: al.extra, heard: words.filter((w, i) => !i || w.raw !== words[i - 1].raw || w.a !== words[i - 1].b).map((w) => w.raw).join(" ") };
    const first = [], last = [];
    for (const [i, j] of al.pairs) { const p = owner[i]; if (first[p] == null) first[p] = j; last[p] = j; }
    if (texts.every((_, i) => first[i] != null)) cuts = texts.slice(1).map((_, i) => between(s.gaps, words[last[i]], words[first[i + 1]]) || { at: words[first[i + 1]].a });
  }
  if (cuts && cuts.some((c, i) => i && (c.a ?? c.at) <= (cuts[i - 1].b ?? cuts[i - 1].at))) cuts = null;
  cuts ||= bySilence(texts, s.gaps, from, to);
  if (!cuts) { // fewer pauses than phrases: by the length of the words, in one piece
    const syl = texts.map(syllables), all = syl.reduce((a, b) => a + b, 0);
    let t = 0;
    cuts = syl.slice(0, -1).map((v) => ({ at: from + ((to - from) * (t += v)) / all }));
  }
  const parts = [{ from }];
  for (const c of cuts) { parts[parts.length - 1].to = c.a ?? c.at; parts.push({ from: c.b ?? c.at, glued: c.a == null }); }
  parts[n - 1].to = to;
  return { parts, sound: s, check };
}
/* one recording of many lines -> [{from, to (s)} | null] (null: not found). By its words (a line said again: the last time counts), else
   by its silences (then every line must be there once, in order) */
export function cutLines(x, texts, words = null) {
  const s = listen(x);
  if (!words || !words.length) {
    const cuts = bySilence(texts, s.gaps.filter((g) => g.b - g.a > 0.2), s.from, s.to);
    return { by: "silences", lines: cuts ? texts.map((_, i) => ({ from: i ? cuts[i - 1].b : s.from, to: i < cuts.length ? cuts[i].a : s.to })) : texts.map(() => null) };
  }
  const heard = words.map((w) => w.w), cand = texts.map((t) => {
    const want = wordsOf(t), out = [];
    for (let j = 0; j < heard.length; j++) {
      if (!alike(want[0], heard[j]) && !(want[1] && alike(want[1], heard[j]))) continue;
      let top = null;
      for (let len = Math.max(1, want.length - 2); len <= want.length + 3 && j + len <= heard.length; len++) { const a = align(want, heard.slice(j, j + len)); if (a.pairs.length && (!top || a.score > top.score + 1e-6)) top = { j, k: j + a.pairs[a.pairs.length - 1][1], score: a.score }; }
      if (top && top.score >= 0.55) out.push({ ...top, worth: (top.score - 0.4) * want.length + j * 1e-4 });
    }
    return out;
  });
  // the best chain of them, in order
  const best = [];
  cand.forEach((list, i) => list.forEach((c) => {
    let m = { v: c.worth, p: null };
    for (const b of best) if (b.i < i && b.c.k < c.j && b.v + c.worth > m.v) m = { v: b.v + c.worth, p: b };
    best.push({ i, c, ...m });
  }));
  const got = texts.map(() => null);
  for (let b = best.reduce((m, v) => (!m || v.v > m.v ? v : m), null); b; b = b.p) got[b.i] = b.c;
  return { by: "words", lines: got.map((c) => {
    if (!c) return null;
    const before = c.j ? between(s.gaps, words[c.j - 1], words[c.j]) : null, after = c.k + 1 < words.length ? between(s.gaps, words[c.k], words[c.k + 1]) : null;
    return { from: before ? before.b : c.j ? words[c.j].a : s.from, to: after ? after.a : c.k + 1 < words.length ? words[c.k].b : s.to, score: c.score, words: words.slice(c.j, c.k + 1) };
  }) };
}
/* a piece of x with a hair of room around it (never into its neighbours), faded */
export function snip(x, from, to, { before = 0.05, after = 0.14, min = 0, max = Infinity } = {}) {
  const a = Math.max(0, Math.round(Math.max(min, from - before) * SR)), b = Math.min(x.length, Math.round(Math.min(max, to + after) * SR)), y = x.slice(a, b);
  const fi = Math.max(1, Math.min(y.length >> 2, Math.round((from - a / SR) * 0.8 * SR))), fo = Math.max(1, Math.min(y.length >> 2, Math.round((b / SR - to) * SR)));
  for (let i = 0; i < fi; i++) y[i] *= i / fi;
  for (let i = 0; i < fo; i++) y[y.length - 1 - i] *= Math.sin(((i / fo) * Math.PI) / 2);
  return { y, lead: from - a / SR, sound: to - from };
}

/* ------------------------------------------------------------ the pace: WSOLA (the waveform is moved in small overlapping pieces, so the pitch stays) */
export function stretch(x, k) { // k = new length / old length
  if (Math.abs(k - 1) < 0.002) return x;
  const W = 2 * Math.round(0.015 * SR), S = W / 2, T = Math.round(0.009 * SR), n = Math.round(x.length * k), y = new Float32Array(n + W), win = Float32Array.from({ length: W }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / W));
  const v = (i) => (i >= 0 && i < x.length ? x[i] : 0);
  for (let i = 0; i < S; i++) y[i] += v(i) * (1 - win[i]);
  let p = 0;
  for (let o = 0; o < n; o += S) {
    if (o) {
      const want = Math.round(o / k), goOn = p + S, like = (q, step) => { let c = 0, a = 1e-9, b = 1e-9; for (let i = 0; i < W; i += step) { const s = v(goOn + i), t = v(q + i); c += s * t; a += s * s; b += t * t; } return c / Math.sqrt(a * b); };
      let top = -2, at = want;
      for (let q = want - T; q <= want + T; q += 6) { const c = like(q, 4); if (c > top) { top = c; at = q; } }
      top = -2;
      for (let q = at - 6, e = at + 6; q <= e; q++) { const c = like(q, 2); if (c > top) { top = c; at = q; } }
      p = at;
    }
    for (let i = 0; i < W; i++) y[o + i] += v(p + i) * win[i];
  }
  return y.slice(0, n);
}

/* ------------------------------------------------------------ the phrases on their moments */
const GAP = { sentence: 0.3, beat: 0.55, breath: 0.3 }; // the pauses a direction doesn't set: after a full stop, "... " after one, "..." inside one
/* parts: [{len (s, the sound), gap (s, the pause the speaker made before it), brk, glued}], how: [{at | gap}], max: the slot.
   slow: {k: the pace it should have when the slot allows it (under 1), gap: the least pause after a full stop}
   -> {on: [s], end, over (s too long, 0 = fits), k (the pace: under 1 = slower, up to MOST), tight} */
export function place(parts, how = [], max = null, slow = null) {
  const wish = parts.map((p, i) => (!i ? 0 : p.glued ? p.gap || 0 : (how[i] || {}).gap ?? (p.brk === "sentence" ? clamp(Math.max(p.gap ?? GAP.sentence, slow ? slow.gap : 0), 0.16, slow ? 0.6 : 0.5) : GAP[p.brk] ?? 0.3)));
  const lay = (k, tight) => {
    const len = parts.map((p) => p.len / k), gap = wish.map((g, i) => (i && !parts[i].glued ? Math.max(Math.min(g, 0.12), g * tight) : g / k)), on = [], late = [];
    for (let i = parts.length - 1, t = max == null ? Infinity : max - TAIL; i >= 0; i--) { late[i] = t - len[i]; t = late[i] - gap[i]; } // the last moment each may start
    let end = 0;
    parts.forEach((p, i) => {
      const soon = i ? end + gap[i] : LEAD, at = p.glued ? null : (how[i] || {}).at; // a mark: there, or as close to it as its neighbours and the slot let it
      const t = i && at == null ? (max == null ? end + wish[i] : Math.max(soon, Math.min(end + wish[i], late[i]))) : Math.max(soon, Math.min(at ?? LEAD, late[i]));
      on.push(t); end = t + len[i];
    });
    return { on, end, k, tight, over: max == null ? 0 : Math.max(0, end + TAIL - max) };
  };
  let r = null;
  if (slow) for (let k = slow.k; k < 0.995; k += 0.01) { r = lay(k, 0.85); if (!r.over) return r; }
  for (const [k, tight] of [[1, 0.75], [1.03, 0.65], [MOST, 0.6], [MOST, 0.35]]) { r = lay(k, tight); if (r.over <= 0.02) break; }
  if (r.over <= 0.02) r.over = 0;
  else if (r.k > 1 && r.over > 0.6) r = { ...lay(1, 0.35) }; // hopeless: then at least at its own pace
  return r;
}

/* ------------------------------------------------------------ the chain */
export const MICS = {
  desk: { warm: 1.5, pres: 1.5, room: 0.055, rt: 0.35 },  // the narrator
  close: { warm: 2.5, pres: 1.0, room: 0.03, rt: 0.28 },  // nearer: the dark, the questions, the last words
};
/* a gentle compressor: an RMS detector (10 ms), a soft knee, attack and release in seconds; returns the most it took, dB */
function compress(x, { thr = -25, ratio = 2.2, knee = 8, att = 0.008, rel = 0.16 } = {}) {
  const kd = Math.exp(-1 / (0.01 * SR)), ka = Math.exp(-1 / (att * SR)), kr = Math.exp(-1 / (rel * SR)), sl = 1 - 1 / ratio;
  let env = 0, g = 0, most = 0;
  for (let i = 0; i < x.length; i++) {
    env = kd * env + (1 - kd) * x[i] * x[i];
    const over = db(env) - thr, gr = over > knee / 2 ? over * sl : over > -knee / 2 ? (sl * (over + knee / 2) ** 2) / (2 * knee) : 0;
    g = -gr < g ? ka * g + (1 - ka) * -gr : kr * g + (1 - kr) * -gr;
    x[i] *= Math.pow(10, g / 20);
    if (g < most) most = g;
  }
  return most;
}
/* the esses: everything over 5.2 kHz steps back (up to 6 dB) while it stands out from the voice around it */
function deess(x, most = 6) {
  const hi = biquad(biquad(x.slice(), "highpass", 5200), "highpass", 5200), kf = Math.exp(-1 / (0.002 * SR)), kr = Math.exp(-1 / (0.03 * SR)), kw = Math.exp(-1 / (0.2 * SR));
  let eh = 0, ew = 0, g = 0;
  for (let i = 0; i < x.length; i++) {
    const h2 = hi[i] * hi[i];
    eh = h2 > eh ? kf * eh + (1 - kf) * h2 : kr * eh + (1 - kr) * h2;
    ew = kw * ew + (1 - kw) * x[i] * x[i];
    const want = Math.min(most, Math.max(0, 10 * Math.log10((eh + 1e-10) / (ew + 1e-8)) + 9) * 0.7);
    g += (want - g) * (want > g ? 0.02 : 0.0015);
    x[i] -= hi[i] * (1 - Math.pow(10, -g / 20));
  }
}
/* a home recording's room: what lies under the threshold steps back (up to 12 dB) */
function expand(x, thr) {
  const kf = Math.exp(-1 / (0.004 * SR)), kr = Math.exp(-1 / (0.06 * SR));
  let env = 0, g = 0;
  for (let i = 0; i < x.length; i++) {
    const p = x[i] * x[i];
    env = p > env ? kf * env + (1 - kf) * p : kr * env + (1 - kr) * p;
    const want = clamp((db(env) - thr) * 0.8, -12, 0);
    g += (want - g) * (want > g ? 0.01 : 0.0006);
    x[i] *= Math.pow(10, g / 20);
  }
}
const peakOf = (x) => { let p = 0; for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); if (v > p) p = v; } return p; };
const scale = (x, g) => { for (let i = 0; i < x.length; i++) x[i] *= g; return x; };
/* a take and its cut -> the line as the film plays it: {x, on, k, over, loud, peak, gr, pace (words a minute, pauses in; was: the take's own)}.
   line: {how, max, mic, slow (bring it down to PACE), phrases: [{text, brk}]} */
export function finish(x, cut, line) {
  const { parts, sound } = cut, mic = MICS[line.mic] || MICS.desk, noisy = sound.floor > sound.speech - 58;
  x = biquad(biquad(x.slice(), "highpass", 75), "highpass", 60);
  if (noisy) expand(x, sound.thr - 3);
  const groups = []; // phrases that run into each other stay in one piece
  parts.forEach((p, i) => { if (p.glued) groups[groups.length - 1].to = p.to; else groups.push({ from: p.from, to: p.to, i }); });
  const spots = parts.map((p, i) => ({ len: p.to - p.from, gap: i ? Math.max(0, p.from - parts[i - 1].to) : 0, brk: line.phrases[i].brk, glued: !!p.glued }));
  const words = wordsOf(line.phrases.map((p) => p.text).join(" ").replace(/\b([A-Z])([A-Z])\b/g, "$1 $2")).length, was = (60 * words) / (parts[parts.length - 1].to - parts[0].from);
  const r = place(spots, line.how || [], line.max ?? null, line.slow ? { k: clamp(PACE / was, SLOWEST, 1), gap: 0.45 } : null), out = new Float32Array(Math.ceil((r.end + TAIL) * SR));
  const cuts = groups.map((g, i) => ({ ...snip(x, g.from, g.to, { min: i ? (groups[i - 1].to + g.from) / 2 : 0, max: i + 1 < groups.length ? (g.to + groups[i + 1].from) / 2 : Infinity }), i: g.i }));
  const loud = cuts.map((c) => lufs([c.y])), ref = loud.reduce((m, v) => m + v, 0) / loud.length;
  cuts.forEach((c, j) => { // a phrase much softer than the others comes up a little, no more: the speaker meant something by it
    const y = stretch(c.y, 1 / r.k), g = Math.pow(10, clamp((ref - loud[j]) * 0.5, -2.5, 2.5) / 20), o = Math.round((r.on[c.i] - c.lead / r.k) * SR);
    for (let i = Math.max(0, -o); i < y.length && o + i < out.length; i++) out[o + i] += y[i] * g;
  });
  biquad(out, "lowshelf", 170, { gain: mic.warm }); biquad(out, "peak", 380, { q: 1, gain: -1 }); biquad(out, "peak", 3200, { q: 0.8, gain: mic.pres });
  scale(out, 0.5 / (peakOf(out) || 1));
  const gr = compress(out);
  deess(out);
  const w = fdn(out, out, { rt60: mic.rt, damp: 6000, size: 0.45, predelay: 0.012, hp: 250 });
  for (let i = 0; i < out.length; i++) out[i] += mic.room * 0.5 * (w.L[i] + w.R[i]);
  let l = lufs([out]);
  for (let k = 0; k < 4 && (k === 0 || Math.abs(VOICE_LUFS - l) > 0.15); k++) { scale(out, Math.pow(10, (VOICE_LUFS - l) / 20)); limit(out, out.slice(), 0.84); l = lufs([out]); }
  for (let i = 0; i < 60 && i < out.length; i++) out[i] *= i / 60;
  for (let i = 0, b = Math.round(0.1 * SR); i < b && i < out.length; i++) out[out.length - 1 - i] *= i / b;
  let p = 0;
  for (let i = 0; i < out.length; i++) { if (!Number.isFinite(out[i])) throw new Error("it came out broken (NaN)"); p = Math.max(p, Math.abs(out[i])); }
  if (p < 0.05) throw new Error("it came out empty");
  return { x: out, on: r.on.map((t) => +t.toFixed(2)), k: r.k, over: r.over, loud: l, peak: p, gr, noisy, was, pace: (60 * words) / (r.end - r.on[0]) };
}

/* ------------------------------------------------------------ judging a take */
/* the voice's pitch, every 10 ms: Hz, 0 where there is none (autocorrelation at 11 kHz) */
export function pitch(x, lo = 60, hi = 400) {
  const D = 4, s = SR / D, y = biquad(biquad(biquad(x.slice(), "lowpass", 900), "lowpass", 900), "highpass", 60).filter((_, i) => i % D === 0), N = Math.round(0.04 * s), hop = Math.round(0.01 * s), A = Math.floor(s / hi), B = Math.ceil(s / lo), out = [];
  for (let o = 0; o + N + B < y.length; o += hop) {
    let e = 0;
    for (let i = 0; i < N; i++) e += y[o + i] * y[o + i];
    if (e / N < 1e-6) { out.push(0); continue; }
    const r = [];
    let top = 0, at = 0;
    for (let k = A; k <= B; k++) { let c = 0, q = 1e-9; for (let i = 0; i < N; i++) { c += y[o + i] * y[o + i + k]; q += y[o + i + k] * y[o + i + k]; } r[k] = c / Math.sqrt(e * q); if (r[k] > top) { top = r[k]; at = k; } }
    for (const d of [3, 2]) { const k = Math.round(at / d); if (k >= A && Math.max(r[k - 1] || 0, r[k], r[k + 1] || 0) > 0.9 * top) { at = k; break; } } // not an octave too low
    out.push(top > 0.6 ? s / at : 0);
  }
  return out.map((f, i, a) => (f && a[i - 1] && a[i + 1] && Math.abs(Math.log2(f / a[i - 1])) < 0.2 && Math.abs(Math.log2(f / a[i + 1])) < 0.2 ? f : 0));
}
/* the voice's colour: how loud each of 14 bands is against the whole (dB). Two people differ by 5 dB and more, one person's lines by 2 or 3 */
export function colour(x) {
  const out = [], all = 10 * Math.log10(x.reduce((s, v) => s + v * v, 0) + 1e-12);
  for (let k = 0, f = 120; k < 14; k++, f *= 1.36) { let e = 0; const y = biquad(biquad(biquad(biquad(x.slice(), "highpass", f), "highpass", f), "lowpass", f * 1.36), "lowpass", f * 1.36); for (let i = 0; i < y.length; i++) e += y[i] * y[i]; out.push(+(10 * Math.log10(e + 1e-12) - all).toFixed(1)); }
  return out;
}
const median = (v) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
/* a line's take in numbers: {secs, over, k, missing, extra, clipped, glued, fall (semitones the last words end under the middle of the voice;
   a statement falls: negative), span (semitones between the low and the high tenth: a flat reading has little), pitch, colour, score (lower = better), why} */
export function judge(x, cut, line) {
  const { parts, check } = cut, f = pitch(x).map((hz, i) => ({ t: i / 100 + 0.02, hz })).filter((p) => p.hz), mid = median(f.map((p) => p.hz)), st = (hz) => 12 * Math.log2(hz / (mid || 1));
  const z = parts[parts.length - 1], tail = f.filter((p) => p.t >= z.from && p.t <= z.to + 0.05).slice(-9).map((p) => st(p.hz)), all = f.map((p) => st(p.hz)).sort((a, b) => a - b);
  const r = place(parts.map((p, i) => ({ len: p.to - p.from, gap: i ? p.from - parts[i - 1].to : 0, brk: line.phrases[i].brk, glued: !!p.glued })), line.how || [], line.max ?? null);
  let clipped = 0;
  for (let i = 2; i < x.length; i++) if (Math.abs(x[i]) > 0.985 && x[i] === x[i - 1] && x[i] === x[i - 2]) clipped++;
  const o = { secs: +(parts.reduce((s, p) => s + p.to - p.from, 0)).toFixed(2), over: +r.over.toFixed(2), k: r.k, missing: check ? check.missing : null, extra: check ? check.extra : null, heard: check ? check.heard : null, clipped,
    glued: parts.filter((p) => p.glued).length, fall: tail.length ? +median(tail).toFixed(1) : 0, span: all.length ? +(all[Math.floor(all.length * 0.9)] - all[Math.floor(all.length * 0.1)]).toFixed(1) : 0, pitch: Math.round(mid), colour: colour(x) };
  const n = line.phrases.reduce((s, p) => s + wordsOf(p.text).length, 0), statement = !/[?,]$/.test(line.phrases[line.phrases.length - 1].text), why = [];
  const bad = (pts, text) => { if (pts > 0) why.push([pts, text]); };
  bad(check ? (4 * (o.missing.length + 0.7 * o.extra.length)) / Math.max(3, n) + (o.missing.length ? 1 : 0) : 0, check && `${o.missing.length ? `missing: ${o.missing.join(" ")}` : ""}${o.missing.length && o.extra.length ? "; " : ""}${o.extra.length ? `extra: ${o.extra.join(" ")}` : ""}`);
  bad(o.over ? 2 + 4 * o.over : (o.k - 1) * 8, o.over ? `${o.over} s too long` : `${Math.round((o.k - 1) * 100)} % faster to fit`);
  bad(Math.min(4, clipped / 10), `${clipped} clipped samples`);
  bad(o.glued * 1.2, "no pause where one is written");
  bad(statement ? clamp((o.fall + 1.5) * 0.35, 0, 2) : 0, `ends ${o.fall > 0 ? "up" : "level"} (${o.fall} semitones)`);
  bad(n > 3 ? clamp((2.5 - o.span) * 0.4, 0, 1) : 0, `flat (${o.span} semitones)`); // how lively is too lively depends on the voice: voice-make.py compares its takes
  return { ...o, score: +why.reduce((s, [p]) => s + p, 0).toFixed(2), why: why.filter(([p]) => p > 0.3).map(([, t]) => t) };
}

/* ------------------------------------------------------------ the command, for voice-make.py: a job on stdin, the answer on stdout (JSON)
   line = {name, max, mic, how, phrases: [{text, brk}]}, as npm run demo:ad -- --list --json prints it
   {do: "cut", takes: [{file, lines: [line], find?}], dir}   every take is one recording of its lines, in order (find: of more than them) -> {ear: bool, takes: [[{name, file (its
                                                      own wav, in dir) , ...judge()} | {name, lost: true}]]}
   {do: "mix", mixes: [{file (.m4a), lines: [{...line, file}]}], pause}    the lines as the film plays them, one after the other -> [{file,
                                                      secs, lines: [{name, on, k, over}]}] */
export const prepare = (x, line, words) => cutPhrases(x, line.phrases.map((p) => p.text), words);
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const job = JSON.parse(readFileSync(0, "utf8")), say = (v) => process.stdout.write(JSON.stringify(v) + "\n");
  if (job.do === "cut") {
    mkdirSync(job.dir, { recursive: true });
    const xs = job.takes.map((t) => decode(t.file)), heard = hearAudio(xs), bits = [];
    const takes = job.takes.map((t, k) => {
      const c = t.lines.length > 1 || t.find ? cutLines(xs[k], t.lines.map((l) => l.phrases.map((p) => p.text).join(" ")), heard[k]).lines : [{ from: 0, to: xs[k].length / SR, words: heard[k] }];
      return t.lines.map((l, i) => {
        if (!c[i]) return { name: l.name, lost: true };
        const prev = c.slice(0, i).filter(Boolean).pop(), next = c.slice(i + 1).find(Boolean), alone = t.lines.length === 1 && !t.find;
        const p = alone ? null : snip(xs[k], c[i].from, c[i].to, { before: 0.12, after: 0.2, min: prev ? (prev.to + c[i].from) / 2 : 0, max: next ? (c[i].to + next.from) / 2 : Infinity }), off = p ? c[i].from - p.lead : 0;
        const b = { name: l.name, file: path.join(job.dir, `${l.name}.${job.tag || "take"}${k + 1}.wav`), line: l, y: p ? p.y : xs[k], words: c[i].words && c[i].words.map((w) => ({ ...w, a: w.a - off, b: w.b - off })) };
        bits.push(b);
        return b;
      });
    });
    const alone = hearAudio(bits.map((b) => b.y)); // and once more on its own: in a passage the sentence around it helps the ear too much
    bits.forEach((b, i) => {
      try {
        Object.assign(b, judge(b.y, prepare(b.y, b.line, b.words), b.line)); writeWav(b.file, b.y);
        const c = alone[i] && b.words && prepare(b.y, b.line, alone[i]).check, n = wordsOf(b.line.text).length;
        if (c && c.missing.length + c.extra.length) { b.score = +(b.score + Math.min(2, (3 * Math.max(c.missing.length, c.extra.length)) / Math.max(3, n))).toFixed(2); b.why.push(`alone it sounds like "${c.heard}"`); }
      } catch (e) { b.lost = true; b.why = [e.message]; }
      delete b.y; delete b.line; delete b.words;
    });
    say({ ear: !!earPath(), takes });
  } else if (job.do === "mix") {
    const all = job.mixes.flatMap((m) => m.lines), xs = all.map((l) => decode(l.file)), heard = hearAudio(xs), gap = Math.round((job.pause ?? 0.6) * SR);
    say(job.mixes.map((m) => {
      const done = m.lines.map((l) => { const i = all.indexOf(l); return finish(xs[i], prepare(xs[i], l, heard[i]), l); }), roll = new Float32Array(done.reduce((n, d) => n + d.x.length + gap, SR));
      let o = Math.round(0.15 * SR);
      for (const d of done) { roll.set(d.x, o); o += d.x.length + gap; }
      mkdirSync(path.dirname(m.file), { recursive: true });
      writeM4a(m.file, roll.subarray(0, o - gap), 160);
      return { file: m.file, secs: +((o - gap) / SR).toFixed(2), lines: done.map((d, i) => ({ name: m.lines[i].name, on: d.on, k: d.k, over: d.over })) };
    }));
  } else throw new Error(`voice-take: no job "${job.do}"`);
}
