#!/usr/bin/env node
// The FTUE server under plain Node (no packages). It keeps its own copy of every event as one JSON line per event
// (ftue-data/events-<day>.ndjson, deleted after 90 days) and forwards them to PostHog from an outbox, so nothing is lost
// while PostHog is unreachable or before a key is set.
//   npm run ftue:server
//   npm run ftue:view      the same, plus a page at http://localhost:8790/ for watching events (this computer only)
// Environment:
//   PORT                   8790
//   FTUE_ORIGINS           comma-separated sites allowed to send, e.g. https://receipts-crew.web.app  (empty: any)
//   POSTHOG_API_KEY        the PostHog project token (phc_...). Without it, events are only kept here.
//   POSTHOG_HOST           https://us.i.posthog.com (default) or https://eu.i.posthog.com
//   FTUE_DATA              folder for the event log (./ftue-data)
//   FTUE_RETENTION_DAYS    90
//   FTUE_VIEW_NOTE         a line shown at the top of the view page, e.g. "Test runs, not real users"
//   FTUE_TRUST_PROXY       1 if it runs behind a proxy that sets x-forwarded-for (used only for rate limiting)
import { createServer } from "node:http";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createIngest, LIMITS } from "./core.mjs";
import { serveDashboard } from "./dashboard.mjs";
import { createPostHog, US_HOST } from "./posthog.mjs";

const lines = (file) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const asLines = (events) => events.map((e) => JSON.stringify(e) + "\n").join("");

/** The events on disk: one file per day, which is the server's own copy, and (with forward) an outbox of what PostHog hasn't got. */
export function createStore(dir, { forward = false, now = Date.now } = {}) {
  mkdirSync(dir, { recursive: true });
  const outbox = join(dir, "outbox.ndjson");
  return {
    dir, outbox,
    append(events) {
      appendFileSync(join(dir, `events-${new Date(now()).toISOString().slice(0, 10)}.ndjson`), asLines(events));
      if (forward) appendFileSync(outbox, asLines(events));
    },
    waiting: () => lines(outbox),
    /** take these ids off the outbox (anything appended meanwhile stays) */
    settle(ids) {
      if (!ids.length) return;
      const gone = new Set(ids), rest = lines(outbox).filter((e) => !gone.has(e.id));
      writeFileSync(outbox + ".tmp", asLines(rest)); renameSync(outbox + ".tmp", outbox);
    },
    /** delete day files older than the retention period */
    prune(days) {
      const cutoff = new Date(now() - days * 86400000).toISOString().slice(0, 10);
      let n = 0;
      for (const f of readdirSync(dir)) { const m = /^events-(\d{4}-\d{2}-\d{2})\.ndjson$/.exec(f); if (m && m[1] < cutoff) { unlinkSync(join(dir, f)); n++; } }
      const old = lines(outbox).filter((e) => e.received < now() - days * 86400000);
      this.settle(old.map((e) => e.id));
      return n;
    },
  };
}

/**
 * Starts the server and resolves once it listens. The outbox is written even without a PostHog key, so events collected before
 * the key is set are sent later. flush and resume are there for the tests.
 */
export async function startServer({ port = 8790, host = "0.0.0.0", dir = "ftue-data", origins = [], posthogKey = "", posthogHost = US_HOST, retentionDays = 90, trustProxy = false, view = false, viewNote = "", flushEveryMs = 5000, pauseMs = 600000, limits = {}, posthogOptions = {}, log = (m) => console.log(new Date().toISOString() + "  " + m) } = {}) {
  const posthog = posthogKey ? createPostHog({ key: posthogKey, host: posthogHost, log, ...posthogOptions }) : null;
  const store = createStore(resolve(dir), { forward: true });
  let forwarding = null, pausedUntil = 0, soon = null, forwarded = 0;

  // Sends the outbox in batches of 100. A refused key or a used-up quota pauses it for pauseMs (ten minutes); nothing is lost.
  async function forwardOnce() {
    if (!posthog || Date.now() < pausedUntil) return;
    for (let round = 0; round < 50; round++) {
      const batch = store.waiting().slice(0, 100);
      if (!batch.length) return;
      const r = await posthog.send(batch);
      store.settle([...r.sent, ...r.dropped]);
      forwarded += r.sent.length;
      if (r.paused) { pausedUntil = Date.now() + pauseMs; return; }
      if (r.retry.length) return; // the next tick tries again
    }
  }
  const flush = () => (forwarding ||= forwardOnce().catch((e) => log("forwarding failed: " + e.message)).finally(() => { forwarding = null; }));

  const status = () => ({ ...(view && viewNote ? { note: viewNote } : {}), posthog: !!posthog, paused: Date.now() < pausedUntil, waiting: posthog ? store.waiting().length : 0, forwarded });
  const handle = createIngest({
    origins, log, limits, status,
    sink: async (events) => { store.append(events); if (posthog && !soon) soon = setTimeout(() => { soon = null; flush(); }, 200); return { retry: [] }; },
  });

  const max = (limits.bytes || LIMITS.bytes) + 1;
  const server = createServer((req, res) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { if (size <= max) { chunks.push(c); size += c.length; } });
    req.on("end", async () => {
      try {
        if (view && serveDashboard(req, res, { dir: store.dir, status })) return;
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && !k.startsWith(":")) headers.set(k, v);
        headers.delete("content-length");
        const body = size > max ? "x".repeat(max) : Buffer.concat(chunks); // an oversized body is refused by the handler
        const request = new Request("http://ftue.local" + (req.url || "/"), { method: req.method, headers, ...(req.method === "GET" || req.method === "HEAD" ? {} : { body }) });
        const ip = (trustProxy && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "";
        const response = await handle(request, { ip }); // the address is only counted for rate limiting, never written down
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (err) { log("request failed: " + err.message); res.writeHead(500); res.end(); }
    });
  });
  await new Promise((ok, bad) => { server.once("error", bad); server.listen(port, host, ok); });

  const prune = () => { try { const n = store.prune(retentionDays); if (n) log(`deleted ${n} day file(s) older than ${retentionDays} days`); } catch (e) { log("couldn't prune: " + e.message); } };
  prune();
  const timers = [setInterval(flush, flushEveryMs), setInterval(prune, 6 * 3600000)];
  timers.forEach((t) => t.unref());
  return {
    server, store, flush, port: server.address().port,
    resume() { pausedUntil = 0; },
    async close() { timers.forEach(clearInterval); clearTimeout(soon); await forwarding; server.closeAllConnections?.(); await new Promise((r) => server.close(r)); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const origins = String(env.FTUE_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const view = process.argv.includes("--view");
  const s = await startServer({
    view, viewNote: env.FTUE_VIEW_NOTE || "", port: +(env.PORT || 8790), dir: env.FTUE_DATA || "ftue-data", origins, posthogKey: env.POSTHOG_API_KEY || "", posthogHost: env.POSTHOG_HOST || US_HOST,
    retentionDays: +(env.FTUE_RETENTION_DAYS || 90), trustProxy: env.FTUE_TRUST_PROXY === "1",
  });
  console.log(`FTUE server on http://localhost:${s.port}  (events kept in ${s.store.dir})`);
  if (view) console.log(`Watch events at http://localhost:${s.port}/  (this computer only)`);
  console.log(env.POSTHOG_API_KEY ? `Forwarding to PostHog at ${env.POSTHOG_HOST || US_HOST}` : "POSTHOG_API_KEY is not set: events are kept here and will be forwarded once it is.");
  if (!origins.length) console.log("FTUE_ORIGINS is not set: any website may send. Set it before putting this on the internet.");
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => s.close().then(() => process.exit(0)));
}
