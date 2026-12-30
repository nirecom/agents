#!/usr/bin/env node
"use strict";
// Tests: bin/pm-instructions, bin/lib/pm-instructions/cli.js, hooks/session-start.js, hooks/session-start-followup.js, hooks/post-compact.js, hooks/lib/pm-instructions/sections.js, skills/_shared/pm-supervisor-duties.md, skills/_shared/pm-pre-pr-contact.md
// Tags: TL2, scope:issue-specific, hooks, pm-session, pm-instructions, session-start, post-compact, cli, fail-open, pm-review, issue-3205
// #3019: the faces of the PM duties injection — bin/pm-instructions at the skill-step timings and the SessionStart /
// PostCompact hooks — plus the #3144 review-timing cases. Split from tests/hooks/feature-3019-pm-instructions.js
// (the library, role and contract cases) to keep each file under the test-time budget; the cases live in
// ./feature-3019-pm-instructions/ (Pattern A), shared with that file.
// TL3 gap (what this test does NOT catch):
// - a real Claude Code host injecting the SessionStart / PostCompact additionalContext into the model
// - the LLM actually running bin/pm-instructions from the skill steps and following its output

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { makeShared } = require("./feature-3019-pm-instructions/world");
const L = require("./feature-3019-pm-instructions/cli-cases");
const H = require("./feature-3019-pm-instructions/hook-cases");
const PR = require("./feature-3019-pm-instructions/pm-review-cases");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-instr-3019h-"));
after(() => {
  restore();
  // Windows: a fake gh child may still hold the dir briefly after the last case; retry EPERM/EBUSY.
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
});
// isolate() pins WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR and drops CLAUDE_CODE_SESSION_ID; every child
// gets its own world's pins and an empty transcript base from world.js.
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const S = makeShared(TMP);

caseBegin("cli-arg-errors", "bin/lib/pm-instructions/cli.js");
L.argErrors(S);
caseEnd();

caseBegin("cli-inputs", "bin/lib/pm-instructions/cli.js");
L.inputs(S);
caseEnd();

caseBegin("cli-failures-exit-1", "bin/lib/pm-instructions/cli.js");
L.failures(S);
caseEnd();

caseBegin("cli-issue-bare-number", "bin/lib/pm-instructions/cli.js");
L.bareIssue(S);
caseEnd();

caseBegin("cli-single-timing", "bin/pm-instructions");
L.timings(S);
caseEnd();

caseBegin("hook-session-start", "hooks/session-start.js");
H.sessionStart(S);
caseEnd();

caseBegin("hook-session-start-startup", "hooks/session-start-followup.js");
H.startup(S);
caseEnd();

caseBegin("hook-post-compact", "hooks/post-compact.js");
H.postCompact(S);
caseEnd();

caseBegin("hook-home-repo", "hooks/lib/pm-instructions/inject.js");
H.hookHomeRepo(S);
caseEnd();

caseBegin("3144-review-timings-unbundled", "hooks/lib/pm-instructions/sections.js");
PR.bundle(S);
caseEnd();

caseBegin("3144-duties-review-request", "skills/_shared/pm-supervisor-duties.md");
PR.duties();
caseEnd();

caseBegin("3144-contact-review-request-rr5", "skills/_shared/pm-pre-pr-contact.md");
PR.contact();
caseEnd();
