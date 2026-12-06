"use strict";
// tests/hooks/feature-3056-pm-level-promote.js
// Tests: hooks/pm-session/promote.js
// Tags: TL2, scope:issue-specific, pm-session, pm-level
// #3056: the typed /pm-promote and /pm-demote writers over a real pinned state root: scope, short names, the
// strip of other PMs' records, the re-run of --all, no auto-revert, refusals, and the MUST "at most one PML2
// candidate per repo" over promote / demote in any order. Fixture: ./feature-3056-pm-level/fixture.js.
// TL3 gap: the typed run through the real UserPromptSubmit hook in the VSCode extension (plan step 12) is a
// manual check; these cases call runPmWriter in process.

const { isolate } = require("../lib/harness");
const { test, after } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const restore = isolate();
const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "pm-level-promote-"));
const savedCwd = process.cwd();
process.chdir(neutral);
process.env.CLAUDE_TRANSCRIPT_BASE_DIR = path.join(neutral, "transcripts");
fs.mkdirSync(process.env.CLAUDE_TRANSCRIPT_BASE_DIR);
after(() => { process.chdir(savedCwd); fs.rmSync(neutral, { recursive: true, force: true }); restore(); });

const F = require(path.join(__dirname, "feature-3056-pm-level", "fixture.js"));
const { W, P, T, rec, seed, world, promote, demote, ok, refused, winner, levelOf, pml2Raw, notices, live, lc } = F;

const REPOS = ["o/r", "o/x", "o/y", "o/z", "o/w"];
const reposOf = (sid) => ((pml2Raw(sid) || {}).repos || []).map((x) => lc(x.repo));
const excludedOf = (sid) => (((pml2Raw(sid) || {}).all || {}).excluded || []).map(lc);
function atMostOne(where) {
  const pms = live();
  for (const r of REPOS) assert.ok(F.candidates(r, pms).length <= 1, `${where}: ${r} has ${F.candidates(r, pms)}`);
}

test("PR1 /pm-promote --repo with a short name resolves it against the home owner and makes the PM the repo's PML2", () => world(() => {
  const c = seed("PM-c");
  const r = promote(c.sid, "--repo x");
  ok(r);
  assert.match(W.firstLine(r), new RegExp(`^\\[pm-session\\] op=promote tag=${c.name}$`), W.brief(r));
  assert.deepStrictEqual(reposOf(c.sid), ["o/x"]);
  assert.strictEqual((pml2Raw(c.sid) || {}).all, null);
  assert.strictEqual(winner("o/x"), c.id);
  assert.strictEqual(levelOf(c.id), "pml2");
  assert.strictEqual(winner("o/y"), null, "an explicit record covers its repo only");
}));

test("PR2 a bare /pm-promote takes the home repo; a repeated --repo takes each one", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, ""));
  assert.deepStrictEqual(reposOf(a.sid), ["o/r"]);
  const b = seed("PM-b");
  ok(promote(b.sid, "--repo y --repo o/z"));
  assert.deepStrictEqual(reposOf(b.sid).sort(), ["o/y", "o/z"]);
  assert.strictEqual(winner("o/r"), a.id);
}));

test("PR3 refusals: --repo with --all, a session with no PM; nothing is written", () => world(() => {
  const a = seed("PM-a");
  refused(promote(a.sid, "--repo x --all"));
  assert.strictEqual(pml2Raw(a.sid), undefined);
  const plain = W.nextSid();
  P.writeRaw(plain, {});
  const r = promote(plain, "--repo x");
  refused(r);
  assert.strictEqual(winner("o/x"), null);
}));

test("PR4 promote strips another PM's explicit record and leaves it an unread notice", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  assert.strictEqual(pml2Raw(a.sid), undefined, "a PM left empty loses the pml2 key");
  assert.strictEqual(levelOf(a.id), "pml1");
  const ns = notices(a.sid);
  assert.strictEqual(ns.length, 1, JSON.stringify(ns));
  const at = pml2Raw(c.sid).repos[0].at;
  assert.strictEqual(ns[0].id, `pml2-lost:${c.id}:${at}`);
  assert.strictEqual(ns[0].kind, "lost");
  assert.strictEqual(ns[0].by_id, c.id);
  assert.strictEqual(ns[0].by_name, c.name);
  assert.deepStrictEqual((ns[0].repos || []).map(lc), ["o/x"]);
  assert.strictEqual(winner("o/x"), c.id);
}));

test("PR5 promote over a mark adds the repo to the mark's exclusions; the mark keeps every other repo", () => world(() => {
  const a = seed("PM-a", rec({}, [1]));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo y"));
  assert.deepStrictEqual(excludedOf(a.sid), ["o/y"]);
  assert.strictEqual(winner("o/y"), c.id);
  assert.strictEqual(winner("o/z"), a.id);
  assert.strictEqual(levelOf(a.id), "pml2", "an unbeaten mark stays PML2");
  assert.strictEqual(notices(a.sid).length, 1);
}));

test("PR6 promote --all strips every other record; a re-run of --all clears the PM's own exclusions (condition 4)", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1 }));
  const m = seed("PM-m");
  ok(promote(m.sid, "--all"));
  assert.strictEqual(pml2Raw(a.sid), undefined);
  const raw = pml2Raw(m.sid);
  assert.deepStrictEqual(raw.repos, []);
  assert.deepStrictEqual(raw.all.excluded, []);
  const b = seed("PM-b");
  ok(promote(b.sid, "--repo y"));
  assert.deepStrictEqual(excludedOf(m.sid), ["o/y"]);
  ok(promote(m.sid, "--all"));
  assert.deepStrictEqual(excludedOf(m.sid), []);
  assert.strictEqual(pml2Raw(b.sid), undefined);
  for (const r of REPOS) assert.strictEqual(winner(r), m.id, r);
}));

test("PR7 no auto-revert: when B takes o/x from A and then demotes it, o/x has no PML2", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, "--repo x"));
  const b = seed("PM-b");
  ok(promote(b.sid, "--repo x"));
  ok(demote(b.sid, "--repo x"));
  assert.strictEqual(winner("o/x"), null);
  assert.strictEqual(pml2Raw(a.sid), undefined);
  assert.strictEqual(levelOf(b.id), "pml1");
}));

test("PR8 the own record is newer than every existing one even when the clock is behind", () => world(() => {
  const a = seed("PM-a", rec({ "o/x": 1e8 }));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  assert.ok(F.ms(pml2Raw(c.sid).repos[0].at) > F.ms(T(1e8)), JSON.stringify(pml2Raw(c.sid)));
  assert.strictEqual(winner("o/x"), c.id);
  assert.strictEqual(pml2Raw(a.sid), undefined);
}));

test("PR9 /pm-rename keeps the PM's PML2 (the id does not change)", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, "--repo x"));
  ok(F.run(a.sid, "pm-rename", "PM-a-renamed"));
  assert.strictEqual(winner("o/x"), a.id);
  assert.strictEqual(levelOf(a.id), "pml2");
}));

test("PR10 demote: bare drops the home repo; --repo of a marked repo adds an exclusion; out of scope and --all as PML1 are refused", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, ""));
  ok(demote(a.sid, ""));
  assert.strictEqual(winner("o/r"), null);
  refused(demote(a.sid, "--repo q"), /o\/q|q/);
  refused(demote(a.sid, "--all"));
  const m = seed("PM-m");
  ok(promote(m.sid, "--all"));
  ok(demote(m.sid, "--repo x"));
  assert.deepStrictEqual(excludedOf(m.sid), ["o/x"]);
  assert.strictEqual(winner("o/x"), null);
  refused(demote(m.sid, "--repo x"), /o\/x|x/);
  ok(demote(m.sid, "--all"));
  assert.strictEqual(pml2Raw(m.sid), undefined);
  assert.strictEqual(notices(a.sid).length, 0, "demote notifies nobody");
}));

test("PR12 a non-GitHub origin: bare and short --repo are refused with a reason; owner/repo and --all are taken", () => world(() => {
  const away = F.foreignHome();
  const a = seed("PM-a");
  for (const args of ["", "--repo x"]) {
    const r = promote(a.sid, args, undefined, away);
    refused(r);
    assert.ok(r.block.trim().length > 0 && !/^\s*\/pm-promote\s*$/.test(r.block), `no reason: ${W.brief(r)}`);
    assert.strictEqual(pml2Raw(a.sid), undefined, `${args || "bare"}: a record was written`);
  }
  ok(promote(a.sid, "--repo o/x", undefined, away));
  assert.deepStrictEqual(reposOf(a.sid), ["o/x"]);
  const m = seed("PM-m");
  ok(promote(m.sid, "--all", undefined, away));
  assert.strictEqual(winner("o/y"), m.id);
  refused(demote(m.sid, "", undefined, away));
  refused(demote(m.sid, "--repo y", undefined, away));
}));

// The MUST test: three PMs run promote and demote in a seeded random order; after every command every repo
// has at most one candidate (the rule's own input, so no reader can see two PML2s).
function prng(seedN) {
  let s = seedN >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
const OPS = ["--repo x", "--repo y", "--repo z", "--repo x --repo w", "--all", ""];
for (const seedN of [3056, 2026, 7]) {
  test(`PR11 MUST: promote / demote in any order leaves at most one PML2 candidate per repo (seed ${seedN})`, () => world(() => {
    const rnd = prng(seedN);
    const pms = [seed("PM-p"), seed("PM-q"), seed("PM-s")];
    for (let i = 0; i < 14; i++) {
      const who = pms[Math.floor(rnd() * pms.length)];
      const op = OPS[Math.floor(rnd() * OPS.length)];
      const isDemote = rnd() < 0.35;
      const r = (isDemote ? demote : promote)(who.sid, op);
      if (!isDemote) ok(r);
      atMostOne(`step ${i} ${who.name} ${isDemote ? "demote" : "promote"} ${op}`);
    }
  }));
}

test("PR13 /pm-demote --repo x --repo y drops both records and keeps the PM's other repos", () => world(() => {
  const a = seed("PM-a");
  ok(promote(a.sid, "--repo x --repo y --repo z"));
  const b = seed("PM-b");
  ok(promote(b.sid, "--repo w"));
  ok(demote(a.sid, "--repo x --repo y"));
  assert.deepStrictEqual(reposOf(a.sid), ["o/z"]);
  assert.strictEqual(winner("o/x"), null);
  assert.strictEqual(winner("o/y"), null);
  assert.strictEqual(winner("o/z"), a.id);
  assert.strictEqual(winner("o/w"), b.id, "another PM's repo changed");
  assert.strictEqual(levelOf(a.id), "pml2");
}));

test("PR14 re-running /pm-promote --repo x keeps exactly one record for o/x and adds no notice", () => world(() => {
  const b = seed("PM-b");
  ok(promote(b.sid, "--repo y"));
  const c = seed("PM-c");
  ok(promote(c.sid, "--repo x"));
  const r = promote(c.sid, "--repo x");
  ok(r);
  assert.match(r.context, /stripped=-/, W.brief(r));
  assert.deepStrictEqual(reposOf(c.sid), ["o/x"]);
  assert.strictEqual(winner("o/x"), c.id);
  assert.deepStrictEqual(notices(c.sid), [], "the re-run left the PM a notice of its own");
  assert.deepStrictEqual(notices(b.sid), [], "the re-run notified another PM");
  assert.deepStrictEqual(reposOf(b.sid), ["o/y"]);
}));
