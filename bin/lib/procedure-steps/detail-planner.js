"use strict";
// The detail-planner subagent's writing of detail.md (#3331): start -> draft -> end.
const { step, line, need, isObject } = require("./lib/core");

const RESEARCH_LIMIT = 2;
const DECISION_LINES = "a 決定 line and a 理由 line; put the accepted cost in 理由"; // lang-check: ignore — line labels of the light detail (functional data)

const READING = [
  "Read the intent and outline in your prompt; without them, proceed with the task context alone.",
  "Read the relevant source files and docs before writing: start with docs/architecture.md and docs/todo.md, then Grep for the relevant source files and read at most 8, most relevant first. Never Glob-then-read-all, and never re-read the auto-injected rules/.",
];
const LIGHT = [
  "Write only the H1 and `## Open decisions`; the full detail form does not apply.",
  `Write one \`### <decision>\` per open decision with ${DECISION_LINES}.`,
  "Enumerate the open decisions from the outline and intent, not only those the outline names.",
];
const FULL = [
  "Write the sections in the order of these steps, after the `## Issues` that assemble adds.",
  "Delivery plan: only the sequencing this detail adds (triage, execution order, split policy). Expand the outline's `## Delivery plan`, never contradict it; when it is absent or \"(not provided)\", draft one fresh.",
  "Background: only the facts found at this stage; without intent and outline, a one-paragraph Goal.",
  "Files to modify: full paths, grouped by purpose.",
  "Steps: ordered implementation steps, including a test-writing step per rules/test.md.",
  "Risks & edge cases: what could go wrong, cross-platform and backward-compatibility issues.",
  "Out of scope: explicit non-goals; the non-goals of outline.md are authoritative.",
  "Research Findings (from this session): only when research ran in this make-detail-plan invocation. Tag each finding (`[a-z0-9-]+`), e.g. `- [node-esm-require] Node.js ESM modules cannot use require()`, and carry the section verbatim across all revision rounds.",
  "Write exactly one `## Accepted Tradeoffs (detail)` with only the tradeoffs this detail newly accepts, or the empty marker of skills/_shared/no-upstream-copy.md.",
  "Never write `## Issues` or `## Class members`.",
];
const WRITE = "Write the whole plan with the Write tool at the path in your prompt; a plan that stands only in your reply is lost.";
const FEEDBACK = [
  "Address every point of reviewer feedback: describe the fix, disagree with evidence from the code, or ask back.",
  "Write the full revised plan to that file each round; leave the file as it is when no concern changes the plan.",
];
const REPLY = [
  "Reply with one line that says the plan is written; never return the plan or a summary of it.",
  "On a revision round, follow that line with the `ROUND_RESPONSE` trailer of agents/detail-planner.md; never write the trailer to the file.",
];

module.exports = { points: {
  start: {
    results: ["light", "full"], resultNote: "light when the prompt says DETAIL_FORM=light, else full",
    run: (c) => c.go("draft", [...READING, ...(c.result === "light" ? LIGHT : FULL), WRITE, ...FEEDBACK].map(step),
      "When external knowledge (web, unfamiliar third-party APIs) is missing for a correct plan, never guess: take needs-research. Never take it for anything Read/Grep can reach, node_modules included."),
  },
  draft: {
    results: ["written", "needs-research"], input: "json?", inputNote: "JSON {\"research_used\": N}, the times research was asked for in this make-detail-plan invocation; needs-research only",
    run(c) {
      if (c.result === "written") return c.done(REPLY.map(step));
      need(isObject(c.input) && Number.isInteger(c.input.research_used) && c.input.research_used >= 0, "needs-research takes --input JSON {\"research_used\": <non-negative integer>}");
      if (c.input.research_used >= RESEARCH_LIMIT) return c.halt("stop", `research was already asked for ${c.input.research_used} times, the limit is ${RESEARCH_LIMIT}; report the knowledge that is missing`);
      return c.done([
        step("Emit only the REPLY text below as your entire reply, without the REPLY prefix and with both placeholders filled in."),
        { kind: "raw", text: "REPLY: NEEDS_RESEARCH" }, { kind: "raw", text: "REPLY: skill: deep-research" },
        { kind: "raw", text: "REPLY: question: <one-line summary of what to investigate>" },
        { kind: "raw", text: "REPLY: reason: <one-line — why this blocks planning and cannot be resolved by reading local files>" },
        line("RESEARCH_USED", c.input.research_used + 1),
      ]);
    },
  },
} };
