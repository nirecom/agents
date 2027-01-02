"use strict";
// Tests: bin/lib/pm-notify/completion.js, bin/lib/pm-notify/record.js
// Tags: feature-2581, release-part, pm-notify, scope:issue-specific, TL2, pwsh-not-required
// #2581: one merged release part is not the delivery of its issue, and the parts of one issue are not
// "several PRs" to ask about. The forge is a fake gh.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");

after(isolate());
const T = require("./feature-2944-pm-notify-pr/fixture");
const P = require("../lib/release-part-fixture");

const TWO = P.PARTS.slice(0, 2);
const pr = (n) => `example/widget#${100 + n}`;
T.forge({ issues: { "o/r#100": "OPEN" }, prs: { [pr(1)]: "MERGED", [pr(2)]: "MERGED", [pr(3)]: "MERGED", "o/r#5": "MERGED" } });

const begin = (parts = TWO) => P.session(T.sid(), { step: "branching_complete", parts });
// merged(sid, n): part n is merged and its env is the current one.
function merged(sid, n) {
  P.release(sid, n);
  T.report(sid, { pr: pr(n) });
}
// archive(sid, n, reason): the boundary as the session itself ran it; the env moves to cycle-archive/<n>.
function archive(sid, n, reason) {
  const dir = path.join(P.controlDir(sid), "cycle-archive", String(n));
  fs.mkdirSync(dir, { recursive: true });
  fs.renameSync(T.envFile(sid), path.join(dir, "final-report-env.json"));
  P.boundary(sid, reason);
}
const delivery = (sid, asked) => T.run(["delivery", "--issue", "#100", "--session", sid].concat(asked ? ["--pr", asked] : []));
const isHeld = (r, part, label) => {
  assert.strictEqual(r.code, 0, T.brief(r));
  assert.match(r.lines[0] || "", /^DELIVERY=hold REASON=\S+/, `${label}\n${T.brief(r)}`);
  assert.ok(r.lines.includes(`PART=${part}`), `${label}\n${T.brief(r)}`);
};
const isConfirmed = (r, key, label) => assert.deepStrictEqual([r.code, r.lines], [0, [`DELIVERY=confirmed PR=${key}`]], `${label}\n${T.brief(r)}`);

caseBegin("a-merge-with-parts-left-is-held", "bin/lib/pm-notify/completion.js");
test("a-merge-with-parts-left-is-held", () => {
  const s = begin();
  merged(s, 1);
  isHeld(delivery(s), "1/2", "merged, before the boundary");
  isHeld(delivery(s, pr(1)), "1/2", "asked for the merged PR");
  archive(s, 1);
  isHeld(delivery(s), "2/2", "after the boundary");
  isHeld(delivery(s, pr(1)), "2/2", "asked for the PR of the part before");
});
caseEnd();

caseBegin("the-last-part-is-confirmed-without-a-question", "bin/lib/pm-notify/completion.js");
test("the-last-part-is-confirmed-without-a-question", () => {
  const s = begin();
  merged(s, 1);
  archive(s, 1);
  merged(s, 2);
  isConfirmed(delivery(s), pr(2), "env, archive and events name the same PRs");
  for (const n of [1, 2]) isConfirmed(delivery(s, pr(n)), pr(n), `asked for part ${n}`);
  // Ended before part 2 was started: part 1 is the delivery.
  const early = begin();
  merged(early, 1);
  archive(early, 1);
  P.append(early, P.ended(1));
  T.report(early, { pr: pr(1) });
  isConfirmed(delivery(early), pr(1), "ended early");
});
caseEnd();

caseBegin("an-inherited-session-reads-the-events", "bin/lib/pm-notify/completion.js");
test("an-inherited-session-reads-the-events", () => {
  // The downstream holds the events of part 1 and no cycle-archive.
  const s = begin();
  P.nextPart(s, 1);
  isHeld(delivery(s), "2/2", "nothing of part 2 yet");
  merged(s, 2);
  assert.ok(!fs.existsSync(path.join(P.controlDir(s), "cycle-archive")), "fixture: no archive was copied");
  isConfirmed(delivery(s), pr(2), "the last part");
  isConfirmed(delivery(s, pr(1)), pr(1), "a part known from its event alone");
});
caseEnd();

caseBegin("other-rounds-are-still-asked-about", "bin/lib/pm-notify/completion.js");
test("other-rounds-are-still-asked-about", () => {
  const plain = begin(null);
  for (const n of [1, 2]) {
    T.report(plain, { pr: pr(n) });
    if (n === 1) archive(plain, 1, "reinit-entry");
  }
  const before = delivery(plain);
  assert.strictEqual(before.lines[0], "DELIVERY=ask REASON=round-unknown", T.brief(before));
  assert.ok(!before.lines.some((l) => l.startsWith("PART=")), "no parts, no PART line");
  // The issue before this one was delivered in the same session.
  const s = begin(null);
  T.report(s, { pr: "o/r#5" });
  archive(s, 1, "reinit-entry");
  P.append(s, P.declared(TWO));
  merged(s, 1);
  archive(s, 2);
  merged(s, 2);
  const r = delivery(s);
  assert.strictEqual(r.lines[0], "DELIVERY=ask REASON=round-unknown", T.brief(r));
});
caseEnd();

caseBegin("a-round-with-a-broken-record-is-not-confirmed", "bin/lib/pm-notify/completion.js");
test("a-round-with-a-broken-record-is-not-confirmed", () => {
  const s = begin();
  P.nextPart(s, 1);
  merged(s, 2);
  fs.writeFileSync(T.envFile(s), "{broken");
  const r = delivery(s);
  assert.strictEqual(r.code, 0, T.brief(r));
  assert.match(r.lines[0], /^DELIVERY=(?:ask|hold) /, T.brief(r));
  const dark = begin();
  P.nextPart(dark, 1);
  P.release(dark, 2);
  T.report(dark, { pr: "example/widget#404" });
  assert.doesNotMatch(delivery(dark, "example/widget#404").out, /confirmed/, "a PR the forge cannot read");
});
caseEnd();

caseBegin("a-merge-record-names-its-part", "bin/lib/pm-notify/record.js");
test("a-merge-record-names-its-part", () => {
  const s = begin();
  P.settle(s, P.PART_STEPS().slice(0, -1));
  const first = T.record(s, "merge", "#100", pr(1)).kv.ID;
  assert.strictEqual(T.noteOf(s, first).part, 1);
  P.nextPart(s, 1);
  P.settle(s, P.PART_STEPS().slice(0, -1));
  const second = T.record(s, "merge", "#100", pr(2)).kv.ID;
  assert.notStrictEqual(second, first);
  assert.deepStrictEqual([T.noteOf(s, first).part, T.noteOf(s, second).part], [1, 2]);
  const plain = begin(null);
  assert.ok(!("part" in T.noteOf(plain, T.record(plain, "merge", "#100", pr(1)).kv.ID)));
});
caseEnd();
