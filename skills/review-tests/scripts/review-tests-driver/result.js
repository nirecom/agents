"use strict";
// How the review-tests driver ends a review: another round for unreviewed files, or the one sentinel line that
// the main conversation runs. The skill runs in a fork, so the line is only ever handed over.

const fs = require("node:fs");
const path = require("node:path");
const F = require("../../../../bin/lib/skill-driver/frame");
const { getSessionControlDir } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");
const { FORMAT, draftPath, shownRows, launch } = require("./review");

const { step, raw, line, quoted, blocked } = F;
const FINGERPRINT = "bin/compute-review-scope-fingerprint.js";
const GLOSSARY = "bin/check-glossary-drift";
const CAP = 2;
const BLOCKING = "blocking: /write-code stays blocked until the gaps are addressed and /review-tests is re-run";

const read = (file) => {
  try {
    return fs.readFileSync(toWindowsPath(file), "utf8");
  } catch {
    return "";
  }
};
const control = (c, name) => read(path.join(getSessionControlDir(c.sid), `${FORMAT}-${name}.txt`)).trim();

// An approved round is closed in last-round; a round that goes on is still the round number.
function roundLeft(c, rc) {
  const n = parseInt((rc === 1 ? "" : control(c, "last-round")) || control(c, "round-number"), 10);
  return Number.isInteger(n) && n < CAP;
}

function sendable(c, paths) {
  const withheld = new Set(read(draftPath(c)).split(/\r?\n/).map((l) => (/^- (.+?) \(withheld\b/.exec(l) || [])[1]).filter(Boolean));
  return paths.filter((p) => !withheld.has(p));
}

function fingerprint(c, s) {
  const r = c.cli(FINGERPRINT, [s.worktree]);
  const value = r.out.trim();
  if (r.code !== 0 || !/^[0-9a-f]{16}$/.test(value)) blocked(F.whyOf(FINGERPRINT, r));
  return value;
}

// The completion of review_tests is refused without a glossary record that has no open finding, whichever sentinel asks for it.
function glossaryOpen(c) {
  const r = c.cli(GLOSSARY, ["--session", c.sid, "--step", "review_tests", "--record"]);
  if (r.code === 0) return null;
  return c.answer("blocked", [quoted(`${r.out}\n${r.err}`, "GLOSSARY"),
    r.code === 1 ? step("Fix each finding, or add its term to the intent glossary, per skills/_shared/glossary-drift-check.md; an edited test is reviewed again from --at start.") : step("Remove the cause that the output names."),
    c.then("report", "", "When no test was edited, run")],
  { reason: F.whyOf(GLOSSARY, r), hint: "Return no sentinel: the step cannot complete while the glossary check is open." });
}

function record(c, text) {
  c.cli("bin/workflow/handoff-append", ["--session", c.sid, "--class", "E", "--step", "review_tests", "--key", "review-tests:sentinel",
    "--summary", text, "--pointer", path.join(getSessionControlDir(c.sid), `${FORMAT}-unresolved-concerns.json`).replace(/\\/g, "/"), "--origin", "procedure-point"]);
}

// result(c, s, {rc, last}) -> the result of the review. last: no further round is due, whatever is unreviewed.
function result(c, s, { rc = 0, last = false } = {}) {
  const found = s.high + s.gaps.length + s.open.length;
  const warnings = s.capped ? Math.max(1, found) : found;
  if (!last && warnings === 0 && sendable(c, s.unreviewed).length > 0 && roundLeft(c, rc)) {
    const next = { ...s, report: "", unreviewed: [], past: [...(s.past || []), ...s.rejects], rejects: [] };
    return launch(c, next) || result(c, s, { last: true });
  }
  c.save({ ...s, phase: "triaged", rc });
  const held = glossaryOpen(c);
  if (held) return held;
  const fp = fingerprint(c, s);
  const rejects = [...(s.past || []), ...s.rejects];
  const [name, text] = warnings === 0 ? ["WORKFLOW_REVIEW_TESTS_COMPLETE", `fingerprint=${fp}`]
    : ["WORKFLOW_REVIEW_TESTS_WARNINGS", `fingerprint=${fp} warnings=${warnings} — ${BLOCKING}`];
  record(c, `${name.replace("WORKFLOW_REVIEW_TESTS_", "")} fingerprint=${fp} warnings=${warnings}`);
  c.save({ ...s, phase: "done", rc });
  return c.answer("done", [
    shownRows(s), s.gaps.map((g) => raw(`GAP: ${g}`)), s.open.map((id) => raw(`OPEN: ${id}`)),
    rejects.map((r) => raw(`REJECTED: ${r.id}: ${r.reason}`)), s.unreviewed.length > 0 && line("UNREVIEWED", s.unreviewed.join(", ")),
    warnings > 0 && step("Present each gap (HIGH, GAP and OPEN) with a suggested test case."),
    warnings > 0 && found === 0 && step("Report that the review ended unconverged, though no gap is left after the triage."),
    rejects.length > 0 && step("List each REJECTED concern beside the decision or unmet condition cited against it."),
    s.unreviewed.length > 0 && step("Report the UNREVIEWED paths; the gate holds them until they are reviewed or accepted."),
    step("End the final report with the line below as its last line, unchanged; never run it in this fork."),
    raw(`RUN-IN-MAIN (one standalone Bash call, then next-step): ${F.sentinel(name, text)}`),
  ]);
}

module.exports = { control, result };
