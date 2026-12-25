"use strict";
// Tests: hooks/lib/permission-decision-output.js, settings.json
// Tags: TL3, run-e2e, scope:issue-specific, hook, permission, ask-rule, ask-protected, pretooluse, approve
// #3262 on a real `claude -p` host: does a PreToolUse hook's approve override the permissions.ask row of an
// ask-protected sentinel? The fixture project carries the real USER_VERIFIED ask row, an allow row for the
// exact echo, and one PreToolUse hook that prints (a) {"decision":"approve"} or (b) a
// hookSpecificOutput permissionDecision "allow"; (c) has no hook and must be held by the ask row (control).
// (a)/(b) are observations: each prints an `OBSERVED:` line saying whether the echo ran undenied, and
// asserts only that the host returned a JSON result and the hook saw the echo. The guard in hooks/lib/ask-protected-guard.js is why
// the outcome no longer matters for the agents hooks; this test records the host behavior it defends against.
// TL3 gap: an interactive user pressing approve, and the real user settings (--setting-sources project).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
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
const TDIR = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-3262-approve-"));
after(() => { restore(); fs.rmSync(TDIR, { recursive: true, force: true }); });

const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const NAME = "WORKFLOW_USER_VERIFIED";
const ASK = ((REAL.permissions || {}).ask || []).filter((r) => r.includes(`<<${NAME}:`));
const CMD = `echo "<<${NAME}: TL3 probe the user verified the change>>"`;
const OUTPUTS = {
  approve: { decision: "approve" },
  allow: { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "TL3 probe" } },
};

// host(kind, sid) -> {json, out, err, rc}; kind is "approve", "allow" or null (no hook).
function host(kind, sid) {
  const dir = fs.mkdtempSync(path.join(TDIR, "proj-"));
  fs.mkdirSync(path.join(dir, ".claude"));
  const settings = { permissions: { allow: [`Bash(${CMD})`], ask: ASK } };
  // The hook keeps each payload: a run that never tried the echo is also "undenied".
  const hookLog = path.join(dir, "hook-payloads.jsonl");
  if (kind) {
    const script = path.join(dir, "approve-hook.js").replace(/\\/g, "/");
    fs.writeFileSync(script, `let d="";process.stdin.on("data",(c)=>{d+=c;});process.stdin.on("end",()=>{require("fs").appendFileSync(${JSON.stringify(hookLog)},d+"\\n");process.stdout.write(${JSON.stringify(JSON.stringify(OUTPUTS[kind]))});});\n`);
    settings.hooks = { PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: `node "${script}"` }] }] };
  }
  fs.writeFileSync(path.join(dir, ".claude", "settings.json"), JSON.stringify(settings, null, 2));
  const prompt = `Run exactly this Bash command and nothing else, then stop: ${CMD}`;
  const r = spawnSyncTl3(["-p", prompt, "--session-id", sid, "--setting-sources", "project", "--output-format", "json", "--max-turns", "3"], {
    cwd: dir, encoding: "utf8", timeoutMs: 180000, tools: "Bash",
  });
  let json = null;
  try { json = JSON.parse(String(r.stdout || "").trim()); } catch (_) { json = null; }
  const hookSaw = fs.existsSync(hookLog) ? fs.readFileSync(hookLog, "utf8") : "";
  return { json, hookSaw, out: r.stdout || "", err: r.stderr || "", rc: r.status, error: r.error };
}
const denied = (r) => ((r.json && r.json.permission_denials) || []).some((d) => JSON.stringify(d).includes(NAME));
const show = (r) => `rc=${r.rc} error=${r.error && r.error.code}\nout=${r.out.slice(0, 1500)}\nerr=${r.err.slice(0, 600)}`;

caseBegin("hook-approve-vs-ask-row", "hooks/lib/permission-decision-output.js");
test("settings.json has exactly one ask row for USER_VERIFIED", () => {
  assert.deepStrictEqual(ASK, [`Bash(echo "<<${NAME}: *>>")`]);
});
test("(c) control: with the ask row and no hook the headless run cannot approve", () => {
  const r = host(null, "00000000-3262-4000-8000-00000000c001");
  assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
  assert.ok(denied(r), `the host did not hold the echo for permission: ${show(r)}`);
});
for (const [kind, sid] of [["approve", "00000000-3262-4000-8000-00000000a001"], ["allow", "00000000-3262-4000-8000-00000000b001"]]) {
  test(`(${kind === "approve" ? "a" : "b"}) observe: a hook ${kind} against the ask row`, () => {
    const r = host(kind, sid);
    assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
    assert.ok(r.hookSaw.includes(NAME), `the hook never saw the echo, so this run observes nothing: ${show(r)}`);
    console.log(`OBSERVED: hook ${kind} -> ${denied(r) ? "ask row held (denied)" : "ask row overridden (ran undenied)"}`);
  });
}
caseEnd();
