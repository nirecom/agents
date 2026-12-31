"use strict";
// What starts a review for the review-tests driver: the assembled input, then the printed wrapper command.
// The state between the points: {phase, worktree, rows, high, judges, gaps, report, rejects, open, capped, unreviewed}.
//   rows   the HIGH= / ADVISORY= / NOTE= lines of the gate; high: how many of them count as a gap
//   gaps   the JUDGE= rows judged a gap; open: the concern ids that count as one; past: the rejects of an earlier round

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const P = require("../../../../bin/lib/skill-driver/planning");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");

const { step, run, line, raw, quoted, blocked } = F;
const FORMAT = "test-review";
const WRAPPER = "skills/review-tests/scripts/run-codex-review-loop.sh";
const FALLBACK = "skills/review-tests/scripts/run-fallback-review.sh";
const ASSEMBLE = "bin/assemble-test-review-input.js";
const LONG_MS = 600000;
const ACCEPT_EXIT = "Report the WARNINGS_ACCEPTED exit of `## Rules`.";

const draftPath = (c) => `${c.plansDir}/${c.sid}-test-review.md`;
const shownRows = (s) => s.rows.map(raw);

function reviewStep(c, s, head = []) {
  c.save({ ...s, phase: "review" });
  const cmd = s.report ? P.wrapperCommand(c, FALLBACK, s.report) : P.wrapperCommand(c, WRAPPER);
  return c.answer("run", [head, shownRows(s), run(cmd),
    c.then("exit", "--result <the exit code> --input <scratchpad file with the REVIEW_LOOP_ lines of its stdout>", "Whatever its exit code, run")]);
}

// The input of codex names the gate rows judged a gap; the settled HIGH rows never go into it.
function addGaps(c, gaps) {
  if (gaps.length === 0) return;
  try {
    fs.appendFileSync(toWindowsPath(draftPath(c)), `\n## Gate rows judged a gap (already counted; raise no concern for them)\n\n${gaps.map((g) => `- ${g}`).join("\n")}\n`);
  } catch (e) {
    blocked(`the judged rows cannot be added to the review input: ${e.message}`);
  }
}

function assembleFailed(c, r) {
  const steps = {
    11: [step("Report the downstream reset that the stderr names.")],
    22: [step("Stage the listed test paths."), c.then("start", "", "Then begin again:"), step(`When they cannot be staged: ${ACCEPT_EXIT}`)],
  };
  const body = steps[r.code] || ([20, 21, 23].includes(r.code) ? [step(ACCEPT_EXIT)] : []);
  return c.answer("blocked", [quoted(r.err, "STDERR"), body], { reason: F.whyOf(ASSEMBLE, r), hint: "No review runs and no sentinel is returned." });
}

// launch(c, s) -> the answer that starts the review, or null when the scope is unchanged and none is due.
function launch(c, s) {
  if (s.report) return reviewStep(c, s);
  c.save({ ...s, phase: "assembling" });
  const r = c.cli(ASSEMBLE, ["--session", c.sid, "--worktree", s.worktree, "--output", draftPath(c)], { timeout: LONG_MS });
  if (r.code !== 0) return assembleFailed(c, r);
  const { SCOPE, REASON } = F.parseKv(r.out);
  if (SCOPE === "unchanged") return null;
  if (SCOPE !== "full" && SCOPE !== "delta") blocked(`${ASSEMBLE} printed no known SCOPE: ${F.oneLine(r.out) || "no output"}`);
  addGaps(c, s.gaps);
  return reviewStep(c, s, [line("SCOPE", SCOPE), line("SCOPE_REASON", REASON), step("Show the user SCOPE and SCOPE_REASON in one line.")]);
}

module.exports = { FORMAT, FALLBACK, LONG_MS, ACCEPT_EXIT, draftPath, shownRows, launch };
