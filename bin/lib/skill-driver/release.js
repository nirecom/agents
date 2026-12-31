"use strict";
// What the drivers after the release approval share (#3331): the current step, the route, the PR state, the
// checkout and the issues of the session. Every reader is blocked on an answer it cannot trust.

const fs = require("node:fs");
const F = require("./frame");
const { homeRepoFromOrigin } = require("../../../hooks/lib/home-repo");
const { getClosesIssues } = require("../../../hooks/workflow-state/session-facts");
const { controlPath } = require("../../../hooks/workflow-state/state-io/control-dir");

const { need, blocked, parseKv, whyOf, tool } = F;
const NEXT_STEP = "bin/workflow/next-step";
const ROUTE = "bin/session-close-detect-route.js";
const PR_STATE = "bin/workflow/pr-state";
const FORGE = "bin/detect-forge-type";
const ROUTES = ["pull_request", "direct", "wf-meta"];
const PR_STATES = ["OPEN", "MERGED", "CLOSED", "NONE", "UNKNOWN"];

function ok(c, rel, args) {
  const r = c.cli(rel, args);
  need(r.code === 0, whyOf(rel, r));
  return parseKv(r.out);
}

function currentStep(c) {
  const reason = (/^["']?([\w-]+)/.exec(ok(c, NEXT_STEP, ["--session", c.sid]).REASON || "") || [])[1];
  need(reason, `${NEXT_STEP} printed no REASON`);
  return reason;
}

function route(c) {
  const { ROUTE: value } = ok(c, ROUTE, ["--session", c.sid]);
  need(ROUTES.includes(value), `${ROUTE} printed no known route`);
  return value;
}

function prState(c) {
  const { PR_STATE: state, PR_NUMBER: number } = ok(c, PR_STATE, []);
  need(PR_STATES.includes(state), `${PR_STATE} printed no known PR_STATE`);
  return { state, number: /^[1-9]\d*$/.test(number || "") ? number : "" };
}

function forge(c, dir) {
  const r = c.cli(FORGE, ["--repo-dir", dir, "--field", "type"]);
  return r.code === 0 && r.out.trim() === "gitlab" ? "gitlab" : "github";
}

function git(args, cwd) {
  const r = F.exec("git", args, { cwd });
  need(r.code === 0 && r.out.trim() !== "", `git ${args[0]} failed: ${F.oneLine(r.err) || "no output"}`);
  return r.out.trim();
}

// checkout() -> {wt, branch}: the work tree that holds the current directory.
const checkout = () => {
  const wt = git(["rev-parse", "--show-toplevel"]);
  return { wt, branch: git(["rev-parse", "--abbrev-ref", "HEAD"], wt) };
};

function ownerRepo(dir) {
  const repo = homeRepoFromOrigin(git(["remote", "get-url", "origin"], dir));
  need(repo, "the origin remote names no repository");
  return repo;
}

function issues(c) {
  try {
    return getClosesIssues(c.sid, { plansDir: c.plansDir });
  } catch (e) {
    return blocked(`closes_issues cannot be read: ${e.message}`);
  }
}

// pmRecords(c, point, refs, pr) -> one record line per issue; a failed notification never stops the caller.
const pmRecords = (c, point, refs = issues(c), pr = undefined) => refs.map(({ number, repo }) => F.cont(tool("bin/pm-notify", "record", { "--point": point, "--issue": `${repo || ""}#${number}`, "--pr": pr })));

// mergeRecords(c, refs) -> the merge records, with the PR of this branch when pr-state names it.
function mergeRecords(c, refs = issues(c)) {
  if (refs.length === 0) return [];
  const r = c.cli(PR_STATE, ["--merge-state"]);
  return pmRecords(c, "merge", refs, (r.code === 0 && parseKv(r.out).PR_URL) || undefined);
}

const controlFile = (sid, name) => controlPath(sid, name).replace(/\\/g, "/");

// controlJson(sid, name) -> the object of a control file, null when there is none.
function controlJson(sid, name) {
  let text;
  try {
    text = fs.readFileSync(controlPath(sid, name), "utf8");
  } catch (e) {
    return e.code === "ENOENT" ? null : blocked(`${name} cannot be read: ${e.message}`);
  }
  const value = F.parseInput(text, name);
  need(F.isObject(value), `${name} holds no JSON object`);
  return value;
}

module.exports = { NEXT_STEP, currentStep, route, prState, forge, git, checkout, ownerRepo, issues, pmRecords, mergeRecords, controlFile, controlJson };
