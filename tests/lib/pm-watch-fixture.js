"use strict";
// Shared world of the #2944 PM watch tests (tests/{bin,hooks}/feature-2944-pm-watch-*.js). No case markers.
// Everything the watch reads is a real file in a temp dir: the PM and workflow states, the Claude Code sessions
// entries, the transcripts and the watch record. Only the clock, the sleep, the process probes and the forge's
// issue states are injected. The clock starts at the real time, so real mtimes and injected times share one axis.
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate } = require("./harness");
const P = require("./pm-state-fixture");

const MIN = 60000;
const DAY = 24 * 60 * MIN;
const STALL_MS = 60 * MIN;
const INTERVAL_MS = 15 * MIN;
const BIN = path.join(P.ROOT, "bin", "pm-watch");
const RUN = "bin/lib/pm-watch/run.js";
const NEXT_COMMAND = 'NEXT_COMMAND=node "$AGENTS_MAIN_ROOT/bin/pm-watch" run';
const CLI_PID = 900001;
const ENV = ["CLAUDE_CONFIG_DIR", "CLAUDE_TRANSCRIPT_BASE_DIR", "HOME", "USERPROFILE", "AGENTS_MAIN_ROOT"];
const OTHER_PID = process.ppid;

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-watch-"));
const saved = ENV.map((k) => [k, process.env[k]]);
const DIRS = { CLAUDE_CONFIG_DIR: "claude", CLAUDE_TRANSCRIPT_BASE_DIR: "transcripts", HOME: "home", USERPROFILE: "home", AGENTS_MAIN_ROOT: "root" };
for (const k of ENV) { process.env[k] = path.join(TMP, DIRS[k]); fs.mkdirSync(process.env[k], { recursive: true }); }
const PROJECT = path.join(process.env.CLAUDE_TRANSCRIPT_BASE_DIR, "project");
const SESSIONS = path.join(process.env.CLAUDE_CONFIG_DIR, "sessions");
fs.mkdirSync(PROJECT);
fs.mkdirSync(SESSIONS);

function cleanup() {
  for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 });
  restore();
}

let deadPid = 0;
// dead() -> the pid of a child that has exited.
const dead = () => deadPid || (deadPid = cp.spawnSync(process.execPath, ["-e", ""], { timeout: 30000 }).pid);

let n = 0;
const nextSid = () => P.uuid(0x29440000 + (++n));
const ref = (number) => ({ repo: "o/r", number });
const pmId = (k) => `pm-watch${String.fromCharCode(97 + Math.floor(k / 26 / 26) % 26, 97 + Math.floor(k / 26) % 26, 97 + (k % 26))}aa`;

// Sessions entries, one file per sid; entry(sid, {name, pid}) writes it, drop(sid) ends the session.
const entryFile = (sid) => path.join(SESSIONS, `${sid}.json`);
function entry(sid, o = {}) {
  fs.writeFileSync(entryFile(sid), JSON.stringify({ sessionId: sid, name: o.name || `s-${sid.slice(0, 8)}`, updatedAt: o.updatedAt || Date.now(), pid: o.pid || process.pid }));
}
const drop = (sid) => fs.rmSync(entryFile(sid), { force: true });

// fresh() — an empty state dir, no live session and no known issue state: each case starts from nothing.
const forge = new Map();
function fresh() {
  for (const d of [process.env.WORKFLOW_STATE_DIR, process.env.WORKFLOW_PLANS_DIR, SESSIONS, PROJECT]) {
    for (const f of fs.readdirSync(d)) fs.rmSync(path.join(d, f), { recursive: true, force: true });
  }
  forge.clear();
}

// pmSession({issues, id, since, archived_at}) -> {sid, id} of a live PM session holding issues (numbers of o/r).
function pmSession(o = {}) {
  const sid = nextSid();
  const id = o.id || pmId(n);
  P.seedPm(sid, P.pm({ id, name: `PM-watch${n}`, issues: (o.issues || [4101]).map(ref), current_since: o.since, archived_at: o.archived_at }));
  entry(sid);
  return { sid, id };
}
const editPm = (sid, patch) => { const st = P.raw(sid); Object.assign(st.pm, patch); P.writeRaw(sid, st); };

// intent(sid, refs) — the session's intent, whose `## Issues` names refs ("owner/repo#N", or "#N" without a repo).
const intent = (sid, refs) => fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), `# Intent\n\n## Issues\n\n${refs.map((r) => `- ${r}: A title`).join("\n")}\n`);

// worker({issue, pmId, name, waits, closes}) -> the sid of a live workflow session working on issue; waits sets its
// session wait; closes (refs) names its issues in the intent alone, with no owner record.
function worker(o = {}) {
  const sid = nextSid();
  P.seedState(sid, { wfInit: "complete" });
  if (o.closes) intent(sid, o.closes);
  else {
    const st = P.raw(sid);
    st.pm_owner_records = { [`o/r#${o.issue || 4101}`]: { pm_id: o.pmId || null, at: "2026-11-01T00:00:00.000Z" } };
    P.writeRaw(sid, st);
  }
  entry(sid, { name: o.name });
  if (o.waits) setWait(sid, o.waits);
  return sid;
}
function setWait(sid, numbers) {
  const r = P.load("hooks/lib/session-wait/write.js").setWait(sid, numbers.map(ref), "user");
  if (!r.ok) throw new Error(`fixture: setWait ${JSON.stringify(r)}`);
}

// Transcripts: say(sid, ms, type) appends one line of that type; agent(sid, ms) is a subagent transcript last written at ms.
const transcript = (sid) => path.join(PROJECT, `${sid}.jsonl`);
const iso = (ms) => new Date(ms).toISOString();
const touch = (file, ms) => fs.utimesSync(file, new Date(ms), new Date(ms));
function say(sid, ms, type = "assistant") {
  fs.appendFileSync(transcript(sid), `${JSON.stringify({ type, sessionId: sid, timestamp: iso(ms), message: { role: type, content: "fixture" } })}\n`);
}
function agent(sid, ms) {
  const dir = path.join(PROJECT, sid, "subagents");
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, "agent-fixture.jsonl");
  fs.writeFileSync(f, `${JSON.stringify({ type: "assistant", timestamp: iso(ms) })}\n`);
  touch(f, ms);
}

// The watch record.
const recordFile = (id) => path.join(process.env.WORKFLOW_STATE_DIR, "pm-watch", `${id}.json`);
const hasRecord = (id) => fs.existsSync(recordFile(id));
const record = (id) => JSON.parse(fs.readFileSync(recordFile(id), "utf8"));
function seedRecord(id, o) {
  fs.mkdirSync(path.dirname(recordFile(id)), { recursive: true });
  fs.writeFileSync(recordFile(id), typeof o === "string" ? o : JSON.stringify(Object.assign({ registration: null, next_at: null, stalls: {}, waits: {} }, o)));
}

// The process table of the injected probes: every pid runs since BOOT unless starts or gone says otherwise.
const BOOT = Date.now() - DAY;
function probes(o = {}) {
  const starts = o.starts || {};
  const gone = o.gone || [];
  return {
    startTimeOf: (pid) => (o.unreadable ? { ok: false } : { ok: true, ms: starts[pid] || BOOT }),
    kill: (pid) => { if (gone.includes(pid)) { const e = new Error("ESRCH"); e.code = "ESRCH"; throw e; } return true; },
  };
}
const registration = (sid, o = {}) => ({ session: sid, claude: Object.assign({ pid: process.pid, start_ms: BOOT }, o.claude), cli: Object.assign({ pid: CLI_PID, start_ms: BOOT }, o.cli), at: iso(BOOT) });

// The forge: state(number) of forge is "OPEN" | "CLOSED"; any other issue cannot be read.
const links = require(path.join(P.ROOT, "bin", "lib", "forge-issue-links.js"));
links.fetchIssueStates = (refs) => ({
  ok: true, results: Object.fromEntries(refs.map((r) => [`${r.repo}#${r.number}`.toLowerCase(), forge.has(r.number) ? { ok: true, state: forge.get(r.number) } : { ok: false, reason: "gh_exec_failed" }])),
});

// watch(sid, o) -> {code, out, err, lines, sleeps, slept, now}: one `pm-watch run` of session sid from o.now.
//   o.onSleep(r, i) runs after the i-th sleep (r.now may be moved); o.onOut(text) at each output.
//   A run that never ends stops at MAX_SLEEPS, so a case fails instead of hanging.
const MAX_SLEEPS = 600;
async function watch(sid, o = {}) {
  const r = { code: null, out: "", err: "", sleeps: [], now: o.now || Date.now() };
  const p = probes(o);
  const deps = Object.assign({
    sessionId: sid, cliPid: o.cliPid || CLI_PID, intervalMs: INTERVAL_MS, stallMs: STALL_MS, now: () => r.now,
    out: (s) => { r.out += s; if (o.onOut) o.onOut(String(s)); }, err: (s) => { r.err += s; },
    sleep: async (ms) => {
      r.sleeps.push(ms);
      r.now += ms;
      if (r.sleeps.length > MAX_SLEEPS) throw new Error(`pm-watch did not end after ${MAX_SLEEPS} sleeps`);
      if (o.onSleep) await o.onSleep(r, r.sleeps.length);
    },
  }, p, o.deps);
  r.code = await P.load(RUN).main(o.argv || ["run"], deps);
  r.lines = r.out.split(/\r?\n/).filter(Boolean);
  r.slept = r.sleeps.reduce((a, b) => a + b, 0);
  return r;
}
// quiet(sid, id, o) -> watch() whose PM is archived after o.minutes (default three intervals): the run ends without an
// alert, and the case reads what did not come out.
function quiet(sid, o = {}) {
  const until = (o.now || Date.now()) + (o.minutes || 46) * MIN;
  return watch(sid, Object.assign({}, o, { onSleep: async (r, i) => { if (o.onSleep) await o.onSleep(r, i); if (r.now >= until) editPm(sid, { archived_at: iso(BOOT) }); } }));
}
const only = (r, kind) => r.lines.filter((l) => l.startsWith(`${kind} `));
const ended = (r) => r.lines.length === 1 && /^WATCH=ended REASON=\S+/.test(r.lines[0]);

module.exports = {
  P, TMP, MIN, DAY, STALL_MS, INTERVAL_MS, BIN, BOOT, CLI_PID, OTHER_PID, NEXT_COMMAND, SESSIONS, cleanup, dead, nextSid, ref, entry, drop, fresh, forge,
  pmSession, editPm, intent, worker, setWait, transcript, touch, iso, say, agent, recordFile, hasRecord, record, seedRecord, registration, watch, quiet, only, ended,
};
