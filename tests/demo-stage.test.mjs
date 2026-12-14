// The stage show's plumbing, without emulators: scripts/demo/stage.mjs (stageConfig and the stage server's routes, the
// reset generation), the helpers of scripts/demo/run.mjs (parseArgs and its flags, the port sets, the build post-processing,
// the phone servers and their TCP pass-through, the rehearsal clock, the sign-in helper's data) and the contract of
// scripts/demo/photos.py --slots / --list (what the photo upload page and the shooting list read).
//
//   DEMO_PORT_SET=8 node tests/demo-stage.test.mjs      (npm run test:demo-show runs it on set 8)
//
// It binds a few ports of ITS port set (stage, app, phones.0 + 10, phones.1) and never one of set 0: without DEMO_PORT_SET
// it uses set 8, and it refuses set 0 (the real demo's).
import http from "node:http";
import net from "node:net";
import path from "node:path";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, symlinkSync } from "node:fs";
import { ROOT, portSet, portSetIndex, setPaths, emulatorConfig } from "../scripts/demo/ports.mjs";
import { stageConfig, createStageServer, resolvePort, invitePath, freshSupported, STAGE_FILES, BRIDGE_SOURCE } from "../scripts/demo/stage.mjs";

const K = process.env.DEMO_PORT_SET ? portSetIndex() : 8;
if (K === 0) { console.error("tests/demo-stage.test.mjs binds the stage's ports, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); process.exit(1); }
process.env.DEMO_PORT_SET = String(K); // run.mjs's parseArgs default reads it
const P = portSet(K);
const run = await import("../scripts/demo/run.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 5).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
function throws(fn, re, msg) {
  try { fn(); } catch (e) { if (re && !re.test(String(e && e.message))) throw new Error((msg || "wrong error") + ": " + (e && e.message)); return; }
  throw new Error((msg || "expected an error") + " (none thrown)");
}
const note = (s) => console.log("       " + s);
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const family = readJson(STAGE_FILES.family), stageJson = readJson(STAGE_FILES.stage), day1 = readJson(STAGE_FILES.day1);
const SET0 = new Set([...portSet(0).emulatorPorts, portSet(0).app, ...portSet(0).phones, ...portSet(0).phones.map((p) => p + 10), portSet(0).stage, portSet(0).upload, portSet(0).mobile, portSet(0).mobileFirestore, portSet(0).mobileAuth]);

const TMP = mkdtempSync(path.join(ROOT, "demo", ".logs", "stage-test-"));
const cleanup = () => rmSync(TMP, { recursive: true, force: true });
process.on("exit", cleanup);

/* plain node:http, so a test controls every header (Host, Origin, Sec-Fetch-*) */
function request(port, method, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers, timeout: 5000, agent: false }, (res) => { // agent: false = a new connection each time (servers here come and go)
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => {
        const buf = Buffer.concat(parts);
        let json = null; try { json = JSON.parse(buf.toString()); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text: buf.toString(), json });
      });
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("no answer in 5 s")));
    r.on("error", reject);
    r.end(body || undefined);
  });
}
const listen = (s, port) => new Promise((res, rej) => {
  s.once("error", (e) => rej(e.code === "EADDRINUSE" ? new Error(`port ${port} (port set ${K}) is in use: is a demo or test running on set ${K}?`) : e));
  s.listen(port, "127.0.0.1", () => res(s));
});
const close = (s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });

/* ================================================================================================ 1. the port sets */
console.log(`\nport sets (this run: set ${K})`);
await check("every set is the same layout moved by 20000 + 1000k; no set reuses a set-0 port; each has its own folders", () => {
  for (let k = 1; k <= 9; k++) {
    const p = portSet(k), all = [...p.emulatorPorts, p.app, ...p.phones, ...p.phones.map((x) => x + 10), p.stage, p.upload, p.mobile, p.mobileFirestore, p.mobileAuth];
    eq(new Set(all).size, all.length, `set ${k} ports are distinct`);
    for (const x of all) { assert(!SET0.has(x), `set ${k} uses set-0 port ${x}`); assert(x >= 20000 + 1000 * k && x < 21000 + 1000 * k, `set ${k} port ${x} out of its range`); }
    eq(setPaths(k).site, path.join(ROOT, "demo", ".site-" + k)); eq(setPaths(k).logs, path.join(ROOT, "demo", ".logs", "set-" + k));
    const c = emulatorConfig(k);
    eq([c.emulators.auth.port, c.emulators.firestore.port, c.emulators.firestore.websocketPort, c.emulators.hub.port, c.emulators.logging.port], [p.auth, p.firestore, p.websocket, p.hub, p.logging]);
    eq(c.emulators.ui.enabled, false);
  }
  eq([P.firestore, P.auth, P.app, P.phones, P.stage, P.upload], [20000 + 1000 * K + 88, 20000 + 1000 * K + 99, 20000 + 1000 * K + 55, [56, 57, 58].map((x) => 20000 + 1000 * K + x), 20000 + 1000 * K + 59, 20000 + 1000 * K + 70]);
  for (const bad of ["10", "-1", "1.5", "x"]) throws(() => portSetIndex(bad), /0 to 9/);
  eq([portSetIndex(""), portSetIndex(null), portSetIndex("3"), portSetIndex()], [0, 0, 3, K], "empty and null are set 0; no argument reads DEMO_PORT_SET");
});

await check("no port of any set (0-9) is one browsers refuse to open (the Fetch 'bad port' list: Chrome shows ERR_UNSAFE_PORT)", async () => {
  // the list Node's own fetch enforces (and Chrome's net/base/port_util.cc has the same one); the static list is the fallback
  let bad = null;
  try { const { createRequire } = await import("node:module"); bad = createRequire(import.meta.url)("undici/lib/web/fetch/constants.js").badPortsSet; } catch {}
  if (!bad || !bad.has || !bad.has("5060")) bad = new Set(["1", "7", "9", "11", "13", "15", "17", "19", "20", "21", "22", "23", "25", "37", "42", "43", "53", "69", "77", "79", "87", "95", "101", "102", "103", "104", "109", "110", "111", "113", "115", "117", "119", "123", "135", "137", "139", "143", "161", "179", "389", "427", "465", "512", "513", "514", "515", "526", "530", "531", "532", "540", "548", "554", "556", "563", "587", "601", "636", "989", "990", "993", "995", "1719", "1720", "1723", "2049", "3659", "4045", "4190", "5060", "5061", "6000", "6566", "6665", "6666", "6667", "6668", "6669", "6679", "6697", "10080"]);
  for (let k = 0; k <= 9; k++) {
    const p = portSet(k), all = [...p.emulatorPorts, p.app, ...p.phones, ...p.phones.map((x) => x + 10), p.stage, p.upload, p.mobile, p.mobileFirestore, p.mobileAuth];
    for (const x of all) assert(!bad.has(String(x)), `set ${k}: port ${x} is on the browsers' bad-port list`);
  }
  eq(portSet(0).stage, 5059, "the stage of set 0");
  // Node's fetch really refuses a listed port without connecting anywhere (5061 is on the list and no demo uses it)
  const err = await fetch("http://127.0.0.1:5061/", { signal: AbortSignal.timeout(2000) }).then(() => null, (e) => String((e.cause && e.cause.message) || e.message));
  assert(err && /bad port/i.test(err), "Node's fetch on a bad port said: " + err);
});

/* ================================================================================================ 2. stageConfig (pure) */
console.log("\nstage.json, day1.json and family.json -> the stage's config");
const cfg = stageConfig({ ports: P, family, stage: stageJson, day1, freshOk: true });
await check("phones: Ollie on the app port, Mom phones.0, Grandma phones.1, the Day-1 phone phones.2 (fresh); all on 127.0.0.1 of this set", () => {
  eq(cfg.phones.map((p) => [p.key, p.member, p.port]), [["ollie", "ollie", P.app], ["mom", "mom", P.phones[0]], ["grandma", "grandma", P.phones[1]], ["day1", null, P.phones[2]]]);
  for (const p of cfg.phones) {
    eq(p.origin, `http://127.0.0.1:${p.port}`);
    assert(p.startUrl.startsWith(p.origin + "/"), p.startUrl);
    assert(!SET0.has(p.port), "a set-0 port on the stage of set " + K);
    for (const k of ["key", "member", "label", "sub", "port", "origin", "startUrl", "freshFallback"]) assert(k in p, `phone ${p.key} has no ${k}`);
  }
  eq(cfg.phones.map((p) => p.startUrl.slice(p.origin.length)), ["/__start?as=ollie", "/__start?as=mom", "/__start?as=grandma", "/__start?fresh=1"]);
  eq(cfg.phones.map((p) => p.label), ["Ollie", "Mom", "Grandma", "Day 1"]);
  eq(cfg.phones.some((p) => p.freshFallback), false);
});
await check("scenes: Title, Day 1 (Day-1 phone + Mom), Five weeks later (Mom | Ollie | Grandma), Coming next; 4:40 in all", () => {
  eq(cfg.scenes.map((s) => [s.key, s.kind]), [["title", "title"], ["day1", "phones"], ["later", "phones"], ["next", "cards"]]);
  eq(cfg.scenes[1].phones.map((p) => p.key), ["day1", "mom"]);
  eq(cfg.scenes[2].phones.map((p) => p.key), ["mom", "ollie", "grandma"]);
  const sizes = Object.fromEntries(cfg.scenes[2].phones.map((p) => [p.key, p.size]));
  assert(sizes.ollie >= sizes.mom && sizes.ollie >= sizes.grandma, "Ollie's phone is the biggest in scene 3");
  eq(cfg.scenes.reduce((a, s) => a + s.budgetSec, 0), 280, "budget seconds (4:40)");
  eq(cfg.scenes[1].beats.map((b) => b.id), ["signup", "create", "invite", "join", "family"]);
  eq(cfg.scenes[1].beats.filter((b) => b.action).map((b) => [b.id, b.action]), [["join", "invite"]]);
  eq(cfg.scenes[2].beats.map((b) => b.id), ["home", "post", "void", "vote", "standings"]);
  for (const s of cfg.scenes) for (const b of s.beats) for (const k of ["id", "label", "caption", "action"]) assert(k in b, `beat ${s.key}/${b.id} has no ${k}`);
  eq(cfg.scenes[2].restartOnEnter, ["mom"]);
  // Day 1: Mom's phone is locked until the invite; "Everyone's in" brings the family (run.mjs reads "bot" from stage.json)
  eq(cfg.scenes[1].phones.map((p) => [p.key, p.hold]), [["day1", null], ["mom", "invite"]]);
  eq(cfg.scenes[2].phones.every((p) => p.hold === null), true, "no lock screen five weeks later");
  eq(stageJson.scenes[1].beats.filter((b) => b.bot).map((b) => [b.id, b.bot]), [["family", "day1"]]);
  eq(stageConfig({ ports: P, family, stage: { ...stageJson, scenes: [{ key: "s", phones: [{ key: "mom", hold: "sometimes" }] }] } }).scenes[0].phones[0].hold, null, "only 'invite' holds");
});
await check("the invite: Mom's phone opens day1.json's joinPath from the Day-1 phone, as Ollie, to 'Gullick Family'", () => {
  eq(cfg.invite, { phone: "mom", fromPhone: "day1", inviteeName: "Mom", joinPath: day1.joinPath, fromName: day1.account.name, partyName: day1.party.name });
  eq(invitePath(cfg.invite.joinPath, "ABC12", cfg.invite.fromName), "/?join=ABC12&from=Ollie");
  eq(invitePath("/?join={code}&from={name}", "AB&C", "Ollie & Co"), "/?join=AB%26C&from=Ollie%20%26%20Co", "codes and names are URL-encoded");
  eq(invitePath("/?join={code}&from={name}", "ABCDE", ""), "/?join=ABCDE&from=");
});
await check("the rest of the config: party GLKFM, an iPhone-sized device, title, six 'Coming next' cards, the keys bridge, 1 s polling", () => {
  eq(cfg.version, 1); eq(cfg.party, { name: "Gullick Family", code: "GLKFM" }); eq(cfg.device, { width: 390, height: 844 });
  eq(cfg.title.wordmark, "Receipts"); assert(cfg.title.pitch && cfg.title.lines.length >= 3, "title pitch and lines");
  const cards = cfg.comingNext.cards.map((c) => (c.title + " " + c.body).toLowerCase());
  eq(cards.length, 6);
  for (const [what, re] of [["App Store + push", /app store.*push|push.*app store/], ["QR", /qr/], ["Apple", /apple/], ["widgets", /widget/], ["AI", /\bai\b/], ["vote to void", /vote.*void|void.*vote/]]) assert(cards.some((c) => re.test(c)), "no card for " + what);
  eq(cfg.bridge, { source: BRIDGE_SOURCE }); eq(cfg.pollMs, 1000); eq(cfg.freshSupported, true); eq(cfg.statusBar, true);
});
await check("start.html supports ?fresh=1; without it the Day-1 phone falls back to '/' (and says so)", () => {
  eq(freshSupported(readFileSync(STAGE_FILES.start, "utf8")), true, "the real start.html");
  eq(freshSupported("<script>const q = new URLSearchParams(location.search); q.get('as')</script>"), false);
  const c = stageConfig({ ports: P, family, stage: stageJson, day1, freshOk: false });
  const d = c.phones.find((p) => p.key === "day1");
  eq([d.startUrl, d.freshFallback], [`http://127.0.0.1:${P.phones[2]}/`, true]);
});
await check("resolvePort: app, stage, upload, phones.0-2 and plain numbers; anything else is refused with the reason", () => {
  eq(["app", "stage", "upload", "phones.0", "phones.1", "phones.2", 1234].map((r) => resolvePort(P, r)), [P.app, P.stage, P.upload, ...P.phones, 1234]);
  throws(() => resolvePort(P, "phones.3"), /has no phones\.3/);
  throws(() => resolvePort(P, "firestore"), /must be "app" or "phones/);
  throws(() => resolvePort(P, "phones.10"), /must be/);
});
await check("a broken stage.json is refused with a message that names the problem", () => {
  const S = (patch) => ({ ...stageJson, ...patch });
  throws(() => stageConfig({ ports: P, family, stage: {} }), /needs "phones" and "scenes"/);
  throws(() => stageConfig({ ports: P, family, stage: S({ phones: [{ key: "x y", port: "app" }] }) }), /needs a "key"/);
  throws(() => stageConfig({ ports: P, family, stage: S({ phones: [{ key: "x", member: "nobody", port: "app" }] }) }), /isn't in family\.json/);
  throws(() => stageConfig({ ports: P, family, stage: S({ phones: [{ key: "x", port: "app", start: "http://evil.test/" }] }) }), /must begin with \//);
  throws(() => stageConfig({ ports: P, family, stage: S({ scenes: [{ key: "s", kind: "phones", phones: [{ key: "ghost" }] }] }) }), /isn't in "phones"/);
  throws(() => stageConfig({ ports: P, family, stage: S({ scenes: [{ key: "s", kind: "phones", phones: [] }] }) }), /with no phones/);
  const c = stageConfig({ ports: P, family, stage: S({ scenes: [{ key: "s", phones: [{ key: "ollie", size: 9 }, { key: "mom", size: -1 }], restartOnEnter: ["ollie", "ghost"] }] }), day1: null });
  eq(c.scenes[0].phones.map((p) => p.size), [1.5, 1], "sizes are clamped"); eq(c.scenes[0].restartOnEnter, ["ollie"]); eq(c.invite, null, "no day1.json, no invite");
  eq(c.scenes[0].kind, "phones"); eq(c.scenes[0].beats.length, 1, "a scene without beats gets one");
});

/* ================================================================================================ 3. the stage server */
console.log(`\nthe stage server (port ${P.stage})`);
const state = { generation: 0, day1Code: null, clockOffset: 0, throwIt: false, asyncIt: false };
const beats = [];
const getState = () => {
  if (state.throwIt) throw new Error("bot status broke");
  const s = { generation: state.generation, day1Code: state.day1Code, clockOffset: state.clockOffset };
  return state.asyncIt ? new Promise((r) => setTimeout(() => r(s), 20)) : s;
};
const stage = await listen(createStageServer({ ports: P, getState, onBeat: (b) => beats.push(b) }), P.stage);
const SP = P.stage;
await check("GET / is the stage page: no caching, nosniff, a CSP that frames only 127.0.0.1/localhost phones", async () => {
  const r = await request(SP, "GET", "/");
  eq(r.status, 200); assert(/text\/html/.test(r.headers["content-type"]));
  eq(r.text, readFileSync(STAGE_FILES.html, "utf8"));
  eq(r.headers["cache-control"], "no-store"); eq(r.headers["x-content-type-options"], "nosniff");
  const csp = r.headers["content-security-policy"] || "";
  for (const want of ["default-src 'self'", "frame-src http://127.0.0.1:* http://localhost:*", "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) assert(csp.includes(want), "CSP lacks " + want);
  const h = await request(SP, "HEAD", "/");
  eq([h.status, h.text], [200, ""]);
  eq((await request(SP, "GET", "/index.html")).status, 200);
});
await check("GET /__stage.json: the config above plus stageOrigin, as JSON, never cached", async () => {
  const r = await request(SP, "GET", "/__stage.json");
  eq(r.status, 200); assert(/application\/json/.test(r.headers["content-type"])); eq(r.headers["cache-control"], "no-store");
  eq(r.json.stageOrigin, `http://127.0.0.1:${P.stage}`);
  const { stageOrigin, ...rest } = r.json;
  eq(rest, JSON.parse(JSON.stringify(cfg)), "same as stageConfig() on the files");
  const keys = Object.keys(r.json).sort();
  eq(keys, ["bridge", "comingNext", "device", "freshSupported", "invite", "party", "phones", "pollMs", "scenes", "stageOrigin", "statusBar", "title", "version"]);
});
await check("GET /__stage/state: generation, boot, day1, clockOffset, beat (the page polls it every second)", async () => {
  const r = await request(SP, "GET", "/__stage/state");
  eq(r.status, 200);
  eq(Object.keys(r.json).sort(), ["beat", "boot", "clockOffset", "day1", "generation"]);
  eq([r.json.generation, r.json.day1, r.json.clockOffset, r.json.beat], [0, null, 0, null]);
  assert(Number.isInteger(r.json.boot) && Math.abs(r.json.boot - Date.now()) < 60000, "boot is when this server started");
});
let boot0 = null;
await check("reset generation: POST /__stage/reload bumps it (every phone restarts); run.mjs's own generation adds to it; boot stays", async () => {
  boot0 = (await request(SP, "GET", "/__stage/state")).json.boot;
  const a = await request(SP, "POST", "/__stage/reload");
  eq([a.status, a.json.generation], [200, 1]);
  eq((await request(SP, "POST", "/__stage/reload")).json.generation, 2);
  state.generation = 3; // run.mjs: /__reset-done -> show.generation++ (npm run demo:reset)
  const s = (await request(SP, "GET", "/__stage/state")).json;
  eq([s.generation, s.boot], [5, boot0]);
  eq(stage.bumpGeneration(), 3, "bumpGeneration() for run.mjs");
  eq((await stage.stageState()).generation, 6);
  eq((await request(SP, "GET", "/__stage/reload")).status, 404, "a GET never restarts the phones");
});
await check("a restarted stage server is a new boot (the page treats that as a reset too)", async () => {
  const other = await listen(createStageServer({ ports: P, getState }), P.phones[1]);
  await new Promise((r) => setTimeout(r, 5));
  const s = (await request(P.phones[1], "GET", "/__stage/state")).json;
  await close(other);
  assert(Number.isInteger(s.boot) && s.boot >= boot0, "boot");
  eq(s.generation, state.generation, "a new server has no bumps of its own");
});
await check("the Day-1 code: upper-cased and trimmed when it looks like a party code, else null; clockOffset passes through", async () => {
  for (const [given, want] of [["abc12", { code: "ABC12" }], [" GLKFM ", { code: "GLKFM" }], ["AB", null], ["ABCDEF", null], ["AB-CD", null], [12345, null], [null, null]]) {
    state.day1Code = given;
    eq((await request(SP, "GET", "/__stage/state")).json.day1, want, JSON.stringify(given));
  }
  state.day1Code = null; state.clockOffset = 54000000;
  eq((await request(SP, "GET", "/__stage/state")).json.clockOffset, 54000000);
  state.clockOffset = 0;
});
await check("getState may be async; if it throws, /__stage/state still answers (with the error) and the page keeps polling", async () => {
  state.asyncIt = true;
  eq((await request(SP, "GET", "/__stage/state")).json.generation, state.generation + 3);
  state.asyncIt = false; state.throwIt = true;
  const r = await request(SP, "GET", "/__stage/state");
  eq(r.status, 200); eq(r.json.error, "bot status broke"); eq(r.json.generation, 3, "only the stage's own bumps");
  state.throwIt = false;
});
await check("POST /__stage/beat: the beat is remembered and handed to onBeat; junk is harmless", async () => {
  const r = await request(SP, "POST", "/__stage/beat", { body: JSON.stringify({ scene: "later", beat: "void" }) });
  eq([r.status, r.json], [200, { ok: true }]);
  const s = (await request(SP, "GET", "/__stage/state")).json;
  eq([s.beat.scene, s.beat.beat], ["later", "void"]); assert(Math.abs(s.beat.at - Date.now()) < 10000);
  eq(beats.map((b) => b.beat), ["void"]);
  eq((await request(SP, "POST", "/__stage/beat", { body: "{not json" })).status, 200);
  eq((await request(SP, "GET", "/__stage/state")).json.beat.scene, "");
});
await check("a huge POST body is dropped (the server never buffers it) and the server keeps answering", async () => {
  await request(SP, "POST", "/__stage/beat", { body: "x".repeat(64 * 1024) }).catch(() => null);
  eq((await request(SP, "GET", "/__health")).json, { app: "receipts-stage", ok: true });
});
await check("other routes: /__health, 404, favicon 204, 405 with Allow for PUT/DELETE and POSTs elsewhere", async () => {
  eq((await request(SP, "GET", "/__health")).json, { app: "receipts-stage", ok: true });
  eq((await request(SP, "GET", "/nope")).status, 404);
  eq((await request(SP, "GET", "/../package.json")).status, 404);
  eq((await request(SP, "GET", "/favicon.ico")).status, 204);
  const put = await request(SP, "PUT", "/");
  eq([put.status, put.headers.allow], [405, "GET, HEAD, POST"]);
  const post = await request(SP, "POST", "/");
  eq([post.status, post.headers.allow], [405, "GET, HEAD"]);
  eq((await request(SP, "DELETE", "/__stage/state")).status, 405);
});
await check("only the stage page or the demo itself may POST: another page (any origin, a phone's port, a rebound Host) gets 403", async () => {
  const gen = async () => (await request(SP, "GET", "/__stage/state")).json.generation;
  const g0 = await gen(), beat0 = JSON.stringify((await request(SP, "GET", "/__stage/state")).json.beat);
  for (const h of [{ Origin: "http://evil.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }, { "Sec-Fetch-Site": "same-site", Origin: `http://127.0.0.1:${P.app}` },
    { Origin: `http://127.0.0.1:${P.phones[0]}` }, { Host: `evil.example:${SP}` }, { Host: `evil.example:${SP}`, Origin: `http://evil.example:${SP}` }, { Host: `127.0.0.1:${SP + 1}` }]) {
    eq((await request(SP, "POST", "/__stage/reload", { headers: h })).status, 403, "reload " + JSON.stringify(h));
    eq((await request(SP, "POST", "/__stage/beat", { headers: h, body: JSON.stringify({ scene: "x", beat: "y" }) })).status, 403, "beat " + JSON.stringify(h));
  }
  eq(await gen(), g0, "nothing restarted the phones");
  eq(JSON.stringify((await request(SP, "GET", "/__stage/state")).json.beat), beat0, "the beat is unchanged");
  // the stage page itself (Chrome: Origin + Sec-Fetch-Site same-origin), also as localhost, and run.mjs (Node's fetch)
  eq((await request(SP, "POST", "/__stage/beat", { headers: { Origin: `http://127.0.0.1:${SP}`, "Sec-Fetch-Site": "same-origin" }, body: JSON.stringify({ scene: "later", beat: "vote" }) })).status, 200);
  eq((await request(SP, "POST", "/__stage/beat", { headers: { Host: `localhost:${SP}`, Origin: `http://localhost:${SP}`, "Sec-Fetch-Site": "same-origin" }, body: "{}" })).status, 200);
  eq((await request(SP, "POST", "/__stage/reload", { headers: { Origin: `http://127.0.0.1:${SP}`, "Sec-Fetch-Site": "same-origin" } })).status, 200);
  const r = await fetch(`http://127.0.0.1:${SP}/__stage/reload`, { method: "POST", signal: AbortSignal.timeout(2000) }); // run.mjs stageRestartPhones()
  eq(r.status, 200);
  eq(await gen(), g0 + 2);
});
await check("the stage server notes when a page last polled /__stage/state (run.mjs then doesn't open a second stage window)", async () => {
  const t = Date.now();
  stage.lastPollAt = 0;
  await request(SP, "GET", "/__stage.json"); await request(SP, "GET", "/");
  eq(stage.lastPollAt, 0, "only /__stage/state counts as an open page");
  await request(SP, "GET", "/__stage/state");
  assert(stage.lastPollAt >= t, "lastPollAt " + stage.lastPollAt);
  eq(await run.stagePageOpen(stage, t - run.STAGE_SEEN_WAIT_MS), true, "a page asked since the server started");
  eq(await run.stagePageOpen(stage, Date.now() + 1), false, "no page asked since then");
  eq(await run.stagePageOpen(null, 0), false);
});
await check("POST /__stage/day1-reset (Shift+R in Day 1): 501 without a hook here; foreign pages get 403", async () => {
  const r = await request(SP, "POST", "/__stage/day1-reset", { headers: { Origin: `http://127.0.0.1:${SP}`, "Sec-Fetch-Site": "same-origin" } });
  eq([r.status, r.json.ok], [501, false]);
  for (const h of [{ Origin: "http://evil.example" }, { "Sec-Fetch-Site": "cross-site" }, { Host: `evil.example:${SP}` }])
    eq((await request(SP, "POST", "/__stage/day1-reset", { headers: h })).status, 403, JSON.stringify(h));
  eq((await request(SP, "GET", "/__stage/day1-reset")).status, 404, "a GET does nothing");
});
await close(stage);
await check("POST /__stage/day1-reset with run.mjs's hook: called once per press, its answer passed on; a failing hook is a 500", async () => {
  let calls = 0, mode = "ok";
  const s = await listen(createStageServer({ ports: P, onDay1Reset: async () => { calls++; if (mode === "throw") throw new Error("emulator gone"); return mode === "ok" ? { ok: true, email: "x@example.com", accountDeleted: true, parties: ["ABCDE"] } : { ok: false, error: "nope" }; } }), P.stage);
  try {
    const page = { Origin: `http://127.0.0.1:${P.stage}`, "Sec-Fetch-Site": "same-origin" };
    const a = await request(P.stage, "POST", "/__stage/day1-reset", { headers: page });
    eq([a.status, a.json.ok, a.json.parties], [200, true, ["ABCDE"]]);
    const b = await fetch(`http://127.0.0.1:${P.stage}/__stage/day1-reset`, { method: "POST", signal: AbortSignal.timeout(2000) }); // a script on this Mac
    eq(b.status, 200);
    mode = "fail"; eq((await request(P.stage, "POST", "/__stage/day1-reset", { headers: page })).status, 500);
    mode = "throw"; const c = await request(P.stage, "POST", "/__stage/day1-reset", { headers: page });
    eq([c.status, c.json.error], [500, "emulator gone"]);
    await request(P.stage, "POST", "/__stage/day1-reset", { headers: { Origin: "http://evil.example" } });
    eq(calls, 4, "the foreign POST never reached the hook");
  } finally { await close(s); }
});
await check("a broken or missing stage.json shows its error as JSON (500), the page itself still loads; no day1.json = no invite", async () => {
  const bad = path.join(TMP, "bad-stage.json"), ghost = path.join(TMP, "ghost-stage.json"), noD1 = path.join(TMP, "no-day1.json");
  writeFileSync(bad, "{ not json");
  writeFileSync(ghost, JSON.stringify({ ...stageJson, scenes: [{ key: "x", kind: "phones", phones: [{ key: "ghost" }] }] }));
  for (const [file, re] of [[bad, /stage\.json .* isn't valid JSON/], [path.join(TMP, "missing.json"), /Can't read stage\.json/], [ghost, /isn't in "phones"/]]) {
    const s = await listen(createStageServer({ ports: P, stageFile: file }), P.stage);
    const r = await request(P.stage, "GET", "/__stage.json");
    const page = await request(P.stage, "GET", "/");
    await close(s);
    eq(r.status, 500); assert(re.test(r.json && r.json.error), "error: " + r.text);
    eq(page.status, 200);
  }
  const s = await listen(createStageServer({ ports: P, day1File: noD1 }), P.stage);
  const r = await request(P.stage, "GET", "/__stage.json");
  await close(s);
  eq([r.status, r.json.invite, r.json.phones.length], [200, null, 4]);
  throws(() => createStageServer({}), /needs the port set/);
});

/* ================================================================================================ 4. run.mjs: arguments */
console.log("\nscripts/demo/run.mjs: options");
const ahead = run.nextMondayMorning().getTime() - Date.now();
const soon = new Date(Date.now() + 2 * 3600000).toISOString();
await check("defaults: stage show, live bot on, Chrome opens, local SDK, this port set (DEMO_PORT_SET) and its app port", () => {
  const o = run.parseArgs([]);
  eq([o.open, o.live, o.classic, o.reset, o.rehearse, o.sdk, o.ports, o.port, o.now, o.also, o.help], [true, true, false, false, false, "local", K, P.app, null, null, false]);
});
await check("--no-live, --no-open, --classic, --reset, --also (lower-cased), --sdk cdn, -h", () => {
  eq(run.parseArgs(["--no-live"]).live, false);
  eq(run.parseArgs(["--no-open"]).open, false);
  eq(run.parseArgs(["--no-open", "--open"]).open, true);
  eq(run.parseArgs(["--classic"]).classic, true);
  const r = run.parseArgs(["--reset", "--ports", "2", "--no-open"]);
  eq([r.reset, r.ports, r.port, r.open], [true, 2, portSet(2).app, false], "what the photo page's apply runs");
  eq(run.parseArgs(["--also", "Mollie"]).also, "mollie");
  eq(run.parseArgs(["--also=Nick"]).also, "nick");
  eq(run.parseArgs(["--sdk", "cdn"]).sdk, "cdn");
  eq(run.parseArgs(["-h"]).help, true); eq(run.parseArgs(["--help"]).help, true);
});
await check("--ports <k> and --ports=<k> pick the set (and its app port unless --port says otherwise); bad values are refused", () => {
  eq([run.parseArgs(["--ports", "3"]).ports, run.parseArgs(["--ports", "3"]).port], [3, 23055]);
  eq(run.parseArgs(["--ports=4"]).port, 24055);
  eq(run.parseArgs(["--ports", "0"]).port, 5055, "set 0 is the real demo's (parsing only, nothing binds here)");
  eq(run.parseArgs(["--port", "6001", "--ports", "2"]).port, 6001);
  for (const bad of [["--ports", "10"], ["--ports", "x"], ["--ports", "-1"]]) throws(() => run.parseArgs(bad), /0 to 9/, bad.join(" "));
  throws(() => run.parseArgs(["--ports"]), /needs a value/);
  throws(() => run.parseArgs(["--ports", "--no-open"]), /needs a value/);
  throws(() => run.parseArgs(["--port", "80"]), /1024 to 65535/);
  throws(() => run.parseArgs(["--port", "abc"]), /1024 to 65535/);
});
await check("--rehearse [time]: next Monday 09:30 by default, or the time given (--rehearse=<t> too); must be 0-20 h ahead", () => {
  const o = run.parseArgs(["--rehearse", soon, "--no-open"]);
  eq([o.rehearse, o.now, o.open], [true, soon, false]);
  eq(run.parseArgs([`--rehearse=${soon}`]).now, soon);
  if (ahead > 0 && ahead < 20 * 3600000) {
    const d = run.parseArgs(["--rehearse", "--no-open", "--ports", "8"]);
    eq([d.rehearse, d.now, d.open, d.ports], [true, run.nextMondayMorning().toISOString(), false, 8], "--rehearse doesn't swallow the next option");
    note(`next Monday 09:30 is ${(ahead / 3600000).toFixed(1)} h ahead: --rehearse alone works today`);
  } else {
    throws(() => run.parseArgs(["--rehearse"]), /20 hours ahead/);
    note(`next Monday 09:30 is ${(ahead / 3600000).toFixed(1)} h ahead: --rehearse alone is refused today (as it should be)`);
  }
  throws(() => run.parseArgs(["--rehearse", new Date(Date.now() + 30 * 3600000).toISOString()]), /20 hours ahead/);
  throws(() => run.parseArgs(["--rehearse", new Date(Date.now() - 3600000).toISOString()]), /20 hours ahead/);
});
await check("--now must be a time; --sdk only local or cdn; unknown options are refused with the help text", () => {
  eq(run.parseArgs(["--now", "2026-12-14T09:30"]).now, "2026-12-14T09:30");
  throws(() => run.parseArgs(["--now", "Monday-ish"]), /--now must be a date/);
  throws(() => run.parseArgs(["--sdk", "unpkg"]), /local or cdn/);
  throws(() => run.parseArgs(["--bogus"]), /Unknown option --bogus[\s\S]*--no-live/);
  throws(() => run.parseArgs(["--no-lives"]), /Unknown option/);
});
await check("nextMondayMorning: Sunday evening -> tomorrow 09:30; Monday 08:00 -> that day; Monday 09:30 and later -> a week on", () => {
  const at = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi);
  eq(run.nextMondayMorning(at(2026, 12, 13, 18, 0)).getTime(), at(2026, 12, 14, 9, 30).getTime());
  eq(run.nextMondayMorning(at(2026, 12, 14, 8, 0)).getTime(), at(2026, 12, 14, 9, 30).getTime());
  eq(run.nextMondayMorning(at(2026, 12, 14, 9, 30)).getTime(), at(2026, 12, 21, 9, 30).getTime());
  eq(run.nextMondayMorning(at(2026, 12, 15, 1, 0)).getTime(), at(2026, 12, 21, 9, 30).getTime());
});

/* ================================================================================================ 5. run.mjs: helpers */
console.log("\nscripts/demo/run.mjs: port set, build, servers");
await check("usePortSet: every port, the build folder, the logs and the emulator config move together", () => {
  const p = run.usePortSet(K);
  eq([run.PORTS.set, run.PORTS.app, run.EMU_PORTS.firestore, run.EMU_PORTS.auth], [K, P.app, P.firestore, P.auth]);
  eq([run.PATHS.site, run.PATHS.logs, run.PATHS.emuConfig], [setPaths(K).site, setPaths(K).logs, setPaths(K).emuConfig]);
  eq(process.env.DEMO_PORT_SET, String(K)); eq(p.stage, P.stage);
  eq(run.stageUrl(), `http://127.0.0.1:${P.stage}/`);
});
await check("stagePorts: the phones, their Firestore pass-throughs (+10) and the stage; --port can't take one of them", () => {
  eq(run.stagePorts({ port: P.app }), [...P.phones, ...P.phones.map((x) => x + 10), P.stage]);
  eq(P.phones.map(run.phoneFirestorePort), P.phones.map((x) => x + 10));
  throws(() => run.stagePorts({ port: P.phones[0] }), /one of the stage's ports/);
  throws(() => run.stagePorts({ port: P.stage }), /one of the stage's ports/);
});
const SITE = path.join(TMP, "site");
mkdirSync(SITE);
writeFileSync(path.join(SITE, "index.html"), "<!doctype html><html><head><title>Receipts</title></head><body><div id=\"app\"></div><script src=\"app.js\"></script></body></html>\n");
writeFileSync(path.join(SITE, "app.js"), `"use strict";\nconst SDK_BASE = "${run.CDN_BASE}";\nwindow.__seen = { now: Date.now(), made: new Date().getTime(), fixed: new Date(0).getTime(), base: SDK_BASE };\n`);
writeFileSync(path.join(SITE, "app.css"), "body{margin:0}\n");
writeFileSync(path.join(SITE, "firebase-config.js"), "window.RCPT_FIREBASE = " + JSON.stringify({ apiKey: "demo-key", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 } }) + ";\n");
writeFileSync(path.join(SITE, "404.html"), "<!doctype html><title>Not found</title>\n");
mkdirSync(path.join(SITE, "img")); writeFileSync(path.join(SITE, "img", "a.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
await check("postProcessSite: banner hidden, keys bridge added once, local SDK copied, CDN address replaced, emulator ports of this set", () => {
  run.postProcessSite(SITE, { sdk: "local" });
  assert(readFileSync(path.join(SITE, "app.css"), "utf8").includes(".firebase-emulator-warning{display:none}"));
  const html = readFileSync(path.join(SITE, "index.html"), "utf8");
  eq(html.split('src="demo-bridge.js"').length - 1, 1, "one bridge script");
  assert(html.indexOf('src="demo-bridge.js"') < html.indexOf("</body>"));
  eq(readFileSync(path.join(SITE, "demo-bridge.js"), "utf8"), readFileSync(run.PATHS.bridge, "utf8"));
  for (const f of run.SDK_FILES) assert(existsSync(path.join(SITE, "firebasejs", f)), f);
  const js = readFileSync(path.join(SITE, "app.js"), "utf8");
  assert(!js.includes(run.CDN_BASE) && js.includes(`"${run.LOCAL_BASE}"`), "SDK address");
  const fb = run.siteFirebaseConfig(SITE);
  eq(fb.emulator, { auth: P.auth, firestore: P.firestore }, "a set-" + K + " build talks to set-" + K + " emulators only");
  eq([fb.apiKey, fb.projectId], ["demo-key", "demo-receipts"]);
  throws(() => run.postProcessSite(SITE, { sdk: "local" }), /exactly once/, "a second pass refuses (the CDN address is gone)");
});
await check("shiftAppClock (--rehearse): only the app's Date runs ahead; new Date(x) and the rest are untouched", () => {
  const ref = path.join(TMP, "clock"); mkdirSync(ref);
  writeFileSync(path.join(ref, "app.js"), `"use strict";\nwindow.__seen = { now: Date.now(), made: new Date().getTime(), fixed: new Date(0).getTime(), parsed: Date.parse("2026-12-14T09:30:00Z"), utc: Date.UTC(2026, 0, 1), inst: new Date() instanceof Date };\n`);
  const OFF = 15 * 3600000;
  run.shiftAppClock(ref, OFF);
  const ctx = { Date }; ctx.window = ctx;
  const t0 = Date.now();
  vm.runInNewContext(readFileSync(path.join(ref, "app.js"), "utf8"), ctx);
  const s = ctx.window.__seen;
  assert(Math.abs(s.now - (t0 + OFF)) < 2000 && Math.abs(s.made - (t0 + OFF)) < 2000, "now is shifted");
  eq([s.fixed, s.parsed, s.utc, s.inst], [0, Date.parse("2026-12-14T09:30:00Z"), Date.UTC(2026, 0, 1), true]);
  const bad = path.join(TMP, "clock2"); mkdirSync(bad); writeFileSync(path.join(bad, "app.js"), "var x = 1;\n");
  throws(() => run.shiftAppClock(bad, OFF), /use strict/);
  writeFileSync(path.join(ref, "app.js"), `"use strict";\n`);
  run.shiftAppClock(ref, 0); // the module remembers the offset for /__health; back to the real clock for the checks below
});
await check("the sign-in helper's data: the family, the site's Firebase config, actseenHours 4 (0 on the stage), safe in a <script>", () => {
  const fam = run.readFamily(STAGE_FILES.family);
  const d = run.startPageData(fam, run.siteFirebaseConfig(SITE));
  eq([d.code, d.defaultMember, d.members.length, d.actseenHours], ["GLKFM", "ollie", 13, 4]);
  eq(d.members.find((m) => m.key === "mom"), { key: "mom", uid: "gk_mom", email: `mom@${fam.login.emailDomain}`, name: "Mom" });
  eq(d.firebase.emulator.firestore, P.firestore);
  const tpl = `<script type="application/json" id="cfg">${run.START_PLACEHOLDER}</script>`;
  const out = run.fillStartPage(tpl, { ...d, members: [{ key: "x", name: "</script><script>alert(1)</script>$& $1" }] });
  assert(!out.slice(out.indexOf(">") + 1, out.lastIndexOf("</script>")).includes("</script>"), "a name can't close the script element");
  assert(out.includes("$& $1"), "$ patterns stay as they are");
  throws(() => run.fillStartPage("no placeholder", d), /exactly once/);
  throws(() => run.fillStartPage(tpl + tpl, d), /exactly once/);
});

const DS = P.app, DS2 = P.phones[1], PROXY = run.phoneFirestorePort(P.phones[0]);
const controlSeen = [];
const app = await listen(run.createDemoServer({
  siteDir: SITE, familyFile: STAGE_FILES.family, startFile: STAGE_FILES.start, startOverrides: { actseenHours: 0 },
  control: async (req, res, p) => { controlSeen.push(p); if (p !== "/__ping") return false; res.writeHead(200, { "Content-Type": "text/plain" }); res.end("pong"); return true; },
}), DS);
await check("the phone server: /__health, the app for any address without an extension, files, 404 page, SDK from node_modules", async () => {
  const h = await request(DS, "GET", "/__health");
  eq([h.status, h.json], [200, { app: "receipts-demo", ok: true, clockOffset: 0 }]);
  for (const p of ["/", "/standings", "/party/GLKFM?x=1"]) { const r = await request(DS, "GET", p); eq(r.status, 200, p); assert(r.text.includes('id="app"'), p); eq(r.headers["cache-control"], "no-store"); }
  eq((await request(DS, "GET", "/img/a.png")).headers["content-type"], "image/png");
  const nf = await request(DS, "GET", "/missing.js");
  eq(nf.status, 404); assert(nf.text.includes("Not found"));
  const sdk = await request(DS, "GET", "/firebasejs/firebase-app-compat.js");
  eq(sdk.status, 200); assert(/javascript/.test(sdk.headers["content-type"]));
  eq((await request(DS, "GET", "/firebasejs/firebase-evil-compat.js")).status, 404);
  eq((await request(DS, "GET", "/firebasejs/../package.json")).status, 404);
});
await check("the phone server refuses traversal, NUL bytes, bad escapes and writes", async () => {
  for (const p of ["/..%2F..%2Fpackage.json", "/%2e%2e/%2e%2e/package.json", "/img/..%2F..%2F..%2Ffirebase.json", "/..%5C..%5Cpackage.json"]) {
    const r = await request(DS, "GET", p);
    assert(r.status === 404 || r.status === 400, `${p}: ${r.status}`);
    assert(!r.text.includes('"devDependencies"') && !r.text.includes('"emulators"'), p + " leaked a repo file");
  }
  eq((await request(DS, "GET", "/a%00b")).status, 400);
  eq((await request(DS, "GET", "/%E0%A4%A")).status, 400);
  const post = await request(DS, "POST", "/index.html", { body: "x" });
  eq([post.status, post.headers.allow], [405, "GET, HEAD"]);
});
await check("/__start: the sign-in helper with the family and this set's emulators; the stage's phones start with a clear bell", async () => {
  const r = await request(DS, "GET", "/__start?as=mom");
  eq(r.status, 200);
  const m = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(r.text);
  assert(m, "the helper's data block");
  const d = JSON.parse(m[1]);
  eq([d.code, d.actseenHours, d.firebase.emulator.auth, d.firebase.emulator.firestore, d.clockOffset], ["GLKFM", 0, P.auth, P.firestore, 0]);
  assert(!r.text.includes(run.START_PLACEHOLDER), "placeholder filled");
});
await check("control routes see only /__ addresses, and an address they don't answer falls through to the files", async () => {
  controlSeen.length = 0;
  eq((await request(DS, "GET", "/__ping")).text, "pong");
  eq((await request(DS, "GET", "/__health")).json.app, "receipts-demo");
  await request(DS, "GET", "/index.html");
  eq(controlSeen, ["/__ping", "/__health"]);
});
const phone = await listen(run.createDemoServer({ siteDir: SITE, familyFile: STAGE_FILES.family, startFile: STAGE_FILES.start, firestorePort: PROXY }), DS2);
const proxy = await listen(run.createTcpProxy(DS), PROXY);
await check("each stage phone gets its own Firestore address (its port + 10), and that pass-through carries the bytes both ways", async () => {
  const r = await request(DS2, "GET", "/firebase-config.js");
  eq(r.status, 200);
  const c = JSON.parse(/window\.RCPT_FIREBASE\s*=\s*(\{[\s\S]*\})\s*;/.exec(r.text)[1]);
  eq(c.emulator, { auth: P.auth, firestore: PROXY });
  eq((await request(DS, "GET", "/firebase-config.js")).text.includes(`"firestore": ${PROXY}`), false, "Ollie's phone talks to the emulator directly");
  const via = await request(PROXY, "GET", "/__health");
  eq(via.json, { app: "receipts-demo", ok: true, clockOffset: 0 });
  const big = await request(PROXY, "GET", "/firebasejs/firebase-firestore-compat.js");
  eq(big.text, readFileSync(path.join(ROOT, "node_modules", "firebase", "firebase-firestore-compat.js"), "utf8"), "a big file arrives intact");
  const many = await Promise.all(Array.from({ length: 12 }, () => request(PROXY, "GET", "/__health")));
  eq(many.every((x) => x.status === 200), true, "12 connections at once");
});
await check("the pass-through closes its connections when told to, and a dead upstream just closes the client's", async () => {
  const sock = net.connect({ host: "127.0.0.1", port: PROXY });
  await new Promise((r) => sock.once("connect", r));
  const closed = new Promise((r) => sock.once("close", () => r(true)));
  await new Promise((r) => setTimeout(r, 50));
  proxy.closeAllConnections();
  eq(await Promise.race([closed, new Promise((r) => setTimeout(() => r(false), 2000))]), true);
  const dead = await listen(run.createTcpProxy(P.upload), P.phones[2] + 10); // nothing listens on this set's upload port here
  const s2 = net.connect({ host: "127.0.0.1", port: P.phones[2] + 10 });
  const ended = await new Promise((r) => { s2.once("close", () => r(true)); s2.once("error", () => {}); setTimeout(() => r(false), 3000); });
  await close(dead);
  eq(ended, true);
});
await close(proxy); await close(phone); await close(app);

/* ================================================================================================ 6. photos.py --slots / --list */
console.log("\nscripts/demo/photos.py --slots and --list (the upload page and the shooting list)");
const PY = path.join(ROOT, "scripts", "demo", "photos.py");
const pyEnv = { ...process.env }; delete pyEnv.DEMO_PHOTOS_DIR; delete pyEnv.DEMO_LIVE_DIR; delete pyEnv.DEMO_PHOTOS_BUILD;
const py = (args, env = pyEnv) => spawnSync("python3", [PY, ...args], { encoding: "utf8", env, timeout: 120000, cwd: ROOT });
const watched = [path.join(ROOT, "demo", "gullick", "PHOTO-LIST.md"), path.join(ROOT, "demo", "gullick", ".build", "photos.json")];
const mtimes = () => watched.map((f) => (existsSync(f) ? statSync(f).mtimeMs : null));
const before = mtimes();
const r1 = py(["--slots"]);
let slots = null;
await check("--slots: exit 0, valid JSON, the documented keys", () => {
  eq(r1.status, 0, "exit code; stderr: " + (r1.stderr || "").slice(0, 300));
  const j = JSON.parse(r1.stdout);
  for (const k of ["slots", "places", "placeNames", "minimum", "photosDir", "liveDir", "manifest", "accept"]) assert(k in j, "no " + k);
  slots = j;
  eq(j.accept.image.map((x) => x.replace(/^\./, "")).sort(), ["heic", "heif", "jpeg", "jpg", "png", "webp"], "image types");
  eq(j.accept.video.map((x) => x.replace(/^\./, "")).sort(), ["mov", "mp4"], "video types");
});
await check("--slots: every id unique and safe, every slot complete, every target inside demo/gullick/photos or demo/gullick/live", () => {
  const ids = slots.slots.map((s) => s.id);
  eq(new Set(ids).size, ids.length, "unique ids");
  for (const s of slots.slots) {
    eq(Object.keys(s), ["id", "group", "title", "shoot", "where", "priority", "accept", "target", "have", "file"], s.id);
    assert(/^[A-Za-z0-9_-]{1,40}$/.test(s.id), "id " + s.id);
    assert(["live", "scene", "avatar", "pool", "video"].includes(s.group), s.id + " group " + s.group);
    assert(typeof s.title === "string" && s.title && typeof s.shoot === "string" && typeof s.where === "string", s.id + " texts");
    assert([1, 2, 3].includes(s.priority), s.id + " priority " + s.priority);
    eq(s.accept, s.group === "video" ? ["video"] : ["image"], s.id + " accept");
    assert(typeof s.have === "boolean" && (s.have ? typeof s.file === "string" : s.file === null), s.id + " have/file");
    assert(/^demo\/gullick\/(photos|live)\/[A-Za-z0-9_/-]+$/.test(s.target) && !s.target.split("/").includes(".."), s.id + " target " + s.target);
    const abs = path.resolve(ROOT, s.target);
    assert([path.join(ROOT, "demo", "gullick", "photos") + path.sep, path.join(ROOT, "demo", "gullick", "live") + path.sep].some((d) => abs.startsWith(d)), s.id + " escapes: " + abs);
    if (s.group === "live") eq(s.target, "demo/gullick/live/workout");
    if (s.group === "video") assert(s.target.startsWith("demo/gullick/photos/video/"), s.target);
    if (s.group === "avatar") assert(s.target.startsWith("demo/gullick/photos/avatars/"), s.target);
    if (s.group === "pool") assert(s.target.startsWith("demo/gullick/photos/pool/"), s.target);
  }
  const targets = slots.slots.map((s) => s.target);
  eq(new Set(targets).size, targets.length, "unique targets");
  eq(Object.keys(slots.places).sort(), ids.slice().sort(), "a place for every slot");
  for (const m of slots.minimum) assert(ids.includes(m), "minimum " + m);
});
await check("--slots covers family.json: every shot, LIVE, every video, an avatar per member; priority-1 slots come first", () => {
  const ids = new Set(slots.slots.map((s) => s.id));
  for (const s of family.shots) assert(ids.has(s.id), "shot " + s.id);
  for (const v of family.videos) assert(ids.has(v.id), "video " + v.id);
  for (const m of family.members) assert(ids.has("avatar-" + m.key), "avatar " + m.key);
  const pr = slots.slots.map((s) => s.priority);
  eq(pr.slice().sort((a, b) => a - b), pr, "sorted by priority");
  eq(slots.slots[0].id, "LIVE");
  note(`${slots.slots.length} slots: ` + ["live", "scene", "avatar", "pool", "video"].map((g) => `${g} ${slots.slots.filter((s) => s.group === g).length}`).join(", ") + `; ${slots.slots.filter((s) => s.have).length} in place`);
});
const PDIR = path.join(TMP, "photos"), LDIR = path.join(TMP, "live"), BDIR = path.join(TMP, "build");
for (const d of [PDIR, path.join(PDIR, "avatars"), LDIR, BDIR]) mkdirSync(d, { recursive: true });
const JPEG = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64");
writeFileSync(path.join(PDIR, "S05-kitchen.jpg"), JPEG);
writeFileSync(path.join(PDIR, "avatars", "mom.jpg"), JPEG);
writeFileSync(path.join(LDIR, "workout.jpg"), JPEG);
const dirArgs = ["--photos-dir", PDIR, "--live-dir", LDIR, "--build-dir", BDIR];
await check("--slots with --photos-dir/--live-dir: files found under their slot (S05-kitchen.jpg counts as S05), targets stay logical", () => {
  const r = py(["--slots", ...dirArgs]);
  eq(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout), by = Object.fromEntries(j.slots.map((s) => [s.id, s]));
  eq([by.S05.have, by["avatar-mom"].have, by.LIVE.have, by.S06.have], [true, true, true, false]);
  assert(by.S05.file.endsWith("S05-kitchen.jpg"), by.S05.file);
  eq([by.S05.target, by.LIVE.target, by["avatar-mom"].target], ["demo/gullick/photos/S05", "demo/gullick/live/workout", "demo/gullick/photos/avatars/mom"]);
  const viaEnv = py(["--slots"], { ...pyEnv, DEMO_PHOTOS_DIR: PDIR, DEMO_LIVE_DIR: LDIR, DEMO_PHOTOS_BUILD: BDIR });
  eq(JSON.parse(viaEnv.stdout).slots.filter((s) => s.have).map((s) => s.id).sort(), j.slots.filter((s) => s.have).map((s) => s.id).sort(), "the DEMO_* variables do the same");
});
await check("--list: the Markdown checklist: every slot listed (pool ones by kind), ticked where a file is in place, the right count", () => {
  const r = py(["--list", ...dirArgs]);
  eq(r.status, 0, r.stderr);
  const md = r.stdout;
  assert(md.startsWith("# Photo list"), md.slice(0, 80));
  const total = slots.slots.length;
  assert(md.includes(`3 of ${total} in place`), "count line: " + (/\d+ of \d+ in place/.exec(md) || ["none"])[0]);
  const section = (h) => { const a = md.indexOf(h); assert(a >= 0, "no section " + h); const b = md.indexOf("\n## ", a + h.length); return md.slice(a, b < 0 ? md.length : b); };
  const lines = (txt) => txt.split("\n").filter((l) => /^- \[[ x]\] /.test(l));
  const minimum = lines(section("## Minimum set")), ideal = lines(section("## Ideal set")), extra = section("## Extra photos");
  const idOf = (l) => (/\*\*([^*]+)\*\*/.exec(l) || [])[1];
  eq(minimum.map(idOf), slots.minimum, "the minimum set, in order");
  eq(ideal.map(idOf).sort(), slots.slots.filter((s) => s.group !== "pool").map((s) => s.id).sort(), "every photo and clip once in the ideal set");
  for (const s of slots.slots.filter((x) => x.group === "pool")) assert(extra.includes("[ ] `" + s.id.slice(5) + "`"), "pool " + s.id);
  const ticked = ideal.filter((l) => l.startsWith("- [x]")).map(idOf).sort();
  eq(ticked, ["LIVE", "S05", "avatar-mom"], "ticked");
  for (const l of ideal) if (idOf(l) === "S05") assert(l.includes("`demo/gullick/photos/S05.jpg`"), "where to save it: " + l.slice(-60));
  const plain = py(["--list"]);
  eq(plain.status, 0);
  assert(plain.stdout.includes(`${slots.slots.filter((s) => s.have).length} of ${total} in place`), "the real folders' count");
});
await check("--slots and --list only read: no manifest, no PHOTO-LIST.md, nothing in the build folder", () => {
  eq(mtimes(), before, "PHOTO-LIST.md / .build/photos.json untouched");
  eq(existsSync(path.join(BDIR, "photos.json")), false);
});

/* ================================================================================================ 6. run.mjs: the review's fixes */
console.log("\nscripts/demo/run.mjs: the stage beat, stale rehearsals, the app's date, Chrome's prompts, the Host check");
await check("onStageBeat: only a beat with 'bot': 'day1' (Day 1 / Everyone's in) asks the family bot; others do nothing", () => {
  eq(run.onStageBeat({ scene: "day1", beat: "family", at: Date.now() }), true);
  for (const b of [["day1", "join"], ["day1", "signup"], ["later", "post"], ["title", "title"], ["", ""], ["nope", "family"]]) eq(run.onStageBeat({ scene: b[0], beat: b[1], at: Date.now() }), false, b.join("/"));
});
await check("staleRehearsal: a rehearsal may run up to 4 h past the rehearsed time on that day; later, or another day, is stale", () => {
  const target = new Date(2026, 11, 14, 9, 30).getTime(), off = 15.5 * 3600000;
  const at = (appMs) => run.staleRehearsal({ offset: off, rehearsalFor: new Date(target).toISOString(), now: appMs - off });
  eq(at(target + 3600000), null, "1 h in");
  eq(at(target + 3.9 * 3600000), null, "3.9 h in");
  assert(at(target + 4.5 * 3600000), "4.5 h in");
  assert(at(target + 15 * 3600000), "Tuesday 00:30 (the review's case: rehearsed Sunday night, reset Monday morning)");
  eq(run.staleRehearsal({ offset: 0, rehearsalFor: new Date(target).toISOString() }), null, "not a rehearsal");
  eq(run.staleRehearsal({ offset: off, rehearsalFor: undefined }), null, "an older demo without rehearsalFor: only the warning");
});
await check("appDayProblem: nothing while the phones' date is the seeded one; a sentence once it isn't", () => {
  const seed = new Date(2026, 11, 14, 9, 30);
  eq(run.appDayProblem(seed.toISOString(), new Date(2026, 11, 14, 23, 59).getTime()), null);
  assert(/Tuesday, Dec 15.*seeded for Monday, Dec 14/.test(run.appDayProblem(seed.toISOString(), new Date(2026, 11, 15, 0, 5).getTime()) || ""), "the next day");
  eq(run.appDayProblem("not a date", Date.now()), null);
});
await check("quietChromeProfile: password, autofill and translate prompts off before Chrome starts; merged into existing prefs; a profile in use is left alone", () => {
  const prof = path.join(TMP, "chrome-x");
  eq(run.quietChromeProfile(prof), "set");
  const prefs = readJson(path.join(prof, "Default", "Preferences"));
  eq([prefs.credentials_enable_service, prefs.profile.password_manager_enabled, prefs.autofill.profile_enabled, prefs.autofill.credit_card_enabled, prefs.translate.enabled], [false, false, false, false, false]);
  eq(run.quietChromeProfile(prof), "already");
  writeFileSync(path.join(prof, "Default", "Preferences"), JSON.stringify({ profile: { name: "Demo", password_manager_enabled: true }, other: 1 }));
  eq(run.quietChromeProfile(prof), "set");
  const merged = readJson(path.join(prof, "Default", "Preferences"));
  eq([merged.profile.name, merged.other, merged.profile.password_manager_enabled], ["Demo", 1, false], "other settings kept");
  symlinkSync(`somehost-${process.pid}`, path.join(prof, "SingletonLock")); // "Chrome" (this process) is using it
  eq(run.chromeUsesProfile(prof), true);
  writeFileSync(path.join(prof, "Default", "Preferences"), "{}");
  eq(run.quietChromeProfile(prof), "in use");
  eq(readFileSync(path.join(prof, "Default", "Preferences"), "utf8"), "{}", "untouched while in use");
  rmSync(path.join(prof, "SingletonLock"));
  symlinkSync("somehost-999999", path.join(prof, "SingletonLock")); // a lock left by a Chrome that is gone
  eq(run.chromeUsesProfile(prof), false);
  eq(run.quietChromeProfile(prof), "set");
});
await check("the phone servers answer only this Mac's names (127.0.0.1, localhost, [::1]; any port): a rebound host name gets 421", async () => {
  for (const h of ["127.0.0.1:5055", "localhost:1", "[::1]:29055", "LOCALHOST", "127.0.0.1"]) eq(run.localHost(h), true, h);
  for (const h of ["evil.example:5055", "127.0.0.1.evil.example", "", undefined, "10.0.0.2:5055", "localhost.evil:80"]) eq(run.localHost(h), false, String(h));
  const s = await listen(run.createDemoServer({ siteDir: SITE, familyFile: STAGE_FILES.family, startFile: STAGE_FILES.start }), P.app);
  try {
    const bad = await request(P.app, "GET", "/__start?as=mom", { headers: { Host: `evil.example:${P.app}` } });
    eq(bad.status, 421); assert(!bad.text.includes("GLKFM"), "nothing of the helper leaked");
    eq((await request(P.app, "GET", "/__health", { headers: { Host: `rebind.example` } })).status, 421);
    eq((await request(P.app, "GET", "/__health", { headers: { Host: `localhost:${P.app}` } })).status, 200);
    eq((await request(P.app, "GET", "/__health")).json, { app: "receipts-demo", ok: true, clockOffset: 0 }, "no seed/rehearsal fields outside a run");
  } finally { await close(s); }
});

console.log(`\n${passed} passed, ${failed} failed`);
cleanup();
process.exit(failed ? 1 : 0);
