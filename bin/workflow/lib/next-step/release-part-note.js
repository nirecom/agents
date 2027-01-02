"use strict";
// What next-step adds for a session whose issue is released in parts (#2581); nothing without a declaration.

const P = require("../../../../hooks/workflow-state/release-parts");
const { closeReleasePart } = require("../../../../hooks/workflow-state/release-parts/boundary");

const withNote = (note, state) => [note, P.totalParts(state) ? `RELEASE_PART=${P.currentPart(state)}/${P.totalParts(state)}` : ""].filter(Boolean).join("\n");

// boundaryVerdict(sid) -> null (nothing to do) | {closed: true} | {hint, reason} that stops the walk.
function boundaryVerdict(sid) {
  const r = closeReleasePart(sid);
  if (r.closed) return r;
  if (r.reason === "not-applicable") return null;
  return { closed: false, hint: `${r.message}${r.command ? `: ${r.command}` : ""}`.replace(/'/g, ""), reason: `release-part: ${r.reason}` };
}

// startHint(step, state, hint): a part after the first looks at main before its worktree is made.
function startHint(step, state, hint) {
  const view = P.releasePartsOf(state);
  if (step !== "branching_complete" || !view || view.current < 2 || view.current > view.total || state.session_worktree) return hint;
  const last = state.events.findLastIndex((e) => e.kind === "cycle_boundary");
  const isLooked = (view.checked && view.checked.part === view.current)
    || state.events.slice(last + 1).some((e) => e.kind === "release_parts_declared");
  if (isLooked) return `Run /worktree-start for release part ${view.current}. ${hint}`;
  return `Run node "$AGENTS_MAIN_ROOT"/bin/workflow/release-part overlap --session ${state.session_id} from the main worktree and follow its answer, then run next-step again.`;
}

module.exports = { withNote, boundaryVerdict, startHint };
