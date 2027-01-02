"use strict";
// hooks/stop-session-handover/own-signal.js — what the Stop of a session does about its own handover (#3334): ask for the
// stocktaking, issue the ticket, wait for the end of the handover, and say why one failed.

const { isPidAlive } = require("../lib/claude-sessions");
const ticket = require("../lib/session-handover/ticket");
const local = require("../lib/session-handover/local-record");
const { inTime, openTickets } = require("../lib/session-handover/pending");
const { NONE_LEFT, signalOf } = require("../lib/session-handover/signal");
const { check } = require("../lib/session-handover/precheck");
const { recordFailure } = require("../lib/session-handover/settle");
const { reasonText } = require("../lib/session-handover/restart");

const POLL_MS = 1000;
// Longer than the 300 s a handover may take, shorter than the 360 s timeout of the hook.
const WAIT_MS = 330 * 1000;

const say = (text) => `[session-handover] ${text}`;
const command = (verb, sid) => `node "$AGENTS_MAIN_ROOT/bin/session-handover" ${verb} --session ${sid}`;

function askReason(sid, nextStep) {
  const none = nextStep === NONE_LEFT ? ` If the user has no request left, run \`${command("none", sid)}\` instead.` : "";
  return say(`The work goes on in a new session from here. Bring session-progress.md up to date as rules/progress-update.md says, run \`${command("ready", sid)}\`, and end the turn.${none}`);
}

// acknowledge(t, d) — the session-upstream knows of the failure. The marker stays while the settler still has to stop the
// session-downstream or to move an owner back.
function acknowledge(t, d) {
  const id = t.ticket_id;
  try { recordFailure(id, d.now()); } catch { /* the next Stop writes it */ }
  // A live `run` may be starting the session-downstream at this very moment.
  const untouched = !t.downstream.sid && !t.downstream.attach_id && !(t.runner_pid && isPidAlive(t.runner_pid));
  if (untouched || t.post.brought_back) { ticket.closeMarker(id); return; }
  ticket.update(id, (cur) => { cur.post.upstream_shown = new Date(d.now()).toISOString(); });
  send("settle", id, d);
}

// send(kind, id, d) -> whether the detached process was started.
function send(kind, id, d) {
  try {
    const r = d.relay({ kind, ticketId: id });
    return !(r && r.ok === false);
  } catch {
    return false;
  }
}

// failedBefore(sid, d) -> the message about failed handovers this session went on from by itself, or null.
function failedBefore(sid, d) {
  const lines = [];
  for (const open of openTickets({ nowMs: d.now() }).filter((t) => t.upstream.sid === sid && !(t.status === "issued" && inTime(t, d.now())))) {
    ticket.cancel(open.ticket_id, { reason: "deadline-passed", nowMs: d.now() });
    const t = ticket.read(open.ticket_id);
    if (!t || t.status !== "cancelled") continue;
    // A restarted session was told the reason by the prompt that woke it.
    if (!t.post.upstream_shown && !t.restart.done_at) lines.push(say(`The handover to a new session failed: ${reasonText(t.reason)}. The work goes on in this session.`));
    acknowledge(t, d);
  }
  return lines.length ? lines.join("\n") : null;
}

function wipOf(sid) {
  try {
    return Object.fromEntries(require("../workflow-state/session-facts").getClosesIssues(sid).map((ref) => [ref.number, sid]));
  } catch {
    return {};
  }
}

function issue(sid, input, sig, upstream, d) {
  const { toWindowsPath } = require("../lib/branch-diff");
  const { mainRootOf } = require("../../bin/lib/session-spawn/config");
  const { resolveSessionWorktreePath } = require("../workflow-state/resolve-worktree-path");
  const at = toWindowsPath(input.cwd || process.cwd());
  // The worktree of the session may be removed while the ticket is open; its main worktree stays.
  const cwd = mainRootOf(at) || at;
  const isPm = sig.sessionType === "pm";
  return ticket.issue({
    signal: sig.signal, session_type: sig.sessionType, hook_pid: process.pid,
    upstream: Object.assign({ sid, cwd, checkout: resolveSessionWorktreePath(sid) || cwd, next_step: sig.nextStep }, upstream),
    restore: { wip: isPm ? {} : wipOf(sid), pm: isPm ? sid : null },
  }, { nowMs: d.now() });
}

// waitForEnd(id, d) -> Promise<the cancelled ticket, or null once it is established>.
async function waitForEnd(id, d) {
  const until = d.now() + WAIT_MS;
  const started = send("run", id, d);
  while (started && d.now() < until) {
    const t = ticket.read(id);
    if (!t || t.status !== "issued") break;
    await d.sleep(POLL_MS);
  }
  ticket.cancel(id, { reason: started ? "deadline-passed" : "launch-failed", nowMs: d.now() });
  const t = ticket.read(id);
  return t && t.status !== "established" ? t : null;
}

// ownSignal(input, {now, sleep, relay}) -> Promise<{decision?, reason?, systemMessage?} | null>.
async function ownSignal(input, d) {
  if (require("../lib/user-dialog-turn").isUserDialogTurn(input)) return null;
  const sid = input.session_id;
  const before = failedBefore(sid, d);
  if (before) return { systemMessage: before };
  const sig = signalOf(sid, { nowMs: d.now() });
  if (!sig.signal || openTickets({ nowMs: d.now() }).some((t) => t.upstream.sid === sid)) return null;
  const letGo = (why) => {
    local.giveUp(sid, { signal: sig.signal, outcome: "skipped" });
    return { systemMessage: say(`This session is not handed over to a new one: ${why}. It may be offered again after the next compaction.`) };
  };
  const pre = check(sid, input);
  if (pre.wait) return null;
  if (!pre.ok) return letGo(pre.message);
  const rec = local.read(sid);
  if (!rec.ready_at) {
    if (local.count(rec.asked)) return letGo("the stocktaking was not reported as finished");
    local.update(sid, () => ({ asked: 1 }));
    return { decision: "block", reason: askReason(sid, sig.nextStep) };
  }
  let issued;
  try { issued = issue(sid, input, sig, pre.upstream, d); } catch { return letGo("the handover ticket could not be written"); }
  const failed = await waitForEnd(issued.ticket_id, d);
  if (!failed) return null;
  acknowledge(failed, d);
  const why = `The handover to a new session failed: ${reasonText(failed.reason)}.`;
  return { decision: "block", reason: say(`${why} Go on with the work in this session.`), systemMessage: say(`${why} The work goes on in this session.`) };
}

module.exports = { ownSignal };
