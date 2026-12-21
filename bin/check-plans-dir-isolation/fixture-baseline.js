"use strict";

// Baseline of the fixture git axes (#2450): `<path>\t<axis>\t<count>` per line, path-sorted.
// Counts at or under the baseline are suppressed; a staged commit also may not add a NEW
// violating line to a file nor grow the baseline over HEAD's (bootstrap: HEAD has none).

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const { parseShell } = require("./shell-lines");
const { gitCalls, callAxisLines } = require("./fixture-git");

// Kept under tests/: the rows spell test paths, which the root-name gate accepts only there.
const BASELINE_FILE = path.join(__dirname, "..", "..", "tests", "fixture-git-baseline.tsv");
const CALL_LINE_RE = /^(G-[A-Za-z-]+): (.+?):(\d+): (.*)$/;

// keyOf(line) → { path, axis } of a G- axis line.
function keyOf(line) {
  const m = CALL_LINE_RE.exec(line);
  if (m) return { path: m[2], axis: m[1] };
  const at = line.indexOf(": ");
  return { path: line.slice(at + 2), axis: line.slice(0, at) };
}

const keyStr = (k) => `${k.path}\t${k.axis}`;

function countLines(lines) {
  const counts = new Map();
  for (const l of lines) {
    const k = keyStr(keyOf(l));
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return counts;
}

function parseBaseline(text) {
  const counts = new Map();
  for (const row of String(text || "").replace(/\r\n/g, "\n").split("\n")) {
    const [p, axis, n] = row.split("\t");
    if (p && axis && /^\d+$/.test(n || "")) counts.set(`${p}\t${axis}`, Number(n));
  }
  return counts;
}

const formatBaseline = (counts) =>
  [...counts.keys()].sort().map((k) => `${k}\t${counts.get(k)}`).join("\n") + (counts.size > 0 ? "\n" : "");

const show = (k) => k.replace("\t", " ");

// compare(lines, base, inScope) → output lines: over-baseline keys keep their lines.
function compare(lines, base, inScope = () => true) {
  const counts = countLines(lines);
  const out = [];
  for (const [k, n] of counts) {
    const b = base.get(k) || 0;
    if (n > b) {
      out.push(`G-over-baseline: ${show(k)} ${n}/${b}`);
      out.push(...lines.filter((l) => keyStr(keyOf(l)) === k));
    } else if (n < b) {
      out.push(`N-baseline-stale: ${show(k)} ${n}/${b}`);
    }
  }
  for (const [k, b] of base) {
    if (!counts.has(k) && inScope(k.split("\t")[0])) out.push(`N-baseline-stale: ${show(k)} 0/${b}`);
  }
  return out;
}

// growth(next, prev) → "<path> <axis> <n>/<b>" for each key that grew or is new.
function growth(next, prev) {
  const out = [];
  for (const [k, n] of next) if (n > (prev.get(k) || 0)) out.push(`${show(k)} ${n}/${prev.get(k) || 0}`);
  return out;
}

function gitShow(repoRoot, spec) {
  try {
    return execFileSync("git", ["-C", repoRoot, "show", spec], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024, windowsHide: true }).toString("utf8");
  } catch {
    return null;
  }
}

const baselineRel = (repoRoot) => path.relative(repoRoot, BASELINE_FILE).split(path.sep).join("/");

// newLines(repoRoot, rel, idxLines) — call-axis lines of the index blob absent from HEAD's blob.
function newLines(repoRoot, rel, idxLines) {
  const head = gitShow(repoRoot, `HEAD:${rel}`);
  if (head === null) return [];
  const seen = new Map();
  for (const l of callAxisLines(rel, gitCalls(parseShell(head.replace(/\r\n/g, "\n"))))) {
    const m = CALL_LINE_RE.exec(l);
    const k = `${m[1]}\t${m[4]}`;
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  const out = [];
  for (const l of idxLines) {
    const m = CALL_LINE_RE.exec(l);
    if (!m || m[2] !== rel) continue;
    const k = `${m[1]}\t${m[4]}`;
    if (seen.get(k) > 0) seen.set(k, seen.get(k) - 1);
    else out.push(`G-new-line: ${rel}:${m[3]}: ${m[4]}`);
  }
  return out;
}

// stagedVerdict({ repoRoot, gLines, inScope, stagedTests, baselineStaged }) → output lines.
function stagedVerdict({ repoRoot, gLines, inScope, stagedTests, baselineStaged }) {
  const rel = baselineRel(repoRoot);
  const idxBase = parseBaseline(gitShow(repoRoot, `:${rel}`));
  const out = gLines.length > 0 || stagedTests.length > 0 ? compare(gLines, idxBase, inScope) : [];
  for (const p of stagedTests) out.push(...newLines(repoRoot, p, gLines));
  if (baselineStaged) {
    const headText = gitShow(repoRoot, `HEAD:${rel}`);
    if (headText === null) out.push(`N-baseline-bootstrap: ${rel}`);
    else out.push(...growth(idxBase, parseBaseline(headText)).map((g) => `G-baseline-grown: ${g}`));
  }
  return out;
}

const treeVerdict = (gLines) => compare(gLines, parseBaseline(fs.existsSync(BASELINE_FILE) ? fs.readFileSync(BASELINE_FILE, "utf8") : ""));

// writeBaseline(gLines, stderr) → rc; an existing baseline may only shrink.
function writeBaseline(gLines, stderr) {
  const next = countLines(gLines);
  if (fs.existsSync(BASELINE_FILE)) {
    const grown = growth(next, parseBaseline(fs.readFileSync(BASELINE_FILE, "utf8")));
    if (grown.length > 0) {
      stderr.write(`check-plans-dir-isolation: --write-baseline refused, the baseline may only shrink:\n${grown.map((g) => `  ${g}\n`).join("")}`);
      return 1;
    }
  }
  fs.writeFileSync(BASELINE_FILE, formatBaseline(next));
  stderr.write(`check-plans-dir-isolation: wrote ${next.size} baseline entr${next.size === 1 ? "y" : "ies"}\n`);
  return 0;
}

module.exports = { treeVerdict, stagedVerdict, writeBaseline, baselineRel };
