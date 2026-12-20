"use strict";
// Tests: hooks/workflow-state/state-io/session-wait.js, hooks/lib/session-wait/write.js, hooks/lib/session-wait/authority.js, hooks/block-session-wait-write.js, hooks/lib/session-wait/typed.js
// Tags: TL1, TL2, scope:issue-specific, issue-3228, session-wait, workflow-state, pm-session, fail-closed, typed-command
// #3228 session wait state: the fold with its auto-clear (detail S1), the writer (S4-1), the S3 permission table, the
// PreToolUse guard (S5) and the /session-wait typed command (S6). Cases live in feature-3228-session-wait/.
// Fixture: tests/hooks/feature-2941-pm-writer/fixture.js (fake gh first on PATH, a home checkout with origin o/r).
// TL3 gap (what this test does NOT catch), category: hook-registration
// - the settings.json PreToolUse registration of the guard and Claude Code delivering agent_id on subagent calls;
// - a real Claude Code UserPromptSubmit delivering /session-wait (the wrapped form is the recorded fixture shape).

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

delete process.env.CLAUDE_CODE_SESSION_ID;
const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "session-wait-"));
const savedCwd = process.cwd();
process.chdir(TMP);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 3 }); } catch (_) { /* Windows may hold it */ } restore(); });

const W = require("./feature-2941-pm-writer/fixture");
const { P } = W;

// The S3 candidates come from pmCandidatesOf (forge); setCandidates(v) answers v until reset with null. Installed on the
// module's exports before authority.js loads, so a destructuring import sees the stub too.
const PRW = require(path.join(P.ROOT, "hooks", "lib", "pm-review-writer.js"));
const realCandidatesOf = PRW.pmCandidatesOf;
let stubbed = null;
PRW.pmCandidatesOf = function stubCandidatesOf(sid, o) { return stubbed ? stubbed : realCandidatesOf(sid, o); };
const setCandidates = (v) => { stubbed = v; };

const FOLD = P.load("hooks/workflow-state/state-io/session-wait.js");
const WRITE = P.load("hooks/lib/session-wait/write.js");
const AUTH = P.load("hooks/lib/session-wait/authority.js");
let n = 0;
const nextSid = () => P.uuid(0x32280000 + ++n);
const waitOf = (sid) => (P.io().readState(sid) || {}).session_wait;
// workflowWithIssue() -> a workflow session whose intent closes o/r#7701.
function workflowWithIssue() {
  const sid = nextSid();
  P.seedState(sid, { wfInit: "complete" });
  fs.writeFileSync(path.join(process.env.WORKFLOW_PLANS_DIR, `${sid}-intent.md`), "# Intent\n\n## Issues\n\n- o/r#7701 fixture\n");
  return sid;
}
const ctx = { P, W, FOLD, WRITE, AUTH, nextSid, waitOf, setCandidates, workflowWithIssue };

const F = require("./feature-3228-session-wait/fold-cases")(ctx);
caseBegin("session-wait-fold-auto-clear", "hooks/workflow-state/state-io/session-wait.js");
F.fold();
caseEnd();

caseBegin("session-wait-writer", "hooks/lib/session-wait/write.js");
F.write();
caseEnd();

const A = require("./feature-3228-session-wait/authority-cases")(ctx);
caseBegin("session-wait-permission-table", "hooks/lib/session-wait/authority.js");
A.table();
caseEnd();

const G = require("./feature-3228-session-wait/guard-cases")(ctx);
caseBegin("session-wait-guard-allow", "hooks/block-session-wait-write.js");
G.allow();
caseEnd();

caseBegin("session-wait-guard-refuse", "hooks/block-session-wait-write.js");
G.refuse();
caseEnd();

const T = require("./feature-3228-session-wait/typed-cases")(ctx);
caseBegin("session-wait-typed-hit", "hooks/lib/session-wait/typed.js");
T.hit();
caseEnd();

caseBegin("session-wait-typed-undecidable-none", "hooks/lib/session-wait/typed.js");
T.other();
caseEnd();
