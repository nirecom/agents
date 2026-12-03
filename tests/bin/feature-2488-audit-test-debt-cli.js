#!/usr/bin/env node
"use strict";
// Tests: bin/audit-test-debt
// Tags: TL2, scope:issue-specific, test-debt, audit, ledger, run-path-normalisation
// #2488 commit 3 — the test debt audit CLI: lock handling, --dry-run output, and what one --dry-run records.
// Split from ./feature-2488-audit-test-debt.js for its time budget; the cases live in
// ./feature-2488-audit-test-debt/cli.js and ./feature-2488-audit-test-debt/cli-run.js.
// TL3 gap: a real full-suite run on a real checkout, concurrent audits on two hosts, and a real forge PR are
// not observed here.
const { isolate } = require("../lib/harness");
const { after } = require("node:test");
const S = require("./feature-2488-audit-test-debt/_shared");

const restore = isolate();
after(() => { S.cleanup(); restore(); });

require("./feature-2488-audit-test-debt/cli");
require("./feature-2488-audit-test-debt/cli-run");
