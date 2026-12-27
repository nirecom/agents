"use strict";
// Tests: bin/assemble-test-review-input.js
// Tags: TL2, review-tests, review-input, test-review-input-contract, fail-closed, scope:issue-specific, issue-2929, review-baseline, dropped-pending
// #2929 — the RT-2 input assembler on a re-review: the input lists the changed tests and the sent record their reviewed version, paths
// a round could not send stay in the input until they are sent, an unreadable base or record is exit 11, a
// failed scope selection is exit 23, and the over-limit and sent records are written.
// The contract file and the refusals 20 / 21 / 22 are in feature-1993-assemble-test-review-input.js.
// Cases live in ./feature-1993-assemble-test-review-input/ (delta-cases, dropped-cases).
// TL3 gap: a live /review-tests re-review reading the assembled delta through codex.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const { after } = require("node:test");
const F = require("./feature-1993-assemble-test-review-input/fixture");
const D = require("./feature-1993-assemble-test-review-input/delta-cases");
const P = require("./feature-1993-assemble-test-review-input/dropped-cases");

const restore = isolate();
after(() => { F.cleanup(); restore(); });

caseBegin("delta-sections-place-paths-and-bodies", "bin/assemble-test-review-input.js");
D.sectionsPlacePathsAndBodies();
caseEnd();

caseBegin("delta-target-has-its-base-in-the-sent-record", "bin/assemble-test-review-input.js");
D.targetHasItsBase();
caseEnd();

caseBegin("delta-base-ref-wins-over-manifest", "bin/assemble-test-review-input.js");
D.refWinsOverManifest();
caseEnd();

caseBegin("delta-base-blob-unreadable-exit-11", "bin/assemble-test-review-input.js");
D.unreadableBaseBlob();
caseEnd();

caseBegin("over-limit-records-marker-and-dropped", "bin/assemble-test-review-input.js");
D.overLimitRecords();
caseEnd();

caseBegin("over-limit-unwritable-dropped-is-exit-11", "bin/assemble-test-review-input.js");
D.unwritableDropped();
caseEnd();

caseBegin("sent-record-holds-index-blobs", "bin/assemble-test-review-input.js");
D.sentRecord();
caseEnd();

caseBegin("forwards-select-failure", "bin/assemble-test-review-input.js");
D.forwardsSelectFailure();
caseEnd();

caseBegin("dropped-paths-are-sent-again", "bin/assemble-test-review-input.js");
P.droppedPathsAreSent();
caseEnd();

caseBegin("dropped-record-unreadable-is-exit-11", "bin/assemble-test-review-input.js");
P.unreadableRecord();
caseEnd();

caseBegin("dropped-back-at-the-reviewed-version-is-cleared", "bin/assemble-test-review-input.js");
P.revertedIsCleared();
caseEnd();

caseBegin("over-limit-flag-lives-until-the-next-send", "bin/assemble-test-review-input.js");
P.overLimitFlag();
caseEnd();

caseBegin("over-limit-dropped-holds-deleted-tests", "bin/assemble-test-review-input.js");
P.overLimitKeepsDeleted();
caseEnd();
