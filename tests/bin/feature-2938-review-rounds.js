"use strict";
// Tests: bin/lib/codex-review-loop/review-rounds.js, bin/lib/codex-review-loop/review-rounds-store.js, bin/review-rounds, hooks/workflow-state/reentry/index.js
// Tags: feature-2938, feature-2478, feature-3143, review-rounds, review-record, reentry, no-park, has-run, scope:issue-specific, TL1, issue-3038
// #2938 T4: the review record writes one row per round through appendRow; the single writer,
// has-run, --no-park and the torn tail. #3143: rows are schema v2 — reentry / reentry_cause come
// from the state's step_reentry events, round is the loop's round; the dedup key is
// (reentry, round), a legacy (v1) row is one reentry-0 round, summarizeRows honours openAt,
// next-round derives the round, an unreadable state writes nothing, a held step stops preflight.
const { caseBegin, caseEnd, isolate } = require("../lib/harness");

const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { after, test } = require("node:test");
const F = require("./feature-2938-review-rounds/fixture");

const restore = isolate();
after(() => restore());

const D = "detail-plan";
const RR = "bin/lib/codex-review-loop/review-rounds.js";
const pick = (rs, k) => rs.map((r) => r[k]);
const ok = (r, what) => assert.strictEqual(r.status, 0, `${what}: ${r.err}`);
// roundsInReentry may return the rounds or their count; both read as a count here.
const count = (v) => (Array.isArray(v) ? v.length : v);
// v2(reentry, round, o) — one synthetic schema-v2 row for the pure functions.
const v2 = (reentry, round, o = {}) => Object.assign({
  schema_version: 2, format: D, reentry, reentry_cause: reentry ? "reset" : "", round, state_sid: "p",
  event_seq: 1, fingerprint: null, fingerprint_changed: null, verdict: "NEEDS_REVISION", exit: 1,
  source: "codex", run_id: null, writer_sid: "p", at: "2026-01-01T00:00:00.000Z",
}, o);
const RETIRED = ["loop_cycle", "row_no", "counter_round", "kind", "route", "interval_basis", "interval_kinds"];

caseBegin("t4-1-v2-row-carries-reentry-and-round", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-1-v2-row-carries-reentry-and-round", () => {
  const sid = "k1";
  F.seed(sid);
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { fp: F.FP.b });
  F.append(sid, D, 3, 1, "NEEDS_REVISION");
  const rs = F.rows(sid, D);
  assert.deepStrictEqual(pick(rs, "round"), [1, 2, 3], "round is the loop's round");
  assert.deepStrictEqual(pick(rs, "reentry"), [0, 0, 0], "no step_reentry event -> reentry 0");
  assert.deepStrictEqual(pick(rs, "reentry_cause"), ["", "", ""], "reentry 0 -> an empty cause");
  assert.deepStrictEqual(pick(rs, "fingerprint_changed"), [null, true, null]);
  assert.strictEqual(rs[2].fingerprint, null, "no --fingerprint is a null fingerprint");
  assert.strictEqual(rs[2].event_seq, F.headSeq(sid), "event_seq is the state head at append time");
  assert.ok(rs.every((r) => r.schema_version === 2 && r.format === D && r.source === "codex" && r.state_sid === sid));
  for (const k of RETIRED) assert.ok(rs.every((r) => !(k in r)), `the retired column ${k} is not written`);
});
caseEnd();

caseBegin("t4-2-reentry-and-cause-come-from-step-reentry-events", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-2-reentry-and-cause-come-from-step-reentry-events", () => {
  const cases = [
    ["k2d", D, "detail", "reset"],
    ["k2s", "security-plan", "detail", "reset"],
    ["k2t", "test-review", "review_tests", "stale-test-review"],
    ["k2o", "outline-plan", "outline", "audit-block"],
    ["k2c", "security-code", "review_security", "reset"],
  ];
  for (const [sid, fmt, step, cause] of cases) {
    F.seed(sid);
    F.append(sid, fmt, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
    F.reentry(sid, step, cause, `${sid}-t1`);
    F.append(sid, fmt, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
    const r = F.lastRow(sid, fmt);
    assert.deepStrictEqual([r.reentry, r.reentry_cause, r.round], [1, cause, 1], `${fmt} maps to ${step}`);
  }
});
caseEnd();

caseBegin("t4-3-only-step-reentry-moves-the-reentry", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-3-only-step-reentry-moves-the-reentry", () => {
  const sid = "k3";
  F.seed(sid);
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.writeCode(sid);
  F.neutral(sid);
  F.reset(sid);
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { fp: F.FP.a });
  assert.strictEqual(F.lastRow(sid, D).reentry, 0, "write_code, a neutral step and a bare reset event are no reentry");
  F.reentry(sid, "outline", "reset", "k3-other-step");
  F.append(sid, D, 3, 1, "NEEDS_REVISION", { fp: F.FP.a });
  assert.strictEqual(F.lastRow(sid, D).reentry, 0, "a reentry of another step is not this format's");
  F.reentry(sid, "detail", "reset", "k3-a");
  F.reentry(sid, "detail", "reset", "k3-a");
  F.reentry(sid, "detail", "audit-block", "k3-b");
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  const r = F.lastRow(sid, D);
  assert.strictEqual(r.reentry, 2, "one event per trigger id: the repeated trigger counts once");
  assert.strictEqual(r.reentry_cause, "audit-block", "the cause is the latest event's");
});
caseEnd();

caseBegin("t4-4-absent-and-unreadable-state", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-4-absent-and-unreadable-state", () => {
  F.append("k4a", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  assert.deepStrictEqual([F.lastRow("k4a", D).reentry, F.lastRow("k4a", D).reentry_cause], [0, ""], "no state file -> reentry 0");

  F.seed("k4c");
  F.reentry("k4c", "detail", "reset", "k4c-t1");
  F.append("k4c", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.corrupt("k4c");
  const r = F.rr(["append", "--session", "k4c", "--format", D, "--counter-round", 2, "--exit", 1,
    "--verdict", "NEEDS_REVISION", "--source", "codex", "--run-id", "0fc4c4c4"]);
  assert.strictEqual(r.status, 1, `an unreadable state refuses the row (exit 1): ${r.err}`);
  assert.match(r.err, /REASON=reentry-unreadable/);
  assert.strictEqual(F.rows("k4c", D).length, 1, "no row is written, so the previous row's reentry is never carried over");

  // Generation sids differ beyond case: Windows file systems are case-insensitive.
  F.seed("k4g1");
  F.seed("k4g2");
  F.handover("k4g2", "k4g1");
  F.append("k4g1", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.append("k4g2", D, 2, 1, "NEEDS_REVISION", { fp: F.FP.a });
  const rs = F.rows("k4g1", D);
  assert.strictEqual(rs.length, 2, "both generations write the first sid's record");
  assert.deepStrictEqual(pick(rs, "state_sid"), ["k4g1", "k4g2"]);
  assert.deepStrictEqual(pick(rs, "round"), [1, 2]);
});
caseEnd();

caseBegin("t4-5-summarize-dedups-by-reentry-and-round", "bin/lib/codex-review-loop/review-rounds.js");
test("t4-5-summarize-dedups-by-reentry-and-round", () => {
  const sid = "k5";
  F.seed(sid);
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { fp: F.FP.a, source: "cc-fallback" });
  F.addRaw(sid, D, F.rawLine(sid, D, 2));
  F.addRaw(sid, D, "{ broken");
  F.reentry(sid, "detail", "reset", "k5-t1");
  F.append(sid, D, 1, 0, "APPROVED", { fp: F.FP.b });
  const s = F.summarize(sid, D);
  assert.strictEqual(s.rows, 3, "round 1 of reentry 1 is not a duplicate of round 1 of reentry 0");
  assert.deepStrictEqual(s.by_source, { codex: 2, cc_fallback: 1 });
  assert.strictEqual(s.duplicate_rows, 1, "the same (reentry, round) is counted once");
  assert.strictEqual(s.unreadable_rows, 1);
  assert.ok(!("by_kind" in s) && !("extensions_used" in s) && !("current_cycle" in s), "no kind / extension / cycle fields");
  assert.deepStrictEqual(s.fingerprints.map((f) => [f.reentry, f.round]), [[0, 1], [0, 2], [1, 1]]);
  assert.deepStrictEqual([s.last.reentry, s.last.round, s.last.verdict, s.last.exit], [1, 1, "APPROVED", 0]);

  const out = F.rr(["summary", "--session", sid, "--format", D]);
  ok(out, "summary");
  const fpLines = out.out.split(/\r?\n/).filter((l) => l.startsWith("fingerprint "));
  assert.deepStrictEqual(fpLines, [`fingerprint 0 1 ${F.FP.a}`, `fingerprint 0 2 ${F.FP.a}`, `fingerprint 1 1 ${F.FP.b}`]);
});
caseEnd();

caseBegin("t4-5-legacy-row-is-one-reentry-0-round", "bin/lib/codex-review-loop/review-rounds.js");
test("t4-5-legacy-row-is-one-reentry-0-round", () => {
  const sid = "k5l";
  F.seed(sid);
  F.legacyRow(sid, D, 1, 1);
  F.legacyRow(sid, D, 1, 1);
  F.legacyRow(sid, D, 1, 2);
  const s = F.summarize(sid, D);
  assert.strictEqual(s.rows, 2, "legacy:1/1 and legacy:1/2 are two rounds; the repeat is a duplicate");
  assert.strictEqual(s.duplicate_rows, 1);
  assert.strictEqual(s.unreadable_rows, 0, "a legacy row is never malformed");
  assert.strictEqual(s.last.loop_cycle, 1, "lastRow returns a legacy row as is");
  const n = F.nextRound(sid, D);
  ok(n, "next-round after legacy rows");
  assert.deepStrictEqual([n.round, n.reentry], ["3", "0"], "the two legacy rounds are rounds of reentry 0");
  F.append(sid, D, 3, 1, "NEEDS_REVISION", { fp: F.FP.a });
  const last = F.lastRow(sid, D);
  assert.deepStrictEqual([last.schema_version, last.reentry, last.round], [2, 0, 3], "the next row is a v2 row");
  assert.strictEqual(F.summarize(sid, D).rows, 3);
});
caseEnd();

caseBegin("t4-5-well-formed-and-open-at-window", "bin/lib/codex-review-loop/review-rounds.js");
test("t4-5-well-formed-and-open-at-window", () => {
  const rr = F.mod(RR);
  assert.strictEqual(typeof rr.summarizeRows, "function");
  assert.strictEqual(typeof rr.roundsInReentry, "function", "roundsInReentry is exported");
  assert.ok(!("classify" in rr) && !("deriveExtensions" in rr) && !("olderInput" in rr), "the v1 derivations are gone");
  const bad = [v2(-1, 1), v2(0, 0), v2(1.5, 1), v2(0, 2, { reentry_cause: "reset" }), v2(1, 3, { reentry_cause: "" }),
    v2(1, 4, { reentry_cause: "write-code" })];
  const s = rr.summarizeRows([v2(0, 1), ...bad, v2(1, 1, { reentry_cause: "stale-test-review" })], {});
  assert.strictEqual(s.rows, 2, "only the well-formed rows count");
  assert.strictEqual(s.unreadable_rows, bad.length, "each malformed v2 row is unreadable");

  const old = "2026-01-01T00:00:00.000Z", open = "2026-02-01T00:00:00.000Z", late = "2026-03-01T00:00:00.000Z";
  const rows = [v2(0, 1, { at: old }), v2(0, 2, { at: old }), v2(0, 1, { at: late }), v2(1, 1, { at: late }),
    v2(1, 2, { at: open })];
  const w = rr.summarizeRows(rows, { openAt: open });
  assert.strictEqual(w.rows, 3, "rows before openAt are outside the window; at == openAt is inside");
  assert.strictEqual(w.duplicate_rows, 0, "a (reentry, round) seen only before the window is no duplicate");
  assert.strictEqual(count(rr.roundsInReentry(rows, 0, open)), 1);
  assert.strictEqual(count(rr.roundsInReentry(rows, 1, open)), 2);
  assert.strictEqual(count(rr.roundsInReentry(rows, 0, old)), 2, "an earlier window holds the older rounds");
});
caseEnd();

caseBegin("t4-6-next-round-derives-the-round-from-the-record", "bin/review-rounds");
test("t4-6-next-round-derives-the-round-from-the-record", () => {
  const sid = "k6";
  F.seed(sid);
  let n = F.nextRound(sid, D);
  ok(n, "next-round on an empty record");
  assert.deepStrictEqual([n.round, n.reentry], ["1", "0"]);
  F.fallback(sid, D, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { fp: F.FP.a });
  n = F.nextRound(sid, D);
  assert.deepStrictEqual([n.round, n.reentry], ["3", "0"], "a fallback round counts like a codex round");
  F.reentry(sid, "detail", "reset", "k6-t1");
  n = F.nextRound(sid, D);
  assert.deepStrictEqual([n.round, n.reentry], ["1", "1"], "a new reentry restarts the round");
  assert.deepStrictEqual(F.nextRound(sid, "test-review").round, "1", "another format has its own rounds");

  F.seed("k6g1");
  F.seed("k6g2");
  F.handover("k6g2", "k6g1");
  F.append("k6g1", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  assert.strictEqual(F.nextRound("k6g2", D, "k6g2").round, "2", "a downstream generation reads the first sid's record");

  assert.strictEqual(F.nextRound("k6a", D).round, "1", "no state file -> reentry 0, round 1");
  F.seed("k6u");
  F.append("k6u", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  F.corrupt("k6u");
  const u = F.nextRound("k6u", D);
  assert.strictEqual(u.status, 1, `an unreadable state derives no round: ${u.err}`);
  assert.match(u.err, /REASON=reentry-unreadable/);
  assert.doesNotMatch(u.out, /round=/, "no round is printed");
});
caseEnd();

caseBegin("t4-6b-reset-of-a-pending-step-with-a-row-restarts-at-round-1", "bin/review-rounds");
test("t4-6b-reset-of-a-pending-step-with-a-row-restarts-at-round-1 (#3038)", () => {
  // #3038 S3-1: a pending step with a row in its current window reenters on a reset, so the loop that
  // was mid-way (round 1 written) starts again at round 1 of the next reentry, not at round 2.
  const X = require("../hooks/feature-3143-reentry/fixture");
  const E = X.env("f2938r");
  try {
    const sid = X.session("rr", "review_security", []);
    F.append(sid, "security-code", 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
    let n = F.nextRound(sid, "security-code");
    assert.deepStrictEqual([n.round, n.reentry], ["2", "0"], "precondition: round 1 is written, review_security is pending");
    const r = X.resetHandler(E, sid, "write_code", "toolu_2938_rr");
    assert.deepStrictEqual(r.unapplied, [], `the reset applies: ${r.unapplied.join("\n")}`);
    n = F.nextRound(sid, "security-code");
    assert.deepStrictEqual([n.round, n.reentry], ["1", "1"], "the reset reentered the pending step: round 1 of reentry 1");
  } finally {
    E.cleanup();
  }
});
caseEnd();

caseBegin("t4-7-preflight-refuses-a-held-step", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-7-preflight-refuses-a-held-step", () => {
  const sid = "k7";
  F.seed(sid);
  F.reentry(sid, "detail", "reset", "k7-1");
  F.reentry(sid, "detail", "reset", "k7-2");
  const pf = F.rr(["preflight", "--session", sid, "--format", D]);
  ok(pf, "two reentries are under the limit");
  // A passed preflight opens an in-flight run; close it, or the next preflight halts on it.
  const runId = (pf.out.match(/[0-9a-f]{16}/) || [""])[0];
  ok(F.rr(["inflight-close", "--session", sid, "--format", D, "--run-id", runId]), "close the in-flight run");
  F.reentry(sid, "detail", "reset", "k7-3");
  for (const fmt of [D, "security-plan"]) {
    const r = F.rr(["preflight", "--session", sid, "--format", fmt]);
    assert.strictEqual(r.status, 1, `${fmt}: the third reentry holds the step: ${r.err}`);
    assert.match(r.err, /REASON=reentry-limit/);
  }
  ok(F.rr(["preflight", "--session", sid, "--format", "test-review"]), "another step is not held");
  F.approve(sid, "detail");
  ok(F.rr(["preflight", "--session", sid, "--format", D]), "the user's approval lifts the hold");
});
caseEnd();

caseBegin("t4-9-downstream-writes-the-first-sid-record", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-9-downstream-writes-the-first-sid-record", () => {
  F.seed("k9A");
  F.seed("k9B");
  F.handover("k9B", "k9A");
  F.append("k9B", D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  assert.ok(fs.existsSync(F.recPath("k9A", D)), "B's row is in A's control dir");
  assert.ok(!fs.existsSync(F.recPath("k9B", D)), "and not in B's");
  assert.deepStrictEqual(F.summarize("k9B", D), F.summarize("k9A", D), "A and B read the same record");
  const sa = F.rr(["summary", "--session", "k9A", "--format", D]);
  assert.strictEqual(sa.status, 0, sa.err);
  assert.strictEqual(F.rr(["summary", "--session", "k9B", "--format", D]).out, sa.out);
  assert.strictEqual(F.kv(sa.out).rows, "1");

  const pf = F.rr(["preflight", "--session", "k9B", "--format", "test-review"]);
  assert.strictEqual(pf.status, 0, pf.err);
  const infl = fs.readdirSync(F.ctlDir("k9A")).filter((n) => /^test-review-review-rounds-inflight-[0-9a-f]+\.json$/.test(n));
  assert.strictEqual(infl.length, 1, "B's inflight is in A's control dir");
});
caseEnd();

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

caseBegin("t4-10-store-is-the-only-writer-of-the-record", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-10-store-is-the-only-writer-of-the-record", () => {
  const STORE = "bin/lib/codex-review-loop/review-rounds-store.js";
  const code = ["bin", "hooks", "skills"].flatMap((d) => codeFiles(d));
  assert.deepStrictEqual(code.filter((p) => src(p).includes("review-rounds.jsonl")), [STORE], "only the store names the record file");
  assert.strictEqual(typeof F.mod(STORE).appendRow, "function", "the store exports appendRow");
  for (const p of ["bin/review-rounds", RR]) {
    assert.doesNotMatch(src(p), /appendFileSync|writeFileSync|createWriteStream/, `${p} writes through appendRow only`);
  }
  assert.ok(!fs.existsSync(F.rel("bin/lib/codex-review-loop/state-interval.js")), "state-interval.js is deleted");
  assert.deepStrictEqual(code.filter((p) => /state-interval/.test(src(p))), [], "nothing requires state-interval");
});
caseEnd();

caseBegin("t4-10-every-writer-fills-the-v2-fields", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-10-every-writer-fills-the-v2-fields", () => {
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
caseEnd();

caseBegin("t4-11-cli-has-no-retired-commands", "bin/review-rounds");
test("t4-11-cli-has-no-retired-commands", () => {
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
caseEnd();

// noParkRun(sid, extra) — preflight, then an append that meets a directory at the record path.
function noParkRun(sid, extra) {
  F.seed(sid);
  const pf = F.rr(["preflight", "--session", sid, "--format", D]);
  ok(pf, "preflight");
  const runId = pf.out.trim();
  fs.rmSync(F.recPath(sid, D), { force: true });
  fs.mkdirSync(F.recPath(sid, D));
  const r = F.rr(["append", "--session", sid, "--format", D, "--counter-round", 1, "--exit", 1,
    "--verdict", "NEEDS_REVISION", "--source", "cc-fallback", "--run-id", runId, ...extra]);
  fs.rmSync(F.recPath(sid, D), { recursive: true, force: true });
  const names = fs.readdirSync(F.ctlDir(sid));
  return { r, inflight: names.filter((n) => n.includes(`inflight-${runId}`)), parked: names.filter((n) => n.endsWith("-unrecorded.jsonl")) };
}

caseBegin("t4-16-append-no-park-closes-the-inflight-and-parks-nothing", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-16-append-no-park-closes-the-inflight-and-parks-nothing", () => {
  const n = noParkRun("c16n", ["--no-park"]);
  assert.strictEqual(n.r.status, 4, `a failed --no-park append is a HALT (4), not a park (5): ${n.r.err}`);
  assert.deepStrictEqual([n.inflight, n.parked], [[], []], "the inflight is closed and no row is parked");
  ok(F.rr(["preflight", "--session", "c16n", "--format", D]), "the next preflight");
  assert.strictEqual(F.rows("c16n", D).length, 0, "the next preflight replays no row");
});
caseEnd();

caseBegin("t4-16-append-without-no-park-still-parks", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-16-append-without-no-park-still-parks", () => {
  const p = noParkRun("c16p", []);
  assert.strictEqual(p.r.status, 5, `a failed append parks the row (5): ${p.r.err}`);
  assert.deepStrictEqual([p.inflight, p.parked.length], [[], 1], "the inflight is closed and the row is parked");
  ok(F.rr(["preflight", "--session", "c16p", "--format", D]), "the next preflight");
  assert.strictEqual(F.rows("c16p", D).length, 1, "the next preflight replays the parked row");
  assert.deepStrictEqual([F.lastRow("c16p", D).round, F.lastRow("c16p", D).schema_version], [1, 2]);
});
caseEnd();

// #2478 C1: has-run tells the loop whether its --no-park append landed although the CLI failed.
const hasRun = (sid, fmt, extra) => F.rr(["has-run", "--session", sid, "--format", fmt, ...extra]);

caseBegin("t4-17-has-run-reports-a-landed-run-id", "bin/review-rounds");
test("t4-17-has-run-reports-a-landed-run-id", () => {
  F.seed("c17");
  F.append("c17", D, 1, 1, "NEEDS_REVISION", { source: "cc-fallback" });
  const runId = F.lastRow("c17", D).run_id;
  const r = hasRun("c17", D, ["--run-id", runId]);
  ok(r, "has-run");
  assert.strictEqual(r.out.trim(), "recorded=1", "the run's row is in the record");
  const store = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
  assert.strictEqual(typeof store.hasRun, "function", "the store exports hasRun");
  assert.strictEqual(store.hasRun({ sid: "c17", format: D, runId }), true, "hasRun finds the run's row");
});
caseEnd();

caseBegin("t4-17-has-run-reports-an-absent-run-id", "bin/review-rounds");
test("t4-17-has-run-reports-an-absent-run-id", () => {
  F.seed("c17a");
  F.append("c17a", D, 1, 1, "NEEDS_REVISION");
  const unknown = hasRun("c17a", D, ["--run-id", "0fdeadbeef"]);
  ok(unknown, "has-run for an unknown run id");
  assert.strictEqual(unknown.out.trim(), "recorded=0", "no row carries that run id");
  const none = hasRun("c17a", "test-review", ["--run-id", "0fdeadbeef"]);
  ok(none, "has-run for a format without a record file");
  assert.strictEqual(none.out.trim(), "recorded=0", "no record file is no row");
});
caseEnd();

caseBegin("t4-17-has-run-without-run-id-is-a-usage-error", "bin/review-rounds");
test("t4-17-has-run-without-run-id-is-a-usage-error", () => {
  F.seed("c17u");
  const r = hasRun("c17u", D, []);
  assert.strictEqual(r.status, 2, `has-run without --run-id: ${r.err}`);
  assert.match(r.err, /--run-id is required/, "refused for the missing --run-id, not as an unknown command");
});
caseEnd();

caseBegin("t4-17-has-run-on-an-unreadable-record-halts", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-17-has-run-on-an-unreadable-record-halts", () => {
  F.seed("c17h");
  fs.mkdirSync(F.recPath("c17h", D), { recursive: true });
  const r = hasRun("c17h", D, ["--run-id", "0fdeadbeef"]);
  fs.rmSync(F.recPath("c17h", D), { recursive: true, force: true });
  assert.strictEqual(r.status, 4, `an unreadable record cannot answer (4), never recorded=0: ${r.err}`);
  assert.doesNotMatch(r.out, /recorded=/, "no answer is printed");
});
caseEnd();

caseBegin("t4-13-outline-fallback-records-missing-alternative", "bin/review-rounds");
test("t4-13-outline-fallback-records-missing-alternative", () => {
  const O = "outline-plan";
  F.seed("c13");
  F.fallback("c13", O, 1, "MISSING_ALTERNATIVE");
  assert.strictEqual(F.lastRow("c13", O).verdict, "MISSING_ALTERNATIVE");
  assert.strictEqual(F.summarize("c13", O).rows, 1);
  F.append("c13", O, 2, 1, "MISSING_ALTERNATIVE", { fp: F.FP.a });
  const rs = F.rows("c13", O);
  assert.deepStrictEqual([pick(rs, "reentry"), pick(rs, "round")], [[0, 0], [1, 2]], "the next codex round follows the fallback round");
  assert.deepStrictEqual(F.summarize("c13", O).by_source, { codex: 1, cc_fallback: 1 });
});
caseEnd();

caseBegin("t4-15-torn-tail-keeps-the-next-row-on-its-own-line", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-15-torn-tail-keeps-the-next-row-on-its-own-line", () => {
  const store = F.mod("bin/lib/codex-review-loop/review-rounds-store.js");
  const sid = "c15";
  F.seed(sid);
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { fp: F.FP.a });
  fs.appendFileSync(F.recPath(sid, D), '{"schema_version":2,"form');
  const before = store.readRows(sid, D);
  assert.deepStrictEqual([before.parsed.length, before.unreadable, before.torn], [1, 1, true]);
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { fp: F.FP.a });
  const after = store.readRows(sid, D);
  assert.deepStrictEqual([after.parsed.length, after.unreadable, after.torn], [2, 1, false]);
  assert.strictEqual(after.parsed[1].round, 2, "the new row parses as its own line");
});
caseEnd();

caseBegin("t4-18-replayed-row-keeps-its-park-time-reentry", "bin/lib/codex-review-loop/review-rounds-store.js");
test("t4-18-replayed-row-keeps-its-park-time-reentry", () => {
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
caseEnd();
