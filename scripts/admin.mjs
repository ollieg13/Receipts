#!/usr/bin/env node
// The site owner's window onto how Receipts is used and what breaks. Run it from this folder (see docs/ADMIN.md):
//   npm run admin -- report            one-page overview
//   npm run admin -- dashboard         a page of charts and tables, saved as admin-dashboard.html and opened (never uploaded)
//   npm run admin -- journey <person>  one person's visits, button by button
//   npm run admin -- reports           what people have reported
//   npm run admin -- errors            problems, grouped by what went wrong
//   npm run admin -- users             everyone with an account
//   npm run admin -- user <name|email> one person: devices, activity, problems, recent events
//   npm run admin -- feedback          notes people sent from Settings
//   npm run admin -- activity          day by day, every screen and button
//   npm run admin -- tail              the most recent raw events
//   npm run admin -- setup             one-time, paid plan only: have Firestore delete old reports by itself
//   npm run admin -- prune             delete old reports (or one person's, or --all), asks before doing it
//   npm run admin -- json              raw events, one per line, for any other analysis
// Options: --days N (how far back; default depends on the command), --emulator (use the local emulators), --project <id>,
//          --keep-expired (don't delete reports past their 90 days first; every command that reads usage reports does that otherwise)
// It reads with your own Firebase login (`npx firebase login`). Nothing in the app lets anyone else see this data.
import { pathToFileURL } from "node:url";
import { writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { buildDashboard } from "./dashboard.mjs";
import { behavior, journey } from "./behavior.mjs";
import { connect, loadReports, parseReports, loadParties, pruneExpired, analyze, errorGroups, peopleIndex, deviceLabel, DAY } from "./admin-lib.mjs";

/* ------------------------------------------------------------------ small formatting helpers ------------------------------------------------------------------ */
const two = (n) => String(n).padStart(2, "0");
export const when = (t) => { const d = new Date(t); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
export const clock = (t) => { const d = new Date(t); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
export const ago = (t, now = Date.now()) => { const s = Math.max(0, (now - t) / 1000); return s < 90 ? "just now" : s < 5400 ? Math.round(s / 60) + "m ago" : s < 129600 ? Math.round(s / 3600) + "h ago" : Math.round(s / 86400) + "d ago"; };
export const dur = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + two(s % 60) + "s"; };
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const bar = (n, max, w = 18) => "█".repeat(max ? Math.max(n ? 1 : 0, Math.round((n / max) * w)) : 0);
export function table(rows, headers) {
  const all = [headers, ...rows].map((r) => r.map((c) => String(c == null ? "" : c)));
  const w = headers.map((_, i) => Math.min(48, Math.max(...all.map((r) => r[i].length))));
  return all.map((r, i) => r.map((c, j) => (c.length > w[j] ? c.slice(0, w[j] - 1) + "…" : c.padEnd(w[j]))).join("  ").trimEnd() + (i === 0 ? "\n" + w.map((n) => "─".repeat(n)).join("  ") : "")).join("\n");
}
const top = (pairs, n = 10) => pairs.slice(0, n).map(([k, v]) => `${k} ${v}`).join(" · ") || "none yet";

/* ------------------------------------------------------------------ commands ------------------------------------------------------------------ */
// A part that can't be read (the account list, for example) is noted and replaced by `fallback`, so the rest still prints.
async function safe(fn, fallback, what) {
  try { return await fn(); } catch (e) { console.error(`(couldn't read ${what}: ${e.message.split("\n")[0]})`); return fallback; }
}
// What most commands start from: expired reports deleted, then the reports of the period, every account and every party with its
// members and posts. The parties are read in full whatever the period, one database read per document.
async function gather(c, days, o = {}, now = Date.now()) {
  if (!o.keepExpired) { const n = await safe(() => pruneExpired(c, now), 0, "the expired reports"); if (n) console.error(`(deleted ${plural(n, "report")} past their 90 days)`); }
  const since = now - days * DAY;
  const [docs, users, parties] = await Promise.all([loadReports(c, since), safe(() => c.authUsers(), [], "the account list"), safe(() => loadParties(c), [], "the parties")]);
  return { since, now, docs, users, parties, events: parseReports(docs) };
}

export function renderReport(a, c, days) {
  const L = [];
  const line = (k, v) => L.push(k.padEnd(10) + v);
  L.push(`Receipts · last ${plural(days, "day")} (since ${when(a.since)}) · project ${c.project}`);
  L.push("─".repeat(78));
  line("People", `${plural(a.accounts, "account")}${a.newAccounts ? `, ${a.newAccounts} new` : ""} · ${a.activePeople} active in this period, ${a.activeToday} today`);
  if (!a.sessions) { L.push(""); L.push("No usage reports in this period yet. They start arriving once people use a version of the app that has reporting on."); }
  else {
    line("Sessions", `${a.sessions}, averaging ${dur(a.avgSessionMs)}${a.installedSessions ? ` · ${a.installedSessions} from the installed home-screen app` : ""}`);
    line("Posts", `${a.posts.window} in this period${a.posts.total ? ` · ${a.posts.total} in all, across ${plural(a.posts.parties, "party", "parties")}` : ""}`);
    const errs = a.errorGroups, people = new Set(errs.flatMap((g) => [...g.uids])).size;
    line("Problems", errs.length ? `${plural(errs.reduce((n, g) => n + g.occurrences, 0), "error")} of ${plural(errs.length, "kind")}, affecting ${plural(people, "person", "people")} → errors` : "none reported");
    line("Feedback", a.feedback.length ? `${plural(a.feedback.length, "note")} → feedback` : "none");
    const ai = Object.entries(a.ai).map(([k, v]) => `${k} ${v.ok} ok${v.basic ? ` (${v.basic} basic fallback)` : ""}${v.failed ? `, ${v.failed} failed (${[...v.reasons.keys()].join(", ")})` : ""}`);
    line("AI", ai.join(" · ") || "not used");
    const f = a.funnel; line("Funnel", `${f.signups} signed up → ${f.created} made a party, ${f.joined} joined one → ${f.posted} posted`);
    line("Speed", `${a.perf.enterMs != null ? (a.perf.enterMs / 1000).toFixed(1) + "s to the first party screen" : "no timings yet"}${a.perf.firebaseMs != null ? ` · Firebase loads in ${Math.round(a.perf.firebaseMs)}ms` : ""} (medians)`);
    if (a.authErrors.length) line("Sign-in", "trouble: " + top(a.authErrors, 5));
    L.push("");
    L.push("Per day");
    const max = Math.max(1, ...a.perDay.map((d) => d.sessions));
    a.perDay.forEach((d) => L.push(`  ${d.day}  ${bar(d.sessions, max).padEnd(18)}  ${plural(d.sessions, "session")} · ${plural(d.people, "person", "people")} · ${plural(d.posts, "post")}${d.errors ? ` · ${plural(d.errors, "error")}` : ""}`));
    L.push("");
    line("Screens", top(a.views, 8)); line("Buttons", top(a.acts, 10)); line("Devices", top(a.devices, 6)); line("Versions", a.versions.map(([v, n]) => `${v} (${plural(n, "session")})`).join(" · ") || "none");
  }
  return L.join("\n");
}

export function renderErrors(groups, days, all = false, now = Date.now()) {
  if (!groups.length) return `No errors reported in the last ${plural(days, "day")}.`;
  const L = [`Errors in the last ${plural(days, "day")}: ${plural(groups.length, "kind")}, newest first`, ""];
  groups.forEach((g, i) => {
    L.push(`${i + 1}. ×${g.occurrences} (${plural(g.reports, "report")}) · ${plural(g.people, "person", "people")} · ${plural(g.sessions, "session")} · last ${ago(g.last, now)} · first ${when(g.first)}   [${g.src}${g.code ? " / " + g.code : ""}]`);
    L.push("   " + (g.message || "(no message)") + (g.extra ? `   — ${g.extra}` : ""));
    const views = [...g.views.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, 4).join(", ");
    L.push(`   on: ${views || "?"} · build ${[...g.versions].join(", ")}`);
    const stack = g.stack.split("\n").slice(1, all ? 10 : 3); stack.forEach((s) => L.push("   " + s.trim()));
    L.push("");
  });
  return L.join("\n").trimEnd();
}

async function cmdReport(c, o) {
  const days = o.days || 7, g = await gather(c, days, o);
  console.log(renderReport(analyze({ events: g.events, users: g.users, parties: g.parties, since: g.since, now: g.now }), c, days));
}
async function cmdDashboard(c, o) {
  const days = o.days || 30, g = await gather(c, days, o);
  const a = analyze({ events: g.events, users: g.users, parties: g.parties, since: g.since, now: g.now });
  const reports = await safe(() => c.list("reports"), [], "the reports");
  const file = "admin-dashboard.html";
  writeFileSync(file, buildDashboard({ a, parties: g.parties, users: g.users, days, project: c.project, now: g.now, b: behavior(g.events.filter((e) => e.t >= g.since), { now: g.now, users: g.users }), reports }));
  console.log("Saved " + file + " (on this computer only).");
  if (!o.noOpen && process.platform === "darwin") execFile("open", [file]);
}
async function cmdJourney(c, o) {
  const q = (o._[1] || "").toLowerCase();
  if (!q) return console.log("Whose? Try: npm run admin -- journey <name, email or the start of an id>");
  const days = o.days || 30, g = await gather(c, days, o), people = peopleIndex(g.parties, g.users);
  const uids = new Set([...people.idx.keys(), ...g.events.map((e) => e.uid).filter(Boolean)]);
  const hits = [...uids].filter((uid) => { const p = people.get(uid); return uid.toLowerCase().startsWith(q) || p.email.toLowerCase().includes(q) || [...p.names].some((n) => n.toLowerCase().includes(q)); });
  if (!hits.length) return console.log(`Nobody matches "${q}".`);
  if (hits.length > 1) return console.log("More than one match:\n" + hits.map((u) => "  " + people.label(u) + "  " + u.slice(0, 8)).join("\n"));
  const trips = journey(g.events, hits[0]);
  console.log(`${people.label(hits[0])}: ${plural(trips.length, "visit")} in the last ${plural(days, "day")}\n`);
  for (const t of trips) {
    console.log(`── ${when(t.start)}  (build ${t.version})`);
    for (const s of t.steps) console.log(`   ${clock(s.t)}  ${s.after ? ("+" + dur(s.after)).padEnd(8) : "        "}${s.text}`);
    console.log("");
  }
}
async function cmdReports(c, o) {
  const rows = await c.list("reports"), people = peopleIndex(await loadParties(c), await safe(() => c.authUsers(), [], "the account list"));
  const docs = rows.map((d) => ({ id: d.name.split("/").pop(), ...Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, v.stringValue ?? (v.integerValue != null ? +v.integerValue : v.doubleValue)])) })).sort((a, b) => b.ts - a.ts);
  if (!docs.length) return console.log("No reports. Nothing has been flagged.");
  console.log(`${plural(docs.length, "report")}, newest first. Act on them by voiding the post (the party creator can) or removing the account in the Firebase console; Apple expects a reply within 24 hours.\n`);
  for (const r of docs) {
    console.log(`${when(r.ts)}  ${r.kind.toUpperCase()} · ${r.reason} · party ${r.party}`);
    console.log(`   reported by ${people.short(r.by)} about ${people.short(r.author)}${r.excerpt ? `\n   text: "${r.excerpt}"` : ""}${r.note ? `\n   note: "${r.note}"` : ""}\n   target ${r.target}  id ${r.id}\n`);
  }
  if (o.yes) console.log("(use --yes with prune later to clear reports)");
}
async function cmdErrors(c, o) {
  const days = o.days || 14, g = await gather(c, days, o);
  console.log(renderErrors(errorGroups(g.events.filter((e) => e.t >= g.since)), days, o.all, g.now));
}
async function cmdUsers(c, o) {
  const days = o.days || 30, g = await gather(c, days, o);
  const people = peopleIndex(g.parties, g.users);
  const byUid = new Map();
  for (const e of g.events) { const x = byUid.get(e.uid) || { sessions: new Set(), devices: new Set(), last: 0, posts: 0, errors: 0 }; x.sessions.add(e.sid); x.last = Math.max(x.last, e.t); if (e.k === "session" && e.d.dev) x.devices.add(e.d.dev); if (e.k === "post") x.posts++; if (e.k === "err") x.errors++; byUid.set(e.uid, x); }
  const posts = new Map(); g.parties.flatMap((p) => p.entries).forEach((e) => posts.set(e.memberId, (posts.get(e.memberId) || 0) + 1));
  const uids = new Set([...people.idx.keys(), ...[...byUid.keys()].filter(Boolean)]);
  const rows = [...uids].map((uid) => {
    const p = people.get(uid), x = byUid.get(uid);
    const demo = uid.startsWith("demo_"); // the sample teammates a demo party adds: they have no account
    return { uid, demo, name: [...p.names][0] || "", email: p.email, joined: p.created, seen: Math.max(x ? x.last : 0, p.lastLogin || 0), sessions: x ? x.sessions.size : 0, posts: posts.get(uid) || 0, devices: x ? x.devices.size : 0, errors: x ? x.errors : 0, note: demo ? "(demo teammate)" : p.inAuth ? (p.disabled ? "disabled" : "") : g.users.length ? "(account deleted)" : "" };
  }).sort((a, b) => b.seen - a.seen);
  const hidden = o.all ? [] : rows.filter((r) => r.demo);
  const shown = o.all ? rows : rows.filter((r) => !r.demo);
  console.log(`${plural(shown.length, "person", "people")} (activity from the last ${plural(days, "day")})${hidden.length ? `; ${plural(hidden.length, "demo teammate")} hidden, --all shows them` : ""}\n`);
  console.log(table(shown.map((r) => [r.name || "—", r.email || "—", r.uid.slice(0, 8), r.joined ? when(r.joined).slice(0, 10) : "—", r.seen ? ago(r.seen, g.now) : "never", r.sessions, r.posts, r.devices, r.errors, r.note]), ["Name", "Email", "Id", "Joined", "Last seen", "Sessions", "Posts", "Devices", "Errors", ""]));
}
async function cmdUser(c, o) {
  const q = (o._[1] || "").toLowerCase();
  if (!q) return console.log("Who? Try: npm run admin -- user <name, email or the start of an id>");
  const days = o.days || 30, g = await gather(c, days, o), people = peopleIndex(g.parties, g.users);
  const uids = new Set([...people.idx.keys(), ...g.events.map((e) => e.uid).filter(Boolean)]);
  const hits = [...uids].filter((uid) => { const p = people.get(uid); return uid.toLowerCase().startsWith(q) || p.email.toLowerCase().includes(q) || [...p.names].some((n) => n.toLowerCase().includes(q)); });
  if (!hits.length) return console.log(`Nobody matches "${q}".`);
  if (hits.length > 1) return console.log(`More than one match:\n` + hits.map((u) => "  " + people.label(u) + "  " + u.slice(0, 8)).join("\n"));
  const uid = hits[0], p = people.get(uid), mine = g.events.filter((e) => e.uid === uid);
  const sess = new Map(); mine.forEach((e) => { const s = sess.get(e.sid) || { start: e.t, end: e.t, v: e.v }; s.start = Math.min(s.start, e.t); s.end = Math.max(s.end, e.t); sess.set(e.sid, s); });
  console.log(`${people.label(uid)}\n${"─".repeat(60)}\nid        ${uid}\naccount   ${p.inAuth ? `created ${p.created ? when(p.created) : "?"}, last sign-in ${p.lastLogin ? when(p.lastLogin) : "?"}, ${p.provider}${p.disabled ? ", DISABLED" : ""}` : "no account (deleted)"}\nparties   ${p.parties.map((x) => `${x.name} (${x.code})`).join(", ") || "none"}`);
  const devs = new Map(); mine.filter((e) => e.k === "session").forEach((e) => { const k = e.d.dev || "?"; const d = devs.get(k) || { label: deviceLabel(e.d.ua) + (e.d.pwa ? " (installed)" : ""), scr: e.d.scr, last: 0, n: 0 }; d.last = Math.max(d.last, e.t); d.n++; devs.set(k, d); });
  console.log(`devices   ${[...devs.values()].map((d) => `${d.label} ${d.scr || ""}, ${d.n}× last ${ago(d.last, g.now)}`).join(" | ") || "no sessions in this period"}`);
  console.log(`period    last ${plural(days, "day")}: ${plural(sess.size, "session")}, ${plural(mine.filter((e) => e.k === "post").length, "post")}, ${plural(mine.filter((e) => e.k === "act").length, "button press", "button presses")}, ${plural(mine.filter((e) => e.k === "err").length, "error")}`);
  const errs = errorGroups(mine); if (errs.length) console.log("\nProblems they hit:\n" + renderErrors(errs, days, false, g.now).split("\n").slice(2).join("\n"));
  console.log("\nMost recent events:");
  mine.slice(-40).forEach((e) => console.log(`  ${when(e.t)}  ${e.k.padEnd(10)} ${detail(e)}`));
}
const detail = (e) => { const d = e.d && Object.keys(e.d).length ? JSON.stringify(e.d) : ""; return (e.p ? `[${e.p}] ` : "") + (d.length > 110 ? d.slice(0, 109) + "…" : d); };
async function cmdFeedback(c, o) {
  const days = o.days || 60, g = await gather(c, days, o), people = peopleIndex(g.parties, g.users);
  const notes = g.events.filter((e) => e.k === "feedback").reverse();
  if (!notes.length) return console.log(`No feedback in the last ${plural(days, "day")}.`);
  console.log(`${plural(notes.length, "note")} in the last ${plural(days, "day")}, newest first\n`);
  notes.forEach((e) => console.log(`${when(e.t)} · ${people.label(e.uid)} · from ${e.d.from || "?"} · build ${e.v}\n  ${String(e.d.text || "").replace(/\n/g, "\n  ")}\n`));
}
async function cmdActivity(c, o) {
  const days = o.days || 14, g = await gather(c, days, o), a = analyze({ events: g.events, users: g.users, parties: g.parties, since: g.since, now: g.now });
  console.log(`Activity, last ${plural(days, "day")}\n`);
  console.log(table(a.perDay.map((d) => [d.day, d.sessions, d.people, d.posts, d.errors]), ["Day", "Sessions", "People", "Posts", "Errors"]));
  console.log("\nScreens opened:\n" + table(a.views.map(([k, v]) => [k, v]), ["Screen", "Times"]));
  console.log("\nButtons pressed:\n" + table(a.acts.map(([k, v]) => [k, v]), ["Button", "Times"]));
}
async function cmdTail(c, o) {
  const minutes = o.minutes || 60, g = await gather(c, minutes / 1440, o), people = peopleIndex(g.parties, g.users);
  const evs = g.events.filter((e) => e.t >= g.now - minutes * 60000);
  console.log(`${plural(evs.length, "event")} in the last ${plural(minutes, "minute")}\n`);
  evs.slice(-200).forEach((e) => console.log(`${clock(e.t)}  ${people.short(e.uid).padEnd(14).slice(0, 14)} ${e.k.padEnd(10)} ${detail(e)}`));
}
async function cmdJson(c, o) {
  const g = await gather(c, o.days || 7, o);
  g.events.forEach((e) => console.log(JSON.stringify({ ...e, time: new Date(e.t).toISOString() })));
}
async function cmdSetup(c) {
  if (c.emulator) return console.log("The emulator can't delete reports by date; nothing to set up there.");
  const field = `${c.fsBase}/collectionGroups/telemetry/fields/exp`;
  try { await c.call("PATCH", field + "?updateMask=ttlConfig", { name: `projects/${c.project}/databases/(default)/collectionGroups/telemetry/fields/exp`, ttlConfig: {} }); }
  catch (e) {
    if (e.status === 403 && /billing/i.test(e.message)) return console.log("Firestore only deletes things by date on the paid (Blaze) plan, and this project isn't on it, so nothing was changed.\nThat's fine: every command here deletes reports past their 90 days before it runs (skip that with --keep-expired), and `prune` does it on demand.");
    throw e;
  }
  const f = await c.call("GET", field);
  console.log(`Firestore will now delete each report once its expiry time passes (the app sets that to 90 days after it arrives).\nState: ${(f.ttlConfig && f.ttlConfig.state) || "requested"} (it can take a few minutes to become ACTIVE).`);
}
// Counts first and deletes only with --yes. It covers usage reports (telemetry), not what people flagged (the reports collection).
async function cmdPrune(c, o) {
  const days = o.days || 100, before = Date.now() - days * DAY;
  const filter = (field, op, value) => ({ fieldFilter: { field: { fieldPath: field }, op, value } });
  const where = o.all ? null : o.uid ? filter("uid", "EQUAL", { stringValue: o.uid }) : filter("at", "LESS_THAN", { timestampValue: new Date(before).toISOString() });
  const what = o.all ? "all of them" : o.uid ? `everything from ${o.uid}` : `older than ${plural(days, "day")}`;
  const page = () => c.query("", { from: [{ collectionId: "telemetry" }], ...(where ? { where } : {}), select: { fields: [{ fieldPath: "__name__" }] }, limit: 400 });
  if (!o.yes) { const first = await page(); console.log(`${first.length >= 400 ? "400 or more reports" : plural(first.length, "report")} (${what}) would be deleted. Add --yes to do it.`); return; }
  let n = 0;
  for (;;) { const docs = await page(); if (!docs.length) break; await c.deleteDocs(docs.map((d) => d.name)); n += docs.length; }
  const markers = o.all ? (await c.list("telemetry_state", ["last"])).map((d) => d.name) : o.uid ? [`projects/${c.project}/databases/(default)/documents/telemetry_state/${o.uid}`] : [];
  if (markers.length) await c.deleteDocs(markers).catch(() => {});
  console.log(`Deleted ${plural(n, "report")} (${what}).`);
}

/* ------------------------------------------------------------------ entry point ------------------------------------------------------------------ */
export function parseArgs(argv) {
  const o = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--emulator") o.emulator = true; else if (a === "--yes") o.yes = true; else if (a === "--all") o.all = true; else if (a === "--keep-expired") o.keepExpired = true; else if (a === "--no-open") o.noOpen = true;
    else if (a === "--days" || a === "--minutes" || a === "--project" || a === "--uid") { const v = argv[++i]; o[a.slice(2)] = a === "--days" || a === "--minutes" ? Math.max(0.01, +v || 0) : v; }
    else o._.push(a);
  }
  return o;
}
const COMMANDS = { report: cmdReport, dashboard: cmdDashboard, journey: cmdJourney, reports: cmdReports, errors: cmdErrors, users: cmdUsers, user: cmdUser, feedback: cmdFeedback, activity: cmdActivity, tail: cmdTail, json: cmdJson, setup: cmdSetup, prune: cmdPrune };
export async function main(argv) {
  const o = parseArgs(argv), name = o._[0] || "report";
  if (name === "help" || o._[0] === "--help" || !COMMANDS[name]) {
    console.log("Commands: " + Object.keys(COMMANDS).join(", ") + "\nOptions:  --days N  --minutes N  --emulator  --project <id>  --uid <id>  --yes  --all  --keep-expired\nSee docs/ADMIN.md.");
    return name === "help" || !argv.length ? 0 : 1;
  }
  const c = await connect({ emulator: o.emulator, project: o.project });
  await COMMANDS[name](c, o);
  return 0;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error("Error: " + e.message); process.exit(1); });
