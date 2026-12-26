"use strict";
// Which open issues the sweep leaves alone: someone is working on them, or they are new (#2708).

const path = require("node:path");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");
const { ghJson } = require("./gh-json");
const { branchIssue, extractRefs } = require("./issue-refs");
const { withDefaults } = require("./sweep-io");

const RECENT_MS = 72 * 60 * 60 * 1000;
const PR_LIMIT = 1000;
const PR_FIELDS = "number,title,body,headRefName,closingIssuesReferences";

const GITHUB_ISSUES = path.resolve(__dirname, "../github-issues").replace(/\\/g, "/");
const RESOLVE_BOARD = 'source "$1" && resolve_project_for_repo --repo "$2"';

const lowerRepo = (r) => `${r.owner.login}/${r.name}`.toLowerCase();

function issuesOfPr(pr, repo) {
  const closing = pr.closingIssuesReferences
    .filter((ref) => lowerRepo(ref.repository) === repo.toLowerCase())
    .map((ref) => ref.number);
  const branch = branchIssue(pr.headRefName);
  return [...closing, ...extractRefs(pr.title, { repo }), ...extractRefs(pr.body, { repo }), ...(branch === null ? [] : [branch])];
}

function worktreeBranches(porcelain) {
  const byIssue = new Map();
  for (const [, branch] of porcelain.matchAll(/^branch refs\/heads\/(.+?)\r?$/gm)) {
    const number = branchIssue(branch);
    if (number !== null) byIssue.set(number, branch);
  }
  return byIssue;
}

// loadExclusions({repo, repoRoot}, io) -> {ok, reason, boardAvailable, worktrees, prs}. A list that
// failed or was cut at the limit is ok:false ("worktree-list-failed" | "pr-list-failed" |
// "pr-list-limit"): the caller must stop rather than sweep an issue someone is working on.
function loadExclusions({ repo, repoRoot }, io) {
  const { run } = withDefaults(io);
  const root = toWindowsPath(repoRoot);
  const failed = (reason) => ({ ok: false, reason, boardAvailable: false, worktrees: new Map(), prs: new Map() });

  const trees = run("git", ["-C", root, "worktree", "list", "--porcelain"]);
  if (trees.error || trees.status !== 0) return failed("worktree-list-failed");

  const args = ["pr", "list", "--repo", repo, "--state", "open", "--limit", String(PR_LIMIT), "--json", PR_FIELDS];
  const list = ghJson(args, io);
  if (!list.ok) return failed("pr-list-failed");
  if (list.value.length >= PR_LIMIT) return failed("pr-list-limit");
  const prs = new Map();
  for (const pr of list.value) {
    for (const number of issuesOfPr(pr, repo)) if (!prs.has(number)) prs.set(number, `#${pr.number}`);
  }

  const board = run("bash", ["-c", RESOLVE_BOARD, "resolve-project", `${GITHUB_ISSUES}/lib/resolve-project.sh`, repo], { cwd: root });
  return { ok: true, reason: "", boardAvailable: !board.error && board.status === 0, worktrees: worktreeBranches(trees.stdout), prs };
}

// exclusionOf(issue, loaded, io) -> null | {kind:"worktree"|"open-pr"|"recent", cause}
function exclusionOf(issue, loaded, io) {
  if (loaded.worktrees.has(issue.number)) return { kind: "worktree", cause: loaded.worktrees.get(issue.number) };
  if (loaded.prs.has(issue.number)) return { kind: "open-pr", cause: loaded.prs.get(issue.number) };
  const age = withDefaults(io).now() - Date.parse(issue.createdAt);
  return age <= RECENT_MS ? { kind: "recent", cause: issue.createdAt } : null;
}

function wipOf(number, { repo, repoRoot }, io) {
  const r = withDefaults(io).run("bash", [`${GITHUB_ISSUES}/wip-state.sh`, "check", String(number), "--repo", repo], { cwd: repoRoot });
  const state = !r.error && r.status === 0 ? r.stdout.trim() : "";
  if (state === "none") return null;
  if (state === "same" || state === "other") return { kind: "wip", cause: state };
  return { kind: "check-failed", cause: r.stderr.trim() || "wip-state.sh check" };
}

// checkWip(numbers, {repo, repoRoot, boardAvailable}, io) -> Map<number, null | {kind:"wip"|
// "check-failed", cause}>. Several API calls per issue: only for selected issues, never for all.
function checkWip(numbers, { repo, repoRoot, boardAvailable }, io) {
  return new Map(numbers.map((n) => [n, boardAvailable ? wipOf(n, { repo, repoRoot: toWindowsPath(repoRoot) }, io) : null]));
}

module.exports = { loadExclusions, exclusionOf, checkWip };
