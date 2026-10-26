// The same app inside claude.ai (no Firebase): it runs on the artifact's own shared document database. This checks the
// screens and writes still work on a database that has only plain get/set/update/delete and no atomic helpers.
// Run with: node tests/artifact.test.mjs   (also part of npm test)
import { createClient, memoryDatabase, until, sleep, renderEverything } from "./harness.mjs";

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const PHOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/";
const db = memoryDatabase();
const person = (uid) => createClient({ uid, fs: null, hosted: false }).useDatabase(db);
const ada = person("ada"), bo = person("bo");
const week = ada.ev("THIS_WEEK");

console.log("a party on claude.ai's database");
let CODE;
await check("a party can be started and joined", async () => {
  ada.S.onbDraft = { partyName: "Study Group", yourName: "Ada", theme: "", taskCount: 15 };
  ada.ev(`S.onbPartyMode = "personal"; S.draftAv = { seed: 11, color: 2 }`);
  await ada.ev("finishCreate()");
  await until(() => ada.S.party && ada.S.members.ada, "ada in her party");
  CODE = ada.S.party.code;
  bo.ev(`S.draftAv = { seed: 21, color: 3 }; S.onbMode = "join"`);
  bo.set("#f-code", CODE).set("#f-name", "Bo");
  await bo.click("do-join");
  await until(() => bo.S.party && bo.S.members.bo && ada.S.members.bo, "bo in the party");
});
await check("tasks and penalties are added and removed one at a time", async () => {
  ada.set("#ct-name", "Read for 30 minutes").set("#ct-cat", "Study").set("#ct-pts", "12").set("#ct-freq", "");
  await ada.click("add-custom");
  bo.set("#ct-name", "Practice problems").set("#ct-cat", "Study").set("#ct-pts", "15").set("#ct-freq", "");
  await bo.click("add-custom");
  await until(() => ada.S.party.customTasks.length === 2 && bo.S.party.customTasks.length === 2, "both tasks everywhere");
  await ada.click("del-custom", { id: ada.S.party.customTasks[0].id });
  await until(() => bo.S.party.customTasks.length === 1, "one task left");
  ada.set("#pu-new", "Do the dishes");
  await ada.click("add-punish");
  await until(() => bo.S.party.punishmentPool.includes("Do the dishes"), "penalty added");
  await bo.click("del-punish", { i: String(bo.S.party.punishmentPool.indexOf("Do the dishes")) });
  await until(() => !ada.S.party.punishmentPool.includes("Do the dishes"), "penalty removed");
});
await check("posts, reactions and comments", async () => {
  const task = bo.S.party.customTasks[0];
  await bo.ev(`commitEntry(${JSON.stringify(task)}, "done", ${JSON.stringify(PHOTO)}, null)`);
  await until(() => ada.S.log.length === 1, "the post to show up");
  const id = ada.S.log[0].id;
  await ada.ev(`toggleReaction(${JSON.stringify(id)}, "❤️")`);
  await bo.ev(`toggleReaction(${JSON.stringify(id)}, "🔥")`);
  await until(() => ada.ev(`likersOf(${JSON.stringify(id)}).length`) === 2, "two reactions");
  await ada.ev(`toggleReaction(${JSON.stringify(id)}, "❤️")`);
  await until(() => bo.ev(`likersOf(${JSON.stringify(id)}).length`) === 1, "one reaction after taking one back");
  await ada.ev(`addComment(${JSON.stringify(id)}, "nice")`);
  await bo.ev(`addComment(${JSON.stringify(id)}, "thanks")`);
  await until(() => (ada.S.comments[id] || []).length === 2, "both comments");
  eq((bo.S.comments[id] || []).map((c) => c.text), ["nice", "thanks"]);
});
await check("older reactions in the emoji-first shape can still be taken back", async () => {
  const id = ada.S.log[0].id;
  await db.doc(`parties/${CODE}/reactions/${id}`).set({ "💪": { ada: 5 } }); // as an earlier version wrote it
  await until(() => ada.S.reactions[id] && ada.S.reactions[id]["💪"] && ada.S.reactions[id]["💪"].ada === 5, "the old reaction to show");
  await ada.ev(`toggleReaction(${JSON.stringify(id)}, "💪")`);
  await until(() => ada.ev(`likersOf(${JSON.stringify(id)}).length`) === 0, "the old reaction to be taken back");
});
await check("a penalty vote runs from nominations to the result", async () => {
  await ada.ev(`commitEntry(${JSON.stringify(ada.S.party.customTasks[0])}, "", ${JSON.stringify(PHOTO)}, null)`);
  await bo.ev(`commitEntry(${JSON.stringify(ada.S.party.customTasks[0])}, "", ${JSON.stringify(PHOTO)}, null)`).catch(() => {});
  await until(() => ada.S.log.length >= 2, "posts");
  const low = ada.ev(`lowScorer(THIS_WEEK)`);
  assert(low, "no last place");
  await ada.ev(`openVote(THIS_WEEK)`);
  await until(() => bo.S.punishments[week], "vote open");
  await ada.ev(`setNomination("${week}", "Plan the outing", "custom")`);
  await bo.ev(`setNomination("${week}", "Do the dishes", "custom")`);
  await until(() => Object.keys(ada.S.punishments[week].nominations).length === 2, "two nominations");
  await ada.ev(`startVoting("${week}")`);
  await until(() => bo.S.punishments[week].phase === "vote", "voting");
  const win = bo.S.punishments[week].options[0].key;
  await ada.ev(`castApproval("${week}", ["${win}"])`);
  await until(() => bo.S.punishments[week].ballots.ada, "ada's ballot to reach bo");
  await bo.ev(`castApproval("${week}", ["${win}"])`);
  await until(() => ada.S.punishments[week].phase === "final", "the result", 5000);
  eq(ada.S.punishments[week].winner.key, win);
});
await check("every screen draws", () => {
  const bad = renderEverything(ada).filter((s) => s.error);
  assert(!bad.length, bad.slice(0, 2).map((s) => s.label + ": " + s.error).join("; "));
});
await check("a post and its comments and reactions can be deleted together", async () => {
  const id = ada.S.log.find((e) => e.memberId === "bo").id;
  await bo.ev(`removeEntry(${JSON.stringify(id)})`);
  await until(() => !ada.S.log.some((e) => e.id === id), "post gone");
  eq(db.docs.has(`parties/${CODE}/comments/${id}`) || db.docs.has(`parties/${CODE}/reactions/${id}`), false, "comments or reactions left behind");
});
await check("the creator can delete the whole party", async () => {
  await ada.ev(`deleteParty()`);
  await until(() => ![...db.docs.keys()].some((k) => k.startsWith(`parties/${CODE}`)), "party data gone");
});

for (const c of [ada, bo]) c.stop();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
