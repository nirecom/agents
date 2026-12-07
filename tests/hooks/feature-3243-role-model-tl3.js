"use strict";
// Tests: hooks/lib/role-model.js, bin/resolve-role-model
// Tags: TL2, hook, bin, model-routing, resolver, tl3-support, node-test, scope:issue-specific
// The tl3 role (#3243 S2): TL3_MODEL picks the model a TL3 test launches `claude -p` on, default
// haiku, and resolveRoleModel now names the winning layer in `source` (export / env-file / default).
// Every resolution runs in a child with its own AGENTS_MAIN_ROOT, so the developer's .env never leaks.
// TL3 gap: none — resolution is config-file logic with no host dependency.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "role-model-tl3-"));
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const ROOT = path.resolve(__dirname, "..", "..");
const ROLE_MODEL = path.join(ROOT, "hooks", "lib", "role-model.js").replace(/\\/g, "/");
const RRM = path.join(ROOT, "bin", "resolve-role-model");
const NEUTRAL = fs.mkdtempSync(path.join(TMP, "neutral-"));
const STRIPPED = ["REVIEWER_MODEL", "ALERT_MODEL", "PRODUCER_HIGH_MODEL", "PRODUCER_LOW_MODEL", "TL3_MODEL",
  "CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SUBAGENT_MODEL"];

// childEnv(envFile, extra) — a fresh stand-in AGENTS_MAIN_ROOT holding <envFile> as its .env, ambient role keys removed.
function childEnv(envFile, extra) {
  const cfg = fs.mkdtempSync(path.join(TMP, "cfg-"));
  fs.writeFileSync(path.join(cfg, ".env"), envFile);
  const env = { ...process.env, AGENTS_MAIN_ROOT: cfg };
  for (const k of STRIPPED) delete env[k];
  return { ...env, ...(extra || {}) };
}

function runNode(args, envFile, extra) {
  const r = spawnSync(process.execPath, args, {
    cwd: NEUTRAL, env: childEnv(envFile, extra), encoding: "utf8", timeout: 30000,
  });
  return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
}

// resolve(role, envFile, extra) — resolveRoleModel(role) of a child process, as parsed JSON.
function resolve(role, envFile, extra, modulePath) {
  const src = `process.stdout.write(JSON.stringify(require(${JSON.stringify(modulePath || ROLE_MODEL)}).resolveRoleModel(${JSON.stringify(role)})));`;
  const r = runNode(["-e", src], envFile, extra);
  assert.strictEqual(r.rc, 0, `child exit=${r.rc} stderr=${r.err}`);
  return JSON.parse(r.out);
}

caseBegin("tl3-role-defaults-to-haiku", "hooks/lib/role-model.js");
test("tl3 resolves to haiku from the default layer when nothing sets TL3_MODEL", () => {
  assert.deepStrictEqual(resolve("tl3", ""), { model: "haiku", key: "TL3_MODEL", invalid: false, source: "default" });
});
test("ROLE_TABLE carries the tl3 row", () => {
  const r = runNode(["-e", `process.stdout.write(JSON.stringify(require(${JSON.stringify(ROLE_MODEL)}).ROLE_TABLE.tl3))`], "");
  assert.deepStrictEqual(JSON.parse(r.out || "null"), { key: "TL3_MODEL", default: "haiku" });
});
caseEnd();

caseBegin("tl3-env-file-overrides-the-default", "hooks/lib/role-model.js");
test("TL3_MODEL in .env wins over the default and reports source env-file", () => {
  assert.deepStrictEqual(resolve("tl3", "TL3_MODEL=sonnet\n"), { model: "sonnet", key: "TL3_MODEL", invalid: false, source: "env-file" });
});
caseEnd();

caseBegin("tl3-export-overrides-the-env-file", "hooks/lib/role-model.js");
test("an exported TL3_MODEL wins over .env and reports source export", () => {
  assert.deepStrictEqual(resolve("tl3", "TL3_MODEL=sonnet\n", { TL3_MODEL: "opus" }),
    { model: "opus", key: "TL3_MODEL", invalid: false, source: "export" });
});
caseEnd();

caseBegin("tl3-invalid-alias-falls-back-to-haiku", "hooks/lib/role-model.js");
test("a disallowed TL3_MODEL in .env falls back to haiku with the invalid flag", () => {
  const r = resolve("tl3", "TL3_MODEL=bogus\n");
  assert.deepStrictEqual([r.model, r.key, r.invalid, r.source], ["haiku", "TL3_MODEL", true, "default"]);
});
test("a disallowed exported TL3_MODEL falls back to haiku with the invalid flag", () => {
  const r = resolve("tl3", "", { TL3_MODEL: "claude-opus-5-5" });
  assert.deepStrictEqual([r.model, r.invalid, r.source], ["haiku", true, "default"]);
});
caseEnd();

caseBegin("existing-roles-keep-their-values-and-gain-source", "hooks/lib/role-model.js");
test("the four existing roles resolve as before and report source default", () => {
  const want = { reviewer: ["opus", "REVIEWER_MODEL"], "producer-high": ["opus", "PRODUCER_HIGH_MODEL"],
    "producer-low": ["sonnet", "PRODUCER_LOW_MODEL"], alert: ["sonnet", "ALERT_MODEL"] };
  for (const [role, [model, key]] of Object.entries(want)) {
    assert.deepStrictEqual(resolve(role, ""), { model, key, invalid: false, source: "default" }, role);
  }
});
test("an existing role read from .env reports source env-file, and TL3_MODEL does not touch it", () => {
  assert.deepStrictEqual(resolve("reviewer", "REVIEWER_MODEL=haiku\nTL3_MODEL=opus\n"),
    { model: "haiku", key: "REVIEWER_MODEL", invalid: false, source: "env-file" });
});
caseEnd();

caseBegin("fail-open-reports-source-default", "hooks/lib/role-model.js");
test("role-model.js copied without load-env.js falls back to the default with source default", () => {
  const lonely = path.join(TMP, "lonely", "hooks", "lib");
  fs.mkdirSync(lonely, { recursive: true });
  fs.copyFileSync(ROLE_MODEL, path.join(lonely, "role-model.js"));
  const r = resolve("tl3", "TL3_MODEL=sonnet\n", null, path.join(lonely, "role-model.js").replace(/\\/g, "/"));
  assert.deepStrictEqual(r, { model: "haiku", key: "TL3_MODEL", invalid: false, source: "default" });
});
caseEnd();

caseBegin("unknown-role-still-throws", "hooks/lib/role-model.js");
test("an unknown role is still a TypeError", () => {
  const src = `try { require(${JSON.stringify(ROLE_MODEL)}).resolveRoleModel("tl4"); process.stdout.write("none"); } catch (e) { process.stdout.write(e instanceof TypeError ? "TypeError" : "other"); }`;
  assert.strictEqual(runNode(["-e", src], "").out, "TypeError");
});
caseEnd();

caseBegin("cli-resolves-the-tl3-role", "bin/resolve-role-model");
test("resolve-role-model --role tl3 prints the default, the .env value, and warns on an invalid one", () => {
  const dflt = runNode([RRM, "--role", "tl3"], "");
  assert.deepStrictEqual([dflt.rc, dflt.out, dflt.err], [0, "model=haiku\n", ""]);
  const fromEnv = runNode([RRM, "--role", "tl3"], "TL3_MODEL=sonnet\n");
  assert.deepStrictEqual([fromEnv.rc, fromEnv.out], [0, "model=sonnet\n"]);
  const bad = runNode([RRM, "--role", "tl3"], "TL3_MODEL=gpt-rm3243leak\n");
  assert.deepStrictEqual([bad.rc, bad.out], [0, "model=haiku\n"]);
  assert.match(bad.err, /TL3_MODEL/);
  assert.doesNotMatch(bad.err + bad.out, /rm3243leak/);
});
test("the usage line lists tl3 among the roles", () => {
  const r = runNode([RRM, "--role", "nope"], "");
  assert.strictEqual(r.rc, 1);
  assert.match(r.err, /\btl3\b/);
});
caseEnd();
