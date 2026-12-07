"use strict";
// `bin/pm-state pml2 [--repo <repo> | --issue <ref>]` (#3056): read-only, {repo, pml2: {id, name, session_id} | null}
// by hooks/pm-session/pml2.js. No flag is the home repo. A PM state file that cannot be read adds
// `unreadable: [path]`, since the answer may then be wrong; the key is absent otherwise.
//   pml2Command(argv, ctx) / levelFields(p, pms) -> {level, scope} for show and list.

const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const S = require(path.join(HOOKS, "pm-session", "schema"));
const scan = require(path.join(HOOKS, "pm-session", "scan"));
const R = require(path.join(HOOKS, "pm-session", "pml2"));
const { parseIssueFlagValue } = require(path.join(HOOKS, "lib", "parse-closes-issues"));

const REPO_RE = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)?$/;
const USAGE = "pml2 takes at most one of --repo <repo> and --issue <N | #N | owner/repo#N>";

// repoOf(o, homeRepo, fail) -> the owner/repo the question is about; exit 2 on a malformed flag, 1 when the home
// repo is needed but unknown.
function repoOf(o, homeRepo, fail) {
  if (o.repo !== undefined && o.issue !== undefined) fail(2, USAGE);
  let ref = homeRepo;
  if (o.repo !== undefined) {
    if (!REPO_RE.test(o.repo)) fail(2, USAGE);
    ref = o.repo;
  } else if (o.issue !== undefined) {
    const i = parseIssueFlagValue(o.issue);
    if (!i) fail(2, USAGE);
    ref = i.repo || homeRepo;
  }
  if (!ref) fail(1, "the home repo is unknown (this checkout's origin is not a GitHub repo); name it with --repo <owner/repo>");
  if (!ref.includes("/") && !homeRepo) fail(1, `the owner of ${ref} is unknown; write it as owner/${ref}`);
  return S.resolveRepo({ repo: ref }, homeRepo);
}

function pml2Command(argv, ctx) {
  const o = ctx.parseFlags(argv, ["repo", "issue"]);
  const repo = repoOf(o, ctx.homeRepo, ctx.fail);
  const report = scan.listPmFilesReport();
  const w = R.pml2Of(repo, scan.listActivePms(report.entries));
  const out = { repo, pml2: w ? { id: w.id, name: w.name, session_id: w.session_id } : null };
  if (report.unreadable.length > 0) out.unreadable = report.unreadable;
  return out;
}

// levelFields(p, pms) -> {level, scope}, or {} for an ended PM: it holds no level, and the #2941 show keys stay.
function levelFields(p, pms) {
  if (p.archived) return {};
  return { level: R.levelOf(p.id, pms), scope: R.scopeOf(p.pm) };
}

module.exports = { pml2Command, levelFields };
