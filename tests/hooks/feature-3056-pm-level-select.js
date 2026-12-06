"use strict";
// tests/hooks/feature-3056-pm-level-select.js
// Tests: hooks/pm-session/pml2.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level
// #3056: the PML2 selection rule pml2Of(repo, pms), levelOf(selfId, pms) and losersOf(pms), pure over in-memory
// PM state entries read through scan.listActivePms (archived PMs and old generations never reach the rule).
// Fixture: ./feature-3056-pm-level/fixture.js (its header states the assumed module contract).
// TL3 gap: the rule over the real state root of a live machine (other users' PM files, a torn JSON) is not
// observed; the unreadable-state exclusion is the scan's and is covered by its own tests.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-select-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { rec, entry, pmsOf, T } = F;

const idOf = (p) => (p ? p.id : null);
const pick = (repo, pms) => idOf(F.sel().pml2Of(repo, pms));
// universe(pms) -> every repo named by any record or exclusion, plus one repo that only a mark can cover.
function universe(pms) {
  const out = new Set(["o/fresh"]);
  for (const p of pms) {
    const r = p.pm.pml2;
    if (!r) continue;
    for (const x of r.repos || []) out.add(F.lc(x.repo));
    for (const x of (r.all && r.all.excluded) || []) out.add(F.lc(x));
  }
  return [...out];
}
const picks = (pms) => Object.fromEntries(universe(pms).map((r) => [r, pick(r, pms)]));

test("S1 an explicit record beats an older mark, and a newer mark beats an older explicit record", () => {
  const pms = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 5 })), entry("pm-bbbbbbbbbb", "PM-b", rec({}, [3]))]);
  assert.strictEqual(pick("o/x", pms), "pm-aaaaaaaaaa");
  assert.strictEqual(pick("o/y", pms), "pm-bbbbbbbbbb", "a repo only the mark covers goes to the mark");
  const pms2 = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 2 })), entry("pm-bbbbbbbbbb", "PM-b", rec({}, [3]))]);
  assert.strictEqual(pick("o/x", pms2), "pm-bbbbbbbbbb");
});

test("S2 a mark that excludes the repo is no candidate for it", () => {
  const pms = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({}, [9, ["o/x"]])), entry("pm-bbbbbbbbbb", "PM-b", rec({ "o/x": 1 }))]);
  assert.strictEqual(pick("o/x", pms), "pm-bbbbbbbbbb");
  const alone = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({}, [9, ["o/x"]]))]);
  assert.strictEqual(pick("o/x", alone), null, "the only mark excludes o/x: no PML2");
  assert.strictEqual(pick("o/y", alone), "pm-aaaaaaaaaa");
});

test("S3 equal timestamps: the larger PM id wins, for explicit records and for marks", () => {
  const ex = pmsOf([entry("pm-bbbbbbbbbb", "PM-b", rec({ "o/x": 4 })), entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 4 }))]);
  assert.strictEqual(pick("o/x", ex), "pm-bbbbbbbbbb");
  const mk = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({}, [4])), entry("pm-cccccccccc", "PM-c", rec({}, [4]))]);
  assert.strictEqual(pick("o/z", mk), "pm-cccccccccc");
  const mixed = pmsOf([entry("pm-cccccccccc", "PM-c", rec({}, [4])), entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 4 }))]);
  assert.strictEqual(pick("o/x", mixed), "pm-cccccccccc", "an explicit record and a mark at one time: larger id");
});

test("S4 an archived PM and an old generation of a PM are never selected", () => {
  const archived = entry("pm-zzzzzzzzzz", "PM-z", rec({ "o/x": 9 }, [9]), { archived_at: "2026-11-09T00:00:00.000Z" });
  const pms = pmsOf([archived, entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 1 }))]);
  assert.strictEqual(pick("o/x", pms), "pm-aaaaaaaaaa");
  assert.strictEqual(pick("o/y", pms), null, "the archived mark covers nothing");
  const old = entry("pm-gggggggggg", "PM-g", rec({ "o/x": 9 }), { current_since: "2026-11-01T00:00:00.000Z" });
  const cur = entry("pm-gggggggggg", "PM-g", undefined, { current_since: "2026-11-05T00:00:00.000Z" });
  assert.strictEqual(pick("o/x", pmsOf([old, cur])), null, "the old generation's record must not count");
});

test("S5 repos compare without case: a record stored as O/X is the record for o/x", () => {
  const pms = pmsOf([entry("pm-aaaaaaaaaa", "PM-a", rec({ "O/X": 3 })), entry("pm-bbbbbbbbbb", "PM-b", rec({}, [2, ["o/X"]]))]);
  assert.strictEqual(pick("o/x", pms), "pm-aaaaaaaaaa");
  assert.strictEqual(pick("O/x", pms), "pm-aaaaaaaaaa");
  const only = pmsOf([entry("pm-bbbbbbbbbb", "PM-b", rec({}, [2, ["o/X"]]))]);
  assert.strictEqual(pick("O/x", only), null, "an exclusion matches without case too");
});

test("S6 levelOf: pml2 for an explicit win or an unbeaten mark, pml1 otherwise", () => {
  const pms = pmsOf([
    entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 5 })),
    entry("pm-bbbbbbbbbb", "PM-b", rec({ "o/x": 2 })),
    entry("pm-cccccccccc", "PM-c", rec({}, [1])),
    entry("pm-dddddddddd", "PM-d", rec({}, [3, ["o/q"]])),
    entry("pm-eeeeeeeeee", "PM-e"),
  ]);
  const lv = (id) => F.sel().levelOf(id, pms);
  assert.strictEqual(lv("pm-aaaaaaaaaa"), "pml2", "A wins o/x explicitly");
  assert.strictEqual(lv("pm-bbbbbbbbbb"), "pml1", "B's only record loses");
  assert.strictEqual(lv("pm-cccccccccc"), "pml1", "C's mark is beaten by D's newer mark");
  assert.strictEqual(lv("pm-dddddddddd"), "pml2", "D holds the newest mark");
  assert.strictEqual(lv("pm-eeeeeeeeee"), "pml1", "no record at all");
});

// Fixtures for losersOf: each mixes winning and losing records; the plan's partial-failure shapes included.
const SHAPES = {
  "explicit loser": () => [entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 1 })), entry("pm-bbbbbbbbbb", "PM-b", rec({ "o/x": 3 }))],
  "reversed order per repo (P: x t5 + mark t1, Q: y t3 + mark t4)": () => [
    entry("pm-pppppppppp", "PM-p", rec({ "o/x": 5 }, [1])), entry("pm-qqqqqqqqqq", "PM-q", rec({ "o/y": 3 }, [4]))],
  "covered mark with a repo the old side wins": () => [
    entry("pm-aaaaaaaaaa", "PM-a", rec({}, [1])), entry("pm-bbbbbbbbbb", "PM-b", rec({}, [4, ["o/y"]]))],
  "three PMs, marks and explicit records mixed": () => [
    entry("pm-aaaaaaaaaa", "PM-a", rec({ "o/x": 2, "o/y": 6 }, [1, ["o/w"]])),
    entry("pm-bbbbbbbbbb", "PM-b", rec({ "o/x": 4 }, [3])),
    entry("pm-cccccccccc", "PM-c", rec({ "o/w": 1, "O/Y": 5 })),
  ],
};

for (const [label, make] of Object.entries(SHAPES)) {
  test(`S7 losersOf changes no repo's selection and leaves at most one candidate per repo: ${label}`, () => {
    const pms = pmsOf(make());
    const losers = F.sel().losersOf(pms);
    assert.ok(Array.isArray(losers), `losersOf returned ${JSON.stringify(losers)}`);
    const settled = F.applyLosers(pms, losers);
    assert.deepStrictEqual(picks(settled), picks(pms), JSON.stringify(losers));
    for (const r of universe(pms)) assert.ok(F.candidates(r, settled).length <= 1, `${r}: ${F.candidates(r, settled)}`);
    assert.deepStrictEqual(F.sel().losersOf(settled), [], "a settled set has no loser left");
  });
}

test("S8 losersOf drops a losing explicit record and the pml2 key of a PM left empty", () => {
  const pms = pmsOf(SHAPES["explicit loser"]());
  const losers = F.sel().losersOf(pms);
  assert.strictEqual(losers.length, 1, JSON.stringify(losers));
  assert.strictEqual(losers[0].id, "pm-aaaaaaaaaa");
  assert.strictEqual(losers[0].pml2, null, "an empty record drops the key");
});

test("S9 losersOf adds a lost repo to the covering mark's exclusions and drops a covered mark", () => {
  const pms = pmsOf(SHAPES["reversed order per repo (P: x t5 + mark t1, Q: y t3 + mark t4)"]());
  const by = Object.fromEntries(F.sel().losersOf(pms).map((l) => [l.id, l.pml2]));
  assert.deepStrictEqual(by["pm-pppppppppp"], { repos: [{ repo: "o/x", at: T(5) }], all: null }, "P's mark is covered by Q's newer mark");
  assert.ok(by["pm-qqqqqqqqqq"] && by["pm-qqqqqqqqqq"].all, JSON.stringify(by));
  assert.deepStrictEqual(by["pm-qqqqqqqqqq"].all.excluded.map(F.lc), ["o/x"], "Q's mark loses o/x to P's explicit record");
  assert.deepStrictEqual(by["pm-qqqqqqqqqq"].repos, [{ repo: "o/y", at: T(3) }]);
});

test("S10 a covered mark keeps, as explicit records at its own time, the repos the newer mark excludes", () => {
  const pms = pmsOf(SHAPES["covered mark with a repo the old side wins"]());
  const losers = F.sel().losersOf(pms);
  assert.strictEqual(losers.length, 1, JSON.stringify(losers));
  assert.strictEqual(losers[0].id, "pm-aaaaaaaaaa");
  assert.deepStrictEqual(losers[0].pml2, { repos: [{ repo: "o/y", at: T(1) }], all: null });
});
