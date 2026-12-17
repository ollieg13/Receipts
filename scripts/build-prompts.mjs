// Writes the model variants of each server prompt template (prompts-src/*.prompt -> prompts/*.prompt).
//
// The Gemini free tier limits requests per model, so every template exists three times with the same text and a
// different model. The site tries "<id>", then "<id>-b", then "<id>-c" (see AI_VARIANTS in podium-or-penalty.html).
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";

// [suffix, model], in the order the site tries them. The suffixes must be the same as in AI_VARIANTS.
const VARIANTS = [["", "gemini-3.6-flash"], ["-b", "gemini-3.5-flash-lite"], ["-c", "gemini-3.1-flash-lite"]];

// prompts/ is generated from scratch but committed, so never edit it by hand: tests/units.test.mjs compares it with what this
// script writes. The paths are relative, so run it from the repository root (npm run build:prompts).
rmSync("prompts", { recursive: true, force: true });
mkdirSync("prompts", { recursive: true });
let n = 0;
for (const file of readdirSync("prompts-src").filter((f) => f.endsWith(".prompt"))) {
  const base = file.slice(0, -".prompt".length);
  const text = readFileSync("prompts-src/" + file, "utf8");
  // without the placeholder all three variants would use the same model, and falling back to another one would be pointless
  if (!text.includes("@@MODEL@@")) throw new Error(file + " has no @@MODEL@@ placeholder");
  for (const [suffix, model] of VARIANTS) {
    writeFileSync(`prompts/${base}${suffix}.prompt`, text.replaceAll("@@MODEL@@", model));
    n++;
  }
}
console.log(`Wrote ${n} templates to prompts/`);
