"use strict";
// Tests: tests/lib/tl3-claude.js
// Tags: TL2, tl3-support, model-routing, launcher, fake-claude, node-test, scope:common, launch-ledger, minimal-config
// tests/lib/tl3-claude.js (#3243 S3, #3333 S3/S4) is the JS side of the one door a TL3 test launches `claude -p`
// through: model, minimal configuration, session id, launch ledger, refused launches, and every other option and
// the return value passed through. child_process.spawnSync / spawn are wrapped before the helper loads: a "claude"
// call is recorded and redirected to a fake claude (node script), so no real claude starts. Part of the cases
// live in ./tl3-claude-helper/ (Pattern A). The bash twin is tl3-claude-helper.sh.
// TL3 gap: the fake cannot show what the real CLI does with the arguments; TL3-harness-claude-model-pin.sh covers it.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, beforeEach, test } = require("node:test");
const { redirectClaude, fakeSource, core } = require("./tl3-claude-helper/fake-claude");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl3-claude-helper-")));
const ROOT = path.resolve(__dirname, "..", "..");
const HELPER = path.join(ROOT, "tests", "lib", "tl3-claude.js");
const CFG = path.join(TMP, "cfg");
const REC = path.join(TMP, "rec.json");
const FAKE = path.join(TMP, "fake-claude.js");
const WORK = path.join(TMP, "work");
const LEDGER = path.join(TMP, "ledger", "launches.jsonl");
// Multibyte on purpose (UTF-8 pass-through); built from hex so the source stays ASCII.
const utf8 = (hex) => Buffer.from(hex, "hex").toString("utf8");
const FAKE_OUT = utf8("e581bde381ae20636c6175646520e587bae58a9b3a20e38193e38293e381abe381a1e381af");
const STDIN_TEXT = utf8("e585a5e58a9be38386e382ade382b9e38388");
const STRIPPED = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL_FORCE", "ANTHROPIC_MODEL"];
const CLEARED = ["TL3_MODEL", "CLAUDE_PROJECT_DIR", "CLAUDE_CONFIG_DIR", "TL3_CANARY", "CLAUDE_CODE_DISABLE_CLAUDE_MDS", ...STRIPPED];
const SAVED = Object.fromEntries(["PATH", "AGENTS_MAIN_ROOT", "TL3_FAKE_REC", "TL3_LAUNCH_LEDGER",
  "TL3_TRANSCRIPT_COPY_BASE", "HOME", "USERPROFILE", ...CLEARED].map((k) => [k, process.env[k]]));

fs.mkdirSync(CFG);
fs.mkdirSync(WORK);
fs.mkdirSync(path.join(TMP, "home"));
fs.writeFileSync(path.join(CFG, ".env"), "");
fs.writeFileSync(FAKE, fakeSource([...STRIPPED, "TL3_CANARY"], FAKE_OUT));
// Backstop: drop every PATH entry holding a real claude, so a launch that slips past the wrap fails instead
// of starting the real CLI.
process.env.PATH = String(process.env.PATH || "").split(path.delimiter)
  .filter((d) => !["claude", "claude.exe", "claude.cmd", "claude.ps1"].some((f) => fs.existsSync(path.join(d, f))))
  .join(path.delimiter);
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.TL3_FAKE_REC = REC;
process.env.TL3_LAUNCH_LEDGER = LEDGER;
process.env.TL3_TRANSCRIPT_COPY_BASE = path.join(TMP, "copy-base");
// An empty home: every launch looks for its transcript there, and the real one takes seconds to search.
process.env.HOME = process.env.USERPROFILE = path.join(TMP, "home");
for (const k of CLEARED) delete process.env[k];

after(() => {
  for (const [k, v] of Object.entries(SAVED)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// Every "claude" call lands in calls as {fn, cmd, args, opts} and runs as `node FAKE args…`.
const calls = [];
redirectClaude(cp, FAKE, calls);

beforeEach(() => {
  calls.length = 0;
  fs.rmSync(REC, { force: true });
  fs.rmSync(path.dirname(LEDGER), { recursive: true, force: true });
  delete process.env.TL3_MODEL;
});

function helper() {
  return require(HELPER);
}
function launch(fn, args, opts) {
  return helper()[fn](args, opts);
}
function readRec() {
  return JSON.parse(fs.readFileSync(REC, "utf8"));
}
// A fresh cwd per test: the skills of one run must not answer for another.
const newCwd = () => fs.mkdtempSync(path.join(TMP, "proj-"));

const CTX = { helper, launch, calls, readRec, newCwd, HELPER, ROOT, TMP, WORK, FAKE, LEDGER };
const MODEL = require("./tl3-claude-helper/model-cases")(CTX);
const SKILL = require("./tl3-claude-helper/project-skill-cases")(CTX);
const LAUNCH = require("./tl3-claude-helper/launch-cases")(CTX);

caseBegin("model-resolution-default-env-file-export-and-fallback", "tests/lib/tl3-claude.js");
MODEL.resolution();
caseEnd();

caseBegin("cli-print-model-and-agent-model", "tests/lib/tl3-claude.js");
MODEL.cli();
caseEnd();

caseBegin("agent-model-reads-the-frontmatter-and-rejects-the-unknown", "tests/lib/tl3-claude.js");
MODEL.agentModel();
caseEnd();

caseBegin("tl3argv-pins-model-and-adds-setting-sources-once", "tests/lib/tl3-claude.js");
test("tl3Argv pins --model and adds --setting-sources project only when absent", () => {
  const { tl3Argv } = helper();
  const input = ["-p", "hello"];
  assert.deepStrictEqual(core(tl3Argv(input, { model: "sonnet" })), [["sonnet"], ["project"], ["-p", "hello"]]);
  assert.deepStrictEqual(input, ["-p", "hello"], "input array untouched");
  const own = tl3Argv(["-p", "--setting-sources", "user,project", "x"], { model: "haiku" });
  assert.deepStrictEqual(core(own), [["haiku"], ["user,project"], ["-p", "x"]]);
});
caseEnd();

caseBegin("tl3env-drops-the-five-names-only", "tests/lib/tl3-claude.js");
test("tl3Env removes the five model/session names, keeps the rest, leaves the base alone", () => {
  const base = Object.fromEntries([...STRIPPED.map((k) => [k, "x"]), ["TL3_CANARY", "kept"], ["PATH", "/p"]]);
  // The minimal configuration's own variable may be set here or by the launcher; the launch cases check it.
  const out = { ...helper().tl3Env(base) };
  delete out.CLAUDE_CODE_DISABLE_CLAUDE_MDS;
  assert.deepStrictEqual(out, { TL3_CANARY: "kept", PATH: "/p" });
  assert.strictEqual(Object.keys(base).length, 7, "base untouched");
});
caseEnd();

caseBegin("spawnsync-consumes-only-model-and-timeoutms", "tests/lib/tl3-claude.js");
test("spawnSyncTl3: claude, default --model haiku, timeout 180000, no model/timeoutMs keys, five names stripped", () => {
  Object.assign(process.env, Object.fromEntries(STRIPPED.map((k) => [k, "leak"])), { TL3_CANARY: "kept" });
  try {
    helper().spawnSyncTl3(["-p", "hi"], {});
  } finally {
    for (const k of [...STRIPPED, "TL3_CANARY"]) delete process.env[k];
  }
  assert.strictEqual(calls.length, 1);
  const c = calls[0];
  assert.deepStrictEqual([c.fn, c.cmd, core(c.args)], ["spawnSync", "claude", [["haiku"], ["project"], ["-p", "hi"]]]);
  assert.strictEqual(c.opts.timeout, 180000);
  assert.ok(!("model" in c.opts) && !("timeoutMs" in c.opts), `consumed keys leaked: ${Object.keys(c.opts)}`);
  for (const k of STRIPPED) assert.ok(!(k in c.opts.env), `${k} reached claude`);
  assert.deepStrictEqual(readRec().env, { TL3_CANARY: "kept" });
});
test("spawnSyncTl3: timeoutMs maps to timeout", () => {
  helper().spawnSyncTl3(["-p", "hi"], { timeoutMs: 5000 });
  assert.strictEqual(calls[0].opts.timeout, 5000);
});
caseEnd();

caseBegin("spawnsync-passes-encoding-cwd-and-input-through", "tests/lib/tl3-claude.js");
test("with encoding the stdout is the fake's string; cwd and input reach the child", () => {
  const r = helper().spawnSyncTl3(["-p", "hi"], { encoding: "utf8", cwd: WORK, input: STDIN_TEXT });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(typeof r.stdout, "string");
  assert.strictEqual(r.stdout, FAKE_OUT);
  const rec = readRec();
  assert.strictEqual(fs.realpathSync(rec.cwd), fs.realpathSync(WORK));
  assert.strictEqual(rec.stdin, STDIN_TEXT);
});
test("without encoding the stdout stays a Buffer", () => {
  const r = helper().spawnSyncTl3(["-p", "hi"], {});
  assert.ok(Buffer.isBuffer(r.stdout));
  assert.strictEqual(r.stdout.toString("utf8"), FAKE_OUT);
});
caseEnd();

caseBegin("spawnsync-model-explicit-wins-and-disallowed-throws", "tests/lib/tl3-claude.js");
test("an explicit model wins over an exported TL3_MODEL", () => {
  process.env.TL3_MODEL = "sonnet";
  helper().spawnSyncTl3(["-p", "hi"], { model: "opus" });
  assert.deepStrictEqual(core(calls[0].args)[0], ["opus"]);
});
test("a disallowed explicit model throws before any launch", () => {
  const h = helper();
  assert.throws(() => h.spawnSyncTl3(["-p", "hi"], { model: "gpt" }), /gpt/);
  assert.throws(() => h.spawnTl3(["-p", "hi"], { model: "opus extra" }), /opus extra/);
  assert.strictEqual(calls.length, 0);
});
caseEnd();

caseBegin("spawn-passes-stdio-and-shell-through-and-returns-the-child", "tests/lib/tl3-claude.js");
test("spawnTl3 hands stdio and shell to spawn and returns the ChildProcess", async () => {
  const proc = helper().spawnTl3(["-p", "hi"], { stdio: ["ignore", "pipe", "pipe"], shell: true, timeoutMs: 9000 });
  assert.ok(proc instanceof cp.ChildProcess);
  let out = "";
  proc.stdout.on("data", (d) => { out += d.toString("utf8"); });
  const code = await new Promise((res) => proc.on("close", res));
  const c = calls[0];
  assert.deepStrictEqual([c.fn, c.opts.shell, c.opts.stdio, c.opts.timeout], ["spawn", true, ["ignore", "pipe", "pipe"], 9000]);
  assert.deepStrictEqual([code, out], [0, FAKE_OUT]);
});
// TL3-hook-finding-approval-answer.sh talks to claude this way; only the bash helper closes stdin.
test("spawnTl3 with a piped stdin delivers everything written, also after the start", async () => {
  const proc = helper().spawnTl3(["-p", "hi"], { stdio: ["pipe", "ignore", "ignore"] });
  const closed = new Promise((res) => proc.on("close", res));
  proc.stdin.write(`${STDIN_TEXT}\n`);
  await new Promise((res) => setTimeout(res, 100));
  proc.stdin.end("second message\n");
  assert.deepStrictEqual([await closed, readRec().stdin], [0, `${STDIN_TEXT}\nsecond message\n`]);
});
test("spawnTl3 pins --model and strips the five names from the child env", async () => {
  Object.assign(process.env, Object.fromEntries(STRIPPED.map((k) => [k, "leak"])), { TL3_CANARY: "kept" });
  let proc;
  try {
    proc = helper().spawnTl3(["-p", "hi"], { model: "sonnet", stdio: ["ignore", "pipe", "pipe"] });
  } finally {
    for (const k of [...STRIPPED, "TL3_CANARY"]) delete process.env[k];
  }
  await new Promise((res) => proc.on("close", res));
  const c = calls[0];
  assert.deepStrictEqual([c.fn, core(c.args)], ["spawn", [["sonnet"], ["project"], ["-p", "hi"]]]);
  assert.ok(!("model" in c.opts) && !("timeoutMs" in c.opts), `consumed keys leaked: ${Object.keys(c.opts)}`);
  for (const k of STRIPPED) assert.ok(!(k in c.opts.env), `${k} reached claude`);
  assert.deepStrictEqual(readRec().env, { TL3_CANARY: "kept" });
});
caseEnd();

caseBegin("spawnsync-passes-the-exit-status-through", "tests/lib/tl3-claude.js");
test("the fake's exit status comes back unchanged", () => {
  process.env.TL3_FAKE_RC = "5";
  try {
    assert.strictEqual(helper().spawnSyncTl3(["-p", "hi"], {}).status, 5);
  } finally {
    delete process.env.TL3_FAKE_RC;
  }
});
caseEnd();

caseBegin("project-skills-are-not-installed-by-default", "tests/lib/tl3-claude.js");
SKILL.notByDefault();
caseEnd();

caseBegin("project-skills-are-installed-into-the-cwd", "tests/lib/tl3-claude.js");
SKILL.installedIntoCwd();
caseEnd();

caseBegin("project-skills-keep-the-setting-sources", "tests/lib/tl3-claude.js");
SKILL.keepsSettingSources();
caseEnd();

caseBegin("unknown-project-skill-throws-before-any-launch", "tests/lib/tl3-claude.js");
SKILL.unknownThrows();
caseEnd();

caseBegin("default-launch-is-the-minimal-configuration", "tests/lib/tl3-claude.js");
LAUNCH.minimalDefault();
caseEnd();

caseBegin("each-option-adds-only-its-own-part", "tests/lib/tl3-claude.js");
LAUNCH.options();
caseEnd();

caseBegin("claude-md-exclusion-does-not-follow-a-swapped-home", "tests/lib/tl3-claude.js");
LAUNCH.excludedHome();
caseEnd();

caseBegin("caller-flags-replace-the-default-and-never-join-an-option", "tests/lib/tl3-claude.js");
LAUNCH.callerFlags();
caseEnd();

caseBegin("callers-own-model-wins-over-the-model-option", "tests/lib/tl3-claude.js");
LAUNCH.callerModel();
caseEnd();

caseBegin("claude-md-launch-drops-an-inherited-disable-switch", "tests/lib/tl3-claude.js");
LAUNCH.inheritedDisableMds();
caseEnd();

caseBegin("missing-claude-comes-back-as-enoent", "tests/lib/tl3-claude.js");
LAUNCH.missingClaude();
caseEnd();

caseBegin("session-id-is-kept-resumed-or-created", "tests/lib/tl3-claude.js");
LAUNCH.sessionId();
caseEnd();

caseBegin("ledger-row-is-written-before-claude-starts", "tests/lib/tl3-claude.js");
LAUNCH.ledgerBeforeLaunch();
caseEnd();

caseBegin("launches-without-a-recordable-id-are-refused", "tests/lib/tl3-claude.js");
LAUNCH.refused();
caseEnd();

caseBegin("unwritable-ledger-stops-the-launch", "tests/lib/tl3-claude.js");
LAUNCH.ledgerUnwritable();
caseEnd();

caseBegin("default-ledger-does-not-follow-a-swapped-home", "tests/lib/tl3-claude.js");
LAUNCH.ledgerDefaultPlace();
caseEnd();
