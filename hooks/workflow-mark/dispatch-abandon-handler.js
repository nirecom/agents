"use strict";
// Issue #3119 — WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED.
//
//   echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: <stem> [<stem>...] {reason}>>"
// The user gives up on unsettled test-runner dispatches whose owner is not alive. Each named stem
// gets <stem>.abandoned (by "user"); one with an untrusted outcome is also marked ingested. It never
// completes run_tests. Any stem that is not unsettled, has a trusted outcome or has a live owner
// refuses the whole sentinel, and nothing is written. Owner probes run before the state lock.

const { RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ, RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE } =
  require("../lib/sentinel-patterns");
const { appendEvents } = require("../workflow-state/state-io");
const { withStateLock } = require("../workflow-state/state-io/state-lock");
const { getSessionControlDir, assertRealControlDir } = require("../workflow-state/state-io/control-dir");
const { parseStem, listUnsettled } = require("../workflow-state/dispatch-settlement");
const { MIN_PROBE_MS, liveness, writeAbandoned } = require("../workflow-state/dispatch-abandon");
const { readTrustedOutcome, markIngested } = require("../workflow-run-tests/dispatch-outcome");
const { sanitizeLine } = require("../lib/output-sanitize");

const LABEL = "RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED";
const ORIGIN = "workflow-mark-dispatch-abandon";
const FORM = "echo \"<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: <stem> [<stem>...] {reason}>>\"";
const WORKER = "test-runner";
const PROBE_PER_STEM_MS = 3000;
const PROBE_TOTAL_MS = 15000;

// -> { stems, reason }: the leading test-runner stems, then the reason (the rest).
function parseBody(body) {
  const tokens = body.trim().split(/\s+/);
  const stems = [];
  let i = 0;
  for (; i < tokens.length; i += 1) {
    const p = parseStem(tokens[i]);
    if (p === null || p.worker !== WORKER) break;
    if (!stems.includes(tokens[i])) stems.push(tokens[i]);
  }
  return { stems, reason: sanitizeLine(tokens.slice(i).join(" ")) };
}

// Why the stems cannot be settled from the files (not unsettled, trusted outcome), or null.
function fileRejection(sessionId, stems) {
  const u = listUnsettled({ sessionId });
  if (u.reason) return `the control dir could not be scanned (${u.reason})`;
  const open = new Set(u.unsettled.filter((d) => d.worker === WORKER).map((d) => d.stem));
  const closed = stems.filter((s) => !open.has(s));
  if (closed.length > 0) return `not an unsettled test-runner dispatch: ${closed.join(", ")}`;
  const trusted = stems.filter((s) => readTrustedOutcome({ sessionId, stem: s }).outcome !== null);
  if (trusted.length > 0) return `a trusted outcome is waiting to be ingested (run any Bash command): ${trusted.join(", ")}`;
  return null;
}

// The stems whose owner is alive; each probe gets PROBE_PER_STEM_MS of a PROBE_TOTAL_MS budget.
function aliveStems(dir, stems, startTimeOf) {
  const until = Date.now() + PROBE_TOTAL_MS;
  return stems.filter((stem) => {
    const left = Math.min(PROBE_PER_STEM_MS, until - Date.now());
    return liveness(dir, stem, { startTimeOf, budgetMs: left < MIN_PROBE_MS ? 0 : left }) === "alive";
  });
}

function annotation(value) {
  return { kind: "step_annotation", step: "run_tests", key: "dispatch_abandon_accepts", value, provenance: "declared", origin: ORIGIN };
}

// Re-checks the files and records the acceptance before any marker, under one state lock.
function settle(sessionId, dir, stems, reason) {
  return withStateLock(sessionId, () => {
    const why = fileRejection(sessionId, stems);
    if (why !== null) return why;
    const at = new Date().toISOString();
    appendEvents(sessionId, (_events, current) => {
      const rt = (current && current.steps && current.steps.run_tests) || {};
      // A re-emit after a crash before the markers replaces the stem's earlier record (one per stem).
      const prev = (Array.isArray(rt.dispatch_abandon_accepts) ? rt.dispatch_abandon_accepts : [])
        .filter((r) => !(r && stems.includes(r.stem)));
      return [annotation(prev.concat(stems.map((stem) => ({ stem, reason, at }))))];
    });
    for (const stem of stems) {
      // The worker takes no state lock, so an outcome can arrive after fileRejection. Only what this
      // one read judged untrusted is consumed: a trusted or later outcome is left to be ingested.
      const seen = readTrustedOutcome({ sessionId, stem });
      writeAbandoned(dir, stem, "user", { allowOutcome: true });
      if (seen.outcome === null && seen.reason !== "absent") markIngested(sessionId, stem);
    }
    return null;
  });
}

function apply(ctx, stems, reason) {
  const { sessionId, pushMessage, pushUnapplied } = ctx;
  const dir = getSessionControlDir(sessionId);
  if (!assertRealControlDir(dir)) {
    pushUnapplied(`workflow-mark: ${LABEL} rejected — the session control dir is missing or not a real directory; nothing written.`);
    return;
  }
  const early = fileRejection(sessionId, stems);
  const alive = early === null ? aliveStems(dir, stems, ctx.startTimeOf) : [];
  const why = early || (alive.length > 0 ? `the owner is still alive: ${alive.join(", ")}` : null) || settle(sessionId, dir, stems, reason);
  if (why !== null) {
    pushUnapplied(`workflow-mark: ${LABEL} rejected — ${why}; nothing written.`);
    return;
  }
  pushMessage(
    `[workflow] ${LABEL}: settled ${stems.join(", ")}. run_tests is not complete: ` +
      "re-run /run-tests once no dispatch is unsettled."
  );
}

function handle(ctx) {
  const { cmd, sessionId, pushUnapplied } = ctx;
  if (!RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_LOOKSLIKE_RE.test(cmd)) return false;
  const m = cmd.match(RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED_RE_DQ);
  const parsed = m ? parseBody(m[1]) : null;
  if (parsed === null || parsed.stems.length === 0) {
    pushUnapplied(
      `workflow-mark: malformed WORKFLOW_${LABEL} — expected: ${FORM} ` +
        "with at least one worker-test-runner stem; {reason} must not contain ( ) ; | & > or a backtick."
    );
    return true;
  }
  if (parsed.reason.replace(/\s/g, "").length < 3) {
    pushUnapplied(`workflow-mark: ${LABEL} rejected — reason too short; nothing written. Re-emit: ${FORM}`);
    return true;
  }
  if (!sessionId) {
    pushUnapplied(`workflow-mark: could not resolve session_id — ${LABEL} NOT recorded.`);
    return true;
  }
  try {
    apply(ctx, parsed.stems, parsed.reason);
  } catch (e) {
    pushUnapplied(`workflow-mark: failed to settle — ${e && e.message ? e.message : e}. ${LABEL} NOT fully recorded.`);
  }
  return true;
}

module.exports = { handle };
