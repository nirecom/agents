"use strict";
// Tests: bin/lib/test-host-retired-keys.js
// Tags: TL2, bin, lanes, scope:issue-specific
// #2687 C1-6: the .env helper alone. It prints the name of each retired key that .env or
// .env.local holds (set or empty), one per line, and never a value. AGENTS_MAIN_ROOT points
// at the fixture dir so the user's own .env is never read. The run-all side (warning text,
// sources, nested runs): feature-2687-test-host-retired-keys.sh.
const { caseBegin, caseEnd } = require("../lib/harness");
const { after, test } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const HELPER = path.join(ROOT, "bin", "lib", "test-host-retired-keys.js");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2687-retired-keys-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// --- BEGIN temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration added 2026-12-16 ---
// deletion-condition: the user confirms no .env, .env.local or shell profile on any of their hosts still sets a TEST_MAX_JOBS_* key
const KEYS = ["TEST_MAX_JOBS_PER_HOST", "TEST_MAX_JOBS_PER_RUN", "TEST_MAX_JOBS_MAINTENANCE"];
// --- END temporary: retired TEST_MAX_JOBS_* keys warning, test jobs -> lanes migration ---
const VALUES = ["7391", "7392", "7393"];
const NEW_KEY = "TEST_MAX_LANES_PER_HOST";

let seq = 0;
// fixture({ env, local }) — a dir holding .env / .env.local with these lines (omitted = no file).
function fixture({ env, local } = {}) {
  const dir = path.join(TMP, `d${++seq}`);
  fs.mkdirSync(dir, { recursive: true });
  if (env) fs.writeFileSync(path.join(dir, ".env"), env.join("\n") + "\n");
  if (local) fs.writeFileSync(path.join(dir, ".env.local"), local.join("\n") + "\n");
  return dir;
}

function runHelper(dir) {
  const env = { ...process.env, AGENTS_MAIN_ROOT: dir };
  for (const k of [...KEYS, NEW_KEY, "CLAUDE_PROJECT_DIR", "CLAUDE_CODE_SESSION_ID"]) delete env[k];
  const done = spawnSync(process.execPath, [HELPER, dir], { cwd: TMP, env, encoding: "utf8", timeout: 30000 });
  return { rc: done.status, stdout: done.stdout || "", stderr: done.stderr || "", error: done.error };
}

function show(r) {
  return `rc=${r.rc} stdout=${JSON.stringify(r.stdout)} stderr=${JSON.stringify(r.stderr)} error=${r.error || ""}`;
}

function names(r) {
  return r.stdout.split(/\r?\n/).filter(Boolean).sort();
}

function expectKeys(r, want, label) {
  assert.strictEqual(r.rc, 0, `${label}: ${show(r)}`);
  assert.deepStrictEqual(names(r), [...want].sort(), `${label}: ${show(r)}`);
  for (const v of VALUES) {
    assert.ok(!r.stdout.includes(v) && !r.stderr.includes(v), `${label}: value ${v} leaked: ${show(r)}`);
  }
}

caseBegin("keys with values print their names only", "bin/lib/test-host-retired-keys.js");
test("keys with values print their names only", () => {
  const dir = fixture({ env: KEYS.map((k, i) => `${k}=${VALUES[i]}`) });
  expectKeys(runHelper(dir), KEYS, ".env with values");
});
caseEnd();

caseBegin("empty keys still count", "bin/lib/test-host-retired-keys.js");
test("empty keys still count", () => {
  const dir = fixture({ env: KEYS.map((k) => `${k}=`) });
  expectKeys(runHelper(dir), KEYS, ".env with empty values");
});
caseEnd();

caseBegin("a key in .env.local only is found", "bin/lib/test-host-retired-keys.js");
test("a key in .env.local only is found", () => {
  const dir = fixture({ env: [`${NEW_KEY}=4`], local: [`${KEYS[1]}=${VALUES[1]}`] });
  expectKeys(runHelper(dir), [KEYS[1]], ".env.local only");
});
caseEnd();

caseBegin("a key in both files prints once", "bin/lib/test-host-retired-keys.js");
test("a key in both files prints once", () => {
  const dir = fixture({ env: [`${KEYS[0]}=${VALUES[0]}`], local: [`${KEYS[0]}=${VALUES[1]}`] });
  expectKeys(runHelper(dir), [KEYS[0]], "both files");
});
caseEnd();

caseBegin("no retired key prints nothing and exits 0", "bin/lib/test-host-retired-keys.js");
test("no retired key prints nothing and exits 0", () => {
  for (const [label, opts] of [["new key only", { env: [`${NEW_KEY}=4`] }], ["no .env at all", {}]]) {
    const r = runHelper(fixture(opts));
    assert.strictEqual(r.rc, 0, `${label}: ${show(r)}`);
    assert.strictEqual(r.stdout, "", `${label}: ${show(r)}`);
  }
});
caseEnd();

caseBegin("a commented-out key is not a key", "bin/lib/test-host-retired-keys.js");
test("a commented-out key is not a key", () => {
  // Control: the same file with the line uncommented is found (the case above), so this is the comment's effect.
  const dir = fixture({ env: [`# ${KEYS[2]}=${VALUES[2]}`, `${NEW_KEY}=4`] });
  expectKeys(runHelper(dir), [], "commented key");
});
caseEnd();
