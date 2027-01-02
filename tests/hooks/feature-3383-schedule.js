"use strict";
// Tests: hooks/lib/cron-jobs/schedule.js
// Tags: TL1, cron-jobs, schedule, scope:issue-specific

process.env.TZ = "America/New_York";

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isolate, gitInit } = require("../lib/harness");

const restore = isolate();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "schedule-3383-"));
const LOGS = path.join(TMP, "state", "logs");
const ROOT = path.join(TMP, "root");
for (const d of [LOGS, ROOT, path.join(TMP, "home")]) fs.mkdirSync(d, { recursive: true });
gitInit(ROOT);
Object.assign(process.env, {
  HOME: path.join(TMP, "home"), USERPROFILE: path.join(TMP, "home"),
  AGENTS_STATE_DIR: path.join(TMP, "state"), AGENTS_MAIN_ROOT: ROOT,
});
for (const k of ["CRON_JOBS_SCHEDULE", "CRON_JOBS_RUN_ID"]) delete process.env[k];
after(() => {
  restore();
  fs.rmSync(TMP, { recursive: true, force: true });
});

// Loaded inside each case, so a missing module fails every case by name.
const S = () => require("../../hooks/lib/cron-jobs/schedule");
const T3 = { h: 3, m: 0 };
const T15 = { h: 15, m: 0 };
const TIMES = [T3, T15];
const at = (mo, d, h, mi = 0, s = 0, ms = 0) => new Date(2026, mo - 1, d, h, mi, s, ms);
const iso = (...a) => at(...a).toISOString();

const DEFAULTS = [T3, T15];
const PARSE = [
  { name: "the default text", input: "3:00; 15:00", want: [T3, T15] },
  { name: "no spaces", input: "3:00;15:00", want: [T3, T15] },
  { name: "spaces on both sides", input: "  3:00 ; 15:00  ", want: [T3, T15] },
  { name: "a tab", input: "3:00\t;\t15:00", want: [T3, T15] },
  { name: "one time", input: "4:05", want: [{ h: 4, m: 5 }] },
  { name: "midnight", input: "0:00", want: [{ h: 0, m: 0 }] },
  { name: "midnight in two digits", input: "00:00", want: [{ h: 0, m: 0 }] },
  { name: "the last minute", input: "23:59", want: [{ h: 23, m: 59 }] },
  { name: "a leading zero", input: "03:00", want: [T3] },
  { name: "8 and 9 are not octal", input: "08:09", want: [{ h: 8, m: 9 }] },
  { name: "the written order is kept", input: "15:00;3:00", want: [T15, T3] },
  { name: "the same time twice", input: "3:00;3:00", want: [T3] },
  { name: "the same time in two spellings", input: "3:00; 03:00", want: [T3] },
  { name: "undefined", input: undefined, want: DEFAULTS },
  { name: "null", input: null, want: DEFAULTS },
  { name: "an empty text", input: "", want: DEFAULTS },
  { name: "only spaces", input: "   ", want: DEFAULTS },
  { name: "three times", input: "4:00;5:00;6:00", bad: true },
  { name: "three equal times", input: "4:00;4:00;4:00", bad: true },
  { name: "an empty last element", input: "4:00;", bad: true },
  { name: "an empty first element", input: ";4:00", bad: true },
  { name: "an empty middle element", input: "4:00;;5:00", bad: true },
  { name: "only a separator", input: ";", bad: true },
  { name: "hour 24", input: "24:00", bad: true },
  { name: "minute 60", input: "4:60", bad: true },
  { name: "a negative hour", input: "-1:00", bad: true },
  { name: "a one-digit minute", input: "4:0", bad: true },
  { name: "a three-digit minute", input: "4:000", bad: true },
  { name: "a three-digit hour", input: "004:00", bad: true },
  { name: "a cron expression", input: "0 4 * * *", bad: true },
  { name: "an hour alone", input: "4", bad: true },
  { name: "a 12-hour time", input: "4:00 PM", bad: true },
  { name: "seconds", input: "4:00:00", bad: true },
  { name: "a comma", input: "4:00,15:00", bad: true },
  { name: "a space inside a time", input: "4 :00", bad: true },
  { name: "full-width characters", input: "\uFF14\uFF1A\uFF10\uFF10", bad: true },
  { name: "one good and one bad time", input: "4:00;25:00", bad: true },
  { name: "a second line", input: "4:00\n5:00", bad: true },
];
for (const { name, input, want, bad } of PARSE) {
  test(`parseSchedule: ${name}`, () => {
    const got = S().parseSchedule(input);
    assert.deepEqual(got.times, bad ? DEFAULTS : want, name);
    if (bad) assert.match(String(got.error || ""), /\S/, `${name}: the reason is shown`);
    else assert.ok(!got.error, `${name}: no error, got ${got.error}`);
  });
}

test("parseSchedule: a caller that edits the default does not change the next answer", () => {
  const first = S().parseSchedule("");
  first.times[0].h = 9;
  first.times.pop();
  assert.deepEqual(S().parseSchedule("").times, DEFAULTS);
});

const LATEST = [
  { name: "exactly at a slot", now: at(1, 10, 3), cadence: "every-slot", want: iso(1, 10, 3) },
  { name: "1 ms before a slot", now: at(1, 10, 2, 59, 59, 999), cadence: "every-slot", want: iso(1, 9, 15) },
  { name: "after the second slot", now: at(1, 10, 15, 1), cadence: "every-slot", want: iso(1, 10, 15) },
  { name: "daily takes the first time only", now: at(1, 10, 15, 1), cadence: "daily", want: iso(1, 10, 3) },
  { name: "weekly takes the first time only", now: at(1, 10, 15, 1), cadence: "weekly", want: iso(1, 10, 3) },
  { name: "the first time is the first written", now: at(1, 10, 9), times: [T15, T3], cadence: "daily", want: iso(1, 9, 15) },
  { name: "every-slot ignores the written order", now: at(1, 10, 9), times: [T15, T3], cadence: "every-slot", want: iso(1, 10, 3) },
  { name: "one time only", now: at(1, 10, 16), times: [T3], cadence: "every-slot", want: iso(1, 10, 3) },
  { name: "across a year", now: at(1, 1, 1), cadence: "every-slot", want: new Date(2025, 11, 31, 15).toISOString() },
  { name: "a time the spring change skips", now: new Date("2026-03-08T07:30:00Z"), times: [{ h: 2, m: 30 }], cadence: "daily", want: "2026-03-08T07:30:00.000Z" },
  { name: "just before that moved time", now: new Date("2026-03-08T07:29:59Z"), times: [{ h: 2, m: 30 }], cadence: "daily", want: "2026-03-07T07:30:00.000Z" },
  { name: "a time the autumn change repeats", now: new Date("2026-11-01T07:00:00Z"), times: [{ h: 1, m: 30 }], cadence: "daily", want: "2026-11-01T05:30:00.000Z" },
  { name: "the day after the autumn change", now: at(11, 2, 3), cadence: "every-slot", want: "2026-11-02T08:00:00.000Z" },
];
for (const { name, now, times, cadence, want } of LATEST) {
  test(`latestSlot: ${name}`, () => {
    assert.equal(at(7, 1, 0).getTimezoneOffset(), 240, "the fixture zone is in effect");
    assert.equal(S().latestSlot({ now, times: times || TIMES, cadence }), want, name);
  });
}

const NEXT = [
  { name: "before the first", now: at(1, 10, 2), want: iso(1, 10, 3) },
  { name: "exactly at a slot is the following one", now: at(1, 10, 3), want: iso(1, 10, 15) },
  { name: "after the last is tomorrow", now: at(1, 10, 15, 1), want: iso(1, 11, 3) },
  { name: "times written in reverse", now: at(1, 10, 2), times: [T15, T3], want: iso(1, 10, 3) },
  { name: "over the spring change", now: at(3, 7, 16), want: "2026-03-08T07:00:00.000Z" },
  { name: "across a year", now: at(12, 31, 23), want: new Date(2027, 0, 1, 3).toISOString() },
];
for (const { name, now, times, want } of NEXT) {
  test(`nextSlot: ${name}`, () => {
    assert.equal(new Date(S().nextSlot({ now, times: times || TIMES })).toISOString(), want, name);
  });
}

const NEW_MARKER = path.join(LOGS, "cron-jobs-install.json");
const OLD_MARKER = path.join(LOGS, "nightly-install.json");
const marker = (times) => JSON.stringify({ v: 1, ts: iso(1, 1, 0), scheduler: "crontab", name: "cron-jobs", times, node: "/n", bash: "/b", root: "/r", repo: "owner/repo" });
const REGISTERED = [
  { name: "the marker's times win", files: { [NEW_MARKER]: marker(["4:00", "16:30"]), [OLD_MARKER]: "{}" }, want: ["4:00", "16:30"] },
  { name: "only the old marker", files: { [OLD_MARKER]: JSON.stringify({ ts: iso(1, 1, 0) }) }, want: ["3:00"] },
  { name: "no marker reads the setting", files: {}, want: ["5:00", "17:00"] },
];
for (const { name, files, want } of REGISTERED) {
  test(`registeredTimes: ${name}`, () => {
    for (const f of [NEW_MARKER, OLD_MARKER]) fs.rmSync(f, { force: true });
    fs.writeFileSync(path.join(ROOT, ".env"), "CRON_JOBS_SCHEDULE=5:00; 17:00\n");
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(f, text);
    const got = S().registeredTimes().map((t) => (typeof t === "string" ? t : `${t.h}:${String(t.m).padStart(2, "0")}`));
    assert.deepEqual(got, want, name);
  });
}

const DOIS = { job: "qcd-kpi", id: "D-OIS", cadence: "every-slot" };
const XFD = { job: "qcd-kpi", id: "Q-XFD", cadence: "daily" };
const RTT = { job: "qcd-kpi", id: "C-RTT", cadence: "weekly" };
const BACKFILL = { job: "qcd-kpi-backfill", id: "qcd-kpi-backfill", cadence: "daily" };
const AUDIT = { job: "audit-test-debt", id: "audit-test-debt", cadence: "daily" };
const ALL = [DOIS, XFD, RTT, BACKFILL, AUDIT];
const SLOT = iso(1, 10, 3);
const row = (id, value, slot = SLOT, attempt = 1) => ({
  kpi_id: id, value, status: value === null ? "unmeasured" : "measured",
  measured_at: new Date(Date.parse(slot) + 120000).toISOString(), schedule_slot: slot, attempt,
});
const started = (t, slot = SLOT, attempt = 1) => ({
  ts: new Date(Date.parse(slot) + 60000).toISOString(), event: "start", run_id: `r${attempt}`, name: t.job, targets: [{ id: t.id, slot, attempt }],
});
const ended = (t, slot = SLOT, attempt = 1, exit_code = 0) => ({
  ts: new Date(Date.parse(slot) + 180000).toISOString(), event: "end", run_id: `r${attempt}`, name: t.job,
  targets: [{ id: t.id, slot, attempt }], exit_code, duration_ms: 120000, stdout_tail: "", stderr_tail: "",
});

const SETTLED = [
  { name: "D-OIS with a value", t: DOIS, ledger: [row("D-OIS", 80)], want: { settled: true, attempts: 1 } },
  { name: "D-OIS with the value 0", t: DOIS, ledger: [row("D-OIS", 0)], want: { settled: true, attempts: 1 } },
  { name: "D-OIS without a value", t: DOIS, ledger: [row("D-OIS", null)], want: { settled: false, attempts: 1 } },
  { name: "D-OIS has only the job's end row", t: DOIS, log: [started(DOIS), ended(DOIS)], want: { settled: false, attempts: 1 } },
  { name: "D-OIS of the other slot of the day", t: DOIS, slot: iso(1, 10, 15), ledger: [row("D-OIS", 80)], want: { settled: false, attempts: 0 } },
  { name: "another KPI's row", t: DOIS, ledger: [row("Q-XFD", 1)], want: { settled: false, attempts: 0 } },
  { name: "a daily KPI that was unmeasured", t: XFD, ledger: [row("Q-XFD", null)], want: { settled: true, attempts: 1 } },
  { name: "a daily KPI that only started", t: XFD, log: [started(XFD)], want: { settled: false, attempts: 1 } },
  { name: "a job with an end row", t: AUDIT, log: [started(AUDIT), ended(AUDIT)], want: { settled: true, attempts: 1 } },
  { name: "a job that failed", t: AUDIT, log: [started(AUDIT), ended(AUDIT, SLOT, 1, 1)], want: { settled: true, attempts: 1 } },
  { name: "a job that only started", t: AUDIT, log: [started(AUDIT)], want: { settled: false, attempts: 1 } },
  { name: "another job's end row", t: AUDIT, log: [ended(BACKFILL)], want: { settled: false, attempts: 0 } },
  { name: "nothing yet", t: AUDIT, want: { settled: false, attempts: 0 } },
  { name: "two start rows of one attempt count once", t: AUDIT, log: [started(AUDIT), started(AUDIT)], want: { settled: false, attempts: 1 } },
  { name: "attempts is the largest number in either source", t: DOIS, ledger: [row("D-OIS", null)], log: [started(DOIS, SLOT, 2), started(DOIS)], want: { settled: false, attempts: 2 }, loose: true },
  { name: "the time changed on the same day", t: XFD, slot: iso(1, 10, 5), ledger: [row("Q-XFD", 1)], want: { settled: true }, loose: true },
  { name: "a job on the day the time changed", t: AUDIT, slot: iso(1, 10, 5), log: [ended(AUDIT)], want: { settled: true }, loose: true },
  { name: "the previous day", t: XFD, slot: iso(1, 11, 3), ledger: [row("Q-XFD", 1)], want: { settled: false, attempts: 0 } },
  { name: "one UTC date but two local dates", t: XFD, slot: iso(1, 11, 5), ledger: [row("Q-XFD", 1, iso(1, 10, 21))], want: { settled: false, attempts: 0 } },
];
for (const { name, t, slot, ledger, log, want, loose } of SETTLED) {
  test(`settled: ${name}`, () => {
    const got = S().settled({ target: t, slot: slot || SLOT, cadence: t.cadence, ledger: ledger || [], log: log || [] });
    // After two attempts "settled" may read either way; only the count and the plan are fixed.
    if (!loose || want.attempts === undefined) assert.equal(got.settled, want.settled, `${name}: settled`);
    if (want.attempts !== undefined) assert.equal(got.attempts, want.attempts, `${name}: attempts`);
  });
}

const ON = { RUN_QCD_KPI: { on: true }, RUN_AUDIT_TEST_DEBT: { on: true } };
const plan = (o) => S().plan({ times: TIMES, ledger: [], log: [], gates: ON, carried: [], targets: ALL, ...o });
const flat = (groups) => groups.flatMap((g) => g.targets.map((t) => `${g.job}/${t.id}@${t.slot}#${t.attempt}`)).sort();
const key = (t, slot, attempt = 1) => `${t.job}/${t.id}@${slot}#${attempt}`;
const all = (slot, attempt = 1) => ALL.map((t) => key(t, slot, attempt)).sort();
const lastWeek = row("C-RTT", 5, iso(1, 6, 3));

const PLAN = [
  { name: "a fresh PC plans every target once", now: at(1, 10, 3, 1), want: all(SLOT) },
  { name: "a wake at 9:00 runs the 3:00 slot", now: at(1, 10, 9), ledger: [row("D-OIS", 1, iso(1, 9, 15)), row("Q-XFD", 1, iso(1, 9, 3))], want: all(SLOT) },
  { name: "crontab's missed 3:00 is caught up at 15:00", now: at(1, 10, 15), want: [key(DOIS, iso(1, 10, 15)), ...ALL.slice(1).map((t) => key(t, SLOT))].sort() },
  { name: "two days off plan the newest slot only", now: at(1, 12, 9), ledger: [row("D-OIS", 1), row("Q-XFD", 1)], log: [ended(AUDIT)], targets: [DOIS, XFD, AUDIT], want: [DOIS, XFD, AUDIT].map((t) => key(t, iso(1, 12, 3))).sort() },
  { name: "15:00 repeats D-OIS only", now: at(1, 10, 15, 1), ledger: [row("D-OIS", 1), row("Q-XFD", null), row("C-RTT", null)], log: [ended(BACKFILL), ended(AUDIT)], want: [key(DOIS, iso(1, 10, 15))] },
  { name: "D-OIS without a value is retried", now: at(1, 10, 3, 9), targets: [DOIS], ledger: [row("D-OIS", null)], want: [key(DOIS, SLOT, 2)] },
  { name: "D-OIS stops after two empty attempts", now: at(1, 10, 3, 9), targets: [DOIS], ledger: [row("D-OIS", null), row("D-OIS", null, SLOT, 2)], want: [] },
  { name: "a killed job is retried once", now: at(1, 10, 3, 9), targets: [XFD, AUDIT], log: [started(XFD), started(AUDIT)], want: [key(XFD, SLOT, 2), key(AUDIT, SLOT, 2)].sort() },
  { name: "a job killed twice is left", now: at(1, 10, 3, 9), targets: [XFD, AUDIT], log: [1, 2].flatMap((n) => [started(XFD, SLOT, n), started(AUDIT, SLOT, n)]), want: [] },
  { name: "two start rows of attempt 1 leave attempt 2", now: at(1, 10, 3, 9), targets: [AUDIT], log: [started(AUDIT), started(AUDIT)], want: [key(AUDIT, SLOT, 2)] },
  { name: "attempts of an earlier slot do not count", now: at(1, 10, 3, 9), targets: [AUDIT], log: [1, 2].map((n) => started(AUDIT, iso(1, 9, 3), n)), want: [key(AUDIT, SLOT)] },
  { name: "the QCD gate off", now: at(1, 10, 3), gates: { ...ON, RUN_QCD_KPI: { on: false } }, want: [key(AUDIT, SLOT)] },
  { name: "the audit gate off", now: at(1, 10, 3), gates: { ...ON, RUN_AUDIT_TEST_DEBT: { on: false } }, want: ALL.slice(0, 4).map((t) => key(t, SLOT)).sort() },
  { name: "a weekly KPI 4 days on is not due", now: at(1, 10, 3, 1), targets: [RTT], ledger: [lastWeek], want: [] },
  { name: "a weekly KPI 6 days on is not due", now: at(1, 12, 3, 1), targets: [RTT], ledger: [lastWeek], want: [] },
  { name: "a weekly KPI 7 days on is due at the first time", now: at(1, 13, 15, 1), targets: [RTT], ledger: [lastWeek], want: [key(RTT, iso(1, 13, 3))] },
  { name: "a carried slot is kept beside the newest one", now: at(1, 11, 3, 1), targets: [DOIS], carried: [iso(1, 10, 15)], want: [key(DOIS, iso(1, 10, 15)), key(DOIS, iso(1, 11, 3))].sort() },
  { name: "a carried slot that is settled", now: at(1, 11, 3, 1), targets: [DOIS], carried: [iso(1, 10, 15)], ledger: [row("D-OIS", 1, iso(1, 10, 15))], want: [key(DOIS, iso(1, 11, 3))] },
  { name: "an old log row settles the slot it started in", now: at(1, 10, 9), targets: [AUDIT], log: [{ ts: iso(1, 10, 3, 10), name: "audit-test-debt", duration_ms: 300000, exit_code: 1 }], want: [] },
  { name: "an old log row that started before the slot", now: at(1, 10, 9), targets: [AUDIT], log: [{ ts: iso(1, 10, 3, 5), name: "audit-test-debt", duration_ms: 600000, exit_code: 0 }], want: [key(AUDIT, SLOT)] },
  { name: "an old ledger row takes the slot before it", now: at(1, 10, 9), targets: [DOIS, XFD], ledger: [{ kpi_id: "D-OIS", value: null, status: "unmeasured", measured_at: iso(1, 10, 3, 5) }, { kpi_id: "Q-XFD", value: null, status: "unmeasured", measured_at: iso(1, 10, 3, 5) }], want: [key(DOIS, SLOT, 2)] },
  { name: "an old ledger row just before the slot", now: at(1, 10, 9), targets: [DOIS], ledger: [{ kpi_id: "D-OIS", value: 9, status: "measured", measured_at: iso(1, 10, 2, 59) }], want: [key(DOIS, SLOT)] },
];
for (const { name, want, ...o } of PLAN) {
  test(`plan: ${name}`, () => assert.deepEqual(flat(plan(o)), want, name));
}

// Only a measured or an empty row starts a new week, counted from its measured_at.
const missed = (d) => row("C-RTT", null, iso(1, d, 3));
const emptyRow = (d) => ({ ...missed(d), status: "empty" });
const WEEKLY = [
  { name: "unmeasured, later in the same slot", now: at(1, 13, 15, 1), ledger: [lastWeek, missed(13)], want: [] },
  { name: "8 days after a value, unmeasured the day before", now: at(1, 14, 3, 1), ledger: [lastWeek, missed(13)], want: [key(RTT, iso(1, 14, 3))] },
  { name: "never a value, unmeasured the day before", now: at(1, 11, 3, 1), ledger: [missed(10)], want: [key(RTT, iso(1, 11, 3))] },
  { name: "an unmeasured row does not hide a value of this week", now: at(1, 9, 3, 1), ledger: [lastWeek, missed(8)], want: [] },
  { name: "the day after an empty row", now: at(1, 11, 3, 1), ledger: [emptyRow(10)], want: [] },
  { name: "8 days after an empty row, unmeasured the day before", now: at(1, 14, 3, 1), ledger: [emptyRow(6), missed(13)], want: [key(RTT, iso(1, 14, 3))] },
  { name: "a slot measured late counts from measured_at", now: at(1, 13, 3, 1), ledger: [{ ...lastWeek, measured_at: iso(1, 6, 22) }], want: [] },
];
for (const { name, want, ...o } of WEEKLY) {
  test(`plan weekly: ${name}`, () => assert.deepEqual(flat(plan({ targets: [RTT], ...o })), want, name));
}

const OTHER = { job: "other-job", id: "other-job", cadence: "daily" };
const GATES = [
  { name: "the key is off, the job's table gate on", t: { ...AUDIT, key: "RUN_OTHER" }, gates: { ...ON, RUN_OTHER: { on: false } }, runs: false },
  { name: "the key is on, the job's table gate off", t: { ...AUDIT, key: "RUN_OTHER" }, gates: { RUN_AUDIT_TEST_DEBT: { on: false }, RUN_OTHER: { on: true } }, runs: true },
  { name: "the key's gate was not passed, the job's table gate on", t: { ...AUDIT, key: "RUN_OTHER" }, gates: ON, runs: false },
  { name: "a job outside the table, its key on", t: { ...OTHER, key: "RUN_OTHER" }, gates: { RUN_OTHER: { on: true } }, runs: true },
  { name: "a job outside the table, its key off", t: { ...OTHER, key: "RUN_OTHER" }, gates: { ...ON, RUN_OTHER: { on: false } }, runs: false },
  { name: "a job outside the table without a key", t: OTHER, gates: { ...ON, RUN_OTHER: { on: true } }, runs: false },
];
for (const { name, t, gates, runs } of GATES) {
  test(`plan gate: ${name}`, () => {
    assert.deepEqual(flat(plan({ now: at(1, 10, 3, 1), targets: [t], gates })), runs ? [key(t, SLOT)] : [], name);
  });
}

test("plan: D-OIS leads whatever the order of the targets", () => {
  const groups = plan({ now: at(1, 10, 3), targets: [AUDIT, BACKFILL, RTT, XFD, DOIS] });
  assert.equal(groups[0].job, "qcd-kpi");
  assert.ok(groups[0].targets.some((t) => t.id === "D-OIS"));
});

test("plan: carried D-OIS slots run oldest first and never twice in one command", () => {
  const groups = plan({ now: at(1, 11, 3, 1), carried: [iso(1, 10, 15)] });
  const targets = groups.flatMap((g) => g.targets);
  assert.deepEqual(targets.filter((t) => t.id === "D-OIS").map((t) => t.slot), [iso(1, 10, 15), iso(1, 11, 3)]);
  assert.deepEqual([...new Set(targets.filter((t) => t.id !== "D-OIS").map((t) => t.slot))], [iso(1, 11, 3)], "15:00 is no slot of a once-a-day target");
  for (const g of groups) assert.equal(new Set(g.targets.map((t) => t.id)).size, g.targets.length, `${g.job} names an id twice`);
});
