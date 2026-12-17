#!/usr/bin/env node
/* npm run demo:ad — renders the interactive ad's sound into demo/.ad/ (gitignored): the voiceover, the score, the effects,
   and ad.json, which the stage page (scripts/demo/stage-ad.js) loads. The script is scripts/demo/ad-copy.json.
     vo-<step>.m4a, vo-<step>-cue.m4a, vo-<step>-x<N>.m4a, and for a line the room branches, one file per outcome:
     vo-<step>-x<N>-<outcome>.m4a (the same words share a file)
                  the voiceover: natural TAKES of the lines (below), each cut at its pauses, its phrases put where "..." is
                  written and on the film's moments (DIRECT), a light chain, every line equally loud (scripts/demo/voice-take.mjs)
     act-<name>.m4a, sfx-<name>.m4a
                  the score and the effects (scripts/demo/ad-score.mjs), synthesised note by note
     film.json, film-act-<name>.m4a, film-sfx-<name>.m4a
                  the recorded film's own score (npm run demo:record; --only film makes just this, in 20 s): the same format, no voice,
                  steps empty (scripts/demo/film-copy.json has them); bar: the montage's bar in seconds; each act also has `at`, its
                  place in the film, and `len`, how long it lasts there (the file goes on for 3 s, for a step that comes late)
     film-music.m4a
                  the same in one piece, every act at its place: 240 s
     ad.json      {voice, finale {hitAt, logoAt}, room, steps, music {acts, gain, duck}, sfx}
       voice = {name, kind: "person" | "neural" | "own" (takes nobody described) | "macos", macos: [lines a macOS voice says],
                missing: [lines without a take: they say nothing], credit?}. macos not empty = NOT to be shared publicly: Apple's
                licence allows its voices for personal, non-commercial use on the Mac only
       steps.<id> = the copy's step as it is, except vo and cue = a LINE, extra = [{at, delay?, ...LINE}]
         LINE = {file, dur, text, on} (on: when each phrase starts, seconds into the file)
              | {by, is: {<outcome>: {file, dur, text, on} | null}} (null: says nothing)
       music.acts.<name> = {file, dur, bpm, loopStart, loopEnd, hitAt?, cutAt?, chords, marks?, sync?}, seconds of the act:
         chords  [{at, chord, notes: [midi, low to high]}] over the whole file, the loop too: what the page may play with it
         marks   named moments (ad-score.mjs)
         sync    [{on, at, q, hold?, delay?}] how the act follows the show: when `on` happens (a cue as in ad-copy.json: "cue",
                 "tap:<label>", "room:<question>"; or "step:<id>"), play on from `at` (q: "now", or "beat" = the next one); until
                 then, go round in `hold` [from, to] (a breath of silence ends it, so the seam is clean); delay: be at `at` that
                 many seconds after `on`, i.e. play on from at - delay, now
       sfx.<name> = {file, dur}: hit, lift, rise; note {root: 62} (pitch it: playbackRate 2 ** ((midi - root) / 12));
                  print {lines: [s], cutAt} (when each line of the receipt starts; the blade)

   THE VOICE: takes in demo/.ad-src/voice/ (gitignored), any sample rate
     <line name>.(wav|mp3|m4a|aiff|caf|flac)   one line. voice.json beside them says who it is: {name, kind, credit, said: {<line>: the
                          words it was made for}}: when the script's words have changed since, that take isn't used
     a neural voice       scripts/demo/voice-make.py writes them all (it reads --list --json)
     you, or a friend     --card writes demo/VOICE-CARD.md, the lines to read; then --from <one long recording> [--who <name>]
                          cuts it into the lines. One file per line works too
   With any take in the folder the voice is that one: a line without a take says NOTHING, and the report names it (--fill lets
   the Mac's voice say those, for a rehearsal). With no takes at all the Mac's best voice speaks: a stand-in, never to be shared.
   OWN MUSIC: demo/.ad-src/music/<act>.(wav|mp3|m4a|aiff): levelled; on the same 120 bpm grid it keeps the act's loop, else it
     loops whole; <act>.json beside it can set {bpm, loopStart, loopEnd, hitAt, cutAt, chords, marks, sync}
   Everything is made here, offline, and only what changed is made again (demo/.ad/keys.json). It prints a report: each line
   against its slot, levels, peaks, each act's loudness second by second.
   Options: --only voice|music|sfx|film|<names, comma-separated>   --force (make everything again)
            --list (every line: name, seconds, words; renders nothing)   --list --json (the same for a generator, by step)
            --use <name>  (demo/.ad-src/voice-<name>/ becomes the film's voice; the old one is put back beside it)
            --card   --from <recording> [--who <name>]   --fill   --voice <name>, --rate <wpm> (the Mac's voice)
            --out, --src <dir> (instead of demo/.ad, demo/.ad-src) */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SR, BPM, ACTS, SFX, FILM_ACTS, FILM_AT, FILM_BAR, FILM_LEN, FILM_SFX, limit, loopSeam, lufs, stats, timeline, dB } from "./ad-score.mjs";
import { cutLines, decode as decodeVoice, finish, hear, hearAudio, MOST, judge, listen, phrasesOf, place, prepare, snip, wordsOf, writeWav as writeMono } from "./voice-take.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const has = (k) => argv.includes(k);
const OUT = path.resolve(opt("--out") || path.join(ROOT, "demo", ".ad")), SRC = path.resolve(opt("--src") || path.join(ROOT, "demo", ".ad-src")), WORK = path.join(OUT, `.work-${process.pid}`);
const COPY = JSON.parse(readFileSync(path.join(HERE, "ad-copy.json"), "utf8"));
const ONLY = opt("--only") ? opt("--only").split(",").map((s) => s.trim()).filter(Boolean) : has("--use") ? ["voice"] : null;
const MUSIC = { gain: 0.7, duck: 0.33 }; // the page's music level, and the factor it ducks the music by under the voice (about 11 LU under it)
const MUSIC_LUFS = -16.5;
const rel = (f) => path.relative(ROOT, f) || f;
const sha = (...x) => createHash("sha1").update(x.join("\0")).digest("hex").slice(0, 16);

/* ============================================================ the direction
   One tone for every line: somebody explains a thing they know well, relaxed and matter-of-fact, about 170 words a minute. No trailer voice, no
   smile, no weight on single words; the pauses are the ones between sentences.
   max   the line's slot in seconds, from its start: what comes next in the show. (Where it says "measured": in runs of the film)
   how   [per phrase, in order: {at: its moment, seconds into the line | gap: the pause before it}]; nothing = the speaker's own pause after a
         full stop, or the one that "..." asks for. A phrase is never earlier than its turn, and gives way when the slot is short
   note  what the reader has to know: for the card (--card)
   is    a branch's own slot and direction. Times in the comments are the step's (stage-player.js, ad-copy.json) */
const DIRECT = {
  "vo-title": { max: 5.9 },                          // 0.6; the silence before the first hit begins at 6.6
  "vo-title-x0": { max: 8.75, note: "Receipts is the app's name" }, // 8.2, out of the hit (8.0); the act is cut at 17
  "vo-create": { max: 3.75 },                        // 0.5; the tap on Suggest tasks, 3.95 (measured)
  "vo-create-x0": { max: 6.9 },                      // 4.15; Create party at 11.1 (measured)
  "vo-create-x1": { max: 2.9 },                      // 11.3; the next step at 14
  "vo-invite": { max: 4 },                           // 0.3; the step lasts 6 s, 4 without a room
  "vo-join": { max: 4 },
  "vo-family": { max: 7.6 },
  "vo-home": { max: 4.1 },                           // 0.5; out of the photo flight; the next line at 4.7
  "vo-home-x0": { max: 9, how: [{ at: 0.9 }] },      // 4.7; "third place" comes with the big #3 (7.4)
  // 0.3; Post is tapped at 7.1 at the earliest, and from 0.4 s before it the music is out (measured: nobody taps, or they tap fast)
  "vo-post": { max: 6.25 },                          // the room can tap from 0.8: what to do comes first
  "vo-post-x0": { max: 2.7 },                        // 0.2 after the question closes; the music is out 2.6 s, the hit 3.1 s after it closes
  "vo-post-cue": { max: 4.3, how: [{ at: 0.32 }] },  // the Post tap: the hit first, then the words
  "vo-reacts": { max: 5.7 },
  "vo-void": { max: 2.2 },                           // 0.4; the next line at 2.6
  "vo-void-x0": { max: 3.5 },                        // 2.6; the photo it is about fills the screen at 5.9
  "vo-void-x1": { max: 4.4 },                        // 0.9 after the question closes; the close-up of the Void button 5.0 s after it (measured)
  "vo-void-x2": { max: 5 },                          // 0.4 after the tap on Void; the next step's first line 5.5 s after it
  "vo-vote": { max: 6.4 },                           // 0.4; the next line at 6.9
  "vo-vote-x0": { max: 3.8 },                        // 6.9; the ballot can be picked from 9.4
  "vo-vote-x1": { max: 2.15 },                       // 3.9 after the tap on Submit; the next step's first line about 6 s after it (measured)
  "vo-standings": { max: 8, is: { none: {}, else: { max: 5.5 } } }, // 0.5; with a room the music is out at 6.0
  "vo-standings-x0": { max: 3, is: { full: { max: 2.4 } } }, // 6.4; one phone lights up at 8.6
  "vo-standings-x1": { max: 3.7 },
  "vo-next": { max: 6.9 },                           // 0.6; the cut to black at 7.5
  "vo-next-x0": { max: 2.2 },                        // 8.0; the last line at 10.2
  "vo-next-x1": { max: 3.05 },                       // 9.4 (nobody picked a goal, so nothing is said at 8.0); the last hit, and the end card, at 12.5
  "vo-next-x2": { max: 2.3 },                        // 10.2
};

/* ------------------------------------------------------------ the copy's lines */
function directionOf(base, outcome) {
  const { is, ...d } = DIRECT[base] || {}, b = is ? is[outcome] || is.else || {} : {};
  return { mic: "desk", how: [], max: null, note: "", ...d, ...b }; // mic: voice-take.mjs, MICS; one for all, it is one person in one place
}
/* every line, in the order it is spoken: {name, base, step, when, text, phrases, how, max, mic, note}; an empty text = says nothing (text: "") */
function linesOf(copy) {
  const out = [], add = (step, base, v, when, at) => {
    if (v == null) return;
    const line = (name, text, outcome, more) => {
      const d = directionOf(base, outcome), phrases = phrasesOf(String(text || "").trim());
      if (d.how.length > phrases.length && text) { d.how = []; d.lost = true; } // the copy's phrases changed: its moments are for other words
      out.push({ name, base, step, when, at, text: String(text || "").trim(), phrases, ...d, ...more });
    };
    if (typeof v === "string") { line(base, v); return; }
    for (const [k, t] of Object.entries(v.is || {})) line(`${base}-${String(k).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, t, k, { by: v.by, outcome: k });
  };
  for (const [id, s] of Object.entries(copy.steps)) {
    const later = (x) => /^(cue$|tap:Post)/.test(String(x.at)), extra = (s.extra || []).map((x, i) => ({ x, i }));
    const put = ({ x, i }) => add(id, `vo-${id}-x${i}`, x.vo, (typeof x.at === "number" ? `${x.at} s in` : String(x.at)) + (x.delay ? ` + ${x.delay} s` : ""), x.at);
    add(id, `vo-${id}`, s.vo, `${s.delay ?? 0.35} s in`, s.delay ?? 0.35);
    extra.filter(({ x }) => !later(x)).forEach(put);
    add(id, `vo-${id}-cue`, s.cue, "at the Post tap", "cue");
    extra.filter(({ x }) => later(x)).forEach(put);
  }
  return out;
}
/* a step's lines as the film can say them, for a voice that needs a whole passage for its melody: one passage with the
   outcomes that say the most, and one more for every line that hasn't been in one. -> [{lines: [name], take: [name]}], take: what it is for */
function passagesOf(lines) {
  const bys = [...new Set(lines.filter((l) => l.by && l.text).map((l) => l.by))], out = [], done = new Set();
  const said = (pick) => [...new Set(lines.map((l) => l.base))].map((b) => { const v = lines.filter((l) => l.base === b); return v[0].by ? v.find((l) => l.outcome === pick[v[0].by]) || v.find((l) => l.outcome === "else") : v[0]; }).filter((l) => l && l.text);
  const go = (pick) => { const ls = said(pick), take = ls.filter((l) => !done.has(l.name)).map((l) => l.name); take.forEach((n) => done.add(n)); if (take.length) out.push({ lines: ls.map((l) => l.name), take }); };
  const fullest = (b) => [...new Set(lines.filter((l) => l.by === b && l.text).map((l) => l.outcome))].map((o) => [o, said({ ...Object.fromEntries(bys.map((x) => [x, "else"])), [b]: o }).length]).reduce((m, v) => (v[1] > m[1] ? v : m))[0];
  go(Object.fromEntries(bys.map((b) => [b, fullest(b)])));
  for (const l of lines) if (l.text && !done.has(l.name)) go({ ...Object.fromEntries(bys.map((b) => [b, "else"])), [l.by]: l.outcome });
  return out;
}

/* ------------------------------------------------------------ the stand-in: the best English voice of this Mac */
const BEST = ["Jamie", "Zoe", "Ava", "Serena", "Nathan", "Evan", "Oliver", "Matilda", "Joelle", "Noelle", "Allison", "Tom", "Samantha", "Stephanie", "Kate", "Susan", "Lee", "Karen", "Daniel"];
const NOVELTY = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
function installedVoices() { // "Ava (Premium)       en_US    # Hello! ..." -> {name, lang, quality}
  let list = "";
  try { list = execFileSync("say", ["-v", "?"], { encoding: "utf8" }); } catch {}
  return list.split("\n").map((l) => /^(.+?)\s{2,}([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#/.exec(l) || /^(.+?)\s([a-z]{2,3}[_-][A-Za-z0-9]+)\s+#/.exec(l)).filter(Boolean)
    .map((m) => ({ name: m[1].trim(), lang: m[2], quality: /\(premium\)/i.test(m[1]) ? "premium" : /\(enhanced\)/i.test(m[1]) ? "enhanced" : "standard" }));
}
function pickVoice(asked, fallback) {
  const all = installedVoices();
  if (asked && asked !== "auto") {
    const v = all.find((x) => x.name.toLowerCase() === asked.toLowerCase()) || all.find((x) => x.name.toLowerCase().startsWith(asked.toLowerCase()));
    if (!v && all.length) console.log(`voice  no voice named "${asked}" is installed (say -v '?' lists them): ${fallback} speaks`);
    return v || all.find((x) => x.name === fallback) || { name: fallback, quality: "standard" };
  }
  const rank = (v) => (v.quality === "premium" ? 0 : 100) + ((i) => (i < 0 ? 50 : i))(BEST.findIndex((b) => v.name.startsWith(b)));
  const good = all.filter((v) => /^en/i.test(v.lang) && v.quality !== "standard" && !NOVELTY.test(v.name)).sort((a, b) => rank(a) - rank(b));
  return good[0] || all.find((x) => x.name === fallback) || all.find((v) => /^en/i.test(v.lang) && !NOVELTY.test(v.name)) || { name: fallback, quality: "standard" };
}
/* the lines in one call of `say` (a call costs seconds), a long pause between two lines, a shorter one between a line's phrases; when the
   cut doesn't add up, one by one. -> [{x, cut}] */
function sayLines(voice, ls) { // ls: [{l, wpm}]
  const talk = (list) => {
    const txt = tmp("txt"), aiff = tmp("aiff");
    writeFileSync(txt, list.map(({ l, wpm }) => `[[rate ${Math.round(wpm)}]] ` + l.phrases.map((p) => p.text.replace(/\[\[/g, "[ [")).join(" [[slnc 650]] ")).join(" [[slnc 2600]] "));
    execFileSync("say", ["-v", voice, "-o", aiff, "-f", txt]);
    const x = decodeVoice(aiff);
    rmSync(txt, { force: true }); rmSync(aiff, { force: true });
    return x;
  };
  const one = (x, l) => ({ x, cut: prepare(x, l, null) });
  if (ls.length > 1) {
    const x = talk(ls), s = listen(x), far = s.gaps.filter((g) => g.b - g.a > 1.9);
    if (far.length === ls.length - 1) return ls.map(({ l }, i) => one(snip(x, i ? far[i - 1].b : s.from, i < far.length ? far[i].a : s.to, { before: 0.2, after: 0.3 }).y, l));
  }
  return ls.map((v) => one(talk([v]), v.l));
}

/* ------------------------------------------------------------ files */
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
function readWav(file) { // 16-bit PCM, any chunks -> one array per channel
  const b = readFileSync(file);
  let o = 12, fmt = null, data = null;
  while (o + 8 <= b.length) {
    const id = b.toString("ascii", o, o + 4), size = b.readUInt32LE(o + 4);
    if (id === "fmt ") fmt = { ch: b.readUInt16LE(o + 10), bits: b.readUInt16LE(o + 22) };
    if (id === "data") data = b.subarray(o + 8, Math.min(b.length, o + 8 + size));
    o += 8 + size + (size & 1);
  }
  if (!fmt || !data || fmt.bits !== 16) throw new Error(`${file}: not 16-bit PCM wav`);
  const n = Math.floor(data.length / (2 * fmt.ch)), out = Array.from({ length: fmt.ch }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) for (let c = 0; c < fmt.ch; c++) out[c][i] = data.readInt16LE((i * fmt.ch + c) * 2) / 32768;
  return out;
}
let tmpN = 0;
const tmp = (ext) => path.join(WORK, `${++tmpN}.${ext}`);
function decodeMusic(file) { // any audio file -> its channels at SR (afconvert reads wav, mp3, m4a, aiff)
  const wav = tmp("wav");
  try { execFileSync("afconvert", ["-f", "WAVE", "-d", `LEI16@${SR}`, file, wav], { stdio: ["ignore", "ignore", "pipe"] }); }
  catch (e) { throw new Error(`can't read ${rel(file)}: ${String((e && e.stderr) || e).trim().split("\n")[0]}`); }
  const out = readWav(wav);
  rmSync(wav, { force: true });
  return out;
}
/* audio -> demo/.ad/<name>.m4a, in one move (the stage may be reading the old one) */
function writeAudio(name, L, R, kbps) {
  const wav = tmp("wav"), m4a = tmp("m4a");
  writeWav(wav, L, R);
  execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-b", String(kbps * 1000), wav, m4a]);
  rmSync(wav, { force: true });
  renameSync(m4a, path.join(OUT, `${name}.m4a`));
  return { file: `${name}.m4a`, dur: +(L.length / SR).toFixed(3) };
}
function writeJson(name, v) { const f = tmp("json"); writeFileSync(f, JSON.stringify(v, null, 2) + "\n"); renameSync(f, path.join(OUT, name)); }
const EXT = [".wav", ".mp3", ".m4a", ".aiff", ".aif", ".caf", ".flac"];
const dropIn = (kind, name) => EXT.map((e) => path.join(SRC, kind, name + e)).find((f) => existsSync(f)) || null;
const fileKey = (f) => { const s = statSync(f); return `${path.basename(f)}:${s.size}:${Math.round(s.mtimeMs)}`; };
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return {}; } };
const scale = (x, g) => { for (let i = 0; i < x.length; i++) x[i] *= g; return x; };

/* ------------------------------------------------------------ main */
const t0 = Date.now(), secs = () => ((Date.now() - t0) / 1000).toFixed(1);
/* ---- another voice: demo/.ad-src/voice-<name>/ is copied into voice/. The one that was there goes back to its own folder, voice-<its name>/ */
if (has("--use")) {
  const to = path.join(SRC, "voice"), sets = () => (existsSync(SRC) ? readdirSync(SRC) : []).filter((d) => /^voice-(?!before$)/.test(d) && statSync(path.join(SRC, d)).isDirectory()).map((d) => d.slice(6));
  const name = String(opt("--use") || "").toLowerCase(), from = path.join(SRC, `voice-${name}`), is = readJson(path.join(to, "voice.json")), was = String(is.voice || is.name || "other").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  if (!sets().includes(name)) { console.log(`voice  ${name && !name.startsWith("--") ? `there is no voice "${name}"` : "say which one"}: --use ${sets().join(" | ") || "(none yet: voice-make.py --aside makes one)"}`); process.exit(1); }
  if (was !== name) {
    if (existsSync(to) && readdirSync(to).length) { const back = path.join(SRC, `voice-${was}`); rmSync(back, { recursive: true, force: true }); renameSync(to, back); }
    cpSync(from, to, { recursive: true, preserveTimestamps: true });
  }
}
const lines = linesOf(COPY), VOICES = path.join(SRC, "voice");
const about = readJson(path.join(VOICES, "voice.json")); // who speaks, and (said) the words each take was made for
for (const l of lines) if (l.text) { // the same words in another outcome of the same line: one take does for both
  l.same = lines.find((o) => o !== l && o.base === l.base && o.text === l.text && lines.indexOf(o) < lines.indexOf(l)) || null;
  l.drop = dropIn("voice", l.name) || (l.same ? dropIn("voice", l.same.name) : null);
  if (l.drop && (about.said || {})[l.name] && about.said[l.name] !== l.text) { l.old = about.said[l.name]; l.drop = null; } // the script has changed since
}
const spoken = lines.filter((l) => l.text && !l.same);
const down = (v) => (Math.floor(v * 10 + 1e-6) / 10).toFixed(1), under = (l) => down(l.max - 0.28); // the seconds of sound a line has: its slot less the fade

if (has("--list") && has("--json")) {
  const steps = Object.keys(COPY.steps).map((id) => {
    const all = lines.filter((l) => l.step === id), mine = spoken.filter((l) => l.step === id);
    return { id, act: COPY.steps[id].act, lines: mine.map((l) => ({ name: l.name, when: l.when, ...(l.by ? { by: l.by, outcome: l.outcome } : {}), text: l.text, seconds: l.max, mic: l.mic, max: l.max, how: l.how, note: l.note, phrases: l.phrases.map(({ text, brk }) => ({ text, brk })), take: l.drop ? rel(l.drop) : null })), passages: passagesOf(all.filter((l) => !l.same)) };
  }).filter((s) => s.lines.length);
  console.log(JSON.stringify({ made: sha(JSON.stringify(steps.map((s) => s.lines.map((l) => [l.name, l.text])))), dir: VOICES, steps }, null, 1));
  process.exit(0);
}
if (has("--list")) {
  const w = Math.max(...spoken.map((l) => l.name.length)) + 2;
  console.log(`The lines, in the order they are spoken. "s": the seconds a line may take, pauses and all. A file of its name in\n${rel(VOICES)}/ is its take (.wav .mp3 .m4a .aiff). "..." is a pause; never say it as a hesitation.\n`);
  console.log(`${"name".padEnd(w)}${"s".padStart(5)}  ${"when".padEnd(40)} words`);
  for (const l of spoken) console.log(`${l.name.padEnd(w)}${(l.max ? under(l) : "-").padStart(5)}  ${`${l.step}: ${l.when}`.padEnd(40)} ${l.text}${l.drop ? "   [has a take]" : l.old ? "   [its take has older words]" : ""}`);
  console.log(`\n${spoken.length} lines, ${spoken.reduce((n, l) => n + wordsOf(l.text).length, 0)} words (one showing says about ${lines.length ? Object.keys(COPY.steps).reduce((n, id) => n + (passagesOf(spoken.filter((l) => l.step === id))[0]?.lines || []).reduce((m, k) => m + wordsOf(spoken.find((l) => l.name === k).text).length, 0), 0) : 0}).`);
  console.log(`\nThe music (a file of this name in ${rel(path.join(SRC, "music"))}/ replaces one). 120 bpm, every act starts on a downbeat.\n`);
  for (const [k, f] of Object.entries(ACTS)) {
    const i = f({ dry: true });
    console.log(`${k.padEnd(w)}${i.dur.toFixed(1).padStart(5)}  ${[i.loopStart != null ? `loops ${i.loopStart}-${i.loopEnd} s` : "plays once", i.hitAt != null ? `the hit at ${i.hitAt} s` : "", i.cutAt != null ? `cut to near silence at ${i.cutAt} s` : "", ...Object.entries(i.marks || {}).map(([n, v]) => `${n} ${[].concat(v).join("/")}`)].filter(Boolean).join(", ")}${dropIn("music", k) ? "   [your file]" : ""}`);
  }
  process.exit(0);
}

/* ---- the card: the lines to read aloud */
if (has("--card")) {
  const f = path.join(ROOT, "demo", "VOICE-CARD.md"), n = spoken.length, words = spoken.reduce((m, l) => m + wordsOf(l.text).length, 0);
  const versions = (l) => spoken.filter((o) => o.base === l.base).length, pauses = spoken.some((l) => l.phrases.some((p) => p.brk && p.brk !== "sentence"));
  writeFileSync(f, [`# Voice card: ${n} lines, ${words} words`, "",
    "<!-- Made by: npm run demo:ad -- --card. The words come from scripts/demo/ad-copy.json; don't edit them here. -->", "",
    "These are the lines of the film's narrator, who explains how the app works. Read them the way you would explain it to someone who hasn't seen it: relaxed, matter-of-fact, at your normal speaking pace. Keep an even tone, put no extra weight on single words, and let each sentence come down at its end. Reading all of it takes about 10 minutes.", "",
    "## Record it on an iPhone", "",
    "1. Set Settings > Apps > Voice Memos > Audio Quality to **Lossless**.",
    "2. Choose a quiet room with soft things in it, such as a bedroom. Turn off fans and put the phone in airplane mode.",
    "3. Hold the phone about 20 cm from your mouth, a little to the side, and keep it there.",
    "4. Record one long memo with all the lines, from top to bottom. Leave two seconds between lines. Don't read the numbers.",
    "5. If you make a mistake, wait two seconds and read the whole line again. The last reading is used.",
    ...(pauses ? ["6. \"...\" means a short pause."] : []), "",
    `"Seconds" is the time the film has for a line. A line that is a little too long is sped up by up to ${Math.round(MOST * 100 - 100)} %. If it is longer than that, you are told which one and by how much.`, "",
    "## Use it", "",
    "AirDrop the memo to the Mac, then run this with your own file and name:", "",
    "```", "npm run demo:ad -- --from ~/Downloads/voice.m4a --who Name", "```", "",
    "It finds the lines by their words, places them in the film, and lists the ones to read again. Record only those in a second memo and run the same command with it. You can also record one file per line: give it the name in the last column and put it in `demo/.ad-src/voice/`.", "",
    "## The lines", "",
    "Some lines have several versions, because the film says a different one depending on what the audience answers. Read all of them.", "",
    "| | Line | Seconds | Name |", "|---|---|---|---|",
    ...spoken.map((l, i) => `| ${i + 1} | ${l.text.replace(/\|/g, "/")}${l.note ? ` _(${l.note})_` : ""}${versions(l) > 1 ? ` _(version ${spoken.filter((o) => o.base === l.base).indexOf(l) + 1} of ${versions(l)})_` : ""} | ${l.max ? under(l) : ""} | \`${l.name}\` |`), ""].join("\n"));
  console.log(`wrote ${rel(f)}: ${n} lines, ${words} words`);
  process.exit(0);
}

mkdirSync(WORK, { recursive: true });
process.on("exit", () => rmSync(WORK, { recursive: true, force: true }));

/* ---- one long recording: its lines, into demo/.ad-src/voice/ (a take that was there goes to voice-before/) */
if (opt("--from")) {
  const file = path.resolve(opt("--from")), ask = ONLY && !ONLY.includes("voice") ? spoken.filter((l) => ONLY.includes(l.name) || ONLY.includes(l.base) || ONLY.includes(l.step)) : spoken;
  const x = decodeVoice(file);
  console.log(`voice  listening to ${path.basename(file)} (${(x.length / SR / 60).toFixed(1)} min) ...`);
  const [words] = hearAudio([x]), { by, lines: at } = cutLines(x, ask.map((l) => l.phrases.map((p) => p.text).join(" ")), words), got = ask.filter((_, i) => at[i]);
  if (!got.length) { console.log(by === "words" ? "voice  none of the script's words are in it: is it the right file?" : `voice  it doesn't have ${ask.length} lines with pauses between them, and this Mac can't recognise words (macOS 26 can): name the lines that are in it with --only, or record one file per line`); process.exit(1); }
  mkdirSync(VOICES, { recursive: true });
  for (const [i, l] of ask.entries()) {
    if (!at[i]) continue;
    const prev = at.slice(0, i).filter(Boolean).pop(), next = at.slice(i + 1).find(Boolean), old = dropIn("voice", l.name);
    if (old) { const keep = path.join(SRC, "voice-before"); mkdirSync(keep, { recursive: true }); renameSync(old, path.join(keep, `${Date.now()}-${path.basename(old)}`)); }
    writeMono(path.join(VOICES, `${l.name}.wav`), snip(x, at[i].from, at[i].to, { before: 0.3, after: 0.4, min: prev ? (prev.to + at[i].from) / 2 : 0, max: next ? (at[i].to + next.from) / 2 : Infinity }).y);
    l.drop = dropIn("voice", l.name); l.old = null;
  }
  Object.assign(about, { name: opt("--who") || (about.kind === "person" && about.name) || "a person", kind: "person", said: { ...about.said, ...Object.fromEntries(got.map((l) => [l.name, l.text])) } });
  for (const k of ["engine", "voice", "credit", "description"]) delete about[k];
  writeFileSync(path.join(VOICES, "voice.json"), JSON.stringify(about, null, 2) + "\n");
  console.log(`voice  ${got.length} of ${ask.length} lines found by their ${by}${by === "silences" ? " alone: play a few of them, a slip or a repeat shifts the rest" : ""}`);
}

const keys = readJson(path.join(OUT, "keys.json")); // what each file was made from; kept as it goes, so a run that is cut off (a sleeping Mac) carries on
const mine = new Set();
const sync = () => { const disk = readJson(path.join(OUT, "keys.json")); for (const [k, v] of Object.entries(disk)) if (!mine.has(k)) keys[k] = v; }; // another run may be making the music meanwhile
const keep = (name, key, out) => { sync(); mine.add(name); keys[name] = { key, out }; writeJson("keys.json", keys); };
const want = (kind, name) => !ONLY || ONLY.includes(kind) || ONLY.includes(name) || ONLY.includes(name.replace(/^sfx-/, ""));
const fresh = (name, key) => !has("--force") && keys[name] && keys[name].key === key && existsSync(path.join(OUT, `${name}.m4a`));

/* an act's own code is a section of ad-score.mjs ("/* ---- open: ..."): a change there makes that act again, a change in the
   instruments all of them, one in the header, the checks or the effects none */
const scoreSrc = readFileSync(path.join(HERE, "ad-score.mjs"), "utf8").split(/\n\/\* -{20,} /).slice(1);
const titled = (s, n) => s.startsWith(n + ":"), actNames = Object.keys(ACTS);
const sharedKey = sha(...scoreSrc.filter((s) => !actNames.some((n) => titled(s, n)) && !/^(the sound effects|checks|the film|film-)/.test(s)));
const actKey = (n) => sha(sharedKey, ...scoreSrc.filter((s) => titled(s, n)));
const sfxKey = sha(sharedKey, ...scoreSrc.filter((s) => /^the sound effects/.test(s)));

const fmt = (v) => (v <= -60 ? " -∞" : String(Math.round(v)).padStart(3));
/* ---- the film's score: not a word of the voice in it, so "--only film" needs none of what follows */
const filmKey = sha(sharedKey, ...scoreSrc.filter((s) => /^the film's instruments/.test(s))), filmSfxKey = sha(filmKey, ...scoreSrc.filter((s) => /^the film's effects/.test(s)));
const FILM_GAIN = 0.74; // measured through the page's own chain (0.92, two compressors with make-up gain): -18 LUFS, peaks under -2 dBFS
/* The sound of the older recorded film (npm run demo:record): film-act-*, film-sfx-*, film-music and film.json. Only what has
   changed is made again. The rendered film in film/ has its own music (film/audio/quiet.py). */
function renderFilm() {
  const acts = {}, sfx = {}, names = Object.keys(FILM_ACTS), pcm = {};
  let made = 0;
  for (const name of names) {
    const file = `film-act-${name}`, key = sha(filmKey, ...scoreSrc.filter((s) => titled(s, `film-${name}`)));
    if (fresh(file, key)) { acts[name] = keys[file].out; continue; }
    const r = FILM_ACTS[name](), i = FILM_ACTS[name]({ dry: true }), { dur: _, ...facts } = i;
    acts[name] = { ...writeAudio(file, r.L, r.R, 192), bpm: BPM, loopStart: null, loopEnd: null, at: FILM_AT[name], ...facts };
    keep(file, key, acts[name]); pcm[name] = r; made++;
    report(`film ${name}`, r, acts[name], `at ${FILM_AT[name]} s`);
  }
  for (const [k, fn] of Object.entries(FILM_SFX)) {
    const file = `film-sfx-${k}`;
    if (!fresh(file, filmSfxKey)) { const r = fn(); keep(file, filmSfxKey, writeAudio(file, r.L, r.R, 160)); console.log(`film   sfx ${k.padEnd(6)} ${(r.L.length / SR).toFixed(2)} s  peak ${stats(r).peak.toFixed(1)} dBFS  ${lufs([r.L, r.R]).toFixed(1)} LUFS`); }
    sfx[k] = keys[file].out;
  }
  for (const k of Object.keys(SFX)) if (!sfx[k] && keys[`sfx-${k}`]) sfx[k] = keys[`sfx-${k}`].out; // the show's own
  const whole = "film-music", wholeKey = sha(...names.map((n) => keys[`film-act-${n}`].key));
  if (!fresh(whole, wholeKey)) { // as the page plays it: an act fades out over 0.55 s under the next
    const N = FILM_LEN * SR, L = new Float32Array(N), R = new Float32Array(N), X = Math.round(0.55 * SR);
    names.forEach((n, j) => {
      const r = pcm[n] || FILM_ACTS[n](), s = FILM_AT[n] * SR, e = j + 1 < names.length ? FILM_AT[names[j + 1]] * SR : N;
      for (let i = 0; i < r.L.length && s + i < Math.min(N, e + X); i++) { const p = s + i, g = p < e ? 1 : 1 - (p - e) / X; L[p] += r.L[i] * g; R[p] += r.R[i] * g; }
    });
    limit(L, R, 0.82);
    keep(whole, wholeKey, writeAudio(whole, L, R, 256));
    console.log(`film   whole    ${FILM_LEN} s  peak ${stats({ L, R }).peak.toFixed(1)} dBFS  ${lufs([L, R]).toFixed(1)} LUFS`);
  }
  const f = acts.finale;
  writeJson("film.json", { made: new Date().toISOString(), steps: {}, len: FILM_LEN, bar: +FILM_BAR.toFixed(6), finale: { hitAt: f.hitAt, logoAt: f.hitAt }, music: { acts, gain: FILM_GAIN, duck: 1, whole: { file: `${whole}.m4a`, dur: FILM_LEN } }, sfx });
  console.log(`film   ${made ? `${made} act${made === 1 ? "" : "s"} made` : "as it was"}: ${rel(path.join(OUT, "film.json"))}, ${secs()} s`);
}
if (ONLY && ONLY.length === 1 && ONLY[0] === "film") { renderFilm(); process.exit(0); }

/* ---- the voice */
const takes = spoken.some((l) => l.drop), fill = has("--fill");
const stand = !takes || fill ? pickVoice(opt("--voice") || COPY.voice.name, COPY.voice.fallback || "Daniel") : null, wpm = Number(opt("--rate") || COPY.voice.rate) || 172;
const missing = takes && !fill ? spoken.filter((l) => !l.drop) : [], macos = spoken.filter((l) => !l.drop && !missing.includes(l));
const warn = []; // what the person at the keyboard has to know, once more at the end
if (takes) console.log(`voice  ${about.name || "your takes"} (${spoken.filter((l) => l.drop).length} of ${spoken.length} lines in ${rel(VOICES)}/)`);
if (stand) console.log(`voice  ${stand.name}, a voice of macOS, ${takes ? `fills in ${macos.length} lines` : "stands in: there are no takes yet"}. For rehearsal only: Apple's licence doesn't allow it in anything shared`);
{
  const code = sha(readFileSync(path.join(HERE, "voice-take.mjs"), "utf8")), todo = [];
  for (const l of spoken) {
    if (missing.includes(l)) continue;
    l.slow = !!l.drop && about.kind === "neural"; // a person's pace is their own
    const how = JSON.stringify([l.text, l.how, l.max, l.mic, l.slow]);
    l.key = l.drop ? sha("take", fileKey(l.drop), how, code) : sha("say", how, stand.name, wpm, code);
    if (fresh(l.name, l.key)) l.out = keys[l.name].out;
    else if (opt("--from") || want("voice", l.name) || ONLY.includes(l.base) || !keys[l.name] || (takes && !l.drop !== !keys[l.name].out.take)) todo.push(l); else l.out = keys[l.name].out;
  }
  const own = todo.filter((l) => l.drop), heard = hear(own.map((l) => l.drop)); // the recogniser reads the file itself
  const mac = todo.filter((l) => !l.drop).map((l) => Object.assign(l, { how: l.phrases.map((p, i) => l.how[i] || (i && p.brk === "sentence" ? { gap: 0.32 } : {})) })), said = new Map(), speak = (ls) => sayLines(stand.name, ls).forEach((t, i) => said.set(ls[i].l, t));
  if (mac.length) speak(mac.map((l) => ({ l, wpm })));
  const slow = mac.map((l) => ({ l, r: place(said.get(l).cut.parts.map((p, i) => ({ len: p.to - p.from, brk: l.phrases[i].brk, glued: p.glued })), l.how, l.max) })).filter(({ r }) => r.over || r.k > 1.04);
  if (slow.length) speak(slow.map(({ l, r }) => ({ l, wpm: wpm * Math.min(1.15, r.k + r.over / l.max + 0.03) })));
  for (const l of todo) {
    const notes = [];
    let r;
    try {
      if (l.drop) {
        const x = decodeVoice(l.drop), cut = prepare(x, l, heard[own.indexOf(l)]), j = judge(x, cut, l);
        r = finish(x, cut, l);
        if (r.over) warn.push(`${l.name} is ${r.over.toFixed(1)} s too long: say it in ${under(l)} s ("${l.text}")`);
        if (j.missing && (j.missing.length || j.extra.length)) notes.push(`heard: "${j.heard}"`);
        if (j.missing && j.missing.length + j.extra.length > Math.max(1, wordsOf(l.text).length * 0.34)) warn.push(`${l.name} may have other words: "${j.heard}" where the script says "${l.text}"`);
        if (j.glued) notes.push(`${j.glued} pause${j.glued > 1 ? "s" : ""} not made`);
        if (j.clipped > 8) warn.push(`${l.name} is clipped (too loud in the recording)`);
        if (r.noisy && cut.sound.floor > cut.sound.speech - 35) warn.push(`${l.name} has a noisy room behind it (${Math.round(cut.sound.speech - cut.sound.floor)} dB under the voice): record it somewhere softer`);
      } else {
        r = finish(said.get(l).x, said.get(l).cut, l);
      }
    } catch (e) { throw new Error(`${l.name}: ${e.message}`); }
    if (l.slow) notes.push(`${Math.round(r.pace)} words a minute, was ${Math.round(r.was)}`);
    if (Math.abs(r.k - 1) > 0.004) notes.push(r.k > 1 ? `${Math.round((r.k - 1) * 100)} % faster` : `${Math.round((1 / r.k - 1) * 100)} % slower`);
    if (r.over) notes.push(`TOO LONG by ${r.over.toFixed(2)} s`);
    if (l.lost) notes.push("its direction is for other words (DIRECT)");
    l.out = { ...writeAudio(l.name, r.x, null, 128), text: l.text, on: r.on };
    keep(l.name, l.key, l.out);
    console.log(`voice  ${l.name.padEnd(22)} ${l.out.dur.toFixed(2).padStart(5)} s of ${l.max ? l.max.toFixed(1).padStart(4) : "   -"}  ${r.loud.toFixed(1)} LUFS  peak ${dB(r.peak).toFixed(1)}  comp ${(-r.gr).toFixed(0)} dB, ${l.mic}${l.drop ? "" : "  (macOS)"}${notes.length ? `  (${notes.join("; ")})` : ""}`);
  }
  for (const l of lines) if (l.same) l.out = l.same.out;
  if (!todo.length) console.log(`voice  ${spoken.filter((l) => l.out).length} lines, as they were`);
}
const steps = {};
{
  const by = new Map(); // base -> LINE
  for (const l of lines) {
    if (l.by == null) { if (l.out) by.set(l.base, l.out); continue; }
    if (!by.has(l.base)) by.set(l.base, { by: l.by, is: {} });
    by.get(l.base).is[l.outcome] = (l.text && l.out) || null;
  }
  for (const [id, s] of Object.entries(COPY.steps)) {
    const { vo, cue, extra, ...rest } = s;
    const e = (steps[id] = { ...rest, delay: s.delay ?? 0.35, titles: s.titles || [], camera: s.camera || [], music: s.music || [] });
    if (by.has(`vo-${id}`)) e.vo = by.get(`vo-${id}`);
    if (by.has(`vo-${id}-cue`)) e.cue = by.get(`vo-${id}-cue`);
    if (extra) e.extra = extra.map(({ vo: _, ...x }, i) => ({ ...x, ...(by.get(`vo-${id}-x${i}`) || {}) }));
  }
}

/* ---- the score and the effects */
function report(name, r, a, note) {
  const s = stats(r);
  if (s.bad) throw new Error(`${name}: ${s.bad} NaN/Infinity samples`);
  const loop = a.loopStart != null ? `loop ${a.loopStart}-${a.loopEnd} s` : "one-shot";
  const marks = [a.hitAt != null ? `hit ${a.hitAt} s` : "", a.cutAt != null ? `cut ${a.cutAt} s` : ""].filter(Boolean).join(", ");
  console.log(`music  ${name.padEnd(8)} ${a.dur.toFixed(1).padStart(5)} s  peak ${s.peak.toFixed(1)} dBFS  ${lufs([r.L, r.R]).toFixed(1)} LUFS  limiter ${dB(r.limiter ?? 1).toFixed(1)} dB  ${loop}${marks ? `  ${marks}` : ""}${note ? `  ${note}` : ""}`);
  const tl = timeline(r, 1);
  for (let k = 0; k < tl.length; k += 20) console.log(`         ${String(k).padStart(3)}s ${tl.slice(k, k + 20).map((x) => fmt(x.rms)).join("")}`);
}
/* somebody's own music for an act: the level and the limiter; its loop: the act's own when it is long enough for it, else the
   whole file on its bar lines; its marks stay (the picture's moments), but nothing jumps in it
   (no sync), and its chords are unknown (the page plays no notes over it), unless <act>.json gives them */
function ownMusic(file, name, info) {
  const side = file.replace(/\.[^.]+$/, ".json"), extra = existsSync(side) ? JSON.parse(readFileSync(side, "utf8")) : {};
  const c = decodeMusic(file), L = c[0], R = c[1] || c[0].slice(), dur = L.length / SR, bar = 240 / (extra.bpm || BPM);
  const a = { bpm: BPM, loopStart: null, loopEnd: null, hitAt: info.hitAt, cutAt: info.cutAt, chords: [], marks: info.marks };
  if (info.loopStart != null) {
    if (dur >= info.loopEnd) Object.assign(a, { loopStart: info.loopStart, loopEnd: info.loopEnd });
    else if (dur >= 3 * bar) Object.assign(a, { loopStart: bar, loopEnd: bar * Math.floor(dur / bar - 0.02) });
  }
  Object.assign(a, extra);
  const k = Math.pow(10, (MUSIC_LUFS - lufs([L, R])) / 20);
  scale(L, k); scale(R, k);
  const limiter = limit(L, R, 0.89);
  if (a.loopStart > 0.1 && a.loopEnd <= dur) loopSeam({ L, R }, a.loopStart, a.loopEnd);
  return { L, R, limiter, facts: a };
}
const acts = {};
for (const [name, render] of Object.entries(ACTS)) {
  const file = `act-${name}`, info = render({ dry: true }), drop = dropIn("music", name), side = drop && drop.replace(/\.[^.]+$/, ".json");
  const key = drop ? sha("drop", fileKey(drop), existsSync(side) ? fileKey(side) : "", JSON.stringify(info)) : actKey(name);
  const factsOf = (i) => ({ bpm: i.bpm || BPM, loopStart: i.loopStart ?? null, loopEnd: i.loopEnd ?? null, ...(i.hitAt != null ? { hitAt: i.hitAt } : {}), ...(i.cutAt != null ? { cutAt: i.cutAt } : {}), chords: i.chords || [], ...(i.marks ? { marks: i.marks } : {}), ...(i.sync ? { sync: i.sync } : {}) });
  if (fresh(file, key) || (!want("music", name) && keys[file] && existsSync(path.join(OUT, `${file}.m4a`)))) { acts[name] = keys[file].out; console.log(`music  ${name.padEnd(8)} as it was`); continue; }
  const r = drop ? ownMusic(drop, name, info) : render(), f = factsOf(drop ? r.facts : info);
  acts[name] = { ...writeAudio(file, r.L, r.R, 192), ...f };
  keep(file, key, acts[name]);
  report(name, r, acts[name], drop ? `your file (${path.basename(drop)})` : "");
}
const sfx = {};
for (const [k, fn] of Object.entries(SFX)) {
  const file = `sfx-${k}`;
  if (fresh(file, sfxKey) || (!want("sfx", file) && !want("music", file) && keys[file] && existsSync(path.join(OUT, `${file}.m4a`)))) { sfx[k] = keys[file].out; continue; }
  const r = fn(), s = stats(r);
  if (s.bad) throw new Error(`sfx ${k}: ${s.bad} NaN/Infinity samples`);
  sfx[k] = { ...writeAudio(file, r.L, r.R, 160), ...(r.root ? { root: r.root } : {}), ...(r.lines ? { lines: r.lines, cutAt: r.cutAt } : {}) };
  keep(file, sfxKey, sfx[k]);
  console.log(`sfx    ${k.padEnd(8)} ${sfx[k].dur.toFixed(2).padStart(5)} s  peak ${s.peak.toFixed(1)} dBFS  ${lufs([r.L, r.R]).toFixed(1)} LUFS`);
}

if (!ONLY || ONLY.includes("film")) renderFilm();

/* ---- the manifest, then out with what it no longer names (never a recording: *.mp4) */
const { _, voice: __, steps: ___, ...top } = COPY; // finale, room
const made = takes ? { name: about.name || "your takes", kind: about.kind || "own", ...(about.credit ? { credit: about.credit } : {}) } : { name: stand.name, kind: "macos", quality: stand.quality, rate: wpm };
sync();
for (const k of Object.keys(acts)) if (!mine.has(`act-${k}`) && keys[`act-${k}`]) acts[k] = keys[`act-${k}`].out;
for (const k of Object.keys(sfx)) if (!mine.has(`sfx-${k}`) && keys[`sfx-${k}`]) sfx[k] = keys[`sfx-${k}`].out;
writeJson("ad.json", { made: new Date().toISOString(), voice: { ...made, macos: macos.map((l) => l.name), missing: missing.map((l) => l.name) }, finale: COPY.finale || null, ...top, steps, music: { acts, ...MUSIC }, sfx });
const named = new Set(Object.keys(keys).filter((k) => k.startsWith("film-")).map((k) => `${k}.m4a`)); // film.json names those
JSON.stringify({ steps, acts, sfx }, (k, v) => { if (k === "file") named.add(v); return v; });
for (const k of Object.keys(keys)) if (!named.has(`${k}.m4a`)) delete keys[k];
writeJson("keys.json", keys);
const gone = readdirSync(OUT).filter((f) => /\.(m4a|aiff|wav)$/.test(f) && !named.has(f));
for (const f of gone) rmSync(path.join(OUT, f), { force: true });
const nv = [...named].filter((f) => f.startsWith("vo-")).length;
console.log(`\nwrote ${rel(OUT)}/ (ad.json, ${nv} voice files, ${Object.keys(acts).length} acts, ${Object.keys(sfx).length} effects${gone.length ? `; removed ${gone.length} old file${gone.length === 1 ? "" : "s"}` : ""}) in ${secs()} s`);
if (missing.length) console.log(`\nWITHOUT A VOICE: ${missing.length} of ${spoken.length} lines have no take and say nothing in the film:\n${missing.map((l) => `  ${l.name.padEnd(22)} ${l.text}${l.old ? `   (its take says: "${l.old}")` : ""}`).join("\n")}\nRecord or make them, or let the Mac's voice fill in for a rehearsal: npm run demo:ad -- --fill`);
if (warn.length) console.log(`\nLISTEN TO THESE:\n${warn.map((w) => `  ${w}`).join("\n")}`);
if (macos.length) console.log(`\n${takes ? `${macos.length} lines have` : "The film has"} a macOS voice: fine in rehearsal, not for anything recorded or shared (Apple's licence). A natural one: demo/VOICE-CARD.md (read it yourself) or scripts/demo/voice-make.py.`);
