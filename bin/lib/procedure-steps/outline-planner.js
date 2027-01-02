"use strict";
// The outline-planner subagent's writing of outline.md (#3331): start -> choose -> end; revise is a followup turn.
const { step } = require("./lib/core");

const START = [
  "Get the PROJECT NFR block per skills/_shared/nfr-severity-calibration.md.",
  "Read the intent at the path in your prompt; invent no requirement.",
  "Read docs/architecture.md and docs/todo.md, then Grep for the relevant source files and read at most 8, most relevant first. Before a sweep of unfamiliar code, try mcp__codegraph__codegraph_explore per skills/_shared/codegraph-usage.md.",
  "Read rules/github-issues.md; it is never auto-injected.",
  "Identify the interfaces, shared data structures and dependency edges between in-scope components.",
  "Check the cross-component risks: whether an interface, argument or return contract between two components must change; whether an upstream component comes to depend on a downstream one; whether exactly one component owns every in-scope area.",
  "Judge whether one approach is enough. It is when any of the next four steps holds.",
  "No viable alternative exists; being the easiest approach is not enough.",
  "Intent-lock: `## Accepted Tradeoffs (intent)` of the intent (legacy `## Accepted Tradeoffs`) records a concrete design decision.",
  "Topology-only: the approaches share building blocks, algorithms, API contracts and SSOTs, and differ only in PR split or staging order. A difference that reduces to splitting or bundling PRs is topology-only even when other substance differs; never offer PR count as a choice.",
  "Frontrunner: intent locks no design decision, and one of several genuinely viable approaches clearly dominates on trade-offs, risk, cost and consistency with existing code.",
];
const SINGLE = [
  "Reply `SINGLE_APPROACH_JUSTIFIED`, always with its `DELIVERY_PLAN:` line, in the format of agents/outline-planner/output-format.md.",
  "When the delivery plan does not fit one line, consider the full outline instead.",
];
const FULL = [
  "Write the outline with the Write tool at the path in your prompt, in the format of agents/outline-planner/output-format.md with its `DELIVERY_PLAN` part; section ownership is in agents/outline-planner/mandatory-sections.md, `## Class members` in agents/outline-planner/class-members.md.",
  "List every viable alternative as rejected: mutually exclusive with the Adopted approach and non-trivially different in trade-offs.",
  "Never list a softened, reverted or relaxed variant of what the intent's `## Scope`, `## Constraints`, Non-goals or `## Accepted Tradeoffs (intent)` settled.",
  "State the Adopted approach's trade-off and each rejection reason against the other approaches.",
  "Fill in the cross-component risks found at the start.",
  "Write the Risk-Signal File per skills/_shared/planner-review-loop-protocol.md (PLANNER_TYPE=outline).",
  "Reply with one line that says the outline is written; never return its text.",
];
const REVISE = [
  "Apply skills/_shared/priority-hierarchy/core.md and skills/_shared/priority-hierarchy.md before accepting a concern; intent is the only approved upstream plan step.",
  "Reject an untagged concern that contradicts intent as `reject: contradicts approved intent`.",
  "Never `reject:` a concern tagged `[glossary-drift term=<term>]`: revise, or write `accepted(glossary-drift): <reason>` when the draft no longer drifts on that term.",
  "Never `reject:` a concern tagged `[upstream-inconsistency …]`: revise per the user's A / D, or write `accepted(upstream-inconsistency): <reason>` when the revision prompt says the user chose C.",
  "Write an objection to an intent decision under `## Upstream objections` (format: skills/_shared/priority-hierarchy/tag.md); never rewrite the decision in the outline.",
  "When re-run after a return to the intent, revise the existing outline as a diff; never redraft it.",
  "Write the full revised outline with the Write tool at the path in your prompt; leave the file as it is when no concern changes the outline.",
  "Follow agents/outline-planner/revision-round.md and end your reply with exactly its `ROUND_RESPONSE` trailer.",
];

module.exports = { points: {
  start: { run: (c) => c.go("choose", START.map(step)) },
  choose: {
    results: ["single", "alternatives"], resultNote: "single when one approach is enough, else alternatives",
    run: (c) => c.done((c.result === "single" ? SINGLE : FULL).map(step)),
  },
  revise: { run: (c) => c.done(REVISE.map(step)) },
} };
