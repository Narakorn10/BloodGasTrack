// U0 check — run AFTER `next build`:  node scripts/check-u0.mjs
// Reads the built HTML/CSS only; no dependencies. Not part of `npm test`.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const next = join(root, ".next");
let failed = 0;
const check = (name, fn) => {
  try { fn(); console.log("PASS", name); }
  catch (e) { failed++; console.log("FAIL", name, "-", e.message.split("\n")[0]); }
};

const html = readFileSync(join(next, "server/app/login.html"), "utf8");
const cssDir = join(next, "static/chunks");
const css = readdirSync(cssDir).filter((f) => f.endsWith(".css"))
  .map((f) => readFileSync(join(cssDir, f), "utf8")).join("\n");
const src = readFileSync(join(root, "src/app/globals.css"), "utf8");

check("html lang=th", () => assert.match(html, /<html[^>]*\blang="th"/));
check("title is Thai, not 'Create Next App'", () => {
  const t = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
  assert.ok(t && !/Create Next App/i.test(t), `title=${t}`);
  assert.match(t, /[฀-๿]/, `title has no Thai: ${t}`);
});
check("built CSS: font-extrabold maps to var(--font-weight-extrabold) = 700", () => {
  assert.match(css, /font-weight:\s*var\(--font-weight-extrabold\)/);
  assert.match(css, /--font-weight-extrabold:\s*700/);
});
check("built CSS: :focus-visible rule exists outside any @layer", () => {
  // strip @layer blocks by brace matching, then look for the rule at top level
  let out = "", i = 0;
  while (i < css.length) {
    const j = css.indexOf("@layer", i);
    if (j < 0) { out += css.slice(i); break; }
    out += css.slice(i, j);
    const open = css.indexOf("{", j), semi = css.indexOf(";", j);
    if (semi >= 0 && (open < 0 || semi < open)) { i = semi + 1; continue; } // @layer a,b;
    let d = 0, k = open;
    for (; k < css.length; k++) { if (css[k] === "{") d++; else if (css[k] === "}" && --d === 0) break; }
    i = k + 1;
  }
  const rule = out.match(/(?:^|[}\s])(:focus-visible\s*\{[^}]*\})/)?.[1] ?? "";
  assert.ok(rule, "no top-level :focus-visible rule");
  assert.match(rule, /outline:\s*3px solid #0a4d68/);   // minifier may reorder properties
  assert.match(rule, /outline-offset:\s*2px/);
});
check("square-corner rule (#mainApp [class*=rounded]) still present", () => {
  assert.match(src, /#mainApp \[class\*="rounded"\]\s*\{\s*border-radius:\s*0 !important;/);
  assert.match(css, /#mainApp \[class\*=rounded\]|#mainApp \[class\*="rounded"\]/);
});
check("fonts: IBM Plex Sans Thai + IBM Plex Mono referenced in built CSS/HTML", () => {
  assert.match(html + css, /IBM Plex Sans Thai/);
  assert.match(html + css, /IBM Plex Mono/);
});
console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
process.exit(failed ? 1 : 0);
