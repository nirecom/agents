"use strict";
// A main worktree ahead of and behind its remote (#3331): start -> [commit ->] approved. No state is kept;
// only reads the repository of the cwd. Which command needs the user: rules/ops.md "Diverged Main Worktree Recovery".
const { spawnSync } = require("node:child_process");
const { step, run, q, need, stop, blocked, oneLine } = require("./lib/core");

const ASK = "diverged-main.rewrite";
const ASK_COMMIT = "diverged-main.old-commit";

const git = (...args) => {
  const r = spawnSync("git", args, { encoding: "utf8", windowsHide: true });
  return { code: r.error ? null : r.status, out: (r.stdout || "").trim(), err: r.error ? r.error.message : oneLine(r.stderr) };
};
function read(...args) {
  const r = git(...args);
  need(r.code === 0, `git ${args[0]} failed: ${r.err || `exit ${r.code}`}`);
  return r.out;
}
function current() {
  const branch = read("symbolic-ref", "--short", "HEAD");
  const remote = `origin/${branch}`;
  read("rev-parse", "--verify", `refs/remotes/${remote}`);
  return { branch, remote };
}
const count = (range) => Number(read("rev-list", "--count", range, "--"));

const BACKUP = "Before any `git reset --hard`: run `git status --porcelain`, save non-empty output with `git stash push` or a commit, and preserve local commits with `git branch backup-<date>`.";

// rewrite(c, at, base): the remote history was rewritten; base is the last commit of it the local branch holds.
function rewrite(c, { branch, remote }, base) {
  const local = count(`${base}..refs/heads/${branch}`);
  const cmd = local === 0 ? `git reset --hard ${q(remote)}` : `git rebase --onto ${q(remote)} ${base} ${q(branch)}`;
  return c.ask(ASK, "approved", {
    question: `The history of ${remote} was rewritten; ${branch} holds ${local} local commit(s). Run \`${cmd}\`?`,
    options: ["Run it", "Do not run it"],
  }, [step("Show `git cherry` or `git range-diff` output only as supporting information: they miss a rewrite that changes trees."),
    local === 0 && step("No local commit exists. First run `git status --porcelain` and save non-empty output with `git stash push` or a commit; then `git branch backup-<date>`."),
    step(`After approval, run exactly: ${cmd}`)], "Never merge.");
}

module.exports = { points: {
  start: {
    run(c) {
      const at = current();
      const { branch, remote } = at;
      if (count(`refs/heads/${branch}..refs/remotes/${remote}`) === 0) return c.done([], `${branch} already holds every commit of ${remote}; nothing to recover.`);
      const old = `${remote}@{1}`;
      const kept = git("merge-base", "--is-ancestor", old, remote);
      if (kept.code === 0) {
        return c.done([run(`git merge --no-edit ${q(remote)}`),
          step(`Only when the merge is not wanted and no other device holds the same local commits: \`git rebase ${remote}\`, after the user approves it.`),
          step(`Last: \`git reset --hard ${remote}\`, after the user approves it; it discards local commits and all tracked changes.`), step(BACKUP)]);
      }
      if (kept.code === 1) return rewrite(c, at, old);
      need(kept.code !== null, `git merge-base failed: ${kept.err}`);
      return c.ask(ASK_COMMIT, "commit", {
        question: `The reflog does not hold the earlier commit of ${remote}. Which commit was ${remote} before its history was rewritten?`,
        options: ["Give the commit id", "Unknown"],
      });
    },
  },
  commit: {
    results: /^(?:none|[0-9a-f]{7,64})$/, resultNote: "the commit id, or none",
    run(c) {
      if (c.result === "none") stop("the commit of the remote before its rewrite is unknown; report it, never merge");
      const at = current();
      if (git("merge-base", "--is-ancestor", c.result, `refs/heads/${at.branch}`).code !== 0) blocked(`${c.result} is no commit of ${at.branch}`);
      return rewrite(c, at, c.result);
    },
  },
  approved: {
    results: ["yes", "no"], resultNote: "yes only when the user approved the command, else no",
    run(c) {
      if (c.result === "no") stop("the user did not approve the command; the branch stays as it is");
      return c.done([step("Carry out the lines shown with the question, then the command the user approved, once and unchanged."),
        step("When it fails: stop and report its output; try no other command.")]);
    },
  },
} };
