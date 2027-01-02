#!/usr/bin/env node
// PreToolUse hook (command tools, Skill): runs the pre-commit checks early, where write_tests,
// write_code or docs ends, and denies the call while the commit would be blocked (#3085).
// PostToolUse (Skill): records that the Skill it let through has begun.
// Never approves, so other hooks and permissions.ask keep their say; what cannot be judged is told
// and let through. Conditions: docs/architecture/claude-code/pre-commit-runner.md.
"use strict";

const fs = require("fs");
const { readHookInput, readFailOpenDiagnostic } = require("./lib/read-stdin");
const { deny, none } = require("./lib/permission-decision-output");
const { triggerOf } = require("./early-precommit-gate/trigger");

// Equal to the settings.json timeout. The shared decision limit is not armed: the checks need longer
// than it allows, so this hook keeps its own deadline.
const HOOK_TIMEOUT_MS = 120000;
const ANSWER_RESERVE_MS = 15000;
const REPORT_FILE = "early-precommit-report.txt";

const print = (output) => process.stdout.write(`${JSON.stringify(output)}\n`);

function worktreeOf(input, state) {
  const { resolveSessionWorktreePath } = require("./workflow-state/resolve-worktree-path");
  const { resolveRepoCwd } = require("./lib/path-normalize");
  const command = input.tool_input && input.tool_input.command;
  return resolveSessionWorktreePath(input.session_id) || resolveRepoCwd({ command, input, stateCwd: state.cwd });
}

// answer() — keeps the long report file in step with the notice, then prints the verdict.
function answer(sid, { step, verdict, result }) {
  const { controlPath } = require("./workflow-state/state-io/control-dir");
  const reportFile = controlPath(sid, REPORT_FILE, { forWrite: true });
  fs.rmSync(reportFile, { force: true });
  if (result.violations.length === 0 && result.unconfirmed.length === 0) return;
  const { buildNotice } = require("./early-precommit-gate/message");
  const { stop, key, voided } = verdict;
  const notice = buildNotice({ step, stop, key, voided, result, reportFile });
  if (notice.whole) fs.writeFileSync(reportFile, `${notice.whole}\n`);
  print(stop ? deny(notice.text) : none({ systemMessage: notice.headline, additionalContext: notice.text }));
}

function before(input, { step, trigger }) {
  const sid = input.session_id;
  const state = require("./workflow-state/state-io").readState(sid);
  if (!state) return;
  const record = require("./lib/early-precommit/record");
  const known = record.load(sid);
  if (step === "write_tests" && trigger === "skill" && record.wasPassedConfirmed(known, step, state.events)) return;
  const { createDeadline } = require("./lib/hook-deadline");
  const deadline = createDeadline({ hookTimeoutMs: HOOK_TIMEOUT_MS, safetyMarginMs: ANSWER_RESERVE_MS });
  const { run } = require("./lib/early-precommit/run");
  const result = run({ worktreeRoot: worktreeOf(input, state), sessionEnv: process.env, deadline });
  const verdict = record.judge(known, { step, trigger, result, events: state.events });
  record.save(sid, verdict.next);
  answer(sid, { step, verdict, result });
}

function main() {
  const r = readHookInput();
  if (r.kind !== "ok") {
    fs.writeSync(2, `${readFailOpenDiagnostic("early-precommit-gate", r, "check skipped")}\n`);
    return;
  }
  const input = r.input;
  if (!input || typeof input !== "object" || typeof input.session_id !== "string" || !input.session_id) return;
  const found = triggerOf(input);
  if (!found || require("./lib/session-markers").isWorkflowOff(input.session_id)) return;
  try {
    if (input.hook_event_name === "PostToolUse") {
      if (found.trigger === "skill") require("./lib/early-precommit/record").markStarted(input.session_id, found.step);
      return;
    }
    before(input, found);
  } catch (e) {
    const text = `[early pre-commit check] Not run at the ${found.step} boundary: ${e.message}`;
    print(input.hook_event_name === "PostToolUse" ? { systemMessage: text } : none({ systemMessage: text, additionalContext: text }));
  }
}

if (require.main === module) {
  try {
    main();
  } catch (_) {
    // Fail-open: an early check never breaks the tool call.
  }
}
