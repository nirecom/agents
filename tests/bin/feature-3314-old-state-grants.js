"use strict";
// Tests: bin/check-glossary-drift, bin/check-glossary-provenance, bin/concern-ledger, hooks/workflow-state/glossary-check/record.js
// Tags: TL2, scope:issue-specific, issue-3314, glossary, migration, drift, provenance, concern-ledger, test-lang-exception:e2e
// #3314 S5: a state written before the accept sentinel was removed still holds grants / ledger_grants /
// expired_grants. They are not read, raise no error, and let no check pass.
// Regression cases (they pass before the change too): a record without findings stays valid; non-array values
// in a new drift check; non-array values and null entries in the provenance check.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
after(() => restore());
const F = require("./feat-2529-glossary-drift/fixture");
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(F.STATE_DIR, "no-transcripts");
const R = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/record.js"));

const OLD_KEYS = ["grants", "ledger_grants", "expired_grants"];
const VARIANT = "Glossary-Drift";
const DRIFTING = `# Plan\n\n## Body\n\nMid-line the ${VARIANT} shows up here.\n`;
const DISCRIM = "abcd1234";
const REASON = "accepted before";
const notCrashed = (r) => assert.doesNotMatch(r.all, /TypeError|\n\s+at .+:\d+:\d+/);
const heldKeys = (rec) => OLD_KEYS.filter((k) => (Array.isArray(rec[k]) ? rec[k].length > 0 : rec[k] !== undefined));

// What the removed accept wrote for the open finding of `rec`.
const oldGrants = (rec) => ({
  grants: [{ norm: F.TERM, fingerprint: rec.fingerprint, reason: REASON, variants: [VARIANT] }],
  ledger_grants: [{ norm: F.TERM, discrim: DISCRIM, reason: REASON }],
  expired_grants: [{ norm: F.TERM, term: F.TERM, fingerprint: "0".repeat(64), reason: REASON, cause: "variants" }],
});
const MALFORMED = {
  "non-array values": () => ({ grants: "x", ledger_grants: 5, expired_grants: { a: 1 } }),
  "null entries": () => ({ grants: [null], ledger_grants: [null], expired_grants: [null] }),
};

// A session at `step` whose recorded check of `body` then gains the keys old(rec).
function planSession(step, body, old) {
  const sid = F.newSid("oldgrant");
  const repo = F.mkRepo("oldgrant");
  F.writeIntent(sid);
  F.writePlan(sid, step, body);
  F.seedAt(sid, step, repo);
  F.drift(sid, step, repo, true);
  const rec = F.recordOf(sid, step);
  assert.ok(rec, "fixture: the check is recorded");
  F.inject(sid, step, R.RECORD_KEY, Object.assign({}, rec, old(rec)));
  return { sid, repo, rec };
}
const verdict = (s, step, mode) => R.evaluateGlossaryCheck(s.sid, step, F.readState(s.sid), { mode, repoDir: s.repo });

caseBegin("old-grants-resolve-no-finding", "hooks/workflow-state/glossary-check/record.js");
for (const step of ["outline", "detail"]) {
  for (const [name, old] of Object.entries(Object.assign({ "a grant of this fingerprint": oldGrants }, MALFORMED))) {
    test(`${step}, ${name}: the boundary and the commit gate still see the finding`, () => {
      const s = planSession(step, DRIFTING, old);
      assert.strictEqual(s.rec.findings.length, 1, "fixture: one finding");
      for (const mode of ["boundary", "commit"]) {
        const v = verdict(s, step, mode);
        assert.strictEqual(v.code, "glossary-findings-unresolved", `${mode}: ${JSON.stringify(v)}`);
        assert.doesNotMatch(JSON.stringify(v), /GLOSSARY_ACCEPTED/, mode);
      }
    });
  }
}
test("a record without findings stays valid beside the old keys", () => {
  const s = planSession("outline", "# Plan\n\n## Body\n\nThe glossary drift is spelled as agreed.\n", oldGrants);
  assert.strictEqual(verdict(s, "outline", "boundary").ok, true);
});
caseEnd();

caseBegin("old-grants-are-not-carried-into-a-new-check", "bin/check-glossary-drift");
for (const [name, old] of Object.entries(Object.assign({ "a grant of this fingerprint": oldGrants }, MALFORMED))) {
  for (const [what, body] of [["the same text", DRIFTING], ["an edit elsewhere", `${DRIFTING}\nAnother sentence.\n`]]) {
    test(`${name}, ${what}: the check reports the drift and records none of the keys`, () => {
      const s = planSession("outline", DRIFTING, old);
      F.writePlan(s.sid, "outline", body);
      const r = F.drift(s.sid, "outline", s.repo, true);
      notCrashed(r);
      assert.strictEqual(r.code, 1, r.all);
      assert.strictEqual(F.driftLines(r.all).length, 1, r.all);
      assert.deepStrictEqual(heldKeys(F.recordOf(s.sid, "outline")), []);
    });
  }
}
caseEnd();

caseBegin("old-grants-pass-no-glossary-operation", "bin/check-glossary-provenance");
const OPERATION = { norm: "stray term", operation: "add", category: "user", reason: REASON };
const provenanceGrants = (rec) => {
  const grant = Object.assign({ fingerprint: rec.fingerprint }, OPERATION);
  return { grants: [grant], expired_grants: [Object.assign({ term: "stray term" }, grant)] };
};
for (const [name, old] of Object.entries(Object.assign({ "a grant of this fingerprint": provenanceGrants }, MALFORMED))) {
  test(`${name}: an operation the intent does not name stays blocked`, () => {
    const sid = F.newSid("oldprov");
    const repo = F.mkRepo("oldprov");
    F.writeIntent(sid, { rows: [["unrelated thing", "session", "add", "Not a glossary term."]] });
    F.seedAt(sid, "review_docs", repo);
    const userMd = "docs/glossary/user.md";
    F.stageFile(repo, userMd, `${F.GLOSSARY_FILES[userMd]}\n${F.entry("stray term", "A term the intent does not name.")}`);
    const run = () => F.runNode("bin/check-glossary-provenance", ["--staged", "--session", sid, "--repo", repo], { cwd: repo });
    const recorded = () => F.ann(sid, R.PROVENANCE_STEP, R.PROVENANCE_KEY);
    const first = run();
    assert.strictEqual(first.code, 1, `fixture: blocked without a grant: ${first.all}`);
    F.inject(sid, R.PROVENANCE_STEP, R.PROVENANCE_KEY, Object.assign({}, recorded(), old(recorded())));
    const again = run();
    notCrashed(again);
    assert.strictEqual(again.code, 1, again.all);
    assert.match(again.all, /BLOCK: stray term add user/);
    assert.deepStrictEqual(heldKeys(recorded()), []);
  });
}
caseEnd();

caseBegin("old-ledger-grant-closes-no-concern", "bin/concern-ledger");
test("a tagged concern whose spelling remains in the text is not accepted", () => {
  const s = planSession("outline", DRIFTING, oldGrants);
  const ledger = path.join(F.STATE_DIR, `${s.sid}.control`, "outline-plan-concern-ledger.txt");
  fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.writeFileSync(ledger, `#concern-ledger-v2|outline-plan|${s.sid}|cycle=1\nC1|HIGH|open|1|1|plan#s1:correctness|${DISCRIM}|review-plan-codex|review-plan-codex|-|[glossary-drift term=${F.TERM}] spelling differs from the glossary\n`);
  const r = spawnSync("bash", [F.slash(path.join(F.ROOT, "bin", "concern-ledger")), "accept", "--plans-dir", F.slash(F.PLANS_DIR),
    "--session-id", s.sid, "--format", "outline-plan", "--id", "C1", "--reason", REASON], { cwd: s.repo, encoding: "utf8", timeout: 60000 });
  assert.strictEqual(r.status, 4, `${r.stdout}${r.stderr}`);
});
caseEnd();
