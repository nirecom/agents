"use strict";
// hooks/lib/same-content-head.js — whether HEAD carries the same PR change as an older SHA (#3225).
// sameContentHead(cwd, oldSha, headSha, opts) -> {same, reason, detail}. Same: sha-equal, tree-equal (message-only
// amend) or rebased-clean (the old PR change replayed on the new merge base by `git merge-tree` is exactly HEAD's
// tree). Every other answer is "not the same" (fail-closed). merge-tree writes only to a temp object dir and reads
// the repo's objects as an alternate, so the repo is never written. The whole judgment runs within
// SAME_CONTENT_BUDGET_MS and leaves 1000ms of the decision time limit; a git call it cannot fit is a timeout.
// Only origin/<b> target refs count: a local <b> can hold unpushed commits that the forge PR diff would include, so
// judging against it could carry a PM OK over a change the PM never saw. No origin/<b> resolves -> no-merge-base.
// opts are test seams only: run, gitVersion, repoObjectDir, writeObjectDir, budgetMs, remainingMs.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("./limited-child-process");
const { MIN_SLICE_MS } = require("./hook-deadline");
const limit = require("./decision-time-limit");
const { targetRefCandidates, toWindowsPath } = require("./branch-diff");

const SAME_CONTENT_BUDGET_MS = 3000;
const DECISION_MARGIN_MS = 1000;
const MIN_GIT = [2, 40];
const FP_RE = /^[0-9a-f]{40}$/;
const GIT_REPO_ENV = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR"];
const SAME_REASONS = ["sha-equal", "tree-equal", "rebased-clean"];

const result = (reason, detail) => ({ same: SAME_REASONS.includes(reason), reason, detail: detail || "" });
const firstLine = (s) => String(s || "").split(/\r?\n/)[0].trim();
const isFp = (s) => typeof s === "string" && FP_RE.test(s);

function defaultRun(args, o) {
  return spawnSync("git", args, { cwd: o.cwd, env: o.env, timeout: o.timeout, encoding: "utf8", windowsHide: true, failOpenOnTimeout: true });
}

// gitVersionOk(text) -> true when `git version X.Y...` is at least MIN_GIT.
function gitVersionOk(text) {
  const m = /git version (\d+)\.(\d+)/.exec(String(text || ""));
  if (!m) return false;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj > MIN_GIT[0] || (maj === MIN_GIT[0] && min >= MIN_GIT[1]);
}

function baseEnv() {
  const env = { ...process.env };
  for (const k of GIT_REPO_ENV) delete env[k];
  // A `git replace` ref must not swap the objects the judgment compares (a forged one could fake tree-equal).
  env.GIT_NO_REPLACE_OBJECTS = "1";
  return env;
}

class Stop extends Error {
  constructor(res) { super(res.reason); this.res = res; }
}

function sameContentHead(cwd, oldSha, headSha, opts) {
  const o = opts || {};
  if (!isFp(oldSha) || !isFp(headSha)) return result("invalid-input", "a SHA is not 40 lowercase hex");
  if (oldSha === headSha) return result("sha-equal");
  const dir = toWindowsPath(cwd || process.cwd());
  const run = typeof o.run === "function" ? o.run : defaultRun;
  const budget = Number.isFinite(o.budgetMs) && o.budgetMs > 0 ? o.budgetMs : SAME_CONTENT_BUDGET_MS;
  const remaining = typeof o.remainingMs === "function" ? o.remainingMs : limit.remainingDecisionMs;
  const endAt = Date.now() + budget;
  const env = baseEnv();
  // git(args, extraEnv) -> the spawnSync-like result; throws Stop(timeout) when no slice is left or the call timed out.
  const git = (args, extraEnv) => {
    const slice = Math.floor(Math.min(endAt - Date.now(), remaining() - DECISION_MARGIN_MS));
    if (!(slice >= MIN_SLICE_MS)) throw new Stop(result("timeout", `no time slice left before git ${args[0]}`));
    let r;
    try { r = run(args, { cwd: dir, env: extraEnv ? { ...env, ...extraEnv } : env, timeout: slice }); } catch (e) {
      return { status: null, stdout: "", stderr: String(e && e.message), error: e };
    }
    if (r && r.error && r.error.code === "ETIMEDOUT") throw new Stop(result("timeout", `git ${args[0]} timed out after ${slice}ms`));
    return r || { status: null, stdout: "", stderr: "" };
  };
  try {
    return judge(git, dir, oldSha, headSha, o);
  } catch (e) {
    if (e instanceof Stop) return e.res;
    return result("merge-error", String(e && e.message));
  }
}

function judge(git, dir, oldSha, headSha, o) {
  const trees = git(["rev-parse", `${oldSha}^{tree}`, `${headSha}^{tree}`]);
  const [oldTree, headTree] = String(trees.stdout || "").split(/\r?\n/).map((s) => s.trim());
  if (trees.status !== 0 || !isFp(oldTree) || !isFp(headTree)) return result("unreadable", firstLine(trees.stderr));
  if (oldTree === headTree) return result("tree-equal");

  const mergeBase = (ref, sha) => {
    const r = git(["merge-base", ref, sha]);
    const mb = firstLine(r.stdout);
    return r.status === 0 && isFp(mb) ? mb : null;
  };
  let ref = null;
  let newMB = null;
  for (const cand of targetRefCandidates().filter((r) => r.startsWith("origin/"))) {
    newMB = mergeBase(cand, headSha);
    if (newMB) { ref = cand; break; }
  }
  if (!ref) return result("no-merge-base", "no origin target ref resolves against HEAD");
  const oldMB = mergeBase(ref, oldSha);
  if (!oldMB) return result("no-merge-base", `no merge base of ${ref} and the recorded SHA`);
  if (oldMB === newMB) return result("tree-differs", `same merge base on ${ref}`);

  let version;
  if (typeof o.gitVersion === "function") version = o.gitVersion();
  else { const v = git(["version"]); version = v.status === 0 ? v.stdout : ""; }
  version = firstLine(version);
  if (!gitVersionOk(version)) return result("git-too-old", version || "git version unreadable");

  let repoObjects = o.repoObjectDir;
  if (!repoObjects) {
    const r = git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]);
    repoObjects = r.status === 0 ? firstLine(r.stdout) : "";
    if (!repoObjects) return result("merge-error", `repo object dir unreadable: ${firstLine(r.stderr)}`);
  }
  let writeDir = o.writeObjectDir;
  let ownTemp = null;
  if (!writeDir) {
    try { ownTemp = fs.mkdtempSync(path.join(os.tmpdir(), "same-content-head-")); } catch (e) {
      return result("merge-error", `temp object dir: ${e.message}`);
    }
    writeDir = ownTemp;
  }
  try {
    const mt = git(["merge-tree", "--write-tree", "--no-messages", `--merge-base=${oldMB}`, newMB, oldSha],
      { GIT_OBJECT_DIRECTORY: writeDir, GIT_ALTERNATE_OBJECT_DIRECTORIES: repoObjects });
    if (mt.status === 0) return result(firstLine(mt.stdout) === headTree ? "rebased-clean" : "tree-differs", `merge base moved on ${ref}`);
    if (mt.status === 1) return result("merge-conflict", `merge base moved on ${ref}`);
    if (mt.status === 129) return result("git-too-old", `${version} (merge-tree exit 129)`);
    return result("merge-error", `merge-tree exit ${mt.status}: ${firstLine(mt.stderr)}`);
  } finally {
    if (ownTemp) { try { fs.rmSync(ownTemp, { recursive: true, force: true }); } catch { /* temp area only */ } }
  }
}

module.exports = { sameContentHead, SAME_CONTENT_BUDGET_MS, gitVersionOk };
