"use strict";
// tests/bin/feature-2941-workflow-init-driver-pm.js
// Tests: bin/workflow/workflow-init-driver
// Tags: TL2, scope:issue-specific, pm-session, workflow-init, driver, issue-3258, token-validation
// #2941: the driver is the last line against /wf-init reached through the Skill tool in a PM
// session. A session with the PM mark (active or archived) gets ACTION=blocked REASON=pm-session.
// The run has no tokens and a gh that always fails, so nothing reaches a real forge.
// TL3 gap: a live Skill-tool call of wf-init in a PM session is not driven; the driver runs directly.

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const assert = require("node:assert");
const { test, after } = require("node:test");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pm-drv-"));
const bin = path.join(tmp, "bin");
const repo = path.join(tmp, "repo");
const transcripts = path.join(tmp, "transcripts");
for (const d of [bin, repo, transcripts]) fs.mkdirSync(d);
fs.writeFileSync(path.join(bin, "gh"), "#!/bin/bash\necho 'fake gh: offline' >&2\nexit 1\n", { mode: 0o755 });
gitInit(repo);
after(() => { fs.rmSync(tmp, { recursive: true, force: true }); restore(); });

const DRIVER = path.join(P.ROOT, "bin", "workflow", "workflow-init-driver");

// drive(sid, extraEnv) -> {kv, out} of one driver run with CLAUDE_CODE_SESSION_ID=sid.
function drive(sid, extraEnv = {}) {
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_TRANSCRIPT_BASE_DIR: transcripts, ...extraEnv };
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  env[key] = `${bin}${path.delimiter}${env[key]}`;
  const r = cp.spawnSync(process.execPath, [DRIVER], { cwd: repo, env, encoding: "utf8", timeout: 60000 });
  const kv = {};
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !(m[1] in kv)) kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1");
  }
  return { kv, out: `rc=${r.status} err=${r.error ? r.error.message : ""} stdout=${String(r.stdout).slice(0, 400)} stderr=${String(r.stderr).slice(0, 300)}` };
}

const SID = { active: P.uuid(0x29417001), archived: P.uuid(0x29417002), plain: P.uuid(0x29417003) };

caseBegin("driver-blocks-pm-session", "bin/workflow/workflow-init-driver");
for (const [kind, at] of [["active", null], ["archived", "2026-11-02T00:00:00.000Z"]]) {
  test(`a ${kind} PM session -> ACTION=blocked REASON=pm-session`, () => {
    P.seedPm(SID[kind], P.pm({ tag: `PM-drv${kind[0]}`, issues: [2941], archived_at: at }));
    const r = drive(SID[kind]);
    assert.deepStrictEqual([r.kv.ACTION, r.kv.REASON], ["blocked", "pm-session"], r.out);
    assert.strictEqual(P.wfInitStatus(SID[kind]), "pending", "the PM session must not begin a workflow");
  });
}
test("control: a plain session is not refused as pm-session", () => {
  P.seedState(SID.plain);
  const r = drive(SID.plain, { NON_GITHUB: "1" });
  assert.ok(r.kv.ACTION, `the driver printed no ACTION: ${r.out}`);
  assert.notStrictEqual(r.kv.REASON, "pm-session", r.out);
});
caseEnd();

// #3258: the token guard is parseIssueFlagValue, so a bare canonical N passes and a non-canonical
// number is refused. The logging gh records each call and fails, so the run stops at fetch-issues
// with a checkpoint whose state.issues is what detect-issues parsed.
const logBin = path.join(tmp, "log-bin");
const ghLog = path.join(tmp, "gh-calls.log").replace(/\\/g, "/");
fs.mkdirSync(logBin);
fs.writeFileSync(path.join(logBin, "gh"), `#!/bin/bash\necho "$*" >> '${ghLog}'\necho 'fake gh: offline' >&2\nexit 1\n`, { mode: 0o755 });
let tokSid = 0x32580000;
// driveTokens(tokens) -> {kv, out, gh, issues} of one driver run on a fresh plain session.
function driveTokens(tokens) {
  const sid = P.uuid(++tokSid);
  P.seedState(sid);
  fs.rmSync(ghLog, { force: true });
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: sid, CLAUDE_TRANSCRIPT_BASE_DIR: transcripts };
  delete env.NON_GITHUB;
  const key = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  env[key] = `${logBin}${path.delimiter}${env[key]}`;
  const r = cp.spawnSync(process.execPath, [DRIVER, ...tokens], { cwd: repo, env, encoding: "utf8", timeout: 60000 });
  const kv = {};
  for (const line of String(r.stdout || "").split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !(m[1] in kv)) kv[m[1]] = m[2].replace(/^'(.*)'$/, "$1");
  }
  let gh = [];
  try { gh = fs.readFileSync(ghLog, "utf8").split(/\r?\n/).filter(Boolean); } catch (_) { /* no gh call */ }
  let issues = null;
  try { issues = JSON.parse(fs.readFileSync(kv.CHECKPOINT, "utf8")).state.issues; } catch (_) { /* no checkpoint */ }
  return { kv, gh, issues, out: `rc=${r.status} stdout=${String(r.stdout).slice(0, 400)} stderr=${String(r.stderr).slice(0, 300)} gh=${JSON.stringify(gh)}` };
}
const guardRefused = (r) => r.kv.ACTION === "blocked" && /^invalid_token_/.test(r.kv.REASON || "");

caseBegin("driver-token-guard-refuses-non-canonical-numbers", "bin/workflow/workflow-init-driver");
for (const tok of ["#0", "#007", "007", "0"]) {
  test(`token ${JSON.stringify(tok)} -> ACTION=blocked REASON=invalid_token_format, no gh call`, () => {
    const r = driveTokens([tok]);
    assert.deepStrictEqual([r.kv.ACTION, r.kv.REASON], ["blocked", "invalid_token_format"], r.out);
    assert.deepStrictEqual(r.gh, [], r.out);
  });
}
caseEnd();

caseBegin("driver-token-guard-accepts-bare-and-hash-numbers", "bin/workflow/workflow-init-driver");
for (const [label, tokens, issues] of [
  ["'15'", ["15"], [15]],
  ["'#15' (the existing form)", ["#15"], [15]],
  ["'15' '#16'", ["15", "#16"], [15, 16]],
  ["' 15 ' (one argv with surrounding spaces)", [" 15 "], [15]],
]) {
  test(`tokens ${label} pass the guard and reach gh issue view 15`, () => {
    const r = driveTokens(tokens);
    assert.ok(r.kv.ACTION, `the driver printed no ACTION: ${r.out}`);
    assert.ok(!guardRefused(r), `refused by the token guard: ${r.out}`);
    assert.ok(r.gh.some((c) => /^issue view 15( |$)/.test(c)), `gh issue view 15 was not invoked: ${r.out}`);
    assert.deepStrictEqual(r.issues, issues, r.out);
  });
}
caseEnd();
