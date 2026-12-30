#!/usr/bin/env node
// Render the supervisor alert findings /session-close shows with the Final Report.
//
// Usage: node session-close-render-sc7.js --session <session-id> [--translations <json-path>]
//   reads <WORKFLOW_STATE_DIR>/<sid>.control/supervisor-state.json.
// Legacy: <supervisor-state-json-path> <session-id> — accepted only as the derived path or its
//   <sid>-supervisor-state.json basename.
// Outputs: RESULT=BODY|TRANSLATE|MISSING, or RESULT=NONE without unsurfaced findings.
// Exit 0 with a result; exit 1 on usage error, rejected path or an unreadable state file.

"use strict";
const fs = require("fs");
const path = require("path");

const SCRIPT_CHECKOUT_ROOT = path.resolve(__dirname, "..");

const { resolveControlFile } = require(path.join(__dirname, "lib", "session-control-file"));
const { respond, formatResponse, takeTranslations } = require("../hooks/lib/verbatim-display/translate");
const { findingSegments } = require("../hooks/lib/supervisor-findings-render");

const USAGE = "Usage: session-close-render-sc7.js --session <session-id> [--translations <json-path>]\n";

function fail(msg) {
  process.stderr.write(msg);
  process.exit(1);
}

const { argv, translations, valid } = takeTranslations(process.argv.slice(2));
if (!valid) fail(USAGE);
let sessionId;
let legacy;
if (argv[0] === "--session") {
  if (argv.length !== 2) fail(USAGE);
  sessionId = argv[1];
} else {
  [legacy, sessionId] = argv;
  if (!legacy) fail(USAGE);
}

let statePath;
try {
  statePath = resolveControlFile({ sid: sessionId, legacy, name: "supervisor-state.json", forWrite: false });
} catch (err) {
  fail(`session-close-render-sc7: ${err.message}\n`);
}

function unsurfacedFindings() {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    const agent = path.join(SCRIPT_CHECKOUT_ROOT, "agents", "supervisor.md");
    return fail(`session-close-render-sc7: cannot read ${statePath}: ${err.message}\nLaunch the supervisor agent (${agent}) to write it again.\n`);
  }
  const alert = (state && state.alert) || {};
  return alert.findings_surfaced_at ? null : findingSegments(alert.findings);
}

process.stdout.write(formatResponse(respond(sessionId, "session-close-findings", unsurfacedFindings, { translations })));
