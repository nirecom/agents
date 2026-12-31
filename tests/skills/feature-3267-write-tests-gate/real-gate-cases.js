"use strict";
// Real-gate cases of ../feature-3267-write-tests-gate.js (No case markers: the entry wraps each exported function
// in caseBegin/caseEnd). The driver and gate.js both run for real here, over stub helpers.
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { isolate, gitInit } = require("../../lib/harness");

// Assumed interface:
//   write-tests-driver.js --at completion --session <sid> (after the test-writer): runs gate.js (found in its own agents tree, which is also
//     AGENTS_MAIN_ROOT here) from the CWD. Gate clean (HIGH_COUNT=0) -> exactly the two RUN lines,
//     `git add tests/` then the write_tests advance. Gate with HIGH -> ACTION=ask_user, the gate's HIGH=
//     lines, no RUN line. Gate blocked or worktree-unresolvable -> ACTION=blocked, no RUN line.
//   gate.js --session <sid> --accept-gap <kind> <row> --reason <text>: appends {v:2, kind, key, path, oid,
//     row, reason} to <control dir of sid>/review-tests-accepted-gaps.jsonl (#3313; the OID reads the git
//     index, so WT is a git repo) and exits 0; no --reason -> exit 2, nothing written. A later gate run
//     prints the matching HIGH as `ADVISORY=<kind> <row>` and leaves it out of HIGH_COUNT.
//   The cases accept a heavy-hard row: it has no tab, so the HIGH= text and the key's row are one string.
const ROOT = path.resolve(__dirname, "..", "..", "..");

// cases({advance}) -> the case functions and cleanup(); advance is the advance command the driver prints.
module.exports = function cases({ advance }) {
  const restore = isolate();
  const { getSessionControlDir } = require(path.join(ROOT, "hooks", "workflow-state", "state-io", "control-dir"));
  const { saveState } = require(path.join(ROOT, "bin", "workflow", "lib", "driver-state"));
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f3267wtg-"));
  const cleanup = () => {
    restore();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* best effort on Windows */ }
  };
  const TREE = path.join(TMP, "tree");
  const WT = path.join(TMP, "wt").replace(/\\/g, "/");
  const LOG = path.join(TMP, "calls.log").replace(/\\/g, "/");
  const SID = "sid-3267-wtgate";
  const NEW_JS = "tests/skills/new-case.js";
  const DRIVER = path.join(TREE, "skills/write-tests/scripts/write-tests-driver.js");
  const GATE = path.join(TREE, "skills/review-tests/scripts/gate.js");
  const HEAVY_HARD = "HEAVY: tests/a.sh tier=HARD basis=median samples=5 median=200 host=h shrinks=no";
  const MARKER_HIGH = `HIGH: ${NEW_JS} (2 paths in // Tests: header, no caseBegin markers) code=MISSING_CASE_MARKERS`;
  const STUBS = {
    session: { rel: "bin/resolve-session-id", out: SID },
    worktree: { rel: "bin/resolve-worktree-path", out: WT },
    staged: { rel: "skills/review-tests/scripts/select-staged-files.sh", out: `src/new.js\n${NEW_JS}\n` },
    append: { rel: "bin/find-tests-for-source.sh", out: "" },
    markers: { rel: "bin/check-case-markers.sh", out: "" },
    heavy: { rel: "skills/review-tests/scripts/check-heavy-tests.sh", out: "" },
    coverage: { rel: "bin/test-language-coverage", out: "src/b.js\tnode\tnode\tok\n" },
  };
  const HEAVY_ONLY = { heavy: HEAVY_HARD + "\n" };

  function buildTree() {
    for (const rel of ["skills/write-tests/scripts", "skills/review-tests/scripts/gate.js",
      "skills/review-tests/scripts/gate", "bin/lib", "bin/workflow/lib", "bin/workflow/next-step", "skills/_shared/test-design/append-vs-new.md"]) {
      fs.cpSync(path.join(ROOT, rel), path.join(TREE, rel), { recursive: true });
    }
    // accepted-gaps.js reaches the control dir through hooks/; link the real tree instead of copying it.
    fs.symlinkSync(path.join(ROOT, "hooks"), path.join(TREE, "hooks"), "junction");
    gitInit(WT);
    fs.mkdirSync(path.join(WT, "tests", "skills"), { recursive: true });
    fs.writeFileSync(path.join(WT, "wt-marker"), "");
    fs.writeFileSync(path.join(WT, NEW_JS), "// Tags: TL2, scope:issue-specific\n");
    fs.writeFileSync(path.join(WT, "tests", "a.sh"), "#!/usr/bin/env bash\necho a\n");
    fs.writeFileSync(path.join(WT, "tests", "z.sh"), "#!/usr/bin/env bash\necho z\n");
    const r = spawnSync("git", ["-C", WT, "add", "-A"], { encoding: "utf8" });
    assert.strictEqual(r.status, 0, `git add: ${r.stderr}`);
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
    const env = Object.assign({}, process.env, { AGENTS_MAIN_ROOT: TREE, GATE_STUB_LOG: LOG });
    delete env.CLAUDE_CODE_SESSION_ID;
    const r = spawnSync(process.execPath, [script, ...args], { cwd: TMP, env, encoding: "utf8", timeout: 60000 });
    return { status: r.status, stdout: String(r.stdout || "").replace(/\r/g, ""), stderr: String(r.stderr || "") };
  }
  function driver() {
    saveState(SID, "write-tests", { phase: "written" });
    return node(DRIVER, ["--at", "completion", "--session", SID]);
  }
  const gate = () => node(GATE, ["--session", SID]);
  const accept = (kind, row, reason) => node(GATE, ["--session", SID, "--accept-gap", kind, row, ...(reason === undefined ? [] : ["--reason", reason])]);
  const unquote = (v) => (v.length >= 2 && v[0] === "'" && v[v.length - 1] === "'" ? v.slice(1, -1) : v);
  const valuesOf = (stdout, key) => stdout.split("\n").filter((l) => l.startsWith(key + "=")).map((l) => unquote(l.slice(key.length + 1)));
  const LEDGER = () => path.join(getSessionControlDir(SID), "review-tests-accepted-gaps.jsonl");
  const clearLedger = () => {
    fs.rmSync(LEDGER(), { force: true });
    fs.rmSync(path.join(getSessionControlDir(SID), "write-tests-accepted-gaps.jsonl"), { force: true });
  };
  // assertBlocked(r): the driver stops with a reason and prints no command.
  function assertBlocked(r) {
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
    assert.deepStrictEqual(valuesOf(r.stdout, "ACTION"), ["blocked"], r.stdout);
    assert.ok(valuesOf(r.stdout, "REASON").some(Boolean), r.stdout);
    for (const key of ["RUN", "RUN_CONTINUE"]) assert.deepStrictEqual(valuesOf(r.stdout, key), [], r.stdout);
  }

  function driverStops() {
    test("a clean gate -> exactly the stage and advance RUN lines", () => {
      clearLedger();
      stub();
      const r = driver();
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.deepStrictEqual(valuesOf(r.stdout, "RUN"), ["git add tests/", advance], r.stdout);
      assert.ok(fs.readFileSync(LOG, "utf8").includes("heavy|"), "the driver ran the gate's checks");
    });
    test("a settled HIGH -> ACTION=ask_user with the gate's HIGH= lines and no RUN line", () => {
      clearLedger();
      stub({ markers: 1 }, Object.assign({ markers: MARKER_HIGH + "\n" }, HEAVY_ONLY));
      const r = driver();
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      assert.deepStrictEqual(valuesOf(r.stdout, "ACTION"), ["ask_user"], r.stdout);
      assert.deepStrictEqual(valuesOf(r.stdout, "HIGH"), ["case-markers " + MARKER_HIGH, "heavy-hard " + HEAVY_HARD], r.stdout);
      assert.deepStrictEqual(valuesOf(r.stdout, "RUN"), [], r.stdout);
    });
    test("a blocked gate (helper failure) -> blocked, no RUN line", () => {
      clearLedger();
      stub({ heavy: 2 });
      assertBlocked(driver());
    });
    test("a worktree-unresolvable gate -> blocked, no RUN line either", () => {
      clearLedger();
      stub({}, { worktree: "" });
      assertBlocked(driver());
    });
  }

  function acceptGap() {
    test("--accept-gap appends kind, key, path, OID, row and reason to the session's accepted-gaps ledger", () => {
      clearLedger();
      stub({}, HEAVY_ONLY);
      const r = accept("heavy-hard", HEAVY_HARD, "measured on a slow host; tracked in #9999");
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      const lines = fs.readFileSync(LEDGER(), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      assert.strictEqual(lines.length, 1);
      const g = lines[0];
      assert.deepStrictEqual([g.v, g.kind, g.path, g.row, g.reason], [2, "heavy-hard", "tests/a.sh", HEAVY_HARD, "measured on a slow host; tracked in #9999"]);
      assert.ok(typeof g.key === "string" && g.key && typeof g.oid === "string" && g.oid, JSON.stringify(g));
    });
    test("--accept-gap without --reason exits 2 and records nothing", () => {
      clearLedger();
      stub({}, HEAVY_ONLY);
      assert.strictEqual(accept("heavy-hard", HEAVY_HARD).status, 2);
      assert.ok(!fs.existsSync(LEDGER()), "no ledger written");
    });
    test("an accepted HIGH moves to ADVISORY and leaves HIGH_COUNT; an unaccepted one stays HIGH", () => {
      clearLedger();
      stub({ markers: 1 }, Object.assign({ markers: MARKER_HIGH + "\n" }, HEAVY_ONLY));
      assert.deepStrictEqual(valuesOf(gate().stdout, "HIGH_COUNT"), ["2"]);
      assert.strictEqual(accept("heavy-hard", HEAVY_HARD, "accepted").status, 0);
      const out = gate().stdout;
      assert.deepStrictEqual(valuesOf(out, "HIGH_COUNT"), ["1"], out);
      assert.deepStrictEqual(valuesOf(out, "HIGH"), ["case-markers " + MARKER_HIGH], out);
      assert.ok(valuesOf(out, "ADVISORY").includes("heavy-hard " + HEAVY_HARD), out);
    });
  }

  function acceptedKey() {
    test("the driver stops on a HIGH, then no longer stops once that key is accepted", () => {
      clearLedger();
      stub({}, HEAVY_ONLY);
      assert.deepStrictEqual(valuesOf(driver().stdout, "RUN"), []);
      assert.strictEqual(accept("heavy-hard", HEAVY_HARD, "accepted").status, 0);
      const r = driver();
      assert.deepStrictEqual(valuesOf(r.stdout, "RUN"), ["git add tests/", advance], r.stdout + r.stderr);
    });
    test("an accepted key does not cover a different row of the same kind", () => {
      clearLedger();
      stub({}, HEAVY_ONLY);
      assert.strictEqual(accept("heavy-hard", HEAVY_HARD.replace("tests/a.sh", "tests/z.sh"), "other file").status, 0);
      const r = driver();
      assert.deepStrictEqual(valuesOf(r.stdout, "RUN"), [], r.stdout);
      assert.deepStrictEqual(valuesOf(r.stdout, "HIGH"), ["heavy-hard " + HEAVY_HARD], r.stdout);
    });
  }

  return { cleanup, driverStops, acceptGap, acceptedKey };
};
