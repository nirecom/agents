"use strict";
// hooks/enforce-worktree/notation-hint.js — the one sentence appended to a block reason when a
// write target is spelled in a notation the hook cannot place (#1840). Bash targets carry
// `unnormalizable: true` (bash-write-scope/target-normalize.js placeBashTarget); the Edit/Write
// gate passes { path, unnormalizable: true } entries built from its unnormalizable paths.

function targetText(t) {
  return String(t.path).replace(/^["']|["']$/g, "");
}

/**
 * @param {Array<{path:string, unnormalizable?:boolean}>|undefined} targets
 * @returns {string} the hint sentence, or "" when no target is unnormalizable
 */
function describeUnnormalizableTargets(targets) {
  const bad = (Array.isArray(targets) ? targets : []).filter((t) => t && t.unnormalizable === true);
  if (bad.length === 0) return "";
  const names = [...new Set(bad.map(targetText))].map((p) => `"${p}"`).join(", ");
  return `Write target ${names} is an MSYS mount spelling (such as /tmp/...): on Windows the hook ` +
    "cannot convert it to a Windows path, so it cannot prove the target lies outside the checkout. " +
    "Rewrite it in drive-letter notation (C:/... or /<drive>/...), or write under the session scratchpad.";
}

module.exports = { describeUnnormalizableTargets };
