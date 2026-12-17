// Builds the owner's dashboard: one self-contained HTML page, drawn from the same data the other admin commands read.
// It is written to a file on this computer (admin-dashboard.html, which git ignores) and never uploaded anywhere.
import { DAY, dayKey } from "./admin-lib.mjs";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const plural = (n, a, b) => n + " " + (n === 1 ? a : b || a + "s");
const ago = (t, now) => { if (!t) return "never"; const s = Math.max(0, (now - t) / 1000); return s < 5400 ? Math.max(1, Math.round(s / 60)) + "m ago" : s < 129600 ? Math.round(s / 3600) + "h ago" : Math.round(s / 86400) + "d ago"; };
const pct = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "–");
const dur = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? s + "s" : s < 3600 ? Math.round(s / 60) + "m" : (s / 3600).toFixed(1) + "h"; };

/** numbers the dashboard needs that come from the posts themselves (they go back further than the usage reports do) */
export function engagement(parties, now = Date.now(), days = 30) {
  const real = parties.filter((p) => !p.deleted);
  const entries = real.flatMap((p) => p.entries.map((e) => ({ ...e, party: p.code, ts: +e.ts || 0 }))).filter((e) => e.ts);
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
  const perDay = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(+start); d.setDate(d.getDate() + i);
    const k = dayKey(+d), es = entries.filter((e) => dayKey(e.ts) === k);
    perDay.push({ day: k, posts: es.length, posters: new Set(es.map((e) => e.memberId)).size });
  }
  const weeks = new Map();
  for (const e of entries) { if (!e.weekKey) continue; const w = weeks.get(e.weekKey) || { posts: 0, posters: new Set(), parties: new Set() }; w.posts++; w.posters.add(e.memberId); w.parties.add(e.party); weeks.set(e.weekKey, w); }
  const perWeek = [...weeks.entries()].sort().slice(-10).map(([week, w]) => ({ week, posts: w.posts, posters: w.posters.size, parties: w.parties.size }));
  const last7 = entries.filter((e) => e.ts >= now - 7 * DAY).length, prev7 = entries.filter((e) => e.ts >= now - 14 * DAY && e.ts < now - 7 * DAY).length;
  const partyRows = real.map((p) => {
    const es = p.entries, recent = es.filter((e) => +e.ts >= now - 7 * DAY);
    const lastPost = es.reduce((m, e) => Math.max(m, +e.ts || 0), 0);
    const members = p.members.length, active = new Set(recent.map((e) => e.memberId)).size;
    // active: a post in the last 3 days; quiet: in the last 10; stalled: none for longer; new: no posts at all
    const state = !es.length ? "new" : now - lastPost < 3 * DAY ? "active" : now - lastPost < 10 * DAY ? "quiet" : "stalled";
    return { name: (p.name || p.code) + (p.demo ? " (demo)" : ""), code: p.code, members, active, posts7: recent.length, total: es.length, lastPost, state };
  }).sort((a, b) => b.posts7 - a.posts7 || b.total - a.total);
  const byMember = new Map();
  for (const e of entries) { const m = byMember.get(e.memberId) || { posts: 0, p30: 0, last: 0 }; m.posts++; if (e.ts >= now - 30 * DAY) m.p30++; m.last = Math.max(m.last, e.ts); byMember.set(e.memberId, m); }
  return { perDay, perWeek, last7, prev7, parties: partyRows, byMember, total: entries.length };
}

// a bar chart as SVG text: one bar per row, three grid lines, and a label on every few bars so that they don't overlap
const bars = (rows, key, { color = "var(--accent)", h = 120, label = (r) => r.day.slice(5) } = {}) => {
  const W = 640, pad = 22, max = Math.max(1, ...rows.map((r) => r[key])), bw = (W - pad) / rows.length;
  const ticks = [0, Math.ceil(max / 2), max];
  return `<svg class="chart" viewBox="0 0 ${W} ${h + 26}" role="img" aria-label="${esc(key)} per ${rows.length} days">
    ${ticks.map((t) => { const y = h - (t / max) * h; return `<line x1="${pad}" x2="${W}" y1="${y}" y2="${y}" class="grid"/><text x="${pad - 4}" y="${y + 3}" text-anchor="end" class="tick">${t}</text>`; }).join("")}
    ${rows.map((r, i) => { const bh = (r[key] / max) * h, x = pad + i * bw; return `<rect x="${(x + 1.5).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 3).toFixed(1)}" height="${Math.max(r[key] ? 1.5 : 0, bh).toFixed(1)}" rx="2" fill="${color}"><title>${esc(label(r))}: ${r[key]}</title></rect>`; }).join("")}
    ${rows.map((r, i) => (i % Math.ceil(rows.length / 8) === 0 && rows.length - 1 - i > 2 || i === rows.length - 1 ? `<text x="${(pad + i * bw + bw / 2).toFixed(1)}" y="${h + 16}" text-anchor="middle" class="tick">${esc(label(r))}</text>` : "")).join("")}
  </svg>`;
};
const hbars = (pairs, n = 8) => { const top = pairs.slice(0, n), max = Math.max(1, ...top.map((p) => p[1])); return top.length ? `<div class="hb">${top.map(([k, v]) => `<div class="hb-row"><span class="hb-k">${esc(k)}</span><span class="hb-bar"><i style="width:${(v / max) * 100}%"></i></span><b>${v}</b></div>`).join("")}</div>` : `<p class="none">Nothing yet.</p>`; };
const delta = (a, b) => (b ? `<span class="${a >= b ? "up" : "down"}">${a >= b ? "▲" : "▼"} ${Math.abs(Math.round(((a - b) / b) * 100))}% vs the week before</span>` : `<span class="flat">no week before to compare</span>`);

/**
 * The whole page as one HTML string. `a` comes from analyze (admin-lib.mjs), `b` from behavior (left out: no behaviour sections).
 * Names and messages come from people's devices, so they go through esc.
 */
export function buildDashboard({ a, parties, users, days, project, now = Date.now(), b = null, reports = [] }) {
  const g = engagement(parties, now, Math.min(30, Math.max(7, days)));
  const real = parties.filter((p) => !p.deleted);
  const stale = g.parties.filter((p) => p.state === "stalled").length, live = g.parties.filter((p) => p.state === "active").length;
  const f = a.funnel, errs = a.errorGroups, errPeople = new Set(errs.flatMap((x) => [...x.uids])).size;
  const people = [...a.people.idx.values()].map((p) => {
    const m = g.byMember.get(p.uid) || { posts: 0, p30: 0, last: 0 };
    return { name: [...p.names][0] || p.email || p.uid.slice(0, 8), parties: p.parties.length, p30: m.p30, total: m.posts, post: m.last, seen: p.lastLogin };
  }).sort((x, y) => y.p30 - x.p30 || y.seen - x.seen);
  const tile = (label, value, sub) => `<div class="tile"><span class="t-l">${label}</span><b class="t-v">${value}</b><span class="t-s">${sub || ""}</span></div>`;
  const noUsage = !a.sessions;
  const alerts = [];
  if (errs.length) alerts.push(`<b>${plural(errs.length, "kind")} of error</b> hit ${plural(errPeople, "person", "people")}. Run <code>npm run admin -- errors</code>.`);
  if (a.feedback.length) alerts.push(`<b>${plural(a.feedback.length, "feedback note")}</b> waiting. Run <code>npm run admin -- feedback</code>.`);
  if (stale) alerts.push(`<b>${plural(stale, "party", "parties")}</b> with no posts for over 10 days.`);
  if (reports.length) alerts.push(`<b>${plural(reports.length, "report")}</b> from people about posts, comments or members. Run <code>npm run admin -- reports</code>.`);
  if (a.authErrors.length) alerts.push(`<b>Sign-in trouble:</b> ${a.authErrors.slice(0, 3).map(([k, v]) => esc(k) + " ×" + v).join(", ")}.`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Receipts metrics</title>
<style>
:root{--bg:#f4f5f2;--card:#fff;--ink:#14171a;--dim:#5d646b;--line:#dfe2dc;--accent:#2f7d46;--warn:#b4691a;--bad:#b3362f;--good:#2f7d46;color-scheme:light}
@media(prefers-color-scheme:dark){:root{--bg:#0e1210;--card:#161c18;--ink:#eef2ee;--dim:#98a39b;--line:#26302a;--accent:#5fc27d;--warn:#e0a24f;--bad:#ee7b72;--good:#5fc27d;color-scheme:dark}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:24px max(16px,env(safe-area-inset-right)) 48px max(16px,env(safe-area-inset-left))}
main{max-width:1080px;margin:0 auto;display:grid;gap:16px}h1{font-size:1.5rem;margin:0}h2{font-size:.95rem;margin:0 0 10px}.sub{color:var(--dim);margin:2px 0 0}
header{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:end}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.tile,.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;min-width:0}
.tile{display:grid;gap:2px}.t-l{color:var(--dim);font-size:.78rem}.t-v{font-size:1.9rem;line-height:1.1;font-variant-numeric:tabular-nums}.t-s{font-size:.78rem;color:var(--dim)}
.up{color:var(--good)}.down{color:var(--bad)}.flat{color:var(--dim)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:16px}.chart{width:100%;height:auto;display:block}.grid{stroke:var(--line);stroke-width:1}.tick{fill:var(--dim);font-size:10px}
.alerts{display:grid;gap:6px}.alert{border:1px solid var(--warn);border-left-width:4px;border-radius:8px;padding:8px 12px;background:var(--card)}code{background:var(--bg);padding:1px 5px;border-radius:4px;font-size:.85em}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);white-space:nowrap}th{color:var(--dim);font-weight:600;font-size:.76rem}td.n,th.n{text-align:right}.scroll{overflow-x:auto}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:.72rem;font-weight:700;border:1px solid currentColor}.active{color:var(--good)}.quiet{color:var(--warn)}.stalled{color:var(--bad)}.new{color:var(--dim)}
.hb{display:grid;gap:6px}.hb-row{display:grid;grid-template-columns:minmax(80px,38%) 1fr auto;gap:8px;align-items:center}.hb-k{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hb-bar{background:var(--bg);border-radius:4px;height:10px;overflow:hidden}.hb-bar i{display:block;height:100%;background:var(--accent)}
.funnel{display:grid;gap:8px}.fn{display:grid;grid-template-columns:130px 1fr 90px;gap:8px;align-items:center}.fn span.b{background:var(--bg);height:18px;border-radius:4px;overflow:hidden}.fn i{display:block;height:100%;background:var(--accent)}
.none{color:var(--dim);margin:0}footer{color:var(--dim);font-size:.78rem}
</style></head><body><main>
<header><div><h1>Receipts metrics</h1><p class="sub">Project ${esc(project)} · usage reports cover the last ${days} days · posts cover everything</p></div><p class="sub">Updated ${new Date(now).toLocaleString()}</p></header>
${alerts.length ? `<div class="alerts">${alerts.map((x) => `<div class="alert">${x}</div>`).join("")}</div>` : ""}
<section class="tiles">
${tile("People with accounts", a.accounts, `${a.newAccounts} new in ${days}d`)}
${tile("Active people", a.activePeople, `${a.activeToday} today · ${pct(a.activePeople, a.accounts)} of accounts`)}
${tile("Posts, last 7 days", g.last7, delta(g.last7, g.prev7))}
${tile("Parties", real.length, `${live} active · ${stale} stalled`)}
${tile("Sessions", a.sessions, a.sessions ? `avg ${dur(a.avgSessionMs)}${a.installedSessions ? ` · ${a.installedSessions} installed` : ""}` : "no reports yet")}
${tile("Problems", errs.length, errs.length ? `${plural(errPeople, "person", "people")} affected` : "none reported")}
</section>
<section class="grid2">
<div class="card"><h2>Posts per day</h2>${bars(g.perDay, "posts")}</div>
<div class="card"><h2>People posting per day</h2>${bars(g.perDay, "posters", { color: "var(--warn)" })}</div>
</section>
<section class="grid2">
<div class="card"><h2>Weekly posts and posters</h2>${g.perWeek.length ? `<div class="scroll"><table><tr><th>Week</th><th class="n">Posts</th><th class="n">Posters</th><th class="n">Parties</th></tr>${g.perWeek.slice().reverse().map((w) => `<tr><td>${esc(w.week)}</td><td class="n">${w.posts}</td><td class="n">${w.posters}</td><td class="n">${w.parties}</td></tr>`).join("")}</table></div>` : `<p class="none">No posts yet.</p>`}</div>
<div class="card"><h2>Sign-up funnel</h2>${noUsage && !f.signups ? `<p class="none">Fills in once people use a build with reporting.</p>` : `<div class="funnel">${[["Signed up", f.signups], ["Made a party", f.created], ["Joined a party", f.joined], ["Posted", f.posted]].map(([l, v]) => `<div class="fn"><span>${l}</span><span class="b"><i style="width:${f.signups ? Math.min(100, (v / f.signups) * 100) : 0}%"></i></span><b>${v} · ${pct(v, f.signups)}</b></div>`).join("")}</div>`}</div>
</section>
<section class="card"><h2>Parties</h2><div class="scroll"><table><tr><th>Party</th><th>Health</th><th class="n">Members</th><th class="n">Posted this week</th><th class="n">Posts, 7d</th><th class="n">All posts</th><th>Last post</th></tr>
${g.parties.map((p) => `<tr><td>${esc(p.name)}</td><td><span class="pill ${p.state}">${p.state}</span></td><td class="n">${p.members}</td><td class="n">${p.active} of ${p.members}</td><td class="n">${p.posts7}</td><td class="n">${p.total}</td><td>${ago(p.lastPost, now)}</td></tr>`).join("") || `<tr><td colspan="7" class="none">No parties yet.</td></tr>`}</table></div></section>
<section class="card"><h2>People</h2><div class="scroll"><table><tr><th>Name</th><th class="n">Parties</th><th class="n">Posts, 30d</th><th class="n">All posts</th><th>Last post</th><th>Last signed in</th></tr>
${people.map((p) => `<tr><td>${esc(p.name)}</td><td class="n">${p.parties}</td><td class="n">${p.p30}</td><td class="n">${p.total}</td><td>${ago(p.post, now)}</td><td>${ago(p.seen, now)}</td></tr>`).join("") || `<tr><td colspan="6" class="none">Nobody yet.</td></tr>`}</table></div></section>
${b ? behaviorSections(b, now) : ""}
<section class="grid2">
<div class="card"><h2>Screens</h2>${hbars(a.views)}</div><div class="card"><h2>Buttons</h2>${hbars(a.acts)}</div>
<div class="card"><h2>Devices</h2>${hbars(a.devices, 6)}</div><div class="card"><h2>App versions</h2>${hbars(a.versions, 6)}</div>
</section>
<section class="grid2">
<div class="card"><h2>Problems</h2>${errs.length ? `<div class="scroll"><table><tr><th>Where</th><th>What</th><th class="n">Times</th><th class="n">People</th><th>Last</th></tr>${errs.slice(0, 8).map((x) => `<tr><td>${esc(x.src)}</td><td style="white-space:normal">${esc((x.message || x.code || "").slice(0, 90))}</td><td class="n">${x.occurrences}</td><td class="n">${x.people}</td><td>${ago(x.last, now)}</td></tr>`).join("")}</table></div>` : `<p class="none">None reported.</p>`}</div>
<div class="card"><h2>Speed and AI</h2><p style="margin:0 0 8px">${a.perf.enterMs != null ? `First party screen in <b>${(a.perf.enterMs / 1000).toFixed(1)}s</b> (median)` : "No speed timings yet."}${a.perf.firebaseMs != null ? ` · Firebase loads in <b>${Math.round(a.perf.firebaseMs)}ms</b>` : ""}</p>
${Object.entries(a.ai).map(([k, v]) => `<p style="margin:0 0 4px">${esc(k)}: ${v.ok} ok${v.basic ? ` (${v.basic} basic fallback)` : ""}${v.failed ? `, <span class="down">${v.failed} failed</span>` : ""}</p>`).join("") || `<p class="none">No AI use yet.</p>`}</div>
</section>
<footer>Read straight from your Firebase project with your own login, and saved only on this computer. Demo parties are included and marked. Reports older than 90 days are deleted by the admin tool.</footer>
</main></body></html>`;
}

const mins = (ms) => (ms == null ? "–" : ms < 90000 ? Math.round(ms / 1000) + "s" : ms < 5400000 ? Math.round(ms / 60000) + " min" : (ms / 3600000).toFixed(1) + " h");
function behaviorSections(b) {
  if (!b.sessions) return `<section class="card"><h2>How far people get</h2><p class="none">Fills in once people use a build that reports screens and buttons.</p></section>`;
  const maxD = Math.max(1, ...b.depth.map((d) => d.sessions)), maxH = Math.max(1, ...b.hours.map((h) => h.sessions));
  const st = b.stages;
  return `
<section class="grid2">
<div class="card"><h2>How far people get</h2><p class="sub" style="margin:0 0 10px">Of the ${b.people} people with usage reports. Each row is a step; the percent is of the people who opened the app.</p>
<div class="funnel">${st.map((x, i) => `<div class="fn"><span>${esc(x.label)}</span><span class="b"><i style="width:${(x.ofFirst * 100).toFixed(0)}%"></i></span><b>${x.people} · ${Math.round(x.ofFirst * 100)}%${i && x.ofPrev < 1 ? ` <small class="down">−${Math.round((1 - x.ofPrev) * 100)}%</small>` : ""}</b></div>`).join("")}</div></div>
<div class="card"><h2>Where each person stopped</h2><p class="sub" style="margin:0 0 10px">The furthest step each person reached.</p>${hbars(b.furthest, 10)}</div>
</section>
<section class="grid2">
<div class="card"><h2>Depth of a visit</h2><p class="sub" style="margin:0 0 10px">${b.sessions} visits · ${b.avgScreens != null ? b.avgScreens.toFixed(1) : "–"} screens and ${b.avgActs != null ? b.avgActs.toFixed(1) : "–"} button presses on average · ${pct(b.bounced, b.sessions)} left after one look</p>
<div class="hb">${b.depth.map((d) => `<div class="hb-row"><span class="hb-k">${d.label}</span><span class="hb-bar"><i style="width:${(d.sessions / maxD) * 100}%"></i></span><b>${d.sessions}</b></div>`).join("")}</div></div>
<div class="card"><h2>Coming back</h2>
<p style="margin:0 0 6px">Back the next day: <b>${b.eligibleNextDay ? pct(b.backNextDay, b.eligibleNextDay) : "–"}</b> <span class="sub">(${b.backNextDay} of ${b.eligibleNextDay})</span></p>
<p style="margin:0 0 10px">Back within a week: <b>${b.eligibleWeek ? pct(b.backInWeek, b.eligibleWeek) : "–"}</b> <span class="sub">(${b.backInWeek} of ${b.eligibleWeek})</span></p>
<p class="sub" style="margin:0 0 6px">People by number of days they were active</p>${hbars(b.spread.map((x) => [x.label, x.people]), 4)}
<p style="margin:10px 0 0">Time to first post: <b>${mins(b.medianToFirstPost)}</b> <span class="sub">(median, ${b.peopleWhoPosted} people)</span></p></div>
</section>
<section class="grid2">
<div class="card"><h2>Where visits start and end</h2><div class="grid2" style="gap:12px"><div><p class="sub" style="margin:0 0 6px">First screen</p>${hbars(b.entries, 5)}</div><div><p class="sub" style="margin:0 0 6px">Last screen (where they left)</p>${hbars(b.exits, 5)}</div></div></div>
<div class="card"><h2>Common paths</h2>${hbars(b.transitions, 8)}</div>
</section>
<section class="grid2">
<div class="card"><h2>Time and scrolling on each screen</h2>${b.screens.length ? `<div class="scroll"><table><tr><th>Screen</th><th class="n">Visits</th><th class="n">Typical stay</th><th class="n">Scrolled</th></tr>${b.screens.slice(0, 12).map((x) => `<tr><td>${esc(x.v)}</td><td class="n">${x.visits}</td><td class="n">${mins(x.medianMs)}</td><td class="n">${x.avgScroll == null ? "–" : Math.round(x.avgScroll) + "%"}</td></tr>`).join("")}</table></div>` : `<p class="none">Needs a build with screen timing.</p>`}</div>
<div class="card"><h2>What people use</h2><p class="sub" style="margin:0 0 10px">Share of active people who pressed each button at least once.</p>${hbars(b.adoption.map((x) => [x.a + " · " + Math.round(x.share * 100) + "%", x.people]), 10)}</div>
</section>
<section class="grid2">
<div class="card"><h2>When people are around</h2><svg class="chart" viewBox="0 0 640 100" role="img" aria-label="visits by hour">${b.hours.map((h, i) => `<rect x="${(i * 26.6 + 2).toFixed(1)}" y="${(80 - (h.sessions / maxH) * 78).toFixed(1)}" width="22" height="${Math.max(h.sessions ? 2 : 0, (h.sessions / maxH) * 78).toFixed(1)}" rx="2" fill="var(--accent)"><title>${h.h}:00 · ${h.sessions}</title></rect>${h.h % 3 === 0 ? `<text x="${(i * 26.6 + 13).toFixed(1)}" y="94" text-anchor="middle" class="tick">${h.h}</text>` : ""}`).join("")}</svg>
<p class="sub" style="margin:4px 0 0">By day: ${b.weekdays.map((d) => d.d + " " + d.sessions).join(" · ")}</p></div>
<div class="card"><h2>Reading these</h2><p class="sub" style="margin:0">Steps are worked out from what the app reports, so only people on a build with reporting count. A big drop between two rows is where to look first. Run <code>npm run admin -- journey &lt;name&gt;</code> to see one person's visits button by button.</p></div>
</section>`;
}
