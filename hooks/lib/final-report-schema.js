"use strict";

const { fixed, flat, sentence, lineSegments, blockSegments, labelledSegments, fillTemplate, textOf } = require("./final-report-schema/segments");

const CATEGORIES = [
  { label: "Claude Code restart", newKey: "CC_RESTART_REQUIRED", reasonKey: "CC_RESTART_REASON" },
  { label: "VS Code reload", newKey: "VSCODE_RELOAD_REQUIRED", reasonKey: "VSCODE_RELOAD_REASON" },
  { label: "Installer rerun", newKey: "INSTALLER_RERUN_REQUIRED", reasonKey: "INSTALLER_RERUN_REASON" },
  { label: "OS reboot", newKey: "OS_REBOOT_REQUIRED", reasonKey: "OS_REBOOT_REASON" },
];

const decisionKey = (cat) => `${cat.newKey}_DECISION`;

// renderLines(envBag, sid, ctx): ctx.safeEnv(name) gives the text shown for one value.
const SECTIONS = [
  { id: "header", heading: (sid) => `## Final Report — ${sid}`, renderLines: () => [] },
  { id: "closed_issues", heading: () => "### Closed Issues", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("CLOSED_ISSUES_LIST")] },
  {
    id: "merged_pr",
    heading: () => "### Merged PR",
    renderLines: (_env, _sid, ctx) => [
      `- PR #${ctx.safeEnv("PR_NUMBER")}: ${ctx.safeEnv("PR_TITLE")} (${ctx.safeEnv("PR_STATE")})`,
      `- URL: ${ctx.safeEnv("PR_URL")}`,
    ],
  },
  {
    id: "worktree",
    heading: () => "### Worktree",
    renderLines: (_env, _sid, ctx) => [
      `- Branch: ${ctx.safeEnv("BRANCH")} (${ctx.safeEnv("WORKTREE_PATH")})`,
      `- Created: ${ctx.safeEnv("CREATED_DATE")}`,
    ],
  },
  {
    id: "backup",
    heading: () => "### Backup",
    renderLines: (_env, _sid, ctx) => [
      `- Manifest: ${ctx.safeEnv("BACKUP_MANIFEST_PATH")} / branches deleted: ${ctx.safeEnv("BRANCH_DELETED")}`,
    ],
  },
  { id: "closed_issue_outcomes", heading: () => "### Closed Issue Outcomes", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("CLOSED_ISSUE_OUTCOMES")] },
  {
    id: "post_merge",
    heading: () => "### Post-Merge Actions Required",
    renderLines: (_env, _sid, ctx) => CATEGORIES.map((c) => `- ${c.label}: ${ctx.safeEnv(decisionKey(c))}`),
  },
  { id: "bugs_found", heading: () => "### Bugs Found", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("BUGS_FOUND")] },
  { id: "related_tasks", heading: () => "### Related Tasks", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("RELATED_TASKS")] },
  { id: "next_tasks", heading: () => "### Next Tasks", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("NEXT_TASKS")] },
  { id: "supervisor_alert", heading: () => "### Supervisor Alert", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("SUPERVISOR_ALERT_SUMMARY")] },
  { id: "supervisor_audit", heading: () => "### Supervisor Audit", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("SUPERVISOR_AUDIT_SUMMARY")] },
  { id: "supervisor_findings", heading: () => "### Supervisor Findings", renderLines: (_env, _sid, ctx) => [ctx.safeEnv("SUPERVISOR_FINDINGS_DETAIL")] },
];

function renderSkeleton(sessionId) {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
    throw new Error(`renderSkeleton: invalid sessionId "${sessionId}"`);
  }
  const ctx = { safeEnv: (key) => `<${key}>` };
  const blocks = SECTIONS.map((s) => [s.heading(sessionId), ...s.renderLines({}, sessionId, ctx)].join("\n"));
  return `${blocks.join("\n\n")}\n`;
}

function fieldOrNone(env, key) {
  const v = env[key];
  if (v === undefined || v === null || v === "") return "(none)";
  return String(v);
}

function decisionSegments(env, cat) {
  if (env[cat.newKey] !== "required") return [fixed("not_required")];
  const reason = fieldOrNone(env, cat.reasonKey);
  return reason === "(none)" ? [fixed("required")] : [fixed("required ("), sentence(reason), fixed(")")];
}

const NOT_RECORDED = "- (not recorded yet — /session-close writes issue outcomes)";

// outcomeEntries(outcome, homeRepo) -> {entries, malformed}: valid entries, one per outcomeKey (last wins,
// at the position of its first occurrence), and the count isValidOutcomeEntry rejected.
function outcomeEntries(outcome, homeRepo) {
  const { isValidOutcomeEntry, outcomeKey } = require("./issue-identity");
  const issues = outcome && Array.isArray(outcome.issues) ? outcome.issues : [];
  const byKey = new Map();
  let malformed = 0;
  for (const e of issues) {
    if (!isValidOutcomeEntry(e)) { malformed++; continue; }
    byKey.set(outcomeKey(e, homeRepo), e);
  }
  return { entries: [...byKey.values()], malformed };
}

function closedIssueOutcomeSegments(outcome, homeRepo) {
  const { outcomeLabel } = require("./issue-identity");
  const { entries, malformed } = outcomeEntries(outcome, homeRepo);
  const lines = entries.map((it) => [
    fixed(flat(`- ${outcomeLabel(it, homeRepo)}: `)),
    it.state === "skipped_wf_meta" ? sentence("kept open (planning session)") : fixed(flat(it.state)),
    fixed(flat(` (history: ${it.historyEntry}, closed: ${it.issueClosed}, sentinels: ${it.sentinelsPosted}, wip: ${it.wipCleared})`)),
  ]);
  if (malformed > 0) lines.push(lineSegments(`- (${malformed} malformed outcome entr${malformed === 1 ? "y" : "ies"} skipped)`));
  if (lines.length === 0) return lineSegments(NOT_RECORDED);
  return lines.flatMap((line, i) => (i === 0 ? line : [fixed("\n"), ...line]));
}

function closedIssuesList(outcome, homeRepo) {
  const { CLOSED_STATES, outcomeLabel } = require("./issue-identity");
  const closed = outcomeEntries(outcome, homeRepo).entries.filter((e) => CLOSED_STATES.includes(e.state));
  return closed.length === 0 ? "- (none)" : closed.map((e) => `- ${outcomeLabel(e, homeRepo)}`).join("\n");
}

function supervisorAlertSummary(supervisorState) {
  if (!supervisorState) return lineSegments("(not run)");
  const alert = supervisorState.alert || {};
  const findings = Array.isArray(alert.findings) ? alert.findings.length : 0;
  return `phase: ${alert.alert_phase || "none"}, severity: ${alert.cumulative_severity || "none"}, findings: ${findings}`;
}

function supervisorAuditSummary(supervisorState) {
  if (!supervisorState) return lineSegments("(not run)");
  const audit = supervisorState.audit || {};
  const line = `phase: ${audit.audit_phase || "none"}, verdict: ${audit.audit_verdict || "none"}, cause: ${audit.audit_cause || "none"}`;
  // #2698 3-7: a run deferred by the post-alert window and never shown before the session ended.
  const { unshownRun } = require("./audit-ledger");
  const unshown = unshownRun(audit);
  return unshown ? `${line}, unlaunched audit: ${unshown.run_id}` : line;
}

function supervisorFindingsSegments(supervisorState) {
  const findings = supervisorState && supervisorState.alert && supervisorState.alert.findings;
  const { summarySegments } = require("./supervisor-findings-render");
  return summarySegments(findings) || lineSegments("(no findings)");
}

function reportSegments(sessionId, inputs) {
  if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
    throw new Error(`renderFinalReport: invalid sessionId "${sessionId}"`);
  }
  const { env, outcome, notesSections, supervisorState } = inputs;
  const homeRepo = require("./issue-identity").normalizeHome(inputs.homeRepo);
  // #2501 D5-7: what run_tests left unproven is listed under the PR URL, one labelled line each.
  const note = typeof inputs.runTestsNote === "string" ? inputs.runTestsNote : "";

  const url = fieldOrNone(env, "PR_URL");
  // #2581: the PRs of the earlier release parts of the same issue, one line each.
  const earlier = (inputs.releasePrs || []).filter((r) => r.env.PR_URL !== url)
    .sort((a, b) => a.part - b.part).map((r) => `\n- ${r.env.PR_URL} (release part ${r.part})`).join("");

  const values = {
    "<PR_TITLE>": [sentence(fieldOrNone(env, "PR_TITLE"))],
    "<PR_URL>": [fixed(url + earlier), ...(note === "" ? [] : [fixed("\n"), ...labelledSegments(note)])],
    "<CLOSED_ISSUES_LIST>": closedIssuesList(outcome, homeRepo),
    "<CLOSED_ISSUE_OUTCOMES>": closedIssueOutcomeSegments(outcome, homeRepo),
    "<BUGS_FOUND>": blockSegments(notesSections.bugs),
    "<RELATED_TASKS>": blockSegments(notesSections.related),
    "<NEXT_TASKS>": blockSegments(notesSections.next),
    "<SUPERVISOR_ALERT_SUMMARY>": supervisorAlertSummary(supervisorState),
    "<SUPERVISOR_AUDIT_SUMMARY>": supervisorAuditSummary(supervisorState),
    "<SUPERVISOR_FINDINGS_DETAIL>": supervisorFindingsSegments(supervisorState),
  };
  for (const key of ["PR_NUMBER", "PR_STATE", "BRANCH", "WORKTREE_PATH", "CREATED_DATE", "BACKUP_MANIFEST_PATH", "BRANCH_DELETED"]) {
    values[`<${key}>`] = fieldOrNone(env, key);
  }
  for (const cat of CATEGORIES) values[`<${decisionKey(cat)}>`] = decisionSegments(env, cat);
  return fillTemplate(renderSkeleton(sessionId), values);
}

const renderFinalReport = (sessionId, inputs) => textOf(reportSegments(sessionId, inputs));

module.exports = { CATEGORIES, SECTIONS, renderSkeleton, reportSegments, renderFinalReport };
