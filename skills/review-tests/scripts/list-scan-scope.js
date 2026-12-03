"use strict";
// #1993 S4 — the review-tests scan scope: every changed path of the working tree against its merge
// base (committed, staged, unstaged and untracked; any kind, not only tests), merge-incoming paths
// dropped, one per line with no heading.
// Usage: node list-scan-scope.js <worktree>
// Exit: 0 (an empty list included), 2 (usage), 3 (no merge base resolves; nothing printed).

const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const { computeWorkingTreeDiff, toWindowsPath } = require(path.join(ROOT, "hooks", "lib", "branch-diff"));
const { dropMergeIncomingPaths } = require(path.join(ROOT, "hooks", "workflow-gate", "review-tests-evidence"));

function main(argv) {
  if (argv.length !== 1 || !argv[0]) {
    process.stderr.write("usage: list-scan-scope.js <worktree>\n");
    return 2;
  }
  const worktree = toWindowsPath(argv[0]);
  const diff = computeWorkingTreeDiff(worktree);
  if (!diff) {
    process.stderr.write(`list-scan-scope: no merge base resolves for ${worktree}\n`);
    return 3;
  }
  // An untracked path is absent from both the index and MERGE_HEAD, which the merge filter
  // reads as merge-incoming; it is always the user's own, so it bypasses the filter.
  const untracked = new Set(diff.untrackedFiles);
  const { paths: kept } = dropMergeIncomingPaths(worktree, diff.changedFiles.filter((p) => !untracked.has(p)));
  const paths = Array.from(new Set([...kept, ...untracked])).sort();
  if (paths.length > 0) process.stdout.write(`${paths.join("\n")}\n`);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
