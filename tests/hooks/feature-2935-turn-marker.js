#!/usr/bin/env node
// tests/hooks/feature-2935-turn-marker.js
// Tests: hooks/lib/turn-marker.js
// Tags: TL1, hooks, turn-marker, confirm-gate, session-isolation, table-driven, scope:issue-specific
// #2935: the per-turn marker files that name the plan artifact a turn wrote: one writer, a reader that
// keeps them (PreToolUse) and a reader that consumes them (Stop).
// TL3 gap: the module runs in-process on a real, isolated state dir; the hooks that call it are not run here.
// Closest-to-action mitigation: the feature-2935-approval-*.js tests run those hooks as processes.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const restore = isolate();
after(restore);

const M = require(path.join(__dirname, "..", "..", "hooks", "lib", "turn-marker.js"));
const DIR = process.env.WORKFLOW_STATE_DIR;
const READERS = [["peek", M.peekTurnMarkers], ["readAndDelete", M.readAndDeleteTurnMarkers]];
const AT = "2026-01-02T03:04:05.000Z";
const payload = (name) => ({ artifact: name, created_at: AT });
const byArtifact = (list) => list.slice().sort((a, b) => a.artifact.localeCompare(b.artifact));
const put = (sid, suffix, text) => fs.writeFileSync(path.join(DIR, `${sid}.confirm-plan-turn-${suffix}.json`), text);

caseBegin("peek-returns-the-marker-and-keeps-it", "hooks/lib/turn-marker.js");
test("a given created_at is kept; a second peek still returns the marker", () => {
  const file = M.writeTurnMarker("peek-given", payload("intent"));
  assert.equal(path.dirname(file), DIR, "the marker sits in the session's state dir");
  for (const round of ["first", "second"]) assert.deepEqual(M.peekTurnMarkers("peek-given"), [payload("intent")], round);
  assert.ok(fs.existsSync(file));
});
test("an absent created_at is filled in with the present time; the caller's object is not changed", () => {
  const given = { artifact: "outline" };
  const from = Date.now();
  M.writeTurnMarker("peek-filled", given);
  const to = Date.now();
  const [got, ...rest] = M.peekTurnMarkers("peek-filled");
  assert.deepEqual(rest, []);
  assert.equal(got.artifact, "outline");
  assert.equal(new Date(got.created_at).toISOString(), got.created_at, "an ISO time");
  const at = Date.parse(got.created_at);
  assert.ok(at >= from && at <= to, got.created_at);
  assert.deepEqual(given, { artifact: "outline" });
});
test("no payload at all -> a marker with created_at only", () => {
  M.writeTurnMarker("peek-empty");
  const got = M.peekTurnMarkers("peek-empty");
  assert.equal(got.length, 1);
  assert.deepEqual(Object.keys(got[0]), ["created_at"]);
});
caseEnd();

caseBegin("read-and-delete-returns-the-marker-once", "hooks/lib/turn-marker.js");
test("the marker once, then nothing, and the file is gone", () => {
  const file = M.writeTurnMarker("once", payload("detail"));
  assert.deepEqual(M.readAndDeleteTurnMarkers("once"), [payload("detail")]);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(M.readAndDeleteTurnMarkers("once"), []);
  assert.deepEqual(M.peekTurnMarkers("once"), []);
});
caseEnd();

caseBegin("only-the-markers-of-the-asked-session", "hooks/lib/turn-marker.js");
for (const [name, read] of READERS) {
  test(`${name}: both markers of the session, none of another one, and the others stay`, () => {
    const sid = `own-${name}`;
    const others = [`other-${name}`, `${sid}-2`, `${sid}2`, `x${sid}`];
    M.writeTurnMarker(sid, payload("intent"));
    M.writeTurnMarker(sid, payload("outline"));
    const files = others.map((o) => M.writeTurnMarker(o, payload(o)));
    assert.deepEqual(byArtifact(read(sid)), [payload("intent"), payload("outline")]);
    others.forEach((o, i) => {
      assert.ok(fs.existsSync(files[i]), `${o}: the file stays`);
      assert.deepEqual(M.peekTurnMarkers(o), [payload(o)], o);
    });
  });
}
caseEnd();

caseBegin("a-malformed-marker-is-skipped", "hooks/lib/turn-marker.js");
for (const [name, read] of READERS) {
  test(`${name}: malformed files around a valid one -> the valid one only`, () => {
    const sid = `bad-${name}`;
    put(sid, "00000000-broken", "{ broken");
    put(sid, "zzzzzzzz-empty", "");
    M.writeTurnMarker(sid, payload("intent"));
    assert.deepEqual(read(sid), [payload("intent")]);
  });
}
caseEnd();

const ILLEGAL = [
  { name: "path traversal", sid: "../escape" },
  { name: "a separator", sid: "a/b" },
  { name: "a backslash", sid: "a\\b" },
  { name: "a dot", sid: "a.b" },
  { name: "a trailing newline", sid: "abc\n" },
  { name: "empty", sid: "" },
  { name: "undefined", sid: undefined },
  { name: "null", sid: null },
  { name: "a number", sid: 42 },
  { name: "an array that reads as a legal id", sid: ["abc"] },
];
caseBegin("an-illegal-session-id-reaches-no-file", "hooks/lib/turn-marker.js");
for (const { name, sid } of ILLEGAL) {
  test(`${name}: write throws and leaves no file, both readers return []`, () => {
    const tree = () => fs.readdirSync(path.dirname(DIR), { recursive: true }).sort();
    const before = tree();
    assert.throws(() => M.writeTurnMarker(sid, payload("intent")), /invalid session id/, name);
    assert.deepEqual(tree(), before, name);
    for (const [reader, read] of READERS) assert.deepEqual(read(sid), [], `${name}: ${reader}`);
  });
}
caseEnd();

caseBegin("a-missing-state-directory", "hooks/lib/turn-marker.js");
test("both readers return [] and do not create it; the writer does", () => {
  const missing = path.join(path.dirname(DIR), "missing", "state");
  process.env.WORKFLOW_STATE_DIR = missing;
  try {
    for (const [name, read] of READERS) assert.deepEqual(read("nowhere"), [], name);
    assert.equal(fs.existsSync(missing), false);
    assert.equal(path.dirname(M.writeTurnMarker("nowhere", payload("intent"))), missing);
    assert.deepEqual(M.peekTurnMarkers("nowhere"), [payload("intent")]);
  } finally {
    process.env.WORKFLOW_STATE_DIR = DIR;
  }
});
caseEnd();
