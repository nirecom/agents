"use strict";
// One job of the cron jobs runner as a child process (#3228 S6, #3383): `node <bin> <args...>` from the root of this
// checkout, its output relayed and its tails kept for the job log. The child gets the env this process was started
// with, never a value this process read from .env: a job reads .env itself.

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { getPristineProcessEnv } = require("../../../hooks/lib/load-env");
const { redactSecrets } = require("../../../hooks/lib/output-sanitize");
const { BASH_PATH_ENV } = require("../bash-path");

const CHECKOUT_ROOT = path.resolve(__dirname, "..", "..", "..");
const TAIL_LINES = 20;
const TAIL_CHARS = 4000;

// childEnv(bash, runId): dirname(process.execPath) goes first on the PATH key, matched case-insensitively. An
// inherited AGENTS_BASH_PATH is dropped, so the child has one only when bash was given.
function childEnv(bash, runId) {
  const env = { ...getPristineProcessEnv() };
  const key = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  const dir = path.dirname(process.execPath);
  env[key] = env[key] ? `${dir}${path.delimiter}${env[key]}` : dir;
  for (const k of Object.keys(env)) if (k.toUpperCase() === BASH_PATH_ENV) delete env[k];
  if (bash) env[BASH_PATH_ENV] = bash;
  env.CRON_JOBS_RUN_ID = runId;
  return env;
}

function tail(text) {
  const lines = String(text || "").replace(/\s+$/, "").split(/\r?\n/);
  return lines.slice(-TAIL_LINES).join("\n").slice(-TAIL_CHARS);
}

const spawnNode = ({ command, env, cwd }) => spawnSync(command[0], command.slice(1), {
  cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, windowsHide: true,
});

const neverRan = (why) => ({ exit_code: null, stdout_tail: "", stderr_tail: why });

// runJob(job, args, {bash, runId, spawnJob}) -> {exit_code, stdout_tail, stderr_tail}, credentials removed from the tails;
// exit_code is null when the job never ran or was killed.
async function runJob(job, args, { bash, runId, spawnJob = spawnNode }) {
  const command = Array.isArray(job.command) ? job.command.map(String) : [];
  if (!command[0]) return neverRan("job has no command");
  const given = toWindowsPath(command[0]);
  const bin = path.isAbsolute(given) ? given : path.join(CHECKOUT_ROOT, given);
  if (!fs.existsSync(bin)) return neverRan(`bin not found: ${bin}`);
  let r;
  try {
    r = await spawnJob({ command: [process.execPath, bin, ...command.slice(1), ...args], env: childEnv(bash, runId), cwd: CHECKOUT_ROOT });
  } catch (e) {
    r = { status: null, error: e };
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  const stderr = r.error ? `${r.stderr || ""}\n${r.error.message}` : r.stderr;
  return {
    exit_code: r.error || !Number.isInteger(r.status) ? null : r.status,
    stdout_tail: tail(redactSecrets(String(r.stdout || ""))), stderr_tail: tail(redactSecrets(String(stderr || ""))),
  };
}

module.exports = { runJob };
