#!/usr/bin/env node
"use strict";
// detect(root) — proposes the .agents.json tests section from what <root>/tests already holds.
// A tests/<name>/ beside a tests/<name>.<ext> the runner launches is a suite part (supportDir); any
// other dir holding tests is a category. No category → flat. Categories only → by-target / by-type (by-target
// first when each names a top-level source dir). Direct tests too → those two plus flat, fewest
// uncovered files first, by-* before flat on a tie. A test without a harness load statement →
// testHarness and caseMarker off. `sections[<candidate>]` is ready for `bin/repo-settings
// --write-tests`; `uncoveredByCandidate[<candidate>]` lists the test files it cannot place.
// CLI: node detect.js [--root <dir>] → the proposal as JSON on stdout.

const fs = require("fs");
const path = require("path");
const HOOKS_LIB = path.join(__dirname, "..", "..", "..", "hooks", "lib");
const { nativePath, placementIn } = require(path.join(HOOKS_LIB, "repo-settings"));
const { RUNNER } = require(path.join(HOOKS_LIB, "repo-settings", "placement"));
const { entriesWhere, matchBasename } = require(path.join(HOOKS_LIB, "test-language-registry"));
const { translateEre } = require(path.join(HOOKS_LIB, "ere", "translate"));

const TESTS_DIR = "tests";
const TEST_FILE_RE = /\.(sh|bash|js|cjs|mjs|ps1|py)$/i;
const HELPER_DIRS = new Set(["lib", "fixtures", "fixture", "helpers", "golden", "node_modules"]);
// A harness load is a line-anchored load statement: the registry's helperLibrary regexes, except an
// entry whose sourceRegex is loose (`looseSourceRegex`); JS_LOAD_RE stands in for that one.
// Only sourceRegex is dropped for a loose entry; its sharedSourceRegex still counts (line-anchored).
const JS_LOAD_RE = /^\s*(?:(?:(?:const|let|var)\s+[^=]+=\s*)?require\(\s*|import\s+(?:[^'"]+\s+from\s+)?)["'][^"']*\/harness(?:\.[cm]?js)?["']/;
const LOAD_RES = [
  JS_LOAD_RE,
  ...entriesWhere("helper-library")
    .flatMap((e) =>
      e.helperLibrary.looseSourceRegex
        ? [e.helperLibrary.sharedSourceRegex]
        : [e.helperLibrary.sourceRegex, e.helperLibrary.sharedSourceRegex])
    .filter(Boolean)
    .map(translateEre)
    .filter((t) => t.status === "ok")
    .map((t) => t.regex),
];
const COMMENT_RE = /^\s*(#|\/\/)/;
const loadsHarness = (text) =>
  text.split(/\r?\n/).some((l) => !COMMENT_RE.test(l) && LOAD_RES.some((re) => re.test(l)));

function walk(dir, rel, out) {
  let ents;
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of ents) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!HELPER_DIRS.has(e.name)) walk(path.join(dir, e.name), r, out);
    } else if (TEST_FILE_RE.test(e.name)) {
      out.push(r);
    }
  }
}

// A helper such as x.ps1 is never launched, so it is no entrypoint and must not hide the tests in x/.
const launchable = (f) => (matchBasename(path.posix.basename(f)) || {}).status === "supported";

// A suite subfile `a/x/y` counts as placed when an entrypoint `a/x.<ext>` beside its dir is itself placed:
// directly in a category dir, or a suite subfile with an entrypoint of its own.
function hasEntrypoint(files, f) {
  const segs = f.split("/");
  const prefix = [...segs.slice(0, -2), `${segs[segs.length - 2]}.`].join("/");
  return files.some((e) =>
    e.startsWith(prefix) && !e.slice(prefix.length).includes("/") && launchable(e) &&
    (segs.length === 3 || hasEntrypoint(files, e)));
}

// uncoveredTests(section, files) — the test files no consumer of the proposed section treats as a test.
function uncoveredTests(section, files) {
  const flat = section.categorization === "flat";
  const out = [];
  for (const f of files) {
    const rel = `${TESTS_DIR}/${f}`;
    const { kind } = placementIn(section, rel);
    // flat runs only direct files, so no entrypoint rescues a deeper one.
    const unplaced = kind === "suite-subfile" && (flat || !hasEntrypoint(files, f));
    if (unplaced || (kind === "flat" && !flat)) out.push({ path: rel, placement: kind });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

function detect(rootArg) {
  const root = path.resolve(nativePath(String(rootArg || process.cwd())));
  const testsRoot = path.join(root, TESTS_DIR);
  const files = [];
  walk(testsRoot, "", files);
  const direct = files.filter((f) => !f.includes("/") && f !== RUNNER);
  const subdirs = [...new Set(files.filter((f) => f.includes("/")).map((f) => f.split("/")[0]))];
  const categories = subdirs.filter((d) => !direct.some((f) => f.startsWith(`${d}.`) && launchable(f)));
  let candidates = ["flat"];
  if (categories.length > 0) {
    const allTargets = categories.every((d) => fs.existsSync(path.join(root, d)));
    candidates = allTargets ? ["by-target", "by-type"] : ["by-type", "by-target"];
    if (direct.length > 0) candidates.push("flat");
  }
  const usesHarness = (f) => {
    try {
      return loadsHarness(fs.readFileSync(path.join(testsRoot, ...f.split("/")), "utf8"));
    } catch {
      return false;
    }
  };
  const harness = files.length > 0 && files.every(usesHarness) ? "on" : "off";
  let topDirs = [];
  try {
    topDirs = fs.readdirSync(testsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    topDirs = [];
  }
  const supportDirs = topDirs.filter((d) => !categories.includes(d)).sort();
  const sections = {};
  const uncoveredByCandidate = {};
  for (const c of candidates) {
    const s = { dir: TESTS_DIR, categorization: c };
    if (c === "by-target") s.categories = categories.map((d) => ({ dir: d, covers: [d] }));
    if (c === "by-type") s.categories = categories.map((d) => ({ dir: d }));
    s.supportDirs = supportDirs;
    s.testHarness = harness;
    s.caseMarker = harness;
    sections[c] = s;
    uncoveredByCandidate[c] = uncoveredTests(s, files);
  }
  // The sort is stable and flat was added last, so by-* wins a tie.
  candidates.sort((a, b) => uncoveredByCandidate[a].length - uncoveredByCandidate[b].length);
  return {
    ...sections[candidates[0]],
    candidates,
    sections,
    testFiles: files.length,
    uncoveredTests: uncoveredByCandidate[candidates[0]],
    uncoveredByCandidate,
  };
}

module.exports = { detect };

if (require.main === module) {
  const i = process.argv.indexOf("--root");
  process.stdout.write(`${JSON.stringify(detect(i > 0 ? process.argv[i + 1] : process.cwd()), null, 2)}\n`);
}
