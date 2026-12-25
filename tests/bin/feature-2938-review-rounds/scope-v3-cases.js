"use strict";
// Private part of tests/bin/feature-2938-review-rounds.js (Pattern A): #2929 Step 7, the schema-v3
// `scope` column (full | delta | extra-delta), capRounds without extra-delta rounds, summarizeRows
// by_scope, the shared isExtraDelta predicate, and legacy rows that still count toward the cap.
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const F = require("./fixture");

const D = "detail-plan";
const RR = "bin/lib/codex-review-loop/review-rounds.js";
const STORE = "bin/lib/codex-review-loop/review-rounds-store.js";
const SCOPES = ["full", "delta", "extra-delta"];
const v3 = (round, scope, o = {}) => Object.assign({
  schema_version: 3, format: D, reentry: 0, reentry_cause: "", round, scope, state_sid: "p", event_seq: 1,
  fingerprint: null, fingerprint_changed: null, verdict: "NEEDS_REVISION", exit: 1, source: "codex",
  run_id: null, writer_sid: "p", at: "2026-01-01T00:00:00.000Z",
}, o);
// A schema-v2 row (written before #2929): it has no scope column.
const v2NoScope = (round) => {
  const r = v3(round, undefined, { schema_version: 2 });
  delete r.scope;
  return r;
};
const capOf = (sid) => F.mod(STORE).nextRound({ sid, format: D }).capRounds;

exports.appendWritesScope = () => test("v3-append-writes-the-scope-column", () => {
  const sid = "s3a";
  F.seed(sid);
  SCOPES.forEach((scope, i) => F.append(sid, D, i + 1, scope === "extra-delta" ? 0 : 1, "NEEDS_REVISION", { scope }));
  const rs = F.rows(sid, D);
  assert.deepStrictEqual(rs.map((r) => r.scope), SCOPES, "each row carries the --scope it was appended with");
  assert.ok(rs.every((r) => r.schema_version === 3), `every new row is schema v3: ${JSON.stringify(rs.map((r) => r.schema_version))}`);
});

exports.appendRefusesUnknownScope = () => test("v3-append-refuses-an-unknown-scope", () => {
  const sid = "s3u";
  F.seed(sid);
  const r = F.rr(["append", "--session", sid, "--format", D, "--counter-round", 1, "--exit", 1,
    "--verdict", "NEEDS_REVISION", "--source", "codex", "--run-id", "0fbad5c0", "--scope", "partial"]);
  assert.notStrictEqual(r.status, 0, `an unknown scope is refused: ${r.out}`);
  assert.strictEqual(F.rows(sid, D).length, 0, "no row is written for an unknown scope");
});

exports.capRoundsExcludeExtraDelta = () => test("v3-next-round-cap-rounds-exclude-extra-delta", () => {
  const sid = "s3c";
  F.seed(sid);
  F.append(sid, D, 1, 1, "NEEDS_REVISION", { scope: "full" });
  F.append(sid, D, 2, 0, "APPROVED", { scope: "delta" });
  F.append(sid, D, 3, 1, "NEEDS_REVISION", { scope: "extra-delta" });
  assert.strictEqual(capOf(sid), 2, "the extra-delta round is outside the cap count");
  const cli = F.nextRound(sid, D);
  assert.strictEqual(cli.status, 0, cli.err);
  assert.match(cli.out, /^cap_?rounds=2$/im, `next-round prints the cap count: ${cli.out}`);
});

exports.legacyRowsCountTowardCap = () => test("v3-legacy-and-scopeless-rows-count-toward-the-cap", () => {
  const sid = "s3l";
  F.seed(sid);
  F.legacyRow(sid, D, 1, 1);
  F.legacyRow(sid, D, 1, 2);
  assert.strictEqual(capOf(sid), 2, "two v1 legacy rounds count toward the cap");
  F.addRaw(sid, D, JSON.stringify(Object.assign(v2NoScope(3), { state_sid: sid, writer_sid: sid, at: new Date().toISOString() })));
  assert.strictEqual(capOf(sid), 3, "a v2 row without a scope counts toward the cap");
  F.append(sid, D, 4, 1, "NEEDS_REVISION", { scope: "extra-delta" });
  assert.strictEqual(capOf(sid), 3, "only the explicit extra-delta row is outside the cap");
});

exports.isExtraDeltaIsShared = () => test("v3-is-extra-delta-is-one-shared-predicate", () => {
  const rr = F.mod(RR);
  assert.strictEqual(typeof rr.isExtraDelta, "function", "review-rounds.js exports isExtraDelta");
  assert.strictEqual(rr.isExtraDelta(v3(1, "extra-delta")), true);
  for (const r of [v3(1, "full"), v3(1, "delta"), v2NoScope(1), { schema_version: 1, loop_cycle: 1, row_no: 1 }, null]) {
    assert.strictEqual(rr.isExtraDelta(r), false, `not extra-delta: ${JSON.stringify(r)}`);
  }
  for (const p of ["bin/lib/codex-review-loop/held-guidance.js", STORE]) {
    const text = fs.readFileSync(path.join(F.ROOT, p), "utf8");
    assert.doesNotMatch(text, /scope\s*===?\s*["']extra-delta["']/, `${p} uses the shared isExtraDelta, not its own comparison`);
  }
});

exports.summaryCountsByScope = () => test("v3-summarize-rows-counts-by-scope", () => {
  const rr = F.mod(RR);
  const s = rr.summarizeRows([v3(1, "full"), v3(2, "delta"), v3(3, "delta"), v3(4, "extra-delta"), v2NoScope(5)], {});
  assert.ok(s.by_scope && typeof s.by_scope === "object", `summarizeRows returns by_scope: ${JSON.stringify(s)}`);
  assert.strictEqual(s.by_scope["extra-delta"], 1, "one extra-delta round");
  assert.strictEqual(s.by_scope.delta, 2, "two delta rounds");
  assert.strictEqual(s.rows, 5, "every scope is a round of the summary");
  const sid = "s3s";
  F.seed(sid);
  F.append(sid, D, 1, 0, "APPROVED", { scope: "full" });
  F.append(sid, D, 2, 1, "NEEDS_REVISION", { scope: "extra-delta" });
  assert.strictEqual(F.summarize(sid, D).by_scope["extra-delta"], 1, "the record summary counts the extra-delta round");
});
