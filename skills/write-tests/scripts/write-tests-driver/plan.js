"use strict";
// Up to the launch of the test-writer: the facts, the destination of each case group, the approval and the model.

const F = require("../../../../bin/lib/skill-driver/frame");
const { constraintLines } = require("../../../../bin/lib/skill-driver/write-constraints");
const { ALLOWED_MODEL_ALIASES } = require("../../../../hooks/lib/role-model");
const { controlPath } = require("../../../../hooks/workflow-state/state-io/control-dir");
const { FINDER, MAX_QUERIES, READING, unsupportedPaths, languageQuestion, languageHint } = require("../../../../bin/lib/procedure-steps/append-vs-new");

const { step, cont, tool, line, quoted, parseKv, whyOf, need, stop, isText, isObject, oneLine } = F;
const FACTS = "bin/workflow/read-session-facts";
const COVERAGE = "bin/test-language-coverage";
const FINDER_TIMEOUT_MS = 590000;
const VERDICTS = ["append", "split-then-append", "new"];
const TO_DESTINATIONS = '--input <scratchpad file: {"groups": [{"sources": [source path, ...], "add_lines": estimated lines}, ...]}, one entry per case group>';

function readFacts(c) {
  const r = c.cli(FACTS, ["--session", c.sid]);
  const kv = parseKv(r.out);
  if (r.code !== 0) stop(whyOf(FACTS, r));
  if (!kv.PLANS_DIR || kv.PLANS_DIR === "NONE") stop("the plans directory is not resolved; report it with /supervisor-report and build no path from it");
  return kv;
}

function start(c) {
  const facts = readFacts(c);
  const r = c.cli(COVERAGE, ["--branch"]);
  if (r.code !== 0) stop(whyOf(COVERAGE, r));
  const changed = F.linesOf(r.out).map((l) => l.split("\t")[0]);
  c.save({ phase: "plan", changed, answered: {} });
  return c.answer("judge", [
    line("PLANS_DIR", facts.PLANS_DIR),
    facts.REENTRY_REMAINING_write_tests === "1" && [line("REENTRY_REMAINING_write_tests", "1"),
      step("This is a re-run: first sweep the tests for every defect of its kind.")],
    quoted(r.out, "CHANGED"),
    step("Plan the cases by WT-1 to WT-4, in case groups; the sources of a group are every CHANGED path equal to or under one of its case targets."),
    step("A case target without such a path (code not written yet) is a source itself; for a directory target also try the directory itself as a group."),
    c.then("destinations", TO_DESTINATIONS),
    c.then("not-needed", '--input <scratchpad file: {"reason": why}>', "Only when this change needs no test at all, run"),
  ]);
}

function groupsOf(c) {
  const { groups } = c.json(`{"groups": [{"sources": [...], "add_lines": n}]}`);
  need(Array.isArray(groups) && groups.length > 0, "groups must be a non-empty list");
  for (const g of groups) {
    need(isObject(g) && Array.isArray(g.sources) && g.sources.length > 0 && g.sources.every(isText), "each group needs a non-empty list of sources");
    need(Number.isInteger(g.add_lines) && g.add_lines >= 0, "add_lines must be a non-negative integer");
    need(g.sources.every((p) => !/[,\r\n]/.test(p)), "a source path with a comma or a line break cannot be queried");
  }
  return groups.map((g) => ({ sources: g.sources, addLines: g.add_lines }));
}

function find(c, addLines, queries) {
  const r = c.cli(FINDER, ["--with-language", "--with-time", "--add-lines", addLines, ...queries.flatMap((q) => ["--sources", q.join(",")])], { timeout: FINDER_TIMEOUT_MS });
  if (r.code !== 0) stop(whyOf(FINDER, r));
  const rows = F.linesOf(r.out).filter((l) => !l.startsWith("query\tverdict\t"));
  if (rows.length !== queries.length) stop(`${FINDER} answered ${rows.length} of ${queries.length} queries: ${oneLine(r.err)}`);
  return rows;
}

// rowsOf(c, groups) -> one row per group, in the order of the groups; groups of one length share a call.
function rowsOf(c, groups) {
  const rows = new Array(groups.length);
  for (const n of new Set(groups.map((g) => g.addLines))) {
    const same = groups.map((g, i) => i).filter((i) => groups[i].addLines === n);
    for (let at = 0; at < same.length; at += MAX_QUERIES) {
      const part = same.slice(at, at + MAX_QUERIES);
      find(c, n, part.map((i) => groups[i].sources)).forEach((row, k) => { rows[part[k]] = row; });
    }
  }
  return rows;
}

function destinationOf(row, sources) {
  const [, verdict, reason, target, , , , , languages, shapes] = row.split("\t").map(oneLine);
  if (!VERDICTS.includes(verdict) || (verdict !== "new" && (!target || target === "-"))) stop(`${FINDER} gave no usable destination: ${oneLine(row)}`);
  return [verdict, verdict !== "new" && target, `reason=${reason}`, `sources=${sources.join(",")}`, languages && `languages=${languages}`, shapes && `shapes=${shapes}`]
    .filter(Boolean).join(" ");
}

const under = (file, dir) => file === dir || file.startsWith(`${dir.replace(/\/+$/, "")}/`);

function destinations(c) {
  const s = c.load();
  const asked = groupsOf(c);
  // An answered path is not queried again, or the finder would stop at it each time.
  const groups = asked.map((g) => ({ ...g, sources: g.sources.filter((p) => !s.answered[p]) })).filter((g) => g.sources.length > 0);
  const rows = rowsOf(c, groups);
  const paths = unsupportedPaths(rows);
  if (paths.length > 0) {
    c.save({ ...s, phase: "language", paths });
    return c.ask("write-tests.unsupported-language", languageQuestion(paths),
      [c.then("language", "--result supported|skip|abort", "Decide no destination before the answer; then run")], languageHint());
  }
  const facts = readFacts(c);
  const covered = asked.flatMap((g) => g.sources);
  const level = facts.COMPLEXITY_LEVEL_write_tests;
  const stored = level && level !== "NONE" && ALLOWED_MODEL_ALIASES.includes(facts.COMPLEXITY_MODEL_write_tests);
  const next = {
    ...s, phase: "approve", destinations: rows.map((r, i) => destinationOf(r, groups[i].sources)),
    untested: s.changed.filter((p) => !covered.some((d) => under(p, d))),
    model: stored ? facts.COMPLEXITY_MODEL_write_tests : null, signals: stored ? facts.COMPLEXITY_SIGNALS || "none" : null,
  };
  c.save(next);
  if (facts.GATE_CONFIRM_TESTS === "OFF") return launchOrJudge(c, next);
  return c.ask("write-tests.case-plan-approve", { question: "Write these planned test cases to these destinations?", options: ["Approve", "Revise the case plan"] },
    [shown(next), step("Before asking, show the planned cases with their DESTINATION, and each UNTESTED path as left untested."),
      c.then("approve", "--result approved|revise")]);
}

const shown = (s) => [s.destinations.map((d) => line("DESTINATION", d)), Object.entries(s.answered).map(([p, a]) => line("ANSWERED", `${a} ${p}`)),
  s.untested.map((p) => line("UNTESTED", p))];

const again = (c, first) => c.answer("judge", [step(first), c.then("destinations", TO_DESTINATIONS)]);

function language(c) {
  const s = c.load();
  need(s.phase === "language", "no path waits for a test language; begin again at --at start");
  const paths = s.paths.join(", ");
  if (c.result === "abort") stop(`the user aborted at the untestable paths: ${paths}`);
  c.save({ ...s, phase: "plan", answered: { ...s.answered, ...Object.fromEntries(s.paths.map((p) => [p, c.result])) } });
  return again(c, c.result === "skip"
    ? `Leave ${paths} untested: take them out of the groups and of \`# Tests:\`, and record the paths and the answer in the case plan.`
    : `Keep ${paths} in the groups and in \`# Tests:\`, and record the language the user chose; a group of only such paths goes to a new top-level file in it.`);
}

function approve(c) {
  const s = c.load();
  need(s.phase === "approve", "no case plan waits for an approval; begin again at --at start");
  if (c.result === "approved") return launchOrJudge(c, s);
  c.save({ ...s, phase: "plan" });
  return again(c, "Revise the case plan by the user's change request.");
}

function launchOrJudge(c, s) {
  if (s.model) return launch(c, s);
  c.save({ ...s, phase: "model" });
  return c.answer("judge", [line("JUDGE_POINT", "complexity-judge"),
    step("Follow skills/_shared/jev-two-stage-judge.md with point=complexity-judge stage=write-tests; never judge the level inline."),
    c.then("model", "--result <its model= alias>")]);
}

function launch(c, s, before = []) {
  c.save({ ...s, phase: "written" });
  return c.answer("launch-test-writer", [
    line("MODEL", s.model), line("SIGNALS", s.signals), shown(s), before,
    step(`Show "Model selected: **${s.model}** (signals: ${s.signals})" as text.`),
    READING.map(step), constraintLines(),
    step("Launch the test-writer by WT-7 with `model:` = MODEL, `task_complexity_signals` = SIGNALS and one `test_destinations` entry per DESTINATION."),
    c.then("gate", "", "When it has ended, run"),
  ]);
}

function model(c) {
  const s = c.load();
  need(s.phase === "model", "no complexity judgment is awaited; begin again at --at start");
  const signals = "the SIGNALS_CSV of the judgment, or none";
  return launch(c, { ...s, model: c.result, signals }, [cont(tool("bin/workflow/handoff-append", {
    "--session": c.sid, "--class": "D", "--step": "write_tests", "--key": "write-tests:model-fallback", "--origin": "procedure-point",
    "--summary": `no complexity evaluation was stored, so the level was judged at the launch: ${c.result}`, "--pointer": controlPath(c.sid, "write-tests-signals.txt").replace(/\\/g, "/"),
  }))]);
}

module.exports = { start, destinations, language, approve, model, launch };
