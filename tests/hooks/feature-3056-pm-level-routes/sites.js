"use strict";
// Write-site scan of tests/hooks/feature-3056-pm-level-routes.js (#3056 p3 Step 7). No case markers.
// sitesOf counts the ROUTES.<id> refs of every PM-role / level write call in hooks/pm-session and flags direct writes.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const ROUTE_IDS = ["init", "inherit-from", "inherit-clear", "promote-pml2", "promote-loser", "demote", "promote-on-pml2", "add", "remove"];

// wrapperRanges(src) -> [[open, close]] brace spans of the assignment-log / level / PML2 writer definitions
// (identifiers `logAssignment` / `write*Level` / `write*Pml2`).
function wrapperRanges(src) {
  const out = [];
  for (const m of src.matchAll(/\b(?:function\s+(?:logAssignment|write\w*(?:Level|Pml2))\s*\(|(?:const|let|var)\s+(?:logAssignment|write\w*(?:Level|Pml2))\s*=)/g)) {
    let i = m.index + m[0].length;
    if (m[0].endsWith("(")) { let d = 1; for (; i < src.length && d > 0; i++) { if (src[i] === "(") d++; else if (src[i] === ")") d--; } }
    const open = src.indexOf("{", i);
    if (open < 0) continue;
    let depth = 0;
    let j = open;
    for (; j < src.length; j++) { if (src[j] === "{") depth++; else if (src[j] === "}" && --depth === 0) break; }
    out.push([open, j]);
  }
  return out;
}
const DIRECT = [
  [/(?:^[ \t]*|[{,][ \t]*)assignment_log\s*:(?!:)|\bassignment_log\s*=(?!=)|\bassignment_log\s*\.\s*(?:push|unshift|splice)\s*\(/gm, "writes assignment_log directly (not through logAssignment)"],
  [/\.\s*pml2\s*=(?!=)|\bpm\s*=\s*Object\.assign\([^;]*?\bpml2\s*:/g, "writes the PM level directly (not through a write*Level / write*Pml2 wrapper)"],
];
// The `<x>.pm = ` assignments (a write that makes or replaces a PM record) per file of hooks/pm-session. A new one is
// a new PM-making path: it must get a route-table row (or a ROUTES-carrying call) before it is pinned here.
const PM_WRITE_SITES = { "inherit.js": 1, "rename.js": 1, "writer-common.js": 1, "writer.js": 2 };
const PM_WRITE_RE = /\.\s*pm\s*=(?![=>])/g;
// unpinnedPmWrites(pmWrites, pins) -> ["file: n `.pm =` sites, pinned m"] for every file whose count differs from pins.
function unpinnedPmWrites(pmWrites, pins) {
  const files = new Set([...pmWrites.keys(), ...Object.keys(pins)]);
  return [...files].filter((f) => (pmWrites.get(f) || 0) !== (pins[f] || 0)).sort().map((f) => `${f}: ${pmWrites.get(f) || 0} \`.pm =\` sites, pinned ${pins[f] || 0}`);
}
// sitesOf(ROUTES, dir?) -> {refs: Map "file|id" -> count, bad: [violation], pmWrites: Map file -> `.pm =` count} over
// dir/**/*.js (default hooks/pm-session), comments stripped. A direct assignment_log / level write is allowed only
// inside a wrapper body of writer-common.js.
function sitesOf(ROUTES, dirIn) {
  const dir = dirIn || path.join(ROOT, "hooks", "pm-session");
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name.endsWith(".js")) files.push(f); } };
  walk(dir);
  const refs = new Map();
  const bad = [];
  const pmWrites = new Map();
  for (const f of files) {
    const rel = path.relative(dir, f).replace(/\\/g, "/");
    const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
    const nPm = [...src.matchAll(PM_WRITE_RE)].length;
    if (nPm) pmWrites.set(rel, nPm);
    const call = /\b(logAssignment|write\w*(?:Level|Pml2))\s*\(/gi;
    let m;
    while ((m = call.exec(src))) {
      if (/function\s*\*?\s*$/.test(src.slice(Math.max(0, m.index - 12), m.index))) continue;
      let depth = 0;
      let i = m.index + m[0].length - 1;
      const start = i;
      for (; i < src.length; i++) { if (src[i] === "(") depth++; else if (src[i] === ")" && --depth === 0) break; }
      const args = src.slice(start, i + 1);
      const ids = [];
      for (const k of args.matchAll(/ROUTES\.(\w+)|ROUTES\[\s*["']([\w-]+)["']\s*\]/g)) ids.push(k[1] ? ROUTES[k[1]] : k[2]);
      const line = src.slice(0, m.index).split("\n").length;
      if (ids.length === 0) bad.push(`${rel}:${line} ${m[1]}( carries no ROUTES.<id>`);
      for (const id of ids) {
        if (!ROUTE_IDS.includes(id)) bad.push(`${rel}:${line} ${m[1]}( names an unknown route ${id}`);
        refs.set(`${rel}|${id}`, (refs.get(`${rel}|${id}`) || 0) + 1);
      }
    }
    const allowed = rel === "writer-common.js" ? wrapperRanges(src) : [];
    for (const [re, what] of DIRECT) {
      for (const d of src.matchAll(re)) {
        if (allowed.some(([a, b]) => d.index > a && d.index < b)) continue;
        bad.push(`${rel}:${src.slice(0, d.index).split("\n").length} ${what}`);
      }
    }
  }
  return { refs, bad, pmWrites };
}

module.exports = { ROUTE_IDS, PM_WRITE_SITES, unpinnedPmWrites, sitesOf };
