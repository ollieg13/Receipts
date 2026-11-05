// The site owner's admin tool (scripts/admin.mjs): reading the reports back, counting them, and the maintenance commands,
// against the Firestore emulator with admin rights, which is how the real thing reads them.
// Run with: npm run test:admin   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { connect, loadReports, parseReports, loadParties, analyze, errorGroups, peopleIndex, deviceLabel, DAY } from "../scripts/admin-lib.mjs";
import { main, renderReport, renderErrors, parseArgs, ago, dur } from "../scripts/admin.mjs";

const env = await initializeTestEnvironment({ projectId: "demo-receipts", firestore: { host: "127.0.0.1", port: 8088 } });
const TS = firebase.firestore.Timestamp;
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const PIXEL = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";
const now = Date.now();
const STACK = "TypeError: Cannot read properties of undefined (reading 'filter')\n    at activityItems (app.js:3050:26)\n    at renderApp (app.js:2410:16)\n    at render (app.js:2015:9)";
const E = (t, k, d, p = "ABCDE") => ({ t, k, d, p });
const rep = (uid, sid, v, events, { at = now, ct = at } = {}) => ({ uid, sid, v, n: events.length, at: TS.fromMillis(at), exp: TS.fromMillis(at + 90 * DAY), data: JSON.stringify({ ct, e: events }) });
const add = (r) => env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().collection("telemetry").add(r); });

await env.clearFirestore();
// the app's data: one party with three members and some posts
await env.withSecurityRulesDisabled(async (ctx) => {
  const f = ctx.firestore();
  await f.doc("parties/ABCDE").set({ name: "Study Group", code: "ABCDE", ownerId: "u1", createdAt: now - 30 * DAY });
  for (const [id, name] of [["u1", "Ada"], ["u2", "Bo"], ["u3", "Cy"]]) await f.doc(`parties/ABCDE/members/${id}`).set({ name, avatarSeed: 1, avatarColor: 1, joinedAt: now - 20 * DAY });
  await f.doc("parties/ABCDE/members/demo_zed").set({ name: "Zed", avatarSeed: 1, avatarColor: 1, joinedAt: now - 20 * DAY });
  await f.doc("parties/ABCDE/log/e1").set({ memberId: "u1", memberName: "Ada", taskId: "t", taskName: "Read", points: 10, category: "Study", photo: "data:image/jpeg;base64,AAAA", weekKey: "2026-W45", ts: now - 3 * 3600000 });
  await f.doc("parties/ABCDE/log/e2").set({ memberId: "u2", memberName: "Bo", taskId: "t", taskName: "Run", points: 20, category: "Fitness", photo: "data:image/jpeg;base64,AAAA", weekKey: "2026-W40", ts: now - 30 * DAY });
});
const h = (n) => now - n * 3600000;
// u1 (an iPhone, installed): a normal visit with one error
await add(rep("u1", "s1", "aaa.111", [
  E(h(2), "session", { ua: IPHONE, pwa: true, dev: "d1", fb: 400, scr: "390x844", theme: "dark" }), E(h(2) + 1000, "perf", { entered: 2000 }), E(h(2) + 2000, "view", { v: "home" }),
  E(h(2) + 3000, "act", { a: "react" }), E(h(2) + 4000, "act", { a: "react" }), E(h(2) + 5000, "act", { a: "react" }), E(h(2) + 6000, "post", { pts: 10, media: "photo", note: true }),
  E(h(2) + 7000, "view", { v: "standings:board" }), E(h(2) + 8000, "err", { src: "render", m: "Cannot read properties of undefined (reading 'filter')", s: STACK, n: 1, v: "home" }),
  E(h(2) + 120000, "hide", { dur: 120 }),
]));
// u2 (an Android phone, in a browser): the same error again, from another person
await add(rep("u2", "s2", "aaa.111", [
  E(h(1), "session", { ua: PIXEL, pwa: false, dev: "d2", fb: 900 }), E(h(1) + 1000, "perf", { entered: 4000 }), E(h(1) + 2000, "view", { v: "home" }), E(h(1) + 3000, "act", { a: "tab" }),
  E(h(1) + 4000, "err", { src: "render", m: "Cannot read properties of undefined (reading 'filter')", s: STACK, n: 1, v: "home" }),
  E(h(1) + 5000, "err", { src: "render", m: "Cannot read properties of undefined (reading 'filter')", s: STACK, n: 2, v: "home" }),
]));
// u1 yesterday: a failed save, AI working and not, a note for the owner
await add(rep("u1", "s3", "aaa.111", [
  E(h(26), "session", { ua: IPHONE, pwa: true, dev: "d1", fb: 380 }), E(h(26) + 1000, "err", { src: "save", c: "permission-denied", m: "Missing or insufficient permissions.", n: 1, v: "home", ui: "Couldn't post that." }),
  E(h(26) + 2000, "ai", { kind: "tasks", ok: true, src: "ai", n: 15, ms: 1500 }), E(h(26) + 3000, "ai", { kind: "tasks", ok: false, reason: "rate_limited", ms: 300 }), E(h(26) + 4000, "ai", { kind: "points", ok: true, ms: 800 }),
  E(h(26) + 5000, "feedback", { text: "The vote button is stuck", from: "vote" }),
]));
// u3 has a phone whose clock is ten minutes slow
await add(rep("u3", "s4", "bbb.222", [E(h(3) - 600000, "session", { ua: PIXEL, dev: "d3" }), E(h(3) - 590000, "post", { pts: 5, media: "video", note: false })], { at: h(3), ct: h(3) - 600000 }));

const c = await connect({ emulator: true });
const since = now - 7 * DAY;
const docs = await loadReports(c, since);
const events = parseReports(docs);
const parties = await loadParties(c);
const users = [
  { uid: "u1", email: "ada@example.test", name: "", created: now - 20 * DAY, lastLogin: h(2), provider: "password", disabled: false },
  { uid: "u2", email: "bo@example.test", name: "", created: now - 2 * DAY, lastLogin: h(1), provider: "google.com", disabled: false },
];
const a = analyze({ events, users, parties, since, now });

console.log("reading the reports back");
await check("every report comes back, oldest first, with the events inside it", () => {
  eq(docs.length, 4);
  eq(events.length, 10 + 6 + 6 + 2);
  assert(events.every((e, i) => i === 0 || events[i - 1].t <= e.t), "not in time order");
});
await check("any number of reports can be read (they come in pages)", async () => {
  const many = Array.from({ length: 650 }, (_, i) => rep("bulk", "b" + (i % 7), "ccc.333", [E(now - 1000 - i, "view", { v: "home" })], { at: now - 60000 + i }));
  await env.withSecurityRulesDisabled(async (ctx) => { const f = ctx.firestore(); for (let i = 0; i < many.length; i += 400) { const b = f.batch(); many.slice(i, i + 400).forEach((r) => b.set(f.collection("telemetry").doc(), r)); await b.commit(); } });
  const all = await loadReports(c, since);
  eq(all.length, 4 + 650, JSON.stringify(Object.entries(all.reduce((m, d) => ((m[d.uid] = (m[d.uid] || 0) + 1), m), {}))));
  eq(new Set(all.map((d) => d._id)).size, 654, "a report was returned twice");
  await env.withSecurityRulesDisabled(async (ctx) => {
    const f = ctx.firestore(), s = await f.collection("telemetry").where("uid", "==", "bulk").get();
    for (let i = 0; i < s.docs.length; i += 400) { const b = f.batch(); s.docs.slice(i, i + 400).forEach((d) => b.delete(d.ref)); await b.commit(); }
  });
});
await check("a phone with the wrong clock has its events moved onto the server's clock", () => {
  const cy = events.filter((e) => e.uid === "u3");
  eq(cy.length, 2);
  assert(Math.abs(cy[0].t - h(3)) < 1500, "off by " + (cy[0].t - h(3)) + "ms");
  eq(events.filter((e) => e.uid === "u1" && e.sid === "s1")[0].t, h(2), "a correct clock must be left alone");
});
await check("the party's names and the accounts' emails say who is who", () => {
  eq(a.people.label("u1"), "Ada <ada@example.test>");
  eq(a.people.label("u3"), "Cy");
  eq(a.people.label("nobody-i-know"), "nobody-i"); // unknown people show a short id
  eq(a.people.short("u2"), "Bo");
});

console.log("counting");
await check("people, sessions and posts are counted", () => {
  eq(a.accounts, 2); eq(a.newAccounts, 1);
  eq(a.activePeople, 3); eq(a.sessions, 4);
  eq(a.installedSessions, 2);
  eq(a.posts, { window: 1, total: 2, parties: 1 }, "posts come from the party's own data, not the reports");
});
await check("devices and versions are told apart", () => {
  eq(deviceLabel(IPHONE), "iOS Safari"); eq(deviceLabel(PIXEL), "Android Chrome");
  eq(a.devices.map(([k, n]) => k + ":" + n).sort(), ["Android Chrome:2", "iOS Safari:2"]);
  eq(a.versions.map(([k, n]) => k + ":" + n).sort(), ["aaa.111:3", "bbb.222:1"]);
});
await check("the same error from different people is one problem, with honest counts", () => {
  const render = a.errorGroups.find((g) => g.src === "render");
  eq(render.people, 2); eq(render.sessions, 2); eq(render.reports, 3);
  eq(render.occurrences, 3, "1 time for Ada and 2 for Bo"); // 1 + max(n) of 2
  eq([...render.views.keys()], ["home"]);
  eq(a.errorGroups.length, 2);
  const save = a.errorGroups.find((g) => g.src === "save");
  assert(save.code === "permission-denied" && save.extra === "Couldn't post that.", JSON.stringify([save.code, save.extra]));
});
await check("AI results, timings and the sign-up funnel are counted", () => {
  eq(a.ai.tasks.ok, 1); eq(a.ai.tasks.failed, 1); eq([...a.ai.tasks.reasons.keys()], ["rate_limited"]); eq(a.ai.points.ok, 1);
  eq(a.perf.enterMs, 4000, "the median of 2000 and 4000"); // the upper middle of two
  eq(a.funnel.posted, 2);
});
await check("feedback keeps who sent it, from which screen, and on which build", () => {
  eq(a.feedback.length, 1);
  assert(a.feedback[0].d.text === "The vote button is stuck" && a.feedback[0].d.from === "vote" && a.feedback[0].uid === "u1" && a.feedback[0].v === "aaa.111");
});
await check("days are counted in the person's own calendar", () => {
  assert(a.perDay.length >= 1 && a.perDay.reduce((n, d) => n + d.sessions, 0) === 4, JSON.stringify(a.perDay));
  assert(a.perDay.reduce((n, d) => n + d.posts, 0) === 2, "posts per day");
});

console.log("what it prints");
await check("the report reads plainly", () => {
  const text = renderReport(a, c, 7);
  for (const want of ["People", "2 accounts, 1 new", "3 active", "4, averaging", "2 from the installed home-screen app", "1 in this period · 2 in all, across 1 party", "4 errors of 2 kinds", "1 note", "tasks 1 ok, 1 failed (rate_limited)", "Screens", "Devices", "aaa.111"]) assert(text.includes(want), "missing " + JSON.stringify(want) + " in:\n" + text);
});
await check("the error list shows what, how often, to whom, where and the top of the stack", () => {
  const text = renderErrors(errorGroups(events), 7, false, now);
  for (const want of ["×3", "2 people", "[render]", "Cannot read properties of undefined", "on: home", "build aaa.111", "at activityItems", "[save / permission-denied]", "Couldn't post that."]) assert(text.includes(want), "missing " + JSON.stringify(want) + " in:\n" + text);
  assert(!text.includes("at render (app.js"), "only the top of the stack should show by default");
});
await check("small helpers", () => {
  eq(ago(now - 30000, now), "just now"); eq(ago(now - 3 * 3600000, now), "3h ago"); eq(ago(now - 3 * DAY, now), "3d ago");
  eq(dur(372000), "6m 12s"); eq(dur(9000), "9s");
  eq(parseArgs(["user", "ada", "--days", "3", "--emulator"]), { _: ["user", "ada"], days: 3, emulator: true });
});

console.log("the commands");
async function run(args) {
  const lines = []; const orig = console.log; console.log = (...x) => lines.push(x.join(" "));
  try { const code = await main(args); return { code, out: lines.join("\n") }; } finally { console.log = orig; }
}
await check("report, errors, users, feedback, activity, tail and json all run against real data", async () => {
  const r = await run(["report", "--emulator"]);
  assert(r.code === 0 && r.out.includes("Sessions") && r.out.includes("Problems"), r.out.slice(0, 300));
  assert((await run(["errors", "--emulator"])).out.includes("×3"), "errors");
  const u = (await run(["users", "--emulator"])).out;
  assert(u.includes("Ada") && u.includes("Bo") && u.includes("Cy"), "users: " + u);
  assert(!u.includes("Zed") && u.includes("1 demo teammate hidden"), "demo teammates should be hidden: " + u);
  const all = (await run(["users", "--emulator", "--all"])).out;
  assert(all.includes("Zed") && all.includes("(demo teammate)") && !all.includes("account deleted"), "users --all: " + all);
  const f = (await run(["feedback", "--emulator"])).out;
  assert(f.includes("The vote button is stuck") && f.includes("from vote") && f.includes("Ada"), "feedback: " + f);
  const act = (await run(["activity", "--emulator"])).out;
  assert(act.includes("react") && act.includes("home"), "activity: " + act);
  const t = (await run(["tail", "--emulator", "--minutes", "300"])).out;
  assert(t.includes("session") && t.includes("Ada"), "tail: " + t);
  const j = (await run(["json", "--emulator", "--days", "7"])).out.split("\n").map((l) => JSON.parse(l));
  eq(j.length, 24); assert(j.every((x) => x.time && x.k), "json lines");
});
await check("one person: their devices, activity, problems and latest events", async () => {
  const r = (await run(["user", "ada", "--emulator"])).out;
  for (const want of ["Ada", "iOS Safari", "(installed)", "2 sessions", "1 post,", "Problems they hit", "Cannot read properties", "view", "standings:board"]) assert(r.includes(want), "missing " + JSON.stringify(want) + " in:\n" + r);
  assert((await run(["user", "nobody", "--emulator"])).out.includes("Nobody matches"), "no match");
  assert((await run(["user", "--emulator"])).out.includes("Who?"), "no query");
});
await check("an unknown command says what the commands are", async () => {
  const r = await run(["frobnicate"]);
  assert(r.code === 1 && r.out.includes("Commands:"), r.out);
});

console.log("retention");
await check("every command first deletes the reports whose 90 days are up, unless told not to", async () => {
  const count = async () => { let n = 0; await env.withSecurityRulesDisabled(async (ctx) => { n = (await ctx.firestore().collection("telemetry").get()).size; }); return n; };
  await add(rep("exp1", "e1", "aaa.111", [E(now - 100 * DAY, "view", { v: "home" })], { at: now - 100 * DAY })); // its expiry was ten days ago
  eq(await count(), 5);
  await run(["report", "--emulator", "--keep-expired"]);
  eq(await count(), 5, "--keep-expired should leave it alone");
  await run(["errors", "--emulator"]);
  eq(await count(), 4, "the expired report should be gone, and nothing else");
});

console.log("maintenance");
await check("prune shows what it would do first, and then deletes only old reports", async () => {
  await add(rep("old1", "o1", "aaa.111", [E(now - 120 * DAY, "view", { v: "home" })], { at: now - 120 * DAY }));
  await add(rep("old2", "o2", "aaa.111", [E(now - 101 * DAY, "view", { v: "home" })], { at: now - 101 * DAY }));
  const dry = (await run(["prune", "--emulator"])).out;
  assert(dry.startsWith("2 reports (older than 100 days) would be deleted") && dry.includes("--yes"), dry);
  const left = async () => { let n = 0; await env.withSecurityRulesDisabled(async (ctx) => { n = (await ctx.firestore().collection("telemetry").get()).size; }); return n; };
  eq(await left(), 6, "a dry run must not delete anything");
  const done = (await run(["prune", "--emulator", "--yes"])).out;
  assert(done.startsWith("Deleted 2"), done);
  eq(await left(), 4, "only the two old ones should go");
});
await check("prune can remove one person's reports, and their rate-limit marker", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/u2").set({ last: TS.now() }); });
  const done = (await run(["prune", "--emulator", "--uid", "u2", "--yes"])).out;
  assert(done.startsWith("Deleted 1"), done);
  let marker = true, left = 0;
  await env.withSecurityRulesDisabled(async (ctx) => { marker = (await ctx.firestore().doc("telemetry_state/u2").get()).exists; left = (await ctx.firestore().collection("telemetry").where("uid", "==", "u2").get()).size; });
  assert(!marker && left === 0, "marker " + marker + ", reports left " + left);
});
await check("prune --all clears every report and every rate-limit marker", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("telemetry_state/u1").set({ last: TS.now() }); });
  const dry = (await run(["prune", "--emulator", "--all"])).out;
  assert(dry.startsWith("3 reports (all of them) would be deleted"), dry);
  const done = (await run(["prune", "--emulator", "--all", "--yes"])).out;
  assert(done.startsWith("Deleted 3"), done);
  let reports = -1, markers = -1;
  await env.withSecurityRulesDisabled(async (ctx) => { reports = (await ctx.firestore().collection("telemetry").get()).size; markers = (await ctx.firestore().collection("telemetry_state").get()).size; });
  assert(reports === 0 && markers === 0, `reports ${reports}, markers ${markers}`);
});
await check("setup says there is nothing to do on the emulator", async () => {
  assert((await run(["setup", "--emulator"])).out.includes("nothing to set up"), "setup");
});

console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
