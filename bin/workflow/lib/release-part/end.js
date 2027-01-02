"use strict";
// release-part end — ends a split early and records how many release parts it had (#2581).
// What happens to the issue itself is settled by /session-close (release-part-settle.js).

const fs = require("node:fs");
const S = require("./session");
const { ENV_FILE } = require("./deliver");

const SETTLED = ["complete", "skipped"];

// isBegun(state) -> whether the current release part has a worktree or an open PR. An answer the forge does not
// give is refused: taking it for "no" would throw the started part away.
function isBegun(state) {
  if (!state.session_worktree && !S.isComplete(state, "branching_complete")) return false;
  if (S.worktreeOf(state)) return true;
  const own = state.events.slice(state.events.findLastIndex((e) => e.kind === "cycle_boundary") + 1);
  const { git_branch: branch } = own.findLast((e) => e.kind === "worktree" && e.transition === "entered") || {};
  if (!branch) S.refuse("the worktree of the current release part is gone and its branch is not recorded; enter it again with /worktree-start, then run the command again");
  const pr = S.openPrOf(process.cwd(), branch);
  if (!pr.ok) S.refuse(`whether ${branch} has an open PR cannot be read (${pr.why}); run the command again once the forge answers`);
  return pr.open;
}

// decide(state, view) -> {total, unstarted}: `unstarted` when released parts are followed by one that never began.
function decide(state, view) {
  if (view.ended) return { total: view.ended.total, unstarted: false };
  if (S.isComplete(state, "merge_to_main") || isBegun(state)) return { total: view.current, unstarted: false };
  const released = view.delivered.some((d) => d.part === view.current - 1);
  return { total: released ? view.current - 1 : 0, unstarted: released };
}

function run(o) {
  const { state, view } = S.declared(o.session);
  const close = Boolean(o.close);
  const { total, unstarted } = decide(state, view);
  const followup = o.followup ? Number(o.followup) : null;
  const leftBehind = total >= 1 ? view.parts.filter((p) => p.number > total && p.removes_old_side) : [];
  if (leftBehind.length && !followup) {
    S.refuse(`release part ${leftBehind.map((p) => p.number).join(", ")} removes the old side and will not be released; create a follow-up issue for it and pass --followup <N>`);
  }
  const events = [{ kind: "release_parts_ended", total, close, followup, ...S.ORIGIN }];
  if (unstarted) {
    const { controlPath } = S.fromRoot("hooks/workflow-state/state-io/control-dir.js");
    const { env } = view.delivered.find((d) => d.part === total);
    fs.writeFileSync(controlPath(o.session, ENV_FILE, { forWrite: true }), `${JSON.stringify(env, null, 2)}\n`);
    const { partSteps } = S.fromRoot("hooks/workflow-state/release-parts/boundary.js");
    for (const step of partSteps().filter((s) => !SETTLED.includes(S.stepStatus(state, s)))) {
      events.push({ kind: "step_status", step, status: "skipped", ...S.ORIGIN });
      events.push({ kind: "step_annotation", step, key: "skip_reason", value: `the split ended after release part ${total}`, ...S.ORIGIN });
    }
  }
  const same = view.ended && view.ended.close === close && view.ended.followup === followup;
  if (!same) S.io.appendEvents(o.session, events);
  return [
    `TOTAL=${total}`,
    ...(total === 0 ? ["The split is cancelled: the issue goes on as one release."] : [`The issue is ${close ? "closed" : "kept open"} by /session-close.`]),
    ...(followup ? [`FOLLOWUP=#${followup}`] : []),
    ...[...new Set(view.set_aside.map((s) => s.branch))].map((b) => `SET_ASIDE_BRANCH=${b} (kept; delete it by hand when it is no longer needed)`),
    "Run bin/workflow/next-step and follow it.",
  ];
}

module.exports = { run };
