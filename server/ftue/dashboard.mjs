// A page for watching the Node server's own event log in a browser. Off unless the server is started with --view
// (npm run ftue:view) and only ever answered to a browser on the same computer. Nothing on it comes from PostHog.
import { EVENTS } from "./catalog.mjs";
import { analyze, readEvents } from "./report.mjs";

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** the caller is a browser on this computer, not someone on the network, behind a proxy, or a site using a rebound name */
export function isOwnRequest(req) {
  const h = req.headers;
  return LOOPBACK.has(req.socket.remoteAddress || "") && LOCAL_HOST.test(h.host || "") && !h["x-forwarded-for"] && !h["x-real-ip"] && !h.forwarded;
}

export function dashboardData(dir, { days = 30, now = Date.now(), status = {}, recent = 80 } = {}) {
  const events = readEvents(dir, now - days * 86400000);
  const newest = [...events].sort((a, b) => b.t - a.t || b.seq - a.seq).slice(0, recent);
  return {
    days, status, total: events.length, analysis: analyze(events),
    recent: newest.map((e) => ({ t: e.t, name: e.name, when: EVENTS[e.name]?.when || "", screen: e.screen || "", props: e.props || {}, demo: !!e.demo, device: String(e.install).slice(0, 4), active: e.active })),
  };
}

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };

/** answers the two view addresses, or returns false so the request carries on to the ingest handler */
export function serveDashboard(req, res, { dir, status }) {
  const url = new URL(req.url || "/", "http://localhost");
  if (req.method !== "GET" || (url.pathname !== "/" && url.pathname !== "/dashboard.json")) return false;
  if (!isOwnRequest(req)) return false; // the ingest handler says "not found", the same as when the view is off
  if (url.pathname === "/") {
    res.writeHead(200, { ...HEADERS, "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(PAGE);
  } else {
    const days = Math.min(365, Math.max(1, +url.searchParams.get("days") || 30));
    res.writeHead(200, { ...HEADERS, "content-type": "application/json" });
    res.end(JSON.stringify(dashboardData(dir, { days, status: status() })));
  }
  return true;
}

// Everything that came from a report is put on the page with textContent, never as markup.
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Receipts · first five minutes</title>
<style>
:root{--bg:#f4f5f2;--card:#fff;--ink:#14171a;--dim:#5d646b;--line:#dfe2dc;--bar:#2f7d46;--track:#e8ece6;--warn:#8a5300;color-scheme:light}
@media(prefers-color-scheme:dark){:root{--bg:#0e1210;--card:#161c18;--ink:#eef2ee;--dim:#98a39b;--line:#26302a;--bar:#5fc27d;--track:#222a25;--warn:#e0a24f;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;padding:20px 16px 40px}
main{max-width:1100px;margin:0 auto;display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
h1{font-size:1.35rem;margin:0}h2{font-size:.95rem;margin:0 0 10px}h3{font-size:.82rem;margin:14px 0 6px}h3:first-of-type{margin-top:0}
.sub{color:var(--dim);margin:2px 0 0}
.state{display:flex;flex-wrap:wrap;gap:6px 18px;margin-top:8px}.state span::before{content:"●";margin-right:6px;color:var(--bar)}.state span.off::before{content:"○";color:var(--warn)}
.card,.tile{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;min-width:0}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.tile span{display:block;color:var(--dim);font-size:.78rem}.tile b{display:block;font-size:1.7rem;line-height:1.2;font-weight:600}
.cols{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));align-items:start}
.row{display:grid;grid-template-columns:minmax(0,150px) minmax(0,1fr) 92px;gap:8px;align-items:center;padding:3px 0}
.row .k{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:12px ui-monospace,SFMono-Regular,Menlo,monospace}
.track{height:14px;background:var(--track);border-radius:0 4px 4px 0}.track i{display:block;height:100%;background:var(--bar);border-radius:0 4px 4px 0}
.n{text-align:right;font-variant-numeric:tabular-nums;font-size:.82rem}.n small{color:var(--dim);margin-left:6px}
.feed{max-height:560px;overflow:auto;margin:0;padding:0;list-style:none}
.feed li{display:grid;grid-template-columns:62px minmax(0,1fr);gap:8px;padding:7px 0;border-bottom:1px solid var(--line)}
.feed time{color:var(--dim);font-size:.78rem;font-variant-numeric:tabular-nums;padding-top:1px}
.feed b{font:600 12.5px ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}.feed p{margin:1px 0 0;color:var(--dim);font-size:.78rem;overflow-wrap:anywhere}
.pairs{display:grid;grid-template-columns:150px minmax(0,1fr);gap:5px 10px;margin:0}.pairs dt{color:var(--dim)}.pairs dd{margin:0;overflow-wrap:anywhere}
.none{color:var(--dim);margin:0}
.note{margin:10px 0 0;padding:8px 12px;border:1px solid var(--warn);border-radius:8px;color:var(--warn);font-weight:600}
.scroll{overflow-x:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{padding:5px 6px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap;font-size:.82rem}
th:first-child,td:first-child{text-align:left;white-space:normal;padding-left:0}th{color:var(--dim);font-weight:500;white-space:normal;vertical-align:bottom}
td b{font:600 12.5px ui-monospace,SFMono-Regular,Menlo,monospace;display:block}td small{color:var(--dim)}
tr.phase td{font-weight:600;font-size:.9rem;padding-top:14px}tr.zero td{color:var(--dim)}tr.zero td b{font-weight:400}
.meter{display:inline-block;width:44px;height:8px;margin-left:6px;background:var(--track);vertical-align:middle;text-align:left}.meter i{display:block;height:100%;background:var(--bar);border-radius:0 4px 4px 0}
</style></head><body><main>
<header><h1>First five minutes</h1><p class="sub">The metric server on this computer. Updates every 2 seconds.</p><div class="state" id="state" role="status"></div><p class="note" id="note" hidden></p></header>
<section class="tiles" id="tiles"></section>
<div class="cols">
  <section class="card"><h2>Events as they arrive</h2><ul class="feed" id="feed"></ul></section>
  <section class="card"><h2>Funnels</h2><div id="funnels"></div></section>
</div>
<section class="card" id="every"><h2>Every action on the list</h2><p class="sub">New devices that did each one at least once, by how they arrived, and the typical time on screen before they first did it. Demo-team activity is left out.</p><div class="scroll"><table id="actions"></table></div></section>
<section class="card"><h2>Friction and choices</h2><dl class="pairs" id="pairs"></dl></section>
</main>
<script>
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const secs = (s) => s == null ? "–" : s < 90 ? Math.round(s) + "s" : (s / 60).toFixed(1) + "m";
const pct = (n, of) => of ? Math.round(n / of * 100) + "%" : "–";
const list = (pairs) => pairs.length ? pairs.slice(0, 8).map(([k, v]) => k + " " + v).join(" · ") : "none";
let last = "";

function draw(d) {
  const a = d.analysis, s = d.status;
  const state = $("state"); state.replaceChildren(el("span", "", "Server running"));
  state.append(el("span", s.posthog && !s.paused ? "" : "off", !s.posthog ? "PostHog not connected: events are kept here" : s.paused ? "PostHog refused the key: forwarding paused" : "Forwarding to PostHog: " + s.forwarded + " sent, " + s.waiting + " waiting"));
  $("note").textContent = s.note || ""; $("note").hidden = !s.note;
  const tiles = [["New devices", a.newcomers], ["Made a first post", a.activated + (a.newcomers ? " · " + pct(a.activated, a.newcomers) : "")], ["Time to first post", secs(a.secondsToFirstPost)], ["Events received", d.total]];
  $("tiles").replaceChildren(...tiles.map(([k, v]) => { const t = el("div", "tile"); t.append(el("span", "", k), el("b", "", v)); return t; }));
  $("feed").replaceChildren(...(d.recent.length ? d.recent.map((e) => {
    const li = el("li"), body = el("div");
    li.append(el("time", "", new Date(e.t).toLocaleTimeString([], { hour12: false })), body);
    const props = Object.entries(e.props).map(([k, v]) => k + ": " + (Array.isArray(v) ? v.length + " steps" : v));
    body.append(el("b", "", e.name), el("p", "", [e.when, ...props, "on " + (e.screen || "?"), secs(e.active / 1000) + " in", e.demo ? "demo team" : "", a.installs > 1 ? "device " + e.device : ""].filter(Boolean).join(" · ")));
    return li;
  }) : [el("li", "none", "Nothing yet. Open the app and the first events show here.")]));
  const box = $("funnels"); box.replaceChildren();
  for (const f of a.funnels) {
    box.append(el("h3", "", f.name));
    const top = f.rows[0].people;
    if (!top) { box.append(el("p", "none", "Nobody here yet.")); continue; }
    for (const r of f.rows) {
      const row = el("div", "row"), track = el("div", "track"), fill = el("i"), n = el("div", "n", r.people);
      row.title = r.step + ": " + r.people + " of " + top + (r.seconds == null ? "" : ", typically " + secs(r.seconds) + " in");
      fill.style.width = (r.people / top * 100) + "%"; track.append(fill); n.append(el("small", "", pct(r.people, top)));
      row.append(el("div", "k", r.step), track, n); box.append(row);
    }
  }
  const head = el("tr");
  head.append(...["Action", "Found it alone (" + a.alone + ")", "Share", "Typical time", "Invited (" + a.invited + ")", "Share", "Typical time"].map((t) => el("th", "", t)));
  const rows = [head]; let phase = "";
  for (const x of a.actions) {
    if (x.phase !== phase) { phase = x.phase; const tr = el("tr", "phase"), td = el("td", "", phase); td.colSpan = 7; tr.append(td); rows.push(tr); }
    const tr = el("tr", x.alone.people || x.invited.people ? "" : "zero"), first = el("td");
    first.append(el("b", "", x.name), el("small", "", x.when)); tr.append(first);
    for (const [g, of] of [[x.alone, a.alone], [x.invited, a.invited]]) {
      const share = el("td", "", pct(g.people, of)), meter = el("span", "meter"), fill = el("i");
      fill.style.width = (of ? g.people / of * 100 : 0) + "%"; meter.append(fill); share.append(meter);
      tr.append(el("td", "", g.people), share, el("td", "", secs(g.seconds)));
    }
    rows.push(tr);
  }
  $("actions").replaceChildren(...rows);
  const pairs = [["Not posted yet, on", list(a.stoppedOn)], ["Their last action", list(a.lastThing)], ["Blocked by", list(a.blocked)], ["Sign-in errors", list(a.signInTrouble)], ["Gave up a post at", list(a.abandoned)], ["Errors", list(a.errors)], ["Path chosen", list(a.paths)], ["Walkthrough", list(a.tour)], ["Came by", list(a.entry.map((x) => [x.value, x.people]))], ["System", list(a.os.map((x) => [x.value, x.people]))]];
  $("pairs").replaceChildren(...pairs.flatMap(([k, v]) => [el("dt", "", k), el("dd", "", v)]));
}

async function poll() {
  try {
    const text = await (await fetch("dashboard.json", { cache: "no-store" })).text();
    if (text !== last) { draw(JSON.parse(text)); last = text; }
  } catch { last = ""; $("state").replaceChildren(el("span", "off", "Can't reach the server. Is it still running?")); }
  setTimeout(poll, 2000);
}
poll();
</script></body></html>`;
