"use strict";
// values.js cases of tests/bin/feature-1452-md-contracts.js (#1452) that check-cases.js does not
// hold: each row is a clean mock tree and one mutation in the direction the check detects.
// Holds no case markers.
const { contract } = require("./check-cases");

const VERDICT_SRC = "bin/github-issues/lib/validate-review-verdict.js";
const CASCADE = "skills/_shared/issue-verdict-cascade.md";
const SURVEY = "agents/issue-create-survey-worker.md";
const verdictSrc = [
  'exports.VERDICTS = ["dup", "new"];',
  "exports.SAME_FIX_BY_VERDICT = { dup: true, new: false };",
  'exports.RELATION_STATUSES = ["open", "closed"];',
  'exports.ISSUE_STATES = ["open"];',
  "exports.SCHEMA_VERSION = 2;",
].join("\n");
const cascade = (rows) => `| verdict | same_fix |\n|---|---|\n${rows.map(([v, s]) => `| \`${v}\` | \`${s}\` |`).join("\n")}\n`;
const survey = (verdicts, version, ref) => `{ "verdict": "${verdicts}", "relation_status": "open|closed", "state": "open", "schema_version": ${version} }\n${ref}\n`;

function verdictChecks(F) {
  const same = { [VERDICT_SRC]: verdictSrc, [CASCADE]: cascade([["dup", "true"], ["new", "false"]]) };
  contract(F, "a same_fix cell differs from SAME_FIX_BY_VERDICT", "same-fix", same,
    { [CASCADE]: cascade([["dup", "true"], ["new", "true"]]) }, "same_fix of new reads true, SAME_FIX_BY_VERDICT has false");
  contract(F, "the table names a verdict the validator lacks", "same-fix", same,
    { [CASCADE]: cascade([["dup", "true"], ["new", "false"], ["odd", "true"]]) }, "same_fix table names odd, not a reviewer verdict");
  const sv = { [VERDICT_SRC]: verdictSrc, [SURVEY]: survey("dup|new", 2, CASCADE) };
  contract(F, "the verdict enum lost a value", "survey-schema", sv,
    { [SURVEY]: survey("dup", 2, CASCADE) }, '"verdict" example lists [dup], the validator accepts [dup, new]');
  contract(F, "the example schema_version is stale", "survey-schema", sv,
    { [SURVEY]: survey("dup|new", 1, CASCADE) }, 'example lacks "schema_version": 2');
  contract(F, "the worker no longer references the cascade", "survey-schema", sv,
    { [SURVEY]: survey("dup|new", 2, "") }, `does not reference ${CASCADE}`);
}

function valueChecks(F) {
  contract(F, "the skill carries the OFF-clearance invocation", "off-clearance",
    { "hooks/lib/off-clearance-invocation.js": 'exports.OFF_CLEARANCE_INVOCATION = "bin/off-clear --now";\n', "skills/enforce-workflow-off/SKILL.md": "run bin/off-clear --now\n" },
    { "skills/enforce-workflow-off/SKILL.md": "run bin/off-clear\n" }, "lacks the OFF-clearance invocation bin/off-clear --now");
  contract(F, "every glossary file is covered by the frontmatter paths", "glossary-paths",
    { "rules/docs/glossary.md": '---\npaths:\n  - "docs/glossary/*.md"\n---\n', "docs/glossary/user.md": "x\n" },
    { "docs/glossary.md": "x\n" }, "frontmatter paths do not cover docs/glossary.md");
  const exits = (verdict5) => `**Contract B** table\n\n| exit | meaning | Verdict |\n|---|---|---|\n| 0 | a | yes |\n| 3 | b | yes |\n| 5 | c | ${verdict5} |\n`;
  contract(F, "the Verdict=yes exits equal bj_round_counts", "contract-b-journal",
    { "skills/_shared/codex-review-loop/exit-codes.md": exits("no"), "bin/lib/codex-review-loop/journal-gate.sh": 'bj_round_counts() {\n  case "$1" in\n    0|3) return 0 ;;\n  esac\n  return 1\n}\n' },
    { "skills/_shared/codex-review-loop/exit-codes.md": exits("yes") }, "Contract B Verdict=yes exits [0, 3, 5], bj_round_counts counts [0, 3]");
  const triggers = 'exports.STEP_COMPLETE_PREFIX = "step-complete:";\nexports.PRE_CONFIRM_PREFIX = "pre-confirm:";\nexports.SEVERITY_THRESHOLD_PREFIX = "severity:";\n';
  contract(F, "every audit cause form is named", "audit-triggers",
    { "hooks/lib/audit-triggers.js": triggers, "agents/supervisor-audit.md": "`step-complete:<s>` `pre-confirm:<s>` `severity:<s>`\n" },
    { "agents/supervisor-audit.md": "`step-complete:<s>` `severity:<s>`\n" }, "lacks the audit cause form `pre-confirm:<...>`");
  const timeout = "docs/architecture/claude-code/settings/hook-timeout.md";
  const failOpen = {
    [timeout]: "- **Fail-open exception**: `hooks/a.js` may pass it.\n",
    "hooks/a.js": "run({ failOpenOnTimeout: true });\n",
    "hooks/lib/limited-child-process.js": "// failOpenOnTimeout owner\n",
  };
  contract(F, "a hook that passes failOpenOnTimeout is named", "fail-open-declarers", failOpen,
    { "hooks/b.js": "run({ failOpenOnTimeout: true });\n" }, "hooks/b.js passes failOpenOnTimeout but the Fail-open exception does not name it");
  contract(F, "a named hook still passes failOpenOnTimeout", "fail-open-declarers", failOpen,
    { "hooks/a.js": "run({});\n" }, "Fail-open exception names hooks/a.js, which never passes failOpenOnTimeout");
  const allow = (tools) => JSON.stringify({ permissions: { allow: tools } });
  contract(F, "every allowed codegraph tool is named", "codegraph-tools",
    { "settings.json": allow(["Bash", "mcp__codegraph__codegraph_explore"]), "skills/_shared/codegraph-usage.md": "use mcp__codegraph__codegraph_explore\n" },
    { "settings.json": allow(["Bash", "mcp__codegraph__codegraph_explore", "mcp__codegraph__codegraph_more"]) }, "does not name the allowed tool mcp__codegraph__codegraph_more");
  const plan = {
    "hooks/lib/plan-schema.js": 'exports.CANONICAL_SECTIONS = { outline: ["Goal", "Upstream objections"], detail: ["Steps", "Upstream objections"] };\n',
    "bin/detect-scope-change.sh": "grep -q '^## Goal' \"$f\"\n",
    "agents/outline-planner.md": "## Upstream objections\n",
    "agents/detail-planner.md": "## Upstream objections\n",
  };
  contract(F, "the scope script greps only outline sections", "plan-headings", plan,
    { "bin/detect-scope-change.sh": "grep -q '^## Gone' \"$f\"\n" }, 'greps "## Gone", not an outline section of plan-schema.js');
  contract(F, "a planner keeps the Upstream objections heading", "plan-headings", plan,
    { "agents/detail-planner.md": "## Steps\n" }, "agents/detail-planner.md: lacks the ## Upstream objections heading");
  const closeDriver = "skills/session-close/scripts/session-close-driver.js";
  const phase = {
    "hooks/lib/supervisor-state-schema.js": 'exports.ALERT_ELIGIBLE_PHASE_VALUES = [null, "close"];\n',
    [closeDriver]: 'tool(ALERT, { "--set-alert-eligible-phase": "close" })\n',
    "skills/worktree-end/scripts/worktree-end-driver.js": 'tool(ALERT, "--set-alert-eligible-phase", "close")\n',
  };
  contract(F, "a set phase is one of ALERT_ELIGIBLE_PHASE_VALUES", "alert-eligible-phase", phase,
    { [closeDriver]: 'tool(ALERT, { "--set-alert-eligible-phase": "closing" })\n' }, "--set-alert-eligible-phase closing is not in ALERT_ELIGIBLE_PHASE_VALUES");
  contract(F, "a closing driver sets the phase", "alert-eligible-phase", phase,
    { [closeDriver]: "none\n" }, "sets no --set-alert-eligible-phase");
}

module.exports = { verdictChecks, valueChecks };
