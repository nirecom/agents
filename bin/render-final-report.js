#!/usr/bin/env node
// Renders the Final Report and registers it for verbatim display (#3382).
// Usage: node render-final-report.js --session <session-id> [--translations <json-path>]
//   env / outcome / supervisor-state come from <WORKFLOW_STATE_DIR>/<sid>.control/;
//   intent.md (an artifact) from <PLANS_DIR>/<sid>-intent.md.
// Outputs: RESULT=BODY|TRANSLATE|MISSING.
// Exit 0 with a result; 1 on usage error, refused control dir, missing/invalid env JSON, or render error.

"use strict";
const fs = require("fs");
const path = require("path");

const { resolveControlFile } = require(path.join(__dirname, "lib", "session-control-file"));
const { respond, formatResponse, takeTranslations } = require("../hooks/lib/verbatim-display/translate");

const USAGE = "Usage: render-final-report.js --session <session-id> [--translations <json-path>]\n";

function fail(msg) {
  process.stderr.write(msg);
  process.exit(1);
}

function controlFile(sid, name) {
  try {
    return resolveControlFile({ sid, name, forWrite: false });
  } catch (err) {
    return fail(`render-final-report: ${err.message}\n`);
  }
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) { return null; }
}

const { argv, translations, valid } = takeTranslations(process.argv.slice(2));
if (!valid) fail(USAGE);
const sessionId = argv[1];
if (argv.length !== 2 || argv[0] !== "--session" || !/^[A-Za-z0-9_-]+$/.test(sessionId)) {
  fail(USAGE);
}

const envPath = controlFile(sessionId, "final-report-env.json");
const outcomePath = controlFile(sessionId, "issue-close-outcome.json");
const supervisorPath = controlFile(sessionId, "supervisor-state.json");

function readEnv() {
  try {
    return JSON.parse(fs.readFileSync(envPath, "utf8"));
  } catch (err) {
    return fail(`render-final-report: cannot read env JSON ${envPath}: ${err.message}\n`);
  }
}

// #1644 stage 4: getClosesIssues parses intent.md on each call.
function readClosesIssues() {
  const { getWorkflowPlansDir } = require(path.resolve(__dirname, "../hooks/lib/workflow-plans-dir"));
  const { getClosesIssues } = require(path.resolve(__dirname, "../hooks/workflow-state/session-facts.js"));
  return getClosesIssues(sessionId, { plansDir: getWorkflowPlansDir() }).map((e) => (e.repo ? { number: e.number, repo: e.repo } : { number: e.number }));
}

// Fail-open: an unreadable or absent notes backup yields the "(none)" triple
// rather than blocking the report.
function readNotesSections(backupPath) {
  const none = { bugs: "(none)", related: "(none)", next: "(none)" };
  if (!backupPath || !fs.existsSync(backupPath)) return none;
  try {
    const { compressNotesSections } = require(path.resolve(__dirname, "./render-final-report/notes"));
    const compressed = compressNotesSections(fs.readFileSync(backupPath, "utf8"), { backupPath });
    return { bugs: compressed.BugsFound, related: compressed.RelatedTasks, next: compressed.NextTasks };
  } catch (_) {
    return none;
  }
}

// #2581: fail-open, like the notes: an unreadable state lists no earlier PR.
function readReleasePrs() {
  try {
    const { readState } = require(path.resolve(__dirname, "../hooks/workflow-state/state-io"));
    const { releasePartsOf } = require(path.resolve(__dirname, "../hooks/workflow-state/release-parts"));
    const fold = releasePartsOf(readState(sessionId));
    return fold ? fold.delivered : [];
  } catch (_) {
    return [];
  }
}

function buildReport() {
  const env = readEnv();
  const outcome = readJson(outcomePath) || { issues: [] };
  const { normalizeHome } = require(path.resolve(__dirname, "../hooks/lib/issue-identity"));
  // #2501 / #2517: a run_tests completed by a user accept must say so. Fail-open: null.
  const { readCompletionNote } = require(path.resolve(__dirname, "../hooks/lib/run-tests-completion-note"));
  const { reportSegments } = require(path.resolve(__dirname, "../hooks/lib/final-report-schema"));
  return reportSegments(sessionId, {
    env,
    outcome,
    closesIssues: readClosesIssues(),
    homeRepo: normalizeHome(outcome.homeRepo),
    notesSections: readNotesSections(env.NOTES_BACKUP_PATH),
    supervisorState: readJson(supervisorPath),
    runTestsNote: readCompletionNote(sessionId),
    releasePrs: readReleasePrs(),
  });
}

try {
  process.stdout.write(formatResponse(respond(sessionId, "final-report", buildReport, { translations })));
} catch (err) {
  fail(`render-final-report: ${err.message}\n`);
}
