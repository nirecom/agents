#!/usr/bin/env node
"use strict";
// Tests: bin/lib/audit-test-debt/judge-xfail.js, bin/lib/test-debt-ledger.js
// Tags: TL1, scope:issue-specific, test-debt, audit, ledger, privacy
// #2488 — the test debt audit publishes the test debt ledger to a branch + PR unattended, so a FAIL case
// name read from a re-run's cases.tsv must never carry an absolute path or this host's name into the
// ledger's case column: pinCases falls back to (file) for such a name, and keeps ordinary names as per-case
// pins. Split from ./feature-2488-audit-test-debt.js for its time budget. Fixtures live in temp dirs.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const S = require("./feature-2488-audit-test-debt/_shared");
// Assumed interface: pinCases(resDir) -> ["(file)"] when any FAIL case name fails ledger.caseError or holds
// os.hostname() (case-insensitive, only when the hostname is 4+ chars); otherwise the sorted FAIL case names.

const restore = isolate();
after(() => { S.cleanup(); restore(); });

const ledger = () => require(path.join(S.ROOT, "bin", "lib", "test-debt-ledger.js"));
const pinCases = (dir) => S.lib("judge-xfail").pinCases(dir);
// failDir(label, names) — a re-run result dir whose cases.tsv settles each name as FAIL, with a detail line.
const failDir = (label, names) => S.resDir(label, {
  cases: names.map((n, i) => [String(i + 1), "FAIL", n, "t"]),
  details: names.map((n, i) => [String(i + 1), n, "boom"]),
});
const HOST = os.hostname();
const HOST_OK = HOST.length >= 4;

caseBegin("pin-cases-absolute-path-falls-back-to-file", "bin/lib/audit-test-debt/judge-xfail.js");
test("pinCases: a FAIL case name holding an absolute path pins (file) only", () => {
  for (const bad of ["C:/Users/x/t", "run /tmp/x fails", "c:\\Users\\x"]) {
    assert.deepEqual(pinCases(failDir("abs", ["ok-case", bad])), ["(file)"], JSON.stringify(bad));
  }
});
caseEnd();

caseBegin("pin-cases-hostname-falls-back-to-file", "bin/lib/audit-test-debt/judge-xfail.js");
test("pinCases: a FAIL case name holding this host's name (any case) pins (file) only", { skip: HOST_OK ? false : "hostname shorter than 4 chars" }, () => {
  for (const name of [`only on ${HOST}`, `on-${HOST.toUpperCase()}-node`, `${HOST.toLowerCase()} case`]) {
    assert.deepEqual(pinCases(failDir("host", ["ok-case", name])), ["(file)"], JSON.stringify(name));
  }
});
caseEnd();

caseBegin("pin-cases-ordinary-names-kept", "bin/lib/audit-test-debt/judge-xfail.js");
test("pinCases: ordinary FAIL case names stay sorted per-case pins", () => {
  const names = ["zeta-case", "alpha case", "ratio 1/2", "a/b relative"];
  const clash = names.filter((n) => HOST_OK && n.toLowerCase().includes(HOST.toLowerCase()));
  assert.deepEqual(clash, [], "fixture names must not contain this host's name");
  assert.deepEqual(pinCases(failDir("plain", names)), [...names].sort());
});
caseEnd();

caseBegin("judge-xfail-unsafe-case-name-entries-validate", "bin/lib/test-debt-ledger.js");
test("judgeXfail: a reproduced FAIL with an absolute-path case name ledgers (file) and the entries validate", () => {
  const dir = failDir("judge", ["C:/Users/x/t", "fine-case"]);
  const r = S.lib("judge-xfail").judgeXfail({ ledger: [], node: "local", newRange: "1111aaaa2222..3333bbbb4444",
    run: { fail: [{ path: "tests/c.sh", exit: 1 }], xfail: [], xpass: [], timeout: [], unrunnable: [], hits: [] },
    rerun: { "tests/c.sh": { exit: 1, resDir: dir } } });
  assert.deepEqual(r.entries.filter((e) => e.path === "tests/c.sh").map((e) => e.case), ["(file)"]);
  assert.deepEqual(ledger().validate(r.entries), { ok: true, errors: [] });
});
caseEnd();

const OK = "tests/ok.sh";
const OTHER = "tests/other.sh";
const flaky = (p, over) => S.entry(Object.assign({ path: p, state: "flaky", flaky: "2" }, over));
const rowsOf = (r) => r.entries.map((e) => [e.path, e.case, e.state, e.flaky].join(" ")).sort();
const judge = (over) => S.lib("judge-xfail").judgeXfail(Object.assign({ node: "local", newRange: "1111aaaa2222..3333bbbb4444" }, over,
  { run: Object.assign({ fail: [], xfail: [], xpass: [], timeout: [], unrunnable: [], pass: [], skip: [], hits: [] }, over.run) }));

caseBegin("judge-xfail-due-drops-flaky-rows-only", "bin/lib/audit-test-debt/judge-xfail.js");
test("judgeXfail: a due path loses its flaky rows; its pinned row and another path's flaky row stay", () => {
  const ledgerRows = [flaky(OK), S.entry({ path: OK, case: "pinned-case", flaky: "0" }), flaky(OTHER)];
  const r = judge({ ledger: ledgerRows, due: new Set([OK]), run: { pass: [OK, OTHER] } });
  assert.deepEqual(rowsOf(r), [`${OK} pinned-case pinned 0`, `${OTHER} (file) flaky 2`]);
});
caseEnd();

caseBegin("judge-xfail-without-due-keeps-flaky", "bin/lib/audit-test-debt/judge-xfail.js");
test("judgeXfail: without due a PASS keeps the flaky row", () => {
  assert.deepEqual(rowsOf(judge({ ledger: [flaky(OK)], run: { pass: [OK] } })), [`${OK} (file) flaky 2`]);
});
caseEnd();

caseBegin("judge-xfail-due-path-failing-again-is-flaky", "bin/lib/audit-test-debt/judge-xfail.js");
test("judgeXfail: a due path whose FAIL is not reproduced in this run still has a flaky row", () => {
  const r = judge({ ledger: [flaky(OK)], due: new Set([OK]), run: { fail: [{ path: OK, exit: 1 }] },
    rerun: { [OK]: { exit: 0, resDir: S.tmpDir("passed") } } });
  assert.deepEqual(r.entries.map((e) => [e.path, e.case, e.state]), [[OK, "(file)", "flaky"]]);
});
caseEnd();
