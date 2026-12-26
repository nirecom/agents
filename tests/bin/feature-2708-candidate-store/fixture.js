"use strict";
// Fixture of tests/bin/feature-2708-candidate-store.js (#2708). Worlds are seeded as the JSON files
// of the store schema, never through the store under test, and every clock value comes from io.now.
// Assumed shapes the interface contract leaves open: openStore's storeDir is the base above
// <owner>__<repo>; meta is { survey_id, source, started_at, current_main }; present takes
// [{ number, category, revision, fingerprint }]; settle's `to` is pending / partial / deleted;
// beginSurvey takes the survey record plus its `id`; a broken store's handle still has repair().

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..", "..");
const SOURCE = "bin/sweep-issues/candidate-store.js";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "f2708cs-"));

const REPO = "owner/name";
const SID = "session-a";
const OTHER_SID = "session-b";
const HOUR = 3600 * 1000;
const iso = (ms) => new Date(ms).toISOString();
const START = Date.parse("2026-12-10T00:00:00.000Z"); // the open survey sv-1 began here
const NOW = START + HOUR;
const PREV = "2026-10-01T00:00:00.000Z";
const LAST = "2026-11-01T00:00:00.000Z"; // the deep of sv-0, which made the stored candidate
const DECLINED_AT = "2026-12-05T00:00:00.000Z";
const BEFORE = "2026-12-04T00:00:00.000Z";
const AFTER = "2026-12-06T00:00:00.000Z";
const PARENT = { number: 60, update: true }; // the parent issue as the approval screen showed it

function store() {
  let mod;
  try {
    mod = require(path.join(ROOT, SOURCE));
  } catch (e) {
    assert.fail(`${SOURCE} cannot be loaded: ${String(e.message).split("\n")[0]}`);
  }
  assert.strictEqual(typeof mod.openStore, "function", "openStore is exported");
  return mod;
}

let ids = 0;
const io = (now) => ({ now: () => now, newId: () => `id-${process.pid}-${++ids}` });

const evidence = (over = {}) => ({
  prs: [{ number: 31, state: "MERGED", at: BEFORE }], issues: [{ number: 41, state: "CLOSED", at: BEFORE }],
  commits: [{ sha: "a".repeat(40), at: BEFORE }], files: [{ path: "bin/x.sh", line: 3, hash: "hash-1" }],
  tests: [], paths: [], children: [], body_quote: "", ...over,
});

function candidate(number, over = {}) {
  const state = over.state || "pending";
  const owned = state === "approved" || state === "executing";
  const run = state === "executing" || state === "partial";
  return {
    schema_version: 1, number, title: `issue ${number}`, state, source: "semantic", category: "1", operation: "completed",
    confidence: "high", verification_level: "deep", survey_id: "sv-0", created_at: LAST, reason: "fixed", comment: "comment",
    evidence: evidence(), merge_into: null, done: [], remaining: [], fingerprint: "fp-1",
    owner: owned ? { session: SID, since: iso(NOW - HOUR) } : null, declined_at: state === "declined" ? DECLINED_AT : null,
    execution: run ? { write_started_at: null, last_step: "", before: { issue: "fp-1", parent: null } } : null,
    last_failure: { reason: "", count: 0 }, ...over,
  };
}

const without = (object, key) => Object.fromEntries(Object.entries(object).filter(([k]) => k !== key));

// A tier-1 candidate has no verification_level key at all.
function tier1(number, over = {}) {
  return without(candidate(number, {
    source: "tier-1", category: "tier-1", survey_id: null,
    evidence: evidence({ prs: [], issues: [], commits: [], files: [], children: [{ number: 50, state: "CLOSED" }] }), ...over,
  }), "verification_level");
}

const row = (over = {}) => ({
  revision: "rev-1", last_deep: { at: LAST, survey_id: "sv-0" }, previous_deep_at: PREV, missed: { count: 1, reason: "screened" }, ...over,
});

const survey = (numbers, over = {}) => ({
  session: SID, started_at: iso(START), round_id: null, repo_root: "C:/checkout", head: "b".repeat(40), current_main: true, survey_only: false,
  issues: Object.fromEntries(numbers.map((n) => [n, { revision: "rev-1", fingerprint: "fp-1", slot: "normal" }])), batches: [], ...over,
});

const SEMANTIC = { survey_id: "sv-1", source: "semantic", started_at: iso(START), current_main: true };
const TIER1 = { survey_id: null, source: "tier-1", started_at: null, current_main: true };

let worlds = 0;
// world({ issues, surveys, round, presentations, candidates }) -> one seeded store directory.
function world(seed = {}) {
  const storeDir = path.join(TMP, `w${++worlds}`);
  const dir = path.join(storeDir, "owner__name");
  const at = (rel) => path.join(dir, rel);
  const write = (rel, value) => {
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), typeof value === "string" ? value : JSON.stringify(value));
  };
  if (!seed.empty) {
    write("state.json", {
      schema_version: 1, repo: REPO, created_at: PREV, issues: seed.issues || {}, round: seed.round || null,
      surveys: seed.surveys || {}, presentations: seed.presentations || {},
    });
    for (const c of seed.candidates || []) write(`candidates/${c.number}.json`, c);
  }
  const w = {
    storeDir, dir, at, write,
    openRaw: ({ now = NOW, session = SID, repo = REPO } = {}) => store().openStore({ storeDir, repo, session }, io(now)),
    open(opts) {
      const s = w.openRaw(opts);
      assert.notStrictEqual(s.ok, false, `the store opens: ${JSON.stringify(s.reason)}`);
      return s;
    },
    // Every file but the lock, by relative path: equal maps mean that nothing was written.
    bytes() {
      if (!fs.existsSync(dir)) return {};
      return Object.fromEntries(fs.readdirSync(dir, { recursive: true }).map(String).sort()
        .filter((f) => !/store\.lock/.test(f) && fs.statSync(at(f)).isFile())
        .map((f) => [f.replace(/\\/g, "/"), fs.readFileSync(at(f), "utf8")]));
    },
  };
  return w;
}

// One issue (7) with a stored candidate in `state`, inside the open survey sv-1. `state` null: none.
function single(state, { over = {}, issue = {}, survey: sv = {}, make = candidate, round = null } = {}) {
  return world({
    issues: { 7: row(issue) }, surveys: { "sv-1": survey([7], sv) }, round,
    candidates: state ? [make(7, { state, ...over })] : [],
  });
}

const issueRow = (s, n) => s.state().issues[String(n)];
const lastDeepAt = (r) => (r.last_deep ? r.last_deep.at : null);

function refused(out, reason, name) {
  assert.ok(out && typeof out === "object", `${name}: a result is returned`);
  assert.strictEqual(out.ok, false, `${name}: ok is false`);
  assert.strictEqual(out.action, "refused", `${name}: action`);
  if (reason) assert.strictEqual(out.reason, reason, `${name}: reason`);
}

function accepted(out, name) {
  assert.ok(out && typeof out === "object", `${name}: a result is returned`);
  assert.strictEqual(out.ok, true, `${name}: ok (reason: ${out.reason})`);
}

// Holds when `out` moved the update mark of issue n, and the store shows the same new mark.
function moved(s, n, out, old, name) {
  accepted(out, name);
  assert.ok(typeof out.revision === "string" && out.revision !== "" && out.revision !== old, `${name}: a new revision, got ${out.revision}`);
  assert.strictEqual(s.revision(n), out.revision, `${name}: the store holds the returned revision`);
}

// Every wait advances the fake clock instead of sleeping, and so does every look at it.
function onFakeClock(fn) {
  const real = { now: Date.now, wait: Atomics.wait };
  const start = real.now();
  let clock = start;
  Date.now = () => ++clock;
  Atomics.wait = (_a, _i, _v, ms) => { clock += ms; return "timed-out"; };
  try {
    return { out: fn(), waited: clock - start };
  } finally {
    Date.now = real.now;
    Atomics.wait = real.wait;
  }
}

// A lock of a living process, never old enough to be taken over; returns what the file holds.
function holdLock(w) {
  const holder = `${process.pid}.someone-else`;
  fs.writeFileSync(w.at("store.lock"), holder);
  const later = Date.now() / 1000 + 3600;
  fs.utimesSync(w.at("store.lock"), later, later);
  return holder;
}

module.exports = {
  without, onFakeClock, holdLock,
  ROOT, SOURCE, TMP, REPO, SID, OTHER_SID, HOUR, START, NOW, PREV, LAST, BEFORE, AFTER, DECLINED_AT, PARENT, SEMANTIC, TIER1,
  iso, io, store, evidence, candidate, tier1, row, survey, world, single, issueRow, lastDeepAt, refused, accepted, moved,
};
