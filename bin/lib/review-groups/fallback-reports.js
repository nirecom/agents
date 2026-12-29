"use strict";
// bin/lib/review-groups/fallback-reports.js — what the saved report of one fallback reviewer says (#3373). A valid
// report settles its files; an invalid one may still carry readable findings, which are kept.
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { CliError, readText } = require("./cli");
const { splitDelta, parseConcern } = require("./merge-concerns");
const { ROOT, slashed, isTestReview } = require("./fallback-run");
const { declaredUnread } = require("../review-baseline/served");
const { toWindowsPath } = require("../review-baseline/git");

const DETECT = `${slashed(ROOT)}/bin/lib/codex-review-loop/detect-input-error.sh`;
const FINDING = /^C?\d+\.\s+\[(HIGH|MEDIUM|LOW)\]\s*(\S.*)$/;
const UNUSABLE = { isValid: false, isUsable: false, declared: [], read: [] };

const cleanPath = (text) => text.trim().replaceAll("\\", "/");
const linesOf = (text) => text.split(/\r?\n/);
const declaredIn = (text) => declaredUnread(text).map(cleanPath);

function boundaryIn(lines) {
  const [, version = null] = lines.map((line) => /^BOUNDARY_VERSION:\s*(\S+)\s*$/.exec(line)).find(Boolean) || [];
  return version;
}

function hasInputError(file) {
  const r = spawnSync("bash", [DETECT, slashed(file)], { encoding: "utf8", windowsHide: true });
  if (r.status !== 0 && r.status !== 4) throw new CliError(1, `detect-input-error.sh failed on ${file}: ${r.error || r.stderr}`);
  return r.status === 4;
}

function readScan(text) {
  const lines = linesOf(text).filter((line) => !line.startsWith("UNREVIEWED: "));
  const { body, section } = splitDelta(lines);
  const [, status] = body.map((line) => /^status:\s*(\w+)\s*$/.exec(line)).find(Boolean) || [];
  if (status !== "complete" && status !== "partial") return UNUSABLE;
  const rows = (section || []).filter((line) => line.trim() !== "");
  const concerns = rows.map(parseConcern).filter(Boolean);
  const kept = rows.filter((line) => line.trim().startsWith("[NOT-CONCERN]"));
  const isWhole = rows.length > 0 && rows.every((line) => line.trim() === "(none)" || kept.includes(line) || parseConcern(line));
  const isValid = status === "complete" && isWhole;
  return {
    isValid,
    isUsable: isValid || concerns.length + kept.length > 0,
    concerns, kept,
    boundary: boundaryIn(lines),
    body: isValid ? body.filter((line) => !/^(?:status:|BOUNDARY_VERSION:|## Boundary Version\s*$)/.test(line)) : [],
    declared: declaredIn(text),
    read: [],
  };
}

function reviewBlock(text) {
  const lines = linesOf(text);
  const begin = lines.findIndex((line) => /^<!--\s*begin-codex-output/.test(line));
  const end = lines.findIndex((line, i) => i > begin && /^<!--\s*end-codex-output/.test(line));
  return begin < 0 || end < 0 ? null : lines.slice(begin + 1, end).filter((line) => line.trim() !== "");
}

// readReview(text) — findings as "[SEV] text", answers as Map(id -> line), every other line as prose.
function readReview(text) {
  const block = reviewBlock(text);
  const [, verdict, reason] = /^(APPROVED|NEEDS_REVISION)(?=\s|$)(.*)$/.exec((block || [])[0] || "") || [];
  if (!verdict) return UNUSABLE;
  const findings = [];
  const answers = new Map();
  const prose = reason.trim() === "" ? [] : [reason.trim()];
  let torn = 0;
  for (const line of block.slice(1)) {
    const finding = FINDING.exec(line);
    const answer = /^(C\d+):\s*(?:resolved|unresolved)(?=\W|$)/.exec(line);
    if (finding) findings.push(`[${finding[1]}] ${finding[2].trimEnd()}`);
    else if (answer) answers.set(answer[1], line.trimEnd());
    else if (/^(?:C?\d+\.\s|C\d+:|(?:[-*]\s+)?\[(?:HIGH|MEDIUM|LOW)\])/.test(line)) torn += 1;
    else if (!/^(?:READ|UNREVIEWED): /.test(line)) prose.push(line);
  }
  const isOpen = findings.length > 0 || Array.from(answers.values()).some((line) => !isResolved(line));
  const isValid = torn === 0 && (verdict === "APPROVED" || isOpen);
  return {
    isValid,
    isUsable: isValid || (torn > 0 && (findings.length > 0 || answers.size > 0)),
    verdict: torn > 0 ? "NEEDS_REVISION" : verdict,
    findings, answers,
    prose: isValid ? prose : [],
    boundary: boundaryIn(linesOf(text)),
    declared: declaredIn(text),
    read: Array.from(text.matchAll(/^READ: (.+)$/gm), (m) => cleanPath(m[1])),
  };
}

const isResolved = (line) => /^C\d+:\s*resolved(?=\W|$)/.test(line);

function readReport(run, file) {
  if (!fs.existsSync(toWindowsPath(file)) || hasInputError(file)) return UNUSABLE;
  const text = readText(file, 1);
  return isTestReview(run) ? readReview(text) : readScan(text);
}

module.exports = { readReport, readScan, readReview, isResolved };
