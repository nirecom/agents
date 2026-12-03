#!/usr/bin/env node
"use strict";
// bin/lib/test-debt-ledger.js — the test debt ledger's only parser and writer (#2488).
// Format v1: the header line, then TAB-separated rows
//   kind node path case state range prs group flaky value
// ordered by (kind,node,path,case). path is the top-level unit path run-all's rar_unit receives.
// CLI: `pins <ledger> <node>` prints path<TAB>case for that node's kind=xfail state=pinned rows;
// a missing header or an invalid row exits 1 with a message naming the ledger on stderr.
// Contract: docs/architecture/claude-code/test-result-contract.md.

const fs = require("node:fs");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");

const HEADER = "# test-debt-ledger v1";
const COLUMNS = ["kind", "node", "path", "case", "state", "range", "prs", "group", "flaky", "value"];
const KINDS = new Set(["xfail", "heavy", "long"]);
const STATES = new Set(["pinned", "flaky"]);

function parse(text) {
  const raw = String(text);
  const lines = (raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw).split(/\r?\n/);
  if (lines[0] !== HEADER) throw new Error(`test debt ledger: first line is not "${HEADER}"`);
  const entries = [];
  for (let i = 1; i < lines.length; i++) {
    if (lines[i] === "") continue;
    const cols = lines[i].split("\t");
    if (cols.length !== COLUMNS.length) {
      throw new Error(`test debt ledger: line ${i + 1} has ${cols.length} columns, want ${COLUMNS.length}`);
    }
    const e = {};
    COLUMNS.forEach((c, k) => { e[c] = cols[k]; });
    entries.push(e);
  }
  return entries;
}

const DRIVE = "[A-Za-z]:";
const TOKEN_START = "(?:^|[\\s\"'=(:])";
const CASE_DRIVE_RE = new RegExp(`${TOKEN_START}${DRIVE}[\\\\/]`);
const CASE_POSIX_RE = new RegExp(`${TOKEN_START}/[^\\s/]`);

function pathError(p) {
  if (p === "") return "empty path";
  if (/^[\\/]/.test(p) || new RegExp(`^${DRIVE}`).test(p)) return `absolute path ${p}`;
  if (p.split(/[\\/]/).includes("..")) return `path with .. ${p}`;
  return null;
}

// caseError(c) — null for an acceptable case column; the ledger is published, so the message never echoes c.
function caseError(c) {
  if ([...c].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return "control char in case";
  if (CASE_DRIVE_RE.test(c) || CASE_POSIX_RE.test(c)) return "absolute path in case";
  return null;
}

// validate(entries) — {ok, errors}; errors name the row (1-based, after the header).
function validate(entries) {
  const errors = [];
  entries.forEach((e, i) => {
    const at = `row ${i + 1}`;
    for (const c of COLUMNS) {
      if (typeof e[c] !== "string" || e[c] === "" || /[\t\r\n]/.test(e[c])) errors.push(`${at}: bad ${c}`);
    }
    if (!KINDS.has(e.kind)) errors.push(`${at}: unknown kind ${e.kind}`);
    if (!STATES.has(e.state)) errors.push(`${at}: unknown state ${e.state}`);
    const pe = pathError(String(e.path ?? ""));
    if (pe) errors.push(`${at}: ${pe}`);
    const ce = caseError(String(e.case ?? ""));
    if (ce) errors.push(`${at}: ${ce}`);
  });
  return { ok: errors.length === 0, errors };
}

function compareKey(a, b) {
  for (const c of ["kind", "node", "path", "case"]) {
    if (a[c] < b[c]) return -1;
    if (a[c] > b[c]) return 1;
  }
  return 0;
}

function serialize(entries) {
  const rows = [...entries].sort(compareKey).map((e) => COLUMNS.map((c) => e[c]).join("\t"));
  return [HEADER, ...rows].join("\n") + "\n";
}

function pinsFor(entries, node) {
  return entries.filter((e) => e.kind === "xfail" && e.state === "pinned" && e.node === node);
}

function main(argv) {
  const [cmd, file, node] = argv;
  if (cmd !== "pins" || !file || !node) {
    process.stderr.write("usage: test-debt-ledger.js pins <ledger> <node>\n");
    return 2;
  }
  let entries;
  try {
    entries = parse(fs.readFileSync(toWindowsPath(file), "utf8"));
  } catch (e) {
    process.stderr.write(`test debt ledger ${file}: ${e.message}\n`);
    return 1;
  }
  const v = validate(entries);
  if (!v.ok) {
    process.stderr.write(`test debt ledger ${file}: ${v.errors.join("; ")}\n`);
    return 1;
  }
  process.stdout.write(pinsFor(entries, node).map((e) => `${e.path}\t${e.case}\n`).join(""));
  return 0;
}

module.exports = { HEADER, COLUMNS, parse, validate, caseError, serialize, pinsFor };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
