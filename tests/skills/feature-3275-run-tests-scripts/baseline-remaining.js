"use strict";
// Tests: skills/run-tests/scripts/next-action.js
// Tags: TL2, run-tests, baseline, accept-sentinel, scope:issue-specific, issue-3115
// #3115: exit 1 covers both "accepted, something else is left" and "not accepted yet". next-action tells
// them apart by the BASELINE_REMAINING: lines of the stderr it is given, here the one `record` printed.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function remainingCases({ test, after, na, parse, worktree }) {
  const X = require("../../hooks/feature-3093-block-accept/fixture");
  after(() => X.cleanup());
  const K = require("../../hooks/feature-3115-accept-carry/carry-kit")(X);
  const isRemaining = (l) => l.startsWith("BASELINE_REMAINING:");
  const remaining = (err) => err.split(/\r?\n/).filter(isRemaining);

  // hint(sid, stderr) -> NEXT_HINT of --baseline-exit 1, with that stderr handed over as a file when given.
  let n = 0;
  const hint = (sid, stderr) => {
    const extra = [];
    if (stderr !== undefined) {
      const file = path.join(X.TMP, `next-action-${++n}.err`);
      fs.writeFileSync(file, stderr);
      extra.push("--stderr-file", file.replace(/\\/g, "/"));
    }
    const r = na(["--baseline-exit", "1", "--session", sid, "--worktree", worktree, ...extra]);
    assert.strictEqual(r.status, 0, r.stderr);
    const o = parse(r.stdout);
    assert.deepStrictEqual([o.kv.ACTION, o.run], ["blocked", []]);
    return o.kv.NEXT_HINT;
  };
  // judged(label, kind) - a failure of that kind next to an UNRUNNABLE test, classified once; err is what `record` printed.
  const judged = (label, kind) => {
    const s = K.session(label);
    const p = K.KINDS[kind].path;
    s.run([p, K.C], { fail: [p], unrun: [{ path: K.C, missing: K.RUNTIME }], exits: { [p]: 1 } });
    const r = K.classify(s, [K.KINDS[kind].spec]);
    assert.strictEqual(r.rc, 1, r.err);
    return Object.assign(s, { path: p, err: r.err });
  };

  test("the accept is recorded and something is left: the BASELINE_REMAINING lines change the hint, in one and the same session", () => {
    const s = judged("na-accepted", "auto");
    assert.ok(remaining(s.err).length > 0, `record printed what is left: ${s.err}`);
    const without = s.err.split(/\r?\n/).filter((l) => !isRemaining(l)).join("\n");
    const today = hint(s.sid);
    // Only what the lines add counts: today's hint already speaks of accepts and re-runs in general.
    const sentences = (h) => h.split(/(?<=[.;])\s+/);
    const usual = new Set(sentences(today));
    const added = sentences(hint(s.sid, s.err)).filter((x) => !usual.has(x)).join(" ");
    assert.match(added, /accept[^.;]*\brecorded\b|\brecorded\b[^.;]*accept/i, `it says the accept is recorded: ${added}`);
    assert.doesNotMatch(added, /\bnot (yet )?(been )?(recorded|accepted)\b/i, "and not the opposite");
    assert.match(added, /BASELINE_REMAINING/, `it points at the lines that name what is left: ${added}`);
    assert.match(added, /\b(close|clear|resolve|settle|follow|re-?run)/i, `and says to close it: ${added}`);
    assert.strictEqual(hint(s.sid, without), today, "without them: the usual hint");
  });
  test("the failure is not accepted: record prints no such line and the usual hint stays", () => {
    const open = judged("na-open", "block");
    assert.deepStrictEqual(remaining(open.err), [], "nothing was accepted");
    assert.strictEqual(hint(open.sid, open.err), hint(open.sid));
    const done = judged("na-pair", "auto");
    assert.notStrictEqual(hint(done.sid, done.err), hint(open.sid, open.err), "accepted and not accepted read differently");
  });
  test("the line must start with the marker: a mention inside another line changes nothing", () => {
    const sid = K.session("na-mention").sid;
    assert.strictEqual(hint(sid, "note: no BASELINE_REMAINING: line was printed\n"), hint(sid));
  });
  return { X, K };
};
