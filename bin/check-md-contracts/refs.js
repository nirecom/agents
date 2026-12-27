"use strict";

// Reference checks: the step names, step labels, timings, gate verdicts, tool sets and Jev call
// points a prompt writes, against the code or procedure file that defines them.

const md = require("./md");

const prompts = (tree) => tree.files.filter(md.isPrompt).map((file) => ({ file, text: tree.read(file) || "" }));

function stepNames(tree) {
  const known = tree.module("hooks/workflow-state/step-table.js").stepNames();
  return prompts(tree).flatMap(({ file, text }) => md.captured(text, /--advance\b[^`\n]*?--step\s+([a-z][a-z0-9_]*)/g)
    .filter((s) => !known.includes(s))
    .map((s) => ({ file, message: `advances --step ${s}, which is no workflow step` })));
}

const STEP_REF_RE = /((?:skills|rules|docs)\/[A-Za-z0-9_./-]+\.md)`?[ \t]+`?([A-Z]{2,6}-\d+[a-z]?)(?![\w-])/g;

// A label is defined where a line opens with it (heading, list item, bold or plain), or where it
// closes a bold lead sentence (`**Do the thing, NP-7.**`).
const defines = (text, label) => new RegExp(`^\\s*(?:#{1,6}\\s+|[-*]\\s+)?(?:\\*\\*)?${label}(?![\\w-])`, "m").test(text)
  || new RegExp(`^\\*\\*[^\\n]*, ${label}\\.\\*\\*`, "m").test(text);

function stepRefs(tree) {
  const out = [];
  for (const { file, text } of prompts(tree)) {
    for (const [, target, label] of text.matchAll(STEP_REF_RE)) {
      const body = tree.read(target);
      if (body === null) out.push({ file, message: `refers to ${label} of ${target}, which does not exist` });
      else if (!defines(body, label)) out.push({ file, message: `refers to ${label}, which ${target} does not define` });
    }
  }
  return out;
}

function pmTimings(tree) {
  const { TIMINGS } = tree.module("hooks/lib/pm-instructions/sections.js");
  return prompts(tree).flatMap(({ file, text }) => md.lines(text)
    .filter((l) => l.includes("bin/pm-instructions"))
    .flatMap((l) => md.captured(l, /--timing\s+([a-z][a-z-]*)/g))
    .filter((t) => !TIMINGS.includes(t))
    .map((t) => ({ file, message: `calls pm-instructions --timing ${t}, which is no timing of sections.js` })));
}

function gateActions(tree) {
  const src = "bin/workflow/lib/next-step/gate-mode.js";
  const protocol = "skills/_shared/confirm-plan.md";
  const glossary = "docs/glossary/internal.md";
  const hints = /const HINTS = \{([\s\S]*?)\n\};/.exec(tree.need(src));
  const want = hints ? md.captured(hints[1], /^ {2}"?([a-z][a-z-]*)"?:/gm) : [];
  const step = /^\*\*CPA-3[\s\S]*?(?=\r?\n## |(?![\s\S]))/m.exec(tree.need(protocol));
  const handled = step ? md.captured(step[0], /^- `([a-z][a-z-]*)`/gm) : [];
  const definition = (md.section(tree.need(glossary), "GATE_ACTION") || []).find((l) => l.includes("**Definition**")) || "";
  const listed = md.backticks(definition).filter((t) => /^[a-z][a-z-]*$/.test(t));
  return [
    ...md.setDiff(protocol, "CPA-3 GATE_ACTION bullets (code = HINTS of gate-mode.js)", handled, want),
    ...md.setDiff(glossary, "GATE_ACTION vocabulary (code = HINTS of gate-mode.js)", listed, want),
  ];
}

function planSteps(tree) {
  const known = Object.keys(tree.module("hooks/workflow-state/plan-step-table.js").PLAN_STEP_TABLE);
  return prompts(tree).flatMap(({ file, text }) => md.lines(text)
    .filter((l) => l.includes("plan-artifact-path"))
    .flatMap((l) => md.captured(l, /--step\s+([a-z][a-z0-9_]*)/g))
    .filter((s) => !known.includes(s))
    .map((s) => ({ file, message: `asks plan-artifact-path for --step ${s}, which is no plan step` })));
}

const JEV_CALL_RE = /jev-two-stage-judge\.md`?[^\n]*?point=`([\w-]+)`[^\n]*?stage=`([\w-]+)`/g;

// Both directions: a prompt calls no unknown (point, stage), and every registered one has a caller.
function jevPoints(tree) {
  const procedure = "skills/_shared/jev-two-stage-judge.md";
  tree.need(procedure);
  const { REGISTRY } = tree.module("hooks/lib/jev/registry.js");
  const want = Object.entries(REGISTRY).flatMap(([point, e]) => e.stages.map((stage) => `point=${point} stage=${stage}`));
  const calls = prompts(tree).flatMap(({ file, text }) => [...text.matchAll(JEV_CALL_RE)]
    .map((m) => ({ file, pair: `point=${m[1]} stage=${m[2]}` })));
  const called = new Set(calls.map((c) => c.pair));
  return [
    ...calls.filter((c) => !want.includes(c.pair))
      .map((c) => ({ file: c.file, message: `calls ${c.pair}, which hooks/lib/jev/registry.js does not declare` })),
    ...want.filter((p) => !called.has(p))
      .map((p) => ({ file: procedure, message: `no prompt calls this procedure with ${p} (hooks/lib/jev/registry.js)` })),
  ];
}

const TOOL_NAMES = ["Bash", "Write", "Edit", "Read", "Glob", "Grep", "WebFetch", "WebSearch", "NotebookEdit", "Agent", "Skill"];

function dispatchExemptTools(tree) {
  const hook = "hooks/subagent-dispatch-prompt.js";
  const file = "rules/shell-commands.md";
  const set = /const WRITE_CAPABLE_TOOLS = new Set\(\[([^\]]*)\]\)/.exec(tree.need(hook));
  const tools = set ? md.captured(set[1], /"(\w+)"/g) : [];
  if (tools.length === 0) return [{ file: hook, message: "cannot find WRITE_CAPABLE_TOOLS" }];
  const names = (line, tool) => new RegExp(`\\b${tool}\\b`).test(line);
  const others = TOOL_NAMES.filter((t) => !tools.includes(t));
  const found = (md.section(tree.need(file), "Subagent Dispatch Prompts") || [])
    .some((l) => tools.every((t) => names(l, t)) && !others.some((t) => names(l, t)));
  return found ? [] : [{ file, message: `no line of Subagent Dispatch Prompts names exactly the exemption tools ${md.fmt(tools)} of ${hook}` }];
}

module.exports = {
  checks: {
    "step-names": stepNames,
    "step-refs": stepRefs,
    "pm-timings": pmTimings,
    "gate-actions": gateActions,
    "dispatch-exempt-tools": dispatchExemptTools,
    "plan-steps": planSteps,
    "jev-points": jevPoints,
  },
};
