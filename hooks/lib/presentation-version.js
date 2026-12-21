"use strict";
// hooks/lib/presentation-version.js — the one comparison of the approval flow: is the version at
// some point the present version? A plan's version is its file's git blob id, a PR's is the commit
// its branch has on origin. Reads files and local git only; a spent deadline throws.

const os = require("os");
const path = require("path");
const G = require("./plan-sync/git");
const { toWindowsPath } = require("./branch-diff");
const { normalizeSlashes } = require("./path-match");
const { resolveInputCwd } = require("./resolve-cwd");
const { memberRow } = require("./presentation-members");

const dirOf = (cwd) => toWindowsPath(resolveInputCwd(cwd));

// approvalArtifactPath(sid, artifact) -> the plan file the session's approval is about, or null.
function approvalArtifactPath(sid, artifact) {
  try {
    return require("../workflow-state/plan-artifact-owner").resolvePlanArtifactOwner(sid, artifact).path;
  } catch (_) {
    return null;
  }
}

// spelledPath(p) -> the native absolute path behind the spellings a reply may use: forward
// slashes, an MSYS-style drive path, "~" under home and a file URI.
function spelledPath(p) {
  let s = p;
  if (/^file:\/\/\//i.test(s)) {
    s = decodeURIComponent(s.slice("file://".length));
    if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
  } else if (/^~[\\/]/.test(s)) {
    s = path.join(os.homedir(), s.slice(2));
  }
  return path.resolve(toWindowsPath(s));
}

function samePath(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  try {
    const fold = (p) => {
      const s = normalizeSlashes(spelledPath(p));
      return process.platform === "win32" ? s.toLowerCase() : s;
    };
    return fold(a) === fold(b);
  } catch (_) {
    return false;
  }
}

function gitText(dir, args, deadline) {
  const r = G.runGit(dir, args, { deadline });
  if (r.timedOut) throw new Error("the time budget ran out while reading git");
  return r.status === 0 ? r.stdout.trim() || null : null;
}

function blobOf(file) {
  const bytes = require("./plan-sync/local-file").readVerifiedRegularFile(file);
  return bytes ? G.blobIdOf(bytes) : null;
}

const branchOf = (cwd, deadline) => gitText(dirOf(cwd), ["symbolic-ref", "-q", "--short", "HEAD"], deadline);

// remoteHead(cwd, branch, deadline?) -> the commit refs/remotes/origin/<branch> names, or null.
const remoteHead = (cwd, branch, deadline) =>
  gitText(dirOf(cwd), ["rev-parse", "--verify", "-q", `refs/remotes/origin/${branch}^{commit}`], deadline);

// currentVersion(sid, member, {cwd, deadline}?) -> the present version, or null when there is none.
function currentVersion(sid, member, opts) {
  const o = opts || {};
  if (memberRow(member).kind === "plan") {
    const file = approvalArtifactPath(sid, member);
    return file ? blobOf(file) : null;
  }
  const branch = branchOf(o.cwd, o.deadline);
  return branch ? remoteHead(o.cwd, branch, o.deadline) : null;
}

function planUrlVersion(line, file, deadline) {
  if (!line.commit) return null;
  const PS = require("./plan-sync");
  const plansDir = toWindowsPath(require("./workflow-plans-dir").getWorkflowPlansDir());
  const env = PS.resolveRemoteUrl();
  if (!env.value) return null;
  const cp = PS.checkProvisioned(plansDir, env.value);
  if (!cp.ok) return null;
  const rel = path.basename(file);
  // The whole URL is compared, so another repository, host, file or session never matches.
  if (line.url !== PS.blobUrlFor(PS.resolveRemoteTarget(cp.pushUrl), line.commit, rel)) return null;
  return gitText(plansDir, ["rev-parse", "--verify", "-q", `${line.commit}:${rel}`], deadline);
}

function planLineVersion(line, sid, deadline) {
  const file = approvalArtifactPath(sid, line.member);
  if (!file) return null;
  if (line.url) return planUrlVersion(line, file, deadline);
  if (!samePath(line.path, file)) return null;
  const PL = require("./plan-link");
  const link = PL.receiptLinkOf(PL.resolvePlanLink(sid, line.member));
  return link && link.kind === "path" ? blobOf(file) : null;
}

function prLineVersion(line, current, cwd, deadline) {
  if (!current || !current.startsWith(line.sha7)) return null;
  const origin = gitText(dirOf(cwd), ["config", "--get", "remote.origin.url"], deadline);
  if (!origin) return null;
  const RU = require("./plan-sync/remote-url");
  const own = RU.prUrlFor(RU.resolveRemoteTarget(origin), line.number);
  return own && own.toLowerCase() === line.url.toLowerCase() ? current : null;
}

// lineVersion(line, {sid, current, cwd, deadline}) -> the version a parseLines line shows, or null
// when it shows none of this session's member.
function lineVersion(line, { sid, current, cwd, deadline }) {
  return memberRow(line.member).kind === "plan"
    ? planLineVersion(line, sid, deadline) : prLineVersion(line, current, cwd, deadline);
}

const sameVersion = (a, b) => typeof a === "string" && a !== "" && a === b;

module.exports = { dirOf, approvalArtifactPath, samePath, currentVersion, lineVersion, sameVersion };
