"use strict";
// copyExtraction(dest) copies the companion extraction of this checkout (the shell entry, its lib, the node part and
// every file those require by a relative literal) to the same relative places under dest, so a test can put a fake
// wip-state.sh beside it. A file that does not exist is left out. Also a CLI: node fixture-tree.js <dest>.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..", "..");
const DIRS = ["bin/github-issues/find-companion-issues"];
const FILES = [
  "bin/github-issues/find-companion-issues.sh",
  "bin/github-issues/lib/companion-passes.sh",
  "bin/github-issues/lib/parent-number.sh",
  "bin/github-issues/lib/companion-launch.sh",
  "bin/github-issues/lib/companion-stop.sh",
  "bin/run-with-timeout.sh",
  "bin/lib/timed-exec.sh",
];

const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

function filesUnder(rel) {
  if (!exists(rel)) return [];
  return fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? filesUnder(`${rel}/${e.name}`) : [`${rel}/${e.name}`]));
}

function requiredBy(rel) {
  const text = fs.readFileSync(path.join(ROOT, rel), "utf8");
  const out = [];
  for (const m of text.matchAll(/require\(\s*["'](\.[^"']*)["']\s*\)/g)) {
    const base = path.posix.join(path.posix.dirname(rel), m[1]);
    const hit = [base, `${base}.js`, `${base}.json`, `${base}/index.js`].find((p) => exists(p) && fs.statSync(path.join(ROOT, p)).isFile());
    if (hit) out.push(hit);
  }
  return out;
}

function copyExtraction(dest) {
  const queue = FILES.filter(exists).concat(DIRS.flatMap(filesUnder));
  const seen = new Set();
  while (queue.length > 0) {
    const rel = queue.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const to = path.join(dest, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), to);
    if (!rel.endsWith(".sh")) queue.push(...requiredBy(rel));
  }
  return seen;
}

module.exports = { copyExtraction, ROOT };

if (require.main === module) copyExtraction(process.argv[2]);
