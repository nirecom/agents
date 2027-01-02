"use strict";
// What the drivers after the release approval share (#3331): the current step, the route, the PR state, the
// checkout and the issues of the session. Every reader is blocked on an answer it cannot trust.

const fs = require("node:fs");
const path = require("node:path");
const F = require("./frame");
const { printedDispatch } = require("./worker-payload");
const { sectionOf } = require("../../workflow/lib/release-part/deliver");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { readState, readRawState } = require("../../../hooks/workflow-state/state-io");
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

// partsState(c) -> the state of the session; blocked when it is broken, null when there is none.
function partsState(c) {
  let raw;
  try {
    raw = readRawState(c.sid);
  } catch (e) {
    return blocked(`the session state cannot be read: ${e.message}`);
  }
  const state = raw && readState(c.sid);
  need(!raw || state, "the session state cannot be read: it is broken");
  return state;
}

const issueRef = ({ number, repo }) => `${repo || ""}#${number}`;
const sectionText = (title, body) => `## ${title}\n\n${body}\n`;

// releasedParts(c, view) -> the record of every release part, in order. A missing one is blocked: its PR would
// be lost from the history.
function releasedParts(c, view) {
  const list = Array.from({ length: view.total }, (_, i) => view.delivered.find((d) => d.part === i + 1));
  const gap = list.findIndex((d) => !d) + 1;
  need(!gap, `release part ${gap} has no recorded PR; record it with bin/workflow/release-part deliver --session ${c.sid} --pr <N>, then run this step again`);
  return list;
}

const partsNotes = (list) => sectionText("History Notes", list.map((d) => d.history_notes).filter(Boolean).join("\n"));

// writePartsNotes(c, list) -> the notes file of the whole split, made again every time next to the last backup.
function writePartsNotes(c, list) {
  const backup = toWindowsPath(list[list.length - 1].env.NOTES_BACKUP_PATH || "");
  const file = `${backup ? path.dirname(backup).replace(/\\/g, "/") : c.plansDir}/${c.sid}-release-parts-notes.md`;
  try {
    const changelog = backup ? sectionOf(fs.readFileSync(backup, "utf8"), "Changelog Notes") : "";
    fs.writeFileSync(file, `# Notes\n\n${partsNotes(list)}\n${sectionText("Changelog Notes", changelog)}`);
  } catch (e) {
    blocked(`the notes of the release parts cannot be written: ${e.message}`);
  }
  return file;
}

// partsDispatches(c, view, cwd) -> one doc-append dispatch per issue, recorded with the last PR.
function partsDispatches(c, view, cwd) {
  const list = releasedParts(c, view);
  const { env } = list[list.length - 1];
  const file = writePartsNotes(c, list);
  const prior = list.slice(0, -1).map((d) => `${d.env.PR_NUMBER}:${d.env.MERGE_SHA}`).join(",");
  const refs = issues(c).map(issueRef);
  return refs.map((issue, offset) => printedDispatch(c, "doc-append", ({ plansDir }) => ({
    mode: "compose", notes_path: file, branch: env.BRANCH, pr_number: String(env.PR_NUMBER), merge_commit: env.MERGE_SHA,
    pr_title: env.PR_TITLE || "", closes_issues_count: refs.length, cwd, artifact_dir: plansDir,
    issue, all_issues: refs.join(","), ...(prior ? { prior_prs: prior } : {}),
  }), { dir: cwd, offset, soft: true }));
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

module.exports = {
  NEXT_STEP, currentStep, route, prState, forge, git, checkout, ownerRepo, issues, pmRecords, mergeRecords, controlFile, controlJson,
  partsState, releasedParts, partsNotes, partsDispatches,
};
