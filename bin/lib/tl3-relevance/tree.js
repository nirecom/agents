"use strict";
// The files of the target repo as repo-relative slash paths. The diff's own paths are part of the
// tree, so a file the diff deleted still counts as a match.

const fs = require("fs");
const path = require("path");

const SKIPPED_DIRS = new Set([".git", "node_modules"]);

function walk(root) {
  const out = [];
  const visit = (rel) => {
    const entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    // A nested checkout (a linked worktree, a submodule) is another tree.
    if (rel && entries.some((e) => e.name === ".git")) return;
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (!e.isDirectory()) out.push(child);
      else if (!SKIPPED_DIRS.has(e.name)) visit(child);
    }
  };
  visit("");
  return out;
}

// openTree(root, diff) -> { read, has, under, endingWith, matching, isTopDir }
function openTree(root, diff) {
  const files = new Set([...walk(root), ...diff]);
  const topDirs = new Set([...files].filter((f) => f.includes("/")).map((f) => f.slice(0, f.indexOf("/"))));
  const filter = (keep) => [...files].filter(keep);
  return {
    read: (rel) => fs.readFileSync(path.join(root, rel), "utf8").replace(/\r\n/g, "\n"),
    isLink: (rel) => fs.lstatSync(path.join(root, rel)).isSymbolicLink(),
    has: (rel) => files.has(rel),
    under: (dir) => filter((f) => f.startsWith(`${dir}/`)),
    endingWith: (tail) => filter((f) => `/${f}`.endsWith(tail)),
    matching: (re) => filter((f) => re.test(f)),
    isTopDir: (name) => topDirs.has(name),
  };
}

module.exports = { openTree };
