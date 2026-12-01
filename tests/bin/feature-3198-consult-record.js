"use strict";
// tests/bin/feature-3198-consult-record.js
// Tests: bin/worktree-notes-triage/consult/record.js
// Tags: TL2, scope:issue-specific, worktree-notes-triage, consult, placement, fail-closed, input-validation, security, path-traversal, table-driven, cli, subprocess, issue-3198
// #3198 security fix: run-placement.sh applies a placement only when the resolved consult record holds an
// option with exactly these keys and this placement. matchPlacement runs in-process; the CLI as a subprocess.
// The run-placement.sh routes over this match: tests/skills/feature-3198-run-placement.sh.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test } = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
process.on("exit", () => restore());
const ROOT = path.resolve(__dirname, "..", "..");
const CLI = path.join(ROOT, "bin", "worktree-notes-triage", "consult", "record.js");
const { SID_RE, recordFile, readRecord, matchPlacement } = require(CLI);
const PLANS = process.env.WORKFLOW_PLANS_DIR;

const SID = "3198d00d-0000-4000-8000-00000000rec1";
const K1 = "deadbeef";
const K2 = "0badc0de";
const K3 = "12345678";
const opt = (keys, kind, number) => ({ keys, placement: { kind, number }, label: "x", severity: "medium" });
const resolved = (options) => ({ keys: [K1, K2, K3], pm_session: "", result: { options, excluded: [], ignored: [] } });
const writeRaw = (sid, text) => fs.writeFileSync(path.join(PLANS, `${sid}-followup-consult.json`), text);
const write = (sid, obj) => writeRaw(sid, JSON.stringify(obj));
const NO_OPTION = (kind, n) => `no consult option holds these keys with ${kind} #${n}`;

caseBegin("record-file-lives-in-the-pinned-plans-dir", "bin/worktree-notes-triage/consult/record.js");
test("recordFile is <plans>/<sid>-followup-consult.json and readRecord reads it back", () => {
  assert.strictEqual(recordFile(SID), path.join(PLANS, `${SID}-followup-consult.json`));
  write(SID, { a: 1 });
  assert.deepStrictEqual(readRecord(SID), { a: 1 });
  writeRaw(SID, "{not json");
  assert.strictEqual(readRecord(SID), null, "broken JSON reads as no record");
  fs.rmSync(recordFile(SID));
  assert.strictEqual(readRecord(SID), null, "a missing file reads as no record");
});
caseEnd();

caseBegin("match-placement-every-verdict-and-reason", "bin/worktree-notes-triage/consult/record.js");
// Each row: record (object, raw string, or null = no file), the call, and the verdict + reason.
const MATCH_CASES = [
  { name: "exact-into", rec: resolved([opt([K1, K2], "into", "21")]), keys: [K1, K2], kind: "into", n: "21", ok: true },
  { name: "exact-parent", rec: resolved([opt([K1, K2], "parent", "25")]), keys: [K1, K2], kind: "parent", n: "25", ok: true },
  { name: "key-order-ignored", rec: resolved([opt([K2, K1], "into", "21")]), keys: [K1, K2], kind: "into", n: "21", ok: true },
  { name: "record-number-numeric", rec: resolved([opt([K1], "into", 21)]), keys: [K1], kind: "into", n: "21", ok: true },
  { name: "call-number-numeric", rec: resolved([opt([K1], "into", "21")]), keys: [K1], kind: "into", n: 21, ok: true },
  { name: "second-option-matches", rec: resolved([null, opt([K3], "into", "9"), opt([K1, K2], "parent", "25")]), keys: [K1, K2], kind: "parent", n: "25", ok: true },
  { name: "missing-key", rec: resolved([opt([K1, K2], "into", "21")]), keys: [K1], kind: "into", n: "21", reason: NO_OPTION("into", "21") },
  { name: "extra-key", rec: resolved([opt([K1, K2], "into", "21")]), keys: [K1, K2, K3], kind: "into", n: "21", reason: NO_OPTION("into", "21") },
  { name: "other-number", rec: resolved([opt([K1, K2], "into", "21")]), keys: [K1, K2], kind: "into", n: "22", reason: NO_OPTION("into", "22") },
  { name: "other-kind", rec: resolved([opt([K1, K2], "into", "21")]), keys: [K1, K2], kind: "parent", n: "21", reason: NO_OPTION("parent", "21") },
  { name: "option-without-placement", rec: resolved([{ keys: [K1, K2] }]), keys: [K1, K2], kind: "into", n: "21", reason: NO_OPTION("into", "21") },
  { name: "option-keys-not-an-array", rec: resolved([{ keys: `${K1},${K2}`, placement: { kind: "into", number: "21" } }]), keys: [K1, K2], kind: "into", n: "21", reason: NO_OPTION("into", "21") },
  { name: "no-options", rec: resolved([]), keys: [K1], kind: "into", n: "21", reason: NO_OPTION("into", "21") },
  { name: "not-resolved", rec: { keys: [K1, K2], pm_session: "" }, keys: [K1, K2], kind: "into", n: "21", reason: "the consult record is not resolved" },
  { name: "options-not-an-array", rec: { result: { options: {} } }, keys: [K1], kind: "into", n: "21", reason: "the consult record is not resolved" },
  { name: "no-record", rec: null, keys: [K1], kind: "into", n: "21", reason: "no consult record for this session" },
  { name: "broken-json", rec: "{\"result\":", keys: [K1], kind: "into", n: "21", reason: "no consult record for this session" },
];
for (const c of MATCH_CASES) {
  test(`matchPlacement: ${c.name}`, () => {
    const f = recordFile(SID);
    fs.rmSync(f, { force: true });
    if (typeof c.rec === "string") writeRaw(SID, c.rec);
    else if (c.rec) write(SID, c.rec);
    const r = matchPlacement(SID, c.keys, c.kind, c.n);
    assert.deepStrictEqual(r, c.ok ? { ok: true, reason: "" } : { ok: false, reason: c.reason }, c.name);
  });
}
caseEnd();

caseBegin("match-placement-refuses-a-malformed-session-id", "bin/worktree-notes-triage/consult/record.js");
// A matching record sits one directory above the plans dir: a traversal sid would reach it.
const OUTSIDE = path.join(PLANS, "..", "evil-followup-consult.json");
const SID_CASES = [
  { name: "empty", sid: "" },
  { name: "undefined", sid: undefined },
  { name: "parent-traversal", sid: "../evil" },
  { name: "slash", sid: "a/b" },
  { name: "dot", sid: "a.b" },
  { name: "space", sid: "a b" },
  { name: "too-long", sid: "a".repeat(129) },
];
for (const c of SID_CASES) {
  test(`matchPlacement sid: ${c.name}`, () => {
    fs.writeFileSync(OUTSIDE, JSON.stringify(resolved([opt([K1], "into", "21")])));
    try {
      assert.strictEqual(SID_RE.test(String(c.sid || "")), false, c.name);
      assert.deepStrictEqual(matchPlacement(c.sid, [K1], "into", "21"), { ok: false, reason: "session id is empty or malformed" }, c.name);
    } finally { fs.rmSync(OUTSIDE, { force: true }); }
  });
}
test("matchPlacement sid: 128 characters is still accepted", () => {
  const sid = "a".repeat(128);
  write(sid, resolved([opt([K1], "into", "21")]));
  assert.deepStrictEqual(matchPlacement(sid, [K1], "into", "21"), { ok: true, reason: "" });
});
caseEnd();

function cli(args) {
  const r = spawnSync(process.execPath, [CLI].concat(args), { encoding: "utf8", timeout: 60000, env: process.env, cwd: PLANS });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

caseBegin("cli-prints-match-yes-or-no-and-exits-0", "bin/worktree-notes-triage/consult/record.js");
test("CLI: MATCH=yes for the recorded placement, any key order", () => {
  write(SID, resolved([opt([K1, K2], "into", "21")]));
  const r = cli(["match-placement", "--session", SID, "--kind", "into", "--number", "21", "--finding-key", K2, "--finding-key", K1]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(r.stdout, "MATCH=yes\n");
  assert.strictEqual(r.stderr, "");
});
const NO_CASES = [
  { name: "other-number", extra: ["--session", SID, "--kind", "into", "--number", "22"], reason: NO_OPTION("into", "22") },
  { name: "other-kind", extra: ["--session", SID, "--kind", "parent", "--number", "21"], reason: NO_OPTION("parent", "21") },
  { name: "empty-session", extra: ["--session", "", "--kind", "into", "--number", "21"], reason: "session id is empty or malformed" },
  { name: "no-session-flag", extra: ["--kind", "into", "--number", "21"], reason: "session id is empty or malformed" },
  { name: "traversal-session", extra: ["--session", "../x", "--kind", "into", "--number", "21"], reason: "session id is empty or malformed" },
];
for (const c of NO_CASES) {
  test(`CLI: MATCH=no (${c.name})`, () => {
    write(SID, resolved([opt([K1, K2], "into", "21")]));
    const r = cli(["match-placement"].concat(c.extra, ["--finding-key", K1, "--finding-key", K2]));
    assert.strictEqual(r.status, 0, c.name);
    assert.strictEqual(r.stdout, "MATCH=no\n", c.name);
    assert.match(r.stderr, new RegExp(`${c.reason.replace(/[#]/g, "\\$&")}; the placement falls back to the survey`), c.name);
  });
}
caseEnd();

caseBegin("cli-bad-arguments-exit-2-with-usage", "bin/worktree-notes-triage/consult/record.js");
const OK = ["--session", SID, "--kind", "into", "--number", "21", "--finding-key", K1];
const BAD_CASES = [
  { name: "no-subcommand", args: [] },
  { name: "other-subcommand", args: ["match"].concat(OK) },
  { name: "bad-kind", args: ["match-placement", "--session", SID, "--kind", "onto", "--number", "21", "--finding-key", K1] },
  { name: "missing-kind", args: ["match-placement", "--session", SID, "--number", "21", "--finding-key", K1] },
  { name: "missing-number", args: ["match-placement", "--session", SID, "--kind", "into", "--finding-key", K1] },
  { name: "empty-number", args: ["match-placement", "--session", SID, "--kind", "into", "--number", "", "--finding-key", K1] },
  { name: "no-finding-key", args: ["match-placement", "--session", SID, "--kind", "into", "--number", "21"] },
  { name: "flag-without-value", args: ["match-placement"].concat(OK, ["--finding-key"]) },
  { name: "unknown-flag", args: ["match-placement"].concat(OK, ["--bogus", "x"]) },
  { name: "duplicate-session", args: ["match-placement"].concat(OK, ["--session", SID]) },
  { name: "duplicate-kind", args: ["match-placement"].concat(OK, ["--kind", "parent"]) },
  { name: "duplicate-number", args: ["match-placement"].concat(OK, ["--number", "22"]) },
];
for (const c of BAD_CASES) {
  test(`CLI: exit 2 (${c.name})`, () => {
    write(SID, resolved([opt([K1], "into", "21"), opt([K1], "parent", "21"), opt([K1], "into", "22")]));
    const r = cli(c.args);
    assert.strictEqual(r.status, 2, c.name);
    assert.strictEqual(r.stdout, "", c.name);
    assert.match(r.stderr, /^usage: record\.js match-placement /, c.name);
  });
}
caseEnd();
