"use strict";
// Tests: bin/codex-usage-limit-clear, bin/lib/codex-launch/limit-record.js
// Tags: TL1, TL2, scope:issue-specific, issue-3109, codex, review, usage-limit, cli, state
// #3109: the one shared record of a usage limit, and the user's way out of it before its time.
// readLimit(now) -> Date or null; writeLimit(resetAt, now) -> the time that stays recorded; clearLimit() -> the
// removed time or null.
// TL3 gap (what this test does NOT catch):
// - a codex that is really usable again after the account changed
// - two sessions writing at the same moment
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { after, beforeEach, test } = require("node:test");

const restore = isolate();
after(() => restore());

const ROOT = path.join(__dirname, "..", "..");
const CLEAR = path.join(ROOT, "bin", "codex-usage-limit-clear");
const CHECK = path.join(ROOT, "bin", "lib", "codex-launch", "cli.js");
const FILE = path.join(process.env.WORKFLOW_STATE_DIR, "codex-usage-limit");
const RESET = new Date(2099, 11, 10, 18, 21);
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", timeout: 30000 });
const clear = (...args) => run(process.execPath, [CLEAR, ...args]);
const check = () => run(process.execPath, [CHECK, "check"]).stdout;
const oneLine = (text) => assert.match(text, /^[^\n]+\r?\n$/);

beforeEach(() => {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.rmSync(FILE, { recursive: true, force: true });
});
const put = (text) => fs.writeFileSync(FILE, text);
const seed = () => put(JSON.stringify({ class: "usage-limit", resetAt: RESET.toISOString() }));

const record = () => require(path.join(ROOT, "bin", "lib", "codex-launch", "limit-record.js"));
const NOW = new Date("2026-12-09T03:00:00.000Z");
const LATER = new Date("2026-12-09T06:31:00.000Z");
const LATEST = new Date("2026-12-10T09:21:00.000Z");
const PAST = new Date("2026-12-09T02:59:00.000Z");
const iso = (d) => (d === null ? null : d.toISOString());

caseBegin("a-written-record-is-read-back", "bin/lib/codex-launch/limit-record.js");
test("a written record is read back, and holds the class and the UTC time only", () => {
  assert.strictEqual(iso(record().writeLimit(LATER, NOW)), iso(LATER));
  assert.strictEqual(iso(record().readLimit(NOW)), iso(LATER));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(FILE, "utf8")), { class: "usage-limit", resetAt: iso(LATER) });
});
caseEnd();

caseBegin("a-record-that-is-not-in-force", "bin/lib/codex-launch/limit-record.js");
test("no record is in force when it is absent, over, broken, or has no valid time", () => {
  assert.strictEqual(record().readLimit(NOW), null, "absent");
  const rows = [
    ["over", JSON.stringify({ class: "usage-limit", resetAt: iso(PAST) })],
    ["the very moment", JSON.stringify({ class: "usage-limit", resetAt: iso(NOW) })],
    ["cut off", "{\"class\":\"usage-limit\",\"rese"],
    ["empty", ""],
    ["null", "null"],
    ["not a time", JSON.stringify({ class: "usage-limit", resetAt: "soon" })],
    ["no time", JSON.stringify({ class: "usage-limit" })],
  ];
  for (const [name, text] of rows) {
    put(text);
    assert.strictEqual(record().readLimit(NOW), null, name);
  }
});
caseEnd();

caseBegin("an-earlier-time-does-not-shorten", "bin/lib/codex-launch/limit-record.js");
test("an earlier time does not shorten a record in force", () => {
  record().writeLimit(LATEST, NOW);
  assert.strictEqual(iso(record().writeLimit(LATER, NOW)), iso(LATEST), "returned");
  assert.strictEqual(iso(record().readLimit(NOW)), iso(LATEST), "recorded");
});
caseEnd();

caseBegin("a-later-time-replaces", "bin/lib/codex-launch/limit-record.js");
test("a later time replaces a record in force", () => {
  record().writeLimit(LATER, NOW);
  assert.strictEqual(iso(record().writeLimit(LATEST, NOW)), iso(LATEST), "returned");
  assert.strictEqual(iso(record().readLimit(NOW)), iso(LATEST), "recorded");
});
caseEnd();

caseBegin("a-dead-record-is-replaced", "bin/lib/codex-launch/limit-record.js");
test("a record that is over or broken is replaced", () => {
  for (const text of [JSON.stringify({ class: "usage-limit", resetAt: iso(PAST) }), "{"]) {
    put(text);
    assert.strictEqual(iso(record().writeLimit(LATER, NOW)), iso(LATER));
    assert.strictEqual(iso(record().readLimit(NOW)), iso(LATER));
  }
});
caseEnd();

caseBegin("an-earlier-time-after-a-clear", "bin/lib/codex-launch/limit-record.js");
test("after a clear, an earlier time can be written again", () => {
  record().writeLimit(LATEST, NOW);
  assert.strictEqual(iso(record().clearLimit()), iso(LATEST), "the removed time");
  assert.strictEqual(record().readLimit(NOW), null);
  assert.strictEqual(record().clearLimit(), null, "nothing left to clear");
  assert.strictEqual(iso(record().writeLimit(LATER, NOW)), iso(LATER));
  assert.strictEqual(iso(record().readLimit(NOW)), iso(LATER));
});
caseEnd();

caseBegin("a-record-is-removed-and-codex-may-start", "bin/codex-usage-limit-clear");
test("the record goes away, its time is printed, and the next check allows a start", () => {
  seed();
  assert.match(check(), /^state=limited$/m, "limited before");
  const r = clear();
  assert.strictEqual(r.status, 0, r.stderr);
  oneLine(r.stdout);
  assert.match(r.stdout, /2099-12-1\d/, "the removed time");
  assert.ok(!fs.existsSync(FILE), "the record is gone");
  assert.match(check(), /^state=ok$/m, "allowed after");
});
caseEnd();

caseBegin("runs-as-a-shell-command", "bin/codex-usage-limit-clear");
test("bash can run the file itself", () => {
  seed();
  const r = run("bash", [CLEAR.replace(/\\/g, "/")]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(FILE));
});
caseEnd();

caseBegin("is-committed-as-executable", "bin/codex-usage-limit-clear");
test("the index has the execute bit, so the command starts by its name on Linux and macOS", () => {
  const r = run("git", ["-C", ROOT, "ls-files", "-s", "--", "bin/codex-usage-limit-clear"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^100755 [0-9a-f]+ 0\tbin\/codex-usage-limit-clear\r?\n$/);
});
caseEnd();

caseBegin("no-record-is-not-an-error","bin/codex-usage-limit-clear");
test("without a record it says so and exits 0", () => {
  const r = clear();
  assert.strictEqual(r.status, 0, r.stderr);
  oneLine(r.stdout);
  assert.doesNotMatch(r.stdout, /\d{4}-\d{2}-\d{2}/, "no time");
});
caseEnd();

caseBegin("extra-argument-changes-nothing", "bin/codex-usage-limit-clear");
test("an argument is refused and the record stays", () => {
  seed();
  assert.strictEqual(clear("--all").status, 2);
  assert.ok(fs.existsSync(FILE));
});
caseEnd();

caseBegin("a-record-that-cannot-be-removed", "bin/lib/codex-launch/limit-record.js");
test("a failed removal exits 1", () => {
  fs.mkdirSync(path.join(FILE, "held"), { recursive: true });
  assert.strictEqual(clear().status, 1);
});
caseEnd();
