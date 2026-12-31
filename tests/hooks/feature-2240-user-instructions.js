#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/user-instructions.js, hooks/session-start.js, hooks/session-start-followup.js, hooks/post-compact.js
// Tags: TL2, hooks, user-instructions, session-start, post-compact, truncation, utf8, scope:issue-specific, lang, plan-lang, fail-open, html-comment, session-title, removal, pm-session, qcd-kpi, issue-3228, issue-3056, issue-3280, golden, hook-output-budget
// #2240 Change 4 (#2731 rename): user-instructions.md at the agents checkout root is injected under a
// "[user-instructions]" header at SessionStart and PostCompact only — never at UserPromptSubmit or
// SubagentStart. Absent, empty or blank -> nothing; over 4096 bytes -> cut on a UTF-8 boundary + marker.
// Dispatch only; the cases live in ./feature-2240-user-instructions/ (Pattern A).
// TL3 gap (what this test does NOT catch):
// - the SessionStart / PostCompact registrations firing under a real Claude Code host
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.

const fs = require("fs");
const { after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { setup } = require("./feature-2240-user-instructions/fixture");
const PV = require("./feature-2240-user-instructions/provider-cases");
const HK = require("./feature-2240-user-instructions/hook-cases");
const GD = require("./feature-2240-user-instructions/golden-cases");

const restore = isolate();
const F = setup();
after(() => {
  process.stdout.write(`Total: ${F.passed} passed, ${F.failed} failed\n`);
  restore();
  fs.rmSync(F.TMP, { recursive: true, force: true });
});

caseBegin("provider-absent-empty-blank-is-null", "hooks/lib/user-instructions.js");
PV.absentEmptyBlank(F);
caseEnd();

caseBegin("provider-normal-content", "hooks/lib/user-instructions.js");
PV.normalContent(F);
caseEnd();

caseBegin("provider-truncates-on-utf8-boundary", "hooks/lib/user-instructions.js");
PV.truncatesOnUtf8Boundary(F);
caseEnd();

caseBegin("injected-at-session-start-and-post-compact", "hooks/session-start.js");
HK.injectedAtStartAndCompact(F);
caseEnd();

caseBegin("not-injected-per-turn-or-into-subagents", "hooks/lang-inject.js");
HK.notPerTurnOrSubagents(F);
caseEnd();

caseBegin("plan-lang-reinjected-while-planning", "hooks/post-compact.js");
HK.planLangWhilePlanning(F);
caseEnd();

caseBegin("plan-lang-absent-outside-planning-or-noop", "hooks/post-compact.js");
HK.planLangAbsent(F);
caseEnd();

caseBegin("unreadable-state-fails-open", "hooks/post-compact.js");
HK.unreadableStateFailsOpen(F);
caseEnd();

caseBegin("provider-reads-renamed-file-only", "hooks/lib/user-instructions.js");
PV.readsRenamedFileOnly(F);
caseEnd();

caseBegin("provider-strips-html-comments", "hooks/lib/user-instructions.js");
PV.stripsHtmlComments(F);
caseEnd();

caseBegin("comment-only-file-not-injected-at-session-start", "hooks/session-start.js");
HK.commentOnlyNotInjected(F);
caseEnd();

caseBegin("session-title-mechanism-removed", "hooks/session-start.js");
HK.titleMechanismRemoved(F);
caseEnd();

caseBegin("capwithheader-and-stripcomments-exported", "hooks/lib/user-instructions.js");
PV.capExports(F);
caseEnd();

caseBegin("pm-session-gets-qcd-kpi-block", "hooks/session-start.js");
HK.pmSessionQcdKpi(F);
caseEnd();

// #3056 T1: a non-PM session's session-start / post-compact output is byte-identical to the pre-#3056 golden.
caseBegin("3056-non-pm-hook-output-unchanged", "hooks/session-start.js");
GD.golden(F);
caseEnd();
caseBegin("3056-non-pm-followup-output-unchanged", "hooks/session-start-followup.js");
GD.goldenFollowup(F);
caseEnd();
