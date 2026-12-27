"use strict";
// Checks a stored candidate against today's GitHub and checkout, before it is shown and again before
// it is executed (#2708). Whatever cannot be confirmed is never `ok`.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { buildComment } = require("./approval-view");
const { readsCheckout, gatherEvidence, readMergeTarget, planRewrite, runTest } = require("./evidence-lookup");
const { exclusionOf, checkWip } = require("./exclusions");
const { fetchIssues, fingerprintIssue, issueHasUserBlock, childrenState, fetchParents } = require("./issue-snapshot");
const { loadHistory } = require("./moved-paths");
const { withDefaults } = require("./sweep-io");

const CLOSING = new Set(["completed", "cancelled", "migrated"]);
const CLOSE_ACTIONS = path.join(__dirname, "close-actions.sh").replace(/\\/g, "/");
const GUARD_POST = 'source "$1" && shift && guard_post "$@"';

// What must be equal in the stored evidence and in today's. Times are left out: they never change
// while the state or the hash stays the same.
const COMPARED = {
  prs: (r) => [r.number, r.state],
  issues: (r) => [r.number, r.state],
  commits: (r) => [r.sha],
  files: (r) => [r.path, r.line, r.hash],
  tests: (r) => [r.path, r.hash],
  paths: (r) => [r.path, r.state, r.target],
};
const sameRows = (kind, a, b) => JSON.stringify((a || []).map(COMPARED[kind])) === JSON.stringify((b || []).map(COMPARED[kind]));

function staleIssue({ number, fingerprint }, issue, { repo, repoRoot, exclusions }, io) {
  if (issue.state !== "OPEN") return "issue-closed";
  if (fingerprintIssue(issue) !== fingerprint) return "issue-changed";
  if (!exclusions.ok) return "check-failed";
  if (exclusionOf(issue, exclusions, io)) return "excluded";
  const wip = checkWip([number], { repo, repoRoot, boardAvailable: exclusions.boardAvailable }, io).get(number);
  if (wip) return wip.kind === "check-failed" ? "check-failed" : "excluded";
  return "";
}

// Closing a parent whose children are still open would hide their work.
function staleChildren({ number, category, operation }, { repo }, io) {
  if (!CLOSING.has(operation)) return "";
  const state = childrenState(number, { repo }, io);
  if (state === "failed") return "check-failed";
  return state === "all-closed" || (state === "none" && category !== "tier-1") ? "" : "children-open";
}

function staleEvidence({ category, evidence, merge_into: mergeInto }, { repo, repoRoot, history }, io) {
  const claims = {
    prs: (evidence.prs || []).map((p) => p.number),
    issues: (evidence.issues || []).map((i) => i.number),
    commits: (evidence.commits || []).map((c) => c.sha),
    files: evidence.files || [],
    tests: (evidence.tests || []).map((t) => t.path),
    paths: category === "6" ? [] : (evidence.paths || []).map((p) => p.path),
  };
  const today = gatherEvidence(claims, { repo, repoRoot, history }, io);
  if (today.reason === "lookup-failed") return "check-failed";
  if (today.reason === "path-not-gone") return "path-changed";
  const kinds = Object.keys(COMPARED).filter((kind) => kind !== "paths" || category !== "6");
  if (today.reason !== "" || !kinds.every((kind) => sameRows(kind, evidence[kind], today.evidence[kind]))) return "evidence-changed";

  if (!mergeInto) return "";
  const target = readMergeTarget(mergeInto.number, { repo }, io);
  if (target.reason === "lookup-failed") return "check-failed";
  return target.reason === "" && target.hash === mergeInto.hash ? "" : "merge-target-changed";
}

// Asks the guard that close-actions.sh asks again before the write. The text goes through a file:
// it can hold anything, and a command line would show it.
function guardAccepts(number, { comment, title, body }, { repo, repoRoot }, io) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sweep-guard-"));
  const put = (name, text) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `${text}\n`);
    return file.replace(/\\/g, "/");
  };
  try {
    const args = comment === null ? ["edit", put("body.md", body), put("title.txt", title)] : ["comment-create", put("comment.md", comment)];
    const r = withDefaults(io).run("bash", ["-c", GUARD_POST, "guard-post", CLOSE_ACTIONS, String(number), ...args], {
      cwd: toWindowsPath(repoRoot), env: { GH_REPO: repo },
    });
    return !r.error && r.status === 0;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// recheckCandidate(candidate, {repo, repoRoot, phase:"present"|"execute", checkout, exclusions}, io)
// -> {result:"ok"|"not-current-main"|"stale"|"display-only", reason, parent, post, userBlock}. parent
// is the fetchParents row, post = {comment, title, body, remaining} is what would be sent; both are
// null when the check ended before them. phase "execute" also runs the tests in the evidence.
function recheckCandidate(candidate, { repo, repoRoot, phase, checkout, exclusions }, io) {
  const { number, category, evidence } = candidate;
  const out = { parent: null, post: null, userBlock: false };
  const verdict = (result, reason) => ({ result, reason, ...out });
  const offMain = readsCheckout(candidate) && !checkout.ok;

  const read = fetchIssues([number], { repo }, io).get(number);
  if (read.ok) out.userBlock = issueHasUserBlock(read.issue);
  if (offMain) return verdict("not-current-main", "not-current-main");
  if (!read.ok) return verdict("stale", "check-failed");
  const { issue } = read;

  const needsHistory = category === "6" || (evidence.paths || []).length > 0;
  const history = needsHistory ? loadHistory({ repoRoot }, io) : null;
  const stale = staleIssue(candidate, issue, { repo, repoRoot, exclusions }, io)
    || staleChildren(candidate, { repo }, io)
    || staleEvidence(candidate, { repo, repoRoot, history }, io);
  if (stale !== "") return verdict("stale", stale);

  const rewrite = category === "6" ? planRewrite(issue, history) : null;
  if (rewrite && (rewrite.paths.length === 0 || !sameRows("paths", evidence.paths, rewrite.paths))) return verdict("stale", "path-changed");
  out.post = rewrite
    ? { comment: null, title: rewrite.title, body: rewrite.body, remaining: rewrite.remaining }
    : { comment: buildComment(candidate), title: null, body: null, remaining: [] };

  out.parent = fetchParents([number], { repo }, io).get(number);
  if (!out.parent.ok) return verdict("stale", "check-failed");
  const tests = phase === "execute" ? evidence.tests || [] : [];
  if (tests.some((t) => runTest(t.path, { repoRoot, number }, io) !== "pass")) return verdict("stale", "test-not-pass");

  if (candidate.confidence !== "high") return verdict("display-only", "confidence-medium");
  if (rewrite && out.userBlock) return verdict("display-only", "user-block");
  if (!guardAccepts(number, out.post, { repo, repoRoot }, io)) return verdict("display-only", "guard-refused");
  return verdict("ok", "");
}

module.exports = { recheckCandidate, readsCheckout };
