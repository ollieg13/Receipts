// run.mjs's phone gateway (on by default with the stage): your own phone (PRESENTER link) and the audience's phones (AUDIENCE
// link, the QR code on the stage's lobby) on the same Wi-Fi, into the running demo.
// No emulators: the "emulators" here are two tiny servers that answer who they are (on a bare connection: their name; to an
// HTTP request: their name and the request, as JSON). The gateway listens on 127.0.0.1 but says it is at 10.77.0.5 (the
// address a phone would dial), so the tests send that Host header themselves. Every device here is 127.0.0.1, so the roles
// are tried one after the other (the gateway's address lists are cleared in between).
// The first thing on a scanned phone (the name it is dealt, the app's page with the film's question first, the sign-in script).
// Follow along (the audience's phones follow the film): the stage's show is a fake (getShow), follow.js a file of the test's.
// Playing (the interactive ad): the real room (room.mjs) with the film's real questions; a phone is a cookie, so several of
// them play from this one address.
//   DEMO_PORT_SET=8 node tests/demo-phone.test.mjs      (never set 0: that is the real demo's)
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync, existsSync } from "node:fs";
import { ROOT, portSet, portSetIndex } from "../scripts/demo/ports.mjs";
import { createStageServer, createPhotoBook, openRoom } from "../scripts/demo/stage.mjs";

const K = process.env.DEMO_PORT_SET ? portSetIndex() : 8;
if (K === 0) { console.error("tests/demo-phone.test.mjs binds the phone gateway's ports, so it never runs on port set 0 (the real demo). Use DEMO_PORT_SET=1..9."); process.exit(1); }
process.env.DEMO_PORT_SET = String(K);
const P = portSet(K);
const run = await import("../scripts/demo/run.mjs");

let passed = 0, failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log("  ok   " + name); }
  catch (e) { failed++; console.log("  FAIL " + name + "\n       " + String((e && e.message) || e).split("\n").slice(0, 5).join("\n       ")); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || "assertion failed"); }
function eq(a, b, msg) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || "not equal") + ": got " + JSON.stringify(a) + ", expected " + JSON.stringify(b)); }

const ADDR = "10.77.0.5", HOSTHDR = `${ADDR}:${P.mobile}`, TOKEN = "t0ken-for-the-phone-tests-0123456789", AUD = "audience-t0ken-for-the-tests-9876543210";
const family = JSON.parse(readFileSync(path.join(ROOT, "demo", "gullick", "family.json"), "utf8"));
const TMP = mkdtempSync(path.join(ROOT, "demo", ".logs", "phone-test-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));

// a site shaped like the real build: the CSP in index.html, the emulator line of app.js, firebase-config.js
const SITE = path.join(TMP, "site");
mkdirSync(SITE);
const APP_LINE = 'if (em) { auth.useEmulator("http://127.0.0.1:" + (em.auth || 9099)); fs.useEmulator("127.0.0.1", em.firestore || 8088); }';
writeFileSync(path.join(SITE, "index.html"), `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self' https://*.googleapis.com http://127.0.0.1:* http://localhost:* ws://127.0.0.1:*; worker-src 'self'"><title>Receipts</title></head><body><script src="app.js"></script></body></html>\n`);
writeFileSync(path.join(SITE, "app.js"), `"use strict";\n${APP_LINE}\n`);
writeFileSync(path.join(SITE, "firebase-config.js"), "window.RCPT_FIREBASE = " + JSON.stringify({ apiKey: "demo-key", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 } }) + ";\n");
mkdirSync(path.join(SITE, "firebasejs"));
writeFileSync(path.join(SITE, "firebasejs", "firebase-auth-compat.js"), 'var x = "http://127.0.0.1:* "; var y = useEmulator("http://127.0.0.1:");\n');

function request(p, { host = HOSTHDR, headers = {}, method = "GET", port = P.mobile, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { Host: host, ...headers }, timeout: 5000, agent: false }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => { const text = Buffer.concat(parts).toString(); let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("no answer in 5 s")));
    r.on("error", reject);
    r.end(body || undefined);
  });
}
/* what a TCP gateway gives back: the fake emulator's name, or "" when the gateway hangs up on us */
function dial(port) {
  return new Promise((resolve) => {
    const c = net.connect({ host: "127.0.0.1", port });
    let got = "";
    c.on("data", (d) => { got += d; c.end(); });
    c.on("error", () => resolve(got));
    c.on("close", () => resolve(got));
    c.setTimeout(3000, () => c.destroy());
  });
}
/* a bare connection gets the name at once; an HTTP request gets {emu, method, url, auth, body} (so a filtered request can be
   told from a forwarded one) */
const fakeEmulator = (name) => net.createServer((s) => {
  s.on("error", () => {});
  let buf = Buffer.alloc(0);
  const t = setTimeout(() => s.end(name), 500);
  s.on("data", (d) => {
    clearTimeout(t);
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    const head = buf.slice(0, i).toString(), [line, ...hs] = head.split("\r\n");
    const h = Object.fromEntries(hs.map((x) => [x.slice(0, x.indexOf(":")).toLowerCase(), x.slice(x.indexOf(":") + 1).trim()]));
    const len = Number(h["content-length"] || 0);
    if (buf.length < i + 4 + len) return;
    const [method, url] = line.split(" ");
    const out = JSON.stringify({ emu: name, method, url, auth: h.authorization || null, body: buf.slice(i + 4, i + 4 + len).toString() });
    s.end(`HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: ${Buffer.byteLength(out)}\r\nConnection: close\r\n\r\n${out}`);
  });
});
const listen = (s, port) => new Promise((res, rej) => { s.once("error", rej); s.listen(port, "127.0.0.1", () => res(s)); });
const close = (s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });

await check("the Mac changes its Wi-Fi: the gateway follows, also from no network at all, and tries a new address again", async () => {
  let list = [], at = null, fails = 0; const moves = [];
  const look = run.wifiWatch({ list: async () => list, at: () => at, move: async (to) => { moves.push(to); at = null; if (fails-- > 0) return false; at = to; return true; } });
  eq(await look(), false, "no network"); eq(moves, [], "nowhere to go");
  list = ["172.20.10.2"]; eq(await look(), true, "the hotspot came up"); eq(at, "172.20.10.2");
  list = ["10.0.0.7", "172.20.10.2"]; eq(await look(), false, "its address is still there: it stays"); eq(moves.length, 1);
  list = []; eq(await look(), false, "between two networks: it waits"); eq(at, "172.20.10.2");
  list = ["192.168.5.9"]; fails = 2; eq([await look(), await look(), await look()], [false, false, true], "an address that refuses at first"); eq(at, "192.168.5.9");
  list = ["192.168.6.1"]; fails = 99; moves.length = 0;
  for (let i = 0; i < 12; i++) await look();
  eq(moves.length, run.WIFI_TRIES, "it gives up on an address that never works");
  list = ["192.168.7.1"]; fails = 0; eq(await look(), true, "but not on the next one");
});
await check("the port sets give the phone gateway its own three ports (set 0: 5080 app, 5081 Firestore, 5082 Auth)", () => {
  eq([portSet(0).mobile, portSet(0).mobileFirestore, portSet(0).mobileAuth], [5080, 5081, 5082]);
  eq([P.mobile, P.mobileFirestore, P.mobileAuth], [20000 + 1000 * K + 80, 20000 + 1000 * K + 81, 20000 + 1000 * K + 82]);
});

await check("the gateway is on by default with the stage (no Wi-Fi: the demo goes on without it); --no-phone, --phone, --phone-ip", () => {
  eq([run.parseArgs([]).phone, run.parseArgs([]).phoneExplicit], [true, false]);
  eq(run.parseArgs(["--no-phone"]).phone, false);
  eq(run.parseArgs(["--classic"]).phone, false, "--classic: no stage, no lobby");
  eq([run.parseArgs(["--phone"]).phone, run.parseArgs(["--phone"]).phoneExplicit], [true, true]);
  const o = run.parseArgs(["--phone-ip", "192.168.1.9"]);
  eq([o.phone, o.phoneIp, o.phoneExplicit], [true, "192.168.1.9", true]);
});
await check("phone.json keeps both tokens (readable by you only); an older file keeps its presenter token and gets an audience token", () => {
  const f = path.join(TMP, "phone.json");
  const a = run.phoneTokens(f);
  assert(/^[A-Za-z0-9_-]{20,}$/.test(a.token) && /^[A-Za-z0-9_-]{20,}$/.test(a.audience) && a.token !== a.audience, JSON.stringify(Object.keys(a)));
  eq(run.phoneTokens(f), a, "the same codes next time");
  eq(statSync(f).mode & 0o777, 0o600);
  writeFileSync(f, JSON.stringify({ token: TOKEN }));
  const b = run.phoneTokens(f);
  eq(b.token, TOKEN, "the QR code your phone already knows keeps working");
  assert(b.audience && b.audience !== TOKEN, "an audience token was added");
  eq(JSON.parse(readFileSync(f, "utf8")), b);
});

await check("the real app has the emulator line the gateway rewrites, exactly once each", () => {
  const src = readFileSync(path.join(ROOT, "podium-or-penalty.html"), "utf8");
  eq(run.phoneRewriteProblems(src), []);
  eq(run.phoneRewriteProblems(APP_LINE), []);
  eq(run.phoneRewriteProblems("nothing here").length, 2, "a changed app is caught");
});

const fsEmu = await listen(fakeEmulator("FIRESTORE"), P.firestore);
const authEmu = await listen(fakeEmulator("AUTH"), P.auth);
let letIn = [];
let fakeShow = null; // what the stage server's stageState() would say: {generation, boot, player}
const FOLLOW_JS = path.join(TMP, "follow.js"); // the phone side of following along (absent until a test writes it)
const gw = await run.startPhoneGateway({
  address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE,
  ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth },
  onLetIn: (ip) => letIn.push(ip), getShow: () => fakeShow, followFile: FOLLOW_JS,
});
/* GET /__follow/stream (or any address) as an EventSource would: {status, headers, events [{event, data, comment, retry, t}],
   next(pred, ms): the next show event that pred likes (each event is handed out once, in order), close()} */
function sse(p, { host = HOSTHDR, headers = {}, port = P.mobile } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: p, headers: { Host: host, Accept: "text/event-stream", ...headers }, agent: false }, (res) => {
      const waiters = new Set();
      let buf = "";
      const out = {
        status: res.statusCode, headers: res.headers, events: [], text: "", closed: false, cursor: 0,
        close: () => new Promise((done) => { if (out.closed) return done(); res.once("close", done); r.destroy(); }),
        next: (pred = () => true, ms = 2000) => new Promise((ok, no) => {
          const w = { pred, ok, no, timer: setTimeout(() => { waiters.delete(w); no(new Error(`no such event in ${ms} ms (got ${JSON.stringify(out.events.slice(out.cursor).map((e) => e.data || e.comment))})`)); }, ms) };
          waiters.add(w); poke();
        }),
      };
      function poke() {
        for (const w of [...waiters]) {
          const i = out.events.findIndex((x, j) => j >= out.cursor && x.data && w.pred(x.data));
          if (i >= 0) { out.cursor = i + 1; clearTimeout(w.timer); waiters.delete(w); w.ok(out.events[i]); }
          else if (out.closed) { clearTimeout(w.timer); waiters.delete(w); w.no(new Error("the stream closed")); }
        }
      }
      res.setEncoding("utf8");
      res.on("data", (d) => {
        out.text += d; buf += d;
        for (let i; (i = buf.indexOf("\n\n")) >= 0;) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const e = { t: Date.now() };
          for (const line of block.split("\n")) {
            if (line.startsWith(":")) e.comment = line.slice(1).trim();
            else if (line.startsWith("event: ")) e.event = line.slice(7);
            else if (line.startsWith("data: ")) e.data = JSON.parse(line.slice(6));
            else if (line.startsWith("retry: ")) e.retry = Number(line.slice(7));
          }
          out.events.push(e);
        }
        poke();
      });
      res.on("close", () => { out.closed = true; poke(); });
      res.on("error", () => {});
      resolve(out);
    });
    r.on("error", reject);
    r.end();
  });
}
/* a phone's cookie jar: every answer's Set-Cookie goes in (a Max-Age of 0 takes one out) */
const jar = () => { const m = new Map(); return { take: (r) => { for (const c of [].concat(r.headers["set-cookie"] || [])) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); if (/Max-Age=0\b/.test(c)) m.delete(k); else m.set(k, v); } return r; }, get: (k) => m.get(k), get headers() { return { Cookie: [...m].map(([k, v]) => `${k}=${v}`).join("; ") }; } }; };
/* an ID token as the Auth emulator makes them (unsigned) */
const jwt = (uid) => `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: uid, user_id: uid, iss: "https://securetoken.google.com/demo-receipts" })).toString("base64url")}.`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await sleep(25); } return fn(); };

try {
  await check("the links: the presenter's (?t=, printed under READY) and the audience's (?a=, the stage lobby's QR code)", () => {
    eq(gw.url, `http://${ADDR}:${P.mobile}/?t=${TOKEN}`);
    eq(gw.audienceUrl, `http://${ADDR}:${P.mobile}/?a=${AUD}`);
  });

  await check("before the link: the app port says to scan the code, the emulator ports hang up, nothing leaks", async () => {
    for (const p of ["/", "/__phone", "/__start?as=ollie", "/firebase-config.js", "/app.js"]) {
      const r = await request(p);
      eq(r.status, 401, p);
      assert(/QR code/.test(r.text), p + ": says to scan the QR code");
      assert(!r.text.includes(family.party.code) && !r.text.includes(family.login.password), p + ": no party code or password");
    }
    eq(await dial(P.mobileFirestore), "", "Firestore gateway hung up");
    eq(await dial(P.mobileAuth), "", "Auth gateway hung up");
    eq(letIn, []);
  });

  await check("a wrong token, a wrong cookie or another Host name gets nothing", async () => {
    eq((await request("/?t=wrong")).status, 401);
    eq((await request("/?t=" + TOKEN.slice(0, -1) + "x")).status, 401);
    eq((await request("/", { headers: { Cookie: `${run.PHONE_COOKIE}=nope` } })).status, 401);
    eq((await request("/", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=nope; ${run.PHONE_COOKIE}=${AUD}` } })).status, 401, "the audience token is no presenter cookie");
    eq((await request("/?a=" + TOKEN)).status, 401, "the presenter's token is no audience link");
    eq((await request("/?a=")).status, 401);
    eq((await request("/?t=" + TOKEN, { host: `evil.example:${P.mobile}` })).status, 421, "DNS rebinding: only the literal address");
    eq((await request("/?t=" + TOKEN, { host: `127.0.0.1:${P.mobile}` })).status, 421, "not the Mac's own name either: the phone gateway is for the phone");
    eq([gw.allowed.size, gw.audience.size], [0, 0]);
  });

  await check("the link lets this device in: redirect to the chooser, cookie set, both emulators reachable", async () => {
    const r = await request("/?t=" + TOKEN);
    eq(r.status, 302); eq(r.headers.location, "/__phone");
    const cookie = String(r.headers["set-cookie"]);
    assert(cookie.startsWith(`${run.PHONE_COOKIE}=${TOKEN};`) && /HttpOnly/.test(cookie) && /SameSite=Strict/.test(cookie), cookie);
    eq(letIn, ["127.0.0.1"]);
    eq(await dial(P.mobileFirestore), "FIRESTORE");
    eq(await dial(P.mobileAuth), "AUTH");
  });

  await check("the chooser: Ollie first as you, all 13 people, and an invite link for someone new", async () => {
    const r = await request("/__phone");
    eq(r.status, 200);
    const keys = [...r.text.matchAll(/href="\/__start\?as=([a-z]+)"/g)].map((m) => m[1]);
    eq(keys[0], family.party.owner);
    eq(keys.slice().sort(), family.members.map((m) => m.key).sort());
    assert(r.text.includes(`/__start?fresh=1&amp;next=${encodeURIComponent(`/?join=${family.party.code}&from=`)}`), "the invite link for someone new");
  });

  await check("what the phone gets: the Mac's address in the CSP, app.js and the sign-in helper; the gateway's ports in the config", async () => {
    const html = (await request("/")).text;
    assert(html.includes(`http://127.0.0.1:* http://${ADDR}:* http://localhost:*`), "CSP connect-src: " + html.slice(0, 300));
    const fallback = (await request("/some/screen")).text;
    assert(fallback.includes(`http://${ADDR}:*`), "the app's address-without-extension fallback too");
    const js = (await request("/app.js")).text;
    assert(js.includes(`auth.useEmulator("http://${ADDR}:" + (em.auth || 9099)); fs.useEmulator("${ADDR}", em.firestore || 8088)`), js);
    assert(!js.includes("127.0.0.1"), "nothing left pointing at the phone itself");
    const cfg = (await request("/firebase-config.js")).text;
    const parsed = JSON.parse(/=\s*(\{[\s\S]*\})\s*;/.exec(cfg)[1]);
    eq(parsed.emulator, { auth: P.mobileAuth, firestore: P.mobileFirestore });
    const start = (await request("/__start?as=mom")).text;
    assert(start.includes(`useEmulator("http://${ADDR}:" + authPort()`), "the sign-in helper's Auth emulator");
    const data = JSON.parse(/<script id="demo-config" type="application\/json">([\s\S]*?)<\/script>/.exec(start)[1]);
    eq(data.firebase.emulator, { auth: P.mobileAuth, firestore: P.mobileFirestore }, "the helper's config");
    const sdk = (await request("/firebasejs/firebase-auth-compat.js")).text;
    assert(sdk.includes('useEmulator("http://127.0.0.1:")'), "the Firebase SDK itself is sent as it is");
    const raw = readFileSync(path.join(SITE, "app.js"), "utf8");
    assert(raw.includes('"http://127.0.0.1:"'), "nothing on disk changed");
  });

  await check("the demo's control routes aren't on the phone's port", async () => {
    for (const p of ["/__reset-begin", "/__reset-done", "/__live", "/__stage/reload"]) eq((await request(p, { method: "POST" })).status, 404, p);
  });

  await check("after a restart (allowed list empty) the cookie lets the same phone back in", async () => {
    gw.allowed.clear(); letIn = [];
    eq((await request("/")).status, 401);
    eq(await dial(P.mobileFirestore), "");
    eq((await request("/", { headers: { Cookie: `other=1; ${run.PHONE_COOKIE}=${TOKEN}` } })).status, 200);
    eq(letIn, ["127.0.0.1"]);
    eq(await dial(P.mobileFirestore), "FIRESTORE");
  });

  /* ---------------- the AUDIENCE (the stage lobby's QR code) ---------------- */
  const UIDS = Object.fromEntries(family.members.map((m) => [m.key, m.uid]));
  const owner = family.party.owner, ownerEmail = `${owner}@${family.login.emailDomain}`, momEmail = `mom@${family.login.emailDomain}`;
  const keyOf = async (j) => (await request("/__follow/cues.json", { headers: j.headers })).json.me.key;
  const crowdKeys = family.members.map((m) => m.key).filter((k) => k !== owner);
  await check("the audience link lets a device in as AUDIENCE, deals it a name and goes straight to the app's page; 'Change' is the chooser, without the owner or anyone new", async () => {
    gw.allowed.clear(); gw.audience.clear(); gw.dealt.clear(); letIn = [];
    const r = await request("/?a=" + AUD), j = jar(); j.take(r);
    eq([r.status, r.headers.location], [302, "/"]);
    const set = r.headers["set-cookie"];
    eq(set.map((c) => c.split("=")[0]), [run.AUDIENCE_COOKIE, run.DEVICE_COOKIE, run.FOLLOW_COOKIE]);
    assert(set[0].startsWith(`${run.AUDIENCE_COOKIE}=${AUD};`) && set.every((c) => /HttpOnly/.test(c) && /SameSite=Lax/.test(c)), set.join(" | "));
    assert(new Set([run.AUDIENCE_COOKIE, run.PHONE_COOKIE, run.DEVICE_COOKIE, run.FOLLOW_COOKIE]).size === 4, "cookies of their own");
    eq([gw.allowed.size, gw.audience.size, letIn], [0, 1, ["127.0.0.1"]]);
    assert(crowdKeys.includes(j.get(run.FOLLOW_COOKIE)), "one of the family, not the owner");
    const c = await request("/__phone");
    eq(c.status, 200);
    assert(/<h1>Who are you\?<\/h1>/.test(c.text) && !/<script|https?:/.test(c.text), "asks who they are; nothing to load");
    const keys = [...c.text.matchAll(/href="\/__start\?as=([a-z]+)"/g)].map((m) => m[1]);
    eq(keys.slice().sort(), crowdKeys.slice().sort(), "everyone but the owner");
    assert(!/fresh=|join=|someone new|invite/i.test(c.text), "no 'someone new'");
    assert(!c.text.includes(family.login.password), "no password");
  });
  await check("the deal: the one the fewest phones here are; the ones the film has no part for come first; a phone keeps its name (a second scan, a reload, a reset); 'Change' counts", async () => {
    gw.dealt.clear();
    const phones = [];
    for (let i = 0; i < 12; i++) { const j = jar(); j.take(await request("/?a=" + AUD)); phones.push(j); }
    const got = phones.map((j) => j.get(run.FOLLOW_COOKIE));
    eq(got.slice().sort(), crowdKeys.slice().sort(), "twelve phones: each of the family once, never the owner");
    eq(got.slice(-2).sort(), ["joe", "matthew"], "the two the room judges come last"); eq(got.slice(-5, -2).sort(), ["grandma", "mom", "nick"]);
    const j = phones[3], me = got[3];
    j.take(await request("/?a=" + AUD, { headers: j.headers })); eq(j.get(run.FOLLOW_COOKIE), me, "scanned again: the same phone, the same name");
    gw.dealt.clear(); eq(await keyOf(j), me, "its cookie says so, even to a demo that was started again"); eq((await request("/", { headers: j.headers })).headers["set-cookie"], undefined);
    gw.dealt.clear(); const a = jar(), b = jar(), c = jar();
    a.take(await request("/?a=" + AUD)); b.take(await request("/?a=" + AUD));
    const ch = await request("/__start?as=tracy", { headers: b.headers }); b.take(ch);
    eq([ch.status, ch.headers.location, b.get(run.FOLLOW_COOKIE), await keyOf(b)], [302, "/", "tracy", "tracy"], "Change: back to the app's page, as that person");
    c.take(await request("/?a=" + AUD)); assert(![a, b].some((x) => x.get(run.FOLLOW_COOKIE) === c.get(run.FOLLOW_COOKIE)), "nobody's double while someone is free");
    const d = run.dealer(family), full = []; for (let i = 0; i < 30; i++) full.push(d(full));
    eq([Math.max(...crowdKeys.map((k) => full.filter((x) => x === k).length)), Math.min(...crowdKeys.map((k) => full.filter((x) => x === k).length))], [3, 2], "thirty phones: two or three of each");
  });
  await check("an audience phone can't become the owner or join: /__start as the owner or without ?as=, ?fresh, ?next, ?join, an unknown member: 403", async () => {
    for (const p of [`/__start?as=${owner}`, `/__start?as=${owner.toUpperCase()}`, "/__start", "/__start/", "/__start?as=", "/__start?fresh=1", "/__start?fresh=1&as=mom",
      `/__start?fresh=1&next=${encodeURIComponent("/?join=" + family.party.code)}`, "/__start?as=mom&next=/x", `/?join=${family.party.code}&from=Ollie`, "/some/screen?join=ABCDE", "/__start?as=nobody",
      `/%5F%5Fstart?as=${owner}`, `/%5f%5fstart`, `/__st%61rt?fresh=1`, `/__start%2F?as=${owner}`]) {
      const r = await request(p);
      eq(r.status, 403, p);
      assert(/Not on an audience phone/.test(r.text) && r.text.includes('href="/__phone"'), p + ": says why, links back to the family");
    }
  });
  await check("an encoded address is judged as the phone server reads it: /__ addresses other than /__start stay closed, odd ones get 400", async () => {
    for (const p of ["/%5F%5Freset-begin", "/%5F_live", "/_%5Fstage/reload"]) eq((await request(p, { method: "POST" })).status, 404, p);
    for (const p of ["/%255F%255Fstart?as=" + owner, "/x%2F..%2F__start", "/%E0%A4%A"]) eq((await request(p)).status, 400, p);
  });
  await check("the app's page on an audience phone: the film's layer first, then who it is, then the app; nothing from the internet holds it up; the text travels gzipped", async () => {
    gw.allowed.clear(); gw.audience.clear(); const j = jar(); j.take(await request("/?a=" + AUD));
    const r = await request("/", { headers: j.headers }), t = r.text, at = (x) => t.indexOf(x);
    assert(at("<body>") > 0 && at("<body>") < at(run.FOLLOW_TAG) && at(run.FOLLOW_TAG) < at(run.SIGNIN_TAG) && at(run.SIGNIN_TAG) < at('<script src="app.js'), "the order");
    assert(!/<link rel="stylesheet" href="https:/.test(t), "no stylesheet from elsewhere before the first picture");
    const real = run.audiencePage('<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=A&amp;display=swap">\n<link rel="stylesheet" href="app.css"></head><body class="x"><div id="app"></div></body></html>');
    assert(!real.includes("googleapis") && real.includes('href="app.css"') && real.indexOf(run.FOLLOW_TAG) > real.indexOf('<body class="x">'), real);
    eq(run.audiencePage(real), real, "once");
    const raw = await new Promise((ok, no) => http.get({ host: "127.0.0.1", port: P.mobile, path: "/__follow/cues.json", headers: { Host: HOSTHDR, "Accept-Encoding": "gzip, deflate", ...j.headers }, agent: false }, (x) => { const b = []; x.on("data", (d) => b.push(d)); x.on("end", () => ok({ headers: x.headers, body: Buffer.concat(b) })); }).on("error", no));
    eq([raw.headers["content-encoding"], raw.headers.vary, Number(raw.headers["content-length"])], ["gzip", "Accept-Encoding", raw.body.length]);
    eq(JSON.parse(gunzipSync(raw.body)).version, 1); eq((await request("/__follow/cues.json", { headers: j.headers })).headers["content-encoding"], undefined, "only for who asks");
  });
  await check("GET /__follow/signin.js: signs in the one person this phone is (it knows nobody else, least of all the owner), starts them fresh in this browser, retries; not for another page or the presenter", async () => {
    const j = jar(); j.take(await request("/?a=" + AUD)); j.take(await request("/__start?as=grandma", { headers: j.headers }));
    const r = await request("/__follow/signin.js", { headers: j.headers });
    eq([r.status, r.headers["content-type"], r.headers["cache-control"]], [200, "text/javascript; charset=utf-8", "no-store"]);
    eq(family.members.filter((m) => r.text.includes(m.uid) || r.text.includes(`"${m.key}@`)).map((m) => m.key), ["grandma"]);
    for (const site of ["cross-site", "same-site", "none"]) eq((await request("/__follow/signin.js", { headers: { ...j.headers, "Sec-Fetch-Site": site } })).status, 403, site);
    eq((await request("/__follow/signin.js", { headers: { ...j.headers, "Sec-Fetch-Site": "same-origin" } })).status, 200);
    // the script in a browser of the test's: localStorage, the app's Firebase that turns up later, a sign-in that fails twice
    const play = async (store, user, n) => {
      const calls = [], timers = [], ls = { get length() { return Object.keys(store).length; }, key: (i) => Object.keys(store)[i], getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } };
      let fails = 2; const win = {};
      const auth = { onAuthStateChanged: (f) => { setImmediate(() => f(user)); return () => calls.push("off"); }, signOut: async () => { calls.push("out"); }, signInWithEmailAndPassword: async (e, pw) => { calls.push([e, pw === family.login.password]); if (fails-- > 0) throw new Error("not yet"); } };
      new Function("window", "localStorage", "document", "setInterval", "clearInterval", "setTimeout", "console", r.text)(win, ls, { addEventListener: () => {} }, (f) => { timers.push(f); return 1; }, () => { timers.length = 0; }, (f) => setImmediate(f), { warn: () => {} });
      timers[0](); eq(calls, [], "it waits for the app"); win.firebase = { apps: [], auth: () => auth }; timers[0](); eq(calls, []); win.firebase.apps.push({}); timers[0]();
      await until(() => calls.length >= n, 3000); await sleep(40); return calls;
    };
    const code = family.party.code, G = family.members.find((m) => m.key === "grandma"), email = `grandma@${family.login.emailDomain}`;
    const store = { "demo:as": "someone", [`rcpt:seen:${code}`]: "9", "rcpt:draft:x": "y", "rcpt:invite": "ZZZZZ", other: "stays" };
    eq(await play(store, { uid: "someone" }, 5), ["off", "out", [email, true], [email, true], [email, true]], "out of the last one, then in, until it works");
    eq([store["demo:as"], store[`rcpt:seen:${code}`], store["rcpt:draft:x"], store["rcpt:invite"], store.other, store["rcpt:lastParty"], store[`rcpt:welcomed:${code}`], Math.abs(Number(store[`rcpt:actseen:${code}`]) - Date.now()) < 40 * 86400e3], [G.uid, undefined, undefined, undefined, "stays", code, "1", true]);
    store["rcpt:draft:x"] = "mine"; eq(await play(store, { uid: G.uid }, 1), ["off"], "a reload: in already"); eq(store["rcpt:draft:x"], "mine");
    gw.allowed.clear(); gw.audience.clear(); eq((await request("/?t=" + TOKEN)).status, 302); eq((await request("/__follow/signin.js")).status, 404, "the presenter's phone has its own sign-in page");
    gw.allowed.clear(); gw.audience.clear(); eq((await request("/__follow/signin.js", { headers: { Cookie: `${run.FOLLOW_COOKIE}=mom` } })).status, 401, "a device nobody let in"); await request("/?a=" + AUD);
  });
  await check("GET /__follow/awake.mp4: a small H.264 + AAC clip, with the byte ranges an iPhone asks for", async () => {
    const clip = readFileSync(run.PATHS.awake), get = (Range, method = "GET") => new Promise((ok, no) => { const q = http.request({ host: "127.0.0.1", port: P.mobile, path: "/__follow/awake.mp4", method, headers: { Host: HOSTHDR, "Accept-Encoding": "gzip", ...(Range ? { Range } : {}) }, agent: false }, (x) => { const b = []; x.on("data", (d) => b.push(d)); x.on("end", () => ok({ status: x.statusCode, headers: x.headers, body: Buffer.concat(b) })); }); q.on("error", no); q.end(); });
    assert(clip.length < 100000 && clip.includes("avc1") && clip.includes("mp4a") && clip.indexOf("moov") < clip.indexOf("mdat"), "a picture and a sound track, the index first");
    const all = await get(); eq([all.status, all.headers["content-type"], all.headers["accept-ranges"], all.headers["content-encoding"], all.body.equals(clip)], [200, "video/mp4", "bytes", undefined, true]);
    const two = await get("bytes=0-1"); eq([two.status, two.headers["content-range"], two.headers["content-length"], two.body.length], [206, `bytes 0-1/${clip.length}`, "2", 2]);
    const rest = await get("bytes=100-"); assert(rest.status === 206 && rest.body.equals(clip.subarray(100)), "from 100 on");
    const tail = await get("bytes=-50"); assert(tail.status === 206 && tail.body.equals(clip.subarray(-50)), "the last 50");
    const off = await get(`bytes=${clip.length}-`); eq([off.status, off.headers["content-range"]], [416, `bytes */${clip.length}`]);
    eq((await get(null, "HEAD")).body.length, 0);
  });
  await check("an audience phone's Auth: signing in as a family member (not the owner), lookup and token refresh go through; sign-up, the owner, admin don't", async () => {
    const A = (p, o = {}) => request(p, { port: P.mobileAuth, host: `${ADDR}:${P.mobileAuth}`, method: "POST", ...o, headers: { "Content-Type": "application/json", Origin: `http://${HOSTHDR}`, ...(o.headers || {}) } });
    const signIn = (email) => A("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", { body: JSON.stringify({ email, password: "x", returnSecureToken: true }) });
    const yes = await signIn(momEmail);
    eq([yes.status, yes.json.emu, yes.json.url], [200, "AUTH", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key"]);
    eq(JSON.parse(yes.json.body).email, momEmail, "the body reaches the emulator as it was sent");
    for (const email of [ownerEmail, ownerEmail.toUpperCase(), "ollie@example.com", "someone@new.example", ""]) {
      const r = await signIn(email);
      eq(r.status, 403, "sign in as " + JSON.stringify(email));
      eq([r.json && r.json.error.message, r.headers["access-control-allow-origin"]], ["OPERATION_NOT_ALLOWED", `http://${HOSTHDR}`], "an error the SDK and the browser can read");
    }
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:lookup?key=demo-key", { body: "{}" })).json.emu, "AUTH");
    eq((await A("/securetoken.googleapis.com/v1/token?key=demo-key", { body: "grant_type=refresh_token&refresh_token=x" })).json.emu, "AUTH");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-key", { method: "OPTIONS" })).json.emu, "AUTH", "a CORS preflight goes through");
    for (const p of ["accounts:signUp", "accounts:signInWithCustomToken", "accounts:signInWithIdp", "accounts:signInWithEmailLink", "accounts:update", "accounts:delete", "accounts:sendOobCode", "accounts:resetPassword"])
      eq((await A(`/identitytoolkit.googleapis.com/v1/${p}?key=demo-key`, { body: "{}" })).status, 403, p);
    eq((await A("/emulator/v1/projects/demo-receipts/accounts", { method: "DELETE" })).status, 403, "wiping every account");
    for (const p of ["/%65mulator/v1/projects/demo-receipts/accounts", "/%2565mulator/v1/projects/demo-receipts/accounts", "/emulator", "/x/../emulator/v1/projects/demo-receipts/accounts"])
      eq((await A(p, { method: "DELETE" })).status, 403, "DELETE " + p);
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts%3AsignUp?key=demo-key", { body: "{}" })).status, 403, "an encoded sign-up");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts%3AsignInWithPassword?key=demo-key", { body: JSON.stringify({ email: ownerEmail, password: "x" }) })).status, 403, "an encoded sign-in as the owner");
    eq((await A("/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key", { headers: { "X-HTTP-Method-Override": "DELETE" }, body: JSON.stringify({ email: momEmail, password: "x" }) })).status, 403, "a method override");
    eq((await A("/identitytoolkit.googleapis.com/v1/projects/demo-receipts/accounts:batchGet", { method: "GET", headers: { Authorization: "Bearer owner" } })).status, 403, "the admin token");
    eq((await A("/identitytoolkit.googleapis.com/v1/projects/demo-receipts/accounts:query", { body: "{}" })).status, 403, "admin routes");
  });
  await check("an audience phone's Firestore: a family member's own requests go through; the owner's token, 'owner', strangers and admin routes don't", async () => {
    const F = (p, o = {}) => request(p, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, ...o });
    const ch = "/google.firestore.v1.Firestore/Listen/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)";
    const hdr = (t) => "&%24httpHeaders=" + encodeURIComponent(`X-Goog-Api-Client:gl-js/ fire/10.14.1\r\nContent-Type:text/plain\r\nAuthorization:Bearer ${t}\r\n`);
    const doc = "/v1/projects/demo-receipts/databases/(default)/documents/parties/GLKFM";
    eq((await F(ch + hdr(jwt(UIDS.mom)))).json.emu, "FIRESTORE", "Mom's WebChannel");
    eq((await F(ch)).json.emu, "FIRESTORE", "signed out (the rules decide)");
    eq((await F(doc, { headers: { Authorization: "Bearer " + jwt(UIDS.grandma) } })).json.emu, "FIRESTORE", "REST as Grandma");
    const listen = "count=1&ofs=0&req0___data__=" + encodeURIComponent(JSON.stringify({ database: "projects/demo-receipts/databases/(default)", addTarget: { targetId: 2 } }));
    const post = await F(ch + hdr(jwt(UIDS.joe)), { method: "POST", body: listen });
    eq([post.json.emu, post.json.body], ["FIRESTORE", listen], "a body goes through exactly as sent");
    // what the SDK really sends (encodeInitMessageHeaders): the token in the first POST's body, headers=
    const init = (t) => "headers=" + encodeURIComponent(`X-Goog-Api-Client:gl-js/ fire/12.0\r\nContent-Type:text/plain\r\nAuthorization:Bearer ${t}\r\n`) + "&" + listen;
    eq((await F(ch, { method: "POST", body: init(jwt(UIDS.mom)) })).json.emu, "FIRESTORE", "Mom's token in the body");
    for (const [what, t] of [["the owner's token in the body", jwt(UIDS[owner])], ["'owner' in the body", "owner"], ["a stranger in the body", jwt("someone-new-123")]])
      eq((await F(ch, { method: "POST", body: init(t) })).status, 403, what);
    eq((await F(ch, { method: "POST", body: init(jwt(UIDS.mom)).replace("Authorization", "authorization") })).json.emu, "FIRESTORE", "any case of the header's name");
    eq((await F(ch, { method: "POST", body: "headers=" + encodeURIComponent(`AUTHORIZATION:Bearer ${jwt(UIDS[owner])}\r\n`) + "&" + listen })).status, 403, "AUTHORIZATION in capitals");
    for (const [what, body] of [["a key the SDK never sends", "count=1&ofs=0&req0_type=x"], ["a repeated key", listen + "&req0___data__=" + encodeURIComponent("{}")],
      ["data that isn't JSON", "count=1&ofs=0&req0___data__=x"], ["a bad escape", "count=1&ofs=0&req0___data__=%E0%A4%A"]])
      eq((await F(ch, { method: "POST", body })).status, 403, what);
    for (const [what, q] of [["$req in the query", "&%24req=" + encodeURIComponent("count=1&ofs=0&req0___data__={}")], ["$httpMethod", "&%24httpMethod=DELETE"], ["req0 in the query", "&req0___data__=%7B%7D"]])
      eq((await F(ch + q)).status, 403, what);
    eq((await F(ch, { headers: { "X-HTTP-Method-Override": "DELETE" } })).status, 403, "a method override");
    eq((await F(ch, { method: "POST", headers: { "Content-Encoding": "gzip" }, body: listen })).status, 403, "an encoded body");
    for (const [what, p, headers] of [["the owner's WebChannel", ch + hdr(jwt(UIDS[owner])), {}], ["'owner' in the WebChannel", ch + hdr("owner"), {}],
      ["'owner' as a header", doc, { Authorization: "Bearer owner" }], ["the owner via REST", doc, { Authorization: "Bearer " + jwt(UIDS[owner]) }],
      ["a stranger (a new account)", doc, { Authorization: "Bearer " + jwt("someone-new-123") }], ["not a JWT", doc, { Authorization: "Bearer abc" }]])
      eq((await F(p, { headers })).status, 403, what);
    eq((await F("/emulator/v1/projects/demo-receipts/databases/(default)/documents", { method: "DELETE" })).status, 403, "wiping the database");
    // the emulator decodes the path: an encoded or odd address is judged as it decodes, or refused
    for (const p of ["/%65mulator/v1/projects/demo-receipts/databases/(default)/documents", "/%2565mulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/EMULATOR/v1/projects/demo-receipts/databases/(default)/documents", "//emulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/v1/../emulator/v1/projects/demo-receipts/databases/(default)/documents", "/google.firestore.v1.Firestore/Listen/channel/../../../emulator/v1/projects/demo-receipts/databases/(default)/documents",
      "/%2e%2e/emulator/v1/projects/demo-receipts/databases/(default)/documents", "/emulator%2Fv1%2Fprojects/x", "/x", "/"])
      eq((await F(p, { method: "DELETE" })).status, 403, "DELETE " + p);
    eq((await F("/google.firestore.v1.Firestore/Listen/%63hannel?VER=8" + hdr(jwt(UIDS.mom)))).json.emu, "FIRESTORE", "an encoded letter of an app address is that address");
  });
  await check("an audience phone may react and comment, but not post, vote, void or touch members (the show's points and vote are the stage's): on the Write stream such a write is re-aimed at audience-refused/ (the rules refuse it, the stream goes on); REST gets a 403", async () => {
    const F = (p, o = {}) => request(p, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, ...o });
    const wch = "/google.firestore.v1.Firestore/Write/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)&SID=s1&RID=2&AID=0&TYPE=xmlhttp"
      + "&%24httpHeaders=" + encodeURIComponent(`Authorization:Bearer ${jwt(UIDS.mom)}\r\n`);
    const docs = "projects/demo-receipts/databases/(default)/documents/";
    const code = family.party.code;
    const write = (...names) => "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ streamToken: "t", writes: names.map((n) => ({ update: { name: docs + n, fields: {} } })) }));
    for (const ok of [`parties/${code}/reactions/e1`, `parties/${code}/comments/c1`, `users/${UIDS.mom}/parties/${code}`]) {
      const r = await F(wch, { method: "POST", body: write(ok) });
      eq([r.status, r.json && r.json.emu, r.json && r.json.body], [200, "FIRESTORE", write(ok)], ok + " (the body exactly as sent)");
    }
    for (const bad of [`parties/${code}/log/p1`, `parties/${code}/punishments/2026-W51`, `parties/${code}/members/${UIDS.mom}`, `parties/${code}`,
      `parties/${code}/media/m1`, `users/${UIDS[owner]}/parties/${code}`]) {
      const r = await F(wch, { method: "POST", body: write(`parties/${code}/reactions/e1`, bad) });
      eq([r.status, r.json && r.json.emu], [200, "FIRESTORE"], bad + ": the stream goes on");
      const sent = JSON.parse(new URLSearchParams(r.json.body).get("req0___data__"));
      eq(sent.writes.map((w) => w.update.name.slice(docs.length)), [`parties/${code}/reactions/e1`, "audience-refused/" + bad.replace(/\//g, "~")], bad);
    }
    const rest = "/v1/projects/demo-receipts/databases/(default)/documents/";
    const auth = { Authorization: "Bearer " + jwt(UIDS.grandma) };
    eq((await F(rest + `parties/${code}/log/p1`, { method: "PATCH", headers: auth, body: "{}" })).status, 403, "REST: a post");
    eq((await F(rest + `parties/${code}/punishments/w`, { method: "DELETE", headers: auth })).status, 403, "REST: deleting a vote");
    const c = await F(rest.slice(0, -1) + ":commit", { method: "POST", headers: auth, body: JSON.stringify({ writes: [{ delete: docs + `parties/${code}/log/p1` }] }) });
    eq(c.status, 403, "REST commit: deleting a post");
    eq((await F(rest + `parties/${code}/reactions/e1`, { method: "PATCH", headers: auth, body: "{}" })).status, 403, "REST: even a reaction (the app writes on the stream)");
    eq((await F(rest + `parties/${code}/comments`, { method: "POST", headers: auth, body: "{}" })).status, 403, "REST: a new document");
    eq((await F(rest.slice(0, -1) + ":batchWrite", { method: "POST", headers: auth, body: "{}" })).status, 403, "REST: batchWrite");
    eq((await F(rest + `parties/${code}`, { headers: auth })).json.emu, "FIRESTORE", "REST: reading goes through");
    eq((await F(rest.slice(0, -1) + ":runQuery", { method: "POST", headers: auth, body: "{}" })).json.emu, "FIRESTORE", "REST: a query goes through");
    // the stream, judged on its JSON: an escaped name, a repeated key, an encoded path all name the same document
    const escaped = "count=1&ofs=4&req0___data__=" + encodeURIComponent(`{"streamToken":"t","writes":[{"update":{"name":"${(docs + `parties/${code}/log/p1`).replace(/\//g, "\\/")}","fields":{}}}]}`);
    const e = await F(wch, { method: "POST", body: escaped });
    eq(JSON.parse(new URLSearchParams(e.json.body).get("req0___data__")).writes[0].update.name, docs + "audience-refused/" + `parties/${code}/log/p1`.replace(/\//g, "~"), "an escaped name (\\/) is the same name");
    for (const [first, last] of [[`parties/${code}/reactions/e1`, `parties/${code}/log/p1`], [`parties/${code}/log/p1`, `parties/${code}/reactions/e1`]]) {
      const dup = "count=1&ofs=4&req0___data__=" + encodeURIComponent(`{"writes":[{"update":{"name":"${docs + first}","name":"${docs + last}","fields":{}}}]}`);
      const sent = (await F(wch, { method: "POST", body: dup })).json.body;
      const v = decodeURIComponent(sent.split("req0___data__=")[1]);
      eq((v.match(/"name"/g) || []).length, 1, "the emulator gets one name, the one that was checked");
      eq(JSON.parse(v).writes[0].update.name, docs + (/log/.test(last) ? "audience-refused/" + last.replace(/\//g, "~") : last), "a repeated key: " + last);
    }
    const enc = await F(wch.replace("/Write/channel", "/Write/%63hannel"), { method: "POST", body: write(`parties/${code}/log/p1`) });
    eq(JSON.parse(new URLSearchParams(enc.json.body).get("req0___data__")).writes[0].update.name.slice(docs.length), "audience-refused/" + `parties/${code}/log/p1`.replace(/\//g, "~"), "Write/%63hannel is the Write stream");
    const odd = await F(wch, { method: "POST", body: "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ writes: [{ update: { name: docs + `parties/${code}/reactions/e1` }, delete: docs + `parties/${code}/log/p1` }] })) });
    eq(JSON.parse(new URLSearchParams(odd.json.body).get("req0___data__")).writes[0].update.name.slice(docs.length), "audience-refused/write", "a write with two operations names nothing allowed");
  });
  await check("presenter rights win: the presenter's link or cookie on an audience device makes it the presenter's (plain pass-through) again", async () => {
    eq((await request(`/__start?as=${owner}`)).status, 403);
    eq((await request("/?t=" + TOKEN)).status, 302);
    eq([gw.allowed.has("127.0.0.1"), gw.audience.has("127.0.0.1")], [true, false]);
    eq((await request(`/__start?as=${owner}`)).status, 200, "the presenter may be the owner");
    assert(/Or as someone new/.test((await request("/__phone")).text), "the presenter's chooser");
    eq(await dial(P.mobileFirestore), "FIRESTORE", "a plain pass-through");
    eq((await request("/?a=" + AUD)).status, 302); eq(gw.allowed.has("127.0.0.1"), true, "opening the audience link too takes nothing away");
    gw.allowed.clear(); gw.audience.clear();
    assert((await request("/__phone", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=${AUD}; ${run.PHONE_COOKIE}=${TOKEN}` } })).text.includes("Or as someone new"), "both cookies: the presenter's");
    gw.allowed.clear(); gw.audience.clear();
    const a = await request("/__phone", { headers: { Cookie: `${run.AUDIENCE_COOKIE}=${AUD}` } });
    assert(/Who are you\?/.test(a.text) && gw.audience.has("127.0.0.1") && !gw.allowed.has("127.0.0.1"), "the audience cookie alone: back in as audience");
  });

  await check("the start page only follows an invite link of its own origin after ?fresh=1", () => {
    const src = readFileSync(path.join(ROOT, "scripts", "demo", "start.html"), "utf8");
    const re = new RegExp(/\/(\^\\\/\\\?join=[^/]+\$)\//.exec(src)[1]);
    for (const ok of [`/?join=${family.party.code}&from=Ollie`, "/?join=ABC12"]) assert(re.test(ok), ok);
    for (const bad of ["https://evil.example/", "//evil.example/?join=ABC", "/?join=ABC&from=x&next=//evil", "/?join=<script>", "javascript:alert(1)"]) assert(!re.test(bad), bad);
  });

  /* ---------------- FOLLOW ALONG: the audience's phones follow the film the stage plays ---------------- */
  const asAudience = async () => { gw.allowed.clear(); gw.audience.clear(); gw.dealt.clear(); const j = jar(); j.take(await request("/?a=" + AUD)); assert(j.get(run.DEVICE_COOKIE), "let in"); return j; };
  const asPresenter = async () => { gw.allowed.clear(); gw.audience.clear(); gw.dealt.clear(); const j = jar(), r = j.take(await request("/?t=" + TOKEN)); eq(r.status, 302); return j; };
  const SHOW_IDS = ["title", "create", "invite", "join", "family", "home", "post", "reacts", "void", "vote", "standings", "next"];

  await check("follow along: the follow script goes into the audience's app page only (index.html, the no-extension fallback), first in <body>", async () => {
    await asAudience();
    for (const p of ["/", "/index.html", "/some/screen", "/x/"]) {
      const t = (await request(p)).text;
      eq([t.split(run.FOLLOW_TAG).length - 1, t.split(run.SIGNIN_TAG).length - 1], [1, 1], p + ": once");
      assert(t.indexOf(run.FOLLOW_TAG) > t.indexOf("<body") && t.indexOf(run.FOLLOW_TAG) < t.indexOf('<script src="app.js">'), p + ": before the app");
      assert(t.includes(`http://${ADDR}:*`), p + ": the phone rewrite too");
    }
    eq(run.FOLLOW_TAG, '<script src="/__follow.js"></script>');
    for (const p of ["/__phone", "/app.js", "/firebase-config.js", "/nope.png"]) assert(!(await request(p)).text.includes("__follow"), p + ": no follow script");
    await asPresenter();
    for (const p of ["/", "/index.html", "/some/screen", `/__start?as=${owner}`]) assert(!(await request(p)).text.includes("__follow"), "the presenter's " + p + " stays as it was");
    assert(!readFileSync(path.join(SITE, "index.html"), "utf8").includes("__follow"), "nothing on disk changed");
  });

  await check("follow along: /__follow routes answer only a device the gateway let in (anyone else: the same 'scan the code' refusal); read-only", async () => {
    gw.allowed.clear(); gw.audience.clear();
    for (const p of ["/__follow.js", "/__follow/cues.json", "/__follow/stream", "/__follow", "/%5F%5Ffollow/stream", "/__follow/stream?a=" + AUD.slice(0, -1) + "x"]) {
      const r = p.includes("stream") ? await sse(p) : await request(p);
      const text = r.text !== undefined && r.closed !== undefined ? (await until(() => r.closed), r.text) : r.text;
      eq(r.status, 401, p);
      assert(/QR code/.test(text) && !/event: show/.test(text), p + ": the same refusal as other pages");
      assert(!String(r.headers["content-type"]).includes("event-stream"), p + ": no stream");
    }
    eq((await request("/__follow/cues.json", { headers: { Cookie: `${run.FOLLOW_COOKIE}=mom` } })).status, 401, "the follow cookie alone lets no one in");
    eq((await request("/__follow/cues.json?t=" + TOKEN, { host: `evil.example:${P.mobile}` })).status, 421, "DNS rebinding");
    eq(gw.room().following, 0, "no stream was opened");
    await asAudience();
    for (const m of ["POST", "PUT", "DELETE"]) eq((await request("/__follow/stream", { method: m, body: "x" })).status, 405, m + " /__follow/stream");
    eq((await request("/__follow/cues.json", { method: "POST", body: "{}" })).status, 405);
    eq((await request("/__follow/other")).status, 404);
  });

  await check("follow along: GET /__follow.js is scripts/demo/follow.js read on every request (no-store, JavaScript); 404 until it exists", async () => {
    await asAudience();
    rmSync(FOLLOW_JS, { force: true });
    eq((await request("/__follow.js")).status, 404, "no follow.js yet");
    writeFileSync(FOLLOW_JS, "/* v1 */ window.x = '127.0.0.1';\n");
    let r = await request("/__follow.js");
    eq([r.status, r.text], [200, "/* v1 */ window.x = '127.0.0.1';\n"], "as it is on disk (no phone rewrite)");
    eq([r.headers["content-type"], r.headers["cache-control"], r.headers["x-content-type-options"]], ["text/javascript; charset=utf-8", "no-store", "nosniff"]);
    writeFileSync(FOLLOW_JS, "/* v2 */\n");
    eq((await request("/__follow.js")).text, "/* v2 */\n", "an edit shows at once");
    eq(path.relative(ROOT, run.PATHS.follow), path.join("scripts", "demo", "follow.js"), "the demo serves scripts/demo/follow.js");
  });

  await check("follow along: cues.json is the film's 12 steps in the show's order, with only the card/logo/chapter titles and the phone cues of ad-copy.json", async () => {
    await asAudience();
    const copy = JSON.parse(readFileSync(path.join(ROOT, "scripts", "demo", "ad-copy.json"), "utf8"));
    const r = await request("/__follow/cues.json");
    eq([r.status, r.headers["content-type"], r.headers["cache-control"]], [200, "application/json; charset=utf-8", "no-store"]);
    const c = r.json;
    eq(Object.keys(c), ["version", "steps", "room", "me"]);
    eq(c.version, 1);
    eq(c.steps.map((x) => x.id), SHOW_IDS, "the show's order");
    eq(c.steps.map((x) => x.index), SHOW_IDS.map((_, i) => i), "index = the step the stage reports");
    for (const st of c.steps) {
      eq(Object.keys(st), ["id", "index", "titles", "phone"], st.id);
      const src = copy.steps[st.id] || {};
      eq(st.titles, (src.titles || []).filter((t) => ["card", "logo", "chapter"].includes(t.kind)), st.id + ": titles");
      assert(st.titles.every((t) => ["card", "logo", "chapter"].includes(t.kind)), st.id + ": no lower thirds");
      eq(st.phone, src.phone || [], st.id + ": phone cues as in the file");
    }
    assert(c.steps.some((x) => x.phone.length) && c.steps.some((x) => x.titles.some((t) => t.kind === "logo")), "the film has phone cues and its end mark");
    assert(!/"(vo|camera|music|extra|cue|voice|world)"\s*:/.test(r.text), "nothing else of the film (voiceover, camera, music, the 3D shots)");
    // the questions' words, so a phone can draw one the moment it opens; nothing that gives an answer away
    const q = c.room.questions;
    eq(Object.keys(q), Object.keys(copy.room.questions));
    eq(q.fake, { kind: "pick", title: "Real or fake?", sub: copy.room.questions.fake.sub, photo: "fake", options: [{ key: "real", text: "Real" }, { key: "fake", text: "Fake" }] });
    eq(q.penalty.options, family.currentVote.options.map((o, i) => ({ key: "o" + i, text: o.text, short: copy.room.questions.penalty.short[i] })), "the ballot: the app's own options, in its order, with the film's short words");
    eq([q.push.kind, q.push.options, q.push.hold, q.push.made, q.push.short], ["taps", [], copy.room.questions.push.hold, copy.room.questions.push.made, copy.room.questions.push.short]);
    eq([q.join.done, q.cheer.react, q.cheer.options.length], [copy.room.questions.join.done, true, 5]);
    eq(c.room.last, { title: copy.room.last.title, sub: copy.room.last.sub, button: copy.room.last.button, others: copy.room.last.others });
    assert(!/correct|bonus|points|perP/.test(JSON.stringify(c.room)), "not which one is right, nor what it pays");
    eq(run.showStepIds(readFileSync(run.PATHS.player, "utf8")), SHOW_IDS, "stage-player.js plays the same steps");
    eq(Object.keys(copy.steps), SHOW_IDS, "ad-copy.json lists them in the same order");
    // the film's order when the player's can't be read; a step the film says nothing about has empty lists
    const pf = path.join(TMP, "player.js");
    writeFileSync(pf, "nothing here");
    eq(run.followCues({ playerFile: pf }).steps.map((x) => x.id), SHOW_IDS);
    writeFileSync(pf, '[{ id: "title", at: 0 }, { id: "extra", at: 5 }, { id: "constructor", at: 6 }]');
    eq(run.followCues({ playerFile: pf }).steps.map((x) => [x.id, x.index, x.titles.length, x.phone.length]), [["title", 0, (copy.steps.title.titles || []).filter((t) => ["card", "logo", "chapter"].includes(t.kind)).length, copy.steps.title.phone.length], ["extra", 1, 0, 0], ["constructor", 2, 0, 0]]);
  });

  await check("follow along: cues.json 'me' is who this device follows as (its cookie: dealt, or its own choice); never the owner for the audience", async () => {
    const j = await asAudience(), cues = async (Cookie) => (await request("/__follow/cues.json", { headers: { Cookie } })).json.me, device = `${run.DEVICE_COOKIE}=${j.get(run.DEVICE_COOKIE)}`;
    const name = (k) => family.members.find((m) => m.key === k).name, mine = j.get(run.FOLLOW_COOKIE);
    eq(await cues(j.headers.Cookie), { key: mine, name: name(mine) }, "dealt");
    const ck = [].concat((await request("/__start?as=grandma", { headers: j.headers })).headers["set-cookie"]);
    assert(ck.length === 1 && ck[0].startsWith(`${run.FOLLOW_COOKIE}=grandma;`) && /HttpOnly/.test(ck[0]) && /SameSite=Lax/.test(ck[0]), String(ck));
    eq(await cues(device), { key: "grandma", name: name("grandma") }, "a follow cookie that got lost: the gateway remembers the device");
    eq(await cues(`${device}; ${run.FOLLOW_COOKIE}=mom`), { key: "mom", name: name("mom") }, "this browser's own cookie first");
    for (const bad of [owner, "nobody", "<script>", ""]) eq((await cues(`${device}; ${run.FOLLOW_COOKIE}=${encodeURIComponent(bad)}`)).key, "mom", "a cookie of " + JSON.stringify(bad) + " is no one");
    eq((await request(`/__start?as=${owner}`, { headers: { Cookie: device } })).status, 403);
    eq((await cues(device)).key, "mom", "a refused /__start changes nothing");
    const p = await asPresenter();
    p.take(await request(`/__start?as=${owner}`, { headers: p.headers }));
    eq(await cues(p.headers.Cookie), { key: owner, name: name(owner) }, "the presenter may be the owner");
    const fresh = await request("/__start?fresh=1", { headers: p.headers });
    assert(/Max-Age=0/.test(String(fresh.headers["set-cookie"])), "someone new: the cookie goes"); p.take(fresh);
    eq(await cues(p.headers.Cookie), null, "someone new is no one in the family");
  });

  await check("follow along: the stream sends the show at once, pushes a new player report within 0.5 s, works out stepAtMs, and gen", async () => {
    await asAudience();
    fakeShow = { generation: 2, boot: 1000, player: null };
    await sleep(400);
    const s = await sse("/__follow/stream");
    try {
      eq([s.status, s.headers["content-type"], s.headers["cache-control"], s.headers["x-content-type-options"]], [200, "text/event-stream; charset=utf-8", "no-store", "nosniff"]);
      const first = await s.next(() => true, 1000);
      eq(first.event, "show");
      assert(first.t - s.events[0].t < 50 && s.events[0] === first, "the first thing on the stream");
      const d = first.data;
      eq(Object.keys(d), ["state", "step", "total", "scene", "beat", "label", "elapsedMs", "stepAtMs", "at", "now", "gen", "room"], "the contract's fields, nothing else");
      eq([d.state, d.step, d.label, d.elapsedMs, d.stepAtMs, d.at, d.gen], ["idle", null, null, null, null, null, 1002]);
      assert(Math.abs(d.now - Date.now()) < 1000, "now: the server's clock");
      eq(d.room, { following: 1, reactions: 0, comments: 0 });
      // the stage page reports the invite step: on every phone within half a second
      const t0 = Date.now();
      fakeShow.player = { state: "playing", step: 3, total: 12, scene: "day1", beat: "invite", say: "Then... one link.", label: "Day 1: tap Invite", elapsedMs: 65210, error: "inside detail", page: "pg1", at: t0 - 20 };
      const e1 = await s.next((x) => x.step === 3, 1500);
      assert(e1.t - t0 <= 500, `pushed after ${e1.t - t0} ms`);
      eq([e1.data.state, e1.data.total, e1.data.scene, e1.data.beat, e1.data.label, e1.data.elapsedMs, e1.data.stepAtMs, e1.data.at], ["playing", 12, "day1", "invite", "Day 1: tap Invite", 65210, 65210, t0 - 20]);
      assert(!("say" in e1.data) && !("error" in e1.data) && !("page" in e1.data) && !s.text.includes("inside detail"), "only the show's state");
      // a new label in the same step: pushed; the step's start stays where it was
      Object.assign(fakeShow.player, { label: "Mom: tap Join the party", elapsedMs: 67000, at: Date.now() });
      eq((await s.next((x) => x.label === "Mom: tap Join the party", 1000)).data.stepAtMs, 65210);
      // the 2-second heartbeat (only elapsedMs and at move): nothing to push
      const n = s.events.length;
      Object.assign(fakeShow.player, { elapsedMs: 69000, at: Date.now() });
      await sleep(450);
      eq(s.events.length, n, "a heartbeat isn't a change");
      // the next step: its own start
      Object.assign(fakeShow.player, { step: 4, beat: "join", label: "", elapsedMs: 75120, at: Date.now() });
      const e2 = await s.next((x) => x.step === 4, 1000);
      eq([e2.data.stepAtMs, e2.data.label, e2.data.elapsedMs], [75120, null, 75120]);
      Object.assign(fakeShow.player, { state: "paused", elapsedMs: 76000, at: Date.now() });
      eq((await s.next((x) => x.state === "paused", 1000)).data.stepAtMs, 75120, "paused: same step");
      Object.assign(fakeShow.player, { state: "playing", elapsedMs: 76000, at: Date.now() });
      eq((await s.next((x) => x.state === "playing", 1000)).data.stepAtMs, 75120, "resumed: same step");
      Object.assign(fakeShow.player, { state: "idle", elapsedMs: 0 });
      eq((await s.next((x) => x.state === "idle", 1000)).data.stepAtMs, null, "stopped: no step start");
      fakeShow.generation = 3;
      eq((await s.next((x) => x.gen === 1003, 1000)).data.state, "idle", "a reset: a new gen");
      fakeShow.boot = 2000;
      await s.next((x) => x.gen === 2003, 1000);
      Object.assign(fakeShow.player, { state: "resetting", step: 0, label: "resetting the demo (npm run demo:reset)" }); // the stage stores the player's null as 0
      eq((await s.next((x) => x.state === "resetting", 1000)).data.step, null, "getting ready: no step yet");
      Object.assign(fakeShow.player, { state: "playing", step: 0, label: "", elapsedMs: 15, at: Date.now() });
      eq((await s.next((x) => x.state === "playing", 1000)).data.stepAtMs, 15, "step 0 of a new run");
      fakeShow.player = { state: "idle", step: 0, total: 0, scene: null, beat: null, label: null, elapsedMs: 0, at: Date.now() }; // a page with no run
      eq((await s.next((x) => x.state === "idle", 1000)).data.step, null, "no run: no step");
      fakeShow = null;
      eq((await s.next((x) => x.gen === 0, 1000)).data.state, "idle", "no stage: idle");
    } finally { await s.close(); }
    assert(await until(() => gw.room().following === 0, 1000), "a closed stream is let go");
  });

  await check("follow along: the room counts the audience's reactions and comments the gateway let through, once each, per run", async () => {
    await asAudience();
    const code = family.party.code, docs = "projects/demo-receipts/databases/(default)/documents/";
    const wch = "/google.firestore.v1.Firestore/Write/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)&SID=s1&RID=2&AID=0&TYPE=xmlhttp"
      + "&%24httpHeaders=" + encodeURIComponent(`Authorization:Bearer ${jwt(UIDS.mom)}\r\n`);
    const send = (...writes) => request(wch, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, method: "POST", body: "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ streamToken: "t", writes })) });
    // what the app's SDK sends: a reaction is set({[uid]: {[emoji]: ts}}, {merge: true}); taking it back is update(path, delete());
    // a comment is set({items: arrayUnion(item)}, {merge: true})
    const react = (post, emoji, ts) => ({ update: { name: docs + `parties/${code}/reactions/${post}`, fields: { [UIDS.mom]: { mapValue: { fields: { [emoji]: { integerValue: String(ts) } } } } } }, updateMask: { fieldPaths: [`\`${UIDS.mom}\`.\`${emoji}\``] } });
    const unreact = (post, emoji) => ({ update: { name: docs + `parties/${code}/reactions/${post}`, fields: {} }, updateMask: { fieldPaths: [`\`${UIDS.mom}\`.\`${emoji}\``] }, currentDocument: { exists: true } });
    const comment = (post, id, text) => ({ update: { name: docs + `parties/${code}/comments/${post}`, fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: "items", appendMissingElements: { values: [{ mapValue: { fields: { id: { stringValue: id }, text: { stringValue: text } } } }] } }] });
    fakeShow = { generation: 7, boot: 1000, player: { state: "playing", step: 8, total: 12, label: "", elapsedMs: 126000, at: Date.now() } };
    const s = await sse("/__follow/stream");
    try {
      await s.next((x) => x.gen === 1007 && x.step === 8, 1000);
      eq(gw.room(), { following: 1, reactions: 0, comments: 0 }, "a new run starts at 0");
      eq((await send(react("p1", "❤️", 1))).json.emu, "FIRESTORE");
      await send(comment("p1", "c1", "Strong start"));
      eq(gw.room(), { following: 1, reactions: 1, comments: 1 });
      await send(react("p1", "❤️", 1)); await send(comment("p1", "c1", "Strong start")); // the SDK sends a write again after a reconnect
      eq(gw.room(), { following: 1, reactions: 1, comments: 1 }, "the same write twice counts once");
      await send(react("p1", "🔥", 2), react("p2", "❤️", 3));
      await send(unreact("p1", "🔥"));
      eq(gw.room().reactions, 3, "taking one back isn't a reaction");
      const posted = await send({ update: { name: docs + `parties/${code}/log/p9`, fields: { x: { stringValue: "y" } } } }, react("p3", "👏", 4));
      assert(JSON.parse(new URLSearchParams(posted.json.body).get("req0___data__")).writes[0].update.name.includes("audience-refused/"), "the post is refused");
      eq(gw.room(), { following: 1, reactions: 4, comments: 1 }, "a refused write counts for nothing");
      await request(`/v1/projects/demo-receipts/databases/(default)/documents/parties/${code}/reactions/p4`, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, method: "PATCH", headers: { Authorization: "Bearer " + jwt(UIDS.mom) }, body: "{}" });
      eq(gw.room().reactions, 4, "REST (403) counts for nothing");
      // the stream carries the room with the next change
      fakeShow.player.label = "Mom: scroll";
      eq((await s.next((x) => x.label === "Mom: scroll", 1000)).data.room, { following: 1, reactions: 4, comments: 1 });
      // a pause and a resume are the same run; a new Play (resetting after done) starts again from 0
      fakeShow.player.state = "paused"; await s.next((x) => x.state === "paused", 1000);
      fakeShow.player.state = "playing"; await s.next((x) => x.state === "playing", 1000);
      eq(gw.room().reactions, 4, "resumed: the same run");
      fakeShow.player.state = "done"; await s.next((x) => x.state === "done", 1000);
      eq(gw.room().reactions, 4, "done: the counts stay for the end card");
      Object.assign(fakeShow.player, { state: "resetting", step: null });
      await s.next((x) => x.state === "resetting", 1000);
      eq(gw.room(), { following: 1, reactions: 0, comments: 0 }, "Play: a new run");
      await send(react("p1", "❤️", 1));
      eq(gw.room().reactions, 1, "the same write in a new run counts again");
      fakeShow.generation = 8; await s.next((x) => x.gen === 1008, 1000);
      eq(gw.room().reactions, 0, "a reset: a new run");
      // the presenter's own writes are a plain pass-through: not the audience's
      await asPresenter();
      const mine = await send(react("p5", "❤️", 5));
      eq([mine.json && mine.json.emu, gw.room().reactions], ["FIRESTORE", 0], "the presenter's write went through, uncounted");
    } finally { await s.close(); }
    eq([run.audienceWriteKind(react("p", "x", 1), `parties/${code}/reactions/p`), run.audienceWriteKind(unreact("p", "x"), `parties/${code}/reactions/p`), run.audienceWriteKind(comment("p", "c", "t"), `parties/${code}/comments/p`),
      run.audienceWriteKind({ transform: { document: "d", fieldTransforms: [{ fieldPath: "items", appendMissingElements: { values: [] } }] } }, `parties/${code}/comments/p`),
      run.audienceWriteKind({ delete: "d" }, `parties/${code}/comments/p`), run.audienceWriteKind(react("p", "x", 1), `parties/${code}/log/p`)], ["reaction", null, "comment", "comment", null, null]);
  });

  await check("follow along: at most 2 streams per device (then 503); a closed one frees its place", async () => {
    eq(run.FOLLOW_LIMITS, { perDevice: 2, perAddress: 8, total: 40 });
    await asAudience();
    const headers = { Cookie: `${run.DEVICE_COOKIE}=${"d".repeat(22)}; ${run.FOLLOW_COOKIE}=mom` }; // one phone: its device cookie
    const a = await sse("/__follow/stream", { headers }), b = await sse("/__follow/stream", { headers });
    try {
      eq([a.status, b.status, a.headers["set-cookie"]], [200, 200, undefined]);
      await b.next(() => true, 1000);
      eq(gw.room().following, 2);
      const c = await sse("/__follow/stream", { headers });
      await until(() => c.closed, 1000);
      eq([c.status, c.headers["retry-after"], /Too many/.test(c.text), c.events.some((e) => e.data)], [503, "5", true, false], "a third from the same device");
      await a.close();
      assert(await until(() => gw.room().following === 1, 1000), "the closed one is let go");
      const d = await sse("/__follow/stream", { headers });
      eq(d.status, 200, "its place is free again");
      await d.close();
      const e = await sse("/__follow/stream");
      assert(e.status === 200 && new RegExp(`^${run.DEVICE_COOKIE}=[\\w-]{22}; .*HttpOnly`).test(String(e.headers["set-cookie"])), "another phone on the same address has places of its own (and gets a cookie)");
      await e.close();
    } finally { await a.close(); await b.close(); }
  });

  await check("follow along: /__stage/state phone.room is the gateway's room (when it gives one)", async () => {
    let phone = null;
    const st = createStageServer({ ports: P, getPhone: () => phone });
    eq((await st.stageState()).phone, { audienceUrl: null, audience: 0 }, "no gateway: no room");
    phone = { audienceUrl: gw.audienceUrl, audience: 3, room: { following: 0, reactions: 0, comments: 0 } };
    eq((await st.stageState()).phone, { audienceUrl: gw.audienceUrl, audience: 3, room: { following: 0, reactions: 0, comments: 0 } });
    phone = { audienceUrl: gw.audienceUrl, audience: 1, room: { following: 4, reactions: 9, comments: 2 } };
    eq((await st.stageState()).phone.room, { following: 4, reactions: 9, comments: 2 });
    phone = { audienceUrl: gw.audienceUrl, audience: 1, room: { following: -1, reactions: "9", comments: 1.5 } };
    eq((await st.stageState()).phone.room, { following: 0, reactions: 0, comments: 0 }, "only whole numbers");
  });
} finally {
  await gw.close();
  await close(fsEmu); await close(authEmu);
}

/* ---------------- THE ROOM: the audience's phones play (the interactive ad) ---------------- */
{
  const room = openRoom(), PHOTOS = path.join(TMP, "photos.json");
  const JPEG = Buffer.from("ffd8ffe000104a46494600010100000100010000ffc0000b080002000301011100ffda0008010100003f00d2cf20ffd9", "hex"); // 3 x 2
  const start = (extra = {}) => run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE,
    ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth }, followFile: FOLLOW_JS,
    getShow: () => fakeShow, room, photos: createPhotoBook({ photosFile: PHOTOS }), goneMs: 150, ...extra });
  const emu = await listen(fakeEmulator("FIRESTORE"), P.firestore);
  let g = await start();
  /* one phone: it opens the QR link (its cookies come with it), then "Change": it says who it is; every request carries its cookies */
  async function newPhone(as) {
    const j = jar(); j.take(await request("/?a=" + AUD)); j.take(await request("/__start?as=" + as, { headers: j.headers }));
    const { Cookie } = j.headers;
    return { Cookie, id: j.get(run.DEVICE_COOKIE),
      stream: () => sse("/__follow/stream", { headers: { Cookie } }),
      play: (b, o = {}) => request("/__follow/play", { method: "POST", body: typeof b === "string" ? b : JSON.stringify(b), ...o, headers: { Cookie, "Content-Type": "application/json", Origin: `http://${HOSTHDR}`, "Sec-Fetch-Site": "same-origin", ...(o.headers || {}) } }) };
  }
  const last = (s, type) => [...s.events].reverse().find((e) => e.event === type);
  const open = [];
  try {
    await check("the room: a phone's stream opens with the show, the room and its own score; two phones on one address are two players (Grandma, Grandma 2)", async () => {
      room.toLobby({ fresh: true });
      fakeShow = { generation: 1, boot: 1, player: null };
      const a = await newPhone("grandma"), b = await newPhone("grandma");
      assert(/^[A-Za-z0-9_-]{22}$/.test(a.id) && a.id !== b.id, "each has a device cookie of its own");
      const sa = await a.stream(), sb = await b.stream(); open.push(sa, sb);
      assert(await until(() => last(sa, "me") && last(sb, "me") && last(sa, "room") && last(sa, "room").data.following === 2, 1500), "the room arrives");
      eq(sa.events.slice(0, 3).map((e) => e.event), ["show", "room", "me"], "all three at once");
      const v = last(sa, "room").data, me = last(sa, "me").data;
      eq([v.phase, v.ask.id, v.ask.options.length, v.ask.left, v.ask.waiting], ["lobby", "promise", 4, null, 2], "the lobby's question");
      eq([me.name, me.key, me.points, last(sb, "me").data.name], ["Grandma", "grandma", 0, "Grandma 2"]);
      assert(!/correct/.test(sa.text), "nothing gives the right answer away");
      // an answer: at once in the reply, then on every stream
      const r = await a.play({ do: "answer", id: "promise", key: "read" });
      eq([r.status, r.json.ok, r.json.me.answers, r.json.me.points, r.headers["cache-control"]], [200, true, { promise: "read" }, 0, "no-store"]);
      assert(await until(() => last(sb, "room").data.ask.total === 1, 1000), "the other phone sees it");
      eq(last(sb, "room").data.ask.options.map((o) => o.n), [0, 1, 0, 0]);
      eq([last(sb, "me").data.lines, last(sa, "me").data.lines], [[], [{ id: "promise", label: "GOAL", value: v.ask.options[1].text, points: 0 }]], "each its own receipt");
      eq((await a.play({ do: "answer", id: "promise", key: "call" })).json.me.answers, { promise: "call" }, "a change of mind");
      eq([room.view().ask.total, room.view().players], [1, 0], "still one answer; a promise is worth nothing");
      eq((await b.play({ do: "answer", id: "promise", key: "nope" })).json.ok, false, "no such option");
      eq((await b.play({ do: "answer", id: "penalty", key: "o1" })).json.ok, false, "not the question that is open");
    });

    await check("the room: taps count (20 a call, 15 a second); a closed question says ok: false; the phone's receipt adds up", async () => {
      const [a] = [await newPhone("mom")], s = await a.stream(); open.push(s);
      room.startRun(); room.open("push", 8000);
      const t = await a.play({ do: "tap", n: 12 });
      eq([t.json.ok, t.json.me.taps, t.json.me.points], [true, 12, 5]);
      eq((await a.play({ do: "tap", n: 20 })).json.me.taps, 15, "no more than 15 in a second");
      room.close("push");
      eq((await a.play({ do: "tap", n: 5 })).json.ok, false, "too late");
      room.open("fake", 12000);
      eq((await a.play({ do: "answer", id: "fake", key: "fake" })).json.me.points, 11, "answered: 5, and nothing says it was right");
      room.close("fake");
      assert(await until(() => last(s, "me").data.points === 21, 1000), "the bonus when it closes");
      eq(last(s, "me").data.lines, [{ id: "push", label: "TAPS", value: "15", points: 6 }, { id: "fake", label: "REAL OR FAKE", value: "Fake", points: 15 }]);
      eq(last(s, "room").data.top[0], { name: "Mom", key: "mom", points: 21, rank: 1 });
    });

    await check("the room: at most 8 room events a second per phone, and the last one is never lost", async () => {
      const s = open[0], n = s.events.filter((e) => e.event === "room").length, t0 = Date.now();
      room.open("push", 30000);
      for (let i = 0; i < 60; i++) { room.tap("crowd" + (i % 6), 1); await sleep(10); }
      await sleep(300);
      const got = s.events.filter((e) => e.event === "room").length - n, secs = (Date.now() - t0) / 1000;
      assert(got >= 3 && got <= Math.ceil(secs * 8) + 1, `${got} in ${secs.toFixed(2)} s`);
      eq(last(s, "room").data.taps, room.view().taps, "the latest");
      room.close("push");
    });

    await check("the room: a reaction or a comment in the app is the room's number, and no phone's points", async () => {
      const code = family.party.code, N = `projects/demo-receipts/databases/(default)/documents/parties/${code}/`;
      const dad = family.members.find((m) => m.key === "dad"), a = await newPhone("dad"), s = await a.stream(); open.push(s);
      await until(() => last(s, "me"), 1000);
      const wch = "/google.firestore.v1.Firestore/Write/channel?VER=8&database=projects%2Fdemo-receipts%2Fdatabases%2F(default)&SID=s1&RID=2&AID=0&TYPE=xmlhttp&%24httpHeaders=" + encodeURIComponent(`Authorization:Bearer ${jwt(dad.uid)}\r\n`);
      const send = (w) => request(wch, { port: P.mobileFirestore, host: `${ADDR}:${P.mobileFirestore}`, method: "POST", body: "count=1&ofs=4&req0___data__=" + encodeURIComponent(JSON.stringify({ streamToken: "t", writes: [w] })) });
      const before = room.view();
      await send({ update: { name: N + "reactions/p1", fields: { [dad.uid]: { mapValue: { fields: { "❤️": { integerValue: "1" } } } } } }, updateMask: { fieldPaths: [`\`${dad.uid}\`.\`❤️\``] } });
      await send({ update: { name: N + "comments/p1", fields: {} }, updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: "items", appendMissingElements: { values: [{ mapValue: { fields: { id: { stringValue: "c" }, authorId: { stringValue: dad.uid }, text: { stringValue: "Nice" } } } }] } }] });
      assert(await until(() => last(s, "room").data.comments === before.comments + 1, 1000), "every phone hears it");
      eq([room.view().reactions - before.reactions, room.view().comments - before.comments, room.me(a.id).points, room.me(a.id).lines], [1, 1, 0, []]);
    });

    await check("the room: last place is told to one phone, on its own stream, when the light comes on; a phone whose page is hidden, or whose stream is closed, is passed over", async () => {
      for (const s of open.splice(0)) await s.close();
      await until(() => room.view().following === 0, 1500);
      room.toLobby({ fresh: true }); room.startRun();
      const phones = [], streams = []; for (const k of ["mom", "dad", "grandma", "tracy", "zach", "olivia", "nick"]) { const p = await newPhone(k); phones.push(p); streams.push(await p.stream()); }
      open.push(...streams);
      await until(() => room.view().following === 7, 1500);
      room.open("push", 20000); for (const [i, p] of phones.entries()) eq((await p.play({ do: "tap", n: 15 - 2 * i })).json.ok, true);
      room.close("push");
      eq([room.view().crowd, room.view().top.length], ["full", 5]);
      eq((await phones[6].play({ do: "here", on: false })).json.ok, true); // Nick locks his phone
      await streams[5].close(); // Olivia's is gone
      room.last("dark"); await sleep(200); room.last("lit");
      assert(await until(() => last(streams[4], "me").data.penalty, 1500), "Zach's phone lights up");
      eq(last(streams[4], "me").data.moment, { id: "last", stage: "lit", you: true });
      for (const i of [0, 1, 2, 3, 6]) { const m = last(streams[i], "me").data; eq([m.moment.you, m.penalty], [false, null], "phone " + i); }
      for (const s of streams) for (const e of s.events.filter((x) => x.event === "room" && x.data.moment)) { eq(Object.keys(e.data.moment), ["id", "stage", "on"], "the room hears that, never who"); assert(!/Nick|"nick"/.test(JSON.stringify(e.data.top)), "the board stops above the lowest rank"); }
      eq((await phones[6].play({ do: "here", on: true })).json.me.moment.you, false, "back too late");
    });

    await check("the room: POST /__follow/play takes nothing else: GET 405, the presenter 403, another page 403, junk 400, over 1 KB 413, too fast 429, a stranger 401", async () => {
      const a = await newPhone("joe");
      const wrong = await request("/__follow/play", { headers: { Cookie: a.Cookie } });
      eq([wrong.status, wrong.headers.allow], [405, "POST"]);
      for (const h of [{ Origin: "http://evil.test" }, { "Sec-Fetch-Site": "cross-site" }, { Origin: "null" }]) eq((await a.play({ do: "tap", n: 1 }, { headers: h })).status, 403, JSON.stringify(h));
      for (const b of ["", "nonsense", "[]", "null", "{}", '{"do":"here"}', '{"do":"here","on":1}', '{"do":"last","stage":"lit"}', '{"do":"tap"}', '{"do":"tap","n":-1}', '{"do":"tap","n":1.5}', '{"do":"answer","id":"fake"}', '{"do":"run"}', '{"do":"close","id":"fake"}']) eq((await a.play(b)).status, 400, b || "(empty)");
      eq((await a.play(JSON.stringify({ do: "answer", id: "x".repeat(1100), key: "a" }))).status, 413);
      const st = []; for (let i = 0; i < 40; i++) st.push((await a.play({ do: "tap", n: 1 })).status);
      assert(st.includes(429) && st[0] !== 413, "a flood is refused: " + st.join(" "));
      g.audience.clear();
      eq((await request("/__follow/play", { method: "POST", body: "{}" })).status, 401, "a device that never opened the link");
      eq((await request("/?t=" + TOKEN)).status, 302);
      eq((await a.play({ do: "tap", n: 1 })).status, 403, "the presenter's phone doesn't play");
      g.allowed.clear();
      eq((await request("/?a=" + AUD)).status, 302);
    });

    await check("the room: a phone that leaves is no longer 'following' (5 s later; here 150 ms), one that comes right back never left; its points stay", async () => {
      eq([run.PLAY_LIMITS, run.PLAY_GAP_MS], [{ body: 1024, perSecond: 12, burst: 24 }, 125]);
      for (const s of open.splice(0)) await s.close();
      assert(await until(() => room.view().following === 0, 1500), "everyone left");
      const players = room.view().players, a = await newPhone("grandpa"), s1 = await a.stream();
      assert(await until(() => room.view().following === 1, 1000), "one is back");
      let dipped = false; const off = room.on(() => { if (room.view().following === 0) dipped = true; });
      await s1.close();
      const s2 = await a.stream(); open.push(s2);
      await sleep(300); off();
      eq([dipped, room.view().following, room.view().players], [false, 1, players]);
    });

    await check("the room: GET /__follow/photo/fake is the JPEG of Matthew's fake post; 404 without a photo manifest", async () => {
      eq((await request("/__follow/photo/fake")).status, 404, "no manifest");
      const post = [...family.thisWeek.posts, ...family.lastWeekend.posts].find((p) => p.fake), uri = "data:image/jpeg;base64," + JPEG.toString("base64");
      writeFileSync(PHOTOS, JSON.stringify({ shots: { [post.shot]: { source: "photo", photo: uri, thumb: uri } } }));
      const r = await request("/__follow/photo/fake");
      eq([r.status, r.headers["content-type"], Number(r.headers["content-length"]), r.headers["cache-control"]], [200, "image/jpeg", JPEG.length, "no-store"]);
    });

    for (const s of open.splice(0)) await s.close();
    await g.close();
    g = await start({ trustMac: false, followLimits: { perDevice: 2, perAddress: 3, total: 40 } });
    await check("the room: one address holds 8 phones at most (here 3), so cookies can't stuff the ballot; the Mac's own windows are exempt", async () => {
      room.toLobby({ fresh: true });
      const phones = [];
      for (let i = 0; i < 4; i++) phones.push(await newPhone("mom"));
      const got = [];
      for (const p of phones) got.push((await p.play({ do: "answer", id: "promise", key: "read" })).status);
      eq([got, room.view().ask.total], [[200, 200, 200, 429], 3]);
      const s = await phones[3].stream(); await until(() => s.closed, 1000);
      eq(s.status, 503, "nor a stream");
    });
  } finally {
    for (const s of open) await s.close();
    await g.close(); await close(emu);
    fakeShow = null;
  }
}

await check("follow along: 40 streams in all (here 3: then 503); ': ping' every 15 s (here 150 ms); closing the gateway ends every open stream at once", async () => {
  eq(run.FOLLOW_PING_MS, 15000);
  const g = await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth },
    followLimits: { perDevice: 10, total: 3 }, followPingMs: 150, getShow: () => ({ generation: 1, boot: 1, player: { state: "playing", step: 2, elapsedMs: 41000, at: Date.now() } }) });
  const open = [];
  try {
    eq((await request("/?a=" + AUD)).status, 302);
    for (let i = 0; i < 3; i++) open.push(await sse("/__follow/stream"));
    eq(open.map((x) => x.status), [200, 200, 200]);
    const full = await sse("/__follow/stream");
    eq(full.status, 503, "the 4th");
    const firsts = await Promise.all(open.map((x) => x.next(() => true, 1000)));
    eq(firsts.map((e) => [e.retry, e.event, e.data.step, e.data.stepAtMs, e.data.room.following]), [[3000, "show", 2, 41000, 3], [3000, "show", 2, 41000, 3], [3000, "show", 2, 41000, 3]].map((x, i) => (i < 2 ? [x[0], x[1], x[2], x[3], i + 1] : x)), "the show at once (the room as each joined)");
    assert(await until(() => open.every((x) => x.events.some((e) => e.comment === "ping")), 1000), "': ping' comments");
    eq(g.room().following, 3);
    const t0 = Date.now();
    const closing = g.close();
    assert(await until(() => open.every((x) => x.closed), 1500), "every stream ended");
    assert(Date.now() - t0 < 500, `at once (${Date.now() - t0} ms)`);
    eq(g.room().following, 0);
    await closing;
  } finally { for (const x of open) await x.close(); await g.close(); }
});

await check("follow along: an open stream never keeps the process up (the demo's shutdown closes the servers; the process then ends by itself)", async () => {
  const script = `
    import http from "node:http";
    const run = await import(${JSON.stringify(new URL("../scripts/demo/run.mjs", import.meta.url).href)});
    const fam = JSON.parse(${JSON.stringify(JSON.stringify(family))});
    const g = await run.startPhoneGateway({ address: ${JSON.stringify(ADDR)}, bind: "127.0.0.1", token: ${JSON.stringify(TOKEN)}, audienceToken: ${JSON.stringify(AUD)}, fam, siteDir: ${JSON.stringify(SITE)},
      ports: { app: ${P.mobile}, firestore: ${P.mobileFirestore}, auth: ${P.mobileAuth} }, targets: { firestore: ${P.firestore}, auth: ${P.auth} },
      getShow: async () => ({ generation: 1, boot: 1, player: { state: "playing", step: 1, elapsedMs: 26000, at: Date.now() } }) });
    const get = (p, cb) => http.get({ host: "127.0.0.1", port: ${P.mobile}, path: p, headers: { Host: ${JSON.stringify(HOSTHDR)} }, agent: false }, cb);
    get("/?a=" + ${JSON.stringify(AUD)}, (r) => { r.resume(); r.on("end", () => get("/__follow/stream", (s) => {
      s.once("data", (d) => {
        console.log("EVENT " + /event: show/.test(String(d)));
        for (const x of g.servers) { x.close(); if (x.closeAllConnections) x.closeAllConnections(); } // what run.mjs's shutdown does
        console.log("CLOSED");
      });
      s.on("error", () => {});
    })); });
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, env: { ...process.env }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d)); child.stderr.on("data", (d) => (out += d));
  const t0 = Date.now();
  const code = await new Promise((resolve) => { const t = setTimeout(() => { child.kill("SIGKILL"); resolve("still running after 20 s"); }, 20000); child.on("close", (c) => { clearTimeout(t); resolve(c); }); });
  eq(code, 0, out.trim());
  assert(out.includes("EVENT true") && out.includes("CLOSED"), out);
  assert(Date.now() - t0 < 15000, `ended ${Date.now() - t0} ms after it started`); // it would never end; a busy Mac is slow
});

await check("caps: 6 presenter devices and 20 audience devices by default; a full list says so; the audience needs a token of its own", async () => {
  eq(run.GATEWAY_LIMITS, { presenter: 6, audience: 30 }); assert(run.FOLLOW_LIMITS.total > 30, "every phone has its live stream, and a reconnecting one room for a second");
  let err = null;
  await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } }).catch((e) => { err = e; });
  assert(err && /of its own/.test(err.message), String(err && err.message));
  const g = await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, audienceToken: AUD, fam: family, siteDir: SITE, maxDevices: 0, maxAudience: 0, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } });
  try {
    for (const p of ["/?t=" + TOKEN, "/?a=" + AUD]) { const r = await request(p); eq(r.status, 403, p); assert(/Too many phones/.test(r.text), p); }
    eq([g.allowed.size, g.audience.size], [0, 0]);
  } finally { await g.close(); }
  const none = await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } });
  try { eq(none.audienceUrl, null, "no audience token, no audience link"); eq((await request("/?a=" + AUD)).status, 401); } finally { await none.close(); }
});
await check("the audience filters' rules on their own (audienceAuthRefusal, audienceFirestoreRefusal, tokenUid)", () => {
  const emails = new Set(["mom@x.test"]), uids = new Set(["gk_mom"]);
  const rq = (method, url, headers = {}) => ({ method, url, headers });
  eq(run.audienceAuthRefusal(rq("POST", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=k"), { emails, email: " MOM@x.test " }), null);
  assert(run.audienceAuthRefusal(rq("POST", "/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword"), { emails, email: null }), "no email");
  eq(run.audienceAuthRefusal(rq("GET", "/identitytoolkit.googleapis.com/v2/recaptchaConfig?key=k"), { emails }), null, "harmless GETs");
  eq(run.tokenUid("a." + Buffer.from('{"user_id":"gk_mom"}').toString("base64url") + "."), "gk_mom");
  eq([run.tokenUid("owner"), run.tokenUid("x.!!!.y")], [null, null]);
  const L = "/google.firestore.v1.Firestore/Listen/channel";
  eq(run.audienceFirestoreRefusal(rq("GET", L, { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom"}').toString("base64url") + "." }), { uids }), null);
  assert(run.audienceFirestoreRefusal(rq("GET", L + "?%24httpHeaders=Authorization%3ABearer%20owner"), { uids }), "owner in the query");
  assert(run.audienceFirestoreRefusal(rq("GET", "/x", { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom"}').toString("base64url") + "." }), { uids }), "an address the app never uses");
  assert(run.audienceFirestoreRefusal(rq("GET", L, { authorization: "Bearer a." + Buffer.from('{"sub":"gk_mom","user_id":"gk_ollie"}').toString("base64url") + "." }), { uids }), "every uid claim must be the family's");
  eq([run.tokenIsFamily("a." + Buffer.from('{"user_id":"gk_mom"}').toString("base64url") + ".", uids), run.tokenIsFamily("a." + Buffer.from("{}").toString("base64url") + ".", uids), run.tokenIsFamily("owner", uids)], [true, false, false]);
  // the path as the emulators read it
  eq([run.emulatorPath("/%65mulator/v1?x=%2F"), run.emulatorPath("/a/b"), run.emulatorPath("/google.firestore.v1.Firestore/Write/%63hannel")], ["/emulator/v1", "/a/b", "/google.firestore.v1.Firestore/Write/channel"]);
  for (const bad of ["/%2565mulator", "/%E0%A4%A", "/a/../b", "/a/./b", "//a", "/a\\b", "/a%00b", "http://x/emulator/v1", "*", "/%2e%2e/emulator"]) eq(run.emulatorPath(bad), null, bad);
  eq([run.firestoreNeedsBody(rq("POST", L)), run.firestoreNeedsBody(rq("POST", "/google.firestore.v1.Firestore/Write/channel?VER=8")), run.firestoreNeedsBody(rq("GET", L)), run.firestoreNeedsBody(rq("POST", "/v1/projects/p/databases/d/documents:runQuery"))], [true, true, false, false], "every WebChannel POST is read");
  // the form of a WebChannel body
  eq(run.channelForm("headers=" + encodeURIComponent("Authorization:Bearer t\r\n") + "&count=1&ofs=0&req0___data__=" + encodeURIComponent("{}")).headers, ["Authorization:Bearer t\r\n"]);
  for (const bad of ["count=1&count=2", "count=x", "req0___data__=[1]", "req0___data__=1", "foo=1", "count", "req0___data__=%7B&ofs=0"]) eq(run.channelForm(bad), null, bad);
  eq(run.channelForm("").data, [], "an empty body (the channel's goodbye) is fine");
  const W = "/google.firestore.v1.Firestore/Write/channel?VER=8";
  eq([run.firestoreWriteKind(rq("POST", W)), run.firestoreWriteKind(rq("GET", W)), run.firestoreWriteKind(rq("POST", "/google.firestore.v1.Firestore/Listen/channel"))], ["body", null, null]);
  eq([run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents:commit")), run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents:runQuery")),
    run.firestoreWriteKind(rq("PATCH", "/v1/projects/p/databases/d/documents/a/b")), run.firestoreWriteKind(rq("POST", "/v1/projects/p/databases/d/documents/a/b:runQuery"))], ["body", null, "url", null]);
  const form = (o) => Buffer.from("count=2&ofs=0&req0___data__=" + encodeURIComponent(JSON.stringify(o[0])) + "&req1___data__=" + encodeURIComponent(JSON.stringify(o[1])));
  const N = (d) => "projects/p/databases/(default)/documents/" + d;
  eq(run.firestoreWrittenDocs(rq("POST", W), form([{ writes: [{ update: { name: N("parties/X/reactions/a") } }] }, { writes: [{ delete: N("parties/X/log/b") }] }])), ["parties/X/reactions/a", "parties/X/log/b"]);
  eq(run.firestoreWrittenDocs(rq("POST", W), form([{ database: "projects/p/databases/(default)" }, { streamToken: "t", writes: [] }])), [], "the stream's handshake writes nothing");
  for (const d of ["parties/X/reactions/a", "parties/X/comments/c", "reports/r", "users/gk_mom/parties/X", "blocks/gk_mom"]) eq(run.audienceMayWrite(d, uids), true, d);
  for (const d of ["parties/X", "parties/X/log/a", "parties/X/punishments/w", "parties/X/members/gk_mom", "parties/X/seasons/s", "parties/X/media/m", "parties/X/flags/f",
    "users/gk_ollie/parties/X", "blocks/gk_ollie", "parties/X/reactions/a/b", ""]) eq(run.audienceMayWrite(d, uids), false, d);
  // the stream's rewrite: only the refused document's name changes; the rest of the body (other params, encoding) is untouched
  const raw = (o) => "count=1&ofs=7&req0___data__=" + encodeURIComponent(JSON.stringify(o));
  const mix = raw({ streamToken: "t", writes: [{ update: { name: N("parties/X/reactions/a"), fields: { note: { stringValue: "a b+c & \"name\":\"" + N("parties/X/log/z") + "\"" } } } },
    { delete: N("parties/X/log/b") }, { transform: { document: N("parties/X/punishments/w") } }] });
  const out = run.audienceWriteRewrite(rq("POST", W), Buffer.from(mix), { uids });
  const o = JSON.parse(new URLSearchParams(out.toString()).get("req0___data__"));
  eq([o.writes[0].update.name, o.writes[1].delete, o.writes[2].transform.document], [N("parties/X/reactions/a"), N("audience-refused/parties~X~log~b"), N("audience-refused/parties~X~punishments~w")]);
  eq(o.writes[0].update.fields.note.stringValue, "a b+c & \"name\":\"" + N("parties/X/log/z") + "\"", "a value that only looks like a name stays");
  assert(out.toString().startsWith("count=1&ofs=7&req0___data__="), "the other params as they were");
  eq(run.audienceWriteRewrite(rq("POST", W), Buffer.from(raw({ writes: [{ update: { name: N("parties/X/comments/a") } }] })), { uids }), null, "nothing to change: null");
  eq(run.audienceWriteRewrite(rq("POST", "/v1/projects/p/databases/d/documents:commit"), Buffer.from(mix), { uids }), null, "REST isn't rewritten (it gets a 403)");
  assert(run.audienceFirestoreRefusal(rq("POST", "/v1/projects/p/databases/d/documents:commit"), { uids, body: Buffer.from(JSON.stringify({ writes: [{ delete: N("parties/X/log/b") }] })) }), "REST commit: refused");
  eq(run.audienceFirestoreRefusal(rq("POST", W), { uids, body: Buffer.from(mix) }), null, "the stream isn't refused (it is rewritten)");
});
await check("a filter that throws (or a rewrite that throws) refuses: the gateway never forwards what it couldn't judge", async () => {
  const up = await listen(http.createServer((req, res) => res.end("UPSTREAM")), P.firestore);
  const mk = (o) => run.createGatewayProxy(P.firestore, { roleOf: () => "audience", needBody: () => true, ...o });
  for (const [what, o] of [["refusal", { refusal: () => { throw new Error("boom"); } }], ["rewrite", { refusal: () => null, rewrite: () => { throw new Error("boom"); } }]]) {
    const g = await listen(mk(o), P.mobileFirestore);
    try {
      const r = await request("/google.firestore.v1.Firestore/Write/channel", { port: P.mobileFirestore, method: "POST", body: "count=1" });
      eq(r.status, 403, what);
    } finally { g.closeAllConnections(); await close(g); }
  }
  const g = await listen(mk({ refusal: () => null }), P.mobileFirestore);
  try { eq((await request("/x", { port: P.mobileFirestore, method: "POST", body: "a" })).text, "UPSTREAM", "a request it lets through"); } finally { g.closeAllConnections(); await close(g); }
  up.closeAllConnections && up.closeAllConnections(); await close(up);
});
await check("a second gateway on ports in use fails with a plain message", async () => {
  const blocker = await listen(net.createServer(), P.mobile);
  try {
    let err = null;
    await run.startPhoneGateway({ address: ADDR, bind: "127.0.0.1", token: TOKEN, fam: family, siteDir: SITE, ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth } }).catch((e) => { err = e; });
    assert(err && /already in use/.test(err.message), String(err && err.message));
  } finally { await close(blocker); }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
