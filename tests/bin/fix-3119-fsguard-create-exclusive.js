#!/usr/bin/env node
"use strict";
// Tests: bin/worker-dispatch/fsguard.js
// Tags: TL1, bin, worker-dispatch, fsguard, exclusive-create, dispatch-outcome, scope:issue-specific
// #3119: createExclusive writes the bytes to a sibling .tmp name and hard-links it onto the
// target, so the outcome name appears only with its whole content, an existing entry is
// never overwritten, and no .tmp name is left behind on any path.
// TL3 gap (what this test does NOT catch):
// - a filesystem without hard links in real use; the link failure here is a stubbed fs.linkSync.

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const restore = isolate();
after(() => restore());

const ROOT = path.resolve(__dirname, "..", "..");
const g = require(path.join(ROOT, "bin", "worker-dispatch", "fsguard.js"));
const TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "f3119fsg-")));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
// fixture() -> a fresh control dir and the test-runner outcome name admitted in it.
function fixture() {
  seq += 1;
  const controlDir = path.join(TMP, `c${seq}`);
  const plansDir = path.join(TMP, `p${seq}`);
  fs.mkdirSync(controlDir);
  fs.mkdirSync(plansDir);
  const outcomeStem = `worker-test-runner-${seq}`;
  const ctx = { controlDir, plansDir, logDir: null, outcomeStem };
  return { controlDir, ctx, own: path.join(controlDir, `${outcomeStem}.outcome.json`) };
}
const tmpLeft = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".tmp"));

// Runs fn with fs[name] replaced; the real function is always put back.
function withStub(name, stub, fn) {
  const real = fs[name];
  fs[name] = stub(real);
  try { return fn(); } finally { fs[name] = real; }
}

caseBegin("publish-name-appears-only-complete", "bin/worker-dispatch/fsguard.js");
test("the target is absent while the bytes are written, then appears complete with no .tmp left", () => {
  const f = fixture();
  let during = "not-called";
  withStub("writeFileSync", (real) => (file, data, opts) => {
    real(file, String(data).slice(0, 3), opts);
    during = fs.existsSync(f.own) ? "visible" : "absent";
    real(file, String(data).slice(3), { flag: "a" });
  }, () => g.createExclusive("test-runner", f.own, "complete-record", f.ctx));
  assert.equal(during, "absent", "the target name is not visible mid-write");
  assert.equal(fs.readFileSync(f.own, "utf8"), "complete-record");
  assert.deepEqual(tmpLeft(f.controlDir), []);
});
caseEnd();

caseBegin("interrupted-write-publishes-nothing", "bin/worker-dispatch/fsguard.js");
test("a write that throws midway publishes nothing and leaves no .tmp", () => {
  const f = fixture();
  withStub("writeFileSync", (real) => (file, data, opts) => {
    real(file, String(data).slice(0, 3), opts);
    throw new Error("disk full");
  }, () => assert.throws(() => g.createExclusive("test-runner", f.own, "complete-record", f.ctx), /disk full/));
  assert.equal(fs.existsSync(f.own), false);
  assert.deepEqual(tmpLeft(f.controlDir), []);
});
caseEnd();

caseBegin("existing-target-refused-unchanged", "bin/worker-dispatch/fsguard.js");
test("an existing target is refused, keeps its content, and no .tmp remains", () => {
  const f = fixture();
  g.createExclusive("test-runner", f.own, "first", f.ctx);
  assert.throws(() => g.createExclusive("test-runner", f.own, "second", f.ctx), (e) => e.code === "EEXIST");
  assert.equal(fs.readFileSync(f.own, "utf8"), "first");
  assert.deepEqual(tmpLeft(f.controlDir), []);
});
caseEnd();

caseBegin("link-failure-leaves-nothing", "bin/worker-dispatch/fsguard.js");
test("a failing hard link throws and leaves neither the target nor a .tmp", () => {
  const f = fixture();
  withStub("linkSync", () => () => {
    const e = new Error("operation not permitted, link");
    e.code = "EPERM";
    throw e;
  }, () => assert.throws(() => g.createExclusive("test-runner", f.own, "record", f.ctx), (e) => e.code === "EPERM"));
  assert.equal(fs.existsSync(f.own), false);
  assert.deepEqual(tmpLeft(f.controlDir), []);
});
caseEnd();

caseBegin("non-outcome-name-refused", "bin/worker-dispatch/fsguard.js");
test("a target other than the admitted outcome name is refused and nothing is created", () => {
  const f = fixture();
  const others = [
    path.join(f.controlDir, `${f.ctx.outcomeStem}.dispatched`),
    path.join(f.controlDir, "worker-test-runner-999.outcome.json"),
    path.join(TMP, `${f.ctx.outcomeStem}.outcome.json`),
  ];
  for (const target of others) {
    assert.throws(() => g.createExclusive("test-runner", target, "x", f.ctx), /outside every declared write scope/, target);
    assert.equal(fs.existsSync(target), false, target);
  }
  assert.deepEqual(fs.readdirSync(f.controlDir), []);
  assert.deepEqual(tmpLeft(TMP), []);
});
caseEnd();
