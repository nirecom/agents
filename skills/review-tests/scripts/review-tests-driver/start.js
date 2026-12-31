"use strict";
// The points of the review-tests driver before the first review: start -> [language] -> [judged] -> review.

const fs = require("node:fs");
const F = require("../../../../bin/lib/skill-driver/frame");
const P = require("../../../../bin/lib/skill-driver/planning");
const { toWindowsPath } = require("../../../../hooks/lib/branch-diff");
const { LONG_MS, shownRows, launch } = require("./review");
const { result } = require("./result");

const { step, raw, quoted, linesOf, need, stop, blocked } = F;
const GATE = "skills/review-tests/scripts/gate.js";
const SELECT = "skills/review-tests/scripts/select-staged-files.sh";
const UNSUPPORTED = "JUDGE=unsupported-language ";
const APPEND_VS_NEW = "skills/_shared/test-design/append-vs-new.md";
const TO_JUDGED = '--input <scratchpad file with JSON {"gaps": [<the number of each JUDGE row that is a gap, 1 for the first printed>]}>';

function proceed(c, s) {
  if (!s.report) {
    const r = c.cli(SELECT, []);
    if (r.code === 3) {
      return c.ask("review-tests.manual-files", {
        question: "Could not identify the linked worktree. Re-run /review-tests from the linked worktree, or name the test and source files?",
        options: ["Re-run from the linked worktree", "Name the test and source files"],
      }, [step("Return no sentinel; the review input is built only from a linked worktree."),
        step("When files are named, find the linked worktree that holds them."),
        c.then("start", "", "From the CWD of that worktree, run")]);
    }
    if (r.code !== 0) return c.answer("blocked", quoted(r.err, "STDERR"), { reason: F.whyOf(SELECT, r), hint: "Ask for no manual file and return no sentinel." });
  }
  return launch(c, s) || result(c, s, { last: true });
}

function judgeOr(c, s) {
  if (s.judges.length === 0) return proceed(c, s);
  c.save({ ...s, phase: "judge" });
  return c.answer("judge", [shownRows(s), s.judges.map(raw),
    step("Judge each JUDGE row by its pointer file (RT-1a)."), c.then("judged", TO_JUDGED)]);
}

function start(c) {
  c.save({ phase: "started" });
  if (c.input !== undefined) {
    const file = toWindowsPath(c.input);
    need(fs.existsSync(file) && fs.statSync(file).isFile(), `the fallback report is no file: ${c.input}`);
  }
  const r = c.cli(GATE, ["--session", c.sid], { timeout: LONG_MS });
  const kv = F.parseKv(r.out);
  if (r.code !== 0 || !kv.ACTION) stop(F.whyOf(GATE, r));
  const rows = linesOf(r.out).filter((l) => /^(?:HIGH|ADVISORY|NOTE)=/.test(l));
  const s = {
    worktree: kv.WORKTREE || "", rows, high: rows.filter((l) => l.startsWith("HIGH=")).length,
    judges: linesOf(r.out).filter((l) => l.startsWith("JUDGE=")), gaps: [], report: c.input || "",
    rejects: [], open: [], capped: false, unreviewed: [],
  };
  if (kv.ACTION === "ask_user") {
    c.save({ ...s, phase: "language" });
    return c.ask(kv.ASK_ID, { question: kv.QUESTION, options: kv.OPTIONS_DISPLAY, encoded: true }, [shownRows(s), s.judges.map(raw),
      step(`Show the answer write-tests already got for the same paths and ask only for its confirmation (${APPEND_VS_NEW}).`),
      c.then("language", "--result supported|skip|abort", 'Pass the answer; `skip` is "do not test these paths"')]);
  }
  if (kv.ACTION !== "done") return c.answer("blocked", [], { hint: String(kv.NEXT_HINT || "").replace(/^'|'$/g, ""), reason: String(kv.REASON || F.whyOf(GATE, r)).replace(/^'|'$/g, "") });
  return judgeOr(c, s);
}

// row= holds the query, the verdict and the reason; the reason names the paths no supported language takes.
const pathsOf = (judge) => ((/ \| unsupported-language:([^|]*)/.exec(judge) || [])[1] || "").split(",").map((p) => p.trim()).filter(Boolean);

function language(c) {
  const s = P.load(c, ["language"], "nobody was asked about an unsupported language; begin again at --at start");
  if (c.result === "abort") {
    c.save({ phase: "halted" });
    stop("the user aborted at the paths no supported test language takes");
  }
  const judges = s.judges.filter((l) => !l.startsWith(UNSUPPORTED));
  if (c.result === "supported") return judgeOr(c, { ...s, judges });
  const skipped = new Set(s.judges.filter((l) => l.startsWith(UNSUPPORTED)).flatMap(pathsOf));
  const waived = (l) => /^HIGH=coverage-/.test(l) && skipped.has(l.replace(/^HIGH=\S+ /, "").split(" | ")[0].trim());
  const rows = s.rows.map((l) => (waived(l) ? `NOTE=not tested, by the user's answer: ${l.slice("HIGH=".length)}` : l));
  return judgeOr(c, { ...s, judges, rows, high: rows.filter((l) => l.startsWith("HIGH=")).length });
}

function judged(c) {
  const s = P.load(c, ["judge"], "no JUDGE row awaits a judgment; begin again at --at start");
  const { gaps } = c.json('JSON {"gaps": [<row number>]}');
  need(Array.isArray(gaps) && gaps.every((n) => Number.isInteger(n) && n >= 1 && n <= s.judges.length) && new Set(gaps).size === gaps.length,
    `gaps must be a list of different row numbers from 1 to ${s.judges.length}`);
  return proceed(c, { ...s, gaps: gaps.map((n) => s.judges[n - 1].slice("JUDGE=".length)) });
}

module.exports = { start, language, judged };
