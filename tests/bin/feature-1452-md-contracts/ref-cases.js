"use strict";
// Reference checks (refs.js) of tests/bin/feature-1452-md-contracts.js (#1452): a clean mock tree,
// one drift per row, and every contract source going missing. Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { ROOT_REF } = require("./fixtures");
const { contract } = require("./check-cases");

const prompt = (body) => ({ "skills/a/SKILL.md": body });

// stepNameFiles … jevFiles: the smallest tree on which each check is clean.
const stepNameFiles = {
  "hooks/workflow-state/step-table.js": 'exports.stepNames = () => ["detail", "run_tests"];\n',
  "CLAUDE.md": "`next-step --advance --step <step> --complete`\n",
  ...prompt("`next-step --advance --step detail --complete`\n"),
};

const DEFINITIONS = "## NP-1 heading\n- NP-2 item\n**NP-3** bold\nNP-4. plain\n**Do the thing, NP-7.**\nsee NP-8 above\n## NP-12 other\n";
const stepRefFiles = {
  "rules/t.md": DEFINITIONS,
  ...prompt("`rules/t.md` NP-1, rules/t.md NP-2, rules/t.md NP-3, rules/t.md NP-4, `rules/t.md` `NP-7`\n"),
};

const timingCall = (t) => `\`node "${ROOT_REF}/bin/pm-instructions" --timing ${t}\`\n`;
const timingFiles = {
  "hooks/lib/pm-instructions/sections.js": 'exports.TIMINGS = ["session-start", "after-final-report"];\n',
  ...prompt(`${timingCall("session-start")}other-tool --timing nowhere\n`),
};

const GATE = "bin/workflow/lib/next-step/gate-mode.js";
const PROTOCOL = "skills/_shared/confirm-plan.md";
const GLOSSARY = "docs/glossary/internal.md";
const hints = (...keys) => `const HINTS = {\n${keys.map((k) => `  "${k}": "h",\n`).join("")}};\n`;
const protocol = (...values) => `## Steps\n\n**CPA-3** run it.\n${values.map((v) => `- \`${v}\`: act\n`).join("")}\n## Other\n- \`unrelated\`\n`;
const glossary = (...values) => `### GATE_ACTION\n\n- **Definition**: one of ${values.map((v) => `\`${v}\``).join(", ")}.\n- **Scope**: \`unrelated\`\n`;
const gateFiles = {
  [GATE]: hints("proceed", "present-and-stop"),
  [PROTOCOL]: protocol("proceed", "present-and-stop"),
  [GLOSSARY]: glossary("proceed", "present-and-stop"),
};

const HOOK = "hooks/subagent-dispatch-prompt.js";
const RULE = "rules/shell-commands.md";
const toolSet = (...tools) => `const WRITE_CAPABLE_TOOLS = new Set([${tools.map((t) => `"${t}"`).join(", ")}]);\n`;
const exemptRule = (names) => `## Subagent Dispatch Prompts\n\nOmit the line when the tool list has none of ${names}.\n\n## Other\n`;
const exemptFiles = { [HOOK]: toolSet("Bash", "Edit", "Write"), [RULE]: exemptRule("Bash, Write, Edit") };

const planFiles = {
  "hooks/workflow-state/plan-step-table.js": "exports.PLAN_STEP_TABLE = { outline: {}, detail: {} };\n",
  ...prompt("`plan-artifact-path --step detail`\nother-tool --step nowhere\n"),
};

const JEV = "skills/_shared/jev-two-stage-judge.md";
const jevCall = (point, stage) => `Run skills/_shared/jev-two-stage-judge.md with point=\`${point}\` stage=\`${stage}\`.\n`;
const jevFiles = {
  [JEV]: "# Procedure\n",
  "hooks/lib/jev/registry.js": 'exports.REGISTRY = { alpha: { stages: ["pre", "post"] } };\n',
  ...prompt(jevCall("alpha", "pre") + jevCall("alpha", "post")),
};

// violations(F, id, files, expected) — exit 1 with exactly one violation line per expected prefix.
function violations(F, title, id, files, expected) {
  test(`${id}: ${title}`, () => {
    const bad = F.run(["--root", F.tree(files), "--only", id]);
    assert.strictEqual(bad.rc, 1, bad.out + bad.err);
    const lines = bad.out.split("\n").filter(Boolean);
    assert.strictEqual(lines.length, expected.length, bad.out);
    for (const e of expected) assert.ok(lines.some((l) => l.startsWith(`${id}: ${e}`)), bad.out);
  });
}

function stepCases(F) {
  contract(F, "an unknown --step is named; a <step> placeholder is not", "step-names", stepNameFiles,
    prompt("`next-step --advance --step detial --complete`\n"),
    "skills/a/SKILL.md: advances --step detial, which is no workflow step");
  for (const label of ["NP-9", "NP-8", "NP-5"]) {
    contract(F, `${label} is not defined by the target (absent, or only mentioned mid-line)`, "step-refs", stepRefFiles,
      prompt(`rules/t.md ${label}\n`), `refers to ${label}, which rules/t.md does not define`);
  }
  violations(F, "a longer label does not define a shorter one", "step-refs",
    { "rules/t.md": "## NP-12 other\n", ...prompt("rules/t.md NP-1\n") },
    ["skills/a/SKILL.md: refers to NP-1, which rules/t.md does not define"]);
  contract(F, "the target file must exist", "step-refs", stepRefFiles,
    { "rules/t.md": null }, "refers to NP-1 of rules/t.md, which does not exist");
  contract(F, "an unknown --timing is named; another tool's --timing is not", "pm-timings", timingFiles,
    prompt(timingCall("session-strat")), "calls pm-instructions --timing session-strat, which is no timing of sections.js");
}

function gateCases(F) {
  contract(F, "a CPA-3 bullet going missing is named", "gate-actions", gateFiles,
    { [PROTOCOL]: protocol("proceed") }, `${PROTOCOL}: CPA-3 GATE_ACTION bullets`);
  contract(F, "a glossary Definition missing a value is named", "gate-actions", gateFiles,
    { [GLOSSARY]: glossary("proceed") }, `${GLOSSARY}: GATE_ACTION vocabulary`);
  violations(F, "a new HINTS key is missing from both md files", "gate-actions",
    { ...gateFiles, [GATE]: hints("proceed", "present-and-stop", "audit-wait") },
    [`${PROTOCOL}: CPA-3`, `${GLOSSARY}: GATE_ACTION`]);
  violations(F, "a renamed HINTS constant is no clean verdict", "gate-actions",
    { ...gateFiles, [GATE]: "const GATE_HINTS = {\n  proceed: \"h\",\n};\n" },
    [`${PROTOCOL}: CPA-3`, `${GLOSSARY}: GATE_ACTION`]);
}

function toolAndJevCases(F) {
  const drift = `${RULE}: no line of Subagent Dispatch Prompts names exactly`;
  const id = "dispatch-exempt-tools";
  contract(F, "the hook's Set gaining a tool is named", id, exemptFiles,
    { [HOOK]: toolSet("Bash", "Edit", "Write", "NotebookEdit") }, drift);
  contract(F, "the hook's Set losing a tool is named", id, exemptFiles, { [HOOK]: toolSet("Bash", "Write") }, drift);
  contract(F, "the rule line losing a tool is named", id, exemptFiles, { [RULE]: exemptRule("Bash, Write") }, drift);
  contract(F, "the rule line gaining a tool is named", id, exemptFiles, { [RULE]: exemptRule("Bash, Write, Edit, Read") }, drift);
  contract(F, "a hook with no readable Set is named", id, exemptFiles,
    { [HOOK]: "const TOOLS = new Set();\n" }, "cannot find WRITE_CAPABLE_TOOLS");
  contract(F, "a rule without the section is named", id, exemptFiles, { [RULE]: "# Rule\n" }, drift);
  contract(F, "a --step that is no plan step is named", "plan-steps", planFiles,
    prompt("`plan-artifact-path --step detial`\n"), "asks plan-artifact-path for --step detial, which is no plan step");
  contract(F, "a call the registry does not declare is named", "jev-points", jevFiles,
    prompt(jevCall("alpha", "pre") + jevCall("alpha", "post") + jevCall("beta", "pre")),
    "calls point=beta stage=pre, which hooks/lib/jev/registry.js does not declare");
  contract(F, "a registered stage nobody calls is named", "jev-points", jevFiles,
    prompt(jevCall("alpha", "pre")), `${JEV}: no prompt calls this procedure with point=alpha stage=post`);
}

// Every contract source a check reads: losing it is exit 2 naming the file, never clean.
function missingInputs(F) {
  const rows = [
    ["step-names", stepNameFiles, "hooks/workflow-state/step-table.js"],
    ["pm-timings", timingFiles, "hooks/lib/pm-instructions/sections.js"],
    ["gate-actions", gateFiles, GATE],
    ["gate-actions", gateFiles, PROTOCOL],
    ["gate-actions", gateFiles, GLOSSARY],
    ["dispatch-exempt-tools", exemptFiles, HOOK],
    ["dispatch-exempt-tools", exemptFiles, RULE],
    ["plan-steps", planFiles, "hooks/workflow-state/plan-step-table.js"],
    ["jev-points", jevFiles, "hooks/lib/jev/registry.js"],
    ["jev-points", jevFiles, JEV],
  ];
  for (const [id, files, gone] of rows) {
    test(`${id}: a tree without ${gone} is an input error, not clean`, () => {
      const root = F.tree({ "CLAUDE.md": "x\n", ...files, [gone]: null });
      const r = F.run(["--root", root, "--only", id]);
      assert.strictEqual(r.rc, 2, r.out + r.err);
      assert.ok(r.err.includes(`cannot read ${gone}`), r.err);
    });
  }
}

function refChecks(F) {
  stepCases(F);
  gateCases(F);
  toolAndJevCases(F);
}

module.exports = { refChecks, missingInputs };
