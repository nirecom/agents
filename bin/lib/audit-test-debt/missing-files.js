"use strict";
// bin/lib/audit-test-debt/missing-files.js — which test debt ledger rows name a file that a rev's tree does
// not hold (#2488): xfail and heavy rows of every node. long rows are re-judged from the whole tree instead.

// treeFiles({git, cwd, rev}) -> Set of the paths in rev's tree. A failed listing throws: read as an empty
// tree it would drop every row.
function treeFiles({ git, cwd, rev }) {
  const r = git(["ls-tree", "-r", "-z", "--name-only", rev], { cwd });
  if (r.status !== 0) throw new Error("audit-test-debt: cannot list the base tree; no ledger row is removed and nothing is published");
  return new Set(r.stdout.split("\0").filter(Boolean));
}

const isMissing = (e, files) => (e.kind === "xfail" || e.kind === "heavy") && !files.has(e.path);

module.exports = { treeFiles, isMissing };
