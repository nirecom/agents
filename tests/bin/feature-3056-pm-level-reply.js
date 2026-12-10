"use strict";
// tests/bin/feature-3056-pm-level-reply.js
// Tests: bin/find-peer.d/main.js, skills/_shared/pm-supervisor-duties.md
// Tags: TL2, scope:issue-specific, pm-session, pm-level, find-peer, cross-session, issue-3056
// #3056 T9: a reply goes to the DESTINATION of `find-peer --session <from-session>`, so a promoted PM whose name now
// heads "[PML2]" is still reached; when find-peer finds no row it exits 5 (not-in-list) and the reply falls back to
// `from`. The PM session and the workflow session duties both state that rule.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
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

caseBegin("pml2-reply-duty-text", "skills/_shared/pm-supervisor-duties.md");
const MD = fs.readFileSync(path.join(FP.ROOT, "skills", "_shared", "pm-supervisor-duties.md"), "utf8").replace(/\r/g, "");
// section(h2, h3) -> the body of that H3 under that H2 (up to the next H2 or H3).
function section(h2, h3) {
  const lines = MD.split("\n");
  const a = lines.indexOf(`## ${h2}`);
  const b = a < 0 ? -1 : lines.indexOf(`### ${h3}`, a);
  if (b < 0) return "";
  const end = lines.findIndex((l, i) => i > b && /^#{2,3} /.test(l));
  return lines.slice(b + 1, end < 0 ? lines.length : end).join("\n");
}
const RULE = "the `DESTINATION` of `find-peer --session <from-session>`, or `from` when that fails";
test("T9 the PM session start duties send a reply to the find-peer DESTINATION, or from when that fails", () => {
  const s = section("PM session", "Session start");
  assert.ok(s.includes(`send the reply to ${RULE}`), `no reply rule in PM session / Session start (${s.length} chars)`);
});
test("T9 the workflow session duties reply to a PM message at the find-peer DESTINATION, or from when that fails", () => {
  const s = section("Workflow session", "Issue start");
  assert.ok(s.includes(`reply to a PM message at ${RULE}`), `no reply rule in Workflow session / Issue start (${s.length} chars)`);
});
caseEnd();
