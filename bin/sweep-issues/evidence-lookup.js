"use strict";
// Looks up the evidence of a survey result or a stored candidate on GitHub and in the checkout, for
// verify-evidence.js and recheck.js (#2708). The claims were written by a subagent that read issue
// text anyone can write: a value reaches git, gh or the disk only after its form was checked.

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { ghJson } = require("./gh-json");
const { fetchIssues, hashTitleBody } = require("./issue-snapshot");
const { classifyPaths } = require("./moved-paths");
const { rewriteIssue } = require("./rewrite-paths");
const { extractPaths, uniquePaths } = require("./scan-stale-paths");
const { withDefaults } = require("./sweep-io");

const CHECKOUT_CATEGORIES = new Set(["1", "2", "3", "5", "6"]);
const CHECKOUT_KINDS = ["prs", "commits", "files", "tests", "paths"];
const COMMIT_RE = /^[0-9a-f]{7,64}$/i;
const MERGE_TIME_SLACK_MS = 5000;
// No glob character, no pathspec magic and no leading dash.
const FILE_RE = /^[\w.@+][\w.@+/-]*$/;
const RUNNER = path.join(__dirname, "run-evidence-test.sh").replace(/\\/g, "/");

const isNumber = (n) => Number.isInteger(n) && n > 0;
const slash = (dir) => toWindowsPath(dir).replace(/\\/g, "/");
const git = (args, { repoRoot }, io) => withDefaults(io).run("git", ["-C", toWindowsPath(repoRoot), ...args]);

// readsCheckout(result or candidate) -> whether its evidence holds only on the current main
function readsCheckout({ category, evidence }) {
  if (category === "tier-1") return false;
  return CHECKOUT_CATEGORIES.has(category) || CHECKOUT_KINDS.some((kind) => (evidence[kind] || []).length > 0);
}

// "" when `sha` is part of the checked out history, else the reason.
function notOnMain(sha, reason, ctx, io) {
  const r = git(["merge-base", "--is-ancestor", sha, "HEAD"], ctx, io);
  if (r.error) return "lookup-failed";
  return r.status === 0 ? "" : reason;
}

// GitHub keeps the oid of the merge even after the history of main was rewritten, where the same change
// has another sha. The number alone also names a PR merged elsewhere, so the merge time must agree too.
function notMergedOnMain({ number, mergedAt, mergeCommit }, ctx, io) {
  const reason = mergeCommit ? notOnMain(mergeCommit.oid, "pr-not-on-main", ctx, io) : "pr-not-on-main";
  if (reason !== "pr-not-on-main") return reason;
  const suffix = `(#${number})`;
  const r = git(["log", "--fixed-strings", `--grep=${suffix}`, "--format=%ct%x09%s", "HEAD", "--"], ctx, io);
  if (r.error || r.status !== 0) return "lookup-failed";
  const mergedMs = Date.parse(mergedAt);
  const matches = r.stdout.split("\n").filter((line) => {
    const [seconds, ...subject] = line.split("\t");
    return subject.join("\t").endsWith(suffix) && Math.abs(Number(seconds) * 1000 - mergedMs) <= MERGE_TIME_SLACK_MS;
  });
  return matches.length === 1 ? "" : reason;
}

function readPr(number, ctx, io) {
  const unread = (reason) => ({ row: { number, state: "", at: null }, reason });
  if (!isNumber(number)) return unread("pr-not-merged");
  const read = ghJson(["pr", "view", String(number), "--repo", ctx.repo, "--json", "number,state,mergedAt,mergeCommit"], io);
  if (!read.ok) return unread(read.reason === "not-found" ? "pr-not-merged" : "lookup-failed");
  const { state, mergedAt, mergeCommit } = read.value;
  const row = { number, state, at: mergedAt || null };
  if (state !== "MERGED") return { row, reason: "pr-not-merged" };
  return { row, reason: notMergedOnMain({ number, mergedAt, mergeCommit }, ctx, io) };
}

function readIssue(number, ctx, io) {
  const unread = (reason) => ({ row: { number, state: "", at: null }, reason });
  if (!isNumber(number)) return unread("issue-not-found");
  const read = fetchIssues([number], ctx, io).get(number);
  if (!read.ok) return unread(read.reason === "not-found" ? "issue-not-found" : "lookup-failed");
  return { row: { number, state: read.issue.state, at: read.closedAt }, reason: "" };
}

function readCommit(sha, ctx, io) {
  const unread = (reason) => ({ row: { sha: String(sha), at: null }, reason });
  if (!COMMIT_RE.test(sha)) return unread("commit-not-found");
  const r = git(["log", "-1", "--format=%H%x09%cI", sha, "--"], ctx, io);
  if (r.error) return unread("lookup-failed");
  if (r.status !== 0) return unread("commit-not-found");
  const [full, at] = r.stdout.trim().split("\t");
  return { row: { sha: full, at }, reason: notOnMain(full, "commit-not-on-main", ctx, io) };
}

// readTracked(file) -> {content: Buffer | null, reason}
function readTracked(file, ctx, io) {
  const refused = (reason) => ({ content: null, reason });
  if (String(file).split(/[\\/]/).includes("..") || path.isAbsolute(String(file))) return refused("outside-repo-root");
  if (!FILE_RE.test(file)) return refused("file-not-tracked");
  const root = toWindowsPath(ctx.repoRoot);
  let real;
  try {
    real = fs.realpathSync(path.join(root, file));
  } catch {
    return refused("file-not-tracked");
  }
  const inside = path.relative(fs.realpathSync(root), real);
  if (inside.startsWith("..") || path.isAbsolute(inside)) return refused("outside-repo-root");
  const listed = git(["ls-files", "-z", "--", file], ctx, io);
  if (listed.error || listed.status !== 0) return refused("lookup-failed");
  if (!listed.stdout.split("\0").includes(file) || !fs.statSync(real).isFile()) return refused("file-not-tracked");
  return { content: fs.readFileSync(real), reason: "" };
}

const hashOf = (content) => (content === null ? "" : createHash("sha256").update(content).digest("hex"));

function lineCount(content) {
  const lines = content.toString("utf8").split("\n");
  return lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
}

function readFile({ path: file, line }, ctx, io) {
  const { content, reason } = readTracked(file, ctx, io);
  const outOfRange = content !== null && !(Number.isInteger(line) && line >= 1 && line <= lineCount(content));
  return { row: { path: file, line, hash: hashOf(content) }, reason: outOfRange ? "line-out-of-range" : reason };
}

function readTest(file, ctx, io) {
  const { content, reason } = readTracked(file, ctx, io);
  return { row: { path: file, hash: hashOf(content) }, reason };
}

// The only claim about a path outside category 6 is that it is gone.
function readGonePath(file, { history }) {
  const { state, target } = classifyPaths([file], history).get(file);
  return { row: { path: file, state, target }, reason: state === "gone" ? "" : "path-not-gone" };
}

// gatherEvidence(claims, {repo, repoRoot, history}, io) -> {evidence, reason}. claims = {prs:[N],
// issues:[N], commits:[sha], files:[{path, line}], tests:[path], paths:[path]}. `reason` is the
// first one that failed; a failed item keeps its row, so that a later recheck still asks for it.
function gatherEvidence(claims, ctx, io) {
  const reads = {
    prs: claims.prs.map((n) => readPr(n, ctx, io)),
    issues: claims.issues.map((n) => readIssue(n, ctx, io)),
    commits: claims.commits.map((sha) => readCommit(sha, ctx, io)),
    files: claims.files.map((f) => readFile(f, ctx, io)),
    tests: claims.tests.map((t) => readTest(t, ctx, io)),
    paths: claims.paths.map((p) => readGonePath(p, ctx)),
  };
  const evidence = Object.fromEntries(Object.entries(reads).map(([kind, rows]) => [kind, rows.map((r) => r.row)]));
  const failed = Object.values(reads).flat().find((r) => r.reason !== "");
  return { evidence, reason: failed ? failed.reason : "" };
}

// readMergeTarget(number, {repo}, io) -> {hash, reason}
function readMergeTarget(number, { repo }, io) {
  if (!isNumber(number)) return { hash: "", reason: "issue-not-found" };
  const read = fetchIssues([number], { repo }, io).get(number);
  if (!read.ok) return { hash: "", reason: read.reason === "not-found" ? "issue-not-found" : "lookup-failed" };
  return { hash: hashTitleBody(read.issue), reason: read.issue.state === "OPEN" ? "" : "merge-target-closed" };
}

// planRewrite(issue, history) -> {paths:[{path, state:"moved", target}], title, body, remaining}
function planRewrite(issue, history) {
  const moves = classifyPaths(uniquePaths(extractPaths(issue)), history);
  const { title, body, changed, remaining } = rewriteIssue(issue, moves);
  const targets = new Map(changed.map((c) => [c.path, c.target]));
  return { paths: [...targets].map(([from, target]) => ({ path: from, state: "moved", target })), title, body, remaining };
}

// runTest(file, {repoRoot, number}, io) -> "pass" | "not-runnable" | "not-pass" | "error". Not
// runnable: refused by the runner, or only a SKIP stands between the test and a pass.
function runTest(file, { repoRoot, number }, io) {
  const r = withDefaults(io).run("bash", [RUNNER, "--test", file, "--repo-root", slash(repoRoot), "--issue", String(number)]);
  const line = r.error ? null : /^EVIDENCE-TEST: .* result=(\S+) exit=(\S+) pass=\d+ fail=(\d+) skip=(\d+)\s*$/m.exec(r.stdout);
  if (!line) return "error";
  const [, result, exit, fail, skip] = line;
  if (result === "pass") return "pass";
  return result === "refused" || (exit === "0" && fail === "0" && skip !== "0") ? "not-runnable" : "not-pass";
}

module.exports = { readsCheckout, gatherEvidence, readMergeTarget, planRewrite, runTest };
