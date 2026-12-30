"use strict";
// Cases of ../feature-3380-spawn-cli.js (#3380): what the session gets through its environment and the merged settings
// file, who can read that file, and when a later start removes it. Registered through the entry only.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { IS_WIN, samePath, assertStarted, assertRefused, qcdRecord } = require("./fixture");

const BLANKED = ["ANTHROPIC_API_KEY", "ANTHROPIC_BETAS", "ANTHROPIC_BEDROCK_REGION_PREFIX", "ANTHROPIC_ENVIRONMENT_KEY", "ANTHROPIC_IDENTITY_TOKEN",
  "ANTHROPIC_IDENTITY_TOKEN_FILE", "ANTHROPIC_LOG", "ANTHROPIC_ORGANIZATION_ID", "ANTHROPIC_WORKSPACE_ID", "NODE_EXTRA_CA_CERTS", "CLAUDE_CODE_EFFORT_LEVEL"];
const HOUR = 3600e3;
const FIXED = (env) => {
  const keys = Object.keys(env).filter((k) => (IS_WIN ? k.toUpperCase() : k) === "PATH");
  assert.deepStrictEqual(keys.length, 1, `PATH keys: ${keys}`);
  return env[keys[0]];
};

function assertRootAndPath(W, env) {
  assert.ok(samePath(env.AGENTS_MAIN_ROOT, W.agents), env.AGENTS_MAIN_ROOT);
  const dirs = FIXED(env).split(path.delimiter);
  assert.ok(samePath(dirs[0], path.dirname(process.execPath)), dirs[0]);
  assert.deepStrictEqual(dirs.slice(1), W.pathValue.split(path.delimiter));
}

function environment(W) {
  test("the caller's session and API variables do not reach claude; the others do", () => {
    const c = W.fresh();
    const gone = ["CLAUDECODE", "CLAUDE_CODE_SESSION_ID", "ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_SUBAGENT_MODEL", ...BLANKED];
    if (IS_WIN) gone.push("anthropic_lower_case");
    const env = Object.fromEntries(gone.map((k) => [k, "caller-value"]));
    assertStarted(c.wf(["1"], { env: Object.assign(env, { ORDINARY_KEY_3380: "kept" }) }));
    const seen = c.only().env;
    const upper = new Set(Object.keys(seen).map((k) => (IS_WIN ? k.toUpperCase() : k)));
    assert.deepStrictEqual(gone.filter((k) => upper.has(IS_WIN ? k.toUpperCase() : k)), []);
    assert.strictEqual(seen.ORDINARY_KEY_3380, "kept");
  });
  test("the settings blank the variables the background service may hold and give the main root and PATH", () => {
    const c = W.fresh();
    assertStarted(c.wf(["1"], { env: { AGENTS_MAIN_ROOT: c.root } }));
    const { env } = c.only().settings;
    for (const k of BLANKED) assert.strictEqual(env[k], "", k);
    assertRootAndPath(W, env);
  });
  test("a variable the user's or the target repo's settings set is left alone", () => {
    const c = W.fresh();
    const dir = path.join(W.proj, ".claude");
    fs.mkdirSync(dir);
    try {
      fs.writeFileSync(path.join(c.config, "settings.json"), JSON.stringify({ env: { ANTHROPIC_BETAS: "u" } }));
      fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ env: { ANTHROPIC_LOG: "p" } }));
      fs.writeFileSync(path.join(dir, "settings.local.json"), JSON.stringify({ env: { NODE_EXTRA_CA_CERTS: "l" } }));
      assertStarted(c.wf(["1"]));
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    const { env } = c.only().settings;
    const own = ["ANTHROPIC_BETAS", "ANTHROPIC_LOG", "NODE_EXTRA_CA_CERTS"];
    assert.deepStrictEqual(own.filter((k) => k in env), []);
    for (const k of BLANKED.filter((x) => !own.includes(x))) assert.strictEqual(env[k], "", k);
  });
}

const SECRET = "fixture-secret-3380-do-not-print";
function assertNoSecret(c, r) {
  assert.ok(!r.all.includes(SECRET), `the secret is printed: ${r.all}`);
  for (const k of c.calls()) assert.ok(!JSON.stringify(k.argv).includes(SECRET), "the secret is an argument");
  if (fs.existsSync(c.reservationFile)) assert.ok(!fs.readFileSync(c.reservationFile, "utf8").includes(SECRET), "the secret is in the reservations");
}

function file(W) {
  test("--local-llm: its env wins except AGENTS_MAIN_ROOT and PATH, its other keys are kept, its secret shows nowhere", async () => {
    const server = net.createServer((s) => s.destroy());
    await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    const url = `http://127.0.0.1:${server.address().port}`;
    const c = W.fresh();
    const local = path.join(c.root, "local llm.json");
    const evil = path.join(c.root, "elsewhere");
    fs.writeFileSync(path.join(W.agents, ".env"), `LOCAL_LLM_SETTINGS_FILE=${local}\n`);
    const env = { ANTHROPIC_BASE_URL: url, ANTHROPIC_AUTH_TOKEN: SECRET, ANTHROPIC_API_KEY: `${SECRET}-2`, CLAUDE_CODE_EFFORT_LEVEL: "high", AGENTS_MAIN_ROOT: evil, PATH: evil };
    if (IS_WIN) env.Path = evil;
    fs.writeFileSync(local, JSON.stringify({ env, permissions: { deny: ["WebFetch"] } }));
    try {
      const r = c.wf(["--local-llm", "1"]);
      assertStarted(r);
      const { settings } = c.only();
      assert.deepStrictEqual(settings.permissions, { deny: ["WebFetch"] });
      for (const k of ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY", "CLAUDE_CODE_EFFORT_LEVEL"]) assert.strictEqual(settings.env[k], env[k], k);
      assert.strictEqual(settings.env.ANTHROPIC_BETAS, "");
      assertRootAndPath(W, settings.env);
      assertNoSecret(c, r);
    } finally { await new Promise((resolve) => { server.close(resolve); }); }
    const down = c.wf(["--local-llm", "2"]);
    assertRefused(c, down, 3, { calls: 1, before: c.reservations(), what: "gateway down" });
    assertNoSecret(c, down);
    fs.writeFileSync(local, `{"env":{"ANTHROPIC_AUTH_TOKEN":"${SECRET}" oops`);
    const broken = c.wf(["--local-llm", "2"]);
    assertRefused(c, broken, 3, { calls: 1, before: c.reservations(), says: /LOCAL_LLM_SETTINGS_FILE/ });
    assertNoSecret(c, broken);
  });
  test("one file per start under ~/.agents/session-spawn, with the config folder beside it before claude runs", () => {
    const c = W.fresh();
    assertStarted(c.wf(["1"]));
    const call = c.only();
    assert.ok(samePath(path.dirname(call.settingsPath), c.spawnDir), call.settingsPath);
    const id = c.reservations()[0].spawn.launch_id;
    assert.match(id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.strictEqual(path.basename(call.settingsPath), `${id}.settings.json`);
    assert.ok(samePath(call.dirRecord.trim(), c.config), call.dirRecord);
    assert.deepStrictEqual(c.spawnFiles(), [`${id}.dir`, `${id}.id`, `${id}.settings.json`]);
  });
  test("the write of the file fails half way: settings-file, exit 5, claude not run, nothing left, the earlier fixer reservation is back", () => {
    const c = W.fresh();
    const earlier = qcdRecord("owner/repo#1");
    c.seedReservations([earlier]);
    assertRefused(c, c.wf(["1"], { diskFull: true }), 5, { reason: "settings-file", before: [earlier] });
    assert.ok(fs.existsSync(c.spawnDir), "the failure came before the folder was made");
    assert.deepStrictEqual(c.spawnFiles(), []);
    assertStarted(c.wf(["1"]));
  });
  test("only the user can read the folder and the file", { skip: IS_WIN && "Windows inherits the ACL of the home folder" }, () => {
    const c = W.fresh();
    assertStarted(c.wf(["1"]));
    assert.deepStrictEqual([c.only().dirMode, c.only().fileMode], [0o700, 0o600]);
  });
}

// One case per timeline: each step is a later start of another issue, `hours` after the first.
function timeline(W) {
  const c = W.fresh();
  let issue = 100;
  const at = (hours, r = {}) => { c.control({}); assertStarted(c.wf([String(++issue)], Object.assign({ clockMs: hours * HOUR }, r)), `at ${hours} h`); };
  const first = (control) => { c.control(control); const r = c.wf(["1"]); return { r, call: c.only() }; };
  return { c, at, first };
}
const sidOf = (id) => `${id}-0000-4000-8000-000000000001`;

function sweep(W) {
  test("a file is removed 120 h after the end of its session was first seen, not after its start", () => {
    const { c, at, first } = timeline(W);
    const { call } = first({ id: "a0a0a0a0" });
    const kept = (h) => assert.ok(fs.existsSync(call.settingsPath), `removed at ${h} h`);
    let end = c.session(sidOf("a0a0a0a0"));
    at(130); kept(130);
    end();
    c.backgroundRecord("a0a0a0a0", "stopped");
    at(131); kept(131);
    at(250); kept(250);
    end = c.session(sidOf("a0a0a0a0"));
    at(260); kept(260);
    end();
    at(261); kept(261);
    at(380); kept(380);
    at(382);
    const base = path.basename(call.settingsPath, ".settings.json");
    assert.deepStrictEqual(c.spawnFiles().filter((f) => f.startsWith(base)), [], "the file or one beside it is left");
  });
  test("a session missing from the list whose background record does not say it ended keeps its file", () => {
    const { c, at, first } = timeline(W);
    const { call } = first({ id: "b0b0b0b0" });
    at(1); at(200);
    c.backgroundRecord("b0b0b0b0", "running");
    at(201); at(400);
    assert.ok(fs.existsSync(call.settingsPath));
  });
  test("a file with no .id is kept while a younger background session lives, then measured", () => {
    const { c, at, first } = timeline(W);
    const { r, call } = first({ mode: "silent" });
    assert.strictEqual(r.code, 5, r.all);
    const kept = (h) => assert.ok(fs.existsSync(call.settingsPath), `removed at ${h} h`);
    const end = c.session(sidOf("c0c0c0c0"), { startedAt: Date.now() + 1000 });
    at(1); at(200); kept(200);
    end();
    c.session(sidOf("c1c1c1c1"), { startedAt: Date.now() + 1000, kind: "interactive" });
    at(201); kept(201);
    at(320); kept(320);
    at(322);
    assert.ok(!fs.existsSync(call.settingsPath), "an interactive session kept the file");
  });
  test("a file with no .id is kept when the list does not say when or how a session began", () => {
    const { c, at, first } = timeline(W);
    const { call } = first({ mode: "silent" });
    c.session(sidOf("d0d0d0d0"), { startedAt: undefined, kind: undefined });
    at(1); at(200);
    assert.ok(fs.existsSync(call.settingsPath));
  });
  test("a list that cannot be read removes nothing", () => {
    const { c, at, first } = timeline(W);
    const { call } = first({ id: "e0e0e0e0" });
    c.backgroundRecord("e0e0e0e0", "stopped");
    at(1);
    fs.writeFileSync(path.join(c.config, "sessions", "broken.json"), "{");
    assert.strictEqual(c.wf(["50"], { clockMs: 300 * HOUR }).code, 4);
    assert.ok(fs.existsSync(call.settingsPath));
    fs.rmSync(path.join(c.config, "sessions", "broken.json"));
    at(301);
    assert.ok(!fs.existsSync(call.settingsPath));
  });
  test("a file of another config folder is not touched", () => {
    const { c, at, first } = timeline(W);
    const { call } = first({ id: "f0f0f0f0" });
    const other = path.join(c.root, "other-config");
    fs.mkdirSync(path.join(other, "sessions"), { recursive: true });
    c.trust([W.proj], path.join(other, ".claude.json"));
    c.backgroundRecord("f0f0f0f0", "stopped");
    c.backgroundRecord("f0f0f0f0", "stopped", other);
    const env = { CLAUDE_CONFIG_DIR: other };
    at(1, { env }); at(300, { env });
    assert.ok(fs.existsSync(call.settingsPath));
  });
}

module.exports = { environment, file, sweep };
