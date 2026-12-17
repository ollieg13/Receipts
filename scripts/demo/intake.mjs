#!/usr/bin/env node
// The photo upload page for the Gullick Family demo: fill every photo slot from the Mac (drag and drop) or straight from
// an iPhone camera, then prepare the photos and put them into the running demo.
//
//   npm run demo:photos-page                  http://127.0.0.1:5070/ (this Mac only)
//   npm run demo:photos-page -- --lan         also reachable from an iPhone on the same Wi-Fi, behind a one-time link
//                                             (printed with a QR code). For the home network only.
//   options: --port <n>  --ports <0-9> (port set, like run.mjs; DEMO_PORT_SET works too)  --host <ip>  --open  --no-qr
//            --photos-dir <dir> --live-dir <dir> (write somewhere else than demo/gullick/photos and demo/gullick/live;
//            DEMO_PHOTOS_DIR / DEMO_LIVE_DIR do the same; the tests use this so they never touch the real photos)
//
// Routes: GET / (the page), GET /api/slots, GET /api/status, GET /api/thumb/<id>, GET /api/qr.svg (--lan only),
// POST /api/upload/<id> (raw body or multipart/form-data), DELETE /api/slot/<id>, POST /api/prepare, POST /api/apply.
// Every POST and DELETE needs the header "X-Receipts-Intake: 1" (a page on another site can't send it without CORS,
// and there is no CORS). Slot ids come from the slot list only; the client never names a path.
//
// Where the slot list comes from: `python3 scripts/demo/photos.py --slots`. If that isn't available (older photos.py),
// the list is made here from demo/gullick/family.json: every shot, every member's avatar, and the live workout photo.
// Replaced and removed photos are never deleted: the last one of each slot is kept in <photos dir>/.replaced/<slot>/.
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROOT, portSet, portSetIndex, setPaths } from "./ports.mjs";

export const LIMITS = { image: 25 * 1024 * 1024, video: 200 * 1024 * 1024 };
export const EXTS = { image: ["jpg", "jpeg", "png", "heic", "heif", "webp"], video: ["mov", "mp4"] };
export const GROUPS = ["live", "scene", "avatar", "pool", "video"];
export const CSRF_HEADER = "x-receipts-intake";
const TOKEN_COOKIE = "receipts_intake";
const SLOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const ALLOWED_TOP = ["demo/gullick/photos", "demo/gullick/live"]; // every target must be inside one of these
const PAGE_FILE = path.join(ROOT, "scripts", "demo", "photos.html");
const DEFAULTS = {
  photosDir: path.join(ROOT, "demo", "gullick", "photos"),
  liveDir: path.join(ROOT, "demo", "gullick", "live"),
  familyFile: path.join(ROOT, "demo", "gullick", "family.json"),
  manifestFile: path.join(ROOT, "demo", "gullick", ".build", "photos.json"),
  photosScript: path.join(ROOT, "scripts", "demo", "photos.py"),
  runScript: path.join(ROOT, "scripts", "demo", "run.mjs"),
};

/* ------------------------------------------------------------------ small helpers */
export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code || "error"; }
}
const fail = (status, message, code) => { throw new HttpError(status, message, code); };
const exists = (p) => { try { fs.statSync(p); return true; } catch { return false; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const inside = (dir, p) => p === dir || p.startsWith(dir + path.sep);
const mb = (n) => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(n < 10 * 1048576 ? 1 : 0) + " MB");
const safeName = (id) => id.replace(/[^A-Za-z0-9_-]/g, "~"); // ids are [A-Za-z0-9_.-], so this never makes two ids the same
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const extOf = (name) => (path.extname(String(name || "")).slice(1) || "").toLowerCase();
const relOrAbs = (p) => { const r = path.relative(ROOT, p); return r && !r.startsWith("..") && !path.isAbsolute(r) ? r.split(path.sep).join("/") : p; };

/* ------------------------------------------------------------------ what a file really is (magic bytes) */
const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]);
const MP4_BRANDS = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "M4VP", "mmp4", "dash", "MSNV", "f4v "]);
const QT_ATOMS = new Set(["moov", "mdat", "wide", "free", "skip", "pnot"]);
/** {kind: "image"|"video", ext, mime} for the first bytes of a file, or null for anything else. */
export function sniff(b) {
  if (!b || b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: "image", ext: "jpg", mime: "image/jpeg" };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: "image", ext: "png", mime: "image/png" };
  if (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return { kind: "image", ext: "webp", mime: "image/webp" };
  const box = b.toString("latin1", 4, 8);
  if (box === "ftyp") {
    const size = b.readUInt32BE(0);
    const major = b.toString("latin1", 8, 12);
    const compat = [];
    for (let o = 16; o + 4 <= Math.min(b.length, Math.max(16, size)); o += 4) compat.push(b.toString("latin1", o, o + 4));
    if (HEIC_BRANDS.has(major) || ((major === "mif1" || major === "msf1") && compat.some((c) => HEIC_BRANDS.has(c)))) return { kind: "image", ext: "heic", mime: "image/heic" };
    if (major === "qt  ") return { kind: "video", ext: "mov", mime: "video/quicktime" };
    if (MP4_BRANDS.has(major) || major.startsWith("3gp")) return { kind: "video", ext: "mp4", mime: "video/mp4" };
    return null; // avif, cr3, m4a and friends: not something photos.py or the app can use
  }
  if (QT_ATOMS.has(box)) return { kind: "video", ext: "mov", mime: "video/quicktime" };
  return null;
}

/* ------------------------------------------------------------------ multipart/form-data, streamed */
/** Feed it the request body chunk by chunk; it hands back the bytes of the first file in the form, as events:
 *  {type:"file", filename, contentType}, {type:"data", buf}, {type:"end"}. Other fields are skipped. */
export class MultipartFileReader {
  constructor(boundary, { maxHeaderBytes = 16384 } = {}) {
    if (!boundary || boundary.length > 200) fail(400, "The upload form is missing its boundary.", "bad_form");
    this.dash = Buffer.from("--" + boundary, "latin1");
    this.delim = Buffer.from("\r\n--" + boundary, "latin1");
    this.buf = Buffer.alloc(0);
    this.state = "preamble"; // preamble, after, headers, file, skip, done
    this.maxHeaderBytes = maxHeaderBytes;
    this.gotFile = false;
  }
  feed(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    for (;;) {
      if (this.state === "preamble") {
        const i = this.buf.indexOf(this.dash);
        if (i < 0) { if (this.buf.length > this.dash.length) this.buf = this.buf.subarray(this.buf.length - this.dash.length); break; }
        this.buf = this.buf.subarray(i + this.dash.length);
        this.state = "after";
      } else if (this.state === "after") {
        if (this.buf.length < 2) break;
        if (this.buf[0] === 0x2d && this.buf[1] === 0x2d) { this.state = "done"; continue; }
        const nl = this.buf.indexOf("\r\n");
        if (nl < 0) { if (this.buf.length > 256) fail(400, "The upload form is malformed.", "bad_form"); break; }
        this.buf = this.buf.subarray(nl + 2);
        this.state = "headers";
      } else if (this.state === "headers") {
        const end = this.buf.indexOf("\r\n\r\n");
        if (end < 0) { if (this.buf.length > this.maxHeaderBytes) fail(400, "The upload form is malformed.", "bad_form"); break; }
        const head = this.buf.subarray(0, end).toString("utf8");
        this.buf = this.buf.subarray(end + 4);
        const h = {};
        for (const line of head.split("\r\n")) { const c = line.indexOf(":"); if (c > 0) h[line.slice(0, c).trim().toLowerCase()] = line.slice(c + 1).trim(); }
        const disp = h["content-disposition"] || "";
        const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/.exec(disp);
        const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]+))/.exec(disp);
        let filename = null;
        try { if (star) filename = decodeURIComponent(star[1]); } catch {}
        if (filename === null && plain) filename = (plain[1] !== undefined ? plain[1].replace(/\\(.)/g, "$1") : plain[2]);
        if (filename !== null && !this.gotFile) {
          this.gotFile = true;
          this.state = "file";
          out.push({ type: "file", filename, contentType: h["content-type"] || "" });
        } else this.state = "skip";
      } else if (this.state === "file" || this.state === "skip") {
        const i = this.buf.indexOf(this.delim);
        if (i < 0) {
          const keep = this.delim.length - 1;
          if (this.buf.length > keep) {
            const data = this.buf.subarray(0, this.buf.length - keep);
            if (this.state === "file") out.push({ type: "data", buf: Buffer.from(data) });
            this.buf = this.buf.subarray(this.buf.length - keep);
          }
          break;
        }
        if (this.state === "file") {
          if (i > 0) out.push({ type: "data", buf: Buffer.from(this.buf.subarray(0, i)) });
          out.push({ type: "end" });
        }
        this.buf = this.buf.subarray(i + this.delim.length);
        this.state = "after";
      } else { // done: the epilogue is ignored
        this.buf = Buffer.alloc(0);
        break;
      }
    }
    return out;
  }
  finish() {
    if (this.state === "file") fail(400, "The upload was cut off before the end.", "truncated");
    if (!this.gotFile) fail(400, "No file in the upload form.", "no_file");
  }
}

/* ------------------------------------------------------------------ a tiny QR code encoder (byte mode, ECC level M) */
const QR_ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26]; //   ECC codewords per block, versions 1-10
const QR_BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5]; //          blocks
function gfMul(x, y) { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x; } return z & 0xff; }
function rsDivisor(deg) {
  const r = new Array(deg).fill(0); r[deg - 1] = 1;
  let root = 1;
  for (let i = 0; i < deg; i++) {
    for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], root); if (j + 1 < deg) r[j] ^= r[j + 1]; }
    root = gfMul(root, 2);
  }
  return r;
}
function rsRemainder(data, div) {
  const r = new Array(div.length).fill(0);
  for (const b of data) { const f = b ^ r.shift(); r.push(0); div.forEach((d, i) => { r[i] ^= gfMul(d, f); }); }
  return r;
}
const qrRawModules = (v) => { let r = (16 * v + 128) * v + 64; if (v >= 2) { const n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; };
const qrDataCodewords = (v) => Math.floor(qrRawModules(v) / 8) - QR_ECC_M[v] * QR_BLOCKS_M[v];
function qrAlignPositions(v, size) {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, out = [6];
  for (let p = size - 7; out.length < n; p -= step) out.splice(1, 0, p);
  return out;
}
/** The QR code for a short text (up to 213 bytes) as rows of booleans (true = dark), without the quiet zone. */
export function qrMatrix(text) {
  const bytes = [...Buffer.from(String(text), "utf8")];
  let v = 1;
  for (; v <= 10; v++) if (4 + (v < 10 ? 8 : 16) + 8 * bytes.length <= qrDataCodewords(v) * 8) break;
  if (v > 10) throw new Error("QR text too long");
  const size = v * 4 + 17, cap = qrDataCodewords(v) * 8;
  const bits = [];
  const put = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  // blocks and error correction, interleaved
  const nb = QR_BLOCKS_M[v], ecl = QR_ECC_M[v], raw = Math.floor(qrRawModules(v) / 8);
  const nShort = nb - (raw % nb), shortLen = Math.floor(raw / nb), div = rsDivisor(ecl);
  const blocks = [];
  for (let i = 0, k = 0; i < nb; i++) {
    const len = shortLen - ecl + (i < nShort ? 0 : 1);
    const d = data.slice(k, k + len); k += len;
    blocks.push({ d, e: rsRemainder(d, div) });
  }
  const cw = [];
  for (let i = 0; i < shortLen - ecl + 1; i++) for (const b of blocks) if (i < b.d.length) cw.push(b.d[i]);
  for (let i = 0; i < ecl; i++) for (const b of blocks) cw.push(b.e[i]);
  // function patterns
  const m = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn = Array.from({ length: size }, () => new Array(size).fill(false));
  const setF = (x, y, dark) => { m[y][x] = dark; fn[y][x] = true; };
  for (let i = 0; i < size; i++) { setF(6, i, i % 2 === 0); setF(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, dist = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) setF(x, y, dist !== 2 && dist !== 4);
    }
  }
  const al = qrAlignPositions(v, size);
  for (let i = 0; i < al.length; i++) for (let j = 0; j < al.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === al.length - 1) || (i === al.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setF(al[i] + dx, al[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (mask) => {
    const d = (0 << 3) | mask; // ECC level M = 0b00
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const f = ((d << 10) | rem) ^ 0x5412, bit = (i) => ((f >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) setF(8, i, bit(i));
    setF(8, 7, bit(6)); setF(8, 8, bit(7)); setF(7, 8, bit(8));
    for (let i = 9; i < 15; i++) setF(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) setF(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) setF(8, size - 15 + i, bit(i));
    setF(8, size - 8, true);
  };
  drawFormat(0);
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const b = (v << 12) | rem;
    for (let i = 0; i < 18; i++) { const dark = ((b >>> i) & 1) === 1, a = size - 11 + (i % 3), c = Math.floor(i / 3); setF(a, c, dark); setF(c, a, dark); }
  }
  // data, in the zigzag
  let bi = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
      if (!fn[y][x] && bi < cw.length * 8) { m[y][x] = ((cw[bi >>> 3] >>> (7 - (bi & 7))) & 1) === 1; bi++; }
    }
  }
  const MASKS = [(x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
  const applyMask = (k) => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[k](x, y)) m[y][x] = !m[y][x]; };
  const penalty = () => {
    let p = 0, dark = 0;
    const line = (get) => {
      for (let a = 0; a < size; a++) {
        let run = 1;
        for (let b = 1; b <= size; b++) {
          if (b < size && get(a, b) === get(a, b - 1)) run++;
          else { if (run >= 5) p += 3 + (run - 5); run = 1; }
        }
        for (let b = 0; b + 11 <= size; b++) {
          const s = Array.from({ length: 11 }, (_, i) => (get(a, b + i) ? 1 : 0)).join("");
          if (s === "10111010000" || s === "00001011101") p += 40;
        }
      }
    };
    line((a, b) => m[a][b]);
    line((a, b) => m[b][a]);
    for (let y = 0; y + 1 < size; y++) for (let x = 0; x + 1 < size; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) p += 3;
    }
    for (const row of m) for (const c of row) if (c) dark++;
    return p + 10 * Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5);
  };
  let best = 0, bestP = Infinity;
  for (let k = 0; k < 8; k++) {
    applyMask(k); drawFormat(k);
    const pk = penalty();
    if (pk < bestP) { bestP = pk; best = k; }
    applyMask(k); // undo
  }
  applyMask(best); drawFormat(best);
  return m;
}
export function qrSvg(text, { quiet = 4 } = {}) {
  const m = qrMatrix(text), n = m.length + quiet * 2;
  let d = "";
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + quiet} ${y + quiet}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
/** Two rows of modules per line of text, black on white whatever the terminal's colours are. */
export function qrTerminal(text, { quiet = 2 } = {}) {
  const m = qrMatrix(text), n = m.length;
  const at = (x, y) => x >= 0 && y >= 0 && x < n && y < n && m[y][x];
  const lines = [];
  for (let y = -quiet; y < n + quiet; y += 2) {
    let s = "";
    for (let x = -quiet; x < n + quiet; x++) s += `\x1b[${at(x, y) ? 30 : 97};${at(x, y + 1) ? 40 : 107}m▀`;
    lines.push(s + "\x1b[0m");
  }
  return lines.join("\n");
}

/* ------------------------------------------------------------------ the slot list */
/** Fallback when photos.py has no --slots: the shots, avatars and live photo from family.json, mirroring photos.py's plan. */
export function fallbackSlots(family) {
  const members = family.members || [];
  const nameOf = Object.fromEntries(members.map((m) => [m.key, m.name || m.key]));
  const taskKind = Object.fromEntries((family.tasks || []).map((t) => [t.id, t.kind || t.id]));
  const used = {}, where = {}, prio = {};
  for (const h of family.penaltyHistory || []) {
    const p = h.proof || {};
    if (p.shot && !used[p.shot]) { used[p.shot] = p.kind || "car"; where[p.shot] = `Penalty proof from ${nameOf[h.target] || h.target}, pinned at the top of the feed`; prio[p.shot] = 1; }
  }
  for (const [block, label, pr] of [["thisWeek", "This week's feed (Monday morning, on stage)", 1], ["lastWeekend", "Last weekend's posts (history, profiles)", 2]]) {
    for (const post of (family[block] || {}).posts || []) {
      if (!post.shot || used[post.shot]) continue;
      used[post.shot] = post.fake ? "couch" : taskKind[post.task] || "walk";
      where[post.shot] = post.fake ? "Matthew's fake post: you void it live on stage" : label;
      prio[post.shot] = pr;
    }
  }
  const kinds = [];
  const addKind = (k) => { if (k && !kinds.includes(k)) kinds.push(k); };
  (family.tasks || []).forEach((t) => addKind(t.kind || t.id));
  const perKind = {};
  const slots = [];
  const live = (family.shots || []).find((s) => s.id === "LIVE");
  slots.push({
    id: "LIVE", group: "live", title: "The photo you post live (Workout)", priority: 1, accept: ["image"],
    shoot: (live && live.shoot) || "A workout photo you took yourself.",
    where: "You post it live from Ollie's phone on stage; it is copied to your Desktop so it's one click away.",
    target: "demo/gullick/live/workout",
  });
  for (const s of family.shots || []) {
    if (s.id === "LIVE") continue;
    const kind = used[s.id] || kinds[0] || "walk";
    const variant = (perKind[kind] || 0) % 6;
    perKind[kind] = (perKind[kind] || 0) + 1;
    slots.push({
      id: s.id, group: "scene", title: s.for || s.id, shoot: s.shoot || "", where: where[s.id] || "Not used by any post yet",
      priority: prio[s.id] || 3, accept: ["image"], target: `demo/gullick/photos/${s.id}`, kind, variant,
    });
  }
  const onStage = { ollie: 1, mom: 1, grandma: 1, matthew: 2, joe: 2, nick: 2 };
  for (const m of members) {
    slots.push({
      id: `avatar-${m.key}`, group: "avatar", title: `${m.name || m.key}'s profile photo`,
      shoot: `A photo of ${m.name || m.key}'s face (it's cropped to the centre square).`,
      where: "Next to every post, in the standings and on the profile", priority: onStage[m.key] || 3, accept: ["image"],
      target: `demo/gullick/photos/avatars/${m.key}`, member: m.key, name: m.name || m.key,
    });
  }
  return slots;
}

/** The optional extras of photos.py --slots the page uses: where to shoot each slot, and the minimum set. Checked. */
export function pickExtras(j) {
  const out = {};
  const str = (v, n = 300) => typeof v === "string" && v.length <= n;
  if (j && j.places && typeof j.places === "object") out.places = Object.fromEntries(Object.entries(j.places).filter(([k, v]) => SLOT_ID_RE.test(k) && str(v, 40)));
  if (j && j.placeNames && typeof j.placeNames === "object") out.placeNames = Object.fromEntries(Object.entries(j.placeNames).filter(([k, v]) => str(k, 40) && str(v)));
  if (j && Array.isArray(j.minimum)) out.minimum = j.minimum.filter((x) => typeof x === "string" && SLOT_ID_RE.test(x));
  return out;
}

/** Checks a slot list (from photos.py or the fallback); returns the good ones and why the others were dropped. */
export function validateSlots(list, roots) {
  const good = [], dropped = [], seen = new Set();
  for (const s of Array.isArray(list) ? list : []) {
    const why = (w) => dropped.push(`${(s && s.id) || "?"}: ${w}`);
    if (!s || typeof s !== "object") { why("not an object"); continue; }
    if (typeof s.id !== "string" || !SLOT_ID_RE.test(s.id)) { why("bad id"); continue; }
    if (seen.has(s.id)) { why("duplicate id"); continue; }
    if (!GROUPS.includes(s.group)) { why(`unknown group ${JSON.stringify(s.group)}`); continue; }
    const accept = Array.isArray(s.accept) && s.accept.length ? s.accept.filter((a) => a === "image" || a === "video") : s.group === "video" ? ["video"] : ["image"];
    if (!accept.length || (Array.isArray(s.accept) && accept.length !== s.accept.length)) { why("accept must be image and/or video"); continue; }
    const abs = resolveTarget(s.target, roots);
    if (!abs) { why(`target ${JSON.stringify(s.target)} is not inside ${ALLOWED_TOP.join(" or ")}`); continue; }
    seen.add(s.id);
    const priority = [1, 2, 3].includes(Number(s.priority)) ? Number(s.priority) : 3;
    // photos.py also says which file it uses for the slot (it accepts more names, e.g. pool/walk_1.jpg for walk-1)
    let pyFile = null;
    if (typeof s.file === "string" && s.file && !s.file.includes("\0")) {
      const f = path.resolve(path.isAbsolute(s.file) ? s.file : path.join(ROOT, s.file));
      const dir = path.dirname(abs);
      if (path.dirname(f) === dir && [...EXTS.image, ...EXTS.video].includes(extOf(f)) && !path.basename(f).startsWith(".")) pyFile = f;
    }
    good.push({ ...s, accept, priority, abs, pyFile, title: String(s.title || s.id), shoot: String(s.shoot || ""), where: String(s.where || "") });
  }
  return { slots: good, dropped };
}

/** "demo/gullick/photos/S05" -> absolute path inside photosDir (or liveDir for demo/gullick/live/...), or null. */
export function resolveTarget(target, { photosDir, liveDir }) {
  if (typeof target !== "string" || !target || target.length > 200 || target.includes("\0") || target.includes("\\")) return null;
  const t = target.replace(/^\.\//, "");
  if (path.isAbsolute(t) || path.extname(t)) return null; // targets come without an extension
  const parts = t.split("/");
  if (parts.some((p) => !p || p === "." || p === ".." || p.startsWith(".") || !/^[A-Za-z0-9 _.-]+$/.test(p))) return null;
  for (const [top, dir] of [[ALLOWED_TOP[0], photosDir], [ALLOWED_TOP[1], liveDir]]) {
    if (!t.startsWith(top + "/")) continue;
    const rest = t.slice(top.length + 1);
    if (!rest) return null;
    const abs = path.resolve(dir, rest);
    return inside(path.resolve(dir), abs) && abs !== path.resolve(dir) ? abs : null;
  }
  return null;
}

/* ------------------------------------------------------------------ python (the one with Pillow) */
let pythonCache = null;
export function findPython() {
  if (pythonCache) return pythonCache;
  const cands = [process.env.DEMO_PYTHON, "python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3", "/usr/bin/python3"].filter(Boolean);
  for (const c of [...new Set(cands)]) {
    const r = spawnSync(c, ["-c", "import PIL"], { stdio: "ignore", timeout: 20000 });
    if (r.status === 0) return (pythonCache = c);
  }
  return (pythonCache = "python3"); // photos.py will say what is missing
}

/** Runs a command; calls onLine for every output line; resolves {code, out, err, timedOut}. */
function runLines(cmd, args, { cwd = ROOT, env = process.env, timeoutMs = 0, onLine = null, children = null } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { resolve({ code: -1, out: "", err: e.message, error: e }); return; }
    if (children) children.add(child);
    let out = "", err = "", timedOut = false, pending = "";
    const line = (s) => { if (onLine) { try { onLine(s); } catch {} } };
    const take = (d) => { pending += d; let i; while ((i = pending.indexOf("\n")) >= 0) { line(pending.slice(0, i).replace(/\r$/, "")); pending = pending.slice(i + 1); } };
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => { if (out.length < 4e6) out += d; take(d); });
    child.stderr.on("data", (d) => { if (err.length < 1e6) err += d; take(d); });
    const t = timeoutMs ? setTimeout(() => { timedOut = true; try { child.kill("SIGTERM"); } catch {} setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 3000); }, timeoutMs) : null;
    child.on("error", (e) => { if (t) clearTimeout(t); if (children) children.delete(child); resolve({ code: -1, out, err: err || e.message, error: e }); });
    child.on("close", (code, signal) => {
      if (t) clearTimeout(t);
      if (children) children.delete(child);
      if (pending) line(pending);
      resolve({ code: code === null ? -1 : code, signal, out, err, timedOut });
    });
  });
}

/* ------------------------------------------------------------------ LAN address */
export function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== "IPv4" && a.family !== 4) continue;
      if (a.internal || a.address.startsWith("169.254.")) continue;
      if (/^(utun|awdl|llw|bridge|vmnet|vboxnet|docker|lo)/.test(name)) continue;
      const priv = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
      out.push({ name, address: a.address, rank: (name === "en0" ? 0 : name.startsWith("en") ? 1 : 2) + (priv ? 0 : 10) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map((a) => a.address);
}

/* ------------------------------------------------------------------ the server */
/**
 * createPhotoServer({ host='127.0.0.1', port, lan=false, token=null, log, onApplied, ...paths }) -> http.Server (listening)
 * port: default the upload port of the port set (DEMO_PORT_SET / set). lan: require the token on every request (a
 * random one if none is given); it does NOT change the bind address by itself (the CLI binds 0.0.0.0 for --lan).
 * server.intake = { token, set, ports, photosDir, liveDir, urls() } once listening.
 */
export function createPhotoServer({
  host = "127.0.0.1", port, lan = false, token = null, log = (m) => console.log(m), onApplied = null,
  set = portSetIndex(), photosDir = process.env.DEMO_PHOTOS_DIR || DEFAULTS.photosDir,
  liveDir = process.env.DEMO_LIVE_DIR || (process.env.DEMO_PHOTOS_DIR ? path.join(process.env.DEMO_PHOTOS_DIR, "..", "live") : DEFAULTS.liveDir),
  familyFile = DEFAULTS.familyFile, manifestFile = null,
  photosScript = process.env.DEMO_PHOTOS_SCRIPT || DEFAULTS.photosScript, runScript = DEFAULTS.runScript,
  cacheDir = null, python = null, slotsTimeoutMs = 30000, healthUrl = null,
} = {}) {
  const ports = portSet(set);
  if (port === undefined || port === null) port = ports.upload;
  photosDir = path.resolve(photosDir); liveDir = path.resolve(liveDir);
  const roots = { photosDir, liveDir };
  // photos.py writes its manifest into DEMO_PHOTOS_BUILD; with other photo folders (a test, a copy), never the real one
  const customDirs = photosDir !== DEFAULTS.photosDir || liveDir !== DEFAULTS.liveDir;
  if (!manifestFile) {
    manifestFile = process.env.DEMO_PHOTOS_MANIFEST || (process.env.DEMO_PHOTOS_BUILD ? path.join(process.env.DEMO_PHOTOS_BUILD, "photos.json")
      : customDirs ? path.join(path.dirname(photosDir), ".build", "photos.json") : DEFAULTS.manifestFile);
  }
  manifestFile = path.resolve(manifestFile);
  const buildDir = path.dirname(manifestFile);
  const pyEnv = () => ({ ...process.env, DEMO_PHOTOS_DIR: photosDir, DEMO_LIVE_DIR: liveDir, DEMO_PHOTOS_BUILD: buildDir });
  cacheDir = path.resolve(cacheDir || path.join(setPaths(set).logs, "intake-cache"));
  const thumbsDir = path.join(cacheDir, "thumbs");
  const replacedDir = path.join(photosDir, ".replaced");
  if (lan && !token) token = crypto.randomBytes(18).toString("base64url");
  const tokenBuf = token ? Buffer.from(token) : null;
  const children = new Set();
  const slotLocks = new Set();
  let job = null; // "prepare" | "apply" while one runs
  let lastJob = null;
  const pyBin = () => python || findPython();
  const say = (m) => { try { if (log) log(m); } catch {} };

  /* ---------- slot definitions, cached on the mtimes of photos.py and family.json */
  let defCache = null, defLoading = null;
  const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
  function slotDefs() {
    const key = `${mtime(photosScript)}:${mtime(familyFile)}`;
    if (defCache && defCache.key === key) return Promise.resolve(defCache);
    if (defLoading && defLoading.key === key) return defLoading.p;
    const p = loadDefs(key).finally(() => { if (defLoading && defLoading.p === p) defLoading = null; });
    defLoading = { key, p };
    return p;
  }
  async function loadDefs(key) {
    let list = null, source = "fallback", note = "", extras = {};
    if (isFile(photosScript)) {
      const r = await runLines(pyBin(), [photosScript, "--slots"], { timeoutMs: slotsTimeoutMs, children, env: pyEnv() });
      if (r.code === 0) {
        try {
          const j = JSON.parse(r.out.slice(r.out.indexOf("{")));
          if (Array.isArray(j.slots) && j.slots.length) { list = j.slots; source = "photos.py"; extras = pickExtras(j); }
        } catch (e) { note = "photos.py --slots printed something that isn't JSON"; }
      } else note = r.timedOut ? "photos.py --slots took too long" : /unrecognized arguments|--slots/.test(r.err) ? "photos.py has no --slots yet" : `photos.py --slots failed (exit ${r.code})`;
    } else note = "photos.py not found";
    if (!list) {
      let fam;
      try { fam = JSON.parse(fs.readFileSync(familyFile, "utf8")); } catch (e) { fail(500, `Can't read ${relOrAbs(familyFile)}: ${e.message}`, "no_family"); }
      list = fallbackSlots(fam);
    }
    const { slots, dropped } = validateSlots(list, roots);
    if (dropped.length) say(`  ! slots skipped: ${dropped.join("; ")}`);
    if (note && (!defCache || defCache.note !== note)) say(`  (slot list: ${note}; using the list made from family.json)`);
    if (!slots.length) fail(500, "The slot list is empty.", "no_slots");
    defCache = { key, slots, byId: new Map(slots.map((s) => [s.id, s])), source, note, dropped, extras };
    return defCache;
  }

  /* ---------- which file each slot has right now */
  function slotFiles(defs) {
    const dirs = new Map();
    const list = (dir) => {
      if (!dirs.has(dir)) {
        let ents = [];
        try { ents = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith(".")).map((e) => e.name); } catch {}
        dirs.set(dir, ents);
      }
      return dirs.get(dir);
    };
    const exact = new Map(), claimed = new Set();
    for (const s of defs.slots) {
      const dir = path.dirname(s.abs), base = path.basename(s.abs).toLowerCase();
      const ok = s.accept.flatMap((k) => EXTS[k]);
      const found = list(dir).filter((n) => ok.includes(extOf(n)) && n.slice(0, n.length - path.extname(n).length).toLowerCase() === base);
      found.sort((a, b) => a.localeCompare(b));
      exact.set(s.id, found.map((n) => path.join(dir, n)));
      found.forEach((n) => claimed.add(path.join(dir, n)));
    }
    const out = new Map();
    for (const s of defs.slots) {
      let files = exact.get(s.id);
      if (s.group !== "avatar" && s.group !== "live") { // photos.py also takes "S07-anything.jpg" for a shot
        const dir = path.dirname(s.abs), base = path.basename(s.abs).toLowerCase();
        const ok = s.accept.flatMap((k) => EXTS[k]);
        const more = list(dir).filter((n) => ok.includes(extOf(n)) && !claimed.has(path.join(dir, n)) && [" ", "-", "_"].some((c) => n.toLowerCase().startsWith(base + c)));
        files = files.concat(more.sort((a, b) => a.localeCompare(b)).map((n) => path.join(dir, n)));
      }
      if (s.pyFile && !files.includes(s.pyFile) && isFile(s.pyFile) && !claimed.has(s.pyFile)) files = files.concat([s.pyFile]);
      out.set(s.id, files);
    }
    return out;
  }

  function slotState(s, files) {
    const f = files[0] || null;
    let st = null;
    if (f) { try { st = fs.statSync(f); } catch {} }
    return {
      id: s.id, group: s.group, title: s.title, shoot: s.shoot, where: s.where, priority: s.priority, accept: s.accept,
      target: s.target, have: !!st, file: st ? relOrAbs(f) : null, name: st ? path.basename(f) : null,
      size: st ? st.size : 0, mtime: st ? Math.round(st.mtimeMs) : 0, kind: st ? (EXTS.video.includes(extOf(f)) ? "video" : "image") : null,
      extra: files.slice(1).map((x) => path.basename(x)), member: s.member || null,
    };
  }

  async function demoRunning() {
    const url = healthUrl || `http://127.0.0.1:${ports.app}/__health`;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (!r.ok) return false;
      const h = await r.json();
      return h && h.app === "receipts-demo";
    } catch { return false; }
  }

  async function status(defs, files) {
    let prepared = null;
    try {
      const st = fs.statSync(manifestFile);
      let changed = 0;
      for (const s of defs.slots) {
        if (s.group === "live") continue;
        const f = files.get(s.id)[0];
        if (f) { try { if (fs.statSync(f).mtimeMs > st.mtimeMs) changed++; } catch {} }
      }
      prepared = { at: Math.round(st.mtimeMs), changedSince: changed };
    } catch {}
    return { set, appPort: ports.app, demoRunning: await demoRunning(), prepared, busy: job, lastJob, lan: !!lan, lanUrl: lan ? server.intake.lanUrl : null };
  }

  async function slotsPayload() {
    const defs = await slotDefs();
    const files = slotFiles(defs);
    const slots = defs.slots.map((s) => slotState(s, files.get(s.id)));
    const count = (f) => ({ total: slots.filter(f).length, have: slots.filter((s) => f(s) && s.have).length });
    return {
      source: defs.source, note: defs.note, slots, places: defs.extras.places || null, placeNames: defs.extras.placeNames || null, minimum: defs.extras.minimum || [],
      counts: { all: count(() => true), needed: count((s) => s.priority === 1), byGroup: Object.fromEntries(GROUPS.map((g) => [g, count((s) => s.group === g)])) },
      limits: LIMITS, exts: EXTS, status: await status(defs, files),
      dirs: { photos: relOrAbs(photosDir), live: relOrAbs(liveDir) },
    };
  }

  /* ---------- thumbnails */
  const thumbJobs = new Map();
  let thumbRunning = 0;
  const thumbQueue = [];
  const withThumbSlot = async (fn) => {
    if (thumbRunning >= 3) await new Promise((r) => thumbQueue.push(r));
    thumbRunning++;
    try { return await fn(); } finally { thumbRunning--; const n = thumbQueue.shift(); if (n) n(); }
  };
  function thumbPath(s, file) {
    let st; try { st = fs.statSync(file); } catch { return null; }
    const h = crypto.createHash("sha1").update(`${file}|${st.size}|${st.mtimeMs}`).digest("hex").slice(0, 12);
    return path.join(thumbsDir, `${safeName(s.id)}@${h}.jpg`);
  }
  /* A 480 px JPEG for the page, made with macOS's sips, and qlmanage for clips. Its name holds the file's size and time, so a new
     file gets a new one. <name>.failed marks a file that can't be read, which isn't tried again. -> its path, or null */
  async function makeThumb(s, file) {
    const dest = thumbPath(s, file);
    if (!dest) return null;
    if (isFile(dest)) return dest;
    if (isFile(dest + ".failed")) return null;
    if (thumbJobs.has(dest)) return thumbJobs.get(dest);
    const p = withThumbSlot(async () => {
      await fsp.mkdir(thumbsDir, { recursive: true });
      for (const old of fs.readdirSync(thumbsDir)) if (old.startsWith(safeName(s.id) + "@") && !old.startsWith(path.basename(dest))) await fsp.rm(path.join(thumbsDir, old), { force: true });
      const tmp = path.join(thumbsDir, `.${path.basename(dest)}.${process.pid}.${crypto.randomBytes(4).toString("hex")}`);
      let ok = false;
      if (EXTS.video.includes(extOf(file))) {
        const qd = tmp + "-ql";
        await fsp.mkdir(qd, { recursive: true });
        const r = await runLines("qlmanage", ["-t", "-s", "480", "-o", qd, file], { timeoutMs: 20000, children });
        const png = path.join(qd, path.basename(file) + ".png");
        if (r.code === 0 && isFile(png)) {
          const r2 = await runLines("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "72", png, "--out", tmp + ".jpg"], { timeoutMs: 20000, children });
          ok = r2.code === 0 && isFile(tmp + ".jpg");
        }
        await fsp.rm(qd, { recursive: true, force: true });
      } else {
        const r = await runLines("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "72", "-Z", "480", file, "--out", tmp + ".jpg"], { timeoutMs: 30000, children });
        ok = r.code === 0 && isFile(tmp + ".jpg");
      }
      if (ok) { await fsp.rename(tmp + ".jpg", dest); return dest; }
      await fsp.rm(tmp + ".jpg", { force: true });
      await fsp.writeFile(dest + ".failed", "").catch(() => {});
      return null;
    }).finally(() => thumbJobs.delete(dest));
    thumbJobs.set(dest, p);
    return p;
  }
  let manifestCache = null;
  function manifest() { // only for the stand-in pictures; a test folder without a manifest borrows the real one's art
    const file = isFile(manifestFile) ? manifestFile : DEFAULTS.manifestFile;
    const mt = mtime(file);
    if (manifestCache && manifestCache.file === file && manifestCache.mt === mt) return manifestCache.m;
    let m = null;
    try { m = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    manifestCache = { file, mt, m };
    return m;
  }
  const dataUri = (u) => (typeof u === "string" && u.startsWith("data:image/jpeg;base64,") ? Buffer.from(u.slice(23), "base64") : null);
  const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  function placeholder(s) {
    const m = manifest();
    if (m) {
      if (s.placeholder && dataUri(s.placeholder)) return { type: "image/jpeg", body: dataUri(s.placeholder) };
      const shot = s.group === "scene" && m.shots && m.shots[s.id];
      if (shot && shot.source !== "photo" && dataUri(shot.thumb)) return { type: "image/jpeg", body: dataUri(shot.thumb) }; // its pool photo or emoji art
      const pool = s.group === "pool" && /^pool-([a-z]+)-(\d+)$/.exec(s.id);
      const kind = s.kind || s.art || (pool && pool[1]);
      const variant = Number(s.variant) || (pool ? Number(pool[2]) - 1 : 0);
      const arts = kind && m.art && m.art[kind];
      if (Array.isArray(arts) && arts.length) { const a = arts[variant % arts.length]; if (a && dataUri(a.thumb)) return { type: "image/jpeg", body: dataUri(a.thumb) }; }
    }
    // quiet, desaturated colours like the app's art; plain hex, which every SVG renderer reads
    const tones = ["#2c3a47", "#2b3d36", "#463a2c", "#3a3247", "#2c4045", "#452f3b", "#35402b", "#47412c", "#2f3540"];
    let h = 0; for (const c of s.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const bg = tones[h % tones.length];
    const svg = (inner) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 120 120">${inner}</svg>`);
    if (s.group === "avatar") {
      const initial = esc((s.name || s.title || "?").trim().charAt(0).toUpperCase());
      return { type: "image/svg+xml", body: svg(`<rect width="120" height="120" fill="${bg}"/><text x="60" y="74" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="44" font-weight="700" fill="#f4f6f9" fill-opacity="0.9">${initial}</text>`) };
    }
    const icon = s.accept.includes("video") && !s.accept.includes("image")
      ? `<path d="M48 44v32l28-16z" fill="#f4f6f9" opacity=".8"/>`
      : `<rect x="38" y="46" width="44" height="32" rx="6" fill="none" stroke="#f4f6f9" stroke-width="4" opacity=".75"/><circle cx="60" cy="62" r="9" fill="none" stroke="#f4f6f9" stroke-width="4" opacity=".75"/><rect x="50" y="40" width="20" height="8" rx="2" fill="#f4f6f9" opacity=".75"/>`;
    return { type: "image/svg+xml", body: svg(`<rect width="120" height="120" fill="${bg}"/>${icon}`) };
  }

  /* ---------- moving old files aside (never deleted: the last one per slot is kept) */
  async function moveAside(s, files) {
    if (!files.length) return [];
    const dir = path.join(replacedDir, safeName(s.id));
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.mkdir(dir, { recursive: true });
    const moved = [];
    for (const f of files) {
      const to = path.join(dir, path.basename(f));
      try { await fsp.rename(f, to); moved.push([f, to]); }
      catch (e) {
        if (e.code === "EXDEV") { await fsp.copyFile(f, to); await fsp.rm(f, { force: true }); moved.push([f, to]); }
        else if (e.code !== "ENOENT") throw e;
      }
    }
    return moved;
  }

  /* ---------- reading an upload */
  function consume(req, res, onChunk) {
    if (req.waitsForContinue) { req.waitsForContinue = false; res.writeContinue(); }
    return new Promise((resolve, reject) => {
      let done = false, working = 0, ended = false;
      const finish = (e) => { if (done) return; done = true; if (e) reject(e); else resolve(); };
      req.on("data", (chunk) => {
        if (done) return;
        req.pause(); working++;
        Promise.resolve().then(() => onChunk(chunk)).then(() => { working--; if (!done) { if (ended && !working) finish(); else req.resume(); } }, (e) => { working--; finish(e); });
      });
      req.on("end", () => { ended = true; if (!working) finish(); });
      req.on("error", (e) => finish(new HttpError(400, "The upload stopped: " + e.message, "aborted")));
      req.on("close", () => { if (!req.complete) finish(new HttpError(400, "The upload was cut off.", "aborted")); });
    });
  }
  class UploadSink {
    constructor(dir, accept) { this.dir = dir; this.accept = accept; this.head = []; this.headLen = 0; this.bytes = 0; this.fh = null; this.type = null; this.tmp = null; this.max = Math.max(...accept.map((k) => LIMITS[k])); }
    async write(buf) {
      this.bytes += buf.length;
      if (this.bytes > (this.type ? LIMITS[this.type.kind] : this.max)) this.tooBig();
      if (this.type) return this.writeAll(buf);
      this.head.push(buf); this.headLen += buf.length;
      if (this.headLen >= 64) await this.open();
    }
    tooBig() {
      const k = this.type ? this.type.kind : this.accept.length === 1 ? this.accept[0] : "video";
      fail(413, `Too big: ${k === "video" ? "videos" : "photos"} can be up to ${mb(LIMITS[k])}.`, "too_big");
    }
    async open() {
      const head = Buffer.concat(this.head); this.head = null;
      const t = sniff(head);
      if (!t) fail(415, `That isn't a photo or video this demo can use (${this.accept.map((k) => EXTS[k].join(", ")).join("; ")}).`, "bad_type");
      if (!this.accept.includes(t.kind)) fail(415, `This slot needs ${this.accept.includes("video") ? "a video" : "a photo"}, and that file is ${t.kind === "video" ? "a video" : "a photo"}.`, "wrong_kind");
      this.type = t;
      if (this.bytes > LIMITS[t.kind]) this.tooBig();
      await fsp.mkdir(this.dir, { recursive: true });
      this.tmp = path.join(this.dir, `.upload-${crypto.randomBytes(6).toString("hex")}.${t.ext}`);
      this.fh = await fsp.open(this.tmp, "wx", 0o644);
      await this.writeAll(head);
    }
    async writeAll(buf) { let o = 0; while (o < buf.length) { const { bytesWritten } = await this.fh.write(buf, o, buf.length - o); o += bytesWritten; } }
    async finish() {
      if (!this.type) { if (!this.headLen) fail(400, "The file is empty.", "empty"); await this.open(); }
      await this.fh.close(); this.fh = null;
      return { tmp: this.tmp, type: this.type, bytes: this.bytes };
    }
    async abort() { try { if (this.fh) await this.fh.close(); } catch {} this.fh = null; if (this.tmp) await fsp.rm(this.tmp, { force: true }).catch(() => {}); }
  }

  async function imageInfo(file) {
    const r = await runLines("sips", ["-g", "pixelWidth", "-g", "pixelHeight", file], { timeoutMs: 30000, children });
    if (r.error && r.error.code === "ENOENT") return { unknown: true }; // not a Mac: photos.py checks it later
    const w = /pixelWidth:\s*(\d+)/.exec(r.out), h = /pixelHeight:\s*(\d+)/.exec(r.out);
    if (r.code !== 0 || !w || !h || !Number(w[1]) || !Number(h[1])) return null;
    return { width: Number(w[1]), height: Number(h[1]) };
  }

  async function handleUpload(req, res, s) {
    if (slotLocks.has(s.id)) fail(409, "Another upload to this slot is still running.", "busy");
    const max = Math.max(...s.accept.map((k) => LIMITS[k]));
    const ct = String(req.headers["content-type"] || "").toLowerCase();
    const multipart = ct.startsWith("multipart/form-data");
    const cl = req.headers["content-length"] !== undefined ? Number(req.headers["content-length"]) : null;
    if (cl !== null && cl > max + (multipart ? 65536 : 0)) fail(413, `Too big: ${s.accept.includes("video") ? "videos" : "photos"} can be up to ${mb(max)}.`, "too_big");
    let filename = null;
    try { if (req.headers["x-filename"]) filename = decodeURIComponent(String(req.headers["x-filename"])); } catch { filename = String(req.headers["x-filename"]); }
    const checkName = (n) => {
      const e = extOf(n);
      const ok = s.accept.flatMap((k) => EXTS[k]);
      if (e && !ok.includes(e)) fail(415, `.${e} files can't be used here. Use ${ok.join(", ")}.`, "bad_ext");
    };
    if (filename) checkName(filename);
    slotLocks.add(s.id);
    const sink = new UploadSink(path.dirname(s.abs), s.accept);
    try {
      if (multipart) {
        const b = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(String(req.headers["content-type"]));
        const reader = new MultipartFileReader(b && (b[1] || b[2]));
        await consume(req, res, async (chunk) => {
          for (const ev of reader.feed(chunk)) {
            if (ev.type === "file") { if (ev.filename) { filename = ev.filename; checkName(filename); } }
            else if (ev.type === "data") await sink.write(ev.buf);
          }
        });
        reader.finish();
      } else {
        await consume(req, res, (chunk) => sink.write(chunk));
      }
      let { tmp, type, bytes } = await sink.finish();
      let info = null;
      if (type.kind === "image") {
        info = await imageInfo(tmp);
        if (!info) fail(422, "That photo couldn't be opened. Try exporting it again as a JPEG.", "unreadable");
      }
      let ext = type.ext;
      if (s.group === "live" && type.ext !== "jpg" && info && !info.unknown) {
        // the live photo is picked in Chrome's file dialog on stage, and Chrome can't open HEIC: keep it as a real JPEG
        const jpg = tmp.replace(/\.[a-z]+$/, "") + "-c.jpg";
        const r = await runLines("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "90", tmp, "--out", jpg], { timeoutMs: 60000, children });
        if (r.code === 0 && isFile(jpg)) { await fsp.rm(tmp, { force: true }); sink.tmp = tmp = jpg; ext = "jpg"; bytes = fs.statSync(jpg).size; }
        else { await fsp.rm(jpg, { force: true }); say(`  ! couldn't convert the live photo to JPEG; keeping it as .${ext}`); }
      }
      const defs = await slotDefs();
      const before = slotFiles(defs).get(s.id) || [];
      const final = s.abs + "." + ext;
      const moved = await moveAside(s, before);
      try { await fsp.rename(tmp, final); }
      catch (e) { for (const [from, to] of moved) await fsp.rename(to, from).catch(() => {}); throw e; }
      sink.tmp = null;
      say(`  ${s.id} <- ${filename || "upload"} (${mb(bytes)}${info && info.width ? `, ${info.width}x${info.height}` : ""}) saved as ${relOrAbs(final)}${moved.length ? ` (old one kept in ${relOrAbs(path.join(replacedDir, safeName(s.id)))})` : ""}`);
      const files = slotFiles(defs);
      const cur = files.get(s.id) || [];
      if (cur[0]) await Promise.race([makeThumb(s, cur[0]).catch(() => null), sleep(15000)]);
      const state = slotState(s, cur);
      sendJson(req, res, 201, { ok: true, slot: state, replaced: moved.map(([f]) => path.basename(f)), width: info && info.width, height: info && info.height, message: `Saved as ${state.file}` });
    } catch (e) {
      await sink.abort();
      throw e;
    } finally {
      slotLocks.delete(s.id);
    }
  }

  async function handleDelete(req, res, s) {
    if (slotLocks.has(s.id)) fail(409, "An upload to this slot is still running.", "busy");
    slotLocks.add(s.id);
    try {
      const defs = await slotDefs();
      const moved = await moveAside(s, slotFiles(defs).get(s.id) || []);
      if (moved.length) say(`  ${s.id}: removed ${moved.map(([f]) => path.basename(f)).join(", ")} (kept in ${relOrAbs(path.join(replacedDir, safeName(s.id)))})`);
      sendJson(req, res, 200, { ok: true, removed: moved.map(([f]) => path.basename(f)), keptIn: moved.length ? relOrAbs(path.join(replacedDir, safeName(s.id))) : null, slot: slotState(s, slotFiles(defs).get(s.id) || []) });
    } finally { slotLocks.delete(s.id); }
  }

  /* ---------- prepare and apply (streamed as one JSON object per line) */
  function stream(res) {
    res.writeHead(200, baseHeaders({ "Content-Type": "application/x-ndjson; charset=utf-8" }));
    return (o) => { try { res.write(JSON.stringify(o) + "\n"); } catch {} };
  }
  async function runPrepare(emit) {
    const t0 = Date.now();
    emit({ t: "step", step: "prepare", text: "Preparing photos (photos.py)…" });
    const lines = [];
    const r = await runLines(pyBin(), [photosScript], {
      timeoutMs: 10 * 60 * 1000, children, env: pyEnv(),
      onLine: (l) => { lines.push(l); if (lines.length > 400) lines.shift(); emit({ t: "line", step: "prepare", text: l }); },
    });
    const ok = r.code === 0;
    const pick = (re) => { for (let i = lines.length - 1; i >= 0; i--) if (re.test(lines[i])) return lines[i].trim(); return null; };
    const summary = {
      shots: pick(/^Scene shots:|shots have real photos/), avatars: pick(/^Avatars|^Profile photos/), live: pick(/^LIVE photo/),
      manifest: pick(/^(Built|Manifest)/), missing: pick(/^Priority 1 still missing/),
      warnings: lines.filter((l) => /WARNING|warning:/.test(l)).map((l) => l.trim()).slice(0, 12),
    };
    const res = { ok, code: r.code, seconds: Math.round((Date.now() - t0) / 100) / 10, summary, error: ok ? null : (r.timedOut ? "photos.py took longer than 10 minutes" : (r.error ? `couldn't run ${pyBin()}: ${r.error.message}` : `photos.py failed (exit ${r.code})`)), tail: lines.slice(-8) };
    emit({ t: "prepared", ...res });
    return res;
  }
  /* Runs one long job at a time (a second one gets 409) and sends its progress as lines of JSON. The status is 200 even when the job
     fails: the last line, t: "done", says whether it worked. */
  async function withJob(name, req, res, fn) {
    if (job) fail(409, `${job === "apply" ? "Putting photos into the demo" : "Preparing photos"} is already running.`, "busy");
    job = name;
    const emit = stream(res);
    try {
      const out = await fn(emit);
      lastJob = { name, at: Date.now(), ok: !!out.ok };
      emit({ t: "done", ...out });
    } catch (e) {
      lastJob = { name, at: Date.now(), ok: false };
      emit({ t: "done", ok: false, error: e.message });
    } finally { job = null; res.end(); }
  }
  const handlePrepare = (req, res) => withJob("prepare", req, res, async (emit) => {
    const p = await runPrepare(emit);
    say(`  prepare: ${p.ok ? "ok" : "FAILED"} in ${p.seconds} s${p.summary.shots ? ` (${p.summary.shots})` : ""}`);
    return { ok: p.ok, prepare: p, message: p.ok ? "Photos prepared." : `Preparing failed: ${p.error}` };
  });
  const handleApply = (req, res) => withJob("apply", req, res, async (emit) => {
    const p = await runPrepare(emit);
    if (!p.ok) return { ok: false, prepare: p, applied: false, message: `Preparing failed, so the demo was left as it is: ${p.error}` };
    const running = await demoRunning();
    if (!running) {
      const out = { ok: true, applied: false, demoRunning: false, prepare: p, message: "Saved. They'll be used next time you run npm run demo." };
      say("  apply: no demo running on this port set; photos will be used by the next npm run demo");
      if (onApplied) { try { onApplied(out); } catch {} }
      return out;
    }
    emit({ t: "step", step: "reset", text: "Reseeding the running demo (run.mjs --reset)…" });
    const t0 = Date.now(), tail = [];
    const r = await runLines(process.execPath, [runScript, "--reset", "--no-open", "--ports", String(set)], {
      timeoutMs: 5 * 60 * 1000, children, env: { ...process.env, DEMO_PORT_SET: String(set), NO_COLOR: "1", ...(customDirs || buildDir !== path.dirname(DEFAULTS.manifestFile) ? { DEMO_PHOTOS_BUILD: buildDir } : {}) },
      onLine: (l) => { const clean = l.replace(/\x1b\[[0-9;]*m/g, ""); tail.push(clean); if (tail.length > 60) tail.shift(); emit({ t: "line", step: "reset", text: clean }); },
    });
    const ok = r.code === 0;
    const out = {
      ok, applied: ok, demoRunning: true, prepare: p, seconds: Math.round((Date.now() - t0) / 100) / 10, tail: tail.slice(-10),
      message: ok ? "Done. The running demo was reseeded with these photos." : `Reseeding failed (exit ${r.code}${r.timedOut ? ", timed out" : ""}). Run npm run demo:reset in a terminal to see why.`,
    };
    say(`  apply: ${ok ? "demo reseeded" : "reseed FAILED"} (${out.seconds} s)`);
    if (onApplied) { try { onApplied(out); } catch {} }
    return out;
  });

  /* ---------- plumbing: headers, auth, routing */
  const baseHeaders = (extra = {}) => ({
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    "Cross-Origin-Resource-Policy": "same-origin", ...extra,
  });
  function send(req, res, status, type, body, extra = {}) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    const b = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, baseHeaders({ "Content-Type": type, "Content-Length": b.length, ...extra }));
    res.end(req.method === "HEAD" ? undefined : b);
  }
  const sendJson = (req, res, status, obj, extra) => send(req, res, status, "application/json; charset=utf-8", JSON.stringify(obj), extra);
  const sendError = (req, res, e) => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) say(`  ! server error: ${(e && e.stack) || e}`);
    const body = { ok: false, error: e instanceof HttpError ? e.message : "Something went wrong on the photo server: " + ((e && e.message) || e), code: e instanceof HttpError ? e.code : "server" };
    // after an early refusal the rest of the upload is not read: close the connection once the answer is out
    const extra = req.method === "POST" && !req.complete ? { Connection: "close" } : {};
    sendJson(req, res, status, body, extra);
    if (extra.Connection) { req.resume(); res.on("finish", () => setTimeout(() => req.destroy(), 500)); }
  };
  const tokenOk = (t) => { if (!tokenBuf || typeof t !== "string") return false; const b = Buffer.from(t); return b.length === tokenBuf.length && crypto.timingSafeEqual(b, tokenBuf); };
  const cookieToken = (req) => { const m = new RegExp(`(?:^|;\\s*)${TOKEN_COOKIE}=([^;]+)`).exec(String(req.headers.cookie || "")); return m ? m[1] : null; };
  function hostOk(req, actualPort) {
    if (lan) return true; // the token protects it
    const h = String(req.headers.host || "").toLowerCase();
    return [`127.0.0.1:${actualPort}`, `localhost:${actualPort}`, `[::1]:${actualPort}`].includes(h);
  }
  function csrfOk(req) {
    if (req.headers[CSRF_HEADER] !== "1") return false;
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return false;
    const origin = req.headers.origin;
    if (origin && origin !== "null" && origin !== `http://${req.headers.host}`) return false;
    if (origin === "null") return false;
    return true;
  }

  const server = createServer(async (req, res) => {
    try {
      const actualPort = server.address() && server.address().port;
      if (!hostOk(req, actualPort)) return send(req, res, 421, "text/plain; charset=utf-8", "This page only answers on 127.0.0.1.\n");
      let url;
      try { url = new URL(req.url || "/", "http://localhost"); } catch { return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n"); }
      let p;
      try { p = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n"); }
      if (p.includes("\0")) return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n");
      const extra = {};
      if (lan) {
        const qt = url.searchParams.get("t");
        const ok = tokenOk(qt) || tokenOk(String(req.headers["x-intake-token"] || "")) || tokenOk(cookieToken(req));
        if (!ok) {
          if (p.startsWith("/api/")) return sendJson(req, res, 401, { ok: false, error: "This link is missing its key. Open the link printed in the terminal (it ends in ?t=…).", code: "token" });
          return send(req, res, 401, "text/html; charset=utf-8", `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Demo photos</title><body style="font:16px -apple-system,system-ui,sans-serif;background:#0b0e13;color:#f4f6f9;padding:24px;line-height:1.5"><h1 style="font-size:20px">Open the link from the terminal</h1><p>This page needs the full link printed by <code>npm run demo:photos-page -- --lan</code>, the one that ends in <code>?t=…</code>, or scan its QR code.</p></body>`);
        }
        if (tokenOk(qt)) extra["Set-Cookie"] = `${TOKEN_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`;
      }
      const m = req.method;
      if (p === "/" || p === "/index.html") {
        if (m !== "GET" && m !== "HEAD") return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n", { Allow: "GET, HEAD" });
        const nonce = crypto.randomBytes(16).toString("base64");
        const html = fs.readFileSync(PAGE_FILE, "utf8").replaceAll("__NONCE__", nonce);
        return send(req, res, 200, "text/html; charset=utf-8", html, {
          ...extra,
          "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
        });
      }
      if (p === "/favicon.ico") return send(req, res, 204, "image/x-icon", "");
      if (p === "/api/slots" || p === "/api/status") {
        if (m !== "GET" && m !== "HEAD") return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n", { Allow: "GET, HEAD" });
        const payload = await slotsPayload();
        return sendJson(req, res, 200, p === "/api/status" ? payload.status : payload, extra);
      }
      if (p === "/api/qr.svg") {
        const u = server.intake && server.intake.lanUrl;
        if (!lan || !u) return send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
        return send(req, res, 200, "image/svg+xml", qrSvg(u), extra);
      }
      const thumb = /^\/api\/thumb\/([^/]+)$/.exec(p);
      if (thumb) {
        if (m !== "GET" && m !== "HEAD") return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n", { Allow: "GET, HEAD" });
        const defs = await slotDefs();
        const s = defs.byId.get(thumb[1]);
        if (!s) return sendJson(req, res, 404, { ok: false, error: "No such slot.", code: "no_slot" });
        const cur = (slotFiles(defs).get(s.id) || [])[0];
        const t = cur ? await makeThumb(s, cur).catch(() => null) : null;
        if (t) return send(req, res, 200, "image/jpeg", fs.readFileSync(t), { ...extra, "X-Thumb": "file" });
        const ph = placeholder(s);
        return send(req, res, 200, ph.type, ph.body, { ...extra, "X-Thumb": "placeholder", ...(ph.type === "image/svg+xml" ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } : {}) });
      }
      const up = /^\/api\/upload\/([^/]+)$/.exec(p), del = /^\/api\/slot\/([^/]+)$/.exec(p);
      if (up || del || p === "/api/prepare" || p === "/api/apply") {
        const want = del ? "DELETE" : "POST";
        if (m !== want) { if (m === "POST" || m === "PUT") req.resume(); return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n", { Allow: want }); }
        if (!csrfOk(req)) fail(403, "Refused: this request didn't come from the photo page.", "csrf");
        if (p === "/api/prepare") return await handlePrepare(req, res);
        if (p === "/api/apply") return await handleApply(req, res);
        const defs = await slotDefs();
        const s = defs.byId.get((up || del)[1]);
        if (!s) fail(404, "No such slot.", "no_slot");
        return await (up ? handleUpload(req, res, s) : handleDelete(req, res, s));
      }
      return send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
    } catch (e) {
      sendError(req, res, e);
    }
  });
  server.requestTimeout = 30 * 60 * 1000; // a big video over slow Wi-Fi
  server.headersTimeout = 60 * 1000;
  // curl and others ask before sending a big body: refuse early if it can't work
  server.on("checkContinue", (req, res) => {
    const cl = Number(req.headers["content-length"] || 0);
    if (cl > LIMITS.video + 65536) { res.writeHead(413, baseHeaders({ "Content-Type": "application/json; charset=utf-8", Connection: "close" })); res.end(JSON.stringify({ ok: false, error: `Too big: the most is ${mb(LIMITS.video)}.`, code: "too_big" })); return; }
    req.waitsForContinue = true; // the upload handler sends "100 Continue" once the slot, type and size look right
    server.emit("request", req, res);
  });
  server.on("close", () => { for (const c of children) { try { c.kill("SIGTERM"); } catch {} } });
  server.intake = { token, set, ports, photosDir, liveDir, manifestFile, lan, lanUrl: null, localUrl: null };
  server.on("listening", () => {
    const a = server.address();
    server.intake.port = a.port;
    server.intake.localUrl = `http://127.0.0.1:${a.port}/${lan ? `?t=${token}` : ""}`;
    const bindsAll = host === "0.0.0.0" || host === "::";
    const ip = bindsAll ? lanAddresses()[0] : host !== "127.0.0.1" && host !== "localhost" ? host : null;
    server.intake.lanUrl = lan && ip ? `http://${ip}:${a.port}/?t=${token}` : null;
    // clean up uploads a crash left behind (older than an hour)
    for (const dir of [photosDir, liveDir, ...(() => { try { return fs.readdirSync(photosDir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".")).map((e) => path.join(photosDir, e.name)); } catch { return []; } })()]) {
      try { for (const n of fs.readdirSync(dir)) if (n.startsWith(".upload-")) { const f = path.join(dir, n); if (Date.now() - fs.statSync(f).mtimeMs > 3600000) fs.rmSync(f, { force: true }); } } catch {}
    }
  });
  server.listen(port, host);
  return server;
}

/** createPhotoServer, resolved once it listens (rejects if the port is taken). */
export function startPhotoServer(opts = {}) {
  return new Promise((resolve, reject) => {
    const s = createPhotoServer(opts);
    s.once("error", reject);
    s.once("listening", () => { s.off("error", reject); resolve(s); });
  });
}

/* ------------------------------------------------------------------ command line */
const HELP = `Usage: node scripts/demo/intake.mjs [options]   (npm run demo:photos-page -- [options])

  --lan              also open it to your iPhone on the same Wi-Fi: binds all interfaces and requires the one-time
                     link (with ?t=…) printed below, also as a QR code. Home network only.
  --port <n>         port (default: the upload port of the port set, 5070 for set 0)
  --ports <0-9>      port set, like run.mjs (DEMO_PORT_SET works too); "Use in the running demo" reseeds that set
  --host <ip>        bind address (default 127.0.0.1, or 0.0.0.0 with --lan)
  --photos-dir <d>   where shots, avatars and the pool go (default demo/gullick/photos; env DEMO_PHOTOS_DIR)
  --live-dir <d>     where the live photo goes (default demo/gullick/live; env DEMO_LIVE_DIR)
  --open             open the page in your browser
  --no-qr            don't print the QR code
  -h, --help         this text`;

function parseCli(argv) {
  const o = { lan: false, port: null, ports: null, host: null, photosDir: null, liveDir: null, open: false, qr: true, help: false };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v = null;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    const val = () => { if (v !== null) return v; const n = argv[++i]; if (n === undefined || n.startsWith("--")) throw new Error(`${a} needs a value`); return n; };
    if (a === "--lan") o.lan = true;
    else if (a === "--port") o.port = Number(val());
    else if (a === "--ports") o.ports = portSetIndex(val());
    else if (a === "--host") o.host = val();
    else if (a === "--photos-dir") o.photosDir = path.resolve(val());
    else if (a === "--live-dir") o.liveDir = path.resolve(val());
    else if (a === "--open") o.open = true;
    else if (a === "--no-qr") o.qr = false;
    else if (a === "-h" || a === "--help") o.help = true;
    else throw new Error(`Unknown option ${a}\n\n${HELP}`);
  }
  if (o.port !== null && (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535)) throw new Error("--port must be a whole number from 1024 to 65535");
  return o;
}

async function main() {
  let o;
  try { o = parseCli(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (o.help) { console.log(HELP); return; }
  const set = o.ports !== null ? o.ports : portSetIndex();
  process.env.DEMO_PORT_SET = String(set);
  const TTY = !!process.stdout.isTTY;
  const c = (code) => (s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  const bold = c("1"), dim = c("2"), cyan = c("36"), yellow = c("33"), green = c("32");
  const host = o.host || (o.lan ? "0.0.0.0" : "127.0.0.1");
  const opts = { host, lan: o.lan, set, ...(o.port ? { port: o.port } : {}) };
  if (o.photosDir) opts.photosDir = o.photosDir;
  if (o.liveDir) opts.liveDir = o.liveDir;
  else if (o.photosDir) opts.liveDir = path.join(o.photosDir, "..", "live");
  let server;
  try { server = await startPhotoServer(opts); }
  catch (e) {
    const port = o.port || portSet(set).upload;
    console.error(e.code === "EADDRINUSE" ? `Port ${port} is already in use (is the photo page already running?). Try --port ${port + 1}.` : `Couldn't start: ${e.message}`);
    process.exit(1);
  }
  const it = server.intake;
  const line = "─".repeat(64);
  console.log(green(line));
  console.log(green(bold("  Demo photos")) + dim(`  (port set ${set}; photos in ${relOrAbs(it.photosDir)}, live photo in ${relOrAbs(it.liveDir)})`));
  console.log(`  On this Mac   ${cyan(it.localUrl)}`);
  if (o.lan) {
    if (it.lanUrl) {
      console.log(`  On your phone ${cyan(it.lanUrl)}`);
      if (o.qr) { console.log(""); console.log(qrTerminal(it.lanUrl)); console.log(""); }
      console.log(yellow("  Home network only: anyone on this Wi-Fi with this link can add photos. Stop it (Ctrl-C) when you're done."));
    } else console.log(yellow("  --lan: no Wi-Fi address found (is the Mac on Wi-Fi?). Only this Mac can open the page."));
  } else console.log(dim("  From your iPhone camera: stop this and run  npm run demo:photos-page -- --lan"));
  console.log(`  ${bold("Ctrl-C")} stops it.`);
  console.log(green(line));
  if (o.open && process.platform === "darwin") spawn("open", [it.localUrl], { stdio: "ignore", detached: true }).unref();
  const stop = () => { server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(0), 300).unref(); };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
}
