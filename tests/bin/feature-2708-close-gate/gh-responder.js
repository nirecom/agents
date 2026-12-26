"use strict";
// Read side of the gh stub in _kit.sh: answers `gh issue view|list`, `gh pr list`, REST and GraphQL
// from $F2708_SCN/issues/<N>/{title,body,state,labels,parent,children,created,comments/NNN}.
// GraphQL nodes carry a superset of the selected fields. An unknown request exits 90, never an
// empty success.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const SCN = process.env.F2708_SCN;
const SLUG = "fixture-org/fixture-repo";
const args = process.argv.slice(2);
const option = (...names) => {
  const at = args.findIndex((a) => names.includes(a));
  return at === -1 ? "" : args[at + 1];
};

function readIssue(n) {
  const dir = path.join(SCN, "issues", String(n));
  if (!fs.existsSync(dir) || fs.existsSync(path.join(dir, "unreadable"))) return null;
  const read = (f) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\r\n/g, "\n");
  const lines = (f) => read(f).split("\n").filter(Boolean);
  const comments = fs.readdirSync(path.join(dir, "comments")).sort().map((f) => ({
    author: { login: "author-a" }, body: read(`comments/${f}`), createdAt: read("created"),
  }));
  return {
    number: Number(n), title: read("title"), body: read("body"), state: read("state"), createdAt: read("created"),
    labels: lines("labels").map((name) => ({ name })), comments, parent: Number(read("parent")) || null, children: lines("children").map(Number),
  };
}
const numbers = () => fs.readdirSync(path.join(SCN, "issues")).map(Number).sort((a, b) => b - a);

const rest = (i) => ({
  number: i.number, title: i.title, body: i.body, state: i.state.toLowerCase(), created_at: i.createdAt,
  labels: i.labels, comments: i.comments.length, user: { login: "author-a" },
});
const page = (nodes) => ({ totalCount: nodes.length, nodes, pageInfo: { hasNextPage: false, endCursor: null } });
const node = (i, depth = 0) => ({
  __typename: "Issue", id: `I_${i.number}`, number: i.number, title: i.title, body: i.body, state: i.state, createdAt: i.createdAt,
  closedAt: i.state === "CLOSED" ? i.createdAt : null, author: { login: "author-a" }, repository: { nameWithOwner: SLUG },
  labels: page(i.labels), comments: page(i.comments),
  parent: i.parent && depth < 2 ? node(readIssue(i.parent) || { ...i, parent: null }, depth + 1) : null,
  subIssues: page(depth ? [] : i.children.map((c) => node(readIssue(c), 1))),
});

function finish(value) {
  const jq = option("--jq", "-q");
  if (!jq) return process.stdout.write(`${JSON.stringify(value)}\n`);
  const r = spawnSync("jq", ["-rc", jq], { input: JSON.stringify(value), encoding: "utf8", windowsHide: true });
  if (r.error) return die(90, `gh stub: no jq for ${jq}`);
  process.stdout.write(r.stdout.replace(/\r\n/g, "\n"));
  process.exitCode = r.status;
}
function die(code, message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = code;
}

function graphql() {
  let query = "";
  let variables = {};
  if (option("--input")) {
    const body = JSON.parse(fs.readFileSync(option("--input") === "-" ? 0 : option("--input"), "utf8"));
    query = body.query;
    variables = body.variables || {};
  }
  args.forEach((a, at) => {
    if (!/^(-f|-F|--field|--raw-field)$/.test(a)) return;
    const [, key, value] = /^([^=]+)=([\s\S]*)$/.exec(args[at + 1]);
    if (key === "query") query = value;
    else variables[key] = value;
  });
  if (/^\s*mutation/.test(query)) {
    fs.appendFileSync(path.join(SCN, "writes.log"), "gh graphql mutation\n");
    return finish({ data: {} });
  }
  const errors = [];
  const issueOf = (at, n) => {
    const found = readIssue(n);
    if (!found) errors.push({ type: "NOT_FOUND", path: at, message: `Could not resolve to an Issue with the number of ${n}.` });
    return found ? node(found) : null;
  };
  const data = {};
  const repos = [...query.matchAll(/(?:\b(\w+)\s*:\s*)?\brepository\s*\(/g)];
  repos.forEach((found, k) => {
    const repoAlias = found[1] || "repository";
    const chunk = query.slice(found.index, k + 1 < repos.length ? repos[k + 1].index : undefined);
    data[repoAlias] = {};
    for (const m of chunk.matchAll(/(?:\b(\w+)\s*:\s*)?\b(issue|issueOrPullRequest)\s*\(\s*number\s*:\s*(\$?\w+)\s*\)/g)) {
      const n = m[3].startsWith("$") ? variables[m[3].slice(1)] : m[3];
      data[repoAlias][m[1] || m[2]] = issueOf([repoAlias, m[1] || m[2]], n);
    }
  });
  finish(errors.length ? { data, errors } : { data });
  if (errors.length) process.exitCode = 1;
}

function main() {
  const [noun, verb] = args;
  const fields = option("--json").split(",").filter(Boolean);
  const pick = (i) => Object.fromEntries(fields.map((f) => [f, i[f] === undefined ? null : i[f]]));
  if (noun === "pr" && verb === "list") return finish([]);
  if (noun === "issue" && verb === "view") return finish(pick(readIssue(args[2].replace("#", ""))));
  if (noun === "issue" && verb === "list") {
    const label = option("--label", "-l");
    return finish(numbers().map(readIssue).filter((i) => i && i.state === "OPEN" && (!label || i.labels.some((l) => l.name === label))).map(pick));
  }
  if (noun !== "api") return die(90, `gh stub: unanswered: ${args.join(" ")}`);
  if (verb === "graphql") return graphql();
  const m = /repos\/[^/]+\/[^/]+\/(issues|pulls)(?:\/(\d+)(\/comments|\/sub_issues)?)?(?:\?|$)/.exec(args.find((a) => a.includes("repos/")) || "");
  if (!m || m[1] === "pulls") return die(m ? 1 : 90, `gh stub: unanswered: ${args.join(" ")}`);
  if (!m[2]) return finish(numbers().map(readIssue).filter((i) => i && i.state === "OPEN").map(rest));
  const found = readIssue(m[2]);
  if (!found) return die(1, "gh: Not Found (HTTP 404)");
  if (m[3] === "/comments") return finish(found.comments.map((c, k) => ({ id: k + 1, body: c.body, created_at: c.createdAt, user: c.author })));
  if (m[3] === "/sub_issues") return finish(found.children.map((c) => rest(readIssue(c))));
  return finish(rest(found));
}
main();
