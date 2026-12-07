"use strict";
// bin/lib/jev-replay/inputs.js — the replay inputs (#2985 D5): the v2 decisions of the decision
// log (every generation, duplicates and superseded tickets left out), the plans-dir Jev input of
// each one checked byte-for-byte against the recorded sha256, and the D1 judgment header lines
// inserted after `stage:` by the production judgmentHeaderLines. Reads only; writes nothing.

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..", "..", "..");
const { judgmentHeaderLines, jevInputPath } = require(path.join(REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js"));
const { decisionLogPath } = require(path.join(REPO, "hooks", "lib", "jev", "decision-record.js"));
const { readLog } = require(path.join(REPO, "bin", "lib", "jev-report-aggregate.js"));
const { routeByVersion, selectV2Decisions } = require(path.join(REPO, "bin", "lib", "jev-report-aggregate", "select.js"));

const STAGE_LINE_RE = /^stage: [^\n]*\n/;
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// verifyInput(file, sha) -> {ok, reason: null | "missing" | "sha256-mismatch"}, over raw bytes.
function verifyInput(file, sha) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch (_e) { return { ok: false, reason: "missing" }; }
  return sha256(bytes) === sha ? { ok: true, reason: null } : { ok: false, reason: "sha256-mismatch" };
}

// The header: the lines before the first blank line.
function headerLinesOf(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n");
  const end = lines.indexOf("");
  return end < 0 ? lines : lines.slice(0, end);
}

function hasPointLine(text) {
  return headerLinesOf(text).some((l) => l.startsWith("point:"));
}

// The text with judgmentHeaderLines(point, target) right after its leading `stage:` line.
function insertHeaderLines(text, point, target) {
  const m = STAGE_LINE_RE.exec(String(text));
  if (!m) throw new Error("no leading stage: line");
  if (hasPointLine(text)) throw new Error("the header already has a point: line");
  const lines = judgmentHeaderLines(point, target);
  if (lines.length === 0) return text;
  return m[0] + lines.join("\n") + "\n" + text.slice(m[0].length);
}

// The v2 decision records of the log (every generation), as jev-report selects them.
function loadDecisions(logPath) {
  const log = readLog(logPath || decisionLogPath());
  const { v2 } = routeByVersion(log.records);
  const decisions = selectV2Decisions(v2).decisions
    .filter((r) => typeof r.ticket === "string" && r.ticket !== "" && typeof r.session_id === "string");
  return { decisions, broken: log.broken, unreadable: log.unreadable };
}

const inputSha = (r) => (r && r.input && typeof r.input.sha256 === "string" ? r.input.sha256 : null);

// checkDecision(r) -> {ok, reason, file, text, sha256}: the recorded input, verified.
function checkDecision(r) {
  let file;
  try { file = jevInputPath(r.session_id, r.ticket); } catch (_e) { return { ok: false, reason: "missing" }; }
  const sha = inputSha(r);
  if (!sha) return { ok: false, reason: "missing", file };
  const v = verifyInput(file, sha);
  if (!v.ok) return { ok: false, reason: v.reason, file };
  return { ok: true, reason: null, file, text: fs.readFileSync(file, "utf8"), sha256: sha };
}

// collectInputs(decisions, keep) -> {usable: [{decision, file, text, sha256}], counts, tickets}:
// the decisions keep() accepts, split into usable inputs and the ones counted and left out.
// One input per sha256: a second decision on the same bytes is the same replay input.
function collectInputs(decisions, keep) {
  const usable = [];
  const seen = new Set();
  const tickets = { "sha256-mismatch": [], missing: [] };
  for (const r of decisions) {
    if (!keep(r)) continue;
    const c = checkDecision(r);
    if (!c.ok) { tickets[c.reason].push(r.ticket); continue; }
    if (seen.has(c.sha256)) continue;
    seen.add(c.sha256);
    usable.push({ decision: r, file: c.file, text: c.text, sha256: c.sha256 });
  }
  return { usable, counts: { sha256_mismatch: tickets["sha256-mismatch"].length, missing: tickets.missing.length }, tickets };
}

module.exports = {
  sha256, verifyInput, headerLinesOf, hasPointLine, insertHeaderLines, loadDecisions, checkDecision, collectInputs,
};
