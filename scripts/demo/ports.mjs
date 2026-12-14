// Port sets for the live demo, so a second copy can run next to the real one without touching it.
//
// Set 0 is what `npm run demo` uses. Set k (1-9) moves every port to 20000 + 1000*k + (port % 1000), e.g. set 1 =
// firestore 21088, auth 21099, app 21055. Pick a set with `--ports <k>` on run.mjs or DEMO_PORT_SET=<k> in the
// environment (the seeder, tests/demo.test.mjs and scripts/demo/live.mjs read the same variable).
// Each set also gets its own build folder and logs folder, so rebuilding one never breaks a demo that is running.
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Every port here must stay off the browsers' "bad port" list (https://fetch.spec.whatwg.org/#bad-port): Chrome refuses to
// open those at all (ERR_UNSAFE_PORT) and Node's fetch throws "bad port". 5060 and 5061 (SIP) are on it, so the stage is
// on 5059. tests/demo-stage.test.mjs checks every set against the list.
const BASE = {
  firestore: 8088, auth: 9099, hub: 4400, logging: 4500, websocket: 9150, // emulators (firebase.json has firestore + auth)
  app: 5055, phones: [5056, 5057, 5058], stage: 5059, upload: 5070, //       demo servers
  mobile: 5080, mobileFirestore: 5081, mobileAuth: 5082, // the phone gateway over Wi-Fi (run.mjs 7d; on with the stage, --no-phone: off)
};

export function portSetIndex(v = process.env.DEMO_PORT_SET) {
  const k = v === undefined || v === null || v === "" ? 0 : Number(v);
  if (!Number.isInteger(k) || k < 0 || k > 9) throw new Error(`DEMO_PORT_SET / --ports must be a whole number from 0 to 9, not ${JSON.stringify(v)}`);
  return k;
}

export function portSet(k = portSetIndex()) {
  const move = (p) => (k === 0 ? p : 20000 + 1000 * k + (p % 1000));
  const out = { set: k };
  for (const [name, v] of Object.entries(BASE)) out[name] = Array.isArray(v) ? v.map(move) : move(v);
  out.emulatorPorts = [out.firestore, out.auth, out.hub, out.logging, out.websocket];
  return out;
}

/* Where a set keeps its generated files. Set 0 keeps the original places. */
export function setPaths(k = portSetIndex()) {
  const logs = k === 0 ? path.join(ROOT, "demo", ".logs") : path.join(ROOT, "demo", ".logs", "set-" + k);
  return {
    site: k === 0 ? path.join(ROOT, "demo", ".site") : path.join(ROOT, "demo", ".site-" + k),
    logs,
    summary: path.join(logs, "seed-summary.json"),
    emuLog: path.join(logs, "emulators.log"),
    emuConfig: path.join(logs, "firebase.demo.json"), // only written for sets above 0
  };
}

/* firebase.json for a set above 0: same rules, its own emulator ports, nothing else. */
export function emulatorConfig(k = portSetIndex()) {
  const p = portSet(k);
  return {
    firestore: { rules: path.join(ROOT, "firestore.rules") },
    emulators: {
      auth: { port: p.auth },
      firestore: { port: p.firestore, websocketPort: p.websocket },
      hub: { port: p.hub },
      logging: { port: p.logging },
      ui: { enabled: false },
      singleProjectMode: true,
    },
  };
}
