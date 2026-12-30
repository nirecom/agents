#!/usr/bin/env node
// Renders the Final Report and registers it for verbatim display (#3382).
// Usage: node render-final-report.js --session <session-id> [--translations <json-path>]
//   env / outcome / supervisor-state come from <WORKFLOW_STATE_DIR>/<sid>.control/;
//   intent.md (an artifact) from <PLANS_DIR>/<sid>-intent.md.
// Legacy: <session-id> <env-json> <outcome-json> <intent-md> [<supervisor-state-json>] —
//   each control path is accepted only as the derived path or its <sid>-<name> basename.
// Outputs: RESULT=BODY|TRANSLATE|MISSING.
// Exit 0 with a result; 1 on usage error, rejected path, missing/invalid env JSON, or render error.

"use strict";
const fs = require("fs");
const path = require("path");

const { resolveControlFile } = require(path.join(__dirname, "lib", "session-control-file"));
const { respond, formatResponse, takeTranslations } = require("../hooks/lib/verbatim-display/translate");

const USAGE =
  "Usage: render-final-report.js --session <session-id> [--translations <json-path>]\n" +
  "       render-final-report.js <session-id> <env-json-path> <outcome-json-path> <intent-md-path> [<supervisor-state-json-path>]\n";

function fail(msg) {
  process.stderr.write(msg);
  process.exit(1);
}

function controlFile(sid, legacy, name) {
  try {
    return resolveControlFile({ sid, legacy, name, forWrite: false });
  } catch (err) {
    return fail(`render-final-report: ${err.message}\n`);
  }
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (_) { return null; }
}

function parseInvocation(argv) {
  if (argv[0] === "--session") {
    if (argv.length !== 2) fail(USAGE);
    const { getWorkflowPlansDir } = require(path.resolve(__dirname, "../hooks/lib/workflow-plans-dir"));
    return { sessionId: argv[1], sessionForm: true, plansDir: getWorkflowPlansDir() };
  }
  const [sessionId, envArg, outcomeArg, intentArg, supervisorArg] = argv;
  if (!envArg) fail(USAGE);
  return { sessionId, envArg, outcomeArg, intentArg, supervisorArg, sessionForm: false };
}

const { argv, translations, valid } = takeTranslations(process.argv.slice(2));
if (!valid) fail(USAGE);
const inv = parseInvocation(argv);
const sessionId = inv.sessionId;
if (!sessionId || !/^[A-Za-z0-9_-]+$/.test(sessionId)) {
  fail(USAGE);
}

const envPath = controlFile(sessionId, inv.envArg, "final-report-env.json");
const outcomePath = inv.sessionForm || inv.outcomeArg ? controlFile(sessionId, inv.outcomeArg, "issue-close-outcome.json") : null;
const supervisorPath = inv.sessionForm || inv.supervisorArg ? controlFile(sessionId, inv.supervisorArg, "supervisor-state.json") : null;

function readEnv() {
  try {
    return JSON.parse(fs.readFileSync(envPath, "utf8"));
  } catch (err) {
    return fail(`render-final-report: cannot read env JSON ${envPath}: ${err.message}\n`);
  }
}

function readOutcome() {
  if (outcomePath === null) return { issues: [] };
  if (fs.existsSync(outcomePath)) return readJson(outcomePath) || { issues: [] };
  if (!inv.sessionForm) fail(`render-final-report: outcome JSON not found: ${outcomePath}\n`);
  return { issues: [] };
}

// #1644 stage 4: getClosesIssues parses intent.md on each call.
function readClosesIssues() {
  let plansDir = inv.sessionForm ? inv.plansDir : null;
  if (inv.intentArg) {
    if (!fs.existsSync(inv.intentArg)) {
      fail(`render-final-report: intent.md not found: ${inv.intentArg}\n`);
    }
    plansDir = path.dirname(inv.intentArg);
  }
  if (plansDir === null) return [];
  const { getClosesIssues } = require(path.resolve(__dirname, "../hooks/workflow-state/session-facts.js"));
  return getClosesIssues(sessionId, { plansDir }).map((e) => (e.repo ? { number: e.number, repo: e.repo } : { number: e.number }));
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

function buildReport() {
  const env = readEnv();
  const outcome = readOutcome();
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
    supervisorState: supervisorPath !== null ? readJson(supervisorPath) : null,
    runTestsNote: readCompletionNote(sessionId),
  });
}

try {
  process.stdout.write(formatResponse(respond(sessionId, "final-report", buildReport, { translations })));
} catch (err) {
  fail(`render-final-report: ${err.message}\n`);
}
