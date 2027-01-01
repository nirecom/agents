"use strict";
// Command line of bin/cron-jobs (#3383).
//   run --timer <timer name> [--bash <path>]            what the OS timer starts; exit 0 / 1 / 2
//   reconcile --from installer|pm|session|legacy-audit  brings this PC's timer in line; exit 0 / 1 / 2 / 3
//   resolve-bash                                        prints the bash the timer gets; exit 0 / 1 / 2
// Exit 2 is a wrong argument, and nothing was done. The other codes: run.js, reconcile.js, bash.js.

const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { oneLine } = require("./scheduler");

const TIMERS = ["cron-jobs", "cron-jobs.a", "cron-jobs.b"];
const SOURCES = ["installer", "pm", "session"];
// --- BEGIN temporary: nightly-jobs → cron-jobs migration added 2026-12-31 ---
// deletion-condition: every PC is confirmed to keep only the cron-jobs timer (removed by a separate issue)
TIMERS.push("nightly-jobs");
SOURCES.push("legacy-audit");
// --- END temporary: nightly-jobs → cron-jobs migration ---
const USAGE = `Usage: cron-jobs run --timer <${TIMERS.join("|")}> [--bash <path>] | reconcile --from <${SOURCES.join("|")}> | resolve-bash`;

const STDIO = { out: (line) => process.stdout.write(`${line}\n`), err: (line) => process.stderr.write(`${line}\n`) };

// options(words, allowed) -> {flag: value}, or null on an unknown, repeated or valueless flag.
function options(words, allowed) {
  const got = {};
  for (let i = 0; i < words.length; i += 2) {
    const [flag, value] = [words[i], words[i + 1]];
    if (!allowed.includes(flag) || flag in got || !value) return null;
    got[flag] = value;
  }
  return got;
}

function parse([command, ...rest]) {
  if (command === "resolve-bash") return rest.length === 0 ? { command } : null;
  if (command === "run") {
    const o = options(rest, ["--timer", "--bash"]);
    return o && TIMERS.includes(o["--timer"]) ? { command, timer: o["--timer"], bash: o["--bash"] ? toWindowsPath(o["--bash"]) : null } : null;
  }
  if (command === "reconcile") {
    const o = options(rest, ["--from"]);
    return o && SOURCES.includes(o["--from"]) ? { command, from: o["--from"] } : null;
  }
  return null;
}

async function runReconcile({ from }, deps, io) {
  const reconcile = deps.reconcile || require("./reconcile").reconcile;
  const { code, lines } = await reconcile({ from, repoDir: deps.repoDir }, deps);
  for (const line of lines || []) (code === 1 ? io.err : io.out)(line);
  return code;
}

function resolveBash(io) {
  const r = require("./bash").resolveCronJobsBash();
  if (r.ok) io.out(r.path);
  else io.err(r.reason);
  return r.ok ? 0 : 1;
}

// main(argv, deps) -> the exit code. deps.io = {out(line), err(line)}; the rest of deps goes on to the command.
async function main(argv, deps = {}) {
  const io = deps.io || STDIO;
  const asked = parse(argv);
  if (!asked) {
    io.err(USAGE);
    return 2;
  }
  try {
    if (asked.command === "resolve-bash") return resolveBash(io);
    if (asked.command === "reconcile") return await runReconcile(asked, deps, io);
    return await require("./run").runCronJobs({ timer: asked.timer, bash: asked.bash, repoDir: deps.repoDir }, deps);
  } catch (e) {
    io.err(`cron-jobs ${asked.command} failed: ${oneLine(e && e.message)}`);
    return 1;
  }
}

module.exports = { main };
