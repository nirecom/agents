"use strict";
// Cases of ../feature-3396-record-session-title.js (#3396): how a title reaches the user in each host, from the
// environment and the session's newest sessions entry. No case markers. makeCases(tmp) -> the registering functions.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { HOSTS, DESKTOP_TOOL } = require("../../hooks/feature-3326-session-title/hosts");
const { withEnv, R } = require("../../hooks/feature-3326-session-title/world");

const SID = "33960000-0000-4000-8000-000000000001";
const MODULE = "../../../hooks/user-prompt-submit-issue-title/rename-means";
const env = (entrypoint, attended = "1") => ({ CLAUDE_CODE_ENTRYPOINT: entrypoint, CLAUDE_CODE_SESSION_ATTENDED: attended });

const isVscode = (m) => { assert.strictEqual(m && m.kind, "tool"); assert.strictEqual(m.tool, R.RENAME_TOOL); };
const isDesktop = (m) => { assert.strictEqual(m && m.kind, "tool"); assert.strictEqual(m.tool, DESKTOP_TOOL); };
const isRecord = (m) => assert.deepStrictEqual(m, { kind: "record" });
const isNull = (m) => assert.strictEqual(m, null);

function makeCases(tmp) {
  let configs = 0;
  // meansIn(env, entries) -> meansOf(SID) with those sessions entries: an object is one of SID, a string is a raw file.
  function meansIn(vars, entries, sid = SID) {
    const { meansOf } = require(MODULE);
    const config = path.join(tmp, `means-config-${++configs}`);
    fs.mkdirSync(path.join(config, "sessions"), { recursive: true });
    entries.forEach((e, i) => fs.writeFileSync(path.join(config, "sessions", `${i}.json`),
      typeof e === "string" ? e : JSON.stringify(Object.assign({ pid: 4000 + i, sessionId: SID, name: "x", updatedAt: 1000 }, e))));
    return withEnv(Object.assign({ CLAUDE_CONFIG_DIR: config }, vars), () => meansOf(sid));
  }

  function eachHost() {
    for (const [name, check] of [["vscode", isVscode], ["desktop", isDesktop], ["cli", isRecord], ["background", isRecord], ["print", isNull]]) {
      test(`${name}: the means of that host`, () => check(meansIn(HOSTS[name].env, [HOSTS[name].entry])));
    }
    test("only the tool that takes the origin of the name has a key for it", () => {
      const vscode = meansIn(HOSTS.vscode.env, [HOSTS.vscode.entry]);
      isVscode(vscode);
      assert.ok(Object.values(vscode).includes("isAskedFor"), JSON.stringify(vscode));
      assert.ok(!Object.values(vscode).includes(null), JSON.stringify(vscode));
      const desktop = meansIn(HOSTS.desktop.env, [HOSTS.desktop.entry]);
      isDesktop(desktop);
      assert.ok(Object.values(desktop).includes("title"), JSON.stringify(desktop));
      assert.ok(Object.values(desktop).includes(null), JSON.stringify(desktop));
    });
  }

  function person() {
    for (const name of ["vscode", "desktop", "cli"]) {
      for (const attended of ["0", null, "", "true"]) {
        test(`${name} with SESSION_ATTENDED ${JSON.stringify(attended)}: none`, () =>
          isNull(meansIn(env(HOSTS[name].env.CLAUDE_CODE_ENTRYPOINT, attended), [HOSTS[name].entry])));
      }
    }
    for (const [label, entry] of [
      ["interactive", { kind: "interactive" }], ["missing", {}], ["a number", { kind: 5 }], ["null", { kind: null }], ["empty", { kind: "" }], ["unknown", { kind: "backgrounded" }],
    ]) {
      test(`cli, unattended, kind ${label}: none`, () => isNull(meansIn(env("cli", "0"), [Object.assign({ entrypoint: "cli" }, entry)])));
    }
    for (const entrypoint of ["claude-vscode", "claude-desktop", "sdk-cli"]) {
      test(`${entrypoint}, unattended, kind background: none, since only the CLI has background sessions`, () =>
        isNull(meansIn(env(entrypoint, "0"), [{ entrypoint, kind: "background" }])));
    }
    for (const [label, older, newer, check] of [
      ["interactive now, background before", "background", "interactive", isNull],
      ["background now, interactive before", "interactive", "background", isRecord],
    ]) {
      test(`cli, unattended, ${label}: the newest entry's kind decides`, () => {
        const rows = [{ entrypoint: "cli", kind: older, updatedAt: 10 }, { entrypoint: "cli", kind: newer, updatedAt: 9000 }];
        check(meansIn(env("cli", "0"), rows));
        check(meansIn(env("cli", "0"), rows.slice().reverse()));
      });
    }
  }

  function agreement() {
    for (const [variable, recorded] of [
      ["claude-vscode", "cli"], ["claude-vscode", "claude-desktop"], ["claude-desktop", "claude-vscode"], ["claude-desktop", "cli"], ["cli", "claude-vscode"], ["cli", "sdk-cli"],
    ]) {
      test(`the environment says ${variable} and the entry says ${recorded}: none`, () => isNull(meansIn(env(variable), [{ entrypoint: recorded, kind: "interactive" }])));
    }
    for (const entrypoint of ["sdk-cli", "claude-jetbrains", "constructor", "__proto__", "toString", ""]) {
      test(`an unknown entrypoint in both places: none (${JSON.stringify(entrypoint)})`, () => isNull(meansIn(env(entrypoint), [{ entrypoint, kind: "interactive" }])));
    }
    test("no entrypoint in the environment: none", () => isNull(meansIn(env(null), [HOSTS.cli.entry])));
    for (const [name, check] of [["vscode", isVscode], ["desktop", isDesktop], ["cli", isRecord]]) {
      const { entry, env: vars } = HOSTS[name];
      const other = name === "cli" ? "claude-vscode" : "cli";
      test(`${name}: the newest updatedAt decides between two entries of the session`, () => {
        const now = Object.assign({}, entry, { updatedAt: 9000 });
        const old = { entrypoint: other, kind: "interactive", updatedAt: 10 };
        for (const rows of [[now, old], [old, now]]) check(meansIn(vars, rows));
        for (const rows of [[{ ...now, updatedAt: 10 }, { ...old, updatedAt: 9000 }], [{ ...old, updatedAt: 9000 }, { ...now, updatedAt: 10 }]]) isNull(meansIn(vars, rows));
      });
      test(`${name}: an entry of another session does not count`, () => {
        isNull(meansIn(vars, [Object.assign({}, entry, { sessionId: "33960000-0000-4000-8000-000000000002" })]));
        check(meansIn(vars, [entry, { sessionId: "33960000-0000-4000-8000-000000000002", entrypoint: other, updatedAt: 9000 }]));
      });
      test(`${name}: any doubt about the newest entry gives none`, () => {
        isNull(meansIn(vars, []));
        isNull(meansIn(vars, [entry, "{ not json"]));
        isNull(meansIn(vars, [entry, "[]"]));
        isNull(meansIn(vars, [entry, Object.assign({}, entry, { updatedAt: "9000" })]));
        isNull(meansIn(vars, [Object.assign({}, entry, { entrypoint: 5 })]));
        isNull(meansIn(vars, [Object.assign({}, entry, { entrypoint: undefined })]));
      });
      test(`${name}: no sessions directory gives none`, () => {
        const { meansOf } = require(MODULE);
        withEnv(Object.assign({ CLAUDE_CONFIG_DIR: path.join(tmp, "no-such-config") }, vars), () => isNull(meansOf(SID)));
      });
    }
    for (const sid of [null, "", 5]) {
      test(`a session id of ${JSON.stringify(sid)} gives none, not an error`, () => isNull(meansIn(HOSTS.cli.env, [HOSTS.cli.entry], sid)));
    }
  }

  return { eachHost, person, agreement };
}

module.exports = { makeCases };
