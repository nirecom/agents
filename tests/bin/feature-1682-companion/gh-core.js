"use strict";
// The part of the fake gh both test families share (fake-gh.js here, feature-920-companion-issues/gh-mock-graphql.js):
// answer(argv, stdinText, store) -> {kind, code, stdout, stderr, numbers, tok}, no process state touched.
// kind: repo | primary | batch | page | siblings | search | other. store: {repo, primary, issue(n), search(tok), children(n)}.
// A child is {number, state?, repo?}; without repo it lies in store.repo.
const { spawnSync } = require("node:child_process");
const { answer: graphql } = require("./graphql-answer");

const flagValue = (argv, names) => {
  for (let i = 0; i < argv.length; i++) if (names.includes(argv[i])) return argv[i + 1];
  return undefined;
};

// The GraphQL request of a `gh api graphql` call: `--input -` JSON, or -f/-F pairs.
function requestOf(argv, stdinText) {
  if (argv.includes("--input")) {
    try { const b = JSON.parse(stdinText || ""); return { query: b.query, variables: b.variables || {} }; } catch { return { query: "", variables: {} }; }
  }
  const out = { query: "", variables: {} };
  for (let i = 0; i < argv.length; i++) {
    if (!["-f", "-F", "--field", "--raw-field"].includes(argv[i])) continue;
    const [, k, v] = /^([^=]+)=([\s\S]*)$/.exec(argv[i + 1] || "") || [];
    if (k === "query") out.query = v;
    else if (k) out.variables[k] = /^(-F|--field)$/.test(argv[i]) && /^\d+$/.test(v) ? Number(v) : v;
  }
  return out;
}

// jq runs over each of the documents in turn and its outputs follow one another, as gh does per page.
function jqOver(expr, documents) {
  const input = documents.map((d) => `${JSON.stringify(d)}\n`).join("");
  const r = spawnSync("jq", ["-r", expr], { input, encoding: "utf8", windowsHide: true });
  return { code: r.status === 0 ? 0 : 1, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
}

function withJq(argv, value) {
  const expr = flagValue(argv, ["--jq", "-q"]);
  return expr === undefined ? { code: 0, stdout: `${JSON.stringify(value)}\n`, stderr: "" } : jqOver(expr, [value]);
}

// A REST list comes 30 rows a page (per_page changes that, up to 100). Without --paginate gh reads the first page only;
// with it, --jq is applied to every page, and without --jq the pages come joined into one array.
function restList(argv, route, rows) {
  const size = Math.min(Number((/[?&]per_page=(\d+)/.exec(route) || [])[1] || 30), 100);
  const pages = [rows.slice(0, size)];
  if (argv.includes("--paginate")) for (let i = size; i < rows.length; i += size) pages.push(rows.slice(i, i + size));
  const expr = flagValue(argv, ["--jq", "-q"]);
  return expr === undefined ? withJq(argv, pages.flat()) : jqOver(expr, pages);
}

function answer(argv, stdinText, store) {
  if (argv[0] === "repo" && argv[1] === "view") return { kind: "repo", ...withJq(argv, { nameWithOwner: store.repo }) };
  if (argv[0] === "issue" && argv[1] === "list") {
    const tok = String(flagValue(argv, ["--search", "-S"]) || "").replace(/"/g, "").split(/\s+/)[0];
    const limit = Number(flagValue(argv, ["--limit", "-L"]) || 30);
    const rows = store.search(tok).slice(0, limit).map((number) => ({ number }));
    return { kind: "search", tok, ...withJq(argv, rows) };
  }
  if (argv[0] === "api" && argv[1] === "graphql") {
    const req = requestOf(argv, stdinText);
    const { numbers, paged, ...body } = graphql(req.query, req.variables, store, store.repo);
    const kind = paged ? "page" : numbers.length === 1 && numbers[0] === store.primary ? "primary" : "batch";
    const out = withJq(argv, body);
    if (body.errors) return { kind, numbers, code: 1, stdout: out.stdout, stderr: `gh: ${body.errors[0].message}\n` };
    return { kind, numbers, ...out };
  }
  const sub = argv[0] === "api" && argv.map((a) => /(?:^|\/)repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/sub_issues/.exec(a)).find(Boolean);
  if (sub) {
    const rows = store.children(Number(sub[2])).map((c) => ({
      number: c.number, state: c.state || "open", repository_url: `https://api.github.com/repos/${c.repo || store.repo}`,
    }));
    return { kind: "siblings", numbers: [Number(sub[2])], ...restList(argv, sub.input, rows) };
  }
  return { kind: "other", code: 1, stdout: "", stderr: `fake gh: no answer for ${argv.slice(0, 2).join(" ")}\n` };
}

module.exports = { answer };
