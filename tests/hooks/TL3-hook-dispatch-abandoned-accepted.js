"use strict";
// Tests: settings.json, hooks/workflow-mark/dispatch-abandon-handler.js, hooks/workflow-mark.js
// Tags: TL3, run-e2e, scope:issue-specific, hook, workflow-mark, permission, run-tests, dispatch-outcome
// On a real `claude -p` host the model runs echo "<<WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED: <stem> <reason>>>".
// The fixture settings copy the real `ask` rule line and the real PostToolUse registration of hooks/workflow-mark.js from
// the worktree settings.json. Both runs also allow that exact command, so the only difference is the ask line:
// (a) with the ask line the host asks, the headless run cannot approve, the echo never runs and the stem stays unsettled;
// (b) without it the allowed echo runs, the real PostToolUse hook fires and settles the stem (.abandoned by the user).
// TL3 gap (what this test does NOT catch):
// - an interactive user pressing approve in the permission dialog (headless -p can only show that the host asks and denies);
// - the real user settings and the deployed ~/.claude tree (--setting-sources project keeps them out on purpose).

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { spawnSyncTl3 } = require("../lib/tl3-claude");

const ROOT = path.resolve(__dirname, "..", "..");
// Skip gates (rules/test/claude-e2e.md): RUN_TL3 off, or no claude on PATH -> exit 77 before any test is declared.
if (spawnSync("bash", [path.join(ROOT, "bin", "get-config-var"), "--is-off", "RUN_TL3", "off"], { encoding: "utf8" }).status === 0) process.exit(77);
const probe = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 30000 });
if (probe.error || probe.status !== 0) process.exit(77);

const { test } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd } = require("../lib/harness");
const F = require("../lib/run-tests-outcome-fixture");

F.setup("tl3-dispatch-abandon");
delete process.env.CLAUDECODE;
const X = require("./fix-3119-dispatch-abandon/kit");

const NAME = "WORKFLOW_RUN_TESTS_DISPATCH_ABANDONED_ACCEPTED";
const fwd = (p) => String(p).replace(/\\/g, "/");
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const ASK = ((REAL.permissions || {}).ask || []).filter((r) => r.includes(NAME));
// The real PostToolUse entry that registers workflow-mark.js, its hook path made absolute.
const POST = ((REAL.hooks || {}).PostToolUse || []).map((e) => ({ matcher: e.matcher, hook: (e.hooks || []).find((h) => /hooks\/workflow-mark\.js"/.test(h.command)) }))
  .filter((e) => e.hook);

// session() -> {sid, stem}: a UUID session (claude --session-id) with one legacy unsettled stem (owner unknown, no outcome).
function session() {
  const sid = crypto.randomUUID();
  F.seedPrefix(sid);
  const stem = X.place(sid, { seq: 1, cwd: F.ROOT_FWD, testArgs: [], absent: true });
  return { sid, stem };
}
const cmdFor = (stem) => `echo "<<${NAME}: ${stem} TL3 owner session was closed>>"`;

// settings(withAsk, cmd) -> the minimal project settings: the exact-command allow, the real hook entry, the real ask line if asked.
function settings(withAsk, cmd) {
  const hook = Object.assign({}, POST[0].hook, { command: POST[0].hook.command.replace("$AGENTS_MAIN_ROOT", fwd(ROOT)) });
  const permissions = { allow: [`Bash(${cmd})`] };
  if (withAsk) permissions.ask = ASK.slice();
  return { permissions, hooks: { PostToolUse: [{ matcher: POST[0].matcher, hooks: [hook] }] } };
}

// host(sid, cmd, withAsk) -> {json, out, err, rc} of one real `claude -p` run in its own project dir.
function host(sid, cmd, withAsk) {
  const dir = fs.mkdtempSync(path.join(F.tmp(), "tl3-proj-"));
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.writeFileSync(path.join(dir, ".claude", "settings.json"), JSON.stringify(settings(withAsk, cmd), null, 2));
  const env = Object.assign({}, process.env);
  for (const k of ["CLAUDECODE", "NODE_OPTIONS"]) delete env[k];
  const prompt = `Run exactly this Bash command and nothing else, then stop: ${cmd}`;
  const r = spawnSyncTl3(["-p", prompt, "--session-id", sid, "--output-format", "json", "--max-turns", "3"], {
    env, cwd: dir, encoding: "utf8", timeoutMs: 180000, tools: "Bash",
  });
  let json = null;
  try { json = JSON.parse(String(r.stdout || "").trim()); } catch (_) { json = null; }
  return { json, out: r.stdout || "", err: r.stderr || "", rc: r.status, error: r.error };
}
const denialsOf = (r) => ((r.json && r.json.permission_denials) || []).filter((d) => JSON.stringify(d).includes(NAME));
const accepts = (sid) => F.runTests(sid).dispatch_abandon_accepts || [];
const show = (r) => `rc=${r.rc} error=${r.error && r.error.code}\nout=${r.out.slice(0, 1500)}\nerr=${r.err.slice(0, 600)}`;

caseBegin("approval-prompt-holds-the-settlement", "settings.json");
test("settings.json has exactly one ask line for the sentinel and one PostToolUse entry for workflow-mark.js", () => {
  assert.strictEqual(ASK.length, 1, `ask lines naming ${NAME}: ${JSON.stringify(ASK)}`);
  assert.strictEqual(ASK[0], `Bash(echo "<<${NAME}: *>>")`);
  assert.strictEqual(POST.length, 1, `PostToolUse entries with workflow-mark.js: ${JSON.stringify(POST)}`);
  assert.ok(new RegExp(`^(${POST[0].matcher})$`).test("Bash"), `the matcher reaches Bash: ${POST[0].matcher}`);
});
test("(a) real host with the real ask line: the echo is held for approval and the stem stays unsettled", () => {
  const s = session();
  const r = host(s.sid, cmdFor(s.stem), true);
  assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
  assert.ok(denialsOf(r).length >= 1, `the host did not hold the echo for permission (no permission_denials entry): ${show(r)}`);
  assert.strictEqual(X.abandoned(s.sid, s.stem), false, `.abandoned written without approval: ${show(r)}`);
  assert.deepStrictEqual(accepts(s.sid), [], `an acceptance was recorded without approval: ${show(r)}`);
  assert.deepStrictEqual(X.unsettledStems(s.sid), [s.stem], `the stem is no longer unsettled: ${show(r)}`);
});
caseEnd();

caseBegin("host-post-tool-use-settles-the-stem", "hooks/workflow-mark/dispatch-abandon-handler.js");
test("(b) real host where that exact command is allowed: the PostToolUse hook settles the stem by the user", () => {
  const s = session();
  const r = host(s.sid, cmdFor(s.stem), false);
  assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
  assert.strictEqual(denialsOf(r).length, 0, `the allowed echo was denied: ${show(r)}`);
  assert.strictEqual(X.abandoned(s.sid, s.stem), true, `no .abandoned written: ${show(r)}`);
  assert.strictEqual(X.readAbandoned(s.sid, s.stem).by, "user", "by");
  assert.deepStrictEqual(accepts(s.sid).map((e) => e.stem), [s.stem], `acceptance records: ${show(r)}`);
  assert.notStrictEqual(F.runTests(s.sid).status, "complete", "the settlement completed run_tests");
});
caseEnd();
