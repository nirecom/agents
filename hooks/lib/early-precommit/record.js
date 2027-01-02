"use strict";
// Record of the early pre-commit boundaries (#3085), one control file per session, no violation text:
//   displayed { step, set_hash, key, seq }   what the last stop showed
//   accepted  { step, set_hash, seq }        the one approval, for one passage of one boundary
//   passed    { <step>: { trigger, seq, complete_at_pass, started, unconfirmed } }   last let-through
// seq is the number of the last state event at that moment. An unreadable record grants nothing.

const fs = require("fs");
const { controlPath } = require("../../workflow-state/state-io/control-dir");
const { renameWithRetry } = require("../../workflow-state/state-io/rename-retry");
const { acceptKey } = require("./fingerprint");

const CONTROL_FILE = "early-precommit.json";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isEntry = (v) => isObject(v) && Number.isInteger(v.seq);
const isSetEntry = (v) => isEntry(v) && typeof v.step === "string" && typeof v.set_hash === "string";

function load(sid) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(controlPath(sid, CONTROL_FILE), "utf8"));
  } catch (_) {
    raw = null;
  }
  const own = isObject(raw) ? raw : {};
  return {
    displayed: isSetEntry(own.displayed) && typeof own.displayed.key === "string" ? own.displayed : null,
    accepted: isSetEntry(own.accepted) ? own.accepted : null,
    passed: Object.fromEntries(Object.entries(isObject(own.passed) ? own.passed : {}).filter(([, entry]) => isEntry(entry))),
  };
}

function save(sid, record) {
  const file = controlPath(sid, CONTROL_FILE, { forWrite: true });
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`);
    renameWithRetry(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

const lastSeq = (events) => events.reduce((max, e) => Math.max(max, e.seq), 0);
const statusesOf = (events, step) => events.filter((e) => e.kind === "step_status" && e.step === step);

// roundStart(events, step) -> seq of the event that last left complete, or of the last cycle boundary; 0 for neither.
function roundStart(events, step) {
  let start = 0;
  let complete = false;
  for (const e of events) {
    if (e.kind === "cycle_boundary") {
      start = e.seq;
      complete = false;
    } else if (e.kind === "step_status" && e.step === step) {
      if (complete && e.status !== "complete") start = e.seq;
      complete = e.status === "complete";
    }
  }
  return start;
}

const isComplete = (events, step) => {
  const last = statusesOf(events, step).filter((e) => e.seq > roundStart(events, step)).at(-1);
  return Boolean(last) && last.status === "complete";
};

// wasPassed(record, step, events) — the let-through call really went ahead, in the present round.
function wasPassed(record, step, events) {
  const entry = record.passed[step];
  if (!entry || entry.seq < roundStart(events, step)) return false;
  if (entry.trigger === "skill") return entry.started === true;
  return entry.complete_at_pass === true || statusesOf(events, step).some((e) => e.seq > entry.seq && e.status === "complete");
}

// A passage that left something unconfirmed uses up the approval, yet does not spare the next check.
const wasPassedConfirmed = (record, step, events) => wasPassed(record, step, events) && !record.passed[step].unconfirmed;

// voidReason(record, step, setHash, events) -> why the approval no longer holds, or null.
function voidReason(record, step, setHash, events) {
  const { accepted } = record;
  if (accepted.step !== step) return `it was given for the ${accepted.step} boundary`;
  if (accepted.set_hash !== setHash) return "the set of violations changed";
  if (wasPassed(record, step, events) || accepted.seq < roundStart(events, step)) return "the boundary was already passed with it";
  return null;
}

// judge(record, { step, trigger, result, events }) -> { stop, key, voided, accepted, next }; next is the record to save.
function judge(record, { step, trigger, result, events }) {
  const seq = lastSeq(events);
  const key = acceptKey(step, result.setHash);
  const voided = record.accepted ? voidReason(record, step, result.setHash, events) : null;
  const accepted = voided ? null : record.accepted;
  const passed = { ...record.passed };
  delete passed[step];
  if (result.violations.length > 0 && !accepted) {
    return { stop: true, key, voided, accepted, next: { displayed: { step, set_hash: result.setHash, key, seq }, accepted, passed } };
  }
  passed[step] = { trigger, seq, complete_at_pass: isComplete(events, step), started: false, unconfirmed: result.unconfirmed.length > 0 };
  return { stop: false, key, voided, accepted, next: { displayed: accepted ? record.displayed : null, accepted, passed } };
}

// markStarted(sid, step) — the Skill that the hook let through has begun.
function markStarted(sid, step) {
  const record = load(sid);
  const entry = record.passed[step];
  if (!entry || entry.trigger !== "skill" || entry.started) return;
  save(sid, { ...record, passed: { ...record.passed, [step]: { ...entry, started: true } } });
}

// accept(sid, { step, key, events }) -> true when what was shown last is now accepted.
function accept(sid, { step, key, events }) {
  const record = load(sid);
  const { displayed } = record;
  if (!displayed || displayed.step !== step || displayed.key !== key) return false;
  save(sid, { ...record, accepted: { step, set_hash: displayed.set_hash, seq: lastSeq(events) } });
  return true;
}

module.exports = { load, save, judge, wasPassedConfirmed, markStarted, accept };
