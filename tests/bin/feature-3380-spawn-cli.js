"use strict";
// Tests: bin/lib/session-spawn/index.js, bin/lib/session-spawn/env.js, bin/lib/session-spawn/settings-file.js, bin/lib/session-spawn/launch.js, bin/lib/session-spawn/refusal.js, bin/wf-spawn, bin/pm-spawn
// Tags: TL2, scope:issue-specific, issue-3380, session-spawn, cli, reservations, settings-file, secret-leak, issue-3396, session-title, issue-3334, session-handover
// #3380: `wf-spawn` and `pm-spawn` run as commands from a throwaway checkout, with a stub `claude` that records its
// arguments, environment, folder and settings file. The cases sit in feature-3380-spawn-cli/*-cases.js.
// TL3 gap: a real `claude --bg` (that it reads the merged settings, prints the `backgrounded` line and lists the
// session), the trust dialog, and isTTY in each real terminal; checks a-d and i of issue #3380 cover them by hand.
// Closest-to-action mitigation: those checks are repeated with the finished commands before the PR.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after } = require("node:test");
const F = require("./feature-3380-spawn-cli/fixture");

const restore = isolate();
const W = F.makeWorld();
after(() => { W.dispose(); restore(); });

const start = require("./feature-3380-spawn-cli/start-cases");
const settings = require("./feature-3380-spawn-cli/settings-cases");
const refusal = require("./feature-3380-spawn-cli/refusal-cases");
const name = require("./feature-3380-spawn-cli/name-cases");
const settingsKeep = require("./feature-3380-spawn-cli/settings-keep-cases");

caseBegin("spawn-cli-wf-start", "bin/wf-spawn");
start.workflow(W);
caseEnd();

caseBegin("spawn-cli-pm-start", "bin/pm-spawn");
start.pm(W);
caseEnd();

caseBegin("spawn-cli-outcomes", "bin/lib/session-spawn/launch.js");
start.outcomes(W);
caseEnd();

caseBegin("spawn-cli-order", "bin/lib/session-spawn/index.js");
start.order(W);
caseEnd();

caseBegin("spawn-cli-environment", "bin/lib/session-spawn/env.js");
settings.environment(W);
caseEnd();

caseBegin("spawn-cli-settings-file", "bin/lib/session-spawn/settings-file.js");
settings.file(W);
settings.sweep(W);
caseEnd();

caseBegin("spawn-cli-refusals", "bin/lib/session-spawn/refusal.js");
refusal.table(W);
caseEnd();

caseBegin("spawn-cli-claude-dir", "bin/lib/session-spawn/index.js");
refusal.claudeDir(W);
caseEnd();

caseBegin("spawn-cli-pm-origin", "bin/pm-spawn");
refusal.pmOrigin(W);
caseEnd();

caseBegin("spawn-cli-launch-name", "bin/lib/session-spawn/env.js");
name.handOver(W);
caseEnd();

caseBegin("spawn-cli-search-key", "bin/lib/session-spawn/index.js");
name.searchKey(W);
caseEnd();

caseBegin("spawn-cli-settings-keep", "bin/lib/session-spawn/settings-file.js");
settingsKeep.keep(W);
caseEnd();
