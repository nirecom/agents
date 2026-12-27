"use strict";
// The one place where the sweep-issues modules reach the clock, random ids, git, gh and bash (#2708).
// A module takes `io` as its last argument and completes it with withDefaults; a test passes a stub.
// There is no environment switch: one would let a run slip past the approval and its 4-hour limit.
// On Windows, bash expands an argument without a space that holds * ? [ or { before git / gh sees it.

const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { buildGhSpawn, buildGitSpawn, buildBashScriptSpawn } = require("../workflow/lib/workflow-init/spawn-env");
const { batchedGraphql } = require("../lib/forge-issue-links");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");

const MAX_BUFFER = 256 * 1024 * 1024;

// `git -C <dir>` goes through bash, so a Windows directory is handed over with forward slashes.
function gitArgs(args) {
  if (args[0] !== "-C" || process.platform !== "win32") return args;
  return ["-C", toWindowsPath(args[1]).replace(/\\/g, "/"), ...args.slice(2)];
}

const BUILDERS = {
  gh: buildGhSpawn,
  git: (args) => buildGitSpawn(gitArgs(args)),
  bash: (args) => buildBashScriptSpawn(args[0], args.slice(1)),
};

// run(cmd, args, {cwd, input, timeoutMs, env}) -> {status, stdout, stderr, error, signal}; `env` is
// added to process.env, and a timeout shows as error.code === "ETIMEDOUT".
function run(cmd, args, { cwd, input, timeoutMs, env } = {}) {
  if (!Object.hasOwn(BUILDERS, cmd)) throw new Error(`sweep-io: unknown command: ${cmd}`);
  const [file, argv, opts] = BUILDERS[cmd](args);
  const r = spawnSync(file, argv, {
    ...opts,
    cwd: toWindowsPath(cwd),
    env: { ...opts.env, ...env },
    input: input === undefined ? "" : input,
    timeout: timeoutMs,
    maxBuffer: MAX_BUFFER,
  });
  return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error, signal: r.signal };
}

const defaultIo = {
  run,
  now: () => Date.now(),
  newId: () => randomUUID(),
  graphql: batchedGraphql,
};

const withDefaults = (io) => ({ ...defaultIo, ...io });

module.exports = { defaultIo, withDefaults };
