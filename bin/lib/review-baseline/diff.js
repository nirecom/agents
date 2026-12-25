"use strict";
// bin/lib/review-baseline/diff.js — the delta input rendered from the recorded version (#2929 Steps 2/8).
const { BaselineError } = require("./git");

const CONTEXT_LINES = 20;
const WRITE_HINT = "the delta input could not be built; remove the cause and rerun the review loop";

// blobDiff(repo, oldOid, newOid, label) -> unified diff text with CONTEXT_LINES of context.
function blobDiff(repo, oldOid, newOid, label) {
  const r = repo.git(["diff", "--no-color", "--no-ext-diff", `-U${CONTEXT_LINES}`, oldOid, newOid]);
  if (r.status !== 0) throw new BaselineError("write", `review-baseline: cannot diff ${label} (${r.err.trim()}); ${WRITE_HINT}`);
  return r.out.replace(/^diff --git a\/\S+ b\/\S+$/m, `diff --git a/${label} b/${label}`)
    .replace(/^--- a\/\S+$/m, `--- a/${label}`).replace(/^\+\+\+ b\/\S+$/m, `+++ b/${label}`);
}

// renderPlanDelta — the review input of a plan delta round. hunksOnly is for codex: the draft lies outside the
// repository its MCP server reads, while the Claude fallback can open it.
function renderPlanDelta({ repo, format, draftPath, oldOid, newOid, hunksOnly = false }) {
  const reach = hunksOnly
    ? `you have those hunks with ${CONTEXT_LINES} lines around each and cannot open the draft itself, so do not report the rest of it as missing.`
    : "Read the whole draft at the path above when a finding needs its context.";
  return [
    `# Delta review input (${format})`,
    "",
    `Draft: ${draftPath} (entry draft.md)`,
    `Only the hunks below changed since the last reviewed version; ${reach}`,
    "",
    "```diff",
    blobDiff(repo, oldOid, newOid, "draft.md").replace(/\n$/, ""),
    "```",
    "",
  ].join("\n");
}

module.exports = { CONTEXT_LINES, blobDiff, renderPlanDelta };
