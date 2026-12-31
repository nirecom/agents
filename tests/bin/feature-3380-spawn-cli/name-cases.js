"use strict";
// Cases of ../feature-3380-spawn-cli.js (#3396): the launch name reaches the started session, and what the user is told
// to look for once the title hook has replaced that name. Registered through the entry only.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");
const { IS_WIN, opt, assertStarted } = require("./fixture");

const KEY = "AGENTS_SPAWN_SESSION_NAME";
const nameIn = (call) => opt(call.argv, "-n", "--name");
const keysOf = (env) => Object.keys(env).filter((k) => (IS_WIN ? k.toUpperCase() : k) === KEY);

function handOver(W) {
  for (const [label, run] of [
    ["wf-spawn", (c) => c.wf(["3380"])],
    ["wf-spawn of two issues", (c) => c.wf(["3380", "owner/repo#7"])],
    ["wf-spawn of more issues than a name holds", (c) => c.wf(Array.from({ length: 40 }, (_, i) => String(100000 + i)))],
    ["pm-spawn", (c) => c.pm(["Ops", "12", "theme"])],
  ]) {
    test(`${label}: the session's settings carry the exact -n name`, () => {
      const c = W.fresh();
      assertStarted(run(c));
      const call = c.only();
      assert.ok(nameIn(call), "no -n");
      assert.strictEqual(call.settings.env[KEY], nameIn(call));
    });
  }
  test("a start from a session that was itself spawned does not pass that session's name on", () => {
    const c = W.fresh();
    const env = { [KEY]: "wf #999" };
    if (IS_WIN) env[KEY.toLowerCase()] = "wf #998";
    assertStarted(c.wf(["3380"], { env }));
    const call = c.only();
    assert.deepStrictEqual(keysOf(call.env), []);
    assert.deepStrictEqual(keysOf(call.settings.env), [KEY]);
    assert.strictEqual(call.settings.env[KEY], nameIn(call));
  });
  test("--local-llm: the name of this start wins over the one in the user's file", async () => {
    const server = net.createServer((s) => s.destroy());
    await new Promise((resolve) => { server.listen(0, "127.0.0.1", resolve); });
    try {
      const c = W.fresh();
      const local = path.join(c.root, "local llm.json");
      fs.writeFileSync(path.join(W.agents, ".env"), `LOCAL_LLM_SETTINGS_FILE=${local}\n`);
      const env = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, [KEY]: "wf #999" };
      if (IS_WIN) env[KEY.toLowerCase()] = "wf #998";
      fs.writeFileSync(local, JSON.stringify({ env }));
      assertStarted(c.wf(["--local-llm", "1"]));
      const call = c.only();
      assert.strictEqual(call.settings.env.ANTHROPIC_BASE_URL, env.ANTHROPIC_BASE_URL);
      assert.deepStrictEqual(keysOf(call.settings.env), [KEY]);
      assert.strictEqual(call.settings.env[KEY], nameIn(call));
    } finally { await new Promise((resolve) => { server.close(resolve); }); }
  });
}

// besidesName(r, call) -> the output without the launch name, so that a ref in it does not count as the key.
const besidesName = (r, call) => r.all.split(nameIn(call)).join("");
const has = (text, ref) => new RegExp(`${ref}(?!\\d)`).test(text);

function searchKey(W) {
  for (const [label, control] of [["a start", {}], ["launch-unconfirmed", { mode: "silent" }]]) {
    for (const [what, run, first, others] of [
      ["one issue", (c) => c.wf(["3380"]), "#3380", []],
      ["two issues", (c) => c.wf(["3380", "7"]), "#3380", ["#7"]],
      ["a PM session with an issue", (c) => c.pm(["Ops", "12", "theme"]), "Ops", []],
      ["a PM session without an issue", (c) => c.pm(["Ops"]), "Ops", []],
    ]) {
      test(`${label} of ${what}: ${first} is told as the key to look for`, () => {
        const c = W.fresh();
        c.control(control);
        const r = run(c);
        const call = c.only();
        assert.ok(has(nameIn(call), first), `fixture: ${nameIn(call)}`);
        const told = besidesName(r, call);
        assert.ok(has(told, first), `the key is not told: ${r.all}`);
        for (const ref of others) assert.ok(!has(told, ref), `${ref} is told too: ${r.all}`);
      });
    }
  }
}

module.exports = { handOver, searchKey };
