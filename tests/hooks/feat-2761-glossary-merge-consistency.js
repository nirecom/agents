"use strict";
// Tests: hooks/workflow-state/glossary-check/scope/artifact.js, bin/check-glossary-drift, hooks/workflow-gate/glossary-record-checker.js
// Tags: TL2, hooks, glossary, glossary-check, merge, fingerprint, commit-gate, scope:issue-specific
// #2761 C group: during a merge, --record, stepFingerprint, the commit gate and the completion
// boundary all see the same narrowed artifact, so their fingerprints agree; an undecidable merge
// state agrees too (every staged path on both sides). All regression cases for #3314.
// TL3 gap (what this test does NOT catch):
// - the real commit gate hook firing on a merge commit issued by a claude session.
// Fixtures: tests/lib/glossary-check-fixture.js, tests/hooks/feat-2529-glossary-commit-gate/gate.js, ./feat-2761-glossary-merge/fixture.js.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g2761-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.CLAUDE_CODE_SESSION_ID;
process.chdir(os.tmpdir());

const F = require("../lib/glossary-check-fixture");
const G = require("./feat-2529-glossary-commit-gate/gate");
const M = require("./feat-2761-glossary-merge/fixture");
const { stepFingerprint } = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/scope"));

const WORD = F.VARIANT;
const FIXED = `# Fixed\n\nEach ${F.TERM} is checked.\n`;
after(() => {
  restoreIsolation();
  F.finish();
});

function guarded(name, fn) {
  try {
    fn();
  } catch (e) {
    F.check(`${name} ran to the end`, false, (e && e.stack) || e);
  }
}
// The case fails when any F.check inside it (or an exception, via guarded) adds a failure.
const verdict = (label, fn) => () => noNewFailures(F.failureCount, () => guarded(label, fn));

const fpNow = (sid, step, repo) => stepFingerprint(sid, step, { repoDir: repo });

// The fingerprint stepFingerprint computes now equals the one the step's record holds.
function fpAgrees(label, sid, step, repo, rec) {
  const now = fpNow(sid, step, repo);
  return F.check(`${label}: stepFingerprint equals the recorded fingerprint`,
    now.ok && !!rec && rec.fingerprint === now.fingerprint, `${JSON.stringify(now)} vs ${rec && rec.fingerprint}`);
}

// Standard merge + a session at review_docs with review_tests / review_security / review_docs complete.
function completedMergeSession(tag) {
  const repo = F.mkRepo(tag);
  M.standardMerge(repo, WORD);
  const sid = F.seedSession(tag, "review_docs", { cwd: repo, ownStatus: "complete" });
  F.appendRaw(sid, [F.stepStatusEvent("review_tests", "complete"), F.stepStatusEvent("review_security", "complete")]);
  G.recordReviewScope(sid, repo);
  return { repo, sid };
}

caseBegin("record and stepFingerprint agree during a merge", "bin/check-glossary-drift");
test("C1: record and stepFingerprint agree during a merge", verdict("C1", () => {
  const repo = F.mkRepo("c1");
  M.standardMerge(repo, WORD);
  const sid = F.seedSession("c1", "review_docs", { cwd: repo });
  const r = F.drift(sid, "review_docs", repo);
  F.check("C1 --record exits 1 on the resolved file's drift", r.code === 1, `exit=${r.code} ${r.out}${r.err}`);
  const rec = F.recordOf(sid, "review_docs");
  fpAgrees("C1", sid, "review_docs", repo, rec);
  F.check("C1 the record's findings come from docs/shared.md only",
    !!rec && rec.findings.length > 0 && rec.findings.every((f) => /docs\/shared\.md/.test(String(f.where || f.path || ""))), JSON.stringify(rec && rec.findings));
}));
caseEnd();

caseBegin("commit gate judges the narrowed steps", "hooks/workflow-gate/glossary-record-checker.js");
test("C2: commit gate judges the narrowed steps", verdict("C2", () => {
  const s = completedMergeSession("c2");
  G.recordOk("C2 review_docs", F.drift(s.sid, "review_docs", s.repo), 1);
  const after = G.scan(s.sid, s.repo);
  G.blocks("C2 review_docs record with the resolved file's finding", after, "review_docs", "glossary-findings-unresolved", "review_docs");
  G.passes("C2 review_security without a record (empty after subtraction)", after, "review_security");
  G.passes("C2 review_tests without a record (empty after subtraction)", after, "review_tests");
  M.apply(s.repo, { "docs/shared.md": FIXED });
  G.recordOk("C2 review_docs after the fix", F.drift(s.sid, "review_docs", s.repo), 0);
  G.passes("C2 review_docs after the fixed file is recorded", G.scan(s.sid, s.repo), "review_docs");
}));
caseEnd();

caseBegin("completion boundary still asks for a record of an empty narrowed step", "hooks/workflow-state/glossary-check/scope/artifact.js");
test("C3: completion boundary still asks for a record of an empty narrowed step", verdict("C3", () => {
  const repo = F.mkRepo("c3");
  M.standardMerge(repo, WORD);
  const sid = F.seedSession("c3", "review_security", { cwd: repo });
  const first = F.completeInProcess(sid, "review_security", repo);
  F.check("C3 review_security complete without a record is refused with glossary-check-missing",
    F.refusedWith(first, "glossary-check-missing"), JSON.stringify(first));
  const r = F.drift(sid, "review_security", repo);
  F.check("C3 --record of the empty review_security step exits 0 with no finding",
    r.code === 0 && !!F.recordOf(sid, "review_security") && F.recordOf(sid, "review_security").findings.length === 0, `exit=${r.code} ${r.out}${r.err}`);
  const second = F.completeInProcess(sid, "review_security", repo);
  F.check("C3 review_security completes after the empty record", second.ok === true && F.statusOf(sid, "review_security") === "complete",
    JSON.stringify(second));
}));
caseEnd();

caseBegin("undecidable merge state agrees between record and gate", "hooks/workflow-gate/glossary-record-checker.js");
test("C5: undecidable merge state agrees between record and gate", verdict("C5", () => {
  const repo = F.mkRepo("c5");
  M.standardMerge(repo, WORD);
  M.corruptMergeHead(repo);
  const sid = F.seedSession("c5", "review_docs", { cwd: repo, ownStatus: "complete" });
  G.recordOk("C5 review_docs (undecidable)", F.drift(sid, "review_docs", repo), 1);
  const rec = F.recordOf(sid, "review_docs");
  fpAgrees("C5", sid, "review_docs", repo, rec);
  F.check("C5 the record holds the docs/main-only.md finding (every staged path scanned)",
    !!rec && rec.findings.some((f) => /docs\/main-only\.md/.test(String(f.where || f.path || ""))), JSON.stringify(rec && rec.findings));
  const gate = G.scan(sid, repo);
  F.check("C5 the gate does not call the record stale", !/glossary-check-stale/.test(G.reasonOf(gate, "review_docs")), G.reasonOf(gate, "review_docs"));
  M.apply(repo, { "docs/shared.md": FIXED, "docs/main-only.md": FIXED });
  G.recordOk("C5 review_docs after the fix", F.drift(sid, "review_docs", repo), 0);
  G.passes("C5 review_docs after the fixed files are recorded", G.scan(sid, repo), "review_docs");
}));
caseEnd();

// A merge moves the artifact and a pulled rule module moves the rules digest together: the record
// is stale, and its re-record is current again with the finding still open.
caseBegin("merge moving artifact and rules together stales the record until the re-record", "bin/check-glossary-drift");
test("C6: merge moving artifact and rules together stales the record until the re-record", verdict("C6", () => {
  const rules = require("./feat-2529-glossary-fingerprint-inputs/rules");
  const R = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/record"));
  const { loadStepInputs } = require(path.join(F.ROOT, "hooks/workflow-state/glossary-check/scope"));
  const { scanStageInputs } = require(path.join(F.ROOT, "bin/lib/glossary-drift"));
  const repo = F.mkRepo("c6");
  M.standardMerge(repo, WORD);
  const sid = F.seedSession("c6", "review_docs", { cwd: repo });
  F.drift(sid, "review_docs", repo);
  const rec = F.recordOf(sid, "review_docs");
  F.check("C6 precondition: a review_docs record with a finding", !!rec && rec.findings.length > 0, JSON.stringify(rec));
  M.apply(repo, { "docs/shared.md": `# Shared (resolved)\n\nPlain text, edited after the merge.\n\nEach ${WORD} is checked.\n` });
  const c = rules.copies("c6");
  if (!c) return;
  rules.bump(c.paths[1]);
  const opts = { repoDir: repo, ruleModules: c.paths };
  const now = stepFingerprint(sid, "review_docs", opts);
  F.check("C6 artifact and rules both moved", now.ok && !!rec && now.inputs.artifact !== rec.inputs.artifact &&
    now.inputs.rules !== rec.inputs.rules && now.inputs.glossary === rec.inputs.glossary, JSON.stringify({ now, rec }));
  const before = R.evaluateGlossaryCheck(sid, "review_docs", F.readState(sid), opts);
  F.check("C6 the old record is stale", !!before && before.code === "glossary-check-stale", JSON.stringify(before));
  const findings = scanStageInputs(loadStepInputs(sid, "review_docs", opts));
  const value = R.checkRecordEvents(rec, "review_docs", now, findings)[0].value;
  F.appendRaw(sid, [F.annotationEvent("review_docs", "glossary_check", value)]);
  const v = R.evaluateGlossaryCheck(sid, "review_docs", F.readState(sid), opts);
  F.check("C6 the re-record is current under the same rule modules, its finding open",
    !!v && v.ok === false && v.code === "glossary-findings-unresolved", JSON.stringify(v));
}));
caseEnd();
