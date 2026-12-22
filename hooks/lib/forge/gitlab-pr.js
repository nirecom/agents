"use strict";
// GitLab merge request creation and the open-MR lookup of codehostGitlab (#2488; the test debt audit
// opens its ledger-update PR through these). The project comes from repoDir's origin; glab api runs
// without a shell, each value one argv element. Both answer {number, url} or null and never throw;
// opts = {timeoutMs, projectRoot, spawnSync}.
// The MR body pair (#3229: the waiver disclosure) answers {error} instead of null, so its caller can
// tell "no MR" from "glab failed".

const MR_STATES = new Map([["opened", "OPEN"], ["merged", "MERGED"], ["closed", "CLOSED"], ["locked", "CLOSED"]]);
const BODY_UNREADABLE = "the PR body could not be read";

function timeoutOf(opts) {
  const t = opts && Number(opts.timeoutMs);
  return Number.isFinite(t) && t > 0 ? t : 30000;
}

const spawnOf = (opts) => (opts && opts.spawnSync) || require("../limited-child-process").spawnSync;

// target(repoDir, opts) -> {hostArg, endpoint: "projects/<enc>/merge_requests"} | null.
function target(repoDir, opts) {
  const r = spawnOf(opts)("git", ["remote", "get-url", "origin"],
    { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true });
  if (!r || r.error || r.status !== 0) return null;
  const remoteUrl = String(r.stdout || "").trim();
  const gl = require("./gitlab");
  const fr = require("../forge-router");
  const root = (opts && opts.projectRoot) || repoDir;
  const clean = (v) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const settings = { gitlabHost: clean(fr.readGitlabHostConfig(root)), gitlabSshHost: clean(fr.readGitlabSshHostConfig(root)) };
  const t = require("../plan-sync/remote-url").resolveRemoteTarget(remoteUrl, settings);
  if (t.type !== "gitlab" || !t.project) return null;
  if (t.project.split("/").some((s) => s === "" || s === "." || s === "..")) return null;
  const hostArg = gl.glabHostArg(t);
  return hostArg ? { hostArg, endpoint: `projects/${gl.encodePath(t.project)}/merge_requests` } : null;
}

function glabJson(args, opts) {
  const r = spawnOf(opts)("glab", args, { encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true });
  if (!r || r.error || r.status !== 0) return null;
  return JSON.parse(String(r.stdout || "").trim() || "null");
}

function mrOf(mr) {
  if (!mr || typeof mr !== "object" || Array.isArray(mr)) return null;
  const number = Number(mr.iid);
  return Number.isInteger(number) && number > 0 && typeof mr.web_url === "string" && mr.web_url !== ""
    ? { number, url: mr.web_url } : null;
}

// createPullRequest(repoDir, {branch, base, title, body}, opts) — POST projects/<enc>/merge_requests.
function createPullRequest(repoDir, req, opts) {
  try {
    const { branch, base, title, body } = req || {};
    if (![branch, base, title].every((v) => typeof v === "string" && v !== "")) return null;
    const t = target(repoDir, opts);
    if (!t) return null;
    return mrOf(glabJson(["api", "--hostname", t.hostArg, "--method", "POST", t.endpoint,
      "-f", `source_branch=${branch}`, "-f", `target_branch=${base}`, "-f", `title=${title}`,
      "-f", `description=${typeof body === "string" ? body : ""}`], opts));
  } catch {
    return null;
  }
}

// openPullRequestForBranch(repoDir, branch, opts) — the first opened MR whose source branch is branch.
function openPullRequestForBranch(repoDir, branch, opts) {
  try {
    if (typeof branch !== "string" || branch === "") return null;
    const t = target(repoDir, opts);
    if (!t) return null;
    const list = glabJson(["api", "--hostname", t.hostArg,
      `${t.endpoint}?state=opened&source_branch=${encodeURIComponent(branch)}`], opts);
    return Array.isArray(list) && list.length > 0 ? mrOf(list[0]) : null;
  } catch {
    return null;
  }
}

// glabApi(repoDir, t, args, opts, input) -> {data} | {error}.
function glabApi(repoDir, t, args, opts, input) {
  const io = { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true };
  if (input !== undefined) io.input = input;
  let r;
  try { r = spawnOf(opts)("glab", ["api", "--hostname", t.hostArg, ...args], io); } catch (e) { r = { error: e }; }
  if (!r || r.error) return { error: `glab could not run: ${(r && r.error && r.error.message) || "no result"}` };
  if (r.status !== 0) return { error: String(r.stderr || "").trim().split("\n")[0].trim() || `glab exit ${r.status}` };
  try {
    return { data: JSON.parse(String(r.stdout || "").trim()) };
  } catch {
    return { error: BODY_UNREADABLE };
  }
}

const NO_TARGET = { error: "the GitLab project of the origin remote could not be resolved" };

function safeTarget(repoDir, opts) {
  try { return target(repoDir, opts); } catch { return null; }
}

function currentBranch(repoDir, opts) {
  try {
    const r = spawnOf(opts)("git", ["symbolic-ref", "--short", "HEAD"],
      { cwd: repoDir, encoding: "utf8", timeout: timeoutOf(opts), windowsHide: true });
    return r && !r.error && r.status === 0 ? String(r.stdout || "").trim() : "";
  } catch {
    return "";
  }
}

function bodyOf(mr) {
  const number = mr && typeof mr === "object" ? Number(mr.iid) : NaN;
  const state = mr && MR_STATES.get(String(mr.state || "").toLowerCase());
  const body = mr && mr.description === null ? "" : mr && mr.description;
  if (!Number.isInteger(number) || number <= 0 || !state || typeof body !== "string") return { error: BODY_UNREADABLE };
  return { pr: { state, body, number } };
}

// pullRequestBodyForBranch(repoDir, opts) -> {none: true} | {pr: {state, body, number}} | {error}, for the
// MR of the branch checked out in repoDir: its opened one, else the one updated last.
function pullRequestBodyForBranch(repoDir, opts) {
  const t = safeTarget(repoDir, opts);
  if (!t) return NO_TARGET;
  const branch = currentBranch(repoDir, opts);
  if (!branch) return { error: "no branch is checked out" };
  const source = `source_branch=${encodeURIComponent(branch)}`;
  const opened = glabApi(repoDir, t, [`${t.endpoint}?state=opened&${source}`], opts);
  if (opened.error) return opened;
  if (!Array.isArray(opened.data)) return { error: BODY_UNREADABLE };
  if (opened.data.length > 1) return { error: "more than one open merge request has this source branch" };
  if (opened.data.length === 1) return bodyOf(opened.data[0]);
  const past = glabApi(repoDir, t, [`${t.endpoint}?${source}&order_by=updated_at&sort=desc`], opts);
  if (past.error) return past;
  if (!Array.isArray(past.data)) return { error: BODY_UNREADABLE };
  return past.data.length === 0 ? { none: true } : bodyOf(past.data[0]);
}

// updatePullRequestBody(repoDir, number, body, opts) -> {ok: true} | {error}: replaces the whole description.
function updatePullRequestBody(repoDir, number, body, opts) {
  if (!Number.isInteger(number) || number <= 0) return { error: "the merge request number is not valid" };
  const t = safeTarget(repoDir, opts);
  if (!t) return NO_TARGET;
  const r = glabApi(repoDir, t, ["--method", "PUT", "--input", "-", `${t.endpoint}/${number}`], opts, JSON.stringify({ description: body }));
  if (r.error) return r;
  return r.data && Number(r.data.iid) === number ? { ok: true } : { error: "glab answered for another merge request" };
}

module.exports = { createPullRequest, openPullRequestForBranch, pullRequestBodyForBranch, updatePullRequestBody };
