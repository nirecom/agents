"use strict";
// The registration script of this OS as functions (#3383): install/win/cron-jobs-schedule.ps1 or
// install/linux/cron-jobs-schedule.sh of the main checkout. Output that is not a whole list is "cannot tell", never an
// empty list. All calls of one instance share 50 s, because the caller holds change.lock meanwhile.

const path = require("node:path");
const { spawnSync } = require("node:child_process");
const files = require("../../../hooks/lib/cron-jobs/files");
const { redactSecrets } = require("../../../hooks/lib/output-sanitize");

const BUDGET_MS = 50000;
const LIST_MS = 12000;
const AFTER_REGISTER_MS = 20000;
const TEXT_MAX = 400;
const STATES = ["loaded", "disabled", "file-only"];
const ID_RE = /^(task-scheduler|launchd|systemd|crontab):(cron-jobs|cron-jobs\.a|cron-jobs\.b|nightly-jobs|audit-test-debt)$/;
const FIELD_RE = /^(TIMER|STATE|TIMES|COMMAND)=(.*)$/;
const ENTRY_RE = /^(.*)[\\/]bin[\\/]cron-jobs$/;
// <node> <root>/bin/cron-jobs run --timer <name> --bash <bash>; only the Windows script quotes paths with spaces.
const COMMAND_RE = /^(?:"([^"]+)"|(.+)) (?:"([^"]+)"|((?:\/|[A-Za-z]:[\\/]).*)) run --timer \S+(?: --bash (?:"([^"]+)"|(.+)))?$/;

const idOf = (t) => `${t.scheduler}:${t.name}`;
const oneLine = (text) => redactSecrets(String(text || "")).replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);

function defaultScript() {
  const parts = process.platform === "win32" ? ["win", "cron-jobs-schedule.ps1"] : ["linux", "cron-jobs-schedule.sh"];
  return path.join(files.mainCheckout(), "install", ...parts);
}

function launcher(script) {
  return process.platform === "win32" ? ["pwsh", ["-NoProfile", "-NonInteractive", "-File", script]] : ["bash", [script]];
}

function parseCommand(text) {
  const m = COMMAND_RE.exec(text);
  const entry = m && ENTRY_RE.exec(m[3] || m[4]);
  return entry ? { node: m[1] || m[2], root: entry[1], bash: m[5] || m[6] || null } : null;
}

function parseTimes(text) {
  const times = text.split(";").map((t) => t.trim());
  return times.every((t) => /^\d{1,2}:\d{2}$/.test(t)) ? times : null;
}

// parseList(stdout) -> the timers; throws on anything the script would not print.
function parseList(stdout) {
  const rows = [];
  for (const line of String(stdout || "").split(/\r?\n/).filter((l) => l.trim() !== "")) {
    const m = FIELD_RE.exec(line);
    if (!m) throw new Error(`unexpected line: ${line}`);
    if (m[1] === "TIMER") rows.push({});
    const row = rows[rows.length - 1];
    if (!row || m[1] in row) throw new Error(`unexpected line: ${line}`);
    row[m[1]] = m[2].trim();
  }
  return rows.map((row) => {
    const id = ID_RE.exec(row.TIMER);
    if (!id) throw new Error(`unknown timer ${row.TIMER}`);
    if (!STATES.includes(row.STATE)) throw new Error(`${row.TIMER} has no known state (${row.STATE})`);
    if (row.TIMES === undefined || row.COMMAND === undefined) throw new Error(`${row.TIMER} is not complete`);
    return { scheduler: id[1], name: id[2], state: row.STATE, times: parseTimes(row.TIMES), command: parseCommand(row.COMMAND) };
  });
}

function parseLeftovers(stdout) {
  return String(stdout || "").split(/\r?\n/).map((l) => ID_RE.exec(l.replace(/^LEFTOVER=/, "").trim()))
    .filter(Boolean).map((m) => ({ scheduler: m[1], name: m[2] }));
}

function why(r) {
  if (r.error) return r.error.code === "ETIMEDOUT" ? "the registration script timed out" : `the registration script did not run (${r.error.code || r.error.message})`;
  const said = oneLine(r.stderr) || oneLine(r.stdout);
  return `the registration script ended with ${r.status === null ? r.signal : `exit ${r.status}`}${said ? `: ${said}` : ""}`;
}

// createScheduler({spawn, scriptPath}) -> {list, register, release}, all synchronous. The script runs attached: a
// detached pwsh of the Microsoft Store does nothing and still exits 0.
function createScheduler({ spawn = spawnSync, scriptPath } = {}) {
  let left = BUDGET_MS;
  function run(args, limit) {
    const timeout = Math.floor(Math.min(limit, left));
    if (timeout <= 0) return { status: null, stdout: "", stderr: "", error: Object.assign(new Error("no time left"), { code: "ETIMEDOUT" }) };
    const [cmd, head] = launcher(scriptPath || defaultScript());
    const from = Date.now();
    const r = spawn(cmd, [...head, ...args], { encoding: "utf8", timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    left -= Date.now() - from;
    return r;
  }
  const own = (timer) => (timer ? ["--timer", timer] : []);
  return {
    list() {
      const r = run(["list"], LIST_MS);
      if (r.error || r.status !== 0) return { ok: false, timers: [], reason: why(r) };
      try {
        return { ok: true, timers: parseList(r.stdout), reason: null };
      } catch (e) {
        return { ok: false, timers: [], reason: `the timer list cannot be understood: ${oneLine(e.message)}` };
      }
    },
    register({ name, times, node, bash, timer }) {
      const r = run(["register", "--name", name, "--times", times.join(";"), "--node", node, "--bash", bash, ...own(timer)], left - AFTER_REGISTER_MS);
      const ok = !r.error && r.status === 0;
      const timedOut = Boolean(r.error && r.error.code === "ETIMEDOUT");
      return { ok, timedOut, exitCode: r.error ? null : r.status, output: ok ? "" : why(r) };
    },
    // Without keep every timer goes, so a keep that names no timer is refused instead of passed on.
    release({ keep, timer } = {}) {
      if (keep !== undefined && !ID_RE.test(String(keep))) return { ok: false, leftovers: [], output: `"${keep}" names no timer to keep; nothing was released` };
      const r = run(["release", ...(keep === undefined ? [] : ["--keep", keep]), ...own(timer)], left);
      const ok = !r.error && r.status === 0;
      return { ok, leftovers: ok ? [] : parseLeftovers(r.stdout), output: ok ? "" : why(r) };
    },
  };
}

module.exports = { createScheduler, idOf, oneLine };
