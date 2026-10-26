// The game's rules and the helpers behind the screens, checked without a database.
// Run with: node tests/logic.test.mjs   (also part of npm test)
process.env.TZ = "America/Los_Angeles"; // a zone with daylight-saving changes, to catch day-counting mistakes
import { createClient } from "./harness.mjs";

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String(e && e.message || e).split("\n").slice(0, 3).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

let clock = Date.UTC(2026, 9, 26, 19, 0, 0); // Mon 26 Oct 2026, noon in Los Angeles (week 44)
const c = createClient({ uid: "me", fs: null, now: () => clock });
const ev = (code) => c.ev(code);
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime(); // local time

console.log("weeks");
check("ISO week numbers, including the awkward ends of the year", () => {
  const wk = (y, m, d) => ev(`isoWeekKey(new Date(${y}, ${m - 1}, ${d}, 12))`);
  eq(wk(2026, 1, 1), "2026-W01");
  eq(wk(2025, 12, 29), "2026-W01");
  eq(wk(2027, 1, 1), "2026-W53");
  eq(wk(2027, 1, 3), "2026-W53");
  eq(wk(2027, 1, 4), "2027-W01");
  eq(wk(2024, 12, 30), "2025-W01");
  eq(wk(2020, 12, 31), "2020-W53");
  eq(wk(2026, 10, 25), "2026-W43"); // a Sunday ends the week
  eq(wk(2026, 10, 26), "2026-W44"); // and Monday starts the next
});
check("week labels show the Monday that week starts on", () => {
  const lab = (k) => ev(`weekLabel(${JSON.stringify(k)})`);
  assert(/Oct/.test(lab("2026-W43")) && /19/.test(lab("2026-W43")), lab("2026-W43"));
  assert(/Jan/.test(lab("2027-W01")) && /\b4\b/.test(lab("2027-W01")), "2027-W01 starts Jan 4: " + lab("2027-W01"));
  assert(/Dec/.test(lab("2026-W01")) && /29/.test(lab("2026-W01")), "2026-W01 starts Dec 29: " + lab("2026-W01"));
  assert(/Dec/.test(lab("2026-W53")) && /28/.test(lab("2026-W53")), "2026-W53 starts Dec 28: " + lab("2026-W53"));
  eq(lab("overall"), "All time");
  eq(lab("2026-W44"), "This week");
});
check("an app left open over Monday starts the new week", () => {
  clock = at(2026, 10, 25, 23); // Sunday evening
  ev("THIS_WEEK = isoWeekKey(new Date()); S.periodSel = THIS_WEEK");
  eq(ev("THIS_WEEK"), "2026-W43");
  clock = at(2026, 10, 26, 0) + 5 * 60000; // five minutes past midnight
  ev("checkWeekRollover()");
  eq(ev("THIS_WEEK"), "2026-W44");
  eq(ev("S.periodSel"), "2026-W44");
  clock = Date.UTC(2026, 9, 26, 19);
});
check("the countdown to the end of the week", () => {
  clock = at(2026, 10, 25, 12); // Sunday noon: 12 hours to go
  eq(ev("clockText()"), "12h 0m");
  clock = at(2026, 10, 26, 12); // Monday noon: 6 days 12 hours
  eq(ev("clockText()"), "6d 13h"); // one of those days is 25 hours long: the clocks go back on Sunday
  clock = Date.UTC(2026, 9, 26, 19);
});

console.log("scores, ranks and last place");
const members = { a: { name: "Ann" }, b: { name: "Bea" }, c: { name: "Cal" }, d: { name: "Dee" } };
function setup(entries, extra = {}) {
  ev(`S.pid = "a"; S.party = { code: "ABCDE", name: "T", ownerId: "a", customTasks: [], punishmentPool: [], mode: "personal" }; S.members = ${JSON.stringify(members)};
      S.log = ${JSON.stringify(entries.map((e, i) => ({ id: "e" + i, memberId: e[0], points: e[1], weekKey: e[2] || "2026-W44", ts: e[3] || clock - i * 1000, category: e[4] || "Study", photo: "data:image/jpeg;base64,AA", taskId: "t", taskName: "x" })))};
      S.flags = ${JSON.stringify(extra.flags || {})}; S.punishments = ${JSON.stringify(extra.punishments || {})}; S.reactions = {}; S.comments = {}; S.seasons = {}; _memo = {}; _runCache = null; _questCache = {};`);
}
check("ties share a rank and the next rank is skipped", () => {
  setup([["a", 30], ["b", 20], ["c", 20], ["d", 5]]);
  eq(ev(`ranked(THIS_WEEK).map((r) => r.id + r.rank).join(" ")`), "a1 b2 c2 d4");
});
check("voided posts don't count", () => {
  setup([["a", 30], ["b", 20]], { flags: { e0: { a: 1 } } });
  eq(ev(`scoreFor("a", THIS_WEEK)`), 0);
  eq(ev(`ranked(THIS_WEEK)[0].id`), "b");
});
check("last place is the lowest scorer, and a tie for last is settled the same way every time", () => {
  setup([["a", 30], ["b", 20], ["c", 5], ["d", 5]]);
  const first = ev(`lowScorer(THIS_WEEK).id`);
  assert(["c", "d"].includes(first));
  for (let i = 0; i < 5; i++) eq(ev(`lowScorer(THIS_WEEK).id`), first);
  eq(ev(`lowScorer(THIS_WEEK).drawn`), true);
  setup([["a", 30], ["b", 20], ["c", 10], ["d", 5]]);
  eq(ev(`lowScorer(THIS_WEEK).id`), "d");
  setup([]);
  eq(ev(`lowScorer(THIS_WEEK)`), null);
});
check("a member who hasn't posted is in last place once anyone has points", () => {
  setup([["a", 30]]);
  assert(["b", "c", "d"].includes(ev(`lowScorer(THIS_WEEK).id`)));
});
check("weeks won only counts finished weeks", () => {
  setup([["a", 30, "2026-W43"], ["b", 20, "2026-W43"], ["b", 10, "2026-W44"]]);
  eq(ev(`weeksWon("a")`), 1);
  eq(ev(`weeksWon("b")`), 0);
});
check("rank movement compares with 24 hours ago", () => {
  setup([["a", 30, "2026-W44", clock - 3 * 86400000], ["b", 20, "2026-W44", clock - 2 * 86400000], ["b", 20, "2026-W44", clock - 1000]]);
  const moves = ev(`rankMoves(THIS_WEEK)`);
  eq(moves.b, 1); eq(moves.a, -1);
});

console.log("streaks");
check("a streak counts consecutive days, today or yesterday", () => {
  clock = at(2026, 10, 26, 15);
  setup([["a", 5, "2026-W44", at(2026, 10, 26, 9)], ["a", 5, "2026-W43", at(2026, 10, 25, 9)], ["a", 5, "2026-W43", at(2026, 10, 24, 9)], ["a", 5, "2026-W43", at(2026, 10, 22, 9)]]);
  eq(ev(`streakFor("a")`), 3);
  setup([["a", 5, "2026-W43", at(2026, 10, 25, 9)], ["a", 5, "2026-W43", at(2026, 10, 24, 9)]]); // not yet today, still alive
  eq(ev(`streakFor("a")`), 2);
  setup([["a", 5, "2026-W43", at(2026, 10, 23, 9)]]); // missed yesterday
  eq(ev(`streakFor("a")`), 0);
});
check("streaks run through a daylight-saving change", () => {
  clock = at(2026, 11, 4, 15);
  const days = [4, 3, 2, 1].map((d) => ["a", 5, "2026-W44", at(2026, 11, d, 9)]).concat([[ "a", 5, "2026-W43", at(2026, 10, 31, 9) ]]);
  setup(days); // clocks go back on 1 November
  eq(ev(`streakFor("a")`), 5);
  clock = at(2026, 3, 11, 15);
  setup([11, 10, 9, 8, 7].map((d) => ["a", 5, "2026-W10", at(2026, 3, d, 9)])); // clocks go forward on 8 March
  eq(ev(`streakFor("a")`), 5);
});
check("the longest streak of a season is counted by calendar days, across a daylight-saving change", () => {
  clock = at(2026, 11, 10, 15);
  setup([29, 30, 31].map((d) => ["a", 5, "2026-W44", at(2026, 10, d, 9)]).concat([1, 2, 3, 4].map((d) => ["a", 5, "2026-W44", at(2026, 11, d, 9)])).concat([[ "a", 5, "2026-W45", at(2026, 11, 7, 9) ]]));
  eq(ev(`longestStreakInSeason("a", ${at(2026, 10, 25, 0)}, ${at(2026, 11, 9, 23)})`), 7);
  setup([[ "a", 5, "2026-W44", at(2026, 10, 30, 9) ], [ "a", 5, "2026-W44", at(2026, 11, 2, 9) ]]);
  eq(ev(`longestStreakInSeason("a", ${at(2026, 10, 25, 0)}, ${at(2026, 11, 9, 23)})`), 1);
});

console.log("limits on how often a task can be posted");
check("per day, per week and cooldown limits", () => {
  clock = at(2026, 10, 28, 15); // Wednesday
  const task = (freq) => ({ id: "t", name: "x", points: 5, cat: "c", freq });
  const logAt = (ts, wk = "2026-W44") => [["a", 5, wk, ts]];
  setup(logAt(at(2026, 10, 28, 9)).map((e) => e)); ev(`S.log.forEach((e) => (e.taskId = "t"))`);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 2 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "week", limit: 1 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "cooldown", hours: 24 }))})`), true);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "cooldown", hours: 3 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task(null))})`), false);
  eq(ev(`freqCapReached("b", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  setup(logAt(at(2026, 10, 27, 9))); ev(`S.log.forEach((e) => (e.taskId = "t"))`); // yesterday
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "week", limit: 1 }))})`), true);
  setup([["a", 5, "2026-W44", at(2026, 10, 28, 9)]]); ev(`S.log.forEach((e) => (e.taskId = "t")); S.flags = { e0: { a: 1 } }`); // voided
  eq(ev(`freqCapReached("a", ${JSON.stringify(task({ type: "day", limit: 1 }))})`), false);
  clock = Date.UTC(2026, 9, 26, 19);
});

console.log("the penalty vote");
check("nominations are grouped by what they say, ignoring case and spacing", () => {
  const v = { nominations: { a: { text: "Do the dishes" }, b: { text: "  do  THE dishes " }, c: { text: "Plan a hike" } } };
  setup([]);
  const opts = ev(`voteOptions(${JSON.stringify(v)})`);
  eq(opts.length, 2);
  eq(opts.find((o) => /dishes/i.test(o.text)).by.sort(), ["a", "b"]);
});
check("voting needs two different nominations and at least half the party", () => {
  setup([]);
  const can = (n) => ev(`canStartVoting(${JSON.stringify({ nominations: n })})`);
  eq(can({ a: { text: "x" } }), false);
  eq(can({ a: { text: "x" }, b: { text: "x" } }), false);
  eq(can({ a: { text: "x" }, b: { text: "y" } }), true);
});
check("the tally counts every approval, and unknown options are ignored", () => {
  setup([]);
  const v = { options: [{ key: "o0", text: "a", by: [] }, { key: "o1", text: "b", by: [] }], ballots: { a: ["o0"], b: ["o0", "o1"], c: ["o9"] } };
  eq(ev(`voteTally(${JSON.stringify(v)}).counts`), { o0: 2, o1: 1 });
});

console.log("the built-in task suggestions");
const themes = {
  "a book club that wants to read more and discuss what we read": /read/i,
  "ultimate frisbee team preparing for a tournament": /throw|practice|run|scrimmage|sprint/i,
  "roommates keeping our apartment clean": /clean|dish|vacuum|trash|laundry|wipe|mop/i,
  "study group for the SAT and homework": /study|practice|homework|review|notes|test/i,
  "friends who want to get in shape and eat healthier": /run|workout|walk|meal|gym|stretch|vegetable|water/i,
  "we play chess every week": /chess|puzzle|game|opening|endgame/i,
  "band rehearsals and learning new songs": /practice|song|rehears|scale|play|instrument/i,
};
for (const [theme, expected] of Object.entries(themes)) {
  check(`suggestions for "${theme.slice(0, 40)}" fit the group and read plainly`, () => {
    for (const count of [5, 12, 30]) {
      const d = ev(`localTaskData(${JSON.stringify(theme)}, ${count})`);
      const tasks = d.categories.flatMap((cat) => cat.tasks.map((t) => ({ ...t, cat: cat.category })));
      assert(tasks.length === count, `asked for ${count}, got ${tasks.length}`);
      assert(d.categories.length >= 2 && d.categories.length <= 8, "categories: " + d.categories.length);
      assert(new Set(tasks.map((t) => t.name.toLowerCase())).size === tasks.length, "duplicate tasks");
      assert(tasks.every((t) => t.name.length > 3 && t.name.length <= 60 && !/[!?]|\{s\}/.test(t.name)), "odd task name: " + tasks.find((t) => t.name.length > 60 || /[!?]|\{s\}/.test(t.name))?.name);
      assert(tasks.every((t) => t.points >= 1 && t.points <= 50), "points out of range");
    }
    const names = ev(`localTaskData(${JSON.stringify(theme)}, 15)`).categories.flatMap((cat) => cat.tasks.map((t) => t.name)).join(" | ");
    assert(expected.test(names), "nothing about the group's topic in: " + names);
  });
}
check("odd descriptions still give a full, sensible list", () => {
  for (const theme of ["", "   ", "asdfghjkl", "🙂🙂🙂", "x".repeat(300), "la clase de español", "<script>alert(1)</script>"]) {
    const d = ev(`localTaskData(${JSON.stringify(theme)}, 15)`);
    const n = d.categories.reduce((s, cat) => s + cat.tasks.length, 0);
    assert(n === 15, `"${theme.slice(0, 20)}": got ${n}`);
  }
});

console.log("what comes back from the AI");
check("a reply is cleaned up: bad shapes, huge numbers, duplicates and repeats of existing tasks", () => {
  const reply = { categories: [
    { category: "Reading", tasks: [{ name: "Read 20 pages", points: 12, freq: { type: "day", limit: 2 } }, { name: "read 20 pages", points: 12 }, { name: "Existing task", points: 5 }, { name: "Huge", points: 99999 }, { name: "Tiny", points: -4 }, { name: "", points: 5 }, { name: "Odd freq", points: 8, freq: { type: "cooldown", hours: -3 } }] },
    { category: "x".repeat(100), tasks: "nope" }, null, "junk",
  ] };
  const out = ev(`sanitizeGeneratedTasks(${JSON.stringify(reply)}, ["existing task"], 10)`);
  eq(out.map((t) => t.name), ["Read 20 pages", "Huge", "Tiny", "Odd freq"]);
  eq(out.map((t) => t.points), [12, 40, 3, 8]);
  eq(out[0].freq, { type: "day", limit: 2 });
  eq(out[3].freq, null);
  eq(ev(`sanitizeGeneratedTasks(null, [], 10)`), []);
  eq(ev(`sanitizeGeneratedTasks({ categories: "x" }, [], 10)`), []);
});
check("every way the AI can fail has a plain explanation", () => {
  for (const reason of ["unavailable", "not_granted", "rate_limited", "session_expired", "refused", "empty_completion", "invalid_json", "empty", "upstream_error", "something_new"]) {
    const t = ev(`aiErrorCopy(${JSON.stringify(reason)}).text`);
    assert(t && t.length > 15 && !/[—]/.test(t) && !/!/.test(t), reason + ": " + t);
  }
});

console.log("what the screens call things");
check("the app's wording stays plain", () => {
  const src = ev(`[${["DEFAULT_PUNISHMENTS", "PUN_MILD", "PUN_MEDIUM", "PUN_SPICY", "ACHIEVEMENTS.map((a) => a.name + ' ' + a.desc)", "DEMO_PUNISHMENTS", "Object.values(DEMO_CAPTIONS).flat()", "DEMO_COMMENTS", "DEMO_ROSTER.map((r) => r.bio)"].join(", ")}].flat(2).join("\\n")`);
  const banned = /hot seat|stakes|verdict|let's play|your crew|contest|lock in|unstoppable|legend|beast mode|pirate|mascot|costume|pinnie/i;
  const hit = banned.exec(src);
  assert(!hit, "found \"" + (hit && hit[0]) + "\"");
});

console.log(`\n${passed} passed, ${failed} failed`);
c.stop();
process.exit(failed ? 1 : 0);
