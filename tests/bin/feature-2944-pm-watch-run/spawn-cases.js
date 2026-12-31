"use strict";
// Fragment of tests/bin/feature-2944-pm-watch-run.js: bin/pm-watch as a real process, with the real clock and probes.
const { test } = require("node:test");
const assert = require("node:assert");
const cp = require("node:child_process");

const LIMIT_MS = 30000;
const envOf = (sid) => {
  const env = Object.assign({}, process.env, { CLAUDE_CODE_SESSION_ID: sid });
  if (sid === undefined) delete env.CLAUDE_CODE_SESSION_ID;
  return env;
};

function entrypoint(W) {
  const run = (args, sid) => cp.spawnSync(process.execPath, [W.BIN, ...args], { encoding: "utf8", env: envOf(sid), cwd: W.TMP, timeout: LIMIT_MS });
  test("the exit code reaches the shell: 2 for a usage error, 0 for an ended or registered watch", () => {
    const pm = W.pmSession();
    W.seedRecord(pm.id, { next_at: 1 });
    const usage = run(["bogus"], pm.sid);
    assert.strictEqual(usage.status, 2, usage.stderr);
    assert.doesNotMatch(usage.stderr, /MODULE_NOT_FOUND/);
    // A worker idle for hours by the real clock: the first judgment alerts at once.
    const sid = W.worker({ pmId: pm.id });
    W.say(sid, Date.now() - 300 * W.MIN);
    const alert = run(["run"], pm.sid);
    assert.strictEqual(alert.status, 0, alert.stderr);
    assert.match(alert.stdout, new RegExp(`^WATCH=alert\\r?\\nSTALLED session=${sid} `));
  });
  test("a session that is not a PM session exits 1 with a reason and no module error", () => {
    const r = run(["run"], W.worker());
    assert.strictEqual(r.status, 1);
    assert.notStrictEqual(r.stderr.trim(), "");
    assert.doesNotMatch(r.stderr, /Cannot find module/);
    assert.strictEqual(r.stdout, "");
  });
  test("two processes started together: one says already-registered, the other keeps watching", { timeout: 2 * LIMIT_MS }, async () => {
    const pm = W.pmSession();
    W.seedRecord(pm.id, { next_at: Date.now() + W.DAY });
    const kids = [0, 1].map(() => {
      const k = cp.spawn(process.execPath, [W.BIN, "run"], { env: envOf(pm.sid), cwd: W.TMP, stdio: ["ignore", "pipe", "pipe"] });
      k.text = "";
      for (const s of [k.stdout, k.stderr]) s.on("data", (d) => { k.text += d; });
      k.closed = new Promise((res) => k.once("close", (code) => res({ k, code })));
      return k;
    });
    const timer = setTimeout(() => kids.forEach((k) => k.kill()), LIMIT_MS);
    try {
      const first = await Promise.race(kids.map((k) => k.closed));
      assert.strictEqual(first.k.text.trim(), "WATCH=already-registered");
      assert.strictEqual(first.code, 0);
      const other = kids.find((k) => k !== first.k);
      assert.strictEqual(other.exitCode, null, other.text);
      const reg = W.record(pm.id).registration;
      assert.deepStrictEqual([reg.session, reg.claude.pid, reg.cli.pid], [pm.sid, process.pid, other.pid]);
    } finally {
      clearTimeout(timer);
      kids.forEach((k) => k.kill());
      await Promise.all(kids.map((k) => k.closed));
    }
  });
}

module.exports = { entrypoint };
