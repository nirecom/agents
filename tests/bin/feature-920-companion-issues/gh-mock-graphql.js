"use strict";
// The answers the bash gh mock of ./_lib.sh leaves to node: batched GraphQL queries and every call with --jq. The
// issues come from the same GH_MOCK_* fixtures the bash branches read; the answering is shared with the #1682 js
// tests (../feature-1682-companion/gh-core.js). A candidate named in GH_MOCK_SUBISSUES_<P> has #P as its parent.
const fs = require("node:fs");
const { answer } = require("../feature-1682-companion/gh-core");

const env = process.env;
const json = (name, fallback) => (env[name] && env[name] !== "fail" ? JSON.parse(env[name]) : fallback);
const children = (p) => json(`GH_MOCK_SUBISSUES_${p}`, []);

function parentOf(n) {
  const own = json(`GH_MOCK_ISSUE_${n}`, {}).parent;
  if (own) return own;
  const key = Object.keys(env).find((k) => /^GH_MOCK_SUBISSUES_\d+$/.test(k) && children(k.split("_").pop()).some((c) => c.number === n));
  return key ? { number: Number(key.split("_").pop()) } : null;
}

function issue(n) {
  const view = json(`GH_MOCK_VIEW_${n}`, {});
  const cand = json(`GH_MOCK_CAND_${n}`, {});
  const text = json(`GH_MOCK_BODY_COMMENTS_${n}`, {});
  return {
    title: cand.title || view.title || "", body: text.body || view.body || "", state: cand.state || "OPEN",
    labels: (cand.labels || []).map((l) => l.name), comments: (text.comments || []).map((c) => c.body), parent: parentOf(n),
  };
}

const argv = process.argv.slice(2);
const r = answer(argv, argv.includes("--input") ? fs.readFileSync(0, "utf8") : "", {
  repo: env.GH_MOCK_REPO || "nirecom/agents", primary: null, issue, children,
  search: (tok) => json(`GH_MOCK_SEARCH_${tok.replace(/-/g, "_")}`, []).map((x) => x.number),
});
const failed = (r.numbers || []).some((n) => env[`GH_MOCK_VIEW_${n}`] === "fail");
if (!failed && r.stdout) fs.writeSync(1, r.stdout);
if (failed || r.stderr) fs.writeSync(2, failed ? "mock gh fail\n" : r.stderr);
process.exit(failed ? 1 : r.code);
