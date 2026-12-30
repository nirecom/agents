"use strict";
// Tests: hooks/lib/session-reservations/spawn.js, hooks/lib/session-reservations.js, hooks/lib/session-census.js, hooks/lib/claude-background-record.js, hooks/lib/claude-sessions.js, hooks/lib/session-reservations/record.js, hooks/lib/session-reservations/running.js, hooks/lib/session-reservations/settle.js, hooks/lib/session-reservations/stage.js
// Tags: TL2, scope:issue-specific, issue-3380, session-spawn, session-reservations, session-census, concurrency
// #3380: a launch of /wf-spawn or /pm-spawn holds a reservation from before `claude --bg` until its session is
// initialized or ended. One state table decides the slots it takes, who else may launch, and when the record goes.
// The cases live in feature-3380-spawn-reservations/; every path they touch is under one tmp host (world.js).
// TL3 gap: no real `claude --bg` runs, so the live format of sessions/*.json and of a background record is not covered.
// Closest-to-action mitigation: the background record fixtures carry the fields seen on a real host before and after /clear.

const { caseBegin, caseEnd } = require("../lib/harness");
const { after } = require("node:test");
const w = require("./feature-3380-spawn-reservations/world")();

after(() => w.close());
const T = require("./feature-3380-spawn-reservations/table-cases")(w);
const L = require("./feature-3380-spawn-reservations/lifecycle-cases")(w);
const D = require("./feature-3380-spawn-reservations/decision-cases")(w);

caseBegin("spawn-state-table", "hooks/lib/session-reservations/spawn.js");
T.table();
caseEnd();

caseBegin("spawn-state-variants", "hooks/lib/session-census.js");
T.variants();
caseEnd();

caseBegin("spawn-record", "hooks/lib/session-reservations/spawn.js");
L.record();
caseEnd();

caseBegin("spawn-ending", "hooks/lib/session-reservations/spawn.js");
L.ending();
caseEnd();

caseBegin("spawn-switch", "hooks/lib/session-reservations/spawn.js");
L.switching();
caseEnd();

caseBegin("spawn-claim", "hooks/lib/session-reservations.js");
L.claim();
caseEnd();

caseBegin("spawn-capacity", "hooks/lib/session-census.js");
D.capacity();
caseEnd();

caseBegin("spawn-same-issue-or-name", "hooks/lib/session-reservations/spawn.js");
D.same();
caseEnd();

caseBegin("spawn-unknown", "hooks/lib/claude-sessions.js");
D.unknown();
caseEnd();

caseBegin("spawn-processes", "hooks/lib/session-reservations/spawn.js");
D.processes();
caseEnd();

caseBegin("spawn-old-code", "hooks/lib/session-reservations/spawn.js");
D.oldCode();
caseEnd();

caseBegin("background-record-read", "hooks/lib/claude-background-record.js");
D.backgroundRecords();
caseEnd();
