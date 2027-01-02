#!/usr/bin/env node
"use strict";
// Stop hook: C4 premature-stop guard — detects ACTION=invoke being ignored and auto-resumes Claude.
// Fires when Claude stops despite next-step returning ACTION=invoke (workflow step pending).
// Records a warning/workflow finding and outputs decision:block to trigger auto-resume.
// Each stalled or unfinished step is asked for once per turn (hooks/lib/stop-block-count.js, #3382).
// Where the stop would pass, jev-stop-consult.js may ask Jev whether work remains or the turn ended on a plain-text question (#2461, #3172).

// Taken before anything loads load-env, as every Jev entrypoint does (test-overrides.js).
const JEV_OVERRIDES = require("./lib/jev/test-overrides").captureTestOverrides(process.env);
const fs = require("fs");
const {
  C4_EXEMPTIONS, C4_MECHANISM_EXEMPTIONS,
  buildExemptionDeps, firstExemption, isFindingExemptFromC4,
} = require("./stop-premature-stop-guard/exemptions");

const CLOSING_GATE = "pre_final_report_gate";

// Stalled-mechanism findings worth surfacing, or [] on any failure — the guard
// stays fail-OPEN, so a broken detector must never manufacture a block.
// `state-absent` is dropped here (see the call site).
function mechanismStalls(sid) {
  try {
    const { detectStalledSteps } = require("./lib/mechanism-failure");
    const found = detectStalledSteps(sid);
    if (!Array.isArray(found)) return [];
    return found.filter((f) => f && f.kind !== "state-absent");
  } catch (_e) {
    return [];
  }
}

const markNote = (marks) => marks.map((m) => ` ${m}`).join("");

function formatMechanismFailureReason(listed, marks = []) {
  const { withConvLang } = require("./lib/conv-lang");
  const { TWO_EXITS_TEXT } = require("./lib/workflow-exits");
  return withConvLang(
    `[C4 mechanism-failure] The workflow mechanism is stalled: ${listed}. ` +
    "The step is recorded in_progress but its record is stale or unusable, so " +
    "next-step guidance cannot be trusted. Inspect the workflow state and settle " +
    `the step before continuing. ${TWO_EXITS_TEXT} (Hook: stop-premature-stop-guard.js)${markNote(marks)}`);
}

function formatPrematureStopReason({ pendingNote, degradedNote = "", marks = [] } = {}) {
  const { withConvLang } = require("./lib/conv-lang");
  const { TWO_EXITS_TEXT } = require("./lib/workflow-exits");
  // A multi-line note ends in a line the model copies into an agent prompt; keep that line whole.
  const gap = String(pendingNote).includes("\n") ? "\n" : " ";
  return withConvLang(`[C4 premature-stop] ${pendingNote}${gap}If this turn is waiting on a user decision, ask it with the AskUserQuestion tool instead of plain text. ${TWO_EXITS_TEXT} (Hook: stop-premature-stop-guard.js)${markNote(marks)}${degradedNote}`);
}

// Reports each finding at most once per session (the ledger owns idempotency),
// then emits the decision:block payload naming the mechanism and the steps.
function emitMechanismBlock(sid, stalls, marks) {
  try {
    const { reportMechanismFailureOnce } = require("./lib/mechanism-failure");
    for (const f of stalls) reportMechanismFailureOnce(sid, f);
  } catch (_e) {}
  const listed = stalls.map((f) => `${f.step} (${f.kind})`).join(", ");
  const reason = formatMechanismFailureReason(listed, marks);
  try {
    process.stdout.write(JSON.stringify({ decision: "block", reason }) + "\n");
  } catch (_e) {}
}

const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

// A function so an exit that consults Jev can return while the query is awaited.
function main() {
  const r = readHookInput();
  if (r.kind !== "ok") {
    try {
      fs.writeSync(2, readFailOpenDiagnostic("stop-premature-stop-guard", r, "premature-stop check skipped") + "\n");
    } catch (_) {}
    process.exit(0);
  }
  const input = r.input;

  let resolveSessionId;
  let appendFinding;
  let deps;
  let markOf;
  let notYetAsked;
  try {
    ({ resolveSessionId } = require("./workflow-state"));
    ({ appendFinding } = require("./lib/supervisor-state-writer"));
    ({ markOf, notYetAsked } = require("./lib/stop-block-count"));
    deps = buildExemptionDeps();
  } catch (_) {
    process.exit(0);
  }

  try {
    // Resolve CC session ID from input (used for next-step, workflow-state, and appendFinding).
    let sessionId = null;
    try {
      sessionId = resolveSessionId({
        sessionIdFromInput: input.session_id,
        transcriptPath: input.transcript_path,
      });
    } catch (_) {}
    if (!sessionId) process.exit(0);

    const degraded = [];
    const sessionExemption = firstExemption("session", { sid: sessionId, cwd: input.cwd, input }, deps, degraded);
    const jevCtx = { sid: sessionId, transcriptPath: input.transcript_path, overrides: JEV_OVERRIDES };
    // A turn already continued by a Stop block never consults Jev, so that the consult cannot add another loop.
    const passStop = (route) => (input.stop_hook_active === true ? process.exit(0) : require("./lib/jev-stop-consult").exitAfterConsult(route, jevCtx));
    // Every session exemption except pre-workflow-init still silences both lanes.
    if (sessionExemption !== null && sessionExemption !== "pre-workflow-init") {
      const inFlightStep = sessionExemption === "step-in-flight" ? deps.anyStepInFlight(sessionId) : null;
      return passStop({ sessionExemption, inFlightStep });
    }

    // #1997: a stalled MECHANISM is fail-fast, and it is decided before
    // next-step runs — a session whose state is stuck often makes next-step
    // report something unrelated (or nothing), so nudging past it would leave
    // the failure invisible, which is the silence #1979 was made of.
    // `state-absent` is excluded: no state at all is the ordinary
    // no-workflow session, already covered by the pre-workflow-init exemption.
    // The lane is judged per-finding (#2213): even when pre-workflow-init holds,
    // a stall NOT explained by the WI-10 lookahead mark (corrupt state, a
    // genuinely claimed step) must still surface.
    const stalls = mechanismStalls(sessionId)
      .filter((f) => !(sessionExemption === "pre-workflow-init" && isFindingExemptFromC4(sessionId, f, deps)));
    if (stalls.length > 0) {
      const markFor = (f) => markOf("stalled", f.step);
      const marks = notYetAsked(input, [...new Set(stalls.map(markFor))]);
      if (marks.length === 0) process.exit(0);
      emitMechanismBlock(sessionId, stalls.filter((f) => marks.includes(markFor(f))), marks);
      process.exit(2);
    }

    // The premature-stop (ACTION=invoke) lane keeps its pre-workflow-init exemption.
    if (sessionExemption === "pre-workflow-init") process.exit(0);

    // Run next-step with CC session ID to check current ACTION.
    const result = require("./lib/next-step-spawn").spawnNextStep(["--session", sessionId], { timeout: 5000, stderr: "pipe" });
    if (!result || result.status !== 0 || !result.stdout) return passStop({ sessionExemption: null, action: null });

    // Parse ACTION from output.
    const lines = result.stdout.split("\n");
    const valueOf = (key) => {
      const line = lines.find((l) => l.startsWith(`${key}=`));
      return line ? line.slice(key.length + 1).trim() : "";
    };
    const unquoted = (key) => valueOf(key).replace(/^'|'$/g, "");
    const action = valueOf("ACTION") || null;
    const reasonValue = unquoted("REASON");
    // #2527 4-4: WAIT names a wait on a human outside Claude (the web merge); unquoted value.
    const outputExemption = firstExemption("next-step-output",
      { sid: sessionId, reason: reasonValue, wait: valueOf("WAIT"), jevAdvice: valueOf("JEV_ADVICE"), input }, deps, degraded);
    if (action !== "invoke" || outputExemption) return passStop({ sessionExemption: null, action, outputExemption });

    const nextSkill = valueOf("NEXT_SKILL");
    // A skill-less step (e.g. branching_complete) carries its recovery in NEXT_HINT (#2527 4-2).
    const nextHint = unquoted("NEXT_HINT");

    const close = reasonValue === CLOSING_GATE ? require("./stop-premature-stop-guard/close-lane").closeLane(sessionId, input) : {};
    if (close.pass) {
      if (close.notice) process.stdout.write(JSON.stringify({ systemMessage: close.notice }) + "\n");
      process.exit(0);
    }
    const marks = notYetAsked(input, [markOf("unfinished", reasonValue || nextSkill || "step")]);
    if (marks.length === 0) process.exit(0);

    // Record warning/workflow finding (fail-open — do not suppress continuation on error).
    try {
      appendFinding(sessionId, {
        categories: ["workflow"],
        severity: "warning",
        detail: `premature-stop: ACTION=invoke ignored (${nextSkill ? "skill: " + nextSkill : "no skill; hint: " + (nextHint || "-")})`,
        reporter: "stop-premature-stop-guard",
      });
    } catch (_) {}

    // Output decision:block to auto-resume Claude with the pending skill or recovery.
    const pendingNote = close.note || (nextSkill
      ? `ACTION=invoke was pending (NEXT_SKILL=${nextSkill}). Run /${nextSkill} now via the Skill tool to continue the workflow.`
      : `ACTION=invoke was pending for a step with no skill. Recovery: ${nextHint || "see bin/workflow/next-step --list for the pending step."}`);
    const degradedNote = degraded.length
      ? ` [warning: exemption predicate(s) failed: ${degraded.join(",")}]`
      : "";
    const reason = formatPrematureStopReason({ pendingNote, degradedNote, marks });
    if (degraded.length) {
      try {
        process.stderr.write(`stop-premature-stop-guard: exemption predicate(s) failed: ${degraded.join(",")}\n`);
      } catch (_) {}
    }
    process.stdout.write(JSON.stringify({ decision: "block", reason }) + "\n");
    process.exit(2);
  } catch (_) {
    // Fail-open: never block on own errors.
    process.exit(0);
  }
  return undefined;
}

if (require.main === module) main();

module.exports = {
  C4_EXEMPTIONS, C4_MECHANISM_EXEMPTIONS,
  buildExemptionDeps, firstExemption, isFindingExemptFromC4,
  formatPrematureStopReason, formatMechanismFailureReason,
};
