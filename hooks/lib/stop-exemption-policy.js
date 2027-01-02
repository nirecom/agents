"use strict";
// Correspondence table between exemption primitives and consumer policies
// (SSOT / declarative-only). Adding a condition: (1) define one primitive,
// (2) add one row here, (3) register it in every consumer whose column is
// true — tests cross-check this table against each consumer's implementation.
// Columns: c4 (Stop premature-stop guard), c2 (Stop scheduled-review guard),
// nextStep (bin/workflow/next-step recommendation), promptNotify (the
// UserPromptSubmit notifier hooks/user-prompt-submit-mechanism-check.js, #2169).
const EXEMPTION_MATRIX = Object.freeze({
  "workflow-off":      { c4: true,  c2: false, nextStep: true,  promptNotify: false },
  "next-step-paused":  { c4: true,  c2: false, nextStep: true,  promptNotify: false },
  // #3334: the session hands over to a fresh one, and its own Stop hook asks for what comes next.
  "session-handover":  { c4: true,  c2: true,  nextStep: true,  promptNotify: false },
  // #2935 S8: a presentation awaits its sentinel (hooks/lib/stop-block-priority.js); the confirm
  // guard's continue outranks C4 (and Jev under it) and supervisor-guard. nextStep/promptNotify:false
  // — the recommendation and the notifier are unchanged; only the Stop blockers yield.
  "pending-presentation": { c4: true, c2: true, nextStep: false, promptNotify: false },
  // #3382: a registered body is unshown, or the procedure it interrupted waits to be resumed
  // (hooks/lib/verbatim-display/owed.js). c2:false — supervisor-guard outranks the display guard.
  "pending-verbatim-display": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // nextStep:false — next-step's own ACTION=invoke workflow-init guidance is
  // correct pre-init; only the Stop hook's forced nudge is silenced.
  // promptNotify:true (#2169) — a session lacking /workflow-init is the
  // ordinary not-yet-started case, not a mechanism failure.
  // c4:true silences the premature-stop lane; C4's mechanism-failure lane is
  // exempted per-finding on the same row (#2213).
  "pre-workflow-init": { c4: true,  c2: true,  nextStep: false, promptNotify: true  },
  // Covers write_code and the #2013 delegated-step allowlist.
  // promptNotify:false — out of #2169's scope: a started session's allowlisted
  // step overrunning its TTL still gets notified every prompt, unchanged.
  "step-in-flight": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // #2920: an aborted session (hooks/workflow-state/workflow-abort.js). c2:false — supervisor-guard
  // exits early as a blanket quiet layer, not per row. nextStep:false — next-step answers invoke
  // (workflow-aborted-cleanup) or done, never paused. promptNotify:false — detectStalledSteps
  // returns [] for an aborted session, so the notifier has nothing to say.
  "workflow-aborted": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // #2941: a PM session (hooks/pm-session/schema.js hasPmMark, archived included) runs no workflow.
  // nextStep:true — next-step answers the non-resumable paused REASON=pm-session, never invoke
  // workflow-init. promptNotify:false — the pre-workflow-init row already quiets the notifier.
  "pm-session": { c4: true, c2: false, nextStep: true, promptNotify: false },
  // #2277/#2650: a plan presentation turn whose continuation emitted no CONFIRM echo, or a turn after
  // a Deny, rightly ends while next-step waits for the user's plan approval.
  "awaiting-plan-approval": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // #2527 4-4: next-step's WAIT=human-web-merge — the human merges on the web while a
  // background poller waits, so the turn rightly ends.
  "human-web-merge-wait": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // #2698: a turn of dialog with the user (hooks/lib/user-dialog-turn.js) rightly ends.
  // c4/c2: neither Stop guard blocks it. nextStep:false — the recommendation is unchanged, only
  // the forced Stop nudge is silenced. promptNotify:false — the notifier has no turn-end view.
  "user-dialog-turn": { c4: true, c2: true, nextStep: false, promptNotify: false },
  // #2461: next-step's JEV_ADVICE=wait-on-invoke — the turn ends so the user reads the advice.
  // c2:false — the scheduled review still runs. nextStep:false — next-step emits the advice itself.
  "jev-wait-on-invoke": { c4: true, c2: false, nextStep: false, promptNotify: false },
  // #2920: next-step's REASON=workflow-aborted* — the late backstop of the workflow-aborted row.
  "workflow-aborted-reason": { c4: true, c2: false, nextStep: false, promptNotify: false },
});

module.exports = { EXEMPTION_MATRIX };
