"use strict";
// vocab.js cases of tests/bin/feature-1452-md-contracts.js (#1452) that check-cases.js does not
// hold: each row is a clean mock tree and one mutation in the direction the check detects.
// Holds no case markers.
const { contract } = require("./check-cases");
const { DISPATCH, DISPATCH_MARKER, inRule, dispatchRule, dispatchHook } = require("./fixtures");

function vocabChecks(F) {
  contract(F, "each supervisor agent branches on the script's STATUS set", "supervisor-status",
    { "bin/supervisor-findings-codex": 'echo "STATUS: OK"\necho "STATUS: FAIL"\n', "agents/supervisor.md": "STATUS: OK|FAIL\n", "agents/supervisor-audit.md": "STATUS: OK or STATUS: FAIL\n" },
    { "agents/supervisor-audit.md": "STATUS: OK\n" }, "agents/supervisor-audit.md: supervisor-findings-codex STATUS values: the md has [OK], the code has [FAIL, OK]");
  const mig = "skills/migrate-pm-ids/SKILL.md";
  contract(F, "the MIGRATE_IDS branches equal the command's values", "migrate-ids-values",
    { "hooks/lib/temporary-migrations/pm-id-split/command.js": 'out("MIGRATE_IDS=done");\nout("MIGRATE_IDS=none");\n', [mig]: "`MIGRATE_IDS=done` `MIGRATE_IDS=none`\n" },
    { [mig]: "`MIGRATE_IDS=done` `MIGRATE_IDS=none` `MIGRATE_IDS=extra`\n" }, "MIGRATE_IDS branches: the md has [done, extra, none]");
  const rel = "skills/get-release-approval/SKILL.md";
  contract(F, "the release-wait REASON branches equal release-wait.js", "release-wait-reasons",
    { "bin/workflow/lib/next-step/release-wait.js": 'return { action: "invoke", skill: SKILL, reason: "web-merge-wait" };\n', [rel]: "`web-merge-wait`\n" },
    { [rel]: "`web-merge-wait` `web-merge-gone`\n" }, "release-wait REASON values: the md has [web-merge-gone, web-merge-wait]");
  const abort = {
    "bin/workflow/lib/next-step/quiet-exits.js": 'a = { reason: "workflow-aborted" };\nb = { reason: "workflow-aborted-dirty" };\n',
    "skills/worktree-end/SKILL.md": "REASON=workflow-aborted\n",
    "skills/worktree-end/scripts/abort-branch.md": "REASON=workflow-aborted-dirty\n",
  };
  contract(F, "a named abort reason must be one quiet-exits.js returns", "abort-reasons", abort,
    { "skills/worktree-end/SKILL.md": "REASON=workflow-aborted-gone\n" }, "REASON=workflow-aborted-gone is not a reason of bin/workflow/lib/next-step/quiet-exits.js");
  contract(F, "a file that names no abort reason fails", "abort-reasons", abort,
    { "skills/worktree-end/scripts/abort-branch.md": "nothing\n" }, "abort-branch.md: names no REASON=workflow-aborted* value");
  const judge = "skills/_shared/judge-plan-skip.md";
  contract(F, "the ### keys of each skip-criteria section equal CONDITION_SCHEMAS", "skip-condition-keys",
    { "hooks/workflow-state/skip-signal-resolver/condition-schemas.js": 'exports.CONDITION_SCHEMAS = { outline: ["k1", "k2"] };\n', [judge]: "## Outline-skip criteria\n\n### k1\n\n### k2\n\n## Other\n\n### k3\n" },
    { [judge]: "## Outline-skip criteria\n\n### k1\n\n## Other\n\n### k2\n" }, "## Outline-skip criteria keys: the md has [k1], the code has [k1, k2]");
  const fin = "skills/issue-close-finalize/SKILL.md";
  const triage = { "bin/github-issues/issue-close-finalize-triage.sh": "  ACTION=close_now\n  ACTION=meta_pending_subs\n", [fin]: "If ACTION=close_now go; on meta_pending_subs wait.\n" };
  contract(F, "an ACTION the skill branches on is set by the triage script", "finalize-actions", triage,
    { [fin]: "If ACTION=close_now go; if ACTION=reopen stop.\n" }, "ACTION reopen is not set by issue-close-finalize-triage.sh");
  contract(F, "a skill that names no ACTION fails", "finalize-actions", triage,
    { [fin]: "nothing\n" }, "names no triage ACTION value");
  dispatchForms(F);
}

// sizedForm(form, n) — a mock template of exactly n code points once its slot is filled, whatever length
// the real line has; one of them lies outside the BMP, so counting UTF-16 units reads one too many.
const sizedForm = (form, total) => {
  const base = `${form} {RULE_PATH}: ${DISPATCH_MARKER} `;
  const pad = total - [...inRule(base)].length;
  return `${base}\u{20BB7}${"x".repeat(pad - 1)}`;
};

function dispatchForms(F) {
  const id = "dispatch-line-not-copied";
  const owner = "rules/shell-commands.md: ";
  const { read, loaded } = DISPATCH;
  const good = { ...dispatchRule(read, loaded), ...dispatchHook(DISPATCH) };
  contract(F, "the forms pass in either order; the rule must keep them", id,
    { ...good, ...dispatchRule(loaded, read) }, { "rules/shell-commands.md": "gone\n" }, owner);
  contract(F, "the Read form is missing", id, good, dispatchRule(loaded), owner);
  contract(F, "the loaded form is missing", id, good, dispatchRule(read), owner);
  contract(F, "the Read form appears twice", id, good, dispatchRule(read, loaded, read), owner);
  contract(F, "the loaded form appears twice", id, good, dispatchRule(read, loaded, loaded), owner);
  const data = "hooks/lib/dispatch-line-templates.json: ";
  for (const marker of ["", " "]) contract(F, `the marker ${JSON.stringify(marker)} fails`, id, good, dispatchHook({ ...DISPATCH, marker }), `${data}has no MARKER`);
  contract(F, "both templates are the same line", id, good, { ...dispatchRule(read), ...dispatchHook({ read, loaded: read }) },
    `${data}CANONICAL_TEMPLATE and LOADED_TEMPLATE are the same line`);
  for (const form of ["read", "loaded"]) {
    contract(F, `the ${form} template lost the marker`, id, good,
      dispatchHook({ ...DISPATCH, [form]: DISPATCH[form].replace("blocked or rejected", "blocked") }), "lacks ");
    contract(F, `the hook's ${form} template drifts from the rule`, id, good,
      dispatchHook({ ...DISPATCH, [form]: DISPATCH[form].replace("is fixed", "is set") }), "rules/shell-commands.md");
    const sized = (total) => {
      const forms = { ...DISPATCH, [form]: sizedForm(form, total) };
      return { ...dispatchRule(forms.read, forms.loaded), ...dispatchHook(forms) };
    };
    contract(F, `a ${form} form of 200 code points passes and one of 201 fails`, id, sized(200), sized(201), owner);
  }
}

module.exports = { vocabChecks };
