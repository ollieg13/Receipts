// The FTUE ingest endpoint, written against the standard Request/Response objects so the same code runs under Node
// (node.mjs) and as a Cloudflare Worker (worker.mjs).
//   POST /v1/ftue   a batch of events from the app -> checked against catalog.mjs, cleaned, handed to the sink
//   GET  /health    is it up, and is PostHog configured
// The app is open to the world and a first visit happens before anyone signs in, so there is no login to rely on. What
// protects it: a fixed list of events and properties, size and rate limits, and an allowed-origins list.
import { EVENTS, CONTEXT, CODE_RE, SCREEN_RE, UUID_RE } from "./catalog.mjs";

// The counts behind these limits are kept in memory: a restart or another Worker instance starts them again.
// remember: how many event ids are kept to recognise one that is sent twice.
export const LIMITS = { bytes: 48000, batch: 40, perIpPerMinute: 90, perInstall: 400, perDay: 50000, remember: 20000 };
const WEEK = 7 * 86400000;

/** One value checked against its type in the catalog: the value (numbers rounded and held in range), or undefined if it doesn't fit. */
function clean(value, spec) {
  if (value === undefined || value === null) return undefined;
  switch (spec.type) {
    case "enum": return spec.values.includes(value) ? value : undefined;
    case "int": return typeof value === "number" && Number.isFinite(value) ? Math.min(spec.max, Math.max(spec.min, Math.round(value))) : undefined;
    case "bool": return typeof value === "boolean" ? value : undefined;
    case "code": return typeof value === "string" && CODE_RE.test(value) ? value : undefined;
    case "lang": return typeof value === "string" && /^[a-z]{2,3}$/.test(value) ? value : undefined;
    case "list": return Array.isArray(value) ? [...new Set(value.filter((v) => spec.values.includes(v)))] : undefined;
    default: return undefined;
  }
}
/** Only the listed properties of `source`, each cleaned. Everything else is left behind without an error. */
function pick(source, specs) {
  const out = {};
  if (!source || typeof source !== "object") return out;
  for (const [key, spec] of Object.entries(specs)) {
    const v = clean(Object.prototype.hasOwnProperty.call(source, key) ? source[key] : undefined, spec);
    if (v !== undefined) out[key] = v;
  }
  return out;
}
const whole = (v, max) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

/** Check one report from the app and turn it into flat, clean events. Throws a string if the report itself is no good. */
export function parseBatch(body, now = Date.now(), maxBatch = LIMITS.batch) {
  if (!body || typeof body !== "object" || body.v !== 1) throw "unknown report version";
  if (!UUID_RE.test(String(body.install)) || !UUID_RE.test(String(body.session))) throw "bad install or session id";
  if (!Array.isArray(body.events) || !body.events.length || body.events.length > maxBatch) throw "bad event list";
  const ctx = pick(body.ctx, CONTEXT);
  const build = typeof body.build === "string" && CODE_RE.test(body.build) ? body.build : "unknown";
  // a phone with a wrong clock: move its events onto the server's
  const skew = typeof body.sent === "number" && Math.abs(now - body.sent) > 120000 ? now - body.sent : 0;
  const events = []; let rejected = 0;
  for (const ev of body.events) {
    const spec = ev && typeof ev.n === "string" && Object.prototype.hasOwnProperty.call(EVENTS, ev.n) ? EVENTS[ev.n] : null;
    if (!spec || !UUID_RE.test(String(ev.id)) || typeof ev.t !== "number" || !Number.isFinite(ev.t)) { rejected++; continue; }
    events.push({
      id: String(ev.id).toLowerCase(), name: ev.n, t: Math.min(now + 60000, Math.max(now - WEEK, ev.t + skew)), received: now,
      install: String(body.install).toLowerCase(), session: String(body.session).toLowerCase(), build,
      ms: whole(ev.ms, WEEK), active: whole(ev.act, 86400000), seq: whole(ev.seq, 100000),
      screen: typeof ev.scr === "string" && SCREEN_RE.test(ev.scr) ? ev.scr : "", demo: ev.demo === true,
      ctx, props: pick(ev.p, spec.props),
    });
  }
  return { events, rejected };
}

/** a Map that forgets its oldest keys, so nothing here grows without end */
function bounded(size) {
  const m = new Map();
  return { get: (k) => m.get(k), has: (k) => m.has(k), set(k, v) { m.delete(k); m.set(k, v); if (m.size > size) m.delete(m.keys().next().value); } };
}

/**
 * sink(events) stores or forwards them. It resolves to { retry: [ids] } for any the app should send again, and throws if it
 * could take none of them (the app then keeps them all and tries later).
 */
export function createIngest({ sink, origins = [], now = Date.now, limits = {}, log = () => {}, status = () => ({}) }) {
  const L = { ...LIMITS, ...limits };
  const ips = bounded(5000), installs = bounded(20000), seen = bounded(L.remember);
  let day = "", today = 0;

  return async function handle(request, { ip = "" } = {}) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin") || "";
    const allowed = !origins.length || !origin || origins.includes(origin);
    const cors = origin && allowed ? { "access-control-allow-origin": origin, vary: "Origin" } : {};
    const reply = (status, body, extra = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...(body === null ? {} : { "content-type": "application/json" }), "cache-control": "no-store", ...cors, ...extra } });

    if (url.pathname === "/health" && request.method === "GET") return reply(200, { ok: true, ...status() });
    if (url.pathname !== "/v1/ftue") return reply(404, { error: "not found" });
    if (!allowed) return reply(403, { error: "origin not allowed" });
    if (request.method === "OPTIONS") return reply(204, null, { "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" });
    if (request.method !== "POST") return reply(405, { error: "POST only" });

    const at = now();
    if (ip) {
      let b = ips.get(ip);
      if (!b || at - b.start >= 60000) b = { start: at, n: 0 };
      b.n++; ips.set(ip, b);
      if (b.n > L.perIpPerMinute) return reply(429, { error: "slow down" }, { "retry-after": "60" });
    }
    if (+(request.headers.get("content-length") || 0) > L.bytes) return reply(413, { error: "too big" });
    let text, body;
    try { text = await request.text(); } catch { return reply(400, { error: "unreadable" }); }
    if (new TextEncoder().encode(text).length > L.bytes) return reply(413, { error: "too big" });
    try { body = JSON.parse(text); } catch { return reply(400, { error: "not JSON" }); }
    let parsed;
    try { parsed = parseBatch(body, at, L.batch); } catch (why) { return reply(400, { error: String(why) }); }

    const fresh = []; let duplicates = 0; const inThis = new Set();
    for (const ev of parsed.events) {
      if (seen.has(ev.id) || inThis.has(ev.id)) { duplicates++; continue; }
      inThis.add(ev.id); fresh.push(ev);
    }
    if (!fresh.length) return reply(200, { ok: true, accepted: 0, rejected: parsed.rejected, duplicates, retry: [] });

    const today_ = new Date(at).toISOString().slice(0, 10);
    if (today_ !== day) { day = today_; today = 0; }
    if (today + fresh.length > L.perDay) return reply(429, { error: "daily limit reached" }, { "retry-after": "3600" });
    const key = fresh[0].install, had = installs.get(key) || 0;
    // one device can't fill the log: past its allowance its events are accepted and thrown away, so it stops resending them
    const room = Math.max(0, L.perInstall - had), taken = fresh.slice(0, room);
    if (!taken.length) return reply(200, { ok: true, accepted: 0, rejected: parsed.rejected + fresh.length, duplicates, retry: [] });

    let retry = [];
    try { retry = ((await sink(taken)) || {}).retry || []; }
    catch (err) { log("couldn't take a report: " + (err && err.message)); return reply(503, { error: "try again later" }, { "retry-after": "30" }); }
    if (retry.length >= taken.length) return reply(503, { error: "try again later" }, { "retry-after": "30" });
    const again = new Set(retry);
    for (const ev of taken) if (!again.has(ev.id)) seen.set(ev.id, 1);
    const accepted = taken.length - again.size;
    installs.set(key, had + accepted); today += accepted;
    return reply(200, { ok: true, accepted, rejected: parsed.rejected + (fresh.length - taken.length), duplicates, retry: [...again] });
  };
}
