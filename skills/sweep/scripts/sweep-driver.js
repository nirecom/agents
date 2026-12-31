#!/usr/bin/env node
"use strict";
// The locked-worktree fallback of /sweep as printed directives (#3331): the driver only resolves the main
// worktree; the enforcement sentinels and the git commands are printed.
//   start --input <the WORKTREE-LOCKED lines, or the whole stdout, of /sweep-branches>

const { mainWorktreeOf } = require("../../../hooks/lib/main-worktree");
const F = require("../../../bin/lib/skill-driver/frame");

const { need, step, run, cont, sentinel, q } = F;
const LOCKED = /^WORKTREE-LOCKED: branch=([^\s-]\S*) wt=(.+)$/;
const NO_PATH = "(unknown)";

function parseLocked(line) {
  const m = LOCKED.exec(line.trimEnd());
  need(m && (m[2] === NO_PATH || /^(?:[A-Za-z]:)?[\\/]/.test(m[2])), `a WORKTREE-LOCKED line cannot be read: ${line}`);
  return { branch: m[1], dir: m[2] === NO_PATH ? null : m[2] };
}

function start(c) {
  const trees = F.linesOf(c.input).filter((l) => l.startsWith("WORKTREE-LOCKED:")).map(parseLocked);
  if (trees.length === 0) return c.answer("done");
  const main = mainWorktreeOf(process.cwd());
  if (!main) return F.stop("SW-2b stopped: main worktree not resolved");
  const git = `git -C ${q(main.replace(/\\/g, "/"))}`;
  return c.answer("run", [
    run(sentinel("WORKFLOW_ENFORCE_WORKTREE_OFF", "sweep hub — SW-2b/SW-2c worktree-remove/branch-delete fallback")),
    trees.map((t) => [
      t.dir && cont(`${git} worktree remove --force ${q(t.dir)}`),
      cont(`${git} branch -D ${q(t.branch)}`),
    ]),
    run(sentinel("WORKFLOW_ENFORCE_WORKTREE_ON", "sweep hub — SW-2b/SW-2c fallback complete")),
    step("Report each path whose removal failed, with git's stderr; ignore a failed branch deletion."),
  ], { hint: "Once the OFF sentinel has run, always run the ON sentinel, whatever happens in between." });
}

F.runDriver({
  name: "sweep",
  file: "skills/sweep/scripts/sweep-driver.js",
  points: { start: { input: "text", run: start } },
}, process.argv.slice(2));
