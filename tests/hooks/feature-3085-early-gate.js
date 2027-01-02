"use strict";
// Tests: hooks/early-precommit-gate.js, hooks/early-precommit-gate/trigger.js, hooks/early-precommit-gate/message.js, settings.json
// Tags: feature-3085, pre-commit, early-run, pretooluse, workflow-gate, hook-registration, real-git, scope:issue-specific, TL2, pwsh-not-required
// TL3 gap (what this test does NOT catch):
// - the real approval dialog and real hook firing in a Claude Code session are not covered;
// - the 105 s limit is reached by ageing the hook process, not by waiting for it.
// Closest-to-action mitigation: checked at WORKFLOW_USER_VERIFIED preflight via
// bin/check-verification-gate.sh category: hook-registration.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { makeWorld, cjk, REPO } = require("./feature-3085-full-report/world");
const { makeGateWorld, TRIGGER, NEXT_STEP, NEXT, MARK, bash, skill, ROOT_NAMES, MD, HOOK, REPORT } = require("./feature-3085-full-report/gate-world");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, after } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3085-gate-")));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
const W = makeWorld(TMP, gitInit);
const G = makeGateWorld(W);
const BAD = ROOT_NAMES("note.txt:1: bad word");
const LIMIT = 8192;
const all = (rows, f) => Promise.all(rows.map(f));
const STEP = { write_tests: "write_tests", write_tests_mark: "write_tests", review_tests: "write_tests", write_code: "write_code", write_code_next: "write_code", docs: "docs" };

caseBegin("a-violation-stops-every-boundary", "hooks/early-precommit-gate.js");
test("a violation is denied at every trigger of every boundary, and the key shown is recorded", () => all(Object.keys(TRIGGER), async (trigger) => {
  const s = G.session(trigger);
  const r = await G.pre(s, trigger, { gates: BAD });
  assert.strictEqual(r.kind, "deny", `${trigger}: ${r.kind}`);
  assert.ok(r.text.includes("note.txt:1") && r.text.includes("check-root-names"), `${trigger}: ${r.text}`);
  const { displayed } = G.record(s.sid);
  assert.strictEqual(displayed.step, STEP[trigger], trigger);
  assert.match(displayed.key, /^[0-9a-f]{8}$/);
  assert.match(displayed.set_hash, /^[0-9a-f]{64}$/);
}));
caseEnd();

caseBegin("a-clean-tree-passes-silently", "hooks/early-precommit-gate.js");
test("a clean tree passes every boundary without a word", () => all(["write_tests", "write_code", "docs"], async (trigger) => {
  const r = await G.pre(G.session(trigger), trigger);
  assert.deepStrictEqual([r.kind, r.ran], ["silent", true], `${trigger}: ${r.text}`);
}));
caseEnd();

caseBegin("a-run-that-cannot-finish-is-told-and-let-through", "hooks/early-precommit-gate.js");
test("a timeout and a broken checker are told and let through at every boundary", () => all(["write_tests", "write_code", "docs"], async (trigger) => {
  const slow = await G.pre(G.session(trigger), trigger, { gates: { "check-plans-artifacts": { hang: true } }, env: G.AGED });
  assert.deepStrictEqual([slow.kind, slow.ran], ["notify", true], `${trigger}: timeout`);
  const broken = await G.pre(G.session(trigger), trigger, { gates: { "check-plans-artifacts": { throw: "fell over" } } });
  assert.strictEqual(broken.kind, "notify", `${trigger}: checker`);
  assert.ok(broken.text.includes("check-plans-artifacts"), broken.text);
}));
caseEnd();

caseBegin("violations-and-unconfirmed-are-both-shown", "hooks/early-precommit-gate/message.js");
test("with violations and an unconfirmed gate the notice shows both", async () => {
  const r = await G.pre(G.session("write_code"), "write_code", { gates: { ...BAD, "check-plans-artifacts": { throw: "fell over" } } });
  assert.strictEqual(r.kind, "deny");
  assert.ok(r.text.includes("note.txt:1") && r.text.includes("check-plans-artifacts"), r.text);
});
caseEnd();

caseBegin("the-worktree-of-the-session-is-judged", "hooks/early-precommit-gate.js");
test("the session's worktree is judged wherever the call comes from; without any repo the run is let through", async () => {
  const s = G.session("write_code", { files: { "src/lang.js": `${cjk(1)}\n` } });
  const away = await G.pre(s, "write_code", { cwd: W.H });
  assert.strictEqual(away.kind, "deny");
  assert.ok(away.text.includes("src/lang.js:1"), away.text);
  const lost = G.session("write_code");
  const nowhere = W.tmp("nowhere");
  G.F.setTop(lost.sid, { session_start_context: { cwd: nowhere, git_branch: null } });
  const r = await G.pre(lost, "write_code", { cwd: nowhere, gates: BAD, env: { GIT_CEILING_DIRECTORIES: TMP } });
  assert.deepStrictEqual([r.kind, r.ran], ["notify", false]);
});
caseEnd();

caseBegin("review-tests-runs-only-when-the-boundary-was-not-passed", "hooks/early-precommit-gate/trigger.js");
test("review-tests runs the checks only when write_tests was not passed in this round", async () => {
  const evidence = G.session("review_tests");
  assert.strictEqual((await G.pre(evidence, "review_tests")).ran, true, "completed by evidence alone");
  const s = G.session("write_tests");
  assert.strictEqual((await G.pre(s, "write_tests")).kind, "silent");
  G.complete(s, "write_tests");
  assert.strictEqual((await G.pre(s, "review_tests", { gates: BAD })).ran, false, "passed by the command");
  G.reopen(s, "write_tests");
  G.complete(s, "write_tests");
  assert.strictEqual((await G.pre(s, "review_tests", { gates: BAD })).kind, "deny", "opened again");
});
caseEnd();

caseBegin("a-command-that-failed-is-no-passage", "hooks/early-precommit-gate/trigger.js");
test("a completion command let through but never completed is no passage", async () => {
  const s = G.session("write_tests");
  assert.strictEqual((await G.pre(s, "write_tests")).kind, "silent");
  assert.strictEqual((await G.pre(s, "review_tests", { gates: BAD })).kind, "deny");
});
caseEnd();

caseBegin("an-unconfirmed-run-is-no-passage", "hooks/early-precommit-gate/trigger.js");
test("a run let through as unconfirmed is no passage", async () => {
  const s = G.session("write_tests");
  assert.strictEqual((await G.pre(s, "write_tests", { gates: { "check-plans-artifacts": { throw: "x" } } })).kind, "notify");
  G.complete(s, "write_tests");
  assert.strictEqual((await G.pre(s, "review_tests")).ran, true);
});
caseEnd();

caseBegin("a-new-cycle-needs-a-new-passage", "hooks/early-precommit-gate/trigger.js");
test("a passage of an earlier cycle does not count", async () => {
  const s = G.session("write_tests");
  await G.pre(s, "write_tests");
  G.complete(s, "write_tests");
  G.F.append(s.sid, [G.F.cycleBoundary(1), ...G.F.completeRange("workflow_init", "review_tests")]);
  assert.strictEqual((await G.pre(s, "review_tests", { gates: BAD })).kind, "deny");
});
caseEnd();

caseBegin("calls-that-are-no-trigger-start-nothing", "hooks/early-precommit-gate/trigger.js");
test("calls that are no trigger start no child and say nothing", () => all([
  ["another command", bash("git status")], ["next-step without a step", bash(NEXT_STEP("--list"))],
  ["a skipped step", bash(NEXT("write_tests", "--skipped --skip-reason x --next"))], ["a reopened step", bash(NEXT("write_code", "--pending"))],
  ["another step", bash(NEXT("detail"))], ["another step's sentinel", bash(MARK("review_docs"))], ["an unfinished step's sentinel", bash(MARK("write_code", "in_progress"))],
  ["a mention in quotes", bash(`git log --grep "${NEXT("write_tests").replace(/"/g, "'")}"`)], ["another skill", skill("run-tests")], ["a longer skill name", skill("review-tests-extra")],
], async ([label, call]) => {
  const r = await G.pre(G.session("write_code"), call, { gates: BAD });
  assert.deepStrictEqual([r.kind, r.ran], ["silent", false], label);
}));
caseEnd();

caseBegin("other-spellings-of-a-skill-are-triggers", "hooks/early-precommit-gate/trigger.js");
test("a namespaced skill name is the same trigger", async () => {
  const r = await G.pre(G.session("docs"), skill("plugin:review-docs"), { gates: BAD });
  assert.strictEqual(r.kind, "deny");
});
caseEnd();

caseBegin("no-state-or-workflow-off-starts-nothing", "hooks/early-precommit-gate.js");
test("a session without workflow state, and one under WORKFLOW_OFF, start no child", async () => {
  const s = G.session("write_code");
  const none = await G.pre({ sid: `${s.sid}-unknown`, dir: s.dir }, "write_code", { gates: BAD });
  assert.deepStrictEqual([none.kind, none.ran], ["silent", false], "no state");
  const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${s.sid}.workflow-off`);
  fs.writeFileSync(marker, "");
  const off = await G.pre(s, "write_code", { gates: BAD });
  assert.deepStrictEqual([off.kind, off.ran], ["silent", false], "WORKFLOW_OFF");
  fs.rmSync(marker);
  assert.strictEqual((await G.pre(s, "write_code", { gates: BAD })).kind, "deny", "the same session without the marker");
});
caseEnd();

caseBegin("a-subagent-completes-by-command-not-by-sentinel", "hooks/early-precommit-gate/trigger.js");
test("a subagent's next-step is a trigger and its sentinel is not", async () => {
  const opts = { gates: BAD, agentId: "agent-1" };
  assert.strictEqual((await G.pre(G.session("write_tests"), "write_tests", opts)).kind, "deny");
  const r = await G.pre(G.session("write_tests"), "write_tests_mark", opts);
  assert.deepStrictEqual([r.kind, r.ran], ["silent", false]);
});
caseEnd();

caseBegin("the-notice-groups-violations-by-owner", "hooks/early-precommit-gate/message.js");
test("each violation stands under the owner that can mend it", async () => {
  const s = G.session("write_code", { files: { "scripts/nobit.sh": "#!/bin/bash\n" } });
  const r = await G.pre(s, "write_code", { gates: {
    "check-md-contracts": { rc: 1, lines: ["tests/hooks/a.js:2: t", "docs/b.md:3: d", "src/c.js:4: s", "bin/check-root-names/classification.json:5: r", "no place at all zq"] },
    "check-root-names": { rc: 1, lines: ["src/named.js:6: n"] },
  } });
  const body = r.text.slice(0, r.text.indexOf("WORKFLOW_EARLY_CHECK_ACCEPTED"));
  const owner = (needle) => {
    const at = body.indexOf(needle);
    assert.ok(at >= 0, `${needle} is not in the notice`);
    return ["test-writer", "main conversation", "/update-docs", "write_code"]
      .map((name) => [body.lastIndexOf(name, at), name]).sort((a, b) => b[0] - a[0])[0][1];
  };
  for (const [needle, want] of [
    ["tests/hooks/a.js:2", "test-writer"], ["docs/b.md:3", "/update-docs"], ["src/c.js:4", "write_code"], ["scripts/nobit.sh", "write_code"],
    ["bin/check-root-names/classification.json:5", "main conversation"], ["src/named.js:6", "main conversation"], ["no place at all zq", "main conversation"],
  ]) assert.strictEqual(owner(needle), want, needle);
  assert.match(body, /--chmod=\+x/, "the execute bit is mended in the real index");
});
caseEnd();

caseBegin("the-notice-ends-with-the-way-out", "hooks/early-precommit-gate/message.js");
test("the notice ends with the sentinel for this boundary and the key it recorded", () => all(["review_tests", "write_code", "docs"], async (trigger) => {
  const s = G.session(trigger);
  const r = await G.pre(s, trigger, { gates: BAD });
  const { key } = G.record(s.sid).displayed;
  const at = r.text.indexOf(`<<WORKFLOW_EARLY_CHECK_ACCEPTED: step=${STEP[trigger]} key=${key} `);
  assert.ok(at > r.text.indexOf("note.txt:1"), `${trigger}: ${r.text}`);
}));
caseEnd();

caseBegin("a-long-notice-moves-to-a-file", "hooks/early-precommit-gate/message.js");
test("a notice over the limit is cut, and the whole text is in the control directory until it fits again", async () => {
  const s = G.session("write_code");
  const lines = Array.from({ length: 120 }, (_, i) => `src/f${i}.js:${i + 1}: ${"w".repeat(90)}`);
  const file = G.control(s.sid, REPORT);
  const long = await G.pre(s, "write_code", { gates: MD(...lines) });
  assert.strictEqual(long.kind, "deny");
  assert.ok(Buffer.byteLength(long.text) <= LIMIT, `${Buffer.byteLength(long.text)} bytes`);
  assert.ok(long.text.replace(/\\/g, "/").includes(file.replace(/\\/g, "/")), "the notice names the file");
  assert.ok(long.text.includes("src/f0.js:1:") && long.text.includes(G.record(s.sid).displayed.key), "the first violation and the key");
  const whole = fs.readFileSync(file, "utf8");
  for (const l of lines) assert.ok(whole.includes(l.slice(0, l.indexOf(" "))), l.slice(0, 20));
  await G.pre(s, "write_code", { gates: BAD });
  assert.ok(!fs.existsSync(file), "a short notice removes the file");
  await G.pre(s, "write_code", { gates: MD(...lines) });
  assert.ok(fs.existsSync(file));
  assert.strictEqual((await G.pre(s, "write_code")).kind, "silent");
  assert.ok(!fs.existsSync(file), "a pass removes the file");
});
caseEnd();

caseBegin("the-hook-is-registered-three-times", "settings.json");
test("settings.json registers the hook for Bash and Skill before, and for Skill after", () => {
  const { hooks } = JSON.parse(fs.readFileSync(path.join(REPO, "settings.json"), "utf8"));
  const rows = (event) => hooks[event].flatMap((g) => g.hooks.filter((h) => h.command.includes(HOOK)).map((h) => ({ tools: g.matcher.split("|").sort().join("|"), timeout: h.timeout })));
  const before = rows("PreToolUse");
  assert.deepStrictEqual(before.map((r) => r.tools).sort(), ["Bash|runCommands|runInTerminal", "Skill"]);
  const src = fs.readFileSync(path.join(REPO, "hooks", HOOK), "utf8");
  const own = /const HOOK_TIMEOUT_MS = (\d+);/.exec(src);
  assert.ok(own, "HOOK_TIMEOUT_MS is not declared");
  assert.strictEqual(Number(own[1]), 120000);
  for (const r of before) assert.strictEqual(r.timeout * 1000, Number(own[1]), r.tools);
  assert.deepStrictEqual(rows("PostToolUse"), [{ tools: "Skill", timeout: 5 }]);
});
caseEnd();
