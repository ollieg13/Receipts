#!/usr/bin/env node
// The live demo in one command (see demo/README.md).
//
//   npm run demo                        photos, build, emulators, seed, local server, a Chrome window signed in as Ollie
//   npm run demo -- --also mollie       plus a second window signed in as another family member
//   npm run demo -- --sdk cdn           load Firebase from www.gstatic.com like production (needs internet; default: local copy)
//   npm run demo -- --no-open           don't open Chrome
//   npm run demo -- --port 5056         serve the app on another port (default 5055; 5000 belongs to AirPlay on a Mac)
//   npm run demo:reset                  wipe and reseed the demo that is ALREADY running, open a fresh window, exit
//
// Nothing here touches podium-or-penalty.html, build.mjs or site/. The app is built into demo/.site and only that copy is
// adjusted: the Firebase emulator banner is hidden and (by default) the Firebase SDK is served from this machine.
// Every process this script starts is stopped when it stops (Ctrl-C, a crash, the terminal closing). It never kills
// anything it didn't start.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, statSync,
  openSync, closeSync, statfsSync, unlinkSync,
} from "node:fs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PATHS = {
  site: path.join(ROOT, "demo", ".site"),
  logs: path.join(ROOT, "demo", ".logs"),
  family: path.join(ROOT, "demo", "gullick", "family.json"),
  live: path.join(ROOT, "demo", "gullick", "live"),
  start: path.join(ROOT, "scripts", "demo", "start.html"),
  seed: path.join(ROOT, "scripts", "demo", "seed.mjs"),
  photos: path.join(ROOT, "scripts", "demo", "photos.py"),
  firebase: path.join(ROOT, "node_modules", "firebase"),
  firebaseCli: path.join(ROOT, "node_modules", "firebase-tools", "lib", "bin", "firebase.js"),
  summary: path.join(ROOT, "demo", ".logs", "seed-summary.json"),
  emuLog: path.join(ROOT, "demo", ".logs", "emulators.log"),
};
export const HOST = "127.0.0.1";
export const PROJECT = "demo-receipts";
export const EMU_PORTS = { firestore: 8088, auth: 9099 };
const OTHER_EMU_PORTS = [4400, 4500, 9150]; // emulator hub, logging, Firestore websocket
export const CDN_BASE = "https://www.gstatic.com/firebasejs/10.14.1/";
export const LOCAL_BASE = "/firebasejs/";
export const SDK_FILES = ["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js"];
export const START_PLACEHOLDER = "__DEMO_CONFIG_JSON__";
const BANNER_CSS = "\n/* demo build only: hide the Firebase emulator banner, it covers the tab bar */\n.firebase-emulator-warning{display:none}\n";
const ACTSEEN_HOURS = 4; // the bell counts only activity newer than this many hours before the sign-in helper ran
// Same as build.mjs's --emulator config; used only if demo/.site/firebase-config.js can't be read.
const FALLBACK_FIREBASE = { apiKey: "demo-key", authDomain: "demo-receipts.firebaseapp.com", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 } };

/* ------------------------------------------------------------------ output */
const TTY = !!process.stdout.isTTY;
const paint = (code) => (s) => (TTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint("1"), dim = paint("2"), red = paint("31"), green = paint("32"), yellow = paint("33"), cyan = paint("36");
process.stdout.on("error", () => {}); // a closed terminal must not turn into a crash halfway through stopping
process.stderr.on("error", () => {});
const say = (...a) => { try { console.log(...a); } catch {} };
const ok = (m) => say(green("  ✓ ") + m);
const warn = (m) => say(yellow("  ! ") + m);
const info = (m) => say("    " + m);
let stepNo = 0;
const step = (title) => say("\n" + bold(`[${++stepNo}] ${title}`));
class DemoError extends Error {}
const fail = (msg) => { throw new DemoError(msg); };
const rel = (p) => path.relative(ROOT, p) || ".";
const home = (p) => (p.startsWith(os.homedir() + path.sep) ? "~" + p.slice(os.homedir().length) : p);

/* ------------------------------------------------------------------ arguments */
const HELP = `Usage: node scripts/demo/run.mjs [options]   (npm run demo -- [options])

  --sdk local|cdn     where the app loads Firebase from (default local: node_modules, no internet needed)
  --also <member>     open a second Chrome window signed in as this family member (e.g. mollie)
  --no-open           don't open Chrome
  --port <n>          port for the app (default 5055)
  --reset             wipe and reseed the demo that is already running, open a fresh window, then exit
  --now <ISO time>    seed as if it were this time (default: now)
  --rehearse [time]   practise tomorrow's demo tonight: seed for that time (default: next Monday 09:30) and run the
                      app's clock from it, so every screen looks exactly as it will then (must be under 20 h ahead)
  -h, --help          this text`;

export function parseArgs(argv) {
  const o = { sdk: "local", also: null, open: true, port: 5055, reset: false, now: null, rehearse: false, dryServe: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v = null;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    const value = () => {
      if (v !== null) return v;
      const n = argv[++i];
      if (n === undefined || n.startsWith("--")) fail(`${a} needs a value`);
      return n;
    };
    if (a === "--sdk") o.sdk = value();
    else if (a === "--also") o.also = value().toLowerCase();
    else if (a === "--no-open") o.open = false;
    else if (a === "--open") o.open = true;
    else if (a === "--port") o.port = Number(value());
    else if (a === "--reset") o.reset = true;
    else if (a === "--now") o.now = value();
    else if (a === "--rehearse") {
      o.rehearse = true;
      const n = v !== null ? v : argv[i + 1];
      if (n !== undefined && !n.startsWith("--")) { if (v === null) i++; o.now = n; }
    }
    else if (a === "--dry-serve") o.dryServe = true; // build + serve only, for checking the build and the server without emulators
    else if (a === "-h" || a === "--help") o.help = true;
    else fail(`Unknown option ${a}\n\n${HELP}`);
  }
  if (o.sdk !== "local" && o.sdk !== "cdn") fail(`--sdk must be local or cdn, not ${JSON.stringify(o.sdk)}`);
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535) fail("--port must be a whole number from 1024 to 65535");
  if (o.rehearse) {
    if (o.now === null) o.now = nextMondayMorning().toISOString();
    const ahead = Date.parse(o.now) - Date.now();
    if (!(ahead > 0 && ahead < 20 * 3600000)) fail(`--rehearse needs a time from now to 20 hours ahead (the database only accepts posts up to a day ahead), not ${JSON.stringify(o.now)}`);
  }
  if (o.now !== null && !Number.isFinite(Date.parse(o.now))) fail(`--now must be a date and time, e.g. 2026-12-14T09:30, not ${JSON.stringify(o.now)}`);
  return o;
}

/* Monday 09:30 local, of next week (or of this week if it is Monday before 09:30). */
export function nextMondayMorning(from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 9, 30, 0, 0);
  while (d.getDay() !== 1 || d <= from) d.setDate(d.getDate() + 1);
  return d;
}

/* ------------------------------------------------------------------ the family file */
export function readFamily(file = PATHS.family) {
  let fam;
  try { fam = JSON.parse(readFileSync(file, "utf8")); } catch (e) { fail(`Can't read ${rel(file)}: ${e.message}`); }
  if (!fam || !fam.party || !fam.login || !Array.isArray(fam.members) || !fam.members.length) fail(`${rel(file)} has no party, login or members`);
  return fam;
}
const memberByKey = (fam, key) => fam.members.find((m) => m.key === key);
const emailOf = (fam, m) => `${m.key}@${fam.login.emailDomain}`;

/* ------------------------------------------------------------------ child processes, and stopping them */
const procs = { emu: null, emuTree: new Set(), caffeinate: null, step: null };
let server = null;
let phase = "starting";
let stopping = false, firstSignalAt = 0;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const running = (child) => !!child && child.exitCode === null && child.signalCode === null;
function killGroup(pid, sig) {
  try { process.kill(-pid, sig); } catch { try { process.kill(pid, sig); } catch {} }
}
/* Every process started (directly or not) by the given one. firebase-tools starts the Firestore emulator (java) detached,
   in a process group of its own, so killing the CLI's group alone can leave java running. */
function descendants(pid) {
  let out = "";
  try { out = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }); } catch { return []; }
  const kids = new Map();
  for (const line of out.split("\n")) {
    const [p, pp] = line.trim().split(/\s+/).map(Number);
    if (p && pp) { if (!kids.has(pp)) kids.set(pp, []); kids.get(pp).push(p); }
  }
  const found = [], queue = [pid];
  while (queue.length) for (const k of kids.get(queue.shift()) || []) { found.push(k); queue.push(k); }
  return found;
}
function rememberEmuTree() {
  if (procs.emu && running(procs.emu)) for (const p of descendants(procs.emu.pid)) if (p !== process.pid) procs.emuTree.add(p);
}
const waitExit = (child, ms) => new Promise((res) => {
  if (!running(child)) return res(true);
  const t = setTimeout(() => res(false), ms);
  child.once("exit", () => { clearTimeout(t); res(true); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function stopEmulators() {
  const child = procs.emu;
  if (!child) return;
  rememberEmuTree();
  if (running(child)) {
    say("  Stopping the emulators…");
    killGroup(child.pid, "SIGINT"); // the CLI's own clean shutdown, which also stops java
    if (!(await waitExit(child, 15000))) { killGroup(child.pid, "SIGKILL"); await waitExit(child, 3000); }
  }
  let left = [...procs.emuTree].filter(alive);
  if (left.length) {
    left.forEach((p) => { try { process.kill(p, "SIGTERM"); } catch {} });
    for (let i = 0; i < 20 && left.some(alive); i++) await sleep(250);
    left.filter(alive).forEach((p) => { try { process.kill(p, "SIGKILL"); } catch {} });
  }
  procs.emuTree.clear();
  procs.emu = null;
}
/* Last resort, synchronous (used on process exit and on a second Ctrl-C). */
function killEverythingNow() {
  if (procs.step && running(procs.step)) try { procs.step.kill("SIGKILL"); } catch {}
  if (procs.emu && running(procs.emu)) { rememberEmuTree(); killGroup(procs.emu.pid, "SIGKILL"); }
  for (const p of procs.emuTree) if (alive(p)) try { process.kill(p, "SIGKILL"); } catch {}
  procs.emuTree.clear();
  if (procs.caffeinate && running(procs.caffeinate)) try { procs.caffeinate.kill("SIGKILL"); } catch {}
}
async function shutdown(code, why) {
  if (stopping) return;
  stopping = true;
  if (why) say(why);
  if (server) {
    const s = server; server = null;
    await new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });
  }
  if (procs.step && running(procs.step)) try { procs.step.kill("SIGTERM"); } catch {}
  await stopEmulators();
  if (procs.caffeinate && running(procs.caffeinate)) try { procs.caffeinate.kill(); } catch {}
  if (phase === "running" || why) say(code ? red("Stopped.") : green("Stopped. Everything this script started is shut down."));
  exitAfterFlush(code);
}
/* process.exit can cut off the last lines when the output is a pipe (asynchronous on macOS), so wait for it to drain. */
function exitAfterFlush(code) {
  process.exitCode = code;
  const t = setTimeout(() => process.exit(code), 500);
  try { process.stdout.write("", () => { clearTimeout(t); process.exit(code); }); } catch { process.exit(code); }
}
function onSignal(sig) {
  const now = Date.now();
  if (stopping) {
    // npm forwards Ctrl-C to us as well, so the same keypress can arrive twice; only a later one means "hurry up"
    if (now - firstSignalAt > 1500) { say(red("Forcing everything to stop…")); killEverythingNow(); process.exit(130); }
    return;
  }
  firstSignalAt = now;
  shutdown(0, `\n${sig === "SIGINT" ? "Ctrl-C" : sig}: stopping everything…`);
}
function installStopHandlers() {
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => onSignal(sig));
  process.on("exit", killEverythingNow);
  process.on("uncaughtException", (e) => { say(red("\nUnexpected error: " + (e && e.stack || e))); shutdown(1); });
  process.on("unhandledRejection", (e) => { say(red("\nUnexpected error: " + (e && e.stack || e))); shutdown(1); });
}

/* Runs a command, output captured (and saved to a log file), so a failure can show what went wrong. */
function runCaptured(cmd, args, { cwd = ROOT, env = process.env, logFile = null, timeoutMs = 0 } = {}) {
  return new Promise((resolve) => {
    let out = "", child;
    try { child = spawn(cmd, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (error) { return resolve({ code: null, error, out }); }
    procs.step = child;
    const add = (b) => { out += b; if (out.length > 400000) out = out.slice(-200000); };
    child.stdout.on("data", add); child.stderr.on("data", add);
    const timer = timeoutMs ? setTimeout(() => { out += `\n(stopped after ${Math.round(timeoutMs / 1000)} s)\n`; child.kill("SIGTERM"); }, timeoutMs) : null;
    child.on("error", (error) => { clearTimeout(timer); procs.step = null; resolve({ code: null, error, out }); });
    child.on("close", (code, signal) => {
      clearTimeout(timer); procs.step = null;
      if (logFile) try { writeFileSync(logFile, out); } catch {}
      resolve({ code: code === null ? 1 : code, signal, out });
    });
  });
}
function runInherit(cmd, args, { cwd = ROOT, env = process.env } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(cmd, args, { cwd, env, stdio: "inherit" }); } catch (error) { return resolve({ code: null, error }); }
    procs.step = child;
    child.on("error", (error) => { procs.step = null; resolve({ code: null, error }); });
    child.on("close", (code) => { procs.step = null; resolve({ code: code === null ? 1 : code }); });
  });
}
const tail = (text, n) => String(text || "").replace(/\s+$/, "").split("\n").slice(-n);

/* ------------------------------------------------------------------ 1. preflight */
function listeners() {
  // one lsof call: every TCP listener this user can see, as { port -> [lines] }
  const map = new Map();
  let out = "";
  try { out = execFileSync("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (e) { out = (e && e.stdout) || ""; }
  for (const line of out.split("\n").slice(1)) {
    const m = /:(\d+)\s+\(LISTEN\)\s*$/.exec(line);
    if (!m) continue;
    const cols = line.trim().split(/\s+/);
    const port = Number(m[1]);
    if (!map.has(port)) map.set(port, []);
    map.get(port).push(`${cols[0]} (pid ${cols[1]})`);
  }
  return map;
}
const canBind = (port) => new Promise((res) => {
  const s = net.createServer();
  s.once("error", () => res(false));
  s.listen(port, HOST, () => s.close(() => res(true)));
});
export const canConnect = (port, host = HOST, ms = 1000) => new Promise((res) => {
  const sock = net.connect({ host, port });
  const done = (v) => { sock.destroy(); res(v); };
  sock.setTimeout(ms, () => done(false));
  sock.once("connect", () => done(true));
  sock.once("error", () => done(false));
});
async function checkPorts(ports, servePort) {
  const who = listeners(), busy = [];
  for (const port of ports) {
    const holders = who.get(port);
    if (holders && holders.length) busy.push(`port ${port}: ${[...new Set(holders)].join(", ")}`);
    else if (!(await canBind(port))) busy.push(`port ${port}: in use (lsof can't say by whom; try: sudo lsof -nP -iTCP:${port} -sTCP:LISTEN)`);
  }
  if (busy.length) {
    fail("These ports are already in use:\n" + busy.map((b) => "    " + b).join("\n") +
      "\n  Another demo, emulator or test run is probably still going. Stop it (Ctrl-C in its terminal) and try again." +
      "\n  This script never stops processes it didn't start." +
      (busy.length === 1 && servePort && busy[0].startsWith(`port ${servePort}:`) ? `\n  Or serve the app on another port: npm run demo -- --port ${servePort + 1}` : ""));
  }
  ok(`Ports free: ${ports.join(", ")}`);
}
async function internetReachable() {
  try { const r = await fetch(CDN_BASE + "firebase-app-compat.js", { method: "HEAD", signal: AbortSignal.timeout(3000) }); return r.ok; }
  catch { return false; }
}
async function preflight(o, { emulators = true, ports = [] } = {}) {
  const major = Number(process.versions.node.split(".")[0]);
  if (major < 20) fail(`Node ${process.versions.node} is too old: the Firebase emulators need Node 20 or newer.`);
  ok(`Node ${process.versions.node}`);
  if (process.platform !== "darwin") warn("Not a Mac: opening Chrome, caffeinate and the Desktop copy will be skipped.");
  if (emulators) {
    const j = spawnSync("java", ["-version"], { encoding: "utf8" });
    if (j.error || j.status !== 0) fail("Java isn't installed (or isn't on PATH). The Firestore emulator needs Java 21 or newer.");
    const jv = /version "(\d+)/.exec((j.stderr || "") + (j.stdout || ""));
    if (jv && Number(jv[1]) < 21) warn(`Java ${jv[1]} found; the Firestore emulator wants 21 or newer.`);
    else ok(`Java ${jv ? jv[1] : "(version unknown)"}`);
    if (!existsSync(PATHS.firebaseCli)) warn("firebase-tools isn't in node_modules (run npm install); falling back to npx firebase.");
  }
  if (o.sdk === "local") {
    const missing = SDK_FILES.filter((f) => !existsSync(path.join(PATHS.firebase, f)));
    if (missing.length) fail(`The local Firebase SDK is missing (${missing.join(", ")}). Run npm install, or use --sdk cdn.`);
  }
  try {
    const st = statfsSync(ROOT), free = Number(st.bavail) * Number(st.bsize);
    const mb = Math.round(free / 1048576);
    if (mb < 500) warn(`Only ${mb} MB of disk space free. The emulators, logs and Chrome profile need some; free up space if anything fails.`);
    else ok(`${mb >= 10240 ? Math.round(mb / 1024) + " GB" : mb + " MB"} of disk space free`);
  } catch {}
  await checkPorts(ports, o.port);
  const online = await internetReachable();
  if (online) ok("Internet reachable");
  else if (o.sdk === "cdn") warn(bold("No internet: with --sdk cdn the app can't load Firebase and will say \"Couldn't reach the server\". Use the default (--sdk local)."));
  else warn("No internet. Fine: Firebase is served locally. Fonts fall back to system fonts.");
}

/* ------------------------------------------------------------------ 2. photos */
async function makePhotos() {
  if (!existsSync(PATHS.photos)) { warn(`${rel(PATHS.photos)} is missing: skipping photos (the seed uses built-in placeholder pictures).`); return; }
  say("    Preparing photos (python3 scripts/demo/photos.py)…");
  const r = await runCaptured("python3", [PATHS.photos], { cwd: ROOT, logFile: path.join(PATHS.logs, "photos.log"), timeoutMs: 10 * 60 * 1000 });
  if (r.error) { warn(`Couldn't run python3 (${r.error.code || r.error.message}): skipping photos; the seed uses an older photo set or built-in placeholders.`); return; }
  if (r.code !== 0) {
    warn(`photos.py failed (exit ${r.code}); the seed uses an older photo set or built-in placeholders. Last lines (full log: demo/.logs/photos.log):`);
    tail(r.out, 8).forEach((l) => info(dim(l)));
    return;
  }
  tail(r.out, 4).forEach((l) => info(dim(l)));
  ok("Photos ready (demo/gullick/.build/photos.json)");
}

/* ------------------------------------------------------------------ 3. build */
export function postProcessSite(siteDir, { sdk = "local", firebaseDir = PATHS.firebase } = {}) {
  appendFileSync(path.join(siteDir, "app.css"), BANNER_CSS);
  if (sdk !== "local") return { sdk };
  const dir = path.join(siteDir, "firebasejs");
  mkdirSync(dir, { recursive: true });
  for (const f of SDK_FILES) copyFileSync(path.join(firebaseDir, f), path.join(dir, f));
  const appJs = path.join(siteDir, "app.js");
  const js = readFileSync(appJs, "utf8");
  const n = js.split(CDN_BASE).length - 1;
  if (n !== 1) fail(`Expected the Firebase CDN address ${CDN_BASE} exactly once in ${rel(appJs)}, found it ${n} times.\n  The app's SDK loader changed: run with --sdk cdn, or update scripts/demo/run.mjs.`);
  writeFileSync(appJs, js.split(CDN_BASE).join(LOCAL_BASE));
  return { sdk };
}
/* --rehearse: run only the app's own code on a shifted clock (the Firebase SDK keeps the real one, so sign-in tokens
   stay valid). app.js is one classic script, so wrapping it in a function that takes Date shadows Date for it alone. */
let clockOffset = 0; // ms the app's clock runs ahead of the real one (--rehearse); the sign-in helper and --reset use it too
export function shiftAppClock(siteDir, offsetMs) {
  const appJs = path.join(siteDir, "app.js");
  const js = readFileSync(appJs, "utf8");
  if (!js.startsWith('"use strict";')) fail(`${rel(appJs)} no longer starts with "use strict"; --rehearse can't wrap it safely.`);
  const clock = `(function () { const R = Date, OFF = ${Math.round(offsetMs)}; class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + OFF); } static now() { return R.now() + OFF; } } return D; })()`;
  clockOffset = Math.round(offsetMs);
  writeFileSync(appJs, `/* rehearsal clock (npm run demo -- --rehearse) */\n(function (Date) {\n${js}\n}).call(window, ${clock});\n`);
}
async function buildSite(o) {
  // demo/.site is generated: start clean so files from an earlier run (or the other --sdk) don't linger
  if (path.basename(PATHS.site) === ".site") rmSync(PATHS.site, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.RCPT_CACHE; // an offline cache would show ghost posts after a reset
  delete env.RCPT_FTUE;
  const r = await runCaptured(process.execPath, ["build.mjs", "--emulator", "--out", rel(PATHS.site)], { cwd: ROOT, env, logFile: path.join(PATHS.logs, "build.log") });
  if (r.error || r.code !== 0) fail("build.mjs failed:\n" + tail(r.out || (r.error && r.error.message), 20).map((l) => "    " + l).join("\n"));
  tail(r.out, 1).forEach((l) => info(dim(l.trim())));
  postProcessSite(PATHS.site, { sdk: o.sdk });
  ok("Emulator banner hidden (demo/.site/app.css only)");
  if (o.sdk === "local") ok(`Firebase SDK ${sdkVersion()} served from this Mac (${LOCAL_BASE}), no gstatic needed`);
  else ok("Firebase SDK 10.14.1 loads from www.gstatic.com (--sdk cdn)");
}
function sdkVersion() { try { return JSON.parse(readFileSync(path.join(PATHS.firebase, "package.json"), "utf8")).version; } catch { return "(local)"; } }

/* ------------------------------------------------------------------ 4. emulators */
async function startEmulators() {
  const args = ["emulators:start", "--only", "auth,firestore", "--project", PROJECT];
  const [cmd, cmdArgs] = existsSync(PATHS.firebaseCli) ? [process.execPath, [PATHS.firebaseCli, ...args]] : ["npx", ["firebase", ...args]];
  const fd = openSync(PATHS.emuLog, "w");
  // Run from demo/.logs: firebase-tools still finds firebase.json (and firestore.rules) in the repo root, but writes its
  // own firestore-debug.log / firebase-debug.log here, next to emulators.log, instead of in the repo root.
  // Detached = its own process group: a Ctrl-C reaches only this script, which then stops the emulators cleanly, once.
  const child = spawn(cmd, cmdArgs, { cwd: PATHS.logs, detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, NO_UPDATE_NOTIFIER: "1" } });
  closeSync(fd);
  procs.emu = child;
  child.on("error", () => {});
  child.on("exit", (code, sig) => {
    if (stopping || phase !== "running") return;
    say(red(`\nThe emulators stopped unexpectedly (${sig || "exit " + code}). Last lines of demo/.logs/emulators.log:`));
    tail(safeRead(PATHS.emuLog), 15).forEach((l) => info(dim(l)));
    shutdown(1);
  });
  say(`    Starting auth (${EMU_PORTS.auth}) and firestore (${EMU_PORTS.firestore}); log: demo/.logs/emulators.log`);
  const t0 = Date.now(), LIMIT = 60000;
  let lastPrint = 0;
  for (;;) {
    if (!running(child)) {
      fail(`The emulators exited while starting (${child.signalCode || "exit " + child.exitCode}). Last lines of demo/.logs/emulators.log:\n` +
        tail(safeRead(PATHS.emuLog), 15).map((l) => "    " + l).join("\n"));
    }
    const [fsUp, authUp] = await Promise.all([canConnect(EMU_PORTS.firestore), canConnect(EMU_PORTS.auth)]);
    const secs = Math.round((Date.now() - t0) / 1000);
    if (fsUp && authUp) { if (TTY) process.stdout.write("\r\x1b[K"); break; }
    if (Date.now() - t0 > LIMIT) {
      if (TTY) process.stdout.write("\n");
      fail(`The emulators didn't open their ports within ${LIMIT / 1000} s. Last lines of demo/.logs/emulators.log:\n` + tail(safeRead(PATHS.emuLog), 15).map((l) => "    " + l).join("\n"));
    }
    const line = `    waiting ${secs}s   auth ${authUp ? "up" : "…"}   firestore ${fsUp ? "up" : "…"}`;
    if (TTY) process.stdout.write("\r\x1b[K" + line);
    else if (secs - lastPrint >= 5) { lastPrint = secs; say(line); }
    await sleep(500);
  }
  // the hub says this once everything (rules included) is loaded
  for (let i = 0; i < 40 && !/All emulators ready/i.test(safeRead(PATHS.emuLog)); i++) await sleep(250);
  rememberEmuTree();
  ok(`Emulators up after ${Math.round((Date.now() - t0) / 1000)} s (auth ${EMU_PORTS.auth}, firestore ${EMU_PORTS.firestore})`);
}
function safeRead(f) { try { return readFileSync(f, "utf8"); } catch { return ""; } }

/* ------------------------------------------------------------------ 5. seed */
async function seed(o) {
  if (!existsSync(PATHS.seed)) fail(`${rel(PATHS.seed)} is missing, so there is nothing to seed with.`);
  try { unlinkSync(PATHS.summary); } catch {}
  const now = o.now ? new Date(o.now).toISOString() : new Date().toISOString();
  say(`    node scripts/demo/seed.mjs --now ${now}`);
  const r = await runInherit(process.execPath, [PATHS.seed, "--now", now], { cwd: ROOT });
  if (r.error) fail(`Couldn't run the seeder: ${r.error.message}`);
  if (r.code !== 0) fail(`Seeding failed (exit ${r.code}); see the messages above. Nothing was opened.`);
  ok("Seeded the Gullick Family");
  return readSummary();
}
function readSummary() { try { return JSON.parse(readFileSync(PATHS.summary, "utf8")); } catch { return null; } }
function liveNotesOf(summary) {
  if (!summary || typeof summary !== "object") return null;
  if (summary.liveNotes != null) return summary.liveNotes;
  for (const v of Object.values(summary)) if (v && typeof v === "object" && !Array.isArray(v) && v.liveNotes != null) return v.liveNotes;
  return null;
}
function noteLines(notes) {
  if (notes == null) return [];
  if (typeof notes === "string") return notes.split("\n").filter((l) => l.trim());
  if (Array.isArray(notes)) return notes.flatMap((n) => (typeof n === "string" ? [n] : [JSON.stringify(n)]));
  if (typeof notes === "object") return Object.entries(notes).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  return [String(notes)];
}

/* ------------------------------------------------------------------ 6. the local web server */
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".txt": "text/plain; charset=utf-8",
};
export const mimeOf = (file) => MIME[path.extname(file).toLowerCase()] || "application/octet-stream";

/* The app's own Firebase config, exactly as build.mjs wrote it into demo/.site/firebase-config.js. */
export function siteFirebaseConfig(siteDir = PATHS.site) {
  const m = /window\.RCPT_FIREBASE\s*=\s*(\{[\s\S]*\})\s*;?\s*$/.exec(safeRead(path.join(siteDir, "firebase-config.js")));
  if (m) try { return JSON.parse(m[1]); } catch {}
  return { ...FALLBACK_FIREBASE, emulator: { ...FALLBACK_FIREBASE.emulator } };
}
/* What the sign-in helper page needs, as one JSON blob dropped into scripts/demo/start.html. */
export function startPageData(fam, firebaseConfig) {
  return {
    code: fam.party.code,
    defaultMember: fam.party.owner,
    password: fam.login.password,
    members: fam.members.map((m) => ({ key: m.key, uid: m.uid, email: emailOf(fam, m), name: m.name })),
    firebase: firebaseConfig,
    actseenHours: ACTSEEN_HOURS,
    clockOffset,
  };
}
export function fillStartPage(template, data) {
  // safe inside <script type="application/json">: a "<" can never close the element early
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const parts = template.split(START_PLACEHOLDER);
  if (parts.length !== 2) fail(`${rel(PATHS.start)} must contain ${START_PLACEHOLDER} exactly once`);
  return parts.join(json); // split/join, not replace(): a "$" in the data must stay a "$"
}

export function createDemoServer({ siteDir = PATHS.site, familyFile = PATHS.family, startFile = PATHS.start, firebaseDir = PATHS.firebase } = {}) {
  siteDir = path.resolve(siteDir);
  const send = (req, res, status, type, body) => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body) });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const sendFile = (req, res, file, status = 200) => send(req, res, status, mimeOf(file), readFileSync(file));
  const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
  const notFound = (req, res) => {
    const nf = path.join(siteDir, "404.html");
    if (isFile(nf)) sendFile(req, res, nf, 404); else send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
  };
  return createServer((req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n"); }
      const url = new URL(req.url || "/", "http://localhost");
      let p;
      try { p = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n"); }
      if (p.includes("\0")) return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n");
      if (p === "/__health") return send(req, res, 200, MIME[".json"], JSON.stringify({ app: "receipts-demo", ok: true, clockOffset }) + "\n");
      if (p === "/__start" || p === "/__start/") {
        const page = fillStartPage(readFileSync(startFile, "utf8"), startPageData(readFamily(familyFile), siteFirebaseConfig(siteDir)));
        return send(req, res, 200, MIME[".html"], page);
      }
      // the Firebase compat SDK: the copy in the build if there is one (--sdk local), else straight from node_modules
      const sdk = /^\/firebasejs\/(firebase-[a-z-]+-compat\.js(?:\.map)?)$/.exec(p);
      if (sdk) {
        const inSite = path.join(siteDir, "firebasejs", sdk[1]), inModules = path.join(firebaseDir, sdk[1]);
        if (isFile(inSite)) return sendFile(req, res, inSite);
        if (isFile(inModules)) return sendFile(req, res, inModules);
        return notFound(req, res);
      }
      const file = path.resolve(siteDir, "." + (p === "/" ? "/index.html" : p));
      if (file !== siteDir && !file.startsWith(siteDir + path.sep)) return notFound(req, res);
      if (isFile(file)) return sendFile(req, res, file);
      // an address that isn't a file (no extension): the app itself, like Firebase Hosting would serve it
      if (!path.extname(p)) return sendFile(req, res, path.join(siteDir, "index.html"));
      return notFound(req, res);
    } catch (e) {
      if (!res.headersSent) send(req, res, 500, "text/plain; charset=utf-8", "Demo server error: " + (e && e.message) + "\n");
      else res.destroy();
    }
  });
}
async function serve(o) {
  const s = createDemoServer();
  await new Promise((resolve, reject) => {
    s.once("error", (e) => reject(e.code === "EADDRINUSE" ? new DemoError(`Port ${o.port} is already in use. Try: npm run demo -- --port ${o.port + 1}`) : e));
    s.listen(o.port, HOST, resolve);
  });
  s.on("error", (e) => say(red("Server error: " + e.message)));
  server = s;
  ok(`Serving demo/.site at http://${HOST}:${o.port}/ (no caching)`);
}

/* ------------------------------------------------------------------ 8. Chrome, 9. keep awake, 10. the live photo */
const startUrl = (port, key) => `http://${HOST}:${port}/__start?as=${encodeURIComponent(key)}`;
function chromeInstalled() {
  return ["/Applications/Google Chrome.app", path.join(os.homedir(), "Applications", "Google Chrome.app")].some((p) => existsSync(p));
}
function openChrome(key, port, position) {
  if (process.platform !== "darwin") return false;
  if (!chromeInstalled()) { warn("Google Chrome isn't installed; open the address below in any browser."); return false; }
  // a profile of its own: the demo's sign-in and local state never mix with your everyday browser
  const profile = path.join(os.homedir(), ".receipts-demo", "chrome-" + key);
  mkdirSync(profile, { recursive: true });
  const r = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    `--app=${startUrl(port, key)}`, "--window-size=430,932", `--window-position=${position}`], { stdio: "ignore" });
  if (r.status !== 0) { warn(`Couldn't open Chrome for ${key}. Open ${startUrl(port, key)} yourself.`); return false; }
  ok(`Chrome window for ${key} (profile ${home(profile)})`);
  return true;
}
function openWindows(o, fam) {
  const opened = [];
  if (openChrome(fam.party.owner, o.port, "80,40")) opened.push(fam.party.owner);
  if (o.also && openChrome(o.also, o.port, "540,40")) opened.push(o.also);
  return opened;
}
function keepAwake() {
  if (process.platform !== "darwin") return;
  try {
    // -w: caffeinate also ends by itself if this script dies without cleaning up
    procs.caffeinate = spawn("caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" });
    procs.caffeinate.on("error", () => warn("caffeinate isn't available; keep the Mac awake yourself."));
    ok("Mac kept awake while the demo runs (caffeinate)");
  } catch { warn("caffeinate isn't available; keep the Mac awake yourself."); }
}
function copyLivePhoto() {
  let names = [];
  try { names = readdirSync(PATHS.live); } catch { return null; }
  let pick = null;
  for (const ext of ["jpg", "jpeg", "png", "heic", "heif"]) { pick = names.find((n) => n.toLowerCase() === "workout." + ext); if (pick) break; }
  if (!pick) { info(dim("No live photo yet (demo/gullick/live/workout.jpg); pick any photo when you post.")); return null; }
  const src = path.join(PATHS.live, pick), ext = path.extname(pick).slice(1).toLowerCase();
  const desktop = path.join(os.homedir(), "Desktop");
  try { mkdirSync(desktop, { recursive: true }); } catch {}
  // Chrome can't open HEIC photos, so those are turned into a JPEG (sips comes with macOS)
  if ((ext === "heic" || ext === "heif") && process.platform === "darwin") {
    const dest = path.join(desktop, "receipts-workout.jpg");
    const r = spawnSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "85", "-Z", "2400", src, "--out", dest], { stdio: "ignore" });
    if (r.status === 0 && existsSync(dest)) { ok(`Live photo converted to JPEG: ${home(dest)}`); return dest; }
    warn("Couldn't convert the HEIC photo to JPEG; copying it as it is (Chrome may not open it).");
  }
  const dest = path.join(desktop, "receipts-workout." + ext);
  try { copyFileSync(src, dest); } catch (e) { warn(`Couldn't copy the live photo to the Desktop: ${e.message}`); return null; }
  ok(`Live photo copied: ${home(dest)}`);
  return dest;
}

/* ------------------------------------------------------------------ 11. READY */
function printReady(o, fam, { summary, opened = [], livePhoto = null, reset = false, serverUp = true }) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const url = `http://${HOST}:${o.port}/`;
  const line = "─".repeat(64);
  say("\n" + green(line));
  say(green(bold(`  READY  ${reset ? "(reset) " : ""}Receipts demo: ${fam.party.name} (${fam.party.code})`)));
  say(`  App        ${cyan(url)}${serverUp ? "" : yellow("  (not running: start it with npm run demo)")}`);
  say(`  Sign in    ${cyan(startUrl(o.port, owner.key))}`);
  say(dim("             signs in and resets this browser's demo state; ?as=<member> for anyone else"));
  say(`  Account    ${bold(emailOf(fam, owner))}   password ${bold(fam.login.password)}`);
  if (opened.length) say(`  Windows    ${opened.join(", ")} (Chrome app window${opened.length > 1 ? "s" : ""}, own profile under ~/.receipts-demo)`);
  if (livePhoto) say(`  Live photo ${home(livePhoto)}`);
  const notes = noteLines(liveNotesOf(summary));
  if (notes.length) { say("  Live notes"); notes.forEach((n) => say("    - " + n)); }
  else if (!summary) say(yellow("  (no seed summary found in demo/.logs/seed-summary.json)"));
  say(dim(`  Logs       demo/.logs/  (emulators.log, seed-summary.json)`));
  if (reset) say(dim("  Close the old demo window (Cmd-W); the fresh one is signed in with clean state."));
  else say(bold("  Ctrl-C stops everything") + " (server, emulators, caffeinate).");
  say(green(line));
}

/* ------------------------------------------------------------------ the three modes */
async function fullRun(o, fam) {
  installStopHandlers();
  say(bold(`Receipts live demo: ${fam.party.name}`) + dim(`  (sdk ${o.sdk}, port ${o.port})`));
  step("Preflight");
  await preflight(o, { emulators: true, ports: [EMU_PORTS.firestore, EMU_PORTS.auth, ...OTHER_EMU_PORTS, o.port] });
  step("Photos");
  await makePhotos();
  step("Build (demo/.site)");
  await buildSite(o);
  step("Emulators");
  await startEmulators();
  phase = "running"; // from here on, the emulators stopping by themselves is an error that stops everything
  step("Seed");
  const realAtSeed = Date.now();
  const summary = await seed(o);
  if (o.rehearse) {
    shiftAppClock(PATHS.site, Date.parse(o.now) - realAtSeed);
    ok(`Rehearsal: the app's clock starts at ${new Date(o.now).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (${(clockOffset / 3600000).toFixed(1)} h ahead)`);
  }
  step("Server");
  await serve(o);
  step("Finishing touches");
  const opened = o.open ? openWindows(o, fam) : [];
  if (!o.open) info(dim("--no-open: no Chrome window opened"));
  keepAwake();
  const livePhoto = copyLivePhoto();
  printReady(o, fam, { summary, opened, livePhoto });
}

async function resetMode(o, fam) {
  say(bold(`Resetting the running demo: ${fam.party.name}`));
  const [fsUp, authUp] = await Promise.all([canConnect(EMU_PORTS.firestore), canConnect(EMU_PORTS.auth)]);
  if (!fsUp || !authUp) fail(`No running demo emulators found (firestore ${HOST}:${EMU_PORTS.firestore} ${fsUp ? "up" : "down"}, auth ${HOST}:${EMU_PORTS.auth} ${authUp ? "up" : "down"}).\n  Start the demo with: npm run demo`);
  // The Firestore clear endpoint now and then answers 499/500 while it is busy, so try a few times. If it never works the
  // reseed still replaces the party (seed.mjs removes documents it didn't write) and keeps existing accounts as they are.
  const wipe = async (what, url) => {
    let why = "";
    for (let i = 0; i < 4; i++) {
      if (i) await sleep(700 * i);
      try {
        const r = await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(15000) });
        if (r.ok) { ok(`Cleared ${what}`); return; }
        why = `HTTP ${r.status} ${(await r.text().catch(() => "")).slice(0, 200)}`;
      } catch (e) { why = e.message; }
    }
    warn(`Couldn't clear the ${what} emulator (${why}); reseeding over it (the seed replaces the party's documents).`);
  };
  let serverUp = false, offset = 0;
  try {
    const r = await fetch(`http://${HOST}:${o.port}/__health`, { signal: AbortSignal.timeout(2000) });
    const h = r.ok ? await r.json() : {};
    serverUp = h.app === "receipts-demo";
    offset = Number(h.clockOffset) || 0;
  } catch {}
  // a rehearsal (--rehearse) runs the app ahead of the real clock: reseed for the app's "now", not the real one
  if (offset && !o.now) { o.now = new Date(Date.now() + offset).toISOString(); info(`Rehearsal running: reseeding for the app's clock, ${new Date(o.now).toLocaleString("en-US")}`); }
  await wipe("Firestore", `http://${HOST}:${EMU_PORTS.firestore}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
  await wipe("Auth", `http://${HOST}:${EMU_PORTS.auth}/emulator/v1/projects/${PROJECT}/accounts`);
  const summary = await seed(o);
  // the open window's listeners lost access while the data was gone; a fresh window signs in again with clean state
  const opened = serverUp && o.open ? openWindows(o, fam) : [];
  printReady(o, fam, { summary, opened, reset: true, serverUp });
}

async function dryServe(o, fam) {
  installStopHandlers();
  say(bold("Dry run: build demo/.site and serve it (no emulators, no seed, no Chrome)"));
  step("Preflight");
  await preflight({ ...o }, { emulators: false, ports: [o.port] });
  step("Build (demo/.site)");
  await buildSite(o);
  step("Server");
  await serve(o);
  phase = "running";
  say(`\n  ${cyan(`http://${HOST}:${o.port}/`)}   ${cyan(startUrl(o.port, fam.party.owner))}\n  Ctrl-C stops the server.`);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { say(HELP); return; }
  mkdirSync(PATHS.logs, { recursive: true });
  const fam = readFamily();
  if (!memberByKey(fam, fam.party.owner)) fail(`The party owner ${JSON.stringify(fam.party.owner)} isn't one of the members in ${rel(PATHS.family)}`);
  if (o.also) {
    if (!memberByKey(fam, o.also)) fail(`--also ${o.also}: no such family member. Members: ${fam.members.map((m) => m.key).join(", ")}`);
    if (o.also === fam.party.owner) fail(`--also ${o.also}: that window opens anyway; pick someone else.`);
  }
  if (o.reset) return resetMode(o, fam);
  if (o.dryServe) return dryServe(o, fam);
  return fullRun(o, fam);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(async (e) => {
    if (stopping) return; // Ctrl-C while starting: the step that was waiting gives up, and that is expected
    say("\n" + red(bold("Demo stopped: ")) + (e instanceof DemoError ? e.message : (e && e.stack) || e));
    await shutdown(1);
  });
}
