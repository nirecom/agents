#!/usr/bin/env node
// tests/bin/feature-3172-jev-report-step-keys.js
// Tests: bin/jev-report, bin/lib/jev-report-aggregate/step-keys.js
// Tags: TL2, bin, jev, report, decision-log, continuation, question-on-stop, step-keys, scope:issue-specific, pwsh-not-required
// #3172 Step 7: with --point, jev-report adds a step x key section over the last N days (--days,
// default 14): judged (the key has a probability) and intervened (the key is in final.keys) per
// step and key, the unjudged records (probabilities null) per direction, and the intervened records
// as (ts, session_id, step). --direction and --key narrow it; the section is point-independent.
// JSON contract fixed here: step_keys = {days, steps: {step: {key: {judged, intervened}}},
// unjudged: {direction: n}, intervened: [{ts, session_id, step}]}.
// TL3 gap: none; the report reads local files only and runs here as the real CLI.
"use strict";

const { caseBegin, caseEnd, isolate } = require("../lib/harness");
const assert = require("node:assert");
const { after, test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const F = require("../hooks/feature-2461-jev/fixture");

const restore = isolate();
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "f3172rk-"));
after(() => {
  restore();
  try { fs.rmSync(ROOT, { recursive: true, force: true }); } catch (_e) { /* best effort on Windows */ }
});

const { DECISION_RECORD_VERSION } = require(F.lib("hooks/lib/jev/decision-record.js"));
const REPORT = path.join(F.REPO, "bin", "jev-report");
const Q = "plain-text-question";
const ANN = "announced-next-action";
const WORK = "work-remaining";
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

// rec({days, point, direction, step, sid, probs, keys}) -> one hook-path v2 decision record.
function rec({ days, point = "continuation", direction, step, sid, probs, keys = [] }) {
  return {
    version: DECISION_RECORD_VERSION, record_type: "decision", ts: ago(days), point, mode: "production",
    adopted: probs ? "jev" : null, threshold: { true: 0.9, false: null }, session_id: sid, step,
    judged_in: { kind: "hook", name: "stop-premature-stop-guard" },
    final: { direction, intervene: keys.length > 0, keys },
    jev: { status: probs ? "ok" : "idle", probabilities: probs }, fallback_reason: probs ? null : "no-transcript",
  };
}
const RECS = [
  rec({ days: 2, direction: "continue-and-question-on-stop", step: "write_code", sid: "sid-r1", probs: { [Q]: 0.97, [ANN]: 0.1, [WORK]: 0.2 }, keys: [Q] }),
  rec({ days: 5, direction: "question-on-stop", step: "research", sid: "sid-r2", probs: { [Q]: 0.1 } }),
  rec({ days: 20, direction: "question-on-stop", step: "write_tests", sid: "sid-r3", probs: { [Q]: 0.95 }, keys: [Q] }),
  rec({ days: 3, direction: "continue-and-question-on-stop", step: "write_code", sid: "sid-r4", probs: null }),
  rec({ days: 1, direction: "continue-on-stop", step: "pre_final_report_gate", sid: "sid-r5", probs: { [ANN]: 0.1, [WORK]: 0.95 }, keys: [WORK] }),
  rec({ days: 40, direction: "question-on-stop", step: "review_code", sid: "sid-r6", probs: { [Q]: 0.99 }, keys: [Q] }),
  rec({ days: 1, point: "detail-skip", direction: "skip", step: "detail", sid: "sid-r7", probs: { "s1-small": 0.95 }, keys: ["s1-small"] }),
];
const writeLog = (p, recs) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, recs.map((r) => JSON.stringify(r)).join("\n") + "\n"); };
let n = 0;
function seeded(recs = RECS) {
  const sc = F.scene(ROOT, `s${++n}`);
  writeLog(sc.log, recs);
  return sc;
}
const runReport = (sc, args) => F.run(sc, null, [REPORT, "--no-sweep", ...args], { extra: { JEV: "off" } });
// stepKeys(sc, args) -> the step_keys section of the --json report.
function stepKeys(sc, args) {
  const o = runReport(sc, ["--json", ...args]);
  assert.strictEqual(o.status, 0, o.stderr.slice(0, 400));
  const r = JSON.parse(o.stdout);
  assert.ok(r.step_keys, `step_keys present (keys ${Object.keys(r).join(",")})`);
  return r.step_keys;
}
const sids = (sk) => sk.intervened.map((x) => x.session_id).sort();
// listingMatchesSource(sk, recs): every intervened item carries its own record's ts and step (the
// intervened records all have distinct steps, so a swapped or constant step fails).
function listingMatchesSource(sk, recs = RECS) {
  for (const x of sk.intervened) {
    assert.deepStrictEqual(Object.keys(x).sort(), ["session_id", "step", "ts"]);
    const src = recs.find((r) => r.session_id === x.session_id);
    assert.ok(src, `a source record for ${x.session_id}`);
    assert.strictEqual(x.ts, src.ts, `ts of ${x.session_id}`);
    assert.strictEqual(x.step, src.step, `step of ${x.session_id}`);
  }
}

caseBegin("window-and-counts", "bin/lib/jev-report-aggregate/step-keys.js");
test("default 14 days: judged / intervened per step and key, unjudged per direction, intervened listing", () => {
  const sk = stepKeys(seeded(), ["--point", "continuation"]);
  assert.strictEqual(sk.days, 14);
  assert.deepStrictEqual(sk.steps, {
    write_code: { [Q]: { judged: 1, intervened: 1 }, [ANN]: { judged: 1, intervened: 0 }, [WORK]: { judged: 1, intervened: 0 } },
    research: { [Q]: { judged: 1, intervened: 0 } },
    pre_final_report_gate: { [ANN]: { judged: 1, intervened: 0 }, [WORK]: { judged: 1, intervened: 1 } },
  });
  assert.deepStrictEqual(sk.unjudged, { "continue-and-question-on-stop": 1 });
  assert.deepStrictEqual(sids(sk), ["sid-r1", "sid-r5"]);
  listingMatchesSource(sk);
});
test("--days 30 takes in the 20-day-old record but not the 40-day-old one", () => {
  const sk = stepKeys(seeded(), ["--point", "continuation", "--days", "30"]);
  assert.strictEqual(sk.days, 30);
  assert.deepStrictEqual(sk.steps.write_code[Q], { judged: 1, intervened: 1 });
  assert.deepStrictEqual(sk.steps.write_tests, { [Q]: { judged: 1, intervened: 1 } });
  assert.deepStrictEqual(sids(sk), ["sid-r1", "sid-r3", "sid-r5"]);
  listingMatchesSource(sk);
});
test("idempotent: the same log gives the same section twice", () => {
  const sc = seeded();
  assert.deepStrictEqual(stepKeys(sc, ["--point", "continuation"]), stepKeys(sc, ["--point", "continuation"]));
});
caseEnd();

caseBegin("days-scopes-step-keys-only", "bin/jev-report");
// report(sc, args) -> {rest, sk}: the --json report split into step_keys and every other section.
function report(sc, args) {
  const o = runReport(sc, ["--json", "--point", "continuation", ...args]);
  assert.strictEqual(o.status, 0, o.stderr.slice(0, 400));
  const { step_keys: sk, ...rest } = JSON.parse(o.stdout);
  assert.ok(sk, "step_keys present");
  assert.ok(Object.keys(rest).length > 0, "other sections present");
  return { rest, sk };
}
test("--days narrows step_keys only; the other sections stay over the whole log", () => {
  const sc = seeded();
  const dflt = report(sc, []);
  const d14 = report(sc, ["--days", "14"]);
  const all = report(sc, ["--days", "100000"]);
  assert.deepStrictEqual(d14.rest, dflt.rest, "no --days and --days 14: same other sections");
  assert.deepStrictEqual(all.rest, dflt.rest, "a wider window leaves the other sections unchanged");
  assert.deepStrictEqual(sids(d14.sk), ["sid-r1", "sid-r5"], "step_keys keeps only the last 14 days");
  assert.deepStrictEqual(sids(all.sk), ["sid-r1", "sid-r3", "sid-r5", "sid-r6"], "control: the wider window differs");
  const recent = report(seeded(RECS.filter((x) => Date.now() - Date.parse(x.ts) < 14 * DAY)), []);
  assert.deepStrictEqual(recent.sk.steps, d14.sk.steps, "premise: the same step_keys without the old records");
  assert.notDeepStrictEqual(recent.rest, d14.rest, "the old records still count in the other sections");
});
caseEnd();

caseBegin("filters", "bin/lib/jev-report-aggregate/step-keys.js");
test("--direction question-on-stop counts only that direction's records", () => {
  const sk = stepKeys(seeded(), ["--point", "continuation", "--direction", "question-on-stop"]);
  assert.deepStrictEqual(sk.steps, { research: { [Q]: { judged: 1, intervened: 0 } } });
  assert.deepStrictEqual(sk.unjudged, {});
  assert.deepStrictEqual(sk.intervened, []);
});
test("--key plain-text-question counts only that key", () => {
  const sk = stepKeys(seeded(), ["--point", "continuation", "--key", Q]);
  assert.deepStrictEqual(sk.steps, {
    write_code: { [Q]: { judged: 1, intervened: 1 } },
    research: { [Q]: { judged: 1, intervened: 0 } },
  });
  assert.deepStrictEqual(sids(sk), ["sid-r1"]);
});
test("another point is counted the same way and only under its own --point", () => {
  const sk = stepKeys(seeded(), ["--point", "detail-skip"]);
  assert.deepStrictEqual(sk.steps, { detail: { "s1-small": { judged: 1, intervened: 1 } } });
  assert.deepStrictEqual(sids(sk), ["sid-r7"]);
  listingMatchesSource(sk);
  assert.ok(!sids(stepKeys(seeded(), ["--point", "continuation"])).includes("sid-r7"));
});
caseEnd();

caseBegin("section-presence-and-text", "bin/jev-report");
test("without --point there is no step_keys section (json) and no listing (text)", () => {
  const sc = seeded();
  const o = runReport(sc, ["--json"]);
  assert.strictEqual(o.status, 0, o.stderr.slice(0, 400));
  assert.strictEqual(JSON.parse(o.stdout).step_keys, undefined);
  const t = runReport(sc, []);
  assert.strictEqual(t.status, 0);
  assert.ok(!t.stdout.includes("sid-r1"), "no intervened listing without --point");
});
test("text with --point lists the intervened records only", () => {
  const t = runReport(seeded(), ["--point", "continuation"]);
  assert.strictEqual(t.status, 0, t.stderr.slice(0, 400));
  for (const s of ["sid-r1", "sid-r5"]) assert.ok(t.stdout.includes(s), `${s} listed`);
  for (const s of ["sid-r2", "sid-r4", "sid-r6"]) assert.ok(!t.stdout.includes(s), `${s} not listed`);
});
test("text output is sanitized: control characters in step / session_id never reach the terminal or forge lines", () => {
  const evil = rec({ days: 1, direction: "question-on-stop", step: "\u001b[31mwrite_code\nFORGED-STEP", sid: "sid-evil\u0007\r\nFORGED-SID", probs: { [Q]: 0.97 }, keys: [Q] });
  const t = runReport(seeded([evil]), ["--point", "continuation"]);
  assert.strictEqual(t.status, 0, t.stderr.slice(0, 400));
  assert.ok(t.stdout.includes("sid-evil"), "the record is still listed");
  // eslint-disable-next-line no-control-regex
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(t.stdout.replace(/\r\n/g, "\n")), "no control characters");
  assert.ok(!t.stdout.split("\n").some((l) => /^\s*FORGED-/.test(l)), "no forged line");
});
caseEnd();

caseBegin("invalid-days", "bin/jev-report");
test("control: --days 7 is accepted (exit 0), so the rejections below are about the value", () => {
  assert.strictEqual(stepKeys(seeded(), ["--point", "continuation", "--days", "7"]).days, 7);
});
test("inside the bound: --days 100000 is accepted and counts every record of the log", () => {
  const sk = stepKeys(seeded(), ["--point", "continuation", "--days", "100000"]);
  assert.strictEqual(sk.days, 100000);
  assert.deepStrictEqual(sids(sk), ["sid-r1", "sid-r3", "sid-r5", "sid-r6"]);
  listingMatchesSource(sk);
});
// "9" x 400 is Infinity as a Number: past the safe-integer bound, so it is rejected like the others.
for (const [label, bad] of [["abc", "abc"], ["-1", "-1"], ["0", "0"], ["9 x 400 (beyond MAX_SAFE_INTEGER)", "9".repeat(400)]]) {
  test(`--days ${label} exits 2 with the usage`, () => {
    const o = runReport(seeded(), ["--point", "continuation", "--days", bad]);
    assert.strictEqual(o.status, 2, `stdout ${o.stdout.slice(0, 200)}`);
    assert.ok(/usage/i.test(o.stderr));
  });
}
caseEnd();
