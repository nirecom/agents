"use strict";
// Verdict computation for bin/workflow/next-step: the whole computeVerdict block
// (output writer: ./emit.js) (including its nested persistResolutions and
// applyRecordedVerdictSkip, which self-recurses into computeVerdict).
//
// SIZE NOTE: knowingly over the code WARN threshold; still under HARD
// (SSOT: hooks/lib/size-limits.js). Second-stage split deferred to a follow-up issue.
//
// #1794: the markStep() auto-persist calls below carry explicit origins (not
// ADOPTION_ORIGINS members) so lifecycle.js can tell auto-persist apart from a
// user-driven markStep. Detail: docs/architecture/claude-code/workflow-runtime.md#exemptions.

const fs = require("fs");
const {
  VALID_STEPS,
  VALID_STATUSES,
  isSettledStatus,
  readState,
  getStatePath,
  resolveSessionId,
  markStep,
  hasPlanArtifact,
} = require("../../../../hooks/workflow-state");
const {
  effectiveStatus,
  reconcileEffectiveState,
} = require("../../../../hooks/workflow-state/effective-state");
const { resolveSessionProfile } = require("../../../../hooks/workflow-state/session-profile");
const { firstUnsettledStep } = require("../../../../hooks/workflow-state/reconciled-current-step");
const {
  APPROVAL_GATED_STEPS,
  isApprovalGatedStep,
  confirmSentinelFor,
  recoveryFor,
} = require("../../../../hooks/workflow-state/completion-approval");
const { completionRefusalOf } = require("../../../../hooks/workflow-state/completion-refusal");
const {
  recordStepVerdict,
  RECORDED_VERDICT_PREFIX,
  RECORDED_VERDICT_REASONS,
} = require("../../../../hooks/workflow-state/record-step-verdict");
const { STEP_TO_SKILL, stepHintOf, REVIEW_TESTS_REOPEN_HINT, isTerminalStep } = require("./steps");
const { REVIEW_TESTS_REOPEN_REASONS } = require("../../../../hooks/workflow-state/state-io/review-tests");
const { resolveRepoDir } = require("./repo-dir");
const { ENTRYPOINT_PATH } = require("./entrypoint-path");
const { resolveGateLine } = require("./gate-line");
const { noteLinesOf } = require("./note-lines");
const releasePart = require("./release-part-note");
const { settleMergeToMain, deliveryKindFor } = require("../../../../hooks/workflow-state/delivery-settle");

const { emit, setNoteLine } = require("./emit");
const { createForgeMemo } = require("../../../../hooks/lib/forge/merge-state");

// ---- Verdict computation --------------------------------------------------

function computeVerdict(rawSid, _didAutoRepair) {
  setNoteLine("");
  const sid = resolveSessionId({ sessionIdFromInput: rawSid });
  if (!sid) {
    emit("blocked", "", "", "session-id-unresolved");
    return;
  }

  // Quiet layer (#1607, #2920): paused, workflow-off, then aborted (./quiet-exits.js).
  // The abort-cleanup invoke targets a worktree, so it waits for the repo-dir guard below.
  const quiet = require("./quiet-exits").resolveQuietExit(sid, null);
  if (quiet && quiet.reason !== "workflow-aborted-cleanup") {
    emit(quiet.action, quiet.skill, quiet.hint, quiet.reason);
    return;
  }

  const statePath = getStatePath(sid);
  if (!fs.existsSync(statePath)) {
    emit("invoke", "workflow-init", "Run /workflow-init to initialize the session state.", "no-state");
    return;
  }

  const state = readState(sid);
  if (!state || typeof state.steps !== "object" || !state.steps) {
    emit("abort", "", "", "corrupt-state: unreadable or non-object JSON");
    return;
  }

  const repoDir = resolveRepoDir();
  const profile = resolveSessionProfile(state, sid, { repoDir });
  setNoteLine(releasePart.withNote(noteLinesOf(profile, sid, repoDir, state), state));

  // #3143 S8: a step at the reentry limit waits for the user's approval sentinel. The hold reads
  // only the state's events and writes nothing, so it answers before the repo-dir check.
  if (!quiet) {
    const rawStep = firstUnsettledStep((step) => effectiveStatus(step, (state.steps[step] || {}).status || "pending", profile));
    const held = require("./reentry-hold").heldVerdict(state, rawStep);
    if (held) {
      emit("blocked", "", held.hint, held.reason);
      return;
    }
  }

  // repoDir belongs to THIS process, not to `sid`. A presence check on
  // `--session` would mislabel hooks/session-start-followup.js, which passes
  // --session <own-sid> explicitly; only the VALUE comparison separates a
  // self-call from a genuine cross-session evaluation.
  {
    const ownSid = resolveSessionId({});
    const isExplicitSessionOverride = sid !== ownSid;
    const { assertRepoDirMatchesSession } = require("./repo-dir-guard");
    const repoCheck = assertRepoDirMatchesSession(sid, repoDir, { isExplicitSessionOverride });
    if (!repoCheck.ok) {
      emit(
        "abort",
        "",
        "next-step resolved repoDir " + repoDir + ", which does not belong to session " + sid +
          ". Re-run next-step from that session's own worktree.",
        "repo-dir-mismatch: " + repoCheck.reason
      );
      return;
    }
  }
  if (quiet) {
    emit(quiet.action, quiet.skill, quiet.hint, quiet.reason);
    return;
  }

  // #2581: a released part with later ones opens the next part before anything else is advised.
  const boundary = releasePart.boundaryVerdict(sid);
  if (boundary) return boundary.closed ? computeVerdict(rawSid, true) : emit("blocked", "", boundary.hint, boundary.reason);

  // Precondition preserved ahead of the snapshot: clarify_intent requires a
  // non-empty intent.md `## Issues`. Resolved against the RAW walk so evidence-based
  // resolution of clarify_intent cannot skip past the check (pre-#1148 precedence).
  {
    const rawCurrent = firstUnsettledStep((step) => effectiveStatus(step, (state.steps[step] || {}).status || "pending", profile));
    if (rawCurrent === "clarify_intent") {
      const { getClosesIssues } = require("../../../../hooks/workflow-state/session-facts");
      const { getWorkflowPlansDir } = require("../../../../hooks/lib/workflow-plans-dir");
      if (getClosesIssues(sid, { plansDir: getWorkflowPlansDir() }).length === 0) {
        emit("blocked", "", "closes_issues is empty -- add issues to intent.md `## Issues`.", "closes_issues-empty");
        return;
      }
    }
  }

  // #1148: build the read-only reconciled snapshot BEFORE the inconsistency scan,
  // so a step that on-disk evidence already resolves cannot false-abort the scan.
  // Gated steps (outline/detail) resolve here only when the approval invariant
  // is already satisfied (#1133) — the same predicate writeState enforces.
  // #2527: navigation settles delivery-boundary resets; the evaluated release step may query the forge.
  // forgeMemo: one PR read per run, shared by the evidence predicates and release-wait.js.
  const forgeMemo = createForgeMemo();
  const snapshot = reconcileEffectiveState(state, sid, {
    repoDir, profile, deliveryBoundary: "navigate", evidencePolicy: { network: true }, forgeMemo,
  });
  const snapStatus = (step) => (snapshot.steps[step] || {}).status;

  // A-4 speculative-skip gate (#1681): an unresolved verdict blocks the whole
  // walk, not just the terminal "workflow-complete" branch — a pending verdict
  // means we do not yet know whether the skipped stage is legitimate, so no
  // downstream step may be advised. The vetoed case is NOT handled here: the
  // snapshot already de-skips a vetoed step to pending, so the ordinary
  // currentStep walk below selects it and routes to its planner skill.
  for (const gatedStep of APPROVAL_GATED_STEPS) {
    if ((snapshot.steps[gatedStep] || {}).skip_verdict_state !== "pending") continue;
    // applyRecordedVerdictSkip marks the step skipped with skip_reason="recorded-verdict:..."
    // THEN writes a pending verdict file, THEN calls computeVerdict recursively. In that
    // recursive call the pending verdict is already on disk, so this gate would fire and
    // return blocked instead of advancing. Discriminate by skip_reason: only speculative
    // skips (written by make-outline-plan/make-detail-plan) block here; recorded-verdict
    // skips have an already-trusted skip judgment and should pass through. The same holds
    // for a judged skip settled by record-skip-judgment --advance, and for a *_NOT_NEEDED
    // sentinel whose reason carries the prefix (declared only while the judgment stands).
    const rawEntry = (state.steps && state.steps[gatedStep]) || {};
    if (
      rawEntry.status === "skipped" &&
      typeof rawEntry.skip_reason === "string" &&
      rawEntry.skip_reason.startsWith(RECORDED_VERDICT_PREFIX)
    ) {
      continue;
    }
    emit(
      "blocked", "",
      gatedStep + " speculative skip is pending verification; resolve it with record-skip-verdict, then re-run next-step.",
      "speculative-skip-pending"
    );
    return;
  }

  // #2929: a changed plan is confirmed, judged or reset before any other work.
  const planImpact = require("./plan-impact").planImpactVerdict(sid, state, repoDir, firstUnsettledStep(snapStatus));
  if (planImpact) return emit(planImpact.action, "", planImpact.hint, planImpact.reason);

  // Persist the snapshot's evidence-resolved steps. Called only after the
  // inconsistency scan has passed (or when there is nothing left to scan).
  function persistResolutions() {
    for (const r of snapshot.resolutions) {
      try {
        if (r.step === "merge_to_main") {
          // #2527 3-2b: merge_to_main complete and the uv boundary reset are one write.
          settleMergeToMain(sid, { kind: deliveryKindFor(profile.deliveryPath), origin: "next-step-evidence-resolution" });
          continue;
        }
        markStep(sid, r.step, "complete", {}, { origin: "next-step-evidence-resolution" });
      } catch (e) {
        const refusal = completionRefusalOf(e, r.step);
        if (refusal && refusal.kind === "unapproved") {
          emit("blocked", "", e.recovery || recoveryFor(r.step), `unapproved-completion: ${r.step} (${e.code})`);
          return;
        }
        if (refusal) {
          emit("blocked", "", refusal.message, refusal.kind + ": " + r.step);
          return;
        }
        /* fail-open on any other write failure */
      }
    }
  }

  // Walk the snapshot to find currentStep (its statuses are already effective —
  // do NOT re-apply effectiveStatus here).
  const currentStep = firstUnsettledStep(snapStatus);
  const currentIdx = currentStep === null ? -1 : VALID_STEPS.indexOf(currentStep);

  if (currentStep === null) {
    persistResolutions();
    // Reaching here, a skipped gated step can only carry a `confirm` verdict or
    // none at all: `pending` was blocked by the snapshot gate above, and `veto`
    // was de-skipped to pending inside reconcileEffectiveState (so currentStep
    // would not be null). Both remaining cases are fail-open: re-invoke
    // /write-tests so the skipped stage gets re-confirmed downstream (#1681).
    try {
      for (const gatedStep of APPROVAL_GATED_STEPS) {
        const stepData = state.steps[gatedStep];
        if (!stepData || stepData.status !== "skipped") continue;
        // invoke write-tests only when write_tests is NOT settled. Settled covers
        // BOTH "skipped" (session opted out of tests entirely) and "complete"
        // (tests were written, reviewed and passed) — re-invoking /write-tests
        // after the normal path already completed is wrong and used to produce a
        // permanent false ACTION=invoke at the end of the workflow (#1756).
        const wtsEntry = state.steps["write_tests"];
        if (wtsEntry && isSettledStatus(wtsEntry.status)) continue;
        emit("invoke", STEP_TO_SKILL["write_tests"] || "write-tests", "Run /write-tests via the Skill tool.", "write_tests");
        return;
      }
    } catch (_) { /* fail-open */ }
    emit(...(require("./half-closed").halfClosedAnswer(sid, state) || ["done", "", "", "workflow-complete"]));
    return;
  }

  // Evidence-based auto-complete for write_tests / outline / detail / clarify_intent /
  // docs is now performed once, up front, by reconcileEffectiveState (#1148). The
  // snapshot is already resolved here; persistence happens after the scan passes.

  // A-4: authoritative recorded-verdict skip BEFORE inconsistency scan.
  // A valid skip_judgment allows resolving outline/detail=pending BEFORE the scan
  // fires an abort on "later step complete but current step pending".
  if (currentStep === "outline") {
    const v = applyRecordedVerdictSkip(sid, rawSid, "outline", RECORDED_VERDICT_REASONS.outline);
    if (v !== null) return v;
  }
  if (currentStep === "detail") {
    const v = applyRecordedVerdictSkip(sid, rawSid, "detail", RECORDED_VERDICT_REASONS.detail);
    if (v !== null) return v;
  }

  // #2277 S14: an unapproved gated stage answers "awaiting approval" before the
  // scan below, which would otherwise abort on the later steps left complete.
  {
    const wait = require("./approval-reason").approvalWaitFor(sid, currentStep, state);
    if (wait) {
      emit("invoke", STEP_TO_SKILL[currentStep], wait.hint, wait.reason, "", resolveGateLine(currentStep));
      return;
    }
  }

  // Inconsistency: later step is complete OR invalid status anywhere.
  // Runs AGAINST THE SNAPSHOT (#1148): steps already resolved from evidence read
  // as complete here, so a pending-but-evidenced step can no longer false-abort.
  // #2327: a write_code-reopened review_tests is a deliberate re-review, not a gap.
  const rtReopened = currentStep === "review_tests" &&
    REVIEW_TESTS_REOPEN_REASONS.includes((state.steps.review_tests || {}).reopen_reason);
  for (let i = 0; i < VALID_STEPS.length; i++) {
    const step = VALID_STEPS[i];
    // A terminal step recorded complete is the session's own end marker, never
    // evidence that an earlier step was skipped over.
    if (isTerminalStep(step)) continue;
    const stEntry = state.steps[step];
    const rawStatus = stEntry ? stEntry.status : undefined;
    const status = rawStatus !== undefined && rawStatus !== null
      ? snapStatus(step)
      : undefined;
    if (status !== undefined && status !== null && VALID_STATUSES.indexOf(status) === -1) {
      emit("abort", "", "", "inconsistent: " + step + " has unknown status " + rawStatus);
      return;
    }
    if (i > currentIdx && status === "complete" && !rtReopened) {
      if (step === "run_tests" && currentStep === "write_tests") {
        // Scoped recovery: run_tests auto-completed ahead of write_tests.
        // Point at the --reset tool instead of a full /workflow-init reset.
        // No single quotes — emit() wraps NEXT_HINT/REASON in single quotes.
        emit(
          "abort",
          "",
          "run_tests is complete but write_tests is not. Recovery: node " + ENTRYPOINT_PATH +
            " --reset run_tests (state is session-global; no worktree cd needed). Then re-run /write-tests.",
          "inconsistent: " + step + " is complete but " + currentStep + " is pending"
        );
        return;
      }
      if (step === "detail" && currentStep === "outline") {
        // outline is approval-gated: --mark is refused without a recorded
        // approval, so the recovery is the CONFIRM sentinel, not --mark (#1133).
        emit(
          "abort",
          "",
          "detail is complete but outline is pending (compaction gap). outline requires user approval. " +
            "Recovery: ask the user to approve, then emit: echo \"<<" + confirmSentinelFor("outline") +
            ": {summary}>>\". Then re-run next-step.",
          "inconsistent: " + step + " is complete but " + currentStep + " is pending"
        );
        return;
      }
      if (step === "review_tests" && currentStep === "write_tests") {
        // Scoped recovery: review_tests auto-completed ahead of write_tests.
        // Point at the --reset tool instead of a full /workflow-init reset.
        // No single quotes — emit() wraps NEXT_HINT/REASON in single quotes.
        emit(
          "abort",
          "",
          "review_tests is complete but write_tests is not. Recovery: node " + ENTRYPOINT_PATH +
            " --reset review_tests (state is session-global; no worktree cd needed). Then re-run /write-tests.",
          "inconsistent: " + step + " is complete but " + currentStep + " is pending"
        );
        return;
      }
      if (step === "run_tests" && currentStep === "write_code") {
        // Scoped recovery for the residual, genuine inconsistency: write_code
        // recorded pending on purpose (RESET_FROM / a manual --reset) while
        // run_tests stands complete. The pre-v3 MIGRATION cause no longer
        // reaches here (v2-to-v3.js backfills write_code on read).
        // No single quotes — emit() wraps NEXT_HINT/REASON in single quotes.
        emit(
          "abort",
          "",
          "run_tests is complete but write_code is not. This session predates the write_code step. " +
            "Recovery: echo \"<<WORKFLOW_MARK_STEP_write_code_complete>>\" (state is session-global; no worktree cd needed). " +
            "Then re-run next-step.",
          "inconsistent: " + step + " is complete but " + currentStep + " is pending"
        );
        return;
      }
      const { hasCompletionEvidence: hceGeneric } = require("../../../../hooks/workflow-state/evidence-resolver");
      const hasEvidence = hceGeneric(currentStep, sid, { repoDir });
      let genericHint;
      if (hasEvidence && isApprovalGatedStep(currentStep)) {
        // Gated steps: --mark cannot approve a plan stage (#1133).
        genericHint =
          "Compaction gap: " + step + " is complete but " + currentStep + " is pending. " +
          "Artifact for " + currentStep + " exists but user approval is not on record. " +
          "Recovery: ask the user to approve, then emit: echo \"<<" +
          confirmSentinelFor(currentStep) + ": {summary}>>\".";
      } else if (hasEvidence) {
        genericHint =
          "Compaction gap: " + step + " is complete but " + currentStep + " is pending. " +
          "Artifact for " + currentStep + " exists. Recovery: node " + ENTRYPOINT_PATH +
          " --mark " + currentStep + " (session-global; no cd needed).";
      } else {
        genericHint =
          "Stale state from a prior workflow run or cross-task contamination detected. " +
          "Re-run /workflow-init to reset (it clears downstream steps automatically).";
      }
      emit(
        "abort",
        "",
        genericHint,
        "inconsistent: " + step + " is complete but " + currentStep + " is pending"
      );
      return;
    }
  }

  // The scan passed — persist the snapshot's evidence-resolved steps (#1148).
  // Gated steps reach this point only when their approval verdict already passed
  // inside the snapshot, so the write should succeed; the throw is still handled
  // defensively inside persistResolutions.
  persistResolutions();

  // detail has no usable input when neither the intent nor the outline artifact
  // exists — /make-detail-plan would draft against nothing. This is reachable
  // through post-veto reset (#1681), where detail becomes effective-pending while
  // its upstream artifacts were never produced.
  if (currentStep === "detail" &&
      !hasPlanArtifact("clarify_intent", sid) &&
      !hasPlanArtifact("outline", sid)) {
    emit(
      "blocked", "",
      "detail has no input artifact: neither intent.md nor outline.md exists for this session. " +
        "Run /clarify-intent first, then /make-outline-plan.",
      "detail-input-missing"
    );
    return;
  }

  // #2527 4-4: web-merge channel — the human merges the PR on the web (./release-wait.js).
  if (currentStep === "user_verification") {
    const w = require("./release-wait").releaseWaitVerdict({ state, sid, repoDir, profile, forgeMemo });
    if (w) {
      emit(w.action, w.skill, w.hint, w.reason, "", "", w.wait);
      return;
    }
  }

  const skill = STEP_TO_SKILL[currentStep];
  const hint = rtReopened ? REVIEW_TESTS_REOPEN_HINT : skill
    ? ("Run /" + skill + " via the Skill tool.")
    : releasePart.startHint(currentStep, state, stepHintOf(currentStep, state) || currentStep);

  // #1286 + #1300 hardening #3/#7: authoritative recorded-verdict skip.
  // applyRecordedVerdictSkip reads skip_judgment exactly once (EXPORTED read),
  // validates it, and passes the same object into markStep so the audit record survives.
  // Returns null on any failure/invalid/absent path (caller falls through, no recursion).
  function applyRecordedVerdictSkip(sid, rawSid, stepName, skipReason) {
    try {
      const wfState = require("../../../../hooks/workflow-state");
      const hvsj = wfState.hasValidSkipJudgment;
      const rsjFn = wfState.readSkipJudgment;
      const irvFn = wfState.isRecordedVerdictValid;
      if (typeof hvsj !== "function" || typeof rsjFn !== "function") return null;
      if (!hvsj(sid, stepName)) return null;   // local UNCOUNTED gate read
      // The status write and the A-4 speculative verdict are one declaration, so
      // the single writer performs both — the verdict can no longer be dropped
      // by a caller that forgot the second call.
      try {
        // A Jev query or fail-safe revokes a standing judgment under the skip owner lock
        // (#2460), so the judgment is re-read and the status written under that same lock:
        // a revoke lands wholly before or wholly after this skip, never between its halves.
        const { underSkipOwnerLock } = require("../../../../hooks/lib/jev/two-stage/settle-skip");
        const res = underSkipOwnerLock(sid, stepName, () => {
          if (!hvsj(sid, stepName)) return null;
          const sj = rsjFn(sid, stepName);        // EXPORTED COUNTED read (+1) — exactly once
          if (typeof irvFn !== "function" || !irvFn(sj, stepName)) return null;
          return recordStepVerdict(sid, stepName, "skipped", {
            gate: "recorded-verdict",
            skipReason,
            skipJudgment: sj,
            skipVerdictSource: "next-step-recorded-verdict",
            origin: "next-step-recorded-verdict-skip",
          });
        });
        if (!res || !res.ok) return null;
        return computeVerdict(rawSid, true);
      } catch (_) {
        return null;   // write/verdict failed — fall through, NO recursion
      }
    } catch (_) {
      return null;   // fail-open
    }
  }

  // #485: advisory plan-skip hint at outline/detail only. isTrivial reads
  // intent.md (fail-open to false). next-step only ever sees one current step,
  // and outline precedes detail, so a detail hint surfaces only after outline is
  // complete/skipped — automatically satisfying "emit only WORKFLOW_OUTLINE_NOT_NEEDED
  // when both are skippable". Purely advisory: does not change the verdict.
  // isTrivial is now a WEAK SUPPLEMENTARY hint (demoted from sole gate by #1286).
  let skipHint = "";
  if (currentStep === "outline" || currentStep === "detail") {
    try {
      const { isTrivial } = require("../../../../hooks/workflow-state/skip-signal-resolver");
      if (isTrivial(sid)) {
        skipHint = currentStep === "outline"
          ? "WORKFLOW_OUTLINE_NOT_NEEDED"
          : "WORKFLOW_DETAIL_NOT_NEEDED";
      }
    } catch (e) { /* fail-open: no hint */ }
  }
  // #1644: separate branch — the run_tests hint rests on a machine-verified
  // staged-set fact, not on the isTrivial plan-prose signal above.
  if (currentStep === "run_tests") {
    try {
      const { isDocsOnlyStaged } = require("../../../../hooks/workflow-gate/staged-evidence");
      if (isDocsOnlyStaged(resolveRepoDir())) skipHint = "WORKFLOW_RUN_TESTS_NOT_NEEDED";
    } catch (e) { /* fail-open: no hint */ }
  }

  emit("invoke", skill, hint, currentStep, skipHint, resolveGateLine(currentStep));
}

module.exports = { emit, computeVerdict };
