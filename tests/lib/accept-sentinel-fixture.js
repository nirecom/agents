"use strict";
// Tests: tests/lib/accept-sentinel-fixture.js
// Tags: test-infrastructure, shared-lib, accept-sentinel, reentry, fixture, scope:issue-specific
// Shared #3262 fixture for the accept sentinels. The user's approval is the permissions.ask prompt on the
// sentinel echo itself, so a case only builds the sentinel line: the reason is
// `step=<step> kind=<kind>[ over-limit] <text>`. The raw-event helpers stay for the cases that seed a
// legacy accept_answer / accept_answer_used (#3249) state and check how it is read now: #3267 dropped the
// over-limit allowance, and an over-limit legacy use is a reentry anchor. Events are placed raw (contiguous
// seq) and never pass the events.js schema. Call harness isolate() (or pin WORKFLOW_STATE_DIR) before use.

const fs = require("node:fs");
const path = require("node:path");

// The accept kind each accept sentinel names, and the step it is bound to (null: any held step; an
// array: one of those steps, #3267 REVIEW_RESIDUAL_ACCEPTED_<step>).
const ACCEPT = Object.freeze({
  "review-tests-warnings": "review_tests",
  "run-tests-baseline-unobserved": "run_tests",
  "run-tests-unrunnable": "run_tests",
  "reentry-approval": null,
  "review-residual": Object.freeze(["outline", "detail", "review_security"]),
});
const DEFAULT_TEXT = "the user approved this in the permission prompt";

// reason(step, kind, o) — the accept sentinel reason. o: overLimit (default false), text.
function reason(step, kind, o) {
  if (typeof step !== "string" || typeof kind !== "string") {
    throw new Error("accept-sentinel-fixture: reason(step, kind, o) needs a step and a kind (the answer=<seq> form is retired)");
  }
  const opts = o || {};
  return `step=${step} kind=${kind}${opts.overLimit ? " over-limit" : ""} ${opts.text || DEFAULT_TEXT}`;
}

// sentinelLine(name, step, kind, o) — the standalone Bash echo of an accept sentinel.
function sentinelLine(name, step, kind, o) {
  if (typeof step === "number") {
    throw new Error("accept-sentinel-fixture: sentinelLine(name, seq) is the retired answer=<seq> form; pass (name, step, kind, o)");
  }
  return `echo "<<${name}: ${reason(step, kind, o)}>>"`;
}

const statePath = (sid) => {
  if (!process.env.WORKFLOW_STATE_DIR) throw new Error("accept-sentinel-fixture: WORKFLOW_STATE_DIR is not pinned");
  return path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`);
};
const readRaw = (sid) => JSON.parse(fs.readFileSync(statePath(sid), "utf8"));
const writeRaw = (sid, s) => fs.writeFileSync(statePath(sid), JSON.stringify(s, null, 2), "utf8");

// Legacy (#3249) records, for the cases that check an old state still counts.
const answerEvent = (o) => ({
  kind: "accept_answer", dialog_id: "workflow.accept-approval", step: o.step, accept: o.accept,
  over_limit: o.overLimit === true, question: `Approve ${o.accept} for ${o.step}?`,
  tool_use_id: `toolu_fixture_accept_${o.step}`, provenance: "observed", origin: "record-accept-answer",
});
const usedEvent = (seq, o) => ({
  kind: "accept_answer_used", answer_seq: seq, step: o.step, accept: o.accept, over_limit: o.overLimit === true,
  provenance: "declared", origin: o.origin || "fixture-accept-answer",
});

// appendRaw(sid, events) — adds events with the next contiguous seq; returns the seq of each. A legacy
// state file (no events stream) is first brought to the current form by state-io itself.
function appendRaw(sid, events) {
  if (!Array.isArray(readRaw(sid).events)) {
    require(path.join(__dirname, "..", "..", "hooks", "workflow-state", "state-io")).persistMigratedState(sid);
  }
  const s = readRaw(sid);
  if (!Array.isArray(s.events)) s.events = [];
  const seqs = [];
  for (const e of events) {
    const seq = s.events.length + 1;
    s.events.push(Object.assign({ at: new Date(Date.UTC(2026, 0, 2) + seq * 60000).toISOString() }, e, { seq }));
    seqs.push(seq);
  }
  writeRaw(sid, s);
  return seqs;
}

const eventsOf = (sid) => readRaw(sid).events || [];
const ofKind = (sid, kind) => eventsOf(sid).filter((e) => e.kind === kind);
// overLimitMarks(sid, step) — events the gate marked as one over-limit use of step.
const overLimitMarks = (sid, step) => eventsOf(sid).filter((e) => e.over_limit === true && e.step === step && e.kind !== "accept_answer");

module.exports = {
  ACCEPT, DEFAULT_TEXT, reason, sentinelLine, statePath, readRaw, writeRaw, answerEvent, usedEvent,
  appendRaw, eventsOf, ofKind, overLimitMarks,
};

// CLI for bash tests: node accept-sentinel-fixture.js --step <step> --kind <kind> [--over-limit] [--text <t>]
// prints the sentinel reason (`--accept` is read as `--kind`).
if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const step = opt("--step");
  const kind = opt("--kind") || opt("--accept");
  if (!step || !kind) {
    process.stderr.write("usage: accept-sentinel-fixture.js --step <step> --kind <kind> [--over-limit] [--text <t>]\n");
    process.exit(2);
  }
  process.stdout.write(`${reason(step, kind, { overLimit: argv.includes("--over-limit"), text: opt("--text") })}\n`);
}
