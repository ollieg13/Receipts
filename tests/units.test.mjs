// Small, fast checks on single functions and scripts, with no database: the AI helpers fed hostile answers, the photo-crop
// maths with thousands of random inputs, the plain-language fallbacks, and the prompt builder run as a program.
// Run with: node tests/units.test.mjs   (also part of npm test)
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "./harness.mjs";

let passed = 0, failed = 0;
const queue = [];
const check = (name, fn) => queue.push({ name, fn });
const heading = (text) => queue.push({ heading: text });
const assert = (cond, msg) => { if (!cond) throw new Error(msg || "assertion failed"); };
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); };

const c = createClient({ uid: "me", fs: null });
const ev = (code) => c.ev(code);
// the app's AI call is replaced by one that returns (or throws) whatever the test says, as the real model might
const model = (answer) => ev(`aiJson = async () => (${JSON.stringify({ data: answer, source: "ai" })})`);
const modelFails = (code) => ev(`aiJson = async () => { const e = new Error("boom"); e.code = ${JSON.stringify(code)}; throw e; }`);

heading("how often a task can be posted (unit, white-box: one branch of freqBadge / freqWaitMessage each)");
check("the badge names each kind of limit", () => {
  eq(ev(`freqBadge({ type: "day", limit: 2 })`), "2×/day");
  eq(ev(`freqBadge({ type: "week", limit: 3 })`), "3×/week");
  eq(ev(`freqBadge({ type: "cooldown", hours: 48 })`), "every 2d");
  eq(ev(`freqBadge({ type: "cooldown", hours: 6 })`), "every 6h");
  eq(ev(`freqBadge(null)`), "");
  eq(ev(`freqBadge({ type: "nonsense" })`), "");
});
check("the wait message says when a limited task opens again", () => {
  ev(`S.log = []; S.flags = {}; _memo = {}`);
  eq(ev(`freqWaitMessage("me", { id: "t", freq: null })`), "Already posted");
  eq(ev(`freqWaitMessage("me", { id: "t", freq: { type: "week", limit: 1 } })`), "You've posted the maximum this week. It resets Monday");
  eq(ev(`freqWaitMessage("me", { id: "t", freq: { type: "day", limit: 1 } })`), "Already posted today. It resets at midnight");
  ev(`S.log = [{ id: "e1", memberId: "me", taskId: "t", points: 5, weekKey: THIS_WEEK, ts: Date.now() - 3600000, photo: "data:image/jpeg;base64,AA" }]`);
  assert(/^Available again (within the hour|in \d+h)$/.test(ev(`freqWaitMessage("me", { id: "t", freq: { type: "cooldown", hours: 5 } })`)), "cooldown in hours");
  assert(/^Available again in \d+d$/.test(ev(`freqWaitMessage("me", { id: "t", freq: { type: "cooldown", hours: 240 } })`)), "cooldown in days");
  eq(ev(`freqWaitMessage("me", { id: "t", freq: { type: "cooldown", hours: 1 } })`), "Available again");
});

heading("the built-in suggestions used when no AI answers (black-box: only inputs and outputs)");
check("points follow the effort a task describes, and are always whole numbers from 1 to 50", () => {
  const pts = (n) => ev(`localPointSuggestion(${JSON.stringify(n)}, []).points`);
  eq(pts("Drink water"), 5);
  eq(pts("Gym workout"), 14);
  eq(pts("Finish the essay"), 28);
  eq(pts("Walk for 30 minutes"), 9); // 30/5 + 3
  eq(pts("Hike for 6 hours"), 40); // capped by the 3 to 40 rule for time-based tasks
  eq(pts("qqqq zzzz"), 10);
  for (const n of ["", null, undefined, "x".repeat(10000), "9999 hours of study"]) { const p = ev(`localPointSuggestion(${JSON.stringify(n === undefined ? null : n)}, []).points`); assert(Number.isInteger(p) && p >= 1 && p <= 50, "points out of range for " + String(n).slice(0, 20) + ": " + p); }
});
check("an existing category is reused when the task name matches it", () => {
  eq(ev(`localPointSuggestion("Read a chapter", ["Reading", "Fitness"]).category`), "Reading");
  eq(ev(`localPointSuggestion("Go for a run", []).category`), "Fitness");
  eq(ev(`localPointSuggestion("qqqq", []).category`), "General");
});
check("the fallback penalty list follows the mood asked for, never repeats, and has at most ten", () => {
  for (const [ask, bank] of [["something mild please", "PUN_MILD"], ["brutal", "PUN_SPICY"], ["", "PUN_MEDIUM"]]) {
    const got = ev(`localPunishments(${JSON.stringify(ask)}).punishments`);
    assert(got.length === 10 && new Set(got).size === 10, "ten different ones for " + JSON.stringify(ask));
    const inBank = got.filter((p) => ev(`${bank}.includes(${JSON.stringify(p)})`)).length;
    assert(inBank >= 4, `${ask || "(nothing)"}: only ${inBank} came from ${bank}`);
  }
});

heading("the AI helpers when the answer is wrong (adversarial: the model, or someone between us and it, returns rubbish)");
check("task ideas: absurd points are clamped, duplicates and blank names dropped, and the total capped", async () => {
  const tasks = [];
  for (let i = 0; i < 60; i++) tasks.push({ name: "Task " + (i % 45), points: [1e9, -5, "lots", NaN, 17][i % 5], category: "Cat " + (i % 12) });
  tasks.push({ name: "   ", points: 10, category: "x" });
  model({ categories: [{ name: "Big", tasks }] });
  const r = await ev(`generateTasksWithAI("anything", [], 12)`);
  assert(r.ok, JSON.stringify(r));
  assert(r.tasks.length <= 30, "capped at 30, got " + r.tasks.length);
  assert(r.tasks.every((t) => Number.isInteger(t.points) && t.points >= 3 && t.points <= 40 && t.name.trim()), "every task has a name and 3 to 40 points");
  eq(new Set(r.tasks.map((t) => t.name.toLowerCase())).size, r.tasks.length);
});
check("task ideas: an answer that is not a task list is reported as empty, never half-used", async () => {
  for (const junk of [null, 7, "nope", [], {}, { categories: "x" }, { categories: [{ name: "A", tasks: [{ name: "only one", points: 5 }] }] }]) {
    model(junk);
    eq(await ev(`generateTasksWithAI("anything", [], 12)`), { ok: false, reason: "empty" }, JSON.stringify(junk));
  }
});
check("every way the AI call can fail comes back as a reason, not an exception", async () => {
  for (const code of ["rate_limited", "refused", "unavailable", "not_granted"]) {
    modelFails(code);
    eq((await ev(`generateTasksWithAI("x", [], 12)`)).reason, code);
    eq((await ev(`generatePunishmentsWithAI("x", [])`)).reason, code);
    eq((await ev(`suggestTaskPoints("x", [])`)).reason, code);
  }
  ev(`aiJson = async () => { throw new Error("no code at all"); }`);
  eq((await ev(`suggestTaskPoints("x", [])`)).reason, "upstream_error");
});
check("one task's points: whole numbers from 1 to 50 whatever the answer says, and the category is trimmed and cut", async () => {
  for (const [given, want] of [[{ points: 7.6 }, 8], [{ points: 9999 }, 50], [{ points: -3 }, 1], [{ points: "12" }, 12], [{ points: "many" }, 10], [{ points: "" }, 10], [{ points: null }, 10], [null, 10]]) {
    model(given);
    eq((await ev(`suggestTaskPoints("x", [])`)).points, want, JSON.stringify(given));
  }
  model({ points: 5, category: "  " + "C".repeat(100) + "  " });
  eq((await ev(`suggestTaskPoints("x", [])`)).category.length, 28);
});
check("penalty ideas: too few usable ones is reported as empty, and ideas already in the pool are not offered again", async () => {
  model({ punishments: ["Dishes", "dishes", "", 5, null] });
  eq(await ev(`generatePunishmentsWithAI("x", [])`), { ok: false, reason: "empty" });
  model({ punishments: ["One", "Two", "Three", "Four", "Five", "Six", "Seven"] });
  const r = await ev(`generatePunishmentsWithAI("x", ["one", "TWO"])`);
  assert(r.ok && !r.punishments.some((p) => /^(one|two)$/i.test(p)), JSON.stringify(r));
});
check("what each AI error says to the person", () => {
  assert(ev(`aiErrorCopy("unavailable").hide`), "no AI: hidden");
  assert(ev(`aiErrorCopy("not_granted", "penalties").text`).includes("penalties"));
  eq(ev(`aiErrorCopy("empty").hide`), false);
  assert(/Wait a moment/.test(ev(`aiErrorCopy("rate_limited").text`)));
  assert(/Something went wrong/.test(ev(`aiErrorCopy("never_heard_of_it").text`)));
});

heading("the photo crop maths (white-box property check: random inputs, one rule that must always hold)");
check("however the picture is moved or zoomed, it always covers the whole window and the square cut from it is inside the picture", () => {
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  for (let i = 0; i < 3000; i++) {
    const crop = { w: 50 + rnd() * 4000, h: 50 + rnd() * 4000, V: 100 + rnd() * 400, z: 1 + rnd() * 3, tx: (rnd() - 0.5) * 6000, ty: (rnd() - 0.5) * 6000 };
    const out = ev(`(() => { const c = cropClamp(${JSON.stringify(crop)}); const m = cropMetrics(c), r = cropRect(c); return { c, m, r }; })()`);
    const { c: k, m, r } = out;
    assert(k.tx <= 1e-9 && k.ty <= 1e-9 && k.tx >= m.minX - 1e-9 && k.ty >= m.minY - 1e-9, "picture left a gap: " + JSON.stringify(crop));
    assert(r.size > 0 && r.sx >= -1e-9 && r.sy >= -1e-9 && r.sx + r.size <= crop.w + 1e-6 && r.sy + r.size <= crop.h + 1e-6, "cut outside the picture: " + JSON.stringify(crop));
  }
});
check("zooming keeps the point under the fingers where it was, within the zoom limits", () => {
  const out = ev(`(() => { const c = cropCenter({ w: 1000, h: 800, V: 300, z: 1, tx: 0, ty: 0 }); const m0 = cropMetrics(c);
    const fx = 150, fy = 150, px = (fx - c.tx) / m0.s, py = (fy - c.ty) / m0.s;
    cropZoomTo(c, 2.5, fx, fy); const m1 = cropMetrics(c);
    const back = { x: c.tx + px * m1.s, y: c.ty + py * m1.s, z: c.z };
    cropZoomTo(c, 99, fx, fy); const high = c.z; cropZoomTo(c, -4, fx, fy);
    return { back, high, low: c.z }; })()`);
  assert(Math.abs(out.back.x - 150) < 1e-6 && Math.abs(out.back.y - 150) < 1e-6, JSON.stringify(out.back));
  eq([out.high, out.low], [4, 1]);
});

heading("the prompt builder, run as a program in a scratch folder (black-box: files in, files out)");
check("every template gets three model variants and the placeholder is gone", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-prompts-"));
  cpSync(new URL("../prompts-src", import.meta.url), join(dir, "prompts-src"), { recursive: true });
  const src = readdirSync(join(dir, "prompts-src")).filter((f) => f.endsWith(".prompt"));
  const out = execFileSync("node", [new URL("../scripts/build-prompts.mjs", import.meta.url).pathname], { cwd: dir, encoding: "utf8" });
  eq(out.trim(), `Wrote ${src.length * 3} templates to prompts/`);
  const made = readdirSync(join(dir, "prompts"));
  eq(made.length, src.length * 3);
  for (const f of made) assert(!readFileSync(join(dir, "prompts", f), "utf8").includes("@@MODEL@@"), f + " still has the placeholder");
  // what is committed is what the script makes: nobody edited prompts/ by hand
  for (const f of made) eq(readFileSync(join(dir, "prompts", f), "utf8"), readFileSync(new URL("../prompts/" + f, import.meta.url), "utf8"), f + " differs from the committed copy");
});
check("a template without the placeholder stops the build with a clear message", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-prompts-bad-"));
  cpSync(new URL("../prompts-src", import.meta.url), join(dir, "prompts-src"), { recursive: true });
  execFileSync("sh", ["-c", "echo 'no model here' > prompts-src/broken.prompt"], { cwd: dir });
  let err = null;
  try { execFileSync("node", [new URL("../scripts/build-prompts.mjs", import.meta.url).pathname], { cwd: dir, stdio: "pipe" }); } catch (e) { err = e; }
  assert(err && /broken\.prompt has no @@MODEL@@ placeholder/.test(String(err.stderr)), "expected the failure to name the file: " + (err && String(err.stderr).slice(0, 200)));
});

for (const q of queue) {
  if (q.heading) { console.log(q.heading); continue; }
  try { await q.fn(); passed++; console.log("  ok   " + q.name); } catch (e) { failed++; console.log("  FAIL " + q.name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 3).join("\n       ")); }
}
console.log(`\n${passed} passed, ${failed} failed`);
c.stop && c.stop();
process.exit(failed ? 1 : 0);
