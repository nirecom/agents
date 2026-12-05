#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/temporary-migrations/orphan-progress-file/index.js, hooks/lib/temporary-migrations/orphan-progress-file/merge.js, hooks/lib/temporary-migrations/orphan-progress-file/discover.js
// Tags: TL2, progress-file, migration, session-inherit, plan-artifact, regression-2748, scope:issue-specific, pwsh-not-required, regression-3205
// #2748 M34-M40 (loose-list blocks, a created Plan files section, unreadable states, a bare <path> link) and
// M5/M17/M18/M26/M27 (CAS, crash and I/O failure injected into index.js in-process through run(argv, hooks)).
// #3205 D1-D4: a non-session JSON record in the state root is neither a state nor an unreadable state;
// D3 pins the per-file shape check under a new-root shadow, D4 a read failure. D2 is here; the other cases live in the files of
// ./fix-2748-orphan-progress-migration-failure/, with their markers. Shared setup: fix-2748-orphan-progress-migration/shared.js.
const { caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const fs = require("fs");
const { noNewFailures } = require("../lib/case-verdict");
// shared.js isolates the workflow dirs on load, before any case module reads them.
const { M, failureCount, finish } = require("./fix-2748-orphan-progress-migration/shared");
after(finish);
const { discoverNow } = require("./fix-2748-orphan-progress-migration-failure/non-session-json");

// D2: a `<sid>.json` that is not JSON stays an unreadable state.
caseBegin("broken-json-state-still-unreadable", "hooks/lib/temporary-migrations/orphan-progress-file/discover.js");
test("broken-json-state-still-unreadable", () => noNewFailures(failureCount, () => {
  M.setup("d2");
  fs.writeFileSync(M.F.statePath("d2-broken"), "{ d2 not json");
  const res = discoverNow();
  M.check("D2: discover() does not throw", () => (res.error ? res.error : undefined));
  M.check("D2: the broken d2-broken.json is reported as an unreadable state", () => (res.unreadable.includes("d2-broken") ? undefined : `unreadable=${M.show(res.unreadable)}`));
}));
caseEnd();

require("./fix-2748-orphan-progress-migration-failure/merge-and-unreadable");
// M5/M17/M18/M26/M27 drive index.js in-process (run may return a Promise), so they run last.
require("./fix-2748-orphan-progress-migration-failure/injected-failures");
