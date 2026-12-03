"use strict";
// Fixture helpers shared by the feature-3207-move-source-pool*.js entrypoints (#3207): bash test
// bodies, one pre-commit gate's verdict over a fixture index, and the verdict assertions. Each
// entrypoint keeps its own isolation (harness isolate, temp root, env) and passes it in via make(ctx).

const assert = require("node:assert");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const L = require("../feature-2502-language-match-gate/common");

const { CHECKOUT, MB, ME, git, writeRel } = L;
const RUNNER = path.join(CHECKOUT, "tests", "lib", "precommit-check-runner.js");
const POOL_LIB = path.join(CHECKOUT, "hooks", "lib", "test-gates", "move-source-pool.js");
const HARNESS_LINE = 'source "$(dirname "$0")/../../tests/lib/harness.sh"';

// sh(tests, cases, o) — a bash test body. cases: [[name, target], ...]; o.noHarness drops the helper
// load line, o.noMarkers writes each case as a bare echo, o.pre / o.post add raw lines around the cases.
function sh(tests, cases = [], o = {}) {
  const l = ["#!/usr/bin/env bash", `# Tests: ${tests}`, "# Tags: scope:common"];
  if (!o.noHarness) l.push(HARNESS_LINE);
  l.push(...(o.pre || []));
  for (const [n, t] of cases) {
    if (o.noMarkers) l.push(`echo ${n}`);
    else l.push(`${MB} "${n}" "${t}"`, `echo ${n}`, ME);
  }
  l.push(...(o.post || []));
  return l.join("\n") + "\n";
}

// js(tests, cases) — a JS test body with harness-marked cases ([[name, target], ...]).
const JB = "case" + "Begin";
const JE = "case" + "End";
function js(tests, cases = []) {
  const l = [`// Tests: ${tests}`, "// Tags: scope:common", `const { ${JB}, ${JE} } = require("../lib/harness");`,
    'const { test } = require("node:test");'];
  for (const [n, t] of cases) l.push(`${JB}("${n}", "${t}");`, `test("${n}", () => {});`, `${JE}();`);
  return l.join("\n") + "\n";
}

// A bash self-implemented harness: a counter and a redefinition of the helper's pass.
const SELF_IMPL = ["PASS=0", "pass() { echo ok; }"];

// Header with a JS token: a mismatch for a bash test.
const MM_HDR = "bin/foo.js, bin/foo.sh, bin/bar.sh";

// gate(repo, name) — one tests-frontmatter gate over repo's index (rc 1 block, 0 pass, 3 throw).
function gate(repo, name) {
  const r = spawnSync(process.execPath, [RUNNER, "--cfg", CHECKOUT, "tests-frontmatter", name], {
    cwd: repo, encoding: "utf8", env: process.env, timeout: 180000,
  });
  const text = `${r.stdout || ""}\n${r.stderr || ""}`;
  return { rc: r.status, text, show: `${name} gate rc=${r.status} output=[${text}]` };
}

// highLines(p, code) — the blocking lines of code: `HIGH: ... code=<code>`, or the frontmatter
// gate's `<code>: <path>` form.
const highLines = (p, code) => p.text.split(/\r?\n/)
  .filter((l) => (/^HIGH:/.test(l) && l.includes(`code=${code}`)) || l.startsWith(`${code}: `));

// passes(p, codes) — rc 0 and no HIGH line of any code.
function passes(p, codes) {
  assert.strictEqual(p.rc, 0, p.show);
  for (const c of codes) assert.deepStrictEqual(highLines(p, c), [], p.show);
}

// blocks(p, code, rel, target) — rc 1 and a HIGH line of code naming rel (and target when given).
function blocks(p, code, rel, target) {
  assert.strictEqual(p.rc, 1, p.show);
  const hit = highLines(p, code).find((l) => l.includes(rel) && (!target || l.includes(target)));
  assert.ok(hit, `a HIGH ${code} line naming ${rel}${target ? ` and ${target}` : ""}: ${p.show}`);
}

// notNamed(p, code, rel) — no HIGH line of code names rel.
function notNamed(p, code, rel) {
  const names = (l) => l.endsWith(rel) || l.includes(`${rel}:`) || l.includes(`${rel} `);
  assert.deepStrictEqual(highLines(p, code).filter(names), [], p.show);
}

// stage(repo, files, removed) — write and stage files ({rel: body}), git rm removed rels.
function stage(repo, files = {}, removed = []) {
  for (const [rel, body] of Object.entries(files)) writeRel(repo, rel, body);
  for (const rel of removed) git(repo, "rm", "-q", "--", rel);
  git(repo, "add", "-A");
}

// guidanceStrings() — the string constants move-source-pool.js exports (the ordering guidance
// wording is decided at implementation time); [] while the module does not exist.
function guidanceStrings() {
  let mod;
  try {
    mod = require(POOL_LIB);
  } catch (_e) {
    return [];
  }
  return Object.values(mod).filter((v) => typeof v === "string" && v.length > 20);
}

// carriesGuidance(text) — text holds one of the exported guidance constants.
function carriesGuidance(text, show) {
  const g = guidanceStrings();
  assert.ok(g.length > 0, `move-source-pool.js exports a guidance string constant: ${show}`);
  assert.ok(g.some((s) => text.includes(s)), `the output carries the move-source guidance [${g.join(" | ")}]: ${show}`);
}

// mergeInProgress(repo) — leave repo mid-merge (MERGE_HEAD set) with an unrelated side branch.
function mergeInProgress(repo) {
  const main = git(repo, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(repo, "checkout", "-q", "-b", "side");
  writeRel(repo, "docs/side.md", "side\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "side");
  git(repo, "checkout", "-q", main);
  writeRel(repo, "docs/main.md", "main\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "main");
  git(repo, "merge", "-q", "--no-ff", "--no-commit", "side");
}

// once(fn) — fn's result computed on the first call only (one fixture serves several cases).
function once(fn) {
  let done = false;
  let v;
  return () => {
    if (!done) {
      v = fn();
      done = true;
    }
    return v;
  };
}

module.exports = {
  ...L, POOL_LIB, HARNESS_LINE, sh, js, SELF_IMPL, MM_HDR, gate, highLines, passes, blocks, notNamed, stage,
  guidanceStrings, carriesGuidance, mergeInProgress, once,
};
