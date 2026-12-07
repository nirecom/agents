"use strict";
// Tests: bin/jev-replay, bin/lib/jev-replay/cli.js, bin/lib/jev-replay/rubric-mode.js, bin/lib/jev-replay/header-mode.js, bin/lib/jev-replay/summary.js, bin/lib/jev-replay/jev.js, bin/lib/jev-replay/llm.js, bin/lib/jev-replay/rebuild.js, bin/lib/jev-replay/rebuild-child.js
// Tags: TL2, bin, jev, jev-replay, replay, cli, labels, sha256, resume, judgment-header, rebuild, mock-server, stub, scope:issue-specific, pwsh-not-required
// #2985 D5 / D8 / D9: bin/jev-replay from the command line — argument errors, a rubric run and a
// header run against the mock Jev and a stub `claude`, the resume of a finished run, a stage
// complexity input rebuilt in a scratch dir, `--summary` of both modes, and an unreachable Jev.
// Fixture: tests/bin/feature-2985-jev-replay/fixture.js.
// TL3 gap (what this test does NOT catch):
// - the real Jev and the real `claude -p` (run once by hand for the PR, D4 / D9)
// lang-check: ignore -- the Japanese label reasons in the fixtures mirror real labels files written under PLAN_LANG.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, test } = require("node:test");

const restore = isolate();
const fx = require("./feature-2985-jev-replay/fixture");
after(() => { fx.cleanup(); restore(); });

const UNREACHABLE = { JEV_BASE_URL: "http://127.0.0.1:1" };
const SID = "11111111-2222-4333-8444-555555555555";
const near = (a, b) => typeof a === "number" && Math.abs(a - b) < 1e-9;
const put = (sc, name, text) => { const f = path.join(sc.dir, name); fs.writeFileSync(f, text); return f; };
const inputText = (stage, marker) => `stage: ${stage}\nintent: full\nissue body: full\nsources:\nintent.md\nsources_unavailable: -\n\n## intent\n${marker}\n`;
const exists = () => assert.ok(fs.existsSync(fx.CLI), "bin/jev-replay exists");

caseBegin("jev-replay-cli-rejects-bad-arguments", "bin/jev-replay");
const LABELS_OK = `0123456789abcdef | ${SID} | outline | skip-right | detail.md: 決定なし\n`;
const BAD_ARGS = [
  ["no mode", []],
  ["unknown mode", ["bogus"]],
  ["rubric without --labels", ["rubric", "--rubric-root", fx.REPO, "--stage", "outline", "--out", "OUT", "--runs", "3"]],
  ["rubric without --out", ["rubric", "--rubric-root", fx.REPO, "--stage", "outline", "--labels", "LABELS", "--runs", "3"]],
  ["rubric with an unknown stage", ["rubric", "--rubric-root", fx.REPO, "--stage", "detail", "--labels", "LABELS", "--out", "OUT", "--runs", "3"]],
  ["rubric with a non-numeric --runs", ["rubric", "--rubric-root", fx.REPO, "--stage", "outline", "--labels", "LABELS", "--out", "OUT", "--runs", "abc"]],
  ["header with an unknown flag", ["header", "--bogus"]],
];
for (const [name, raw] of BAD_ARGS) {
  test(`jev-replay ${name}: exit non-zero`, () => {
    exists();
    const sc = fx.scenario("bad");
    const labels = put(sc, "labels.md", LABELS_OK);
    const r = fx.replay(sc, raw.map((a) => (a === "LABELS" ? labels : a === "OUT" ? sc.out : a)), UNREACHABLE);
    assert.ok(r.status !== 0 && r.status !== null, `exit ${r.status} (stdout: ${r.stdout} stderr: ${r.stderr})`);
  });
}
caseEnd();

caseBegin("jev-replay-cli-rubric-run", "bin/lib/jev-replay/rubric-mode.js");
test("rubric --stage outline: a row per run with Jev p and the LLM answer; other stages untouched; a rerun calls nothing", () => {
  exists();
  const sc = fx.scenario("rubric");
  const T1 = "1111111111111111";
  const T9 = "9999999999999999";
  const text = inputText("outline", "BODY-MARKER-rubric");
  fx.addInput(sc, { point: "detail-skip", stage: "outline", sid: SID, tid: T1, text });
  fx.addInput(sc, { point: "detail-skip", stage: "complexity", sid: SID, tid: T9, text: inputText("complexity", "BODY-MARKER-other-stage") });
  const labels = put(sc, "labels.md", `${T1} | ${SID} | outline | skip-right | a\n${T9} | ${SID} | complexity | skip-wrong | b\n`);
  // sd_no_open_decision sits in the delegated band (0.3 < p < 0.9), so the LLM is asked.
  fx.jev().mode({ echo: true, capture: true, keyProbs: { sd_single_approach: 0.95, sd_no_open_decision: 0.5 } });
  const args = ["rubric", "--rubric-root", fx.REPO, "--stage", "outline", "--labels", labels, "--out", sc.out, "--runs", "3"];
  const answer = { CLAUDE_STUB_ANSWER: "SKIP_CONDITIONS: sd_single_approach=true, sd_no_open_decision=false" };
  const r = fx.replay(sc, args, answer);
  assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
  const rows = fx.jsonl(sc.out);
  assert.deepStrictEqual(rows.map((x) => x.run).sort(), [1, 2, 3], JSON.stringify(rows));
  for (const x of rows) {
    assert.strictEqual(x.input_sha256, fx.sha(Buffer.from(text, "utf8")));
    assert.deepStrictEqual([x.ticket, x.session, x.stage, x.mode, typeof x.variant], [T1, SID, "outline", "rubric", "string"]);
    assert.ok(near(x.p.sd_single_approach, 0.95) && near(x.p.sd_no_open_decision, 0.5), `p: ${JSON.stringify(x.p)}`);
    assert.strictEqual(x.llm.status, "ok");
    assert.deepStrictEqual(x.llm.values, { sd_single_approach: true, sd_no_open_decision: false });
  }
  const calls = fx.claudeCalls(sc);
  assert.strictEqual(calls.length, 3, "one claude call per run");
  for (const c of calls) {
    for (const s of ["point: detail-skip", "target: detail", "BODY-MARKER-rubric", "### sd_no_open_decision"]) assert.ok(c.includes(s), `prompt carries ${s}`);
    assert.ok(!c.includes("BODY-MARKER-other-stage"), "another stage's input is not asked");
  }
  const states = fx.jevStates();
  assert.ok(states.length >= 1 && states.every((s) => s.includes("BODY-MARKER-rubric")), "Jev is asked about the outline input only");
  const again = fx.replay(sc, args, answer);
  assert.strictEqual(again.status, 0, `rerun exit 0 (stderr: ${again.stderr})`);
  assert.strictEqual(fx.jsonl(sc.out).length, 3, "a rerun appends nothing");
  assert.strictEqual(fx.claudeCalls(sc).length, 3, "a rerun calls claude no more");
});
caseEnd();

caseBegin("jev-replay-cli-header-run", "bin/lib/jev-replay/header-mode.js");
test("header: each usable input sent without and with the header lines, runs 1..n; point-line and sha256-mismatch inputs counted and skipped", () => {
  exists();
  const { judgmentHeaderLines } = require(path.join(fx.REPO, "hooks", "lib", "jev", "two-stage", "jev-input.js"));
  const sc = fx.scenario("header");
  const cx = inputText("complexity", "BODY-MARKER-cx");
  const os = inputText("complexity", "BODY-MARKER-os");
  fx.addInput(sc, { point: "complexity-judge", stage: "complexity", sid: SID, tid: "aaaaaaaaaaaaaaa1", text: cx });
  fx.addInput(sc, { point: "outline-skip", stage: "complexity", sid: SID, tid: "aaaaaaaaaaaaaaa2", text: os });
  const has = inputText("complexity", "BODY-MARKER-has").replace("stage: complexity\n", "stage: complexity\npoint: complexity-judge\n");
  fx.addInput(sc, { point: "complexity-judge", stage: "complexity", sid: SID, tid: "aaaaaaaaaaaaaaa3", text: has });
  fx.addInput(sc, { point: "outline-skip", stage: "complexity", sid: SID, tid: "aaaaaaaaaaaaaaa4", text: inputText("complexity", "BODY-MARKER-bad"), recordedSha: fx.sha("other") });
  const logBefore = fs.readFileSync(sc.log);
  const plansBefore = fx.tree(sc.plans);
  const stateBefore = fx.tree(sc.pins.AGENTS_STATE_DIR);
  fx.jev().mode({ echo: true, capture: true, keyProbs: { so_c1: 0.8, so_c2: 0.6 } });
  const r = fx.replay(sc, ["header", "--out", sc.out, "--runs", "3"]);
  assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
  assert.strictEqual(r.kv("sha256_mismatch"), "1", r.stdout);
  assert.strictEqual(r.kv("has_point_line"), "1", r.stdout);
  const rows = fx.jsonl(sc.out);
  assert.strictEqual(rows.length, 12, "2 inputs x 2 variants x 3 runs");
  const withLines = (t, point, target) => t.replace("stage: complexity\n", `stage: complexity\n${judgmentHeaderLines(point, target).join("\n")}\n`);
  for (const [text, point, target] of [[cx, "complexity-judge", undefined], [os, "outline-skip", "outline"]]) {
    const mine = rows.filter((x) => x.input_sha256 === fx.sha(Buffer.from(text, "utf8")));
    for (const v of ["without", "with"]) {
      assert.deepStrictEqual(mine.filter((x) => x.variant === v).map((x) => x.run).sort(), [1, 2, 3], `${point} ${v}`);
    }
    for (const x of mine) {
      assert.deepStrictEqual([x.point, x.stage, x.mode], [point, "complexity", "header"]);
      assert.ok(x.p && Object.values(x.p).some((p) => typeof p === "number"), `p: ${JSON.stringify(x.p)}`);
    }
    if (point === "outline-skip") assert.ok(mine.every((x) => near(x.p.so_c1, 0.8) && near(x.p.so_c2, 0.6)));
    const states = fx.jevStates();
    assert.strictEqual(states.filter((s) => s === text).length, 3, `${point}: the file as-is, 3 times`);
    assert.strictEqual(states.filter((s) => s === withLines(text, point, target)).length, 3, `${point}: header lines after stage:, 3 times`);
  }
  assert.ok(!fx.jevStates().some((s) => s.includes("BODY-MARKER-has") || s.includes("BODY-MARKER-bad")), "skipped inputs never reach Jev");
  assert.strictEqual(fx.claudeCalls(sc).length, 0, "header mode never calls claude");
  assert.ok(fs.readFileSync(sc.log).equals(logBefore), "the decision log is untouched");
  assert.deepStrictEqual(fx.tree(sc.plans), plansBefore, "nothing written to the plans dir");
  assert.deepStrictEqual(fx.tree(sc.pins.AGENTS_STATE_DIR), stateBefore, "nothing written to the state dir");
});
caseEnd();

caseBegin("jev-replay-cli-summary-per-stage", "bin/lib/jev-replay/summary.js");
test("rubric --summary --stage: counts only that stage's labels and rows, prints the label file sha256, calls nothing", () => {
  exists();
  const sc = fx.scenario("summary");
  const T = (d) => d.repeat(16);
  const labels = put(sc, "labels.md", [
    "# Labels", "",
    `${T("1")} | ${SID} | outline | skip-right | a`, `${T("2")} | ${SID} | outline | undecidable | b`,
    `${T("3")} | ${SID} | complexity | skip-wrong | c`, `${T("4")} | ${SID} | complexity | skip-right | d`,
    `${T("5")} | ${SID} | complexity | undecidable | e`, "",
  ].join("\n"));
  const row = (d, stage, run) => ({ input_sha256: d.repeat(64), ticket: T(d), session: SID, stage, mode: "rubric", variant: "rubric", run,
    p: { sd_single_approach: 0.95, sd_no_open_decision: 0.95 }, llm: null });
  const rows = [];
  for (const run of [1, 2, 3]) rows.push(row("1", "outline", run), row("3", "complexity", run), row("4", "complexity", run));
  fs.writeFileSync(sc.out, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const outBefore = fs.readFileSync(sc.out);
  const WANT = { outline: { labelled: "2", undecidable: "1", inputs: "1" }, complexity: { labelled: "3", undecidable: "1", inputs: "2" } };
  for (const stage of ["outline", "complexity"]) {
    const r = fx.replay(sc, ["rubric", "--rubric-root", fx.REPO, "--stage", stage, "--labels", labels, "--out", sc.out, "--runs", "3", "--summary"], UNREACHABLE);
    assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
    assert.strictEqual(r.kv("labels_sha256"), fx.sha(fs.readFileSync(labels)), r.stdout);
    assert.strictEqual(r.kv("stage"), stage, r.stdout);
    for (const [k, v] of Object.entries(WANT[stage])) assert.strictEqual(r.kv(k), v, `${stage} ${k}: ${r.stdout}`);
  }
  assert.ok(fs.readFileSync(sc.out).equals(outBefore), "--summary appends nothing");
  assert.strictEqual(fx.claudeCalls(sc).length, 0, "--summary never calls claude");
});
caseEnd();

const { hasPointLine } = require(path.join(fx.REPO, "bin", "lib", "jev-replay", "inputs.js"));
const SID2 = "66666666-7777-4888-9999-aaaaaaaaaaaa";
const putPlans = (sc, sid, marker) => {
  fs.writeFileSync(path.join(sc.plans, `${sid}-intent.md`), `# Intent\n\n${marker}\n`);
  fs.writeFileSync(path.join(sc.plans, `${sid}-context.md`), `# Context\n\n## Issue body\nISSUE-${marker}\n`);
};

caseBegin("jev-replay-cli-rubric-complexity-rebuild", "bin/lib/jev-replay/rebuild.js");
test("rubric --stage complexity: a label without a record is rebuilt in a scratch dir and sent to Jev; no intent -> rebuild_failed", () => {
  const sc = fx.scenario("rebuild");
  putPlans(sc, SID, "INTENT-MARKER-rebuild");
  const T1 = "2222222222222222";
  const labels = put(sc, "labels.md", `${T1} | ${SID} | complexity | skip-right | a\n${"3".repeat(16)} | ${SID2} | complexity | skip-wrong | b\n`);
  const plansBefore = fx.tree(sc.plans);
  // Both keys adopted (p >= 0.9): no key is delegated, so claude is never asked.
  fx.jev().mode({ echo: true, capture: true, keyProbs: { sd_single_approach: 0.95, sd_no_open_decision: 0.95 } });
  const r = fx.replay(sc, ["rubric", "--rubric-root", fx.REPO, "--stage", "complexity", "--labels", labels, "--out", sc.out, "--runs", "2"]);
  assert.strictEqual(r.status, 0, `exit 0 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("rebuilt"), r.kv("rebuild_failed"), r.kv("inputs")], ["1", "1", "1"], r.stdout);
  const states = fx.jevStates();
  assert.strictEqual(states.length, 1, "Jev asked once per input");
  const state = states[0];
  assert.ok(state.startsWith("stage: complexity\n") && state.includes("INTENT-MARKER-rebuild"), state);
  assert.strictEqual(hasPointLine(state), false, "rebuilt without the judgment header lines");
  const rows = fx.jsonl(sc.out);
  assert.deepStrictEqual(rows.map((x) => x.run).sort(), [1, 2], JSON.stringify(rows));
  for (const x of rows) {
    assert.deepStrictEqual([x.source, x.ticket, x.stage, x.llm], ["rebuilt", T1, "complexity", null]);
    assert.strictEqual(x.input_sha256, fx.sha(Buffer.from(state, "utf8")), "the row's sha256 is the rebuilt bytes'");
  }
  assert.strictEqual(fx.claudeCalls(sc).length, 0);
  assert.deepStrictEqual(fx.tree(sc.plans), plansBefore, "the production plans dir is only read");
});
caseEnd();

caseBegin("jev-replay-rebuild-child-builds-in-its-own-dirs", "bin/lib/jev-replay/rebuild-child.js");
const CHILD = path.join(fx.REPO, "bin", "lib", "jev-replay", "rebuild-child.js");
const runChild = (sc, args) => {
  const env = Object.assign({}, process.env, sc.pins);
  delete env.CLAUDE_CODE_SESSION_ID;
  return spawnSync(process.execPath, [CHILD, ...args], { cwd: sc.cwd, env, encoding: "utf8", timeout: 60000 });
};
test("rebuild-child: prints {text} of the detail-skip complexity input; bad arguments exit 2", () => {
  const sc = fx.scenario("child");
  putPlans(sc, SID, "INTENT-MARKER-child");
  const r = runChild(sc, [SID, "4444444444444444", "complexity"]);
  assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
  const o = JSON.parse(r.stdout);
  assert.ok(typeof o.text === "string" && o.text.startsWith("stage: complexity\n") && o.text.includes("INTENT-MARKER-child"), r.stdout);
  assert.strictEqual(hasPointLine(o.text), false);
  for (const bad of [[], [SID], [SID, "4444444444444444"], [SID, "4444444444444444", "no-such-stage"]]) {
    assert.strictEqual(runChild(sc, bad).status, 2, `args ${JSON.stringify(bad)}`);
  }
});
caseEnd();

caseBegin("jev-replay-cli-header-summary", "bin/lib/jev-replay/header-mode.js");
test("header --summary: D9 figures from the output rows, d9_pass none without rows, calls nothing", () => {
  const sc = fx.scenario("hsum");
  const r0 = fx.replay(sc, ["header", "--out", sc.out, "--summary"], UNREACHABLE);
  assert.strictEqual(r0.status, 0, `exit 0 (stderr: ${r0.stderr})`);
  assert.deepStrictEqual([r0.kv("inputs"), r0.kv("d9_pass")], ["0", "none"], r0.stdout);
  const rows = [];
  for (const variant of ["without", "with"]) for (const run of [1, 2, 3]) {
    rows.push({ input_sha256: "c".repeat(64), point: "complexity-judge", stage: "complexity", mode: "header", variant, run, p: { s2: 0.5 } });
  }
  fs.writeFileSync(sc.out, rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const outBefore = fs.readFileSync(sc.out);
  const r = fx.replay(sc, ["header", "--out", sc.out, "--summary"], UNREACHABLE);
  assert.strictEqual(r.status, 0, `exit 0 (stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("shift_complexity-judge_s2_n"), r.kv("shift_complexity-judge_s2_flipped"), r.kv("d9_pass")], ["1", "0", "1"], r.stdout);
  assert.ok(fs.readFileSync(sc.out).equals(outBefore), "--summary appends nothing");
});
caseEnd();

caseBegin("jev-replay-cli-jev-unreachable", "bin/lib/jev-replay/jev.js");
test("rubric with Jev unreachable: jev_failed counted, exit 1, no row, claude never asked", () => {
  const sc = fx.scenario("nojev");
  const T1 = "5555555555555555";
  fx.addInput(sc, { point: "detail-skip", stage: "outline", sid: SID, tid: T1, text: inputText("outline", "BODY-MARKER-nojev") });
  const labels = put(sc, "labels.md", `${T1} | ${SID} | outline | skip-right | a\n`);
  const r = fx.replay(sc, ["rubric", "--rubric-root", fx.REPO, "--stage", "outline", "--labels", labels, "--out", sc.out, "--runs", "2"], UNREACHABLE);
  assert.strictEqual(r.status, 1, `exit 1 (stdout: ${r.stdout} stderr: ${r.stderr})`);
  assert.deepStrictEqual([r.kv("jev_failed"), r.kv("runs_appended")], ["1", "0"], r.stdout);
  assert.ok(r.stderr.includes(`for ticket ${T1}`), r.stderr);
  assert.strictEqual(fx.jsonl(sc.out).length, 0);
  assert.strictEqual(fx.claudeCalls(sc).length, 0);
});
caseEnd();

caseBegin("jev-replay-parse-args", "bin/lib/jev-replay/cli.js");
test("parseArgs: default runs 3, --summary flag, paths resolved absolute; a 4-digit --runs is refused", () => {
  const { parseArgs } = require(path.join(fx.REPO, "bin", "lib", "jev-replay", "cli.js"));
  const o = parseArgs(["header", "--out", "rel/out.jsonl", "--summary"]);
  assert.deepStrictEqual([o.mode, o.runs, o.summary, o.error], ["header", 3, true, undefined]);
  assert.strictEqual(o.out, path.resolve("rel/out.jsonl"));
  const r = parseArgs(["rubric", "--rubric-root", ".", "--stage", "complexity", "--labels", "l.md", "--out", "o.jsonl", "--runs", "7"]);
  assert.deepStrictEqual([r.stage, r.runs, r.rubricRoot], ["complexity", 7, path.resolve(".")]);
  assert.ok(parseArgs(["header", "--out", "o", "--runs", "1000"]).error, "--runs over 3 digits");
  assert.ok(parseArgs(["header", "--out", "o", "--runs", "0"]).error, "--runs 0");
  assert.ok(parseArgs(["header", "--out"]).error, "a value flag without its value");
});
caseEnd();

caseBegin("jev-replay-llm-build-prompt", "bin/lib/jev-replay/llm.js");
test("agentOf / buildPrompt: the rubric root's agent model and body, the rubric and the input between markers", () => {
  const { agentOf, buildPrompt } = require(path.join(fx.REPO, "bin", "lib", "jev-replay", "llm.js"));
  const sc = fx.scenario("llm");
  const root = path.join(sc.dir, "root");
  fs.mkdirSync(path.join(root, "agents"), { recursive: true });
  fs.mkdirSync(path.join(root, "skills", "_shared"), { recursive: true });
  const agentFile = path.join(root, "agents", "plan-skip-judge.md");
  fs.writeFileSync(agentFile, "---\r\nname: x\r\nmodel: haiku\r\n---\r\nAGENT-BODY-MARKER\r\n");
  fs.writeFileSync(path.join(root, "skills", "_shared", "judge-plan-skip.md"), "RUBRIC-MARKER\n");
  assert.deepStrictEqual(agentOf(root), { model: "haiku", body: "AGENT-BODY-MARKER" });
  const { prompt, model } = buildPrompt(root, "INPUT-MARKER\n\n");
  assert.strictEqual(model, "haiku");
  assert.ok(prompt.startsWith("AGENT-BODY-MARKER\n"), prompt);
  assert.ok(prompt.includes("[RUBRIC skills/_shared/judge-plan-skip.md START]\nRUBRIC-MARKER\n[RUBRIC END]"), prompt);
  assert.ok(prompt.includes("[JEV INPUT START]\nINPUT-MARKER\n[JEV INPUT END]"), prompt);
  fs.writeFileSync(agentFile, "---\nmodel: bad model!\n---\nB\n");
  assert.strictEqual(agentOf(root).model, "sonnet", "an invalid model falls back to sonnet");
});
caseEnd();
