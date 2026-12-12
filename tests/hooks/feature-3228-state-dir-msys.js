"use strict";
// Tests: hooks/lib/jsonl-rotating-log.js, hooks/lib/jev/state-paths.js
// Tags: TL2, scope:issue-specific, issue-3228, msys-path, agents-state-dir, jev, job-log
// #3228 p3-12: an MSYS-form AGENTS_STATE_DIR (/c/Users/...) reaches the two state-dir resolvers as a drive path on
// win32: resolveLogDir() -> <drive-form stateDir>/logs, and the Jev state dir jevStateDir() -> <drive-form stateDir>/jev.
// Off win32 the MSYS cases skip (the form is a plain POSIX path there); the native-form and unset cases run everywhere.
// TL3 gap: a Task Scheduler run whose bash exports the MSYS form is not exercised; the unit pins the resolver contract.

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { resolveLogDir } = require("../../hooks/lib/jsonl-rotating-log");
const { jevStateDir } = require("../../hooks/lib/jev/state-paths");
const { toWindowsPath } = require("../../hooks/lib/branch-diff");

const restore = isolate();
const SAVED = process.env.AGENTS_STATE_DIR;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "state-dir-msys-"));
after(() => {
  if (SAVED === undefined) delete process.env.AGENTS_STATE_DIR;
  else process.env.AGENTS_STATE_DIR = SAVED;
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

const WIN = process.platform === "win32";
const MSYS_OPTS = WIN ? {} : { skip: "win32 only: the MSYS /c/... form is a POSIX path elsewhere" };
// msysOf("C:\\a\\b") -> "/c/a/b".
const msysOf = (p) => `/${p[0].toLowerCase()}${p.slice(2).replace(/\\/g, "/")}`;
const setState = (v) => { if (v === undefined) delete process.env.AGENTS_STATE_DIR; else process.env.AGENTS_STATE_DIR = v; };

// resolverCases(name, resolve, leaf) — the same four cases for each resolver (CPR-ORTH).
function resolverCases(name, resolve, leaf) {
  test(`3228 p3-12 ${name}: an MSYS /c/... AGENTS_STATE_DIR resolves to path.join(toWindowsPath(stateDir), "${leaf}") on win32`, MSYS_OPTS, () => {
    const msys = msysOf(TMP);
    setState(msys);
    const want = path.join(toWindowsPath(msys), leaf);
    assert.strictEqual(resolve(), want);
    assert.strictEqual(want.toLowerCase(), path.join(TMP, leaf).toLowerCase(), "toWindowsPath does not map the fixture back to its drive path");
    assert.ok(/^[A-Za-z]:\\/.test(resolve()), `not a drive path: ${resolve()}`);
  });
  test(`3228 p3-12 ${name}: the resolved MSYS dir is usable by fs (mkdir + write lands in the fixture state dir)`, MSYS_OPTS, () => {
    setState(msysOf(TMP));
    const dir = resolve();
    // Refuse before writing: an unconverted \c\... dir would be created on the current drive, outside the fixture.
    assert.ok(path.resolve(dir).toLowerCase().startsWith(TMP.toLowerCase()), `the resolved dir is outside the fixture: ${dir}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "probe.txt"), "x");
    assert.ok(fs.existsSync(path.join(TMP, leaf, "probe.txt")), `the write did not land under the fixture state dir: ${dir}`);
  });
  test(`3228 p3-12 ${name}: a native AGENTS_STATE_DIR is returned joined, unchanged (idempotent on repeat calls)`, () => {
    setState(TMP);
    const want = path.join(TMP, leaf);
    assert.strictEqual(resolve(), want);
    assert.strictEqual(resolve(), want);
  });
  test(`3228 p3-12 ${name}: unset or empty AGENTS_STATE_DIR falls back to ~/.agents/${leaf}`, () => {
    const want = path.join(os.homedir(), ".agents", leaf);
    setState(undefined);
    assert.strictEqual(resolve(), want);
    setState("");
    assert.strictEqual(resolve(), want);
  });
}

caseBegin("resolve-log-dir-msys-state-dir", "hooks/lib/jsonl-rotating-log.js");
resolverCases("resolveLogDir", () => resolveLogDir(), "logs");
test("3228 p3-12 resolveLogDir: an explicit opts.logDir wins over any AGENTS_STATE_DIR", () => {
  setState(WIN ? msysOf(TMP) : TMP);
  const own = path.join(TMP, "own-logs");
  assert.strictEqual(resolveLogDir({ logDir: own }), own);
});
caseEnd();

caseBegin("jev-state-dir-msys-state-dir", "hooks/lib/jev/state-paths.js");
resolverCases("jevStateDir", () => jevStateDir(), "jev");
caseEnd();
