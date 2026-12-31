"use strict";
// tests/skills/feature-3313-accepted-gap-key.js
// Tests: skills/review-tests/scripts/gate.js, skills/review-tests/scripts/gate/accepted-gaps.js, hooks/workflow-state/state-io/review-tests-accepted-gaps.js
// Tags: TL2, review-tests, write-tests, accepted-gap, gate, snapshot, content-oid, heavy-test, case-markers, coverage, scope:issue-specific, issue-3313
// #3313: an accepted gate HIGH is keyed by kind + path (+ code=) without the volatile fields, and is bound to
// the content OID (working tree and index) of its path; the CLI gate keeps a snapshot of its remaining HIGH rows.
// TL3 gap (what this test does NOT catch):
// - a live session answering the ask dialog and running the accept command
// - a forked RT-0 whose CLAUDE_CODE_SESSION_ID differs from the main session's (detail D5)
// Mitigation: the gate runs for real over stub helpers in a git-init'ed worktree; only the dialog is not exercised.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

// Assumed interface (detail D1-D4):
//   ledger <control dir>/review-tests-accepted-gaps.jsonl; snapshot <control dir>/review-tests-gate-high.json,
//   {v:1, root, at, rows:[{kind,key,path,scope,oid,row}]}, replaced by every CLI gate run (rows [] on a halt
//   or worktree-unresolvable run); the gate() call of the write-tests driver writes none.
//   gate.js --accept-gap <kind> <row> --reason <t> exits 1 and writes nothing when the row has no key or OID.
//   A later gate run demotes a HIGH to ADVISORY only when its key and its path's content OID both match.
const ROOT = path.resolve(__dirname, "..", "..");
const restore = isolate();
const { getSessionControlDir } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir"));
const { saveState } = require(path.join(ROOT, "bin", "workflow", "lib", "driver-state"));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3313gk-"));
after(() => {
  restore();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort on Windows */ }
});
const TREE = path.join(TMP, "tree");
const WT = path.join(TMP, "wt").replace(/\\/g, "/");
const NOGIT = path.join(TMP, "nogit").replace(/\\/g, "/");
const LOG = path.join(TMP, "calls.log").replace(/\\/g, "/");
const SID = "sid-3313-gapkey";
const NEW_JS = "tests/skills/new-case.js";
const DRIVER = path.join(TREE, "skills/write-tests/scripts/write-tests-driver.js");
const GATE = path.join(TREE, "skills/review-tests/scripts/gate.js");
const flat = (row) => row.replace(/\t/g, " | ");
const HEAVY = (samples, median, p = "tests/a.sh") => `HEAVY: ${p} tier=HARD basis=median samples=${samples} median=${median} host=h shrinks=no`;
const APPEND = (lines, secs) => [NEW_JS, "append", "same-subject", "tests/skills/old.js", String(lines), "tests/skills/old.js",
  "tests/skills/old.js", "-", "node", "-", `tests/skills/old.js:WARN:median:${secs}`].join("\t");
const MARKER = (n) => `HIGH: ${NEW_JS} (${n} paths in // Tests: header, no caseBegin markers) code=MISSING_CASE_MARKERS`;
const COVER = (covered, src = "src/b.py", lang = "python", st = "uncovered-language") => [src, lang, covered, st].join("\t");
// Every column after the query changed at once; viable keeps a same-language candidate with a known tier.
const APPEND_ALL = [NEW_JS, "new", "other-subject", "tests/skills/old2.js", "80", "tests/skills/old.js,tests/skills/old2.js",
  "tests/skills/old2.js", "tests/skills/x.js", "node,bash", "shape-b", "tests/skills/old2.js:WARN:p90:7"].join("\t");
const DUP_JS = "tests/skills/dup-case.js";
const DUP = (lines, secs) => [DUP_JS, "new", "no-candidate", "-", String(lines), "-", "-", "-", "node", "-", `-:${secs}`].join("\t");
const MARKER_LINE = (n) => `HIGH: ${NEW_JS} line ${n}: caseBegin while a case is still open (depth) code=MALFORMED_CASE_MARKER`;
const STUBS = {
  session: { rel: "bin/resolve-session-id", out: SID },
  worktree: { rel: "bin/resolve-worktree-path", out: WT },
  staged: { rel: "skills/review-tests/scripts/select-staged-files.sh", out: `src/b.py\n${NEW_JS}\n` },
  append: { rel: "bin/find-tests-for-source.sh", out: "" },
  markers: { rel: "bin/check-case-markers.sh", out: "" },
  heavy: { rel: "skills/review-tests/scripts/check-heavy-tests.sh", out: "" },
  coverage: { rel: "bin/test-language-coverage", out: "src/b.py\tpython\tpython\tok\n" },
};
const WT_FILES = {
  "wt-marker": "",
  "tests/a.sh": "#!/usr/bin/env bash\necho a\n",
  "tests/a/child.sh": "echo child\n",
  "tests/z.sh": "#!/usr/bin/env bash\necho z\n",
  [NEW_JS]: "// Tags: TL2, scope:issue-specific\n",
  [DUP_JS]: "// Tags: TL2, scope:issue-specific, dup-group-keep:distinct-layer\n",
  "src/b.py": "print('b')\n",
};

function git(dir, ...a) {
  const r = spawnSync("git", ["-C", dir, ...a], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
}
const write = (dir, rel, body) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), body);
};
function buildTree() {
  for (const rel of ["skills/write-tests/scripts", "skills/review-tests/scripts/gate.js",
    "skills/review-tests/scripts/gate", "bin/lib", "bin/workflow/lib","skills/_shared/test-design/append-vs-new.md"]) {
    fs.cpSync(path.join(ROOT, rel), path.join(TREE, rel), { recursive: true });
  }
  // The store module lives under hooks/; link the real tree instead of copying it.
  fs.symlinkSync(path.join(ROOT, "hooks"), path.join(TREE, "hooks"), "junction");
  for (const [rel, body] of Object.entries(WT_FILES)) write(NOGIT, rel, body);
}
// freshWt() — a new git repo at WT holding WT_FILES, all staged (index == working tree).
function freshWt() {
  fs.rmSync(WT, { recursive: true, force: true });
  gitInit(WT);
  for (const [rel, body] of Object.entries(WT_FILES)) write(WT, rel, body);
  git(WT, "add", "-A");
}
// stub(codes, outs) -> rewrites every helper stub; codes / outs override a stub's exit code / stdout.
function stub(codes = {}, outs = {}) {
  if (!fs.existsSync(TREE)) buildTree();
  for (const [name, s] of Object.entries(STUBS)) {
    const file = path.join(TREE, s.rel);
    fs.writeFileSync(file + ".out", outs[name] ?? s.out);
    fs.writeFileSync(file, name === "coverage"
      ? `const fs = require("node:fs");\nprocess.stdout.write(fs.readFileSync(__filename + ".out", "utf8"));\nprocess.exitCode = ${codes[name] || 0};\n`
      : `#!/usr/bin/env bash\nprintf '%s|%s\\n' ${name} "$*" >>"$GATE_STUB_LOG"\ncat "$0.out"\nexit ${codes[name] || 0}\n`);
  }
  fs.writeFileSync(LOG, "");
}
function node(script, args) {
  const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: TREE, GATE_STUB_LOG: LOG, GIT_CEILING_DIRECTORIES: TMP });
  delete env.CLAUDE_CODE_SESSION_ID;
  const r = spawnSync(process.execPath, [script, ...args], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
  return { status: r.status, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
}
function driver() {
  saveState(SID, "write-tests", { phase: "written" });
  return node(DRIVER, ["--at", "completion", "--session", SID]);
}
const gate = () => node(GATE, ["--session", SID]).stdout;
const accept = (kind, row) => node(GATE, ["--session", SID, "--accept-gap", kind, row, "--reason", "accepted in the #3313 test"]);
const unquote = (v) => (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'" ? v.slice(1, -1) : v);
const valuesOf = (stdout, key) => stdout.split("\n").filter((l) => l.startsWith(key + "=")).map((l) => unquote(l.slice(key.length + 1)));
const LEDGER = () => path.join(getSessionControlDir(SID), "review-tests-accepted-gaps.jsonl");
const OLD_LEDGER = () => path.join(getSessionControlDir(SID), "write-tests-accepted-gaps.jsonl");
const SNAPSHOT = () => path.join(getSessionControlDir(SID), "review-tests-gate-high.json");
const readSnapshot = () => JSON.parse(fs.readFileSync(SNAPSHOT(), "utf8"));

// reset(outs, codes) — no ledger (new or old name), no snapshot, a fresh worktree, the stubs printing outs.
function reset(outs = {}, codes = {}) {
  fs.rmSync(LEDGER(), { force: true });
  fs.rmSync(OLD_LEDGER(), { force: true });
  fs.rmSync(SNAPSHOT(), { force: true });
  freshWt();
  stub(codes, outs);
}
function acceptOk(kind, row) {
  const r = accept(kind, flat(row));
  assert.strictEqual(r.status, 0, `accept ${kind}: ${r.stdout}${r.stderr}`);
}
function expectDemoted(out, kind, row) {
  assert.deepStrictEqual(valuesOf(out, "HIGH_COUNT"), ["0"], out);
  assert.ok(valuesOf(out, "ADVISORY").includes(kind + " " + flat(row)), out);
}
function expectHigh(out, kind, row) {
  assert.ok(valuesOf(out, "HIGH").includes(kind + " " + flat(row)), out);
  assert.ok(!valuesOf(out, "ADVISORY").includes(kind + " " + flat(row)), out);
}
function expectNothingRecorded(r, label) {
  assert.strictEqual(r.status, 1, `${label}: ${r.stdout}${r.stderr}`);
  assert.ok(!fs.existsSync(LEDGER()), `${label}: no ledger written`);
}

caseBegin("volatile-fields-keep-demoting", "skills/review-tests/scripts/gate/accepted-gaps.js");
const KINDS = [
  ["heavy-hard", "heavy", HEAVY(5, 200), HEAVY(9, 260), {}],
  ["missed-append-target", "append", APPEND(120, 3), APPEND(150, 5), {}],
  ["case-markers", "markers", MARKER(2), MARKER(3), { markers: 1 }],
  ["coverage-uncovered-language", "coverage", COVER("node"), COVER("bash"), {}],
  ["heavy-hard", "heavy", HEAVY(5, 200), "HEAVY: tests/a.sh tier=HARD basis=p90 samples=5 median=200 host=h2 shrinks=no", {}, "basis, host"],
  ["missed-append-target", "append", APPEND(120, 3), APPEND_ALL, {}, "every column after the query"],
  ["unvalidated-dup-group-keep", "append", DUP(120, 3), DUP(150, 5), {}],
  ["case-markers", "markers", MARKER_LINE(12), MARKER_LINE(30), { markers: 1 }, "line number"],
  ["coverage-uncovered-language", "coverage", COVER("node"), COVER("node", "src/b.py", "python3"), {}, "language"],
  ["coverage-unsupported", "coverage", COVER("-", "src/b.py", "cobol", "unsupported"), COVER("node", "src/b.py", "cobol85", "unsupported"), {}],
];
for (const [kind, helper, before, changed, codes, label] of KINDS) {
  test(`${kind}${label ? ` (${label})` : ""}: the accepted row stays ADVISORY when only its volatile fields change`, () => {
    reset({ [helper]: before + "\n" }, codes);
    expectHigh(gate(), kind, before);
    acceptOk(kind, before);
    stub(codes, { [helper]: changed + "\n" });
    expectDemoted(gate(), kind, changed);
  });
}
test("case-markers: another code= on the same path is a different key and stays HIGH", () => {
  reset({ markers: MARKER_LINE(12) + "\n" }, { markers: 1 });
  acceptOk("case-markers", MARKER_LINE(12));
  stub({ markers: 1 }, { markers: MARKER(2) + "\n" });
  expectHigh(gate(), "case-markers", MARKER(2));
});
caseEnd();

caseBegin("changed-content-stops-demotion", "hooks/workflow-state/state-io/review-tests-accepted-gaps.js");
test("a changed working tree of the accepted file stops the demotion; restoring the bytes demotes again", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  acceptOk("heavy-hard", HEAVY(5, 200));
  expectDemoted(gate(), "heavy-hard", HEAVY(5, 200));
  write(WT, "tests/a.sh", "#!/usr/bin/env bash\necho a changed\n");
  expectHigh(gate(), "heavy-hard", HEAVY(5, 200));
  write(WT, "tests/a.sh", WT_FILES["tests/a.sh"]);
  expectDemoted(gate(), "heavy-hard", HEAVY(5, 200));
});
test("a changed index alone (other content staged, working tree restored) stops the demotion", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  acceptOk("heavy-hard", HEAVY(5, 200));
  write(WT, "tests/a.sh", "#!/usr/bin/env bash\necho staged other\n");
  git(WT, "add", "--", "tests/a.sh");
  write(WT, "tests/a.sh", WT_FILES["tests/a.sh"]);
  expectHigh(gate(), "heavy-hard", HEAVY(5, 200));
});
test("a changed child file under the heavy dispatcher's <stem>/ stops the demotion", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  acceptOk("heavy-hard", HEAVY(5, 200));
  write(WT, "tests/a/child.sh", "echo child changed\n");
  expectHigh(gate(), "heavy-hard", HEAVY(5, 200));
});
caseEnd();

caseBegin("coverage-source-oid", "skills/review-tests/scripts/gate/accepted-gaps.js");
test("a changed coverage source file stops the demotion", () => {
  reset({ coverage: COVER("node") + "\n" });
  acceptOk("coverage-uncovered-language", COVER("node"));
  write(WT, "src/b.py", "print('b changed')\n");
  expectHigh(gate(), "coverage-uncovered-language", COVER("node"));
});
test("an untracked coverage source keeps demoting while unchanged and stops once it is git-added", () => {
  const row = COVER("node", "src/u.py");
  reset({ coverage: row + "\n" });
  write(WT, "src/u.py", "print('u')\n");
  acceptOk("coverage-uncovered-language", row);
  expectDemoted(gate(), "coverage-uncovered-language", row);
  expectDemoted(gate(), "coverage-uncovered-language", row);
  git(WT, "add", "--", "src/u.py");
  expectHigh(gate(), "coverage-uncovered-language", row);
});
caseEnd();

caseBegin("legacy-ledger-row-demotes-nothing", "skills/review-tests/scripts/gate/accepted-gaps.js");
test("a legacy {kind,row,reason} row, in the new or the old ledger file, demotes nothing", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  const legacy = JSON.stringify({ kind: "heavy-hard", row: HEAVY(5, 200), reason: "legacy" }) + "\n";
  fs.mkdirSync(path.dirname(LEDGER()), { recursive: true });
  fs.writeFileSync(LEDGER(), legacy);
  fs.writeFileSync(OLD_LEDGER(), legacy);
  const out = gate();
  expectHigh(out, "heavy-hard", HEAVY(5, 200));
  assert.deepStrictEqual(valuesOf(out, "HIGH_COUNT"), ["1"], out);
});
caseEnd();

caseBegin("conflicted-path-has-no-oid", "hooks/workflow-state/state-io/review-tests-accepted-gaps.js");
// conflict(rel) — a real merge conflict on rel in WT: the index holds stages 1-3 and no stage 0.
function conflict(rel) {
  const as = ["-c", "user.email=t@example.invalid", "-c", "user.name=T"];
  const commit = (body) => { write(WT, rel, body); git(WT, "add", "--", rel); git(WT, ...as, "commit", "-qm", "c"); };
  git(WT, ...as, "commit", "-qm", "base");
  git(WT, "checkout", "-q", "-b", "theirs");
  commit("echo theirs\n");
  git(WT, "checkout", "-q", "-");
  commit("echo ours\n");
  const merge = spawnSync("git", ["-C", WT, ...as, "merge", "theirs"], { encoding: "utf8" });
  assert.strictEqual(merge.status, 1, `merge conflicts: ${merge.stdout}${merge.stderr}`);
  const unmerged = spawnSync("git", ["-C", WT, "ls-files", "-u", "--", rel], { encoding: "utf8" });
  assert.ok(unmerged.stdout.includes(rel), `${rel} has non stage-0 entries`);
}
test("--accept-gap for a path in a merge conflict -> exit 1, nothing written, the row stays HIGH", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  conflict("tests/a.sh");
  expectNothingRecorded(accept("heavy-hard", HEAVY(5, 200)), "conflicted");
  expectHigh(gate(), "heavy-hard", HEAVY(5, 200));
});
caseEnd();

caseBegin("accept-gap-refuses-unverifiable", "skills/review-tests/scripts/gate.js");
test("--accept-gap with a row no key can be derived from -> exit 1, nothing written", () => {
  reset();
  expectNothingRecorded(accept("heavy-hard", "not a gate row at all"), "unparsable");
});
test("--accept-gap for a path that does not exist in the worktree -> exit 1, nothing written", () => {
  reset();
  expectNothingRecorded(accept("heavy-hard", HEAVY(5, 200, "tests/missing.sh")), "missing file");
});
test("--accept-gap when the resolved worktree is not a git repo -> exit 1, nothing written", () => {
  reset({ worktree: NOGIT });
  assert.ok(fs.existsSync(path.join(NOGIT, "tests/a.sh")), "the file itself exists; only git is missing");
  expectNothingRecorded(accept("heavy-hard", HEAVY(5, 200)), "not a git repo");
});
caseEnd();

caseBegin("cli-gate-writes-snapshot", "skills/review-tests/scripts/gate.js");
test("the CLI gate snapshots the HIGH rows left after demotion, without rows that have no OID", () => {
  reset({ heavy: [HEAVY(5, 200), HEAVY(5, 200, "tests/missing.sh")].join("\n") + "\n", markers: MARKER(2) + "\n" }, { markers: 1 });
  const out = gate();
  assert.deepStrictEqual(valuesOf(out, "HIGH_COUNT"), ["3"], out);
  const snap = readSnapshot();
  assert.strictEqual(snap.v, 1, JSON.stringify(snap));
  assert.deepStrictEqual(snap.rows.map((r) => r.kind).sort(), ["case-markers", "heavy-hard"], JSON.stringify(snap));
  for (const r of snap.rows) {
    assert.ok(typeof r.key === "string" && r.key && typeof r.oid === "string" && r.oid, JSON.stringify(r));
  }
  assert.deepStrictEqual(snap.rows.find((r) => r.kind === "heavy-hard").row, HEAVY(5, 200), JSON.stringify(snap));
  acceptOk("heavy-hard", HEAVY(5, 200));
  gate();
  assert.deepStrictEqual(readSnapshot().rows.map((r) => r.kind), ["case-markers"], "the accepted row left the snapshot");
});
test("the gate run of the write-tests driver writes no snapshot", () => {
  reset({ heavy: HEAVY(5, 200) + "\n" });
  const r = driver();
  assert.deepStrictEqual(valuesOf(r.stdout, "ACTION"), ["ask_user"], r.stdout + r.stderr);
  assert.ok(!fs.existsSync(SNAPSHOT()), "no snapshot from the write-tests path");
});
caseEnd();

caseBegin("halted-cli-run-empties-snapshot", "skills/review-tests/scripts/gate.js");
test("a halted or worktree-unresolvable CLI run replaces the snapshot with empty rows", () => {
  for (const [label, codes, outs] of [["halt", { heavy: 2 }, {}], ["unresolved", {}, { worktree: "" }]]) {
    reset({ heavy: HEAVY(5, 200) + "\n" });
    gate();
    assert.strictEqual(readSnapshot().rows.length, 1, `${label}: the first run snapshots the HIGH row`);
    stub(codes, Object.assign({ heavy: HEAVY(5, 200) + "\n" }, outs));
    gate();
    assert.deepStrictEqual(readSnapshot().rows, [], `${label}: the stale rows are gone`);
  }
});
caseEnd();
caseBegin("two-scopes-on-one-path", "skills/review-tests/scripts/gate/accepted-gaps.js");
test("a file gap and a file+stem gap on one path are both demoted once both are accepted", () => {
  const marker = MARKER(2).replace(NEW_JS, "tests/a.sh");
  reset({ heavy: HEAVY(5, 200) + "\n", markers: marker + "\n" }, { markers: 1 });
  gate();
  assert.strictEqual(new Set(readSnapshot().rows.map((r) => r.oid)).size, 2, "one OID per scope");
  acceptOk("heavy-hard", HEAVY(5, 200));
  acceptOk("case-markers", marker);
  expectDemoted(gate(), "heavy-hard", HEAVY(5, 200));
  expectDemoted(gate(), "case-markers", marker);
});
caseEnd();
