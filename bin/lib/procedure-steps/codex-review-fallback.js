"use strict";
// The reviewer subagent of a plan format when the codex CLI is unusable (#3331): start -> brief -> report.
// The grouped formats (test-review, security-code) follow the lines their own CLI prints and are not taken here.
const fs = require("node:fs");
const { step, run, line, q, tool, cli, whyOf, parseKv, need, stop, inHint } = require("./lib/core");
const { toWindowsPath } = require("../../../hooks/lib/branch-diff");

// leaf: the step whose plan is the draft. tradeoffs: the plan suffixes of the chain. raw: the saved report.
const FORMATS = {
  "outline-plan": { stage: "make-outline-plan", reviewer: "outline-reviewer", leaf: "outline", tradeoffs: ["intent"], raw: "outline-fallback-raw.md" },
  "detail-plan": { stage: "make-detail-plan", reviewer: "detail-reviewer", leaf: "detail", tradeoffs: ["outline", "intent"], raw: "detail-fallback-raw.md" },
  "security-plan": { stage: "review-plan-security", reviewer: "plan-security-reviewer", leaf: "detail", tradeoffs: ["outline", "intent"], raw: "security-plan-fallback-raw.md" },
};
const MODEL = "bin/resolve-role-model";
const TRADEOFFS = "bin/resolve-accepted-tradeoffs-file";
const NEXT_ACTION = "bin/codex-review-loop-next-action";

// The wrapper needs SESSION_ID and PLANS_DIR; `env` hands them over in one standalone command.
const wrapper = (c, f, ...args) => run(["env", `SESSION_ID=${c.sid}`, `PLANS_DIR=${q(c.plansDir)}`, tool(`skills/${f.stage}/scripts/run-codex-review-loop.sh`, ...args)].join(" "));
const rawFile = (c, f) => `${c.plansDir}/${c.sid}-${f.raw}`;

function opened(c) {
  const s = c.load();
  const f = Object.prototype.hasOwnProperty.call(FORMATS, s.format) ? FORMATS[s.format] : undefined;
  need(f, "the stored format is unknown; begin again at --at start");
  return { s, f };
}

function nextAction(c, s, f) {
  const dir = c.ok("bin/workflow-control-dir", { "--session": c.sid }).trim();
  need(dir, "bin/workflow-control-dir printed no directory");
  const r = cli(NEXT_ACTION, [{ "--format": s.format, "--stage": f.stage, "--exit": c.result, "--control-dir": dir }]);
  const kv = parseKv(r.out);
  need(r.code === 0 && kv.ACTION, whyOf(NEXT_ACTION, r));
  // The lines of that CLI are the answer, kept as printed.
  return `${r.out.replace(/\n*$/, "\n")}${kv.REASON ? "" : `REASON='${inHint(`the fallback brief ended with exit ${c.result}`)}'\n`}`;
}

function launch(c, s, f) {
  need(c.inputPath !== undefined, "exit 0 needs the --input file with the brief");
  need(/^FALLBACK_ROUND=\S+/m.test(c.input), "the brief names no FALLBACK_ROUND");
  const model = parseKv(c.ok(MODEL, { "--role": "reviewer" })).model;
  need(model, `${MODEL} printed no model`);
  const tradeoffs = c.ok(TRADEOFFS, c.plansDir, c.sid, ...f.tradeoffs).trim();
  need(tradeoffs, `${TRADEOFFS} printed no path`);
  const part = parseKv(c.input).FALLBACK_INPUT;
  const target = part || c.ok("bin/plan-artifact-path", { "--step": f.leaf, "--session": c.sid, "--plans-dir": c.plansDir }).trim();
  need(target, "the draft of the plan has no path");
  c.save({ ...s, briefed: true });
  return c.go("report", [line("REVIEWER_AGENT", f.reviewer), line("REVIEWER_MODEL", model), line("ACCEPTED_TRADEOFFS_FILE", tradeoffs),
    line("REVIEW_INPUT", target), line("BRIEF_FILE", c.inputPath.replace(/\\/g, "/")), line("REPORT_FILE", rawFile(c, f)),
    step(`Build the prompt of ${f.reviewer} from the text of BRIEF_FILE, verbatim; name REVIEW_INPUT as the ${part ? "file to review in place of the full draft" : "draft to review"} and ACCEPTED_TRADEOFFS_FILE as the Accepted Tradeoffs file.`),
    step("Tell it to write, as the last line after `<!-- end-codex-output -->`, `BOUNDARY_VERSION: <the Version: value of the fetched block's ## Threat boundary section>`."),
    step("Put the canonical line of the rules/shell-commands.md Subagent Dispatch Prompts section into the prompt."),
    step(`Silently launch ${f.reviewer} with \`model:\` = REVIEWER_MODEL.`),
    step("Write its output with the Write tool to REPORT_FILE.")]);
}

module.exports = { points: {
  start: {
    results: Object.keys(FORMATS),
    run(c) {
      c.save({ format: c.result });
      return c.go("brief", [wrapper(c, FORMATS[c.result], "--fallback-brief")], "Pass its exit code, whatever it is, and its stdout.");
    },
  },
  brief: {
    results: /^\d{1,3}$/, resultNote: "the exit code", input: "text?", inputNote: "the stdout of --fallback-brief",
    run(c) {
      const { s, f } = opened(c);
      c.save({ format: s.format });
      const code = Number(c.result);
      if (code === 0) return launch(c, s, f);
      if (code === 1) stop("the fallback brief was refused: no round ran, so there is nothing to review");
      return nextAction(c, s, f);
    },
  },
  report: {
    run(c) {
      const { s, f } = opened(c);
      need(s.briefed === true, "no brief was taken for this fallback");
      const file = rawFile(c, f);
      let text = "";
      try {
        text = fs.readFileSync(toWindowsPath(file), "utf8");
      } catch (e) {
        need(false, `the saved report cannot be read: ${e.code || e.message}`);
      }
      need(text.trim() !== "", "the saved report is empty");
      return c.done([wrapper(c, f, { "--prestaged-report": file, "--prestaged-producer": f.reviewer, "--prestaged-exec": "PERFORMED" })],
        "Handle its exit code as the exit of a review round, with bin/codex-review-loop-next-action.");
    },
  },
} };
