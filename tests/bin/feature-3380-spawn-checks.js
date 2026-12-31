"use strict";
// Tests: bin/lib/session-spawn/config.js, bin/lib/session-spawn/trust.js, bin/lib/session-spawn/gateway.js, bin/lib/session-spawn/issue-keys.js, hooks/lib/load-env.js, hooks/lib/local-env.js, .env.example
// Tags: TL1, scope:issue-specific, issue-3380, session-spawn, env-config, trust, gateway, issue-key, fail-closed
// #3380: the checks that run before a session is started. A value that is wrong, empty or unreadable is refused with its
// key named and never becomes the default; only a missing line does. What the commands make of the same inputs (exit
// codes, CLAUDE_CONFIG_DIR, MAX_SESSIONS_PER_HOST) is in feature-3380-spawn-cli.js.
// TL3 gap: the trust record a real Claude Code writes, and a real gateway (manual check).

const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const P = require("../lib/pm-state-fixture");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "spawn-checks-3380-"));
const CFG = path.join(TMP, "cfg");
const REPO = path.join(TMP, "repo");
fs.mkdirSync(CFG);
fs.mkdirSync(path.join(REPO, ".git"), { recursive: true });
const saved = Object.assign({}, process.env);
const savedCwd = process.cwd();
process.env.AGENTS_MAIN_ROOT = CFG;
process.env.CLAUDE_PROJECT_DIR = REPO;
process.env.HOME = process.env.USERPROFILE = TMP;
process.chdir(REPO);
after(() => {
  process.chdir(savedCwd);
  for (const k of ["AGENTS_MAIN_ROOT", "CLAUDE_PROJECT_DIR", "HOME", "USERPROFILE"]) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  fs.rmSync(TMP, { recursive: true, force: true });
  restore();
});

const C = P.load("bin/lib/session-spawn/config.js");
const T = P.load("bin/lib/session-spawn/trust.js");
const G = P.load("bin/lib/session-spawn/gateway.js");
const K = P.load("bin/lib/session-spawn/issue-keys.js");
const E = P.load("hooks/lib/load-env.js");
const L = P.load("hooks/lib/local-env.js");

const KINDS = { workflow: "WORKFLOW_SESSION", pm: "PM_SESSION" };
const KEYS = ["PM_SESSION_MODEL", "PM_SESSION_EFFORT", "WORKFLOW_SESSION_MODEL", "WORKFLOW_SESSION_EFFORT", "LOCAL_LLM_SETTINGS_FILE"];
const ENV_FILE = path.join(CFG, ".env");
function readWith(text, kind, localLlm = false) {
  fs.rmSync(ENV_FILE, { recursive: true, force: true });
  if (text !== null) fs.writeFileSync(ENV_FILE, text);
  return C.readSpawnConfig(kind, localLlm);
}
function gives(cfg, model, effort) {
  assert.ok(cfg && cfg.ok !== false, JSON.stringify(cfg));
  assert.deepStrictEqual([cfg.model, cfg.effort], [model, effort]);
}
function refuses(cfg, key) {
  assert.strictEqual(cfg && cfg.ok, false, `accepted: ${JSON.stringify(cfg)}`);
  assert.ok(JSON.stringify(cfg).includes(key), `the refusal does not name ${key}: ${JSON.stringify(cfg)}`);
}

caseBegin("spawn-checks-config-values", "bin/lib/session-spawn/config.js");
for (const [kind, prefix] of Object.entries(KINDS)) {
  test(`${kind}: no file and a file without the keys give the defaults`, () => {
    gives(readWith(null, kind), "opus", "medium");
    gives(readWith("OTHER=1\n", kind), "opus", "medium");
  });
  test(`${kind}: every allowed value is used, and only the own kind's keys count`, () => {
    for (const m of ["opus", "sonnet", "haiku"]) gives(readWith(`${prefix}_MODEL=${m}\n`, kind), m, "medium");
    for (const e of ["low", "medium", "high", "xhigh", "max"]) gives(readWith(`${prefix}_EFFORT=${e}\n`, kind), "opus", e);
    const other = kind === "pm" ? KINDS.workflow : KINDS.pm;
    gives(readWith(`${other}_MODEL=haiku\n${other}_EFFORT=max\n`, kind), "opus", "medium");
  });
  test(`${kind}: a value outside the list, an empty one and ultracode are refused with the key named`, () => {
    for (const v of ["gpt", "opus-5", "", "\"\""]) refuses(readWith(`${prefix}_MODEL=${v}\n`, kind), `${prefix}_MODEL`);
    for (const v of ["ultracode", "extreme", "", "\"\""]) refuses(readWith(`${prefix}_EFFORT=${v}\n`, kind), `${prefix}_EFFORT`);
  });
}
caseEnd();

caseBegin("spawn-checks-config-broken-file", "bin/lib/session-spawn/config.js");
for (const [label, text] of [
  ["an unclosed quote", "WORKFLOW_SESSION_MODEL=\"haiku\nOTHER=1\n"],
  ["the line swallowed by the quoted value before it", "OTHER=\"one\nWORKFLOW_SESSION_MODEL=haiku\ntwo\"\n"],
  ["the line inside an unclosed #@if windows block", "#@if windows\nWORKFLOW_SESSION_MODEL=haiku\n"],
  ["the line inside an unclosed #@if posix block", "#@if posix\nWORKFLOW_SESSION_MODEL=haiku\n"],
  ["export KEY=VALUE", "export WORKFLOW_SESSION_MODEL=haiku\n"],
  ["the key with no =", "WORKFLOW_SESSION_MODEL haiku\n"],
  ["KEY: VALUE", "WORKFLOW_SESSION_MODEL: haiku\n"],
]) {
  test(`${label} is refused, not read as the default`, () => refuses(readWith(text, "workflow"), "WORKFLOW_SESSION_MODEL"));
}
test("the same faults around another key, a closed #@if block and a comment change nothing", () => {
  gives(readWith("export OTHER=1\n# WORKFLOW_SESSION_MODEL haiku\nNOTE=\"one\ntwo\"\nWORKFLOW_SESSION_MODEL=haiku\n", "workflow"), "haiku", "medium");
  const mine = process.platform === "win32" ? "windows" : "posix";
  gives(readWith(`#@if ${mine}\nWORKFLOW_SESSION_MODEL=haiku\n#@endif\n`, "workflow"), "haiku", "medium");
});
test("a file that cannot be read is refused", () => {
  fs.rmSync(ENV_FILE, { recursive: true, force: true });
  fs.mkdirSync(ENV_FILE);
  assert.strictEqual(C.readSpawnConfig("workflow", false).ok, false);
});
caseEnd();

caseBegin("spawn-checks-config-one-source", "bin/lib/session-spawn/config.js");
test("neither the caller's environment nor .env.local changes a value", () => {
  fs.writeFileSync(path.join(REPO, ".env.local"), "WORKFLOW_SESSION_MODEL=haiku\nWORKFLOW_SESSION_EFFORT=max\n");
  process.env.WORKFLOW_SESSION_MODEL = "sonnet";
  process.env.WORKFLOW_SESSION_EFFORT = "low";
  try { gives(readWith("OTHER=1\n", "workflow"), "opus", "medium"); } finally {
    delete process.env.WORKFLOW_SESSION_MODEL;
    delete process.env.WORKFLOW_SESSION_EFFORT;
    fs.rmSync(path.join(REPO, ".env.local"));
  }
});
caseEnd();

caseBegin("spawn-checks-local-llm-file", "bin/lib/session-spawn/config.js");
const GOOD = path.join(TMP, "local llm.json");
fs.writeFileSync(GOOD, JSON.stringify({ env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:9" } }));
const BAD_JSON = path.join(TMP, "bad.json");
fs.writeFileSync(BAD_JSON, "{ \"env\": ");
const line = (v) => `LOCAL_LLM_SETTINGS_FILE=${v}\n`;
test("an absolute path to a JSON file passes, with its spaces; on Windows also in the Git Bash form", () => {
  gives(readWith(line(GOOD), "workflow", true), "opus", "medium");
  if (process.platform !== "win32") return;
  gives(readWith(line(GOOD.replace(/\\/g, "/").replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)), "workflow", true), "opus", "medium");
});
for (const [label, text] of [
  ["no line", ""], ["an empty value", line("")], ["a relative path", line("local.json")], ["no such file", line(path.join(TMP, "none.json"))],
  ["a folder", line(TMP)], ["broken JSON", line(BAD_JSON)],
]) {
  test(`${label}: refused with --local-llm, no matter without it`, () => {
    refuses(readWith(text, "workflow", true), "LOCAL_LLM_SETTINGS_FILE");
    gives(readWith(text, "workflow", false), "opus", "medium");
  });
}
caseEnd();

caseBegin("spawn-checks-env-report", "hooks/lib/load-env.js");
test("parseEnvReport maps what parseEnv maps, with no error for a sound file", () => {
  const sound = "A=1\n# c\nB=\"x\ny\"\nC='q'\nD=\n";
  assert.deepStrictEqual(E.parseEnvReport(sound), { map: E.parseEnv(sound), errors: [] });
  assert.deepStrictEqual(E.parseEnv(sound), { A: "1", B: "x\ny", C: "q", D: "" });
});
test("parseEnvReport names the key of an unclosed quote and keeps the keys before it", () => {
  const r = E.parseEnvReport("A=1\nB=\"x\nC=3\n");
  assert.deepStrictEqual(r.map, { A: "1" });
  assert.ok(r.errors.some((e) => e.key === "B" && e.reason), JSON.stringify(r.errors));
});
caseEnd();

caseBegin("spawn-checks-env-blocklist", "hooks/lib/local-env.js");
test("a project's .env.local sets none of the keys; an ordinary key still passes", () => {
  for (const k of [...KEYS, ...KEYS.map((x) => x.toLowerCase())]) assert.strictEqual(L.isBlocklisted(k), true, k);
  assert.deepStrictEqual(L.overlay({ PM_SESSION_MODEL: "opus" }, { PM_SESSION_MODEL: "haiku", ORDINARY_KEY_3380: "ok" }).map, { PM_SESSION_MODEL: "opus", ORDINARY_KEY_3380: "ok" });
});
caseEnd();

caseBegin("spawn-checks-env-example", ".env.example");
const EXAMPLE = path.join(P.ROOT, ".env.example");
test("the example copied as it is passes, and its values are the defaults of the code", () => {
  const text = fs.readFileSync(EXAMPLE, "utf8");
  const map = E.parseEnv(E.filterOsBlocks(text, process.platform));
  for (const k of KEYS) assert.ok(k in map, `${k} is not in the example`);
  assert.strictEqual(map.LOCAL_LLM_SETTINGS_FILE, "");
  for (const [kind, prefix] of Object.entries(KINDS)) {
    gives(readWith(null, kind), map[`${prefix}_MODEL`], map[`${prefix}_EFFORT`]);
    gives(readWith(text, kind), "opus", "medium");
  }
});
test("MAX_SESSIONS_PER_HOST is written as 7, the default of the census", () => {
  assert.strictEqual(E.parseEnv(fs.readFileSync(EXAMPLE, "utf8")).MAX_SESSIONS_PER_HOST, "7");
  fs.rmSync(ENV_FILE, { recursive: true, force: true });
  assert.strictEqual(P.load("hooks/lib/session-census.js").takeCensus({}).max, 7);
});
caseEnd();

caseBegin("spawn-checks-trust", "bin/lib/session-spawn/trust.js");
const CLAUDE_JSON = path.join(TMP, "claude.json");
const yes = { hasTrustDialogAccepted: true };
function trust(folder, projects, platform = "win32") {
  fs.writeFileSync(CLAUDE_JSON, JSON.stringify({ projects }));
  return T.trustOf(folder, { claudeJson: CLAUDE_JSON, platform });
}
for (const [label, folder, projects, want, platform] of [
  ["the folder's own key", "C:\\work\\repo", { "C:/work/repo": yes }, "trusted"],
  ["a folder written with a small drive letter", "c:/work/repo", { "C:/work/repo": yes }, "trusted"],
  ["false", "C:/work/repo", { "C:/work/repo": { hasTrustDialogAccepted: false } }, "untrusted"],
  ["a record without the field", "C:/work/repo", { "C:/work/repo": {} }, "untrusted"],
  ["no record", "C:/work/repo", {}, "untrusted"],
  ["only the parent folder", "C:/work/repo", { "C:/work": yes }, "untrusted"],
  ["only a key with a small drive letter", "C:/work/repo", { "c:/work/repo": yes }, "untrusted"],
  ["only a key with backslashes", "C:/work/repo", { "C:\\work\\repo": yes }, "untrusted"],
  ["a posix folder", "/home/u/repo", { "/home/u/repo": yes }, "trusted", "linux"],
  ["a posix folder in another letter case", "/home/u/repo", { "/home/u/Repo": yes }, "untrusted", "linux"],
]) {
  test(`${label} -> ${want}`, () => assert.strictEqual(trust(folder, projects, platform), want));
}
test("no file is untrusted; broken JSON and an unreadable file are undecidable", () => {
  const of = (claudeJson) => T.trustOf("C:/work/repo", { claudeJson, platform: "win32" });
  assert.strictEqual(of(path.join(TMP, "absent.json")), "untrusted");
  assert.strictEqual(of(BAD_JSON), "undecidable");
  assert.strictEqual(of(TMP), "undecidable");
});
caseEnd();

caseBegin("spawn-checks-gateway", "bin/lib/session-spawn/gateway.js");
test("a listening address passes; a closed port and a file with no address are refused", async () => {
  const server = net.createServer((s) => s.destroy());
  await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  server.unref();
  const { port } = server.address();
  const file = path.join(TMP, "gateway.json");
  const probe = async (env) => { fs.writeFileSync(file, JSON.stringify({ env })); return (await G.probe(file, 1000)).ok; };
  assert.strictEqual(await probe({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}/v1` }), true);
  await new Promise((resolve) => { server.close(resolve); });
  assert.strictEqual(await probe({ ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}/v1` }), false);
  assert.strictEqual(await probe({}), false);
  assert.strictEqual(await probe({ ANTHROPIC_BASE_URL: "not a url" }), false);
});
caseEnd();

caseBegin("spawn-checks-issue-keys", "bin/lib/session-spawn/issue-keys.js");
test("#N and owner/repo#N give one key; without an origin only the full form has one", () => {
  const repo = path.join(TMP, "origin-repo");
  gitInit(repo);
  const refs = (...list) => [...K.issueKeys(list, repo)];
  assert.deepStrictEqual(refs({ number: 5, repo: "Other/Thing" }), ["other/thing#5"]);
  assert.throws(() => refs({ number: 3380 }), (e) => !/cannot load/.test(e.message) && /repo-unresolved/.test(`${e.message} ${e.reason} ${e.code}`));
  const r = spawnSync("git", ["-C", repo, "remote", "add", "origin", "https://github.com/Owner/Repo.git"], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(refs({ number: 3380 }, { number: 7, repo: "owner/repo" }), ["owner/repo#3380", "owner/repo#7"]);
  assert.deepStrictEqual(refs({ number: 3380, repo: "owner/repo" }), refs({ number: 3380 }));
});
caseEnd();
