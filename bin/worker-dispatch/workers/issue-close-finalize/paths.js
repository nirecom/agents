"use strict";
// bin/worker-dispatch/workers/issue-close-finalize/paths.js — where the finalize chain's
// control files live: <workflowDir>/<sid>.control/ (docs/architecture/claude-code/state-dirs.md).
// The state and outcome paths arrive derived by capability.js; this module owns the binding record.

const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { samePath } = require("../../anchor");

function bindingPath(sessionId, rootIssueNumber, opts) {
  return controlPath(sessionId, `finalize-binding-${rootIssueNumber}.json`, opts);
}

function bindingStateMatches(recorded, statePath) {
  return samePath(recorded, statePath);
}

module.exports = { bindingPath, bindingStateMatches };
