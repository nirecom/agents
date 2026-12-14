"use strict";
// Nightly runner (#3228 S6). Usage: bin/nightly-jobs [--bash <path>] [--jobs <path>] | --mark-installed <scheduler>
//   | --clear-install-marker | --resolve-bash
// A job list is [{name, bin, args?}] or {jobs: [...]}; a relative bin resolves against this checkout's root.
// Each job runs as `node <bin> <args...>` from the checkout root, one after another; a failed job does not stop
// the next one. The job's env puts this node's dir first on PATH, plus AGENTS_BASH_PATH=<path> with --bash (#2488).
// Exit: 0 every job succeeded and was logged, 1 a job failed, a log row could not be appended (the next jobs
// still run) or the list could not be read, 2 usage. --mark-installed / --clear-install-marker write / remove
// the nightly install marker and run no job (exit 1 when that fails). --resolve-bash prints the bash the
// installers pass as --bash (bash.js), or exits 1 naming the ways out.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { appendJsonlRotating } = require("../../../hooks/lib/jsonl-rotating-log");
const { redactSecrets } = require("../../../hooks/lib/output-sanitize");
const { logPath, markerPath, writeMarker, clearMarker } = require("../../../hooks/lib/nightly-jobs-files");
const { BASH_PATH_ENV } = require("../bash-path");

const CHECKOUT_ROOT = path.resolve(__dirname, "..", "..", "..");
const DEFAULT_JOBS = path.join(__dirname, "jobs.json");
const TAIL_LINES = 20;
const TAIL_CHARS = 4000;
const USAGE = "Usage: nightly-jobs [--bash <path>] [--jobs <path>] | --mark-installed <scheduler> | --clear-install-marker"
  + " | --resolve-bash\n";

function parseArgs(argv) {
  if (argv.length === 2 && argv[0] === "--mark-installed" && argv[1]) return { markInstalled: argv[1] };
  if (argv.length === 1 && argv[0] === "--clear-install-marker") return { clearMarker: true };
  if (argv.length === 1 && argv[0] === "--resolve-bash") return { resolveBash: true };
  const o = { jobsPath: DEFAULT_JOBS, bash: null };
  const seen = new Set();
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, v] = [argv[i], argv[i + 1]];
    if ((flag !== "--jobs" && flag !== "--bash") || seen.has(flag) || !v) return null;
    seen.add(flag);
    if (flag === "--jobs") o.jobsPath = toWindowsPath(v);
    else o.bash = toWindowsPath(v);
  }
  return o;
}

// childEnv(bash) — process.env with dirname(process.execPath) prepended to its PATH key (matched
// case-insensitively), and AGENTS_BASH_PATH=<bash> only when --bash was given (an inherited one is dropped).
function childEnv(bash) {
  const env = Object.assign({}, process.env);
  const key = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  const dir = path.dirname(process.execPath);
  env[key] = env[key] ? `${dir}${path.delimiter}${env[key]}` : dir;
  for (const k of Object.keys(env)) if (k.toUpperCase() === BASH_PATH_ENV) delete env[k];
  if (bash) env[BASH_PATH_ENV] = bash;
  return env;
}

function resolveBashCommand() {
  const r = require("./bash").resolveNightlyBash();
  if (!r.ok) {
    process.stderr.write(`${r.reason}\n`);
    return 1;
  }
  process.stdout.write(`${r.path}\n`);
  return 0;
}

// markerCommand(opts) — runs --mark-installed / --clear-install-marker; returns the exit code.
function markerCommand(opts) {
  try {
    if (opts.clearMarker) clearMarker();
    else writeMarker({ scheduler: opts.markInstalled, node: process.execPath });
    return 0;
  } catch (e) {
    process.stderr.write(`nightly-jobs: cannot ${opts.clearMarker ? "remove" : "write"} the install marker ${markerPath()}: ${e.message}\n`);
    return 1;
  }
}

function loadJobs(jobsPath) {
  const raw = JSON.parse(fs.readFileSync(jobsPath, "utf8"));
  const jobs = Array.isArray(raw) ? raw : raw && raw.jobs;
  if (!Array.isArray(jobs)) throw new Error("a job list must be an array or {jobs: [...]}");
  return jobs;
}

function tail(text) {
  const lines = String(text || "").replace(/\s+$/, "").split(/\r?\n/);
  return lines.slice(-TAIL_LINES).join("\n").slice(-TAIL_CHARS);
}

// runJob(job) — {exit_code, stdout_tail, stderr_tail}; exit_code is null when the job never ran.
function runJob(job, bash) {
  if (!job || typeof job.bin !== "string" || job.bin === "") return { exit_code: null, stdout_tail: "", stderr_tail: "job has no bin" };
  const args = Array.isArray(job.args) ? job.args.map(String) : [];
  const rel = toWindowsPath(job.bin);
  const bin = toWindowsPath(path.isAbsolute(rel) ? rel : path.join(CHECKOUT_ROOT, rel));
  if (!fs.existsSync(bin)) return { exit_code: null, stdout_tail: "", stderr_tail: `bin not found: ${bin}` };
  const r = spawnSync(process.execPath, [bin, ...args], {
    cwd: CHECKOUT_ROOT, env: childEnv(bash), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, windowsHide: true,
  });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  const stdoutTail = tail(r.stdout);
  if (r.error) return { exit_code: null, stdout_tail: stdoutTail, stderr_tail: tail(`${r.stderr || ""}\n${r.error.message}`) };
  return { exit_code: r.status === null ? null : r.status, stdout_tail: stdoutTail, stderr_tail: tail(r.stderr) };
}

function main(argv) {
  const opts = parseArgs(argv);
  if (!opts) {
    process.stderr.write(USAGE);
    return 2;
  }
  if (opts.markInstalled || opts.clearMarker) return markerCommand(opts);
  if (opts.resolveBash) return resolveBashCommand();
  let jobs;
  try {
    jobs = loadJobs(opts.jobsPath);
  } catch (e) {
    process.stderr.write(`nightly-jobs: cannot read the job list ${opts.jobsPath}: ${e.message}\n`);
    return 1;
  }
  const logFile = logPath();
  let failed = 0;
  for (const job of jobs) {
    const name = job && typeof job.name === "string" ? job.name : String(job && job.bin);
    const started = Date.now();
    const result = runJob(job, opts.bash);
    if (result.exit_code !== 0) failed++;
    const row = { ts: new Date().toISOString(), name, exit_code: result.exit_code,
      duration_ms: Date.now() - started, stdout_tail: redactSecrets(result.stdout_tail),
      stderr_tail: redactSecrets(result.stderr_tail) };
    const logged = appendJsonlRotating(logFile, row);
    if (!logged.ok) {
      failed++;
      process.stderr.write(`nightly-jobs: cannot append to ${logFile}: ${logged.error}\n`);
    }
    process.stderr.write(`nightly-jobs: ${name} exit=${result.exit_code}\n`);
  }
  return failed > 0 ? 1 : 0;
}

module.exports = { main };
