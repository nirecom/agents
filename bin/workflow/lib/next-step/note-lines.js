"use strict";
// The advisory note lines of next-step's verdict: DELIVERY_PATH_MISMATCH (#2527),
// GLOSSARY_AFTER_PUSH (#2909), REENTRY_NOTE (#3267 S10a) and PLAN_IMPACT_* (#2929), only the
// non-empty ones, one per line.

const { deliveryPathNoteLine } = require("./delivery-path-note");
const { planImpactNoteLines } = require("./plan-impact");
const { glossaryAfterPushNoteLine } = require("./glossary-after-push-note");
const { reentryNotePrompt } = require("./reentry-note-prompt");

// reentryNoteLines(state) -> one REENTRY_NOTE=<prompt> line per step that reentered without a note.
function reentryNoteLines(state) {
  const events = state && Array.isArray(state.events) ? state.events : [];
  const steps = [...new Set(events.filter((e) => e && e.kind === "step_reentry" && e.step).map((e) => e.step))];
  return steps.map((s) => reentryNotePrompt(state, s)).filter(Boolean).map((p) => "REENTRY_NOTE=" + p);
}

function noteLinesOf(profile, sid, repoDir, state) {
  return [deliveryPathNoteLine(profile, sid, repoDir), glossaryAfterPushNoteLine(state, sid, repoDir), ...reentryNoteLines(state),
    ...planImpactNoteLines(profile, sid, repoDir, state)]
    .filter((l) => l).join("\n");
}

module.exports = { noteLinesOf };
