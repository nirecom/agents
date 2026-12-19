"use strict";
// procedures.js cases of tests/bin/feature-1452-md-contracts.js (#1452) that check-cases.js does
// not hold: each row is a clean mock tree and one mutation in the direction the check detects.
// Holds no case markers.
const { contract } = require("./check-cases");

const PAUSE = "skills/_shared/codex-review-loop/upstream-inconsistency-pause.md";
const pauseMd = (col) => [
  "Subcommands `record` and `list`. Set metadata.source=ub.",
  "Payload `~v1;<format>;<cycle>;<kind>:<id>;<b_return_step>`; items `gap:C<n>`.",
  `Read \`ask\` rows (column ${col}) and the item from column 3.`,
  "",
  "## A and D: who revises what",
  "",
  "| format | reviser |",
  "|---|---|",
  "| `outline` | planner |",
  "",
].join("\n");
const upstream = {
  "bin/review-loop-upstream": 'case "$1" in\n  record) cmd_record ;;\n  list) cmd_list ;;\nesac\ncat <<EOF\nlist columns: id class(ask|auto-a) <kind>:<id>\nEOF\n',
  "hooks/lib/upstream-b-source.js": [
    'exports.DIALOG_ID = "ub";',
    'exports.FORMATS = ["outline"];',
    'exports.KINDS = ["gap"];',
    'exports.STEPS = ["detail"];',
    "exports.decode = (s) => (s === \"ub~v1;outline;1;gap:C1;detail\" ? {} : null);",
  ].join("\n"),
  [PAUSE]: pauseMd(2),
  "rules/a.md": "`review-loop-upstream record --id 1`\n",
};

function upstreamChecks(F) {
  contract(F, "a prompt calls only a subcommand the tool has", "upstream-pause", upstream,
    { "rules/a.md": "`review-loop-upstream gone --id 1`\n" }, "rules/a.md: calls review-loop-upstream gone, which is no subcommand of the tool");
  contract(F, "CLAUDE.md is a prompt for the subcommand calls", "upstream-pause", upstream,
    { "CLAUDE.md": "`review-loop-upstream gone --id 1`\n" }, "CLAUDE.md: calls review-loop-upstream gone");
  contract(F, "the column the md names equals the list header", "upstream-pause", upstream,
    { [PAUSE]: pauseMd(3) }, "column of class(ask|auto-a): the md says 3, the list header of bin/review-loop-upstream says 2");
  contract(F, "the payload grammar decodes", "upstream-pause", upstream,
    { [PAUSE]: pauseMd(2).replace(";<b_return_step>", "") }, "does not decode with upstream-b-source.js");
  contract(F, "every tool subcommand is mentioned", "upstream-pause", upstream,
    { "bin/review-loop-upstream": upstream["bin/review-loop-upstream"].replace("esac", "  purge) cmd_purge ;;\nesac") }, "never mentions the subcommand purge");
  const tag = "skills/_shared/priority-hierarchy/tag.md";
  contract(F, "the causes the tag doc names equal the recommend arms", "upstream-causes",
    { "bin/lib/concern-ledger/upstream-recommend.sh": '  deviation-add|upstream-gap)\n    echo x ;;\n', [tag]: "deviation-add and upstream-gap\n" },
    { [tag]: "deviation-add, upstream-gap and upstream-conflict\n" }, "upstream-inconsistency causes: the md has [deviation-add, upstream-conflict, upstream-gap]");
}

const EXITS = "skills/_shared/codex-review-loop/exit-codes.md";
const rawTable = (extra) => `| format | file |\n|---|---|\n| \`plan\` | \`<session-id>-codex-round-<N>.txt\` |\n| \`code\` | \`<session-id>-code-codex-round-<N>.txt\` |\n${extra}`;
const raw = {
  "bin/lib/codex-review-loop-actions.js": 'exports.RAW_PREFIX = { plan: "", code: "code-" };\nexports.rawFileName = (f, sid, n) => sid + "-" + exports.RAW_PREFIX[f] + "codex-round-" + n + ".txt";\n',
  [EXITS]: rawTable(""),
};

const PROMOTION = "skills/_shared/notes-promotion.md";
const promotion = (verb, reason) => `\`skipReason\` is \`${reason}\`); consult ${verb} next. metadata.source=np. Group autoHigh.\n`;
const notes = {
  "bin/worktree-notes-triage/resolve.js": 'exports.CALLERS = ["worktree-end"];\nconst r = { skipReason: "no-notes" };\n',
  "bin/worktree-notes-triage/consult/plan.js": 'const DIALOG_ID = "np";\n',
  "bin/worktree-notes-triage/consult/index.js": "const VERBS = { plan, apply };\n",
  "bin/worktree-notes-triage/groups.js": "const g = { autoHigh: [] };\n",
  "skills/worktree-end/SKILL.md": `run \`node "x/worktree-notes-triage.js" resolve --caller worktree-end\`, then ${PROMOTION}\n`,
  [PROMOTION]: promotion("plan", "no-notes"),
};

function namingChecks(F) {
  contract(F, "a prompt names only a raw prefix rawFileName has", "raw-file-names", raw,
    { "rules/a.md": "`<session-id>-tests-codex-round-1.txt`\n" }, "rules/a.md: names <session-id>-tests-codex-round-..., no format of rawFileName has that prefix");
  contract(F, "CLAUDE.md is a prompt for the raw names", "raw-file-names", raw,
    { "CLAUDE.md": "`<session-id>-tests-codex-round-1.txt`\n" }, "CLAUDE.md: names <session-id>-tests-codex-round-");
  contract(F, "the naming table equals rawFileName", "raw-file-names", raw,
    { [EXITS]: rawTable("| `tests` | `<session-id>-codex-round-<N>.txt` |\n") }, "RAW_FILE naming table");
  contract(F, "a resolving skill names the promotion procedure", "notes-promotion", notes,
    { "skills/worktree-end/SKILL.md": 'run `node "x/worktree-notes-triage.js" resolve --caller worktree-end`\n' }, "resolves the notes path but never names");
  contract(F, "a consult verb exists in consult/index.js", "notes-promotion", notes,
    { [PROMOTION]: promotion("nuke", "no-notes") }, "consult nuke is not a verb of consult/index.js");
  contract(F, "a named skipReason is returned by resolve.js", "notes-promotion", notes,
    { [PROMOTION]: promotion("plan", "bad-reason") }, "skipReason bad-reason is not returned by resolve.js");
  contract(F, "the skills' callers equal CALLERS", "notes-promotion", notes,
    { "bin/worktree-notes-triage/resolve.js": 'exports.CALLERS = ["worktree-end", "worktree-start"];\nconst r = { skipReason: "no-notes" };\n' }, "resolve --caller values of the skills");
}

const REVIEWERS = ["outline-reviewer", "detail-reviewer", "plan-security-reviewer", "test-reviewer"];
const reviewer = (verdict) => `APPROVED ${verdict} [HIGH] [LOW]\n`;
const verdicts = {
  "bin/lib/codex-review-loop/review-rounds.js": 'exports.NON_APPROVED_VERDICT = { "outline-plan": "REVISE", "detail-plan": "REVISE", "security-plan": ["BLOCK"], "test-review": "GAPS" };\n',
  "bin/lib/finding-rules.js": 'exports.REVIEW_SEVERITIES = { HIGH: "high", LOW: "low", NOT_APPLICABLE: "na" };\n',
  ...Object.fromEntries(REVIEWERS.map((a, i) => [`agents/${a}.md`, reviewer(["REVISE", "REVISE", "BLOCK", "GAPS"][i])])),
};
const RT = "skills/review-tests/SKILL.md";
const exitsRt = {
  "skills/review-tests/scripts/run-codex-review-loop.sh": "exit 8\n# exit 9 in a comment\nexit 3\n",
  [RT]: "- exit 8 → retry\n",
  "bin/lib/codex-review-loop-actions.js": 'const NAMES = { 8: "retry", 3: "pass" };\n',
};

function reviewChecks(F) {
  contract(F, "a reviewer keeps its non-approved verdict (NOT* severities excluded)", "verdict-tokens", verdicts,
    { "agents/test-reviewer.md": reviewer("REVISE") }, "agents/test-reviewer.md: lacks the verdict/severity token GAPS");
  contract(F, "a reviewer keeps each severity token", "verdict-tokens", verdicts,
    { "agents/outline-reviewer.md": "APPROVED REVISE [HIGH]\n" }, "agents/outline-reviewer.md: lacks the verdict/severity token [LOW]");
  contract(F, "every own exit code of the wrapper is explained", "review-tests-exits", exitsRt,
    { "skills/review-tests/scripts/run-codex-review-loop.sh": "exit 8\nexit 10\n" }, "does not say what exit 10 of the wrapper does");
  contract(F, "a named exit is known to next-action", "review-tests-exits", exitsRt,
    { [RT]: "- exit 8 → retry\n- exit 11 → odd\n" }, "names exit 11, which next-action does not know");
}

module.exports = { upstreamChecks, namingChecks, reviewChecks };
