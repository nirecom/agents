#!/usr/bin/env node
"use strict";

// placement-check.js --into <N> | --parent <N>  (#3198)
// Prints ELIGIBLE=yes|no and REASON=<short English>. The target must be an OPEN issue of the current
// repo; a --parent must also pass lib/require-meta-parent.sh (the meta SSOT). Any gh failure is
// ELIGIBLE=no (fail-closed). Bad arguments: ELIGIBLE=no, exit 2, gh never called.
// Callers: bin/worktree-notes-triage/consult (resolve) and skills/issue-create/scripts/run-placement.sh.

const path = require("path");
const { spawnSync } = require("child_process");

const GH_TIMEOUT_MS = 30000;
const NUM_RE = /^[1-9][0-9]{0,9}$/;
const META_SCRIPT = path.join(__dirname, "lib", "require-meta-parent.sh").replace(/\\/g, "/");

function gh(args) {
  const r = spawnSync("gh", args, { encoding: "utf8", timeout: GH_TIMEOUT_MS, windowsHide: true });
  return { ok: r.status === 0, stdout: r.stdout || "", stderr: r.stderr || "" };
}

function parseJson(s) {
  try { return JSON.parse(s); } catch (_e) { return null; }
}

const no = (reason) => ({ eligible: false, reason });

function repoSlug() {
  const r = gh(["repo", "view", "--json", "nameWithOwner"]);
  const j = r.ok ? parseJson(r.stdout) : null;
  return j && typeof j.nameWithOwner === "string" && j.nameWithOwner !== "" ? j.nameWithOwner.toLowerCase() : null;
}

// "owner/repo" of an issue URL (…/<owner>/<repo>/issues/<n>), or null.
function issueSlug(url, num) {
  const m = /\/([^/]+)\/([^/]+)\/issues\/([0-9]+)\/?$/.exec(url);
  return m && m[3] === String(num) ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

function metaVerdict(num) {
  const r = spawnSync("bash", [META_SCRIPT, String(num)], { encoding: "utf8", timeout: GH_TIMEOUT_MS, windowsHide: true });
  if (r.status === 0) return null;
  if (r.status === 3) return no(`#${num} is not a meta parent`);
  return no(`#${num} meta check could not complete`);
}

// checkPlacement("into"|"parent", "<digits>") -> { eligible, reason }.
function checkPlacement(kind, num) {
  if ((kind !== "into" && kind !== "parent") || !NUM_RE.test(String(num))) return no("bad arguments");
  const view = gh(["issue", "view", String(num), "--json", "number,state,url"]);
  if (!view.ok) {
    if (/could not resolve|not found/i.test(view.stderr)) return no(`#${num} not found`);
    return no(`#${num} lookup failed`);
  }
  const issue = parseJson(view.stdout);
  if (!issue || typeof issue.state !== "string" || typeof issue.url !== "string") return no(`#${num} lookup unreadable`);
  if (issue.state.toUpperCase() !== "OPEN") return no(`#${num} is closed, not open`);
  const slug = repoSlug();
  if (slug === null) return no("current repo lookup failed");
  if (issueSlug(issue.url, num) !== slug) return no(`#${num} is in another repo`);
  if (kind === "parent") {
    const bad = metaVerdict(num);
    if (bad) return bad;
  }
  return { eligible: true, reason: kind === "parent" ? "open meta parent in this repo" : "open issue in this repo" };
}

function main(argv) {
  const ok = argv.length === 2 && (argv[0] === "--into" || argv[0] === "--parent") && NUM_RE.test(argv[1]);
  const r = ok ? checkPlacement(argv[0].slice(2), argv[1]) : no("bad arguments");
  process.stdout.write(`ELIGIBLE=${r.eligible ? "yes" : "no"}\nREASON=${r.reason}\n`);
  return ok ? 0 : 2;
}

module.exports = { checkPlacement };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
