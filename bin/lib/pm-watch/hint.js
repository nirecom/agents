"use strict";
// The line that tells a PM session without a running watch to start `pm-watch run` (#2944). A hook calls it, so it only
// checks what is cheap: no process start time is read, and the record is never changed.

const path = require("node:path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const io = require(path.join(HOOKS, "workflow-state", "state-io"));
const S = require(path.join(HOOKS, "pm-session", "schema"));
const { isPidAlive } = require(path.join(HOOKS, "lib", "claude-sessions"));
const { peekRegistration, claudePidOf } = require("./store");

const OVERDUE_MAX_MS = 5 * 60 * 1000;
// The Stop hook recognizes the running watch by this exact text (#3334).
const WATCH_COMMAND = 'node "$AGENTS_MAIN_ROOT/bin/pm-watch" run';
const HINT = `[pm-watch] No watch is running for this PM. Run ${WATCH_COMMAND} with the Bash tool's run_in_background: true.`;

function isWatched(sid, pmId) {
  const { registration: reg, next_at: nextAt } = peekRegistration(pmId);
  if (!reg || reg.session !== sid || !reg.claude || !reg.cli) return false;
  if (nextAt !== null && Date.now() - nextAt > OVERDUE_MAX_MS) return false;
  return [reg.claude.pid, reg.cli.pid].every((pid) => Number.isInteger(pid) && isPidAlive(pid)) && claudePidOf(sid, isPidAlive) === reg.claude.pid;
}

// watchLines(sid) -> the hint as lines, or [] for a session that is no active PM or whose watch runs. May throw.
function watchLines(sid) {
  const raw = io.readRawState(sid);
  if (!S.isActivePm(raw) || typeof raw.pm.id !== "string") return [];
  return isWatched(sid, raw.pm.id) ? [] : [HINT];
}

module.exports = { WATCH_COMMAND, watchLines };
