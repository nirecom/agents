"use strict";
// Tests: tests/lib/accept-answer-fixture.js
// Tags: test-infrastructure, shared-lib, accept-answer, reentry, fixture, scope:issue-specific
// Shared #3249 fixture: puts a human accept-dialog answer (an `accept_answer` event, the record
// hooks/record-accept-answer.js writes) straight into the pinned state file and returns its seq, so
// an accept sentinel can name it as `answer=<seq>`. The event is placed raw (contiguous seq, observed
// provenance) and never passes the events.js schema, so a case exercises the gate and the handler
// that read it, never the writer. Call harness isolate() (or pin WORKFLOW_STATE_DIR) before use.

const fs = require("node:fs");
const path = require("node:path");

const DIALOG_ID = "workflow.accept-approval";
const ORIGIN = "record-accept-answer";
// The accept kind each accept sentinel names (detail S4): its step and the `a` value of the payload.
const ACCEPT = Object.freeze({
  "review-tests-warnings": "review_tests",
  "run-tests-baseline-unobserved": "run_tests",
  "run-tests-unrunnable": "run_tests",
  "reentry-approval": null,
});

const statePath = (sid) => {
  if (!process.env.WORKFLOW_STATE_DIR) throw new Error("accept-answer-fixture: WORKFLOW_STATE_DIR is not pinned");
  return path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`);
};
const readRaw = (sid) => JSON.parse(fs.readFileSync(statePath(sid), "utf8"));
const writeRaw = (sid, s) => fs.writeFileSync(statePath(sid), JSON.stringify(s, null, 2), "utf8");

// question(step, accept, overLimit) — a fixture question text (no `>`: reentry_approval reason rule).
const question = (step, accept, overLimit) =>
  `Approve ${accept} for ${step}${overLimit ? " (over the reentry limit, once per step)" : ""}?`;

// answerEvent(o) — the accept_answer record. o: step, accept, overLimit (default false), question,
// toolUseId, dialogId (default DIALOG_ID), kind (default accept_answer; a case may break it).
function answerEvent(o) {
  return {
    kind: o.kind || "accept_answer",
    dialog_id: o.dialogId || DIALOG_ID,
    step: o.step,
    accept: o.accept,
    over_limit: o.overLimit === true,
    question: o.question || question(o.step, o.accept, o.overLimit === true),
    tool_use_id: o.toolUseId || `toolu_fixture_accept_${o.step}`,
    provenance: "observed",
    origin: ORIGIN,
  };
}

// usedEvent(seq, o) — the accept_answer_used record a successful gate adds.
const usedEvent = (seq, o) => ({
  kind: "accept_answer_used", answer_seq: seq, step: o.step, accept: o.accept, over_limit: o.overLimit === true,
  provenance: "declared", origin: o.origin || "fixture-accept-answer",
});

// appendRaw(sid, events) — adds events with the next contiguous seq; returns the seq of each. A legacy
// state file (no events stream, older version) is first brought to the current form by state-io itself,
// so the raw events land on a stream the readers project instead of replacing a legacy `steps` map.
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

// seedAnswer(sid, o) — appends one accept_answer (answerEvent(o)) and returns its seq.
const seedAnswer = (sid, o) => appendRaw(sid, [answerEvent(o)])[0];

// display(seq, q) — the reason text the gate writes for an answer.
const display = (seq, q) => `answer#${seq}: ${q}`;

// sentinelLine(name, seq) — an accept sentinel naming the answer in the new form.
const sentinelLine = (name, seq) => `echo "<<${name}: answer=${seq}>>"`;

const eventsOf = (sid) => readRaw(sid).events || [];
const ofKind = (sid, kind) => eventsOf(sid).filter((e) => e.kind === kind);

module.exports = {
  DIALOG_ID, ORIGIN, ACCEPT, statePath, readRaw, writeRaw, question, answerEvent, usedEvent, appendRaw,
  seedAnswer, display, sentinelLine, eventsOf, ofKind,
};

// CLI for bash tests: node accept-answer-fixture.js --session <sid> --step <step> --accept <kind> [--over-limit]
// appends one accept_answer to $WORKFLOW_STATE_DIR/<sid>.json and prints its seq.
if (require.main === module) {
  const argv = process.argv.slice(2);
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const sid = opt("--session");
  const step = opt("--step");
  const accept = opt("--accept");
  if (!sid || !step || !accept) {
    process.stderr.write("usage: accept-answer-fixture.js --session <sid> --step <step> --accept <kind> [--over-limit]\n");
    process.exit(2);
  }
  process.stdout.write(`${seedAnswer(sid, { step, accept, overLimit: argv.includes("--over-limit") })}\n`);
}
