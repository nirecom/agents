"use strict";
// bin/lib/audit-test-debt/pr.js — publishes the test debt audit (#2488): one commit on origin's base branch,
// pushed to audit-test-debt/<node> with an explicit lease (never to the base branch), carrying the trailers
// Audit-Head / Audit-Complete / Audit-Not-Run. A ledger equal to the base's becomes a marker-only commit;
// an open PR's or unmerged branch's own change (its branch delta) is kept under every push; a lease rejection is retried on a
// rebuilt ledger up to PUBLISH_RETRIES times. A PR is opened through the forge, an open one reused.
const fs = require("node:fs");
const path = require("node:path");
const ledgerLib = require("../test-debt-ledger");
const { branchDelta, applyDelta, ledgerDiff } = require("./update");

const PUBLISH_RETRIES = 3;
const branchOf = (node) => `audit-test-debt/${node}`;
const titleOf = (node) => `test debt ledger: audit of test compute node ${node}`;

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

// ledgerAt(git, cwd, rev, rel) — the ledger entries at rev ([] when rev has no ledger file).
function ledgerAt(git, cwd, rev, rel) {
  const r = git(["show", `${rev}:${rel}`], { cwd });
  return r.status === 0 ? ledgerLib.parse(r.stdout) : [];
}

const openPr = (forge, dir, branch) => (forge && typeof forge.openPullRequestForBranch === "function"
  ? forge.openPullRequestForBranch(dir, branch) : null);

// A push the lease refused (the branch moved): `! [rejected]`. A hook's `[remote rejected]` or a network
// error is not a lease rejection and is never retried.
const LEASE_REJECTED_RE = /^\s*!\s*\[rejected\]/m;

// attempt(...) -> {pushed, rejected, open, same, diff}: one rebuild of the ledger on the latest base (with
// the open PR's branch delta) and one leased push of its commit.
function attempt({ checkoutDir, node, base, ledgerRel, head, complete, notRun, nextOf, forge, git }) {
  const branch = branchOf(node);
  const lease = remoteSha(git, checkoutDir, branch);
  must(git, ["fetch", "-q", "--prune", "origin"], checkoutDir);
  const baseRef = `refs/remotes/origin/${base}`;
  const baseLedger = ledgerAt(git, checkoutDir, baseRef, ledgerRel);
  const open = lease ? openPr(forge, checkoutDir, branch) : null;
  // An unmerged branch keeps its delta even with no open PR (a forge that could not open one): a later
  // partial audit must not drop the rows it did not observe this time.
  const unmerged = lease !== "" && git(["merge-base", "--is-ancestor", lease, baseRef], { cwd: checkoutDir }).status !== 0;
  let latest = baseLedger;
  if (open || unmerged) {
    const mb = git(["merge-base", lease, baseRef], { cwd: checkoutDir });
    if (mb.status !== 0) throw new Error(`audit-test-debt: no merge-base of ${branch} and ${base}; the branch's change cannot be kept`);
    latest = applyDelta(baseLedger, branchDelta({ mergeBase: ledgerAt(git, checkoutDir, mb.stdout.trim(), ledgerRel),
      tip: ledgerAt(git, checkoutDir, lease, ledgerRel) }));
  }
  const entries = nextOf(latest);
  const diff = ledgerDiff(baseLedger, entries);
  must(git, ["checkout", "-q", "-f", "--detach", baseRef], checkoutDir);
  fs.writeFileSync(path.join(checkoutDir, ledgerRel), ledgerLib.serialize(entries));
  must(git, ["add", "--", ledgerRel], checkoutDir);
  const same = git(["diff", "--cached", "--quiet", "--", ledgerRel], { cwd: checkoutDir }).status === 0;
  const trailers = `Audit-Head: ${head}\nAudit-Complete: ${complete ? "yes" : "no"}\nAudit-Not-Run: ${notRun}`;
  const msg = ["-m", titleOf(node), "-m", trailers];
  must(git, same ? ["commit", "-q", "--allow-empty"].concat(msg) : ["commit", "-q"].concat(msg, ["--", ledgerRel]), checkoutDir);
  const push = git(["push", "-q", `--force-with-lease=${branch}:${lease}`, "origin", `HEAD:refs/heads/${branch}`], { cwd: checkoutDir });
  if (push.status === 0) return { pushed: true, open, same, diff };
  if (LEASE_REJECTED_RE.test(String(push.stderr))) return { pushed: false, rejected: true, diff };
  throw new Error(`audit-test-debt: git push failed: ${String(push.stderr).trim().split(/\r?\n/)[0] || ""}`);
}

// publishAudit({checkoutDir, node, base, ledgerRel, head, complete, notRun, nextOf, forge, git}) ->
// {action, message, pr, pushed, diff}; nextOf(latest entries) gives the entries to write.
// action: marker (marker-only, no PR) | reused | created | no-pr-means | conflict (retries used up).
function publishAudit(o) {
  const branch = branchOf(o.node);
  let r;
  for (let i = 0; i <= PUBLISH_RETRIES; i++) {
    r = attempt(o);
    if (r.pushed) break;
  }
  if (!r.pushed) {
    return { action: "conflict", pushed: false, pr: null, diff: r.diff,
      message: `${branch} moved under ${PUBLISH_RETRIES} retries; nothing published — run the audit again` };
  }
  const done = (action, message, pr) => ({ action, message, pr, pushed: true, diff: r.diff });
  if (r.open) return done("reused", `pushed ${branch}; open PR #${r.open.number} updated`, r.open);
  if (r.same) return done("marker", `pushed ${branch}: audit marker only, the ledger equals ${o.base}`, null);
  const created = o.forge && typeof o.forge.createPullRequest === "function"
    ? o.forge.createPullRequest(o.checkoutDir, { branch, base: o.base, title: titleOf(o.node),
      body: `The test debt audit of test compute node ${o.node} updated ${o.ledgerRel}.` }) : null;
  if (created) return done("created", `pushed ${branch}; opened PR #${created.number}`, created);
  return done("no-pr-means", `pushed ${branch}; no PR creation means for this forge — open the PR by hand`, null);
}

// readAuditMarker({git, cwd, node}) -> {head, complete, notRun} from the trailers of the tip of
// origin/audit-test-debt/<node> as last fetched, or null (no branch, or a tip without the trailers).
function readAuditMarker({ git, cwd, node }) {
  const ref = `refs/remotes/origin/${branchOf(node)}`;
  if (git(["rev-parse", "-q", "--verify", `${ref}^{commit}`], { cwd }).status !== 0) return null;
  const r = git(["log", "-1", "--format=%(trailers:only,unfold)", ref, "--"], { cwd });
  if (r.status !== 0) return null;
  const t = {};
  for (const l of r.stdout.split(/\r?\n/)) {
    const m = /^(Audit-Head|Audit-Complete|Audit-Not-Run):\s*(\S+)\s*$/.exec(l);
    if (m) t[m[1]] = m[2];
  }
  if (!/^[0-9a-f]{40,64}$/.test(t["Audit-Head"] || "") || !/^(yes|no)$/.test(t["Audit-Complete"] || "")) return null;
  const n = /^\d+$/.test(t["Audit-Not-Run"] || "") ? Number(t["Audit-Not-Run"]) : null;
  return { head: t["Audit-Head"], complete: t["Audit-Complete"] === "yes", notRun: n };
}

// publish({checkoutDir, node, base, ledgerRel, ledgerText, changed, forge, git}) -> {action, message, pr}.
// The ledger-only publish without trailers; action: none | no-pr-means | reused | created.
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
  must(git, ["commit", "-q", "-m", titleOf(node), "--", ledgerRel], checkoutDir);
  must(git, ["push", "-q", `--force-with-lease=${branch}:${lease}`, "origin", `HEAD:refs/heads/${branch}`], checkoutDir);
  const open = openPr(forge, checkoutDir, branch);
  if (open) return { action: "reused", message: `pushed ${branch}; open PR #${open.number} updated`, pr: open };
  const body = `The test debt audit of test compute node ${node} updated ${ledgerRel}.`;
  const created = forge && typeof forge.createPullRequest === "function"
    ? forge.createPullRequest(checkoutDir, { branch, base, title: titleOf(node), body }) : null;
  if (created) return { action: "created", message: `pushed ${branch}; opened PR #${created.number}`, pr: created };
  return { action: "no-pr-means", message: `pushed ${branch}; no PR creation means for this forge — open the PR by hand`, pr: null };
}

module.exports = { publishAudit, readAuditMarker, publish, branchOf, PUBLISH_RETRIES };
