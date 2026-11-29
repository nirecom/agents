#!/usr/bin/env node
"use strict";
// Tests: bin/lib/run-tests-baseline-decide-shadow/main.js
// Tags: TL2, bin, run-tests-baseline, decide-shadow, live, branch-word, table-driven, scope:issue-specific
// #3071 — a live branch word that replaced the old one (input columns 9-11) is always an unrecorded COMPARED row,
// whatever the comparison would have given (match, or NO_COMPARISON for outside-decide / cache / ledger reuse).
// An 11-column row with an empty old word, an 8-column row, and a row of another width keep the old behaviour.
// Runs the real node CLI (bin/lib/run-tests-baseline-decide-shadow.js) on hand-written input and capture files.
// TL3 gap: the input the shell writes (_rtb_decide_shadow_prepare) is owned by the fault-fail and
// feature-3071-live-branch-word-divergence bash tests; a real CLI run is owned by the corpus.
const { isolate, caseBegin, caseEnd } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
after(() => restore());

const CLI = path.resolve(__dirname, "..", "..", "bin", "lib", "run-tests-baseline-decide-shadow.js");
const OK = "tests/bin/ok.sh";
const W = { word: "pass-after-other", cls: "passes-alone-on-branch", det: "exit-1-then-pass" };

// run(inputRows, captureRows(logdir)) — the real CLI in a temp dir; returns { r, lines, body(rel) }.
function run(inputRows, captureRows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "decide-shadow-bw-"));
  try {
    const f = (n) => path.join(dir, n);
    fs.writeFileSync(f("input.tsv"), inputRows.map((x) => x.join("\t")).join("\n") + "\n");
    fs.writeFileSync(f("capture.tsv"), captureRows(f("logs")).map((x) => x.join("\t")).join("\n") + "\n");
    for (const n of ["map.tsv", "tfc.tsv"]) fs.writeFileSync(f(n), "");
    const r = spawnSync(process.execPath, [CLI, "--input", f("input.tsv"), "--capture", f("capture.tsv"),
      "--map", f("map.tsv"), "--tfc", f("tfc.tsv"), "--root", dir, "--base-wt", dir, "--b2", "", "--head", "h",
      "--log", f("log.tsv"), "--started-ms", String(Date.now())], { encoding: "utf8", timeout: 30000, cwd: dir });
    const lines = fs.existsSync(f("log.tsv")) ? fs.readFileSync(f("log.tsv"), "utf8").split("\n").filter((l) => l !== "") : [];
    const body = (rel) => lines.find((l) => /^(COMPARED|NO_COMPARISON)\t/.test(l) && l.split("\t")[1] === rel);
    return { r, lines, body };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const cap = (logdir, side, rel, rc, state) => [side, rel, logdir, "1", rc, rc, "0", "0", "0", state, "0"];
// row(i, rel, runRel, cls, det, old?) — 8 columns, or 11 when old ({ word, cls, det }) is given.
const row = (i, rel, runRel, cls, det, old) => [i, rel, runRel, "", cls, det, 0, "[]"]
  .concat(old ? [old.word, old.cls, old.det] : []);
const bothSides = (rel) => (logs) => [cap(logs, "branch", rel, "1", "FAIL"), cap(logs, "merge-base", rel, "0", "PASS")];

caseBegin("bw-match-becomes-unrecorded", "bin/lib/run-tests-baseline-decide-shadow/main.js");
test("C1: an 11-column row with an old branch word whose compare is match is COMPARED unrecorded with the old reading", () => {
  const plain = run([row(0, OK, OK, "broken", "passes-at-base")], bothSides(OK));
  assert.equal(plain.r.status, 0, `premise run: ${plain.r.stderr}`);
  const pc = plain.body(OK).split("\t");
  assert.equal(pc[6], "match", `premise: without the old word the row matches: ${plain.body(OK)}`);
  const got = run([row(0, OK, OK, "broken", "passes-at-base", W)], bothSides(OK));
  assert.equal(got.r.status, 0, `the CLI does not crash: ${got.r.stderr}`);
  const c = got.body(OK).split("\t");
  assert.equal(c.length, 10, `10 columns: ${got.body(OK)}`);
  assert.deepEqual(c.slice(0, 4), ["COMPARED", OK, W.cls, `${W.det} branch-word=${W.word}`], "live columns are the old reading");
  assert.equal(c[6], "unrecorded", "result is unrecorded");
  assert.deepEqual([c[4], c[5], c[7], c[8], c[9]], [pc[4], pc[5], pc[7], pc[8], pc[9]],
    "decided class/detail, JSON columns and row id stay those of the comparison");
});
caseEnd();

caseBegin("bw-no-comparison-becomes-unrecorded", "bin/lib/run-tests-baseline-decide-shadow/main.js");
test("C2: rows that would be NO_COMPARISON become 10-column COMPARED unrecorded rows", () => {
  const cases = [
    { name: "outside-decide", reason: "outside-decide", cls: "passes-alone-on-branch", det: "exit-1-then-pass",
      caps: bothSides(OK), old: { word: "fails-alone", cls: "", det: "" } },
    { name: "branch result reused from cache (no branch capture row)", reason: "branch-result-reused-from-cache",
      cls: "broken", det: "passes-at-base", caps: () => [], old: W },
    { name: "base reused from the ledger (no merge-base capture row)", reason: "base-result-reused-from-ledger-or-inheritance",
      cls: "broken", det: "passes-at-base", caps: (logs) => [cap(logs, "branch", OK, "1", "FAIL")], old: W },
  ];
  for (const k of cases) {
    const plain = run([row(0, OK, OK, k.cls, k.det)], k.caps);
    assert.equal(plain.body(OK), `NO_COMPARISON\t${OK}\t${k.reason}`, `${k.name}: premise`);
    const got = run([row(0, OK, OK, k.cls, k.det, k.old)], k.caps);
    assert.equal(got.r.status, 0, `${k.name}: the CLI does not crash: ${got.r.stderr}`);
    assert.deepEqual(got.body(OK).split("\t"), ["COMPARED", OK, k.old.cls || "-", `${k.old.det || "-"} branch-word=${k.old.word}`,
      k.cls, k.det, "unrecorded", "null", "null", "-"], `${k.name}: ${got.body(OK)}`);
  }
});
caseEnd();

caseBegin("bw-no-old-word-unchanged", "bin/lib/run-tests-baseline-decide-shadow/main.js");
test("C3: an 11-column row with an empty old word, an 8-column row and a 12-column row are not forced", () => {
  const capsets = [["match", bothSides(OK)], ["cache", () => []]];
  for (const [label, caps] of capsets) {
    const eight = run([row(0, OK, OK, "broken", "passes-at-base")], caps).body(OK);
    const empty = run([row(0, OK, OK, "broken", "passes-at-base", { word: "", cls: "x", det: "y" })], caps).body(OK);
    const twelve = run([row(0, OK, OK, "broken", "passes-at-base", W).concat(["extra"])], caps).body(OK);
    assert.ok(eight && !/\tunrecorded\t/.test(eight), `${label}: the 8-column row is not unrecorded: ${eight}`);
    assert.equal(empty, eight, `${label}: 11 columns with an empty old word equal the 8-column row`);
    assert.equal(twelve, eight, `${label}: a 12-column row carries no old word`);
  }
});
caseEnd();

caseBegin("bw-summary-counts", "bin/lib/run-tests-baseline-decide-shadow/main.js");
test("C4: SUMMARY and the stdout counts take the forced rows as compared and unrecorded", () => {
  const A = "tests/bin/a.sh"; const B = "tests/bin/b.sh"; const C = "tests/bin/c.sh"; const D = "tests/bin/d.sh";
  const got = run([row(0, A, A, "broken", "passes-at-base", W), row(1, B, B, "broken", "passes-at-base", W),
    row(2, C, C, "broken", "passes-at-base"), row(3, D, D, "broken", "passes-at-base")],
  (logs) => [...bothSides(A)(logs), ...bothSides(C)(logs)]);
  assert.equal(got.r.status, 0, `the CLI does not crash: ${got.r.stderr}`);
  assert.equal(got.r.stdout, "compared=3 unrecorded=2 no_comparison=1\n", "stdout counts");
  const s = got.lines.find((l) => l.startsWith("SUMMARY\t")).split("\t");
  assert.deepEqual(s.slice(1, 7), ["compared=3", "matched=1", "recorded=0", "unrecorded=2", "no_comparison=1", "skipped=-"],
    `SUMMARY: ${s.join("\t")}`);
  assert.match(got.body(D), /^NO_COMPARISON\t.*\tbranch-result-reused-from-cache$/, "the plain cache row stays NO_COMPARISON");
});
caseEnd();
