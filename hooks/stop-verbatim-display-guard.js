#!/usr/bin/env node
"use strict";
// Stop hook (#3382), started by hooks/stop-ranked-blockers.js: a registered body the user has not seen is asked
// for once per turn, and the procedure it interrupted is resumed once per registration.
// What it cannot judge passes; bin/session-close-complete.js still refuses to finish an unshown close.

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");

const HOOK = "stop-verbatim-display-guard";

function emit(payload, code) {
  fs.writeSync(1, JSON.stringify(payload) + "\n");
  process.exit(code);
}

function block(instruction, marks, bodies = []) {
  const { withConvLang } = require("./lib/conv-lang");
  const { TWO_EXITS_TEXT } = require("./lib/workflow-exits");
  const head = withConvLang(`[verbatim-display] ${instruction} ${TWO_EXITS_TEXT} (Hook: ${HOOK}.js) ${marks.join(" ")}`);
  emit({ decision: "block", reason: [head, ...bodies].join("\n\n") }, 2);
}

function recordSurfaced(sid, displays) {
  const { FINDINGS_KIND } = require("./lib/verbatim-display/registry");
  if (!displays.some((d) => d.kind === FINDINGS_KIND && d.status === "shown")) return;
  if (require("./lib/verbatim-display/findings-state").findingsState(sid) !== "owed") return;
  let written = false;
  try {
    written = require("./lib/supervisor-state-writer").writeAlertState(sid, { findings_surfaced_at: new Date().toISOString() });
  } catch (_) { /* reported below; the next Stop tries again */ }
  if (!written) process.stderr.write(`${HOOK}: findings_surfaced_at not recorded; the next Stop tries again\n`);
}

function passUnshown(sid, unshown) {
  const kinds = unshown.map((d) => d.kind).join(", ");
  try {
    require("./lib/supervisor-state-writer").appendFinding(sid, {
      categories: ["workflow"], severity: "warning", reporter: HOOK,
      detail: `verbatim display asked for but not printed: ${kinds}`,
    });
  } catch (_) { /* the notice below still tells the user */ }
  emit({ systemMessage: `[verbatim-display] Claude was asked to print a registered text and did not: ${kinds}. ` +
    "Send any message to be shown it." }, 0);
}

function guard(sid, input) {
  if (require("./lib/workflow-exits").isWorkflowEnded(sid)) return;
  if (require("./lib/stop-block-priority").yieldsToPresentation(sid, input.cwd)) return;

  const { displays, unshown, resume } = require("./lib/verbatim-display/owed").owedOf(sid, input);
  for (const d of displays) if (d.reason) process.stderr.write(`[verbatim-display] ${d.kind}: not checked (${d.reason})\n`);
  recordSurfaced(sid, displays);

  if (unshown.length > 0) {
    const { markOf, notYetAsked } = require("./lib/stop-block-count");
    const markFor = (d) => markOf("display", d.entry.id);
    const marks = notYetAsked(input, unshown.map(markFor));
    if (marks.length === 0) passUnshown(sid, unshown);
    block("The user has not seen the registered text below. Make it your last message and end the turn: print the text " +
      "alone, exactly as it is, without translating, shortening or adding anything.",
    marks, unshown.filter((d) => marks.includes(markFor(d))).map((d) => d.body));
  }
  if (resume.length > 0) {
    const commands = [...new Set(resume.map((r) => r.command))].join(", ");
    block(`The registered text was shown to the user. Continue ${commands} now via the Skill tool to finish the remaining steps.`,
      resume.map((r) => r.mark));
  }
}

function main() {
  const r = readHookInput();
  if (r.kind !== "ok") {
    process.stderr.write(readFailOpenDiagnostic(HOOK, r, "display check skipped") + "\n");
    return;
  }
  const input = r.input && typeof r.input === "object" ? r.input : {};
  let sid = null;
  try {
    sid = require("./workflow-state").resolveSessionId({ sessionIdFromInput: input.session_id, transcriptPath: input.transcript_path });
  } catch (_) { /* no usable session */ }
  if (!sid) return;
  try {
    guard(sid, input);
  } catch (e) {
    process.stderr.write(`${HOOK}: display check skipped: ${e.message}\n`);
  }
}

if (require.main === module) main();
