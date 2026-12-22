"use strict";
// The forge that carries the waiver disclosure of bin/workflow/reproduction-evidence. The origin must
// resolve twice to the same forge, by its host and as a project, so an unknown host never falls back
// to another forge. The error never carries the remote URL, which may hold a credential.

const { spawnSync } = require("child_process");
const path = require("path");

const LIB = path.join(__dirname, "..", "..", "..", "..", "hooks", "lib");
const GIT_TIMEOUT_MS = 60000;

function resolve(repo) {
  const r = spawnSync("git", ["-C", repo, "remote", "get-url", "origin"], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, windowsHide: true });
  const url = r.error || r.status !== 0 ? "" : String(r.stdout || "").trim();
  if (!url) return { error: "the origin remote cannot be read" };
  const { readGitlabHostConfig, readGitlabSshHostConfig } = require(path.join(LIB, "forge-router"));
  const settings = { gitlabHost: readGitlabHostConfig(repo), gitlabSshHost: readGitlabSshHostConfig(repo) };
  const { type } = require(path.join(LIB, "parse-remote-url")).resolveForgeTarget(url, settings);
  if (type === "github") return { host: require(path.join(LIB, "forge", "github")).codehostGithub };
  if (type === "gitlab") {
    const target = require(path.join(LIB, "plan-sync", "remote-url")).resolveRemoteTarget(url, settings);
    if (target.type === "gitlab" && target.project) return { host: require(path.join(LIB, "forge", "gitlab")).codehostGitlab };
  }
  return { error: "the origin remote is neither a GitHub repository nor a GitLab project" };
}

// disclosureForge(repo) -> {host} (a codehost with pullRequestBodyForBranch / updatePullRequestBody) | {error}.
function disclosureForge(repo) {
  try {
    return resolve(repo);
  } catch (_) {
    return { error: "the forge of the origin remote cannot be determined" };
  }
}

module.exports = { disclosureForge };
