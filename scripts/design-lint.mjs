#!/usr/bin/env node
/* Design lint: keeps the UI inside the system described in docs/DESIGN.md.

   The stylesheet in podium-or-penalty.html has two zones:
     - the migrated zone (from <style> to the "@legacy-start" marker, minus the token block) must follow every rule below;
     - the legacy zone (after the marker) held the old CSS during the redesign and is empty now. It is not failed, but its
       violations are counted, and the count may only go down (scripts/design-lint.budget.json). Run with --update-budget
       after a migration to lock in the new, lower number.

   Rules (migrated zone):
     font-size     only var(--t-*), inherit, or 0         (the type scale: 7 sizes + the tab label)
     font          shorthand only as `inherit`
     border-radius only var(--r-*), 0, 50%, inherit      (the 5 radii)
     colors        no hex, rgb(), hsl() or named colors outside the token block
     box-shadow    only none or var(--shadow-*)           (2 shadows)
     gradients     none
     uppercase     only on the party code
     italic / font-stretch   only on numerals (.num, .rk, .pts-*), the wordmark and the brand
     dashed borders          none
     !important    only inside prefers-reduced-motion, or the .danger-t helper
   Plus a ratchet on inline style="" attributes in the templates. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const file = process.env.LINT_FILE || join(root, "podium-or-penalty.html");
const budgetFile = join(root, "scripts", "design-lint.budget.json");
const html = readFileSync(file, "utf8");

const styleStart = html.indexOf("<style>");
const styleEnd = html.indexOf("</style>");
if (styleStart < 0 || styleEnd < 0) { console.error("design-lint: no <style> block found"); process.exit(2); }
const css = html.slice(styleStart + 7, styleEnd);
const baseLine = html.slice(0, styleStart + 7).split("\n").length; // line number of the first CSS line

const mark = (name, after) => { const i = css.indexOf(name); return i < 0 ? -1 : after ? css.indexOf("*/", i) + 2 : css.lastIndexOf("/*", i); };
const legacyAt = mark("@legacy-start", true); // the marker comment itself belongs to neither zone
const tokStart = mark("@tokens-start", false), tokEnd = mark("@tokens-end", true);
if (legacyAt < 2 || tokStart < 0 || tokEnd < 2) { console.error("design-lint: markers @legacy-start / @tokens-start / @tokens-end are missing"); process.exit(2); }

/* ---- a small CSS reader: comments blanked (line numbers kept), then rules with their at-rule context ---- */
function blank(src) { return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")); }
function parse(src, offsetLine) {
  const text = blank(src), rules = [];
  const lineAt = (i) => offsetLine + text.slice(0, i).split("\n").length - 1;
  function block(from, to, ctx) {
    let i = from;
    while (i < to) {
      while (i < to && /\s/.test(text[i])) i++;
      if (i >= to) break;
      let j = i, depth = 0, open = -1;
      while (j < to) { // find the next "{" or ";" at this level
        const c = text[j];
        if (c === "(" ) depth++; else if (c === ")") depth--;
        else if (depth === 0 && (c === "{" || c === ";")) { open = j; break; }
        j++;
      }
      if (open < 0) break;
      if (text[open] === ";") { i = open + 1; continue; }
      const head = text.slice(i, open).trim();
      let d = 1, k = open + 1;
      while (k < to && d > 0) { if (text[k] === "{") d++; else if (text[k] === "}") d--; k++; }
      const inner = [open + 1, k - 1];
      if (head.startsWith("@")) {
        if (/^@(media|supports|layer)/.test(head)) block(inner[0], inner[1], ctx.concat(head));
        else if (/^@keyframes/.test(head)) block(inner[0], inner[1], ctx.concat(head)); // from/to/% steps behave like rules
      } else {
        const body = text.slice(inner[0], inner[1]);
        const decls = [];
        let ds = 0, par = 0;
        for (let m = 0; m <= body.length; m++) {
          const c = body[m];
          if (c === "(") par++; else if (c === ")") par--;
          if ((c === ";" && par === 0) || m === body.length) {
            const d2 = body.slice(ds, m).trim();
            ds = m + 1;
            const col = d2.indexOf(":");
            if (col > 0) decls.push({ prop: d2.slice(0, col).trim().toLowerCase(), val: d2.slice(col + 1).trim(), line: lineAt(inner[0] + ds - 1) });
          }
        }
        rules.push({ sel: head.replace(/\s+/g, " "), decls, ctx, line: lineAt(i) });
      }
      i = k;
    }
  }
  block(0, text.length, []);
  return rules;
}

const zone = (from, to) => parse(css.slice(from, to), baseLine + css.slice(0, from).split("\n").length - 1);
const migrated = [...zone(0, tokStart), ...zone(tokEnd, mark("@legacy-start", false))];
const legacy = zone(legacyAt, css.length);

const NAMED = /\b(white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|brown|navy|teal|silver|gold)\b/i;
const NUMERAL_SEL = /(\.num\b|\.rk\b|\.pts-|\.wordmark|\.brand)/;
const CODE_SEL = /(\.code\b|\.code-in|\.code-s)/;

/* ---- the rules of docs/DESIGN.md that can be checked by reading the CSS; returns one { rule, line, sel, msg } per violation ---- */
function check(rules) {
  const out = [];
  const add = (r, d, rule, msg) => out.push({ rule, line: d.line, sel: r.sel, msg });
  for (const r of rules) {
    const reduced = r.ctx.some((c) => /prefers-reduced-motion/.test(c));
    for (const d of r.decls) {
      const v = d.val;
      if (d.prop === "font-size" && !/^(var\(--t-[a-z0-9-]+\)|inherit|0)$/.test(v)) add(r, d, "font-size", `font-size: ${v} is not a type token`);
      if (d.prop === "font" && v !== "inherit") add(r, d, "font", `font shorthand "${v}"`);
      if (d.prop === "border-radius" || /^border-(top|bottom)-(left|right)-radius$/.test(d.prop)) {
        const parts = v.split(/[\s/]+/).filter(Boolean);
        if (parts.some((p) => !/^(var\(--r-[a-z]+\)|0|50%|inherit)$/.test(p))) add(r, d, "radius", `${d.prop}: ${v} is not a radius token`);
      }
      if (/(^|[^-a-z])#[0-9a-f]{3,8}\b/i.test(v) || /\b(rgba?|hsla?)\(/i.test(v)) add(r, d, "color", `literal color in ${d.prop}: ${v.slice(0, 60)}`);
      else if (/^(color|background|background-color|border|border-[a-z]+|outline|fill|stroke|text-decoration-color|caret-color|accent-color)$/.test(d.prop) && NAMED.test(v.replace(/var\([^)]*\)/g, ""))) add(r, d, "color", `named color in ${d.prop}: ${v}`);
      if (d.prop === "box-shadow" && !/^(none|var\(--shadow-[a-z]+\))$/.test(v)) add(r, d, "shadow", `box-shadow: ${v.slice(0, 50)}`);
      if (/gradient\(/i.test(v)) add(r, d, "gradient", `gradient in ${d.prop}`);
      if (d.prop === "text-transform" && /uppercase/.test(v) && !CODE_SEL.test(r.sel)) add(r, d, "uppercase", "uppercase outside the party code");
      if ((d.prop === "font-style" && /italic/.test(v)) && !NUMERAL_SEL.test(r.sel)) add(r, d, "italic", "italic outside numerals and the wordmark");
      if (d.prop === "font-stretch" && !/^(100%|normal)$/.test(v) && !NUMERAL_SEL.test(r.sel)) add(r, d, "stretch", "font-stretch outside numerals and the wordmark");
      if (/dashed/.test(v) && /border|outline/.test(d.prop)) add(r, d, "dashed", "dashed border");
      if (/!important/.test(v) && !reduced && !/\.danger-t/.test(r.sel)) add(r, d, "important", "!important outside reduced-motion");
    }
  }
  return out;
}

const bad = check(migrated);
const debt = check(legacy);
const debtBy = {};
for (const x of debt) debtBy[x.rule] = (debtBy[x.rule] || 0) + 1;

const script = html.slice(html.indexOf("<script>"));
const inlineStyles = (script.match(/\bstyle="/g) || []).length;

// Without a budget file, today's numbers become the budget and the run passes.
let budget = existsSync(budgetFile) ? JSON.parse(readFileSync(budgetFile, "utf8")) : null;
const total = debt.length;
if (process.argv.includes("--update-budget") || !budget) {
  budget = { legacyViolations: total, inlineStyles };
  writeFileSync(budgetFile, JSON.stringify(budget, null, 2) + "\n");
  console.log(`design-lint: budget written (legacy ${total}, inline styles ${inlineStyles})`);
}

let failed = false;
if (bad.length) {
  failed = true;
  console.error(`design-lint: ${bad.length} violation${bad.length === 1 ? "" : "s"} in the migrated styles:`);
  for (const x of bad.slice(0, 60)) console.error(`  line ${x.line}  [${x.rule}]  ${x.sel}  ${x.msg}`);
  if (bad.length > 60) console.error(`  ...and ${bad.length - 60} more`);
}
if (total > budget.legacyViolations) { failed = true; console.error(`design-lint: legacy styles got worse (${total} > ${budget.legacyViolations}). New CSS belongs above the @legacy-start marker.`); }
if (inlineStyles > budget.inlineStyles) { failed = true; console.error(`design-lint: inline style="" attributes went up (${inlineStyles} > ${budget.inlineStyles}). Use a class.`); }

const nm = migrated.length, nl = legacy.length;
console.log(`design-lint: ${failed ? "FAILED" : "ok"}  migrated rules ${nm} (violations ${bad.length}) | legacy rules ${nl}, debt ${total} (budget ${budget.legacyViolations}) | inline styles ${inlineStyles} (budget ${budget.inlineStyles})`);
if (process.argv.includes("--debt")) console.log("  legacy debt by rule:", JSON.stringify(debtBy));
process.exit(failed ? 1 : 0);
