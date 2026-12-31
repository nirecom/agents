"use strict";
// Per-check cases of tests/bin/feature-1452-md-contracts.js (#1452): each row is a clean mock tree
// (exit 0) and one mutation of it (exit 1 naming the check id). Holds no case markers.
const assert = require("node:assert");
const { test } = require("node:test");
const { ROOT_REF, DISPATCH, inRule, dispatchRule, dispatchHook } = require("./fixtures");

const dispatchFiles = { ...dispatchRule(DISPATCH.read, DISPATCH.loaded), ...dispatchHook(DISPATCH) };

const skill = (name, extra = "") => `---\nname: ${name}\ndescription: d\n${extra}---\n`;
const agent = (tools) => `---\nname: a\ndescription: d\ntools: ${tools}\n---\n`;

// contract(F, id, files, mutation, expected) — mutation overrides files (null deletes a path).
function contract(F, title, id, files, mutation, expected) {
  test(`${id}: ${title}`, () => {
    const root = F.tree(files);
    const clean = F.run(["--root", root, "--only", id]);
    assert.deepStrictEqual([clean.rc, clean.out], [0, ""], clean.err);
    F.write(root, mutation);
    const bad = F.run(["--root", root, "--only", id]);
    assert.strictEqual(bad.rc, 1, bad.out + bad.err);
    assert.ok(bad.out.split("\n").some((l) => l.startsWith(`${id}: `) && l.includes(expected)), bad.out);
    assert.match(bad.err, /violation\(s\)/);
  });
}

function literalChecks(F) {
  contract(F, "a named $AGENTS_MAIN_ROOT path must exist", "referenced-paths",
    { "CLAUDE.md": `run \`${ROOT_REF}/bin/tool\`\nany \`${ROOT_REF}/bin/<name>\`\n`, "bin/tool": "x\n" },
    { "rules/a.md": `run \`${ROOT_REF}/bin/no-such-tool\`\n` },
    `rules/a.md: names ${ROOT_REF}/bin/no-such-tool, which does not exist`);
  contract(F, "a flag passed to a bin tool must be one its files spell", "tool-flags",
    { "CLAUDE.md": `run \`node "${ROOT_REF}/bin/tool.js" --alpha x\`\n`, "bin/tool.js": 'require("./tool/args.js");\n', "bin/tool/args.js": 'if (a === "--alpha") {}\n' },
    { "CLAUDE.md": `run \`node "${ROOT_REF}/bin/tool.js" --beta x\`\n` },
    "passes --beta to bin/tool.js");
  contract(F, "an optional flag shown in square brackets is checked too", "tool-flags",
    { "CLAUDE.md": `run \`node "${ROOT_REF}/bin/tool.js" [--alpha <n>]\`\n`, "bin/tool.js": 'if (a === "--alpha") {}\n' },
    { "CLAUDE.md": `run \`node "${ROOT_REF}/bin/tool.js" [--no-such <n>]\`\n` },
    "passes --no-such to bin/tool.js");
  contract(F, "a shown sentinel must be known to the patterns or to hook code", "sentinels",
    {
      "hooks/lib/sentinel-patterns.js": 'exports.isSentinel = (c) => c.includes("WORKFLOW_PATTERNED");\n',
      "hooks/x.js": "const s = 'WORKFLOW_SPELLED';\n",
      "rules/a.md": "`<<WORKFLOW_PATTERNED: r>>` `<<WORKFLOW_SPELLED: r>>` `<<WORKFLOW_{STAGE}>>`\n",
    },
    { "rules/a.md": "`<<WORKFLOW_NOBODY_KNOWS: r>>`\n" },
    "nor any hook or bin code knows WORKFLOW_NOBODY_KNOWS");
  const dataOnly = {
    "hooks/lib/sentinel-patterns.js": "exports.isSentinel = () => false;\n",
    "bin/check-md-contracts/required-literals.json": '{"rows":[{"id":"x","md":"rules/a.md","has":"WORKFLOW_ONLY_DATA"}]}\n',
    "bin/check-md-contracts/main.js": "// WORKFLOW_ONLY_DATA\n",
    "bin/lib/tokens/retired-tokens.txt": "WORKFLOW_ONLY_DATA\n",
    "hooks/x.js": "const s = 'WORKFLOW_ONLY_DATA';\n",
    "rules/a.md": "`<<WORKFLOW_ONLY_DATA: r>>`\n",
  };
  contract(F, "the checker's own files and data files are no hook code", "sentinels", dataOnly,
    { "hooks/x.js": null }, "nor any hook or bin code knows WORKFLOW_ONLY_DATA");
  contract(F, "a longer name in hook code does not spell the shown one", "sentinels", dataOnly,
    { "hooks/x.js": "const s = 'WORKFLOW_ONLY_DATA_LONGER';\n" }, "knows WORKFLOW_ONLY_DATA");
}

// isPrompt counts CLAUDE.md, so each check that scans the prompts scans it too.
function claudeMdIsPrompt(F) {
  const line = inRule(DISPATCH.read);
  contract(F, "CLAUDE.md is a prompt for the dispatch-line copy", "dispatch-line-not-copied",
    { ...dispatchFiles, "docs/x.md": `${line}\n` },
    { "CLAUDE.md": `${line}\n` },"CLAUDE.md: copies the canonical dispatch line");
  contract(F, "CLAUDE.md is a prompt for referenced paths", "referenced-paths",
    { "CLAUDE.md": "x\n", "bin/tool": "x\n" },
    { "CLAUDE.md": `run \`${ROOT_REF}/bin/no-such-tool\`\n` }, "CLAUDE.md: names");
  contract(F, "CLAUDE.md is a prompt for sentinels", "sentinels",
    { "hooks/lib/sentinel-patterns.js": "exports.isSentinel = () => false;\n", "CLAUDE.md": "x\n" },
    { "CLAUDE.md": "`<<WORKFLOW_IN_CLAUDE_MD: r>>`\n" }, "CLAUDE.md: shows");
}

function markerChecks(F) {
  const doc = (cell) => `## Honoring hooks\n\n| Hook | Event | off | wt |\n|---|---|---|---|\n| \`hooks/g.js\` | pre | ${cell} | No |\n`;
  const files = {
    "docs/architecture/claude-code/marker-bypass-contract.md": doc("Yes"),
    "settings.json": JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: "node x/hooks/g.js" }] }] } }),
    "hooks/g.js": "if (isWorkflowOff()) process.exit(0);\n",
  };
  const rel = "docs/architecture/claude-code/marker-bypass-contract.md";
  contract(F, "a hook that honors a marker must not read No", "marker-table", files, { [rel]: doc("No") }, "calls isWorkflowOff but its .workflow-off cell reads No");
  contract(F, "a Yes row needs the call in the hook's code", "marker-table", files, { "hooks/g.js": "// isWorkflowOff() in a comment only\n" }, "never call isWorkflowOff");
  contract(F, "every PreToolUse hook has a row", "marker-table", files, { [rel]: "## Honoring hooks\n\nno table\n" }, "hooks/g.js (settings.json) has no row");
  const row = (hook, off, wt) => `| \`${hook}\` | e | ${off} | ${wt} |\n`;
  const head = "## Honoring hooks\n\n| Hook | Event | off | wt |\n|---|---|---|---|\n";
  const wide = {
    [rel]: head + row("hooks/g.js", "Yes", "No") + row("hooks/pre-commit", "Yes", "No"),
    "settings.json": JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: "node x/hooks/g.js" }] }], Stop: [{ hooks: [{ command: "node x/hooks/s.js" }] }] } }),
    "hooks/g.js": "/* isWorktreeOff() */\n",
    "hooks/lib/g/check.js": "if (isWorkflowOff()) process.exit(0);\n",
    "hooks/s.js": "# isWorkflowOff\nprocess.exit(0);\n",
    "hooks/pre-commit": "#!/bin/sh\n. hooks/pre-commit.d/10-x.sh\n",
    "hooks/pre-commit.d/10-x.sh": "is_off=$(node -e 'isWorkflowOff()')\n",
  };
  contract(F, "a row naming no file of the tree", "marker-table", wide,
    { [rel]: wide[rel] + row("hooks/ghost.js", "No", "No") }, "row hooks/ghost.js names no file of the tree");
  contract(F, "a hook of another event that calls the marker needs a row", "marker-table", wide,
    { "hooks/s.js": "if (isWorkflowOff()) process.exit(0);\n" }, "hooks/s.js (Stop) calls isWorkflowOff but has no row");
  contract(F, "the isWorktreeOff column reads No while the hook calls it", "marker-table", wide,
    { "hooks/g.js": "if (isWorktreeOff()) process.exit(0);\n" }, "hooks/g.js calls isWorktreeOff but its .worktree-off cell reads No");
  contract(F, "the isWorktreeOff column reads Yes while no file calls it", "marker-table", wide,
    { [rel]: head + row("hooks/g.js", "Yes", "Yes") + row("hooks/pre-commit", "Yes", "No") }, "row hooks/g.js says Yes for .worktree-off but its files never call isWorktreeOff");
  contract(F, "hooks/pre-commit owns hooks/pre-commit.d/; a # comment is no call", "marker-table", wide,
    { "hooks/pre-commit.d/10-x.sh": "# isWorkflowOff\n" }, "row hooks/pre-commit says Yes for .workflow-off but its files never call isWorkflowOff");
  contract(F, "a pre-commit.d call against a No cell", "marker-table", wide,
    { [rel]: head + row("hooks/g.js", "Yes", "No") + row("hooks/pre-commit", "No", "No") }, "hooks/pre-commit calls isWorkflowOff but its .workflow-off cell reads No");
  contract(F, "hooks/lib/<name>/ is part of the hook; a block comment is no call", "marker-table", wide,
    { "hooks/lib/g/check.js": "/* isWorkflowOff() */\n" }, "row hooks/g.js says Yes for .workflow-off but its files never call isWorkflowOff");
}

function valueChecks(F) {
  contract(F, "the glossary categories equal CATEGORIES", "glossary-categories",
    { "hooks/lib/intent-glossary.js": 'exports.CATEGORIES = ["user", "dev"];\n', "rules/docs/glossary.md": "## Category\n\n`user`: a\n`dev`: b\n" },
    { "rules/docs/glossary.md": "## Category\n\n`user`: a\n" },
    "CATEGORIES is [dev, user]");
  contract(F, "every signal id has its definition heading", "signal-ids",
    {
      "hooks/workflow-state/complexity-routing.js": 'exports.SIGNAL_IDS = ["S1-a"];\nexports.UNDECIDABLE_SIGNAL = "S9-u";\n',
      "skills/_shared/judge-task-complexity.md": "### S1-a\n\n### S9-u\n",
    },
    { "skills/_shared/judge-task-complexity.md": "### S1-a\n\n### S9-u\n\n### S2-gone\n" },
    "### S2-gone is not a signal");
  contract(F, "the severity list equals REVIEW_SEVERITIES", "review-severities",
    { "bin/lib/finding-rules.js": 'exports.REVIEW_SEVERITIES = { HIGH: "high", LOW: "low" };\n', "rules/mid-workflow-findings.md": "x --severity low|high\n" },
    { "rules/mid-workflow-findings.md": "x --severity high\n" },
    "--severity lists [high]");
  contract(F, "the example schema_version equals SCHEMA_VERSION", "finalize-schema-version",
    {
      "bin/worker-dispatch/workers/issue-close-finalize/state.js": "exports.SCHEMA_VERSION = 3;\n",
      "docs/architecture/claude-code/worker-dispatch/close-family.md": '{ "schema_version": 3 }\n',
    },
    { "docs/architecture/claude-code/worker-dispatch/close-family.md": '{ "schema_version": 2 }\n' },
    "SCHEMA_VERSION is 3");
}

function frontmatterChecks(F) {
  contract(F, "a skill's name is its directory", "skill-frontmatter",
    { "skills/one/SKILL.md": skill("one") },
    { "skills/one/SKILL.md": skill("two") },
    'frontmatter name is "two", the directory is one');
  contract(F, "a skill without frontmatter fails", "skill-frontmatter",
    { "skills/one/SKILL.md": skill("one") },
    { "skills/one/SKILL.md": "# one\n" },
    "no frontmatter");
  contract(F, "a skill without a description fails; a _-prefixed directory is no skill", "skill-frontmatter",
    { "skills/one/SKILL.md": skill("one"), "skills/_shared/SKILL.md": "# shared\n" },
    { "skills/one/SKILL.md": "---\nname: one\n---\n" },
    "frontmatter has no description");
  const agents = {
    "agents/plan-impact-judge.md": agent("Read, Grep, Glob"),
    "agents/plan-skip-judge.md": agent("Read"),
    "agents/security-scanner.md": agent("Read, Grep"),
    "agents/web-researcher.md": agent("Read, WebSearch"),
  };
  contract(F, "a forbidden tool is refused", "agent-tools", agents, { "agents/security-scanner.md": agent("Read, WebFetch") }, "tools include WebFetch");
  contract(F, "an exact tool list admits no extra tool", "agent-tools", agents, { "agents/plan-skip-judge.md": agent("Read, Bash") }, "the contract is exactly [Read]");
  contract(F, "a required tool must stay (the with contract)", "agent-tools", agents, { "agents/web-researcher.md": agent("Read, WebFetch") }, "agents/web-researcher.md: tools lack WebSearch");
  contract(F, "the list form of tools is read too", "agent-tools",
    { ...agents, "agents/web-researcher.md": "---\nname: a\ndescription: d\ntools:\n  - Read\n  - WebSearch\n---\n" },
    { "agents/security-scanner.md": "---\nname: a\ndescription: d\ntools:\n  - Read\n  - WebSearch\n---\n" }, "tools include WebSearch");
  contract(F, "a human-started skill stays user-invocable", "user-invocable",
    { "skills/issue-close-verified/SKILL.md": skill("issue-close-verified", "user-invocable: true\n") },
    { "skills/issue-close-verified/SKILL.md": skill("issue-close-verified") },
    "must declare user-invocable: true");
}

function workerChecks(F) {
  const outcomes = (extra) => `## Outcomes\n\nOn \`success\` continue.\nOn \`failed\` record blocked.\n${extra}`;
  contract(F, "the outcomes section lists the statuses the worker returns", "commit-push-outcomes",
    {
      "bin/worker-dispatch/workers/commit-push.js": 'const a = { status: "success" };\nfinish("failed");\n',
      "skills/_shared/commit-push-dispatch.md": outcomes(""),
      "skills/_shared/handoff-record.md": "| x | `commit-push-dispatch.md` outcome is `failed` | y |\n",
    },
    { "skills/_shared/commit-push-dispatch.md": outcomes("On `vanished` stop.\n") },
    "commit-push outcomes: the md has [failed, success, vanished]");
}

function vocabChecks(F) {
  contract(F, "the PR_STATE values equal the script header", "pr-state-values",
    { "bin/workflow/pr-state": "# PR_STATE=OPEN|MERGED\n", "bin/lib/skill-driver/release.js": 'const PR_STATES = ["OPEN", "MERGED"];\n' },
    { "bin/lib/skill-driver/release.js": 'const PR_STATES = ["OPEN"];\n' },
    "PR_STATE values");
  const gates = {
    "skills/issue-create/scripts/eval-confirm-gate.sh": 'REASONS+=("G1")\nemit yes "G2"\n',
    "skills/issue-create/SKILL.md": "- G1 — a\n- G2 — b\n",
  };
  contract(F, "a gate id the script no longer emits is reported", "confirm-gates", gates,
    { "skills/issue-create/scripts/eval-confirm-gate.sh": 'REASONS+=("G1")\n' }, "the code has [G1]");
  contract(F, "an empty code set does not pass an equally empty md", "confirm-gates", gates,
    { "skills/issue-create/scripts/eval-confirm-gate.sh": "renamed\n", "skills/issue-create/SKILL.md": "no gates\n" }, "the md has [], the code has []");
  for (const [form, template] of Object.entries(DISPATCH)) {
    contract(F, `only the owning rule carries the dispatch line (${form} form)`, "dispatch-line-not-copied",
      dispatchFiles,
      { "skills/z/SKILL.md": `${inRule(template)}\n` },
      "skills/z/SKILL.md: copies the canonical dispatch line");
  }
}

function procedureChecks(F) {
  const hub = (steps) => `---\nname: sweep\ndescription: runs /sweep-a and /sweep-b\n---\n${steps}`;
  const both = "SW-1. Invoke `/sweep-a`\nSW-2. Invoke `/sweep-b`\n";
  const sweep = {
    "skills/sweep/SKILL.md": hub(both),
    "skills/sweep-a/SKILL.md": skill("sweep-a", "user-invocable: true\n"),
    "skills/sweep-b/SKILL.md": skill("sweep-b", "user-invocable: true\n"),
  };
  contract(F, "every described sub-skill is invoked", "sweep-hub", sweep,
    { "skills/sweep/SKILL.md": hub("SW-1. Invoke `/sweep-a`\n") }, "sub-skills invoked by SW steps");
  contract(F, "a dispatched sub-skill exists", "sweep-hub", sweep,
    { "skills/sweep-b/SKILL.md": null }, "skills/sweep-b/SKILL.md does not exist");
  contract(F, "a prompt key is part of the agent's input contract", "scanner-input-contract",
    { "skills/review-code-security/SKILL.md": "set its `mode` key\n", "agents/security-scanner.md": "## Input contract\n\n- `mode` — x\n" },
    { "agents/security-scanner.md": "## Input contract\n\n- `other` — x\n" },
    "sets the mode key");
}

module.exports = { contract, literalChecks, claudeMdIsPrompt, markerChecks, valueChecks, frontmatterChecks, workerChecks, vocabChecks, procedureChecks };
