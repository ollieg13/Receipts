#!/usr/bin/env node
// The live demo in one command (see demo/README.md).
//
//   npm run demo                        photos, build, emulators, seed the Gullick Family, clear the Day-1 account, the app on
//                                       four ports (Ollie, Mom, Grandma, the Day-1 phone), the stage, the photo upload page,
//                                       the live family bot, and one Chrome window with the stage. Whatever day it is, the
//                                       app's clock starts on a Monday at 09:30: the show is a Monday morning ("the app's clock")
//   npm run demo -- --real-clock        the app on this Mac's own clock instead
//   npm run demo -- --rehearse          the same for one fixed time (next Monday 09:30, or the time given)
//   npm run demo -- --classic           one phone-sized window signed in as Ollie instead of the stage (the stage still runs)
//   npm run demo -- --also mollie       plus a phone-sized window signed in as another family member
//   npm run demo -- --ports 3           a second copy on port set 3 (scripts/demo/ports.mjs), next to a running demo
//   npm run demo -- --no-open           don't open Chrome;  --no-live  no family bot (run npm run demo:live yourself)
//   npm run demo -- --no-phone          no phone gateway (it is on by default: your own phone and the audience's, over Wi-Fi)
//   npm run demo:reset                  (another terminal) reseed the demo that is ALREADY running, clear the Day-1 account,
//                                       then the stage restarts every phone and the family bot starts over
//
// Nothing here touches podium-or-penalty.html, build.mjs or site/. The app is built into demo/.site and only that copy is
// adjusted: the Firebase emulator banner is hidden and (by default) the Firebase SDK is served from this machine.
// Every process this script starts is stopped when it stops (Ctrl-C, a crash, the terminal closing). It never kills
// anything it didn't start.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, request as httpRequest } from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import {
  existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, statSync,
  openSync, closeSync, statfsSync, unlinkSync, readlinkSync,
} from "node:fs";

import { portSet, setPaths, emulatorConfig, portSetIndex } from "./ports.mjs";
import { createStageServer, createEventFeed, createPhotoBook, paced, avatarColor, PLAYER_STATES } from "./stage.mjs"; // the stage: live phones side by side (see "7b. the stage" below)
import { roomSetup } from "./room.mjs"; // the interactive ad's room (the stage server holds it; the phones play in it, 7d)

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
  // following the film on the audience's phones (7d): the phone side, the film's script (its "phone" cues), the show's order
  follow: path.join(ROOT, "scripts", "demo", "follow.js"),
  adCopy: path.join(ROOT, "scripts", "demo", "ad-copy.json"),
  player: path.join(ROOT, "scripts", "demo", "stage-player.js"),
  awake: path.join(ROOT, "scripts", "demo", "awake.mp4"),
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

  --real-clock        run the app on this Mac's clock. Without it the phones always start on a Monday at 09:30 (the latest
                      one, or the next if it is under 20 h away), which is when the show plays: five weeks of history,
                      this week's first posts, the vote still open. A reset puts the clock back to that Monday 09:30
  --rehearse [time]   practise a demo at one fixed time: seed for it (default: next Monday 09:30) and run the app's clock
                      from it, so every screen looks exactly as it will then (must be under 20 h ahead)
  --reset             (with a demo already running) wipe and reseed it, clear the Day-1 account; the stage restarts
                      every phone and the family bot starts over. Then exit. Same as npm run demo:reset. It refuses a
                      rehearsal whose clock has run on (more than 4 h past the rehearsed time, or another day)
  --keep-rehearsal    (with --reset) reseed such a rehearsal anyway, for the app's clock as it is now
  --classic           open one phone-sized window signed in as Ollie instead of the stage (the stage still runs)
  --also <member>     also open a phone-sized Chrome window signed in as this family member (e.g. mollie)
  --no-open           don't open Chrome
  --no-live           don't start the live family bot (run it yourself: npm run demo:live)
  --phone             the phone gateway (on by default with the stage): your own phone on the same Wi-Fi via the QR
                      code printed under READY, and the audience's phones via the QR code on the stage's lobby (home
                      network only; only a phone that opened one of those links gets in). With --phone, no Wi-Fi is fatal;
                      without it the demo just warns and runs without the gateway
  --no-phone          no phone gateway
  --phone-ip <addr>   the Mac's address the phones should use (default: the Wi-Fi address)
  --ports <0-9>       port set (default 0): 1-9 run a second copy on other ports, e.g. next to a running demo
  --port <n>          port for Ollie's phone / the app (default 5055)
  --now <ISO time>    seed as if it were this time, with the app on this Mac's clock
  --sdk local|cdn     where the app loads Firebase from (default local: node_modules, no internet needed)
  -h, --help          this text`;

export function parseArgs(argv) {
  const o = { sdk: "local", also: null, open: true, classic: false, live: true, port: null, ports: portSetIndex(), reset: false, now: null, rehearse: false, dryServe: false, help: false, keepRehearsal: false, portGiven: false, realClock: false, monday: false, phone: null, phoneExplicit: false, phoneIp: null };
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
    else if (a === "--phone") { o.phone = true; o.phoneExplicit = true; } // 7d: phones on the same Wi-Fi (on by default)
    else if (a === "--phone-ip") { o.phone = true; o.phoneExplicit = true; o.phoneIp = value(); }
    else if (a === "--no-phone") { o.phone = false; o.phoneExplicit = false; }
    else if (a === "--open") o.open = true;
    else if (a === "--port") { o.port = Number(value()); o.portGiven = true; }
    else if (a === "--keep-rehearsal") o.keepRehearsal = true;
    else if (a === "--ports") o.ports = portSetIndex(value());
    else if (a === "--reset") o.reset = true;
    else if (a === "--now") o.now = value();
    else if (a === "--real-clock") o.realClock = true;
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
  if (o.phone === null) o.phone = !o.classic; // the stage show has the gateway (the lobby's audience QR); --classic doesn't
  if (o.port === null) o.port = portSet(o.ports).app;
  if (!Number.isInteger(o.port) || o.port < 1024 || o.port > 65535) fail("--port must be a whole number from 1024 to 65535");
  if (o.rehearse) {
    if (o.now === null) o.now = nextMondayMorning().toISOString();
    const ahead = Date.parse(o.now) - Date.now();
    if (!(ahead > 0 && ahead < 20 * 3600000)) fail(`--rehearse needs a time from now to 20 hours ahead (the database only accepts posts up to a day ahead), not ${JSON.stringify(o.now)}. npm run demo alone always starts on a Monday at 09:30.`);
  }
  if (o.now !== null && !Number.isFinite(Date.parse(o.now))) fail(`--now must be a date and time, e.g. 2026-12-14T09:30, not ${JSON.stringify(o.now)}`);
  if (o.realClock && o.rehearse) fail("--real-clock and --rehearse are opposites: pick one");
  o.monday = !o.realClock && !o.rehearse && o.now === null; // the Monday clock (below); fullRun picks the Monday when it seeds
  return o;
}

/* Monday 09:30 local, of next week (or of this week if it is Monday before 09:30). */
export function nextMondayMorning(from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 9, 30, 0, 0);
  while (d.getDay() !== 1 || d <= from) d.setDate(d.getDate() + 1);
  return d;
}

/* ---- the Monday clock (the default): the Monday 09:30 the show is played on, for a Mac that says `from`. The coming one if
   it is under 20 h away (Sunday evening, Monday before breakfast: the app's clock runs ahead, the database takes posts up to
   a day ahead), else the latest one (the clock runs behind, at most 6 days and 4 hours; the demo's own copy of the rules
   takes that, see demoRules). */
const DAY_MS = 86400000;
export const MONDAY_AHEAD_MS = 20 * 3600000;
export function mondayMorning(from = new Date()) {
  const d = nextMondayMorning(from);
  if (d - from >= MONDAY_AHEAD_MS) d.setDate(d.getDate() - 7); // by the calendar: still 09:30 across a clock change
  return d;
}
/* A reset keeps the Monday the demo started on; a demo left running for two weeks moves on to the latest one. */
export function sameMonday(iso, from = new Date()) {
  const t = Date.parse(iso || ""), age = from - t;
  return Number.isFinite(t) && age > -MONDAY_AHEAD_MS && age < 13 * DAY_MS ? new Date(t) : mondayMorning(from);
}
/* The rules the Monday clock's emulator runs: firestore.rules itself, read now, with one number changed. A post may be dated
   at most three days back there; here fifteen, so a Friday can be last Monday (and a demo can be reset for days). */
const RULES_BACK_MS = String(3 * DAY_MS), DEMO_BACK_MS = String(15 * DAY_MS);
export function demoRules(text = readFileSync(path.join(ROOT, "firestore.rules"), "utf8")) {
  const parts = text.split(RULES_BACK_MS);
  if (parts.length !== 2) fail(`firestore.rules has the three days a post may be backdated (${RULES_BACK_MS} ms) ${parts.length - 1} times, not once, so the demo can't put its clock on a Monday.\n  Update demoRules in scripts/demo/run.mjs, or run with --real-clock.`);
  return `// Written by scripts/demo/run.mjs for the demo's emulator only: firestore.rules with posts dated up to 15 days back (not 3).\n${parts.join(DEMO_BACK_MS)}`;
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
  if (stageReset.child && running(stageReset.child)) try { stageReset.child.kill("SIGKILL"); } catch {}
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
/* The app's clock: only the app's own code runs on a shifted one (the Firebase SDK keeps the real one, so sign-in tokens stay
   valid). app.js is one classic script, so wrapping it in a function that takes Date shadows Date for it alone. Wrapping it
   again (a reset of the Monday clock) only changes the number. The stage's phones restart after a reset and load the new
   one; a phone of the audience stays open, so a page on its own looks every 20 s. */
let clockOffset = 0; // ms the app's clock runs ahead of the real one (behind: negative); the sign-in helper and --reset use it too
let seededFor = null, rehearsalFor = null; // the app time the family was (last) seeded for; --rehearse: the rehearsed time (ISO)
let mondayFor = null; // the Monday clock: the Monday 09:30 the show is on (ISO)
const CLOCK_MARK = "/* the demo's clock (scripts/demo/run.mjs shiftAppClock) */", CLOCK_OFF = /\/\*off\*\/-?\d+\/\*off\*\//;
export function shiftAppClock(siteDir, offsetMs) {
  const appJs = path.join(siteDir, "app.js"), off = Math.round(offsetMs) || 0, num = `/*off*/${off}/*off*/`;
  let js = readFileSync(appJs, "utf8");
  if (js.startsWith(CLOCK_MARK)) {
    const at = js.lastIndexOf("\n}).call(window, (function () {"), tail = js.slice(at);
    if (at < 0 || !CLOCK_OFF.test(tail)) fail(`${rel(appJs)} has the demo's clock, but not where it was put; start the demo again.`);
    js = js.slice(0, at) + tail.replace(CLOCK_OFF, num);
  } else {
    if (!js.startsWith('"use strict";')) fail(`${rel(appJs)} no longer starts with "use strict", so the demo can't give it its own clock safely.`);
    js = `${CLOCK_MARK}\n(function (Date) {\n${js}\n}).call(window, (function () {
  const R = Date;
  let OFF = ${num};
  class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + OFF); } static now() { return R.now() + OFF; } }
  if (window.top === window && typeof fetch === "function") setInterval(() => {
    if (document.hidden) return;
    fetch("/__health").then((r) => r.json()).then((h) => { if (Number.isFinite(h.clockOffset)) OFF = h.clockOffset; }).catch(() => {});
  }, 20000);
  return D;
})());\n`;
  }
  clockOffset = off;
  writeFileSync(appJs, js);
}
/* The Monday clock, on a build that is seeded for o.now: the app's clock starts there. realAtSeed: this Mac's time then. */
export function startMonday(o, realAtSeed) {
  shiftAppClock(PATHS.site, Date.parse(o.now) - realAtSeed);
  mondayFor = seededFor = new Date(o.now).toISOString();
}
/* Builds the app into demo/.site with the emulators' settings, then changes only that copy (postProcessSite). */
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
/* Writes the emulators' own firebase.json for port set k (and, for the Monday clock, the demo's copy of the rules next to
   it); returns its path. (test-show.mjs starts its emulators from the same files.) */
export function writeEmulatorConfig(k, { monday = false, file = setPaths(k).emuConfig } = {}) {
  const cfg = emulatorConfig(k);
  mkdirSync(path.dirname(file), { recursive: true });
  if (monday) {
    cfg.firestore.rules = path.join(path.dirname(file), "firestore.demo.rules");
    writeFileSync(cfg.firestore.rules, demoRules());
  }
  writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  return file;
}
async function startEmulators(o = {}) {
  const args = ["emulators:start", "--only", "auth,firestore", "--project", PROJECT];
  // set 0 on the real clock or a rehearsal: the repo's own firebase.json
  if (PATHS.emuConfig || o.monday) args.push("--config", writeEmulatorConfig(PORTS.set, { monday: o.monday }));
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
    say(red(`\nThe emulators stopped unexpectedly (${sig || "exit " + code}). Last lines of ${rel(PATHS.emuLog)}:`));
    tail(safeRead(PATHS.emuLog), 15).forEach((l) => info(dim(l)));
    shutdown(1);
  });
  say(`    Starting auth (${EMU_PORTS.auth}) and firestore (${EMU_PORTS.firestore}); log: ${rel(PATHS.emuLog)}`);
  const t0 = Date.now(), LIMIT = Math.max(120, Number(process.env.DEMO_EMU_WAIT_S) || 0) * 1000; // a Mac short of memory may need longer
  let lastPrint = 0;
  for (;;) {
    if (!running(child)) {
      fail(`The emulators exited while starting (${child.signalCode || "exit " + child.exitCode}). Last lines of ${rel(PATHS.emuLog)}:\n` +
        tail(safeRead(PATHS.emuLog), 15).map((l) => "    " + l).join("\n"));
    }
    const [fsUp, authUp] = await Promise.all([canConnect(EMU_PORTS.firestore), canConnect(EMU_PORTS.auth)]);
    const secs = Math.round((Date.now() - t0) / 1000);
    if (fsUp && authUp) { if (TTY) process.stdout.write("\r\x1b[K"); break; }
    if (Date.now() - t0 > LIMIT) {
      if (TTY) process.stdout.write("\n");
      fail(`The emulators didn't open their ports within ${LIMIT / 1000} s. Last lines of ${rel(PATHS.emuLog)}:\n` + tail(safeRead(PATHS.emuLog), 15).map((l) => "    " + l).join("\n"));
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

/* Text for a phone on the Wi-Fi goes out gzipped (a class scans at the same moment, and the app is some 900 KB of text): the
   body to send, with its header set in head. The last results are kept, so thirty phones cost one squeeze. */
const squeezed = new Map();
function packed(req, head, body) {
  if (!/^(text\/(?!event-stream)|application\/(json|javascript|manifest)|image\/svg)/.test(head["Content-Type"] || "") || Buffer.byteLength(body) < 1024 || !/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) return body;
  const key = createHash("sha1").update(body).digest("base64");
  let z = squeezed.get(key);
  if (!z) { z = gzipSync(body); if (squeezed.size > 40) squeezed.delete(squeezed.keys().next().value); squeezed.set(key, z); }
  head["Content-Encoding"] = "gzip"; head.Vary = "Accept-Encoding";
  return z;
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
export function createDemoServer({ siteDir = PATHS.site, familyFile = PATHS.family, startFile = PATHS.start, firebaseDir = PATHS.firebase, firestorePort = null, authPort = null, control = null, startOverrides = null, hosts = [], rewrite = null, gzip = false } = {}) {
  siteDir = path.resolve(siteDir);
  const extraHosts = new Set(hosts.map((h) => String(h).toLowerCase()));
  const send = (req, res, status, type, body) => {
    if (rewrite && /^text\/(html|javascript)/.test(type) && !String(req.url || "").startsWith("/firebasejs/")) body = rewrite(Buffer.isBuffer(body) ? body.toString("utf8") : String(body), String(req.url || "/").split("?")[0]);
    const head = { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
    if (gzip) body = packed(req, head, body);
    res.writeHead(status, { ...head, "Content-Length": Buffer.byteLength(body) });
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
      if (p === "/__health") return send(req, res, 200, MIME[".json"], JSON.stringify({ app: "receipts-demo", ok: true, clockOffset, ...(seededFor ? { seededFor } : {}), ...(rehearsalFor ? { rehearsalFor } : {}), ...(mondayFor ? { mondayFor } : {}) }) + "\n");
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
    for (const x of [client, up]) x.on("error", done);
    client.on("close", done);
    up.on("close", () => { open.delete(up); client.end(); setTimeout(done, 5000).unref(); }); // what it sent last is still on its way to the client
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
    // the lobby, the live event feed, Play (7e)
    getPhone: () => ({ audienceUrl: phone ? phone.audienceUrl : null, audience: phone && phone.gw ? phone.gw.audience.size : 0, ...(phone && phone.gw ? { room: phone.gw.room() } : {}) }),
    getEvents: () => liveFeed.list(), getFresh: stageFresh, livePhoto: livePhotoFile, onReset: () => resetFromStage(o),
    ...(process.env.DEMO_PHOTOS_BUILD ? { files: { photos: path.join(process.env.DEMO_PHOTOS_BUILD, "photos.json") } } : {}),
  }); // (it makes the room of the interactive ad, s.room: there with or without phones; the gateway's phones play in it)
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

/* ------------------------------------------------------------------ 7d. the phone gateway: phones on the same Wi-Fi
   Everything above answers this Mac only. The phone gateway (on by default with the stage; --no-phone turns it off) also
   opens three ports on the Mac's Wi-Fi address (set 0: 5080 the app, 5081 Firestore, 5082 Auth; the last two reach the
   same emulators), and only to a device that opened one of its two links:
     PRESENTER  http://<mac>:5080/?t=<token>     printed with a QR code under READY only with --phone / --phone-ip (the
                terminal may be on the projector: the default run prints how to get it instead). Up to 6 devices. Its
                chooser offers everyone: Ollie (you), any family member, or someone new who joins with the invite link.
                It keeps the token as the cookie receipts_demo_phone. Exactly what --phone always was.
     AUDIENCE   http://<mac>:5080/?a=<audience>  the QR code on the stage's lobby ("Scan to play"; the stage
                gets it as GET /__stage/state phone.audienceUrl and /__stage/qr.svg). Up to 30 devices. Nobody picks anything:
                the gateway deals each phone one of the family (dealer() below), and the first thing on it is the film's
                first question, with the app loading and signing in behind it (audiencePage(), signInScript()). "Change"
                (/__phone) is the chooser, "Who are you?": the family EXCEPT the owner (Ollie), with no "someone new" option;
                /__start?as=<member> only notes the choice and goes to the app. The gateway refuses (403) everything that
                would let it become Ollie or join a party, because the show's vote count and points depend on that:
                /__start?as=<owner> or without ?as=, any /__start?fresh=..., any page with ?join=. Its sign-in script only
                knows the one person it is. Its Auth traffic is checked request by request
                (sign-in only with the email of a family member other than the owner; no sign-up, custom tokens, other
                sign-in methods, account changes or emulator admin routes), and so is its Firestore traffic (no emulator
                admin routes, no "owner" token, no ID token of the owner or of anyone outside the family). Cookie
                receipts_demo_audience. The audience filters are an allow-list, judged on the path as the emulators
                decode it (see "the audience's filters" below): only the app's own addresses and requests pass.
   A device's address is let in when it opens a link; any other device on the network gets a "scan the code" page on the
   app port and is dropped on the other two. A device with the presenter's address or cookie keeps the presenter's rights
   (opening the audience link too doesn't take them away). Both tokens are kept in demo/.logs/phone.json ({token,
   audience}, readable by you only), so after a restart the same QR codes still work.
   The app is the same build. The gateway only tells it where the emulators are (on a phone, 127.0.0.1 is the phone
   itself): firebase-config.js names the gateway's ports, and in the app's CSP (index.html), app.js and the sign-in helper
   "127.0.0.1" becomes the Mac's address, on the way out. Nothing on disk changes. Over plain http on a Wi-Fi address the
   phone's browser has no clipboard or share sheet, so Invite shows the code instead; the rest works, the camera too.
   FOLLOW ALONG (the second screen): an audience phone follows the film the stage plays, in sync, and can still use the app.
   The gateway puts <script src="/__follow.js"></script> first in the body of the app's page for AUDIENCE devices only
   (index.html and the address-without-extension fallback; never the chooser or the presenter's pages), so the phone's layer is
   drawn before the app exists, and answers these routes, read-only but for /__follow/play, only to a device it let in (anyone
   else: the same "scan the code" refusal):
     GET /__follow.js          scripts/demo/follow.js (read on every request, no-store; 404 until it exists)
     GET /__follow/cues.json   from scripts/demo/ad-copy.json, read on every request: {version: 1, steps: [{id, index,
                               titles (only kind card | logo | chapter), phone}] in the show's order (stage-player.js),
                               each cue as it is in the file (times like "tap:Void" and "room:fake", texts like {by, is} and
                               {tokens}: the phone resolves them), room: {questions: {id: {kind, title, sub, photo?, react?,
                               done?, hold?, made?, short?, options: [{key, text, short?}]}}, last: {title, sub, button,
                               others}} (the questions' words; never which answer is right),
                               me: {key, name} of who this device follows as (dealt, or its own choice: the cookie
                               receipts_demo_follow), or null}
     GET /__follow/signin.js   (the app's page, audience only) signs the app in as that person: signInScript() below
     GET /__follow/awake.mp4   20 s of a black 16x16 picture WITH a silent sound track (scripts/demo/awake.mp4, made by
                               scripts/demo/awake.swift): a phone that plays it doesn't lock. Byte ranges, as iPhones ask
     GET /__follow/stream      text/event-stream: "event: show", data {state, step, total, scene, beat, label, elapsedMs,
                               stepAtMs, at, now, gen, room} on connect and on every change of state, step, label or gen (the
                               stage's player report is checked every 150 ms), ": ping" every 15 s. at: server ms the report
                               came; now: server ms it was sent (the phone's clock offset); stepAtMs: the show time of the
                               first report of this step (null when idle or resetting); gen: the stage's boot + generation
                               (changes on a reset and on a new run of the demo); room: {following: open streams, reactions,
                               comments: audience writes the gateway let through since this run started}. At most 2 per
                               device, 8 per address and 40 in all (then 503). Closed with the gateway; never keeps the process up.
   The stage gets room too (GET /__stage/state phone.room).
   THE ROOM (the interactive ad): the audience's phones also play. The score is scripts/demo/room.mjs, one room for the stage
   page (stage.mjs /__stage/room) and the phones:
     the stream above          also "event: room", data RoomView, and (audience phones) "event: me", data MeView of this
                               device: both at once, then after every change, each at most 8 a second, the latest wins
     POST /__follow/play       {do: "answer", id, key} | {do: "tap", n} | {do: "here", on: bool} -> {ok, me}; ok false = it came
                               too early or too late (or no such option). here: the page went to the back (locked, another
                               app: on false, a beacon will do) or came to the front; the phone that lights up as last place
                               is one whose owner can see it. AUDIENCE devices only (403), from the app's own page (another
                               Origin: 403), a JSON object (400) of at most 1 KB (413), about 12 a second per device (429);
                               anything but POST 405
     GET  /__follow/photo/fake the photo of Matthew's fake post (the question "Real or fake?"); 404 without a photo manifest
   A DEVICE is a random cookie (receipts_demo_device, HttpOnly, given with the audience link and with any page), not an
   address: phones can share one. At most 8 devices per address (the Mac itself, for rehearsals: 40), so nobody stuffs the
   ballot with cookies. A phone is "here" while it has a stream open (and 5 s after: a reconnect is no exit). The reactions and
   comments the gateway lets through to Firestore are the room's number, nobody's points.
   A NEW WI-FI ADDRESS while the demo runs (a hotspot, a new DHCP lease), or the first one after a start without any: unless
   --phone-ip named it, the gateway goes there within seconds (followWifi), with the same tokens; the lobby's QR code follows. */
export const PHONE_COOKIE = "receipts_demo_phone"; //       the presenter's devices
export const AUDIENCE_COOKIE = "receipts_demo_audience"; // the audience's
export const GATEWAY_LIMITS = { presenter: 6, audience: 30 }; // a class; every audience phone holds Firestore streams (FOLLOW_LIMITS.total: its live one, with room for reconnects)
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
<style>body{font:17px/1.45 -apple-system,system-ui,sans-serif;background:#000;color:#f6f8fa;margin:0;padding:calc(env(safe-area-inset-top) + 30px) 20px 40px;-webkit-text-size-adjust:100%}main{max-width:480px;margin:auto}h1{font:italic 800 44px/.98 'Archivo','Avenir Next Condensed','Roboto Condensed','Arial Narrow',system-ui,sans-serif;font-stretch:75%;letter-spacing:-.018em;margin:0 0 12px;text-wrap:balance}p{color:#aab2bd;margin:0 0 18px}
ul{list-style:none;padding:0;margin:0 0 22px}li{margin:0 0 8px}a{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:14px 16px;border-radius:16px;background:#14181e;color:#f6f8fa;text-decoration:none;font-weight:600}a span{font-weight:400;color:#8b95a3;font-size:14px}a.me{background:#3ddc6a;color:#06080a}a.me span{color:#0b3a1a}h2{font-size:15px;font-weight:600;color:#8b95a3;margin:26px 0 10px}</style>
<main>${inner}</main></html>`;
}
/* The presenter's first page: who to be. */
export function phoneChooser(fam) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const others = fam.members.filter((m) => m.key !== owner.key);
  const link = (m, cls = "") => `<li><a${cls ? ` class="${cls}"` : ""} href="/__start?as=${encodeURIComponent(m.key)}">${escHtml(m.name)}<span>${m.key === owner.key ? "you, the party owner" : "sign in as"}</span></a></li>`;
  const join = `/?join=${encodeURIComponent(fam.party.code)}&from=${encodeURIComponent(owner.name)}`;
  return phonePage(`${fam.party.name} on your phone`, `<h1>${escHtml(fam.party.name)}</h1><p>The demo party, live from the Mac. Pick who you are on this phone; you can come back here any time.</p>
<ul>${link(owner, "me")}</ul><h2>Or as someone in the family</h2><ul>${others.map((m) => link(m)).join("")}</ul>
<h2>Or as someone new</h2><ul><li><a href="/__start?fresh=1&amp;next=${encodeURIComponent(join)}">Join with the invite link<span>adds a person; npm run demo:reset undoes it</span></a></li></ul>`);
}
/* Who a scanned phone is: one of the family, dealt, so that nobody has to choose before they can play. The one the fewest phones
   here are; among those, first the ones the film has no part for: Mom and Grandma have phones on the stage, Nick washed the car,
   and Joe and Matthew are the ones the room judges. Never the owner. taken: the keys of the phones that are here. */
export function dealer(fam) {
  const last = (a) => (Array.isArray(a) && a.length ? a[a.length - 1] : null) || {}, week = (fam.thisWeek && fam.thisWeek.posts) || [];
  const judged = new Set([(fam.currentVote || {}).target, ...week.filter((p) => p && p.fake).map((p) => p.member)]), seen = new Set(["mom", "grandma", last(fam.penaltyHistory).target]);
  const part = (m) => (judged.has(m.key) ? 2 : seen.has(m.key) ? 1 : 0);
  const order = fam.members.filter((m) => m.key !== fam.party.owner).map((m, i) => ({ key: m.key, i, part: part(m) })).sort((a, b) => a.part - b.part || a.i - b.i);
  return (taken = []) => { const n = (k) => taken.filter((x) => x === k).length; return order.reduce((best, m) => (n(m.key) < n(best.key) ? m : best), order[0]).key; };
}
/* "Change": the audience picks who they play as (one of the family, never the owner, never someone new).
   The film's look (follow.js), each one in their colour in the app; system fonts and no script, so it is there at once. */
export function audienceChooser(fam) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const others = fam.members.filter((m) => m.key !== owner.key);
  const tile = (m, i) => `<li style="--c:${avatarColor(m)};--i:${i}"><a href="/__start?as=${encodeURIComponent(m.key)}"><i aria-hidden="true">${escHtml([...m.name][0] || "")}</i>${escHtml(m.name)}</a></li>`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="robots" content="noindex"><meta name="theme-color" content="#000000"><title>Receipts: play along</title>
<style>*{box-sizing:border-box}html{background:#000;-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100svh;display:flex;flex-direction:column;justify-content:center;padding:calc(env(safe-area-inset-top) + 22px) 18px calc(env(safe-area-inset-bottom) + 20px);font:400 17px/1.35 'Archivo',-apple-system,BlinkMacSystemFont,Roboto,system-ui,sans-serif;color:#f6f8fa;-webkit-font-smoothing:antialiased;background:radial-gradient(130% 46% at 50% 108%,rgba(61,220,106,.26),rgba(61,220,106,0) 72%) #000 no-repeat}
main{width:100%;max-width:440px;margin:0 auto}
.mk{display:flex;align-items:center;gap:8px;font-weight:650;letter-spacing:-.01em}.mk svg{width:19px;height:24px}
h1{margin:16px 0 10px;white-space:nowrap;font:italic 800 min(62px,16vw)/.95 'Archivo','Avenir Next Condensed','Roboto Condensed','Arial Narrow',system-ui,sans-serif;font-stretch:75%;letter-spacing:-.022em}
p{margin:0;color:#aab2bd;text-wrap:balance}
ul{list-style:none;margin:22px 0 18px;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:9px}
li{animation:in .5s cubic-bezier(.16,.84,.24,1) both;animation-delay:calc(var(--i)*28ms)}@keyframes in{from{opacity:0;transform:translateY(18px)}}
a{display:flex;flex-direction:column;align-items:center;gap:8px;padding:13px 4px 11px;border-radius:18px;background:#14181e;color:#f6f8fa;text-decoration:none;font-weight:600;letter-spacing:-.01em;-webkit-tap-highlight-color:transparent;transition:background .12s,transform .12s}
a i{width:50px;height:50px;border-radius:50%;display:grid;place-items:center;background:var(--c);color:#06080a;font:italic 800 29px/1 'Archivo','Avenir Next Condensed','Roboto Condensed','Arial Narrow',system-ui,sans-serif;font-stretch:75%;padding-right:2px}
a:active,a:focus-visible{background:var(--c);color:#06080a;transform:scale(.97);outline:0}a:active i,a:focus-visible i{background:#06080a;color:var(--c)}
@media(max-height:660px){h1{font-size:min(52px,14vw);margin-top:12px}ul{margin:14px 0 12px}a{padding:9px 4px 8px;gap:5px}a i{width:40px;height:40px;font-size:24px}}
@media(prefers-reduced-motion:reduce){li{animation:none}}</style>
<main><div class="mk"><svg viewBox="4 2 16 20" aria-hidden="true"><path fill="#3ddc6a" d="M5 2.5h14v19l-2.4-1.7-2.4 1.7-2.2-1.7-2.2 1.7-2.4-1.7L5 21.5z"/><path fill="none" stroke="#000" stroke-width="1.6" stroke-linecap="round" d="M8.5 8h7M8.5 11.5h7M8.5 15h4.5"/></svg>Receipts</div>
<h1>Who are you?</h1><p>Choose a name. Your answers are counted under it.</p>
<ul>${others.map(tile).join("")}</ul><p>${escHtml(owner.name)} isn't listed: that phone is on the big screen.</p></main></html>`;
}
/* Why an audience device may not open this page (a sentence), or null. */
export function audiencePageRefusal(url, fam) {
  const owner = fam.party.owner;
  if (url.searchParams.has("join")) return "Joining a party isn't part of following along.";
  const p = (emulatorPath(url.pathname) || "/__start").replace(/\/+$/, ""); // decoded, as the phone server reads it
  if (p !== "/__start") return null;
  if (url.searchParams.has("fresh") || url.searchParams.has("next")) return "Starting as someone new isn't part of following along.";
  const as = String(url.searchParams.get("as") || "").trim().toLowerCase();
  if (!as || as === owner) return `${(memberByKey(fam, owner) || { name: "The owner" }).name} is the one on stage. Pick someone else in the family.`;
  if (!memberByKey(fam, as)) return "Pick someone in the family.";
  return null;
}
/* ---- the audience's filters (an allow-list: what the app itself sends, judged the way the emulators read it)
   - The path is decoded once, as the emulators decode it ("/%65mulator/..." IS "/emulator/..."), and only exact app
     addresses pass: Firestore's WebChannel (Listen and Write), REST reads, CORS preflights; Auth's sign-in, lookup and
     token refresh, plain GETs. Anything odd (a bad or double escape, dot or empty segments, an absolute request target,
     a method override, an encoded body) is refused.
   - Tokens are read wherever the SDK puts them: the Authorization header, the WebChannel's $httpHeaders query parameter
     and, with encodeInitMessageHeaders (what the SDK really does), the headers= field of the channel's first POST body.
     Every token found must be an ID token of a family member other than the owner (all of its uid claims).
   - A WebChannel body is parsed, not pattern-matched: only count, ofs, headers and req<N>___data__ (JSON) may be in it,
     each once. On the Write stream every write is read from that JSON (an escaped "projects\/..." is the same name), and
     the body that goes on to the emulator is built again from what was checked (so a repeated JSON key can't say one
     thing here and another to the emulator). */
/* The path an emulator acts on (decoded once), or null when it is odd. */
export function emulatorPath(url) {
  const raw = String(url == null ? "/" : url).split("?")[0];
  if (!raw.startsWith("/")) return null; // absolute-form ("http://x/emulator/...") or "*"
  let p;
  try { p = decodeURIComponent(raw); } catch { return null; }
  if (/%[0-9a-f]{2}/i.test(p) || /[\\\x00-\x1f\x7f]/.test(p) || /\/\/|\/\.\.?(?:\/|$)/.test(p)) return null;
  return p;
}
const queryOf = (req) => { const u = String(req.url || ""), i = u.indexOf("?"); return new URLSearchParams(i < 0 ? "" : u.slice(i + 1)); };
/* "Name:Value\r\n" lines (WebChannel's $httpHeaders and headers=) -> the Authorization values */
function authorizationLines(text) {
  return String(text || "").split(/\r\n|\r|\n/).flatMap((l) => { const i = l.indexOf(":"); return i > 0 && l.slice(0, i).trim().toLowerCase() === "authorization" ? [l.slice(i + 1)] : []; });
}
const tokenOf = (v) => { const s = String(v == null ? "" : v).trim(); if (!s) return null; const m = /^bearer\s+(\S+)$/i.exec(s); return m ? m[1] : s; };
/* Every token in a request: the Authorization header, $httpHeaders in the query, and the headers= field of a WebChannel
   body (form: channelForm(body)). A value that isn't "Bearer <token>" counts as a token as it is (and fails the checks). */
function bearerTokens(req, form = null) {
  const vals = [];
  if (req.headers && req.headers.authorization != null) vals.push(req.headers.authorization);
  for (const [k, v] of queryOf(req)) if (k.toLowerCase() === "$httpheaders") vals.push(...authorizationLines(v));
  if (form) for (const h of form.headers) vals.push(...authorizationLines(h));
  return vals.map(tokenOf).filter((t) => t !== null);
}
const jwtClaims = (token) => {
  const parts = String(token || "").split(".");
  if (parts.length < 2) return null;
  try { const j = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8")); return j && typeof j === "object" ? j : null; } catch { return null; }
};
/* Whose ID token this is (the emulators don't sign theirs; a token that isn't a JWT is null). */
export function tokenUid(token) {
  const j = jwtClaims(token);
  return j ? String(j.user_id || j.sub || "") || null : null;
}
/* A family member's own token: at least one uid claim, and every uid claim (user_id, sub) one of uids. */
export function tokenIsFamily(token, uids) {
  const j = jwtClaims(token);
  if (!j) return false;
  const ids = ["user_id", "sub"].filter((k) => j[k] != null).map((k) => String(j[k]));
  return ids.length > 0 && ids.every((id) => uids.has(id));
}
/* An audience device's request to the Auth emulator: why it is refused, or null. `email` is the sign-in's email (only for
   accounts:signInWithPassword). Only what following along needs: signing in as a family member other than the owner
   (start.html), looking the account up, refreshing the token. */
export function audienceAuthRefusal(req, { emails, email = null }) {
  const method = String(req.method || "GET").toUpperCase(), p = emulatorPath(req.url);
  if (p === null) return "an address the app never uses";
  if (method === "OPTIONS") return null; // CORS preflight
  if (/^\/emulator(\/|$)/i.test(p)) return "emulator admin routes";
  if (bearerTokens(req).some((t) => /^owner$/i.test(t))) return "the admin token";
  if (/\/v1\/projects(\/|$)/i.test(p)) return "admin routes";
  if (["x-http-method-override", "x-http-method", "x-method-override"].some((h) => req.headers && h in req.headers)) return "a method override";
  if (method === "GET" || method === "HEAD") return null;
  if (method !== "POST") return "this account operation";
  if (/^\/identitytoolkit\.googleapis\.com\/v1\/accounts:signInWithPassword$/.test(p)) return email && emails.has(String(email).trim().toLowerCase()) ? null : "signing in as someone other than a family member (the owner is on stage)";
  if (["/identitytoolkit.googleapis.com/v1/accounts:lookup", "/identitytoolkit.googleapis.com/v1/accounts:createAuthUri", "/securetoken.googleapis.com/v1/token"].includes(p)) return null;
  return "this account operation";
}
/* Is this Firestore request a write? (The WebChannel Write stream, a REST commit/batchWrite, or a REST change to a document.)
   "body": the written documents are in the body; "url": in the address. (The audience may write only on the stream.) */
export function firestoreWriteKind(req) {
  const method = String(req.method || "GET").toUpperCase(), p = emulatorPath(req.url) || "";
  if (method === "POST" && /^\/google\.firestore\.v1\.Firestore\/Write\/channel$/.test(p)) return "body";
  if (method === "POST" && /\/documents(\/[^:]*)?:(commit|batchWrite)$/.test(p)) return "body";
  const m = /^\/v1\/projects\/[^/]+\/databases\/[^/]+\/documents\/(.+)$/.exec(p);
  if (m && (method === "PATCH" || method === "DELETE" || (method === "POST" && !m[1].includes(":")))) return "url";
  return null;
}
/* A WebChannel POST body, parsed: {parts: [{raw} | {key, msg, raw}], headers: [text], data: [{key, msg, raw}]}, or null when
   it has anything the SDK never sends (another key, a repeated key, a bad escape, data that isn't a JSON object). */
export function channelForm(body) {
  const text = Buffer.isBuffer(body) ? body.toString("utf8") : String(body == null ? "" : body);
  const out = { parts: [], headers: [], data: [] };
  const seen = new Set();
  for (const raw of text.split("&")) {
    if (!raw) continue;
    const eq = raw.indexOf("=");
    if (eq < 0) return null;
    let key, value;
    try { key = decodeURIComponent(raw.slice(0, eq).replace(/\+/g, " ")); value = decodeURIComponent(raw.slice(eq + 1).replace(/\+/g, " ")); } catch { return null; }
    if (seen.has(key)) return null;
    seen.add(key);
    if (key === "count" || key === "ofs") { if (!/^\d{1,9}$/.test(value)) return null; out.parts.push({ raw }); continue; }
    if (key === "headers") { out.headers.push(value); out.parts.push({ raw }); continue; }
    if (!/^req\d{1,9}___data__$/.test(key)) return null;
    let msg;
    try { msg = JSON.parse(value); } catch { return null; }
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return null;
    const d = { key, msg, raw };
    out.data.push(d); out.parts.push(d);
  }
  return out;
}
/* One write of a WriteRequest: {op, name} (update.name, delete, verify or transform.document), or null when it isn't one
   the SDK would send (no operation, two of them, an unknown key, a name that isn't a string). */
const WRITE_OPS = ["update", "delete", "verify", "transform"];
const WRITE_KEYS = new Set([...WRITE_OPS, "updateMask", "updateTransforms", "currentDocument"]);
function writeTarget(w) {
  if (!w || typeof w !== "object" || Array.isArray(w) || Object.keys(w).some((k) => !WRITE_KEYS.has(k))) return null;
  const ops = WRITE_OPS.filter((k) => w[k] !== undefined);
  if (ops.length !== 1) return null;
  const op = ops[0];
  const name = op === "update" ? w.update && w.update.name : op === "transform" ? w.transform && w.transform.document : w[op];
  return typeof name === "string" ? { op, name } : null;
}
const DOC_NAME = /^(projects\/[^/]+\/databases\/[^/]+\/documents\/)(.+)$/;
/* The documents a write names (paths below documents/), from its body (the WebChannel's req<N>___data__, or REST JSON) or
   its address. A write that names nothing readable is listed as "?". */
export function firestoreWrittenDocs(req, body) {
  const kind = firestoreWriteKind(req);
  if (kind === "url") { const d = /\/documents\/(.+)$/.exec(emulatorPath(req.url))[1]; return [String(req.method).toUpperCase() === "POST" ? d + "/(new)" : d]; }
  let msgs = [];
  if (isWriteChannel(req)) { const f = channelForm(body); if (!f) return ["?"]; msgs = f.data.map((d) => d.msg); }
  else { try { msgs = [JSON.parse(body ? body.toString("utf8") : "{}")]; } catch { return ["?"]; } }
  const out = [];
  for (const m of msgs) {
    if (!m || m.writes === undefined) continue;
    if (!Array.isArray(m.writes)) { out.push("?"); continue; }
    for (const w of m.writes) { const t = writeTarget(w), d = t && DOC_NAME.exec(t.name); out.push(d ? d[2] : "?"); }
  }
  return out;
}
/* What an audience phone may write: reactions and comments (the fun part), its own party list, blocks, reports and the app's
   own diagnostics. Never a post or a photo, a ballot or a vote, a void, a member or the party itself: the show's points and
   vote (the script's) depend on those. */
export function audienceMayWrite(doc, uids) {
  const d = String(doc || "");
  if (/^parties\/[^/]+\/(reactions|comments)\/[^/]+$/.test(d) || /^(reports|telemetry)\/[^/]+$/.test(d)) return true;
  const own = /^users\/([^/]+)\/parties\/[^/]+$/.exec(d) || /^(?:blocks|telemetry_state)\/([^/]+)$/.exec(d);
  return !!own && uids.has(own[1]);
}
const isWriteChannel = (req) => String(req.method || "").toUpperCase() === "POST" && emulatorPath(req.url) === "/google.firestore.v1.Firestore/Write/channel";
const REFUSED = "audience-refused"; // no rule matches it: the emulator's own rules answer PERMISSION_DENIED
/* The WebChannel Write stream carries every write of a phone, in order: a 403 on it would jam that phone's later writes (the
   SDK retries the refused one for ever, its reactions queue behind it). So a write the audience may not make goes on to the
   emulator aimed at audience-refused/<its path> instead: the emulator's rules refuse it (PERMISSION_DENIED), the SDK drops it
   (the app undoes it and says it couldn't save) and the stream goes on. Every data field is written again from the JSON
   that was checked. Returns the new body, or null when it comes out the same as it went in. onWrite(write, doc): told of
   every write it lets through (the follow-along room counts the reactions and comments). */
export function audienceWriteRewrite(req, body, { uids, project = PROJECT, onWrite = null }) {
  if (!isWriteChannel(req) || !body || !body.length) return null;
  const form = channelForm(body);
  if (!form) return null; // audienceFirestoreRefusal refuses it first
  const fix = (w) => {
    const t = writeTarget(w), m = t && DOC_NAME.exec(t.name);
    if (m && audienceMayWrite(m[2], uids)) { if (onWrite) { try { onWrite(w, m[2]); } catch {} } return w; }
    const name = (m ? m[1] : `projects/${project}/databases/(default)/documents/`) + REFUSED + "/" + (m ? m[2] : "write").replace(/\//g, "~").slice(0, 900);
    if (!t) return { update: { name, fields: {} } };
    if (t.op === "update") return { ...w, update: { ...w.update, name } };
    if (t.op === "transform") return { ...w, transform: { ...w.transform, document: name } };
    return { ...w, [t.op]: name };
  };
  const out = form.parts.map((part) => {
    if (!part.msg) return part.raw;
    const msg = Array.isArray(part.msg.writes) ? { ...part.msg, writes: part.msg.writes.map(fix) } : part.msg;
    return part.key + "=" + encodeURIComponent(JSON.stringify(msg));
  }).join("&");
  return out === body.toString("utf8") ? null : Buffer.from(out);
}
/* Which audience Firestore requests the filter reads the body of: every WebChannel POST (its tokens and its writes). */
export const firestoreNeedsBody = (req) => String(req.method || "").toUpperCase() === "POST" && FS_CHANNEL.test(emulatorPath(req.url) || "");
/* An audience device's request to the Firestore emulator: why it is refused, or null. body: a WebChannel POST's (needBody). */
const FS_CHANNEL = /^\/google\.firestore\.v1\.Firestore\/(Listen|Write)\/channel$/;
const FS_REST = /^\/v1\/projects\/[^/]+\/databases\/[^/]+\/documents(?:\/[^:]+)?(?::([A-Za-z]+))?$/;
const FS_REST_READS = ["runQuery", "runAggregationQuery", "batchGet", "listCollectionIds"];
export function audienceFirestoreRefusal(req, { uids, body = null }) {
  const method = String(req.method || "GET").toUpperCase(), p = emulatorPath(req.url);
  const never = "a request the app never makes";
  if (p === null) return "an address the app never uses";
  if (/^\/emulator(\/|$)/i.test(p)) return "emulator admin routes";
  for (const k of queryOf(req).keys()) if ((k.startsWith("$") && k.toLowerCase() !== "$httpheaders") || /^req\d*_/i.test(k)) return never;
  const h = req.headers || {};
  if (["x-http-method-override", "x-http-method", "x-method-override"].some((x) => x in h)) return "a method override";
  if (h["content-encoding"] && !/^\s*identity\s*$/i.test(h["content-encoding"])) return "an encoded body";
  const channel = FS_CHANNEL.exec(p), rest = channel ? null : FS_REST.exec(p);
  if (!channel && !rest) return "an address the app never uses";
  if (method === "OPTIONS") return null; // CORS preflight: no token, nothing written
  let form = null;
  if (channel) {
    if (method === "POST") { form = channelForm(body); if (!form) return never; }
    else if (method !== "GET" && method !== "HEAD") return never;
  } else {
    const read = ((method === "GET" || method === "HEAD") && !rest[1]) || (method === "POST" && FS_REST_READS.includes(rest[1]));
    if (!read) return "writing over REST (posts, votes and voids are the show's; reactions and comments go through the app)";
  }
  for (const t of bearerTokens(req, form)) {
    if (/^owner$/i.test(t)) return "the admin token";
    if (!tokenIsFamily(t, uids)) return "a sign-in that isn't one of the family's (the owner is on stage)";
  }
  if (form && channel[1] === "Write") for (const d of form.data) if (d.msg.writes !== undefined && !Array.isArray(d.msg.writes)) return never;
  return null;
}
/* ---- follow along (the audience's second screen; see FOLLOW ALONG above) */
export const FOLLOW_COOKIE = "receipts_demo_follow"; // who this browser follows as (a family member's key; not a secret)
export const FOLLOW_TAG = '<script src="/__follow.js"></script>';
export const SIGNIN_TAG = '<script src="/__follow/signin.js"></script>';
const DARK_TAG = "<style>@keyframes demo-dark{0%,99%{background:#06080b}}body{animation:demo-dark 1.5s}</style>"; // the film is dark: no white page before its first question
export const FOLLOW_LIMITS = { perDevice: 2, perAddress: 8, total: 40 }; // open streams per device and per address (devices per address too), and in all
export const DEVICE_COOKIE = "receipts_demo_device"; // which phone this is in the room's score (random; phones can share an address)
export const PLAY_LIMITS = { body: 1024, perSecond: 12, burst: 24 }; // POST /__follow/play: bytes; requests per device (an address with several: four times as many)
export const PLAY_GAP_MS = 125; // "room" and "me" events: at most 8 a second each
const DEVICE_GONE_MS = 5000; //    a phone without a stream for this long has left the room
const DEVICE_FORGET_MS = 10 * 60000; // and after this long its place at its address is free again
export const FOLLOW_PING_MS = 15000; // a ": ping" comment on every stream (keeps Wi-Fi routers and phones from idling it out)
const FOLLOW_TITLE_KINDS = ["card", "logo", "chapter"]; // the film's titles a phone shows (a lower third is the stage's)
/* The app's page for the audience: the phone's layer first (it has the film's question on screen while the app is still on its
   way), then who this is (signInScript()), then the app. The fonts' stylesheet comes from the internet and would hold the first
   picture up: the sign-in script asks for it afterwards. */
export function audiencePage(html) {
  let text = String(html);
  if (text.includes(FOLLOW_TAG) || !/<body[^>]*>/i.test(text)) return text;
  text = text.replace(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com[^>]*>\n?/, "");
  return text.replace(/<body[^>]*>/i, (b) => `${DARK_TAG}\n${b}\n${FOLLOW_TAG}\n${SIGNIN_TAG}`);
}
/* The audience's rewrite: the phone rewrite (base), then the two scripts on the app's own page: index.html and the
   address-without-extension fallback, judged on the path as the phone server reads it (decoded once). Not the sign-in
   helper (/__start), not another page (404.html, privacy.html, ...), never JavaScript. */
export function followRewriter(base) {
  return (text, p) => {
    const out = base ? base(text, p) : text;
    const d = emulatorPath(p);
    if (d === null || /^\/__start\/?$/.test(d)) return out;
    return d === "/index.html" || !path.extname(d) ? audiencePage(out) : out;
  };
}
/* GET /__follow/signin.js: what the sign-in helper (start.html) does, without a page of its own. It runs before the app: this
   browser's demo state for the party is reset when it is a new person here, the same keys as in start.html; once the app has
   started Firebase, it signs in as that person (or out of the last one first), and the app opens the party by itself. who:
   {uid, email, password, code, actseenAt}. Runs in the phone's browser, so plain old JavaScript. */
export function signInScript(who, fonts) {
  const run = function (me, css) {
    var get = function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set = function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} };
    if (get("demo:as") !== me.uid) { // someone else, or nobody, was here
      try {
        for (var i = localStorage.length - 1; i >= 0; i--) {
          var k = localStorage.key(i) || "";
          if (k === "rcpt:storyseen:" + me.code || k === "rcpt:seen:" + me.code || k.indexOf("rcpt:nudge:" + me.code + ":") === 0 || k.indexOf("rcpt:draft:") === 0 ||
              k === "rcpt:invite" || k === "rcpt:invite-from" || k === "rcpt:parties:" + me.uid || k === "rcpt:parties") localStorage.removeItem(k);
        }
      } catch (e) {}
      set("rcpt:welcomed:" + me.code, "1"); set("rcpt:lastParty:" + me.uid, me.code); set("rcpt:lastParty", me.code); set("rcpt:actseen:" + me.code, String(me.actseenAt));
      set("demo:as", me.uid);
    }
    var tries = 0, left = 1200;
    function signIn(auth) {
      auth.signInWithEmailAndPassword(me.email, me.password).catch(function (e) { // a reset is wiping the accounts, the Wi-Fi blinked
        if (++tries < 12) setTimeout(function () { signIn(auth); }, 500 * tries); else if (window.console) console.warn("sign-in: " + (e && e.message));
      });
    }
    var look = setInterval(function () {
      var fb = window.firebase;
      if (!fb || !fb.apps || !fb.apps.length) { if (--left < 0) clearInterval(look); return; }
      clearInterval(look);
      var auth = fb.auth(), stop = auth.onAuthStateChanged(function (u) {
        stop();
        if (u && u.uid === me.uid) return;
        if (u) auth.signOut().then(function () { signIn(auth); }, function () { signIn(auth); }); else signIn(auth);
      });
    }, 25);
    if (css) document.addEventListener("DOMContentLoaded", function () { var l = document.createElement("link"); l.rel = "stylesheet"; l.href = css; document.head.appendChild(l); });
  };
  return `"use strict";\n(${run})(${JSON.stringify(who).replace(/</g, "\\u003c")}, ${JSON.stringify(fonts || "")});\n`;
}
/* the app's own fonts stylesheet (index.html), for after the first picture */
const fontsOf = (html) => (/<link rel="stylesheet" href="(https:\/\/fonts\.googleapis\.com[^"]*)"/.exec(String(html)) || [, ""])[1].replace(/&amp;/g, "&");
/* The ids of the show's steps in the player's order (scripts/demo/stage-player.js buildShow: `{ id: "title", at: 0, ...`). */
export function showStepIds(playerSrc) {
  return [...String(playerSrc || "").matchAll(/\{\s*id:\s*"([A-Za-z0-9_-]+)",\s*at:\s*\d/g)].map((m) => m[1]);
}
/* GET /__follow/cues.json without "me": the film's public cues (ad-copy.json), one entry per step of the show, in the
   order the player plays them (index = the step the stage reports); a step the film says nothing about has empty lists.
   Only the titles a phone shows (card, logo, chapter) and the phone cues, as they are in the file (a time can be a number,
   "cue", "tap:..." or "room:...", a text can be {by, is} with {tokens}: the phone resolves them), and the questions' words
   (without the right answer); nothing else of it. */
export function followCues({ copyFile = PATHS.adCopy, playerFile = PATHS.player, familyFile = PATHS.family } = {}) {
  const copy = JSON.parse(readFileSync(copyFile, "utf8"));
  const steps = copy && copy.steps && typeof copy.steps === "object" && !Array.isArray(copy.steps) ? copy.steps : {};
  let order = showStepIds(safeRead(playerFile));
  if (!order.length) order = Object.keys(steps); // the player's source changed shape: the film's own order (also the show's)
  const own = (id) => (Object.prototype.hasOwnProperty.call(steps, id) && steps[id] && typeof steps[id] === "object" ? steps[id] : {});
  return {
    version: 1,
    steps: order.map((id, index) => {
      const s = own(id);
      return {
        id, index,
        titles: (Array.isArray(s.titles) ? s.titles : []).filter((t) => t && typeof t === "object" && FOLLOW_TITLE_KINDS.includes(t.kind)),
        phone: Array.isArray(s.phone) ? s.phone : [],
      };
    }),
    room: { questions: followQuestions(copy, familyFile), last: Object.fromEntries(["title", "sub", "button", "others"].map((k) => [k, String((copy.room && copy.room.last && copy.room.last[k]) || "")])) },
  };
}
/* the questions as a phone may know them beforehand: the words and the options (the ballot's from family.json) */
function followQuestions(copy, familyFile) {
  let fam = null;
  try { fam = JSON.parse(readFileSync(familyFile, "utf8")); } catch {}
  const { questions, penaltyOptions } = roomSetup(copy, fam), out = {};
  for (const [id, q] of Object.entries(questions)) {
    if (!q || typeof q !== "object") continue;
    const options = q.from === "currentVote" ? penaltyOptions : Array.isArray(q.options) ? q.options : [];
    out[id] = {
      kind: q.kind === "taps" ? "taps" : "pick", title: String(q.title || ""), sub: String(q.sub || ""), ...(q.photo ? { photo: String(q.photo) } : {}), ...(q.react === true ? { react: true } : {}),
      ...Object.fromEntries(["done", "hold", "made", "short"].filter((k) => typeof q[k] === "string" && q[k]).map((k) => [k, q[k]])),
      options: options.map((o) => ({ key: String(o.key), text: String(o.text), ...(o.short ? { short: String(o.short) } : {}) })),
    };
  }
  return out;
}
/* What an audience write the gateway let through adds to the room: "reaction" (a reaction set: an update that carries a
   value; taking one back carries none), "comment" (a comment appended: arrayUnion), or null. */
const hasValue = (v) => !!v && typeof v === "object" && !Array.isArray(v) && (v.mapValue ? Object.values((v.mapValue && v.mapValue.fields) || {}).some(hasValue) : Object.keys(v).length > 0);
export function audienceWriteKind(w, doc) {
  const t = writeTarget(w), d = String(doc || "");
  if (!t) return null;
  if (/^parties\/[^/]+\/reactions\/[^/]+$/.test(d)) {
    const f = t.op === "update" && w.update.fields;
    return f && typeof f === "object" && Object.values(f).some(hasValue) ? "reaction" : null;
  }
  if (/^parties\/[^/]+\/comments\/[^/]+$/.test(d)) {
    const tr = t.op === "update" ? w.updateTransforms : t.op === "transform" ? w.transform.fieldTransforms : null;
    return Array.isArray(tr) && tr.some((x) => x && typeof x === "object" && x.appendMissingElements) ? "comment" : null;
  }
  return null;
}
/* The same person's same emoji on the same post is one reaction, however often it is tapped on and off (the app's value is
   only its time); a comment is its own words and id. */
function audienceWriteKey(kind, w, doc) {
  if (kind === "reaction") {
    const what = Object.entries(w.update.fields).filter(([, v]) => hasValue(v)).map(([uid, v]) => [uid, v.mapValue ? Object.keys(v.mapValue.fields || {}).sort() : []]);
    return `${kind}|${doc}|${JSON.stringify(what)}`;
  }
  return `${kind}|${doc}|${JSON.stringify(w.updateTransforms || (w.transform && w.transform.fieldTransforms))}`;
}
/* The follow-along hub of one gateway: the show as the phones see it, the open streams, the room's counts.
   getShow() (may be async): {player, generation, boot} (the stage server's stageState()), or null (no stage). It is asked
   every pollMs while a stream is open (every idlePollMs otherwise, so a new run still resets the counts). A run starts with
   a new gen (boot + generation), the player going into "resetting" (Play; not a resume) or "playing" after idle/done.
   play: the interactive ad's room (room.mjs), or null. The devices: dev = {id (the cookie), ip, key, name}; mayHold(ip)
   -> how many devices and streams an address may have. */
export function createFollowHub({ getShow = null, limits = FOLLOW_LIMITS, pollMs = 150, idlePollMs = 1000, pingMs = FOLLOW_PING_MS, play = null, playGapMs = PLAY_GAP_MS, goneMs = DEVICE_GONE_MS, mayHold = () => limits.perAddress || limits.total } = {}) {
  const streams = new Set(), perDevice = new Map(), perAddress = new Map();
  const devices = new Map(); // device id -> {id, ip, key, name, open: its streams, left: the timer that says it's gone, at}
  const live = { key: null, gen: null, state: "idle", report: null, step: null, stepAtMs: null, polledAt: 0 };
  const counts = { reactions: 0, comments: 0, seen: new Set() };
  let timer = null, pinger = null, polling = null, stopped = false;
  const int = (v) => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.round(Number(v))));
  const text = (v, n) => (v === null || v === undefined || v === "" ? null : String(v).slice(0, n));
  const room = () => ({ following: streams.size, reactions: counts.reactions, comments: counts.comments });
  const newRun = () => { counts.reactions = 0; counts.comments = 0; counts.seen.clear(); };
  const message = () => {
    const r = live.report;
    return {
      state: live.state, step: r ? r.step : null, total: r ? r.total : null, scene: r ? r.scene : null, beat: r ? r.beat : null,
      label: r ? r.label : null, elapsedMs: r ? r.elapsedMs : null, stepAtMs: live.stepAtMs, at: r ? r.at : null,
      now: Date.now(), gen: live.gen || 0, room: room(),
    };
  };
  const frame = (m) => `event: show\ndata: ${JSON.stringify(m)}\n\n`;
  const less = (map, k) => { const n = (map.get(k) || 1) - 1; if (n > 0) map.set(k, n); else map.delete(k); };
  const drop = (st) => {
    if (!streams.delete(st)) return;
    less(perDevice, st.who); less(perAddress, st.ip);
    const d = st.dev && devices.get(st.dev);
    if (!d || --d.open > 0) return;
    if (stopped) { if (play) play.gone(d.id); return; }
    if (play) play.up(d.id, false); // nothing reaches it right now
    clearTimeout(d.left);
    d.left = setTimeout(() => { if (!d.open && play) play.gone(d.id); }, goneMs); // a phone that comes right back never left
    d.left.unref();
  };
  /* ---- the room (the interactive ad): the devices, what they send, what they see */
  /* this device, known from now on; null when its address has too many already (one that has been away for long makes room) */
  function device(dev) {
    let d = devices.get(dev.id);
    if (!d) {
      const there = [...devices.values()].filter((x) => x.ip === dev.ip);
      if (there.length >= mayHold(dev.ip)) {
        const old = there.filter((x) => !x.open && Date.now() - x.at > DEVICE_FORGET_MS).sort((a, b) => a.at - b.at)[0];
        if (!old) return null;
        devices.delete(old.id);
      }
      devices.set(dev.id, (d = { id: dev.id, ip: dev.ip, open: 0, left: null, at: 0 }));
    }
    Object.assign(d, { ip: dev.ip, key: dev.key || null, name: dev.name || null, at: Date.now() });
    return d;
  }
  /* POST /__follow/play: -> {ok, me}, or null (too many devices at this address) */
  function playDo(dev, b) {
    const d = device(dev);
    if (!d || !play) return null;
    if (b.do === "here") { play.up(d.id, b.on && d.open > 0); return { ok: true, me: play.me(d.id) }; } // the page came to the front, or left it
    play.seen(d.id, { key: d.key, name: d.name });
    if (!d.open) { clearTimeout(d.left); d.left = setTimeout(() => { if (!d.open) play.gone(d.id); }, goneMs); d.left.unref(); } // between two streams
    const r = b.do === "tap" ? play.tap(d.id, b.n) : play.answer(d.id, b.id, b.key);
    return { ok: r.ok, me: play.me(d.id) };
  }
  const roomFrame = () => `event: room\ndata: ${JSON.stringify(play.view())}\n\n`;
  /* this device's own score, when it changed */
  const meFrame = (st) => {
    if (!st.dev) return "";
    const j = JSON.stringify(play.me(st.dev));
    if (j === st.me) return "";
    st.me = j;
    return `event: me\ndata: ${j}\n\n`;
  };
  const tellRoom = paced(() => { if (!streams.size || !play) return; const f = roomFrame(); for (const st of [...streams]) if (st.ready) write(st, f + meFrame(st)); }, playGapMs);
  const offPlay = play ? play.on(tellRoom) : null;
  const write = (st, chunk) => {
    const res = st.res;
    if (res.destroyed || res.writableEnded) return drop(st);
    if (res.writableLength > 256 * 1024) { drop(st); res.destroy(); return; } // a phone that stopped reading
    try { res.write(chunk); } catch { drop(st); res.destroy(); }
  };
  const broadcast = () => { if (!streams.size) return; const f = frame(message()); for (const st of [...streams]) if (st.ready) write(st, f); };
  /* one look at the stage's show: a change of state, step, label or gen goes to every stream at once */
  function observe(s) {
    const p = s && s.player && typeof s.player === "object" ? s.player : null;
    const gen = s && typeof s === "object" ? (Number(s.boot) || 0) + (Number(s.generation) || 0) : 0;
    const state = p && PLAYER_STATES.includes(p.state) ? p.state : "idle";
    const prev = live.state, genChanged = live.gen !== null && gen !== live.gen;
    const report = p ? { step: int(p.step), total: int(p.total), scene: text(p.scene, 40), beat: text(p.beat, 40), label: text(p.label, 200), elapsedMs: int(p.elapsedMs), at: int(p.at) } : null;
    // the player says step null while it gets ready (resetting) and when no run exists (total null), but the stage stores
    // a null as 0 (stage.mjs playerReport): no step then, not the title
    if (report && (state === "resetting" || report.total === 0)) report.step = null;
    if (live.gen === null || genChanged || (state === "resetting" && prev !== "resetting" && prev !== "paused") || (state === "playing" && (prev === "idle" || prev === "done"))) newRun();
    if (state === "idle" || state === "resetting" || genChanged) { live.step = null; live.stepAtMs = null; }
    if (state !== "idle" && state !== "resetting" && report && report.step !== null && report.step !== live.step) { live.step = report.step; live.stepAtMs = report.elapsedMs; }
    live.gen = gen; live.state = state; live.report = report;
    const key = JSON.stringify([state, report && report.step, report && report.label, gen]);
    if (key !== live.key) { live.key = key; broadcast(); }
  }
  function poll() {
    if (polling || stopped) return polling || Promise.resolve();
    live.polledAt = Date.now();
    polling = (async () => {
      let s;
      try { s = typeof getShow === "function" ? await getShow() : null; } catch { return; } // the stage didn't answer: as it was
      if (!stopped) observe(s || null);
    })().finally(() => { polling = null; });
    return polling;
  }
  function start() {
    if (timer || stopped) return;
    timer = setInterval(() => { if (streams.size || Date.now() - live.polledAt >= idlePollMs) poll(); }, pollMs);
    pinger = setInterval(() => { for (const st of [...streams]) if (st.ready) write(st, ": ping\n\n"); }, pingMs);
    timer.unref(); pinger.unref(); // never what keeps the demo's process up
    poll();
  }
  /* GET /__follow/stream: false when it is full (the caller answers 503). The first message is the show as it is now: one
     fresh look at the stage first (at most 300 ms), so a phone that joins mid-step starts from the right place. */
  function stream(req, res, ip, dev = null) {
    const who = dev ? dev.id : ip, n = perDevice.get(who) || 0, m = perAddress.get(ip) || 0;
    if (stopped || n >= limits.perDevice || m >= mayHold(ip) || streams.size >= limits.total) return false;
    const d = dev ? device(dev) : null;
    if (dev && !d) return false;
    const st = { res, ip, who, dev: d ? d.id : null, me: null, ready: false };
    streams.add(st); perDevice.set(who, n + 1); perAddress.set(ip, m + 1);
    if (d) { d.open++; clearTimeout(d.left); if (play) play.seen(d.id, { key: d.key, name: d.name }); }
    res.on("close", () => drop(st));
    res.on("error", () => drop(st));
    try { req.socket.setNoDelay(true); req.socket.setKeepAlive(true, 20000); } catch {}
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    const first = () => { if (st.ready || !streams.has(st)) return; st.ready = true; write(st, "retry: 3000\n" + frame(message()) + (play ? roomFrame() + meFrame(st) : "")); };
    const t = setTimeout(first, 300);
    t.unref();
    poll().then(() => { clearTimeout(t); first(); });
    return true;
  }
  function stop() {
    stopped = true;
    clearInterval(timer); clearInterval(pinger); timer = pinger = null;
    if (offPlay) offPlay();
    tellRoom.stop();
    for (const st of [...streams]) { drop(st); st.res.destroy(); }
    for (const d of devices.values()) { clearTimeout(d.left); if (play) play.gone(d.id); }
    devices.clear();
  }
  /* an audience write the gateway let through (audienceWriteRewrite onWrite); the same write sent again counts once */
  function countWrite(w, doc) {
    const kind = audienceWriteKind(w, doc);
    if (!kind) return null;
    const key = audienceWriteKey(kind, w, doc);
    if (counts.seen.has(key)) return null;
    if (counts.seen.size >= 20000) counts.seen.clear();
    counts.seen.add(key);
    counts[kind === "reaction" ? "reactions" : "comments"]++;
    if (play) play.count(kind);
    return kind;
  }
  const open = (id) => { const d = devices.get(id); return !!d && d.open > 0; }; // is this device's stream open
  return { start, stop, stream, open, poll, observe, countWrite, room, message, play: playDo, get streams() { return streams.size; } };
}
/* One gateway port to an emulator. A presenter's connection is a plain TCP pass-through (bytes in, bytes out, as --phone
   always was); an audience device's goes through a small HTTP proxy that asks refusal(req, body) about every request
   first (body: the request body, only when needBody(req) says so; at most maxBody bytes, 64 KB by default), then rewrite(req,
   body) (a new body, or null: as it was). Anyone else is dropped. */
export function createGatewayProxy(targetPort, { roleOf, refusal = null, rewrite = null, needBody = () => false, maxBody = 65536, host = HOST }) {
  const open = new Set();
  const track = (x) => { open.add(x); x.on("close", () => open.delete(x)); };
  const hop = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer", "proxy-authenticate", "proxy-authorization"]);
  const clean = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !hop.has(k.toLowerCase())));
  const filter = createServer((req, res) => {
    const deny = (why) => {
      const body = JSON.stringify({ error: { code: 403, message: "OPERATION_NOT_ALLOWED", status: "PERMISSION_DENIED", details: `Audience phones can't do this (${why}).` } });
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Access-Control-Allow-Origin": req.headers.origin || "*", Vary: "Origin" });
      res.end(body);
    };
    const forward = (body) => {
      const headers = clean(req.headers);
      if (body) headers["content-length"] = String(body.length);
      const up = httpRequest({ host, port: targetPort, method: req.method, path: req.url, headers, agent: false }, (ur) => {
        res.writeHead(ur.statusCode || 502, clean(ur.headers));
        ur.pipe(res);
      });
      up.on("error", () => { if (!res.headersSent) { res.writeHead(502, { "Content-Type": "text/plain" }); res.end("The emulator isn't answering\n"); } else res.destroy(); });
      res.on("close", () => { if (!res.writableFinished) up.destroy(); }); // the phone went away (a long poll): let go upstream
      if (body) up.end(body); else req.pipe(up);
    };
    let why;
    // a filter that throws refuses (never forwards what it couldn't judge)
    const judge = (body) => { try { return refusal(req, body); } catch { return "a request the gateway couldn't read"; } };
    if (!needBody(req)) { why = judge(null); return why ? (req.resume(), deny(why)) : forward(null); }
    const parts = []; let n = 0;
    req.on("data", (c) => { n += c.length; if (n > maxBody) { req.destroy(); return; } parts.push(c); });
    req.on("end", () => {
      const body = Buffer.concat(parts);
      if ((why = judge(body))) return deny(why);
      let out = body;
      if (rewrite) { try { out = rewrite(req, body) || body; } catch { return deny("a write the gateway couldn't read"); } }
      return forward(out);
    });
    req.on("error", () => res.destroy());
  });
  filter.requestTimeout = 0; filter.timeout = 0; filter.keepAliveTimeout = 65000; // Firestore holds its long polls open
  const s = net.createServer((client) => {
    const role = roleOf(client);
    if (!role) { client.destroy(); return; } // a device that never opened a link
    track(client);
    if (role === "presenter" || !refusal) {
      const up = net.connect({ host, port: targetPort });
      client.setNoDelay(true); up.setNoDelay(true);
      track(up);
      const done = () => { client.destroy(); up.destroy(); };
      for (const x of [client, up]) { x.on("error", done); x.on("close", done); }
      client.pipe(up); up.pipe(client);
      return;
    }
    client.on("error", () => client.destroy());
    filter.emit("connection", client);
  });
  s.closeAllConnections = () => { for (const x of open) x.destroy(); open.clear(); };
  return s;
}
/* startPhoneGateway: the three listeners. address: what the phones dial (the Mac's Wi-Fi address); bind: where to listen
   (default the same; the tests use 127.0.0.1). ports {app, firestore, auth}; targets {firestore, auth}: the emulators.
   token: the presenter's; audienceToken: the audience's (none = no audience link). Follow along: getShow() (the stage
   server's stageState(), see createFollowHub), followFile, cuesFile, playerFile (the files of the /__follow routes),
   followLimits {perDevice, perAddress, total}, followPollMs, followPingMs. The interactive ad: room (the stage server's, see
   room.mjs; none = the phones only follow), photos (stage.mjs createPhotoBook), goneMs, trustMac (false: the limits per address
   count for the Mac's own windows too). */
export async function startPhoneGateway({ address, bind = address, ports, targets, token, audienceToken = null, fam = null, siteDir = PATHS.site, familyFile = PATHS.family, startFile = PATHS.start, firebaseDir = PATHS.firebase, startOverrides = null, maxDevices = GATEWAY_LIMITS.presenter, maxAudience = GATEWAY_LIMITS.audience, onLetIn = () => {},
  getShow = null, followFile = PATHS.follow, cuesFile = PATHS.adCopy, playerFile = PATHS.player, followLimits = FOLLOW_LIMITS, followPollMs = 150, followPingMs = FOLLOW_PING_MS,
  room = null, photos = null, goneMs = DEVICE_GONE_MS, trustMac = true, awakeFile = PATHS.awake }) {
  if (!token || token.length < 16) throw new Error("the phone gateway needs a token");
  if (audienceToken !== null && (audienceToken.length < 16 || audienceToken === token)) throw new Error("the audience needs a token of its own");
  fam = fam || readFamily(familyFile);
  const allowed = new Set(), audience = new Set(); // the presenter's addresses, the audience's
  const roleOfIp = (ip) => (allowed.has(ip) ? "presenter" : audience.has(ip) ? "audience" : null);
  const letIn = (ip, role) => {
    if (role === "presenter") {
      if (allowed.has(ip)) return true;
      if (allowed.size >= maxDevices) return false;
      allowed.add(ip); audience.delete(ip); onLetIn(ip, role); return true;
    }
    if (allowed.has(ip) || audience.has(ip)) return true;
    if (audience.size >= maxAudience) return false;
    audience.add(ip); onLetIn(ip, role); return true;
  };
  const same = (t, want) => typeof t === "string" && !!want && t.length === want.length && timingSafeEqual(Buffer.from(t), Buffer.from(want));
  const cookieOf = (req, name) => {
    for (const part of String(req.headers.cookie || "").split(";")) {
      const i = part.indexOf("=");
      if (i > 0 && part.slice(0, i).trim() === name) { try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; } }
    }
    return null;
  };
  const cfg = siteFirebaseConfig(siteDir);
  const firebase = { ...cfg, emulator: { ...(cfg.emulator || {}), firestore: ports.firestore, auth: ports.auth } };
  const hostHeader = `${address}:${ports.app}`.toLowerCase();
  const serverOpts = { siteDir, familyFile, startFile, firebaseDir, firestorePort: ports.firestore, authPort: ports.auth, hosts: [hostHeader], rewrite: phoneRewriter(address), gzip: true };
  const inner = createDemoServer({ ...serverOpts, startOverrides: { ...(startOverrides || {}), firebase } });
  const ownerKey = fam.party.owner;
  const crowd = fam.members.filter((m) => m.key !== ownerKey);
  // the audience's app page carries the follow-along and sign-in scripts (the presenter's pages stay exactly as they were)
  const innerAudience = createDemoServer({ ...serverOpts, rewrite: followRewriter(serverOpts.rewrite) });
  const handle = inner.listeners("request")[0], handleAudience = innerAudience.listeners("request")[0];
  const crowdEmails = new Set(crowd.map((m) => emailOf(fam, m).toLowerCase())), crowdUids = new Set(crowd.map((m) => m.uid));
  const reply = (res, status, body, headers = {}) => {
    const head = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", ...headers };
    body = packed(res.req, head, body);
    res.writeHead(status, { "Content-Length": Buffer.byteLength(body), ...head });
    res.end(body);
  };
  const scan = (h) => phonePage("Receipts demo", `<h1>${h}</h1><p>Scan the QR code on the stage screen (or the one in the terminal on the Mac) with this phone's camera. The phone has to be on the same Wi-Fi as the Mac.</p>`);
  /* follow along: who each device follows as (a cookie of its own: dealt, or picked with "Change"), the hub, the routes */
  const onMac = (ip) => ip === address || /^127\.|^::1$/.test(ip);
  const mayHold = (ip) => (trustMac && onMac(ip) ? followLimits.total : followLimits.perAddress || followLimits.total);
  const hub = createFollowHub({ getShow, limits: followLimits, pollMs: followPollMs, pingMs: followPingMs, play: room, goneMs, mayHold });
  photos = photos || createPhotoBook({ familyFile });
  const deal = dealer(fam), dealt = new Map(); // audience device id -> {key, at}
  const plain = { "Content-Type": "text/plain; charset=utf-8" }, jsonType = { "Content-Type": "application/json; charset=utf-8" };
  const mayFollowAs = (key, role) => { const m = key ? memberByKey(fam, String(key).trim().toLowerCase()) : null; return m && (role === "presenter" || m.key !== ownerKey) ? m : null; };
  const meOf = (req, res, role) => { const m = mayFollowAs(cookieOf(req, FOLLOW_COOKIE), role) || mayFollowAs((dealt.get(res.device || deviceId(req)) || {}).key, role); return m ? { key: m.key, name: m.name } : null; };
  /* the device's own cookie: read, or made (never over another Set-Cookie of the same answer) */
  const addCookie = (res, c) => { const was = res.getHeader("Set-Cookie"); res.setHeader("Set-Cookie", [...(was === undefined ? [] : [].concat(was)), c]); };
  const lasting = (name, v) => `${name}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`; // Lax: a link opened from another app brings them too, so a second scan is the same phone
  const deviceId = (req) => { const v = cookieOf(req, DEVICE_COOKIE); return v && /^[A-Za-z0-9_-]{22}$/.test(v) ? v : null; };
  const newDeviceId = () => randomBytes(16).toString("base64url");
  const ensureDevice = (req, res) => { // res.device: the id this answer is giving it
    const id = deviceId(req) || res.device || newDeviceId();
    if (!deviceId(req) && !res.device) { res.device = id; addCookie(res, lasting(DEVICE_COOKIE, id)); }
    return id;
  };
  /* who an audience device is: what its cookie says, else the one dealt to it, now if it has to be */
  function seat(req, res) {
    const id = ensureDevice(req, res), t = Date.now();
    let me = meOf(req, res, "audience");
    if (!me) {
      const key = deal([...dealt].filter(([d, x]) => d !== id && (hub.open(d) || t - x.at < DEVICE_FORGET_MS)).map(([, x]) => x.key)), m = memberByKey(fam, key);
      me = { key, name: m.name };
      addCookie(res, lasting(FOLLOW_COOKIE, encodeURIComponent(key)));
    }
    if (dealt.size > 400) for (const [d, x] of dealt) if (!hub.open(d) && t - x.at > DEVICE_FORGET_MS) dealt.delete(d);
    dealt.set(id, { key: me.key, at: t });
    return { id, key: me.key, name: me.name };
  }
  const deviceOf = (req, res, ip) => ({ ...seat(req, res), ip });
  /* how often a device (and an address: four times that) may POST: a bucket that fills with PLAY_LIMITS.perSecond */
  const buckets = new Map();
  const mayPost = (who, k = 1) => {
    const t = performance.now();
    if (buckets.size > 500) for (const [id, b] of buckets) if (t - b.t > 60000) buckets.delete(id);
    const b = buckets.get(who) || { n: PLAY_LIMITS.burst * k, t };
    b.n = Math.min(PLAY_LIMITS.burst * k, b.n + ((t - b.t) / 1000) * PLAY_LIMITS.perSecond * k); b.t = t;
    buckets.set(who, b);
    if (b.n < 1) return false;
    b.n--; return true;
  };
  const noteStart = (req, res, url, role) => { // /__start: remember who this device is
    if (req.method !== "GET" && req.method !== "HEAD") return;
    const m = mayFollowAs(url.searchParams.get("as"), role);
    if (m && !url.searchParams.has("fresh")) {
      addCookie(res, lasting(FOLLOW_COOKIE, encodeURIComponent(m.key)));
      if (role === "audience") dealt.set(ensureDevice(req, res), { key: m.key, at: Date.now() });
    } else if (url.searchParams.has("fresh")) addCookie(res, `${FOLLOW_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`); // someone new (the presenter's): no one in the family
  };
  /* POST /__follow/play (see THE ROOM above) */
  const playRoute = (req, res, ip, role) => {
    const say = (status, obj, headers = {}) => { req.resume(); reply(res, status, JSON.stringify(obj) + "\n", { ...jsonType, ...headers }); };
    const no = (status, error, headers) => say(status, { ok: false, error }, headers);
    if (req.method !== "POST") return no(405, "POST only.", { Allow: "POST" });
    if (role !== "audience") return no(403, "Only the audience's phones play.");
    const site = req.headers["sec-fetch-site"], origin = req.headers.origin;
    if ((site && site !== "same-origin") || (origin && String(origin).toLowerCase() !== `http://${hostHeader}`)) return no(403, "Only the app's own page can do this.");
    if (!room) return no(404, "There is no room to play in.");
    const id = deviceId(req);
    if (!mayPost("ip " + ip, 4) || (id && !mayPost(id))) return no(429, "Too fast.", { "Retry-After": "1" });
    const big = () => no(413, "Too big.", { Connection: "close" });
    if (Number(req.headers["content-length"]) > PLAY_LIMITS.body) return big();
    const parts = []; let n = 0, over = false;
    req.on("data", (c) => { if (over) return; n += c.length; if (n > PLAY_LIMITS.body) { over = true; parts.length = 0; return big(); } parts.push(c); });
    req.on("end", () => {
      if (over) return;
      let b = null;
      try { b = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch {}
      const isTap = b && b.do === "tap" && Number.isInteger(b.n) && b.n > 0, isAnswer = b && b.do === "answer" && typeof b.id === "string" && typeof b.key === "string";
      if (!isTap && !isAnswer && !(b && b.do === "here" && typeof b.on === "boolean")) return no(400, "Send {do: \"answer\", id, key}, {do: \"tap\", n} or {do: \"here\", on}.");
      const r = hub.play(deviceOf(req, res, ip), b);
      return r ? say(200, r) : no(429, "Too many phones at this address.", { "Retry-After": "30" });
    });
    req.on("error", () => res.destroy());
  };
  /* a small clip, with the byte ranges Safari insists on (it asks for bytes 0-1 first) */
  const sendClip = (req, res, file) => {
    let clip;
    try { clip = readFileSync(file); } catch { return reply(res, 404, "Not found\n", plain); }
    const head = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes" }, m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || "").trim()), n = clip.length;
    if (!m || (!m[1] && !m[2])) return reply(res, 200, clip, head);
    const from = m[1] ? Number(m[1]) : Math.max(0, n - Number(m[2])), to = m[1] && m[2] ? Math.min(n - 1, Number(m[2])) : n - 1;
    if (from > to || from >= n) return reply(res, 416, "", { ...head, "Content-Range": `bytes */${n}` });
    return reply(res, 206, clip.subarray(from, to + 1), { ...head, "Content-Range": `bytes ${from}-${to}/${n}` });
  };
  const followRoute = (req, res, p, ip, role) => {
    if (p === "/__follow/play") return playRoute(req, res, ip, role);
    if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed\n", { ...plain, Allow: "GET, HEAD" });
    if (p === "/__follow.js") {
      let js;
      try { js = readFileSync(followFile); } catch { return reply(res, 404, "Not found\n", plain); }
      return reply(res, 200, js, { "Content-Type": "text/javascript; charset=utf-8" });
    }
    if (p === "/__follow/cues.json") {
      let cues;
      try { cues = followCues({ copyFile: cuesFile, playerFile, familyFile }); } catch { return reply(res, 500, JSON.stringify({ error: "The film's cues can't be read right now." }) + "\n", jsonType); }
      return reply(res, 200, JSON.stringify({ ...cues, me: role === "audience" ? (({ key, name }) => ({ key, name }))(seat(req, res)) : meOf(req, res, role) }) + "\n", jsonType);
    }
    if (p === "/__follow/stream") {
      if (req.method === "HEAD") return reply(res, 200, "", { "Content-Type": "text/event-stream; charset=utf-8" });
      if (!hub.stream(req, res, ip, role === "audience" ? deviceOf(req, res, ip) : null)) return reply(res, 503, "Too many live connections right now. Try again in a moment.\n", { ...plain, "Retry-After": "5" });
      return;
    }
    if (p === "/__follow/signin.js") {
      if (role !== "audience") return reply(res, 404, "Not found\n", plain);
      if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") return reply(res, 403, "Only the app's own page can do this.\n", plain); // it signs in: not for another page's <script>
      const m = memberByKey(fam, seat(req, res).key);
      return reply(res, 200, signInScript({ uid: m.uid, email: emailOf(fam, m), password: fam.login.password, code: fam.party.code, actseenAt: Date.now() + clockOffset - ACTSEEN_HOURS * 3600000 }, fontsOf(safeRead(path.join(siteDir, "index.html")))), { "Content-Type": "text/javascript; charset=utf-8" });
    }
    if (p === "/__follow/awake.mp4") return sendClip(req, res, awakeFile);
    if (p === "/__follow/photo/fake") {
      const jpeg = photos.fake();
      return jpeg ? reply(res, 200, req.method === "HEAD" ? "" : jpeg, { "Content-Type": "image/jpeg" }) : reply(res, 404, "Not found\n", plain);
    }
    return reply(res, 404, "Not found\n", plain);
  };
  const refused = (why) => phonePage("Receipts demo", `<h1>Not on an audience phone</h1><p>${escHtml(why)}</p><ul><li><a href="/__phone">Back to the family<span>pick someone</span></a></li></ul>`);
  const app = createServer((req, res) => {
    // only the literal address: a page on some other host name that resolves here (DNS rebinding) gets nothing
    if (String(req.headers.host || "").toLowerCase() !== hostHeader) return reply(res, 421, "Wrong address\n", { "Content-Type": "text/plain; charset=utf-8" });
    let url;
    try { url = new URL(req.url || "/", "http://phone"); } catch { return reply(res, 400, "Bad address\n", { "Content-Type": "text/plain; charset=utf-8" }); }
    const ip = ipOf(req.socket), t = url.searchParams.get("t"), a = url.searchParams.get("a");
    if (t !== null) {
      if (!same(t, token)) return reply(res, 401, scan("That link is out of date"));
      if (!letIn(ip, "presenter")) return reply(res, 403, scan("Too many phones already"));
      return reply(res, 302, "", { Location: "/__phone", "Set-Cookie": `${PHONE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=604800` });
    }
    if (a !== null) {
      if (!same(a, audienceToken)) return reply(res, 401, scan("That link is out of date"));
      if (!letIn(ip, "audience")) return reply(res, 403, scan("Too many phones already"));
      addCookie(res, lasting(AUDIENCE_COOKIE, audienceToken));
      if (roleOfIp(ip) === "audience") seat(req, res); // one of the family, from now on
      return reply(res, 302, "", { Location: roleOfIp(ip) === "audience" ? "/" : "/__phone" }); // straight to the first question
    }
    let role = roleOfIp(ip);
    if (role !== "presenter" && same(cookieOf(req, PHONE_COOKIE), token) && letIn(ip, "presenter")) role = "presenter";
    if (!role && same(cookieOf(req, AUDIENCE_COOKIE), audienceToken) && letIn(ip, "audience")) role = "audience";
    if (!role) return reply(res, 401, scan("Open the demo from the QR code"));
    // the path as the phone server will read it (decoded once): "/%5F%5Fstart" is "/__start"; a path that changes again
    // on a second decode, or has a bad escape, is refused
    const p = emulatorPath(url.pathname);
    if (p === null) return reply(res, 400, "Bad address\n", { "Content-Type": "text/plain; charset=utf-8" });
    if (p === "/__phone" || p === "/__phone/") {
      if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed\n", { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" });
      return reply(res, 200, role === "presenter" ? phoneChooser(fam) : audienceChooser(fam));
    }
    if (p === "/__follow.js" || p === "/__follow" || p.startsWith("/__follow/")) return followRoute(req, res, p, ip, role); // let-in devices only; read-only but for /__follow/play
    if (p.startsWith("/__") && p !== "/__start" && p !== "/__start/" && p !== "/__health") return reply(res, 404, "Not found\n", { "Content-Type": "text/plain; charset=utf-8" });
    const isStart = p === "/__start" || p === "/__start/";
    if (role === "audience") {
      const why = audiencePageRefusal(url, fam);
      if (why) return reply(res, 403, refused(why));
      if (isStart) { // "Change": the app's page signs in as that person (signInScript)
        if (req.method !== "GET" && req.method !== "HEAD") return reply(res, 405, "Method not allowed\n", { ...plain, Allow: "GET, HEAD" });
        noteStart(req, res, url, role);
        return reply(res, 302, "", { Location: "/" });
      }
      if (!path.extname(p) || p === "/index.html") seat(req, res); // a page (not its files, which load at the same time)
      return handleAudience(req, res);
    }
    if (isStart) noteStart(req, res, url, role);
    handle(req, res);
  });
  app.on("close", () => hub.stop());
  const isSignIn = (req) => String(req.method).toUpperCase() === "POST" && /\/v1\/accounts:signInWithPassword$/i.test(emulatorPath(req.url) || "");
  const roleOf = (sock) => roleOfIp(ipOf(sock));
  const firestore = createGatewayProxy(targets.firestore, {
    roleOf, needBody: firestoreNeedsBody, maxBody: 8 * 1024 * 1024, // every WebChannel POST is read (tokens, writes); a photo travels in its write
    refusal: (req, body) => audienceFirestoreRefusal(req, { uids: crowdUids, body }),
    rewrite: (req, body) => audienceWriteRewrite(req, body, { uids: crowdUids, onWrite: (w, doc) => hub.countWrite(w, doc) }), // the room counts what goes through
  });
  const auth = createGatewayProxy(targets.auth, {
    roleOf, needBody: isSignIn,
    refusal: (req, body) => {
      let email = null;
      if (body) { try { email = JSON.parse(body.toString("utf8")).email || null; } catch {} }
      return audienceAuthRefusal(req, { emails: crowdEmails, email });
    },
  });
  const servers = [];
  try {
    for (const [s, port, what] of [[app, ports.app, "the phones' app"], [firestore, ports.firestore, "the phones' Firestore"], [auth, ports.auth, "the phones' Auth"]]) {
      await new Promise((resolve, reject) => {
        s.once("error", (e) => reject(e.code === "EADDRINUSE" ? new DemoError(`Port ${port} (${what}) is already in use.`) : e.code === "EADDRNOTAVAIL" ? new DemoError(`This Mac has no address ${bind} (${what}); check the Wi-Fi, or name one with --phone-ip.`) : e));
        s.listen(port, bind, () => { s.on("error", (e) => say(red(`Server error (${what}): ${e.message}`))); resolve(); });
      });
      servers.push(s);
    }
  } catch (e) {
    hub.stop();
    for (const s of servers) { try { s.close(); } catch {} }
    throw e;
  }
  hub.start();
  return {
    servers, allowed, audience, address, dealt,
    url: `http://${address}:${ports.app}/?t=${token}`,
    audienceUrl: audienceToken ? `http://${address}:${ports.app}/?a=${audienceToken}` : null,
    room: hub.room, // {following, reactions, comments} (the stage: GET /__stage/state phone.room)
    follow: hub,
    close: () => { hub.stop(); return Promise.all(servers.map((s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); }))); },
  };
}
/* The tokens stay the same from run to run (demo/.logs/phone.json, readable by you only), so the QR codes keep working.
   An older file with only the presenter's token keeps it and gets an audience token added. */
const TOKEN_RE = /^[A-Za-z0-9_-]{20,}$/;
export function phoneTokens(file = path.join(PATHS.logs, "phone.json")) {
  let j = {};
  try { j = JSON.parse(readFileSync(file, "utf8")) || {}; } catch {}
  const token = typeof j.token === "string" && TOKEN_RE.test(j.token) ? j.token : randomBytes(18).toString("base64url");
  const audience = typeof j.audience === "string" && TOKEN_RE.test(j.audience) && j.audience !== token ? j.audience : randomBytes(18).toString("base64url");
  if (token !== j.token || audience !== j.audience) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ token, audience }) + "\n", { mode: 0o600 });
  }
  return { token, audience };
}
let phone = null; // { url, audienceUrl, address, qr, gw } once the gateway is up
/* The Mac's Wi-Fi address, or null (with --phone or --phone-ip, none is fatal; on by default, the demo goes on without). */
async function phoneAddress(o) {
  if (o.phoneIp) return o.phoneIp;
  const { lanAddresses } = await import("./intake.mjs");
  const a = lanAddresses()[0];
  if (!a && o.phoneExplicit) fail("--phone: this Mac isn't on a network right now (no Wi-Fi address). Join the Wi-Fi your phone is on, or leave out --phone.");
  return a || null;
}
async function servePhone(o, fam, address, { startOverrides = null } = {}) {
  const problems = phoneRewriteProblems(safeRead(path.join(PATHS.site, "app.js")));
  if (problems.length) {
    const msg = `the app changed where it connects to the emulators (${problems.join("; ")}). Update PHONE_APP_SWAPS in scripts/demo/run.mjs.`;
    if (o.phoneExplicit) fail("--phone: " + msg);
    warn("No phone gateway: " + msg); return null;
  }
  const { qrTerminal, qrSvg } = await import("./intake.mjs");
  const tokens = phoneTokens();
  let gw;
  try {
    gw = await startPhoneGateway({
      address, ports: { app: PORTS.mobile, firestore: PORTS.mobileFirestore, auth: PORTS.mobileAuth },
      targets: { firestore: EMU_PORTS.firestore, auth: EMU_PORTS.auth }, token: tokens.token, audienceToken: tokens.audience, fam, startOverrides,
      onLetIn: (ip, role) => { if (phase === "running") say(dim(`  ${stamp()} phone: ${ip} opened the ${role === "audience" ? "audience" : "presenter's"} link and is let in`)); },
      getShow: () => (stageServer ? stageServer.stageState() : null), // follow along: the audience's phones follow the stage's player
      ...(stageServer ? { room: stageServer.room, photos: stageServer.photos } : {}), // and play in the same room as the stage page
    });
  } catch (e) {
    if (o.phoneExplicit) throw e;
    warn(`No phone gateway (${e.message}). The stage runs without the audience QR code; --no-phone silences this.`);
    return null;
  }
  stageServers.push(...gw.servers); // closed with the stage (shutdown)
  // the presenter's link (a full presenter: any member, the owner too) is shown only when asked for with --phone: the
  // terminal may be on the projector, and anyone who scans it could become Ollie mid-show
  const showPresenter = !!o.phoneExplicit;
  const qrFile = path.join(PATHS.logs, "phone-qr.svg");
  if (showPresenter) { try { writeFileSync(qrFile, qrSvg(gw.url)); } catch {} } else { try { rmSync(qrFile, { force: true }); } catch {} }
  phone = { url: gw.url, audienceUrl: gw.audienceUrl, address, gw, showPresenter, qr: showPresenter ? (() => { try { return qrTerminal(gw.url); } catch { return null; } })() : null };
  ok(`Phone gateway on ${address}:${PORTS.mobile} (Firestore ${PORTS.mobileFirestore}, Auth ${PORTS.mobileAuth}): ${showPresenter ? "your phone (QR under READY) and " : ""}the audience (QR on the stage's lobby), only devices that open a link`);
  return phone;
}
/* The Mac's Wi-Fi address can change while the demo runs (a hotspot because the school's Wi-Fi blocks phones, a new DHCP
   lease), or there was none when it started: the gateway would listen on an address that is gone, or not at all, and the
   room would have no QR code that leads anywhere. Unless --phone-ip named the address, every 5 s: when the Mac has an
   address and the gateway isn't on one of them, it goes there (the same tokens; the stage's lobby draws the new QR code by
   itself, GET /__stage/state phone.audienceUrl). Phones that scanned the old code scan the new one. */
export const WIFI_CHECK_MS = 5000, WIFI_TRIES = 5;
/* One look: list() = the Mac's addresses, the best first; at() = the gateway's, or null; move(to) = go there, true when it is
   up. An address that has just appeared may refuse at first: up to WIFI_TRIES looks for the same one. */
export function wifiWatch({ list, at, move }) {
  let busy = false, to = null, tries = 0;
  return async () => {
    if (busy) return false;
    busy = true;
    try {
      const all = await list();
      if (!all.length || all.includes(at())) { to = null; tries = 0; return false; }
      if (all[0] !== to) { to = all[0]; tries = 0; }
      if (tries >= WIFI_TRIES) return false;
      tries++;
      return !!(await move(to));
    } finally { busy = false; }
  };
}
function followWifi(o, fam, opts) {
  let last = phone ? phone.address : null;
  const look = wifiWatch({
    list: async () => (stopping ? [] : (await import("./intake.mjs")).lanAddresses()),
    at: () => (phone ? phone.address : null),
    move: async (to) => {
      if (phone) {
        const old = phone;
        phone = null; // no QR code on the lobby until the new one is up
        await old.gw.close();
        for (const s of old.gw.servers) { const i = stageServers.indexOf(s); if (i >= 0) stageServers.splice(i, 1); }
      }
      if (stopping || !(await servePhone(o, fam, to, opts))) return false;
      warn(last ? `The Mac's Wi-Fi address changed (${last} → ${to}): the phone gateway moved there. Phones scan the new QR code (the stage's lobby shows it).`
        : `The Mac is on a network now (${to}): phones can join, the stage's lobby shows the QR code.`);
      last = to;
      if (phone && phone.showPresenter) say(`  Your phone ${cyan(phone.url)}` + (phone.qr ? "\n" + phone.qr.split("\n").map((l) => "  " + l).join("\n") : ""));
      return true;
    },
  });
  setInterval(() => look().catch((e) => warn(`The phone gateway couldn't follow the Mac's Wi-Fi: ${e.message}`)), WIFI_CHECK_MS).unref();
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
        clockOffsetMs: clockOffset, log: liveLog, onEvent: (e) => liveFeed.push(e), ...(photosPath ? { photosPath } : {}),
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

const show = { generation: 0, resets: 0, resetting: false, resettingSince: 0 };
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
   brings the family into the Day-1 party on cue: at once when Mom is in (the film counts on it: "Dad. Grandma. The
   cousins."), else when she comes, at the latest after BEAT_GRACE_MS. So the family never arrives before Mom however long the
   presenter talks, and nothing happens if the presenter went back to an earlier beat of that scene meanwhile (a double press
   on the clicker). Without the beat the bot starts them itself, later (live.json day1: joinWaitMs, momWaitMs). */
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
  const t0 = Date.now(), momIsIn = () => { try { const st = liveBot.handle.status(), d = st.day1.find((x) => x.code === st.day1Code); return !!(d && d.momJoinedAt); } catch { return false; } };
  const look = () => {
    const now = stageBeat, mom = momIsIn();
    if (now !== b && now.scene === b.scene && now.beat !== b.beat) return; // went back within the grace period
    if (!mom && Date.now() - t0 < BEAT_GRACE_MS) { setTimeout(look, 150).unref(); return; }
    const h = liveBot.handle;
    if (!h) return;
    Promise.resolve(h.trigger("day1")).then((started) => {
      if (started && !mom) liveLog(`the stage is on "${def.label || b.beat}" and Mom hasn't joined yet: the family joins now`);
    }, (e) => liveLog(`ERROR starting the family from the stage: ${e && e.message}`));
  };
  look();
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
    liveFeed.clear((e) => e.scene === "day1"); day1Account.at = 0; // Day 1 starts over: its events go
    return { ok: true, email: r.email, accountDeleted: r.accountDeleted, parties: r.parties };
  } catch (e) {
    liveLog(`stage Shift+R: couldn't clear the Day-1 account (${e.message}); run npm run demo:day1-reset`);
    return { ok: false, error: e.message };
  }
}

/* ------------------------------------------------------------------ 7e. the stage's lobby, live feed and Play
   - The live event feed (GET /__stage/state events): the family bot reports every write it makes and every presenter
     action it notices (live.mjs onEvent); the last 60 are kept here (stage.mjs createEventFeed: ids only ever grow, for the
     life of this process). A reset clears it; Shift+R on Day 1 drops the Day-1 events.
   - fresh (GET /__stage/state): the data is still exactly the seed: the bot is running and watching, it has seen no
     presenter action and wrote nothing itself (status().touched: a post of Ollie's, the void, his ballot, a new party, a
     write of its own) and the Day-1 account doesn't exist (the Auth emulator, asked at most every 1.5 s). null, which Play
     takes as not fresh: no bot to ask, or the Monday clock has run on for two hours (keepMonday).
   - POST /__stage/reset (the stage's Play, when the data isn't fresh): runs exactly `npm run demo:reset` (this script with
     --reset, as a child process, its output in demo/.logs/stage-reset.log), which talks to this process like any other
     reset: /__reset-begin (the bot stops), wipe, seed, Day 1, /__reset-done (new generation: the stage restarts every
     phone; the bot starts again). One at a time; while npm run demo:reset runs, it waits for that one instead.
   - GET /__stage/live-photo: the Workout photo the presenter posts live (demo/gullick/live/workout.*, else the copy on the
     Desktop that copyLivePhoto() made: the stand-in, or a HEIC converted to JPEG). */
export const liveFeed = createEventFeed(60);
const day1Account = { at: 0, exists: null, pending: null };
function day1AccountExists() {
  if (day1Account.exists !== null && Date.now() - day1Account.at < 1500) return Promise.resolve(day1Account.exists);
  if (!day1Account.pending) {
    day1Account.pending = (async () => {
      const mod = await day1Module();
      if (!mod) return null;
      const email = String(mod.readDay1().account.email).trim().toLowerCase();
      return !!(await mod.findAccount({ authHost: emuHosts().authHost, projectId: PROJECT, email }));
    })().then((v) => v, () => null).then((v) => { day1Account.exists = v; day1Account.at = Date.now(); return v; })
      .finally(() => { day1Account.pending = null; });
  }
  return Promise.race([day1Account.pending, sleep(1500).then(() => null)]);
}
const stageReset = { running: null, child: null };
/* The Monday clock runs on: a demo started at 8 for a class at 11 would say half past twelve. So while nobody has touched
   anything, no show is on and no phone of the audience is here (a reset restarts them all), the demo puts itself back to
   Monday 09:30 (a reset like any other, about 10 s) once its clock is 75 min past. With phones here it waits: a show that
   starts later than 2 h past resets first (stageFresh can't vouch for it then; the lobby keeps its QR code). */
export const MONDAY_REWIND_MS = 75 * 60000, MONDAY_STALE_MS = 2 * 3600000;
/* how far the app's clock is past its Monday 09:30; null without the Monday clock */
const mondayDrift = () => (mondayFor ? Date.now() + clockOffset - Date.parse(mondayFor) : null);
export function rewindDue({ drift, fresh, player = null, beatAt = 0, following = 0, now = Date.now() }) {
  return drift !== null && drift > MONDAY_REWIND_MS && fresh === true && !following && (!player || player === "idle") && now - beatAt > 20 * 60000;
}
const rewind = { tries: 0 };
function keepMonday(o) {
  if (!mondayFor) return;
  const timer = setInterval(async () => {
    if (stopping || stageReset.running || rewind.tries >= 3 || mondayDrift() <= MONDAY_REWIND_MS) return;
    const s = stageServer ? await Promise.resolve(stageServer.stageState()).catch(() => null) : null;
    if (!rewindDue({ drift: mondayDrift(), fresh: await stageFresh({ anyTime: true }), player: s && s.player ? s.player.state : null, beatAt: stageBeat ? stageBeat.at || 0 : 0, following: stageServer ? stageServer.room.view().following : 0 })) return;
    say(dim(`\n  ${stamp()} Nobody has played yet and the phones' clock has run to ${new Date(Date.now() + clockOffset).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}: back to Monday 9:30.`));
    const r = await resetFromStage(o);
    rewind.tries = r && r.ok ? 0 : rewind.tries + 1;
  }, 60000);
  timer.unref();
}
async function stageFresh({ anyTime = false } = {}) {
  if (show.resetting || stageReset.child) return false;
  const h = liveBot.handle;
  if (!h) return null; // no family bot (--no-live, or it didn't start): it can't tell (Play resets; the lobby shows its QR)
  let s;
  try { s = h.status(); } catch { return false; }
  if (!s || !s.running || !Object.values(s.watching || {}).every(Boolean)) return false;
  if (!Array.isArray(s.touched) || s.touched.length) return false;
  if ((await day1AccountExists()) !== false) return false;
  return anyTime || !(mondayDrift() > MONDAY_STALE_MS) ? true : null; // untouched, but hours past the show's Monday morning
}
function resetFromStage(o) {
  if (!stageReset.running) stageReset.running = runStageReset(o).finally(() => { stageReset.running = null; });
  return stageReset.running;
}
async function runStageReset(o) {
  const t0 = Date.now();
  if (show.resetting) { // npm run demo:reset is doing it right now: wait for that one
    say(dim(`  ${stamp()} stage: a reset is already running (npm run demo:reset); Play waits for it`));
    for (let i = 0; i < 480 && show.resetting && !stopping; i++) await sleep(250);
    return show.resetting ? { ok: false, error: "The reset that was already running didn't finish." } : { ok: true, joined: true };
  }
  say(cyan(`\n  ${stamp()} Resetting the demo for the stage: npm run demo:reset${PORTS.set ? " -- --ports " + PORTS.set : ""}…`));
  const logFile = path.join(PATHS.logs, "stage-reset.log");
  const args = [path.join(ROOT, "scripts", "demo", "run.mjs"), "--reset", "--ports", String(PORTS.set), "--port", String(o.port), "--no-open"];
  const r = await new Promise((resolve) => {
    let out = "", child;
    try { child = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(PORTS.set), DEMO_RESET_BY: "stage", NO_UPDATE_NOTIFIER: "1" }, stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { return resolve({ code: null, out: String(e && e.message) }); }
    stageReset.child = child;
    const add = (b) => { out += b; if (out.length > 200000) out = out.slice(-100000); };
    child.stdout.on("data", add); child.stderr.on("data", add);
    const timer = setTimeout(() => { out += "\n(stopped after 120 s)\n"; try { child.kill("SIGTERM"); } catch {} }, 120000);
    child.on("error", (e) => { clearTimeout(timer); stageReset.child = null; resolve({ code: null, out: out + String(e && e.message) }); });
    child.on("close", (code) => { clearTimeout(timer); stageReset.child = null; resolve({ code, out }); });
  });
  try { writeFileSync(logFile, r.out); } catch {}
  const secs = ((Date.now() - t0) / 1000).toFixed(1);
  if (r.code === 0) { ok(`${stamp()} Stage reset done in ${secs} s (its output: ${rel(logFile)})`); return { ok: true }; }
  const plain = String(r.out || "").replace(/\x1b\[[0-9;]*m/g, "");
  const m = /Demo stopped: ([^\n]+)/.exec(plain);
  const why = m ? m[1].trim() : (tail(plain, 1)[0] || `exit ${r.code}`);
  warn(`${stamp()} The stage's reset failed after ${secs} s: ${why} (its output: ${rel(logFile)})`);
  return { ok: false, error: why };
}
const PHOTO_EXTS = ["jpg", "jpeg", "png", "webp"]; // what a browser can show
export function livePhotoFile() {
  let names = [];
  try { names = readdirSync(PATHS.live); } catch {}
  for (const ext of PHOTO_EXTS) { const n = names.find((x) => x.toLowerCase() === "workout." + ext); if (n) return path.join(PATHS.live, n); }
  for (const ext of PHOTO_EXTS) { const f = path.join(desktopDir(), "receipts-workout." + ext); if (existsSync(f)) return f; }
  return null;
}

/* ---- the token for the reset routes */
let controlToken = null;
export function writeControlFile(o) {
  controlToken = randomBytes(24).toString("hex");
  try {
    writeFileSync(controlFile(), JSON.stringify({ token: controlToken, pid: process.pid, port: o.port, set: PORTS.set, startedAt: new Date().toISOString() }) + "\n", { mode: 0o600 });
  } catch (e) { warn(`Couldn't write ${rel(controlFile())} (${e.message}); npm run demo:reset will restart the stage's phones the old way.`); }
}
export function removeControlFile() {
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
export function controlRoutes(o) {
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
      // one reset at a time: a second one would wipe the data under the first one's seed (the stage's own reset runs as a
      // child with ?by=stage; a reset that began more than 150 s ago and never finished (its terminal was closed) is stale)
      const byStage = url.searchParams.get("by") === "stage";
      const childBusy = !!(stageReset.child && !byStage);
      const otherBusy = show.resetting && Date.now() - show.resettingSince < 150000;
      if (childBusy || otherBusy) {
        say(yellow(`\n  ${stamp()} A second reset was refused: ${childBusy ? "the stage's reset (Play / Reset demo)" : "another reset"} is still running.`));
        return json(res, 409, { error: childBusy ? "The stage is resetting the demo right now (Play or Reset demo). Wait for it to finish." : "Another reset is still running. Wait for it to finish." }), true;
      }
      show.resetting = true; show.resettingSince = Date.now();
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => { if (show.resetting) { show.resetting = false; warn("A reset began but never finished; starting the family bot again."); startLive("unfinished reset"); } }, 5 * 60 * 1000);
      say(yellow(`\n  ${stamp()} Reset requested (${url.searchParams.get("by") === "stage" ? "the stage, before Play" : "npm run demo:reset"}): pausing the family bot while the data is replaced…`));
      const s = await stopLive("reset");
      liveFeed.clear(); day1Account.at = 0; // the feed starts over with the new data
      return json(res, 200, { ok: true, liveStopped: !!s }), true;
    }
    if (p === "/__reset-done") {
      clearTimeout(resetTimer);
      show.resetting = false; show.resets++; show.generation++;
      const sf = url.searchParams.get("seededFor"); // the reset's seed time: the date check (watchAppDay) starts over
      if (sf && Number.isFinite(Date.parse(sf))) { seededFor = new Date(sf).toISOString(); appDay.warned = false; }
      const off = url.searchParams.get("clockOffset"); // the Monday clock, back at 09:30: before the phones restart
      if (mondayFor && off !== null && Number.isFinite(Number(off))) {
        try { shiftAppClock(PATHS.site, Number(off)); mondayFor = seededFor; } catch (e) { warn(`The phones' clock couldn't be put back to Monday 9:30 (${e.message})`); }
      }
      d1Fallback.code = null; d1Fallback.at = 0;
      liveFeed.clear(); day1Account.at = 0;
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
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", `--app=${startUrl(port, key)}`, "--window-size=430,932", `--window-position=${position}`], { stdio: "ignore" });
  if (r.status !== 0) { warn(`Couldn't open Chrome for ${key}. Open ${startUrl(port, key)} yourself.`); return false; }
  ok(`Chrome window for ${key} (profile ${home(profile)})`);
  return true;
}
/* The stage: one big Chrome app window with a profile of its own (every phone origin keeps its sign-in there). Press F
   on the stage for fullscreen once the window is on the projector. Chrome slows the timers of a window it thinks is
   hidden (behind another app), which made the autoplay's typing miss its deadline: the three --disable-background*
   flags keep the stage at full speed wherever it is. */
/* A stage page left open from an earlier run (Ctrl-C doesn't close it) asks the stage server for its state every second,
   and restarts its phones by itself when it sees the new run. Opening another window next to it would double every phone
   (8 apps on one emulator, all in one browser's connection pool). So wait until the stage server has been up for 2.5 s and
   open a window only if no stage page has asked. (A second window that opens anyway retires the older one: stage.html.) */
export const STAGE_SEEN_WAIT_MS = 2500;
/* -> true (a stage page of this version is open), "old" (only an older page is: no lobby, no Play; it doesn't reload by
   itself, so a new window opens and the old one retires), or false (none) */
export async function stagePageOpen(server = stageServer, since = stageListenAt) {
  if (!server) return false;
  const wait = STAGE_SEEN_WAIT_MS - (Date.now() - since);
  if (wait > 0) await sleep(wait);
  if (!((Number(server.lastPollAt) || 0) >= since)) return false;
  return (Number(server.lastCurrentPollAt) || 0) >= since ? true : "old";
}
async function openStage() {
  if (process.platform !== "darwin") return false;
  if (!chromeInstalled()) { warn(`Google Chrome isn't installed; open ${stageUrl()} in any browser.`); return false; }
  const seen = await stagePageOpen();
  if (seen === true) {
    ok(`The stage window is already open (it is talking to this run): not opening another. It reloads by itself onto the lobby.`);
    return "already";
  }
  if (seen === "old") warn(`The stage window that is open is from an older version of the demo (no lobby, no Play): opening a new one. The old one stops its phones and says so: close it with Cmd-W.`);
  const profile = path.join(os.homedir(), ".receipts-demo", "chrome-stage");
  mkdirSync(profile, { recursive: true });
  const q = quietChromeProfile(profile);
  if (q.startsWith("failed")) warn(`Couldn't turn off Chrome's password prompts for the stage profile (${q}). Turn off "Offer to save passwords" in that window's settings.`);
  const r = spawnSync("open", ["-na", "Google Chrome", "--args", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--autoplay-policy=no-user-gesture-required", `--app=${stageUrl()}`, "--window-position=0,0", "--window-size=1920,1080", "--start-maximized"], { stdio: "ignore" });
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
/* On battery? (macOS: pmset -g batt). caffeinate can't keep a Mac on battery awake with its lid shut, and a sleep in the
   middle of the show squeezes the rest of it. null: can't tell. */
export function onBatteryPower(text = null) {
  if (text === null) {
    if (process.platform !== "darwin") return null;
    try { text = execFileSync("pmset", ["-g", "batt"], { encoding: "utf8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; }
  }
  const m = /drawing from '([^']+)'/.exec(String(text));
  return m ? /battery/i.test(m[1]) : null;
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
/* What the ad will sound like: {state: "ready" | "none" (npm run demo:ad has never run) | "old", voice, changed}; old = the
   voice doesn't say `changed` lines of the script as it is now (the titles and cues always come from the script itself). */
export function adSound({ copyFile = PATHS.adCopy, adFile = path.join(ROOT, "demo", ".ad", "ad.json") } = {}) {
  const said = (v) => (!v ? [] : typeof v === "string" ? [v] : v.is ? Object.values(v.is).flatMap(said) : typeof v.text === "string" ? [v.text] : []);
  const read = (f) => { try { return JSON.parse(readFileSync(f, "utf8")) || {}; } catch { return null; } };
  const ad = read(adFile), copy = read(copyFile);
  if (!ad || !ad.steps) return { state: "none", voice: null, changed: 0 };
  let changed = 0;
  for (const [id, s] of Object.entries((copy && copy.steps) || {})) {
    const a = ad.steps[id] || {}, has = new Set([...said(a.vo), ...said(a.cue), ...(a.extra || []).flatMap(said)]);
    changed += new Set([...said(s.vo), ...said(s.cue), ...(s.extra || []).flatMap((x) => said(x.vo))].filter((t) => !has.has(t))).size;
  }
  return { state: changed ? "old" : "ready", voice: (ad.voice && ad.voice.name) || null, changed };
}
function printReady(o, fam, { summary, opened = [], livePhoto = null, reset = false, serverUp = true, stage = false, photos = null, live = null, day1 = null, phoneOff = null }) {
  const owner = memberByKey(fam, fam.party.owner) || fam.members[0];
  const url = `http://${HOST}:${o.port}/`;
  const line = "─".repeat(72);
  const d1 = readDay1Json();
  const portsArg = PORTS.set ? ` -- --ports ${PORTS.set}` : "";
  say("\n" + green(line));
  const when = clockOffset && !o.monday ? `   rehearsal: the app's clock says ${new Date(Date.now() + clockOffset).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "";
  say(green(bold(`  READY  ${reset ? "(reset) " : ""}Receipts demo: ${fam.party.name} (${fam.party.code})`)) + dim(when));
  if (stage) {
    say(`  Stage      ${cyan(stageUrl())}${serverUp ? "" : yellow("  (not running: start it with npm run demo)")}`);
    say(dim("             P play/pause · L lobby · → Space PageDown next · ← back · 1-4 scene · F fullscreen · Z zoom · I invite Mom · R restart phones · ? keys"));
    const names = { [o.port]: owner.name, [PORTS.phones[0]]: "Mom", [PORTS.phones[1]]: "Grandma", [PORTS.phones[2]]: "Day 1 (signed out)" };
    say(`  Phones     ${[o.port, ...PORTS.phones].map((p) => `${names[p]} ${cyan(`:${p}`)}`).join(dim(" · "))}`);
  } else {
    say(`  App        ${cyan(url)}${serverUp ? "" : yellow("  (not running: start it with npm run demo)")}`);
  }
  if (o.monday) say(`  Clock      the phones start on ${new Date(o.now).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}, whatever the real time` + dim("  (a reset goes back to it; --real-clock: this Mac's time)"));
  if (stage) {
    const ad = adSound();
    say(`  The ad     ▶ Play on the stage` + (ad.state === "ready" ? dim(`  (3:47; sound ready${ad.voice ? `, voice: ${ad.voice}` : ""})`)
      : ad.state === "none" ? yellow("  it has no sound yet: npm run demo:ad (another terminal, about 2 minutes), then Cmd-R on the stage")
        : yellow(`  ${ad.changed} line${ad.changed === 1 ? "" : "s"} of its script changed since the voice was made: npm run demo:ad -- --only voice, then Cmd-R on the stage`)));
  }
  if (d1 && d1.account) {
    const tasks = d1.tasks && d1.tasks.description ? `, Suggested task list "${d1.tasks.description}"` : "";
    say(`  Day 1      sign up as ${bold(d1.account.email)} ${dim("(Create account; password = family.json login.password)")}`);
    say(dim(`             party "${(d1.party && d1.party.name) || fam.party.name}", ${d1.account.name}, ${d1.account.colorButton || "a colour"}${tasks}`));
    if (day1 === null && !reset) say(yellow("             (the Day-1 account wasn't cleared; see the Day 1 line above)"));
  }
  say(`  Sign in    ${cyan(startUrl(o.port, owner.key))}` + dim(`  ${emailOf(fam, owner)}; ?as=<member> for anyone else`));
  if (phone && stage) {
    if (phone.showPresenter) {
      say(`  Your phone ${cyan(phone.url)}`);
      say(dim(`             same Wi-Fi as this Mac: scan the QR code below with the camera, then pick who you are (${owner.name} is you).`));
      say(dim(`             Keep this terminal off the projector: anyone who scans this link can be ${owner.name}. If macOS asks whether "node" may accept incoming network connections, click Allow.`));
    } else say(`  Your phone ` + dim(`npm run demo -- --phone${PORTS.set ? ` --ports ${PORTS.set}` : ""} prints your own phone's link and QR code (keep that terminal off the projector)`));
    if (phone.audienceUrl) say(`  Audience   QR on the stage lobby` + dim(` (up to ${GATEWAY_LIMITS.audience} phones answer the ad's questions; L on the stage shows the lobby): ${phone.audienceUrl}`));
  } else if (stage && !reset && phoneOff) say(`  Phones     ${yellow("no phone gateway")}` + dim(`  (${phoneOff}): no audience QR on the lobby`));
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
    say(bold("  Show") + dim("  the stage opens on its lobby: ▶ Play plays the ad by itself, and the room plays it too; → to present it yourself:"));
    say(dim("        1 Title (talk) → 2 Day 1: Create account, Start a party, Suggested task list, Create party, Skip, Invite;"));
    say(dim("        → 'Mom joins' opens the link on Mom's phone, tap Join the party; the family follows, Grandma posts first"));
    say(dim("        → 3 Five weeks later: Ollie posts a Workout (photo) · Standings › Posts › void Matthew's fake · Cast your ballot"));
    say(dim("        · Standings / profile  → 4 Coming next"));
  }
  if (stage && !reset && onBatteryPower() === true) say(`  Power      ${yellow("on battery: plug the charger in and keep the lid open")}` + dim("  (a Mac on battery sleeps with its lid shut, caffeinate or not: the phones stop until it wakes)"));
  say(dim(`  Reset      npm run demo:reset${portsArg}  (another terminal; the stage restarts every phone by itself)`));
  say(dim(`  Logs       ${rel(PATHS.logs)}/  (emulators.log, seed-summary.json)`));
  if (reset && stage) say(dim("  The stage restarts every phone by itself: family signed in again, the Day-1 phone signed out."));
  else if (reset) say(dim("  Close the old demo window (Cmd-W); the fresh one is signed in with clean state."));
  else say(bold("  Ctrl-C stops everything") + " (stage, phones, photo page, family bot, emulators, caffeinate).");
  say(green(line));
  if (phone && stage && phone.showPresenter && phone.qr && !reset) say("\n  " + bold("Your phone: scan this") + dim(`  (also saved as ${rel(path.join(PATHS.logs, "phone-qr.svg"))})`) + "\n" + phone.qr.split("\n").map((l) => "  " + l).join("\n") + "\n");
}

/* ------------------------------------------------------------------ the three modes */
async function fullRun(o, fam) {
  installStopHandlers();
  say(bold(`Receipts live demo: ${fam.party.name}`) + dim(`  (sdk ${o.sdk}, port ${o.port}${PORTS.set ? `, port set ${PORTS.set}: firestore ${PORTS.firestore}, auth ${PORTS.auth}, files in ${rel(PATHS.site)} and ${rel(PATHS.logs)}` : ""})`));
  step("Preflight");
  let phoneAt = o.phone ? await phoneAddress(o) : null, phoneOff = null, portsBusy = false; // 7d (phoneOff: why the gateway that was wanted isn't there)
  if (o.phone && !phoneAt) { phoneOff = "this Mac has no Wi-Fi address"; warn("No Wi-Fi address: the demo runs without the phone gateway (no audience QR code on the lobby). Join a Wi-Fi network or a hotspot: the code then appears by itself."); }
  await preflight(o, { emulators: true, ports: [EMU_PORTS.firestore, EMU_PORTS.auth, ...OTHER_EMU_PORTS, o.port, ...stagePorts(o), ...(phoneAt && o.phoneExplicit ? [PORTS.mobile, PORTS.mobileFirestore, PORTS.mobileAuth] : [])] });
  if (phoneAt && !o.phoneExplicit) { // on by default: busy gateway ports only cost the gateway, not the demo
    const busy = [];
    for (const port of [PORTS.mobile, PORTS.mobileFirestore, PORTS.mobileAuth]) if (!(await canBind(port))) busy.push(port);
    if (busy.length) { portsBusy = true; phoneOff = `port${busy.length > 1 ? "s" : ""} ${busy.join(", ")} in use`; warn(`The phone gateway's ${phoneOff}: the demo runs without it (no audience QR code on the lobby).`); phoneAt = null; }
  }
  const uploadFree = await uploadPortFree();
  step("Photos");
  await makePhotos();
  step(`Build (${rel(PATHS.site)})`);
  await buildSite(o);
  step("Emulators");
  await startEmulators(o);
  phase = "running"; // from here on, the emulators stopping by themselves is an error that stops everything
  step("Seed");
  const realAtSeed = Date.now();
  if (o.monday) o.now = mondayMorning(new Date(realAtSeed)).toISOString();
  const summary = await seed(o);
  seededFor = new Date(o.now ? Date.parse(o.now) : realAtSeed).toISOString();
  if (o.rehearse) rehearsalFor = new Date(o.now).toISOString();
  if (o.rehearse) {
    shiftAppClock(PATHS.site, Date.parse(o.now) - realAtSeed);
    ok(`Rehearsal: the app's clock starts at ${new Date(o.now).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (${(clockOffset / 3600000).toFixed(1)} h ahead)`);
  }
  if (o.monday) {
    startMonday(o, realAtSeed);
    ok(`The app's clock starts on ${new Date(o.now).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (${clockText(clockOffset)})`);
  }
  step("Day 1");
  const day1 = await prepareDayOne();
  step("Servers");
  const startOverrides = o.classic ? null : { actseenHours: STAGE_ACTSEEN_HOURS };
  wireStageState();
  writeControlFile(o);
  await serve(o, { control: controlRoutes(o), startOverrides });
  await serveStage(o, { startOverrides }); // 7b: the phone servers and the stage
  if (phoneAt && !(await servePhone(o, fam, phoneAt, { startOverrides })) && !phoneOff) phoneOff = "it didn't start"; // 7d: phones over Wi-Fi
  if (o.phone && !o.phoneIp && !portsBusy) followWifi(o, fam, { startOverrides }); // 7d: a new Wi-Fi address: the gateway moves with it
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
  printReady(o, fam, { summary, opened, livePhoto, stage: true, photos, live, day1, phoneOff });
  showReady = true;
  watchAppDay();
  keepMonday(o);
}
/* "3 d 2 h behind this Mac" */
export function clockText(off) {
  const m = Math.round(Math.abs(off) / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
  if (!m) return "this Mac's time";
  return `${[d && `${d} d`, h && `${h} h`, !d && m % 60 && `${m % 60} min`].filter(Boolean).join(" ")} ${off > 0 ? "ahead of" : "behind"} this Mac`;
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
    say(yellow(mondayFor
      ? `  Play on the stage puts them back to Monday 9:30 first; so does npm run demo:reset${PORTS.set ? " -- --ports " + PORTS.set : ""} (in another terminal).`
      : clockOffset ? `  This is a rehearsal (the app's clock runs ${(clockOffset / 3600000).toFixed(1)} h ahead). For the show: Ctrl-C, then npm run demo on the morning itself.`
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
/* npm run demo:reset: wipes and seeds the demo that runs in another process. The order matters: the running demo stops its bot
   (/__reset-begin); then wipe, seed, Day 1; then /__reset-done restarts every phone and the bot. That last call is also made when
   seeding fails, so the running demo never stays paused. */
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
  // the Monday clock: back to 09:30 of the Monday the demo is on, however long it has been running
  const realAtSeed = Date.now(), monday = health.mondayFor && !o.now ? sameMonday(health.mondayFor, new Date(realAtSeed)) : null;
  o.monday = !!monday;
  const stale = staleRehearsal({ offset, rehearsalFor: health.rehearsalFor });
  if (stale && !o.keepRehearsal && !o.now) {
    fail(`The running demo is a REHEARSAL whose clock has run on: the phones say ${fmtApp(stale.app)} (${(offset / 3600000).toFixed(1)} h ahead of the real clock); it was rehearsing ${fmtApp(stale.target)}.\n` +
      `  A reset would reseed for ${fmtApp(stale.app)}, not for the show. Nothing was changed.\n` +
      `  For the show: Ctrl-C the running demo, then npm run demo (on the morning itself), or npm run demo:rehearse (the night before).\n` +
      `  To reseed this rehearsal anyway: npm run demo:reset -- --keep-rehearsal`);
  }
  if (monday) {
    offset = monday.getTime() - realAtSeed;
    o.now = monday.toISOString();
    info(`The app's clock goes back to ${monday.toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} (${clockText(offset)})`);
  } else if (offset && !health.mondayFor) warn(bold(`This demo is a REHEARSAL: the app's clock runs ${(offset / 3600000).toFixed(1)} h ahead (the phones say ${fmtApp(Date.now() + offset)}). On the show day, Ctrl-C it and run npm run demo.`));
  clockOffset = offset; // for the READY line; this process never serves the app
  // a rehearsal (--rehearse) runs the app ahead of the real clock: reseed for the app's "now", not the real one
  if (offset && !o.now) { o.now = new Date(Date.now() + offset).toISOString(); info(`Rehearsal running: reseeding for the app's clock, ${new Date(o.now).toLocaleString("en-US")}`); }
  // 1. the running demo pauses its family bot, so it never reacts to the wipe and the reseed
  const begin = serverUp ? await tellRunningDemo(o, "/__reset-begin" + (process.env.DEMO_RESET_BY === "stage" ? "?by=stage" : "")) : null;
  if (begin && begin.status === 409) fail(`${begin.error || "Another reset is running."} Nothing was wiped.`);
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
  const done = begin && begin.ok ? await tellRunningDemo(o, "/__reset-done?seededFor=" + encodeURIComponent(seededNow) + (monday ? "&clockOffset=" + offset : "")) : null;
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
