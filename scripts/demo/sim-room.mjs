// SIMULATED audience phones, for npm run demo:record -- --play <n> (record-ad.mjs): n pretend phones that follow the film and
// answer its questions the way people do, so the interactive parts can be filmed and checked without a room full of people.
//
// THEY ARE NOT PEOPLE. Whatever the film then says about "this room" (players, taps, percentages, last place) is made up by this
// file: use such a recording to check the film, never as proof that somebody played.
//
// They come in through the same door as real phones: the audience link (which deals each a name), cookies of their own, GET
// /__follow/stream and POST /__follow/play (run.mjs, THE ROOM). When the film says "Tell him.", each also leaves its reaction
// in the app, as the member it plays, under Ollie's newest post (the request the app makes, through the same gateway and
// rules): the hearts on the big screen's phones are then really there. They open no app page.
//
//   const room = await simRoom({ url, n, seed?, names?, late? });   url: the audience link (http://127.0.0.1:<port>/?a=<token>);
//                                                            names: family members' keys they change to, in turn (none: as dealt);
//                                                            late: this many of the n come in while the film runs
//   room.phones, room.sent -> {answers, taps, reactions}     how many are in, and what they have sent
//   room.people -> [{name, kind}]                            who they turned out to be
//   room.close()
//
// Like people: they look up at different moments (most within 3 s, a few too late), skip a question now and then, change their
// mind, get the fake one wrong, lean towards one answer without agreeing. Their tapping differs a lot: one or two go at it, most
// tap along, some give up after a moment. In a room of six or more one just watches: it never answers anything, and in a
// room of twelve or more there are two. The same seed does the same thing again.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
export const SIM_MAX = 30; // as many phones as the gateway lets in (GATEWAY_LIMITS.audience)

/* How somebody plays: hz = taps a second while they tap, stay = how much of the time they keep it up, skip = how often they let
   a question pass, pace = how slow they are. By turns, so a small room has the whole spread too. */
const KINDS = [
  { kind: "along", hz: 4.2, stay: 0.85, skip: 0.04, pace: 1 }, { kind: "keen", hz: 7.5, stay: 1, skip: 0, pace: 0.6 },
  { kind: "half", hz: 2.6, stay: 0.5, skip: 0.15, pace: 1.3 }, { kind: "along", hz: 5, stay: 0.9, skip: 0.05, pace: 0.9 },
  { kind: "gives up", hz: 3.4, stay: 0.25, skip: 0.2, pace: 1.5 }, { kind: "along", hz: 3.8, stay: 0.75, skip: 0.06, pace: 1.1 },
];
const WATCHES = { kind: "watches", hz: 0, stay: 0, skip: 1, pace: 1 };
const kindOf = (i, n) => ((n >= 6 && i === 5) || (n >= 12 && i === 10) ? WATCHES : KINDS[i % KINDS.length]);

/* How the room as a whole leans on a question: a weight per option. Nobody is told which answer is right; the film's fake post
   is easy to see through, so most say so. */
function lean(ask, rnd) {
  const w = {};
  for (const o of ask.options) w[o.key] = o.key === "fake" ? 2.6 : o.key === "real" ? 1 : 0.4 + rnd() * 1.6;
  return w;
}
function pick(w, rnd) { let r = rnd() * Object.values(w).reduce((a, b) => a + b, 0); for (const k of Object.keys(w)) { r -= w[k]; if (r <= 0) return k; } return Object.keys(w)[0]; }

/* The real reaction: signed in to the demo as the member this phone plays (signin.js has the demo's made-up account, as for a
   real phone), under the party owner's newest post, the way the app's Firestore client sends it: a WebChannel of one write,
   through the gateway's own ports. Every step may fail (a test without emulators): then the phone has only answered. */
async function reactInApp({ base, headers, emoji, signal }) {
  const get = async (u, o = {}) => { const r = await fetch(u, { ...o, signal }); if (!r.ok) throw new Error(`HTTP ${r.status} ${new URL(u).pathname}`); return r; };
  const asJson = (body, h = {}) => ({ method: "POST", headers: { ...h, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const me = JSON.parse(/\)\((\{.*\}), "[^"]*"\);\s*$/.exec(await (await get(base + "/__follow/signin.js", { headers })).text())[1]);
  const cfg = JSON.parse(/RCPT_FIREBASE\s*=\s*(\{[\s\S]*\})\s*;?/.exec(await (await get(base + "/firebase-config.js", { headers })).text())[1]);
  const at = (port) => { const u = new URL(base); u.port = port; return u.origin; };
  const { idToken } = await (await get(`${at(cfg.emulator.auth)}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`, asJson({ email: me.email, password: me.password, returnSecureToken: true }))).json();
  const db = `projects/${cfg.projectId}/databases/(default)`, fire = at(cfg.emulator.firestore), party = `${db}/documents/parties/${me.code}`, auth = { Authorization: "Bearer " + idToken };
  const val = (d, k) => { const v = d.fields && d.fields[k]; return v ? v.stringValue || Number(v.integerValue || v.doubleValue) || null : null; };
  const owner = val(await (await get(`${fire}/v1/${party}`, { headers: auth })).json(), "ownerId");
  const newest = await (await get(`${fire}/v1/${party}:runQuery`, asJson({ structuredQuery: { from: [{ collectionId: "log" }], orderBy: [{ field: { fieldPath: "ts" }, direction: "DESCENDING" }], limit: 12 } }, auth))).json();
  const post = newest.map((x) => x.document).find((d) => d && val(d, "memberId") === owner);
  if (!post) throw new Error("no post to react to");
  const write = { update: { name: `${party}/reactions/${post.name.split("/").pop()}`, fields: { [me.uid]: { mapValue: { fields: { [emoji]: { integerValue: String(Math.round(val(post, "ts")) + 3000) } } } } } }, updateMask: { fieldPaths: [`\`${me.uid}\`.\`${emoji}\``] } };
  // the channel: hello, its id; a stream of answers, the first has a token; the write with it; the answer to that; goodbye
  const chan = (q) => `${fire}/google.firestore.v1.Firestore/Write/channel?VER=8&database=${encodeURIComponent(db)}&${q}`, form = (ofs, o) => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: `count=1&ofs=${ofs}&req0___data__=${encodeURIComponent(JSON.stringify(o))}` });
  const hello = await get(chan(`CVER=22&X-HTTP-Session-Id=gsessionid&RID=1&t=1&%24httpHeaders=${encodeURIComponent(`Authorization:Bearer ${idToken}\r\nContent-Type:text/plain\r\n`)}`), form(0, { database: db }));
  const sid = /"c","([^"]+)"/.exec(await hello.text())[1], ids = `SID=${encodeURIComponent(sid)}&gsessionid=${encodeURIComponent(hello.headers.get("x-http-session-id") || "")}`;
  const back = await get(chan(`${ids}&RID=rpc&AID=0&CI=0&TYPE=xmlhttp&t=1`));
  let got = "", told = false;
  for await (const chunk of back.body.pipeThrough(new TextDecoderStream())) {
    got += chunk;
    const token = /"streamToken":\s*"([^"]+)"/.exec(got);
    if (token && !told) { told = true; await (await get(chan(`${ids}&RID=2&AID=1&t=1`), form(1, { streamToken: token[1], writes: [write] }))).text(); }
    if (/"error"/.test(got)) throw new Error("refused: " + got.slice(-300));
    if (/"writeResults"/.test(got)) break;
  }
  fetch(chan(`${ids}&RID=3&TYPE=terminate`), { signal }).catch(() => {});
}

export async function simRoom({ url, n, seed = 20261214, names = null, late = 0 }) {
  const link = new URL(url), base = link.origin, rnd = random(seed), stop = new AbortController(), leans = new Map(), sent = { answers: 0, taps: 0, reactions: 0 }, people = [];
  if (!(Number.isInteger(n) && n >= 1 && n <= SIM_MAX)) throw new Error(`simulated phones: 1 to ${SIM_MAX}, not ${n}`);
  let open = 0, down = false, running = () => {};
  const filmRuns = new Promise((r) => { running = r; });

  async function phone(i, isLate) {
    const me = random(seed + 7919 * (i + 1)), is = kindOf(i, n), pace = is.pace * (0.8 + 0.4 * me());
    if (isLate) { await filmRuns; await sleep(6000 + 30000 * me()); if (down) return; }
    const jar = new Map(), take = (r) => { for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(";")[0].split("="); jar.set(k, v); } }, cookies = () => ({ Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") });
    const r = await fetch(link, { redirect: "manual", signal: stop.signal });
    take(r);
    if (r.status !== 302 || jar.size < 2) throw new Error(`the audience link let no phone in (HTTP ${r.status})`);
    if (names && names.length) take(await fetch(`${base}/__start?as=${names[i % names.length]}`, { redirect: "manual", headers: cookies(), signal: stop.signal }));
    const headers = cookies(), who = (people[i] = { name: null, kind: is.kind });
    const post = async (body) => { try { const x = await fetch(base + "/__follow/play", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: stop.signal }); return x.ok && (await x.json()).ok; } catch { return false; } };
    let seen = "", now = null; // now: the question on this phone
    async function asked(a) { // one question, once
      if (me() < is.skip) return; // looking at the screen
      const k = a.id + "|" + a.openedAt, on = () => !down && now && now.id + "|" + now.openedAt === k, t0 = Date.now(), end = t0 + (a.lead || 0) + (a.left === null ? 9000 : a.left);
      await sleep(a.lead || 0); // greyed out until then
      if (a.kind === "taps") {
        await sleep((350 + 900 * me()) * pace);
        const t1 = Date.now(), mine = is.hz * (0.85 + 0.3 * me());
        while (on() && Date.now() < end) {
          const ms = 450 + 250 * me(), tired = (Date.now() - t1) / Math.max(1, end - t1) > is.stay;
          await sleep(ms);
          if (now && now.held) continue; // a pause
          const c = tired ? (me() < 0.15 ? 1 : 0) : Math.round((mine * ms) / 1000 + me() - 0.5);
          if (c > 0 && on() && (await post({ do: "tap", n: c }))) sent.taps += c;
        }
        return;
      }
      if (!leans.has(k)) leans.set(k, lean(a, rnd));
      const easy = a.options.length === 1 ? 0.5 : 1; // one button takes no thinking
      await sleep((600 + 3300 * Math.pow(me(), 1.5)) * pace * easy);
      if (!on()) return; // too late
      let key = pick(leans.get(k), me);
      if (await post({ do: "answer", id: a.id, key })) sent.answers++;
      if (a.options.length > 2 && !a.react && me() < 0.12) { await sleep(900 + 900 * me()); if (on()) await post({ do: "answer", id: a.id, key: (key = pick(leans.get(k), me)) }); } // second thoughts
      if (a.react && !down) reactInApp({ base, headers, emoji: a.options.find((o) => o.key === key).text, signal: stop.signal }).then(() => { sent.reactions++; }, (e) => { room.reactionError = e.message; });
    }
    while (!down) { // the live stream, opened again if it drops
      try {
        const s = await fetch(base + "/__follow/stream", { headers, signal: stop.signal });
        if (!s.ok) throw new Error("HTTP " + s.status);
        open++;
        let buf = "";
        try {
          for await (const chunk of s.body.pipeThrough(new TextDecoderStream())) {
            buf += chunk;
            for (let j; (j = buf.indexOf("\n\n")) >= 0; ) {
              const f = buf.slice(0, j); buf = buf.slice(j + 2);
              const m = /^event: (room|me)\ndata: (.*)$/m.exec(f);
              if (!m) continue;
              const d = JSON.parse(m[2]);
              if (m[1] === "me") { who.name = d.name; continue; }
              if (d.phase === "run") running();
              now = d.ask;
              const k = now ? now.id + "|" + now.openedAt : "";
              if (now && k !== seen) { seen = k; asked(now).catch(() => {}); }
            }
          }
        } finally { open--; }
      } catch { if (down) return; }
      if (!down) await sleep(1500);
    }
  }

  const room = { get phones() { return open; }, sent, people, reactionError: null, close() { down = true; running(); stop.abort(); } };
  for (let i = 0; i < n; i++) { const isLate = i >= n - late, p = phone(i, isLate); p.catch(() => {}); if (!isLate) await Promise.race([p, sleep(60 + 120 * rnd())]); } // a refused link throws here
  return room;
}
