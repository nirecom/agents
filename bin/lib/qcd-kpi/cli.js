"use strict";
// bin/qcd-kpi: `measure` runs each due KPI of the set through its source, judges it and appends one ledger
// row; `show` prints the latest row of each KPI; `reserve-fixer` / `release-fixer` hold and free one QCD fixer
// session of the host (./reserve.js); `backfill` / `trend` / `report` are the daily-series commands
// (./daily/commands.js). Exit 0 ok, 1 invalid set (the ledger is not touched) or a backfill series failed, 2 usage,
// 3 a ledger append or reservations write failed (the other rows are still written), 4 refused (reserve-fixer).
// A source that throws, hangs or is unknown becomes an unmeasured row; the run goes on.
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const SET = require("./set");
const { judge } = require("./judge");
const { resolveBaseline } = require("./baseline");
const activation = require("./activation");
const promote = require("./promote");
const { applyEnvOverrides, envWarnings, loadEnvMap } = require("./env");
const { isDay } = require("./daily/day");
const ledger = require("../../../hooks/lib/qcd-kpi/ledger");
const { canonicalId } = require("../../../hooks/lib/qcd-kpi/rename");
const { isDue } = require("../../../hooks/lib/qcd-kpi/cadence");
const { shownLine, kindText, formatNumber, jevMark } = require("../../../hooks/lib/qcd-kpi/display");
const { getStateRoot } = require("../../../hooks/workflow-state/state-io/state-root");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");
const { resolveLogDir } = require("../../../hooks/lib/jsonl-rotating-log");
const { reserveFixer, releaseFixer, parseIssue } = require("./reserve");

const REPO = path.resolve(__dirname, "../../..");
const DEFAULT_REGISTRY = path.join(__dirname, "sources", "registry.js");
const DEFAULT_TIMEOUT_MS = 60000;
const USAGE = [
  "Usage: qcd-kpi measure [--now <ISO>] [--set <file>] [--source-registry <file>]",
  "       qcd-kpi show [--id <KPI id>]",
  "       qcd-kpi reserve-fixer --issue <owner/repo#N> [--now <ISO>]",
  "       qcd-kpi release-fixer --issue <owner/repo#N>",
  "       qcd-kpi backfill [--now <ISO>] [--days <N> | --since <YYYY-MM-DD> | --all] [--id <KPI id>]",
  "       qcd-kpi trend [--out <file>] [--now <ISO>]",
  "       qcd-kpi report [--now <ISO>]",
].join("\n");
const FLAGS = {
  measure: ["--now", "--set", "--source-registry"], show: ["--id"],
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
    opts[flag.slice(2)] = v;
  }
  if (opts.now !== undefined && !Number.isFinite(Date.parse(opts.now))) throw new UsageError(`--now is not a date: ${opts.now}`);
  if (NEEDS_ISSUE.includes(cmd)) {
    opts.ref = parseIssue(opts.issue);
    if (!opts.ref) throw new UsageError(opts.issue === undefined ? `${cmd} needs --issue` : `--issue is not owner/repo#N: ${opts.issue}`);
  }
  return { cmd, opts: cmd === "backfill" ? checkBackfill(opts) : opts };
}

const timeoutError = (ms) => new Error(`timeout after ${ms} ms`);

// runner(cmd, budgetMs, deadline?) -> run(args) -> stdout; throws on a spawn error, a non-zero exit or the deadline.
// Sources call it synchronously, so the event-loop timer of withTimeout cannot fire: each call gets only the
// time left until the source's deadline as its spawnSync timeout.
function runner(cmd, budgetMs, deadline) {
  return (args) => {
    const left = deadline === undefined ? budgetMs : deadline - Date.now();
    if (left <= 0) throw timeoutError(budgetMs);
    const r = spawnSync(cmd, args, { cwd: REPO, encoding: "utf8", timeout: left, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (r.error && r.error.code === "ETIMEDOUT") throw timeoutError(budgetMs);
    if (r.error) throw r.error;
    if (r.status !== 0) throw new Error(`${cmd} ${args.slice(0, 2).join(" ")} exited ${r.status}: ${String(r.stderr || "").trim().split("\n")[0]}`);
    return String(r.stdout || "");
  };
}

// loadChecked(file|undefined) -> {set} | {errors}. --set checks that set alone; else every shipped set.
function loadChecked(file) {
  let sets;
  try {
    sets = file ? [SET.loadSet(file)] : SET.shippedSets();
  } catch (e) {
    return { errors: [`cannot read the set: ${(e && e.message) || e}`] };
  }
  if (sets.length === 0) return { errors: ["no shipped QCD-KPI set"] };
  const errors = [];
  for (const s of sets) errors.push(...SET.validateSet(s).errors.map((m) => `v${s && s.version}: ${m}`));
  errors.push(...SET.validateIdStability(sets).errors);
  return errors.length ? { errors } : { set: sets[sets.length - 1] };
}

function withTimeout(promise, ms) {
  let timer;
  const t = new Promise((_, reject) => { timer = setTimeout(() => reject(timeoutError(ms)), ms); });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}

// measureOne(row, registry, ctx, ms) -> {value, components, reason} | {unmeasured}. ctx.gh / ctx.git share
// one deadline; a source that returns after it (synchronous work the timer could not cut) is a timeout too.
async function measureOne(row, registry, ctx, ms) {
  const src = registry[row.source];
  if (!src || typeof src.measure !== "function") return { unmeasured: `unknown source: ${row.source}` };
  const deadline = Date.now() + ms;
  const bound = Object.assign({}, ctx, { deadline, gh: runner("gh", ms, deadline), git: runner("git", ms, deadline) });
  let m;
  try {
    m = await withTimeout(Promise.resolve().then(() => src.measure(bound)), ms);
    if (Date.now() > deadline) throw timeoutError(ms);
  } catch (e) {
    return { unmeasured: `${row.source}: ${String((e && e.message) || e).split("\n")[0]}` };
  }
  if (m && typeof m.unmeasured === "string") return { unmeasured: m.unmeasured || `${row.source}: unmeasured` };
  if (m && typeof m.empty === "string") return { empty: m.empty || `${row.source}: empty window` };
  if (!m || typeof m.value !== "number" || !Number.isFinite(m.value)) return { unmeasured: `${row.source}: no numeric value` };
  return m;
}

const rootsOf = () => ({
  stateDir: getStateRoot(), plansDir: getWorkflowPlansDir(), logDir: resolveLogDir(),
  transcriptBase: process.env.CLAUDE_TRANSCRIPT_BASE_DIR || path.join(os.homedir(), ".claude", "projects"),
});

const lineOf = (l) => ({ breached: l.breached, terms: l.terms, reference: l.reference });
const NOT_JUDGED = { breached: false, terms: [], reference: false };

async function measure(opts, io) {
  const loaded = loadChecked(opts.set);
  if (loaded.errors) {
    io.err(`qcd-kpi: invalid set, nothing measured:\n  ${loaded.errors.join("\n  ")}`);
    return 1;
  }
  const set = loaded.set;
  let registry;
  try {
    registry = require(path.resolve(opts["source-registry"] || DEFAULT_REGISTRY));
  } catch (e) {
    io.err(`qcd-kpi: cannot load the source registry: ${(e && e.message) || e}`);
    return 1;
  }
  const now = new Date(opts.now || Date.now());
  const envMs = Number(process.env.QCD_KPI_SOURCE_TIMEOUT_MS);
  const timeoutOf = (row) => (envMs > 0 ? envMs : row.timeout_ms || DEFAULT_TIMEOUT_MS);
  const env = loadEnvMap();
  for (const w of envWarnings(env, set.kpis)) io.err(`qcd-kpi: ${w}`);
  const gh = runner("gh", timeoutOf({}));
  const roots = rootsOf();
  const { rows } = ledger.readRows();
  let written = 0;
  const failed = [];
  for (const raw of set.kpis) {
    const past = ledger.series(canonicalId(raw.id), rows);
    const last = past.filter((r) => r.status === "measured" || r.status === "empty").pop() || null;
    if (!isDue(raw.cadence, last && last.measured_at, now)) continue;
    const row = applyEnvOverrides(raw, env);
    const hash = SET.definitionHash(row);
    const prev = past.filter((r) => r.status === "measured" && r.definition_hash === hash).pop() || null;
    const ctx = { now, window: row.window, formula: row.formula, roots, env, prev };
    const m = await measureOne(row, registry, ctx, timeoutOf(row));
    const empty = typeof m.empty === "string";
    const measured = !m.unmeasured && !empty;
    const baseline = measured && Number.isFinite(m.baseline) ? m.baseline : resolveBaseline(row, prev, measured ? m.value : null, hash);
    const reasons = [];
    let warn = NOT_JUDGED;
    let hard = NOT_JUDGED;
    if (measured) {
      const act = {};
      for (const k of ["warn", "hard"]) if (row.activation && row.activation[k]) act[k] = activation.evaluate(row.activation[k], { gh });
      const j = judge(row, m, baseline, now, { adoptedAt: set.adopted_at, activation: act });
      warn = promote.warnState(past, { warn: lineOf(j.warn), measured_at: now.toISOString(), definition_hash: hash });
      hard = lineOf(j.hard);
      if (m.reason) reasons.push(m.reason);
      reasons.push(...j.warn.reasons.map((r) => `warn ${r}`), ...j.hard.reasons.map((r) => `hard ${r}`));
    } else reasons.push(empty ? m.empty : m.unmeasured);
    const out = {
      kpi_id: row.id, kpi_set_version: set.version, definition_hash: hash, method: row.method,
      status: measured ? "measured" : empty ? "empty" : "unmeasured", reason: reasons.length ? reasons.join("; ") : null,
      value: measured ? m.value : null, components: (measured && m.components) || {},
    };
    if (measured && m.track) out.track = m.track;
    if (row.jev_part && !empty) out.jev_part = "unmeasured";
    Object.assign(out, {
      unit: row.unit, measured_at: now.toISOString(), baseline, warn, hard,
      owner_pm: row.owner_pm, priority: row.priority, cadence: row.cadence,
    });
    const w = ledger.appendRow(out);
    if (w && w.ok === false) failed.push(`${row.id}(${w.error})`);
    else written += 1;
  }
  io.out(`qcd-kpi: set v${set.version}, ${written} row(s) written`);
  if (failed.length === 0) return 0;
  io.err(`qcd-kpi: ledger write failed for ${failed.length} row(s): ${failed.join(", ")}`);
  return 3;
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
  const daily = require("./daily/commands");
  const run = { measure, show, "reserve-fixer": reserveFixer, "release-fixer": releaseFixer, backfill: daily.backfill, trend: daily.trend, report: daily.report }[parsed.cmd];
  return run(parsed.opts, o, { runner, roots: rootsOf(), env: loadEnvMap() });
}

module.exports = { main, parseArgs, loadChecked, runner };
