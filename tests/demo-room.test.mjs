// The room of the interactive ad (scripts/demo/room.mjs): what counts, what it is worth, who leads, who is last (and who may
// know that) and what each phone's receipt prints. Pure logic on a clock of the test's own, with the film's real questions (scripts/demo/ad-copy.json) and the
// real ballot (demo/gullick/family.json): no server, no ports, no emulators.
//   node tests/demo-room.test.mjs      (npm run test:demo-show runs it too)
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRoom, roomSetup, EARLY_MS, GRACE_MS, TAP_RATE, TAP_MAX, TOP_MAX, STAGE_DEVICE } from "../scripts/demo/room.mjs";
import { ROOT } from "../scripts/demo/ports.mjs";

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 5).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const read = (...p) => JSON.parse(readFileSync(path.join(ROOT, ...p), "utf8"));
const copy = read("scripts", "demo", "ad-copy.json"), family = read("demo", "gullick", "family.json");
/* a room on a clock of its own: r.t() is the time, r.wait(ms) passes it; phones(n, names?) lets that many in */
function mk(setup = roomSetup(copy, family)) {
  const clock = { t: 1_000_000 };
  const r = createRoom({ ...setup, now: () => clock.t });
  let n = 0;
  r.on(() => { n++; });
  return Object.assign(Object.create(r), {
    wait: (ms) => { clock.t += ms; }, t: () => clock.t, changes: () => n,
    phones(count, names = ["Mom", "Dad", "Grandma", "Tracy", "Joe", "Matthew", "Nick", "Keilah"]) { return Array.from({ length: count }, (_, i) => { const name = names[i % names.length]; r.seen("d" + i, { key: name.toLowerCase(), name }); return "d" + i; }); },
  });
}
const line = (me, label) => { const l = me.lines.find((x) => x.label === label); return l ? [l.value, l.points] : null; };
/* a run in which phone i has (n - i) x 2 points or so: p[0] leads, the last one of the list is last. Everyone taps. */
function ladder(n, r = mk()) {
  r.toLobby(); const p = r.phones(n); r.startRun(); r.open("push", 60000);
  for (const [i, d] of p.entries()) for (let k = 0; k < n - i; k++) { r.wait(1001); r.tap(d, 2); }
  r.close("push");
  return { r, p };
}

await check("the setup: ad-copy.json's questions; the ballot's options are family.json's currentVote, keys o0..o3 in order, texts as the app shows them, with the film's short ones; last place", () => {
  const s = roomSetup(copy, family);
  eq(Object.keys(s.questions), ["promise", "join", "push", "cheer", "fake", "penalty"]);
  eq(s.penaltyOptions, family.currentVote.options.map((o, i) => ({ key: "o" + i, text: o.text, short: copy.room.questions.penalty.short[i] })));
  eq(s.penaltyOptions.length, 4);
  eq(s.lastPlace, { on: true, min: 5, task: copy.room.lastPlaceTask });
  eq(roomSetup({ room: { lastPlace: false, lastPlaceTask: "x" } }, null).lastPlace, { on: false, min: 5, task: "x" });
  eq(roomSetup({ room: { lastPlace: true } }, null).lastPlace.on, false, "no task: no last place");
  eq(roomSetup(null, null), { questions: {}, penaltyOptions: [], lastPlace: { on: false, min: 5, task: "" } }, "no files: a room without questions");
  const r = createRoom(roomSetup(null, null));
  r.toLobby(); r.startRun(); r.open("push", 1000);
  eq([r.view().phase, r.view().ask, r.open("constructor", 5), r.answer("d", "toString", "x").ok, r.last("dark"), r.view().moment], ["run", null, false, false, true, { id: "last", stage: "dark", on: false }]);
});

await check("the view before anyone does anything: every field of the contract, the promise open in the lobby without a time limit", () => {
  const r = mk(); r.toLobby();
  const v = r.view();
  eq(Object.keys(v), ["run", "phase", "following", "players", "crowd", "reactions", "comments", "taps", "ask", "results", "top", "moment"]);
  eq([v.run, v.phase, v.following, v.players, v.crowd, v.reactions, v.comments, v.taps, v.results, v.top, v.moment], [0, "lobby", 0, 0, "none", 0, 0, 0, {}, [], null]);
  eq(Object.keys(v.ask), ["id", "kind", "title", "sub", "options", "total", "waiting", "openedAt", "liveAt", "closesAt", "live", "lead", "left", "held", "level"]);
  eq([v.ask.id, v.ask.kind, v.ask.title, v.ask.total, v.ask.closesAt, v.ask.live, v.ask.lead, v.ask.left, v.ask.held, v.ask.level], ["promise", "pick", copy.room.questions.promise.title, 0, null, true, 0, null, false, 0]);
  eq(v.ask.options, copy.room.questions.promise.options.map((o) => ({ ...o, n: 0 })));
  const m = r.me("nobody");
  eq(Object.keys(m), ["name", "key", "points", "rank", "of", "ahead", "behind", "answers", "taps", "lines", "total", "moment", "penalty"]);
  eq([m.name, m.points, m.rank, m.of, m.ahead, m.behind, m.lines, m.moment, m.penalty], [null, 0, null, 0, null, null, [], null, null], "a phone the room never saw");
  JSON.parse(JSON.stringify(v)); // plain data
});

await check("names: the family member a phone follows as; the second Grandma is Grandma 2, and keeps it; a phone that changes its mind changes its name", () => {
  const r = mk(); r.toLobby();
  eq([r.seen("a", { key: "grandma", name: "Grandma" }), r.seen("b", { key: "grandma", name: "Grandma" }), r.seen("c", { key: "mom", name: "Mom" }), r.seen("d", { key: "grandma", name: "Grandma" })], ["Grandma", "Grandma 2", "Mom", "Grandma 3"]);
  eq(r.view().following, 4);
  r.gone("a"); eq([r.view().following, r.me("a").name], [3, "Grandma"], "gone, not forgotten");
  eq(r.seen("b", { key: "grandma", name: "Grandma" }), "Grandma 2", "back with its own name");
  const n = r.changes(); r.seen("b", { key: "grandma", name: "Grandma" }); r.gone("a"); eq(r.changes(), n, "nothing new: no change to tell");
  eq(r.seen("b", { key: "dad", name: "Dad" }), "Dad"); eq(r.me("b").key, "dad");
  eq(r.seen("e", { key: "grandma", name: "Grandma" }), "Grandma 2", "the lowest free number");
  eq([r.seen("f", {}), r.seen("g", null)], ["Guest", "Guest 2"], "nobody picked yet");
  eq([r.seen("", { name: "x" }), r.seen("x".repeat(65), { name: "x" }), r.seen(STAGE_DEVICE, { name: "x" })], [null, null, null], "not a phone");
});

await check("answers: one each, changeable while the question is open, points once; junk and other questions change nothing", () => {
  const r = mk(); r.toLobby(); r.startRun(); const [a, b] = r.phones(2); r.open("penalty", 9000);
  eq(r.answer(a, "penalty", "o1"), { ok: true, changed: true });
  eq(r.me(a).points, 5);
  eq(r.answer(a, "penalty", "o1"), { ok: true, changed: false });
  eq(r.answer(a, "penalty", "o2"), { ok: true, changed: true });
  eq([r.me(a).points, r.me(a).answers, r.me(a).lines], [5, { penalty: "o2" }, [{ id: "penalty", label: "BALLOT", value: copy.room.questions.penalty.short[2], points: 5 }]]);
  eq([r.view().ask.total, r.view().ask.waiting], [1, 1], "the answer moved, it didn't double; b hasn't answered");
  for (const [id, key] of [["penalty", "nope"], ["fake", "fake"], ["push", "x"], ["constructor", "x"], [undefined, "o1"], ["penalty", undefined], ["penalty", "constructor"]]) eq(r.answer(b, id, key).ok, false, `${id}/${key}`);
  eq(r.tap(b, 5).ok, false, "no taps on a pick");
  eq(r.me(b).points, 0);
  const res = r.close("penalty");
  eq([res.outcome, res.total, res.counts.o2, res.pct.o2], ["o2", 1, 1, 100]);
  eq(r.answer(b, "penalty", "o1").ok, false, "closed");
  eq(r.close("penalty"), res, "closing it again: the same result");
  eq(r.close("fake"), null, "never asked");
});

await check("the promise: counted in the open, printed first on the receipt, worth nothing: it makes nobody a player", () => {
  const r = mk(); r.toLobby(); const [a, b] = r.phones(2);
  r.answer(a, "promise", "read"); r.answer(a, "promise", "call"); r.answer(b, "promise", "call");
  eq(r.view().ask.options.map((o) => o.n), [0, 0, 2, 0]); eq(r.view().ask.who, undefined, "no names on the promises");
  eq([r.me(a).points, r.me(a).rank, r.me(a).lines], [0, null, [{ id: "promise", label: "GOAL", value: "Call home", points: 0 }]]);
  eq([r.view().players, r.view().crowd, r.view().top], [0, "none", []]);
});

await check("the laptop (device 'stage') votes and taps, but is never ranked, never a player, never 'following', never waited for, never last", () => {
  const r = mk(); r.toLobby(); const [a] = r.phones(1);
  r.answer(STAGE_DEVICE, "promise", "move");
  eq([r.view().ask.total, r.view().ask.options[0].n, r.view().ask.waiting, r.view().following, r.view().players, r.view().top], [1, 1, 1, 1, 0, []]);
  r.startRun(); r.open("join", 5000); r.answer(STAGE_DEVICE, "join", "in"); eq([r.view().ask.total, r.view().ask.who], [1, []], "it counts, it has no light of its own");
  r.open("push", 8000); r.tap(STAGE_DEVICE, 10); r.wait(100); r.tap(a, 5);
  eq([r.view().taps, r.view().top.map((x) => x.name), r.me(a).of], [15, ["Mom"], 1]);
  eq([r.me(STAGE_DEVICE).lines.map((l) => l.label), r.me(STAGE_DEVICE).points, r.me(STAGE_DEVICE).rank], [["GOAL", "JOINED", "TAPS"], 9, null], "its own receipt, for a show without phones");
  const s = mk(); s.startRun(); s.open("fake", 5000); s.answer(STAGE_DEVICE, "fake", "real"); s.close("fake"); s.last("dark"); s.last("lit");
  eq([s.view().crowd, s.view().moment.on, s.me(STAGE_DEVICE).moment.you, s.me(STAGE_DEVICE).penalty], ["none", false, false, null]);
});

await check("the lead: a question can be read before it can be answered; its time starts when it goes live; a tap a blink early still counts", () => {
  const r = mk(); r.startRun(); const [a, b] = r.phones(2);
  r.open("fake", 8000, 1500);
  const t = r.t(), q = r.view().ask;
  eq([q.live, q.lead, q.left, q.openedAt, q.liveAt, q.closesAt], [false, 1500, 8000, t, t + 1500, t + 9500]);
  eq(r.answer(a, "fake", "fake").ok, false, "greyed out");
  r.wait(1500 - EARLY_MS - 1); eq(r.answer(a, "fake", "fake").ok, false);
  r.wait(1); eq(r.answer(a, "fake", "fake").ok, true, "its clock runs a little ahead");
  r.wait(EARLY_MS); eq([r.view().ask.live, r.view().ask.lead, r.view().ask.left], [true, 0, 8000]);
  r.wait(8000 + GRACE_MS); eq(r.answer(b, "fake", "fake").ok, true);
  const s = mk(); s.startRun(); const [c] = s.phones(1); s.open("push", 5000, 1000); s.wait(400); s.hold("push"); s.wait(60000);
  eq([s.view().ask.lead, s.view().ask.left, s.view().ask.live], [600, 5000, false], "paused in the lead");
  s.resume("push"); eq([s.view().ask.lead, s.view().ask.left, s.tap(c, 3).ok], [600, 5000, false]); s.wait(600); eq([s.view().ask.live, s.tap(c, 3).ok, s.view().ask.left], [true, true, 5000]);
});

await check("the time: 'left' counts down; an answer just after it still counts (it was on its way), a later one doesn't; the question stays until it is closed", () => {
  const r = mk(); r.startRun(); const [a, b, c] = r.phones(3);
  assert(r.open("fake", 9000));
  eq([r.view().ask.left, r.view().ask.closesAt, r.view().ask.openedAt], [9000, r.t() + 9000, r.t()]);
  r.wait(4000); eq(r.view().ask.left, 5000); eq(r.answer(a, "fake", "fake").ok, true);
  r.wait(5000 + GRACE_MS); eq(r.view().ask.left, 0); eq(r.answer(b, "fake", "real").ok, true, "in the grace");
  r.wait(1); eq(r.answer(c, "fake", "real").ok, false, "too late");
  eq(r.view().ask.id, "fake", "open until the stage closes it");
  eq(r.close("fake").total, 2);
});

await check("P: hold freezes the time (no deadline meanwhile), resume goes on with what was left; taps in a pause don't count", () => {
  const r = mk(); r.startRun(); const [a] = r.phones(1);
  r.open("push", 8000); r.tap(a, 5); r.wait(3000);
  eq(r.hold("fake"), false, "another question"); eq(r.hold("push"), true); eq(r.hold("push"), false, "already");
  r.wait(60000);
  eq([r.view().ask.held, r.view().ask.left, r.view().ask.closesAt], [true, 5000, null]);
  eq(r.tap(a, 5), { ok: false, n: 0 });
  eq(r.resume("push"), true); eq(r.resume("push"), false);
  eq([r.view().ask.held, r.view().ask.left, r.view().ask.closesAt], [false, 5000, r.t() + 5000]);
  eq(r.tap(a, 5).ok, true); eq(r.me(a).taps, 10);
  r.wait(2000); eq(r.close("push").seconds, 5, "3 s before the pause, 2 after: the pause is not in it");
  r.open("penalty", 10000); r.wait(2000); r.hold(); r.wait(99999);
  eq(r.answer(a, "penalty", "o1").ok, true, "an answer in a pause is an answer");
});

await check(`taps: 1-${TAP_MAX} a call, at most ${TAP_RATE} in any second per device; points = 10 x taps / 25, at least 1, at most 10`, () => {
  const r = mk(); r.startRun(); const [a, b] = r.phones(2);
  eq(r.tap(a, 3).ok, false, "not asked yet");
  r.open("push", 8500);
  eq([r.view().ask.kind, r.view().ask.options, r.view().ask.level, r.view().ask.target, r.view().ask.full, r.view().ask.ready], ["taps", [], 0, 36, false, false]);
  for (const bad of [0, -3, "x", NaN, null]) eq(r.tap(a, bad).ok, false, String(bad));
  eq(r.tap(a, 500), { ok: true, n: TAP_RATE }, "never more than the rate");
  eq(r.tap(a, 1), { ok: true, n: 0 }, "the rest of the second is ignored");
  eq(r.tap(b, 1).n, 1, "another phone has a second of its own");
  eq(r.me(b).points, 1, "one tap is a point");
  r.wait(999); eq(r.tap(a, 1).n, 0); r.wait(1); eq(r.tap(a, 10).n, 10);
  eq([r.me(a).taps, r.me(a).points, line(r.me(a), "TAPS")], [25, 10, ["25", 10]]);
  eq([r.view().taps, r.view().ask.total, r.view().ask.waiting, r.view().ask.level], [26, 26, 0, 0.722], "26 of 36");
  for (let i = 0; i < 10; i++) { r.wait(700); r.tap(a, 10); if (r.view().ask.left > 0) r.tap(b, 10); }
  eq([r.me(a).points, r.view().ask.level], [10, 1], "10 points at most, level 1 at most");
});

await check("\"get him moving\" can fail: target = 18 x half the phones here, at least two, fixed as it opens; no help from the clock; made | short | none", () => {
  const go = (n, taps) => { const r = mk(); r.startRun(); const p = r.phones(n); r.open("push", 8000, 500); r.wait(500); for (let i = 0; i < taps; i++) { r.wait(i % p.length ? 0 : 200); r.tap(p[i % p.length] || STAGE_DEVICE, 1); } return r; };
  eq([1, 2, 4, 5, 12, 30].map((n) => go(n, 0).view().ask.target), [36, 36, 36, 54, 108, 270]);
  const r = go(6, 53); r.wait(60); r.phones(12); eq([r.view().ask.target, r.view().ask.full, r.view().ask.level], [54, false, 0.981], "who comes later doesn't raise it");
  r.wait(7000); eq(r.view().ask.level, 0.981, "time alone doesn't move it");
  const s = go(6, 54); eq([s.view().ask.full, s.view().ask.level, s.view().ask.ready], [true, 1, false], "full, but the film isn't ready: hold");
  eq([s.ready("fake"), s.ready("push"), s.ready("push")], [false, true, true]); eq([s.view().ask.full, s.view().ask.ready], [true, true]);
  const made = s.close("push"); eq([made.outcome, made.total, made.target, made.people, made.seconds], ["made", 54, 54, 6, 1.8]);
  const short = go(6, 20).close("push"); eq([short.outcome, short.total, short.counts, short.pct], ["short", 20, { taps: 20 }, {}]);
  const none = go(6, 0).close("push"); eq([none.outcome, none.total, none.people], ["none", 0, 0]);
  const x = mk(); x.startRun(); x.open("push", 8000); for (let i = 0; i < 3; i++) { x.tap(STAGE_DEVICE, 15); x.wait(1000); } eq([x.view().ask.full, x.close("push").outcome], [true, "made"], "a laptop alone can");
});

await check("join and cheer: who, in the order they came, while it is open and in the result; a reaction changed stays where it was", () => {
  const r = mk(); r.startRun(); const p = r.phones(3, ["Grandma", "Grandma", "Zach"]);
  r.open("join", 5000); for (const i of [1, 2]) { r.wait(40); r.answer(p[i], "join", "in"); }
  eq(r.view().ask.who, [{ name: "Grandma 2", key: "grandma", option: "in" }, { name: "Zach", key: "zach", option: "in" }]);
  eq([r.view().ask.options[0].n, r.view().ask.waiting, line(r.me(p[1]), "JOINED")], [2, 1, ["The group", 5]]);
  eq(r.close("join").who.length, 2);
  r.open("cheer", 6000); eq([r.view().ask.react, r.view().ask.options.map((o) => o.text)], [true, copy.room.questions.cheer.options.map((o) => o.text)]);
  r.wait(10); r.answer(p[0], "cheer", "fire"); r.wait(10); r.answer(p[2], "cheer", "heart"); r.wait(10); r.answer(p[0], "cheer", "strong");
  eq([r.view().ask.who.map((w) => w.option), r.view().ask.options.map((o) => o.n)], [["strong", "heart"], [1, 0, 0, 0, 1]]);
  eq([r.close("cheer").who.map((w) => w.name), line(r.me(p[0]), "REACTED")], [["Grandma", "Zach"], ["💪", 5]]);
});

await check("real or fake, the ballot: while they are open the split is nobody's to see, only how many answered; the bonus lands when it closes; percentages add up to 100", () => {
  const r = mk(); r.startRun(); const p = r.phones(8);
  r.open("fake", 9000);
  eq(r.view().ask.photo, "fake");
  const blank = JSON.stringify(r.view().ask.options);
  p.forEach((d, i) => r.answer(d, "fake", i < 7 ? "fake" : "real"));
  eq(JSON.stringify(r.view().ask.options), blank, "the options look the same before and after eight answers");
  eq(r.view().ask.options.map((o) => o.n), [null, null]); eq([r.view().ask.total, r.view().ask.waiting, r.view().ask.who], [8, 0, undefined]);
  assert(!/correct|bonus|pct|counts/.test(JSON.stringify([r.view(), r.me(p[0])])), "no hint in the view or the receipt");
  eq([r.me(p[0]).points, r.me(p[7]).points], [5, 5], "the same for both, so far");
  const res = r.close("fake");
  eq(res, { outcome: "fake", total: 8, counts: { real: 1, fake: 7 }, pct: { real: 12, fake: 88 }, correct: "fake" });
  eq([line(r.me(p[0]), "REAL OR FAKE"), line(r.me(p[7]), "REAL OR FAKE")], [["Fake", 15], ["Real", 5]]);
  r.open("penalty", 9000); p.forEach((d, i) => r.answer(d, "penalty", "o" + (i % 3)));
  eq([r.view().ask.options.map((o) => o.n), r.view().ask.total], [[null, null, null, null], 8]);
  eq(r.close("penalty").counts, { o0: 3, o1: 3, o2: 2, o3: 0 });
  const s = mk(); s.startRun(); const [a, b, c] = s.phones(3); s.open("fake", 9000);
  s.answer(a, "fake", "real"); s.wait(100); s.answer(b, "fake", "fake");
  eq([s.close("fake").outcome, s.view().results.fake.tied], ["tie", true], "one each: the room is split");
  s.open("fake", 9000); eq(s.me(a).lines, [], "asked again: from the start"); eq(s.close("fake").outcome, "none"); eq(s.me(c).rank, null);
});

await check("the ballot can't end in a tie: of two leaders, the one that got to its number first wins; nobody: none", () => {
  const r = mk(); r.startRun(); const p = r.phones(6);
  r.open("penalty", 10000);
  eq(r.view().ask.options.map((o) => o.key), ["o0", "o1", "o2", "o3"]);
  const at = (d, k) => { r.wait(100); r.answer(d, "penalty", k); };
  at(p[0], "o0"); at(p[1], "o3"); at(p[2], "o3"); at(p[3], "o0"); at(p[4], "o1");
  const res = r.close("penalty");
  eq([res.outcome, res.tied, res.counts, res.total], ["o3", true, { o0: 2, o1: 1, o2: 0, o3: 2 }, 5], "o3 had two before o0 did");
  eq(line(r.me(p[1]), "BALLOT"), [copy.room.questions.penalty.short[3], 5]);
  r.open("penalty", 10000); eq(r.close("penalty").outcome, "none");
  r.open("penalty", 10000); at(p[0], "o2"); eq([r.close("penalty").outcome, r.view().results.penalty.tied], ["o2", undefined]);
});

await check("the app's reactions and comments are the room's number: nobody's points, nobody's line", () => {
  const r = mk(); r.startRun(); const [a] = r.phones(1);
  eq([r.count("reaction"), r.count("reaction"), r.count("comment"), r.count("post")], [true, true, true, false]);
  eq([r.view().reactions, r.view().comments, r.view().players, r.me(a).points, r.me(a).lines], [2, 1, 0, 0, []]);
});

await check(`the ranking: most points first, equal points to whoever got there first; neighbours ahead and behind; the board shows ${TOP_MAX} at most`, () => {
  const r = mk(); r.startRun(); const p = r.phones(12);
  r.open("fake", 9000);
  for (const i of [2, 0, 1]) { r.wait(50); r.answer(p[i], "fake", i === 1 ? "real" : "fake"); }
  eq(r.view().top.map((x) => x.name), ["Grandma", "Mom", "Dad"], "5 each: in the order they answered");
  r.close("fake");
  eq(r.view().top, [{ name: "Grandma", key: "grandma", points: 15, rank: 1 }, { name: "Mom", key: "mom", points: 15, rank: 2 }, { name: "Dad", key: "dad", points: 5, rank: 3 }], "equal after the bonus too: whoever said it first");
  eq([r.me(p[0]).rank, r.me(p[0]).of, r.me(p[0]).ahead, r.me(p[0]).behind], [2, 3, { name: "Grandma", points: 15 }, { name: "Dad", points: 5 }]);
  eq([r.me(p[2]).ahead, r.me(p[1]).behind, r.me(p[5]).rank, r.me(p[5]).ahead], [null, null, null, null]);
  r.open("cheer", 9000); for (let i = 3; i < 12; i++) r.answer(p[i], "cheer", "fire");
  eq([r.view().top.length, r.view().players], [TOP_MAX, 12]);
  r.gone(p[2]); eq(r.view().top[0].name, "Grandma", "left early, still on the board");
});

await check("last place: dark picks the lowest, only its phone is told, and only when the light comes on; reset keeps the real numbers; null is the end of it", () => {
  const { r, p } = ladder(7), low = p[6], pts = r.me(low).points;
  eq([r.view().crowd, r.view().players, r.view().moment], ["full", 7, null]);
  const n = r.changes();
  eq(r.last("dark"), true); eq(r.view().moment, { id: "last", stage: "dark", on: true });
  for (const d of p) eq([r.me(d).moment, r.me(d).penalty], [{ id: "last", stage: "dark", you: false }, null], "dark: not even that phone knows");
  eq(r.last("dark"), true); eq(r.changes(), n + 1, "asked twice, told once");
  r.last("lit");
  for (const d of p) eq([r.me(d).moment.you, r.me(d).penalty], d === low ? [true, copy.room.lastPlaceTask] : [false, null]);
  r.last("reset"); eq([r.view().moment, r.me(low).moment.you, r.me(low).points], [{ id: "last", stage: "reset", on: true }, true, pts]);
  eq(r.last(null), true); eq([r.view().moment, r.me(low).moment, r.me(low).penalty], [null, null, copy.room.lastPlaceTask], "the receipt still says it");
  eq([r.last("soon"), r.view().moment], [false, null]);
  r.finish(); eq(r.me(low).penalty, copy.room.lastPlaceTask);
  r.startRun(); eq([r.me(low).penalty, r.view().moment], [null, null], "a new run is a new start");
});

await check("nobody else's stream gives last place away: not the room's, not the board, not the phone just ahead of it", () => {
  for (const n of [5, 6, 9]) {
    const { r, p } = ladder(n), low = r.me(p[n - 1]).name, before = JSON.stringify(r.view());
    for (const stage of [undefined, "dark", "lit", "reset"]) {
      if (stage) r.last(stage);
      const v = r.view();
      assert(!JSON.stringify(v).includes(`"${low}"`), `${n} phones, ${stage}: the room's view names ${low}`);
      eq(v.top.length, Math.min(TOP_MAX, n - 1));
      for (const d of p.slice(0, -1)) assert(!JSON.stringify(r.me(d)).includes(`"${low}"`), `${n} phones, ${stage}: ${r.me(d).name}'s view names ${low}`);
      eq(r.me(p[n - 2]).behind, null);
    }
    eq(JSON.stringify({ ...r.view(), moment: null }), before, "and nothing else in the view moved");
  }
});

await check("a tie for last place: whoever got to those points later; a late answer alone doesn't make it", () => {
  const r = mk(); r.startRun(); const p = r.phones(6); r.open("push", 9000); r.close("push"); r.open("cheer", 9000);
  for (const i of [3, 0, 5, 1, 4, 2]) { r.wait(50); r.answer(p[i], "cheer", "heart"); }
  r.close("cheer"); r.last("dark"); r.last("lit"); eq(p.filter((d) => r.me(d).moment.you), [p[2]], "5 points each, p2 was the last to get them");
  const s = mk(); s.startRun(); const q = s.phones(5); s.open("fake", 9000);
  q.forEach((d, i) => { s.wait(50); s.answer(d, "fake", i === 1 ? "real" : "fake"); });
  s.close("fake"); s.last("dark"); s.last("lit"); eq(q.filter((d) => s.me(d).moment.you), [q[1]], "the points decide first");
});

await check("latecomers can't be last: who came after the tapping began is passed over, however few points it has", () => {
  const r = mk(); r.startRun(); const p = r.phones(6); r.open("push", 9000, 500); r.wait(600);
  for (const d of p) r.tap(d, 5);
  r.wait(10); r.seen("late", { key: "zach", name: "Zach" }); r.tap("late", 1); r.close("push");
  eq([r.me("late").rank, r.me("late").of], [7, 7]);
  r.last("dark"); r.last("lit");
  eq([r.me("late").moment.you, p.filter((d) => r.me(d).moment.you)], [false, [p[5]]]);
  const s = mk(); s.startRun(); s.open("push", 9000); s.close("push"); s.wait(10); const q = s.phones(8); s.open("fake", 9000); for (const d of q) s.answer(d, "fake", "real"); s.close("fake");
  eq([s.view().players, s.view().crowd], [8, "few"], "everybody came late: nobody can be last, so no last place");
});

await check("fewer than five players, or the rule switched off: no last place; a phone that only promised doesn't make five", () => {
  const { r, p } = ladder(4); eq(r.view().crowd, "few");
  r.seen("x", { key: "zach", name: "Zach" }); eq([r.view().crowd, r.view().top.length], ["few", 4], "here, but it hasn't played");
  r.last("dark"); r.last("lit"); eq([r.view().moment.on, p.some((d) => r.me(d).moment.you)], [false, false]);
  eq(r.me(p[2]).behind.name, r.me(p[3]).name, "nothing to hide: the neighbour is named");
  const off = ladder(6, mk({ ...roomSetup(copy, family), lastPlace: { on: false, min: 5, task: "x" } })); off.r.last("dark"); off.r.last("lit");
  eq([off.r.view().crowd, off.r.view().moment.on, off.r.view().top.length], ["few", false, 5]);
});

await check("a phone that left or is locked can't light up: not before it is dark, and not between dark and lit (then the next one up)", () => {
  const a = ladder(8); a.r.gone(a.p[7]); a.r.up(a.p[6], false); a.r.last("dark"); a.r.last("lit");
  eq(a.p.filter((d) => a.r.me(d).moment.you), [a.p[5]], "one left, one is in a pocket");
  a.r.up(a.p[6], true); eq(a.r.me(a.p[6]).moment.you, false, "too late for it");
  const b = ladder(8); b.r.last("dark"); b.r.gone(b.p[7]); eq(b.r.view().crowd, "full"); b.r.last("lit");
  eq([b.r.view().moment.on, b.p.filter((d) => b.r.me(d).moment.you), b.r.me(b.p[7]).penalty], [true, [b.p[6]], null], "it left in the dark");
  const c = ladder(5); c.r.last("dark"); c.r.gone(c.p[4]); eq(c.r.view().crowd, "full", "four left, but the lights are out already"); c.r.last("lit"); eq(c.r.me(c.p[3]).moment.you, true);
  const d = ladder(5); d.r.last("dark"); for (const x of d.p) d.r.up(x, false); d.r.last("lit"); eq([d.r.view().moment.on, d.p.some((x) => d.r.me(x).penalty)], [false, false], "nobody to light");
  const e = ladder(5); e.r.gone(e.p[4]); eq(e.r.view().crowd, "few", "four are here"); e.r.seen(e.p[4], { key: "joe", name: "Joe" }); eq(e.r.view().crowd, "full", "and it is back");
  e.r.last("dark"); e.r.last("lit"); e.r.gone(e.p[4]); e.r.seen(e.p[4], { key: "joe", name: "Joe" }); eq(e.r.me(e.p[4]).moment.you, true, "a blink of the Wi-Fi doesn't end it");
});

await check("last place without dark (the presenter skipped ahead): it chooses when it is lit; \"reset\" alone chooses nobody", () => {
  const a = ladder(5); a.r.last("lit"); eq([a.r.view().moment.on, a.r.me(a.p[4]).moment.you], [true, true]);
  const b = ladder(5); b.r.last("reset"); eq([b.r.view().moment, b.p.some((d) => b.r.me(d).moment.you)], [{ id: "last", stage: "reset", on: false }, false]);
});

await check("changing an answer moves neither the points nor the time they were earned; a late right answer ranks behind an early one", () => {
  const r = mk(); r.startRun(); const [a, b] = r.phones(2); r.open("fake", 9000);
  r.answer(a, "fake", "real"); r.wait(10); r.answer(b, "fake", "fake"); r.wait(10); r.answer(a, "fake", "fake");
  eq(r.view().top.map((x) => x.name), ["Mom", "Dad"], "Mom's 5 points came first");
  r.close("fake"); eq(r.view().top.map((x) => x.name), ["Dad", "Mom"], "Dad was right first");
});

await check("one question at a time: opening the next closes the one before (with its result); opening the open one only moves its time", () => {
  const r = mk(); r.toLobby(); const [a] = r.phones(1); r.answer(a, "promise", "sleep"); r.startRun();
  r.open("push", 5000);
  eq([r.view().ask.id, r.view().results.promise.outcome], ["push", "sleep"]);
  r.tap(a, 5); r.wait(1000); r.open("push", 9000); eq([r.view().ask.left, r.me(a).taps], [9000, 5], "the taps stay");
  eq(r.open("nope", 1000), false); eq(r.view().ask.id, "push");
});

await check("a run keeps the promises and clears the rest; the lobby clears it all and asks for a promise again", () => {
  const r = mk(); r.toLobby(); const [a, b, c] = r.phones(3);
  r.answer(a, "promise", "move"); r.wait(5); r.answer(b, "promise", "move"); r.count("reaction"); r.gone(b);
  r.toLobby(); eq(r.view().ask.total, 2, "the lobby again (a reloaded stage page): nothing is lost");
  r.startRun();
  let v = r.view();
  eq([v.run, v.phase, v.ask.id, v.ask.total, v.players, v.reactions], [1, "run", "promise", 2, 0, 0], "still open: the stage closes it as the film begins");
  eq(r.me(b).name, "Dad", "it promised and left: the promise is still on the wall, and it is still Dad");
  r.close("promise"); r.open("fake", 1000); r.answer(c, "fake", "fake"); r.close("fake"); r.open("push", 1000); r.tap(a, 9); r.count("comment");
  r.startRun(); v = r.view();
  eq([v.run, Object.keys(v.results), v.ask, v.taps, v.comments, v.players, v.results.promise.total], [2, ["promise"], null, 0, 0, 0, 2], "Play again: the promises stand, the rest is new");
  eq(r.me(c).lines, []);
  r.finish(); eq(r.view().phase, "over");
  r.toLobby(); v = r.view();
  eq([v.phase, v.ask.id, v.ask.total, v.results, v.players, v.run, v.following], ["lobby", "promise", 0, {}, 0, 2, 2]);
  eq([r.me(a).name, r.me(b).name], ["Mom", null], "the phones that are here stay; the one that left is forgotten");
  r.answer(a, "promise", "read"); r.toLobby({ fresh: true }); eq(r.view().ask.total, 0, "fresh: cleared even in the lobby");
  r.open("push", 500); r.tap(a, 3); r.toLobby(); eq([r.view().ask.id, r.view().taps], ["promise", 0], "something was tried out in the lobby: cleared");
});

await check("over: an open question closes, the score stands (the receipts are printed)", () => {
  const r = mk(); r.startRun(); const [a] = r.phones(1); r.open("penalty", 5000); r.answer(a, "penalty", "o2"); r.finish();
  eq([r.view().ask, r.view().results.penalty.outcome, r.count("reaction"), r.me(a).points], [null, "o2", false, 5]);
});

await check("on(): told after every change, not when nothing changed; a listener that throws hurts nobody; off() stops it", () => {
  const r = mk(); r.toLobby(); let n = 0;
  const off = r.on(() => { n++; }); r.on(() => { throw new Error("boom"); });
  r.seen("a", { key: "mom", name: "Mom" }); r.answer("a", "promise", "read"); r.answer("a", "promise", "read"); r.answer("a", "promise", "nope");
  eq(n, 2); r.up("a", false); eq(n, 2, "who has their phone in front is nobody's news"); r.wake(); eq(n, 3, "the question went live: everybody hears it"); off(); r.gone("a"); eq(n, 3);
});

await check("configure: an edited script shows at once; a question that is gone closes", () => {
  const r = mk(); r.toLobby(); const s = roomSetup(copy, family);
  r.configure({ questions: { ...s.questions, promise: { ...s.questions.promise, title: "New words" } } });
  eq([r.view().ask.title, r.view().ask.id], ["New words", "promise"]);
  r.configure({ questions: { fake: s.questions.fake } }); eq(r.view().ask, null);
});

await check("a whole show, 14 phones and the laptop: the numbers on the board are the sums of the receipts, and there is one last place", () => {
  const r = mk(); r.toLobby(); const p = r.phones(14);
  p.slice(0, 12).forEach((d, i) => { r.wait(300); r.answer(d, "promise", ["move", "read", "read", "call"][i % 4]); });
  r.answer(STAGE_DEVICE, "promise", "read"); r.startRun(); r.wait(3200);
  eq([r.close("promise").outcome, r.view().results.promise.total], ["read", 13]);
  r.open("join", 6000); p.slice(0, 11).forEach((d) => { r.wait(90); r.answer(d, "join", "in"); }); r.close("join");
  r.open("push", 8500, 900); r.wait(900); for (let s = 0; s < 8; s++) { p.slice(0, 10).forEach((d, i) => r.tap(d, 1 + (i % 5))); r.wait(1000); } r.ready("push"); eq(r.close("push").outcome, "made");
  r.open("cheer", 6000); p.slice(0, 9).forEach((d, i) => { r.wait(60); r.answer(d, "cheer", ["heart", "fire", "clap"][i % 3]); }); r.close("cheer");
  r.open("fake", 9000); p.slice(0, 13).forEach((d, i) => { r.wait(100); r.answer(d, "fake", i % 3 ? "fake" : "real"); }); r.close("fake");
  r.open("penalty", 10000); p.forEach((d, i) => { r.wait(100); r.answer(d, "penalty", "o" + [3, 3, 1, 3, 0][i % 5]); });
  eq(r.close("penalty").outcome, "o3");
  eq(r.view().crowd, "full"); r.last("dark"); r.last("lit"); r.last("reset");
  const v = r.view(), mes = p.map((d) => r.me(d));
  for (const m of mes) { eq(m.total, m.lines.reduce((s, l) => s + l.points, 0), m.name); eq(m.points, m.total); eq(m.of, 14); assert(m.lines.every((l) => l.id && l.label && l.value && Number.isInteger(l.points))); }
  eq(mes.map((m) => m.rank).sort((a, b) => a - b), Array.from({ length: 14 }, (_, i) => i + 1), "ranks 1 to 14, each once");
  eq(mes.filter((m) => m.moment.you).map((m) => m.rank), [14]); eq(mes.filter((m) => m.penalty).length, 1);
  eq(v.top[0].points, Math.max(...mes.map((m) => m.points)));
  eq(mes[3].lines.map((l) => l.label), ["GOAL", "JOINED", "TAPS", "REACTED", "REAL OR FAKE", "BALLOT"], "the receipt's order");
  assert(JSON.stringify(v).length < 6000, "small enough to send eight times a second: " + JSON.stringify(v).length);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
