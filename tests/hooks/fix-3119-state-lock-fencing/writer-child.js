"use strict";
// Child of fix-3119-state-lock-fencing: the successor writer. It goes through the real
// appendEvents, so it takes the state lock the stalled parent still believes it holds once that
// lock is older than STALE_MS, records a red outcome, and releases.
// argv: <sid>. The state root comes from the inherited WORKFLOW_STATE_DIR pin.

const path = require("path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const { appendEvents } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "events"));

const sid = process.argv[2];
appendEvents(sid, [
  { kind: "step_annotation", step: "run_tests", key: "run_outcome", value: "fail", provenance: "observed", origin: "run-tests-hook" },
]);
process.stdout.write("WROTE\n");
