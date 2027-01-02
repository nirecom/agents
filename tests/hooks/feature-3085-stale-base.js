"use strict";
// Tests: hooks/pre-commit.d/stale-base.js
// Tags: feature-3085, pre-commit, pre-commit-node, stale-base, origin-default-ref, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - origin/main is a local ref here; no fetch makes a real one old.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
//
// The advice is recognised by the ref it names: no other line of a run holds "origin/main".
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, textOf, cjk, GATES } = require("./feature-3085-full-report/world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-stale-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const REF = "refs/remotes/origin/main";
const UNDECLARED = "check-on-demand-rules";
const fail = (name) => ({ [name]: { rc: 1, lines: ["note.txt:1: bad word"] } });
const advised = (text) => text.includes("origin/main");

const base = W.git(W.H, ["rev-parse", "main"]);
const ahead = W.git(W.H, ["commit-tree", "-p", base, "-m", "upstream", `${base}^{tree}`]);

function staged(files = {}) {
  const dir = W.tree("stale");
  for (const [rel, body] of Object.entries({ "note.txt": "n\n", ...files })) W.write(dir, rel, body);
  W.git(dir, ["add", "-A"]);
  return dir;
}
// behind(sha, fn) — runs fn while origin/main stands at sha; without one there is no such ref.
function behind(sha, fn) {
  if (sha) W.git(W.H, ["update-ref", REF, sha]);
  try { return fn(); } finally { if (sha) W.git(W.H, ["update-ref", "-d", REF]); }
}

caseBegin("a-declared-gate-on-an-old-base-gets-the-advice", "hooks/pre-commit.d/stale-base.js");
test("each gate that depends on the main checkout advises when the branch is behind, and still blocks", () => {
  const dir = staged();
  behind(ahead, () => {
    for (const name of GATES.map((g) => g[2]).filter((n) => n !== UNDECLARED)) {
      const r = W.main(dir, [], { gates: fail(name) });
      assert.strictEqual(r.status, 1, name);
      assert.ok(`${r.stdout}${r.stderr}`.includes("note.txt:1: bad word"), name);
      assert.ok(advised(`${r.stdout}${r.stderr}`), `${name}: no advice`);
    }
  });
});
caseEnd();

caseBegin("no-advice-without-an-old-base-or-a-declaration", "hooks/pre-commit.d/stale-base.js");
test("no advice for a gate without the declaration, another check, a pass, an up-to-date branch or a missing ref", () => {
  const dir = staged();
  const lang = staged({ "src/lang.js": `${cjk(1)}\n` });
  for (const [label, sha, cwd, gates, rc] of [
    ["a gate without the declaration", ahead, dir, fail(UNDECLARED), 1], ["another check", ahead, lang, {}, 1], ["a pass", ahead, dir, {}, 0],
    ["an up-to-date branch", base, dir, fail("check-root-names"), 1], ["no ref", null, dir, fail("check-root-names"), 1],
  ]) {
    const r = behind(sha, () => W.main(cwd, [], { gates }));
    assert.strictEqual(r.status, rc, `${label}: ${r.stderr}`);
    assert.ok(!advised(`${r.stdout}${r.stderr}`), `${label}: advice was given`);
  }
});
caseEnd();

caseBegin("the-full-report-has-the-advice-and-the-same-hash", "hooks/pre-commit.d/stale-base.js");
test("the full report carries the advice, and the advice does not change the set hash", () => {
  const dir = staged();
  const gates = fail("check-root-names");
  const old = behind(ahead, () => W.fullReport(dir, { gates }));
  const fresh = behind(base, () => W.fullReport(dir, { gates }));
  assert.ok(advised(textOf(old.json.checks)) && !advised(textOf(fresh.json.checks)));
  assert.strictEqual(old.json.set_hash, fresh.json.set_hash);
});
caseEnd();
