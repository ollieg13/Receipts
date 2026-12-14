// run.mjs --phone: the gateway that lets your own phone (same Wi-Fi) into the running demo.
// No emulators: the "emulators" here are two tiny TCP servers that answer who they are. The gateway listens on 127.0.0.1
// but says it is at 10.77.0.5 (the address a phone would dial), so the tests send that Host header themselves.
//   DEMO_PORT_SET=8 node tests/demo-phone.test.mjs      (never set 0: that is the real demo's)
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { ROOT, portSet, portSetIndex } from "../scripts/demo/ports.mjs";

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

const ADDR = "10.77.0.5", HOSTHDR = `${ADDR}:${P.mobile}`, TOKEN = "t0ken-for-the-phone-tests-0123456789";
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

function request(p, { host = HOSTHDR, headers = {}, method = "GET" } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: P.mobile, method, path: p, headers: { Host: host, ...headers }, timeout: 5000, agent: false }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() }));
      res.on("error", reject);
    });
    r.on("timeout", () => r.destroy(new Error("no answer in 5 s")));
    r.on("error", reject);
    r.end();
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
const fakeEmulator = (name) => net.createServer((s) => { s.on("error", () => {}); s.end(name); });
const listen = (s, port) => new Promise((res, rej) => { s.once("error", rej); s.listen(port, "127.0.0.1", () => res(s)); });
const close = (s) => new Promise((r) => { s.close(() => r()); if (s.closeAllConnections) s.closeAllConnections(); setTimeout(r, 1000); });

await check("the port sets give the phone gateway its own three ports (set 0: 5080 app, 5081 Firestore, 5082 Auth)", () => {
  eq([portSet(0).mobile, portSet(0).mobileFirestore, portSet(0).mobileAuth], [5080, 5081, 5082]);
  eq([P.mobile, P.mobileFirestore, P.mobileAuth], [20000 + 1000 * K + 80, 20000 + 1000 * K + 81, 20000 + 1000 * K + 82]);
});

await check("--phone and --phone-ip parse; --phone is off by default", () => {
  eq(run.parseArgs([]).phone, false);
  eq(run.parseArgs(["--phone"]).phone, true);
  const o = run.parseArgs(["--phone-ip", "192.168.1.9"]);
  eq([o.phone, o.phoneIp], [true, "192.168.1.9"]);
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
const gw = await run.startPhoneGateway({
  address: ADDR, bind: "127.0.0.1", token: TOKEN, fam: family, siteDir: SITE,
  ports: { app: P.mobile, firestore: P.mobileFirestore, auth: P.mobileAuth }, targets: { firestore: P.firestore, auth: P.auth },
  onLetIn: (ip) => letIn.push(ip),
});

try {
  await check("the link it prints is the phone's address with the token", () => {
    eq(gw.url, `http://${ADDR}:${P.mobile}/?t=${TOKEN}`);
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
    eq((await request("/?t=" + TOKEN, { host: `evil.example:${P.mobile}` })).status, 421, "DNS rebinding: only the literal address");
    eq((await request("/?t=" + TOKEN, { host: `127.0.0.1:${P.mobile}` })).status, 421, "not the Mac's own name either: the phone gateway is for the phone");
    eq(gw.allowed.size, 0);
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

  await check("the start page only follows an invite link of its own origin after ?fresh=1", () => {
    const src = readFileSync(path.join(ROOT, "scripts", "demo", "start.html"), "utf8");
    const re = new RegExp(/\/(\^\\\/\\\?join=[^/]+\$)\//.exec(src)[1]);
    for (const ok of [`/?join=${family.party.code}&from=Ollie`, "/?join=ABC12"]) assert(re.test(ok), ok);
    for (const bad of ["https://evil.example/", "//evil.example/?join=ABC", "/?join=ABC&from=x&next=//evil", "/?join=<script>", "javascript:alert(1)"]) assert(!re.test(bad), bad);
  });
} finally {
  await gw.close();
  await close(fsEmu); await close(authEmu);
}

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
