// Builds ./site (what gets deployed) from the single-file app.
//   node build.mjs              -> uses firebase-config.json (your real project)
//   node build.mjs --emulator   -> points the app at the local Firebase emulators
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";

const emulator = process.argv.includes("--emulator");
let config;
if (emulator) {
  config = { apiKey: "demo-key", authDomain: "demo-receipts.firebaseapp.com", projectId: "demo-receipts", appId: "demo-app", emulator: { auth: 9099, firestore: 8088 } };
} else {
  if (!existsSync("firebase-config.json")) {
    console.error("\nMissing firebase-config.json — create it from the Firebase console (see SETUP.md, step 4).\n");
    process.exit(1);
  }
  config = JSON.parse(readFileSync("firebase-config.json", "utf8"));
}

mkdirSync("site", { recursive: true });
const src = readFileSync("podium-or-penalty.html", "utf8");
const head = `<!doctype html>
<html lang="en">
<head>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#080b10">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Receipts">
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="icon-192.png">
<link rel="apple-touch-icon" href="apple-touch-icon.png">
<script src="firebase-config.js"></script>
</head>
<body>
`;
const tail = `
<script>
if ("serviceWorker" in navigator && !(window.RCPT_FIREBASE && window.RCPT_FIREBASE.emulator)) {
  addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
</script>
</body>
</html>
`;
writeFileSync("site/index.html", head + src + tail);
writeFileSync("site/firebase-config.js", "window.RCPT_FIREBASE = " + JSON.stringify(config, null, 2) + ";\n");
for (const f of ["manifest.webmanifest", "sw.js", "icon-192.png", "icon-512.png", "apple-touch-icon.png", "privacy.html"]) {
  if (existsSync("assets/" + f)) copyFileSync("assets/" + f, "site/" + f);
}
console.log("Built site/ " + (emulator ? "(emulator mode)" : "for project " + config.projectId));
