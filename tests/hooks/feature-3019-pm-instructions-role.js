#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/pm-instructions/role.js, hooks/lib/pm-instructions.js, hooks/session-start.js, hooks/session-start-followup.js, hooks/post-compact.js
// Tags: TL2, scope:issue-specific, hooks, pm-session, pm-instructions, session-start, post-compact, fail-open, issue-3205, issue-2944
// #3019: the role the PM supervisor duties are injected by — a PM from its PM state, a workflow session from the PM
// states that own its issue (#3205), a meta-routed child, a slow forge inside the hook budget, peer messages ignored.
// Split for time (#3056 p3) from ./feature-3019-pm-instructions.js, which keeps the contract / render / CLI cases;
// the cases live in ./feature-3019-pm-instructions/role-cases.js.
// TL3 gap (what this test does NOT catch):
// - a real Claude Code host injecting the SessionStart / PostCompact additionalContext into the model
// - a real forge answering slowly (the slow forge is a fixture stub)

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { makeShared } = require("./feature-3019-pm-instructions/world");
const R = require("./feature-3019-pm-instructions/role-cases");
const watchHint = require("./feature-3019-pm-instructions/watch-hint-cases");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-instr-3019-role-"));
// The slow-forge cases leave a fake gh sleeping (up to 10 s) past the hook kill, holding TMP open on Windows (EPERM);
// with no later cases to outlast it here, the removal retries until that child exits.
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
});
// isolate() pins WORKFLOW_STATE_DIR / WORKFLOW_PLANS_DIR and drops CLAUDE_CODE_SESSION_ID; every child
// gets its own world's pins and an empty transcript base from world.js.
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(TMP, "transcripts-top");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
const S = makeShared(TMP);

caseBegin("role-pm", "hooks/lib/pm-instructions/role.js");
R.pmRole(S);
caseEnd();

caseBegin("role-workflow-direct", "hooks/lib/pm-instructions/role.js");
R.workflowDirect(S);
caseEnd();

caseBegin("role-workflow-pm-state-decides", "hooks/lib/pm-instructions/role.js");
R.stateDecides(S);
caseEnd();

caseBegin("role-meta-routed-deadline", "hooks/lib/pm-instructions/role.js");
R.metaRouted(S);
caseEnd();

caseBegin("role-hook-slow-forge-budget", "hooks/session-start-followup.js");
R.hookSlowForge(S);
caseEnd();

caseBegin("role-ignores-peer-msg", "hooks/lib/pm-instructions/role.js");
R.peerOnly(S);
caseEnd();

caseBegin("session-start-with-watch-hint", "hooks/session-start-followup.js");
watchHint.sessionStart(S);
caseEnd();
