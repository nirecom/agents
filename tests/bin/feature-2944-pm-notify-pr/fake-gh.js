"use strict";
// Fake gh of the #2944 tests: answers the pull request reads itself and hands every other call to the shared
// fake (../feature-2941-pm-state-cli/fake-gh.js) in this same process, so one gh call stays one node start.
// $PM2944_PRS names a JSON file {prs: {"o/r#N": "MERGED"|"OPEN"|"CLOSED"|"FAIL"}, links: {"o/r#N": ["o/r#M"]}}:
// a PR that is absent is a NOT_FOUND alias, FAIL fails the whole call; links are the closing PRs of an issue.
const fs = require("node:fs");
const path = require("node:path");

const args = process.argv.slice(2);
const cfg = Object.assign({ prs: {}, links: {} }, JSON.parse(fs.readFileSync(process.env.PM2944_PRS, "utf8")));
const stdin = args.includes("--input") ? fs.readFileSync(0, "utf8") : "";
let query = "";
try { query = JSON.parse(stdin).query || ""; } catch (_) { query = ""; }

const REPO = /(\w+)\s*:\s*repository\s*\(\s*owner\s*:\s*"([^"]+)"\s*,\s*name\s*:\s*"([^"]+)"\s*\)/;
const each = (kind) => {
  const re = new RegExp(`${REPO.source}|(\\w+)\\s*:\\s*${kind}\\s*\\(\\s*number\\s*:\\s*(\\d+)\\s*\\)`, "g");
  const out = [];
  let at = null;
  for (let m = re.exec(query); m; m = re.exec(query)) {
    if (m[1]) at = { alias: m[1], repo: `${m[2]}/${m[3]}`.toLowerCase() };
    else if (at) out.push({ path: [at.alias, m[4]], repo: at.repo, number: Number(m[5]) });
  }
  return out;
};
const prNode = (repo, number, state) => ({ number, state, title: `PR ${number}`, url: `https://github.com/${repo}/pull/${number}`, repository: { nameWithOwner: repo } });

const asked = each("pullRequest");
if (asked.length > 0) {
  fs.appendFileSync(process.env.PM_FAKE_GH_LOG, `${JSON.stringify(args.concat([`stdin-query=${query}`]))}\n`);
  const data = {};
  const errors = [];
  for (const { path: p, repo, number } of asked) {
    const state = cfg.prs[`${repo}#${number}`];
    if (state === "FAIL") { process.stderr.write("fake gh: HTTP 502\n"); process.exit(1); }
    data[p[0]] = Object.assign(data[p[0]] || {}, { [p[1]]: state ? prNode(repo, number, state) : null });
    if (!state) errors.push({ type: "NOT_FOUND", path: p, message: "fake missing pull request" });
  }
  process.stdout.write(`${JSON.stringify(errors.length > 0 ? { data, errors } : { data })}\n`);
  process.exit(errors.length > 0 ? 1 : 0);
}

const readFile = fs.readFileSync;
fs.readFileSync = (f, ...rest) => (f === 0 ? stdin : readFile(f, ...rest));
if (query.includes("closedByPullRequestsReferences")) {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (text) => {
    const body = JSON.parse(text);
    for (const { path: p, repo, number } of each("issue")) {
      const node = body.data[p[0]] && body.data[p[0]][p[1]];
      const linked = (cfg.links[`${repo}#${number}`] || []).map((k) => prNode(k.split("#")[0], Number(k.split("#")[1]), cfg.prs[k] || "OPEN"));
      if (node) node.closedByPullRequestsReferences = { nodes: linked, totalCount: linked.length, pageInfo: { hasNextPage: false } };
    }
    return write(`${JSON.stringify(body)}\n`);
  };
}
require(path.join(__dirname, "..", "feature-2941-pm-state-cli", "fake-gh.js"));
