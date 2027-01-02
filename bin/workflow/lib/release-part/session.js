"use strict";
// bin/workflow/lib/release-part/session.js — what the release-part commands share: the refusal, the declared
// state, git in the checkout, and the PR reads that tell "none" from "unreadable" (#2581).

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..", "..", "..", "..");
const fromRoot = (rel) => require(path.join(ROOT, rel));
const gitLib = fromRoot("bin/lib/review-baseline/git.js");
const parts = fromRoot("hooks/workflow-state/release-parts.js");
const io = fromRoot("hooks/workflow-state/state-io.js");

const ORIGIN = { provenance: "observed", origin: "release-part" };

class Refusal extends Error {}
// refuse(message, lines): nothing is recorded; `lines` still go to stdout.
function refuse(message, lines) {
  const e = new Refusal(message);
  if (lines) e.lines = lines;
  throw e;
}

function load(sid) {
  const state = io.readState(sid);
  if (!state) refuse(`session ${sid} has no state`);
  return state;
}

// declared(sid) -> {state, view}; a session without release parts is refused.
function declared(sid) {
  const state = load(sid);
  const view = parts.releasePartsOf(state);
  if (!view || (view.total < 1 && !view.ended)) refuse("the session declares no release parts; define them in the detail plan's `## Delivery plan` first");
  return { state, view };
}

const stepStatus = (state, step) => ((state.steps || {})[step] || {}).status || "pending";
const isComplete = (state, step) => stepStatus(state, step) === "complete";

// git(cwd, args, opts) -> stdout; a failing git refuses the command.
function git(cwd, args, opts = {}) {
  const r = gitLib.run(args, { cwd, ...opts });
  if (r.status !== 0) refuse(`git ${args[0]} failed: ${r.err.trim()}`);
  return r.out;
}
const tryGit = (cwd, args) => gitLib.run(args, { cwd });
const nul = (out) => out.split("\0").filter(Boolean);
const branchOf = (cwd) => tryGit(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]).out.trim();

// mainCommit(cwd) -> the commit of origin's default branch.
function mainCommit(cwd) {
  const { originDefaultRef } = fromRoot("hooks/lib/origin-default-ref.js");
  const ref = originDefaultRef((args) => { const r = tryGit(cwd, args); return { status: r.status, stdout: r.out }; });
  if (!ref) refuse("origin's default branch is unreadable; fetch origin and run the command again");
  return git(cwd, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).trim();
}

// worktreeOf(state) -> the recorded worktree of the current release part when it still exists, else null.
function worktreeOf(state) {
  const dir = state.session_worktree ? gitLib.toWindowsPath(state.session_worktree) : "";
  return dir && fs.existsSync(dir) ? dir : null;
}

function forgeJson(cwd, forms) {
  const kind = fromRoot("bin/lib/forge-kind.js").forgeKindOf({ cwd });
  const argv = forms[kind];
  if (!argv) return { ok: false, why: "origin is neither GitHub nor GitLab" };
  const r = spawnSync(argv[0], argv.slice(1), { cwd, encoding: "utf8", timeout: 15000, windowsHide: true });
  try {
    if (r.status === 0) return { ok: true, kind, data: JSON.parse(r.stdout) };
  } catch (_) { /* an answer that is not JSON reads like a failure */ }
  return { ok: false, why: `${argv[0]} did not answer${r.stderr ? `: ${r.stderr.trim().split("\n")[0]}` : ""}` };
}

// openPrOf(cwd, branch) -> {ok: true, open} | {ok: false, why}.
function openPrOf(cwd, branch) {
  const r = forgeJson(cwd, {
    github: ["gh", "pr", "list", "--head", branch, "--state", "open", "--json", "number,url"],
    gitlab: ["glab", "mr", "list", "--source-branch", branch, "--output", "json"],
  });
  return r.ok ? { ok: true, open: Array.isArray(r.data) && r.data.length > 0 } : r;
}

// mergedPr(cwd, number) -> the merged PR as the fields of final-report-env.json; anything else is refused.
function mergedPr(cwd, number) {
  const r = forgeJson(cwd, {
    github: ["gh", "pr", "view", number, "--json", "number,title,url,state,headRefName,mergedAt,mergeCommit"],
    gitlab: ["glab", "mr", "view", number, "--output", "json"],
  });
  if (!r.ok) refuse(`PR ${number} cannot be read (${r.why}); run the command again once the forge answers`);
  const d = r.data;
  const pr = r.kind === "github"
    ? { number: d.number, title: d.title, url: d.url, state: d.state, branch: d.headRefName, sha: (d.mergeCommit || {}).oid }
    : { number: d.iid, title: d.title, url: d.web_url, state: d.state, branch: d.source_branch, sha: d.merge_commit_sha || d.squash_commit_sha || d.sha };
  if (String(pr.state).toUpperCase() !== "MERGED" || !pr.sha) refuse(`PR ${number} is not merged`);
  return {
    PR_NUMBER: String(pr.number), PR_TITLE: pr.title || "", PR_URL: pr.url || "", PR_STATE: "MERGED",
    BRANCH: pr.branch || "", WORKTREE_PATH: "", NOTES_BACKUP_PATH: "", MERGE_SHA: pr.sha,
  };
}

module.exports = {
  ROOT, ORIGIN, fromRoot, gitLib, parts, io, refuse, load, declared, stepStatus, isComplete,
  git, tryGit, nul, branchOf, mainCommit, worktreeOf, openPrOf, mergedPr,
};
