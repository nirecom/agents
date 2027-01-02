"use strict";
// Which repo the cron jobs of this PC measure, and which PM sessions here work on it (#3383). The origin URL names
// the repo; without one that can be read, the name saved at an earlier decision or install does, beside
// `local:<git common dir>`. spawnGit false starts no child process (session display paths).

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const files = require("./files");
const { toWindowsPath } = require("../branch-diff");
const { homeRepoFromOrigin } = require("../home-repo");
const { commonDirByFs } = require("../main-worktree/fs-discovery");
const { originUrlByFs } = require("../main-worktree/fs-head");

const GIT_TIMEOUT_MS = 15000;
const LOCAL = "local:";
// Each of these would point git at another repository than its cwd.
const REPO_ENV = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX",
];

// repoFreeEnv() -> a copy of process.env in which cwd alone picks the repository.
function repoFreeEnv() {
  const env = { ...process.env };
  for (const k of REPO_ENV) delete env[k];
  return env;
}

const git = (args, cwd) => spawnSync("git", args, {
  cwd, env: repoFreeEnv(), encoding: "utf8", timeout: GIT_TIMEOUT_MS, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
});

// Both answer {url, reason}: url null with reason null is a repository without an origin.
function originByGit(dir) {
  const r = git(["config", "--get", "remote.origin.url"], dir);
  if (r.status === 0) return { url: r.stdout.trim() || null, reason: null };
  if (r.status === 1) return { url: null, reason: null };
  return { url: null, reason: `the origin of the repository cannot be read (git config: ${r.error ? r.error.code || r.error.message : `exit ${r.status}`})` };
}

function originFromFiles(dir) {
  const url = originUrlByFs(dir);
  if (url !== null) return { url, reason: null };
  const unreadable = (why) => ({ url: null, reason: `the origin of the repository cannot be read (${why})` });
  const common = commonDirByFs(dir);
  if (common === null) return unreadable("no git directory found");
  let text;
  try { text = fs.readFileSync(path.join(common, "config"), "utf8"); } catch (e) { return unreadable(e.code || e.message); }
  if (/^\s*\[\s*include(if)?[\s\]]/im.test(text)) return unreadable("the config includes other files");
  return /^\s*\[\s*remote\s+"origin"\s*\]/im.test(text) ? unreadable("no plain url in the config") : { url: null, reason: null };
}

function localName(dir, spawnGit) {
  let common = commonDirByFs(dir);
  if (common === null && spawnGit) {
    const r = git(["rev-parse", "--git-common-dir"], dir);
    if (r.status === 0 && r.stdout.trim()) common = path.resolve(dir, toWindowsPath(r.stdout.trim()));
  }
  if (common === null) return null;
  try { common = fs.realpathSync.native(common); } catch (_) { /* the spelling found is used */ }
  return `${LOCAL}${common.replace(/\\/g, "/")}`;
}

const isForgeName = (name) => typeof name === "string" && name.includes("/") && !name.startsWith(LOCAL);

// The saved name is this PC's one target repo, whatever repoDir says: only the repository the cron jobs measure is asked for.
function savedName() {
  return [files.readMarker(), files.readLastRead()].map((x) => x && x.repo).find(isForgeName) || null;
}

// targetRepo({repoDir, spawnGit}) -> {names, forgeNameKnown, reason}: reason is set only when the origin cannot be read.
function targetRepo({ repoDir, spawnGit = true } = {}) {
  const dir = repoDir ? toWindowsPath(repoDir) : files.mainCheckout();
  const origin = spawnGit ? originByGit(dir) : originFromFiles(dir);
  const named = origin.url === null ? null : homeRepoFromOrigin(origin.url);
  if (named) return { names: [named], forgeNameKnown: true, reason: null };
  const names = [savedName(), localName(dir, spawnGit)].filter(Boolean);
  return { names, forgeNameKnown: names.some(isForgeName), reason: origin.reason };
}

const labelOf = (p) => `${p.name || "PM"} (${p.id || p.session_id})`;

// relationOf(p, target) -> "here" | "elsewhere" | "unknown": unknown is a PM whose repo cannot be compared.
function relationOf(p, { names, forgeNameKnown }) {
  const { candidateOf, scopeOf, lc } = require("../../pm-session/pml2");
  const own = typeof p.pm.repo === "string" && p.pm.repo !== "" ? p.pm.repo : null;
  if (own !== null && names.some((n) => lc(n) === lc(own))) return "here";
  if (names.some((n) => scopeOf(p.pm).repos.some((x) => lc(x) === lc(n)))) return "here";
  if (forgeNameKnown) {
    if (names.some((n) => candidateOf(p, n))) return "here";
    return own === null ? "unknown" : "elsewhere";
  }
  const scope = scopeOf(p.pm);
  if (scope.all && scope.excluded.length === 0) return "here";
  return scope.all || own === null || isForgeName(own) || scope.repos.some(isForgeName) ? "unknown" : "elsewhere";
}

// targetPms({repoDir, entriesReport, spawnGit, target}) -> {pms, unknown}: the active PMs of the target repo as
// listActivePms elements, and a label of each PM or state file that cannot be judged.
function targetPms({ repoDir, entriesReport, spawnGit = true, target } = {}) {
  const scan = require("../../pm-session/scan");
  const report = entriesReport || scan.listPmFilesReport();
  const repo = target || targetRepo({ repoDir, spawnGit });
  const pms = [];
  const unknown = [...report.unreadable];
  for (const p of scan.listActivePms(report.entries)) {
    const relation = relationOf(p, repo);
    if (relation === "here") pms.push(p);
    else if (relation === "unknown") unknown.push(labelOf(p));
  }
  return { pms, unknown };
}

module.exports = { targetRepo, targetPms, isForgeName, repoFreeEnv };
