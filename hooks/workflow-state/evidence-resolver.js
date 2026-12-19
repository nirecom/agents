"use strict";
// lang-check: ignore — pre-existing origin/main content, unmodified by this session's merge.
// Evidence-based completion resolver (SSOT for step → evidence predicate).
// Read-only: never mutates state. hasCompletionEvidence() tells callers whether a
// `pending` step can be treated as complete from on-disk artifacts; any error or
// missing file yields false (fail-open, never throws).
// NON-AUTHORITATIVE for approval-gated steps (clarify_intent / outline / detail): the on-disk shape
// cannot tell "review not started" from "reviewed, not approved". Authority is the
// approval record in completion-approval.js; a true result here is necessary, never sufficient.

const path = require("path");
const { execSync, execFileSync } = require("../lib/limited-child-process");
const { controlPath, diagnoseControlMigration } = require("./state-io/control-dir");
const { SESSION_ID_VALID_RE } = require("./state-io");
const { hasStagedDocChanges, hasStagedTestChanges } = require("../workflow-gate/staged-evidence");
const { hasWorktreeNotesDocEvidence } = require("../workflow-gate/worktree-context");
const { isTestFilePath } = require("../lib/test-file-path");
const {
  RELEASE_EVIDENCE_STEPS,
  hasReleaseEvidence,
  describeReleaseEvidence,
} = require("./evidence-resolver/release-evidence");

// Post-merge fallback: checks whether any committed test file (isTestFilePath, the same
// predicate as hasStagedTestChanges) differs from the default branch (origin/HEAD). Returns false on any failure
// (fail-open: pending treatment preserved).
function hasCommittedTestChanges(repoDir) {
  try {
    const baseRef = execFileSync(
      "git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
      { cwd: repoDir, encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }
    ).trim();
    if (!baseRef) return false;
    const diffOut = execFileSync(
      "git", ["diff", "--name-only", baseRef + "...HEAD"],
      { cwd: repoDir, encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }
    );
    return diffOut.split("\n").some((line) => isTestFilePath(line.trim()));
  } catch (e) {
    return false;
  }
}

// An in-flight codex review cycle leaves its round-number file on disk until a
// terminal verdict; an exit 6 terminal (residual HIGH) stays unresolved until the
// user's accept writes the exit6 marker bound to it. The concern ledger is not a
// mark (#3267): it survives approval as the step's carry-over record.
// Used to distinguish "planner wrote a draft this round" from
// "the loop reached a terminal verdict" — draft existence alone is not proof
// of approval, since outline.md/detail.md is the same file the planner
// overwrites on every revision round.
// A legacy file that cannot be migrated throws ControlMigrationError, which the
// caller's fail-open catch diagnoses on stderr and turns into "no evidence" (never a legacy-path read).
function hasUnresolvedReviewCycle(sessionId, format) {
  const fs = require("fs");
  if (fs.existsSync(controlPath(sessionId, format + "-round-number.txt"))) return true;
  const { terminalOf, isExit6Accepted } = require("./state-io/exit6-marker");
  const t = terminalOf(sessionId, format);
  return !!t && t.rc === "6" && !isExit6Accepted(sessionId, format);
}

// Plan-artifact existence check (SSOT for the step → artifact-suffix mapping).
//
// Returns true only if the plan artifact file for this step exists on disk.
// Used by evaluateInheritance (S3) to distinguish a genuine recorded-complete
// from a synthesized-complete: readState() synthesizes clarify_intent as
// complete even without the artifact, which would otherwise cause false
// inheritance. hasCompletionEvidence is deliberately NOT used there because it
// also checks for an unresolved review cycle, which would block legitimate
// in-progress-review inheritance.
const PLAN_ARTIFACT_SUFFIX = Object.freeze({
  clarify_intent: "intent",
  outline: "outline",
  detail: "detail",
});

function hasPlanArtifact(step, sessionId) {
  const suffix = PLAN_ARTIFACT_SUFFIX[step];
  if (!suffix) return false;
  if (!sessionId || !SESSION_ID_VALID_RE.test(sessionId)) return false;
  try {
    // Owner-resolved: a session-downstream's artifact is its session-upstream's file (#2633).
    const { resolvePlanArtifactOwner } = require("./plan-artifact-owner");
    return resolvePlanArtifactOwner(sessionId, suffix).exists;
  } catch (e) {
    return false;
  }
}

// Resolve the git repository root used by docs evidence checks.
// Precedence: opts.repoDir → CLAUDE_PROJECT_DIR → git rev-parse. Returns null
// on failure (caller treats as no-evidence).
function resolveRepoDir(opts) {
  if (opts && typeof opts.repoDir === "string" && opts.repoDir.length) {
    return opts.repoDir;
  }
  if (process.env.CLAUDE_PROJECT_DIR) {
    return process.env.CLAUDE_PROJECT_DIR;
  }
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (e) {
    return null;
  }
}

// #2327: write_code_scope_manifest recorded at write_code completion, or undefined.
// A state-read failure throws, so the docs branch fails closed (no evidence).
function readWriteCodeSnapshot(sessionId, opts) {
  const state = opts.state || (sessionId ? require("./state-io").readState(sessionId) : null);
  const raw = state && state.steps && state.steps.write_code && state.steps.write_code.write_code_scope_manifest;
  if (typeof raw !== "string") return raw || undefined;
  try { return JSON.parse(raw); } catch (_) { return { v: 1, unavailable: true }; }
}

// step がエビデンスベースで完了とみなせるかを確認する。
// 失敗（例外・ファイル不在）は fail-open で false を返す（throw しない）。
//
// @param {string} step       - ワークフローステップ名 (VALID_STEPS と同じ)
// @param {string} sessionId  - 現在のセッション ID
// @param {object} [opts]     - オプション
// @param {string} [opts.repoDir] - git リポジトリのルートパス（docs チェックに使用）
// @returns {boolean}         - true = エビデンス確認済み（complete 扱い可）
function hasCompletionEvidence(step, sessionId, opts = {}) {
  try {
    if (step === "clarify_intent") {
      // hasPlanArtifact rejects a malformed sessionId before building any path
      // (defense-in-depth against path traversal; no live unvalidated path today).
      return hasPlanArtifact("clarify_intent", sessionId);
    }
    if (step === "docs") {
      const repoDir = resolveRepoDir(opts);
      if (!repoDir) return false;
      const writeCodeSnapshot = readWriteCodeSnapshot(sessionId, opts);
      return hasStagedDocChanges(repoDir, { writeCodeSnapshot }) || hasWorktreeNotesDocEvidence(repoDir);
    }
    if (step === "outline") {
      if (!hasPlanArtifact("outline", sessionId)) return false;
      return !hasUnresolvedReviewCycle(sessionId, "outline-plan");
    }
    if (step === "detail") {
      if (!hasPlanArtifact("detail", sessionId)) return false;
      return !hasUnresolvedReviewCycle(sessionId, "detail-plan");
    }
    if (step === "write_tests") {
      const repoDir = resolveRepoDir(opts);
      if (!repoDir) return false;
      if (hasStagedTestChanges(repoDir)) return true;
      return hasCommittedTestChanges(repoDir);
    }
    if (RELEASE_EVIDENCE_STEPS.indexOf(step) !== -1) {
      const repoDir = resolveRepoDir(opts);
      if (!repoDir) return false;
      return hasReleaseEvidence(step, sessionId, Object.assign({}, opts, { repoDir }));
    }
    // run_tests: no on-disk predicate here. Completion is recorded only by the run
    // itself (record-run.js, the baseline record, the UNRUNNABLE accept); a declaration
    // is checked by record-step-verdict/run-tests-evidence.js (#2472).
    return false;
  } catch (e) {
    diagnoseControlMigration(e, "evidence-resolver");
    return false;
  }
}

// step に対応するエビデンス述語が true を返すための必要条件を
// 人間可読な形で返す（チェック内容の説明文字列配列）。
//
// @param {string} step
// @returns {string[]}
function describeEvidence(step) {
  if (step === "clarify_intent") {
    return [
      "<PLANS_DIR>/<sessionId>-intent.md exists",
      "NOT sufficient: completion additionally requires a recorded user approval "
        + "(plan_approvals.clarify_intent via WORKFLOW_CONFIRM_INTENT; no off waiver)",
    ];
  }
  if (step === "docs") {
    return [
      "a staged file is under docs/ or matches *.md (any name/location, case-insensitive)",
      "a *.md write-code staged (same blob OID as write_code_scope_manifest) does not count; "
        + "an unavailable manifest leaves only docs/ files",
      "in a linked worktree: WORKTREE_NOTES.md ## History Notes / ## Changelog Notes has a non-'(none)' bullet",
    ];
  }
  if (step === "outline") {
    return [
      "<PLANS_DIR>/<sessionId>-outline.md exists",
      "no in-flight review cycle: <sessionId>-outline-plan-round-number.txt is absent, and an exit 6 "
        + "<sessionId>-outline-plan-terminal.txt has a matching exit6 marker (the concern ledger is not checked)",
      "NOT sufficient: completion additionally requires a recorded user approval "
        + "(plan_approvals.outline via WORKFLOW_CONFIRM_OUTLINE, or CONFIRM_OUTLINE=off)",
    ];
  }
  if (step === "detail") {
    return [
      "<PLANS_DIR>/<sessionId>-detail.md exists",
      "no in-flight review cycle: <sessionId>-detail-plan-round-number.txt is absent, and an exit 6 "
        + "<sessionId>-detail-plan-terminal.txt has a matching exit6 marker (the concern ledger is not checked)",
      "NOT sufficient: completion additionally requires a recorded user approval "
        + "(plan_approvals.detail via WORKFLOW_CONFIRM_DETAIL, or CONFIRM_DETAIL=off)",
    ];
  }
  if (step === "write_tests") {
    return [
      "a staged test file is under tests/ or test/: its basename matches a test-language "
        + "registry entry (isTestFilePath; helpers count, .md / .json / .txt fixtures do not)",
      "a committed test file (same predicate) differs from the default branch (post-merge fallback)",
    ];
  }
  if (step === "run_tests") {
    return [
      "NO completion evidence exists: hasCompletionEvidence(\"run_tests\") is always false — "
        + "completion is recorded only by a run (workflow-run-tests.js on the RUN_CONTRACT, "
        + "bin/run-tests-baseline, RUN_TESTS_UNRUNNABLE_ACCEPTED, RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED); "
        + "a MARK_STEP / --advance / "
        + "--mark complete answers already on a recorded complete and is refused otherwise",
      "SKIP only: when every staged file is human-facing docs (isDocsOnlyStaged), "
        + "echo \"<<WORKFLOW_RUN_TESTS_NOT_NEEDED: {reason}>>\" records it as skipped; "
        + "docs-only grants explicability, never completion authority",
    ];
  }
  if (RELEASE_EVIDENCE_STEPS.indexOf(step) !== -1) return describeReleaseEvidence(step);
  return [];
}

module.exports = { hasCompletionEvidence, describeEvidence, hasPlanArtifact };
