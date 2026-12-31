"use strict";
// Tests: bin/worker-dispatch/capability.js, bin/worker-dispatch/workers/test-runner.js, hooks/lib/worker-dispatch-registry.js
// Tags: TL2, bin, worker-dispatch, test-runner, capability, bounds, scope:issue-specific
// #2687 C5 — test_args carries at most 256 items and a command-line budget B (the registry's
// test_args.maxCommandLineChars; never hard-coded here). An element counts L+1 when it holds no
// blank, tab or '"', else 2L+3 (libuv's worst-case quoting). The real-path case dispatches, with no
// spawn stub, a payload whose upper-bound sum is exactly B and checks that the fixture
// tests/run-all.sh received every element plus the 4 lead args (--deadline <s> --lanes <n>).
// TL3 gap: the measured T behind B is taken once on Windows by tests/feature-1643-worker-dispatch-lib/argv-measure.js.
const { caseBegin, caseEnd, isolate, gitInit } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const restore = isolate();
after(() => restore());

const CHECKOUT = path.resolve(__dirname, "..", "..");
const cap = require(path.join(CHECKOUT, "bin", "worker-dispatch", "capability.js"));
const REG = require(path.join(CHECKOUT, "hooks", "lib", "worker-dispatch-registry.js"));
const SPEC = REG.workers["test-runner"].payloadSpec.test_args;
const B = SPEC.maxCommandLineChars;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "wd-argv-budget-"));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const cost = (s) => (/[ \t"]/.test(s) ? 2 * s.length + 3 : s.length + 1);
const naive = (arr) => arr.reduce((a, s) => a + s.length + 1, 0);

// build(n, k, total, cs) — n elements, the first k quoted ones each costing cs (odd, >= 9), the
// rest plain and sharing what is left, so the upper-bound sum is exactly `total`.
function build(n, k, total, cs) {
  const out = [];
  for (let i = 0; i < k; i += 1) out.push(`q "${'"'.repeat((cs - 3) / 2 - 3)}`);
  const rest = n - k;
  const rem = total - k * cs;
  for (let i = 0; i < rest; i += 1) {
    const c = Math.floor(rem / rest) + (i < rem % rest ? 1 : 0);
    out.push(`t${"a".repeat(c - 2)}`);
  }
  assert.equal(out.reduce((a, s) => a + cost(s), 0), total, "fixture: the built array sums to the requested total");
  return out;
}

function budget() {
  if (!Number.isInteger(B) || B <= 0) {
    assert.fail(`registry test_args.maxCommandLineChars is not declared (got ${String(B)}): budget B not implemented`);
  }
  return B;
}

const check = (arr) => cap.checkField(arr, SPEC, {}, {});
const budgetError = (b) => `exceeds the ${b} character command-line budget`;

caseBegin("ARGV-item-limit-boundary", "bin/worker-dispatch/capability.js");
test("ARGV-item-limit-boundary: 256 items pass, 257 fail with the item limit", () => {
  const ok = check(build(256, 0, 256 * 7, 0));
  assert.equal(ok.error, undefined, `256 items: ${ok.error}`);
  const over = check(build(257, 0, 257 * 7, 0));
  assert.match(String(over.error), /exceeds the 256 item limit/, "257 items");
});
caseEnd();

caseBegin("ARGV-item-error-first", "bin/worker-dispatch/capability.js");
test("ARGV-item-error-first: over both limits, the item limit is reported", () => {
  const b = budget();
  const r = check(build(257, 0, b + 1000, 0));
  assert.match(String(r.error), /exceeds the 256 item limit/, `got ${r.error}`);
});
caseEnd();

caseBegin("ARGV-budget-plain-boundary", "bin/worker-dispatch/capability.js");
test("ARGV-budget-plain-boundary: plain elements (L+1) at exactly B pass, at B+1 fail", () => {
  const b = budget();
  const ok = check(build(200, 0, b, 0));
  assert.equal(ok.error, undefined, `sum B: ${ok.error}`);
  const over = check(build(200, 0, b + 1, 0));
  assert.equal(over.error, budgetError(b), "sum B+1");
});
caseEnd();

caseBegin("ARGV-budget-quoted-boundary", "bin/worker-dispatch/capability.js");
test("ARGV-budget-quoted-boundary: elements with a blank count 2L+3 at the same boundary", () => {
  const b = budget();
  const ok = check(build(200, 50, b, 101));
  assert.equal(ok.error, undefined, `sum B: ${ok.error}`);
  const overArr = build(200, 50, b + 1, 101);
  assert.equal(check(overArr).error, budgetError(b), "sum B+1");
  // Counted L+1 the same array sits well under B, so only the 2L+3 rule rejects it.
  assert.ok(naive(overArr) < b, `L+1 sum ${naive(overArr)} stays under B ${b}`);
});
caseEnd();

function git(dir, ...args) {
  const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
}

caseBegin("ARGV-real-path-worst-quote-at-budget", "bin/worker-dispatch/workers/test-runner.js");
test("ARGV-real-path-worst-quote-at-budget: a dispatch at exactly B runs and run-all gets items+4 args", () => {
  const b = budget();
  // A checkout copy: its tests/run-all.sh (runAllShared for any other repo) records $#.
  const copy = path.join(TMP, "checkout");
  fs.mkdirSync(path.join(copy, "tests"), { recursive: true });
  gitInit(copy);
  for (const d of ["bin", "hooks"]) fs.cpSync(path.join(CHECKOUT, d), path.join(copy, d), { recursive: true });
  const countFile = path.join(TMP, "argc.txt").replace(/\\/g, "/");
  fs.writeFileSync(path.join(copy, "tests", "run-all.sh"), `#!/usr/bin/env bash\nprintf '%s\\n' "$#" > '${countFile}'\nexit 0\n`);
  const target = path.join(TMP, "target");
  fs.mkdirSync(path.join(target, "tests"), { recursive: true });
  gitInit(target);
  fs.writeFileSync(path.join(target, ".agents.json"), `${JSON.stringify({ tests: { dir: "tests", categorization: "flat", testHarness: "off", caseMarker: "off" } })}\n`);
  git(target, "add", "-A");
  git(target, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--no-verify", "-m", "fixture");
  // 199 worst-case quoted elements; one plain element takes the parity and the remainder.
  const items = 200;
  const k = items - 1;
  let cs = Math.floor((b - 2) / k);
  if (cs % 2 === 0) cs -= 1;
  const args = build(items, k, b, cs);
  const pfile = path.join(process.env.WORKFLOW_STATE_DIR, "argv-budget.control", "worker-test-runner.json");
  fs.mkdirSync(path.dirname(pfile), { recursive: true });
  fs.writeFileSync(pfile, JSON.stringify({ cwd: target, timeout_seconds: 60, lanes: 1024, test_args: args }));
  const env = { ...process.env };
  delete env.AGENTS_MAIN_ROOT;
  for (const n of ["TEST_MAX_LANES_PER_HOST", "RUN_ALL_DEADLINE", "RUN_ALL_PROGRESS", "RUN_ALL_REAP"]) delete env[n];
  const r = spawnSync(process.execPath, [path.join(copy, "bin", "worker-dispatch.js"), "test-runner", target, pfile], {
    encoding: "utf8", env, timeout: 120000, windowsHide: true,
  });
  const out = `${r.stdout || ""}${r.stderr || ""}`;
  const m = /^status: '?([a-z-]+)'?\s*$/m.exec(out);
  assert.equal(m && m[1], "pass", `dispatch at exactly B: ${out.slice(0, 800)}`);
  const got = fs.existsSync(countFile) ? fs.readFileSync(countFile, "utf8").trim() : "missing";
  assert.equal(got, String(items + 4), "run-all received every element plus --deadline <s> --lanes <n>");
});
caseEnd();
