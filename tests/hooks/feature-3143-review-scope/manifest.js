"use strict";
// What the manifest holds and how the detail-plan hash moves it.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const { ROOT, ev, HEX16, T1, IMPL_ONLY, detailPath, fresh, gate, runCli } = require("./fixture");
const { decideReviewScope } = require(path.join(ROOT, "hooks", "workflow-gate", "review-scope-delta.js"));
const { seedManifest } = require(path.join(ROOT, "tests", "lib", "review-scope-fixture.js"));

const implOnlyChange = ({ test, fixture }) => {
  test("the manifest holds staged tests only and detail none when the detail step is pending", () => {
    const fx = fixture(T1);
    const m = fx.manifest();
    assert.strictEqual(m.ok, true, JSON.stringify(m));
    assert.deepStrictEqual(Object.keys(m.files), ["tests/a.sh"], "impl paths leave the manifest");
    assert.strictEqual(m.detail, "none");
  });
  test("an impl-only change after the record stays fresh; a test change goes stale", () => {
    const fx = fixture(T1);
    const rec = fx.record();
    fx.change("hooks/impl.js", "2;\n");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: true, reason: "match" });
    fx.change("tests/a.sh", "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho changed\n");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
  });
};

const detailHash = ({ test, fixture }) => {
  test("a skipped detail step gives detail none with no error", () => {
    const fx = fixture(T1, { detail: "skipped" });
    const m = fx.manifest();
    assert.strictEqual(m.ok, true, JSON.stringify(m));
    assert.strictEqual(m.detail, "none");
  });
  test("a complete detail step gives a 16-hex hash that moves with the plan text", () => {
    const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const m1 = fx.manifest();
    assert.strictEqual(m1.ok, true, JSON.stringify(m1));
    assert.match(m1.detail, HEX16);
    fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
    const m2 = fx.manifest();
    assert.match(m2.detail, HEX16);
    assert.notStrictEqual(m2.detail, m1.detail);
  });
  test("a changed detail of a complete step is stale, and decideReviewScope says unchanged / no-change (#2929)", () => {
    const fx = fixture(T1, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const rec = fx.record();
    fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
    assert.deepStrictEqual(fresh(fx, rec), { fresh: false, reason: "stale" });
    const r = decideReviewScope(rec, fx.manifest());
    assert.strictEqual(r.scope, "unchanged", JSON.stringify(r));
    assert.strictEqual(r.reason, "no-change");
  });
  test("C3: with 0 test files a detail change still moves the (non-null) fingerprint", () => {
    const fx = fixture(IMPL_ONLY, { detail: "complete", detailBody: "# Detail\nv1\n" });
    const before = fx.current();
    assert.strictEqual(before.ok, true, JSON.stringify(before));
    assert.strictEqual(before.testCount, 0);
    assert.match(String(before.fingerprint), HEX16, "files empty but detail set -> fingerprint not null");
    fs.writeFileSync(detailPath(fx.sid), "# Detail\nv2\n");
    const afterFp = fx.current().fingerprint;
    assert.match(String(afterFp), HEX16);
    assert.notStrictEqual(afterFp, before.fingerprint);
  });
  test("the fingerprint is null only for empty files with detail none", () => {
    const fx = fixture(IMPL_ONLY);
    const c = fx.current();
    assert.strictEqual(c.ok, true, JSON.stringify(c));
    assert.strictEqual(c.fingerprint, null);
  });
};

const detailUnreadable = ({ test, fixture }) => {
  test("a complete detail step with an absent or unreadable plan blocks with fingerprint-unavailable", () => {
    const absent = fixture(T1, { detail: "complete" });
    const dir = fixture(T1, { detail: "complete" });
    fs.mkdirSync(detailPath(dir.sid), { recursive: true });
    for (const [label, fx] of [["absent", absent], ["directory", dir]]) {
      assert.deepStrictEqual(fx.manifest(), { ok: false, error: "detail-unreadable" }, label);
      assert.strictEqual(fx.current().ok, false, label);
      assert.deepStrictEqual(gate(fx, seedManifest({})), { action: "block", reason: "fingerprint-unavailable" }, label);
    }
  });
  test("no sessionId is detail-unreadable", () => {
    const fx = fixture(T1);
    assert.deepStrictEqual(ev.computeReviewScopeManifest(fx.repo), { ok: false, error: "detail-unreadable" });
  });
};

const v1Record = ({ test, fixture }) => {
  test("a v1 record reads as missing and blocks with fingerprint-missing", () => {
    const fx = fixture(T1);
    const v1 = { v: 1, files: fx.manifest().files };
    assert.deepStrictEqual(fresh(fx, v1), { fresh: false, reason: "missing" });
    assert.deepStrictEqual(gate(fx, v1), { action: "block", reason: "fingerprint-missing" });
  });
};

// #2929: select-review-scope no longer writes the unreviewed marker (the assemble's exit 21 writes
// over-limit:<scope>); the manifest and current fingerprints still agree.
const selectFingerprint = ({ test, fixture }) => {
  test("C4: select-review-scope writes no unreviewed marker; the manifest fingerprint is the current one", () => {
    for (const opts of [{}, { detail: "complete", detailBody: "# Detail\nv1\n" }]) {
      const fx = fixture(T1, opts);
      const res = runCli(fx);
      assert.strictEqual(res.status, 0, res.stderr);
      assert.ok(/^REASON=no-record$/m.test(res.stdout), res.stdout);
      const marker = path.join(process.env.WORKFLOW_STATE_DIR, `${fx.sid}.control`, "test-review-unreviewed.txt");
      assert.strictEqual(fs.existsSync(marker), false, `no marker: ${JSON.stringify(opts)}`);
      const m = fx.manifest();
      assert.strictEqual(ev.fingerprintOfManifest(m.files, m.detail), fx.current().fingerprint, JSON.stringify(opts));
    }
  });
};

module.exports = { implOnlyChange, detailHash, detailUnreadable, v1Record, selectFingerprint };
