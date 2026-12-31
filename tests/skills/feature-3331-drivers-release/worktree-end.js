"use strict";
// The worktree-end fixture (#3331): expected commands and the calls up to each point. No case markers;
// feature-3331-drivers-release-worktree-end.js requires this file.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { H, S, step, releaseWorld } = require("./world");
const { workerDispatches, expectFlow } = require("./dispatch");

const [E] = releaseWorld("worktree-end");
const { dispatched, flow, artifactDir } = workerDispatches(E);
const expectList = (r, list) => expectFlow({ flow: (x) => flow(x).map((c) => c.replace(/(--advance --step cleanup --complete) --next$/, "$1")) }, r, list);

const ABORTED = { [S.nextStep]: step("workflow-aborted-cleanup") };
const BASE = { [S.nextStep]: step("cleanup"), [S.prState]: "PR_STATE=MERGED\nPR_NUMBER=7\n" };
const BACKUP = "<main>/.worktree-backup/feature/3331-demo";
const CAPTURE = "skills/worktree-end/scripts/capture-env.sh";
const marker = (verb, sid = "<sid>") => `hooks/lib/worktree-cleanup-marker.js ${verb} ${sid}`;
// Without a notes backup nothing is removed, so the capture ends the list when it fails.
const captured = (sid) => [`RUN ${CAPTURE} <wt> example/widget ${BACKUP} ${sid}`, `bin/supervisor-write-alert --session-id ${sid} --set-alert-eligible-phase post_final_report_window`];
const toRemove = (sid) => ["RUN cd <main>", `RUN_CONTINUE ${marker("create", sid)}`, "RUN_CONTINUE bin/codegraph-lifecycle.js stop --path <wt>", "RUN git -C <main> worktree remove <wt>"];
const PASS = "RUN dispatch worktree-backup";
const DOCS = "RUN dispatch doc-append";
const PRUNE = "git -C <main> worktree prune";
const ORPHAN = "RUN hooks/cleanup-orphan-dir.js --repo <main> <task>";
const BRANCH = "WORKTREE_END_SKILL=1 git -C <main> branch -D feature/3331-demo";
const SAFE_BRANCH = "skills/worktree-end/scripts/abort-branch.sh --delete-branch feature/3331-demo --main <main>";
const FETCH = "git -C <main> fetch --prune origin";
const PULL = "git -C <main> pull --ff-only";
const END = ["RUN_CONTINUE bin/review-baseline clear --session <sid> --repo <main>", marker("delete"), "bin/workflow/next-step --advance --step cleanup --complete"];
const TAIL = [FETCH, `RUN ${PULL}`, ...END];
const DOCS_TAIL = [FETCH, `RUN ${PULL}`, DOCS, ...END];
const ABORT_TAIL = [...TAIL, "bin/workflow/next-step --session <sid>"];
const NOTES = "C:/back up/WORKTREE_NOTES.md";

const X = { repo: E.checkout() };
const fresh = () => { X.repo = E.checkout(); };

// call(point, sid, o): one call; no output of this skill may hold a forced or a foreign operation.
function call(point, sid, o = {}) {
  const r = E.at(point, sid, o);
  assert.doesNotMatch(r.runs.join("\n"), /worktree remove [^\n]*(?:--force|-f\b)|rm -r|\bpush origin|pr merge|USER_VERIFIED|_OFF\b/, r.show);
  return r;
}

// No usable gh. The stub gh.exe on Windows is a node copy that answers --version by itself, so there every
// directory with a gh leaves PATH; elsewhere the stub's failing --version is enough.
const hasGh = (dir) => ["gh", "gh.exe", "gh.cmd"].some((f) => fs.existsSync(path.join(dir, f)));
const NO_GH = H.WIN ? { PATH: process.env.PATH.split(path.delimiter).filter((d) => !hasGh(d)).join(path.delimiter) } : {};

function begin(over = {}, o = {}) {
  E.cli({ ...BASE, ...over });
  if (o.env !== NO_GH) E.W.gh.setSpec({ rules: [{ match: "^--version", stdout: "gh version 2.0.0" }], fallback: { stderr: "fixture gh failure", exit: 1 } });
  const sid = E.W.session("cleanup");
  E.intent(sid, ["#12"]);
  return { sid, r: call("start", sid, o) };
}
// backedUp(over): both backup passes went well; the last answer leads to WE-11.
function backedUp(over = {}) {
  const { sid, r } = begin(over);
  H.assertAction(r, "run");
  expectList(call("backup", sid, { result: "dry_run_complete" }), [PASS]);
  return { sid, r: call("backup", sid, { result: "copied" }) };
}
const envFile = (sid, o = {}) => E.control(sid, "final-report-env.json", { PR_NUMBER: "7", PR_TITLE: "demo", MERGE_SHA: "abc", BRANCH: X.repo.branch, NOTES_BACKUP_PATH: "", SIBLING_REPOS_JSON: "[]", ...o });
// removed(over, env): as backedUp, and the worktree is really removed by the printed command.
function removed(over = {}, env = {}) {
  const { sid } = backedUp(over);
  envFile(sid, env);
  E.W.git(X.repo.main, "worktree", "remove", "--force", X.repo.wt);
  return { sid, main: { cwd: X.repo.main }, r: call("remove", sid, { result: "removed", cwd: X.repo.main }) };
}

// expectBackup(r, mode, dirExpand): exactly one backup pass over the linked worktree.
function expectBackup(r, mode, dirExpand) {
  const payload = { mode, worktree_path: H.norm(X.repo.wt), branch: X.repo.branch, docker_check: true, dir_expand: dirExpand, artifact_dir: artifactDir };
  assert.deepStrictEqual(dispatched(r), [{ worker: "worktree-backup", main: H.norm(X.repo.main), payload }], r.show);
}
// docs(main, cwd, pr, sha): the docs entry of one repository.
const docs = (main, cwd, pr, sha) => ({
  worker: "doc-append", main: H.norm(main),
  payload: { mode: "compose", notes_path: H.norm(NOTES), branch: X.repo.branch, pr_number: pr, merge_commit: sha, pr_title: "demo", closes_issues_count: 1, cwd: H.norm(cwd), artifact_dir: artifactDir },
});
// runCapture(r): runs the printed WE-8 command and returns what reached capture-env.sh.
function runCapture(r) {
  const printed = r.runs.filter((c) => c.includes("capture-env.sh"));
  assert.strictEqual(printed.length, 1, r.show);
  const before = E.calls(CAPTURE).length;
  E.W.runPrinted(printed[0], { root: E.root });
  const [got, ...more] = E.calls(CAPTURE).slice(before);
  assert.ok(got && more.length === 0, r.show);
  return { argv: got.argv.map(H.norm), env: got.env };
}

module.exports = {
  E, X, H, S, step, BASE, ABORTED, NO_GH, NOTES, CAPTURE, PASS, PRUNE, ORPHAN, BRANCH, SAFE_BRANCH, PULL, END, TAIL, DOCS_TAIL, ABORT_TAIL,
  captured, toRemove, fresh, call, begin, backedUp, envFile, removed, dispatched, flow, expectList, expectBackup, docs, runCapture,
};
