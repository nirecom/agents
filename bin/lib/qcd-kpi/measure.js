"use strict";
// `bin/qcd-kpi measure`: runs KPIs of the set through their sources, judges them and appends one ledger row each.
// With --target (the cron-jobs runner) exactly those KPIs are asked for; without it the run plans its own targets by
// the runner's rules and logs its own start and end rows (#3383). Each KPI is measured under measure.lock after a
// fresh read of the ledger, so one attempt of one slot is measured once, whoever asks for it.
// A source that throws, hangs or is unknown becomes an unmeasured row; the run goes on.
const crypto = require("crypto");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const SET = require("./set");
const { judge } = require("./judge");
const { resolveBaseline } = require("./baseline");
const activation = require("./activation");
const promote = require("./promote");
const { applyEnvOverrides, envWarnings, loadEnvMap } = require("./env");
const ledger = require("../../../hooks/lib/qcd-kpi/ledger");
const { canonicalId } = require("../../../hooks/lib/qcd-kpi/rename");
const schedule = require("../../../hooks/lib/cron-jobs/schedule");
const jobLog = require("../../../hooks/lib/cron-jobs/job-log");
const { lockPath } = require("../../../hooks/lib/cron-jobs/files");
const { acquire } = require("../../../hooks/lib/cron-jobs/lock");
const { getStateRoot } = require("../../../hooks/workflow-state/state-io/state-root");
const { getWorkflowPlansDir } = require("../../../hooks/lib/workflow-plans-dir");
const { resolveLogDir } = require("../../../hooks/lib/jsonl-rotating-log");

const REPO = path.resolve(__dirname, "../../..");
const DEFAULT_REGISTRY = path.join(__dirname, "sources", "registry.js");
const DEFAULT_TIMEOUT_MS = 60000;
const MEASURE_WAIT_MS = 5 * 60 * 1000;
const JOB = "qcd-kpi";
const NOT_JUDGED = { breached: false, terms: [], reference: false };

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

// judgedRow(raw, past, run) -> the ledger row of one measurement; past is the KPI's series, oldest first.
async function judgedRow(raw, past, { set, registry, now, env, roots, timeoutOf }) {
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
    const gh = runner("gh", timeoutOf({}));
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
  return Object.assign(out, {
    unit: row.unit, measured_at: now.toISOString(), baseline, warn, hard,
    owner_pm: row.owner_pm, priority: row.priority, cadence: row.cadence,
  });
}

// measureTarget(raw, target, run, waitMs) -> "written" | "skipped" | {busy} | {failed}. Only ledger rows decide the
// skip: the start row of this very run would make it skip itself.
async function measureTarget(raw, { slot, attempt }, run, waitMs) {
  const lock = await acquire(lockPath("measure"), { waitMs });
  if (!lock.ok) return { busy: lock.reason };
  try {
    const { rows } = ledger.readRows();
    const id = canonicalId(raw.id);
    const done = schedule.settled({ target: { job: JOB, id }, slot, cadence: raw.cadence, ledger: rows, log: [], times: run.times });
    if (done.settled || done.attempts >= attempt) return "skipped";
    const row = await judgedRow(raw, ledger.series(id, rows), run);
    const w = ledger.appendRow(Object.assign(row, { schedule_slot: slot, attempt }));
    return w && w.ok === false ? { failed: w.error } : "written";
  } finally {
    lock.release();
  }
}

// scheduleTargets(set) -> the KPIs of the set as targets of schedule.plan.
const scheduleTargets = (set) => set.kpis.map((k) => ({ job: JOB, id: canonicalId(k.id), cadence: k.cadence }));

// plannedTargets({set, now, times}) -> [{id, slot, attempt}] that a manual run owes; the user asked, so the key is not read.
function plannedTargets({ set, now, times }) {
  const groups = schedule.plan({
    now, times, targets: scheduleTargets(set), ledger: ledger.readRows().rows, log: jobLog.readRows(),
    gates: { RUN_QCD_KPI: { on: true, reason: null } }, carried: [],
  });
  return groups.flatMap((g) => g.targets);
}

async function measureAll(targets, run, io, waitMs) {
  let written = 0;
  let code = 0;
  const failed = [];
  for (const target of targets) {
    const raw = run.set.kpis.find((k) => canonicalId(k.id) === canonicalId(target.id));
    if (!raw) {
      io.err(`qcd-kpi: ${target.id} not measured: set v${run.set.version} has no such KPI`);
      code = 1;
      continue;
    }
    const r = await measureTarget(raw, target, run, waitMs);
    if (r === "written") written += 1;
    else if (r.failed) failed.push(`${raw.id}(${r.failed})`);
    else if (r.busy) {
      io.err(`qcd-kpi: ${raw.id} not measured: ${r.busy}`);
      code = 3;
    }
  }
  io.out(`qcd-kpi: set v${run.set.version}, ${written} row(s) written`);
  if (failed.length === 0) return code;
  io.err(`qcd-kpi: ledger write failed for ${failed.length} row(s): ${failed.join(", ")}`);
  return 3;
}

// measureByHand(run, io, waitMs, targets) -> exit code; the start row is written before the first wait for the lock,
// so a runner that plans meanwhile counts this attempt.
async function measureByHand(run, io, waitMs, targets) {
  if (targets.length === 0) return measureAll([], run, io, waitMs);
  const row = { run_id: crypto.randomUUID(), name: JOB, targets };
  const started = Date.now();
  const w = jobLog.appendStart(row);
  if (!w.ok) {
    io.err(`qcd-kpi: cannot append to the job log (${w.error}); nothing measured`);
    return 3;
  }
  let code = 1;
  try {
    code = await measureAll(targets, run, io, waitMs);
  } finally {
    const e = jobLog.appendEnd({ ...row, exit_code: code, duration_ms: Date.now() - started, stdout_tail: "", stderr_tail: "" });
    if (!e.ok) io.err(`qcd-kpi: cannot append the end row to the job log (${e.error})`);
  }
  return code;
}

// measure(opts, io, {now, measureWaitMs, expectedTargets}) -> exit code (see cli.js). expectedTargets replaces
// plannedTargets for a run without --target.
async function measure(opts, io, deps = {}) {
  const loaded = loadChecked(opts.set);
  if (loaded.errors) {
    io.err(`qcd-kpi: invalid set, nothing measured:\n  ${loaded.errors.join("\n  ")}`);
    return 1;
  }
  let registry;
  try {
    registry = require(path.resolve(opts["source-registry"] || DEFAULT_REGISTRY));
  } catch (e) {
    io.err(`qcd-kpi: cannot load the source registry: ${(e && e.message) || e}`);
    return 1;
  }
  const { set } = loaded;
  const now = new Date(opts.now || (deps.now ? deps.now() : Date.now()));
  const envMs = Number(process.env.QCD_KPI_SOURCE_TIMEOUT_MS);
  const timeoutOf = (row) => (envMs > 0 ? envMs : row.timeout_ms || DEFAULT_TIMEOUT_MS);
  const env = loadEnvMap();
  for (const w of envWarnings(env, set.kpis)) io.err(`qcd-kpi: ${w}`);
  const run = { set, registry, now, env, roots: rootsOf(), timeoutOf, times: schedule.registeredTimes() };
  const waitMs = deps.measureWaitMs === undefined ? MEASURE_WAIT_MS : deps.measureWaitMs;
  if (opts.target) return measureAll(opts.target, run, io, waitMs);
  return measureByHand(run, io, waitMs, await (deps.expectedTargets || plannedTargets)(run));
}

module.exports = { measure, loadChecked, runner, rootsOf, scheduleTargets };
