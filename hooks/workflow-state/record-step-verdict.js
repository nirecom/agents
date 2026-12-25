"use strict";
// The single DECLARED-class writer for workflow step status (#1644).
// Class O (observed) callers own an evidence predicate and record what the
// process saw; Class D (declared) callers record what somebody ASSERTED (a
// *_NOT_NEEDED sentinel, a --mark recovery, a CLI --advance). Every Class D
// caller shares the same prohibitions, approval invariant and A-4 co-write,
// stated once here and nowhere else.
// recordStepVerdict(sessionId, step, status, opts) -> { ok, code, message, already }
//   code 0 recorded (or already — see `already`); 1 arg validation; 2 record
//   failure (write error / missing approval / forbidden completion); 3 skip refused.
// Decides from RECORDED FACTS (state + config); artifacts are only hashed against the record.

const {
  VALID_STEPS,
  VALID_STATUSES,
  markStep,
  readState,
  appendEvents,
  recordSkipVerdict,
  getSkippableSteps,
} = require("../workflow-state");
const { APPROVAL_GATED_STEPS } = require("./completion-approval");
const { completionRefusalOf, recordedCompleteRefusalOf } = require("./completion-refusal");
const { isSkipAllowedForCliPath, hasRecordedSkipJudgment } = require("./plan-skip-allowance");
const { validateSkipReason } = require("../workflow-mark/skip-reason");
const { CONDITION_SCHEMAS } = require("./skip-signal-resolver/condition-schemas");
const { resolveTrustedRepoDir } = require("./record-step-verdict/trusted-repo-dir");
const { checkReleaseCompletion } = require("./record-step-verdict/release-steps");
const { checkRunTestsCompletion } = require("./record-step-verdict/run-tests-evidence");
const { checkWriteCodeThisPr, THIS_PR_GATES } = require("./record-step-verdict/this-pr-open");

// ---- exported discriminators ----------------------------------------------

// The ONLY discriminator for "which gate set applies". Closed enum; an unknown
// value throws rather than silently selecting the most permissive branch.
// Never persisted — `provenance` / `origin` are the persisted audit fields.
const GATES = ["sentinel", "advance", "mark", "reset", "recorded-verdict"];

// `origin` records WHICH declaration route wrote a fact. Gate selection never reads
// it (`gate` does). One policy reader exists: the review cycle moves on the
// REVIEW_CYCLE_ORIGINS values (reentry/constants.js), which no declaring route sends.
const ADVANCE_ORIGINS = {
  "next-step": "next-step-advance",
  "record-skip-judgment": "record-skip-judgment-advance",
  "set-workflow-type": "set-workflow-type-advance",
  "set-deliverable-type": "set-deliverable-type-advance",
};

// The A-4 pass discriminator (#1286): a skip_reason carrying this prefix was
// authorized by a recorded orchestrator judgment, not by model-authored text.
// verdict.js imports it instead of re-spelling the literal.
const RECORDED_VERDICT_PREFIX = "recorded-verdict:";
const reasonsFrom = (schemas) => Object.freeze(Object.fromEntries(
  Object.entries(schemas).map(([t, keys]) => [t, `${RECORDED_VERDICT_PREFIX} ${keys.join("+")} met`])));
const RECORDED_VERDICT_REASONS = reasonsFrom(CONDITION_SCHEMAS);

// Steps a declaring caller may never complete. Each is guarded elsewhere by an
// ask-gated or evidence-carrying route; a declaration must not route around it.
const MANUAL_MARK_FORBIDDEN = ["user_verification", "review_tests", "docs"];

// The sentinel literal to name in the refusal diagnostic, per step.
const REPLACEMENT_SENTINEL = {
  user_verification: "WORKFLOW_USER_VERIFIED",
  review_tests: "WORKFLOW_WRITE_TESTS_NOT_NEEDED",
  docs: "(no skip path — stage docs/ or *.md changes)",
  clarify_intent: "WORKFLOW_CLARIFY_INTENT_NOT_NEEDED",
  review_security: "WORKFLOW_REVIEW_SECURITY_NOT_NEEDED",
  review_docs: "WORKFLOW_REVIEW_DOCS_NOT_NEEDED",
  write_tests: "WORKFLOW_WRITE_TESTS_NOT_NEEDED",
  run_tests: "WORKFLOW_RUN_TESTS_NOT_NEEDED",
};

// Gates that own the *_NOT_NEEDED-equivalent side effects (#833 symmetric
// propagation, the workflow_init downstream reset). `mark` / `reset` /
// `recorded-verdict` deliberately keep their current, narrower behaviour so
// their stdout and side effects stay byte-identical to today.
const DECLARING_GATES = ["sentinel", "advance"];

// Steps whose OUTCOME axis a settled declaration also settles (#1665 / R4).
// WHY (CPR-WPH): `run_tests` carries a second axis, `run_outcome`, written by the
// PostToolUse hook. Settling STATUS without OUTCOME leaves the two describing
// different runs — a `skipped` step keeping `run_outcome: "fail"` masks every
// downstream step forever.
// CPR-UNV: the general rule (every sentinel/CLI status is `declared`) is truer but
// changes audit semantics for every step, out of scope for #1665; the exception is
// isolated behind this named constant rather than spread through the branch below.
const DECLARED_OUTCOME_STEPS = ["run_tests"];

// ---- helpers ---------------------------------------------------------------

// `kind` lets a caller that owns its own user-facing wording (the sentinel
// handlers) rebuild its existing message from the same decision, without this
// module having to know that wording. `detail` carries the underlying error
// code / message those wordings interpolate.
function fail(code, message, kind, detail) {
  return { ok: false, code, message, already: false, kind: kind || "refused", detail: detail || "" };
}

function readStepEntry(sessionId, step) {
  try {
    const state = readState(sessionId);
    if (!state || !state.steps) return null;
    return state.steps[step] || null;
  } catch (_) {
    return null;
  }
}

// D1 defense (#1147 T0-A) + the SKIPPABLE_STEPS constraint, in one predicate.
// getSkippableSteps() removes write_tests / review_tests for BUGFIX sessions, so
// "BUGFIX sessions must write tests" is enforced on every declaring path — the
// sentinel door included — rather than only where someone remembered to check.
function checkSkippableConstraint(sessionId, step) {
  let skippable;
  try {
    skippable = getSkippableSteps(sessionId);
  } catch (_) {
    skippable = [];
  }
  if (!Array.isArray(skippable) || skippable.indexOf(step) === -1) {
    return fail(
      3,
      `record-step-verdict: ${step} cannot be skipped — it is outside this session's skippable steps.`,
      "not-skippable"
    );
  }
  return { ok: true, code: 0 };
}


// Skip-allowance table (#1644) for the CLI forward operation. Applied only on the
// advance gate: the sentinel door's own approval routes (settings.json ask rules
// plus gate-plan-skip-sentinel.js) are what admit clarify_intent / review_security
// there, and the CLI has no equivalent of them.
function checkSkipAllowance(sessionId, step, opts) {
  switch (step) {
    // Human approval never gated these two: research is settings.json allow, and
    // cleanup's documented main path is an unconditional MARK_STEP sentinel.
    case "research":
    case "cleanup":
      return { ok: true, code: 0 };
    // Approval-gated pair, left unconditional on THIS gate: the #1644 parity suites pin
    // that baseline, so calling isSkipAllowedForCliPath() here is a coordinated redesign.
    // The recorded-verdict reason is the exception: next-step lets a skip carrying it past
    // the pending-verdict gate, so it is admitted only while a recorded skip judgment
    // stands. The owner lock is the caller's: runAdvance holds it across this check and the write.
    case "outline":
    case "detail":
      if (String(opts.skipReason || "").startsWith(RECORDED_VERDICT_PREFIX) && !hasRecordedSkipJudgment(sessionId, step)) {
        return fail(
          3,
          `record-step-verdict: ${step} skip refused — a "${RECORDED_VERDICT_PREFIX}" reason needs a ` +
            "recorded skip judgment with every condition met, and none stands."
        );
      }
      return { ok: true, code: 0 };
    case "write_tests":
      if (!isSkipAllowedForCliPath(sessionId, "write_tests")) {
        return fail(
          3,
          "record-step-verdict: write_tests skip refused — set CONFIRM_TESTS=off in the agents " +
            "config FILE (an inline environment prefix is not accepted), or ask the user and emit: " +
            `echo "<<${REPLACEMENT_SENTINEL.write_tests}: {reason}>>"`
        );
      }
      return { ok: true, code: 0 };
    // Docs-only is a machine-verifiable fact, so the CLI door can verify it for
    // itself — the same predicate the sentinel door checks, same single owner.
    case "run_tests": {
      let docsOnly = false;
      try {
        const { isDocsOnlyStaged } = require("../workflow-gate/staged-evidence");
        // H2 hardening: do NOT use opts.repoDir here. It flows from the CLI
        // door's resolveRepoDir() (bin/workflow/lib/next-step/repo-dir.js),
        // which trusts process.env.CLAUDE_PROJECT_DIR — a model-issued Bash
        // command can shadow that var as an inline prefix on the very command
        // that runs this check (`CLAUDE_PROJECT_DIR=<forged-dir> node
        // bin/workflow/next-step --advance ...`), pointing the docs-only proof
        // at a directory of the model's own choosing. Same trust boundary
        // already hardened for CONFIRM_* on this CLI door (see the header
        // comment in ./plan-skip-allowance.js): admissible input here is git's
        // own resolution of the real process cwd, never process.env.
        const trustedRepoDir = resolveTrustedRepoDir();
        docsOnly = trustedRepoDir !== null && isDocsOnlyStaged(trustedRepoDir) === true;
      } catch (_) {
        docsOnly = false;
      }
      if (!docsOnly) {
        return fail(
          3,
          "record-step-verdict: run_tests skip refused — the staged set is not human-facing " +
            "docs only. Run the tests, or stage a docs-only set and emit: " +
            `echo "<<${REPLACEMENT_SENTINEL.run_tests}: {reason}>>"`
        );
      }
      return { ok: true, code: 0 };
    }
    // No direct skip sentinel exists; review_tests only becomes skipped through
    // the #833 symmetric propagation from a write_tests skip.
    case "review_tests":
      return fail(
        3,
        "record-step-verdict: review_tests cannot be skipped directly — it follows write_tests. " +
          `Emit: echo "<<${REPLACEMENT_SENTINEL.review_tests}: {reason}>>"`
      );
    // No CLI-side equivalent of their ask-gated approval exists, so the skip is
    // simply not reproducible here. Name the sentinel the user must approve.
    case "clarify_intent":
    case "review_security":
      return fail(
        3,
        `record-step-verdict: ${step} skip refused — no CLI-side approval route exists. ` +
          `Ask the user and emit: echo "<<${REPLACEMENT_SENTINEL[step]}: {reason}>>"`
      );
    // review_docs skip is an assertion the model owns; its objective doc gates are
    // re-checked at commit regardless, so the CLI door has no reproducible route —
    // name the sentinel that does.
    case "review_docs":
      return fail(
        3,
        `record-step-verdict: review_docs skip refused — no CLI-side route exists. ` +
          `Emit: echo "<<${REPLACEMENT_SENTINEL.review_docs}: {reason}>>"`
      );
    default:
      return fail(3, `record-step-verdict: ${step} skip refused — no declared-path skip route exists.`);
  }
}

// workflow_init completing signals a new workflow run: reset all downstream steps to pending so
// stale state cannot trigger next-step's inconsistency abort (#1068). Same batch shape as RESET_FROM
// (CPR-ORTH): a tombstone plus a declared pending status per step, appended.
// #3143: unless a cycle boundary just closed the previous cycle, each complete step taken to pending
// is counted as a `reset` reentry — re-emitting the init sentinel is not a free rollback.
function resetDownstreamOfWorkflowInit(sessionId, cycleClosed) {
  if (!readState(sessionId)) return;
  const { withReentry } = require("./reentry/record");
  const build = () => {
    const events = [];
    for (const s of VALID_STEPS) {
      if (s === "workflow_init") continue;
      events.push({
        kind: "step_annotations_cleared",
        step: s,
        provenance: "declared",
        origin: "workflow-init-downstream-reset",
      });
      events.push({
        kind: "step_status",
        step: s,
        status: "pending",
        provenance: "declared",
        origin: "workflow-init-downstream-reset",
      });
    }
    return events;
  };
  appendEvents(sessionId, cycleClosed ? build : withReentry(build, { cause: "reset", prefix: "workflow-init", origin: "workflow-init-downstream-reset", sid: sessionId }));
  try { require("../../bin/lib/review-baseline/store").clearBaseline({ sid: sessionId, cwd: process.cwd() }); } catch (_e) { /* #2929: the store already ignores a record older than the reset */ }
}

// ---- the writer ------------------------------------------------------------

function recordStepVerdict(sessionId, step, status, opts = {}) {
  const gate = opts.gate;
  if (GATES.indexOf(gate) === -1) {
    throw new Error(
      "recordStepVerdict: unknown gate " + JSON.stringify(gate) +
        " — must be one of " + GATES.join(", ")
    );
  }
  const isAdvance = gate === "advance";

  if (!sessionId) {
    return fail(2, "record-step-verdict: could not resolve session id — nothing recorded.");
  }
  if (VALID_STEPS.indexOf(step) === -1) {
    return fail(1, `record-step-verdict: unknown step "${step}".`);
  }
  if (VALID_STATUSES.indexOf(status) === -1) {
    return fail(1, `record-step-verdict: unknown status "${status}".`);
  }
  // A forward operation settles a step by definition, and in_progress settles
  // nothing. Deliberately stricter than the MARK_STEP sentinel path.
  // Example of that asymmetry (#1665): write_code reaches in_progress only via
  // the MARK_STEP sentinel /write-code emits, never via --advance.
  if (isAdvance && status === "in_progress") {
    return fail(1, "record-step-verdict: --status in_progress is not a forward operation.");
  }

  // #2472: on every gate a run_tests completion is answered from run evidence alone.
  if (step === "run_tests" && status === "complete") {
    let st = null;
    try { st = readState(sessionId); } catch (_) { st = null; }
    const ev = checkRunTestsCompletion(sessionId, st);
    return ev.ok ? { ok: true, code: 0, message: "", already: true } : fail(2, `record-step-verdict: ${ev.message}`, ev.kind);
  }
  // #3145 S4: an unsettled this-pr finding holds write_code open; reset / recorded-verdict are not judged.
  const thisPr = step === "write_code" && status === "complete" && THIS_PR_GATES.includes(gate) ? checkWriteCodeThisPr(sessionId) : null;
  if (thisPr) return fail(2, `record-step-verdict: ${thisPr.message}`, thisPr.kind);

  // Idempotent repeat — ADVANCE GATE ONLY. Returning before the write is what
  // keeps a re-issued --advance from re-firing the workflow_init downstream reset
  // or overwriting an A-4 verdict that record-skip-verdict has since resolved.
  // The sentinel/mark/reset/recorded-verdict gates deliberately keep their
  // pre-#1644 re-write behaviour: re-emitting a NOT_NEEDED sentinel with a new
  // reason must still replace the recorded skip_reason (migration note 5).
  // #2529: "already complete" is the EFFECTIVE view — a gated step the reconciled view reopens
  // (approval no longer verifies, glossary check refused) is refused, never reported as already.
  // The write below cannot catch it: both boundaries judge only a transition INTO complete.
  if (isAdvance) {
    const existing = readStepEntry(sessionId, step);
    if (existing && existing.status === status) {
      if (status === "complete" && APPROVAL_GATED_STEPS.indexOf(step) !== -1) {
        let refusal = null;
        try { refusal = recordedCompleteRefusalOf(sessionId, step, readState(sessionId), {}); } catch (_) { refusal = null; }
        if (refusal) return fail(2, `record-step-verdict: ${refusal.message}`, refusal.kind, refusal.code);
      }
      return { ok: true, code: 0, message: "", already: true };
    }
  }

  // --- gate set: declared completion -------------------------------------
  if (isAdvance && status === "complete") {
    if (MANUAL_MARK_FORBIDDEN.indexOf(step) !== -1) {
      return fail(
        2,
        `record-step-verdict: ${step} cannot be completed by a declaration. ` +
          `Use its own route: ${REPLACEMENT_SENTINEL[step]}`
      );
    }
    if (step === "write_tests") {
      let hasEvidence = false;
      try {
        const { hasCompletionEvidence } = require("./evidence-resolver");
        // H2 hardening, same reasoning as the run_tests docs-only proof above:
        // this block runs only on the advance gate (isAdvance), so opts.repoDir
        // is the CLI door's resolveRepoDir() output, which trusts a forgeable
        // CLAUDE_PROJECT_DIR. Use the trusted git-derived root instead — never
        // opts.repoDir — so a forged prefix cannot manufacture write_tests
        // completion evidence from an unrelated directory.
        const trustedRepoDir = resolveTrustedRepoDir();
        hasEvidence = trustedRepoDir !== null &&
          hasCompletionEvidence("write_tests", sessionId, { repoDir: trustedRepoDir }) === true;
      } catch (_) {
        hasEvidence = false;
      }
      if (!hasEvidence) {
        return fail(
          2,
          "record-step-verdict: write_tests cannot be completed without test evidence — " +
            "stage tests/ changes, or declare it not needed: " +
            `echo "<<${REPLACEMENT_SENTINEL.write_tests}: {reason}>>"`
        );
      }
    }
  }

  // --- gate set: declared skip -------------------------------------------
  let skipReason = opts.skipReason;
  if (status === "skipped" && DECLARING_GATES.indexOf(gate) !== -1) {
    // review_tests reaches here only through the #833 co-write below, which is
    // this module's own consequence of an already-permitted write_tests skip —
    // not a fresh declaration — so it is exempt from both checks.
    if (step !== "review_tests") {
      const skippable = checkSkippableConstraint(sessionId, step);
      if (!skippable.ok) return skippable;
    }
    if (isAdvance) {
      const v = validateSkipReason(skipReason);
      if (!v.ok) {
        return fail(1, "record-step-verdict: " + v.msg);
      }
      skipReason = v.reason;
      const allowance = checkSkipAllowance(sessionId, step, { repoDir: opts.repoDir, skipReason });
      if (!allowance.ok) return allowance;
    }
  }

  const extraFields = {};
  if (typeof skipReason === "string" && skipReason !== "") extraFields.skip_reason = skipReason;
  if (opts.skipJudgment) extraFields.skip_judgment = opts.skipJudgment;

  // A SETTLED transition settles the outcome too; an UNSETTLED one leaves it
  // strictly alone: `pending` / `in_progress` carrying `run_outcome: "fail"` is
  // the very evidence the re-open rests on, and RNT-9's
  // WORKFLOW_MARK_STEP_run_tests_pending is a status-only idempotent
  // re-affirmation that must not erase what the hook observed.
  // A complete never reaches here for run_tests (#2472: checked above).
  if (DECLARED_OUTCOME_STEPS.indexOf(step) !== -1 && status === "skipped") {
    extraFields.run_outcome = null;  // tombstone: no run, so no outcome
  }

  const writeOpts = {};
  if (typeof opts.provenance === "string") writeOpts.provenance = opts.provenance;
  if (typeof opts.origin === "string") writeOpts.origin = opts.origin;
  if (status === "pending") writeOpts.reentry = { cause: "reset", prefix: "verdict" };

  // #2527: release steps complete only on evidence; merge_to_main settles via settleMergeToMain.
  const release = checkReleaseCompletion(sessionId, step, status, gate, opts, resolveTrustedRepoDir);
  if (release && !release.ok) return fail(release.code, release.message, release.kind, release.detail);
  if (release) Object.assign(extraFields, release.extraFields);

  try {
    if (release && release.settleKind) {
      require("./delivery-settle").settleMergeToMain(sessionId, Object.assign({}, writeOpts, {
        kind: release.settleKind, extraFields,
      }));
    } else {
      markStep(sessionId, step, status, extraFields, writeOpts);
    }
  } catch (e) {
    const refusal = completionRefusalOf(e, step);
    if (refusal) return fail(2, `record-step-verdict: ${refusal.message}`, refusal.kind, refusal.code);
    return fail(
      2,
      `record-step-verdict: failed to write state — ${e.message}. ${step} NOT recorded.`,
      "write-failed",
      e.message
    );
  }

  // --- co-written facts owned by the same writer --------------------------
  if (status === "skipped" && APPROVAL_GATED_STEPS.indexOf(step) !== -1) {
    // A-4 (#1681): a manual sentinel skip of an approval-gated step stays pending
    // for audit until record-skip-verdict resolves it. Dropping this co-write is the single regression
    // that would make such a skip final without review.
    // A judged skip (skip_reason RECORDED_VERDICT_PREFIX: record-skip-judgment --advance and
    // next-step's recorded-verdict skip) gets the same annotation and is not held by it:
    // next-step's A-4 gate passes that prefix (bin/workflow/lib/next-step/verdict.js).
    try {
      const source = typeof opts.skipVerdictSource === "string" && opts.skipVerdictSource !== ""
        ? opts.skipVerdictSource
        : (isAdvance ? "advance" : "sentinel");
      recordSkipVerdict(sessionId, step, "pending", source);
    } catch (_) { /* fail-open: the status write already landed */ }
  }

  if (
    status === "skipped" &&
    step === "write_tests" &&
    DECLARING_GATES.indexOf(gate) !== -1
  ) {
    // Symmetric skip propagation (#833): review_tests is paired with write_tests.
    // If there are no tests to write, there are no tests to review.
    try {
      markStepSymmetricReviewTests(sessionId, skipReason, writeOpts);
    } catch (_) { /* fail-open: write_tests is already recorded */ }
  }

  if (status === "complete" && step === "workflow_init" && DECLARING_GATES.indexOf(gate) !== -1) {
    try {
      const closed = require("./cycle-state").closeCycleIfFinished(sessionId, "workflow-init-complete");
      resetDownstreamOfWorkflowInit(sessionId, Boolean(closed));
    } catch (e) {
      // The status write already landed; only the reset failed. Report it as a
      // successful record carrying a diagnostic, never as a failed record.
      return {
        ok: true,
        code: 0,
        message: "",
        already: false,
        kind: "downstream-reset-failed",
        detail: e.message,
      };
    }
  }

  if (status === "complete" && step === "write_code") {
    // #2327: advance uses the trusted git root, never the forgeable opts.repoDir (C2).
    const r = require("./review-tests-reopen").reopenReviewTestsAfterWriteCode(
      sessionId, isAdvance ? resolveTrustedRepoDir() : opts.repoDir, gate);
    if (r.kind) return { ok: true, code: 0, message: "", already: false, kind: r.kind, detail: r.detail };
  }

  return { ok: true, code: 0, message: "", already: false };
}

// Kept as its own function so the single-writer guard can see exactly one
// markStep call site in this module: this one re-enters recordStepVerdict rather
// than calling markStep a second time.
function markStepSymmetricReviewTests(sessionId, reason, writeOpts) {
  const res = recordStepVerdict(sessionId, "review_tests", "skipped", {
    gate: "sentinel",
    provenance: writeOpts.provenance,
    origin: writeOpts.origin,
    skipReason: `(symmetric: write_tests not needed) ${reason}`,
  });
  return res;
}

module.exports = {
  recordStepVerdict,
  GATES,
  ADVANCE_ORIGINS,
  RECORDED_VERDICT_PREFIX,
  RECORDED_VERDICT_REASONS,
  MANUAL_MARK_FORBIDDEN,
  REPLACEMENT_SENTINEL,
};
