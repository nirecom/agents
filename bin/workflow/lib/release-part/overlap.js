"use strict";
// release-part overlap — compares the files of the release parts still to come with what changed on main since
// the last look, and looks whether the issue is still open (#2581).

const S = require("./session");

// changedOnMain(cwd, start, now, own) -> Set of files, or null when the start cannot be read. First-parent, so a
// PR counts as its one commit on main and the session's own ones can be left out whole.
function changedOnMain(cwd, start, now, own) {
  const r = S.tryGit(cwd, ["log", "--first-parent", "-m", "--no-renames", "--name-only", "-z", "--format=%x01%H", `${start}..${now}`]);
  if (r.status !== 0) return null;
  return new Set(r.out.split("\x01").filter(Boolean)
    .filter((c) => !own.has(c.slice(0, 40)))
    .flatMap((c) => c.slice(40).split("\0").map((f) => f.replace(/^\n+/, "")).filter(Boolean)));
}

function issueLines(sid) {
  const { getClosesIssues } = S.fromRoot("hooks/workflow-state/session-facts.js");
  const { getWorkflowPlansDir } = S.fromRoot("hooks/lib/workflow-plans-dir.js");
  const { issueState } = S.fromRoot("bin/lib/issue-state.js");
  return getClosesIssues(sid, { plansDir: getWorkflowPlansDir() }).flatMap((ref) => {
    const state = issueState(ref, null);
    if (state === "OPEN") return [];
    return [state === "CLOSED"
      ? `ISSUE=#${ref.number} is closed while release parts are left; reopen it before the next one`
      : `ISSUE=#${ref.number} cannot be read; the work goes on, look at its state by hand`];
  });
}

function run(o) {
  const { state, view } = S.declared(o.session);
  if (!S.parts.hasUnreleasedParts(state)) S.refuse("no release part is left to compare");
  const cwd = process.cwd();
  const fetched = S.tryGit(cwd, ["fetch", "-q", "origin"]).status === 0;
  const now = S.mainCommit(cwd);
  const start = view.checked ? view.checked.main_commit : view.main_commit;
  const changes = changedOnMain(cwd, start, now, new Set(view.delivered.map((d) => d.env.MERGE_SHA)));
  const left = new Set(view.parts.filter((p) => p.number >= view.current).flatMap((p) => p.files));
  const files = changes ? [...left].filter((f) => changes.has(f)).sort() : [];
  const overlaps = !changes || files.length > 0;
  const done = !overlaps || o.noChange;
  if (done) S.io.appendEvents(o.session, [{ kind: "release_parts_checked", part: view.current, main_commit: now, ...S.ORIGIN }]);
  return [
    `OVERLAP=${overlaps ? "yes" : "no"}`, ...files.map((f) => `FILE=${f}`),
    ...(changes ? [] : [`The last look at main (${start}) cannot be read, so every file counts as changed.`]),
    ...(fetched ? [] : ["origin could not be fetched; the answer is of the main known here."]),
    ...(done ? [] : ["Update the detail plan to what changed, then pass its review, the user's approval and bin/workflow/plan-impact. "
      + `When nothing has to change, run bin/workflow/release-part overlap --no-change --session ${o.session}.`]),
    ...issueLines(o.session),
  ];
}

module.exports = { run };
