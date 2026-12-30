"use strict";
// Cases of ../feature-3380-spawn-cli.js (#3380): a start that works, the outcomes of `claude`, and the order of the
// writes after it. Registered through the entry only.
// lang-check: ignore -- the Japanese PM theme is input that must reach the started session unchanged.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { samePath, opt, promptOf, assertStarted, assertRefused, qcdRecord } = require("./fixture");
const { parsePmInitArgs } = require("../../../hooks/lib/session-name");

const NAME = ["-n", "--name"];

// The first command (/wf-init, /pm-init) may still be refused after the start, so the text beside the fields says so.
function assertSaysUnconfirmed(r) {
  const prose = r.out.split(/\r?\n/).filter((l) => !/^[A-Z_]+=/.test(l)).join("\n");
  assert.match(prose, /\b(?:not (?:yet )?(?:been )?confirmed|unconfirmed)\b/i, `the open outcome is not told: ${r.out}`);
  assert.match(prose, /\battach\b/i, `the way to check is not told: ${r.out}`);
}

function workflow(W) {
  test("wf-spawn starts one background session in manual mode, reports it and leaves one reservation", () => {
    const c = W.fresh();
    const r = c.wf(["3380", "owner/repo#7"]);
    assertStarted(r);
    const call = c.only();
    assert.strictEqual(r.field("ATTACH_ID"), call.id);
    assert.strictEqual(r.field("ATTACH"), `claude attach ${call.id}`);
    assert.ok(r.field("SESSION_NAME"));
    assertSaysUnconfirmed(r);
    assert.strictEqual(opt(call.argv, ...NAME), r.field("SESSION_NAME"));
    assert.ok(call.argv.includes("--bg"));
    assert.strictEqual(opt(call.argv, "--permission-mode"), "manual");
    assert.deepStrictEqual([opt(call.argv, "--model"), opt(call.argv, "--effort")], ["opus", "medium"]);
    assert.match(promptOf(call), /^\/wf-init #3380 owner\/repo#7$/);
    const list = c.reservations();
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].purpose, "session-spawn");
    assert.deepStrictEqual([list[0].spawn.short_id, list[0].spawn.kind, list[0].spawn.weight], [call.id, "workflow", 1]);
    assert.deepStrictEqual(list[0].spawn.issues, ["owner/repo#3380", "owner/repo#7"]);
  });
  test("the values of the main checkout's .env are used, whatever the caller exports", () => {
    const c = W.fresh({ env: "WORKFLOW_SESSION_MODEL=haiku\nWORKFLOW_SESSION_EFFORT=low\nPM_SESSION_MODEL=sonnet\nPM_SESSION_EFFORT=max\n" });
    const decoy = path.join(c.root, "decoy");
    fs.mkdirSync(decoy);
    fs.writeFileSync(path.join(decoy, ".env"), "WORKFLOW_SESSION_MODEL=opus\nPM_SESSION_MODEL=opus\n");
    const env = { AGENTS_MAIN_ROOT: decoy, WORKFLOW_SESSION_MODEL: "sonnet", PM_SESSION_MODEL: "opus", MAX_SESSIONS_PER_HOST: "1" };
    assertStarted(c.wf(["1"], { env }));
    assertStarted(c.pm(["ops"], { env }));
    const seen = c.calls().map((k) => [opt(k.argv, "--model"), opt(k.argv, "--effort")]);
    assert.deepStrictEqual(seen, [["haiku", "low"], ["sonnet", "max"]]);
  });
  test("called in a folder of a linked worktree, the session starts in the main worktree", () => {
    const c = W.fresh();
    const deep = path.join(W.linked, "deep");
    fs.mkdirSync(deep, { recursive: true });
    assertStarted(c.wf(["1"], { cwd: deep }));
    assert.ok(samePath(c.only().cwd, W.proj), c.only().cwd);
  });
  test("an empty MAX_SESSIONS_PER_HOST reads as unset: 7 starts pass and the 8th is refused", () => {
    const c = W.fresh({ env: "MAX_SESSIONS_PER_HOST=\n" });
    c.seedReservations([1, 2, 3, 4, 5, 6].map((i) => qcdRecord(`owner/repo#${900 + i}`)));
    assertStarted(c.wf(["1"]));
    assertRefused(c, c.wf(["2"]), 3, { calls: 1, before: c.reservations() });
  });
  test("a second start of the same issue is refused as starting, `3380` and `owner/repo#3380` alike", () => {
    const c = W.fresh();
    assertStarted(c.wf(["3380"]));
    const before = c.reservations();
    assertRefused(c, c.wf(["owner/repo#3380"]), 3, { reason: "starting", calls: 1, before });
    assertStarted(c.wf(["3381"]));
  });
}

function pm(W) {
  const THEME = "調査 & \"報告\"  $(x) `y` %PATH% 'q' !^ \\";
  test("pm-spawn passes the name, the issues and a theme full of shell characters as one argument", () => {
    const c = W.fresh();
    const r = c.pm(["Ops", "12", THEME]);
    assertStarted(r);
    assertSaysUnconfirmed(r);
    const call = c.only();
    assert.deepStrictEqual(parsePmInitArgs(promptOf(call).replace(/^\/pm-init /, "")), { name: "Ops", refs: [{ number: 12 }], objective: THEME });
    assert.strictEqual(opt(call.argv, "--permission-mode"), "manual");
    const [rec] = c.reservations();
    assert.deepStrictEqual([rec.spawn.name, rec.spawn.kind, rec.spawn.weight, rec.spawn.short_id], ["Ops", "pm", 0.25, call.id]);
  });
  test("--argv-b64 starts the same session as the arguments it holds", () => {
    const c = W.fresh();
    assertStarted(c.pm(["--argv-b64", Buffer.from(JSON.stringify(["ops", ":", `2026 ${THEME}`])).toString("base64")]));
    assert.strictEqual(parsePmInitArgs(promptOf(c.only()).replace(/^\/pm-init /, "")).objective, `2026 ${THEME}`);
  });
}

function outcomes(W) {
  test("claude fails: launch-failed, exit 5, its own error shown, no settings file, and the earlier fixer reservation is back", () => {
    const c = W.fresh();
    const earlier = qcdRecord("owner/repo#1");
    c.seedReservations([earlier]);
    const error = "stub-diagnosis-3380: the background service said no";
    c.control({ mode: "fail", error });
    const r = c.wf(["1"]);
    assertRefused(c, r, 5, { reason: "launch-failed", calls: 1, before: [earlier] });
    assert.ok(r.err.split(/\r?\n/).includes(error), `the error of claude is not shown: ${r.err}`);
    assert.deepStrictEqual(c.spawnFiles(), []);
    c.control({ mode: "ok" });
    assertStarted(c.wf(["1"]));
    assert.strictEqual(c.reservations().filter((x) => x.purpose === "qcd-fixer").length, 0, "the fixer reservation was not taken over");
  });
  test("spawn itself throws, as on a command line that is too long: launch-failed, exit 5, no reservation, no settings file", () => {
    const c = W.fresh();
    const earlier = qcdRecord("owner/repo#1");
    c.seedReservations([earlier]);
    const r = c.wf(["1"], { spawnThrows: "ENAMETOOLONG" });
    assertRefused(c, r, 5, { reason: "launch-failed", says: /ENAMETOOLONG/, before: [earlier] });
    assert.deepStrictEqual(c.spawnFiles(), []);
    assertStarted(c.wf(["1"]));
  });
  test("claude is gone when it is to run (ENOENT as an event): launch-failed, exit 5, no reservation, no settings file", () => {
    const c = W.fresh();
    const earlier = qcdRecord("owner/repo#1");
    c.seedReservations([earlier]);
    assertRefused(c, c.wf(["1"], { claudeGone: true }), 5, { reason: "launch-failed", says: /ENOENT/, before: [earlier] });
    assert.deepStrictEqual(c.spawnFiles(), []);
    assertStarted(c.wf(["1"]));
  });
  test("claude exits non-zero after the `backgrounded` line: the session counts as started", () => {
    const c = W.fresh();
    c.control({ mode: "ok", exit: 1 });
    assertStarted(c.wf(["1"]));
    assert.strictEqual(c.reservations()[0].spawn.short_id, c.only().id);
  });
  test("claude exits 0 without the line: launch-unconfirmed, exit 5, the name shown, the reservation and the file kept", () => {
    const c = W.fresh();
    c.control({ mode: "silent" });
    const r = c.wf(["1"]);
    assert.strictEqual(r.code, 5, r.all);
    assert.strictEqual(r.field("REASON"), "launch-unconfirmed");
    const call = c.only();
    assert.ok(r.all.includes(opt(call.argv, ...NAME)), `the session name is not shown: ${r.all}`);
    assert.match(r.all, /claude agents/);
    assert.strictEqual(c.reservations().length, 1);
    assert.strictEqual(c.reservations()[0].spawn.short_id, null);
    assert.ok(fs.existsSync(call.settingsPath));
    assert.deepStrictEqual(c.spawnFiles().filter((f) => f.endsWith(".id")), []);
    assertRefused(c, c.wf(["1"]), 3, { reason: "starting", calls: 1, before: c.reservations() });
  });
  for (const id of ["abcdef1", "abcdef123"]) {
    test(`the \`backgrounded\` line holds an ID of ${id.length} digits: launch-unconfirmed, exit 5, and no ID is given or recorded`, () => {
      const c = W.fresh();
      c.control({ id });
      const r = c.wf(["1"]);
      assert.strictEqual(r.code, 5, r.all);
      assert.strictEqual(r.field("REASON"), "launch-unconfirmed");
      assert.strictEqual(r.field("ATTACH_ID"), null, r.out);
      assert.strictEqual(c.only().id, id);
      assert.deepStrictEqual(c.reservations().map((x) => x.spawn.short_id), [null]);
      assert.deepStrictEqual(c.spawnFiles().filter((f) => f.endsWith(".id")), []);
    });
  }
}

function order(W) {
  test("the .id file is written while another process still holds the reservation lock", async () => {
    const c = W.fresh();
    const lock = `${c.reservationFile}.lock`;
    c.control({ mode: "ok", lockFile: lock, lockPid: process.pid });
    const p = c.start("bin/wf-spawn", ["1"]);
    let finished = null;
    p.done.then((r) => { finished = r; });
    const idFile = () => c.spawnFiles().find((f) => f.endsWith(".id"));
    const until = Date.now() + 14000;
    while (!idFile() && !finished && Date.now() < until) await new Promise((resolve) => { setTimeout(resolve, 25); });
    try {
      assert.ok(idFile(), `no .id file while the lock was held: ${finished ? finished.all : "still waiting"}`);
      assert.ok(fs.existsSync(lock), "the lock was already free");
      assert.strictEqual(c.reservations()[0].spawn.short_id, null);
      assert.strictEqual(fs.readFileSync(path.join(c.spawnDir, idFile()), "utf8").trim(), c.only().id);
    } finally {
      fs.rmSync(lock, { force: true });
      await p.done;
    }
    assertStarted(finished);
    assert.strictEqual(c.reservations()[0].spawn.short_id, c.only().id);
  });
}

module.exports = { workflow, pm, outcomes, order };
