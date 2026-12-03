"use strict";
// GitLab merge request creation and the open-MR lookup of codehostGitlab (#2488; the test debt audit
// opens its ledger-update PR through these). The project comes from repoDir's origin; glab api runs
// without a shell, each value one argv element. Both answer {number, url} or null and never throw;
// opts = {timeoutMs, projectRoot, spawnSync}.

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

module.exports = { createPullRequest, openPullRequestForBranch };
