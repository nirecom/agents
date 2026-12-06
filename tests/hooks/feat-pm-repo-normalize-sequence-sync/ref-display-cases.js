"use strict";
// Fragment of tests/hooks/feat-pm-repo-normalize-sequence-sync.js (#3026 decision 1): bin/pm-state's
// user-facing refusals show a home-repo ref as #N (refDisplay with the home of contextOf / ctx.homeRepo) and
// another repo's ref in full; the owner JSON keeps the full label (machine use). run(ctx) is called by the
// dispatcher with its fixture: {P, HOME, tmp, cliWithInbox, pmFor}.
const { caseBegin, caseEnd } = require("../../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

function run(ctx) {
  const { P, HOME, tmp, cliWithInbox, pmFor } = ctx;
  const row = (ref) => Object.assign({ reason: "r", blocked_by: [], conflicts: [] }, ref);
  const tablesOf = (refs) => [{ title: "T", waves: [{ issues: refs.map(row) }] }];
  // setSequence(sid, refs) -> the cli result of `set-sequence --file` with a table naming refs (forge: no parents).
  let k = 0;
  function setSequence(sid, refs) {
    const file = path.join(tmp, `seq-display-${++k}.json`);
    fs.writeFileSync(file, JSON.stringify({ tables: tablesOf(refs) }));
    return cliWithInbox(() => "", ["set-sequence", "--file", file], sid);
  }

caseBegin("sequence-duplicate-reason-ref-display", "bin/lib/pm-state/sequence.js");
  test("D1 checkSequence names a duplicated home issue #5, not acme/widgets#5 (refused before any forge read)", () => {
    const ancestry = { prefetch: () => { throw new Error("forge read before the duplicate refusal"); }, holdersOf: () => { throw new Error("unexpected"); } };
    const r = P.load("bin/lib/pm-state/sequence.js").checkSequence(tablesOf([{ number: 5 }, { number: 5, repo: HOME }]), { id: "pm-dddddddddd", issues: [{ number: 5, repo: HOME }] }, { ancestry, homeRepo: HOME });
    assert.strictEqual(r.kind, "structure", JSON.stringify(r));
    assert.ok(r.reason.includes("duplicate issue in the sequence: #5"), r.reason);
    assert.ok(!r.reason.includes(`${HOME}#5`), r.reason);
  });
caseEnd();

caseBegin("cli-sequence-refusal-ref-display", "bin/lib/pm-state/cli.js");
  test("S1 set-sequence out of range names #M (home) and other/lib#77 (another repo) in full", () => {
    const { sid } = pmFor("set-sequence");
    const held = P.readPm(sid).issues[0].number;
    const m = held + 500;
    const r = setSequence(sid, [{ number: held, repo: HOME }, { number: m, repo: HOME }, { number: 77, repo: "other/lib" }]);
    assert.strictEqual(r.code, 1, `${r.out} ${r.err}`);
    assert.ok(r.err.includes("out-of-range: #"), r.err);
    assert.ok(new RegExp(`(^|[^\\w/])#${m}\\b`).test(r.err) && !r.err.includes(`${HOME}#${m}`), r.err);
    assert.ok(r.err.includes("other/lib#77"), r.err);
  });
  test("S2 owner with two issues keeps each issue in the full owner/repo#N form", () => {
    const a = pmFor("set-reason");
    const b = pmFor("set-reason");
    const na = P.readPm(a.sid).issues[0].number;
    const nb = P.readPm(b.sid).issues[0].number;
    const r = cliWithInbox(() => "", ["owner", "--issue", `#${na}`, "--issue", `#${nb}`], a.sid, { forgeKindOf: () => "github" });
    assert.strictEqual(r.code, 0, r.err);
    const got = JSON.parse(r.out.trim());
    assert.deepStrictEqual(got.owners.map((o) => o.issue), [`${HOME}#${na}`, `${HOME}#${nb}`], r.out);
  });
caseEnd();
}

module.exports = { run };
