"use strict";
// Tests: hooks/workflow-gate.js, hooks/lib/sentinel-patterns/launch-form.js, hooks/lib/tool-command-text.js
// Tags: TL2, ask-protected, sentinel, powershell, monitor, workflow-gate, pretooluse, subprocess, table-driven, scope:issue-specific, pwsh-not-required
// #3262: a workflow sentinel takes effect only as a Bash echo. A PowerShell or Monitor call whose command
// carries a complete `<<WORKFLOW_...>>` token is refused by workflow-gate with a reason naming the tool; any
// other PowerShell / Monitor call gets no decision at all (an approve would skip the host permission prompt).
// Bash / runInTerminal / runCommands are never judged by nonCommandShellViolation. Under WORKFLOW_OFF the
// gate is bypassed as for the Bash form refusals, so only "no approve / allow" is asserted there.
// TL3 gap: the real host firing workflow-gate for a PowerShell tool call is covered by
// tests/hooks/TL3-hook-powershell-sentinel-refusal.js (RUN_TL3=on); this file spawns the hook directly.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDE_PROJECT_DIR;
const ROOT = path.resolve(__dirname, "..", "..");
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3262sh-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => { restore(); fs.rmSync(SCRATCH, { recursive: true, force: true }); });

const LAUNCH_FORM = "hooks/lib/sentinel-patterns/launch-form.js";
// need(rel, name) — a missing module or export fails the case with the reason, not a harness crash.
function need(rel, name) {
  let mod;
  try {
    mod = require(path.join(ROOT, rel));
  } catch (e) {
    assert.fail(`${rel} is not loadable (not implemented yet?): ${e.message.split("\n")[0]}`);
  }
  assert.strictEqual(typeof mod[name], "function", `${rel} must export ${name}`);
  return mod[name];
}

const UV = 'echo "<<WORKFLOW_USER_VERIFIED: probe the user verified the change>>"';
const MARK = 'echo "<<WORKFLOW_MARK_STEP_research_complete>>"';
const PAUSE = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: probe pause>>"';
const REENTRY = 'echo "<<WORKFLOW_REENTRY_APPROVED_run_tests: step=run_tests kind=reentry-approval probe>>"';
// [label, command] — every row carries one complete sentinel token, so a non-command shell tool is refused.
const SENTINEL_ROWS = [
  ["ask-protected", UV],
  ["not-ask-protected", MARK],
  ["reentry-lowercase-suffix", REENTRY],
  ["chain", `Write-Output start; ${PAUSE}`],
  ["multiline", "Get-Date\nWrite-Output '<<WORKFLOW_RESEARCH_NOT_NEEDED: docs only change>>'"],
  ["bare-token", "<<WORKFLOW_ENFORCE_WORKFLOW_OFF>>"],
];
// [label, command] — no complete token: ordinary commands and searches for the bare prefix.
const PLAIN_ROWS = [
  ["ordinary", "Get-ChildItem -Force"],
  ["bare-prefix-search", 'Select-String -Path hooks -Pattern "<<WORKFLOW_"'],
  ["prefix-regex-search", "rg -n '<<WORKFLOW_[A-Z0-9_]+' hooks"],
  ["unterminated", 'Write-Output "<<WORKFLOW_USER_VERIFIED: no close"'],
];
const NON_COMMAND_SHELLS = ["PowerShell", "Monitor"];
// Monitor's `ws` form opens a WebSocket and runs no shell, so it is outside the refusal.
const WS_ROWS = [
  ["ws", { ws: { url: "wss://events.example.com/stream", protocols: ["v1"] }, description: "probe", timeout_ms: 300000 }],
  ["ws-token-in-description", { ws: { url: "wss://events.example.com/stream" }, description: "<<WORKFLOW_NEXT_STEP_PAUSE: probe>>", timeout_ms: 300000 }],
];

// reasonMisses(reason, tool, command) -> [] when the reason, with the command and every sentinel token cut out,
// still names the tool and sends the sentinel to a Bash echo (Bash and echo in one sentence, either order).
const BASH_ECHO = /\bBash\b[^.\n]{0,80}\becho\b|\becho\b[^.\n]{0,80}\bBash\b/;
function reasonMisses(reason, tool, command) {
  const json = JSON.stringify(String(command));
  let rest = String(reason || "");
  for (const quoted of [String(command), json, json.slice(1, -1)]) if (quoted) rest = rest.split(quoted).join(" ");
  rest = rest.replace(/<<WORKFLOW_[^>]*>>/g, " ");
  const miss = [];
  if (!rest.includes(tool)) miss.push(`names ${tool}`);
  if (!BASH_ECHO.test(rest)) miss.push("points at a Bash echo");
  return miss;
}

caseBegin("non-command-shell-violation-table", "hooks/lib/sentinel-patterns/launch-form.js");
test("nonCommandShellViolation refuses a complete sentinel token from PowerShell / Monitor only", () => {
  // Probe: a reason that only quotes the command (which carries `echo`) beside the tool name does not pass.
  assert.notDeepStrictEqual(reasonMisses(`PowerShell blocked by the Bash form check: ${PAUSE}`, "PowerShell", PAUSE), []);
  assert.deepStrictEqual(reasonMisses("PowerShell cannot emit a sentinel; use a standalone echo in the Bash tool.", "PowerShell", PAUSE), []);
  const fn = need(LAUNCH_FORM, "nonCommandShellViolation");
  for (const tool of NON_COMMAND_SHELLS) {
    for (const [label, command] of SENTINEL_ROWS) {
      const why = fn(tool, { command });
      assert.strictEqual(typeof why, "string", `${tool} ${label}: a violation string`);
      assert.deepStrictEqual(reasonMisses(why, tool, command), [], `${tool} ${label}: reason: ${why}`);
    }
    for (const [label, command] of PLAIN_ROWS) assert.strictEqual(fn(tool, { command }), null, `${tool} ${label}`);
  }
  // Command tools are never judged here (their own form checks own them); non-shell tools and bad input are null.
  const NULL_ROWS = [
    ["Bash", { command: UV }], ["Bash", { command: `${PAUSE} && ${MARK}` }],
    ["runInTerminal", { command: MARK }], ["runCommands", { commands: [MARK, UV] }],
    ["Read", { command: MARK, file_path: "x" }], ["Edit", { command: UV }], ["AskUserQuestion", { command: UV }],
    ["PowerShell", {}], ["PowerShell", { command: "" }], ["PowerShell", { command: 42 }],
    ["Monitor", { command: [MARK] }], ["Monitor", { command: null }], ["PowerShell", null], ["Monitor", undefined],
    ["PowerShell", 'echo "<<WORKFLOW_MARK_STEP_x>>"'],
    ...WS_ROWS.map(([, input]) => ["Monitor", input]),
  ];
  for (const [tool, input] of NULL_ROWS) assert.strictEqual(fn(tool, input), null, `${tool} ${JSON.stringify(input)}`);
});
caseEnd();

caseBegin("launch-form-reads-shell-tool-ssot", "hooks/lib/sentinel-patterns/launch-form.js");
test("probe: nonCommandShellViolation follows tool-command-text.js's shell-tool list, not a private copy", () => {
  need(LAUNCH_FORM, "nonCommandShellViolation");
  const tctPath = require.resolve(path.join(ROOT, "hooks", "lib", "tool-command-text.js"));
  const real = require(tctPath);
  assert.ok(Array.isArray(real.SHELL_TOOL_NAMES), "tool-command-text.js must export SHELL_TOOL_NAMES");
  const hooksDir = path.join(ROOT, "hooks") + path.sep;
  // load(names) -> nonCommandShellViolation re-required with tool-command-text.js swapped for a copy listing `names`.
  const load = (names) => {
    for (const k of Object.keys(require.cache)) if (k.startsWith(hooksDir) && k !== tctPath) delete require.cache[k];
    const list = Object.freeze([...names]);
    require.cache[tctPath].exports = { ...real, SHELL_TOOL_NAMES: list, isShellTool: (n) => list.includes(n) };
    return require(path.join(ROOT, LAUNCH_FORM)).nonCommandShellViolation;
  };
  try {
    const added = load([...real.SHELL_TOOL_NAMES, "FakeShell"]);
    assert.strictEqual(typeof added("FakeShell", { command: PAUSE }), "string", "a shell tool added to the SSOT is refused");
    const dropped = load(real.SHELL_TOOL_NAMES.filter((n) => n !== "Monitor"));
    assert.strictEqual(dropped("Monitor", { command: PAUSE }), null, "a shell tool removed from the SSOT is no longer judged");
    assert.strictEqual(typeof dropped("PowerShell", { command: PAUSE }), "string", "the other shell tool is still refused");
  } finally {
    require.cache[tctPath].exports = real;
    for (const k of Object.keys(require.cache)) if (k.startsWith(hooksDir) && k !== tctPath) delete require.cache[k];
  }
});
caseEnd();

// gate(tool, input, sid) -> {out} from the real workflow-gate hook (exit 0 and one JSON object asserted).
const ENV = { ...process.env, AGENTS_MAIN_ROOT: ROOT, CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") };
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.CLAUDECODE;
function gate(tool, input, sid) {
  const payload = JSON.stringify({ session_id: sid, hook_event_name: "PreToolUse", cwd: SCRATCH, tool_name: tool, tool_input: input });
  const r = spawnSync(process.execPath, [path.join(ROOT, "hooks", "workflow-gate.js")],
    { input: payload, env: ENV, cwd: SCRATCH, encoding: "utf8", timeout: 60000, windowsHide: true });
  assert.ok(!r.error, `workflow-gate spawned: ${r.error && r.error.message}`);
  const raw = String(r.stdout || "").trim();
  let out = null;
  try { out = raw ? JSON.parse(raw) : {}; } catch (_) { out = null; }
  assert.ok(out && typeof out === "object", `workflow-gate wrote one JSON object (rc=${r.status}): ${raw.slice(0, 200)}`);
  assert.strictEqual(r.status, 0, `workflow-gate exit 0: ${String(r.stderr).slice(0, 200)}`);
  return { out };
}
const decisionOf = (out) => out.decision || ((out.hookSpecificOutput || {}).permissionDecision) || "none";
let sidSeq = 0;
const nextSid = (tag) => `f3262sh-${tag}-${++sidSeq}`;

caseBegin("gate-refuses-shell-tool-sentinel", "hooks/workflow-gate.js");
test("workflow-gate blocks a PowerShell / Monitor call carrying a sentinel, naming the tool", () => {
  const misses = [];
  for (const tool of NON_COMMAND_SHELLS) {
    for (const [label, command] of SENTINEL_ROWS) {
      const { out } = gate(tool, { command, description: "probe" }, nextSid("blk"));
      const reason = String(out.reason || "");
      const miss = out.decision === "block" ? reasonMisses(reason, tool, command) : ["block"];
      if (miss.length) misses.push(`${tool}/${label}: ${decisionOf(out)} missing ${miss.join(", ")}: ${reason.slice(0, 100)}`);
    }
  }
  assert.deepStrictEqual(misses, [], "PowerShell / Monitor sentinel calls not refused with a tool-naming reason");
});
caseEnd();

caseBegin("gate-no-decision-for-plain-shell-tool", "hooks/workflow-gate.js");
test("workflow-gate outputs {} for a PowerShell / Monitor call without a sentinel", () => {
  const seen = [];
  for (const tool of NON_COMMAND_SHELLS) {
    for (const [label, command] of PLAIN_ROWS) {
      const { out } = gate(tool, { command, description: "probe" }, nextSid("plain"));
      if (JSON.stringify(out) !== "{}") seen.push(`${tool}/${label}: ${JSON.stringify(out).slice(0, 120)}`);
    }
  }
  assert.deepStrictEqual(seen, [], "output other than {} on a PowerShell / Monitor call without a sentinel");
});
caseEnd();

caseBegin("gate-monitor-ws-no-output", "hooks/workflow-gate.js");
test("workflow-gate outputs {} for a Monitor `ws` call (no command, no shell)", () => {
  for (const [label, input] of WS_ROWS) {
    assert.deepStrictEqual(gate("Monitor", input, nextSid("ws")).out, {}, `Monitor ${label}`);
  }
});
caseEnd();

// gatedCommitFixture(tag) -> {sid, command}: a staged repo and a begun state (workflow_init complete, every
// other step pending), so `git commit` is premature and the commit gate blocks it when issued via Bash.
function gatedCommitFixture(tag) {
  const repo = path.join(SCRATCH, `repo-${tag}`);
  fs.mkdirSync(repo);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", timeout: 30000, windowsHide: true });
    assert.strictEqual(r.status, 0, `fixture git ${args.join(" ")}: ${r.stderr}`);
  };
  git("init", "-q", "-b", "main");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  fs.writeFileSync(path.join(repo, "README.md"), "init\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "initial");
  fs.writeFileSync(path.join(repo, "app.js"), "src\n");
  git("add", "app.js");
  const sid = nextSid(tag);
  const { VALID_STEPS } = require(path.join(ROOT, "hooks", "workflow-state.js"));
  const now = new Date().toISOString();
  const steps = Object.fromEntries(VALID_STEPS.map((s) => [s, { status: "pending", updated_at: null }]));
  steps.workflow_init = { status: "complete", updated_at: now };
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.json`),
    JSON.stringify({ version: 1, session_id: sid, created_at: now, steps }, null, 2));
  return { sid, command: `git -C "${repo.replace(/\\/g, "/")}" commit -m x` };
}

caseBegin("gate-shell-tool-skips-other-gates", "hooks/workflow-gate.js");
test("workflow-gate runs only the sentinel refusal for PowerShell / Monitor: a Bash-gated commit gets no decision", () => {
  const { sid, command } = gatedCommitFixture("commit");
  // Positive control: the same command in the same fixture is blocked when issued via Bash, so the case is not vacuous.
  const ctl = gate("Bash", { command, description: "probe" }, sid).out;
  assert.strictEqual(decisionOf(ctl), "block", `control: Bash commit is gated: ${JSON.stringify(ctl).slice(0, 200)}`);
  for (const tool of NON_COMMAND_SHELLS) {
    assert.deepStrictEqual(gate(tool, { command, description: "probe" }, sid).out, {}, `${tool}: early return outputs {}`);
  }
});
caseEnd();

caseBegin("gate-workflow-off-never-approves-shell-tool", "hooks/workflow-gate.js");
test("WORKFLOW_OFF: workflow-gate still emits no approve / allow for a PowerShell / Monitor call", () => {
  const leaks = [];
  for (const tool of NON_COMMAND_SHELLS) {
    for (const [label, command] of [...PLAIN_ROWS, ...SENTINEL_ROWS]) {
      const sid = nextSid("off");
      fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.workflow-off`), "probe\n");
      const { out } = gate(tool, { command }, sid);
      if (["approve", "allow"].includes(decisionOf(out))) leaks.push(`${tool}/${label}: ${decisionOf(out)}`);
    }
  }
  // Control: the marker is honoured — a Bash call under the same WORKFLOW_OFF is still approved as before.
  const sid = nextSid("off-ctl");
  fs.writeFileSync(path.join(process.env.WORKFLOW_STATE_DIR, `${sid}.workflow-off`), "probe\n");
  assert.strictEqual(decisionOf(gate("Bash", { command: "git status" }, sid).out), "approve", "control: Bash under WORKFLOW_OFF");
  assert.deepStrictEqual(leaks, [], "approve / allow on a PowerShell / Monitor call under WORKFLOW_OFF");
});
caseEnd();

caseBegin("gate-command-tools-unchanged", "hooks/workflow-gate.js");
test("control: Bash / runInTerminal / runCommands sentinel echoes and plain Bash are not refused by the shell-tool rule", () => {
  const ROWS = [
    ["Bash", { command: PAUSE }, "approve"],
    ["Bash", { command: MARK }, "approve"],
    ["runInTerminal", { command: PAUSE }, "approve"],
    ["runCommands", { commands: [MARK] }, "approve"],
    ["Bash", { command: "git status" }, "approve"],
  ];
  const got = ROWS.map(([tool, input]) => `${tool} ${JSON.stringify(input)}: ${decisionOf(gate(tool, input, nextSid("ctl")).out)}`);
  assert.deepStrictEqual(got, ROWS.map(([tool, input, want]) => `${tool} ${JSON.stringify(input)}: ${want}`));
});
caseEnd();
