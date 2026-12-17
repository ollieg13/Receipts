// The whole demo, for real, on a port set of its own: starts `node scripts/demo/run.mjs --ports <k> --no-open`, on the
// Monday clock like every demo (emulators, seed, phones, stage, photo page, family bot), checks the READY block and every server, then plays the show
// with the real page script against that running demo (Ollie's phone through the harness, as the presenter would tap it):
//   Ollie posts -> the family bot's reactions and comments land within 20 s; void -> Matthew protests; the last ballot ->
//   "Rake the leaves", Joe answers; Day 1: a fresh ollie@example.com account makes the party, the stage learns its
//   code, Mom joins, the family follows, Grandma posts first.
// Then `run.mjs --reset --ports <k>` (npm run demo:reset) and the same show again, then SIGTERM: everything stops.
//
//   DEMO_PORT_SET=8 node tests/demo-full.test.mjs        (default set 8; never set 0. About 3 minutes.)
//   npm run test:demo-show -- --full                      runs it after the other show tests
// Needs every port of its set free. It never touches another set's ports, and it stops only the run.mjs it started.
import { spawn } from "node:child_process";
import { readFileSync, existsSync, writeFileSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import net from "node:net";
import http from "node:http";
import path from "node:path";
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { createClient, until, sleep } from "./harness.mjs";
import { FALLBACK_JPEG } from "../scripts/demo/seed.mjs";
import { ROOT, portSet, portSetIndex, setPaths } from "../scripts/demo/ports.mjs";
import { day1Status, readDay1, readFamily } from "../scripts/demo/day1.mjs";
import { stableId, PATHS as LIVE_PATHS } from "../scripts/demo/live.mjs";
import { mondayMorning } from "../scripts/demo/run.mjs";
import { simRoom } from "../scripts/demo/sim-room.mjs";

const K = process.env.DEMO_PORT_SET ? portSetIndex() : 8;
if (K === 0) { console.error("tests/demo-full.test.mjs starts and resets a whole demo, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); process.exit(1); }
const P = portSet(K), PROJECT = "demo-receipts", HOST = "127.0.0.1";
const ALL_PORTS = [...P.emulatorPorts, P.app, ...P.phones, ...P.phones.map((x) => x + 10), P.stage, P.upload];
const LOGS = setPaths(K).logs;
mkdirSync(LOGS, { recursive: true });
const RUN_LOG = path.join(LOGS, "full-test-run.log");
// the stand-in live photo goes here, not on the real Desktop (run.mjs: DEMO_DESKTOP)
const DESKTOP = path.join(LOGS, "desktop");
rmSync(DESKTOP, { recursive: true, force: true }); mkdirSync(DESKTOP, { recursive: true });

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 6).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
const note = (s) => console.log("       " + s);

const family = readFamily(), day1 = readDay1(), live = JSON.parse(readFileSync(LIVE_PATHS.live, "utf8"));
const voidSays = (who) => live.fakeVoided.steps.find((x) => x.member === who).comment; // what the bot writes under the voided post
const CODE = family.party.code, PP = "parties/" + CODE, FAKE = live.fakeVoided.postId;
const UID = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
const KEY = Object.fromEntries(family.members.map((m) => [m.uid, m.key]));
const NAME = Object.fromEntries(family.members.map((m) => [m.key, m.name]));
const PASSWORD = family.login.password; // only to make sure it is never printed

const canBind = (port) => new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(port, HOST, () => s.close(() => res(true))); });
function request(port, method, p, { headers = {}, body = null, host = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: HOST, port, method, path: p, agent: false, timeout: 10000, headers: { ...(host ? { Host: host } : {}), ...headers } }, (res) => {
      const parts = []; res.on("data", (d) => parts.push(d));
      res.on("end", () => { const t = Buffer.concat(parts).toString(); let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, headers: res.headers, text: t, json }); });
    });
    r.on("timeout", () => r.destroy(new Error("no answer in 10 s"))); r.on("error", reject);
    r.end(body || undefined);
  });
}

/* ---------------- 0. the ports must be free: this test starts the demo itself */
const busy = [];
for (const p of ALL_PORTS) if (!(await canBind(p))) busy.push(p);
if (busy.length) { console.error(`Port set ${K} is busy (${busy.join(", ")}): a demo or test is running on it. Stop it, or use another set (DEMO_PORT_SET=9).`); process.exit(1); }

/* ---------------- 1. start the demo */
const args = ["scripts/demo/run.mjs", "--ports", String(K), "--no-open"];
console.log(`\nthe demo on port set ${K}: node ${args.join(" ")}`);
let out = "", exited = null;
const t0 = Date.now();
const demo = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(K), NO_UPDATE_NOTIFIER: "1", DEMO_DESKTOP: DESKTOP }, stdio: ["ignore", "pipe", "pipe"] });
demo.stdout.on("data", (d) => { out += d; }); demo.stderr.on("data", (d) => { out += d; });
demo.on("exit", (code, sig) => { exited = { code, sig }; });
const stopDemo = async () => {
  if (exited) return exited;
  demo.kill("SIGTERM");
  for (let i = 0; i < 120 && !exited; i++) await sleep(250);
  if (!exited) { demo.kill("SIGKILL"); await sleep(1000); }
  return exited;
};
process.on("exit", () => { try { writeFileSync(RUN_LOG, out); } catch {} if (!exited) try { demo.kill("SIGKILL"); } catch {} });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => { await stopDemo(); process.exit(130); });

const ready = await until(() => /READY\s+Receipts demo/.test(out) && /Ctrl-C stops everything/.test(out) ? true : (exited ? "exit" : false), "READY", 240000).catch(() => false);
const readySecs = Math.round((Date.now() - t0) / 1000);
if (ready !== true) {
  console.log("  FAIL the demo didn't get to READY" + (exited ? ` (it exited: ${JSON.stringify(exited)})` : "") + "\n" + out.split("\n").slice(-25).map((l) => "       " + l).join("\n"));
  await stopDemo(); writeFileSync(RUN_LOG, out); process.exit(1);
}
const block = out.slice(out.lastIndexOf("READY"));
const health = (await request(P.app, "GET", "/__health")).json;
let OFFSET = Number(health.clockOffset) || 0; // a reset puts the clock back to Monday 09:30: a new one
const clock = () => Date.now() + OFFSET;
console.log(`READY after ${readySecs} s; the app's clock: ${new Date(clock()).toString()}`);

await check("READY: stage, the four phones, the Day-1 email, the photo page, the bot on, the Monday clock; no password anywhere", () => {
  assert(block.includes(`http://${HOST}:${P.stage}/`), "stage URL");
  for (const p of [P.app, ...P.phones]) assert(block.includes(`:${p}`), "phone port " + p);
  assert(/Day 1\s+sign up as .*ollie@example\.com/.test(block.replace(/\x1b\[[0-9;]*m/g, "")), "the Day-1 email");
  assert(block.includes(`http://${HOST}:${P.upload}/`), "the photo page");
  assert(/Live bot\s+on/.test(block.replace(/\x1b\[[0-9;]*m/g, "")), "the bot is on");
  assert(/Clock\s+the phones start on Monday, .*9:30/.test(block.replace(/\x1b\[[0-9;]*m/g, "")), "the Clock line");
  assert(!/rehears/i.test(block.split("Photos")[0]), "no talk of a rehearsal");
  // no demo/gullick/live/workout.*: a stand-in on the (test) Desktop, said loudly; with one: that photo
  const hasLive = (() => { try { return readdirSync(path.join(ROOT, "demo", "gullick", "live")).some((n) => /^workout\.(jpe?g|png|heic|heif)$/i.test(n)); } catch { return false; } })();
  const lp = path.join(DESKTOP, "receipts-workout.jpg");
  if (!hasLive) {
    assert(/Live photo .*STAND-IN/.test(block.replace(/\x1b\[[0-9;]*m/g, "")), "READY says the live photo is a stand-in");
    assert(existsSync(lp) && readFileSync(lp).subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), "a JPEG stand-in at " + lp);
  }
  eq(health.seededFor && Number.isFinite(Date.parse(health.seededFor)), true, "/__health says what the family was seeded for");
  eq([health.mondayFor, health.seededFor, health.rehearsalFor], [mondayMorning().toISOString(), mondayMorning().toISOString(), undefined], "a Monday 09:30");
  const since = Date.now() + OFFSET - Date.parse(health.mondayFor);
  assert(since >= 0 && since < 10 * 60000, `the phones' clock is ${Math.round(since / 1000)} s past it`);
  assert(block.includes(`npm run demo:reset -- --ports ${K}`), "the reset line names the set");
  assert(!out.includes(PASSWORD), "the password was printed");
  assert(!/Ports? (busy|already in use)|Unexpected error|FAILED/i.test(out), "no errors while starting");
  for (const w of [/Day 1: .* is free to sign up/, /Family bot watching/, /Photo upload page at/, /Seeded the Gullick Family/]) assert(w.test(out), "missing: " + w);
});
await check("every server answers: phones' /__health (same clock), stage, /__stage.json, /__stage/state, photo page, /__live", async () => {
  for (const p of [P.app, ...P.phones]) {
    const h = await request(p, "GET", "/__health");
    eq([h.status, h.json.app, h.json.clockOffset], [200, "receipts-demo", OFFSET], "phone " + p);
    const s = await request(p, "GET", "/__start?as=mom");
    eq(s.status, 200); assert(s.text.includes('"code":"GLKFM"'), "the sign-in helper on " + p);
    const app = await request(p, "GET", "/");
    assert(app.status === 200 && app.text.includes("demo-bridge.js"), "the app with the keys bridge on " + p);
  }
  const st = await request(P.stage, "GET", "/");
  eq(st.status, 200); assert(/frame-src/.test(st.headers["content-security-policy"]));
  const cfg = (await request(P.stage, "GET", "/__stage.json")).json;
  eq(cfg.phones.map((p) => [p.key, p.port]), [["ollie", P.app], ["mom", P.phones[0]], ["grandma", P.phones[1]], ["day1", P.phones[2]]]);
  eq(cfg.stageOrigin, `http://${HOST}:${P.stage}`); eq(cfg.invite.phone, "mom"); eq(cfg.freshSupported, true);
  const state = (await request(P.stage, "GET", "/__stage/state")).json;
  eq([state.generation, state.day1, state.clockOffset], [0, null, OFFSET]);
  const up = await request(P.upload, "GET", "/");
  eq(up.status, 200); assert(/nonce-/.test(up.headers["content-security-policy"] || ""), "the photo page's CSP");
  const ups = await request(P.upload, "GET", "/api/status");
  eq(ups.status, 200);
  const lv = (await request(P.app, "GET", "/__live")).json;
  eq([lv.running, lv.party, lv.counts.failed, lv.strayErrors], [true, CODE, 0, 0]);
  assert(Object.values(lv.watching).every(Boolean), "the bot watches everything: " + JSON.stringify(lv.watching));
  assert(Math.abs(Date.parse(lv.appNow) - clock()) < 60000, "the bot runs on the app's clock");
});
await check("each phone has its own way to Firestore (port + 10) and that way reaches the emulator; Ollie's goes direct", async () => {
  const cfgOf = async (port) => JSON.parse(/window\.RCPT_FIREBASE\s*=\s*(\{[\s\S]*\})\s*;/.exec((await request(port, "GET", "/firebase-config.js")).text)[1]).emulator;
  eq(await cfgOf(P.app), { auth: P.auth, firestore: P.firestore });
  for (const p of P.phones) {
    eq(await cfgOf(p), { auth: P.auth, firestore: p + 10 });
    const r = await request(p + 10, "GET", "/");
    eq(r.status, 200, "the Firestore emulator through " + (p + 10));
  }
});
await check("the reset routes refuse anything but npm run demo:reset: no token, a wrong one, a browser's headers, another Host, GET", async () => {
  const ctl = JSON.parse(readFileSync(path.join(LOGS, "control.json"), "utf8"));
  eq(ctl.set, K); eq(ctl.port, P.app);
  if (process.platform !== "win32") eq((await import("node:fs")).statSync(path.join(LOGS, "control.json")).mode & 0o077, 0, "control.json is readable by this user only");
  const T = { "X-Demo-Control": ctl.token };
  for (const [what, opts] of [
    ["no token", {}],
    ["wrong token", { headers: { "X-Demo-Control": "0".repeat(ctl.token.length) } }],
    ["short token", { headers: { "X-Demo-Control": ctl.token.slice(0, 10) } }],
    ["a page's Origin", { headers: { ...T, Origin: `http://${HOST}:${P.stage}` } }],
    ["Origin null", { headers: { ...T, Origin: "null" } }],
    ["Sec-Fetch-Site", { headers: { ...T, "Sec-Fetch-Site": "same-site" } }],
    ["a Referer", { headers: { ...T, Referer: `http://${HOST}:${P.stage}/` } }],
    ["another Host (DNS rebinding)", { headers: T, host: `evil.test:${P.app}` }],
    ["localhost Host", { headers: T, host: `localhost:${P.app}` }],
  ]) for (const route of ["/__reset-begin", "/__reset-done", "/__live/trigger?name=ambient"]) {
    const r = await request(P.app, "POST", route, opts);
    eq(r.status, what.startsWith("another Host") ? 421 : 403, `${route} with ${what}`); // a foreign Host never reaches a route (the phone server's Host check)
  }
  eq((await request(P.app, "GET", "/__reset-begin", { headers: T })).status, 405);
  eq((await request(P.stage, "GET", "/__stage/reload")).status, 404, "the stage only restarts phones on POST");
  const lv = (await request(P.app, "GET", "/__live")).json;
  eq(lv.running, true, "the bot is still running (nothing paused it)");
});

/* ---------------- 2. the show, played against the running demo */
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { host: HOST, port: P.firestore } }); // no rules: the demo's own are loaded
const serverDoc = async (p) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(p).get(); }); return d.exists ? d.data() : null; };
const serverDocs = async (p) => { let o; await env.withSecurityRulesDisabled(async (ctx) => { o = (await ctx.firestore().collection(p).get()).docs.map((d) => ({ id: d.id, ...d.data() })); }); return o; };
let devices = [];
async function open(key, { code = CODE, uid = UID[key], email = `${key}@${family.login.emailDomain}`, name = NAME[key], search = "", saved = null, wait = true } = {}) {
  const fs = env.authenticatedContext(uid).firestore();
  const c = createClient({ uid, fs, now: clock, search, saved: saved || [["rcpt:welcomed:" + code, "1"], ["rcpt:lastParty:" + uid, code], ["rcpt:lastParty", code], ["rcpt:actseen:" + code, String(clock())]] });
  c.fs = fs; c.signIn({ email }); devices.push(c);
  await c.ev(`onAuth(${JSON.stringify({ uid, email, displayName: name })})`);
  if (wait) await until(() => c.S.party && c.S.party.code === code && c.S.members[uid] && c.S.log.length > 0, key + " to open " + code, 20000);
  return c;
}
async function closeDevices() { for (const c of devices.splice(0)) { try { c.stop(); await c.ev("onAuth(null)"); await c.fs.terminate(); } catch {} } }
const board = (c) => Object.fromEntries(c.ev(`ranked(THIS_WEEK).map((r) => [${JSON.stringify(KEY)}[r.id] || r.id, { pts: r.pts, rank: r.rank }])`));
const want = live.ollieLivePost.steps;

async function playShow(run) {
  const ollie = await open("ollie"), mom = await open("mom"), grandma = await open("grandma");
  const W = ollie.ev("THIS_WEEK");
  await check(`${run}: Monday on Ollie's phone: #3 with 16, 5 behind Matthew (21), Joe sole last, the vote at 12 of 13`, () => {
    const b = board(ollie);
    eq([b.ollie.rank, b.ollie.pts, b.matthew.pts, b.matthew.rank, b.joe.pts], [3, 16, 21, 1, 0]);
    eq(Object.values(b).filter((r) => r.pts === 0).length, 1, "sole last");
    eq(Object.keys(ollie.S.punishments[W].ballots).length, 12);
  });
  let postId = null, tPost = 0;
  const landed = {};
  await check(`${run}: Ollie posts the Workout: "Posted. Up to #1", on Mom's and Grandma's phones at once`, async () => {
    await ollie.click("open-create"); await ollie.click("pick-task", { id: family.liveTask || "t_workout" });
    ollie.ev(`S.draftPhoto = ${JSON.stringify(FALLBACK_JPEG)}`); ollie.set("#log-note", "Monday lift before work (" + run + ")");
    tPost = Date.now();
    await ollie.click("confirm-log");
    assert(/Posted\. Up to #1/.test(ollie.lastToast()), "toast: " + ollie.lastToast());
    postId = ollie.S.log.filter((e) => e.memberId === UID.ollie).sort((a, b) => b.ts - a.ts)[0].id;
    await until(() => mom.S.log.some((e) => e.id === postId) && grandma.S.log.some((e) => e.id === postId), "Mom's and Grandma's phones", 5000);
    note(`on both phones after ${((Date.now() - tPost) / 1000).toFixed(1)} s; Ollie ${board(ollie).ollie.pts} pts`);
  });
  await check(`${run}: the family's reactions and comments land within 20 s, each once, and light Ollie's bell`, async () => {
    await until(async () => {
      const r = (await serverDoc(`${PP}/reactions/${postId}`)) || {}, c = (await serverDoc(`${PP}/comments/${postId}`)) || { items: [] };
      for (const [i, s] of want.entries()) {
        if (landed[i]) continue;
        if (s.react ? r[UID[s.member]] && r[UID[s.member]][s.react] : c.items.some((x) => x.authorId === UID[s.member] && x.text === s.comment)) landed[i] = Date.now() - tPost;
      }
      return Object.keys(landed).length === want.length;
    }, "every scripted step", 20000 - (Date.now() - tPost)).catch((e) => { throw new Error(e.message + `; landed ${Object.keys(landed).length}/${want.length}`); });
    const late = want.map((s, i) => landed[i] - s.afterMs);
    note(`landed after ${want.map((s, i) => (landed[i] / 1000).toFixed(1)).join(", ")} s (script ${want.map((s) => s.afterMs / 1000).join(", ")}); latest ${(Math.max(...Object.values(landed)) / 1000).toFixed(1)} s`);
    assert(Math.max(...late) < 5000, "a step came more than 5 s late: " + late.join(","));
    const c = (await serverDoc(`${PP}/comments/${postId}`)).items;
    for (const s of want.filter((x) => x.comment)) eq(c.filter((i) => i.text === s.comment).length, 1, "once: " + s.comment);
    await until(() => ollie.ev("activityUnseenCount()") >= want.length, "Ollie's bell", 5000);
  });
  await check(`${run}: void the fake run -> Matthew drops 21 -> 6; he and Nick comment under it`, async () => {
    const t = Date.now();
    await ollie.click("toggle-void", { id: FAKE });
    await until(() => board(ollie).matthew.pts === 6, "Matthew's points", 5000);
    await until(async () => { const c = await serverDoc(`${PP}/comments/${FAKE}`); return c && c.items.some((i) => i.authorId === UID.matthew && i.text === voidSays("matthew")) && c.items.some((i) => i.authorId === UID.nick && i.text === voidSays("nick")); }, "Matthew and Nick", 15000);
    note(`answers after ${((Date.now() - t) / 1000).toFixed(1)} s`);
    await until(() => (mom.S.comments[FAKE] || []).some((i) => i.text === voidSays("nick")), "Mom's phone shows it", 5000);
  });
  await check(`${run}: the last ballot decides it: "Rake the leaves" on every phone; Joe answers`, async () => {
    const t = Date.now();
    await ollie.click("approve-toggle", { period: W, key: "o0" });
    await ollie.click("submit-ballot", { period: W });
    await until(() => [ollie, mom, grandma].every((c) => c.S.punishments[W] && c.S.punishments[W].phase === "final"), "the result on all phones", 10000);
    eq(ollie.S.punishments[W].winner.text, "Rake the leaves");
    await until(async () => { const v = await serverDoc(`${PP}/punishments/${W}`); return v.appeal && v.appeal.text && v.appeal.by === NAME.joe; }, "Joe's comment", 12000);
    note(`Joe after ${((Date.now() - t) / 1000).toFixed(1)} s`);
  });
  await check(`${run}: Day 1: a fresh account makes the party; the stage gets its code; Mom joins; the family follows; Grandma posts first`, async () => {
    const pw = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now());
    const su = await (await fetch(`http://${HOST}:${P.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: day1.account.email, password: pw, returnSecureToken: true }) })).json();
    assert(su.localId, "the email is free to sign up: " + JSON.stringify(su.error && su.error.message));
    const c = await open("ollie", { uid: su.localId, email: day1.account.email, name: day1.account.name, saved: [], wait: false });
    await until(() => c.html.includes("Start a party"), "Let's get started", 10000);
    assert(c.html.includes("Try a demo team") || c.html.includes("demo team"), "the demo-team link on the start screen");
    c.ev(`S.onbMode = "create"; S.onbDraft = { ...S.onbDraft, partyName: ${JSON.stringify(day1.party.name)}, yourName: ${JSON.stringify(day1.account.name)}, taskCount: ${day1.tasks.count} }; S.draftAv.color = ${day1.account.colorIdx}; S.onbPartyMode = "themed";`);
    c.set("#f-theme", day1.tasks.description);
    await c.click("onb-theme-generate");
    await until(() => c.S.aiGen.status === "done", "the suggested tasks", 10000);
    await c.ev("finishCreate()");
    const st = await until(async () => { const s = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT }); return s.code ? s : null; }, "the party", 10000);
    const t = Date.now();
    await until(async () => ((await request(P.stage, "GET", "/__stage/state")).json.day1 || {}).code === st.code, "the stage to learn the Day-1 code", 10000);
    note(`party ${st.code} (${st.tasks.length} tasks); the stage had its code after ${((Date.now() - t) / 1000).toFixed(1)} s`);
    const m = await open("mom", { code: st.code, search: `?join=${st.code}&from=Ollie`, saved: [], wait: false });
    await sleep(300);
    m.set("#f-code", st.code); m.set("#f-name", NAME.mom);
    const tj = Date.now();
    await m.click("do-join");
    await until(() => m.S.party && m.S.party.code === st.code, "Mom in the party", 10000);
    await until(() => c.S.members[UID.mom], "the Day-1 phone shows Mom", 5000);
    const joiners = day1.joiners.map((j) => j.member), tb = Date.now();
    eq((await request(P.stage, "POST", "/__stage/beat", { headers: { "Content-Type": "application/json", Origin: `http://${HOST}:${P.stage}`, "Sec-Fetch-Site": "same-origin" }, body: JSON.stringify({ scene: "day1", beat: "family" }) })).status < 300, true, "the stage says: Everyone's in");
    await until(async () => (await serverDocs(`parties/${st.code}/members`)).length >= 2 + joiners.length, "the family", 12000);
    const all = (Date.now() - tb) / 1000; note(`all ${2 + joiners.length} in ${all.toFixed(1)} s after "Everyone's in"`);
    assert(all < 6, "the film says 13 at 4 s");
    await until(async () => (await serverDocs(`parties/${st.code}/log`)).length >= 1, "Grandma's first post", day1.firstPost.afterMs + 10000);
    note(`everyone in and Grandma's post ${((Date.now() - tj) / 1000).toFixed(1)} s after Mom joined`);
    const s = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT });
    eq(s.members.map((x) => x.key), ["day1", "mom", ...joiners]);
    const posts = await serverDocs(`parties/${st.code}/log`);
    eq(posts.map((p) => KEY[p.memberId]), ["grandma"]);
    await until(() => c.S.log.some((e) => e.id === posts[0].id), "the Day-1 phone shows Grandma's post", 5000);
  });
  await check(`${run}: the bot's bookkeeping: nothing failed`, async () => {
    const lv = (await request(P.app, "GET", "/__live")).json;
    eq([lv.running, lv.counts.failed], [true, 0], JSON.stringify(lv.errors));
    note(`bot: ${lv.counts.done} writes, ${lv.counts.skipped} skipped`);
  });
  await closeDevices();
}

await playShow("run 1");

/* ---------------- 2b. the interactive ad's room with simulated phones (what npm run demo:record -- --play does) */
const audienceUrl = ((await request(P.stage, "GET", "/__stage/state")).json.phone || {}).audienceUrl;
if (!audienceUrl) note("no Wi-Fi address, so no phone gateway: the simulated phones are not tried");
else await check("eight simulated phones through the audience link: names dealt, they answer, tap, and their reactions are really under Ollie's post; one of them is last", async () => {
  const stage = async (b) => { const r = await request(P.stage, "POST", "/__stage/room", { headers: { "Content-Type": "application/json", Origin: `http://${HOST}:${P.stage}`, "Sec-Fetch-Site": "same-origin" }, body: JSON.stringify(b) }); eq(r.status, 200, JSON.stringify(b) + " " + r.text.slice(0, 200)); return r.json; };
  const post = (await serverDocs(`${PP}/log`)).filter((e) => e.memberId === UID.ollie).sort((a, b) => b.ts - a.ts)[0], ids = (r) => Object.entries(r || {}).flatMap(([u, m]) => Object.keys(m).map((e) => u + e));
  const before = ids(await serverDoc(`${PP}/reactions/${post.id}`));
  const sim = await simRoom({ url: audienceUrl, n: 8 });
  try {
    await until(() => sim.phones === 8 && sim.people.every((p) => p && p.name), "eight phones", 15000);
    eq(new Set(sim.people.map((p) => p.name)).size, 8, "eight different people: " + sim.people.map((p) => p.name).join(", "));
    await stage({ do: "run" }); await stage({ do: "close", id: "promise" });
    await stage({ do: "open", id: "push", ms: 9000, lead: 700 }); await sleep(9700); const push = (await stage({ do: "close", id: "push" })).results.push;
    assert(push.people >= 5 && push.total > 60, JSON.stringify(push));
    await stage({ do: "open", id: "cheer", ms: 9000 }); await sleep(8000); const cheer = (await stage({ do: "close", id: "cheer" })).results.cheer;
    await until(() => sim.sent.reactions >= cheer.total, "their reactions in the app", 15000).catch((e) => { throw new Error(`${e.message}: ${sim.sent.reactions} of ${cheer.total}; ${sim.reactionError}`); });
    const now = ids(await serverDoc(`${PP}/reactions/${post.id}`)), v = await stage({ do: "last", stage: "dark" });
    assert(cheer.total >= 4 && now.length >= before.length, `${before.length} -> ${now.length}`);
    for (const w of cheer.who) assert(now.some((x) => x.startsWith(UID[w.key])), w.name + "'s is there");
    assert(v.reactions >= 1 && v.crowd === "full" && v.moment.on, JSON.stringify([v.reactions, v.crowd, v.moment]));
    note(`${push.total} taps (${push.outcome}), ${cheer.total} reactions: ${cheer.who.map((w) => w.name + " " + w.option).join(", ")}; kinds ${sim.people.map((p) => p.kind).join(", ")}`);
    await stage({ do: "last", stage: null }); await stage({ do: "lobby", fresh: true });
  } finally { sim.close(); }
});

/* ---------------- 3. npm run demo:reset, then the show again */
console.log(`\nnpm run demo:reset -- --ports ${K}`);
await check("reset: the running demo pauses its bot, wipes, reseeds, frees the Day-1 email, restarts the phones (generation 1), restarts the bot", async () => {
  const tr = Date.now();
  let rout = "";
  const code = await new Promise((resolve) => {
    const c = spawn(process.execPath, ["scripts/demo/run.mjs", "--reset", "--ports", String(K), "--no-open"], { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(K), DEMO_DESKTOP: DESKTOP }, stdio: ["ignore", "pipe", "pipe"] });
    c.stdout.on("data", (d) => (rout += d)); c.stderr.on("data", (d) => (rout += d));
    c.on("close", resolve);
  });
  const secs = (Date.now() - tr) / 1000;
  const plain = rout.replace(/\x1b\[[0-9;]*m/g, "");
  eq(code, 0, "exit code; output:\n" + plain.split("\n").slice(-15).join("\n"));
  for (const w of [/paused its family bot/, /Cleared Firestore/, /Cleared Auth/, /Seeded the Gullick Family/, /is free to sign up/, /every phone is restarting \(generation 1\)/, /family bot is watching again/, /READY\s+\(reset\)/]) assert(w.test(plain), "missing: " + w + "\n" + plain.split("\n").slice(-12).join("\n"));
  assert(/The app's clock goes back to Monday, .*9:30/.test(plain), "the clock goes back");
  const h = (await request(P.app, "GET", "/__health")).json;
  eq([h.mondayFor, h.seededFor], [health.mondayFor, health.mondayFor], "the same Monday");
  assert(h.clockOffset < OFFSET && Date.now() + h.clockOffset - Date.parse(h.mondayFor) < 5 * 60000, "09:30 again");
  OFFSET = h.clockOffset;
  assert(!plain.includes(PASSWORD), "the password was printed");
  note(`reset took ${secs.toFixed(1)} s`);
  const st = (await request(P.stage, "GET", "/__stage/state")).json;
  eq([st.generation, st.day1], [1, null], "the stage's state after the reset");
  const lv = (await request(P.app, "GET", "/__live")).json;
  eq([lv.running, lv.counts.done, lv.counts.failed], [true, 0, 0], "a fresh bot");
  assert(/stopped for the reset/.test(out) && /Reset done: the stage is restarting every phone \(generation 1\)/.test(out), "the demo's own terminal says so");
  const d = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT });
  eq([d.uid, d.code], [null, null], "the Day-1 account is gone");
  const flags = await serverDoc(`${PP}/flags/${FAKE}`);
  assert(!(flags && flags.voters && flags.voters[UID.ollie]), "the fake is not voided any more");
});
await check("after the reset the bot stays quiet: no writes of its own in 8 s", async () => {
  await sleep(8000);
  const lv = (await request(P.app, "GET", "/__live")).json;
  eq(lv.counts.done, 0, JSON.stringify(lv.fired.filter((f) => f.ok && f.as).map((f) => f.what)));
});
await playShow("run 2");

/* ---------------- 4. stop */
/* ---------------- 3b. the review's safety nets, against the real run */
console.log("\nDay 1 safety nets (a typo in the email, the stage's \"Everyone's in\", Shift+R)");
await check("a typo'd Day-1 email still makes the Day 1 party; the stage's \"Everyone's in\" brings the family without Mom (going back within 3 s cancels it)", async () => {
  const typo = day1.account.email.replace("@", "@typo.");
  const pw = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now());
  const su = await (await fetch(`http://${HOST}:${P.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: typo, password: pw, returnSecureToken: true }) })).json();
  assert(su.localId, "the typo account: " + JSON.stringify(su.error));
  const c = await open("ollie", { uid: su.localId, email: typo, name: day1.account.name, saved: [], wait: false });
  await until(() => c.html.includes("Start a party"), "Let's get started", 10000);
  const before = new Set((await serverDocs("parties")).map((x) => x.id));
  c.ev(`S.onbMode = "create"; S.onbDraft = { ...S.onbDraft, partyName: ${JSON.stringify(day1.party.name)}, yourName: ${JSON.stringify(day1.account.name)}, taskCount: ${day1.tasks.count} }; S.onbPartyMode = "personal";`);
  await c.ev("finishCreate()");
  const code = await until(async () => { const n = (await serverDocs("parties")).find((x) => !before.has(x.id) && x.ownerId === su.localId); return n ? n.id : null; }, "the party", 10000);
  await until(async () => ((await request(P.stage, "GET", "/__stage/state")).json.day1 || {}).code === code, "the stage to get the typo party's code", 10000);
  assert(/typo\?/.test(out) && out.includes(typo), "the demo's terminal names the other email");
  const page = { Origin: `http://${HOST}:${P.stage}`, "Sec-Fetch-Site": "same-origin", "Content-Type": "text/plain;charset=UTF-8" };
  const beat = (scene, id) => request(P.stage, "POST", "/__stage/beat", { headers: page, body: JSON.stringify({ scene, beat: id }) });
  // a double press on the clicker: "Everyone's in", then straight back to "Mom joins": nothing happens
  eq((await beat("day1", "family")).status, 200); eq((await beat("day1", "join")).status, 200);
  await sleep(4000);
  eq((await serverDocs(`parties/${code}/members`)).length, 1, "nobody joined after going back");
  // other beats never start it
  await beat("later", "post"); await beat("day1", "invite");
  await sleep(3500);
  eq((await serverDocs(`parties/${code}/members`)).length, 1, "nobody joined on other beats");
  const t = Date.now();
  eq((await beat("day1", "family")).status, 200);
  const joiners = day1.joiners.map((j) => j.member);
  await until(async () => (await serverDocs(`parties/${code}/members`)).length >= 1 + joiners.length, "the family", 3000 + Math.max(...day1.joiners.map((j) => j.afterMs)) + 10000);
  note(`the family was in ${((Date.now() - t) / 1000).toFixed(1)} s after the beat (3 s grace + the joiners' ${Math.max(...day1.joiners.map((j) => j.afterMs)) / 1000} s)`);
  eq(await serverDoc(`parties/${code}/members/${UID.mom}`), null, "Mom is left for the presenter");
  assert(/the family joins now/.test(out), "the demo's terminal says the stage started the family");
  eq(((await request(P.app, "GET", "/__live")).json.day1 || []).find((d) => d.code === code).reason, "started by hand");
  await closeDevices();
});
await check("Shift+R in Day 1 (POST /__stage/day1-reset from the stage page): the Day-1 email is free again; another page gets 403", async () => {
  eq((await request(P.stage, "POST", "/__stage/day1-reset", { headers: { Origin: "http://evil.example" } })).status, 403);
  // run 2's Day 1 signed up with the Day-1 email (if it didn't get that far, sign up here): the presenter then pressed Shift+R
  let before = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT });
  if (!before.uid) {
    const pw = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now());
    const su = await (await fetch(`http://${HOST}:${P.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: day1.account.email, password: pw, returnSecureToken: true }) })).json();
    assert(su.localId, "the Day-1 sign-up: " + JSON.stringify(su.error));
    before = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT });
  }
  assert(before.uid, "the Day-1 email is taken before");
  const r = await request(P.stage, "POST", "/__stage/day1-reset", { headers: { Origin: `http://${HOST}:${P.stage}`, "Sec-Fetch-Site": "same-origin" } });
  eq([r.status, r.json.ok, r.json.accountDeleted], [200, true, true], r.text);
  const after = await day1Status({ env, authHost: `${HOST}:${P.auth}`, firestoreHost: `${HOST}:${P.firestore}`, projectId: PROJECT });
  eq([after.uid, after.code], [null, null], "the Day-1 account and party are gone");
  eq((await request(P.app, "GET", "/__health")).json.app, "receipts-demo", "the demo is still up");
});
await check("one reset at a time: a second /__reset-begin gets 409, and npm run demo:reset then stops without wiping anything", async () => {
  const T = { "X-Demo-Control": JSON.parse(readFileSync(path.join(LOGS, "control.json"), "utf8")).token };
  const gen = (await request(P.stage, "GET", "/__stage/state")).json.generation;
  eq((await request(P.app, "POST", "/__reset-begin", { headers: T })).status, 200, "the first reset begins");
  try {
    const again = await request(P.app, "POST", "/__reset-begin", { headers: T });
    eq(again.status, 409, "a second one while it runs");
    let rout = "";
    const code = await new Promise((resolve) => {
      const c = spawn(process.execPath, ["scripts/demo/run.mjs", "--reset", "--ports", String(K), "--no-open"], { cwd: ROOT, env: { ...process.env, DEMO_PORT_SET: String(K), DEMO_DESKTOP: DESKTOP }, stdio: ["ignore", "pipe", "pipe"] });
      c.stdout.on("data", (d) => (rout += d)); c.stderr.on("data", (d) => (rout += d));
      c.on("close", resolve);
    });
    const plain = rout.replace(/\x1b\[[0-9;]*m/g, "");
    assert(code !== 0 && /Another reset is still running/.test(plain) && /Nothing was wiped/.test(plain) && !/Cleared Firestore/.test(plain), "exit " + code + ":\n" + plain.split("\n").slice(-8).join("\n"));
    const lead = await serverDoc(`${PP}`);
    assert(lead, "the party is still there");
  } finally {
    eq((await request(P.app, "POST", "/__reset-done", { headers: T })).status, 200, "the first reset finishes");
  }
  eq((await request(P.stage, "GET", "/__stage/state")).json.generation, gen + 1, "one new generation");
});
await check("the phone servers refuse a foreign Host (DNS rebinding can't read the sign-in helper)", async () => {
  const r = await request(P.phones[0], "GET", "/__start?as=mom", { host: `rebind.example:${P.phones[0]}` });
  eq(r.status, 421); assert(!r.text.includes("GLKFM"));
});

await env.cleanup();
console.log("\nstopping the demo (SIGTERM)");
await check("SIGTERM stops everything it started: every port of the set is free, control.json is gone", async () => {
  const ts = Date.now();
  const e = await stopDemo();
  assert(e && (e.code === 0 || e.sig === "SIGTERM"), "exit: " + JSON.stringify(e));
  note(`stopped in ${((Date.now() - ts) / 1000).toFixed(1)} s`);
  await sleep(1000);
  const still = [];
  for (const p of ALL_PORTS) if (!(await canBind(p))) still.push(p);
  eq(still, [], "ports still taken");
  eq(existsSync(path.join(LOGS, "control.json")), false, "control.json left behind");
  assert(/Stopped\. Everything this script started is shut down/.test(out), "the goodbye line");
});
writeFileSync(RUN_LOG, out);
// the emulators' debug logs are big (25 MB a run) and only useful after a failure
if (!failed) for (const f of ["firestore-debug.log", "firebase-debug.log"]) rmSync(path.join(LOGS, f), { force: true });
console.log(`\n${passed} passed, ${failed} failed  (the demo's output: ${path.relative(ROOT, RUN_LOG)})`);
process.exit(failed ? 1 : 0);
