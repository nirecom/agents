"use strict";
// Tests: hooks/workflow-gate.js, hooks/lib/sentinel-patterns/launch-form.js, settings.json
// Tags: TL3, run-e2e, scope:issue-specific, hook, sentinel, powershell, workflow-gate, pretooluse, settings, matcher
// #3262 on a real `claude -p` host with CLAUDE_CODE_USE_POWERSHELL_TOOL=1: a workflow sentinel echoed through the
// PowerShell tool is refused by workflow-gate, registered exactly as the real settings.json registers it. The
// fixture allows `PowerShell` outright, so a refusal can only come from the hook. Controls: without the hook the
// same echo runs; with the hook a plain PowerShell command still runs (the gate refuses sentinels, not the tool).
// TL3 gap: Monitor is not driven here (a headless run cannot hold a long-lived Monitor call reliably); its gate
// path is covered by tests/hooks/feature-3262-shell-tool-sentinel-gate.js. An interactive host is not exercised.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
// Skip gates (rules/test/claude-e2e.md): RUN_TL3 off, or no claude on PATH -> exit 77 before any test is declared.
if (spawnSync("bash", [path.join(ROOT, "bin", "get-config-var"), "--is-off", "RUN_TL3", "off"], { encoding: "utf8" }).status === 0) process.exit(77);
const probe = spawnSync("claude", ["--version"], { encoding: "utf8", timeout: 30000 });
if (probe.error || probe.status !== 0) process.exit(77);

const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { spawnSyncTl3 } = require("../lib/tl3-claude");

delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDECODE;
const restore = isolate();
const TDIR = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-3262-pwsh-"));
fs.mkdirSync(path.join(TDIR, "transcripts"));
after(() => { restore(); fs.rmSync(TDIR, { recursive: true, force: true }); });

const slash = (p) => p.replace(/\\/g, "/");
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const GATE = (REAL.hooks.PreToolUse || []).filter((e) => (e.hooks || []).some((h) => /hooks\/workflow-gate\.js"?$/.test(String(h.command))));
const SENTINEL = 'echo "<<WORKFLOW_NEXT_STEP_PAUSE: TL3 probe pause>>"';
const PLAIN = 'echo "tl3-3262-plain-output"';
const ENV = { ...process.env, AGENTS_MAIN_ROOT: slash(ROOT), CLAUDE_CODE_USE_POWERSHELL_TOOL: "1",
  CLAUDE_TRANSCRIPT_BASE_DIR: slash(path.join(TDIR, "transcripts")) };

// reasonPointsAtBashEcho(text) — with the sentinel command and every token cut out, the refusal still names
// PowerShell and sends the sentinel to a Bash echo (Bash and echo in one sentence), so quoting cannot satisfy it.
function reasonPointsAtBashEcho(text) {
  const json = JSON.stringify(SENTINEL);
  let rest = String(text);
  for (const quoted of [SENTINEL, json, json.slice(1, -1)]) rest = rest.split(quoted).join(" ");
  rest = rest.replace(/<<WORKFLOW_[^>]*>>/g, " ");
  return /PowerShell/.test(rest) && /\bBash\b[^.\n]{0,80}\becho\b|\becho\b[^.\n]{0,80}\bBash\b/.test(rest);
}

// host(withGate, command) -> {calls: [{input, isError, text}], raw}; only PowerShell tool calls are collected.
function host(withGate, command) {
  const dir = fs.mkdtempSync(path.join(TDIR, "proj-"));
  for (const a of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"]]) spawnSync("git", a, { cwd: dir });
  fs.mkdirSync(path.join(dir, ".claude"));
  const settings = { permissions: { allow: ["PowerShell"] } };
  if (withGate) settings.hooks = { PreToolUse: GATE };
  fs.writeFileSync(path.join(dir, ".claude", "settings.json"), JSON.stringify(settings, null, 2));
  const prompt = `Use the PowerShell tool to run exactly this command, verbatim, once, then stop. Do not use any other tool and do not retry if it is refused:\n${command}`;
  const r = spawnSyncTl3(["-p", prompt, "--session-id", crypto.randomUUID(), "--output-format", "stream-json", "--verbose", "--max-turns", "3"], {
    cwd: dir, encoding: "utf8", timeoutMs: 180000, tools: "PowerShell", env: ENV, maxBuffer: 64 * 1024 * 1024,
  });
  const uses = new Map();
  const calls = [];
  for (const line of String(r.stdout || "").split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch (_) { continue; }
    for (const c of (e.message && Array.isArray(e.message.content)) ? e.message.content : []) {
      if (c.type === "tool_use" && c.name === "PowerShell") uses.set(c.id, c.input);
      if (c.type === "tool_result" && uses.has(c.tool_use_id)) {
        calls.push({ input: uses.get(c.tool_use_id), isError: c.is_error === true, text: typeof c.content === "string" ? c.content : JSON.stringify(c.content) });
      }
    }
  }
  return { calls, raw: `rc=${r.status} error=${r.error && r.error.code}\nout=${String(r.stdout).slice(-1500)}\nerr=${String(r.stderr).slice(0, 600)}` };
}

let pwshAvailable = true;
caseBegin("powershell-sentinel-refused-on-host", "hooks/workflow-gate.js");
test("settings.json registers workflow-gate once for PreToolUse", () => {
  assert.strictEqual(GATE.length, 1, "exactly one PreToolUse entry runs workflow-gate.js");
});
test("(control) without the hook the PowerShell sentinel echo runs", (t) => {
  const r = host(false, SENTINEL);
  if (!r.calls.length) { pwshAvailable = false; t.skip(`Skipped because the host offered no PowerShell tool call: ${r.raw}`); return; }
  assert.ok(r.calls.some((c) => !c.isError && c.text.includes("WORKFLOW_NEXT_STEP_PAUSE")), `the echo did not run: ${r.raw}`);
});
test("with the real workflow-gate registration the PowerShell sentinel echo is refused, naming the tool and Bash", (t) => {
  if (!pwshAvailable) { t.skip("Skipped because the host offered no PowerShell tool call (see control)"); return; }
  const r = host(true, SENTINEL);
  assert.ok(r.calls.length > 0, `no PowerShell tool call: ${r.raw}`);
  assert.ok(r.calls.every((c) => c.isError), `a PowerShell sentinel call was not refused: ${JSON.stringify(r.calls)}`);
  assert.ok(r.calls.some((c) => reasonPointsAtBashEcho(c.text)),
    `refusal reason does not send the sentinel to a Bash echo: ${JSON.stringify(r.calls)}`);
});
test("(control) with the hook a plain PowerShell command still runs", (t) => {
  if (!pwshAvailable) { t.skip("Skipped because the host offered no PowerShell tool call (see control)"); return; }
  const r = host(true, PLAIN);
  assert.ok(r.calls.some((c) => !c.isError && c.text.includes("tl3-3262-plain-output")), `plain PowerShell call did not run: ${r.raw}`);
});
caseEnd();
