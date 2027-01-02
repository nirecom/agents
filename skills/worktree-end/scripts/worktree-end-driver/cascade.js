"use strict";
// What /worktree-end prints once the removal of the worktree was tried (#3331). The branch deletion is printed
// only after git no longer lists the worktree; a leftover is left to /sweep-worktrees.

const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");
const R = require("../../../../bin/lib/skill-driver/release");
const { printedDispatch } = require("../../../../bin/lib/skill-driver/worker-payload");
const { releasePartsOf, totalParts, issueLinkMode } = require("../../../../hooks/workflow-state/release-parts");

const { step, run, cont, tool, q, need } = F;
const SCRIPTS = "skills/worktree-end/scripts";
const MARKER = "hooks/lib/worktree-cleanup-marker.js";
const ORPHAN = "hooks/cleanup-orphan-dir.js";
const TOKEN = "WORKTREE_END_SKILL=1";

function norm(p) {
  const full = path.resolve(p).replace(/\\/g, "/");
  return process.platform === "win32" ? full.toLowerCase() : full;
}
const samePath = (a, b) => norm(a) === norm(b);

// worktrees(dir) -> the registered work trees of the repository, the main one first.
const worktrees = (dir) => F.linesOf(R.git(["worktree", "list", "--porcelain"], dir)).filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9));
const registered = (s) => worktrees(s.main).some((w) => samePath(w, s.wt));

function phaseIs(c, phases, why) {
  const s = c.load();
  need(phases.includes(s.phase), `${why}; begin again at --at start`);
  return s;
}

const deleteBranch = (s) => (s.abort
  ? [cont(tool(`${SCRIPTS}/abort-branch.sh`, "--delete-branch", s.branch, "--main", s.main)),
    step("Tell the user of an unmerged branch it kept, and never force its deletion.")]
  : cont(`${TOKEN} git -C ${q(s.main)} branch -D ${q(s.branch)}`));

function siblingsOf(env) {
  if (!env.SIBLING_REPOS_JSON) return [];
  const list = F.parseInput(env.SIBLING_REPOS_JSON, "SIBLING_REPOS_JSON");
  need(Array.isArray(list), "SIBLING_REPOS_JSON holds no list");
  return list.filter((e) => F.isObject(e) && e.pr_number && e.merge_sha && e.worktree_path);
}

// documents(c, s) -> one doc-append dispatch for the repository and for each sibling repository with a merged PR.
// With release parts the repository gets the changelog only, until the last one writes one history entry per issue.
function documents(c, s) {
  if (s.abort) return [];
  const env = R.controlJson(s.sid, "final-report-env.json");
  if (!env) return step("Tell the user that final-report-env.json is missing, so docs/history.md and CHANGELOG.md got no entry.");
  const count = R.issues(c).length;
  const state = R.partsState(c);
  const split = count > 0 && totalParts(state) > 0;
  const refs = split && issueLinkMode(state) === "refs";
  const own = split && !refs ? R.partsDispatches(c, releasePartsOf(state), s.main) : [];
  if (!env.NOTES_BACKUP_PATH && own.length === 0) return [];
  const targets = env.NOTES_BACKUP_PATH ? [
    ...(own.length ? [] : [{ worktree_path: s.main, pr_number: env.PR_NUMBER, merge_sha: env.MERGE_SHA, ...(refs ? { extra: { changelog_only: true } } : {}) }]),
    ...siblingsOf(env),
  ] : [];
  const dispatches = targets.map((t, i) => printedDispatch(c, "doc-append", ({ plansDir }) => ({
    mode: "compose", notes_path: env.NOTES_BACKUP_PATH, branch: s.branch, pr_number: String(t.pr_number || ""), merge_commit: t.merge_sha || "",
    pr_title: env.PR_TITLE || "", closes_issues_count: count, cwd: t.worktree_path, artifact_dir: plansDir, ...t.extra,
  }), { dir: t.worktree_path, offset: own.length + i, soft: true }));
  return [own, dispatches, step("When one ends failed, show its summary and artifact_path and go on; bin/compose-doc-append-entry writes the entry later.")];
}

const finish = (c, s) => [
  documents(c, s),
  cont(tool("bin/review-baseline", "clear", "--session", c.sid, "--repo", s.main)),
  cont(tool(MARKER, "delete", s.sid)),
  run(tool(R.NEXT_STEP, "--advance", { "--step": "cleanup", "--complete": true, "--next": !s.abort })),
  s.abort
    ? [run(tool(R.NEXT_STEP, "--session", c.sid)), step("It must answer ACTION=done with REASON=workflow-aborted; report anything else.")]
    : step("Follow the ACTION that next-step prints."),
];

const update = (s) => [cont(`git -C ${q(s.main)} fetch --prune origin`), run(`git -C ${q(s.main)} pull --ff-only`)];
const ifPullFails = (c) => `When the pull fails: ${c.then("pull", "--result failed", "run").text}`;

// tail(c, s, before, hint): the pull and all that follows it.
function tail(c, s, before, hint = "") {
  const body = [before, update(s), finish(c, s)];
  c.save({ ...s, phase: "tail" });
  return c.answer("run", body, { hint: [hint, ifPullFails(c)].filter(Boolean).join(" ") });
}

function remove(c) {
  const s = phaseIs(c, ["remove"], "no removal was printed");
  const prune = cont(`git -C ${q(s.main)} worktree prune`);
  if (c.result === "failed" || registered(s)) {
    c.save({ ...s, phase: "leftover" });
    return c.answer("run", [prune, run(tool(ORPHAN, "--force-if-not-registered", "--expect-main-root", s.main, s.wt)), c.then("leftover", "--result removed")],
      { hint: `When it refuses: ${c.then("leftover", "--result refused", "run").text}` });
  }
  return tail(c, { ...s, gone: true }, [prune, run(tool(ORPHAN, "--repo", s.main, path.dirname(s.wt).replace(/\\/g, "/"))), deleteBranch(s)],
    `When cleanup-orphan-dir refuses: ${c.then("orphan", "--result not-empty", "run").text}`);
}

function leftover(c) {
  const s = phaseIs(c, ["leftover"], "no leftover was handled");
  if (c.result === "removed" && !registered(s)) return tail(c, { ...s, gone: true, forced: true }, deleteBranch(s));
  return tail(c, { ...s, gone: false, forced: true }, step("Warn the user that the worktree is left over, with its branch; /sweep-worktrees reclaims it later."));
}

function orphan(c) {
  const s = phaseIs(c, ["tail"], "no orphan directory was handled");
  const force = !s.forced && cont(tool(ORPHAN, "--repo", s.main, "--force-if-not-registered", path.dirname(s.wt).replace(/\\/g, "/")));
  return tail(c, { ...s, forced: true }, [force, s.gone && deleteBranch(s)]);
}

function pull(c) {
  const s = phaseIs(c, ["tail"], "no pull was printed");
  const stashed = !s.pulled && [
    run(`${TOKEN} git -C ${q(s.main)} stash push`),
    cont(`git -C ${q(s.main)} pull --ff-only`),
    step("When stash push had no local changes to save, leave out the stash pop below: it would take another entry."),
    cont(`${TOKEN} git -C ${q(s.main)} stash pop`),
  ];
  const body = [stashed, step("Tell the user of a pull or a stash pop that failed."), finish(c, s)];
  c.save({ ...s, pulled: true });
  return c.answer("run", body, { hint: stashed ? `When stash push fails: ${c.then("pull", "--result failed", "run").text}` : "" });
}

const points = {
  remove: { results: ["removed", "failed"], run: remove },
  leftover: { results: ["removed", "refused"], run: leftover },
  orphan: { results: ["not-empty"], run: orphan },
  pull: { results: ["failed"], run: pull },
};

module.exports = { SCRIPTS, MARKER, samePath, worktrees, phaseIs, points };
