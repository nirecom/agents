"use strict";
// Tests: bin/lib/pm-destination.js, bin/pm-destination
// Tags: TL2, scope:issue-specific, issue-3118, pm-session, pm-id, pre-confirm-audit
// #3118: the assigned PM to contact is chosen once per session chain. decide() is the pure table, resolve() adds the
// record in the first session's control dir, resolveAuditRun() hands an armed run's destination over, the CLI prints them.
// Case bodies: ./feature-3118-pm-destination/.
// TL3 gap (what this test does NOT catch):
// - a live session reading the key lines, asking the user and passing the shown argument back;
// - the real owner chain on a forge (the owner lookup is stubbed at ownersOf);
// - a record write interrupted half way, or two sessions of one chain writing at the same moment.
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const P = require("../hooks/feature-3144-pm-review-writer/fixture");
const F = P.make(process.env.WORKFLOW_PLANS_DIR);
const ctx = { test, assert, F };

caseBegin("destination-table", "bin/lib/pm-destination.js");
require("./feature-3118-pm-destination/decide-cases").register(ctx);
caseEnd();

caseBegin("destination-record", "bin/lib/pm-destination.js");
require("./feature-3118-pm-destination/resolve-cases").register(ctx);
caseEnd();

caseBegin("destination-of-an-armed-run", "bin/lib/pm-destination.js");
require("./feature-3118-pm-destination/audit-run-cases").register(ctx);
caseEnd();

caseBegin("destination-cli", "bin/pm-destination");
require("./feature-3118-pm-destination/cli-cases").register(ctx);
caseEnd();
