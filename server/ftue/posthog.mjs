// Forwards FTUE events to PostHog through its Capture v1 API (https://posthog.com/docs/api/capture-v1, checked 2026-12-03):
// POST {host}/i/v1/analytics/events with the project token as a bearer token and a few required PostHog-* headers; the
// answer says per event whether it was taken ("ok", "warning"), thrown away ("drop") or should be sent again ("retry").
// Events are sent as anonymous (no person profile). Plain module with no Node imports: it also runs in the Worker.
// Note: a well-formed token that belongs to no project is still answered with 200 and "ok", so after setting it up, look
// in PostHog's Activity page to make sure events really arrive.

export const US_HOST = "https://us.i.posthog.com";
export const EU_HOST = "https://eu.i.posthog.com";
const AGENT = "receipts-ftue/1.0";
const TRY_LATER = new Set([404, 408, 429, 500, 502, 503, 504]);
const PER_REQUEST = 100;

export function toPostHogEvent(ev) {
  return {
    event: "ftue_" + ev.name,
    uuid: ev.id,
    distinct_id: ev.install, // a random number made up on the device, linked to nothing else
    timestamp: new Date(ev.t).toISOString(),
    session_id: ev.session,
    options: { process_person_profile: false },
    properties: {
      ...ev.ctx, ...ev.props,
      screen: ev.screen, ftue_ms: ev.ms, ftue_active_ms: ev.active, ftue_seq: ev.seq, demo: ev.demo, app_build: ev.build,
      $geoip_disable: true, // the address PostHog sees is this server's, so a location worked out from it would be wrong
    },
  };
}

export function createPostHog({ key, host = US_HOST, fetchImpl, now = Date.now, uuid = () => crypto.randomUUID(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), attempts = 3, backoffMs = 500, log = () => {} }) {
  const url = String(host || US_HOST).replace(/\/+$/, "") + "/i/v1/analytics/events";
  const doFetch = fetchImpl || ((...a) => fetch(...a));

  async function post(events, requestId, attempt) {
    const stamp = new Date(now()).toISOString();
    return doFetch(url, {
      method: "POST",
      headers: {
        authorization: "Bearer " + key, "content-type": "application/json", "user-agent": AGENT,
        "posthog-sdk-info": AGENT, "posthog-request-id": requestId, "posthog-attempt": String(attempt), "posthog-request-timestamp": stamp,
      },
      body: JSON.stringify({ created_at: stamp, batch: events.map(toPostHogEvent) }),
    });
  }

  // One batch of up to 100 events. It is sent again as long as PostHog asks for that, at most `attempts` times, and cut in half when
  // it is too big (413). Returns lists of ids; `paused` means that the key or the quota is the problem.
  async function sendChunk(events) {
    const out = { sent: [], retry: [], dropped: [], paused: false };
    let pending = events;
    const requestId = uuid();
    for (let attempt = 1; pending.length && attempt <= attempts; attempt++) {
      let res = null;
      try { res = await post(pending, requestId, attempt); }
      catch (err) { log("PostHog unreachable: " + (err && err.message)); }
      if (res && res.status === 200) {
        let results = {}; try { results = ((await res.json()) || {}).results || {}; } catch {}
        const again = [];
        for (const ev of pending) {
          const r = results[ev.id] && results[ev.id].result;
          if (r === "retry") again.push(ev);
          else if (r === "drop") { out.dropped.push(ev.id); log(`PostHog dropped ${ev.name}: ${results[ev.id].details || results[ev.id].error || "no reason given"}`); }
          else out.sent.push(ev.id);
        }
        pending = again;
      } else if (res && (res.status === 401 || res.status === 402)) {
        // a wrong key or a used-up quota: keep everything, and say so, rather than lose it
        log(res.status === 401 ? "PostHog refused the project token (401). Check POSTHOG_API_KEY: it must be the phc_ project token, and the host must match its region." : "PostHog says the quota is used up (402).");
        out.paused = true; break;
      } else if (res && res.status === 413 && pending.length > 1) {
        const half = Math.ceil(pending.length / 2);
        for (const part of [pending.slice(0, half), pending.slice(half)]) { const r = await sendChunk(part); out.sent.push(...r.sent); out.retry.push(...r.retry); out.dropped.push(...r.dropped); out.paused ||= r.paused; }
        return out;
      } else if (res && !TRY_LATER.has(res.status)) {
        let why = ""; try { why = (await res.text()).slice(0, 300); } catch {}
        log(`PostHog rejected a batch (${res.status}) and it won't be resent: ${why}`);
        out.dropped.push(...pending.map((e) => e.id)); pending = [];
      }
      if (pending.length && attempt < attempts) {
        const asked = res ? +(res.headers.get("retry-after") || 0) * 1000 : 0;
        await sleep(Math.min(10000, asked || backoffMs * 2 ** (attempt - 1)));
      }
    }
    out.retry.push(...pending.map((e) => e.id));
    return out;
  }

  return {
    url,
    /** -> { sent, retry, dropped, paused }: lists of event ids */
    async send(events) {
      const out = { sent: [], retry: [], dropped: [], paused: false };
      for (let i = 0; i < events.length; i += PER_REQUEST) {
        if (out.paused) { out.retry.push(...events.slice(i, i + PER_REQUEST).map((e) => e.id)); continue; }
        const r = await sendChunk(events.slice(i, i + PER_REQUEST));
        out.sent.push(...r.sent); out.retry.push(...r.retry); out.dropped.push(...r.dropped); out.paused ||= r.paused;
      }
      return out;
    },
  };
}
