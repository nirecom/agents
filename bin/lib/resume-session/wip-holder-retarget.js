"use strict";
// `/resume-session --from` moves the forge WIP holder to the new session (#3026 decision 12). A chain handed
// over before this ran still names an old id (the --from id, an earlier generation, the first one) as the
// holder of the downstream's closes issues, so every id of the upstream's chain counts as old. Each issue is
// one `wip-state.sh holder` read and, when the holder is old, one `wip-state.sh set`; a failure is reported
// per issue and never stops the hand-over. No closes issue means no wip-state call at all.

const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..", "..");
const CALL_TIMEOUT_MS = 20000;
const TOTAL_BUDGET_MS = 60000;
const SID_RE = /^[A-Za-z0-9_-]+$/;

// runWipStateViaBash(args, {cwd, timeout}) -> {status, stdout, stderr}. WIP_STATE_SH overrides the entrypoint
// (tests), as in skills/worktree-end/scripts/abort-branch.sh.
function runWipStateViaBash(args, o) {
  const script = (process.env.WIP_STATE_SH || path.join(ROOT, "bin", "github-issues", "wip-state.sh")).replace(/\\/g, "/");
  const r = spawnSync("bash", [script].concat(args), { cwd: o.cwd, timeout: o.timeout, encoding: "utf8", windowsHide: true });
  if (r.error) return { status: null, stdout: "", stderr: r.error.code === "ETIMEDOUT" ? "timeout" : r.error.message };
  return { status: r.status, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}

// oldIdsOf(upstreamSid) -> every id of the upstream's chain: itself, its previous ids, its first id.
function oldIdsOf(upstreamSid) {
  const { readState } = require(path.join(ROOT, "hooks", "workflow-state", "state-io"));
  const { stateAncestors, resolveFirstSid } = require(path.join(ROOT, "hooks", "workflow-state", "state-ancestry"));
  let st = null;
  try { st = readState(upstreamSid); } catch (_) { st = null; }
  return new Set([upstreamSid].concat(stateAncestors(st), [resolveFirstSid(upstreamSid, st === null ? undefined : st)]));
}

// homeOf(cwd) -> the home repo of cwd's origin, or "" (then every qualified ref is passed with --repo).
function homeOf(cwd) {
  try {
    const { originUrl } = require(path.join(ROOT, "hooks", "workflow-gate", "gh-detect"));
    const { homeRepoFromOrigin } = require(path.join(ROOT, "hooks", "lib", "home-repo"));
    return homeRepoFromOrigin(originUrl(cwd, { timeoutMs: 5000 })) || "";
  } catch (_) {
    return "";
  }
}

// repoArgs(ref, home) -> ["--repo", <repo>] for an issue of another repo than home, else [].
function repoArgs(ref, home) {
  if (!ref.repo) return [];
  const { refDisplay, resolveRepo } = require(path.join(ROOT, "hooks", "lib", "issue-identity"));
  return refDisplay(ref, home) === `#${ref.number}` ? [] : ["--repo", resolveRepo(ref, home)];
}

const label = (ref) => (ref.repo ? `${ref.repo}#${ref.number}` : `#${ref.number}`);
const why = (verb, r) => `${verb} failed: ${(String(r.stderr || "").trim().split(/\r?\n/).pop() || `exit ${r.status}`).slice(0, 200)}`;

// retargetWipHolders({downstreamSid, upstreamSid, cwd, issues?, deps?: {runWipState, now, homeRepo, getClosesIssues}}) ->
// {retargeted:[label], unchanged:[label], failed:[{issue, reason}]}. 20 s per call, 60 s in all; an issue
// reached past the budget fails with reason "budget" and makes no call.
function retargetWipHolders(o) {
  const d = o.deps || {};
  const run = d.runWipState || runWipStateViaBash;
  const now = d.now || Date.now;
  const out = { retargeted: [], unchanged: [], failed: [] };
  let issues = o.issues;
  if (!Array.isArray(issues)) {
    // A missing intent yields [] (nothing to move); a throw means the list could not be read, so the
    // holders may still name an old id: report it instead of passing it off as "no closes issue".
    try {
      issues = (d.getClosesIssues || require(path.join(ROOT, "hooks", "workflow-state", "session-facts")).getClosesIssues)(o.downstreamSid);
    } catch (e) {
      out.failed.push({ issue: "closes issues", reason: `closes issues unreadable: ${String((e && e.message) || e).slice(0, 200)}` });
      return out;
    }
    if (!Array.isArray(issues)) issues = [];
  }
  if (issues.length === 0) return out;
  const old = oldIdsOf(o.upstreamSid);
  old.delete(o.downstreamSid);
  const { toWindowsPath } = require(path.join(ROOT, "hooks", "lib", "branch-diff"));
  const cwd = toWindowsPath(typeof o.cwd === "string" && o.cwd ? o.cwd : process.cwd());
  const home = typeof d.homeRepo === "string" ? d.homeRepo : homeOf(cwd);
  const start = now();
  const call = (args) => {
    const left = TOTAL_BUDGET_MS - (now() - start);
    if (left <= 0) return null;
    return run(args, { cwd, timeout: Math.min(CALL_TIMEOUT_MS, left) });
  };
  for (const ref of issues) {
    const n = String(ref.number);
    const repo = repoArgs(ref, home);
    const h = call(["holder", n].concat(repo));
    if (h === null) { out.failed.push({ issue: label(ref), reason: "budget" }); continue; }
    if (h.status !== 0) { out.failed.push({ issue: label(ref), reason: why("holder", h) }); continue; }
    const holder = String(h.stdout || "").trim();
    if (!SID_RE.test(holder) || !old.has(holder)) { out.unchanged.push(label(ref)); continue; }
    const s = call(["set", n, "--session-id", o.downstreamSid].concat(repo));
    if (s === null) out.failed.push({ issue: label(ref), reason: "budget" });
    else if (s.status !== 0) out.failed.push({ issue: label(ref), reason: why("set", s) });
    else out.retargeted.push(label(ref));
  }
  return out;
}

module.exports = { retargetWipHolders, CALL_TIMEOUT_MS, TOTAL_BUDGET_MS };
