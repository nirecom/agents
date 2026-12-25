"use strict";
// Private part of tests/bin/feature-2938-review-rounds.js (Pattern A): the single-writer, retired-CLI,
// --no-park, has-run and replay cases. Each export registers one node:test case; the entry file owns
// the case markers and runs isolate() before any of these is called.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");

const D = "detail-plan";
const RR = "bin/lib/codex-review-loop/review-rounds.js";
const STORE = "bin/lib/codex-review-loop/review-rounds-store.js";
const ok = (r, what) => assert.strictEqual(r.status, 0, `${what}: ${r.err}`);

const CODE_EXT = /\.(js|cjs|mjs|sh)$/;
function codeFiles(dir, out = []) {
  for (const e of fs.readdirSync(F.rel(dir), { withFileTypes: true })) {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules") codeFiles(p, out); continue; }
    if (CODE_EXT.test(e.name) || (dir === "bin" && !path.extname(e.name))) out.push(p);
  }
  return out;
}
const src = (p) => fs.readFileSync(F.rel(p), "utf8");

exports.storeIsTheOnlyWriter = () => test("t4-10-store-is-the-only-writer-of-the-record", () => {
  const code = ["bin", "hooks", "skills"].flatMap((d) => codeFiles(d));
  assert.deepStrictEqual(code.filter((p) => src(p).includes("review-rounds.jsonl")), [STORE], "only the store names the record file");
  assert.strictEqual(typeof F.mod(STORE).appendRow, "function", "the store exports appendRow");
  for (const p of ["bin/review-rounds", RR]) {
    assert.doesNotMatch(src(p), /appendFileSync|writeFileSync|createWriteStream/, `${p} writes through appendRow only`);
  }
  assert.ok(!fs.existsSync(F.rel("bin/lib/codex-review-loop/state-interval.js")), "state-interval.js is deleted");
  assert.deepStrictEqual(code.filter((p) => /state-interval/.test(src(p))), [], "nothing requires state-interval");
});

exports.everyWriterFillsTheFields = () => test("t4-10-every-writer-fills-the-v2-fields", () => {
  F.seed("c10");
  F.append("c10", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.fallback("c10", D, 2, "NEEDS_REVISION");
  const rs = F.rows("c10", D);
  assert.strictEqual(rs.length, 2);
  for (const r of rs) {
    for (const k of ["reentry", "reentry_cause", "round", "state_sid", "event_seq", "writer_sid", "at"]) {
      assert.ok(r[k] !== undefined && r[k] !== null, `${r.source} row has ${k}`);
    }
  }
});

exports.cliHasNoRetiredCommands = () => test("t4-11-cli-has-no-retired-commands", () => {
  F.seed("c11");
  const retired = [["stage-fallback"], ["record-fallback", "--verdict", "NEEDS_REVISION"], ["discard-fallback", "--reason", "x"],
    ["derive-ext", "--counter-round", "2"], ["interval", "--since-at", "2026-01-01T00:00:00.000Z"], ["older-input", "--fingerprint", F.FP.a]];
  for (const cmd of retired) {
    const r = F.rr([...cmd, "--session", "c11", "--format", D]);
    assert.strictEqual(r.status, 2, `${cmd[0]} is not a command any more: ${r.err}`);
    assert.match(r.err, /usage: review-rounds </, `${cmd[0]}: refused as an unknown command`);
    assert.ok(!r.err.split("usage:")[1].includes(cmd[0]), `${cmd[0]} is not listed in the usage`);
  }
  const usage = F.rr(["no-such-command"]);
  assert.match(usage.err.split("usage:")[1] || "", /next-round/, "next-round is listed in the usage");
  const ctl = fs.existsSync(F.ctlDir("c11")) ? fs.readdirSync(F.ctlDir("c11")) : [];
  assert.deepStrictEqual(ctl.filter((n) => /fallback-(pending|discarded)/.test(n)), [], "nothing is staged");
  assert.strictEqual(F.rows("c11", D).length, 0);
});

// noParkRun(sid, extra) — preflight, then an append that meets a directory at the record path.
function noParkRun(sid, extra) {
  F.seed(sid);
  const pf = F.rr(["preflight", "--session", sid, "--format", D]);
  ok(pf, "preflight");
  const runId = pf.out.trim();
  fs.rmSync(F.recPath(sid, D), { force: true });
  fs.mkdirSync(F.recPath(sid, D));
  const r = F.rr(["append", "--session", sid, "--format", D, "--counter-round", 1, "--exit", 1,
    "--verdict", "NEEDS_REVISION", "--source", "cc-fallback", "--run-id", runId, "--scope", "full", ...extra]);
  fs.rmSync(F.recPath(sid, D), { recursive: true, force: true });
  const names = fs.readdirSync(F.ctlDir(sid));
  return { r, inflight: names.filter((n) => n.includes(`inflight-${runId}`)), parked: names.filter((n) => n.endsWith("-unrecorded.jsonl")) };
}

exports.noParkClosesInflight = () => test("t4-16-append-no-park-closes-the-inflight-and-parks-nothing", () => {
  const n = noParkRun("c16n", ["--no-park"]);
  assert.strictEqual(n.r.status, 4, `a failed --no-park append is a HALT (4), not a park (5): ${n.r.err}`);
  assert.deepStrictEqual([n.inflight, n.parked], [[], []], "the inflight is closed and no row is parked");
  ok(F.rr(["preflight", "--session", "c16n", "--format", D]), "the next preflight");
  assert.strictEqual(F.rows("c16n", D).length, 0, "the next preflight replays no row");
});

exports.withoutNoParkParks = () => test("t4-16-append-without-no-park-still-parks", () => {
  const p = noParkRun("c16p", []);
  assert.strictEqual(p.r.status, 5, `a failed append parks the row (5): ${p.r.err}`);
  assert.deepStrictEqual([p.inflight, p.parked.length], [[], 1], "the inflight is closed and the row is parked");
  ok(F.rr(["preflight", "--session", "c16p", "--format", D]), "the next preflight");
  assert.strictEqual(F.rows("c16p", D).length, 1, "the next preflight replays the parked row");
  // #2929 Step 7: the replayed row is a schema-v3 row and keeps the scope it was parked with.
  const last = F.lastRow("c16p", D);
  assert.deepStrictEqual([last.round, last.schema_version, last.scope], [1, 3, "full"]);
});

// #2478 C1: has-run tells the loop whether its --no-park append landed although the CLI failed.
const hasRun = (sid, fmt, extra) => F.rr(["has-run", "--session", sid, "--format", fmt, ...extra]);

exports.hasRunLanded = () => test("t4-17-has-run-reports-a-landed-run-id", () => {
  F.seed("c17");
  F.append("c17", D, 1, 1, "NEEDS_REVISION", { source: "cc-fallback" });
  const runId = F.lastRow("c17", D).run_id;
  const r = hasRun("c17", D, ["--run-id", runId]);
  ok(r, "has-run");
  assert.strictEqual(r.out.trim(), "recorded=1", "the run's row is in the record");
  const store = F.mod(STORE);
  assert.strictEqual(typeof store.hasRun, "function", "the store exports hasRun");
  assert.strictEqual(store.hasRun({ sid: "c17", format: D, runId }), true, "hasRun finds the run's row");
});

exports.hasRunAbsent = () => test("t4-17-has-run-reports-an-absent-run-id", () => {
  F.seed("c17a");
  F.append("c17a", D, 1, 1, "NEEDS_REVISION");
  const unknown = hasRun("c17a", D, ["--run-id", "0fdeadbeef"]);
  ok(unknown, "has-run for an unknown run id");
  assert.strictEqual(unknown.out.trim(), "recorded=0", "no row carries that run id");
  const none = hasRun("c17a", "test-review", ["--run-id", "0fdeadbeef"]);
  ok(none, "has-run for a format without a record file");
  assert.strictEqual(none.out.trim(), "recorded=0", "no record file is no row");
});

exports.hasRunUsage = () => test("t4-17-has-run-without-run-id-is-a-usage-error", () => {
  F.seed("c17u");
  const r = hasRun("c17u", D, []);
  assert.strictEqual(r.status, 2, `has-run without --run-id: ${r.err}`);
  assert.match(r.err, /--run-id is required/, "refused for the missing --run-id, not as an unknown command");
});

exports.hasRunUnreadable = () => test("t4-17-has-run-on-an-unreadable-record-halts", () => {
  F.seed("c17h");
  fs.mkdirSync(F.recPath("c17h", D), { recursive: true });
  const r = hasRun("c17h", D, ["--run-id", "0fdeadbeef"]);
  fs.rmSync(F.recPath("c17h", D), { recursive: true, force: true });
  assert.strictEqual(r.status, 4, `an unreadable record cannot answer (4), never recorded=0: ${r.err}`);
  assert.doesNotMatch(r.out, /recorded=/, "no answer is printed");
});

exports.replayKeepsParkTimeReentry = () => test("t4-18-replayed-row-keeps-its-park-time-reentry", () => {
  const sid = "c18";
  F.seed(sid);
  F.reentry(sid, "detail", "reset", "c18-1");
  const p = noParkRun(sid, []);
  assert.strictEqual(p.r.status, 5, `precondition: the reentry-1 round is parked (5): ${p.r.err}`);
  F.reentry(sid, "detail", "audit-block", "c18-2");
  ok(F.rr(["preflight", "--session", sid, "--format", D]), "the preflight after the reentry replays the parked row");
  const r = F.lastRow(sid, D);
  assert.deepStrictEqual([F.rows(sid, D).length, r.round], [1, 1], "the parked round is replayed once");
  assert.deepStrictEqual([r.reentry, r.reentry_cause], [1, "reset"], "the replayed row keeps the park-time reentry and cause");
  const n = F.nextRound(sid, D);
  ok(n, "next-round after the replay");
  assert.deepStrictEqual([n.round, n.reentry], ["1", "2"], "the replayed round is not counted in the new reentry");
});
