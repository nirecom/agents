"use strict";
// release-part split --set-aside — keeps the whole working tree as one commit on a local branch, then takes the
// files of the other release parts back to their base (#2581). The save is recorded before the first file changes.

const fs = require("node:fs");
const path = require("node:path");
const S = require("./session");

const NOTES = "WORKTREE_NOTES.md";
const TEST_STEPS = ["write_tests", "review_tests", "write_code", "run_tests"];

// treeOf(cwd) -> the tree of the working tree as it stands: tracked, staged and untracked, without ignored files.
function treeOf(cwd) {
  return S.gitLib.withTempIndex((env) => {
    const index = path.resolve(cwd, S.git(cwd, ["rev-parse", "--git-path", "index"]).trim());
    if (fs.existsSync(index)) fs.copyFileSync(index, env.GIT_INDEX_FILE);
    S.git(cwd, ["add", "-A", "--", ".", `:(exclude)${NOTES}`], { env });
    return S.git(cwd, ["write-tree"], { env }).trim();
  });
}

const changed = (cwd, from, to) => S.nul(S.git(cwd, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", from, to]));

// restoreToBase({cwd, base, commit, files}) -> {ok, differing}: a file that is neither the saved content nor the
// base stops it before anything is restored.
function restoreToBase({ cwd, base, commit, files }) {
  const now = treeOf(cwd);
  const offBase = new Set(changed(cwd, base, now));
  const offCommit = new Set(changed(cwd, commit, now));
  const todo = files.filter((f) => offBase.has(f));
  const differing = todo.filter((f) => offCommit.has(f));
  if (differing.length) return { ok: false, differing };
  const inBase = new Set(S.nul(S.git(cwd, ["ls-tree", "-r", "-z", "--name-only", base])));
  const added = todo.filter((f) => !inBase.has(f));
  const kept = todo.filter((f) => inBase.has(f));
  const from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
  if (added.length) {
    S.git(cwd, ["--literal-pathspecs", "rm", "-q", "--cached", "--ignore-unmatch", ...from], { input: added.join("\0") });
    for (const f of added) fs.rmSync(path.join(cwd, f), { force: true });
  }
  if (kept.length) S.git(cwd, ["--literal-pathspecs", "restore", `--source=${base}`, "--staged", "--worktree", ...from], { input: kept.join("\0") });
  return { ok: true, differing };
}

// unfinished(...) -> the save an interrupted run left, when it still holds everything that is changed now.
function unfinished(cwd, view, base, tree) {
  const last = view.set_aside.filter((s) => s.part === view.current).pop();
  if (!last || last.status !== "saved") return null;
  if (S.tryGit(cwd, ["rev-parse", "--verify", "-q", `refs/heads/${last.branch}`]).out.trim() !== last.commit) return null;
  const offCommit = new Set(changed(cwd, last.commit, tree));
  return changed(cwd, base, tree).some((f) => offCommit.has(f)) ? null : last;
}

function save(cwd, view, base, tree) {
  const branch = S.branchOf(cwd);
  if (!branch) S.refuse("the worktree is on no branch; check its branch out, then run the command again");
  const commit = S.git(cwd, ["commit-tree", tree, "-p", base], { input: `set aside at release part ${view.current} of ${branch}\n` }).trim();
  const taken = (k) => S.tryGit(cwd, ["rev-parse", "--verify", "-q", `refs/heads/${branch}-rest-${k}`]).status === 0;
  let attempt = Math.max(0, ...view.set_aside.map((s) => s.attempt)) + 1;
  while (taken(attempt)) attempt += 1;
  const name = `${branch}-rest-${attempt}`;
  S.git(cwd, ["update-ref", "-m", "release-part set-aside", `refs/heads/${name}`, commit, "0".repeat(commit.length)]);
  return { part: view.current, attempt, branch: name, commit };
}

function setAside(sid) {
  const { state, view } = S.declared(sid);
  const busy = TEST_STEPS.filter((s) => S.stepStatus(state, s) !== "pending");
  if (busy.length) {
    S.refuse(`${busy.join(", ")} still hold evidence of the whole work; run echo "<<WORKFLOW_RESET_FROM_write_tests: set a release part aside>>", then this command again`);
  }
  const cwd = S.git(S.worktreeOf(state) || process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  const base = S.git(cwd, ["merge-base", S.mainCommit(cwd), "HEAD"]).trim();
  const now = view.parts.find((p) => p.number === view.current);
  const later = view.parts.filter((p) => p.number > view.current);
  if (!now || !later.length) S.refuse("no release part follows the current one, so nothing is to be set aside");

  S.fromRoot("bin/lib/review-baseline/store.js").clearBaseline({ sid, cwd });
  const tree = treeOf(cwd);
  const record = (at, status) => S.io.appendEvents(sid, [{
    kind: "release_part_set_aside", part: at.part, attempt: at.attempt, status, branch: at.branch, commit: at.commit, ...S.ORIGIN,
  }]);
  let at = unfinished(cwd, view, base, tree);
  if (!at) {
    at = save(cwd, view, base, tree);
    record(at, "saved");
  }
  const files = changed(cwd, base, tree).filter((f) => !now.files.includes(f));
  const r = restoreToBase({ cwd, base, commit: at.commit, files });
  if (!r.ok) S.refuse(`changed while it was being set aside, nothing was restored: ${r.differing.join(", ")}; the saved work is on ${at.branch}. Run the command again`);
  record(at, "done");
  const shared = now.files.filter((f) => later.some((p) => p.files.includes(f)));
  return [
    `BRANCH=${at.branch}`, `COMMIT=${at.commit}`, ...shared.map((f) => `SHARED=${f}`),
    ...(shared.length ? ["Each SHARED file belongs to a later release part as well: cut it down to what the current one needs."] : []),
    "Run /write-tests, /review-tests and /run-tests again for what is left.",
  ];
}

module.exports = { setAside, restoreToBase };
