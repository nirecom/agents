"use strict";
// Collector behind `main.js --full-report <file>` (#3085): takes each check's result, hides private
// information, and rewrites the JSON after every check, so a run cut short still leaves what it found.
//   { schema_version, complete, set_hash, checks: [{ name, verdict, messages, unconfirmed }] }
// A check hands rows over as details.report:
//   [{ name, violations: [{ text, hashText? }], notes?: [text], advice?: [text], unconfirmed?: [text] }]
// notes (a checker's own lines, so masked) and advice (this hook's fixed wording) are shown but never
// hashed. A check without rows is read from its messages.

const fs = require("fs");
const path = require("path");
const { toWindowsPath } = require("../lib/branch-diff");
const { setHash } = require("../lib/early-precommit/fingerprint");
const { renameWithRetry } = require("../workflow-state/state-io/rename-retry");
const { createMask } = require("./full-report/mask");

const SCHEMA_VERSION = 1;
const GITLINK_CHECK = "worktree-gitlink-unstage";
const OUTBOUND_CHECK = "outbound-scan";

// A blocklist finding of warn severity confirms instead of blocking, so its kind says so.
const kindOf = (f) => (f.severity === "warn" && f.kind === "blocklist" ? "blocklist-warn" : f.kind);

function outboundViolation(f) {
  const finding = { file: f.file, line: f.line, kind: kindOf(f) };
  return { text: `${f.file}:${f.line}: ${finding.kind}`, finding, hashText: `${f.file}: ${finding.kind} ${f.matched}` };
}

function outboundRow(name, { details, messages }) {
  if (details && details.incomplete) return { name, violations: [], unconfirmed: (messages || []).map((m) => m.text) };
  return { name, violations: ((details && details.findings) || []).map(outboundViolation) };
}

// rowsOf(name, result) — the gitlink check also unstages, and the early run stages everything, so
// its block there says nothing about the commit to come.
function rowsOf(name, result) {
  if (name === GITLINK_CHECK) return [{ name, violations: [] }];
  if (name === OUTBOUND_CHECK) return [outboundRow(name, result)];
  if (result.details && result.details.report) return result.details.report;
  const violated = result.verdict === "block" || result.verdict === "confirm-warn";
  const texts = (result.messages || []).map((m) => m.text).filter((t) => t.trim() !== "");
  return [{ name, violations: violated ? texts.map((text) => ({ text })) : [] }];
}

function createFullReport({ file, cfgDir, env }) {
  const mask = createMask({ cfgDir, env });
  const tmpDir = env.GIT_INDEX_FILE ? path.dirname(toWindowsPath(env.GIT_INDEX_FILE)) : "";
  const items = [];
  const checks = [];

  function write(complete) {
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify({ schema_version: SCHEMA_VERSION, complete, set_hash: setHash(items, tmpDir), checks }));
    renameWithRetry(temp, file);
  }

  // The notice of the early run counts every message but those that start with "Note: ".
  const noteLines = (name, notes) => mask(name, notes.map((text) => ({ text: text.trim() })), "note(s)").map((text) => `Note: ${text}`);

  function push({ name, violations, notes = [], advice = [], unconfirmed = [] }) {
    for (const v of violations) items.push({ name, text: v.hashText || v.text, exact: Boolean(v.hashText) });
    const reasons = unconfirmed.map((text) => ({ text: text.trim() }));
    checks.push({
      name,
      verdict: violations.length > 0 ? "block" : reasons.length > 0 ? "unconfirmed" : "pass",
      messages: [...mask(name, violations, "violation(s)"), ...noteLines(name, notes), ...advice],
      unconfirmed: mask(name, reasons, "reason(s)"),
    });
  }

  write(false);
  return {
    add(name, result) {
      rowsOf(name, result).forEach(push);
      write(false);
    },
    addUnconfirmed(name, reason) {
      push({ name, violations: [], unconfirmed: [reason] });
      write(false);
    },
    finish: () => write(true),
  };
}

module.exports = { createFullReport };
