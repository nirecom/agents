"use strict";
// Private cases of tests/bin/feature-2488-audit-test-debt.js: lines.js (run output -> parsed run) and
// judge-xfail.js (parsed run + re-run result dirs + current ledger -> next xfail entries).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { caseBegin, caseEnd } = require("../../lib/harness");
const S = require("./_shared");
// Assumed interface:
// - lines.parseRunOutput(text) -> {fail:[{path, exit}], xfail:[{path, case}], xpass:[{path, case}],
//   timeout:[path], unrunnable:[path], hits:[line]}; the file form has case "(file)"; only column-0 lines count.
// - lines.parseRunOutput(text, root) / lines.passPaths(text, root): every path but hits made root-relative; no root = as printed.
// - judgeXfail({ledger, node, run, rerun:{[path]: {exit, resDir}}, newRange}) -> {invalid, entries, reports:[{type, path}]};
//   entries = this node's whole next xfail set (null when invalid); resDir holds the re-run cases.tsv / fail-details.tsv.

const RUN_TEXT = [
  "PASS: tests/ok.sh",
  "FAIL: tests/a.sh (exit 1)",
  "FAIL s::c1 target=x",
  "XFAIL: tests/p.sh (exit 1)",
  "XFAIL: tests/q.sh::qc (exit 1)",
  "XPASS: tests/f.sh (test-debt-ledger)",
  "XPASS: tests/c.sh::c2 (test-debt-ledger)",
  "FAIL: tests/slow.sh (exit 124)",
  "TIMEOUT: tests/slow.sh (900s)",
  "UNRUNNABLE: tests/u.ps1 (missing: pwsh)",
  "  HIT: an indented child line is not a run-level hit",
  "  XFAIL: tests/child.sh (exit 1)",
].join("\n") + "\n";

caseBegin("lines-parse-run-output", "bin/lib/audit-test-debt/lines.js");
test("lines: FAIL is read by test-runner's parseFailingTests; XFAIL/XPASS file and case forms, TIMEOUT, UNRUNNABLE, column-0 HIT", () => {
  const L = S.lib("lines");
  const { parseFailingTests } = require(path.join(S.ROOT, "bin", "worker-dispatch", "workers", "test-runner.js"));
  const r = L.parseRunOutput(RUN_TEXT);
  assert.deepEqual(r.fail.map((f) => f.path).sort(), parseFailingTests(RUN_TEXT.split("\n")).map((f) => f.path || f).sort());
  assert.deepEqual(r.xfail, [{ path: "tests/p.sh", case: "(file)" }, { path: "tests/q.sh", case: "qc" }], "indented XFAIL ignored");
  assert.deepEqual(r.xpass, [{ path: "tests/f.sh", case: "(file)" }, { path: "tests/c.sh", case: "c2" }]);
  assert.deepEqual(r.timeout, ["tests/slow.sh"]);
  assert.deepEqual(r.unrunnable, ["tests/u.ps1"]);
  assert.deepEqual(r.hits, []);
  const hit = L.parseRunOutput(RUN_TEXT + "HIT: tests/zz.sh git push\n");
  assert.equal(hit.hits.length, 1, "a column-0 HIT is a run-level hit");
});
caseEnd();

// runText(prefix, sep) — every run-all line kind, each path printed as <prefix><sep>tests<sep>...
const runText = (prefix, sep = "/") => {
  const p = (rel) => prefix + sep + rel.split("/").join(sep);
  return [`PASS: ${p("tests/ok.sh")}`, `FAIL: ${p("tests/a.sh")} (exit 3)`, `XFAIL: ${p("tests/p.sh")} (exit 1)`,
    `XFAIL: ${p("tests/q.sh")}::qc (exit 1)`, `XPASS: ${p("tests/f.sh")} (test-debt-ledger)`,
    `XPASS: ${p("tests/c.sh")}::c2 (test-debt-ledger)`, `TIMEOUT: ${p("tests/slow.sh")} (900s)`,
    `UNRUNNABLE: ${p("tests/u.ps1")} (missing: pwsh)`, `HIT: ${p("tests/zz.sh")} git push`].join("\n") + "\n";
};
const RELATIVE = { fail: [{ path: "tests/a.sh", exit: 3 }], xfail: [{ path: "tests/p.sh", case: "(file)" }, { path: "tests/q.sh", case: "qc" }],
  xpass: [{ path: "tests/f.sh", case: "(file)" }, { path: "tests/c.sh", case: "c2" }], timeout: ["tests/slow.sh"], unrunnable: ["tests/u.ps1"] };
const parsedPaths = (r) => ({ fail: r.fail, xfail: r.xfail, xpass: r.xpass, timeout: r.timeout, unrunnable: r.unrunnable });

caseBegin("lines-root-relative-paths", "bin/lib/audit-test-debt/lines.js");
test("lines: with a Windows, MSYS or POSIX root, every FAIL/XFAIL/XPASS/TIMEOUT/UNRUNNABLE/PASS path becomes tests/...", () => {
  const L = S.lib("lines");
  // [root, the prefix run-all printed, its separator]: run-all --all prints MSYS paths; the root may come in any form.
  const forms = [["C:\\w\\chk", "/c/w/chk", "/"], ["C:/w/chk", "/c/w/chk", "/"], ["c:/w/chk", "C:\\w\\chk", "\\"],
    ["/c/w/chk", "C:/w/chk", "/"], ["/C/w/chk", "/c/w/chk", "/"], ["/c/w/chk/", "/c/w/chk", "/"], ["/tmp/w/chk", "/tmp/w/chk", "/"]];
  for (const [root, prefix, sep] of forms) {
    const text = runText(prefix, sep);
    const r = L.parseRunOutput(text, root);
    assert.deepEqual(parsedPaths(r), RELATIVE, `root ${root}, printed ${prefix}`);
    assert.deepEqual(r.hits, [`HIT: ${prefix}${sep}tests${sep}zz.sh git push`], "hits stay the raw line");
    assert.deepEqual(L.passPaths(text, root), ["tests/ok.sh"], `passPaths, root ${root}`);
  }
});
test("lines: every leading ./ is removed with a root given, with or without the root prefix", () => {
  const L = S.lib("lines");
  for (const prefix of [".", "./.", "././.", "/c/w/chk/.", "/c/w/chk/./."]) {
    const text = runText(prefix);
    assert.deepEqual(parsedPaths(L.parseRunOutput(text, "C:\\w\\chk")), RELATIVE, `prefix ${prefix}`);
    assert.deepEqual(L.passPaths(text, "C:\\w\\chk"), ["tests/ok.sh"], `passPaths, prefix ${prefix}`);
  }
});
caseEnd();

caseBegin("lines-root-relative-negative", "bin/lib/audit-test-debt/lines.js");
test("lines: a sibling dir named like the root (<root>x) and an unrelated absolute path keep their path", () => {
  const L = S.lib("lines");
  for (const [root, prefix] of [["C:\\w\\chk", "/c/w/chkx"], ["/c/w/chk", "C:/w/chkx"], ["/tmp/w/chk", "/tmp/w/chkx"],
    ["/tmp/w/chk", "/srv/other"], ["C:\\w\\chk", "/d/w/chk"]]) {
    const r = L.parseRunOutput(runText(prefix), root);
    const kept = [].concat(r.fail.map((f) => f.path), r.xfail.map((x) => x.path), r.xpass.map((x) => x.path), r.timeout, r.unrunnable,
      L.passPaths(runText(prefix), root));
    assert.equal(kept.length, 8, JSON.stringify(r));
    for (const k of kept) assert.ok(k.startsWith(`${prefix.replace(/\\/g, "/")}/tests/`), `${k} kept under ${prefix} (root ${root})`);
  }
});
test("lines: no root (omitted, null or empty) returns every path as printed", () => {
  const L = S.lib("lines");
  const text = runText("/c/w/chk");
  const asPrinted = JSON.parse(JSON.stringify(RELATIVE).replace(/"tests\//g, "\"/c/w/chk/tests/"));
  for (const root of [undefined, null, ""]) {
    assert.deepEqual(parsedPaths(L.parseRunOutput(text, root)), asPrinted, `root ${root}`);
    assert.deepEqual(L.passPaths(text, root), ["/c/w/chk/tests/ok.sh"], `passPaths, root ${root}`);
  }
  assert.deepEqual(parsedPaths(L.parseRunOutput(runText("."))), JSON.parse(JSON.stringify(RELATIVE).replace(/"tests\//g, "\"./tests/")),
    "no root: ./ is kept too");
});
caseEnd();

const RUN = (over = {}) => Object.assign({ fail: [], xfail: [], xpass: [], timeout: [], unrunnable: [], hits: [] }, over);
const judge = (input) => S.lib("judge-xfail").judgeXfail(Object.assign({ node: "local", newRange: "1111aaaa2222..3333bbbb4444" }, input));

caseBegin("judge-xfail-pin-flaky-xpass", "bin/lib/audit-test-debt/judge-xfail.js");
test("judge-xfail: a FAIL reproduced on re-run is pinned at the new range", () => {
  const r = judge({ ledger: [], run: RUN({ fail: [{ path: "tests/a.sh", exit: 1 }] }),
    rerun: { "tests/a.sh": { exit: 1, resDir: S.resDir("pin") } } });
  const e = S.find(r.entries, "tests/a.sh");
  assert.ok(e, JSON.stringify(r.entries));
  assert.equal(e.state, "pinned");
  assert.equal(e.range, "1111aaaa2222..3333bbbb4444");
});
test("judge-xfail: a FAIL not reproduced is flaky: count +1, range start unchanged", () => {
  const old = S.entry({ path: "tests/a.sh", state: "flaky", flaky: 2, range: "aaaaaaaaaaaa..bbbbbbbbbbbb" });
  const r = judge({ ledger: [old], run: RUN({ fail: [{ path: "tests/a.sh", exit: 1 }] }),
    rerun: { "tests/a.sh": { exit: 0, resDir: S.resDir("flaky") } } });
  const e = S.find(r.entries, "tests/a.sh");
  assert.equal(e.state, "flaky");
  assert.equal(Number(e.flaky), 3);
  assert.equal(e.range.split("..")[0], "aaaaaaaaaaaa");
  const fresh = judge({ ledger: [], run: RUN({ fail: [{ path: "tests/b.sh", exit: 1 }] }),
    rerun: { "tests/b.sh": { exit: 0, resDir: S.resDir("flaky2") } } });
  assert.equal(Number(S.find(fresh.entries, "tests/b.sh").flaky), 1);
});
test("judge-xfail: XPASS unpins exactly its entry (file form the (file) entry, case form only that case); pinned XFAIL is kept", () => {
  const ledger = [S.entry({ path: "tests/f.sh" }), S.entry({ path: "tests/c.sh", case: "c1" }),
    S.entry({ path: "tests/c.sh", case: "c2" }), S.entry({ path: "tests/p.sh", range: "aaaaaaaaaaaa..bbbbbbbbbbbb" })];
  const r = judge({ ledger, rerun: {}, run: RUN({ xpass: [{ path: "tests/f.sh", case: "(file)" }, { path: "tests/c.sh", case: "c2" }],
    xfail: [{ path: "tests/p.sh", case: "(file)" }] }) });
  assert.equal(S.find(r.entries, "tests/f.sh"), undefined, "file-form XPASS unpins");
  assert.equal(S.find(r.entries, "tests/c.sh", "c2"), undefined, "case-form XPASS unpins that case");
  assert.ok(S.find(r.entries, "tests/c.sh", "c1"), "the other case of the same file stays");
  assert.deepEqual(S.find(r.entries, "tests/p.sh"), ledger[3], "a pinned XFAIL is kept as is");
});
caseEnd();

caseBegin("judge-xfail-unrunnable-and-hit", "bin/lib/audit-test-debt/judge-xfail.js");
test("judge-xfail: UNRUNNABLE is reported and never ledgered", () => {
  const r = judge({ ledger: [], rerun: {}, run: RUN({ unrunnable: ["tests/u.ps1"] }) });
  assert.equal((r.entries || []).filter((e) => e.path === "tests/u.ps1").length, 0);
  assert.ok((r.reports || []).some((x) => x.path === "tests/u.ps1" && x.type === "unrunnable"), JSON.stringify(r.reports));
});
test("judge-xfail: one column-0 HIT invalidates the whole run (no entries to write)", () => {
  const r = judge({ ledger: [S.entry()], rerun: { "tests/a.sh": { exit: 1, resDir: S.resDir("hit") } },
    run: RUN({ fail: [{ path: "tests/a.sh", exit: 1 }], hits: ["HIT: tests/zz.sh git push"] }) });
  assert.equal(r.invalid, true);
  assert.equal(r.entries, null);
});
caseEnd();

caseBegin("judge-xfail-case-pin-from-rerun", "bin/lib/audit-test-debt/judge-xfail.js");
test("judge-xfail: the re-run cases.tsv FAIL cases become case pins", () => {
  const dir = S.resDir("cases", { cases: [["1", "PASS", "c0", "t"], ["2", "FAIL", "c1", "t"], ["3", "FAIL", "c2", "t"]],
    details: [["2", "c1", "boom"], ["3", "c2", "bang"]] });
  const r = judge({ ledger: [], run: RUN({ fail: [{ path: "tests/c.sh", exit: 1 }] }), rerun: { "tests/c.sh": { exit: 1, resDir: dir } } });
  const got = r.entries.filter((e) => e.path === "tests/c.sh").map((e) => e.case).sort();
  assert.deepEqual(got, ["c1", "c2"]);
});
test("judge-xfail: no case record, or a failure outside a case (0 -), pins (file)", () => {
  const none = judge({ ledger: [], run: RUN({ fail: [{ path: "tests/n.sh", exit: 1 }] }),
    rerun: { "tests/n.sh": { exit: 1, resDir: S.resDir("nocases") } } });
  assert.deepEqual(none.entries.filter((e) => e.path === "tests/n.sh").map((e) => e.case), ["(file)"]);
  const dir = S.resDir("outside", { cases: [["1", "FAIL", "c1", "t"]], details: [["1", "c1", "boom"], ["0", "-", "setup died"]] });
  const out = judge({ ledger: [], run: RUN({ fail: [{ path: "tests/o.sh", exit: 1 }] }), rerun: { "tests/o.sh": { exit: 1, resDir: dir } } });
  assert.deepEqual(out.entries.filter((e) => e.path === "tests/o.sh").map((e) => e.case), ["(file)"]);
});
caseEnd();

caseBegin("judge-xfail-unsafe-case-export", "bin/lib/audit-test-debt/judge-xfail.js");
test("judge-xfail: unsafeCase is exported and flags control chars, absolute paths and this host's name (table)", () => {
  const { unsafeCase } = S.lib("judge-xfail");
  assert.equal(typeof unsafeCase, "function", "unsafeCase is exported");
  const host = require("node:os").hostname();
  const table = [["(file)", false], ["safe_case", false], ["a/b relative", false], ["a\u0001b", true], ["a\u007fb", true],
    ["/x", true], ["at /home/x", true], ["C:\\x", true], ["c:/x", true]];
  if (host.length >= 4) table.push([`c ${host.toUpperCase()} x`, true], [`c_${host.toLowerCase()}`, true]);
  for (const [name, want] of table) assert.equal(unsafeCase(name), want, JSON.stringify(name));
});
test("judge-xfail: unsafeCase ignores a hostname shorter than 4 chars and flags one of 4", () => {
  const { unsafeCase } = S.lib("judge-xfail");
  assert.equal(typeof unsafeCase, "function", "unsafeCase is exported");
  const os = require("node:os");
  const real = os.hostname;
  try {
    os.hostname = () => "abc";
    assert.equal(unsafeCase("xabcx"), false, "a 3-char hostname is not matched");
    os.hostname = () => "AbCd";
    assert.equal(unsafeCase("x_abcd_x"), true, "a 4-char hostname is matched case-insensitively");
  } finally {
    os.hostname = real;
  }
});
caseEnd();
