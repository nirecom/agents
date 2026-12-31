"use strict";
// bin/lib/session-control-file.js — resolves a session-close control file from --session as
// <WORKFLOW_STATE_DIR>/<sid>.control/<name> through the one control-dir resolver.
// Shared by session-close-build-env.js, render-final-report.js and session-close-render-sc7.js.
const CD = require("../../hooks/workflow-state/state-io/control-dir");

function resolveControlFile({ sid, name, forWrite }) {
  if (sid === null || sid === undefined) {
    throw new Error(`cannot derive the session for ${name}: pass --session <sid>`);
  }
  return CD.controlPath(sid, name, { forWrite: !!forWrite });
}

module.exports = { resolveControlFile };
