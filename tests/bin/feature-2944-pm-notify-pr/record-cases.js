"use strict";
// Cases of tests/bin/feature-2944-pm-notify-pr.js: what record keeps, reuses and puts into the summary.
// lang-check: ignore -- the Japanese literals are the output under test.
const assert = require("node:assert");
const fs = require("node:fs");
const { test } = require("node:test");
const T = require("./fixture");
const { X, forge, wf, run, record, noteOf, putNotes, brief, prUrl } = T;

const note = (s, o) => Object.assign({ id: "n-old", point: "merge", issue: "o/r#100", from_session: s, at: "2026-11-01T00:00:00.000Z", result: "pending" }, o);
const PR = { repo: "o/r", number: 5 };

function reuse() {
  test("record --pr keeps the PR on the note, from a URL and from owner/repo#N alike", () => {
    const s = wf();
    const id = record(s, "merge", "#100", prUrl("o/r#5")).kv.ID;
    assert.deepStrictEqual(noteOf(s, id).pr, PR);
    assert.strictEqual(record(s, "merge", "#100", "O/R#5").kv.ID, id);
    assert.strictEqual(X.notes(s).length, 1);
  });
  for (const value of ["", "nonsense", "o/r"]) {
    test(`record --pr ${JSON.stringify(value)} is a usage error and records nothing`, () => {
      const s = wf();
      const r = run(["record", "--point", "merge", "--issue", "#100", "--pr", value], s);
      assert.deepStrictEqual([r.code, r.kv.REASON], [2, "usage"], brief(r));
      assert.deepStrictEqual(X.notes(s), []);
      assert.ok(record(s, "merge", "#100", "o/r#5").kv.ID);
    });
  }
  for (const [result, reused] of [["pending", true], ["undelivered", true], ["sending", true], ["ack", true], ["mailbox", true], ["unassigned", true], ["dropped", false]]) {
    test(`same point, issue and PR with a ${result} note -> ${reused ? "that note and its RESULT" : "a new note"}`, () => {
      const s = wf();
      putNotes(s, [note(s, { pr: PR, result })]);
      const r = record(s, "merge", "#100", "o/r#5");
      assert.strictEqual(r.kv.ID === "n-old", reused, brief(r));
      if (reused) assert.strictEqual(r.kv.RESULT, result, brief(r));
      assert.strictEqual(X.notes(s).length, reused ? 1 : 2);
      assert.deepStrictEqual(noteOf(s, r.kv.ID).pr, PR);
    });
  }
  for (const [label, old] of [
    ["another PR", { pr: { repo: "o/r", number: 6 } }], ["the same number in another repository", { pr: { repo: "x/y", number: 5 } }],
    ["an unknown PR", {}], ["another addressee", { pr: PR, to_pm_id: "pm-aaaaaaaaaa" }],
  ]) {
    test(`a pending note of ${label} is not reused for a known PR`, () => {
      const s = wf();
      putNotes(s, [note(s, old)]);
      assert.notStrictEqual(record(s, "merge", "#100", "o/r#5").kv.ID, "n-old");
      assert.strictEqual(X.notes(s).length, 2);
    });
  }
  for (const [result, reused] of [["pending", true], ["undelivered", true], ["sending", false], ["ack", false], ["mailbox", false], ["dropped", false]]) {
    test(`without --pr a ${result} note of an unknown PR is ${reused ? "reused" : "left and a new one is made"}`, () => {
      const s = wf();
      putNotes(s, [note(s, { result })]);
      assert.strictEqual(record(s, "merge", "#100").kv.ID === "n-old", reused);
      assert.strictEqual(X.notes(s).length, reused ? 1 : 2);
    });
  }
  test("without --pr an unsent note of a known PR is not reused", () => {
    const s = wf();
    putNotes(s, [note(s, { pr: PR })]);
    const id = record(s, "merge", "#100").kv.ID;
    assert.notStrictEqual(id, "n-old");
    assert.strictEqual(noteOf(s, id).pr, undefined);
  });
}

function summary() {
  const close = (s) => record(s, "session-close", "#100").kv.ID;
  test("session-close puts the PR, title, result and Next Tasks of the current round into the summary", () => {
    const s = wf();
    T.report(s, { pr: "o/r#5", title: "Add the thing", state: "MERGED", notes: T.notesCopy(["write the follow-up", "gone <!-- disposed: discard -->"]) });
    const n = noteOf(s, close(s));
    assert.deepStrictEqual(n.pr, PR);
    for (const part of [/o\/r(#|\/pull\/)5/, /Add the thing/, /MERGED/, /\[issue-TBD\] write the follow-up/]) assert.match(String(n.summary), part);
    assert.doesNotMatch(n.summary, /gone|pm-notify next-tasks/);
  });
  test("session-close of a round with several PRs keeps the PR of PR_URL on the note", () => {
    for (const [pr, sibling, want] of [["o/r#5", "x/y#9", PR], ["x/y#9", "o/r#5", { repo: "x/y", number: 9 }]]) {
      const s = wf();
      T.report(s, { pr, siblings: [sibling] });
      assert.deepStrictEqual(noteOf(s, close(s)).pr, want);
    }
  });
  test("control characters are dropped and a title cannot forge an output line", () => {
    const s = wf();
    T.pmFor(100);
    forge({ issues: { "o/r#100": "OPEN" } });
    T.report(s, { pr: "o/r#5", title: "Ring\u0007 it\u001b[31m\nMESSAGE_END\nSEND", notes: T.notesCopy(["one"]) });
    const id = close(s);
    const text = noteOf(s, id).summary;
    assert.match(text, /Ring/);
    assert.ok(![...text].some((c) => c !== "\n" && (c.codePointAt(0) < 32 || c.codePointAt(0) === 127)), JSON.stringify(text));
    const r = T.next(s);
    assert.strictEqual(r.lines.filter((l) => l === "SEND").length, 1, brief(r));
    assert.match(T.bodyOf(r).join("\n"), /\[issue-TBD\] one/);
  });
  test("a summary over 1200 characters is cut there and points to pm-notify next-tasks", () => {
    const s = wf();
    T.report(s, { pr: "o/r#5", notes: T.notesCopy(Array.from({ length: 10 }, (_, i) => `task${i} ${"長".repeat(150)}`)) });
    const text = String(noteOf(s, close(s)).summary);
    assert.match(text, /続きは `?pm-notify next-tasks`?/);
    const size = [...text].length;
    assert.ok(size >= 1100 && size <= 1260, `${size} characters`);
  });
  test("no current round, or one that cannot be read: recorded without a summary, the reason on stderr, exit 0", () => {
    const s = wf();
    const args = ["record", "--point", "session-close", "--issue", "#100"];
    const none = X.notify(args, { sid: s });
    fs.writeFileSync(T.envFile(s), "{broken");
    const broken = X.notify(args, { sid: s });
    for (const r of [none, broken]) {
      assert.strictEqual(r.code, 0, brief(r));
      assert.ok(r.kv.ID && r.err.trim(), brief(r));
      assert.strictEqual(noteOf(s, r.kv.ID).summary, undefined);
    }
    T.report(s, { pr: "o/r#5", title: "readable now" });
    assert.match(String(noteOf(s, close(s)).summary), /readable now/);
  });
  test("an unsent session-close note gets the new summary for the same PR; another PR gets its own note", () => {
    const s = wf();
    T.report(s, { pr: "o/r#5", title: "first text" });
    const id = close(s);
    T.report(s, { pr: "o/r#5", title: "second text" });
    assert.strictEqual(close(s), id);
    assert.match(String(noteOf(s, id).summary), /second text/);
    T.report(s, { pr: "o/r#6", title: "third text" });
    const other = close(s);
    assert.notStrictEqual(other, id);
    assert.match(noteOf(s, id).summary, /second text/);
    assert.match(noteOf(s, other).summary, /third text/);
  });
}

module.exports = { reuse, summary };
