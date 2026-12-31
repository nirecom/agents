"use strict";
// Pull requests named by a PM notification (#2944): the ref a caller gives, and the state GitHub has for it.
// A GitHub PR is {repo:"owner/repo", number}. A GitLab MR is {repo:"<project path>", number, url}: the url tells it
// from a GitHub PR of the same name, and its state is never read.

const C = require("./common");
const { batchedGraphql, refKey } = require("../forge-issue-links");

const NAME = "[A-Za-z0-9._-]+";
const TAIL = "(?:[/?#].*)?";
const SHORT_RE = new RegExp(`^(${NAME}/${NAME})#([1-9][0-9]*)$`);
const PR_URL_RE = new RegExp(`^https://github\\.com/(${NAME}/${NAME})/pull/([1-9][0-9]*)${TAIL}$`);
const MR_URL_RE = new RegExp(`^(https?://${NAME}(?::[0-9]+)?/(${NAME}(?:/${NAME})+)/-/merge_requests/([1-9][0-9]*))${TAIL}$`);
const STATES = ["MERGED", "OPEN", "CLOSED"];

// parsePr(value) -> the PR of a PR URL, an MR URL or owner/repo#N; anything else is a usage error.
function parsePr(value) {
  const v = String(value);
  const pr = PR_URL_RE.exec(v) || SHORT_RE.exec(v);
  if (pr) return { repo: pr[1], number: Number(pr[2]) };
  const mr = MR_URL_RE.exec(v);
  if (mr) return { repo: mr[2], number: Number(mr[3]), url: mr[1] };
  return C.fail(2, `not a pull request: ${value}`, ["REASON=usage"]);
}

const prKey = (pr) => (pr.url ? pr.url.toLowerCase() : refKey(pr.repo, pr.number));
const samePr = (a, b) => Boolean(a && b) && prKey(a) === prKey(b);

// prStatesOf(prs, {deadlineAt, spawnSync?}) -> {[refKey]: "MERGED"|"OPEN"|"CLOSED" | {ok:false, reason}}, one batched read.
function prStatesOf(prs, opts) {
  const github = prs.filter((p) => !p.url);
  const read = (node) => (STATES.includes(node.state) ? node.state : { ok: false, reason: "parse_failed" });
  const r = batchedGraphql(github, { node: "pullRequest", fields: "number state", readNode: read }, opts);
  const out = {};
  for (const p of github) {
    const key = refKey(p.repo, p.number);
    out[key] = r.ok ? r.results[key] : { ok: false, reason: r.reason };
  }
  for (const p of prs) if (p.url) out[refKey(p.repo, p.number)] = { ok: false, reason: "not-github" };
  return out;
}

module.exports = { parsePr, prKey, samePr, prStatesOf };
