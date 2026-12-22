#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/pm-instructions.js, hooks/lib/pm-instructions/sections.js, hooks/lib/pm-instructions/role.js, hooks/lib/pm-instructions/render.js
// Tags: TL2, scope:issue-specific, hooks, pm-session, pm-instructions, fail-open, truncation, utf8, issue-2942, issue-3205, issue-3328, pm-supervisor-duties, md-split, fail-closed
// #3019: the library faces of the PM duties injection — a missing heading / md / state fails open, the role from the
// current PM generation and the home repo, and the byte cap. Split for time (#3328) from ./feature-3019-pm-instructions.js,
// which keeps the contract cases; the cases live in ./feature-3019-pm-instructions/ (Pattern A), shared with that file.
// TL3 gap (what this test does NOT catch):
// - a real Claude Code host injecting the SessionStart / PostCompact additionalContext into the model

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { makeShared } = require("./feature-3019-pm-instructions/world");
const RR = require("./feature-3019-pm-instructions/role-repo-cases");
const D = require("./feature-3019-pm-instructions/render-cases");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "pm-instr-3019r-"));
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

caseBegin("missing-heading-null", "hooks/lib/pm-instructions/sections.js");
D.missingHeading(S);
caseEnd();

caseBegin("role-current-generation", "hooks/lib/pm-instructions/role.js");
RR.currentGeneration(S);
caseEnd();

caseBegin("role-home-repo", "hooks/lib/pm-instructions/role.js");
RR.homeRepo(S);
caseEnd();

caseBegin("render-cap-utf8", "hooks/lib/pm-instructions/render.js");
D.cap(S);
caseEnd();

// #3328 S6: the duties md split into the md and its PML2 delta part (./feature-3019-pm-instructions/duties-split-cases.js).
const DS = require("./feature-3019-pm-instructions/duties-split-cases")(path.join(TMP, "duties-split"));
caseBegin("contract-names-the-part", "hooks/lib/pm-instructions/sections.js");
DS.contractNamesThePart();
caseEnd();
caseBegin("load-from-two-files", "hooks/lib/pm-instructions/sections.js");
DS.loadFromTwoFiles();
caseEnd();
caseBegin("heading-duplicate", "hooks/lib/pm-instructions/sections.js");
DS.headingDuplicate();
caseEnd();
caseBegin("part-unreadable", "hooks/lib/pm-instructions/sections.js");
DS.partUnreadable();
caseEnd();
caseBegin("heading-missing", "hooks/lib/pm-instructions/sections.js");
DS.headingMissing();
caseEnd();
caseBegin("source-line-per-file", "hooks/lib/pm-instructions/render.js");
DS.sourceLinePerFile();
caseEnd();
