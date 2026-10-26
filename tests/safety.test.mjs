// What happens when the database holds hostile or broken data (anyone in a party could write it with a modified copy of the
// app, or by hand). Every screen has to keep working and nothing written by a person may turn into markup or a script.
// Run with: npm run test:safety   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync } from "node:fs";
import { createClient, until, markupProblems, renderEverything } from "./harness.mjs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});
let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 4).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";
const CODE = "SAFE2";
const BAD = `"><img src=x onerror=alert(1)>`;
const HTML = `<script>alert(1)</script><b onmouseover="alert(2)">x</b>`;
const week = (() => { const c = createClient({ uid: "x", fs: env.authenticatedContext("x").firestore() }); const w = c.ev("THIS_WEEK"); c.stop(); return w; })();
const now = Date.now();

await env.clearFirestore();
const good = (id, memberId, extra = {}) => ({ memberId, memberName: memberId, taskId: "t1", taskName: "Read", points: 10, category: "Study", photo: PHOTO, weekKey: week, ts: now - 1000, ...extra });

await env.withSecurityRulesDisabled(async (ctx) => {
  const f = ctx.firestore();
  await f.doc(`parties/${CODE}`).set({ name: HTML, code: CODE, ownerId: "ada", mode: "personal", createdAt: now, themeGenCount: 0,
    punishmentPool: ["Dishes", HTML, 42, null, "x".repeat(500)], customTasks: [{ id: "t1", name: "Read", points: 10, cat: "Study", freq: null }, { id: BAD, name: HTML, points: 99999, cat: BAD }, { id: "t3", name: "ok", points: 5, cat: HTML, freq: { type: "x" } }, null, "junk"] });
  await f.doc(`parties/${CODE}/members/ada`).set({ name: "Ada", avatarSeed: 3, avatarColor: 2, joinedAt: 1 });
  await f.doc(`parties/${CODE}/members/bo`).set({ name: HTML, bio: HTML, avatarSeed: BAD, avatarColor: BAD, joinedAt: "never", equip: { title: HTML } });
  await f.doc(`parties/${CODE}/members/${BAD}`).set({ name: "Mallory" });
  await f.doc(`parties/${CODE}/members/cy`).set({ name: "x".repeat(5000), avatarSeed: 1e300, avatarColor: -5, joinedAt: 5 });
  // posts: weird ids, weird fields, pictures that aren't pictures, a "video" that isn't a video
  await f.doc(`parties/${CODE}/log/ok1`).set(good("ok1", "ada"));
  await f.doc(`parties/${CODE}/log/ok2`).set(good("ok2", "bo", { points: 20 }));
  await f.doc(`parties/${CODE}/log/${BAD}`).set(good("x", "ada"));
  await f.doc(`parties/${CODE}/log/b1`).set(good("b1", BAD));
  await f.doc(`parties/${CODE}/log/b2`).set(good("b2", "bo", { photo: `x" onerror="alert(1)` }));
  await f.doc(`parties/${CODE}/log/b3`).set(good("b3", "bo", { photo: "https://tracker.example/pixel.png" }));
  await f.doc(`parties/${CODE}/log/b4`).set(good("b4", "bo", { video: "data:video/webm;base64,@@@not base64@@@" }));
  await f.doc(`parties/${CODE}/log/b5`).set(good("b5", "bo", { weekKey: "<img src=x onerror=alert(1)>" }));
  await f.doc(`parties/${CODE}/log/b6`).set(good("b6", "bo", { taskName: HTML, category: HTML, note: HTML, memberName: HTML, points: "lots" }));
  await f.doc(`parties/${CODE}/log/b7`).set(good("b7", "bo", { ts: "yesterday" }));
  await f.doc(`parties/${CODE}/log/b8`).set({ memberId: "bo", weekKey: week });
  await f.doc(`parties/${CODE}/log/b9`).set(good("b9", "bo", { points: -500, avatarSeed: BAD }));
  await f.doc(`parties/${CODE}/log/b10`).set(good("b10", "ghost", { memberName: HTML })); // posted by someone who isn't a member
  await f.doc(`parties/${CODE}/flags/ok2`).set({ voters: { ada: now, [BAD]: 1 } });
  await f.doc(`parties/${CODE}/flags/${BAD}`).set({ voters: { ada: 1 } });
  await f.doc(`parties/${CODE}/reactions/ok1`).set({ ada: { "❤️": now, [BAD]: 1 }, [BAD]: { "🔥": 1 }, bo: { "💥": 1, "🔥": "now" }, "❤️": { cy: now } });
  await f.doc(`parties/${CODE}/reactions/${BAD}`).set({ ada: { "❤️": now } });
  await f.doc(`parties/${CODE}/comments/ok1`).set({ items: [{ id: "c1", authorId: "ada", authorName: HTML, text: HTML, ts: now }, { id: BAD, authorId: BAD, text: "x" }, "junk", null, { authorId: "bo", text: 5 }] });
  await f.doc(`parties/${CODE}/comments/${BAD}`).set({ items: "nope" });
  await f.doc(`parties/${CODE}/seasons/s1`).set({ number: "one", name: HTML, endedAt: "later", awards: { champion: { name: HTML, pts: "many", memberId: BAD } } });
  await f.doc(`parties/${CODE}/seasons/${BAD}`).set({ number: 2, name: "x" });
  await f.doc(`parties/${CODE}/punishments/${week}`).set({ phase: "vote", targetId: "bo", targetName: HTML, avatarSeed: BAD, score: "low", round: HTML,
    nominations: { ada: { text: HTML, source: "custom", ts: now }, [BAD]: { text: "x" }, bo: "junk" }, ballots: { ada: ["o0", BAD, 7], [BAD]: ["o0"], bo: "junk" },
    options: [{ key: "o0", text: HTML, by: ["ada", BAD] }, { key: BAD, text: "x" }, "junk", null], openedBy: HTML });
  await f.doc(`parties/${CODE}/punishments/2025-W01`).set({ phase: "final", targetId: "ada", targetName: HTML, winner: { key: "o0", text: HTML, count: "3" }, results: { o0: 3, [BAD]: 2 },
    options: [{ key: "o0", text: HTML, by: [] }], footage: { by: "ada", name: HTML, note: HTML, photo: BAD, video: "data:video/webm;base64,@@@", ts: now }, appeal: { text: HTML, by: HTML, ts: now }, decidedAt: now });
  await f.doc(`parties/${CODE}/punishments/${BAD}`).set({ phase: "final", targetId: "ada" });
  await f.doc(`parties/${CODE}/punishments/bogus`).set({ phase: "vote" });
  await f.doc(`parties/${CODE}/punishments/2025-W02`).set({ phase: "teapot" });
});

const ada = createClient({ uid: "ada", fs: env.authenticatedContext("ada").firestore() });
ada.signIn();
ada.ev(`localStorage.setItem("rcpt:welcomed:${CODE}", "1")`);
ada.ev(`enterParty(${JSON.stringify(CODE)})`);
await until(() => ada.S.party && ada.S.members.ada && ada.S.log.length > 0 && Object.keys(ada.S.punishments).length > 0 && Object.keys(ada.S.comments).length > 0 && Object.keys(ada.S.reactions).length > 0, "hostile party to load");

console.log("what the app keeps from the data");
await check("only well-formed documents get through", () => {
  const S = ada.S;
  assert(S.log.every((e) => /^[A-Za-z0-9_-]+$/.test(e.id) && /^\d{4}-W\d{2}$/.test(e.weekKey) && Number.isFinite(e.ts)), "an odd post got through");
  assert(!S.log.some((e) => e.id === "b5" || e.id === "b7" || e.id === "b8"), "posts with a bad week, time or no photo got through");
  assert(Object.keys(S.members).every((id) => /^[A-Za-z0-9_-]+$/.test(id)), "a member with an odd id got through");
  assert(!Object.keys(S.punishments).some((k) => k === "bogus" || k.includes('"') || k === "2025-W02"), "a bogus vote got through");
  assert(S.log.every((e) => e.photo === "" || e.photo.startsWith("data:image/")), "a picture that isn't an image got through");
});
await check("numbers, text and lists are brought back into range", () => {
  const S = ada.S;
  assert(S.log.every((e) => e.points >= 0 && e.points <= 100), "points out of range");
  assert(S.members.cy.name.length <= 80, "a name that long got through");
  assert(S.party.punishmentPool.every((p) => typeof p === "string" && p.length <= 160), "a bad penalty got through");
  assert(S.party.customTasks.every((t) => /^[A-Za-z0-9_-]+$/.test(t.id) && t.points >= 1 && t.points <= 50), "a bad task got through");
  assert(Object.values(S.comments).flat().every((c) => typeof c.text === "string" && /^[A-Za-z0-9_-]+$/.test(c.authorId)), "a bad comment got through");
});

console.log("every screen still draws");
const shots = renderEverything(ada);
await check(`all ${shots.length} screens draw without an error`, () => {
  const bad = shots.filter((s) => s.error);
  assert(!bad.length, bad.slice(0, 3).map((s) => s.label + ": " + s.error).join("; "));
  assert(shots.every((s) => s.html.length > 50), "a screen came out empty");
});
await check("nothing a person typed became markup, a handler or a script", () => {
  const all = shots.map((s) => s.html).join("\n");
  const problems = new Set();
  for (const s of shots) for (const p of markupProblems(s.html)) problems.add(s.label + ": " + p);
  assert(!problems.size, [...problems].slice(0, 5).join("; "));
  assert(!/<script/i.test(all.replace(/<svg[\s\S]*?<\/svg>/g, "")), "a <script> tag reached the page");
});
await check("what people typed is shown as plain text", () => {
  const all = shots.map((s) => s.html).join("\n");
  assert(all.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "the text of the hostile name should be visible, escaped");
});

console.log("old and new data side by side");
await check("reactions in the older emoji-first shape still show up next to the new shape", () => {
  const n = ada.ev(`likersOf("ok1").sort().join(",")`);
  assert(n.includes("ada") && n.includes("cy"), "likers were: " + n);
});

for (const c of [ada]) c.stop();
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
