"use strict";

// Procedure contracts: the names, grammars and dispatch sets a shared procedure writes out,
// against the code that parses or produces them.

const md = require("./md");

const PAUSE = "skills/_shared/codex-review-loop/upstream-inconsistency-pause.md";
const PROMOTION = "skills/_shared/notes-promotion.md";

function upstreamPause(tree) {
  const out = [];
  const add = (file, message) => out.push({ file, message });
  const tool = "bin/review-loop-upstream";
  const toolText = tree.need(tool);
  const arms = md.captured(toolText, /^\s+([a-z][a-z-]*)\)\s+cmd_\w+ ;;/gm);
  if (arms.length === 0) add(tool, "cannot find the subcommand arms");
  for (const file of tree.files.filter(md.isPrompt)) {
    for (const sub of md.captured(tree.read(file) || "", /review-loop-upstream"? ([a-z][a-z-]+) --/g)) {
      if (!arms.includes(sub)) add(file, `calls review-loop-upstream ${sub}, which is no subcommand of the tool`);
    }
  }
  const text = tree.need(PAUSE);
  for (const sub of arms.filter((s) => !new RegExp(`\\b${s}\\b`).test(text))) add(PAUSE, `never mentions the subcommand ${sub}`);
  const b = tree.module("hooks/lib/upstream-b-source.js");
  if (!text.includes(`metadata.source=${b.DIALOG_ID}`)) add(PAUSE, `lacks metadata.source=${b.DIALOG_ID}`);
  const grammar = /`(~v1;[^`]+)`/.exec(text);
  if (!grammar) add(PAUSE, "has no ~v1 payload grammar");
  else {
    const sample = grammar[1].replace("[,...]", "").replace("<format>", b.FORMATS[0]).replace(/<(cycle|reentry|round)>/g, "1")
      .replace("<kind>", b.KINDS[0]).replace("<id>", "C1").replace("<b_return_step>", b.STEPS[0]);
    if (b.decode(`${b.DIALOG_ID}${sample}`) === null) add(PAUSE, `the payload grammar ${grammar[1]} does not decode with upstream-b-source.js`);
  }
  out.push(...md.setDiff(PAUSE, "q item kinds", md.captured(text, /`([a-z-]+):[CO]<n>`/g), [...b.KINDS]));
  const formats = md.rows(md.section(text, "A and D: who revises what") || []).slice(1).map((c) => c[0].replace(/`/g, ""));
  out.push(...md.setDiff(PAUSE, "reviser table formats", formats, [...b.FORMATS]));
  const header = /list columns:([\s\S]*?)\nEOF/.exec(toolText);
  const columns = header ? header[1].trim().split(/\s+/) : [];
  for (const [re, name] of [[/`ask` rows \(column (\d+)\)/, "class(ask|auto-a)"], [/from column (\d+)/, "<kind>:<id>"]]) {
    const m = re.exec(text);
    const at = columns.indexOf(name) + 1;
    if (!m || at === 0 || Number(m[1]) !== at) add(PAUSE, `column of ${name}: the md says ${m ? m[1] : "nothing"}, the list header of ${tool} says ${at}`);
  }
  return out;
}

function upstreamCauses(tree) {
  const file = "skills/_shared/priority-hierarchy/tag.md";
  const src = "bin/lib/concern-ledger/upstream-recommend.sh";
  const arms = /^\s*((?:(?:deviation|upstream)-[a-z]+\|?)+)\)/gm;
  const want = [...new Set(md.captured(tree.need(src), arms).flatMap((a) => a.split("|")))];
  const got = md.captured(tree.need(file), /\b((?:deviation|upstream)-(?:add|relax|remove|reinterpret|gap|conflict|infeasible))\b/g);
  return md.setDiff(file, "upstream-inconsistency causes", got, want);
}

function rawFileNames(tree) {
  const { rawFileName, RAW_PREFIX } = tree.module("bin/lib/codex-review-loop-actions.js");
  const out = [];
  const prefixes = Object.values(RAW_PREFIX);
  for (const file of tree.files.filter(md.isPrompt)) {
    for (const m of (tree.read(file) || "").matchAll(/<session-id>-([a-z-]*)codex-round-/g)) {
      if (!prefixes.includes(m[1])) out.push({ file, message: `names ${m[0]}..., no format of rawFileName has that prefix` });
    }
  }
  const table = "skills/_shared/codex-review-loop/exit-codes.md";
  const rows = tree.need(table).split(/\r?\n/).map(md.cells).filter((c) => c && c.length === 2 && c[1].includes("codex-round-"));
  const got = rows.map((c) => `${c[0].replace(/`/g, "")} ${c[1].replace(/`/g, "")}`);
  const want = Object.keys(RAW_PREFIX).map((f) => `${f} ${rawFileName(f, "<session-id>", "<N>")}`);
  return out.concat(md.setDiff(table, "RAW_FILE naming table", got, want));
}

function notesPromotion(tree) {
  const out = [];
  const add = (file, message) => out.push({ file, message });
  const { CALLERS } = tree.module("bin/worktree-notes-triage/resolve.js");
  const got = [];
  for (const file of tree.files.filter((rel) => /^skills\/[^/]+\/SKILL\.md$/.test(rel))) {
    const text = tree.read(file) || "";
    const callers = md.captured(text, /worktree-notes-triage\.js" resolve --caller ([\w-]+)/g);
    if (callers.length > 0 && !text.includes(PROMOTION)) add(file, `resolves the notes path but never names ${PROMOTION}`);
    got.push(...callers);
  }
  out.push(...md.setDiff("bin/worktree-notes-triage/resolve.js", "resolve --caller values of the skills", got, [...CALLERS]));
  const text = tree.need(PROMOTION);
  const skips = md.captured(tree.need("bin/worktree-notes-triage/resolve.js"), /skipReason: "([\w-]+)"/g);
  const named = md.captured((md.lines(text).find((l) => l.includes("`skipReason` is")) || "").split(");")[0], /`(\w+(?:-\w+)+)`/g);
  if (named.length === 0) add(PROMOTION, "names no skipReason value");
  for (const s of named.filter((v) => !skips.includes(v))) add(PROMOTION, `skipReason ${s} is not returned by resolve.js`);
  const id = /const DIALOG_ID = "([^"]+)"/.exec(tree.need("bin/worktree-notes-triage/consult/plan.js"));
  if (!id || !text.includes(`metadata.source=${id[1]}`)) add(PROMOTION, `lacks metadata.source=${id ? id[1] : "<DIALOG_ID of consult/plan.js>"}`);
  const verbs = /const VERBS = \{([^}]*)\}/.exec(tree.need("bin/worktree-notes-triage/consult/index.js"));
  const known = verbs ? verbs[1].split(",").map((v) => v.trim()).filter(Boolean) : [];
  const used = md.captured(text, /\bconsult (\w+)/g);
  if (used.length === 0) add(PROMOTION, "calls no consult verb");
  for (const v of used.filter((x) => !known.includes(x))) add(PROMOTION, `consult ${v} is not a verb of consult/index.js`);
  const groups = md.captured(tree.need("bin/worktree-notes-triage/groups.js"), /(autoHigh|finalList|overflow|discard|testFailureHandoff): \[\]/g);
  if (groups.length === 0) add("bin/worktree-notes-triage/groups.js", "cannot find the group names");
  for (const g of groups.filter((x) => !text.includes(x))) add(PROMOTION, `never names the group ${g}`);
  return out;
}

function sweepHub(tree) {
  const file = "skills/sweep/SKILL.md";
  const text = tree.need(file);
  const fm = md.frontmatter(text) || {};
  const described = md.captured(String(fm.description || ""), /\/(sweep-[\w-]+)/g);
  const invoked = md.captured(text, /^SW-\d+\. Invoke `\/(sweep-[\w-]+)`/gm);
  const out = md.setDiff(file, "sub-skills invoked by SW steps (code = the frontmatter description)", invoked, described);
  for (const name of new Set([...described, ...invoked])) {
    const child = `skills/${name}/SKILL.md`;
    const childText = tree.read(child);
    if (childText === null) out.push({ file, message: `dispatches /${name}, but ${child} does not exist` });
    else if (md.frontmatter(childText)?.["user-invocable"] !== "true") out.push({ file: child, message: "a sweep hub sub-skill must be user-invocable: true" });
  }
  const numbers = md.captured(text, /^SW-(\d+)\./gm).map(Number);
  if (numbers.some((n, i) => n !== i + 1)) out.push({ file, message: `SW step numbers are not contiguous: ${numbers.join(", ")}` });
  return out;
}

function scannerInputContract(tree) {
  const file = "skills/review-code-security/SKILL.md";
  const agent = "agents/security-scanner.md";
  const keys = md.captured(tree.need(file), /its `(\w+)` key/g);
  const contract = md.captured((md.section(tree.need(agent), "Input contract") || []).join("\n"), /^- `(\w+)`/gm);
  if (keys.length === 0 || contract.length === 0) return [{ file, message: "cannot find the JSON prompt keys or the input contract" }];
  return keys.filter((k) => !contract.includes(k)).map((k) => ({ file, message: `sets the ${k} key, which the input contract of ${agent} does not have` }));
}

const REVIEWERS = [["outline-reviewer", "outline-plan"], ["detail-reviewer", "detail-plan"], ["plan-security-reviewer", "security-plan"], ["test-reviewer", "test-review"]];

function verdictTokens(tree) {
  const verdicts = tree.module("bin/lib/codex-review-loop/review-rounds.js").NON_APPROVED_VERDICT;
  const severities = Object.keys(tree.module("bin/lib/finding-rules.js").REVIEW_SEVERITIES).filter((s) => !s.startsWith("NOT"));
  return REVIEWERS.flatMap(([agent, format]) => {
    const file = `agents/${agent}.md`;
    const text = tree.need(file);
    const want = ["APPROVED", ...[].concat(verdicts[format])].concat(severities.map((s) => `[${s}]`));
    return want.filter((t) => !text.includes(t)).map((t) => ({ file, message: `lacks the verdict/severity token ${t}` }));
  });
}

function reviewTestsExits(tree) {
  const file = "skills/review-tests/SKILL.md";
  const src = "skills/review-tests/scripts/run-codex-review-loop.sh";
  // The wrapper's own codes are 8 and up; lower codes are passed through from the loop.
  const own = md.captured(tree.need(src), /^[^#\n]*\bexit (\d+)\b/gm).filter((c) => Number(c) >= 8);
  const named = md.lines(tree.need(file)).filter((l) => /^- exit \d+/.test(l)).flatMap((l) => md.captured(l.split("→")[0], /exit (\d+)/g));
  const map = /const NAMES = \{([^}]*)\}/.exec(tree.need("bin/lib/codex-review-loop-actions.js"));
  const known = map ? md.captured(map[1], /(\d+):/g) : [];
  const out = own.filter((c) => !named.includes(c)).map((c) => ({ file, message: `does not say what exit ${c} of the wrapper does` }));
  if (own.length === 0) out.push({ file: src, message: "cannot find the wrapper's own exit codes" });
  return out.concat(named.filter((c) => !known.includes(c)).map((c) => ({ file, message: `names exit ${c}, which next-action does not know` })));
}

module.exports = {
  checks: {
    "upstream-pause": upstreamPause,
    "upstream-causes": upstreamCauses,
    "raw-file-names": rawFileNames,
    "notes-promotion": notesPromotion,
    "sweep-hub": sweepHub,
    "scanner-input-contract": scannerInputContract,
    "verdict-tokens": verdictTokens,
    "review-tests-exits": reviewTestsExits,
  },
};
