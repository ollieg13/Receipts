// The photo upload page (scripts/demo/intake.mjs + photos.html): uploads land in the right file, old ones are kept aside,
// and nothing outside the slot list can be written, read or listed. Runs without emulators; everything is written to a
// temporary copy of the photo folders, never to demo/gullick/photos or demo/gullick/live.
// Run with: DEMO_PORT_SET=6 node tests/demo-intake.test.mjs   (DEMO_PORT_SET=<k> uses that set's upload port; set 0 or
// none picks free ports, so it never collides with a photo page that is already running)
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  startPhotoServer, sniff, MultipartFileReader, resolveTarget, fallbackSlots, validateSlots, qrMatrix, qrSvg, LIMITS, findPython,
} from "../scripts/demo/intake.mjs";
import { portSet, portSetIndex } from "../scripts/demo/ports.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SET = portSetIndex();
const PORTS = portSet(SET);
const MAIN_PORT = SET === 0 ? 0 : PORTS.upload;
const MAC = process.platform === "darwin" && spawnSync("sips", ["--help"], { stdio: "ignore" }).status !== null;

let passed = 0, failed = 0, skipped = 0;
async function check(name, fn) {
  try { const r = await fn(); if (r === "skip") { skipped++; console.log("  skip " + name); } else { passed++; console.log("  ok   " + name); } }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.stack) || e).split("\n").slice(0, 4).join("\n       ")); }
}
function assert(c, m) { if (!c) throw new Error(m || "assertion failed"); }
function eq(a, b, m) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((m || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

/* ---------- test files */
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "receipts-intake-"));
const PHOTOS = path.join(TMP, "gullick", "photos"), LIVE = path.join(TMP, "gullick", "live"), CACHE = path.join(TMP, "cache");
fs.mkdirSync(PHOTOS, { recursive: true }); fs.mkdirSync(LIVE, { recursive: true });
fs.writeFileSync(path.join(PHOTOS, "README.md"), "readme stays\n");
const TINY_JPEG = Buffer.from("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAQABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDZooorxz4c/9k=", "base64");
function crc32(buf) { let c, crc = 0xffffffff; for (const b of buf) { c = (crc ^ b) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function png(w, h) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 255) / w; raw[o + 1] = (y * 255) / h; raw[o + 2] = 120; }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PNG = png(640, 480);
const SRC = path.join(TMP, "src"); fs.mkdirSync(SRC);
fs.writeFileSync(path.join(SRC, "a.png"), PNG);
let BIG_JPEG = TINY_JPEG, HEIC = null, MOV = null;
if (MAC) {
  spawnSync("sips", ["-s", "format", "jpeg", path.join(SRC, "a.png"), "--out", path.join(SRC, "a.jpg")], { stdio: "ignore" });
  spawnSync("sips", ["-s", "format", "heic", path.join(SRC, "a.png"), "--out", path.join(SRC, "a.heic")], { stdio: "ignore" });
  if (fs.existsSync(path.join(SRC, "a.jpg"))) BIG_JPEG = fs.readFileSync(path.join(SRC, "a.jpg"));
  if (fs.existsSync(path.join(SRC, "a.heic"))) HEIC = fs.readFileSync(path.join(SRC, "a.heic"));
  // a real, tiny movie (half a second, low quality) cut from one of the Mac's own wallpapers
  const wall = "/System/Library/Desktop Pictures/.wallpapers/Sonoma/Sonoma Graphic Dark Portrait.mov";
  if (fs.existsSync(wall)) {
    spawnSync("avconvert", ["--source", wall, "--preset", "PresetLowQuality", "--output", path.join(SRC, "tiny.mov"), "--duration", "0.5", "--replace"], { stdio: "ignore", timeout: 60000 });
    if (fs.existsSync(path.join(SRC, "tiny.mov"))) MOV = fs.readFileSync(path.join(SRC, "tiny.mov"));
  }
}
// magic-only stand-ins, for the type checks (and when the Mac tools aren't there)
const FAKE_MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from("ftypqt  "), Buffer.alloc(8), Buffer.from("movie data here, not a real movie")]);
const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.from([0, 0, 2, 0]), Buffer.from("isomiso2"), Buffer.alloc(40)]);
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(64)]);

// a stand-in photos.py: --slots prints a list with a video slot and some bad targets; without it, prints a build summary
const FAKE_PY = path.join(TMP, "fake_photos.py");
const PY_ENV = path.join(TMP, "py-env.json");
fs.writeFileSync(FAKE_PY, `import json, os, sys, time
photos = os.environ.get("DEMO_PHOTOS_DIR", "")
if "--slots" in sys.argv:
    walk = os.path.join(photos, "pool", "walk_1.jpg")
    slots = [
        {"id": "S05", "group": "scene", "title": "Keilah, Workout", "shoot": "Gym", "where": "Feed", "priority": 1, "accept": ["image"], "target": "demo/gullick/photos/S05", "have": False, "file": None},
        {"id": "walk-1", "group": "pool", "title": "Walk", "shoot": "A path", "where": "History", "priority": 3, "accept": ["image"], "target": "demo/gullick/photos/pool/walk-1", "have": os.path.exists(walk), "file": walk if os.path.exists(walk) else None},
        {"id": "V01", "group": "video", "title": "Clip", "shoot": "Anything", "where": "Feed", "priority": 2, "accept": ["video"], "target": "demo/gullick/photos/video/V01", "have": False, "file": None},
        {"id": "LIVE", "group": "live", "title": "Live", "shoot": "Workout", "where": "On stage", "priority": 1, "accept": ["image"], "target": "demo/gullick/live/workout", "have": False, "file": None},
        {"id": "evil1", "group": "scene", "title": "x", "accept": ["image"], "target": "demo/gullick/photos/../../../etc/passwd"},
        {"id": "evil2", "group": "scene", "title": "x", "accept": ["image"], "target": "/etc/passwd"},
        {"id": "evil3", "group": "scene", "title": "x", "accept": ["image"], "target": "demo/gullick/family"},
        {"id": "../evil4", "group": "scene", "title": "x", "accept": ["image"], "target": "demo/gullick/photos/x"},
        {"id": "evil5", "group": "scene", "title": "x", "accept": ["exe"], "target": "demo/gullick/photos/y"},
    ]
    print(json.dumps({"slots": slots, "places": {"S05": "gym", "walk-1": "outdoors", "../x": "bad"}, "placeNames": {"gym": "Workout gear", "outdoors": "Outdoors"}, "minimum": ["S05", "LIVE"]}))
    sys.exit(0)
json.dump({k: os.environ.get(k) for k in ("DEMO_PHOTOS_DIR", "DEMO_LIVE_DIR", "DEMO_PHOTOS_BUILD")}, open(${JSON.stringify(PY_ENV)}, "w"))
print("Working: 0 art sets, 2 photos, 1 avatars ...", flush=True)
time.sleep(1.2)
print("  S05  photo  Keilah, Workout  S05.jpg")
print("1 of 28 shots have real photos.")
print("Avatars from photos: ollie (1 of 13)")
print("LIVE photo: demo/gullick/live/workout.jpg: ready (640x480)")
print("Built demo/gullick/.build/photos.json: 3.1 MB in 1.2 s (made 0 art sets, 2 photos, 1 avatars).")
`);
// a stand-in run.mjs: remembers how it was called
const FAKE_RUN = path.join(TMP, "fake_run.mjs"), RUN_ARGS = path.join(TMP, "run-args.json");
fs.writeFileSync(FAKE_RUN, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(RUN_ARGS)}, JSON.stringify({ args: process.argv.slice(2), set: process.env.DEMO_PORT_SET, build: process.env.DEMO_PHOTOS_BUILD })); console.log("Resetting the running demo: Gullick Family"); console.log("  READY  (reset)");`);

/* ---------- requests */
function request(port, method, p, { headers = {}, body = null, host = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { ...(host ? { Host: host } : {}), ...headers } }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => {
        const buf = Buffer.concat(parts);
        let json = null; try { json = JSON.parse(buf.toString()); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: buf, json, text: buf.toString() });
      });
    });
    r.on("error", reject);
    if (body) r.end(body); else r.end();
  });
}
const CSRF = { "X-Receipts-Intake": "1" };
const up = (port, id, body, extra = {}) => request(port, "POST", "/api/upload/" + id, { headers: { ...CSRF, "Content-Type": "application/octet-stream", ...extra }, body });
function multipart(filename, data, fields = {}) {
  const b = "----receiptsTest" + Math.random().toString(16).slice(2);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/jpeg\r\n\r\n`), data, Buffer.from(`\r\n--${b}--\r\n`));
  return { body: Buffer.concat(parts), type: `multipart/form-data; boundary=${b}` };
}
async function ndjson(port, p, headers = CSRF) {
  const r = await request(port, "POST", p, { headers });
  const lines = r.text.split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { bad: l }; } });
  return { ...r, lines, done: lines.find((l) => l.t === "done") };
}
const runAsync = (cmd, args) => new Promise((resolve) => {
  const c = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  c.stdout.on("data", (d) => (stdout += d)); c.stderr.on("data", (d) => (stderr += d));
  c.on("error", (e) => resolve({ status: -1, stdout, stderr: e.message }));
  c.on("close", (status) => resolve({ status, stdout, stderr }));
});
const listAll = (dir) => { const out = []; const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(path.relative(TMP, p)); } }; walk(dir); return out.sort(); };

const family = JSON.parse(fs.readFileSync(path.join(ROOT, "demo", "gullick", "family.json"), "utf8"));
const roots = { photosDir: PHOTOS, liveDir: LIVE };
const servers = [];
const open = async (opts) => { const s = await startPhotoServer({ log: null, set: SET, photosDir: PHOTOS, liveDir: LIVE, cacheDir: CACHE, ...opts }); servers.push(s); return s; };

console.log(`photo upload page (port set ${SET}${MAIN_PORT ? `, port ${MAIN_PORT}` : ", free ports"}; files in ${TMP})`);

/* ---------- pure parts */
await check("sniff: tells photos and videos apart by their first bytes, not their names", () => {
  eq(sniff(TINY_JPEG), { kind: "image", ext: "jpg", mime: "image/jpeg" });
  eq(sniff(PNG).ext, "png");
  eq(sniff(Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBPVP8 "), Buffer.alloc(16)])).ext, "webp");
  if (HEIC) eq(sniff(HEIC), { kind: "image", ext: "heic", mime: "image/heic" });
  eq(sniff(FAKE_MOV).ext, "mov"); eq(sniff(FAKE_MP4).ext, "mp4");
  if (MOV) eq(sniff(MOV).kind, "video");
  eq(sniff(GIF), null); eq(sniff(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  eq(sniff(Buffer.from("#!/bin/sh\nrm -rf / # pretend")), null); eq(sniff(Buffer.alloc(3)), null);
  eq(sniff(Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from("ftypavif"), Buffer.alloc(20)])), null);
});
await check("multipart reader: finds the file however the body is split, skips other fields", () => {
  const data = crypto.randomBytes(70000);
  const { body, type } = multipart("IMG_0001.JPG", data, { note: "hello", other: "x".repeat(300) });
  const boundary = /boundary=(.+)$/.exec(type)[1];
  for (const size of [1, 7, 61, 1000, 65536, body.length]) {
    const r = new MultipartFileReader(boundary);
    let got = [], file = null, ended = 0;
    for (let i = 0; i < body.length; i += size) for (const ev of r.feed(body.subarray(i, i + size))) {
      if (ev.type === "file") file = ev; else if (ev.type === "data") got.push(ev.buf); else ended++;
    }
    r.finish();
    eq(file.filename, "IMG_0001.JPG"); eq(ended, 1);
    assert(Buffer.concat(got).equals(data), `bytes differ with chunks of ${size}`);
  }
  const cut = new MultipartFileReader(boundary); cut.feed(body.subarray(0, 5000));
  let threw = null; try { cut.finish(); } catch (e) { threw = e; }
  assert(threw && threw.status === 400, "a cut-off form must be refused");
  const none = new MultipartFileReader("abc"); none.feed(Buffer.from("--abc\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\n1\r\n--abc--\r\n"));
  threw = null; try { none.finish(); } catch (e) { threw = e; }
  assert(threw && threw.code === "no_file", "a form without a file must be refused");
});
await check("targets: only inside demo/gullick/photos and demo/gullick/live, no tricks", () => {
  eq(resolveTarget("demo/gullick/photos/S05", roots), path.join(PHOTOS, "S05"));
  eq(resolveTarget("demo/gullick/photos/avatars/ollie", roots), path.join(PHOTOS, "avatars", "ollie"));
  eq(resolveTarget("demo/gullick/photos/pool/walk-1", roots), path.join(PHOTOS, "pool", "walk-1"));
  eq(resolveTarget("demo/gullick/live/workout", roots), path.join(LIVE, "workout"));
  for (const bad of ["demo/gullick/photos/../../family", "demo/gullick/photos/../live/x", "/etc/passwd", "demo/gullick/family", "demo/gullick/photos",
    "demo/gullick/photos/", "demo/gullick/photos/S05.jpg", "demo/gullick/photos/.replaced/S05", "demo\\gullick\\photos\\S05", "demo/gullick/photos/a\0b",
    "demo/gullick/photosX/S05", "demo/gullick/photos//S05", "./demo/gullick/photos/../../../x", "", null, 5, "demo/gullick/live/../photos/S05"]) {
    eq(resolveTarget(bad, roots), null, "accepted " + JSON.stringify(bad));
  }
});
await check("fallback slot list: every shot, the live photo and 13 avatars, all valid", () => {
  const list = fallbackSlots(family);
  const { slots, dropped } = validateSlots(list, roots);
  eq(dropped, []);
  const shots = family.shots.filter((s) => s.id !== "LIVE").length;
  eq(slots.length, shots + 1 + family.members.length);
  eq(slots.filter((s) => s.group === "avatar").length, family.members.length);
  eq(slots.filter((s) => s.group === "live").map((s) => s.target), ["demo/gullick/live/workout"]);
  eq(new Set(slots.map((s) => s.id)).size, slots.length, "ids must be unique");
  assert(slots.filter((s) => s.priority === 1).length >= 10, "the shots seen on stage are 'needed for the demo'");
  assert(slots.every((s) => s.title && s.shoot && s.where), "every slot says what to shoot and where it appears");
});
await check("QR code: right size for a phone link, quiet-zone SVG", () => {
  const m = qrMatrix("http://192.168.1.23:5070/?t=" + "x".repeat(24));
  eq(m.length, 33); // version 4
  for (const [x, y] of [[0, 0], [26, 0], [0, 26]]) for (let i = 0; i < 7; i++) assert(m[y][x + i] && m[y + i][x], "finder pattern edge");
  assert(qrSvg("hi").startsWith("<svg") && qrSvg("hi").includes('fill="#000"'));
});
await check("the real photos.py --slots (when it has it) passes these checks", async () => {
  const py = findPython();
  const r = spawnSync(py, [path.join(ROOT, "scripts", "demo", "photos.py"), "--slots"], { encoding: "utf8", timeout: 60000 });
  if (r.status !== 0) { console.log("       (photos.py has no --slots yet; the page uses the list made from family.json)"); return "skip"; }
  const j = JSON.parse(r.stdout.slice(r.stdout.indexOf("{")));
  const { slots, dropped } = validateSlots(j.slots, { photosDir: path.join(ROOT, "demo", "gullick", "photos"), liveDir: path.join(ROOT, "demo", "gullick", "live") });
  eq(dropped, [], "slots the page would drop");
  assert(slots.length >= 30, "expected the full list, got " + slots.length);
  console.log(`       ${slots.length} slots: ` + ["live", "scene", "avatar", "pool", "video"].map((g) => `${g} ${slots.filter((s) => s.group === g).length}`).join(", "));
});

/* ---------- the server, with the slot list from family.json */
process.on("unhandledRejection", (e) => {
  console.log(e && e.code === "EADDRINUSE" ? `\nPort ${e.port} is in use (a photo page already running on port set ${SET}?). Stop it, or use another DEMO_PORT_SET.` : e);
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
});
const A = await open({ port: MAIN_PORT, photosScript: path.join(TMP, "no-such-photos.py"), manifestFile: path.join(ROOT, "demo", "gullick", ".build", "photos.json"), healthUrl: "http://127.0.0.1:9/__health" });
const PA = A.address().port;

await check("page: served with a nonce'd CSP and no directory listing anywhere", async () => {
  const r = await request(PA, "GET", "/");
  eq(r.status, 200);
  const csp = r.headers["content-security-policy"];
  const nonce = /'nonce-([^']+)'/.exec(csp)[1];
  assert(r.text.includes(`<script nonce="${nonce}">`) && r.text.includes(`<style nonce="${nonce}">`), "script and style carry the nonce");
  assert(!r.text.includes("__NONCE__"));
  assert(/default-src 'none'/.test(csp) && /frame-ancestors 'none'/.test(csp));
  eq(r.headers["x-content-type-options"], "nosniff");
  assert(!r.headers["access-control-allow-origin"], "no CORS");
  assert(!/https?:\/\/(?!127\.0\.0\.1|www\.w3\.org)/.test(r.text.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")), "no external URLs in the page");
  for (const p of ["/api/", "/api", "/photos/", "/demo/gullick/photos/", "/scripts/demo/intake.mjs", "/photos.html", "/../package.json", "/%2e%2e/package.json", "/api/thumb/", "/api/thumb/../../package.json", "/.replaced/"]) {
    const x = await request(PA, "GET", p);
    assert(x.status === 404 || x.status === 400, `${p} answered ${x.status}`);
  }
});
await check("slots: the full list, nothing there yet", async () => {
  const r = await request(PA, "GET", "/api/slots");
  eq(r.status, 200); eq(r.json.source, "fallback");
  eq(r.json.counts.all.have, 0);
  eq(r.json.counts.all.total, family.shots.filter((s) => s.id !== "LIVE").length + 1 + family.members.length);
  eq(r.json.status.demoRunning, false);
  eq(r.json.status.set, SET);
});
await check("upload a JPEG (raw body): lands as photos/S05.jpg, byte for byte, with a thumbnail", async () => {
  const r = await up(PA, "S05", BIG_JPEG, { "X-Filename": encodeURIComponent("IMG_1234.JPG") });
  eq(r.status, 201, r.text);
  const f = path.join(PHOTOS, "S05.jpg");
  assert(fs.existsSync(f) && fs.readFileSync(f).equals(BIG_JPEG), "file content");
  eq(r.json.slot.have, true); eq(r.json.slot.name, "S05.jpg");
  const t = await request(PA, "GET", "/api/thumb/S05");
  eq(t.status, 200); eq(t.headers["content-type"], "image/jpeg");
  if (MAC) eq(t.headers["x-thumb"], "file");
});
await check("replace with a PNG: S05.png, and the old JPEG is kept in .replaced/S05/", async () => {
  const r = await up(PA, "S05", PNG, { "X-Filename": "photo.png" });
  eq(r.status, 201, r.text);
  assert(fs.existsSync(path.join(PHOTOS, "S05.png")), "new file");
  assert(!fs.existsSync(path.join(PHOTOS, "S05.jpg")), "old file gone from the slot");
  assert(fs.readFileSync(path.join(PHOTOS, ".replaced", "S05", "S05.jpg")).equals(BIG_JPEG), "old file kept");
  eq(r.json.replaced, ["S05.jpg"]);
});
await check("a hand-named file (S07-yoga mat.jpg) counts for its slot and is replaced too", async () => {
  fs.writeFileSync(path.join(PHOTOS, "S07-yoga mat.jpg"), TINY_JPEG);
  let s = (await request(PA, "GET", "/api/slots")).json.slots.find((x) => x.id === "S07");
  eq([s.have, s.name], [true, "S07-yoga mat.jpg"]);
  const r = await up(PA, "S07", BIG_JPEG);
  eq(r.status, 201);
  eq(fs.readdirSync(PHOTOS).filter((n) => n.startsWith("S07")), ["S07.jpg"]);
});
await check("multipart upload (curl -F style), with extra fields", async () => {
  const { body, type } = multipart("IMG_9.jpg", BIG_JPEG, { caption: "hello" });
  const r = await request(PA, "POST", "/api/upload/S06", { headers: { ...CSRF, "Content-Type": type }, body });
  eq(r.status, 201, r.text);
  assert(fs.readFileSync(path.join(PHOTOS, "S06.jpg")).equals(BIG_JPEG));
});
await check("curl -F against the running server (real multipart from curl)", async () => {
  const which = spawnSync("curl", ["--version"], { stdio: "ignore" });
  if (which.status !== 0) return "skip";
  // spawned, not spawnSync: the server answering curl runs in this same process
  const r = await runAsync("curl", ["-s", "-o", "-", "-w", "\n%{http_code}", "-H", "X-Receipts-Intake: 1", "-F", `file=@${path.join(SRC, "a.png")};filename=from-curl.png`, `http://127.0.0.1:${PA}/api/upload/S08`]);
  const code = r.stdout.trim().split("\n").pop();
  eq(code, "201", r.stdout);
  assert(fs.readFileSync(path.join(PHOTOS, "S08.png")).equals(PNG));
});
await check("HEIC: an avatar stays HEIC (photos.py converts it), the live photo becomes a real JPEG", async () => {
  if (!HEIC) return "skip";
  let r = await up(PA, "avatar-ollie", HEIC, { "X-Filename": "IMG_0001.HEIC" });
  eq(r.status, 201, r.text);
  assert(fs.existsSync(path.join(PHOTOS, "avatars", "ollie.heic")));
  r = await up(PA, "LIVE", HEIC, { "X-Filename": "IMG_0002.HEIC" });
  eq(r.status, 201, r.text);
  const live = fs.readFileSync(path.join(LIVE, "workout.jpg"));
  eq(sniff(live).ext, "jpg");
  eq(fs.readdirSync(LIVE).filter((n) => !n.startsWith(".")), ["workout.jpg"]);
  eq([r.json.width, r.json.height], [640, 480]);
});
await check("the client's file name is never a path: ../../ in X-Filename changes nothing", async () => {
  const before = listAll(TMP);
  const r = await up(PA, "S09", TINY_JPEG, { "X-Filename": encodeURIComponent("../../../../evil.jpg") });
  eq(r.status, 201, r.text);
  const after = listAll(TMP);
  eq(after.filter((f) => !before.includes(f)).filter((f) => !f.startsWith("cache")), [path.join("gullick", "photos", "S09.jpg")]);
});
await check("bad slot ids and traversal in the address: 404, nothing written", async () => {
  const before = listAll(TMP).filter((f) => !f.startsWith("cache"));
  for (const id of ["S99", "..%2F..%2Fetc", "%2e%2e%2fS05", "S05%2F..%2F..%2Fx", "..", ".", "avatar-ollie%00", "S05/extra", "evil1", "LIVE.jpg", encodeURIComponent("../photos/S05")]) {
    const r = await up(PA, id, TINY_JPEG);
    assert(r.status === 404 || r.status === 400, `${id} answered ${r.status}`);
    const t = await request(PA, "GET", "/api/thumb/" + id);
    assert(t.status === 404 || t.status === 400, `thumb ${id} answered ${t.status}`);
  }
  eq(listAll(TMP).filter((f) => !f.startsWith("cache")), before);
});
await check("wrong types: GIF, SVG, script, empty, .exe name, corrupt JPEG, video in a photo slot", async () => {
  const cases = [[GIF, {}, 415], [Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), { "X-Filename": "x.jpg" }, 415],
    [Buffer.from("#!/bin/sh\necho hi\n".repeat(10)), {}, 415], [Buffer.alloc(0), {}, 400], [TINY_JPEG, { "X-Filename": "run.exe" }, 415],
    [FAKE_MOV, { "X-Filename": "clip.mov" }, 415], [TINY_JPEG, { "X-Filename": "x.gif" }, 415]];
  if (MAC) cases.push([Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(5000)]), { "X-Filename": "broken.jpg" }, 422]);
  for (const [body, h, want] of cases) {
    const r = await up(PA, "S10", body, h);
    eq(r.status, want, `${JSON.stringify(h)} ${body.subarray(0, 8).toString("hex")}: ${r.text}`);
  }
  eq(fs.readdirSync(PHOTOS).filter((n) => n.startsWith("S10") || n.startsWith(".upload-")), []);
});
await check("too big: refused from Content-Length alone, and mid-stream without it; no temp file left", async () => {
  // Content-Length says 26 MB: refused before any of it is read
  const r1 = await new Promise((resolve, reject) => {
    const q = http.request({ host: "127.0.0.1", port: PA, method: "POST", path: "/api/upload/S11", headers: { ...CSRF, "Content-Length": String(LIMITS.image + 1024 * 1024) } }, (res) => { res.resume(); resolve(res.statusCode); q.destroy(); });
    q.on("error", () => {}); q.flushHeaders();
  });
  eq(r1, 413);
  // 100-continue: curl asks first, and gets the answer without sending the body
  const r2 = await new Promise((resolve) => {
    const q = http.request({ host: "127.0.0.1", port: PA, method: "POST", path: "/api/upload/S11", headers: { ...CSRF, Expect: "100-continue", "Content-Length": String(LIMITS.image + 5) } });
    q.on("continue", () => resolve("continued")); q.on("response", (res) => { res.resume(); resolve(res.statusCode); }); q.on("error", () => {});
    q.flushHeaders();
  });
  eq(r2, 413);
  // chunked, no length: refused once it passes 25 MB
  const r3 = await new Promise((resolve) => {
    const q = http.request({ host: "127.0.0.1", port: PA, method: "POST", path: "/api/upload/S11", headers: { ...CSRF, "Transfer-Encoding": "chunked" } }, (res) => { const p = []; res.on("data", (d) => p.push(d)); res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(p).toString() })); });
    q.on("error", () => {});
    const chunk = Buffer.alloc(1024 * 1024, 7); chunk[0] = 0xff; chunk[1] = 0xd8; chunk[2] = 0xff;
    let sent = 0;
    const pump = () => { while (sent < 30) { sent++; if (!q.write(sent === 1 ? chunk : Buffer.alloc(1024 * 1024, 1))) { q.once("drain", pump); return; } } q.end(); };
    pump();
  });
  eq(r3.status, 413, r3.body);
  await new Promise((r) => setTimeout(r, 300));
  eq(fs.readdirSync(PHOTOS).filter((n) => n.startsWith("S11") || n.startsWith(".upload-")), []);
});
await check("CSRF: POST and DELETE need the page's header; other origins and cross-site requests are refused", async () => {
  const cases = [[{}, 403], [{ "X-Receipts-Intake": "0" }, 403], [{ ...CSRF, Origin: "http://evil.example" }, 403], [{ ...CSRF, Origin: "null" }, 403],
    [{ ...CSRF, "Sec-Fetch-Site": "cross-site" }, 403], [{ ...CSRF, "Sec-Fetch-Site": "same-site" }, 403], [{ ...CSRF, Origin: `http://127.0.0.1:${PA}`, "Sec-Fetch-Site": "same-origin" }, 201]];
  for (const [h, want] of cases) {
    const r = await request(PA, "POST", "/api/upload/S12", { headers: { "Content-Type": "image/jpeg", ...h }, body: TINY_JPEG });
    eq(r.status, want, JSON.stringify(h));
  }
  eq((await request(PA, "DELETE", "/api/slot/S12")).status, 403);
  eq((await request(PA, "POST", "/api/prepare")).status, 403);
  eq((await request(PA, "POST", "/api/apply")).status, 403);
  assert(fs.existsSync(path.join(PHOTOS, "S12.jpg")), "the refused DELETE removed nothing");
});
await check("DNS rebinding: only 127.0.0.1 / localhost Host headers are answered", async () => {
  eq((await request(PA, "GET", "/api/slots", { host: "evil.example" })).status, 421);
  eq((await request(PA, "GET", "/", { host: `evil.example:${PA}` })).status, 421);
  eq((await request(PA, "GET", "/api/slots", { host: `localhost:${PA}` })).status, 200);
});
await check("wrong methods: 405 with Allow", async () => {
  const r = await request(PA, "GET", "/api/upload/S05");
  eq([r.status, r.headers.allow], [405, "POST"]);
  eq((await request(PA, "PUT", "/api/upload/S05", { headers: CSRF, body: TINY_JPEG })).status, 405);
  eq((await request(PA, "POST", "/api/slot/S05", { headers: CSRF })).status, 405);
  eq((await request(PA, "POST", "/", { headers: CSRF })).status, 405);
});
await check("same Mac, other origin: the stage or a phone (127.0.0.1:<another port>, localhost) can't upload, delete, prepare or apply", async () => {
  const before = listAll(PHOTOS);
  const others = [`http://127.0.0.1:${PA + 1}`, `http://localhost:${PA}`, `http://[::1]:${PA}`];
  for (const o of others) for (const h of [{ ...CSRF, Origin: o }, { ...CSRF, Origin: o, "Sec-Fetch-Site": "same-site" }, { ...CSRF, "Sec-Fetch-Site": "same-site", Referer: o + "/" }]) {
    eq((await request(PA, "POST", "/api/upload/S13", { headers: { "Content-Type": "image/jpeg", ...h }, body: TINY_JPEG })).status, 403, "upload " + JSON.stringify(h));
    eq((await request(PA, "DELETE", "/api/slot/S12", { headers: h })).status, 403, "delete " + JSON.stringify(h));
    eq((await request(PA, "POST", "/api/prepare", { headers: h })).status, 403, "prepare " + JSON.stringify(h));
    eq((await request(PA, "POST", "/api/apply", { headers: h })).status, 403, "apply " + JSON.stringify(h));
  }
  eq(listAll(PHOTOS), before, "nothing written or removed");
});
await check("no CORS at all: a preflight gets 405 and no Access-Control-Allow-* header; no answer carries one", async () => {
  const pre = await request(PA, "OPTIONS", "/api/upload/S05", { headers: { Origin: "http://evil.example", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-receipts-intake" } });
  eq(pre.status, 405);
  for (const r of [pre, await request(PA, "GET", "/api/slots", { headers: { Origin: "http://evil.example" } }), await request(PA, "GET", "/", { headers: { Origin: "http://evil.example" } }), await request(PA, "POST", "/api/apply", { headers: { ...CSRF, Origin: "http://evil.example" } })]) {
    eq(Object.keys(r.headers).filter((k) => k.startsWith("access-control-")), [], "CORS headers");
  }
});
await check("the page can't be framed or sniffed: X-Frame-Options DENY, frame-ancestors 'none', nosniff, no referrer, same-origin resources", async () => {
  const r = await request(PA, "GET", "/");
  eq([r.headers["x-frame-options"], r.headers["x-content-type-options"], r.headers["referrer-policy"], r.headers["cross-origin-resource-policy"]], ["DENY", "nosniff", "no-referrer", "same-origin"]);
  assert(/frame-ancestors 'none'/.test(r.headers["content-security-policy"]), "frame-ancestors");
  assert(!/unsafe-inline|unsafe-eval/.test(r.headers["content-security-policy"]), "no unsafe-inline/eval in the page's CSP");
  eq((await request(PA, "GET", "/api/slots")).headers["x-frame-options"], "DENY");
});
await check("Host header: another port or no port is refused (421); case and [::1] are fine", async () => {
  eq((await request(PA, "GET", "/api/slots", { host: `127.0.0.1:${PA + 1}` })).status, 421);
  eq((await request(PA, "GET", "/api/slots", { host: "127.0.0.1" })).status, 421);
  eq((await request(PA, "POST", "/api/apply", { headers: CSRF, host: `evil.example:${PA}` })).status, 421);
  eq((await request(PA, "GET", "/api/slots", { host: `LOCALHOST:${PA}` })).status, 200);
  eq((await request(PA, "GET", "/api/slots", { host: `[::1]:${PA}` })).status, 200);
});
await check("encoded traversal in a slot id: thumbs, uploads and deletes answer 404 and touch nothing", async () => {
  const before = listAll(PHOTOS);
  for (const p of ["/api/thumb/..%2F..%2Fpackage.json", "/api/thumb/%2e%2e", "/api/thumb/..%5Cfamily.json", "/api/thumb/S05%00"]) {
    const r = await request(PA, "GET", p);
    assert(r.status === 404 || r.status === 400, p + ": " + r.status);
    assert(!/devDependencies|"members"/.test(r.text), p + " leaked a file");
  }
  for (const p of ["/api/upload/..%2F..%2Fx", "/api/upload/%2e%2e", "/api/upload/S05%2F..%2F..%2Fx"]) eq((await request(PA, "POST", p, { headers: { ...CSRF, "Content-Type": "image/jpeg" }, body: TINY_JPEG })).status, 404, p);
  for (const p of ["/api/slot/..%2FS05", "/api/slot/%2e%2e"]) eq((await request(PA, "DELETE", p, { headers: CSRF })).status, 404, p);
  eq(listAll(PHOTOS), before, "nothing written or removed");
  assert(!fs.existsSync(path.join(TMP, "x")) && !fs.existsSync(path.join(TMP, "gullick", "x")), "nothing outside the photos folder");
});
await check("remove: the file moves to .replaced/<slot>/ and the slot is empty again", async () => {
  const r = await request(PA, "DELETE", "/api/slot/S12", { headers: CSRF });
  eq(r.status, 200, r.text);
  eq([r.json.ok, r.json.slot.have, r.json.removed], [true, false, ["S12.jpg"]]);
  assert(!fs.existsSync(path.join(PHOTOS, "S12.jpg")) && fs.existsSync(path.join(PHOTOS, ".replaced", "S12", "S12.jpg")));
  const again = await request(PA, "DELETE", "/api/slot/S12", { headers: CSRF });
  eq([again.status, again.json.removed], [200, []]);
  const t = await request(PA, "GET", "/api/thumb/S12");
  eq([t.status, t.headers["x-thumb"]], [200, "placeholder"]);
});
await check("placeholders: avatars get an initial, shots get their emoji art (or a camera)", async () => {
  const a = await request(PA, "GET", "/api/thumb/avatar-mom");
  eq([a.status, a.headers["content-type"], a.headers["x-thumb"]], [200, "image/svg+xml", "placeholder"]);
  assert(a.text.includes(">M<"), "Mom's initial");
  assert(!/<script/i.test(a.text));
  const s = await request(PA, "GET", "/api/thumb/S20");
  eq(s.status, 200);
  assert(["image/jpeg", "image/svg+xml"].includes(s.headers["content-type"]));
});
await check("counts follow the files", async () => {
  const j = (await request(PA, "GET", "/api/slots")).json;
  const have = j.slots.filter((s) => s.have).map((s) => s.id).sort();
  const want = ["S05", "S06", "S07", "S08", "S09"].concat(HEIC ? ["LIVE", "avatar-ollie"] : []).sort();
  eq(have, want);
  eq(j.counts.all.have, want.length);
});
await check("prepare without photos.py here: fails cleanly as one streamed answer", async () => {
  const r = await ndjson(PA, "/api/prepare");
  eq(r.status, 200);
  assert(r.done && r.done.ok === false, JSON.stringify(r.done));
});

/* ---------- the server with a photos.py that has --slots (incl. bad entries), prepare and apply */
const B = await open({ port: 0, photosScript: FAKE_PY, runScript: FAKE_RUN, healthUrl: "http://127.0.0.1:9/__health" });
const PB = B.address().port;
await check("photos.py --slots: used as is; slots with bad ids, targets or types are dropped", async () => {
  const j = (await request(PB, "GET", "/api/slots")).json;
  eq(j.source, "photos.py");
  eq(j.slots.map((s) => s.id), ["S05", "walk-1", "V01", "LIVE"]);
  eq(j.places, { S05: "gym", "walk-1": "outdoors" }, "places, minus bad keys");
  eq(j.minimum, ["S05", "LIVE"]);
  eq(j.placeNames.gym, "Workout gear");
  eq(j.slots.find((s) => s.id === "S05").have, true, "sees the S05.png uploaded earlier");
  eq((await up(PB, "evil1", TINY_JPEG)).status, 404);
});
await check("pool photo goes into photos/pool/ (folder made on demand)", async () => {
  const r = await up(PB, "walk-1", TINY_JPEG);
  eq(r.status, 201, r.text);
  assert(fs.readFileSync(path.join(PHOTOS, "pool", "walk-1.jpg")).equals(TINY_JPEG));
});
await check("a file photos.py reports under another name (pool/walk_1.jpg) counts for the slot and is moved aside on replace", async () => {
  fs.rmSync(path.join(PHOTOS, "pool", "walk-1.jpg"));
  fs.writeFileSync(path.join(PHOTOS, "pool", "walk_1.jpg"), TINY_JPEG);
  const D = await open({ port: 0, photosScript: FAKE_PY, runScript: FAKE_RUN, healthUrl: "http://127.0.0.1:9/__health" }); // a fresh slot list
  const pd = D.address().port;
  const s = (await request(pd, "GET", "/api/slots")).json.slots.find((x) => x.id === "walk-1");
  eq([s.have, s.name], [true, "walk_1.jpg"]);
  const r = await up(pd, "walk-1", BIG_JPEG);
  eq(r.status, 201, r.text);
  eq(fs.readdirSync(path.join(PHOTOS, "pool")).sort(), ["walk-1.jpg"]);
  eq(r.json.replaced, ["walk_1.jpg"]);
});
await check("videos: a real .mov (or stand-in) to video/V01, a photo there is refused, mp4 replaces mov", async () => {
  let r = await up(PB, "V01", TINY_JPEG);
  eq(r.status, 415);
  r = await up(PB, "V01", MOV || FAKE_MOV, { "X-Filename": "IMG_0003.MOV" });
  eq(r.status, 201, r.text);
  assert(fs.existsSync(path.join(PHOTOS, "video", "V01.mov")));
  if (MOV) {
    const t = await request(PB, "GET", "/api/thumb/V01");
    eq([t.status, t.headers["content-type"], t.headers["x-thumb"]], [200, "image/jpeg", "file"], "video thumbnail");
  }
  r = await up(PB, "V01", FAKE_MP4, { "X-Filename": "clip.mp4" });
  eq(r.status, 201, r.text);
  eq(fs.readdirSync(path.join(PHOTOS, "video")), ["V01.mp4"]);
  // 200 MB limit, refused up front
  const big = await new Promise((resolve) => {
    const q = http.request({ host: "127.0.0.1", port: PB, method: "POST", path: "/api/upload/V01", headers: { ...CSRF, "Content-Length": String(LIMITS.video + 1024 * 1024) } }, (res) => { res.resume(); resolve(res.statusCode); q.destroy(); });
    q.on("error", () => {}); q.flushHeaders();
  });
  eq(big, 413);
});
await check("prepare: streams photos.py's lines, then a summary; a second one at the same time is refused", async () => {
  const first = ndjson(PB, "/api/prepare");
  await new Promise((r) => setTimeout(r, 300));
  const second = await request(PB, "POST", "/api/prepare", { headers: CSRF });
  eq(second.status, 409);
  const r = await first;
  eq(r.status, 200);
  eq(r.headers["content-type"], "application/x-ndjson; charset=utf-8");
  assert(r.lines.some((l) => l.t === "line" && /Working/.test(l.text)), "streamed lines");
  eq(r.done.ok, true);
  eq(r.done.prepare.summary.shots, "1 of 28 shots have real photos.");
  // photos.py was pointed at the test folders, and at a build folder next to them: never the real manifest
  const env = JSON.parse(fs.readFileSync(PY_ENV, "utf8"));
  eq([env.DEMO_PHOTOS_DIR, env.DEMO_LIVE_DIR, env.DEMO_PHOTOS_BUILD], [PHOTOS, LIVE, path.join(TMP, "gullick", ".build")]);
  eq(B.intake.manifestFile, path.join(TMP, "gullick", ".build", "photos.json"));
});
await check("apply with no demo running: prepares, then says the photos are used next time", async () => {
  fs.rmSync(RUN_ARGS, { force: true });
  const r = await ndjson(PB, "/api/apply");
  eq([r.done.ok, r.done.applied, r.done.demoRunning], [true, false, false]);
  assert(/next time you run npm run demo/.test(r.done.message), r.done.message);
  assert(!fs.existsSync(RUN_ARGS), "run.mjs must not be called");
});
// a stand-in for a running demo's /__health
const health = http.createServer((q, s) => { s.writeHead(200, { "Content-Type": "application/json" }); s.end(JSON.stringify({ app: "receipts-demo", ok: true, clockOffset: 0 })); });
await new Promise((r) => health.listen(0, "127.0.0.1", r));
let appliedSeen = null;
const C = await open({ port: 0, photosScript: FAKE_PY, manifestFile: path.join(TMP, "manifest-dir", "photos.json"), runScript: FAKE_RUN, healthUrl: `http://127.0.0.1:${health.address().port}/__health`, onApplied: (o) => { appliedSeen = o; } });
const PC = C.address().port;
await check("apply with a demo running: reseeds it with run.mjs --reset --no-open --ports <set>, calls onApplied", async () => {
  fs.rmSync(RUN_ARGS, { force: true });
  const st = (await request(PC, "GET", "/api/status")).json;
  eq(st.demoRunning, true);
  const r = await ndjson(PC, "/api/apply");
  eq([r.done.ok, r.done.applied, r.done.demoRunning], [true, true, true], JSON.stringify(r.done));
  const called = JSON.parse(fs.readFileSync(RUN_ARGS, "utf8"));
  eq(called.args, ["--reset", "--no-open", "--ports", String(SET)]);
  eq(called.set, String(SET));
  eq(called.build, path.join(TMP, "manifest-dir"), "the reseed reads the manifest this page prepared");
  assert(r.lines.some((l) => l.step === "reset" && /READY/.test(l.text)), "streams run.mjs's output");
  assert(appliedSeen && appliedSeen.applied === true, "onApplied was called");
});
health.close();

/* ---------- --lan: a token on every request (bound to 127.0.0.1 here, so nothing is reachable from the network) */
const TOKEN = "test-token-" + crypto.randomBytes(8).toString("hex");
const L = await open({ port: 0, lan: true, token: TOKEN, host: "127.0.0.1", photosScript: path.join(TMP, "no-such-photos.py"), manifestFile: path.join(TMP, "manifest.json"), healthUrl: "http://127.0.0.1:9/__health" });
const PL = L.address().port;
await check("--lan: no token or a wrong one gets 401 everywhere, even with any Host", async () => {
  for (const p of ["/", "/api/slots", "/api/thumb/S05", "/api/qr.svg", "/?t=wrong", "/?t=" + TOKEN.slice(0, -1), "/?t=" + TOKEN + "x"]) {
    const r = await request(PL, "GET", p, { host: "192.168.1.50:" + PL });
    eq(r.status, 401, p);
  }
  eq((await request(PL, "POST", "/api/upload/S13", { headers: { ...CSRF, "Content-Type": "image/jpeg" }, body: TINY_JPEG })).status, 401);
  eq((await request(PL, "POST", "/api/upload/S13", { headers: { ...CSRF, Cookie: "receipts_intake=nope" }, body: TINY_JPEG })).status, 401);
  assert(!fs.existsSync(path.join(PHOTOS, "S13.jpg")));
});
await check("--lan: ?t= once sets an HttpOnly SameSite=Strict cookie; the cookie or header works after that", async () => {
  const r = await request(PL, "GET", "/?t=" + encodeURIComponent(TOKEN), { host: "192.168.1.50:" + PL });
  eq(r.status, 200);
  const c = String(r.headers["set-cookie"]);
  assert(/HttpOnly/.test(c) && /SameSite=Strict/.test(c) && /Path=\//.test(c), c);
  const cookie = c.split(";")[0];
  eq((await request(PL, "GET", "/api/slots", { headers: { Cookie: cookie } })).status, 200);
  eq((await request(PL, "GET", "/api/slots", { headers: { "X-Intake-Token": TOKEN } })).status, 200);
  const u = await request(PL, "POST", "/api/upload/S13", { headers: { ...CSRF, Cookie: cookie, "Content-Type": "image/jpeg" }, body: TINY_JPEG });
  eq(u.status, 201, u.text);
  eq((await request(PL, "POST", "/api/upload/S13", { headers: { Cookie: cookie }, body: TINY_JPEG })).status, 403, "token alone is not enough: CSRF header too");
  const q = await request(PL, "GET", "/api/qr.svg", { headers: { Cookie: cookie } });
  // bound to 127.0.0.1 here, so there's no LAN address to encode
  assert(q.status === 404 || (q.status === 200 && q.text.startsWith("<svg")));
});

for (const s of servers) { s.close(); s.closeAllConnections?.(); }

/* ---------- the command line */
await check("CLI: --help, bad options, and a --lan start that prints the link (bound to 127.0.0.1) and stops on SIGTERM", async () => {
  const intake = path.join(ROOT, "scripts", "demo", "intake.mjs");
  const h = spawnSync(process.execPath, [intake, "--help"], { encoding: "utf8" });
  eq(h.status, 0); assert(/--lan/.test(h.stdout));
  eq(spawnSync(process.execPath, [intake, "--port", "80"], { encoding: "utf8" }).status, 2);
  eq(spawnSync(process.execPath, [intake, "--bogus"], { encoding: "utf8" }).status, 2);
  const port = MAIN_PORT || 0;
  if (!port) return; // set 0: don't start a CLI copy on the real 5070
  const child = spawn(process.execPath, [intake, "--lan", "--host", "127.0.0.1", "--no-qr", "--ports", String(SET), "--photos-dir", PHOTOS, "--live-dir", LIVE], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, DEMO_PHOTOS_SCRIPT: path.join(TMP, "no-such-photos.py") } });
  let out = "";
  child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  for (let i = 0; i < 50 && !/Ctrl-C/.test(out); i++) await new Promise((r) => setTimeout(r, 100));
  try {
    const m = /http:\/\/127\.0\.0\.1:(\d+)\/\?t=([A-Za-z0-9_-]{20,})/.exec(out);
    assert(m, "prints the local link with its token:\n" + out);
    eq(Number(m[1]), port);
    eq((await request(port, "GET", "/api/slots")).status, 401);
    eq((await request(port, "GET", "/api/slots?t=" + m[2])).status, 200);
  } finally {
    child.kill("SIGTERM");
    await new Promise((r) => child.once("exit", r));
  }
});

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed${skipped ? `, ${skipped} skipped` : ""}`);
process.exit(failed ? 1 : 0);
