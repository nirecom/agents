"use strict";
// --at start of issue-create-driver.js: the request, the target repository, its board and the issues this session closes.

const F = require("../../../../bin/lib/skill-driver/frame");
const { getClosesIssues } = require("../../../../hooks/workflow-state/session-facts");
const { detectForgeType } = require("../../../../hooks/lib/parse-remote-url");
const { load, newFiles, setBody, missing } = require("./common");
const { askBody, toRoute } = require("./route");

const { step, need, stop, isObject, isText, oneLine } = F;
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const TEXTS = ["severity", "assignee", "milestone", "reporter_model_text", "manifest"];
const NUMBERS = ["parent", "placement_into", "placement_parent"];

function parseRequest(text) {
  let req;
  try {
    req = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    need(false, `the request is not JSON: ${e.message}`);
  }
  need(isObject(req) && isText(req.title), "the request must be a JSON object with a title");
  need(req.body === undefined || typeof req.body === "string", "body must be a string");
  need(req.repo === undefined || (typeof req.repo === "string" && REPO_RE.test(req.repo)), "repo must be owner/repo");
  for (const k of TEXTS) need(req[k] === undefined || isText(req[k]), `${k} must be a non-empty string`);
  for (const k of NUMBERS) need(req[k] === undefined || (Number.isInteger(req[k]) && req[k] > 0), `${k} must be an issue number`);
  for (const k of ["finding_keys", "labels"]) need(req[k] === undefined || (Array.isArray(req[k]) && req[k].every(isText)), `${k} must be a list of strings`);
  return req;
}

function onGitHub() {
  const r = F.exec("git", ["remote", "get-url", "origin"]);
  return r.code === 0 && detectForgeType(r.out.trim()).type === "github";
}

function targetRepo(req) {
  if (req.repo) return req.repo;
  const r = F.exec("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const repo = r.out.trim();
  return r.code === 0 && REPO_RE.test(repo) ? repo : stop(`the target repository cannot be resolved; name it as repo in the request: ${oneLine(r.err)}`);
}

function closesOf(c, repo) {
  try {
    return getClosesIssues(c.sid, { plansDir: c.plansDir }).filter((e) => !e.repo || e.repo === repo).map((e) => e.number);
  } catch (_e) {
    return [];
  }
}

function checkBody(c, s) {
  if (!s.req.skip_survey) {
    setBody(c, s, s.req.body || "");
    if (missing(s).length > 0) return askBody(c, s);
  }
  return toRoute(c, s);
}

function start(c) {
  if (c.result === "skip-this-time") return checkBody(c, load(c, "board"));
  if (c.result === "run-issue-setup") {
    const s = load(c, "board");
    c.save({ ...s, phase: "setup" });
    return c.answer("run", [step(`Run /migrate-tracker for ${s.repo}.`), c.then("start", "--input <the same request file>")]);
  }
  const req = parseRequest(c.input);
  const foreign = !req.repo && !onGitHub();
  const repo = targetRepo(req);
  const s = { phase: "board", req, repo, foreign, title: oneLine(req.title).replace(/\s+/g, " "), background: "", changes: "", bypass: false,
    keys: req.finding_keys || [], closes: closesOf(c, repo), files: newFiles(c) };
  if (!foreign && c.cli("bin/github-issues/issue-create-preflight.sh", ["--check-project", "--repo", repo]).code === 1) {
    c.save(s);
    return c.ask("issue-create.no-board", {
      question: `${repo} has no Projects v2 board. Set it up now?`,
      options: ["run-issue-setup: run /migrate-tracker, then check again", "skip-this-time: file without a board, this time only"],
    }, [c.then("start", "--result <run-issue-setup|skip-this-time>")]);
  }
  return checkBody(c, s);
}

module.exports = { start };
