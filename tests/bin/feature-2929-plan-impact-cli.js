// Tests: bin/workflow/plan-impact, bin/workflow/lib/plan-impact/input.js, bin/workflow/lib/plan-impact/reply.js, bin/workflow/lib/plan-impact/plan-diff.js
// Tags: layer:TL2, scope:issue-specific, workflow, plan-impact, cli
"use strict";
// #2929: the judge's input file and the strict reading of the judge's reply.
// TL3 gap (what this test does NOT catch):
// - a real plan-impact-judge subagent reading the input and answering in the reply form
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via bin/check-verification-gate.sh category: skill-orchestration.

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { test, after } = require("node:test");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const restore = isolate();
const P = require("../hooks/feature-2929-plan-impact/fixture");

const { X, F, E } = P;
after(() => { E.cleanup(); restore(); });

const CLI = path.join(F.ROOT, "bin", "workflow", "plan-impact");
// cli(args) -> { status, out, stdout }; a missing entry point is a failure, never a refusal.
function cli(...args) {
  assert.ok(fs.existsSync(CLI), "not implemented: bin/workflow/plan-impact does not exist");
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd: E.REPO, env: X.childEnv(E), encoding: "utf8", timeout: 60000 });
  const out = `${r.stdout}${r.stderr}`;
  assert.ok(!r.error && !/Cannot find module|\n\s+at .+:\d+:\d+/.test(out), `the command crashed: ${out.slice(0, 500)}`);
  return { status: r.status, out, stdout: String(r.stdout) };
}
const input = (sid) => cli("input", "--session", sid);
function record(sid, lines) {
  const file = path.join(E.BASE, `reply-${sid}.txt`);
  fs.writeFileSync(file, `${lines.join("\n")}\n`);
  return cli("record", "--session", sid, "--reply-file", file);
}
const inputPath = (sid) => path.join(P.controlDir(sid), `plan-impact-input-${P.keyOf(sid)}.md`);
const inputFiles = (sid) => fs.readdirSync(P.controlDir(sid)).filter((f) => f.startsWith("plan-impact-input-"));
const head = (key, result, to) => `PLAN_IMPACT: key=${key} result=${result} return_step=${to}`;
const REASON = "REASON: the changed goal is named in one test";
const fix = (step) => `FIX: ${step} | tests/a.js | rename the goal`;

// The branch under test: one committed, one staged and one untracked change since its recorded base.
const base = P.git(E.REPO, ["rev-parse", "HEAD"]);
const CHANGED = { "committed-change.js": "BODY-ALPHA", "tests/staged-change.js": "BODY-BRAVO", "untracked-change.js": "BODY-CHARLIE" };
fs.mkdirSync(path.join(E.REPO, "tests"));
for (const [name, body] of Object.entries(CHANGED)) fs.writeFileSync(path.join(E.REPO, name), `// ${body}\n`);
P.git(E.REPO, ["add", "committed-change.js"]);
P.git(E.REPO, ["commit", "-q", "-m", "change"]);
P.git(E.REPO, ["add", "tests/staged-change.js"]);
const setBase = (sid, oid) => F.setTop(sid, { merge_base_baseline: { base: oid, branch: null, repo_root: E.REPO, source: "recorded-baseline" } });

caseBegin("input-file", "bin/workflow/lib/plan-impact/input.js");
test("input writes the file named after the key and prints its path", () => {
  const sid = P.due("i");
  setBase(sid, base);
  const r = input(sid);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(F.fwd(r.stdout).includes(F.fwd(inputPath(sid))), `path not printed: ${r.stdout}`);
  const text = fs.readFileSync(inputPath(sid), "utf8");
  for (const t of ["intent v1", "intent v2", ...Object.keys(CHANGED)]) assert.ok(F.fwd(text).includes(t), `the input lacks ${t}`);
  for (const body of Object.values(CHANGED)) assert.ok(!text.includes(body), `the input holds the content of a changed file: ${body}`);
  for (const step of ["outline", "detail"]) assert.ok(F.fwd(text).includes(F.fwd(P.planPath(sid, step))), `the input lacks the ${step} path`);
});
// threeChanged(tag, opts) — intent, outline and detail all confirmed again in one group.
function threeChanged(tag, opts) {
  const sid = P.due(tag, opts);
  P.confirm(sid, "outline", "outline v2");
  P.confirm(sid, "detail", "detail v2");
  return sid;
}
test("the input holds the diff of every changed plan", () => {
  const sid = threeChanged("i");
  setBase(sid, base);
  const r = input(sid);
  assert.strictEqual(r.status, 0, r.out);
  const text = fs.readFileSync(inputPath(sid), "utf8");
  const lacking = Object.values(P.STAGE).flatMap((s) => [`${s} v1`, `${s} v2`]).filter((t) => !text.includes(t));
  assert.deepStrictEqual(lacking, []);
});
test("a plan first confirmed inside the group is shown as wholly new", () => {
  const sid = P.planned("i", { unconfirmed: true });
  for (const v of ["intent v2", "intent v3"]) P.confirm(sid, "clarify_intent", v);
  P.confirm(sid, "outline", "outline v2");
  const g = P.stateOf(sid);
  assert.deepStrictEqual([g.state, g.base.outline, g.latest.outline], ["due", null, P.shaNow(sid, "outline")], "precondition");
  setBase(sid, base);
  const r = input(sid);
  assert.strictEqual(r.status, 0, r.out);
  const text = fs.readFileSync(inputPath(sid), "utf8");
  assert.match(text, /^\+outline v2$/m);
  assert.ok(!text.includes("outline v1"), "an unconfirmed text is shown as a base");
});
test("a plan put back to its base text is still judged, and the input is written", () => {
  const sid = P.due("i");
  P.confirm(sid, "clarify_intent", "intent v1");
  assert.strictEqual(P.stateOf(sid).state, "due", "precondition");
  setBase(sid, base);
  const r = input(sid);
  assert.strictEqual(r.status, 0, r.out);
  assert.ok(!fs.readFileSync(inputPath(sid), "utf8").includes("intent v2"), "the input holds a version that is neither base nor latest");
});
test("a path list that cannot be read is said so, and the input is still written", () => {
  const sid = P.due("i");
  setBase(sid, "0123456789012345678901234567890123456789");
  const r = input(sid);
  assert.strictEqual(r.status, 0, r.out);
  const text = fs.readFileSync(inputPath(sid), "utf8");
  assert.ok(text.includes("unavailable: search the worktree instead."), "the input does not say the list is unavailable");
  assert.ok(text.includes("intent v2"), "the plan diff is gone");
});
for (const [name, make] of [
  ["idle", () => P.planned("w")],
  ["waiting for a confirmation", () => { const s = P.due("w"); P.writePlan(s, "detail", "detail draft"); return s; }],
  ["waiting for the reset", () => P.returning("w", "detail")],
  ["returned", () => P.returned("w", "detail")],
]) {
  test(`input refuses while ${name}`, () => {
    const sid = make();
    const r = input(sid);
    assert.notStrictEqual(r.status, 0, "input answered outside judge");
    assert.notStrictEqual(r.out.trim(), "", "no reason given");
    assert.deepStrictEqual(inputFiles(sid), []);
  });
}
for (const [name, damage] of [
  ["missing", (p) => fs.rmSync(p)],
  ["broken", (p) => fs.writeFileSync(p, "other content\n")],
]) {
  test(`input fails on a ${name} base snapshot and shows the user sentinel with its key`, () => {
    const sid = P.planned("d");
    const snap = P.snapshotPath(sid, "clarify_intent");
    P.confirm(sid, "clarify_intent", "intent v2");
    damage(snap);
    const r = input(sid);
    assert.notStrictEqual(r.status, 0, r.out);
    assert.ok(r.out.includes(`WORKFLOW_PLAN_IMPACT_USER_VERDICT: result=none key=${P.keyOf(sid)} reason=`), r.out);
    assert.doesNotMatch(r.out, /WORKFLOW_OFF/);
    assert.deepStrictEqual(inputFiles(sid), []);
  });
}
caseEnd();

caseBegin("reply-form", "bin/workflow/lib/plan-impact/reply.js");
for (const c of [
  { name: "none", lines: (k) => [head(k, "none", "-"), REASON], to: null, fixes: 0 },
  { name: "a return with one fix", lines: (k) => [head(k, "return", "write_tests"), REASON, fix("write_tests")], to: "write_tests", fixes: 1 },
  { name: "a return whose first fix is not the most upstream", lines: (k) => [head(k, "return", "detail"), REASON, fix("write_code"), fix("detail")], to: "detail", fixes: 2 },
  { name: "a reason that talks about by=user", lines: (k) => [head(k, "none", "-"), "REASON: recorded with by=user"], to: null, fixes: 0 },
]) {
  test(`reply recorded: ${c.name}`, () => {
    const sid = P.due("a");
    const key = P.keyOf(sid);
    const lines = c.lines(key);
    const r = record(sid, lines);
    assert.strictEqual(r.status, 0, r.out);
    const [v, ...rest] = P.verdictsOf(sid);
    assert.strictEqual(rest.length, 0);
    assert.deepStrictEqual([v.key, v.by, v.result, v.return_step || null, (v.fixes || []).length], [key, "agent", c.to ? "return" : "none", c.to, c.fixes]);
    assert.strictEqual(v.reason, lines[1].slice("REASON: ".length));
    assert.deepStrictEqual(v.versions, P.versionsNow(sid));
  });
}
const fixesOf = (v) => v.fixes.map(({ step, path: p, what }) => ({ step, path: p, what }));
test("every FIX line is stored in order with its own path and text, and reaches the step after the reset", () => {
  const sid = threeChanged("a");
  const fixes = [
    { step: "write_tests", path: "tests/b.js", what: "FIX-TESTS drop the old goal" },
    { step: "detail", path: "detail section 2", what: "FIX-DETAIL name the new file" },
    { step: "write_code", path: "src/c.js", what: "FIX-CODE rename the option" },
  ];
  const lines = fixes.map((f) => `FIX: ${f.step} | ${f.path} | ${f.what}`);
  const r = record(sid, [head(P.keyOf(sid), "return", "detail"), REASON, ...lines]);
  assert.strictEqual(r.status, 0, r.out);
  const [v] = P.verdictsOf(sid);
  assert.deepStrictEqual(fixesOf(v), fixes);
  assert.deepStrictEqual(v.versions, P.versionsNow(sid));
  P.reset(sid, "detail");
  const shown = P.runNext(sid).stdout;
  assert.deepStrictEqual(fixes.map((f) => shown.includes(f.what)), [false, true, false], shown);
});
test("a code-only fix found at run_tests returns to write_code", () => {
  const sid = P.due("a", { at: "run_tests" });
  const r = record(sid, [head(P.keyOf(sid), "return", "write_code"), REASON, "FIX: write_code | src/c.js | rename the option"]);
  assert.strictEqual(r.status, 0, r.out);
  const [v] = P.verdictsOf(sid);
  assert.deepStrictEqual([v.return_step, fixesOf(v)], ["write_code", [{ step: "write_code", path: "src/c.js", what: "rename the option" }]]);
  const next = P.runNext(sid);
  assert.strictEqual(next.kv.ACTION, "invoke", next.stdout);
  assert.ok((next.kv.NEXT_HINT || "").includes("WORKFLOW_RESET_FROM_write_code"), next.stdout);
});
for (const c of [
  { name: "an empty reply", lines: () => [""] },
  { name: "only a reason, as a judge that cannot decide answers", lines: () => ["REASON: the plans cannot be compared"] },
  { name: "no REASON line", lines: (k) => [head(k, "none", "-")] },
  { name: "an empty REASON", lines: (k) => [head(k, "none", "-"), "REASON: "] },
  { name: "a return with no FIX", lines: (k) => [head(k, "return", "detail"), REASON] },
  { name: "a return with no step", lines: (k) => [head(k, "return", "-"), REASON, fix("detail")] },
  { name: "none with a step", lines: (k) => [head(k, "none", "detail"), REASON] },
  { name: "an unknown return step", lines: (k) => [head(k, "return", "run_tests"), REASON, fix("run_tests")] },
  { name: "an unknown FIX step", lines: (k) => [head(k, "return", "detail"), REASON, fix("detail"), fix("docs")] },
  { name: "an unknown result", lines: (k) => [head(k, "maybe", "-"), REASON] },
  { name: "a FIX with two fields", lines: (k) => [head(k, "return", "detail"), REASON, "FIX: detail | rename the goal"] },
  { name: "an extra line", lines: (k) => [head(k, "none", "-"), REASON, "Here is my analysis."] },
  { name: "two verdict lines", lines: (k) => [head(k, "none", "-"), head(k, "none", "-"), REASON] },
  { name: "a return step below the most upstream FIX", lines: (k) => [head(k, "return", "write_tests"), REASON, fix("write_tests"), fix("detail")] },
  { name: "a return step above every FIX", lines: (k) => [head(k, "return", "outline"), REASON, fix("write_code")] },
  { name: "by=user on the verdict line", lines: (k) => [`${head(k, "none", "-")} by=user`, REASON] },
  { name: "a BY line", lines: (k) => [head(k, "none", "-"), REASON, "BY: user"] },
  { name: "a malformed key", lines: () => [head("0a1b", "none", "-"), REASON] },
]) {
  test(`reply refused: ${c.name}`, () => {
    const sid = P.due("r");
    const before = X.events(sid);
    const r = record(sid, c.lines(P.keyOf(sid)));
    assert.notStrictEqual(r.status, 0, `${c.name}: accepted`);
    assert.notStrictEqual(r.out.trim(), "", `${c.name}: no reason given`);
    assert.deepStrictEqual(X.events(sid), before, `${c.name}: the stream changed`);
    assert.strictEqual(P.stateOf(sid).state, "due");
  });
}
caseEnd();

caseBegin("stale-verdict", "bin/workflow/plan-impact");
test("a plan changed during judging voids the running verdict, and the next input keeps the same base", () => {
  const sid = P.due("s");
  setBase(sid, base);
  assert.strictEqual(input(sid).status, 0);
  const old = P.keyOf(sid);
  const none = (key) => record(sid, [head(key, "none", "-"), REASON]);
  P.writePlan(sid, "clarify_intent", "intent v3");
  for (const when of ["before the re-confirmation", "after it"]) {
    if (when === "after it") P.confirm(sid, "clarify_intent");
    assert.notStrictEqual(none(old).status, 0, `the old verdict was accepted ${when}`);
    assert.strictEqual(P.verdictsOf(sid).length, 0, when);
  }
  assert.notStrictEqual(P.keyOf(sid), old);
  assert.strictEqual(input(sid).status, 0);
  const text = fs.readFileSync(inputPath(sid), "utf8");
  assert.ok(text.includes("intent v1") && text.includes("intent v3"), "the diff does not run from the same base");
  const key = P.keyOf(sid);
  assert.strictEqual(none(key).status, 0);
  assert.deepStrictEqual(P.verdictsOf(sid).map((v) => [v.by, v.result, v.key]), [["agent", "none", key]]);
  assert.deepStrictEqual(P.verdictsOf(sid)[0].versions, P.versionsNow(sid));
  assert.strictEqual(P.stateOf(sid).state, "idle");
});
for (const [name, make] of [
  ["idle", () => P.planned("n")],
  ["returning", () => P.returning("n", "detail")],
  ["returned", () => P.returned("n", "detail")],
]) {
  test(`an agent verdict is refused in ${name}`, () => {
    const sid = make();
    const before = X.events(sid);
    const r = record(sid, [head(P.keyOf(sid), "none", "-"), REASON]);
    assert.notStrictEqual(r.status, 0, r.out);
    assert.notStrictEqual(r.out.trim(), "");
    assert.deepStrictEqual(X.events(sid), before);
  });
}
caseEnd();
