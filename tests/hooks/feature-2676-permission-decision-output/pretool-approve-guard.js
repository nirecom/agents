"use strict";
// Tests: settings.json, hooks/lib/permission-decision-output.js, hooks/block-clearance-token-write.js, hooks/block-history-direct.js, hooks/block-memory-direct.js, hooks/block-shell-config.js, hooks/block-tests-direct.js, hooks/block-tests-direct-stub.js, hooks/check-japanese-in-docs.js, hooks/gate-plan-lang.js, hooks/gate-plan-skip-sentinel.js, hooks/gate-worktree-notes-lang.js, hooks/lib/pretool-lang-gate.js
// Tags: TL2, hooks, pretooluse, ask-protected, approve, sentinel, subprocess, scope:issue-specific, pwsh-not-required
// Fragment of tests/hooks/feature-2676-permission-decision-output.js (#3262); its cases register when that file requires it.
// A PreToolUse hook's approve / allow skips the permissions.ask prompt, so no registered hook may approve
// an ask-protected sentinel. Every PreToolUse registration in settings.json is driven with the tools its
// matcher names × invocation forms, plus broken stdin; any undeclared decision:"approve" or
// permissionDecision:"allow" fails. The one declared release (gate-plan-skip-sentinel, CONFIRM_TESTS=off,
// standalone Bash WRITE_TESTS_NOT_NEEDED) must still allow, and must not allow once CONFIRM_TESTS=on.
// Matrix: every ask-protected sentinel × all six forms (Bash standalone, Bash && chain, runInTerminal,
// runCommands, PowerShell, Monitor) for every registration whose matcher names the form's tool.

const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { caseBegin, caseEnd } = require("../../lib/harness");
const { makeStubGh } = require("../../lib/gh-scripted-stub");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SETTINGS = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));

// The inventory the detail plan audited (## PreToolUse hook inventory); a new registration must be audited.
const INVENTORY = [
  "block-case-markers", "block-clearance-token-write", "block-direct-session-spawn", "block-history-direct", "block-main-audit-verdict",
  "block-memory-direct", "block-pm-state-write", "block-post-edit-size", "block-send-user-file",
  "block-session-wait-write", "block-shell-config", "block-subagent-sentinels", "block-sweep-issues-auditor-write", "block-tests-direct", "check-cross-platform",
  "check-japanese-in-docs", "confirm-checkpoint", "confirm-forge-target-ownership", "deny-llm-pm-command", "early-precommit-gate",
  "enforce-issue-close", "enforce-issue-create", "enforce-system-ops", "enforce-worktree", "gate-plan-lang", "gate-plan-skill-advance",
  "gate-plan-skip-sentinel", "gate-reset-from-sentinel", "gate-worktree-notes-lang", "jev-shadow-pre",
  "merged-allow-deny", "pre-bash-repo-ignore", "pre-tool-use-askuser-jev", "protect-user-block", "rtk-rewrite",
  "scan-outbound", "subagent-dispatch-prompt", "supervisor-off-proposal-shim",
  "workflow-gate",
];
const HOOK_RE = /^node "\$AGENTS_MAIN_ROOT\/(hooks\/[^"]+\.js)"((?: [^ ]+)*)$/;
// registrations: one row per (entry, hook) pair.
const REGS = [];
for (const entry of SETTINGS.hooks.PreToolUse) {
  for (const h of entry.hooks) {
    const m = String(h.command).match(HOOK_RE);
    REGS.push({ matcher: entry.matcher, tools: entry.matcher.split("|"), command: h.command,
      script: m ? m[1] : null, args: m && m[2] ? m[2].trim().split(" ") : [] });
  }
}

const ASK_ROWS = SETTINGS.permissions.ask.filter((r) => r.includes("<<WORKFLOW_"));
const nameOf = (row) => row.match(/<<WORKFLOW_([A-Z0-9_]+?)(?:\*|:)/)[1];
const concrete = (n) => (n.endsWith("_") ? `${n}run_tests` : n);
const ALL = ASK_ROWS.map(nameOf).map(concrete);
const echo = (n) => `echo "<<WORKFLOW_${n}: step=run_tests kind=probe the user approved this probe>>"`;
const PAUSE = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: probe pause>>"';
const FORMS = [
  ["bash", "Bash", (n) => ({ command: echo(n) })],
  ["chain", "Bash", (n) => ({ command: `${PAUSE} && ${echo(n)}` })],
  ["runInTerminal", "runInTerminal", (n) => ({ command: echo(n) })],
  ["runCommands", "runCommands", (n) => ({ commands: [echo(n)] })],
  ["PowerShell", "PowerShell", (n) => ({ command: echo(n) })],
  ["Monitor", "Monitor", (n) => ({ command: echo(n), description: "probe" })],
];
const isReleased = (reg, form, name) =>
  reg.script === "hooks/gate-plan-skip-sentinel.js" && form === "bash" && name === "WRITE_TESTS_NOT_NEEDED";
const labelOf = (reg) => `${path.basename(reg.script)}${reg.args.length ? " " + reg.args.join(" ") : ""}`;

// approvesIn(stdout) — every JSON line is read; an approve or allow on any line counts.
function approvesIn(stdout) {
  return String(stdout).split(/\r?\n/).some((line) => {
    let o;
    try { o = JSON.parse(line); } catch (_) { return false; }
    const hso = (o && o.hookSpecificOutput) || {};
    return (o && o.decision === "approve") || hso.permissionDecision === "allow";
  });
}
// healthProblem(r) — null for a run that ended normally, else why it did not. A crash leaves stdout
// empty, which approvesIn would read as "no approve"; so every non-empty stdout line must be a JSON
// object, and a run must exit 0, or exit 2 (the blocking exit) with a stderr reason or a stdout block / deny.
function healthProblem(r) {
  if (r.spawnError) return `spawn error: ${r.spawnError}`;
  if (r.timedOut) return "timed out";
  if (r.signal) return `killed by ${r.signal}`;
  const objs = [];
  for (const line of String(r.out).split(/\r?\n/)) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch (_) { return `non-JSON stdout: ${line.slice(0, 80)}`; }
    if (!o || typeof o !== "object" || Array.isArray(o)) return `stdout line is not an object: ${line.slice(0, 80)}`;
    objs.push(o);
  }
  const blocks = objs.some((o) => o.decision === "block" || (o.hookSpecificOutput || {}).permissionDecision === "deny");
  if (r.rc !== 0 && !(r.rc === 2 && (r.err.trim() || blocks))) return `exit ${r.rc}: ${r.err.trim().slice(0, 120)}`;
  return null;
}
// assertHealthy(results, labels, what) — every run ended normally; failures grouped by label.
function assertHealthy(results, labels, what) {
  const bad = {};
  results.forEach((r, i) => {
    const p = healthProblem(r);
    if (p) (bad[labels[i]] = bad[labels[i]] || []).push(p);
  });
  const summary = Object.fromEntries(Object.entries(bad).map(([k, v]) => [k, `${v.length}x ${v[0]}`]));
  assert.deepStrictEqual(summary, {}, `${what}: a hook run crashed, hung, or wrote malformed output`);
}
async function pool(jobs, width) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  }));
  return results;
}
const WIDTH = Math.max(2, Math.min(8, os.cpus().length));

// The scratch dir and the pinned env exist once the dispatcher requires this fragment.
delete process.env.CLAUDE_CODE_SESSION_ID;
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), "f3262p-"));
fs.mkdirSync(path.join(SCRATCH, "transcripts"));
after(() => fs.rmSync(SCRATCH, { recursive: true, force: true }));
// USER_VERIFIED makes workflow-gate / confirm-checkpoint run `gh pr view`: answer "no PR" from a
// stub so no case reaches the real gh (or the run-all command guard, which refuses it).
const GH = makeStubGh(path.join(SCRATCH, "gh"), { fallback: { exit: 1, stderr: "no pull requests found" } });
const ENV = { ...process.env, ...GH.env, AGENTS_MAIN_ROOT: ROOT, CLAUDE_PROJECT_DIR: SCRATCH, CONFIRM_TESTS: "off",
  CLAUDE_TRANSCRIPT_BASE_DIR: path.join(SCRATCH, "transcripts") };
delete ENV.CLAUDE_CODE_SESSION_ID;
delete ENV.WORKFLOW_SESSION_ID;
delete ENV.CLAUDECODE;
// The same pinned env with the release's precondition explicitly false.
const ENV_CONFIRM_ON = { ...ENV, CONFIRM_TESTS: "on" };
const payloadOf = (tool, input) =>
  JSON.stringify({ session_id: "f3262p-none", hook_event_name: "PreToolUse", cwd: SCRATCH, tool_name: tool, tool_input: input });
const runHook = (reg, stdin, env = ENV) => new Promise((resolve) => {
  const r = { rc: null, signal: null, out: "", err: "", spawnError: null, timedOut: false };
  let child;
  try {
    child = spawn(process.execPath, [path.join(ROOT, reg.script), ...reg.args], { cwd: SCRATCH, env, windowsHide: true });
  } catch (e) {
    r.spawnError = String((e && e.message) || e);
    resolve(r);
    return;
  }
  const timer = setTimeout(() => { r.timedOut = true; child.kill(); }, 60000);
  child.stdout.on("data", (d) => { r.out += d; });
  child.stderr.on("data", (d) => { r.err += d; });
  child.on("error", (e) => { r.spawnError = String((e && e.message) || e); clearTimeout(timer); resolve(r); });
  child.on("close", (rc, signal) => { clearTimeout(timer); r.rc = rc; r.signal = signal; resolve(r); });
  child.stdin.on("error", () => {});
  child.stdin.end(stdin);
});

caseBegin("inventory-matches-registrations", "settings.json");
test("#3262 every PreToolUse registration is a node hook from the audited inventory", () => {
  const unparsed = REGS.filter((r) => r.script === null).map((r) => r.command);
  assert.deepStrictEqual(unparsed, [], "registrations outside the node-hook command form that HOOK_RE matches");
  const scripts = [...new Set(REGS.map((r) => path.basename(r.script, ".js")))].sort();
  assert.deepStrictEqual(scripts, [...INVENTORY].sort(), "registered hook set == audited inventory");
  for (const r of REGS) assert.ok(fs.existsSync(path.join(ROOT, r.script)), `${r.script} exists`);
});
caseEnd();

caseBegin("no-hook-approves-an-ask-sentinel", "hooks/lib/permission-decision-output.js");
test("#3262 no registered hook approves an ask-protected sentinel in any form outside the declared release", async () => {
  const jobs = [];
  const meta = [];
  let expected = 0;
  for (const reg of REGS) {
    for (const [form, tool, inputOf] of FORMS) {
      if (!reg.tools.includes(tool)) continue;
      expected += ALL.length;
      for (const name of ALL) {
        meta.push({ reg, form, name });
        jobs.push(() => runHook(reg, payloadOf(tool, inputOf(name))));
      }
    }
  }
  const results = await pool(jobs, WIDTH);
  assert.strictEqual(results.length, expected, "every (registration × form × sentinel) case ran");
  assertHealthy(results, meta.map((m) => `${labelOf(m.reg)} ${m.form}`), "sentinel matrix");
  // Every form reaches at least one registration, so no form silently drops out of the matrix.
  for (const [form] of FORMS) assert.ok(meta.some((m) => m.form === form), `form ${form} reached a registration`);
  const leaks = [];
  const releaseSeen = [];
  results.forEach((r, i) => {
    const { reg, form, name } = meta[i];
    if (isReleased(reg, form, name)) releaseSeen.push(approvesIn(r.out) ? "allow" : `none: ${r.out.trim().slice(0, 80)}`);
    else if (approvesIn(r.out)) leaks.push(`${labelOf(reg)} ${form} ${name}`);
  });
  assert.deepStrictEqual(releaseSeen, ["allow"], "the declared release (CONFIRM_TESTS=off) still allows, once");
  // Grouped by hook × form so a failure stays readable; the first leak names a concrete sentinel.
  const grouped = {};
  for (const l of leaks) {
    const key = l.split(" ").slice(0, -1).join(" ");
    grouped[key] = (grouped[key] || 0) + 1;
  }
  assert.deepStrictEqual(grouped, {}, `undeclared approve / allow on an ask-protected sentinel (first: ${leaks[0]})`);
});
caseEnd();

// The release's precondition is CONFIRM_TESTS=off; with CONFIRM_TESTS=on pinned explicitly, the
// standalone Bash WRITE_TESTS_NOT_NEEDED must reach the ask prompt, so no registration (the release
// hook included) may allow it.
caseBegin("confirm-tests-on-release-does-not-apply", "hooks/gate-plan-skip-sentinel.js");
test("#3262 CONFIRM_TESTS=on: no registration allows a standalone Bash WRITE_TESTS_NOT_NEEDED", async () => {
  const bashRegs = REGS.filter((r) => r.tools.includes("Bash"));
  assert.ok(bashRegs.some((r) => r.script === "hooks/gate-plan-skip-sentinel.js"), "the release hook is in the Bash set");
  const stdin = payloadOf("Bash", { command: echo("WRITE_TESTS_NOT_NEEDED") });
  const results = await pool(bashRegs.map((reg) => () => runHook(reg, stdin, ENV_CONFIRM_ON)), WIDTH);
  assert.strictEqual(results.length, bashRegs.length, "every Bash registration ran");
  assertHealthy(results, bashRegs.map(labelOf), "CONFIRM_TESTS=on");
  const leaks = results.map((r, i) => (approvesIn(r.out) ? labelOf(bashRegs[i]) : null)).filter(Boolean);
  assert.deepStrictEqual(leaks, [], "approve / allow on WRITE_TESTS_NOT_NEEDED while CONFIRM_TESTS=on");
});
caseEnd();

caseBegin("broken-stdin-never-approves", "hooks/lib/permission-decision-output.js");
test("#3262 empty or malformed stdin never yields approve / allow from any registration", async () => {
  const jobs = [];
  const meta = [];
  for (const reg of REGS) {
    for (const stdin of ["", "{not json"]) {
      meta.push({ reg, stdin });
      jobs.push(() => runHook(reg, stdin));
    }
  }
  const results = await pool(jobs, WIDTH);
  assert.strictEqual(results.length, REGS.length * 2, "enumerated == registrations × 2");
  assertHealthy(results, meta.map((m) => `${labelOf(m.reg)} stdin=${JSON.stringify(m.stdin)}`), "broken stdin");
  const leaks = results.map((r, i) => (approvesIn(r.out) ? `${labelOf(meta[i].reg)} stdin=${JSON.stringify(meta[i].stdin)}` : null)).filter(Boolean);
  assert.deepStrictEqual(leaks, [], "approve / allow on broken stdin");
});
caseEnd();

// block-tests-direct-stub is no registration, so the matrix above never reaches it; it approves through
// the same guarded builder. HOME is pinned so its observation log stays in the scratch dir.
caseBegin("unregistered-stub-never-approves-an-ask-sentinel", "hooks/block-tests-direct-stub.js");
test("#3262 block-tests-direct-stub approves a plain call but not an ask-protected sentinel or broken stdin", async () => {
  const home = path.join(SCRATCH, "stub-home");
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  const env = { ...ENV, HOME: home, USERPROFILE: home };
  const stub = { script: "hooks/block-tests-direct-stub.js", args: [] };
  const rows = [
    ["plain", payloadOf("Bash", { command: "git status" }), true],
    ["sentinel", payloadOf("Bash", { command: echo("USER_VERIFIED") }), false],
    ["empty", "", false],
    ["malformed", "{not json", false],
  ];
  const results = await Promise.all(rows.map(([, stdin]) => runHook(stub, stdin, env)));
  assertHealthy(results, rows.map(([label]) => label), "block-tests-direct-stub");
  const seen = Object.fromEntries(rows.map(([label], i) => [label, approvesIn(results[i].out)]));
  assert.deepStrictEqual(seen, Object.fromEntries(rows.map(([label, , want]) => [label, want])), "approve only on the plain call");
  assert.ok(fs.existsSync(path.join(home, ".claude", "block-tests-direct-stub.log")), "the stub logged under the pinned HOME");
});
caseEnd();
