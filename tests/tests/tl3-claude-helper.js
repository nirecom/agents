"use strict";
// Tests: tests/lib/tl3-claude.js
// Tags: TL2, tl3-support, model-routing, launcher, fake-claude, node-test, scope:common
// tests/lib/tl3-claude.js (#3243 S3) is the JS side of the one door a TL3 test launches `claude -p` through:
// resolveTl3Model / agentModel / tl3Argv / tl3Env, spawnSyncTl3 / spawnTl3 (consume only `model` and
// `timeoutMs`, pass every other option and the return value through), and the --print-model / --agent-model
// CLI the bash helper calls. child_process.spawnSync / spawn are wrapped before the helper loads: a "claude"
// call is recorded and redirected to a fake claude (node script) that writes argv / env / cwd / stdin to a
// JSON file and prints a known Japanese string — no real claude starts. The bash twin is tl3-claude-helper.sh.
// TL3 gap: the fake cannot show the model the real CLI lands on; TL3-harness-claude-model-pin.sh covers it.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, beforeEach, test } = require("node:test");

const restore = isolate();
const TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tl3-claude-helper-")));
const ROOT = path.resolve(__dirname, "..", "..");
const HELPER = path.join(ROOT, "tests", "lib", "tl3-claude.js");
const CFG = path.join(TMP, "cfg");
const REC = path.join(TMP, "rec.json");
const FAKE = path.join(TMP, "fake-claude.js");
const WORK = path.join(TMP, "work");
// Multibyte on purpose (UTF-8 pass-through); built from hex so the source stays ASCII.
const utf8 = (hex) => Buffer.from(hex, "hex").toString("utf8");
const FAKE_OUT = utf8("e581bde381ae20636c6175646520e587bae58a9b3a20e38193e38293e381abe381a1e381af");
const STDIN_TEXT = utf8("e585a5e58a9be38386e382ade382b9e38388");
const STRIPPED = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CODE_SUBAGENT_MODEL",
  "CLAUDE_CODE_SUBAGENT_MODEL_FORCE", "ANTHROPIC_MODEL"];
const SAVED = Object.fromEntries(["PATH", "AGENTS_MAIN_ROOT", "TL3_MODEL", "CLAUDE_PROJECT_DIR", "TL3_FAKE_REC",
  "TL3_CANARY", ...STRIPPED].map((k) => [k, process.env[k]]));

fs.mkdirSync(CFG);
fs.mkdirSync(WORK);
fs.writeFileSync(path.join(CFG, ".env"), "");
fs.writeFileSync(FAKE, `"use strict";
const fs = require("fs");
const watched = ${JSON.stringify([...STRIPPED, "TL3_CANARY"])};
const env = {};
for (const k of watched) if (process.env[k] !== undefined) env[k] = process.env[k];
let stdin = "";
try { stdin = fs.readFileSync(0, "utf8"); } catch (_) { stdin = ""; }
fs.writeFileSync(process.env.TL3_FAKE_REC, JSON.stringify({ argv: process.argv.slice(2), env, cwd: process.cwd(), stdin }));
process.stdout.write(${JSON.stringify(FAKE_OUT)});
process.exit(Number(process.env.TL3_FAKE_RC || 0));
`);
// Backstop: drop every PATH entry holding a real claude, so a launch that slips past the wrap fails instead
// of starting the real CLI.
process.env.PATH = String(process.env.PATH || "").split(path.delimiter)
  .filter((d) => !["claude", "claude.exe", "claude.cmd", "claude.ps1"].some((f) => fs.existsSync(path.join(d, f))))
  .join(path.delimiter);
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.TL3_FAKE_REC = REC;
for (const k of ["TL3_MODEL", "CLAUDE_PROJECT_DIR", "TL3_CANARY", ...STRIPPED]) delete process.env[k];

after(() => {
  for (const [k, v] of Object.entries(SAVED)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// The wrap: every "claude" call is recorded as {fn, cmd, args, opts} and run as `node FAKE args…`.
const realSpawnSync = cp.spawnSync;
const realSpawn = cp.spawn;
const calls = [];
function redirect(fn, real) {
  return (cmd, args, opts) => {
    if (cmd !== "claude") return real(cmd, args, opts);
    calls.push({ fn, cmd, args: [...(args || [])], opts: { ...(opts || {}) } });
    return real(process.execPath, [FAKE, ...(args || [])], { ...(opts || {}), shell: false });
  };
}
cp.spawnSync = redirect("spawnSync", realSpawnSync);
cp.spawn = redirect("spawn", realSpawn);

beforeEach(() => {
  calls.length = 0;
  fs.rmSync(REC, { force: true });
  delete process.env.TL3_MODEL;
});

function helper() {
  return require(HELPER);
}
function readRec() {
  return JSON.parse(fs.readFileSync(REC, "utf8"));
}

// child(src | argv, envFile, extra) — a fresh node process with its own AGENTS_MAIN_ROOT (.env = envFile).
function child(argv, envFile, extra) {
  const cfg = fs.mkdtempSync(path.join(TMP, "cfg-"));
  fs.writeFileSync(path.join(cfg, ".env"), envFile || "");
  const env = { ...process.env, AGENTS_MAIN_ROOT: cfg, ...(extra || {}) };
  const r = realSpawnSync(process.execPath, argv, { cwd: WORK, env, encoding: "utf8", timeout: 30000 });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}
function resolveIn(envFile, extra) {
  const r = child(["-e", `process.stdout.write(JSON.stringify(require(${JSON.stringify(HELPER)}).resolveTl3Model()))`], envFile, extra);
  assert.strictEqual(r.rc, 0, `child exit=${r.rc} stderr=${r.err}`);
  return JSON.parse(r.out);
}

caseBegin("model-resolution-default-env-file-export-and-fallback", "tests/lib/tl3-claude.js");
test("resolveTl3Model: haiku from the default layer", () => {
  assert.deepStrictEqual(resolveIn(""), { model: "haiku", source: "default", invalid: false });
});
test("resolveTl3Model: TL3_MODEL in .env gives source env-file", () => {
  assert.deepStrictEqual(resolveIn("TL3_MODEL=sonnet\n"), { model: "sonnet", source: "env-file", invalid: false });
});
test("resolveTl3Model: an exported TL3_MODEL wins with source export", () => {
  assert.deepStrictEqual(resolveIn("TL3_MODEL=opus\n", { TL3_MODEL: "sonnet" }), { model: "sonnet", source: "export", invalid: false });
});
test("resolveTl3Model: a disallowed value falls back to haiku with invalid true", () => {
  const r = resolveIn("", { TL3_MODEL: "bogus" });
  assert.deepStrictEqual([r.model, r.invalid], ["haiku", true]);
});
caseEnd();

caseBegin("cli-print-model-and-agent-model", "tests/lib/tl3-claude.js");
test("--print-model prints model= and source= on two lines", () => {
  const r = child([HELPER, "--print-model"], "", { TL3_MODEL: "sonnet" });
  assert.deepStrictEqual([r.rc, r.out], [0, "model=sonnet\nsource=export\n"]);
  const d = child([HELPER, "--print-model"], "");
  assert.deepStrictEqual([d.rc, d.out], [0, "model=haiku\nsource=default\n"]);
});
test("--print-model warns on stderr about a disallowed TL3_MODEL and prints haiku", () => {
  const r = child([HELPER, "--print-model"], "", { TL3_MODEL: "bogus" });
  assert.strictEqual(r.rc, 0);
  assert.match(r.out, /^model=haiku\n/);
  assert.match(r.err, /TL3_MODEL/);
});
test("--agent-model complexity-judge prints the frontmatter model", () => {
  const fm = fs.readFileSync(path.join(ROOT, "agents", "complexity-judge.md"), "utf8").match(/^model:\s*(\S+)/m);
  assert.strictEqual(fm && fm[1], "opus");
  const r = child([HELPER, "--agent-model", "complexity-judge"], "", { TL3_MODEL: "sonnet" });
  assert.deepStrictEqual([r.rc, r.out], [0, `model=${fm[1]}\n`]);
});
caseEnd();

caseBegin("agent-model-reads-the-frontmatter-and-rejects-the-unknown", "tests/lib/tl3-claude.js");
test("agentModel(complexity-judge) is opus; an agent without a file throws", () => {
  const h = helper();
  assert.strictEqual(h.agentModel("complexity-judge"), "opus");
  assert.throws(() => h.agentModel("no-such-agent-rm3243"));
});
caseEnd();

caseBegin("tl3argv-pins-model-and-adds-setting-sources-once", "tests/lib/tl3-claude.js");
test("tl3Argv puts --model first and adds --setting-sources project only when absent", () => {
  const { tl3Argv } = helper();
  const input = ["-p", "hello"];
  assert.deepStrictEqual(tl3Argv(input, { model: "sonnet" }), ["--model", "sonnet", "--setting-sources", "project", "-p", "hello"]);
  assert.deepStrictEqual(input, ["-p", "hello"], "input array untouched");
  const own = tl3Argv(["-p", "--setting-sources", "user,project", "x"], { model: "haiku" });
  assert.deepStrictEqual(own, ["--model", "haiku", "-p", "--setting-sources", "user,project", "x"]);
  assert.strictEqual(own.filter((a) => a === "--setting-sources").length, 1);
});
caseEnd();

caseBegin("tl3env-drops-the-five-names-only", "tests/lib/tl3-claude.js");
test("tl3Env removes the five model/session names, keeps the rest, leaves the base alone", () => {
  const base = Object.fromEntries([...STRIPPED.map((k) => [k, "x"]), ["TL3_CANARY", "kept"], ["PATH", "/p"]]);
  const out = helper().tl3Env(base);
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
  assert.deepStrictEqual([c.fn, c.cmd, c.args], ["spawnSync", "claude", ["--model", "haiku", "--setting-sources", "project", "-p", "hi"]]);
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
  assert.deepStrictEqual(calls[0].args.slice(0, 2), ["--model", "opus"]);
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
  assert.deepStrictEqual([c.fn, c.args], ["spawn", ["--model", "sonnet", "--setting-sources", "project", "-p", "hi"]]);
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

// A fresh cwd per test: the skills of one run must not answer for another.
const newCwd = () => fs.mkdtempSync(path.join(TMP, "proj-"));
const filesIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).sort() : []);
const installed = (cwd) => filesIn(path.join(cwd, ".claude", "skills"));
const EXPECTED = ["resume-session", ...filesIn(path.join(ROOT, "skills", "resume-session"))
  .map((f) => path.join("resume-session", f))].sort();

caseBegin("project-skills-are-not-installed-by-default", "tests/lib/tl3-claude.js");
test("without projectSkills the cwd gets no .claude", () => {
  const cwd = newCwd();
  helper().spawnSyncTl3(["-p", "hi"], { cwd });
  assert.deepStrictEqual([calls.length, fs.readdirSync(cwd)], [1, []]);
});
caseEnd();

caseBegin("project-skills-are-installed-into-the-cwd", "tests/lib/tl3-claude.js");
test("both launchers copy the checkout's skill into opts.cwd and hand no projectSkills to spawn", async () => {
  const [a, b] = [newCwd(), newCwd()];
  helper().spawnSyncTl3(["-p", "hi"], { cwd: a, projectSkills: ["resume-session"] });
  const proc = helper().spawnTl3(["-p", "hi"], { cwd: b, projectSkills: ["resume-session"], stdio: "ignore" });
  await new Promise((res) => proc.on("close", res));
  assert.deepStrictEqual([installed(a), installed(b)], [EXPECTED, EXPECTED]);
  assert.deepStrictEqual(calls.map((c) => "projectSkills" in c.opts), [false, false]);
});
caseEnd();

caseBegin("project-skills-keep-the-setting-sources", "tests/lib/tl3-claude.js");
test("projectSkills leaves the claude arguments unchanged", () => {
  helper().spawnSyncTl3(["-p", "hi"], { cwd: newCwd(), projectSkills: ["resume-session"] });
  assert.deepStrictEqual(calls[0].args, ["--model", "haiku", "--setting-sources", "project", "-p", "hi"]);
});
caseEnd();

caseBegin("unknown-project-skill-throws-before-any-launch", "tests/lib/tl3-claude.js");
test("a missing skill, a path and a folder without SKILL.md throw, launch nothing and install nothing", () => {
  for (const name of ["no-such-skill-3113", "../skills/resume-session", "_shared"]) {
    const cwd = newCwd();
    for (const fn of ["spawnSyncTl3", "spawnTl3"]) {
      assert.throws(() => helper()[fn](["-p", "hi"], { cwd, projectSkills: [name] }), /skill/, `${fn} ${name}`);
    }
    assert.deepStrictEqual([calls.length, installed(cwd)], [0, []], name);
  }
});
caseEnd();
