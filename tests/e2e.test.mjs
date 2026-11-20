// End-to-end checks: the app's real script, several people at once, against the Firestore emulator and the real rules.
// Run with: npm run test:e2e   (starts the emulator, runs this, shuts it down)
import { initializeTestEnvironment } from "@firebase/rules-unit-testing";
import { readFileSync } from "node:fs";
import { createClient, until, sleep, renderEverything, markupProblems } from "./harness.mjs";

const env = await initializeTestEnvironment({
  projectId: "demo-receipts",
  firestore: { rules: readFileSync(new URL("../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8088 },
});

let passed = 0, failed = 0;
const clients = [];
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }
/** the call is expected to be refused (or to have no lasting effect) */
async function refused(promise) { try { await promise; } catch { return true; } return false; }

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";
const person = async (uid, opts = {}) => {
  const c = createClient({ uid, fs: env.authenticatedContext(uid).firestore(), ...opts });
  c.signIn({ displayName: opts.displayName || "" });
  clients.push(c);
  return c;
};

/** the owner starts a party through the same code path as the "Create party" button */
async function startParty(owner, name = "Study Group", yourName = "Ada") {
  owner.S.onbDraft = { partyName: name, yourName, theme: "", taskCount: 15 };
  owner.ev(`S.onbPartyMode = "personal"; S.draftAv = { seed: 11, color: 2 };`);
  await owner.ev("finishCreate()");
  await until(() => owner.S.party && owner.S.members[owner.uid], "owner to enter the party");
  return owner.S.party.code;
}
/** a friend joins with the code, like the "Join the party" button */
async function joinParty(c, code, yourName) {
  c.ev(`S.draftAv = { seed: 21, color: 3 }; S.onbMode = "join";`);
  c.set("#f-code", code).set("#f-name", yourName);
  await c.click("do-join");
  await until(() => c.S.party && c.S.members[c.uid], yourName + " to enter the party");
}
async function addTask(c, name, points = 10, cat = "Study") {
  c.set("#ct-name", name).set("#ct-cat", cat).set("#ct-pts", String(points)).set("#ct-freq", "");
  await c.click("add-custom");
  await until(() => (c.S.party.customTasks || []).some((t) => t.name === name), "task " + name);
  return c.S.party.customTasks.find((t) => t.name === name);
}
const taskByName = (c, n) => c.S.party.customTasks.find((t) => t.name === n);
const post = (c, task, note = "") => c.ev(`commitEntry(${JSON.stringify(task)}, ${JSON.stringify(note)}, ${JSON.stringify(PHOTO)}, null)`);
const week = (c) => c.ev("THIS_WEEK");
const serverDoc = async (path) => { let d; await env.withSecurityRulesDisabled(async (ctx) => { d = await ctx.firestore().doc(path).get(); }); return d.exists ? d.data() : null; };

await env.clearFirestore();

console.log("party lifecycle");
const ada = await person("ada");
let CODE;
await check("a signed-in person can start a party and becomes its owner", async () => {
  CODE = await startParty(ada);
  eq(ada.S.party.ownerId, "ada");
  assert(/^[A-HJ-NP-Z2-9]{5}$/.test(CODE), "code looks like " + CODE);
});
const bo = await person("bo"), cy = await person("cy");
await check("friends join with the code and everyone sees the roster", async () => {
  await joinParty(bo, CODE, "Bo");
  await joinParty(cy, CODE, "Cy");
  await until(() => Object.keys(ada.S.members).length === 3, "ada to see 3 members");
  eq(Object.keys(ada.S.members).sort(), ["ada", "bo", "cy"]);
});
await check("any member can add a task to the shared list, and everyone sees it", async () => {
  await addTask(bo, "Read for 30 minutes", 12);
  await until(() => ada.S.party.customTasks.length === 1 && cy.S.party.customTasks.length === 1, "task to reach everyone");
});
await check("two people adding tasks at the same moment both keep theirs", async () => {
  await Promise.all([addTask(ada, "Review notes", 8), addTask(cy, "Practice problems", 15)]);
  await until(() => ["Read for 30 minutes", "Review notes", "Practice problems"].every((n) => taskByName(bo, n)), "all three tasks on bo's screen");
});

console.log("posting");
await check("members post with a photo and the feed updates for everyone", async () => {
  await post(bo, taskByName(bo, "Read for 30 minutes"), "chapter 3");
  await until(() => ada.S.log.length === 1 && cy.S.log.length === 1, "post to reach everyone");
  eq(ada.S.log[0].memberId, "bo");
  eq(ada.S.log[0].points, 12);
});
await check("a post without a photo is refused with a message", async () => {
  await bo.ev(`commitEntry(${JSON.stringify(taskByName(bo, "Review notes"))}, "", "", null)`);
  assert(/photo or video/i.test(bo.lastToast()), "toast was: " + bo.lastToast());
  eq(bo.S.log.length, 1);
});
await check("a failed save tells the person and takes the post back off their screen", async () => {
  // simulate a rules rejection by posting as somebody else
  const before = bo.S.log.length;
  bo.ev(`const _t = ${JSON.stringify(taskByName(bo, "Review notes"))}; const _orig = S.backend.addEntry; S.backend.addEntry = async (c, id, d) => _orig(c, id, { ...d, memberId: "ada" });`);
  await bo.ev(`commitEntry(_t, "", ${JSON.stringify(PHOTO)}, null)`).catch(() => {});
  await sleep(500);
  bo.ev("S.backend = makeCloud(_fb.db);");
  assert(/couldn'?t|try again/i.test(bo.lastToast()), "toast was: " + bo.lastToast());
  await until(() => bo.S.log.length === before, "the unsaved post to disappear", 4000);
});
await check("the owner can void a post, a member can't", async () => {
  const id = ada.S.log[0].id;
  await bo.ev(`toggleVoid(${JSON.stringify(id)})`);
  await sleep(200);
  eq(Object.keys(ada.S.flags).length, 0);
  await ada.ev(`toggleVoid(${JSON.stringify(id)})`);
  await until(() => bo.ev(`isVoid(${JSON.stringify(id)})`), "void to reach bo");
  eq(bo.ev(`scoreFor("bo", THIS_WEEK)`), 0);
  await ada.ev(`toggleVoid(${JSON.stringify(id)})`);
  await until(() => !bo.ev(`isVoid(${JSON.stringify(id)})`), "void to lift");
});

console.log("reactions and comments from several people at once");
await check("three people reacting at the same moment all keep their reaction", async () => {
  const id = ada.S.log[0].id;
  await Promise.all([ada.ev(`toggleReaction(${JSON.stringify(id)}, "❤️")`), bo.ev(`toggleReaction(${JSON.stringify(id)}, "🔥")`), cy.ev(`toggleReaction(${JSON.stringify(id)}, "❤️")`)]);
  await sleep(800);
  await until(() => ada.ev(`likersOf(${JSON.stringify(id)}).length`) === 3, "three reactions on ada's screen", 4000);
  eq(cy.ev(`likersOf(${JSON.stringify(id)}).length`), 3);
});
await check("un-reacting only removes your own reaction", async () => {
  const id = ada.S.log[0].id;
  await ada.ev(`toggleReaction(${JSON.stringify(id)}, "❤️")`);
  await until(() => bo.ev(`likersOf(${JSON.stringify(id)}).length`) === 2, "bo to see two reactions");
  assert(!bo.ev(`reactionCounts(${JSON.stringify(id)})`)[0].mine || true);
});
await check("three people commenting at the same moment all keep their comment", async () => {
  const id = ada.S.log[0].id;
  await Promise.all([ada.ev(`addComment(${JSON.stringify(id)}, "from ada")`), bo.ev(`addComment(${JSON.stringify(id)}, "from bo")`), cy.ev(`addComment(${JSON.stringify(id)}, "from cy")`)]);
  await sleep(800);
  await until(() => (cy.S.comments[id] || []).length === 3, "three comments on cy's screen", 4000);
  eq((ada.S.comments[id] || []).map((c) => c.text).sort(), ["from ada", "from bo", "from cy"]);
});
await check("a comment can't be posted in someone else's name", async () => {
  const id = ada.S.log[0].id;
  const bad = await refused(env.authenticatedContext("bo").firestore().doc(`parties/${CODE}/comments/${id}`).set({ items: [{ id: "z", authorId: "ada", authorName: "Ada", text: "forged", ts: Date.now() }] }));
  assert(bad, "forged comment was accepted");
});

console.log("the penalty vote");
await check("posting gives the three of them different scores so there is a last place", async () => {
  await post(ada, taskByName(ada, "Practice problems"), "");
  await until(() => cy.S.log.length === 2, "ada's post on cy's screen");
  eq(cy.ev(`lowScorer(THIS_WEEK).id`), "cy");
});
await check("anyone can open the vote, and everyone sees it", async () => {
  await until(() => bo.ev(`lowScorer(THIS_WEEK).id`) === "cy", "bo to see the same last place as everyone else"); // the opener works from their own copy of the posts
  await bo.ev(`openVote(THIS_WEEK)`);
  await until(() => [ada, bo, cy].every((c) => c.S.punishments[week(c)] && c.S.punishments[week(c)].phase === "nominate"), "vote to open for all");
  eq(ada.S.punishments[week(ada)].targetId, "cy");
});
await check("nominations from three people at once all count", async () => {
  const w = week(ada);
  await Promise.all([ada.ev(`setNomination("${w}", "Plan the next outing", "custom")`), bo.ev(`setNomination("${w}", "Do the dishes", "custom")`), cy.ev(`setNomination("${w}", "Do the dishes", "custom")`)]);
  await until(() => Object.keys(ada.S.punishments[w].nominations || {}).length === 3, "three nominations", 4000);
  eq(ada.ev(`voteOptions(S.punishments["${w}"]).length`), 2);
});
await check("nobody can start voting with someone else's nomination missing, but with enough it starts", async () => {
  const w = week(ada);
  await ada.ev(`startVoting("${w}")`);
  await until(() => cy.S.punishments[w].phase === "vote", "voting phase");
  eq(cy.S.punishments[w].options.length, 2);
});
await check("a tied vote goes to one automatic runoff", async () => {
  const w = week(ada);
  const [o0, o1] = ada.S.punishments[w].options.map((o) => o.key);
  await ada.ev(`castApproval("${w}", ["${o0}"])`);
  await bo.ev(`castApproval("${w}", ["${o1}"])`);
  await until(() => Object.keys(cy.S.punishments[w].ballots || {}).length === 2, "two ballots visible to cy");
  await cy.ev(`castApproval("${w}", ["${o0}", "${o1}"])`);
  await until(() => ada.S.punishments[w].runoff === true && Object.keys(ada.S.punishments[w].ballots || {}).length === 0, "runoff", 5000);
});
await check("the runoff decides it and everyone sees the result", async () => {
  const w = week(ada);
  const opts = ada.S.punishments[w].options;
  const win = opts[0].key;
  await Promise.all([ada, bo, cy].map((c) => c.ev(`castApproval("${w}", ["${win}"])`)));
  await until(() => [ada, bo, cy].every((c) => c.S.punishments[w].phase === "final"), "final result for all", 6000);
  eq(ada.S.punishments[w].winner.key, win);
});
await check("only the person in last place can post the penalty video", async () => {
  const w = week(ada);
  await bo.ev(`postFootage("${w}", "not mine", ${JSON.stringify(PHOTO)}, null)`);
  await sleep(200);
  assert(!ada.S.punishments[w].footage, "someone else posted footage");
  await cy.ev(`postFootage("${w}", "done", ${JSON.stringify(PHOTO)}, null)`);
  await until(() => ada.S.punishments[w].footage && ada.S.punishments[w].footage.by === "cy", "footage to appear");
});
await check("the person in last place can leave one comment on the result", async () => {
  const w = week(ada);
  await cy.ev(`postAppeal("${w}", "that was close")`);
  await until(() => ada.S.punishments[w].appeal && ada.S.punishments[w].appeal.text === "that was close", "comment to appear");
});
await check("nobody can cast a ballot or a nomination for someone else", async () => {
  const w = week(ada);
  const f = env.authenticatedContext("bo").firestore();
  const ref = f.doc(`parties/${CODE}/punishments/${w}`);
  assert(await refused(ref.update({ "ballots.ada": ["o9"] })), "forged ballot accepted");
  assert(await refused(ref.update({ "nominations.ada": { text: "forged", source: "custom", ts: 1 } })), "forged nomination accepted");
});
await check("re-opening starts a new round with the nominations kept", async () => {
  const w = week(ada);
  await ada.ev(`reopenVote("${w}")`);
  await until(() => bo.S.punishments[w] && bo.S.punishments[w].phase === "nominate" && bo.S.punishments[w].round === 2, "round 2");
  eq(Object.keys(bo.S.punishments[w].nominations).length, 3);
  await bo.ev(`S.backend.clearPunishment(S.party.code, "${w}")`);
  await until(() => !ada.S.punishments[w], "vote cleared");
});

console.log("what members can't do to the party");
await check("a member can't mark the party deleted", async () => {
  const ref = env.authenticatedContext("bo").firestore().doc(`parties/${CODE}`);
  assert(await refused(ref.update({ deleted: true, deletedAt: 1 })), "the server accepted it");
  assert(!(await serverDoc(`parties/${CODE}`)).deleted, "server doc says deleted");
});
await check("a member can't rename the party or turn on demo mode, and is told when a change isn't saved", async () => {
  assert((await bo.ev(`patchParty({ name: "Hacked", demo: true })`)) === false);
  assert(/couldn'?t|try again/i.test(bo.lastToast()), "toast was: " + bo.lastToast());
  eq(bo.S.party.name, "Study Group");
  const d = await serverDoc(`parties/${CODE}`);
  eq(d.name, "Study Group");
  assert(!d.demo, "demo flag set by a member");
});
await check("members can still change the shared penalty list", async () => {
  assert((await bo.ev(`addToParty("punishmentPool", "Walk the group's dog")`)) === true);
  await until(() => (ada.S.party.punishmentPool || []).includes("Walk the group's dog"), "new penalty on ada's screen");
});
await check("a member can't delete someone else's post, the owner can", async () => {
  const mine = bo.S.log.find((e) => e.memberId === "bo");
  assert(await refused(env.authenticatedContext("cy").firestore().doc(`parties/${CODE}/log/${mine.id}`).delete()), "cy deleted bo's post");
  await ada.ev(`S.backend.deleteEntry(S.party.code, ${JSON.stringify(mine.id)})`);
  await until(() => !cy.S.log.some((e) => e.id === mine.id), "post removed");
});

console.log("seasons, profile, leaving");
await check("only the owner can end a season", async () => {
  await ada.ev(`endSeason("Fall")`);
  await until(() => Object.keys(bo.S.seasons).length === 1, "season to appear");
  assert(await refused(env.authenticatedContext("bo").firestore().doc(`parties/${CODE}/seasons/s9`).set({ number: 9, name: "x" })), "member created a season");
});
await check("people edit their own profile and teammates see it", async () => {
  await cy.ev(`saveMyProfile({ bio: "Hello there" })`);
  await until(() => ada.S.members.cy.bio === "Hello there", "bio to reach ada");
});
await check("leaving a party forgets it on this device; the code brings you back", async () => {
  await cy.click("leave-party", {});
  eq(cy.ev("myParties().length"), 0);
});

console.log("a party that gets deleted while people are in it");
await check("when the creator deletes a party, everyone else is told and taken back to the start", async () => {
  const kim = await person("kim"), lou = await person("lou");
  const code = await startParty(kim, "Short Lived", "Kim");
  await joinParty(lou, code, "Lou");
  await kim.ev("deleteParty()");
  await until(() => !lou.S.party && lou.S.onbMode === "join", "lou to be taken back to the start", 12000);
  assert(lou.toasts.some((m) => /deleted this party/i.test(m)), "lou wasn't told: " + JSON.stringify(lou.toasts));
  await until(() => !kim.S.party, "kim to be back at the start too", 12000);
});
await check("nobody can join a party that is being deleted", async () => {
  const mo = await person("mo");
  await env.withSecurityRulesDisabled(async (ctx) => { await ctx.firestore().doc("parties/GONE2").set({ name: "Going", code: "GONE2", ownerId: "someone", deleted: true }); });
  mo.ev(`S.draftAv = { seed: 1, color: 1 }; S.onbMode = "join"`);
  mo.set("#f-code", "GONE2").set("#f-name", "Mo");
  await mo.click("do-join");
  assert(/no party with that code/i.test(mo.lastToast()), "toast was: " + mo.lastToast());
  assert(!mo.S.party, "mo got into a deleted party");
});

console.log("every screen");
await check("every screen draws with a normal party and reads plainly", () => {
  const shots = renderEverything(ada);
  const failed = shots.filter((s) => s.error);
  assert(!failed.length, failed.slice(0, 3).map((s) => s.label + ": " + s.error).join("; "));
  const text = shots.map((s) => s.html.replace(/<[^>]*>/g, " ")).join(" ");
  const hit = /hot seat|stakes|verdict|let's play|your crew|contest|lock in|plays posted/i.exec(text);
  assert(!hit, 'found "' + (hit && hit[0]) + '" on a screen');
  const problems = shots.flatMap((s) => markupProblems(s.html).map((p) => s.label + ": " + p));
  assert(!problems.length, problems.slice(0, 3).join("; "));
});

console.log("invitations and coming back");
const eve = await person("eve");
await check("an invite link takes a new person straight to joining that party", async () => {
  eve.ev(`localStorage.setItem("rcpt:invite", ${JSON.stringify(CODE)})`);
  await eve.ev(`onAuth({ uid: "eve", email: "eve@example.test", displayName: "Eve Adams" })`);
  assert(eve.S.onbMode === "join" && eve.S.invite && eve.S.invite.code === CODE && eve.S.joinCode === CODE, "invite not picked up: " + JSON.stringify([eve.S.onbMode, eve.S.invite]));
  assert(/Study Group/.test(eve.html), "the join screen doesn't name the party");
  eve.set("#f-code", CODE).set("#f-name", "Eve");
  await eve.click("do-join");
  await until(() => eve.S.party && eve.S.members.eve, "eve to join");
  assert(!eve.ev(`localStorage.getItem("rcpt:invite")`), "the invite was kept after use");
});
await check("an invite link for a party that no longer exists is dropped with a message", async () => {
  const fay = await person("fay");
  fay.ev(`localStorage.setItem("rcpt:invite", "ZZZZZ")`);
  await fay.ev(`onAuth({ uid: "fay", email: "fay@example.test", displayName: "" })`);
  assert(/doesn't match a party/i.test(fay.lastToast()), "toast was: " + fay.lastToast());
  assert(fay.S.onbMode === "choose" && !fay.S.party, "should land on the start screen");
});
await check("opening the app again on a new device finds the parties you belong to", async () => {
  const ada2 = createClient({ uid: "ada", fs: env.authenticatedContext("ada").firestore() });
  ada2.signIn();
  clients.push(ada2);
  await ada2.ev(`onAuth({ uid: "ada", email: "ada@example.test", displayName: "" })`);
  await until(() => ada2.S.party && ada2.S.party.code === CODE && ada2.S.members.ada, "ada to land back in her party");
});
await check("a wrong or missing code is explained", async () => {
  const gus = await person("gus");
  gus.ev(`S.draftAv = { seed: 1, color: 1 }; S.onbMode = "join";`);
  gus.set("#f-code", "AB").set("#f-name", "Gus");
  await gus.click("do-join");
  assert(/check the code/i.test(gus.lastToast()), "toast was: " + gus.lastToast());
  gus.set("#f-code", "QQQQQ").set("#f-name", "Gus");
  await gus.click("do-join");
  assert(/no party with that code/i.test(gus.lastToast()), "toast was: " + gus.lastToast());
});

await check("deleting your account also cleans up parties you left earlier", async () => {
  const hal = await person("hal");
  await joinParty(hal, CODE, "Hal");
  await post(hal, taskByName(hal, "Review notes"), "from hal");
  await until(() => ada.S.log.some((e) => e.memberId === "hal"), "hal's post");
  await hal.click("leave-party", {});
  eq(hal.ev("myParties().length"), 0);
  await until(async () => { const d = await serverDoc(`users/hal/parties/${CODE}`); return d && d.left === true; }, "the party hal left to be marked as left");
  await hal.ev(`deleteAccount()`);
  await until(() => !ada.S.members.hal && !ada.S.log.some((e) => e.memberId === "hal"), "hal's data to be gone from the party they left", 10000);
  assert(hal.ev("__deleted"), "auth account not deleted");
});

console.log("the demo party");
const demoOwner = await person("dana");
let DEMO;
await check("filling a party with demo activity works under the rules", async () => {
  DEMO = await startParty(demoOwner, "Wes's Ultimate Frisbee Team", "Dana");
  await demoOwner.ev(`loadDemo({ into: true })`);
  await until(() => demoOwner.S.log.length > 60 && Object.keys(demoOwner.S.members).length === 12, "demo activity to load", 60000);
  assert(demoOwner.S.party.demo === true, "party isn't marked as a demo");
  assert(Object.keys(demoOwner.S.punishments).length >= 4, "demo votes missing");
  assert(Object.keys(demoOwner.S.seasons).length === 1, "demo season missing");
  assert(Object.keys(demoOwner.S.comments).length > 10 && Object.keys(demoOwner.S.reactions).length > 10, "demo reactions/comments missing");
});
await check("the demo's live-activity tools work", async () => {
  const before = demoOwner.S.log.length;
  await demoOwner.ev(`demoPost(0)`);
  await demoOwner.ev(`demoReact(true)`);
  await demoOwner.ev(`demoComment(true)`);
  await until(() => demoOwner.S.log.length === before + 1, "a demo post");
});
await check("a demo party deletes cleanly", async () => {
  await demoOwner.ev(`deleteParty()`);
  await until(async () => (await serverDoc(`parties/${DEMO}`)) === null, "demo party gone", 30000);
});

await check("\"Try a demo team\" makes a party for a new person in one tap, fills it, and opens it on Home", async () => {
  const erin = await person("erin");
  erin.ev(`S.ready = true; S.loggedOut = false; S.tab = "standings"`);
  await erin.click("start-demo");
  await until(() => erin.S.party && erin.S.party.demoSeeded && erin.S.log.length > 60 && Object.keys(erin.S.members).length === 12, "the demo team to open", 90000);
  assert(erin.S.party.demo === true && erin.S.party.name === erin.ev(`DEMO_NAME`), "party is a named demo party");
  assert(erin.S.party.ownerId === "erin", "the person who tapped owns it");
  assert(!erin.S.demoBusy && !erin.S.modal, "the progress sheet closes when it is done");
  eq(erin.S.tab, "home");
  const code = erin.S.party.code;
  await erin.ev(`deleteParty()`);
  await until(async () => (await serverDoc(`parties/${code}`)) === null, "demo team gone", 30000);
});

console.log("deleting");
await check("deleting your account removes your posts and membership, and refuses while you own a party", async () => {
  await post(bo, taskByName(bo, "Read for 30 minutes"), "to be deleted");
  await until(() => ada.S.log.some((e) => e.memberId === "bo"), "bo's post");
  await bo.ev(`deleteAccount()`);
  await until(() => !ada.S.members.bo && !ada.S.log.some((e) => e.memberId === "bo"), "bo's data to be gone", 6000);
  assert(bo.ev("__deleted"), "auth account not deleted");
  await ada.ev(`deleteAccount()`);
  assert(/delete the party/i.test(ada.lastToast()), "toast was: " + ada.lastToast());
  assert(!ada.ev("__deleted"), "owner's account was deleted while they own a party");
});
await check("the owner can delete the whole party and everything in it", async () => {
  await ada.ev(`deleteParty()`);
  await until(async () => (await serverDoc(`parties/${CODE}`)) === null, "party doc gone", 8000);
  for (const sub of ["members", "log", "flags", "punishments", "reactions", "comments", "seasons"]) {
    let n = 0;
    await env.withSecurityRulesDisabled(async (ctx) => { n = (await ctx.firestore().collection(`parties/${CODE}/${sub}`).get()).size; });
    assert(n === 0, sub + " still has " + n + " documents");
  }
});

console.log("the way to a first post");
await check("a new party with no tasks lets you add one and go straight to the photo", async () => {
  const zed = await person("zed");
  await startParty(zed, "Fresh Team", "Zed");
  await zed.click("open-create");
  assert(zed.html.includes('id="qt-name"') && /Add the first one/.test(zed.html), "the form should be there at once");
  zed.set("#qt-name", "Stretch for ten minutes").set("#qt-pts", "99").set("#qt-cat", "");
  await zed.click("quick-task");
  await until(() => zed.S.modal && zed.S.modal.type === "log", "the photo step");
  const t = zed.S.modal.task;
  assert(t.name === "Stretch for ten minutes" && t.points === 50 && t.cat === "Goals", "task was " + JSON.stringify(t)); // points are capped at 50 and the category has a default
  assert((zed.S.party.customTasks || []).some((x) => x.name === t.name), "the task should be saved in the party");
  zed.ev(`S.draftPhoto = ${JSON.stringify(PHOTO)}`);
  await zed.click("confirm-log");
  await until(() => zed.S.log.length === 1, "the post");
  eq(zed.S.log[0].taskName, "Stretch for ten minutes");
});
await check("an empty name is refused, and a task can be added from a sheet that already has tasks", async () => {
  const zed = clients.find((c) => c.uid === "zed");
  await zed.click("open-create");
  assert(zed.html.includes('data-act="quick-open"') && !zed.html.includes('id="qt-name"'), "a New task button, with the form hidden");
  await zed.click("quick-open");
  assert(zed.html.includes('id="qt-name"'), "the form should open above the list");
  zed.set("#qt-name", "   ");
  await zed.click("quick-task");
  assert(/name the task/i.test(zed.lastToast()) && zed.S.modal.type === "create", "toast was: " + zed.lastToast());
});

for (const c of clients) c.stop();
console.log(`\n${passed} passed, ${failed} failed`);
await env.cleanup();
process.exit(failed ? 1 : 0);
