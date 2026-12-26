"use strict";
// Model-resolution cases of tests/tests/tl3-claude-helper.js (no case markers: the entry wraps each function).
const assert = require("node:assert");
const cp = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

module.exports = ({ helper, HELPER, ROOT, TMP, WORK }) => {
  // child(argv, envFile, extra) — a fresh node process with its own AGENTS_MAIN_ROOT (.env = envFile).
  function child(argv, envFile, extra) {
    const cfg = fs.mkdtempSync(path.join(TMP, "cfg-"));
    fs.writeFileSync(path.join(cfg, ".env"), envFile || "");
    const env = { ...process.env, AGENTS_MAIN_ROOT: cfg, ...(extra || {}) };
    const r = cp.spawnSync(process.execPath, argv, { cwd: WORK, env, encoding: "utf8", timeout: 30000 });
    return { rc: r.status, out: r.stdout || "", err: r.stderr || "" };
  }
  function resolveIn(envFile, extra) {
    const r = child(["-e", `process.stdout.write(JSON.stringify(require(${JSON.stringify(HELPER)}).resolveTl3Model()))`], envFile, extra);
    assert.strictEqual(r.rc, 0, `child exit=${r.rc} stderr=${r.err}`);
    return JSON.parse(r.out);
  }

  return {
    resolution() {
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
    },

    cli() {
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
    },

    agentModel() {
      test("agentModel(complexity-judge) is opus; an agent without a file throws", () => {
        const h = helper();
        assert.strictEqual(h.agentModel("complexity-judge"), "opus");
        assert.throws(() => h.agentModel("no-such-agent-rm3243"));
      });
    },
  };
};
