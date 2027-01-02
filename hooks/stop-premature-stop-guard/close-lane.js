"use strict";
// close-lane.js — what a Stop at the closing gate must do about the supervisor reviews /session-close waits for (#3382).

const { auditLaunchLines } = require("../lib/audit-launch-lines");
const { openAgentLaunches } = require("../lib/background-wait");
const { pmWaitRun, describePmWait } = require("../lib/pm-audit-wait");
const { readSince } = require("../lib/verbatim-display/query");
const { readSupervisor } = require("../lib/verbatim-display/findings-state");

const REVIEWS = [
  { agent: "supervisor", section: "alert", phase: "alert_phase", armedAt: "alert_armed_at" },
  { agent: "supervisor-audit", section: "audit", phase: "audit_phase", armedAt: "audit_armed_at" },
];

const IN_FLIGHT = new Set(["pending", "in_progress"]);

function launchNote(agents, auditLines = []) {
  const prompt = auditLines.length === 0 ? "" : ` Put these lines into its audit prompt:\n${auditLines.join("\n")}`;
  return `Session close waits for a review that is not running. Launch ${agents.join(" and ")} ` +
    `with the Agent tool, then run /session-close via the Skill tool once the review has finished.${prompt}`;
}

function isRunning({ agent, armedAt }, input) {
  const armed = Date.parse(armedAt);
  return openAgentLaunches(readSince(input, armedAt).entries).some((l) => l.agent === agent && !(l.at < armed));
}

// closeLane(sid, input) -> {pass: true} while every unfinished review runs in the background, {note} when a review
// has to be launched first, {} when only /session-close is left. An audit run that waits for its PM (#3309) is
// never launched: it adds `notice` to the pass, or its text to the note of the other review.
function closeLane(sid, input) {
  const state = readSupervisor(sid);
  if (state === null) return { note: `The review state is broken. ${launchNote(["supervisor"])}` };
  const wait = pmWaitRun(state.audit);
  const pending = REVIEWS.map((r) => ({ agent: r.agent, ...pick(state[r.section], r) }))
    .filter((r) => IN_FLIGHT.has(r.phase) && !(wait && r.agent === "supervisor-audit"));
  if (pending.length === 0 && !wait) return {};
  const idle = pending.filter((r) => !isRunning(r, input)).map((r) => r.agent);
  if (wait) return idle.length === 0 ? { pass: true, notice: describePmWait(wait) } : { note: `${launchNote(idle)}\n${describePmWait(wait)}` };
  if (idle.length === 0) return { pass: true };
  return { note: launchNote(idle, idle.includes("supervisor-audit") ? auditLaunchLines(sid, state) : []) };
}

const pick = (section, r) => ({ phase: (section || {})[r.phase], armedAt: (section || {})[r.armedAt] });

module.exports = { closeLane };
