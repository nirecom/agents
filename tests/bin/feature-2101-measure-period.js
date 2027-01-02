"use strict";
// tests/bin/feature-2101-measure-period.js
// Tests: bin/lib/measure-period.js
// Tags: TL1, measure-period, argument-parsing, scope:issue-specific, issue-2101
// The time arguments the measurement CLIs share.

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { caseBegin, caseEnd } = require("../lib/harness");
const { UsageError, parseTime, optionalTime, parsePeriod } = require("../../bin/lib/measure-period");

const TARGET_DAY = "2027-01-02";
const DAY_MS = Date.UTC(2027, 0, 2);

function assertUsageError(run, message) {
  assert.throws(run, (error) => {
    assert.ok(error instanceof UsageError, `not a UsageError: ${error}`);
    assert.match(error.message, message);
    return true;
  });
}

caseBegin("parse-time-accepts", "bin/lib/measure-period.js");
for (const [name, value, expected] of [
  ["a date only is midnight UTC", TARGET_DAY, DAY_MS],
  ["a time in UTC", "2027-01-02T03:04:05Z", Date.UTC(2027, 0, 2, 3, 4, 5)],
  ["a time with a fraction", "2027-01-02T03:04:05.678Z", Date.UTC(2027, 0, 2, 3, 4, 5, 678)],
  ["a time without seconds", "2027-01-02T03:04Z", Date.UTC(2027, 0, 2, 3, 4)],
  ["a positive offset", "2027-01-02T03:04:05+09:00", Date.UTC(2027, 0, 1, 18, 4, 5)],
  ["a negative offset", "2027-01-02T20:00:00-05:00", Date.UTC(2027, 0, 3, 1)],
  ["a time without an offset is local time", "2027-01-02T03:04:05", new Date(2027, 0, 2, 3, 4, 5).getTime()],
  ["a leap day", "2028-02-29", Date.UTC(2028, 1, 29)],
]) {
  test(`parseTime accepts ${name}`, () => assert.equal(parseTime("since", value), expected));
}
caseEnd();

caseBegin("parse-time-rejects", "bin/lib/measure-period.js");
for (const [name, value] of [
  ["a day that does not exist", "2027-02-30"],
  ["a day that does not exist, with a time", "2027-02-30T00:00:00Z"],
  ["the leap day of a common year", "2027-02-29"],
  ["a month that does not exist", "2027-13-01"],
  ["an hour that does not exist", "2027-01-02T25:00:00Z"],
  ["a word", "yesterday"],
  ["a date Date.parse reads but ISO 8601 does not", "Jan 2, 2027"],
  ["text after the date", "2027-01-02 or so"],
  ["an empty string", ""],
]) {
  test(`parseTime rejects ${name}`, () => {
    assertUsageError(() => parseTime("since", value), /^--since is not an ISO 8601 time: /);
  });
}
caseEnd();

caseBegin("optional-time", "bin/lib/measure-period.js");
test("optionalTime returns null for an absent argument", () => assert.equal(optionalTime("measured-at", undefined), null));
test("optionalTime parses a given argument", () => assert.equal(optionalTime("measured-at", TARGET_DAY), DAY_MS));
test("optionalTime rejects a given empty string", () => {
  assertUsageError(() => optionalTime("measured-at", ""), /^--measured-at is not/);
});
caseEnd();

caseBegin("parse-period-accepts", "bin/lib/measure-period.js");
for (const [name, options, expected] of [
  ["since before until", { since: "2027-01-01", until: TARGET_DAY }, { since: Date.UTC(2027, 0, 1), until: DAY_MS }],
  ["since equal to until", { since: TARGET_DAY, until: TARGET_DAY }, { since: DAY_MS, until: DAY_MS }],
  ["the same instant in two offsets", { since: "2027-01-02T09:00:00+09:00", until: "2027-01-02T00:00:00Z" }, { since: DAY_MS, until: DAY_MS }],
]) {
  test(`parsePeriod accepts ${name}`, () => assert.deepEqual(parsePeriod(options), expected));
}
caseEnd();

caseBegin("parse-period-rejects", "bin/lib/measure-period.js");
for (const [name, options, message] of [
  ["a missing since", { until: TARGET_DAY }, /^missing required argument: --since$/],
  ["a missing until", { since: TARGET_DAY }, /^missing required argument: --until$/],
  ["both missing", {}, /^missing required argument: --since, --until$/],
  ["since later than until", { since: TARGET_DAY, until: "2027-01-01" }, /^--since is later than --until$/],
  ["an invalid since", { since: "2027-02-30", until: "2027-03-31" }, /^--since is not/],
  ["an invalid until", { since: TARGET_DAY, until: "2027-02-30" }, /^--until is not/],
]) {
  test(`parsePeriod rejects ${name}`, () => assertUsageError(() => parsePeriod(options), message));
}
caseEnd();
