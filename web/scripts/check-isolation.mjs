// Fails (exit 1) if route isolation between app/twilio and app/bland is broken,
// or if shared code or the neutral root files name either vendor.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(fileURLToPath(import.meta.url), "..", "..");
const EXT = /\.(tsx?|jsx?|mjs|cjs|css|mdx?|json|svg|txt|html?)$/;
const errors = [];

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : EXT.test(name) ? [p] : [];
  });
}
const rel = (p) => relative(root, p);
const read = (p) => readFileSync(p, "utf8");

// 1. Route folders must not import from each other.
const importRe = /(?:from\s+|import\s*\(\s*|import\s+|require\s*\(\s*)["']([^"']+)["']/g;
for (const [self, other] of [["twilio", "bland"], ["bland", "twilio"]]) {
  for (const f of walk(join(root, "app", self))) {
    for (const m of read(f).matchAll(importRe)) {
      if (new RegExp(`/${other}(/|$)`, "i").test(m[1]) || m[1].toLowerCase().includes(other)) {
        errors.push(`${rel(f)}: imports "${m[1]}" (app/${self} must not reach app/${other})`);
      }
    }
  }
}

// 2. Shared code must be vendor-neutral: file names (any file type) and text contents.
function walkAll(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walkAll(p) : [p];
  });
}
for (const dir of ["components", "lib"]) {
  for (const f of walkAll(join(root, dir))) {
    const n = f.split("/").pop().match(/twilio|bland/i);
    if (n) errors.push(`${rel(f)}: file name contains "${n[0]}" (shared code must be vendor-neutral)`);
    if (!EXT.test(f)) continue;
    const m = read(f).match(/twilio|bland/i);
    if (m) errors.push(`${rel(f)}: contains "${m[0]}" (shared code must be vendor-neutral)`);
  }
}

// 2b. A route folder must not mention the other vendor in any text file, or in a file name.
for (const [self, other] of [["twilio", "bland"], ["bland", "twilio"]]) {
  for (const f of walkAll(join(root, "app", self))) {
    const n = relative(join(root, "app", self), f).match(new RegExp(other, "i"));
    if (n) errors.push(`${rel(f)}: path contains "${n[0]}" (app/${self} must not mention ${other})`);
    if (!EXT.test(f)) continue;
    const m = read(f).match(new RegExp(other, "i"));
    if (m) errors.push(`${rel(f)}: mentions "${m[0]}" (app/${self} must not mention ${other})`);
  }
}

// 3. Neutral root files.
for (const f of ["app/page.tsx", "app/layout.tsx"]) {
  const p = join(root, f);
  if (!existsSync(p)) continue;
  const m = read(p).match(/twilio|bland/i);
  if (m) errors.push(`${f}: mentions "${m[0]}" (root must not mention or link either route)`);
}

if (errors.length) {
  console.error("Isolation check FAILED:\n" + errors.map((e) => "  - " + e).join("\n"));
  process.exit(1);
}
console.log("Isolation check passed.");
