#!/usr/bin/env node
"use strict";
// Tests: hooks/lib/sentinel-patterns/ask-protected.js, hooks/lib/ask-protected-guard.js, bin/print-ask-protected-sentinels
// Tags: TL2, ask-protected, sentinel, permissions, ssot, in-process, scope:issue-specific, pwsh-not-required
// #3262: the ask-protected sentinel set lives in one SSOT module. settings.json's permissions.ask
// `<<WORKFLOW_` rows must equal the SSOT askRow set both ways; no allow row may carry an ask-protected
// sentinel; and no line under skills/rules/agents/docs/hooks/bin (history.md, CHANGELOG.md and _archive
// exempt) may name an ask-protected sentinel together with `&&`, runCommands or runInTerminal. Unit tables
// pin askProtectedNamesIn, commandTextsOf, acceptedFormViolation, releaseApplies (CONFIRM_TESTS on and
// off) and the ask-protected guard's permits().

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
const SAVED_CONFIRM = process.env.CONFIRM_TESTS;
process.env.CONFIRM_TESTS = "off";
after(() => {
  if (SAVED_CONFIRM === undefined) delete process.env.CONFIRM_TESTS;
  else process.env.CONFIRM_TESTS = SAVED_CONFIRM;
  restore();
});

const ROOT = path.resolve(__dirname, "..", "..");
const SSOT = "hooks/lib/sentinel-patterns/ask-protected.js";
const GUARD = "hooks/lib/ask-protected-guard.js";
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));

// need(rel, name) — a missing module or export fails the case with the reason, not a harness crash.
function need(rel, name) {
  let mod;
  try {
    mod = require(path.join(ROOT, rel));
  } catch (e) {
    assert.fail(`${rel} is not loadable (not implemented yet?): ${e.message.split("\n")[0]}`);
  }
  assert.ok(mod && mod[name] !== undefined, `${rel} must export ${name}`);
  return mod[name];
}
const sentinelRows = (list) => (list || []).filter((r) => r.includes("<<WORKFLOW_"));
const rowName = (row) => (row.match(/<<WORKFLOW_([A-Z0-9_]+?)(?:\*|:)/) || [])[1];
const ASK_ROWS = sentinelRows(SETTINGS.permissions.ask);
// Names derived from settings.json alone, so the prose scan runs without the SSOT module.
const ASK_NAMES = ASK_ROWS.map(rowName);
const entriesOf = (v) => (Array.isArray(v) ? v : Object.values(v || {}));
const bare = (n) => String(n).replace(/^WORKFLOW_/, "");
const ask = (name, reason) => `echo "<<WORKFLOW_${name}: ${reason || "probe reason"}>>"`;
const PAUSE = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: probe pause>>"';

caseBegin("approval-rows-match-ssot-both-ways", "hooks/lib/sentinel-patterns/ask-protected.js");
test("settings.json ask <<WORKFLOW_ rows equal the SSOT askRow set both ways", () => {
  // #3267 S4: REVIEW_RESIDUAL_ACCEPTED_<step> adds one prefix row (24 -> 25).
  // #3093: RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED is retired (25 -> 24).
  // #3314: GLOSSARY_ACCEPTED is retired (24 -> 23).
  // #2929: PLAN_IMPACT_USER_VERDICT adds one row (23 -> 24).
  // #3085: EARLY_CHECK_ACCEPTED adds one row (24 -> 25).
  // #3334: SESSION_HANDOVER_SKIPPED adds one row (25 -> 26).
  assert.strictEqual(ASK_ROWS.length, 26, `26 ask rows expected, saw ${ASK_ROWS.length}`);
  assert.ok(!ASK_NAMES.includes("RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED"), "#3093: the retired sentinel has no ask row");
  const entries = entriesOf(need(SSOT, "ASK_PROTECTED"));
  const ssotRows = entries.map((e) => e.askRow).sort();
  assert.deepStrictEqual(ssotRows, [...ASK_ROWS].sort(), "askRow set == settings.json ask rows");
  const names = entries.map((e) => bare(e.name)).sort();
  assert.deepStrictEqual(names, [...ASK_NAMES].sort(), "SSOT names == ask row names");
  const prefixed = entries.filter((e) => e.prefix === true).map((e) => bare(e.name)).sort();
  assert.deepStrictEqual(prefixed, ["REENTRY_APPROVED_", "REVIEW_RESIDUAL_ACCEPTED_"], "the two prefix entries");
  const residual = entries.find((e) => bare(e.name) === "REVIEW_RESIDUAL_ACCEPTED_");
  assert.strictEqual(residual.acceptKind, "review-residual", "#3267: the residual entry carries acceptKind review-residual");
  const kinds = entries.filter((e) => e.acceptKind).map((e) => e.acceptKind).sort();
  assert.deepStrictEqual(kinds, ["reentry-approval", "review-residual", "review-tests-warnings",
    "run-tests-unrunnable"], "#3093: the 4 accept kinds (run-tests-baseline-unobserved retired)");
  assert.ok(!names.includes("RUN_TESTS_BASELINE_UNOBSERVED_ACCEPTED"), "#3093: the retired sentinel is out of ASK_PROTECTED");
  for (const e of entries) {
    assert.ok(Array.isArray(e.acceptedForms) && e.acceptedForms.length > 0, `${e.name}: acceptedForms`);
    for (const f of e.acceptedForms) assert.deepStrictEqual([f.tool, f.shape], ["Bash", "standalone-echo"], e.name);
  }
  const released = entries.filter((e) => (e.declaredReleases || []).length > 0);
  assert.deepStrictEqual(released.map((e) => bare(e.name)), ["WRITE_TESTS_NOT_NEEDED"], "only WRITE_TESTS has a release");
  assert.deepStrictEqual(released[0].declaredReleases.map((r) => [r.id, r.hook]), [["confirm-tests-off", "gate-plan-skip-sentinel"]]);
});
caseEnd();

caseBegin("retired-glossary-accept-is-in-no-definition", "hooks/lib/sentinel-patterns/ask-protected.js");
test("#3314 GLOSSARY_ACCEPTED is in no permission row, no SSOT entry and no sentinel pattern", () => {
  const { allow, ask: askList, deny } = SETTINGS.permissions;
  const rows = [].concat(allow || [], askList || [], deny || []).filter((r) => r.includes("GLOSSARY_ACCEPTED"));
  assert.deepStrictEqual(rows, [], "settings.json permission rows");
  const names = entriesOf(need(SSOT, "ASK_PROTECTED")).map((e) => bare(e.name));
  assert.ok(!names.includes("GLOSSARY_ACCEPTED"), "ASK_PROTECTED");
  const cmd = ask("GLOSSARY_ACCEPTED", "term=glossary drift — user accepted");
  assert.deepStrictEqual([...need(SSOT, "askProtectedNamesIn")(cmd)], [], "askProtectedNamesIn");
  const patterns = require(path.join(ROOT, "hooks/lib/sentinel-patterns.js"));
  assert.deepStrictEqual(Object.keys(patterns).filter((k) => k.startsWith("GLOSSARY_")), [], "sentinel-patterns exports");
  assert.strictEqual(patterns.isSentinel(cmd), false, "isSentinel");
  assert.strictEqual(patterns.isStrictSentinel(cmd), false, "isStrictSentinel");
});
caseEnd();

caseBegin("allow-rows-carry-no-ask-sentinel", "settings.json");
test("no permissions.allow row carries an ask-protected sentinel", () => {
  const exact = new Set(ASK_NAMES.filter((n) => !n.endsWith("_")));
  const offenders = sentinelRows(SETTINGS.permissions.allow).filter((row) => {
    const m = row.match(/<<WORKFLOW_([A-Z0-9_]+)/);
    const name = m ? m[1].replace(/\*$/, "") : "";
    return exact.has(name) || name.startsWith("REENTRY_APPROVED_") || name.startsWith("REVIEW_RESIDUAL_ACCEPTED_");
  });
  assert.deepStrictEqual(offenders, [], "allow rows with an ask-protected sentinel");
});
caseEnd();

// Line unit (detail plan ## Test design): a line is a hit when it names an ask-protected sentinel
// (`WORKFLOW_<NAME>`, in any shape — echo form, bare name, quoted) and also carries `&&`, runCommands or
// runInTerminal anywhere. A name followed by [A-Z0-9_] is a different sentinel (ISSUE_CLOSE_VERIFIED_END
// is not ISSUE_CLOSE_VERIFIED); the REENTRY_APPROVED_ prefix needs a step suffix.
const NAME_RES = ASK_NAMES.map((n) => new RegExp(n.endsWith("_") ? `WORKFLOW_${n}[a-z]` : `WORKFLOW_${n}(?![A-Z0-9_])`));
const FORM_RE = /&&|runCommands|runInTerminal/;
const lineHits = (line) => FORM_RE.test(line) && NAME_RES.some((re) => re.test(line));
// Append-only stream records and archives are exempt (rules/coding/file-split.md Pattern C).
const EXEMPT_BASENAMES = new Set(["history.md", "CHANGELOG.md"]);
const EXEMPT_DIRS = new Set(["_archive", "_archived", "node_modules"]);
function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXEMPT_DIRS.has(ent.name) || EXEMPT_BASENAMES.has(ent.name) || ent.name.startsWith(".")) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (/\.(md|js|sh|json|ps1|py)$/.test(ent.name) || !ent.name.includes(".")) out.push(p);
  }
  return out;
}

caseBegin("no-line-pairs-ask-sentinel-with-chain", "settings.json");
test("no line names an ask-protected sentinel together with &&, runCommands or runInTerminal", () => {
  // The scanner itself: echo form, bare name and prose all hit; a longer sentinel or a non-ask one does not.
  assert.ok(lineHits(`${PAUSE} && ${ask("USER_VERIFIED")}`), "scanner sees a chained echo form");
  assert.ok(lineHits(`runCommands: [${ask("REENTRY_APPROVED_run_tests")}]`), "scanner sees a runCommands form");
  assert.ok(lineHits("emit WORKFLOW_USER_VERIFIED through runInTerminal"), "scanner sees a bare name with runInTerminal");
  assert.ok(lineHits("never combine `<<WORKFLOW_CONFIRM_DETAIL: ...>>` with pipes / &&"), "prose on the same line is a hit");
  assert.ok(!lineHits(`${PAUSE} && echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: x>>"`), "longer name is not a hit");
  assert.ok(!lineHits(`${PAUSE} && echo "<<WORKFLOW_NEXT_STEP_RESUME: r>>"`), "a non-ask sentinel is not a hit");
  assert.ok(!lineHits(ask("USER_VERIFIED")), "the standalone form alone is not a hit");
  const hits = [];
  for (const top of ["skills", "rules", "agents", "docs", "hooks", "bin"]) {
    const dir = path.join(ROOT, top);
    if (!fs.existsSync(dir)) continue;
    for (const file of walk(dir, [])) {
      fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
        if (lineHits(line)) {
          hits.push(`${path.relative(ROOT, file)}:${i + 1}`);
        }
      });
    }
  }
  assert.deepStrictEqual(hits, [], "lines pairing an ask-protected sentinel with a non-accepted form");
});
caseEnd();

caseBegin("ask-protected-names-in", "hooks/lib/sentinel-patterns/ask-protected.js");
test("askProtectedNamesIn finds exact and prefix names and ignores longer sentinels", () => {
  const fn = need(SSOT, "askProtectedNamesIn");
  const names = (t) => [...fn(t)].map(bare).sort();
  const ROWS = [
    [ask("USER_VERIFIED"), ["USER_VERIFIED"]],
    [ask("ISSUE_CLOSE_VERIFIED"), ["ISSUE_CLOSE_VERIFIED"]],
    ['echo "<<WORKFLOW_ISSUE_CLOSE_VERIFIED_END: done>>"', []],
    [ask("REENTRY_APPROVED_run_tests"), ["REENTRY_APPROVED_"]],
    [ask("REVIEW_RESIDUAL_ACCEPTED_detail"), ["REVIEW_RESIDUAL_ACCEPTED_"]],
    [`${PAUSE} && ${ask("ABORT_ACCEPTED")}`, ["ABORT_ACCEPTED"]],
    [PAUSE, []],
    ["git status", []],
    ["", []],
  ];
  for (const [text, want] of ROWS) assert.deepStrictEqual(names(text), want, text);
});
caseEnd();

caseBegin("command-texts-of", "hooks/lib/sentinel-patterns/ask-protected.js");
test("commandTextsOf covers command tools, PowerShell and Monitor, and tolerates bad input", () => {
  const fn = need(SSOT, "commandTextsOf");
  const ROWS = [
    ["Bash", { command: "a" }, ["a"]],
    ["runInTerminal", { command: "a" }, ["a"]],
    ["runCommands", { commands: ["a", "", "b"] }, ["a", "b"]],
    ["PowerShell", { command: "a" }, ["a"]],
    ["Monitor", { command: "a" }, ["a"]],
    ["Read", { file_path: "x" }, []],
    ["Bash", {}, []],
    ["Bash", null, []],
  ];
  for (const [tool, input, want] of ROWS) assert.deepStrictEqual([...fn(tool, input)], want, `${tool} ${JSON.stringify(input)}`);
});
caseEnd();

caseBegin("accepted-form-violation", "hooks/lib/sentinel-patterns/ask-protected.js");
test("acceptedFormViolation accepts only the standalone Bash echo of an ask-protected sentinel", () => {
  const fn = need(SSOT, "acceptedFormViolation");
  const OK = [
    ["Bash", { command: ask("USER_VERIFIED") }],
    ["Bash", { command: ask("REENTRY_APPROVED_run_tests") }],
    ["Bash", { command: ask("REVIEW_RESIDUAL_ACCEPTED_review_security") }],
    ["Bash", { command: "git status" }],
    ["Bash", { command: `${PAUSE} && echo "<<WORKFLOW_NEXT_STEP_RESUME: r>>"` }],
  ];
  const BAD = [
    ["Bash", { command: `${PAUSE} && ${ask("USER_VERIFIED")}` }],
    ["Bash", { command: `${ask("CONFIRM_INTENT")}; echo done` }],
    ["runInTerminal", { command: ask("USER_VERIFIED") }],
    ["runCommands", { commands: [ask("USER_VERIFIED")] }],
    ["runCommands", { commands: [PAUSE, ask("ABORT_ACCEPTED")] }],
    ["PowerShell", { command: ask("USER_VERIFIED") }],
    ["Monitor", { command: ask("ENFORCE_WORKFLOW_OFF") }],
    ["Bash", { command: ` ${ask("USER_VERIFIED")}` }],
    ["Bash", { command: `\t${ask("USER_VERIFIED")}` }],
    ["Bash", { command: `${ask("USER_VERIFIED")} ` }],
    ["Bash", { command: `${ask("USER_VERIFIED")}\n` }],
  ];
  for (const [tool, input] of OK) assert.ok(!fn(tool, input), `accepted: ${tool} ${JSON.stringify(input)}`);
  for (const [tool, input] of BAD) {
    const why = fn(tool, input);
    assert.strictEqual(typeof why, "string", `violation: ${tool} ${JSON.stringify(input)}`);
    assert.ok(why.length > 0);
  }
});
caseEnd();

caseBegin("release-applies", "hooks/lib/sentinel-patterns/ask-protected.js");
test("releaseApplies(confirm-tests-off) holds only for a standalone Bash WRITE_TESTS_NOT_NEEDED", () => {
  const fn = need(SSOT, "releaseApplies");
  const wt = ask("WRITE_TESTS_NOT_NEEDED");
  assert.strictEqual(fn("confirm-tests-off", "Bash", { command: wt }), true, "standalone Bash, CONFIRM_TESTS=off");
  const NO = [
    ["confirm-tests-off", "runCommands", { commands: [wt] }],
    ["confirm-tests-off", "Bash", { command: `${PAUSE} && ${wt}` }],
    ["confirm-tests-off", "Bash", { command: ask("USER_VERIFIED") }],
    ["no-such-release", "Bash", { command: wt }],
  ];
  for (const [id, tool, input] of NO) assert.strictEqual(fn(id, tool, input), false, `${id} ${tool} ${JSON.stringify(input)}`);
});
caseEnd();

// withConfirmTests(value, fn) — runs fn with CONFIRM_TESTS pinned to value, then pins "off" back.
function withConfirmTests(value, fn) {
  process.env.CONFIRM_TESTS = value;
  try { return fn(); } finally { process.env.CONFIRM_TESTS = "off"; }
}

// The release is named for its precondition: with CONFIRM_TESTS=on pinned explicitly, confirm-tests-off
// must not apply, so the guard keeps WRITE_TESTS_NOT_NEEDED on the ask prompt.
caseBegin("confirm-tests-on-release-does-not-apply", "hooks/lib/sentinel-patterns/ask-protected.js");
test("CONFIRM_TESTS=on: releaseApplies(confirm-tests-off) is false and permits() refuses WRITE_TESTS_NOT_NEEDED", () => {
  const releaseApplies = need(SSOT, "releaseApplies");
  const permits = need(GUARD, "permits");
  const wt = ask("WRITE_TESTS_NOT_NEEDED");
  const input = { tool_name: "Bash", tool_input: { command: wt } };
  withConfirmTests("on", () => {
    assert.strictEqual(releaseApplies("confirm-tests-off", "Bash", { command: wt }), false, "releaseApplies under CONFIRM_TESTS=on");
    assert.strictEqual(permits(input, { release: "confirm-tests-off" }), false, "permits under CONFIRM_TESTS=on");
  });
  // Control: the same call under the pinned off still applies, so the on-row is not vacuous.
  assert.strictEqual(withConfirmTests("off", () => releaseApplies("confirm-tests-off", "Bash", { command: wt })), true, "control: off applies");
});
caseEnd();

caseBegin("guard-permits", "hooks/lib/ask-protected-guard.js");
test("permits() refuses non-object input and ask-protected commands without a matching release", () => {
  const permits = need(GUARD, "permits");
  const wt = ask("WRITE_TESTS_NOT_NEEDED");
  const rel = { release: "confirm-tests-off" };
  const NO = [
    [null], ["str"], [42], [[]],
    [{ tool_name: "Bash", tool_input: { command: ask("USER_VERIFIED") } }],
    [{ tool_name: "Bash", tool_input: { command: ask("USER_VERIFIED") } }, rel],
    [{ tool_name: "runCommands", tool_input: { commands: [wt] } }, rel],
    [{ tool_name: "PowerShell", tool_input: { command: ask("USER_VERIFIED") } }],
    [{ tool_name: "Monitor", tool_input: { command: ask("ENFORCE_WORKTREE_OFF") } }],
  ];
  const YES = [
    [{}],
    [{ tool_name: "Bash", tool_input: { command: "git status" } }],
    [{ tool_name: "Read", tool_input: { file_path: "x" } }],
    [{ tool_name: "AskUserQuestion", tool_input: { questions: [] } }],
    [{ tool_name: "Bash", tool_input: { command: wt } }, rel],
  ];
  for (const [input, opts] of NO) assert.strictEqual(permits(input, opts), false, JSON.stringify([input, opts]));
  for (const [input, opts] of YES) assert.strictEqual(permits(input, opts), true, JSON.stringify([input, opts]));
});
caseEnd();

// The stamp tool prints the same set settings.json carries: --settings-ask-rows as JSON literals with a
// trailing comma, --names as WORKFLOW_<name> (prefix entries with a `*`); anything else is a usage error.
caseBegin("print-ask-protected-sentinels", "bin/print-ask-protected-sentinels");
test("bin/print-ask-protected-sentinels prints the settings.json ask rows and names, and rejects a bad mode", () => {
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "bin", "print-ask-protected-sentinels"), ...args],
    { encoding: "utf8", timeout: 30000, windowsHide: true });
  const lines = (out) => out.split(/\r?\n/).filter(Boolean);
  const rows = run("--settings-ask-rows");
  assert.strictEqual(rows.status, 0, rows.stderr);
  const printed = lines(rows.stdout).map((l) => {
    assert.ok(l.endsWith(","), `row line ends with a comma: ${l}`);
    return JSON.parse(l.slice(0, -1));
  });
  assert.deepStrictEqual(printed.sort(), [...ASK_ROWS].sort(), "--settings-ask-rows == settings.json ask rows");
  const names = run("--names");
  assert.strictEqual(names.status, 0, names.stderr);
  const want = ASK_NAMES.map((n) => (n.endsWith("_") ? `WORKFLOW_${n}*` : `WORKFLOW_${n}`)).sort();
  assert.deepStrictEqual(lines(names.stdout).sort(), want, "--names == ask row names");
  const bad = run("--no-such-mode");
  assert.strictEqual(bad.status, 2, "an unknown mode exits 2");
  assert.match(bad.stderr, /usage: print-ask-protected-sentinels/);
  assert.strictEqual(bad.stdout, "", "an unknown mode prints nothing on stdout");
});
caseEnd();
