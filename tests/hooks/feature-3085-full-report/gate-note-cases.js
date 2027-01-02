"use strict";
// Fragment of tests/hooks/feature-3085-full-report.js (#3085): which lines of a blocking checker count as
// violations and which are only shown. The entry hands its fixture over with use(W) right after loading.
// The lines are the wording of the real checkers; keep them equal to the source named beside each.
const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { REPO } = require("./world");

const GATE = "agents-repo-gate-";
const PROMPT = "prompt-extraction";
const err = (text) => ({ err: text });
const textOfLine = (l) => (typeof l === "string" ? l : l.err);

let W = null;
let tree = null;
function cleanTree() {
  if (!tree) {
    const dir = W.tree("notes");
    W.write(dir, "src/ok.js", "const a = 1;\n");
    W.git(dir, ["add", "-A"]);
    tree = dir;
  }
  return tree;
}

// SUMMARIES[checker] — one violation line, and n => the lines that only count or explain it.
// bin/lib/check-on-demand-rules.js check(), bin/check-plans-artifacts main()
const STDOUT_SUMMARIES = {
  "check-on-demand-rules": {
    found: "RESERVED_PATH_EXISTS: rules/x.md — the reserved never-match path exists in the worktree",
    notes: (n) => ["", `${n} on-demand rules-injection violation(s). See docs/architecture/claude-code/rules-injection.md`],
  },
  "check-plans-artifacts": {
    found: "src/one.js:3: unregistered: wordzq.md",
    notes: (n) => [`check-plans-artifacts: ${n} violation(s); register the name or move the file to the session control dir (docs/architecture/claude-code/state-dirs.md)`],
  },
};
// bin/check-md-contracts/main.js, bin/check-root-names/main.js, bin/check-plans-dir-isolation/main.js run()
const STDERR_SUMMARIES = {
  "check-md-contracts": {
    found: "values: docs/x.md: wordzq",
    notes: (n) => [err(`check-md-contracts: ${n} violation(s). See docs/architecture/claude-code/md-contracts-check.md.`)],
  },
  "check-root-names": {
    found: "docs/y.md:9: wordzq",
    notes: (n) => [err(`check-root-names: ${n} violation(s). See docs or the classification table next to this gate.`)],
  },
  "check-plans-dir-isolation": {
    found: "STATE-UNPINNED: tests/x.sh",
    notes: (n) => [
      err(`check-plans-dir-isolation: ${n} violation(s). Pin WORKFLOW_STATE_DIR and WORKFLOW_PLANS_DIR once at top level before the first exec (rules/test/fixture-isolation.md).`),
      err(`check-plans-dir-isolation: ${n} fixture git guard violation(s). Write git -C "\${VAR:?}" and mark fragments (rules/test/fixture-isolation.md "Guard fixture git calls").`),
    ],
  },
};
// bin/check-session-id-ssot/main.js, bin/lib/check-migration-blocks/retired-tokens.js,
// bin/check-plans-dir-isolation/{classify,fixture-baseline}.js, bin/lib/prompt-extraction/cli.js
const INFORMATION = {
  "check-session-id-ssot": {
    found: "src/two.js:5: wordzq",
    notes: (n) => ["", `Retired session-id relay names reintroduced (${n}). Use CLAUDE_CODE_SESSION_ID; see docs/architecture/claude-code/session-id-resolution.md#retired-relay.`,
      "", `Direct session-id env reads bypass the SSOT resolver (${n}).`,
      "Call resolveSessionId() instead, or add an inline waiver:",
      "  // session-id-ssot: waived (<role>) — <why the resolver cannot be used here>",
      "See docs/architecture/claude-code/session-id-resolution.md."],
  },
  "check-migration-blocks": {
    found: "src/three.js:4: error: retired token 'wordzq' of migration m1 outside its temporary block",
    notes: (n) => [`EXCEPTED docs/old${n}.md: history`],
  },
  "check-plans-dir-isolation": {
    found: "G-over-baseline: tests/x.sh G-unguarded-git-C 4/3",
    notes: (n) => ["N-candidate: tests/y.sh", `N-baseline-stale: tests/z.sh G-unguarded-git-C ${n}/99`,
      `N-baseline-stale: tests/w.sh G-unguarded-git-C 0/${n}`, "N-baseline-bootstrap: tests/fixture-git-baseline.tsv"],
  },
  [PROMPT]: {
    found: "HARD: skills/x/SKILL.md:4: code fence of 12 lines (rules/prompt.md §1.5); move to skills/<name>/scripts/<verb>.sh",
    notes: () => ["## Prompt Extraction Review: PERFORMED (staged mode)", ""],
  },
};

// gatesOf(table, n) — stub answers of a table; n null leaves every note out.
const gatesOf = (table, n) => Object.fromEntries(Object.entries(table).map(([name, t]) => [name, { rc: 1, lines: [t.found, ...(n === null ? [] : t.notes(n))] }]));
const reportOf = (gates) => W.fullReport(cleanTree(), { gates }).json;
function rowOf(json, name) {
  const row = json.checks.find((c) => c.name === (name === PROMPT ? PROMPT : `${GATE}${name}`));
  assert.ok(row, `${name} has no row`);
  return row;
}
const isNote = (m) => m.startsWith("Note: ");
const counted = (row) => row.messages.filter((m) => !isNote(m));
const shown = (row) => row.messages.filter(isNote).map((m) => m.slice(6));

// notCounted(table) — one violation per checker, every note shown, and a hash that ignores the notes.
function notCounted(table) {
  const [one, nine, none] = [1, 9, null].map((n) => reportOf(gatesOf(table, n)));
  for (const [name, t] of Object.entries(table)) {
    const row = rowOf(one, name);
    assert.strictEqual(row.verdict, "block", name);
    assert.deepStrictEqual(counted(row), [t.found], `${name}: the counted lines`);
    assert.deepStrictEqual(shown(row), t.notes(1).map((l) => textOfLine(l).trim()).filter(Boolean), `${name}: the shown notes`);
  }
  assert.strictEqual(nine.set_hash, one.set_hash, "a number in a note changed the hash");
  assert.strictEqual(none.set_hash, one.set_hash, "the presence of a note changed the hash");
}

caseBegin("a-summary-on-stdout-is-a-note", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("a summary line on stdout is shown as a note, not counted and not hashed", () => notCounted(STDOUT_SUMMARIES));
caseEnd();

caseBegin("a-summary-on-stderr-is-a-note", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("a summary line on stderr is shown as a note, not counted and not hashed", () => notCounted(STDERR_SUMMARIES));
caseEnd();

caseBegin("guidance-and-information-lines-are-notes", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("guidance, exceptions, informational lines and the prompt-extraction heading are notes", () => notCounted(INFORMATION));
caseEnd();

// bin/check-session-id-ssot/main.js clears(), bin/check-plans-artifacts judgedTable()
caseBegin("a-diagnostic-on-stderr-is-a-note", "hooks/pre-commit.d/full-report.js");
test("a diagnostic on stderr is shown and does not change the hash", () => notCounted({
  "check-session-id-ssot": { found: "src/two.js:5: wordzq", notes: (n) => [err(`[test-language-registry] bash.envClearLine: part file missing: bin/lib/p${n}.js`)] },
  "check-plans-artifacts": { found: "src/one.js:3: unregistered: wordzq.md", notes: (n) => [err(`check-plans-artifacts: no hooks/lib/t.js under /r${n}; fallback to the checker-side tables`)] },
  [PROMPT]: { found: "HARD: skills/x/SKILL.md:4: wordzq", notes: (n) => [err(`note on stderr ${n}`)] },
}));
caseEnd();

// bin/check-root-names/main.js and bin/check-session-id-ssot/main.js: the rc 2 exits
caseBegin("an-error-exit-counts-every-line", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("the stderr lines of a gate that ended rc 2 are violations", () => {
  const lines = {
    "check-root-names": ["check-root-names: the index does not hold bin/check-root-names/classification.json"],
    "check-session-id-ssot": ["usage: check-session-id-ssot.sh [--staged] [file ...]", "check-session-id-ssot: unknown option: --x"],
  };
  const json = reportOf(Object.fromEntries(Object.entries(lines).map(([name, l]) => [name, { rc: 2, lines: l.map(err) }])));
  for (const [name, l] of Object.entries(lines)) {
    assert.strictEqual(rowOf(json, name).verdict, "block", name);
    assert.deepStrictEqual(rowOf(json, name).messages, l, name);
  }
});
caseEnd();

caseBegin("a-block-with-notes-only-is-one-violation", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("a checker that blocks with a summary only is one violation named by what it checks", () => {
  const { AGENTS_REPO_GATES } = require(path.join(REPO, "hooks", "pre-commit.d", "registry.js"));
  const tables = { ...STDOUT_SUMMARIES, ...STDERR_SUMMARIES, [PROMPT]: INFORMATION[PROMPT] };
  const json = reportOf(Object.fromEntries(Object.entries(tables).map(([name, t]) => [name, { rc: 1, lines: t.notes(1) }])));
  for (const name of Object.keys(tables)) {
    const row = rowOf(json, name);
    assert.strictEqual(row.verdict, "block", name);
    assert.strictEqual(counted(row).length, 1, `${name}: ${row.messages.join(" | ")}`);
    assert.ok(shown(row).length > 0, `${name}: the summary is lost`);
    if (name !== PROMPT) assert.strictEqual(counted(row)[0], AGENTS_REPO_GATES.find((g) => g.name === `${GATE}${name}`).what);
  }
});
caseEnd();

caseBegin("a-violation-that-quotes-a-note-still-counts", "hooks/pre-commit.d/checks/agents-repo-gates.js");
test("a path:line violation whose text quotes a summary or another note is counted", () => {
  const quoting = Object.values({ ...STDOUT_SUMMARIES, ...STDERR_SUMMARIES, ...INFORMATION })
    .flatMap((t) => t.notes(3)).map((l) => textOfLine(l).trim()).filter(Boolean).concat("3 violation(s). See docs/x.md")
    .map((text, i) => `docs/x.md:${i + 1}: ${text}`);
  const json = reportOf({ "check-md-contracts": { rc: 1, lines: quoting }, [PROMPT]: { rc: 1, lines: quoting } });
  for (const name of ["check-md-contracts", PROMPT]) assert.deepStrictEqual(rowOf(json, name).messages, quoting, name);
});
caseEnd();

// The number of calls over the baseline belongs to the violation; only a position's line number is dropped.
caseBegin("a-number-in-a-gate-violation-changes-the-hash", "hooks/pre-commit.d/full-report.js");
test("a number in a gate's violation line changes the hash, its position line number does not", () => {
  const hash = (count, at) => reportOf({ "check-plans-dir-isolation": { rc: 1, lines: [
    `G-over-baseline: tests/x.sh G-unguarded-git-C ${count}/3`, `G-unguarded-git-C: tests/x.sh:${at}: git -C "$d" add a`] } }).set_hash;
  const base = hash(4, 10);
  assert.notStrictEqual(hash(5, 10), base, "the count");
  assert.strictEqual(hash(4, 11), base, "the position");
});
caseEnd();

caseBegin("no-argument-keeps-the-notes-in-place", "hooks/pre-commit.d/main.js");
test("without the flag the notes stay on stdout in the order they were written", () => {
  const contracts = STDERR_SUMMARIES["check-md-contracts"];
  const lines = [err("first on stderr"), contracts.found, "EXCEPTED docs/old.md: history", "docs/y.md:8: wordzq", ...contracts.notes(2)];
  for (const name of ["check-md-contracts", PROMPT]) {
    const r = W.main(cleanTree(), [], { gates: { [name]: { rc: 1, lines } } });
    assert.strictEqual(r.status, 1, name);
    const printed = r.stdout.replace(/\r/g, "").split("\n");
    assert.deepStrictEqual(printed.slice(0, lines.length + 1), [...lines.map(textOfLine), ""], name);
    assert.match(printed[lines.length + 1], /^Commit blocked: /, name);
    assert.ok(!r.stdout.includes("Note: "), name);
    assert.deepStrictEqual(r.stderr.split(/\r?\n/).filter((l) => l && !l.startsWith("pre-commit-section: ")), [], name);
  }
});
caseEnd();

module.exports = { use(world) { W = world; } };
