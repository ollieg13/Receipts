#!/usr/bin/env node
// Reads the Node server's own event log and prints the first-five-minutes picture, without needing PostHog.
//   npm run ftue:report                 last 30 days
//   npm run ftue:report -- --days 7
//   npm run ftue:report -- --data /path/to/ftue-data --json
//   npm run ftue:report -- --catalog    the table of every event (the one in docs/FTUE.md)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { EVENTS, FUNNELS, catalogMarkdown } from "./catalog.mjs";

/** Every event in the day files since a moment (ms). An id that was written twice counts once. */
export function readEvents(dir, since = 0) {
  if (!existsSync(dir)) return [];
  const out = [], seen = new Set();
  for (const f of readdirSync(dir).filter((n) => /^events-.*\.ndjson$/.test(n)).sort()) {
    for (const line of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (!line) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      if (e.t >= since && !seen.has(e.id)) { seen.add(e.id); out.push(e); }
    }
  }
  return out;
}

const median = (list) => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const tally = (list) => { const m = new Map(); for (const k of list) m.set(k, (m.get(k) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };

/** The numbers for the text report and the view page. A "person" here is one device (install), because nothing says who it is. */
export function analyze(events) {
  const people = new Map();
  for (const e of [...events].sort((a, b) => a.install.localeCompare(b.install) || a.seq - b.seq || a.t - b.t)) {
    let p = people.get(e.install);
    if (!p) people.set(e.install, (p = { events: [], first: new Map(), ctx: e.ctx || {} }));
    p.events.push(e);
    if (!p.first.has(e.name)) p.first.set(e.name, e);
  }
  const all = [...people.values()];
  // the first time each thing was done for real: what happens inside a demo team doesn't count, apart from the demo itself
  for (const p of all) {
    p.did = new Map();
    for (const e of p.events) if ((!e.demo || e.name.startsWith("demo_")) && !p.did.has(e.name)) p.did.set(e.name, e);
  }
  // someone who only signed in to an account they already had isn't a first-time user
  const newcomers = all.filter((p) => !p.first.has("logged_in"));
  const posted = (p) => p.events.find((e) => e.name === "post_succeeded" && !e.demo);

  const funnels = Object.entries(FUNNELS).map(([name, steps]) => {
    let pool = name === "Arrived by invite link" ? newcomers.filter((p) => p.ctx.entry === "invite") : newcomers;
    const rows = [];
    for (const step of steps) {
      pool = pool.filter((p) => p.did.has(step));
      rows.push({ step, people: pool.length, seconds: median(pool.map((p) => p.did.get(step).active / 1000)) });
    }
    return { name, rows };
  });

  // every action on the list, in its order, for new devices, split by how they arrived
  const invited = newcomers.filter((p) => p.ctx.entry === "invite"), alone = newcomers.filter((p) => p.ctx.entry !== "invite");
  const count = (list, name) => { const who = list.filter((p) => p.did.has(name)); return { people: who.length, seconds: median(who.map((p) => p.did.get(name).active / 1000)) }; };
  const actions = Object.entries(EVENTS).filter(([name]) => name !== "logged_in") // by definition not a new device
    .map(([name, s]) => ({ name, phase: s.phase, when: s.when, alone: count(alone, name), invited: count(invited, name) }));

  const lost = newcomers.filter((p) => !p.first.has("post_succeeded"));
  const lastReal = (p) => [...p.events].reverse().find((e) => !["app_hidden", "app_returned", "ftue_ended"].includes(e.name)) || p.events[p.events.length - 1];
  const each = (name) => newcomers.flatMap((p) => p.events.filter((e) => e.name === name));
  const split = (key) => tally(newcomers.map((p) => p.ctx[key] || "?")).map(([value, n]) => ({ value, people: n, activated: newcomers.filter((p) => (p.ctx[key] || "?") === value && posted(p)).length }));
  const firstPosts = newcomers.map(posted).filter(Boolean);

  return {
    installs: all.length, newcomers: newcomers.length, returning: all.length - newcomers.length,
    activated: firstPosts.length, secondsToFirstPost: median(firstPosts.map((e) => e.active / 1000)),
    demoOnly: newcomers.filter((p) => !posted(p) && p.events.some((e) => e.name === "post_succeeded" && e.demo)).length,
    funnels,
    alone: alone.length, invited: invited.length, actions,
    stoppedOn: tally(lost.map((p) => lastReal(p).screen || "?")),
    lastThing: tally(lost.map((p) => lastReal(p).name)),
    paths: tally(each("path_chosen").map((e) => e.props.path)),
    tour: tally(each("tour_ended").map((e) => e.props.how)),
    blocked: tally(each("form_blocked").map((e) => e.props.why)),
    signInTrouble: tally(each("auth_failed").map((e) => e.props.code || "?")),
    abandoned: tally(each("composer_abandoned").map((e) => e.props.stage)),
    errors: tally(each("error_seen").map((e) => `${e.props.src || "?"} / ${e.props.code || "?"}`)),
    entry: split("entry"), platform: split("platform"), os: split("os"),
  };
}

const pct = (n, of) => (of ? Math.round((n / of) * 100) + "%" : "–");
const secs = (s) => (s == null ? "–" : s < 90 ? Math.round(s) + "s" : (s / 60).toFixed(1) + "m");
const list = (pairs, n = 8) => pairs.slice(0, n).map(([k, v]) => `${k} ${v}`).join(" · ") || "none";

export function render(a, days) {
  const L = [`First five minutes · last ${days} days`, "─".repeat(78)];
  if (!a.installs) { L.push("No events yet. They arrive once the app is built with ftue.url pointing at this server (see docs/FTUE.md)."); return L.join("\n"); }
  L.push(`Devices   ${a.installs} (${a.newcomers} new, ${a.returning} signing back in)`);
  L.push(`Activated ${a.activated} of ${a.newcomers} new made a post (${pct(a.activated, a.newcomers)})${a.activated ? `, typically after ${secs(a.secondsToFirstPost)} on screen` : ""}${a.demoOnly ? ` · ${a.demoOnly} more posted only in a demo team` : ""}`);
  for (const f of a.funnels) {
    L.push("", f.name);
    const top = f.rows[0].people;
    f.rows.forEach((r, i) => L.push(`  ${r.step.padEnd(22)} ${String(r.people).padStart(5)}  ${pct(r.people, top).padStart(5)} of start  ${(i ? pct(r.people, f.rows[i - 1].people) : "").padStart(5)} of previous   ${secs(r.seconds).padStart(6)}`));
  }
  L.push("", "Where people who never posted stopped", "  screen      " + list(a.stoppedOn), "  last thing  " + list(a.lastThing));
  L.push("", "Friction", "  blocked     " + list(a.blocked), "  sign-in     " + list(a.signInTrouble), "  gave up a post at  " + list(a.abandoned), "  errors      " + list(a.errors));
  L.push("", "Choices", "  path        " + list(a.paths), "  tour        " + list(a.tour));
  L.push("");
  for (const [k, rows] of [["Came by", a.entry], ["Platform", a.platform], ["System", a.os]]) L.push(`${k.padEnd(10)}` + rows.map((r) => `${r.value} ${r.people} (${pct(r.activated, r.people)} posted)`).join(" · "));
  return L.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf("--" + n); return i >= 0 ? args[i + 1] : d; };
  if (args.includes("--catalog")) console.log(catalogMarkdown());
  else {
    const days = +opt("days", 30), dir = resolve(opt("data", process.env.FTUE_DATA || "ftue-data"));
    const a = analyze(readEvents(dir, Date.now() - days * 86400000));
    console.log(args.includes("--json") ? JSON.stringify(a, null, 2) : render(a, days));
  }
}
