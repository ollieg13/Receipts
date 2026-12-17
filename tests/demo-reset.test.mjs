// npm run demo:reset between run-throughs, end to end on the real page script and the real rules: the live family bot
// (scripts/demo/live.mjs) and Day 1 (scripts/demo/day1.mjs) across a reset exactly as run.mjs does it:
//   /__reset-begin: the bot stops  ->  wipe Firestore + Auth (emulator REST)  ->  seed.mjs  ->  prepareDay1  ->
//   /__reset-done: a new generation (the stage restarts every phone) and the bot starts again.
// Checks: the reseed is the same party document for document even though the old phones stay open during it (no ghost writes
// from them), the new bot writes nothing on its own, then re-arms: every reaction and comment of the second run-through
// lands exactly once (nothing doubled from the first one), the void and the ballot answer again, Day 1 works again with the
// same email. Then a reset under a bot that is NOT stopped (npm run demo:live next to the demo): no spurious writes, and it
// still answers the next post. Last, the real command (run.mjs --reset, as npm run demo:reset and the stage's Play run it)
// against this process standing in for a demo whose clock has run on for three hours: back to the same Monday 09:30.
//
//   DEMO_PORT_SET=8 firebase emulators:exec --only auth,firestore --config <set 8 config> "node tests/demo-reset.test.mjs"
//   (npm run test:demo-show does this). It wipes the emulators of its port set, so it never runs on set 0.
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import vm from "node:vm";
import { createHash } from "node:crypto";
import { createClient, until as waitFor, sleep } from "./harness.mjs";
import { seedFamily, FALLBACK_JPEG } from "../scripts/demo/seed.mjs";
import { prepareDay1, day1Status, readDay1, readFamily } from "../scripts/demo/day1.mjs";
import { portSet, portSetIndex } from "../scripts/demo/ports.mjs";
import { startLiveFamily, stableId, PATHS, lineFor } from "../scripts/demo/live.mjs";
import { mondayMorning, demoRules, usePortSet, createDemoServer, controlRoutes, writeControlFile, removeControlFile, startMonday, PATHS as RUN } from "../scripts/demo/run.mjs";
const until = (fn, what, ms = 8000) => waitFor(fn, what, ms * 3); // the limits are for a hang, not for a busy Mac

const K = portSetIndex();
if (K === 0) { console.error("tests/demo-reset.test.mjs wipes the emulators, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); process.exit(1); }
const P = portSet(K), PROJECT = "demo-receipts";
const authHost = `127.0.0.1:${P.auth}`, firestoreHost = `127.0.0.1:${P.firestore}`;
try { await fetch(`http://${authHost}/`, { signal: AbortSignal.timeout(2000) }); }
catch { console.error(`No Auth emulator at ${authHost}. Run this under: firebase emulators:exec --only auth,firestore (port set ${K}).`); process.exit(1); }
const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: { rules: demoRules(), host: "127.0.0.1", port: P.firestore } });

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 5).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
const note = (s) => console.log("       " + s);

const family = readFamily(), day1 = readDay1(), live = JSON.parse(readFileSync(PATHS.live, "utf8"));
const CODE = family.party.code, PP = "parties/" + CODE;
const UID = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
const KEY = Object.fromEntries(family.members.map((m) => [m.uid, m.key]));
const NAME = Object.fromEntries(family.members.map((m) => [m.key, m.name]));
const FAKE = live.fakeVoided.postId;
const SCALE = 0.25; // the bot's timings run 4x faster here

const serverDoc = async (p) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(p).get(); }); return d.exists ? d.data() : null; };
const serverDocs = async (p) => { let out; await env.withSecurityRulesDisabled(async (ctx) => { const s = await ctx.firestore().collection(p).get(); out = s.docs.map((d) => ({ id: d.id, ...d.data() })); }); return out; };

/* Every document in the emulator (REST, as the owner), as path -> hash of its fields: the whole database, for comparing seeds. */
const REST = `http://${firestoreHost}/v1/projects/${PROJECT}/databases/(default)/documents`;
const OWNER = { Authorization: "Bearer owner", "Content-Type": "application/json" };
async function collectionIds(docPath) {
  const r = await fetch(`${REST}${docPath ? "/" + docPath : ""}:listCollectionIds`, { method: "POST", headers: OWNER, body: JSON.stringify({ pageSize: 500 }) });
  return ((await r.json()).collectionIds || []);
}
async function dumpAll() {
  const out = new Map();
  async function walkCollection(coll) {
    let token = "";
    do {
      const r = await (await fetch(`${REST}/${coll}?pageSize=300&showMissing=true${token ? "&pageToken=" + encodeURIComponent(token) : ""}`, { headers: OWNER })).json();
      for (const d of r.documents || []) {
        const p = d.name.split("/documents/")[1];
        if (d.fields) out.set(p, createHash("sha1").update(JSON.stringify(sortKeys(d.fields))).digest("hex").slice(0, 12));
        for (const c of await collectionIds(p)) await walkCollection(p + "/" + c);
      }
      token = r.nextPageToken || "";
    } while (token);
  }
  for (const c of await collectionIds("")) await walkCollection(c);
  return out;
}
function sortKeys(x) {
  if (Array.isArray(x)) return x.map(sortKeys);
  if (x && typeof x === "object") return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sortKeys(x[k])]));
  return x;
}
function diff(a, b) {
  const out = [];
  for (const [k, v] of a) if (!b.has(k)) out.push("- " + k); else if (b.get(k) !== v) out.push("~ " + k);
  for (const k of b.keys()) if (!a.has(k)) out.push("+ " + k);
  return out;
}
async function wipe(url) { // run.mjs resetMode's wipe(): the emulator's clear endpoint, a few tries
  for (let i = 0; i < 4; i++) {
    try { const r = await fetch(url, { method: "DELETE", signal: AbortSignal.timeout(15000) }); if (r.ok) return true; } catch {}
    await sleep(700 * (i + 1));
  }
  return false;
}

// the clock every demo starts on: a Monday 09:30, up to six days behind this Mac's
const NOW = mondayMorning().getTime(), realStart = Date.now();
const clock = () => NOW + (Date.now() - realStart);

/* ---------------- the bot, the phones, the presenter's actions ---------------- */
const lines = [];
const startBot = (extra = {}) => startLiveFamily({ env, firestorePort: P.firestore, authPort: P.auth, clockOffsetMs: NOW - realStart, timeScale: SCALE, log: (l) => lines.push(l), ...extra });
let devices = [];
async function open(key, { code = CODE, uid = UID[key], email = `${key}@${family.login.emailDomain}`, name = NAME[key], search = "", saved = null, wait = true } = {}) {
  const fs = env.authenticatedContext(uid).firestore();
  const c = createClient({ uid, fs, now: clock, search, saved: saved || [["rcpt:welcomed:" + code, "1"], ["rcpt:lastParty:" + uid, code], ["rcpt:lastParty", code], ["rcpt:actseen:" + code, String(clock())]] });
  c.fs = fs; c.signIn({ email }); devices.push(c);
  await c.ev(`onAuth(${JSON.stringify({ uid, email, displayName: name })})`);
  if (wait) await until(() => c.S.party && c.S.party.code === code && c.S.members[uid] && c.S.log.length > 0, key + " to open " + code, 20000);
  return c;
}
async function closeDevices(list) { for (const c of list) { try { c.stop(); await c.ev("onAuth(null)"); await c.fs.terminate(); } catch {} } }
async function ollieposts(ollie, note) {
  await ollie.click("open-create"); await ollie.click("pick-task", { id: family.liveTask || "t_workout" });
  ollie.ev(`S.draftPhoto = ${JSON.stringify(FALLBACK_JPEG)}`); ollie.set("#log-note", note);
  await ollie.click("confirm-log");
  assert(/Posted\. Up to #1/.test(ollie.lastToast()), "toast: " + ollie.lastToast());
  const p = ollie.S.log.filter((e) => e.memberId === UID.ollie && e.note === note).sort((a, b) => b.ts - a.ts)[0];
  assert(p, "the new post in Ollie's feed");
  return p.id;
}
const want = live.ollieLivePost.steps, lastStep = Math.max(...want.map((s) => s.afterMs));
/* every scripted reaction and comment on Ollie's post, each exactly once */
async function expectFamilyOn(postId, what) {
  await until(async () => {
    const r = (await serverDoc(`${PP}/reactions/${postId}`)) || {}, c = (await serverDoc(`${PP}/comments/${postId}`)) || { items: [] };
    return want.filter((s) => s.react).every((s) => r[UID[s.member]] && r[UID[s.member]][s.react]) && want.filter((s) => s.comment).every((s) => c.items.some((i) => i.authorId === UID[s.member] && i.text === s.comment));
  }, "the family on " + what, lastStep * SCALE + 10000);
  await sleep(1500);
  const r = await serverDoc(`${PP}/reactions/${postId}`), items = (await serverDoc(`${PP}/comments/${postId}`)).items;
  const expectR = {};
  for (const s of want.filter((x) => x.react)) (expectR[UID[s.member]] ||= []).push(s.react);
  for (const [uid, emojis] of Object.entries(expectR)) eq(Object.keys(r[uid]).sort(), emojis.slice().sort(), KEY[uid] + "'s reactions on " + what);
  eq(Object.keys(r).sort(), Object.keys(expectR).sort(), "who reacted to " + what);
  const bot = items.filter((i) => i.authorId !== UID.ollie);
  eq(bot.map((i) => [KEY[i.authorId], i.text]).filter(([k, t]) => want.some((s) => s.comment === t)), want.filter((s) => s.comment).map((s) => [s.member, s.comment]), "the scripted comments on " + what + ", once each, in order");
  eq(new Set(items.map((i) => i.id)).size, items.length, "comment ids are unique");
}
async function doVoid(ollie) {
  await ollie.click("toggle-void", { id: FAKE });
  const steps = live.fakeVoided.steps;
  await until(async () => { const c = await serverDoc(`${PP}/comments/${FAKE}`); return c && steps.filter((s) => s.on === "fake").every((s) => c.items.some((i) => i.authorId === UID[s.member] && i.text === s.comment)); }, "Matthew and Nick on the fake", Math.max(...steps.map((s) => s.afterMs)) * SCALE + 10000);
  await sleep(1000);
  const items = (await serverDoc(`${PP}/comments/${FAKE}`)).items;
  for (const s of steps.filter((x) => x.on === "fake")) eq(items.filter((i) => i.authorId === UID[s.member] && i.text === s.comment).length, 1, `"${s.comment}" once`);
}
async function doBallot(ollie, wk, n = 0) {
  await ollie.click("approve-toggle", { period: wk, key: "o" + n });
  await ollie.click("submit-ballot", { period: wk });
  await until(() => ollie.S.punishments[wk] && ollie.S.punishments[wk].phase === "final", "the result", 10000);
  const step = live.voteDecided.steps.find((s) => s.appeal);
  await until(async () => { const v = await serverDoc(`${PP}/punishments/${wk}`); return v.appeal && v.appeal.text; }, "Joe's comment on the result", step.afterMs * SCALE + 10000);
  const v = await serverDoc(`${PP}/punishments/${wk}`);
  const verdict = family.currentVote.options[n].text;
  eq([v.winner.text, v.appeal.by, v.appeal.text], [verdict, NAME.joe, lineFor(step.appeal, verdict)]);
  return v;
}
async function day1Account() {
  const password = "t-" + stableId("pw" + Math.random()) + stableId("pw" + Date.now()); // throwaway emulator password, never shown
  const r = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: day1.account.email, password, returnSecureToken: true }) });
  const b = await r.json();
  if (!b.localId) throw new Error("sign-up refused: " + JSON.stringify(b.error && b.error.message));
  return b.localId;
}
async function day1Run(tag) {
  const uid = await day1Account();
  const c = await open("ollie", { uid, email: day1.account.email, name: day1.account.name, saved: [], wait: false });
  await until(() => c.S.screen === "onboarding" || c.html.includes("Start a party"), "the onboarding screen", 10000).catch(() => {});
  c.ev(`S.onbMode = "create"; S.onbDraft = { ...S.onbDraft, partyName: ${JSON.stringify(day1.party.name)}, yourName: ${JSON.stringify(day1.account.name)}, taskCount: ${day1.tasks.count} }; S.draftAv.color = ${day1.account.colorIdx}; S.onbPartyMode = "themed";`);
  c.set("#f-theme", day1.tasks.description);
  await c.click("onb-theme-generate");
  await until(() => c.S.aiGen.status === "done", "the suggested tasks", 10000);
  await c.ev("finishCreate()");
  const st = await until(async () => { const s = await day1Status({ env, authHost, firestoreHost, projectId: PROJECT }); return s.code ? s : null; }, "day1Status to see the party", 10000);
  await until(() => bot.status().day1Code === st.code, "the bot to report the Day-1 code (what the stage shows)", 10000);
  const mom = await open("mom", { code: st.code, search: `?join=${st.code}&from=Ollie`, saved: [], wait: false });
  await sleep(300);
  mom.set("#f-code", st.code); mom.set("#f-name", NAME.mom);
  await mom.click("do-join");
  await until(() => mom.S.party && mom.S.party.code === st.code, "Mom to be in " + st.code, 10000);
  const joiners = day1.joiners.map((j) => j.member);
  await until(async () => (await serverDocs(`parties/${st.code}/members`)).length >= 2 + joiners.length, "the family to join " + tag, Math.max(...day1.joiners.map((j) => j.afterMs)) * SCALE + 10000);
  await until(async () => (await serverDocs(`parties/${st.code}/log`)).length >= 1, "Grandma's first post " + tag, day1.firstPost.afterMs * SCALE + 10000);
  await sleep(1000);
  const s = await day1Status({ env, authHost, firestoreHost, projectId: PROJECT });
  const keys = s.members.map((m) => m.key);
  eq(keys.slice(0, 2), ["day1", "mom"], "creator, then Mom");
  // Each joins exactly once. Not the exact order: the joins are scheduled 0.6 s apart (less at SCALE), and under a loaded test
  // machine two neighbours can land swapped, which nobody can see on stage. tests/demo-live.test.mjs checks the order unhurried.
  eq([...keys.slice(2)].sort(), [...joiners].sort(), "the family, each once");
  const posts = await serverDocs(`parties/${st.code}/log`);
  eq(posts.map((p) => KEY[p.memberId]), [day1.firstPost.member], "exactly one first post, Grandma's");
  return { code: st.code, uid };
}
const famState = async (wk) => {
  const flags = await serverDoc(`${PP}/flags/${FAKE}`), v = await serverDoc(`${PP}/punishments/${wk}`);
  return { voided: !!(flags && flags.voters && flags.voters[UID.ollie]), phase: v && v.phase, ballots: v && v.ballots ? Object.keys(v.ballots).length : null, appeal: !!(v && v.appeal && v.appeal.text) };
};

/* ================================================================================================ first run-through */
console.log(`\nfirst run-through (port set ${K}; the app's clock ${new Date(NOW).toString()})`);
await wipe(`http://${firestoreHost}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
await wipe(`http://${authHost}/emulator/v1/projects/${PROJECT}/accounts`);
const sum1 = await seedFamily({ env, now: NOW, createAuth: false });
const W = sum1.currentWeek;
const seeded = await dumpAll();
note(`seeded ${seeded.size} documents; week ${W}`);
let bot = await startBot();
let ollie = await open("ollie");
const mom1 = await open("mom"), grandma1 = await open("grandma");
let post1 = null;
await check("Ollie posts (#1), the family reacts and comments, each once", async () => {
  post1 = await ollieposts(ollie, "Monday lift before work");
  await expectFamilyOn(post1, "the first post");
  await until(() => mom1.S.log.some((e) => e.id === post1) && grandma1.S.log.some((e) => e.id === post1), "Mom's and Grandma's phones", 8000);
});
await check("void -> Matthew and Nick answer once; the last ballot -> Rake the leaves, Joe comments", async () => {
  await doVoid(ollie);
  await doBallot(ollie, W);
});
let d1a = null;
await check("Day 1: the account signs up, makes the party; Mom joins; the family follows in order; Grandma posts once", async () => {
  d1a = await day1Run("(first run)");
  note(`Day-1 party ${d1a.code}`);
});
await check("first run bookkeeping: the bot failed nothing", () => eq(bot.status().counts.failed, 0, JSON.stringify(bot.status().errors)));
await check("the stage's 'fresh' is gone: the bot saw Ollie's post, the void, his ballot and the Day-1 party, and answered (status().touched)", () => {
  eq(bot.status().touched.slice().sort(), ["ballot", "day1", "family", "party", "post", "void"]); // family: the bot's own answers
});

/* ================================================================================================ the reset (as run.mjs does it) */
console.log("\nnpm run demo:reset (the phones stay open until the stage restarts them)");
const oldDevices = devices; devices = [];
let resetMs = 0, prep = null;
await check("reset: bot stopped, both emulators wiped, reseeded (same 'now'), Day-1 cleared, bot started again", async () => {
  const t0 = Date.now();
  const s = bot.status();
  await bot.stop(); // /__reset-begin
  eq(s.counts.failed, 0);
  assert(await wipe(`http://${firestoreHost}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`), "Firestore wiped");
  assert(await wipe(`http://${authHost}/emulator/v1/projects/${PROJECT}/accounts`), "Auth wiped");
  const sum = await seedFamily({ env, now: NOW, createAuth: false });
  eq(sum.currentWeek, W);
  prep = await prepareDay1({ env, authHost, firestoreHost, projectId: PROJECT });
  bot = await startBot(); // /__reset-done
  resetMs = Date.now() - t0;
  note(`reset took ${(resetMs / 1000).toFixed(1)} s here; prepareDay1 found nothing to remove: ${!prep.accountDeleted && !prep.parties.length}`);
});
await check("the reseed is the seed, document for document, although the old phones stayed open through it (no ghost writes)", async () => {
  await sleep(3000); // the old phones' listeners see the wipe and the reseed; the stage restarts them about now
  const after = await dumpAll();
  const d = diff(seeded, after);
  if (d.length) note("differences: " + d.slice(0, 12).join(", ") + (d.length > 12 ? ` (+${d.length - 12})` : ""));
  eq(d, [], "documents that differ from a clean seed");
  eq(await famState(W), { voided: false, phase: "vote", ballots: 12, appeal: false });
  eq(await serverDoc(`parties/${d1a.code}`), null, "the first Day-1 party is gone");
});
await closeDevices(oldDevices);
await check("the restarted bot writes nothing by itself: no reactions to the reseeded posts, no void or vote answers", async () => {
  await sleep((lastStep + live.ambient.afterMs) * SCALE + 3000);
  const s = bot.status();
  eq(s.counts.done, 0, "writes: " + JSON.stringify(s.fired.filter((f) => f.ok && f.as).map((f) => f.what)));
  eq([s.touched, s.events], [[], []], "fresh again after the reset: nothing touched, no events (the stage's Play needs no second reset)");
  eq(diff(seeded, await dumpAll()), [], "the database is still the clean seed");
});

/* ================================================================================================ second run-through */
console.log("\nsecond run-through (new phones, as the stage restarts them)");
ollie = await open("ollie");
const mom2 = await open("mom"), grandma2 = await open("grandma");
let post2 = null;
await check("the phones open on Monday's numbers again: Ollie #3 with 16, Matthew 21, the vote 12 of 13", async () => {
  const b = ollie.ev(`ranked(THIS_WEEK).map((r) => ({ key: ${JSON.stringify(KEY)}[r.id] || r.id, pts: r.pts, rank: r.rank }))`);
  const by = Object.fromEntries(b.map((r) => [r.key, r]));
  eq([by.ollie.pts, by.ollie.rank, by.matthew.pts, by.matthew.rank], [16, 3, 21, 1]);
  eq(Object.keys(ollie.S.punishments[W].ballots || {}).length, 12);
});
await check("re-armed: Ollie's second post gets every reaction and comment exactly once (nothing doubled from the first run)", async () => {
  post2 = await ollieposts(ollie, "Monday lift, take two");
  assert(post2 !== post1, "a new post id");
  await expectFamilyOn(post2, "the second post");
  await until(() => mom2.S.log.some((e) => e.id === post2) && grandma2.S.log.some((e) => e.id === post2), "Mom's and Grandma's new phones", 8000);
});
await check("re-armed: void -> Matthew and Nick comment again, once; another verdict this time, and Joe answers that one", async () => {
  await doVoid(ollie);
  const v = await doBallot(ollie, W, 2);
  eq(v.winner.text, family.currentVote.options[2].text); assert(v.appeal.text, "Joe's comment");
});
let d1b = null;
await check("Day 1 again with the same email: a new party, Mom joins, the family follows once, Grandma posts once", async () => {
  d1b = await day1Run("(second run)");
  assert(d1b.code !== d1a.code, "a new party code");
});
await check("ambient post: the second run-through gets its family photo too", async () => {
  await until(async () => (await serverDocs(`${PP}/log`)).some((p) => p.ts > clock() - 5 * 60000 && ![UID.ollie].includes(p.memberId) && p.id === stableId(`ambient|${CODE}|${post2}`)), "the ambient post", (live.ambient.afterMs + 4000) * SCALE + 10000);
});
await check("second run bookkeeping: nothing failed; every write the bot made is one the script asks for", () => {
  const s = bot.status();
  eq(s.counts.failed, 0, JSON.stringify(s.errors));
  const dupes = s.fired.filter((f) => f.ok && f.as).map((f) => f.what).filter((w, i, a) => a.indexOf(w) !== i);
  eq(dupes, [], "the same write twice");
});

/* ================================================================================================ a reset under a running bot */
console.log("\na reset while the bot keeps running (npm run demo:live on its own next to npm run demo -- --no-live)");
await until(() => bot.status().scheduled === 0, "the bot to finish what it was doing", 20000).catch(() => note("(the bot still had steps scheduled)"));
const before3 = bot.status().counts.done;
const oldDevices2 = devices; devices = [];
await check("wipe + reseed under the running bot: it writes nothing, and the database is the clean seed again", async () => {
  assert(await wipe(`http://${firestoreHost}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`), "Firestore wiped");
  assert(await wipe(`http://${authHost}/emulator/v1/projects/${PROJECT}/accounts`), "Auth wiped");
  await seedFamily({ env, now: NOW, createAuth: false });
  await prepareDay1({ env, authHost, firestoreHost, projectId: PROJECT });
  await closeDevices(oldDevices2);
  await sleep((lastStep + live.ambient.afterMs) * SCALE + 4000);
  const s = bot.status();
  eq(s.counts.done - before3, 0, "writes after the wipe: " + JSON.stringify(s.fired.filter((f) => f.ok && f.as).slice(-5).map((f) => f.what)));
  eq(diff(seeded, await dumpAll()), [], "the database is still the clean seed");
  eq(s.day1Code, null, "the stage no longer gets the old Day-1 code");
});
await check("the running bot still answers the next post (its listeners came back after the wipe), each reaction once", async () => {
  ollie = await open("ollie");
  const post3 = await ollieposts(ollie, "Monday lift, take three");
  await expectFamilyOn(post3, "the third post");
});
await check("…and the void and the ballot after that reset", async () => {
  await doVoid(ollie);
  await doBallot(ollie, W, 3); // the third verdict of the dead heat
});
await check("…and the family photo after that reset (not skipped as 'someone already posted')", async () => {
  const last = (await serverDocs(`${PP}/log`)).filter((p) => p.memberId === UID.ollie).sort((a, b) => b.ts - a.ts)[0];
  await until(async () => (await serverDocs(`${PP}/log`)).some((p) => p.id === stableId(`ambient|${CODE}|${last.id}`)), "the ambient post", (live.ambient.afterMs + 4000) * SCALE + 10000).catch((e) => {
    const sk = bot.status().fired.filter((f) => f.trigger === "ambient" && f.skipped).map((f) => f.skipped);
    throw new Error(e.message + (sk.length ? "; skipped: " + sk.slice(-2).join(" / ") : ""));
  });
});
await check("final bookkeeping: nothing failed", () => eq(bot.status().counts.failed, 0, JSON.stringify(bot.status().errors)));

/* ================================================================================================ two bots at once */
console.log("\ntwo bots at once (the demo's own and a second npm run demo:live)");
let twoBots = null;
await check("a second bot next to the first (e.g. npm run demo:live while the demo's own runs) never doubles a reaction or a comment", async () => {
  await bot.stop(); await closeDevices(devices.splice(0));
  await wipe(`http://${firestoreHost}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`);
  await seedFamily({ env, now: NOW, createAuth: false });
  bot = await startBot();
  const bot2 = await startBot({ log: () => {} });
  try {
    const o = await open("ollie");
    const id = await ollieposts(o, "Monday lift, two bots");
    await expectFamilyOn(id, "a post two bots saw");
    twoBots = { a: bot.status().counts, b: bot2.status().counts };
  } finally { await bot2.stop(); }
  note(`bot 1: ${twoBots.a.done} writes, ${twoBots.a.skipped} skipped; bot 2: ${twoBots.b.done} writes, ${twoBots.b.skipped} skipped`);
});

await bot.stop();
await closeDevices(devices.splice(0));

/* ================================================================================================ run.mjs --reset and the clock */
console.log("\nthe real run.mjs --reset, three hours into the Monday clock");
{
  usePortSet(K);
  mkdirSync(RUN.logs, { recursive: true });
  const tmp = mkdtempSync(path.join(RUN.logs, "clock-test-")), site0 = RUN.site, HOURS3 = 3 * 3600000;
  RUN.site = tmp;
  writeFileSync(path.join(tmp, "app.js"), '"use strict";\nwindow.seen = Date.now();\n');
  const o = { port: P.app, ports: K, monday: true, now: new Date(NOW).toISOString() };
  const appNow = () => { const w = { Date }; w.window = w; vm.runInNewContext(readFileSync(path.join(tmp, "app.js"), "utf8"), w); return w.seen; };
  const health = async () => (await fetch(`http://127.0.0.1:${P.app}/__health`)).json();
  const MIN = 60000, late = (t) => t - NOW;
  startMonday(o, Date.now() - HOURS3);
  writeControlFile(o);
  const server = createDemoServer({ siteDir: tmp, control: controlRoutes(o) });
  await new Promise((r, j) => { server.once("error", j); server.listen(P.app, "127.0.0.1", r); });
  let out = "";
  try {
    await check("before: the phones say half past twelve on the show's Monday, and /__health says which Monday that is", async () => {
      const h = await health();
      eq(h.mondayFor, o.now); eq(h.seededFor, o.now);
      assert(Math.abs(late(appNow()) - HOURS3) < MIN, "the app's clock: " + new Date(appNow()));
      assert(Math.abs(late(Date.now() + h.clockOffset) - HOURS3) < MIN, "clockOffset");
    });
    await check("run.mjs --reset: the same Monday at 09:30 again, in the data, in the app's clock and on its READY screen; no talk of a rehearsal", async () => {
      const code = await new Promise((resolve) => {
        const c = spawn(process.execPath, [path.join(RUN.seed, "..", "run.mjs"), "--reset", "--no-open", "--ports", String(K)], { env: { ...process.env, DEMO_DESKTOP: tmp, NO_UPDATE_NOTIFIER: "1" }, stdio: ["ignore", "pipe", "pipe"] });
        c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
        c.on("error", () => resolve(-1)); c.on("close", resolve);
      });
      eq(code, 0, "exit; " + out.slice(-600));
      const h = await health();
      assert(late(appNow()) >= 0 && late(appNow()) < 2 * MIN, "the app's clock after it: " + new Date(appNow()));
      assert(late(Date.now() + h.clockOffset) >= 0 && late(Date.now() + h.clockOffset) < 2 * MIN, "clockOffset: the stage, the bot and the sign-in page use this one");
      eq([h.mondayFor, h.seededFor], [o.now, o.now]);
      assert(/The app's clock goes back to Monday, .*9:30/.test(out) && /Clock +the phones start on Monday, .*9:30/.test(out), "what it says: " + out);
      assert(!/rehears/i.test(out), "a rehearsal? " + (out.match(/.*rehears.*/i) || [""])[0]);
    });
    await check("…and the party is Monday's: this week, nothing after 09:30, the vote 12 of 13", async () => {
      const posts = await serverDocs(`${PP}/log`);
      assert(posts.some((p) => p.weekKey === W) && Math.max(...posts.map((p) => p.ts)) <= NOW, "newest post " + new Date(Math.max(...posts.map((p) => p.ts))));
      eq(await famState(W), { voided: false, phase: "vote", ballots: 12, appeal: false });
    });
  } finally {
    removeControlFile();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    RUN.site = site0; rmSync(tmp, { recursive: true, force: true });
  }
}
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
