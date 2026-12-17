// The live family (scripts/demo/live.mjs) against the real app and the real security rules.
// The Gullick Family is seeded exactly as `npm run demo` seeds it; Ollie drives the real page script through the harness (his
// phone); the bot answers as the family, each write signed in as that person. Checks that every bot write is accepted by the
// rules, has the app's exact shape, shows up on Ollie's phone (reaction counts, comments, the bell), keeps the standings the
// demo needs (Ollie #1, Joe sole last), never writes twice (a restarted bot) and that Day 1 (a brand-new party; Mom joins; the
// family follows; Grandma posts first) works, with and without Mom.
//
// Run with the emulators already up (DEMO_PORT_SET=<k> picks the port set, e.g. a demo started with run.mjs --ports 3):
//   DEMO_PORT_SET=3 node tests/demo-live.test.mjs
// or let firebase start them (auth is optional: without it the bot finds the Day 1 party by its name and its creator's name):
//   firebase emulators:exec --only firestore,auth --project demo-receipts "node tests/demo-live.test.mjs"
// The test wipes the emulators' data of that port set. Never point it at a port set someone is rehearsing on.
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync, existsSync } from "node:fs";
import { createClient, until as waitFor, sleep } from "./harness.mjs";
import { seedFamily, DEFAULT_FAMILY_PATH, DEFAULT_PHOTOS_PATH, FALLBACK_JPEG } from "../scripts/demo/seed.mjs";
import { portSet, portSetIndex } from "../scripts/demo/ports.mjs";
import { mondayMorning, demoRules } from "../scripts/demo/run.mjs";
import { startLiveFamily, validateLive, stableId, pickAmbient, weekBoard, isoWeekKey, matchTask, REACTION_EMOJI, PATHS, lineFor } from "../scripts/demo/live.mjs";
const until = (fn, what, ms = 8000) => waitFor(fn, what, ms * 3); // the limits are for a hang, not for a busy Mac
// It wipes the emulators: never on port set 0 (the real demo's), unless asked for on purpose (e.g. no demo is running)
if (portSetIndex() === 0 && process.env.DEMO_TEST_ALLOW_SET0 !== "1") {
  console.error("tests/demo-live.test.mjs wipes the emulators, so it doesn't run on port set 0 (the real demo). Use DEMO_PORT_SET=1..9 (npm run test:demo-show uses 8), or DEMO_TEST_ALLOW_SET0=1 if no demo is running.");
  process.exit(1);
}
const PORTS = portSet();

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: demoRules(), host: "127.0.0.1", port: PORTS.firestore },
});

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 4).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
async function refused(promise) { try { await promise; } catch { return true; } return false; }
const note = (s) => console.log("       " + s);

const family = JSON.parse(readFileSync(DEFAULT_FAMILY_PATH, "utf8"));
const live = JSON.parse(readFileSync(PATHS.live, "utf8"));
const day1 = JSON.parse(readFileSync(PATHS.day1, "utf8"));
const CODE = family.party.code;
const PP = "parties/" + CODE;
const UID = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
const KEY = Object.fromEntries(family.members.map((m) => [m.uid, m.key]));
const NAME = Object.fromEntries(family.members.map((m) => [m.key, m.name]));
const SCALE = 0.2; // the bot's timings run 5x faster here

const serverDoc = async (path) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(path).get(); }); return d.exists ? d.data() : null; };
const serverDocs = async (path) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { const s = await ctx.firestore().collection(path).get(); out = s.docs.map((d) => ({ id: d.id, ...d.data() })); }); return out; };
async function clearAll() {
  for (let i = 0; i < 5; i++) {
    try { await env.clearFirestore(); return; } catch (e) { if (i === 4) note("(couldn't clear the emulator: " + String(e.message || e).slice(0, 80) + ")"); }
    await sleep(500 * (i + 1));
  }
}
const authUp = await fetch(`http://127.0.0.1:${PORTS.auth}/`, { signal: AbortSignal.timeout(1500) }).then(() => true, () => false);

/* ------------------------------------------------------------------------------------------------ 1. config and pure helpers */
console.log("\nlive.json and the helpers");
await check("live.json is valid against family.json and day1.json", () => eq(validateLive(live, family, day1), []));
await check("the film's times: all 13 are in before its giant 13 (ad-copy.json, \"family\" + 4 s), one by one, Dad and Grandma first", () => {
  const copy = JSON.parse(readFileSync(new URL("../scripts/demo/ad-copy.json", import.meta.url), "utf8")), big = copy.steps.family.titles.find((x) => x.text === "13").at * 1000;
  const at = day1.joiners.map((j) => j.afterMs), beat = 400; // the stage's beat, the look at who is in, the write
  eq([day1.joiners.length + 2, new Set(day1.joiners.map((j) => j.member)).size], [13, 11]);
  eq(day1.joiners.slice(0, 2).map((j) => j.member), ["dad", "grandma"]);
  assert(at.every((t, i) => !i || t - at[i - 1] >= 150) && at[at.length - 1] + beat < big, at.join(" "));
});
await check("validateLive catches bad emoji, unknown members, long comments and steps without an action", () => {
  const bad = { ollieLivePost: { steps: [{ afterMs: 1, member: "grandma", react: "👍" }, { afterMs: 1, member: "nobody", comment: "hi" }, { afterMs: 1, member: "mom", comment: "x".repeat(241) }, { afterMs: 1, member: "dad" }] } };
  const p = validateLive(bad, family, day1).join("\n");
  for (const want of ["isn't one of the app's reactions", "unknown member", "comment must be", "needs exactly one of"]) assert(p.includes(want), "missing: " + want + "\n" + p);
});
await check("the vote is a dead heat: whatever wins, Joe answers; a line per verdict works too (by the option's exact text, \"*\" for any other)", () => {
  const options = family.currentVote.options.map((o) => o.text), steps = live.voteDecided.steps.filter((s) => s.appeal || s.comment);
  eq(steps.map((s) => s.member), ["joe"]);
  for (const o of [...options, "Wash the car"]) assert(lineFor(steps[0].appeal, o), "nothing to say to " + o);
  eq(lineFor("the same either way", options[0]), "the same either way");
  eq([lineFor({ [options[1]]: "a", "*": "b" }, options[1]), lineFor({ [options[1]]: "a", "*": "b" }, options[2])], ["a", "b"]);
  const bad = JSON.parse(JSON.stringify(live));
  bad.voteDecided.steps.push({ afterMs: 1, member: "grandma", comment: { x: "" } }); bad.fakeVoided.steps[0].comment = { "*": "hi" };
  eq(validateLive(bad, family, day1).length, 2, "an empty line; a line per verdict where there is no verdict");
});
await check("every reaction in live.json is one of the app's five, and the app still offers exactly those", () => {
  const html = readFileSync(new URL("../podium-or-penalty.html", import.meta.url), "utf8");
  const m = html.match(/REACTION_EMOJI\s*=\s*(\[[^\]]*\])/);
  assert(m, "REACTION_EMOJI not found in the app");
  eq(JSON.parse(m[1].replace(/'/g, '"')), REACTION_EMOJI, "the app's reactions");
});
await check("stableId is deterministic and looks like the app's rid()", () => {
  eq(stableId("x"), stableId("x")); assert(stableId("x") !== stableId("y")); assert(/^[0-9a-z]{9}$/.test(stableId("anything")));
});
await check("Day 1 task match: the suggested fitness list's 'Take a long walk' wins over a run", () => {
  eq(matchTask([{ name: "Go for a run" }, { name: "Take a long walk" }], day1.firstPost.taskMatch).name, "Take a long walk");
  eq(matchTask([{ name: "Brunch" }], day1.firstPost.taskMatch), null);
});
await check("the ambient chooser refuses a post that would change the top three or the sole last place", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const wk = isoWeekKey(new Date(Date.parse("2026-12-14T10:00:00-08:00")));
  const posts = [["a", 30], ["b", 20], ["c", 18], ["d", 10], ["e", 0]].map(([m, pts], i) => ({ id: "p" + i, memberId: m, points: pts, weekKey: wk, ts: 0 }));
  const tasks = [{ id: "big", name: "Big", points: 15 }, { id: "small", name: "Small", points: 5 }];
  const uidOf = (k) => k;
  const r1 = pickAmbient({ candidates: [{ member: "d", task: "big" }], posts, flags: {}, ownerUid: "a", memberIds: ids, uidOf, tasks, now: Date.parse("2026-12-14T10:00:00-08:00") });
  assert(!r1.ok && /top three/.test(r1.why), JSON.stringify(r1));
  const r2 = pickAmbient({ candidates: [{ member: "d", task: "big" }, { member: "d", task: "small" }], posts, flags: {}, ownerUid: "a", memberIds: ids, uidOf, tasks, now: Date.parse("2026-12-14T10:00:00-08:00") });
  assert(r2.ok && r2.task.id === "small", JSON.stringify(r2.why));
  eq(weekBoard({ posts, flags: { p0: { a: 1 } }, ownerUid: "a", memberIds: ids, weekKey: wk })[0].id, "b", "a voided post doesn't count");
});

/* ------------------------------------------------------------------------------------------------ 2. the Gullick Family, live */
// the clock every demo starts on, a week on: 7 to 14 days behind this Mac, so every post of the bot and of Ollie needs the
// demo's own rules (run.mjs demoRules)
const monday = mondayMorning();
monday.setDate(monday.getDate() - 7);
const NOW = monday.getTime();
console.log(`\nthe family party, as of ${new Date(NOW).toString()}`);
const realStart = Date.now();
const clock = () => NOW + (Date.now() - realStart);
await clearAll();
const summary = await seedFamily({ env, now: NOW, createAuth: false });
const WK = summary.currentWeek;
const lines = [], events = [];
const startBot = (extra = {}) => startLiveFamily({ env, firestorePort: PORTS.firestore, authPort: PORTS.auth, clockOffsetMs: NOW - realStart, timeScale: SCALE, log: (l) => lines.push(l), onEvent: (e) => events.push(e), ...extra });
let bot = await startBot();
const EVENT_KEYS = ["at", "emoji", "kind", "member", "party", "scene", "target", "text", "who"];
const evs = (f) => events.filter(f);
await check("the fresh seed: the bot reports nothing and the presenter has touched nothing (the stage's 'fresh')", () => {
  eq(events, []);
  const s = bot.status();
  eq([s.touched, s.events], [[], []]);
  assert(Object.values(s.watching).every(Boolean), "watching everything");
});

const devices = [];
async function open(key, { code = CODE, actseen = clock(), uid = UID[key], email = `${key}@${family.login.emailDomain}`, name = NAME[key], search = "", saved = null, wait = true } = {}) {
  const fs = env.authenticatedContext(uid).firestore();
  const c = createClient({ uid, fs, now: clock, search, saved: saved || [["rcpt:welcomed:" + code, "1"], ["rcpt:lastParty:" + uid, code], ["rcpt:lastParty", code], ["rcpt:actseen:" + code, String(actseen)]] });
  c.fs = fs; c.signIn({ email }); devices.push(c);
  await c.ev(`onAuth(${JSON.stringify({ uid, email, displayName: name })})`);
  if (wait) await until(() => c.S.party && c.S.party.code === code && c.S.members[uid] && c.S.log.length > 0, key + " to open " + code, 20000);
  return c;
}
const ollie = await open("ollie");
const boardOf = (c) => c.ev(`ranked(THIS_WEEK).map((r) => ({ key: ${JSON.stringify(KEY)}[r.id] || r.id, pts: r.pts, rank: r.rank }))`);
const rx = (c, id) => Object.fromEntries(c.ev(`reactionCounts(${JSON.stringify(id)}).filter((r) => r.n).map((r) => [r.e, r.n])`));
const commentsOn = (c, id) => (c.S.comments[id] || []).map((x) => ({ who: KEY[x.authorId], text: x.text }));
const bell = (c) => c.ev("activityUnseenCount()");

let liveId = null;
await check("Ollie posts the Workout on his phone (real page script): 'Posted. Up to #1'", async () => {
  await ollie.click("open-create"); await ollie.click("pick-task", { id: family.liveTask || "t_workout" });
  ollie.ev(`S.draftPhoto = ${JSON.stringify(FALLBACK_JPEG)}`); ollie.set("#log-note", "Monday lift before work");
  await ollie.click("confirm-log");
  assert(/Posted\. Up to #1/.test(ollie.lastToast()), "toast: " + ollie.lastToast());
  liveId = ollie.S.log.find((e) => e.memberId === UID.ollie && e.taskId === (family.liveTask || "t_workout") && e.weekKey === WK && Math.abs(e.ts - clock()) < 60000).id;
});
await check("event: Ollie's live post, as the presenter's action ({kind: post, member: ollie, target, scene: later}); touched: post", async () => {
  await until(() => evs((e) => e.kind === "post" && e.target === liveId).length, "the post event", 5000);
  const [e] = evs((x) => x.kind === "post" && x.target === liveId);
  eq([e.member, e.who, e.party, e.scene, e.emoji], ["ollie", "Ollie", CODE, "later", null]);
  assert(/^Ollie posted .+ \(\+\d+\)$/.test(e.text), e.text);
  assert(Math.abs(e.at - Date.now()) < 60000, "at: the real clock");
  assert(bot.status().touched.includes("post"), "touched: " + bot.status().touched);
});
const want = live.ollieLivePost.steps;
const lastStep = Math.max(...want.map((s) => s.afterMs));
await check("the family reacts within the scripted time (" + (lastStep / 1000) + " s at full speed), each reaction stored as the app stores it", async () => {
  await until(async () => { const c = await serverDoc(`${PP}/comments/${liveId}`); return c && c.items.filter((i) => [UID.matthew, UID.grandma].includes(i.authorId)).length >= 2; }, "the last scripted comment", lastStep * SCALE + 8000);
  await until(async () => { const r = await serverDoc(`${PP}/reactions/${liveId}`) || {}; return want.filter((s) => s.react).every((s) => r[UID[s.member]] && r[UID[s.member]][s.react]); }, "all reactions", 8000);
  const r = await serverDoc(`${PP}/reactions/${liveId}`);
  for (const s of want.filter((x) => x.react)) {
    const mine = r[UID[s.member]];
    assert(mine && typeof mine[s.react] === "number", `${s.member} ${s.react} missing`);
    assert(Math.abs(mine[s.react] - clock()) < 60000, `${s.member}'s reaction isn't stamped with the app's clock`);
  }
  assert(bot.status().touched.includes("family"), "touched: the bot's own writes count too (the data isn't the seed any more)");
});
await check("comments have the app's exact shape (id, authorId, authorName, text, ts) and the right order", async () => {
  const c = await serverDoc(`${PP}/comments/${liveId}`);
  const bot = c.items.filter((i) => i.authorId !== UID.ollie);
  eq(bot.map((i) => [KEY[i.authorId], i.text]), want.filter((s) => s.comment).map((s) => [s.member, s.comment]));
  for (const i of bot) { eq(Object.keys(i).sort(), ["authorId", "authorName", "id", "text", "ts"]); assert(/^[0-9a-z]{9}$/.test(i.id)); eq(i.authorName, NAME[KEY[i.authorId]]); }
});
await check("Ollie's phone shows them: reaction counts, the comments and the bell", async () => {
  await until(() => commentsOn(ollie, liveId).length >= 2 && Object.values(rx(ollie, liveId)).reduce((a, b) => a + b, 0) >= want.filter((s) => s.react).length, "Ollie's phone to catch up", 8000);
  const counts = rx(ollie, liveId), expect = {};
  want.filter((s) => s.react).forEach((s) => (expect[s.react] = (expect[s.react] || 0) + 1));
  const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
  eq(sorted(counts), sorted(expect), "reaction counts on Ollie's post");
  eq(commentsOn(ollie, liveId).map((x) => x.who), want.filter((s) => s.comment).map((s) => s.member));
  const n = bell(ollie);
  assert(n >= want.length, `the bell counts ${n}, expected at least ${want.length}`);
  note(`Ollie's bell: ${n} new; reactions ${Object.entries(counts).map(([e, k]) => e + k).join(" ")}`);
});
await check("events: one per reaction and comment the family wrote, in order, each with who, emoji/quote, the post and a human line", () => {
  const mine = evs((e) => (e.kind === "react" || e.kind === "comment") && e.target === liveId);
  // each one, once; in about the scripted order (here the steps are 0.3 s apart, so under load neighbours can swap)
  const got = mine.map((e) => JSON.stringify([e.kind, e.member, e.emoji || e.quote]));
  const exp = want.map((s) => JSON.stringify([s.react ? "react" : "comment", s.member, s.react || s.comment]));
  eq([...got].sort(), [...exp].sort());
  for (const [i, g] of got.entries()) assert(Math.abs(exp.indexOf(g) - i) <= 3, `${g} is #${i + 1}, scripted #${exp.indexOf(g) + 1}`);
  for (const e of mine) {
    for (const k of EVENT_KEYS) assert(k in e, "no " + k);
    eq([e.who, e.party, e.scene], [NAME[e.member], CODE, "later"]);
    if (e.kind === "react") eq(e.text, `${NAME[e.member]} ${e.emoji} Ollie's Workout`);
    else eq(e.text, `${NAME[e.member]}: "${e.quote}"`);
  }
  assert(bot.status().events.length >= mine.length, "status() has them too");
});
await check("the bot's writes are real: the rules refuse Grandma writing Mom's reaction or a comment in Matthew's name", async () => {
  const g = env.authenticatedContext(UID.grandma).firestore();
  assert(await refused(g.doc(`${PP}/reactions/${liveId}`).set({ [UID.mom]: { [REACTION_EMOJI[0]]: clock() } }, { merge: true })), "foreign reaction accepted");
  const cur = await serverDoc(`${PP}/comments/${liveId}`);
  assert(await refused(g.doc(`${PP}/comments/${liveId}`).set({ items: [...cur.items, { id: "zzzzzzzzz", authorId: UID.matthew, authorName: "Matthew", text: "hi", ts: clock() }] })), "comment as someone else accepted");
  await g.terminate();
});

await check("Ollie voids Matthew's fake run: Matthew and Nick comment under it, in this order, and Ollie's phone shows it", async () => {
  const before = ((await serverDoc(`${PP}/comments/${live.fakeVoided.postId}`)) || { items: [] }).items.length, steps = live.fakeVoided.steps, said = steps.map((s) => [s.member, s.comment]);
  eq(steps.map((s) => [s.member, s.on]), [["matthew", "fake"], ["nick", "fake"]]);
  await ollie.click("toggle-void", { id: live.fakeVoided.postId });
  await until(async () => (await serverDoc(`${PP}/comments/${live.fakeVoided.postId}`)).items.length >= before + steps.length, "their comments", Math.max(...steps.map((s) => s.afterMs)) * SCALE + 8000);
  eq((await serverDoc(`${PP}/comments/${live.fakeVoided.postId}`)).items.slice(before).map((i) => [KEY[i.authorId], i.text]), said);
  await until(() => commentsOn(ollie, live.fakeVoided.postId).some((x) => x.text === steps[1].comment), "Ollie's phone to show Nick's", 8000);
});
await check("event: the void ({kind: void, member: ollie, target: the fake}) and the comments after it; touched: void", () => {
  const v = evs((e) => e.kind === "void");
  eq(v.length, 1);
  eq([v[0].member, v[0].target, v[0].text, v[0].scene], ["ollie", live.fakeVoided.postId, "Ollie voided Matthew's fake post", "later"]);
  const after = events.slice(events.indexOf(v[0]) + 1).filter((e) => e.kind === "comment");
  eq(after.map((e) => e.member), live.fakeVoided.steps.filter((s) => s.comment).map((s) => s.member));
  assert(bot.status().touched.includes("void"), "touched");
});
await check("Ollie's ballot decides the vote: Joe comments on the result (Penalty tab)", async () => {
  await ollie.click("approve-toggle", { period: WK, key: "o0" });
  await ollie.click("submit-ballot", { period: WK });
  await until(() => ollie.S.punishments[WK] && ollie.S.punishments[WK].phase === "final", "the result", 10000);
  const winner = ollie.S.punishments[WK].winner.text;
  const step = live.voteDecided.steps.find((s) => s.appeal);
  const text = lineFor(step.appeal, winner);
  await until(() => ollie.S.punishments[WK].appeal && ollie.S.punishments[WK].appeal.text, "Joe's comment on Ollie's phone", step.afterMs * SCALE + 8000);
  eq(ollie.S.punishments[WK].appeal.text, text); eq(ollie.S.punishments[WK].appeal.by, NAME.joe);
  ollie.ev("S.modal = null; S.lightbox = null; S.profileId = null; S.tab = 'vote'; render();");
  assert(ollie.html.includes(text.replace(/'/g, "&#39;")) || ollie.html.includes(text), "the Penalty tab shows Joe's comment");
  eq(winner, family.currentVote.options[0].text);
  note(`result: ${winner}; Joe: "${text}"`);
});
await check("event: the vote ({kind: vote, member: ollie (his ballot decided it), text 'Joe: <result>'}); Joe's comment on it; touched: ballot", () => {
  const v = evs((e) => e.kind === "vote");
  eq(v.length, 1);
  eq([v[0].member, v[0].who, v[0].target, v[0].text], ["ollie", "Ollie", null, `Joe: ${ollie.S.punishments[WK].winner.text}`]);
  const joe = evs((e) => e.kind === "comment" && e.member === "joe" && e.target === null);
  eq(joe.length, 1, "Joe's comment on the result"); eq(joe[0].quote, ollie.S.punishments[WK].appeal.text);
  assert(bot.status().touched.includes("ballot"), "touched");
});
await check("after the vote (ambient.after = vote), a family member posts a photo: one per Ollie post; Ollie stays #1 and Joe is still the only one in last place", async () => {
  eq(live.ambient.after, "vote", "live.json: not between the post and the void (it would move the cards under the presenter's finger)");
  const ambientId = stableId(`ambient|${CODE}|${liveId}`);
  await until(async () => !!(await serverDoc(`${PP}/log/${ambientId}`)), "the ambient post", (live.ambient.afterMs + 4000) * SCALE + 8000);
  const p = { id: ambientId, ...(await serverDoc(`${PP}/log/${ambientId}`)) };
  assert(p.ts > clock() - 60000 && p.memberId !== UID.ollie, "a fresh post by someone else");
  const media = await serverDoc(`${PP}/media/${p.id}`);
  assert(media && /^data:image\//.test(media.photo), "the full photo is in media/");
  assert(/^data:image\//.test(p.thumb), "the feed picture is on the post");
  eq(Object.keys(p).filter((k) => k !== "id").sort(), ["avatarColor", "avatarSeed", "category", "memberId", "memberName", "note", "points", "taskId", "taskName", "thumb", "ts", "weekKey"].sort());
  await until(() => ollie.S.log.some((e) => e.id === p.id), "Ollie's feed to show it", 8000);
  const b = boardOf(ollie);
  eq(b[0].key, "ollie", "#1"); eq(b[0].rank, 1);
  const lastPts = b[b.length - 1].pts;
  eq(b.filter((r) => r.pts === lastPts).map((r) => r.key), ["joe"], "sole last place");
  note(`${NAME[KEY[p.memberId]]} posted ${p.taskName} (+${p.points}): ${b.slice(0, 4).map((r) => r.key + " " + r.pts).join(", ")} … joe ${lastPts}`);
});
await check("event: the family's photo after the vote ({kind: post} by someone else, scene later)", () => {
  const p = evs((e) => e.kind === "post" && e.member !== "ollie" && e.scene === "later");
  eq(p.length, 1); eq(p[0].target, stableId(`ambient|${CODE}|${liveId}`));
  assert(/ posted .+ \(\+\d+\)$/.test(p[0].text), p[0].text);
});
await check("status() lists every trigger with nothing failed", async () => {
  const s = bot.status();
  for (const t of ["ollieLivePost", "fakeVoided", "voteDecided", "ambient"]) assert(s.fired.some((f) => f.trigger === t && f.ok), "no " + t);
  eq(s.counts.failed, 0, "failed writes: " + JSON.stringify(s.errors));
  assert(lines.some((l) => l === `live: Grandma ${REACTION_EMOJI[0]} Ollie's Workout`), "log line 'live: Grandma ❤️ Ollie's Workout'");
});
await check("a restarted bot writes nothing twice", async () => {
  const before = JSON.stringify([await serverDoc(`${PP}/reactions/${liveId}`), await serverDoc(`${PP}/comments/${liveId}`), await serverDoc(`${PP}/comments/${live.fakeVoided.postId}`), (await serverDocs(`${PP}/log`)).length, (await serverDoc(`${PP}/punishments/${WK}`)).appeal]);
  await bot.stop();
  bot = await startBot();
  await sleep((lastStep + live.ambient.afterMs) * SCALE + 3000);
  const after = JSON.stringify([await serverDoc(`${PP}/reactions/${liveId}`), await serverDoc(`${PP}/comments/${liveId}`), await serverDoc(`${PP}/comments/${live.fakeVoided.postId}`), (await serverDocs(`${PP}/log`)).length, (await serverDoc(`${PP}/punishments/${WK}`)).appeal]);
  if (after !== before) { const A = JSON.parse(after), B = JSON.parse(before); A.forEach((x, i) => { if (JSON.stringify(x) !== JSON.stringify(B[i])) note(`changed [${i}]: ${JSON.stringify(B[i]).slice(0, 300)} -> ${JSON.stringify(x).slice(0, 300)}`); }); }
  eq(after === before, true, "the restarted bot changed something");
  const s = bot.status();
  eq(s.counts.done, 0, "writes after a restart: " + JSON.stringify(s.fired.filter((f) => f.ok === true && f.as).map((f) => f.what)));
  assert(s.counts.skipped > 0, "it re-checked the fresh triggers and skipped them");
});
await check("the bot never fights the presenter: a deleted post gets no reactions, an un-voided fake gets no protest", async () => {
  await bot.stop(); bot = await startBot({ timeScale: 1 }); // real timings: the post is gone well before the first reaction is due
  await ollie.click("toggle-void", { id: live.fakeVoided.postId }); // un-void
  await ollie.click("toggle-void", { id: live.fakeVoided.postId }); // void again, then take it back at once
  await ollie.click("toggle-void", { id: live.fakeVoided.postId });
  const id = "zz" + stableId("deleted-post").slice(2);
  const db = ollie.fs, b = db.batch();
  b.set(db.doc(`${PP}/log/${id}`), { memberId: UID.ollie, memberName: "Ollie", avatarSeed: null, avatarColor: null, taskId: "t_read", taskName: "Read 30 minutes", points: 10, category: "Mind", note: "", weekKey: WK, ts: clock(), thumb: FALLBACK_JPEG });
  b.set(db.doc(`${PP}/media/${id}`), { photo: FALLBACK_JPEG });
  await b.commit();
  await sleep(300);
  await db.doc(`${PP}/log/${id}`).delete(); await db.doc(`${PP}/media/${id}`).delete().catch(() => {});
  await sleep(Math.max(lastStep, ...live.fakeVoided.steps.map((s) => s.afterMs)) + 2000);
  eq(await serverDoc(`${PP}/reactions/${id}`), null, "reactions on a deleted post");
  const s = bot.status();
  assert(s.fired.some((f) => f.skipped === "the post is gone"), "skips for the deleted post");
  assert(s.fired.some((f) => f.skipped === "the void was taken back"), "skips for the un-voided fake");
  eq(s.counts.failed, 0);
  await ollie.click("toggle-void", { id: live.fakeVoided.postId }); // leave it voided, as in the demo
});
await bot.stop(); bot = await startBot(); // fast timings again for Day 1
await check("a member who has reacted already, with any emoji (a phone in the audience plays them), gets no second reaction from the bot; the others still react", async () => {
  const id = "zz" + stableId("zach-was-first").slice(2), db = ollie.fs, first = want.find((s) => s.react), own = REACTION_EMOJI.find((e) => e !== first.react);
  await env.authenticatedContext(UID[first.member]).firestore().doc(`${PP}/reactions/${id}`).set({ [UID[first.member]]: { [own]: clock() } });
  const b = db.batch();
  b.set(db.doc(`${PP}/log/${id}`), { memberId: UID.ollie, memberName: "Ollie", avatarSeed: null, avatarColor: null, taskId: "t_read", taskName: "Read 30 minutes", points: 10, category: "Mind", note: "", weekKey: WK, ts: clock(), thumb: FALLBACK_JPEG });
  b.set(db.doc(`${PP}/media/${id}`), { photo: FALLBACK_JPEG });
  await b.commit();
  await until(async () => { const r = (await serverDoc(`${PP}/reactions/${id}`)) || {}; return want.filter((s) => s.react).every((s) => r[UID[s.member]]); }, "the others", lastStep * SCALE + 10000);
  eq(Object.keys((await serverDoc(`${PP}/reactions/${id}`))[UID[first.member]]), [own]);
  assert(bot.status().fired.some((f) => f.skipped === "already reacted"));
});

/* ------------------------------------------------------------------------------------------------ 3. Day 1 */
console.log(`\nDay 1 (auth emulator ${authUp ? "up: the party is found by its owner's email" : "not running: the party is found by its name and its creator's name"})`);
async function day1Account() {
  if (!authUp) return "day1_" + stableId("day1-" + Date.now()).slice(0, 8);
  const password = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now()); // a throwaway emulator password, never shown
  const r = await fetch(`http://127.0.0.1:${PORTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: day1.account.email, password, returnSecureToken: true }) });
  const b = await r.json();
  if (b.localId) return b.localId;
  // already there from an earlier run: look it up
  const l = await (await fetch(`http://127.0.0.1:${PORTS.auth}/identitytoolkit.googleapis.com/v1/projects/demo-receipts/accounts:lookup`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer owner" }, body: JSON.stringify({ email: [day1.account.email] }) })).json();
  return l.users[0].localId;
}
/** the presenter on the fresh phone: a new account starts a party the way the app does (finishCreate, real page script) */
async function createDay1Party(uid, { path = "suggested" } = {}) {
  const c = await open("ollie", { uid, email: day1.account.email, name: day1.account.name, saved: [], wait: false });
  await until(() => c.S.screen === "onboarding" || c.html.includes("Start a party"), "the onboarding screen", 10000).catch(() => {});
  c.ev(`S.onbMode = "create"; S.onbDraft = { ...S.onbDraft, partyName: ${JSON.stringify(day1.party.name)}, yourName: ${JSON.stringify(day1.account.name)}, taskCount: ${day1.tasks.count} }; S.draftAv.color = ${day1.account.colorIdx}`);
  const before = new Set((await serverDocs("parties")).map((p) => p.id));
  if (path === "suggested") {
    // "Suggested task list": the description, then "Suggest tasks" (no network here, so the app's built-in list, as on stage offline)
    c.ev(`S.onbPartyMode = "themed"`);
    c.set("#f-theme", day1.tasks.description);
    await c.click("onb-theme-generate");
    await until(() => c.S.aiGen.status === "done", "the suggested tasks", 10000);
  } else c.ev(`S.onbPartyMode = "personal"`);
  await c.ev("finishCreate()");
  await until(async () => (await serverDocs("parties")).some((p) => !before.has(p.id) && p.ownerId === uid), "the new party", 10000);
  const party = (await serverDocs("parties")).find((p) => !before.has(p.id) && p.ownerId === uid);
  return { c, code: party.id, party };
}
async function joinAsMom(code) {
  const c = await open("mom", { code, search: `?join=${code}&from=Ollie`, saved: [], wait: false });
  await sleep(500);
  c.set("#f-code", code); c.set("#f-name", NAME.mom);
  await c.click("do-join");
  await until(() => c.S.party && c.S.party.code === code, "Mom to be in " + code, 10000);
  return c;
}

let d1 = null;
await check("a brand-new account creates the party on stage the way the app does", async () => {
  const uid = await day1Account();
  d1 = await createDay1Party(uid);
  eq(d1.party.name, day1.party.name);
  await until(() => bot.status().day1.some((p) => p.code === d1.code), "the bot to notice the new party", 8000);
  note(`party ${d1.code}, ${(d1.party.customTasks || []).length} tasks (${d1.party.mode})`);
});
await check("event: the Day-1 party appears ({kind: party, member: ollie, scene: day1, party: its code}); touched: day1 and party", async () => {
  await until(() => evs((e) => e.kind === "party" && e.party === d1.code).length, "the party event", 5000);
  const [e] = evs((x) => x.kind === "party" && x.party === d1.code);
  eq([e.member, e.who, e.scene, e.text], ["ollie", day1.account.name, "day1", `${day1.account.name} started "${day1.party.name}"`]);
  const t = bot.status().touched;
  assert(t.includes("day1") && t.includes("party"), "touched: " + t);
});
await check("nothing happens until Mom joins; then the family joins one by one as themselves", async () => {
  await sleep(1500);
  eq(Object.keys((await serverDocs(`parties/${d1.code}/members`)).map((m) => m.id)).length, 1, "only the creator before Mom joins");
  const mom = await joinAsMom(d1.code);
  const joiners = day1.joiners.map((j) => j.member);
  await until(async () => (await serverDocs(`parties/${d1.code}/members`)).length >= 2 + joiners.length, "everyone to join", Math.max(...day1.joiners.map((j) => j.afterMs)) * SCALE + 10000);
  const members = await serverDocs(`parties/${d1.code}/members`);
  const order = members.filter((m) => joiners.includes(KEY[m.id])).sort((a, b) => a.joinedAt - b.joinedAt).map((m) => KEY[m.id]);
  eq(order, joiners, "join order");
  for (const m of members.filter((x) => joiners.includes(KEY[x.id]))) {
    eq(m.name, NAME[KEY[m.id]]);
    for (const k of Object.keys(m).filter((x) => x !== "id")) assert(["name", "avatarSeed", "avatarColor", "joinedAt", "avatarPhoto"].includes(k), "unexpected member field " + k);
    eq(await serverDoc(`users/${m.id}/parties/${d1.code}`), { code: d1.code, name: day1.party.name, mine: false }, "the party in " + KEY[m.id] + "'s list");
  }
  await until(() => Object.keys(mom.S.members).length === members.length, "Mom's phone to show everyone", 8000);
  await until(() => Object.keys(d1.c.S.members).length === members.length, "Ollie's new phone to show everyone", 8000);
});
await check("events: Mom joins (the presenter, on her phone), then the family, each {kind: join, scene: day1}", () => {
  const j = evs((e) => e.kind === "join" && e.party === d1.code);
  // Mom first; the family's joins are timers a second or two apart (scaled down here), so under load two of them can
  // land in either order: compare them as a set
  eq(j.map((e) => e.member)[0], "mom");
  eq(j.map((e) => e.member).slice(1).sort(), day1.joiners.map((x) => x.member).sort());
  for (const e of j) { eq([e.scene, e.who, e.text], ["day1", NAME[e.member], `${NAME[e.member]} joined "${day1.party.name}"`]); }
});
await check("Grandma posts first (a walk, her caption, the S02 photo) and the family reacts", async () => {
  await until(async () => (await serverDocs(`parties/${d1.code}/log`)).length >= 1, "Grandma's post", (day1.firstPost.afterMs) * SCALE + 8000);
  const [p] = await serverDocs(`parties/${d1.code}/log`);
  eq(KEY[p.memberId], day1.firstPost.member); eq(p.note, day1.firstPost.caption);
  const tasks = (await serverDoc(`parties/${d1.code}`)).customTasks;
  eq(p.taskName, (matchTask(tasks, day1.firstPost.taskMatch) || tasks[0]).name);
  assert(/walk/i.test(p.taskName), "the suggested list has a walk: " + p.taskName);
  assert(await serverDoc(`parties/${d1.code}/media/${p.id}`), "the photo");
  await until(() => d1.c.S.log.some((e) => e.id === p.id), "Ollie's new phone to show Grandma's post", 8000);
  const last = Math.max(...live.day1.afterFirstPost.map((s) => s.afterMs));
  await until(async () => { const c = await serverDoc(`parties/${d1.code}/comments/${p.id}`); return c && c.items.length >= live.day1.afterFirstPost.filter((s) => s.comment).length; }, "the comment on Grandma's post", last * SCALE + 8000);
  note(`Grandma: ${p.taskName} (+${p.points}) "${p.note}"`);
});
await check("events: Grandma's first post and the reactions to it, all scene day1 of that party", async () => {
  const p = evs((e) => e.kind === "post" && e.party === d1.code);
  eq(p.map((e) => e.member), [day1.firstPost.member]);
  await until(() => evs((e) => e.party === d1.code && e.target === p[0].target && (e.kind === "react" || e.kind === "comment")).length >= 1, "the Day-1 reaction events", 8000);
  assert(evs((e) => e.party === d1.code).every((e) => e.scene === "day1"), "scene day1");
  assert(events.every((e) => ["join", "post", "react", "comment", "void", "vote", "party", "other"].includes(e.kind) && EVENT_KEYS.every((k) => k in e)), "every event has the schema");
});
await check("if Mom never joins, the family joins anyway after momWaitMs; a party with no tasks gets the fallback walk", async () => {
  await bot.stop();
  bot = await startBot({ live: { ...live, day1: { ...live.day1, momWaitMs: 15000 } } }); // 3 s here
  // day1.mjs --reset would delete the account; the same account simply starts a second party ("Your own tasks": no tasks)
  const uid = d1.party.ownerId;
  const d2 = await createDay1Party(uid, { path: "personal" });
  eq((d2.party.customTasks || []).length, 0, "no tasks");
  await until(async () => (await serverDocs(`parties/${d2.code}/members`)).length >= 1 + day1.joiners.length, "the family to join without Mom", 15000 * SCALE + Math.max(...day1.joiners.map((j) => j.afterMs)) * SCALE + 10000);
  eq(await serverDoc(`parties/${d2.code}/members/${UID.mom}`), null, "Mom is left for the presenter");
  await until(async () => (await serverDocs(`parties/${d2.code}/log`)).length >= 1, "Grandma's post", day1.firstPost.afterMs * SCALE + 10000);
  const [p] = await serverDocs(`parties/${d2.code}/log`);
  eq(p.taskName, live.day1.fallbackTask.name);
  const party = await serverDoc(`parties/${d2.code}`);
  eq(party.customTasks.map((t) => [t.name, t.addedBy]), [[live.day1.fallbackTask.name, UID.grandma]]);
  const st = bot.status().day1.find((x) => x.code === d2.code);
  assert(/hadn't joined/.test(st.reason), st.reason);
});
await check("a typo in the Day-1 email still makes it the Day 1 party; the stage's \"Everyone's in\" (trigger day1) brings the family without Mom, once", async () => {
  await bot.stop(); bot = await startBot();
  let uid = null;
  const typo = day1.account.email.replace("@", "@typo.");
  if (authUp) {
    const password = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now());
    const b = await (await fetch(`http://127.0.0.1:${PORTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: typo, password, returnSecureToken: true }) })).json();
    uid = b.localId;
    assert(uid, "the typo account: " + JSON.stringify(b.error));
  } else uid = "day1_" + stableId("typo-" + Date.now()).slice(0, 8);
  const d3 = await createDay1Party(uid, { path: "personal" });
  await until(() => bot.status().day1.some((p) => p.code === d3.code), "the bot to take it as the Day 1 party", 8000);
  if (authUp) assert(lines.some((l) => l.includes(d3.code) && l.includes(typo) && /typo\?/.test(l)), "the log names the other email");
  eq(bot.status().day1Code, d3.code, "the stage gets this party's code (the newest)");
  eq(await bot.trigger("day1"), true, "the stage beat starts the family");
  eq(await bot.trigger("day1"), false, "a second press does nothing");
  await until(async () => (await serverDocs(`parties/${d3.code}/members`)).length >= 1 + day1.joiners.length, "the family, without Mom", Math.max(...day1.joiners.map((j) => j.afterMs)) * SCALE + 10000);
  eq(await serverDoc(`parties/${d3.code}/members/${UID.mom}`), null, "Mom is still the presenter's beat");
  eq(bot.status().day1.find((x) => x.code === d3.code).reason, "started by hand");
  await until(async () => (await serverDocs(`parties/${d3.code}/log`)).length >= 1, "Grandma's first post", day1.firstPost.afterMs * SCALE + 10000);
});
await check("a family member's own new party, and a \"Try a demo team\" party, are never the Day 1 party", async () => {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().doc("parties/ZZFAM").set({ name: "Ollie's other party", code: "ZZFAM", ownerId: UID.ollie, createdAt: clock(), mode: "personal" });
    await ctx.firestore().doc("parties/ZZDMO").set({ name: "Demo team", code: "ZZDMO", ownerId: "demo_wes", createdAt: clock(), demo: true });
  });
  await sleep(2500);
  const codes = bot.status().day1.map((p) => p.code);
  assert(!codes.includes("ZZFAM") && !codes.includes("ZZDMO"), "taken as Day 1: " + codes.join(", "));
});
await check("Day 1 bookkeeping: nothing failed, every write was accepted by the rules", () => {
  const s = bot.status();
  eq(s.counts.failed, 0, JSON.stringify(s.errors));
});

await bot.stop();
for (const c of devices) { try { c.stop(); await c.ev("onAuth(null)"); await c.fs.terminate(); } catch {} }
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
