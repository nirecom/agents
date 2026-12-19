#!/usr/bin/env node
"use strict";
// bin/lib/concern-ledger/accept-events.js --session <sid> --control-dir <dir> --format <ledger format> [--after <ISO>]
// (#3267 S14) — prints the latest time the user accepted the residual concerns of <format>,
// when it is later than --after; prints nothing otherwise. Exit 0, or 2 on a usage error.
// Accept sources: review_residual_accept events, the review_tests warnings_accepted_reason
// annotation, the legacy accept_answer_used (review-tests-warnings) event, and exit6 markers.

const fs = require("fs");
const path = require("path");
const HOOKS = path.join(__dirname, "..", "..", "..", "hooks");
const { SESSION_ID_VALID_RE, readRawState } = require(path.join(HOOKS, "workflow-state", "state-io"));
const { canonicalFormat } = require(path.join(HOOKS, "workflow-mark", "high-reject-handler"));
const { MARKERS } = require(path.join(HOOKS, "workflow-state", "state-io", "exit6-marker"));

const USAGE = "usage: accept-events --session <sid> --control-dir <dir> --format <format> [--after <ISO>]";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const m = /^--(session|control-dir|format|after)$/.exec(argv[i]);
    if (!m || argv[i + 1] === undefined) return null;
    out[m[1]] = argv[i + 1];
  }
  return out.session && out["control-dir"] && out.format ? out : null;
}

// eventFormats(ev) -> the ledger formats an event accepts; [] for anything that is not an accept.
function eventFormats(ev) {
  if (!ev || typeof ev !== "object") return [];
  if (ev.kind === "review_residual_accept") return Array.isArray(ev.formats) ? ev.formats : [];
  if (ev.kind === "step_annotation" && ev.step === "review_tests"
      && ev.key === "warnings_accepted_reason" && ev.value !== null && ev.value !== undefined) {
    return ["test-review"];
  }
  if (ev.kind === "accept_answer_used" && ev.accept === "review-tests-warnings") return ["test-review"];
  return [];
}

function markerAt(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  const m = /^accepted_at=(.+)$/m.exec(text);
  return m ? m[1].trim() : null;
}

function latestAccept(sid, controlDir, format) {
  const want = canonicalFormat(format);
  const stamps = [];
  let raw;
  try { raw = readRawState(sid); } catch { raw = null; }
  const events = raw && Array.isArray(raw.events) ? raw.events : [];
  for (const ev of events) {
    if (eventFormats(ev).some((f) => canonicalFormat(f) === want) && typeof ev.at === "string") stamps.push(ev.at);
  }
  for (const [fmt, name] of Object.entries(MARKERS)) {
    if (canonicalFormat(fmt) !== want) continue;
    const at = markerAt(path.join(controlDir, name));
    if (at) stamps.push(at);
  }
  let best = null;
  for (const s of stamps) {
    const t = Date.parse(s);
    if (!Number.isNaN(t) && (best === null || t > best.t)) best = { t, s };
  }
  return best;
}

const a = parseArgs(process.argv.slice(2));
if (!a) {
  process.stderr.write(USAGE + "\n");
  process.exit(2);
}
if (!SESSION_ID_VALID_RE.test(a.session)) {
  process.stderr.write("accept-events: invalid session id\n");
  process.exit(2);
}
const best = latestAccept(a.session, a["control-dir"], a.format);
const after = a.after ? Date.parse(a.after) : NaN;
if (best && (Number.isNaN(after) || best.t > after)) process.stdout.write(new Date(best.t).toISOString() + "\n");
