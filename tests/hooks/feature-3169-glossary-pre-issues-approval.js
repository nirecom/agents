"use strict";
// Tests: hooks/workflow-state/completion-approval.js, hooks/workflow-state/plan-step-table.js, bin/workflow/next-step
// Tags: TL2, hooks, glossary, plan-approval, digest, migration, scope:issue-specific
// #3169: outline and detail cut their `## Issues` section from the approval range like intent does,
// and a confirm-sentinel record hashed over the pre-#3169 range (the whole file) still approves
// while the artifact is unchanged. Title and H1 edits stay inside the range. intent is unchanged.
// Fixture: tests/lib/glossary-check-fixture.js.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { noNewFailures } = require("../lib/case-verdict");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restoreIsolation = isolate();
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "g3169-transcripts-"));
delete process.env.CLAUDE_PROJECT_DIR;
delete process.env.CLAUDE_CODE_SESSION_ID;
process.chdir(os.tmpdir());
// Every plan-stage gate ON, so an approval record is judged instead of waived (confirm-flag-off).
const { confirmEnvRoot } = require("../lib/confirm-env-fixture");
process.env.AGENTS_MAIN_ROOT = confirmEnvRoot(fs.mkdtempSync(path.join(os.tmpdir(), "g3169-cfg-")),
  { CONFIRM_INTENT: "on", CONFIRM_OUTLINE: "on", CONFIRM_DETAIL: "on", PLAN_SYNC_REMOTE_URL: "" });
for (const k of ["CONFIRM_INTENT", "CONFIRM_OUTLINE", "CONFIRM_DETAIL"]) delete process.env[k];

const F = require("../lib/glossary-check-fixture");

function guarded(name, fn) {
  try {
    fn();
  } catch (e) {
    F.check(`${name} ran to the end`, false, (e && e.stack) || e);
  }
}
const verdict = (label, fn) => () => noNewFailures(F.failureCount, () => guarded(label, fn));
after(() => {
  restoreIsolation();
  F.finish();
});

const PLAN_STEPS = [["outline", "outline"], ["detail", "detail"]];
const BODY = (artifact) => `# ${artifact === "outline" ? "Outline" : "Detail"} — fixture\n\n## Approach\n\n` +
  `Each ${F.TERM} is checked.\n\n## Issues\n\n- #1 fixture issue\n`;
const issuesOnly = (b) => b.replace("- #1 fixture", "- #2 backfilled issue\n- #1 fixture");
const bodyEdit = (b) => b.replace(`Each ${F.TERM} is checked.`, `Each ${F.TERM} is checked twice.`);
const titleEdit = (b) => b.replace(/^# (\w+)/, "# $1 renamed");
const STALE = "0".repeat(64);

function approvalEvent(sid, step, sha) {
  return { kind: "plan_approval", step, source: "confirm-sentinel", reason: "fixture approval",
    artifact_sha256: sha, artifact_session_id: sid, artifact_hash_status: "recorded",
    provenance: "declared", origin: "test-fixture" };
}
const fileSha = (sid, artifact) => F.sha256(fs.readFileSync(F.planPath(sid, artifact)));
const rewrite = (sid, artifact, edit) => {
  const p = F.planPath(sid, artifact);
  fs.writeFileSync(p, edit(fs.readFileSync(p, "utf8")));
};

// A session at `step` over `body`, approved with the sha `shaOf(sid)` picks, then `edit` applied.
function approvedThenEdited(tag, step, artifact, body, shaOf, edit) {
  const repo = F.mkRepo(tag);
  const opts = { cwd: repo, approveOwn: false };
  if (step === "clarify_intent") opts.intentBody = body;
  else opts.planBody = body;
  const sid = F.seedSession(tag, step, opts);
  F.appendRaw(sid, [approvalEvent(sid, step, shaOf(sid))]);
  if (edit) rewrite(sid, artifact, edit);
  return { repo, sid };
}
function judge(tag, step, artifact, body, shaOf, edit) {
  const CA = F.mod("hooks/workflow-state/completion-approval.js");
  if (!CA) return null;
  const s = approvedThenEdited(tag, step, artifact, body, shaOf, edit);
  return Object.assign(s, { v: CA.evaluateCompletionApproval(s.sid, step, F.readState(s.sid)) });
}
const approved = (r) => !!r && r.v.approved === true;
const mismatch = (r) => !!r && r.v.approved === false && r.v.code === "artifact-hash-mismatch";
const impl = (step) => (sid) => F.implSha(sid, step);
const full = (artifact) => (sid) => fileSha(sid, artifact);

caseBegin("outline and detail: editing only ## Issues keeps the approval", "hooks/workflow-state/completion-approval.js");
test("A1: outline and detail: editing only ## Issues keeps the approval", verdict("A1", () => {
  for (const [step, artifact] of PLAN_STEPS) {
    const r = judge(`a1-${artifact}`, step, artifact, BODY(artifact), impl(step), issuesOnly);
    F.check(`A1 ${step}: an approval followed by an ## Issues-only edit still approves`, approved(r), JSON.stringify(r && r.v));
    const s = approvedThenEdited(`a1r-${artifact}`, step, artifact, BODY(artifact), impl(step));
    F.check(`A1 ${step}: the approval range leaves out ## Issues (range sha differs from the file sha)`,
      typeof F.implSha(s.sid, step) === "string" && F.implSha(s.sid, step) !== fileSha(s.sid, artifact),
      `${F.implSha(s.sid, step)} vs ${fileSha(s.sid, artifact)}`);
  }
}));
caseEnd();

caseBegin("outline and detail: a pre-#3169 approval (whole-file sha) still approves the unchanged artifact", "hooks/workflow-state/completion-approval.js");
test("A2: a pre-#3169 approval (whole-file sha) still approves the unchanged artifact", verdict("A2", () => {
  for (const [step, artifact] of PLAN_STEPS) {
    const r = judge(`a2-${artifact}`, step, artifact, BODY(artifact), full(artifact));
    F.check(`A2 ${step}: a whole-file sha approval of the unchanged artifact approves`, approved(r), JSON.stringify(r && r.v));
    const b = judge(`a2b-${artifact}`, step, artifact, BODY(artifact), full(artifact), bodyEdit);
    F.check(`A2 ${step}: a whole-file sha approval, then a body edit: artifact-hash-mismatch`, mismatch(b), JSON.stringify(b && b.v));
  }
}));
caseEnd();

caseBegin("outline and detail: a sha matching neither range, or a title edit, is a mismatch", "hooks/workflow-state/completion-approval.js");
test("A3: a sha matching neither range, or a title edit, is a mismatch", verdict("A3", () => {
  for (const [step, artifact] of PLAN_STEPS) {
    const n = judge(`a3n-${artifact}`, step, artifact, BODY(artifact), () => STALE);
    F.check(`A3 ${step}: a sha matching neither range: artifact-hash-mismatch`, mismatch(n), JSON.stringify(n && n.v));
    const t = judge(`a3t-${artifact}`, step, artifact, BODY(artifact), impl(step), titleEdit);
    F.check(`A3 ${step}: an approval, then an H1 title edit: artifact-hash-mismatch`, mismatch(t), JSON.stringify(t && t.v));
    const titled = BODY(artifact).replace("\n\n## Approach", "\n\n**Title:** fixture title\n\n## Approach");
    const tl = judge(`a3l-${artifact}`, step, artifact, titled, impl(step), (b) => b.replace("fixture title", "another title"));
    F.check(`A3 ${step}: an approval, then a **Title:** line edit: artifact-hash-mismatch`, mismatch(tl), JSON.stringify(tl && tl.v));
  }
}));
caseEnd();

caseBegin("outline and detail: a duplicate ## Issues heading cuts nothing", "hooks/workflow-state/completion-approval.js");
test("A4: a duplicate ## Issues heading cuts nothing", verdict("A4", () => {
  for (const [step, artifact] of PLAN_STEPS) {
    const dup = `${BODY(artifact)}\n## Issues\n\n- #9 second section\n`;
    const s = approvedThenEdited(`a4s-${artifact}`, step, artifact, dup, impl(step));
    F.check(`A4 ${step}: with two ## Issues headings the range sha is the file sha`,
      typeof F.implSha(s.sid, step) === "string" && F.implSha(s.sid, step) === fileSha(s.sid, artifact),
      `${F.implSha(s.sid, step)} vs ${fileSha(s.sid, artifact)}`);
    const r = judge(`a4-${artifact}`, step, artifact, dup, impl(step), issuesOnly);
    F.check(`A4 ${step}: with two ## Issues headings an ## Issues edit breaks the approval`, mismatch(r), JSON.stringify(r && r.v));
  }
}));
caseEnd();

caseBegin("clarify_intent: the approval range is unchanged by #3169", "hooks/workflow-state/completion-approval.js");
test("A5: clarify_intent: the approval range is unchanged by #3169", verdict("A5", () => {
  const body = F.planBody("intent", F.TERM);
  const r = judge("a5", "clarify_intent", "intent", body, impl("clarify_intent"), issuesOnly);
  F.check("A5 clarify_intent: an ## Issues-only edit keeps the approval (as before)", approved(r), JSON.stringify(r && r.v));
  const w = judge("a5w", "clarify_intent", "intent", body, full("intent"));
  F.check("A5 clarify_intent: a whole-file sha is not the intent range: artifact-hash-mismatch (no pre-#3169 route)",
    mismatch(w), JSON.stringify(w && w.v));
  const t = judge("a5t", "clarify_intent", "intent", body, impl("clarify_intent"), titleEdit);
  F.check("A5 clarify_intent: an H1 title edit breaks the approval", mismatch(t), JSON.stringify(t && t.v));
}));
caseEnd();

// The CLI route: next-step --advance completes the step over a current glossary record.
function advanceAfter(tag, step, artifact, shaOf, edit) {
  const s = approvedThenEdited(tag, step, artifact, BODY(artifact), shaOf, edit);
  const d = F.drift(s.sid, step, s.repo, true);
  F.check(`${tag} precondition: a clean --record exits 0`, d.code === 0, `exit=${d.code} ${d.out}${d.err}`);
  const r = F.advance(s.sid, step, s.repo);
  return { r, status: F.statusOf(s.sid, step) };
}

caseBegin("next-step --advance honours both the ## Issues cut and a pre-#3169 approval", "bin/workflow/next-step");
test("A6: next-step --advance honours both the ## Issues cut and a pre-#3169 approval", verdict("A6", () => {
  for (const [step, artifact] of PLAN_STEPS) {
    const a = advanceAfter(`a6i-${artifact}`, step, artifact, impl(step), issuesOnly);
    F.check(`A6 ${step}: approval, ## Issues-only edit, --advance: the step completes`, a.status === "complete",
      `status=${a.status} exit=${a.r.code} ${a.r.out}${a.r.err}`);
    const o = advanceAfter(`a6o-${artifact}`, step, artifact, full(artifact));
    F.check(`A6 ${step}: whole-file sha approval, unchanged artifact, --advance: the step completes`, o.status === "complete",
      `status=${o.status} exit=${o.r.code} ${o.r.out}${o.r.err}`);
    const b = advanceAfter(`a6b-${artifact}`, step, artifact, full(artifact), bodyEdit);
    F.check(`A6 ${step}: whole-file sha approval, body edit, --advance: the step stays pending`, b.status !== "complete",
      `status=${b.status} exit=${b.r.code}`);
  }
}));
caseEnd();

caseBegin("outline and detail: the ## Issues cut stops at the next H2 (## Notes stays in the range)", "hooks/workflow-state/completion-approval.js");
test("A7: the ## Issues cut stops at the next H2 (## Notes stays in the range)", verdict("A7", () => {
  const notesEdit = (b) => b.replace("Notes fixture line.", "Notes fixture line, edited.");
  for (const [step, artifact] of PLAN_STEPS) {
    const body = `${BODY(artifact)}\n## Notes\n\nNotes fixture line.\n`;
    F.check(`A7 ${step}: the fixture edits really change the body`,
      notesEdit(body) !== body && issuesOnly(body) !== body && issuesOnly(body).includes("Notes fixture line.\n"));
    const n = judge(`a7n-${artifact}`, step, artifact, body, impl(step), notesEdit);
    F.check(`A7 ${step}: an approval, then a ## Notes-only edit: artifact-hash-mismatch`, mismatch(n), JSON.stringify(n && n.v));
    const i = judge(`a7i-${artifact}`, step, artifact, body, impl(step), issuesOnly);
    F.check(`A7 ${step}: an approval, then an ## Issues-only edit (## Notes after it): still approves`,
      approved(i), JSON.stringify(i && i.v));
  }
}));
caseEnd();
