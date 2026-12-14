// The stage for the live demo: one page (scripts/demo/stage.html) that shows several live phones side by side.
//
// Each phone is an <iframe> of the real app on its OWN origin (another port of 127.0.0.1, served by run.mjs's
// createDemoServer from the same demo/.site), so every phone has its own Firebase sign-in and localStorage, and they all
// talk to the same local emulators. This server only serves the stage page and what it needs:
//
//   GET  /                the stage page (scripts/demo/stage.html, read on every request so edits show on Cmd-R)
//   GET  /__stage.json    the show: phones [{key, member, label, sub, origin, startUrl, port}], scenes and beats, title and
//                         coming-next copy (demo/gullick/stage.json), the Day-1 invite settings (demo/gullick/day1.json)
//   GET  /__stage/state   polled by the page every second: {generation, boot, day1: {code} | null, clockOffset, beat}
//                         (server.lastPollAt: when a page last asked, so run.mjs doesn't open a second stage window)
//                         generation (or boot: this server started again) changes = the demo was reset: every phone
//                         reloads its start address
//   POST /__stage/reload  bumps the generation (run.mjs --reset calls it): every phone on the stage restarts
//   POST /__stage/beat    the page says which beat is showing ({scene, beat}); handed to onBeat() if one was given
//   POST /__stage/day1-reset  Shift+R in a scene with the Day-1 phone: onDay1Reset() frees the Day-1 email (run.mjs)
//                         (the POSTs: only from the stage page itself or a script on this Mac, never another web page)
//   GET  /__health        {app: "receipts-stage", ok: true}
//
// Usage (run.mjs does this):
//   import { createStageServer } from "./stage.mjs";
//   const s = createStageServer({ ports, familyFile, stageFile, day1File, getState });
//   s.listen(ports.stage, "127.0.0.1");
// getState() (may be async) returns {generation, day1Code, clockOffset}; without one the state is {0, null, 0}.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
export const STAGE_FILES = {
  html: path.join(HERE, "stage.html"),
  start: path.join(HERE, "start.html"),
  stage: path.join(ROOT, "demo", "gullick", "stage.json"),
  family: path.join(ROOT, "demo", "gullick", "family.json"),
  day1: path.join(ROOT, "demo", "gullick", "day1.json"),
};
export const STAGE_HOST = "127.0.0.1";
export const BRIDGE_SOURCE = "receipts-demo-bridge"; // what scripts/demo/demo-bridge.js puts in every message
const DEVICE = { width: 390, height: 844 };

const readJson = (file, what) => {
  let text;
  try { text = readFileSync(file, "utf8"); } catch (e) { throw new Error(`Can't read ${what} (${file}): ${e.code || e.message}`); }
  try { return JSON.parse(text); } catch (e) { throw new Error(`${what} (${file}) isn't valid JSON: ${e.message}`); }
};
const safeRead = (file) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };

/* "app" -> ports.app, "phones.1" -> ports.phones[1]; a plain number is used as it is. */
export function resolvePort(ports, ref) {
  if (typeof ref === "number" && Number.isInteger(ref)) return ref;
  const m = /^(app|stage|upload)$|^phones\.(\d)$/.exec(String(ref || ""));
  if (!m) throw new Error(`stage.json: a phone's "port" must be "app" or "phones.0".."phones.2", not ${JSON.stringify(ref)}`);
  const port = m[1] ? ports[m[1]] : (ports.phones || [])[Number(m[2])];
  if (!Number.isInteger(port)) throw new Error(`stage.json: the port set has no ${ref}`);
  return port;
}

/* Does scripts/demo/start.html understand ?fresh=1 (sign out and wipe this origin, for the Day-1 phone)? */
export function freshSupported(startHtml) { return /\.get\(\s*["']fresh["']\s*\)/.test(String(startHtml || "")); }

/* Everything the stage page needs, from the three JSON files and the port set. Pure: no files, no network. */
export function stageConfig({ ports, family, stage, day1 = null, freshOk = true, host = STAGE_HOST }) {
  if (!stage || !Array.isArray(stage.scenes) || !Array.isArray(stage.phones)) throw new Error("stage.json needs \"phones\" and \"scenes\" lists");
  const members = new Map(((family && family.members) || []).map((m) => [m.key, m]));
  const origin = (port) => `http://${host}:${port}`;
  const phones = stage.phones.map((p) => {
    if (!p || !/^[a-z0-9_-]+$/i.test(p.key || "")) throw new Error(`stage.json: every phone needs a "key" (letters and digits), got ${JSON.stringify(p && p.key)}`);
    const port = resolvePort(ports, p.port);
    const m = p.member ? members.get(p.member) : null;
    if (p.member && !m) throw new Error(`stage.json: phone ${p.key} is member ${JSON.stringify(p.member)}, who isn't in family.json`);
    let start = String(p.start || (p.member ? "/__start?as={member}" : "/"));
    let fallback = false;
    if (/[?&]fresh=/.test(start) && !freshOk) { start = String(p.fallbackStart || "/"); fallback = true; }
    start = start.split("{member}").join(encodeURIComponent(p.member || ""));
    if (!start.startsWith("/")) throw new Error(`stage.json: phone ${p.key}'s "start" must begin with /, not ${JSON.stringify(start)}`);
    return {
      key: p.key, member: p.member || null, label: p.label || (m && m.name) || p.key, sub: p.sub || "",
      port, origin: origin(port), startUrl: origin(port) + start, freshFallback: fallback,
    };
  });
  const byKey = new Map(phones.map((p) => [p.key, p]));
  const scenes = stage.scenes.map((s, i) => {
    const beats = (Array.isArray(s.beats) && s.beats.length ? s.beats : [{ id: s.key || "scene" + i }]).map((b, j) => ({
      id: String(b.id || "beat" + j), label: String(b.label || b.id || ""), caption: String(b.caption || ""), action: b.action ? String(b.action) : null,
    }));
    const scenePhones = (s.phones || []).map((sp) => {
      const ph = byKey.get(sp.key);
      if (!ph) throw new Error(`stage.json: scene ${s.key} shows phone ${JSON.stringify(sp.key)}, which isn't in "phones"`);
      // hold: "invite" = the phone stays locked (a lock screen over the app) in this scene until the Day-1 invite is sent
      const hold = sp.hold === "invite" ? "invite" : null;
      return { key: sp.key, size: Number(sp.size) > 0 ? Math.min(1.5, Number(sp.size)) : 1, sub: sp.sub != null ? String(sp.sub) : null, hold, holdNote: hold && sp.holdNote ? String(sp.holdNote) : "" };
    });
    const kind = s.kind || (scenePhones.length ? "phones" : "title");
    if (kind === "phones" && !scenePhones.length) throw new Error(`stage.json: scene ${s.key} is a phones scene with no phones`);
    return {
      key: String(s.key || "scene" + i), name: String(s.name || s.key || "Scene " + (i + 1)), kind, budgetSec: Number(s.budgetSec) || 0,
      phones: scenePhones, restartOnEnter: (s.restartOnEnter || []).filter((k) => byKey.has(k)), beats,
    };
  });
  let invite = null;
  if (day1 && day1.joinPath) {
    const invitee = phones.find((p) => p.member && p.member === day1.invitee) || null;
    const from = phones.find((p) => !p.member) || null; // the brand-new phone that makes the party on stage
    const fromName = (day1.account && day1.account.name) || "";
    invite = {
      phone: invitee ? invitee.key : null,
      fromPhone: from ? from.key : null,
      inviteeName: invitee ? invitee.label : String(day1.invitee || ""),
      joinPath: String(day1.joinPath), fromName,
      partyName: (day1.party && day1.party.name) || "",
    };
  }
  return {
    version: 1,
    party: family && family.party ? { name: family.party.name, code: family.party.code } : null,
    device: DEVICE,
    statusBar: stage.statusBar !== false,
    title: stage.title || {},
    comingNext: stage.comingNext || {},
    phones, scenes, invite,
    freshSupported: !!freshOk,
    bridge: { source: BRIDGE_SOURCE },
    pollMs: 1000,
  };
}

/* The invite address for a code, from day1.json's joinPath ("/?join={code}&from={name}"). */
export function invitePath(joinPath, code, fromName) {
  return String(joinPath).split("{code}").join(encodeURIComponent(code)).split("{name}").join(encodeURIComponent(fromName || ""));
}

const STAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-src http://127.0.0.1:* http://localhost:*",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

export function createStageServer({
  ports, familyFile = STAGE_FILES.family, stageFile = STAGE_FILES.stage, day1File = STAGE_FILES.day1,
  getState = null, onBeat = null, onDay1Reset = null, htmlFile = STAGE_FILES.html, startFile = STAGE_FILES.start, host = STAGE_HOST,
} = {}) {
  if (!ports || !Number.isInteger(ports.app) || !Array.isArray(ports.phones)) throw new Error("createStageServer needs the port set (scripts/demo/ports.mjs portSet())");
  let bumps = 0, lastBeat = null;
  const boot = Date.now(); // a new run of the demo = a reset, even for a stage page that stayed open
  const send = (req, res, status, type, body, extra = {}) => {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Length": Buffer.byteLength(body), ...extra });
    res.end(req.method === "HEAD" ? undefined : body);
  };
  const json = (req, res, status, obj) => send(req, res, status, "application/json; charset=utf-8", JSON.stringify(obj) + "\n");
  const readBody = (req, limit = 4096) => new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > limit) { body = ""; req.destroy(); } });
    req.on("end", () => resolve(body));
    req.on("error", () => resolve(""));
  });
  async function state() {
    let s = {};
    if (typeof getState === "function") {
      try { s = (await getState()) || {}; } catch (e) { s = { error: String(e && e.message || e) }; }
    }
    const code = typeof s.day1Code === "string" && /^[A-Z0-9]{5}$/.test(s.day1Code.trim().toUpperCase()) ? s.day1Code.trim().toUpperCase() : null;
    return {
      generation: (Number(s.generation) || 0) + bumps,
      boot,
      day1: code ? { code } : null,
      clockOffset: Number(s.clockOffset) || 0,
      beat: lastBeat,
      ...(s.error ? { error: s.error } : {}),
    };
  }
  /* A POST comes from the stage page itself (same origin) or from the demo's own scripts (no Origin, no Sec-Fetch-Site), on
     this machine's address. Never from another page open in the browser: a cross-site POST needs no preflight and would
     otherwise restart every phone on the stage. */
  const postAllowed = (req) => {
    const port = server.address() && server.address().port;
    if (![`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(String(req.headers.host || "").toLowerCase())) return false;
    const site = req.headers["sec-fetch-site"];
    if (site && site !== "same-origin" && site !== "none") return false;
    const origin = req.headers.origin;
    return !origin || origin === `http://${String(req.headers.host).toLowerCase()}`;
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const p = url.pathname;
      if (req.method === "POST") {
        if ((p === "/__stage/reload" || p === "/__stage/beat" || p === "/__stage/day1-reset") && !postAllowed(req)) { req.resume(); return json(req, res, 403, { error: "Only the stage page or the demo itself can do this." }); }
        if (p === "/__stage/reload") { bumps++; return json(req, res, 200, await state()); }
        if (p === "/__stage/day1-reset") { // Shift+R in a scene with the Day-1 phone: free the Day-1 email (run.mjs: prepareDay1)
          req.resume();
          if (typeof onDay1Reset !== "function") return json(req, res, 501, { ok: false, error: "This stage can't reset Day 1 (run npm run demo:day1-reset)." });
          let r;
          try { r = (await onDay1Reset()) || { ok: true }; } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }
          return json(req, res, r.ok === false ? 500 : 200, r);
        }
        if (p === "/__stage/beat") {
          let b = {};
          try { b = JSON.parse((await readBody(req)) || "{}"); } catch {}
          lastBeat = { scene: String(b.scene || ""), beat: String(b.beat || ""), at: Date.now() };
          if (typeof onBeat === "function") { try { await onBeat(lastBeat); } catch {} }
          return json(req, res, 200, { ok: true });
        }
        res.setHeader("Allow", "GET, HEAD");
        return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n");
      }
      if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD, POST"); return send(req, res, 405, "text/plain; charset=utf-8", "Method not allowed\n"); }
      if (p === "/" || p === "/index.html") return send(req, res, 200, "text/html; charset=utf-8", readFileSync(htmlFile, "utf8"), { "Content-Security-Policy": STAGE_CSP });
      if (p === "/__stage.json") {
        const cfg = stageConfig({
          ports, host,
          family: readJson(familyFile, "family.json"),
          stage: readJson(stageFile, "stage.json"),
          day1: (() => { try { return readJson(day1File, "day1.json"); } catch { return null; } })(),
          freshOk: freshSupported(safeRead(startFile)),
        });
        cfg.stageOrigin = `http://${host}:${ports.stage}`;
        return json(req, res, 200, cfg);
      }
      if (p === "/__stage/state") { server.lastPollAt = Date.now(); return json(req, res, 200, await state()); } // a stage page is open
      if (p === "/__health") return json(req, res, 200, { app: "receipts-stage", ok: true });
      if (p === "/favicon.ico") { res.writeHead(204, { "Cache-Control": "max-age=3600" }); return res.end(); }
      return send(req, res, 404, "text/plain; charset=utf-8", "Not found\n");
    } catch (e) {
      // a broken stage.json must say so on screen, not leave the page blank
      if (!res.headersSent) json(req, res, 500, { error: String(e && e.message || e) });
      else res.destroy();
    }
  });
  server.bumpGeneration = () => ++bumps;
  server.stageState = state;
  server.lastPollAt = 0; // when a stage page last asked for /__stage/state (run.mjs: don't open a second stage window)
  return server;
}
