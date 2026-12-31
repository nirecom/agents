"use strict";

// Value checks: a vocabulary or number owned by code (the SSOT) must match the copy a prompt or
// doc carries. Each check reads the expected value from the SSOT, never from a list kept here.

const md = require("./md");
const { sameSet, fmt } = md;

// tableAfter(text, marker) → the rows (header first) of the first table at or below the line that
// starts with marker.
function tableAfter(text, marker) {
  const all = md.lines(text);
  const at = all.findIndex((l) => l.startsWith(marker));
  if (at < 0) return null;
  let i = at;
  while (i < all.length && !all[i].trim().startsWith("|")) i++;
  const block = [];
  while (i < all.length && all[i].trim().startsWith("|")) block.push(all[i++]);
  return md.rows(block);
}

function offClearance(tree) {
  const file = "skills/enforce-workflow-off/SKILL.md";
  const want = tree.module("hooks/lib/off-clearance-invocation.js").OFF_CLEARANCE_INVOCATION;
  return tree.need(file).includes(want) ? [] : [{ file, message: `lacks the OFF-clearance invocation ${want}` }];
}

function glossaryCategories(tree) {
  const file = "rules/docs/glossary.md";
  const want = tree.module("hooks/lib/intent-glossary.js").CATEGORIES;
  const body = md.section(tree.need(file), "Category") || [];
  const got = body.map((l) => /^`([a-z-]+)`:/.exec(l)).filter(Boolean).map((m) => m[1]);
  return sameSet(want, got) ? [] : [{ file, message: `## Category lists ${fmt(got)}, intent-glossary.js CATEGORIES is ${fmt(want)}` }];
}

const globRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}$`);

function glossaryPaths(tree) {
  const file = "rules/docs/glossary.md";
  const fm = md.frontmatter(tree.need(file)) || {};
  const globs = [].concat(fm.paths || []).map(globRe);
  const glossary = tree.files.filter((rel) => rel === "docs/glossary.md" || /^docs\/glossary\/[^/]+$/.test(rel));
  return glossary.filter((rel) => !globs.some((re) => re.test(rel))).map((rel) => ({ file, message: `frontmatter paths do not cover ${rel}` }));
}

const VERDICT_SRC = "bin/github-issues/lib/validate-review-verdict.js";
const CASCADE = "skills/_shared/issue-verdict-cascade.md";
const SURVEY_WORKER = "agents/issue-create-survey-worker.md";

function sameFix(tree) {
  const v = tree.module(VERDICT_SRC);
  const out = [];
  const rows = tableAfter(tree.need(CASCADE), "| verdict | same_fix |") || [];
  const got = new Map(rows.slice(1).map((c) => [md.backticks(c[0])[0], md.backticks(c[1] || "")[0]]));
  for (const verdict of v.VERDICTS) {
    const want = String(v.SAME_FIX_BY_VERDICT[verdict]);
    if (got.get(verdict) !== want) out.push({ file: CASCADE, message: `same_fix of ${verdict} reads ${got.get(verdict)}, SAME_FIX_BY_VERDICT has ${want}` });
  }
  for (const verdict of got.keys()) {
    if (!v.VERDICTS.includes(verdict)) out.push({ file: CASCADE, message: `same_fix table names ${verdict}, not a reviewer verdict` });
  }
  return out;
}

// surveySchema: the survey worker's JSON example spells the validator's enums and schema version.
function surveySchema(tree) {
  const v = tree.module(VERDICT_SRC);
  const text = tree.need(SURVEY_WORKER);
  const enumOf = (key) => {
    const m = new RegExp(`"${key}": "([a-z|-]+)"`).exec(text);
    return m ? m[1].split("|") : null;
  };
  const out = [];
  const add = (message) => out.push({ file: SURVEY_WORKER, message });
  for (const [key, want] of [["verdict", v.VERDICTS], ["relation_status", v.RELATION_STATUSES], ["state", v.ISSUE_STATES]]) {
    const got = enumOf(key);
    if (!got || !sameSet(want, got)) add(`"${key}" example lists ${fmt(got || [])}, the validator accepts ${fmt(want)}`);
  }
  if (!text.includes(`"schema_version": ${v.SCHEMA_VERSION}`)) add(`example lacks "schema_version": ${v.SCHEMA_VERSION}`);
  if (!text.includes(CASCADE)) add(`does not reference ${CASCADE}`);
  return out;
}

function contractBJournal(tree) {
  const file = "skills/_shared/codex-review-loop/exit-codes.md";
  const src = "bin/lib/codex-review-loop/journal-gate.sh";
  const rows = tableAfter(tree.need(file), "**Contract B") || [];
  const yes = rows.slice(1).filter((c) => c[c.length - 1] === "yes").map((c) => c[0]);
  const m = /bj_round_counts\(\)\s*\{[\s\S]*?case[^\n]*\n\s*([0-9|]+)\)\s*return 0/.exec(tree.need(src));
  if (!m) return [{ file: src, message: "cannot find the counting case of bj_round_counts" }];
  const got = m[1].split("|");
  return sameSet(yes, got) ? [] : [{ file, message: `Contract B Verdict=yes exits ${fmt(yes)}, bj_round_counts counts ${fmt(got)}` }];
}

function reviewSeverities(tree) {
  const file = "rules/mid-workflow-findings.md";
  const want = [...new Set(Object.values(tree.module("bin/lib/finding-rules.js").REVIEW_SEVERITIES))];
  const m = /--severity ([a-z|-]+)/.exec(tree.need(file));
  const got = m ? m[1].split("|") : [];
  return sameSet(want, got) ? [] : [{ file, message: `--severity lists ${fmt(got)}, REVIEW_SEVERITIES values are ${fmt(want)}` }];
}

function auditTriggers(tree) {
  const file = "agents/supervisor-audit.md";
  const t = tree.module("hooks/lib/audit-triggers.js");
  const text = tree.need(file);
  return [t.STEP_COMPLETE_PREFIX, t.PRE_CONFIRM_PREFIX, t.SEVERITY_THRESHOLD_PREFIX]
    .filter((p) => !text.includes(`\`${p}<`))
    .map((p) => ({ file, message: `lacks the audit cause form \`${p}<...>\`` }));
}

function signalIds(tree) {
  const file = "skills/_shared/judge-task-complexity.md";
  const r = tree.module("hooks/workflow-state/complexity-routing.js");
  const got = md.headings(tree.need(file), 3);
  const want = [...r.SIGNAL_IDS, r.UNDECIDABLE_SIGNAL];
  const out = want.filter((id) => !got.includes(id)).map((id) => ({ file, message: `no ### ${id} definition` }));
  return out.concat(got.filter((h) => /^S\d/.test(h) && !want.includes(h)).map((h) => ({ file, message: `### ${h} is not a signal of complexity-routing.js` })));
}

function finalizeSchemaVersion(tree) {
  const file = "docs/architecture/claude-code/worker-dispatch/close-family.md";
  const want = tree.module("bin/worker-dispatch/workers/issue-close-finalize/state.js").SCHEMA_VERSION;
  const text = tree.need(file);
  const out = [];
  for (const m of text.matchAll(/"schema_version": (\d+)/g)) {
    if (Number(m[1]) !== want) out.push({ file, message: `example "schema_version": ${m[1]}, state.js SCHEMA_VERSION is ${want}` });
  }
  for (const m of text.matchAll(/`=== (\d+)` only/g)) {
    if (Number(m[1]) !== want) out.push({ file, message: `schema_version row says === ${m[1]}, state.js SCHEMA_VERSION is ${want}` });
  }
  if (!/"schema_version": \d+/.test(text)) out.push({ file, message: "no schema_version example" });
  return out;
}

function failOpenDeclarers(tree) {
  const file = "docs/architecture/claude-code/settings/hook-timeout.md";
  const bullet = md.lines(tree.need(file)).find((l) => l.includes("**Fail-open exception**")) || "";
  const named = md.backticks(bullet).filter((t) => /^hooks\/.+\.js$/.test(t));
  const callers = tree.files.filter((rel) => /^hooks\/.+\.js$/.test(rel) && !rel.endsWith("limited-child-process.js") && /\bfailOpenOnTimeout\b/.test(tree.read(rel) || ""));
  const out = callers.filter((rel) => !named.includes(rel)).map((rel) => ({ file, message: `${rel} passes failOpenOnTimeout but the Fail-open exception does not name it` }));
  return out.concat(named.filter((rel) => !callers.includes(rel)).map((rel) => ({ file, message: `Fail-open exception names ${rel}, which never passes failOpenOnTimeout` })));
}

function codegraphTools(tree) {
  const file = "skills/_shared/codegraph-usage.md";
  const allow = (tree.json("settings.json").permissions || {}).allow || [];
  const text = tree.need(file);
  return allow.filter((t) => /^mcp__codegraph__/.test(t) && !text.includes(t)).map((t) => ({ file, message: `does not name the allowed tool ${t}` }));
}

function planHeadings(tree) {
  const c = tree.module("hooks/lib/plan-schema.js").CANONICAL_SECTIONS;
  const out = [];
  const scope = "bin/detect-scope-change.sh";
  for (const m of tree.need(scope).matchAll(/\^## ([A-Za-z][^'\\]*)/g)) {
    if (!c.outline.includes(m[1])) out.push({ file: scope, message: `greps "## ${m[1]}", not an outline section of plan-schema.js` });
  }
  for (const [file, kind] of [["agents/outline-planner.md", "outline"], ["agents/detail-planner.md", "detail"]]) {
    if (!c[kind].includes("Upstream objections")) out.push({ file, message: `plan-schema.js ${kind} has no Upstream objections section` });
    else if (!tree.need(file).includes("## Upstream objections")) out.push({ file, message: "lacks the ## Upstream objections heading" });
  }
  return out;
}

function alertEligiblePhase(tree) {
  const phases = tree.module("hooks/lib/supervisor-state-schema.js").ALERT_ELIGIBLE_PHASE_VALUES.filter(Boolean);
  return ["skills/session-close/scripts/session-close-driver.js", "skills/worktree-end/scripts/worktree-end-driver.js"].flatMap((file) => {
    const set = md.captured(tree.need(file), /"--set-alert-eligible-phase"[:,] "(\w+)"/g);
    if (set.length === 0) return [{ file, message: "sets no --set-alert-eligible-phase" }];
    return set.filter((p) => !phases.includes(p)).map((p) => ({ file, message: `--set-alert-eligible-phase ${p} is not in ALERT_ELIGIBLE_PHASE_VALUES` }));
  });
}

module.exports = {
  checks: {
    "off-clearance": offClearance,
    "glossary-categories": glossaryCategories,
    "glossary-paths": glossaryPaths,
    "same-fix": sameFix,
    "survey-schema": surveySchema,
    "contract-b-journal": contractBJournal,
    "review-severities": reviewSeverities,
    "audit-triggers": auditTriggers,
    "signal-ids": signalIds,
    "finalize-schema-version": finalizeSchemaVersion,
    "fail-open-declarers": failOpenDeclarers,
    "codegraph-tools": codegraphTools,
    "plan-headings": planHeadings,
    "alert-eligible-phase": alertEligiblePhase,
  },
};
