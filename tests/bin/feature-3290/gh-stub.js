"use strict";
// The gh of the feature-3290 tests: node gh-stub.js <gh args>. It serves $F3290_WORLD/world.json
// ({repo, issues: {N: {state, title, labels, children, comments, fail}}}) and appends every call to
// calls.log and every write attempt to writes.log. issue.fail lists the reads that break: "view",
// "comments", "sub_issues"; labels: null is an answer without labels. world.failWrites is a list of
// regexes over the command line. Lists come in pages, as from GitHub. Unknown requests exit 90.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const DIR = process.env.F3290_WORLD;
const FILE = path.join(DIR, "world.json");
const world = JSON.parse(fs.readFileSync(FILE, "utf8"));
const args = process.argv.slice(2);
const line = args.join(" ").replace(/\r?\n/g, "\\n");
const log = (name, more = "") => fs.appendFileSync(path.join(DIR, name), `${line}${more}\n`);

class Stop extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const option = (...names) => {
  for (let i = 0; i < args.length; i++) {
    if (names.includes(args[i])) return args[i + 1];
    const joined = names.find((n) => n.startsWith("--") && args[i].startsWith(`${n}=`));
    if (joined) return args[i].slice(joined.length + 1);
  }
  return undefined;
};
const readBody = (file) => fs.readFileSync(file === "-" ? 0 : file, "utf8");

function fields() {
  const out = {};
  args.forEach((a, i) => {
    if (!/^(-f|-F|--field|--raw-field)$/.test(a)) return;
    const [, key, value] = /^([^=]+)=([\s\S]*)$/.exec(args[i + 1]);
    out[key] = /^(-F|--field)$/.test(a) && value.startsWith("@") ? readBody(value.slice(1)) : value;
  });
  const input = option("--input");
  return input ? { ...JSON.parse(readBody(input)), ...out } : out;
}

function issueOf(n) {
  const found = world.issues[String(n).replace("#", "")];
  if (!found) throw new Stop(1, "GraphQL: Could not resolve to an issue");
  return { number: Number(String(n).replace("#", "")), title: `issue ${n}`, labels: [], children: [], comments: [], fail: [], ...found };
}
const breakOn = (issue, what) => {
  if (issue.fail.includes(what)) throw new Stop(1, "gh: HTTP 502 (stub)");
};
const labelsOf = (i) => (i.labels === null ? null : i.labels.map((name) => ({ name })));

function print(value) {
  const jq = option("--jq", "-q");
  if (!jq) return process.stdout.write(`${JSON.stringify(value)}\n`);
  const r = spawnSync("jq", ["-rc", jq], { input: JSON.stringify(value), encoding: "utf8", windowsHide: true });
  if (r.error) throw new Stop(90, "gh stub: jq is not installed");
  process.stdout.write(r.stdout.replace(/\r\n/g, "\n"));
  if (r.status !== 0) throw new Stop(1, r.stderr);
}

function write(verb, n, body) {
  log("writes.log");
  if ((world.failWrites || []).some((re) => new RegExp(re).test(line))) throw new Stop(1, "gh: HTTP 403 (stub)");
  const issue = world.issues[n];
  if (verb === "close") issue.state = "CLOSED";
  if (verb === "comment") (issue.comments = issue.comments || []).push({ body, association: "OWNER" });
  fs.writeFileSync(FILE, JSON.stringify(world));
}

function issueCommand(verb, n) {
  if (verb !== "view") {
    const file = option("--body-file", "-F");
    write(verb, String(n).replace("#", ""), file ? readBody(file) : option("--body", "-b"));
    return process.stdout.write(`https://github.com/${world.repo}/issues/${n}\n`);
  }
  const issue = issueOf(n);
  breakOn(issue, "view");
  const wanted = (option("--json") || "").split(",").filter(Boolean);
  if (wanted.includes("comments")) breakOn(issue, "comments");
  const all = {
    number: issue.number, title: issue.title, state: issue.state, body: "", labels: labelsOf(issue),
    comments: issue.comments.map((c, k) => ({ id: `IC_${k}`, author: { login: c.login || "someone" }, authorAssociation: c.association, body: c.body })),
  };
  return print(Object.fromEntries(wanted.map((f) => [f, all[f]])));
}

const restComment = (c, k) => ({ id: k + 1, user: { login: c.login || "someone" }, author_association: c.association, body: c.body });
const child = (n) => issueOf(n);
const restIssue = (i) => ({ number: i.number, title: i.title, state: i.state.toLowerCase(), labels: labelsOf(i) });

function rest(endpoint) {
  const m = /repos\/[^/]+\/[^/]+\/issues\/(\d+)(?:\/(comments|sub_issues))?(?:\?(.*))?$/.exec(endpoint);
  if (!m) throw new Stop(90, `gh stub: unanswered: ${line}`);
  const [, n, list, search = ""] = m;
  const sent = fields();
  const method = (option("-X", "--method") || (Object.keys(sent).length ? "POST" : "GET")).toUpperCase();
  if (method !== "GET") {
    write(list === "comments" ? "comment" : "edit", n, sent.body);
    return print({ id: 1, html_url: `https://github.com/${world.repo}/issues/${n}#issuecomment-1` });
  }
  const issue = issueOf(n);
  if (!list) { breakOn(issue, "view"); return print(restIssue(issue)); }
  breakOn(issue, list);
  const rows = list === "comments" ? issue.comments.map(restComment) : issue.children.map(child).map(restIssue);
  const query = { ...Object.fromEntries(new URLSearchParams(search)), ...sent };
  const size = Math.min(Number(query.per_page) || 30, 100);
  const pages = [];
  for (let at = 0; at === 0 || at < rows.length; at += size) pages.push(rows.slice(at, at + size));
  if (!args.includes("--paginate")) return print(pages[(Number(query.page) || 1) - 1] || []);
  return args.includes("--slurp") ? print(pages) : pages.forEach(print);
}

// One connection of one issue: `comments(first: N, after: $x)` or `subIssues(first: N, after: $x)`.
function connection(query, name, rows, cursors) {
  const m = new RegExp(`\\b${name}\\s*\\(([^)]*)\\)`).exec(query);
  if (!m) return undefined;
  const size = Math.min(Number((/first\s*:\s*(\d+)/.exec(m[1]) || [])[1]) || 100, 100);
  const after = (/after\s*:\s*\$(\w+)/.exec(m[1]) || [])[1];
  const at = Number(cursors[after]) || 0;
  const end = at + size;
  return { totalCount: rows.length, nodes: rows.slice(at, end), pageInfo: { hasNextPage: end < rows.length, endCursor: String(end) } };
}

function graphql() {
  const sent = fields();
  const values = { ...sent, ...(sent.variables || {}) };
  const { query } = sent;
  if (/^\s*mutation/.test(query)) throw new Stop(90, `gh stub: unanswered mutation: ${line}`);
  const asked = /\bissue\s*\(\s*number\s*:\s*(\$?\w+)/.exec(query);
  if (!asked) throw new Stop(90, `gh stub: unanswered: ${line}`);
  const issue = issueOf(asked[1].startsWith("$") ? values[asked[1].slice(1)] : asked[1]);
  if (/\bcomments\s*\(/.test(query)) breakOn(issue, "comments");
  if (/\bsubIssues\s*\(/.test(query)) breakOn(issue, "sub_issues");
  for (;;) {
    const node = { number: issue.number, title: issue.title, state: issue.state, labels: { nodes: labelsOf(issue) } };
    node.comments = connection(query, "comments", issue.comments.map((c) => ({ author: { login: c.login || "someone" }, authorAssociation: c.association, body: c.body })), values);
    node.subIssues = connection(query, "subIssues", issue.children.map(child).map((c) => ({ number: c.number, title: c.title, state: c.state })), values);
    print({ data: { repository: { issue: node } } });
    const { pageInfo } = node.comments || node.subIssues || { pageInfo: {} };
    if (!args.includes("--paginate") || !pageInfo.hasNextPage) return;
    values.endCursor = pageInfo.endCursor;
  }
}

function main() {
  log("calls.log", process.env.GH_REPO ? ` GH_REPO=${process.env.GH_REPO}` : "");
  const [noun, verb] = args;
  if (noun === "auth") return undefined;
  if (noun === "repo" && verb === "view") return print({ nameWithOwner: world.repo });
  if (noun === "issue" && args[2]) return issueCommand(verb, args[2]);
  if (noun === "api" && verb === "graphql") return graphql();
  if (noun === "api") return rest(args.slice(1).find((a) => a.includes("repos/")) || "");
  throw new Stop(90, `gh stub: unanswered: ${line}`);
}

try {
  main();
} catch (e) {
  process.stderr.write(`${e.message}\n`);
  process.exitCode = e.code || 90;
}
