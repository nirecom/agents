"use strict";
// Tests: bin/lib/pm-notify/completion.js
// Tags: TL2, scope:issue-specific, pm-session, pm-notify, issue-2944
// #2944: `pm-notify delivery` and `pm-notify next-tasks` read the completion report records of a sender session: the
// current final-report-env.json and the archived ones of its past cycles, both made here by the scripts that make
// them for real (fixture: ./feature-2944-pm-notify-pr/fixture.js). They decide only what the records prove.
// TL3 gap (what this test does NOT catch):
// - the PM that reads the verdict and asks the user on DELIVERY=ask or NEXT_TASKS=unknown;
// - a real pull request state and real closing references read from GitHub (the fake gh answers them).
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");
const { isolate } = require("../lib/harness");

const restore = isolate();
after(() => { restore(); });
const T = require("./feature-2944-pm-notify-pr/fixture");
const { X, forge, wf, run, ok, brief, report, nextCycle, notesCopy, record, noteOf } = T;

const ALL = { "o/r#5": "MERGED", "o/r#6": "MERGED", "x/y#9": "OPEN" };
forge({ prs: ALL });

const withPr = (pr) => (pr ? ["--pr", pr] : []);
// delivery(s, pr?) -> [verdict, reason or PR] of the answer; candidatesOf(r) -> its CANDIDATE/STATE pairs, sorted.
const ask = (s, pr) => ok(run(["delivery", "--issue", "o/r#100", "--session", s].concat(withPr(pr))));
function delivery(s, pr) {
  const r = ask(s, pr);
  const m = /^DELIVERY=(\w+)\s+(?:PR|REASON)=(\S+)/m.exec(r.out);
  assert.ok(m, brief(r));
  return [m[1], m[2]];
}
const candidatesOf = (r) => [...r.out.matchAll(/^CANDIDATE=(\S+)\s+STATE=(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`).sort();
// tasks(s, pr?) -> [verdict, reason or undefined, the "[...] title" and "#N title" items].
function tasks(s, pr) {
  const r = ok(run(["next-tasks", "--session", s].concat(withPr(pr))));
  const m = /^NEXT_TASKS=(\w+)(?:\s+REASON=(\S+))?/m.exec(r.out);
  assert.ok(m, brief(r));
  return [m[1], m[2], r.lines.filter((l) => /^\s*- /.test(l)).map((l) => l.replace(/^\s*- /, "").replace(/ \(.*\)$/, ""))];
}
const found = (...items) => ["found", undefined, items.map((t) => `[issue-TBD] ${t}`)];
const unknown = (reason) => ["unknown", reason, []];
// rounds(...list) -> a session with one finished cycle per entry but the last; a null last entry has no current record.
function rounds(...list) {
  const s = wf();
  list.forEach((o, i) => {
    if (o) report(s, o);
    if (i < list.length - 1) nextCycle(s);
  });
  return s;
}
const breakCurrent = (s) => { T.controlDir(s); fs.writeFileSync(T.envFile(s), "{broken"); };

test("delivery: the PR of the only round reads MERGED -> confirmed, with and without --pr", () => {
  const s = rounds({ pr: "o/r#5" });
  for (const pr of [undefined, "o/r#5", T.prUrl("o/r#5")]) assert.deepStrictEqual(delivery(s, pr), ["confirmed", "o/r#5"]);
});
for (const [state, reason] of [["OPEN", "pr-not-merged"], ["CLOSED", "pr-not-merged"], ["FAIL", "pr-state-unread"]]) {
  test(`delivery: the reported PR reads ${state} -> hold ${reason}, whatever the record says`, () => {
    const s = rounds({ pr: "o/r#5", state: "MERGED" });
    forge({ prs: { "o/r#5": state } });
    try { assert.deepStrictEqual(delivery(s, "o/r#5"), ["hold", reason]); } finally { forge({ prs: ALL }); }
  });
}
test("delivery: before the completion report -> hold no-completion-report", () => {
  const s = wf();
  assert.deepStrictEqual(delivery(s), ["hold", "no-completion-report"]);
  assert.deepStrictEqual(delivery(s, "o/r#5"), ["hold", "no-completion-report"]);
});
test("delivery: several PRs in the round -> ask several-prs with every candidate and its state; --pr settles it", () => {
  const s = rounds({ pr: "o/r#5", siblings: ["x/y#9"] });
  forge({ prs: ALL, issues: { "o/r#100": "OPEN" }, links: { "o/r#100": ["o/r#6"] } });
  try {
    assert.deepStrictEqual(delivery(s), ["ask", "several-prs"]);
    assert.deepStrictEqual(candidatesOf(ask(s)), ["o/r#5 MERGED", "o/r#6 MERGED", "x/y#9 OPEN"]);
    assert.deepStrictEqual(delivery(s, "o/r#5"), ["confirmed", "o/r#5"]);
    assert.deepStrictEqual(delivery(s, "x/y#9"), ["hold", "pr-not-merged"]);
  } finally { forge({ prs: ALL }); }
});
test("delivery: a candidate whose state cannot be read is STATE=unread, the readable one keeps its state", () => {
  const s = rounds({ pr: "o/r#5", siblings: ["x/y#9"] });
  forge({ prs: { "o/r#5": "MERGED" } });
  try { assert.deepStrictEqual(candidatesOf(ask(s)), ["o/r#5 MERGED", "x/y#9 unread"]); } finally { forge({ prs: ALL }); }
  assert.deepStrictEqual(candidatesOf(ask(s)), ["o/r#5 MERGED", "x/y#9 OPEN"]);
});
test("delivery: a round without a PR -> ask no-pr", () => {
  assert.deepStrictEqual(delivery(rounds({ pr: "", state: "BOOTSTRAP" })), ["ask", "no-pr"]);
});
test("delivery: a reported PR whose round record was overwritten -> ask round-unknown; an unreported one -> hold", () => {
  const s = rounds({ pr: "o/r#5" });
  record(s, "session-close", "#100");
  report(s, { pr: "o/r#6" });
  assert.deepStrictEqual(delivery(s, "o/r#5"), ["ask", "round-unknown"]);
  assert.deepStrictEqual(delivery(s, "x/y#9"), ["hold", "no-completion-report"]);
  assert.deepStrictEqual(delivery(s, "o/r#6"), ["confirmed", "o/r#6"]);
});
test("without --pr one round is not enough when the sender notified about a PR outside it -> round-unknown", () => {
  const s = rounds({ pr: "o/r#6", notes: notesCopy(["later task"]) });
  assert.deepStrictEqual(delivery(s), ["confirmed", "o/r#6"]);
  T.putNotes(s, [{ id: "n-1", point: "merge", issue: "o/r#100", from_session: s, at: null, result: "ack", pr: { repo: "o/r", number: 6 } }]);
  assert.deepStrictEqual(delivery(s), ["confirmed", "o/r#6"]);
  T.putNotes(s, [{ id: "n-2", point: "merge", issue: "o/r#100", from_session: s, at: null, result: "ack", pr: { repo: "o/r", number: 5 } }]);
  assert.deepStrictEqual(delivery(s), ["ask", "round-unknown"]);
  assert.deepStrictEqual(tasks(s), unknown("round-unknown"));
});

for (const [label, last] of [["with a record of its own", { pr: "o/r#6", notes: notesCopy(["new task"]) }], ["without a record yet", null]]) {
  test(`after the next cycle started, ${label}: the earlier PR is confirmed and gives the earlier round's items`, () => {
    const s = rounds({ pr: "o/r#5", notes: notesCopy(["old task"]) }, last);
    assert.deepStrictEqual(delivery(s, "o/r#5"), ["confirmed", "o/r#5"]);
    assert.deepStrictEqual(tasks(s, "o/r#5"), found("old task"));
    if (last) assert.deepStrictEqual(tasks(s, "o/r#6"), found("new task"));
  });
}
test("several rounds without --pr -> round-unknown for both verbs, the PRs of the rounds as candidates", () => {
  const s = rounds({ pr: "o/r#5", notes: notesCopy(["a"]) }, { pr: "o/r#6", notes: notesCopy(["b"]) });
  assert.deepStrictEqual(delivery(s), ["ask", "round-unknown"]);
  assert.deepStrictEqual(candidatesOf(ask(s)), ["o/r#5 MERGED", "o/r#6 MERGED"]);
  assert.deepStrictEqual(tasks(s), unknown("round-unknown"));
});
test("several deliveries each keep their own items; a PR in more than one round gives the newest of them", () => {
  const s = rounds({ pr: "o/r#5", notes: notesCopy(["first"]) }, { pr: "o/r#6", notes: notesCopy(["second"]) }, { pr: "o/r#5", notes: notesCopy(["third"]) }, null);
  assert.deepStrictEqual(tasks(s, "o/r#6"), found("second"));
  assert.deepStrictEqual(tasks(s, "o/r#5"), found("third"));
});

test("next-tasks: found lists the open items only; none needs a readable copy without open items", () => {
  const s = rounds({ pr: "o/r#5", notes: notesCopy(["open one", "dropped one <!-- disposed: discard -->", "filed one <!-- promoted: #12 -->"]) });
  const [verdict, , items] = tasks(s);
  assert.deepStrictEqual([verdict, items], ["found", ["[issue-TBD] open one", "#12 filed one"]]);
  for (const list of [[], ["dropped one <!-- disposed: discard -->"]]) {
    assert.strictEqual(tasks(rounds({ pr: "o/r#5", notes: notesCopy(list) }))[0], "none");
  }
});
test("next-tasks: no record -> no-completion-report; a PR in none of the records -> round-unknown", () => {
  assert.deepStrictEqual(tasks(wf()), unknown("no-completion-report"));
  assert.deepStrictEqual(tasks(wf(), "o/r#5"), unknown("no-completion-report"));
  assert.deepStrictEqual(tasks(rounds({ pr: "o/r#6", notes: notesCopy(["x"]) }), "o/r#5"), unknown("round-unknown"));
});
test("next-tasks: a copy that is gone, or a round without a copy path -> notes-gone, never none", () => {
  const notes = notesCopy(["kept"]);
  const s = rounds({ pr: "o/r#5", notes });
  assert.deepStrictEqual(tasks(s), found("kept"));
  fs.rmSync(notes);
  assert.deepStrictEqual(tasks(s), unknown("notes-gone"));
  assert.deepStrictEqual(tasks(rounds({ pr: "o/r#5", notes: "" })), unknown("notes-gone"));
});
test("next-tasks: a copy path that resolve.js refuses -> notes-unreadable, although the file is there", () => {
  const notes = notesCopy(["kept"]);
  const dir = path.dirname(notes);
  assert.deepStrictEqual(tasks(rounds({ pr: "o/r#5", notes: dir })), found("kept"));
  const raw = `${dir}/../${path.basename(dir)}/WORKTREE_NOTES.md`;
  assert.ok(fs.existsSync(raw));
  assert.deepStrictEqual(tasks(rounds({ pr: "o/r#5", notes: raw })), unknown("notes-unreadable"));
});
test("two rounds sharing a copy path: the older one is notes-overwritten, the newer one is read", () => {
  const notes = notesCopy(["of the newer round"]);
  const s = rounds({ pr: "o/r#5", notes }, { pr: "o/r#6", notes });
  assert.deepStrictEqual(tasks(s, "o/r#5"), unknown("notes-overwritten"));
  assert.deepStrictEqual(tasks(s, "o/r#6"), found("of the newer round"));
});

test("an unreadable record that could change the choice -> record-unreadable for both verbs", () => {
  const s = rounds({ pr: "o/r#5", notes: notesCopy(["a"]) }, null);
  assert.deepStrictEqual(delivery(s), ["confirmed", "o/r#5"]);
  breakCurrent(s);
  for (const pr of [undefined, "o/r#5", "o/r#6"]) {
    assert.deepStrictEqual(delivery(s, pr), ["ask", "record-unreadable"]);
    assert.deepStrictEqual(tasks(s, pr), unknown("record-unreadable"));
  }
});
test("an unreadable older record does not matter when the newest round holds the PR", () => {
  const s = wf();
  breakCurrent(s);
  nextCycle(s);
  report(s, { pr: "o/r#5", notes: notesCopy(["a"]) });
  assert.deepStrictEqual(delivery(s, "o/r#5"), ["confirmed", "o/r#5"]);
  assert.deepStrictEqual(tasks(s, "o/r#5"), found("a"));
  assert.deepStrictEqual(delivery(s), ["ask", "record-unreadable"]);
});

test("session-close without a current record takes neither the PR nor the items of the previous round", () => {
  const s = rounds({ pr: "o/r#5", title: "previous title", notes: notesCopy(["previous task"]) });
  const old = noteOf(s, record(s, "session-close", "#100").kv.ID);
  assert.match(String(old.summary), /previous task/);
  nextCycle(s);
  const n = noteOf(s, record(s, "session-close", "#100").kv.ID);
  assert.notStrictEqual(n.id, old.id);
  assert.deepStrictEqual([n.pr, n.summary], [undefined, undefined]);
  assert.deepStrictEqual(noteOf(s, old.id), old);
});

test("both verbs leave every file of the sender as it was", () => {
  const notes = notesCopy(["a"]);
  const s = rounds({ pr: "o/r#5", notes }, { pr: "o/r#6", notes: notesCopy(["b"]) });
  const snapshot = () => {
    const files = fs.readdirSync(process.env.WORKFLOW_STATE_DIR, { recursive: true }).map((f) => path.join(process.env.WORKFLOW_STATE_DIR, String(f)));
    return files.concat([notes]).filter((f) => fs.statSync(f).isFile()).sort().map((f) => [f, fs.readFileSync(f, "utf8"), fs.statSync(f).mtimeMs]);
  };
  const before = snapshot();
  assert.ok(before.some(([f]) => f.includes(s) && f.includes("cycle-archive")), "the archived record is in the snapshot");
  assert.deepStrictEqual(delivery(s, "o/r#5"), ["confirmed", "o/r#5"]);
  assert.deepStrictEqual(tasks(s, "o/r#5"), found("a"));
  assert.deepStrictEqual(snapshot(), before);
});

for (const [label, make, code] of [
  ["delivery without --session", () => ["delivery", "--issue", "o/r#100"], 2],
  ["delivery without --issue", (s) => ["delivery", "--session", s], 2],
  ["delivery with an unreadable --pr", (s) => ["delivery", "--issue", "o/r#100", "--session", s, "--pr", "nonsense"], 2],
  ["next-tasks without --session", () => ["next-tasks"], 2],
  ["next-tasks with an unreadable --pr", (s) => ["next-tasks", "--session", s, "--pr", "nonsense"], 2],
  ["delivery of an invalid session", () => ["delivery", "--issue", "o/r#100", "--session", "../x"], 1],
  ["next-tasks of an invalid session", () => ["next-tasks", "--session", "../x"], 1],
  ["delivery of a well-formed session without a state", () => ["delivery", "--issue", "o/r#100", "--session", T.sid()], 1],
  ["next-tasks of a well-formed session without a state", () => ["next-tasks", "--session", T.sid()], 1],
]) {
  test(`exit ${code}: ${label}; no verdict is printed`, () => {
    const s = rounds({ pr: "o/r#5", notes: notesCopy(["a"]) });
    const argv = make(s);
    const r = run(argv);
    assert.strictEqual(r.code, code, brief(r));
    assert.doesNotMatch(r.out, /DELIVERY=|NEXT_TASKS=/);
    if (argv[0] === "delivery") delivery(s); else tasks(s);
  });
}
test("bin/pm-notify runs both verbs from outside the sender session, exit 0", () => {
  const s = rounds({ pr: "o/r#5", notes: notesCopy(["a"]) });
  assert.match(ok(X.notify(["delivery", "--issue", "o/r#100", "--session", s], {})).out, /DELIVERY=confirmed\s+PR=o\/r#5/);
  assert.match(ok(X.notify(["next-tasks", "--session", s], {})).out, /NEXT_TASKS=found[^]*\[issue-TBD\] a/);
});
