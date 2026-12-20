"use strict";
// bin/pm-state wait / waits (#3228). `wait --session <sid> --on <ref>… | --clear` writes the session wait state by
// "pm-cli"; it judges no permission (the PreToolUse guard hook did) and never reads CLAUDE_CODE_SESSION_ID.
// `waits [--all]` is read-only: the census and the waits the calling PM owns (every wait on the host with --all).

const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const io = require(path.join(HOOKS, "workflow-state", "state-io"));
const SW = require(path.join(HOOKS, "lib", "session-wait", "write"));

const BY = "pm-cli";
const WAITS_FORGE_MS = 5000;

// wait(argv, {parseFlags, fail, homeRepo}) -> {ok, session_id, wait: "set"|"cleared"}; exit 2 malformed, 1 refused.
function wait(argv, c) {
  // A shell drops an unquoted #N as a comment, which leaves --on without a value.
  if (argv[argv.length - 1] === "--on") c.fail(2, "wait: --on has no value; a shell drops an unquoted #N as a comment, so pass N");
  const o = c.parseFlags(argv, ["session", "on"], ["clear"], ["on"]);
  const sid = o.session;
  if (!SW.isSessionId(sid)) c.fail(2, "wait: --session <sid> is required");
  const on = o.on || [];
  if (Boolean(o.clear) === (on.length > 0)) c.fail(2, "wait takes exactly one of --on <ref>… and --clear");
  let r;
  if (o.clear) r = SW.clearWait(sid, BY);
  else {
    const refs = SW.refsOf(on, c.homeRepo);
    if (!refs.ok) c.fail(2, `wait: ${refs.reason}`);
    r = SW.setWait(sid, refs.refs, BY);
  }
  if (!r.ok) c.fail(1, `wait refused: ${r.reason}`);
  return { ok: true, session_id: sid, wait: o.clear ? "cleared" : "set" };
}

// callerPm() -> {id, level} of the env session's active PM, or null (waits then lists none without --all).
function callerPm() {
  const { resolveSessionId } = require(path.join(HOOKS, "workflow-state", "session-id"));
  const S = require(path.join(HOOKS, "pm-session", "schema"));
  const sid = resolveSessionId();
  if (typeof sid !== "string" || !io.SESSION_ID_VALID_RE.test(sid)) return null;
  const raw = io.readRawState(sid);
  if (!S.isActivePm(raw) || typeof raw.pm.id !== "string") return null;
  const scan = require(path.join(HOOKS, "pm-session", "scan"));
  return { id: raw.pm.id, level: require(path.join(HOOKS, "pm-session", "pml2")).levelOf(raw.pm.id, scan.listActivePms(scan.listPmFilesReport().entries)) };
}

function waits(argv, c) {
  const o = c.parseFlags(argv, [], ["all"]);
  const L = require(path.join(HOOKS, "lib", "session-wait", "list"));
  const me = o.all ? null : callerPm();
  const w = L.waitsFor(me || {}, { all: Boolean(o.all) });
  const d = w.detail;
  if (w.unknown) return { qcd_max_fixer_sessions: "unknown", max: d.max, workflow: null, waiting: null, sessions: [] };
  const mineOnly = !o.all && !me ? [] : w.sessions;
  const shown = L.describe(mineOnly, { home: c.homeRepo, deadlineAt: Date.now() + WAITS_FORGE_MS });
  return {
    qcd_max_fixer_sessions: d.qcdMaxFixerSessions, max: d.max, workflow: d.workflow, pm: d.pm, reserved: d.reserved, waiting: d.waiting,
    sessions: shown.map((s) => ({
      session_id: s.sid, name: s.name, own_issue: s.own ? `${s.own.repo}#${s.own.number}` : null, by: s.by,
      on: s.refs.map((r) => ({ ref: `${r.ref.repo}#${r.ref.number}`, state: r.state ? r.state.toLowerCase() : "unknown" })),
    })),
  };
}

module.exports = { wait, waits };
