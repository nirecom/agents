"use strict";
// tests/bin/feature-3056-pm-level-reply.js
// Tests: bin/find-peer.d/main.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level, find-peer, cross-session, issue-3056
// #3056 T9: a reply goes to the DESTINATION of `find-peer --session <from-session>`, so a promoted PM whose name now
// heads "[PML2]" is still reached; when find-peer finds no row it exits 5 (not-in-list) and names no
// destination. What the reply then does (stop, or fall back to `from`): tests/bin/feature-3331-peer-msg-prepare-reply.js.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const FP = require("./feature-2668-find-peer/fixtures");

const restore = isolate();
const tmp = FP.tmpRoot();
const P = FP.makeFixtures(tmp);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const main = FP.load("bin/find-peer.d/main.js");
const SELF = FP.uuid("5e1f3056");
const PEER = FP.uuid("e0e03056");
const OTHER = FP.uuid("0f0f3056");
const sfx = (sid) => ` sid-${sid.slice(0, 8)}`;

function run(argv, list) {
  const deps = { policy: "name", readHolder: () => "", readIssueBody: () => null, resolveSelf: () => SELF, readSessionsEntries: () => [] };
  const r = main.run(argv.concat(["--agents-file", P.writeFile("agents.txt", FP.realAgentsListText(list))]), deps);
  return { code: r.code, out: r.stdout, kv: FP.parseKv(r.stdout) };
}

caseBegin("pml2-reply-destination", "bin/find-peer.d/main.js");
test("T9 find-peer --session <from-session> resolves a [PML2] row to its name", () => {
  const name = `[PML2] PM-alpha: #4101 Fixture${sfx(PEER)}`;
  const r = run(["--session", PEER], [{ ref: "c0ffee", name }]);
  assert.strictEqual(r.code, 0, r.out);
  assert.strictEqual(r.kv.SESSION_ID, PEER, r.out);
  assert.strictEqual(r.kv.DESTINATION, `${name} [c0ffee]`, r.out);
});
test("T9 find-peer --session with no matching row exits 5 not-in-list and guesses no destination", () => {
  const r = run(["--session", PEER], [{ ref: "d4e5f6", name: `[PM] PM-beta: #4102 Other${sfx(OTHER)}` }]);
  assert.strictEqual(r.code, 5, r.out);
  assert.strictEqual(r.kv.REASON, "not-in-list", r.out);
  assert.strictEqual(r.kv.DESTINATION, undefined, r.out);
});
caseEnd();
