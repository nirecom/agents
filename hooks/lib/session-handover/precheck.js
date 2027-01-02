"use strict";
// hooks/lib/session-handover/precheck.js — whether this session could be stopped now and restarted later (#3334).
// Asked before a ticket is issued: what cannot be brought back is not handed over.

const fs = require("fs");
const { readBackgroundRecord } = require("../claude-background-record");
const { claudeConfigDir } = require("../claude-config-dir");
const { launchIdFile, launchOfSession } = require("../session-reservations/stage");
const { sessions } = require("./stop-check");

const REFUSALS = Object.freeze({
  "tasks-unknown": "Claude Code did not say whether background work is running",
  "list-unreadable": "the list of running sessions cannot be read",
  "interactive": "this session was opened in a terminal, so nothing can start it again",
  "not-launched": "no launch record of this session was found",
  "no-settings": "the launch settings of this session cannot be read",
});
const refused = (reason) => ({ ok: false, reason, message: REFUSALS[reason] });

// The watch of a PM runs all the time and goes on in the next session.
const isWatch = (task) => !!task && task.type === "shell" && task.command === require("../../../bin/lib/pm-watch/hint").WATCH_COMMAND;

function hasSettings(launchId) {
  try {
    const v = JSON.parse(fs.readFileSync(launchIdFile(launchId).replace(/\.id$/, ".settings.json"), "utf8"));
    return !!v && typeof v === "object" && !Array.isArray(v);
  } catch {
    return false;
  }
}

// check(sid, input) -> {ok: true, upstream: {launch_id, attach_id}} | {wait: true} | {ok: false, reason, message}.
// wait: work still runs; the next Stop asks again.
function check(sid, input) {
  if (!Array.isArray(input.background_tasks)) return refused("tasks-unknown");
  if (input.background_tasks.some((task) => !isWatch(task))) return { wait: true };
  const list = sessions();
  if (!Array.isArray(list)) return refused("list-unreadable");
  if (list.some((e) => e.sessionId === sid && e.kind === "interactive")) return refused("interactive");
  const upstream = launchOfSession(sid);
  if (!upstream || !readBackgroundRecord(claudeConfigDir(), upstream.attach_id)) return refused("not-launched");
  return hasSettings(upstream.launch_id) ? { ok: true, upstream } : refused("no-settings");
}

module.exports = { check };
