"use strict";
// Private helpers of the bin/audit-test-debt CLI cases (./cli.js, ./cli-run.js, ../feature-2488-audit-test-debt-audit.js): the CLI is run as a
// child process from a fixture repo (cwd = the audited repo) with RUN_ALL_CACHE_DIR and HOME in temp dirs.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const S = require("./_shared");

const audited = () => S.auditedRepo();
// cli(f, args, cwd) — bin/audit-test-debt from f.repo (or cwd), with TEST_COMPUTE_NODE unset (local).
function cli(f, args, cwd = f.repo) {
  const env = Object.assign({}, process.env, { RUN_ALL_CACHE_DIR: f.cache, HOME: f.home, GIT_CEILING_DIRECTORIES: path.dirname(cwd) });
  for (const k of ["CLAUDE_CODE_SESSION_ID", "TEST_COMPUTE_NODE"]) delete env[k];
  const r = spawnSync(process.execPath, [S.CLI].concat(args), { cwd, env, encoding: "utf8", timeout: 100000 });
  return { status: r.status, out: `${r.stdout || ""}${r.stderr || ""}`, error: r.error };
}

const DRY = ["--node", "local", "--dry-run"];
const paths = (f) => S.lib("state").statePaths({ cacheDir: f.cache, node: "local" });

module.exports = { audited, cli, DRY, paths };
