"use strict";
// #3325: the verify side reads the recorded head itself. A readable head that is no ancestor of HEAD still
// serves as the base; only an unreadable one is stale by itself, and a check that never ran is no verdict.
const assert = require("node:assert");
const failing = require("./cat-file-failure");

const { ev, T1, completeReviewTests, gate, reopen, runCli, blockMessage } = require("./fixture");

const REVIEWED = "#!/usr/bin/env bash\n# Tests: hooks/impl.js\necho reviewed\n";
const verify = (fx, rec) => ev.computeVerifySide(fx.repo, rec, { sessionId: fx.sid });
const verdict = (fx, rec) => ev.evaluateReviewScopeFreshness({ status: "complete", review_scope_manifest: rec }, verify(fx, rec));
const select = (fx) => {
  const res = runCli(fx);
  assert.strictEqual(res.status, 0, res.stderr);
  return res.stdout.split(/\r?\n/).filter(Boolean);
};
const reviewLine = (fx, rel) => `REVIEW\t${fx.repo}/${rel}`;

const readableNonAncestor = ({ test, fixture }) => {
  test("a readable recorded head sharing no history with HEAD is compared with the recorded version", () => {
    const fx = fixture({ ...T1, "tests/b.sh": "b\n" });
    fx.git("commit", "-q", "-m", "base");
    fx.change("tests/a.sh", REVIEWED);
    const rec = fx.record();
    completeReviewTests(fx, rec);
    fx.git("checkout", "-q", "--orphan", "rewritten");
    fx.git("commit", "-q", "-m", "rewritten");
    assert.throws(() => fx.git("merge-base", rec.head, "HEAD"), "fixture: no common history");
    assert.ok(!verify(fx, rec).headUnreadable, "the head is readable");
    assert.deepStrictEqual(verdict(fx, rec), { fresh: true, reason: "match" });
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" });
    assert.deepStrictEqual(reopen(fx), {});
    assert.deepStrictEqual(select(fx).slice(0, 2), ["SCOPE=unchanged", "REASON=no-change"]);

    fx.change("tests/b.sh", "b edited\n");
    assert.deepStrictEqual(verdict(fx, rec), { fresh: false, reason: "stale" });
    const lines = select(fx);
    assert.strictEqual(lines[0], "SCOPE=delta");
    assert.deepStrictEqual(lines.filter((l) => l.startsWith("REVIEW")), [reviewLine(fx, "tests/b.sh")]);
  });
  test("control: a null recorded head (unborn at record time) is readable", () => {
    const fx = fixture(T1);
    const rec = fx.record();
    assert.strictEqual(rec.head, null, "fixture: recorded before the first commit");
    fx.git("commit", "-q", "-m", "first");
    assert.ok(!verify(fx, rec).headUnreadable);
    assert.deepStrictEqual(verdict(fx, rec), { fresh: true, reason: "match" });
  });
};

const unreadableHead = ({ test, fixture }) => {
  test("an unreadable recorded head is stale with its own detail; recording the full review makes it pass", () => {
    const fx = fixture(T1);
    fx.git("commit", "-q", "-m", "base");
    fx.change("tests/a.sh", REVIEWED);
    const lost = { ...fx.record(), head: "1".repeat(40) };
    completeReviewTests(fx, lost);
    const v = verify(fx, lost);
    assert.strictEqual(v.ok, true, JSON.stringify(v));
    assert.strictEqual(v.headUnreadable, true, JSON.stringify(v));
    assert.deepStrictEqual(verdict(fx, lost), { fresh: false, reason: "stale", detail: "recorded-head-unreadable" });
    assert.deepStrictEqual(gate(fx, lost), { action: "block", reason: "stale-fingerprint", detail: "recorded-head-unreadable" });
    const lines = select(fx);
    assert.deepStrictEqual(lines.slice(0, 2), ["SCOPE=full", "REASON=no-record"]);
    assert.ok(lines.includes(reviewLine(fx, "tests/a.sh")), lines.join("\n"));

    const rec = fx.record();
    completeReviewTests(fx, rec);
    assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "the full review is recorded at a readable head");
    assert.deepStrictEqual(select(fx).slice(0, 2), ["SCOPE=unchanged", "REASON=no-change"]);
  });
  test("the block message names the detail, why the head cannot be used, and /review-tests", () => {
    const fx = fixture(T1);
    fx.git("commit", "-q", "-m", "base");
    fx.change("tests/a.sh", REVIEWED);
    const rec = fx.record();
    completeReviewTests(fx, { ...rec, head: "1".repeat(40) });
    const message = blockMessage(fx);
    const detail = message.split("\n").filter((l) => l.includes("recorded-head-unreadable"));
    assert.strictEqual(detail.length, 1, `one line names the detail: ${message}`);
    const rest = detail[0].replace(/recorded-head-unreadable/g, "");
    assert.match(rest, /\bHEAD\b/i, "it says which commit");
    assert.match(rest, /\b(read|unreadable|missing|exists?|gone|lost)\b/i, "it says why");
    assert.match(rest, /\/review-tests\b/, "it says what to run");
    assert.doesNotMatch(message, /not-ancestor|no ancestor/, "the former detail is gone");

    // Control: stale by an edit at a readable head has no head detail.
    completeReviewTests(fx, rec);
    fx.change("tests/a.sh", `${REVIEWED}echo edited\n`);
    const stale = blockMessage(fx);
    assert.match(stale, /note: stale-fingerprint/);
    assert.doesNotMatch(stale, /recorded-head/);
  });
};

const headCheckFailure = ({ test, fixture }) => {
  for (const kind of failing.KINDS) {
    test(`git cat-file on the recorded head: ${kind} is no verdict on the head, and nothing asks for a full review`, () => {
      const fx = fixture(T1);
      fx.git("commit", "-q", "-m", "base");
      fx.change("tests/a.sh", REVIEWED);
      const rec = fx.record();
      completeReviewTests(fx, rec);
      assert.deepStrictEqual(gate(fx, rec), { action: "skip" }, "control: the check itself passes");

      const res = runCli(fx, failing.envFor(kind));
      const failure = failing.install(kind);
      try {
        const v = verify(fx, rec);
        assert.ok(failure.hits() > 0, "the recorded head is read with git cat-file");
        assert.strictEqual(v.ok, false, JSON.stringify(v));
        assert.ok(!v.headUnreadable, "the head is not called unreadable");
        assert.deepStrictEqual(verdict(fx, rec), { fresh: false, reason: "unavailable" });
        assert.deepStrictEqual(gate(fx, rec), { action: "block", reason: "fingerprint-unavailable" });
        assert.match(blockMessage(fx), /note: fingerprint-unavailable/);
        assert.strictEqual(reopen(fx).detail, "write-code-unavailable");
      } finally {
        failure.restore();
      }
      assert.strictEqual(res.status, 4, `select stops: ${res.stdout}${res.stderr}`);
      assert.doesNotMatch(res.stdout, /^SCOPE=/m);
    });
  }
};

module.exports = { readableNonAncestor, unreadableHead, headCheckFailure };
