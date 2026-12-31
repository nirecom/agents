"use strict";
// The two-stage Jev judge (#3331): start -> queried -> [answered] -> finalized -> [failsafe].
const { step, run, line, relay, tool, parseKv, need, isObject, isText } = require("./lib/core");

const JUDGE = "bin/workflow/jev-judge";
const POINTS = ["complexity-judge", "outline-skip", "detail-skip"];
const EXIT = { results: /^\d{1,3}$/, resultNote: "its exit code" };
const SUPERSEDED = "Run /supervisor-report with REASON=complexity-superseded, then run next-step and follow it; when the step is still current, begin again at --at start. Write no file, record or derive nothing.";

const finalize = (c, s, retried) => {
  c.save({ ...s, retried });
  return c.go("finalized", [run(tool(JUDGE, "finalize", { "--session": c.sid, "--ticket": s.ticket }))], retried ? "This is the one re-run." : "");
};
const failsafe = (c, s, why) => {
  c.save({ ...s, failed: true });
  return c.go("failsafe", [step(`Run /supervisor-report with a REASON: ${why}.`),
    run(tool(JUDGE, "failsafe", { "--session": c.sid, "--point": s.point, "--stage": s.stage, "--ticket": s.ticket || "-" }))]);
};
const derive = (s, signals) => run(tool("bin/workflow/derive-complexity-level", { "--stage": s.stage.replace(/-/g, "_") }).concat(` --signals "${signals}"`));

// settled(c, s, kv, body): SETTLE=ok or superseded of a complexity judgment.
function settled(c, s, kv, body) {
  if (kv.SETTLE === "superseded") return c.halt("stop", "the complexity judgment was superseded", body, SUPERSEDED);
  need(kv.SETTLE === "ok" && kv.SIGNALS_CSV !== undefined, "the output has no SETTLE=ok with SIGNALS_CSV");
  need(/^[A-Za-z0-9_.,-]*$/.test(kv.SIGNALS_CSV), "SIGNALS_CSV holds more than signal names");
  if (s.stage !== "complexity") return c.done([...body, derive(s, kv.SIGNALS_CSV), step("Use its `model=`.")]);
  return c.done([...body, run(tool("bin/workflow/record-complexity-evaluation", { "--session": c.sid }).concat(` --signals "${kv.SIGNALS_CSV}"`))]);
}

module.exports = { points: {
  start: {
    input: "json", inputNote: `JSON {"point": "${POINTS.join("|")}", "stage"}`,
    run(c) {
      const i = c.input;
      need(isObject(i) && POINTS.includes(i.point), `the input needs point: ${POINTS.join(", ")}`);
      need(typeof i.stage === "string" && /^[a-z][a-z-]*$/.test(i.stage), "the input needs stage");
      c.save({ point: i.point, stage: i.stage });
      return c.go("queried", [run(tool(JUDGE, "query", { "--session": c.sid, "--point": i.point, "--stage": i.stage }))], "Run it with the working worktree as cwd.");
    },
  },
  queried: {
    ...EXIT, input: "text", inputNote: "its stdout, empty or not",
    run(c) {
      const s = c.load();
      const kv = parseKv(c.input);
      if (c.result !== "0") return failsafe(c, { ...s, ticket: "-" }, `jev-judge query exit ${c.result}`);
      need(kv.TICKET, "the output of query has no TICKET");
      const next = { ...s, ticket: kv.TICKET };
      if (kv.RESULT === "final") return finalize(c, next, false);
      need(kv.RESULT === "need-subagent", `query printed RESULT=${kv.RESULT || ""}`);
      for (const k of ["SUBAGENT", "JEV_INPUT_FILE", "ANSWER_FILE", "SOURCES_DIR"]) need(isText(kv[k]), `the output of query has no ${k}`);
      c.save(next);
      return c.go("answered", [...["SUBAGENT", "JEV_INPUT_FILE", "ANSWER_FILE", "SOURCES_DIR"].map((k) => line(k, kv[k])),
        step("Dispatch subagent_type SUBAGENT; build its prompt per the Subagent Dispatch Prompts section of rules/shell-commands.md, and never name the judgment target in it."),
        step("In the prompt: pass the JEV_INPUT_FILE path, to be read first, and the SOURCES_DIR path."),
        step("In the prompt: read only full copies listed under the header's `sources`, and only when a section is truncated or absent or the Jev input alone cannot decide."),
        step("In the prompt: answer undecidable when it needs a truncated or absent section listed under `sources_unavailable`; return the answer on the last line."),
        step("Write that answer to ANSWER_FILE with the Write tool, `NO_ANSWER` when it is empty; never put it on a command line.")]);
    },
  },
  answered: {
    run(c) {
      const s = c.load();
      need(s.ticket && s.ticket !== "-", "no ticket is stored; begin again at --at start");
      return finalize(c, s, false);
    },
  },
  finalized: {
    ...EXIT, input: "text", inputNote: "its stdout, empty or not",
    run(c) {
      const s = c.load();
      need(s.ticket && s.ticket !== "-", "no ticket is stored; begin again at --at start");
      const kv = parseKv(c.input);
      if (c.result !== "0" && c.result !== "4" && !s.retried) return finalize(c, s, true);
      if (c.result !== "0" || kv.RESULT !== "ok") return failsafe(c, s, `jev-judge finalize exit ${c.result}`);
      const body = [...relay(c.input), kv.FALLBACK && step("Show the FALLBACK reason to the user and run /supervisor-report with REASON = that reason; then go on unchanged.")];
      if (s.point === "complexity-judge") return settled(c, s, kv, body);
      need(kv.SKIP === "true" || kv.SKIP === "false", "the output of finalize has no SKIP=true or SKIP=false");
      return c.done([...body, step("Follow SKIP: finalize has already settled the step. Take no action on DETAIL_FORM.")]);
    },
  },
  failsafe: {
    ...EXIT, input: "text", inputNote: "its stdout, empty or not",
    run(c) {
      const s = c.load();
      need(s.failed === true, "the fail-safe was not started; begin again at --at start");
      if (s.point !== "complexity-judge") return c.done([line("SKIP", "false"), step("Run the skip-judged step, whatever the fail-safe printed.")]);
      if (c.result === "0") return settled(c, s, parseKv(c.input), relay(c.input));
      if (s.stage === "complexity") return c.done([], "Write nothing and do not stop.");
      return c.done([derive(s, "S0-undecidable"), step("Use its `model=` for this run only; write nothing else and do not stop.")]);
    },
  },
} };
