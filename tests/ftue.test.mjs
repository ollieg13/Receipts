// The first-five-minutes statistics, end to end: the app's real script, the Firestore emulator with the real rules, the real
// ingest server on a local port, and a stand-in PostHog that records exactly what it is sent.
// Run with: npm run test:ftue   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import "firebase/compat/firestore";
import { createServer } from "node:http";
import { readFileSync, readdirSync, mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, until, sleep, markupProblems, PAGE_HTML } from "./harness.mjs";
import { EVENTS, STEPS, FUNNELS, WINDOW_MS, catalogMarkdown } from "../server/ftue/catalog.mjs";
import { isOwnRequest } from "../server/ftue/dashboard.mjs";
import { createIngest } from "../server/ftue/core.mjs";
import { createPostHog } from "../server/ftue/posthog.mjs";
import { startServer, createStore } from "../server/ftue/node.mjs";
import worker from "../server/ftue/worker.mjs";
import { analyze, readEvents, render as renderReport } from "../server/ftue/report.mjs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 4).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

/* ---- a stand-in PostHog ---- */
async function fakePostHog() {
  const requests = [], script = []; // `script`: what to answer next, one entry per request; after that, "ok" for everything
  const server = createServer((req, res) => {
    let raw = ""; req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = JSON.parse(raw || "{}"); requests.push({ url: req.url, headers: req.headers, body });
      const next = script.shift() || {};
      const status = next.status || 200;
      const results = Object.fromEntries((body.batch || []).map((e, i) => [e.uuid, { result: (next.results && next.results[i]) || "ok" }]));
      res.writeHead(status, { "content-type": "application/json", ...(next.headers || {}) }); res.end(JSON.stringify(status === 200 ? { results } : { error: "nope" }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + server.address().port, requests, script, events: () => requests.flatMap((r) => r.body.batch || []), close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
const tmp = () => mkdtempSync(join(tmpdir(), "receipts-ftue-"));
const uuid = () => crypto.randomUUID();
const oneEvent = (over = {}) => ({ id: uuid(), n: "app_opened", t: Date.now(), ms: 0, act: 0, seq: 1, scr: "auth", ...over });
const report = (events, over = {}) => ({ v: 1, install: uuid(), session: uuid(), build: "abc1234.def", sent: Date.now(), ctx: { platform: "web", os: "ios", browser: "safari", in_app: false, theme: "dark", lang: "en", width: "phone", entry: "direct" }, events, ...over });
const post = (handle, body, headers = {}, ip = "1.1.1.1") => handle(new Request("https://ftue.test/v1/ftue", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), { ip });
const collecting = (opts = {}) => { const got = []; return { got, handle: createIngest({ sink: async (e) => { got.push(...e); return { retry: [] }; }, ...opts }) }; };

/* ---- people using the app ---- */
const posthog = await fakePostHog();
const dataDir = tmp();
const ingest = await startServer({ port: 0, host: "127.0.0.1", dir: dataDir, posthogKey: "phc_test_token", posthogHost: posthog.url, log: () => {}, posthogOptions: { backoffMs: 1 }, limits: { perIpPerMinute: 100000 } });
const SERVER = "http://127.0.0.1:" + ingest.port;
const clients = [];
let n = 0;
const device = (opts = {}) => {
  const uid = opts.uid || "ftue-user-" + ++n;
  const sent = [];
  const net = opts.net || { mode: "up" };
  const fetchImpl = async (url, init) => {
    sent.push({ url, init, body: JSON.parse(init.body) });
    if (net.mode === "down") throw new TypeError("offline");
    if (typeof net.mode === "number") return new Response(JSON.stringify({ error: "x" }), { status: net.mode });
    return fetch(url, init);
  };
  const c = createClient({ uid, fs: env.authenticatedContext(uid).firestore(), fetchImpl, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1", ...opts, config: { ftue: { url: SERVER }, ...(opts.config || {}) } });
  c.sent = sent; c.net = net;
  clients.push(c);
  return c;
};
const queue = (c) => c.ev("FTUE.st ? FTUE.st.q.map((e) => e.n) : []").slice();
const details = (c, name) => c.sent.flatMap((s) => s.body.events).concat(JSON.parse(c.ev("JSON.stringify(FTUE.st ? FTUE.st.q : [])"))).filter((e) => e.n === name).map((e) => e.p);
const recorded = (c) => c.sent.flatMap((s) => s.body.events.map((e) => e.n)).concat(queue(c));
const tick = () => sleep(15); // views are noticed just after the app draws
/** the visit as the tracker saw it: wait until everything has been handed to the server */
async function flushAll(c) {
  c.ev("FTUE.nextTry = 0; FTUE.fails = 0");
  await until(async () => { await c.ev("ftueFlush()"); return c.ev("!FTUE.st || FTUE.st.q.length === 0"); }, "the queue to empty");
}
const kept = (install) => readEvents(dataDir).filter((e) => e.install === install).sort((a, b) => a.seq - b.seq);
/** open the app for the first time: not signed in, on the sign-in screen */
async function openFresh(c) { c.ev("S.ready = true; S.loggedOut = true; render()"); await tick(); }
/** what Firebase tells the app once an account is made or signed into */
async function signedIn(c, { isNew = true } = {}) {
  c.signIn();
  await c.ev(`onAuth({ uid: ${JSON.stringify(c.uid)}, email: ${JSON.stringify(c.uid + "@example.test")}, displayName: "", providerData: [{ providerId: "password" }], metadata: { creationTime: "Thu, 03 Dec 2026 10:00:00 GMT", lastSignInTime: ${JSON.stringify(isNew ? "Thu, 03 Dec 2026 10:00:00 GMT" : "Thu, 03 Dec 2026 11:30:00 GMT")} } })`);
  await tick();
}
const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";

await env.clearFirestore();

console.log("the list of events");
await check("the app and the server agree on every event, its limit and the milestones", () => {
  const c = device();
  const table = JSON.parse(c.ev("JSON.stringify(FTUE_EVENTS)"));
  eq(Object.keys(table).sort(), Object.keys(EVENTS).sort(), "event names");
  for (const [name, [max, by = ""]] of Object.entries(table)) eq([max, by], [EVENTS[name].max, EVENTS[name].by], name);
  eq(JSON.parse(c.ev("JSON.stringify(FTUE_STEPS)")), STEPS);
  eq(c.ev("FTUE_WINDOW"), WINDOW_MS);
  for (const s of STEPS) assert(EVENTS[s], "milestone without an event: " + s);
  for (const steps of Object.values(FUNNELS)) for (const s of steps) assert(EVENTS[s], "funnel step without an event: " + s);
  c.ev("FTUE.on = false; FTUE.st.q = []");
});
await check("every event in the list is actually recorded somewhere in the app", () => {
  // only real triggers count: an ftue("name") call (or either side of ftue(a ? "x" : "y")), or an entry in the table of buttons
  const buttons = PAGE_HTML.slice(PAGE_HTML.indexOf("const FTUE_ACTS = {"), PAGE_HTML.indexOf("function ftueAct("));
  const triggered = new Set([...buttons.matchAll(/\["([a-z_]+)"/g)].map((m) => m[1]));
  for (const m of PAGE_HTML.matchAll(/\bftue\((?:[A-Za-z]+ \? )?"([a-z_]+)"(?: : "([a-z_]+)")?/g)) { triggered.add(m[1]); if (m[2]) triggered.add(m[2]); }
  for (const m of PAGE_HTML.matchAll(/ftue\("signed_up"[^\n]*?ftue\("(logged_in)"/g)) triggered.add(m[1]);
  eq(Object.keys(EVENTS).filter((name) => !triggered.has(name)), [], "events with no trigger");
  eq([...triggered].filter((name) => !EVENTS[name]), [], "triggers for events that aren't listed (they would be silently ignored)");
});
await check("every event is written up in docs/FTUE.md", () => {
  const doc = readFileSync(new URL("../docs/FTUE.md", import.meta.url), "utf8");
  assert(doc.includes(catalogMarkdown()), "docs/FTUE.md's table is out of date: npm run ftue:report -- --catalog");
});

console.log("someone's first five minutes");
const ada = device({ uid: "ftue-ada" });
let adaInstall = "", adaCode = "";
await check("opening the app and making an account is recorded step by step", async () => {
  await openFresh(ada);
  adaInstall = ada.ev("FTUE.st.id");
  assert(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(adaInstall), "install id " + adaInstall);
  ada.set("#fb-email", "").set("#fb-pass", "");
  await ada.click("fb-mode", { v: "signup" });
  await ada.type("fb-email"); await ada.type("fb-email"); await ada.type("fb-pass");
  ada.set("#fb-email", "ada.secret@example.test").set("#fb-pass", "short");
  await ada.click("fb-email-submit"); await tick();
  await ada.click("fb-reset"); // no network auth in the harness: with an email typed this just fails quietly
  await signedIn(ada);
  const seen = recorded(ada);
  for (const e of ["app_opened", "app_ready", "auth_screen_viewed", "auth_mode_switched", "field_started", "auth_submitted", "auth_failed", "signed_up", "chooser_viewed"]) assert(seen.includes(e), "missing " + e + " in " + seen.join(" "));
  eq(seen.filter((e) => e === "field_started").length, 2, "one per field, however much is typed");
  const fail = ada.sent.flatMap((s) => s.body.events).concat(ada.ev("FTUE.st.q")).find((e) => e.n === "auth_failed");
  eq([fail.p.method, fail.p.code], ["password", "auth/weak-password"]);
});
await check("making a party, the walkthrough and the first post are all recorded", async () => {
  await ada.click("onb-mode", { mode: "create" }); await tick();
  ada.set("#f-party", "").set("#f-name", "");
  await ada.click("onb-continue-basics");
  await ada.type("f-party"); await ada.type("f-name");
  ada.set("#f-party", "Secret Climbing Crew").set("#f-name", "Adaline");
  await ada.click("av-shuffle"); await ada.click("onb-continue-basics"); await tick();
  await ada.click("onb-pick-mode", { mode: "personal" });
  await until(() => ada.S.party && ada.S.members[ada.uid], "the party to open");
  adaCode = ada.S.party.code;
  await tick(); await until(() => ada.S.tut, "the walkthrough"); await tick();
  await ada.click("tut-next"); await ada.click("tut-next"); await ada.click("tut-done"); await tick();
  ada.ev(`readPhoto = async () => ${JSON.stringify(PHOTO)}`);
  await ada.click("open-create"); await tick();
  await ada.click("pick-photo");
  await ada.change("photo-file", {}, "", { files: [{ type: "image/jpeg" }] }); await tick();
  await ada.click("quick-open"); await tick();
  ada.set("#qt-name", "Deadhang secretly").set("#qt-pts", "12").set("#qt-cat", "Grip");
  await ada.click("quick-task"); await tick();
  await ada.type("log-note");
  ada.set("#log-note", "my very private caption");
  ada.ev(`S.draftNote = "my very private caption"`);
  await ada.click("confirm-log");
  await until(() => recorded(ada).includes("post_succeeded"), "the post to be saved");
  await tick();
  const seen = recorded(ada);
  for (const e of ["path_chosen", "setup_step_viewed", "form_blocked", "basics_submitted", "avatar_changed", "party_mode_picked", "party_created", "party_entered",
    "tour_started", "tour_step", "tour_ended", "home_viewed", "composer_opened", "media_picker_opened", "media_added", "task_create_opened", "task_created", "task_picked", "post_submitted", "post_succeeded"]) assert(seen.includes(e), "missing " + e + " in " + seen.join(" "));
  eq(details(ada, "task_picked").map((p) => p.how), ["new"], "a first task they make themselves counts as picking one");
  const order = ["app_opened", "auth_screen_viewed", "auth_submitted", "signed_up", "party_entered", "composer_opened", "post_submitted", "post_succeeded"].map((e) => seen.indexOf(e));
  eq(order, [...order].sort((a, b) => a - b), "the funnel happens in order");
});
await check("reacting, commenting, inviting, looking around and leaving are recorded", async () => {
  const id = ada.S.log[0].id;
  await ada.click("react", { id, emoji: "❤️" });
  await ada.click("comments-open", { id }); await tick();
  const box = `.comment-input[data-id="${id}"]`;
  await ada.type("", { classList: { contains: (c) => c === "comment-input" } });
  ada.set(box, "a comment nobody else should see");
  await ada.click("comment-send", { id });
  ada.ev("closeModal()"); await tick();
  await ada.click("copy-code");
  await ada.click("share-invite"); await tick();
  ada.set("#inv-to", "+1 555 010 9999");
  await ada.click("inv-add"); await ada.click("inv-copy"); await tick();
  ada.ev("closeModal()"); await tick();
  await ada.click("tab", { tab: "standings" }); await tick();
  await ada.click("tab", { tab: "you" }); await tick();
  await ada.click("you-page", { you: "settings" }); await tick();
  assert(ada.html.includes('data-k="stats"'), "Settings has the switch");
  eq(markupProblems(ada.html), []);
  await ada.click("toggle-pref", { k: "sounds" });
  await ada.click("tab", { tab: "home" }); await tick();
  await ada.click("open-create"); await tick(); await ada.click("pick-task", { id: ada.S.party.customTasks[0].id }); ada.ev("closeModal()"); await tick();
  assert(details(ada, "task_picked").some((p) => p.how === "existing"), "picking from the list");
  await ada.hide(true); await ada.hide(false);
  const seen = recorded(ada);
  for (const e of ["reaction_added", "comments_opened", "comment_sent", "code_copied", "invite_opened", "invite_recipient_added", "invite_sent", "screen_viewed", "setting_changed", "composer_abandoned", "app_hidden", "app_returned"]) assert(seen.includes(e), "missing " + e + " in " + seen.join(" "));
});
await check("it all reaches the server, which keeps a copy and forwards it to PostHog as anonymous events", async () => {
  await flushAll(ada);
  await ingest.flush();
  await until(() => ingest.store.waiting().length === 0, "PostHog to take everything");
  const mine = kept(adaInstall);
  eq(mine.map((e) => e.name), [...new Map(ada.sent.flatMap((s) => s.body.events).map((e) => [e.id, e])).values()].sort((a, b) => a.seq - b.seq).map((e) => e.n), "the server kept what was sent");
  const forwarded = posthog.events().filter((e) => e.distinct_id === adaInstall);
  eq(new Set(forwarded.map((e) => e.uuid)).size, mine.length, "everything went to PostHog");
  const first = forwarded.find((e) => e.event === "ftue_post_succeeded");
  eq([first.properties.media, first.properties.pts, first.properties.note, first.properties.os, first.properties.browser, first.properties.platform, first.properties.entry], ["photo", 12, true, "ios", "safari", "web", "direct"]);
  eq(first.options, { process_person_profile: false });
  eq(first.properties.screen, "home");
  assert(first.properties.ftue_active_ms >= 0 && first.properties.ftue_seq > 5, "timing");
  const funnel = ["app_opened", "signed_up", "party_entered", "composer_opened", "post_succeeded", "invite_sent", "comment_sent"];
  for (const e of funnel) eq(forwarded.filter((x) => x.event === "ftue_" + e).length >= 1, true, e);
  for (const e of ["app_opened", "signed_up", "party_entered", "home_viewed"]) eq(forwarded.filter((x) => x.event === "ftue_" + e).length, 1, e + " once");
});
await check("nothing anyone typed, and nothing that says who they are, leaves the device", () => {
  const everything = ada.sent.map((s) => s.init.body).join("\n") + JSON.stringify(posthog.requests.map((r) => r.body)) + readdirSync(dataDir).map((f) => readFileSync(join(dataDir, f), "utf8")).join("");
  for (const secret of ["ada.secret", "example.test", "ftue-ada", "Secret Climbing", "Adaline", "Deadhang", "private caption", "nobody else should see", "555 010", "5550109999", adaCode, "data:image", "short"]) {
    assert(!everything.includes(secret), "found " + secret);
  }
  assert(ada.sent.every((s) => s.url === SERVER + "/v1/ftue" && s.init.credentials === "omit"), "it only talks to our server, without cookies");
});

console.log("other ways in");
await check("someone arriving by an invite link: invited, joins, and it counts as that path", async () => {
  const bo = device({ search: "?join=" + adaCode + "&from=Adaline" });
  await openFresh(bo);
  eq(bo.ev("FTUE.st.entry"), "invite");
  await signedIn(bo); await tick();
  bo.set("#f-code", "ZZZZZ").set("#f-name", "Bobby");
  await bo.click("do-join"); await tick();
  bo.set("#f-code", adaCode);
  await bo.click("do-join");
  await until(() => bo.S.party && bo.S.members[bo.uid], "to join"); await tick();
  const seen = recorded(bo);
  for (const e of ["app_opened", "auth_screen_viewed", "signed_up", "setup_step_viewed", "join_submitted", "form_blocked", "party_joined", "party_entered"]) assert(seen.includes(e), "missing " + e + " in " + seen.join(" "));
  const all = bo.sent.flatMap((s) => s.body.events).concat(bo.ev("FTUE.st.q"));
  eq(all.find((e) => e.n === "party_joined").p, { via: "invite" });
  eq(all.find((e) => e.n === "form_blocked").p, { why: "code_not_found" });
  eq(all.find((e) => e.n === "auth_screen_viewed").p, { invited: true });
  await flushAll(bo);
  assert(!JSON.stringify(bo.sent.map((s) => s.body)).includes("Bobby"), "a name was sent");
});
await check("trying the demo team is recorded as such, and posts there are marked as demo", async () => {
  const d = device();
  await openFresh(d); await signedIn(d);
  await d.click("start-demo"); await tick();
  const seen = recorded(d);
  for (const e of ["path_chosen", "demo_started", "demo_ready", "party_entered"]) assert(seen.includes(e), "missing " + e + " in " + seen.join(" "));
  assert(!seen.includes("party_created"), "a demo team isn't a party someone made");
  const all = d.sent.flatMap((s) => s.body.events).concat(d.ev("FTUE.st.q"));
  eq(all.find((e) => e.n === "party_entered").p, { how: "demo" });
  d.stop();
});
await check("signing in to an account you already have ends it there", async () => {
  const c = device();
  await openFresh(c); await signedIn(c, { isNew: false });
  const seen = recorded(c);
  assert(seen.includes("logged_in") && seen.includes("ftue_ended"), seen.join(" "));
  const end = c.sent.flatMap((s) => s.body.events).concat(c.ev("FTUE.st.q")).find((e) => e.n === "ftue_ended");
  eq(end.p.reason, "returning");
  const before = recorded(c).length;
  await c.click("onb-mode", { mode: "create" }); await tick();
  eq(recorded(c).length, before, "nothing after the end");
});

console.log("the five minutes");
await check("the window is five minutes with the app on screen: time away doesn't count, and then it stops", async () => {
  let off = 0;
  const c = device({ now: () => Date.now() + off });
  await openFresh(c);
  off += 60000; await c.hide(true);
  off += 3600000; await c.hide(false); // an hour away
  assert(c.ev("FTUE.on"), "still running after time away");
  assert(c.ev("ftueActive()") >= 60000 && c.ev("ftueActive()") < 70000, "active time " + c.ev("ftueActive()"));
  off += 241000;
  c.set("#fb-email", "");
  await c.click("fb-reset"); await tick();
  const all = c.sent.flatMap((s) => s.body.events).concat(c.ev("FTUE.st.q"));
  const end = all.find((e) => e.n === "ftue_ended");
  assert(end, "no summary: " + all.map((e) => e.n).join(" "));
  eq([end.p.reason, end.p.posted, end.p.furthest, end.p.active_s], ["time", false, "auth_screen_viewed", 300]);
  eq(end.p.steps, ["app_opened", "auth_screen_viewed"]);
  assert(!all.some((e) => e.n === "password_reset_requested"), "the tap after the window was recorded");
  eq(c.ev("FTUE.on"), false);
});
await check("a first visit left for more than a day is closed as expired", async () => {
  let off = 0;
  const c = device({ now: () => Date.now() + off });
  await openFresh(c); await c.hide(true);
  off += 25 * 3600000; await c.hide(false); await tick();
  eq(c.ev("FTUE.st.why"), "expired");
});
await check("a reload inside the window carries on as the same visit", async () => {
  const a = device(); await openFresh(a);
  const b = device({ uid: a.uid, saved: [...a.storage] }); await openFresh(b);
  eq(b.ev("FTUE.st.id"), a.ev("FTUE.st.id"));
  const names = b.sent.flatMap((s) => s.body.events).concat(b.ev("FTUE.st.q")).map((e) => e.n);
  eq(names.filter((e) => e === "app_opened").length <= 1, true);
  assert(names.includes("app_reopened"), names.join(" "));
});

console.log("when nothing is recorded");
const silent = async (opts, why) => {
  const c = device(opts);
  await openFresh(c); c.set("#fb-email", ""); await c.type("fb-email"); await c.click("fb-mode", { v: "signup" });
  await sleep(30);
  eq(c.sent.length, 0, why + ": something was sent");
  eq(c.ev("FTUE.on"), false, why);
  return c;
};
await check("not without a server address in the config, and never in the claude.ai version", async () => {
  const c = createClient({ uid: "off-1", fs: env.authenticatedContext("off-1").firestore() }); clients.push(c);
  c.ev("S.ready = true; S.loggedOut = true; S.authForm = { mode: 'signin', error: '', email: '', busy: false }; render()"); await tick();
  eq(c.storage.has("rcpt:ftue"), false);
  c.signIn(); c.ev("S.party = null; S.tab = 'you'");
  const a = createClient({ uid: "off-2", fs: env.authenticatedContext("off-2").firestore(), hosted: false }); clients.push(a);
  eq(a.ev("FTUE_URL"), "");
});
await check("not on a device that used the app before this was added", async () => {
  const c = await silent({ saved: [["rcpt:self", "someone"]] }, "an old device");
  eq(c.ev("FTUE.st.why"), "existing");
});
await check("an invite link alone doesn't make a new device look old", async () => {
  const c = device({ search: "?join=ABCDE" });
  eq(c.ev("FTUE.on"), true);
});
await check("not when the browser asks not to be tracked", async () => {
  for (const [extra, why] of [[{ globalPrivacyControl: true }, "Global Privacy Control"], [{ doNotTrack: "1" }, "Do Not Track"]]) {
    const c = await silent({ navigatorExtra: extra }, why);
    eq(c.storage.has("rcpt:ftue"), false);
  }
});
await check("switching it off in Settings forgets what wasn't sent; on again resumes inside the window", async () => {
  const c = device({ net: { mode: "down" } });
  await openFresh(c);
  assert(queue(c).length > 0);
  c.signIn();
  await c.click("toggle-pref", { k: "stats" });
  eq([c.ev("FTUE.on"), queue(c).length, c.ev("getPrefs().stats")], [false, 0, false]);
  await c.click("open-feedback"); await tick();
  eq(queue(c).length, 0);
  const again = device({ uid: c.uid, saved: [...c.storage] });
  eq(again.ev("FTUE.on"), false, "stays off after a reload");
  await c.click("toggle-pref", { k: "stats" });
  eq(c.ev("FTUE.on"), true);
});

console.log("a bad connection");
await check("while the server can't be reached everything waits on the device, then arrives once", async () => {
  const c = device({ net: { mode: "down" } });
  await openFresh(c);
  await c.ev("ftueFlush()");
  const waiting = queue(c);
  assert(waiting.length >= 3 && c.sent.length >= 1, "nothing queued");
  assert(JSON.parse(c.storage.get("rcpt:ftue")).q.length === waiting.length, "not saved on the device");
  c.net.mode = 503; c.ev("FTUE.nextTry = 0"); await c.ev("ftueFlush()");
  eq(queue(c).length, waiting.length, "kept after 503");
  c.net.mode = "up"; await flushAll(c);
  eq(kept(c.ev("FTUE.st.id")).map((e) => e.name), waiting);
});
await check("a report the server will never accept is dropped, not resent for ever", async () => {
  const c = device({ net: { mode: 400 } });
  await openFresh(c); await c.ev("ftueFlush()");
  eq(queue(c).length, 0);
});

console.log("the ingest server");
await check("only listed events and properties get through, and text that looks like content is thrown away", async () => {
  const { got, handle } = collecting();
  const res = await post(handle, report([
    oneEvent({ n: "auth_failed", p: { method: "password", code: "my password is hunter2", email: "a@b.com", name: "Ada" } }),
    oneEvent({ n: "made_up_event" }), oneEvent({ id: "not-a-uuid" }),
    oneEvent({ n: "feed_scrolled", scr: "Ada's party", p: { depth: 9999 } }),
  ], { ctx: { os: "ios", ip: "1.2.3.4", userAgent: "x", lang: "en-GB-oed" } }));
  eq(await res.json(), { ok: true, accepted: 2, rejected: 2, duplicates: 0, retry: [] });
  eq(got[0].props, { method: "password" });
  eq(got[0].ctx, { os: "ios" });
  eq([got[1].screen, got[1].props], ["", { depth: 100 }]);
  assert(!JSON.stringify(got).match(/hunter2|a@b\.com|1\.2\.3\.4|Ada/), "personal text kept");
});
await check("bad requests are refused", async () => {
  const { handle } = collecting({ origins: ["https://receipts-crew.web.app"] });
  eq((await post(handle, "not json")).status, 400);
  eq((await post(handle, { v: 2 })).status, 400);
  eq((await post(handle, report([oneEvent()], { install: "ada@example.test" }))).status, 400);
  eq((await post(handle, report(Array.from({ length: 41 }, () => oneEvent())))).status, 400);
  eq((await post(handle, "x".repeat(60000))).status, 413);
  eq((await handle(new Request("https://ftue.test/v1/ftue"))).status, 405);
  eq((await handle(new Request("https://ftue.test/other"))).status, 404);
  eq((await post(handle, report([oneEvent()]), { origin: "https://evil.example" })).status, 403);
  const ok = await post(handle, report([oneEvent()]), { origin: "https://receipts-crew.web.app" });
  eq([ok.status, ok.headers.get("access-control-allow-origin")], [200, "https://receipts-crew.web.app"]);
  const pre = await handle(new Request("https://ftue.test/v1/ftue", { method: "OPTIONS", headers: { origin: "https://receipts-crew.web.app" } }));
  eq([pre.status, pre.headers.get("access-control-allow-methods")], [204, "POST"]);
});
await check("floods are limited: per address, per device and per day", async () => {
  const a = collecting({ limits: { perIpPerMinute: 2 } });
  eq([(await post(a.handle, report([oneEvent()]))).status, (await post(a.handle, report([oneEvent()]))).status, (await post(a.handle, report([oneEvent()]))).status], [200, 200, 429]);
  eq((await post(a.handle, report([oneEvent()]), {}, "2.2.2.2")).status, 200, "someone else isn't affected");
  const b = collecting({ limits: { perInstall: 3 } }), install = uuid();
  await post(b.handle, report([oneEvent(), oneEvent()], { install }));
  const r = await (await post(b.handle, report([oneEvent(), oneEvent()], { install }))).json();
  eq([r.accepted, r.rejected, b.got.length], [1, 1, 3]);
  const c = collecting({ limits: { perDay: 2 } });
  await post(c.handle, report([oneEvent(), oneEvent()]));
  eq((await post(c.handle, report([oneEvent()]))).status, 429);
});
await check("the same event sent twice is kept once; a failed save is asked for again", async () => {
  let broken = true; const got = [];
  const handle = createIngest({ sink: async (e) => { if (broken) throw new Error("disk"); got.push(...e); } });
  const body = report([oneEvent()]);
  eq((await post(handle, body)).status, 503);
  broken = false;
  eq((await (await post(handle, body)).json()).accepted, 1);
  eq((await (await post(handle, body)).json()).duplicates, 1);
  eq(got.length, 1);
});
await check("a phone with a wrong clock is put on the server's time", async () => {
  const { got, handle } = collecting();
  const wrong = Date.now() - 6 * 3600000;
  await post(handle, report([oneEvent({ t: wrong - 1000 })], { sent: wrong }));
  assert(Math.abs(got[0].t - (Date.now() - 1000)) < 5000, "time not corrected");
});

console.log("PostHog");
const events = (k) => Array.from({ length: k }, () => ({ id: uuid(), name: "app_opened", t: Date.now(), install: uuid(), session: uuid(), build: "b", ms: 1, active: 1, seq: 1, screen: "auth", demo: false, ctx: { os: "ios" }, props: {} }));
await check("requests follow the Capture v1 shape and headers", async () => {
  const ph = await fakePostHog(), list = events(2);
  const r = await createPostHog({ key: "phc_abc", host: ph.url + "/" }).send(list);
  eq([r.sent.length, r.retry.length], [2, 0]);
  const q = ph.requests[0];
  eq([q.url, q.headers.authorization, q.headers["content-type"], q.headers["posthog-attempt"]], ["/i/v1/analytics/events", "Bearer phc_abc", "application/json", "1"]);
  assert(q.headers["user-agent"] && /\//.test(q.headers["posthog-sdk-info"]), "client headers");
  assert(/^[0-9a-f-]{36}$/.test(q.headers["posthog-request-id"]), "request id");
  assert(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(q.headers["posthog-request-timestamp"]), "timestamp header");
  assert(q.body.created_at && q.body.batch.length === 2, "body");
  const e = q.body.batch[0];
  eq([e.event, e.uuid, e.distinct_id, e.session_id], ["ftue_app_opened", list[0].id, list[0].install, list[0].session]);
  eq([e.options.process_person_profile, e.properties.$geoip_disable, e.properties.os, e.properties.screen], [false, true, "ios", "auth"]);
  await ph.close();
});
await check("a busy PostHog is retried with the same request id; only events it asks for are resent", async () => {
  const ph = await fakePostHog(), send = createPostHog({ key: "k", host: ph.url, sleep: async () => {} }).send;
  ph.script.push({ status: 503 }, { status: 429, headers: { "retry-after": "1" } });
  eq((await send(events(1))).sent.length, 1);
  eq(ph.requests.map((r) => r.headers["posthog-attempt"]), ["1", "2", "3"]);
  eq(new Set(ph.requests.map((r) => r.headers["posthog-request-id"])).size, 1);
  ph.requests.length = 0; ph.script.push({ results: ["ok", "retry", "drop"] });
  const list = events(3), r = await send(list);
  eq([r.sent.sort(), r.dropped, r.retry], [[list[0].id, list[1].id].sort(), [list[2].id], []]);
  eq(ph.requests[1].body.batch.map((e) => e.uuid), [list[1].id]);
  await ph.close();
});
await check("a wrong key keeps the events; a rejected batch isn't resent; a too-big one is split", async () => {
  const ph = await fakePostHog(), logs = [], send = createPostHog({ key: "k", host: ph.url, sleep: async () => {}, log: (m) => logs.push(m) }).send;
  ph.script.push({ status: 401 });
  const a = await send(events(2));
  eq([a.paused, a.retry.length, a.dropped.length, ph.requests.length], [true, 2, 0, 1]);
  assert(logs.join(" ").includes("POSTHOG_API_KEY"), "no hint about the key");
  ph.requests.length = 0; ph.script.push({ status: 400 });
  eq([(await send(events(2))).dropped.length, ph.requests.length], [2, 1]);
  ph.requests.length = 0; ph.script.push({ status: 413 });
  const c = await send(events(4));
  eq([c.sent.length, ph.requests.map((r) => r.body.batch.length)], [4, [4, 2, 2]]);
  await ph.close();
});
await check("with PostHog down or no key yet, the server holds on to events and delivers them later", async () => {
  const ph = await fakePostHog(), dir = tmp();
  const s = await startServer({ port: 0, host: "127.0.0.1", dir, posthogKey: "k", posthogHost: ph.url, log: () => {}, posthogOptions: { sleep: async () => {} } });
  for (let i = 0; i < 3; i++) ph.script.push({ status: 503 });
  const send = (body) => fetch(`http://127.0.0.1:${s.port}/v1/ftue`, { method: "POST", body: JSON.stringify(body) });
  eq((await send(report([oneEvent(), oneEvent()]))).status, 200, "accepted even though PostHog is down");
  await s.flush();
  await until(() => ph.requests.length >= 3, "the tries");
  eq(s.store.waiting().length, 2);
  await s.flush(); await until(() => s.store.waiting().length === 0, "delivery");
  const health = await (await fetch(`http://127.0.0.1:${s.port}/health`)).json();
  eq([health.ok, health.posthog, health.forwarded], [true, true, 2]);
  await s.close();
  const bare = await startServer({ port: 0, host: "127.0.0.1", dir: tmp(), log: () => {} });
  eq((await fetch(`http://127.0.0.1:${bare.port}/v1/ftue`, { method: "POST", body: JSON.stringify(report([oneEvent()])) })).status, 200);
  eq(bare.store.waiting().length, 1, "kept until a key is set");
  await bare.close(); await ph.close();
});
await check("the server's own copy is deleted after the retention period", () => {
  const dir = tmp(), store = createStore(dir);
  writeFileSync(join(dir, "events-2020-01-01.ndjson"), "{}\n");
  store.append(events(1));
  eq(store.prune(90), 1);
  eq(existsSync(join(dir, "events-2020-01-01.ndjson")), false);
  eq(readdirSync(dir).filter((f) => f.startsWith("events-")).length, 1);
});
await check("the Cloudflare Worker version acknowledges only what PostHog took", async () => {
  const ph = await fakePostHog();
  const req = (body) => new Request("https://w.test/v1/ftue", { method: "POST", body: JSON.stringify(body) });
  const ok = await worker.fetch(req(report([oneEvent()])), { POSTHOG_API_KEY: "k", POSTHOG_HOST: ph.url });
  eq([ok.status, (await ok.json()).accepted, ph.events().length], [200, 1, 1]);
  ph.script.push({ results: ["ok", "retry"] }, { results: ["retry"] });
  const two = [oneEvent(), oneEvent()];
  eq((await (await worker.fetch(req(report(two)), { POSTHOG_API_KEY: "k", POSTHOG_HOST: ph.url })).json()).retry, [two[1].id]);
  ph.script.push({ status: 500 }, { status: 500 });
  eq((await worker.fetch(req(report([oneEvent()])), { POSTHOG_API_KEY: "k", POSTHOG_HOST: ph.url })).status, 503);
  eq((await worker.fetch(req(report([oneEvent()])), {})).status, 503, "no key: the app keeps them");
  eq((await (await worker.fetch(new Request("https://w.test/health"), {})).json()).posthog, false);
  await ph.close();
});

console.log("the view page");
await check("it is off unless asked for, and answers only a browser on this computer", async () => {
  const off = await startServer({ port: 0, host: "127.0.0.1", dir: tmp(), log: () => {} });
  eq((await fetch(`http://127.0.0.1:${off.port}/`)).status, 404);
  eq((await fetch(`http://127.0.0.1:${off.port}/dashboard.json`)).status, 404);
  await off.close();
  const on = await startServer({ port: 0, host: "127.0.0.1", dir: dataDir, view: true, log: () => {} });
  const page = await fetch(`http://127.0.0.1:${on.port}/`);
  eq([page.status, page.headers.get("access-control-allow-origin")], [200, null], "other websites can't read it");
  assert(/First five minutes/.test(await page.text()));
  const data = await (await fetch(`http://127.0.0.1:${on.port}/dashboard.json`)).json();
  assert(data.total > 0 && data.recent.length > 0 && data.recent[0].when && data.analysis.funnels.length === Object.keys(FUNNELS).length, "no data on the page");
  assert(data.recent.every((e, i) => !i || e.t <= data.recent[i - 1].t), "newest first");
  const asked = (headers, from = "127.0.0.1") => isOwnRequest({ headers: { host: "localhost:8790", ...headers }, socket: { remoteAddress: from } });
  eq([asked({}), asked({}, "::1"), asked({}, "192.168.1.20"), asked({ host: "evil.example:8790" }), asked({ "x-forwarded-for": "8.8.8.8" }), asked({ forwarded: "for=8.8.8.8" })], [true, true, false, false, false, false]);
  eq((await fetch(`http://127.0.0.1:${on.port}/health`)).status, 200, "the other addresses work as before");
  await on.close();
});

console.log("the report");
await check("every action on the list is counted for new devices by how they arrived, and demo activity isn't counted as real", async () => {
  let seq = 0;
  const ev = (install, name, entry, extra = {}) => ({ id: "x" + ++seq, install, seq, t: seq, active: seq * 1000, name, props: {}, ctx: { entry }, ...extra });
  const a = analyze([
    ev("a", "app_opened", "direct"), ev("a", "signed_up", "direct"), ev("a", "demo_started", "direct", { demo: true }), ev("a", "party_entered", "direct", { demo: true }), ev("a", "post_succeeded", "direct", { demo: true }),
    ev("b", "app_opened", "invite"), ev("b", "signed_up", "invite"), ev("b", "party_entered", "invite"), ev("b", "composer_opened", "invite"), ev("b", "post_submitted", "invite"), ev("b", "post_succeeded", "invite"),
    ev("c", "app_opened", "direct"), ev("c", "logged_in", "direct"),
  ]);
  const row = (n) => a.actions.find((x) => x.name === n);
  eq(a.actions.length, Object.keys(EVENTS).length - 1, "everything but logging in");
  eq([a.alone, a.invited], [1, 1]);
  eq([row("app_opened").alone.people, row("app_opened").invited.people, row("post_succeeded").alone.people, row("post_succeeded").invited.people, row("demo_started").alone.people], [1, 1, 0, 1, 1]);
  const activation = a.funnels.find((f) => f.name === "Activation").rows;
  eq(activation[activation.length - 1].people <= 1, true);
  eq(a.funnels.find((f) => f.name === "First post: the photo").rows[0].people, 1, "a demo post is not in the funnels");
});
await check("the local report shows the funnels, where people stopped and what got in the way", async () => {
  for (const c of clients) { if (c.ev("!!(FTUE_URL && FTUE.st && FTUE.st.q.length)") && c.net && c.net.mode === "up") await flushAll(c); }
  const a = analyze(readEvents(dataDir));
  assert(a.newcomers >= 3 && a.returning >= 1, `devices ${a.newcomers} new ${a.returning} returning`);
  const activation = a.funnels.find((f) => f.name === "Activation").rows;
  eq(activation.map((r) => r.step), FUNNELS.Activation);
  assert(activation[activation.length - 1].people >= 1, "nobody activated");
  assert(activation.every((r, i) => !i || r.people <= activation[i - 1].people), "a funnel can't grow");
  assert(a.funnels.find((f) => f.name === "Arrived by invite link").rows.some((r) => r.step === "party_joined" && r.people === 1), "invite funnel");
  for (const name of ["First post: the photo", "First post: the task"]) {
    const rows = a.funnels.find((f) => f.name === name).rows;
    assert(rows.every((r) => r.people >= 1), name + ": " + rows.map((r) => r.step + " " + r.people).join(", "));
  }
  assert(a.blocked.some(([k]) => k === "code_not_found"), "friction");
  assert(a.signInTrouble.some(([k]) => k === "auth/weak-password"), "sign-in trouble");
  assert(a.stoppedOn.length > 0, "where people stopped");
  const text = renderReport(a, 30);
  assert(/Activation/.test(text) && /Where people who never posted stopped/.test(text) && /auth\/weak-password/.test(text), text);
});

clients.forEach((c) => { try { c.stop(); c.ev("FTUE.on = false; clearTimeout(FTUE.sendTimer); clearTimeout(FTUE.timer)"); } catch {} });
await ingest.close(); await posthog.close();
await env.cleanup();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
