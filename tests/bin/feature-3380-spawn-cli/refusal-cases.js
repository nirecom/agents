"use strict";
// Cases of ../feature-3380-spawn-cli.js (#3380): every refusal gives its exit code, a REASON and a way out, with claude
// never called and the reservations as they were. The start that passes is in start-cases.js.

const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { gitInit } = require("../../lib/harness");
const { IS_WIN, opt, assertStarted, assertReason, assertRefused, qcdRecord, P } = require("./fixture");

const pmState = (sid, id, name) => P.seedPm(sid, P.pm({ id, name }), {});

// [label, exit code, {env: the .env, trust, setup(c, W) -> {before, cwd}, pm, args, reason, says}]
const TABLE = [
  ["wf: no issue", 2, { args: [] }],
  ["wf: a word that is no issue", 2, { args: ["12", "abc"] }],
  ["wf: a broken --argv-b64", 2, { args: ["--argv-b64", "%%%"] }],
  ["pm: no name", 2, { pm: true, args: [] }],
  ["pm: a theme that starts with #N", 2, { pm: true, args: ["ops", ":", "#5", "later"] }],
  ["pm: a theme of two lines", 2, { pm: true, args: ["ops", "one\ntwo"] }],
  ["a model outside the list", 3, { env: "WORKFLOW_SESSION_MODEL=gpt\n", says: /WORKFLOW_SESSION_MODEL/ }],
  ["an effort left empty", 3, { env: "WORKFLOW_SESSION_EFFORT=\n", says: /WORKFLOW_SESSION_EFFORT/ }],
  ["pm: ultracode", 3, { pm: true, args: ["ops"], env: "PM_SESSION_EFFORT=ultracode\n", says: /PM_SESSION_EFFORT/ }],
  ["MAX_SESSIONS_PER_HOST=0", 3, { env: "MAX_SESSIONS_PER_HOST=0\n", says: /MAX_SESSIONS_PER_HOST/ }],
  ["MAX_SESSIONS_PER_HOST=abc", 3, { env: "MAX_SESSIONS_PER_HOST=abc\n", says: /MAX_SESSIONS_PER_HOST/ }],
  ["MAX_SESSIONS_PER_HOST in an unclosed quote", 3, { env: "MAX_SESSIONS_PER_HOST=\"9\n", says: /MAX_SESSIONS_PER_HOST/ }],
  ["--local-llm with no settings file", 3, { args: ["--local-llm", "1"], says: /LOCAL_LLM_SETTINGS_FILE/ }],
  [".env that cannot be read", 4, { setup: (c, W) => { fs.rmSync(path.join(W.agents, ".env")); fs.mkdirSync(path.join(W.agents, ".env")); } }],
  ["an untrusted folder", 3, { trust: [], says: /trust/i }],
  ["only the parent folder trusted", 3, { setup: (c, W) => c.trust([path.dirname(W.proj)]), says: /trust/i }],
  ["a broken trust file", 4, { setup: (c) => fs.writeFileSync(path.join(c.home, ".claude.json"), "{") }],
  ["no list of sessions", 4, { setup: (c) => fs.rmSync(path.join(c.config, "sessions"), { recursive: true }) }],
  ["a session of the list that cannot be read", 4, { setup: (c) => fs.writeFileSync(path.join(c.config, "sessions", "x.json"), "{") }],
  ["no room left", 3, { env: "MAX_SESSIONS_PER_HOST=1\n", setup: (c) => { const before = [qcdRecord("owner/repo#900")]; c.seedReservations(before); return { before }; } }],
  ["pm: a quarter over the limit", 3, { pm: true, args: ["ops"], env: "MAX_SESSIONS_PER_HOST=1\n", setup: (c) => { const before = [qcdRecord("owner/repo#900")]; c.seedReservations(before); return { before }; } }],
  ["a live workflow session owns the issue", 3, { reason: "running", setup: (c) => {
    const sid = P.uuid(3380);
    const st = P.seedState(sid, { wfInit: "complete" });
    P.writeRaw(sid, Object.assign(st, { pm_owner_records: { "owner/repo#1": {} } }));
    c.session(sid);
  } }],
  ["#N in a repo with no origin", 4, { reason: "repo-unresolved", says: /owner\/repo#/, setup: (c) => {
    const bare = path.join(c.root, "no-origin");
    gitInit(bare);
    c.trust([bare]);
    return { cwd: bare };
  } }],
  ["pm: a PM state that cannot be read", 4, { pm: true, args: ["ops"], setup: (c) => fs.writeFileSync(path.join(c.state, `${P.uuid(77)}.json`), "{") }],
];

function table(W) {
  for (const [label, code, o] of TABLE) {
    test(`exit ${code}: ${label}`, () => {
      const c = W.fresh({ env: o.env, trust: o.trust });
      const s = (o.setup && o.setup(c, W)) || {};
      const args = o.args || ["1"];
      const r = o.pm ? c.pm(args, { cwd: s.cwd }) : c.wf(args, { cwd: s.cwd });
      assertRefused(c, r, code, { reason: o.reason, says: o.says, before: s.before });
      assert.deepStrictEqual(c.spawnFiles(), [], "a settings file is left behind");
    });
  }
  test("pm: a name an active PM session already has, in any letter case, is refused; another name starts", () => {
    const c = W.fresh();
    pmState(P.uuid(78), "pm-abcdefghij", "Ops");
    assertRefused(c, c.pm(["ops"]), 3, { says: /ops/i });
    assertStarted(c.pm(["ops-two"]));
  });
  test("exit 4: a reservations file that is no reservations file is left as it is", () => {
    const c = W.fresh();
    c.seedReservations([]);
    fs.writeFileSync(c.reservationFile, "{\"version\":9}");
    const r = c.wf(["1"]);
    assert.strictEqual(r.code, 4, r.all);
    assertReason(r);
    assert.strictEqual(c.calls().length, 0);
    assert.strictEqual(fs.readFileSync(c.reservationFile, "utf8"), "{\"version\":9}");
  });
  test("owner/repo#N starts in a repo with no origin", () => {
    const c = W.fresh();
    const bare = path.join(c.root, "no-origin");
    gitInit(bare);
    c.trust([bare]);
    assertStarted(c.wf(["owner/repo#1"], { cwd: bare }));
  });
  test("Windows: a claude found only as .cmd is refused, so cmd.exe never reads the theme", { skip: !IS_WIN && "Windows only" }, () => {
    const c = W.fresh();
    const dir = path.join(c.root, "cmd-only");
    fs.mkdirSync(dir);
    const mark = path.join(c.root, "cmd-ran");
    fs.writeFileSync(path.join(dir, "claude.cmd"), `@echo x> "${mark}"\r\n`);
    assertRefused(c, c.wf(["1"], { env: { CLAUDE_BIN: null, PATH: `${dir}${path.delimiter}${W.pathValue}` } }), 3);
    assert.ok(!fs.existsSync(mark), "claude.cmd ran");
  });
  test("claude is found on PATH, and in ~/.local/bin after it", () => {
    for (const place of ["path", "local"]) {
      const c = W.fresh();
      const dir = place === "path" ? path.join(c.root, "on-path") : path.join(c.home, ".local", "bin");
      fs.cpSync(path.dirname(W.claude), dir, { recursive: true });
      const env = { CLAUDE_BIN: null };
      if (place === "path") env.PATH = `${dir}${path.delimiter}${W.pathValue}`;
      assertStarted(c.wf(["1"], { env }), place);
      assert.strictEqual(c.calls().length, 1);
    }
  });
}

function claudeDir(W) {
  function other(c) {
    const dir = path.join(c.root, "config two");
    fs.mkdirSync(path.join(dir, "sessions"), { recursive: true });
    return dir;
  }
  test("CLAUDE_CONFIG_DIR: trust, the list, the background records and the user settings all come from that folder", () => {
    const c = W.fresh({ trust: [], env: "MAX_SESSIONS_PER_HOST=1\n" });
    const dir = other(c);
    const env = { CLAUDE_CONFIG_DIR: dir };
    c.session(P.uuid(5));
    c.trust([W.proj], path.join(dir, ".claude.json"));
    fs.writeFileSync(path.join(dir, "settings.json"), JSON.stringify({ env: { ANTHROPIC_LOG: "u" } }));
    c.control({ id: "abababab" });
    assertStarted(c.wf(["1"], { env }));
    const [call] = c.calls();
    assert.ok(!("ANTHROPIC_LOG" in call.settings.env));
    assert.strictEqual(call.settings.env.ANTHROPIC_BETAS, "");
    assert.strictEqual(call.env.CLAUDE_CONFIG_DIR, dir);
    assert.ok(opt(call.argv, "--settings"));
    // The ended session's room is free again only when its background record is read from the same folder.
    c.control({});
    c.backgroundRecord("abababab", "stopped");
    assertRefused(c, c.wf(["1"], { env, clockMs: 600e3 }), 3, { reason: "starting", calls: 1, before: c.reservations() });
    c.backgroundRecord("abababab", "stopped", dir);
    assertStarted(c.wf(["1"], { env, clockMs: 600e3 }));
  });
  test("CLAUDE_CONFIG_DIR: trust recorded only in the home folder does not count", () => {
    const c = W.fresh();
    assertRefused(c, c.wf(["1"], { env: { CLAUDE_CONFIG_DIR: other(c) } }), 3, { says: /trust/i });
  });
  for (const [label, value] of [["a relative path", () => "config two"], ["a folder that is not there", (c) => path.join(c.root, "none")]]) {
    test(`CLAUDE_CONFIG_DIR: ${label} is exit 4`, () => {
      const c = W.fresh();
      const dir = other(c);
      assertRefused(c, c.wf(["1"], { cwd: undefined, env: { CLAUDE_CONFIG_DIR: value(c, dir) } }), 4, { says: /CLAUDE_CONFIG_DIR/ });
    });
  }
}

function pmOrigin(W) {
  for (const [label, r] of [
    ["CLAUDECODE is set", { env: { CLAUDECODE: "1" } }],
    ["CLAUDE_CODE_SESSION_ID is set", { env: { CLAUDE_CODE_SESSION_ID: P.uuid(6) } }],
    ["both are cleared but standard input is no terminal", { tty: false }],
  ]) {
    test(`pm-spawn is refused when ${label}`, () => {
      const c = W.fresh();
      assertRefused(c, c.pm(["ops"], r), 3, { says: /\/pm-spawn/ });
    });
  }
  test("wf-spawn starts from inside a session, with no terminal", () => {
    const c = W.fresh();
    assertStarted(c.wf(["1"], { env: { CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: P.uuid(6) } }));
  });
  test("--help of both commands shows the usage and starts nothing", () => {
    const c = W.fresh();
    for (const cmd of ["wf-spawn", "pm-spawn"]) {
      const r = c.run(`bin/${cmd}`, ["--help"]);
      assert.strictEqual(r.code, 0, r.all);
      assert.match(r.out, new RegExp(cmd));
    }
    assert.strictEqual(c.calls().length, 0);
  });
  test("both commands are files node can run directly", { skip: IS_WIN && "the execute bit is not on the file system here" }, () => {
    for (const cmd of ["wf-spawn", "pm-spawn"]) {
      const r = spawnSync(path.join(W.agents, "bin", cmd), ["--help"], { encoding: "utf8", timeout: 20000 });
      assert.strictEqual(r.status, 0, `${cmd}: ${r.stderr || r.error}`);
    }
  });
}

module.exports = { table, claudeDir, pmOrigin };
