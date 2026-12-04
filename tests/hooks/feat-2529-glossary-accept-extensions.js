"use strict";
// Tests: hooks/workflow-mark/glossary-accept-handler.js
// Tags: TL2, hooks, glossary, glossary-drift, sentinel, workflow-mark, deterministic, migration, compat, scope:issue-specific
// #2529 T4 (the GLOSSARY_ACCEPTED sentinel), later extensions: #2828 grants outside the plain
// current-step path, #2820 the step= discriminator and legacy compat, #2962 the batch grant.
// Dispatch only; the parts live in feat-2529-glossary-accept/, the fixture is shared with
// tests/bin/feat-2529-glossary-drift-findings.js and -staleness.js.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const { noNewFailures } = require("../lib/case-verdict");

const restore = isolate();
const F = require("../bin/feat-2529-glossary-drift/fixture");
const cross = require("./feat-2529-glossary-accept/cross-stage");
const compat = require("./feat-2529-glossary-accept/step-compat");
after(() => {
  F.finish();
  restore();
});
const verdict = (fn) => () => noNewFailures(F.failureCount, fn);

caseBegin("#2828 (a) resumed session: grant recorded against the upstream-bound record", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2828 (a) resumed session: grant recorded against the upstream-bound record", verdict(() => cross.resumed(F)));
caseEnd();

caseBegin("#2828 (b) finding at a stage other than the current step", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2828 (b) finding at a stage other than the current step", verdict(() => cross.otherStage(F)));
caseEnd();

caseBegin("#2828 (c) a refused grant names its reason", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2828 (c) a refused grant names its reason", verdict(() => cross.reasons(F)));
caseEnd();

caseBegin("#2820 step= discriminator and the legacy stage= alias grant alike", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2820 step= discriminator and the legacy stage= alias grant alike", verdict(() => compat.discriminator(F)));
caseEnd();

caseBegin("#2820 a legacy { stage } record is granted and rewritten as { step }", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2820 a legacy { stage } record is granted and rewritten as { step }", verdict(() => compat.legacyRecord(F)));
caseEnd();

caseBegin("#2820 clarify_intent is a grantable glossary step", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2820 clarify_intent is a grantable glossary step", verdict(() => compat.clarify(F)));
caseEnd();

caseBegin("#2962 batch=definition-only grants every definition-only redefine block", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2962 batch=definition-only grants every definition-only redefine block", verdict(() => require("./feat-2529-glossary-accept/batch").run(F)));
caseEnd();

caseBegin("#2962 the provenance grant reply names each covered term", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2962 the provenance grant reply names each covered term", verdict(() => require("./feat-2529-glossary-accept/batch").reply(F)));
caseEnd();

caseBegin("#2962 term=* without batch= is refused", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2962 term=* without batch= is refused", verdict(() => require("./feat-2529-glossary-accept/batch").starNeedsBatch(F)));
caseEnd();

caseBegin("#2962 a repeated batch grant adds no duplicate grant", "hooks/workflow-mark/glossary-accept-handler.js");
test("#2962 a repeated batch grant adds no duplicate grant", verdict(() => require("./feat-2529-glossary-accept/batch").idempotent(F)));
caseEnd();
