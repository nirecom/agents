"use strict";

// Token vocabularies: the STATUS / ACTION / REASON / key names a prompt branches on, against the
// script or module that prints them.

const md = require("./md");

const { isPrompt } = md;

function supervisorStatus(tree) {
  const want = md.captured(tree.need("bin/supervisor-findings-codex"), /echo "STATUS: (\w+)"/g);
  return ["agents/supervisor.md", "agents/supervisor-audit.md"].flatMap((file) => {
    const tokens = md.captured(tree.need(file), /STATUS: ([A-Z]+(?:\|[A-Z]+)*)/g);
    return md.setDiff(file, "supervisor-findings-codex STATUS values", [...new Set(tokens.flatMap((t) => t.split("|")))], want);
  });
}

function prStateValues(tree) {
  const file = "skills/merge-to-main/SKILL.md";
  const header = /PR_STATE=([A-Z]+(?:\|[A-Z]+)+)/.exec(tree.need("bin/workflow/pr-state"));
  const want = header ? header[1].split("|") : [];
  const branches = md.lines(tree.need(file)).filter((l) => /^\s*`[A-Z]+`.*→/.test(l));
  const got = branches.flatMap((l) => md.captured(l, /^\s*`([A-Z]+)`(?: or `([A-Z]+)`)?/g));
  return md.setDiff(file, "PR_STATE branches", [...new Set(got)], want);
}

function migrateIdsValues(tree) {
  const file = "skills/migrate-pm-ids/SKILL.md";
  const want = md.captured(tree.need("hooks/lib/temporary-migrations/pm-id-split/command.js"), /"MIGRATE_IDS=(\w+)"/g);
  return md.setDiff(file, "MIGRATE_IDS branches", md.captured(tree.need(file), /`MIGRATE_IDS=(\w+)`/g), want);
}

function releaseWaitReasons(tree) {
  const file = "skills/get-release-approval/SKILL.md";
  const want = md.captured(tree.need("bin/workflow/lib/next-step/release-wait.js"), /action: "invoke", skill: SKILL, reason: "([\w-]+)"/g);
  return md.setDiff(file, "release-wait REASON values", md.captured(tree.need(file), /`(web-merge-[\w-]+)`/g), want);
}

function abortReasons(tree) {
  const src = "bin/workflow/lib/next-step/quiet-exits.js";
  const want = md.captured(tree.need(src), /reason: "(workflow-aborted[\w-]*)"/g);
  const out = [];
  for (const file of ["skills/worktree-end/SKILL.md", "skills/worktree-end/scripts/abort-branch.md"]) {
    const got = md.captured(tree.need(file), /REASON=(workflow-[a-z-]+)/g);
    if (got.length === 0) out.push({ file, message: "names no REASON=workflow-aborted* value" });
    for (const r of got.filter((v) => !want.includes(v))) out.push({ file, message: `REASON=${r} is not a reason of ${src}` });
  }
  return out;
}

function confirmGates(tree) {
  const file = "skills/issue-create/SKILL.md";
  const want = md.captured(tree.need("skills/issue-create/scripts/eval-confirm-gate.sh"), /(?:REASONS\+=\(|emit yes )"(G\d+)"/g);
  return md.setDiff(file, "confirm gate ids", md.captured(tree.need(file), /^- (G\d+) —/gm), want);
}

function skipConditionKeys(tree) {
  const file = "skills/_shared/judge-plan-skip.md";
  const schemas = tree.module("hooks/workflow-state/skip-signal-resolver/condition-schemas.js").CONDITION_SCHEMAS;
  const text = tree.need(file);
  return Object.entries(schemas).flatMap(([target, keys]) => {
    const heading = `${target[0].toUpperCase()}${target.slice(1)}-skip criteria`;
    const got = md.headings((md.section(text, heading) || []).join("\n"), 3);
    return md.setDiff(file, `## ${heading} keys`, got, [...keys]);
  });
}

function finalizeActions(tree) {
  const file = "skills/issue-close-finalize/SKILL.md";
  const want = md.captured(tree.need("bin/github-issues/issue-close-finalize-triage.sh"), /^\s*ACTION=([a-z_]+)$/gm);
  const text = tree.need(file);
  const res = [/ACTION(?:=|\s*!?=\s*)([a-z_]+)/g, /triage_action` equals `([a-z_]+)`/g, /\b([a-z]+(?:_[a-z]+)*_close_path|meta_pending_subs)\b/g];
  const got = [...new Set(res.flatMap((re) => md.captured(text, re)))];
  if (got.length === 0) return [{ file, message: "names no triage ACTION value" }];
  return got.filter((a) => !want.includes(a)).map((a) => ({ file, message: `ACTION ${a} is not set by issue-close-finalize-triage.sh` }));
}

// The canonical line has one owner (rules/shell-commands.md); a dispatch site references it.
function dispatchLineNotCopied(tree) {
  const rule = "rules/shell-commands.md";
  const marker = "counting every blocked or rejected command";
  if (!tree.need(rule).includes(marker)) return [{ file: rule, message: `no longer has ${JSON.stringify(marker)}` }];
  return tree.files.filter((rel) => isPrompt(rel) && rel !== rule && (tree.read(rel) || "").includes(marker))
    .map((file) => ({ file, message: `copies the canonical dispatch line that ${rule} owns` }));
}

module.exports = {
  checks: {
    "supervisor-status": supervisorStatus,
    "pr-state-values": prStateValues,
    "migrate-ids-values": migrateIdsValues,
    "release-wait-reasons": releaseWaitReasons,
    "abort-reasons": abortReasons,
    "confirm-gates": confirmGates,
    "skip-condition-keys": skipConditionKeys,
    "finalize-actions": finalizeActions,
    "dispatch-line-not-copied": dispatchLineNotCopied,
  },
};
