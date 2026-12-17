#!/usr/bin/env node
// npm run test:demo-show: every test of the stage show, on a port set of its own, so it never touches a running demo.
//
//   tests/demo-intake.test.mjs   the photo upload page (no emulators)
//   tests/demo-room.test.mjs     the interactive ad's room (room.mjs): what counts, points, ranks, who comes last, receipts, on
//                                the film's real questions (pure logic, no ports)
//   tests/demo-stage.test.mjs    the stage server (its state: the lobby's audience link, the live event feed, fresh, Play, the
//                                player's report; the QR code, the live photo, the player/fx files, the reset route), run.mjs's
//                                options and helpers, the Monday clock on every day of the week, photos.py --slots / --list
//                                (no emulators); the room's routes, the wall, the film's big stills
//   tests/demo-phone.test.mjs    run.mjs's phone gateway: your own phone (presenter) and the audience's (who gets in, the family
//                                name it deals, what each may do, what it rewrites; following the film and playing in the room;
//                                the clip that keeps a screen on; no emulators)
//   tests/demo-fx.test.mjs       the stage's lobby and show effects (stage-fx.js/.css, the lobby and keys in stage.html):
//                                offline, boots bare, subtitles keep every word, the live feed's new-events rule (no ports)
//   tests/demo-bridge.test.mjs   the self-playing show: demo-bridge.js's commands, window.Stage, stage-player.js (the script,
//                                reset/fresh, stuck/resume, pause, Play from the terminal) and autoplay.mjs, in a headless
//                                Chrome of its own with lab phones (no emulators; ports 30100-30199, picked by the set)
//   tests/demo.test.mjs          the five-weeks-later beats on the real page script, rules enforced: on the Monday clock, and now
//   tests/demo-live.test.mjs     the live family bot answering the presenter (and Day 1), on the film's times, and the events it
//                                reports
//   tests/demo-day1.test.mjs     Day 1: sign-up, party, invite, Mom joins, prepareDay1 / day1Status, start.html
//   tests/demo-reset.test.mjs    npm run demo:reset: the reseed is exact, the bot re-arms and never doubles anything, Day 1 again;
//                                the real run.mjs --reset puts the app's clock back to its Monday 09:30
//   tests/demo-full.test.mjs     only with --full (about 3 min more): the real run.mjs --ports <k>, the whole show
//                                played against it, simulated phones in the room (sim-room.mjs; needs a Wi-Fi address),
//                                run.mjs --reset, the show again, then SIGTERM (after the others: it needs the set's ports
//                                for its own emulators)
//
// show, live, day1 and reset run inside `firebase emulators:exec --only auth,firestore` started with the same firebase.json and
// rules npm run demo writes (run.mjs writeEmulatorConfig), from demo/.logs/set-<k>/ so the emulator logs land there.
// Port set: DEMO_PORT_SET, default 8 (never 0: those tests wipe the emulators, and set 0 is the real demo's).
//   options: --only intake,room,stage,phone,fx,bridge,show,live,day1,reset   run some of them;  --full  also tests/demo-full.test.mjs
import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, portSet, portSetIndex, setPaths } from "./ports.mjs";
import { writeEmulatorConfig } from "./run.mjs";

const TESTS = {
  intake: { file: "tests/demo-intake.test.mjs", emulators: false },
  room: { file: "tests/demo-room.test.mjs", emulators: false },
  stage: { file: "tests/demo-stage.test.mjs", emulators: false },
  phone: { file: "tests/demo-phone.test.mjs", emulators: false },
  fx: { file: "tests/demo-fx.test.mjs", emulators: false },
  bridge: { file: "tests/demo-bridge.test.mjs", emulators: false }, // its own headless Chrome; ports 30100-30199
  show: { file: "tests/demo.test.mjs", emulators: true },
  live: { file: "tests/demo-live.test.mjs", emulators: true },
  day1: { file: "tests/demo-day1.test.mjs", emulators: true },
  reset: { file: "tests/demo-reset.test.mjs", emulators: true },
  full: { file: "tests/demo-full.test.mjs", emulators: false, optIn: true }, // starts its own demo (and emulators): runs last
};

const canBind = (port) => new Promise((res) => {
  const s = net.createServer();
  s.once("error", () => res(false));
  s.listen(port, "127.0.0.1", () => s.close(() => res(true)));
});

function run(cmd, args, opts) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit", ...opts });
    const fwd = (sig) => { try { child.kill(sig); } catch {} };
    process.on("SIGINT", fwd); process.on("SIGTERM", fwd);
    child.on("error", (e) => { console.error(e.message); resolve(1); });
    child.on("close", (code) => { process.off("SIGINT", fwd); process.off("SIGTERM", fwd); resolve(code === null ? 1 : code); });
  });
}

/* inside emulators:exec: run each test, keep going after a failure, report all of them */
async function inner(names) {
  const results = [];
  for (const n of names) {
    const t0 = Date.now();
    console.log(`\n=== ${TESTS[n].file} (port set ${process.env.DEMO_PORT_SET}) ===`);
    const code = await run(process.execPath, [path.join(ROOT, TESTS[n].file)], { cwd: ROOT, env: process.env });
    results.push({ n, code, secs: Math.round((Date.now() - t0) / 100) / 10 });
  }
  console.log("\n=== emulator tests ===");
  for (const r of results) console.log(`  ${r.code === 0 ? "ok  " : "FAIL"} ${TESTS[r.n].file} (${r.secs} s)`);
  return results.every((r) => r.code === 0) ? 0 : 1;
}

async function main(argv) {
  let only = Object.keys(TESTS).filter((n) => !TESTS[n].optIn), innerMode = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--only") only = String(argv[++i] || "").split(",").map((s) => s.trim()).filter(Boolean);
    else if (argv[i].startsWith("--only=")) only = argv[i].slice(7).split(",").map((s) => s.trim()).filter(Boolean);
    else if (argv[i] === "--inner") innerMode = true;
    else if (argv[i] === "--full") only = [...only.filter((n) => n !== "full"), "full"];
    else if (argv[i] === "-h" || argv[i] === "--help") { console.log("node scripts/demo/test-show.mjs [--only intake,room,stage,phone,fx,bridge,show,live,day1,reset,full] [--full]   (DEMO_PORT_SET, default 8)"); return 0; }
    else { console.error(`Unknown option ${argv[i]}`); return 2; }
  }
  const bad = only.filter((n) => !TESTS[n]);
  if (bad.length) { console.error(`--only: unknown test ${bad.join(", ")} (${Object.keys(TESTS).join(", ")})`); return 2; }
  if (innerMode) return inner(only);

  const k = process.env.DEMO_PORT_SET ? portSetIndex(process.env.DEMO_PORT_SET) : 8;
  if (k === 0) { console.error("test:demo-show wipes the emulators, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); return 2; }
  const P = portSet(k), env = { ...process.env, DEMO_PORT_SET: String(k), NO_UPDATE_NOTIFIER: "1" };
  const emu = only.filter((n) => TESTS[n].emulators), plain = only.filter((n) => !TESTS[n].emulators && n !== "full"), last = only.filter((n) => n === "full");
  const busy = [];
  const stagePorts = plain.includes("stage") || last.length ? [P.app, P.stage, ...P.phones, ...P.phones.map((x) => x + 10)] : [];
  if (plain.includes("phone")) stagePorts.push(P.mobile, P.mobileFirestore, P.mobileAuth); // the gateway's three (the test binds 127.0.0.1)
  for (const port of [...(emu.length || last.length ? P.emulatorPorts : []), ...(plain.length || last.length ? [P.upload] : []), ...stagePorts]) if (!(await canBind(port))) busy.push(port);
  if (busy.length) { console.error(`Port set ${k} is busy (${busy.join(", ")}): is a demo or another test run using it? Stop it, or pick another set: DEMO_PORT_SET=9 npm run test:demo-show`); return 1; }
  console.log(`Demo show tests on port set ${k} (firestore ${P.firestore}, auth ${P.auth}, upload ${P.upload})`);

  const codes = [];
  for (const n of plain) {
    console.log(`\n=== ${TESTS[n].file} (port set ${k}) ===`);
    codes.push([n, await run(process.execPath, [path.join(ROOT, TESTS[n].file)], { cwd: ROOT, env })]);
  }
  if (emu.length) {
    const logs = setPaths(k).logs, cfg = writeEmulatorConfig(k, { monday: true, file: path.join(logs, "firebase.test.json") });
    const cli = path.join(ROOT, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
    if (!existsSync(cli)) { console.error("firebase-tools isn't in node_modules (npm install)."); return 1; }
    const innerCmd = `${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(ROOT, "scripts", "demo", "test-show.mjs"))} --inner --only ${emu.join(",")}`;
    const code = await run(process.execPath, [cli, "emulators:exec", "--only", "auth,firestore", "--project", "demo-receipts", "--config", cfg, innerCmd], { cwd: logs, env });
    codes.push(["emulators", code]);
    // the emulators' debug logs are big and only useful right after a failure
    if (code === 0) for (const f of ["firestore-debug.log", "firebase-debug.log"]) rmSync(path.join(logs, f), { force: true });
  }
  for (const n of last) {
    console.log(`\n=== ${TESTS[n].file} (port set ${k}) ===`);
    codes.push([n, await run(process.execPath, [path.join(ROOT, TESTS[n].file)], { cwd: ROOT, env })]);
  }
  const failed = codes.filter(([, c]) => c !== 0);
  console.log(failed.length ? `\ntest:demo-show FAILED (${failed.map(([n]) => n).join(", ")}); logs in ${path.relative(ROOT, setPaths(k).logs)}/` : "\ntest:demo-show: all passed");
  return failed.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e && e.stack || e); process.exit(1); });
}
