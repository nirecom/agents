"use strict";
// bin/lib/audit-test-debt/pr.js — publishes a changed test debt ledger (#2488): one ledger-only commit
// on origin's base branch, pushed to audit-test-debt/<node> with an explicit lease (never to the base
// branch), then a PR through the forge — an open PR for the branch is reused, never duplicated.
const fs = require("node:fs");
const path = require("node:path");

const branchOf = (node) => `audit-test-debt/${node}`;

function must(git, args, cwd) {
  const r = git(args, { cwd });
  if (r.status !== 0) throw new Error(`audit-test-debt: git ${args[0]} failed: ${String(r.stderr).trim().split(/\r?\n/)[0] || ""}`);
  return r.stdout.trim();
}

// remoteSha(git, cwd, branch) — the branch's sha on origin, or "" when origin has no such branch.
function remoteSha(git, cwd, branch) {
  const out = must(git, ["ls-remote", "origin", `refs/heads/${branch}`], cwd);
  return out === "" ? "" : out.split(/\s+/)[0];
}

// publish({checkoutDir, node, base, ledgerRel, ledgerText, changed, forge, git}) -> {action, message, pr}.
// action: none (no ledger change) | no-pr-means (pushed, the forge cannot open a PR) | reused | created.
function publish({ checkoutDir, node, base, ledgerRel, ledgerText, changed, forge, git }) {
  if (!changed) return { action: "none", message: "test debt ledger unchanged; nothing to publish", pr: null };
  const branch = branchOf(node);
  must(git, ["fetch", "-q", "origin", base], checkoutDir);
  const lease = remoteSha(git, checkoutDir, branch);
  must(git, ["checkout", "-q", "-f", "--detach", `refs/remotes/origin/${base}`], checkoutDir);
  fs.writeFileSync(path.join(checkoutDir, ledgerRel), ledgerText);
  must(git, ["add", "--", ledgerRel], checkoutDir);
  if (git(["diff", "--cached", "--quiet", "--", ledgerRel], { cwd: checkoutDir }).status === 0) {
    return { action: "none", message: `test debt ledger equals ${base}; nothing to publish`, pr: null };
  }
  const title = `test debt ledger: audit of test compute node ${node}`;
  must(git, ["commit", "-q", "-m", title, "--", ledgerRel], checkoutDir);
  must(git, ["push", "-q", `--force-with-lease=${branch}:${lease}`, "origin", `HEAD:refs/heads/${branch}`], checkoutDir);
  const open = forge && typeof forge.openPullRequestForBranch === "function" ? forge.openPullRequestForBranch(checkoutDir, branch) : null;
  if (open) return { action: "reused", message: `pushed ${branch}; open PR #${open.number} updated`, pr: open };
  const body = `The test debt audit of test compute node ${node} updated ${ledgerRel}.`;
  const created = forge && typeof forge.createPullRequest === "function"
    ? forge.createPullRequest(checkoutDir, { branch, base, title, body }) : null;
  if (created) return { action: "created", message: `pushed ${branch}; opened PR #${created.number}`, pr: created };
  return { action: "no-pr-means", message: `pushed ${branch}; no PR creation means for this forge — open the PR by hand`, pr: null };
}

module.exports = { publish, branchOf };
