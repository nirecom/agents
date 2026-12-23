"use strict";
// GitHub pull request creation and the open-PR lookup of codehostGithub (#2488; the test debt audit
// opens its ledger-update PR through these). gh runs in repoDir without a shell, each value one argv
// element. Both answer {number, url} or null and never throw; opts = {timeoutMs, spawnSync}.
// The PR body pair (#3229: the waiver disclosure) answers {error} instead of null, so its caller can
// tell "no PR" from "gh failed".

const PR_URL_RE = /\/pull\/(\d+)\s*$/;
const NO_PR_RE = /no (pull requests|open pull requests) found/i;
const BODY_UNREADABLE = "the PR body could not be read";

function timeoutOf(opts) {
  const t = opts && Number(opts.timeoutMs);
  return Number.isFinite(t) && t > 0 ? t : 30000;
}

function gh(repoDir, args, opts) {
  const spawnSync = (opts && opts.spawnSync) || require("../limited-child-process").spawnSync;
  const r = spawnSync("gh", args, { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true });
  return r && !r.error && r.status === 0 ? String(r.stdout || "") : null;
}

const validPr = (number, url) => (Number.isInteger(number) && number > 0 && typeof url === "string" && url !== ""
  ? { number, url } : null);

// createPullRequest(repoDir, {branch, base, title, body}, opts) — `gh pr create`; gh prints the PR URL.
function createPullRequest(repoDir, req, opts) {
  try {
    const { branch, base, title, body } = req || {};
    if (![branch, base, title].every((v) => typeof v === "string" && v !== "")) return null;
    const out = gh(repoDir, ["pr", "create", "--head", branch, "--base", base, "--title", title,
      "--body", typeof body === "string" ? body : ""], opts);
    if (out === null) return null;
    const url = out.trim().split(/\r?\n/).pop() || "";
    const m = PR_URL_RE.exec(url);
    return m ? validPr(Number(m[1]), url.trim()) : null;
  } catch {
    return null;
  }
}

// openPullRequestForBranch(repoDir, branch, opts) — the first open PR whose head is branch.
function openPullRequestForBranch(repoDir, branch, opts) {
  try {
    if (typeof branch !== "string" || branch === "") return null;
    const out = gh(repoDir, ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], opts);
    if (out === null) return null;
    const list = JSON.parse(out.trim() || "[]");
    if (!Array.isArray(list) || list.length === 0 || !list[0]) return null;
    return validPr(list[0].number, list[0].url);
  } catch {
    return null;
  }
}

// ghRun(repoDir, args, opts, input) -> {stdout} | {error, stderr}.
function ghRun(repoDir, args, opts, input) {
  const spawnSync = (opts && opts.spawnSync) || require("../limited-child-process").spawnSync;
  const io = { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true };
  if (input !== undefined) io.input = input;
  let r;
  try { r = spawnSync("gh", args, io); } catch (e) { r = { error: e }; }
  if (!r || r.error) return { error: `gh could not run: ${(r && r.error && r.error.message) || "no result"}`, stderr: "" };
  const stderr = String(r.stderr || "").trim();
  if (r.status !== 0) return { error: stderr.split("\n")[0].trim() || `gh exit ${r.status}`, stderr };
  return { stdout: String(r.stdout || "") };
}

// pullRequestBodyForBranch(repoDir, opts) -> {none: true} | {pr: {state, body, number}} | {error}, for
// the PR of the branch checked out in repoDir.
function pullRequestBodyForBranch(repoDir, opts) {
  const r = ghRun(repoDir, ["pr", "view", "--json", "state,body,number"], opts);
  if (r.error) return NO_PR_RE.test(r.stderr) ? { none: true } : { error: r.error };
  try {
    const pr = JSON.parse(r.stdout);
    if (!pr || typeof pr.body !== "string") return { error: BODY_UNREADABLE };
    return { pr: { state: pr.state, body: pr.body, number: pr.number } };
  } catch {
    return { error: BODY_UNREADABLE };
  }
}

// updatePullRequestBody(repoDir, number, body, opts) -> {ok: true} | {error}: replaces the whole body.
function updatePullRequestBody(repoDir, number, body, opts) {
  const which = Number.isInteger(number) ? [String(number)] : [];
  const r = ghRun(repoDir, ["pr", "edit", ...which, "--body-file", "-"], opts, body);
  return r.error ? { error: r.error } : { ok: true };
}

module.exports = { createPullRequest, openPullRequestForBranch, pullRequestBodyForBranch, updatePullRequestBody };
