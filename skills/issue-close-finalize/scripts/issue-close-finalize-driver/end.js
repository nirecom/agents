"use strict";
// What issue-close-finalize-driver.js prints when an issue or the run ends (#3331).

const F = require("../../../../bin/lib/skill-driver/frame");
const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");

const { step, tool } = F;
const OUTCOME = "bin/issue-close-write-outcome.js";
const SKIP_STATES = "<already_closed|skipped_open_sub_issues>";

// entryCommand(...): state is a skip state, or the placeholder for the one the reader picks.
function entryCommand(c, s, { number, repo }, state) {
  const file = controlPath(c.sid, "issue-close-outcome.json").replace(/\\/g, "/");
  const head = tool(OUTCOME, { "--session-id": c.sid }, { "--out-file": file, "--issue-repo": repo, "--owner-repo": s.owner }, number);
  return `${head} ${state} skipped skipped skipped skipped`;
}
const skipEntry = (c, s, target, state) => step(`Write the outcome entry of #${target.number}: ${entryCommand(c, s, target, state)}`);

function stopSteps(c, s, target) {
  return [
    step("Show the worker's summary and artifact_path."),
    s.fromSession && step(`If #${target.number} was skipped for a state below, write its outcome entry: ${entryCommand(c, s, target, SKIP_STATES)}`),
  ];
}

function reportOf(number, state) {
  const merge = /^[0-9a-f]{7,64}$/i.test(state.merge_commit || "") ? state.merge_commit : "<not resolved>";
  const count = F.isObject(state.proposal_counters) ? state.proposal_counters : {};
  const [accepted, declined, skipped] = ["accepted", "declined", "skipped"].map((k) => Number(count[k]) || 0);
  const parents = accepted + declined + skipped > 0 ? `; parent close proposals: ${accepted} accepted / ${declined} declined / ${skipped} skipped` : "";
  return `issue #${number} closed, PR #<from the worker's log, or not resolved> (merge ${merge}); ICF-K: <outcome JSON written | write failed (warned)>${parents}`;
}

// The leftover notes of a session belong to /session-close, and those of a nested run to the outer issue.
function doneBody(c, s, promote) {
  const issue = s.targets[s.at].number;
  return [
    s.fromSession && step(`Give each of ${s.targets.map((t) => `#${t.number}`).join(", ")} that has no entry in the outcome file one with the skip state that fits, as ${OUTCOME} --session-id writes it.`),
    s.reports.map((r) => step(`Report: ${r}`)),
    promote && !s.fromSession && !s.outer && step(`Follow skills/_shared/notes-promotion.md from ${tool("bin/worktree-notes-triage.js", "resolve", { "--caller": "issue-close-finalize", "--issue": issue })}`),
  ];
}

module.exports = { skipEntry, stopSteps, reportOf, doneBody };
