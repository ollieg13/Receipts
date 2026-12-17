// Rehearsal of the live "Gullick Family" demo: the party is seeded exactly as `npm run demo` seeds it (scripts/demo/seed.mjs),
// then the family drives the app's real script through the harness, one device per person, with the real security rules
// enforced for everything after the seed. Each beat of the presenter's script is its own check, in the order it is shown.
// The whole rehearsal runs twice: on the Monday clock every demo starts on (run.mjs mondayMorning, with the demo's own copy of
// the rules: up to 15 days back) and as of right now under firestore.rules as they are (npm run demo -- --real-clock).
// Run with: npm run test:demo   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync, existsSync } from "node:fs";
import { createClient, until, sleep, renderEverything, markupProblems } from "./harness.mjs";
import { seedFamily, planFamily, DEFAULT_FAMILY_PATH, DEFAULT_PHOTOS_PATH, FALLBACK_JPEG } from "../scripts/demo/seed.mjs";
import { portSet } from "../scripts/demo/ports.mjs";
import { mondayMorning, demoRules } from "../scripts/demo/run.mjs";
const PORTS = portSet(); // DEMO_PORT_SET=<k> runs this next to a live demo (scripts/demo/ports.mjs)

// This test reseeds (and so wipes) the emulators it talks to. If a demo is being served on this port set right now, it is
// sharing those emulators: refuse instead of wiping it mid-rehearsal. (Under `npm test` the emulators are the test's own.)
try {
  const r = await fetch(`http://127.0.0.1:${PORTS.app}/__health`, { signal: AbortSignal.timeout(800) });
  const h = r.ok ? await r.json().catch(() => null) : null;
  if (h && h.app === "receipts-demo") {
    console.error(`tests/demo.test.mjs would wipe the demo running on port set ${PORTS.set} (http://127.0.0.1:${PORTS.app}/). Stop it first, or run DEMO_PORT_SET=8 npm run test:demo-show.`);
    process.exit(2);
  }
} catch { /* nothing is serving the demo on this set: go ahead */ }

const withRules = (rules) => initializeTestEnvironment({ projectId: "demo-receipts", firestore: { rules, host: "127.0.0.1", port: PORTS.firestore } });
let env = await withRules(demoRules());

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
async function refused(promise) { try { await promise; } catch { return true; } return false; }
const note = (s) => console.log("       " + s);

const HOUR = 3600000;
const family = JSON.parse(readFileSync(DEFAULT_FAMILY_PATH, "utf8"));
const photos = existsSync(DEFAULT_PHOTOS_PATH) ? JSON.parse(readFileSync(DEFAULT_PHOTOS_PATH, "utf8")) : null;
const CODE = family.party.code;
const PP = "parties/" + CODE;
const UID = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
const ACTSEEN_HOURS = 4; // scripts/demo/start.html sets the bell's "seen up to" this far back (demo.actseenHours || 4)
const PARTY_KEYS = ["name", "code", "createdAt", "ownerId", "mode", "theme", "themeGenCount", "punishmentPool", "customTasks", "demo", "demoSeeded", "deleted", "deletedAt"];
const HEART = "❤️";

const serverDoc = async (path) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(path).get(); }); return d.exists ? d.data() : null; };
const writeAsAdmin = (path, data) => env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc(path).set(data); });

/** wipe the emulator; its clear endpoint now and then answers 500 while it is busy, so try a few times. If it never works the
 *  seeder still removes everything left in the party from the last rehearsal (seedFamily prunes stale documents). */
async function clearAll() {
  for (let i = 0; i < 5; i++) {
    try { await env.clearFirestore(); return; } catch (e) { if (i === 4) note("(couldn't clear the emulator: " + String(e.message || e).slice(0, 80) + "; relying on the seeder's clean-up)"); }
    await sleep(500 * (i + 1));
  }
}

async function rehearsal(label, NOW) {
  console.log(`\nrehearsal as of ${label}: ${new Date(NOW).toString()}`);
  const realStart = Date.now();
  const clock = () => NOW + (Date.now() - realStart); // the app's clock starts at NOW and runs at normal speed
  const devices = [];

  await clearAll();
  const summary = await seedFamily({ env, now: NOW, createAuth: false });
  const plan = planFamily({ family, now: NOW, photos }); // the same plan, for the documents the seed wrote
  const planned = (path) => plan.docs.find((d) => d.path === path).data;
  const WK = summary.currentWeek;
  const LAST = summary.weekKeys[summary.weekKeys.length - 2];
  const VOTE_PATH = `${PP}/punishments/${WK}`;

  /** one family member opening the app on their own device, signed in, after the start page set up the browser */
  async function open(key) {
    const uid = UID[key];
    const fs = env.authenticatedContext(uid).firestore();
    const saved = [["rcpt:welcomed:" + CODE, "1"], ["rcpt:lastParty:" + uid, CODE], ["rcpt:lastParty", CODE], ["rcpt:actseen:" + CODE, String(clock() - ACTSEEN_HOURS * HOUR)]];
    const c = createClient({ uid, fs, now: clock, saved });
    c.fs = fs;
    c.signIn({ email: `${key}@${family.login.emailDomain}` });
    devices.push(c);
    const name = family.members.find((m) => m.key === key).name;
    await c.ev(`onAuth(${JSON.stringify({ uid, email: `${key}@${family.login.emailDomain}`, displayName: name })})`);
    await until(() => c.S.party && c.S.party.code === CODE && c.S.members[uid] && c.S.log.length >= summary.counts.posts && c.S.punishments[WK], key + " to open the party", 20000);
    return c;
  }
  const show = (c, code) => { c.ev(code + "; render();"); return c.html; };
  const home = (c) => show(c, "S.modal = null; S.lightbox = null; S.profileId = null; S.youPage = null; S.tab = 'home'; S.feedSort = 'latest'");
  const board = (c, wk = WK) => c.ev(`ranked(${JSON.stringify(wk)}).map((r) => ({ id: r.id, name: r.m.name, pts: r.pts, rank: r.rank }))`);
  const rankRow = (c, key, wk) => board(c, wk).find((r) => r.id === UID[key]);
  const soleRank = (c, key, wk, rank) => { const b = board(c, wk); const r = b.find((x) => x.id === UID[key]); return r.rank === rank && b.filter((x) => x.rank === r.rank).length === 1; };
  /** what the bell should count: reactions (one per person per post) and comments on the viewer's own posts newer than `since` */
  const expectedBell = (c, since) => c.ev(`activityItems().filter((i) => i.ts > ${since}).length`);

  await check("0. the seed wrote the family with every seeder check passing", async () => {
    const bad = summary.checks.filter((x) => !x.ok);
    assert(!bad.length, bad.map((x) => x.name + ": " + x.detail).join("; "));
    eq(summary.counts.members, 13);
    const p = await serverDoc(PP);
    assert(p && p.ownerId === UID.ollie && p.demoSeeded === true && !("demo" in p), "party doc " + JSON.stringify(p && Object.keys(p)));
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 1
  let ollie;
  await check("1. Ollie opens the app: Gullick Family, 13 members, Home, every post, Nick's proof on top, new activity, ballot needed for Joe", async () => {
    ollie = await open("ollie");
    const S = ollie.S;
    eq(S.party.name, "Gullick Family");
    eq(Object.keys(S.members).length, 13, "members");
    eq(S.tab, "home");
    assert(!S.tut && !S.modal && !ollie.ev("S.loggedOut"), "onboarding, tutorial or a sheet is showing: " + JSON.stringify([!!S.tut, S.modal]));
    eq(S.log.length, summary.counts.posts, "posts kept by the client");
    const html = home(ollie);
    assert(!ollie.renderError, "render error: " + ollie.renderError);
    assert(html.includes('class="board-card"') && !/data-act="(do-join|do-create|tut-next)"/.test(html), "Home is not the party's Home");
    const first = ollie.ev("combinedFeed(1)[0]");
    if (summary.targets[LAST].proofPinned) {
      assert(first.t === "spotlight" && first.data.key === LAST && first.pinned && first.data.v.footage.by === UID.nick, "first in the feed: " + JSON.stringify({ t: first.t, key: first.data.key, by: first.data.memberId }));
      const iPun = html.indexOf(`pun-${LAST}`), iPost = html.indexOf(`data-id="${S.log[0].id}"`);
      assert(iPun > 0 && (iPost < 0 || iPun < iPost), "Nick's proof is not drawn above the newest post");
    } else {
      note(`(Nick's proof for ${LAST} is older than 72 hours at this time, so nothing is pinned; the newest post leads)`);
      assert(first.t === "task" && first.data.id === S.log[0].id, "first in the feed should be the newest post");
    }
    const since = NOW - ACTSEEN_HOURS * HOUR;
    await until(() => ollie.ev("activityUnseenCount()") > 0, "the bell to count new activity", 8000);
    if (summary.bell) await until(() => ollie.ev("activityUnseenCount()") === summary.bell.count, `the bell to reach the seed note's ${summary.bell.count}`, 8000).catch(() => {});
    const n = ollie.ev("activityUnseenCount()");
    if (summary.bell) eq(n, summary.bell.count, "bell count vs the seed's live note");
    eq(n, expectedBell(ollie, since), "bell count");
    assert(home(ollie).includes('class="badge-n"'), "no badge on the bell");
    note(`bell: ${n} new since ${new Date(since).toTimeString().slice(0, 5)}`);
    assert(html.includes("<b>Cast your ballot</b> for Joe"), "attention row should ask for Ollie's ballot for Joe");
  });
  if (!ollie) { console.log("  (Ollie couldn't open the party; skipping the rest of this rehearsal)"); return; }
  const mom = await open("mom");
  const joe = await open("joe");

  // ---------------------------------------------------------------------------------------------------------------- beat 2
  await check("2. standings: everyone as the seed summary says, Joe alone below the penalty line, last week shows Nick's penalty", async () => {
    const b = board(ollie);
    eq(b.map((r) => [r.name, r.pts]), summary.currentBoard.map((r) => [r.name, r.pts]), "this week's board");
    const pos = (k) => b.findIndex((r) => r.id === UID[k]);
    eq(pos("matthew"), summary.currentBoard.findIndex((r) => r.name === "Matthew"), "Matthew's place");
    eq(pos("grandma"), summary.currentBoard.findIndex((r) => r.name === "Grandma"), "Grandma's place");
    const low = ollie.ev("lowScorer(THIS_WEEK)");
    assert(low.id === UID.joe && !low.drawn && low.pts === 0, "last place: " + JSON.stringify({ id: low.id, drawn: low.drawn }));
    assert(b.filter((r) => r.pts === 0).length === 1 && b[b.length - 1].id === UID.joe, "Joe should be the only one at 0");
    let html = show(ollie, "S.tab = 'standings'; S.boardView = 'board'; S.periodSel = THIS_WEEK");
    assert(!ollie.renderError, ollie.renderError);
    assert(/<div class="pen-line">Penalty line<\/div><button class="lb-row[^"]*" data-act="open-profile" data-id="gk_joe"/.test(html), "the penalty line is not right above Joe");
    eq((html.match(/Penalty line/g) || []).length, 1, "penalty lines");
    assert(html.includes("Voting open for <b>Joe</b> · 12/13 in"), "the vote banner is missing");
    await ollie.change("period", {}, LAST);
    html = show(ollie, "");
    eq(ollie.S.periodSel, LAST);
    const lastLow = ollie.ev(`lowScorer(${JSON.stringify(LAST)})`);
    assert(lastLow.id === UID.nick && !lastLow.drawn, "last week's last place: " + lastLow.id);
    assert(html.includes(`selected>${ollie.ev(`esc(weekLabel(${JSON.stringify(LAST)}))`)}</option>`) && /Week of /.test(ollie.ev(`weekLabel(${JSON.stringify(LAST)})`)), "'Week of' isn't the picked period");
    assert(html.includes(`<b>Nick</b>'s penalty: ${ollie.ev(`esc(${JSON.stringify(summary.targets[LAST].winner)})`)}`), "Nick's penalty banner is missing");
    assert(/<div class="pen-line">Penalty line<\/div><button class="lb-row[^"]*" data-act="open-profile" data-id="gk_nick"/.test(html), "the penalty line is not right above Nick last week");
    show(ollie, "S.periodSel = THIS_WEEK; S.tab = 'home'");
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 3
  const FAKE = family.thisWeek.posts.find((p) => p.fake).id;
  await check("3. void: Ollie voids Matthew's fake run, it saves under the rules, Matthew drops, Grandma is #1, Joe still alone in last", async () => {
    const mBefore = rankRow(ollie, "matthew").pts;
    assert(await refused(mom.fs.doc(`${PP}/flags/${FAKE}`).set({ voters: { [UID.mom]: Date.now() } })), "Mom (not the creator) could void a post");
    await ollie.click("toggle-void", { id: FAKE });
    await until(async () => { const f = await serverDoc(`${PP}/flags/${FAKE}`); return f && f.voters && f.voters[UID.ollie]; }, "the void to be saved", 8000);
    await until(() => ollie.lastToast() === "Post voided", "the 'Post voided' toast");
    const after = summary.currentBoard.find((r) => r.name === "Matthew").ptsIfFakeVoided;
    eq(rankRow(ollie, "matthew").pts, after, "Matthew after the void");
    assert(after < mBefore, "Matthew didn't drop");
    assert(soleRank(ollie, "grandma", WK, 1), "Grandma isn't the only #1: " + JSON.stringify(board(ollie).slice(0, 3)));
    eq(ollie.ev("lowScorer(THIS_WEEK).id"), UID.joe);
    assert(!ollie.ev("lowScorer(THIS_WEEK).drawn"), "last place is a draw");
    await until(() => mom.ev(`isVoid(${JSON.stringify(FAKE)})`), "Mom to see the void");
    note(`Matthew ${mBefore} -> ${after}; Grandma ${rankRow(ollie, "grandma").pts}; Ollie ${rankRow(ollie, "ollie").pts}`);
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 4
  let LIVE = null;
  await check("4. live post: Ollie posts Workout with a photo through the composer, it saves under the rules, and he is #1", async () => {
    const before = rankRow(ollie, "ollie");
    assert(before.rank > 1, "Ollie is already #1 before the live post");
    const ids = new Set(ollie.S.log.map((e) => e.id));
    await ollie.click("open-create");
    eq(ollie.S.modal && ollie.S.modal.type, "create");
    await ollie.click("pick-task", { id: family.thisWeek.liveTask });
    assert(ollie.S.modal && ollie.S.modal.type === "log" && ollie.S.modal.task.id === "t_workout", "Workout isn't open in the composer: " + ollie.lastToast());
    ollie.ev(`S.draftPhoto = ${JSON.stringify(FALLBACK_JPEG)}`);
    ollie.set("#log-note", "Monday lift before work");
    await ollie.click("confirm-log");
    const toast = ollie.lastToast();
    LIVE = ollie.S.log.find((e) => !ids.has(e.id)).id;
    const d = await serverDoc(`${PP}/log/${LIVE}`);
    assert(d && d.memberId === UID.ollie && d.taskId === "t_workout" && d.points === 15 && d.weekKey === WK, "saved post: " + JSON.stringify(d && { memberId: d.memberId, taskId: d.taskId, weekKey: d.weekKey }));
    assert(soleRank(ollie, "ollie", WK, 1), "Ollie isn't the only #1: " + JSON.stringify(board(ollie).slice(0, 3)));
    eq(rankRow(ollie, "ollie").pts, before.pts + 15, "Ollie's points");
    eq(toast, "Posted. Up to #1", "toast");
    note(`Ollie ${before.pts} (#${before.rank}) -> ${before.pts + 15} (#1); toast "${toast}"`);
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 5
  await check("5. realtime: Mom sees the new post, reacts and comments under the rules, and Ollie's bell shows both", async () => {
    assert(LIVE, "no live post");
    const bellBefore = ollie.ev("activityUnseenCount()");
    await until(() => mom.S.log.some((e) => e.id === LIVE), "the post on Mom's phone");
    await mom.click("react", { id: LIVE, emoji: HEART });
    mom.set(`.comment-input[data-id="${LIVE}"]`, "Proud of you!");
    await mom.click("comment-send", { id: LIVE });
    await until(async () => { const r = await serverDoc(`${PP}/reactions/${LIVE}`); return r && r[UID.mom] && r[UID.mom][HEART]; }, "Mom's reaction on the server");
    const cm = await serverDoc(`${PP}/comments/${LIVE}`);
    assert(cm && cm.items.length === 1 && cm.items[0].authorId === UID.mom && cm.items[0].text === "Proud of you!", "Mom's comment on the server: " + JSON.stringify(cm));
    await until(() => ollie.ev(`activityItems().filter((i) => i.e.id === ${JSON.stringify(LIVE)} && i.who === "gk_mom").map((i) => i.k).sort().join()`) === "comment,react", "Ollie to see Mom's reaction and comment", 8000);
    eq(ollie.ev("activityUnseenCount()"), bellBefore + 2, "bell count after Mom");
    assert(home(ollie).includes(`aria-label="Activity (${bellBefore + 2} new)"`), "the bell isn't showing the new count");
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 6
  const opts = ollie.S.punishments[WK].options.map((o) => o.key), textOf = (k) => ollie.S.punishments[WK].options.find((o) => o.key === k).text;
  const RAKE = "Rake the leaves";
  const restoreVote = async () => {
    await writeAsAdmin(VOTE_PATH, planned(VOTE_PATH));
    await until(() => [ollie, mom, joe].every((c) => c.S.punishments[WK] && c.S.punishments[WK].phase === "vote" && !c.S.punishments[WK].runoff && !c.S.punishments[WK].ballots[UID.ollie]), "the vote to be open again everywhere");
  };
  const cast = async (keys) => {
    for (const k of keys) await ollie.click("approve-toggle", { period: WK, key: k });
    eq(ollie.S.pendingBallot[WK], keys, "ticked options");
    await ollie.click("submit-ballot", { period: WK });
  };
  const ballot = async (key) => {
    await cast([key]);
    await until(async () => { const v = await serverDoc(VOTE_PATH); return v && v.phase !== "vote"; }, "the vote to finish", 8000);
    const v = await serverDoc(VOTE_PATH);
    eq(v.phase, "final", "phase");
    assert(!v.runoff, "went to a runoff");
    eq(v.winner && [v.winner.key, v.winner.text, v.winner.count], [key, textOf(key), 7], "winner");
    eq(Object.values(v.results).sort(), [6, 6, 6, 7], "results");
    eq(Object.keys(v.ballots).length, 13, "ballots on the server");
    eq(v.ballots[UID.ollie], [key], "Ollie's ballot");
    eq(v.decidedBy, "Ollie");
    await until(() => [ollie, mom, joe].every((c) => c.S.punishments[WK].phase === "final"), "everyone to see the result");
    assert(ollie.lastToast() === "The result is in", "toast: " + ollie.lastToast());
  };
  await check("6a. penalty: before Ollie's ballot it is a dead heat, 6-6-6-6 of 12", () => {
    const v = ollie.S.punishments[WK];
    eq(opts.length, 4); eq(textOf(opts[0]), RAKE);
    eq(opts.map((k) => Object.values(v.ballots).filter((b) => b.includes(k)).length), [6, 6, 6, 6]);
    eq(Object.keys(v.ballots).length, 12);
  });
  for (const k of [opts[3], opts[2], opts[1]]) {
    await check(`6b. penalty: one tick for "${textOf(k)}" decides it, 7-6-6-6`, () => ballot(k));
    await restoreVote();
  }
  await check("6b. penalty: two ticks leave a tie: the app starts a runoff (so: exactly one tick on stage)", async () => {
    await cast([opts[0], opts[1]]);
    await until(async () => { const v = await serverDoc(VOTE_PATH); return v && v.runoff; }, "the runoff", 8000);
  });
  await restoreVote();
  await check(`6c. penalty: one tick for "${RAKE}" (the show's own pick) decides it, 7-6-6-6`, () => ballot(opts[0]));
  await check("6d. penalty: Joe (the target) is asked for proof, posts it and a comment under the rules, and the family sees it", async () => {
    await until(() => home(joe).includes(`<b>Your penalty:</b> ${joe.ev(`esc(${JSON.stringify(RAKE)})`)}`), "Joe's 'Your penalty' notice");
    assert(await refused(mom.fs.doc(VOTE_PATH).update({ footage: { by: UID.mom, name: "Mom", note: "x", photo: FALLBACK_JPEG, ts: Date.now() } })), "Mom could post Joe's proof");
    await joe.click("open-footage", { period: WK });
    eq(joe.S.modal && joe.S.modal.type, "footage");
    joe.ev(`S.draftPhoto = ${JSON.stringify(FALLBACK_JPEG)}`);
    joe.set("#log-note", "Leaves are done. Grandma made lemonade.");
    await joe.click("confirm-footage", { period: WK });
    await until(async () => { const v = await serverDoc(VOTE_PATH); return v.footage && v.footage.by === UID.joe; }, "Joe's proof on the server");
    joe.set("#appeal-" + WK, "For the record, I was at a golf tournament all week.");
    await joe.click("post-appeal", { period: WK });
    await until(async () => { const v = await serverDoc(VOTE_PATH); return v.appeal && v.appeal.by === "Joe"; }, "Joe's comment on the server");
    await until(() => ollie.ev(`combinedFeed().some((x) => x.t === "spotlight" && x.data.key === ${JSON.stringify(WK)})`) && ollie.S.punishments[WK].appeal, "Ollie to see Joe's proof and comment");
    eq(ollie.ev("combinedFeed(1)[0].data.key"), WK, "Joe's fresh proof is pinned at the top");
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 7
  await check("7. profiles: Grandma's 30+ day streak and badge, Fall Season champion, Ollie's badges, Keilah's 7-day streak", async () => {
    const gStreak = ollie.ev("streakFor('gk_grandma')");
    assert(gStreak >= 30, "Grandma's streak is " + gStreak);
    const earned = (k) => ollie.ev(`earnedAchievements(${JSON.stringify(UID[k])}).map((a) => a.id)`);
    assert(earned("grandma").includes("unstoppable"), "Grandma's badges: " + earned("grandma"));
    let html = show(ollie, "S.tab = 'home'; S.youPage = null; S.profileId = 'gk_grandma'; S.profTab = 'posts'");
    assert(!ollie.renderError, ollie.renderError);
    assert(html.includes('<span class="ptitle tier-gold">30-day streak</span>') && html.includes(`<b class="num num-m">${gStreak}</b><span>Day streak</span>`), "Grandma's profile doesn't show the streak and title");
    const champ = summary.season.champion;
    html = show(ollie, "S.profileId = null; S.tab = 'you'; S.youPage = 'hallOfFame'");
    assert(!ollie.renderError, ollie.renderError);
    assert(html.includes('<span class="tag gold">S1</span>') && html.includes("<b>Fall Season</b>") && html.includes(ollie.ev(`esc(${JSON.stringify(champ.name)})`) + " · ended") && html.includes(`<span class="pts-gold">${champ.pts}</span>`), `past season S1 Fall Season with ${champ.name} ${champ.pts} isn't shown`);
    const mine = earned("ollie");
    assert(mine.includes("iron_will") && mine.includes("curator") && (mine.includes("podium_finish") || mine.includes("week_winner")), "Ollie's badges: " + mine);
    eq(ollie.ev("streakFor('gk_keilah')"), 7, "Keilah's streak");
    note(`Grandma ${gStreak}-day streak; season champion ${champ.name} ${champ.pts}; Ollie's badges ${mine.join(", ")}`);
    show(ollie, "S.youPage = null; S.tab = 'home'");
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 8
  await check("8. party: Ollie adds a task, Mom adds a penalty, both save under the rules, the party doc stays valid, the invite has GLKFM", async () => {
    const before = await serverDoc(PP);
    ollie.set("#ct-name", "Shovel the driveway").set("#ct-cat", "Home").set("#ct-pts", "15").set("#ct-freq", "");
    await ollie.click("add-custom");
    eq(ollie.lastToast(), "Task added");
    mom.set("#pu-new", "Shovel Grandma's driveway");
    await mom.click("add-punish");
    eq(mom.lastToast(), "Added");
    const p = await serverDoc(PP);
    const t = p.customTasks.find((x) => x.name === "Shovel the driveway");
    assert(t && t.addedBy === UID.ollie && t.points === 15 && t.cat === "Home", "the new task: " + JSON.stringify(t));
    eq(p.customTasks.length, before.customTasks.length + 1, "tasks");
    eq(p.punishmentPool.length, before.punishmentPool.length + 1, "penalties");
    assert(p.punishmentPool.includes("Shovel Grandma's driveway"), "Mom's penalty is missing");
    assert(Object.keys(p).every((k) => PARTY_KEYS.includes(k)) && p.demoSeeded === true && !("demo" in p) && p.ownerId === UID.ollie && p.name === "Gullick Family", "party doc: " + JSON.stringify(Object.keys(p)));
    await until(() => (mom.S.party.customTasks || []).some((x) => x.name === "Shovel the driveway") && (ollie.S.party.punishmentPool || []).includes("Shovel Grandma's driveway"), "both changes on both phones");
    await ollie.ev("shareInvite()");
    eq(ollie.S.modal && ollie.S.modal.type, "invite");
    let html = ollie.html;
    assert(!ollie.renderError, ollie.renderError);
    assert(html.includes("Invite friends") && html.includes("GLKFM") && html.includes("Gullick Family"), "the invite sheet doesn't carry the party code");
    html = show(ollie, "S.modal = null; S.tab = 'you'; S.youPage = 'party'");
    assert(html.includes('<b class="code">GLKFM</b>'), "the party page doesn't show the code");
    show(ollie, "S.youPage = null; S.tab = 'home'");
  });

  // ---------------------------------------------------------------------------------------------------------------- beat 9
  await check("9. every screen draws for Ollie with no errors and no markup problems", () => {
    const shots = renderEverything(ollie);
    const bad = shots.filter((s) => s.error);
    assert(!bad.length, bad.slice(0, 3).map((s) => s.label + ": " + s.error).join("; "));
    const problems = shots.flatMap((s) => markupProblems(s.html).map((p) => s.label + ": " + p));
    assert(!problems.length, problems.slice(0, 3).join("; "));
    assert(shots.length > 60, "only " + shots.length + " screens");
  });

  // everyone signs out (which stops their live listeners) before the next rehearsal wipes the database
  for (const c of devices) { c.stop(); await c.ev("onAuth(null)"); await c.fs.terminate().catch(() => {}); }
}

const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
if (tz !== "America/Los_Angeles") console.log(`note: this machine's time zone is ${tz}; the demo is Monday 09:30 in America/Los_Angeles`);
// The Monday clock at its furthest: the demo of a week before the Monday it would start on now, still running (7 to 14 days
// behind this Mac; demoRules takes 15), so every write of the show is far outside the three days of the real rules.
const monday = mondayMorning();
monday.setDate(monday.getDate() - 7);
await rehearsal("the Monday clock, a week on", monday.getTime());
await env.cleanup();
env = await withRules(readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"));
await rehearsal("right now (--real-clock)", Date.now());

console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
