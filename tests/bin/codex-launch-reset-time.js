"use strict";
// Tests: bin/lib/codex-launch/reset-time.js
// Tags: TL1, scope:issue-specific, issue-3109, codex, review, usage-limit, time
// #3109: the recovery time in the usage-limit text, read as local time against a fixed now.
// TL3 gap (what this test does NOT catch):
// - a time form codex has not printed so far; the two forms here were taken from session logs
require("../lib/harness");

const assert = require("node:assert");
const path = require("node:path");
const { test } = require("node:test");

const parse = (text, now) => require(path.join(__dirname, "..", "..", "bin", "lib", "codex-launch", "reset-time.js")).parseResetAt(text, now);
const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const NOON = at(2026, 12, 9, 12, 0);
const limit = (tail) => `ERROR: You've hit your usage limit. Upgrade to Pro or ${tail}`;

// check(rows) — rows of [name, text, now, the expected Date or null].
function check(rows) {
  for (const [name, text, now, want] of rows) {
    const got = parse(text, now);
    if (want === null) { assert.strictEqual(got, null, name); continue; }
    assert.ok(got instanceof Date, `${name}: a Date (got ${got})`);
    assert.strictEqual(got.getTime(), want.getTime(), `${name}: got ${got}`);
  }
}

test("a time alone is the next time the clock shows it", () => check([
  ["later today", limit("try again at 3:31 PM."), NOON, at(2026, 12, 9, 15, 31)],
  ["tomorrow", limit("try again at 9:05 AM."), NOON, at(2026, 12, 10, 9, 5)],
  ["over the end of a year", limit("try again at 9:05 AM."), at(2026, 12, 31, 12), at(2027, 1, 1, 9, 5)],
  ["12 AM is midnight", limit("try again at 12:10 AM."), NOON, at(2026, 12, 10, 0, 10)],
  ["12 PM is noon", limit("try again at 12:10 PM."), NOON, at(2026, 12, 9, 12, 10)],
]));

test("a time alone that just passed means recovered", () => check([
  ["the minute itself", limit("try again at 12:00 PM."), at(2026, 12, 9, 12, 0), null],
  ["three minutes ago", limit("try again at 11:57 AM."), NOON, null],
  ["five minutes ago", limit("try again at 11:55 AM."), NOON, null],
  ["six minutes ago is tomorrow", limit("try again at 11:54 AM."), NOON, at(2026, 12, 10, 11, 54)],
  ["two minutes ago, over midnight", limit("try again at 11:59 PM."), at(2026, 12, 10, 0, 1), null],
]));

test("a time with a date", () => check([
  ["10th", limit("try again at Dec 10th, 2026 6:21 PM."), NOON, at(2026, 12, 10, 18, 21)],
  ["1st", limit("try again at Jan 1st, 2027 12:00 AM."), NOON, at(2027, 1, 1, 0, 0)],
  ["2nd", limit("try again at Feb 2nd, 2027 1:02 AM."), NOON, at(2027, 2, 2, 1, 2)],
  ["3rd", limit("try again at Mar 3rd, 2027 12:30 PM."), NOON, at(2027, 3, 3, 12, 30)],
  ["a leap day", limit("try again at Feb 29th, 2028 9:00 AM."), NOON, at(2028, 2, 29, 9, 0)],
  ["far ahead", limit("try again at Dec 10th, 2099 6:21 PM."), NOON, at(2099, 12, 10, 18, 21)],
  ["passed", limit("try again at Dec 8th, 2026 6:21 PM."), NOON, null],
  ["no such day", limit("try again at Feb 30th, 2027 6:21 PM."), NOON, null],
  ["no leap day that year", limit("try again at Feb 29th, 2027 6:21 PM."), NOON, null],
]));

test("a text without a time that can be read", () => check([
  ["out of credits", "Your workspace is out of credits. Ask your workspace owner to refill in order to continue.", NOON, null],
  ["empty", "", NOON, null],
  ["later", limit("try again later."), NOON, null],
  ["in some days", limit("try again in 3 days 4 hours."), NOON, null],
  ["hour 13 PM", limit("try again at 13:10 PM."), NOON, null],
  ["hour 0 AM", limit("try again at 0:10 AM."), NOON, null],
  ["minute 60", limit("try again at 3:60 PM."), NOON, null],
  ["no AM or PM", limit("try again at 15:31."), NOON, null],
  ["no such month", limit("try again at Foo 10th, 2026 6:21 PM."), NOON, null],
]));
