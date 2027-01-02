"use strict";
// Runs the command line form of the comment-block review of a world checkout; no test on its own.
const { spawnSync } = require("node:child_process");
const path = require("node:path");

function runCli(W, cwd) {
  const r = spawnSync("bash", [path.join(W.H, "bin", "review-comment-block-size").replace(/\\/g, "/"), "--staged"],
    { cwd, env: W.envFor(), encoding: "utf8", timeout: 60000, windowsHide: true });
  return `${r.stdout || ""}${r.stderr || ""}`;
}

module.exports = { runCli };
