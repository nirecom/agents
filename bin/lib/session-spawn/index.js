"use strict";
// spawnSession({kind, argv, text, origin, cwd, deadline, handover}) -> Promise<{ok: true, attachId, name, searchKey, warnings} |
// {ok: false, exitCode, reason, lines, name}> (#3380): the one place that holds the order of a launch.
// Everything that can refuse comes before the reservation, and .id is written before the lock of confirmSpawn is taken,
// so a stop in between leaves nothing that counts as free. origin: "terminal" (argv) | "hook" (text typed by the user) |
// "handover" (handover: {ticketId}, #3334; the ticket stands in for the user, the capacity and its own session-upstream).
// deadline: the process.uptime() in ms by which all must have ended, or null; its reserves are taken off first.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");
const { fitName } = require("../../../hooks/lib/session-name");
const { refLabel } = require("../../../hooks/lib/issue-identity");
const { reservationsFile } = require("../../../hooks/lib/session-reservations");
const { reserveSpawn, confirmSpawn, cancelSpawn } = require("../../../hooks/lib/session-reservations/spawn");
const { takeCensusDetail, maxSessionsStrict } = require("../../../hooks/lib/session-census");
const { readSessionsEntries, isPidAlive } = require("../../../hooks/lib/claude-sessions");
const { readablePmEntries, assertNameFree, migrationDone } = require("../../../hooks/pm-session/writer-common");
const args = require("./args");
const config = require("./config");
const { issueKeys } = require("./issue-keys");
const { trustOf } = require("./trust");
const { probe } = require("./gateway");
const { childEnv, sessionEnv } = require("./env");
const settingsFile = require("./settings-file");
const { launch, resolveClaude } = require("./launch");
const { refuse } = require("./refusal");
const { handoverOf } = require("./handover");

const WAIT_MS = Object.freeze({ origin: 2000, gateway: 1000, census: 5000, lock: 15000, claude: 30000, settle: 15000 });
const HOOK_RESERVE_MS = Object.freeze({ claude: 4000, settle: 1000, output: 700 });
// Less than this cannot finish a census under the lock.
const MIN_LEFT_MS = 300;

class Stop extends Error {
  constructor(refusal) { super(refusal.reason); this.refusal = refusal; }
}
const stop = (code, detail) => { throw new Stop(refuse(code, detail)); };
const orStop = (result) => { if (result.ok === false) throw new Stop(result); return result; };

// clockOf(deadline) -> the wait each step may use. before(step): a wait that ends while the launch still fits.
function clockOf(deadline) {
  if (deadline === null || deadline === undefined) return { before: (step) => WAIT_MS[step], after: (step) => WAIT_MS[step], spent: () => false };
  const held = Object.values(HOOK_RESERVE_MS).reduce((a, b) => a + b, 0);
  const left = () => deadline - held - process.uptime() * 1000;
  return {
    before: (step) => { if (left() < MIN_LEFT_MS) stop("busy"); return Math.min(WAIT_MS[step], Math.floor(left())); },
    after: (step) => HOOK_RESERVE_MS[step],
    spent: () => left() < MIN_LEFT_MS,
  };
}

function checkPm(parsed, origin, exceptKey) {
  // session-id-ssot: waived (presence check) — an inferred id would refuse the user's own terminal
  if (origin !== "hook" && !parsed.handover && (process.env.CLAUDECODE || process.env.CLAUDE_CODE_SESSION_ID || process.stdin.isTTY !== true)) stop("pm-origin");
  let entries;
  try { entries = readablePmEntries(); } catch (e) { stop("pm-state-unreadable", { problem: e.message }); }
  try {
    return assertNameFree(parsed.name, entries, { done: migrationDone(), exceptKey });
  } catch (e) {
    return stop("pm-name-taken", { problem: e.message });
  }
}

function checkMax() {
  const max = maxSessionsStrict();
  if (max.ok) return;
  if (max.reason === "unreadable") stop("env-unreadable", { key: max.key });
  stop("env-value", { key: max.key, problem: "must be a positive integer" });
}

function keysOf(refs, folder, clock) {
  try {
    return issueKeys(refs, folder, { timeoutMs: clock.before("origin") });
  } catch (e) {
    if (e instanceof Stop) throw e;
    return stop("repo-unresolved");
  }
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const envOf = (file) => { const { env } = readJson(file) || {}; return env && typeof env === "object" ? env : {}; };

function writeSettings(launchId, plan) {
  const own = ["settings.json", "settings.local.json"].map((f) => path.join(plan.folder, ".claude", f));
  return settingsFile.write({
    launchId, localLlmFile: plan.values.localLlmFile,
    sessionEnv: sessionEnv({
      env: process.env, root: plan.root, nodeDir: path.dirname(process.execPath), name: plan.name,
      settingsEnvs: [path.join(plan.claudeDir, "settings.json"), ...own].map(envOf),
      localEnv: plan.values.localLlmFile ? envOf(plan.values.localLlmFile) : null,
    }),
  });
}

function sweepOld(clock) {
  const entries = readSessionsEntries(["sessionId", "pid", "startedAt", "kind"], { deadline: Date.now() + clock.before("census"), optional: ["startedAt", "kind"], strict: true, emptyOk: true });
  settingsFile.sweep(Array.isArray(entries) ? entries.filter((e) => isPidAlive(e.pid)) : null, Date.now());
}

function reserve(plan, launchId, clock) {
  const where = { reservationsFile: reservationsFile(), sessionsDir: path.join(plan.claudeDir, "sessions") };
  const { handover } = plan.parsed;
  let r;
  try {
    r = reserveSpawn({
      handover: handover && { upstreamSid: handover.fromSid },
      kind: plan.parsed.kind, issues: plan.issues, name: plan.parsed.name, launchId, claudeDir: plan.claudeDir, nowMs: Date.now(), maxWaitMs: clock.before("lock"),
      census: () => takeCensusDetail({ strictList: true, atMs: Date.now(), budgetMs: clock.before("census") }),
    });
  } catch (e) {
    if (e instanceof Stop) throw e;
    if (clock.spent()) stop("busy");
    return stop(e.code === "ELOCKWAIT" ? "lock-timeout" : "reservations-unusable", where);
  }
  if (r.status === "reserved") return r.id;
  if (r.reason === "unknown" && !r.sessionId && clock.spent()) stop("busy");
  return stop(r.reason, { ...r, ...where });
}

const attempt = (run) => { try { return run() === true; } catch { return false; } };

async function start(plan, launchId, id, clock) {
  const undo = (settings) => {
    attempt(() => cancelSpawn(id, { maxWaitMs: clock.after("settle") }));
    if (settings) attempt(() => settingsFile.remove(settings));
  };
  let settings = null;
  try {
    sweepOld(clock);
    settings = writeSettings(launchId, plan);
    clock.before("census");
  } catch (e) {
    undo(settings || launchId);
    throw e instanceof Stop ? e : new Stop(refuse("settings-file"));
  }
  const { name, folder } = plan;
  const searchKey = searchKeyOf(plan.parsed);
  const run = await launch({
    claude: plan.claude, prompt: args.firstPrompt(plan.parsed), name, config: plan.values, settingsPath: settings, cwd: folder,
    env: childEnv(process.env), timeoutMs: clock.after("claude"),
  });
  if (run.status === "failed") {
    undo(settings);
    return { ...refuse("launch-failed", { output: run.output }), name };
  }
  if (run.status === "unconfirmed") return { ...refuse("launch-unconfirmed", { name, searchKey, output: run.output }), name };
  const bound = settingsFile.bind(launchId, run.attachId);
  const confirmed = attempt(() => confirmSpawn(id, run.attachId, { maxWaitMs: clock.after("settle") }));
  const warnings = bound || confirmed ? [] : ["warning: the session ID could not be recorded, so this session is not counted from 120 seconds after the launch until its workflow or PM state exists."];
  return { ok: true, attachId: run.attachId, name, searchKey, warnings: [...plan.warnings, ...warnings] };
}

const shownRefs = (parsed) => parsed.shown || parsed.refs;
// Only a handover can start a workflow session with no issue.
const isNameless = (parsed) => parsed.kind === "workflow" && shownRefs(parsed).length === 0;
const upstreamTag = (parsed) => parsed.handover.fromSid.slice(0, 8);

function nameOf(parsed) {
  const subject = isNameless(parsed) ? [upstreamTag(parsed)] : shownRefs(parsed).map(refLabel);
  return fitName([parsed.kind === "pm" ? `pm ${parsed.name}` : "wf", ...subject].join(" "));
}

// searchKeyOf(parsed) -> the part of the name that stays when the title hook replaces it. A later issue may be cut there.
function searchKeyOf(parsed) {
  if (parsed.kind === "pm") return parsed.name;
  return isNameless(parsed) ? upstreamTag(parsed) : `#${shownRefs(parsed)[0].number}`;
}

function parsedOf(o) {
  if (o.origin === "handover") return handoverOf(o);
  const parsed = o.origin === "hook" ? args.parsePmText(o.text) : args[o.kind === "pm" ? "parsePmTerminal" : "parseWf"](o.argv);
  return parsed.ok ? { ok: true, parsed } : parsed;
}

// planOf(o, clock) -> everything the launch needs, with nothing written yet.
async function planOf(o, clock) {
  const { parsed, exceptKey } = orStop(parsedOf(o));
  const root = config.pinMainRoot();
  if (!root) stop("main-root-unknown");
  const warnings = parsed.kind === "pm" ? checkPm(parsed, o.origin, exceptKey) : [];
  const cwd = toWindowsPath(o.cwd);
  const folder = config.mainRootOf(cwd, clock.before("origin"));
  if (!folder) stop("no-repository", { cwd });
  const issues = keysOf(parsed.refs, folder, clock);
  const values = orStop(config.readSpawnConfig(parsed.kind, parsed.localLlm));
  if (!parsed.handover) checkMax();
  const { claudeDir, claudeJson } = orStop(config.resolveClaudeDir());
  const claude = resolveClaude(process.env);
  if (!claude) stop("no-claude");
  const trust = trustOf(folder, { claudeJson });
  if (trust !== "trusted") stop(trust === "untrusted" ? "untrusted" : "trust-unknown", { folder, file: claudeJson });
  if (values.localLlmFile && !(await probe(values.localLlmFile, clock.before("gateway"))).ok) stop("gateway-unreachable");
  return { parsed, root, warnings, folder, issues, values, claudeDir, claude, name: nameOf(parsed) };
}

async function spawnSession(o) {
  const clock = clockOf(o.deadline);
  try {
    clock.before("lock");
    const plan = await planOf(o, clock);
    const launchId = crypto.randomUUID();
    return await start(plan, launchId, reserve(plan, launchId, clock), clock);
  } catch (e) {
    return e instanceof Stop ? e.refusal : refuse("internal-error", { code: e.code || e.name });
  }
}

// reportOf(result) -> {stdout, stderr, exitCode}: what both commands print.
function reportOf(result) {
  if (!result.ok) return { stdout: `REASON=${result.reason}\n`, stderr: `${result.lines.join("\n")}\n`, exitCode: result.exitCode };
  const { attachId, name, searchKey, warnings } = result;
  return {
    stdout: `ATTACH_ID=${attachId}\nSESSION_NAME=${name}\nATTACH=claude attach ${attachId}\nThe session name changes later; look for ${searchKey} in the session list.\nThe session was started; whether its first command went through is not confirmed. Attach to check.\n`,
    stderr: warnings.map((w) => `${w}\n`).join(""), exitCode: 0,
  };
}

module.exports = { spawnSession, reportOf };
