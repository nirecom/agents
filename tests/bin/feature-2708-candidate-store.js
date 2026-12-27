"use strict";
// Tests: bin/sweep-issues/candidate-store.js, bin/sweep-issues/candidate-store/files.js, bin/sweep-issues/candidate-store/transaction.js, bin/sweep-issues/candidate-store/arrival.js, bin/sweep-issues/candidate-store/surveys.js, bin/sweep-issues/candidate-store/decisions.js, bin/lib/state-root-file.js
// Tags: TL2, sweep-issues, candidate-store, concurrency, scope:issue-specific
// #2708: the store of sweep candidates and deep dates — real files, real writer processes, a given
// clock. Every case goes through openStore; its target is the module whose content it checks.
// The cases live in the files of ./feature-2708-candidate-store/, as functions that register test()s.
// TL3 gap: pipeline.js calling this store with live issue data, and the claim that keeps a candidate
// approved because the checkout is not the current main, are driven by the pipeline tests.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const fs = require("node:fs");
const { after } = require("node:test");

const restore = isolate();
const F = require("./feature-2708-candidate-store/fixture");
const results = require("./feature-2708-candidate-store/new-result-cases");
const transitions = require("./feature-2708-candidate-store/transition-cases");
const durability = require("./feature-2708-candidate-store/durability-cases");
const storeFiles = require("./feature-2708-candidate-store/store-file-cases");
const records = require("./feature-2708-candidate-store/survey-and-run-cases");
const fileErrors = require("./feature-2708-candidate-store/file-error-cases");
after(() => { restore(); fs.rmSync(F.TMP, { recursive: true, force: true }); });

caseBegin("store-open", "bin/sweep-issues/candidate-store.js");
storeFiles.startup();
results.firstSight();
caseEnd();

caseBegin("store-files", "bin/sweep-issues/candidate-store/files.js");
storeFiles.badArguments();
storeFiles.fileNames();
storeFiles.moves();
durability.broken();
durability.repos();
fileErrors.removed();
fileErrors.unreadable();
caseEnd();

caseBegin("store-save", "bin/lib/state-root-file.js");
fileErrors.replaced();
caseEnd();

caseBegin("store-transaction", "bin/sweep-issues/candidate-store/transaction.js");
storeFiles.writesRefused();
storeFiles.repairReport();
durability.repair();
fileErrors.repaired();
durability.killed();
durability.lockTimeout();
durability.concurrency();
caseEnd();

caseBegin("store-arrival", "bin/sweep-issues/candidate-store/arrival.js");
results.table();
caseEnd();

caseBegin("store-surveys", "bin/sweep-issues/candidate-store/surveys.js");
results.verificationLevel();
results.missed();
results.late();
results.closedOrForeign();
results.rounds();
transitions.expiry();
records.surveyRecord();
records.expiryRecord();
caseEnd();

caseBegin("store-decisions", "bin/sweep-issues/candidate-store/decisions.js");
transitions.decide();
transitions.claim();
transitions.execution();
transitions.stale();
transitions.resolve();
records.answers();
records.runRecord();
records.goneRecord();
caseEnd();
