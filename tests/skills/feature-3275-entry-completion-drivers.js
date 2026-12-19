"use strict";
// tests/skills/feature-3275-entry-completion-drivers.js
// Tests: skills/make-outline-plan/scripts/mop-entry-driver.js, skills/write-tests/scripts/completion-driver.js, skills/write-tests/SKILL.md
// Tags: TL2, make-outline-plan, write-tests, directive-output, run-line, premise-gate, intent-select, completion, scope:issue-specific, issue-3275
// #3275 commit 6: MOP-0/1 and the write-tests Completion become drivers printing the shared directive
// contract. Sentinels and next-step --advance are RUN= lines the model runs as standalone Bash calls;
// MOP-1's intent choice is ACTION=ask_user keeping metadata.source make-outline-plan.intent-select.
// TL3 gap: a live session running the RUN= lines (hooks observing research_complete and the advance).
// Mitigation: tests/hooks/feature-robust-workflow/workflow-mark.sh pins the hook side unchanged.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Assumed API:
//   mop-entry-driver.js --session <sid>: plans dir from WORKFLOW_PLANS_DIR. Contradicted survey claim
//     (`<sid>-survey-{code,history}.md`, `verdict: contradicted`) -> ACTION=abort, no RUN, hint names
//     /clarify-intent. Else RUN 1 = echo "<<WORKFLOW_MARK_STEP_research_complete>>", and INTENT_MD=<path>
//     for `<sid>-intent.md` or the only `*-intent.md`; several -> ACTION=ask_user with intent-select;
//     none -> ACTION=abort naming "clarify-intent must run before make-outline-plan". Bad --session -> exit 2.
//   completion-driver.js --session <sid>: over a clean review-tests gate (#3267), exactly two RUN lines,
//     `git add tests/` then the write_tests advance with no leading cd; NEXT_HINT says run them top-down,
//     one standalone Bash call each, stop on a failure. It stages nothing itself. An unknown argument -> exit 2.
const ROOT = path.resolve(__dirname, "..", "..");
const MOP = path.join(ROOT, "skills", "make-outline-plan", "scripts", "mop-entry-driver.js");
const COMPLETION = path.join(ROOT, "skills", "write-tests", "scripts", "completion-driver.js");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3275drv-"));
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});
const PLANS = process.env.WORKFLOW_PLANS_DIR;

// run(script, args, cwd) -> {status, stdout, stderr}, the worktree as AGENTS_MAIN_ROOT.
function run(script, args, cwd = TMP) {
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: ROOT });
  const r = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
}
// parse(stdout) -> {kv: first value per key, run: RUN= values in order}; one pair of enclosing quotes is dropped.
function parse(stdout) {
  const kv = {};
  const runs = [];
  for (const line of stdout.split("\n")) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2];
    if (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'") v = v.slice(1, -1);
    if (m[1] === "RUN") runs.push(v);
    else if (!(m[1] in kv)) kv[m[1]] = v;
  }
  return { kv, run: runs };
}
// resetPlans(files) -> empties the pinned plans dir, then writes {name: body}.
function resetPlans(files) {
  for (const f of fs.readdirSync(PLANS)) fs.rmSync(path.join(PLANS, f), { recursive: true, force: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(PLANS, name), body);
}
const fwd = (p) => String(p).replace(/\\/g, "/");
const SID = "sid-3275-mop";
const MARK = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';
const CLAIMS = (verdict) => `# Survey\n\n## Verified Claims\n- claim: the gate exists\n  verdict: ${verdict}\n  evidence: hooks/x.js:1\n`;
const mop = () => run(MOP, ["--session", SID]);

caseBegin("mop-entry-premise-gate", "skills/make-outline-plan/scripts/mop-entry-driver.js");
test("a contradicted survey claim aborts with the /clarify-intent instruction and no RUN line", () => {
  resetPlans({ [`${SID}-intent.md`]: "# Intent\n", [`${SID}-survey-code.md`]: CLAIMS("contradicted"), [`${SID}-survey-history.md`]: CLAIMS("holds") });
  const r = mop();
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "abort");
  assert.deepStrictEqual(o.run, []);
  assert.ok(r.stdout.includes("/clarify-intent"), r.stdout);
  assert.ok(r.stdout.includes("the gate exists"), "the contradicted claim is listed");
});
test("holding claims -> research_complete is the first RUN line", () => {
  resetPlans({ [`${SID}-intent.md`]: "# Intent\n", [`${SID}-survey-code.md`]: CLAIMS("holds"), [`${SID}-survey-history.md`]: CLAIMS("indeterminate") });
  const o = parse(mop().stdout);
  assert.notStrictEqual(o.kv.ACTION, "abort");
  assert.strictEqual(o.run[0], MARK);
});
test("missing survey artifacts warn but do not block", () => {
  resetPlans({ [`${SID}-intent.md`]: "# Intent\n" });
  const r = mop();
  const o = parse(r.stdout);
  assert.notStrictEqual(o.kv.ACTION, "abort");
  assert.strictEqual(o.run[0], MARK);
  assert.ok(/Research artifacts incomplete/.test(r.stdout + r.stderr), r.stdout + r.stderr);
});
caseEnd();

caseBegin("mop-entry-intent-select", "skills/make-outline-plan/scripts/mop-entry-driver.js");
test("the session's own intent file is used", () => {
  resetPlans({ [`${SID}-intent.md`]: "# Intent\n", "other-intent.md": "# Other\n" });
  const o = parse(mop().stdout);
  assert.strictEqual(fwd(o.kv.INTENT_MD || ""), fwd(path.join(PLANS, `${SID}-intent.md`)));
});
test("exactly one other intent file is used", () => {
  resetPlans({ "other-intent.md": "# Other\n" });
  const o = parse(mop().stdout);
  assert.strictEqual(fwd(o.kv.INTENT_MD || ""), fwd(path.join(PLANS, "other-intent.md")));
});
test("several intent files -> ask_user make-outline-plan.intent-select, QUESTION percent-encoded", () => {
  resetPlans({ "a-intent.md": "# A\n", "b-intent.md": "# B\n" });
  const r = mop();
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "ask_user");
  assert.ok(r.stdout.includes("make-outline-plan.intent-select"), r.stdout);
  assert.ok(o.kv.QUESTION && !/\s/.test(o.kv.QUESTION), `QUESTION: ${o.kv.QUESTION}`);
});
test("no intent file -> abort naming clarify-intent", () => {
  resetPlans({});
  const r = mop();
  const o = parse(r.stdout);
  assert.strictEqual(o.kv.ACTION, "abort");
  assert.ok(r.stdout.includes("clarify-intent must run before make-outline-plan"), r.stdout);
});
test("a malformed --session exits 2", () => {
  for (const sid of ["a;b", "$(x)", "../x"]) assert.strictEqual(run(MOP, ["--session", sid]).status, 2, sid);
});
caseEnd();

// #3267 S18: the driver runs the review-tests gate first (--session <sid>), so these cases run a copy of
// it whose gate helpers are stubs reporting nothing; the gate's own HIGH stop is pinned in
// tests/skills/feature-3267-write-tests-gate.js.
const TREE = path.join(TMP, "tree");
const CSID = "sid-3275-completion";
function cleanDriver() {
  if (fs.existsSync(TREE)) return path.join(TREE, "skills/write-tests/scripts/completion-driver.js");
  for (const rel of ["skills/write-tests/scripts/completion-driver.js", "skills/review-tests/scripts/gate.js",
    "skills/review-tests/scripts/gate", "bin/workflow/lib", "skills/_shared/test-design/append-vs-new.md"]) {
    fs.cpSync(path.join(ROOT, rel), path.join(TREE, rel), { recursive: true });
  }
  fs.symlinkSync(path.join(ROOT, "hooks"), path.join(TREE, "hooks"), "junction");
  const wt = path.join(TMP, "wt").replace(/\\/g, "/");
  fs.mkdirSync(wt, { recursive: true });
  for (const [rel, out] of [["bin/resolve-session-id", CSID], ["bin/resolve-worktree-path", wt],
    ["skills/review-tests/scripts/select-staged-files.sh", ""], ["bin/find-tests-for-source.sh", ""],
    ["bin/check-case-markers.sh", ""], ["skills/review-tests/scripts/check-heavy-tests.sh", ""]]) {
    fs.writeFileSync(path.join(TREE, rel), `#!/usr/bin/env bash\nprintf '%s' '${out}'\nexit 0\n`);
  }
  fs.writeFileSync(path.join(TREE, "bin/test-language-coverage"), "process.exitCode = 0;\n");
  return path.join(TREE, "skills/write-tests/scripts/completion-driver.js");
}
// completion(cwd) -> the tree copy of the driver over a clean gate, the tree as AGENTS_MAIN_ROOT.
function completion(cwd = TMP) {
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: TREE });
  const r = spawnSync(process.execPath, [cleanDriver(), "--session", CSID], { cwd, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
}

caseBegin("completion-driver-run-lines", "skills/write-tests/scripts/completion-driver.js");
test("exactly two RUN lines: stage, then the write_tests advance without cd", () => {
  const r = completion();
  assert.strictEqual(r.status, 0, r.stderr);
  const o = parse(r.stdout);
  assert.ok(o.kv.ACTION && !["blocked", "abort", "ask_user"].includes(o.kv.ACTION), `ACTION=${o.kv.ACTION}`);
  assert.deepStrictEqual(o.run, ["git add tests/", 'node "$AGENTS_MAIN_ROOT/bin/workflow/next-step" --advance --step write_tests --complete --next']);
  assert.ok(o.run.every((l) => !/\bcd\b/.test(l)));
});
test("the hint orders the lines top-down, one standalone Bash call each, stopping on failure", () => {
  const hint = parse(completion().stdout).kv.NEXT_HINT || "";
  assert.match(hint, /order/i);
  assert.match(hint, /standalone Bash call/);
  assert.match(hint, /fail/i);
});
test("the driver stages nothing itself", () => {
  const d = path.join(TMP, "repo");
  fs.mkdirSync(path.join(d, "tests"), { recursive: true });
  gitInit(d);
  fs.writeFileSync(path.join(d, "tests", "t.sh"), "echo\n");
  completion(d);
  const st = spawnSync("git", ["-C", d, "diff", "--cached", "--name-only"], { encoding: "utf8", timeout: 30000 });
  assert.strictEqual(st.stdout.trim(), "");
});
test("an unknown argument exits 2", () => {
  assert.strictEqual(run(COMPLETION, ["--bogus"]).status, 2);
});
caseEnd();

caseBegin("write-tests-completion-points-at-driver", "skills/write-tests/SKILL.md");
test("the Completion section names the driver instead of spelling out the stage and advance lines", () => {
  const md = fs.readFileSync(path.join(ROOT, "skills", "write-tests", "SKILL.md"), "utf8");
  assert.ok(md.includes("scripts/completion-driver.js"), "SKILL.md points at completion-driver.js");
  assert.ok(!md.includes("--advance --step write_tests --complete"), "the advance line lives in the driver only");
});
caseEnd();
