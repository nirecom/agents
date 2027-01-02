"use strict";
// bin/worker-dispatch/workers/commit-push/pr/body.js
//
// The text half of the PR step: the title cut, the `Closes` / `Refs` lines, the
// issue-close-pr-of markers, and the check that a refs_issues entry would not be
// closed after all. No process is spawned here; the caller supplies the origin repo.

const { readCompletionNote } = require("../../../../../hooks/lib/run-tests-completion-note");

// GitHub renders a PR title of ~72 characters without truncating it in the list
// view; the same first-line-of-the-commit rule `gh pr create --fill` follows.
const TITLE_MAX = 72;
const TITLE_CUT = 69;

function firstLine(text) {
  return String(text === null || text === undefined ? "" : text).split(/\r?\n/, 1)[0].trim();
}

// (a) the commit message's first line, truncated. Only when that yields nothing
// does the fallback chain run, so the common path costs no extra process.
function titleFromCommitMessage(commitMessage) {
  const line = firstLine(commitMessage);
  if (line === "") return "";
  return line.length > TITLE_MAX ? `${line.slice(0, TITLE_CUT)}...` : line;
}

// `closes_issues` / `refs_issues` elements are { number, repo? } records — the shape
// hooks/lib/parse-closes-issues.js returns and the registry's `issue-ref[]` type
// validates. The repo half is part of the issue's identity and must reach both
// the keyword and the marker: dropping it makes #42 in two repositories
// indistinguishable.

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// GitHub's cross-repo closing-keyword form is `owner/repo#N`; a local issue is
// plain `#N`. Nothing else closes an issue in another repository.
function refToken(ref) {
  return ref.repo ? `${ref.repo}#${ref.number}` : `#${ref.number}`;
}

// The marker `bin/github-issues/find-pr-by-marker.sh` searches for is repo-local
// by construction: it queries one repository's PRs for the bare number. A local
// entry therefore keeps that exact literal, while a cross-repo entry is qualified
// so it cannot be mistaken for the local issue of the same number.
function markerFor(ref) {
  return `<!-- issue-close-pr-of: ${ref.repo ? `${ref.repo}#${ref.number}` : ref.number} -->`;
}

function refRecords(raw) {
  return (Array.isArray(raw) ? raw : []).filter((r) => r !== null && typeof r === "object" && Number.isInteger(r.number));
}

function closesList(payload) {
  return refRecords(payload.closes_issues);
}

function refsList(payload) {
  return refRecords(payload.refs_issues);
}

// One key per issue whatever its spelling. Without an origin a bare `#N` and a
// qualified ref are compared as written.
function issueKey(repo, number, originRepo) {
  return `${String(repo || originRepo || "").toLowerCase()}#${number}`;
}

const REPO_PATH = "[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)*";
const ISSUE_REF = `(?:https?://[^/\\s]+/(${REPO_PATH}?)/(?:-/)?(?:issues|work_items)/(\\d+)|(${REPO_PATH})?#(\\d+))(?!\\d)`;
// GitLab's default closing pattern, a superset of GitHub's keywords:
// https://docs.gitlab.com/user/project/issues/managing_issues/
const CLOSING = "clos(?:e[sd]?|ing)|fix(?:e[sd]|ing)?|resolv(?:e[sd]?|ing)|implement(?:s|ed|ing)?";
const LIST_SEPARATOR = "[ \\t]*(?:,[ \\t]*)?(?:(?<=[ \\t])and[ \\t]+)?";

function mentionedKeys(text, keywords, originRepo) {
  const source = String(text || "");
  const keyword = new RegExp(`(?<![A-Za-z0-9_])(?:${keywords})(?::[ \\t]*|[ \\t]+)`, "gi");
  // One keyword covers a whole list. Stepping through it keeps long texts linear.
  const item = new RegExp(`(?:issues?[ \\t]+)?${ISSUE_REF}${LIST_SEPARATOR}`, "iy");
  const keys = new Set();
  for (const k of source.matchAll(keyword)) {
    item.lastIndex = k.index + k[0].length;
    for (let m = item.exec(source); m !== null; m = item.exec(source)) {
      keys.add(issueKey(m[1] || m[3], Number(m[2] || m[4]), originRepo));
    }
  }
  return keys;
}

// Returns the reason a refs_issues entry would be closed by this payload, or null.
function findRefsConflict(payload, originRepo) {
  const refs = refsList(payload);
  if (refs.length === 0) return null;
  const closes = new Set(closesList(payload).map((r) => issueKey(r.repo, r.number, originRepo)));
  const inTemplate = mentionedKeys(payload.pr_body_template, CLOSING, originRepo);
  const inMessage = mentionedKeys(payload.commit_message, CLOSING, originRepo);
  for (const ref of refs) {
    const key = issueKey(ref.repo, ref.number, originRepo);
    const token = refToken(ref);
    if (closes.has(key)) return `${token} is in both closes_issues and refs_issues; keep it in one of them`;
    for (const [field, keys] of [["pr_body_template", inTemplate], ["commit_message", inMessage]]) {
      if (keys.has(key)) return `${token} is in refs_issues, but ${field} has a closing keyword for it; reword the text or move the issue to closes_issues`;
    }
  }
  return null;
}

function missingRefsLines(payload, supplied, originRepo) {
  const lines = [];
  const present = mentionedKeys(supplied, "refs", originRepo);
  for (const ref of refsList(payload)) {
    const key = issueKey(ref.repo, ref.number, originRepo);
    if (!present.has(key)) lines.push(`Refs ${refToken(ref)}`);
    present.add(key);
    // Only the bare marker is found in the PR's own repository, and a refs issue has
    // no closing reference to fall back on.
    const local = originRepo && key === issueKey(null, ref.number, originRepo);
    const marker = markerFor(local ? { number: ref.number } : ref);
    if (supplied.indexOf(marker) === -1 && !lines.includes(marker)) lines.push(marker);
  }
  return lines;
}

// The strings GitHub and /issue-close-finalize act on. A caller-supplied template
// that omits one is COMPLETED rather than rejected: the marker is how
// find-pr-by-marker.sh resolves the merge SHA later, and silently shipping a
// PR without it breaks the close path long after this worker has exited.
function prBody(payload, originRepo) {
  const closes = closesList(payload);
  const supplied = typeof payload.pr_body_template === "string" ? payload.pr_body_template : "";

  const parts = [];
  if (supplied.trim() !== "") {
    parts.push(supplied.replace(/\s+$/, ""));
  } else {
    const summary = firstLine(payload.commit_message);
    parts.push("## Summary", "", summary === "" ? payload.branch : summary);
  }

  const missing = [];
  for (const ref of closes) {
    const closesLine = `Closes ${refToken(ref)}`;
    // The token is ESCAPED before it becomes a pattern — `.` is both a legal
    // repo-name character and a regex metacharacter — and the trailing
    // digit-boundary is kept: without it `Closes #4` matches inside `Closes #42`
    // and issue 4 is reported as already covered by a body that only closes 42.
    if (!new RegExp(`${escapeRe(closesLine)}(?![0-9])`).test(supplied)) missing.push(closesLine);
    const marker = markerFor(ref);
    if (supplied.indexOf(marker) === -1) missing.push(marker);
  }
  missing.push(...missingRefsLines(payload, supplied, originRepo));
  if (missing.length > 0) parts.push("", ...missing);

  const note = typeof payload.session_id === "string" ? readCompletionNote(payload.session_id) : null;
  if (note !== null && supplied.indexOf(note) === -1) parts.push("", note);

  return `${parts.join("\n")}\n`;
}

module.exports = {
  closesList,
  refsList,
  findRefsConflict,
  markerFor,
  prBody,
  refToken,
  titleFromCommitMessage,
};
