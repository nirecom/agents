"use strict";
// Tests: hooks/lib/early-precommit/fingerprint.js
// Tags: feature-3085, pre-commit, pre-commit-node, early-run, hash, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - the wording of the real gate checkers, which are stubs here, may carry a volatile part.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
//
// The hash of the set of violations decides whether an approval still holds, so each case asks
// one question: does this difference between two early runs change the hash?
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, cjk, email, REPO } = require("./feature-3085-full-report/world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-hash-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const block = `${many(14, (i) => `// line ${i}`).join("\n")}\nconst b = 1;\n`;
const long = (n) => `${many(n, (i) => `const v${i} = ${i};`).join("\n")}\n`;
const gate = (...lines) => ({ "check-root-names": { rc: 1, lines } });

// hashOf(files, gates) — the set hash of an early run over these files in a worktree of their own.
function hashOf(files, gates = {}) {
  const dir = W.tree("h");
  for (const [rel, body] of Object.entries(files)) W.write(dir, rel, body);
  const r = W.early(dir, { gates });
  assert.strictEqual(r.status, "violations", JSON.stringify(r.unconfirmed));
  assert.match(r.setHash, /^[0-9a-f]{64}$/);
  return r.setHash;
}
const BASE = gate("src/a.txt:3: bad word", "src/b.txt:5: bad word");
let base = null;
const baseHash = () => (base = base || hashOf({}, BASE));

caseBegin("the-same-violations-hash-the-same-twice", "hooks/lib/early-precommit/fingerprint.js");
test("every kind of violation hashes the same in two runs", () => {
  const files = {
    "src/lang.js": `${cjk(1)}\n${cjk(2)}\n`, "src/block.js": block, "src/long.js": long(620), "scripts/nobit.sh": "#!/bin/bash\n",
    "tests/hooks/feature-1-x.js": "\"use strict\";\nconsole.log(1);\n", "mail.txt": `${email("user-a")}\n`,
  };
  const gates = { ...BASE, "prompt-extraction": { rc: 1, lines: ["rules/x.md:4: %TMP%/index"] }, "check-md-contracts": { rc: 1, lines: ["docs/x.md:1: %TMP%/index"] } };
  assert.strictEqual(hashOf(files, gates), hashOf(files, gates));
});
caseEnd();

caseBegin("volatile-parts-do-not-change-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("the order of the lines and the position line numbers do not change the hash", () => {
  assert.strictEqual(hashOf({}, gate("src/b.txt:5: bad word", "src/a.txt:3: bad word")), baseHash(), "order");
  assert.strictEqual(hashOf({}, gate("src/a.txt:30: bad word", "src/b.txt:51: bad word")), baseHash(), "line numbers");
});
caseEnd();

caseBegin("a-shift-of-real-violations-does-not-change-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("moving the offending lines down does not change the hash", () => {
  const at = (pad) => ({ "src/lang.js": `${pad}${cjk(1)}\n`, "src/block.js": `${pad}${block}`, "mail.txt": `${pad}${email("user-a")}\n` });
  assert.strictEqual(hashOf(at("")), hashOf(at("const p = 1;\nconst q = 2;\n")));
});
caseEnd();

caseBegin("summary-lines-do-not-change-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("a further clean file, counted in the summary lines only, does not change the hash", () => {
  assert.strictEqual(hashOf({ "src/block.js": block }), hashOf({ "src/block.js": block, "src/ok.js": "const a = 1;\n" }));
});
caseEnd();

caseBegin("a-different-set-changes-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("fewer, more, or differently counted violations change the hash", () => {
  const seen = [
    baseHash(),
    hashOf({}, gate("src/a.txt:3: bad word")),
    hashOf({}, gate("src/a.txt:3: bad word", "src/b.txt:5: bad word", "src/c.txt:1: bad word")),
    hashOf({}, gate("src/a.txt:3: bad word", "src/a.txt:4: bad word", "src/b.txt:5: bad word")),
    hashOf({}, { "check-md-contracts": BASE["check-root-names"] }),
  ];
  assert.strictEqual(new Set(seen).size, seen.length, seen.join("\n"));
});
caseEnd();

caseBegin("a-number-in-the-text-changes-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("a number that is part of the violation changes the hash", () => {
  assert.notStrictEqual(hashOf({ "src/long.js": long(620) }), hashOf({ "src/long.js": long(621) }));
});
caseEnd();

caseBegin("a-different-hidden-value-changes-the-hash", "hooks/lib/early-precommit/fingerprint.js");
test("a value that is hidden in the report still changes the hash", () => {
  assert.notStrictEqual(hashOf({ "mail.txt": `${email("user-a")}\n` }), hashOf({ "mail.txt": `${email("user-b")}\n` }), "outbound scan");
  assert.notStrictEqual(hashOf({ "src/lang.js": `${cjk(1)}\n` }), hashOf({ "src/lang.js": `${cjk(2)}\n` }), "code-lang");
});
caseEnd();

caseBegin("the-key-names-the-step-and-the-set", "hooks/lib/early-precommit/fingerprint.js");
test("the approval key is 8 hex digits and differs per step and per set", () => {
  let mod = null;
  try { mod = require(path.join(REPO, "hooks", "lib", "early-precommit", "fingerprint.js")); } catch (e) { assert.fail(`fingerprint.js not loadable: ${e.message.split("\n")[0]}`); }
  assert.strictEqual(typeof mod.acceptKey, "function", "fingerprint.js does not export acceptKey()");
  const [a, b] = ["a".repeat(64), "b".repeat(64)];
  const keys = [["write_tests", a], ["write_code", a], ["docs", a], ["write_tests", b]].map((x) => mod.acceptKey(...x));
  for (const k of keys) assert.match(k, /^[0-9a-f]{8}$/);
  assert.strictEqual(new Set(keys).size, keys.length);
  assert.strictEqual(mod.acceptKey("docs", a), keys[2]);
});
caseEnd();
