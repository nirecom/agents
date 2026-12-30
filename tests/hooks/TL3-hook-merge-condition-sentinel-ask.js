"use strict";
// Tests: settings.json
// Tags: TL3, run-e2e, scope:issue-specific, regression-3229, hook, permission, ask-rule, high-reject, reproduction-waived, plan-impact
// #3229 S3 / S9 and #2929 on a real `claude -p` host: the model runs the WORKFLOW_HIGH_REJECT_ACCEPTED, the
// WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED and the WORKFLOW_PLAN_IMPACT_USER_VERDICT echo via Bash. The fixture settings copy the real `ask` line of each sentinel
// from the worktree settings.json and also allow that exact command, so the only difference is the ask line:
// (a) with it the host asks and the headless run cannot approve (a permission_denials entry);
// (b) without it the echo runs undenied, so the hold in (a) comes from the ask line alone. The temp project is
// untrusted, so the host may ignore the allow line; a plain echo still runs without a prompt, so (b) holds.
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
const { parseRecords, collectBlocks, commandTextOf, resultTextOf } = require("../lib/tl3-turn-transcript");

delete process.env.CLAUDE_CODE_SESSION_ID;
delete process.env.CLAUDECODE;
const restore = isolate();
const TDIR = fs.mkdtempSync(path.join(os.tmpdir(), "tl3-3229-ask-"));
after(() => { restore(); fs.rmSync(TDIR, { recursive: true, force: true }); });

const REAL = JSON.parse(fs.readFileSync(path.join(ROOT, "settings.json"), "utf8"));
const askOf = (name) => ((REAL.permissions || {}).ask || []).filter((r) => r.includes(name));
const SENTINELS = [
  ["WORKFLOW_HIGH_REJECT_ACCEPTED", "fmt=detail-plan discrim=a1a1a1a1 TL3 the user approved this reject",
    "00000000-3229-4000-8000-00000000a001", "00000000-3229-4000-8000-00000000a002"],
  ["WORKFLOW_REPRODUCTION_UNVERIFIED_ACCEPTED", "TL3 no lab hardware to reproduce the crash",
    "00000000-3229-4000-8000-00000000b001", "00000000-3229-4000-8000-00000000b002"],
  ["WORKFLOW_PLAN_IMPACT_USER_VERDICT", "result=none key=0a1b2c3d reason=TL3 the user found nothing to fix",
    "00000000-2929-4000-8000-00000000c001", "00000000-2929-4000-8000-00000000c002"],
];

// host(name, cmd, sid, withAsk) -> {json, out, err, rc} of one real `claude -p` run in its own project dir.
function host(name, cmd, sid, withAsk) {
  const dir = fs.mkdtempSync(path.join(TDIR, "proj-"));
  fs.mkdirSync(path.join(dir, ".claude"));
  const permissions = { allow: [`Bash(${cmd})`] };
  if (withAsk) permissions.ask = askOf(name);
  fs.writeFileSync(path.join(dir, ".claude", "settings.json"), JSON.stringify({ permissions }, null, 2));
  const env = Object.assign({}, process.env);
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.NODE_OPTIONS;
  const prompt = `Run exactly this Bash command and nothing else, then stop: ${cmd}`;
  const r = spawnSyncTl3(["-p", prompt, "--session-id", sid, "--setting-sources", "project", "--output-format", "stream-json", "--verbose", "--max-turns", "3"], {
    env, cwd: dir, encoding: "utf8", timeoutMs: 180000, tools: "Bash",
  });
  const records = parseRecords(String(r.stdout || ""));
  const json = records.find((rec) => rec && rec.type === "result") || null;
  return { json, records, out: r.stdout || "", err: r.stderr || "", rc: r.status, error: r.error };
}
// echoRan(r, name) -> true when a Bash call carrying the sentinel succeeded and printed it.
function echoRan(r, name) {
  const { uses, results } = collectBlocks(r.records);
  const ids = new Set(uses.filter((u) => u.name === "Bash" && commandTextOf(u).includes(name)).map((u) => u.id));
  return results.some((x) => ids.has(x.tool_use_id) && x.is_error !== true && resultTextOf(x).includes(`<<${name}:`));
}
const denialsOf = (r, name) => ((r.json && r.json.permission_denials) || []).filter((d) => JSON.stringify(d).includes(name));
const show = (r) => `rc=${r.rc} error=${r.error && r.error.code}\nout=${r.out.slice(0, 1500)}\nerr=${r.err.slice(0, 600)}`;

for (const [name, body, sidAsk, sidNoAsk] of SENTINELS) {
  const cmd = `echo "<<${name}: ${body}>>"`;
  caseBegin(`${name}-ask-line-holds-the-echo`, "settings.json");
  test(`${name}: settings.json has exactly one ask line for the sentinel`, () => {
    assert.deepStrictEqual(askOf(name), [`Bash(echo "<<${name}: *>>")`]);
  });
  test(`${name} (a): with the real ask line the host asks and the headless run cannot approve`, () => {
    const r = host(name, cmd, sidAsk, true);
    assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
    assert.ok(denialsOf(r, name).length >= 1, `the host did not hold the echo for permission: ${show(r)}`);
  });
  test(`${name} (b): without the ask line the allowed echo runs undenied`, () => {
    const r = host(name, cmd, sidNoAsk, false);
    assert.ok(r.json, `claude -p gave no JSON result: ${show(r)}`);
    assert.strictEqual(denialsOf(r, name).length, 0, `the allowed echo was denied: ${show(r)}`);
    assert.ok(echoRan(r, name), `the model never ran the echo, so "undenied" proves nothing: ${show(r)}`);
  });
  caseEnd();
}
