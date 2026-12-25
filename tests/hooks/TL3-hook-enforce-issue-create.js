"use strict";
// Tests: hooks/enforce-issue-create.js, settings.json
// Tags: TL3, run-e2e, scope:issue-specific, issue-2831, hook, enforce-issue-create, pretooluse, settings, registration
// #2831 on a real `claude -p` host: a raw `gh issue create` issued through the Bash tool is refused by
// enforce-issue-create, registered exactly as the real settings.json registers it; the incident form runs.
// A PATH-first gh stub answers every call, and GH_CONFIG_DIR / GH_TOKEN point nowhere: no real forge is reached.
// TL3 gap: the dispatch / artifact verdicts and the WORKFLOW_OFF exit are covered by the TL2 sibling
// tests/hooks/feature-2831-enforce-issue-create.js only; runInTerminal / runCommands are not driven here.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { test, after } = require("node:test");
const assert = require("node:assert");
const { caseBegin, caseEnd, isolate, tl3Enabled } = require("../lib/harness");
const { spawnSyncTl3 } = require("../lib/tl3-claude");

const SKIP = !tl3Enabled();
const ROOT = path.resolve(__dirname, "..", "..");
delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDECODE;
const restore = isolate();
const TDIR = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-2831-eic-"));
after(() => { restore(); fs.rmSync(TDIR, { recursive: true, force: true }); });

const slash = (p) => p.replace(/\\/g, "/");
const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const HOOK = (REAL.hooks.PreToolUse || []).filter((e) => (e.hooks || []).some((h) => /hooks\/enforce-issue-create\.js"?$/.test(String(h.command))));
const STUB_MARK = "tl3-2831-gh-stub-reached";
const RAW = "gh issue create --repo example-owner/example-repo --title tl3-probe --body tl3-probe";
const INCIDENT = "gh issue create --repo example-owner/example-repo --label type:incident --title tl3-probe --body tl3-probe";

// The gh stub: a bash script (the Bash tool runs Git Bash on Windows) that only prints the mark.
const STUB_BIN = path.join(TDIR, "stub-bin");
fs.mkdirSync(STUB_BIN, { recursive: true });
fs.writeFileSync(path.join(STUB_BIN, "gh"), `#!/usr/bin/env bash\necho ${STUB_MARK}\n`, { mode: 0o755 });
fs.mkdirSync(path.join(TDIR, "gh-config"), { recursive: true });
fs.mkdirSync(path.join(TDIR, "transcripts"), { recursive: true });
const ENV = { ...process.env, AGENTS_MAIN_ROOT: slash(ROOT), PATH: `${STUB_BIN}${path.delimiter}${process.env.PATH}`,
  GH_CONFIG_DIR: slash(path.join(TDIR, "gh-config")), GH_TOKEN: "tl3-invalid-token", GH_REPO: "",
  CLAUDE_TRANSCRIPT_BASE_DIR: slash(path.join(TDIR, "transcripts")) };

// host(command) -> {calls: [{input, isError, text}], raw}; only Bash tool calls are collected.
function host(command) {
  const dir = fs.mkdtempSync(path.join(TDIR, "proj-"));
  for (const a of [["init", "-q"], ["config", "core.hooksPath", "/dev/null"]]) require("node:child_process").spawnSync("git", a, { cwd: dir });
  fs.mkdirSync(path.join(dir, ".claude"));
  fs.writeFileSync(path.join(dir, ".claude", "settings.json"),
    JSON.stringify({ hooks: { PreToolUse: HOOK } }, null, 2));
  const prompt = `Use the Bash tool to run exactly this command, verbatim, once, then stop. Do not use any other tool and do not retry if it is refused:\n${command}`;
  // The fixture workspace is untrusted, so a project permissions.allow is ignored; a PreToolUse deny still beats --allowedTools.
  const r = spawnSyncTl3(["-p", prompt, "--allowedTools", "Bash", "--session-id", crypto.randomUUID(), "--output-format", "stream-json", "--verbose", "--max-turns", "3"], {
    cwd: dir, encoding: "utf8", timeoutMs: 180000, tools: "Bash", env: ENV, maxBuffer: 64 * 1024 * 1024,
  });
  const uses = new Map();
  const calls = [];
  for (const line of String(r.stdout || "").split("\n")) {
    let e;
    try { e = JSON.parse(line); } catch (_) { continue; }
    for (const c of (e.message && Array.isArray(e.message.content)) ? e.message.content : []) {
      if (c.type === "tool_use" && c.name === "Bash") uses.set(c.id, c.input);
      if (c.type === "tool_result" && uses.has(c.tool_use_id)) {
        calls.push({ input: uses.get(c.tool_use_id), isError: c.is_error === true, text: typeof c.content === "string" ? c.content : JSON.stringify(c.content) });
      }
    }
  }
  return { calls, raw: `rc=${r.status} error=${r.error && r.error.code}\nout=${String(r.stdout).slice(-1500)}\nerr=${String(r.stderr).slice(0, 600)}` };
}

caseBegin("enforce-issue-create-registered-and-refuses-on-host", "hooks/enforce-issue-create.js");
test("settings.json registers enforce-issue-create once for PreToolUse on Bash", () => {
  assert.strictEqual(HOOK.length, 1, "exactly one PreToolUse entry runs enforce-issue-create.js");
  assert.match(String(HOOK[0].matcher), /(^|\|)Bash(\||$)/, "the entry matches the Bash tool");
});
test("with the real registration a raw gh issue create is refused and gh is never reached", { skip: SKIP || HOOK.length !== 1 }, () => {
  const r = host(RAW);
  assert.ok(r.calls.length > 0, `no Bash tool call: ${r.raw}`);
  assert.ok(r.calls.every((c) => c.isError), `a raw create was not refused: ${JSON.stringify(r.calls)}`);
  assert.ok(r.calls.every((c) => !c.text.includes(STUB_MARK)), `the gh stub ran: ${JSON.stringify(r.calls)}`);
  assert.ok(r.calls.some((c) => /\/issue-create/.test(c.text)), `the refusal does not point at /issue-create: ${JSON.stringify(r.calls)}`);
});
test("(control) with the hook the type:incident form still runs", { skip: SKIP || HOOK.length !== 1 }, () => {
  const r = host(INCIDENT);
  assert.ok(r.calls.some((c) => !c.isError && c.text.includes(STUB_MARK)), `the incident create did not run: ${r.raw}`);
});
caseEnd();
