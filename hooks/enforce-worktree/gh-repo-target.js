"use strict";
// hooks/enforce-worktree/gh-repo-target.js
// The `gh issue create|new` segments of a command and the repo each targets via --repo / -R /
// GH_REPO. #2831: enforce-issue-create owns issue filing, so enforce-worktree only needs to know
// whether a command's writes are all creates. Every value is read from IR argv, never raw text.

const { parse } = require("../lib/command-ir");
const { resolveGhSegmentArgv, resolveGhSubArgv, isGhWriteArgv } = require("../lib/bash-write-patterns/patterns");
const { commandBasename } = require("../lib/bash-write-patterns/segment-utils");
const { detectWritePredicate } = require("./write-detector");

const ISSUE_CREATE_VERBS = new Set(["create", "new"]);
// `gh issue create` flags that take no value; every other flag consumes one.
const GH_ISSUE_CREATE_BOOLEAN_FLAGS = new Set(["-w", "--web", "-e", "--editor", "-h", "--help"]);

// `owner/name` (lowercase) from a --repo value or an origin URL; null when unparseable.
// A `HOST/OWNER/REPO` value keeps only the last two components.
function toSlug(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  const parts = trimmed.split(/[/:]/).filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[parts.length - 2];
  const name = parts[parts.length - 1];
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(name)) return null;
  return (owner + "/" + name).toLowerCase();
}

function isIssueCreateArgv(ghArgv) {
  const sub = resolveGhSubArgv(ghArgv);
  return sub[0] === "issue" && ISSUE_CREATE_VERBS.has(sub[1]);
}

// Distinct --repo / -R values in one gh argv (excluding `gh`).
function repoFlagValues(ghArgv) {
  const values = [];
  for (let i = 0; i < ghArgv.length; i++) {
    const tok = ghArgv[i];
    if (typeof tok !== "string" || tok[0] !== "-") continue;
    if (tok === "--") break;
    if (tok === "--repo" || tok === "-R") { values.push(ghArgv[i + 1]); i++; continue; }
    if (tok.startsWith("--repo=")) { values.push(tok.slice(7)); continue; }
    if (/^-R./.test(tok)) { values.push(tok.slice(2)); continue; }
    if (tok.includes("=") || GH_ISSUE_CREATE_BOOLEAN_FLAGS.has(tok)) continue;
    i++; // value-taking flag: its value is never parsed as a flag
  }
  return values;
}

// GH_REPO=… assignments that precede the gh token in the segment.
function ghRepoEnvValues(seg) {
  const tokens = [seg.cmd0].concat(Array.isArray(seg.argv) ? seg.argv : []);
  const values = [];
  for (const tok of tokens) {
    if (typeof tok !== "string") break;
    if (commandBasename(tok) === "gh") break;
    if (tok.startsWith("GH_REPO=")) values.push(tok.slice(8));
  }
  return values;
}

// Target slug of one issue-create segment: --repo wins over GH_REPO (gh's own
// precedence); conflicting or missing values → null.
function segmentTargetSlug(seg, ghArgv) {
  const flagVals = repoFlagValues(ghArgv);
  const chosen = flagVals.length > 0 ? flagVals : ghRepoEnvValues(seg);
  const slugs = new Set(chosen.map(toSlug));
  if (slugs.size !== 1 || slugs.has(null)) return null;
  return [...slugs][0];
}

// fd duplication / close (`2>&1`, `>& 1`, `>&-`) and /dev/null write no file; `>& name` does.
const isInertRedirect = (r) =>
  !!r && (r.target === "/dev/null" ||
    /^&(\d+|-)$/.test(r.targetRaw) ||
    (String(r.op).endsWith(">&") && /^(\d+|-)$/.test(r.targetRaw)));

// "creates-only": every gh write is a `gh issue create|new` and nothing else writes;
// "creates-and-other": the gh writes are all creates but another segment writes;
// "other": some gh write is not a create (or there is none). Unparseable -> "other".
function issueCreateShape(ir) {
  if (!ir || ir.parseFailure === true || !Array.isArray(ir.segments)) return "other";
  let creates = 0;
  let otherWrite = false;
  for (const seg of ir.segments) {
    const ghArgv = resolveGhSegmentArgv(seg);
    if (Array.isArray(ghArgv) && isIssueCreateArgv(ghArgv)) {
      creates += 1;
      if (!(seg.redirects || []).every(isInertRedirect)) otherWrite = true;
      continue;
    }
    if (Array.isArray(ghArgv) && isGhWriteArgv(ghArgv)) return "other";
    if (detectWritePredicate(parse(seg.rawText || ""))) otherWrite = true;
  }
  if (creates === 0) return "other";
  return otherWrite ? "creates-and-other" : "creates-only";
}

module.exports = { issueCreateShape, isIssueCreateArgv, segmentTargetSlug, toSlug };
