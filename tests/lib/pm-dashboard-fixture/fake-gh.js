"use strict";
// The gh of tests/lib/pm-dashboard-fixture.js: it reads the query it is given and answers from the JSON model named
// by T2944_GH_MODEL, so a caller may batch, order and name its fields as it likes. Not a test on its own.
//   model: {issues: {"owner/repo#N": {state, title, prs: [{number, state, repo}]} | "error"},
//           wip: {"owner/repo#N": "same"|"other"|"unknown"}, issuesFail, wipFail}
// An issue the model does not hold is NOT_FOUND; one without a wip value has no holder. Each call is logged as a line.
// Run as a script by the bash `gh`, and as a preload by gh.exe (a node copy) on Windows; inert in any other process.

const fs = require("node:fs");
const path = require("node:path");

const BOARD = { project: "PVT_fixture", status: "FIELD_status", sid: "FIELD_sid" };
const OTHER_SESSION = "0ddba11a-0000-4000-8000-00000000beef";

const keyOf = (repo, n) => `${repo.toLowerCase()}#${n}`;
const log = (rec) => fs.appendFileSync(process.env.T2944_GH_LOG, `${JSON.stringify(rec)}\n`);
function finish(body, code, err) {
  if (body) fs.writeSync(1, `${JSON.stringify(body)}\n`);
  if (err) fs.writeSync(2, `${err}\n`);
  process.exit(code);
}

function issueNode(n, issue) {
  const prs = (issue.prs || []).map((p) => ({
    number: p.number, state: p.state, isDraft: false, merged: p.state === "MERGED", url: `https://github.com/${p.repo}/pull/${p.number}`,
    repository: { nameWithOwner: p.repo, name: p.repo.split("/")[1], owner: { login: p.repo.split("/")[0] } },
  }));
  return { number: n, state: issue.state || "OPEN", title: issue.title === undefined ? `Issue ${n}` : issue.title,
    closedByPullRequestsReferences: { totalCount: prs.length, nodes: prs, pageInfo: { hasNextPage: false, endCursor: null } } };
}

// The batched issue read: aliased repositories, each holding aliased issues.
function answerIssues(model, query) {
  const asked = [];
  const data = {};
  const errors = [];
  let at = null;
  for (const m of query.matchAll(/(\w+): repository\(owner: "([^"]+)", name: "([^"]+)"\)|(\w+): issue\(number: (\d+)\)/g)) {
    if (m[1]) { at = { alias: m[1], repo: `${m[2]}/${m[3]}` }; data[at.alias] = data[at.alias] || {}; continue; }
    const key = keyOf(at.repo, m[5]);
    asked.push(key);
    const issue = model.issues[key];
    const readable = issue && issue !== "error";
    data[at.alias][m[4]] = readable ? issueNode(Number(m[5]), issue) : null;
    if (!readable) errors.push({ type: issue ? "SERVICE_UNAVAILABLE" : "NOT_FOUND", path: [at.alias, m[4]], message: "fixture" });
  }
  log({ kind: "issues", asked });
  if (model.issuesFail) finish(null, 1, "HTTP 502: Bad Gateway (https://api.github.com/graphql)");
  finish(errors.length > 0 ? { data, errors } : { data }, errors.length > 0 ? 1 : 0);
}

// The board read of wip-state.sh: one repository, issues aliased i<N>.
function answerWip(model, fields) {
  const repo = `${fields.owner}/${fields.repo}`;
  const repository = {};
  const errors = [];
  const asked = [];
  for (const m of fields.query.matchAll(/(i\d+): issue\(number: (\d+)\)/g)) {
    const key = keyOf(repo, m[2]);
    const verdict = model.wip[key];
    asked.push(key);
    if (verdict === "unknown") {
      repository[m[1]] = null;
      errors.push({ type: "SERVICE_UNAVAILABLE", path: ["repository", m[1]], message: "fixture" });
      continue;
    }
    const holder = verdict === "same" ? process.env.CLAUDE_CODE_SESSION_ID : OTHER_SESSION;
    const card = { project: { id: BOARD.project }, fieldValues: { nodes: [
      { name: "In Progress", field: { id: BOARD.status } }, { text: holder, field: { id: BOARD.sid } }] } };
    repository[m[1]] = { projectItems: { nodes: verdict ? [card] : [] } };
  }
  log({ kind: "wip", repo, asked });
  if (model.wipFail) finish(null, 1, "HTTP 502: Bad Gateway (https://api.github.com/graphql)");
  finish(errors.length > 0 ? { data: { repository }, errors } : { data: { repository } }, errors.length > 0 ? 1 : 0);
}

function run(args) {
  const model = JSON.parse(fs.readFileSync(process.env.T2944_GH_MODEL, "utf8"));
  const input = args.indexOf("--input");
  if (args[0] === "api" && args[1] === "graphql" && input > 0 && args[input + 1] === "-") {
    answerIssues(model, JSON.parse(fs.readFileSync(0, "utf8")).query);
  }
  const fields = {};
  args.forEach((a, i) => {
    const m = args[i - 1] === "-f" ? /^(\w+)=([\s\S]*)$/.exec(a) : null;
    if (m) fields[m[1]] = m[2];
  });
  if (args[1] === "graphql" && fields.query && fields.query.includes("projectItems")) answerWip(model, fields);
  log({ kind: "unexpected", args });
  finish(null, 1, `fake gh: unexpected call: ${args.join(" ")}`);
}

module.exports = { BOARD, SELF: __filename };

if (/^gh(\.exe)?$/i.test(path.basename(process.execPath))) {
  run((process.argv[1] ? [path.basename(process.argv[1])] : []).concat(process.argv.slice(2)));
} else if (process.argv[1] && path.resolve(process.argv[1]) === __filename && process.argv[2] === "run") {
  run(process.argv.slice(3));
}
