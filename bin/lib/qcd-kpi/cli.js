"use strict";
// bin/qcd-kpi: `measure` measures the KPIs that are owed and appends one ledger row each (./measure.js); `show`
// prints the latest row of each KPI; `d-ois-line` prints the one line about open issues that sessions show;
// `reserve-fixer` / `release-fixer` hold and free one QCD fixer session of the host (./reserve.js); `backfill` /
// `trend` / `report` are the daily-series commands (./daily/commands.js). Exit 0 ok, 1 invalid set (the ledger is not
// touched), a KPI the set does not have or a backfill series failed, 2 usage, 3 a row is missing (measure.lock not
// free, or a ledger, job log or reservations write failed; the other rows are still written), 4 refused (reserve-fixer).
const { loadEnvMap } = require("./env");
const { isDay } = require("./daily/day");
const { measure, loadChecked, runner, rootsOf } = require("./measure");
const ledger = require("../../../hooks/lib/qcd-kpi/ledger");
const { canonicalId } = require("../../../hooks/lib/qcd-kpi/rename");
const { shownLine, kindText, formatNumber, jevMark } = require("../../../hooks/lib/qcd-kpi/display");
const { reserveFixer, releaseFixer, parseIssue } = require("./reserve");

const USAGE = [
  "Usage: qcd-kpi measure [--now <ISO>] [--set <file>] [--source-registry <file>] [--target <KPI id>=<slot>,<attempt>]...",
  "       qcd-kpi show [--id <KPI id>]",
  "       qcd-kpi d-ois-line",
  "       qcd-kpi reserve-fixer --issue <owner/repo#N> [--now <ISO>]",
  "       qcd-kpi release-fixer --issue <owner/repo#N>",
  "       qcd-kpi backfill [--now <ISO>] [--days <N> | --since <YYYY-MM-DD> | --all] [--id <KPI id>]",
  "       qcd-kpi trend [--out <file>] [--now <ISO>]",
  "       qcd-kpi report [--now <ISO>]",
].join("\n");
const FLAGS = {
  measure: ["--now", "--set", "--source-registry", "--target"], show: ["--id"], "d-ois-line": [],
  "reserve-fixer": ["--issue", "--now"], "release-fixer": ["--issue"],
  backfill: ["--now", "--days", "--since", "--all", "--id"], trend: ["--out", "--now"], report: ["--now"],
};
const SWITCHES = ["--all"];
const NEEDS_ISSUE = ["reserve-fixer", "release-fixer"];

class UsageError extends Error {}

// checkBackfill(opts) -> opts with days as a number; throws UsageError on a malformed or conflicting range flag.
function checkBackfill(opts) {
  if (opts.days !== undefined) {
    if (!/^\d+$/.test(opts.days)) throw new UsageError(`--days is not a whole number of days: ${opts.days}`);
    opts.days = Number(opts.days);
  }
  if (opts.since !== undefined && !isDay(opts.since)) throw new UsageError(`--since is not a YYYY-MM-DD day: ${opts.since}`);
  const given = ["days", "since", "all"].filter((k) => opts[k] !== undefined);
  if (given.length > 1) throw new UsageError(`--${given.join(" and --")} cannot be combined`);
  return opts;
}

// addTarget(list, text) -> list with {id, slot, attempt} appended; throws UsageError on another form or a KPI given twice.
function addTarget(list, text) {
  const m = /^([^=]+)=([^,]+),([1-9]\d*)$/.exec(text);
  if (!m || !Number.isFinite(Date.parse(m[2]))) throw new UsageError(`--target is not <KPI id>=<slot>,<attempt>: ${text}`);
  if (list.some((t) => canonicalId(t.id) === canonicalId(m[1]))) throw new UsageError(`--target names ${m[1]} twice`);
  return [...list, { id: m[1], slot: new Date(m[2]).toISOString(), attempt: Number(m[3]) }];
}

// parseArgs(argv) -> {cmd, opts} | {help: true}; throws UsageError.
function parseArgs(argv) {
  if (argv.includes("--help") || argv.includes("-h")) return { help: true };
  const [cmd, ...rest] = argv;
  if (!cmd) throw new UsageError("a subcommand is required");
  if (!FLAGS[cmd]) throw new UsageError(`unknown subcommand: ${cmd}`);
  const opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    const flag = rest[i];
    if (!FLAGS[cmd].includes(flag)) throw new UsageError(`unknown flag for ${cmd}: ${flag}`);
    if (SWITCHES.includes(flag)) {
      opts[flag.slice(2)] = true;
      i -= 1;
      continue;
    }
    const v = rest[i + 1];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${flag} needs a value`);
    opts[flag.slice(2)] = flag === "--target" ? addTarget(opts.target || [], v) : v;
  }
  if (opts.now !== undefined && !Number.isFinite(Date.parse(opts.now))) throw new UsageError(`--now is not a date: ${opts.now}`);
  if (NEEDS_ISSUE.includes(cmd)) {
    opts.ref = parseIssue(opts.issue);
    if (!opts.ref) throw new UsageError(opts.issue === undefined ? `${cmd} needs --issue` : `--issue is not owner/repo#N: ${opts.issue}`);
  }
  return { cmd, opts: cmd === "backfill" ? checkBackfill(opts) : opts };
}

const fmt = (v) => (v === null || v === undefined ? "-" : String(v));
const num = (v) => formatNumber(v) ?? fmt(v);
// lineMark(r): the class display.js shows in the injected block too; a WARN row also flags a broken reference HARD.
function lineMark(r) {
  if (r.status === "empty") return `EMPTY (${fmt(r.reason)})`;
  if (r.status !== "measured") return `UNMEASURED (${fmt(r.reason)})`;
  const s = shownLine(r);
  if (!s) return "ok";
  const refHard = s.kind === "warn" && r.hard && r.hard.breached && r.hard.reference ? " +HARD (reference)" : "";
  return `${kindText(s)}${s.line.reference ? " (reference)" : ""}${refHard}`;
}

function show(opts, io) {
  if (!ledger.ledgerExists()) {
    io.out("qcd-kpi: no ledger yet");
    return 0;
  }
  const { rows, corrupt } = ledger.readRows();
  const latest = ledger.latestById(rows);
  const want = opts.id ? canonicalId(opts.id) : null;
  const ids = Object.keys(latest).filter((id) => !want || id === want)
    .sort((a, b) => (latest[a].priority || 0) - (latest[b].priority || 0) || a.localeCompare(b));
  for (const id of ids) {
    const r = latest[id];
    io.out(`${id} v${fmt(r.kpi_set_version)} ${lineMark(r)} value=${num(r.value)}${r.unit ? ` ${r.unit}` : ""} baseline=${num(r.baseline)} measured_at=${fmt(r.measured_at)} owner=${fmt(r.owner_pm)}${r.status === "measured" ? jevMark(r) : ""}`);
    let prevHash = null;
    for (const s of ledger.series(id, rows)) {
      if (s.hash_changed) io.out(`  definition changed: ${fmt(prevHash)} -> ${fmt(s.definition_hash)} at ${fmt(s.measured_at)}`);
      prevHash = s.definition_hash;
    }
  }
  if (ids.length === 0) io.out(opts.id ? `qcd-kpi: no row for ${opts.id}` : "qcd-kpi: no rows");
  io.out(`corrupt lines: ${corrupt}`);
  return 0;
}

// showDOisLine: a caller puts the line into a dialog, so a failure costs the line and never the exit code.
function showDOisLine(opts, io) {
  try {
    const line = require("../../../hooks/lib/qcd-kpi/d-ois-line").dOisLine({ now: new Date() });
    if (line) io.out(line);
  } catch (e) {
    io.err(`qcd-kpi: no D-OIS line: ${(e && e.message) || e}`);
  }
  return 0;
}

async function main(argv, io) {
  const o = io || { out: (s) => process.stdout.write(`${s}\n`), err: (s) => process.stderr.write(`${s}\n`) };
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    o.err(`qcd-kpi: ${e.message}\n${USAGE}`);
    return 2;
  }
  if (parsed.help) {
    o.out(USAGE);
    return 0;
  }
  if (parsed.cmd === "measure") return measure(parsed.opts, o);
  const daily = require("./daily/commands");
  const run = {
    show, "d-ois-line": showDOisLine, "reserve-fixer": reserveFixer, "release-fixer": releaseFixer,
    backfill: daily.backfill, trend: daily.trend, report: daily.report,
  }[parsed.cmd];
  return run(parsed.opts, o, { runner, roots: rootsOf(), env: loadEnvMap() });
}

module.exports = { main, parseArgs, loadChecked, runner };
