"use strict";
// `pm-watch run` (#2944): holds the PM's one watch registration, judges every intervalMs, and ends with the first alert,
// so the PM session that runs it in the background is woken. It sends no message and writes nothing to the forge.
// A read that fails is retried at the next judgment, never taken as "nothing to report" or as the end of the session.
// Exit: 0 alert, already registered or ended; 1 not a PM session or no registration possible; 2 usage.

const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const io = require(path.join(HOOKS, "workflow-state", "state-io"));
const { resolveSessionId } = require(path.join(HOOKS, "workflow-state", "session-id"));
const S = require(path.join(HOOKS, "pm-session", "schema"));
const scan = require(path.join(HOOKS, "pm-session", "scan"));
const { levelOf } = require(path.join(HOOKS, "pm-session", "pml2"));
const { withPmLock } = require(path.join(HOOKS, "pm-session", "pm-lock"));
const { ownerLiveness } = require(path.join(HOOKS, "lib", "owner-liveness"));
const { startTimeOf } = require(path.join(HOOKS, "lib", "process-start-time"));
const { readSessionsEntries } = require(path.join(HOOKS, "lib", "claude-sessions"));
const { refDisplay } = require(path.join(HOOKS, "lib", "issue-identity"));
const L = require(path.join(HOOKS, "lib", "session-wait", "list"));
const { resolveOwnerRepoFromOrigin } = require("../forge-issue-links");
const store = require("./store");
const { judge, lastActivityOf } = require("./judge");
const { WATCH_COMMAND } = require("./hint");
const { pendingTicketOf } = require(path.join(HOOKS, "lib", "session-handover", "pending"));

const MIN_MS = 60000;
const SLICE_MS = MIN_MS;
const LOCK_WAIT_MS = 10000;
const START_TIME_MS = 5000;
const CENSUS_MS = 3000;
const FORGE_MS = 5000;

const DEFAULTS = {
  now: Date.now,
  sleep: (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }),
  out: (text) => { process.stdout.write(text); },
  err: (text) => { process.stderr.write(text); },
  cliPid: process.pid,
  startTimeOf,
  kill: (pid, signal) => process.kill(pid, signal),
  intervalMs: 15 * MIN_MS,
  stallMs: 60 * MIN_MS,
};

// pmOf(sid) -> the pm key of a PM session, archived or not; throws with the reason otherwise.
function pmOf(sid) {
  if (typeof sid !== "string" || !io.SESSION_ID_VALID_RE.test(sid)) throw new Error("no session id; run it in the PM session");
  const raw = io.readRawState(sid);
  if (!S.hasPmMark(raw) || typeof raw.pm.id !== "string") throw new Error(`session ${sid} is not a PM session`);
  return raw.pm;
}

const isDead = (owner, d) => ownerLiveness(owner, { startTimeOf: d.startTimeOf, kill: d.kill }) === "dead";
const isAlive = (d) => (pid) => !isDead({ pid }, d);

function isValid(reg, sid, claudePid, d) {
  return Boolean(reg) && reg.session === sid && Boolean(reg.claude) && reg.claude.pid === claudePid
    && Boolean(reg.cli) && Number.isInteger(reg.cli.pid) && !isDead(reg.claude, d) && !isDead(reg.cli, d);
}

const isSameHolder = (a, b) => Boolean(a) && Boolean(a.cli) && a.session === b.session && a.cli.pid === b.cli.pid && a.cli.start_ms === b.cli.start_ms;

// isSuperseded(sid) -> true when another session is the PM's current generation; false when the states cannot tell.
function isSuperseded(sid) {
  const { entries } = scan.listPmFilesReport();
  return entries.some((e) => e.session_id === sid) && !scan.isCurrentGeneration(sid, entries);
}

// createWatch(sid, pmId, d) -> the registration and the record of this run; every access to the record takes the PM lock.
function createWatch(sid, pmId, d) {
  let mine = null;
  let corrupt = false;

  const locked = (fn) => withPmLock(() => {
    const r = store.readRecord(pmId, { now: d.now() });
    if (r.corrupt) {
      corrupt = true;
      r.record.registration = mine;
    }
    return fn(r.record);
  }, { waitMs: LOCK_WAIT_MS });

  // register() -> {next_at}, or null when a valid registration is there. The processes are probed before the lock is
  // taken, since a probe may take a second; a registration that changed meanwhile is probed again.
  function register() {
    const claudePid = store.claudePidOf(sid, isAlive(d));
    if (claudePid === null) throw new Error(`session ${sid} has no Claude Code sessions entry`);
    const processOf = (pid) => {
      const st = d.startTimeOf(pid, { timeoutMs: START_TIME_MS });
      return { pid, start_ms: st.ok ? st.ms : null };
    };
    const next = { session: sid, claude: processOf(claudePid), cli: processOf(d.cliPid), at: new Date(d.now()).toISOString() };
    for (;;) {
      const probed = store.peekRegistration(pmId).registration;
      const taken = isValid(probed, sid, claudePid, d);
      const result = locked((record) => {
        if (JSON.stringify(record.registration) !== JSON.stringify(probed)) return undefined;
        if (taken) return null;
        store.writeRecord(pmId, Object.assign(record, { registration: next }));
        return { next_at: record.next_at };
      });
      if (result) mine = next;
      if (result !== undefined) return result;
    }
  }

  // update(patch) -> the record with patch written, or null when the registration is no longer this run's.
  const update = (patch) => locked((record) => {
    if (!isSameHolder(record.registration, mine)) return null;
    store.writeRecord(pmId, Object.assign(record, patch));
    return record;
  });

  // endReason() -> why this watch has to end, or null; a source that cannot be read is no reason.
  function endReason() {
    if (isDead(mine.claude, d)) return "claude-code-ended";
    const raw = io.readRawState(sid);
    if (raw && !S.isActivePm(raw)) return "pm-archived";
    if (isSuperseded(sid)) return "superseded";
    const pid = store.claudePidOf(sid, isAlive(d));
    if (pid === null) return "session-closed";
    return pid === mine.claude.pid ? null : "claude-code-replaced";
  }

  return { register, update, endReason, wasCorrupt: () => corrupt };
}

function sessionNames() {
  const entries = readSessionsEntries(["sessionId", "name"]);
  return new Map(Array.isArray(entries) ? entries.map((e) => [e.sessionId, e.name]) : []);
}

// look(sid, record, homeRepo, d) -> judge()'s result from what the host and the forge say now; throws when unknown.
function look(sid, record, homeRepo, d) {
  const pm = pmOf(sid);
  const level = levelOf(pm.id, scan.listActivePms(scan.listPmFilesReport().entries));
  const mine = L.waitsFor({ id: pm.id, level }, { budgetMs: CENSUS_MS });
  if (mine.unknown) throw new Error("the running sessions could not be listed");
  const names = sessionNames();
  const nameOf = (s) => names.get(s) || s.slice(0, 8);
  const setSeq = new Map(mine.sessions.map((s) => [s.sid, s.wait.set_seq]));
  const waits = L.describe(mine.sessions, { home: homeRepo, deadlineAt: Date.now() + FORGE_MS })
    .map((w) => ({ sid: w.sid, set_seq: setSeq.get(w.sid), name: nameOf(w.sid), own: w.own, refs: w.refs }));
  return judge({
    now: d.now(), stallMs: d.stallMs, issues: Array.isArray(pm.issues) ? pm.issues : [], homeRepo,
    sessions: mine.detail.workflowSessions, activityOf: lastActivityOf, nameOf, waits, record,
  });
}

// A session name is free text: without this it could break its line or forge another one.
const word = (text) => String(text).replace(/[\s\p{C}]+/gu, "_");
const oneLine = (text) => String(text).replace(/[\p{C}\u2028\u2029]/gu, "_");

function alertText(found, { homeRepo, badFile }) {
  const issue = (ref) => (ref ? word(refDisplay(ref, homeRepo)) : "-");
  return [
    "WATCH=alert",
    ...found.stalled.map((s) => `STALLED session=${s.sid} name=${word(s.name)} issue=${issue(s.issue)} idle_min=${Math.floor(s.idleMs / MIN_MS)} transcript=${oneLine(s.path)}`),
    ...found.closed.map((w) => `WAIT_CLOSED session=${w.sid} name=${word(w.name)} issue=${issue(w.own)} on=${w.on.map(issue).join(",")}`),
    ...(badFile ? [`The watch record was broken and was moved to ${oneLine(badFile)}; an alert already given may come again.`] : []),
    `NEXT_COMMAND=${WATCH_COMMAND}`,
    "First run NEXT_COMMAND with the Bash tool's run_in_background: true, then handle this alert.",
    "",
  ].join("\n");
}

function end(d, reason) {
  d.out(`WATCH=ended REASON=${reason}\n`);
  return 0;
}

// clearRegistration(pmId, now) — takes away a registration that an earlier watch of the PM left.
function clearRegistration(pmId, now) {
  if (!store.peekRegistration(pmId).registration) return;
  withPmLock(() => store.writeRecord(pmId, Object.assign(store.readRecord(pmId, { now }).record, { registration: null })), { waitMs: LOCK_WAIT_MS });
}

// watchLoop(watch, nextAt, ctx) -> the exit code, once the watch ends or has an alert to give.
async function watchLoop(watch, nextAt, { sid, pmId, homeRepo, d }) {
  const attempt = (what, fn) => {
    try { return { value: fn() }; } catch (e) {
      d.err(`pm-watch: ${what}: ${oneLine(e.message)}\n`);
      return { failed: true };
    }
  };
  for (;;) {
    for (let left = nextAt - d.now(); left > 0; left = nextAt - d.now()) await d.sleep(Math.min(SLICE_MS, left));

    const reason = attempt("the end of the session was not judged", watch.endReason).value;
    if (reason) {
      attempt("the registration was not removed", () => watch.update({ registration: null }));
      return end(d, reason);
    }
    const now = d.now();
    const held = attempt("the watch record was not read", () => watch.update({}));
    if (held.value === null) return end(d, "registration-replaced");
    const judged = held.failed ? held : attempt("judgment skipped until the next one", () => look(sid, held.value, homeRepo, d));
    const found = judged.value;
    const alert = Boolean(found) && found.stalled.length + found.closed.length > 0;
    // An alert given while the session waits to be handed over would be lost with it (#3334).
    if (pendingTicketOf(sid, d.now())) {
      nextAt = now + SLICE_MS;
      continue;
    }
    // The marks, the next time and the release are one write before the output: an alert is never given twice or lost.
    const patch = { next_at: now + d.intervalMs };
    if (alert) Object.assign(patch, { registration: null, stalls: found.stalls, waits: found.waits });
    const saved = attempt("the judgment was not recorded; judging again soon", () => watch.update(patch));
    if (saved.value === null) return end(d, "registration-replaced");
    if (alert && !saved.failed) {
      d.out(alertText(found, { homeRepo, badFile: watch.wasCorrupt() ? `${store.recordPath(pmId)}.bad` : null }));
      return 0;
    }
    nextAt = now + (saved.failed ? SLICE_MS : d.intervalMs);
  }
}

// main(argv, deps) -> Promise of the exit code; deps replaces the clock, the output and the process probes in tests.
async function main(argv, deps = {}) {
  const d = Object.assign({}, DEFAULTS, deps);
  if (argv.length !== 1 || argv[0] !== "run") {
    d.err("usage: pm-watch run (in the PM session, with run_in_background)\n");
    return 2;
  }
  let watch;
  let first;
  let ctx;
  try {
    const sid = "sessionId" in deps ? deps.sessionId : resolveSessionId();
    const pm = pmOf(sid);
    if (pm.archived_at) {
      clearRegistration(pm.id, d.now());
      return end(d, "pm-archived");
    }
    if (isSuperseded(sid)) return end(d, "superseded");
    const origin = resolveOwnerRepoFromOrigin();
    ctx = { sid, pmId: pm.id, homeRepo: origin.ok ? origin.ownerRepo : "", d };
    watch = createWatch(sid, pm.id, d);
    first = watch.register();
  } catch (e) {
    d.err(`pm-watch: ${oneLine(e.message)}\n`);
    return 1;
  }
  if (!first) {
    d.out("WATCH=already-registered\n");
    return 0;
  }
  return watchLoop(watch, first.next_at === null ? d.now() : first.next_at, ctx);
}

module.exports = { main };
