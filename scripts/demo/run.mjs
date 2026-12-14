#!/usr/bin/env node
// The live demo in one command (see demo/README.md).
//
//   npm run demo                        photos, build, emulators, seed the Gullick Family, clear the Day-1 account, the app on
//                                       four ports (Ollie, Mom, Grandma, the Day-1 phone), the stage, the photo upload page,
//                                       the live family bot, and one Chrome window with the stage
//   npm run demo -- --rehearse          the same, with the app's clock on next Monday 09:30
//   npm run demo -- --classic           one phone-sized window signed in as Ollie instead of the stage (the stage still runs)
//   npm run demo -- --also mollie       plus a phone-sized window signed in as another family member
//   npm run demo -- --ports 3           a second copy on port set 3 (scripts/demo/ports.mjs), next to a running demo
//   npm run demo -- --no-open           don't open Chrome;  --no-live  no family bot (run npm run demo:live yourself)
//   npm run demo:reset                  (another terminal) reseed the demo that is ALREADY running, clear the Day-1 account,
//                                       then the stage restarts every phone and the family bot starts over
//
// Nothing here touches podium-or-penalty.html, build.mjs or site/. The app is built into demo/.site and only that copy is
// adjusted: the Firebase emulator banner is hidden and (by default) the Firebase SDK is served from this machine.
// Every process this script starts is stopped when it stops (Ctrl-C, a crash, the terminal closing). It never kills
// anything it didn't start.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, statSync,
  openSync, closeSync, statfsSync, unlinkSync, readlinkSync,
} from "node:fs";

import { portSet, setPaths, emulatorConfig, portSetIndex } from "./ports.mjs";
import { createStageServer } from "./stage.mjs"; // the stage: live phones side by side (see "7b. the stage" below)

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PATHS = {
  site: path.join(ROOT, "demo", ".site"),
  logs: path.join(ROOT, "demo", ".logs"),
  emuConfig: null, // a generated firebase.json, for port sets above 0
  family: path.join(ROOT, "demo", "gullick", "family.json"),
  live: path.join(ROOT, "demo", "gullick", "live"),
  start: path.join(ROOT, "scripts", "demo", "start.html"),
  seed: path.join(ROOT, "scripts", "demo", "seed.mjs"),
  photos: path.join(ROOT, "scripts", "demo", "photos.py"),
  firebase: path.join(ROOT, "node_modules", "firebase"),
  firebaseCli: path.join(ROOT, "node_modules", "firebase-tools", "lib", "bin", "firebase.js"),
  summary: path.join(ROOT, "demo", ".logs", "seed-summary.json"),
  emuLog: path.join(ROOT, "demo", ".logs", "emulators.log"),
  // the stage (scripts/demo/stage.mjs): its words, the Day-1 scene, and the keys bridge copied into the demo build
  stage: path.join(ROOT, "demo", "gullick", "stage.json"),
  day1: path.join(ROOT, "demo", "gullick", "day1.json"),
  bridge: path.join(ROOT, "scripts", "demo", "demo-bridge.js"),
};
/* The running demo's control file (in its logs folder, only this user can read it): the token that npm run demo:reset
   sends to POST /__reset-begin and /__reset-done, so no web page can reset the demo. */
const controlFile = () => path.join(PATHS.logs, "control.json");
export const HOST = "127.0.0.1";
export const PROJECT = "demo-receipts";
export const EMU_PORTS = { firestore: 8088, auth: 9099 };
const OTHER_EMU_PORTS = [4400, 4500, 9150]; // emulator hub, logging, Firestore websocket
export let PORTS = portSet(0);
/* --ports <k> / DEMO_PORT_SET=<k>: run a second copy on its own ports, build folder and logs (scripts/demo/ports.mjs). */
export function usePortSet(k) {
  PORTS = portSet(k);
  Object.assign(PATHS, setPaths(k), { emuConfig: k ? setPaths(k).emuConfig : null });
  EMU_PORTS.firestore = PORTS.firestore; EMU_PORTS.auth = PORTS.auth;
  OTHER_EMU_PORTS.splice(0, OTHER_EMU_PORTS.length, PORTS.hub, PORTS.logging, PORTS.websocket);
  process.env.DEMO_PORT_SET = String(k); // the seeder and the other helpers read the same set
  return PORTS;
}
export const CDN_BASE = "https://www.gstatic.com/firebasejs/10.14.1/";
export const LOCAL_BASE = "/firebasejs/";
export const SDK_FILES = ["firebase-app-compat.js", "firebase-auth-compat.js", "firebase-firestore-compat.js"];
export const START_PLACEHOLDER = "__DEMO_CONFIG_JSON__";
const BANNER_CSS = "\n/* demo build only: hide the Firebase emulator banner, it covers the tab bar */\n.firebase-emulator-warning{display:none}\n";
const ACTSEEN_HOURS = 4; // the bell counts only activity newer than this many hours before the sign-in helper ran
// On the stage the bells start clear (0 hours), so Ollie's bell visibly lights up when the family reacts to his live post.
// --classic keeps the 4 hours the seed's "Bell:" note and tests/demo.test.mjs describe.
const STAGE_ACTSEEN_HOURS = 0;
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

  --rehearse [time]   practise tomorrow's demo tonight: seed for that time (default: next Monday 09:30) and run the
                      app's clock from it, so every screen looks exactly as it will then (must be under 20 h ahead)
  --reset             (with a demo already running) wipe and reseed it, clear the Day-1 account; the stage restarts
                      every phone and the family bot starts over. Then exit. Same as npm run demo:reset. It refuses a
                      rehearsal whose clock has run on (more than 4 h past the rehearsed time, or another day)
  --keep-rehearsal    (with --reset) reseed such a rehearsal anyway, for the app's clock as it is now
  --classic           open one phone-sized window signed in as Ollie instead of the stage (the stage still runs)
  --also <member>     also open a phone-sized Chrome window signed in as this family member (e.g. mollie)
  --no-open           don't open Chrome
  --no-live           don't start the live family bot (run it yourself: npm run demo:live)
  --phone             also open the party on your own phone, on the same Wi-Fi: prints a QR code (home network only;
                      only a phone that opened that link gets in)
  --phone-ip <addr>   the Mac's address the phone should use (default: the Wi-Fi address)
  --ports <0-9>       port set (default 0): 1-9 run a second copy on other ports, e.g. next to a running demo
  --port <n>          port for Ollie's phone / the app (default 5055)
  --now <ISO time>    seed as if it were this time (default: now)
  --sdk local|cdn     where the app loads Firebase from (default local: node_modules, no internet needed)
  -h, --help          this text`;

export function parseArgs(argv) {
  const o = { sdk: "local", also: null, open: true, classic: false, live: true, port: null, ports: portSetIndex(), reset: false, now: null, rehearse: false, dryServe: false, help: false, keepRehearsal: false, portGiven: false, phone: false, phoneIp: null };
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
    else if (a === "--classic") o.classic = true; // the old single Ollie window instead of the stage
    else if (a === "--no-live") o.live = false;
    else if (a === "--phone") o.phone = true; // 7d: your own phone on the same Wi-Fi
    else if (a === "--phone-ip") { o.phone = true; o.phoneIp = value(); }
    else if (a === "--open") o.open = true;
    else if (a === "--port") { o.port = Number(value()); o.portGiven = true; }
    else if (a === "--keep-rehearsal") o.keepRehearsal = true;
    else if (a === "--ports") o.ports = portSetIndex(value());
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
  if (o.port === null) o.port = portSet(o.ports).app;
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
let server = null, photoServer = null;
let phase = "starting";
let showReady = false, strayErrors = 0; // READY printed (fullRun): from then on a stray error is logged, not fatal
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
  removeControlFile();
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
  await stopLive("stopping"); // the family bot first: it holds connections to the emulators
  removeControlFile();
  if (photoServer) {
    const s = photoServer; photoServer = null;
    await new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });
  }
  if (server) {
    const s = server; server = null;
    await new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });
  }
  await closeStageServers(); // the phone servers and the stage server (7b)
  if (procs.step && running(procs.step)) try { procs.step.kill("SIGTERM"); } catch {}
  await stopEmulators();
  if (procs.caffeinate && running(procs.caffeinate)) try { procs.caffeinate.kill(); } catch {}
  if (phase === "running" || why) say(code ? red("Stopped.") : green("Stopped. Everything this script started is shut down (stage, phones, photo page, family bot, emulators)."));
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
  // While starting, any stray error stops everything (nothing is on stage yet). Once READY has been printed, the show is on:
  // log it and keep going (one bad request or bot step must not take the emulators, phones and stage down mid-demo).
  const onStray = (e) => {
    say(red("\nUnexpected error: " + (e && e.stack || e)));
    if (showReady && !stopping) { strayErrors++; say(yellow(`  (the demo keeps running; ${strayErrors} such error${strayErrors > 1 ? "s" : ""} so far. Ctrl-C stops it.)`)); return; }
    shutdown(1);
  };
  process.on("uncaughtException", onStray);
  process.on("unhandledRejection", onStray);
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
  if (PORTS.set) {
    const cfgFile = path.join(siteDir, "firebase-config.js"), cfg = siteFirebaseConfig(siteDir);
    cfg.emulator = { ...(cfg.emulator || {}), auth: PORTS.auth, firestore: PORTS.firestore };
    writeFileSync(cfgFile, "window.RCPT_FIREBASE = " + JSON.stringify(cfg, null, 2) + ";\n");
  }
  // stage: the keys bridge (scripts/demo/demo-bridge.js). On the stage every phone is an iframe, and a click in one moves
  // the keyboard into it; the bridge forwards the presenter's clicker keys (PageDown/PageUp, Ctrl+Shift+arrows) to the
  // stage and does nothing when the app isn't framed. A file of its own, so the page's CSP (script-src 'self') allows it.
  if (existsSync(PATHS.bridge)) {
    copyFileSync(PATHS.bridge, path.join(siteDir, "demo-bridge.js"));
    const indexFile = path.join(siteDir, "index.html"), html = readFileSync(indexFile, "utf8");
    if (!html.includes("</body>")) fail(`${rel(indexFile)} has no </body>; can't add the stage's keys bridge.`);
    if (!html.includes('src="demo-bridge.js"')) writeFileSync(indexFile, html.replace("</body>", '<script src="demo-bridge.js"></script>\n</body>'));
  }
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
let seededFor = null, rehearsalFor = null; // the app time the family was (last) seeded for; --rehearse: the rehearsed time (ISO)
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
  if (/^\.site(-\d)?$/.test(path.basename(PATHS.site))) rmSync(PATHS.site, { recursive: true, force: true });
  const env = { ...process.env };
  delete env.RCPT_CACHE; // an offline cache would show ghost posts after a reset
  delete env.RCPT_FTUE;
  const r = await runCaptured(process.execPath, ["build.mjs", "--emulator", "--out", rel(PATHS.site)], { cwd: ROOT, env, logFile: path.join(PATHS.logs, "build.log") });
  if (r.error || r.code !== 0) fail("build.mjs failed:\n" + tail(r.out || (r.error && r.error.message), 20).map((l) => "    " + l).join("\n"));
  tail(r.out, 1).forEach((l) => info(dim(l.trim())));
  postProcessSite(PATHS.site, { sdk: o.sdk });
  ok(`Emulator banner hidden (${rel(PATHS.site)}/app.css only)`);
  if (o.sdk === "local") ok(`Firebase SDK ${sdkVersion()} served from this Mac (${LOCAL_BASE}), no gstatic needed`);
  else ok("Firebase SDK 10.14.1 loads from www.gstatic.com (--sdk cdn)");
}
function sdkVersion() { try { return JSON.parse(readFileSync(path.join(PATHS.firebase, "package.json"), "utf8")).version; } catch { return "(local)"; } }

/* ------------------------------------------------------------------ 4. emulators */
async function startEmulators() {
  const args = ["emulators:start", "--only", "auth,firestore", "--project", PROJECT];
  if (PATHS.emuConfig) { // a port set above 0: its own firebase.json (same rules, other ports)
    mkdirSync(path.dirname(PATHS.emuConfig), { recursive: true });
    writeFileSync(PATHS.emuConfig, JSON.stringify(emulatorConfig(PORTS.set), null, 2) + "\n");
    args.push("--config", PATHS.emuConfig);
  }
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
  say(`    Starting auth (${EMU_PORTS.auth}) and firestore (${EMU_PORTS.firestore}); log: ${rel(PATHS.emuLog)}`);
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

/* firestorePort (stage phones, 7b): this origin's app talks to the Firestore emulator through that port instead of the
   emulator's own, so every phone on the stage gets its own browser connection pool (see phoneFirestorePort). */
/* control (Ollie's port only): async (req, res, pathname, url) => true when it answered (the reset and live-bot routes, see
   controlRoutes). startOverrides: merged into the sign-in helper's data (the stage's phones start with a clear bell). */
/* The Host header names this machine (any port: a phone's Firestore pass-through forwards the port it was called on). */
export function localHost(host) {
  const h = String(host || "").toLowerCase().replace(/:\d+$/, "");
  return h === "127.0.0.1" || h === "localhost" || h === "[::1]";
}
/* hosts: more Host header values to answer (the --phone gateway's address:port). authPort: like firestorePort, for Auth.
   rewrite(text, pathname): the --phone gateway's change to every HTML and JavaScript answer except the Firebase SDK. */
export function createDemoServer({ siteDir = PATHS.site, familyFile = PATHS.family, startFile = PATHS.start, firebaseDir = PATHS.firebase, firestorePort = null, authPort = null, control = null, startOverrides = null, hosts = [], rewrite = null } = {}) {
  siteDir = path.resolve(siteDir);
  const extraHosts = new Set(hosts.map((h) => String(h).toLowerCase()));
  const send = (req, res, status, type, body) => {
    if (rewrite && /^text\/(html|javascript)/.test(type) && !String(req.url || "").startsWith("/firebasejs/")) body = rewrite(Buffer.isBuffer(body) ? body.toString("utf8") : String(body), String(req.url || "/").split("?")[0]);
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body) });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const handle = (req, res) => {
    // only this Mac's own names: a page on another host name that resolves here (DNS rebinding) can't read /__start
    if (!localHost(req.headers.host) && !extraHosts.has(String(req.headers.host || "").toLowerCase())) return send(req, res, 421, "text/plain; charset=utf-8", "This demo server only answers 127.0.0.1, localhost or [::1]\n");
    if (!control || !(req.url || "").startsWith("/__")) return serveFile(req, res);
    let url, p;
    try { url = new URL(req.url || "/", "http://localhost"); p = url.pathname; } catch { return serveFile(req, res); }
    Promise.resolve(control(req, res, p, url)).then((done) => { if (!done) serveFile(req, res); }, (e) => {
      if (!res.headersSent) send(req, res, 500, "text/plain; charset=utf-8", "Demo server error: " + (e && e.message) + "\n"); else res.destroy();
    });
  };
  const sendFile = (req, res, file, status = 200) => send(req, res, status, mimeOf(file), readFileSync(file));
  const isFile = (f) => { try { return statSync(f).isFile(); } catch { return false; } };
  const notFound = (req, res) => {
    const nf = path.join(siteDir, "404.html");
    if (isFile(nf)) sendFile(req, res, nf, 404); else send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
  };
  const serveFile = (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n"); }
      const url = new URL(req.url || "/", "http://localhost");
      let p;
      try { p = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n"); }
      if (p.includes("\0")) return send(req, res, 400, "text/plain; charset=utf-8", "Bad address\n");
      if (p === "/__health") return send(req, res, 200, MIME[".json"], JSON.stringify({ app: "receipts-demo", ok: true, clockOffset, ...(seededFor ? { seededFor } : {}), ...(rehearsalFor ? { rehearsalFor } : {}) }) + "\n");
      if ((firestorePort || authPort) && p === "/firebase-config.js") { // 7b/7d: this phone's own way to the emulators
        const cfg = siteFirebaseConfig(siteDir);
        cfg.emulator = { ...(cfg.emulator || {}), ...(firestorePort ? { firestore: firestorePort } : {}), ...(authPort ? { auth: authPort } : {}) };
        return send(req, res, 200, MIME[".js"], "window.RCPT_FIREBASE = " + JSON.stringify(cfg, null, 2) + ";\n");
      }
      if (p === "/__start" || p === "/__start/") {
        const data = { ...startPageData(readFamily(familyFile), siteFirebaseConfig(siteDir)), ...(startOverrides || {}) };
        return send(req, res, 200, MIME[".html"], fillStartPage(readFileSync(startFile, "utf8"), data));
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
  };
  return createServer(handle);
}
async function serve(o, { control = null, startOverrides = null } = {}) {
  const s = createDemoServer({ control, startOverrides });
  await new Promise((resolve, reject) => {
    s.once("error", (e) => reject(e.code === "EADDRINUSE" ? new DemoError(`Port ${o.port} is already in use. Try: npm run demo -- --port ${o.port + 1}`) : e));
    s.listen(o.port, HOST, resolve);
  });
  s.on("error", (e) => say(red("Server error: " + e.message)));
  server = s;
  ok(`Serving ${rel(PATHS.site)} at http://${HOST}:${o.port}/ (no caching)`);
}

/* ------------------------------------------------------------------ 7b. the stage (scripts/demo/stage.mjs, stage.html)
   The stage page shows live phones side by side; each is an <iframe> of the real app on its OWN origin, so each has its
   own sign-in and localStorage, all on the same emulators. The same demo/.site is served (createDemoServer) on o.port
   (Ollie) and on every PORTS.phones port (Mom, Grandma, the Day-1 phone), and the stage page on PORTS.stage.
   Framing needs nothing special: createDemoServer sends no X-Frame-Options, and the app's CSP is a <meta> tag (which
   can't restrict framing). The integrator plugs the live state in with setStageState(() => ({generation, day1Code,
   clockOffset})); until then the stub below reports the rehearsal clock only. */
const stageServers = []; // phone servers + the stage server; shutdown() closes them
let stageServer = null, stageListenAt = 0; // the stage server (it notes when a stage page last asked for the state)
let stageGetState = null;
export function setStageState(fn) { stageGetState = typeof fn === "function" ? fn : null; }
const stageStateStub = () => ({ generation: 0, day1Code: null, clockOffset });
export const stageUrl = () => `http://${HOST}:${PORTS.stage}/`;
/* Chrome allows 6 connections per host:port within one page, and the phones are all inside the stage page. Each app's
   Firestore client keeps up to 3 long-lived requests open (WebChannel Listen and Write streams), so four phones on the
   one emulator port starve each other: requests hang and a phone stays on "Connecting...". So every phone after Ollie's
   reaches the Firestore emulator through a port of its own: a plain TCP pass-through (bytes in, bytes out) on its phone
   port + 10 (set 0: 5066, 5067, 5068), named in that origin's firebase-config.js (createDemoServer firestorePort). */
export const phoneFirestorePort = (phonePort) => phonePort + 10;
export function createTcpProxy(targetPort, host = HOST, allow = null) {
  const open = new Set();
  const s = net.createServer((client) => {
    if (allow && !allow(client)) { client.destroy(); return; } // 7d: a device that never opened the phone link
    const up = net.connect({ host, port: targetPort });
    client.setNoDelay(true); up.setNoDelay(true);
    open.add(client); open.add(up);
    const done = () => { client.destroy(); up.destroy(); open.delete(client); open.delete(up); };
    for (const x of [client, up]) { x.on("error", done); x.on("close", done); }
    client.pipe(up); up.pipe(client);
  });
  s.closeAllConnections = () => { for (const x of open) x.destroy(); open.clear(); };
  return s;
}
/* The extra ports the stage needs, for the preflight. --port can't take one of them. */
export function stagePorts(o) {
  const list = [...PORTS.phones, ...PORTS.phones.map(phoneFirestorePort), PORTS.stage];
  if (list.includes(o.port)) fail(`--port ${o.port} is one of the stage's ports (phones ${PORTS.phones.join(", ")}, stage ${PORTS.stage}). Pick another, e.g. --port ${PORTS.app}.`);
  return list;
}
function listenOn(s, port, what) {
  return new Promise((resolve, reject) => {
    s.once("error", (e) => reject(e.code === "EADDRINUSE" ? new DemoError(`Port ${port} (${what}) is already in use.`) : e));
    s.listen(port, HOST, () => { s.on("error", (e) => say(red(`Server error (${what}): ${e.message}`))); resolve(); });
  });
}
async function serveStage(o, { startOverrides = null } = {}) {
  for (const [i, port] of PORTS.phones.entries()) {
    const fsPort = phoneFirestorePort(port);
    const proxy = createTcpProxy(EMU_PORTS.firestore);
    await listenOn(proxy, fsPort, `phone ${i + 1} Firestore`);
    stageServers.push(proxy);
    const s = createDemoServer({ firestorePort: fsPort, startOverrides });
    await listenOn(s, port, `phone ${i + 1}`);
    stageServers.push(s);
  }
  const s = createStageServer({
    ports: { ...PORTS, app: o.port }, familyFile: PATHS.family, stageFile: PATHS.stage, day1File: PATHS.day1,
    getState: () => (stageGetState || stageStateStub)(),
    onBeat: onStageBeat, onDay1Reset: day1ResetFromStage,
  });
  await listenOn(s, PORTS.stage, "stage");
  stageServers.push(s);
  stageServer = s; stageListenAt = Date.now();
  ok(`Phones on ${[o.port, ...PORTS.phones].join(", ")} (an origin each, Firestore via ${EMU_PORTS.firestore}, ${PORTS.phones.map(phoneFirestorePort).join(", ")}); stage at ${stageUrl()}`);
}
/* run.mjs --reset: a running stage restarts its phones by itself once the generation changes. */
async function stageRestartPhones() {
  try {
    const r = await fetch(`${stageUrl()}__stage/reload`, { method: "POST", signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch { return false; }
}
function closeStageServers() {
  return Promise.all(stageServers.splice(0).map((s) => new Promise((r) => {
    s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000);
  })));
}

/* ------------------------------------------------------------------ 7d. --phone: your own phone, on the same Wi-Fi
   Everything above answers this Mac only. --phone also opens three ports on the Mac's Wi-Fi address (set 0: 5080 the app,
   5081 Firestore, 5082 Auth; the last two are plain pass-throughs to the same emulators), and only to a device that opened
   the link printed with the QR code (?t=<token>). That device's address is let in; any other device on the network gets
   a "scan the code" page on the app port and is dropped on the other two. The phone also keeps the token as a cookie, and
   the token is kept in demo/.logs/phone.json, so after a restart the same QR code still works.
   The app is the same build. The gateway only tells it where the emulators are (on a phone, 127.0.0.1 is the phone
   itself): firebase-config.js names the gateway's ports, and in the app's CSP (index.html), app.js and the sign-in helper
   "127.0.0.1" becomes the Mac's address, on the way out. Nothing on disk changes. Over plain http on a Wi-Fi address the
   phone's browser has no clipboard or share sheet, so Invite shows the code instead; the rest works, the camera too. */
export const PHONE_COOKIE = "receipts_demo_phone";
const ipOf = (sock) => String((sock && sock.remoteAddress) || "").replace(/^::ffff:/, "");
const PHONE_APP_SWAPS = [['auth.useEmulator("http://127.0.0.1:"', (a) => `auth.useEmulator("http://${a}:"`], ['fs.useEmulator("127.0.0.1",', (a) => `fs.useEmulator("${a}",`]];
/* The text the gateway changes in app.js must be there exactly once, or the phone would quietly talk to itself. */
export function phoneRewriteProblems(appJs) {
  return PHONE_APP_SWAPS.map(([from]) => [from, appJs.split(from).length - 1]).filter(([, n]) => n !== 1).map(([from, n]) => `app.js has ${n} × ${from}`);
}
export function phoneRewriter(address) {
  return (text, p) => {
    if (p === "/app.js") { for (const [from, to] of PHONE_APP_SWAPS) text = text.split(from).join(to(address)); return text; }
    // HTML (index.html, the address-without-extension fallback, the sign-in helper): the CSP and the helper's Auth emulator
    return text.split("http://127.0.0.1:* ").join(`http://127.0.0.1:* http://${address}:* `).split('useEmulator("http://127.0.0.1:"').join(`useEmulator("http://${address}:"`);
  };
}
const escHtml = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
function phonePage(title, inner) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><title>${escHtml(title)}</title>
<style>body{font:17px/1.45 -apple-system,system-ui,sans-serif;background:#0b0e13;color:#f4f6f9;margin:0;padding:28px 20px 40px}main{max-width:480px;margin:auto}h1{font-size:24px;margin:0 0 6px}p{color:#aab3c0;margin:0 0 18px}
ul{list-style:none;padding:0;margin:0 0 22px}li{margin:0 0 8px}a{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 16px;border-radius:14px;background:#171c25;color:#f4f6f9;text-decoration:none;font-weight:600}a span{font-weight:400;color:#8b95a3;font-size:14px}a.me{background:#2f6df6}a.me span{color:#dbe6ff}h2{font-size:15px;text-transform:uppercase;letter-spacing:.06em;color:#8b95a3;margin:26px 0 10px}</style>
<main>${inner}</main></html>`;
}
/* The phone's first page: who to be. */
export function phoneChooser(fam) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const others = fam.members.filter((m) => m.key !== owner.key);
  const link = (m, cls = "") => `<li><a${cls ? ` class="${cls}"` : ""} href="/__start?as=${encodeURIComponent(m.key)}">${escHtml(m.name)}<span>${m.key === owner.key ? "you, the party owner" : "sign in as"}</span></a></li>`;
  const join = `/?join=${encodeURIComponent(fam.party.code)}&from=${encodeURIComponent(owner.name)}`;
  return phonePage(`${fam.party.name} on your phone`, `<h1>${escHtml(fam.party.name)}</h1><p>The demo party, live from the Mac. Pick who you are on this phone; you can come back here any time.</p>
<ul>${link(owner, "me")}</ul><h2>Or as someone in the family</h2><ul>${others.map((m) => link(m)).join("")}</ul>
<h2>Or as someone new</h2><ul><li><a href="/__start?fresh=1&amp;next=${encodeURIComponent(join)}">Join with the invite link<span>adds a person; npm run demo:reset undoes it</span></a></li></ul>`);
}
/* startPhoneGateway: the three listeners. address: what the phone dials (the Mac's Wi-Fi address); bind: where to listen
   (default the same; the tests use 127.0.0.1). ports {app, firestore, auth}; targets {firestore, auth}: the emulators. */
export async function startPhoneGateway({ address, bind = address, ports, targets, token, fam = null, siteDir = PATHS.site, familyFile = PATHS.family, startFile = PATHS.start, firebaseDir = PATHS.firebase, startOverrides = null, maxDevices = 6, onLetIn = () => {} }) {
  if (!token || token.length < 16) throw new Error("the phone gateway needs a token");
  const allowed = new Set();
  const allow = (sock) => allowed.has(ipOf(sock));
  const letIn = (ip) => {
    if (allowed.has(ip)) return true;
    if (allowed.size >= maxDevices) return false;
    allowed.add(ip); onLetIn(ip); return true;
  };
  const tokenOk = (t) => typeof t === "string" && t.length === token.length && timingSafeEqual(Buffer.from(t), Buffer.from(token));
  const cookieOf = (req) => {
    for (const part of String(req.headers.cookie || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === PHONE_COOKIE) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } }
    }
    return null;
  };
  const cfg = siteFirebaseConfig(siteDir);
  const firebase = { ...cfg, emulator: { ...(cfg.emulator || {}), firestore: ports.firestore, auth: ports.auth } };
  const hostHeader = `${address}:${ports.app}`.toLowerCase();
  const inner = createDemoServer({ siteDir, familyFile, startFile, firebaseDir, firestorePort: ports.firestore, authPort: ports.auth, startOverrides: { ...(startOverrides || {}), firebase }, hosts: [hostHeader], rewrite: phoneRewriter(address) });
  const handle = inner.listeners("request")[0];
  const reply = (res, status, body, headers = {}) => {
    res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Content-Length": Buffer.byteLength(body), ...headers });
    res.end(body);
  };
  const scan = (h) => phonePage("Receipts demo", `<h1>${h}</h1><p>Scan the QR code that <b>npm run demo -- --phone</b> printed in the terminal on the Mac, with this phone's camera. The phone has to be on the same Wi-Fi as the Mac.</p>`);
  const app = createServer((req, res) => {
    // only the literal address: a page on some other host name that resolves here (DNS rebinding) gets nothing
    if (String(req.headers.host || "").toLowerCase() !== hostHeader) return reply(res, 421, "Wrong address\n", { "Content-Type": "text/plain; charset=utf-8" });
    let url;
    try { url = new URL(req.url || "/", "http://phone"); } catch { return reply(res, 400, "Bad address\n", { "Content-Type": "text/plain; charset=utf-8" }); }
    const ip = ipOf(req.socket), t = url.searchParams.get("t");
    if (t !== null) {
      if (!tokenOk(t)) return reply(res, 401, scan("That link is out of date"));
      if (!letIn(ip)) return reply(res, 403, scan("Too many phones already"));
      return reply(res, 302, "", { Location: "/__phone", "Set-Cookie": `${PHONE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800` });
    }
    if (!allowed.has(ip) && !(tokenOk(cookieOf(req)) && letIn(ip))) return reply(res, 401, scan("Open the demo from the QR code"));
    if (url.pathname === "/__phone" || url.pathname === "/__phone/") {
      if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed\n", { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
      return reply(res, 200, phoneChooser(fam || readFamily(familyFile)));
    }
    if (url.pathname.startsWith("/__") && url.pathname !== "/__start" && url.pathname !== "/__start/" && url.pathname !== "/__health") return reply(res, 404, "Not found\n", { "Content-Type": "text/plain; charset=utf-8" });
    handle(req, res);
  });
  const firestore = createTcpProxy(targets.firestore, HOST, allow);
  const auth = createTcpProxy(targets.auth, HOST, allow);
  const servers = [];
  try {
    for (const [s, port, what] of [[app, ports.app, "the phone's app"], [firestore, ports.firestore, "the phone's Firestore"], [auth, ports.auth, "the phone's Auth"]]) {
      await new Promise((resolve, reject) => {
        s.once("error", (e) => reject(e.code === "EADDRINUSE" ? new DemoError(`Port ${port} (${what}) is already in use.`) : e.code === "EADDRNOTAVAIL" ? new DemoError(`This Mac has no address ${bind} (${what}); check the Wi-Fi, or name one with --phone-ip.`) : e));
        s.listen(port, bind, () => { s.on("error", (e) => say(red(`Server error (${what}): ${e.message}`))); resolve(); });
      });
      servers.push(s);
    }
  } catch (e) {
    for (const s of servers) { try { s.close(); } catch {} }
    throw e;
  }
  return {
    servers, allowed, address,
    url: `http://${address}:${ports.app}/?t=${token}`,
    close: () => Promise.all(servers.map((s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); }))),
  };
}
/* The token stays the same from run to run (demo/.logs/phone.json, readable by you only), so one QR code keeps working. */
function phoneToken() {
  const f = path.join(PATHS.logs, "phone.json");
  try { const j = JSON.parse(readFileSync(f, "utf8")); if (typeof j.token === "string" && /^[A-Za-z0-9_-]{20,}$/.test(j.token)) return j.token; } catch {}
  const token = randomBytes(18).toString("base64url");
  mkdirSync(PATHS.logs, { recursive: true });
  writeFileSync(f, JSON.stringify({ token }) + "\n", { mode: 0o600 });
  return token;
}
let phone = null; // { url, address, qr } once the gateway is up
async function phoneAddress(o) {
  if (o.phoneIp) return o.phoneIp;
  const { lanAddresses } = await import("./intake.mjs");
  const a = lanAddresses()[0];
  if (!a) fail("--phone: this Mac isn't on a network right now (no Wi-Fi address). Join the Wi-Fi your phone is on, or leave out --phone.");
  return a;
}
async function servePhone(o, fam, address, { startOverrides = null } = {}) {
  const problems = phoneRewriteProblems(safeRead(path.join(PATHS.site, "app.js")));
  if (problems.length) fail(`--phone: the app changed where it connects to the emulators (${problems.join("; ")}). Update PHONE_APP_SWAPS in scripts/demo/run.mjs.`);
  const { qrTerminal, qrSvg } = await import("./intake.mjs");
  const gw = await startPhoneGateway({
    address, ports: { app: PORTS.mobile, firestore: PORTS.mobileFirestore, auth: PORTS.mobileAuth },
    targets: { firestore: EMU_PORTS.firestore, auth: EMU_PORTS.auth }, token: phoneToken(), fam, startOverrides,
    onLetIn: (ip) => { if (phase === "running") say(dim(`phone: ${ip} opened the phone link and is let in`)); },
  });
  stageServers.push(...gw.servers); // closed with the stage (shutdown)
  try { writeFileSync(path.join(PATHS.logs, "phone-qr.svg"), qrSvg(gw.url)); } catch {}
  phone = { url: gw.url, address, qr: (() => { try { return qrTerminal(gw.url); } catch { return null; } })() };
  ok(`Phone gateway on ${address}:${PORTS.mobile} (Firestore ${PORTS.mobileFirestore}, Auth ${PORTS.mobileAuth}), only for a phone that opens the link`);
  return phone;
}

/* ------------------------------------------------------------------ 7c. Day 1, the family bot, the photo page, reset routes
   - Day 1 (scripts/demo/day1.mjs): prepareDay1 deletes the Day-1 account (day1.json account.email) and every party it made,
     so the presenter can sign up with the same email again. Called after every seed (start and reset), before any phone loads.
   - The live family (scripts/demo/live.mjs): reacts to what the presenter does as the other family members, through the
     real security rules, on the app's clock (clockOffset). Its lines are printed dimmed, "live: ...". On a reset it is
     stopped before the wipe and started again after the reseed, so it never sees the wipe and starts with a clean slate.
   - The stage's live state: generation (bumped by every reset: the stage restarts all phones), the Day-1 party code (from
     the family bot, which finds the party by the Day-1 account's email), and the rehearsal clock.
   - The photo upload page (scripts/demo/intake.mjs) on PORTS.upload, 127.0.0.1 only.
   - POST /__reset-begin and /__reset-done on Ollie's port, for npm run demo:reset only (token in demo/.logs/control.json). */
const dayOne = { mod: null, error: null };
async function day1Module() {
  if (!dayOne.mod && !dayOne.error) {
    try { dayOne.mod = await import("./day1.mjs"); } catch (e) { dayOne.error = e; }
  }
  return dayOne.mod;
}
const emuHosts = () => ({ authHost: `${HOST}:${EMU_PORTS.auth}`, firestoreHost: `${HOST}:${EMU_PORTS.firestore}` });
async function prepareDayOne() {
  const mod = await day1Module();
  if (!mod) { warn(`Day 1: couldn't load scripts/demo/day1.mjs (${dayOne.error && dayOne.error.message}); if sign-up says "email already in use", run node scripts/demo/day1.mjs --reset`); return null; }
  let email = "the Day-1 account";
  try { email = mod.readDay1().account.email; } catch {}
  try {
    const r = await mod.prepareDay1({ ...emuHosts(), projectId: PROJECT, log: (l) => info(dim(String(l))) });
    const gone = [r.accountDeleted ? "its account" : "", r.parties.length ? `${r.parties.length} part${r.parties.length > 1 ? "ies" : "y"} (${r.parties.join(", ")})` : "",
      r.orphans.length ? `${r.orphans.length} left-over part${r.orphans.length > 1 ? "ies" : "y"}` : ""].filter(Boolean);
    ok(`Day 1: ${r.email} is free to sign up${gone.length ? ` (removed ${gone.join(", ")})` : ""}${r.familyPartyOk === false ? yellow("  (the family party looked wrong; see above)") : ""}`);
    for (const w of r.warnings || []) warn("Day 1: " + w);
    return r;
  } catch (e) {
    warn(`Day 1: couldn't clear ${email} (${e.message}). If sign-up says "email already in use": node scripts/demo/day1.mjs --reset${PORTS.set ? " --ports " + PORTS.set : ""}`);
    return null;
  }
}

const liveBot = { handle: null, chain: Promise.resolve(), enabled: false, starts: 0, lastError: null };
const stamp = () => new Date().toTimeString().slice(0, 8);
const liveLog = (line) => say(dim(`  ${stamp()} ${String(line).startsWith("live:") ? line : "live: " + line}`));
/* Start/stop one after another (a reset stops it and starts it again; Ctrl-C can arrive in between). */
function liveSerial(fn) {
  const next = liveBot.chain.then(fn, fn);
  liveBot.chain = next.catch(() => {});
  return next;
}
function startLive(why = "start") {
  return liveSerial(async () => {
    if (!liveBot.enabled || stopping || liveBot.handle) return liveBot.handle;
    try {
      const { startLiveFamily } = await import("./live.mjs");
      const photosPath = process.env.DEMO_PHOTOS_BUILD ? path.join(process.env.DEMO_PHOTOS_BUILD, "photos.json") : undefined;
      liveBot.handle = await startLiveFamily({
        projectId: PROJECT, host: HOST, firestorePort: EMU_PORTS.firestore, authPort: EMU_PORTS.auth,
        clockOffsetMs: clockOffset, log: liveLog, ...(photosPath ? { photosPath } : {}),
      });
      liveBot.starts++; liveBot.lastError = null;
      if (stopping) { await liveBot.handle.stop().catch(() => {}); liveBot.handle = null; }
      return liveBot.handle;
    } catch (e) {
      liveBot.lastError = e;
      warn(`Live family bot didn't start (${why}): ${e && e.message}. The show works without it; or run: npm run demo:live${PORTS.set ? " (with DEMO_PORT_SET=" + PORTS.set + ")" : ""}`);
      return null;
    }
  });
}
function stopLive(why = "stop") {
  return liveSerial(async () => {
    const h = liveBot.handle;
    if (!h) return null;
    liveBot.handle = null;
    let s = null;
    try { s = h.status(); } catch {}
    try { await Promise.race([h.stop(), sleep(8000)]); } catch {}
    if (s && why !== "stopping") liveLog(`stopped for the ${why} (${s.counts.done} done, ${s.counts.skipped} skipped, ${s.counts.failed} failed)`);
    return s;
  });
}

const show = { generation: 0, resets: 0, resetting: false };
/* the Day-1 party code for the stage: the family bot knows it (it watches for the party by the account's email); without
   the bot, ask day1Status now and then (it opens its own emulator connection, so not every second) */
const d1Fallback = { at: 0, code: null, pending: null };
function day1Code() {
  if (liveBot.handle) { try { return liveBot.handle.status().day1Code || null; } catch { return null; } }
  if (show.resetting) return null;
  if (!d1Fallback.pending && Date.now() - d1Fallback.at > 4000 && dayOne.mod) {
    d1Fallback.pending = dayOne.mod.day1Status({ ...emuHosts(), projectId: PROJECT })
      .then((s) => { d1Fallback.code = (s && s.code) || null; }, () => {})
      .finally(() => { d1Fallback.at = Date.now(); d1Fallback.pending = null; });
  }
  return d1Fallback.code;
}
function wireStageState() {
  setStageState(() => ({ generation: show.generation, day1Code: day1Code(), clockOffset }));
}
/* The stage says which beat is showing (POST /__stage/beat). A beat with "bot": "day1" in stage.json ("Everyone's in")
   brings the family into the Day-1 party on cue, if Mom's join hasn't already done it: so the family never arrives before
   Mom however long the presenter talks (the bot's own momWaitMs is only the last resort). It waits BEAT_GRACE_MS first and
   does nothing if the presenter went back to an earlier beat of that scene meanwhile (a double press on the clicker). */
const BEAT_GRACE_MS = 3000;
let stageBeat = null;
function stageBeatDef(sceneKey, beatId) {
  try {
    const s = JSON.parse(readFileSync(PATHS.stage, "utf8"));
    const scene = (s.scenes || []).find((x) => x && x.key === sceneKey);
    return (scene && (scene.beats || []).find((b) => b && b.id === beatId)) || null;
  } catch { return null; }
}
export function onStageBeat(b) {
  stageBeat = b;
  const def = stageBeatDef(b.scene, b.beat);
  const name = def && typeof def.bot === "string" ? def.bot : null;
  if (name !== "day1") return false;
  setTimeout(() => {
    const now = stageBeat;
    if (now !== b && now.scene === b.scene && now.beat !== b.beat) return; // went back within the grace period
    const h = liveBot.handle;
    if (!h) return;
    Promise.resolve(h.trigger("day1")).then((started) => {
      if (started) liveLog(`the stage is on "${def.label || b.beat}" and Mom hasn't joined yet: the family joins now`);
    }, (e) => liveLog(`ERROR starting the family from the stage: ${e && e.message}`));
  }, BEAT_GRACE_MS);
  return true;
}
/* Shift+R on the stage in a scene with the Day-1 phone (POST /__stage/day1-reset): Day 1 from the very start. The account
   and its party go (prepareDay1, as at start and reset), so the presenter can sign up with the same email again; the stage
   then restarts the phones from scratch. */
async function day1ResetFromStage() {
  const mod = await day1Module();
  if (!mod) return { ok: false, error: "scripts/demo/day1.mjs didn't load" };
  try {
    const r = await mod.prepareDay1({ ...emuHosts(), projectId: PROJECT, log: (l) => liveLog("stage Shift+R: " + l) });
    d1Fallback.code = null; d1Fallback.at = 0;
    return { ok: true, email: r.email, accountDeleted: r.accountDeleted, parties: r.parties };
  } catch (e) {
    liveLog(`stage Shift+R: couldn't clear the Day-1 account (${e.message}); run npm run demo:day1-reset`);
    return { ok: false, error: e.message };
  }
}

/* ---- the token for the reset routes */
let controlToken = null;
function writeControlFile(o) {
  controlToken = randomBytes(24).toString("hex");
  try {
    writeFileSync(controlFile(), JSON.stringify({ token: controlToken, pid: process.pid, port: o.port, set: PORTS.set, startedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
  } catch (e) { warn(`Couldn't write ${rel(controlFile())} (${e.message}); npm run demo:reset will restart the stage's phones the old way.`); }
}
function removeControlFile() {
  if (!controlToken) return;
  try { const j = JSON.parse(readFileSync(controlFile(), "utf8")); if (j.token === controlToken) unlinkSync(controlFile()); } catch {}
  controlToken = null;
}
function readControlFile() { try { return JSON.parse(readFileSync(controlFile(), "utf8")); } catch { return null; } }
/* A reset request must come from this Mac, not from a web page (browsers send Origin on every POST and Sec-Fetch-Site on
   every request; Node's fetch sends Sec-Fetch-Mode, so that one isn't checked), to this exact address, with the token
   from the control file. */
function controlAllowed(req, port) {
  const ra = String(req.socket.remoteAddress || "");
  if (!/^(127\.0\.0\.1|::ffff:127\.0\.0\.1|::1)$/.test(ra)) return false;
  if (req.headers.host !== `${HOST}:${port}`) return false;
  if (req.headers.origin || req.headers.referer || req.headers["sec-fetch-site"]) return false;
  const given = Buffer.from(String(req.headers["x-demo-control"] || ""));
  const want = Buffer.from(String(controlToken || ""));
  return want.length > 0 && given.length === want.length && timingSafeEqual(given, want);
}
function controlRoutes(o) {
  const json = (res, status, obj) => {
    const body = JSON.stringify(obj) + "\n";
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body) });
    res.end(body);
  };
  let resetTimer = 0;
  return async (req, res, p, url) => {
    if (p === "/__live" && req.method === "GET") {
      const s = liveBot.handle ? liveBot.handle.status() : null;
      return json(res, 200, { ...(s ? { ...s, fired: s.fired.slice(-40) } : { running: false, enabled: liveBot.enabled, error: liveBot.lastError ? String(liveBot.lastError.message || liveBot.lastError) : null }), strayErrors }), true;
    }
    if (!["/__reset-begin", "/__reset-done", "/__live/trigger"].includes(p)) return false;
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); return json(res, 405, { error: "POST only" }), true; }
    if (!controlAllowed(req, o.port)) return json(res, 403, { error: "Only npm run demo:reset on this Mac can do this." }), true;
    if (p === "/__reset-begin") {
      show.resetting = true;
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => { if (show.resetting) { show.resetting = false; warn("A reset began but never finished; starting the family bot again."); startLive("unfinished reset"); } }, 5 * 60 * 1000);
      say(yellow(`\n  ${stamp()} Reset requested (npm run demo:reset): pausing the family bot while the data is replaced…`));
      const s = await stopLive("reset");
      return json(res, 200, { ok: true, liveStopped: !!s }), true;
    }
    if (p === "/__reset-done") {
      clearTimeout(resetTimer);
      show.resetting = false; show.resets++; show.generation++;
      const sf = url.searchParams.get("seededFor"); // the reset's seed time: the date check (watchAppDay) starts over
      if (sf && Number.isFinite(Date.parse(sf))) { seededFor = new Date(sf).toISOString(); appDay.warned = false; }
      d1Fallback.code = null; d1Fallback.at = 0;
      const h = await startLive("reset");
      say(green(`  ${stamp()} Reset done: the stage is restarting every phone (generation ${show.generation})${h ? ", the family bot is watching again" : ""}.`));
      return json(res, 200, { ok: true, generation: show.generation, live: !!h }), true;
    }
    // /__live/trigger?name=day1|ambient: the family joins the newest Day-1 party now, or someone posts now
    const name = url.searchParams.get("name") || "";
    if (!liveBot.handle) return json(res, 409, { error: "The family bot isn't running." }), true;
    try { return json(res, 200, { ok: true, result: !!(await liveBot.handle.trigger(name)) }), true; }
    catch (e) { return json(res, 400, { error: e.message }), true; }
  };
}
/* npm run demo:reset -> the running demo. Returns the parsed answer, or null if there is no such demo (or it is older). */
function tellRunningDemo(o, route) {
  const c = readControlFile();
  if (!c || !c.token) return Promise.resolve(null);
  // plain node:http: exactly these headers, nothing a browser would add
  return new Promise((resolve) => {
    const req = httpRequest({ host: HOST, port: o.port, path: route, method: "POST", timeout: 60000, // reset-done waits for the bot's restart
      headers: { "X-Demo-Control": c.token, "Content-Length": 0 } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => { body += d; });
      res.on("end", () => {
        let j = null;
        try { j = JSON.parse(body); } catch {}
        resolve(res.statusCode === 200 && j ? j : { ok: false, status: res.statusCode, error: (j && j.error) || body.slice(0, 120) });
      });
    });
    req.on("timeout", () => req.destroy(new Error("no answer in 60 s")));
    req.on("error", (e) => resolve({ ok: false, error: e.message }));
    req.end();
  });
}

/* ---- the photo upload page */
async function servePhotoPage(free) {
  if (!free) return null;
  try {
    const { startPhotoServer } = await import("./intake.mjs");
    photoServer = await startPhotoServer({ host: HOST, port: PORTS.upload, set: PORTS.set, lan: false, log: (m) => say(dim(`  ${stamp()} photos: ${String(m).trim()}`)) });
    ok(`Photo upload page at http://${HOST}:${PORTS.upload}/ (this Mac only)`);
    return photoServer;
  } catch (e) {
    warn(`The photo upload page didn't start (${e.code === "EADDRINUSE" ? `port ${PORTS.upload} is in use` : e.message}). The show doesn't need it; npm run demo:photos-page starts it on its own.`);
    return null;
  }
}

/* ------------------------------------------------------------------ 8. Chrome, 9. keep awake, 10. the live photo */
const startUrl = (port, key) => `http://${HOST}:${port}/__start?as=${encodeURIComponent(key)}`;
function chromeInstalled() {
  return ["/Applications/Google Chrome.app", path.join(os.homedir(), "Applications", "Google Chrome.app")].some((p) => existsSync(p));
}
/* Is a Chrome process using this profile right now? (Chrome keeps a SingletonLock symlink to "<host>-<pid>" in it.) */
export function chromeUsesProfile(profile) {
  try {
    const pid = Number(String(readlinkSync(path.join(profile, "SingletonLock"))).split("-").pop());
    return Number.isInteger(pid) && pid > 0 && alive(pid);
  } catch { return false; }
}
/* Chrome's own bubbles must never cover the stage: no "Save password?" / "Use a suggested password" during the Day-1
   sign-up, no address or card autofill offers, no "Translate this page?". Written into the profile's Preferences before
   Chrome starts (it reads them at start and rewrites the file while it runs, so a profile in use is left alone).
   Returns "set", "already", "in use" or "failed: ...". */
export const QUIET_CHROME_PREFS = {
  credentials_enable_service: false, credentials_enable_autosignin: false,
  profile: { password_manager_enabled: false },
  autofill: { enabled: false, profile_enabled: false, credit_card_enabled: false },
  translate: { enabled: false },
};
export function quietChromeProfile(profile) {
  if (chromeUsesProfile(profile)) return "in use";
  try {
    const dir = path.join(profile, "Default"), file = path.join(dir, "Preferences");
    mkdirSync(dir, { recursive: true });
    let prefs = {};
    try { prefs = JSON.parse(readFileSync(file, "utf8")) || {}; } catch {}
    if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) prefs = {};
    let changed = false;
    const merge = (into, from) => {
      for (const [k, v] of Object.entries(from)) {
        if (v && typeof v === "object") { if (!into[k] || typeof into[k] !== "object" || Array.isArray(into[k])) { into[k] = {}; changed = true; } merge(into[k], v); }
        else if (into[k] !== v) { into[k] = v; changed = true; }
      }
    };
    merge(prefs, QUIET_CHROME_PREFS);
    if (!changed) return "already";
    writeFileSync(file, JSON.stringify(prefs));
    return "set";
  } catch (e) { return "failed: " + e.message; }
}
function openChrome(key, port, position) {
  if (process.platform !== "darwin") return false;
  if (!chromeInstalled()) { warn("Google Chrome isn't installed; open the address below in any browser."); return false; }
  // a profile of its own: the demo's sign-in and local state never mix with your everyday browser
  const profile = path.join(os.homedir(), ".receipts-demo", "chrome-" + key);
  mkdirSync(profile, { recursive: true });
  quietChromeProfile(profile);
  const r = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    `--app=${startUrl(port, key)}`, "--window-size=430,932", `--window-position=${position}`], { stdio: "ignore" });
  if (r.status !== 0) { warn(`Couldn't open Chrome for ${key}. Open ${startUrl(port, key)} yourself.`); return false; }
  ok(`Chrome window for ${key} (profile ${home(profile)})`);
  return true;
}
/* The stage: one big Chrome app window with a profile of its own (every phone origin keeps its sign-in there). Press F
   on the stage for fullscreen once the window is on the projector. */
/* A stage page left open from an earlier run (Ctrl-C doesn't close it) asks the stage server for its state every second,
   and restarts its phones by itself when it sees the new run. Opening another window next to it would double every phone
   (8 apps on one emulator, all in one browser's connection pool). So wait until the stage server has been up for 2.5 s and
   open a window only if no stage page has asked. (A second window that opens anyway retires the older one: stage.html.) */
export const STAGE_SEEN_WAIT_MS = 2500;
export async function stagePageOpen(server = stageServer, since = stageListenAt) {
  if (!server) return false;
  const wait = STAGE_SEEN_WAIT_MS - (Date.now() - since);
  if (wait > 0) await sleep(wait);
  return (Number(server.lastPollAt) || 0) >= since;
}
async function openStage() {
  if (process.platform !== "darwin") return false;
  if (!chromeInstalled()) { warn(`Google Chrome isn't installed; open ${stageUrl()} in any browser.`); return false; }
  if (await stagePageOpen()) {
    ok(`The stage window is already open (it is talking to this run): not opening another. It restarts its phones by itself; press 1 for the title.`);
    return "already";
  }
  const profile = path.join(os.homedir(), ".receipts-demo", "chrome-stage");
  mkdirSync(profile, { recursive: true });
  const q = quietChromeProfile(profile);
  if (q.startsWith("failed")) warn(`Couldn't turn off Chrome's password prompts for the stage profile (${q}). Turn off "Offer to save passwords" in that window's settings.`);
  const r = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    `--app=${stageUrl()}`, "--window-position=0,0", "--window-size=1920,1080", "--start-maximized"], { stdio: "ignore" });
  if (r.status !== 0) { warn(`Couldn't open Chrome for the stage. Open ${stageUrl()} yourself.`); return false; }
  ok(`Chrome window for the stage (profile ${home(profile)}${q === "set" ? "; password and autofill prompts off" : ""}); press F on it for fullscreen, ? for the keys`);
  return true;
}
async function openWindows(o, fam) {
  const opened = [];
  if (o.classic) { if (openChrome(fam.party.owner, o.port, "80,40")) opened.push(fam.party.owner); }
  else { const s = await openStage(); if (s === "already") opened.push("stage (already open)"); else if (s) opened.push("stage"); }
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
/* Where the photo for the live post goes: the Desktop, one click away in the file picker (DEMO_DESKTOP moves it, for tests). */
const desktopDir = () => process.env.DEMO_DESKTOP || path.join(os.homedir(), "Desktop");
/* The stand-in for the live post when there is no demo/gullick/live/workout.*: the generated Workout picture from the photo
   manifest (the same calm art the rest of the feed uses), else the seed's built-in placeholder. So the presenter never has
   to browse their own folders on the projector. */
/* Every picture a stand-in can be (the first is the one to use): so a stand-in from an earlier run is still known as one. */
async function standInWorkoutJpegs() {
  const out = [], add = (dataUrl) => { if (/^data:image\/jpeg;base64,/.test(dataUrl || "")) out.push(Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64")); };
  try {
    const man = JSON.parse(readFileSync(path.join(process.env.DEMO_PHOTOS_BUILD || path.join(ROOT, "demo", "gullick", ".build"), "photos.json"), "utf8"));
    for (const p of (man.art || {}).workout || []) add(p && p.photo);
  } catch {}
  try { add((await import("./seed.mjs")).FALLBACK_JPEG); } catch {}
  return out;
}
let livePhotoIsStandIn = false;
async function copyLivePhoto() {
  livePhotoIsStandIn = false;
  let names = [];
  try { names = readdirSync(PATHS.live); } catch {}
  let pick = null;
  for (const ext of ["jpg", "jpeg", "png", "heic", "heif"]) { pick = names.find((n) => n.toLowerCase() === "workout." + ext); if (pick) break; }
  const desktop = desktopDir();
  try { mkdirSync(desktop, { recursive: true }); } catch {}
  if (!pick) {
    const dest = path.join(desktop, "receipts-workout.jpg");
    const all = await standInWorkoutJpegs(), jpeg = all[0] || null;
    let mine = false; // the file there is our own stand-in (not a photo the presenter put there by hand)
    try { const have = readFileSync(dest); mine = all.some((b) => have.equals(b)); } catch {}
    if (existsSync(dest) && !mine) { ok(`Live photo: ${home(dest)} (already there; demo/gullick/live/workout.jpg would replace it)`); return dest; }
    if (!jpeg) { warn("No live photo (demo/gullick/live/workout.jpg) and no stand-in picture: pick any photo when you post."); return null; }
    try { writeFileSync(dest, jpeg); } catch (e) { warn(`Couldn't put a stand-in live photo on the Desktop (${e.message}); pick any photo when you post.`); return null; }
    livePhotoIsStandIn = true;
    warn(`No live photo yet: a STAND-IN Workout picture is at ${home(dest)}. For a real one, save it as demo/gullick/live/workout.jpg.`);
    return dest;
  }
  const src = path.join(PATHS.live, pick), ext = path.extname(pick).slice(1).toLowerCase();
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
function readDay1Json() { try { return JSON.parse(readFileSync(PATHS.day1, "utf8")); } catch { return null; } }
function printReady(o, fam, { summary, opened = [], livePhoto = null, reset = false, serverUp = true, stage = false, photos = null, live = null, day1 = null }) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const url = `http://${HOST}:${o.port}/`;
  const line = "─".repeat(72);
  const d1 = readDay1Json();
  const portsArg = PORTS.set ? ` -- --ports ${PORTS.set}` : "";
  say("\n" + green(line));
  const when = clockOffset ? `   rehearsal: the app's clock says ${new Date(Date.now() + clockOffset).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "";
  say(green(bold(`  READY  ${reset ? "(reset) " : ""}Receipts demo: ${fam.party.name} (${fam.party.code})`)) + dim(when));
  if (stage) {
    say(`  Stage      ${cyan(stageUrl())}${serverUp ? "" : yellow("  (not running: start it with npm run demo)")}`);
    say(dim("             → Space PageDown next · ← back · 1-4 scene · F fullscreen · Z zoom · I invite Mom · R restart phones · ? keys"));
    const names = { [o.port]: owner.name, [PORTS.phones[0]]: "Mom", [PORTS.phones[1]]: "Grandma", [PORTS.phones[2]]: "Day 1 (signed out)" };
    say(`  Phones     ${[o.port, ...PORTS.phones].map((p) => `${names[p]} ${cyan(`:${p}`)}`).join(dim(" · "))}`);
  } else {
    say(`  App        ${cyan(url)}${serverUp ? "" : yellow("  (not running: start it with npm run demo)")}`);
  }
  if (d1 && d1.account) {
    const tasks = d1.tasks && d1.tasks.description ? `, Suggested task list "${d1.tasks.description}"` : "";
    say(`  Day 1      sign up as ${bold(d1.account.email)} ${dim("(Create account; password = family.json login.password)")}`);
    say(dim(`             party "${(d1.party && d1.party.name) || fam.party.name}", ${d1.account.name}, ${d1.account.colorButton || "a colour"}${tasks}`));
    if (day1 === null && !reset) say(yellow("             (the Day-1 account wasn't cleared; see the Day 1 line above)"));
  }
  say(`  Sign in    ${cyan(startUrl(o.port, owner.key))}` + dim(`  ${emailOf(fam, owner)}; ?as=<member> for anyone else`));
  if (phone && stage) {
    say(`  Your phone ${cyan(phone.url)}`);
    say(dim(`             same Wi-Fi as this Mac: scan the QR code below with the camera, then pick who you are (${owner.name} is you).`));
    say(dim(`             If macOS asks whether "node" may accept incoming network connections, click Allow. After a reset, scan again.`));
  }
  if (photos) say(`  Photos     ${cyan(`http://${HOST}:${PORTS.upload}/`)}` + dim("  upload page; \"Use in the running demo\" reseeds (wipes a rehearsal)"));
  if (opened.length) say(`  Windows    ${opened.join(", ")} (Chrome app window${opened.length > 1 ? "s" : ""}, own profile under ~/.receipts-demo)`);
  if (livePhoto) say(`  Live photo ${home(livePhoto)}` + (livePhotoIsStandIn ? yellow("  STAND-IN picture (no demo/gullick/live/workout.jpg yet)") : dim("  (the Workout you post on stage)")));
  if (live) {
    let wait = 180;
    try { wait = Math.round((Number(JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "live.json"), "utf8")).day1.momWaitMs) || 180000) / 1000); } catch {}
    say(`  Live bot   ${green("on")}` + dim(`: reacts to Ollie's post (~15 s), the void and the ballot (then someone posts); Day 1: the family joins when Mom does, or at "Everyone's in" (or after ${wait} s)`));
  }
  else if (live === false) say(`  Live bot   ${yellow("off")}` + dim(`  (run it: ${PORTS.set ? `DEMO_PORT_SET=${PORTS.set} ` : ""}npm run demo:live)`));
  let notes = noteLines(liveNotesOf(summary));
  if (stage) notes = notes.map((n) => (/^Bell:/.test(n) ? "Bell: clear when the stage's phones start; it lights up as the family reacts to Ollie's live post." : n));
  if (notes.length) { say("  Live notes"); notes.forEach((n) => say("    - " + n)); }
  else if (!summary) say(yellow("  (no seed summary found in demo/.logs/seed-summary.json)"));
  if (stage) {
    say(bold("  Show") + dim("  1 Title (talk) → 2 Day 1: Create account, Start a party, Suggested task list, Create party, Skip, Invite;"));
    say(dim("        → 'Mom joins' opens the link on Mom's phone, tap Join the party; the family follows, Grandma posts first"));
    say(dim("        → 3 Five weeks later: Ollie posts a Workout (photo) · Standings › Posts › void Matthew's fake · Cast your ballot"));
    say(dim("        · Standings / profile  → 4 Coming next"));
  }
  say(dim(`  Reset      npm run demo:reset${portsArg}  (another terminal; the stage restarts every phone by itself)`));
  say(dim(`  Logs       ${rel(PATHS.logs)}/  (emulators.log, seed-summary.json)`));
  if (reset && stage) say(dim("  The stage restarts every phone by itself: family signed in again, the Day-1 phone signed out."));
  else if (reset) say(dim("  Close the old demo window (Cmd-W); the fresh one is signed in with clean state."));
  else say(bold("  Ctrl-C stops everything") + " (stage, phones, photo page, family bot, emulators, caffeinate).");
  say(green(line));
  if (phone && stage && phone.qr && !reset) say("\n  " + bold("Your phone: scan this") + dim(`  (also saved as ${rel(path.join(PATHS.logs, "phone-qr.svg"))})`) + "\n" + phone.qr.split("\n").map((l) => "  " + l).join("\n") + "\n");
}

/* ------------------------------------------------------------------ the three modes */
async function fullRun(o, fam) {
  installStopHandlers();
  say(bold(`Receipts live demo: ${fam.party.name}`) + dim(`  (sdk ${o.sdk}, port ${o.port}${PORTS.set ? `, port set ${PORTS.set}: firestore ${PORTS.firestore}, auth ${PORTS.auth}, files in ${rel(PATHS.site)} and ${rel(PATHS.logs)}` : ""})`));
  step("Preflight");
  const phoneAt = o.phone ? await phoneAddress(o) : null; // 7d
  await preflight(o, { emulators: true, ports: [EMU_PORTS.firestore, EMU_PORTS.auth, ...OTHER_EMU_PORTS, o.port, ...stagePorts(o), ...(o.phone ? [PORTS.mobile, PORTS.mobileFirestore, PORTS.mobileAuth] : [])] });
  const uploadFree = await uploadPortFree();
  step("Photos");
  await makePhotos();
  step(`Build (${rel(PATHS.site)})`);
  await buildSite(o);
  step("Emulators");
  await startEmulators();
  phase = "running"; // from here on, the emulators stopping by themselves is an error that stops everything
  step("Seed");
  const realAtSeed = Date.now();
  const summary = await seed(o);
  seededFor = new Date(o.now ? Date.parse(o.now) : realAtSeed).toISOString();
  if (o.rehearse) rehearsalFor = new Date(o.now).toISOString();
  if (o.rehearse) {
    shiftAppClock(PATHS.site, Date.parse(o.now) - realAtSeed);
    ok(`Rehearsal: the app's clock starts at ${new Date(o.now).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (${(clockOffset / 3600000).toFixed(1)} h ahead)`);
  }
  step("Day 1");
  const day1 = await prepareDayOne();
  step("Servers");
  const startOverrides = o.classic ? null : { actseenHours: STAGE_ACTSEEN_HOURS };
  wireStageState();
  writeControlFile(o);
  await serve(o, { control: controlRoutes(o), startOverrides });
  await serveStage(o, { startOverrides }); // 7b: the phone servers and the stage
  if (o.phone) await servePhone(o, fam, phoneAt, { startOverrides }); // 7d: your own phone over Wi-Fi
  const photos = await servePhotoPage(uploadFree);
  step("Live family");
  liveBot.enabled = o.live;
  const live = o.live ? !!(await startLive("start")) : false;
  if (live) ok("Family bot watching GLKFM and new Day-1 parties (its lines start with live:)");
  else if (!o.live) info(dim("--no-live: no family bot (run npm run demo:live yourself)"));
  step("Finishing touches");
  const opened = o.open ? await openWindows(o, fam) : [];
  if (!o.open) info(dim("--no-open: no Chrome window opened"));
  keepAwake();
  const livePhoto = await copyLivePhoto();
  printReady(o, fam, { summary, opened, livePhoto, stage: true, photos, live, day1 });
  showReady = true;
  watchAppDay();
}
/* A demo left running from the day before (or a rehearsal whose clock has run on into another day) shows the wrong
   "today" and maybe the wrong week: say so loudly, once, in the demo's terminal. A reset (npm run demo:reset) tells this
   process its new seed time and the check starts over. */
const appDay = { timer: null, warned: false };
export function appDayProblem(seedIso, appNowMs) {
  const seeded = new Date(seedIso), app = new Date(appNowMs);
  if (!Number.isFinite(seeded.getTime()) || app.toDateString() === seeded.toDateString()) return null;
  const day = (d) => d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  return `The phones' date is now ${day(app)}, but the family was seeded for ${day(seeded)}: "today" and maybe "this week" no longer match the script.`;
}
function watchAppDay() {
  clearInterval(appDay.timer);
  appDay.timer = setInterval(() => {
    if (appDay.warned || stopping || !seededFor) return;
    const problem = appDayProblem(seededFor, Date.now() + clockOffset);
    if (!problem) return;
    appDay.warned = true;
    say(yellow(bold(`\n  ${stamp()} ${problem}`)));
    say(yellow(clockOffset
      ? `  This is a rehearsal (the app's clock runs ${(clockOffset / 3600000).toFixed(1)} h ahead). For the show: Ctrl-C, then npm run demo on the morning itself.`
      : `  Reseed for today: npm run demo:reset${PORTS.set ? " -- --ports " + PORTS.set : ""} (in another terminal).`));
  }, 60000);
  appDay.timer.unref();
}
async function uploadPortFree() {
  const holders = listeners().get(PORTS.upload);
  if (holders && holders.length) { warn(`Port ${PORTS.upload} (photo upload page) is in use by ${[...new Set(holders)].join(", ")}: the demo runs without its own photo page.`); return false; }
  if (!(await canBind(PORTS.upload))) { warn(`Port ${PORTS.upload} (photo upload page) is in use: the demo runs without its own photo page.`); return false; }
  ok(`Port ${PORTS.upload} free (photo upload page)`);
  return true;
}

/* How far a rehearsal's clock may run past the rehearsed time before --reset refuses (the screens no longer look like
   "Monday morning": the status bar, "2 h ago", the day). */
export const REHEARSAL_STALE_MS = 4 * 3600000;
export function staleRehearsal({ offset, rehearsalFor, now = Date.now() }) {
  if (!offset) return null;
  const app = now + offset, target = Date.parse(rehearsalFor || "");
  if (!Number.isFinite(target)) return null;
  const drift = app - target;
  if (drift <= REHEARSAL_STALE_MS && new Date(app).toDateString() === new Date(target).toDateString()) return null;
  return { app, target, drift };
}
async function resetMode(o, fam) {
  say(bold(`Resetting the running demo: ${fam.party.name}`) + dim(PORTS.set ? `  (port set ${PORTS.set})` : ""));
  if (!o.portGiven) { const c = readControlFile(); if (c && Number.isInteger(c.port) && c.port !== o.port) { o.port = c.port; info(dim(`The running demo serves Ollie's phone on port ${o.port} (demo/.logs control file).`)); } }
  const [fsUp, authUp] = await Promise.all([canConnect(EMU_PORTS.firestore), canConnect(EMU_PORTS.auth)]);
  if (!fsUp || !authUp) fail(`No running demo emulators found (firestore ${HOST}:${EMU_PORTS.firestore} ${fsUp ? "up" : "down"}, auth ${HOST}:${EMU_PORTS.auth} ${authUp ? "up" : "down"}).\n  Start the demo with: npm run demo${PORTS.set ? " -- --ports " + PORTS.set : ""}`);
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
  let serverUp = false, offset = 0, health = {};
  try {
    const r = await fetch(`http://${HOST}:${o.port}/__health`, { signal: AbortSignal.timeout(2000) });
    const h = r.ok ? await r.json() : {};
    serverUp = h.app === "receipts-demo";
    offset = Number(h.clockOffset) || 0;
    health = h;
  } catch {}
  const fmtApp = (t) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
  const stale = staleRehearsal({ offset, rehearsalFor: health.rehearsalFor });
  if (stale && !o.keepRehearsal && !o.now) {
    fail(`The running demo is a REHEARSAL whose clock has run on: the phones say ${fmtApp(stale.app)} (${(offset / 3600000).toFixed(1)} h ahead of the real clock); it was rehearsing ${fmtApp(stale.target)}.\n` +
      `  A reset would reseed for ${fmtApp(stale.app)}, not for the show. Nothing was changed.\n` +
      `  For the show: Ctrl-C the running demo, then npm run demo (on the morning itself), or npm run demo:rehearse (the night before).\n` +
      `  To reseed this rehearsal anyway: npm run demo:reset -- --keep-rehearsal`);
  }
  if (offset) warn(bold(`This demo is a REHEARSAL: the app's clock runs ${(offset / 3600000).toFixed(1)} h ahead (the phones say ${fmtApp(Date.now() + offset)}). On the show day, Ctrl-C it and run npm run demo.`));
  clockOffset = offset; // for the READY line; this process never serves the app
  // a rehearsal (--rehearse) runs the app ahead of the real clock: reseed for the app's "now", not the real one
  if (offset && !o.now) { o.now = new Date(Date.now() + offset).toISOString(); info(`Rehearsal running: reseeding for the app's clock, ${new Date(o.now).toLocaleString("en-US")}`); }
  // 1. the running demo pauses its family bot, so it never reacts to the wipe and the reseed
  const begin = serverUp ? await tellRunningDemo(o, "/__reset-begin") : null;
  if (begin && begin.ok) ok(`The running demo paused its family bot${begin.liveStopped ? "" : " (it wasn't running)"}`);
  else if (serverUp) info(dim("The running demo has no reset routes (started by an older run.mjs?); the stage is restarted the old way."));
  // 2. wipe and reseed, 3. the Day-1 account
  await wipe("Firestore", `http://${HOST}:${EMU_PORTS.firestore}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
  await wipe("Auth", `http://${HOST}:${EMU_PORTS.auth}/emulator/v1/projects/${PROJECT}/accounts`);
  let summary, day1 = null;
  try {
    summary = await seed(o);
    day1 = await prepareDayOne();
  } catch (e) {
    if (begin && begin.ok) await tellRunningDemo(o, "/__reset-done"); // never leave the running demo paused
    throw e;
  }
  const livePhoto = await copyLivePhoto(); // a live photo replaced on the photo page since the demo started
  // 4. the running demo: new generation (the stage restarts every phone: signed in again, clean state; the Day-1 phone
  // signed out) and the family bot starts again from a clean slate
  let stage = false, live = null;
  const seededNow = new Date(o.now ? Date.parse(o.now) : Date.now()).toISOString();
  const done = begin && begin.ok ? await tellRunningDemo(o, "/__reset-done?seededFor=" + encodeURIComponent(seededNow)) : null;
  if (done && done.ok) {
    stage = !o.classic; live = !!done.live;
    ok(`Stage: every phone is restarting (generation ${done.generation})${done.live ? "; the family bot is watching again" : ""}`);
  } else {
    if (begin && begin.ok) warn(`The running demo didn't confirm the reset (${(done && (done.error || done.status)) || "no answer"}); restarting the stage's phones directly.`);
    stage = !o.classic && serverUp && (await stageRestartPhones());
    if (stage) ok("Stage: every phone is restarting");
  }
  // the open window's listeners lost access while the data was gone; a fresh window signs in again with clean state.
  const opened = serverUp && o.open && !stage ? await openWindows({ ...o, classic: true }, fam) : [];
  printReady(o, fam, { summary, opened, livePhoto, reset: true, serverUp, stage, live, day1 });
}

async function dryServe(o, fam) {
  installStopHandlers();
  say(bold("Dry run: build demo/.site and serve it (no emulators, no seed, no Chrome)"));
  step("Preflight");
  await preflight({ ...o }, { emulators: false, ports: [o.port] });
  step(`Build (${rel(PATHS.site)})`);
  await buildSite(o);
  step("Server");
  await serve(o);
  phase = "running";
  say(`\n  ${cyan(`http://${HOST}:${o.port}/`)}   ${cyan(startUrl(o.port, fam.party.owner))}\n  Ctrl-C stops the server.`);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help) { say(HELP); return; }
  usePortSet(o.ports);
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
