"use strict";
// hooks/lib/finding-approval/issued.js — the issued records: one JSONL row per dialog payload a script
// printed (`<state dir>/<sid>.finding-filing-issued`). Format: docs/architecture/claude-code/filing-approval.md.

const fs = require("fs");
const path = require("path");
const { alive } = require("./keys");

const ISSUED_KIND = "finding-filing-issued";
const ISSUED_KEEP = 8;

const normalizeText = (text) => String(text == null ? "" : text).trim().replace(/\s+/g, " ");

function issuedPathFor(sid) {
  const { getSessionStateDir } = require("../../workflow-state/state-io/state-root");
  return path.join(getSessionStateDir(sid), `${sid}.${ISSUED_KIND}`);
}

// Throws when the row cannot be written: a payload without its record must not be printed.
function appendIssued(sid, entry) {
  const file = issuedPathFor(sid);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = { ...entry, at: entry.at || new Date().toISOString() };
  fs.appendFileSync(file, `\n${JSON.stringify(row)}`, { mode: 0o600 });
}

function parseRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const row = JSON.parse(line);
      if (row && typeof row === "object" && !Array.isArray(row)) rows.push(row);
    } catch (_e) { /* a cut line is not a row */ }
  }
  return rows;
}

const isIssued = (r) => typeof r.dialog_id === "string" && Array.isArray(r.questions) && Array.isArray(r.approvals);

// readIssued(sid, nowMs) -> live rows, newest first. A read error other than ENOENT throws.
function readIssued(sid, nowMs) {
  let text;
  try {
    text = fs.readFileSync(issuedPathFor(sid), "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return [];
    throw e;
  }
  return parseRows(text).filter((r) => isIssued(r) && alive(r.at, nowMs)).reverse().slice(0, ISSUED_KEEP);
}

module.exports = { ISSUED_KIND, normalizeText, issuedPathFor, appendIssued, readIssued, parseRows };
