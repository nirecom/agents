"use strict";
// The fake GitHub of the #2708 survey-flow tests: answer(world, args, stdin) returns what the real
// `gh <args>` prints for one repo. A world is {repo, issues:{N:{title, body, state, labels, comments,
// createdAt, parent, children}}, prs:{N:{title, body, state, headRefName, mergeCommit, createdAt}},
// fail:[{match, stdout?}]}. `issue view`, REST (`api --paginate` included) and GraphQL answer from the
// same data, so the test does not depend on which one the code uses.
// Result: {status, stdout, stderr, write, unanswered}. A request the model does not know is
// unanswered (exit 90), never an empty success.

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { execute, connection, NOT_FOUND } = require("./graphql");

const VALUE_FLAGS = new Set([
  "-X", "--method", "-f", "--raw-field", "-F", "--field", "-H", "--header", "-q", "--jq", "--input", "--hostname",
  "--cache", "-R", "--repo", "--json", "-L", "--limit", "-s", "--state", "-l", "--label", "-S", "--search", "-b", "--body",
  "--body-file", "-t", "--title", "-r", "--reason", "-c", "--comment", "--add-label", "--remove-label",
]);
const LONG = { "-X": "--method", "-f": "--raw-field", "-F": "--field", "-q": "--jq", "-R": "--repo", "-L": "--limit", "-s": "--state", "-l": "--label", "-S": "--search" };
const WRITE_VERBS = /^(issue|pr) (comment|edit|close|reopen|create|delete|lock|unlock|pin|merge|ready|review|transfer)\b|^(label|project|release|repo) (create|edit|delete|item-edit|item-add|item-create|close|unlink)\b/;

function parseArgs(args) {
  const flags = {};
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const eq = /^(--[a-z-]+)=([\s\S]*)$/.exec(args[i]);
    const name = eq ? eq[1] : args[i];
    if (!eq && !name.startsWith("-")) { pos.push(name); continue; }
    const value = eq ? eq[2] : VALUE_FLAGS.has(name) ? args[++i] : true;
    const key = LONG[name] || name;
    (flags[key] = flags[key] || []).push(value);
  }
  return { flags, pos, one: (k) => (flags[k] ? flags[k][flags[k].length - 1] : undefined) };
}

const url = (w, kind, n) => `https://github.com/${w.repo}/${kind}/${n}`;
const upper = (s) => String(s || "OPEN").toUpperCase();
const sortDesc = (rows) => Object.keys(rows || {}).map(Number).sort((a, b) => b - a);

// The `--json` shape of gh, the REST shape, and the GraphQL node of one issue or PR.
function cliRow(w, n, pr) {
  const it = pr ? w.prs[n] : w.issues[n];
  const row = {
    number: n, title: it.title, body: it.body, state: upper(it.state), createdAt: it.createdAt, updatedAt: it.createdAt,
    closedAt: it.closedAt || null, url: url(w, pr ? "pull" : "issues", n), author: { login: "author-a" }, id: `ID_${n}`,
    labels: (it.labels || []).map((name) => ({ name, id: `L_${name}`, color: "ededed", description: "" })),
    comments: (it.comments || []).map((c) => ({ author: { login: c.author }, body: c.body, createdAt: c.createdAt })),
  };
  if (!pr) return Object.assign(row, { stateReason: "", closed: row.state === "CLOSED" });
  return Object.assign(row, {
    mergedAt: it.mergedAt || null, mergeCommit: it.mergeCommit ? { oid: it.mergeCommit } : null, headRefName: it.headRefName || "topic",
    baseRefName: it.baseRefName || "main", isDraft: false, isCrossRepository: false, closingIssuesReferences: it.closing || [],
  });
}

function restRow(w, n, pr) {
  const it = pr ? w.prs[n] : w.issues[n];
  const row = {
    number: n, title: it.title, body: it.body === "" ? null : it.body, state: upper(it.state) === "OPEN" ? "open" : "closed",
    created_at: it.createdAt, updated_at: it.createdAt, closed_at: it.closedAt || null, user: { login: "author-a" },
    html_url: url(w, pr ? "pull" : "issues", n), labels: (it.labels || []).map((name) => ({ name })), comments: (it.comments || []).length,
  };
  if (pr) row.pull_request = { url: `https://api.github.com/repos/${w.repo}/pulls/${n}`, merged_at: it.mergedAt || null };
  return row;
}

function node(w, n, pr) {
  const it = pr ? w.prs[n] : w.issues[n];
  const base = cliRow(w, n, pr);
  const login = (name) => ({ __typename: "User", login: name });
  return Object.assign(base, {
    __typename: pr ? "PullRequest" : "Issue",
    author: login("author-a"),
    merged: pr ? base.state === "MERGED" : undefined,
    repository: { __typename: "Repository", nameWithOwner: w.repo },
    labels: connection((it.labels || []).map((name) => ({ __typename: "Label", name }))),
    comments: connection((it.comments || []).map((c) => ({ __typename: "IssueComment", body: c.body, createdAt: c.createdAt, author: login(c.author) }))),
    parent: () => (it.parent ? node(w, it.parent, false) : null),
    subIssues: connection((it.children || []).map((c) => node(w, c, false))),
    projectItems: connection([]),
    closingIssuesReferences: connection(it.closing || []),
  });
}

function repositoryNode(w) {
  const has = (rows, n) => Object.prototype.hasOwnProperty.call(rows || {}, n);
  const states = (rows, pr) => (a) => connection(sortDesc(rows).filter((n) => !a.states || [].concat(a.states).includes(upper(rows[n].state)))
    .map((n) => node(w, n, pr)))(a);
  return {
    __typename: "Repository", nameWithOwner: w.repo,
    issue: ({ number }) => (has(w.issues, number) ? node(w, number, false) : NOT_FOUND),
    pullRequest: ({ number }) => (has(w.prs, number) ? node(w, number, true) : NOT_FOUND),
    issueOrPullRequest: ({ number }) => (has(w.issues, number) ? node(w, number, false) : has(w.prs, number) ? node(w, number, true) : NOT_FOUND),
    issues: states(w.issues, false),
    pullRequests: states(w.prs, true),
    projectsV2: connection([]),
  };
}

// gh's --jq. The two expressions the repo's own helpers send are answered here, so the suite needs no
// jq binary for them; anything else goes to jq.
function jq(expr, value) {
  if (expr.includes("total: length")) {
    return { status: 0, stdout: `${JSON.stringify({ open: value.filter((r) => r.state === "open").length, total: value.length })}\n` };
  }
  if (expr.includes("projectsV2")) return { status: 0, stdout: "0\n" };
  const r = spawnSync("jq", ["-rc", expr], { input: JSON.stringify(value), encoding: "utf8", windowsHide: true });
  if (r.error) return unknown(`no jq for ${expr}`);
  return { status: r.status, stdout: r.stdout.replace(/\r\n/g, "\n"), stderr: r.stderr };
}

const json = (value) => ({ status: 0, stdout: `${JSON.stringify(value)}\n` });
const failed = (stderr) => ({ status: 1, stdout: "", stderr });
const unknown = (what) => ({ status: 90, stdout: "", stderr: `fake gh: unanswered: ${what}`, unanswered: true });
const render = (value, a) => (a.one("--jq") ? jq(a.one("--jq"), value) : json(value));

function graphql(w, a, stdin) {
  const vars = {};
  let query = null;
  if (a.one("--input")) {
    const body = JSON.parse(a.one("--input") === "-" ? stdin : fs.readFileSync(a.one("--input"), "utf8"));
    query = body.query;
    Object.assign(vars, body.variables);
  }
  for (const kind of ["--raw-field", "--field"]) {
    for (const pair of a.flags[kind] || []) {
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const raw = pair.slice(at + 1) === "@-" ? stdin : pair.slice(at + 1);
      if (name === "query") query = raw;
      else vars[name] = kind === "--field" && /^\d+$/.test(raw) ? Number(raw) : raw;
    }
  }
  const root = {
    repository: ({ owner, name }) => (`${owner}/${name}`.toLowerCase() === w.repo.toLowerCase() ? repositoryNode(w) : NOT_FOUND),
  };
  const { kind, body } = execute(query, vars, root);
  const out = render(body, a);
  return Object.assign(out, { write: kind === "mutation", status: body.errors ? 1 : out.status });
}

function rest(w, a) {
  const [rawPath, rawQuery = ""] = a.pos[1].replace(/^\//, "").split("?");
  const method = (a.one("--method") || (a.flags["--field"] || a.flags["--raw-field"] || a.flags["--input"] ? "POST" : "GET")).toUpperCase();
  if (method !== "GET") return Object.assign(json({}), { write: true });
  const params = new URLSearchParams(rawQuery);
  for (const pair of [...(a.flags["--field"] || []), ...(a.flags["--raw-field"] || [])]) params.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
  const m = /^repos\/([^/]+\/[^/]+)\/(issues|pulls)(?:\/(\d+)(?:\/(comments|sub_issues))?)?$/.exec(rawPath.replace("{owner}/{repo}", w.repo));
  if (!m) return unknown(rawPath);
  if (m[1].toLowerCase() !== w.repo.toLowerCase()) return failed("gh: Not Found (HTTP 404)");
  const n = m[3] ? Number(m[3]) : null;
  const it = n === null ? null : (w.issues[n] || (w.prs || {})[n]);
  if (n !== null && !it) return failed("gh: Not Found (HTTP 404)");
  if (n !== null && !m[4]) {
    const pr = !w.issues[n];
    const extra = m[2] === "pulls" ? { merged: Boolean(it.mergedAt), merged_at: it.mergedAt || null, merge_commit_sha: it.mergeCommit || null, base: { ref: it.baseRefName || "main" } } : {};
    return render(Object.assign(restRow(w, n, pr), extra), a);
  }
  let rows;
  if (m[4] === "comments") rows = (it.comments || []).map((c, k) => ({ id: k + 1, user: { login: c.author }, body: c.body, created_at: c.createdAt }));
  else if (m[4] === "sub_issues") rows = (it.children || []).map((c) => restRow(w, c, false));
  else {
    const all = [...sortDesc(m[2] === "issues" ? w.issues : {}).map((k) => restRow(w, k, false)), ...sortDesc(w.prs).map((k) => restRow(w, k, true))];
    const want = params.get("state") || "open";
    rows = all.sort((x, y) => y.number - x.number).filter((r) => want === "all" || r.state === want);
  }
  const size = Math.min(100, Number(params.get("per_page") || 30));
  const pages = [];
  for (let i = 0; i === 0 || i < rows.length; i += size) pages.push(rows.slice(i, i + size));
  if (!a.flags["--paginate"]) return render(pages[Number(params.get("page") || 1) - 1] || [], a);
  if (a.flags["--slurp"]) return json(pages);
  if (!a.one("--jq")) return json(rows);
  const outs = pages.map((p) => jq(a.one("--jq"), p));
  return outs.find((o) => o.status !== 0) || { status: 0, stdout: outs.map((o) => o.stdout).join("") };
}

function command(w, a, args) {
  const [noun, verb, target] = a.pos;
  if (noun === "auth") return { status: 0, stdout: "github.com\n  - Token scopes: 'gist', 'project', 'read:org', 'repo'\n" };
  const repo = a.one("--repo");
  if (repo && repo.toLowerCase() !== w.repo.toLowerCase()) return failed("GraphQL: Could not resolve to a Repository");
  const pick = (row) => {
    const fields = String(a.one("--json") || "").split(",");
    const bad = fields.find((f) => !(f in row));
    if (bad !== undefined) throw new Error(`Unknown JSON field: "${bad}"`);
    return Object.fromEntries(fields.map((f) => [f, row[f]]));
  };
  if (noun === "repo" && verb === "view") return render(pick({ nameWithOwner: w.repo, defaultBranchRef: { name: "main" }, url: `https://github.com/${w.repo}` }), a);
  if (noun !== "issue" && noun !== "pr") return unknown(args.join(" "));
  if (verb === "view") {
    const n = Number(String(target).replace(/^.*\//, "").replace("#", ""));
    const pr = noun === "pr" || !w.issues[n];
    if (!(pr ? w.prs || {} : w.issues)[n]) return failed(`GraphQL: Could not resolve to an issue or pull request with the number of ${n}.`);
    return render(pick(cliRow(w, n, pr)), a);
  }
  if (verb !== "list") return unknown(args.join(" "));
  const rows = (noun === "pr" ? w.prs : w.issues) || {};
  const want = upper(a.one("--state") || "open");
  const list = sortDesc(rows).filter((n) => want === "ALL" || upper(rows[n].state) === want)
    .filter((n) => !a.flags["--label"] || a.flags["--label"].every((l) => (rows[n].labels || []).includes(l)));
  return render(list.slice(0, Number(a.one("--limit") || 30)).map((n) => pick(cliRow(w, n, noun === "pr"))), a);
}

function answer(w, args, stdin) {
  const a = parseArgs(args);
  const text = `${args.join(" ")}\n${stdin || ""}`;
  const verb = a.pos.slice(0, 2).join(" ");
  const base = { status: 0, stdout: "", stderr: "", write: WRITE_VERBS.test(verb), unanswered: false };
  const hit = (w.fail || []).find((f) => new RegExp(f.match).test(text));
  if (hit) return Object.assign(base, { status: 1, stdout: hit.stdout || "", stderr: "gh: Server Error (HTTP 502)" });
  if (base.write) return base;
  if (a.pos[0] === "stub-probe") return Object.assign(base, { stdout: "fake-gh-2708\n" });
  try {
    if (a.pos[0] !== "api") return Object.assign(base, command(w, a, args));
    return Object.assign(base, a.pos[1] === "graphql" ? graphql(w, a, stdin || "") : rest(w, a));
  } catch (e) {
    return Object.assign(base, unknown(`${args.join(" ").slice(0, 300)}: ${e.message}`));
  }
}

module.exports = { answer };
